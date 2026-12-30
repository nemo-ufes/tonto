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
const pool = (idle = 5000, rss?: number, size?: number, file = solver!.worker) => { const p = new WasmZ3(file, idle, rss, size); pools.push(p); return p; };
/** A process that does what a test wrote before, or instead of, what the real one does. */
const pretend = (program: string) => { const file = join(mkdtempSync(join(tmpdir(), 'tonto-worker-')), 'worker.cjs'); writeFileSync(file, program); return file; };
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
    expect(pool().pids).toEqual([]);
});

test('the shipped worker reuses a module, isolates contexts and releases idle threads', async () => {
    const p = pool(50);
    expect(await p.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    const [pid] = p.pids;
    expect(await p.run('(declare-const x Int)(assert (= x 5))(check-sat)(get-model)', 3000, signal())).toMatch(/^sat/);
    expect(p.pids).toEqual([pid]);
    await vi.waitFor(() => expect(p.pids).toEqual([]), { timeout: 2000 });
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 2500 });
});

test('aborting queued work leaves the active check intact', async () => {
    const p = pool(), a = p.run('(set-option :timeout 300)' + hard(), 4000, signal()), controller = new AbortController();
    const b = p.run(contradiction, 4000, controller.signal), { pids } = p;
    controller.abort();
    expect(await b).toBe('');
    expect(await a).toMatch(/^(unknown|unsat)/);
    expect(p.pids).toEqual(pids);
    expect(await p.run(contradiction, 3000, signal())).toMatch(/^unsat/);
});

test('cancellation interrupts a check, keeps the host responsive and leaves the process for the next', async () => {
    const p = pool(), controller = new AbortController();
    expect(await p.ready(signal())).toBe(true);
    let beats = 0;
    const heartbeat = setInterval(() => beats++, 10), { pids } = p, answer = p.run(hard(), 10000, controller.signal);
    await new Promise(resolve => setTimeout(resolve, 250));
    const start = performance.now(); controller.abort();
    expect(await answer).toBe('');
    expect(performance.now() - start).toBeLessThan(200);
    clearInterval(heartbeat);
    expect(beats).toBeGreaterThan(1);
    expect(await p.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    expect(p.pids).toEqual(pids);
});

test('a process that cannot be interrupted is ended, and another takes its place', async () => {
    const p = pool(5000, undefined, 1, pretend(`process.send({ isReady: true }); process.on('message', () => {}); process.on('disconnect', () => process.exit());`));
    expect(await p.ready(signal())).toBe(true);
    const [pid] = p.pids;
    expect(await p.run(contradiction, 50, signal())).toBe('');
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 });
    expect(await p.ready(signal())).toBe(true);
    expect(p.pids).not.toContain(pid);
});

test('neither loading the solver nor waiting for another check takes the time of one', async () => {
    const slow = pool(5000, undefined, 1, pretend(`setTimeout(() => require(${JSON.stringify(solver!.worker)}), 1500);`)), waited: number[] = [], started = (ms: number) => { waited.push(ms); };
    const answers = await Promise.all([slow.run('(set-option :timeout 300)' + hard(), 1000, signal(), { started }), slow.run(contradiction, 1000, signal(), { started })]);
    expect(answers[1]).toMatch(/^unsat/);
    expect(waited[0]).toBeGreaterThan(1400);
    expect(waited[1]).toBeGreaterThan(waited[0]);
});

test('whoever asks can say how long to wait for a process', async () => {
    const p = pool(5000, undefined, 1, pretend('setInterval(() => {}, 1000);')), start = performance.now(), until = start + 200;
    expect(await Promise.all([p.run(contradiction, 4000, signal(), { until }), p.ready(signal(), until)])).toEqual(['', false]);
    expect(performance.now() - start).toBeLessThan(2000);
});

test('a second process answers while the first is busy', async () => {
    const p = pool(5000, undefined, 2), controller = new AbortController(), long = p.run(hard(), 20000, controller.signal);
    expect(await p.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    expect(p.pids).toHaveLength(2);
    controller.abort();
    expect(await long).toBe('');
});

test('missing workers, parser errors and memory recycling settle no wrong claim', async () => {
    const p = pool();
    expect(await p.run('this is not SMT-LIB', 4000, signal())).toBe('');
    expect(await p.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    const missing = pool(5000, undefined, 2, '/nowhere/worker.cjs');
    expect(await Promise.all([missing.run(contradiction, 2000, signal()), missing.ready(signal())])).toEqual(['', false]);
    const small = pool(5000, 1);
    expect(await small.run(contradiction, 4000, signal())).toMatch(/^unsat/);
    expect(small.pids).toEqual([]);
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
