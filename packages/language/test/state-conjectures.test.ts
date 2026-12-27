import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import type { MarkupContent } from 'vscode-languageserver';
import { afterAll, describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { axiomsAbout } from '../src/lsp/stated-axioms.js';
import { standaloneSymbols } from '../src/lsp/standalone-completion.js';
import { standaloneHover } from '../src/lsp/standalone-hover.js';
import { standaloneRename } from '../src/lsp/standalone-names.js';
import type { TontoHoverProvider } from '../src/lsp/tonto-hover-provider.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { checkAxioms, checkStandalone, evaluateHistory, evaluateState, resolveAxioms, type StateRequest } from '../src/state/evaluate.js';
import { formatStandalone } from '../src/state/format.js';
import { link } from '../src/state/link.js';
import type { SimulationHistory } from '../src/state/simulator.js';
import { createTontoServices } from '../src/tonto-module.js';
import { translate, type TranslationName } from '../src/translations.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-conjectures-')));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const isInstalled = (program: string) => spawnSync(program, ['--version']).status === 0;

const ontology = `ontology fleet
kind Person
role Borrower specializes Person
kind Bicycle
relator Loan {
    @mediation (loans) [*] -- involvesBorrower -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- involvesBike -- [1] (const bike) Bicycle
}`;
const axioms = `axioms rules of fleet
definition: Borrower iff some loans
invariant small: #Loan.instances < 5
context Person {
    conjecture oneBikeEach: #loans <= 1
    conjecture: Borrower(self) implies some loans.bike
}
conjecture noBikeTwice: no l: Loan, m: Loan | l != m and l.bike = m.bike`;
/** Each pair is a loan of a bike to a person. */
const state = (loans: string[], more = '') => {
    const pairs = loans.map(l => l.split(' ')), each = (i: number) => [...new Set(pairs.map(p => p[i]))];
    return `state Monday of fleet {
${[...each(0).map(x => `    individual ${x} instanceOf Person`), ...each(1).map(x => `    individual ${x} instanceOf Bicycle`),
    ...pairs.map(([x, y], i) => `    individual l${i + 1} instanceOf Loan { borrower = ${x} bike = ${y} }`)].join('\n')}
${more}
}`;
};
const evaluate = (text: string, rules = axioms) => evaluateState({ ontology, axioms: rules, state: text });
const check = async (text: string, rules = axioms) => checkStandalone(await link(ontology), [{ source: 'rules', text: rules }], text);
const codes = (found: { code: string }[] = []) => found.map(d => d.code);
const two = ['Ana b1', 'Ana b2'];

