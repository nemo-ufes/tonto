import type { Relation } from '../generated/ast.js';
import { classifiesOnly } from '../utils/nature-reasoning.js';
import { settlement } from './existence.js';
import { boundsOf, render, type Receiver, type Result, type Values } from './expressions.js';
import type { Bounds } from './intervals.js';
import type { Place } from './names.js';
import type { Population } from './population.js';
import type { Schema, Slot } from './schema.js';
import type { Location, Proposition } from './syntax.js';

/** What a check infers of the expression or the variable at a place. */
export interface Inferred extends Place {
    /** The steps that lead to it, with the `self` that a bare member leaves out. */
    path?: string;
    /** The type of its values. A formula has none. */
    type?: string;
    bounds?: Bounds;
    /** Why it may have no value. */
    lack?: string;
    /** Why it has one, where another reason than its multiplicity ensures that. */
    given?: string;
    /** What its instances are, if its values are types. */
    instances?: string;
    /** The type whose condition is being checked, for an entity that need not meet it. */
    candidate?: string;
    /** A type that stands for itself here, and not for its instances. */
    isType?: boolean;
    /** The result in a state, unless each evaluation gives another one. */
    value?: string;
    /** A variable's domain can include someone or something that has ceased to exist, through this end. */
    formerBinding?: string;
}

/** A written occurrence of a relation that retains its pairs. */
export interface RetainedRead extends Place {
    name: string;
    kind: 'property' | 'method';
    description: string;
}

/** An axiom about something declared in the ontology, by the place where it begins. */
export interface Stated extends Place {
    targets: Place[];
    role: 'defined' | 'constrained' | Proposition;
    /** The name of a proposition that has one. */
    name?: string;
    /** The type that such a condition is about, and those that inherit it. */
    owner?: string;
    heirs?: Place[];
}

/** An axiom with its places written in another way. */
export const relocated = (found: Stated, located: <T extends Place>(place: T) => T): Stated =>
    ({ ...located(found), targets: found.targets.map(located), ...found.heirs ? { heirs: found.heirs.map(located) } : {} });

/** What a state makes of a type or an individual that is declared at a place. */
export interface Classified extends Place {
    instances?: string[];
    types?: string[];
    /** It no longer exists, and these are the types that it had. */
    hasCeased?: true;
    /** The attributes and ends of an individual that have a value. */
    members?: { name: string; values: string[] }[];
}

const place = ({ source, line, column }: Place): Place => ({ source, line, column });
const key = ({ source, line, column }: Place) => [line, column, source].join(' ');

