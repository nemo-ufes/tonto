import type { Schema, Slot } from './schema.js';
import type { Location } from './syntax.js';

/**
 * A relation or an attribute of which nothing has to have a value. Whether one
 * is possible has to be asked. Where every instance of a type needs a value, it
 * is as possible as the type is.
 */
export interface Member {
    readonly slot: Slot;
    readonly kind: 'relation' | 'attribute';
    /** As axioms name it, with its type. */
    readonly name: string;
    /** That something has a value of it. */
    readonly formula: string;
    readonly at: Location;
    /** The types and the other members that are possible if this is. */
    readonly above: ReadonlySet<string>;
}

const known = new WeakMap<Schema, ReadonlyMap<Slot, Member>>();

/** Those of an ontology, by the direction in which the schema keeps each of them. What has no name is left out, since no axiom can speak of it. */
export function membersOf(schema: Schema): ReadonlyMap<Slot, Member> {
    const found = known.get(schema) ?? read(schema);
    known.set(schema, found);
    return found;
}

function read(schema: Schema): Map<Slot, Member> {
    const nameOf = (slot: Slot): Pick<Member, 'name' | 'formula'> | undefined => {
        const { owner, target, relation } = slot, end = [slot, slot.inverse].find(one => one?.name !== undefined && schema.classes.has(one.owner));
        if (end) return { name: `${end.owner}.${end.name}`, formula: `some x: ${end.owner} | some x.${end.name}` };
        return relation?.name === undefined ? undefined : { name: `${owner}.${relation.name}`, formula: `some x: ${owner}, y: ${target} | ${owner}.${relation.name}(x, y)` };
    };
    const isOpen = ({ bounds, inverse }: Slot) => [bounds, ...inverse ? [inverse.bounds] : []].every(({ lower, upper }) => !lower && upper > 0);
    const all = schema.slots.filter(slot => slot === slot.forward && schema.classes.has(slot.owner) && isOpen(slot)), names = new Map(all.flatMap(slot => { const name = nameOf(slot); return name ? [[slot, name] as const] : []; }));
    /** With those that it specializes, whichever way each of them is read. */
    const generals = new Map(all.map(slot => [slot, all.filter(other => [...other.specifics].some(one => one.forward === slot))]));
    return new Map([...names].map(([slot, { name, formula }]) => {
        const lineage = new Set([slot]);
        for (const one of lineage) for (const general of generals.get(one)!) lineage.add(general);
        const above = new Set([...lineage].flatMap(one => [...names.has(one) ? [names.get(one)!.name] : [], ...[one.owner, one.target].flatMap(type => [...schema.lineage.get(type) ?? []])]));
        const [declaration] = [slot, slot.inverse].flatMap(one => one?.name === undefined ? [] : one.declarations);
        return [slot, { slot, kind: slot.relation ? 'relation' : 'attribute', name, formula, above, at: schema.vocabulary.location(declaration ?? slot.relation!) }];
    }));
}
