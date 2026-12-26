import { describe, expect, test } from 'vitest';
import type { StateRequest } from '../src/index.js';
import { evaluateHistory, evaluateState, example, read } from './documents.js';

const code = async (request: StateRequest) => (await evaluateState(request)).diagnostics[0]?.code;

function without(model: string, ...definitions: RegExp[]): string {
    return definitions.reduce((text, definition) => {
        expect(text).toMatch(definition);
        return text.replace(definition, '');
    }, model);
}

describe('defining an association through an end (relational-extension §2.6.1)', () => {
    const fleet = example('fleet/fleet');
    const ontology = without(fleet, /@material (?=relation)/, /derivedFrom Loan/);
    const state = read('fleet/S1.state');
    const queries = ['Ana.bikes', 'Bo.bikes', 'bike17.borrower', 'borrows(Ana, bike17)', 'borrows(Bo, bike17)'];
    const expected = ['{bike17}', '{}', '{Ana}', 'true', 'false'];

    test.each(['definition: borrows(p, b) iff b in p.loans.bike', 'context Person { definition: bikes = loans.bike }', 'context Person { definition: bikes = self.loans.bike }',
        // The end at the other side defines the same pairs.
        'context Bicycle { definition: borrower = loan.borrower }'])('%s', async axioms => {
        const { answers, diagnostics } = await evaluateState({ ontology, state, axioms, queries });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(expected);
    });

    test('one association has one definition', async () => {
        const bikes = 'context Person { definition: bikes = loans.bike }';
        for (const other of [bikes, 'context Bicycle { definition: borrower = loan.borrower }', 'definition: borrows(p, b) iff b in p.loans.bike']) {
            expect(await code({ ontology, state, axioms: bikes + '\n' + other })).toBe('definition-duplicate');
        }
    });

    test('a definition replaces what the ground would supply', async () => {
        for (const axioms of ['context Person { definition: bikes = loans.bike }', 'definition: borrows(p, b) iff b in p.loans.bike']) {
            const { answers, diagnostics } = await evaluateState({ ontology: fleet, state, axioms, queries });
            expect(diagnostics).toEqual([]);
            expect(answers.map(a => a.result)).toEqual(expected);
        }
    });

    test('the class that owns the end defines it', async () => {
        for (const [owner, other] of [['Bicycle', 'Person'], ['Borrower', 'Person']]) {
            const { diagnostics: [error] } = await evaluateState({ ontology, state, axioms: `context ${owner} { definition: bikes = loans.bike }` });
            expect(error.code).toBe('definition-target-unresolved');
            expect(error.message).toContain(`"context ${other}"`);
        }
        expect(await code({ ontology, state, axioms: 'context Person { definition: missing = loans.bike }' })).toBe('definition-target-unresolved');
    });

    test('the value has the type at the end, even without a population', async () => {
        const empty = 'state Empty of fleet {}';
        const model = ontology.replace('-- [*] (bikes) Bicycle', '-- [*] (bikes) MountainBike');
        for (const s of [state, empty]) {
            expect(await code({ ontology: model, state: s, axioms: 'context Person { definition: bikes = loans.bike }' })).toBe('expression-type-mismatch');
            expect(await code({ ontology: model, state: s, axioms: 'context Person { definition: bikes = loans.bike & MountainBike.instances }' })).toBeUndefined();
            expect(await code({ ontology, state: s, axioms: 'context Person { definition: bikes = "none" }' })).toBe('expression-type-mismatch');
        }
        expect(await code({ ontology, state, axioms: 'context Person { definition: bikes = bikes }' })).toBe('definition-cycle');
    });

    test('the runners of a relay, over a history', async () => {
        const model = example('relay/relay');
        const axioms = 'context Relay { definition: runners = legs.runner }';
        const history = JSON.parse(read('relay/history.json'));
        const ask = ['Relay.instances.runners', 'RelayRunner.instances'];
        for (let position = 0; position < history.states.length; position++) {
            const predicate = await evaluateHistory({ ontology: model, history, position, queries: ask });
            const equation = await evaluateHistory({ ontology: without(model, /definition: ranIn\(p, r\) iff.*/), axioms, history, position, queries: ask });
            expect(predicate.diagnostics).toEqual([]);
            expect(equation).toEqual(predicate);
        }
    });

    test('computed mediations whose endpoint is a defined role', async () => {
        const sale = read('exchange/Sale.state');
        const ask = ['goods.pairPartners', 'sale.agreementPartners', 'sale.partners', 'Ana.mediatedBy', 'AgreementPartner.instances'];
        const model = example('exchange/exchange').replace('some (positionsHeld + positionsOwedTo)', 'some mediatedBy');
        const equations = without(model, /definition: mediatesInPair\(pair, partner\) iff[^)]*\)/, /definition: mediatesInAgreement\(agreement, partner\) iff\n.*/);
        const axioms = `context EconomicPositionPair {
    definition: pairPartners = commitment.bearer + commitment.counterparty + claim.bearer + claim.counterparty
}
context EconomicAgreement { definition: agreementPartners = pairs.pairPartners }`;
        const predicate = await evaluateState({ ontology: model, state: sale, queries: ask });
        expect(predicate.diagnostics).toEqual([]);
        const equation = await evaluateState({ ontology: equations, state: sale, axioms, queries: ask });
        expect({ ...equation, hints: equation.hints?.map(h => h.message) }).toEqual({ ...predicate, hints: predicate.hints?.map(h => h.message) });
        const cyclic = axioms.replace('pairs.pairPartners', 'pairs.partners');
        expect(await code({ ontology: equations, state: sale, axioms: cyclic })).toBe('definition-cycle');
    });
});
