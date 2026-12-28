import { PROOF_SCOPE, PROOF_SEMANTICS, requireStandalone, type ProofScope } from './proof-scope.js';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Doubt } from './prove.js';
import { topicOf, type Claim, type Problem } from './state/questions.js';
import { STATEMENT } from './state/tff.js';

/** A problem by what its statements say. Where they are written, and what the author calls an axiom, are no part of it. */
export interface Reading {
    /** The same for two problems that ask the same of the same axioms. */
    readonly key: string;
    /** The same for two problems that ask the same, whatever their axioms are. */
    readonly goal: string;
    /** Of each statement, by what it says, the name that it has in this problem. A declaration of a symbol has none. */
    readonly names: ReadonlyMap<string, string>;
    /** What a proof rests on that uses the statements with these names: what they say, and how their symbols are declared. */
    basis(names: readonly string[]): string[] | undefined;
}

/** A situation in which something that was asked about is false, or in which some types have instances. */
export interface Counterexample {
    /** The problem that it was found for. */
    readonly key: string;
    /** The state that shows it, without what it expects. */
    readonly plain?: string;
    /** What the prover said, where no state was written. */
    readonly output?: string;
    /** Whether only its existence was of interest. */
    readonly isBare?: boolean;
}

interface Proof { readonly basis: readonly string[]; readonly usesNothing?: boolean }
interface Silence { readonly seconds: number; readonly doubt?: Doubt }
interface Saved { format: number; scope: ProofScope; semantics: number; prover?: string; proofs: [string, Proof[]][]; models: [string, Counterexample[]][]; silences: [string, Silence][]; topics: string[] }

/** Changes when what is saved is read in another way, or when a search gives sorts to things in another way. What a problem says is part of its key, so another translation needs no other number. */
const FORMAT = 1;
/** How many questions are remembered, and how many answers to each. What was of no use for the longest time goes first. */
const QUESTIONS = 3000, ANSWERS = 12, STATES = 3;

const hash = (text: string) => createHash('sha256').update(`${PROOF_SCOPE}:${PROOF_SEMANTICS}:`).update(text).digest('base64url').slice(0, 22);
/** The problems of one ontology have nearly all their statements in common. */
const hashes = new Map<string, string>(), SOME = 20000;
function hashOnce(text: string): string {
    const known = hashes.get(text) ?? hash(text);
    if (hashes.size > SOME) hashes.clear();
    hashes.set(text, known);
    return known;
}
interface Statement { name: string; role: string; body: string; said: string }

/** The goal is one word, which a definition explains. An author can call a conjecture something else without saying something else. */
function statementsOf(text: string): Statement[] {
    const all = [...text.matchAll(STATEMENT)].map(([, name, role, body]) => ({ name, role, body })), goal = all.find(s => s.role === 'conjecture')?.body;
    const own = goal !== undefined && /^\w+$/.test(goal) ? new RegExp(`\\b${goal}\\b`, 'g') : undefined;
    return all.map(({ name, role, body }) => {
        const meant = own && role !== 'axiom' ? body.replace(own, '$goal') : body;
        return { name, role, body: meant, said: hashOnce(`${role} ${meant}`) };
    });
}

/**
 * What a prover said before, so that it is not asked again. An answer is about
 * what a problem says. So it stays true when an author changes something else, and
 * a proof even when axioms are added, since it needs no more than the statements that it uses.
 */
export class ProofMemory {
    private readonly proofs = new Map<string, Proof[]>();
    private readonly models = new Map<string, Counterexample[]>();
    private readonly silences = new Map<string, Silence>();
    /** What was asked about at all. To tell that nothing is known of the rest, its problems need not be written. */
    private readonly topics = new Set<string>();
    private readonly readings = new WeakMap<Problem, Reading>();
    /** What is being asked about, by the key of the problem, until there is an answer or none is found. */
    readonly pending = new Map<string, Promise<unknown>>();
    /** What gave the latest of these answers, as "Vampire 5.1.2". */
    prover?: string;
    private isChanged = false;

    /** With a file, what is remembered outlasts the process. One that cannot be read is as good as none. */
    constructor(private readonly file?: string) {
        if (!file) return;
        try {
            const saved = JSON.parse(readFileSync(file, 'utf8')) as Saved;
            if (saved.format !== FORMAT || saved.scope !== PROOF_SCOPE || saved.semantics !== PROOF_SEMANTICS) return;
            this.prover = saved.prover;
            this.proofs = new Map(saved.proofs);
            this.models = new Map(saved.models);
            this.silences = new Map(saved.silences);
            this.topics = new Set(saved.topics);
        } catch {
            // There is none yet, or something else wrote it.
        }
    }

    get isEmpty(): boolean { return !this.proofs.size && !this.models.size && !this.silences.size; }

    /** Write what is new to the file. Whoever finds half a file has lost all of it, so it takes its place at once. */
    save(): void {
        if (!this.file || !this.isChanged) return;
        this.isChanged = false;
        const saved: Saved = { format: FORMAT, scope: PROOF_SCOPE, semantics: PROOF_SEMANTICS, prover: this.prover, proofs: [...this.proofs], models: [...this.models], silences: [...this.silences], topics: [...this.topics] }, temporary = `${this.file}.${process.pid}`;
        mkdirSync(dirname(this.file), { recursive: true });
        writeFileSync(temporary, JSON.stringify(saved));
        renameSync(temporary, this.file);
    }

