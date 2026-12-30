import type { ProofScope } from './proof-scope.js';
import type { LangiumDocument } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import type { Reported } from './api.js';
import { Examination } from './examination.js';
import { prove, type Consistency, type Doubt, type Earlier, type Found, type ProveOptions, type Verdict } from './prove.js';
import { evidenceFor, savedStatesOf, type Evidence, type Reading, type SavedAs, type SavedState } from './saved-states.js';
import { settledClaim, type Settled } from './settled-claim.js';
import { admitsNothing, theoryOf, type StandaloneFinding } from './standalone-check.js';
import type { Cause } from './state/causes.js';
import type { AxiomDocument } from './state/evaluate.js';
import { independencesOf, statementsOf, type Independence, type Statement } from './state/examples.js';
import type { Unsaved } from './state/imports.js';
import { claimsOf, consistencyOf, examplesOf, invariantsOf, questionOf, possibilitiesOf, situationsOf, type Claim, type Possibility } from './state/questions.js';
import type { Schema } from './state/schema.js';
import type { Location } from './state/syntax.js';
import type { Theory } from './state/theory.js';
import { pathOf } from './utils/paths.js';

/** Where something is written, from line and column 1 on. */
export interface Place { file: string; line: number; column: number }

/** A statement that a proof rests on, and where it is written unless it is a rule of the language. */
export interface ProofStep extends Partial<Place> {
    label: string;
    /** Whether an author wrote it as an axiom. The others are declarations of an ontology, and rules of the language. */
    isAxiom?: boolean;
}

export interface ProvedClaim extends Place {
    /** Its name, or its formula if it has none. */
    name: string;
    /** That something follows from the axioms, or that they leave it open. A query asks the first. */
    kind: ClaimKind;
    verdict: Verdict;
    solver?: 'cvc5' | 'z3-wasm';
    uses: ProofStep[];
    /** Why it is undecided. */
    doubt?: Doubt;
    /** How long the prover tried then. */
    seconds?: number;
    /** Whether nothing can satisfy its condition, so that it is true without saying anything. */
    isIdle?: boolean;
    /** What its condition needs an instance or a value of, if that is why. */
    missing?: Declared;
    /** The conflict that makes it say nothing, by its place in the list. */
    conflict?: number;
    /** A state in which it is false, as the text of a .state file. */
    state?: string;
    /** What that state lacks because no fact can say it, with what the ontology has to name. */
    unsaid?: readonly string[];
    /** The file of that state, if somebody saved it, or of one that contradicts a proof. */
    saved?: SavedAs;
    /** Of an independence claim: a state in which its formula is true and one in which it is false, or why there is none. */
    sides?: { true: ShownExample; false: ShownExample };
    /** What its formula is in every state, where the axioms settle that. While it is undecided, that is so unless they contradict each other. */
    forced?: boolean;
    /** The conjecture that says so, which can take the place of the claim. */
    instead?: Settled;
    milliseconds: number;
}

export type ClaimKind = 'conjecture' | 'independence' | 'query';

/** A type, or a relation or an attribute by its name with that of its type. */
export interface Declared { kind: Possibility['kind']; name: string }

/** A type that the axioms leave without any possible instance, or a relation or an attribute without any possible value. */
export interface ImpossibleOne extends Place, Declared {
    /** What specializes it, which is impossible too. */
    below: string[];
}

/** Statements that no state satisfies together, or that leave something without a possible instance or value. */
export interface AxiomConflict {
    /** The statements, each of which is needed for the conflict as far as is known. What an author wrote as an axiom comes first. */
    uses: ProofStep[];
    /** What is impossible because of them: first what the statements exclude, and then what needs it. */
    impossible: ImpossibleOne[];
    /** Or else the conjecture whose condition they keep from being satisfied. */
    conjecture?: string;
    /** The axioms of which it is known to be enough to leave out one, for the first of what is impossible to be possible. */
    cures: ProofStep[];
    /** Whether a check says of the first of what is impossible itself, without a prover, that the axioms exclude it. */
    isReported?: true;
}

