import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
import { checkAxioms, checkStandalone, evaluateState, resolveAxioms, type StateRequest } from '../src/state/evaluate.js';
import { formatStandalone } from '../src/state/format.js';
import { link } from '../src/state/link.js';
import { createTontoServices } from '../src/tonto-module.js';
import { translate, type TranslationName } from '../src/translations.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-independence-')));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const ontology = `ontology fleet
kind Person { age: number }
role Borrower specializes Person
kind Bicycle
relator Loan {
    @mediation (loans) [*] -- involvesBorrower -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- involvesBike -- [1] (const bike) Bicycle
}`;
const axioms = `axioms rules of fleet
definition: Borrower iff some loans
context Person {
    independence oneBikeEach: #loans <= 1
    independence: some loans implies age > 9
}
independence someLoan: some Loan.instances`;
/** Each pair is a loan of a bike to a person of 18 years. */
const state = (loans: string[], more = '') => {
    const pairs = loans.map(l => l.split(' ')), each = (i: number) => [...new Set(pairs.map(p => p[i]))];
    return `state Monday of fleet {
${[...each(0).map(x => `    individual ${x} instanceOf Person { age = 18 }`), ...each(1).map(x => `    individual ${x} instanceOf Bicycle`),
    ...pairs.map(([x, y], i) => `    individual l${i + 1} instanceOf Loan { borrower = ${x} bike = ${y} }`)].join('\n')}
${more}
}`;
};
const evaluate = (text: string, rules = axioms) => evaluateState({ ontology, axioms: rules, state: text });
const check = async (text: string, rules = axioms) => checkStandalone(await link(ontology), [{ source: 'rules', text: rules }], text);
const codes = (found: { code: string }[] = []) => found.map(d => d.code);

describe('an independence claim in a state', () => {
    test('is on one side or the other, and neither is reported', async () => {
        const sides = async (loans: string[]) => {
            const { diagnostics, warnings, information, hints, expected, tested, independences } = await evaluate(state(loans));
            expect([diagnostics, warnings, information, hints, expected, tested]).toEqual([[], undefined, undefined, undefined, undefined, undefined]);
            return independences!.map(({ source, line, holds }) => `${source} ${line} ${holds}`);
        };
        // A claim of a context is about each of its instances, of which there can be none.
        expect(await sides([])).toEqual(['axioms 4 true', 'axioms 5 true', 'axioms 7 false']);
        expect(await sides(['Ana b1', 'Bo b2'])).toEqual(['axioms 4 true', 'axioms 5 true', 'axioms 7 true']);
        expect(await sides(['Ana b1', 'Ana b2', 'Bo b3'])).toEqual(['axioms 4 false', 'axioms 5 true', 'axioms 7 true']);
        // A check has nothing to find out about it.
        const checked = await check(state(['Ana b1', 'Ana b2']));
        expect([checked.diagnostics, checked.warnings, checked.independences]).toEqual([[], undefined, undefined]);
    });

    test('is nothing that it violates, by name or by text', async () => {
        const message = (name: string) => `${name} is an independence claim. A state can make its formula true or false, so none violates it. To say which of the two it is here, write "expect: …" with a formula.`;
        for (const name of ['oneBikeEach', 'Person.oneBikeEach', '"some loans implies age > 9"', 'Person."some loans implies age > 9"', 'someLoan']) for (const run of [evaluate, check]) {
            const { diagnostics } = await run(state(['Ana b1', 'Ana b2'], `expect violation of ${name}`));
            expect(diagnostics, name).toMatchObject([{ code: 'expected-violation-unresolved', message: message(name), repairs: [{ title: 'Stop expecting it' }] }]);
        }
        // An invariant that says the same is what is meant.
        expect((await evaluate(state(['Ana b1', 'Ana b2'], 'expect violation of "#loans <= 1"'), 'context Person { independence: #loans <= 1 invariant: #loans <= 1 }')).diagnostics).toEqual([]);
        expect((await evaluate(state(['Ana b1'], 'expect: not (all p: Person | #p.loans <= 1)'))).diagnostics).toMatchObject([{ code: 'expectation-failed' }]);
    });
});

