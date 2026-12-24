import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { evaluateHistory, evaluateState, type SimulationHistory } from '../src/index.js';

const read = (file: string) => readFileSync(new URL('../../../docs/examples/fleet/' + file, import.meta.url), 'utf8');
const fleet = read('fleet.ontology');
const fleetHistory = (): SimulationHistory => JSON.parse(read('history.json'));
const style = 'fleet::RoadBike';

async function check(history: SimulationHistory, ontology = fleet, position = history.states.length - 1, queries: string[] = []) {
    return evaluateHistory({ ontology, history, position, queries });
}

async function invalid(code: string, history: SimulationHistory, ontology = fleet) {
    const result = await check(history, ontology);
    expect(result.answers).toEqual([]);
    expect(result.diagnostics[0]).toMatchObject({ code });
    return result.diagnostics[0].message;
}

describe('the changing fleet', () => {
    test('a style begins before its first bike and outlasts its last', async () => {
        const ask = ['Bicycle.subtypes', 'RoadBike.supertypes', 'BikeStyle(RoadBike)', 'RoadBike.fleetSize',
            'bike41.style', 'Borrower(Ana)', 'Ana.bikes'];
        const both = '{MountainBike, RoadBike}';
        const expected = [
            ['{MountainBike}', '{}', 'false', '{}', '{}', 'false', '{}'],
            [both, '{Bicycle}', 'true', '0', '{}', 'false', '{}'],
            [both, '{Bicycle}', 'true', '1', '{RoadBike}', 'true', '{bike17}'],
            [both, '{Bicycle}', 'true', '0', '{}', 'false', '{}']
        ];
        for (const [i, answers] of expected.entries()) {
            const result = await check(fleetHistory(), fleet, i + 1, ask);
            expect(result.diagnostics).toEqual([]);
            expect(result.answers.map(a => a.result)).toEqual(answers);
        }
    });

    test('a classifier can gain and lose a higher-order role while keeping its sortal', async () => {
        const model = fleet + '\nrole PopulatedStyle specializes BikeStyle iff some instances';
        for (const position of [2, 3, 4]) {
            const result = await check(fleetHistory(), model, position, ['RoadBike.types', 'PopulatedStyle(RoadBike)']);
            expect(result.diagnostics).toEqual([]);
            expect(result.answers.map(a => a.result)).toEqual(position === 3
                ? ['{BikeStyle, PopulatedStyle}', 'true'] : ['{BikeStyle}', 'false']);
        }
    });

    test('a style needs its signature and a higher-order ultimate sortal', async () => {
        const h = fleetHistory();
        await invalid('missing-type-signature', { states: h.states });
        h.states[2].types[style].classes = [];
        h.states[2].types[style].values = {};
        await invalid('invalid-ultimate-sortal', h);
    });

    test('a bicycle cannot use a future style', async () => {
        const h = fleetHistory();
        h.states[1].individuals.bike41 = h.states[3].individuals.bike41;
        await invalid('unavailable-classifier', h);
    });

    test('the signature and existence of a created type persist', async () => {
        const h = fleetHistory();
        delete h.states[4].types[style];
        expect(await invalid('type-disappeared', h)).toContain('position 4');
        expect((await check(h, fleet, 3)).diagnostics).toEqual([]);
        const changed = fleetHistory();
        changed.signatures![4].schema.classes[0].supertypes = ['fleet::Person'];
        await invalid('type-definition-changed', changed);
    });

    test('a later type cannot supply an earlier supertype', async () => {
        const h = fleetHistory();
        const other = 'fleet::RacingBike';
        h.states[3].types[other] = { ...h.states[3].types[style], id: other };
        h.signatures![3].schema.classes = [...h.signatures![3].schema.classes, { id: other, supertypes: ['fleet::Bicycle'] }];
        h.signatures![2].schema.classes[0].supertypes = [other];
        await invalid('unavailable-supertype', h);
    });

    test('a classifier keeps its own const values and may change computed values', async () => {
        const h = fleetHistory();
        h.states[3].types[style].values.terrain = 'trails';
        expect(await invalid('const-changed', h)).toContain('RoadBike.terrain');
        const fixedCount = fleet.replace('fleetSize: number', 'fleetSize: const number');
        expect(await invalid('const-changed', fleetHistory(), fixedCount)).toContain('MountainBike.fleetSize');
    });

    test('loss of the last loan removes a computed pair even without an explicit unlink', async () => {
        const model = fleet.replace('(bikes) Bicycle', '(addOnly bikes) Bicycle');
        const h = fleetHistory();
        // Keep the bike and person, withdraw just the loan.
        expect(await invalid('add-only-removed', h, model)).toContain('Ana.bikes');
        const replacement = fleetHistory();
        const old = replacement.states[3], now = replacement.states[4];
        now.individuals.L2 = { ...old.individuals.L1, id: 'L2' };
        now.links = old.links.filter(l => l.source === 'L1').map(l => ({ ...l, source: 'L2' }));
        const result = await check(replacement, model, 4, ['Ana.bikes', 'Ana.loans']);
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(['{bike17}', '{L2}']);
    });

    test('changing the borrower of an existing loan violates the end on the loan', async () => {
        const h = fleetHistory();
        const old = h.states[3], now = h.states[4];
        now.individuals.L1 = old.individuals.L1;
        now.links = old.links.filter(l => l.source === 'L1').map(l => l.target === 'Ana' ? { ...l, target: 'Bo' } : l);
        expect(await invalid('const-changed', h)).toContain('L1.borrower');
    });

    test('a bicycle that remains present cannot acquire a rigid subtype', async () => {
        const h = fleetHistory();
        h.states[4].individuals.bike17.classes = ['fleet::TrailBike'];
        await invalid('rigid-classification-changed', h, fleet + '\nsubkind TrailBike specializes MountainBike');
    });
});

