import type { OntologicalNature } from '../generated/ast.js';
import { classifiesOnly } from '../utils/nature-reasoning.js';
import { ordinaryPairDefault, settlingEventSide } from '../validation/relation-nature-checks.js';
import { isRigid } from '../validation/stereotype-model.js';
import type { Population } from './population.js';
import type { Receiver } from './expressions.js';
import type { Schema, Slot } from './schema.js';
import { fail, memberOf, type Fact, type Location } from './syntax.js';
import { location, readFrames, type Frame, type Pair, type SimulationHistory } from './simulator.js';

// Orient each fixed relation from the entity whose origin or completion
// establishes the tuple. A participation in a running process stays current.
function settlement(slot: Slot, schema: Schema): Slot | undefined {
    const r = slot.relation!, classifies = (type: string, nature: OntologicalNature) => classifiesOnly(schema.classes.get(type)!, nature);
    switch (r.stereotype) {
        case 'historicalDependence': case 'presence': return slot;
        case 'bringingAbout': case 'triggering': return slot.inverse;
        case 'constitution': if (classifies(slot.owner, 'events') && classifies(slot.target, 'events')) return slot;
    }
    const side = settlingEventSide(r);
    if (side) return side === 'source' ? slot : slot.inverse;
}

export class Timeline {
    private readonly frames: Frame[];
    private readonly ends = new Map<Slot, Slot>();
    private readonly known = new Map<string, Set<string>>();
    private readonly timeless = new Set<string>();
    private readonly past: Map<string, Set<string>>[] = [];
    private readonly observed = new Map<string, Set<string>>();
    private readonly retained = new Map<Slot, Map<string, Set<string>>>();
    private readonly previousValues = new Map<Slot, Map<string, readonly string[]>>();
    private readonly previousPairs = new Map<Slot, Map<string, Set<string>>>();
    private position = 0;

    constructor(private readonly schema: Schema, ontology: string, history: SimulationHistory) {
        for (const slot of schema.relations) {
            const end = settlement(slot, schema);
            if (end) this.ends.set(slot, end);
        }
        this.frames = readFrames(schema, ontology, history, this.ends, this.known);
        for (const state of history.states) {
            for (const entry of Object.values(state.individuals)) if (entry.nature === 'abstract') this.timeless.add(entry.id);
        }
        this.attributeParts();
    }

    private get current(): Frame { return this.frames[this.position]; }

    active(id: string, frame = this.current): boolean {
        // A literal and a value of a datatype are there whether or not anything has them.
        return frame.present.has(id) || this.schema.typeOf(id) !== undefined || (this.schema.classes.has(id) && this.schema.locations.get(id)!.source !== 'state');
    }

    receiver(id: string, current: Set<string>): Receiver {
        const former = this.observed.get(id);
        const types = current.size ? current : former ?? this.known.get(id) ?? current;
        return { ...this.schema.receiver(types, id), former };
    }

    // A completed part may be waiting for a particular whole. The eventual
    // attribution justifies deferral but contributes no queryable pair yet.
    private attributeParts(): void {
        for (const [i, frame] of this.frames.entries()) {
            for (const { slot, source, target } of frame.links) {
                const end = this.partsOf(slot);
                if (!end) continue;
                const [whole, part] = end === slot ? [source, target] : [target, source];
                if (!frame.settled.has(whole)) continue;
                for (let j = i - 1; j >= 0 && this.frames[j].occurring.has(whole); j--) {
                    const pending = this.frames[j].pending;
                    if (!pending.has(end.inverse!)) pending.set(end.inverse!, new Set());
                    pending.get(end.inverse!)!.add(part);
                }
            }
        }
    }

    /** The end of an event at its parts. What constitutes an event can finish before it, as a part does. */
    private partsOf(slot: Slot): Slot | undefined {
        const end = this.ends.get(slot), kind = slot.relation!.stereotype!;
        return ['structural', 'temporal', 'participational'].includes(kind) || kind === 'constitution' && end === slot ? end : undefined;
    }