describe('an independence claim in a document of axioms', () => {
    const found = async (rules: string, structure = ontology) => (await checkAxioms({ ontology: structure, axioms: rules })).diagnostics.map(d => d.message);

    test('is checked as a conjecture is', async () => {
        for (const formula of ['some loans.bikes', 'loans', 'some loans and', 'loans.bike = 3']) {
            const [asConjecture, asIndependence] = await Promise.all(['conjecture', 'independence'].map(async word =>
                (await checkAxioms({ ontology, axioms: `context Person { ${word} c: ${formula} }` })).diagnostics.map(d => [d.code, d.message])));
            expect(asIndependence, formula).toEqual(asConjecture);
            expect(asIndependence).toHaveLength(1);
        }
    });

    test('has a name that no invariant or conjecture of the same type has', async () => {
        expect(await found('context Person { invariant a: true independence a: true }')).toEqual(Array(2).fill('An invariant and an independence claim named Person.a.'));
        expect(await found('independence a: true conjecture a: true')).toEqual(Array(2).fill('An independence claim and a conjecture named a.'));
        expect(await found('independence a: true independence a: true')).toEqual(Array(2).fill('Two independence claims named a.'));
        expect(await found('independence a: true context Person { independence a: true }')).toEqual([]);
    });

    test('adds nothing to the axioms', async () => {
        const phases = 'ontology people\nkind Person { age: number }\nphase Child specializes Person\nphase Adult specializes Person\ndisjoint complete genset ages { general Person specifics Child, Adult }';
        const each = await Promise.all(['invariant', 'independence'].map(async word => {
            const { diagnostics, warnings = [] } = await checkAxioms({ ontology: phases, axioms: `definition: Child iff age < 18\ndefinition: Adult iff age > 18\ncontext Person { ${word} never: age != 18 }` });
            return codes([...diagnostics, ...warnings]);
        }));
        expect(each).toEqual([[], ['defined-specifics-incomplete']]);
        const hints = async (word: string) => codes((await checkAxioms({ ontology, axioms: `context Loan { ${word}: some bike }` })).hints);
        expect([await hints('invariant'), await hints('independence')]).toEqual([['invariant-redundant'], []]);
    });

    test('leaves its word usable as a name, also of a conjecture', async () => {
        const structure = 'ontology politics\nkind Country { independence: date [0..1] }';
        expect((await evaluateState({ ontology: structure, axioms: 'context Country { independence independence: some independence conjecture independent: true }',
            state: 'state S of politics { individual independence instanceOf Country { independence = date "1822-09-07" } expect: some independence.independence }' })).diagnostics).toEqual([]);
        expect(await found('context Country { definition: independence = date "1822-09-07" }', structure)).toEqual([]);
        expect(await found('conjecture independence: true\ninvariant independent: true')).toEqual([]);
    });

    test('is written in no other document, and has one word', async () => {
        const [error] = (await evaluate(state(['Ana b1'], 'independence c: #Ana.loans = 2'))).diagnostics;
        expect(error.message).toBe('A state gives facts. Write an independence claim in a document of axioms, or "expect: …" for what holds in this state.');
        expect(error.repairs?.map(r => r.title)).toEqual(['Write "expect: …"']);
        const [elsewhere] = await new TontoSession({}).validateText('ontology fleet\nkind Person\nindependence few: some Person');
        expect(elsewhere.message).toContain('Write an independence claim in an .axioms document.');
        expect(await found('independent few: some Person.instances')).toEqual(['Write "independence" for "independent".']);
        expect(await found('independence "at most one": some Person.instances')).toEqual(['The name of an independence claim is one word, as in "independence atMostOne: …".']);
        // An unfinished one does not take the word below it for its name.
        expect((await checkAxioms({ ontology, axioms: 'independence\ninvariant: true' })).diagnostics).toMatchObject([{ code: 'syntax-error', line: expect.any(Number) }]);
    });

    test('is laid out like an invariant', () => {
        expect(formatStandalone('axioms', 'axioms a of fleet\nindependence  c :true\ncontext Person{independence:#loans<=1}'))
            .toBe(formatStandalone('axioms', 'axioms a of fleet\ninvariant  c :true\ncontext Person{invariant:#loans<=1}')!.replaceAll('invariant', 'independence'));
    });
});

