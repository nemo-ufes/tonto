import { bundledZ3, wasmPool, type WasmSolver, type Z3Solver } from './z3-wasm.js';
import { requireStandalone, type ProofScope } from './proof-scope.js';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { delimiter, join } from 'node:path';
import type { ProofMemory, Reading } from './proof-memory.js';
import { coreOf, countermodel, type Obligation } from './state/cvc5.js';
import { causeOf, statementOf, type Cause } from './state/causes.js';
import type { Statement } from './state/examples.js';
import { keeping, leavingOut, type Claim, type Examples, type Invariant, type Numeric, type Possibilities, type Possibility, type Problem, type Question, type Search, type Sought } from './state/questions.js';
import { PARTS, proofBy, situationBy, type Asked, type Solved } from './state/smt.js';
import { sortedBy, withAtLeast } from './state/sorted.js';
import { STATEMENT } from './state/tff.js';
import type { Evidence, SavedAs } from './saved-states.js';
import { Line, Turns } from './turns.js';

/**
 * What is known of a claim about an ontology. A refuted conjecture is false in some situation that the axioms admit.
 * An independence claim is `independent` once there is a state for either side, and refuted if the axioms settle its formula.
 */
export type Verdict = 'proved' | 'independent' | 'refuted' | 'undecided';

/** Why a claim is undecided. */
export type Doubt =
    /** No external solver is available for a fresh search. */
    | 'unavailable'
    /** The time ran out. */
    | 'time'
    /** The time ran out. The axioms calculate, and no counterexample was found with the few numbers that were tried. */
    | 'calculation'
    /** It has no proof, and no finite situation in which it is false was found. */
    | 'infinite'
    /** The only counterexample that was found has something for which the ontology declares no kind, or no common subtype. One that imports it could. */
    | 'kinds'
    /** The only counterexample that was found needs more days, or more times, than there are between two that the axioms name. */
    | 'dates'
    /** A counterexample was found, and an evaluation of it did not agree. */
    | 'unconfirmed'
    /** The prover has a proof, and a saved state that satisfies the axioms shows the opposite. One of the two is wrong. */
    | 'disagreement';

export interface Answer {
    readonly solver?: 'cvc5' | 'z3-wasm';
    readonly verdict: Verdict;
    /** The axioms and declarations of a proof. */
    readonly uses: readonly Cause[];
    readonly doubt?: Doubt;
    /** How long the prover tried, if it is undecided. */
    readonly seconds?: number;
    /** Whether nothing can satisfy the condition of a claim that is proved. */
    readonly isIdle?: boolean;
    /** What it needs an instance or a value of and no state has, which is why. */
    readonly missing?: Possibility;
    /** A state in which a refuted claim is false, unless a state has no way to say it. */
    readonly state?: string;
    /** Where somebody saved that state. */
    readonly saved?: SavedAs;
    /** Of an independence claim: a state in which its formula is true and one in which it is false, or why there is none. */
    readonly sides?: { readonly true: Found; readonly false: Found };
    /** What its formula is in every state, if the axioms settle that. */
    readonly forced?: boolean;
    readonly milliseconds: number;
}

/** Which types can have instances, and which relations and attributes can have values. */
export interface Possible {
    readonly impossible: readonly (Impossible & { readonly uses: readonly Cause[] })[];
    readonly undecided: readonly { readonly claim: Possibility; readonly doubt: Doubt; readonly isUnasked?: boolean }[];
}

/** What no state has an instance or a value of, with what is below it, of which none has one either. */
export interface Impossible { readonly claim: Possibility; readonly below: readonly string[] }

/** Statements that no state satisfies together, or that leave something without a possible instance or value. */
export interface Conflict {
    /** Each of them is needed for the conflict, as far as the prover could tell. What an author wrote as an axiom comes first. */
    readonly uses: readonly Cause[];
    /** What is impossible because of them: first what these statements exclude, and then what needs it. */
    readonly impossible: readonly Impossible[];
    /** Or else the claim whose condition they keep from being satisfied. */
    readonly claim?: Question;
    /** The axioms of which it is enough to leave out one, for the first of what is impossible if there is any. */
    readonly cures: readonly Cause[];
}

/** An invariant that follows from everything else. */
export interface Redundant {
    readonly claim: Claim;
    /** What it follows from, without anything superfluous as far as the prover could tell. Nothing if it is always true. */
    readonly uses: readonly Cause[];
    /** Whether that is only because nothing satisfies its condition. */
    readonly isIdle?: boolean;
    /** Whether it no longer follows if the other redundant ones go that can go together. */
    readonly stays?: boolean;
}

/** What a search for an example comes to. There is none if the axioms exclude it. */
export interface Found {
    readonly verdict: 'found' | 'none' | 'undecided';
    /** The example, unless a state has no way to say it. */
    readonly state?: string;
    /** Where somebody saved that state, or one that contradicts a proof that there is none. */
    readonly saved?: SavedAs;
    /** What an evaluation of the state reports, if it breaks an invariant. */
    readonly message?: string;
    /** Of one side of an independence claim: whether the state has nothing that the claim is about. */
    readonly isVacuous?: boolean;
    /** Whether every such state is like that. */
    readonly isAlwaysVacuous?: boolean;
    /** What excludes one. */
    readonly uses: readonly Cause[];
    readonly doubt?: Doubt;
    /** How long the prover tried, if it is undecided. */
    readonly seconds?: number;
    /** Whether that is so only because the memory knows nothing of it. */
    readonly isUnasked?: boolean;
    /** What it is an example of, and its text without what it says of that. */
    readonly claim?: Claim;
    readonly plain?: string;
    /** What the state lacks because no fact can say it, with what the ontology has to name. */
    readonly unsaid?: readonly string[];
}

/** The examples of an axiom. No state breaks a definition. */
export interface Exemplified {
    readonly statement: Statement;
    readonly satisfied: Found;
    readonly broken?: Found;
    /** The only thing in which the two states differ, in words. */
    readonly change?: string;
    /** What there can be no instance or value of, if that is why there is no example. */
    readonly missing?: Possibility;
}

/** Two examples of an invariant that differ in as little as possible, or one of them with what matters first. */
export type Compare = (asked: Examples, satisfied: Found, broken: Found) => Promise<{ readonly satisfied?: Shown; readonly broken?: Shown; readonly change?: string } | undefined>;

export interface Answers {
    readonly scope: ProofScope;
    /**
     * Whether the axioms contradict each other, in which case everything follows from them and no claim is examined.
     * It is `disputed` if the prover says so and some state satisfies them, and then nothing that it says can be relied on.
     */
    readonly consistency: Consistency;
    /** What excludes what. Axioms that contradict each other, or are said to, are one conflict, which leaves nothing possible. */
    readonly conflicts: readonly Conflict[];
    readonly answers: ReadonlyMap<Question, Answer>;
    readonly possible?: Possible;
    /** The invariants that follow from everything else, and those of which that is not known. */
    readonly invariants?: { readonly redundant: readonly Redundant[]; readonly undecided: readonly Claim[] };
    readonly examples: readonly Exemplified[];
    readonly situations: readonly { readonly claim: Claim; readonly found: Found }[];
    /** What nothing is known of, if the prover was not asked but only what it said before. */
    readonly open?: Open;
}

export interface Open {
    /** The questions without an answer, with the verdict that they had when the axioms were others. */
    readonly questions: ReadonlyMap<Question, Earlier | undefined>;
    /** Whether something else has none: if the axioms are consistent, which types can have instances, or which invariants follow. */
    readonly isRest: boolean;
}

export type Earlier = Exclude<Verdict, 'undecided'>;

export type Consistency = 'consistent' | 'contradictory' | 'disputed' | 'undecided';

/** Why nothing can be proved: there is no prover, which `isMissing` says, it cannot read a problem, or the question is none. */
export class ProveError extends Error {
    constructor(message: string, readonly isMissing = false) { super(message); }
}

/** Where Homebrew and a manual installation put it. An editor that was not started from a shell does not have these on its path. */
const usual = process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'];

/** A program by its name: the one that the environment gives, or else the first on the path. */
function find(name: string, environment: NodeJS.ProcessEnv): string | undefined {
    const isProgram = (file: string) => {
        try {
            accessSync(file, constants.X_OK);
            return statSync(file).isFile();
        } catch {
            return false;
        }
    };
    const { [name.toUpperCase()]: given, PATH = '' } = environment;
    if (given) {
        if (isProgram(given)) return given;
        throw new ProveError(`The environment variable ${name.toUpperCase()} names ${given}, which is no program.`, true);
    }
    return [...PATH.split(delimiter).filter(Boolean), ...usual].map(folder => join(folder, process.platform === 'win32' ? `${name}.exe` : name)).find(isProgram);
}

/** The executable of Vampire. */
export function findVampire(environment: NodeJS.ProcessEnv = process.env): string {
    const found = find('vampire', environment);
    if (!found) throw new ProveError('A proof needs the theorem prover Vampire, which was not found. Install it, as with "brew install vampire" or from https://vprover.github.io, or name its program in the environment variable VAMPIRE.', true);
    return found;
}

/** The executable of Z3, which helps where the axioms calculate. Nobody has to have it, and the variable Z3 can name something that is no program so that it is not used. */
export function findZ3(environment: NodeJS.ProcessEnv = process.env): string | undefined {
    try {
        return find('z3', environment);
    } catch {
        return undefined;
    }
}

/** Prefer the native executable. Discovery of the fallback never starts it. */
export function selectZ3(environment: NodeJS.ProcessEnv = process.env): Z3Solver | undefined {
    return findZ3(environment) ?? bundledZ3(environment);
}

