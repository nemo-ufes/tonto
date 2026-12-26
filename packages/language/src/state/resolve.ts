import { abbreviated, adding, call, collection, evaluate, guarantees, isFree, isHelper, names, prefixes, values, type Facts, type Kind, type Report, type Result, type Scope, type Values } from './expressions.js';
import { all, and, compare, entity, FALSE, iff, implies, not, number, or, read, some, sum, TRUE, truth, type Comparison, type Formula, type Term, type Variable } from './logic.js';
import type { Schema, Slot } from './schema.js';
import type { Domain, Expression, Location } from './syntax.js';

/** Where an expression is read: what its names mean, and what tests and types guarantee there. */
export interface Place { scope: Scope; facts: Facts }

/** What resolving takes from the evaluator that has checked the same axioms. */
export interface Checked {
    /** The defined types that a step to types or instances can lead to, as far as the types of the receiver tell. */
    selectable(subject: Values, step: string): string[];
}

/** What resolving asks about an expression was reported by the check. */
const silent: Report = () => {};
const orders = ['<', '<=', '>', '>='];

/** A link read from the source of its association, whichever end the path goes through, or a value of an attribute, whichever type declares it. */
export function link({ root: slot }: Slot, left: Term, right: Term): Formula {
    return slot === slot.forward ? { op: 'link', slot, left, right } : { op: 'link', slot: slot.forward, left: right, right: left };
}

export function reach(slot: Slot, left: Term, right: Term): Formula {
    return slot === slot.forward ? { op: 'reach', slots: [slot], left, right } : { op: 'reach', slots: [slot.forward], left: right, right: left };
}

/**
 * Resolves checked axioms into first-order logic. Names mean here what they
 * mean to the evaluator, since both ask the same scopes, and an auxiliary is
 * read in the scope where it was written. Under a definition or an invariant
 * that passed the check no operand of a comparison is absent, so two single
 * values are equal where one value is on both sides. Only a state that
 * violates a multiplicity can tell this from the equality of two empty sets.
 */
export class Resolver {
    /** The variables and arguments in scope, by the paths that the evaluator gives them. */
    private readonly bound = new Map<string, Term>();
    private created = 0;

    constructor(private readonly schema: Schema, private readonly checked: Checked) {}

    fresh(name: string, kind: Kind): Variable {
        return { id: this.created++, name, kind };
    }

    /** Let a path of the evaluator stand for a term, such as `self` for the instance of a context. */
    bind(path: string, term: Term): void {
        this.bound.set(path, term);
    }

    private type(expr: Expression, { scope, facts }: Place, expected?: Kind): Result {
        return evaluate(expr, scope, facts, silent, expected);
    }

    private set(expr: Expression, place: Place, expected?: Kind): Values {
        const result = this.type(expr, place, expected);
        // A formula can give the value of a Boolean attribute.
        return typeof result === 'boolean' ? values('boolean', [], [], true) : result;
    }

    /** The body of a `let` or the value of an argument that a name abbreviates, with the scope in which it is read. */
    private expansion(expr: Expression, { scope, facts }: Place): [Expression, Place] | undefined {
        if (expr.op === 'let' || expr.op === 'let iff') {
            const [body, use] = expr.args;
            return [use, { scope: scope.define({ at: expr.at, name: expr.name!, parameters: expr.parameters, formula: expr.op === 'let iff', body }), facts }];
        }
        const local = expr.op === 'atom' ? abbreviated(expr, scope) : call(expr, scope);
        return local && [local.body, { scope: local.scope, facts }];
    }

