import { describe, expect, test } from 'vitest';
import { evaluateState } from '../src/state/evaluate.js';

const ontology = `ontology sales
kind Person { name: string [0..1]  nicknames: string [*]  age: number [0..1] }
kind Product { weight: number  origin: Origin [0..1] }
subkind Book specializes Product
enum Origin { local, foreign }
role Customer specializes Person
relator Purchase {
    total: number
    paid: boolean
    discount: number [0..1]
    @mediation [*] -- buys -- [1] (buyer) Person
    @mediation [*] -- sells -- [1] (seller) Person
    @mediation [*] -- covers -- [1..*] (items) Product
}
relation Person [*] -- isFriendOf -- [*] (friends) Person`;
const facts = `
    individual Ana instanceOf Person { name = "Ana" age = 12 friends = {Bo, Cy, Di, Ed, Fay} }
    individual Bo instanceOf Person
    individual Cy instanceOf Person
    individual Di instanceOf Person
    individual Ed instanceOf Person
    individual Fay instanceOf Person { nicknames = {"F", "Fa"} }
    individual novel instanceOf Book { weight = 20 origin = foreign }
    individual pen instanceOf Product { weight = 3 }
    individual p1 instanceOf Purchase { total = 0 paid = true buyer = Ana seller = Ana items = {novel, pen} }
    individual p2 instanceOf Purchase { total = 150 paid = false buyer = Bo seller = Ana items = {novel} discount = 5 }`;

const evaluate = (axioms: string, expected = '') => evaluateState({ ontology, axioms, state: `state S of sales {${facts}\n${expected}\n}` });
const said = async (axioms: string, expected?: string) => (await evaluate(axioms, expected)).diagnostics.map(d => d.message);

