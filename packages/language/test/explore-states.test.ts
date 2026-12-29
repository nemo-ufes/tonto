import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { alloyJar } from '../src/alloy-runner.js';
import { StateExploration, type ExploreStatesRequest } from '../src/lsp/explore-states.js';
import { parseExplorationScope } from '../src/state/exploration.js';
import { StateProjection } from '../src/state/state-projection.js';
import type { FiniteModel } from '../src/state/situation.js';
import { createTontoServices } from '../src/tonto-module.js';
import { bundledZ3, stopWasm } from '../src/z3-wasm.js';

function projection(edges: string[][], named = new Map<string, string>()): StateProjection {
    const model: FiniteModel = { rows: new Map([['knows', edges]]), elements: new Map(), numbers: new Map(), constants: named };
    return new StateProjection(model, ['knows'], []);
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
    const name = /^ontology\s+(\w+)/.exec(ontology)![1];
    try {
        writeFileSync(join(folder, `${name}.tonto`), ontology);
        const axiomFile = /axioms\s+(\w+)/.exec(ontology)?.[1] ?? 'rules';
        writeFileSync(join(folder, `${axiomFile}.axioms`), axioms);
        await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'shop', uri: URI.file(folder).toString() }]);
        await check(explore, { id: 1, source: URI.file(join(folder, `${name}.tonto`)).toString(), unsaved: [], jar, where: '', vary: [] });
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
            if (first.status === 'state') {
                expect(first.ontologyUri).toBe(request.source);
                expect(first.contents).toMatchObject({ name: 'Instance1', status: 'satisfies', isComplete: true, individuals: [
                    { types: [{ name: 'Person', isStated: true, at: { source: request.source } }], values: expect.arrayContaining([{ attribute: 'active',
                        declaration: expect.objectContaining({ source: request.source }), isStated: true, values: [expect.stringMatching(/^(true|false)$/)] }]) }
                ] });
            }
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

test('parses total and per-type exploration scopes', () => {
    expect(parseExplorationScope('8, Person <= 3, Loan=1', true)).toEqual({ maximum: 8, bounds: [
        { type: 'Person', maximum: 3, exact: false }, { type: 'Loan', maximum: 1, exact: true }
    ] });
    expect(() => parseExplorationScope('Person<=3, Person=2', true)).toThrow(/only one bound/);
    expect(() => parseExplorationScope('3, Person=2', false)).toThrow();
    expect(parseExplorationScope('0', false)).toEqual({ maximum: 0 });
});

