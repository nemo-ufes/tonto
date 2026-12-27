import { cannotShareInstances } from '../utils/disjointness.js';
import { isUltimateSortal } from '../validation/stereotype-model.js';
import { classified, declassified } from './repairs.js';
import type { Schema } from './schema.js';
import { fail } from './syntax.js';

// An acyclic graph can still require a classifier to be one and two
// levels above the same entity. Compare relative orders in each connected
// component. Only components with first-order evidence need an origin.
export function checkOrders(schema: Schema, memberships: Map<string, Set<string>>, available: (name: string) => boolean): void {
    const links = new Map<string, [string, number][]>();
    const first = new Set<string>();
    for (const name of schema.classes.keys()) {
        if (!available(name)) continue;
        links.set(name, []);
        if (!schema.acceptsLevel(name, true)) first.add(name);
    }
    function relate(a: string, b: string, step: number): void {
        links.get(a)!.push([b, step]);
        links.get(b)!.push([a, -step]);
    }
    for (const [name, lineage] of schema.lineage) {
        if (!available(name)) continue;
        for (const parent of lineage) if (parent !== name) relate(name, parent, 0);
    }
    for (const [higher, bases] of schema.bases) for (const base of bases) relate(base, higher, 1);
    for (const [entity, types] of memberships) {
        for (const type of types) {
            if (links.has(entity)) relate(entity, type, 1);
            else first.add(type);
        }
    }
    const orders = new Map<string, number>();
    for (const start of [...first, ...links.keys()]) {
        if (orders.has(start)) continue;
        const anchored = first.has(start);
        orders.set(start, anchored ? 1 : 0);
        const pending = [start];
        for (const current of pending) {
            const order = orders.get(current)!;
            if (anchored && ((first.has(current) && order !== 1) ||
                order < (schema.acceptsLevel(current, false) ? 1 : 2))) {
                fail(schema.locations.get(current)!, 'order-conflict',
                    `${current} cannot have order ${order}. Check its classifications and specializations.`, { about: [current] });
            }
            for (const [other, step] of links.get(current)!) {
                const expected = order + step;
                if (!orders.has(other)) {
                    orders.set(other, expected);
                    pending.push(other);
                } else if (orders.get(other) !== expected) {
                    fail(schema.locations.get(current)!, 'order-conflict',
                        `The classifications and specializations of ${current} and ${other} imply incompatible orders.`, { about: [current, other] });
                }
            }
        }
    }
}

// Work over the combined hierarchy. A new kind supplied by a state can
// settle an ontology individual's identity without entering ontology scope.
export class Identity {
    private readonly roots: string[];
    readonly automatic = new Map<string, Set<string>>();

    constructor(private readonly schema: Schema, readonly available: (name: string) => boolean) {
        this.roots = [...schema.classes.keys()].filter(t => available(t) && this.isRoot(t));
        for (const [entity, lineage] of schema.lineage) {
            if (!available(entity)) continue;
            const types = new Set<string>();
            for (const base of lineage) {
                const power = schema.powers.get(base);
                if (power) for (const t of schema.lineage.get(power)!) types.add(t);
            }
            this.automatic.set(entity, types);
        }
    }

    private isRoot(t: string): boolean {
        return isUltimateSortal(this.schema.classes.get(t)!.stereotype);
    }

    private sharesAncestor(a: string, b: string): boolean {
        const lineage = this.schema.lineage;
        return [...lineage.get(a)!].some(t => lineage.get(b)!.has(t));
    }

    private excluded(a: string, b: string): boolean {
        return cannotShareInstances(this.schema.classes.get(a)!, this.schema.classes.get(b)!);
    }

    private exclusion(entity: string, candidate: string, known: string[]): string | undefined {
        const { classes, lineage, bases, groups } = this.schema;
        for (const t of lineage.get(candidate)!) {
            const outside = this.schema.outside(t, entity);
            if (outside) return outside;
            if (!this.schema.acceptsLevel(t, classes.has(entity))) return `${t} cannot classify ${entity} at this level`;
            const conflict = known.find(other => this.excluded(t, other));
            if (conflict) return `${t} is incompatible with ${conflict}`;
            for (const base of bases.get(t) ?? []) {
                if (!lineage.get(entity)?.has(base) || (entity === base && !classes.get(t)!.isPowerType)) {
                    return `${entity} does not satisfy the base restriction on ${t} for ${base}`;
                }
            }
        }
        const combined = new Set([...known, ...lineage.get(candidate)!]);
        const blocked = groups.find(g => g.complete && combined.has(g.general) &&
            !g.specifics.some(s => [...combined].every(t => !this.excluded(s, t))));
        if (blocked) return `no specific in ${blocked.name} is compatible`;
    }