/** An invariant that says nothing that does not follow from everything else. */
export interface RedundantInvariant extends Place {
    name: string;
    /** What it follows from. Nothing if it is true whatever the state is. */
    uses: ProofStep[];
    /** Whether nothing can satisfy its condition, so that it is true without saying anything. */
    isIdle?: boolean;
    /** Whether it has to stay if the other redundant ones go, which can all go together. */
    stays?: boolean;
    /** Whether a check says so itself, without a prover. */
    isReported?: true;
}

/** An invariant without which a state would be possible that somebody saved. */
export interface NeededInvariant extends Place { name: string; state: SavedState }

/** What a search for an example comes to: a state, what excludes one, or why it is undecided. */
export interface ShownExample {
    verdict: Found['verdict'];
    /** The text of a .state file, unless no state can say what was found. */
    state?: string;
    /** What the state lacks because no fact can say it, with what the ontology has to name. A check reports each of them as an error. */
    unsaid?: readonly string[];
    /** The file of that state, if somebody saved it, or of one that contradicts a proof that there is none. */
    saved?: SavedAs;
    /** What an evaluation of the state reports, if it breaks an invariant. */
    message?: string;
    /** Whether the state shows its side of an independence claim only because it has nothing that the claim is about. */
    isVacuous?: boolean;
    /** Whether the axioms admit no other state for that side. */
    isAlwaysVacuous?: boolean;
    uses: ProofStep[];
    doubt?: Doubt;
    seconds?: number;
}

/** What an axiom says, shown by states. */
export interface AxiomExamples extends Place {
    name: string;
    /** No state breaks a definition, which only says what is computed. */
    kind: 'invariant' | 'definition';
    /** A state that satisfies all the axioms and of which this one says something. */
    satisfied: ShownExample;
    /** A state that breaks this invariant and no other axiom. */
    broken?: ShownExample;
    /** The only thing in which that one differs from the one that satisfies it, in words. Without this, they were found apart from each other. */
    change?: string;
    /** The axiom as its author wrote it, with the type that it is written for. */
    text: string;
    owner?: string;
    /** What there can be no instance or value of, if that is why there is no example, and the conflict that excludes it by its place in the list. */
    missing?: Declared;
    conflict?: number;
}

/** What a prover found of the conjectures of one ontology. */
export interface ProvedOntology {
    /** Applies to every verdict, witness and example in this answer. */
    scope: ProofScope;
    ontology: string;
    file: string;
    /**
     * Of contradictory axioms no claim is examined, since everything follows from them. They are `disputed` if the
     * prover says that they contradict each other and some state satisfies them, and then nothing can be concluded.
     */
    consistency: Consistency;
    /** The saved states that satisfy the axioms, which the answer builds on, and those that do not although they expect no violation. */
    states?: { used: SavedState[]; unused: SavedState[] };
    /** What excludes what. Axioms that contradict each other, or are said to, are one conflict, which leaves nothing possible. */
    conflicts: AxiomConflict[];
    claims: ProvedClaim[];
    /** What is not known to be possible or not. Absent if only some claims were asked about. */
    undecided?: Declared[];
    /** The invariants that follow from everything else, if they were asked about. */
    redundant?: RedundantInvariant[];
    /** Those of which that is not known. */
    undecidedInvariants?: string[];
    /** Those that do not follow, because a saved state breaks that one and nothing else. */
    needed?: NeededInvariant[];
    /** The axioms with their examples, if they were asked about. */
    examples?: AxiomExamples[];
    /** For each formula that was given, a state in which it is true. */
    situations?: (ShownExample & { formula: string; construction?: 'constructed' | 'stalled' | 'budget-exceeded' | 'unsupported' })[];
    /** Whether something is undecided because the axioms calculate, and Z3, which often helps then, is not installed. */
    isWithoutZ3?: true;
    reasoningNotice?: string;
    missingProvers?: string[];
    /** Those that are there and did not work, and why. */
    failedProvers?: { name: string; why: string }[];
    /** What nothing is known of, if the answer is from memory only. */
    open?: {
        /** The conjectures and the independence claims without a verdict, with the one that they had when the axioms were others. */
        claims: OpenClaim[];
        /** Whether it is not known if the axioms are consistent, if everything declared is possible, or if some invariant follows from the others. */
        isRest: boolean;
    };
}

