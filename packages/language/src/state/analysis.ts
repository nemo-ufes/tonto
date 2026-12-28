import { classifiesOnly, classifiesTypes, possibleNaturesOf } from '../utils/nature-reasoning.js';
import { getDirectGeneralizations } from '../utils/generalizations.js';
import { isParthood, wholeEndOf } from '../utils/relations.js';
import { hasImmutableInstances, ordinaryEndRestriction } from '../validation/relation-nature-checks.js';
import { isRigid } from '../validation/stereotype-model.js';
import { atom, Expander, isFresh, mentions, named } from './expand.js';
import { classesOf, guarantees, intersection, kindOf, type Facts, type Kind, type Receiver, type Scope } from './expressions.js';
import { defaulted, single, stepped, united, type Bounds } from './intervals.js';
import { Existence } from './existence.js';
import type { Schema, Slot } from './schema.js';
import { navigation, StateError, type Definition, type Expression, type Location } from './syntax.js';

/**
 * How what an expression yields can change while its subject exists
 * (relational-extension.md, 8.7). A formula that is `growing` stays true once
 * it is true. A set that is `growing` loses nothing.
 */
export enum Change { Fixed, Growing, Mutable }

export interface Reading {
    change: Change;
    /** What makes it more than fixed. */
    because?: { at: Location; text: string };
}

export interface Interval extends Bounds {
    /** False where nothing is known, which is no evidence of an unbounded set. */
    known: boolean;
}

export interface Read {
    at: Location;
    label: string;
    change: Change;
    /** Whether it leaves the entity whose membership is being decided. */
    relational: boolean;
    /** The member that is read, unless types are. */
    slot?: Slot;
    /** Each type whose instances or classifications are read, with its supertypes. */
    types?: Set<string>[];
}

export interface Value extends Reading, Interval {
    kind: Kind;
    /** Whether a link to a past event leads here, which stays when these cease to exist. */
    outlived?: boolean;
    types: Receiver[];
    /** The entity itself, or what contributes to its character: its qualities and intrinsic modes, its parts and what constitutes it. */
    own: boolean;
    /** The type or individual that a name denotes. */
    named?: string;
}

export interface Context {
    variables: Map<string, Value>;
    reads: Read[];
    /** The types that the enclosing tests give to variables. */
    facts?: Facts;
}

export interface Partners extends Reading, Interval {}

/** Nothing is said about a definition that this module cannot type. The evaluator reports what is wrong with it. */
class Unknown extends Error {}

const fixed: Reading = { change: Change.Fixed };
const one: Interval = { ...single, known: true };
const any: Interval = { lower: 0, upper: Infinity, known: false };

const worst = (...readings: Reading[]): Reading =>
    readings.reduce(({ change, because }, r) => r.change > change ? { change: r.change, because: r.because } : { change, because }, fixed);

// Growth of what an operand yields says nothing about the result. `no E`
// lapses with the first value of E and `one E` with the second.
const still = (reading: Reading, at: Location, text: string): Reading => reading.change === Change.Growing
    ? { change: Change.Mutable, because: { at, text } } : { change: reading.change, because: reading.because };

type Hop = { slot: Slot; closure?: '+' | '*' } | { type: string };
interface Edge { from: string; to: string; hops: Hop[]; test: () => Reading }
interface Graph { edges: Edge[]; types: Map<string, string>; tests: (() => Reading)[]; variables: Map<string, Value>; facts?: Facts }

export class Analysis {
    private readonly expander: Expander;
    private readonly bodies = new Map<Definition, { body: Expression; names: Expression[] }>();
    private readonly changes = new Map<Slot | string, Reading>();
    private readonly equations = new Map<Slot, (Value & { reads: Read[] }) | undefined>();
    private readonly predicates = new Map<Slot, Reading & { reads: Read[] } | undefined>();
    private readonly names: Scope;
    private readonly makeup = new Set<Slot>();

    constructor(private readonly schema: Schema) {
        this.expander = new Expander(schema);
        for (const [relation, slot] of schema.orientations) {
            const whole = isParthood(relation) ? wholeEndOf(relation) : relation.stereotype === 'constitution' ? 'source' : undefined;
            if (whole) this.makeup.add(whole === 'source' ? slot : slot.inverse!);
        }
        // What is included in the parts is a part, whatever its own association says. The set grows as it is read.
        for (const end of this.makeup) for (const specific of schema.specificsOf(end)) this.makeup.add(specific);
        // An expanded body has no auxiliaries, and its variables have names
        // of their own. No more is needed to say what a test guarantees.
        const unknown = (): never => { throw new Unknown(); };
        this.names = {
            path: name => isFresh(name) ? '?' + name : name, isBound: isFresh, local: () => undefined,
            lineage: type => schema.lineageOf(type) ?? [], implied: () => [], kindOfType: name => schema.kindOfType(name), expects: of => schema.expects(of), sides: name => schema.sides(name).map(t => schema.expects(t)), datatype: unknown,
            identity: unknown, atom: unknown, declared: unknown, literal: unknown, hides: unknown, outranks: unknown, navigate: unknown, predicate: unknown,
            checkLevel: unknown, incompatibility: unknown, receiver: unknown, extension: unknown, guaranteed: unknown, typical: unknown, bind: unknown, define: unknown
        };
    }

