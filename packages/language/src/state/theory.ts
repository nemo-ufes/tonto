import { PROOF_SCOPE, UnsupportedProofScope, type ProofScope } from '../proof-scope.js';
import { getDirectGeneralizations } from '../utils/generalizations.js';
import { naturesExclude } from '../utils/disjointness.js';
import { possibleNaturesOf } from '../utils/nature-reasoning.js';
import { expandNatures, isUltimateSortal, NATURE_KEYWORDS } from '../validation/stereotype-model.js';
import { Commitments, HIERARCHIES, nameOfOrder } from './commitments.js';
import type { EndpointPlan } from './endpoints.js';
import { Existence } from './existence.js';
import type { Kind, Values } from './expressions.js';
import { and, compare, FALSE, iff, not, number, or, read, some, TRUE, walk, type Formula, type Term, type Variable } from './logic.js';
import type { Population } from './population.js';
import { link, Resolver, type Checked, type Place } from './resolve.js';
import type { Founding, MaterialPath, Schema, Slot } from './schema.js';
import { StateError, type Definition, type Expression, type Location } from './syntax.js';

/** What determines the instances of a type, the pairs of a relation or the values of an attribute, and nothing else does. */
export interface Rule {
    readonly kind: 'definition' | 'ground' | 'cover' | 'instantiation';
    readonly head: string | Slot;
    /** The instance, the two ends or the owner and its value. */
    readonly variables: readonly Variable[];
    /** The candidates, among which the condition selects. */
    readonly domain: Formula;
    readonly condition: Formula;
    /**
     * The condition as its author wrote it, if it depends on itself through
     * the end of a relation. The other one says the same from independent
     * evidence (relational-extension.md, 8.3.1).
     */
    readonly written?: Formula;
    readonly at: Location;
}

/** What has to hold for every value of its variables that is in the domain. */
export interface Axiom {
    /** The rule that a state violates with a counterexample to it. */
    readonly code: string;
    readonly name: string;
    readonly variables: readonly Variable[];
    readonly domain: Formula;
    readonly condition: Formula;
    readonly at: Location;
    /** The type at an end without a name, if it is the multiplicity of that end. */
    readonly end?: string;
}

/** A question, as the condition for a value to be in its answer. One that is true or false has itself as `holds`, and one that nobody wrote is `derived`. */
export interface Query { readonly text: string; readonly variable: Variable; readonly condition: Formula; readonly holds?: Formula; readonly derived?: boolean }

/** The resolved axioms of an ontology, for a translation into another language of logic. */
export interface Theory {
    readonly scope: ProofScope;
    /** The name of the ontology. */
    readonly name: string;
    readonly schema: Schema;
    readonly population: Population;
    /** Whether its facts are those of one state, in which nothing else is the case. Those of an ontology hold in every standalone state. */
    readonly isState: boolean;
    readonly rules: readonly Rule[];
    /** What an evaluator takes care of as it completes a state, and a prover has to be told. */
    readonly typing: readonly Axiom[];
    readonly checks: readonly Axiom[];
    /** What a state says that it is an example of. */
    readonly expectations: readonly Axiom[];
    /** What should follow from everything else, which therefore says nothing of it. */
    readonly conjectures: readonly Axiom[];
    /** What the rest should neither prove nor refute, which says nothing of it either. */
    readonly independences: readonly Axiom[];
    /** The ultimate sortals, of which nothing has two. */
    readonly kinds: readonly string[];
    /** The document of each label in a location, and whether an imported ontology brings it along. */
    readonly documents: ReadonlyMap<string, { file: string; imported: boolean }>;
    readonly queries: readonly Query[];
    /** The types of which the check of the axioms says itself that they can have no instance. */
    readonly excluded?: readonly string[];
    /** Where the invariants begin of which it says itself that they say nothing new. */
    readonly redundant?: readonly Location[];
}

/** An expression that has been checked, whose value a query asks for. One that is `optional` is left out if it has an error. */
export interface Asked { text: string; expr: Expression; kind: Kind; isFormula: boolean; optional?: boolean }

