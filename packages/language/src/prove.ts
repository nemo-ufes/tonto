import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { delimiter, join } from 'node:path';
import type { Cause } from './state/causes.js';
import type { Problem, Question } from './state/questions.js';

/** What is known of a claim about an ontology. A refuted one is false in some situation that the axioms admit. */
export type Verdict = 'proved' | 'refuted' | 'undecided';

/** Why a claim is undecided. */
export type Doubt =
    /** The time ran out. */
    | 'time'
    /** The time ran out, and the axioms calculate, so nothing could look for a situation in which it is false. */
    | 'calculation'
    /** It has no proof, and no finite situation in which it is false was found. */
    | 'infinite'
    /** It is false of paths or dates as the problem describes them, which is not all that holds of them. */
    | 'paths' | 'dates';

export interface Answer {
    readonly verdict: Verdict;
    /** The axioms and declarations of a proof. */
    readonly uses: readonly Cause[];
    readonly doubt?: Doubt;
    /** Whether nothing can satisfy the condition of a claim that is proved. */
    readonly isIdle?: boolean;
    readonly milliseconds: number;
}

export interface Answers {
    /** Whether the axioms contradict each other, in which case everything follows from them and no claim is examined. */
    readonly consistency: { readonly verdict: 'consistent' | 'contradictory' | 'undecided'; readonly uses: readonly Cause[] };
    readonly answers: ReadonlyMap<Question, Answer>;
}

/** Why nothing can be proved: there is no prover, it cannot read a problem, or the question is none. */
export class ProveError extends Error {}

/** Where Homebrew and a manual installation put it. An editor that was not started from a shell does not have these on its path. */
const usual = process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'];

/** The executable of Vampire: the one that the environment names, or else the first on the path. */
export function findVampire(environment: NodeJS.ProcessEnv = process.env): string {
    const isProgram = (file: string) => {
        try {
            accessSync(file, constants.X_OK);
            return statSync(file).isFile();
        } catch {
            return false;
        }
    };
    const { VAMPIRE: given, PATH = '' } = environment;
    if (given) {
        if (isProgram(given)) return given;
        throw new ProveError(`The environment variable VAMPIRE names ${given}, which is no program.`);
    }
    const found = [...PATH.split(delimiter).filter(Boolean), ...usual].map(folder => join(folder, process.platform === 'win32' ? 'vampire.exe' : 'vampire')).find(isProgram);
    if (!found) throw new ProveError('A proof needs the theorem prover Vampire, which was not found. Install it, as with "brew install vampire" or from https://vprover.github.io, or name its program in the environment variable VAMPIRE.');
    return found;
}

/** What one run says: the statements of a proof, that there is a model, or neither. */
type Outcome = { op: 'proof'; from: readonly string[] } | { op: 'model' } | { op: 'nothing'; isRefused: boolean };

