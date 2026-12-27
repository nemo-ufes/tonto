import { basename } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AXIOM_PATTERNS } from '../src/cli/axiom-patterns.js';
import { evaluateState } from '../src/state/evaluate.js';
import { formatStandalone } from '../src/state/format.js';
import { statesOf } from '../src/state/states.js';
import { editor, fleet, rentals, workspace } from './states.fixture.js';

const first = `state First of fleet {
    individual Bo, Cy: Person
    individual bike17: MountainBike
    individual L1: Loan { borrower = Ana, bike = bike17 }
    expect: Borrower.instances = {Ana}
}`;
const lentTwice = `state LentTwice like First {
    individual L2: Loan { borrower = Bo, bike = bike17 }
    expect violation of Bicycle.loan [0..1], Bicycle.borrower [0..1]
}`;

const shop = `ontology shop
datatype Email
datatype Address { street: string city: string }
enum Color { red, green }
kind Person {
    nicknames: string [*]
    age: number [0..1]
    email: Email [0..1]
    home: Address [0..1]
    likes: Color [*]
    older: number [0..1]
}
phase Child specializes Person { schoolYear: number [0..1] }
phase Adult specializes Person { job: string [0..1] }
disjoint complete genset ages { general Person specifics Child, Adult }
role Member specializes Person { card: string [0..1] }
kind Club
relation Person (members) [*] -- memberOf -- [*] (clubs) Club
relation Person [*] -- leads -- [0..1] (led) Club specializes Person.memberOf
kind Car
type CarModel { doors: number [0..1] }
@instantiation relation Car (cars) [*] -- hasModel -- [0..1] (model) CarModel
`;
const rules = `axioms rules of shop
individual Eve: Adult
individual Chess: Club
memberOf(Eve, Chess)
definition: Member iff some clubs
context Person { definition: older = (age else 0) + 1 }
`;
const market = `state First of shop {
    individual Ana: Child { nicknames = {"Annie", "An"}, age = 7, schoolYear = 2, likes = {Color.red, Color.green} }
    Ana.home = Address { street = "Rua Sete" city = "Vitória" }
    Ana.email = Email "a@x"
    Ana.older = 8
    individual Bo: Member, Adult { card = "b1" }
    individual Go: Club
    leads(Bo, Go)
    subkind Coupe (: CarModel) specializes Car
    subkind Sport specializes Coupe
    CarModel(Sport)
    individual c1: Coupe
    individual: Car { model = {Coupe} }
    individual c3: Car
    c3.model = Coupe
}`;

type Texts = readonly [ontology: string, axioms: string, first: string];
const rental: Texts = [fleet, rentals.replace(/conjecture.*\n/, ''), first], sale: Texts = [shop, rules, market];
/** What is found in a variant of the first state, or in one that it leads to. */
const evaluated = ([ontology, axioms, first]: Texts, body: string, further = '', queries: string[] = []) =>
    evaluateState({ ontology, axioms, state: `${first}\n${further}\nstate Variant ${body.startsWith('like') ? body : `like First {\n${body}\n}`}`, stateName: 'Variant', queries });
const found = async (...given: Parameters<typeof evaluated>) => (await evaluated(...given)).diagnostics.map(d => `${d.code} ${d.message}`);