    wasAsked(claim: Claim): boolean { return this.topics.has(hash(topicOf(claim))); }

    keepAsked(claim: Claim): void {
        this.topics.add(hash(topicOf(claim)));
        if (this.topics.size > QUESTIONS) this.topics.delete(this.topics.keys().next().value!);
        this.isChanged = true;
    }

    read(problem: Problem): Reading {
        requireStandalone(problem.scope);
        const known = this.readings.get(problem);
        if (known) return known;
        const statements = statementsOf(problem.text), names = new Map<string, string>(), byName = new Map(statements.filter(s => s.role !== 'type').map(s => [s.name, s]));
        const declared = new Map(statements.filter(s => s.role === 'type').map(s => [/^\S+?(?=:)/.exec(s.body)?.[0] ?? s.body, s.said]));
        for (const { said, name, role } of statements) if (!names.has(said)) names.set(said, role === 'type' ? '' : name);
        const goal = statements.filter(s => s.role === 'conjecture' || s.role === 'definition' || /^some_\d+$/.test(s.name)).map(s => s.said);
        let key: string | undefined;
        const reading: Reading = {
            get key() { return key ??= hash([...statements.map(s => s.said), ...problem.searches.flatMap(s => [`${s.isExact} ${!!s.division}`, ...statementsOf(s.text).map(one => one.said)])].join()); },
            goal: hash(goal.join()), names,
            basis: used => {
                const found = used.map(name => byName.get(name));
                if (!found.every(one => one)) return undefined;
                const symbols = new Set(found.flatMap(one => one!.body.match(/[$\w]+/g) ?? []));
                return [...new Set([...found.map(one => one!.said), ...[...symbols].flatMap(symbol => declared.get(symbol) ?? [])])];
            }
        };
        this.readings.set(problem, reading);
        return reading;
    }

    /** The names of what a proof uses that holds for this problem too, since everything in it is still said. */
    proofOf({ key, goal, names }: Reading): string[] | undefined {
        const found = this.proofs.get(goal)?.find(({ basis, usesNothing }) => usesNothing ? basis[0] === key : basis.every(said => names.has(said)));
        if (!found) return undefined;
        touch(this.proofs, goal);
        return found.usesNothing ? [] : found.basis.map(said => names.get(said)!).filter(Boolean);
    }

    /** A native reduction can depend on the shape of a definition or a
     * closed enumeration. Reuse it only for the very same SMT-LIB script. */
    nativeProof(text: string): readonly string[] | undefined {
        return this.proofs.get('smtlib:' + hash(text))?.[0].basis;
    }

    keepNativeProof(text: string, core: readonly string[]): void {
        this.keep(this.proofs, 'smtlib:' + hash(text), () => [{ basis: [...core] }]);
    }

    keepProof(reading: Reading, uses: readonly string[]): void {
        const basis = uses.length ? reading.basis(uses) : [reading.key];
        // A proof that names something else is not understood well enough to use it again.
        if (!basis) return;
        // One that needs less holds more often, and says more to who reads it.
        this.keep(this.proofs, reading.goal, all => [...all.filter(p => p.basis.join() !== basis.join()), { basis, ...!uses.length && { usesNothing: true } }].sort((a, b) => a.basis.length - b.basis.length).slice(0, ANSWERS));
    }

    /** What was found for the same question, the latest first. Whether it still answers it is for an evaluation to say, unless the key is the same. */
    counterexamplesOf({ goal }: Reading): readonly Counterexample[] {
        touch(this.models, goal);
        return this.models.get(goal) ?? [];
    }

    keepCounterexample({ key, goal }: Reading, found: Omit<Counterexample, 'key'>): void {
        this.keep(this.models, goal, all => {
            const others = all.filter(one => one.key !== key || !!one.isBare !== !!found.isBare), bare = others.filter(one => one.isBare);
            // One that is only known to exist tells nothing about other axioms, so it keeps no state from being remembered.
            return [{ key, ...found }, ...others.filter(one => !one.isBare).slice(0, STATES), ...bare.slice(0, ANSWERS)];
        });
    }

    /** How long a question had no answer. `how` tells apart what was asked in different ways. */
    silenceOf({ key }: Reading, how: string): Silence | undefined {
        touch(this.silences, key + how);
        return this.silences.get(key + how);
    }

    keepSilence({ key }: Reading, how: string, silence: Silence): void {
        if ((this.silences.get(key + how)?.seconds ?? 0) < silence.seconds) this.keep(this.silences, key + how, () => silence);
    }

    /** What was found out about the same question when the axioms were others. */
    earlierOf({ goal }: Reading): 'proved' | 'refuted' | undefined {
        return this.models.get(goal)?.some(one => !one.isBare) ? 'refuted' : this.proofs.has(goal) ? 'proved' : undefined;
    }

    private keep<T>(all: Map<string, T[]>, key: string, change: (known: T[]) => T[]): void;
    private keep<T>(all: Map<string, T>, key: string, change: () => T): void;
    private keep<T>(all: Map<string, T | T[]>, key: string, change: (known: T[]) => T | T[]): void {
        const known = all.get(key);
        all.delete(key);
        all.set(key, change(Array.isArray(known) ? known : []));
        if (all.size > QUESTIONS) all.delete(all.keys().next().value!);
        this.isChanged = true;
    }
}

/** What was used last is forgotten last. */
function touch<T>(all: Map<string, T>, key: string): void {
    const known = all.get(key);
    if (known === undefined) return;
    all.delete(key);
    all.set(key, known);
}
