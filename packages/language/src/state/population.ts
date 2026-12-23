import { isUltimateSortal } from '../validation/stereotype-model.js';
import { findCycle } from '../utils/relation-graph.js';
import { fail, type Fact, type Location } from './syntax.js';
import { kindOf, mismatch } from './expressions.js';
import type { Schema, Slot } from './schema.js';

interface Claim {
    at: Location;
    slot: Slot;
    subject: string;
    expected: Set<string>;
    exact: boolean;
}

// Ordinary facts supply evidence in both directions. A claim about a
// definition constrains the result but cannot provide its own witness.
export class Population {
    readonly types = new Map<string, Set<string>>();
    private readonly memberships: Extract<Fact, { kind: 'membership' }>[] = [];
    private readonly claims: Claim[] = [];

    constructor(readonly schema: Schema, facts: Fact[]) {
        for (const [entity, at] of schema.locations) {
            this.types.set(entity, new Set());
            const higher = schema.classes.get(entity)?.instanceOf?.ref;
            if (higher) this.classify(at, entity, higher.name);
        }
        for (const fact of facts) {
            if (fact.kind === 'membership') this.classify(fact.at, fact.entity, fact.type);
            if (fact.kind === 'pair') {
                const slot = schema.association(fact.at, fact.name);
                this.supply(fact.at, slot, fact.left, [fact.right], false);
            }
        }
        // An endpoint supplied elsewhere may establish a receiver's type.
        // Never select an owner just because a spelling is unique.
        let pending = facts.filter(f => f.kind === 'slot');
        while (pending.length) {
            const next = pending.filter(f => {
                schema.entity(f.at, f.entity);
                const types = this.types.get(f.entity)!;
                if (!schema.slots.some(s => s.name === f.member && types.has(s.owner))) return true;
                this.supply(f.at, schema.member(f.at, types, f.member), f.entity, f.values, f.exact);
                return false;
            });
            if (next.length === pending.length) {
                const { at, entity, member } = next[0];
                fail(at, 'unresolved-member', `No member ${member} on ${entity}.`);
            }
            pending = next;
        }
        for (const r of schema.relations) {
            if (r.relation!.stereotype === 'instantiation') {
                for (const type of this.instances(r.target)) {
                    const def = schema.definitions.get(type);
                    if (def) fail(def.at, 'unsupported-dependency', `Cannot compute instantiation links through defined type ${type}.`);
                }
                for (const x of this.instances(r.owner)) {
                    for (const t of this.types.get(x)!) if (this.has(t, r.target)) r.link(x, t);
                }
            }
            if (r.relation!.stereotype === 'material') this.derive(r);
        }
    }

    has(entity: string, type: string): boolean {
        return this.types.get(entity)?.has(type) ?? false;
    }

    instances(type: string): string[] {
        return [...this.types.keys()].filter(e => this.has(e, type));
    }

    private classify(at: Location, entity: string, type: string): void {
        this.schema.entity(at, entity);
        this.schema.classifier(at, type);
        for (const parent of this.schema.lineage.get(type)!) {
            const { stereotype } = this.schema.classes.get(parent)!;
            if (isUltimateSortal(stereotype) && (stereotype === 'type') !== this.schema.classes.has(entity)) {
                fail(at, 'invalid-ultimate-sortal', `${entity} cannot instantiate ${parent} at this level.`);
            }
            for (const r of this.schema.relations) {
                if (r.relation!.stereotype !== 'instantiation' || parent !== r.target) continue;
                if (entity === r.owner || !this.schema.lineage.get(entity)?.has(r.owner)) {
                    fail(at, entity === r.owner ? 'instance-is-its-own-base' : 'instance-not-specializing-base',
                        `${entity} must properly specialize ${r.owner} to instantiate ${parent}.`);
                }
            }
            if (this.schema.definitions.has(parent)) {
                this.memberships.push({ kind: 'membership', at, entity, type: parent });
            } else this.types.get(entity)!.add(parent);
        }
    }