export function findCvc5(environment: NodeJS.ProcessEnv = process.env): string | undefined {
    try {
        return find('cvc5', environment);
    } catch {
        return undefined;
    }
}

/** Discover Vampire without requiring it for the proof portfolio. */
export function optionalVampire(environment: NodeJS.ProcessEnv = process.env): string | undefined {
    try { return find('vampire', environment); } catch { return undefined; }
}

const called = (program: string, name: RegExp): Promise<string | undefined> => new Promise(resolve => {
    execFile(program, ['--version'], { timeout: 3000 }, (_, said) => resolve(name.exec(said)?.[0])).stdin?.end();
});

/** What the provers call themselves, as "Vampire 5.1.2 and Z3 4.15.4", or nothing if the first does not say. */
export async function nameOf(program: string | undefined, solver?: Z3Solver, cvc5?: string): Promise<string | undefined> {
    const [prover, other, sets] = await Promise.all([program ? called(program, /\bVampire \d[\w.]*/) : undefined, typeof solver === 'string' ? called(solver, /\bZ3 version \d[\w.]*/) : solver ? `Z3 WASM ${solver.version}` : undefined, cvc5 ? called(cvc5, /\bcvc5 (?:version )?\d[\w.]*/) : undefined]);
    return [prover, other?.replace('version ', ''), sets].filter(Boolean).join(' and ') || undefined;
}

/** What one run says: the statements of a proof, that there is a model, or neither. */
type Outcome = { op: 'proof'; from: readonly string[] } | { op: 'model'; output: string } | { op: 'nothing' };

/** Some milliseconds, or less if whoever waits is stopped. */
const pause = (milliseconds: number, signal: AbortSignal): Promise<undefined> => new Promise(resolve => {
    const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); resolve(undefined); }, timer = setTimeout(end, milliseconds);
    signal.addEventListener('abort', end, { once: true });
});

const running = new Set<ChildProcess>(), stopAll = () => running.forEach(stop);

/**
 * Stop a run with every process that it started. The prover has one for each
 * strategy that it tries, and one that outlives the first would go on forever,
 * since only the first keeps the time.
 */
function stop(child: ChildProcess): void {
    if (process.platform === 'win32' || child.pid === undefined) { child.kill('SIGKILL'); return; }
    try {
        process.kill(-child.pid, 'SIGKILL');
    } catch {
        // All of them have ended.
    }
}

/** What a program says about a text that it reads from its input. It should stop by itself when its time is up, and `signal` stops it before. */
function told(program: string, options: readonly string[], text: string, seconds: number, signal: AbortSignal, requireSuccess = false): Promise<string> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) { resolve(''); return; }
        // A group of its own, so that all of it can be stopped.
        const child = spawn(program, options, { stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' }), output: Buffer[] = [];
        if (!process.listeners('exit').includes(stopAll)) process.on('exit', stopAll);
        running.add(child);
        const halt = () => stop(child), late = setTimeout(halt, (seconds + 1) * 1000);
        signal.addEventListener('abort', halt, { once: true });
        const ended = () => { clearTimeout(late); running.delete(child); signal.removeEventListener('abort', halt); };
        child.on('exit', halt);
        for (const stream of [child.stdout, child.stderr]) stream.on('data', (data: Buffer) => output.push(data));
        // It can end before it has read everything.
        child.stdin.on('error', () => {});
        child.stdin.end(text);
        child.on('error', error => {
            ended();
            reject(error);
        });
        child.on('close', code => {
            ended();
            resolve(requireSuccess && code !== 0 ? '' : Buffer.concat(output).toString('utf8'));
        });
    });
}

/** A program that is there and does not start, as one for another processor. */
class StartError extends ProveError {}

