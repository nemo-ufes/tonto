import type { Kind } from './expressions.js';
import { read, walk, type Formula, type Term } from './logic.js';
import { Quantities } from './quantities.js';
import type { Schema, Slot } from './schema.js';
import { sortedThings, type Axiom, type Theory } from './theory.js';

/** What a state or an axiom says of something that a definition determines, or that a set of values is complete. */
export type Claim =
    | { readonly code: 'membership-contradicts-definition'; readonly head: string; readonly entity: string }
    | { readonly code: 'tuple-contradicts-definition' | 'exact-set-mismatch'; readonly head: Slot; readonly slot: Slot; readonly subject: string; readonly values: readonly string[] };

export type Pair = readonly [subject: string, value: string];

/** The kind of what is at the first end of a relation, or of what has an attribute. */
export const ownerKind = (slot: Slot, schema: Schema): Kind => slot.relation ? slot.inverse!.kind : schema.kindOfType(slot.owner);

/**
 * What a theory speaks of, for a language that has to be told what each
 * thing and each value is: the individuals with their types, the links, and
 * the values that have attributes.
 */
export class Contents {
    readonly schema: Schema;
    /** The types, relations and attributes that a rule determines. */
    readonly defined: ReadonlySet<string | Slot>;
    readonly formulas: readonly Formula[];
    readonly quantities: Quantities;
    /** Whether an axiom speaks of types as things, or the ontology has types of types. */
    readonly hasTypes: boolean;
    readonly individuals: readonly string[];
    /** The relations, each in its canonical direction, and the attributes. */
    readonly fields: readonly Slot[];

    constructor(readonly theory: Theory) {
        const { schema, rules, checks, expectations, conjectures, queries, kinds, isState } = theory;
        this.schema = schema;
        this.defined = new Set(rules.map(r => r.head));
        const formulas = [...rules.flatMap(r => [r.domain, r.condition]), ...[...checks, ...expectations, ...conjectures].flatMap(a => [a.domain, a.condition]), ...queries.map(q => q.condition)];
        for (const { head, variables: [x, v] } of rules) if (typeof head !== 'string') formulas.push({ op: 'link', slot: head, left: read(x), right: read(v) });
        this.formulas = formulas;
        this.quantities = new Quantities(schema, formulas);
        this.fields = [...schema.relations, ...schema.slots.filter(s => !s.relation)];
        const isType = (f: Formula | Term) => f.op === 'classified' || f.op === 'specializes' || f.op === 'entity' && schema.classes.has(f.name);
        this.hasTypes = schema.bases.size > 0 || isState && sortedThings(theory).some(x => schema.classes.has(x)) || kinds.some(k => !schema.acceptsLevel(k, false)) || formulas.some(f => [...walk(f)].some(isType));
        this.individuals = [...schema.locations.keys()].filter(name => !schema.classes.has(name));
    }

    /** Everything that a state has: its individuals, and the types where an axiom speaks of them. */
    get things(): string[] {
        return [...this.individuals, ...this.hasTypes ? this.schema.classes.keys() : []];
    }

    /** Definitions that can compose new individuals or structured values. */
    composingRules(kind: 'data' | 'entity'): number {
        return this.theory.rules.filter(r => [...walk(r.condition)].some(f =>
            f.op === 'instance' && f.composed && this.schema.kindOfType(f.type) === kind)).length;
    }

    /** The ultimate sortal that the facts give something. */
    kindOf(entity: string): string | undefined {
        const types = this.theory.population.types.get(entity);
        return this.theory.kinds.find(k => types?.has(k));
    }

    /** The types that the facts give something, without those that follow from others or from this one. */
    typesOf(entity: string, known?: string): string[] {
        const { schema, defined, theory: { population } } = this, types = [...population.types.get(entity)!].filter(t => !defined.has(t) && !(known && schema.lineageOf(known).has(t)));
        return types.filter(t => !types.some(other => other !== t && schema.lineageOf(other).has(t)));
    }

    /** Whether a type is one of the things, or of the values that have attributes or are listed. */
    isListed(type: string): boolean {
        return this.schema.classes.has(type) || this.schema.isStructured(type) || this.schema.enumerations.has(type);
    }

    ownerKind(slot: Slot): Kind {
        return ownerKind(slot, this.schema);
    }

    /** The links and values that the facts give, with those of the relations that specialize others. */
    pairs(): Map<Slot, readonly Pair[]> {
        const pairs = new Map(this.fields.filter(s => !this.defined.has(s)).map(slot => [slot, new Map<string, Pair>()] as const));
        const add = (slot: Slot, pair: Pair): boolean => {
            const own = pairs.get(slot)!, key = JSON.stringify(pair), isNew = !own.has(key);
            if (isNew) own.set(key, pair);
            return isNew;
        };
        for (const slot of pairs.keys()) for (const [subject, values] of slot.data) for (const value of values) add(slot, [subject, value]);
        for (let isChanged = true; isChanged;) {
            isChanged = false;
            for (const { code, domain, condition } of this.theory.typing) {
                if (code !== 'subsets-violated' || domain.op !== 'link' || condition.op !== 'link') continue;
                const isSame = domain.left.op === 'variable' && condition.left.op === 'variable' && condition.left.variable === domain.left.variable;
                for (const [a, b] of [...pairs.get(domain.slot)!.values()]) if (add(condition.slot, isSame ? [a, b] : [b, a])) isChanged = true;
            }
        }
        return new Map([...pairs].map(([slot, own]) => [slot, [...own.values()]]));
    }

