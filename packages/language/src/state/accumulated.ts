import { isEnumeration, isDatatype } from '../generated/ast.js';
import { possibleNaturesOf } from '../utils/nature-reasoning.js';
import { isRigid } from '../validation/stereotype-model.js';
import { and, type Formula, type Term, type Variable } from './logic.js';
import type { Schema, Slot } from './schema.js';
import type { Rule, Theory } from './theory.js';

/** One step from an entity to another, through any of some slots. With `repeated`, one or more of them in a row. */
export interface Step { readonly slots: readonly Slot[]; readonly repeated: boolean }

export type Path = readonly Step[];

/** An entity of some types, with a link to another one through each of these slots. */
export interface Description { readonly types: readonly string[]; readonly links: readonly { slot: Slot; to: Description }[] }

type Link = Formula & { op: 'link' | 'reach' };
type Typed = Formula & { op: 'instance' };

/** The conjunctions of which a formula is the disjunction, unless there are too many for a reader. */
function alternatives(f: Formula): Formula[][] | undefined {
    if (f.op === 'some') return alternatives(f.body);
    if (f.op !== 'or' && f.op !== 'and') return [[f]];
    let whole: Formula[][] = f.op === 'or' ? [] : [[]];
    for (const arg of f.args) {
        const found = alternatives(arg);
        if (!found || whole.length * found.length > 32) return undefined;
        whole = f.op === 'or' ? [...whole, ...found] : whole.flatMap(a => found.map(b => [...a, ...b]));
    }
    return whole;
}

/** Entities with their links and types, which is all that some conditions say, or nothing if they say more. */
class Situation {
    readonly links: Link[] = [];
    readonly types: Typed[] = [];
    private readonly same = new Map<Variable, Variable>();

    static of(parts: readonly Formula[], ends: readonly Variable[]): Situation | undefined {
        const found = new Situation();
        for (const part of parts) {
            if (part.op === 'compare' && part.operator === '=') {
                const [a, b] = [found.nodeOf(part.left), found.nodeOf(part.right)];
                if (!a || !b) return undefined;
                // The ends keep their names.
                if (a !== b) if (ends.includes(a)) found.same.set(b, a); else found.same.set(a, b);
            } else if (part.op === 'link' || part.op === 'reach') found.links.push(part);
            else if (part.op === 'instance' && !part.composed) found.types.push(part);
            else return undefined;
        }
        return found;
    }

    nodeOf(term: Term): Variable | undefined {
        if (term.op !== 'variable') return undefined;
        let node = term.variable;
        while (this.same.has(node)) node = this.same.get(node)!;
        return node;
    }

    /** The slots of a link as they are read from a node, with the entity at the other end. */
    from(node: Variable, link: Link): { slots: readonly Slot[]; far: Variable } | undefined {
        const isForward = this.nodeOf(link.left) === node;
        if (!isForward && this.nodeOf(link.right) !== node) return undefined;
        const slots = link.op === 'link' ? [link.slot] : link.slots, far = this.nodeOf(isForward ? link.right : link.left);
        const oriented = isForward ? slots : slots.flatMap(slot => slot.inverse ?? []);
        return far && oriented.length === slots.length ? { slots: oriented, far } : undefined;
    }

    /** The types that the links of an entity give it, since each end of a relation has one. */
    implied(schema: Schema, node: Variable): Set<string> {
        const found = new Set<string>();
        for (const link of this.links) for (const side of ['left', 'right'] as const) {
            if (this.nodeOf(link[side]) !== node) continue;
            const lineages = (link.op === 'link' ? [link.slot] : link.slots).map(slot => schema.lineageOf(side === 'left' ? slot.owner : slot.target));
            for (const type of lineages[0]) if (lineages.every(lineage => lineage.has(type))) found.add(type);
        }
        return found;
    }

    /**
     * Whether all of this holds at one instant whenever each part holds at
     * some instant. One part gives the instant, and the entities in it exist
     * then. What is fixed for as long as one of those exists holds then too.
     */
    coincides(schema: Schema): boolean {
        const isLasting = (type: string) => {
            const declaration = schema.declarationOf(type);
            return isDatatype(declaration) || isEnumeration(declaration) || isRigid(declaration.stereotype);
        };
        const varying = this.types.filter(t => !isLasting(t.type) && !this.implied(schema, this.nodeOf(t.of)!).has(t.type));
        const nodes = [...this.links.flatMap(l => [l.left, l.right]), ...this.types.map(t => t.of)].map(t => this.nodeOf(t)!);
        const covers = (existing: Set<Variable>, given?: Link | Typed) => {
            const holding = new Set<Link>(given && given.op !== 'instance' ? [given] : []);
            for (const node of existing) for (const link of this.links) {
                const step = this.from(node, link);
                if (!step || link.op === 'reach' || !step.slots.every(isFixed)) continue;
                holding.add(link);
                existing.add(step.far);
            }
            return this.links.every(l => holding.has(l)) && varying.every(t => t === given);
        };
        return !nodes.length || nodes.some(node => covers(new Set([node]))) || this.links.some(l => covers(new Set([this.nodeOf(l.left)!, this.nodeOf(l.right)!]), l)) ||
            varying.some(t => covers(new Set([this.nodeOf(t.of)!]), t));
    }
}