    formula(expr: Expression, place: Place): Formula {
        const { at, op, args } = expr, { scope, facts } = place;
        const expansion = this.expansion(expr, place);
        if (expansion) return this.formula(...expansion);
        if (['and', 'or', 'implies', 'iff'].includes(op)) {
            // The guarantees that the evaluator passes from one operand to the other refine the types of variables here too.
            const [p, q] = args.map(arg => guarantees(arg, scope));
            const left = op === 'iff' ? [] : op === 'or' ? p.whenFalse : p.whenTrue;
            const right = op === 'iff' ? [] : op === 'and' ? q.whenTrue : q.whenFalse;
            const a = this.formula(args[0], { scope, facts: adding(facts, right) }), b = this.formula(args[1], { scope, facts: new Set([...facts, ...left]) });
            return op === 'and' ? and(a, b) : op === 'or' ? or(a, b) : op === 'implies' ? implies(a, b) : iff(a, b);
        }
        if (op === 'not') return not(this.formula(args[0], place));
        if (op === 'quantifier') return this.quantified(expr, place);
        if (op === 'unique' || op === 'acyclic') return this.formula(args[0], place);
        if (op === 'predicate') return this.applied(expr, place);
        if (op === 'some' || op === 'no' || op === 'one') {
            const value = this.set(args[0], place), exists = this.exists(args[0], place);
            if (op === 'one' && !value.single) return compare('=', this.count(args[0], place), number(1));
            return op === 'no' ? not(exists) : exists;
        }
        if (op === 'in') {
            const [first, second] = this.kinds(args, place);
            return this.with(args[0], place, x => this.member(x, args[1], place, second), first);
        }
        if (op === 'subsets') return this.included(args[0], args[1], place);
        if (op === 'disjoint') return not(this.exists({ at, op: '&', args }, place));
        if (op === '=') return this.equal(args[0], args[1], place);
        if (op === '!=') return not(this.equal(args[0], args[1], place));
        if (orders.includes(op)) return this.with(args[0], place, x => this.with(args[1], place, y => compare(op as Comparison, x, y)));
        return this.member(truth(true), expr, place);
    }

    /** Whether an expression has a value. */
    private exists(expr: Expression, place: Place): Formula {
        const [own, there] = this.reduced(expr, place);
        // Of finitely many values one is the least, so there is one if there is anything to take it of.
        if (own.op === 'aggregate' && own.name !== 'sum') return this.quantify(own.domains!, there, inner => this.exists(own.args[0], inner), (v, domain, inner) => some(v, and(domain, inner)));
        if (this.term(own, there)) return TRUE;
        const value = this.variable(expr, place);
        return value ? some(value, this.member(read(value), expr, place)) : FALSE;
    }

    /** An expression without the names that abbreviate it and without braces around a single value. */
    private reduced(expr: Expression, place: Place): [Expression, Place] {
        const expansion = this.expansion(expr, place);
        return expansion ? this.reduced(...expansion) : expr.op === 'set' && expr.args.length === 1 ? this.reduced(expr.args[0], place) : [expr, place];
    }

    /** One amount for each combination of values, though two of these amounts may be equal. */
    private sum({ domains, args: [body] }: Expression, place: Place): Term {
        let variables: readonly Variable[] = [], amount: Variable | undefined;
        const all = this.quantify(domains!, place, (inner, found) => {
            variables = found;
            amount = this.variable(body, inner);
            return amount ? this.member(read(amount), body, inner) : FALSE;
        }, (_, domain, inner) => and(domain, inner));
        return amount ? sum(variables, amount, all) : number(0);
    }

    /** That a value is one of those that the variables lead to, and that none of them is smaller, or greater. */
    private extreme(x: Term, { name, domains, args: [body] }: Expression, place: Place): Formula {
        const operator = name === 'min' ? '<=' : '>=';
        const isOne = this.quantify(domains!, place, inner => this.member(x, body, inner), (v, domain, inner) => some(v, and(domain, inner)));
        return and(isOne, this.quantify(domains!, place, inner => {
            const other = this.term(body, inner), value = other ? undefined : this.variable(body, inner);
            return other ? compare(operator, x, other) : value ? all(value, this.member(read(value), body, inner), compare(operator, x, read(value))) : TRUE;
        }, all));
    }

    private count(expr: Expression, place: Place): Term {
        const value = this.variable(expr, place);
        return value ? { op: 'count', variable: value, body: this.member(read(value), expr, place) } : number(0);
    }

    /** A variable for the values of an expression, named after the step that leads to them. None for `{}`. */
    private variable(expr: Expression, place: Place, expected?: Kind): Variable | undefined {
        const { kind } = this.set(expr, place, expected);
        let step = expr;
        while (['filter', 'set', '+', '&', '-', 'else', 'aggregate'].includes(step.op) && step.args.length) step = step.args[0];
        const isWord = /^[\p{L}_][\p{L}\p{N}_]*$/u;
        const named = step.op === 'comprehension' ? step.domains![0].names[0].text : step.op === '.' || step.op === 'atom' ? step.name! : '';
        return kind === 'empty' ? undefined : this.fresh(isWord.test(named) ? named : 'value', kind);
    }

