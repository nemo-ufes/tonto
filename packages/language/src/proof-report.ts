import type { AxiomExamples, ProofReport, ProofStep, ProvedClaim, ProvedOntology, ShownExample } from './proofs.js';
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
const names = (all: readonly string[]) => enumerate(all.length > 6 ? [...all.slice(0, 5), `${all.length - 5} others`] : all, 'or');

const indent = (text: string, by: string) => text.trimEnd().split('\n').map(line => line && by + line).join('\n');

const step = ({ label, file, line }: ProofStep, display: (file: string) => string, own?: string) => file === undefined ? label : `${label} (${file === own ? 'line ' : `${display(file)}:`}${line})`;
const from = (uses: readonly ProofStep[], display: (file: string) => string, own: string) => uses.length ? `From ${enumerate(uses.map(use => step(use, display, own)))}.` : '';

const contradictory = (ontology: string, uses: readonly ProofStep[], display: (file: string) => string) =>
    `The axioms of ${ontology} contradict each other, so everything would follow from them. No state satisfies ${enumerate(uses.map(use => step(use, display)))}.`;

/** What the verdict on one claim rests on, without the counterexample. */
export function explained({ file, verdict, uses, doubt, isIdle, state }: ProvedClaim, display: (file: string) => string, seconds: number): string {
    if (verdict === 'refuted') return state === undefined ? 'The axioms admit a situation in which it is false, for which no state could be written.' : 'The axioms admit a state in which it is false.';
    return [verdict === 'proved' ? from(uses, display, file) || 'No axiom is needed for it. What the ontology declares of its types is enough.' : why(doubt!, seconds), isIdle ? 'Nothing can satisfy its condition, so it says nothing.' : ''].filter(Boolean).join('\n');
}

/** What a prover found, for a person or an agent to read. Every file is named by `display`. */
export function renderProofs({ ontologies }: Pick<ProofReport, 'ontologies'>, display: (file: string) => string, seconds: number): string {
    const entry = ({ name, file, line, column }: { name: string; file: string; line: number; column: number }, verdict: string, ...reasons: string[]) =>
        [`${file.startsWith('query ') ? file : `${display(file)}:${line}:${column}`}  ${verdict}  ${name}`, ...reasons.filter(Boolean).map(text => indent(text, '    '))].join('\n');
    const claim = (one: ProvedClaim) => {
        const { verdict, state } = one, reason = explained(one, display, seconds);
        return state === undefined ? entry(one, verdict, reason) : entry(one, verdict, reason.replace(/\.$/, ':'), indent(state, '    '));
    };
    const about = ({ ontology, consistency, contradiction, claims, types, redundant }: ProvedOntology) => {
        if (consistency === 'contradictory') return contradictory(ontology, contradiction, display);
        const { impossible = [], undecided = [] } = types ?? {}, none = impossible.flatMap(({ type, below }) => [type, ...below]);
        const heading = consistency === 'undecided' ? `Whether the axioms of ${ontology} are consistent is undecided. If they are not, a proof from them means nothing.`
            : `The axioms of ${ontology} are consistent${none.length ? `, but no state can have an instance of ${names(none)}` : types && !undecided.length ? ', and every type can have instances' : ''}.`;
        const count = (verdict: ProvedClaim['verdict']) => claims.filter(c => c.verdict === verdict).length;
        const counts = [none.length ? `${none.length} impossible type${none.length === 1 ? '' : 's'}` : '', ...(['proved', 'refuted', 'undecided'] as const).map(verdict => count(verdict) ? `${count(verdict)} ${verdict}` : ''),
            redundant?.length ? `${redundant.length} redundant` : ''].filter(Boolean).join(', ');
        return [
            heading,
            undecided.length ? `Whether there can be an instance of ${names(undecided)} is undecided.` : '',
            ...impossible.map(one => entry({ ...one, name: one.type }, 'impossible', from(one.uses, display, one.file), one.below.length ? `The same holds for what specializes it: ${enumerate(one.below)}.` : '')),
            ...claims.map(claim),
            ...(redundant ?? []).map(one => entry(one, 'redundant', from(one.uses, display, one.file))),
            redundant && !redundant.length ? 'No invariant is known to follow from the others.' : '',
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
    return ontologies.map(({ ontology, consistency, contradiction, examples = [], situations = [] }) => {
        if (consistency === 'contradictory') return contradictory(ontology, contradiction, display);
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
    && ontologies.every(({ consistency, claims, types }) => consistency === 'consistent' && !types?.impossible.length && claims.every(claim => claim.verdict === 'proved'));
