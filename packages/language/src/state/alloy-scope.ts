import { Contents } from './contents.js';
import { suggestedScope } from './exploration.js';
import { MAX_INFERRED, populationOf } from './population-sizes.js';
import type { Theory } from './theory.js';

export interface AlloyScopeSuggestion {
    readonly maximum: number;
    readonly basis: 'declarations' | 'requirements' | 'witness';
}

/** The selected goal and ground invariants can require populations that multiplicities alone miss. */
export function alloyScope(theory: Theory, witness?: number): AlloyScopeSuggestion {
    const contents = new Contents(theory), { schema, things, individuals } = contents;
    const baseline = suggestedScope(contents), declared = baseline + Math.min(4, baseline * contents.composingRules('entity'));
    const counts = populationOf(contents, theory.queries.find(q => !q.derived)?.holds);
    const named = individuals.filter(name => !schema.isValue(name));
    // Ultimate sortals are disjoint. Other classes may overlap, including with known individuals.
    const bySort = theory.kinds.reduce((sum, kind) => sum + (counts.get(kind) ?? 0), 0);
    const reserved = things.length - named.length;
    const inferred = reserved + Math.min(MAX_INFERRED, Math.max(bySort, ...counts.values()));
    const verified = witness === undefined ? 0 : reserved + witness;
    const maximum = Math.max(declared, inferred, verified);
    return { maximum, basis: verified >= maximum ? 'witness' : inferred > declared ? 'requirements' : 'declarations' };
}
