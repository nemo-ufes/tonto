import { describe, expect, test } from 'vitest';
import { changeOf, Changes, spareIn, type Contrast } from '../src/contrast.js';
import { viewOf } from '../src/example-report.js';
import { Draft } from '../src/state/draft.js';
import { evaluateState, resolveAxioms } from '../src/state/evaluate.js';
import type { Kind } from '../src/state/expressions.js';

const shop = `ontology shop axioms rules
enum Status { open, closed }
kind Person { name: string age: number born: date [0..1] nicknames: string [*] }
subkind Child specializes Person
subkind Adult specializes Person
disjoint genset ages { general Person specifics Child, Adult }
kind Product { price: number }
relator Purchase {
    total: number
    at: time [0..1]
    status: Status
    isPaid: boolean
    @mediation (purchases) [*] -- [1] (buyer) Person
    @mediation (sales) [*] -- [1..*] (items) Product
}
abstractum Grade
enum LetterGrade specializes Grade { A, B, F }
datatype PointGrade specializes Grade { points: const number }
relation Person [*] -- gradedWith -- [0..1] (grade) Grade`;

/** What an evaluation says of the invariant that the axioms end with. */
async function trialOf(axioms: string, wanted = 'true') {
    const document = `axioms rules of shop\n${axioms}`, { theory, found } = await resolveAxioms({ ontology: shop, axioms: document });
    expect(found.diagnostics).toEqual([]);
    let tries = 0;
    const evaluate = async (draft: Draft) => { tries++; return evaluateState({ ontology: shop, axioms: document, state: draft.write().replace(/\}\s*$/, `expect: ${wanted}\n}`) }); };
    const broken = async (draft: Draft) => (await evaluate(draft)).diagnostics.map(d => d.code);
    const names = axioms.match(/[a-zA-Z_]\w*/g)!, values = new Map<Kind, string[]>([['number', axioms.match(/\b\d+\b/g) ?? []], ['string', axioms.match(/"[^"]*"/g) ?? []], ['date', axioms.match(/date "[^"]*"/g) ?? []]]);
    return {
        tries: () => tries, breaks: async (draft: Draft) => (await broken(draft)).includes('invariant-violated'),
        changes: new Changes(theory!.schema, { names, values }, {
            allows: async draft => !(await broken(draft)).length, forbids: async draft => { const codes = await broken(draft); return codes.length > 0 && codes.every(code => code === 'invariant-violated'); }
        }, () => false)
    };
}
const state = (body: string) => Draft.read(`state S of shop {\n${body}\n}\n`);
const person = (name: string, facts = '', type = 'Person') => `individual ${name}: ${type} {\nname = "${name}"\nage = 30\n${facts ? `${facts}\n` : ''}}`;
const purchase = (facts: string, items = 'items = {milk}') => `individual sale: Purchase {\nbuyer = ann\n${items}\nstatus = Status.open\nisPaid = true\n${facts}\n}\n${person('ann')}\nindividual milk instanceOf Product {\nprice = 2\n}\nindividual tea instanceOf Product {\nprice = 3\n}`;

/** The change that is found from one of the two states. */
async function least(axioms: string, start: { allowed?: string; forbidden?: string }, wanted?: string): Promise<string | undefined> {
    const { changes } = await trialOf(axioms, wanted), found = await changes.least({ ...start.allowed && { allowed: state(start.allowed) }, ...start.forbidden && { forbidden: state(start.forbidden) } });
    return found && changeOf(found);
}

