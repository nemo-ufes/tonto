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

/** Inspect the programs visible to the current Tonto host, including overrides. */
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
    engines.push({ name: 'Bundled Z3 WASM', bundled: true, tasks: 'On-demand solver for bounded state exploration and fallback for arithmetic and first-order proofs',
        installation: 'Included with Tonto', ...wasm ? { path: wasm.worker, version: wasm.version } : {
            problem: environment.TONTO_Z3_WASM === '0' ? 'Disabled by TONTO_Z3_WASM=0.' : 'Bundled assets are unavailable.' } });
    return { engines, builtIn: ['Structural validation and local emptiness and redundancy checks', 'Evaluation of saved states, including consistency witnesses and counterexamples', 'Reuse of applicable cached proofs and rechecked counterexamples'] };
}

export function renderReasoningCapabilities({ engines, builtIn }: ReasoningCapabilities): string {
    const descriptions = engines.map(engine => [
        `${engine.name} — ${engine.problem ?? engine.version ?? 'Available'}`,
        engine.path && `${engine.bundled ? 'Worker' : 'Executable'} ${engine.path}`,
        engine.tasks,
        `${engine.bundled ? 'Distribution' : 'Installation'} ${engine.installation}`
    ].filter(Boolean).join('\n'));
    return [
        'Reasoning capabilities',
        ...descriptions,
        ['Always available', ...builtIn].join('\n'),
        'Set VAMPIRE, Z3 or CVC5 to an executable path in the environment before starting the Tonto host.'
    ].join('\n\n');
}
