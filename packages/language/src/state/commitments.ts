import type { Attribute, Relation } from '../generated/ast.js';
import { classifiesOnly } from '../utils/nature-reasoning.js';
import { isParthood, wholeEndOf } from '../utils/relations.js';
import type { Schema, Slot } from './schema.js';

/** A type whose instances bind at least two individuals through these ends. */
export interface Binding { readonly type: string; readonly slots: readonly Slot[] }

/** An end whose values are not among those of the others, which name the bearer. */
export interface Dependence { readonly slot: Slot; readonly bearers: readonly Slot[] }

/** The attribute of something, or of what a link leads to from there. */
interface Point { readonly slot: Slot; readonly isLinked: boolean }

/** Two such attributes, of which the values of the one do not come after those of the other. */
export interface Order {
    readonly code: 'end-before-beginning' | 'part-outside-event' | 'participant-outside-event';
    readonly link?: Slot;
    readonly earlier: Point;
    readonly later: Point;
}

/** Whether every link of the one is a link of the other because of what the ontology declares. A computed link has to be found there instead. */
export const isWithin = (slot: Slot, other: Slot): boolean => [...other.specifics].some(s => !s.defined && !other.defined && (s === slot || isWithin(slot, s)));

/** What nothing reaches from itself through relations that are each followed from the end that is given for it. */
export interface Hierarchy {
    readonly code: 'parthood-cycle' | 'constitution-cycle' | 'inherence-cycle' | 'historical-dependence-cycle';
    readonly name: string;
    startOf(relation: Relation): 'source' | 'target' | undefined;
}

const along = (stereotype: string) => (relation: Relation) => relation.stereotype === stereotype ? 'source' as const : undefined;

export const HIERARCHIES: readonly Hierarchy[] = [
    // Parthood in general is transitive on individuals, although neither
    // componenthood nor membership is. So a cycle is impossible also where
    // its steps are of different kinds, as gufo:isProperPartOf has it.
    { code: 'parthood-cycle', name: 'nothing is a part of itself', startOf: r => isParthood(r) ? wholeEndOf(r) : undefined },
    // Constitution is asymmetric and transitive (UFO a61 and a62).
    { code: 'constitution-cycle', name: 'nothing constitutes itself', startOf: along('constitution') },
    // A mode can bear another one, and at the end of each such chain there is something that inheres in nothing.
    { code: 'inherence-cycle', name: 'nothing inheres in itself', startOf: along('characterization') },
    // What something owes to its past was there first (gufo:historicallyDependsOn is transitive).
    { code: 'historical-dependence-cycle', name: 'nothing depends historically on itself', startOf: along('historicalDependence') }
];

/**
 * What UFO says of the individuals of every ontology, where the declarations of
 * this one leave room for breaking it. A state is evaluated against the same
 * conditions that a prover is told, so neither knows more than the other.
 * What the multiplicities or the types exclude already is left out. It would
 * be reported twice, and a prover would have more to read.
 */
export class Commitments {
    private static readonly known = new WeakMap<Schema, Commitments>();

    static of(schema: Schema): Commitments {
        if (!this.known.has(schema)) this.known.set(schema, new Commitments(schema));
        return this.known.get(schema)!;
    }

    readonly bindings: readonly Binding[];
    readonly dependences: readonly Dependence[];
    readonly orders: readonly Order[];

    private constructor(private readonly schema: Schema) {
        this.bindings = this.relators();
        this.dependences = this.along('externalDependence').flatMap(slot => {
            const bearers = this.widest(this.along('characterization').filter(s => this.canShare(s.owner, slot.owner) && this.canShare(s.target, slot.target)));
            return bearers.length ? [{ slot, bearers }] : [];
        });
        this.orders = [...this.lifetimes(), ...this.parts(), ...this.participations()];
    }

    /** The relations of a hierarchy, from the end where each starts. Those that no cycle can go through are left out. */
    steps({ startOf }: Hierarchy): Slot[] {
        const slots = [...new Set([...this.schema.orientations].flatMap(([relation, slot]) => {
            const start = startOf(relation);
            return start ? [start === 'source' ? slot : slot.inverse!] : [];
        }))];
        const next = new Map(slots.map(s => [s, slots.filter(t => this.canShare(s.target, t.owner))]));
        return slots.filter(start => {
            const reached = new Set(next.get(start));
            for (const slot of reached) next.get(slot)!.forEach(s => reached.add(s));
            return reached.has(start);
        });
    }

    private along(stereotype: string): Slot[] {
        return [...new Set([...this.schema.orientations].flatMap(([relation, slot]) => relation.stereotype === stereotype ? [slot] : []))];
    }