export interface OpenClaim extends Place { name: string; kind: ClaimKind; earlier?: Earlier }

export interface ProofReport { scope: ProofScope; ontologies: ProvedOntology[]; diagnostics: Reported[] }

/** An ontology with its axioms, as a prover is asked about it. */
export interface Premises {
    readonly root: LangiumDocument;
    readonly theory: Theory;
    readonly claims: readonly Claim[];
    /** The axioms that can have examples, if they are wanted. */
    readonly statements: readonly Statement[];
    /** Whether the axioms are known not to contradict each other. */
    readonly isConsistent: boolean;
    readonly examination: Examination;
    /** What the saved states of the ontology show of the claims. */
    evidence(possibilities: readonly Possibility[], how: Reading): Promise<Evidence>;
    /** Whether there are any. */
    readonly hasStates: boolean;
    /** What to write in place of an independence claim whose formula is the same in every state. The caller holds the lock. */
    settle(at: Location, isTrue: boolean): Promise<Settled | undefined>;
}

/** Read the axioms of an ontology whose documents have been built. The caller holds the lock of the workspace. */
export async function premisesOf(shared: LangiumSharedServices, root: LangiumDocument, name: string, axioms: AxiomDocument[], queries: readonly string[] = [],
    { unsaved, isExemplified }: { unsaved?: Unsaved; isExemplified?: boolean } = {}): Promise<{ premises?: Premises; findings: StandaloneFinding[] }> {
    let statements: Statement[] = [], independences: Independence[] = [];
    // What an example of an axiom has to show is a query about the ontology, and so is what one of an independence claim should.
    const further = (schema: Schema) => {
        if (isExemplified) statements = statementsOf(schema);
        independences = independencesOf(schema);
        return [...new Set([...statements.flatMap(s => s.wanted), ...independences.flatMap(i => [...i.whenTrue, ...i.whenFalse])].map(w => w.formula))];
    };
    const { theory, findings } = await theoryOf(shared, root, axioms, queries, unsaved, further);
    if (!theory) return { findings };
    const examination = new Examination(shared, theory, root.uri.toString(), axioms, unsaved), source = { root, theory, axioms, unsaved }, claims = claimsOf(theory, independences), states = savedStatesOf(shared, source);
    return { findings, premises: { root, theory, claims, statements, isConsistent: await admitsNothing(shared, root, name, axioms, unsaved), examination, hasStates: states.length > 0,
        evidence: (possibilities, how) => evidenceFor(shared, source, states, claims, possibilities, how), settle: (at, isTrue) => settledClaim(shared, source, at, isTrue) } };
}

/** How many milliseconds the evaluation of one state may take where nobody asked for anything. */
const GLANCE = 200;

export interface Inquiry {
    /** Which conjectures, independence claims and queries to ask about. Those of imported axioms are left out before. */
    isAsked(claim: Claim, place: Place): boolean;
    /** Whether to find out which types can have instances, and which relations and attributes can have values. */
    isEverything?: boolean;
    /** Which invariants of these documents follow from everything else. */
    invariants?: (place: Place) => boolean;
    /** Which axioms to look for examples of. */
    examples?: (statement: Statement, place: Place) => boolean;
    /** Whether a state is wanted in which each query is true, and not whether it always is. */
    isSituation?: boolean;
}

/**
 * Ask about an ontology. A prover needs nothing but the text of its problems,
 * so the workspace is free meanwhile, and `exclusive` takes its lock for each
 * evaluation of a situation that the prover describes.
 */