describe('the smallest change', () => {
    test('is at the limit that an invariant draws, from whichever side it is found', async () => {
        const rule = 'context Person { invariant adult: age >= 18 }', child = person('ann').replace('30', '0');
        expect(await least(rule, { allowed: person('ann') })).toBe('with ann.age = 17 instead of 18');
        expect(await least(rule, { forbidden: child })).toBe('with ann.age = 17 instead of 18');
        // Of two values that belong together, the one that is mentioned first.
        expect(await least('context Purchase { invariant dear: all p in items | total > p.price }', { allowed: purchase('total = 1000') })).toBe('with sale.total = 2 instead of 3');
        // A limit that is calculated is written nowhere.
        expect(await least('context Purchase { invariant fair: all p in items | total < p.price * 20 + 5 }', { allowed: purchase('total = 1') })).toBe('with sale.total = 45 instead of 44');
        expect(await least('context Person { invariant recent: some born implies born > date "2000-01-01" }', { allowed: person('ann', 'born = date "2020-05-01"') }, 'some p: Person | some p.born')).toBe('with ann.born = date "2000-01-01" instead of date "2000-01-02"');
        expect(await least('context Purchase { invariant early: some at implies at < time "18:00:00" }', { allowed: purchase('total = 1\nat = time "09:00:00"') }, 'some p: Purchase | some p.at')).toBe('with sale.at = time "18:00:00" instead of time "17:59:00"');
    });

    test('can be in a text, a truth value, an enumeration, a list or a link', async () => {
        expect(await least('context Person { invariant: unique name }', { allowed: `${person('ann')}\n${person('bob')}` })).toBe('with ann.name = "bob" instead of "ann"');
        expect(await least('context Purchase { invariant: isPaid = true }', { allowed: purchase('total = 1') })).toBe('with sale.isPaid = false instead of true');
        expect(await least('context Purchase { invariant: status = open }', { allowed: purchase('total = 1') })).toBe('with sale.status = Status.closed instead of Status.open');
        expect(await least('context Person { invariant: "Annie" in nicknames }', { allowed: person('ann', 'nicknames = {"Annie", "An"}') })).toBe('with ann.nicknames = {"An"} instead of {"Annie", "An"}');
        expect(await least('context Purchase { invariant: #items < 2 }', { allowed: purchase('total = 1') })).toBe('with sale.items = {milk, tea} instead of {milk}');
        expect(await least('context Person { invariant: some born }', { allowed: person('ann', 'born = date "2020-05-01"') })).toBe('without ann.born');
    });

    test('can be a type, or an individual more or less', async () => {
        expect(await least('invariant: no Child.instances', { forbidden: person('ann', '', 'Child') }, 'some Person.instances')).toBe('with ann as an instance of Child instead of Person');
        expect(await least('invariant: #Person.instances < 2', { forbidden: `${person('ann')}\n${person('bob')}` })).toBe('with bob as well');
        expect(await least('invariant: #Person.instances > 1', { allowed: `${person('ann')}\n${person('bob')}` })).toBe('without bob');
        // Whatever cannot do without an individual goes with it.
        expect(await least('invariant: #Purchase.instances < 1 and #Person.instances < 1', { forbidden: purchase('total = 1') }, 'some Product.instances')).toBe('with sale and ann as well');
    });

    test('leaves the condition of the invariant met, and breaks nothing else', async () => {
        const rule = 'context Purchase { invariant large: total > 100 implies #items > 1 }', wanted = 'some p: Purchase | p.total > 100';
        // With a total of 100 it would hold too, but only because it says nothing then.
        expect(await least(rule, { forbidden: purchase('total = 101') }, wanted)).toBe('with sale.items = {milk} instead of {milk, tea}');
        // Nothing breaks one that is always true.
        expect(await least('invariant: some Person.instances or no Person.instances', { allowed: person('ann') })).toBeUndefined();
    });

    test('takes few evaluations where the invariant names what decides', async () => {
        const { changes, tries } = await trialOf('context Person { invariant adult: age >= 18 }');
        expect(await changes.least({ allowed: state(`${person('ann')}\n${person('bob')}`) })).toBeDefined();
        expect(tries()).toBeLessThan(25);
    });

    test('puts a literal or a value in place of another where a class is expected', async () => {
        const graded = (value: string) => person('ann', `grade = ${value}`);
        expect(await least('context Person { invariant: LetterGrade.F not in grade }', { allowed: graded('LetterGrade.B') })).toBe('with ann.grade = LetterGrade.F instead of LetterGrade.B');
        expect(await least('context Person { invariant: all g in grade[PointGrade] | g.points > 4 }', { allowed: graded('PointGrade { points = 5 }'), forbidden: graded('PointGrade { points = 4 }') }))
            .toBe('with ann.grade = PointGrade { points = 4 } instead of PointGrade { points = 5 }');
    });
});

test('what an invariant does not concern stands apart', async () => {
    const { breaks } = await trialOf('context Purchase { invariant large: total > 100 implies #items > 1 }'), draft = state(purchase('total = 101'));
    const { individuals, facts } = await spareIn(draft, new Set(['milk']), new Set(['total', 'items']), breaks, () => false);
    expect([...individuals]).toEqual(['ann', 'tea']);
    expect([...facts]).toEqual(['sale.buyer', 'sale.status', 'sale.isPaid', 'milk.price']);
    expect(draft.arranged(individuals, fact => facts.has(`${fact.owner}.${fact.name}`), '// The rest.').write()).toBe(`state S of shop {
individual sale: Purchase {
items = {milk}
total = 101
buyer = ann
status = Status.open
isPaid = true
}
individual milk: Product {
price = 2
}
// The rest.
individual ann: Person {
name = "ann"
age = 30
}
individual tea: Product {
price = 3
}
}
`);
});

