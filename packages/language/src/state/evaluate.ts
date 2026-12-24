import { collection, evaluate, formula, kindOf, mismatch, render, values, type Result, type Values } from './expressions.js';
import { Population } from './population.js';
import { Timeline } from './history.js';
import { historyDeclarations, type SimulationHistory } from './simulator.js';
import { endpointPlans, witnesses, type EndpointPlan } from './endpoints.js';
import { getDirectGeneralizations } from '../utils/generalizations.js';
import { schemaFor, type Schema, type Slot } from './schema.js';
import { fail, parseInput, parseQuery, StateError, type Definition, type Expression, type Location, type StateDiagnostic } from './syntax.js';

export interface StateRequest {
    ontology: string;
    state: string;
    axioms?: string;
    queries?: readonly string[];
}

export interface HistoryRequest extends Omit<StateRequest, 'state'> {
    history: SimulationHistory;
    position: number;
}

export interface StateResult {
    diagnostics: StateDiagnostic[];
    warnings?: StateDiagnostic[];
    answers: { query: string; result: string }[];
}

const navigation = ['types', 'instances', 'supertypes', 'subtypes'];

class Evaluator {
    private readonly active = new Set<Definition>();
    private readonly done = new Set<Definition>();
    private readonly building = new Set<Slot>();
    private readonly built = new Set<Slot>();

    constructor(private readonly schema: Schema, private readonly population: Population,
        private readonly plans: Map<Definition, EndpointPlan>) {}

    private candidates(owner: string): string[] {
        const parents = getDirectGeneralizations(this.schema.classes.get(owner)!);
        const domains = parents.map(parent => new Set(this.instances(parent.name)));
        return [...domains[0]].filter(x => domains.every(domain => domain.has(x)));
    }

