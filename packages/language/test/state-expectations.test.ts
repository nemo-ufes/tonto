import { EmptyFileSystem, URI } from 'langium';
import { describe, expect, test } from 'vitest';
import { AXIOM_PATTERNS } from '../src/cli/axiom-patterns.js';
import { standaloneSymbols } from '../src/lsp/standalone-completion.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { standaloneHover } from '../src/lsp/standalone-hover.js';
import { standaloneMeaning, standaloneRename } from '../src/lsp/standalone-names.js';
import { checkStandalone, evaluateState } from '../src/state/evaluate.js';
import { link } from '../src/state/link.js';
import { formatStandalone } from '../src/state/format.js';
import { createTontoServices } from '../src/tonto-module.js';

const ontology = `ontology library
kind Person { age: number [0..1] name: string }
kind Book { title: string }
phase Adult specializes Person
phase Child specializes Person
disjoint complete genset ages { general Person specifics Adult, Child }
role Borrower specializes Person
relator Loan {
    @mediation (loans) [1..*] -- [1] (const borrower) Borrower
    @mediation (loans) [*] -- [1] (const book) Book
}`;
const axioms = `axioms rules of library
Adult iff some age and age >= 18
Child iff not (some age and age >= 18)
Borrower iff some loans
context Loan {
    invariant adult: some borrower.age implies borrower.age >= 12
}
context Person {
    invariant named: name != ""
}
invariant quiet: #Loan.instances < 3`;
const facts = `
    individual Emma instanceOf Book { title = "Emma" }
    individual Ana instanceOf Person { age = 30 name = "Ana" }
    individual Bo instanceOf Person { age = 9 name = "Bo" }
    individual L1 instanceOf Loan { borrower = Ana book = Emma }`;
const state = (expectations: string, more = '') => `state Monday of library {${facts}\n${more}\n${expectations}\n}`;
const evaluate = (text: string, queries?: string[]) => evaluateState({ ontology, axioms, state: text, queries });
const check = async (text: string, options?: Parameters<typeof checkStandalone>[3]) => checkStandalone(await link(ontology), [{ source: 'rules', text: axioms }], text, options);
const codes = ({ diagnostics }: { diagnostics: { code: string }[] }) => diagnostics.map(d => d.code);
const minor = 'individual L2 instanceOf Loan { borrower = Bo book = Emma }';

describe('formulas that a state expects', () => {
    test('are true in it, or are reported with what they are about', async () => {
        const good = await evaluate(state('expect: Borrower.instances = {Ana}\nexpect: Bo in Child.instances and not Borrower(Bo)'));
        expect(good.diagnostics).toEqual([]);
        expect(good.tested).toBe(2);
        const bad = await evaluate(state('expect: Borrower.instances = {Bo}'));
        expect(bad.diagnostics).toMatchObject([{ source: 'state', line: 7, column: 1, code: 'expectation-failed',
            message: '"Borrower.instances = {Bo}" is false in this state, where Borrower.instances = {Ana}.' }]);
        expect(bad.tested).toBeUndefined();
    });

    test('are checked as formulas, also where the state is not evaluated', async () => {
        for (const [formula, code] of [['Person.instances', 'expression-type-mismatch'], ['some Persn.instances', 'navigation-end-unresolved'],
            ['self.age = 3', 'navigation-end-unresolved'], ['Ana.loans = 3', 'expression-type-mismatch'], ['Bo.loans = {}', 'navigation-end-unresolved']]) {
            expect(codes(await check(state('expect: ' + formula)))).toEqual([code]);
            expect(codes(await evaluate(state('expect: ' + formula)))).toEqual([code]);
        }
    });

    test('warn of a value only where this state lacks it', async () => {
        expect((await evaluate(state('expect: Ana.age > 18'))).warnings).toBeUndefined();
        const absent = await evaluate(state('expect: not (Cy.age > 18)', 'individual Cy instanceOf Person { name = "Cy" }'));
        expect(absent.diagnostics).toEqual([]);
        expect(absent.warnings).toMatchObject([{ code: 'operand-may-be-absent' }]);
        expect((await check(state('expect: Ana.age > 18'))).warnings).toBeUndefined();
        expect((await check(state('expect: some Ana.loans'))).hints).toBeUndefined();
    });
});

