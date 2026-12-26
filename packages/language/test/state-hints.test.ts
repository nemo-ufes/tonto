import { describe, expect, test } from 'vitest';
import { checkAxioms, evaluateState } from './documents.js';

const model = `ontology clinic

enum Color { red, green }

kind Person {
    licenseNumber: number
    badge: number [0..1]
    emails: string [*]
    [*] -- reports -- [0..1] (reportsTo) Person
    [*] -- keeps -- [0..1] (pet) Dog
    [1] -- owes -- [1..*] (debts) Debt
}
kind Dog { tag: number }
kind Debt
kind Account { currency: string [0..1] subtotal: number shippingCost: number [0..1] opened: date closed: date [0..1] }
kind Case {
    [*] -- has -- [*] (staff) Person
}
relation Person [*] -- knows -- [*] Person
`;

async function evaluate(axioms: string, queries: string[] = [], facts = '') {
    const { diagnostics, warnings = [], hints = [], information = [], answers } =
        await evaluateState({ ontology: model + axioms, state: `state S of clinic {${facts}}`, queries });
    expect(diagnostics).toEqual([]);
    return { found: [...warnings, ...hints, ...information], answers: answers.map(a => a.result) };
}

const codes = async (axioms: string) => (await evaluate(axioms)).found.map(d => d.code);
const inCase = (formula: string) => codes(`context Case { invariant: ${formula} }`);
const inAccount = (formula: string) => codes(`context Account { invariant: ${formula} }`);

describe('a value paired with itself (relational-extension §6)', () => {
    const diagonal = ['quantifier-includes-diagonal'];

    test.each([
        'all a, b in staff | knows(a, b)',
        'all a, b in staff | a != b',
        'no a, b in staff | knows(a, b)',
        'one a, b in staff | knows(a, b)',
        'all a in staff, b in staff | knows(a, b)',
        'all a in staff, b in self.staff | knows(a, b)',
        'all a: Person, b: Person | knows(a, b)',
        'all c: Case, a, b in c.staff | knows(a, b)',
        'all a, b, c in staff | a != b and b != c implies knows(a, c)',
        'no a, b in staff | a != b or knows(a, b)',
        'all a, b in staff | knows(a, b) implies a = b and some a.pet',
        'all a, b, c in staff | knows(a, b) and knows(b, c) implies a = b',
        'all a, b in staff | knows(a, b) iff a = b',
        'no a, b in staff | knows(a, b) and a = b'
    ])('%s', async formula => { expect(await inCase(formula)).toEqual(diagonal); });

    test.each([
        'all a, b in staff | a != b implies knows(a, b)',
        'all a, b in staff | not (b = a) implies knows(a, b)',
        'all a, b in staff | a != b and knows(a, b) implies knows(b, a)',
        'all a, b, c in staff | a != b and b != c and a != c implies knows(a, c)',
        'no a, b in staff | a != b and knows(a, b)',
        // Whoever is compared with itself is the same.
        'all a, b in staff | a.badge = b.badge and some a.badge and some b.badge implies a = b',
        'all a, b in staff | a = b or not knows(a, b)',
        'all a, b in staff | knows(a, b) implies a = b or knows(b, a)',
        'all a, b in staff | not (a != b and knows(a, b))',
        'no a, b in staff | not (a = b or knows(a, b))',
        'all a, b, c in staff | knows(a, b) and knows(a, c) implies a = b or a = c or b = c',
        'some a, b in staff | knows(a, b)',
        'some x, y in staff | x != y',
        'all a: Person, c: Case | a in c.staff',
        'all a in staff, b in a.debts | some c: Case | c = self',
        'all a in staff | all b in staff | knows(a, b)'
    ])('nothing for %s', async formula => { expect(await inCase(formula)).toEqual([]); });

    test('the message says how to leave it out, except for "one"', async () => {
        const text = async (formula: string) => (await evaluate(`context Case { invariant: ${formula} }`)).found[0].message;
        expect(await text('all a, b in staff | knows(a, b)')).toBe(
            'a and b have the same domain, so "all" also tests a value paired with itself. To leave that out, write "a != b implies (…)".');
        expect(await text('no a, b, c in staff | a != b and knows(a, c)')).toBe(
            'a, c and b have the same domain, so "no" also tests a value paired with itself. To leave that out, write "a != c and b != c and (…)".');
        expect(await text('one a, b in staff | knows(a, b)')).toContain('That counts as a combination.');
    });

    test('"one" counts ordered pairs', async () => {
        for (const formula of ['a != b', 'a != b and a.badge = b.badge and some a.badge and some b.badge', 'not (a = b) and (knows(a, b) and knows(b, a))']) {
            expect(await inCase(`one a, b in staff | ${formula}`), formula).toEqual(['one-counts-ordered-pairs']);
        }
        for (const formula of ['a != b and some a.reportsTo and a.reportsTo = b', 'a != b and knows(a, b)']) {
            expect(await inCase(`one a, b in staff | ${formula}`), formula).toEqual([]);
        }
    });

    test('a query and the body of a "let" get the hint once', async () => {
        const query = 'all a, b: Person | knows(a, b)';
        expect((await evaluate('', [query])).found.map(d => d.code)).toEqual(diagonal);
        const used = 'let friendly(c: Case) iff all a, b in c.staff | knows(a, b)\ncontext Case { invariant: friendly(self) invariant other: friendly(self) }';
        expect(await codes(used)).toEqual(diagonal);
    });
});

