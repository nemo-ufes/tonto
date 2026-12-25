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

describe('associations that a fact cannot name', () => {
    test('are reported once each, where the ontology declares them', async () => {
        const ontology = shop('[1..*] -- [1] (const) Customer', '[*] -- [1] (const) Product');
        const reason = 'and no fact can relate them, since neither this association nor its ends have a name.';
        // Both purchases, and Ana, lack a link of the first association.
        expect(await said(ontology, people + 'individual P1 instanceOf Purchase\nindividual P2 instanceOf Purchase')).toEqual([
            `ontology:6 association-without-name: P1 requires [1] Customer, ${reason} Name the end at Customer in the ontology, as in "(const customer) Customer".`,
            `ontology:7 association-without-name: P1 requires [1] Product, ${reason} Name the end at Product in the ontology, as in "(const product) Product".`]);
        expect(await said(ontology, 'individual Bread instanceOf Product')).toEqual([]);
    });

    test('a type is not the name of an end', async () => {
        const ontology = shop('[1..*] -- [1] (const buyer) Customer', '[*] -- [1] (const) Product');
        expect(await said(ontology, people + 'individual P1 instanceOf Purchase { buyer = Ana Product = Bread }')).toEqual([
            'state:4 navigation-end-unresolved: No member Product on P1. An end is not called by its type. Name the end at Product in the ontology, as in "(const product) Product".']);
        expect(await said(ontology, people + 'individual P1 instanceOf Purchase { buyer = Ana seller = Bread }')).toEqual([
            'state:4 navigation-end-unresolved: No member seller on P1.']);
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