/** Run the prover on a problem. */
async function run(program: string, options: readonly string[], text: string, seconds: number, signal: AbortSignal): Promise<Outcome> {
    const said = await told(program, [...options, '-t', `${Math.ceil(seconds * 10)}d`], text, seconds, signal).catch((error: Error) => { throw new StartError(`Vampire could not be started: ${error.message}`); });
    const status = /SZS status (\w+)/.exec(said)?.[1];
    if (status === 'Theorem' || status === 'Unsatisfiable' || status === 'ContradictoryAxioms') return { op: 'proof', from: [...said.matchAll(/\bfile\('[^']*',\s*'?(\w+)'?\)/g)].map(match => match[1]) };
    if (status === 'CounterSatisfiable' || status === 'Satisfiable') return { op: 'model', output: said };
    if (!signal.aborted && !status && /parse error|Parser exception|User error/i.test(said)) {
        throw new ProveError(`Vampire could not read the problem. It says: ${/.*(?:parse error|User error).*/i.exec(said)?.[0].replace(/^%\s*/, '') ?? 'Parser exception'}`);
    }
    return { op: 'nothing' };
}

/** The time of one who asks a solver several times in a row. It stands still while there is no process for the next question. */
class Allowance {
    private end: number;

    constructor(seconds: number) { this.end = performance.now() + seconds * 1000; }

    get left(): number { return Math.max(0.01, (this.end - performance.now()) / 1000); }

    readonly waited = (milliseconds: number): void => { this.end += milliseconds; };
}

/**
 * The statements about what is asked: the axioms that lead from one to the next by the predicates that they have in common,
 * and whatever else mentions one of these. What an ontology says of all its kinds together would lead from anything to anything.
 */
function relatedTo(text: string, isAxiom: (name: string) => boolean): Set<string> {
    const all = [...text.matchAll(STATEMENT)].map(([, name, role, body]) => ({ name, role, words: body.match(/\w+/g) ?? [], isSort: body.endsWith('$tType') })), declared = new Set(all.filter(s => s.role === 'type' && !s.isSort).map(s => s.words[0]));
    const isAsked = ({ name, role }: { name: string; role: string }) => role === 'conjecture' || /^some_\d+$/.test(name), found = new Set<string>();
    let open = all.filter(s => s.role !== 'type' && (isAxiom(s.name) || s.role === 'definition' || isAsked(s)));
    const words = new Set<string>();
    for (let next = open.filter(isAsked); next.length; next = open.filter(s => s.words.some(word => words.has(word)))) {
        for (const s of next) { found.add(s.name); for (const word of s.words) if (declared.has(word)) words.add(word); }
        open = open.filter(s => !found.has(s.name));
    }
    for (const s of all) if (s.words.some(word => words.has(word))) found.add(s.name);
    return found;
}

/**
 * The provers that can be asked. One that turns out not to work is not asked again, and the
 * others get what it would have had. `failed` learns why, since an author should know who did not answer.
 */
class Engines {
    vampire?: string;
    z3?: Z3Solver;
    cvc5?: string;
    /** Whether one of them did not work, so that no answer means less than it otherwise would. */
    hasFailed = false;

    constructor({ program, solver, cvc5, failed }: Pick<ProveOptions, 'program' | 'solver' | 'cvc5' | 'failed'>) {
        this.vampire = program;
        this.z3 = solver;
        this.cvc5 = cvc5;
        this.tell = failed;
    }

    private readonly tell?: (name: string, why: string) => void;

    failed(name: string, why: string): void {
        this.hasFailed = true;
        this.tell?.(name, why);
    }

    get isNone(): boolean { return !this.vampire && !this.z3 && !this.cvc5; }

    /** Whether one of the solvers for calculations can begin at once, so that a head start is of use to it. */
    get isPrompt(): boolean { return !!this.cvc5 || typeof this.z3 === 'string' || !!this.z3 && wasmPool(this.z3).isWarm; }

    /** Without Vampire nothing else can be done until the bundled solver is loaded, so nobody's time begins before. */
    async ready(signal: AbortSignal): Promise<void> {
        if (!this.vampire && typeof this.z3 === 'object') await this.load(this.z3, signal, Infinity);
    }

    private async load(z3: WasmSolver, signal: AbortSignal, until: number): Promise<boolean> {
        if (await wasmPool(z3).ready(signal, until)) return true;
        if (!signal.aborted && performance.now() < until && this.z3 === z3) {
            this.z3 = undefined;
            this.failed('Bundled Z3', 'Bundled Z3 could not be started.');
        }
        return false;
    }

    /** Ask Vampire. If it does not work, that is an error only if there is nobody else to ask. */
    readonly prove = async (options: readonly string[], text: string, seconds: number, signal: AbortSignal): Promise<Outcome> => {
        if (!this.vampire) return { op: 'nothing' };
        try {
            return await run(this.vampire, options, text, seconds, signal);
        } catch (error) {
            if (signal.aborted || !(error instanceof ProveError)) return { op: 'nothing' };
            if (!this.z3 && !this.cvc5) throw error;
            // What it cannot read is one problem, and it can read another.
            if (error instanceof StartError) this.vampire = undefined;
            this.failed('Vampire', error.message);
            return { op: 'nothing' };
        }
    };

    /** Ask Z3. The bundled one takes the place of an installed one that does not work. `waited` learns what was lost before it began. */
    async solve(asked: Asked, seconds: number, signal: AbortSignal, until: number, waited: (milliseconds: number) => void): Promise<Solved> {
        const { z3 } = this, script = asked.write(seconds * 1000), start = performance.now();
        if (!z3 || signal.aborted) return { op: 'nothing' };
        if (typeof z3 !== 'string') {
            if (!await this.load(z3, signal, until)) return { op: 'nothing' };
            waited(performance.now() - start);
            // It gives up by itself, and can have found something by then.
            const said = await wasmPool(z3).run(script, seconds * 1000 + SLACK, signal, { until, started: waited });
            return signal.aborted ? { op: 'nothing' } : asked.read(said);
        }
        let why = 'it ended without an answer';
        const said = await told(z3, ['-in', '-smt2', '-memory:2048'], script, seconds, signal).catch((error: Error) => { why = error.message; return ''; });
        if (signal.aborted) return { op: 'nothing' };
        // Whatever it finds, it says something, unless it had to be stopped.
        if (said.trim() || performance.now() - start >= seconds * 1000) return asked.read(said);
        if (this.z3 === z3) {
            this.z3 = bundledZ3();
            this.failed('Z3', `Z3 did not work: ${why}.`);
        }
        waited(performance.now() - start);
        return this.solve(asked, seconds, signal, until, waited);
    }

    /**
     * Whether Z3 has a proof where the axioms calculate, and what that needs. It is asked in two ways at the same time, each of which
     * decides something that the other does not. Then some of the statements are left out and it is asked again, which is quick
     * where the whole was, so that an author reads of nothing that does not matter.
     */
    async solved({ text, singles, origins }: Pick<Problem, 'text' | 'singles' | 'origins'>, seconds: number, signal: AbortSignal, until: number): Promise<Outcome> {
        const ask = async (own: string, isNamed: boolean, most: number, ended = signal) => {
            const start = performance.now();
            let waited = 0;
            const found = await this.solve(proofBy(own, singles, isNamed), most, ended, until, lost => { waited += lost; });
            return { found, isNamed, took: (performance.now() - start - waited) / 1000 };
        };
        let first: Awaited<ReturnType<typeof ask>> | undefined, named: Solved | undefined;
        for (const most of roundsOf(seconds)) {
            const stop = new AbortController(), own = AbortSignal.any([signal, stop.signal]), ways = [false, true].map(isNamed => ask(text, isNamed, most, own)), never = new Promise<never>(() => {});
            first = await Promise.race([...ways.map(way => way.then(one => one.found.op === 'nothing' ? never : one)), Promise.all(ways).then(() => undefined)]);
            // Of the two, only one says what it used, which the other can leave a little time for.
            if (first?.found.op === 'proof') named = first.isNamed ? first.found : (await Promise.race([ways[1], pause(Math.max(LITTLE, first.took * 1000), signal)]))?.found;
            stop.abort();
            await Promise.all(ways);
            if (first) break;
        }
        if (first?.found.op !== 'proof') return first ? { op: 'model', output: '' } : { op: 'nothing' };
        const { isNamed, took } = first;
        const known = named?.op === 'proof' && named.from ? new Set(named.from) : undefined, statements = [...text.matchAll(STATEMENT)].flatMap(([, name, role]) => role === 'type' ? [] : [name]);
        const only = (names: ReadonlySet<string>) => text.replace(STATEMENT, (all, name: string, role: string) => role === 'type' || names.has(name) ? all : '');
        let kept = known ?? new Set(statements);
        // First what an author can choose and what is asked, and then what follows from the ontology in any case, on which a proof that is remembered should not depend either.
        const isChosen = (name: string) => !!origins.get(name)?.label || name === 'goal' || /^some_\d+$/.test(name), end = performance.now() + SHORTENING * 1000;
        // With fewer statements it is no slower, as a rule, and one that is not found soon is seldom found at all.
        const most = Math.max(0.05, took * 2), isEnough = async (names: ReadonlySet<string>, seconds: number) => (await ask(only(names), isNamed, seconds)).found.op === 'proof';
        // What an author says of other things than the question is about goes at once, or there could be no time to leave out one after the other.
        const related = relatedTo(text, name => !!origins.get(name)?.form), near = new Set([...kept].filter(name => !isChosen(name) || related.has(name)));
        if (near.size < kept.size && await isEnough(near, SHORTENING / 2)) kept = near;
        for (const open of [[...kept].filter(isChosen), [...kept].filter(name => !isChosen(name))]) for (let size = open.length + 1 >> 1; size; size = size > 1 ? size + 1 >> 1 : 0) for (let i = 0; i < open.length;) {
            if (performance.now() > end || signal.aborted) return { op: 'proof', from: [...kept] };
            const some = open.slice(i, i + size), fewer = new Set([...kept].filter(name => !some.includes(name)));
            if (await isEnough(fewer, most)) { kept = fewer; open.splice(i, size); } else i += size;
        }
        return { op: 'proof', from: [...kept] };
    }
}

/**
 * What an evaluator makes of a situation that the prover describes: a state in
 * which the claim is false, or why it settles nothing. A situation that has no
 * state still counts if the search for it was exact. `shown` are the types that a state has instances of.
 */
export type Examine = (output: string, search: Omit<Search, 'share'>, claim?: Claim) => Promise<Shown & { readonly shown?: ReadonlySet<string>; readonly doubt?: undefined } | { readonly doubt: Doubt }>;
/** The state as an example, and without what it says that it is an example of. */
export interface Shown { readonly state?: string; readonly message?: string; readonly plain?: string; readonly isVacuous?: boolean; readonly saved?: SavedAs; readonly unsaid?: readonly string[] }
/** Whether a state that was an example of something still is, though the axioms are others. */
export type Reexamine = (plain: string, claim: Claim) => Promise<Shown | undefined>;

type Decision = { op: 'proof'; solver?: 'cvc5' | 'z3-wasm'; from: readonly string[]; uses: readonly Cause[]; usesGoal: boolean } | { op: 'model'; solver?: 'cvc5' | 'z3-wasm' } & Shown | { op: 'nothing'; doubt: Doubt; seconds: number; isUnasked?: boolean; uses?: readonly Cause[]; saved?: SavedAs };

const PROOF = ['--mode', 'casc', '-p', 'tptp'],
    // Without the last option it leaves out what defines something that nothing else mentions, and to print the
    // model it then works that out from every combination of values, which can take longer than any search.
    MODEL = ['-sa', 'fmb', '-fmbes', 'contour', '-p', 'on', '-updr', 'off'];

/**
 * What a search finds, in the words of its problem. Vampire tries one thing, then two, and so on, and to find out that
 * eight are too few can take it longer than anything else, since it tries who could share what with whom. So a search that
 * finds nothing soon begins again with as many as there are likely to be, and then with more. That comes first where these
 * are many. Only what is found there counts, and the search from one on has the rest of the time.
 */
async function look(engines: Engines, { text, division, population }: Search, seconds: number, signal: AbortSignal): Promise<Outcome> {
    const sorted = division && sortedBy(text, division), own = sorted?.text ?? text, until = performance.now() + seconds * 1000, left = () => (until - performance.now()) / 1000;
    let cut: Outcome | undefined;
    /** What was found, or whether more time could find something. */
    const search = async (text: string, seconds: number): Promise<Outcome | { op: 'late' }> => {
        const begun = performance.now(), found = await engines.prove(MODEL, text, seconds, signal);
        // Its time can be over between saying that there is a situation and describing it. Another search can still say what it is.
        if (found.op === 'model' && !found.output.includes('SZS output end FiniteModel')) { cut ??= found; return { op: 'late' }; }
        if (found.op === 'nothing' && performance.now() - begun >= seconds * 900) return { op: 'late' };
        return sorted && found.op === 'model' ? { op: 'model', output: sorted.read(found.output) } : found;
    };
    const ended = (found: Outcome | { op: 'late' }): Outcome => found.op === 'nothing' || found.op === 'late' ? cut ?? { op: 'nothing' } : found;
    const [first, rest] = roundsOf(seconds), sizesOf = (times: number) => new Map(!population ? [] : sorted ? sorted.sorts.map((sort, i) => [sort, population.kinds[i] * times]) : [[population.sort, population.total * times]]);
    const mostOf = (sizes: ReadonlyMap<string, number>) => Math.max(0, ...sizes.values()), isMany = mostOf(sizesOf(1)) >= MANY;
    let larger = rest || isMany ? [1, 2].map(sizesOf).filter(sizes => mostOf(sizes) > 1 && mostOf(sizes) <= CROWD).map(sizes => withAtLeast(own, sizes)) : [];
    /** Each of the larger ones in turn. Those that end before their time are not asked again. */
    const begin = async (timeOf: (others: number) => number): Promise<Outcome | undefined> => {
        const late: string[] = [];
        for (const [i, one] of larger.entries()) {
            const time = timeOf(larger.length - i), found = time < 0.1 || signal.aborted ? undefined : await search(one, time);
            if (found?.op === 'model') return found;
            if (found?.op === 'late') late.push(one);
        }
        larger = late;
        return undefined;
    };
    if (!larger.length || !isMany) {
        const found = await search(own, larger.length ? first : seconds);
        // One that ends before its time has tried whatever there is.
        if (!larger.length || found.op !== 'late' || signal.aborted) return ended(found);
    }
    const soon = await begin(() => Math.min(QUICK, left() / 3));
    if (soon || signal.aborted || left() < 0.1) return soon ?? ended({ op: 'nothing' });
    // Where many are needed, one that begins with one thing hardly gets as far, and on a busy computer the others need more time.
    const found = await search(own, isMany && larger.length ? left() / 3 : left());
    return found.op === 'late' && await begin(others => left() / others) || ended(found);
}

/** Each question takes two processes, and half of the processors are left for whatever else the computer does. */
const everybody = new Turns(Math.max(1, Math.min(4, availableParallelism() >> 2)));

/** Asks a prover about the problems of one ontology. */
class Prover {
    /** The types of which some state has an instance. */
    readonly shown = new Set<string>();
    /** What a proof rests on that has no use for the question, and would prove its opposite as well. */
    contradiction?: readonly Cause[];
    /** The invariants of which nothing is known, where only the memory is asked. */
    readonly unasked = new Set<Claim>();
    private readonly line: Line;

    private readonly seconds: number;
    private readonly examine: Examine;
    private readonly memory?: ProofMemory;
    private readonly signal?: AbortSignal;
    private readonly isRecall: boolean;
    private readonly engines: Engines;

    constructor(private readonly options: ProveOptions, private readonly turns: Turns) {
        this.engines = new Engines(options);
        this.line = new Line(turns, options.signal, options.waits);
        ({ seconds: this.seconds, examine: this.examine, memory: this.memory, signal: this.signal } = options);
        this.isRecall = !!options.isRecall;
    }

    /** What the prover said before that answers a question of now. Only an evaluation tells whether a state still does. */
    private async known(problem: Problem, asked: Reading, claim: Claim | undefined, most: number): Promise<Decision | undefined> {
        const { memory } = this, proof = memory!.proofOf(asked);
        if (proof) return this.proofBy(problem, proof);
        const native = claim?.native?.(), core = native && memory!.nativeProof(native.text);
        if (native && core) return this.nativeProof(native, core);
        for (const { key, plain, output, isBare } of memory!.counterexamplesOf(asked)) {
            if (isBare) continue;
            if (plain !== undefined && claim) {
                const found = await this.options.reexamine?.(plain, claim);
                if (found) return { op: 'model', plain, ...found };
            } else if (key === asked.key && (this.isRecall || !claim || claim.possible)) return { op: 'model' };
            // Otherwise no state could be written then, which is no reason to show none now: another version can write more.
            else if (output !== undefined) {
                // The search that found it was one for other axioms.
                const found = await this.examine(output, { ...problem.searches[0], isExact: false }, claim);
                if (found.doubt) continue;
                found.shown?.forEach(type => this.shown.add(type));
                return { op: 'model', state: found.state, message: found.message, plain: found.plain, isVacuous: found.isVacuous, unsaid: found.unsaid };
            }
        }
        const silence = memory!.silenceOf(asked, this.how('ask'));
        return silence && (this.isRecall || silence.seconds >= most * ENOUGH) ? { op: 'nothing', doubt: silence.doubt!, seconds: silence.seconds } : undefined;
    }

    /** Retry an undecided question when another solver becomes available, or when one is asked in a better way. */
    private how(way: string): string {
        const { vampire, z3, cvc5 } = this.engines;
        return way + (vampire ? ' vampire by sizes' : '') + (typeof z3 === 'string' ? ' z3' : z3 ? ` z3-wasm-${z3.version}` : '') + (cvc5 ? ' cvc5' : '');
    }

    private turn: Promise<unknown> = Promise.resolve();

    /** A problem of a large ontology takes a while to write, and there can be hundreds. In between, whoever else waits has a turn. */
    private async written(write: () => Problem): Promise<Problem> {
        await (this.turn = this.turn.then(() => new Promise(resolve => setImmediate(resolve))));
        this.signal?.throwIfAborted();
        return write();
    }

    private proofBy({ origins }: Problem, from: readonly string[]): Decision & { op: 'proof' } {
        return { op: 'proof', from, uses: [...new Set(from)].flatMap(name => origins.get(name) ?? []), usesGoal: !from.length || from.includes('goal') };
    }

    /** When all of them are ended. */
    private get stopped(): Promise<void> {
        const { signal } = this;
        return new Promise(resolve => { if (signal?.aborted) resolve(); else signal?.addEventListener('abort', () => resolve(), { once: true }); });
    }

    /** Ends a question on its own, or with all of them. */
    private readonly ended = (stop: AbortController): AbortSignal => this.signal ? AbortSignal.any([this.signal, stop.signal]) : stop.signal;

    /** What a saved state says of a claim. A proof of the opposite that is remembered does not go away because of that. */
    private async witnessed(given: Problem | (() => Problem), claim: Claim): Promise<Decision | undefined> {
        const found = this.options.evidence?.of(claim), { memory } = this;
        if (!found) return undefined;
        const { saved, text: state, isVacuous } = found;
        if (memory && !memory.isEmpty) {
            const problem = typeof given === 'function' ? await this.written(given) : given, proof = memory.proofOf(memory.read(problem));
            const native = claim.native?.(), core = native && memory.nativeProof(native.text);
            if (native && core) return { op: 'nothing', doubt: 'disagreement', seconds: 0, uses: this.nativeProof(native, core).uses, saved };
            if (proof) return { op: 'nothing', doubt: 'disagreement', seconds: 0, uses: this.proofBy(problem, proof).uses, saved };
        }
        return { op: 'model', state, plain: state, isVacuous, saved };
    }

    /**
     * Look for a proof and for a finite model at the same time, since only one of
     * them exists and nothing tells which. A search for a proof seldom ends where there
     * is none, and a model that needs infinitely many things is no situation.
     */
    async ask(given: Problem | (() => Problem), claim?: Claim, most = this.seconds, end = Infinity, line = this.line): Promise<Decision> {
        const witnessed = claim && await this.witnessed(given, claim);
        if (witnessed) return witnessed;
        if (claim && this.isRecall && !this.memory!.wasAsked(claim)) return { op: 'nothing', doubt: 'time', seconds: 0, isUnasked: true };
        if (claim && !this.isRecall) this.memory?.keepAsked(claim);
        const problem = typeof given === 'function' ? await this.written(given) : given;
        const asked = this.memory?.read(problem), known = asked && await this.known(problem, asked, claim, most);
        if (known) return known;
        if (this.isRecall) return { op: 'nothing', doubt: 'time', seconds: 0, isUnasked: true };
        if (!asked) return this.search(problem, claim, most, end, line);
        const { pending } = this.memory!;
        // Somebody else can be asking the same, as whether the axioms are consistent. That answer will do.
        for (let other = pending.get(asked.key); other; other = pending.get(asked.key)) {
            await Promise.race([other, this.stopped]);
            if (this.signal?.aborted) return { op: 'nothing', doubt: 'time', seconds: 0 };
            const known = await this.known(problem, asked, claim, most);
            if (known) return known;
        }
        const searching = this.search(problem, claim, most, end, line).then(found => {
            if (this.signal?.aborted) return found;
            if (found.op === 'proof') {
                const native = found.solver === 'cvc5' && claim?.native?.();
                if (native) this.memory!.keepNativeProof(native.text, found.from);
                else this.memory!.keepProof(asked, found.from);
            } else if (found.op === 'model') this.memory!.keepCounterexample(asked, { plain: found.plain, ...found.plain === undefined && (!claim || claim.possible) && { output: found.output } });
            // Once whoever did not work does, it can have an answer.
            else if (found.seconds && !this.engines.hasFailed) this.memory!.keepSilence(asked, this.how('ask'), found);
            return found;
        }).finally(() => pending.delete(asked.key));
        // Whoever waits for it looks for itself if it fails.
        pending.set(asked.key, searching.catch(() => {}));
        return searching;
    }

    private search(problem: Problem, claim: Claim | undefined, most: number, end: number, line: Line): Promise<Decision & { output?: string }> {
        return line.take(async () => {
            const seconds = Math.min(most, (end - line.now()) / 1000);
            if (seconds < 0.1) return { op: 'nothing', doubt: 'time', seconds: 0 };
            const { engines } = this, { text, searches } = problem, stop = new AbortController(), signal = this.ended(stop);
            await engines.ready(signal);
            const until = performance.now() + seconds * 1000, isWithVampire = !!engines.vampire;
            const calculating = this.calculated(problem, claim, seconds, signal, until), early = calculating && engines.isPrompt && await Promise.race([calculating, pause(AHEAD, signal)]);
            if (early) { stop.abort(); return early; }
            const proving = engines.prove(PROOF, text, (until - performance.now()) / 1000, signal);
            const examining = (async (): Promise<Shown & { doubt?: Doubt; output?: string } | undefined> => {
                let last: Shown & { doubt?: Doubt } | undefined;
                for (const search of searches) {
                    const left = (until - performance.now()) / 1000, outcome = left > 0 ? await look(engines, search, left * search.share, signal) : undefined;
                    if (outcome?.op !== 'model') continue;
                    // That something is possible needs no example, unless the search could be wrong about it.
                    const found = search.isExact && (!claim || claim.possible) ? {} : await this.examine(outcome.output, search, claim);
                    if (found.doubt) { last ??= found; continue; }
                    found.shown?.forEach(type => this.shown.add(type));
                    return { ...found, output: outcome.output };
                }
                return last;
            })();
            try {
                const never = new Promise<never>(() => {});
                const first = await Promise.race([
                    calculating?.then(found => found ?? never) ?? never,
                    proving.then(outcome => outcome.op === 'proof' ? outcome : never),
                    examining.then(found => found && !found.doubt ? { op: 'model' as const, state: found.state, message: found.message, plain: found.plain, isVacuous: found.isVacuous, unsaid: found.unsaid, output: found.output } : never),
                    Promise.all([proving, examining, calculating])
                ]);
                if (!Array.isArray(first)) return first.op === 'proof' && !('uses' in first) ? this.proofBy(problem, first.from) : first;
                const [proof, found] = first, left = (until - performance.now()) / 1000;
                // Vampire gave up or did not work, and Z3 can use what is left of the time, which it had only a little of.
                const last = isWithVampire && engines.z3 && proof.op === 'nothing' && !found && left >= 0.1 && await this.calculatedBy(problem, problem.numeric ?? plainly(problem), claim, left, signal, until);
                if (last) return last;
                return { op: 'nothing', doubt: found?.doubt ?? (engines.isNone ? 'unavailable' : searches[0].doubt === 'calculation' ? 'calculation' : proof.op === 'model' ? 'infinite' : 'time'), seconds };
            } finally {
                stop.abort();
                // Neither is left behind, whichever ended the wait.
                await Promise.allSettled([proving, examining, calculating]);
            }
        });
    }

    /**
     * Give the applicable SMT solvers a short head start. An inconclusive
     * answer from one still leaves the other a chance. Without Vampire, Z3
     * is asked about everything, and has all the time.
     */
    private calculated(problem: Problem, claim: Claim | undefined, seconds: number, signal: AbortSignal, until: number): Promise<Exclude<Decision, { op: 'nothing' }> | undefined> | undefined {
        const { z3, cvc5, vampire } = this.engines;
        const numeric = problem.numeric ?? (!vampire ? plainly(problem) : undefined);
        const native = cvc5 && claim?.native?.();
        const sets = native && cvc5 && claim ? this.finiteSets(cvc5, native, problem, claim, seconds, signal) : undefined;
        const numbers = z3 && numeric ? this.calculatedBy(problem, numeric, claim, vampire ? Math.min(seconds, QUICK) : seconds, signal, until) : undefined;
        if (!sets || !numbers) return sets ?? numbers;
        const never = new Promise<never>(() => {});
        return Promise.race([sets.then(answer => answer ?? never), numbers.then(answer => answer ?? never),
            Promise.all([sets, numbers]).then(([a, b]) => a ?? b)]);
    }

    private nativeProof(o: Obligation, from: readonly string[]): Decision & { op: 'proof' } {
        return { op: 'proof', solver: 'cvc5', from, uses: from.flatMap(name => o.origins.get(name) ?? []), usesGoal: true };
    }

    private async finiteSets(program: string, o: Obligation, problem: Problem, claim: Claim, seconds: number, signal: AbortSignal): Promise<Exclude<Decision, { op: 'nothing' }> | undefined> {
        const options = ['--lang=smt2', '--dump-unsat-cores', '--tlimit=' + Math.max(1, Math.floor(seconds * 1000))];
        if (o.model) {
            options.push('--dump-models');
            if (!o.text.includes('set.card')) options.push('--finite-model-find');
        }
        const output = await told(program, options, o.text, seconds, signal, true).catch((error: Error) => {
            if (this.engines.cvc5) this.engines.failed('cvc5', `cvc5 could not be started: ${error.message}`);
            this.engines.cvc5 = undefined;
            return '';
        });
        if (signal.aborted || output.includes('(error')) return;
        const core = coreOf(output, o);
        if (core) return this.nativeProof(o, core);
        if (!o.model || !output.startsWith('sat')) return;
        const model = countermodel(o.model, problem.names, output);
        if (!model) return;
        const shown = await this.examine(model, { ...problem.searches[0], names: problem.names, isExact: false }, claim);
        if (shown.doubt || shown.state === undefined) return;
        shown.shown?.forEach(type => this.shown.add(type));
        return { op: 'model', solver: 'cvc5', state: shown.state, plain: shown.plain, unsaid: shown.unsaid };
    }

    /** Look for a proof and for a situation at the same time, each for so many seconds. */
    private async calculatedBy(problem: Problem, numeric: Numeric, claim: Claim | undefined, seconds: number, signal: AbortSignal, until: number): Promise<Exclude<Decision, { op: 'nothing' }> | undefined> {
        const { engines } = this, stop = new AbortController(), own = AbortSignal.any([signal, stop.signal]), isBundled = () => typeof engines.z3 === 'object' && { solver: 'z3-wasm' as const };
        const proving = engines.solved(problem, seconds, own, until), searching = (async () => {
            for (const round of roundsOf(seconds)) for (let i = 0, allowance = new Allowance(round); i < PARTS.length; i++) {
                const parts = PARTS[i], found = await engines.solve(situationBy(numeric.text, numeric.singles, parts), allowance.left / (PARTS.length - i), own, until, allowance.waited);
                if (found.op !== 'model' || found.output === undefined) continue;
                const shown = await this.examine(found.output, numeric, claim);
                if (!shown.doubt) return shown;
            }
            return undefined;
        })();
        try {
            const never = new Promise<never>(() => {}), first = await Promise.race([proving.then(found => found.op === 'proof' ? found : never), searching.then(found => found ?? never), Promise.all([proving, searching])]);
            if (Array.isArray(first)) return undefined;
            if ('op' in first) return { ...this.proofBy(problem, first.from), ...isBundled() };
            first.shown?.forEach(type => this.shown.add(type));
            return { op: 'model', ...isBundled(), state: first.state, message: first.message, plain: first.plain, isVacuous: first.isVacuous, unsaid: first.unsaid };
        } finally {
            stop.abort();
            await Promise.allSettled([proving, searching]);
        }
    }

    /** What a goal follows from, if it has a proof. Why it has none is of no interest. */
    async follows(problem: Problem, seconds: number, end?: number): Promise<readonly Cause[] | undefined> {
        const found = await this.settles(problem, seconds, end);
        return found === 'model' ? undefined : found;
    }

    /**
     * What a goal follows from, or that there is a situation in which it is false,
     * whatever that is like. With `isHasty`, a situation that settles nothing, since it
     * is of a few numbers only, still leaves a proof little time.
     */
    private async settles(problem: Problem, most: number, end = Infinity, isHasty = false): Promise<readonly Cause[] | 'model' | undefined> {
        const asked = this.memory?.read(problem), how = this.how(isHasty ? 'hasty' : 'settled'), proof = asked && this.memory!.proofOf(asked);
        if (proof) return this.proofBy(problem, proof).uses;
        const { text, searches } = problem, [search] = searches;
        if (asked) {
            const { memory } = this, silence = memory!.silenceOf(asked, how);
            if ((search.isExact || problem.numeric) && memory!.counterexamplesOf(asked).some(one => one.key === asked.key)) return 'model';
            if (silence && (this.isRecall || silence.seconds >= most * ENOUGH)) return undefined;
        }
        if (this.isRecall) return undefined;
        return this.line.take(async () => {
            const { engines } = this, seconds = Math.min(most, (end - this.line.now()) / 1000);
            if (seconds < 0.1) return undefined;
            const stop = new AbortController(), signal = this.ended(stop);
            await engines.ready(signal);
            const until = performance.now() + seconds * 1000, { vampire, z3 } = engines;
            const calculating = z3 && (problem.numeric || !vampire) ? engines.solved(problem, vampire ? Math.min(seconds, QUICK) / 2 : seconds, signal, until) : undefined;
            const keep = (first: Outcome): readonly Cause[] | 'model' | undefined => {
                const isFalse = first.op === 'model';
                if (asked && !this.signal?.aborted) {
                    if (first.op === 'proof') this.memory!.keepProof(asked, first.from);
                    else if (isFalse) this.memory!.keepCounterexample(asked, { isBare: true });
                    else if (!engines.hasFailed) this.memory!.keepSilence(asked, how, { seconds });
                }
                return first.op === 'proof' ? this.proofBy(problem, first.from).uses : isFalse ? 'model' : undefined;
            };
            const told = (found: Outcome, isExact: boolean): Outcome => found.op === 'model' && !isExact ? { op: 'nothing' } : found;
            // What there is no proof of can still hold, if the problem says less of paths or sums than there is to say.
            const calculated = (found: Outcome) => told(found, !problem.isApproximated);
            const early = calculating && engines.isPrompt && await Promise.race([calculating, pause(AHEAD, signal)]);
            if (early && calculated(early).op !== 'nothing') return keep(early);
            const proving = engines.prove(PROOF, text, seconds, signal), never = new Promise<never>(() => {});
            const searching = (async (): Promise<Outcome> => {
                if (!search.isExact) return isHasty ? look(engines, search, seconds, signal) : proving;
                const exact = searches.filter(one => one.isExact);
                for (const one of exact) {
                    const left = (until - performance.now()) / 1000, outcome = left > 0 && await look(engines, one, one === exact.at(-1) ? left : left * one.share, signal);
                    if (outcome && outcome.op === 'model') return outcome;
                }
                return proving;
            })();
            const asking = Promise.race([proving, searching.then(async outcome => {
                if (outcome.op !== 'model') return proving;
                if (!search.isExact) await pause(LITTLE, signal);
                return outcome;
            })]).then(async found => {
                const own = told(found, search.isExact);
                return own.op === 'nothing' && calculating ? calculated(await calculating) : own;
            });
            try {
                // What settles nothing should not end the wait for the prover.
                return keep(await Promise.race([asking, calculating?.then(calculated).then(found => found.op === 'nothing' ? never : found) ?? never]));
            } finally {
                stop.abort();
                await Promise.allSettled([proving, searching, calculating]);
            }
        });
    }

    /** A short try, of which many are needed. Without an exact search only the end of the time tells that there is no proof. */
    private briefly = (problem: Problem, end: number, isHasty = false) => this.settles(problem, Math.min(this.seconds, problem.searches[0].isExact ? 2 : 1), end, isHasty);

    /**
     * What a proof cannot do without. A proof shows that some statements are enough,
     * and has often gone through others by the way. Each is left out in turn, all at the
     * same time: whatever is still proved without one is proved from less, and a statement
     * without which it is not is needed, also by what is left later.
     */
    async needed(problem: Problem, uses: readonly Cause[], end: number): Promise<readonly Cause[]> {
        if (this.isRecall) {
            // What was found then is what is known now, and the memory knows the shortest proof.
            const known = this.memory!.proofOf(this.memory!.read(problem));
            return distinct(known ? this.proofBy(problem, known).uses : uses);
        }
        const needed = new Set<string>();
        for (let rest = distinct(uses); ;) {
            const open = rest.filter(cause => !needed.has(statementOf(cause)));
            const tried = await Promise.all(open.map(async cause => ({ cause, found: await this.briefly(keeping(problem, rest.filter(c => c !== cause)), end, true) })));
            let least: Cause[] | undefined;
            for (const { cause, found } of tried) {
                if (!found || found === 'model') { needed.add(statementOf(cause)); continue; }
                const proved = new Set(found.map(statementOf)), kept = rest.filter(c => c !== cause && proved.has(statementOf(c)));
                if (!least || kept.length < least.length) least = kept;
            }
            if (!least) return rest;
            rest = least;
        }
    }

    /**
     * The axioms of which it is enough to leave out one, while all others stay, for
     * something to be possible. If there are none, something else excludes it as well.
     */
    private async curesOf(problem: Problem, uses: readonly Cause[], end: number): Promise<readonly Cause[]> {
        const axioms = uses.filter(cause => cause.form);
        const found = await Promise.all(axioms.map(axiom => this.briefly(leavingOut(problem, cause => statementOf(cause) === statementOf(axiom)), end)));
        return axioms.filter((_, i) => found[i] === 'model');
    }

    /** Why the axioms contradict each other. */
    async contradictionOf(consistency: Problem, proof: readonly Cause[]): Promise<Conflict> {
        const end = this.line.now() + this.seconds * 1000, uses = await this.needed(consistency, proof, end);
        return { uses, impossible: [], cures: await this.curesOf(consistency, uses, end) };
    }

    /**
     * Why each of these can have no instance or cannot be satisfied. One mistake often
     * empties many types, since those that need an instance of an impossible type are
     * impossible too. They are one conflict, with the type in front that takes the
     * fewest statements to exclude, since that is the closest to the reason.
     */
    async conflictsOf(all: readonly Exclusion<Impossible>[], claims: readonly Exclusion<Question>[]): Promise<Conflict[]> {
        const end = this.line.now() + this.seconds * 1000, isAxiom = (cause: Cause) => !!cause.form, reduced = new Map<Exclusion<unknown>, Promise<readonly Cause[]>>();
        const reduce = (one: Exclusion<unknown>) => {
            const known = reduced.get(one) ?? this.needed(one.problem, one.uses, end);
            reduced.set(one, known);
            return known;
        };
        const alone = Promise.all(claims.map(async claim => {
            const uses = await reduce(claim);
            return { uses, impossible: [], claim: claim.of, cures: await this.curesOf(claim.problem, uses, end) };
        }));
        const conflicts: { first: Exclusion<Impossible>; uses: readonly Cause[]; impossible: Impossible[] }[] = [];
        for (let open = [...all].sort((a, b) => distinct(a.uses).length - distinct(b.uses).length); open.length;) {
            // Without exact searches, each reduction takes seconds.
            const some = open.slice(0, open[0].problem.searches[0].isExact ? 4 : 1), sizes = (await Promise.all(some.map(reduce))).map(uses => uses.length);
            const first = some[sizes.indexOf(Math.min(...sizes))], others = open.filter(one => one !== first), uses = await reduce(first);
            const said = new Set(uses.map(statementOf)), isOther = (cause: Cause) => isAxiom(cause) && !said.has(statementOf(cause));
            // Whichever declarations lead from one to the other, no further axiom is needed.
            const isSame = await Promise.all(others.map(async other =>
                uses.some(isAxiom) && (!other.uses.some(isOther) || Array.isArray(await this.briefly(leavingOut(other.problem, isOther), end)))));
            // Where there is no axiom, one that needs further declarations is a consequence too.
            const within = uses.some(isAxiom) ? undefined : conflicts.find(conflict => conflict.uses.length && conflict.uses.every(cause => said.has(statementOf(cause))));
            const own = [first, ...others.filter((_, i) => isSame[i])].map(one => one.of);
            if (within) within.impossible.push(...own); else conflicts.push({ first, uses, impossible: own });
            open = others.filter((_, i) => !isSame[i]);
        }
        return [...await Promise.all(conflicts.map(async ({ first, uses, impossible }) => ({ uses, impossible, cures: await this.curesOf(first.problem, uses, end) }))), ...await alone];
    }

    /**
     * Which invariants follow from everything else, and from what. All of these
     * questions together have the time of one conjecture, and each of them a short try
     * first, so that one that takes long does not keep the others from being answered.
     */
    async implied(all: readonly Invariant[]): Promise<{ implied: Implied[]; undecided: Claim[] }> {
        const start = this.line.now(), end = start + this.seconds * 1000, last = end + this.seconds * 1000, proofs = new Map<Invariant, readonly Cause[]>(), needed = new Set<Invariant>();
        const decide = async (one: Invariant, most: number): Promise<void> => {
            const parts = await Promise.all(one.parts.map(async ({ claim, problem, confirmed }): Promise<readonly Cause[] | 'model' | undefined> => {
                if (this.isRecall && !this.memory!.wasAsked(claim)) { this.unasked.add(one.claim); return undefined; }
                if (!this.isRecall) this.memory?.keepAsked(claim);
                const open = await this.written(problem), known = this.memory?.proofOf(this.memory.read(open));
                if (known) return this.proofBy(open, known).uses;
                if (open.searches[0].isExact) {
                    const found = await this.settles(open, most, end);
                    if (this.isRecall && !found && !this.memory!.silenceOf(this.memory!.read(open), this.how('settled'))) this.unasked.add(one.claim);
                    return found;
                }
                const found = await this.ask(confirmed, claim, most, end);
                if (found.op === 'nothing' && found.isUnasked) this.unasked.add(one.claim);
                return found.op === 'proof' ? found.uses : found.op === 'model' ? 'model' : undefined;
            }));
            // It takes only one thing that does not follow.
            if (parts.includes('model')) needed.add(one);
            else if (parts.every(uses => Array.isArray(uses))) proofs.set(one, parts.flat() as Cause[]);
        };
        // A state that breaks nothing else shows what a prover would have to find. One that contradicts a proof settles nothing.
        const { evidence } = this.options, broken = all.filter(one => evidence?.breaking(one.claim)), asked = all.filter(one => !broken.includes(one));
        for (const one of broken) if (!await this.isKnown(one)) needed.add(one);
        const isOpen = (one: Invariant) => !proofs.has(one) && !needed.has(one);
        await Promise.all(asked.map(one => decide(one, Math.min(this.seconds, 2))));
        const found = await Promise.all(asked.map(async (one): Promise<Implied[]> => {
            if (isOpen(one) && !this.isRecall) await decide(one, this.seconds);
            const proof = proofs.get(one);
            if (!proof) return [];
            const excluded = await this.idleness(one, last);
            if (excluded) return [{ one, uses: excluded, isIdle: true }];
            return [{ one, uses: distinct((await Promise.all(one.parts.map(part => this.written(part.problem).then(problem => this.needed(problem, proof, last))))).flat()) }];
        }));
        return { implied: found.flat(), undecided: all.filter(isOpen).map(one => one.claim).filter(claim => !this.unasked.has(claim)) };
    }

    /** Whether there is a proof of all that an invariant says, which is remembered. */
    private async isKnown({ parts }: Invariant): Promise<boolean> {
        const { memory } = this;
        return !!memory && !memory.isEmpty && (await Promise.all(parts.map(part => this.written(part.problem)))).every(problem => memory.proofOf(memory.read(problem)));
    }

    /** What a condition that nothing satisfies is excluded by, if that is so of each thing that an invariant says. */
    private async idleness({ parts }: Invariant, end: number): Promise<readonly Cause[] | undefined> {
        if (!parts.length || !parts.every(part => part.idle)) return undefined;
        const found = await Promise.all(parts.map(async part => {
            const problem = await this.written(part.idle!), uses = await this.briefly(problem, end);
            return Array.isArray(uses) ? this.needed(problem, uses, end) : undefined;
        }));
        return found.every(uses => uses) ? distinct(found.flatMap(uses => uses!)) : undefined;
    }

    /**
     * The same, with which of them no longer follow once the others have gone, as one of
     * two that say the same. The later one goes, since it is what repeats the earlier. What
     * goes is explained by what remains, or two could each be all that the other follows from.
     */
    async parted(all: readonly Implied[]): Promise<Implied[]> {
        const end = this.line.now() + this.seconds * 1000, gone = new Set<string>(), stays = new Set<Implied>(), isGone = (cause: Cause) => gone.has(statementOf(cause));
        const without = async ({ one }: Implied) => {
            const problems = (await Promise.all(one.parts.map(part => this.written(part.problem)))).map(problem => leavingOut(problem, isGone)), found = await Promise.all(problems.map(problem => this.briefly(problem, end, true)));
            return found.every(uses => Array.isArray(uses)) ? problems.map((problem, i) => ({ problem, uses: found[i] as readonly Cause[] })) : undefined;
        };
        for (const implied of [...all].reverse()) {
            if (!implied.uses.some(isGone) || await without(implied)) gone.add(statementOf(causeOf(implied.one.claim.axiom))); else stays.add(implied);
        }
        return Promise.all(all.map(async implied => {
            if (stays.has(implied)) return { ...implied, stays: true };
            const proofs = !implied.isIdle && implied.uses.some(isGone) ? await without(implied) : undefined;
            return proofs ? { ...implied, uses: distinct((await Promise.all(proofs.map(({ problem, uses }) => this.needed(problem, uses, end)))).flat()) } : implied;
        }));
    }

    /**
     * Look for a state that shows something, or else for one that shows less.
     * The search has no more than a few seconds where another state would do as well.
     */
    async example(all: readonly Sought[]): Promise<Found> {
        let doubtful: Pick<Found, 'doubt' | 'seconds' | 'isUnasked' | 'saved'> & { uses?: readonly Cause[] } | undefined, unwritten: Found | undefined, uses: readonly Cause[] = [];
        // What somebody saved is worth more than a better one that has to be looked for.
        const excluded = new Set<string>(), known = all.find(({ claim }) => { const found = this.options.evidence?.of(claim); return !!found && !found.isVacuous; });
        for (const [i, { claim, problem, isNeeded }] of (known ? [known] : all).entries()) {
            const asked = await this.written(problem), found = await this.ask(asked, claim, isNeeded || known || i === all.length - 1 ? this.seconds : Math.min(this.seconds, 3));
            if (found.op === 'model') {
                const { state, message, plain, isVacuous, saved, unsaid } = found;
                if (state !== undefined) return { verdict: 'found', state, message, plain, claim, uses: [], ...saved && { saved }, ...unsaid && { unsaid }, ...isVacuous && { isVacuous }, ...isVacuous && claim.example?.side?.premises.some(premise => excluded.has(premise)) && { isAlwaysVacuous: true } };
                unwritten ??= { verdict: 'found', uses: [] };
            } else if (found.op === 'nothing') { if (isNeeded || !doubtful) doubtful = found; }
            else {
                uses = found.uses;
                excluded.add(claim.name);
                if (!found.usesGoal) this.contradiction ??= uses;
                if (isNeeded || !found.usesGoal) return { verdict: 'none', uses: found.usesGoal ? await this.needed(asked, uses, this.line.now() + this.seconds * 1000) : distinct(uses) };
            }
        }
        return unwritten ?? (doubtful ? { verdict: 'undecided', uses: doubtful.uses ?? [], doubt: doubtful.doubt, seconds: doubtful.seconds, ...doubtful.saved && { saved: doubtful.saved }, ...doubtful.isUnasked && { isUnasked: true } } : { verdict: 'none', uses: distinct(uses) });
    }

    /** Each thing that an invariant says can be broken. If all of them follow from the other axioms, so does the invariant. */
    async violation(all: readonly Sought[]): Promise<Found> {
        let undecided: Found | undefined;
        const uses: Cause[] = [];
        for (const sought of all) {
            const found = await this.example([sought]);
            if (found.verdict === 'found' && found.state !== undefined) return found;
            if (found.verdict === 'none') uses.push(...found.uses);
            else if (undecided?.verdict !== 'found') undecided = found;
        }
        return undecided ?? { verdict: 'none', uses: distinct(uses) };
    }

    async possible({ claims, lineageOf, together }: Possibilities): Promise<Possible> {
        // All of these questions together have the time of one conjecture, and that begins when the first has its turn.
        const line = this.line.beside(), known = new Set<string>(), impossible = new Map<string, readonly Cause[]>(), undecided: { claim: Possibility; doubt: Doubt; isUnasked?: boolean }[] = [], until = line.now() + this.seconds * 1000;
        const claimOf = new Map(claims.map(claim => [claim.name, claim])), isBelow = (name: string) => [...lineageOf(name)].some(other => other !== name && impossible.has(other));
        const isOpen = ({ name }: Possibility) => !known.has(name) && !impossible.has(name) && !isBelow(name);
        for (const claim of claims) if (this.options.evidence?.has(claim)) for (const one of lineageOf(claim.name)) known.add(one);

        /** Find out about a few of them with one situation, or else about each. */
        const settle = async (some: string[]): Promise<void> => {
            while (some.length) {
                const found = await this.ask(together(some), { ...claimOf.get(some[0])!, possible: some.map(name => claimOf.get(name)!) }, 3, until, line), [first, ...others] = some;
                if (found.op === 'model') {
                    // What is possible for a type is so for every type above it.
                    for (const name of some) for (const one of lineageOf(name)) known.add(one);
                    return;
                }
                const to = found.op === 'proof' ? some.filter((_, i) => found.from.includes(`some_${i}`)) : [];
                if (found.op === 'proof' && to.length < 2) {
                    if (!to.length) { this.contradiction = found.uses; return; }
                    impossible.set(to[0], found.uses);
                    some = some.filter(name => name !== to[0]);
                    continue;
                }
                if (!others.length) {
                    if (found.op === 'nothing') undecided.push({ claim: claimOf.get(first)!, doubt: found.doubt, isUnasked: found.isUnasked });
                    return;
                }
                // Some of them exclude each other, or there are too many at a time.
                const apart = to.length ? [to[0]] : some.slice(some.length >> 1);
                await settle(apart);
                some = some.filter(name => !apart.includes(name));
            }
        };

        // The types come first, since a relation is impossible anyway where one of its ends is.
        const [types, members] = [claims.filter(c => c.kind === 'type'), claims.filter(c => c.kind !== 'type')];
        await Promise.all([types, members].flatMap(all => {
            const lowest = all.filter(isOpen).filter(({ name }) => !all.some(other => other.name !== name && lineageOf(other.name).has(name))).map(c => c.name);
            return Array.from({ length: Math.ceil(lowest.length / GROUP) }, (_, i) => settle(lowest.slice(i * GROUP, (i + 1) * GROUP)));
        }));
        // The most general first, since nothing below an impossible type needs to be asked about.
        const asked = new Set(undecided.map(u => u.claim)), rest = () => claims.filter(claim => isOpen(claim) && !asked.has(claim)).slice(0, this.turns.most);
        for (let next = rest(); next.length; next = rest()) await Promise.all(next.map(claim => { asked.add(claim); return settle([claim.name]); }));
        const highest = claims.filter(c => impossible.has(c.name) && !isBelow(c.name)).sort((a, b) => a.at.source.localeCompare(b.at.source) || a.at.line - b.at.line || a.at.column - b.at.column);
        return {
            impossible: highest.map(claim => ({ claim, uses: distinct(impossible.get(claim.name)!), below: (claim.kind === 'type' ? types : members).map(c => c.name).filter(name => name !== claim.name && lineageOf(name).has(claim.name)) })),
            undecided: undecided.filter(({ claim }) => !known.has(claim.name) && !isBelow(claim.name))
        };
    }
}

/** Something impossible, or a claim whose condition nothing satisfies, with the problem that has a proof of it and what that uses. */
interface Exclusion<T> { readonly problem: Problem; readonly uses: readonly Cause[]; readonly of: T }

/** An invariant that has a proof, with what that needs. */
interface Implied { readonly one: Invariant; readonly uses: readonly Cause[]; readonly isIdle?: boolean }

/** The part of the time in which a question had no answer that is enough not to ask it again. Several that share a time have less than all of it. */
const ENOUGH = 0.5;

/** The seconds that Z3 has beside Vampire to look for a situation, and for a proof. It answers most at once, and hardly any later. */
const QUICK = 1;

/** All at once would leave a way that finds something soon to wait for one that never does. */
const roundsOf = (seconds: number): number[] => seconds > QUICK * 1.5 ? [QUICK, seconds - QUICK] : [seconds];

/** With as many things of a kind, it is better to begin with them, and with more than a crowd the problem becomes too long for that. */
const MANY = 7, CROWD = 64;

/** The milliseconds after its time that the bundled solver has to say what it found, before it is interrupted. */
const SLACK = 250;

/** A problem without calculations, for a solver that is asked because there is no other. */
const plainly = ({ searches: [search], singles }: Problem): Numeric => ({ ...search, singles, isExact: false });

/** The milliseconds that it has before the prover begins, which then need not begin for most questions. */
const AHEAD = 200;

/** The seconds to find out what a proof of Z3 needs. */
const SHORTENING = 2;

/** The milliseconds that a proof still gets where it is unlikely that there is one. */
const LITTLE = 300;

/** How many types one situation should have an instance of, or how many relations a link. With more, it is harder to find than several smaller ones. */
const GROUP = 8;

/** What a proof rests on, each once, and what an author wrote as an axiom first. */
function distinct(uses: readonly Cause[]): Cause[] {
    const found = new Map(uses.filter(u => u.label).map(u => [statementOf(u), u]));
    return [...found.values()].sort((a, b) => Number(!!b.form) - Number(!!a.form) || (a.at?.source ?? '').localeCompare(b.at?.source ?? '') || (a.at?.line ?? 0) - (b.at?.line ?? 0));
}

/** What to find out about the axioms of one ontology. */
export interface Plan {
    readonly consistency: Problem;
    readonly questions: readonly Question[];
    readonly possibilities: Possibilities;
    /** Whether to find out about all possibilities, and not only about those that a claim needs. */
    readonly isEverything?: boolean;
    readonly invariants?: readonly Invariant[];
    readonly examples?: readonly Examples[];
    readonly situations?: readonly Sought[];
}

export interface ProveOptions {
    readonly program?: string;
    /** Z3, if there is one. It is asked first where the axioms calculate. */
    readonly solver?: Z3Solver;
    /** Optional native finite-set solver. */
    readonly cvc5?: string;
    /** Learns which of them did not work, and why. The others go on without it. */
    readonly failed?: (name: string, why: string) => void;
    /** For each claim, and for the question whether the axioms are consistent. */
    readonly seconds: number;
    /** Whether some state is known to satisfy the axioms. */
    readonly isConsistent: boolean;
    /** What the saved states show. The prover is asked only what this does not answer. */
    readonly evidence?: Evidence;
    readonly examine: Examine;
    readonly reexamine?: Reexamine;
    readonly compare?: Compare;
    /** What the prover said before. It is asked only what this does not answer. */
    readonly memory?: ProofMemory;
    /** Whether to ask only the memory, which needs no prover. */
    readonly isRecall?: boolean;
    /** Shares the processors with whoever else asks. Without it, that is everybody in this process. */
    readonly turns?: Turns;
    /** Learns when every question waits for those of others, and when that is over. */
    readonly waits?: (isWaiting: boolean) => void;
    /** The answer can now be recalled while other questions are still running. */
    readonly answered?: () => void;
    /** Ends every run, and rejects the promise of the answers. */
    readonly signal?: AbortSignal;
}

/**
 * What the two sides of an independence claim come to. It takes a state for
 * either of them, since a situation that no state can say is one that nobody can
 * look at. If there is none for one side, the axioms settle the formula, or
 * contradict each other, which has to be known not to be so.
 */
function settled({ true: isTrue, false: isFalse }: NonNullable<Answer['sides']>, isConsistent: boolean): Omit<Answer, 'milliseconds'> {
    const [whenTrue, whenFalse] = [isTrue, isFalse].map((found): Found => found.verdict === 'found' && found.state === undefined ? { verdict: 'undecided', uses: [], doubt: 'unconfirmed' } : found);
    const sides = { true: whenTrue, false: whenFalse }, both = [whenTrue, whenFalse], none = both.find(side => side.verdict === 'none'), open = both.find(side => side.verdict === 'undecided');
    if (none) return { verdict: isConsistent ? 'refuted' : 'undecided', uses: none.uses, forced: none === whenFalse, sides, ...!isConsistent && { doubt: open?.doubt, seconds: open?.seconds } };
    return open ? { verdict: 'undecided', uses: [], doubt: open.doubt, seconds: open.seconds, sides } : { verdict: 'independent', uses: [], sides };
}

/** Decide each question as far as the prover can. */
export async function prove({ consistency, questions, possibilities, isEverything, invariants, examples = [], situations = [] }: Plan, options: ProveOptions): Promise<Answers> {
    requireStandalone(consistency.scope);
    if (options.evidence) requireStandalone(options.evidence.scope);
    const { seconds, evidence, signal, memory, isRecall } = options, isConsistent = options.isConsistent || !!evidence?.isConsistent, unasked = new Map<Question, Earlier | undefined>(), sided = new Map<Question, NonNullable<Answer['sides']> & { milliseconds: number }>();
    const contradictory = async (uses: readonly Cause[]): Promise<Answers> => ({ scope: consistency.scope, consistency: isConsistent ? 'disputed' : 'contradictory', conflicts: [await prover.contradictionOf(consistency, uses)], answers: new Map(), examples: [], situations: [] });
    const prover = new Prover(options, options.turns ?? everybody);
    const first = isConsistent ? undefined : await prover.ask(consistency);
    signal?.throwIfAborted();
    if (first?.op === 'proof') return contradictory(first.uses);
    const answers = new Map<Question, Answer>(), idle = new Map<Question, readonly Cause[]>();
    let possible: Possible | undefined;
    const decided = Promise.all([
        ...questions.map(async question => {
            const start = performance.now(), { sides } = question;
            if (sides) {
                const [isTrue, isFalse] = await Promise.all([prover.example(sides.true), prover.example(sides.false)]);
                const why = isFalse.verdict === 'none' && question.idle ? await prover.follows(question.idle, Math.min(seconds, 2)) : undefined;
                if (why) idle.set(question, why);
                sided.set(question, { true: isTrue, false: isFalse, milliseconds: Math.round(performance.now() - start) });
                options.answered?.();
                return;
            }
            const found = await prover.ask(() => question.problem, question);
            if (found.op === 'proof' && !found.usesGoal) { prover.contradiction = found.uses; return; }
            if (found.op === 'nothing' && found.isUnasked) { unasked.set(question, memory!.wasAsked(question) ? memory!.earlierOf(memory!.read(question.problem)) : undefined); return; }
            const why = found.op === 'proof' && question.idle ? await prover.follows(question.idle, Math.min(seconds, 2)) : undefined, milliseconds = Math.round(performance.now() - start);
            if (why) idle.set(question, why);
            const saved = found.op !== 'proof' && found.saved && { saved: found.saved };
            const solver = found.op !== 'nothing' && found.solver && { solver: found.solver };
            answers.set(question, found.op === 'proof' ? { verdict: 'proved', ...solver, uses: distinct(found.uses), ...why && { isIdle: true }, milliseconds }
                : found.op === 'model' ? { verdict: 'refuted', ...solver, uses: [], ...found.state !== undefined && { state: found.state }, ...saved, ...found.unsaid && { unsaid: found.unsaid }, milliseconds }
                    : { verdict: 'undecided', uses: distinct(found.uses ?? []), doubt: found.doubt, seconds: found.seconds, ...saved, milliseconds });
            options.answered?.();
        }),
        ...isEverything ? [prover.possible(possibilities).then(found => { possible = found; })] : []
    ]), exemplified = Promise.all(examples.map(async (asked): Promise<Exemplified> => {
        const { statement, satisfied, broken } = asked, [holds, fails] = await Promise.all([prover.example(satisfied), broken && prover.violation(broken)]);
        if (!fails) return { statement, satisfied: holds };
        // One state can be enough to find the other one, of which the prover may not know.
        const near = [holds, fails].some(found => found.verdict === 'none') && fails.plain === undefined ? undefined : await options.compare?.(asked, holds, fails), better = (found: Found, shown?: Shown): Found => shown ? { verdict: 'found', uses: [], ...shown } : found;
        return { statement, satisfied: better(holds, near?.satisfied), broken: better(fails, near?.broken), ...near?.change !== undefined && { change: near.change } };
    })), shown = Promise.all(situations.map(async sought => ({ claim: sought.claim, found: await prover.example([sought]) })));
    await Promise.all([decided, exemplified, shown]);
    signal?.throwIfAborted();
    for (const { true: isTrue, false: isFalse } of sided.values()) if (isTrue.verdict === 'none' && isFalse.verdict === 'none') prover.contradiction ??= distinct([...isTrue.uses, ...isFalse.uses]);
    if (prover.contradiction) return contradictory(prover.contradiction);
    // Whichever state was found satisfies the axioms.
    const isKnown = !first || first.op === 'model' || [...answers.values(), ...[...sided.values()].flatMap(sides => [sides.true, sides.false])].some(found => found.state !== undefined);
    for (const [question, sides] of sided) {
        const answer = settled(sides, isKnown), earlier = () => (['true', 'false'] as const).map(side => question.sides![side].map(({ claim, problem }) => memory!.wasAsked(claim) ? memory!.earlierOf(memory!.read(problem())) : undefined));
        if (answer.verdict !== 'undecided' || !sides.true.isUnasked && !sides.false.isUnasked) { answers.set(question, { ...answer, ...idle.has(question) && { isIdle: true }, milliseconds: sides.milliseconds }); continue; }
        const known = earlier();
        unasked.set(question, known.every(side => side.includes('refuted')) ? 'independent' : known.some(side => side.at(-1) === 'proved') ? 'refuted' : undefined);
    }
    // A counterexample to something else can be the first state that shows one.
    const doubtful = (possible?.undecided ?? []).filter(({ claim }) => !prover.shown.has(claim.name));
    if (possible) possible = { ...possible, undecided: doubtful.filter(one => !one.isUnasked) };
    const empty: Exclusion<Impossible>[] = (possible?.impossible ?? []).map(({ uses, ...one }) => ({ problem: possibilities.together([one.claim.name]), uses, of: one })), unmet: Exclusion<Question>[] = [];
    const claimOf = (name: string) => possibilities.claims.find(claim => claim.name === name)!;
    /** The impossible type, relation or attribute that is why nothing satisfies a condition. */
    const missingOf = async (needs: readonly string[]): Promise<Possibility | undefined> => {
        const isNone = (name: string) => empty.some(({ of: { claim, below } }) => claim.name === name || below.includes(name));
        // Nor is there a value of a relation if one of its ends is a type without instances.
        const known = needs.find(isNone) ?? needs.flatMap(name => [...possibilities.lineageOf(name)]).find(isNone);
        // What was found possible, or could not be decided in all its time, is not asked about again.
        if (known || possible) return known === undefined ? undefined : claimOf(known);
        for (const name of needs) {
            if (evidence?.has(claimOf(name))) continue;
            const claim = claimOf(name), problem = possibilities.together([name]), found = await prover.follows(problem, Math.min(seconds, 2));
            if (!found) continue;
            empty.push({ problem, uses: found, of: { claim, below: [] } });
            return claim;
        }
        return undefined;
    };
    for (const question of questions) {
        const uses = idle.get(question);
        if (!uses) continue;
        const missing = await missingOf(question.needs);
        if (missing) answers.set(question, { ...answers.get(question)!, missing });
        else unmet.push({ problem: question.idle!, uses, of: question });
    }
    // An axiom about a type that can have no instance is not what is wrong, and a state that breaks it would only distract from that.
    const explained = await Promise.all((await exemplified).map(async (one, i): Promise<Exemplified> => {
        const missing = one.satisfied.verdict === 'none' ? await missingOf(examples[i].needs) : undefined;
        return missing === undefined ? one : { statement: one.statement, satisfied: one.satisfied, missing };
    }));
    const { implied, undecided } = await prover.implied(invariants ?? []), followed: Implied[] = [];
    // Whatever is said of something impossible follows. What is wrong is that it is impossible, and the conflict says so.
    for (const reason of implied) if (!reason.isIdle || !await missingOf(reason.one.needs)) followed.push(reason);
    const redundant = (await prover.parted(followed)).map(({ one, ...reason }) => ({ claim: one.claim, ...reason }));
    // A condition that contradicts itself is in conflict with nothing.
    const conflicts = (await prover.conflictsOf(empty, unmet)).filter(({ uses, impossible }) => uses.length || impossible.length);
    signal?.throwIfAborted();
    return { scope: consistency.scope, consistency: isKnown ? 'consistent' : 'undecided', conflicts, answers, examples: explained, situations: await shown, ...possible && { possible },
        ...invariants && { invariants: { undecided, redundant } },
        ...isRecall && { open: { questions: unasked, isRest: first?.op === 'nothing' && !!first.isUnasked || doubtful.some(one => one.isUnasked) || prover.unasked.size > 0 } } };
}
