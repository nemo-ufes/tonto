// Runs only in an isolated Node process. The loader and WASM remain sidecars.
import { init, killThreads } from 'z3-solver';

type Api = Awaited<ReturnType<typeof init>>;
let api: Api | undefined;
/** The check that is running, which can be interrupted from here since the solver has a thread of its own. */
let current: { id: number; context: ReturnType<Api['Z3']['mk_context']>; isCanceled?: boolean } | undefined;

/** What the module offers for its memory, which its types leave out. */
interface Memory {
    readonly HEAPU8: Uint8Array;
    _malloc(size: number): number;
    _free(pointer: number): void;
    UTF8ToString(pointer: number, most: number): string;
    async_call(start: (...args: number[]) => void, ...args: number[]): Promise<string>;
    readonly _async_Z3_eval_smtlib2_string: (context: number, script: number) => void;
}

/**
 * Has a script checked by the thread of the solver. `Z3.eval_smtlib2_string` passes the text on the stack and takes it from there
 * before that thread has read it. On a busy computer the solver then reads something else, so here the text stays until the end.
 */
async function check(em: Memory, context: ReturnType<Api['Z3']['mk_context']>, script: string): Promise<string> {
    const text = Buffer.from(`${script}\0`, 'utf8'), pointer = em._malloc(text.length);
    if (!pointer) return '';
    try {
        // The thread can have enlarged the memory. Reading from it is what brings the view of it up to date.
        em.UTF8ToString(pointer, 0);
        em.HEAPU8.set(text, pointer);
        return await em.async_call(em._async_Z3_eval_smtlib2_string, context as unknown as number, pointer);
    } finally {
        em._free(pointer);
    }
}

async function evaluate({ Z3, em }: Api, id: number, script: string, onSat?: string): Promise<string> {
    const memory = em as Memory, cfg = Z3.mk_config(), context = Z3.mk_context(cfg), own = current = { id, context } as NonNullable<typeof current>;
    try {
        let output = await check(memory, context, script);
        if (typeof onSat === 'string' && !own.isCanceled && !/^\s*\(error\b/m.test(output)) {
            if (output.trim() === 'sat' && onSat) output += await check(memory, context, onSat);
            if (output.trim() === 'unknown') output += await check(memory, context, '(get-info :reason-unknown)');
        }
        return own.isCanceled || /^\s*\(error\b/m.test(output) ? '' : output;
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
