import { and, FALSE, keyOf, TRUE, type Formula, type Variable } from './logic.js';
import { membersOf } from './members.js';
import type { Expression, Location } from './syntax.js';
import type { Axiom, Theory } from './theory.js';

export const placeOf = ({ source, line, column }: Location): string => JSON.stringify([source, line, column]);

/** What each invariant says, by its place. One statement can say several things. */
export function saidOf({ checks }: Theory): Map<string, Axiom[]> {
    const said = new Map<string, Axiom[]>();
    for (const axiom of checks) if (axiom.code === 'invariant-violated') said.set(placeOf(axiom.at), [...said.get(placeOf(axiom.at)) ?? [], axiom]);
    return said;
}

/** An invariant or a constraint as its author wrote it. */
export interface Written {
    readonly name: string;
    readonly isNamed: boolean;
    readonly at: Location;
    /** A constraint has none. */
    readonly body?: Expression;
    /** Each thing that it says. There is none if it is true whatever the state is. */
    readonly axioms: readonly Axiom[];
}

/** The invariants of these documents that could follow from something, in the order in which they are written. */
export function writtenIn(theory: Theory, isAsked: (at: Location) => boolean): Written[] {
    const { schema } = theory, said = saidOf(theory);
    return [
        // One that lists the instances of a type closes the list for the exports too, whatever it follows from.
        ...schema.invariants.filter(def => !schema.closes(def)).map(({ at, owner, name, unnamed, body }) => ({ at, body, isNamed: !unnamed, name: unnamed || !owner || name.startsWith(`${owner}.`) ? name : `${owner}.${name}` })),
        ...schema.constraints.map(({ source: { at, form, members } }) => ({ at, body: undefined, isNamed: false, name: `Constraint "${form} ${members.map(m => m.text).join(', ')}"` }))
    ].filter(({ at }) => isAsked(at)).sort(({ at: a }, { at: b }) => a.source.localeCompare(b.source, 'en', { numeric: true }) || a.line - b.line || a.column - b.column)
        .map(one => ({ ...one, axioms: said.get(placeOf(one.at)) ?? [] }));
}

/** That nothing satisfies the condition under which an axiom says something, or nothing if it has none. */
export function idleOf({ variables, domain, condition, ...axiom }: Axiom): Axiom | undefined {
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

/** What a condition needs an instance or a value of, given that nothing satisfies it. The types come first. */
export function neededBy({ schema }: Theory, idle: Axiom | undefined): string[] {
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
