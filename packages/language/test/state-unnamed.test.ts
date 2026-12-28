import { describe, expect, test } from 'vitest';
import type { SimulationHistory } from '../src/index.js';
import { evaluateHistory, evaluateState } from './documents.js';

const shop = (customer: string, product: string, more = '') => `ontology shop
kind Person
kind Product
role Customer specializes Person
relator Purchase {
    @mediation ${customer}
    @mediation ${product}
}
${more}`;
const people = 'individual Ana instanceOf Customer\nindividual Bread instanceOf Product\n';

const said = async (ontology: string, facts: string) => (await evaluateState({ ontology, state: `state S of shop {\n${facts}\n}` })).diagnostics
    .map(d => `${d.source}:${d.line} ${d.code}: ${d.message}`);

const unnamed = shop('[1..*] -- [1] (const) Customer', '[*] -- [1] (const) Product');
const purchase = 'individual P1: Purchase { customer = Ana product = Bread }\n';

describe('an end that goes by its type', () => {
    test('has a value, tests and a multiplicity in a state', async () => {
        expect(await said(unnamed, people + purchase + 'expect: P1.customer = Ana and #Purchase.instances.product = 1\nexpect: Ana.purchase = {P1}')).toEqual([]);
        expect(await said(unnamed, people + 'individual P1: Purchase { customer = Ana }')).toEqual(['state:4 multiplicity-violated: P1.product requires [1], found {}.']);
        expect(await said(unnamed, people + 'individual P1: Purchase { customer = Ana }\nexpect violation of Purchase.product [1]')).toEqual([]);
        expect(await said(unnamed, people + purchase + 'P1 in Bread.purchase\nexpect: P1.product = Ana')).toEqual([expect.stringMatching(/^state:6 /)]);
    });

    test('answers a question about a state', async () => {
        const { answers } = await evaluateState({ ontology: unnamed, state: `state S of shop {\n${people}${purchase}}`, queries: ['P1.customer'] });
        expect(answers.map(a => a.result)).toEqual(['{Ana}']);
    });

    test('is not called so in an axiom', async () => {
        const found = await evaluateState({ ontology: unnamed, axioms: 'axioms a of shop\ninvariant: all p: Purchase | some p.customer', state: `state S of shop {\n${people}${purchase}}` });
        expect(found.diagnostics.map(d => `${d.code}: ${d.message}`)).toEqual([
            'navigation-end-unresolved: No member customer on Purchase. An axiom does not call an end by its type. Name the end at Customer in the ontology, as in "(const customer) Customer".']);
    });

    test('is written in lower case, and a state is told so', async () => {
        const { diagnostics } = await evaluateState({ ontology: unnamed, state: `state S of shop {\n${people}individual P1: Purchase { customer = Ana Product = Bread }\n}` });
        expect(diagnostics.map(d => d.message)).toEqual(['No member Product on P1. Write product.']);
        expect(diagnostics[0].repairs?.map(r => r.edits.map(e => e.newText).join())).toEqual(['product']);
    });

    test.each([
        ['another end at the type', 'relation Purchase [*] -- [0..1] Customer'],
        ['one of a type that shares a subtype', 'category Registered of relators\nrelation Registered [*] -- [0..1] Customer\nsubkind Gift specializes Purchase, Registered'],
        ['one of a subtype', 'subkind Gift specializes Purchase\nrelation Gift [*] -- [0..1] Customer'],
        ['a named end of a subtype', 'subkind Gift specializes Purchase\nrelation Gift [*] -- [0..1] (customer) Person'],
        ['an attribute of a subtype', 'subkind Gift specializes Purchase { customer: string [0..1] }']
    ])('does not if the name could also mean %s', async (_, more) => {
        expect(await said(unnamed + more, people + 'individual P1: Purchase { product = Bread customer = Ana }')).toEqual([expect.stringMatching(/customer/)]);
    });

    test('gives way to a name that the author has chosen', async () => {
        const ontology = shop('[*] -- [1] (const customer) Person', '[*] -- [1] (const) Customer');
        expect(await said(ontology, 'individual Ana: Customer\nindividual Bo: Person\nindividual P1: Purchase { customer = Bo }\nexpect: P1.customer = Bo')).toEqual([expect.stringMatching(/association-without-name/)]);
    });

    test('can be left out and replaced in a variant', async () => {
        const state = (body: string) => evaluateState({ ontology: unnamed, stateName: 'B', state: `state A of shop {\n${people}individual Bo: Customer\nindividual P2: Purchase { customer = Bo product = Bread }\n${purchase}}\nstate B like A {\n${body}\n}` });
        expect((await state('P1.customer = Bo\nwithout Ana\nexpect: Bo.purchase = {P1, P2}')).diagnostics).toEqual([]);
        expect((await state('without Bread in P1.product')).diagnostics.map(d => d.message)).toEqual(['P1.product requires [1], found {}.']);
    });
});