    /** The context with what further tests guarantee. */
    private given<C extends { facts?: Facts }>(context: C, ...further: Iterable<string>[]): C {
        return { ...context, facts: new Set([...context.facts ?? [], ...further.flatMap(f => [...f])]) };
    }

    private refined(name: string, value: Value, facts: Facts = new Set()): Value {
        const tested = classesOf(this.names.path(name), facts).map(t => this.schema.receiverOf(t));
        return { ...value, types: tested.reduce((types, t) => intersection(types, [t]), value.types) };
    }

    /** What the condition of a type or an invariant reads, and whether it can lapse. Nothing if it cannot be typed. */
    condition(def: Definition): Reading & { reads: Read[] } | undefined {
        return this.attempt(() => {
            const { body, context } = this.opened(def);
            return { ...this.formula(body, context), reads: context.reads };
        });
    }

    /** The body of a type's definition or of an invariant, with what is known of its receiver. */
    opened(def: Definition): { body: Expression; context: Context; self?: string } {
        const { body, names: [self] } = this.expanded(def), type = def.kind === 'type' ? def.name : def.owner;
        return { body, context: { variables: new Map(type ? [[self.name!, { ...this.entity(type), own: true }]] : []), reads: [] }, ...type && { self: self.name! } };
    }

    /** The values that an equation gives to an attribute. */
    equation({ root: slot }: Slot): Value & { reads: Read[] } | undefined {
        if (this.equations.has(slot)) return this.equations.get(slot);
        // An equation that reads itself is a cycle, which is reported elsewhere.
        this.equations.set(slot, undefined);
        const result = this.attempt(() => {
            const { body, names: [self] } = this.expanded(slot.equation!);
            const context = { variables: new Map([[self.name!, { ...this.entity(slot.owner), own: true }]]), reads: [] };
            // An attribute can be Boolean, and then a formula gives its value.
            const value = slot.kind === 'boolean' && this.isFormula(body)
                ? { ...this.formula(body, context), ...one, kind: slot.kind, types: [], own: false } : this.value(body, context);
            return { ...value, reads: context.reads };
        });
        this.equations.set(slot, result);
        return result;
    }

    /** What the predicate of a relation reads, and whether it can lapse for two entities. */
    predicate(slot: Slot): Reading & { reads: Read[] } | undefined {
        const { forward } = slot;
        // One with an end defined by an equation has none.
        if (!forward.predicate) return undefined;
        if (this.predicates.has(forward)) return this.predicates.get(forward);
        // As for an equation, one that reads itself is reported elsewhere.
        this.predicates.set(forward, undefined);
        const result = this.attempt(() => {
            const { body, variables } = this.participants(forward);
            const context = { variables, reads: [] };
            return { ...this.formula(body, context), reads: context.reads };
        });
        this.predicates.set(forward, result);
        return result;
    }

    /** The partners that a definition gives to one entity at the other end of a relation. */
    partners(end: Slot): Partners | undefined {
        const slot = end.forward;
        return this.attempt(() => {
            if (slot.cover) return this.covered(end);
            if (slot.material) {
                const { ground, left, right } = slot.material;
                const [near, far] = end === slot ? [left, right] : [right, left];
                return this.follow(end.owner, [{ slot: near.inverse! }, { type: ground }, { slot: far }, { type: end.target }]);
            }
            if (!slot.predicate) return undefined;
            const { body, variables, names: [a, b] } = this.participants(slot);
            const [from, to] = end === slot ? [a, b] : [b, a];
            return this.reach(body, from.name!, to.name!, end, variables);
        });
    }

    /** Whether the instances of a type can leave it. */
    membership(type: string): Reading {
        if (!this.schema.classes.has(type)) return fixed;
        return this.remember(type, () => {
            const { stereotype } = this.schema.classes.get(type)!, def = this.schema.definitions.get(type);
            if (isRigid(stereotype)) return fixed;
            if (stereotype.startsWith('historicalRole')) return { change: Change.Growing };
            if (!def || def.body.op === 'historical') return { change: Change.Mutable };
            const supertypes = getDirectGeneralizations(this.schema.classes.get(type)!).map(p => this.membership(this.schema.vocabulary.key(p)));
            return worst(...supertypes, this.condition(def) ?? { change: Change.Mutable });
        });
    }

