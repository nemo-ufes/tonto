import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { evaluateHistory, evaluateState, type SimulationHistory } from '../src/index.js';

const read = (name: string) => readFileSync(new URL('../../../docs/examples/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const ontology = read('relay/relay.ontology');
const state = read('relay/Heat.state');
const history: SimulationHistory = JSON.parse(read('relay/history.json'));
const queries = ['Relay(r)', 'FourRunnerRelay(r)', 'r.runnerCount', 'ranIn(Ana, r)', 'Ana.relaysRun',
    'r.runners', 'RelayRunner(Ana)', 'Person(Ana)'];

async function at(position: number, selected = queries, input = history, model = ontology) {
    const result = await evaluateHistory({ ontology: model, history: input, position, queries: selected });
    expect(result.diagnostics).toEqual([]);
    return result.answers.map(a => a.result);
}

describe('a four-leg relay', () => {
    test('a standalone event is complete and a runner can run twice', async () => {
        const result = await evaluateState({ ontology, state, queries });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(['true', 'false', '3', 'true', '{r}', '{Ana, Bo, Cy}', 'true', 'true']);
        const claim = state.replace('instanceOf Relay', 'instanceOf FourRunnerRelay');
        const invalid = await evaluateState({ ontology, state: claim });
        expect(invalid.diagnostics[0].code).toBe('membership-contradicts-definition');
    });

    test('a rigid subkind cannot depend on the current population', async () => {
        const model = ontology.replace('iff #runners', 'iff #Person.instances');
        const result = await evaluateState({ ontology: model, state });
        expect(result.diagnostics[0].code).toBe('rigid-definition-reads-mutable');
    });

    test('the first leg settles while its whole stays outside all extensions', async () => {
        expect(await at(2, [...queries, 'Leg.instances', 'l1.runner', 'r.legs', 'r.types', 'r', 'ran(Ana, l1)']))
            .toEqual(['false', 'false', '{}', 'false', '{}', '{}', 'false', 'true', '{l1}', '{Ana}', '{}', '{}', '{r}', 'true']);
        expect(await at(5, ['#Leg.instances', 'Relay.instances', 'r.runnerCount'])).toEqual(['4', '{}', '{}']);
    });

    test('at completion and after death, both directions keep their evidence', async () => {
        const settled = ['true', 'true', '4', 'true', '{r}', '{Ana, Bo, Cy, Di}'];
        expect(await at(6)).toEqual([...settled, 'true', 'true']);
        expect(await at(7, [...queries, 'Ana.types', 'Person.instances', 'RelayRunner.instances', 'Ana.legsRun']))
            .toEqual([...settled, 'false', 'false', '{}', '{Bo, Cy, Di}', '{Bo, Cy, Di}', '{l1}']);
        expect(await at(2, ['Relay.instances', 'ranIn(Ana, r)'])).toEqual(['{}', 'false']);
    });

    test('a runner who died after her leg qualifies at completion from earlier evidence', async () => {
        const states = history.states.map((frame, i) => {
            const individuals = { ...frame.individuals };
            if (i > 2) delete individuals.Ana;
            return { ...frame, individuals };
        });
        expect(await at(6, ['Person(Ana)', 'ranIn(Ana, r)', 'r.runnerCount', 'FourRunnerRelay(r)'], { states }))
            .toEqual(['false', 'true', '4', 'true']);
    });

    test('a running relay cannot excuse an unattributed leg', async () => {
        const states = history.states.map(s => ({ ...s, links: s.links.filter(l => l.target !== 'l1' || l.source !== 'r') }));
        const result = await evaluateHistory({ ontology, history: { states }, position: 6, queries });
        expect(result.answers).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: 'multiplicity-violated', message: expect.stringContaining('position 2: l1.') });
    });

    test('three settled legs violate the bound and invariant only at completion', async () => {
        const states = history.states.map(frame => {
            const individuals = { ...frame.individuals };
            delete individuals.l4;
            return { ...frame, individuals, links: frame.links.filter(l => l.target !== 'l4') };
        });
        expect(await at(5, ['#Leg.instances'], { states })).toEqual(['3']);
        const result = await evaluateHistory({ ontology, history: { states }, position: 7 });
        expect(result.diagnostics.map(d => d.code)).toEqual(['multiplicity-violated', 'invariant-violated']);
        expect(result.diagnostics.every(d => d.message.includes('position 6'))).toBe(true);
    });

    test('an asserted participant needs independent qualification at the time of the leg', async () => {
        const states = history.states.map(frame => ({
            ...frame, links: frame.links.map(link => link.source === 'Ana' ? { ...link, source: 'unknown' } : link)
        }));
        const result = await evaluateHistory({ ontology, history: { states }, position: 2 });
        expect(result.diagnostics[0].code).toBe('missing-endpoint-evidence');
    });

    test('a participant cannot qualify by appearing later', async () => {
        const states = history.states.map((frame, i) => {
            const individuals = { ...frame.individuals };
            if (i < 3) delete individuals.Ana;
            return { ...frame, individuals };
        });
        const result = await evaluateHistory({ ontology, history: { states }, position: 7 });
        expect(result.diagnostics[0]).toMatchObject({ code: 'missing-endpoint-evidence', message: expect.stringContaining('position 2') });
    });

    test('an occurring link and a backfilled attribute are evidence only', async () => {
        const states = history.states.map((frame, i) => i !== 2 ? frame : {
            ...frame, individuals: { ...frame.individuals, r: { ...frame.individuals.r, values: { runnerCount: 4 } } },
            links: [...frame.links, { relation: 'rel:race::Person->race::Relay:participation:ranIn',
                source: 'Ana', target: 'r', status: 'occurring' }]
        });
        expect(await at(2, ['r.runnerCount', 'ranIn(Ana, r)'], { states })).toEqual(['{}', 'false']);
    });

    test('a completed event cannot change a constant attribute', async () => {
        const model = ontology.replace(' = #runners\n', '\n');
        const states = history.states.map((frame, i) => i < 6 ? frame : {
            ...frame, individuals: { ...frame.individuals, r: { ...frame.individuals.r, values: { runnerCount: i - 2 } } }
        });
        const result = await evaluateHistory({ ontology: model, history: { states }, position: 7 });
        expect(result.diagnostics[0].code).toBe('const-changed');
    });
});