test('an inequality with a third value tells the two apart', async () => {
    const facts = 'individual c instanceOf Case individual x instanceOf Person { licenseNumber = 1 debts = {d} } individual y instanceOf Person { licenseNumber = 2 debts = {e} } ' +
        'individual d instanceOf Debt individual e instanceOf Debt has(c, x) has(c, y)';
    const { found, answers } = await evaluate('', ['one a, b in c.staff | a != b and a != y'], facts);
    expect(answers).toEqual(['true']);
    expect(found).toEqual([]);
    expect(await inCase('one a, b in staff | a != b and a.licenseNumber != b.licenseNumber')).toContain('one-counts-ordered-pairs');
});

describe('symmetric equality, inequality, and empty inclusion (relational-extension §8.4.3)', () => {
    const absent = ['operand-may-be-absent'];
    const inclusion = ['inclusion-holds-when-empty'];

    test.each(['currency = "EUR"', 'currency != "EUR"', 'not (currency = "EUR")', '"EUR" != currency', 'closed != opened',
        'currency != "EUR" or currency = "USD"', 'let c = currency | c != "EUR"'])('requires presence for %s', async formula => {
        const { diagnostics } = await evaluateState({ ontology: model + `context Account { invariant: ${formula} }`, state: 'state S of clinic {}' });
        expect(diagnostics.map(d => d.code)).toEqual(absent);
    });

    test.each(['currency = "EUR" or no currency', 'some currency and currency != "EUR"', 'some currency and currency = "EUR"',
        'no currency or currency != "EUR"', 'currency != "EUR" or no currency', 'some currency implies currency != "EUR"',
        'all c in currency | c != "EUR"', 'subtotal != 3', 'some closed and closed != opened', 'currency = {}', 'currency != {}',
        '"EUR" in currency'])('nothing for %s', async formula => {
        expect(await inAccount(formula)).toEqual([]);
    });

    test('sets remain allowed, while single-valued equality needs both sides', async () => {
        expect(await codes('context Person { invariant: emails != {"a@b.com"} }')).toEqual([]);
        const either = 'some a.badge or some b.badge';
        const result = await evaluateState({ ontology: model + `invariant: all a: Person | all b: Person | (${either}) implies a.badge != b.badge`,
            state: 'state S of clinic {}' });
        expect(result.diagnostics.map(d => d.code)).toEqual(absent);
    });

    test('a query warns and still evaluates with set semantics', async () => {
        const account = ' individual a instanceOf Account { subtotal = 1 opened = date "2020-01-01" } ';
        const asked = await evaluate('', ['a.currency != "EUR"', 'a.currency = "EUR"'], account);
        expect(asked.answers).toEqual(['true', 'false']);
        expect(asked.found.map(d => d.code)).toEqual(['operand-may-be-absent', 'operand-may-be-absent']);
    });

    test('a "let" depends on where it is used', async () => {
        const foreign = 'let foreign(a: Account) iff a.currency != "EUR"\n';
        expect(await codes(foreign)).toEqual([]);
        const used = await evaluateState({ ontology: model + foreign + 'context Account { invariant: foreign(self) }', state: 'state S of clinic {}' });
        expect(used.diagnostics.map(d => d.code)).toEqual(absent);
        expect(await codes(foreign + 'context Account { invariant: some currency implies foreign(self) }')).toEqual([]);
    });

    test('inclusion on an empty-possible left side warns in definitions only', async () => {
        expect(await codes('context Person { invariant: emails subsets {"a@b.com"} }')).toEqual([]);
        const { found } = await evaluate('phase Tagged specializes Person\ndefinition: Tagged iff emails subsets {"a@b.com"}');
        expect(found).toMatchObject([{ code: 'inclusion-holds-when-empty',
            message: 'emails may be empty, because Person.emails is [*]. The inclusion holds then, which adds whatever has no value to Tagged. ' +
                'Write "some emails and …" to require a value, or "no emails or …" to say that there need not be one.' }]);
        expect(await codes('phase Tagged specializes Person\ndefinition: Tagged iff some emails and emails subsets {"a@b.com"}')).toEqual([]);
        expect(await codes('phase Tagged specializes Person\ndefinition: Tagged iff no emails or emails subsets {"a@b.com"}')).toEqual([]);
        expect(found.map(d => d.code)).toEqual(inclusion);
    });

    test('a set from which a variable takes its value is not empty for it', async () => {
        const said = (condition: string) => codes(`relation Person [*] -- echoes -- [*] Person\ndefinition: echoes(p, q) iff ${condition}`);
        expect(await said('some e: p.emails & q.emails | p.emails & q.emails subsets {e}')).toEqual([]);
        expect(await said('some e: p.emails + q.emails | (p.emails + q.emails) disjoint {"b"} and e != "c"')).toEqual([]);
        expect(await said('some e: p.emails | p.emails subsets {e} and e in q.emails')).toEqual([]);
        // Another set can still be empty, and so can this one outside the body.
        expect(await said('some e: p.emails | p.emails & q.emails subsets {e}')).toEqual(inclusion);
        expect(await said('some e: p.emails + q.emails | p.emails & q.emails subsets {e}')).toEqual(inclusion);
        expect(await said('(some e: p.emails & q.emails | e != "c") and p.emails & q.emails subsets {"a@b.com"}')).toEqual(inclusion);
    });

    // An empty set then keeps the candidate out, so nothing is added.
    test.each([['not (emails subsets {"a@b.com"})', false], ['emails subsets {"a@b.com"} implies licenseNumber > 3', false],
        ['no e in {licenseNumber} | emails subsets {"a@b.com"}', false], ['not not (emails subsets {"a@b.com"})', true],
        ['not (licenseNumber > 3 and not (emails subsets {"a@b.com"}))', true], ['licenseNumber > 3 implies emails subsets {"a@b.com"}', true],
        ['all e in {licenseNumber} | emails subsets {"a@b.com"}', true]])('%s warns: %s', async (formula, warns) => {
        expect(await codes(`phase Tagged specializes Person\ndefinition: Tagged iff ${formula}`)).toEqual(warns ? inclusion : []);
    });

    test('the warning names what the author wrote', async () => {
        const message = async (axioms: string) => (await evaluate(axioms)).found.find(d => d.code === inclusion[0])?.message;
        expect(await message('relation Person [*] -- echoes -- [*] Person\ndefinition: echoes(p, q) iff p.emails subsets q.emails'))
            .toMatch(/^p\.emails may be empty.* to echoes\. Write "some p\.emails and …"/);
        expect(await message('phase Tagged specializes Person\ndefinition: Tagged iff (emails + emails) subsets {"a@b.com"}'))
            .toMatch(/^The left side, E, may be empty.*Write "some E and …".*"no E or …"/);
    });
});

