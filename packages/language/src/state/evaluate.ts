import { checkAuxiliary, collection, evaluate, formula, guarantees, kindOf, mismatch, operands, type Kind, rebase, render, strict, values, type Deferred, type Helper, type Lack, type Report, type Result, type Scope, type Values } from './expressions.js';
import { link, type Vocabulary } from './link.js';
import { Population } from './population.js';
import { Timeline } from './history.js';
import { historyDeclarations, type SimulationHistory } from './simulator.js';
import { Analysis, Change } from './analysis.js';
import { Checks } from './checks.js';
import { endpointPlans, type EndpointPlan } from './endpoints.js';
import { cannotShareInstances } from '../utils/disjointness.js';
import { getDirectGeneralizations } from '../utils/generalizations.js';
import { possibleNaturesOf } from '../utils/nature-reasoning.js';
import { isRigid } from '../validation/stereotype-model.js';
import { Notices, type Notify } from './notices.js';
import { Partitions } from './partitions.js';
import { navigation, Schema, type Founding, type Slot } from './schema.js';
import { emptyInput, fail, parseInput, parseQuery, StateError, type Auxiliary, type Definition, type Expression, type Helpers, type Input, type Location, type StateDiagnostic } from './syntax.js';

export interface AxiomDocument {
    source: string;
    text: string;
}

export interface StateRequest {
    ontology: string;
    /** The ontology file for resolving bundles, imports and workspace mappings. */
    ontologyPath?: string;
    state: string;
    /** A single anonymous document, or separately scoped documents with diagnostic labels. */
    axioms?: string | readonly AxiomDocument[];
    queries?: readonly string[];
}

export type AxiomRequest = Omit<StateRequest, 'state' | 'queries'>;

export interface HistoryRequest extends Omit<StateRequest, 'state'> {
    history: SimulationHistory;
    position: number;
}

export interface StateResult {
    diagnostics: StateDiagnostic[];
    warnings?: StateDiagnostic[];
    information?: StateDiagnostic[];
    hints?: StateDiagnostic[];
    answers: { query: string; result: string }[];
}

/** The names in an expression that a `let` could define. */
function mentioned({ op, name, args, domains = [] }: Expression, names = new Set<string>()): Set<string> {
    if (name && ['atom', 'predicate', 'filter'].includes(op)) names.add(name);
    for (const expr of [...args, ...domains.flatMap(d => d.values ?? [])]) mentioned(expr, names);
    return names;
}

/** The arithmetic whose missing operands leave a whole equation without a value. */
function* arithmetic(expr: Expression): Generator<Location> {
    if (!['+', '-', '*', '/'].includes(expr.op)) return;
    yield expr.at;
    for (const arg of expr.args) yield* arithmetic(arg);
}

const enumerate = (items: string[]) => items.length < 2 ? items.join() : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

// A variable may have the name of an individual, so mark its paths.
const variable = (name?: string) => name && name !== 'self' ? '?' + name : 'self';

/** Bound names. A `let` keeps the scope in which its expression is read. */
type Bindings = ReadonlyMap<string, Values | Deferred | Helper>;

interface Context {
    self?: Values;
    bindings?: ReadonlyMap<string, Values>;
    sites?: ReadonlyMap<string, Location>;
    helpers?: Helpers;
}

type Inspect = (at: Location, context: Omit<Context, 'bindings'>, subject?: Values) => void;

export interface ExpressionScope {
    locals: Map<string, Location>;
    members: Slot[];
    steps: string[];
}

/** Ask the static checker about an expression before it resolves the word
 * at the cursor. A missing word or a type error later in the file must
 * not discard the receiver and bindings already established here. */
export function expressionScope(model: Vocabulary, input: Input, cursor: Location): ExpressionScope | undefined {
    let result: ExpressionScope | undefined;
    try {
        const here = (at: Location) => at.line === cursor.line && at.column === cursor.column;
        const contains = (expr: Expression): boolean => here(expr.at) || expr.args.some(contains) ||
            !!expr.domains?.some(d => d.values && contains(d.values));
        // Other invariants cannot supply a type. A typo in one must not
        // prevent inspection of another. Retain all definitions and facts.
        const definitions = input.definitions.filter(d => d.kind !== 'invariant' || contains(d.body));
        const quiet = () => {};
        const schema = new Schema(model, emptyInput(), emptyInput(), [{ ...input, definitions }], quiet);
        const population = new Population(schema, input.facts);
        // The definition of a rigid type may read nothing that can change,
        // so do not propose what would be refused there.
        const analysis = new Analysis(schema);
        const [defined] = [...schema.definitions].find(([, d]) => contains(d.body)) ?? [];
        const rigid = !!defined && isRigid(schema.classes.get(defined)!.stereotype);
        const readable = (change: Change) => !rigid || change === Change.Fixed;
        const inspect: Inspect = (at, context, subject) => {
            if (result || !here(at)) return;
            const { self, sites, helpers } = context;
            const locals = new Map(sites);
            for (const helper of [...helpers?.document ?? [], ...helpers?.block?.auxiliaries ?? []]) locals.set(helper.name, helper.at);
            const receiver = subject ?? self;
            const members: Slot[] = [];
            const steps: string[] = [];
            if (receiver?.kind === 'entity' && receiver.alternatives.length) {
                // Every alternative must select the very same declaration.
                const types = receiver.alternatives.map(r => r.types);
                for (const slot of schema.slots) {
                    if (!slot.name || !types.every(t => t.has(slot.owner)) || !readable(analysis.changeOf(slot).change)) continue;
                    if (schema.slots.some(other => other !== slot && other.name === slot.name && types.some(t => t.has(other.owner)))) continue;
                    members.push(slot);
                }
                const classifier = receiver.alternatives.every(r => r.bases);
                steps.push(...navigation.filter(step => (step === 'types' || classifier) && readable(analysis.changeOfStep(step, receiver.alternatives, receiver.path))));
            }
            result = { locals, members, steps };
        };
        new Evaluator(schema, population, endpointPlans(schema), quiet, true, inspect).check();
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
    }
    return result;
}