describe('a conjecture in a state', () => {
    test('is refuted by a valid one, which stays valid', async () => {
        const good = await evaluate(state(['Ana b1', 'Bo b2']));
        expect([good.diagnostics, good.warnings, good.hints]).toEqual([[], undefined, undefined]);
        const refuted = await evaluate(state(two));
        expect([refuted.diagnostics, refuted.expected, refuted.tested]).toEqual([[], undefined, undefined]);
        expect(refuted.warnings).toMatchObject([{ source: 'axioms', line: 5, column: 5, code: 'conjecture-refuted',
            message: 'oneBikeEach is false for Ana, where loans = {l1, l2}. This state satisfies the axioms, so the conjecture does not follow from them.' }]);
    });

    test('names a few of the counterexamples, and quotes a formula without a name', async () => {
        const persons = ['Ana', 'Bo', 'Cy', 'Di', 'Eva'].map(p => `individual ${p} instanceOf Person`).join('\n');
        const messages = async (rules: string) => (await evaluate(`state S of fleet {\n${persons}\n}`, rules)).warnings?.map(w => w.message.split('. ')[0]);
        expect(await messages('context Person { conjecture: some loans }\nconjecture stocked: some Bicycle.instances')).toEqual([
            'Conjecture "some loans" is false for Ana, Bo, Cy and 2 more', 'stocked is false, where Bicycle.instances is empty']);
        expect((await evaluate('state S of fleet { individual Ana instanceOf Person }', 'conjecture: #Person.instances = 2')).warnings![0].message)
            .toContain('is false, where Person.instances = {Ana}. This state');
    });

    test('is not refuted by one that violates an axiom', async () => {
        const broken = await evaluate(state(['Ana b1', 'Ana b1']));
        expect([codes(broken.diagnostics), broken.warnings]).toEqual([['multiplicity-violated'], undefined]);
        const known = await evaluate(state(['Ana b1', 'Ana b1'], 'expect violation of Bicycle.loan [0..1]'));
        expect([known.diagnostics, known.warnings]).toEqual([[], undefined]);
    });

    test('is reported by a check, at a state that need not expect anything', async () => {
        expect((await check(state(['Ana b1']))).warnings).toBeUndefined();
        for (const more of ['', 'expect: #Ana.loans = 2']) {
            const { diagnostics, warnings } = await check(state(two, more));
            expect(diagnostics).toEqual([]);
            expect(warnings).toMatchObject([{ source: 'state', line: 1, column: 7, code: 'conjecture-refuted' }]);
        }
        // One that is not valid refutes nothing.
        const { diagnostics, warnings } = await check(state(['Ana b1', 'Ana b1']));
        expect([codes(diagnostics), warnings]).toEqual([['multiplicity-violated'], undefined]);
    });

    test('can be what the state is an example of', async () => {
        for (const name of ['oneBikeEach', 'Person.oneBikeEach']) for (const run of [evaluate, check]) {
            const { diagnostics, warnings, expected, tested } = await run(state(two, `expect violation of ${name}`));
            expect([diagnostics, warnings, expected, tested]).toEqual([[], undefined, undefined, 1]);
        }
        const absent = await evaluate(state(['Ana b1'], 'expect violation of oneBikeEach'));
        expect(absent.diagnostics).toMatchObject([{ code: 'expected-violation-absent', message: expect.stringContaining('does not refute oneBikeEach') }]);
        const broken = await evaluate(state(['Ana b1', 'Ana b1'], 'expect violation of oneBikeEach, Bicycle.loan [0..1]'));
        expect(broken.diagnostics).toMatchObject([{ code: 'expectation-not-tested', message: expect.stringContaining('an example of multiplicity-violated') }]);
        const unknown = await check(state(two, 'expect violation of oneBike'));
        expect(unknown.diagnostics).toMatchObject([{ code: 'expected-violation-unresolved', message: expect.stringContaining('No invariant or conjecture is named oneBike.') }]);
        const quoted = await check(state(two, 'expect violation of "noBikeTwice"'));
        expect(quoted.diagnostics).toMatchObject([{ message: 'noBikeTwice is the name of a conjecture. Write it without quotation marks.' }]);
    });

    test('is refuted once by a history, at the first position that does', async () => {
        const person = (id: string) => ({ id, nature: 'endurant', status: 'mutable', classes: ['people::Person'], values: {} });
        const at = (...ids: string[]) => ({ individuals: Object.fromEntries(ids.map(id => [id, person(id)])), types: {}, links: [] });
        const history = { states: [at(), at('Ana', 'Bo'), at('Ana', 'Bo', 'Cy'), at('Ana')] } as unknown as SimulationHistory;
        const request = { ontology: 'ontology people\nkind Person', axioms: 'conjecture few: #Person.instances < 2', history };
        expect((await evaluateHistory({ ...request, position: 0 })).warnings).toBeUndefined();
        expect((await evaluateHistory({ ...request, position: 3 })).warnings?.map(w => w.message)).toEqual([expect.stringMatching(/^At position 1: few is false, where Person\.instances = \{Ana, Bo\}\. This/)]);
    });
});

