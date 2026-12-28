// Reproducible solver-bundling study. Installs nothing and changes no runtime.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { resolveAxioms, evaluateState } from '../../../packages/language/out/state/evaluate.js';
import { claimsOf, questionOf } from '../../../packages/language/out/state/questions.js';
import { coreOf, obligation } from '../../../packages/language/out/state/cvc5.js';
import { proofBy, situationBy } from '../../../packages/language/out/state/smt.js';
import { Situation } from '../../../packages/language/out/state/situation.js';

const here = dirname(fileURLToPath(import.meta.url));
assert.equal(process.argv.length, 5, 'Give the installed z3-solver directory, extracted cvc5-Wasm directory and result directory.');
const [z3, cvc, destination] = process.argv.slice(2).map(x => resolve(x));
assert(z3 && cvc && destination, 'Give the installed z3-solver directory, extracted cvc5-Wasm directory and result directory.');
mkdirSync(destination, { recursive: true });
const worker = join(here, 'wasm-worker.cjs'), results = [];
const asset = path => ({ bytes: statSync(path).size, gzip: gzipSync(readFileSync(path)).length });
const assets = { z3Wasm: asset(join(z3, 'build/z3-built.wasm')), z3Glue: asset(join(z3, 'build/z3-built.js')), cvcWasm: asset(join(cvc, 'cvc5.wasm')), cvcGlue: asset(join(cvc, 'cvc5.js')) };
function run(engine, script, repeats = 1) {
    const p = spawnSync(process.execPath, [worker, engine, engine === 'z3' ? z3 : cvc, script, String(repeats)], { encoding: 'utf8', timeout: 8000, maxBuffer: 8 * 1024 * 1024 });
    assert.equal(p.status, 0, p.stderr || String(p.error));
    return JSON.parse(p.stdout);
}
const read = p => readFileSync(join(here, '..', p), 'utf8');
const total = '#AdministrativeDivision.instances = #RegionalType.instances.instances + #IntermediateType.instances.instances + #MunicipalType.instances.instances';
const requests = [
    ['divisions', { ontology: read('divisions/divisions.tonto'), axioms: read('divisions/hierarchy.axioms'), queries: [total, 'all d: AdministrativeDivision | #d.parent+ <= 2'] }],
    ['sets', { ontology: read('structures/sets.tonto'), axioms: read('structures/membership.axioms') }],
    ['transport', { ontology: read('transport/transport.tonto'), queries: ['VehicleType.instances.instances = Vehicle.instances'] }],
    ['arithmetic', { ontology: 'ontology prices\nkind Item { price: number }', axioms: 'axioms rules of prices\ncontext Item { invariant positive: price * 2 > 0 }', queries: ['all i: Item | i.price > 0'] }]
];
for (const [name, request] of requests) {
    const { theory, found } = await resolveAxioms(request);
    assert.deepEqual(found.diagnostics, []);
    const claims = claimsOf(theory).filter(c => name !== 'sets' || c.name === 'Numeral.next');
    for (const [i, claim] of claims.entries()) {
        const p = questionOf(theory, claim).problem, z = proofBy(p.text, p.singles, true);
        const file = join(destination, name + i + '-z3.smt2');
        writeFileSync(file, z.write(1500));
        const solved = run('z3', file);
        const interpreted = z.read(solved.output);
        const entry = { name: name + i, query: claim.name, z3: solved, interpreted };
        const native = spawnSync(process.env.Z3 ?? 'z3', ['-in', '-smt2'], { input: z.write(1500), encoding: 'utf8', timeout: 5000 });
        entry.nativeZ3 = native.error ? String(native.error) : z.read(native.stdout);
        const o = obligation(theory, claim.axiom);
        if (o) {
            const cf = join(destination, name + i + '-cvc5.smt2');
            writeFileSync(cf, o.text.replace('(set-logic ALL)', '(set-logic ALL)\n(set-option :tlimit-per 1500)'));
            entry.cvc = run('cvc5-web-shim', cf);
            assert.match(entry.cvc.output, /^(unsat|sat|unknown)\b/);
            entry.cvcCore = coreOf(entry.cvc.output, o);
            if (entry.cvc.output.startsWith('unsat')) assert(entry.cvcCore?.includes('goal'));
            const nc = spawnSync(process.env.CVC5 ?? 'cvc5', ['--dump-unsat-cores', cf], { encoding: 'utf8', timeout: 5000 });
            entry.nativeCvc = nc.error ? String(nc.error) : nc.stdout;
        }
        results.push(entry);
    }
}
// A numeric counterexample must survive the existing model reader and evaluator.
const request = { ...requests.at(-1)[1], queries: ['all i: Item | i.price > 1'] };
const { theory } = await resolveAxioms(request), p = questionOf(theory, claimsOf(theory)[0]).problem;
const asked = situationBy(p.numeric.text, p.numeric.singles);
const file = join(destination, 'counterexample.smt2');
writeFileSync(file, asked.write(1500));
const found = run('z3', file), model = asked.read(found.output);
assert(model.op === 'model' && model.output);
const state = new Situation(theory, p.numeric.names, model.output).write('state Counterexample of prices', '');
writeFileSync(join(destination, 'Counterexample.state'), state);
const checked = await evaluateState({ ...request, state });
assert.deepEqual(checked.diagnostics, []);
assert.equal(checked.answers[0].result, 'false');
results.push({ name: 'replay', z3: found, state, answers: checked.answers });
// Warm checks reuse one module, but create a fresh context for each problem.
writeFileSync(join(destination, 'warm.smt2'), '(declare-const x Int)\n(assert (> x 0))\n(assert (< x 0))\n(check-sat)\n');
const warm = run('z3', join(destination, 'warm.smt2'), 20);
// Cancel during a hard check. The host must not depend on cooperative timeout.
const names = Array.from({ length: 40 }, (_, i) => 'p' + i), hard = join(destination, 'hard.smt2');
writeFileSync(hard, names.map(n => `(declare-const ${n} Int)\n(assert (and (>= ${n} 0) (< ${n} 39)))`).join('\n') + `\n(assert (distinct ${names.join(' ')}))\n(check-sat)\n`);
const cancellation = await new Promise((resolveCancel, reject) => {
    const child = spawn(process.execPath, [worker, 'z3', z3, hard], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let sent, heartbeat = 0;
    const tick = setInterval(() => heartbeat++, 10), limit = setTimeout(() => { child.kill('SIGKILL'); reject(Error('Cancellation child did not initialize')); }, 5000);
    child.once('error', reject);
    child.once('message', () => setTimeout(() => { sent = performance.now(); child.kill('SIGKILL'); }, 100));
    child.once('exit', (code, signal) => {
        clearTimeout(limit); clearInterval(tick);
        assert(sent && signal === 'SIGKILL');
        resolveCancel({ code, signal, delay: performance.now() - sent, heartbeat });
    });
});
const report = { runtime: process.version, platform: process.platform, architecture: process.arch, z3Package: JSON.parse(readFileSync(join(z3, 'package.json'))).version, assets, results, warm, cancellation };
writeFileSync(join(destination, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ assets, cases: results.map(r => ({ name: r.name, z3: r.interpreted?.op ?? 'replayed', cvc: r.cvc?.output.split('\n')[0] })), cancellation }, null, 2));
