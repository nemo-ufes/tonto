import type { ProofReport, ProofStep, ProvedClaim, ProvedOntology } from './api.js';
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

/** Some names in a sentence, of which there can be hundreds. */
const names = (all: readonly string[]) => enumerate(all.length > 6 ? [...all.slice(0, 5), `${all.length - 5} others`] : all, 'or');

const indent = (text: string, by: string) => text.trimEnd().split('\n').map(line => line && by + line).join('\n');

/** What a prover found, for a person or an agent to read. Every file is named by `display`. */
export function renderProofs({ ontologies }: ProofReport, display: (file: string) => string, seconds: number): string {
    const step = ({ label, file, line }: ProofStep, own?: string) => file === undefined ? label : `${label} (${file === own ? 'line ' : `${display(file)}:`}${line})`;
    const from = (uses: readonly ProofStep[], own: string) => uses.length ? `From ${enumerate(uses.map(use => step(use, own)))}.` : '';
    const entry = ({ name, file, line, column }: { name: string; file: string; line: number; column: number }, verdict: string, ...reasons: string[]) =>
        [`${file.startsWith('query ') ? file : `${display(file)}:${line}:${column}`}  ${verdict}  ${name}`, ...reasons.filter(Boolean).map(text => indent(text, '    '))].join('\n');
    const claim = (one: ProvedClaim) => {
        const { file, verdict, uses, doubt, isIdle, state } = one;
        if (verdict === 'refuted') return entry(one, verdict, state === undefined ? 'The axioms admit a situation in which it is false, for which no state could be written.' : 'The axioms admit a state in which it is false:', state === undefined ? '' : indent(state, '    '));
        return entry(one, verdict, verdict === 'proved' ? from(uses, file) : why(doubt!, seconds), isIdle ? 'Nothing can satisfy its condition, so it says nothing.' : '');
    };
    const about = ({ ontology, consistency, contradiction, claims, types, redundant }: ProvedOntology) => {
        if (consistency === 'contradictory') return `The axioms of ${ontology} contradict each other, so everything would follow from them. No state satisfies ${enumerate(contradiction.map(use => step(use)))}.`;
        const { impossible = [], undecided = [] } = types ?? {}, none = impossible.flatMap(({ type, below }) => [type, ...below]);
        const heading = consistency === 'undecided' ? `Whether the axioms of ${ontology} are consistent is undecided. If they are not, a proof from them means nothing.`
            : `The axioms of ${ontology} are consistent${none.length ? `, but no state can have an instance of ${names(none)}` : types && !undecided.length ? ', and every type can have instances' : ''}.`;
        const count = (verdict: ProvedClaim['verdict']) => claims.filter(c => c.verdict === verdict).length;
        const counts = [none.length ? `${none.length} impossible type${none.length === 1 ? '' : 's'}` : '', ...(['proved', 'refuted', 'undecided'] as const).map(verdict => count(verdict) ? `${count(verdict)} ${verdict}` : ''),
            redundant?.length ? `${redundant.length} redundant` : ''].filter(Boolean).join(', ');
        return [
            heading,
            undecided.length ? `Whether there can be an instance of ${names(undecided)} is undecided.` : '',
            ...impossible.map(one => entry({ ...one, name: one.type }, 'impossible', from(one.uses, one.file), one.below.length ? `The same holds for what specializes it: ${enumerate(one.below)}.` : '')),
            ...claims.map(claim),
            ...(redundant ?? []).map(one => entry(one, 'redundant', from(one.uses, one.file))),
            redundant && !redundant.length ? 'No invariant is known to follow from the others.' : '',
            counts || 'There is no conjecture to prove.'
        ].filter(Boolean).join('\n');
    };
    return ontologies.map(about).join('\n\n');
}

/** Whether the axioms are known to be consistent, no type is impossible, and everything that was asked follows. */
export const isAllProved = ({ ontologies, diagnostics }: ProofReport): boolean => !diagnostics.length && ontologies.length > 0
    && ontologies.every(({ consistency, claims, types }) => consistency === 'consistent' && !types?.impossible.length && claims.every(claim => claim.verdict === 'proved'));
