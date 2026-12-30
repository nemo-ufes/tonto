import type { ProofScope } from '../proof-scope.js';
import { amountsFor } from './amounts.js';
import { statementOf, type Cause } from './causes.js';
import { obligation, type Obligation } from './cvc5.js';
import { completing } from './completeness.js';
import { Contents } from './contents.js';
import { idleOf, neededBy, placeOf, saidOf, writtenIn } from './invariants.js';
import { and, FALSE, keyOf, not, read, some, TRUE, type Formula, type Variable } from './logic.js';
import { populationOf } from './population-sizes.js';
import type { Independence, Statement, Wanted } from './examples.js';
import { membersOf } from './members.js';
import type { Division } from './sorted.js';
import type { Definition, Location } from './syntax.js';
import type { Axiom, Theory } from './theory.js';
import { withoutTotals } from './totals.js';
import type { Single } from './smt.js';
import { finiteOf, realOf, tptpOf, type Names, type TptpProblem } from './tptp.js';

/** A problem for a theorem prover, whose goal follows from its axioms if it has a proof. Without a goal, a proof shows that they contradict each other. */
export interface Problem {
    readonly scope: ProofScope;
    readonly text: string;
    readonly names: Names;
    readonly origins: ReadonlyMap<string, Cause>;
    readonly singles: readonly Single[];
    /** Whether it describes paths or sums by what follows from them, so that there can be no proof of something that holds. */
    readonly isApproximated: boolean;
    /** In the order in which they are worth trying. */
    readonly searches: readonly Search[];
    /** Where the axioms calculate: the search for a situation with whatever numbers it takes, for a solver that calculates too. */
    readonly numeric?: Numeric;
}

/** A search for a finite situation that has all numbers. None that it finds is known to be one of the ontology before an evaluation. */
export interface Numeric extends Pick<Search, 'text' | 'names' | 'origins' | 'isExact' | 'doubt'> { readonly singles: readonly Single[] }

/** The same for a search for a finite situation in which the axioms hold and the goal does not. */
export interface Search {
    readonly text: string;
    /** How the text calls what the ontology speaks of. */
    readonly names: Names;
    readonly origins: ReadonlyMap<string, Cause>;
    /** Whether every situation that it admits is one that the axioms admit, so that finding one is enough. */
    readonly isExact: boolean;
    /** What an evaluator that does not confirm a situation leaves in doubt. */
    readonly doubt: 'unconfirmed' | 'calculation' | 'kinds';
    /** The part of the time that is left which it should have. */
    readonly share: number;
    /** What tells the kinds of things apart, if the search is to have a sort for each of them. */
    readonly division?: Division;
    /** How many things a situation is likely to have, in the order of the kinds of the division. */
    readonly population?: Population;
}

export interface Population {
    /** The sort of all things. */
    readonly sort: string;
    readonly kinds: readonly number[];
    readonly total: number;
}

/** Something that should follow from the axioms of an ontology. */
export interface Claim {
    /** Only original conjectures and queries have a direct SMT-LIB problem. */
    readonly native?: () => Obligation | undefined;
    /** Its name, or its formula if it has none. */
    readonly name: string;
    readonly isNamed: boolean;
    /** Whether it was asked in passing, and is no conjecture of the ontology. */
    readonly isQuery: boolean;
    readonly at: Location;
    readonly axiom: Axiom;
    /** Of the claim that these are not possible at the same time. */
    readonly possible?: readonly Pick<Possibility, 'name' | 'formula'>[];
    /** Of the claim that there is no example of something. The state that refutes it is one. */
    readonly example?: Example;
    /** Of the claim that the axioms leave this open, which takes a state for either side. */
    readonly independence?: Independence;
}

/** A state to look for, in which a formula is true, or in which an invariant is false and everything else is as it should be. */
export interface Example {
    readonly title: string;
    readonly isBroken?: boolean;
    /** What the state should say that a definition gives. */
    readonly gives?: Statement['gives'];
    /** Which side of an independence claim it shows. */
    readonly side?: Side;
}

/** That the formula of an independence claim is true, or false, in a state. */
export interface Side {
    readonly name: string;
    readonly isTrue: boolean;
    readonly formula: string;
    /** What is true wherever the side is about something. Where it is not, the state shows it only because there is nothing to be otherwise. */
    readonly premises: readonly string[];
}