describe('a variant of another state', () => {
    test.each<[string, Texts, string, string?]>([
        ['has its population', rental, 'expect: Borrower.instances = {Ana} and #Person.instances = 3 and Bo in Person.instances'],
        ['adds to it', rental, 'individual bike18: Bicycle\nindividual L2: Loan { borrower = Bo, bike = bike18 }\nexpect: Borrower.instances = {Ana, Bo}'],
        ['is meant to violate something', rental, 'individual L2: Loan { borrower = Bo, bike = bike17 }\nexpect violation of Bicycle.loan [0..1], Bicycle.borrower [0..1]'],
        ['gives a link anew at either end', rental, 'without L1 in Ana.loans\nBo in L1.borrower\nexpect: no Ana.loans and L1 in Bo.loans'],
        ['leaves it out at the other end', rental, 'without Ana in L1.borrower\nBo in L1.borrower\nexpect: no Ana.loans and L1 in Bo.loans'],
        ['replaces a value, although it is constant', rental, 'L1.borrower = Cy\nexpect: Borrower.instances = {Cy} and Cy.bikes = {bike17}'],
        ['leaves out an individual with its links', rental, 'without L1\nexpect: no Borrower.instances and no bike17.loan'],
        ['starts from one that violates something', rental, 'like LentTwice {\nwithout L2\nexpect: Borrower.instances = {Ana}\n}', lentTwice],
        ['leaves out what is said of a type of the axioms', sale, 'without leads(Bo, Go), "b1" in Bo.card\nexpect: no Bo.clubs and not Member(Bo)'],
        ['leaves out one of several values', sale, 'without "Annie" in Ana.nicknames\nexpect: Ana.nicknames = {"An"}'],
        ['adds to values that were all there', sale, '"Aninha" in Ana.nicknames\nexpect: #Ana.nicknames = 3'],
        ['leaves out all of them', sale, 'no Ana.nicknames\nexpect: no Ana.nicknames'],
        ['compares values of a datatype by their content', sale, 'without Address { city = "Vitória" street = "Rua Sete" } in Ana.home, Email "a@x" in Ana.email, Color.red in Ana.likes\nexpect: Ana.likes = {Color.green} and no Ana.home and no Ana.email'],
        ['computes a value again, and claims no earlier one', sale, 'Ana.age = 8\nexpect: Ana.older = 9'],
        ['changes the phase of somebody', sale, 'without Child(Ana), 2 in Ana.schoolYear\nAdult(Ana)\nAna.job = "Clerk"\nexpect: Ana.job = "Clerk" and Ana.age = 7'],
        ['leaves out types with what is said of them', sale, 'without Coupe, Sport\nCar(c1)\nexpect: no c1.model and no c3.model and #Car.instances = 3'],
        ['leaves out a classification at either end', sale, 'without c1 in Coupe.cars\nCar(c1)\nexpect: no c1.model'],
        ['adds a type', sale, 'subkind Hatch (: CarModel) specializes Car\nindividual h: Hatch\nexpect: h.model = Hatch and Coupe(c1)']
    ])('%s', async (_, texts, body, further) => {
        expect(await found(texts, body, further)).toEqual([]);
    });

    test('takes over what the other state says, and nothing that is said about it there', async () => {
        for (const { name, model, axioms, states } of AXIOM_PATTERNS) for (const state of states) {
            const [{ name: title }] = statesOf({ source: '', text: state }), queries = [...model.matchAll(/^(?:sub)?(?:kind|relator|event|role|phase) (\w+)/gm)].map(([, type]) => `${type}.instances`);
            // What it expects, claims about computed results, and that a value is the only one, are said of that state alone.
            const own = state.replace(/^ *expect.*$/gm, ''), alone = await evaluateState({ ontology: model, axioms, state: own, queries });
            if (alone.diagnostics.some(d => /contradicts-definition|exact-set/.test(d.code))) continue;
            const variant = await evaluateState({ ontology: model, axioms, state: `${own}\nstate Variant like ${title} {}`, stateName: 'Variant', queries });
            expect([variant.answers, variant.diagnostics.map(d => d.message)], name).toEqual([alone.answers, alone.diagnostics.map(d => d.message)]);
        }
    });

    test('does not depend on the order of its statements', async () => {
        for (const body of ['L1.borrower = Bo\nL1 in Ana.loans', 'L1 in Ana.loans\nL1.borrower = Bo']) {
            expect(await found(rental, body)).toEqual(['exact-set-mismatch L1.borrower has unexpected {Ana}.']);
        }
        expect(await found(rental, 'individual L2: Loan { borrower = Ana, bike = b2 }\nindividual b2: Bicycle\nwithout L1')).toEqual([]);
    });

    test('is one of its own, whatever the first one lacks', async () => {
        const chain = 'state Second like First {\nwithout L1, Bo\nindividual Di: Person\n}\nstate Third like Second {\nindividual Bo: Person\nwithout Di\n}';
        expect((await evaluated(rental, 'like Third {}', chain, ['Person.instances', 'Loan.instances'])).answers).toMatchObject([{ result: '{Ana, Cy, Bo}' }, { result: '{}' }]);
        // An individual without a name stays the same one, and there is no way to leave it out.
        expect((await evaluated([fleet, '', first.replace('individual L1', 'individual').replace('Ana', 'Bo').replace(/ *expect.*\n/, '')], 'individual: Person', '', ['#Person.instances', '#Loan.instances', 'Bo.bikes'])).answers.map(a => a.result))
            .toEqual(['3', '1', '{bike17}']);
    });

    test('can also use the new words as names', async () => {
        const ontology = 'ontology clinic\nkind Patient { like: string [0..1] without: string [0..1] }';
        const state = 'state like of clinic {\nindividual without: Patient { like = "a", without = "b" }\nindividual like: Patient\n}\nstate without like like {\nwithout "a" in without.like, like\nwithout.without = "c"\n}';
        expect(await evaluateState({ ontology, state, stateName: 'without', queries: ['Patient.instances', 'without.like', 'without.without'] })).toMatchObject({ diagnostics: [], answers: [{ result: '{without}' }, { result: '{}' }, { result: '"c"' }] });
    });
});

