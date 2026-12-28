import { causeOf, type Cause } from './causes.js';
import { and, conjuncts, free, isVariable, mentions, read, substitute, walk, type Formula, type Term, type Variable } from './logic.js';
import type { Slot } from './schema.js';
import { expressionsOf, type Expression } from './smt.js';
import type { Names } from './tptp.js';
import { apart, join, Smt, union } from './smtlib.js';
import { Untranslatable } from './symbols.js';
import type { Axiom, Theory } from './theory.js';

export interface Obligation {
    readonly text: string;
    readonly origins: ReadonlyMap<string, readonly Cause[]>;
    /** Only the direct encoding has the vocabulary needed to attempt a replay. */
    readonly model?: Smt;
}

function problem(s: Smt, goal: string, causes: Cause[] = []): Obligation {
    s.add(goal, 'necessary for a counterexample', causes, 'goal');
    return { text: s.script('; Standalone proof obligation'), origins: s.origins };
}

function double(v: Variable, f: Formula): string | undefined {
    if (f.op !== 'some' || f.body.op !== 'and' || f.body.args.length !== 2) return;
    const [domain, membership] = f.body.args;
    if (domain.op === 'instance' && isVariable(domain.of, f.variable) && membership.op === 'classified' && !membership.repeated &&
        isVariable(membership.type, f.variable) && isVariable(membership.of, v)) return domain.type;
}

/** A partition of all the classifiers of a partition induces a partition of
 * the original population. Without enumeration another classifier could
 * contribute instances outside the population or in two different parts. */
function partitions(theory: Theory, a: Axiom): Obligation | undefined {
    if (a.variables.length || free(a.condition).size) return;
    const terms = [...walk(a.condition)];
    if (!terms.some(t => t.op === 'count') || terms.some(t => !['count', 'variable', 'some', 'classified', 'instance', 'compare', 'arithmetic', 'value', 'and', 'or', 'not', 'implies', 'iff'].includes(t.op))) return;
    class Counts extends Smt {
        readonly liftedSets = new Map<string, string>();
        lift(t: string): string {
            if (!this.liftedSets.has(t)) this.liftedSets.set(t, this.declare('population' + this.liftedSets.size, '(Set D)'));
            return this.liftedSets.get(t)!;
        }
        protected override counted(v: Variable, body: Formula): string {
            const level = double(v, body);
            if (level) return this.lift(level);
            if (body.op !== 'instance' || !isVariable(body.of, v)) throw new Untranslatable();
            return this.type(body.type);
        }
    }
    const s = new Counts(theory), wrong = `(not ${s.formula(a.condition)})`;
    const { groups } = theory.schema;
    for (const g of groups) {
        const whole = s.classes.get(g.general);
        if (!whole || !g.complete || !g.disjoint) continue;
        const causes = (group: typeof g) => theory.checks.filter(c => c.at === group.at).map(causeOf);
        const cover = (parts: string[], by: Cause[]) => s.add(`(and (= ${whole} ${union(parts)}) ${apart(parts)})`, g.name, by);
        if (g.specifics.some(t => s.classes.has(t))) cover(g.specifics.map(t => s.type(t)), causes(g));
        if (g.enumerated) for (const h of groups) {
            if (h.general !== g.categorizer || !h.complete || !h.disjoint || !h.specifics.some(t => s.liftedSets.has(t))) continue;
            cover(h.specifics.map(t => s.lift(t)), [...causes(g), ...causes(h)]);
        }
    }
    if (s.origins.size) return problem(s, wrong);
}

/** Only use a functional encoding when the bound applies to every owner. */
function limit(theory: Theory, slot: Slot, total: boolean): Axiom | undefined {
    return theory.checks.find(a => {
        if (a.code !== 'multiplicity-violated' || a.domain.op !== 'instance' || a.domain.type !== slot.owner || !isVariable(a.domain.of, a.variables[0])) return false;
        const on = (body: Formula, v: Variable) => body.op === 'link' && body.slot === slot && isVariable(body.left, a.variables[0]) && isVariable(body.right, v);
        const parts = conjuncts(a.condition);
        return (!total || parts.some(p => p.op === 'some' && on(p.body, p.variable))) &&
            parts.some(p => p.op === 'compare' && p.operator === '<=' && p.right.op === 'value' && p.right.text === '1' && p.left.op === 'count' && on(p.left.body, p.left.variable));
    });
}