describe('tests of what is always present (relational-extension §8.4.3)', () => {
    const redundant = ['presence-test-redundant'];

    test.each(['(subtotal else 0) > 1', 'some subtotal', 'some currency and some currency', 'some currency implies (currency else "EUR") = "EUR"',
        'all c in currency | some currency', 'no currency or some currency', 'some self', 'some #currency'])('%s', async formula => {
        expect(await inAccount(formula)).toEqual(redundant);
    });

    test.each(['some currency', 'subtotal + (shippingCost else 0) > 1', 'some currency and currency = "EUR"', 'some a: Account | a = self', 'some (currency - {"EUR"})',
        'some Account.instances'])('nothing for %s', async formula => {
        expect(await inAccount(formula)).toEqual([]);
    });

    test('the message names what ensures it', async () => {
        const text = async (axioms: string) => (await evaluate(axioms)).found[0].message;
        expect(await text('context Account { invariant: (subtotal else 0) > 1 }')).toBe(
            'subtotal always has a value here, because Account.subtotal is [1]. The default never applies.');
        expect(await text('invariant: all p: Person | no p.debts implies p.licenseNumber = 0')).toBe(
            'p.debts always has a value here, because Person.debts is [1..*]. The test with "no" is always false.');
        expect(await text('role Keeper specializes Person\ndefinition: Keeper iff some pet\ncontext Keeper { invariant: some pet }')).toBe(
            'pet always has a value here, because the definition of its type tests for one. The test with "some" is always true.');
        expect(await text('invariant: some Account')).toBe(
            'Account always has a value here, because it names the type itself, and its instances are Account.instances. The test with "some" is always true.');
    });

    test('a candidate, a parameter and a query need not have a value', async () => {
        expect(await codes('role Debtor specializes Person\ndefinition: Debtor iff some loans\nrelation Debtor [*] -- took -- [1..*] (loans) Debt')).toEqual([]);
        expect(await codes('let known(p: Person) iff some p and p.licenseNumber > 0\ncontext Person { invariant: known(pet.tag else self) }'.replace('pet.tag else self', 'self'))).toEqual([]);
        expect(await codes('let owing(p: Person) iff some p.debts')).toEqual(redundant);
        expect((await evaluate('', ['some Person.instances.debts', 'all p: Person | some p.debts'])).found).toEqual([]);
    });
});