    pending(slot: Slot, part: string): boolean {
        if (this.current.pending.get(slot)?.has(part)) return true;
        // Which whole a definition gives to a part shows only once the whole
        // has finished, so one that goes on can still be it.
        return !!slot.relation && slot.defined && this.partsOf(slot.forward) === slot.inverse
            && [...this.current.occurring].some(whole => this.known.get(whole)!.has(slot.target));
    }

    begin(position: number, assertions: Fact[]): Fact[] {
        this.position = position;
        this.checkSignature(location(position));
        for (const { slot, source, target } of this.current.links) {
            for (const [id, end] of [[source, slot.inverse!], [target, slot]] as const) if (end.kind === 'entity' && !this.schema.locations.has(id)) {
                fail(location(position), 'missing-endpoint-evidence', `No evidence for endpoint ${id}.`);
            }
        }
        // What a value consists of is the same at every position.
        for (const slot of this.schema.slots) for (const owner of [...slot.data.keys()]) if (slot.relation || !this.schema.isDatatype(slot.owner) && !this.schema.isValue(owner)) slot.data.delete(owner);
        for (const [end, owners] of this.retained) {
            for (const [owner, values] of owners) for (const value of values) end.link(owner, value);
        }
        const scoped = assertions.filter(f => {
            if (f.kind === 'membership' && isRigid(this.schema.classifier(f.at, f.type).stereotype)) {
                const types = this.known.get(f.entity) ?? new Set<string>();
                for (const t of this.schema.lineage.get(f.type)!) types.add(t);
                this.known.set(f.entity, types);
                return this.active(f.entity);
            }
            if (f.kind === 'slot' && this.schema.classes.has(f.entity) &&
                [...this.schema.slots, ...this.schema.refinements].some(s => !s.relation && s.constant && s.name === f.member)) return true;
            // Nothing changes about something that is outside time.
            if (f.kind === 'slot' && [...this.known.get(f.entity) ?? this.schema.lineage.get(this.schema.typeOf(f.entity) ?? '') ?? []].some(t => classifiesOnly(this.schema.classes.get(t)!, 'abstract-individuals'))) return this.active(f.entity);
            fail(f.at, 'missing-temporal-scope', 'A contingent ontology assertion needs a temporal scope.');
        });
        return [...scoped, ...this.current.facts];
    }

    private checkSignature(at: Location): void {
        for (const id of this.timeless) {
            if (!this.active(id)) fail(at, 'missing-timeless-individual', `${id} is abstract and must be present at every position.`);
        }
        for (const name of this.frames[this.position - 1]?.created.keys() ?? []) {
            if (!this.current.created.has(name)) fail(at, 'type-disappeared', `${name} must persist even with no instances.`);
        }
        for (const [name, { stereotype, parents }] of this.current.created) {
            const type = this.schema.classes.get(name)!;
            if (this.position && !this.frames[0].created.has(name) &&
                isRigid(type.stereotype) && classifiesOnly(type, 'abstract-individuals')) {
                fail(at, 'late-timeless-classifier', `${name} rigidly classifies abstract individuals and must exist from the start.`);
            }
            const expected = this.schema.lineage.get(name)!;
            const actual = new Set([name]);
            for (const parent of parents) {
                if (!this.schema.classes.has(parent) || !this.active(parent) || parent === name) {
                    fail(at, 'unavailable-supertype', `${name} requires an existing supertype ${parent}.`);
                }
                for (const ancestor of this.schema.lineage.get(parent)!) actual.add(ancestor);
            }
            if (stereotype !== type.stereotype ||
                expected.size !== actual.size || [...expected].some(t => !actual.has(t))) {
                fail(at, 'type-definition-changed', `${name} must keep its stereotype and supertypes from creation.`);
            }
        }
        for (const fact of this.current.facts) {
            if (fact.kind === 'membership' && !this.active(fact.type)) {
                fail(at, 'unavailable-classifier', `${fact.entity} cannot instantiate ${fact.type} before it exists.`);
            }
        }
    }

    get links(): readonly Pair[] { return this.current.links; }

