import type { LangiumDocument } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import type { Reported } from './api.js';
import { Examination } from './examination.js';
import { prove, type Doubt, type ProveOptions, type Verdict } from './prove.js';
import { admitsNothing, theoryOf, type StandaloneFinding } from './standalone-check.js';
import type { Cause } from './state/causes.js';
import type { AxiomDocument } from './state/evaluate.js';
import type { Unsaved } from './state/imports.js';
import { claimsOf, consistencyOf, invariantsOf, questionOf, typesOf, type Claim } from './state/questions.js';
import type { Location } from './state/syntax.js';
import type { Theory } from './state/theory.js';
import { pathOf } from './utils/paths.js';

/** Where something is written, from line and column 1 on. */
export interface Place { file: string; line: number; column: number }

/** A statement that a proof rests on, and where it is written unless it is a rule of the language. */
export interface ProofStep extends Partial<Place> { label: string }

export interface ProvedClaim extends Place {
    /** The name of a conjecture, or its formula. */
    name: string;
    verdict: Verdict;
    uses: ProofStep[];
    /** Why it is undecided. */
    doubt?: Doubt;
    /** Whether nothing can satisfy its condition, so that it is true without saying anything. */
    isIdle?: boolean;
    /** A state in which it is false, as the text of a .state file. */
    state?: string;
    milliseconds: number;
}

/** A type that the axioms leave without any possible instance. */
export interface ImpossibleType extends Place {
    type: string;
    uses: ProofStep[];
    /** The types that specialize it, which can have none either. */
    below: string[];
}

/** An invariant that says nothing that does not follow from everything else. */
export interface RedundantInvariant extends Place { name: string; uses: ProofStep[] }

/** What a prover found of the conjectures of one ontology. */
export interface ProvedOntology {
    ontology: string;
    file: string;
    /** Of contradictory axioms no claim is examined, since everything follows from them. */
    consistency: 'consistent' | 'contradictory' | 'undecided';
    contradiction: ProofStep[];
    claims: ProvedClaim[];
    /** The types that can have no instances, and those of which that is not known. Absent if only some claims were asked about. */
    types?: { impossible: ImpossibleType[]; undecided: string[] };
    /** The invariants that follow from everything else, if they were asked about. */
    redundant?: RedundantInvariant[];
}

export interface ProofReport { ontologies: ProvedOntology[]; diagnostics: Reported[] }

/** An ontology with its axioms, as a prover is asked about it. */
export interface Premises {
    readonly root: LangiumDocument;
    readonly theory: Theory;
    readonly claims: readonly Claim[];
    /** Whether the axioms are known not to contradict each other. */
    readonly isConsistent: boolean;
    readonly examination: Examination;
}

/** Read the axioms of an ontology whose documents have been built. The caller holds the lock of the workspace. */
export async function premisesOf(shared: LangiumSharedServices, root: LangiumDocument, name: string, axioms: AxiomDocument[], queries: readonly string[] = [],
    unsaved?: Unsaved): Promise<{ premises?: Premises; findings: StandaloneFinding[] }> {
    const { theory, findings } = await theoryOf(shared, root, axioms, queries, unsaved);
    if (!theory) return { findings };
    const examination = new Examination(shared, theory, root.uri.toString(), axioms, unsaved);
    return { findings, premises: { root, theory, claims: claimsOf(theory), isConsistent: await admitsNothing(shared, root, name, axioms, unsaved), examination } };
}

export interface Inquiry {
    /** Which conjectures and queries to ask about. Those of imported axioms are left out before. */
    isAsked(claim: Claim, place: Place): boolean;
    /** Which types can have instances. */
    types?: boolean;
    /** Which invariants of these documents follow from everything else. */
    invariants?: (place: Place) => boolean;
}

/**
 * Ask about an ontology. A prover needs nothing but the text of its problems,
 * so the workspace is free meanwhile, and `exclusive` takes its lock for each
 * evaluation of a situation that the prover describes.
 */
export async function proofsOf({ root, theory, claims, isConsistent, examination }: Premises, { isAsked, types, invariants }: Inquiry,
    { exclusive, ...options }: Pick<ProveOptions, 'program' | 'seconds' | 'signal'> & { exclusive<T>(work: () => Promise<T>): Promise<T> }): Promise<ProvedOntology> {
    const placeOf = ({ source, line, column }: Location): Place => ({ file: pathOf(source === 'ontology' ? root.uri.toString() : theory.documents.get(source)?.file ?? source), line, column });
    const isOwn = ({ source }: Location) => !theory.documents.get(source)?.imported;
    const steps = (uses: readonly Cause[]): ProofStep[] => uses.map(({ label, at }) => ({ label: label!, ...at && placeOf(at) }));
    const questions = claims.filter(claim => (claim.isQuery || isOwn(claim.at)) && isAsked(claim, placeOf(claim.at))).map(claim => questionOf(theory, claim));
    const plan = {
        consistency: consistencyOf(theory), questions,
        ...types && { types: typesOf(theory) },
        ...invariants && { invariants: invariantsOf(theory, at => isOwn(at) && invariants(placeOf(at))) }
    };
    const found = await prove(plan, { ...options, isConsistent, examine: (output, problem, claim) => exclusive(() => examination.of(output, problem, claim)) });
    return {
        ontology: theory.name, file: pathOf(root.uri.toString()), consistency: found.consistency.verdict, contradiction: steps(found.consistency.uses),
        claims: questions.flatMap(question => {
            const answer = found.answers.get(question);
            return answer ? [{ name: question.name, ...placeOf(question.at), ...answer, uses: steps(answer.uses) }] : [];
        }),
        ...found.types && { types: {
            impossible: found.types.impossible.map(({ claim, uses, below }) => ({ type: claim.name, ...placeOf(claim.at), uses: steps(uses), below: [...below] })),
            undecided: found.types.undecided.map(({ claim }) => claim.name)
        } },
        ...found.redundant && { redundant: [...found.redundant].map(([claim, uses]) => ({ name: claim.name, ...placeOf(claim.at), uses: steps(uses) })) }
    };
}
