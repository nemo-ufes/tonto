import type { LangiumSharedServices } from 'langium/lsp';
import { evaluatedStateContents, type StateContents } from './state-contents.js';
import { evaluateStandaloneState, type StandaloneFinding } from './standalone-check.js';
import { construct } from './state/construct.js';
import type { AxiomDocument, Settling } from './state/evaluate.js';
import { formatStandalone } from './state/format.js';
import type { Unsaved } from './state/imports.js';
import { statesOf } from './state/states.js';
import type { Theory } from './state/theory.js';

export interface WitnessRequest {
    /** A state URI beside the ontology file. */
    readonly source: string;
    readonly where: string;
    readonly axioms: AxiomDocument[];
    readonly unsaved?: Unsaved;
    readonly deadline: number;
    readonly canceled?: () => boolean;
    readonly includeContents?: boolean;
}

export type WitnessResult =
    | { status: 'constructed'; state: string; individuals: number; contents?: StateContents }
    | { status: 'stalled' | 'unsupported' | 'budget-exceeded'; message: string; finding?: StandaloneFinding };

/** Check the text that will be returned or written as a test. */
export async function verifyWitness(shared: LangiumSharedServices, request: WitnessRequest, state: string): Promise<WitnessResult> {
    const { source, where, axioms, unsaved, deadline, canceled } = request, milliseconds = deadline - performance.now();
    if (milliseconds <= 0 || canceled?.()) return { status: 'budget-exceeded', message: 'The state could not be evaluated within the work budget.' };
    const drafts = statesOf({ source, text: state });
    if (drafts.length !== 1 || !drafts[0].isStandalone) return { status: 'stalled', message: 'An example must be one standalone state.' };
    const settling: Settling = {};
    const checked = await evaluateStandaloneState(shared, drafts[0], axioms, [where], unsaved, { milliseconds, steps: 1_000_000, canceled }, settling);
    if (checked.isIncomplete || performance.now() >= deadline || canceled?.()) return { status: 'budget-exceeded', message: 'Evaluation exceeded its work budget.' };
    const finding = checked.findings.find(d => d.severity === 'error') ?? checked.expected[0];
    if (!finding && checked.answers[0]?.result === 'true' && checked.tested === 1 && settling.settled) {
        const { schema, population } = settling.settled, entities = new Set([...population.types.keys(), ...population.former.keys()]);
        const individuals = [...entities].filter(name => !schema.classes.has(name) && !schema.isValue(name)).length;
        const contents = request.includeContents ? evaluatedStateContents({ source, text: state }, drafts[0], checked, settling.settled) : undefined;
        return { status: 'constructed', state, individuals, contents };
    }
    return { status: 'stalled', message: finding?.message ?? 'Evaluation did not confirm the target.', finding };
}

/** CLI and editor both require the standalone evaluator to accept a draft. */
export async function constructWitness(shared: LangiumSharedServices, theory: Theory, request: WitnessRequest): Promise<WitnessResult> {
    const tried = new Set<string>();
    let found: WitnessResult = { status: 'stalled', message: 'Evaluation did not confirm the target.' };
    for (const candidate of construct(theory, request.where, request.deadline - performance.now(), request.canceled)) {
        if (candidate.status !== 'candidate') {
            if (found.status !== 'budget-exceeded' || candidate.status === 'budget-exceeded') found = candidate;
            continue;
        }
        const state = formatStandalone('state', candidate.state);
        if (!state || tried.has(state)) continue;
        tried.add(state);
        const verified = await verifyWitness(shared, request, state);
        if (verified.status === 'constructed' || verified.status === 'budget-exceeded') return verified;
        if (candidate.atCapacity) found = { status: 'budget-exceeded', message: 'Allocation reached the limit on new individuals.' };
        else if (found.status !== 'budget-exceeded') found = verified;
    }
    return found;
}