class Evaluator {
    // Classifiers, attributes and both orientations of a relation share
    // one dependency stack, so a mixed cycle keeps every intervening read.
    private readonly active = new Map<Definition | Slot, string>();
    private readonly done = new Set<Definition>();
    private readonly built = new Set<Slot>();
    private readonly conditions = new Map<string, Set<string>>();
    private readonly identities = new WeakMap<object, number>();
    private identified = 0;
    private readonly axiom: Report;

    constructor(private readonly schema: Schema, private readonly population: Population,
        private readonly plans: Map<Definition, EndpointPlan>, private readonly notify: Notify, private readonly staticOnly = false,
        private readonly inspect?: Inspect) {
        this.axiom = this.reporting();
    }

    private reporting(defines?: string, problem: Report = strict): Report {
        return Object.assign(((...args) => problem(...args)) satisfies Report, { notify: this.notify, defines });
    }

    private enter(node: Definition | Slot, at: Location, label: string): void {
        if (this.active.has(node)) {
            const start = [...this.active.keys()].indexOf(node);
            const cycle = [...this.active.values()].slice(start);
            const expanded = [...this.active.keys()].slice(start).flatMap(n => 'body' in n ? this.plans.get(n)?.expanded ?? [] : []);
            const note = expanded.length ? ' Expanded helpers: ' + enumerate(expanded) + '.' : '';
            fail(at, 'definition-cycle', `Circular definition through ${[...cycle, label].join(' → ')}.${note}`);
        }
        this.active.set(node, label);
    }

    private candidates(owner: string): string[] {
        const parents = getDirectGeneralizations(this.schema.classes.get(owner)!);
        if (!parents.length) return this.ofNature(owner);
        const domains = parents.map(parent => new Set(this.instances(this.schema.vocabulary.key(parent))));
        return [...domains[0]].filter(x => domains.every(domain => domain.has(x)));
    }

    // A category without a supertype can take any entity of its natures.
    private ofNature(owner: string): string[] {
        const { classes } = this.schema;
        const natures = possibleNaturesOf(classes.get(owner)!);
        return [...this.population.types].filter(([entity, types]) => {
            if (this.population.history && !this.population.history.active(entity)) return false;
            if (!natures) return true;
            if (classes.has(entity)) return natures.has('types');
            const own = [...types].map(t => possibleNaturesOf(classes.get(t)!)).filter(n => !!n);
            return own.length > 0 && [...natures].some(n => own.every(o => o.has(n)));
        }).map(([entity]) => entity);
    }

    /** Whether some event supplies what the ground of a historical role asks for. */
    private isFounded(entity: string, grounds: Founding[]): boolean {
        return grounds.some(g => [...g.slot.read(entity)].some(event => this.population.has(event, g.event)));
    }

    private readGrounds(grounds: Founding[]): void {
        for (const { slot, event } of grounds) {
            this.computeRelation(slot);
            this.instances(event);
        }
    }

    private compute(def: Definition, owner: string, slot?: Slot): void {
        if (this.done.has(def)) return;
        this.enter(def, def.at, slot ? owner + '.' + def.name : def.name);
        const candidates = slot ? this.instances(owner) : this.candidates(owner);
        const plan = this.plans.get(def);
        const grounds = this.schema.historical.get(def);
        if (grounds) this.readGrounds(grounds);
        const absent = ({ reason }: Lack) => fail(def.at, 'mandatory-value-may-be-absent',
            `${slot!.owner}.${slot!.name} is ${slot!.label}, but its value may be absent, because ${reason}. ` +
            `Give a default with "else", or make ${slot!.name} optional.`);
        const whole = new Set(slot?.bounds.lower ? arithmetic(def.body) : []);
        const problem: Report = (at, code, message, lack) => lack && !lack.contingent && whole.has(at) ? absent(lack) : fail(at, code, message);
        // The guarded condition has names that nobody wrote. The original is
        // evaluated once the links are known.
        const report = plan ? problem : this.reporting(slot ? undefined : def.name, problem);
        // Resolve names and check the body even for an empty candidate domain.
        for (const entity of candidates.length ? candidates : [undefined]) {
            const self = this.self(owner, entity, 'self', !slot);
            if (grounds) {
                if (entity && this.isFounded(entity, grounds)) this.population.types.get(entity)!.add(owner);
                continue;
            }
            const value = this.run(plan?.test ?? def.body, { helpers: def.helpers, self }, report, slot?.kind);
            if (slot) {
                const set = typeof value === 'boolean' && slot.kind === 'boolean'
                    ? values('boolean', [String(value)], [], true) : collection(def.at, value);
                if (set.kind !== 'empty' && set.kind !== slot.kind) mismatch(def.at, `${slot.name} requires ${slot.target}.`);
                if (slot.bounds.lower && set.lack && !set.lack.contingent) absent(set.lack);
                if (entity) slot.data.set(entity, set.items);
            } else if (formula(def.at, value) && entity) {
                this.population.types.get(entity)!.add(owner);
            }
        }
        this.active.delete(def);
        this.done.add(def);
    }

    private instances(name: string): string[] {
        const def = this.schema.definitions.get(name);
        if (def) this.compute(def, name);
        // A static check visits each body once with its declared receiver.
        // Facts can resolve names without supplying a closed population.
        return this.staticOnly ? [] : this.population.instances(name);
    }

    private *pairs(slot: Slot): Iterable<[string, string]> {
        const left = this.instances(slot.owner), right = this.instances(slot.target);
        const domain = this.population.history?.settlingPairs(slot, this.population);
        if (domain) yield* domain;
        else for (const a of left) for (const b of right) yield [a, b];
    }