    // The same evidence determines a defined relation's domain and checks
    // an asserted tuple. Include the incoming side of the first transition.
    private qualified(slot: Slot, owner: string, population: Population): Set<string> {
        const end = this.ends.get(slot)!;
        const kind = slot.relation!.stereotype;
        if (kind === 'historicalDependence') {
            // An earlier classification is sufficient even if the two
            // lifetimes never overlap. Simultaneous first appearances
            // alone supply no evidence that the dependee existed before.
            const earlier = new Set<string>();
            for (const [id, types] of this.observed) if (types.has(end.target)) earlier.add(id);
            return earlier;
        }
        const result = new Set(population.instances(end.target));
        // A process can leave in the same transition as its final event.
        // An unrelated completion confers no qualification on this pair.
        if (kind === 'constitution' || kind === 'bringingAbout') {
            for (const id of this.current.completed) {
                if (this.past[this.position - 1]?.get(id)?.has(end.target)) result.add(id);
            }
        }
        // A situation can stop obtaining before what it triggers has occurred.
        if (kind === 'triggering') {
            for (const types of this.past) for (const [id, classes] of types) if (classes.has(end.target)) result.add(id);
        }
        if (kind === 'termination') result.clear();
        if (kind === 'participation' || kind === 'termination' || kind === 'change' || kind === 'manifestation') {
            for (let i = this.position - 1; i >= 0; i--) {
                for (const [id, types] of this.past[i]) if (types.has(end.target)) result.add(id);
                if (kind === 'termination' || !this.frames[i].occurring.has(owner)) break;
            }
        }
        return result;
    }

    settlingPairs(slot: Slot, population: Population): Iterable<[string, string]> | undefined {
        const end = this.ends.get(slot);
        return end && this.newPairs(end, population);
    }

    private *newPairs(end: Slot, population: Population): Iterable<[string, string]> {
        const slot = end.forward;
        for (const owner of population.instances(end.owner)) {
            if (this.observed.has(owner)) continue;
            for (const other of this.qualified(slot, owner, population)) yield end === slot ? [owner, other] : [other, owner];
        }
    }

    finish(population: Population): void {
        const at = location(this.position);
        const previous = this.frames[this.position - 1];
        for (const event of previous?.settled ?? []) {
            if (!this.current.settled.has(event)) fail(at, 'missing-settled-event', `Missing completed event ${event}.`);
            const before = this.past[this.position - 1].get(event)!;
            const after = population.types.get(event)!;
            if (before.size !== after.size || [...before].some(t => !after.has(t))) {
                fail(at, 'event-classification-changed', `The classification of ${event} changed after completion.`);
            }
        }
        for (const slot of this.schema.relations) {
            const end = this.ends.get(slot);
            if (!end) {
                for (const [x, ys] of slot.data) for (const y of ys) {
                    if (!this.supports(population, x, slot.inverse!) || !this.supports(population, y, slot)) {
                        fail(at, 'missing-endpoint-evidence', `Expected current endpoints for (${x}, ${y}).`);
                    }
                }
                continue;
            }
            const retained = this.retained.get(end) ?? new Map<string, Set<string>>();
            this.retained.set(end, retained);
            const historical = slot.relation!.stereotype === 'historicalDependence';
            // A situation and a process enter these relations with their origin, an event with its completion.
            const atOrigin = historical || ['presence', 'bringingAbout', 'triggering'].includes(slot.relation!.stereotype!)
                && !classifiesOnly(this.schema.classes.get(end.owner)!, 'events');
            for (const [owner, others] of end.data) {
                if (this.observed.has(owner)) {
                    for (const other of others) if (!retained.get(owner)?.has(other)) {
                        fail(at, 'late-settled-link', `${owner} cannot acquire ${other} after ${atOrigin ? 'its origin' : 'completion'}.`);
                    }
                    continue;
                }
                if (!population.has(owner, end.owner) || (!atOrigin && !this.current.settled.has(owner))) {
                    fail(at, 'unsettled-endpoint', `Expected ${owner} to be ${atOrigin ? 'a newly present' : 'a completed'} ${end.owner}.`);
                }
                const allowed = this.qualified(slot, owner, population);
                for (const other of others) if (end.kind === 'entity' && !allowed.has(other)) {
                    fail(at, 'missing-endpoint-evidence', `No evidence for ${other} as ${end.target} ${historical ? 'before' : 'at'} ${owner}.`);
                }
                retained.set(owner, others);
            }
        }
        this.checkChanges(population, at);
        this.past.push(population.types);
        for (const id of this.current.present) {
            const types = this.observed.get(id) ?? new Set<string>();
            for (const type of population.types.get(id)!) types.add(type);
            this.observed.set(id, types);
        }
    }

