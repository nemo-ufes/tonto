import { checkProofRequest } from '../proof-scope.js';
import { boundsOf, checkAuxiliary, classesOf, collection, evaluate, formula, guarantees, kindOf, mismatch, type Kind, rebase, render, spoken, strict, suits, values, type Deferred, type Helper, type Lack, type Receiver, type Report, type Result, type Scope, valueless, type Values } from './expressions.js';
import { isClassDeclaration, type Relation } from '../generated/ast.js';
import { importedAxioms, qualificationsOf, readImported, type ImportedAxioms, type Unsaved } from './imports.js';
import { axiomPlace, readSelections } from './selection.js';
import { link, Vocabulary } from './link.js';
import { Population } from './population.js';
import { EvaluationInterrupted, EvaluationWork, type EvaluationBudget } from './work.js';
import { Timeline } from './history.js';
import { historyDeclarations, type SimulationHistory } from './simulator.js';
import { Analysis, Change } from './analysis.js';
import { Checks } from './checks.js';
import { Lasting } from './lasting.js';
import { Commitments, HIERARCHIES, type Hierarchy } from './commitments.js';
import { endpointPlans, type EndpointPlan } from './endpoints.js';
import { Existence } from './existence.js';
import { ExpectedViolations, VIOLATIONS } from './expectations.js';
import { References } from './references.js';
import { closureOf } from '../publication/workspace.js';
import { cannotShareInstances } from '../utils/disjointness.js';
import { getDirectGeneralizations } from '../utils/generalizations.js';
import { possibleNaturesOf } from '../utils/nature-reasoning.js';
import { isRigid } from '../validation/stereotype-model.js';
import { Insight } from './insight.js';
import { stepped, type Bounds } from './intervals.js';
import { compareTemporal, incomparable } from './temporal.js';
import { Emptiness } from './emptiness.js';
import { Individual } from './individual.js';
import { Redundancy } from './redundancy.js';
import { Names, type NamedPlace } from './names.js';
import { enumerate, Notices, type Notify } from './notices.js';
import { because, exceptionsTo, whereTrue } from './reasons.js';
import { selected } from './states.js';
import { Partitions } from './partitions.js';
import { meaningOf } from './idioms.js';
import { change, expected, insert, onPage, readAsPath, repair, restated, similar, together, type Page } from './repairs.js';
import { Schema, type Founding, type Slot } from './schema.js';
import type { Place } from './resolve.js';
import { TheoryBuilder, type Asked, type Evaluated, type Theory } from './theory.js';
import { pageOf, parseInput, parseQuery, tokenize } from './parse.js';
import { variantOf, type Variant } from './variants.js';
import { attempt, emptyInput, fail, navigation, sentence, StateError, type Auxiliary, type Definition, type Expression, type Helpers, type Input, type Location, type Observer, type Remedy, type StateDiagnostic } from './syntax.js';

export interface AxiomDocument {
    source: string;
    text: string;
}

export interface StateRequest {
    ontology: string;
    /** The `.tonto` file for resolving bundles, imports and workspace mappings. */
    ontologyPath?: string;
    state: string;
    /** The texts of the states of the same file that this one starts from, of which the first names the ontology. */
    bases?: readonly string[];
    /** A single anonymous document, or separately scoped documents with diagnostic labels. */
    axioms?: string | readonly AxiomDocument[];
    queries?: readonly string[];
    /** What an editor holds in place of the files that the imports of the ontology bring along, by their URIs. */
    unsaved?: Unsaved;
}

export type AxiomRequest = Omit<StateRequest, 'state' | 'queries'>;
/** Queries of an export without a state are about whatever facts it is run with. */
export type TranslationRequest = (StateRequest | Omit<StateRequest, 'state'>) & { scope?: string; history?: never };

export interface HistoryRequest extends Omit<StateRequest, 'state'> {
    history: SimulationHistory;
    position: number;
}

export interface StateResult {
    /** No verdict about the state was reached within the interactive caller's budget. */
    incomplete?: string;
    diagnostics: StateDiagnostic[];
    warnings?: StateDiagnostic[];
    information?: StateDiagnostic[];
    hints?: StateDiagnostic[];
    answers: { query: string; result: string }[];
    /** What the formula of each independence claim is in the state. Either is as it should be, so nothing is reported. */
    independences?: Independent[];
    /** The violations that the state says it is an example of. They are no errors. */
    expected?: StateDiagnostic[];
    /** The conjectures that are false in the state. */
    refuted?: Refuted[];
    /** How many formulas the state expects to hold and conjectures to be refuted, once each of them is. */
    tested?: number;
    /** The axioms that were read because an imported ontology has them. */
    imported?: string[];
}

/** An independence claim by its place, and whether its formula is true in a state. */
export interface Independent { source: string; line: number; column: number; holds: boolean }

/** A conjecture by its place, and what to call it. The state can say that it is meant as a counterexample. */
export interface Refuted { source: string; line: number; column: number; name: string; isExpected?: true; about?: readonly string[] }

/** Asking whether there is a value is a question and not a test. A conjecture should be true, so one that always is needs no other wording. */
const asking = (notify: Notify): Notify => (severity, at, code, message) => {
    if (code !== 'presence-test-redundant') notify(severity, at, code, message);
};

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

/** What is wrong, as the end of a message, and with which individuals. */
interface Failing { found: string; about?: string[] }

type Inspect = (at: Location, context: Omit<Context, 'bindings'>, subject?: Values) => void;

export interface ExpressionScope {
    locals: Map<string, Location>;
    schema: Schema;
    unnamed: Slot[];
    members: Slot[];
    steps: string[];
    hasSelf: boolean;
    /** What the expression before a dot gives: the kind of its values, and the types of each alternative for an entity. */
    kind?: Kind;
    types: ReadonlySet<string>[];
}

/** Ask the static checker about an expression before it resolves the word
 * at the cursor. A missing word or a type error later in the file must
 * not discard the receiver and bindings already established here. */
export function expressionScope(model: Vocabulary, input: Input, others: Input[], cursor: Location): ExpressionScope | undefined {
    let result: ExpressionScope | undefined;
    try {
        const here = (at: Location) => at.line === cursor.line && at.column === cursor.column;
        const contains = (expr: Expression): boolean => here(expr.at) || expr.args.some(contains) ||
            !!expr.domains?.some(d => d.typeAt && here(d.typeAt) || d.values && contains(d.values));
        const quiet = () => {};
        const named = others.map(({ individuals, facts, imported }) => ({ ...emptyInput(), individuals, facts, imported }));
        // A typo elsewhere must not prevent the inspection of this expression.
        // Linking the types of a state takes time, and what uses them stays unresolved here.
        const [state, axioms] = input.title ? [{ ...input, classifiers: [], supertypes: [] }, []] : [emptyInput(), [input]];
        const schema = new Schema(model, state, [...axioms, ...named], quiet, { tolerate: quiet });
        const population = new Population(schema, schema.classified([input, ...others].flatMap(d => d.facts)));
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
            const read = subject ?? self;
            const receiver = read && schema.withOwners(read);
            const members: Slot[] = [], unnamed: Slot[] = [];
            const steps: string[] = [];
            if (receiver?.alternatives.length) {
                // Every alternative must select the very same declaration.
                const types = receiver.alternatives.map(r => r.types);
                for (const one of schema.slots) {
                    const { owner, root } = one, name = schema.calledIn(one);
                    if (!name || !types.every(t => t.has(owner))) continue;
                    if (at.source !== 'state' && !one.name) {
                        if (readable(analysis.changeOf(one).change)) unnamed.push(one);
                        continue;
                    }
                    const slot = schema.common(types.flatMap(t => schema.membersCalled(at, t, name)));
                    if (slot?.root === root && readable(analysis.changeOf(slot).change)) members.push(slot);
                }
                const classifier = receiver.alternatives.every(r => r.bases);
                if (receiver.kind === 'entity') steps.push(...navigation.filter(step => (step === 'types' || classifier) && readable(analysis.changeOfStep(step, receiver.alternatives, receiver.path))));
            }
            result = { schema, unnamed, locals, members, steps, hasSelf: !!self, kind: subject?.kind, types: (subject?.alternatives ?? []).map(r => r.types) };
        };
        const refused = new Map<Definition, StateError>();
        new Evaluator(schema, population, endpointPlans(schema, refused), refused, quiet, true, inspect).check();
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
    }
    return result;
}

class Evaluator implements Evaluated {
    // Classifiers, attributes and both orientations of a relation share
    // one dependency stack, so a mixed cycle keeps every intervening read.
    private readonly active = new Map<Definition | Slot, string>();
    private readonly done = new Set<Definition>();
    private readonly built = new Set<Slot>();
    private readonly conditions = new Map<string, Set<string>>();
    /** The members that every instance of a type has, by their paths. */
    private readonly mandatory = new Map<string, string[]>();
    private readonly multiplicities = new Map<Slot, Bounds>();
    private readonly identities = new WeakMap<object, number>();
    private identified = 0;
    private readonly axiom: Report;
    private readonly supposing: Report;
    private readonly observer?: Observer;
    // What a check that goes on after an error has to know about it.
    private readonly failed = new Set<Definition>();
    /** The conjectures that are false here. That matters only if nothing is wrong. */
    readonly refuted: StateDiagnostic[] = [];
    readonly independences: Independent[] = [];
    private readonly circular = new Set<Auxiliary>();
    private readonly unknown = new Set<StateDiagnostic>();
    /** The names in what the state expects that nothing has, as a static check finds them. */
    readonly undeclared: StateDiagnostic[] = [];
    /** Whether every type, relation and attribute has been computed, so that only checks are left. */
    isConcluded = false;

    constructor(private readonly schema: Schema, private readonly population: Population,
        private readonly plans: Map<Definition, EndpointPlan>, private readonly refused: Map<Definition, StateError>,
        private readonly notify: Notify, private readonly staticOnly = false, private readonly inspect?: Inspect, private readonly work?: EvaluationWork) {
        this.observer = schema.observer;
        this.axiom = this.reporting();
        this.supposing = Object.assign(((...args) => strict(...args)) satisfies Report, { notify: asking(notify) });
    }

    /** Whether to keep where each variable is bound. */
    private get isObserved(): boolean { return !!(this.inspect || this.observer?.resolved); }

    private reporting(defines?: string, problem: Report = strict): Report {
        return Object.assign(((...args) => problem(...args)) satisfies Report, { notify: this.notify, defines });
    }

