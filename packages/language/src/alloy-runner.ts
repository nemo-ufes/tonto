import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { alloySource } from './solver-assets.js';
import type { AlloyExploration } from './state/alloy.js';
import type { FiniteModel } from './state/situation.js';

const macJar = '/Applications/Alloy.app/Contents/Resources/org.alloytools.alloy.dist.jar';

export function alloyJar(configured?: string): string | undefined {
    return configured || process.env.ALLOY_JAR || (existsSync(macJar) ? macJar : undefined);
}

/** Reads Alloy's names directly so the export and the state writer share the same symbols. */
function readModel(lines: readonly string[], { names, scale }: AlloyExploration): FiniteModel {
    const elements = new Map<string, string[]>(), rows = new Map<string, string[][]>(), constants = new Map<string, string>(), numbers = new Map<string, string>();
    for (const line of lines) {
        const [kind, name, ...tuple] = line.split('\t');
        if (kind === 'sig') {
            const own = elements.get(name) ?? [];
            if (!own.length) elements.set(name, own);
            own.push(tuple[0]);
        } else if (kind === 'field') {
            const own = rows.get(name) ?? [];
            if (!own.length) rows.set(name, own);
            own.push(tuple);
            for (const atom of tuple) if (/^-?\d+$/.test(atom)) numbers.set(atom, `${atom}/${scale}`);
        }
    }
    for (const signature of [...names.entities.values(), ...[...names.constants.values()].flatMap(own => [...own.values()])]) {
        const atoms = elements.get(signature);
        if (atoms?.length === 1) constants.set(signature, atoms[0]);
    }
    // The Alloy export stores successor edges, and the state writer expects the whole order.
    for (const order of names.orders.values()) {
        const edges = new Map((rows.get(order) ?? []).map(([from, to]) => [from, to])), closure: string[][] = [];
        for (const start of edges.keys()) for (let to = edges.get(start); to !== undefined; to = edges.get(to)) closure.push([start, to]);
        rows.set(order, closure);
    }
    return { elements, rows, constants, numbers };
}

/** Owns one Java process, one cursor and the temporary export it reads. */
export class AlloyRunner {
    private readonly child: ChildProcessWithoutNullStreams;
    private readonly folder: string;
    private readonly lines: string[] = [];
    private pending?: { resolve: (model?: FiniteModel) => void; reject: (error: Error) => void };
    private stderr = '';
    private stopped = false;
    private problem?: Error;
    private exhausted = false;

    constructor(jar: string, private readonly exploration: AlloyExploration) {
        if (!isAbsolute(jar) || !existsSync(jar)) throw new Error(`The Alloy JAR was not found at ${jar}. Set Tonto: Alloy Jar to its absolute path.`);
        this.folder = mkdtempSync(join(tmpdir(), 'tonto-explore-'));
        try {
            const file = join(this.folder, 'ontology.als'), java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
            writeFileSync(file, exploration.text);
            this.child = spawn(java, ['-Xmx512m', '-cp', jar, alloySource, file], { cwd: this.folder });
        } catch (error) {
            rmSync(this.folder, { recursive: true, force: true });
            throw error;
        }
        this.child.stderr.setEncoding('utf8').on('data', (data: string) => { this.stderr = (this.stderr + data).slice(-8000); });
        this.child.on('error', error => this.fail(new Error(error.message.includes('ENOENT')
            ? 'Exploring with Alloy requires Java 11 or later on PATH or in JAVA_HOME.' : error.message)));
        this.child.stdin.on('error', error => this.fail(error));
        this.child.on('close', code => {
            if (!this.stopped && !this.exhausted) this.fail(new Error(this.stderr.trim() || `Alloy exited with code ${code}.`));
            this.dispose();
        });
        createInterface({ input: this.child.stdout }).on('line', line => this.receive(line));
    }

    private receive(line: string): void {
        if (this.stopped) return;
        if (line.startsWith('error\t')) {
            this.fail(new Error(line.slice(6)));
        } else if (line === 'model' || line === 'end') {
            this.exhausted = line === 'end';
            const pending = this.pending;
            this.pending = undefined;
            pending?.resolve(this.exhausted ? undefined : readModel(this.lines, this.exploration));
            this.lines.length = 0;
        } else if (line.startsWith('sig\t') || line.startsWith('field\t')) {
            this.lines.push(line);
        }
    }

    async next(signal: AbortSignal): Promise<FiniteModel | undefined> {
        signal.throwIfAborted();
        if (this.exhausted) return undefined;
        if (this.stopped) throw this.problem ?? new Error('The Alloy search has ended.');
        if (this.pending) throw new Error('Alloy is already searching for the next instance.');
        const stop = () => this.dispose();
        signal.addEventListener('abort', stop, { once: true });
        try {
            return await new Promise<FiniteModel | undefined>((resolve, reject) => {
                this.pending = { resolve, reject };
                this.child.stdin.write('\n');
            });
        } finally {
            signal.removeEventListener('abort', stop);
        }
    }

    private fail(error: Error): void {
        this.problem = error;
        this.dispose();
    }

    dispose(): void {
        if (this.stopped) return;
        this.stopped = true;
        this.pending?.reject(this.problem ?? new Error('The Alloy search was stopped.'));
        this.pending = undefined;
        this.child.stdin.destroy();
        this.child.kill();
        // Wait for the child to release the file before deleting it on Windows.
        if (this.child.exitCode !== null || this.child.signalCode !== null || !this.child.pid) this.remove();
        else this.child.once('close', () => this.remove());
    }

    private remove(): void {
        rmSync(this.folder, { recursive: true, force: true });
    }
}
