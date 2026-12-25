import type { AxiomConflict, AxiomExamples, ProofReport, ProofStep, ProvedClaim, ProvedOntology, RedundantInvariant, ShownExample } from './proofs.js';
import type { Doubt } from './prove.js';
import { enumerate } from './state/notices.js';

const why = (doubt: Doubt, seconds: number): string => ({
    time: `No answer in ${seconds} second${seconds === 1 ? '' : 's'}. More time may settle it.`,
    calculation: `No proof in ${seconds} second${seconds === 1 ? '' : 's'}. The axioms calculate, and no counterexample was found with the few numbers that were tried.`,
    infinite: 'It has no proof, and no finite counterexample was found.',
    kinds: 'The only counterexample that was found needs an individual of a kind, or of a common subtype, that the ontology does not declare. An ontology that imports it could declare one.',
    dates: 'A counterexample was found, but it needs more days or times than there are between those that the axioms name.',
    unconfirmed: 'A counterexample was found, but its evaluation did not confirm it.'
})[doubt];

/** The same for an example that was looked for. */
const whyNone = (doubt: Doubt, seconds: number): string => ({
    time: `None was found in ${seconds} second${seconds === 1 ? '' : 's'}. More time may settle it.`,
    calculation: `None was found in ${seconds} second${seconds === 1 ? '' : 's'}. The axioms calculate, and only a few numbers were tried.`,
    infinite: 'No finite one was found, and no proof that there is none.',
    kinds: 'The only one that was found needs an individual of a kind, or of a common subtype, that the ontology does not declare. An ontology that imports it could declare one.',
    dates: 'One was found, but it needs more days or times than there are between those that the axioms name.',
    unconfirmed: 'One was found, but its evaluation did not confirm it.'
})[doubt];

/** Some names in a sentence, of which there can be hundreds. */
export const someOf = (all: readonly string[], by: 'or' | 'and' = 'or'): string => enumerate(all.length > 6 ? [...all.slice(0, 5), `${all.length - 5} others`] : all, by);

const indent = (text: string, by: string) => text.trimEnd().split('\n').map(line => line && by + line).join('\n');

const step = ({ label, file, line }: ProofStep, display: (file: string) => string, own?: string) => file === undefined ? label : `${label} (${file === own ? 'line ' : `${display(file)}:`}${line})`;
const from = (uses: readonly ProofStep[], display: (file: string) => string, own: string) => uses.length ? `From ${enumerate(uses.map(use => step(use, display, own)))}.` : '';

/** The types that a conflict leaves without a possible instance, with those that specialize them. */
export const emptyIn = ({ types }: AxiomConflict): string[] => [...new Set(types.flatMap(({ type, below }) => [type, ...below]))];

/** What it would take to resolve a conflict, as far as that is known. */
function remedy({ uses, cures }: AxiomConflict, then: string): string {
    if (!cures.length) return '';
    const axioms = uses.filter(use => use.isAxiom).length;
    const what = axioms > 1 && cures.length === axioms ? axioms === 2 ? 'either of the two axioms' : `any one of the ${axioms} axioms` : enumerate(cures.map(use => use.label), 'or');
    return `If ${what} is left out, ${then}.`;
}

/** Which statements exclude something together. */
const excluded = ({ uses }: AxiomConflict, display: (file: string) => string, own?: string): string =>
    uses.length ? `Excluded by ${enumerate(uses.map(use => step(use, display, own)))}${uses.length > 1 ? ' together' : ''}.` : 'What the ontology declares of its types is enough to exclude it.';

const contradictory = ({ ontology, conflicts: [conflict] }: ProvedOntology, display: (file: string) => string) =>
    [`The axioms of ${ontology} contradict each other, so everything would follow from them. No state satisfies ${enumerate(conflict.uses.map(use => step(use, display)))}.`, remedy(conflict, 'the rest is consistent')].filter(Boolean).join('\n');

/** Why some types can have no instance: the statements that exclude the first of them, and what follows. */
export function explainedConflict(conflict: AxiomConflict, display: (file: string) => string, own?: string): string {
    const [first, ...others] = emptyIn(conflict);
    return [excluded(conflict, display, own), others.length ? `Then there can be no instance of ${someOf(others)} either.` : '', remedy(conflict, `there can be an instance of ${first}`)].filter(Boolean).join('\n');
}