describe('violations that a state expects', () => {
    test('an invariant goes by its name, and is no error then', async () => {
        for (const name of ['adult', 'Loan.adult']) {
            const result = await evaluate(state('expect violation of ' + name, minor), ['Borrower.instances']);
            expect(result.diagnostics).toEqual([]);
            expect(result.expected).toMatchObject([{ code: 'invariant-violated', message: expect.stringContaining('adult fails for L2') }]);
            expect(result.answers).toEqual([{ query: 'Borrower.instances', result: '{Ana, Bo}' }]);
        }
    });

    test('another violation is still an error, and so is one that does not occur', async () => {
        expect(codes(await evaluate(state('expect violation of quiet', minor)))).toEqual(['invariant-violated']);
        const absent = await evaluate(state('expect violation of quiet, named'));
        expect(absent.diagnostics.map(d => d.message)).toEqual([expect.stringContaining('does not violate quiet'), expect.stringContaining('does not violate named')]);
        expect(codes(absent)).toEqual(['expected-violation-absent', 'expected-violation-absent']);
    });

    test('a rule of the language goes by its code', async () => {
        const nobody = 'individual L3 instanceOf Loan { borrower = Ana }';
        const result = await evaluate(state('expect violation of "multiplicity-violated"\nexpect: L3 in Ana.loans', nobody));
        expect([result.diagnostics, result.expected?.map(d => d.code), result.tested]).toEqual([[], ['multiplicity-violated'], 1]);
        expect(codes(await check(state('expect violation of "multiplicity-violated"', nobody)))).toEqual([]);
        for (const [list, message] of [['"adult"', 'without quotation marks'], ['"syntax-error"', 'no code of a violation'], ['adul', 'The axioms name Loan.adult, Person.named, quiet.']]) {
            const { diagnostics } = await check(state('expect violation of ' + list));
            expect(diagnostics).toMatchObject([{ code: 'expected-violation-unresolved', message: expect.stringContaining(message) }]);
        }
    });

    test('one that ends the evaluation leaves the other expectations untested', async () => {
        const both = 'individual X instanceOf Person, Book { name = "X" title = "X" }';
        for (const run of [evaluate, check]) {
            expect(codes(await run(state('expect violation of "invalid-ultimate-sortal"', both)))).toEqual([]);
            const { diagnostics } = await run(state('expect violation of "invalid-ultimate-sortal", quiet\nexpect: some Loan.instances', both));
            expect(codes({ diagnostics })).toEqual(['expectation-not-tested', 'expectation-not-tested']);
        }
    });
});