/** Whether what is at the end of a slot stays the same for as long as its owner exists. */
function isFixed({ constant, redefines }: Slot): boolean {
    return constant || !!redefines && isFixed(redefines);
}

/**
 * The paths that say the same as a condition on two entities, if it says no
 * more than that one of them leads from the first to the second. The ends of
 * a relation have its types, so a condition that repeats those adds nothing.
 */
export function pathsBetween({ schema, rules }: Pick<Theory, 'schema' | 'rules'>, f: Formula, from: Variable, to: Variable, accumulated = false): Path[] | undefined {
    const paths = alternatives(f)?.map(parts => {
        const situation = Situation.of(parts, [from, to]);
        if (!situation || accumulated && !situation.coincides(schema)) return undefined;
        const isImplied = ({ of, type }: Typed) => !rules.some(r => r.head === type) && situation.implied(schema, situation.nodeOf(of)!).has(type);
        return situation.types.every(isImplied) ? pathThrough(situation, from, to) : undefined;
    });
    return paths?.length && paths.every(path => path !== undefined) ? paths : undefined;
}

function pathThrough(situation: Situation, from: Variable, to: Variable): Path | undefined {
    const left = new Set(situation.links), path: Step[] = [], start = situation.nodeOf({ op: 'variable', variable: from })!, end = situation.nodeOf({ op: 'variable', variable: to })!;
    const seen = new Set([start]);
    let node = start;
    while (left.size) {
        const [next, another] = [...left].flatMap(link => {
            const step = situation.from(node, link);
            return step ? [{ link, ...step }] : [];
        });
        if (!next || another || node === end || seen.has(next.far)) return undefined;
        path.push({ slots: next.slots, repeated: next.link.op === 'reach' });
        left.delete(next.link);
        seen.add(next.far);
        node = next.far;
    }
    return node === end && path.length ? path : undefined;
}

/**
 * What the instances of a defined type have been at some time, for each way of
 * being one, if the facts gathered over time show exactly that. They do for
 * links to entities that hold together at one instant. They do not for a
 * negation, a number or a value that changes (relational-extension.md, 9.7).
 */
export function descriptionsOf({ schema }: Theory, { head, variables: [x], domain, condition }: Rule): Description[] | undefined {
    // A type without a supertype selects among everything of its natures.
    const isNatured = domain.op === 'nature' || domain.op === 'or' && domain.args.every(f => f.op === 'nature');
    const found = alternatives(isNatured ? condition : and(domain, condition))?.map(parts => {
        const situation = Situation.of(parts, [x]);
        if (!situation?.coincides(schema)) return undefined;
        if (isNatured && !hasNatureOf(schema, situation, x, head as string)) return undefined;
        const left = new Set(situation.links), seen = new Set([x]);
        const describe = (node: Variable): Description | undefined => {
            const links: { slot: Slot; to: Description }[] = [];
            for (const link of [...left]) {
                const step = left.has(link) ? situation.from(node, link) : undefined;
                if (!step) continue;
                if (link.op === 'reach' || seen.has(step.far)) return undefined;
                left.delete(link);
                seen.add(step.far);
                const to = describe(step.far);
                if (!to) return undefined;
                links.push({ slot: step.slots[0], to });
            }
            return { types: [...new Set(situation.types.filter(t => situation.nodeOf(t.of) === node).map(t => t.type))], links };
        };
        const description = describe(x);
        return left.size || !situation.types.every(t => seen.has(situation.nodeOf(t.of)!)) ? undefined : description;
    });
    return found?.length && found.every(each => each !== undefined) ? found : undefined;
}

function hasNatureOf(schema: Schema, situation: Situation, x: Variable, head: string): boolean {
    const allowed = possibleNaturesOf(schema.classes.get(head)!);
    if (!allowed) return true;
    const types = [...situation.implied(schema, x), ...situation.types.filter(t => situation.nodeOf(t.of) === x).map(t => t.type)];
    return types.some(type => {
        const natures = possibleNaturesOf(schema.classes.get(type)!);
        return !!natures && [...natures].every(nature => allowed.has(nature));
    });
}