export interface Context { self?: Values; bindings?: ReadonlyMap<string, Values>; helpers?: Definition['helpers'] }

/** The evaluator that has checked these axioms, which knows what each name in them means. */
export interface Evaluated extends Checked {
    place(context: Context): Place;
    /** A value about which only its type is known. */
    typical(type: string, path: string, candidate?: boolean): Values;
    /** Whether a type can instantiate another, as far as is known before any definition is evaluated. */
    possible(type: string, classifier: string): boolean;
}

/** The ultimate sortals whose instances can have a nature. */
export function kindsOf({ typing, kinds }: Theory, nature: string): string[] {
    return typing.filter(a => a.code === 'nature' && kinds.includes((a.domain as { type: string }).type) && [...walk(a.condition)].some(f => f.op === 'nature' && f.nature === nature))
        .map(a => (a.domain as { type: string }).type);
}

/** Whatever has to have an ultimate sortal. A type of the ontology that only its power type classifies needs none. */
export function sortedThings({ schema, population }: Theory): string[] {
    return [...schema.locations].filter(([name, at]) => !population.former.has(name) && (!schema.classes.has(name) || at.source === 'state' || population.given.memberships.some(m => m.entity === name && !m.automatic))).map(([name]) => name);
}

/** The name of a member as an axiom or a message spells it. */
export function nameOf(schema: Schema, slot: Slot): string {
    return slot.name ? `${slot.owner}.${slot.name}` : schema.associationOf(slot) ?? `${slot.owner}.${slot.target}`;
}

export class TheoryBuilder {
    private readonly resolver: Resolver;
    private readonly rules: Rule[] = [];
    private readonly typing: Axiom[] = [];
    private readonly checks: Axiom[] = [];
    private isState = false;

    constructor(private readonly schema: Schema, private readonly population: Population, private readonly evaluated: Evaluated, private readonly plans: ReadonlyMap<Definition, EndpointPlan>) {
        if (population.history) throw new UnsupportedProofScope('history');
        this.resolver = new Resolver(schema, evaluated);
    }

    build(documents: Theory['documents'], isState: boolean, queries: readonly Asked[] = []): Theory {
        const { schema } = this;
        this.isState = isState;
        for (const [name, def] of schema.definitions) this.defineType(name, def);
        for (const slot of schema.relations) this.defineRelation(slot);
        for (const slot of schema.slots) if (slot.equation) this.defineAttribute(slot, slot.equation);
        this.specializations();
        this.incompatibilities();
        this.sets();
        this.associations();
        this.departures();
        this.completions();
        this.commitments();
        this.uniqueness();
        this.conditions(this.checks, schema.invariants, 'invariant-violated');
        const conjectures: Axiom[] = [], independences: Axiom[] = [];
        this.conditions(conjectures, schema.conjectures, 'conjecture-refuted');
        this.conditions(independences, schema.independences, 'independence');
        const expectations = schema.expectations.map(({ at, name, body, helpers }): Axiom =>
            ({ code: 'expectation-failed', name, at, variables: [], domain: TRUE, condition: this.resolver.formula(body, this.evaluated.place({ helpers })) }));
        return { scope: PROOF_SCOPE, name: schema.vocabulary.root.name, schema, population: this.population, isState, rules: this.rules, typing: this.typing, checks: this.checks, expectations, conjectures, independences,
            kinds: [...schema.classes].filter(([, c]) => isUltimateSortal(c.stereotype)).map(([name]) => name), documents,
            queries: queries.flatMap(query => {
                try {
                    return [this.query(query)];
                } catch (error) {
                    if (!query.optional || !(error instanceof StateError)) throw error;
                    return [];
                }
            }) };
    }

    private query({ text, expr, kind, isFormula, optional }: Asked): Query {
        const variable = this.resolver.fresh('value', kind), place = () => this.evaluated.place({});
        return { text, variable, condition: this.resolver.member(read(variable), expr, place()), ...isFormula && { holds: this.resolver.formula(expr, place()) }, ...optional && { derived: true } };
    }