describe('a conjecture in a document of axioms', () => {
    const found = async (rules: string, structure = ontology) => (await checkAxioms({ ontology: structure, axioms: rules })).diagnostics.map(d => d.message);

    test('is checked as an invariant is', async () => {
        for (const [formula, message] of [['some loans.bikes', 'bikes'], ['loans', 'formula'], ['some loans and', 'syntax'], ['loans.bike = 3', '3']]) {
            const [asInvariant, asConjecture] = await Promise.all(['invariant', 'conjecture'].map(async word => {
                const { diagnostics } = await checkAxioms({ ontology, axioms: `context Person { ${word} c: ${formula} }` });
                return diagnostics.map(d => [d.code, d.message]);
            }));
            expect(asConjecture, message).toEqual(asInvariant);
            expect(asConjecture).toHaveLength(1);
        }
        expect(await found('conjecture c: some Persn.instances')).toHaveLength(1);
    });

    test('has a name that no invariant of the same type has', async () => {
        expect(await found('context Person { conjecture a: true invariant a: true }')).toEqual(Array(2).fill('A conjecture and an invariant named Person.a.'));
        expect(await found('conjecture a: true conjecture a: true')).toEqual(Array(2).fill('Two conjectures named a.'));
        expect(await found('conjecture a: true context Person { conjecture a: true }')).toEqual([]);
    });

    test('proves nothing that the axioms leave open', async () => {
        const phases = 'ontology people\nkind Person { age: number }\nphase Child specializes Person\nphase Adult specializes Person\ndisjoint complete genset ages { general Person specifics Child, Adult }';
        const found = async (more: string) => {
            const { diagnostics, warnings = [] } = await checkAxioms({ ontology: phases, axioms: `definition: Child iff age < 18\ndefinition: Adult iff age > 18\n${more}` });
            return codes([...diagnostics, ...warnings]);
        };
        const each = await Promise.all(['', 'context Person { invariant never: age != 18 }', 'context Person { conjecture never: age != 18 }'].map(found));
        expect(each).toEqual([['defined-specifics-incomplete'], [], ['defined-specifics-incomplete']]);
    });

    test('is not told that it is always true', async () => {
        const hints = async (word: string) => codes((await checkAxioms({ ontology, axioms: `context Loan { ${word}: some bike }` })).hints);
        expect([await hints('invariant'), await hints('conjecture')]).toEqual([['invariant-redundant'], []]);
    });

    test('leaves its word usable as a name', async () => {
        const structure = 'ontology mathematics\nkind Theorem { conjecture: string }\nrelation Theorem [*] -- [*] (lemmas) Theorem';
        expect((await evaluateState({ ontology: structure, axioms: 'context Theorem { conjecture conjecture: conjecture != "" }',
            state: 'state S of mathematics { individual conjecture instanceOf Theorem { conjecture = "a" } expect: conjecture.conjecture = "a" }' })).diagnostics).toEqual([]);
        expect(await found('context Theorem { definition: conjecture = "a" }', structure)).toEqual([]);
    });

    test('is written in no other document', async () => {
        const [error] = (await evaluate(state(two, 'conjecture c: #Ana.loans = 2'))).diagnostics;
        expect(error.message).toBe('A state gives facts. Write a conjecture in a document of axioms, or "expect: …" for what holds in this state.');
        expect(error.repairs?.map(r => r.title)).toEqual(['Write "expect: …"']);
        const [found] = await new TontoSession({}).validateText('ontology fleet\nkind Person\nconjecture few: some Person');
        expect(found.message).toContain('Write a conjecture in an .axioms document.');
    });

    test('is laid out like an invariant', () => {
        expect(formatStandalone('axioms', 'axioms a of fleet\nconjecture  c :true\ncontext Person{conjecture:#loans<=1}'))
            .toBe(formatStandalone('axioms', 'axioms a of fleet\ninvariant  c :true\ncontext Person{invariant:#loans<=1}')!.replaceAll('invariant', 'conjecture'));
    });
});

