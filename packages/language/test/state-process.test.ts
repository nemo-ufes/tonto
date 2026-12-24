import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { SimulationHistory } from '../src/index.js';
import { evaluateHistory } from './documents.js';

const read = (file: string) => readFileSync(new URL('../../../docs/examples/wedding/' + file, import.meta.url), 'utf8');
const ontology = read('wedding.tonto');
const example = (): SimulationHistory => JSON.parse(read('history.json'));

// TIME-05 experiment. Keep the deadline out of the language. Observe each
// process at its own completion, or leave the obligation open while it runs.
async function deadline(history: SimulationHistory, position: number, id = 'W') {
    const queries = [`Wedding(${id})`, `some ${id}.vows`];
    const { diagnostics, answers } = await evaluateHistory({ ontology, history, position, queries });
    expect(diagnostics).toEqual([]);
    if (answers[1].result === 'true') return 'met';
    if (answers[0].result === 'true') return 'pending';
    const transition = history.transitions?.[position - 1];
    return transition?.changes.some(({ change }) => change.op === 'terminate' && change.id === id)
        ? 'missed' : 'unknown';
}

test('two weddings end together and only the final vow attributed to W counts for W', async () => {
    const history = example();
    expect(await deadline(history, 2)).toBe('pending');
    expect(await deadline(history, 3)).toBe('met');
    expect(await deadline(history, 3, 'X')).toBe('missed');
    const queries = ['Wedding.instances', 'Vow.instances', 'weds(Ann, W)', 'Ann.ceremony', 'W.vows', 'v.ceremony'];
    const result = await evaluateHistory({ ontology, history, position: 3, queries });
    expect(result.answers.map(a => a.result)).toEqual(['{}', '{v}', 'false', '{}', '{v}', '{W}']);
});

test('a running minimum would reject the final vow case before completion', async () => {
    const strict = ontology.replace('[*] (addOnly vows)', '[1..*] (addOnly vows)');
    const result = await evaluateHistory({ ontology: strict, history: example(), position: 3 });
    expect(result.diagnostics.map(d => d.code)).toEqual(['multiplicity-violated', 'multiplicity-violated']);
    expect(result.diagnostics[0].message).toContain('position 2: W.vows');
});

test('the event constituting a process can be declared after the process', async () => {
    const reordered = ontology.replace('event Vow', '') + '\nevent Vow';
    const result = await evaluateHistory({ ontology: reordered, history: example(), position: 3, queries: ['v.ceremony'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers[0].result).toBe('{W}');
});

test('a vow at the beginning already counts and remains after the wedding', async () => {
    const history = example();
    const start = history.states[2], end = history.states[3];
    start.individuals.v = end.individuals.v;
    start.links = [...start.links, ...end.links];
    const [begin, finish] = history.transitions!.slice(1);
    const earlier = finish.changes.filter(c => c.change.op !== 'terminate');
    begin.changes = [...begin.changes, ...earlier];
    finish.changes = finish.changes.filter(c => !earlier.includes(c));
    expect(await deadline(history, 2)).toBe('met');
    expect(await deadline(history, 3)).toBe('met');
});

test('a vowless completion differs from an open history and a missing transition', async () => {
    const history = example();
    delete history.states[3].individuals.v;
    history.states[3].links = [];
    const finish = history.transitions![2];
    finish.changes = finish.changes.filter(c => c.change.op === 'terminate');
    expect(await deadline(history, 3)).toBe('missed');
    expect(await deadline({ states: history.states }, 3)).toBe('unknown');
    expect(await deadline({ states: history.states.slice(0, 3) }, 2)).toBe('pending');
});

test('the disappearance of W and the completion of X cannot qualify W for a final vow', async () => {
    const history = example();
    const finish = history.transitions![2];
    finish.changes = finish.changes.filter(c => c.change.id !== 'W');
    const result = await evaluateHistory({ ontology, history, position: 3 });
    expect(result.diagnostics[0].code).toBe('missing-endpoint-evidence');
});

test('a vow cannot be attributed after the wedding has completed', async () => {
    const { states, transitions } = example();
    const finish = transitions![2];
    const ends = finish.changes.filter(c => c.change.op === 'terminate');
    const history = {
        states: [...states.slice(0, 3), states[1], states[3]],
        transitions: [...transitions!.slice(0, 2), { index: 2, changes: ends },
            { index: 3, changes: finish.changes.filter(c => !ends.includes(c)) }]
    };
    const result = await evaluateHistory({ ontology, history, position: 4 });
    expect(result.diagnostics[0].code).toBe('missing-endpoint-evidence');
});
