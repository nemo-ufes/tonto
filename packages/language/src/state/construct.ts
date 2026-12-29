import { Commitments, HIERARCHIES } from './commitments.js';
import type { Kind } from './expressions.js';
import { conjuncts, isVariable, type Formula, type Term, type Variable } from './logic.js';
import type { Slot } from './schema.js';
import { Situation } from './situation.js';
import { isTemporal, shiftTemporal } from './temporal.js';
import type { Rule, Theory } from './theory.js';
import { EvaluationInterrupted, EvaluationWork } from './work.js';

export type Construction =
    | { status: 'candidate'; state: string; atCapacity: boolean }
    | { status: 'unsupported' | 'stalled' | 'budget-exceeded'; message: string };

interface Goal { type: string; slot?: Slot; target?: string }
interface Seed { name?: string; types: ReadonlySet<string> }
interface Minimum { type: string; path: readonly [Slot, Slot?]; count: number }
interface Isolation { type: string; path: readonly [Slot, Slot]; group: Slot }
interface Equality { type: string; left: readonly [Slot, Slot?]; right: readonly [Slot, Slot?] }
interface Restriction {
    type: string;
    root: Variable;
    when?: Formula;
    route: readonly Slot[];
    allowed: string | Slot;
}
type Link = readonly [Slot, string, string];
type Bindings = ReadonlyMap<Variable, string>;
const instantiation = (s: Slot) => s.relation?.stereotype === 'instantiation';
const grounded = (s: Slot) => !s.defined || instantiation(s);

const instance = (f: Formula, x: Variable): string | undefined => f.op === 'instance' && isVariable(f.of, x) ? f.type : undefined;
const empty = (f: Formula): boolean => f.op === 'and' && !f.args.length;

/** The end as read from x, regardless of how the association was declared. */
function end(f: Formula, x: Variable, y: Variable): Slot | undefined {
    if (f.op !== 'link') return;
    if (isVariable(f.left, x) && isVariable(f.right, y)) return f.slot;
    if (isVariable(f.right, x) && isVariable(f.left, y)) return f.slot.inverse;
}

function path(f: Formula, x: Variable, y: Variable): readonly [Slot, Slot?] | undefined {
    const steps = route(f, x, y);
    if (steps?.length === 1) return [steps[0]];
    if (steps?.length === 2 && steps[0].kind === 'entity') return [steps[0], steps[1]];
}

