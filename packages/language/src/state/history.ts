import { classifiesOnly } from '../utils/nature-reasoning.js';
import { wholeEndOf } from '../utils/relations.js';
import { isRigid } from '../validation/stereotype-model.js';
import type { Population } from './population.js';
import type { Schema, Slot } from './schema.js';
import { fail, type Fact, type Location } from './syntax.js';

// The projection of a simulator play-out needed here. Step admission and
// the reconstruction of occurrences belong to the simulator.
interface Entry {
    id: string;
    classes: readonly string[];
    values: Record<string, unknown>;
}
export interface SimulationHistory {
    states: readonly {
        individuals: Record<string, Entry & { nature: string; status: string }>;
        types: Record<string, Entry & { declared: boolean }>;
        links: readonly { relation: string; source: string; target: string; status: string }[];
    }[];
}

interface Pair { slot: Slot; source: string; target: string }
interface Frame {
    facts: Fact[];
    links: Pair[];
    present: Set<string>;
    occurring: Set<string>;
    settled: Set<string>;
    pending: Map<Slot, Set<string>>;
}

function location(i: number): Location {
    return { source: `history[${i}]`, line: 1, column: 1 };
}

function record(value: unknown): boolean {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function literal(at: Location, value: unknown): string {
    if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
        return JSON.stringify(value);
    }
    fail(at, 'unsupported-value', 'Expected a string, number or boolean.');
}

// Oriented from the settling event to its other endpoint, regardless of
// declaration direction. A process participation has no settling event.
function settlement(slot: Slot, schema: Schema): Slot | undefined {
    const r = slot.relation!;
    switch (r.stereotype) {
        case 'structural': case 'temporal': case 'participational':
            return wholeEndOf(r) === 'source' ? slot : slot.inverse;
        case 'participation': case 'creation': case 'termination':
            return classifiesOnly(schema.classes.get(slot.target)!, 'events') ? slot.inverse : undefined;
    }
}