describe('generalization sets over defined types (relational-extension §8.8)', () => {
    async function partition(modifiers: string, attributes: string, conditions: Record<string, string>, more = '') {
        const phases = Object.entries(conditions).map(([name, condition]) => `phase ${name} specializes Person\ndefinition: ${name} iff ${condition}`).join('\n');
        const { diagnostics, warnings = [] } = await evaluateState({ state: 'state S of people {}', ontology: `ontology people
enum Size { small, medium, large }
kind Person { ${attributes} }
${phases}
${modifiers} genset LifeStage { general Person specifics ${Object.keys(conditions).join(', ')} }
${more}` });
        return [...diagnostics, ...warnings].map(d => `${d.code}: ${d.message}`);
    }
    const age = 'age: number';

    test('complementary comparisons are disjoint and complete', async () => {
        expect(await partition('disjoint complete', age, { Child: 'age < 18', Adult: 'age >= 18' })).toEqual([]);
        expect(await partition('disjoint complete', age, { Child: 'age < 18', Grown: 'age >= 18 and age < 65', Senior: 'age >= 65' })).toEqual([]);
        expect(await partition('disjoint complete', 'born: const date', { Old: 'born < date "2000-01-01"', New: 'born >= date "2000-01-01"' })).toHaveLength(2);
        expect(await partition('disjoint complete', 'size: Size', { S: 'size = small', M: 'size = medium', L: 'size = Size.large' })).toEqual([]);
        expect(await partition('disjoint complete', 'active: boolean', { On: 'active', Off: 'not active' })).toEqual([]);
        expect(await partition('disjoint complete', 'age: number limit: number', { Below: 'age < limit', Above: 'age >= limit' })).toEqual([]);
    });

    test('an overlap comes with a witness', async () => {
        expect(await partition('disjoint', age, { Child: 'age < 18', Minor: 'age < 21' })).toEqual([
            'defined-specifics-overlap: LifeStage is disjoint, but an instance of Person with age = 17 would belong to both Child and Minor.']);
        expect(await partition('disjoint', 'emails: string [*]', { A: '"a" in emails', B: '"b" in emails' })).toEqual([
            'defined-specifics-overlap: LifeStage is disjoint, but an instance of Person with emails = {"a", "b"} would belong to both A and B.']);
        expect(await partition('disjoint', 'half: number age: number', { Child: 'age < 18', Minor: 'age < 21' }, 'context Person { definition: age = half + half }')).toHaveLength(1);
        expect(await partition('', age, { Child: 'age < 18', Minor: 'age < 21' })).toEqual([]);
    });

    test('a gap is an error, unless only absence leaves it', async () => {
        expect(await partition('complete', age, { Child: 'age < 18', Adult: 'age > 18' })).toEqual([
            'defined-specifics-incomplete: LifeStage is complete, but an instance of Person with age = 18 would belong to none of Child, Adult.']);
        expect(await partition('disjoint complete', 'size: Size', { S: 'size = small', L: 'size = large' })).toEqual([
            'defined-specifics-incomplete: LifeStage is complete, but an instance of Person with size = Size.medium would belong to none of S, L.']);
        expect(await partition('disjoint complete', 'age: number [0..1]', { Child: 'some a in age | a < 18', Adult: 'some a in age | a >= 18' })).toEqual([
            'defined-specifics-incomplete: LifeStage is complete, but an instance of Person without age would belong to none of Child, Adult. If every instance has a value for age, make it mandatory.']);
        expect((await partition('disjoint complete', 'age: number [0..1]', { Child: 'age < 18', Adult: 'age >= 18' }))[0]).toContain('operand-may-be-absent');
    });

    test('a list of all the types leaves no room for another', async () => {
        const ontology = `ontology cars
enum Powertrain { combustion, hybrid, electric }
kind Car
type CarModel { powertrain: const Powertrain }
subkind E specializes CarModel\ndefinition: E iff powertrain = electric
subkind H specializes CarModel\ndefinition: H iff powertrain = hybrid
disjoint complete genset byPowertrain { general CarModel specifics E, H }
`;
        const codes = async (more = '') => (await evaluateState({ ontology: ontology + more, state: 'state S of cars {}' })).diagnostics.map(d => d.code);
        const association = '@instantiation relation Car [*] -- hasModel -- [1] CarModel\n';
        expect(await codes(association)).toEqual(['defined-specifics-incomplete']);
        expect(await codes(`${association}subkind Leaf specializes Car subkind Prius specializes Car
disjoint complete genset models { general Car categorizer CarModel specifics Leaf, Prius }`)).not.toContain('defined-specifics-incomplete');
    });

    test('a list that leaves others out proves nothing about them', async () => {
        const run = async (association: string, set: string, more = '') => (await evaluateState({ state: 'state S of cars {}', ontology: `ontology cars
kind Car
type CarModel { doors: const number }
subkind Compact specializes CarModel\ndefinition: Compact iff doors < 4
subkind Coupe specializes CarModel\ndefinition: Coupe iff doors < 3
disjoint genset bySize { general CarModel specifics Compact, Coupe }
subkind Leaf (instanceOf CarModel) specializes Car
subkind Prius (instanceOf CarModel) specializes Car
@instantiation relation Car [*] -- hasModel -- ${association} CarModel
${set} genset models { general Car categorizer CarModel specifics Leaf, Prius }
${more}` })).diagnostics.map(d => d.code);
        const overlap = ['defined-specifics-overlap'];
        expect(await run('[0..1]', 'disjoint')).toEqual(overlap);
        expect(await run('[*]', '')).toEqual(overlap);
        // The list is closed by the association or by an axiom.
        expect(await run('[1]', 'disjoint complete')).not.toContain(overlap[0]);
        expect(await run('[*]', '', 'invariant: CarModel.instances = {Leaf, Prius}')).not.toContain(overlap[0]);
    });

    test('a closed list of some of the instances leaves the others open', async () => {
        const run = async (general: string) => (await evaluateState({ state: 'state S of cars {}', ontology: `ontology cars
kind Car
type VehicleModel { doors: const number }
subkind CarModel specializes VehicleModel
subkind Compact specializes ${general}
definition: Compact iff doors < 4
subkind Coupe specializes ${general}
definition: Coupe iff doors < 3
disjoint genset bySize { general ${general} specifics Compact, Coupe }
@instantiation relation Car [*] -- hasModel -- [1] CarModel
subkind Leaf specializes Car subkind Prius specializes Car
disjoint complete genset models { general Car categorizer CarModel specifics Leaf, Prius }` })).diagnostics.map(d => d.code);
        expect(await run('VehicleModel')).toContain('defined-specifics-overlap');
        expect(await run('CarModel')).not.toContain('defined-specifics-overlap');
    });

    test('an attribute computed from what a witness has can rule it out', async () => {
        const overlap = { A: '"a" in names', B: '"b" in names' };
        expect((await partition('disjoint', 'names: string [1..*]', overlap))[0]).toContain('would belong to both A and B');
        expect((await partition('disjoint', 'names: string [1..*] several: string [*]', overlap, 'context Person { definition: several = names }'))[0]).toContain('would belong to both A and B');
        expect(await partition('disjoint', 'names: string [1..*] first: string', overlap, 'context Person { definition: first = names }')).toEqual([]);
        expect(await partition('disjoint', 'names: string [1..*] first: string', overlap, 'context Person { definition: first = names - {"c"} }')).toEqual([]);
    });

    test('what else is said about a person can rule a witness out', async () => {
        const overlap = { Child: 'age < 18', Minor: 'age < 21' }, gap = { Child: 'age < 18', Adult: 'age > 18' };
        expect(await partition('disjoint', age, overlap, 'context Person { invariant: age >= 18 }')).toEqual([]);
        expect(await partition('complete', age, gap, 'context Person { invariant: age != 18 }')).toEqual([]);
        expect(await partition('complete', age, gap, 'context Person { invariant: age != 19 }')).toHaveLength(1);
        // Nothing is concluded from conditions that read more than the person.
        expect(await partition('complete', age, gap, 'invariant: all p: Person | p.age != 18')).toEqual([]);
        expect(await partition('disjoint', age, { Child: 'age < 18', Friend: 'some friends' }, 'relation Person [*] -- likes -- [*] (friends) Person')).toEqual(
            [expect.stringContaining('phase-definition-not-intrinsic')]);
    });
});

