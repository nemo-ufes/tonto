import { EmptyFileSystem, URI } from 'langium';
import { describe, expect, test } from 'vitest';
import { standaloneSymbols } from '../src/lsp/standalone-completion.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { standaloneRename } from '../src/lsp/standalone-names.js';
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
        expect(offered('expect violation of §').slice(0, 4)).toEqual(['adult', 'named', 'quiet', '"invariant-violated"']);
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
