import { abbreviated, adding, assignments, boundsOf, call, collection, evaluate, formula, guarantees, operands, pathOf, spoken, type Facts, type Kind, type Report, type Scope, type Values } from './expressions.js';
import { enumerate } from './notices.js';
import type { Expression } from './syntax.js';

/** How many facts or values are told. More of them would hide what matters. */
const few = 4;

/** The formula was evaluated before, so whatever is to be said about its text has been said. */
const silent: Report = Object.assign(() => {}, { unobserved: true });

const listed = (items: readonly string[]) => items.length > few ? [...items.slice(0, few - 1), `${items.length - few + 1} more`] : items;

/** A value as an axiom would write it, without braces if there can be only one. */
const shown = ({ items, single }: Values) => single && items.size === 1 ? [...items][0] : `{${items.size > few ? enumerate(listed([...items])) : [...items].join(', ')}}`;

/**
 * The part of a state that makes a formula true or false, for whoever has to
 * change one or the other. It is what a reader would look up: the conjunct
 * that is false and not the others, the values for which a quantified formula
 * fails, and what the paths in it lead to.
 */
class Reasons {
    readonly facts: string[] = [];
    /** The variables whose values are told. */
    private readonly bound: Set<string>;

    constructor(bound: Iterable<string> = ['self']) { this.bound = new Set(bound); }

    private tell(fact: string): void {
        if (!this.facts.includes(fact)) this.facts.push(fact);
    }

    formula(expr: Expression, scope: Scope, present: Facts, holds: boolean): void {
        const { op, args, at } = expr;
        const expansion = op === 'atom' ? abbreviated(expr, scope) : call(expr, scope);
        if (expansion) return this.formula(expansion.body, expansion.scope, present, holds);
        if (op === 'not') return this.formula(args[0], scope, present, !holds);
        if (op === 'let' || op === 'let iff') {
            const [body, use] = args;
            return this.formula(use, scope.define({ at, name: expr.name!, parameters: expr.parameters, formula: op === 'let iff', body }), present, holds);
        }
        if (['and', 'or', 'implies', 'iff'].includes(op)) return this.joined(expr, scope, present, holds);
        if (op === 'quantifier') return this.quantified(expr, scope, present, holds);
        if (['some', 'no', 'one'].includes(op)) return this.value(args[0], scope, present, true);
        if (op === 'predicate') {
            const kinds = args.length === 2 ? scope.sides(expr.name!) : [];
            for (const [i, arg] of args.entries()) this.value(arg, scope, present, false, kinds[i]);
            return this.tell(`${written(expr, scope)} is ${holds}`);
        }
        if (op === 'unique' || op === 'acyclic') return this.formula(args[0], scope, present, holds);
        if (['=', '!=', '<', '<=', '>', '>=', 'in', 'subsets', 'disjoint'].includes(op)) return this.compared(expr, scope, present);
        this.value(expr, scope, present);
    }

    /** With the facts that each side can count on, as in the evaluation. */
    private joined({ op, args: [a, b] }: Expression, scope: Scope, present: Facts, holds: boolean): void {
        const [p, q] = [a, b].map(arg => guarantees(arg, scope));
        const left = adding(present, op === 'iff' ? [] : op === 'and' ? q.whenTrue : q.whenFalse);
        const right = new Set([...present, ...op === 'iff' ? [] : op === 'or' ? p.whenFalse : p.whenTrue]);
        const [first, second] = [truth(a, scope, left), truth(b, scope, right)];
        // One side is enough where it decides the whole.
        const decides = op === 'and' ? !holds : op === 'iff' ? false : holds, deciding = op === 'or';
        const isLeft = first === (op === 'implies' ? false : deciding);
        if (!decides || isLeft) this.formula(a, scope, left, first);
        if (!decides || !isLeft) this.formula(b, scope, right, second);
    }

