import { countMinimum, empty, goal, instance, minimum, type Minimum } from './cardinality.js';
import { Contents } from './contents.js';
import { suggestedScope } from './exploration.js';
import { conjuncts, type Formula } from './logic.js';
import type { Slot } from './schema.js';
import type { Theory } from './theory.js';

export interface AlloyScopeSuggestion {
    readonly maximum: number;
    readonly basis: 'declarations' | 'requirements' | 'witness';
}

// Keep automatic scopes usable even for rules that require an ever larger population.
const MAX_INFERRED = 256;

const incoming = (slot: Slot) => Math.max(1, slot.inverse?.bounds.upper ?? Infinity);
const required = (owners: number, each: number, sharing: number) => Math.max(each, Math.ceil(owners * each / sharing));

/** The selected goal and ground invariants can require populations that multiplicities alone miss. */
export function alloyScope(theory: Theory, witness?: number): AlloyScopeSuggestion {
    const contents = new Contents(theory), { schema, things, individuals } = contents;
    const baseline = suggestedScope(contents), declared = baseline + Math.min(4, baseline * contents.composingRules('entity'));
    const counts = new Map<string, number>();
    const raise = (type: string, count: number) => {
        if (!schema.classes.has(type)) return;
        const bounded = Math.min(MAX_INFERRED, count);
        for (const t of schema.lineageOf(type)) if (bounded > (counts.get(t) ?? 0)) counts.set(t, bounded);
    };
    const next = (type: string) => counts.get(type) ?? 0;
    const named = individuals.filter(name => !schema.isValue(name));
    const given = new Map<string, number>();
    for (const name of named) for (const type of theory.population.types.get(name) ?? []) {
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
    const wanted = theory.queries.find(q => !q.derived)?.holds;
    if (wanted) seed(wanted);

    const mandatory = [...schema.slots, ...schema.refinements].filter(s => s.kind === 'entity' && s.bounds.lower > 0);
    for (let round = 0; round < 8; round++) {
        const before = new Map(counts);
        for (const slot of mandatory) {
            const owners = next(slot.owner);
            if (owners) raise(slot.target, required(owners, slot.bounds.lower, incoming(slot)));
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
    // Ultimate sortals are disjoint. Other classes may overlap, including with known individuals.
    const bySort = theory.kinds.reduce((sum, kind) => sum + next(kind), 0);
    const reserved = things.length - named.length;
    const inferred = reserved + Math.min(MAX_INFERRED, Math.max(bySort, ...counts.values()));
    const verified = witness === undefined ? 0 : reserved + witness;
    const maximum = Math.max(declared, inferred, verified);
    return { maximum, basis: verified >= maximum ? 'witness' : inferred > declared ? 'requirements' : 'declarations' };
}