    /**
     * What a formula says of the one value of an expression. A name, a number
     * and a count are terms themselves. For anything else there is some value.
     */
    private with(expr: Expression, place: Place, use: (term: Term) => Formula, expected?: Kind): Formula {
        const term = this.term(expr, place, expected);
        if (term) return use(term);
        const value = this.variable(expr, place, expected);
        return value ? some(value, and(this.member(read(value), expr, place, expected), use(read(value)))) : FALSE;
    }

    private term(expr: Expression, place: Place, expected?: Kind): Term | undefined {
        const expansion = this.expansion(expr, place);
        if (expansion) return this.term(...expansion, expected);
        const { op, args } = expr;
        if (op === 'set') return args.length === 1 ? this.term(args[0], place, expected) : undefined;
        if (op === '#') return this.count(args[0], place);
        if (op === 'aggregate' && expr.name === 'sum') return this.sum(expr, place);
        const value = this.type(expr, place, expected);
        if (typeof value === 'boolean') return undefined;
        const [item] = value.items;
        if (value.constant && item !== undefined) return value.kind === 'entity' ? entity(item) : { op: 'value', kind: value.kind, text: item };
        if (op === 'atom') return value.named ? entity(item) : value.path ? this.bound.get(value.path) : undefined;
        if (value.kind !== 'number' || !['+', '-', '*'].includes(op)) return undefined;
        const [left, right] = args.length === 1 ? [number(0), this.term(args[0], place)] : args.map(arg => this.term(arg, place));
        return left && right && { op: 'arithmetic', operator: op, args: [left, right] };
    }

    /** What each side of a comparison expects of a bare literal, which the other side tells. */
    private kinds([a, b]: Expression[], place: Place): [Kind | undefined, Kind | undefined] {
        const free = (expr: Expression) => names(expr).some(e => isFree(e, place.scope));
        const last = free(a) && !free(b), expected = place.scope.expects(this.set(last ? b : a, place));
        return last ? [expected, undefined] : [undefined, expected];
    }

    private equal(a: Expression, b: Expression, place: Place): Formula {
        const [first, second] = this.kinds([a, b], place);
        const left = this.set(a, place, first), right = this.set(b, place, second);
        const [x, y] = [this.term(a, place, first), this.term(b, place, second)];
        if (x && y) return compare('=', x, y);
        if (left.kind !== 'empty' && right.kind !== 'empty' && left.single && right.single) {
            if (x) return this.member(x, b, place, second);
            if (y) return this.member(y, a, place, first);
            const value = this.variable(a, place, first)!;
            const shared = some(value, and(this.member(read(value), a, place, first), this.member(read(value), b, place, second)));
            // Two sets without a value are equal too. An axiom settles first that there is one, and a query need not.
            return left.lack && right.lack ? or(shared, and(not(this.exists(a, place)), not(this.exists(b, place)))) : shared;
        }
        return and(this.included(a, b, place, first, second), this.included(b, a, place, second, first));
    }

    private included(a: Expression, b: Expression, place: Place, first?: Kind, second?: Kind): Formula {
        const listed = a.op === 'set' ? a.args.map(e => this.term(e, place, first)) : [this.term(a, place, first)];
        if (listed.every(t => t)) return and(...listed.map(t => this.member(t!, b, place, second)));
        const value = this.variable(a, place, first);
        return value ? all(value, this.member(read(value), a, place, first), this.member(read(value), b, place, second)) : TRUE;
    }