    private enter(node: Definition | Slot, at: Location, label: string): void {
        if (this.active.has(node)) {
            const start = [...this.active.keys()].indexOf(node);
            // A definition without a plan for its endpoints says more about its cycle.
            for (const n of [...this.active.keys()].slice(start)) if ('body' in n && this.refused.has(n)) throw this.refused.get(n)!;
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
            if (!this.population.exists(entity)) return false;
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
        if (!attempt(this.observer, () => this.computeMembers(def, owner, slot))) this.failed.add(def);
        this.active.delete(def);
        this.done.add(def);
    }

    private computeMembers(def: Definition, owner: string, slot?: Slot): void {
        const candidates = slot ? this.instances(owner) : this.candidates(owner);
        const plan = this.plans.get(def);
        const grounds = this.schema.historical.get(def);
        if (grounds) this.readGrounds(grounds);
        // An operation needs its operand, whatever its result is for.
        const absent = ({ reason }: Lack, remedy?: Remedy, isOperand = true) => fail(def.at, 'mandatory-value-may-be-absent',
            `${slot!.owner}.${slot!.name} is ${slot!.label}, but its value may be absent, because ${reason}. ` +
            `Give a default with "else"${isOperand ? '' : `, or make ${slot!.name} optional`}.`, { remedy });
        const whole = new Set(slot?.bounds.lower ? arithmetic(def.body) : []);
        const problem: Report = (at, code, message, lack, remedy) => lack && !lack.contingent && whole.has(at) ? absent(lack, remedy) : fail(at, code, message, { remedy });
        // The guarded condition has names that nobody wrote. The original is
        // evaluated once the links are known.
        const report = plan ? Object.assign(problem, { unobserved: true }) : this.reporting(slot ? undefined : def.name, problem);
        // Resolve names and check the body even for an empty candidate domain.
        for (const entity of candidates.length ? candidates : [undefined]) {
            const self = this.self(owner, entity, 'self', !slot);
            if (grounds) {
                if (entity && this.isFounded(entity, grounds)) this.population.types.get(entity)!.add(owner);
                continue;
            }
            let value: Result;
            try {
                value = this.run(plan?.test ?? def.body, { helpers: def.helpers, self }, report, slot && this.schema.expects(slot.target));
            } catch (error) {
                // The original condition is checked later, in the names of its author.
                if (!plan || !this.observer?.tolerate || !(error instanceof StateError)) throw error;
                this.refused.set(def, error);
                return;
            }
            if (slot) {
                const set = typeof value === 'boolean' && slot.kind === 'boolean'
                    ? values('boolean', [String(value)], [], true) : collection(def.at, value);
                if (!suits(set, slot)) mismatch(def.at, `${slot.name} requires ${slot.target}.`);
                if (slot.bounds.lower && set.lack && !set.lack.contingent) absent(set.lack, together(this.optional(slot), set.lack.remedy), false);
                if (entity) slot.data.set(entity, set.items);
            } else if (formula(plan?.test ?? def.body, value, this.scope({ helpers: def.helpers, self })) && entity) {
                this.population.types.get(entity)!.add(owner);
            }
        }
    }

    private optional(slot: Slot): Remedy {
        return this.schema.inOntology(`Make ${slot.owner}.${slot.name} optional`, [this.schema.edits.multiplicity(slot, { ...slot.bounds, lower: 0 })]);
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
        else for (const a of this.ever(slot.owner, left, slot)) for (const b of this.ever(slot.target, right, slot)) {
            this.work?.check();
            yield [a, b];
        }
    }

    /** The candidates for a relation that outlasts them, as a participation in a past event does. */
    private ever(type: string, present: string[], slot: Slot): string[] {
        return this.population.former.size && !this.staticOnly && Existence.of(this.schema).outlasts(slot) ? this.population.instancesEver(type) : present;
    }

    private computeRelation(end: Slot): void {
        const slot = end.forward;
        if (this.built.has(slot)) return;
        this.enter(slot, slot.predicate?.at ?? this.schema.locations.get(slot.owner)!,
            slot.predicate?.name ?? slot.relation!.name ?? slot.name ?? slot.target);
        attempt(this.observer, () => this.computeLinks(slot));
        const { completed } = this.population;
        // Nobody takes part in a process that is over, whatever says who does.
        if (completed.size && slot.defined && Existence.of(this.schema).lapses(slot)) for (const end of [slot, slot.inverse!]) for (const x of completed) {
            for (const y of end.read(x)) end.inverse!.data.get(y)?.delete(x);
            end.data.delete(x);
        }
        this.active.delete(slot);
        this.built.add(slot);
    }

    private computeLinks(slot: Slot): void {
        if (slot.predicate) {
            const def = slot.predicate;
            for (const p of def.participants ?? []) this.observer?.resolved?.(p, p.text, [p]);
            const end = def.parameter === 'self' ? slot : slot.inverse!;
            if (def.end) this.checkEnd(def, end);
            // The values of a datatype cannot be tried one by one.
            if (def.end && (end.kind !== 'entity' || this.schema.unlisted(end.target))) {
                for (const x of this.instances(end.owner)) for (const y of this.endValues(def, end, x).items) end.link(x, y);
                return;
            }
            // Check the expression once even if the product is empty.
            const test = (a?: string, b?: string) => {
                const bindings = new Map([[def.parameter!, this.participant(slot.owner, a, variable(def.parameter))],
                    [def.second!, this.participant(slot.target, b, variable(def.second))]]);
                const sites = this.isObserved ? new Map(def.participants?.map(p => [p.text, p])) : undefined;
                for (const p of def.participants ?? []) this.observer?.insight?.observe(p, p)?.(bindings.get(p.text)!);
                const context = { self: bindings.get('self'), bindings, sites, helpers: def.helpers };
                const holds = this.holds(def.body, context, this.reporting(def.name));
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
            const [isSource, isTarget] = [slot.owner, slot.target].map(type => this.membership(type));
            this.computeRelation(left);
            this.computeRelation(right);
            for (const witness of this.instances(ground)) {
                for (const a of left.read(witness)) if (isSource(a)) {
                    for (const b of right.read(witness)) if (isTarget(b)) slot.link(a, b);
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
    }

    // A predicate drops the pairs that the endpoint types exclude. An equation
    // says that two sets are equal, so its value must have the right type.
    private checkEnd(def: Definition, end: Slot): void {
        if (suits(this.endValues(def, end), end)) return;
        mismatch(def.at, `${end.owner}.${end.name} requires ${end.target}.` + (end.kind === 'entity' ? ` Restrict its value, as in "…[${end.target}]".` : ''));
    }

    private endValues(def: Definition, end: Slot, owner?: string): Values {
        return collection(def.at, this.run(def.end!, { self: this.self(end.owner, owner), helpers: def.helpers }, this.axiom, this.schema.expects(end.target)));
    }

    private membership(type: string): (x: string) => boolean {
        const instances = new Set(this.instances(type));
        return this.schema.classes.has(type) ? x => instances.has(x) : x => this.schema.hasValue(type, x);
    }

    /** An instance of a class at an end of a relation, or a value of a datatype or an enumeration. */
    private participant(type: string, item: string | undefined, path: string): Values {
        return this.schema.classes.has(type) ? this.self(type, item, path)
            : { ...values(this.schema.kindOfType(type), item === undefined ? [] : [item], this.alternatives(type), true), path };
    }

    /** What a set of values of a type has in common. Its kind says it all for a scalar. */
    private alternatives(type: string): Receiver[] {
        return this.schema.classes.has(type) || this.schema.isStructured(type) ? [this.schema.receiverOf(type)] : [];
    }

    private self(owner: string, entity?: string, path = 'self', candidate = false): Values {
        return { ...values('entity', entity ? [entity] : [], [this.schema.receiver(this.schema.lineage.get(owner)!)], true),
            path, candidate: candidate ? owner : undefined };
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
            paths = new Set([...paths].filter(p => !p.includes(': ') && p !== 'self'));
            this.conditions.set(type, paths);
        }
        return paths;
    }

    // Matched by name. An instance of two types with unrelated members of the
    // same name is the one case where the name could mean the other member.
    private implied(type: string): Set<string> {
        const lineage = this.schema.lineageOf(type) ?? new Set<string>();
        const present = this.mandatory.get(type) ?? [...new Set(this.schema.slots.flatMap(s => s.name && lineage.has(s.owner) ? [s.name] : []))]
            .filter(name => this.schema.named(lineage, name).some(s => this.schema.least(s) > 0)).map(name => 'self.' + name);
        this.mandatory.set(type, present);
        return new Set([...[...lineage].flatMap(t => [...this.condition(t)]), ...present]);
    }

    // What the type of a variable already guarantees about paths from it.
    private guaranteed(value: Values): string[] {
        // A condition holds of the instances of a type, and what has ceased to exist is none.
        if (value.outlived) return [];
        const [first = [], ...others] = value.alternatives.map(r =>
            [...r.types].filter(t => t !== value.candidate).flatMap(t => [...this.condition(t)]));
        return rebase(first.filter(p => others.every(o => o.includes(p))), value.path!);
    }

    private lackOf(subject: Values, slot: Slot, name: string): Values['lack'] {
        if (subject.lack && !subject.lack.contingent) return subject.lack;
        const existence = Existence.of(this.schema);
        if (subject.outlived && !existence.outlasts(slot)) return {
            reason: `${subject.outlived} can lead to something that no longer exists, which has no ${slot.owner}.${name}`,
            advice: `Test for that first, as in "${slot.owner.slice(slot.owner.lastIndexOf('.') + 1)}(x) implies …"${slot.relation || slot.root.equation ? '' : `, or make ${name} "const" in the ontology if it cannot change`}.` };
        const isEnsured = (...paths: string[]) => subject.alternatives.every(r => [...r.types].some(t => t !== subject.candidate && paths.some(p => this.condition(t).has(p))));
        if (isEnsured('self.' + name)) return subject.lack;
        if (this.mayHaveLapsed(subject, slot)) {
            const type = slot.owner.slice(slot.owner.lastIndexOf('.') + 1), [end] = this.completionsOf(subject), of = spoken(subject.path);
            return { reason: `a ${type} that is complete has no ${name}`,
                advice: `Test for it${of && !subject.named ? `, as in "some ${of === 'self' ? '' : `${of}.`}${name} implies …", or for whether it goes on, as in "no ${of === 'self' ? '' : `${of}.`}${end.name} implies …"` : ''}.`,
                unless: this.completionsOf(subject).map(e => valueless(`${subject.path}.${e.name}`)) };
        }
        if (!this.schema.least(slot)) return { reason: `${slot.owner}.${name} is ${slot.label}`, remedy: this.schema.mandatory(slot) };
        return slot.owner === subject.candidate
            ? { reason: `a candidate for ${slot.owner} need not have ${name} yet` } : subject.lack;
    }

    private completionsOf({ alternatives }: Values): Slot[] {
        const existence = Existence.of(this.schema);
        return [...new Set(alternatives.flatMap(r => [...existence.completions].filter(end => [...r.types].every(t => existence.completionsOf(t).includes(end)))))];
    }

    /** Whether these can include a completed process, of which a member says nothing any more. A type can be defined by not being complete. */
    private mayHaveLapsed(subject: Values, slot: Slot): boolean {
        const existence = Existence.of(this.schema);
        // Whoever takes part in something leads to it only while it goes on.
        if (!existence.mayHaveLapsed(slot) || subject.member?.relation && existence.lapses(subject.member)) return false;
        const ends = this.completionsOf(subject);
        return ends.length > 0 && !subject.alternatives.every(r => [...r.types].some(t => t !== subject.candidate && ends.some(e => this.condition(t).has(valueless(`self.${e.name}`)))));
    }

    // A type can qualify for a higher-order role through its ordinary
    // supertypes before the role's own condition has been evaluated.
    private possibleReceiver(type: string, classifier: string): boolean {
        if (this.population.has(type, classifier)) return true;
        if (!this.schema.definitions.has(classifier)) return false;
        return getDirectGeneralizations(this.schema.classes.get(classifier)!).every(p => this.possibleReceiver(type, this.schema.vocabulary.key(p)));
    }

    /** The definitions that a step to types or instances depends on. */
    private reachable({ alternatives }: Values, step: string): [string, Definition][] {
        // The types of an unrelated individual cannot depend on the
        // role being computed. Use static alternatives even on empty paths.
        const { classes, definitions } = this.schema;
        return [...definitions].filter(([type]) => alternatives.some(({ types }) => step === 'types'
            ? [...types].every(t => !cannotShareInstances(classes.get(t)!, classes.get(type)!))
            : types.size && [...types].every(t => this.possibleReceiver(type, t))));
    }

    private navigate(at: Location, subject: Values, name: string, closure?: '+' | '*'): Values {
        if (subject.kind !== 'entity') {
            subject = this.schema.withOwners(subject);
            if (navigation.includes(name) || subject.kind !== 'data' && !subject.alternatives.some(r => this.schema.isMember(at, r.types, name))) {
                mismatch(at, `${name} requires an entity.`);
            }
        }
        if (closure) {
            const result = this.navigate(at, subject, name);
            if (!navigation.includes(name)) this.repeat(at, subject, name, closure, result);
            result.single = false;
            result.bounds = result.member && stepped(boundsOf(subject), this.multiplicity(result.member), closure);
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
                result.outlived ??= subject.outlived;
            }
            return result;
        }
        const receivers = [...subject.items];
        if (navigation.includes(name)) this.observer?.resolved?.(at, name, []);
        if (name === 'types') {
            for (const [type, def] of this.reachable(subject, name)) this.compute(def, type);
            return { ...values('entity', receivers.flatMap(x => [...this.population.types.get(x)!]), [{ types: new Set(), bases: new Set() }]),
                instances: subject.named ? undefined : subject.alternatives, lack: subject.lack };
        }
        if (navigation.includes(name)) {
            if (name === 'instances') this.requireListed(at, subject);
            const bases = subject.alternatives.map(r => r.bases ?? mismatch(at, `${name} requires classifiers.`));
            const lack = { reason: `${name} may be empty` };
            if (name === 'instances') {
                // A filter or a binding may temporarily leave no actual
                // receivers. A defined type that can be selected still
                // contributes a dependency, including in an empty state.
                if (this.active.size && !this.schema.classes.has(subject.path ?? '')) {
                    for (const [type, def] of this.reachable(subject, name)) this.compute(def, type);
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
            const general = [...bases].find(b => this.schema.isMember(at, this.schema.lineage.get(b)!, name));
            if (general && !this.schema.isMember(at, new Set([...types, ...former]), name)) fail(at, 'member-navigated-from-classifier',
                `${name} belongs to the instances of ${general} and not to the type itself. Write ${spoken(subject.path) ?? '…'}.instances.${name}.`,
                { remedy: insert(at, 'instances.', `Write "${spoken(subject.path) ?? '…'}.instances.${name}"`) });
            // A type that is no instance of one that the ontology declares has members of its own only.
            if (!types.size && ![...former].length) fail(at, 'navigation-end-unresolved', `${spoken(subject.path) ?? 'This'} is a type, and neither it nor its instances have ${name}. A path goes on from a type with ` +
                `${navigation.slice(0, -1).map(n => `"${n}"`).join(', ')} or "${navigation.at(-1)}".`, { remedy: this.schema.memberNear(at, types, name) });
        }
        const slot = this.schema.common(subject.alternatives.map(({ types, former }) => {
            const member = this.schema.member(at, types, name, former);
            // Whether a candidate is an instance is not settled yet, so only what it is anyway says how it has an attribute.
            return member.root === member || member.owner !== subject.candidate ? member
                : this.schema.asDeclared(member, new Set([...types].filter(t => t !== subject.candidate)));
        }));
        if (!slot) fail(at, 'navigation-end-unresolved', `Expected one declaration of ${name} across receiver alternatives.`);
        this.observer?.insight?.readRelation(this.schema, at, name, slot, 'property');
        if (slot.equation) this.compute(slot.equation, slot.root.owner, slot.root);
        if (slot.relation) this.computeRelation(slot);
        const existence = Existence.of(this.schema);
        if (!subject.outlived && !subject.named && !subject.assumed && subject.alternatives.length && subject.alternatives.every(r => existence.isEnd(slot, r.types))) this.notify('warning', at, 'end-of-existing',
            `${slot.owner}.${name} says when an instance of ${slot.owner} ceased to exist, and ${spoken(subject.path) ?? 'this'} stands for what exists. So there is never a value here. ` +
            'A planned end is an attribute without "@end". What has to be remembered is said with events, whose links stay.');
        const items = receivers.flatMap(x => [...slot.read(x)]);
        const alternatives = this.alternatives(slot.target);
        return { ...values(slot.kind, items, alternatives, subject.single && slot.bounds.upper === 1), lack: this.lackOf(subject, slot, name),
            outlived: existence.mayLeadToFormer(slot) ? `${slot.owner}.${name}` : undefined, member: slot,
            bounds: stepped(boundsOf(subject), this.mayHaveLapsed(subject, slot) ? { ...this.multiplicity(slot), lower: 0 } : this.multiplicity(slot)),
            given: slot.bounds.lower ? `${slot.owner}.${name} is ${slot.label}` : this.schema.least(slot) ? 'every specific of a complete set has one' : 'the definition of its type tests for one' };
    }

    private multiplicity(slot: Slot): Bounds {
        const known = this.multiplicities.get(slot) ?? { lower: this.schema.least(slot), upper: slot.bounds.upper };
        this.multiplicities.set(slot, known);
        return known;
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
        if (this.schema.classes.has(type)) this.checkLevel(at, name, argument, this.schema.lineageOf(type));
        const reason = this.schema.incompatibility(argument.alternatives, [this.schema.receiverOf(type)], argument.named);
        if (reason) mismatch(at, `${name} never holds for this argument, since ${reason}.`);
    }

    private predicate(at: Location, name: string, args: Values[], others: () => Iterable<string>): boolean {
        if (args.length === 2 ? !this.schema.relates(name) : !this.schema.classes.has(name) && !this.schema.isDatatype(name)) this.unresolved(at, name, args);
        const sides = (args.length === 2 ? this.schema.sides(name) : this.schema.isStructured(name) ? [name] : []).map(type => this.schema.kindOfType(type));
        for (const [i, arg] of args.entries()) {
            if (arg.kind !== (sides[i] ?? 'entity')) mismatch(at, `${name} expects ${this.expected(sides[i])}${new Set(sides).size > 1 ? ` as its ${i ? 'second' : 'first'} argument` : ''}.`);
            if (!arg.single) fail(at, 'operand-may-be-multivalued', `${name} expects single arguments.`);
        }
        const [left, right] = args.map(a => [...a.items][0]);
        if (args.length === 1 && sides[0] === 'data') {
            this.schema.referToValue(at, name);
            this.checkArgument(at, name, args[0], name);
            return left !== undefined && this.schema.hasValue(name, left);
        }
        if (args.length === 1) {
            this.schema.tested(at, name, 'predicate-unresolved', others);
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
        const fits = (slot: Slot) => !this.schema.incompatibility(args[0].alternatives, [this.schema.receiverOf(slot.owner)], args[0].named) &&
            !this.schema.incompatibility(args[1].alternatives, [this.schema.receiverOf(slot.target)], args[1].named);
        const slot = this.schema.association(at, name, undefined, undefined, others, fits);
        this.checkArgument(at, name, args[0], slot.owner);
        this.checkArgument(at, name, args[1], slot.target);
        this.observer?.insight?.readRelation(this.schema, at, name.slice(name.lastIndexOf('.') + 1), slot, 'method');
        this.computeRelation(slot);
        return slot.read(left).has(right);
    }

    /** Whether a type lists its instances, as far as is known of it: one that is named, or any that a variable can stand for. */
    private requireListed(at: Location, { named, items, alternatives }: Values): void {
        const { lineage } = this.schema, types = named ? [...items] : [...items, ...alternatives.flatMap(({ bases = new Set() }) => [...bases].filter(t => ![...bases].some(other => other !== t && lineage.get(other)!.has(t))))];
        for (const type of types) {
            const unlisted = this.schema.unlisted(type);
            if (unlisted) fail(at, 'binding-over-datatype', unlisted);
        }
    }

    /** What takes arguments in logic and in other languages, and is none of the types and relations that do here. */
    private unresolved(at: Location, name: string, args: Values[]): void {
        const [first] = args, member = first?.kind === 'entity' && args.length < 3
            ? this.schema.slots.find(s => s.name === name && first.alternatives.some(r => r.types.has(s.owner))) : undefined;
        if (member) {
            const path = `${spoken(first.path) ?? 'x'}.${name}`, value = spoken(args[1]?.path) ?? 'y', isSingle = member.bounds.upper === 1;
            fail(at, 'predicate-unresolved', `${name} is a member of ${member.owner} and no ${args[1] ? 'relation' : 'type'}. ` +
                `Write "${!args[1] ? path : isSingle ? `${path} = ${value}` : `${value} in ${path}`}".`, { remedy: readAsPath(at, name, isSingle) });
        }
        const meant = meaningOf(name, args.length, spoken(first?.path), n => this.schema.slots.some(s => s.name === n));
        if (meant) fail(at, 'predicate-unresolved', meant, { remedy: restated(at, n => this.schema.declares(n)) });
    }

    private expected(kind: Kind = 'entity'): string {
        return kind === 'entity' ? 'entities' : kind === 'data' ? 'a value of a datatype' : kind.startsWith('enum ') ? `a literal of ${kind.slice(5)}` : `a ${kind}`;
    }

    run(expr: Expression, context: Context = {}, report: Report = this.axiom, expected?: Kind): Result {
        return evaluate(expr, this.scope(context), this.present(context), report, expected);
    }

    /** Whether a formula is true. What is no formula is reported where it stands. */
    private holds(body: Expression, context: Context, report: Report, absent?: Report): boolean {
        return formula(body, this.run(body, context, report), this.scope(context), absent);
    }

    private present({ self, bindings }: Context): Set<string> {
        return new Set([...self ? [self] : [], ...bindings?.values() ?? []].flatMap(value => this.guaranteed(value)));
    }

    private named(at: Location, name: string, others?: () => Iterable<string>, remedy?: Remedy): Values {
        try {
            this.schema.entity(at, name, { code: 'navigation-end-unresolved', others, remedy });
        } catch (error) {
            if (error instanceof StateError && !error.consequent) this.unknown.add(error.diagnostic);
            throw error;
        }
        return this.entity(name, at);
    }

    /** A literal or a value of a datatype, whose name says already what kind of thing it is. */
    private constant(at: Location, type: string, value: string): Values {
        const kind = this.schema.kindOfType(type);
        return { ...kind === 'entity' ? { ...this.entity(value, at), named: undefined } : values(kind, [value], this.alternatives(type), true), constant: true };
    }

    private entity(name: string, at: Location): Values {
        const current = this.population.types.get(name)!;
        const receiver = this.population.history?.receiver(name, current) ?? this.schema.receiver(this.population.former.get(name) ?? current, name);
        // A query or an expectation that is read before any definition is evaluated can ask about members of a type that only a definition gives.
        if (this.staticOnly && /^(query|state)/.test(at.source)) receiver.former = new Set([...current, ...this.reachable({ ...values('entity', []), alternatives: [receiver] }, 'types')
            .flatMap(([type]) => [...this.schema.lineage.get(type)!])]);
        // Whoever tests a type for a value usually means its instances.
        const given = this.schema.classes.has(name) ? `it names the type itself, and its instances are ${name}.instances` : 'it names an individual';
        return { ...values('entity', [name], [receiver], true), path: name, named: true, given };
    }

    private scope({ self, sites, helpers, bindings = new Map() }: Omit<Context, 'bindings'> & { bindings?: Bindings }): Scope {
        const implicit = (name: string) => !!self && !bindings.has(name) && name !== 'self' &&
            this.schema.isMember({ source: helpers?.source }, self.alternatives[0].types, name);
        // A block adds its own auxiliaries to those of the document. They read
        // the `self` of the block and none of the variables bound where used.
        const reusable = (name: string): Auxiliary & Helper | undefined => {
            const block = helpers?.block?.auxiliaries.find(a => a.name === name);
            const auxiliary = block ?? helpers?.document.find(a => a.name === name);
            if (auxiliary && this.circular.has(auxiliary)) fail(auxiliary.at, 'definition-cycle', `Circular "let" through ${name}.`, { consequent: true });
            return auxiliary && { ...auxiliary, scope: this.scope(block ? { self, helpers } : { helpers: { source: helpers!.source, document: helpers!.document } }) };
        };
        const extend = (at: Location, name: string, value: Values | Deferred | Helper) => {
            if (bindings.has(name) || name === 'self' || reusable(name)) {
                fail(at, 'binding-name-conflict', `${name} is already bound here. Choose another name.`, { remedy: this.schema.rename({ ...at.written?.parts.at(-1) ?? at, text: name }) });
            }
            const innerSites = this.isObserved ? new Map(sites).set(name, at) : undefined;
            this.observer?.resolved?.(at, name, [at]);
            return this.scope({ self, helpers, sites: innerSites, bindings: new Map([...bindings, [name, value]]) });
        };
        /** The variables and the names of `let` that are used with arguments, or without them. */
        const local = (applied: boolean): string[] => [...applied ? [] : bindings.keys(),
            ...[...helpers?.block?.auxiliaries ?? [], ...helpers?.document ?? []].filter(a => !!a.parameters === applied).map(a => a.name)];
        const { inspect, observer } = this;
        const scope: Scope = {
            checkpoint: this.work && (() => this.work!.check()),
            shortCircuit: !this.staticOnly && !this.isObserved && !observer?.insight,
            inspect: inspect && ((at, subject) => inspect(at, { self, sites, helpers }, subject)),
            refer: observer?.resolved && ((at, name) => {
                const site = bindings.has(name) ? sites?.get(name) : reusable(name)?.at;
                if (site) observer.resolved!(at, name, [site]);
            }),
            observe: observer?.insight?.observe,
            implied: type => this.implied(type),
            lineage: type => this.schema.lineageOf(type) ?? [],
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
                if (at && !this.schema.isStructured(type)) this.schema.tested(at, type, 'predicate-unresolved');
                return this.schema.receiverOf(type);
            },
            extension: (at, type) => {
                const literals = this.schema.enumerations.get(type);
                if (literals) this.schema.referToValue(at, type);
                if (literals) return { ...values(this.schema.kindOfType(type), literals.map(l => `${type}.${l}`)), constant: true };
                const unlisted = this.schema.unlisted(type) ?? (this.schema.isDatatype(type) ? `${type} is a datatype, whose values cannot be listed. Name the values, as in "x: ages".` : undefined);
                if (unlisted) fail(at, 'binding-over-datatype', unlisted);
                // What the variable goes through could also have been a path that is misspelled.
                this.schema.tested(at, type, undefined, () => [...local(false), ...self ? this.schema.memberNames(at, self.alternatives[0].types) : []]);
                return this.navigate(at, this.named(at, type), 'instances');
            },
            guaranteed: value => this.guaranteed(value),
            bind: (at, name, value) => {
                this.schema.checkVariable(at, name);
                if (this.schema.namesClassifier(at, name)) {
                    fail(at, 'parameter-names-declaration', `The variable ${name} has the name of a type, so ${name}(x) could mean either. Choose another name.`,
                        { remedy: this.schema.rename({ ...at, text: name }) });
                }
                return extend(at, name, value);
            },
            typical: ({ name, type, typeAt }) => {
                const path = `?${name.text}@${name.line}-${name.column}`, [head] = type.split('.');
                const isPath = bindings.has(head) || implicit(head) || head !== type && (head === 'self' || this.schema.isDeclared(typeAt, head)) || reusable(head);
                if (this.schema.kindOfType(type) !== 'entity') this.schema.referToValue(typeAt, type);
                else if (!this.schema.namesClassifier(typeAt, type) && isPath) {
                    fail(typeAt, 'expected-classifier', `Only a type says what an argument can be, and ${type} stands for values. Test it in the body, as in "${name.text} in ${type}".`);
                } else this.schema.tested(typeAt, type);
                return { ...this.participant(type, undefined, path), assumed: true };
            },
            define: auxiliary => {
                this.distinct(auxiliary, self?.alternatives[0].types);
                // The same declaration is another predicate wherever the
                // names it reads have other values.
                const helper = { ...auxiliary, scope };
                this.identities.set(helper, this.identified++);
                return extend(auxiliary.at, auxiliary.name, helper);
            },
            literal: (at, type, name, typeAt) => {
                const value = this.schema.qualified(at, type, name);
                if (value !== undefined) this.schema.referToValue(typeAt, type);
                return value === undefined ? undefined : this.constant(at, type, value);
            },
            hides: (at, name, expected) => {
                const value = this.schema.literal(expected, name, at);
                if (value && implicit(name)) this.notify('warning', at, 'member-hides-declaration',
                    `${name} is a member of ${self!.alternatives[0].types.values().next().value} here and not the literal ${value}. Write self.${name} for the member, or ${value}.`, together(insert(at, 'self.', `Write "self.${name}"`), change(at, [value])));
                return implicit(name) ? value : undefined;
            },
            declared: (at, name) => this.named(at, name),
            outranks: (at, namespace) => {
                if (!implicit(namespace)) return;
                const next = at.written?.parts[0].text, [{ target }] = this.schema.named(self!.alternatives[0].types, namespace);
                const lineage = this.schema.lineageOf(target);
                // What follows can be a member of what the member leads to, or name something of the package.
                this.hiddenMember(at, namespace, !!next && !!lineage && this.schema.slots.some(s => s.name === next && lineage.has(s.owner)));
            },
            atom: (at, name, expected, present = new Set()) => {
                const bound = bindings.get(name);
                if (bound && 'items' in bound) return bound;
                const kind = kindOf(name);
                if (kind !== 'entity') return { ...values(kind, [name], [], true), constant: true };
                if (self && name === 'self') return self;
                const namespace = this.schema.isNamespace(at, name);
                if (self && implicit(name)) {
                    if (namespace) this.hiddenMember(at, name, true);
                    const hidden = this.schema.declared(at, name);
                    if (hidden) this.notify('warning', at, 'member-hides-declaration',
                        `${name} is a member of ${[...self.alternatives[0].types][0]} here and not ${hidden}. Write self.${name} to confirm the member.`, insert(at, 'self.', `Write "self.${name}"`));
                    if (!namespace) return { ...this.navigate(at, self, name), path: `self.${name}` };
                }
                if (namespace) fail(at, 'navigation-end-unresolved', `${name} names a package or an imported ontology, which has no value.`);
                const literal = this.schema.literal(expected, name, at);
                if (literal) this.schema.referToValue(at, literal);
                if (literal) return this.constant(at, literal.slice(0, literal.lastIndexOf('.')), literal);
                return this.named(at, name, () => [...this.schema.literalNames(expected), ...local(false), ...self ? ['self', ...this.schema.memberNames(at, self.alternatives[0].types)] : []],
                    self && this.schema.classesDeclaring(name).some(type => classesOf('self', present).includes(type)) ? insert(at, 'self.', `Write "self.${name}"`) : undefined);
            },
            kindOfType: name => this.schema.kindOfType(name),
            expects: of => this.schema.expects(of),
            sides: name => this.schema.sides(name).map(type => this.schema.expects(type)),
            datatype: (name, given) => this.schema.structure(name, given),
            navigate: (at, subject, name, closure) => this.navigate(at, subject, name, closure),
            checkLevel: (at, name, argument, types) => this.checkLevel(at, name, argument, types),
            incompatibility: (left, right, named) => this.schema.incompatibility(left, right, named),
            predicate: (at, name, args) => this.predicate(at, name, args, () => [...local(true), ...args.length === 1 ? ['some', 'no', 'one', 'not'] : []])
        };
        return scope;
    }

    private hiddenMember(at: Location, name: string, isMember: boolean): void {
        this.notify('warning', at, 'path-head-hides-member',
            `${name} names a package or an imported ontology here, and not the member of the same name. Write self.${name} for the member.`, isMember ? insert(at, 'self.', `Write "self.${name}"`) : undefined);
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
        if (block && !this.schema.classes.has(block.owner)) return;
        const members = block && this.schema.lineage.get(block.owner);
        const distinct = own.filter(auxiliary => attempt(this.observer, () => {
            this.distinct(auxiliary, members);
            if (visible.find(a => a.name === auxiliary.name) !== auxiliary) {
                fail(auxiliary.at, 'binding-name-conflict', `${auxiliary.name} already names another "let" in scope.`);
            }
            this.observer?.resolved?.(auxiliary.at, auxiliary.name, [auxiliary.at]);
        }));
        const visit = (auxiliary: Auxiliary, path: Auxiliary[]): void => {
            if (this.circular.has(auxiliary)) return;
            if (path.includes(auxiliary)) {
                for (const each of path.slice(path.indexOf(auxiliary))) this.circular.add(each);
                fail(auxiliary.at, 'definition-cycle', `Circular "let" through ${[...path, auxiliary].map(a => a.name).join(' → ')}.`);
            }
            const names = mentioned(auxiliary.body);
            for (const other of visible) if (names.has(other.name)) visit(other, [...path, auxiliary]);
        };
        for (const auxiliary of own) attempt(this.observer, () => visit(auxiliary, []));
        const self = block && this.self(block.owner);
        for (const auxiliary of distinct) attempt(this.observer, () =>
            checkAuxiliary(auxiliary, this.scope({ self, helpers }), new Set(self && this.guaranteed(self)), this.axiom));
    }

    check(): StateDiagnostic[] {
        for (const helpers of this.schema.helpers) this.checkHelpers(helpers);
        for (const [name, def] of this.schema.definitions) this.compute(def, name);
        for (const slot of this.schema.relations) this.computeRelation(slot);
        // Recheck the original predicate over the final, guarded links.
        for (const def of this.plans.keys()) {
            const candidates = this.candidates(def.name);
            const isSound = attempt(this.observer, () => {
                for (const x of candidates.length ? candidates : [undefined]) {
                    const holds = this.holds(def.body, { helpers: def.helpers, self: this.self(def.name, x, 'self', true) }, this.reporting(def.name));
                    if (x && holds !== this.population.has(x, def.name)) {
                        fail(def.at, 'membership-contradicts-definition', `${def.name}(${x}) disagrees with its computed links.`);
                    }
                }
            });
            if (!isSound) this.failed.add(def);
        }
        // Nothing else explains why these have no plan.
        for (const [def, error] of this.refused) if (!this.failed.has(def)) attempt(this.observer, () => { throw error; });
        for (const slot of this.schema.slots) if (slot.equation) this.compute(slot.equation, slot.owner, slot);
        this.isConcluded = !this.staticOnly;
        const issues: StateDiagnostic[] = [];
        if (!this.staticOnly) {
            issues.push(...this.population.check());
            for (const [{ source, line, column }, message, about] of this.excesses()) {
                issues.push({ source, line, column, code: 'definition-exceeds-ground', message, about });
            }
            for (const [code, message, about] of this.breaches()) {
                const { source, line, column } = this.schema.placeOf(about[0]);
                issues.push({ source, line, column, code, message, about });
            }
        }
        for (const slot of this.schema.relations) {
            const compared = !this.staticOnly && slot.relation!.stereotype === 'comparative' && !slot.defined;
            const found = compared ? this.discrepancy(slot) : undefined;
            const { source, line, column } = this.schema.vocabulary.location(slot.relation!);
            if (found) issues.push({ source, line, column, code: 'comparative-not-supervenient', ...found });
        }
        for (const [type] of this.schema.definitions) for (const entity of this.instances(type)) {
            const claim = this.population.claimed(entity, type);
            if (claim) this.notify('information', claim.at, 'domain-rests-on-claim',
                `${type}(${entity}) holds, but only ${claim.endpoint ? `the link ${claim.endpoint}` : `the claim ${claim.type}(${entity})`} makes ${entity} an instance of ${enumerate(claim.types)}. State that independently.`);
        }
        if (this.staticOnly) this.undeclared.push(...this.test(() => {}).filter(d => this.unknown.has(d)));
        for (const def of this.schema.invariants) attempt(this.observer, () => {
            const { at: { source, line, column }, name } = def;
            for (const { entity, found, about } of this.exceptions(def)) {
                issues.push({ source, line, column, code: 'invariant-violated', message: `${name} fails${entity ? ' for ' + entity : ''}${found}`, about });
            }
        });
        for (const def of this.schema.conjectures) attempt(this.observer, () => {
            const { at: { source, line, column }, name } = def, exceptions = [...this.exceptions(def, this.supposing)], [first] = exceptions;
            if (!first) return;
            // One counterexample refutes it as much as many do.
            const entities = exceptions.flatMap(({ entity }) => entity ?? []), shown = entities.length > 4 ? [...entities.slice(0, 3), `${entities.length - 3} more`] : entities;
            this.refuted.push({ source, line, column, code: 'conjecture-refuted', about: exceptions.flatMap(({ about }) => about ?? []), message: `${name} is false${shown.length ? ' for ' + enumerate(shown) : ''}${exceptions.length > 1 ? '.' : first.found}` +
                ' This state satisfies the axioms, so the conjecture does not follow from them.', remedy: this.expecting(def) });
        });
        for (const def of this.schema.independences) attempt(this.observer, () => {
            const { at: { source, line, column } } = def, [exception] = this.exceptions(def, this.supposing);
            if (!this.staticOnly) this.independences.push({ source, line, column, holds: !exception });
        });
        if (this.staticOnly) return issues;
        for (const slot of this.schema.uniques) {
            const { source, line, column } = this.schema.vocabulary.location(slot.declarations[0]);
            for (const { found, about } of this.repeated(this.instances(slot.owner), [slot])) issues.push({ source, line, column, code: 'unique-violated',
                message: `${slot.owner}.${slot.name} is unique. ${found}`, about });
        }
        return issues;
    }

    /** Lets a state say that it refutes a conjecture. */
    private expecting({ at }: Definition): Remedy | undefined {
        const references = References.of(this.schema), statement = references.at(at), written = statement && references.to(statement, !!statement.name);
        return written ? expected(written) : undefined;
    }

    /** What makes something an instance of a defined type, as the end of a sentence. */
    grounds(type: string, entity: string): string {
        const def = this.schema.definitions.get(type)!, context = { helpers: def.helpers, self: this.self(type, entity, entity, true) };
        return this.schema.historical.has(def) ? '' : whereTrue(def.body, this.scope(context), this.present(context));
    }

    /** The instances for which a proposition is false, or one exception without an instance if it is about none. */
    private *exceptions(def: Definition, report = this.axiom): Generator<{ entity?: string } & Failing> {
        const { owner, body, helpers } = def, slots = this.schema.properties.get(def);
        // What the instances have together is wrong with none of them alone.
        if (slots) {
            const instances = this.staticOnly ? [] : this.instances(owner!);
            for (const { found, about } of body.op === 'unique' ? this.repeated(instances, slots) : this.cycles(instances, slots[0])) yield { found: `. ${found}`, about };
            return;
        }
        const domain = owner ? this.instances(owner) : [];
        for (const entity of domain.length ? domain : [undefined]) {
            const context = { self: owner ? this.self(owner, entity) : undefined, helpers }, holds = this.holds(body, context, report);
            if (!this.staticOnly && !holds && (!owner || entity)) yield { entity, found: this.because(body, context),
                about: entity ? [entity] : exceptionsTo(body, this.scope(context), this.present(context)) };
        }
    }

    place(context: Context): Place {
        return { scope: this.scope(context), facts: this.present(context) };
    }

    typical(type: string, path: string, candidate = false): Values {
        return candidate ? this.self(type, undefined, path, true) : this.participant(type, undefined, path);
    }

    possible(type: string, classifier: string): boolean {
        return this.possibleReceiver(type, classifier);
    }

    selectable(subject: Values, step: string): string[] {
        return this.reachable(subject, step).map(([type]) => type);
    }

    /** What in the state makes a formula false. A static check reads one without a state. */
    private because(body: Expression, context: Context): string {
        return this.staticOnly ? '.' : because(body, this.scope(context), this.present(context));
    }

    /**
     * What the state expects and does not give. A static check reads the
     * formulas for their names alone: which types an individual has, and so
     * which members, is only known once the definitions are computed.
     */
    test(report: Report): StateDiagnostic[] {
        const issues: StateDiagnostic[] = [];
        for (const { at, name, body, helpers } of this.schema.expectations) {
            try {
                if (this.holds(body, { helpers }, report, report)) continue;
                issues.push({ source: at.source, line: at.line, column: at.column, code: 'expectation-failed',
                    message: `"${name}" is false in this state${this.because(body, { helpers })}` });
            } catch (error) {
                if (!(error instanceof StateError)) throw error;
                issues.push(error.diagnostic);
            }
        }
        return issues;
    }

    // An explicit definition replaces what its ground would supply, but the
    // ground still states a necessary condition (§2.7).
    private *excesses(): Generator<[Location, string, string[]]> {
        for (const [def, grounds] of this.schema.founded) {
            this.readGrounds(grounds);
            const events = [...new Set(grounds.map(g => g.event))].join(' or ');
            for (const x of this.instances(def.name)) {
                if (!this.isFounded(x, grounds)) yield [def.at, `${def.name}(${x}) has no founding ${events}.`, [x]];
            }
        }
        for (const { predicate, relation, witnesses, data } of this.schema.relations) {
            for (const { left, right } of witnesses ?? []) for (const slot of [left, right]) this.computeRelation(slot);
            for (const [a, bs] of witnesses ? data : []) for (const b of bs) {
                const witnessed = witnesses!.some(({ ground, left, right }) =>
                    this.instances(ground).some(w => left.read(w).has(a) && right.read(w).has(b)));
                if (!witnessed) yield [predicate?.at ?? this.schema.vocabulary.location(relation!),
                    `${relation!.name ?? predicate?.name ?? relation!.targetMeta?.name ?? 'The relation'}(${a}, ${b}) has no ${witnesses![0].ground} that relates the two.`, [a, b]];
            }
        }
    }

    // Pairs whose aspects have the same values have to compare alike (§2.7.4).
    // Which attributes count for an aspect, and what an absent or repeated
    // one says, is still open, so only complete and unique values are compared.
    private discrepancy(slot: Slot): { message: string; about: string[] } | undefined {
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
                return { about: [yes.a, yes.b, no.a, no.b], message: `${name}(${yes.a}, ${yes.b}) holds and ${name}(${no.a}, ${no.b}) does not, though each ${aspects.join(' and ')} has the same values. ` +
                    `The relation is derived from ${aspects.join(' and ')}, so both have to hold or neither.` };
            }
        }
        return undefined;
    }

    private profile(bearer: string, aspects: string[]): string | undefined {
        const characterizations = this.schema.relations.filter(s => s.relation!.stereotype === 'characterization');
        const profiles = aspects.map(aspect => {
            const [quality, ...others] = this.instances(aspect).filter(q => characterizations.some(s => s.read(q).has(bearer)));
            const attributes = quality && !others.length ? this.schema.attributesOf(this.population.types.get(quality)!) : [];
            const known = attributes.every(s => s.bounds.upper === 1 && s.read(quality).size === 1);
            return attributes.length && known ? attributes.map(s => `${s.root.owner}.${s.name}=${[...s.read(quality)][0]}`).join() : undefined;
        });
        return profiles.length && profiles.every(p => p !== undefined) ? JSON.stringify(profiles) : undefined;
    }

    // The instances that share a value of each member are one failure. An
    // instance without a value for some member has no combination to share.
    // Two that share several values are reported once, with all of them.
    private *repeated(instances: string[], slots: Slot[]): Generator<Failing> {
        const groups = new Map<string, string[]>();
        for (const x of instances) {
            const combinations = slots.reduce<string[][]>((found, slot) => found.flatMap(c => [...slot.read(x)].map(v => [...c, v])), [[]]);
            for (const key of combinations.map(c => JSON.stringify(c))) groups.set(key, [...groups.get(key) ?? [], x]);
        }
        const shared = [...new Map([...groups.values()].flatMap(group => group.length > 1 ? [[group.join('\n'), group]] : [])).values()];
        for (const group of shared) {
            if (shared.some(other => other.length > group.length && group.every(x => other.includes(x)))) continue;
            const isSame = slots.every(slot => slot.bounds.upper === 1);
            const values = slots.map(slot => `${slot.name} ${enumerate([...slot.read(group[0])].filter(v => group.every(x => slot.read(x).has(v))))}`);
            yield { found: `${enumerate(group)} ${isSame ? 'have the same' : 'share'} ${enumerate(values)}.`, about: group };
        }
    }

    private *cycles(instances: string[], slot: Slot): Generator<Failing> {
        for (const cycle of cyclesThrough(instances, x => slot.read(x))) yield { found: `${cycle.join(' → ')} is a cycle.`, about: cycle };
    }

    /** What contradicts UFO whatever the ontology is about, with those involved. It is reported at the first of them. */
    private *breaches(): Generator<[string, string, string[]]> {
        const { bindings, dependences, orders } = Commitments.of(this.schema);
        const cyclic: Record<Hierarchy['code'], [string, string]> = {
            'parthood-cycle': ['parts', 'Nothing is a part of itself'],
            'constitution-cycle': ['constitutions', 'What constitutes something is not constituted by it'],
            'inherence-cycle': ['inherences', 'What bears something does not inhere in it'],
            'historical-dependence-cycle': ['historical dependences', 'What something depends on historically does not depend on it in turn']
        };
        for (const { code, startOf } of HIERARCHIES) for (const cycle of this.cyclesOf(startOf)) {
            yield [code, `The ${cyclic[code][0]} form a cycle, ${cycle.join(' → ')}. ${cyclic[code][1]}, so one of these links is wrong.`, cycle];
        }
        for (const { type, slots } of bindings) for (const x of this.instances(type)) {
            const bound = new Set(slots.flatMap(s => [...s.read(x)]));
            // A value that a multiplicity asks for as well is reported there.
            if (bound.size > 1 || slots.some(s => this.population.has(x, s.owner) && s.read(x).size < s.bounds.lower)) continue;
            yield ['relator-binds-one', `${x} binds ${bound.size ? `only ${[...bound][0]}` : 'nothing'}. A relator binds at least two individuals, so ${bound.size && slots.length > 1 ? 'one of its ends has to name another' : 'name the others'}.`, [x, ...bound]];
        }
        for (const { slot, bearers } of dependences) for (const [x, ys] of slot.data) for (const y of ys) {
            if (bearers.some(b => b.read(x).has(y))) yield ['depends-on-bearer', `${x} inheres in ${y} and depends on it externally. An extrinsic mode depends on something other than its bearer, so one of these links is wrong.`, [x, y]];
        }
        for (const { code, link, earlier, later } of orders) for (const x of this.staticOnly ? [] : [...this.instances(link?.owner ?? earlier.slot.owner), ...this.population.former.keys()]) for (const y of link ? link.read(x) : [x]) {
            const [first, last] = [earlier, later].map(({ slot, isLinked }) => [isLinked ? y : x, slot] as const);
            for (const a of first[1].read(first[0])) for (const b of last[1].read(last[0])) {
                if (incomparable(a, b) || compareTemporal(a, b) <= 0) continue;
                const found = `${first[0]}.${first[1].name} = ${a} comes after ${last[0]}.${last[1].name} = ${b}`;
                yield [code, code === 'end-before-beginning' ? `${found}. Nothing ends before it begins, so one of the two is wrong.`
                    : code === 'part-outside-event' ? `${found}, and ${y} is a part of ${x}. A part of an event lies within its time, so a value or the link is wrong.`
                    : `${found}, and ${x} participates in ${y}. A participant exists at some time during the event, so a value or the link is wrong.`, [x, y]];
            }
        }
    }

    /** The cycles through several relations, each followed from the end that is given for it. */
    private cyclesOf(startOf: (relation: Relation) => 'source' | 'target' | undefined): Iterable<string[]> {
        const next = new Map<string, Set<string>>();
        for (const [relation, slot] of this.schema.orientations) {
            const start = startOf(relation);
            for (const [x, ys] of start ? (start === 'source' ? slot : slot.inverse!).data : []) {
                next.set(x, new Set([...next.get(x) ?? [], ...ys]));
            }
        }
        return cyclesThrough(next.keys(), x => next.get(x) ?? []);
    }
}

/** A shortest cycle through each start that no earlier one covers, from that start back to it. */
function* cyclesThrough(starts: Iterable<string>, next: (x: string) => Iterable<string>): Generator<string[]> {
    const covered = new Set<string>();
    for (const start of starts) {
        if (covered.has(start)) continue;
        const previous = new Map<string, string>();
        const queue = [start];
        for (const x of queue) {
            for (const y of next(x)) {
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
        yield [start, ...cycle];
    }
}

// In `definition: worksFor(e, o) iff some e.employments` everyone employed works everywhere.
function unusedParticipants(schema: Schema): StateDiagnostic[] {
    return schema.relations.flatMap(({ predicate: def, owner, target }) => {
        if (!def || def.end) return [];
        const { at: { source, line, column }, name } = def, names = mentioned(def.body);
        // A bare member is read from `self`.
        const members = schema.lineageOf(def.parameter === 'self' ? owner : target);
        const implicit = [...names].some(n => navigation.includes(n) || schema.slots.some(s => s.name === n && members.has(s.owner)));
        return [def.parameter!, def.second!].filter(p => !names.has(p) && !(p === 'self' && implicit)).map(p => ({ source, line, column, code: 'relation-participant-unused',
            message: `The definition of ${name} never uses ${p}, so the relation holds with every entity at that end or with none.` }));
    });
}

/** Evaluate one complete standalone state in a fresh, isolated workspace. If a text describes several, `stateName` says which one. */
export async function evaluateState({ stateName, ...request }: StateRequest & { stateName?: string }): Promise<StateResult> {
    if (request.bases) return evaluateInput(request);
    const { text, bases, problems } = selected({ source: 'state', text: request.state }, stateName);
    if (!bases) return { diagnostics: [...problems], answers: [] };
    const found = await evaluateInput({ ...request, state: text, bases });
    return problems.length ? { ...found, diagnostics: [...problems, ...found.diagnostics] } : found;
}

/** Check a simulator play-out through the selected zero-based position. */
export function evaluateHistory(request: HistoryRequest): Promise<StateResult> {
    return evaluateInput(request);
}

/** Check signatures, definitions and invariants without requiring a state. */
export function checkAxioms(request: AxiomRequest): Promise<StateResult> {
    return evaluateInput(request, true);
}

/** More queries about an ontology, which depend on what its axioms say. Those that cannot be read are left out. */
export type Further = (schema: Schema) => readonly string[];

/**
 * The axioms in first-order logic, for a translation, with the facts of a
 * state if there is one. Axioms with an error have no meaning to translate.
 */
export async function resolveAxioms(request: TranslationRequest, linked?: Vocabulary, further?: Further): Promise<{ found: StateResult; theory?: Theory }> {
    checkProofRequest(request);
    const { found, theory } = await evaluateOnce(request, true, {}, linked);
    try {
        return { found, theory: found.diagnostics.length ? undefined : theory?.(further) };
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        return { found: { ...found, diagnostics: [error.diagnostic] } };
    }
}

/** Reuse the server's linked structural documents under its workspace lock. */
export function checkStandalone(model: Vocabulary, axioms: readonly AxiomDocument[], state?: string,
    { evaluate = false, queries, bases, names, insight, unsaved, budget, settling, unsaid }: { evaluate?: boolean; queries?: readonly string[]; bases?: readonly string[]; unsaved?: Unsaved } & Findings = {}): Promise<StateResult> {
    const file = model.root.root!;
    return evaluateInput({ ontology: file.textDocument.getText(), ontologyPath: file.uri.fsPath, axioms, unsaved,
        ...state === undefined ? {} : { state, bases, queries } }, !evaluate || state === undefined, model, { names, insight, budget, settling, unsaid });
}

/** The same for a history, whose types are not linked again as those of a state are. */
export function checkHistory(model: Vocabulary, request: Omit<HistoryRequest, 'ontology' | 'ontologyPath'>): Promise<StateResult> {
    return evaluateInput({ ...request, ontology: model.root.root!.textDocument.getText() }, false, model);
}

/** What an editor asks a check to fill in beside its diagnostics. */
interface Findings {
    names?: NamedPlace[];
    insight?: Insight;
    budget?: EvaluationBudget;
    settling?: Settling;
    /** For whoever has a use for a state that lacks only what no fact can say. That is then listed here, and is no error. */
    unsaid?: string[];
}

/**
 * What a state describes. An evaluation that ended early may not have computed all of it. Then the facts are read
 * again without one, and as far as they can be read, they are all that is known.
 */
export interface Settled {
    schema: Schema;
    population: Population;
    isConcluded(): boolean;
    /** The document of a place, which the evaluator knows by a label. */
    nameOf(source: string): string;
}

/** Filled in by an evaluation. Its findings then say which individuals each of them is about. */
export interface Settling { settled?: Settled }

/** An evaluation ends at its first error, so a static check then looks for all of them. */
async function evaluateInput(request: AxiomRequest | StateRequest | HistoryRequest, staticOnly = false, linked?: Vocabulary, findings: Findings = {},
    imports: Imports = {}): Promise<StateResult> {
    const { settling } = findings;
    try {
        return await evaluateControlled(request, staticOnly, linked, findings, imports);
    } catch (error) {
        if (!(error instanceof EvaluationInterrupted)) throw error;
        // Whatever can be found without evaluating anything is as true as before.
        const { found, undeclared } = findings.budget?.canceled?.() ? { found: { diagnostics: [], answers: [] } } : await evaluateOnce(request, true, imports, linked, { settling });
        return { ...naming(found, undeclared), answers: [], incomplete: error.message };
    }
}

async function evaluateControlled(request: AxiomRequest | StateRequest | HistoryRequest, staticOnly: boolean, linked: Vocabulary | undefined,
    { names, insight, budget, settling, unsaid }: Findings, imports: Imports): Promise<StateResult> {
    const result = await evaluateOnce(request, staticOnly, imports, linked, { names, insight, budget, settling, unsaid });
    // A check evaluates every state. One that is meant to violate something can say so, and whatever else is violated is a mistake.
    if (staticOnly && !result.found.diagnostics.length && 'state' in request) {
        const evaluated: Findings = { names: names && [], insight: insight && new Insight(), budget, settling };
        let found: StateResult;
        try {
            ({ found } = await evaluateOnce(request, false, imports, result.model, evaluated));
        } catch (error) {
            if (!(error instanceof EvaluationInterrupted)) throw error;
            return { ...naming(result.found, result.undeclared), incomplete: error.message };
        }
        if (names) {
            const key = ({ source, line, column }: NamedPlace) => JSON.stringify([source, line, column]);
            const known = new Set(names.map(key));
            names.push(...evaluated.names!.filter(n => !known.has(key(n))));
        }
        insight?.add(evaluated.insight!);
        return evaluatedState(result.found, result.title!, result.isInherited, naming(found, result.undeclared));
    }
    const isUntested = result.isTest && result.found.diagnostics.length > 0;
    if (staticOnly || !(result.stopped || isUntested) || 'history' in request) return result.found;
    const { found, undeclared } = await evaluateOnce(request, true, imports, result.model, { settling });
    return result.stopped && found.diagnostics.length ? found : naming(result.found, undeclared);
}

/** An evaluation can end before it reads what the state expects. That an individual is missing can be the reason, so its name is reported too. */
function naming(found: StateResult, undeclared: readonly StateDiagnostic[] = []): StateResult {
    const key = ({ source, line, column, code }: StateDiagnostic) => JSON.stringify([source, line, column, code]), known = new Set(found.diagnostics.map(key));
    return { ...found, diagnostics: [...found.diagnostics, ...undeclared.filter(d => !known.has(key(d)))] };
}

const isRefutation = ({ code }: StateDiagnostic) => code === 'conjecture-refuted';

type IsInherited = (at: Location) => boolean;

/**
 * Many states can violate one invariant or refute one conjecture, so what is found elsewhere is reported at the state.
 * What is wrong with a variant is no mistake of the state that it starts from.
 */
const within = (d: StateDiagnostic, { source, line, column }: Location, isInherited: IsInherited): StateDiagnostic => d.source === source && !isInherited(d) ? d : { ...d, source, line, column };

/** What a check says of a state that it has evaluated. Which side of an independence claim the state is on is nothing to report. */
function evaluatedState(read: StateResult, title: Location, isInherited: IsInherited, { independences: _, ...found }: StateResult): StateResult {
    const together = (kind: 'warnings' | 'information' | 'hints') => {
        const all = [...read[kind] ?? [], ...(found[kind] ?? []).map(d => isRefutation(d) ? within(d, title, isInherited) : d)];
        return all.length ? { [kind]: [...new Map(all.map(d => [JSON.stringify(d), d])).values()] } : {};
    };
    return { ...found, ...together('warnings'), ...together('information'), ...together('hints'), diagnostics: found.diagnostics.map(d =>
        VIOLATIONS.has(d.code) || isInherited(d) ? within(d, title, isInherited) : d) };
}

interface Evaluation {
    found: StateResult;
    /** Whether a place is that of a state from which the one evaluated starts. */
    isInherited: IsInherited;
    model?: Vocabulary;
    stopped?: boolean;
    /** Of a state, where a check reports what the axioms say of it. */
    title?: Location;
    /** Whether the state says what it expects. */
    isTest?: boolean;
    /** The names in what the state expects that nothing has. */
    undeclared?: StateDiagnostic[];
    theory?: (further?: Further) => Theory;
}

/**
 * The errors of each document from its beginning to its end. They are found in
 * the order of the checks. Another place of the same error stays next to it.
 */
function inOrder(diagnostics: StateDiagnostic[], leading: ReadonlyMap<StateDiagnostic, StateDiagnostic>): StateDiagnostic[] {
    const sources = [...new Set(diagnostics.map(d => d.source))];
    const place = (d: StateDiagnostic) => { const { source, line, column } = leading.get(d) ?? d; return [sources.indexOf(source), line, column]; };
    return [...diagnostics].sort((a, b) => { const [x, y] = [place(a), place(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
}

/** The axioms that the imports of an ontology bring along, once each group of them has been checked on its own. */
interface Imports {
    checked?: ImportedAxioms[];
    own?: readonly AxiomDocument[];
    /** The ontology with the types that some states introduce, by their headers. A check and an evaluation read the same ones. */
    extended?: Map<string, Promise<Vocabulary>>;
}

/** The part of a file that describes one state. Everything else in its text is blank. */
function outside(text: string): IsInherited {
    const tokens = tokenize('state', text).slice(0, -1), [first] = tokens, last = tokens.at(-1);
    const isBefore = (a: Location, b: Location) => a.line < b.line || a.line === b.line && a.column < b.column;
    return at => at.source === 'state' && !!first && (isBefore(at, first) || isBefore(last!, at));
}

/** Resolve the root once for file-backed evaluations. Explicit documents, even an empty list, override it. */
function declaredAxioms(model: Vocabulary, unsaved: Unsaved = new Map()): AxiomDocument[] {
    const { root, publication } = model;
    if (!root.declaration?.axioms.length || !root.root) return [];
    const header = root.root.uri.toString();
    if (root.root.uri.scheme !== 'file') {
        fail(axiomPlace('ontology', root.declaration, 0), 'publication-configuration',
            'Supply ontologyPath to resolve the declared .axioms files or pass their texts in axioms.');
    }
    const problem = readSelections(publication, unsaved).problems.find(p => p.source === header);
    if (problem) throw new StateError(problem);
    return root.declaration.axioms.map(name => publication.axiomDocument(root.root!, name, unsaved));
}

/**
 * An importing ontology can reuse a word of the ontology that it imports, so
 * an error in the axioms of the latter is found in its own terms. Everything
 * after that can take for granted that each name in them means something.
 */
async function checkImported(vocabulary: Vocabulary, at: Location, own: readonly AxiomDocument[], unsaved?: Unsaved): Promise<ImportedAxioms[]> {
    const imported = importedAxioms(vocabulary, unsaved), all = [...imported, { unit: vocabulary.root, documents: own }];
    for (const { unit, documents, problem } of imported) {
        const { uri, textDocument } = unit.root!, reach = closureOf(unit);
        const checked = all.filter(other => other.unit !== unit && reach.has(other.unit));
        const error = problem ?? (await evaluateInput({ ontology: textDocument.getText(), ontologyPath: uri.fsPath, axioms: documents },
            true, new Vocabulary(unit, vocabulary.publication), undefined, { checked })).diagnostics
            // In a circle of imports, those of the other ontologies are found where these are checked.
            .find(d => d.source === 'ontology' || documents.some(({ source }) => source === d.source));
        if (!error) continue;
        const file = decodeURIComponent((error.source === 'ontology' ? uri.path : error.source).split(/[\\/]/).at(-1)!);
        fail(at, 'imported-axioms-invalid', `The axioms of ${unit.name} come with its import, and line ${error.line} of ${file} has an error. ${error.message}`);
    }
    return imported;
}

/** What follows from the facts of a state that another one starts from, as far as it can be told of one that violates something. */
function concluded(schema: Schema, population: Population): (type: string, entity: string) => string {
    const refused = new Map<Definition, StateError>(), evaluator = new Evaluator(schema, population, endpointPlans(schema, refused), refused, () => {});
    try {
        evaluator.check();
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
    }
    return (type, entity) => evaluator.grounds(type, entity);
}

/** For a supertype that a state misspells, which Tonto's own linker looks for. */
const supertypeNear = (at: Location, vocabulary: Vocabulary, { classifiers }: Input) => onPage(at, page => {
    const classes = vocabulary.packages.flatMap(pkg => pkg.declarations.flatMap(d => isClassDeclaration(d) ? [vocabulary.key(d)] : []));
    return similar(at, page.tokens[page.index(at)]?.text ?? '', () => [...classes, ...classifiers.map(c => c.text)])(new Map([[at.source, page]]));
});

/** Names another ontology in a header, whose fourth word is the name. */
const headerOf = (at: Location, name: string) => onPage(at, page => {
    const { offset, text } = page.tokens[3];
    return [repair(`Change to "${name}"`, [page.edit(offset, offset + text.length, name)])];
});

async function evaluateOnce(request: AxiomRequest | StateRequest | HistoryRequest, staticOnly: boolean, imports: Imports, linked?: Vocabulary, { names, insight, budget, settling, unsaid }: Findings = {}): Promise<Evaluation> {
    const notices = new Notices(), doubts: StateDiagnostic[] = [];
    // The axioms of an imported ontology are checked for errors alone.
    const isImported = !!imports.checked;
    let instant: number | undefined;
    const files = new Map<string, string>(), brought = new Set<string>();
    const pages = new Map<string, Page>(), nameOf = (source: string) => files.get(source) ?? source;
    const report = ({ remedy, slot: _, unsaid: __, about, ...d }: StateDiagnostic): StateDiagnostic => {
        const repairs = remedy?.(pages).map(r => ({ ...r, edits: r.edits.map(e => ({ ...e, source: nameOf(e.source) })) }));
        return { ...d, source: nameOf(d.source), message: instant === undefined ? sentence(d.message) : `At position ${instant}: ${d.message}`, ...repairs?.length ? { repairs } : {}, ...settling && about?.length ? { about } : {} };
    };
    let violations: ExpectedViolations | undefined, variant: Variant | undefined;
    const bases = 'state' in request ? request.bases ?? [] : [], isInherited: IsInherited = bases.length && 'state' in request ? outside(request.state) : () => false;
    /** What is wrong with a state that this one starts from, where it is written. */
    const elsewhere = new Set<StateDiagnostic>();
    const about: Pick<Evaluation, 'title' | 'isTest' | 'isInherited'> = { isInherited }, refuted: StateDiagnostic[] = [];
    /** If an evaluation ends early, `isLeft` tells whether something else would be wrong with a state that expects what it violates. */
    const finish = (all: StateDiagnostic[], answers: StateResult['answers'] = [], isLeft = () => formulas.length + violations!.absent(all).length > 0): StateResult => {
        // This state is not corrected by a change of the one that it starts from.
        const found = all.map(d => {
            if (!isInherited(d)) return d;
            const own = { ...d, remedy: undefined, ...staticOnly && about.title && !elsewhere.has(d) && { line: about.title.line, column: about.title.column } };
            leading.set(own, own);
            return own;
        });
        const isExpected = (d: StateDiagnostic) => !!violations?.covers(d), diagnostics = found.filter(d => !isExpected(d)), known = found.filter(isExpected);
        // It can be the point of a state to violate this.
        const listing = !staticOnly && 'state' in request ? violations?.listing(diagnostics) : undefined, marked = listing?.length && !isLeft() ? expected(...listing) : undefined;
        const reported = marked ? diagnostics.map(d => ({ ...d, remedy: together(d.remedy, marked) })) : staticOnly ? inOrder(diagnostics, leading) : diagnostics;
        const result: StateResult = { diagnostics: reported.map(report), answers };
        if (known.length) result.expected = known.map(report);
        instant = undefined;
        // What can be said of imported axioms is said where they are checked on their own.
        const [warnings, information, hints] = (['warning', 'information', 'hint'] as const).map(s => notices.of(s, diagnostics).filter(d => !brought.has(d.source) && !isInherited(d)).map(report));
        const unexpected = refuted.filter(d => !isExpected(d)).map(report);
        if (warnings.length + unexpected.length + doubts.length) result.warnings = [...warnings, ...unexpected, ...doubts];
        if (information.length) result.information = information;
        if (hints.length) result.hints = hints;
        if (brought.size) result.imported = [...brought].map(label => files.get(label)!);
        return result;
    };
    const violated: StateDiagnostic[] = [];
    let formulas: readonly Definition[] = [];
    const errors: StateDiagnostic[] = [], leading = new Map<StateDiagnostic, StateDiagnostic>(), lost = new Set<string>();
    let index: Names | undefined, model = linked;
    const tolerate = ({ diagnostic, related }: StateError) => {
        const text = (d: StateDiagnostic) => [d.source, d.line, d.column, d.code, d.message].join(' ');
        for (const d of [diagnostic, ...related.filter(d => !isInherited(d))]) {
            if (errors.some(e => text(e) === text(d))) continue;
            errors.push(d);
            leading.set(d, diagnostic);
        }
    };
    const resolved: Observer['resolved'] = names && ((...found) => index!.add(...found));
    const quoted: Observer['quoted'] = names && ((...found) => index!.quote(...found));
    const observer: Observer | undefined = staticOnly ? { lost, tolerate, resolved, quoted, insight } : (names || insight) && { resolved, quoted, insight };
    const collect = (schema: Schema, population: Population) => {
        names?.push(...index!.all.filter(found => !isInherited(found)).map(found => ({ ...found, source: nameOf(found.source), targets: found.targets.map(t => ({ ...t, source: nameOf(t.source) })) })));
        insight?.complete(schema, nameOf, staticOnly ? undefined : population);
    };
    try {
        const { ontology, ontologyPath: path } = request;
        // Link before adding state headers. A local type cannot repair the ontology.
        let vocabulary = model ??= await link(ontology, path);
        const { name } = vocabulary.root;
        const documents = typeof request.axioms === 'string' ? [{ source: 'axioms', text: request.axioms }]
            : request.axioms ?? (imports.own ??= declaredAxioms(vocabulary, request.unsaved));
        const start = { source: 'state' in request ? 'state' : documents.length ? 'axioms 1' : 'ontology', line: 1, column: 1 };
        if (documents.length) files.set('axioms 1', documents[0].source);
        const imported = imports.checked ??= await checkImported(vocabulary, start, documents, request.unsaved), qualifications = qualificationsOf(vocabulary, imported);
        const axioms = documents.map(({ source, text }, i) => {
            // A file named "state" must not get the state's visibility.
            const label = `axioms ${i + 1}`;
            files.set(label, source);
            pages.set(label, pageOf(label, text, 'axioms'));
            const input = parseInput('axioms', text, label, qualifications, observer);
            if (input.header && input.ontology !== name) {
                fail(input.header, 'wrong-ontology', `Expected axioms of ${name}, found axioms of ${input.ontology}.`, { remedy: headerOf(input.header, name) });
            }
            return input;
        });
        axioms.push(...readImported(vocabulary, imported, documents, source => {
            const label = `axioms ${files.size + 1}`;
            files.set(label, source);
            brought.add(label);
            return label;
        }));
        if ('state' in request) pages.set('state', pageOf('state', request.state, 'state'));
        const unnamed = new Set<string>(), others: Input[] = [], ofOther = (error: unknown): never => {
            if (error instanceof StateError) elsewhere.add(error.diagnostic);
            throw error;
        };
        let state: Input;
        try {
            for (const text of bases) others.push(parseInput('state', text, 'state', qualifications, undefined, unnamed));
        } catch (error) {
            // What is wrong with this one is worth knowing as well.
            if (staticOnly && 'state' in request) parseInput('state', request.state, 'state', qualifications, observer);
            ofOther(error);
        }
        state = 'state' in request ? parseInput('state', request.state, 'state', qualifications, observer, unnamed)
            : 'history' in request ? historyDeclarations(vocabulary, request.history, request.position) : emptyInput();
        about.title = state.title;
        // A state whose header cannot be read names no ontology either.
        if ('state' in request && (others[0] ?? state).ontology !== name && !errors.some(e => e.source === 'state')) {
            const { source, line, column } = tokenize('state', bases[0] ?? request.state)[0], at = { source, line, column };
            try {
                fail(at, 'wrong-ontology', `Expected a state of ${name}.`, { remedy: others.length ? undefined : headerOf(at, name) });
            } catch (error) {
                if (others.length) ofOther(error);
                throw error;
            }
        }
        for (const input of [...axioms, state]) for (const declared of input.lost) lost.add(declared);
        const texts = documents.map(({ text }, i) => [`axioms ${i + 1}`, text] as const), extended = imports.extended ??= new Map(), original = vocabulary;
        index = names && new Names('state' in request ? [...texts, ['state', request.state]] : texts, vocabulary.qualifiers);
        const linked = (state: Input): Promise<Vocabulary> => {
            if (!state.classifiers.length) return Promise.resolve(original);
            if (!extended.has(state.structure)) extended.set(state.structure, link(ontology, path, { base: original, state }));
            return extended.get(state.structure)!;
        };
        if (!others.length) for (const removal of state.removals) attempt(observer, () => fail(removal.at, 'without-no-base',
            'This state starts from no other one, so there is nothing to leave out. Write "state … like … { … }" for a variant of another state of this file.'));
        // Without its header it does not say what it changes.
        const { base } = state;
        if (others.length && base) {
            try {
                state = (variant = await variantOf(others, state, { axioms, linked, concluded }, observer, { lost, resolved: resolved && ((at, ...found) => { if (at.source === 'state' && !isInherited(at)) resolved(at, ...found); }) })).input;
            } catch (error) {
                if (!(error instanceof StateError) || !isInherited(error.diagnostic)) throw error;
                const { code, line, message } = error.diagnostic;
                // Its author may expect it, and then nothing is reported there.
                if (VIOLATIONS.has(code)) fail(base, 'state-reference-unresolved', `What ${base.text} describes cannot be determined, so no state can start from it. On line ${line}: ${message}`);
                ofOther(error);
            }
        }
        if (state.classifiers.length) {
            try {
                vocabulary = await linked(state);
            } catch (error) {
                if (!(error instanceof StateError)) throw error;
                for (const d of [error.diagnostic, ...error.related]) if (d.code === 'linking-error') d.remedy = supertypeNear(d, vocabulary, state);
                if (!staticOnly) throw error;
                tolerate(error);
                for (const { text } of state.classifiers.splice(0)) lost.add(text);
            }
        }
        about.isTest = state.expectations.length + state.violations.length > 0;
        const schema = new Schema(vocabulary, state, axioms, notices.add, observer);
        violations = new ExpectedViolations(schema, state.violations);
        formulas = state.expectations;
        schema.checkBases();
        for (const w of unusedParticipants(schema)) notices.add('warning', w, w.code, w.message);
        const refused = new Map<Definition, StateError>(), plans = endpointPlans(schema, staticOnly ? refused : undefined);
        const analysis = new Analysis(schema);
        for (const Check of [Checks, Lasting, Partitions]) attempt(observer, () => { errors.push(...new Check(schema, analysis, notices.add).errors); });
        if (errors.length && !staticOnly) return { found: finish(errors), model, stopped: true, ...about };
        const history = 'history' in request ? new Timeline(schema, name, request.history) : undefined;
        const facts = schema.classified([...axioms, state].flatMap(d => d.facts));
        const last = 'position' in request ? request.position : 0;
        const work = !staticOnly && budget ? new EvaluationWork(budget) : undefined;
        let evaluator!: Evaluator, population!: Population;
        const refutations = new Map<string, StateDiagnostic>();
        for (let i = 0; i <= last; i++) {
            work?.check();
            if (history) instant = i;
            population = new Population(schema, history?.begin(i, facts) ?? facts, history);
            population.depart(isInherited);
            // Assigned below, unless something ends the evaluation before that.
            if (settling && !settling.settled?.isConcluded()) settling.settled = { schema, population, nameOf, isConcluded: () => !!(evaluator as Evaluator | undefined)?.isConcluded };
            const remaining = variant?.remaining(schema, population) ?? [];
            if (remaining.length && !staticOnly) return { found: finish(remaining), model, stopped: true, ...about };
            errors.push(...remaining);
            evaluator = new Evaluator(schema, population, plans, refused, notices.add, staticOnly, undefined, work);
            const checked = evaluator.check(), issues = unsaid ? checked.filter(d => d.unsaid === undefined) : checked;
            unsaid?.push(...checked.flatMap(d => d.unsaid ?? []));
            history?.finish(population);
            violated.push(...errors, ...!remaining.length && !staticOnly ? variant?.remaining(schema, population) ?? [] : [], ...issues);
            // A conjecture that fails at one position of a history needs no further counterexample.
            for (const d of evaluator.refuted) {
                const key = [d.source, d.line, d.column].join(' ');
                if (!refutations.has(key)) refutations.set(key, instant === undefined ? d : { ...d, message: `At position ${instant}: ${d.message}` });
            }
            // Without an evaluation, there is no telling what the state violates, and another error can prevent one.
            if (!staticOnly) violated.push(...violations.unclear(issues.length ? issues : evaluator.refuted));
            else if (violated.length) violated.push(...violations.unclear(violated, false));
            const undeclared = staticOnly ? evaluator.undeclared : [];
            // Without another error, an evaluation follows, and these are reported with what it finds.
            if (violated.length) violated.push(...undeclared);
            if (staticOnly || violated.some(d => !violations!.covers(d))) {
                // The names of what the state expects are known even so.
                if (observer && !staticOnly) evaluator.test(() => {});
                collect(schema, population);
                const documents = new Map([...files].map(([label, file]) => [label, { file, imported: brought.has(label) }]));
                const settled = population, asked = (text: string, i: number): Asked => {
                    const expr = schema.ranges.expression(parseQuery(text, i, qualifications)), result = evaluator.run(expr, {}, () => {});
                    return { text, expr, kind: typeof result === 'boolean' ? 'boolean' : result.kind, isFormula: typeof result === 'boolean' };
                };
                const theory = (queries: readonly string[] = [], further?: Further) => new TheoryBuilder(schema, settled, evaluator, plans).build(documents, 'state' in request && !!request.state,
                    [...queries.map(asked), ...(further?.(schema) ?? []).flatMap((text, i) => {
                        try {
                            return [{ ...asked(text, queries.length + i), optional: true }];
                        } catch (error) {
                            if (!(error instanceof StateError)) throw error;
                            return [];
                        }
                    })]);
                // These deductions use standalone presence and endpoint typing. Keep them
                // out of shared resolution and never use them to skip a history check.
                let said: Pick<Theory, 'excluded' | 'redundant'> = {};
                if (staticOnly && texts.length && !isImported && !violated.length && !('state' in request || 'history' in request)) {
                    const individual = new Individual(theory()), isOwn = (at: Location) => texts.some(([label]) => label === at.source), emptiness = new Emptiness(individual, isOwn, notices.add);
                    said = { excluded: emptiness.reported, redundant: new Redundancy(individual, emptiness.found, isOwn, notices).reported };
                }
                const isLeft = () => violations!.absent(violated).length + evaluator.test(() => {}).length > 0;
                return { found: finish(violated, [], isLeft), model, ...about, undeclared: undeclared.map(report), theory: further => ({ ...theory('queries' in request ? request.queries : undefined, further), ...said }) };
            }
        }
        instant = undefined;
        // The author of a query sees its answer, so a value that may be absent
        // is worth a warning there and is evaluated all the same.
        const doubt: Report = Object.assign((({ source, line, column }, code, message) => {
            // The body of a quantifier is evaluated once for each value.
            if (!doubts.some(d => d.source === source && d.line === line && d.column === column && d.message === message)) {
                doubts.push({ source, line, column, code, message });
            }
        }) satisfies Report, { notify: asking(notices.add) });
        // What breaks an axiom is no counterexample to what follows from them.
        if (!violated.length) refuted.push(...refutations.values());
        const failed = [...violations!.absent([...violated, ...refuted]), ...evaluator.test(Object.assign((...found: Parameters<Report>) => doubt(...found), { notify: doubt.notify, settled: true }))];
        collect(schema, population);
        const answers = ('queries' in request ? request.queries ?? [] : []).map((query, index) => ({
            query, result: render(evaluator.run(schema.ranges.expression(parseQuery(query, index, qualifications)), {}, doubt))
        }));
        const found = finish([...violated, ...failed], answers, () => false);
        if (refuted.length) found.refuted = refuted.map(d => {
            const { source, line, column } = d, { name } = schema.conjectures.find(({ at }) => at.source === source && at.line === line && at.column === column)!;
            return { source: nameOf(source), line, column, name, ...violations!.covers(d) && { isExpected: true as const }, ...settling && d.about?.length ? { about: d.about } : {} };
        });
        if (evaluator.independences.length) found.independences = evaluator.independences.map(one => ({ ...one, source: nameOf(one.source) }));
        const count = formulas.length + violations!.refuted(refuted);
        // Everything has been evaluated, so there is no more to find by reading it again.
        return { found: count && !failed.length ? { ...found, tested: count } : found, isInherited };
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        tolerate(error);
        // An expected violation can end the evaluation before the other expectations are tested.
        const isExpected = !staticOnly && violations && errors.every(d => violations!.covers(d));
        return { found: finish(isExpected ? [...errors, ...violations!.untested(errors, formulas)] : errors), model, stopped: true, ...about };
    }
}