describe('a violated invariant says what makes it false', () => {
    // The first message for each.
    test.each([
        // Of what is joined, only what decides.
        ['context Purchase { invariant a: paid implies total > 0 }', 'a fails for p1, where paid = true and total = 0.'],
        ['context Purchase { invariant a: total >= 0 and not paid and some items }', 'a fails for p1, where paid = true.'],
        ['context Purchase { invariant a: (some discount and discount > 5) or (no discount and not paid) }', 'a fails for p1, where discount has no value and paid = true.'],
        ['context Person { invariant a: some name iff some nicknames }', 'a fails for Ana, where name = "Ana" and nicknames is empty.'],
        // The values of variables, and for "some" and "one" why none will do.
        ['context Purchase { invariant a: all i in items | i.weight < 10 }', 'a fails for p1, where i = novel and i.weight = 20.'],
        ['context Purchase { invariant a: no q: Purchase, i in items | q != self and i in q.items }', 'a fails for p1, where q = p2, i = novel and q.items = {novel}.'],
        ['context Purchase { invariant a: some i in items | Book(i) and i.weight > 100 }', 'a fails for p1, where i.weight = 20 for i = novel and Book(i) is false for i = pen.'],
        ['context Person { invariant a: some friends implies (some f in friends | some f.nicknames and f = self) }', 'a fails for Ana, where friends = {Bo, Cy, Di and 2 more}.'],
        ['context Person { invariant a: friends subsets { q: Person | no q.friends and some q.nicknames } }', 'a fails for Ana, where only friends has Bo, Cy, Di and Ed.'],
        ['invariant a: one p: Purchase | p.total > 1000', 'a fails, where p.total = 0 for p = p1 and p.total = 150 for p = p2.'],
        ['invariant a: one p: Purchase | p.total < 1000', 'a fails, where p can be p1 or p2.'],
        ['invariant a: one p: Purchase, i in p.items | Book(i)', 'a fails, where (p, i) can be (p1, novel) or (p2, novel).'],
        // The second domain is about the variable of the first one, in a domain of its own.
        ['invariant a: one p: Purchase, q: { r: Purchase | all i: p.items | i in r.items and p != r } | q.total < 0', 'a fails, where Purchase.instances = {p1, p2}.'],
        ['invariant a: some p: Person | #p.nicknames > 7', 'a fails, where Person.instances = {Ana, Bo, Cy and 3 more}.'],
        // What else fails.
        ['invariant a: all p: Person | some p.nicknames', 'a fails, where p = Ana and p.nicknames is empty. It also fails for Bo, Cy, Di and Ed.'],
        ['invariant a: all p, q: Purchase | p.total = q.total', 'a fails, where p = p1, q = p2, p.total = 0 and q.total = 150. It also fails for 1 other choice of p and q.'],
        // Computed values, counts and what a literal or a name already says.
        ['context Purchase { invariant a: total = 2 * (discount else 0) + 3 }', 'a fails for p1, where total = 0 and 2 * (discount else 0) + 3 = 3.'],
        ['context Purchase { invariant a: (total + 1) * 2 > 9 }', 'a fails for p1, where (total + 1) * 2 = 2.'],
        ['context Purchase { invariant a: (discount else total) > 1 }', 'a fails for p1, where discount has no value and total = 0.'],
        ['context Purchase { invariant a: #items = #items[Book] }', 'a fails for p1, where items = {novel, pen} and items[Book] = {novel}.'],
        ['invariant a: #(Person.instances + Product.instances) < 2', 'a fails, where #(Person.instances + Product.instances) = 8.'],
        ['context Purchase { invariant a: not (some { i in items | i.weight > 5 }) }', 'a fails for p1, where { i: items | … } = {novel}.'],
        ['context Purchase { invariant a: seller != buyer }', 'a fails for p1, where seller = Ana and buyer = Ana.'],
        ['context Purchase { invariant a: Customer(buyer) }', 'a fails for p1, where buyer = Ana and Customer(buyer) is false.'],
        ['context Person { invariant a: isFriendOf(self, self) }', 'a fails for Ana, where isFriendOf(self, self) is false.'],
        ['context Product { invariant a: some origin implies origin = local }', 'a fails for novel, where origin = Origin.foreign.'],
        ['context Product { invariant a: some origin implies origin in {local} }', 'a fails for novel, where origin = Origin.foreign.'],
        // A "let" shows what it stands for, with the arguments in it.
        ['context Purchase { let isBig iff total > 200 invariant a: isBig or not paid }', 'a fails for p1, where total = 0 and paid = true.'],
        ['let fits(p: Product, limit: number) iff p.weight < limit invariant a: all q: Purchase, i in q.items | fits(i, q.total)',
            'a fails, where q = p1, i = novel, i.weight = 20 and q.total = 0. It also fails for 1 other choice of q and i.'],
        ['context Purchase { invariant a: let double = 2 * total | double < 9 }', 'a fails for p2, where double = 300.']
    ])('%s', async (axioms, message) => expect((await said(axioms))[0]).toBe(message));

    test('but no more than a reader takes in', async () => {
        const many = ['total < 0', 'not paid', 'some discount', 'buyer != seller', 'some i in items | i.weight < 0', 'no items'].map(f => `(${f})`).join(' or ');
        expect((await said(`context Purchase { invariant a: ${many} }`))[0]).toBe('a fails for p1, where total = 0, paid = true, discount has no value, buyer = Ana and more.');
    });

    test('and so do an expectation and a conjecture', async () => {
        expect(await said('', 'expect: p1.buyer = Bo\nexpect: all p: Purchase | p.paid\nexpect: #Purchase.instances = 2')).toEqual([
            '"p1.buyer = Bo" is false in this state, where p1.buyer = Ana.', '"all p: Purchase | p.paid" is false in this state, where p = p2 and p.paid = false.']);
        expect((await evaluate('conjecture cheap: all p: Purchase | p.total < 50')).warnings?.map(w => w.message)).toEqual([
            'cheap is false, where p = p2 and p.total = 150. This state satisfies the axioms, so the conjecture does not follow from them.']);
    });
});
