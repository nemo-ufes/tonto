import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { evaluateHistory, evaluateState, type StateRequest } from '../src/index.js';

const read = (path: string) => readFileSync(new URL('../../../docs/examples/' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const code = async (request: StateRequest) => (await evaluateState(request)).diagnostics[0]?.code;

function without(model: string, ...definitions: RegExp[]): string {
    return definitions.reduce((text, definition) => {
        expect(text).toMatch(definition);
        return text.replace(definition, '');
    }, model);
}

describe('defining an association through an end (relational-extension §2.6.1)', () => {
    const fleet = read('fleet/fleet.ontology');
    const ontology = without(fleet, /@material (?=relation)/, /derivedFrom Loan/);
    const state = read('fleet/S1.state');
    const queries = ['Ana.bikes', 'Bo.bikes', 'bike17.borrower', 'borrows(Ana, bike17)', 'borrows(Bo, bike17)'];
    const expected = ['{bike17}', '{}', '{Ana}', 'true', 'false'];

    test.each(['borrows(p, b) iff b in p.loans.bike', 'context Person { bikes = loans.bike }', 'context Person { bikes = self.loans.bike }',
        // The end at the other side defines the same pairs.
        'context Bicycle { borrower = loan.borrower }'])('%s', async axioms => {
        const { answers, diagnostics } = await evaluateState({ ontology, state, axioms, queries });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(expected);
    });

    test('an equation in the body of the class', async () => {
        const model = ontology.replace('kind Person', 'kind Person { bikes = loans.bike }');
        const { answers, diagnostics } = await evaluateState({ ontology: model, state, queries });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(expected);
    });

    test('one association has one definition', async () => {
        const bikes = 'context Person { bikes = loans.bike }';
        for (const other of [bikes, 'context Bicycle { borrower = loan.borrower }', 'borrows(p, b) iff b in p.loans.bike']) {
            expect(await code({ ontology, state, axioms: bikes + '\n' + other })).toBe('definition-duplicate');
        }
    });

    test('a definition replaces what the ground would supply', async () => {
        for (const axioms of ['context Person { bikes = loans.bike }', 'borrows(p, b) iff b in p.loans.bike']) {
            const { answers, diagnostics } = await evaluateState({ ontology: fleet, state, axioms, queries });
            expect(diagnostics).toEqual([]);
            expect(answers.map(a => a.result)).toEqual(expected);
        }
    });

    test('the class that owns the end defines it', async () => {
        for (const [owner, other] of [['Bicycle', 'Person'], ['Borrower', 'Person']]) {
            const { diagnostics: [error] } = await evaluateState({ ontology, state, axioms: `context ${owner} { bikes = loans.bike }` });
            expect(error.code).toBe('definition-target-unresolved');
            expect(error.message).toContain(`"context ${other}"`);
        }
        expect(await code({ ontology, state, axioms: 'context Person { missing = loans.bike }' })).toBe('definition-target-unresolved');
    });

    test('the value has the type at the end, even without a population', async () => {
        const empty = 'state Empty of fleet {}';
        const model = ontology.replace('-- [*] (bikes) Bicycle', '-- [*] (bikes) MountainBike');
        for (const s of [state, empty]) {
            expect(await code({ ontology: model, state: s, axioms: 'context Person { bikes = loans.bike }' })).toBe('expression-type-mismatch');
            expect(await code({ ontology: model, state: s, axioms: 'context Person { bikes = loans.bike & MountainBike.instances }' })).toBeUndefined();
            expect(await code({ ontology, state: s, axioms: 'context Person { bikes = "none" }' })).toBe('expression-type-mismatch');
        }
        expect(await code({ ontology, state, axioms: 'context Person { bikes = bikes }' })).toBe('definition-cycle');
    });

    test('the runners of a relay, over a history', async () => {
        const model = read('relay/relay.ontology');
        const axioms = 'context Relay { runners = legs.runner }';
        const history = JSON.parse(read('relay/history.json'));
        const ask = ['Relay.instances.runners', 'RelayRunner.instances'];
        for (let position = 0; position < history.states.length; position++) {
            const predicate = await evaluateHistory({ ontology: model, history, position, queries: ask });
            const equation = await evaluateHistory({ ontology: without(model, /ranIn\(p, r\) iff.*/), axioms, history, position, queries: ask });
            expect(predicate.diagnostics).toEqual([]);
            expect(equation).toEqual(predicate);
        }
    });

    test('computed mediations whose endpoint is a defined role', async () => {
        const sale = read('exchange/Sale.state');
        const ask = ['goods.pairPartners', 'sale.agreementPartners', 'sale.partners', 'Ana.mediatedBy', 'AgreementPartner.instances'];
        const model = read('exchange/exchange.ontology').replace('some (positionsHeld + positionsOwedTo)', 'some mediatedBy');
        const equations = without(model, /mediatesInPair\(pair, partner\) iff[^)]*\)/, /mediatesInAgreement\(agreement, partner\) iff\n.*/);
        const axioms = `context EconomicPositionPair {
    pairPartners = commitment.bearer + commitment.counterparty + claim.bearer + claim.counterparty
}
context EconomicAgreement { agreementPartners = pairs.pairPartners }`;
        const predicate = await evaluateState({ ontology: model, state: sale, queries: ask });
        expect(predicate.diagnostics).toEqual([]);
        const equation = await evaluateState({ ontology: equations, state: sale, axioms, queries: ask });
        expect({ ...equation, hints: equation.hints?.map(h => h.message) }).toEqual({ ...predicate, hints: predicate.hints?.map(h => h.message) });
        const cyclic = axioms.replace('pairs.pairPartners', 'pairs.partners');
        expect(await code({ ontology: equations, state: sale, axioms: cyclic })).toBe('definition-cycle');
    });
});