/** What the verdict on one claim rests on, without the counterexample. With `isShort`, a conflict is explained elsewhere. */
export function explained(claim: ProvedClaim, conflicts: readonly AxiomConflict[], display: (file: string) => string, seconds: number, isShort = false): string {
    const { file, verdict, uses, doubt, seconds: tried = seconds, isIdle, missing, state } = claim, conflict = claim.conflict === undefined ? undefined : conflicts[claim.conflict];
    if (verdict === 'refuted') return state === undefined ? 'The axioms admit a situation in which it is false, for which no state could be written.' : 'The axioms admit a state in which it is false.';
    if (verdict === 'undecided') return why(doubt!, Math.round(tried * 10) / 10);
    if (!isIdle) return from(uses, display, file) || 'No axiom is needed for it. What the ontology declares of its types is enough.';
    // What the proof uses would only be another way to say so.
    return [missing === undefined ? 'It says nothing, since nothing can satisfy its condition.' : `It says nothing, since no state can have an instance of ${missing}.`,
        ...conflict && !(isShort && conflict.types.length) ? [excluded(conflict, display, file), remedy(conflict, missing === undefined ? 'something can satisfy it' : `there can be an instance of ${conflict.types[0].type}`)] : []].filter(Boolean).join('\n');
}

/** Why an invariant says nothing new. */
export function explainedInvariant({ uses, isIdle, file }: RedundantInvariant, display: (file: string) => string): string {
    const said = enumerate(uses.map(use => step(use, display, file)));
    if (isIdle) return `It says nothing, since nothing can satisfy its condition.${uses.length ? ` ${excluded({ uses, types: [], cures: [] }, display, file)}` : ''}`;
    return uses.length ? `Follows from ${said}.` : 'It is true whatever a state says.';
}

/** Which of several redundant invariants can go, since one of two that say the same is needed. */
export function spared(redundant: readonly RedundantInvariant[]): string {
    if (redundant.length < 2) return '';
    const staying = redundant.filter(one => one.stays).map(one => one.name);
    return staying.length ? `If the other redundant ones go, ${someOf(staying, 'and')} ${staying.length > 1 ? 'have' : 'has'} to stay.` : `${redundant.length > 2 ? `All ${redundant.length}` : 'Both'} redundant invariants can go together.`;
}

/** How many claims have each verdict, and how many hold only because nothing satisfies their condition. */
export function tally(claims: readonly ProvedClaim[]): string[] {
    const idle = claims.filter(c => c.isIdle).length;
    return (['proved', 'refuted', 'undecided'] as const).flatMap(verdict => {
        const count = claims.filter(c => c.verdict === verdict).length;
        return count ? [`${count} ${verdict}${verdict === 'proved' && idle ? ` (${idle < count ? idle : idle > 1 ? 'all' : 'which'} ${idle > 1 ? 'say' : 'says'} nothing)` : ''}`] : [];
    });
}

/** What a prover found, for a person or an agent to read. Every file is named by `display`. */
export function renderProofs({ ontologies }: Pick<ProofReport, 'ontologies'>, display: (file: string) => string, seconds: number): string {
    const entry = ({ name, file, line, column }: { name: string; file: string; line: number; column: number }, verdict: string, ...reasons: string[]) =>
        [`${file.startsWith('query ') ? file : `${display(file)}:${line}:${column}`}  ${verdict}  ${name}`, ...reasons.filter(Boolean).map(text => indent(text, '    '))].join('\n');
    const claim = (one: ProvedClaim, conflicts: readonly AxiomConflict[]) => {
        const { verdict, state } = one, reason = explained(one, conflicts, display, seconds, true);
        return state === undefined ? entry(one, verdict, reason) : entry(one, verdict, reason.replace(/\.$/, ':'), indent(state, '    '));
    };
    const about = (found: ProvedOntology) => {
        const { ontology, consistency, conflicts, claims, undecidedTypes: undecided, redundant, undecidedInvariants = [] } = found;
        if (consistency === 'contradictory') return contradictory(found, display);
        const empty = conflicts.filter(c => c.types.length), none = [...new Set(empty.flatMap(emptyIn))];
        const heading = consistency === 'undecided' ? `Whether the axioms of ${ontology} are consistent is undecided. If they are not, a proof from them means nothing.`
            : none.length ? `The axioms of ${ontology} are consistent only without an instance of ${someOf(none)}.` : `The axioms of ${ontology} are consistent${undecided && !undecided.length ? ', and every type can have instances' : ''}.`;
        const counts = [none.length ? `${none.length} impossible type${none.length === 1 ? '' : 's'}` : '', ...tally(claims), redundant?.length ? `${redundant.length} redundant` : ''].filter(Boolean).join(', ');
        return [
            heading,
            undecided?.length ? `Whether there can be an instance of ${someOf(undecided)} is undecided.` : '',
            ...empty.map(one => entry({ ...one.types[0], name: one.types[0].type }, 'impossible', explainedConflict(one, display, one.types[0].file))),
            ...claims.map(one => claim(one, conflicts)),
            ...(redundant ?? []).map(one => entry(one, 'redundant', explainedInvariant(one, display))),
            // Of what is said of an impossible type nothing is reported, although it follows.
            redundant && !redundant.length && !undecidedInvariants.length && !empty.length ? 'No invariant follows from the others.' : '',
            spared(redundant ?? []),
            undecidedInvariants.length ? `Whether ${someOf(undecidedInvariants)} ${undecidedInvariants.length > 1 ? 'follow' : 'follows'} from the others is undecided.` : '',
            counts || 'There is no conjecture to prove.'
        ].filter(Boolean).join('\n');
    };
    return ontologies.map(about).join('\n\n');
}