// Resolve simulator IDs once. A name can be in scope even before its first
// appearance, but the occurrence supplies no ordinary facts until settlement.
function readFrames(schema: Schema, ontology: string, history: SimulationHistory,
    ends: Map<Slot, Slot>, known: Map<string, Set<string>>): Frame[] {
    const relations = new Map<string, Slot>();
    const qualify = (name: string) => `${ontology}::${name}`;
    for (const slot of schema.relations) {
        const r = slot.relation!;
        const key = `rel:${qualify(slot.owner)}->${qualify(slot.target)}:${r.stereotype ?? ''}:${r.name ?? ''}`;
        if (relations.has(key)) fail(location(0), 'ambiguous-relation', `Cannot distinguish simulator links for ${key}.`);
        relations.set(key, slot);
    }
    const names = new Map([...schema.classes.keys()].map(name => [qualify(name), name]));
    return history.states.map((state, i) => {
        const at = location(i);
        if (!record(state?.individuals) || !record(state.types) || !Array.isArray(state.links)) {
            fail(at, 'invalid-history', 'Expected individuals, types and links from a simulator state.');
        }
        const frame: Frame = { facts: [], links: [], present: new Set(), occurring: new Set(), settled: new Set(), pending: new Map() };
        const add = (entity: string, entry: Entry, event?: boolean) => {
            if (!Array.isArray(entry.classes) || !record(entry.values)) fail(at, 'invalid-history', `Invalid entry for ${entity}.`);
            const types = known.get(entity) ?? new Set<string>();
            known.set(entity, types);
            for (const id of entry.classes) {
                const type = names.get(id) ?? fail(at, 'unknown-classifier', `Unknown classifier ${id}.`);
                if (event !== undefined && classifiesOnly(schema.classes.get(type)!, 'events') && !event) {
                    fail(at, 'invalid-history', `${entity} must be an event.`);
                }
                for (const parent of schema.lineage.get(type)!) types.add(parent);
                if (!frame.occurring.has(entity)) frame.facts.push({ kind: 'membership', at, entity, type });
            }
            if (frame.occurring.has(entity)) return;
            frame.present.add(entity);
            for (const [member, value] of Object.entries(entry.values)) {
                const values = (Array.isArray(value) ? value : [value]).map(v => literal(at, v));
                frame.facts.push({ kind: 'slot', entity, member, values, exact: true, at });
            }
        };
        for (const [id, entry] of Object.entries(state.individuals)) {
            if (!entry || entry.id !== id || schema.classes.has(id) || !id || ['true', 'false'].includes(id) ||
                !['event', 'endurant', 'process', 'situation', 'abstract'].includes(entry.nature)) {
                fail(at, 'invalid-history', `Invalid individual ID ${id}.`);
            }
            if (!schema.locations.has(id)) schema.locations.set(id, { ...at, source: 'state' });
            const event = entry.nature === 'event';
            const valid = event ? ['occurring', 'settled'] : entry.nature === 'situation' ? ['settled']
                : entry.nature === 'abstract' ? ['timeless'] : ['mutable'];
            if (!valid.includes(entry.status)) {
                fail(at, 'invalid-history', `Invalid status for ${id}.`);
            }
            if (entry.status === 'occurring') frame.occurring.add(id);
            if (event && entry.status === 'settled') frame.settled.add(id);
            add(id, entry, event);
        }
        for (const [id, entry] of Object.entries(state.types)) {
            const name = names.get(id);
            if (!entry?.declared || !name || entry.id !== id) fail(at, 'unsupported-history-type', `Expected a declared type for ${id}.`);
            add(name, entry);
        }
        for (const link of state.links) {
            const slot = relations.get(link?.relation) ?? fail(at, 'unknown-relation', `Unknown relation ${link?.relation}.`);
            if (typeof link.source !== 'string' || typeof link.target !== 'string' ||
                !['present', 'occurring', 'settled', 'timeless'].includes(link.status)) fail(at, 'invalid-history', 'Invalid link.');
            const source = names.get(link.source) ?? link.source, target = names.get(link.target) ?? link.target;
            // A simulator may retain an ordinary past link as evidence.
            // Only the event relations above keep it in the extension.
            if (link.status === 'occurring') continue;
            if (link.status === 'settled' && !ends.has(slot) &&
                [source, target].some(id => !frame.present.has(id) && !schema.classes.has(id))) continue;
            frame.links.push({ slot, source, target });
        }
        return frame;
    });
}

export class Timeline {
    private readonly frames: Frame[];
    private readonly ends = new Map<Slot, Slot>();
    private readonly known = new Map<string, Set<string>>();
    private readonly past: Map<string, Set<string>>[] = [];
    private readonly retained = new Map<Slot, Map<string, Set<string>>>();
    private readonly constants = new Map<Slot, Map<string, Set<string>>>();
    private position = 0;

    constructor(private readonly schema: Schema, ontology: string, history: SimulationHistory, position: number) {
        if (!Array.isArray(history?.states) || !Number.isSafeInteger(position) || position < 0 || position >= history.states.length) {
            fail(location(position), 'invalid-history', 'Expected a states array and a position within it, starting at zero.');
        }
        for (const slot of schema.relations) {
            const end = settlement(slot, schema);
            if (end) this.ends.set(slot, end);
        }
        this.frames = readFrames(schema, ontology, history, this.ends, this.known);
        this.attributeParts();
    }

    private get current(): Frame { return this.frames[this.position]; }

    active(id: string): boolean {
        return this.schema.classes.has(id) || this.current.present.has(id);
    }

    receiver(id: string, current: Set<string>): Set<string> {
        return current.size ? current : this.known.get(id) ?? current;
    }

