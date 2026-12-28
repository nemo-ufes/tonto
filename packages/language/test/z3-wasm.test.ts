import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, test, vi } from 'vitest';
import { TontoSession } from '../src/api.js';
import { reasoningCapabilities } from '../src/reasoning.js';
import { selectZ3 } from '../src/prove.js';
import { bundledZ3, WasmZ3 } from '../src/z3-wasm.js';

const solver = bundledZ3({ TONTO_Z3_WASM: '1' });
const pools: WasmZ3[] = [];
const pool = (idle = 5000, rss?: number) => { expect(solver).toBeDefined(); const p = new WasmZ3(solver!.worker, idle, rss); pools.push(p); return p; };
const signal = () => new AbortController().signal;
const contradiction = '(declare-const x Int)(assert (> x 0))(assert (< x 0))(check-sat)';
const hard = () => {
    const ns = Array.from({ length: 40 }, (_, i) => 'p' + i);
    return ns.map(n => `(declare-const ${n} Int)(assert (and (>= ${n} 0) (< ${n} 39)))`).join('') + `(assert (distinct ${ns.join(' ')}))(check-sat)`;
};
afterEach(() => { pools.splice(0).forEach(p => p.dispose()); vi.unstubAllEnvs(); });

test('discovery is lazy, prefers native Z3 and reports the pinned bundle', async () => {
    expect(selectZ3({ Z3: process.execPath })).toBe(process.execPath);
    expect(selectZ3({ Z3: '/nowhere/z3', TONTO_Z3_WASM: '1' })).toEqual(solver);
    expect(selectZ3({ Z3: '/nowhere/z3', TONTO_Z3_WASM: '0' })).toBeUndefined();
    const c = await reasoningCapabilities({ Z3: '/nowhere/z3', TONTO_Z3_WASM: '1' });
    expect(c.engines.find(e => e.bundled)).toMatchObject({ version: '5.5.0', path: solver!.worker });
    expect(pool().pid).toBeUndefined();
});

test('the shipped worker reuses a module, isolates contexts and releases idle threads', async () => {
    const p = pool(50);
    expect(await p.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    const pid = p.pid!;
    expect(await p.run('(declare-const x Int)(assert (= x 5))(check-sat)(get-model)', 3000, signal())).toMatch(/^sat/);
    expect(p.pid).toBe(pid);
    await vi.waitFor(() => expect(p.pid).toBeUndefined(), { timeout: 2000 });
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 2500 });
});

test('aborting queued work leaves the active check intact', async () => {
    const p = pool(), a = p.run('(set-option :timeout 300)' + hard(), 4000, signal()), controller = new AbortController();
    const b = p.run(contradiction, 4000, controller.signal), pid = p.pid;
    controller.abort();
    expect(await b).toBe('');
    expect(await a).toMatch(/^(unknown|unsat)/);
    expect(p.pid).toBe(pid);
    expect(await p.run(contradiction, 3000, signal())).toMatch(/^unsat/);
});

test('active cancellation kills the process, preserves host responsiveness and permits a fresh check', async () => {
    const p = pool(), controller = new AbortController();
    let beats = 0;
    const heartbeat = setInterval(() => beats++, 10);
    const answer = p.run(hard(), 10000, controller.signal), pid = p.pid!;
    await new Promise(resolve => setTimeout(resolve, 250));
    const start = performance.now(); controller.abort();
    expect(await answer).toBe('');
    expect(performance.now() - start).toBeLessThan(500);
    clearInterval(heartbeat);
    expect(beats).toBeGreaterThan(1);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 2000 });
    expect(await p.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    expect(p.pid).not.toBe(pid);
});

test('startup deadlines, missing workers, parser errors and memory recycling settle no wrong claim', async () => {
    const p = pool();
    expect(await p.run(contradiction, 1, signal())).toBe('');
    expect(await p.run('this is not SMT-LIB', 4000, signal())).toBe('');
    expect(await p.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    const missing = new WasmZ3('/nowhere/worker.cjs'); pools.push(missing);
    expect(await missing.run(contradiction, 2000, signal())).toBe('');
    const small = pool(5000, 1);
    expect(await small.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    expect(small.pid).toBeUndefined();
});

test('the proof API uses bundled Z3 and replays its counterexample without installed provers', async () => {
    vi.stubEnv('TONTO_Z3_WASM', '1').stubEnv('VAMPIRE', '/nowhere/vampire').stubEnv('Z3', '/nowhere/z3').stubEnv('CVC5', '/nowhere/cvc5');
    const root = mkdtempSync(join(tmpdir(), 'tonto-wasm-')), file = join(root, 'prices.tonto');
    writeFileSync(file, 'ontology prices axioms rules\nkind Item { price: number }');
    writeFileSync(join(root, 'rules.axioms'), 'axioms rules of prices\ncontext Item { invariant positive: price * 2 > 0 }');
    const session = new TontoSession({ workspace: root });
    const result = await session.prove([file], { queries: ['all i: Item | i.price > 0', 'all i: Item | i.price > 1'], seconds: 4 });
    const [proved, refuted] = result.ontologies[0].claims;
    expect(proved).toMatchObject({ verdict: 'proved', solver: 'z3-wasm' });
    expect(proved.uses.some(u => u.label.includes('positive'))).toBe(true);
    expect(refuted).toMatchObject({ verdict: 'refuted', solver: 'z3-wasm', state: expect.stringContaining('price =') });
    const replay = await session.evaluateState({ source: refuted.state!, queries: [refuted.name] });
    expect(replay.answers.map(a => a.result)).toEqual(['false']);
    expect(result.ontologies[0].missingProvers).not.toContain('Z3');
    expect(readFileSync(join(solver!.worker, '..', 'THIRD-PARTY-NOTICES.txt'), 'utf8')).toContain('z3-solver@5.5.0');
});
