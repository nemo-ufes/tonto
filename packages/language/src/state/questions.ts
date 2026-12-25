import type { Cause } from './causes.js';
import { and, FALSE, keyOf, TRUE, type Formula, type Variable } from './logic.js';
import type { Location } from './syntax.js';
import type { Axiom, Theory } from './theory.js';
import { withoutTotals } from './totals.js';
import { finiteOf, tptpOf, type TptpProblem } from './tptp.js';

/** A problem for a theorem prover, whose goal follows from its axioms if it has a proof. Without a goal, a proof shows that they contradict each other. */
export interface Problem {
    readonly text: string;
    /** The text for a search for finite models, unless it would have to calculate. */
    readonly finite?: string;
    readonly origins: ReadonlyMap<string, Cause>;
    /** Why a model could be one that no state has. */
    readonly doubt?: 'paths' | 'dates';
}

/** Something that should follow from the axioms of an ontology. */
export interface Claim {
    /** Its name, or its formula if it has none. */
    readonly name: string;
    readonly isNamed: boolean;
    /** Whether it was asked in passing, and is no conjecture of the ontology. */
    readonly isQuery: boolean;
    readonly at: Location;
    readonly axiom: Axiom;
}

/** A claim with what a prover is asked about it. */
export interface Question extends Claim {
    readonly problem: Problem;
    /** That nothing satisfies its condition, in which case it holds without saying anything. */
    readonly idle?: Problem;
}

function problemOf(theory: Theory): Problem {
    const { text, origins, approximated, isCrowded }: TptpProblem = tptpOf(theory, '');
    return { text, origins, finite: finiteOf(withoutTotals(theory), '')?.text, ...approximated ? { doubt: 'paths' as const } : isCrowded ? { doubt: 'dates' as const } : {} };
}

/** That nothing satisfies the condition under which an axiom says something, or nothing if it has none. */
function idleOf({ variables, domain, condition, ...axiom }: Axiom): Axiom | undefined {
    const bound: Variable[] = [...variables], given: Formula[] = [domain];
    let body = condition;
    while (body.op === 'all' || body.op === 'implies') {
        if (body.op === 'all') bound.push(body.variable);
        given.push(body.args[0]);
        body = body.args[1];
    }
    const all = and(...given);
    return keyOf(all) === keyOf(TRUE) ? undefined : { ...axiom, variables: bound, domain: all, condition: FALSE };
}

/** Whether the axioms of an ontology contradict each other. */
export const consistencyOf = (theory: Theory): Problem => problemOf({ ...theory, conjectures: [], queries: [] });

/** The conjectures of an ontology, and each query about it that is true or false. */
export function claimsOf({ schema, conjectures, queries }: Theory): Claim[] {
    return [
        ...schema.conjectures.map(({ owner, name, unnamed, at }, i) =>
            ({ name: unnamed || !owner || name.startsWith(`${owner}.`) ? name : `${owner}.${name}`, isNamed: !unnamed, isQuery: false, at, axiom: conjectures[i] })),
        ...queries.flatMap(({ text, holds }, i) => {
            const at = { source: `query ${i + 1}`, line: 1, column: 1 };
            return holds ? [{ name: text, isNamed: false, isQuery: true, at, axiom: { code: 'conjecture-refuted', name: text, at, variables: [], domain: TRUE, condition: holds } }] : [];
        })
    ];
}

export function questionOf(theory: Theory, claim: Claim): Question {
    const ask = (axiom: Axiom) => problemOf({ ...theory, conjectures: [axiom], queries: [] }), idle = idleOf(claim.axiom);
    return { ...claim, problem: ask(claim.axiom), ...idle && { idle: ask(idle) } };
}