    /** Whether the values of a member can change. A flag settles it, whatever the definition says. */
    changeOf(slot: Slot): Reading {
        // The time of completion comes with it, and stays from then on.
        if (slot.constant) return Existence.of(this.schema).completions.has(slot.root) ? { change: Change.Growing } : fixed;
        const implied = slot.defined ? this.implied(slot) : this.presumed(slot);
        return slot.addOnly && implied.change === Change.Mutable ? { change: Change.Growing } : implied;
    }

    /** What holds of a member that has neither a flag nor a definition. */
    private presumed(slot: Slot): Reading {
        if (!slot.relation) return hasImmutableInstances(this.schema.classes.get(slot.owner)!) ? fixed : { change: Change.Mutable };
        // Two abstract individuals or completed events are related for good or not at all (TIME-15).
        const flag = ordinaryEndRestriction(slot.relation, slot === slot.forward ? 'target' : 'source');
        return { change: flag === 'const' ? Change.Fixed : flag ? Change.Growing : Change.Mutable };
    }

    /** What a definition alone says about how the values of a member change. */
    implied(slot: Slot): Reading {
        return this.remember(slot.root, () => (slot.relation ? this.partners(slot) ?? this.qualifying(slot) : this.equation(slot)) ?? { change: Change.Mutable });
    }

    /** The partners that a condition selects where it gives no path to them, as for the two ends of an edge. */
    private qualifying(end: Slot): Reading | undefined {
        const condition = this.predicate(end);
        return condition && this.schema.classes.has(end.target) ? worst(condition, this.extension(end.target)) : undefined;
    }

    // A definition in a cycle, which is reported elsewhere, gives no guarantee.
    private remember(key: Slot | string, read: () => Reading): Reading {
        let result = this.changes.get(key);
        if (!result) {
            this.changes.set(key, { change: Change.Mutable });
            const { change, because } = read();
            this.changes.set(key, result = { change, because });
        }
        return result;
    }

    /** Nothing, if this module cannot type what is read. */
    attempt<T>(read: () => T): T | undefined {
        try {
            return read();
        } catch (error) {
            if (error instanceof Unknown || error instanceof StateError) return undefined;
            throw error;
        }
    }

    /** The body without auxiliaries, and the names that its receiver or participants have in it. */
    expanded(def: Definition): { body: Expression; names: Expression[] } {
        let result = this.bodies.get(def);
        if (!result) {
            const names = def.kind === 'relation' ? [def.parameter!, def.second!] : ['self'];
            const fresh = names.map(() => atom(def.at, this.expander.fresh()));
            result = { names: fresh, body: this.expander.body(def, new Map(names.map((name, i) => [name, fresh[i]]))) };
            this.bodies.set(def, result);
        }
        return result;
    }

    private participants(slot: Slot) {
        const { body, names } = this.expanded(slot.predicate!);
        // Related to a value, an entity is the only one in the pair.
        const own = !this.isEntity(slot) || !this.isEntity(slot.inverse!);
        return { body, names, variables: new Map([slot.owner, slot.target].map((type, i) => [names[i].name!, { ...this.entity(type), own }])) };
    }

    /** A literal and a value of a datatype are no more than values here, even below a class. */
    private isEntity({ kind, target }: Slot): boolean {
        return kind === 'entity' && !this.schema.grouped.has(target);
    }

    /** Whether a member says something about other entities. An attribute and a relation to values do so only through a definition. */
    private isRelational(slot: Slot): boolean {
        if (this.isEntity(slot) || slot.relation && !this.isEntity(slot.inverse!)) return true;
        return slot.defined && (slot.relation ? this.predicate(slot) : this.equation(slot))?.reads.some(r => r.relational) !== false;
    }

    /**
     * Whether the values at an end contribute to the character of what has them. A car with a broken
     * engine is itself different, and the engine is not for being in a car, so the other way counts as relational.
     */
    private isIntrinsicTo(slot: Slot): boolean {
        return this.makeup.has(slot) || slot.relation?.stereotype === 'characterization' && slot !== slot.forward && this.isIntrinsic(slot.target);
    }

    private entity(type: string): Value {
        if (!this.schema.lineageOf(type)) throw new Unknown();
        return { ...one, ...fixed, kind: this.schema.kindOfType(type), types: [this.schema.receiverOf(type)], own: false };
    }

    private isFormula({ op }: Expression): boolean {
        return ['and', 'or', 'not', 'implies', 'iff', 'some', 'no', 'one', 'quantifier', 'predicate', '=', '!=', '<', '>', '<=', '>=', 'in', 'subsets', 'disjoint', 'unique', 'acyclic'].includes(op);
    }

