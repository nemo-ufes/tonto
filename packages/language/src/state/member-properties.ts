import type { Expression, Location, Name } from './syntax.js';

/** What a body says that is `unique a, b` or `acyclic e`, or nothing for any other formula. */
export type MemberProperty = Expression & { op: 'unique' | 'acyclic'; name: string; attributes: Name[] };
export const isMemberProperty = (expr: Expression): expr is MemberProperty => expr.op === 'unique' || expr.op === 'acyclic';

/** Nobody can write this name, so it hides nothing. */
const another = ' other';

const atom = (at: Location, name: string): Expression => ({ at, op: 'atom', name, args: [] });
const step = (from: string, { text, ...at }: Name, closure?: '+'): Expression => ({ at, op: '.', name: text, closure, args: [atom(at, from)] });

/**
 * The formula about `self` that `unique a, b` abbreviates: no other instance
 * has a value for each member that this one has too. So it says of an
 * attribute what a maximum of one at the opposite end says of an association,
 * and an instance without a value for one of the members clashes with none.
 */
function uniqueness(at: Location, owner: string, members: readonly Name[], other = another): Expression {
    const isOther: Expression = { at, op: '!=', args: [atom(at, other), atom(at, 'self')] };
    const body = members.map((member): Expression => ({ at: member, op: 'some', args: [{ at: member, op: '&', args: [step('self', member), step(other, member)] }] }))
        .reduce((all, one): Expression => ({ at, op: 'and', args: [all, one] }), isOther);
    return { at, op: 'quantifier', name: 'no', domains: [{ at, names: [{ ...at, text: other }], type: owner }], args: [body] };
}

/** `acyclic e` abbreviates `self not in e+`. */
const acyclicity = (at: Location, [member]: readonly Name[]): Expression => ({ at, op: 'not', args: [{ at, op: 'in', args: [atom(at, 'self'), step('self', member, '+')] }] });

/**
 * The property of some members of a type, together with the formula that it
 * abbreviates as its argument. What asks what is true reads that formula. A
 * message, an example or another language can do better with the property.
 */
export const memberProperty = (at: Location, op: MemberProperty['op'], owner: string, members: Name[]): MemberProperty =>
    ({ at, op, name: owner, attributes: members, args: [op === 'unique' ? uniqueness(at, owner, members) : acyclicity(at, members)] });

/** The formula that a property abbreviates, with a name for the other instance that its reader can write. */
export const spelledOut = ({ at, op, name, attributes }: MemberProperty, other: string): Expression =>
    op === 'unique' ? uniqueness(at, name, attributes, other) : acyclicity(at, attributes);
