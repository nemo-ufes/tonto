import { collection, evaluate, formula, kindOf, mismatch, render, values, type Result, type Values } from './expressions.js';
import { Population } from './population.js';
import { schemaFor, type Schema, type Slot } from './schema.js';
import { fail, parseInput, parseQuery, StateError, type Definition, type Expression, type Location, type StateDiagnostic } from './syntax.js';

export interface StateRequest {
    ontology: string;
    state: string;
    axioms?: string;
    queries?: readonly string[];
}

export interface StateResult {
    diagnostics: StateDiagnostic[];
    answers: { query: string; result: string }[];
}

const navigation = ['types', 'instances', 'supertypes', 'subtypes'];

class Evaluator {
    private readonly active = new Set<Definition>();
    private readonly done = new Set<Definition>();

    constructor(private readonly schema: Schema, private readonly population: Population) {}

    private compute(def: Definition, owner: string, slot?: Slot): void {
        if (this.done.has(def)) return;
        if (this.active.has(def)) fail(def.at, 'definition-cycle', `Circular definition of ${def.name}.`);
        this.active.add(def);
        const type = this.schema.classes.get(owner)!;
        const parents = type.specializes.map(p => p.ref!.name);
        const candidates = slot ? this.instances(owner) :
            this.instances(parents[0]).filter(x => parents.slice(1).every(p => this.instances(p).includes(x)));
        // Resolve names and check the body even for an empty candidate domain.
        for (const entity of candidates.length ? candidates : [undefined]) {
            const self = values('entity', entity ? [entity] : [], this.schema.lineage.get(owner), true);
            const value = this.run(def.body, self, def.parameter);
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

    private navigate(at: Location, subject: Values, name: string): Values {
        if (subject.kind !== 'entity') mismatch(at, `${name} requires an entity.`);
        const receivers = [...subject.items];
        if (name === 'types') {
            for (const def of this.schema.definitions.values()) this.compute(def, def.name);
            return values('entity', receivers.flatMap(x => [...this.population.types.get(x)!]));
        }
        if (navigation.includes(name)) {
            for (const x of receivers) {
                if (!this.schema.classes.has(x)) mismatch(at, `${x} is not a classifier.`);
            }
            if (name === 'instances') {
                const types = receivers.flatMap(x => [...this.schema.lineage.get(x)!]);
                return values('entity', receivers.flatMap(x => this.instances(x)), types);
            }
            const classes = [...this.schema.classes.keys()];
            return values('entity', receivers.flatMap(x => classes.filter(y => x !== y &&
                (name === 'supertypes' ? this.schema.lineage.get(x)!.has(y) : this.schema.lineage.get(y)!.has(x)))));
        }
        const slot = this.schema.member(at, subject.types, name);
        if (slot.equation) this.compute(slot.equation, slot.owner, slot);
        const items = receivers.flatMap(x => [...slot.read(x)]);
        return values(slot.kind, items, this.schema.lineage.get(slot.target), subject.single && slot.bounds.upper === 1);
    }

    private predicate(at: Location, name: string, args: Values[]): boolean {
        for (const arg of args) {
            if (arg.kind !== 'entity') mismatch(at, `${name} expects entities.`);
            if (!arg.single) fail(at, 'operand-may-be-multivalued', `${name} expects single arguments.`);
        }
        const [left, right] = args.map(a => [...a.items][0]);
        if (args.length === 1) {
            const type = this.schema.classifier(at, name);
            if (left && type.stereotype === 'type' && !this.schema.classes.has(left)) {
                mismatch(at, `${name} classifies types, but ${left} is an individual.`);
            }
            return this.instances(name).includes(left);
        }
        if (args.length !== 2) mismatch(at, 'Expected one or two arguments.');
        return this.schema.association(at, name).read(left).has(right);
    }

    run(expr: Expression, self?: Values, parameter?: string): Result {
        return evaluate(expr, {
            atom: (at, name) => {
                const kind = kindOf(name);
                if (kind !== 'entity') return values(kind, [name], [], true);
                if (self && name === (parameter ?? 'self')) return self;
                if (self && !parameter && (navigation.includes(name) ||
                    this.schema.slots.some(s => s.name === name && self.types.has(s.owner)))) {
                    return this.navigate(at, self, name);
                }
                this.schema.entity(at, name);
                return values('entity', [name], this.population.types.get(name), true);
            },
            navigate: (at, subject, name) => this.navigate(at, subject, name),
            predicate: (at, name, args) => this.predicate(at, name, args)
        });
    }

    check(): void {
        for (const [name, def] of this.schema.definitions) this.compute(def, name);
        for (const slot of this.schema.slots) if (slot.equation) this.compute(slot.equation, slot.owner, slot);
        this.population.check();
        for (const { owner, body, name, at } of this.schema.invariants) {
            const domain = owner ? this.instances(owner) : [];
            for (const entity of domain.length ? domain : [undefined]) {
                const self = owner ? values('entity', entity ? [entity] : [], this.schema.lineage.get(owner), true) : undefined;
                const holds = formula(at, this.run(body, self));
                if (!holds && (!owner || entity)) {
                    const detail = body.op === '=' ? ` Found ${render(this.run(body.args[0], self))}, expected ${render(this.run(body.args[1], self))}.` : '';
                    fail(at, 'invariant-violated', `${name} fails${entity ? ' for ' + entity : ''}.${detail}`);
                }
            }
        }
    }
}

/** Evaluate one complete standalone state in a fresh, isolated workspace. */
export async function evaluateState(request: StateRequest): Promise<StateResult> {
    try {
        const ontology = parseInput('ontology', request.ontology);
        const axioms = parseInput('axioms', request.axioms ?? '');
        const state = parseInput('state', request.state);
        if (state.ontology !== ontology.ontology) {
            fail({ source: 'state', line: 1, column: 1 }, 'wrong-ontology', `Expected a state of ${ontology.ontology}.`);
        }
        const schema = await schemaFor(ontology, state, axioms);
        const population = new Population(schema, [...ontology.facts, ...axioms.facts, ...state.facts]);
        const evaluator = new Evaluator(schema, population);
        evaluator.check();
        const answers = (request.queries ?? []).map((query, index) => ({
            query, result: render(evaluator.run(parseQuery(query, index)))
        }));
        return { diagnostics: [], answers };
    } catch (error) {
        if (error instanceof StateError) return { diagnostics: [error.diagnostic], answers: [] };
        throw error;
    }
}