    // A path other than a variable keeps its type whatever is tested, though
    // a narrower type can still be the only one with the member. Whether the
    // read is allowed there is for the evaluator to say.
    private member(at: Location, { types }: Value, name: string): Slot {
        if (name.startsWith(' end ')) return this.schema.slots[Number(name.slice(5))];
        const named = this.schema.slots.filter(s => s.name === name);
        const inherited = [...new Set(types.flatMap(r => this.schema.membersCalled(at, r.types, name)))];
        const narrower = named.filter(s => types.some(r => [...r.types].some(t => this.schema.lineageOf(s.owner).has(t))));
        const slot = this.schema.common(inherited.length ? inherited : narrower.length ? narrower : named);
        if (!slot) throw new Unknown();
        return slot;
    }

    value(expr: Expression, context: Context): Value {
        const { at, op, name, args } = expr;
        const datum = (kind: Kind, reading: Reading = fixed, interval: Interval = one): Value => ({ ...interval, ...reading, kind, types: [], own: false });
        if (op === 'atom') {
            const bound = context.variables.get(name!);
            if (bound) return this.refined(name!, bound, context.facts);
            const kind = kindOf(name!);
            if (kind !== 'entity') return datum(kind);
            const types = this.schema.lineage.get(name!) ? this.schema.receiver(new Set(), name) : { types: new Set<string>() };
            return { ...one, ...fixed, kind, types: [types], own: false, named: name };
        }
        if (op === '.') {
            const [{ op: first, name: type }] = args;
            if (first === 'atom' && !context.variables.has(type!) && this.schema.literalsOf(type!)?.includes(`${type}.${name}`)) return this.entity(type!);
            return this.step(at, this.value(args[0], context), name!, context, expr.closure);
        }
        if (op === 'filter') {
            const source = this.value(args[0], context);
            return { ...source, ...worst(source, this.classify(at, name!, source, context)), lower: 0,
                types: this.schema.lineageOf(name!) ? this.entity(name!).types : source.types };
        }
        if (op === 'datum') return this.datum(expr, context);
        if (op === 'comprehension') {
            const [{ type, names: [variable], values }] = expr.domains!;
            const { element, domain } = this.bind(type, values, at, context);
            context.variables.set(variable.text, element);
            const body = this.formula(args[0], context);
            const { types } = this.refined(variable.text, element, guarantees(args[0], this.names).whenTrue);
            return { ...domain, ...worst(domain, body), types, lower: 0 };
        }
        if (op === 'aggregate') {
            const domains = expr.domains!.map(({ type, values, names, at }) => {
                const { domain, element } = this.bind(type, values, at, context);
                for (const n of names) context.variables.set(n.text, element);
                return domain;
            });
            const body = this.value(args[0], context), said = { sum: 'the sum of them changes', min: 'the least of them changes', max: 'the greatest of them changes' }[name!]!;
            // Even a set that only grows gets another sum with each new value, and can get another least one.
            return datum(body.kind === 'empty' ? 'number' : body.kind, still(worst(...domains, body), at, said), { ...one, lower: name === 'sum' || domains.every(d => d.lower) ? 1 : 0 });
        }
        const values = args.map(arg => this.value(arg, context)), [left, right] = values;
        if (op === '#') return datum('number', still(left, at, 'a count of them changes'));
        if (op === 'set') {
            const kind = values.find(v => v.kind !== 'empty')?.kind ?? 'empty';
            return { kind, types: values.flatMap(v => v.types), own: false, ...worst(...values), known: values.every(v => v.known), ...united(values) };
        }
        // An unknown name can be applied to nothing at all.
        if (!left) throw new Unknown();
        const types = [...left.types, ...right?.types ?? []], own = values.every(v => v.own);
        if (op === 'else') {
            return { kind: left.kind === 'empty' ? right.kind : left.kind, types, own, known: left.known && right.known,
                ...worst(still(left, at, 'the default stops applying'), still(right, at, 'the default grows')), ...defaulted(left, right) };
        }
        if (op === '&') {
            const smaller = left.upper <= right.upper ? left : right;
            return { ...left, types: intersection(left.types, right.types), ...worst(left, right), own: left.own || right.own, lower: 0, upper: smaller.upper, known: smaller.known };
        }
        if (['*', '/'].includes(op) || !right || values.some(v => v.kind === 'number')) {
            if (!['+', '-', '*', '/'].includes(op)) throw new Unknown();
            const divisor = op === '/' && !(right.kind === 'number' && args[1].op === 'atom' && args[1].name !== '0') && !this.counts(args[1], right, context);
            const lower = values.every(v => v.lower) && !divisor ? 1 : 0;
            return datum('number', worst(...values.map(v => still(v, at, 'the result changes'))), { ...one, lower });
        }
        if (op === '-') return { ...left, ...worst(left, still(right, at, 'what it leaves out grows')), lower: 0 };
        if (op !== '+') throw new Unknown();
        return { kind: left.kind === 'empty' ? right.kind : left.kind, types, own, ...worst(left, right), known: left.known && right.known, ...united([left, right]) };
    }