    /** What is said of something defined, and which sets are said to be complete. */
    claims(): Claim[] {
        const { schema, defined, hasTypes, theory: { population: { stated }, isState } } = this, pairs = this.pairs(), found: Claim[] = [];
        for (const { entity, type } of stated.memberships) if (hasTypes || !schema.classes.has(entity)) found.push({ code: 'membership-contradicts-definition', head: type, entity });
        for (const { slot, subject, expected, exact } of stated.links) {
            if (!hasTypes && slot.relation?.stereotype === 'instantiation') continue;
            const head = slot.forward, values = [...expected];
            if (defined.has(head) && values.length) found.push({ code: 'tuple-contradicts-definition', head, slot, subject, values });
            // A state gives what is not defined, so only what something else says of it can be too much. To an ontology each state adds more.
            const isGiven = isState && !defined.has(head) && pairs.get(head)!.filter(pair => pair[slot === head ? 0 : 1] === subject).length === values.length;
            if (exact && !isGiven) found.push({ code: 'exact-set-mismatch', head, slot, subject, values });
        }
        return found;
    }

    /** Every value that is written with the name of its datatype, among those that the facts give. The individuals among them are below a class. */
    values(): Set<string> {
        const { schema } = this, found = new Set(this.individuals.filter(name => schema.isValue(name)));
        for (const slot of schema.slots) for (const [subject, values] of slot.data) {
            if (slot.kind === 'data') for (const value of values) found.add(value);
            if (this.ownerKind(slot) === 'data') found.add(subject);
        }
        return found;
    }

    /** The datatype of a value that has attributes, which its text begins with. */
    datatypeOf(value: string): string {
        return value.slice(0, value.indexOf(' '));
    }

    /** What a file calls a value that is one of its things. */
    valueLabel(name: string): string {
        const type = this.datatypeOf(name);
        return `${type}_${this.individuals.filter(x => this.schema.isValue(x) && this.datatypeOf(x) === type).indexOf(name) + 1}`;
    }

    /** The datatypes whose values have attributes or no built-in datatype above them, each with its attributes. */
    structures(): Map<string, Slot[]> {
        const { schema } = this, found = new Map<string, Slot[]>(), names = new Set([...schema.slots, ...schema.refinements].flatMap(s => [s.owner, s.target]).flatMap(t => schema.isStructured(t) ? [t, ...schema.lineageOf(t), ...schema.datatypesBelow(t)] : []).concat([...schema.grouped.keys()]));
        for (const name of names) if (schema.isStructured(name)) found.set(name, schema.attributesOf(schema.lineageOf(name)));
        return found;
    }

    /** The values among these that differ only in the order of an ordered attribute, which a set leaves out. */
    alike(values: Iterable<string>): string[] {
        const structures = this.structures(), groups = new Map<string, string[]>();
        for (const value of values) {
            const type = this.datatypeOf(value), key = JSON.stringify([type, ...(structures.get(type) ?? []).map(slot => [...slot.data.get(value) ?? []].map(String).sort())]);
            groups.set(key, [...groups.get(key) ?? [], value]);
        }
        return [...groups.values()].filter(group => group.length > 1).flat();
    }

    /** The datatypes with attributes right above another. */
    structuresAbove(name: string): string[] {
        return [...this.schema.lineageOf(name)].filter(t => t !== name && this.schema.isStructured(t));
    }
}

/** A name for a condition, from what it is about. */
export function labelOf({ code, name }: Axiom, i: number): string {
    const word = name.replace(/ \[.*$/, '');
    switch (code) {
        case 'multiplicity-violated': return `${word}_multiplicity`;
        case 'disjointness-violated': return `${word}_disjoint`;
        case 'coverage-violated': return `${word}_complete`;
        case 'categorizer-enumeration-violated': return `${word}_enumerated`;
        case 'incompatible-classifications': return `${word}_natures`;
        case 'membership-contradicts-definition': return `${word}_as_written`;
        case 'definition-exceeds-ground': return `${word}_grounded`;
        case 'redefinition-violated': return `${word}_redefined`;
        case 'refined-type-violated': return `${word.replace(/:.*$/, '')}_type`;
        case 'relator-binds-one': return `${name.replace(/ binds .*$/, '')}_binds_two`;
        case 'unique-violated': return name.replace(/ is unique$/, '_unique');
        case 'expectation-failed': return `expected_${i + 1}`;
        case 'conjecture-refuted': return name.startsWith('Conjecture "') ? `conjecture_${i + 1}` : word;
        case 'independence': return name.startsWith('Independence "') ? `independence_${i + 1}` : word;
        default: return word;
    }
}