    // A completed part may be waiting for a particular whole. The eventual
    // attribution justifies deferral but contributes no queryable pair yet.
    private attributeParts(): void {
        for (const [i, frame] of this.frames.entries()) {
            for (const { slot, source, target } of frame.links) {
                if (!['structural', 'temporal', 'participational'].includes(slot.relation!.stereotype!)) continue;
                const end = this.ends.get(slot)!;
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

    pending(slot: Slot, part: string): boolean {
        return this.current.pending.get(slot)?.has(part) ?? false;
    }

    begin(position: number, assertions: Fact[]): Fact[] {
        this.position = position;
        for (const { source, target } of this.current.links) {
            for (const id of [source, target]) if (!this.schema.locations.has(id)) {
                fail(location(position), 'missing-endpoint-evidence', `No evidence for endpoint ${id}.`);
            }
        }
        for (const slot of this.schema.slots) slot.data.clear();
        for (const [end, events] of this.retained) {
            for (const [event, values] of events) for (const value of values) end.link(event, value);
        }
        const scoped = assertions.filter(f => {
            if (f.kind === 'membership' && isRigid(this.schema.classifier(f.at, f.type).stereotype)) {
                const types = this.known.get(f.entity) ?? new Set<string>();
                for (const t of this.schema.lineage.get(f.type)!) types.add(t);
                this.known.set(f.entity, types);
                return this.active(f.entity);
            }
            if (f.kind === 'slot' && this.schema.classes.has(f.entity) &&
                this.schema.slots.some(s => !s.relation && s.constant && s.name === f.member)) return true;
            fail(f.at, 'missing-temporal-scope', 'A contingent ontology assertion needs a temporal scope.');
        });
        return [...scoped, ...this.current.facts];
    }

    get links(): readonly Pair[] { return this.current.links; }

    // The same evidence determines a defined relation's domain and checks
    // an asserted tuple. Include the incoming side of the first transition.
    private qualified(slot: Slot, event: string, population: Population): Set<string> {
        const end = this.ends.get(slot)!;
        const kind = slot.relation!.stereotype;
        const result = new Set(population.instances(end.target));
        if (kind === 'termination') result.clear();
        if (kind === 'participation' || kind === 'termination') {
            for (let i = this.position - 1; i >= 0; i--) {
                for (const [id, types] of this.past[i]) if (types.has(end.target)) result.add(id);
                if (kind === 'termination' || !this.frames[i].occurring.has(event)) break;
            }
        }
        return result;
    }

    settlingPairs(slot: Slot, population: Population): Iterable<[string, string]> | undefined {
        const end = this.ends.get(slot);
        return end && this.pairsAtCompletion(end, population);
    }

    private *pairsAtCompletion(end: Slot, population: Population): Iterable<[string, string]> {
        const slot = end.forward;
        for (const event of population.instances(end.owner)) {
            if (this.frames[this.position - 1]?.settled.has(event)) continue;
            for (const other of this.qualified(slot, event, population)) yield end === slot ? [event, other] : [other, event];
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
                    if (!population.has(x, slot.owner) || !population.has(y, slot.target)) {
                        fail(at, 'missing-endpoint-evidence', `Expected current endpoints for (${x}, ${y}).`);
                    }
                }
                continue;
            }
            const events = this.retained.get(end) ?? new Map<string, Set<string>>();
            this.retained.set(end, events);
            for (const [event, others] of end.data) {
                if (!this.current.settled.has(event) || !population.has(event, end.owner)) {
                    fail(at, 'unsettled-endpoint', `Expected a completed ${end.owner} for ${event}.`);
                }
                const allowed = previous?.settled.has(event) ? events.get(event) : this.qualified(slot, event, population);
                for (const other of others) if (!allowed?.has(other)) {
                    fail(at, 'missing-endpoint-evidence', `No evidence for ${other} as ${end.target} at ${event}.`);
                }
                events.set(event, others);
            }
        }
        for (const slot of this.schema.slots.filter(s => s.constant)) {
            const values = this.constants.get(slot) ?? new Map<string, Set<string>>();
            this.constants.set(slot, values);
            for (const event of population.instances(slot.owner)) {
                if (!this.current.settled.has(event) || this.pending(slot, event)) continue;
                const before = values.get(event), now = slot.read(event);
                if (before && (before.size !== now.size || [...before].some(v => !now.has(v)))) {
                    fail(at, 'const-changed', `${event}.${slot.name ?? slot.target} changed after completion.`);
                }
                values.set(event, now);
            }
        }
        this.past.push(population.types);
    }
}