    private variable(type: string, name = type.slice(type.lastIndexOf('.') + 1).toLowerCase()): Variable {
        return this.resolver.fresh(name, this.schema.kindOfType(type));
    }

    private is(x: Variable, type: string): Formula {
        return { op: 'instance', of: read(x), type };
    }

    /** The condition of a definition or an invariant on `self`. */
    private read(expr: Expression, owner: string, x: Variable, { helpers }: Definition, candidate = false): Formula {
        return this.resolver.formula(expr, this.within(owner, x, helpers, candidate));
    }

    private within(owner: string, x: Variable, helpers: Definition['helpers'], candidate = false): Place {
        this.resolver.bind('self', read(x));
        return this.evaluated.place({ self: this.evaluated.typical(owner, 'self', candidate), helpers });
    }

    /** What a defined type selects from: the instances of its supertypes, or whatever has one of its natures. */
    private candidates(name: string, x: Variable): Formula {
        const type = this.schema.classes.get(name)!, parents = getDirectGeneralizations(type);
        if (parents.length) return and(...parents.map(p => this.is(x, this.schema.vocabulary.key(p))));
        return this.natured(x, possibleNaturesOf(type) ?? expandNatures(NATURE_KEYWORDS));
    }

    private natured(x: Variable, natures: Iterable<string>): Formula {
        return or(...[...natures].map((nature): Formula => ({ op: 'nature', of: read(x), nature })));
    }

    private founded(x: Term, grounds: readonly Founding[]): Formula {
        return or(...grounds.map(({ slot, event }) => {
            const e = this.variable(event);
            return some(e, and(link(slot, x, read(e)), this.is(e, event)));
        }));
    }

    private defineType(name: string, def: Definition): void {
        const x = this.variable(name), domain = this.candidates(name, x), grounds = this.schema.historical.get(def);
        if (grounds) {
            this.rules.push({ kind: 'ground', head: name, variables: [x], domain, condition: this.founded(read(x), grounds), at: def.at });
            return;
        }
        const plan = this.plans.get(def), condition = this.read(plan?.test ?? def.body, name, x, def, true);
        const written = plan && this.read(def.body, name, x, def, true);
        this.rules.push({ kind: 'definition', head: name, variables: [x], domain, condition, written, at: def.at });
        if (written) this.checks.push({ code: 'membership-contradicts-definition', name, variables: [x], domain, condition: iff(this.is(x, name), written), at: def.at });
    }

    private witnessed({ ground, left, right }: MaterialPath, x: Variable, y: Variable): Formula {
        const w = this.variable(ground);
        return some(w, and(this.is(w, ground), link(left, read(w), read(x)), link(right, read(w), read(y))));
    }

    /** The variables for the two ends of an association. */
    private ends(slot: Slot): [Variable, Variable] {
        const def = slot.predicate, own = (name: string | undefined, type: string) => this.variable(type, name && /^\w+$/.test(name) && name !== 'self' ? name : undefined);
        return [own(def?.parameter, slot.owner), own(def?.second, slot.target)];
    }

