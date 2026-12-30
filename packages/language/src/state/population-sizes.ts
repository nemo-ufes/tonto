import { countMinimum, empty, goal, instance, minimum, type Minimum } from './cardinality.js';
import { Commitments, HIERARCHIES } from './commitments.js';
import type { Contents } from './contents.js';
import { conjuncts, type Formula } from './logic.js';
import type { Slot } from './schema.js';

/** An estimate goes no further, also for rules that require an ever larger population. */
export const MAX_INFERRED = 256;

const incoming = (slot: Slot) => Math.max(1, slot.inverse?.bounds.upper ?? Infinity);
const required = (owners: number, each: number, sharing: number) => Math.max(each, Math.ceil(owners * each / sharing));

/**
 * How many instances of each type a state is likely to need: what the axioms, a formula that is wanted and
 * the multiplicities ask for together. It is an estimate, and good enough to begin a search with. What an
 * axiom says in another way can require more, and someone who no longer exists is no instance.
 */
export function populationOf({ schema, theory, individuals }: Contents, wanted?: Formula): ReadonlyMap<string, number> {
    const counts = new Map<string, number>();
    const raise = (type: string, count: number) => {
        if (!schema.classes.has(type)) return;
        const bounded = Math.min(MAX_INFERRED, count);
        for (const t of schema.lineageOf(type)) if (bounded > (counts.get(t) ?? 0)) counts.set(t, bounded);
    };
    const next = (type: string) => counts.get(type) ?? 0;
    const given = new Map<string, number>();
    for (const name of individuals) if (!schema.isValue(name)) for (const type of theory.population.types.get(name) ?? []) {
        given.set(type, (given.get(type) ?? 0) + 1);
    }
    for (const [type, count] of given) raise(type, count);

    const minima: Minimum[] = [];
    const seed = (formula: Formula) => {
        for (const part of conjuncts(formula)) {
            const target = goal(part);
            if (target) {
                raise(target.type, 1);
                if (target.slot?.kind === 'entity') raise(target.target ?? target.slot.target, 1);
            }
            const count = countMinimum(part);
            const type = count && instance(count.body, count.variable);
            if (count && type) raise(type, count.count);
            if (part.op !== 'some') continue;
            // A requirement on one existentially bound object does not apply to all objects of its type.
            const parts = conjuncts(part.body), owner = parts.map(atom => instance(atom, part.variable)).find(t => t !== undefined);
            if (!owner) continue;
            raise(owner, 1);
            for (const atom of parts) {
                const need = minimum(owner, part.variable, atom);
                if (need) follow(need, 1);
            }
        }
    };

    function follow({ path: [first, second], count }: Minimum, owners: number) {
        if (first.kind !== 'entity' || second && second.kind !== 'entity') return;
        if (!second) {
            raise(first.target, required(owners, count, incoming(first)));
            return;
        }
        const intermediates = Math.max(1, Math.ceil(count / Math.max(1, second.bounds.upper)));
        raise(first.target, required(owners, intermediates, incoming(first)));
        raise(second.target, required(owners, count, incoming(first) * incoming(second)));
    }

    for (const { code, variables, domain, condition } of theory.checks) {
        if (code !== 'invariant-violated') continue;
        if (!variables.length && empty(domain)) seed(condition);
        const all = condition.op === 'all' && empty(domain) ? condition : undefined;
        const owner = all?.variable ?? (variables.length === 1 ? variables[0] : undefined);
        if (!owner) continue;
        const [guard, body] = all?.args ?? [domain, condition], type = instance(guard, owner);
        if (!type) continue;
        for (const part of conjuncts(body)) {
            const need = minimum(type, owner, part);
            if (need) minima.push(need);
        }
    }
    if (wanted) seed(wanted);

    const mandatory = [...schema.slots, ...schema.refinements].filter(s => s.kind === 'entity' && s.bounds.lower > 0);
    // Where nothing leads back to itself, as with a final that depends on two earlier matches, whatever has such links is one more.
    const commitments = Commitments.of(schema), upward = new Set(HIERARCHIES.flatMap(one => commitments.steps(one)).flatMap(slot => [slot, slot.inverse!]));
    for (let round = 0; round < 8; round++) {
        const before = new Map(counts);
        for (const slot of mandatory) {
            const owners = next(slot.owner);
            if (!owners) continue;
            raise(slot.target, required(owners, slot.bounds.lower, incoming(slot)));
            if (upward.has(slot)) for (const type of schema.lineageOf(slot.owner)) if (schema.lineageOf(slot.target).has(type)) raise(type, slot.bounds.lower + 1);
        }
        for (const need of minima) {
            const owners = next(need.type);
            if (owners) follow(need, owners);
        }
        for (const group of schema.groups) {
            if (group.disjoint && schema.classes.has(group.general) && group.specifics.every(t => schema.classes.has(t))) {
                raise(group.general, group.specifics.reduce((sum, type) => sum + next(type), 0));
            }
        }
        if (counts.size === before.size && [...counts].every(([type, count]) => before.get(type) === count)) break;
    }
    return counts;
}