    private compute(def: Definition, owner: string, slot?: Slot): void {
        if (this.done.has(def)) return;
        if (this.active.has(def)) fail(def.at, 'definition-cycle', `Circular definition of ${def.name}.`);
        this.active.add(def);
        const candidates = slot ? this.instances(owner) : this.candidates(owner);
        const plan = this.plans.get(def);
        const reached = plan && witnesses(plan, this.population);
        const grounds = this.schema.historical.get(def);
        for (const ground of grounds ?? []) {
            this.computeRelation(ground.slot);
            this.instances(ground.event);
        }
        // Resolve names and check the body even for an empty candidate domain.
        for (const entity of candidates.length ? candidates : [undefined]) {
            const self = this.self(owner, entity);
            if (grounds) {
                if (entity && grounds.some(g => [...g.slot.read(entity)].some(event =>
                    this.population.has(event, g.event)))) this.population.types.get(entity)!.add(owner);
                continue;
            }
            if (plan) {
                const alternative = plan.alternative && formula(def.at, this.run(plan.alternative, self, def.parameter));
                if (entity && (alternative || reached!.has(entity))) this.population.types.get(entity)!.add(owner);
                continue;
            }
            const rigid = !slot && this.schema.classes.get(owner)!.stereotype === 'subkind';
            const value = this.run(def.body, self, def.parameter, undefined, rigid);
            if (slot) {
                const set = typeof value === 'boolean' && slot.kind === 'boolean'
                    ? values('boolean', [String(value)], [], true) : collection(def.at, value);
                if (set.kind !== 'empty' && set.kind !== slot.kind) mismatch(def.at, `${slot.name} requires ${slot.target}.`);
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
        return this.population.instances(name);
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
        if (this.building.has(slot)) {
            const path = [...this.building, slot].map(s => s.relation!.name ?? s.name ?? s.target);
            fail(slot.predicate?.at ?? this.schema.locations.get(slot.owner)!, 'definition-cycle',
                `Circular relation definitions through ${path.join(' → ')}.`);
        }
        this.building.add(slot);
        if (slot.predicate) {
            const def = slot.predicate;
            // Check the expression once even if the product is empty.
            const test = (a?: string, b?: string) => {
                const bindings = new Map([[def.parameter!, this.self(slot.owner, a)], [def.second!, this.self(slot.target, b)]]);
                const holds = formula(def.at, this.run(def.body, undefined, undefined, bindings));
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
        } else if (slot.relation!.stereotype === 'material') {
            this.population.derive(slot, mediation => this.computeRelation(mediation));
        } else {
            // A computed specific cannot populate an ordinary general.
            // Without a cover, check those inclusions independently (§2.11).
            const branches = slot.cover ?? (slot.defined ? [] : [...slot.specifics].filter(s => !s.defined));
            for (const branch of branches) {
                this.computeRelation(branch);
                for (const [x, ys] of branch.data) for (const y of ys) slot.link(x, y);
            }
        }
        this.building.delete(slot);
        this.built.add(slot);
    }

    private self(owner: string, entity?: string): Values {
        return values('entity', entity ? [entity] : [], [this.schema.receiver(this.schema.lineage.get(owner)!)], true);
    }

    private navigate(at: Location, subject: Values, name: string, closure?: '+' | '*', rigid = false): Values {
        if (subject.kind !== 'entity') mismatch(at, `${name} requires an entity.`);
        if (rigid && ['types', 'instances', 'subtypes'].includes(name)) {
            fail(at, 'rigid-definition-reads-mutable', `${name} can change after the event completes.`);
        }
        if (closure) {
            const result = this.navigate(at, subject, name);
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
            }
            return result;
        }
        const receivers = [...subject.items];
        if (name === 'types') {
            for (const def of this.schema.definitions.values()) this.compute(def, def.name);
            return values('entity', receivers.flatMap(x => [...this.population.types.get(x)!]), [{ types: new Set(), bases: new Set() }]);
        }
        if (navigation.includes(name)) {
            const bases = subject.alternatives.map(r => r.bases ?? mismatch(at, `${name} requires classifiers.`));
            if (name === 'instances') {
                return values('entity', receivers.flatMap(x => this.instances(x)), bases.map(b => this.schema.receiver(b)));
            }
            const visible = (x: string) => !this.population.history || this.population.history.active(x);
            const classes = [...this.schema.classes.keys()].filter(visible);
            return values('entity', receivers.filter(visible).flatMap(x => classes.filter(y => x !== y &&
                (name === 'supertypes' ? this.schema.lineage.get(x)!.has(y) : this.schema.lineage.get(y)!.has(x)))),
                bases.map(b => ({ types: new Set(), bases: name === 'subtypes' ? b : new Set() })));
        }
        const members = new Set(subject.alternatives.map(r => this.schema.member(at, r.types, name, r.former)));
        const [slot] = members;
        if (members.size !== 1) fail(at, 'unresolved-member', `Expected one declaration of ${name} across receiver alternatives.`);
        if (rigid && !slot.constant) {
            fail(at, 'rigid-definition-reads-mutable', `${slot.owner}.${name} can change after the event completes.`);
        }
        if (slot.equation) this.compute(slot.equation, slot.owner, slot);
        if (slot.relation) this.computeRelation(slot);
        const items = receivers.flatMap(x => [...slot.read(x)]);
        const alternatives = slot.relation ? [this.schema.receiver(this.schema.lineage.get(slot.target)!)] : [];
        return values(slot.kind, items, alternatives, subject.single && slot.bounds.upper === 1);
    }

    private predicate(at: Location, name: string, args: Values[]): boolean {
        for (const arg of args) {
            if (arg.kind !== 'entity') mismatch(at, `${name} expects entities.`);
            if (!arg.single) fail(at, 'operand-may-be-multivalued', `${name} expects single arguments.`);
        }
        const [left, right] = args.map(a => [...a.items][0]);
        if (args.length === 1) {
            this.schema.classifier(at, name);
            if (left && !this.schema.acceptsLevel(name, this.schema.classes.has(left))) {
                mismatch(at, `${name} cannot classify ${left} at this level.`);
            }
            return this.instances(name).includes(left);
        }
        if (args.length !== 2) mismatch(at, 'Expected one or two arguments.');
        const slot = this.schema.association(at, name);
        this.computeRelation(slot);
        return slot.read(left).has(right);
    }

    run(expr: Expression, self?: Values, parameter?: string, bindings?: Map<string, Values>, rigid = false): Result {
        return evaluate(expr, {
            atom: (at, name) => {
                if (bindings?.has(name)) return bindings.get(name)!;
                const kind = kindOf(name);
                if (kind !== 'entity') return values(kind, [name], [], true);
                if (self && name === (parameter ?? 'self')) return self;
                if (self && !parameter && (navigation.includes(name) ||
                    this.schema.slots.some(s => s.name === name && self.alternatives[0].types.has(s.owner)))) {
                    return this.navigate(at, self, name, undefined, rigid);
                }
                this.schema.entity(at, name);
                const current = this.population.types.get(name)!;
                const receiver = this.population.history?.receiver(name, current) ?? this.schema.receiver(current, name);
                return values('entity', [name], [receiver], true);
            },
            navigate: (at, subject, name, closure) => this.navigate(at, subject, name, closure, rigid),
            predicate: (at, name, args) => this.predicate(at, name, args)
        });
    }

    check(): StateDiagnostic[] {
        for (const [name, def] of this.schema.definitions) this.compute(def, name);
        for (const slot of this.schema.relations) this.computeRelation(slot);
        // Recheck the original predicate over the final, guarded links.
        for (const def of this.plans.keys()) {
            for (const x of this.candidates(def.name)) {
                const holds = formula(def.at, this.run(def.body, this.self(def.name, x), def.parameter));
                if (holds !== this.population.has(x, def.name)) {
                    fail(def.at, 'membership-contradicts-definition', `${def.name}(${x}) disagrees with its computed links.`);
                }
            }
        }
        for (const slot of this.schema.slots) if (slot.equation) this.compute(slot.equation, slot.owner, slot);
        const issues = this.population.check();
        for (const { owner, body, name, at } of this.schema.invariants) {
            const domain = owner ? this.instances(owner) : [];
            for (const entity of domain.length ? domain : [undefined]) {
                const self = owner ? this.self(owner, entity) : undefined;
                const holds = formula(at, this.run(body, self));
                if (!holds && (!owner || entity)) {
                    const detail = body.op === '=' ? ` Found ${render(this.run(body.args[0], self))}, expected ${render(this.run(body.args[1], self))}.` : '';
                    issues.push({ source: at.source, line: at.line, column: at.column, code: 'invariant-violated',
                        message: `${name} fails${entity ? ' for ' + entity : ''}.${detail}` });
                }
            }
        }
        return issues;
    }
}

/** Evaluate one complete standalone state in a fresh, isolated workspace. */
export function evaluateState(request: StateRequest): Promise<StateResult> {
    return evaluateInput(request);
}

/** Check a simulator play-out through the selected zero-based position. */
export function evaluateHistory(request: HistoryRequest): Promise<StateResult> {
    return evaluateInput(request);
}

async function evaluateInput(request: StateRequest | HistoryRequest): Promise<StateResult> {
    let notices: Pick<StateResult, 'warnings'> = {};
    let instant: number | undefined;
    const report = (d: StateDiagnostic) => instant === undefined ? d : { ...d, message: `At position ${instant}: ${d.message}` };
    try {
        const ontology = parseInput('ontology', request.ontology);
        const axioms = parseInput('axioms', request.axioms ?? '');
        if (axioms.header && axioms.ontology !== ontology.ontology) {
            fail(axioms.header, 'wrong-ontology', `Expected axioms of ${ontology.ontology}, found axioms of ${axioms.ontology}.`);
        }
        const state = 'state' in request ? parseInput('state', request.state)
            : historyDeclarations(ontology.ontology, request.history, request.position);
        if ('state' in request && state.ontology !== ontology.ontology) {
            fail({ source: 'state', line: 1, column: 1 }, 'wrong-ontology', `Expected a state of ${ontology.ontology}.`);
        }
        const schema = await schemaFor(ontology, state, axioms);
        const warnings = schema.warnings();
        if (warnings.length) notices = { warnings };
        const plans = endpointPlans(schema);
        const history = 'history' in request ? new Timeline(schema, ontology.ontology, request.history) : undefined;
        const facts = [...ontology.facts, ...axioms.facts, ...state.facts];
        const last = 'position' in request ? request.position : 0;
        let evaluator!: Evaluator;
        for (let i = 0; i <= last; i++) {
            if (history) instant = i;
            const population = new Population(schema, history?.begin(i, facts) ?? facts, history);
            evaluator = new Evaluator(schema, population, plans);
            const issues = evaluator.check();
            history?.finish(population);
            if (issues.length) return { diagnostics: issues.map(report), answers: [], ...notices };
        }
        instant = undefined;
        const answers = (request.queries ?? []).map((query, index) => ({
            query, result: render(evaluator.run(parseQuery(query, index)))
        }));
        return { diagnostics: [], answers, ...notices };
    } catch (error) {
        if (error instanceof StateError) return { diagnostics: [report(error.diagnostic)], answers: [], ...notices };
        throw error;
    }
}
