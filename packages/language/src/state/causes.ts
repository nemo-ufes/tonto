import type { Axiom, Rule } from './theory.js';
import type { Location } from './syntax.js';

/** A statement that a conclusion rests on, as a message names it. Whoever knows the taxonomy needs no label for a specialization. */
export interface Cause { at?: Location; label?: string; isDefinitionOf?: string; form?: 'definition' | 'invariant' }

/** Tells the statement that two causes speak of. A statement can have several consequences, each written on its own. */
export const statementOf = ({ label, at }: Cause): string => `${label} ${at?.source} ${at?.line}`;

/** How a message at some place names causes. An axiom of the same document comes with its line. */
export const labelsOf = (causes: readonly Cause[], at: Location): string[] => [...new Set(causes.flatMap(({ label, at: place, form }) =>
    label ? [label + (form && place?.source === at.source && place.line !== at.line ? ` in line ${place.line}` : '')] : []))];

export const ONE_SORTAL: Cause = { label: 'the rule that nothing has two ultimate sortals' };
export const ONE_NATURE: Cause = { label: 'the rule that nothing has two natures' };

export function causeOf(part: Axiom | Rule): Cause {
    const { at } = part;
    if (!('code' in part)) {
        const name = typeof part.head === 'string' ? part.head : `${part.head.owner}.${part.head.name ?? part.head.relation?.name ?? part.head.target}`;
        return { at, form: 'definition', label: `the definition of ${name}`, isDefinitionOf: name };
    }
    const { code, name, end } = part;
    switch (code) {
        case 'specialization': case 'nature': case 'endpoint': case 'owner': case 'ended': case 'apart': case 'values': return {};
        case 'end': return { at, label: `the rule that whatever has a value for ${name} no longer exists` };
        case 'fact-after-end': return { at, label: `the rule that a completed process has no ${name}` };
        case 'literals': return { at, label: `the literals of ${name}` };
        case 'unique-violated': return { at, label: `the declaration that ${name}` };
        case 'invariant-violated': return { at, form: 'invariant', label: /^Invariant ["']/.test(name) ? 'the i' + name.slice(1) : `the invariant ${name}` };
        case 'membership-contradicts-definition': return { at, form: 'definition', label: `the definition of ${name}`, isDefinitionOf: name };
        case 'disjointness-violated': return { at, label: `the disjoint set ${name}` };
        case 'coverage-violated': return { at, label: `the complete set ${name}` };
        case 'multiplicity-violated': return { at, label: `the multiplicity ${name.slice(name.lastIndexOf(' ') + 1)} ${end ? `at the ${end} end ` : ''}of ${name.slice(0, name.lastIndexOf(' '))}` };
        case 'incompatible-classifications': return { at, label: `the nature of ${name}` };
        case 'subsets-violated': return { at, label: `the inclusion of ${name}` };
        case 'redefinition-violated': return { at, label: `the redefinition ${name}` };
        case 'refined-type-violated': return { at, label: `the type ${name.slice(name.indexOf(': ') + 2)} of ${name.slice(0, name.indexOf(': '))}` };
        case 'definition-exceeds-ground': return { at, label: `the ground of ${name}` };
        case 'relator-binds-one': case 'depends-on-bearer': case 'end-before-beginning': case 'part-outside-event': case 'participant-outside-event':
            return { at, label: `the rule that ${name}` };
        case 'parthood-cycle': case 'constitution-cycle': case 'inherence-cycle': case 'historical-dependence-cycle': return { label: `the rule that ${name}` };
        default: return { at, label: `what is declared of ${name}` };
    }
}