function typed(f: Formula, x: Variable, type: string): boolean {
    return f.op === 'instance' && f.type === type && isVariable(f.of, x);
}

/** Prove a stronger local property. If a partial function reaches more
 * than k things from one source then there must be a path of k+1 steps.
 * Repeated nodes must be allowed here. A path alone never refutes a bound. */
function pathBound(theory: Theory, a: Axiom): Obligation | undefined {
    let f = a.condition;
    while (f.op === 'all' || f.op === 'implies') f = f.args[1];
    if (f.op !== 'compare' || f.operator !== '<=' || f.left.op !== 'count' || f.right.op !== 'value' || f.right.kind !== 'number' || !/^[0-8]$/.test(f.right.text)) return;
    const { body, variable } = f.left;
    if (body.op !== 'reach' || body.slots.length !== 1 || !isVariable(body.right, variable) || mentions(body.left, variable)) return;
    const edge = body.slots[0], bound = limit(theory, edge, false);
    if (!bound || edge.owner !== edge.target || edge.defined || !theory.typing.some(t => t.code === 'endpoint' && t.domain.op === 'link' && t.domain.slot === edge &&
        conjuncts(t.condition).some(g => typed(g, t.variables[0], edge.owner)) && conjuncts(t.condition).some(g => typed(g, t.variables[1], edge.owner)))) return;

    const functions = new Map<Slot, string>(), causes = [causeOf(bound)];
    class Steps extends Smt {
        override formula(g: Formula): string {
            if (g.op === 'link') {
                const x = this.term(g.left), y = this.term(g.right), fn = functions.get(g.slot);
                if (g.slot === edge) return `(step ${x} ${y})`;
                if (fn) return `(and (set.member ${x} ${this.type(g.slot.owner)}) (= (${fn} ${x}) ${y}))`;
            }
            return super.formula(g);
        }
    }
    const s = new Steps(theory);
    s.declarations.set('step', '(declare-fun step (D D) Bool)');
    for (const r of theory.rules) {
        if (r.kind !== 'instantiation' || typeof r.head === 'string') continue;
        const slot = r.head, [x, y] = r.variables, parts = conjuncts(r.domain), total = limit(theory, slot, true);
        if (!total || parts.length !== 2 || !typed(parts[0], x, slot.owner) || !typed(parts[1], y, slot.target)) continue;
        const fn = 'classOf' + functions.size;
        functions.set(slot, fn);
        causes.push(causeOf(total), causeOf(r));
        s.declarations.set(fn, `(declare-fun ${fn} (D) D)`);
        s.add(`(forall ((x D)) (=> (set.member x ${s.type(slot.owner)}) (set.member (${fn} x) ${s.type(slot.target)})))`, slot.target);
    }
    const relevant = new Set<string>();
    for (const c of theory.checks) {
        if (c.code !== 'invariant-violated' || c.variables.length !== 1 || !typed(c.domain, c.variables[0], edge.owner)) continue;
        const parts = [...walk(c.condition)];
        if (!parts.some(p => p.op === 'link' && p.slot === edge) || parts.some(p => p.op === 'link' && p.slot !== edge && !functions.has(p.slot)
            || p.op === 'reach' || p.op === 'sum' || p.op === 'count' || p.op === 'arithmetic' || p.op === 'classified' || p.op === 'specializes')) continue;
        for (const p of parts) if (p.op === 'instance') relevant.add(p.type);
        s.add(s.axiom(c), c.name, [causeOf(c)]);
    }
    // A named classifier of a known type determines the value of the
    // instantiation function on its instances, even in an open hierarchy.
    for (const t of relevant) for (const [slot, fn] of functions) {
        if (theory.schema.definitions.has(slot.target) || !theory.population.has(t, slot.target)) continue;
        const id = s.entity(t), premise = `(and (set.member x ${s.type(t)}) (set.member x ${s.type(slot.owner)}))`;
        s.add(`(forall ((x D)) (=> ${premise} (= (${fn} x) ${id})))`, t, [{ at: theory.schema.placeOf(t), label: t + ' is a ' + slot.target }]);
        for (const [next, level] of functions) {
            if (next.owner !== slot.target) continue;
            for (const u of theory.schema.classes.keys()) if (!theory.schema.definitions.has(u) && !theory.schema.definitions.has(next.target) && theory.population.has(t, u) && theory.population.has(u, next.target)) {
                s.add(`(= (${level} ${id}) ${s.entity(u)})`, u, [{ at: theory.schema.placeOf(t), label: t + ' is a ' + u }]);
            }
        }
    }
    if (s.entities.size > 1) s.add(`(distinct ${[...s.entities.values()].join(' ')})`, 'different types');
    const nodes = Array.from({ length: Number(f.right.text) + 2 }, (_, i) => s.declare('node' + i, 'D'));
    return problem(s, join('and', [...nodes.map(x => `(set.member ${x} ${s.type(edge.owner)})`),
        ...nodes.slice(1).map((y, i) => `(step ${nodes[i]} ${y})`)]), causes);
}

