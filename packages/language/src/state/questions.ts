import { amountsFor } from './amounts.js';
import type { Cause } from './causes.js';
import { completing } from './completeness.js';
import { and, FALSE, keyOf, read, TRUE, type Formula, type Variable } from './logic.js';
import type { Location } from './syntax.js';
import type { Axiom, Theory } from './theory.js';
import { withoutTotals } from './totals.js';
import { finiteOf, tptpOf, type Names, type TptpProblem } from './tptp.js';

/** A problem for a theorem prover, whose goal follows from its axioms if it has a proof. Without a goal, a proof shows that they contradict each other. */
export interface Problem {
    readonly text: string;
    readonly names: Names;
    readonly origins: ReadonlyMap<string, Cause>;
    /** In the order in which they are worth trying. */
    readonly searches: readonly Search[];
}

/** The same for a search for a finite situation in which the axioms hold and the goal does not. */
export interface Search {
    readonly text: string;
    /** How the text calls what the ontology speaks of. */
    readonly names: Names;
    /** Whether every situation that it admits is one that the axioms admit, so that finding one is enough. */
    readonly isExact: boolean;
    /** What an evaluator that does not confirm a situation leaves in doubt. */
    readonly doubt: 'unconfirmed' | 'calculation' | 'kinds';
    /** The part of the time that is left which it should have. */
    readonly share: number;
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
    /** Of the claim that these types have no instances at the same time. */
    readonly types?: readonly string[];
}

/** A claim with what a prover is asked about it. */
export interface Question extends Claim {
    readonly problem: Problem;
    /** That nothing satisfies its condition, in which case it holds without saying anything. */
    readonly idle?: Problem;
}

/** With `isClaim`, a counterexample is wanted that is a state of the ontology. Whether something is possible at all is up to the ontologies that import it too. */
function problemOf(theory: Theory, isClaim = false): Problem {
    const { text, names, origins } = tptpOf(theory, ''), reduced = withoutTotals(theory), open = finiteOf(reduced, ''), searches: Search[] = [];
    const add = ({ text, names }: TptpProblem, isExact: boolean, doubt: Search['doubt'], share: number) => searches.push({ text, names, isExact, doubt, share });
    const whole = isClaim || !open ? { ...reduced, checks: [...reduced.checks, ...completing(reduced)] } : reduced;
    // If the axioms calculate, a search knows a few numbers only.
    if (!open) for (const [i, numbers] of amountsFor(reduced).entries()) add(finiteOf(whole, '', numbers)!, false, 'calculation', i ? 1 : 1 / 4);
    else {
        if (isClaim) add(finiteOf(whole, '')!, true, 'unconfirmed', 3 / 4);
        add(open, !isClaim, 'kinds', 1);
    }
    return { text, names, origins, searches };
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

const about = (theory: Theory, axiom: Axiom, isClaim = false): Problem => problemOf({ ...theory, conjectures: [axiom], queries: [] }, isClaim);

/** Whether the axioms of an ontology contradict each other. */
export const consistencyOf = (theory: Theory): Problem => problemOf({ ...theory, conjectures: [], queries: [] });

/** The conjectures of an ontology, and each query about it that is true or false. */
export function claimsOf({ schema, conjectures, queries }: Theory): Claim[] {
    // One that is true whatever the state is has no axiom, so the two lists differ.
    const axiomAt = new Map(conjectures.map(axiom => [axiom.at, axiom])), always = { code: 'conjecture-refuted', variables: [], domain: TRUE, condition: TRUE };
    return [
        ...schema.conjectures.map(({ owner, name, unnamed, at }) =>
            ({ name: unnamed || !owner || name.startsWith(`${owner}.`) ? name : `${owner}.${name}`, isNamed: !unnamed, isQuery: false, at, axiom: axiomAt.get(at) ?? { ...always, name, at } })),
        ...queries.flatMap(({ text, holds }, i) => {
            const at = { source: `query ${i + 1}`, line: 1, column: 1 };
            return holds ? [{ name: text, isNamed: false, isQuery: true, at, axiom: { code: 'conjecture-refuted', name: text, at, variables: [], domain: TRUE, condition: holds } }] : [];
        })
    ];
}

export function questionOf(theory: Theory, claim: Claim): Question {
    const idle = idleOf(claim.axiom);
    return { ...claim, problem: about(theory, claim.axiom, true), ...idle && { idle: about(theory, idle) } };
}

/** What to ask about the types of an ontology, each of which should be able to have instances. */
export interface Types {
    /** For each type, from the most general on, the claim that it has none. */
    readonly claims: readonly Claim[];
    /** A type with those above it. */
    lineageOf(type: string): ReadonlySet<string>;
    /** Whether the types of a group can have instances at the same time. One situation then answers for all of them, and a proof that there is none uses the statement `some_0` for the first type, and so on. */
    together(types: readonly string[]): Problem;
}

export function typesOf(theory: Theory): Types {
    const { schema } = theory, lineageOf = (type: string) => schema.lineage.get(type)!, x: Variable = { id: -1, name: 'x', kind: 'entity' };
    const names = [...schema.classes.keys()].sort((a, b) => lineageOf(a).size - lineageOf(b).size);
    // The same problem for each question, with a line more. An ontology can have hundreds of types.
    const problem = consistencyOf(theory);
    const more = (text: string, names: Names, types: readonly string[]) => text + types.map((type, i) => `tff(some_${i}, axiom, ? [X: ${names.sort('entity')}]: ${names.type(type)}(X)).\n`).join('');
    return {
        lineageOf,
        claims: names.map(type => {
            const at = schema.placeOf(type), domain: Formula = { op: 'instance', of: read(x), type };
            return { name: type, types: [type], isNamed: true, isQuery: false, at, axiom: { code: 'type-always-empty', name: type, at, variables: [x], domain, condition: FALSE } };
        }),
        together: types => ({ ...problem, text: more(problem.text, problem.names, types), searches: problem.searches.map(search => ({ ...search, text: more(search.text, search.names, types) })) })
    };
}

/** For each invariant of these documents, whether it follows from everything else. One statement can say several things. */
export function invariantsOf(theory: Theory, isAsked: (at: Location) => boolean): { claim: Claim; problems: Problem[] }[] {
    const groups = new Map<string, Axiom[]>();
    for (const axiom of theory.checks) if (axiom.code === 'invariant-violated' && isAsked(axiom.at)) {
        const key = JSON.stringify([axiom.at.source, axiom.at.line, axiom.at.column]);
        groups.set(key, [...groups.get(key) ?? [], axiom]);
    }
    return [...groups.values()].map(axioms => {
        const [axiom] = axioms, rest = { ...theory, checks: theory.checks.filter(a => !axioms.includes(a)) };
        return { claim: { name: axiom.name, isNamed: true, isQuery: false, at: axiom.at, axiom }, problems: axioms.map(a => about(rest, a)) };
    });
}