    private defineRelation(slot: Slot): void {
        const [x, y] = this.ends(slot), at = slot.predicate?.at ?? this.schema.vocabulary.location(slot.relation!);
        const rule = (kind: Rule['kind'], condition: Formula, domain = and(this.at(slot.inverse!, x), this.at(slot, y))) =>
            this.rules.push({ kind, head: slot, variables: [x, y], domain: Existence.of(this.schema).lapses(slot) ? and(domain, this.goesOn(x, slot.owner), this.goesOn(y, slot.target)) : domain, condition, at });
        if (slot.predicate) {
            const def = slot.predicate;
            if (def.end) {
                const end = def.parameter === 'self' ? slot : slot.inverse!, [owner, value] = end === slot ? [x, y] : [y, x];
                const condition = this.resolver.member(read(value), def.end, this.within(end.owner, owner, def.helpers), this.schema.expects(end.target));
                // The values of a datatype are those that the equation gives.
                return void rule('definition', condition, and(this.at(end.inverse!, owner), end.kind === 'entity' ? this.at(end, value) : TRUE));
            }
            const path = (name?: string) => name && name !== 'self' ? '?' + name : 'self';
            const [first, second] = [path(def.parameter), path(def.second)];
            this.resolver.bind(first, read(x));
            this.resolver.bind(second, read(y));
            const bindings = new Map([[def.parameter!, this.evaluated.typical(slot.owner, first)], [def.second!, this.evaluated.typical(slot.target, second)]]);
            return void rule('definition', this.resolver.formula(def.body, this.evaluated.place({ self: bindings.get('self'), bindings, helpers: def.helpers })));
        }
        if (slot.relation!.stereotype === 'instantiation') {
            // The values that a type of datatypes classifies are in no state.
            if (!this.schema.classes.has(slot.owner)) return;
            const candidates = [...this.schema.definitions.keys()].filter(t => this.evaluated.possible(t, slot.target));
            rule('instantiation', { op: 'classified', of: read(x), type: read(y), candidates });
        } else if (slot.material) rule('ground', this.witnessed(slot.material, x, y));
        else if (slot.cover) rule('cover', or(...slot.cover.map(s => link(s, read(x), read(y)))), TRUE);
    }

    private defineAttribute(slot: Slot, def: Definition): void {
        const x = this.variable(slot.owner), v = this.resolver.fresh(slot.name!, slot.kind);
        this.rules.push({ kind: 'definition', head: slot, variables: [x, v], domain: this.is(x, slot.owner),
            condition: this.resolver.member(read(v), def.body, this.within(slot.owner, x, def.helpers), this.schema.expects(slot.target)), at: def.at });
    }

    private axiom(to: Axiom[], code: string, name: string, at: Location, variables: Variable[], domain: Formula, condition: Formula, end?: string): void {
        const isTrivial = condition.op === 'and' && !condition.args.length;
        if (!isTrivial) to.push({ code, name, variables, domain, condition, at, ...end && { end } });
    }

    private specializations(): void {
        const { schema, typing } = this;
        for (const [name, lineage] of schema.lineage) {
            const parents = [...lineage].filter(t => t !== name && ![...lineage].some(other => other !== name && other !== t && schema.lineage.get(other)!.has(t)));
            for (const parent of parents) {
                const x = this.variable(name);
                this.axiom(typing, 'specialization', `${name} specializes ${parent}`, schema.placeOf(name), [x], this.is(x, name), this.is(x, parent));
            }
            // An ultimate sortal has a nature of its own, narrower than that of a category above it.
            const type = schema.classes.get(name)!, natures = parents.length && !isUltimateSortal(type.stereotype) ? undefined : possibleNaturesOf(type);
            if (!natures) continue;
            const x = this.variable(name);
            this.axiom(typing, 'nature', `${name} of ${[...natures].join(', ')}`, schema.placeOf(name), [x], this.is(x, name), this.natured(x, natures));
        }
        const others = [...schema.locations.keys()].filter(name => !schema.classes.has(name) && !schema.isValue(name));
        for (const name of schema.grouped.keys()) {
            const x = this.variable(name), literals = schema.literalsOf(name), is = (other: string) => compare('=', read(x), { op: 'entity', name: other });
            this.axiom(typing, literals ? 'literals' : 'values', name, schema.placeOf(name), [x], this.is(x, name), literals ? or(...literals.map(is)) : and(...others.map(other => not(is(other)))));
        }
    }

