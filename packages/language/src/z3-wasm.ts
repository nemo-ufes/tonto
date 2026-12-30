import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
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

/** What a check needs besides its text and its time. */
export interface CheckOptions {
    /** What to ask the solver next if there is a model. */
    readonly onSat?: string;
    /** When whoever asked no longer waits, by the clock of `performance.now()`. */
    readonly until?: number;
    /** Learns when the check begins for how many milliseconds it had to wait for a process. */
    readonly started?: (waited: number) => void;
}

interface Job {
    readonly id: number;
    readonly script: string;
    readonly milliseconds: number;
    readonly since: number;
    readonly options: CheckOptions;
    /** Answers whoever asked, once. */
    finish(output: string): void;
    /** Ends it with no answer. */
    readonly cancel: () => void;
    late?: ReturnType<typeof setTimeout>;
}

/** How many milliseconds a process has to load the solver, after which it is taken to be broken. */
const STARTUP = 20_000;
/** How many milliseconds a check that was canceled has to end by itself. It mostly takes less than ten, and a new process many more. */
const GRACE = 500;

/** A process with one module, which can do one check at a time. */
class Worker {
    readonly child: ChildProcess;
    isReady = false;
    job?: Job;
    /** Ends the process if it does not get ready, or does not let go of a check. */
    watch?: ReturnType<typeof setTimeout>;

