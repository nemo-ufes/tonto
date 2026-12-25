import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { delimiter, join } from 'node:path';
import { causeOf, statementOf, type Cause } from './state/causes.js';
import type { Statement } from './state/examples.js';
import { keeping, leavingOut, type Claim, type Examples, type Invariant, type Problem, type Question, type Search, type Sought, type Types } from './state/questions.js';

/** What is known of a claim about an ontology. A refuted one is false in some situation that the axioms admit. */
export type Verdict = 'proved' | 'refuted' | 'undecided';

/** Why a claim is undecided. */
export type Doubt =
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
    | 'unconfirmed';

export interface Answer {
    readonly verdict: Verdict;
    /** The axioms and declarations of a proof. */
    readonly uses: readonly Cause[];
    readonly doubt?: Doubt;
    /** Whether nothing can satisfy the condition of a claim that is proved. */
    readonly isIdle?: boolean;
    /** The type of which it needs an instance and no state has one, which is why. */
    readonly missing?: string;
    /** A state in which a refuted claim is false, unless a state has no way to say it. */
    readonly state?: string;
    readonly milliseconds: number;
}

/** Which types can have instances. */
export interface Possible {
    /** The types that can have none, and the types below each of them, which then cannot either. */
    readonly impossible: readonly (ImpossibleType & { readonly uses: readonly Cause[] })[];
    readonly undecided: readonly { readonly claim: Claim; readonly doubt: Doubt }[];
}

export interface ImpossibleType { readonly claim: Claim; readonly below: readonly string[] }

/** Statements that no state satisfies together, or none that has an instance of some types. */
export interface Conflict {
    /** Each of them is needed for the conflict, as far as the prover could tell. What an author wrote as an axiom comes first. */
    readonly uses: readonly Cause[];
    /** The types that can have no instance: first the one that these statements exclude, and then those that need it. */
    readonly types: readonly ImpossibleType[];
    /** Or else the claim whose condition they keep from being satisfied. */
    readonly claim?: Question;
    /** The axioms of which it is enough to leave out one, for the first of the types if there is any. */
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
    /** What an evaluation of the state reports, if it breaks an invariant. */
    readonly message?: string;
    /** What excludes one. */
    readonly uses: readonly Cause[];
    readonly doubt?: Doubt;
}

/** The examples of an axiom. No state breaks a definition. */
export interface Exemplified { readonly statement: Statement; readonly satisfied: Found; readonly broken?: Found }

export interface Answers {
    /** Whether the axioms contradict each other, in which case everything follows from them and no claim is examined. */
    readonly consistency: 'consistent' | 'contradictory' | 'undecided';
    /** What excludes what. Axioms that contradict each other are one conflict, about no type. */
    readonly conflicts: readonly Conflict[];
    readonly answers: ReadonlyMap<Question, Answer>;
    readonly types?: Possible;
    /** The invariants that follow from everything else, and those of which that is not known. */
    readonly invariants?: { readonly redundant: readonly Redundant[]; readonly undecided: readonly Claim[] };
    readonly examples: readonly Exemplified[];
    readonly situations: readonly { readonly claim: Claim; readonly found: Found }[];
}

/** Why nothing can be proved: there is no prover, which `isMissing` says, it cannot read a problem, or the question is none. */
export class ProveError extends Error {
    constructor(message: string, readonly isMissing = false) { super(message); }
}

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
        throw new ProveError(`The environment variable VAMPIRE names ${given}, which is no program.`, true);
    }
    const found = [...PATH.split(delimiter).filter(Boolean), ...usual].map(folder => join(folder, process.platform === 'win32' ? 'vampire.exe' : 'vampire')).find(isProgram);
    if (!found) throw new ProveError('A proof needs the theorem prover Vampire, which was not found. Install it, as with "brew install vampire" or from https://vprover.github.io, or name its program in the environment variable VAMPIRE.', true);
    return found;
}

/** What a prover calls itself, as "Vampire 5.1.2", or nothing if it does not say. */
export const nameOf = (program: string): Promise<string | undefined> => new Promise(resolve => {
    execFile(program, ['--version'], { timeout: 3000 }, (_, said) => resolve(/\bVampire \d[\w.]*/.exec(said)?.[0])).stdin?.end();
});

/** What one run says: the statements of a proof, that there is a model, or neither. */
type Outcome = { op: 'proof'; from: readonly string[] } | { op: 'model'; output: string } | { op: 'nothing' };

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