describe('what cannot be left out', () => {
    test.each<[Texts, string, string, string?]>([
        [rental, 'without Zed', 'unresolved-reference Unknown entity Zed.'],
        [rental, 'without loans(Ana, L1)', 'predicate-unresolved No relation is named loans.'],
        [rental, 'without Bo in L1.borrower', 'nothing-to-withdraw Bo in L1.borrower does not hold in First, so there is nothing to leave out.'],
        [rental, 'individual Di: Person\nwithout Di', 'nothing-to-withdraw Di is new in this state, and "without" leaves out what First has.'],
        [rental, 'like Second {\nwithout L1\n}', 'nothing-to-withdraw Second has no L1, which is left out on line 7.', 'state Second like First { without L1 }'],
        [rental, 'without Borrower(Ana)', 'withdrawal-of-inferred-fact No fact of First says Borrower(Ana). It follows from the definition of Borrower, where loans = {L1}. Leave out or change what it follows from.'],
        [rental, 'without borrows(Ana, bike17)', 'withdrawal-of-inferred-fact No fact of First says borrows(Ana, bike17). borrows is derived from Loan, so its pairs follow from the instances of that. Leave out or change what it follows from.'],
        [rental, 'without Bicycle(bike17)', 'withdrawal-of-inferred-fact No fact of First says Bicycle(bike17). It follows from MountainBike(bike17) on line 3. Leave out or change what it follows from.'],
        [sale, 'without memberOf(Bo, Go)', 'withdrawal-of-inferred-fact No fact of First says memberOf(Bo, Go). It follows from Go in Bo.led. Leave out or change what it follows from.'],
        [sale, 'without 8 in Ana.older', 'withdrawal-of-inferred-fact No fact of First says 8 in Ana.older. It follows from the definition of Person.older. Leave out or change what it follows from.'],
        [rental, 'without Ana', 'withdrawal-conflict The axioms declare Ana for every state, so no state can leave Ana out.'],
        [sale, 'without memberOf(Eve, Chess)', 'withdrawal-conflict The axioms say memberOf(Eve, Chess) for every state, so no state can leave it out.'],
        [sale, 'without Coupe', 'withdrawal-conflict Sport specializes Coupe, so it cannot stay without Coupe.'],
        [sale, 'without Child(Ana)\nAdult(Ana)', 'withdrawal-conflict Only an instance of Child has Ana.schoolYear, which First gives on line 2. Nothing else says that Ana is one.'],
        [sale, 'without Go in Bo.led\nleads(Bo, Go)', 'withdrawal-conflict Go in Bo.led is left out here and still holds. It is said on line 20.'],
        [sale, 'without leads(Bo, Go)', 'membership-contradicts-definition Bo.card = "b1" requires Member(Bo). No path through clubs reaches Bo.'],
        [rental, 'individual Bo: Person', 'duplicate-name First has Bo already, declared on line 2, and this state starts from it. Write what is new about Bo as separate facts.'],
        [rental, 'without L1\nindividual L1: Loan', 'withdrawal-conflict L1 is left out on line 9 and declared again here. To change what is said of L1, keep L1 and write facts such as "L1.… = …".'],
        [rental, 'without L1\nexpect: no L1.borrower', 'navigation-end-unresolved L1 is left out on line 9, so this state does not have it.']
    ])('%#: %s', async (texts, body, message, further) => {
        expect(await found(texts, body, further)).toEqual([message]);
    });

    test('is nothing where a state starts from no other one', async () => {
        const [ontology, axioms] = rental, { diagnostics } = await evaluateState({ ontology, axioms, state: first.replace(/ *expect.*\n/, '    without Bo\n') });
        expect(diagnostics).toMatchObject([{ code: 'without-no-base', line: 5, message: expect.stringContaining('This state starts from no other one') }]);
    });
});

