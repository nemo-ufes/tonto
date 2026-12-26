import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SimulationHistory } from '../src/index.js';
import { evaluateHistory, evaluateState } from './documents.js';

const review = readFileSync(new URL('../../../docs/structural-entailments.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const blocks = [...review.matchAll(/```tonto\n([\s\S]*?)```/g)].map(m => m[1]);
const catalog = blocks.find(b => b.startsWith('ontology catalog'))!;
const race = blocks.find(b => b.startsWith('state Race of catalog'))!;
const withFact = (fact: string) => race.replace('}', fact + ' }');

async function answers(ontology: string, state: string, ...queries: string[]) {
    const result = await evaluateState({ ontology, state, queries });
    expect(result.diagnostics).toEqual([]);
    return result.answers.map(a => a.result);
}

async function invalid(ontology: string, state: string, code: string) {
    const result = await evaluateState({ ontology, state, queries: ['UnassistedBike.instances'] });
    expect(result.diagnostics).toMatchObject([{ code }]);
    expect(result.answers).toEqual([]);
    return result.diagnostics[0].message;
}

describe('elimination across generalization sets', () => {
    test('only completeness of drive and disjointness of raceRules are needed', async () => {
        for (const model of [catalog, catalog.replace('disjoint complete', 'complete')]) {
            for (const state of [race, withFact('UnassistedBike(bike17)')]) {
                expect(await answers(model, state, 'UnassistedBike(bike17)', 'ElectricBike.instances')).toEqual(['true', '{}']);
            }
        }
        expect(await answers(catalog.replace('complete ', ''), race, 'UnassistedBike.instances')).toEqual(['{}']);
        await invalid(catalog.split('disjoint genset raceRules')[0], race, 'coverage-violated');
        await invalid(catalog, withFact('ElectricBike(bike17)'), 'disjointness-violated');
    });

    test('a partial exclusion leaves the choice between the surviving alternatives', async () => {
        const model = catalog.replace('disjoint complete', 'subkind HybridBike specializes Bicycle\ndisjoint complete')
            .replace('ElectricBike, UnassistedBike', 'ElectricBike, UnassistedBike, HybridBike');
        const message = await invalid(model, race, 'coverage-violated');
        expect(message).toContain('UnassistedBike or HybridBike');
        expect(message).not.toContain('ElectricBike or');
    });

    test('a contradiction names both exclusions', async () => {
        const model = catalog + `subkind BatteryPoweredBike specializes Bicycle
            disjoint genset power where BatteryPoweredBike, UnassistedBike specializes Bicycle`;
        const message = await invalid(model, withFact('BatteryPoweredBike(bike17)'), 'coverage-violated');
        expect(message).toMatch(/drive.*bike17.*ElectricBike.*ClassACompetitionBike.*UnassistedBike.*BatteryPoweredBike/);
    });

    test('an inferred type can force another classification and resolve its members', async () => {
        const model = catalog.replace('disjoint complete genset drive', `subkind JuniorBike specializes Bicycle { size: number }
            subkind SeniorBike specializes Bicycle
            disjoint complete genset sizeClass where JuniorBike, SeniorBike specializes Bicycle
            disjoint genset seniorDrive where SeniorBike, UnassistedBike specializes Bicycle
            disjoint complete genset drive`);
        expect(await answers(model, withFact('bike17.size = 24'), 'JuniorBike.instances', 'bike17.size')).toEqual(['{bike17}', '24']);
    });

    test('a forced defined specific must pass its own predicate', async () => {
        const model = catalog.replace('kind Bicycle\n', 'kind Bicycle { eligible: boolean }\n')
            .replace('subkind UnassistedBike specializes Bicycle', 'role UnassistedBike specializes Bicycle\ndefinition: UnassistedBike iff eligible = true');
        expect(await answers(model, withFact('bike17.eligible = true'), 'UnassistedBike.instances')).toEqual(['{bike17}']);
        await invalid(model, withFact('bike17.eligible = false'), 'membership-contradicts-definition');
    });

    test('a higher-order set classifies a type even without instances of that type', async () => {
        const model = catalog.replace('kind Bicycle\n', 'type Bicycle\n') + 'kind Model (instanceOf ClassACompetitionBike)';
        expect(await answers(model, 'state Empty of catalog {}', 'UnassistedBike.instances', 'Model.instances')).toEqual(['{Model}', '{}']);
    });

    test('history uses only the current evidence at each position', async () => {
        const history: SimulationHistory = { states: [
            { individuals: { bike17: { id: 'bike17', status: 'mutable', nature: 'endurant',
                classes: ['catalog::ClassACompetitionBike'], values: {} } }, types: {}, links: [] },
            { individuals: {}, types: {}, links: [] }
        ] };
        for (const position of [0, 1]) {
            const result = await evaluateHistory({ ontology: catalog, history, position, queries: ['UnassistedBike.instances'] });
            expect(result.diagnostics).toEqual([]);
            expect(result.answers[0].result).toBe(position === 0 ? '{bike17}' : '{}');
        }
    });
});