describe('an axiom without a name', () => {
    const ontology = `ontology hotel
kind Guest { age: number email: string [0..1] }
kind Room { beds: number number: string }
kind Suite { beds: number }
relation Guest [*] -- sleepsIn -- [0..1] (room) Room`;
    const axioms = `axioms rules of hotel
context Guest {
    invariant: age < 130
    invariant grown: age >= 18
    unique email
}
context Room {
    invariant: beds > 0
    invariant:
        number != ""  // Every door has one.
}
context Suite {
    invariant: beds > 0
}
invariant: #Room.instances < 3
conjecture: all g: Guest | some g.room`;
    const facts = { old: 'individual Ana instanceOf Guest { age = 340 }', young: 'individual Ana instanceOf Guest { age = 12 }', fine: 'individual Ana instanceOf Guest { age = 30 }',
        twins: 'individual Ana instanceOf Guest { age = 30 email = "a" }\nindividual Bo instanceOf Guest { age = 31 email = "a" }',
        bare: 'individual r1 instanceOf Room { beds = 0 number = "" }', small: 'individual r1 instanceOf Room { beds = 0 number = "1" }\nindividual s1 instanceOf Suite { beds = 0 }' };
    const of = (fact: keyof typeof facts, entries: string) => `state Bad of hotel {\n${facts[fact]}\nexpect violation of ${entries}\n}`;
    const run = (fact: keyof typeof facts, entries: string) => evaluateState({ ontology, axioms, state: of(fact, entries) });
    /** A state after a repair of its first error. */
    const repaired = async (text: string, index = 0) => {
        const { diagnostics: [found] } = await evaluateState({ ontology, axioms, state: text }), fix = found.repairs![index];
        return [fix.title, TextDocument.applyEdits(TextDocument.create('', '', 0, text), fix.edits)];
    };

    test('is quoted as it is written, whatever the layout and the quotation marks', async () => {
        for (const [fact, entries] of [['old', '"age < 130"'], ['old', "'age<130'"], ['old', 'Guest."age   <\n 130"'], ['twins', '"unique email"'], ['twins', 'Guest."unique email"'],
            ['bare', `'number != ""', Room."beds > 0"`], ['bare', `"number != ''", Room."beds > 0"`], ['fine', '"all g: Guest | some g.room"']] as const) {
            expect([entries, codes(await run(fact, entries))]).toEqual([entries, []]);
        }
    });

    test('is told apart from any other that the state violates', async () => {
        expect((await run('young', '"age < 130"')).diagnostics.map(d => d.message)).toEqual(['grown fails for Ana, where age = 12.']);
        expect((await run('old', 'grown, "age < 130"')).diagnostics.map(d => d.message)).toEqual([expect.stringContaining('does not violate grown')]);
        expect((await run('fine', 'Guest."age < 130"')).diagnostics.map(d => d.message)).toEqual([expect.stringContaining('does not violate Guest."age < 130"')]);
        // Outside of any class, it is told apart from the same text in one.
        expect(codes(await run('small', 'Room."beds > 0"'))).toEqual(['invariant-violated']);
        expect(codes(await run('small', 'Room."beds > 0", Suite."beds > 0"'))).toEqual([]);
    });

    test('is not told by the code that all of them share', async () => {
        for (const [fact, entries, message, title, after] of [
            ['old', '"invariant-violated"', 'does not say which axiom. Write its name, or quote one that has no name as it is written. This state violates "age < 130".', 'Write "age < 130"', '"age < 130"'],
            ['bare', '"invariant-violated"', `This state violates Room."beds > 0" and 'number != ""'.`, `Write Room."beds > 0", 'number != ""'`, `Room."beds > 0", 'number != ""'`],
            ['young', '"invariant-violated"', 'This state violates grown.', 'Write grown', 'grown'],
            ['twins', '"invariant-violated"', 'This state violates "unique email".', 'Write "unique email"', '"unique email"'],
            ['young', 'grown, "invariant-violated"', 'This state violates no axiom that is not listed already.', 'Stop expecting it', 'grown'],
            ['fine', '"conjecture-refuted"', 'does not say which conjecture. Write its name, or quote one that has no name as it is written. This state refutes "all g: Guest | some g.room".',
                'Write "all g: Guest | some g.room"', '"all g: Guest | some g.room"']
        ] as const) {
            const { diagnostics, warnings } = await run(fact, entries);
            expect(diagnostics).toMatchObject([{ source: 'state', code: 'expected-violation-unresolved', message: expect.stringContaining(message) }]);
            expect(warnings).toBeUndefined();
            expect(await repaired(of(fact, entries))).toEqual([title, of(fact, after)]);
            expect(codes(await run(fact, after))).toEqual([]);
        }
    });

    test('is found for every pattern whose axioms lose their names', async () => {
        await Promise.all(AXIOM_PATTERNS.map(async ({ name, model, axioms, states: [, broken] }) => {
            const plain = { ontology: model.replace(/^(ontology\s+\w+)\s+axioms\s+\w+/m, '$1'), axioms: axioms.replace(/\b(invariant|conjecture)\s+\w+:/g, '$1:') };
            const vague = broken.replace(/(expect violation of ).*/, (line, head: string) => /"[a-z]+(-[a-z]+)+"/.test(line) ? line : `${head}"invariant-violated"`);
            const { diagnostics: [found] } = await evaluateState({ ...plain, state: vague });
            if (vague === broken) return expect([name, found]).toEqual([name, undefined]);
            const [fix] = found.repairs!, after = TextDocument.applyEdits(TextDocument.create('', '', 0, vague), fix.edits);
            expect([name, fix.title]).toEqual([name, expect.stringMatching(/^Write ["']/)]);
            expect([name, (await evaluateState({ ...plain, state: after })).diagnostics]).toEqual([name, []]);
        }));
    });

    test('is looked for when no axiom reads like that', async () => {
        for (const [fact, entries, message, titles] of [
            ['old', '"age < 120"', 'No axiom without a name reads "age < 120". This state violates "age < 130".', ['Write "age < 130"']],
            ['bare', 'Room."bed > 0", "number != 1"', 'No axiom of Room without a name reads "bed > 0". This state violates', ['Write Room."beds > 0"', `Write Room."beds > 0", 'number != ""'`, 'Write Suite."beds > 0"']],
            ['old', '"something else entirely"', 'This state violates "age < 130".', ['Write "age < 130"']],
            ['young', '"age >= 18"', 'What reads "age >= 18" has a name. Write grown.', ['Write grown']],
            ['young', '"grown"', 'grown is the name of an invariant. Write it without quotation marks.', ['Write grown']],
            ['small', '"beds > 0"', 'Several axioms read "beds > 0". Write Room."beds > 0" or Suite."beds > 0".', ['Write Room."beds > 0"', 'Write Suite."beds > 0"']],
            ['old', '"multiplicity-violatd"', 'is no code of a violation', ['Write "multiplicity-violated"']],
            ['old', 'plausible', 'One without a name is quoted as it is written, as in "age < 130".', undefined]
        ] as const) {
            const { diagnostics: [found] } = await run(fact, entries);
            expect([found.code, found.message, found.repairs?.map(r => r.title)]).toEqual(['expected-violation-unresolved', expect.stringContaining(message), titles]);
        }
    });

    test('is looked for beside another error too, and is not tested where nothing is', async () => {
        const text = of('old', '"age < 120"\nindividual Cy instanceOf Gest');
        expect((await evaluateState({ ontology, axioms, state: text })).diagnostics.map(d => [d.code, d.message]).sort()).toEqual([
            ['expected-violation-unresolved', 'No axiom without a name reads "age < 120".'], ['unresolved-reference', expect.any(String)]]);
        const both = 'state Bad of hotel {\nindividual X instanceOf Guest, Room { age = 3 beds = 1 number = "1" }\nexpect violation of "invalid-ultimate-sortal", "age < 120"\n}';
        expect(codes(await evaluateState({ ontology, axioms, state: both }))).toEqual(['expectation-not-tested']);
    });

    test('goes between quotation marks, and is put there if it does not', async () => {
        for (const [fact, entries, after] of [['twins', 'unique email', '"unique email"'], ['old', 'age < 130', '"age < 130"'], ['bare', 'Room."beds > 0", number != ""', `Room."beds > 0", 'number != ""'`],
            ['fine', 'all g: Guest | some g.room', '"all g: Guest | some g.room"']] as const) {
            const { diagnostics } = await run(fact, entries);
            expect(diagnostics).toMatchObject([{ code: 'syntax-error', message: expect.stringContaining('Quote an axiom that has no name as it is written: ') }]);
            expect((await repaired(of(fact, entries)))[1]).toBe(of(fact, after));
        }
    });

    test('is offered as something that a counterexample refutes', async () => {
        const text = 'state Bad of hotel {\n    individual Ana instanceOf Guest { age = 30 }\n}', { warnings } = await evaluateState({ ontology, axioms, state: text }), [fix] = warnings![0].repairs!;
        expect(fix.title).toBe('Write expect violation of "all g: Guest | some g.room"');
        const after = TextDocument.applyEdits(TextDocument.create('', '', 0, text), fix.edits);
        expect(await evaluateState({ ontology, axioms, state: after })).toMatchObject({ diagnostics: [], tested: 1 });
    });

    test('is laid out as it is, and offered with the class where it needs one', async () => {
        expect(formatStandalone('state', of('old', 'Room  .  "beds>0" ,"age < 130"'))).toContain('    expect violation of Room."beds>0", "age < 130"\n');
        const { shared } = createTontoServices(EmptyFileSystem);
        await shared.workspace.WorkspaceManager.initializeWorkspace([]);
        const doc = shared.workspace.LangiumDocumentFactory.fromString(ontology, URI.parse('file:///w/hotel.tonto'));
        shared.workspace.LangiumDocuments.addDocument(doc);
        await shared.workspace.DocumentBuilder.build([doc], { validation: true });
        const offered = (entries: string) => {
            const text = of('old', entries);
            return standaloneSymbols(publicationWorkspace(shared), { document: { source: 'file:///w/Bad.state', text: text.replace('§', '') }, offset: text.indexOf('§'), axioms: [{ source: 'file:///w/rules.axioms', text: axioms }] });
        };
        expect(offered('§').slice(0, 8).map(s => s.label)).toEqual(['grown', '"age < 130"', 'Room."beds > 0"', `'number != ""'`, 'Suite."beds > 0"', '"#Room.instances < 3"', '"all g: Guest | some g.room"', '"unique email"']);
        expect(offered('§').map(s => s.label)).not.toContain('"invariant-violated"');
        expect(offered('§')[7]).toMatchObject({ detail: 'constraint of Guest', location: { line: 4, character: 4 } });
        expect(offered('Guest.§').map(s => s.label)).toEqual(['grown', '"age < 130"', '"unique email"']);
        // Within a quotation, an editor asks where it begins.
        expect(offered('§"ag"').map(s => s.label)).toContain('"age < 130"');
    });

    test('leads to the axiom, and the names in it are renamed with those of the axiom', async () => {
        const folder = URI.file(process.cwd()).toString(), { shared } = createTontoServices(EmptyFileSystem);
        await shared.workspace.WorkspaceManager.initializeWorkspace([]);
        const doc = shared.workspace.LangiumDocumentFactory.fromString(ontology, URI.parse(`${folder}/hotel.tonto`));
        shared.workspace.LangiumDocuments.addDocument(doc);
        await shared.workspace.DocumentBuilder.build([doc], { validation: true });
        const text = `state Bad of hotel {\n${facts.bare}\nexpect violation of Room."beds > 0",\n  "number\n    != ''"\n}`, lines = text.split('\n');
        const request = { documents: [{ source: `${folder}/rules.axioms`, text: axioms }, { source: `${folder}/Bad.state`, text }], uri: `${folder}/Bad.state`,
            selections: { roots: [folder], selected: [{ root: folder, ontology: 'hotel', files: [`${folder}/rules.axioms`], at: { source: `${folder}/hotel.tonto`, line: 1, column: 1 } }], problems: [] } };
        const at = (line: number, word: string) => ({ line, character: lines[line].indexOf(word) + 1 });
        expect(await standaloneMeaning(shared, { ...request, position: at(2, 'beds') })).toMatchObject([{ label: '"beds > 0"', location: { uri: `${folder}/rules.axioms`, line: 7 } }]);
        expect(await standaloneMeaning(shared, { ...request, position: at(2, 'Room') })).toMatchObject([{ location: { uri: `${folder}/hotel.tonto`, line: 2 } }]);
        expect(JSON.stringify((await standaloneHover(shared, { ...request, position: at(2, '> 0') }))?.contents)).toContain('invariant: beds > 0');
        const rename = async (line: number, word: string, newName: string) => {
            const { edit, problem } = await standaloneRename(shared, { ...request, position: at(line, word), newName });
            expect(problem).toBeUndefined();
            return TextDocument.applyEdits(TextDocument.create('', '', 0, text), edit!.changes![`${folder}/Bad.state`]).split('\n').slice(2, 5);
        };
        expect(await rename(2, 'beds', 'places')).toEqual(['expect violation of Room."places > 0",', '  "number', "    != ''\""]);
        expect(await rename(3, 'number', 'door')).toEqual(['expect violation of Room."beds > 0",', '  "door', "    != ''\""]);
        expect(await rename(2, 'Room', 'Chamber')).toEqual(['expect violation of Chamber."beds > 0",', '  "number', "    != ''\""]);
    });
});

describe('a check', () => {
    test('evaluates a state only if it says what it expects', async () => {
        expect(codes(await check(state('', minor)))).toEqual([]);
        expect(codes(await check(state('', minor), { evaluate: true }))).toEqual(['invariant-violated']);
        expect(codes(await check(state('expect: Bo in Borrower.instances\nexpect violation of adult', minor)))).toEqual([]);
        expect((await check(state('expect: Bo in Borrower.instances', minor))).diagnostics).toMatchObject([
            { source: 'state', line: 1, column: 7, code: 'invariant-violated', message: expect.stringContaining('adult fails for L2') }]);
    });
});

describe('the names in an expectation', () => {
    const folder = URI.file(process.cwd()).toString();
    const files = (text: string) => ({ documents: [{ source: `${folder}/rules.axioms`, text: axioms }, { source: `${folder}/Monday.state`, text }],
        selections: { roots: [folder], selected: [{ root: folder, ontology: 'library', files: [`${folder}/rules.axioms`], at: { source: `${folder}/library.tonto`, line: 1, column: 1 } }], problems: [] } });

    test('are found and renamed, also where only a definition gives Ana her loans', async () => {
        const { shared } = createTontoServices(EmptyFileSystem);
        await shared.workspace.WorkspaceManager.initializeWorkspace([]);
        const doc = shared.workspace.LangiumDocumentFactory.fromString(ontology, URI.parse(`${folder}/library.tonto`));
        shared.workspace.LangiumDocuments.addDocument(doc);
        await shared.workspace.DocumentBuilder.build([doc], { validation: true });
        const text = state('expect: Ana.loans = {L1}\nexpect violation of Loan.adult', minor), lines = text.split('\n');
        const at = (word: string, line: number) => ({ line, character: lines[line].indexOf(word) + 1 });
        const last = lines.length - 2;
        const rename = async (word: string, line: number, newName: string) => {
            const { edit, problem } = await standaloneRename(shared, { ...files(text), uri: `${folder}/Monday.state`, position: at(word, line), newName });
            expect(problem).toBeUndefined();
            return Object.entries(edit!.changes!).map(([source, edits]) => [source.split('/').at(-1), edits.map(e => e.range.start.line + 1).sort((a, b) => a - b)]);
        };
        expect(await rename('adult', last, 'grown')).toEqual([['rules.axioms', [6]], ['Monday.state', [last + 1]]]);
        expect(Object.fromEntries(await rename('loans', last - 1, 'lendings'))).toEqual({ 'library.tonto': [9], 'rules.axioms': [4], 'Monday.state': [last] });
        expect(Object.fromEntries(await rename('Loan', last, 'Lending'))).toMatchObject({ 'Monday.state': [5, 6, last + 1] });
    });
});

describe('completion in an expectation', () => {
    test('offers what the formula can name, and invariants after "violation of"', async () => {
        const { shared } = createTontoServices(EmptyFileSystem);
        await shared.workspace.WorkspaceManager.initializeWorkspace([]);
        const doc = shared.workspace.LangiumDocumentFactory.fromString(ontology, URI.parse('file:///w/library.tonto'));
        shared.workspace.LangiumDocuments.addDocument(doc);
        await shared.workspace.DocumentBuilder.build([doc], { validation: true });
        const offered = (expectation: string) => {
            const text = state(expectation);
            return standaloneSymbols(publicationWorkspace(shared), { document: { source: 'file:///w/Monday.state', text: text.replace('§', '') }, offset: text.indexOf('§'),
                axioms: [{ source: 'file:///w/rules.axioms', text: axioms }] }).map(s => s.label);
        };
        expect(offered('expect: Ana.§')).toEqual(['age', 'name', 'loans', 'types']);
        expect(offered('expect: all l: Loan | l.§')).toEqual(['borrower', 'book', 'types']);
        expect(offered('expect: §')).toEqual(expect.arrayContaining(['Ana', 'Borrower']));
        expect(offered('expect violation of §').slice(0, 4)).toEqual(['adult', 'named', 'quiet', '"multiplicity-violated"']);
        expect(offered('expect violation of Loan.§')).toEqual(['adult']);
        expect(offered('expect violation of quiet, §')).toContain('adult');
        expect(offered('Bo.§')).not.toContain('adult');
        // After a complete name, the next statement can begin.
        const next = offered('expect violation of quiet §');
        expect(next).toEqual(expect.arrayContaining(['individual', 'expect', 'Ana']));
        expect(next).not.toContain('adult');
        const types = offered('role Volunteer specializes Person individual Cy instanceOf §');
        expect(types).toEqual(expect.arrayContaining(['Volunteer', 'Person']));
        expect(types).not.toContain('role');
    });
});

describe('the syntax', () => {
    test('leaves "expect" and "violation" as names', async () => {
        const result = await evaluateState({ ontology: 'ontology tests\nkind expect { violation: string }', axioms: '',
            state: 'state s of tests {\n    individual violation instanceOf expect { violation = "a" }\n    expect(violation)\n    expect: violation.violation = "a"\n}' });
        expect([result.diagnostics, result.tested]).toEqual([[], 1]);
    });

    test('allows what a fact does not, and still says so of a fact', async () => {
        const message = async (text: string) => (await evaluate(state(text))).diagnostics[0].message;
        expect(await message('Ana.age = 3 + 4')).toContain('computes nothing');
        expect(await message('Ana.age = #Ana.loans')).toContain('computes nothing');
        expect(await message('invariant: true')).toContain('expect: …');
        expect(await message('expect: Ana.age = 3 + 4')).toContain('is false in this state');
        expect(await message('expect: Ana.age = = 4')).not.toContain('computes nothing');
        expect(await message('expect some Ana.loans')).toContain('expect: some');
        expect(await message('expect violation adult')).toContain('of');
    });

    test('an error in an expectation leaves the rest of the state', async () => {
        const { diagnostics } = await check(state('expect: Ana.age =\nexpect violation of\nindividual Cy instanceOf Persn'));
        expect(codes({ diagnostics })).toEqual(['syntax-error', 'syntax-error', 'unresolved-reference']);
    });

    test('is laid out like an axiom', () => {
        expect(formatStandalone('state', 'state s of library {\nexpect :Ana.age=3+4\n  expect  violation of  adult ,"multiplicity-violated"\n}'))
            .toBe('state s of library {\n    expect: Ana.age = 3 + 4\n    expect violation of adult, "multiplicity-violated"\n}\n');
    });
});
