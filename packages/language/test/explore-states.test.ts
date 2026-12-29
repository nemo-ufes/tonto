import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { describe, expect, test } from 'vitest';
import { alloyJar } from '../src/alloy-runner.js';
import { StateExploration, type ExploreStatesRequest } from '../src/lsp/explore-states.js';
import { AlloyProjection } from '../src/state/alloy-projection.js';
import type { FiniteModel } from '../src/state/situation.js';
import { createTontoServices } from '../src/tonto-module.js';

function projection(edges: string[][], named = new Map<string, string>()): AlloyProjection {
    const model: FiniteModel = { rows: new Map([['knows', edges]]), elements: new Map(), numbers: new Map(), constants: named };
    return new AlloyProjection(model, ['knows'], []);
}

test('a projection ignores renumbering but preserves named endpoints and the shape of relations', () => {
    const signal = new AbortController().signal, check = () => signal.throwIfAborted();
    const loop = projection([['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'a']]);
    const renamed = projection([['p', 'q'], ['s', 'p'], ['q', 'r'], ['r', 's']]);
    const split = projection([['a', 'b'], ['b', 'a'], ['c', 'd'], ['d', 'c']]);
    expect(loop.agrees(renamed, check)).toBe(true);
    expect(loop.agrees(split, check)).toBe(false);
    const forward = projection([['a', 'b']], new Map([['Ana', 'a']]));
    const reverse = projection([['b', 'a']], new Map([['Ana', 'a']]));
    expect(forward.agrees(reverse, check)).toBe(false);
});

const jar = alloyJar(), java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
const hasAlloy = jar && existsSync(jar) && spawnSync(java, ['-version']).status === 0;

async function withModel(ontology: string, axioms: string, check: (explore: StateExploration, request: ExploreStatesRequest) => Promise<void>): Promise<void> {
    const folder = mkdtempSync(join(tmpdir(), 'tonto-explore-test-'));
    const { shared } = createTontoServices(NodeFileSystem), explore = new StateExploration(shared);
    try {
        writeFileSync(join(folder, 'shop.tonto'), ontology);
        writeFileSync(join(folder, 'rules.axioms'), axioms);
        await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'shop', uri: URI.file(folder).toString() }]);
        await check(explore, { id: 1, source: URI.file(join(folder, 'shop.tonto')).toString(), unsaved: [], jar, where: '', vary: [] });
    } finally {
        explore.close();
        rmSync(folder, { recursive: true, force: true });
    }
}

describe.skipIf(!hasAlloy)('exploring states with the real Alloy solver', () => {
    test('keeps the formula and scope while enumerating different projected facts', async () => {
        await withModel('ontology shop axioms rules\nkind Person { active: boolean subscribed: boolean }', 'axioms rules of shop\n', async (explore, request) => {
            const signal = new AbortController().signal, where = '#Person.instances = 1';
            const first = await explore.start({ ...request, where, maximum: 1, vary: ['Person.active'] }, signal);
            const second = await explore.next(request.id, signal);
            expect(first).toMatchObject({ status: 'state', number: 1, maximum: 1 });
            expect(second).toMatchObject({ status: 'state', number: 2, maximum: 1 });
            const states = [first, second].flatMap(result => result.status === 'state' ? [result.state] : []);
            expect(states.map(state => /active = (true|false)/.exec(state)?.[1]).sort()).toEqual(['false', 'true']);
            expect(states.every(state => state.includes(`expect: ${where}`))).toBe(true);
            expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', maximum: 1, skipped: 0 });
            expect(await explore.next(request.id, signal)).toEqual({ status: 'closed' });
        });
    }, 40_000);

    test('writes named individuals and numeric values that replay through Tonto', async () => {
        await withModel('ontology shop axioms rules\nkind Person { cost: number age: number }',
            'axioms rules of shop\nindividual Ana: Person\ninvariant: Ana.cost * 2 = 3.2\ninvariant: Ana.age >= 18\n', async (explore, request) => {
                const signal = new AbortController().signal, result = await explore.start({ ...request, where: 'Ana.age = 18', maximum: 1 }, signal);
                expect(result).toMatchObject({ status: 'state', notes: expect.arrayContaining([expect.stringMatching(/Alloy calculates/)]) });
                if (result.status === 'state') {
                    expect(result.state).toContain('Ana.cost = 1.6');
                    expect(result.state).toContain('Ana.age = 18');
                    expect(result.state).not.toContain('individual Ana:');
                }
                expect(await explore.start({ ...request, where: 'some p: Person | p != Ana', maximum: 1 }, signal)).toMatchObject({ status: 'end', maximum: 1 });
            });
    }, 40_000);
});
