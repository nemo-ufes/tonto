import { amountsFor } from './amounts.js';
import { statementOf, type Cause } from './causes.js';
import { completing } from './completeness.js';
import { and, FALSE, keyOf, not, read, TRUE, type Formula, type Variable } from './logic.js';
import type { Statement } from './examples.js';
import { membersOf } from './members.js';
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
    readonly origins: ReadonlyMap<string, Cause>;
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
    /** Of the claim that these are not possible at the same time. */
    readonly possible?: readonly Pick<Possibility, 'name' | 'formula'>[];
    /** Of the claim that there is no example of something. The state that refutes it is one. */
    readonly example?: Example;
}

/** A state to look for, in which a formula is true, or in which an invariant is false and everything else is as it should be. */
export interface Example {
    readonly title: string;
    readonly isBroken?: boolean;
    /** What the state should say that a definition gives. */
    readonly gives?: Statement['gives'];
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
}

/** With `isClaim`, a counterexample is wanted that is a state of the ontology. Whether something is possible at all is up to the ontologies that import it too. */
function problemOf(theory: Theory, isClaim = false): Problem {
    return lazily(tptpOf(theory, ''), () => searchesOf(theory, isClaim));
}

/** Most of the time goes into writing the searches, and a proof that is known needs none. */
const lazily = ({ text, names, origins }: Omit<Problem, 'searches'>, write: () => readonly Search[]): Problem => {
    let searches: readonly Search[] | undefined;
    return { text, names, origins, get searches() { return searches ??= write(); } };
};

function searchesOf(theory: Theory, isClaim: boolean): readonly Search[] {
    const reduced = withoutTotals(theory), open = finiteOf(reduced, ''), searches: Search[] = [];
    const add = ({ text, names, origins }: TptpProblem, isExact: boolean, doubt: Search['doubt'], share: number) => searches.push({ text, names, origins, isExact, doubt, share });
    const whole = isClaim || !open ? { ...reduced, checks: [...reduced.checks, ...completing(reduced)] } : reduced;
    // If the axioms calculate, a search knows a few numbers only.
    if (!open) for (const [i, numbers] of amountsFor(reduced).entries()) add(finiteOf(whole, '', numbers)!, false, 'calculation', i ? 1 : 1 / 4);
    else {
        if (isClaim) add(finiteOf(whole, '')!, true, 'unconfirmed', 3 / 4);
        add(open, !isClaim, 'kinds', 1);
    }
    return searches;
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
    const { text, names, origins } = problem;
    return lazily(rest({ text, names, origins }), () => problem.searches.map(rest));
}

/** The same with only these of them. */
export function keeping(problem: Problem, causes: readonly Cause[]): Problem {
    const kept = new Set(causes.map(statementOf));
    return leavingOut(problem, cause => !kept.has(statementOf(cause)));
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
        ...queries.flatMap(({ text, holds, derived }, i) => holds && !derived ? [queryClaim(text, i, holds)] : [])
    ];
}

function queryClaim(name: string, index: number, condition: Formula): Claim {
    const at = { source: `query ${index + 1}`, line: 1, column: 1 };
    return { name, isNamed: false, isQuery: true, at, axiom: { code: 'conjecture-refuted', name, at, variables: [], domain: TRUE, condition } };
}

/** What a condition needs an instance or a value of, given that nothing satisfies it. The types come first. */
function neededBy({ schema }: Theory, idle: Axiom | undefined): string[] {
    const members = membersOf(schema), types: string[] = [], others: string[] = [];
    const read = (f: Formula): void => {
        if (f.op === 'and') f.args.forEach(read);
        else if (f.op === 'some') read(f.body);
        else if (f.op === 'instance' && f.of.op === 'variable') types.push(f.type);
        else if (f.op === 'link' && members.has(f.slot.forward)) others.push(members.get(f.slot.forward)!.name);
    };
    if (idle) read(idle.domain);
    return [...new Set([...types, ...others])];
}

export function questionOf(theory: Theory, claim: Claim): Question {
    const idle = idleOf(claim.axiom);
    let problem: Problem | undefined, condition: Problem | undefined;
    return { ...claim, needs: neededBy(theory, idle), get problem() { return problem ??= about(theory, claim.axiom, true); }, get idle() { return condition ??= idle && about(theory, idle); } };
}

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
        together: names => lazily({ ...consistency, text: more(consistency.text, consistency.names, names) }, () => consistency.searches.map(search => ({ ...search, text: more(search.text, search.names, names) })))
    };
}

const placeOf = ({ source, line, column }: Location) => JSON.stringify([source, line, column]);

/** What each invariant says, by its place. One statement can say several things. */
function saidOf({ checks }: Theory): Map<string, Axiom[]> {
    const said = new Map<string, Axiom[]>();
    for (const axiom of checks) if (axiom.code === 'invariant-violated') said.set(placeOf(axiom.at), [...said.get(placeOf(axiom.at)) ?? [], axiom]);
    return said;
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
    const { schema } = theory, said = saidOf(theory);
    const written = [
        // One that lists the instances of a type closes the list for the exports too, whatever it follows from.
        ...schema.invariants.filter(def => !schema.closes(def)).map(({ at, owner, name, unnamed }) => ({ at, isNamed: !unnamed, name: unnamed || !owner || name.startsWith(`${owner}.`) ? name : `${owner}.${name}` })),
        ...schema.constraints.map(({ source: { at, form, members } }) => ({ at, isNamed: false, name: `Constraint "${form} ${members.map(m => m.text).join(', ')}"` }))
    ];
    return written.filter(({ at }) => isAsked(at)).sort(({ at: a }, { at: b }) => a.source.localeCompare(b.source, 'en', { numeric: true }) || a.line - b.line || a.column - b.column).map(({ at, name, isNamed }) => {
        const axioms = said.get(placeOf(at)) ?? [], rest = without(theory, axioms), needs = new Set<string>();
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