/** What tells whether two claims are the same, before any problem is written. */
export const topicOf = ({ axiom: { variables, domain, condition }, possible }: Claim): string => keyOf({ op: possible?.map(one => one.name).join() ?? '', domain, condition }, variables);

/** What an ontology declares and should be possible, by the claim that it is not: a type with an instance, or a relation or an attribute with a value. */
export interface Possibility extends Claim {
    readonly kind: 'type' | 'relation' | 'attribute';
    /** What is true in a state that shows it. */
    readonly formula: string;
}

/** A claim with what a prover is asked about it. */
export interface Question extends Claim {
    readonly problem: Problem;
    /** That nothing satisfies its condition, in which case it holds without saying anything. */
    readonly idle?: Problem;
    /** The types that its condition needs an instance of, and the relations and attributes that it needs a value of. */
    readonly needs: readonly string[];
    /** Of an independence claim: the states to look for in which its formula is true, and those in which it is false, the most telling first. */
    readonly sides?: Sides;
}

export interface Sides { readonly true: readonly Sought[]; readonly false: readonly Sought[] }

/** With `isClaim`, a counterexample is wanted that is a state of the ontology. Whether something is possible at all is up to the ontologies that import it too. */
function problemOf(theory: Theory, isClaim = false): Problem {
    const problem = tptpOf(theory, '');
    return lazily({ ...problem, scope: theory.scope, isApproximated: !!problem.approximated?.length }, () => searchesOf(theory, isClaim));
}

/** Most of the time goes into writing the searches, and a proof that is known needs none. */
const lazily = ({ scope, text, names, origins, singles, isApproximated }: Omit<Problem, 'searches' | 'numeric'>, write: () => Pick<Problem, 'searches' | 'numeric'>): Problem => {
    let written: ReturnType<typeof write> | undefined;
    const all = () => written ??= write();
    return { scope, text, names, origins, singles, isApproximated, get searches() { return all().searches; }, get numeric() { return all().numeric; } };
};

function searchesOf(theory: Theory, isClaim: boolean): Pick<Problem, 'searches' | 'numeric'> {
    const reduced = withoutTotals(theory), open = finiteOf(reduced, ''), searches: Search[] = [], counts = populationOf(new Contents(reduced), deniedBy(reduced));
    const ofKinds = reduced.kinds.map(kind => counts.get(kind) ?? 0), total = Math.max(ofKinds.reduce((sum, n) => sum + n, 0), ...counts.values());
    const add = (problem: TptpProblem | undefined, isExact: boolean, doubt: Search['doubt'], share: number, isDivided = true) => {
        if (!problem) return;
        const { text, names, origins, division } = problem;
        searches.push({ text, names, origins, isExact, doubt, share, ...isDivided && division && { division }, ...total && { population: { sort: names.sort('entity'), kinds: ofKinds, total } } });
    };
    // Where everything has a kind that is known here, each kind can have a sort of its own, and a situation is found much sooner.
    const complete = { ...reduced, checks: [...reduced.checks, ...completing(reduced)] }, whole = (numbers?: readonly string[]) => finiteOf(complete, '', numbers);
    let numeric: Numeric | undefined;
    // If the axioms calculate, a search knows a few numbers only.
    if (!open) {
        for (const [i, numbers] of amountsFor(reduced).entries()) add(whole(numbers), false, 'calculation', i ? 1 : 1 / 4);
        const real = realOf(complete);
        if (real) numeric = { text: real.text, names: real.names, origins: real.origins, singles: real.singles, isExact: false, doubt: 'calculation' };
    } else {
        if (isClaim) add(whole(), true, 'unconfirmed', 3 / 4);
        else if (open.division) add(whole(), true, 'kinds', 1 / 2);
        // This one admits what has a kind that no ontology declares yet, or two types without one below both.
        add(open, !isClaim, 'kinds', 1, false);
    }
    return { searches, ...numeric && { numeric } };
}

/** What a situation has to have for the goal to be false in it, as far as that says how many things it takes. */
function deniedBy({ conjectures: [goal] }: Theory): Formula | undefined {
    if (!goal) return undefined;
    const { variables, domain, condition } = goal;
    return variables.reduceRight((f, v) => some(v, f), and(domain, denial(condition)));
}

