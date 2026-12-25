import { describe, expect, test } from 'vitest';
import { evaluateHistory, evaluateState, type SimulationHistory } from '../src/index.js';

const ontology = `ontology weather
kind Region
event Spark
event Wildfire { @constitution [0..1] -- [0..*] (sparks) Spark }
situation Drought { @presence (droughts) [0..*] -- [1] (region) Region }
situation Charred { @presence [0..*] -- [1] (burnt) Region }
process Recovery
@triggering relation Drought (cause) [0..1] -- triggered -- [0..*] (fires) Wildfire
@triggering relation Charred (after) [0..1] -- started -- [0..1] (recovery) Recovery
@bringingAbout relation Wildfire (by) [0..1] -- broughtAbout -- [0..*] (results) Charred
`;

describe('situations and the events around them', () => {
    const state = `state S of weather {
    individual Cerrado instanceOf Region
    individual d instanceOf Drought { region = Cerrado }
    individual f instanceOf Wildfire { sparks = {s1, s2} results = c }
    individual s1 instanceOf Spark
    individual s2 instanceOf Spark
    individual c instanceOf Charred { burnt = Cerrado }
    individual r instanceOf Recovery
    triggered(d, f)
    started(c, r)
}`;

    test('a state gives @presence, @triggering, @bringingAbout and the constitution of an event', async () => {
        const { diagnostics, answers } = await evaluateState({ ontology, state,
            axioms: 'context Wildfire { invariant spread: some cause and all c in results | cause.region = c.burnt }',
            queries: ['Cerrado.droughts.fires', 'c.by.cause.region', 'f.sparks', 'r.after.by', 'broughtAbout(f, c)'] });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['{f}', '{Cerrado}', '{s1, s2}', '{f}', 'true']);
    });

    test('their multiplicities and invariants count', async () => {
        const { diagnostics } = await evaluateState({ ontology, state: state.replace(' { region = Cerrado }', ''), axioms: 'context Wildfire { invariant small: #sparks < 2 }' });
        expect(diagnostics.map(d => d.message)).toEqual(['d.region requires [1], found {}.', expect.stringContaining('small')]);
    });
});

describe('situations in a history', () => {
    const thing = (nature: string, status: string, type: string) => (id: string) => ({ id, nature, status, classes: ['weather::' + type], values: {} });
    const cerrado = thing('endurant', 'mutable', 'Region')('Cerrado'), pampa = thing('endurant', 'mutable', 'Region')('Pampa');
    const drought = thing('situation', 'settled', 'Drought')('d'), charred = thing('situation', 'settled', 'Charred')('c');
    const spark = thing('event', 'settled', 'Spark')('s'), fire = thing('event', 'settled', 'Wildfire')('f'), burning = thing('event', 'occurring', 'Wildfire')('f');
    const recovery = thing('process', 'mutable', 'Recovery')('r');
    const link = (source: string, target: string, stereotype: string, name = '') => (from: string, to: string) =>
        ({ relation: `rel:weather::${source}->weather::${target}:${stereotype}:${name}`, source: from, target: to, status: 'settled' });
    const inCerrado = link('Drought', 'Region', 'presence')('d', 'Cerrado'), burnt = link('Charred', 'Region', 'presence')('c', 'Cerrado');
    const cause = link('Drought', 'Wildfire', 'triggering', 'triggered')('d', 'f'), result = link('Wildfire', 'Charred', 'bringingAbout', 'broughtAbout')('f', 'c');
    const start = link('Charred', 'Recovery', 'triggering', 'started')('c', 'r'), sparks = link('Wildfire', 'Spark', 'constitution')('f', 's');
    type Frame = [individuals: { id: string }[], links?: object[]];
    const at = async (frames: Frame[], queries: string[] = []) => {
        const { diagnostics, answers } = await evaluateHistory({ ontology, position: frames.length - 1, queries, history: { states: frames.map(([individuals, links = []]) =>
            ({ individuals: Object.fromEntries(individuals.map(i => [i.id, i])), types: {}, links })) } as SimulationHistory });
        return { found: diagnostics.map(d => `${d.code}: ${d.message}`), results: answers.map(a => a.result) };
    };

    test('an event keeps its cause and its results after the situations ended', async () => {
        expect(await at([
            [[cerrado, drought], [inCerrado]],
            [[cerrado, drought, burning, spark], [inCerrado]],
            [[cerrado, fire, spark, charred], [cause, sparks, result, burnt]],
            [[cerrado, fire, spark, charred, recovery], [cause, sparks, result, burnt, start]],
            [[fire, spark, recovery], [cause, sparks, result, burnt, start]]
        ], ['f.cause', 'f.sparks', 'f.results', 'r.after'])).toEqual({ found: [], results: ['{d}', '{s}', '{c}', '{c}'] });
    });

    test('a situation that ended can trigger an event', async () => {
        expect(await at([[[cerrado, drought], [inCerrado]], [[cerrado], [inCerrado]], [[cerrado, fire], [inCerrado, cause]]], ['f.cause'])).toEqual({ found: [], results: ['{d}'] });
    });

    test.each<[string, Frame[], string]>([
        ['what is present in a situation', [[[cerrado, drought], [inCerrado]], [[cerrado, pampa, drought], [inCerrado, { ...inCerrado, target: 'Pampa' }]]],
            'late-settled-link: At position 1: d cannot acquire Pampa after its origin.'],
        ['the cause of an event', [[[cerrado, drought, fire], [inCerrado]], [[cerrado, drought, fire], [inCerrado, cause]]],
            'late-settled-link: At position 1: f cannot acquire d after completion.'],
        ['what constitutes an event', [[[fire], []], [[fire, spark], [sparks]]], 'late-settled-link: At position 1: f cannot acquire s after completion.'],
        ['the event that brought a situation about', [[[cerrado, charred], [burnt]], [[cerrado, charred, fire], [burnt, result]]],
            'late-settled-link: At position 1: c cannot acquire f after its origin.']
    ])('%s is settled', async (_, frames, message) => {
        expect((await at(frames)).found).toEqual([message]);
    });
});

describe('constitutions that form a cycle', () => {
    const model = `ontology art
kind Statue { @constitution (statue) [0..1] -- madeOf -- [0..*] (clays) Clay }
kind Clay { @constitution (clay) [0..1] -- builtOf -- [0..*] (statues) Statue }`;
    const found = async (body: string) => (await evaluateState({ ontology: model,
        state: `state S of art { individual s instanceOf Statue individual t instanceOf Statue individual c instanceOf Clay ${body} }` })).diagnostics;

    test('are reported at an individual in the cycle', async () => {
        expect(await found('madeOf(s, c) builtOf(c, s)')).toMatchObject([{ code: 'constitution-cycle', source: 'state', line: 1,
            message: 'The constitutions form a cycle, s → c → s. What constitutes something is not constituted by it, so one of these links is wrong.' }]);
        expect(await found('madeOf(s, c) builtOf(c, t)')).toEqual([]);
    });
});
