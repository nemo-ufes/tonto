import type { FiniteZ3 } from './state/finite-z3.js';
import { expressionsOf } from './state/smt.js';
import type { FiniteModel } from './state/situation.js';
import { wasmPool, type WasmSolver } from './z3-wasm.js';

export interface ExploredModel {
    readonly model: FiniteModel;
    /** Invalid states block only this assignment. A validated projection can rule out its other completions. */
    readonly exclude: (projected: boolean) => void;
}

export class Z3Exploration {
    private readonly blockers: string[] = [];

    constructor(private readonly solver: WasmSolver, private readonly problem: FiniteZ3) {}

    async next(signal: AbortSignal, deadline: number): Promise<ExploredModel | undefined> {
        const { bits, script } = this.problem, time = Math.max(1, Math.floor(deadline - performance.now()));
        const problem = [`(set-option :timeout ${time})`, script, ...this.blockers, '(check-sat)'].join('\n');
        const output = await wasmPool(this.solver).run(problem, time, signal, { onSat: bits.length ? `(get-value (${bits.join(' ')}))` : '', until: deadline });
        signal.throwIfAborted();
        if (output.startsWith('unsat')) return undefined;
        if (/\btimeout\b/i.test(output) || performance.now() >= deadline - 1) throw new DOMException('The Z3 search ran out of time.', 'TimeoutError');
        if (output.startsWith('unknown')) throw new Error(`Bundled Z3 could not decide this search. ${output.split('\n')[1] ?? ''}`.trim());
        if (!output.startsWith('sat')) throw new Error('Bundled Z3 did not return a result. Try a smaller scope or use Alloy.');
        const values = new Map<string, boolean>(), [, answer] = expressionsOf(output);
        if (Array.isArray(answer)) for (const entry of answer) {
            if (Array.isArray(entry) && typeof entry[0] === 'string' && (entry[1] === 'true' || entry[1] === 'false')) values.set(entry[0], entry[1] === 'true');
        }
        if (bits.some(bit => !values.has(bit))) throw new Error('Bundled Z3 did not return all the facts of its instance.');
        return { model: this.problem.model(values), exclude: projected => this.blockers.push(this.problem.blocker(values, projected)) };
    }
}
