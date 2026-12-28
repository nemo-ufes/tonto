// Isolated experiments for docs/wasm-solvers.md. No Tonto runtime imports.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const [engine, library, input] = process.argv.slice(2);
const script = fs.readFileSync(input, 'utf8');
const start = performance.now(), baseline = process.memoryUsage().rss;
const result = { engine, baselineRss: baseline };
const finish = () => process.stdout.write(JSON.stringify({ ...result, rss: process.memoryUsage().rss, elapsed: performance.now() - start }) + '\n');
if (engine === 'z3') {
    (async () => {
        const { init, killThreads } = require(path.resolve(library));
        const api = await init();
        result.initialization = performance.now() - start;
        result.version = api.Z3.get_full_version();
        const cfg = api.Z3.mk_config();
        result.samples = [];
        try {
            for (let i = 0; i < Number(process.argv[5] ?? 1); i++) {
                const context = api.Z3.mk_context(cfg), began = performance.now();
                process.send?.({ ready: true });
                try { result.output = await api.Z3.eval_smtlib2_string(context, script); }
                finally { api.Z3.del_context(context); }
                result.samples.push({ solve: performance.now() - began, rss: process.memoryUsage().rss });
            }
            result.solve = result.samples[0].solve;
        } finally {
            api.Z3.del_config(cfg);
            await killThreads(api.em);
        }
        finish();
    })().catch(error => { result.error = String(error); finish(); process.exitCode = 1; });
} else if (engine === 'cvc5-web-shim') {
    // The official 1.5.0 loader targets window only. This shim tests its
    // kernel without modifying the release. It is not a supported Node API.
    const bytes = Buffer.from(script), messages = [], warnings = [];
    let offset = 0, began;
    const wasm = new WebAssembly.Module(fs.readFileSync(path.join(library, 'cvc5.wasm')));
    const context = vm.createContext({
        window: {}, console: { log: x => messages.push(String(x)), error: x => warnings.push(String(x)) },
        WebAssembly, TextDecoder, TextEncoder, setTimeout, clearTimeout, URL, performance,
        Module: {
            arguments: ['--lang=smt2', '--dump-unsat-cores', '--dump-models'],
            stdin: () => offset < bytes.length ? bytes[offset++] : null,
            print: x => messages.push(String(x)), printErr: x => warnings.push(String(x)),
            onRuntimeInitialized: () => { began = performance.now(); result.initialization = began - start; },
            instantiateWasm: (imports, receive) => {
                const instance = new WebAssembly.Instance(wasm, imports);
                receive(instance);
                return instance.exports;
            }
        }
    });
    process.once('beforeExit', () => {
        result.output = messages.join('\n') + '\n';
        result.warnings = warnings;
        result.solve = performance.now() - began;
        finish();
    });
    vm.runInContext(fs.readFileSync(path.join(library, 'cvc5.js'), 'utf8'), context, { filename: 'cvc5.js' });
} else throw Error('Unknown study engine ' + engine);