describe('what is written in other words', () => {
    /** The first thing that is said, and the first repair with what it leaves of the state. */
    const said = async (header: string, body = '') => {
        const [ontology, axioms, first] = sale, state = `${first}\nstate B ${header} {${body && ` ${body}`} }`, { diagnostics: [d] } = await evaluateState({ ontology, axioms, state, stateName: 'B' }), [r] = d?.repairs ?? [];
        return `${d?.message} [${r?.title ?? ''}]`;
    };
    test.each([
        ['like First', 'without individual Bo', 'Write its name alone, as in "without Bo". [Remove "individual"]'],
        ['like First', 'without no Ana.age', '[Remove "without"]'],
        ['like First', 'without Ana.age = 7', '[Write "without 7 in Ana.age"]'],
        ['like First', 'without "Annie", "An" in Ana.nicknames', '[Write "without "Annie" in Ana.nicknames, "An" in Ana.nicknames"]'],
        ['like First', 'remove Bo', '[Change to "without"]'],
        ['like First', 'withuot Bo', '[Change to "without"]'],
        ['like First Go', '', 'Nothing stands between "First" and the "{" of the state. [Remove "Go"]'],
        ['like First, Go', '', 'A state starts from one other state. That one can start from a further one. [Write "state B like First { }"]'],
        ['like First of shop', '', 'The ontology is that of First, so only First is named here. [Write "state B like First { }"]'],
        ['of shop like First', '', '[Write "state B like First { }"]'],
        ['extends First', '', '[Change to "like"]'],
        ['after First', '', 'A state cannot follow another one yet. With "like" it starts from the facts of the other, and neither of the two is the later one. [Change to "like"]']
    ])('state B %s { %s }', async (header, body, message) => {
        expect(await said(header, body)).toContain(message);
    });
});

describe('a file with variants', () => {
    test('is checked state by state, and what is wrong with one is said once', async () => {
        const broken = first.replace('bike = bike17', 'bike = bike71'), { session, at } = workspace({ 'loans.state': `${broken}\nstate Same like First {}\nstate Later like Same { without L1 }\nstate Other of First {}` });
        const errors = (await session.validateFiles([at('loans.state')])).filter(d => d.severity === 'error');
        expect(errors.map(d => `${d.line}:${d.column} ${d.code} ${d.fixes?.[0]?.title}`)).toEqual(['4:50 unresolved-reference Change to "bike17"', '9:16 unknown-ontology Change to "like"']);
    });

    test('says at the variant what that violates', async () => {
        const { session, at } = workspace({ 'loans.state': `${first}\n${lentTwice.replace(/ *expect.*\n/, '')}\nstate Repaired like LentTwice { without L2 }` });
        const errors = (await session.validateFiles([at('loans.state')])).filter(d => d.severity === 'error');
        expect(errors.map(d => `${d.line}:${d.column} ${d.message}`)).toEqual(['7:7 bike17.loan requires [0..1], found {L1, L2}.', '7:7 bike17.borrower requires [0..1], found {Ana, Bo}.']);
    });

    test('is exported with everything that a variant has', async () => {
        const { session, at } = workspace({ 'loans.state': `state Changed like First {\n    L1.borrower = Bo\n}\n${first}` });
        const facts = { datalog: ['MountainBike("bike17").', 'Loan_borrower("L1", "Bo").'], alloy: ['bike17'], tptp: ['bike17', '(X = l1 & Y = bo)'] };
        for (const format of ['datalog', 'alloy', 'tptp'] as const) {
            const { files, diagnostics } = await session.translate(format, { files: [at('loans.state')] }, { state: 'Changed' });
            expect(diagnostics.filter(d => d.severity === 'error'), format).toEqual([]);
            for (const fact of facts[format]) expect(files[0].content, format).toContain(fact);
            expect(files[0].content, format).not.toMatch(/Loan_borrower\("L1", "Ana"\)|X = l1 & Y = ana/);
        }
    });

    test('has one layout', () => {
        const text = 'state B like A {\nwithout  L1,L2 in Ana.loans ,Child( Ana )  // gone\nindividual Bo:Person\n}', laid = 'state B like A {\n    without L1, L2 in Ana.loans, Child(Ana)  // gone\n    individual Bo: Person\n}';
        expect(formatStandalone('state', text)?.trimEnd()).toBe(laid);
    });
});

