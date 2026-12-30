import { conjuncts, isVariable, type Formula, type Variable } from './logic.js';
import type { Slot } from './schema.js';

export interface Goal { type: string; slot?: Slot; target?: string }
export interface Minimum { type: string; path: readonly [Slot, Slot?]; count: number }
export interface SizeRange { slot: Slot; lower: number; upper: number }

export const instance = (f: Formula, x: Variable): string | undefined => f.op === 'instance' && isVariable(f.of, x) ? f.type : undefined;
export const empty = (f: Formula): boolean => f.op === 'and' && !f.args.length;

/** The end as read from x, regardless of how the association was declared. */
export function end(f: Formula, x: Variable, y: Variable): Slot | undefined {
    if (f.op !== 'link') return;
    if (isVariable(f.left, x) && isVariable(f.right, y)) return f.slot;
    if (isVariable(f.right, x) && isVariable(f.left, y)) return f.slot.inverse;
}

export function path(f: Formula, x: Variable, y: Variable): readonly [Slot, Slot?] | undefined {
    const steps = route(f, x, y);
    if (steps?.length === 1) return [steps[0]];
    if (steps?.length === 2 && steps[0].kind === 'entity') return [steps[0], steps[1]];
}

export function goal(f: Formula | undefined): Goal | undefined {
    if (f?.op !== 'some') return;
    const direct = instance(f.body, f.variable);
    if (direct) return { type: direct };
    const [guard, rest, extra] = conjuncts(f.body);
    const type = guard && instance(guard, f.variable);
    if (!type || extra || rest?.op !== 'some') return;
    const parts = conjuncts(rest.body), target = instance(parts[0], rest.variable);
    const slot = parts.length === (target ? 2 : 1) && end(parts[target ? 1 : 0], f.variable, rest.variable);
    if (slot) return { type, slot, target };
}

/** A comparison of the size of a set with an integer, read with the set on the left. */
function sizeComparison(f: Formula): { variable: Variable; body: Formula; operator: string; limit: number } | undefined {
    if (f.op !== 'compare') return;
    const isReversed = f.right.op === 'count', [size, limit] = isReversed ? [f.right, f.left] : [f.left, f.right];
    const operator = isReversed ? f.operator.replace(/[<>]/, c => c === '<' ? '>' : '<') : f.operator;
    if (size.op !== 'count' || limit.op !== 'value' || limit.kind !== 'number' || !/^\d+$/.test(limit.text)) return;
    return { variable: size.variable, body: size.body, operator, limit: Number(limit.text) };
}

/** A positive integer lower bound on the size of a set, in either comparison order. */
export function countMinimum(f: Formula): { variable: Variable; body: Formula; count: number } | undefined {
    const size = sizeComparison(f);
    if (!size || !['>', '>=', '='].includes(size.operator)) return;
    const { variable, body, operator, limit } = size, count = limit + (operator === '>' ? 1 : 0);
    if (count > 0 && Number.isSafeInteger(count)) return { variable, body, count };
}

/** The sizes of one end of x for which a condition holds, if adding values eventually makes it false. */
export function sizeRange(x: Variable, f: Formula): SizeRange | undefined {
    let slot: Slot | undefined, lower = 0, upper = Infinity;
    for (const part of conjuncts(f)) {
        const some = part.op === 'some' ? part : part.op === 'not' && part.arg.op === 'some' ? part.arg : undefined;
        const size = some ? { variable: some.variable, body: some.body, operator: part === some ? '>' : '=', limit: 0 } : sizeComparison(part);
        const steps = size && path(size.body, x, size.variable);
        if (!size || size.operator === '!=' || steps?.length !== 1 || slot && slot !== steps[0]) return;
        const { operator, limit } = size;
        slot = steps[0];
        if (!operator.startsWith('<')) lower = Math.max(lower, operator === '>' ? limit + 1 : limit);
        if (!operator.startsWith('>')) upper = Math.min(upper, operator === '<' ? limit - 1 : limit);
    }
    if (slot && lower <= upper && Number.isSafeInteger(upper)) return { slot, lower, upper };
}

/** Unconditional lower bounds on sets reached in one or two steps. */
export function minimum(type: string, x: Variable, f: Formula): Minimum | undefined {
    const need = countMinimum(f);
    if (!need) return;
    const steps = path(need.body, x, need.variable);
    if (steps) return { type, path: steps, count: need.count };
}

/** Positive atoms of a conjunction can restrict an existential's candidate pool. */
export function* positive(f: Formula): Generator<Formula> {
    if (f.op === 'and') for (const part of f.args) yield* positive(part);
    else if (f.op === 'some') yield* positive(f.body);
    else yield f;
}

/** Where an already-bound subject can reach the quantified endpoint. */
export function route(f: Formula, from: Variable, to: Variable): Slot[] | undefined {
    const remaining = [...positive(f)], steps: Slot[] = [];
    let current = from;
    while (remaining.length) {
        const index = remaining.findIndex(atom => atom.op === 'link' && (isVariable(atom.left, current) || isVariable(atom.right, current)));
        if (index < 0) return;
        const [atom] = remaining.splice(index, 1);
        if (atom.op !== 'link') return;
        const forward = isVariable(atom.left, current), next = forward ? atom.right : atom.left, slot = forward ? atom.slot : atom.slot.inverse;
        if (!slot || next.op !== 'variable') return;
        steps.push(slot);
        current = next.variable;
    }
    return steps.length && current === to ? steps : undefined;
}
