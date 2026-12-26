import type { Bounds } from './intervals.js';
import { nearest } from './repairs.js';
import type { Schema, Slot } from './schema.js';
import type { Location } from './syntax.js';

const ownerOf = (name: string) => name.slice(0, Math.max(name.lastIndexOf('.'), 0));
const last = (name: string) => name.slice(name.lastIndexOf('.') + 1);

/** Whether it allows any number, so that nothing violates it. */
export const isUnbounded = ({ bounds }: Slot) => !bounds.lower && bounds.upper === Infinity;
export const isSame = ({ bounds }: Slot, other: Bounds | undefined) => bounds.lower === other?.lower && bounds.upper === other.upper;

/**
 * How a state refers to a multiplicity of the ontology. `Purchase.items [1..*]`
 * says how many items each purchase has. If the end at the other side has no
 * name, its multiplicity goes before the name of this one or of the relation,
 * where a declaration has it too: `[1..*] Loan.borrower` says how many loans
 * each borrower has (docs/instances-extension.md, section 5.1).
 */
export class Multiplicities {
    constructor(private readonly schema: Schema) {}

    /** The name of a slot. That of a relation leads from its source to its target. What only an import imports has no name here. */
    private nameOf(slot: Slot): string | undefined {
        const name = slot.name ?? [...this.schema.orientations].find(([r, s]) => r.name && s === slot)?.[0].name;
        return name && !slot.owner.includes('::') ? `${slot.owner}.${name}` : undefined;
    }

    /** What a state writes for the multiplicity of a slot. There is nothing if neither side of the association has a name. */
    to(slot: Slot): string | undefined {
        const own = this.nameOf(slot), other = own || !slot.inverse ? undefined : this.nameOf(slot.inverse);
        return own ? `${own} ${slot.label}` : other && `${slot.label} ${other}`;
    }

    /** The members, with each attribute as every type declares it that allows fewer values than it inherits. */
    private get slots(): readonly Slot[] {
        return [...this.schema.slots, ...this.schema.refinements.filter(s => this.schema.restricts(s))];
    }

    /** What a state could violate, by what it writes for that. */
    get all(): Map<string, Slot> {
        return new Map(this.slots.flatMap(slot => {
            const written = isUnbounded(slot) ? undefined : this.to(slot);
            return written ? [[written, slot] as const] : [];
        }));
    }

    /** The members and the relations with a name, in the class before it or, without one, in any. */
    called(name: string): Slot[] {
        const { orientations } = this.schema, owner = ownerOf(name), word = last(name);
        const named = [...this.slots.filter(s => s.name === word), ...[...orientations].flatMap(([r, s]) => r.name === word ? [s] : [])];
        return [...new Set(named)].filter(s => (!owner || s.owner === owner) && !s.owner.includes('::'));
    }

    /** Those that a class has from its supertypes, one of which a state writes before the name. */
    inherited(name: string): Slot[] {
        const above = (type: string): ReadonlySet<string> | undefined => this.schema.lineageOf(type);
        const found = [...above(ownerOf(name)) ?? []].flatMap(type => this.called(`${type}.${last(name)}`));
        return found.filter(s => !found.some(other => other.owner !== s.owner && above(other.owner)!.has(s.owner)));
    }

    /** Those that a misspelled name could mean, in its own class if there are any. */
    similar(name: string): Slot[] {
        const names = new Map([...this.all.values()].flatMap(slot => [slot, slot.inverse]).flatMap(slot => {
            const own = slot && this.nameOf(slot);
            return own ? [[own, slot] as const] : [];
        }));
        const near = nearest(name, names.keys()).map(found => names.get(found)!), own = near.filter(s => s.owner === ownerOf(name));
        return own.length ? own : near;
    }

    /** Tell an editor which member or relation is named here. */
    refer(at: Location, name: string, slot: Slot): void {
        const { observer, vocabulary, orientations } = this.schema, word = last(name);
        const declarations = slot.name === word ? slot.declarations : [...orientations.keys()].filter(r => r.name === word && orientations.get(r) === slot);
        observer?.resolved?.(at, word, declarations.map(d => vocabulary.location(d)), this.schema.placeOf(slot.owner));
    }
}