    private quantified(expr: Expression, scope: Scope, present: Facts, holds: boolean): void {
        const { name, domains, args: [body] } = expr, isAll = name === 'all';
        const names = domains!.flatMap(d => d.names.map(n => n.text)), witnesses = cases(expr, scope, present, !isAll);
        const hasWitness = name === 'one' ? witnesses.length > 0 : holds === (name === 'some');
        if (!hasWitness) {
            // Nothing decides alone, so it is why each of a few does not, or else what there is to choose from.
            const others = cases(expr, scope, present, isAll), told = others.length < few && names.length === 1 ? others.map(({ scope, facts, values: [value] }) => {
                const reasons = new Reasons([...this.bound, ...names]);
                reasons.formula(body, scope, facts, isAll);
                return reasons.facts.length === 1 ? `${reasons.facts[0]} for ${names[0]} = ${value}` : undefined;
            }) : [];
            if (told.length && !told.includes(undefined)) return told.forEach(fact => this.tell(fact!));
            for (const { type, values: range, at } of domains!) {
                if (range && !isLocal(range, domains!)) this.value(range, scope, present, true);
                else if (type) this.set(`${type}.instances`, scope.extension(at, type));
            }
            return;
        }
        const [first, ...others] = witnesses;
        for (const name of names) this.bound.add(name);
        if (name === 'one' && others.length) {
            const choice = (values: string[]) => values.length > 1 ? `(${values.join(', ')})` : values[0];
            return this.tell(`${choice(names)} can be ${enumerate(listed(witnesses.map(w => choice(w.values))), 'or')}`);
        }
        for (const [i, name] of names.entries()) this.tell(`${name} = ${first.values[i]}`);
        this.formula(body, first.scope, first.facts, !isAll);
    }

    private compared({ op, args }: Expression, scope: Scope, present: Facts): void {
        // Either side can say what a literal on the other one means.
        const sides = operands(args, scope, present, silent).map((side, i) => collection(args[i].at, side)), [left, right] = sides;
        const shared = op === 'disjoint' ? [...left.items].filter(x => right.items.has(x)) : [];
        if (shared.length) return this.tell(`${args.map(arg => written(arg, scope)).join(' and ')} share ${enumerate(listed(shared))}`);
        if (['=', 'subsets'].includes(op) && sides.some(s => s.items.size > few)) {
            // Among many values, only those that differ are worth a look.
            for (const [i, [own, other]] of [[left, right], [right, left]].entries()) {
                const further = [...own.items].filter(x => !other.items.has(x));
                if (further.length && !(i && op === 'subsets')) this.tell(`only ${written(args[i], scope)} has ${enumerate(listed(further))}`);
            }
            return;
        }
        for (const [i, arg] of args.entries()) this.value(arg, scope, present, false, scope.expects(sides[i]));
    }

    /** What an expression stands for, unless it says so itself. */
    private value(expr: Expression, scope: Scope, present: Facts, isAsked = false, expected?: Kind): void {
        const { op, args } = expr;
        if (op === 'set') return args.forEach(arg => this.value(arg, scope, present, false, expected));
        if (op === '#') {
            // A few values say more than their number.
            const counted = collection(expr.at, evaluate(args[0], scope, present, silent));
            if (counted.items.size <= few) return this.value(args[0], scope, present, true);
        }
        const result = evaluate(expr, scope, present, silent, expected);
        if (typeof result === 'boolean') return this.tell(`${written(expr, scope)} is ${result}`);
        if (op === 'else') {
            const given = collection(expr.at, evaluate(args[0], scope, present, silent, expected));
            this.value(args[0], scope, present, false, expected);
            return given.items.size ? undefined : this.value(args[1], scope, present, false, expected);
        }
        const text = written(expr, scope);
        if (this.bound.has(text) || !isAsked && result.constant || result.named) return;
        this.set(text, result);
    }

    private set(text: string, value: Values): void {
        this.tell(value.items.size ? `${text} = ${shown(value)}` : `${text} ${boundsOf(value).upper === 1 ? 'has no value' : 'is empty'}`);
    }
}

const truth = (expr: Expression, scope: Scope, present: Facts) => formula(expr, evaluate(expr, scope, present, silent), scope, silent);

/** Whether an expression is about a variable that the same quantifier binds, whose values are not told. */
function isLocal({ op, name, args, domains: inner = [] }: Expression, domains: NonNullable<Expression['domains']>): boolean {
    return op === 'atom' ? domains.some(d => d.names.some(n => n.text === name)) : [...args, ...inner.flatMap(d => d.values ?? [])].some(part => isLocal(part, domains));
}

