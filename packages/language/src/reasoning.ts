import { bundledZ3 } from './z3-wasm.js';
import { execFile } from 'node:child_process';
import { findCvc5, findZ3, optionalVampire } from './prove.js';

export interface ReasoningEngine {
    name: string;
    path?: string;
    version?: string;
    problem?: string;
    bundled?: boolean;
    tasks: string;
    installation: string;
}
export interface ReasoningCapabilities { engines: ReasoningEngine[]; builtIn: string[] }

/** Inspect the programs visible to the language server, including overrides. */
export async function reasoningCapabilities(environment: NodeJS.ProcessEnv = process.env): Promise<ReasoningCapabilities> {
    const specifications = [
        { name: 'Vampire', find: optionalVampire, tasks: 'First-order proofs and finite model search', installation: 'https://vprover.github.io' },
        { name: 'Z3', find: findZ3, tasks: 'Arithmetic proofs and candidate models, plus first-order fallback', installation: 'https://github.com/Z3Prover/z3' },
        { name: 'cvc5', find: findCvc5, tasks: 'Finite sets, cardinalities and supported relation proofs', installation: 'https://cvc5.github.io' }
    ];
    const engines = await Promise.all(specifications.map(async ({ find, ...engine }): Promise<ReasoningEngine> => {
        const path = find(environment);
        if (!path) return { ...engine, problem: environment[engine.name.toUpperCase()] ? `The ${engine.name.toUpperCase()} override does not name an executable.` : 'Executable not found.' };
        return new Promise(resolve => execFile(path, ['--version'], { timeout: 3000, maxBuffer: 65536 }, (error, stdout) => {
            const version = stdout.trim().split('\n')[0];
            resolve({ ...engine, path, ...error ? { problem: error.message } : version ? { version } : { problem: 'The program returned no version.' } });
        }).stdin?.end());
    }));
    const wasm = bundledZ3(environment);
    engines.push({ name: 'Bundled Z3 WASM', bundled: true, tasks: 'Lazy fallback for arithmetic and first-order problems. Loaded only for a proof request.',
        installation: 'Included with Tonto', ...wasm ? { path: wasm.worker, version: wasm.version } : {
            problem: environment.TONTO_Z3_WASM === '0' ? 'Disabled by TONTO_Z3_WASM=0.' : 'Bundled assets are unavailable.' } });
    return { engines, builtIn: ['Structural validation and local emptiness and redundancy checks', 'Evaluation of saved states, including consistency witnesses and counterexamples', 'Reuse of applicable cached proofs and rechecked counterexamples'] };
}