    private datum({ at, name, attributes = [], args }: Expression, context: Context): Value {
        const type = this.entity(name!), [{ types }] = type.types;
        const readings = args.map((arg, i) => {
            if (this.isFormula(arg)) return this.formula(arg, context);
            const value = this.value(arg, context), [field] = attributes[i] ? this.schema.named(types, attributes[i].text) : [];
            if (field?.bounds.lower && !value.lower) type.lower = 0;
            return still(value, at, 'the value changes with its attributes');
        });
        return { ...type, ...worst(...readings) };
    }

    // `#items` is a divisor where there is always an item.
    private counts({ op, args }: Expression, _: Value, context: Context): boolean {
        return op === '#' && this.value(args[0], { ...context, reads: [] }).lower > 0;
    }

    private step(at: Location, source: Value, name: string, context: Context, closure?: '+' | '*'): Value {
        if (navigation.includes(name)) {
            const change = this.changeOfStep(name, source.types, source.named);
            context.reads.push({ at, label: name, change, relational: true, types: source.types.map(r => name !== 'types' && r.bases?.size ? r.bases : r.types) });
            const bases = source.types.map(r => r.bases ?? new Set<string>());
            return { ...any, ...worst(source, { change, because: { at, text: `"${name}" can change` } }), kind: 'entity', own: false,
                types: bases.map(b => name === 'instances' ? this.schema.receiver(b) : { types: new Set(), bases: b }) };
        }
        const slot = this.member(at, source, name), change = this.changeOf(slot), label = `${slot.owner}.${slot.name ?? slot.relation?.name ?? slot.target}`;
        const existence = Existence.of(this.schema), contributes = source.own && this.isIntrinsicTo(slot), relational = !source.own || !contributes && this.isRelational(slot);
        context.reads.push({ at, label, change: change.change, relational, slot });
        return {
            ...worst(source, { change: change.change, because: { at, text: `${label} can ${change.change === Change.Growing ? 'grow' : 'change'}` } }),
            // The city of an address belongs to whatever has the address.
            kind: slot.kind, own: contributes || source.own && !this.isEntity(slot), types: [this.schema.receiverOf(slot.target)], known: source.known,
            ...stepped(source, { lower: source.outlived && !existence.outlasts(slot) || existence.mayHaveLapsed(slot) ? 0 : this.schema.least(slot), upper: slot.bounds.upper }, closure),
            outlived: existence.mayLeadToFormer(slot)
        };
    }

    /** Whether what a built-in step yields can change. A type can gain a subtype and keeps its supertypes. */
    changeOfStep(name: string, from: readonly Receiver[], named?: string): Change {
        if (name === 'supertypes') return Change.Fixed;
        if (name === 'subtypes') return Change.Growing;
        if (name !== 'instances') return Change.Mutable;
        if (named && this.schema.classes.has(named)) return this.extension(named).change;
        // Some other type with these bases can be a role, which its instances
        // leave, unless nothing about them can change, as with events. In a
        // union the least lasting receiver decides.
        const lasting = (type: string) => hasImmutableInstances(this.schema.classes.get(type)!) ? this.extension(type).change : Change.Mutable;
        const each = from.map(r => Math.min(...[...r.bases ?? []].map(lasting), Change.Mutable));
        return each.length ? Math.max(...each) : Change.Mutable;
    }

    private isIntrinsic(type: string): boolean {
        const natures = possibleNaturesOf(this.schema.classes.get(type)!);
        return !!natures?.size && [...natures].every(n => n === 'qualities' || n === 'intrinsic-modes');
    }

    // Whatever is an instance of a rigid type leaves it only by ceasing to
    // exist. A completed event, a type and an abstract individual do not.
    private extension(type: string): Reading {
        const at = this.schema.locations.get(type)!, text = `${type}.instances can change`;
        const definition = this.schema.classes.get(type)!;
        if (!isRigid(definition.stereotype)) return { change: Change.Mutable, because: { at, text } };
        if (classifiesOnly(definition, 'abstract-individuals')) return fixed;
        const lasting = classifiesOnly(definition, 'events') || classifiesOnly(definition, 'types') && classifiesTypes(definition);
        return { change: lasting ? Change.Growing : Change.Mutable, because: { at, text } };
    }

    /** The values that a variable ranges over, and any one of them. */
    bind(type: string | undefined, values: Expression | undefined, at: Location, context: Context): { domain: Value; element: Value } {
        let domain: Value;
        const literals = type && this.schema.literalsOf(type);
        if (literals) domain = { ...this.entity(type), lower: literals.length, upper: literals.length, known: true };
        else if (type) {
            if (!this.schema.classes.has(type)) throw new Unknown();
            // The type is looked up first, as nobody has checked its name yet.
            const instances = this.entity(type), { change } = this.extension(type);
            context.reads.push({ at, label: `${type}.instances`, change, relational: true, types: [this.schema.lineage.get(type)!] });
            domain = { ...instances, ...any, change, because: { at, text: `${type}.instances can change` } };
        } else domain = this.value(values!, context);
        return { domain, element: { ...domain, ...one, ...fixed, because: undefined } };
    }

