import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z3Directory } from './solver-assets.js';

export interface WasmSolver { readonly kind: 'wasm'; readonly worker: string; readonly version: string }
export type Z3Solver = string | WasmSolver;

/** Discovery reads metadata only. No solver is loaded during activation. */
export function bundledZ3(environment: NodeJS.ProcessEnv = process.env): WasmSolver | undefined {
    if (environment.TONTO_Z3_WASM === '0') return;
    try {
        const worker = join(z3Directory, 'worker.cjs');
        if (!['worker.cjs', 'package.json', 'z3-built.js', 'z3-built.wasm'].every(file => existsSync(join(z3Directory, file)))) return;
        const { version } = JSON.parse(readFileSync(join(z3Directory, 'version.json'), 'utf8')) as { version?: string };
        return typeof version === 'string' ? { kind: 'wasm', worker, version } : undefined;
    } catch { return undefined; }
}

interface Job {
    id: number;
    script: string;
    onSat?: string;
    signal: AbortSignal;
    resolve(output: string): void;
    timer: ReturnType<typeof setTimeout>;
    abort(): void;
}

/** One module at a time, with deadlines covering startup and queueing too. */
export class WasmZ3 {
    private child?: ChildProcess;
    private active?: Job;
    private readonly queue: Job[] = [];
    private nextId = 0;
    private idle?: ReturnType<typeof setTimeout>;
    constructor(private readonly worker: string, private readonly idleMilliseconds = 5000, private readonly maxRss = 512 * 1024 * 1024) {}

    get pid(): number | undefined { return this.child?.pid; }

    run(script: string, milliseconds: number, signal: AbortSignal, onSat?: string): Promise<string> {
        if (signal.aborted || milliseconds <= 0 || script.length + (onSat?.length ?? 0) > 8 * 1024 * 1024) return Promise.resolve('');
        return new Promise(resolve => {
            const job: Job = { id: this.nextId++, script, onSat, signal, resolve, timer: setTimeout(() => cancel(), milliseconds), abort: () => cancel() };
            const cancel = () => {
                if (this.active === job) this.stop();
                this.finish(job, '');
            };
            signal.addEventListener('abort', job.abort, { once: true });
            this.queue.push(job);
            this.drain();
        });
    }

    private finish(job: Job, output: string): void {
        const at = this.queue.indexOf(job);
        if (at < 0 && this.active !== job) return;
        if (at >= 0) this.queue.splice(at, 1);
        if (this.active === job) this.active = undefined;
        clearTimeout(job.timer);
        job.signal.removeEventListener('abort', job.abort);
        job.resolve(job.signal.aborted ? '' : output);
        this.drain();
    }

    private drain(): void {
        if (this.active) return;
        clearTimeout(this.idle);
        const job = this.queue.shift();
        if (!job) {
            this.child?.unref();
            this.child?.channel?.unref();
            this.idle = setTimeout(() => this.retire(), this.idleMilliseconds);
            this.idle.unref();
            return;
        }
        this.active = job;
        try {
            if (!this.child) this.launch();
            this.child!.ref();
            this.child!.channel?.ref();
            this.child!.send({ id: job.id, script: job.script, onSat: job.onSat }, error => {
                if (error && this.active === job) { this.stop(); this.finish(job, ''); }
            });
        } catch { this.stop(); this.finish(job, ''); }
    }

    private launch(): void {
        const child = fork(this.worker, [], { execArgv: [], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        this.child = child;
        const died = () => {
            if (this.child !== child) return;
            this.child = undefined;
            const job = this.active;
            if (job) this.finish(job, '');
        };
        child.once('error', died);
        child.once('exit', died);
        child.on('message', (message: unknown) => {
            if (this.child !== child) return;
            const answer = message as { id?: number; output?: unknown; rss?: number }, job = this.active;
            if (!job || answer.id !== job.id) return;
            const output = typeof answer.output === 'string' && answer.output.length <= 8 * 1024 * 1024 ? answer.output : '';
            if (typeof answer.rss !== 'number' || answer.rss > this.maxRss) this.stop();
            this.finish(job, output);
        });
    }

    private retire(): void {
        const child = this.child;
        this.child = undefined;
        if (!child) return;
        // Disconnect asks the worker to clean up Emscripten threads normally.
        if (child.connected) child.disconnect();
        const deadline = setTimeout(() => child.kill('SIGKILL'), 1000);
        deadline.unref();
        child.once('exit', () => clearTimeout(deadline));
    }

    private stop(): void {
        clearTimeout(this.idle);
        const child = this.child;
        this.child = undefined;
        child?.kill('SIGKILL');
    }

    dispose(): void {
        this.stop();
        const jobs = [...this.queue, ...this.active ? [this.active] : []];
        this.queue.length = 0;
        this.active = undefined;
        for (const job of jobs) {
            clearTimeout(job.timer); job.signal.removeEventListener('abort', job.abort); job.resolve('');
        }
    }
}

const pools = new Map<string, WasmZ3>();
export function wasmOutput(solver: WasmSolver, script: string, milliseconds: number, signal: AbortSignal, onSat?: string): Promise<string> {
    if (!pools.has(solver.worker)) pools.set(solver.worker, new WasmZ3(solver.worker));
    return pools.get(solver.worker)!.run(script, milliseconds, signal, onSat);
}
export function stopWasm(): void { for (const pool of pools.values()) pool.dispose(); pools.clear(); }
process.once('exit', stopWasm);