describe('the conjectures of an ontology', () => {
    const files = {
        'fleet.tonto': ontology.replace('ontology fleet', 'ontology fleet axioms rules'), 'rules.axioms': axioms,
        'rental.tonto': 'ontology rental axioms prices\nimport fleet from <fleet.tonto>\nsubkind Tourist specializes fleet.Person\nkind Shop', 'prices.axioms': 'axioms prices of rental\nconjecture shops: some Shop.instances',
        'Monday.state': state(two), 'Sunday.state': 'state Sunday of rental {\n    individual Kim instanceOf Tourist\n    individual b1 instanceOf fleet.Bicycle\n    individual b2 instanceOf fleet.Bicycle\n' +
            '    individual l1 instanceOf fleet.Loan { borrower = Kim bike = b1 }\n    individual l2 instanceOf fleet.Loan { borrower = Kim bike = b2 }\n}'
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const uri = (name: string) => URI.file(join(folder, name)).toString();

    test('are its own, and do not come along with an import', async () => {
        const diagnostics = await new TontoSession({ workspace: [folder] }).validateFiles([join(folder, 'Monday.state'), join(folder, 'Sunday.state')]);
        const found = diagnostics.filter(d => d.code === 'conjecture-refuted');
        expect(found.map(d => [basename(d.file), d.message.split(' is')[0], d.line])).toEqual([['Monday.state', 'oneBikeEach', 1], ['Sunday.state', 'shops', 1]]);
        expect(found[0].fixes?.map(f => f.title)).toEqual(['Write "expect violation of Person.oneBikeEach"']);
    });

    test('are reported where they are written, once for all the states that refute them', async () => {
        const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-refuted-'))), write = (name: string, text: string) => writeFileSync(join(root, name), text);
        const read = async (...names: string[]) => (await new TontoSession({ workspace: [root] }).validateFiles(names.map(name => join(root, name)))).filter(d => d.code === 'conjecture-refuted' && d.file.endsWith('.axioms')).map(d => [d.severity, d.line, d.column, d.message]);
        const named = (name: string, more = '') => state(two, more).replace('state Monday', `state ${name}`);
        const end = 'so it does not follow from them. Correct it, or add the axiom that is missing. If';
        for (const name of ['fleet.tonto', 'rules.axioms'] as const) write(name, files[name]);
        write('Monday.state', named('Monday'));
        expect(await read('.')).toEqual([['warning', 5, 5, `oneBikeEach is false in Monday.state, which satisfies the axioms, ${end} that state is meant to show this, write "expect violation of" there.`]]);
        // Whoever asks about the state is told there.
        expect(await read('Monday.state')).toEqual([]);
        for (const name of ['Tuesday', 'Wednesday']) write(`${name}.state`, named(name));
        expect((await read('.')).map(([, , , message]) => message)).toEqual([`oneBikeEach is false in Monday.state, Tuesday.state and Wednesday.state, which satisfy the axioms, ${end} one of those states is meant to show this, write "expect violation of" there.`]);
        for (const name of ['Thursday', 'Friday']) write(`${name}.state`, named(name));
        expect((await read('.'))[0][3]).toMatch(/^oneBikeEach is false in Friday.state, Monday.state, Thursday.state and 2 other states, which/);
        // One that is meant as the counterexample is enough to know that its author knows.
        write('Tuesday.state', named('Tuesday', 'expect violation of oneBikeEach'));
        expect(await read('.')).toEqual([]);
    });

    test('are found, shown, completed and renamed with their uses', async () => {
        const services = createTontoServices(NodeFileSystem), { shared, Tonto } = services, { workspace } = shared;
        publicationWorkspace(shared).configure([folder]);
        await workspace.WorkspaceManager.initializeWorkspace([{ name: 'w', uri: URI.file(folder).toString() }]);
        await workspace.DocumentBuilder.build(workspace.LangiumDocuments.all.toArray(), { validation: true });
        const meant = state(two, 'expect violation of oneBikeEach'), lines = meant.split('\n');
        const documents = [{ source: uri('rules.axioms'), text: axioms }, { source: uri('Monday.state'), text: meant }];
        const request = { documents, selections: { roots: [URI.file(folder).toString()], problems: [],
            selected: [{ root: URI.file(folder).toString(), ontology: 'fleet', files: [uri('rules.axioms')], at: { source: uri('fleet.tonto'), line: 1, column: 1 } }] } };
        const position = { line: lines.length - 2, character: lines.at(-2)!.length - 1 };
        const { edit } = await standaloneRename(shared, { ...request, uri: uri('Monday.state'), position, newName: 'atMostOne' });
        expect(Object.entries(edit!.changes!).map(([source, edits]) => [source.split('/').at(-1), edits.map(e => e.range.start.line + 1)])).toEqual([['rules.axioms', [5]], ['Monday.state', [lines.length - 1]]]);

        const shown = async (source: string, text: string, word: string) => {
            const offset = text.indexOf(word), before = text.slice(0, offset).split('\n');
            return (await standaloneHover(shared, { ...request, uri: uri(source), position: { line: before.length - 1, character: before.at(-1)!.length + 1 } }))?.contents ?? '';
        };
        expect(JSON.stringify(await shown('rules.axioms', axioms, 'conjecture'))).toContain('should follow from the axioms');
        expect(JSON.stringify(await shown('Monday.state', meant, 'oneBikeEach'))).toContain('#loans <= 1');

        const provider = Tonto.lsp.HoverProvider as TontoHoverProvider, document = workspace.LangiumDocuments.getDocument(URI.parse(uri('fleet.tonto')))!;
        provider.axiomsAbout = (document, nodes) => axiomsAbout(shared, document, nodes);
        const about = async (name: string) => ((await provider.getHoverContent(document, { textDocument: { uri: uri('fleet.tonto') },
            position: document.textDocument.positionAt(files['fleet.tonto'].indexOf(name) + 1) }))?.contents as MarkupContent).value;
        expect(await about('Person')).toMatch(/\*conjectures\*: \[oneBikeEach\]\([^)]*\), \[line 6\]/);
        expect(await about('Borrower')).toMatch(/\*conjectures inherited from\* `Person`: \[oneBikeEach\]/);

        const offered = (source: string, text: string, axioms?: string) => standaloneSymbols(publicationWorkspace(shared), { document: { source: uri(source), text: text.replace('§', '') }, offset: text.indexOf('§'),
            axioms: axioms ? [{ source: uri('rules.axioms'), text: axioms }] : [] }).map(s => s.label);
        expect(offered('Monday.state', state(two, 'expect violation of §'), axioms).slice(0, 3)).toEqual(['small', 'oneBikeEach', 'noBikeTwice']);
        expect(offered('rules.axioms', 'axioms rules of fleet\n§')).toContain('conjecture');
        expect(offered('rules.axioms', 'axioms rules of fleet\ncontext Person {\n    §\n}')).toContain('conjecture');
        expect(offered('rules.axioms', 'axioms rules of fleet\ncontext Person {\n    conjecture c: some §\n}')).toContain('loans');
    });

    test('are no part of what the gUFO export writes', async () => {
        const written = async (rules: string) => {
            writeFileSync(join(folder, 'rules.axioms'), rules);
            const { files, diagnostics } = await new TontoSession({ workspace: [folder] }).gufoFiles([join(folder, 'fleet.tonto')], { snapshot: true });
            return [files.map(f => f.content), diagnostics.map(d => d.message)];
        };
        const kept = axioms.split('\n').filter(line => !line.includes('conjecture')).join('\n').replace('context Person {\n}', '');
        expect(await written(axioms)).toEqual(await written(kept));
        writeFileSync(join(folder, 'rules.axioms'), axioms);
    });
});