describe('a draft', () => {
    test('reads what a state says and writes the same again', () => {
        const text = 'state S of shop {\nsubkind Model1 (instanceOf Model) specializes Bicycle\nModel1.load = 3\nindividual a: Person, shop.Buyer {\nname = "a, {b} \\" = c"\nprice = Money { amount = 1 currency = "EUR" }\nlinks = {b, c}\n}\nindividual b: Person\nAna.age = 3\nknows(a, b)\nexpect: some a.links\nexpect violation of few\n}\n', draft = Draft.read(text);
        expect(draft.write()).toBe(text);
        // An editor can remember a state that an earlier version wrote.
        expect(Draft.read(text.replaceAll(/^individual (\w): /gm, 'individual $1 instanceOf ')).write()).toBe(text);
        expect(draft.facts.map(f => [f.owner, f.name, f.values.length])).toEqual([['Model1', 'load', 1], ['a', 'name', 1], ['a', 'price', 1], ['a', 'links', 2], ['Ana', 'age', 1]]);
        expect(draft.individuals.map(one => one.types)).toEqual([['Person', 'shop.Buyer'], ['Person']]);
        expect(draft.expectations).toEqual(['some a.links']);
        // Without the last one, a state that is meant to break something would be an error.
        expect(draft.unexpecting.write().match(/^expect.*/gm)).toEqual(['expect violation of few']);
        // A link goes with either of its ends.
        expect(draft.without(new Set(['b'])).write()).toMatch(/links = \{c\}\n\}\nAna\.age = 3\nexpect/);
        expect(changeOf({ allowed: draft, forbidden: draft.withoutLine('knows(a, b)') })).toBe('without knows(a, b)');
    });
});

describe('what an editor shows', () => {
    const expecting = (text: string, line: string) => text.replace(/\}\s*$/, `${line}\n}\n`);
    const example = (pair: Contrast, message: string) => ({
        name: 'Person.adult', kind: 'invariant' as const, file: '/rules.axioms', line: 2, column: 5, owner: 'Person', text: 'invariant adult: age >= 18\n        or name = "ann"', change: changeOf(pair),
        satisfied: { verdict: 'found' as const, state: expecting(pair.allowed.write({ header: 'state AdultHolds of shop {' }), 'expect: some Person.instances'), uses: [] },
        broken: { verdict: 'found' as const, state: expecting(pair.forbidden.write({ header: 'state AdultFails of shop {' }), 'expect violation of adult'), message, uses: [] }
    });

    test('is the same text twice, but for what matters', async () => {
        const allowed = state(person('ann')), forbidden = allowed.giving(allowed.facts[1], ['17']);
        const view = viewOf(example({ allowed, forbidden }, 'adult fails for ann, where age = 17.'), [], { display: file => file, seconds: 10 }), [left, right] = [view.allowed!, view.forbidden!].map(text => text.split('\n'));
        expect(left.slice(0, 7)).toEqual(['// context Person {', '//     invariant adult: age >= 18', '//         or name = "ann"', '// }', '// Forbidden with ann.age = 17 instead of 30: adult fails for ann, where age = 17.', 'state Adult of shop {', '    individual ann: Person {']);
        // The violation is expected only where there is one.
        const [marked] = right.splice(right.findIndex(line => line.includes('expect')), 1);
        expect(marked).toBe('    expect violation of adult');
        expect(left.flatMap((line, i) => line === right[i] ? [] : [line.trim(), right[i].trim()])).toEqual(['age = 30 // allowed', 'age = 17 // forbidden']);
        expect(right).toHaveLength(left.length);
        // Both are valid as they stand, so a reader can copy either.
        const axioms = 'axioms rules of shop\ncontext Person { invariant adult: age >= 18 }';
        for (const state of [view.allowed!, view.forbidden!]) expect((await evaluateState({ ontology: shop, axioms, state })).diagnostics).toEqual([]);
        expect(view.tests.map(text => text.split('\n')[0])).toEqual(['state AdultHolds of shop {', 'state AdultFails of shop {']);
    });

    test('marks what only one of the two states has', () => {
        const forbidden = state(`${person('ann')}\n${person('bob')}`), view = viewOf(example({ allowed: forbidden.without(new Set(['bob'])), forbidden }, ''), [], { display: file => file, seconds: 10 });
        expect(view.allowed).not.toContain('// allowed');
        expect(view.forbidden).toContain('individual bob: Person { // forbidden with this\n');
        expect(view.forbidden).toContain('// Forbidden with bob as well.\n');
    });

    test('has the expected violation also where no single change was found', () => {
        const one = { ...example({ allowed: state(person('ann')), forbidden: state(person('bob')) }, 'adult fails for bob.'), change: undefined };
        const { text } = viewOf(one, [], { display: file => file, seconds: 10 });
        expect(text!.match(/expect.*/g)).toEqual(['expect violation of adult']);
    });
});
