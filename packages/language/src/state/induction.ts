import { and, conjuncts, implies, isVariable, keyOf, or, read, substitute, type Formula, type Variable } from './logic.js';
import { link } from './resolve.js';
import type { Slot } from './schema.js';
import type { Axiom } from './theory.js';

type Said = Pick<Axiom, 'variables' | 'domain' | 'condition'>;
/** What an axiom says of any two things that a path, or one step of it, connects. */
interface Pair { readonly from: Variable; readonly to: Variable; readonly says: Formula }

/** The variables of an axiom, what it supposes of them, and what it concludes. */
function opened({ variables, domain, condition }: Said): { variables: Variable[]; given: Formula[]; then: Formula } {
    const bound = [...variables], given = [...conjuncts(domain)];
    let then = condition;
    while (then.op === 'all' || then.op === 'implies') {
        if (then.op === 'all') bound.push(then.variable);
        given.push(...conjuncts(then.args[0]));
        then = then.args[1];
    }
    return { variables: bound, given, then };
}

/** A formula for every value of some variables. What it supposes goes with the innermost, where all of them are known. */
const every = (variables: readonly Variable[], given: Formula, then: Formula): Formula => variables.length
    ? variables.reduceRight((body, variable, i) => ({ op: 'all', variable, args: [i === variables.length - 1 ? given : and(), body] }), then) : implies(given, then);

function pairsOf(axiom: Said, slots: readonly Slot[]): Pair[] {
    const { variables, given, then } = opened(axiom);
    return given.flatMap(premise => {
        if (premise.op !== 'reach' && premise.op !== 'link' || premise.left.op !== 'variable' || premise.right.op !== 'variable' || isVariable(premise.left, premise.right.variable)) return [];
        // A link is written in one direction, whichever the axiom goes.
        const isAlong = premise.op === 'link' ? slots.includes(premise.slot) : premise.slots.length === slots.length && premise.slots.every(s => slots.includes(s));
        if (!isAlong && !(premise.op === 'link' && slots.includes(premise.slot.inverse!))) return [];
        const ends = [premise.left.variable, premise.right.variable], [from, to] = isAlong ? ends : ends.reverse();
        return [{ from, to, says: every(variables.filter(v => !ends.includes(v)), and(...given.filter(g => g !== premise)), then) }];
    });
}

/**
 * What holds of each step of a path, and of a longer path if it holds of a
 * shorter one, holds of every path. No prover comes to this by itself: it is
 * true of every property, and an axiom can only say it of one. Those worth it
 * are what a claim says of a path, and what the axioms say of a single step,
 * as in "a parent is older".
 */
export function inductionsOf(axioms: readonly Said[], slots: readonly Slot[]): Formula[] {
    const found = axioms.flatMap(axiom => pairsOf(axiom, slots)).flatMap(({ from, to, says }) => {
        const between = { ...from, id: -2 }, z = read(between), before = substitute(says, to, z), after = substitute(says, from, z);
        const step = (a: Variable, b: Variable) => or(...slots.map(slot => link(slot, read(a), read(b)))), path = (a: Variable, b: Variable): Formula => ({ op: 'reach', slots, left: read(a), right: read(b) });
        return [and(step(from, between), path(between, to), after), and(path(from, between), before, step(between, to))].map(longer =>
            implies(and(every([from, to], step(from, to), says), every([from, between, to], longer, says)), every([from, to], path(from, to), says)));
    });
    return [...new Map(found.map(f => [keyOf(f), f])).values()];
}