    /** The types that the nature of an entity keeps from having common instances, apart from its kind. */
    private incompatibilities(): void {
        const { classes, lineage } = this.schema, roots = [...classes].filter(([name]) => lineage.get(name)!.size === 1);
        for (const [i, [name, type]] of roots.entries()) {
            const others = roots.slice(i + 1).filter(([, other]) => !(isUltimateSortal(type.stereotype) && isUltimateSortal(other.stereotype)) && naturesExclude(type, other));
            const x = this.variable(name);
            if (others.length) this.axiom(this.checks, 'incompatible-classifications', name, this.schema.placeOf(name), [x], this.is(x, name), and(...others.map(([other]) => not(this.is(x, other)))));
        }
    }

    private sets(): void {
        const { schema, checks } = this;
        for (const { at, name, general, specifics, disjoint, complete, enumerated, categorizer } of schema.groups) {
            const x = this.variable(general);
            const pairs = specifics.flatMap((a, i) => specifics.slice(i + 1).map(b => not(and(this.is(x, a), this.is(x, b)))));
            if (disjoint && pairs.length) this.axiom(checks, 'disjointness-violated', name, at, [x], this.is(x, general), and(...pairs));
            if (complete) this.axiom(checks, 'coverage-violated', name, at, [x], this.is(x, general), or(...specifics.map(t => this.is(x, t))));
            if (!enumerated || !categorizer) continue;
            const t = this.variable(categorizer);
            this.axiom(checks, 'categorizer-enumeration-violated', name, at, [t], this.is(t, categorizer), or(...specifics.map(s => compare('=', read(t), { op: 'entity', name: s }))));
        }
        for (const { name, general, specifics, disjoint, complete } of schema.relationGroups) {
            const [x, y] = this.ends(general), at = schema.vocabulary.location(general.relation!), links = specifics.map(s => link(s, read(x), read(y)));
            const pairs = links.flatMap((a, i) => links.slice(i + 1).map(b => not(and(a, b))));
            if (disjoint && pairs.length) this.axiom(checks, 'disjointness-violated', name, at, [x, y], link(general, read(x), read(y)), and(...pairs));
            if (complete) this.axiom(checks, 'coverage-violated', name, at, [x, y], link(general, read(x), read(y)), or(...links));
        }
    }

    /** Whether something can be at an end that no longer exists. A state says what has ceased to. */
    private mayBeFormer(end: Slot): boolean {
        return (!this.isState || this.population.former.size > 0) && Existence.of(this.schema).mayLeadToFormer(end);
    }

    /** What is at an end: an instance of its type or, after a past event, something that no longer exists. */
    private at(end: Slot, x: Variable): Formula {
        return this.mayBeFormer(end) ? or(this.is(x, end.target), this.isFormer(x)) : this.is(x, end.target);
    }

    /** What no longer exists is an instance of nothing. */
    private isFormer(x: Variable): Formula {
        const { classes, lineage } = this.schema;
        return and(...[...classes.keys()].filter(name => lineage.get(name)!.size === 1 && this.schema.acceptsLevel(name, false)).map(name => not(this.is(x, name))));
    }

    /** Whether something is no completed process, if an instance of the type can be one. */
    private goesOn(x: Variable, type: string): Formula {
        const existence = Existence.of(this.schema), ends = this.isState && !this.population.completed.size ? [] : existence.completionsOf(type);
        if (!ends.length) return TRUE;
        const isComplete = or(...ends.map(end => { const value = this.resolver.fresh(end.name!, end.kind); return some(value, link(end, read(x), read(value))); }));
        return existence.isProcess(type) ? not(isComplete) : or(not(this.natured(x, ['processes'])), not(isComplete));
    }

    /** What holds of a process only while it goes on. Everything else that is said of it stays. */
    private completions(): void {
        const { schema, checks } = this, existence = Existence.of(schema);
        for (const slot of [...schema.slots.filter(s => !s.relation), ...schema.relations]) {
            if (!schema.classes.has(slot.owner) || !existence.lapses(slot) || slot.relation && slot.defined) continue;
            const [x, y] = slot.relation ? this.ends(slot) : [this.variable(slot.owner), this.resolver.fresh(slot.name!, slot.kind)];
            // It is a rule about the process, so it has the name of the end that the process has.
            const own = slot.relation && !existence.completionsOf(slot.owner).length ? slot.inverse! : slot;
            this.axiom(checks, 'fact-after-end', nameOf(schema, own), schema.vocabulary.location(slot.relation ?? slot.declarations[0]), [x, y], link(slot, read(x), read(y)),
                and(this.goesOn(x, slot.owner), slot.kind === 'entity' && slot.relation ? this.goesOn(y, slot.target) : TRUE));
        }
    }