    private supply(at: Location, slot: Slot, subject: string, values: string[], exact: boolean): void {
        this.schema.entity(at, subject);
        const stereotype = slot.relation?.stereotype;
        const computed = stereotype === 'material' || slot.equation;
        for (const value of values) {
            if (kindOf(value) !== slot.kind) mismatch(at, `Expected ${slot.target} for ${subject}.${slot.name}.`);
            if (slot.relation) {
                this.schema.entity(at, value);
                this.classify(at, subject, slot.owner);
                this.classify(at, value, slot.target);
                if (stereotype === 'instantiation') {
                    const forward = this.schema.relations.includes(slot);
                    this.classify(at, forward ? subject : value, forward ? value : subject);
                    continue;
                }
            }
            if (!computed) slot.link(subject, value);
        }
        if (exact || computed) this.claims.push({ at, slot, subject, expected: new Set(values), exact });
    }

    private derive(relation: Slot): void {
        const ground = relation.relation!.derivedFrom[0].ref!.name;
        const at = this.schema.locations.get(ground)!;
        const path = (type: string) => {
            const paths = this.schema.slots.filter(slot => slot.relation?.stereotype === 'mediation'
                && this.schema.lineage.get(ground)!.has(slot.owner) && slot.target === type);
            if (paths.length !== 1 || relation.owner === relation.target) {
                fail(at, 'unsupported-ground', `Expected one distinct mediation from ${ground} to ${type}.`);
            }
            return paths[0];
        };
        const left = path(relation.owner), right = path(relation.target);
        for (const witness of this.instances(ground)) {
            for (const a of left.read(witness)) for (const b of right.read(witness)) relation.link(a, b);
        }
    }

    check(): void {
        for (const type of this.schema.classes.values()) {
            const cycle = findCycle(type, c => [...this.types.get(c.name)!].map(t => this.schema.classes.get(t)!));
            if (cycle) fail(this.schema.locations.get(type.name)!, 'instantiation-cycle',
                `Instantiation cycle through ${[type.name, ...cycle].join(' → ')}.`);
        }
        for (const { at, entity, type } of this.memberships) {
            if (!this.has(entity, type)) fail(at, 'membership-contradicts-definition', `${type}(${entity}) has no witness.`);
        }
        for (const { at, slot, subject, expected, exact } of this.claims) {
            const actual = slot.read(subject);
            const missing = [...expected].filter(x => !actual.has(x));
            const unexpected = exact ? [...actual].filter(x => !expected.has(x)) : [];
            if (missing.length || unexpected.length) {
                const name = slot.name ?? slot.relation!.name;
                fail(at, missing.length && (slot.equation || slot.relation?.stereotype === 'material')
                    ? 'tuple-contradicts-definition' : 'exact-set-mismatch',
                `${subject}.${name} is missing {${missing.join(', ')}} and has unexpected {${unexpected.join(', ')}}.`);
            }
        }
        for (const [entity, types] of this.types) {
            const at = this.schema.locations.get(entity)!;
            const classifier = this.schema.classes.has(entity);
            if (classifier && at.source === 'ontology' && !types.size) continue;
            const roots = [...types].filter(t => isUltimateSortal(this.schema.classes.get(t)!.stereotype));
            if (roots.length !== 1 || classifier !== (this.schema.classes.get(roots[0])!.stereotype === 'type')) {
                fail(at, 'invalid-ultimate-sortal', `${entity} requires one ${classifier ? 'higher-order ' : ''}ultimate sortal. Found {${roots.join(', ')}}.`);
            }
        }
        for (const slot of this.schema.slots) {
            for (const entity of this.instances(slot.owner)) {
                const set = slot.read(entity);
                if (set.size < slot.bounds.lower || set.size > slot.bounds.upper) {
                    const name = slot.name ?? slot.relation?.name ?? slot.target;
                    fail(this.schema.locations.get(entity)!, 'multiplicity-violated',
                        `${entity}.${name} requires ${slot.label}, found {${[...set].join(', ')}}.`);
                }
            }
        }
    }
}
