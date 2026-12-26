import { EmptyFileSystem } from 'langium';
import { beforeAll, describe, expect, test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { checkAxiomExample } from '../src/cli/rules.js';
import { createTontoServices } from '../src/tonto-module.js';

const services = createTontoServices(EmptyFileSystem);
beforeAll(() => services.shared.workspace.WorkspaceManager.initializeWorkspace([]));

type Format = 'axioms' | 'state';
/** In a state, where an attribute without a value is another mistake, those that the examples leave out are optional. */
const ontology = (format: Format) => {
    const optional = format === 'state' ? ' [0..1]' : '';
    return `ontology sales
kind Person { name: string${optional}  age: number [0..1] }
kind Product { price: number${optional} }
subkind Book specializes Product
role Customer specializes Person
relator Purchase {
    total: number
    paid: boolean
    @mediation (purchases) [*] -- [1] (const buyer) Customer
    @mediation (orders) [*] -- [1..*] (const items) Product
}`;
};
const document = (format: Format, text: string) => format === 'axioms' ? `axioms rules of sales\n${text}\n`
    : text.startsWith('state ') ? text : `state S of sales {\n    ${text.replaceAll('\n', '\n    ')}\n}`;
let n = 0;
const check = async (format: Format, text: string, model = ontology(format)) => (await checkAxiomExample(services, ++n, { ontology: model, [format]: text })).result.diagnostics;
const message = async (format: Format, text: string) => (await check(format, document(format, text)))[0]?.message;

/** What OCL, Alloy, logic and programming languages make people write, with what following the first repair again and again leads to. */
const inAxioms: [wrong: string, right: string][] = [
    ['context Purchase inv positive: self.total > 0', 'context Purchase { invariant positive: self.total > 0 }'],
    ['context Purchase\ninv positive: self.total > 0\ninv some: self.items->size() > 0', 'context Purchase {\ninvariant positive: self.total > 0\ninvariant some: #self.items > 0\n}'],
    ['context Purchase invariant positive: total > 0', 'context Purchase { invariant positive: total > 0 }'],
    ['context Purchase { inv positive: total > 0 }', 'context Purchase { invariant positive: total > 0 }'],
    ['context p: Purchase inv positive: p.total > 0', 'context Purchase { invariant positive: self.total > 0 }'],
    ['invariant a: forall p in Purchase: p.total > 0', 'invariant a: all p: Purchase | p.total > 0'],
    ['context Purchase { invariant a: total = items.price->sum() }', 'context Purchase { invariant a: total = sum x: items | x.price }'],
    ['context Purchase { total = items.price->sum() }', 'context Purchase { definition: total = sum x: items | x.price }'],
    ['context Purchase { invariant a: total = self.items->collect(i | i.price)->sum() }', 'context Purchase { invariant a: total = sum x: self.items | x.price }'],
    ['context Purchase { invariant a: total = sum(items.price) }', 'context Purchase { invariant a: total = sum x: items | x.price }'],
    ['context Purchase { invariant a: total = sum(i: items | i.price) }', 'context Purchase { invariant a: total = sum i: items | i.price }'],
    ['context Purchase { invariant a: total = sum(i.price for i in items) }', 'context Purchase { invariant a: total = sum i: items | i.price }'],
    ['context Purchase { invariant a: total = items.sum(i => i.price) }', 'context Purchase { invariant a: total = sum i: items | i.price }'],
    ['context Purchase { invariant a: total = sum items.price }', 'context Purchase { invariant a: total = sum x: items | x.price }'],
    ['context Purchase { invariant a: total >= items.price->max() }', 'context Purchase { invariant a: total >= max x: items | x.price }'],
    ['context Purchase { invariant a: total >= avg(items.price) }', 'context Purchase { invariant a: total >= (sum x: items | x.price) / #items }'],
    ['invariant a: all p: Purchase | p.total = sum(p.items.price)', 'invariant a: all p: Purchase | p.total = sum x: p.items | x.price'],
    ['invariant a: all p in Purchase | p.total > 0', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: forall p: Purchase. p.total > 0', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: forall p (Purchase(p) -> p.total > 0)', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: forall p, Purchase(p) implies p.total > 0', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: ∀p (Purchase(p) → p.total > 0)', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: all p | Purchase(p) implies p.total > 0', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: exists p (Purchase(p) and p.total > 0)', 'invariant a: some p: Purchase | p.total > 0'],
    ['invariant a: forall c, p (Customer(c) & Purchase(p) & p.buyer = c -> p.total > 0)', 'invariant a: all c: Customer, p: Purchase | p.buyer = c implies p.total > 0'],
    ['invariant a: Purchase.allInstances()->forAll(p | p.total > 0)', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: Purchase.allInstances()->exists(p | p.total > 0) and some Person.instances', 'invariant a: (some p: Purchase | p.total > 0) and some Person.instances'],
    ['context Purchase { invariant a: self.items->forAll(i | i.price > 0) }', 'context Purchase { invariant a: all i: self.items | i.price > 0 }'],
    ['context Purchase { invariant a: items->forAll(i: Product | i.price > 0) implies total > 0 }', 'context Purchase { invariant a: (all i: items | i.price > 0) implies total > 0 }'],
    ['context Purchase { invariant a: items->select(i | i.price > 0)->size() > 1 }', 'context Purchase { invariant a: #{ i: items | i.price > 0 } > 1 }'],
    ['context Purchase { invariant a: items->reject(i | i.price > 0)->isEmpty() }', 'context Purchase { invariant a: no { i: items | not (i.price > 0) } }'],
    ['context Purchase { invariant a: items->notEmpty() }', 'context Purchase { invariant a: some items }'],
    ['context Purchase { invariant a: self.items->size() > 1 and self.items->size() < 9 }', 'context Purchase { invariant a: #self.items > 1 and #self.items < 9 }'],
    ['context Person { invariant a: Customer.instances->includes(self) }', 'context Person { invariant a: self in Customer.instances }'],
    ['context Purchase { invariant a: items->collect(price)->size() > 0 }', 'context Purchase { invariant a: #items.price > 0 }'],
    ['context Purchase { invariant a: items->collect(i | i.price)->size() > 0 }', 'context Purchase { invariant a: #items.price > 0 }'],
    ['context Purchase { invariant a: buyer.oclIsKindOf(Customer) }', 'context Purchase { invariant a: Customer(buyer) }'],
    ['context Purchase { invariant a: if paid then total > 0 endif }', 'context Purchase { invariant a: paid implies total > 0 }'],
    ['context Purchase { invariant a: if paid then total > 0 else total = 0 endif }', 'context Purchase { invariant a: (paid implies total > 0) and (not (paid) implies total = 0) }'],
    ['context Purchase { invariant a: if paid then total > 0 }', 'context Purchase { invariant a: paid implies total > 0 }'],
    ['context Purchase { invariant a: items.size() > 1 }', 'context Purchase { invariant a: #items > 1 }'],
    ['context Purchase { invariant a: count(items) > 1 }', 'context Purchase { invariant a: #items > 1 }'],
    ['context Purchase { invariant a: size(items) > 1 }', 'context Purchase { invariant a: #items > 1 }'],
    ['context Purchase { invariant a: |items| > 1 }', 'context Purchase { invariant a: #items > 1 }'],
    ['context Purchase { invariant a: items.size > 1 }', 'context Purchase { invariant a: #items > 1 }'],
    ['context Purchase { invariant a: items.count > 1 }', 'context Purchase { invariant a: #items > 1 }'],
    ['context Purchase { invariant a: items.isEmpty() }', 'context Purchase { invariant a: no items }'],
    ['context Purchase { invariant a: not items.isEmpty() }', 'context Purchase { invariant a: not no items }'],
    ['context Purchase { invariant a: items.forAll(i | i.price > 0) }', 'context Purchase { invariant a: all i: items | i.price > 0 }'],
    ['context Purchase { invariant a: items.all(i => i.price > 0) }', 'context Purchase { invariant a: all i: items | i.price > 0 }'],
    ['context Purchase { invariant a: exists(items) }', 'context Purchase { invariant a: some items }'],
    ['context Person { invariant a: age != null }', 'context Person { invariant a: some age }'],
    ['context Person { invariant a: age = null }', 'context Person { invariant a: no age }'],
    ['context Person { invariant a: age is null }', 'context Person { invariant a: no age }'],
    ['context Person { invariant a: age is not null }', 'context Person { invariant a: some age }'],
    ['context Person { invariant a: age != null implies age > 0 }', 'context Person { invariant a: some age implies age > 0 }'],
    ['context Person { invariant a: defined(age) implies age > 0 }', 'context Person { invariant a: some age implies age > 0 }'],
    ['context Purchase { invariant a: buyer is Person }', 'context Purchase { invariant a: Person(buyer) }'],
    ['context Purchase { invariant a: buyer instanceOf Customer }', 'context Purchase { invariant a: Customer(buyer) }'],
    ['context Purchase { invariant a: buyer instanceof Customer }', 'context Purchase { invariant a: Customer(buyer) }'],
    ['context Purchase { invariant a: buyer isa Customer }', 'context Purchase { invariant a: Customer(buyer) }'],
    ['context Purchase { invariant a: buyer in Customer }', 'context Purchase { invariant a: Customer(buyer) }'],
    ['context Purchase { invariant a: buyer is a Customer }', 'context Purchase { invariant a: Customer(buyer) }'],
    ['context Purchase { invariant a: buyer: Customer }', 'context Purchase { invariant a: Customer(buyer) }'],
    ['invariant a: all p: Purchase | p.buyer in Person', 'invariant a: all p: Purchase | Person(p.buyer)'],
    ['define Customer(c) iff some p: Purchase | p.buyer = c', 'definition: Customer iff some p: Purchase | p.buyer = self'],
    ['define Customer iff some self.purchases', 'definition: Customer iff some self.purchases'],
    ['def Customer: some self.purchases', 'definition: Customer iff some self.purchases'],
    ['Customer(c: Person) iff some p: Purchase | p.buyer = c', 'definition: Customer iff some p: Purchase | p.buyer = self'],
    ['definition: Customer(c) iff some p: Purchase | p.buyer = c', 'definition: Customer iff some p: Purchase | p.buyer = self'],
    ['Customer(c) := some p: Purchase | p.buyer = c', 'definition: Customer iff some p: Purchase | p.buyer = self'],
    ['Customer := some self.purchases', 'definition: Customer iff some self.purchases'],
    ['Customer = { p: Person | some p.purchases }', 'definition: Customer iff some self.purchases'],
    ['Customer <=> some self.purchases', 'definition: Customer iff some self.purchases'],
    ['Customer: some self.purchases', 'definition: Customer iff some self.purchases'],
    ['forall c: Customer(c) iff some p: Purchase | p.buyer = c', 'definition: Customer iff some p: Purchase | p.buyer = self'],
    ['all c: Person | Customer(c) iff some c.purchases', 'definition: Customer iff some self.purchases'],
    ['all p: Purchase | p.total > 0', 'invariant: all p: Purchase | p.total > 0'],
    ['context Purchase { total > 0 }', 'context Purchase { invariant: total > 0 }'],
    ['context Purchase { invariant total > 0 }', 'context Purchase { invariant: total > 0 }'],
    ['invariant all p: Purchase | p.total > 0', 'invariant: all p: Purchase | p.total > 0'],
    ['invariant positive { all p: Purchase | p.total > 0 }', 'invariant positive: all p: Purchase | p.total > 0'],
    ['invariant positive = all p: Purchase | p.total > 0', 'invariant positive : all p: Purchase | p.total > 0'],
    ['invariant "total is positive": all p: Purchase | p.total > 0', 'invariant totalIsPositive: all p: Purchase | p.total > 0'],
    ['fact positive { all p: Purchase | p.total > 0 }', 'invariant positive: all p: Purchase | p.total > 0'],
    ['axiom positive: all p: Purchase | p.total > 0', 'invariant positive: all p: Purchase | p.total > 0'],
    ['constraint positive: all p: Purchase | p.total > 0', 'invariant positive: all p: Purchase | p.total > 0'],
    ['assert positive: all p: Purchase | p.total > 0', 'conjecture positive: all p: Purchase | p.total > 0'],
    ['theorem positive: all p: Purchase | p.total > 0', 'conjecture positive: all p: Purchase | p.total > 0'],
    ['invariant a: all p: Purchase, i: p.items | i.price > 0', 'invariant a: all p: Purchase, i: p.items | i.price > 0'],
    ['invariant a: all p: Purchase | all i in p.items: i.price > 0', 'invariant a: all p: Purchase | all i in p.items | i.price > 0'],
    ['invariant a: all p: Purchase { p.total > 0 }', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: all p: Purchase | p.total > 0;', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: all p: Purchase where p.paid | p.total > 0', 'invariant a: all p: Purchase | p.paid implies p.total > 0'],
    ['invariant a: all p: Purchase | p.paid xor p.total = 0', 'invariant a: all p: Purchase | not (p.paid iff p.total = 0)'],
    ['invariant a: all p: Purchase | p.paid AND p.total > 0', 'invariant a: all p: Purchase | p.paid and p.total > 0'],
    ['invariant a: all p: Purchase | len(p.items) >= 1', 'invariant a: all p: Purchase | #p.items >= 1'],
    ['invariant a: not exists p: Purchase | p.total < 0', 'invariant a: not some p: Purchase | p.total < 0'],
    ['invariant a: not (exists p: Purchase | p.total < 0)', 'invariant a: not (some p: Purchase | p.total < 0)'],
    ['invariant a: there exists p: Purchase | p.total < 0', 'invariant a: some p: Purchase | p.total < 0'],
    ['invariant a: all p1, p2: Purchase | p1 <> p2 -> p1.total != p2.total', 'invariant a: all p1, p2: Purchase | p1 != p2 implies p1.total != p2.total'],
    ['invariant a: all disj p, q: Purchase | p.total != q.total', 'invariant a: all p, q: Purchase | p != q implies p.total != q.total'],
    ['invariant a: lone p: Purchase | p.total > 5', 'invariant a: #{ p: Purchase | p.total > 5 } <= 1'],
    ['invariant a: Purchase.instances.total > 0', 'invariant a: all x: Purchase.instances.total | x > 0'],
    ['invariant a: all p: Purchase, c: Customer | buyer(p, c) implies p.total > 0', 'invariant a: all p: Purchase, c: Customer | p.buyer = c implies p.total > 0'],
    ['let big(p: Purchase) = p.total > 100', 'let big(p: Purchase) iff p.total > 100'],
    ['pred big(p: Purchase) { p.total > 100 }', 'let big(p: Purchase) iff p.total > 100'],
    ['function big(p: Purchase): boolean = p.total > 100', 'let big(p: Purchase) iff p.total > 100'],
    ['context Purchase { invariant a: items->size() = 1 xor paid }', 'context Purchase { invariant a: not (#items = 1 iff paid) }'],
    ['context Purchase { invariant a: paid xor total > 0 and some items }', 'context Purchase { invariant a: not (paid iff total > 0) and some items }'],
    ['context Purchase\ninv positive: self.total > 0\ninv named: self.items->size() > 0\n\ndefinition: Customer iff some self.purchases', 'context Purchase {\ninvariant positive: self.total > 0\ninvariant named: #self.items > 0\n}\n\ndefinition: Customer iff some self.purchases'],
    ['context Purchase\ninvariant positive: self.total > 0\ninvariant named: some items\n\ninvariant b: some Person.instances', 'context Purchase {\ninvariant positive: self.total > 0\ninvariant named: some items\n}\n\ninvariant b: some Person.instances'],
    ['context Purchase {\n    invariant a: self.items->exists(i | i.price > 0) and self.total > 0\n    invariant b: self.items->forAll(i | i.price > 0) or self.paid\n}', 'context Purchase {\n    invariant a: (some i: self.items | i.price > 0) and self.total > 0\n    invariant b: (all i: self.items | i.price > 0) or self.paid\n}'],
    ['invariant a: Purchase.allInstances()->forAll(p, q | p <> q implies p.total <> q.total)', 'invariant a: all p, q: Purchase | p != q implies p.total != q.total'],
    ['invariant a: Purchase.allInstances()->forAll(p | p.items->exists(i | i.oclIsKindOf(Book)))', 'invariant a: all p: Purchase | some i: p.items | Book(i)'],
    ['invariant a: Purchase.allInstances()->select(p | p.paid)->forAll(p | p.items->notEmpty())', 'invariant a: all p: { p: Purchase | p.paid } | some p.items'],
    ['invariant a: forall p: Purchase, forall i: p.items, i.price > 0', 'invariant a: all p: Purchase | all i: p.items | i.price > 0'],
    ['invariant a: forall x. forall y. (Purchase(x) & Product(y)) -> x.total > 0', 'invariant a: all x: Purchase, y: Product | x.total > 0'],
    ['invariant a: forall c: Customer, exists p: Purchase such that p.buyer = c', 'invariant a: all c: Customer | some p: Purchase | p.buyer = c'],
    ['invariant a: forall c: Customer (exists p: Purchase (p.buyer = c))', 'invariant a: all c: Customer | (some p: Purchase | (p.buyer = c))'],
    ['invariant a: ∀c (Customer(c) → ∃p (Purchase(p) ∧ buyer(p, c)))', 'invariant a: all c: Customer | some p: Purchase | p.buyer = c'],
    ['invariant a: ∀c ∈ Customer: ∃p ∈ Purchase: p.buyer = c', 'invariant a: all c: Customer | some p: Purchase | p.buyer = c'],
    ['invariant a: all c: Customer | exists p: Purchase | p.buyer == c && p.total > 0', 'invariant a: all c: Customer | some p: Purchase | p.buyer = c and p.total > 0'],
    ['invariant a: all p: Purchase | total(p) > 0', 'invariant a: all p: Purchase | p.total > 0'],
    ['invariant a: all c: Customer | c in Person', 'invariant a: all c: Customer | Person(c)'],
    ['invariant a: all p: Purchase | p.buyer not in Customer', 'invariant a: all p: Purchase | not Customer(p.buyer)'],
    ['invariant a: all p: Purchase | p.paid = True', 'invariant a: all p: Purchase | p.paid = true'],
    ['invariant a: all p: Purchase | if p.paid then (if p.total > 5 then some p.items) else p.total = 0', 'invariant a: all p: Purchase | (p.paid implies (p.total > 5 implies some p.items)) and (not (p.paid) implies p.total = 0)'],
    ['// ->size() in a comment\ninvariant a: all p: Purchase | p.items->size() > 0 // was count()', '// ->size() in a comment\ninvariant a: all p: Purchase | #p.items > 0 // was count()'],
    ['invariant a: all p: Purchase | p.items.size() > p.buyer.purchases.size()', 'invariant a: all p: Purchase | #p.items > #p.buyer.purchases']
];
const inState: typeof inAxioms = [
    ['Ana: Customer', 'individual Ana: Customer'],
    ['Ana : Customer { name = "Ana" }', 'individual Ana : Customer { name = "Ana" }'],
    ['Ana: Customer, Person', 'individual Ana: Customer, Person'],
    ['Ana instanceOf Customer', 'individual Ana instanceOf Customer'],
    ['Ana instanceOf Customer { name = "Ana" }', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['Ana is a Customer', 'individual Ana: Customer'],
    ['Customer Ana', 'individual Ana: Customer'],
    ['Customer Ana { name = "Ana" }', 'individual Ana: Customer { name = "Ana" }'],
    ['individual Ana is Customer { name = "Ana" }', 'individual Ana: Customer { name = "Ana" }'],
    ['individual Ana is a Customer { name = "Ana" }', 'individual Ana: Customer { name = "Ana" }'],
    ['individual Ana of Customer { name = "Ana" }', 'individual Ana: Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer { name: "Ana" }', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer { name: "Ana", age: 3 }', 'individual Ana instanceOf Customer { name = "Ana" age = 3 }'],
    ['individual Ana instanceOf Customer { name = "Ana", age = 3 }', 'individual Ana instanceOf Customer { name = "Ana" age = 3 }'],
    ['individual Ana instanceOf Customer { name = "Ana"; age = 3; }', 'individual Ana instanceOf Customer { name = "Ana" age = 3 }'],
    ['individual Ana instanceOf Customer { name = "Ana" };', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer { name "Ana" }', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer { name = Ana }', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer ( name = "Ana" )', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer [ name = "Ana" ]', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer with name = "Ana"', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer { Ana.name = "Ana" }', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['object Ana: Customer { name = "Ana" }', 'individual Ana: Customer { name = "Ana" }'],
    ['Ana = Customer { name = "Ana" }', 'individual Ana: Customer { name = "Ana" }'],
    ['Ana = new Customer()', 'individual Ana: Customer'],
    ['individual b instanceOf Book { price = 3 }\nindividual p instanceOf Purchase { total = 3 paid = true buyer = Ana items = [b] }\nindividual Ana instanceOf Customer { name = "Ana" }', 'individual b instanceOf Book { price = 3 }\nindividual p instanceOf Purchase { total = 3 paid = true buyer = Ana items = {b} }\nindividual Ana instanceOf Customer { name = "Ana" }'],
    ['individual b instanceOf Book { price = 3 }\nindividual p instanceOf Purchase { total = 3 paid = yes buyer = Ana items = b }\nindividual Ana instanceOf Customer { name = "Ana" }', 'individual b instanceOf Book { price = 3 }\nindividual p instanceOf Purchase { total = 3 paid = true buyer = Ana items = b }\nindividual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana, Bia instanceOf Customer', 'individual Ana instanceOf Customer\nindividual Bia instanceOf Customer'],
    ['individual Ana, Bia: Customer', 'individual Ana: Customer\nindividual Bia: Customer'],
    ['individual Ana: a Customer', 'individual Ana: Customer'],
    ['individual Ana: Customer with name = "Ana"', 'individual Ana: Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer { name = "Ana" age = null }', 'individual Ana instanceOf Customer { name = "Ana" }'],
    ['individual Ana instanceOf Customer { name = "Ana" }\nAna.age == 3', 'individual Ana instanceOf Customer { name = "Ana" }\nAna.age = 3'],
    ['individual Ana instanceOf Customer { name = "Ana" }\nAna.age := 3', 'individual Ana instanceOf Customer { name = "Ana" }\nAna.age = 3'],
    ['individual Ana instanceOf Customer { name = "Ana" }\nCustomer(Ana).', 'individual Ana instanceOf Customer { name = "Ana" }\nCustomer(Ana)'],
    ['individual Ana instanceOf Customer { name = "Ana" }\nexpect Customer.instances = {Ana}', 'individual Ana instanceOf Customer { name = "Ana" }\nexpect: Customer.instances = {Ana}'],
    ['individual Ana instanceOf Customer { name = "Ana" }\nexpect: Customer.instances == {Ana}', 'individual Ana instanceOf Customer { name = "Ana" }\nexpect: Customer.instances = {Ana}'],
    ['individual Ana instanceOf Customer { name = "Ana" }\nassert Customer.instances = {Ana}', 'individual Ana instanceOf Customer { name = "Ana" }\nexpect: Customer.instances = {Ana}'],
    ['state S of sales\nindividual Ana instanceOf Customer { name = "Ana" }', 'state S of sales {\nindividual Ana instanceOf Customer { name = "Ana" }\n}'],
    ['state S of sales\nAna: Customer\nb: Book', 'state S of sales {\nindividual Ana: Customer\nindividual b: Book\n}\n'],
    ['state S of sales:\n    individual Ana instanceOf Customer { name = "Ana" }', 'state S of sales {\n    individual Ana instanceOf Customer { name = "Ana" }\n}'],
    ['state S for sales {\n    individual Ana instanceOf Customer { name = "Ana" }\n}', 'state S of sales {\n    individual Ana instanceOf Customer { name = "Ana" }\n}'],
    ['Ana: Customer { name: "Ana" }\nb: Book\np: Purchase {\n    buyer: Ana,\n    items: [b],\n    total: 5,\n    paid: true\n}', 'individual Ana: Customer { name = "Ana" }\nindividual b: Book\nindividual p: Purchase {\n    buyer = Ana\n    items = {b}\n    total = 5\n    paid = true\n}'],
    ['Purchase p {\n    buyer = Ana;\n    items = {b};\n    total = 5;\n    paid = true;\n}\nCustomer Ana { name = "Ana"; }\nBook b', 'individual p: Purchase {\n    buyer = Ana\n    items = {b}\n    total = 5\n    paid = true\n}\nindividual Ana: Customer { name = "Ana" }\nindividual b: Book'],
    ['state S of sales\nAna: Customer { name: "Ana" }\nb: Book\np: Purchase { buyer: Ana, items: [b], total: 5, paid: true }\nexpect p.items->size() = 1', 'state S of sales {\nindividual Ana: Customer { name = "Ana" }\nindividual b: Book\nindividual p: Purchase { buyer = Ana items = {b} total = 5 paid = true }\nexpect: #p.items = 1\n}\n'],
    ['individual Ana instanceOf Customer { name = "Ana" }\nexpect: Customer.instances->size() = 1', 'individual Ana instanceOf Customer { name = "Ana" }\nexpect: #Customer.instances = 1']
];

describe('what belongs to another language', () => {
    test.each([['axioms', inAxioms], ['state', inState]] as const)('is said in this one by its repairs: %s', async (format, cases) => {
        const failed: string[] = [];
        for (const [wrong, right] of cases) {
            let text = document(format, wrong);
            for (let step = 0; step < 4; step++) {
                const repair = (await check(format, text)).find(d => d.repairs?.length)?.repairs![0];
                if (!repair) break;
                text = TextDocument.applyEdits(TextDocument.create('', '', 0, text), repair.edits);
            }
            const expected = document(format, right), left = await check(format, text);
            if (left.length || text !== expected) failed.push(`${wrong}\n  gives ${text}\n  and not ${expected}\n  ${left.map(d => d.message).join('\n  ')}`);
        }
        expect(failed).toEqual([]);
    }, 60_000);

    // One sentence says what to write, for the whole of it if several things are wrong.
    test.each([
        ['axioms', 'context Purchase { invariant a: items->size() > 1 }', 'Write "#items" for "items->size()".'],
        ['axioms', 'context Purchase { invariant a: self.items->isEmpty() }', 'Write "no self.items" for "self.items->isEmpty()".'],
        ['axioms', 'context Purchase inv: total > 0', 'Write "context Purchase { … }", with what holds of each instance in braces.'],
        ['axioms', 'context Person { invariant a: age != null }', 'There is no "null". Before a path, "no" says that it has no value, and "some" that it has one.'],
        ['axioms', 'context Purchase { invariant a: buyer is a Customer }', 'Write "Customer(buyer)" for "buyer is a Customer".'],
        ['axioms', 'invariant a: all p in Purchase | p.paid', 'Purchase names the type itself here. Write "p: Purchase" for each of its instances.'],
        ['axioms', 'define Customer iff some self.purchases', 'Begin a definition with "definition:", as in "definition: Customer iff …".'],
        ['axioms', 'Customer(c) := some p: Purchase | p.buyer = c', 'Write "definition: Customer iff …" to define Customer, with "self" for the instance.'],
        ['axioms', 'assert a: some Person.instances', 'Write "conjecture" for "assert".'],
        ['axioms', 'invariant a: all p: Purchase | total(p) > 0', 'total is a member of Purchase and no type. Write "p.total".'],
        ['axioms', 'invariant a: Purchase.allInstances()->forAll(p | p.items->notEmpty())', 'Write "all p: Purchase | some p.items" for "Purchase.allInstances()->forAll(p | p.items->notEmpty())".'],
        ['state', 'Ana: Customer', 'Write "individual Ana: Customer" to introduce an individual.'],
        ['state', 'individual Ana instanceOf Customer { name: "Ana" }', 'Write "name = …" for the value of name.'],
        ['state', 'expect some Customer.instances', 'Write "expect: some Ana.loans" for a formula that holds in this state, or "expect violation of …" for what it violates.'],
        ['axioms', 'context Purchase { invariant a: total = items.price->sum() }', 'Write "sum x: items | x.price" for "items.price->sum()".'],
        ['axioms', 'context Purchase { invariant a: total = sum(items.price) }', 'Write "sum x: items | x.price" for "sum(items.price)".'],
        ['axioms', 'context Purchase { invariant a: total = max(total, 3) }', 'Write "max x: {…, …} | x" for the greatest of several values.'],
        // Nothing here means the same, so the message says what there is.
        ['axioms', 'context Purchase { invariant a: total = sum i | i.price }', 'Write what each value is taken from before the bar, as in "sum i: items | i.price".'],
        ['axioms', 'context Purchase { invariant a: total = sum() }', 'Write what each value is taken from before the bar, as in "sum i: items | i.price".'],
        ['axioms', 'context Purchase { total = if paid then 1 else 0 }', 'A value has no "if". Write "(discount else 0)" for a default, or an invariant for each case, as in "paid implies total = 1".'],
        ['axioms', 'context Purchase { invariant a: paid ? total > 0 : total = 0 }', 'There is no "?" here. Write "a implies b" for a condition, or "(a else b)" for a default.'],
        ['axioms', 'let big(p) iff p.total > 100', 'A parameter has a type, as in "let big(p: Person) …".'],
        ['axioms', 'self.total > 0', 'Write "context … { invariant: … }" for a formula about "self", with the type that it stands for.'],
        ['state', 'state S {\n}', 'Write "state S of … { … }", with the name of the ontology.']
    ] as const)('and explained: %s, %s', async (format, wrong, said) => expect(await message(format, wrong)).toContain(said));

    test('and applied unasked only if nothing else can be meant', async () => {
        const isSafe = async (formula: string) => (await check('axioms', document('axioms', `context Purchase { invariant a: ${formula} }`)))[0].repairs!.map(r => r.batchSafe);
        for (const formula of ['items->size() > 1', 'count(items) > 1', 'items.isEmpty()', 'buyer.oclIsKindOf(Customer)', 'paid && total > 1', 'if paid then total > 1 endif']) expect(await isSafe(formula), formula).toEqual([true]);
        // The length of a text, equal prices, and a customer that is of no subtype.
        for (const formula of ['buyer.name.size() > 1', 'len(buyer.name) > 1', 'items->collect(price)->size() > 1', 'buyer.oclIsTypeOf(Customer)']) expect(await isSafe(formula), formula).toEqual([false]);
    });

    test('and offers nothing where nothing means the same', async () => {
        for (const text of ['invariant a: total = sum i | i.price', 'invariant a: total = sum()']) {
            expect((await check('axioms', document('axioms', `context Purchase { ${text} }`))).flatMap(d => d.repairs ?? [])).toEqual([]);
        }
    });

    test('unless the ontology declares it', async () => {
        const model = `ontology boxes
kind Box { size: number count: number isEmpty: boolean xor: number [0..1] }
relation Box (contains) [*] -- includes -- [*] (exists) Box`;
        expect(await check('axioms', `axioms rules of boxes
let sum(b: Box) = b.size + b.count
let empty(b: Box) iff b.isEmpty
invariant a: all b: Box | b.size > b.count and not b.isEmpty // b.items->size() == 1; && so on
context Box { invariant b: size > 1 and some exists implies count = 1 invariant c: some xor or isEmpty }
invariant d: all a, b: Box | includes(a, b) implies sum(a) > sum(b) and not empty(a)`, model)).toEqual([]);
        expect(await check('state', `state S of boxes {
    individual null instanceOf Box { size = 3 count = 4 isEmpty = false }
    individual size instanceOf Box { size = 3 count = 4 isEmpty = false exists = null }
    expect: size.size = 3 and size.exists = {null}
}`, model)).toEqual([]);
    });
});