    /** How many values something has. */
    private counted(slot: Slot, x: Variable, lower = slot.bounds.lower): Formula {
        const value = this.resolver.fresh(slot.name ?? slot.target.slice(slot.target.lastIndexOf('.') + 1).toLowerCase(), slot.kind), has = link(slot, read(x), read(value)), { upper } = slot.bounds;
        const count: Term = { op: 'count', variable: value, body: has }, least = lower === 1 ? some(value, has) : lower ? compare('>=', count, number(lower)) : TRUE;
        return and(least, upper === Infinity ? TRUE : upper ? compare('<=', count, number(upper)) : not(some(value, has)));
    }

    /**
     * What a value for `@end` says, and what is left of something that a link
     * to a past event still leads to. Only a state can say that something has
     * ceased to exist, and it does so with such a value.
     */
    private departures(): void {
        const { schema, typing, checks } = this, existence = Existence.of(schema), at = (slot: Slot) => schema.vocabulary.location(slot.relation ?? slot.declarations[0]);
        const given = (slot: Slot, x: Variable) => { const value = this.resolver.fresh(slot.name ?? 'value', slot.kind); return some(value, link(slot, read(x), read(value))); };
        const over = (slot: Slot, x: Variable) => {
            const staying = existence.persistingNatures(slot.owner);
            return and(given(slot, x), ...staying.length ? [not(this.natured(x, staying))] : []);
        };
        for (const slot of existence.ends) {
            const x = this.variable(slot.owner);
            this.axiom(typing, 'end', nameOf(schema, slot), at(slot), [x], over(slot, x), this.isFormer(x));
        }
        if (this.isState && !this.population.former.size) return;
        const ends = existence.formerEnds, reached = (end: Slot, y: Variable) => { const x = this.variable(end.owner); return some(x, link(end, read(x), read(y))); };
        for (const slot of schema.slots) if (schema.classes.has(slot.owner) && existence.outlasts(slot)) {
            if (!slot.relation && existence.mayBeOfFormer(slot)) {
                const x = this.variable(slot.owner), value = this.resolver.fresh(slot.name!, slot.kind);
                this.axiom(typing, 'owner', nameOf(schema, slot), at(slot), [x, value], link(slot, read(x), read(value)), or(this.is(x, slot.owner), this.isFormer(x)));
            }
            // It may have been of a type that needs a value, or not.
            const x = this.variable(slot.owner), was = (type: string) => schema.lineageOf(type).has(slot.owner);
            const wanting = [...[...existence.ends].filter(end => was(end.owner)).map(end => over(end, x)), ...ends.filter(end => was(end.target)).map(end => and(reached(end, x), this.isFormer(x)))];
            const state = (domain: Formula, lower: number) => this.axiom(checks, 'multiplicity-violated', `${nameOf(schema, slot)} ${slot.label}`, at(slot), [x], domain, this.counted(slot, x, lower), slot.name ? undefined : slot.target);
            if (wanting.length && slot.bounds.lower) state(or(...wanting), slot.bounds.lower);
            if (existence.mayBeOfFormer(slot) && slot.bounds.upper !== Infinity) state(and(given(slot, x), this.isFormer(x)), 0);
        }
        for (const [i, end] of ends.entries()) {
            const [x, y] = [this.variable(end.owner), this.variable(end.target)];
            this.axiom(typing, 'ended', nameOf(schema, end), at(end), [x, y], and(link(end, read(x), read(y)), this.isFormer(y)), or(...existence.endsOf(end.target).map(slot => given(slot, y))));
            for (const other of ends.slice(i + 1)) if (!existence.canShare(end.target, other.target)) this.axiom(typing, 'apart', `${nameOf(schema, end)} and ${nameOf(schema, other)}`, at(end), [y], reached(end, y), not(reached(other, y)));
        }
    }