/**
 * The same problem without some statements of the author. What a statement has no
 * label for is no choice of anyone's, as that whatever is of a type is of those above it.
 */
export function leavingOut(problem: Problem, isOut: (cause: Cause) => boolean): Problem {
    const rest = <T extends Pick<Problem, 'text' | 'origins'>>(one: T): T => ({ ...one, text: one.text.replace(/^tff\((\w+), axiom,[^]*?\)\.\n/gm, (all, name: string) => {
        const cause = one.origins.get(name);
        return cause?.label && isOut(cause) ? '' : all;
    }) });
    const { scope, text, names, origins, singles, isApproximated } = problem;
    return lazily(rest({ scope, text, names, origins, singles, isApproximated }), () => ({ searches: problem.searches.map(rest), ...problem.numeric && { numeric: rest(problem.numeric) } }));
}

/** The same with only these of them. */
export function keeping(problem: Problem, causes: readonly Cause[]): Problem {
    const kept = new Set(causes.map(statementOf));
    return leavingOut(problem, cause => !kept.has(statementOf(cause)));
}

const about = (theory: Theory, axiom: Axiom, isClaim = false): Problem => problemOf({ ...theory, conjectures: [axiom], queries: [] }, isClaim);

/** Whether the axioms of an ontology contradict each other. */
export const consistencyOf = (theory: Theory): Problem => problemOf({ ...theory, conjectures: [], queries: [] });

/** The conjectures and the independence claims of an ontology, and each query about it that is true or false. */
export function claimsOf({ schema, conjectures, independences, queries }: Theory, open: readonly Independence[] = []): Claim[] {
    // One that is true whatever the state is has no axiom, so the lists differ.
    const axiomAt = new Map([...conjectures, ...independences].map(axiom => [axiom.at, axiom]));
    const claim = (code: string) => ({ owner, name, unnamed, at }: Definition): Claim => ({
        name: unnamed || !owner || name.startsWith(`${owner}.`) ? name : `${owner}.${name}`, isNamed: !unnamed, isQuery: false, at,
        axiom: axiomAt.get(at) ?? { code, name, at, variables: [], domain: TRUE, condition: TRUE }
    });
    return [
        ...schema.conjectures.map(claim('conjecture-refuted')),
        ...schema.independences.map(def => ({ ...claim('independence')(def), independence: open.find(one => one.at === def.at) })),
        ...queries.flatMap(({ text, holds, derived }, i) => holds && !derived ? [queryClaim(text, i, holds)] : [])
    ];
}

function queryClaim(name: string, index: number, condition: Formula): Claim {
    const at = { source: `query ${index + 1}`, line: 1, column: 1 };
    return { name, isNamed: false, isQuery: true, at, axiom: { code: 'conjecture-refuted', name, at, variables: [], domain: TRUE, condition } };
}

export function questionOf(theory: Theory, claim: Claim): Question {
    const idle = idleOf(claim.axiom);
    let problem: Problem | undefined, condition: Problem | undefined;
    let smt: Obligation | null | undefined;
    return { ...claim, native: () => (smt ??= obligation(theory, claim.axiom) ?? null) ?? undefined, needs: neededBy(theory, idle), ...claim.independence && { sides: sidesOf(theory, claim, claim.independence) }, get problem() { return problem ??= about(theory, claim.axiom, true); }, get idle() { return condition ??= idle && about(theory, idle); } };
}

/**
 * The two questions of an independence claim, each about the whole formula: that
 * it is false of something is what makes `all p: Person | …` false. Neither
 * takes anything from the axioms, which are the same on both sides.
 */