    /** The condition for a value to be among those of an expression. */
    member(x: Term, expr: Expression, place: Place, expected?: Kind): Formula {
        const expansion = this.expansion(expr, place);
        if (expansion) return this.member(x, ...expansion, expected);
        const { at, op, name, args } = expr;
        const term = this.term(expr, place, expected);
        if (term) return compare('=', x, term);
        const value = this.type(expr, place, expected);
        if (typeof value === 'boolean') {
            const holds = this.formula(expr, place);
            return or(and(compare('=', x, truth(true)), holds), and(compare('=', x, truth(false)), not(holds)));
        }
        if (op === 'set') return or(...args.map(e => this.member(x, e, place, expected)));
        if (op === 'comprehension') {
            const [domain] = expr.domains!;
            return and(this.within(x, domain, place), this.formula(args[0], this.open(domain, 0, x, this.range(domain, place), place)));
        }
        if (op === 'filter') return and(this.member(x, args[0], place, expected), this.selected(expr, x, place));
        if (op === 'aggregate') return this.extreme(x, expr, place);
        // A bare name that is no variable is a member of `self`.
        if (op === 'atom') return this.member(x, { at, op: '.', name, args: [{ at, op: 'atom', name: 'self', args: [] }] }, place);
        if (op === '.') return this.with(args[0], place, y => this.step(y, collection(at, this.type(args[0], place)), expr, x));
        if (op === 'datum') return this.composed(x, expr, place);
        if (value.kind === 'number' && ['+', '-', '*', '/'].includes(op)) return this.calculated(x, expr, place);
        const [a, b] = args.map(e => () => this.member(x, e, place, expected));
        if (op === '+') return or(a(), b());
        if (op === '&') return and(a(), b());
        if (op === '-') return and(a(), not(b()));
        if (op === 'else') return or(a(), and(not(this.exists(args[0], place)), b()));
        throw new Error(`The expression at ${at.source}:${at.line}:${at.column} has no translation for "${op}".`);
    }

    private calculated(x: Term, { op, args }: Expression, place: Place): Formula {
        const [first, second] = args.length === 1 ? [undefined, args[0]] : args;
        const apply = (a: Term, b: Term) => and(op === '/' ? compare('!=', b, number(0)) : TRUE, compare('=', x, { op: 'arithmetic', operator: op, args: [a, b] }));
        return first ? this.with(first, place, a => this.with(second, place, b => apply(a, b))) : this.with(second, place, b => apply(number(0), b));
    }

    /** One step of a path from a value to another. */
    private step(from: Term, subject: Values, { at, name, closure }: Expression, to: Term): Formula {
        const itself = closure === '*' ? compare('=', to, from) : FALSE;
        if (name === 'types') return or(itself, this.classified(from, to, this.checked.selectable(subject, name), !!closure));
        if (name === 'instances') return or(itself, this.classified(to, from, this.checked.selectable(subject, name), !!closure));
        // Specialization is already transitive.
        if (name === 'supertypes') return or(itself, { op: 'specializes', specific: from, general: to });
        if (name === 'subtypes') return or(itself, { op: 'specializes', specific: to, general: from });
        const { types, former } = this.schema.withOwners(subject).alternatives[0], slot = this.schema.member(at, types, name!, former);
        return closure ? or(itself, reach(slot, from, to)) : link(slot, from, to);
    }

    private classified(of: Term, type: Term, candidates: string[], repeated: boolean): Formula {
        if (type.op === 'entity' && !repeated) return this.schema.classes.has(type.name) ? { op: 'instance', of, type: type.name } : FALSE;
        return { op: 'classified', of, type, candidates, ...repeated ? { repeated } : {} };
    }

    /** The value of a datatype is the one with these attributes and no others. */
    private composed(x: Term, { name, attributes = [], args }: Expression, place: Place): Formula {
        const { fields } = place.scope.datatype({ ...attributes[0], text: name! }, attributes), { schema } = this;
        // A value with one more attribute, or of a more specific datatype, is another value.
        const others = schema.attributesOf(schema.lineageOf(name!)).filter(s => !fields.some(f => f.root === s.root));
        const absent = others.map(field => { const value = this.fresh(field.name!, field.kind); return not(some(value, link(field, x, read(value)))); });
        const below = schema.datatypesBelow(name!).filter(type => type !== name).map(type => not({ op: 'instance', of: x, type }));
        return and({ op: 'instance', of: x, type: name!, composed: true }, ...absent, ...below, ...fields.map((field, i) => {
            const value = this.fresh(field.name!, field.kind), given = this.member(read(value), args[i], place, schema.expects(field.target)), has = link(field, x, read(value));
            return and(all(value, has, given), all(value, given, has));
        }));
    }

    private belongs(x: Term, type: string): Formula {
        return { op: 'instance', of: x, type };
    }