/** Instantiate the definition of a relation at the pair in a universal
 * claim. The two rows of a set-valued attribute are arbitrary finite sets.
 * Its cardinality, unlike a general numeric value, is always integral. */
function atPair(theory: Theory, a: Axiom): Obligation | undefined {
    const f = a.condition;
    if (f.op !== 'all' || f.args[0].op !== 'link') return;
    const given = f.args[0], rule = theory.rules.find(r => r.head === given.slot);
    if (!rule || given.left.op !== 'variable' || given.right.op !== 'variable' || given.left.variable === given.right.variable) return;
    const [x, y] = rule.variables, [from, to] = [given.left.variable, given.right.variable];
    if ([x, y, from, to].some(v => v.kind !== 'entity')) return;
    const replace = (g: Formula) => substitute(substitute(g, x, read(from)), y, read(to));
    const domain = replace(rule.domain), definition = replace(rule.condition);
    const by: Cause[] = [], guards: Formula[] = [];
    let conclusion = f.args[1];
    while (conclusion.op === 'some' && conclusion.variable.kind === 'number') {
        const { body, variable } = conclusion;
        const terms = conjuncts(body), link = terms.find(g => g.op === 'link' && isVariable(g.right, variable));
        if (link?.op !== 'link' || link.left.op !== 'variable') return;
        const value = theory.rules.find(r => r.head === link.slot);
        if (!value || value.condition.op !== 'compare' || value.condition.operator !== '=' ||
            !isVariable(value.condition.left, value.variables[1]) || value.condition.right.op !== 'count' ||
            mentions(value.condition.right, value.variables[1]) || mentions(value.domain, value.variables[1])) return;
        // The equation is total only within its domain. Keep that guard.
        guards.push(substitute(value.domain, value.variables[0], link.left));
        conclusion = substitute(substitute(and(...terms.filter(t => t !== link)), variable, value.condition.right), value.variables[0], link.left);
        by.push(causeOf(value));
    }
    if (!by.length) return;
    conclusion = and(...guards, conclusion);
    const whole = and(domain, definition, conclusion);
    if ([...free(whole)].some(v => v !== from && v !== to) || [...walk(whole)].some(p => p.op === 'sum' || p.op === 'reach' ||
        p.op === 'variable' && p.variable.kind !== 'entity' || p.op === 'link' && p.slot.kind !== 'entity')) return;
    const rows = new Map<Slot, string>();
    class Rows extends Smt {
        row(slot: Slot, owner: Term): string {
            if (!rows.has(slot)) {
                const fn = 'row' + rows.size;
                this.declarations.set(fn, `(declare-fun ${fn} (D) (Set D))`);
                rows.set(slot, fn);
            }
            return `(${rows.get(slot)} ${this.term(owner)})`;
        }
        override formula(g: Formula): string {
            if (g.op === 'link') return `(set.member ${this.term(g.right)} ${this.row(g.slot, g.left)})`;
            return super.formula(g);
        }
        override extension(v: Variable, g: Formula): string | undefined {
            if (g.op === 'link' && isVariable(g.right, v) && !mentions(g.left, v)) return this.row(g.slot, g.left);
            return super.extension(v, g);
        }
        protected override counted(v: Variable, body: Formula): string {
            const row = this.extension(v, body);
            if (!row) throw new Untranslatable();
            return row;
        }
    }
    const s = new Rows(theory);
    for (const v of [from, to]) s.declare(s.variable(v), 'D');
    s.add(s.formula(and(domain, definition)), 'the pair', [causeOf(rule)]);
    const wrong = `(not ${s.formula(conclusion)})`;
    for (const c of theory.checks) {
        const [v] = c.variables, p = c.condition;
        if (c.variables.length !== 1 || c.domain.op !== 'instance' || !isVariable(c.domain.of, v) ||
            p.op !== 'not' || p.arg.op !== 'reach' || !isVariable(p.arg.left, v) || !isVariable(p.arg.right, v)) continue;
        const type = c.domain.type;
        for (const slot of p.arg.slots) if (rows.has(slot)) for (const u of [from, to]) {
            const known = conjuncts(domain).some(g => g.op === 'instance' && isVariable(g.of, u) && theory.schema.lineage.get(g.type)?.has(type));
            if (known) s.add(`(not (set.member ${s.variable(u)} ${s.row(slot, read(u))}))`, c.name, [causeOf(c)]);
        }
    }
    return problem(s, wrong, by);
}