    private computeRelation(end: Slot): void {
        const slot = end.forward;
        if (this.built.has(slot)) return;
        this.enter(slot, slot.predicate?.at ?? this.schema.locations.get(slot.owner)!,
            slot.predicate?.name ?? slot.relation!.name ?? slot.name ?? slot.target);
        if (slot.predicate) {
            const def = slot.predicate;
            if (def.end) this.checkEnd(def, def.parameter === 'self' ? slot : slot.inverse!);
            // Check the expression once even if the product is empty.
            const test = (a?: string, b?: string) => {
                const bindings = new Map([[def.parameter!, this.self(slot.owner, a, variable(def.parameter))],
                    [def.second!, this.self(slot.target, b, variable(def.second))]]);
                const sites = this.inspect && new Map(def.participants?.map(p => [p.text, p]));
                const context = { self: bindings.get('self'), bindings, sites, helpers: def.helpers };
                const holds = formula(def.at, this.run(def.body, context, this.reporting(def.name)));
                if (holds && a && b) slot.link(a, b);
            };
            let tested = false;
            for (const [a, b] of this.pairs(slot)) {
                test(a, b);
                tested = true;
            }
            if (!tested) test();
        } else if (slot.relation!.stereotype === 'instantiation') {
            // Resolve both restrictions and the memberships they select
            // after their definitions. Approval can lapse while the event
            // and its format keep their rigid classifications.
            const sources = this.instances(slot.owner);
            for (const type of this.instances(slot.target)) {
                const def = this.schema.definitions.get(type);
                if (def) this.compute(def, type);
            }
            for (const x of sources) {
                for (const t of this.population.types.get(x)!) if (this.population.has(t, slot.target)) slot.link(x, t);
            }
        } else if (slot.material) {
            // Join at one instance of the named ground. A mediation may
            // reach a supertype of the participant in this declaration.
            const { ground, left, right } = slot.material;
            const sources = new Set(this.instances(slot.owner)), targets = new Set(this.instances(slot.target));
            this.computeRelation(left);
            this.computeRelation(right);
            for (const witness of this.instances(ground)) {
                for (const a of left.read(witness)) if (sources.has(a)) {
                    for (const b of right.read(witness)) if (targets.has(b)) slot.link(a, b);
                }
            }
        } else {
            if (slot.cover) {
                this.instances(slot.owner);
                this.instances(slot.target);
            }
            // A computed specific cannot populate an ordinary general.
            // Without a cover, check those inclusions independently (§2.11).
            const branches = slot.cover ?? (slot.defined ? [] : [...slot.specifics].filter(s => !s.defined));
            for (const branch of branches) {
                this.computeRelation(branch);
                for (const [x, ys] of branch.data) for (const y of ys) slot.link(x, y);
            }
        }
        this.active.delete(slot);
        this.built.add(slot);
    }

    // A predicate drops the pairs that the endpoint types exclude. An equation
    // says that two sets are equal, so its value must have the right type.
    private checkEnd(def: Definition, end: Slot): void {
        const value = collection(def.at, this.run(def.end!, { self: this.self(end.owner), helpers: def.helpers }));
        const typed = value.kind === 'entity' && value.alternatives.every(r => r.types.has(end.target));
        if (value.kind !== 'empty' && !typed) {
            mismatch(def.at, `${end.owner}.${end.name} requires ${end.target}. Restrict its value, as in "…[${end.target}]".`);
        }
    }

    private self(owner: string, entity?: string, path = 'self', candidate = false): Values {
        return { ...values('entity', entity ? [entity] : [], [this.schema.receiver(this.schema.lineage.get(owner)!)], true),
            path, candidate: candidate ? owner : undefined };
    }

    private isMember(types: Set<string>, name: string): boolean {
        return navigation.includes(name) || this.schema.slots.some(s => s.name === name && types.has(s.owner));
    }

    // The paths from `self` that the condition of a defined type tests for.
    private condition(type: string): Set<string> {
        let paths = this.conditions.get(type);
        if (!paths) {
            const def = this.schema.definitions.get(type);
            // Conditions that test each other's types are reported as a cycle
            // elsewhere. Here they only must not recur forever.
            this.conditions.set(type, new Set());
            paths = def ? guarantees(def.body, this.scope({ helpers: def.helpers, self: this.self(type) })).whenTrue : new Set();
            // A test of `self.loans` passes through `self`. Keeping that would
            // make `Borrower(x)` evidence that `x` is present, and two such
            // applications would vouch for each other.
            // Classifications of `self` are left to its declared supertypes.
            paths = new Set([...paths].filter(p => !p.includes(': ') && !p.split(' | ').includes('self')));
            this.conditions.set(type, paths);
        }
        return paths;
    }

    // Matched by name. An instance of two types with unrelated members of the
    // same name is the one case where the name could mean the other member.
    private implied(type: string): Set<string> {
        const lineage = this.schema.lineage.get(type) ?? new Set<string>();
        return new Set([...[...lineage].flatMap(t => [...this.condition(t)]),
            ...this.schema.slots.filter(s => s.name && lineage.has(s.owner) && this.schema.least(s) > 0).map(s => 'self.' + s.name)]);
    }

    // What the type of a variable already guarantees about paths from it.
    private guaranteed(value: Values): string[] {
        const [first = [], ...others] = value.alternatives.map(r =>
            [...r.types].filter(t => t !== value.candidate).flatMap(t => [...this.condition(t)]));
        return rebase(first.filter(p => others.every(o => o.includes(p))), value.path!);
    }

    private lackOf(subject: Values, slot: Slot, name: string): Values['lack'] {
        if (subject.lack && !subject.lack.contingent) return subject.lack;
        const tested = subject.alternatives.every(r => [...r.types].some(t => t !== subject.candidate && this.condition(t).has('self.' + name)));
        if (tested) return subject.lack;
        if (!this.schema.least(slot)) return { reason: `${slot.owner}.${name} is ${slot.label}` };
        return slot.owner === subject.candidate
            ? { reason: `a candidate for ${slot.owner} need not have ${name} yet` } : subject.lack;
    }

    // A type can qualify for a higher-order role through its ordinary
    // supertypes before the role's own condition has been evaluated.
    private possibleReceiver(type: string, classifier: string): boolean {
        if (this.population.has(type, classifier)) return true;
        if (!this.schema.definitions.has(classifier)) return false;
        return getDirectGeneralizations(this.schema.classes.get(classifier)!).every(p => this.possibleReceiver(type, this.schema.vocabulary.key(p)));
    }