describe.skipIf(!bundledZ3({ TONTO_Z3_WASM: '1' }))('exploring states with bundled Z3', () => {
    beforeEach(() => { vi.stubEnv('TONTO_Z3_WASM', '1'); });
    afterEach(() => { stopWasm(); vi.unstubAllEnvs(); });

    test('blocks the selected facts in Z3 while other attributes may vary', async () => {
        await withModel('ontology shop axioms rules\nkind Person { active: boolean subscribed: boolean }', 'axioms rules of shop\n', async (explore, request) => {
            const signal = new AbortController().signal, where = '#Person.instances = 1';
            const first = await explore.start({ ...request, engine: 'z3', where, maximum: 1, vary: ['Person.active'] }, signal);
            const second = await explore.next(request.id, signal);
            expect(first).toMatchObject({ status: 'state', number: 1, maximum: 1 });
            expect(second).toMatchObject({ status: 'state', number: 2, maximum: 1 });
            const states = [first, second].flatMap(result => result.status === 'state' ? [result.state] : []);
            expect(states.map(state => /active = (true|false)/.exec(state)?.[1]).sort()).toEqual(['false', 'true']);
            expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', maximum: 1, skipped: 0, candidates: 2 });
        });
    }, 40_000);

    test('uses exact and upper bounds on ultimate sortals', async () => {
        await withModel('ontology shop\nkind Person\nkind Bicycle', '', async (explore, request) => {
            const signal = new AbortController().signal;
            const scope = parseExplorationScope('Person=1, Bicycle<=2', true);
            const first = await explore.start({ ...request, engine: 'z3', ...scope, where: '#Bicycle.instances = 2' }, signal);
            expect(first).toMatchObject({ status: 'state', maximum: 3 });
            if (first.status === 'state') {
                expect(first.state.match(/: Person/g)).toHaveLength(1);
                expect(first.state.match(/: Bicycle/g)).toHaveLength(2);
            }
            expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', skipped: 0 });
            expect(await explore.start({ ...request, engine: 'z3', ...scope, where: '#Person.instances = 2' }, signal)).toMatchObject({ status: 'end', candidates: 0 });
        });
    }, 40_000);

    test('computes finite paths and skips slot permutations of a chain', async () => {
        const ontology = 'ontology shop\nkind Node\nrelation Node [0..1] -- follows -- [0..1] (next) Node';
        const where = 'some root: Node | #root.next+ = 3 and root not in root.next+';
        await withModel(ontology, '', async (explore, request) => {
            const signal = new AbortController().signal;
            const first = await explore.start({ ...request, engine: 'z3', where, maximum: 4 }, signal);
            expect(first).toMatchObject({ status: 'state', maximum: 4 });
            expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', skipped: 0 });
        });
    }, 40_000);

    test('writes numbers from its pool using Tonto decimal literals', async () => {
        await withModel('ontology shop axioms rules\nkind Person { cost: number age: number }',
            'axioms rules of shop\nindividual Ana: Person\ninvariant: Ana.cost * 2 = 3.2\ninvariant: Ana.age >= 18\n', async (explore, request) => {
                const signal = new AbortController().signal;
                const state = await explore.start({ ...request, engine: 'z3', where: 'Ana.age = 18', maximum: 1 }, signal);
                expect(state).toMatchObject({ status: 'state', state: expect.stringContaining('Ana.cost = 1.6') });
                expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', skipped: 0 });
            });
    }, 40_000);

    test('describes computed values as evaluated with the unsaved draft used for the search', async () => {
        await withModel('ontology shop axioms rules\nkind Person { score: number }',
            'axioms rules of shop\ncontext Person { definition: score = 3 }', async (explore, request) => {
                const signal = new AbortController().signal, draft = new URL('draft.axioms', request.source).href;
                const search = { ...request, engine: 'z3' as const, maximum: 1, where: '#Person.instances = 1' };
                const result = await explore.start(search, signal);
                const fromDraft = await explore.start({ ...search, source: draft,
                    unsaved: [{ source: draft, text: 'axioms draft of shop\ncontext Person { definition: score = 7 }' }] }, signal);
                expect(result).toMatchObject({ status: 'state', ontologyUri: request.source, saveBeside: request.source,
                    contents: { individuals: [{ values: [{ attribute: 'score', values: ['3'], isStated: false }] }] } });
                expect(fromDraft).toMatchObject({ status: 'state', ontologyUri: request.source,
                    contents: { status: 'satisfies', isComplete: true, individuals: [{ values: [
                        { attribute: 'score', declaration: { source: request.source }, values: ['7'], isStated: false }
                    ] }] } });
                if (fromDraft.status === 'state') {
                    expect(fromDraft.saveBeside).toBeUndefined();
                    expect(fromDraft.state).not.toContain('score');
                }
            });
    }, 40_000);

    test('agrees with the Alloy explorer on the fleet’s borrowers and scope exhaustion', async () => {
        const read = (name: string) => readFileSync(new URL(`../../../docs/examples/fleet/${name}`, import.meta.url), 'utf8');
        await withModel(read('fleet.tonto'), read('fleet.axioms') + '\nindividual Bo: Person\n', async (explore, request) => {
            const signal = new AbortController().signal, where = '#Loan.instances = 1 and #Bicycle.instances = 1 and (all l: Loan | l.borrower in {Ana, Bo})';
            for (const engine of hasAlloy ? ['z3', 'alloy'] as const : ['z3'] as const) {
                const first = await explore.start({ ...request, engine, where, vary: ['Loan.borrower'], maximum: 10 }, signal);
                const second = await explore.next(request.id, signal);
                const states = [first, second].flatMap(result => result.status === 'state' ? [result.state] : []);
                expect([first.status, second.status]).toEqual(['state', 'state']);
                const borrowers = states.map(state => /borrower = (Ana|Bo)/.exec(state)?.[1]);
                expect([...borrowers].sort()).toEqual(['Ana', 'Bo']);
                for (const [i, result] of [first, second].entries()) if (result.status === 'state') {
                    expect(result.contents.links).toContainEqual(expect.objectContaining({
                        name: 'borrows', source: borrowers[i], isStated: false, relation: expect.objectContaining({ source: request.source })
                    }));
                }
                expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', ontologyUri: request.source, maximum: 10 });
            }
        });
    }, 50_000);
});