function sidesOf(theory: Theory, { name, isNamed, at, axiom }: Claim, { title, formula, whenTrue, whenFalse }: Independence): Sides {
    const known = new Map(theory.queries.flatMap(({ text, derived, holds }) => derived && holds ? [[text, holds]] : []));
    const isFalse = axiom.variables.reduceRight((f, v) => some(v, f), and(axiom.domain, denial(axiom.condition)));
    const side = (isTrue: boolean, wanted: readonly Wanted[], plain: Axiom): Sought[] => {
        const premises = wanted.filter(w => w.isNeeded && known.has(w.formula)).map(w => w.formula), example: Example = { title: title + (isTrue ? 'True' : 'False'), side: { name, isTrue, formula, premises } };
        const sought = (one: Pick<Claim, 'name' | 'isQuery' | 'axiom'>, isNeeded: boolean): Sought => ({ claim: { ...one, isNamed, at, example }, problem: () => about(theory, one.axiom, true), isNeeded });
        return [
            ...wanted.flatMap(({ formula }) => {
                const premise = known.get(formula);
                return premise ? [sought({ name: formula, isQuery: true, axiom: closed(axiom, not(and(isTrue ? not(isFalse) : isFalse, premise))) }, false)] : [];
            }),
            sought({ name, isQuery: false, axiom: plain }, true)
        ];
    };
    return { true: side(true, whenTrue, closed(axiom, isFalse)), false: side(false, whenFalse, axiom) };
}

/** As an author denies it, `some p: Person | not …`. What was proved of the claim then answers for the conjecture that says so. */
const denial = (f: Formula): Formula => f.op === 'all' ? some(f.variable, and(f.args[0], denial(f.args[1]))) : not(f);

const closed = ({ code, name, at }: Axiom, condition: Formula): Axiom => ({ code, name, at, variables: [], domain: TRUE, condition });

/** What to ask about the declarations of an ontology, each of which should be able to have instances or values. */
export interface Possibilities {
    /** The types, from the most general on, and then the relations and attributes that can be without a value. */
    readonly claims: readonly Possibility[];
    /** Whatever is possible if this is, which it is itself, and the types above it. */
    lineageOf(name: string): ReadonlySet<string>;
    /** Whether all of these are possible at the same time. One situation then answers for all of them, and a proof that there is none uses the statement `some_0` for the first of them, and so on. */
    together(names: readonly string[]): Problem;
}

export function possibilitiesOf(theory: Theory, consistency: Problem): Possibilities {
    const { schema } = theory, members = new Map([...membersOf(schema).values()].map(member => [member.name, member])), lineageOf = (name: string) => schema.lineage.get(name) ?? members.get(name)!.above;
    const variable = (id: number, name: string, kind: Variable['kind']): Variable => ({ id, name, kind }), x = variable(-1, 'x', 'entity');
    const claim = (one: Pick<Possibility, 'name' | 'kind' | 'formula' | 'at'>, variables: Variable[], domain: Formula): Possibility => {
        const { name, at, formula } = one;
        return { ...one, possible: [{ name, formula }], isNamed: true, isQuery: false, axiom: { code: 'type-always-empty', name, at, variables, domain, condition: FALSE } };
    };
    const said = (name: string, names: Names) => {
        const slot = members.get(name)?.slot;
        return slot ? `? [X: ${names.sort('entity')}, Y: ${names.sort(slot.kind)}]: ${names.field(slot)}(X, Y)` : `? [X: ${names.sort('entity')}]: ${names.type(name)}(X)`;
    };
    const more = (text: string, names: Names, all: readonly string[]) => text + all.map((name, i) => `tff(some_${i}, axiom, ${said(name, names)}).\n`).join('');
    return {
        lineageOf,
        claims: [
            ...[...schema.classes.keys()].sort((a, b) => lineageOf(a).size - lineageOf(b).size).map(type =>
                claim({ name: type, kind: 'type', formula: `some ${type}.instances`, at: schema.placeOf(type) }, [x], { op: 'instance', of: read(x), type })),
            ...[...members.values()].map(({ slot, ...member }) => {
                const y = variable(-2, 'y', slot.kind);
                return claim(member, [x, y], { op: 'link', slot, left: read(x), right: read(y) });
            })
        ],
        // The same problem for each question, with a line more. An ontology can have hundreds of types.
        together: names => lazily({ ...consistency, text: more(consistency.text, consistency.names, names) }, () => {
            const asked = <T extends Pick<Search, 'text' | 'names'>>(search: T): T => ({ ...search, text: more(search.text, search.names, names) });
            return { searches: consistency.searches.map(asked), ...consistency.numeric && { numeric: asked(consistency.numeric) } };
        })
    };
}

const without = (theory: Theory, axioms: readonly Axiom[]): Theory => ({ ...theory, checks: theory.checks.filter(a => !axioms.includes(a)) });

