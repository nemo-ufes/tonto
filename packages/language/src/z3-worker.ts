// Runs only in an isolated Node process. The loader and WASM remain sidecars.
import { init, killThreads } from 'z3-solver';

let api: Awaited<ReturnType<typeof init>> | undefined;
let busy = false;
const shutdown = async () => {
    if (api) await killThreads(api.em).catch(() => {});
    process.exit(0);
};
process.once('disconnect', () => { void shutdown(); });
process.on('message', async (message: unknown) => {
    const request = message as { id?: number; script?: string; onSat?: string };
    if (busy || !Number.isSafeInteger(request.id) || typeof request.script !== 'string') return;
    busy = true;
    let output = '';
    try {
        api ??= await init();
        api.Z3.global_param_set('memory_max_size', '512');
        const cfg = api.Z3.mk_config(), context = api.Z3.mk_context(cfg);
        try {
            output = await api.Z3.eval_smtlib2_string(context, request.script);
            if (typeof request.onSat === 'string' && !/^\s*\(error\b/m.test(output)) {
                if (output.trim() === 'sat' && request.onSat) output += await api.Z3.eval_smtlib2_string(context, request.onSat);
                if (output.trim() === 'unknown') output += await api.Z3.eval_smtlib2_string(context, '(get-info :reason-unknown)');
            }
        }
        finally { api.Z3.del_context(context); api.Z3.del_config(cfg); }
        if (/^\s*\(error\b/m.test(output)) output = '';
    } catch {
        // A partial output from a failed evaluation is never an answer.
    }
    busy = false;
    if (process.connected) process.send?.({ id: request.id, output: output.length <= 8 * 1024 * 1024 ? output : '', rss: process.memoryUsage().rss });
});