    private navigate(at: Location, subject: Values, name: string, closure?: '+' | '*'): Values {
        if (subject.kind !== 'entity') mismatch(at, `${name} requires an entity.`);
        if (closure) {
            const result = this.navigate(at, subject, name);
            if (!navigation.includes(name)) this.repeat(at, subject, name, closure, result);
            result.single = false;
            // Further steps reach the types of these types.
            result.instances = undefined;
            // Specialization is already transitive. For instantiation,
            // every new member of the set is another step to explore.
            if (name === 'instances' || name === 'types') {
                for (const x of result.items) {
                    if (!this.schema.classes.has(x)) continue;
                    const next = name === 'instances' ? this.instances(x) : this.population.types.get(x)!;
                    for (const item of next) result.items.add(item);
                }
                if (name === 'instances') result.alternatives = [{ types: new Set() }];
            }
            if (closure === '*') {
                for (const x of subject.items) result.items.add(x);
                result.alternatives.push(...subject.alternatives);
                result.lack = subject.lack;
            }
            return result;
        }
        const receivers = [...subject.items];
        if (name === 'types') {
            // The types of an unrelated individual cannot depend on the
            // role being computed. Use static alternatives even on empty paths.
            for (const [type, def] of this.schema.definitions) {
                const target = this.schema.classes.get(type)!;
                if (subject.alternatives.some(r => [...r.types].every(t =>
                    !cannotShareInstances(this.schema.classes.get(t)!, target)))) this.compute(def, type);
            }
            return { ...values('entity', receivers.flatMap(x => [...this.population.types.get(x)!]), [{ types: new Set(), bases: new Set() }]),
                instances: subject.named ? undefined : subject.alternatives, lack: subject.lack };
        }
        if (navigation.includes(name)) {
            const bases = subject.alternatives.map(r => r.bases ?? mismatch(at, `${name} requires classifiers.`));
            const lack = { reason: `${name} may be empty` };
            if (name === 'instances') {
                // A filter or a binding may temporarily leave no actual
                // receivers. A defined type that can be selected still
                // contributes a dependency, including in an empty state.
                if (this.active.size && !this.schema.classes.has(subject.path ?? '')) {
                    for (const [type, def] of this.schema.definitions) {
                        if (subject.alternatives.some(r => r.types.size && [...r.types].every(t => this.possibleReceiver(type, t)))) {
                            this.compute(def, type);
                        }
                    }
                }
                return { ...values('entity', receivers.flatMap(x => this.instances(x)), bases.map(b => this.schema.receiver(b))), extension: true, lack };
            }
            const visible = (x: string) => !this.population.history || this.population.history.active(x);
            const classes = [...this.schema.classes.keys()].filter(visible);
            return { ...values('entity', receivers.filter(visible).flatMap(x => classes.filter(y => x !== y &&
                (name === 'supertypes' ? this.schema.lineage.get(x)!.has(y) : this.schema.lineage.get(y)!.has(x)))),
                bases.map(b => ({ types: new Set(), bases: name === 'subtypes' ? b : new Set() }))), lack };
        }
        for (const { types, bases = [], former = [] } of subject.alternatives) {
            const general = [...bases].find(b => this.isMember(this.schema.lineage.get(b)!, name));
            if (general && !this.isMember(new Set([...types, ...former]), name)) fail(at, 'member-navigated-from-classifier',
                `${name} belongs to the instances of ${general} and not to the type itself. Write ${subject.path ?? '…'}.instances.${name}.`);
        }
        const members = new Set(subject.alternatives.map(r => this.schema.member(at, r.types, name, r.former)));
        const [slot] = members;
        if (members.size !== 1) fail(at, 'navigation-end-unresolved', `Expected one declaration of ${name} across receiver alternatives.`);
        if (slot.equation) this.compute(slot.equation, slot.owner, slot);
        if (slot.relation) this.computeRelation(slot);
        const items = receivers.flatMap(x => [...slot.read(x)]);
        const alternatives = slot.relation ? [this.schema.receiver(this.schema.lineage.get(slot.target)!)] : [];
        return { ...values(slot.kind, items, alternatives, subject.single && slot.bounds.upper === 1), lack: this.lackOf(subject, slot, name),
            given: slot.bounds.lower ? `${slot.owner}.${name} is ${slot.label}` : this.schema.least(slot) ? 'every specific of a complete set has one' : 'the definition of its type tests for one' };
    }

    // Add what further steps reach to the result of the first one (§9.3).
    private repeat(at: Location, subject: Values, name: string, closure: string, result: Values): void {
        const [slot] = subject.alternatives.map(r => this.schema.member(at, r.types, name, r.former));
        this.schema.requireRepeatable(at, slot, ` For an operation on two values, put a space before "${closure}".`);
        for (const x of result.items) for (const y of slot.read(x)) result.items.add(y);
    }

    // A classifier with no base may still be applied. Reject only a
    // known level conflict, including in a binding with no current values.
    private checkLevel(at: Location, name: string, argument: Values, types: Iterable<string>): void {
        for (const type of types) {
            const classifiers = this.schema.acceptsLevel(type, true);
            const individuals = this.schema.acceptsLevel(type, false);
            if (classifiers && individuals) continue;
            for (const receiver of argument.alternatives) {
                if ((!classifiers && receiver.bases) ||
                    (!individuals && [...receiver.types].some(t => !this.schema.acceptsLevel(t, true)))) {
                    mismatch(at, `${type} classifies only ${classifiers ? 'types' : 'individuals'}. Check the argument of ${name}.`);
                }
            }
            for (const item of argument.items) {
                if (this.schema.classes.has(item) ? !classifiers : !individuals) mismatch(at, `${type} cannot classify ${item} at this level.`);
            }
        }
    }

    private checkArgument(at: Location, name: string, argument: Values, type: string): void {
        const types = this.schema.lineage.get(type)!;
        this.checkLevel(at, name, argument, types);
        const reason = this.schema.incompatibility(argument.alternatives, [this.schema.receiver(types)], argument.named);
        if (reason) mismatch(at, `${name} never holds for this argument, since ${reason}.`);
    }