describe('in an editor, a variant', () => {
    const variant = 'state Changed like First {\n    without L1 in Ana.loans\n    L1.borrower = Bo\n    expect: Borrower.instances = {Bo}\n}', text = `${first}\n\n${variant}\n`;

    test('says what its words mean, and what its names stand for', async () => {
        const { hover, meaning, references } = await editor(text);
        expect(await hover('Changed §like')).toContain('starts from the individuals, types and facts of the one named here');
        expect(await hover('§without L1')).toContain('Leaves out an individual, a type or a fact');
        expect(await hover('L1 §in Ana')).toContain('What is before it is left out');
        expect(await hover('§Borrower.instances = {Bo}')).toContain('*instances in this state*: `Bo`');
        expect(await meaning('like §First')).toEqual(['state First two.state:1']);
        expect(await meaning('without §L1')).toEqual(['individual L1 two.state:4']);
        expect(await references('without §L1')).toEqual(['two.state:10', 'two.state:4', 'two.state:9']);
    });

    test('is renamed with the state that it starts from', async () => {
        const { rename } = await editor(text);
        expect(await rename('state §First', 'Start')).toBe(text.replaceAll('First', 'Start'));
        expect(await rename('like §First', 'Changed')).toContain('Two states of this file are named Changed');
        expect(await rename('without §L1', 'Loan1')).toBe(text.replaceAll('L1', 'Loan1'));
        expect(await rename('individual §Bo, Cy', 'Cy')).toContain('there is an error');
    });

    test('is offered what the other state has', async () => {
        const { session } = workspace({}), proposed = async (text: string) => {
            const lines = text.slice(0, text.indexOf('§')).split('\n');
            return (await session.completionsAt(text.replace('§', ''), lines.length - 1, lines.at(-1)!.length, 'two.state')).map(p => p.label);
        };
        // Same starts from Next, which cannot start from it in turn.
        expect(await proposed(`${first}\nstate Next like §\nstate Same like Next {}\nstate Third like First {}`)).toEqual(['First', 'Third']);
        expect(await proposed(`${first}\nstate Next §`)).toEqual(['of', 'like']);
        expect(await proposed('state Alone §')).toEqual(['of']);
        const next = (body: string) => proposed(`${first}\nstate Next like First {\n    ${body}\n}`);
        expect((await next('individual Di: Person\n    without §')).slice(0, 4)).toEqual(['Bo', 'Cy', 'bike17', 'L1']);
        expect(await next('individual Di: Person\n    without §')).not.toContain('Di');
        expect(await next('without L1 in Ana.§')).toEqual(['loans', 'bikes']);
        expect(await next('L1.borrower = §')).toEqual(expect.arrayContaining(['Ana', 'Bo', 'Cy']));
        const left = await next('without L1\n    expect: §');
        expect(left).toEqual(expect.arrayContaining(['Bo', 'bike17']));
        expect(left).not.toContain('L1');
        expect(await next('§')).toContain('without');
        expect(await proposed('state Alone of fleet {\n    §\n}')).not.toContain('without');
    });
});

test('a variant is named where a state is', async () => {
    const { session, at } = workspace({ 'loans.state': `${first}\nstate Same like First {}` }), diagnostics = await session.validateFiles([at('rentals.axioms'), at('loans.state')]);
    expect(diagnostics.find(d => basename(d.file) === 'rentals.axioms' && d.code === 'conjecture-refuted')?.message).toContain('idle is false in First (loans.state) and Same (loans.state)');
});