    private classify(at: Location, type: string, subject: Value, context: Context): Reading {
        const definition = this.schema.classes.get(type);
        if (this.schema.isStructured(type) || this.schema.grouped.has(type)) return fixed;
        if (!definition) {
            // A variable that stands for a type says nothing about which one.
            context.reads.push({ at, label: 'types', change: Change.Mutable, relational: true });
            return { change: Change.Mutable, because: { at, text: 'membership in an arbitrary type can lapse' } };
        }
        const { change } = this.membership(type);
        const intrinsic = isRigid(definition.stereotype) || ['phase', 'phaseMixin'].includes(definition.stereotype);
        context.reads.push({ at, label: type, change, relational: !subject.own || !intrinsic, types: [this.schema.lineage.get(type)!] });
        return { change, because: { at, text: `membership in ${type} can lapse` } };
    }

    formula(expr: Expression, context: Context): Reading {
        const { at, op, name, args } = expr;
        const read = (e: Expression, ...facts: Iterable<string>[]) => this.formula(e, facts.length ? this.given(context, ...facts) : context);
        switch (op) {
            // Each operand matters only where the other leaves the result open.
            case 'and': case 'or': case 'implies': {
                const [a, b] = args, [p, q] = args.map(arg => guarantees(arg, this.names));
                const left = read(a, op === 'and' ? q.whenTrue : q.whenFalse), right = read(b, op === 'or' ? p.whenFalse : p.whenTrue);
                // `A implies B` is `not A or B`.
                return worst(op === 'implies' ? still(left, at, 'the antecedent can become true') : left, right);
            }
            case 'not': return args[0].op === 'not' ? read(args[0].args[0]) : still(read(args[0]), at, 'the negation of what becomes true lapses');
            case 'iff': return worst(...args.map(arg => still(read(arg), at, 'one side can become true without the other')));
            case 'some': return this.value(args[0], context);
            case 'no': return still(this.value(args[0], context), at, '"no" lapses with the first value');
            case 'one': return still(this.value(args[0], context), at, '"one" lapses with the second value');
            case 'quantifier': {
                const domains = expr.domains!.map(({ type, values, names, at }) => {
                    const { domain, element } = this.bind(type, values, at, context);
                    for (const n of names) context.variables.set(n.text, element);
                    return domain;
                });
                const domain = worst(...domains), body = read(args[0]);
                if (name === 'some') return worst(domain, body);
                if (name === 'all') return worst(still(domain, at, '"all" can lapse with a new value'), body);
                return still(worst(domain, body), at, `"${name}" can lapse with a new value`);
            }
            case 'predicate': {
                const values = args.map(arg => this.value(arg, context));
                if (values.length === 1) return worst(values[0], this.classify(at, name!, values[0], context));
                if (values.length !== 2) throw new Unknown();
                const slot = this.schema.association(at, name!);
                // The pairs of an entity whose partners are fixed are fixed.
                const { change } = [slot, slot.inverse!].map(s => this.changeOf(s)).reduce((a, b) => b.change < a.change ? b : a);
                const sides = [slot.inverse!, slot], relational = ![slot, slot.inverse!].some((end, i) => values[i].own && this.isIntrinsicTo(end))
                    && (this.isRelational(sides.find(s => s.kind !== 'entity') ?? slot) || sides.some((s, i) => s.kind === 'entity' && !values[i].own));
                context.reads.push({ at, label: name!, change, relational, slot });
                return worst(...values, { change, because: { at, text: `${name} can change` } });
            }
            case 'in': {
                const [subject, set] = args;
                const step = set.op === '.' && !set.closure && set.args[0].op === 'atom' ? set : undefined;
                // Equivalent to `C(x)`, which reads one membership and not all.
                if (step?.name === 'instances' && this.schema.classes.has(step.args[0].name!)) {
                    const value = this.value(subject, context);
                    return worst(value, this.classify(at, step.args[0].name!, value, context));
                }
                if (step?.name === 'types' && subject.op === 'atom' && this.schema.classes.has(subject.name!)) {
                    const value = this.value(step.args[0], context);
                    return worst(value, this.classify(at, subject.name!, value, context));
                }
                return worst(this.value(subject, context), this.value(set, context));
            }
            case 'subsets': return worst(still(this.value(args[0], context), at, 'a new value need not be included'), this.value(args[1], context));
            case 'disjoint': return worst(...args.map(arg => still(this.value(arg, context), at, 'a new value can be on both sides')));
            case 'unique': case 'acyclic': return read(args[0]);
            case '=': case '!=': case '<': case '>': case '<=': case '>=':
                return worst(...args.map(arg => still(this.value(arg, context), at, `"${op}" can change with a new value`)));
            default: {
                if (op === 'atom' && ['true', 'false'].includes(name!)) return fixed;
                return still(this.value(expr, context), at, 'the value can change');
            }
        }
    }

