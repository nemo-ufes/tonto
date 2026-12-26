import { conjuncts, freeIn, isVariable, walk, type Formula, type Term, type Variable } from './logic.js';
import type { Schema, Slot } from './schema.js';
import type { Rule, Theory } from './theory.js';

/** Whether a term has a value whenever its variables have one, as a count and a sum have. A quotient has none if the divisor is zero. */
function isTotal(term: Term): boolean {
    if (term.op !== 'arithmetic') return true;
    const [, divisor] = term.args;
    return term.args.every(isTotal) && (term.operator !== '/' || divisor.op === 'value' && !/^[-+0.]*(\/|$)/.test(divisor.text));
}

/**
 * Whether an attribute has as many values as its declaration allows, whatever
 * else is the case. That is so if the definition is one equation, and what the
 * equation reads is reached from the owner through ends that the declarations
 * give a value.
 */
function isSettled({ head, variables: [owner, value], condition }: Rule, schema: Schema): boolean {
    const all = schema.withRefinements(head as Slot).map(slot => slot.bounds), bound: Variable[] = [], parts: Formula[] = [];
    // Whatever declares the attribute again can ask for more.
    const bounds = { lower: Math.max(...all.map(b => b.lower)), upper: Math.min(...all.map(b => b.upper)) };
    const open = (f: Formula): void => {
        if (f.op !== 'some') return void parts.push(f);
        bound.push(f.variable);
        conjuncts(f.body).forEach(open);
    };
    conjuncts(condition).forEach(open);
    if (bounds.lower > 1 || bounds.upper < 1) return false;

    const reached = new Set([owner]);
    const isGiven = (slot: Slot, from: Term, to: Term): boolean => {
        if (from.op !== 'variable' || to.op !== 'variable' || !reached.has(from.variable) || !bound.includes(to.variable) || reached.has(to.variable)) return false;
        // Nothing counts the values that a value of a datatype has.
        if (!schema.classes.has(slot.owner) || slot.bounds.upper !== 1 || slot.bounds.lower < bounds.lower) return false;
        reached.add(to.variable);
        return true;
    };
    let rest = parts.filter(f => f.op === 'link');
    for (let before = Infinity; rest.length < before;) {
        before = rest.length;
        rest = rest.filter(({ slot, left, right }) => !isGiven(slot, left, right) && !(slot.inverse && isGiven(slot.inverse, right, left)));
    }
    const equations = parts.filter(f => f.op !== 'link'), [equation] = equations;
    if (rest.length || equations.length !== 1 || equation.op !== 'compare' || equation.operator !== '=') return false;
    const term = isVariable(equation.left, value) ? equation.right : isVariable(equation.right, value) ? equation.left : undefined;
    return !!term && isTotal(term) && [...freeIn(term)].every(v => reached.has(v));
}

const slotsIn = (formulas: readonly Formula[]): Slot[] => formulas.flatMap(f => [...walk(f)].flatMap(part => part.op === 'link' ? [part.slot] : []));

/**
 * The same axioms without the totals and other calculated values that nothing
 * else mentions. A situation without them always extends to one that has them,
 * so one that makes a conjecture false is a counterexample either way. That
 * matters to a search that cannot calculate.
 */
export function withoutTotals(theory: Theory): Theory {
    const { schema, conjectures, expectations, queries, typing } = theory;
    const isTotalOf = ({ kind, head }: Rule) => kind === 'definition' && typeof head !== 'string' && !head.relation && head.kind === 'number' && schema.classes.has(head.owner) && !head.data.size;
    const totals = new Map(theory.rules.filter(rule => isTotalOf(rule) && isSettled(rule, schema)).map(rule => [rule.head as Slot, rule]));
    /** The slots that each statement mentions. That of the multiplicity of a total goes with it. */
    let said = [
        ...theory.rules.map(rule => ({ of: rule as object, slots: new Set(slotsIn([rule.domain, rule.condition, ...rule.written ? [rule.written] : []])) })),
        ...[...typing, ...theory.checks, ...conjectures, ...expectations].map(axiom => ({ of: axiom as object, slots: new Set(slotsIn([axiom.domain, axiom.condition])) })),
        ...queries.map(query => ({ of: query as object, slots: new Set(slotsIn([query.condition, ...query.holds ? [query.holds] : []])) }))
    ];
    const isOwn = (of: object, slots: ReadonlySet<Slot>, slot: Slot) => 'code' in of && of.code === 'multiplicity-violated' && slots.size === 1 && slots.has(slot);
    const gone = new Set<object>();
    for (let isDone = !totals.size; !isDone;) {
        // One total can be calculated from another, which then has to wait for the next pass.
        const mentioned = new Set(said.flatMap(({ of, slots }) => [...slots].filter(slot => !isOwn(of, slots, slot)))), unused = [...totals].filter(([slot]) => !mentioned.has(slot));
        for (const [slot, rule] of unused) {
            totals.delete(slot);
            gone.add(rule);
            for (const { of, slots } of said) if (isOwn(of, slots, slot)) gone.add(of);
        }
        said = said.filter(({ of }) => !gone.has(of));
        isDone = !unused.length;
    }
    return { ...theory, rules: theory.rules.filter(rule => !gone.has(rule)), checks: theory.checks.filter(axiom => !gone.has(axiom)) };
}