/** Run the prover on a text that it reads from its input. It stops by itself when its time is up, and `signal` stops it before. */
function run(program: string, options: readonly string[], text: string, seconds: number, signal: AbortSignal): Promise<Outcome> {
    return new Promise((resolve, reject) => {
        const child = spawn(program, [...options, '-t', String(seconds)], { stdio: ['pipe', 'pipe', 'pipe'], signal }), output: Buffer[] = [];
        const late = setTimeout(() => child.kill(), (seconds + 5) * 1000);
        for (const stream of [child.stdout, child.stderr]) stream.on('data', (data: Buffer) => output.push(data));
        // It can end before it has read everything.
        child.stdin.on('error', () => {});
        child.stdin.end(text);
        child.on('error', error => {
            clearTimeout(late);
            if (signal.aborted) resolve({ op: 'nothing', isRefused: false });
            else reject(new ProveError(`Vampire could not be started: ${error.message}`));
        });
        child.on('close', () => {
            clearTimeout(late);
            const said = Buffer.concat(output).toString('utf8'), status = /SZS status (\w+)/.exec(said)?.[1];
            if (status === 'Theorem' || status === 'Unsatisfiable' || status === 'ContradictoryAxioms') {
                resolve({ op: 'proof', from: [...said.matchAll(/\bfile\('[^']*',\s*'?(\w+)'?\)/g)].map(match => match[1]) });
            } else if (status === 'CounterSatisfiable' || status === 'Satisfiable') resolve({ op: 'model' });
            else if (!signal.aborted && !status && /parse error|Parser exception|User error/i.test(said)) {
                reject(new ProveError(`Vampire could not read the problem. It says: ${/.*(?:parse error|User error).*/i.exec(said)?.[0].replace(/^%\s*/, '') ?? 'Parser exception'}`));
            } else resolve({ op: 'nothing', isRefused: /Inappropriate/.test(said) });
        });
    });
}

type Decision = { op: 'proof'; uses: readonly Cause[]; usesGoal: boolean } | { op: 'model' } | { op: 'nothing'; doubt: Doubt };

/**
 * Look for a proof and for a finite model at the same time, since only one of
 * them exists and nothing tells which. A search for a proof seldom ends where there
 * is none, and a model that needs infinitely many things is no situation.
 */
async function ask(program: string, { text, finite, origins, doubt }: Problem, seconds: number): Promise<Decision> {
    const stop = new AbortController();
    const proving = run(program, ['--mode', 'casc', '-p', 'tptp'], text, seconds, stop.signal);
    const searching = finite === undefined ? Promise.resolve<Outcome>({ op: 'nothing', isRefused: true }) : run(program, ['-sa', 'fmb', '-p', 'off'], finite, seconds, stop.signal);
    try {
        const settled = (isProof: boolean) => (outcome: Outcome) => outcome.op === (isProof ? 'proof' : 'model') ? outcome : new Promise<never>(() => {});
        const first = await Promise.race([proving.then(settled(true)), searching.then(settled(false)), Promise.all([proving, searching])]);
        const [proof, model] = Array.isArray(first) ? first : first.op === 'proof' ? [first, undefined] : [undefined, first];
        if (proof?.op === 'proof') {
            const uses = [...new Set(proof.from)].flatMap(name => origins.get(name) ?? []);
            return { op: 'proof', uses, usesGoal: !proof.from.length || proof.from.includes('goal') };
        }
        if (model?.op === 'model') return doubt ? { op: 'nothing', doubt } : { op: 'model' };
        return { op: 'nothing', doubt: proof?.op === 'model' ? 'infinite' : model?.op === 'nothing' && model.isRefused ? 'calculation' : 'time' };
    } finally {
        stop.abort();
        // Neither is left behind, whichever ended the wait.
        await Promise.allSettled([proving, searching]);
    }
}

/** What a proof rests on, each once, and what an author wrote as an axiom first. */
function distinct(uses: readonly Cause[]): Cause[] {
    const found = new Map(uses.filter(u => u.label).map(u => [`${u.label} ${u.at?.source} ${u.at?.line}`, u]));
    return [...found.values()].sort((a, b) => Number(!!b.form) - Number(!!a.form) || (a.at?.source ?? '').localeCompare(b.at?.source ?? '') || (a.at?.line ?? 0) - (b.at?.line ?? 0));
}

export interface ProveOptions {
    readonly program: string;
    /** For each claim, and for the question whether the axioms are consistent. */
    readonly seconds: number;
    /** Whether some state is known to satisfy the axioms. */
    readonly isConsistent: boolean;
    /** How many claims are examined at a time. Each takes two processes. */
    readonly parallel?: number;
}

/** Decide each question as far as the prover can. */
export async function prove(consistency: Problem, questions: readonly Question[], { program, seconds, isConsistent, parallel }: ProveOptions): Promise<Answers> {
    const contradictory = (uses: readonly Cause[]): Answers => ({ consistency: { verdict: 'contradictory', uses: distinct(uses) }, answers: new Map() });
    const first = isConsistent ? undefined : await ask(program, consistency, seconds);
    if (first?.op === 'proof') return contradictory(first.uses);
    const answers = new Map<Question, Answer>(), left = [...questions];
    let contradiction: readonly Cause[] | undefined;
    const work = async () => {
        for (let question = left.shift(); question && !contradiction; question = left.shift()) {
            const start = performance.now(), found = await ask(program, question.problem, seconds);
            // A proof that has no use for the claim would prove its opposite as well.
            if (found.op === 'proof' && !found.usesGoal && first) { contradiction = found.uses; return; }
            const isIdle = found.op === 'proof' && question.idle && (await ask(program, question.idle, Math.min(seconds, 2))).op === 'proof', milliseconds = Math.round(performance.now() - start);
            answers.set(question, found.op === 'proof' ? { verdict: 'proved', uses: distinct(found.uses), ...isIdle && { isIdle }, milliseconds }
                : found.op === 'model' ? { verdict: 'refuted', uses: [], milliseconds } : { verdict: 'undecided', uses: [], doubt: found.doubt, milliseconds });
        }
    };
    // Half of the processors are left for whatever else the computer does.
    await Promise.all(Array.from({ length: Math.min(questions.length, parallel ?? Math.max(1, Math.min(4, availableParallelism() >> 2))) }, work));
    if (contradiction) return contradictory(contradiction);
    return { consistency: { verdict: !first || first.op === 'model' ? 'consistent' : 'undecided', uses: [] }, answers };
}