    // One branch covers each instance of the general (relational-extension.md,
    // 8.4.2). Read backwards, several branches can reach the same partner.
    private covered(end: Slot): Partners {
        const branches = end.forward.cover!.map(b => end === end.forward ? b : b.inverse!);
        const own = branches.filter(b => b.redefines === end), used = own.length ? own : branches;
        const reading = worst(...used.map(b => this.changeOf(b)), ...used.map(b => {
            const { change } = this.membership(b.owner);
            return { change, because: { at: this.schema.placeOf(b.owner), text: `membership in ${b.owner} can lapse` } };
        }));
        const uppers = used.map(b => b.bounds.upper);
        return { ...reading, known: true, lower: own.length ? Math.min(...own.map(b => this.schema.least(b))) : 0,
            upper: own.length ? Math.max(...uppers) : uppers.reduce((a, b) => a + b, 0) };
    }

    /** Count what a sequence of steps reaches from one instance of a type (relational-extension.md, 8.4.1). */
    private follow(start: string, hops: Hop[], tests: Reading[] = []): Partners {
        let types = this.schema.lineageOf(start), lower = 1, upper = 1, reading: Reading = worst(...tests);
        for (const hop of hops) {
            if ('type' in hop) {
                if (types.has(hop.type)) continue;
                // What is reached can turn out to be of another type.
                lower = 0;
                types = new Set([...types, ...this.schema.lineageOf(hop.type)]);
                reading = worst(reading, { change: this.membership(hop.type).change,
                    because: { at: this.schema.placeOf(hop.type), text: `membership in ${hop.type} can lapse` } });
                continue;
            }
            const { slot, closure } = hop, { change } = this.changeOf(slot);
            const label = `${slot.owner}.${slot.name ?? slot.relation?.name ?? slot.target}`;
            reading = worst(reading, { change, because: { at: this.schema.placeOf(slot.owner), text: `${label} can ${change === Change.Growing ? 'grow' : 'change'}` } });
            // A minimum applies to the instances of the type that declares it.
            ({ lower, upper } = stepped({ lower, upper }, { lower: types.has(slot.owner) && !Existence.of(this.schema).mayHaveLapsed(slot) ? this.schema.least(slot) : 0, upper: slot.bounds.upper }, closure));
            types = this.schema.lineageOf(slot.target);
        }
        return { ...reading, lower: tests.length ? 0 : lower, upper, known: true };
    }

    /**
     * The partners of `from` that satisfy a predicate, where it amounts to
     * following links. `some x: Employment | x.employee = e and x.employer = o`
     * leads from `e` through its employments to their employers.
     */
    private reach(body: Expression, from: string, to: string, end: Slot, variables: Map<string, Value>): Partners | undefined {
        const start: Graph = { edges: [], tests: [], variables, types: new Map([[from, end.owner], [to, end.target]]) };
        const results = this.graphs(body, [start]).map((graph): Partners | undefined => {
            const path = this.path(graph.edges, from, to);
            if (path) {
                const rest = graph.edges.filter(e => !path.some(p => p.edge === e)).map(e => e.test());
                const hops = path.flatMap(({ edge, reverse }): Hop[] => {
                    const last = reverse ? edge.from : edge.to, type = graph.types.get(last);
                    return [...reverse ? this.invert(edge.hops)! : edge.hops, ...type ? [{ type }] : []];
                });
                const reached = new Set([from, ...path.flatMap(({ edge }) => [edge.from, edge.to])]);
                const apart = [...graph.types.keys()].filter(n => !reached.has(n)).map(n => this.extension(graph.types.get(n)!));
                return this.follow(end.owner, hops, [...rest, ...apart, ...graph.tests.map(test => test())]);
            }
            return undefined;
        });
        if (results.every(r => !!r)) {
            return { ...worst(...results), known: true, lower: Math.max(...results.map(r => r.lower)), upper: results.reduce((sum, r) => sum + r.upper, 0) };
        }
        // `runners = E` gives the set itself, even where no steps lead back.
        // A set that depends on the partner says only whether that one is in it.
        if (body.op !== 'in' || !named(body.args[0], to) || mentions(body.args[1], to)) return undefined;
        const value = this.value(body.args[1], { variables: new Map(variables), reads: [] });
        // Every literal that fits here at all is one of the enumeration.
        const typed = !['entity', 'data'].includes(end.kind) || value.types.every(r => r.types.has(end.target));
        return { change: value.change, because: value.because, known: value.known, upper: value.upper, lower: typed ? value.lower : 0 };
    }