describe('associations that a fact cannot name', () => {
    test('are reported once each, where the ontology declares them', async () => {
        const ontology = shop('[1..*] -- [1] (const) Person', '[*] -- [1] (const) Product', 'relation Purchase [*] -- [1] Person');
        const reason = 'and no fact can relate them, since neither this association nor its ends have a name, and the type at an end does not say which one is meant.';
        // Both purchases, and Ana, lack a link of the first association.
        expect(await said(ontology, people + 'individual P1: Purchase { product = Bread }\nindividual P2: Purchase { product = Bread }')).toEqual([
            `ontology:6 association-without-name: P1 requires [1] Person, ${reason} Name the end at Person in the ontology.`,
            `ontology:9 association-without-name: P1 requires [1] Person, ${reason} Name the end at Person in the ontology.`]);
        expect(await said(ontology, 'individual Bread instanceOf Product')).toEqual([]);
    });

    test('the example given for a name is one that is free', async () => {
        const two = 'relation Purchase [*] -- [1] Person\nrelation Purchase [*] -- pays -- [1] (person) Person';
        const found = await said(shop('[*] -- [1] (const buyer) Customer', '[*] -- [1] (const product) Product', two),
            people + 'individual P1 instanceOf Purchase { buyer = Ana product = Bread person = Ana }');
        expect(found).toEqual([expect.stringMatching(/^ontology:9 association-without-name: .* Name the end at Person in the ontology\.$/)]);
    });

    test('a verb or the opposite end is enough, and the message says which', async () => {
        const ontology = shop('(purchases) [*] -- [1] (const) Customer', '[*] -- sells -- [1] (const) Product'), individual = 'individual P1 instanceOf Purchase';
        expect(await said(ontology, people + individual)).toEqual([
            'state:4 multiplicity-violated: P1 requires [1] Customer through Customer.purchases, found {}.',
            'state:4 multiplicity-violated: P1 requires [1] Product through sells, found {}.']);
        expect(await said(ontology, people + individual + '\nAna.purchases = P1\nsells(P1, Bread)')).toEqual([]);
    });

    test('so is a name in an inverse, or in an association that specializes it', async () => {
        const purchase = (more: string) => shop('[*] -- [1] (const buyer) Customer', '[*] -- [1] (const product) Product', `kind Store\n${more}`);
        const store = `${people}individual Corner instanceOf Store\nindividual P1 instanceOf Purchase { buyer = Ana product = Bread }\n`;
        const inverse = purchase('relation Store [1] -- registers -- [*] Purchase');
        expect(await said(inverse, store)).toEqual(['state:5 multiplicity-violated: P1 requires [1] Store through registers, found {}.']);
        expect(await said(inverse, store + 'registers(Corner, P1)')).toEqual([]);
    });

    test('a history gives its links by declaration', async () => {
        const ontology = 'ontology shop\nkind Product\nkind Shelf\nrelation Product [*] -- [1] Shelf';
        const at = (id: string) => ({ id: `shop::${id}`, nature: 'endurant', status: 'mutable', classes: [`shop::${id}`], values: {} });
        const history = { states: [{ individuals: { bread: { ...at('Product'), id: 'bread' }, s1: { ...at('Shelf'), id: 's1' } }, types: {}, links: [] }] } as unknown as SimulationHistory;
        const { diagnostics } = await evaluateHistory({ ontology, history, position: 0 });
        expect(diagnostics.map(d => `${d.code}: ${d.message}`)).toEqual(['multiplicity-violated: At position 0: bread requires [1] Shelf, found {}.']);
    });
});
