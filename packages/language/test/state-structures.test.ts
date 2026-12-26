import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { read } from './documents.js';

const folder = fileURLToPath(new URL('../../../docs/examples/structures', import.meta.url));
const states = readdirSync(folder).filter(name => name.endsWith('.state'));
const copies: string[] = [];

async function evaluate(file: string, queries: string[] = [], where = folder) {
    const result = await new TontoSession({ workspace: where }).evaluateState({ file: join(where, file), queries });
    const { answers } = result, diagnostics = result.diagnostics.filter(d => d.severity !== 'hint');
    return { found: diagnostics.map(d => d.code), messages: diagnostics.map(d => d.message), answers: answers.map(a => a.result) };
}

/** What a state says after a change to one of the files. */
async function changed(state: string, file: string, from: string, to: string) {
    const copy = mkdtempSync(join(tmpdir(), 'tonto-structures-'));
    copies.push(copy);
    cpSync(folder, copy, { recursive: true });
    writeFileSync(join(copy, 'tonto.json'), '{}');
    const text = readFileSync(join(copy, file), 'utf8');
    expect(text).toContain(from);
    writeFileSync(join(copy, file), text.replace(from, () => to));
    return evaluate(state, [], copy);
}

afterAll(() => copies.forEach(copy => rmSync(copy, { recursive: true, force: true })));

describe('the example of abstract structures', () => {
    test.each(states)('%s satisfies the axioms, or says which it does not', async state => {
        expect((await evaluate(state)).found).toEqual([]);
    });

    test('the readme shows what the family tree gives', async () => {
        const [, shown] = /```text\n([\s\S]*?)```/.exec(read('structures/README.md'))!;
        const lines = shown.trimEnd().split('\n').map(line => line.split(' = '));
        expect((await evaluate('Family.state', lines.map(([query]) => query))).answers).toEqual(lines.map(([, result]) => result));
    });

    test.each([
        ['Triangle.state', 'Triangle.state', 'ca: Arrow { tail = c head = a }', 'ca: Arrow { tail = a head = c }', ['expectation-failed']],
        ['Level.state', 'Level.state', 'p4: Position { content = E', 'p4: Position { content = V', ['expectation-failed']],
        ['Numbers.state', 'Numbers.state', 'individual onlyOne', 'individual alsoOne: Set { members = n1 }\n    individual onlyOne', ['invariant-violated', 'invariant-violated']],
        ['Square.state', 'Square.state', 'argument = d image = white', 'argument = d image = black', ['invariant-violated']],
        ['Turns.state', 'Turns.state', 'left = third right = third result = twoThirds', 'left = third right = third result = third', ['invariant-violated']],
        ['Numbers.state', 'sets.tonto', '[0..1] (successor)', '[1] (successor)', ['multiplicity-violated']]
    ])('%s after a change to %s: %s', async (state, file, from, to, codes) => {
        expect((await changed(state, file, from, to)).found).toEqual(codes);
    });

    test('a vertex with two parents leaves no rooted tree', async () => {
        const { found, messages } = await changed('Family.state', 'Family.state', 'leftLower}\n    }',
            'leftLower, rightLow}\n    }\n    individual rightLow: graphs.Arrow { tail = right head = low }');
        expect(found).toEqual(['navigation-end-unresolved', 'navigation-end-unresolved', 'expectation-failed']);
        expect(messages[0]).toContain('No member root on graphs.Graph');
    });
});