    private predicate(at: Location, name: string, args: Values[]): boolean {
        for (const arg of args) {
            if (arg.kind !== 'entity') mismatch(at, `${name} expects entities.`);
            if (!arg.single) fail(at, 'operand-may-be-multivalued', `${name} expects single arguments.`);
        }
        const [left, right] = args.map(a => [...a.items][0]);
        if (args.length === 1) {
            this.schema.classifier(at, name, 'predicate-unresolved');
            const { candidate } = args[0];
            // Without a supertype, candidates of every level are tried.
            if (left && candidate && this.schema.lineage.get(candidate)!.size === 1 &&
                !this.schema.acceptsLevel(name, this.schema.classes.has(left))) return false;
            this.checkArgument(at, name, args[0], name);
            const def = this.schema.definitions.get(name);
            if (def) this.compute(def, name);
            return this.population.has(left, name);
        }
        if (args.length !== 2) mismatch(at, 'Expected one or two arguments.');
        const slot = this.schema.association(at, name);
        this.checkArgument(at, name, args[0], slot.owner);
        this.checkArgument(at, name, args[1], slot.target);
        this.computeRelation(slot);
        return slot.read(left).has(right);
    }

    run(expr: Expression, context: Context = {}, report: Report = this.axiom, expected?: Kind): Result {
        return evaluate(expr, this.scope(context), this.present(context), report, expected);
    }

    private present({ self, bindings }: Context): Set<string> {
        return new Set([...self ? [self] : [], ...bindings?.values() ?? []].flatMap(value => this.guaranteed(value)));
    }

    private named(at: Location, name: string): Values {
        this.schema.entity(at, name, 'navigation-end-unresolved');
        const current = this.population.types.get(name)!;
        const receiver = this.population.history?.receiver(name, current) ?? this.schema.receiver(current, name);
        return { ...values('entity', [name], [receiver], true), path: name, named: true };
    }

    private scope({ self, sites, helpers, bindings = new Map() }: Omit<Context, 'bindings'> & { bindings?: Bindings }): Scope {
        const implicit = (name: string) => !!self && !bindings.has(name) && name !== 'self' &&
            this.isMember(self.alternatives[0].types, name);
        // A block adds its own auxiliaries to those of the document. They read
        // the `self` of the block and none of the variables bound where used.
        const reusable = (name: string): Auxiliary & Helper | undefined => {
            const block = helpers?.block?.auxiliaries.find(a => a.name === name);
            const auxiliary = block ?? helpers?.document.find(a => a.name === name);
            return auxiliary && { ...auxiliary, scope: this.scope(block ? { self, helpers } : { helpers: { document: helpers!.document } }) };
        };
        const extend = (at: Location, name: string, value: Values | Deferred | Helper) => {
            if (bindings.has(name) || name === 'self' || reusable(name)) {
                fail(at, 'binding-name-conflict', `${name} is already bound here. Choose another name.`);
            }
            const innerSites = this.inspect && new Map(sites).set(name, at);
            return this.scope({ self, helpers, sites: innerSites, bindings: new Map([...bindings, [name, value]]) });
        };
        const inspect = this.inspect;
        const scope: Scope = {
            inspect: inspect && ((at, subject) => inspect(at, { self, sites, helpers }, subject)),
            implied: type => this.implied(type),
            lineage: type => this.schema.lineage.get(type) ?? [],
            path: name => {
                const bound = bindings.get(name) ?? (name === 'self' ? self : undefined);
                return bound && 'path' in bound && bound.path ? bound.path : implicit(name) ? `self.${name}` : name;
            },
            local: name => {
                const bound = bindings.get(name);
                if (bound) return 'body' in bound ? bound : undefined;
                const auxiliary = reusable(name);
                if (auxiliary && !auxiliary.parameters && implicit(name)) this.distinct(auxiliary, self!.alternatives[0].types);
                return auxiliary;
            },
            isBound: name => {
                const bound = bindings.get(name);
                return bound ? !('formula' in bound) : !!self && name === 'self';
            },
            identity: name => {
                const { at } = bindings.has(name) ? { at: undefined } : reusable(name)!;
                return at ? `let ${name}@${at.source}-${at.line}-${at.column}` : `let ${name}#${this.identities.get(bindings.get(name)!)}`;
            },
            receiver: (type, at) => {
                if (at) this.schema.classifier(at, type, 'predicate-unresolved');
                return this.schema.receiver(this.schema.lineage.get(type)!);
            },
            extension: (at, type) => {
                const literals = this.schema.enumerations.get(type);
                if (literals) return { ...values(this.schema.scalar(type)!, literals.map(l => `${type}.${l}`)), constant: true };
                if (this.schema.isDatatype(type)) fail(at, 'binding-over-datatype',
                    `${type} is a datatype, whose values cannot be listed. Name the values, as in "x in ages".`);
                this.schema.classifier(at, type);
                return this.navigate(at, this.named(at, type), 'instances');
            },
            guaranteed: value => this.guaranteed(value),
            bind: (at, name, value) => {
                this.schema.checkVariable(at, name);
                if (this.schema.namesClassifier(at, name)) {
                    fail(at, 'parameter-names-declaration', `The variable ${name} has the name of a type, so ${name}(x) could mean either. Choose another name.`);
                }
                return extend(at, name, value);
            },
            typical: ({ name, type }) => {
                const path = `?${name.text}@${name.line}-${name.column}`;
                const kind = this.schema.scalar(type);
                if (kind) return { ...values(kind, [], [], true), path, assumed: true };
                if (this.schema.isDatatype(type)) fail(name, 'unsupported-datatype', `Values of ${type} cannot be written, so nothing can be passed for ${name.text}.`);
                this.schema.classifier(name, type);
                return { ...this.self(type, undefined, path), assumed: true };
            },
            define: auxiliary => {
                this.distinct(auxiliary, self?.alternatives[0].types);
                // The same declaration is another predicate wherever the
                // names it reads have other values.
                const helper = { ...auxiliary, scope };
                this.identities.set(helper, this.identified++);
                return extend(auxiliary.at, auxiliary.name, helper);
            },
            literal: (at, type, name) => {
                const value = this.schema.qualified(at, type, name);
                return value === undefined ? undefined : { ...values(this.schema.scalar(type)!, [value], [], true), constant: true };
            },
            hides: (at, name, expected) => {
                const value = this.schema.literal(expected, name);
                if (value && implicit(name)) this.notify('warning', at, 'member-hides-declaration',
                    `${name} is a member of ${self!.alternatives[0].types.values().next().value} here and not the literal ${value}. Write self.${name} for the member, or ${value}.`);
                return implicit(name) ? value : undefined;
            },
            declared: (at, name) => this.named(at, name),
            outranks: (at, namespace) => { if (implicit(namespace)) this.hiddenMember(at, namespace); },
            atom: (at, name, expected) => {
                const bound = bindings.get(name);
                if (bound && 'items' in bound) return bound;
                const kind = kindOf(name);
                if (kind !== 'entity') return { ...values(kind, [name], [], true), constant: true };
                if (self && name === 'self') return self;
                const namespace = this.schema.vocabulary.namespaces.has(name);
                if (self && implicit(name)) {
                    if (namespace) this.hiddenMember(at, name);
                    const hidden = this.schema.declared(at, name);
                    if (hidden) this.notify('warning', at, 'member-hides-declaration',
                        `${name} is a member of ${[...self.alternatives[0].types][0]} here and not ${hidden}. Write self.${name} to confirm the member.`);
                    if (!namespace) return { ...this.navigate(at, self, name), path: `self.${name}` };
                }
                if (namespace) fail(at, 'navigation-end-unresolved', `${name} names a package or an imported ontology, which has no value.`);
                const literal = this.schema.literal(expected, name);
                if (literal) return { ...values(expected!, [literal], [], true), constant: true };
                return this.named(at, name);
            },
            navigate: (at, subject, name, closure) => this.navigate(at, subject, name, closure),
            checkLevel: (at, name, argument, types) => this.checkLevel(at, name, argument, types),
            incompatibility: (left, right, named) => this.schema.incompatibility(left, right, named),
            predicate: (at, name, args) => this.predicate(at, name, args)
        };
        return scope;
    }