describe('ordinary associations between intrinsically immutable individuals', () => {
    const talks = `ontology talks
        abstractum Theorem
        event Conference
        relation Theorem (theorems) [*] -- wasPresentedAt -- [*] (conferences) Conference`;
    const theorem = { id: 'T', nature: 'abstract', status: 'timeless', classes: ['talks::Theorem'], values: {} };
    const conference = (id: string) => ({ id, nature: 'event', status: 'settled', classes: ['talks::Conference'], values: {} });
    function meeting(ids: string[], presentations: string[]) {
        return {
            individuals: { T: theorem, ...Object.fromEntries(ids.map(id => [id, conference(id)])) },
            types: {},
            links: presentations.map(target => ({
                relation: 'rel:talks::Theorem->talks::Conference::wasPresentedAt', source: 'T', target, status: 'present'
            }))
        };
    }

    test('a later conference can join the history and a rigid subtype can read the fixed inverse', async () => {
        const history = { states: [meeting(['A'], ['A']), meeting(['A', 'B'], ['A', 'B'])] };
        const result = await check(history, talks + '\nsubkind WithTheorems specializes Conference iff some theorems',
            1, ['T.conferences', 'A.theorems', 'WithTheorems.instances']);
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(['{A, B}', '{T}', '{A, B}']);
    });

    test('a qualified pair cannot disappear or appear late', async () => {
        const absent = meeting(['A'], []), present = meeting(['A'], ['A']);
        for (const states of [[present, absent], [absent, present]]) {
            expect(await invalid('immutable-pair-changed', { states }, talks)).toContain('wasPresentedAt(T, A)');
        }
    });

    test('even two growing ends cannot add a link between two previously completed events', async () => {
        const ontology = `ontology talks
            event Conference
            relation Conference (addOnly earlier) [*] -- preceded -- [*] (addOnly later) Conference`;
        const first = { individuals: { A: conference('A'), B: conference('B') }, types: {}, links: [] };
        const pair = { relation: 'rel:talks::Conference->talks::Conference::preceded', source: 'A', target: 'B', status: 'present' };
        await invalid('immutable-pair-changed', { states: [first, { ...first, links: [pair] }] }, ontology);
    });

    test('a mixed endpoint is checked for the actual partners', async () => {
        const ontology = `ontology talks
            category Topic of abstract-individuals, functional-complexes
            abstractum Theorem specializes Topic
            kind Person specializes Topic
            relation Topic [*] -- relatedTo -- [*] Topic`;
        const individuals = { T: theorem, U: { ...theorem, id: 'U' },
            P: { id: 'P', nature: 'endurant', status: 'mutable', classes: ['talks::Person'], values: {} } };
        const first = { individuals, types: {}, links: [] };
        const history = (target: string) => ({ states: [first, { ...first, links: [
            { relation: 'rel:talks::Topic->talks::Topic::relatedTo', source: 'T', target, status: 'present' }
        ] }] });
        expect((await check(history('P'), ontology)).diagnostics).toEqual([]);
        await invalid('immutable-pair-changed', history('U'), ontology);
    });

    test('a common club is an external ground in either definition location', async () => {
        const history: SimulationHistory = JSON.parse(read('../classification/club.json'));
        const ontology = read('../classification/club.ontology') + '\nrelation Theorem [*] -- sharesSyllabusWith -- [*] Theorem';
        const predicate = 'sharesSyllabusWith(first, second) iff some (first.studiedBy & second.studiedBy)';
        for (const separate of [true, false]) {
            const request = { history, ontology: separate ? ontology : ontology + '\n' + predicate,
                axioms: separate ? predicate : undefined, queries: ['sharesSyllabusWith(T, U)'] };
            for (const position of [0, 1, 2]) {
                const result = await evaluateHistory({ ...request, position });
                expect(result.diagnostics).toEqual([]);
                expect(result.answers[0].result).toBe(position === 2 ? 'false' : 'true');
            }
        }
        await invalid('const-changed', history, ontology.replace('[*] Theorem', '[*] (const) Theorem') + '\n' + predicate);
    });
});