/** Run the prover on a text that it reads from its input. It stops by itself when its time is up, and `signal` stops it before. */
function run(program: string, options: readonly string[], text: string, seconds: number, signal: AbortSignal): Promise<Outcome> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) { resolve({ op: 'nothing' }); return; }
        // A group of its own, so that all of it can be stopped.
        const child = spawn(program, [...options, '-t', `${Math.ceil(seconds * 10)}d`], { stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' }), output: Buffer[] = [];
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
            reject(new ProveError(`Vampire could not be started: ${error.message}`));
        });
        child.on('close', () => {
            ended();
            const said = Buffer.concat(output).toString('utf8'), status = /SZS status (\w+)/.exec(said)?.[1];
            if (status === 'Theorem' || status === 'Unsatisfiable' || status === 'ContradictoryAxioms') {
                resolve({ op: 'proof', from: [...said.matchAll(/\bfile\('[^']*',\s*'?(\w+)'?\)/g)].map(match => match[1]) });
            } else if (status === 'CounterSatisfiable' || status === 'Satisfiable') resolve({ op: 'model', output: said });
            else if (!signal.aborted && !status && /parse error|Parser exception|User error/i.test(said)) {
                reject(new ProveError(`Vampire could not read the problem. It says: ${/.*(?:parse error|User error).*/i.exec(said)?.[0].replace(/^%\s*/, '') ?? 'Parser exception'}`));
            } else resolve({ op: 'nothing' });
        });
    });
}

/**
 * What an evaluator makes of a situation that the prover describes: a state in
 * which the claim is false, or why it settles nothing. A situation that has no
 * state still counts if the search for it was exact. `shown` are the types that a state has instances of.
 */
export type Examine = (output: string, search: Search, claim?: Claim) => Promise<Shown & { readonly shown?: ReadonlySet<string>; readonly doubt?: undefined } | { readonly doubt: Doubt }>;
interface Shown { readonly state?: string; readonly message?: string }

type Decision = { op: 'proof'; from: readonly string[]; uses: readonly Cause[]; usesGoal: boolean } | { op: 'model' } & Shown | { op: 'nothing'; doubt: Doubt };

const PROOF = ['--mode', 'casc', '-p', 'tptp'],
    // Without the last option it leaves out what defines something that nothing else mentions, and to print the
    // model it then works that out from every combination of values, which can take longer than any search.
    MODEL = ['-sa', 'fmb', '-fmbes', 'contour', '-p', 'on', '-updr', 'off'];

/** Asks a prover about the problems of one ontology. */
class Prover {
    /** The types of which some state has an instance. */
    readonly shown = new Set<string>();
    /** What a proof rests on that has no use for the question, and would prove its opposite as well. */
    contradiction?: readonly Cause[];
    private busy = 0;
    private readonly waiting: (() => void)[] = [];

    constructor(private readonly program: string, private readonly seconds: number, private readonly parallel: number, private readonly examine: Examine, private readonly signal?: AbortSignal) {}

    /** Not more than a few at a time. Each takes two processes. */
    private async inTurn<T>(work: () => Promise<T>): Promise<T> {
        if (this.busy >= this.parallel) await new Promise<void>(resolve => this.waiting.push(resolve));
        else this.busy++;
        try {
            return await work();
        } finally {
            const next = this.waiting.shift();
            if (next) next(); else this.busy--;
        }
    }

    /** Ends a question on its own, or with all of them. */
    private readonly ended = (stop: AbortController): AbortSignal => this.signal ? AbortSignal.any([this.signal, stop.signal]) : stop.signal;

    /**
     * Look for a proof and for a finite model at the same time, since only one of
     * them exists and nothing tells which. A search for a proof seldom ends where there
     * is none, and a model that needs infinitely many things is no situation.
     */
    ask(problem: Problem, claim?: Claim, most = this.seconds, end = Infinity): Promise<Decision> {
        return this.inTurn(async () => {
            const start = performance.now(), until = Math.min(start + most * 1000, end), seconds = (until - start) / 1000;
            if (seconds < 0.1) return { op: 'nothing', doubt: 'time' };
            const { text, origins, searches } = problem, stop = new AbortController(), signal = this.ended(stop);
            const proving = run(this.program, PROOF, text, seconds, signal);
            const examining = (async (): Promise<Shown & { doubt?: Doubt } | undefined> => {
                let last: Shown & { doubt?: Doubt } | undefined;
                for (const search of searches) {
                    const left = (until - performance.now()) / 1000, outcome = left > 0 ? await run(this.program, MODEL, search.text, left * search.share, signal) : undefined;
                    if (outcome?.op !== 'model') continue;
                    // That something is possible needs no example, unless the search could be wrong about it.
                    const found = search.isExact && (!claim || claim.types) ? {} : await this.examine(outcome.output, search, claim);
                    if (found.doubt) { last ??= found; continue; }
                    last = found;
                    found.shown?.forEach(type => this.shown.add(type));
                    break;
                }
                return last;
            })();
            try {
                const never = new Promise<never>(() => {});
                const first = await Promise.race([
                    proving.then(outcome => outcome.op === 'proof' ? outcome : never),
                    examining.then(found => found && !found.doubt ? { op: 'model' as const, state: found.state, message: found.message } : never),
                    Promise.all([proving, examining])
                ]);
                if (!Array.isArray(first)) {
                    if (first.op === 'model') return first;
                    const uses = [...new Set(first.from)].flatMap(name => origins.get(name) ?? []);
                    return { op: 'proof', from: first.from, uses, usesGoal: !first.from.length || first.from.includes('goal') };
                }
                const [proof, found] = first;
                return { op: 'nothing', doubt: found?.doubt ?? (searches[0].doubt === 'calculation' ? 'calculation' : proof.op === 'model' ? 'infinite' : 'time') };
            } finally {
                stop.abort();
                // Neither is left behind, whichever ended the wait.
                await Promise.allSettled([proving, examining]);
            }
        });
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
    private settles({ text, origins, searches: [search] }: Problem, most: number, end = Infinity, isHasty = false): Promise<readonly Cause[] | 'model' | undefined> {
        return this.inTurn(async () => {
            const seconds = Math.min(most, (end - performance.now()) / 1000);
            if (seconds < 0.1) return undefined;
            const stop = new AbortController(), signal = this.ended(stop), proving = run(this.program, PROOF, text, seconds, signal);
            const isSearched = search.isExact || isHasty, searching = isSearched ? run(this.program, MODEL, search.text, seconds, signal) : proving;
            const first = await Promise.race([proving, searching.then(async outcome => {
                if (outcome.op !== 'model') return proving;
                if (!search.isExact) await new Promise(resolve => setTimeout(resolve, LITTLE));
                return outcome;
            })]);
            stop.abort();
            await Promise.allSettled([proving, searching]);
            return first.op === 'proof' ? [...new Set(first.from)].flatMap(name => origins.get(name) ?? []) : first.op === 'model' && search.isExact ? 'model' : undefined;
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
        const end = performance.now() + this.seconds * 1000, uses = await this.needed(consistency, proof, end);
        return { uses, types: [], cures: await this.curesOf(consistency, uses, end) };
    }

    /**
     * Why each of these can have no instance or cannot be satisfied. One mistake often
     * empties many types, since those that need an instance of an impossible type are
     * impossible too. They are one conflict, with the type in front that takes the
     * fewest statements to exclude, since that is the closest to the reason.
     */
    async conflictsOf(types: readonly Exclusion<ImpossibleType>[], claims: readonly Exclusion<Question>[]): Promise<Conflict[]> {
        const end = performance.now() + this.seconds * 1000, isAxiom = (cause: Cause) => !!cause.form, reduced = new Map<Exclusion<unknown>, Promise<readonly Cause[]>>();
        const reduce = (one: Exclusion<unknown>) => {
            const known = reduced.get(one) ?? this.needed(one.problem, one.uses, end);
            reduced.set(one, known);
            return known;
        };
        const alone = Promise.all(claims.map(async claim => {
            const uses = await reduce(claim);
            return { uses, types: [], claim: claim.of, cures: await this.curesOf(claim.problem, uses, end) };
        }));
        const conflicts: { first: Exclusion<ImpossibleType>; uses: readonly Cause[]; types: ImpossibleType[] }[] = [];
        for (let open = [...types].sort((a, b) => distinct(a.uses).length - distinct(b.uses).length); open.length;) {
            // Without exact searches, each reduction takes seconds.
            const some = open.slice(0, open[0].problem.searches[0].isExact ? 4 : 1), sizes = (await Promise.all(some.map(reduce))).map(uses => uses.length);
            const first = some[sizes.indexOf(Math.min(...sizes))], others = open.filter(one => one !== first), uses = await reduce(first);
            const said = new Set(uses.map(statementOf)), isOther = (cause: Cause) => isAxiom(cause) && !said.has(statementOf(cause));
            // Whichever declarations lead from one to the other, no further axiom is needed.
            const isSame = await Promise.all(others.map(async other =>
                uses.some(isAxiom) && (!other.uses.some(isOther) || Array.isArray(await this.briefly(leavingOut(other.problem, isOther), end)))));
            // Where there is no axiom, one that needs further declarations is a consequence too.
            const within = uses.some(isAxiom) ? undefined : conflicts.find(conflict => conflict.uses.length && conflict.uses.every(cause => said.has(statementOf(cause))));
            const own = [first, ...others.filter((_, i) => isSame[i])].map(type => type.of);
            if (within) within.types.push(...own); else conflicts.push({ first, uses, types: own });
            open = others.filter((_, i) => !isSame[i]);
        }
        return [...await Promise.all(conflicts.map(async ({ first, uses, types }) => ({ uses, types, cures: await this.curesOf(first.problem, uses, end) }))), ...await alone];
    }

    /**
     * Which invariants follow from everything else, and from what. All of these
     * questions together have the time of one conjecture, and each of them a short try
     * first, so that one that takes long does not keep the others from being answered.
     */
    async implied(all: readonly Invariant[]): Promise<{ implied: Implied[]; undecided: Claim[] }> {
        const start = performance.now(), end = start + this.seconds * 1000, last = end + this.seconds * 1000, proofs = new Map<Invariant, readonly Cause[]>(), needed = new Set<Invariant>();
        const decide = async (one: Invariant, most: number): Promise<void> => {
            const parts = await Promise.all(one.parts.map(async ({ claim, problem, confirmed }): Promise<readonly Cause[] | 'model' | undefined> => {
                const open = problem();
                if (open.searches[0].isExact) return this.settles(open, most, end);
                const found = await this.ask(confirmed(), claim, most, end);
                return found.op === 'proof' ? found.uses : found.op === 'model' ? 'model' : undefined;
            }));
            // It takes only one thing that does not follow.
            if (parts.includes('model')) needed.add(one);
            else if (parts.every(uses => Array.isArray(uses))) proofs.set(one, parts.flat() as Cause[]);
        };
        const isOpen = (one: Invariant) => !proofs.has(one) && !needed.has(one);
        await Promise.all(all.map(one => decide(one, Math.min(this.seconds, 2))));
        const found = await Promise.all(all.map(async (one): Promise<Implied[]> => {
            if (isOpen(one)) await decide(one, this.seconds);
            const proof = proofs.get(one);
            if (!proof) return [];
            const excluded = await this.idleness(one, last);
            if (excluded) return [{ one, uses: excluded, isIdle: true }];
            return [{ one, uses: distinct((await Promise.all(one.parts.map(part => this.needed(part.problem(), proof, last)))).flat()) }];
        }));
        return { implied: found.flat(), undecided: all.filter(isOpen).map(one => one.claim) };
    }

    /** What a condition that nothing satisfies is excluded by, if that is so of each thing that an invariant says. */
    private async idleness({ parts }: Invariant, end: number): Promise<readonly Cause[] | undefined> {
        if (!parts.length || !parts.every(part => part.idle)) return undefined;
        const found = await Promise.all(parts.map(async part => {
            const problem = part.idle!(), uses = await this.briefly(problem, end);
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
        const end = performance.now() + this.seconds * 1000, gone = new Set<string>(), stays = new Set<Implied>(), isGone = (cause: Cause) => gone.has(statementOf(cause));
        const without = async ({ one }: Implied) => {
            const problems = one.parts.map(part => leavingOut(part.problem(), isGone)), found = await Promise.all(problems.map(problem => this.briefly(problem, end, true)));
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
        let doubt: Doubt | undefined, unwritten: Found | undefined, uses: readonly Cause[] = [];
        for (const { claim, problem, isNeeded } of all) {
            const asked = problem(), found = await this.ask(asked, claim, isNeeded ? this.seconds : Math.min(this.seconds, 3));
            if (found.op === 'model') {
                const { state, message } = found;
                if (state !== undefined) return { verdict: 'found', state, message, uses: [] };
                unwritten ??= { verdict: 'found', uses: [] };
            } else if (found.op === 'nothing') doubt ??= found.doubt;
            else {
                uses = found.uses;
                if (!found.usesGoal) this.contradiction ??= uses;
                if (isNeeded || !found.usesGoal) return { verdict: 'none', uses: found.usesGoal ? await this.needed(asked, uses, performance.now() + this.seconds * 1000) : distinct(uses) };
            }
        }
        return unwritten ?? (doubt ? { verdict: 'undecided', uses: [], doubt } : { verdict: 'none', uses: distinct(uses) });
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

    async possible({ claims, lineageOf, together }: Types): Promise<Possible> {
        // All of these questions together have the time of one conjecture.
        const known = new Set<string>(), impossible = new Map<string, readonly Cause[]>(), undecided: { claim: Claim; doubt: Doubt }[] = [], until = performance.now() + this.seconds * 1000;
        const claimOf = new Map(claims.map(claim => [claim.name, claim])), isBelow = (type: string) => [...lineageOf(type)].some(t => t !== type && impossible.has(t));
        const isOpen = ({ name }: Claim) => !known.has(name) && !impossible.has(name) && !isBelow(name);

        /** Find out about a few types with one situation, or else about each of them. */
        const settle = async (types: string[]): Promise<void> => {
            while (types.length) {
                const found = await this.ask(together(types), { ...claimOf.get(types[0])!, types }, 3, until), [first, ...others] = types;
                if (found.op === 'model') {
                    // What is possible for a type is so for every type above it.
                    for (const type of types) for (const one of lineageOf(type)) known.add(one);
                    return;
                }
                const to = found.op === 'proof' ? types.filter((_, i) => found.from.includes(`some_${i}`)) : [];
                if (found.op === 'proof' && to.length < 2) {
                    if (!to.length) { this.contradiction = found.uses; return; }
                    impossible.set(to[0], found.uses);
                    types = types.filter(type => type !== to[0]);
                    continue;
                }
                if (!others.length) {
                    if (found.op === 'nothing') undecided.push({ claim: claimOf.get(first)!, doubt: found.doubt });
                    return;
                }
                // Some of them exclude each other, or there are too many at a time.
                const apart = to.length ? [to[0]] : types.slice(types.length >> 1);
                await settle(apart);
                types = types.filter(type => !apart.includes(type));
            }
        };

        const lowest = claims.filter(({ name }) => !claims.some(other => other.name !== name && lineageOf(other.name).has(name))).map(c => c.name);
        await Promise.all(Array.from({ length: Math.ceil(lowest.length / GROUP) }, (_, i) => settle(lowest.slice(i * GROUP, (i + 1) * GROUP))));
        // The most general first, since nothing below an impossible type needs to be asked about.
        const asked = new Set(undecided.map(u => u.claim)), rest = () => claims.filter(claim => isOpen(claim) && !asked.has(claim)).slice(0, this.parallel);
        for (let next = rest(); next.length; next = rest()) await Promise.all(next.map(claim => { asked.add(claim); return settle([claim.name]); }));
        const highest = claims.filter(c => impossible.has(c.name) && !isBelow(c.name)).sort((a, b) => a.at.source.localeCompare(b.at.source) || a.at.line - b.at.line || a.at.column - b.at.column);
        return {
            impossible: highest.map(claim => ({ claim, uses: distinct(impossible.get(claim.name)!), below: claims.map(c => c.name).filter(name => name !== claim.name && lineageOf(name).has(claim.name)) })),
            undecided: undecided.filter(({ claim }) => !known.has(claim.name) && !isBelow(claim.name))
        };
    }
}

/** A type that can have no instance, or a claim whose condition nothing satisfies, with the problem that has a proof of it and what that uses. */
interface Exclusion<T> { readonly problem: Problem; readonly uses: readonly Cause[]; readonly of: T }

/** An invariant that has a proof, with what that needs. */
interface Implied { readonly one: Invariant; readonly uses: readonly Cause[]; readonly isIdle?: boolean }

/** The milliseconds that a proof still gets where it is unlikely that there is one. */
const LITTLE = 300;

/** How many types one situation should have an instance of. With more, it is harder to find than several smaller ones. */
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
    readonly types: Types;
    /** Whether to find out which types can have instances, and not only of those that a claim needs. */
    readonly isEveryType?: boolean;
    readonly invariants?: readonly Invariant[];
    readonly examples?: readonly Examples[];
    readonly situations?: readonly Sought[];
}

export interface ProveOptions {
    readonly program: string;
    /** For each claim, and for the question whether the axioms are consistent. */
    readonly seconds: number;
    /** Whether some state is known to satisfy the axioms. */
    readonly isConsistent: boolean;
    readonly examine: Examine;
    /** How many claims are examined at a time. Each takes two processes. */
    readonly parallel?: number;
    /** Ends every run, and rejects the promise of the answers. */
    readonly signal?: AbortSignal;
}

/** Decide each question as far as the prover can. */
export async function prove({ consistency, questions, types, isEveryType, invariants, examples = [], situations = [] }: Plan, { program, seconds, isConsistent, examine, parallel, signal }: ProveOptions): Promise<Answers> {
    const contradictory = async (uses: readonly Cause[]): Promise<Answers> => ({ consistency: 'contradictory', conflicts: [await prover.contradictionOf(consistency, uses)], answers: new Map(), examples: [], situations: [] });
    // Half of the processors are left for whatever else the computer does.
    const prover = new Prover(program, seconds, parallel ?? Math.max(1, Math.min(4, availableParallelism() >> 2)), examine, signal);
    const first = isConsistent ? undefined : await prover.ask(consistency);
    signal?.throwIfAborted();
    if (first?.op === 'proof') return contradictory(first.uses);
    const answers = new Map<Question, Answer>(), idle = new Map<Question, readonly Cause[]>();
    let possible: Possible | undefined;
    const decided = Promise.all([
        ...questions.map(async question => {
            const start = performance.now(), found = await prover.ask(question.problem, question);
            if (found.op === 'proof' && !found.usesGoal && first) { prover.contradiction = found.uses; return; }
            const why = found.op === 'proof' && question.idle ? await prover.follows(question.idle, Math.min(seconds, 2)) : undefined, milliseconds = Math.round(performance.now() - start);
            if (why) idle.set(question, why);
            answers.set(question, found.op === 'proof' ? { verdict: 'proved', uses: distinct(found.uses), ...why && { isIdle: true }, milliseconds }
                : found.op === 'model' ? { verdict: 'refuted', uses: [], ...found.state !== undefined && { state: found.state }, milliseconds } : { verdict: 'undecided', uses: [], doubt: found.doubt, milliseconds });
        }),
        ...isEveryType ? [prover.possible(types).then(found => { possible = found; })] : []
    ]), exemplified = Promise.all(examples.map(async ({ statement, satisfied, broken }): Promise<Exemplified> => {
        const [holds, fails] = await Promise.all([prover.example(satisfied), broken && prover.violation(broken)]);
        return { statement, satisfied: holds, ...fails && { broken: fails } };
    })), shown = Promise.all(situations.map(async sought => ({ claim: sought.claim, found: await prover.example([sought]) })));
    await Promise.all([decided, exemplified, shown]);
    signal?.throwIfAborted();
    if (prover.contradiction && first) return contradictory(prover.contradiction);
    // A counterexample to something else can be the first state that shows one.
    if (possible) possible = { ...possible, undecided: possible.undecided.filter(({ claim }) => !prover.shown.has(claim.name)) };
    const empty: Exclusion<ImpossibleType>[] = (possible?.impossible ?? []).map(({ uses, ...type }) => ({ problem: types.together([type.claim.name]), uses, of: type })), unmet: Exclusion<Question>[] = [];
    /** The type that is why nothing satisfies a condition. */
    const missingOf = async (needs: readonly string[]): Promise<string | undefined> => {
        const known = needs.find(name => empty.some(({ of: { claim, below } }) => claim.name === name || below.includes(name)));
        // What was found possible, or could not be decided in all its time, is not asked about again.
        if (known || possible) return known;
        for (const name of needs) {
            const claim = types.claims.find(c => c.name === name)!, problem = types.together([name]), found = await prover.follows(problem, Math.min(seconds, 2));
            if (!found) continue;
            empty.push({ problem, uses: found, of: { claim, below: [] } });
            return name;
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
    const { implied, undecided } = await prover.implied(invariants ?? []), followed: Implied[] = [];
    // Whatever is said of an impossible type follows. What is wrong is that the type is impossible, and the conflict says so.
    for (const reason of implied) if (!reason.isIdle || !await missingOf(reason.one.needs)) followed.push(reason);
    const redundant = (await prover.parted(followed)).map(({ one, ...reason }) => ({ claim: one.claim, ...reason }));
    // A condition that contradicts itself is in conflict with nothing.
    const conflicts = (await prover.conflictsOf(empty, unmet)).filter(({ uses, types }) => uses.length || types.length);
    signal?.throwIfAborted();
    return { consistency: !first || first.op === 'model' ? 'consistent' : 'undecided', conflicts, answers, examples: await exemplified, situations: await shown, ...possible && { types: possible },
        ...invariants && { invariants: { undecided, redundant } } };
}
