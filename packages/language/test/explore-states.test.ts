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

async function withModel(ontology: string, axioms: string, check: (explore: StateExploration, request: ExploreStatesRequest) => Promise<void>,
    files: Record<string, string> = {}, milliseconds?: number): Promise<void> {
    const folder = mkdtempSync(join(tmpdir(), 'tonto-explore-test-'));
    const { shared } = createTontoServices(NodeFileSystem), explore = new StateExploration(shared, milliseconds);
    const name = /^ontology\s+(\w+)/m.exec(ontology)![1];
    try {
        writeFileSync(join(folder, `${name}.tonto`), ontology);
        const axiomFile = /axioms\s+(\w+)/.exec(ontology)?.[1] ?? 'rules';
        writeFileSync(join(folder, `${axiomFile}.axioms`), axioms);
        for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
        await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'shop', uri: URI.file(folder).toString() }]);
        await check(explore, { id: 1, source: URI.file(join(folder, `${name}.tonto`)).toString(), unsaved: [], jar, where: '', vary: [] });
    } finally {
        explore.close();
        rmSync(folder, { recursive: true, force: true });
    }
}

const sharedPool = `ontology sharing axioms rules
kind Site { [1] -- [2] (owners) Owner }
kind Owner { [*] -- [0..1] (pool) Pool }
kind Pool { [1] -- [1..*] (items) Item }
kind Item`;
const poolRules = 'axioms rules of sharing\ninvariant enough: all o: Owner | #o.pool.items >= 12';

test('constructs one verified example per class and association and reports skipped declarations', async () => {
    const model = `ontology shop axioms rules
kind Book
kind Copy
kind Person {
    nickname: string [0..1]
    [*] -- owns -- [*] (books) Book
}
relation Book [*] -- ownedBy -- [*] (owners) Person inverseOf Person.owns
relation Person [*] -- [*] Copy
kind Unused
`;
    await withModel(model, 'axioms rules of shop\n', async (explore, request) => {
        const signal = new AbortController().signal, unsaved = [
            { source: new URL('rules.axioms', request.source).href, text: 'axioms rules of shop\ninvariant: no Unused.instances\ninvariant: some Copy.instances\n' }
        ];
        let result = await explore.start({ ...request, unsaved, engine: 'tonto', jar: '/missing-alloy' }, signal);
        const found = [];
        while (result.status === 'state') {
            expect(result).toMatchObject({
                number: found.length + 1, contents: { status: 'satisfies', isComplete: true, individuals: expect.arrayContaining([
                    expect.objectContaining({ types: expect.arrayContaining([expect.objectContaining({ name: 'Copy' })]) })
                ]) }, coverage: { total: 6 }
            });
            expect(result.state).toContain(`expect: ${result.target?.where}`);
            found.push(result);
            expect(found.length).toBeLessThanOrEqual(6);
            result = await explore.next(request.id, signal);
        }
        expect(found.slice(0, 3).map(one => one.target?.name)).toEqual(['Book', 'Copy', 'Person']);
        const relations = found.slice(3);
        expect(relations.map(one => one.target?.name)).toEqual(['Person.copy', 'Person.owns']);
        expect(relations.map(one => one.contents.links.map(link => link.name))).toEqual([[undefined], ['owns']]);
        expect(result).toMatchObject({ status: 'end', candidates: 6, skipped: 1, coverage: { total: 6, attempted: 6, skipped: 1 },
            notes: [expect.stringContaining('Unused')] });
        expect(await explore.next(request.id, signal)).toEqual({ status: 'closed' });
    });
});

test('includes targets from every package of the selected ontology', async () => {
    await withModel('ontology shop bundles stock from <stock.tonto> sales from <sales.tonto>', '', async (explore, request) => {
        const signal = new AbortController().signal;
        const first = await explore.start({ ...request, engine: 'tonto' }, signal);
        expect(first).toMatchObject({ status: 'state', target: { name: 'Book' }, coverage: { total: 3 } });
        expect(await explore.next(request.id, signal)).toMatchObject({ status: 'state', target: { name: 'Sale' } });
        expect(await explore.next(request.id, signal)).toMatchObject({ status: 'state', target: { name: 'Sale.books' } });
        expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', skipped: 0 });
    }, {
        'stock.tonto': 'package stock in shop\nkind Book',
        'sales.tonto': 'package sales in shop\nuse stock\nkind Sale { [*] -- [*] (books) stock.Book }'
    });
});