/** An invariant, with what to ask to find out whether it follows from everything else. The problems are worked out when they are asked. */
export interface Invariant {
    readonly claim: Claim;
    /** Each thing that it says. There is none if it is true whatever the state is. */
    readonly parts: readonly InvariantPart[];
    /** What its conditions need an instance or a value of. */
    readonly needs: readonly string[];
}

export interface InvariantPart {
    readonly claim: Claim;
    readonly problem: () => Problem;
    /** The same for a state that an evaluation confirms, where a search alone settles nothing. */
    readonly confirmed: () => Problem;
    /** That nothing satisfies its condition. */
    readonly idle?: () => Problem;
}

/** The invariants of these documents, in the order in which they are written. */
export function invariantsOf(theory: Theory, isAsked: (at: Location) => boolean): Invariant[] {
    return writtenIn(theory, isAsked).map(({ at, name, isNamed, axioms }) => {
        const rest = without(theory, axioms), needs = new Set<string>();
        const claimOf = (axiom: Axiom): Claim => ({ name, isNamed, isQuery: false, at, axiom, example: { title: 'Broken', isBroken: true } });
        const parts = axioms.map((axiom): InvariantPart => {
            const idle = idleOf(axiom);
            for (const name of neededBy(theory, idle)) needs.add(name);
            return { claim: claimOf(axiom), problem: () => about(rest, axiom), confirmed: () => about(rest, axiom, true), ...idle && { idle: () => about(rest, idle) } };
        });
        return { claim: parts[0]?.claim ?? claimOf({ code: 'invariant-violated', name, at, variables: [], domain: TRUE, condition: TRUE }), parts, needs: [...needs] };
    });
}

/** A state to look for, by the claim that there is none. */
export interface Sought {
    readonly claim: Claim;
    /** Worked out when it is asked, since most examples are found with the first of several problems. */
    readonly problem: () => Problem;
    /** Whether an axiom says nothing if there is no such state. */
    readonly isNeeded: boolean;
}

/** The states that would show what an axiom says. */
export interface Examples {
    readonly statement: Statement;
    /** One in which it says something and everything is as it should be, the most telling first. */
    readonly satisfied: readonly Sought[];
    /** One that it alone excludes, for each of the things that an invariant says. */
    readonly broken?: readonly Sought[];
    /** The types, relations and attributes that it is about. */
    readonly needs: readonly string[];
}

/** An example of each statement. The theory has to have what they want among its queries. */
export function examplesOf(theory: Theory, statements: readonly Statement[]): Examples[] {
    const said = saidOf(theory), asked = new Map(theory.queries.flatMap((query, i) => query.derived && query.holds ? [[query.text, queryClaim(query.text, i, not(query.holds))]] : []));
    return statements.map(statement => {
        const { at, name, kind, isNamed, title, wanted, gives } = statement, axioms = said.get(placeOf(at)) ?? [], rest = without(theory, axioms);
        return {
            statement, needs: gives ? [gives.type] : [...new Set(axioms.flatMap(axiom => neededBy(theory, idleOf(axiom))))],
            satisfied: wanted.flatMap(({ formula, isNeeded }) => {
                const claim = asked.get(formula), example = { title: kind === 'invariant' ? `${title}Holds` : `${title}Example`, gives };
                return claim ? [{ claim: { ...claim, example }, problem: () => about(theory, claim.axiom, true), isNeeded }] : [];
            }),
            ...kind === 'invariant' && { broken: axioms.map(axiom => ({
                claim: { name, isNamed, isQuery: false, at, axiom, example: { title: `${title}Fails`, isBroken: true } }, problem: () => about(rest, axiom, true), isNeeded: true
            })) }
        };
    });
}

/** A state in which a formula is true, for each that was asked about. */
export function situationsOf(theory: Theory): Sought[] {
    return theory.queries.flatMap(({ text, holds, derived }, i, { length }) => holds && !derived ? [queryClaim(text, i, not(holds))].map(claim => ({
        claim: { ...claim, example: { title: length > 1 && i ? `Example_${i + 1}` : 'Example' } }, problem: () => about(theory, claim.axiom, true), isNeeded: true
    })) : []);
}