/** The values of the variables for which the body of a quantifier is true or false. */
function cases({ domains, args: [body] }: Expression, scope: Scope, present: Facts, holds: boolean) {
    const names = domains!.flatMap(d => d.names);
    return [...assignments(domains!, scope, present, silent)].filter(c => c.exists && truth(body, c.scope, c.facts) === holds)
        .map(({ scope, facts }) => ({ scope, facts, values: names.map(n => shown(scope.atom(n, n.text))) }));
}

/** An expression as its author could write it. An argument stands in the place of its parameter. */
function written(expr: Expression, scope: Scope): string {
    const { op, name, args, domains, attributes } = expr;
    const path = op === '#' ? undefined : spoken(pathOf(expr, scope));
    if (path) return path;
    const loose = ['+', '-', '&'], tight = ['*', '/'];
    const inner = (arg: Expression) => loose.includes(arg.op) && arg.args.length > 1 || tight.includes(arg.op) && !loose.includes(op) ? `(${written(arg, scope)})` : written(arg, scope);
    switch (op) {
        case 'atom': return name!;
        case '.': return `${inner(args[0])}.${name}${expr.closure ?? ''}`;
        case 'filter': return `${inner(args[0])}[${name}]`;
        case 'predicate': return `${name}(${args.map(arg => written(arg, scope)).join(', ')})`;
        case 'set': return `{${args.map(arg => written(arg, scope)).join(', ')}}`;
        case '#': return `#${inner(args[0])}`;
        case 'else': return `(${args.map(arg => written(arg, scope)).join(' else ')})`;
        case 'datum': return attributes ? `${name} { … }` : `${name} ${args[0].name}`;
        case 'comprehension': {
            const [{ names, type, values }] = domains!;
            return `{ ${names[0].text}: ${type ?? written(values!, scope)} | … }`;
        }
        case 'aggregate': return `(${name} ${domains!.map(d => `${d.names.map(n => n.text).join(', ')}: ${d.type ?? written(d.values!, scope)}`).join(', ')} | ${written(args[0], scope)})`;
        default: return args.length === 1 ? `${op}${inner(args[0])}` : args.length === 2 ? args.map(inner).join(` ${op} `) : '…';
    }
}

/** The same for a formula that is true, for whoever wants it to be false. */
export function whereTrue(expr: Expression, scope: Scope, present: Facts): string {
    const reasons = new Reasons();
    reasons.formula(expr, scope, present, true);
    const { facts } = reasons;
    return facts.length ? `, where ${enumerate(facts.length > few + 1 ? [...facts.slice(0, few), 'more'] : facts)}` : '';
}

/** What a formula is false for, if it is about all or none of some things: whatever its variables stand for then. */
export function exceptionsTo(expr: Expression, scope: Scope, present: Facts): string[] {
    const { op, name, domains } = expr;
    if (op !== 'quantifier' || name !== 'all' && name !== 'no') return [];
    return [...new Set(cases(expr, scope, present, name === 'no').flatMap(({ scope }) => domains!.flatMap(d => d.names.flatMap(n => [...scope.atom(n, n.text).items]))))];
}

/**
 * Why a formula is false, to follow what says that it is: `, where p = p1 and
 * p.total = 0.` For one about all of some things, the others that fail come
 * after, since whoever repairs the first of them will meet those next.
 */
export function because(expr: Expression, scope: Scope, present: Facts): string {
    const reasons = new Reasons();
    reasons.formula(expr, scope, present, false);
    const { facts } = reasons, clause = facts.length ? `, where ${enumerate(facts.length > few + 1 ? [...facts.slice(0, few), 'more'] : facts)}.` : '.';
    const isAbout = expr.op === 'quantifier' && expr.name === 'all', others = isAbout ? cases(expr, scope, present, false).slice(1) : [];
    if (!others.length) return clause;
    const names = expr.domains!.flatMap(d => d.names.map(n => n.text));
    return `${clause} It also fails for ${names.length > 1 ? `${others.length} other choice${others.length > 1 ? 's' : ''} of ${enumerate(names)}` : enumerate(listed(others.map(o => o.values[0])))}.`;
}