describe('the independence claims of an ontology', () => {
    const files = {
        'fleet.tonto': ontology.replace('ontology fleet', 'ontology fleet axioms rules'), 'rules.axioms': axioms,
        'rental.tonto': 'ontology rental axioms prices\nimport fleet from <fleet.tonto>\nsubkind Tourist specializes fleet.Person', 'prices.axioms': 'axioms prices of rental\nindependence tourists: some Tourist.instances'
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const uri = (name: string) => URI.file(join(folder, name)).toString();

    test('are its own, and do not come along with an import', async () => {
        writeFileSync(join(folder, 'Kim.state'), 'state Kim of rental {\n    individual Kim instanceOf Tourist { age = 30 }\n    expect violation of fleet.someLoan\n}');
        const [error] = await new TontoSession({ workspace: [folder] }).validateFiles([join(folder, 'Kim.state')]);
        expect(error.message).toMatch(/^No invariant or conjecture is named fleet\.someLoan\./);
    });

    test('are found, shown, completed and renamed', async () => {
        const services = createTontoServices(NodeFileSystem), { shared, Tonto } = services, { workspace } = shared;
        publicationWorkspace(shared).configure([folder]);
        await workspace.WorkspaceManager.initializeWorkspace([{ name: 'w', uri: URI.file(folder).toString() }]);
        await workspace.DocumentBuilder.build(workspace.LangiumDocuments.all.toArray(), { validation: true });
        const documents = [{ source: uri('rules.axioms'), text: axioms }], request = { documents, selections: { roots: [URI.file(folder).toString()], problems: [],
            selected: [{ root: URI.file(folder).toString(), ontology: 'fleet', files: [uri('rules.axioms')], at: { source: uri('fleet.tonto'), line: 1, column: 1 } }] } };
        const placeOf = (word: string) => {
            const before = axioms.slice(0, axioms.indexOf(word)).split('\n');
            return { line: before.length - 1, character: before.at(-1)!.length + 1 };
        };
        const { edit } = await standaloneRename(shared, { ...request, uri: uri('rules.axioms'), position: placeOf('oneBikeEach'), newName: 'atMostOne' });
        expect(Object.values(edit!.changes!).flat().map(e => e.range.start.line + 1)).toEqual([4]);
        expect(JSON.stringify((await standaloneHover(shared, { ...request, uri: uri('rules.axioms'), position: placeOf('independence') }))?.contents)).toContain('should leave open');

        const provider = Tonto.lsp.HoverProvider as TontoHoverProvider, document = workspace.LangiumDocuments.getDocument(URI.parse(uri('fleet.tonto')))!;
        provider.axiomsAbout = (document, nodes) => axiomsAbout(shared, document, nodes);
        const about = async (name: string) => ((await provider.getHoverContent(document, { textDocument: { uri: uri('fleet.tonto') },
            position: document.textDocument.positionAt(files['fleet.tonto'].indexOf(name) + 1) }))?.contents as MarkupContent).value;
        expect(await about('Person')).toMatch(/\*independence claims\*: \[oneBikeEach\]\([^)]*\), \[line 5\]/);
        expect(await about('Borrower')).toMatch(/\*independence claims inherited from\* `Person`: \[oneBikeEach\]/);

        const offered = (source: string, text: string, axioms?: string) => standaloneSymbols(publicationWorkspace(shared), { document: { source: uri(source), text: text.replace('§', '') }, offset: text.indexOf('§'),
            axioms: axioms ? [{ source: uri('rules.axioms'), text: axioms }] : [] }).map(s => s.label);
        expect(offered('rules.axioms', 'axioms rules of fleet\n§')).toContain('independence');
        expect(offered('rules.axioms', 'axioms rules of fleet\ncontext Person {\n    independence c: some §\n}')).toContain('loans');
        // No state violates one.
        expect(offered('Monday.state', state(['Ana b1'], 'expect violation of §'), axioms).filter(label => /oneBikeEach|someLoan|age > 9/.test(label))).toEqual([]);
    });

    test('are no part of what the gUFO and the plain OWL export write, nor of their shapes', async () => {
        const written = async (rules: string) => {
            writeFileSync(join(folder, 'rules.axioms'), rules);
            const session = new TontoSession({ workspace: [folder] }), paths = [join(folder, 'fleet.tonto')], all = [await session.gufoFiles(paths, { snapshot: true }), await session.owlFiles(paths, { snapshot: true })];
            return all.map(({ files, diagnostics }) => [files.map(f => f.content), diagnostics.map(d => d.message)]);
        };
        expect(await written(axioms)).toEqual(await written('axioms rules of fleet\ndefinition: Borrower iff some loans'));
        writeFileSync(join(folder, 'rules.axioms'), axioms);
    });

    test('are both of their questions in Alloy, and are said to be left out elsewhere', async () => {
        const exported = async (format: TranslationName, request: Partial<StateRequest> = {}) => translate((await resolveAxioms({ ontology, axioms, ...request } as StateRequest)).theory!, format, 'fleet', 'fleet.tonto');
        const { text, warnings } = await exported('alloy'), [, valid] = /pred valid \{([^}]*)\}/.exec(text)!;
        expect(warnings).toEqual([]);
        for (const name of ['oneBikeEach', 'independence_2', 'someLoan']) {
            expect(text).toContain(`run ${name}_can_be_true { valid and ${name} } for `);
            expect(text).toContain(`run ${name}_can_be_false { valid and not ${name} } for `);
            expect(text).not.toContain(`check ${name}`);
            expect(valid).not.toContain(name);
        }
        const kept = 'axioms rules of fleet\ndefinition: Borrower iff some loans', meanwhile = { state: state(['Ana b1']) };
        for (const [format, request, reason] of [['datalog', {}, 'since a program only computes what follows from its facts'], ['tptp', {}, 'since a problem has one goal'], ...(['alloy', 'datalog', 'tptp'] as const).map(format => [format, meanwhile, 'since it asks for two states, and this is one.'] as const)] as const) {
            const found = await exported(format, request);
            expect(found.warnings.map(w => [w.code, w.line]), format).toEqual([4, 5, 7].map(line => [`${format}-axiom-withheld`, line]));
            expect(found.warnings[0].message).toContain(`leaves out oneBikeEach, ${reason}`);
            // Not a word of them is in the text.
            expect(found.text).toBe((await exported(format, { ...request, axioms: kept })).text);
        }
    });
});