export async function proofsOf({ root, theory, claims, statements, isConsistent, examination, evidence: evidenceOf, hasStates, settle }: Premises, { isAsked, isEverything, invariants, examples, isSituation }: Inquiry,
    { exclusive, ...options }: Pick<ProveOptions, 'program' | 'solver' | 'cvc5' | 'seconds' | 'signal' | 'memory' | 'isRecall' | 'turns' | 'waits' | 'answered'> & { exclusive<T>(work: () => Promise<T>): Promise<T> }): Promise<ProvedOntology> {
    const placeOf = ({ source, line, column }: Location): Place => ({ file: pathOf(source === 'ontology' ? root.uri.toString() : theory.documents.get(source)?.file ?? source), line, column });
    const byPlace = ({ at: a }: Statement, { at: b }: Statement) => a.source.localeCompare(b.source, 'en', { numeric: true }) || a.line - b.line || a.column - b.column;
    const isOwn = ({ source }: Location) => !theory.documents.get(source)?.imported;
    const steps = (uses: readonly Cause[]): ProofStep[] => uses.map(({ label, at, form }) => ({ label: label!, ...at && placeOf(at), ...form && { isAxiom: true } }));
    const shown = ({ verdict, state, saved, message, isVacuous, isAlwaysVacuous, uses, doubt, unsaid }: Found): ShownExample => ({ verdict, ...state !== undefined && { state }, ...unsaid && { unsaid }, ...saved && { saved }, ...message !== undefined && { message }, ...isVacuous && { isVacuous }, ...isAlwaysVacuous && { isAlwaysVacuous }, uses: steps(uses), ...doubt && { doubt } });
    const side = (found: Found): ShownExample => ({ ...shown(found), ...found.seconds !== undefined && { seconds: found.seconds } });
    const kindOf = ({ isQuery, independence }: Claim): ClaimKind => isQuery ? 'query' : independence ? 'independence' : 'conjecture';
    const questions = isSituation ? [] : claims.filter(claim => (claim.isQuery || isOwn(claim.at)) && isAsked(claim, placeOf(claim.at))).map(claim => questionOf(theory, claim));
    const consistency = consistencyOf(theory), possibilities = possibilitiesOf(theory, consistency), plan = {
        consistency, questions, possibilities, isEverything,
        ...invariants && { invariants: invariantsOf(theory, at => isOwn(at) && invariants(placeOf(at))) },
        ...examples && { examples: examplesOf(theory, statements.filter(s => isOwn(s.at) && examples(s, placeOf(s.at))).sort(byPlace)) },
        ...isSituation && { situations: situationsOf(theory) }
    };
    // An example is looked for whatever somebody saved, so all that a state could tell then is that there can be one.
    const evidence = hasStates && (questions.length || isEverything || invariants || !isConsistent) ? await evidenceOf(possibilities.claims, { exclusive, signal: options.signal, ...options.isRecall && { milliseconds: GLANCE } }) : undefined;
    const failures = new Map<string, string>();
    const found = await prove(plan, { ...options, isConsistent, evidence, failed: (name, why) => { failures.set(name, why); }, examine: (output, problem, claim) => exclusive(() => examination.of(output, problem, claim)), reexamine: (plain, claim) => exclusive(() => examination.again(plain, claim)), compare: examination.comparing(exclusive, options.signal) });
    const instead = new Map<Claim, Settled>();
    // One that says nothing because something is impossible would say nothing as a conjecture either.
    for (const [question, { verdict, forced, isIdle }] of found.answers) if (question.independence && verdict === 'refuted' && forced !== undefined && !isIdle) {
        const settled = await exclusive(() => settle(question.at, forced));
        if (settled) instead.set(question, settled);
    }
    const doubts = [...[...found.answers.values()].flatMap(({ doubt, sides }) => [doubt, sides?.true.doubt, sides?.false.doubt]), ...(found.possible?.undecided ?? []).map(one => one.doubt), ...found.examples.flatMap(one => [one.satisfied.doubt, one.broken?.doubt]), ...found.situations.map(one => one.found.doubt)];
    const declared = ({ kind, name }: Possibility): Declared => ({ kind, name });
    const conflictOf = (missing: Possibility | undefined) => missing ? found.conflicts.findIndex(({ impossible }) => impossible.some(({ claim, below }) => claim.name === missing.name || below.includes(missing.name))) : -1;
    return {
        scope: found.scope, ontology: theory.name, file: pathOf(root.uri.toString()), consistency: found.consistency, ...evidence && { states: { used: [...evidence.used], unused: [...evidence.unused] } },
        conflicts: found.conflicts.map(({ uses, impossible, claim, cures }) => ({
            uses: steps(uses), impossible: impossible.map(({ claim, below }) => ({ ...declared(claim), ...placeOf(claim.at), below: [...below] })), ...claim && { conjecture: claim.name }, cures: steps(cures),
            ...impossible[0]?.claim.kind === 'type' && theory.excluded?.includes(impossible[0].claim.name) && { isReported: true as const }
        })),
        claims: questions.flatMap(question => {
            const answer = found.answers.get(question);
            if (!answer) return [];
            const { missing, sides, ...rest } = answer, own = found.conflicts.findIndex(({ claim }) => claim === question), conflict = own < 0 ? conflictOf(missing) : own;
            return [{ name: question.name, kind: kindOf(question), ...placeOf(question.at), ...rest, uses: steps(answer.uses), ...sides && { sides: { true: side(sides.true), false: side(sides.false) } }, ...missing && { missing: declared(missing) }, ...conflict >= 0 && { conflict }, ...instead.has(question) && { instead: instead.get(question)! } }];
        }),
        ...found.possible && { undecided: found.possible.undecided.map(({ claim }) => declared(claim)) },
        ...found.invariants && {
            redundant: found.invariants.redundant.map(({ claim, uses, ...how }) => ({ name: claim.name, ...placeOf(claim.at), uses: steps(uses), ...how,
                ...theory.redundant?.some(at => at.source === claim.at.source && at.line === claim.at.line && at.column === claim.at.column) && { isReported: true as const } })),
            undecidedInvariants: found.invariants.undecided.map(claim => claim.name),
            needed: (plan.invariants ?? []).flatMap(({ claim }) => {
                const state = found.invariants!.undecided.includes(claim) ? undefined : evidence?.breaking(claim);
                return state === undefined ? [] : [{ name: claim.name, ...placeOf(claim.at), state }];
            })
        },
        ...examples && { examples: found.examples.map(({ statement: { name, kind, at, owner }, satisfied, broken, change, missing }) => ({
            name, kind, ...placeOf(at), text: examination.textOf(at), ...owner !== undefined && { owner }, satisfied: shown(satisfied), ...broken && { broken: shown(broken) }, ...change !== undefined && { change }, ...missing && { missing: declared(missing), conflict: conflictOf(missing) }
        })) },
        ...isSituation && { situations: found.situations.map(({ claim, found }) => ({ formula: claim.name, ...shown(found) })) },
        missingProvers: [!options.program ? 'Vampire' : '', !options.solver ? 'Z3' : '', !options.cvc5 ? 'cvc5' : ''].filter(Boolean),
        ...failures.size && { failedProvers: [...failures].map(([name, why]) => ({ name, why })) },
        ...(!options.program || failures.size) && { reasoningNotice: [
            !options.program ? 'Vampire is unavailable. Tonto uses saved states, applicable cached proofs and available provers. Questions these cannot settle remain undecided.' : '',
            ...failures.values(), failures.size ? 'The other provers were asked instead. Questions that they cannot settle remain undecided.' : ''
        ].filter(Boolean).join(' ') },
        ...!options.solver && doubts.includes('calculation') && { isWithoutZ3: true },
        ...found.open && { open: { claims: [...found.open.questions].map(([question, earlier]) => ({ name: question.name, kind: kindOf(question), ...placeOf(question.at), ...earlier && { earlier } })), isRest: found.open.isRest } }
    };
}