/** What is shown by a state, or why there is none, without the text of the state. */
export function exampleText(what: 'satisfied' | 'broken' | 'defined' | 'true', { verdict, state, message, uses, doubt }: ShownExample, display: (file: string) => string, seconds: number, own = ''): string {
    const rests = from(uses, display, own);
    if (verdict === 'undecided') return `Whether a state ${{ satisfied: 'gives it something to say', broken: 'breaks it alone', defined: 'has an example of it', true: 'makes it true' }[what]} is undecided. ${whyNone(doubt!, seconds)}`;
    if (verdict === 'none') {
        const none = { satisfied: 'No state meets its condition, so it says nothing.', broken: `No state breaks it alone, since it ${uses.length ? 'follows from everything else' : 'is always true'}.`,
            defined: 'No state has an example of it.', true: 'No state that satisfies the axioms makes it true.' }[what];
        return [none, rests].filter(Boolean).join(' ');
    }
    if (state === undefined) return `The axioms admit a situation that ${{ satisfied: 'satisfies it', broken: 'breaks it alone', defined: 'shows it', true: 'makes it true' }[what]}, for which no state could be written.`;
    return what === 'broken' ? `This state breaks it and nothing else.${message ? ` ${message}` : ''}` : `This state ${{ satisfied: 'satisfies it', defined: 'shows it', true: 'makes it true' }[what]}.`;
}

/** The two examples of an axiom, or the one of a definition, with what each of them shows. */
export const examplesIn = ({ kind, satisfied, broken }: AxiomExamples): { what: 'satisfied' | 'broken' | 'defined'; shown: ShownExample }[] =>
    [{ what: kind === 'invariant' ? 'satisfied' as const : 'defined' as const, shown: satisfied }, ...broken ? [{ what: 'broken' as const, shown: broken }] : []];

/** The states that show what axioms say, for a person or an agent to read. */
export function renderExamples({ ontologies }: Pick<ProofReport, 'ontologies'>, display: (file: string) => string, seconds: number): string {
    const told = (what: Parameters<typeof exampleText>[0], shown: ShownExample, own?: string) => {
        const text = exampleText(what, shown, display, seconds, own);
        return indent(shown.state === undefined ? text : `${text.replace(/\.$/, ':')}\n${indent(shown.state, '    ')}`, '    ');
    };
    return ontologies.map(found => {
        const { ontology, consistency, examples = [], situations = [] } = found;
        if (consistency === 'contradictory') return contradictory(found, display);
        const parts = [
            ...examples.map(one => [`${display(one.file)}:${one.line}:${one.column}  ${one.name}`, ...examplesIn(one).map(({ what, shown }) => told(what, shown, one.file))].join('\n')),
            ...situations.map((one, i) => [`query ${i + 1}  ${one.formula}`, told('true', one)].join('\n'))
        ];
        return parts.join('\n\n') || `The axioms of ${ontology} say nothing that a state could show.`;
    }).join('\n\n');
}

/** Whether each example that was asked for was found. */
export const isAllShown = ({ ontologies, diagnostics }: ProofReport): boolean => !diagnostics.length && ontologies.length > 0
    && ontologies.every(({ consistency, examples = [], situations = [] }) => consistency !== 'contradictory' && [...examples.flatMap(e => examplesIn(e).map(({ shown }) => shown)), ...situations].every(({ state }) => state !== undefined));

/** Whether the axioms are known to be consistent, no type is impossible, and everything that was asked follows. */
export const isAllProved = ({ ontologies, diagnostics }: ProofReport): boolean => !diagnostics.length && ontologies.length > 0
    && ontologies.every(({ consistency, claims, conflicts }) => consistency === 'consistent' && !conflicts.some(c => c.types.length) && claims.every(claim => claim.verdict === 'proved'));