    private hiddenMember(at: Location, name: string): void {
        this.notify('warning', at, 'path-head-hides-member',
            `${name} names a package or an imported ontology here, and not the member of the same name. Write self.${name} for the member.`);
    }

    // Nobody could tell which of the two a later read means.
    private distinct(auxiliary: Auxiliary, members?: Set<string>): void {
        const hidden = this.schema.hidden(auxiliary, members);
        if (hidden) fail(auxiliary.at, 'binding-name-conflict', `${auxiliary.name} would hide ${hidden}. Choose another name for the "let".`);
    }

    private checkHelpers(helpers: Helpers): void {
        const { document, block } = helpers;
        const own = block?.auxiliaries ?? document;
        if (!own.length) return;
        const visible = [...document, ...block?.auxiliaries ?? []];
        if (block) this.schema.classifier(own[0].at, block.owner);
        const members = block && this.schema.lineage.get(block.owner);
        for (const auxiliary of own) {
            this.distinct(auxiliary, members);
            if (visible.find(a => a.name === auxiliary.name) !== auxiliary) {
                fail(auxiliary.at, 'binding-name-conflict', `${auxiliary.name} already names another "let" in scope.`);
            }
        }
        const visit = (auxiliary: Auxiliary, path: string[]): void => {
            if (path.includes(auxiliary.name)) {
                fail(auxiliary.at, 'definition-cycle', `Circular "let" through ${[...path, auxiliary.name].join(' → ')}.`);
            }
            const names = mentioned(auxiliary.body);
            for (const other of visible) if (names.has(other.name)) visit(other, [...path, auxiliary.name]);
        };
        for (const auxiliary of own) visit(auxiliary, []);
        const self = block && this.self(block.owner);
        const scope = this.scope({ self, helpers });
        for (const auxiliary of own) checkAuxiliary(auxiliary, scope, new Set(self && this.guaranteed(self)), this.axiom);
    }

    check(): StateDiagnostic[] {
        for (const helpers of this.schema.helpers) this.checkHelpers(helpers);
        for (const [name, def] of this.schema.definitions) this.compute(def, name);
        for (const slot of this.schema.relations) this.computeRelation(slot);
        // Recheck the original predicate over the final, guarded links.
        for (const def of this.plans.keys()) {
            const candidates = this.candidates(def.name);
            for (const x of candidates.length ? candidates : [undefined]) {
                const holds = formula(def.at, this.run(def.body, { helpers: def.helpers, self: this.self(def.name, x, 'self', true) }, this.reporting(def.name)));
                if (x && holds !== this.population.has(x, def.name)) {
                    fail(def.at, 'membership-contradicts-definition', `${def.name}(${x}) disagrees with its computed links.`);
                }
            }
        }
        for (const slot of this.schema.slots) if (slot.equation) this.compute(slot.equation, slot.owner, slot);
        const issues: StateDiagnostic[] = [];
        if (!this.staticOnly) {
            issues.push(...this.population.check());
            for (const [{ source, line, column }, message] of this.excesses()) {
                issues.push({ source, line, column, code: 'definition-exceeds-ground', message });
            }
        }
        for (const slot of this.schema.relations) {
            const compared = !this.staticOnly && slot.relation!.stereotype === 'comparative' && !slot.defined;
            const message = compared ? this.discrepancy(slot) : undefined;
            const { source, line, column } = this.schema.vocabulary.location(slot.relation!);
            if (message) issues.push({ source, line, column, code: 'comparative-not-supervenient', message });
        }
        for (const [type] of this.schema.definitions) for (const entity of this.instances(type)) {
            const claim = this.population.claimed(entity, type);
            if (claim) this.notify('information', claim.at, 'domain-rests-on-claim',
                `${type}(${entity}) holds, but only ${claim.endpoint ? `the link ${claim.endpoint}` : `the claim ${claim.type}(${entity})`} makes ${entity} an instance of ${enumerate(claim.types)}. State that independently.`);
        }
        for (const { owner, body, name, at, helpers } of this.schema.invariants) {
            const domain = owner ? this.instances(owner) : [];
            for (const entity of domain.length ? domain : [undefined]) {
                const context = { self: owner ? this.self(owner, entity) : undefined, helpers };
                const holds = formula(at, this.run(body, context));
                if (!this.staticOnly && !holds && (!owner || entity)) {
                    const [found, expected] = body.op === '=' ? operands(body.args, this.scope(context), this.present(context), strict).map(render) : [];
                    const detail = found === undefined ? '' : ` Found ${found}, expected ${expected}.`;
                    issues.push({ source: at.source, line: at.line, column: at.column, code: 'invariant-violated',
                        message: `${name} fails${entity ? ' for ' + entity : ''}.${detail}` });
                }
            }
        }
        if (this.staticOnly) return issues;
        for (const { source, slots } of this.schema.constraints) {
            const { at: { source: file, line, column }, form, members } = source;
            const instances = this.instances(source.owner);
            const failures = form === 'unique' ? this.repeated(instances, slots)
                : form === 'disjoint' ? this.shared(instances, slots) : this.cycles(instances, slots[0]);
            for (const failure of failures) {
                issues.push({ source: file, line, column, code: 'invariant-violated',
                    message: `${form} ${members.map(m => m.text).join(', ')} fails. ${failure}` });
            }
        }
        return issues;
    }