test('the birth counts Mary after death, while her historical role requires her presence', async () => {
    const model = `ontology births
kind Person
individual Mary instanceOf Person
event Birth
subkind BirthInBrazil specializes Birth
@creation relation Person (const child) [1] -- wasBornIn -- [1] (const birth) Birth
historicalRole BornInBrazil specializes Person derivedFrom BirthInBrazil`;
    const Mary = { id: 'Mary', status: 'mutable', nature: 'endurant', classes: ['births::Person'], values: {} };
    const B = { id: 'B', status: 'settled', nature: 'event', classes: ['births::BirthInBrazil'], values: {} };
    const links = [{ relation: 'rel:births::Person->births::Birth:creation:wasBornIn', source: 'Mary', target: 'B', status: 'settled' }];
    const input = { states: [
        { individuals: {}, types: {}, links: [] },
        { individuals: { Mary, B }, types: {}, links },
        { individuals: { B }, types: {}, links: [] }
    ] };
    const ask = ['Person(Mary)', 'BornInBrazil(Mary)', 'wasBornIn(Mary, B)', 'B.child', 'Mary.birth'];
    expect(await at(0, ask, input, model)).toEqual(['false', 'false', 'false', '{}', '{}']);
    expect(await at(1, ask, input, model)).toEqual(['true', 'true', 'true', '{Mary}', '{B}']);
    expect(await at(2, ask, input, model)).toEqual(['false', 'false', 'true', '{Mary}', '{B}']);
});

test('the fleet has the same answers through both inputs with a fixed classifier vocabulary', async () => {
    const model = read('fleet/fleet.ontology') + '\nsubkind RoadBike (instanceOf BikeStyle) specializes Bicycle\nRoadBike.terrain = "roads"';
    const s1 = read('fleet/S1.state').replace(/    subkind RoadBike.*\n    RoadBike.terrain.*\n/, '');
    const ask = ['Person.instances', 'Borrower.instances', 'Ana.bikes', 'Bo.bikes', 'BikeStyle.instances',
        'bike17.style', 'MountainBike.fleetSize', '{MountainBike, RoadBike}.instances'];
    const standalone = await evaluateState({ ontology: model, state: s1, queries: ask });
    expect(standalone.diagnostics).toEqual([]);
    const entry = (id: string, type: string) => ({ id, nature: 'endurant', status: 'mutable', classes: ['fleet::' + type], values: {} });
    const individuals = { Ana: entry('Ana', 'Person'), Bo: entry('Bo', 'Person'),
        bike17: entry('bike17', 'MountainBike'), bike41: entry('bike41', 'RoadBike'), L1: entry('L1', 'Loan') };
    const links = ['Person', 'Bicycle'].map((type, i) => ({
        relation: 'rel:fleet::Loan->fleet::' + type + ':mediation:', source: 'L1', target: i ? 'bike17' : 'Ana', status: 'present'
    }));
    const input = { states: [{ individuals, types: {}, links }] };
    expect(await at(0, ask, input, model)).toEqual(standalone.answers.map(a => a.result));
});
