import { spawnSync } from 'node:child_process';
import { describe, expect, test, vi } from 'vitest';
import { ProofMemory } from '../src/proof-memory.js';
import { evaluateHistory, resolveAxioms } from '../src/state/evaluate.js';
import type { SimulationHistory } from '../src/state/simulator.js';
import { read } from './documents.js';
import { fleet, rentals, workspace } from './states.fixture.js';

const relay = read('relay/relay.tonto'), running = read('relay/relay.axioms');
const race: SimulationHistory = JSON.parse(read('relay/history.json'));
const runners = 'all r: Relay | all p: r.runners | Person(p)';
const individual = (id: string, kind: string) => ({ id, classes: ['fleet::' + kind], nature: 'endurant', status: 'mutable', values: {} });
const others = { Bo: individual('Bo', 'Person'), Cy: individual('Cy', 'Person'), bike17: individual('bike17', 'MountainBike') };
const loan = (kind: string, target: string) => ({ relation: `rel:fleet::Loan->fleet::${kind}:mediation:`, source: 'L1', target, status: 'present' });
const branch: SimulationHistory = { states: [
    { individuals: { ...others, Ana: individual('Ana', 'Person'), L1: individual('L1', 'Loan') }, types: {}, links: [loan('Person', 'Ana'), loan('Bicycle', 'bike17')] },
    { individuals: others, types: {}, links: [] }
] };
const rules = rentals.slice(0, rentals.indexOf('conjecture')), presence = rules + 'invariant anaPresent: Person(Ana)\n';

async function checkRelay() {
    for (const [position, result] of [[6, 'true'], [7, 'false']] as const) {
        const found = await evaluateHistory({ ontology: relay, axioms: running, history: race, position, queries: [runners] });
        expect(found.diagnostics).toEqual([]);
        expect(found.answers).toEqual([{ query: runners, result }]);
    }
}

async function checkAna() {
    const at = (position: number, axioms: string) => evaluateHistory({ ontology: fleet, history: branch, position, axioms, queries: ['Person(Ana)'] });
    expect(await at(0, presence)).toMatchObject({ diagnostics: [], answers: [{ result: 'true' }] });
    expect(await at(1, rules)).toMatchObject({ diagnostics: [], answers: [{ result: 'false' }] });
    expect((await at(1, presence)).diagnostics).toMatchObject([{ code: 'invariant-violated', message: expect.stringContaining('anaPresent') }]);
}

test('a history can lose a runner or a named individual', async () => {
    await checkRelay();
    await checkAna();
});

test('a simulator position cannot supply the population of a theory', async () => {
    const input = { ontology: relay, history: race, position: 7 };
    // @ts-expect-error A caller without TypeScript can still pass a history.
    await expect(resolveAxioms(input)).rejects.toThrow(/Unsupported scope "history"/);
});

const installed = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;
describe.runIf(installed)('standalone verdicts and history observations in either order', () => {
    async function interleave(check: () => Promise<void>, prove: () => Promise<void>) {
        await check();
        await prove();
        await check();
        const recall = vi.spyOn(ProofMemory.prototype, 'proofOf');
        try {
            await prove();
            expect(recall.mock.results.some(result => result.value !== undefined)).toBe(true);
        } finally {
            recall.mockRestore();
        }
        await check();
    }

    test('current endpoint typing', async () => {
        const { session, at } = workspace({ 'relay.tonto': relay, 'relay.axioms': running });
        await interleave(checkRelay, async () => {
            const report = await session.prove([at('relay.tonto')], { scope: 'standalone', queries: [runners, 'all r: Relay | some r.legs'] });
            expect(report).toMatchObject({ scope: 'standalone', diagnostics: [], ontologies: [{ scope: 'standalone', claims: [{ verdict: 'refuted' }, { verdict: 'proved' }] }] });
        });
    });

    test('presence of an individual declared in the axioms', async () => {
        const { session, at } = workspace({ 'rentals.axioms': presence });
        await interleave(checkAna, async () => {
            const report = await session.prove([at('fleet.tonto')], { invariants: true });
            expect(report).toMatchObject({ scope: 'standalone', diagnostics: [], ontologies: [{ scope: 'standalone', redundant: [{ name: 'anaPresent' }] }] });
        });
    });
});