    // An explicit definition replaces what its ground would supply, but the
    // ground still states a necessary condition (§2.7).
    private *excesses(): Generator<[Location, string]> {
        for (const [def, grounds] of this.schema.founded) {
            this.readGrounds(grounds);
            const events = [...new Set(grounds.map(g => g.event))].join(' or ');
            for (const x of this.instances(def.name)) {
                if (!this.isFounded(x, grounds)) yield [def.at, `${def.name}(${x}) has no founding ${events}.`];
            }
        }
        for (const { predicate, relation, witnesses, data } of this.schema.relations) {
            for (const { left, right } of witnesses ?? []) for (const slot of [left, right]) this.computeRelation(slot);
            for (const [a, bs] of witnesses ? data : []) for (const b of bs) {
                const witnessed = witnesses!.some(({ ground, left, right }) =>
                    this.instances(ground).some(w => left.read(w).has(a) && right.read(w).has(b)));
                if (!witnessed) yield [predicate?.at ?? this.schema.vocabulary.location(relation!),
                    `${relation!.name ?? predicate?.name ?? relation!.targetMeta?.name ?? 'The relation'}(${a}, ${b}) has no ${witnesses![0].ground} that relates the two.`];
            }
        }
    }

    // Pairs whose aspects have the same values have to compare alike (§2.7.4).
    // Which attributes count for an aspect, and what an absent or repeated
    // one says, is still open, so only complete and unique values are compared.
    private discrepancy(slot: Slot): string | undefined {
        const aspects = slot.relation!.derivedFrom.map(g => this.schema.vocabulary.key(g.ref!));
        const read = (domain: string) => new Map(this.instances(domain).flatMap(x => {
            const profile = this.profile(x, aspects);
            return profile ? [[x, profile] as const] : [];
        }));
        const left = read(slot.owner), right = read(slot.target);
        const seen = new Map<string, { a: string; b: string; holds: boolean }>();
        for (const [a, p] of left) for (const [b, q] of right) {
            const holds = slot.read(a).has(b), other = seen.get(p + q);
            if (!other) seen.set(p + q, { a, b, holds });
            else if (other.holds !== holds) {
                const [yes, no] = holds ? [{ a, b }, other] : [other, { a, b }], name = slot.relation!.name ?? 'The comparison';
                return `${name}(${yes.a}, ${yes.b}) holds and ${name}(${no.a}, ${no.b}) does not, though each ${aspects.join(' and ')} has the same values. ` +
                    `The relation is derived from ${aspects.join(' and ')}, so both have to hold or neither.`;
            }
        }
        return undefined;
    }

    private profile(bearer: string, aspects: string[]): string | undefined {
        const characterizations = this.schema.relations.filter(s => s.relation!.stereotype === 'characterization');
        const profiles = aspects.map(aspect => {
            const [quality, ...others] = this.instances(aspect).filter(q => characterizations.some(s => s.read(q).has(bearer)));
            const attributes = quality && !others.length
                ? this.schema.slots.filter(s => !s.relation && this.population.has(quality, s.owner)) : [];
            const known = attributes.every(s => s.bounds.upper === 1 && s.read(quality).size === 1);
            return attributes.length && known ? attributes.map(s => `${s.owner}.${s.name}=${[...s.read(quality)][0]}`).join() : undefined;
        });
        return profiles.length && profiles.every(p => p !== undefined) ? JSON.stringify(profiles) : undefined;
    }

    // Each group of instances with the same values is one failure. An
    // instance without a value for some member has no combination to share.
    private *repeated(instances: string[], slots: Slot[]): Generator<string> {
        const groups = new Map<string, string[]>();
        for (const x of instances) {
            const combination = slots.map(slot => [...slot.read(x)].sort());
            if (combination.some(items => !items.length)) continue;
            const key = JSON.stringify(combination);
            groups.set(key, [...groups.get(key) ?? [], x]);
        }
        for (const group of groups.values()) {
            if (group.length < 2) continue;
            const values = slots.map(slot => `${slot.name} ${[...slot.read(group[0])].join(', ')}`);
            yield `${enumerate(group)} have the same ${enumerate(values)}.`;
        }
    }

    private *shared(instances: string[], slots: Slot[]): Generator<string> {
        for (const x of instances) {
            for (const y of new Set(slots.flatMap(slot => [...slot.read(x)]))) {
                const ends = slots.filter(slot => slot.read(x).has(y)).map(slot => slot.name!);
                if (ends.length > 1) yield `In ${x}, ${y} is in ${enumerate(ends)}.`;
            }
        }
    }

    // Report a shortest cycle through each instance that no earlier one covers.
    private *cycles(instances: string[], slot: Slot): Generator<string> {
        const covered = new Set<string>();
        for (const start of instances) {
            if (covered.has(start)) continue;
            const previous = new Map<string, string>();
            const queue = [start];
            for (const x of queue) {
                for (const y of slot.read(x)) {
                    if (!previous.has(y)) {
                        previous.set(y, x);
                        queue.push(y);
                    }
                }
            }
            if (!previous.has(start)) continue;
            const cycle = [start];
            for (let x = previous.get(start)!; x !== start; x = previous.get(x)!) cycle.unshift(x);
            for (const x of cycle) covered.add(x);
            yield `${[start, ...cycle].join(' → ')} is a cycle.`;
        }
    }
}