    private associations(): void {
        const { schema, checks, typing } = this;
        for (const slot of schema.relations) {
            const [x, y] = this.ends(slot), pair = link(slot, read(x), read(y)), at = schema.vocabulary.location(slot.relation!), name = nameOf(schema, slot);
            // A settled link in a history can outlive its participant. This
            // implication belongs to the standalone theory alone.
            this.axiom(typing, 'endpoint', name, at, [x, y], pair, and(this.at(slot.inverse!, x), this.at(slot, y)));
            for (const specific of slot.specifics) {
                // An ordinary link is also one of each ordinary relation above it, where a computed one has to be found there.
                const [a, b] = this.ends(specific), isOrdinary = !slot.defined && !specific.defined;
                this.axiom(isOrdinary ? typing : checks, 'subsets-violated', `${nameOf(schema, specific)} in ${name}`, schema.vocabulary.location(specific.relation!), [a, b],
                    link(specific, read(a), read(b)), link(slot, read(a), read(b)));
            }
            if (slot.witnesses) this.axiom(checks, 'definition-exceeds-ground', name, slot.predicate?.at ?? at, [x, y], pair, or(...slot.witnesses.map(path => this.witnessed(path, x, y))));
        }
        for (const [def, grounds] of schema.founded) {
            const x = this.variable(def.name);
            this.axiom(checks, 'definition-exceeds-ground', def.name, def.at, [x], this.is(x, def.name), this.founded(read(x), grounds));
        }
        for (const slot of schema.refinements) {
            if (schema.admitsAll(slot) || schema.isDatatype(slot.owner)) continue;
            const x = this.variable(slot.owner), value = this.resolver.fresh(slot.name!, slot.kind);
            this.axiom(checks, 'refined-type-violated', `${nameOf(schema, slot)}: ${slot.target}`, schema.vocabulary.location(slot.declarations[0]), [x, value],
                and(this.is(x, slot.owner), link(slot, read(x), read(value))), this.is(value, slot.target));
        }
        for (const slot of [...schema.slots, ...schema.refinements.filter(s => schema.restricts(s))]) {
            const { bounds, redefines, relation } = slot, x = this.variable(slot.owner), at = relation ? schema.vocabulary.location(relation) : schema.vocabulary.location(slot.declarations[0]);
            if (redefines) {
                const y = this.variable(slot.target);
                this.axiom(checks, 'redefinition-violated', nameOf(schema, slot), at, [x, y], and(this.is(x, slot.owner), link(redefines, read(x), read(y))), link(slot, read(x), read(y)));
            }
            // A value of a datatype exists whether or not anything has it, so none is counted for unless it is in use.
            const isValue = schema.isDatatype(slot.owner), below = relation && !isValue ? schema.valuesBelow(slot.owner).filter(t => schema.grouped.has(t)) : [];
            const isCounted = !isValue && (schema.classes.has(slot.owner) || !!relation);
            if (!isCounted && !relation) continue;
            const condition = this.counted(slot, x, !isCounted && bounds.lower === 1 ? 0 : bounds.lower), other = this.variable(slot.target);
            const isUsed = some(other, link(slot, read(x), read(other))), counted = and(this.is(x, slot.owner), ...below.map(t => not(this.is(x, t))),
                // A minimum asks nothing of a completed process if what it counts is over with it, and there is no value to be too many.
                bounds.lower && Existence.of(schema).lapses(slot) ? this.goesOn(x, slot.owner) : TRUE);
            const domain = !isCounted ? isUsed : below.length ? or(counted, isUsed) : counted;
            this.axiom(checks, 'multiplicity-violated', `${nameOf(schema, slot)} ${slot.label}`, at, [x], domain, condition, slot.name ? undefined : slot.target);
        }
    }