    /** One graph of variables and the steps between them for each alternative. */
    private graphs(expr: Expression, starts: Graph[]): Graph[] {
        if (starts.length > 16) throw new Unknown();
        const { op, args, name } = expr;
        const extend = (add: (graph: Graph) => Graph[]) => starts.flatMap(add);
        const values = ({ variables, facts }: Graph): Context => ({ variables: new Map(variables), reads: [], facts });
        const test = () => extend(g => [{ ...g, tests: [...g.tests, () => this.formula(expr, values(g))] }]);
        if (op === 'and') {
            const facts = args.map(arg => guarantees(arg, this.names).whenTrue);
            return this.graphs(args[1], this.graphs(args[0], starts.map(g => this.given(g, ...facts))));
        }
        if (op === 'or') return args.flatMap(arg => this.graphs(arg, starts));
        if (op === 'quantifier' && name === 'some') {
            let next = starts;
            for (const { type, values: range, names, at } of expr.domains!) {
                if (names.length > 1 && range) return test();
                for (const { text } of names) next = next.flatMap(g => {
                    const variables = new Map(g.variables);
                    variables.set(text, this.bind(type, range, at, values(g)).element);
                    const graph = { ...g, variables };
                    if (type) return this.schema.classes.has(type) ? [{ ...graph, types: new Map([...g.types, [text, type]]) }] : [{ ...graph, tests: [...g.tests, () => fixed] }];
                    return this.link(graph, atom(at, text), range!) ?? [{ ...graph, tests: [...g.tests, () => this.value(range!, values(g))] }];
                });
            }
            return this.graphs(args[0], next);
        }
        if (op === 'in') return extend(g => this.link(g, args[0], args[1]) ?? [{ ...g, tests: [...g.tests, () => this.formula(expr, values(g))] }]);
        if (op === '=') {
            return extend(g => {
                const single = args.every(arg => this.value(arg, values(g)).upper === 1);
                return single && this.link(g, args[0], args[1]) || [{ ...g, tests: [...g.tests, () => this.formula(expr, values(g))] }];
            });
        }
        if (op === 'predicate' && args.length === 2 && args.every(a => a.op === 'atom')) {
            const slot = this.schema.association(expr.at, name!);
            return extend(g => args.every(a => g.variables.has(a.name!))
                ? [{ ...g, edges: [...g.edges, { from: args[0].name!, to: args[1].name!, hops: [{ slot }], test: () => this.formula(expr, values(g)) }] }]
                : [{ ...g, tests: [...g.tests, () => this.formula(expr, values(g))] }]);
        }
        return test();
    }

    /** `x in y.staff` leads from y to x. A set that is no path links nothing. */
    private link(graph: Graph, element: Expression, set: Expression): Graph[] | undefined {
        if (set.op === '+') {
            const branches = set.args.map(arg => this.link(graph, element, arg));
            return branches.every(b => !!b) ? branches.flat() : undefined;
        }
        const a = this.chain(set, graph), b = this.chain(element, graph);
        if (!a || !b) return undefined;
        const test = () => this.formula({ at: set.at, op: 'in', args: [element, set] }, { variables: new Map(graph.variables), reads: [], facts: graph.facts });
        // Where two paths meet, one of them is followed backwards.
        const back = this.invert(b.hops);
        return back && [{ ...graph, edges: [...graph.edges, { from: a.root, to: b.root, hops: [...a.hops, ...back], test }] }];
    }

    private chain(expr: Expression, graph: Graph): { root: string; hops: Hop[] } | undefined {
        const { op, name, args } = expr;
        if (op === 'atom') return graph.variables.has(name!) ? { root: name!, hops: [] } : undefined;
        if (op !== '.' && op !== 'filter' || op === '.' && navigation.includes(name!)) return undefined;
        const before = this.chain(args[0], graph);
        if (!before) return undefined;
        if (op === 'filter') return this.schema.classes.has(name!) ? { ...before, hops: [...before.hops, { type: name! }] } : undefined;
        const slot = this.member(expr.at, this.value(args[0], { variables: new Map(graph.variables), reads: [], facts: graph.facts }), name!);
        return slot.relation ? { ...before, hops: [...before.hops, { slot, closure: expr.closure }] } : undefined;
    }

    private invert(hops: Hop[]): Hop[] | undefined {
        // The source of a step has to be of the type that declares it.
        return [...hops].reverse().flatMap((hop): Hop[] => 'type' in hop ? [hop] : [{ slot: hop.slot.inverse!, closure: hop.closure }]);
    }

    private path(edges: Edge[], from: string, to: string, visited: string[] = [from]): { edge: Edge; reverse: boolean }[] | undefined {
        if (from === to) return [];
        for (const edge of edges) {
            for (const reverse of [false, true]) {
                const [a, b] = reverse ? [edge.to, edge.from] : [edge.from, edge.to];
                if (a !== from || visited.includes(b)) continue;
                const rest = this.path(edges, b, to, [...visited, b]);
                if (rest) return [{ edge, reverse }, ...rest];
            }
        }
        return undefined;
    }
}