/** A path as its author could write it. The name of a variable or a `let` carries its place. */
const spoken = (path?: string) => path?.replace(/\?([^\s@.[]+)(@\d+-\d+)?/g, '$1').replace(/let ([^\s@#]+)[@#][^\]]*/g, '$1');

/**
 * What a check finds out beyond its diagnostics, for an editor to show. An
 * expression can be evaluated several times. The first evaluation is the one
 * where it is written, with everything that its context ensures.
 */
export class Insight {
    private readonly found = new Map<string, { at: Place; subject: object; isBinding: boolean; result?: Result; values: Set<string> }>();
    private readonly relationReads = new Map<string, RetainedRead>();
    inferred: Inferred[] = [];
    retained: RetainedRead[] = [];
    stated: Stated[] = [];
    classified: Classified[] = [];

    /** Generated expressions share the place of what they stand for, which comes first. */
    readonly observe = (at: Location, subject: object): ((result: Result) => void) | undefined => {
        // A binding is observed at its name, which is also the subject.
        const site = place(at.written?.parts.at(-1) ?? at), found = this.found.get(key(site)) ?? { at: site, subject, isBinding: at === subject, values: new Set() };
        this.found.set(key(site), found);
        return found.subject !== subject ? undefined : result => {
            found.result ??= result;
            found.values.add(render(result));
        };
    };

    readRelation(schema: Schema, at: Location, name: string, slot: Slot, kind: RetainedRead['kind']): void {
        if (!slot.relation) return;
        const end = settlement(slot.forward, schema);
        if (!end) return;
        const site = place(at.written?.parts.at(-1) ?? at), type = schema.classes.get(end.owner)!;
        const owner = '`' + end.owner + '`', other = '`' + end.target + '`';
        const description = classifiesOnly(type, 'events') ? `Holds for good once the ${owner} is over, whatever becomes of the ${other}.`
            : classifiesOnly(type, 'situations') ? `Holds for good from when the ${owner} first obtains.`
            : classifiesOnly(type, 'processes') ? `Holds for good from when the ${owner} begins.`
            : `Holds for good from the origin of the ${owner}.`;
        this.relationReads.set(key(site), { ...site, name, kind, description });
    }

    /** Keep what was observed, in the terms of its schema and with the names of the documents. Only a population gives values. */
    complete(schema: Schema, nameOf: (source: string) => string, population?: Population): void {
        const located = <T extends Place>(found: T): T => ({ ...found, source: nameOf(found.source) });
        this.inferred = [...this.found.values()].flatMap(({ at, result, values, isBinding }): Inferred[] => result === undefined ? [] : [{ ...located(at),
            ...typeof result === 'boolean' ? {} : describe(schema, result),
            ...isBinding && typeof result !== 'boolean' && result.outlived ? { formerBinding: result.outlived } : {},
            ...population && values.size === 1 ? { value: [...values][0] } : {} }]);
        this.retained = [...this.relationReads.values()].map(located);
        this.stated = statedIn(schema).map(s => relocated(s, located));
        this.classified = population ? [...schema.locations].map(([name, at]) => ({ ...located(place(at)),
            ...schema.classes.has(name) ? { instances: population.instances(name) } : {},
            ...population.types.has(name) ? { types: mostSpecific(schema, typesEver(population, name)), members: membersOf(schema, population, name), ...population.former.has(name) && { hasCeased: true as const } } : {} })) : [];
    }

    /** What an evaluation adds. Only there is it known which types a definition gives to an individual. */
    add({ inferred, retained, classified }: Insight): void {
        const all = new Map(this.inferred.map(i => [key(i), i]));
        for (const i of inferred) if (i.value !== undefined || !all.has(key(i))) all.set(key(i), i);
        this.inferred = [...all.values()];
        this.retained = [...new Map([...retained, ...this.retained].map(read => [key(read), read])).values()];
        this.classified = classified;
    }
}

const typesEver = ({ former, types }: Population, entity: string): ReadonlySet<string> => former.get(entity) ?? types.get(entity)!;

/** What an individual has, whether a fact, the other end of a link or a definition gives it. */
const membersOf = (schema: Schema, population: Population, entity: string) => schema.slots.flatMap(slot => {
    const name = schema.calledIn(slot), values = name && typesEver(population, entity).has(slot.owner) ? [...slot.read(entity)] : [];
    return values.length ? [{ name: name!, values }] : [];
});

/** The types that no other one of them specializes. */
export const mostSpecific = (schema: Schema, types: ReadonlySet<string>): string[] =>
    [...types].filter(t => ![...types].some(other => other !== t && schema.lineageOf(other)?.has(t)));

function describe(schema: Schema, value: Values): Omit<Inferred, keyof Place> {
    const { lack, given, candidate, path, alternatives, member, named } = value;
    // A class that is named here stands for itself.
    const isType = !!named && !!path && schema.classes.has(path);
    const bases = alternatives.length && alternatives.every(r => r.bases?.size && r.types.size) ? alternatives.map(r => ({ types: r.bases! })) : undefined;
    // What the multiplicity says needs no explanation.
    const isDeclared = !!member && schema.least(member) === member.bounds.lower && member.bounds.lower > 0;
    return { path: spoken(path), type: typeOf(schema, value), bounds: boundsOf(value), lack: lack?.reason, candidate, ...isType ? { isType } : {},
        ...given && !lack && !named && !isDeclared ? { given } : {}, ...bases && !isType ? { instances: unionOf(schema, bases) } : {} };
}

function typeOf(schema: Schema, { kind, alternatives, member }: Values): string {
    if (kind === 'empty') return 'nothing';
    if (kind.startsWith('enum ')) return kind.slice(5);
    return kind === 'entity' || kind === 'data' && alternatives.length ? unionOf(schema, alternatives) : member?.target ?? (kind === 'data' ? 'value' : kind);
}

/** `Truck | Bicycle`, without the alternatives that another one includes. */
function unionOf(schema: Schema, alternatives: readonly Receiver[]): string {
    const includes = (a: Receiver, b: Receiver) => [...a.types].every(t => b.types.has(t)) && (!a.bases || !!b.bases);
    const kept = alternatives.filter((r, i) => !alternatives.some((other, j) => i !== j && includes(other, r) && (!includes(r, other) || j < i)));
    return kept.map(r => {
        const bases = r.bases && mostSpecific(schema, r.bases);
        return mostSpecific(schema, r.types).join(' & ') || (bases ? `type${bases.length ? ' of ' + bases.join(' & ') : ''}` : 'entity');
    }).join(' | ');
}

/** The axioms that define or constrain what the ontology declares. */
function statedIn(schema: Schema): Stated[] {
    const { vocabulary, definitions, locations, slots, orientations, properties, lineage } = schema;
    // The conditions of the nearest supertype come first.
    const depth = ({ owner }: { owner?: string }) => lineage.get(owner ?? '')?.size ?? 0, conditions = [...schema.invariants, ...schema.conjectures, ...schema.independences].sort((a, b) => depth(b) - depth(a));
    const heirs = new Map(conditions.map(i => [i.owner, [] as Place[]]));
    for (const [type, above] of lineage) for (const other of above) if (other !== type) heirs.get(other)?.push(place(locations.get(type)!));
    const verbs = (slot: Slot) => [...orientations].flatMap(([relation, s]): Relation[] => s.forward === slot.forward ? [relation] : []);
    const declared = (...found: Slot[]) => found.flatMap(s => s.declarations).map(d => place(vocabulary.location(d)));
    return [
        ...[...definitions].map(([type, { at }]) => ({ ...place(at), role: 'defined' as const, targets: [place(locations.get(type)!)] })),
        ...slots.flatMap(s => s.equation ? [{ ...place(s.equation.at), role: 'defined' as const, targets: declared(...schema.withRefinements(s)) }] : []),
        ...schema.relations.flatMap(s => s.predicate ? [{ ...place(s.predicate.at), role: 'defined' as const,
            targets: [...declared(s, s.inverse!), ...verbs(s).map(r => place(vocabulary.location(r)))] }] : []),
        ...[...properties].flatMap(([{ at, kind }, found]) => kind === 'invariant' ? [{ ...place(at), role: 'constrained' as const, targets: declared(...found.flatMap(s => schema.withRefinements(s))) }] : []),
        ...conditions.flatMap(({ at, kind, owner, name, unnamed }) => owner && locations.has(owner)
            ? [{ ...place(at), role: kind as Proposition, targets: [place(locations.get(owner)!)], owner, heirs: heirs.get(owner), ...unnamed ? {} : { name } }] : [])
    ];
}