    /** What UFO says of every individual, for the evaluator as for a prover. */
    private commitments(): void {
        const { schema, checks } = this, known = Commitments.of(schema), at = (slot: Slot) => schema.vocabulary.location(slot.relation ?? slot.declarations[0]);
        for (const { type, slots } of known.bindings) {
            const x = this.variable(type), two = slots.flatMap((s, i) => slots.slice(i).flatMap(t => {
                if (s === t && s.bounds.upper < 2) return [];
                const [a, b] = [this.variable(s.target), this.variable(t.target)];
                return [some(a, and(link(s, read(x), read(a)), some(b, and(link(t, read(x), read(b)), compare('!=', read(a), read(b))))))];
            }));
            this.axiom(checks, 'relator-binds-one', `${type} binds at least two individuals`, schema.placeOf(type), [x], this.is(x, type), or(...two));
        }
        for (const { slot, bearers } of known.dependences) {
            const [x, y] = [this.variable(slot.owner), this.variable(slot.target)];
            this.axiom(checks, 'depends-on-bearer', `${nameOf(schema, slot)} is not the bearer`, at(slot), [x, y], link(slot, read(x), read(y)), and(...bearers.map(b => not(link(b, read(x), read(y))))));
        }
        for (const hierarchy of HIERARCHIES) {
            const slots = known.steps(hierarchy), x = this.resolver.fresh('x', 'entity');
            if (slots.length) this.axiom(checks, hierarchy.code, hierarchy.name, { source: 'ontology', line: 1, column: 1 }, [x], { op: 'reach', slots, left: read(x), right: read(x) }, FALSE);
        }
        for (const order of known.orders) {
            const { code, link: step, earlier, later } = order, x = this.variable(step?.owner ?? earlier.slot.owner), y = step && this.variable(step.target);
            const [a, b] = [earlier, later].map(({ slot }) => this.resolver.fresh(slot.name!, slot.kind)), of = (isLinked: boolean) => read(isLinked ? y! : x);
            this.axiom(checks, code, nameOfOrder(order, s => nameOf(schema, s)), at(step ?? earlier.slot), [x, ...y ? [y] : [], a, b],
                and(...step ? [link(step, read(x), read(y!))] : [], link(earlier.slot, of(earlier.isLinked), read(a)), link(later.slot, of(later.isLinked), read(b))), compare('<=', read(a), read(b)));
        }
    }

    private uniqueness(): void {
        for (const slot of this.schema.uniques) this.unique(this.checks, 'unique-violated', `${nameOf(this.schema, slot)} is unique`, this.schema.vocabulary.location(slot.declarations[0]), slot.owner, [slot]);
    }

    /** Two variables at the front, for the same reason that a pair of instances is what violates it. */
    private unique(to: Axiom[], code: string, name: string, at: Location, owner: string, slots: readonly Slot[]): void {
        const [x, y] = [this.variable(owner), this.variable(owner)];
        this.axiom(to, code, name, at, [x, y], and(this.is(x, owner), this.is(y, owner), compare('!=', read(x), read(y))), not(and(...slots.map(slot => {
            const value = this.resolver.fresh(slot.name!, slot.kind);
            return some(value, and(link(slot, read(x), read(value)), link(slot, read(y), read(value))));
        }))));
    }

    private conditions(to: Axiom[], definitions: readonly Definition[], code: string): void {
        for (const def of definitions) {
            const { owner, name, at, body, helpers } = def, slots = this.schema.properties.get(def);
            if (slots && body.op === 'unique') this.unique(to, code, name, at, owner!, slots);
            else if (owner) {
                const x = this.variable(owner);
                this.axiom(to, code, name, at, [x], this.is(x, owner), this.read(body, owner, x, def));
            } else this.axiom(to, code, name, at, [], TRUE, this.resolver.formula(body, this.evaluated.place({ helpers })));
        }
    }
}
