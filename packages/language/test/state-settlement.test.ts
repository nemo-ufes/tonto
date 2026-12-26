import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SimulationHistory } from '../src/index.js';
import { evaluateHistory, evaluateState, example } from './documents.js';

const read = (name: string) => readFileSync(new URL('../../../docs/examples/settlement/' + name, import.meta.url), 'utf8');
const history = (name: string): SimulationHistory => JSON.parse(read(name + '.json'));
const family = read('family.tonto'), glass = read('glass.tonto'), exams = example('settlement/examinations');

async function answers(ontology: string, input: SimulationHistory, position: number, queries: string[]) {
    const result = await evaluateHistory({ ontology, history: input, position, queries });
    expect(result.diagnostics).toEqual([]);
    return result.answers.map(a => a.result);
}

async function rejected(ontology: string, input: SimulationHistory, code: string) {
    const result = await evaluateHistory({ ontology, history: input, position: input.states.length - 1 });
    expect(result.answers).toEqual([]);
    expect(result.diagnostics[0]).toMatchObject({ code });
    return result.diagnostics[0].message;
}

describe('historical dependence', () => {
    const ask = ['hasFather(Ana, Paul)', 'Ana.father', 'Paul.children', 'Person.instances'];

    test('the two lifetimes need never overlap, and the link survives both', async () => {
        const h = history('family');
        expect(await answers(family, h, 2, ask)).toEqual(['false', '{}', '{}', '{}']);
        expect(await answers(family, h, 3, ask)).toEqual(['true', '{Paul}', '{Ana}', '{Ana}']);
        h.states[4].links = [];
        expect(await answers(family, h, 4, ask)).toEqual(['true', '{Paul}', '{Ana}', '{}']);
    });

    test('a second dependent can accrue to the same departed parent', async () => {
        const h = history('family');
        h.states[4].individuals.Bo = { ...h.states[3].individuals.Ana, id: 'Bo' };
        h.states[4].links = [{ ...h.states[3].links[0], source: 'Bo' }];
        expect(await answers(family, h, 4, ['Paul.children', 'Bo.father'])).toEqual(['{Ana, Bo}', '{Paul}']);
    });

    test('a known name or simultaneous first appearance supplies no earlier qualification', async () => {
        const h = history('family');
        h.states[3].individuals.Paul = h.states[1].individuals.Paul;
        delete h.states[1].individuals.Paul;
        await rejected(family, h, 'missing-endpoint-evidence');
    });

    test('even an empty set at origin cannot be extended later', async () => {
        const h = history('family');
        h.states[3].links = [];
        h.states[4].individuals.Ana = h.states[3].individuals.Ana;
        expect(await rejected(family, h, 'late-settled-link')).toContain('position 4');
    });

    test('a computed dependence outlives both persons too (relational-extension §8.7)', async () => {
        const model = family + `
@historicalDependence relation Person (addOnly descendants) [*] -- dependsOn -- [*] (const predecessors) Person
definition: dependsOn(x, y) iff hasFather(x, y)`;
        const ask = ['Ana.predecessors', 'Paul.descendants', 'Person.instances'];
        expect(await answers(model, history('family'), 2, ask)).toEqual(['{}', '{}', '{}']);
        expect(await answers(model, history('family'), 3, ask)).toEqual(['{Paul}', '{Ana}', '{Ana}']);
        expect(await answers(model, history('family'), 4, ask)).toEqual(['{Paul}', '{Ana}', '{}']);
    });

    test('an event dependent acquires its link at completion', async () => {
        const model = `ontology family
kind Person
event Memorial
@historicalDependence relation Memorial (addOnly memorials) [*] -- honors -- [1] (const honoree) Person`;
        const h = history('family');
        const m = { id: 'm', status: 'occurring', nature: 'event', classes: ['family::Memorial'], values: {} };
        const link = { relation: 'rel:family::Memorial->family::Person:historicalDependence:honors',
            source: 'm', target: 'Paul', status: 'settled' };
        const input = { states: [...h.states.slice(0, 3),
            { individuals: { m }, types: {}, links: [] },
            { individuals: { m: { ...m, status: 'settled' } }, types: {}, links: [link] }] };
        const query = ['m.honoree', 'Paul.memorials'];
        expect(await answers(model, input, 3, query)).toEqual(['{}', '{}']);
        expect(await answers(model, input, 4, query)).toEqual(['{Paul}', '{m}']);
    });
});

