import type { ProofReport, ProofStep, ProvedClaim, ProvedOntology } from './api.js';
import type { Doubt } from './prove.js';
import { enumerate } from './state/notices.js';

const why = (doubt: Doubt, seconds: number): string => ({
    time: `No answer in ${seconds} second${seconds === 1 ? '' : 's'}. More time may settle it.`,
    calculation: `No proof in ${seconds} second${seconds === 1 ? '' : 's'}. The axioms calculate, so nothing could look for a counterexample.`,
    infinite: 'It has no proof, and no finite counterexample was found.',
    paths: 'A counterexample was found, but it may not count, since a prover knows paths of any length only in part.',
    dates: 'A counterexample was found, but it may not count, since it can have a day or a time that does not exist.'
})[doubt];

/** What a prover found, for a person or an agent to read. Every file is named by `display`. */
export function renderProofs({ ontologies }: ProofReport, display: (file: string) => string, seconds: number): string {
    const step = ({ label, file, line }: ProofStep, own?: string) => file === undefined ? label : `${label} (${file === own ? 'line ' : `${display(file)}:`}${line})`;
    const claim = ({ name, file, line, column, verdict, uses, doubt, isIdle }: ProvedClaim) => {
        const place = file.startsWith('query ') ? file : `${display(file)}:${line}:${column}`;
        const reason = verdict === 'proved' ? uses.length ? `From ${enumerate(uses.map(use => step(use, file)))}.` : '' : verdict === 'refuted' ? 'The axioms admit a situation in which it is false.' : why(doubt!, seconds);
        return [`${place}  ${verdict}  ${name}`, reason, isIdle ? 'Nothing can satisfy its condition, so it says nothing.' : ''].filter(Boolean).join('\n    ');
    };
    const about = ({ ontology, consistency, contradiction, claims }: ProvedOntology) => {
        const heading = consistency === 'contradictory' ? `The axioms of ${ontology} contradict each other, so everything would follow from them. No state satisfies ${enumerate(contradiction.map(use => step(use)))}.`
            : consistency === 'undecided' ? `Whether the axioms of ${ontology} are consistent is undecided. If they are not, a proof from them means nothing.` : `The axioms of ${ontology} are consistent.`;
        const count = (verdict: ProvedClaim['verdict']) => claims.filter(c => c.verdict === verdict).length;
        const counts = (['proved', 'refuted', 'undecided'] as const).filter(count).map(verdict => `${count(verdict)} ${verdict}`).join(', ');
        return [heading, ...claims.map(claim), consistency === 'contradictory' ? '' : counts || 'There is no conjecture to prove.'].filter(Boolean).join('\n');
    };
    return ontologies.map(about).join('\n\n');
}

/** Whether everything that was asked follows from axioms that are known to be consistent. */
export const isAllProved = ({ ontologies, diagnostics }: ProofReport): boolean => !diagnostics.length && ontologies.length > 0
    && ontologies.every(({ consistency, claims }) => consistency === 'consistent' && claims.every(claim => claim.verdict === 'proved'));