describe('axioms checked without a state', () => {
    test('what a definition commits to needs no population', async () => {
        const check = async (axioms: string) => {
            const { diagnostics, warnings = [], hints = [] } = await checkAxioms({ ontology: model, axioms });
            return [...diagnostics, ...warnings, ...hints].map(d => d.code);
        };
        expect(await check('axioms A of clinic context Case { invariant: all a, b in staff | knows(a, b) }')).toEqual(['quantifier-includes-diagonal']);
        expect(await check('axioms A of clinic context Account { invariant: currency != "EUR" invariant other: some subtotal }'))
            .toEqual(['operand-may-be-absent', 'presence-test-redundant']);
        expect(await check('axioms A of clinic context Account { invariant: some currency and currency != "EUR" invariant other: some subtotal }'))
            .toEqual(['invariant-redundant']);
        expect(await check('axioms A of clinic context Case { invariant: #staff > 3 }')).toEqual([]);
        const phases = model + 'phase Low specializes Account phase High specializes Account disjoint genset Level { general Account specifics Low, High }';
        expect((await checkAxioms({ ontology: phases, axioms: 'axioms A of clinic definition: Low iff subtotal < 5 definition: High iff subtotal > 3' })).diagnostics.map(d => d.code))
            .toEqual(['defined-specifics-overlap']);
    });
});