/** No projection is used to establish consistency. Unknown fragments leave
 * the question to the other provers. Only the original claims enter here. */
export function obligation(theory: Theory, a: Axiom): Obligation | undefined {
    if (theory.isState || theory.scope !== 'standalone') return;
    try {
        const reduced = partitions(theory, a) ?? pathBound(theory, a) ?? atPair(theory, a);
        if (reduced) return reduced;
        const model = new Smt({ ...theory, conjectures: [a], queries: [] });
        if (model.contents.fields.some(s => s.kind !== 'entity' || model.contents.ownerKind(s) !== 'entity')) return;
        const { text, omitted } = model.write('; Standalone counterexample search');
        if (!omitted.length && model.origins.has('goal')) return { text, origins: model.origins, model };
    } catch (error) {
        if (!(error instanceof Untranslatable)) throw error;
    }
}

/** Read only ground sets of named elements and pairs. Reuse the finite model
 * reader and state minimizer. The caller must still check the state. */
export function countermodel(s: Smt, names: Names, output: string): string | undefined {
    const [status, model] = expressionsOf(output);
    if (status !== 'sat' || !Array.isArray(model)) return;
    const values = new Map<string, Expression>();
    for (const entry of model) if (Array.isArray(entry) && entry[0] === 'define-fun' && entry.length === 5) values.set(entry[1], entry[4]);
    const elements = new Map<string, string>(), lines: string[] = [];
    const element = (v: Expression | undefined): string => {
        if (!Array.isArray(v) || v[0] !== 'as' || v[2] !== 'D' || typeof v[1] !== 'string') throw new Untranslatable();
        if (!elements.has(v[1])) elements.set(v[1], 'fmb_thing_' + elements.size);
        return elements.get(v[1])!;
    };
    const rows = (name: string, predicate: string, binary: boolean) => {
        const stack = [values.get(name)];
        while (stack.length) {
            const part = stack.pop();
            if (!Array.isArray(part)) throw new Untranslatable();
            if (part[0] === 'as' && part[1] === 'set.empty') continue;
            if (part[0] === 'set.union') { stack.push(...part.slice(1)); continue; }
            if (part[0] !== 'set.singleton') throw new Untranslatable();
            const v = part[1];
            if (binary && (!Array.isArray(v) || v[0] !== 'tuple' || v.length !== 3)) throw new Untranslatable();
            lines.push(`    & ${predicate}(${binary ? [element(v[1]), element(v[2])].join(',') : element(v)})`);
        }
    };
    try {
        for (const [t, id] of s.entities) {
            const constant = names.entities.get(t);
            if (!constant) return;
            lines.push(`tff(${constant}_definition,axiom,${constant} = ${element(values.get(id))}).`);
        }
        for (const [t, set] of s.classes) rows(set, names.type(t), false);
        for (const [slot, set] of s.relations) rows(set, names.field(slot), true);
        if (names.levels) {
            rows('inst', names.levels.instance, true);
            rows('below', names.levels.specializes, true);
        }
    } catch (error) {
        if (error instanceof Untranslatable) return;
        throw error;
    }
    return ['% SZS output start FiniteModel for problem', ...[...elements.values()].map(e => `tff(declare_${e},type,${e}:${names.sort('entity')}).`),
        ...lines, '% SZS output end FiniteModel for problem', ''].join('\n');
}

export function coreOf(output: string, o: Obligation): string[] | undefined {
    const match = /^unsat\s+\(([\sa-z0-9]+)\)$/.exec(output.trim());
    const core = match?.[1].trim().split(/\s+/);
    return core?.includes('goal') && core.every(name => o.origins.has(name)) ? core : undefined;
}