test('witnesses compatible sibling classifications and avoids defined disjoint phases', async () => {
    const model = `ontology astronomy axioms rules
kind System { [0..1] -- [1..*] (stars) Star }
category CelestialBody of functional-complexes
category IdentifiedBody specializes CelestialBody { id: string }
kind Star specializes CelestialBody
phase Single specializes System
phase Dual specializes System
phase Multi specializes System
disjoint complete genset ByStars { general System specifics Single, Dual, Multi }
`;
    await withModel(model, 'axioms rules of astronomy\ndefinition: Single iff one stars\ndefinition: Dual iff #stars = 2\n', async (explore, request) => {
        const signal = new AbortController().signal, witnessed = new Map();
        let result = await explore.start({ ...request, engine: 'tonto' }, signal);
        while (result.status === 'state') {
            witnessed.set(result.target?.name, result.contents);
            result = await explore.next(request.id, signal);
        }
        expect(result).toMatchObject({ status: 'end', skipped: 0 });
        expect(witnessed.get('IdentifiedBody').individuals[0]).toMatchObject({
            types: expect.arrayContaining([expect.objectContaining({ name: 'Star' }), expect.objectContaining({ name: 'IdentifiedBody' })])
        });
        expect(witnessed.get('Multi').links).toHaveLength(3);
    });
});

test('tries distinct endpoints for a self-association with an acyclicity invariant', async () => {
    const model = 'ontology chains axioms rules\nkind Link { (previous) [0..1] -- precedes -- [0..1] (next) Link }';
    await withModel(model, 'axioms rules of chains\ncontext Link { invariant: acyclic next }', async (explore, request) => {
        const signal = new AbortController().signal;
        expect(await explore.start({ ...request, engine: 'tonto' }, signal)).toMatchObject({ status: 'state', target: { name: 'Link' } });
        const relation = await explore.next(request.id, signal);
        expect(relation).toMatchObject({ status: 'state', target: { name: 'Link.precedes' } });
        if (relation.status === 'state') {
            const [link] = relation.contents.links;
            expect(link.source).not.toEqual(link.target);
        }
        expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', skipped: 0 });
    });
});

test('tries a distinct endpoint for an association from a subtype to its supertype', async () => {
    const model = `ontology staff axioms rules
kind Person
subkind Employee specializes Person { [*] -- reportsTo -- [0..1] (boss) Person }`;
    await withModel(model, 'axioms rules of staff\ncontext Employee { invariant: some boss implies boss != self }', async (explore, request) => {
        const signal = new AbortController().signal, relations = [];
        let result = await explore.start({ ...request, engine: 'tonto' }, signal);
        for (; result.status === 'state'; result = await explore.next(request.id, signal)) {
            if (result.target?.name === 'Employee.reportsTo') relations.push(...result.contents.links);
        }
        expect(result).toMatchObject({ status: 'end', skipped: 0, notes: [] });
        expect(relations).toHaveLength(1);
        expect(relations[0].source).not.toEqual(relations[0].target);
    });
});

test.each([
    ['no links', 'definition: Empty iff no stars\ndefinition: Single iff one stars', 2],
    ['a count of zero', 'definition: Empty iff #stars = 0\ndefinition: Single iff #stars = 1', 2],
    ['an upper bound', 'definition: Empty iff no stars\ndefinition: Single iff #stars >= 1 and #stars <= 3', 4],
    ['a strict upper bound on the right', 'definition: Empty iff no stars\ndefinition: Single iff some stars and 3 > #stars', 3]
])('avoids a disjoint phase defined by %s', async (_, definitions, expected) => {
    const model = `ontology astronomy axioms rules
kind System { [0..1] -- [*] (stars) Star }
kind Star
phase Empty specializes System
phase Single specializes System
phase Multi specializes System
disjoint complete genset ByStars { general System specifics Empty, Single, Multi }
`;
    await withModel(model, `axioms rules of astronomy\n${definitions}\n`, async (explore, request) => {
        const signal = new AbortController().signal, links = new Map<string | undefined, number>();
        let result = await explore.start({ ...request, engine: 'tonto' }, signal);
        for (; result.status === 'state'; result = await explore.next(request.id, signal)) links.set(result.target?.name, result.contents.links.length);
        expect(result).toMatchObject({ status: 'end', skipped: 0, notes: [] });
        expect(links.get('Empty')).toBe(0);
        expect(links.get('Multi')).toBe(expected);
    });
});

