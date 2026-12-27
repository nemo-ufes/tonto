import type { Attribute, OntologicalNature } from '../generated/ast.js';
import { classifiesOnly, possibleNaturesOf } from '../utils/nature-reasoning.js';
import { settlingEventSide } from '../validation/relation-nature-checks.js';
import type { Schema, Slot } from './schema.js';

/**
 * The end of a relation whose owner settles its pairs, by its origin or its
 * completion, if they stay from then on. A participation in a running process
 * stays current.
 */
export function settlement(slot: Slot, schema: Schema): Slot | undefined {
    const r = slot.relation!, classifies = (type: string, nature: OntologicalNature) => classifiesOnly(schema.classes.get(type)!, nature);
    switch (r.stereotype) {
        case 'historicalDependence': case 'presence': return slot;
        case 'bringingAbout': case 'triggering': return slot.inverse;
        case 'constitution': if (classifies(slot.owner, 'events') && classifies(slot.target, 'events')) return slot;
    }
    const side = settlingEventSide(r);
    if (side) return side === 'source' ? slot : slot.inverse;
}

/** Whose instances stay in a state once they are in it. What has ended or no longer obtains is still there. */
const PERSISTING: readonly OntologicalNature[] = ['events', 'situations', 'types', 'abstract-individuals'];

/**
 * What the ontology says of ceasing to exist. An endurant or a process with a
 * value for an attribute marked `@end` no longer exists, so it is an instance
 * of nothing and only what is settled about it can still be read
 * (temporal-integration.md, "What has ceased to exist").
 */
export class Existence {
    private static readonly known = new WeakMap<Schema, Existence>();
    /** The attributes that say when an endurant or a process ceased to exist. */
    readonly ends: ReadonlySet<Slot>;
    private reaching?: readonly Slot[];

    private constructor(private readonly schema: Schema) {
        this.ends = new Set(schema.slots.filter(({ relation, declarations, owner }) => !relation && schema.classes.has(owner) && !this.persists(owner) &&
            declarations.some(d => (d as Attribute).stereotypes.includes('end'))));
    }

    static of(schema: Schema): Existence {
        const known = this.known.get(schema) ?? new Existence(schema);
        this.known.set(schema, known);
        return known;
    }

    /** The natures of what stays that something of a type can have as well. */
    persistingNatures(type: string): OntologicalNature[] {
        const natures = possibleNaturesOf(this.schema.classes.get(type)!);
        return PERSISTING.filter(nature => !natures || natures.has(nature));
    }

    /** The attributes that can say of an instance of a type when it ceased to exist. */
    endsOf(type: string): Slot[] {
        return this.schema.classes.has(type) && !this.persists(type) ? [...this.ends].filter(({ owner }) => this.canShare(owner, type)) : [];
    }

    canShare(a: string, b: string): boolean {
        return !this.schema.incompatibility([{ types: new Set([a]) }], [{ types: new Set([b]) }]);
    }

    private persists(type: string): boolean {
        return PERSISTING.some(nature => classifiesOnly(this.schema.classes.get(type)!, nature));
    }

    /** Whether the values say when an instance of one of these types ceased to exist. */
    isEnd({ root }: Slot, types: Iterable<string>): boolean {
        return this.ends.has(root) && ![...types].some(type => this.schema.classes.has(type) && this.persists(type));
    }

    /** Whether a state can say that an instance of a type has ceased to exist. */
    mayCease(type: string): boolean {
        return this.endsOf(type).length > 0;
    }

    /** Whether something can be reached through this end that no longer exists. */
    mayLeadToFormer(slot: Slot): boolean {
        return !!slot.relation && slot.kind === 'entity' && !!settlement(slot, this.schema) && this.mayCease(slot.target);
    }

    /** The ends of relations through which something can be reached that no longer exists. */
    get formerEnds(): readonly Slot[] {
        return this.reaching ??= this.schema.relations.flatMap(slot => [slot, slot.inverse!]).filter(end => this.mayLeadToFormer(end));
    }

    /** Whether the owner of a member can be something that no longer exists, as far as anything leads to it or its end is given. */
    mayBeOfFormer(slot: Slot): boolean {
        return slot.relation ? this.mayLeadToFormer(slot.inverse!) : this.outlasts(slot) && this.mayCease(slot.owner);
    }

    /** Whether what this member says of something still holds once that has ceased to exist. */
    outlasts(slot: Slot): boolean {
        return slot.relation ? !!settlement(slot, this.schema) : slot.constant && !slot.root.equation;
    }
}