    /** `E[P]`, where P is a type, a variable for one or an auxiliary. */
    private selected({ at, name, args }: Expression, x: Term, place: Place): Formula {
        const { scope } = place;
        if (isHelper(scope.local(name!))) {
            const element = { ...at, text: ' element' };
            const condition: Expression = { at, op: 'predicate', name, args: [{ at, op: 'atom', name: element.text, args: [] }] };
            const domain: Domain = { at, names: [element], values: args[0] };
            return this.formula(condition, this.open(domain, 0, x, this.range(domain, place), place));
        }
        return this.classifies(at, name!, x, place);
    }

    private classifies(at: Location, name: string, x: Term, place: Place): Formula {
        if (!place.scope.isBound(name)) return this.belongs(x, name);
        const type: Expression = { at, op: 'atom', name, args: [] }, subject = collection(at, this.type(type, place));
        return this.with(type, place, t => this.classified(x, t, this.checked.selectable(subject, 'instances'), false));
    }

    private applied({ at, name, args }: Expression, place: Place): Formula {
        if (args.length === 1) return this.with(args[0], place, x => this.classifies(at, name!, x, place));
        const slot = this.schema.association(at, name!), [first, second] = place.scope.sides(name!);
        return this.with(args[0], place, x => this.with(args[1], place, y => link(slot, x, y), second), first);
    }

    private range({ at, type, typeAt = at, values: given }: Domain, place: Place): Values {
        return type ? place.scope.extension(typeAt, type) : this.set(given!, place);
    }

    private within(x: Term, { type, values: given }: Domain, place: Place): Formula {
        return type ? this.belongs(x, type) : this.member(x, given!, place);
    }

    /** The place inside a domain, where one of its names stands for a term. */
    private open({ names: listed }: Domain, index: number, term: Term, range: Values, { scope, facts }: Place): Place {
        const name = listed[index], path = `?${name.text}@${name.line}-${name.column}~${this.created++}`;
        const value: Values = { ...values(range.kind, [], range.alternatives, true), path };
        this.bound.set(path, term);
        return { scope: scope.bind(name, name.text, value),
            facts: new Set([...facts, ...prefixes(range.path), ...value.kind === 'entity' ? scope.guaranteed(value) : []]) };
    }

    /** Every variable of the domains, bound to a new one of the logic. */
    private quantify([domain, ...rest]: Domain[], place: Place, body: (inner: Place, terms: Variable[]) => Formula,
        close: (variable: Variable, domain: Formula, body: Formula) => Formula, found: Variable[] = []): Formula {
        if (!domain) return body(place, found);
        // The variables of a domain are not visible in it, so each of them ranges over what it says outside.
        const range = this.range(domain, place);
        const bind = (index: number, inner: Place, terms: Variable[]): Formula => {
            const name = domain.names[index];
            if (!name) return this.quantify(rest, inner, body, close, terms);
            const variable = this.fresh(name.text, range.kind);
            return close(variable, this.within(read(variable), domain, place), bind(index + 1, this.open(domain, index, read(variable), range, inner), [...terms, variable]));
        };
        return bind(0, place, found);
    }

    private quantified({ name, domains, args: [body] }: Expression, place: Place): Formula {
        const exists = (use: (inner: Formula, terms: Variable[]) => Formula) => this.quantify(domains!, place, (inner, terms) => use(this.formula(body, inner), terms),
            (variable, domain, inner) => some(variable, and(domain, inner)));
        const each = (use: (inner: Formula, terms: Variable[]) => Formula) => this.quantify(domains!, place, (inner, terms) => use(this.formula(body, inner), terms), all);
        if (name === 'all') return each(holds => holds);
        if (name === 'no') return not(exists(holds => holds));
        if (name === 'some') return exists(holds => holds);
        if (domains!.length === 1 && domains![0].names.length === 1) {
            let counted: Term | undefined;
            this.quantify(domains!, place, inner => this.formula(body, inner), (variable, domain, holds) => {
                counted = { op: 'count', variable, body: and(domain, holds) };
                return TRUE;
            });
            return compare('=', counted!, number(1));
        }
        // One combination of values, so whatever satisfies the formula is that one.
        return exists((holds, found) => and(holds, each((also, others) => implies(also, and(...others.map((v, i) => compare('=', read(v), read(found[i]))))))));
    }
}