    private possible(entity: string, candidate: string, known: string[]): boolean {
        return !this.exclusion(entity, candidate, known);
    }

    /** Whether something of these types can also have another one, with no type below both of them. */
    admits(entity: string, candidate: string, known: string[]): boolean {
        return this.available(candidate) && this.possible(entity, candidate, known) &&
            known.every(t => this.sharesAncestor(candidate, t) || [candidate, t].some(one => this.schema.definitions.has(one)));
    }

    coverage(entity: string, specifics: string[], known: string[]): { choices: string[]; reasons: string[] } {
        const choices: string[] = [], reasons: string[] = [];
        for (const specific of specifics) {
            const reason = this.exclusion(entity, specific, known);
            if (reason) reasons.push(`${specific}: ${reason}`);
            else choices.push(specific);
        }
        return { choices, reasons };
    }

    private common(a: string, b: string): string[] {
        return [...this.schema.lineage].filter(([t, parents]) => this.available(t) && parents.has(a) && parents.has(b)).map(([t]) => t);
    }

    private *unresolved(known: string[]): Generator<[string, string]> {
        for (const [i, a] of known.entries()) {
            for (const b of known.slice(i + 1)) {
                if (this.sharesAncestor(a, b)) continue;
                // A condition decides membership by itself. Whatever satisfies
                // that of a category is in it without a type below both.
                if ([a, b].some(t => this.schema.definitions.has(t))) continue;
                if (!known.some(t => this.schema.lineage.get(t)!.has(a) && this.schema.lineage.get(t)!.has(b))) {
                    yield [a, b];
                }
            }
        }
    }

    // Only a unique consequence is evidence. A bare declaration or a power
    // type's automatic membership alone never selects a categorizer.
    forced(entity: string, types: Set<string>): string | undefined {
        const known = [...types];
        // A complete set is exhaustive even when its specifics can overlap.
        // A defined specific must earn membership from its predicate. Leave
        // that obligation for the coverage check after definitions run.
        for (const group of this.schema.groups) {
            if (!group.complete || !types.has(group.general) || group.specifics.some(t => types.has(t))) continue;
            const { choices } = this.coverage(entity, group.specifics, known);
            if (choices.length === 1 && !this.schema.definitions.has(choices[0])) return choices[0];
        }
        if (known.every(t => this.automatic.get(entity)?.has(t))) return;
        for (const [a, b] of this.unresolved(known)) {
            const candidates = this.common(a, b).filter(t => this.possible(entity, t, known));
            if (candidates.length === 1) return candidates[0];
        }
        if (known.some(t => this.isRoot(t))) return;
        const choices = this.kinds(entity, known);
        if (choices.length === 1) return choices[0];
    }

    /** The ultimate sortals that something can have beside what is known of it. */
    private kinds(entity: string, known: string[]): string[] {
        return this.roots.filter(root => this.possible(entity, root, known) &&
            known.every(t => this.sharesAncestor(root, t) ||
                this.common(root, t).some(w => this.possible(entity, w, known))));
    }

    check(entity: string, types: Set<string>): void {
        const at = this.schema.locations.get(entity)!;
        const classifier = this.schema.classes.has(entity);
        const known = [...types];
        const roots = known.filter(t => this.isRoot(t));
        const exempt = classifier && at.source !== 'state' && known.every(t => this.automatic.get(entity)!.has(t));
        if (!exempt && roots.length !== 1) {
            fail(at, 'invalid-ultimate-sortal', `${entity} requires one ${classifier ? 'higher-order ' : ''}ultimate sortal. Found {${roots.join(', ')}}.`,
                { about: [entity], remedy: roots.length ? declassified(at, roots, this.schema.types) : classified(at, () => this.kinds(entity, known), this.schema.types) });
        }
        for (const [i, a] of known.entries()) {
            for (const b of known.slice(i + 1)) {
                if (this.excluded(a, b)) fail(at, 'incompatible-classifications', `${entity} cannot instantiate both ${a} and ${b}.`,
                    { about: [entity], remedy: declassified(at, [a, b], this.schema.types) });
            }
        }
        for (const [a, b] of this.unresolved(known)) {
            fail(at, 'missing-common-subtype', `${entity} must instantiate a common subtype of ${a} and ${b}.`,
                { about: [entity], remedy: classified(at, () => this.common(a, b).filter(t => this.possible(entity, t, known) && !this.schema.definitions.has(t)), this.schema.types) });
        }
    }
}