test('pauses a tour that runs out of time and continues it with the next request', async () => {
    const model = 'ontology shop axioms rules\nkind Atlas\nkind Book\nkind Copy\nkind Disc\n';
    const rules = 'axioms rules of shop\ninvariant: no Atlas.instances\ninvariant: no Book.instances\ninvariant: no Disc.instances\n';
    await withModel(model, rules, async (explore, request) => {
        const signal = new AbortController().signal, atlas = expect.stringContaining('Atlas'), book = expect.stringContaining('Book');
        expect(await explore.start({ ...request, engine: 'tonto' }, signal)).toMatchObject({ status: 'paused', ontologyUri: request.source,
            coverage: { total: 4, attempted: 1, skipped: 1 }, notes: [atlas] });
        expect(await explore.next(request.id, signal)).toMatchObject({ status: 'paused', coverage: { attempted: 2, skipped: 2 }, notes: [atlas, book] });
        expect(await explore.next(request.id, signal)).toMatchObject({ status: 'state', number: 1, target: { name: 'Copy' } });
        expect(await explore.next(request.id, signal)).toMatchObject({ status: 'end', candidates: 4, skipped: 3 });
    }, {}, 0);
});

describe('suggesting an Alloy scope without running a solver', () => {
    test('uses the verified football witness, including all its distinct players', async () => {
        const fixture = new URL('./fixtures/guided-state/', import.meta.url);
        await withModel(readFileSync(new URL('events.tonto', fixture), 'utf8'), readFileSync(new URL('footballRules.axioms', fixture), 'utf8'),
            async (explore, request) => {
                expect(await explore.suggestAlloyScope({ ...request, where: 'some Final.instances' })).toEqual({ maximum: 22, basis: 'witness' });
            });
    });

    test('uses unsaved path minima and lets owners share their endpoints when construction is unavailable', async () => {
        await withModel(sharedPool, poolRules.replace('12', '3'), async (explore, request) => {
            const where = '#Site.instances >= 1';
            expect(await explore.suggestAlloyScope({ ...request, where })).toEqual({ maximum: 10, basis: 'declarations' });
            const source = request.source.replace(/[^/]+$/, 'rules.axioms');
            expect(await explore.suggestAlloyScope({ ...request, where, unsaved: [{ source, text: poolRules }] }))
                .toEqual({ maximum: 16, basis: 'requirements' });
            expect(await explore.suggestAlloyScope({ ...request, where }, () => true)).toBeNull();
        });
    });

    test('counts separate pools and items when the inverse ends prevent sharing', async () => {
        const model = sharedPool.replace('[*] -- [0..1] (pool)', '[1] -- [0..1] (pool)');
        await withModel(model, poolRules.replace('#o.pool.items >= 12', '12 <= #o.pool.items'), async (explore, request) => {
            expect(await explore.suggestAlloyScope({ ...request, where: '#Site.instances >= 1' }))
                .toEqual({ maximum: 29, basis: 'requirements' });
        });
    });

    test('adds disjoint populations, reserves type objects, and ignores an optional branch', async () => {
        await withModel(`ontology shop
kind Person
kind Bicycle
type BicycleModel
kind Car`, '', async (explore, request) => {
            const open = await explore.suggestAlloyScope({ ...request, where: '' });
            expect(open?.basis).toBe('declarations');
            const where = 'some Person.instances and #Bicycle.instances >= 12 and (no Car.instances or #Car.instances >= 40)';
            const advice = await explore.suggestAlloyScope({ ...request, where });
            expect(advice?.basis).toBe('requirements');
            expect(advice?.maximum).toBe(open!.maximum + 3);
        });
    });
});

describe.skipIf(!hasAlloy)('exploring states with the real Alloy solver', () => {
    test('excludes classifications with no common subtype before enumerating candidates', async () => {
        await withModel(`ontology astronomy
kind Galaxy
category CelestialBody of functional-complexes
kind Star specializes CelestialBody`, '', async (explore, request) => {
            const signal = new AbortController().signal, maximum = 3;
            expect(await explore.start({ ...request, maximum, where: 'some g: Galaxy | CelestialBody(g)' }, signal))
                .toMatchObject({ status: 'end', maximum, candidates: 0, skipped: 0 });
            expect(await explore.start({ ...request, maximum, where: 'some s: Star | CelestialBody(s)' }, signal))
                .toMatchObject({ status: 'state', maximum });
        });
    }, 40_000);

    test('uses the suggested scope automatically and honors an explicit smaller scope', async () => {
        await withModel(sharedPool, poolRules, async (explore, request) => {
            const signal = new AbortController().signal, where = '#Site.instances >= 1';
            expect(await explore.start({ ...request, where, maximum: 10 }, signal)).toMatchObject({ status: 'end', maximum: 10, candidates: 0 });
            const result = await explore.start({ ...request, where }, signal);
            expect(result).toMatchObject({ status: 'state', maximum: 16 });
            if (result.status === 'state') expect(result.contents.individuals).toHaveLength(16);
        });
    }, 40_000);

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