function catalog(...editions: string[][]): SimulationHistory {
    return { states: editions.map(titles => ({
        individuals: { book: { id: 'book', status: 'mutable', nature: 'endurant', classes: ['books::Book'], values: { titles } } },
        types: {}, links: []
    })) };
}

describe('ordered attributes', () => {
    const ordered = 'ontology books\nkind Book { titles: ordered const string [*] }';
    test('const preserves order, while an unordered end preserves membership', async () => {
        const swaps = catalog(['One', 'Two'], ['Two', 'One']);
        await invalid('const-changed', swaps, ordered);
        expect((await check(swaps, ordered.replace('ordered ', ''))).diagnostics).toEqual([]);
    });

    test('addOnly permits insertion and reordering, but every earlier value must remain', async () => {
        const model = ordered.replace('const', 'addOnly');
        const history = catalog(['One', 'Two'], ['Three', 'Two', 'One', 'One'], ['Three', 'One']);
        const result = await check(history, model, 1, ['#book.titles']);
        expect(result.diagnostics).toEqual([]);
        expect(result.answers[0].result).toBe('3');
        expect(await invalid('add-only-removed', history, model)).toContain('Two');
    });

    test('an equation cannot determine a sequence even for an empty population', async () => {
        const result = await evaluateState({ ontology: ordered.replace('[*]', '[*] = {"One"}'), state: 'state Empty of books {}' });
        expect(result.diagnostics[0].code).toBe('ordered-attribute-definition');
    });
});

test('a theorem must be present from the first instant', async () => {
    const model = 'ontology math\nabstractum Theorem';
    const T = { id: 'T', status: 'timeless', nature: 'abstract', classes: ['math::Theorem'], values: {} };
    const present = { individuals: { T }, types: {}, links: [] };
    const result = await check({ states: [present, present] }, model, 0, ['Theorem(T)']);
    expect(result.diagnostics).toEqual([]);
    expect(result.answers[0].result).toBe('true');
    await invalid('missing-timeless-individual', { states: [{ ...present, individuals: {} }, present] }, model);
});