describe('claims and comparisons in a state', () => {
    test('a domain that rests on the claim itself (relational-extension §2.9)', async () => {
        const ontology = `ontology school
kind Person
role Student specializes Person
role Employee specializes Person
role Assistant specializes Student, Employee\ndefinition: Assistant iff some assignments
relator Assignment {
    @mediation (assignments) [*] -- [1] (const assistant) Assistant
    @mediation [*] -- of -- [1] (const course) Course
}
kind Course`;
        const state = (claim: string) => `state S of school { individual x instanceOf ${claim} individual c instanceOf Course
            individual a instanceOf Assignment { assistant = x course = c } }`;
        const ask = async (claim: string) => (await evaluateState({ ontology, state: state(claim), queries: ['Assistant.instances'] }));
        const rests = await ask('Assistant');
        expect(rests).toMatchObject({ diagnostics: [], answers: [{ result: '{x}' }], information: [{ source: 'state', code: 'domain-rests-on-claim',
            message: 'Assistant(x) holds, but only the claim Assistant(x) makes x an instance of Employee and Student. State that independently.' }] });
        expect((await ask('Student')).information).toMatchObject([{ message:
            'Assistant(x) holds, but only the link a.assistant = x makes x an instance of Employee. State that independently.' }]);
        expect((await evaluateState({ ontology, state: state('Student').replace('individual c', 'Employee(x) Assistant(x) individual c') })).information).toBeUndefined();
    });

    test('an undefined comparison follows the values it compares (relational-extension §2.7.4)', async () => {
        const ontology = `ontology people
kind Person
quality Height { centimeters: number note: string [0..1]
    @characterization (height) [1] -- [1] (const bearer) Person }
@comparative relation Person (taller) [*] -- tallerThan -- [*] (shorter) Person derivedFrom Height`;
        const state = (facts: string, note = '') => `state S of people {
individual Ana instanceOf Person { height = h1 } individual Bo instanceOf Person { height = h2 } individual Cy instanceOf Person { height = h3 }
individual h1 instanceOf Height { centimeters = 180 ${note} } individual h2 instanceOf Height { centimeters = 170 ${note} } individual h3 instanceOf Height { centimeters = 170 ${note} }
${facts} }`;
        const plain = ontology.replace(' note: string [0..1]', '');
        const check = async (facts: string, model = plain, note = '') => (await evaluateState({ ontology: model, state: state(facts, note) })).diagnostics;
        expect(await check('tallerThan(Ana, Bo) tallerThan(Ana, Cy)')).toEqual([]);
        expect(await check('tallerThan(Ana, Bo)')).toMatchObject([{ source: 'ontology', line: 5, code: 'comparative-not-supervenient',
            message: 'tallerThan(Ana, Bo) holds and tallerThan(Ana, Cy) does not, though each Height has the same values. The relation is derived from Height, so both have to hold or neither.' }]);
        expect(await check('tallerThan(Bo, Cy)')).toHaveLength(1);
        // Whether an unknown note makes two heights differ is left open.
        expect(await check('tallerThan(Ana, Bo)', ontology)).toEqual([]);
        expect(await check('tallerThan(Ana, Bo)', ontology, 'note = "standing"')).toHaveLength(1);
        // Two values where one is allowed is another problem, reported as that.
        const doubled = state('tallerThan(Ana, Bo)').replaceAll('centimeters = 170', 'centimeters = {170, 171}');
        expect(new Set((await evaluateState({ ontology: plain, state: doubled })).diagnostics.map(d => d.code))).toEqual(new Set(['multiplicity-violated']));
        expect((await checkAxioms({ ontology: ontology })).diagnostics).toEqual([]);
    });

    test('a member with two unrelated declarations is ambiguous', async () => {
        const { diagnostics } = await evaluateState({ ontology: 'ontology o kind A category B of functional-complexes { code: number } category C of functional-complexes { code: number } subkind D specializes A, B, C',
            state: 'state S of o {}', queries: ['D.instances.code'] });
        expect(diagnostics).toMatchObject([{ code: 'short-reference-ambiguous', message: 'code could be B.code or C.code, and a path cannot say which. Give one of them another name in the ontology.' }]);
    });

    test('a member that a subclass declares again is the one of the subclass', async () => {
        const model = `ontology sports
kind Person { code: string [0..1] }
subkind Athlete specializes Person { code: string }
collective Group { @membership [*] <>-- [*] (members) Person }
subkind Club specializes Group { @membership [*] <>-- [1..*] (members subsets Group.members) Athlete }`;
        const facts = (member: string) => `state S of sports { individual a instanceOf Athlete { code = "A" } individual b instanceOf Person individual c instanceOf Club { members = ${member} } }`;
        const axioms = 'context Club { invariant coded: all m in members | m.code != "" }\ncontext Group { invariant: some members }';
        const { diagnostics, answers } = await evaluateState({ ontology: model, axioms, state: facts('a'), queries: ['c.members', 'Club.instances.members.code', 'a.code'] });
        expect([diagnostics, answers?.map(a => a.result)]).toEqual([[], ['{a}', '{"A"}', '"A"']]);
        // A member of a club is an athlete, who has a code.
        expect((await evaluateState({ ontology: model, state: facts('b') })).diagnostics.map(d => d.message)).toEqual(['b.code requires [1], found {}.']);
    });

    test('a violated invariant about a literal says what was found', async () => {
        const { diagnostics } = await evaluateState({ ontology: 'ontology o enum Color { red, green } kind A { color: Color } context A { invariant: color = red }',
            state: 'state S of o { individual a instanceOf A { color = green } }' });
        expect(diagnostics).toMatchObject([{ code: 'invariant-violated', message: expect.stringContaining('fails for a, where color = Color.green.') }]);
    });
});
