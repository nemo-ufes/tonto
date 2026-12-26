import { isClassDeclaration, type RelationEndTarget } from '../generated/ast.js';
import type { Vocabulary } from './link.js';
import { ownerOf } from '../publication/workspace.js';
import { fromNumber } from './numbers.js';
import { classifiesOnly } from '../utils/nature-reasoning.js';
import type { Schema, Slot } from './schema.js';
import { parseInput } from './parse.js';
import { fail, identifier, type Fact, type Ground, type Input, type Location } from './syntax.js';

// The projection of a simulator play-out needed here. Step admission and
// the reconstruction of occurrences belong to the simulator.
interface Entry {
    id: string;
    classes: readonly string[];
    values: Record<string, unknown>;
}
export interface SimulationHistory {
    // A type entry gives its classifications. Only the signature tells
    // us what it specializes. A fixed signature needs no extra input.
    signatures?: readonly { schema: { classes: readonly { id: string; supertypes: readonly string[] }[] } }[];
    transitions?: readonly {
        index: number;
        changes: readonly { change: { op: string; id?: string } }[];
    }[];
    states: readonly {
        individuals: Record<string, Entry & { nature: string; status: string }>;
        types: Record<string, Entry & { declared: boolean; stereotype?: string }>;
        /** An end is an ID, unless it takes a value. */
        links: readonly { relation: string; source: unknown; target: unknown; status: string }[];
    }[];
}

export interface Pair { slot: Slot; source: string; target: string }
export interface Frame {
    facts: Fact[];
    links: Pair[];
    present: Set<string>;
    immutable: Set<string>;
    occurring: Set<string>;
    settled: Set<string>;
    completed: Set<string>;
    pending: Map<Slot, Set<string>>;
    created: Map<string, { stereotype: string; parents: string[] }>;
}

export function location(i: number): Location {
    return { source: `history[${i}]`, line: 1, column: 1 };
}

