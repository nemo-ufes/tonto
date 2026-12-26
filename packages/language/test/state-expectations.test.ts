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
definition: Adult iff some age and age >= 18
definition: Child iff not (some age and age >= 18)
definition: Borrower iff some loans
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

    test('are said to name what nothing declares, whatever else is wrong with the state', async () => {
        const unlent = state('expect: Borrower(Cy)\nexpect: Child.instances = {Bo, Di}\nexpect: Bo in Borrower.instances', 'individual L2 instanceOf Loan { borrower = Ana }');
        for (const { diagnostics } of [await check(unlent), await evaluate(unlent)]) {
            expect(diagnostics.map(d => d.message)).toEqual([expect.stringContaining('L2.book requires [1]'), 'Unknown entity Cy.', 'Unknown entity Di.']);
        }
        const misspelled = await check(state('expect: Borrower(Cy)', 'individual L2 instanceOf Laon { borrower = Bo }'));
        expect(misspelled.diagnostics.map(d => d.message)).toEqual(['Unknown entity Laon.', 'Unknown entity Cy.']);
        const unread = await check(state('expect: Borrower(Cy)', 'individual Cy instanceOf Person { age = = 3 }'));
        expect(unread.diagnostics.map(d => d.message).filter(message => message.includes('Unknown'))).toEqual([]);
        // What depends on the definitions is only known once the state can be evaluated.
        expect(codes(await check(state('expect: Bo.loans = {}', 'individual L2 instanceOf Loan { borrower = Ana }')))).toEqual(['multiplicity-violated']);
    });

    test('are offered no type in place of an individual, unless other types classify types', async () => {
        const offered = async (text: string, model = ontology) => (await checkStandalone(await link(model), [], `state s of library {\n${text}\n}`)).diagnostics.filter(d => d.code === 'navigation-end-unresolved').flatMap(d => d.repairs?.map(r => r.title) ?? []);
        expect(await offered('individual Ana instanceOf Person { age = 3 name = "Ana" }\nexpect: Adult(adult1) or Child.instances = {child}')).toEqual([]);
        expect(await offered('individual Ana instanceOf Person { age = 3 name = "Ana" }\nexpect: Adult(ana)')).toEqual(['Change to "Ana"']);
        expect(await offered('expect: some Persn.instances')).toEqual(['Change to "Person"']);
        expect(await offered('expect: PersonType(persn)', `${ontology}\ntype PersonType`)).toContain('Change to "Person"');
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

    test('a multiplicity goes with its end, and another rule of the language by its code', async () => {
        const nobody = 'individual L3 instanceOf Loan { borrower = Ana }';
        const result = await evaluate(state('expect violation of Loan.book [1]\nexpect: L3 in Ana.loans', nobody));
        expect([result.diagnostics, result.expected?.map(d => d.code), result.tested]).toEqual([[], ['multiplicity-violated'], 1]);
        expect(codes(await check(state('expect violation of Loan.book [1]', nobody)))).toEqual([]);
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
    invariant: unique email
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
            ['old', '"coverage-violatd"', 'is no code of a violation', ['Write "coverage-violated"']],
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
        expect(offered('§').slice(0, 8).map(s => s.label)).toEqual(['grown', '"age < 130"', '"unique email"', 'Room."beds > 0"', `'number != ""'`, 'Suite."beds > 0"', '"#Room.instances < 3"', '"all g: Guest | some g.room"']);
        expect(offered('§').map(s => s.label)).not.toContain('"invariant-violated"');
        expect(offered('§')[2]).toMatchObject({ detail: 'invariant of Guest', location: { line: 4, character: 4 } });
        expect(offered('Guest.§').map(s => s.label)).toEqual(['grown', '"age < 130"', '"unique email"', 'age [1]', 'email [0..1]', 'room [0..1]']);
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
    test('finds in a state what an evaluation does, whether or not the state expects something', async () => {
        for (const evaluate of [false, true]) expect(codes(await check(state('', minor), { evaluate }))).toEqual(['invariant-violated']);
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

describe('a multiplicity', () => {
    const ontology = `ontology shop
datatype Address { city: string number: number [0..1] }
kind Person { name: string nickname: string [*] address: Address [0..1] }
role Customer specializes Person
kind Item { price: number }
kind Desk
kind Team
relator Purchase {
    @mediation [*] -- [1] (buyer) Person
    @mediation [0..1] -- [1..*] (items) Item
}
relator Employment {
    @mediation (jobs) [1..*] -- [1] Person
    @mediation [1] -- [1] (desk) Desk
}
relation Person [2..5] -- playsIn -- [0..2] Team`;
    const axioms = 'axioms rules of shop\ndefinition: Customer iff some p: Purchase | p.buyer = self\ncontext Purchase { invariant cheap: all i in items | i.price < 100 }';
    const facts = { valid: '', empty: 'individual P1 instanceOf Purchase { buyer = Ana }', idle: 'individual Bo instanceOf Person { name = "Bo" }', team: 'individual T1 instanceOf Team\nplaysIn(Ana, T1)',
        both: 'individual P1 instanceOf Purchase { buyer = Ana }\nindividual Bo instanceOf Person { name = "Bo" }', place: 'Ana.address = Address { number = 3 }', vacant: 'individual D2 instanceOf Desk' };
    const of = (fact: keyof typeof facts, entries: string) => `state Bad of shop {\nindividual Ana instanceOf Person { name = "Ana" jobs = E1 }\nindividual D1 instanceOf Desk\nindividual E1 instanceOf Employment { desk = D1 }\n${facts[fact]}\nexpect violation of ${entries}\n}`;
    const run = (fact: keyof typeof facts, entries: string) => evaluateState({ ontology, axioms, state: of(fact, entries) });
    const repaired = async (text: string, index = 0) => {
        const { diagnostics: [found] } = await evaluateState({ ontology, axioms, state: text }), fix = found.repairs![index];
        return [fix.title, TextDocument.applyEdits(TextDocument.create('', '', 0, text), fix.edits)];
    };

    test('goes with the name of its attribute, end or relation', async () => {
        for (const [fact, entries] of [['empty', 'Purchase.items [1..*]'], ['empty', 'items[1..*]'], ['idle', 'Person.jobs [1..*]'], ['both', 'Person.jobs [1..*], Purchase.items [1..*]'], ['place', 'Address.city [1]'],
            // The end at the other side has no name of its own.
            ['team', '[2..5] Person.playsIn'], ['vacant', '[1] Employment.desk']] as const) {
            const { diagnostics, expected } = await run(fact, entries);
            expect([entries, diagnostics, new Set(expected?.map(d => d.code))]).toEqual([entries, [], new Set(['multiplicity-violated'])]);
        }
        expect((await run('empty', 'Purchase.items [1..*]')).expected).toEqual([{ source: 'state', line: 5, column: 12, code: 'multiplicity-violated', message: 'P1.items requires [1..*], found {}.' }]);
    });

    test('is told apart from any other that the state violates', async () => {
        expect((await run('empty', 'Purchase.buyer [1]')).diagnostics.map(d => d.message)).toEqual(['P1.items requires [1..*], found {}.']);
        expect((await run('both', 'Purchase.items [1..*]')).diagnostics.map(d => d.message)).toEqual(['Bo.jobs requires [1..*], found {}.']);
        expect((await run('empty', 'Purchase.items [1..*], Purchase.buyer [1]')).diagnostics).toMatchObject([{ code: 'expected-violation-absent', message: expect.stringContaining('does not violate Purchase.buyer [1].') }]);
        // Those at the two sides of an association differ too.
        expect(codes(await run('team', 'Person.playsIn [0..2]'))).toEqual(['multiplicity-violated']);
        expect(codes(await run('vacant', 'Employment.desk [1]'))).toEqual(['multiplicity-violated']);
    });

    test('is not told by the code that all of them share', async () => {
        for (const [fact, entries, message, title, after] of [
            ['empty', '"multiplicity-violated"', 'does not say which one. Write the multiplicity with the name of its attribute or end. This state violates Purchase.items [1..*].', 'Write Purchase.items [1..*]', 'Purchase.items [1..*]'],
            ['empty', '"multiplicity-violatd"', 'This state violates Purchase.items [1..*].', 'Write Purchase.items [1..*]', 'Purchase.items [1..*]'],
            ['both', '"multiplicity-violated"', 'This state violates Purchase.items [1..*] and Person.jobs [1..*].', 'Write Purchase.items [1..*], Person.jobs [1..*]', 'Purchase.items [1..*], Person.jobs [1..*]'],
            ['both', 'Person.jobs [1..*], "multiplicity-violated"', 'This state violates Purchase.items [1..*].', 'Write Purchase.items [1..*]', 'Person.jobs [1..*], Purchase.items [1..*]'],
            ['team', '"multiplicity-violated"', 'This state violates [2..5] Person.playsIn.', 'Write [2..5] Person.playsIn', '[2..5] Person.playsIn'],
            ['place', '"multiplicity-violated"', 'This state violates Address.city [1].', 'Write Address.city [1]', 'Address.city [1]'],
            ['empty', 'Purchase.items [1..*], "multiplicity-violated"', 'This state violates no multiplicity that is not listed already.', 'Stop expecting it', 'Purchase.items [1..*]']
        ] as const) {
            expect((await run(fact, entries)).diagnostics).toMatchObject([{ source: 'state', code: 'expected-violation-unresolved', message: expect.stringContaining(message) }]);
            expect(await repaired(of(fact, entries))).toEqual([title, of(fact, after)]);
            expect(codes(await run(fact, after))).toEqual([]);
        }
        expect((await run('valid', '"multiplicity-violated"')).diagnostics).toMatchObject([{ message: expect.stringContaining(', as in Address.city [1]. This state violates no multiplicity.') }]);
    });

    test('is looked for when the ontology has none like that', async () => {
        for (const [entries, message, titles] of [
            ['Purchase.items [2..*]', 'The ontology has no multiplicity Purchase.items [2..*]. Write Purchase.items [1..*].', ['Write Purchase.items [1..*]']],
            ['[1..*] Purchase.items', 'Write Purchase.items [1..*] or [0..1] Purchase.items.', ['Write Purchase.items [1..*]', 'Write [0..1] Purchase.items']],
            ['[1] Item.price', 'Write Item.price [1].', ['Write Item.price [1]']],
            ['Purchase.itms [1..*]', 'No attribute, end or relation is named Purchase.itms.', ['Write Purchase.items [1..*]']],
            ['Purchase [1..*]', 'Purchase is a class. Write which of its attributes or ends has the multiplicity [1..*], as in Purchase.items [1..*].', ['Write Purchase.items [1..*]']],
            ['Purchase [3]', 'Purchase is a class. Write which of its attributes or ends has the multiplicity [3].', undefined],
            ['Customer.jobs [1..*]', 'Customer.jobs is declared as Person.jobs. Write Person.jobs [1..*].', ['Write Person.jobs [1..*]']],
            ['Person.nickname [0..*]', 'No state violates Person.nickname [0..*], which allows any number.', ['Stop expecting it']],
            ['Purchase.items', 'Purchase.items is no invariant or conjecture. If you mean its multiplicity, write Purchase.items [1..*].', ['Write Purchase.items [1..*]']],
            ['Purchase."items [1..*]"', 'A multiplicity is written without quotation marks. Write Purchase.items [1..*].', ['Write Purchase.items [1..*]']],
            ['"[2..5] Person.playsIn"', 'Write [2..5] Person.playsIn.', ['Write [2..5] Person.playsIn']],
            ['chep', 'A multiplicity goes with the name of its attribute or end, as in Address.city [1].', ['Change to "cheap"', 'Change to "Purchase.cheap"']]
        ] as const) {
            const { diagnostics: [found] } = await run('empty', entries);
            expect([entries, found.code, found.message, found.repairs?.map(r => r.title)]).toEqual([entries, 'expected-violation-unresolved', expect.stringContaining(message), titles]);
        }
    });

    test('goes in brackets after a name, and is put there if it does not', async () => {
        for (const [entries, after] of [['Purchase.items 1..*', 'Purchase.items [1..*]'], ['Purchase [1..*] items', 'Purchase.items [1..*]'], ['cheap, Purchase.items (1..n)', 'cheap, Purchase.items [1..*]'],
            ['Purchase.items: [1..*], cheap', 'Purchase.items [1..*], cheap'], ['multiplicity of Purchase.items [1..*]', 'Purchase.items [1..*]']] as const) {
            const { diagnostics } = await run('empty', entries);
            expect([entries, diagnostics]).toMatchObject([entries, [{ code: 'syntax-error', message: expect.stringMatching(/^(A|Write a) multiplicity (goes in brackets )?after the name of its attribute or end/) }]]);
            expect((await repaired(of('empty', entries)))[1]).toBe(of('empty', after));
        }
        // An axiom beside one is still quoted.
        expect((await repaired(of('empty', 'Purchase.items [1..*], [2..5] Person.playsIn, price < 100')))[1]).toBe(of('empty', 'Purchase.items [1..*], [2..5] Person.playsIn, "price < 100"'));
    });

    test('has the class where several have a member of that name', async () => {
        const ontology = 'ontology shop\nkind Person { name: string }\nkind Item { name: string tag: string [0..2] }\nkind Box { tag: string [2] }';
        const check = async (entries: string) => (await evaluateState({ ontology, axioms: '', state: `state s of shop { individual Ana instanceOf Person expect violation of ${entries} }` })).diagnostics;
        expect(await check('name [1]')).toMatchObject([{ message: 'Several attributes or ends are named name. Write Person.name [1] or Item.name [1].' }]);
        expect(await check('Person.name [1]')).toEqual([]);
        // The number tells which is meant here.
        expect(await check('Person.name [1], tag [2]')).toMatchObject([{ message: expect.stringContaining('does not violate tag [2]') }]);
    });

    test('is that of the very declaration that a state violates', async () => {
        const ontology = `ontology shop
kind Item
kind Order { @componenthood <>-- [1..*] (lines) Item }
subkind LargeOrder specializes Order { @componenthood <>-- [3..*] (lines redefines Order.lines) Item }`;
        const check = async (type: string, lines: string, entries: string) => (await evaluateState({ ontology, axioms: '',
            state: `state s of shop { individual i1 instanceOf Item individual i2 instanceOf Item individual o instanceOf ${type} { ${lines} } expect violation of ${entries} }` })).diagnostics.map(d => d.message);
        expect(await check('LargeOrder', 'lines = {i1, i2}', 'LargeOrder.lines [3..*]')).toEqual([]);
        expect(await check('LargeOrder', 'lines = {i1, i2}', 'Order.lines [1..*]')).toEqual(['o.lines requires [3..*], found {i1, i2}.']);
    });

    test('is offered where a name can go, and leads to what it names', async () => {
        const folder = URI.file(process.cwd()).toString(), { shared } = createTontoServices(EmptyFileSystem);
        await shared.workspace.WorkspaceManager.initializeWorkspace([]);
        const doc = shared.workspace.LangiumDocumentFactory.fromString(ontology, URI.parse(`${folder}/shop.tonto`));
        shared.workspace.LangiumDocuments.addDocument(doc);
        await shared.workspace.DocumentBuilder.build([doc], { validation: true });
        const offered = (entries: string) => {
            const text = of('empty', entries);
            return standaloneSymbols(publicationWorkspace(shared), { document: { source: `${folder}/Bad.state`, text: text.replace('§', '') }, offset: text.indexOf('§'), axioms: [{ source: `${folder}/rules.axioms`, text: axioms }] }).map(s => s.label);
        };
        expect(offered('§')).toEqual(expect.arrayContaining(['Purchase.items [1..*]', '[2..5] Person.playsIn', '[1] Employment.desk', 'Address.city [1]']));
        expect(offered('§')).not.toContain('Person.nickname [*]');
        expect(offered('Purchase.§')).toEqual(['cheap', 'buyer [1]', 'items [1..*]']);
        expect(offered('[1] §')).toEqual(['Person.jobs', 'Employment.desk']);
        expect(offered('[2..5] Person.§')).toEqual(['playsIn']);

        const text = of('both', 'Purchase.items [1..*], [2..5] Person.playsIn, jobs [1..*]'), lines = text.split('\n'), line = lines.findIndex(l => l.startsWith('expect'));
        const request = { documents: [{ source: `${folder}/rules.axioms`, text: axioms }, { source: `${folder}/Bad.state`, text }], uri: `${folder}/Bad.state`,
            selections: { roots: [folder], selected: [{ root: folder, ontology: 'shop', files: [`${folder}/rules.axioms`], at: { source: `${folder}/shop.tonto`, line: 1, column: 1 } }], problems: [] } };
        const at = (word: string) => ({ line, character: lines[line].indexOf(word) + 1 });
        for (const [word, declared] of [['Purchase', 7], ['items', 9], ['Person', 2], ['playsIn', 15], ['jobs', 12]] as const) {
            expect([word, (await standaloneMeaning(shared, { ...request, position: at(word) })).map(m => m.location.line)]).toEqual([word, [declared]]);
        }
        expect((await standaloneHover(shared, { ...request, position: at('items') }, shared.ServiceRegistry.all[0].lsp.HoverProvider as never))?.contents).toMatchObject({ value: expect.stringContaining('[1..*]') });
        for (const [word, newName] of [['Purchase', 'Sale'], ['items', 'goods'], ['playsIn', 'belongsTo'], ['jobs', 'posts']] as const) {
            const { edit, problem } = await standaloneRename(shared, { ...request, position: at(word), newName });
            expect([word, problem, edit!.changes![`${folder}/Bad.state`].some(e => e.range.start.line === line)]).toEqual([word, undefined, true]);
        }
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
        const violations = offered('expect violation of §');
        expect(violations.slice(0, 6)).toEqual(['adult', 'named', 'quiet', 'Person.age [0..1]', 'Person.name [1]', 'Book.title [1]']);
        expect(violations).toContain('"coverage-violated"');
        // Nothing violates [*], and the code does not say which multiplicity.
        for (const none of ['Book.loans [*]', '"multiplicity-violated"']) expect(violations).not.toContain(none);
        expect(offered('expect violation of Loan.§')).toEqual(['adult', 'borrower [1]', 'book [1]']);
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
        expect(formatStandalone('state', 'state s of library {\nexpect :Ana.age=3+4\n  expect  violation of  adult ,"coverage-violated",Loan.book[ 1 ..* ] , [*]Loan . book\n}'))
            .toBe('state s of library {\n    expect: Ana.age = 3 + 4\n    expect violation of adult, "coverage-violated", Loan.book [1..*], [*] Loan.book\n}\n');
    });
});