    private canShare(a: string, b: string): boolean {
        return !this.schema.incompatibility([{ types: new Set([a]) }], [{ types: new Set([b]) }]);
    }

    /** Without those whose links are links of another one here as well. */
    private widest(slots: readonly Slot[]): Slot[] {
        return slots.filter(slot => !slots.some(other => other !== slot && isWithin(slot, other)));
    }

    // Where the ontology lets a relator bind one individual at most, it says
    // so itself, in `relator-mediates-one`. Every state would only repeat it.
    private relators(): Binding[] {
        const { classes } = this.schema, lineageOf = (type: string) => this.schema.lineageOf(type), mediations = this.along('mediation');
        const own = (type: string) => this.widest(mediations.filter(s => lineageOf(type).has(s.owner)));
        const binds = [...classes].filter(([name, type]) => classifiesOnly(type, 'relators') && own(name).reduce((n, s) => n + s.bounds.upper, 0) >= 2).map(([name]) => name);
        return binds.filter(name => !binds.some(other => other !== name && lineageOf(name).has(other))).flatMap(type => {
            const required = own(type).filter(s => s.bounds.lower > 0);
            const isDeclared = required.some((s, i) => s.bounds.lower > 1 || required.slice(i + 1).some(t => !this.canShare(s.target, t.target)));
            return isDeclared ? [] : [{ type, slots: this.widest(mediations.filter(s => this.canShare(s.owner, type))) }];
        });
    }

    // A time of day comes round again, and a number can be of any unit.
    private points(stereotype: 'begin' | 'end', type: string): Slot[] {
        return this.schema.slots.filter(({ relation, kind, declarations, owner }) => !relation && (kind === 'date' || kind === 'datetime') &&
            declarations.some(d => (d as Attribute).stereotypes.includes(stereotype)) && this.schema.classes.has(owner) && this.canShare(owner, type));
    }

    private order(code: Order['code'], earlier: Point, later: Point, link?: Slot): Order[] {
        // A date and a time with a date are never compared.
        return earlier.slot.kind === later.slot.kind ? [{ code, link, earlier, later }] : [];
    }

    private lifetimes(): Order[] {
        const owners = new Set(this.schema.slots.flatMap(s => s.relation ? [] : [s.owner]));
        const pairs = [...owners].flatMap(type => this.points('begin', type).filter(b => b.owner === type).flatMap(b => this.points('end', type).map(e => [b, e])));
        return pairs.flatMap(([b, e]) => this.order('end-before-beginning', { slot: b, isLinked: false }, { slot: e, isLinked: false }));
    }

    // The parts of an object come and go within its life or outlast it. Those of an event are what it was.
    private parts(): Order[] {
        const isEvent = (type: string) => { const declared = this.schema.classes.get(type); return !!declared && classifiesOnly(declared, 'events'); };
        const slots = [...new Set([...this.schema.orientations].flatMap(([relation, slot]) => isParthood(relation) ? [wholeEndOf(relation) === 'target' ? slot.inverse! : slot] : []))];
        return this.widest(slots.filter(s => isEvent(s.owner) && isEvent(s.target))).flatMap(link => (['begin', 'end'] as const).flatMap(point => this.points(point, link.target).flatMap(slot => [
            ...this.points('begin', link.owner).flatMap(b => this.order('part-outside-event', { slot: b, isLinked: false }, { slot, isLinked: true }, link)),
            ...this.points('end', link.owner).flatMap(e => this.order('part-outside-event', { slot, isLinked: true }, { slot: e, isLinked: false }, link))
        ])));
    }

    private participations(): Order[] {
        return this.widest(this.along('participation')).flatMap(link => [
            ...this.points('begin', link.owner).flatMap(b => this.points('end', link.target).flatMap(e => this.order('participant-outside-event', { slot: b, isLinked: false }, { slot: e, isLinked: true }, link))),
            ...this.points('begin', link.target).flatMap(b => this.points('end', link.owner).flatMap(e => this.order('participant-outside-event', { slot: b, isLinked: true }, { slot: e, isLinked: false }, link)))
        ]);
    }
}

/** What an order says, with the path to each attribute. */
export function nameOfOrder({ link, earlier, later }: Order, nameOf: (slot: Slot) => string): string {
    const path = ({ slot, isLinked }: Point) => isLinked ? `${nameOf(link!)}.${slot.name}` : link ? `${link.owner}.${slot.name}` : nameOf(slot);
    return `${path(earlier)} is not after ${path(later)}`;
}