function record(value: unknown): boolean {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function local(at: Location, ontology: string, id: string): string {
    const prefix = ontology + '::';
    if (typeof id !== 'string' || !id.startsWith(prefix) || !identifier.test(id.slice(prefix.length))) {
        fail(at, 'invalid-history', `Expected a classifier ID in ${ontology}.`);
    }
    return id.slice(prefix.length);
}

/** A built-in datatype belongs to no ontology. */
function simulatorId(type: RelationEndTarget): string {
    return `${ownerOf(type)?.name ?? 'tonto'}::${type.name}`;
}

function parentsOf(history: SimulationHistory, i: number, ontology: string, id: string, names: Map<string, string>): string[] {
    const classes = history.signatures?.[i]?.schema?.classes;
    const matches = Array.isArray(classes) ? classes.filter(c => c?.id === id) : [];
    const parents = matches[0]?.supertypes;
    if (matches.length !== 1 || !Array.isArray(parents) || !parents.length) {
        fail(location(i), 'missing-type-signature', `Supply the simulator signature giving the supertypes of ${id}.`);
    }
    return parents.map(p => names.get(p) ?? local(location(i), ontology, p));
}

// Link the structural headers once, using the same checks as a standalone
// state. Membership is supplied independently by each instant. A future
// declaration makes an ID resolvable without adding it to today's hierarchy.
export function historyDeclarations(vocabulary: Vocabulary, history: SimulationHistory, position: number): Input {
    const ontology = vocabulary.root.name;
    const names = new Map<string, string>();
    for (const pkg of vocabulary.packages) {
        for (const type of pkg.declarations.filter(isClassDeclaration)) {
            const name = vocabulary.key(type);
            if (vocabulary.qualifications.has(name)) names.set(simulatorId(type), name);
        }
    }
    const states = history?.states;
    if (!Array.isArray(states) || !Number.isSafeInteger(position) || position < 0 || position >= states.length) {
        fail(location(position), 'invalid-history', 'Expected a states array and a position within it, starting at zero.');
    }
    const headers = new Map<string, string>();
    for (const [i, state] of history.states.entries()) {
        if (!record(state?.types)) fail(location(i), 'invalid-history', 'Expected a simulator type table.');
        for (const [id, type] of Object.entries(state.types)) {
            if (type?.declared !== false || headers.has(id)) continue;
            const name = local(location(i), ontology, id);
            if (!['subkind', 'role', 'phase'].includes(type.stereotype ?? '')) {
                fail(location(i), 'unsupported-history-type', `Expected a subkind, role or phase for ${name}.`);
            }
            const parents = parentsOf(history, i, ontology, id, names);
            headers.set(id, `${type.stereotype} ${name} specializes ${parents.join(', ')}`);
        }
    }
    return parseInput('state', `state History of ${ontology} {\n${[...headers.values()].join('\n')}\n}`, 'state', vocabulary.qualifications);
}

/** An object gives the attributes of a value. Its datatype is the one declared where it is used. */
function literal(at: Location, value: unknown): Ground {
    if (record(value)) {
        return { attributes: Object.entries(value as object).map(([name, v]) => ({ name: { ...at, text: name }, values: several(at, v) })) };
    }
    if (typeof value === 'number' && Number.isFinite(value)) return fromNumber(value);
    if (typeof value === 'string' || typeof value === 'boolean') {
        return JSON.stringify(value);
    }
    fail(at, 'unsupported-value', 'Expected a string, a number, a boolean or an object with the attributes of a value.');
}

const several = (at: Location, value: unknown): Ground[] => (Array.isArray(value) ? value : [value]).map(v => literal(at, v));

// Resolve simulator IDs once. A name can be in scope even before its first
// appearance, but the occurrence supplies no ordinary facts until settlement.
export function readFrames(schema: Schema, ontology: string, history: SimulationHistory,
    ends: Map<Slot, Slot>, known: Map<string, Set<string>>): Frame[] {
    const relations = new Map<string, Slot>();
    const qualify = (name: string) => simulatorId(schema.declarationOf(name));
    for (const [r, slot] of schema.orientations) {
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
        const frame: Frame = { facts: [], links: [], present: new Set(), immutable: new Set(), occurring: new Set(), settled: new Set(), completed: new Set(),
            pending: new Map(), created: new Map() };
        if (i && history.transitions !== undefined) {
            const transition = history.transitions?.[i - 1];
            if (transition?.index !== i - 1 || !Array.isArray(transition.changes)) {
                fail(at, 'invalid-history', `Expected the transition from position ${i - 1} to ${i}.`);
            }
            // Use effected changes. The simulator's proposed steps may
            // contain refused changes and omit entailed ones.
            for (const effect of transition.changes) {
                if (effect?.change?.op !== 'terminate') continue;
                const id = effect.change.id;
                if (typeof id !== 'string') fail(at, 'invalid-history', 'Expected an ID for termination.');
                if (history.states[i - 1].individuals[id]?.nature === 'process' && !Object.hasOwn(state.individuals, id)) {
                    frame.completed.add(id);
                }
            }
        }
        const add = (entity: string, entry: Entry, nature?: string) => {
            if (!Array.isArray(entry.classes) || !record(entry.values)) fail(at, 'invalid-history', `Invalid entry for ${entity}.`);
            const types = known.get(entity) ?? new Set<string>();
            known.set(entity, types);
            for (const id of entry.classes) {
                const type = names.get(id) ?? fail(at, 'unknown-classifier', `Unknown classifier ${id}.`);
                const classifier = schema.classes.get(type)!;
                if (nature !== undefined && (classifiesOnly(classifier, 'events') && nature !== 'event' ||
                    classifiesOnly(classifier, 'abstract-individuals') && nature !== 'abstract')) {
                    fail(at, 'invalid-history', `${entity} has a nature incompatible with ${type}.`);
                }
                for (const parent of schema.lineage.get(type)!) types.add(parent);
                if (!frame.occurring.has(entity)) frame.facts.push({ kind: 'membership', at, entity, type });
            }
            if (frame.occurring.has(entity)) return;
            frame.present.add(entity);
            for (const [member, value] of Object.entries(entry.values)) {
                frame.facts.push({ kind: 'slot', entity, member, values: several(at, value), exact: true, sequence: true, at });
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
            if (entry.status === 'settled' || entry.status === 'timeless') frame.immutable.add(id);
            add(id, entry, entry.nature);
        }
        for (const [id, entry] of Object.entries(state.types)) {
            const name = names.get(id);
            if (!name || entry?.id !== id || entry.declared !== (schema.locations.get(name)!.source !== 'state')) {
                fail(at, 'invalid-history', `Expected a consistent declaration for ${id}.`);
            }
            if (!entry.declared) {
                frame.created.set(name, { stereotype: entry.stereotype ?? '', parents: parentsOf(history, i, ontology, id, names) });
            }
            add(name, entry);
        }
        for (const link of state.links) {
            const orientation = relations.get(link?.relation) ?? fail(at, 'unknown-relation', `Unknown relation ${link?.relation}.`);
            const slot = orientation.forward;
            // An individual or a type is given by its ID, and a value or a literal as an attribute has it.
            const end = (side: Slot, given: unknown): string => {
                const isValue = side.kind !== 'entity' || record(given) && !!schema.unlisted(side.target);
                if (isValue) return schema.value(at, `a link of ${link.relation}`, side, literal(at, given));
                if (typeof given !== 'string') fail(at, 'invalid-history', 'Invalid link.');
                if (names.has(given) || Object.hasOwn(state.individuals, given)) return names.get(given) ?? given;
                const expected = schema.expects(side.target), several = schema.literals(given).filter(l => expected?.slice('enum '.length).split('|').includes(schema.ofEnumeration(l)!));
                if (several.length > 1 && !schema.literal(expected, given)) fail(at, 'invalid-history', `${given} can be ${several.join(' or ')} in a link of ${link.relation}. Give the enumeration too.`);
                return schema.literal(expected, given) ?? given;
            };
            const [from, to] = [end(orientation.inverse!, link.source), end(orientation, link.target)];
            if (!['present', 'occurring', 'settled', 'timeless'].includes(link.status)) fail(at, 'invalid-history', 'Invalid link.');
            const [source, target] = orientation === slot ? [from, to] : [to, from];
            // A simulator may retain an ordinary past link as evidence.
            // Only relations with a settlement rule keep it in the extension.
            if (link.status === 'occurring') continue;
            if (link.status === 'settled' && !ends.has(slot) &&
                ([[source, slot.inverse!], [target, slot]] as const).some(([id, side]) => side.kind === 'entity' && !frame.present.has(id) && !schema.classes.has(id) && !schema.typeOf(id))) continue;
            frame.links.push({ slot, source, target });
        }
        return frame;
    });
}