function goal(f: Formula | undefined): Goal | undefined {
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

/** Deliberately restricted to unconditional lower bounds on sets reached in one or two steps. */
function minimum(type: string, x: Variable, f: Formula): Minimum | undefined {
    if (f.op !== 'compare' || !['>', '>=', '='].includes(f.operator) || f.left.op !== 'count' ||
        f.right.op !== 'value' || f.right.kind !== 'number' || !/^\d+$/.test(f.right.text)) return;
    const steps = path(f.left.body, x, f.left.variable), count = Number(f.right.text) + (f.operator === '>' ? 1 : 0);
    if (steps && count > 0) return { type, path: steps, count };
}

/** Positive atoms of a conjunction can restrict an existential's candidate pool. */
function* positive(f: Formula): Generator<Formula> {
    if (f.op === 'and') for (const part of f.args) yield* positive(part);
    else if (f.op === 'some') yield* positive(f.body);
    else yield f;
}

/** Where an already-bound subject can reach the quantified endpoint. */
function route(f: Formula, from: Variable, to: Variable): Slot[] | undefined {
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

function equality(type: string, x: Variable, f: Formula): Equality | undefined {
    if (f.op !== 'some') return;
    const parts = conjuncts(f.body);
    if (parts.length !== 2) return;
    const left = path(parts[0], x, f.variable), right = path(parts[1], x, f.variable);
    if (left && right && [...left, ...right].every(s => !s || grounded(s) && s.bounds.upper === 1)) return { type, left, right };
}

/** Universal path restrictions can rule out a choice as soon as its endpoint is known. */
function restriction(type: string, root: Variable, f: Formula): Restriction | undefined {
    const [when, body] = f.op === 'implies' ? f.args : [undefined, f];
    if (body.op !== 'all') return;
    const [domain, condition] = body.args, steps = route(domain, root, body.variable);
    if (!steps) return;
    const slot = end(condition, root, body.variable);
    if (slot?.bounds.upper === 1) return { type, root, when, route: steps, allowed: slot };
    if (condition.op !== 'compare' || condition.operator !== '=') return;
    const [x, y] = isVariable(condition.left, body.variable) ? [condition.left, condition.right] : [condition.right, condition.left];
    const target = valueOf(y, new Map());
    if (isVariable(x, body.variable) && target !== undefined) return { type, root, when, route: steps, allowed: target };
}

const valueOf = (term: Term, bindings: Bindings): string | undefined =>
    term.op === 'variable' ? bindings.get(term.variable) : term.op === 'entity' ? term.name : term.op === 'value' ? term.text : undefined;
const assigned = (bindings: Bindings, variable: Variable, value: string): Bindings => new Map([...bindings, [variable, value]]);

/** Equality of x.a.b and x.c gives a sharing group when a and c are mandatory and single-valued. */
function isolation(type: string, x: Variable, f: Formula): Isolation | undefined {
    const [one, other, extra] = conjuncts(f);
    if (extra || one?.op !== 'all' || other?.op !== 'all') return;
    for (const [out, back] of [[one, other], [other, one]]) {
        const steps = path(out.args[0], x, out.variable), group = end(out.args[1], x, out.variable);
        const reversed = path(back.args[1], x, back.variable), [via, shared] = steps ?? [];
        if (via && shared?.kind === 'entity' && group?.kind === 'entity' && end(back.args[0], x, back.variable) === group &&
            reversed?.[0] === via && reversed[1] === shared && via !== group &&
            [via, group].every(s => s.bounds.lower === 1 && s.bounds.upper === 1) && [via, group, shared].every(s => !s.defined)) {
            return { type, path: [via, shared], group };
        }
    }
}

const CAPACITY = 256;
const MAX_SEEDS = 8;
const NO_VALUES: ReadonlySet<string> = new Set();

/** An allocation attempt. Its counts describe this draft and never establish impossibility. */
class Allocation {
    private readonly types = new Map<string, ReadonlySet<string>>();
    private readonly named = new Map<string, string>();
    private readonly classifiers = new Map<string, string>();
    private readonly links = new Map<Slot, Map<string, Set<string>>>();
    private readonly exact = new Map<Slot, Set<string>>();
    private readonly literals = new Map<Kind, Set<string>>();
    private readonly minima: Minimum[] = [];
    private readonly groups: Isolation[] = [];
    private readonly equalities: Equality[] = [];
    private readonly restrictions: Restriction[] = [];
    private readonly roots = new Set<string>();
    private readonly conditions: { type: string; x: Variable; body: Formula }[] = [];
    private readonly definitions = new Map<string, Rule>();
    private readonly relations = new Map<Slot, Rule>();
    private readonly unique: { type: string; slots: readonly Slot[] }[];
    private readonly slots: readonly Slot[];
    private readonly supers = new Map<Slot, Slot[]>();
    private readonly commitments: Commitments;
    private readonly undo: (() => void)[] = [];
    private next = 0;
    private capped = false;

    constructor(private readonly theory: Theory, private readonly work: EvaluationWork) {
        const { schema } = theory;
        this.slots = [...schema.slots, ...schema.refinements].filter(s => schema.classes.has(s.owner));
        this.commitments = Commitments.of(schema);
        for (const rule of theory.rules) {
            if (typeof rule.head === 'string') this.definitions.set(rule.head, rule);
            else if (rule.head.relation && rule.kind !== 'instantiation') this.relations.set(rule.head.forward, rule);
        }
        for (const slot of schema.slots) for (const specific of slot.specifics) {
            this.supers.set(specific, [...this.supers.get(specific) ?? [], slot]);
        }
        for (const name of schema.locations.keys()) if (!schema.isValue(name) && !theory.population.former.has(name)) {
            this.named.set(name, name);
            const types = theory.population.types.get(name);
            if (types?.size) this.types.set(name, types);
        }
        for (const { slot, subject, values, exact } of theory.population.given.links) {
            if (exact && grounded(slot)) {
                const locked = this.exact.get(slot.root) ?? new Set();
                locked.add(subject);
                this.exact.set(slot.root, locked);
            }
            for (const value of values) if (grounded(slot)) {
                this.record(slot, subject, value);
                if (slot.kind !== 'entity') this.remember(slot.kind, value);
            }
        }
        this.unique = [...schema.uniques.map(s => ({ type: s.owner, slots: [s] })), ...schema.invariants.flatMap(def => {
            const { body, owner } = def, slots = body.op === 'unique' && schema.properties.get(def);
            return owner && slots ? [{ type: owner, slots }] : [];
        })];
        for (const { code, domain, condition, variables } of theory.checks) {
            work.check();
            if (code !== 'invariant-violated') continue;
            if (empty(domain) && condition.op === 'some') {
                const type = instance(condition.body, condition.variable);
                if (type) this.roots.add(type);
            }
            const x = condition.op === 'all' && empty(domain) ? condition.variable : variables.length === 1 ? variables[0] : undefined;
            if (!x) continue;
            const [guard, body] = condition.op === 'all' && empty(domain) ? condition.args : [domain, condition], type = instance(guard, x);
            if (!type) continue;
            const group = isolation(type, x, body);
            if (group) this.groups.push(group);
            else this.conditions.push({ type, x, body });
            for (const part of conjuncts(body)) {
                const need = minimum(type, x, part);
                if (need) this.minima.push(need);
                const same = equality(type, x, part);
                if (same) this.equalities.push(same);
                const allowed = restriction(type, x, part);
                if (allowed) this.restrictions.push(allowed);
            }
        }
    }

    private options(type: string, also: readonly string[] = []): ReadonlySet<string>[] {
        const { schema, kinds, excluded } = this.theory, provisions = this.slots.filter(s => instantiation(s) && s === s.forward && s.bounds.lower);
        const ranks = (types: ReadonlySet<string>) => schema.groups.filter(g => g.complete && types.has(g.general) && !g.specifics.some(s => types.has(s))).length * 4
            + provisions.filter(s => types.has(s.owner) && ![...types].some(t => this.types.get(t)?.has(s.target))).length;
        const candidates = [...new Set([type, ...schema.classes.keys()])].flatMap(t => {
            this.work.check();
            const types = schema.lineage.get(t);
            return types?.has(type) && also.every(t => types.has(t)) && kinds.some(k => types.has(k)) && ![...types].some(t => excluded?.includes(t))
                && schema.groups.every(g => !g.complete || g.categorizer || !types.has(g.general) || g.specifics.some(s => types.has(s))) ? [types] : [];
        });
        return candidates.map(types => ({ types, rank: ranks(types) })).sort((a, b) => a.rank - b.rank).map(one => one.types);
    }

    private allocate(concrete: ReadonlySet<string>): string | undefined {
        this.work.check();
        if (this.next >= CAPACITY) { this.capped = true; return; }
        const { schema } = this.theory;
        const name = ` object ${++this.next}`;
        this.types.set(name, concrete);
        const base = [...concrete].flatMap(t => [...schema.bases.get(t) ?? []])[0];
        if (base) this.classifiers.set(name, base);
        this.undo.push(() => { this.types.delete(name); this.classifiers.delete(name); this.next--; });
        return name;
    }

    private chooseFresh(type: string, also: readonly string[], accept: (name: string) => boolean): boolean {
        return this.options(type, also).some(types => this.either(() => {
            const x = this.allocate(types);
            return !!x && accept(x);
        }));
    }

    private rollback(mark: number): void {
        while (this.undo.length > mark) this.undo.pop()!();
    }

    private existing(type: string): string[] {
        return [...this.types].filter(([, types]) => types.has(type)).map(([name]) => name);
    }

    private reuse(type: string): string | undefined {
        const found = this.knownSeeds(type)[0];
        return found && this.startWith(found);
    }

    private knownSeeds(type: string): Seed[] {
        const found: Seed[] = [], possible: Seed[] = [], expected = this.theory.schema.lineageOf(type);
        for (const [name, types] of this.types) {
            if (types.has(type)) found.push({ name, types });
            else if (this.definitions.has(type) && this.named.has(name) &&
                [...expected].every(t => this.definitions.has(t) || types.has(t))) possible.push({ name, types: new Set([...types, ...expected]) });
        }
        return [...found, ...possible];
    }

    seeds(type: string): Seed[] {
        return [...this.knownSeeds(type), ...this.options(type).map(types => ({ types }))];
    }

    private startWith({ name, types }: Seed): string | undefined {
        if (!name) return this.allocate(types);
        const before = this.types.get(name)!;
        if (before !== types) {
            this.types.set(name, types);
            this.undo.push(() => { this.types.set(name, before); });
        }
        return name;
    }

    private read(slot: Slot, x: string): ReadonlySet<string> {
        const stated = this.links.get(slot.root)?.get(x) ?? NO_VALUES;
        if (!instantiation(slot)) return stated;
        // A declared subtype can be the classifier of an individual already typed by it.
        const implied = slot === slot.forward
            ? [...this.types.get(x) ?? []].filter(t => this.types.get(t)?.has(slot.target))
            : this.existing(slot.target).filter(t => this.types.get(t)?.has(x));
        return implied.length ? new Set([...stated, ...implied]) : stated;
    }

    private values(slot: Slot, x: string): Set<string> {
        const own = this.links.get(slot.root) ?? new Map<string, Set<string>>();
        this.links.set(slot.root, own);
        if (!own.has(x)) own.set(x, new Set());
        return own.get(x)!;
    }

    private record(slot: Slot, x: string, y: string): void {
        const own = this.values(slot, x), other = slot.inverse && this.values(slot.inverse, y);
        if (own.has(y)) return;
        own.add(y);
        if (other) other.add(x);
        this.undo.push(() => {
            own.delete(y);
            if (other) other.delete(x);
        });
    }

    private remember(kind: Kind, value: string): void {
        const literals = this.literals.get(kind) ?? new Set();
        if (literals.has(value)) return;
        literals.add(value);
        this.literals.set(kind, literals);
        this.undo.push(() => { literals.delete(value); });
    }

    /** Close the affected equalities together. A rejected choice leaves every end as it was. */
    private connect(slot: Slot, x: string, y: string): boolean {
        if (this.read(slot, x).has(y)) return true;
        const mark = this.undo.length, added: Link[] = [];
        const add = (s: Slot, a: string, b: string): boolean => {
            if (this.read(s, a).has(b)) return true;
            if (!this.types.get(a)?.has(s.owner) || s.kind === 'entity' && !this.types.get(b)?.has(s.target) ||
                this.exact.get(s.root)?.has(a) || s.inverse && this.exact.get(s.inverse)?.has(b) ||
                this.read(s, a).size >= s.bounds.upper || s.inverse && this.read(s.inverse, b).size >= s.inverse.bounds.upper ||
                a === b && s.relation && HIERARCHIES.some(h => h.startOf(s.relation!))) return false;
            if (instantiation(s)) {
                const [instance, classifier] = s === s.forward ? [a, b] : [b, a], base = this.classifiers.get(classifier);
                // A named classifier uses its declared subtype. A new classifier is written with its base.
                if (!base || !this.types.get(instance)?.has(base)) return false;
            }
            added.push([s, a, b]);
            this.record(s, a, b);
            return (this.supers.get(s) ?? []).every(g => !grounded(g) || add(g, a, b))
                && (!s.inverse || (this.supers.get(s.inverse) ?? []).every(g => !grounded(g) || add(g, b, a)));
        };
        const close = (): boolean => {
            for (let previous = 0; previous < added.length;) {
                this.work.check();
                previous = added.length;
                for (const { type, path: [via, shared], group } of this.groups) for (const a of this.existing(type)) {
                    const [b] = this.read(via, a), [g] = this.read(group, a);
                    if (b && g && ([...this.read(shared, b)].some(other => other !== g) || !add(shared, b, g))) return false;
                }
                for (const { type, left, right } of this.equalities) for (const a of this.existing(type)) {
                    const place = ([first, second]: readonly [Slot, Slot?]) => second ? [second, [...this.read(first, a)][0]] as const : [first, a] as const;
                    const [l, x] = place(left), [r, y] = place(right);
                    if (!x || !y) continue;
                    const [u] = this.read(l, x), [v] = this.read(r, y);
                    if (u !== undefined && !add(r, y, u) || v !== undefined && !add(l, x, v)) return false;
                }
            }
            for (const { type, root, when, route, allowed } of this.restrictions) for (const a of this.existing(type)) {
                this.work.check();
                if (when && this.known(when, new Map([[root, a]]), 0) !== true) continue;
                const reached = route.reduce((here, step) => [...new Set(here.flatMap(x => this.reached(step, x)))], [a]);
                if (!reached.length) continue;
                const options = typeof allowed === 'string' ? [allowed] : this.reached(allowed, a);
                if (options.length && reached.some(y => !options.includes(y))) return false;
            }
            for (const { slot, bearers } of this.commitments.dependences) for (const a of this.existing(slot.owner)) {
                for (const b of this.read(slot, a)) if (bearers.some(s => this.read(s, a).has(b))) return false;
            }
            for (const { type, slots } of this.commitments.bindings) for (const a of this.existing(type)) {
                if (slots.every(s => grounded(s) && this.read(s, a).size >= s.bounds.upper) &&
                    new Set(slots.flatMap(s => [...this.read(s, a)])).size < 2) return false;
            }
            return this.unique.every(({ type, slots }) => {
                const all = this.existing(type);
                return all.every((a, i) => all.slice(i + 1).every(b => {
                    this.work.check();
                    return !slots.every(s => [...this.read(s, a)].some(v => this.read(s, b).has(v)));
                }));
            });
        };
        if (add(slot, x, y) && close()) return true;
        this.rollback(mark);
        return false;
    }

    /** A computed link is a construction goal for its grounds. Only the grounds are written. */
    private establish(slot: Slot, x: string, y: string, depth: number): boolean {
        if (this.read(slot, x).has(y)) return true;
        if (grounded(slot)) return this.connect(slot, x, y);
        const rule = this.relations.get(slot.forward);
        if (!rule || !this.types.get(x)?.has(slot.owner) || !this.types.get(y)?.has(slot.target) ||
            this.read(slot, x).size >= slot.bounds.upper || slot.inverse && this.read(slot.inverse, y).size >= slot.inverse.bounds.upper) return false;
        const mark = this.undo.length, [a, b] = slot === slot.forward ? [x, y] : [y, x];
        if (this.guide(rule.condition, new Map([[rule.variables[0], a], [rule.variables[1], b]]), depth + 1) && this.connect(slot, x, y)) return true;
        this.rollback(mark);
        return false;
    }

    private needed(body: Formula, variable: Variable): string[] {
        const types = new Set<string>();
        for (const atom of positive(body)) {
            const type = instance(atom, variable);
            if (type) types.add(type);
            if (atom.op === 'link') {
                if (isVariable(atom.left, variable)) types.add(atom.slot.owner);
                if (isVariable(atom.right, variable)) types.add(atom.slot.target);
            }
        }
        return [...types];
    }

    private reached(slot: Slot, x: string): string[] {
        const supplied = this.read(slot, x);
        if (grounded(slot) || supplied.size >= slot.bounds.upper) return [...supplied];
        return [...new Set([...supplied, ...this.existing(slot.target).filter(y => this.computed(slot, x, y, 0) === true)])];
    }

    private computed(slot: Slot, x: string, y: string, depth: number): boolean | undefined {
        const rule = this.relations.get(slot.forward);
        if (!rule) return;
        const [a, b] = slot === slot.forward ? [x, y] : [y, x];
        return this.known(rule.condition, new Map([[rule.variables[0], a], [rule.variables[1], b]]), depth + 1);
    }

    /** Tests guards against facts available in the draft. An unresolved computed atom stays open. */
    private known(f: Formula, bindings: Bindings, depth: number): boolean | undefined {
        this.work.check();
        if (depth >= 16) return;
        if (f.op === 'link') {
            const x = valueOf(f.left, bindings), y = valueOf(f.right, bindings);
            return x && y !== undefined ? this.read(f.slot, x).has(y) || (grounded(f.slot) ? false : this.computed(f.slot, x, y, depth)) : undefined;
        }
        if (f.op === 'instance') {
            const of = valueOf(f.of, bindings);
            return of && this.types.get(of)?.has(f.type) ? true : of && !this.definitions.has(f.type) ? false : undefined;
        }
        if (f.op === 'compare' && (f.operator === '=' || f.operator === '!=')) {
            const a = valueOf(f.left, bindings), b = valueOf(f.right, bindings);
            if (a !== undefined && b !== undefined) return (a === b) === (f.operator === '=');
        }
        if (f.op === 'not') {
            const holds = this.known(f.arg, bindings, depth + 1);
            return holds === undefined ? undefined : !holds;
        }
        if (f.op === 'and' || f.op === 'or') {
            const wanted = f.op === 'or';
            let open = false;
            for (const arg of f.args) {
                const holds = this.known(arg, bindings, depth + 1);
                if (holds === wanted) return wanted;
                open ||= holds === undefined;
            }
            return open ? undefined : !wanted;
        }
        if (f.op === 'some' && f.variable.kind === 'entity') {
            const types = this.needed(f.body, f.variable), candidates = [...this.types].filter(([, have]) => types.every(t => have.has(t)));
            let open = false;
            for (const [x] of candidates) {
                const holds = this.known(f.body, assigned(bindings, f.variable, x), depth + 1);
                if (holds) return true;
                open ||= holds === undefined;
            }
            return open ? undefined : false;
        }
    }

    private either(action: () => boolean): boolean {
        const mark = this.undo.length;
        if (action()) return true;
        this.rollback(mark);
        return false;
    }

    /** Builds the positive part of a requirement. Remaining conditions are tested on the serialized state. */
    private guide(f: Formula, bindings: Bindings, depth: number): boolean {
        this.work.check();
        if (depth >= 16) return false;
        if (f.op === 'and') return f.args.every(part => this.guide(part, bindings, depth + 1));
        if (f.op === 'or') return f.args.some(part => this.either(() => this.guide(part, bindings, depth + 1)));
        if (f.op === 'link') {
            const x = valueOf(f.left, bindings), y = valueOf(f.right, bindings);
            if (!x || y === undefined || !this.establish(f.slot, x, y, depth)) return false;
            if (f.slot.kind !== 'entity') this.remember(f.slot.kind, y);
            return true;
        }
        if (f.op === 'some') {
            const { body, variable } = f, types = this.needed(body, variable);
            const solve = (x: string) => this.guide(body, assigned(bindings, variable, x), depth + 1);
            if (variable.kind === 'entity') {
                for (const [x, have] of [...this.types]) if (types.every(t => have.has(t)) && this.either(() => solve(x))) return true;
                return types.length > 0 && this.chooseFresh(types[0], types.slice(1), solve);
            }
            const value = this.literal(variable.kind, 0);
            return value !== undefined && this.either(() => solve(value));
        }
        if (f.op === 'iff' || f.op === 'implies') {
            const [guard, body] = f.args, holds = this.known(guard, bindings, depth + 1);
            if (holds === true) return this.guide(body, bindings, depth + 1);
            if (f.op === 'iff' && holds === false && body.op === 'not') return this.guide(body.arg, bindings, depth + 1);
            return true;
        }
        if (f.op === 'compare' && f.left.op === 'count') {
            for (const [x, value] of bindings) {
                const need = minimum('', x, f);
                if (need) return this.satisfy(value, need, depth);
            }
        }
        return this.known(f, bindings, depth) !== false;
    }

    private literal(kind: Kind, i: number): string | undefined {
        if (kind === 'number') return String(i + 1);
        if (kind === 'string') return JSON.stringify(`value ${i + 1}`);
        if (kind === 'boolean') return ['true', 'false'][i];
        if (!isTemporal(kind)) return;
        const first = { date: 'date "2026-01-01"', datetime: 'datetime "2026-01-01T09:00:00Z"', time: 'time "09:00:00"' }[kind];
        let value: string | undefined = first;
        for (let n = 0; n < i && value; n++) value = shiftTemporal(value, 1);
        return value;
    }

    private fill(slot: Slot, x: string, excluded = this.read(slot, x), target = slot.target, depth = 0): boolean {
        this.work.check();
        if ((!grounded(slot) && !this.relations.has(slot.forward)) || depth >= 16) return false;
        if (this.read(slot, x).size >= slot.bounds.upper) return false;
        if (slot.kind === 'entity') {
            for (const y of this.existing(target)) if (!excluded.has(y) && this.establish(slot, x, y, depth)) return true;
            return this.chooseFresh(target, [], y => this.establish(slot, x, y, depth));
        }
        const literals = this.literals.get(slot.kind) ?? new Set<string>();
        for (let i = 0; i <= literals.size; i++) {
            this.work.check();
            const value = this.literal(slot.kind, i);
            if (!value) return false;
            if (!excluded.has(value) && this.connect(slot, x, value)) {
                this.remember(slot.kind, value);
                return true;
            }
        }
        return false;
    }

    private satisfy(x: string, { path: [first, second], count }: Minimum, depth = 0): boolean {
        if (!second) {
            while (this.read(first, x).size < count && this.fill(first, x, undefined, undefined, depth)) { /* one more distinct value */ }
            return this.read(first, x).size >= count;
        }
        for (;;) {
            this.work.check();
            const bridges = [...this.read(first, x)], reached = new Set(bridges.flatMap(y => [...this.read(second, y)]));
            if (reached.size >= count) return true;
            if (bridges.some(y => this.fill(second, y, reached, undefined, depth))) continue;
            // Reuse an intermediate with useful values, or make room for a new value there.
            const redundant = new Set(bridges);
            for (const y of this.existing(first.target)) if ([...this.read(second, y)].every(v => reached.has(v)) &&
                this.read(second, y).size >= second.bounds.upper) redundant.add(y);
            if (!this.fill(first, x, redundant, undefined, depth)) return false;
        }
    }

    run({ type, slot, target }: Goal, formula: string, seed: Seed): Construction {
        const first = this.startWith(seed);
        if (!first) return { status: 'stalled', message: `Could not allocate an individual of ${type}.` };
        for (const root of this.roots) if (!this.reuse(root)) this.chooseFresh(root, [], () => true);
        if (slot) this.fill(slot, first, undefined, target);
        for (let before = -1; before !== this.undo.length;) {
            before = this.undo.length;
            for (const [x, types] of [...this.types]) {
                this.work.check();
                for (const t of types) {
                    const definition = this.definitions.get(t);
                    if (definition) this.either(() => this.guide(definition.condition, new Map([[definition.variables[0], x]]), 0));
                }
                for (const need of this.minima) if (types.has(need.type)) this.satisfy(x, need);
                for (const { type, x: variable, body } of this.conditions) if (types.has(type)) {
                    for (const part of conjuncts(body)) this.either(() => this.guide(part, new Map([[variable, x]]), 0));
                }
                for (const s of this.slots) if (types.has(s.owner)) {
                    while (this.read(s, x).size < s.bounds.lower && this.fill(s, x)) { /* one more required value */ }
                }
            }
        }
        return this.write(type, slot, formula);
    }

    private write(type: string, slot: Slot | undefined, formula: string): Construction {
        const { name, schema } = this.theory, rows = new Map<string, string[][]>(), elements = new Map<Kind, string[]>([['entity', [...this.types.keys()]]]);
        const typeName = (t: string) => `type ${t}`, fields = new Map(schema.slots.map((s, i) => [s, `field ${i}`]));
        const field = (s: Slot) => fields.get(s.forward)!;
        for (const [x, types] of this.types) for (const t of types) {
            const symbol = typeName(t);
            if (!rows.has(symbol)) rows.set(symbol, []);
            rows.get(symbol)!.push([x]);
        }
        for (const [s, links] of this.links) if (s === s.forward) rows.set(field(s), [...links].flatMap(([x, values]) => [...values].map(y => [x, y])));
        const constants = new Map(this.named), names = new Map<Kind, Map<string, string>>();
        for (const [kind, values] of this.literals) {
            elements.set(kind, [...values]);
            names.set(kind, new Map([...values].map(value => [value, value])));
            for (const value of values) constants.set(value, value);
        }
        rows.set('classification', this.slots.filter(s => instantiation(s) && s === s.forward).flatMap(s =>
            [...this.links.get(s) ?? []].flatMap(([x, values]) => [...values].filter(y => this.classifiers.has(y)).map(y => [x, y]))));
        rows.set('specialization', [...this.classifiers]);
        const situation = new Situation(this.theory, { type: typeName, field, sort: kind => kind, entities: this.named, constants: names, orders: new Map(),
            levels: { instance: 'classification', specializes: 'specialization' } },
            { elements, rows, constants, numbers: new Map() });
        const title = [type, slot?.name ?? slot?.relation?.name ?? slot?.target].flatMap(part => part ? [part.slice(part.lastIndexOf('.') + 1)] : [])
            .map(part => part[0].toUpperCase() + part.slice(1)).join('');
        const state = situation.write(`state Witness${title} of ${name}`, `expect: ${formula}`);
        return situation.obstacles.size
            ? { status: 'stalled', message: 'Some allocated facts could not be written in a state.' }
            : { status: 'candidate', state, atCapacity: this.capped };
    }
}

/** Try alternative roots within a shared budget. Callers evaluate each draft before accepting it. */
export function* construct(theory: Theory, formula: string, milliseconds: number, canceled?: () => boolean): Generator<Construction> {
    const wanted = goal(theory.queries.find(q => !q.derived)?.holds);
    if (!wanted) {
        yield { status: 'unsupported', message: 'Construction takes one positive existence target for a type, relation or attribute.' };
        return;
    }
    try {
        const work = new EvaluationWork({ milliseconds, steps: 1_000_000, canceled }), first = new Allocation(theory, work), seeds = first.seeds(wanted.type);
        if (!seeds.length) yield { status: 'stalled', message: `Could not allocate an individual of ${wanted.type}.` };
        for (const [i, seed] of seeds.slice(0, MAX_SEEDS).entries()) {
            work.check();
            yield (i ? new Allocation(theory, work) : first).run(wanted, formula, seed);
        }
    } catch (error) {
        if (!(error instanceof EvaluationInterrupted)) throw error;
        yield { status: 'budget-exceeded', message: error.message };
    }
}
