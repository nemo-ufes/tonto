// Runs only in an isolated Node process. The loader and WASM remain sidecars.
import { init, killThreads } from 'z3-solver';

type Api = Awaited<ReturnType<typeof init>>;
let api: Api | undefined;
/** The check that is running, which can be interrupted from here since the solver has a thread of its own. */
let current: { id: number; context: ReturnType<Api['Z3']['mk_context']>; isCanceled?: boolean } | undefined;

async function evaluate({ Z3 }: Api, id: number, script: string, onSat?: string): Promise<string> {
    const cfg = Z3.mk_config(), context = Z3.mk_context(cfg), check = current = { id, context } as NonNullable<typeof current>;
    try {
        let output = await Z3.eval_smtlib2_string(context, script);
        if (typeof onSat === 'string' && !check.isCanceled && !/^\s*\(error\b/m.test(output)) {
            if (output.trim() === 'sat' && onSat) output += await Z3.eval_smtlib2_string(context, onSat);
            if (output.trim() === 'unknown') output += await Z3.eval_smtlib2_string(context, '(get-info :reason-unknown)');
        }
        return check.isCanceled || /^\s*\(error\b/m.test(output) ? '' : output;
    } catch {
        // A partial output from a failed evaluation is never an answer.
        return '';
    } finally {
        current = undefined;
        Z3.del_context(context);
        Z3.del_config(cfg);
    }
}

process.once('disconnect', () => {
    void (async () => {
        if (api) await killThreads(api.em).catch(() => {});
        process.exit(0);
    })();
});
process.on('message', async (message: unknown) => {
    const { id, script, onSat, cancel } = message as { id?: number; script?: string; onSat?: string; cancel?: number };
    if (current && cancel === current.id) {
        current.isCanceled = true;
        api!.Z3.interrupt(current.context);
        return;
    }
    if (!api || current || !Number.isSafeInteger(id) || typeof script !== 'string') return;
    const output = await evaluate(api, id!, script, onSat);
    if (process.connected) process.send?.({ id, output: output.length <= 8 * 1024 * 1024 ? output : '', rss: process.memoryUsage().rss });
});
init().then(async loaded => {
    loaded.Z3.global_param_set('memory_max_size', '512');
    // The first check also starts the thread of the solver, which takes as long as loading it.
    await evaluate(loaded, -1, '(check-sat)');
    api = loaded;
    if (process.connected) process.send?.({ isReady: true });
}).catch(() => process.exit(1));