// In `worksFor(e, o) iff some e.employments` everyone employed works everywhere.
function unusedParticipants(schema: Schema): StateDiagnostic[] {
    return schema.relations.flatMap(({ predicate: def, owner, target }) => {
        if (!def || def.end) return [];
        const { at: { source, line, column }, name } = def, names = mentioned(def.body);
        // A bare member is read from `self`.
        const members = schema.lineage.get(def.parameter === 'self' ? owner : target)!;
        const implicit = [...names].some(n => navigation.includes(n) || schema.slots.some(s => s.name === n && members.has(s.owner)));
        return [def.parameter!, def.second!].filter(p => !names.has(p) && !(p === 'self' && implicit)).map(p => ({ source, line, column, code: 'relation-participant-unused',
            message: `The definition of ${name} never uses ${p}, so the relation holds with every entity at that end or with none.` }));
    });
}

/** Evaluate one complete standalone state in a fresh, isolated workspace. */
export function evaluateState(request: StateRequest): Promise<StateResult> {
    return evaluateInput(request);
}

/** Check a simulator play-out through the selected zero-based position. */
export function evaluateHistory(request: HistoryRequest): Promise<StateResult> {
    return evaluateInput(request);
}

/** Check signatures, definitions and invariants without requiring a state. */
export function checkAxioms(request: AxiomRequest): Promise<StateResult> {
    return evaluateInput(request, true);
}

/** Reuse the server's linked structural documents under its workspace lock. */
export function checkStandalone(model: Vocabulary, axioms: readonly AxiomDocument[], state?: string, evaluate = false): Promise<StateResult> {
    const file = model.root.root!;
    return evaluateInput({ ontology: file.textDocument.getText(), ontologyPath: file.uri.fsPath, axioms,
        ...state === undefined ? {} : { state } }, !evaluate || state === undefined, model);
}

async function evaluateInput(request: AxiomRequest | StateRequest | HistoryRequest, staticOnly = false, linked?: Vocabulary): Promise<StateResult> {
    const notices = new Notices(), doubts: StateDiagnostic[] = [];
    let instant: number | undefined;
    const files = new Map<string, string>();
    const report = (d: StateDiagnostic) => ({ ...d, source: files.get(d.source) ?? d.source,
        message: instant === undefined ? d.message : `At position ${instant}: ${d.message}` });
    const finish = (diagnostics: StateDiagnostic[], answers: StateResult['answers'] = []): StateResult => {
        const result: StateResult = { diagnostics: diagnostics.map(report), answers };
        instant = undefined;
        const [warnings, information, hints] = (['warning', 'information', 'hint'] as const).map(s => notices.of(s, diagnostics).map(report));
        if (warnings.length + doubts.length) result.warnings = [...warnings, ...doubts];
        if (information.length) result.information = information;
        if (hints.length) result.hints = hints;
        return result;
    };
    try {
        const ontology = linked ? { ...emptyInput(), structure: request.ontology } : parseInput('ontology', request.ontology);
        // Link before adding state headers. A local type cannot repair the ontology.
        const path = linked || ontology.modular ? request.ontologyPath : undefined;
        let vocabulary = linked ?? await link(ontology, path);
        ontology.ontology = vocabulary.root.name;
        const { qualifications } = vocabulary;
        const documents = typeof request.axioms === 'string' ? [{ source: 'axioms', text: request.axioms }] : request.axioms ?? [];
        const axioms = documents.map(({ source, text }, i) => {
            // A file named "state" must not get the state's visibility.
            const label = `axioms ${i + 1}`;
            files.set(label, source);
            const input = parseInput('axioms', text, label, qualifications);
            if (input.header && input.ontology !== ontology.ontology) {
                fail(input.header, 'wrong-ontology', `Expected axioms of ${ontology.ontology}, found axioms of ${input.ontology}.`);
            }
            return input;
        });
        const state = 'state' in request ? parseInput('state', request.state, 'state', qualifications)
            : 'history' in request ? historyDeclarations(vocabulary, request.history, request.position) : emptyInput();
        if ('state' in request && state.ontology !== ontology.ontology) {
            fail({ source: 'state', line: 1, column: 1 }, 'wrong-ontology', `Expected a state of ${ontology.ontology}.`);
        }
        if (state.classifiers.length) {
            vocabulary = await link(ontology, path, { base: vocabulary, state });
        }
        for (const w of ontology.warnings) notices.add('warning', w, w.code, w.message);
        const schema = new Schema(vocabulary, ontology, state, axioms, notices.add);
        schema.checkBases();
        for (const w of unusedParticipants(schema)) notices.add('warning', w, w.code, w.message);
        const plans = endpointPlans(schema);
        const analysis = new Analysis(schema);
        const errors = [Checks, Partitions].flatMap(Check => new Check(schema, analysis, notices.add).errors);
        if (errors.length) return finish(errors);
        const history = 'history' in request ? new Timeline(schema, ontology.ontology, request.history) : undefined;
        const facts = [...ontology.facts, ...axioms.flatMap(a => a.facts), ...state.facts];
        const last = 'position' in request ? request.position : 0;
        let evaluator!: Evaluator;
        for (let i = 0; i <= last; i++) {
            if (history) instant = i;
            const population = new Population(schema, history?.begin(i, facts) ?? facts, history);
            evaluator = new Evaluator(schema, population, plans, notices.add, staticOnly);
            const issues = evaluator.check();
            history?.finish(population);
            if (issues.length) return finish(issues);
        }
        instant = undefined;
        // The author of a query sees its answer, so a value that may be absent
        // is worth a warning there and is evaluated all the same.
        const doubt: Report = Object.assign((({ source, line, column }, code, message) => {
            // The body of a quantifier is evaluated once for each value.
            if (!doubts.some(d => d.source === source && d.line === line && d.column === column && d.message === message)) {
                doubts.push({ source, line, column, code, message });
            }
        }) satisfies Report, {
            // Asking whether there is a value is a question and not a test.
            notify: ((severity, at, code, message) => { if (code !== 'presence-test-redundant') notices.add(severity, at, code, message); }) satisfies Notify
        });
        const answers = ('queries' in request ? request.queries ?? [] : []).map((query, index) => ({
            query, result: render(evaluator.run(parseQuery(query, index, qualifications), {}, doubt))
        }));
        return finish([], answers);
    } catch (error) {
        if (error instanceof StateError) return finish([error.diagnostic, ...error.related]);
        throw error;
    }
}
