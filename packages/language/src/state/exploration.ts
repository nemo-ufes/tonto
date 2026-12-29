import type { Contents } from './contents.js';
import type { Slot } from './schema.js';
import { Untranslatable } from './symbols.js';
import { nameOf } from './theory.js';

export interface TypeBound { readonly type: string; readonly maximum: number; readonly exact: boolean }
export interface ExplorationScope { readonly maximum?: number; readonly bounds?: readonly TypeBound[] }

export function parseExplorationScope(text: string, perType: boolean): ExplorationScope {
    const parts = text.trim() ? text.split(',').map(part => part.trim()) : [];
    const bounds = new Map<string, TypeBound>();
    let maximum: number | undefined;
    const size = (value: string): number => {
        const count = Number(value);
        if (!/^\d+$/.test(value) || count > 2_147_483_647) throw new Error('Enter a whole number from 0 to 2147483647.');
        return count;
    };
    for (const part of parts) {
        const match = perType && /^([^=<>\s]+)\s*(<=|=)\s*(\d+)$/.exec(part);
        if (match) {
            const [, type, operator, count] = match;
            if (bounds.has(type)) throw new Error(`Enter only one bound for ${type}.`);
            bounds.set(type, { type, maximum: size(count), exact: operator === '=' });
        } else {
            if (maximum !== undefined) throw new Error('Enter only one total bound.');
            maximum = size(part);
        }
    }
    return { maximum, ...bounds.size && { bounds: [...bounds.values()] } };
}

/** The default total reflects how many objects the mandatory ends can require. */
export function suggestedScope({ schema, theory: { kinds }, things }: Contents): number {
    const sortOf = (type: string) => kinds.find(k => schema.lineageOf(type).has(k)) ?? kinds.find(k => schema.lineageOf(k).has(type)) ?? type;
    const needed = [...schema.classes.keys()].map(type => {
        const counts = new Map<string, number>(), raise = (t: string, n: number): boolean => {
            const less = [t, ...schema.lineageOf(t)].filter(u => (counts.get(u) ?? 0) < n);
            for (const u of less) counts.set(u, n);
            return less.length > 0;
        };
        raise(type, 1);
        for (let isRaised = true, round = 0; isRaised && round < 8; round++) {
            isRaised = false;
            for (const { owner, target, kind, bounds, inverse } of schema.slots) {
                const owners = counts.get(owner);
                if (kind !== 'entity' || !owners || !bounds.lower) continue;
                if (raise(target, Math.min(16, Math.max(bounds.lower, Math.ceil(owners * bounds.lower / (inverse?.bounds.upper ?? Infinity)))))) isRaised = true;
            }
        }
        const bySort = new Map<string, number>();
        for (const [t, n] of counts) bySort.set(sortOf(t), Math.max(n, bySort.get(sortOf(t)) ?? 0));
        return [...bySort.values()].reduce((a, b) => a + b, 0);
    });
    return things.length + Math.min(18, Math.max(10, ...needed.map(n => n + 2)));
}

/** A relation has a single projection in both directions. */
export function variedMembers({ schema, fields }: Contents, vary: readonly string[]): (string | Slot)[] {
    if (!vary.length) return [...schema.classes.keys(), ...fields];
    return [...new Set(vary.map(name => {
        if (schema.classes.has(name)) return name;
        const slots = new Set(schema.slots.filter(slot => {
            const member = schema.calledIn(slot);
            return nameOf(schema, slot) === name || member && `${slot.owner}.${member}` === name;
        }).map(slot => slot.forward));
        for (const [relation, slot] of schema.orientations) {
            if (relation.name && `${slot.owner}.${relation.name}` === name) slots.add(slot.forward);
        }
        if (slots.size !== 1) throw new Untranslatable(slots.size
            ? `“${name}” can name more than one member. Qualify the member with its source type.`
            : `“${name}” does not name a type, attribute or relation in this ontology.`);
        return [...slots][0];
    }))];
}