    private supports(population: Population, x: string, end: Slot): boolean {
        return end.kind !== 'entity' || population.has(x, end.target);
    }

    // Two growing ends still allow a new link between old partners.
    // Compare only changed pairs, including those under mixed classifiers.
    private checkOrdinaryPairs(slot: Slot, population: Population, at: Location): void {
        const before = this.previousPairs.get(slot);
        const prior = this.past[this.position - 1];
        if (before && prior) {
            const eligible = (id: string, type: string) => !this.schema.classes.has(type) || this.schema.typeOf(id) !== undefined || this.current.immutable.has(id)
                && this.frames[this.position - 1].immutable.has(id)
                && prior.get(id)?.has(type) && population.has(id, type);
            for (const [from, to] of [[before, slot.data], [slot.data, before]]) {
                for (const [x, partners] of from) {
                    if (!eligible(x, slot.owner)) continue;
                    for (const y of partners) {
                        if (to.get(x)?.has(y) || !eligible(y, slot.target)) continue;
                        const name = slot.relation!.name ?? slot.name ?? slot.owner + ' to ' + slot.target;
                        fail(at, 'immutable-pair-changed', `${name}(${x}, ${y}) changed while both individuals qualified. ` +
                            'Both are intrinsically immutable. Define the relation through its external ground if it can change.');
                    }
                }
            }
        }
        // begin() clears the map. Each new population builds fresh partner sets.
        this.previousPairs.set(slot, new Map(slot.data));
    }

    // Compare the final extensions, including computed values and both
    // directions of a relation. Only adjacent applicable instants are
    // comparable. A later spell in a role is a separate open question.
    private checkChanges(population: Population, at: Location): void {
        const prior = this.past[this.position - 1];
        if (prior) {
            for (const [entity, current] of population.types) {
                const before = prior.get(entity);
                // Presence is independent of membership. A declared type
                // can exist without instantiating any higher-order type.
                if (!before || !this.active(entity) || !this.active(entity, this.frames[this.position - 1])) continue;
                for (const t of new Set([...before, ...current])) {
                    if (before.has(t) !== current.has(t) && isRigid(this.schema.classes.get(t)!.stereotype)) {
                        fail(at, 'rigid-classification-changed', `${entity} cannot ${current.has(t) ? 'gain' : 'lose'} the rigid classification ${t}.`);
                    }
                }
            }
        }
        for (const slot of [...this.schema.slots, ...this.schema.refinements]) {
            if (slot.relation && slot === slot.forward && !slot.defined && ordinaryPairDefault(slot.relation)) {
                this.checkOrdinaryPairs(slot, population, at);
            }
            if (!slot.constant && !slot.addOnly) continue;
            const previous = this.previousValues.get(slot);
            const next = new Map<string, readonly string[]>();
            for (const owner of this.schema.isDatatype(slot.owner) && slot.relation ? slot.data.keys() : population.instances(slot.owner)) {
                if (this.pending(slot, owner)) continue;
                const current = slot.read(owner);
                const values = population.sequences.get(slot.root)?.get(owner) ?? [...current];
                next.set(owner, values);
                const before = previous?.get(owner);
                if (!before) continue;
                const removed = before.filter(value => !current.has(value));
                const name = memberOf(owner, slot.name ?? slot.relation?.name ?? slot.target);
                if (slot.constant) {
                    const changed = before.length !== values.length || (slot.ordered
                        ? before.some((v, i) => v !== values[i]) : removed.length > 0);
                    if (changed) fail(at, 'const-changed',
                        `${name} is const. It changed from [${before.join(', ')}] to [${values.join(', ')}].`);
                } else if (removed.length) {
                    fail(at, 'add-only-removed', `${name} is addOnly. It lost {${removed.join(', ')}}.`);
                }
            }
            this.previousValues.set(slot, next);
        }
    }
}