describe('change and manifestation', () => {
    const ask = ['shatteredIn(g, s)', 'manifestedIn(f, s)', 's.object', 's.disposition', 'g.changes', 'f.manifestations'];

    test('the glass and its fragility cease in the transition that settles the shattering', async () => {
        const h = history('glass');
        expect(await answers(glass, h, 2, ask)).toEqual(['false', 'false', '{}', '{}', '{}', '{}']);
        h.states[4].links = [];
        for (const i of [3, 4]) {
            expect(await answers(glass, h, i, [...ask, 'Glass.instances', 'Fragility.instances', 'g.fragility']))
                .toEqual(['true', 'true', '{g}', '{f}', '{s}', '{s}', '{}', '{}', '{}']);
        }
    });

    test('qualification that ended before the event began does not suffice', async () => {
        const h = history('glass');
        const gap = { individuals: {}, types: {}, links: [] };
        const states = [...h.states.slice(0, 2), gap, ...h.states.slice(3)];
        await rejected(glass, { states }, 'missing-endpoint-evidence');
    });

    test.each(['participation', 'change'])('a computed %s retains its participants after their loss', async stereotype => {
        const model = glass + `
@${stereotype} relation Glass (const affected) [1] -- affectedIn -- [*] (addOnly incidents) Shattering
definition: affectedIn(x, s) iff shatteredIn(x, s)`;
        expect(await answers(model, history('glass'), 4, ['s.affected', 'g.incidents'])).toEqual(['{g}', '{s}']);
    });

});

describe('approval of an examination format', () => {
    const ask = ['FormatX(E1)', 'ExaminationFormat(FormatX)', 'ApprovedExaminationFormat(FormatX)',
        'hasFormat(E1, FormatX)', 'hasApprovedFormat(E1, FormatX)', 'E1.format', 'E1.approvedFormat',
        'FormatX.exams', 'FormatX.approvedExams'];

    test('approval is contingent and both directions use the current restriction', async () => {
        const h = history('examinations');
        expect(await answers(exams, h, 2, ask)).toEqual(['false', 'true', 'true', 'false', 'false', '{}', '{}', '{}', '{}']);
        expect(await answers(exams, h, 3, ask)).toEqual(['true', 'true', 'true', 'true', 'true', '{FormatX}', '{FormatX}', '{E1}', '{E1}']);
        expect(await answers(exams, h, 4, ask)).toEqual(['true', 'true', 'false', 'true', 'false', '{FormatX}', '{}', '{E1}', '{}']);
    });

    test('a mandatory approval restriction would fail after withdrawal', async () => {
        const strict = exams.replace('[0..1] (approvedFormat)', '[1] (approvedFormat)');
        expect(await rejected(strict, history('examinations'), 'multiplicity-violated')).toContain('position 4: E1.approvedFormat');
    });

    test('a former role does not shadow an end of the current role', async () => {
        const model = exams.replace('approvedExams', 'examsByStatus') + `
role WithdrawnFormat specializes ExaminationFormat\ndefinition: WithdrawnFormat iff approved = false
@instantiation relation Examination (examsByStatus) [*] -- hasWithdrawnFormat -- [0..1] (withdrawnFormat) WithdrawnFormat`;
        const h = history('examinations');
        expect(await answers(model, h, 4, ['FormatX.examsByStatus', 'E1.approvedFormat', 'E1.withdrawnFormat']))
            .toEqual(['{E1}', '{}', '{FormatX}']);
    });

    test('a const restriction would freeze the approval link', async () => {
        const frozen = exams.replace('(approvedFormat)', '(const approvedFormat)');
        expect(await rejected(frozen, history('examinations'), 'const-changed')).toContain('E1.approvedFormat');
    });

    test('standalone instantiation also waits for the definition and checks claims independently', async () => {
        const state = `state Finals of examinations {
    subkind FormatX (instanceOf ExaminationFormat) specializes Examination
    FormatX.approved = true
    individual Ana instanceOf Person
    individual E1 instanceOf FormatX { candidates = Ana }
    hasApprovedFormat(E1, FormatX)
}`;
        const result = await evaluateState({ ontology: exams, state, queries: ['E1.approvedFormat'] });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers[0].result).toBe('{FormatX}');
        const wrong = await evaluateState({ ontology: exams, state: state.replace('= true', '= false') });
        expect(wrong.diagnostics[0].code).toBe('tuple-contradicts-definition');
    });
});