describe('an export to a language of logic', () => {
    const exported = async (format: TranslationName, request: Partial<StateRequest> = {}) => {
        const { found, theory } = await resolveAxioms({ ontology, axioms, ...request } as StateRequest);
        expect(found.diagnostics).toEqual([]);
        const { text, warnings } = translate(theory!, format, 'fleet', 'fleet.tonto');
        expect(warnings).toEqual([]);
        return text;
    };

    test.runIf(isInstalled('souffle'))('lists what the facts refute, if they violate nothing', async () => {
        const rows = async (loans: string[], more = '') => {
            const out = mkdtempSync(join(folder, 'run-')), file = join(out, 'program.dl');
            writeFileSync(file, await exported('datalog', { state: state(loans, more) }));
            const { stderr, status } = spawnSync('souffle', ['-w', '-D', out, file], { encoding: 'utf8' });
            expect([status, stderr]).toEqual([0, '']);
            return ['violation', 'refuted'].map(name => readFileSync(join(out, `${name}.csv`), 'utf8').split('\n').slice(0, -1).map(row => row.split('\t').slice(name === 'refuted' ? 0 : 2).join(' ')));
        };
        expect(await rows(['Ana b1', 'Bo b2'])).toEqual([[], []]);
        expect(await rows(two)).toEqual([[], ['oneBikeEach Ana']]);
        expect(await rows(['Ana b1', 'Ana b1'])).toEqual([['b1'], []]);
        // The state is valid although it does not give what it expects.
        expect((await rows(two, 'expect: no Ana.loans'))[1]).toEqual(['oneBikeEach Ana']);
    });

    const goal = /tff\(goal, conjecture,\s*([^]*)\)\.\n/, define = /tff\((\w+), definition,/g;
    test('asks a prover for all of them, unless there is a query, and for none in a state', async () => {
        const text = await exported('tptp');
        expect([...text.matchAll(define)].map(m => m[1])).toEqual(['oneBikeEach', 'conjecture_2', 'noBikeTwice']);
        expect(goal.exec(text)![1]).toBe('(oneBikeEach & conjecture_2 & noBikeTwice)');
        expect(goal.exec(await exported('tptp', { queries: ['some Loan.instances'] }))![1]).toBe('? [Instances: thing]: loan(Instances)');
        expect(goal.exec(await exported('tptp', { state: state(two) }))![1]).not.toContain('oneBikeEach');
        expect(await exported('tptp', { axioms: 'definition: Borrower iff some loans' })).not.toMatch(goal);
    });

    test.runIf(isInstalled('vampire'))('lets a prover show which of them follow', async () => {
        const text = await exported('tptp');
        const says = (name: string) => /SZS status (\w+)/.exec(spawnSync('vampire', ['--mode', 'casc', '-t', '20'], { input: text.replace(goal, `tff(goal, conjecture, ${name}).\n`), encoding: 'utf8' }).stdout)?.[1];
        expect(['oneBikeEach', 'conjecture_2', 'noBikeTwice'].map(says)).toEqual(['CounterSatisfiable', 'Theorem', 'Theorem']);
    }, 90_000);

    test('gives Alloy a command for each, which a violated axiom does not satisfy', async () => {
        const model = await exported('alloy'), [, valid] = /pred valid \{([^}]*)\}/.exec(model)!;
        for (const name of ['oneBikeEach', 'conjecture_2', 'noBikeTwice']) {
            expect(model).toContain(`check ${name}_follows { valid implies ${name} } for `);
            expect(valid).not.toContain(name);
        }
        expect(model).toContain('// Conjecture "Borrower(self) implies some loans.bike"\npred conjecture_2 {');
        expect(await exported('alloy', { state: state(two) })).toContain('check oneBikeEach_holds { valid implies oneBikeEach } for ');
    });
});