    constructor(file: string) {
        this.child = fork(file, [], { execArgv: [], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    }

    /** Whether this process keeps the one that asks from ending. */
    hold(isNeeded: boolean): void {
        const { child } = this;
        if (isNeeded) { child.ref(); child.channel?.ref(); } else { child.unref(); child.channel?.unref(); }
    }
}

/**
 * A few processes, started when there is something to check. The time of a check begins when a process has it,
 * so neither loading the solver nor waiting for others takes any of it.
 */
export class WasmZ3 {
    private readonly workers = new Set<Worker>();
    private queue: Job[] = [];
    private expecting: ((isReady: boolean) => void)[] = [];
    private nextId = 0;
    private idle?: ReturnType<typeof setTimeout>;
    /** How many processes there can be. */
    private room: number;

    constructor(private readonly file: string, private readonly idleMilliseconds = 5000, private readonly maxRss = 512 * 1024 * 1024, size = 1) { this.room = size; }

    get pids(): number[] { return [...this.workers].flatMap(({ child }) => child.pid ?? []); }

    /** Whether a check could begin without waiting for the solver to load. */
    get isWarm(): boolean { return [...this.workers].some(worker => worker.isReady); }

    /** Load the solver if that is still to be done. False if it cannot be, or if nobody waits any longer. */
    ready(signal: AbortSignal, until = Infinity): Promise<boolean> {
        if (signal.aborted) return Promise.resolve(false);
        if (this.isWarm) return Promise.resolve(true);
        return new Promise(resolve => {
            const late = until < Infinity ? setTimeout(() => stop(), until - performance.now()) : undefined;
            const done = (isReady: boolean) => { clearTimeout(late); signal.removeEventListener('abort', stop); resolve(isReady); };
            const stop = () => { this.expecting = this.expecting.filter(one => one !== done); done(false); this.next(); };
            signal.addEventListener('abort', stop, { once: true });
            this.expecting.push(done);
            this.next();
        });
    }

    run(script: string, milliseconds: number, signal: AbortSignal, options: CheckOptions = {}): Promise<string> {
        if (signal.aborted || milliseconds <= 0 || script.length + (options.onSat?.length ?? 0) > 8 * 1024 * 1024) return Promise.resolve('');
        const since = performance.now(), { until = Infinity } = options;
        if (until <= since) return Promise.resolve('');
        return new Promise(resolve => {
            const job: Job = {
                id: this.nextId++, script, milliseconds, since, options,
                finish: output => { clearTimeout(job.late); signal.removeEventListener('abort', job.cancel); resolve(signal.aborted ? '' : output); },
                cancel: () => { job.finish(''); this.drop(job); }
            };
            if (until < Infinity) job.late = setTimeout(job.cancel, until - since);
            signal.addEventListener('abort', job.cancel, { once: true });
            this.queue.push(job);
            this.next();
        });
    }

    /** Nobody waits for this check any longer. One that is running is interrupted, so that the process stays for the next. */
    private drop(job: Job): void {
        this.queue = this.queue.filter(one => one !== job);
        const worker = [...this.workers].find(one => one.job === job);
        if (worker) {
            worker.watch = setTimeout(() => this.stop(worker), GRACE);
            worker.child.send({ cancel: job.id }, error => { if (error) this.stop(worker); });
        }
        this.next();
    }

    /** Give each check to a process that is free, and start another where there are more checks. */
    private next(): void {
        clearTimeout(this.idle);
        for (const worker of this.workers) if (worker.isReady && !worker.job && this.queue.length) this.begin(worker, this.queue.shift()!);
        // Whoever expects the solver has more than one check for it.
        const wanted = Math.max(this.queue.length, this.expecting.length && 3), starting = [...this.workers].filter(worker => !worker.isReady).length;
        for (let more = wanted - starting; more > 0 && this.workers.size < this.room; more--) this.launch();
        const isNeeded = wanted > 0;
        for (const worker of this.workers) worker.hold(!!worker.job || isNeeded && !worker.isReady);
        if (isNeeded || [...this.workers].some(worker => worker.job)) return;
        this.idle = setTimeout(() => [...this.workers].forEach(worker => this.retire(worker)), this.idleMilliseconds);
        this.idle.unref();
    }

    private begin(worker: Worker, job: Job): void {
        const { id, script, milliseconds, since, options: { onSat, started, until = Infinity } } = job, now = performance.now();
        worker.job = job;
        clearTimeout(job.late);
        job.late = setTimeout(job.cancel, Math.min(milliseconds, until - now));
        started?.(now - since);
        worker.child.send({ id, script, onSat }, error => { if (error) this.stop(worker); });
    }

    private launch(): void {
        const worker = new Worker(this.file), { child } = worker;
        this.workers.add(worker);
        worker.watch = setTimeout(() => this.stop(worker), STARTUP);
        worker.watch.unref();
        child.once('error', () => this.stop(worker));
        child.once('exit', () => this.stop(worker));
        child.on('message', (message: unknown) => {
            if (!this.workers.has(worker)) return;
            const { isReady, id, output, rss } = message as { isReady?: boolean; id?: number; output?: unknown; rss?: number }, { job } = worker;
            if (isReady) {
                worker.isReady = true;
                this.expecting.splice(0).forEach(done => done(true));
            } else {
                if (!job || id !== job.id) return;
                worker.job = undefined;
                job.finish(typeof output === 'string' && output.length <= 8 * 1024 * 1024 ? output : '');
            }
            clearTimeout(worker.watch);
            if (!isReady && (typeof rss !== 'number' || rss > this.maxRss)) this.stop(worker); else this.next();
        });
    }

    private retire(worker: Worker): void {
        const { child } = worker;
        this.workers.delete(worker);
        clearTimeout(worker.watch);
        // Disconnect asks the worker to clean up Emscripten threads normally.
        if (child.connected) child.disconnect();
        const deadline = setTimeout(() => child.kill('SIGKILL'), 1000);
        deadline.unref();
        child.once('exit', () => clearTimeout(deadline));
    }

    /** End a process, also after it has ended by itself. The check that it had has no answer. */
    private stop(worker: Worker): void {
        if (!this.workers.delete(worker)) return;
        clearTimeout(worker.watch);
        worker.child.kill('SIGKILL');
        worker.job?.finish('');
        if (!worker.isReady) {
            // Another process would not load the solver either, so those that are there have to do.
            this.room = Math.max(1, this.workers.size);
            if (!this.isWarm) {
                this.queue.splice(0).forEach(job => job.finish(''));
                this.expecting.splice(0).forEach(done => done(false));
            }
        }
        this.next();
    }

    dispose(): void {
        const jobs = this.queue.splice(0), expecting = this.expecting.splice(0);
        for (const worker of [...this.workers]) this.stop(worker);
        clearTimeout(this.idle);
        jobs.forEach(job => job.finish(''));
        expecting.forEach(done => done(false));
    }
}

/** A question has use for three at a time: two for a proof and one for a situation. There are not many more, since each takes some 200 MB. */
const SIZE = Math.max(3, Math.min(4, availableParallelism() >> 2));
const pools = new Map<string, WasmZ3>();
/** The processes that all who ask the bundled solver share. */
export function wasmPool({ worker }: WasmSolver): WasmZ3 {
    const pool = pools.get(worker) ?? new WasmZ3(worker, undefined, undefined, SIZE);
    pools.set(worker, pool);
    return pool;
}
export function stopWasm(): void { for (const pool of pools.values()) pool.dispose(); pools.clear(); }
process.once('exit', stopWasm);
