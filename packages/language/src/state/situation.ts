import { membersOf } from './members.js';
import { isAntiRigid, isRigid, isUltimateSortal } from '../validation/stereotype-model.js';
import { Contents } from './contents.js';
import { Existence } from './existence.js';
import type { Kind } from './expressions.js';
import { calculate, compareNumbers, fractionOf } from './numbers.js';
import type { Slot } from './schema.js';
import { contentOf } from './symbols.js';
import { isNameless } from './syntax.js';
import { compareTemporal } from './temporal.js';
import type { Theory } from './theory.js';
import type { Names } from './tptp.js';

/** A finite model as a prover prints it: what each sort has, what each predicate holds of, and what each constant is. */
export interface FiniteModel {
    readonly elements: ReadonlyMap<string, readonly string[]>;
    readonly rows: ReadonlyMap<string, readonly (readonly string[])[]>;
    readonly constants: ReadonlyMap<string, string>;
    /** What the numbers among the elements are, where the model says so. */
    readonly numbers: ReadonlyMap<string, string>;
}

function read(output: string): FiniteModel {
    const text = /SZS output start FiniteModel[^\n]*\n([^]*?)% SZS output end/.exec(output)?.[1] ?? '', elements = new Map<string, string[]>(), rows = new Map<string, string[][]>();
    for (const [, name, sort] of text.matchAll(/^tff\(declare_\w+,type,(fmb_\w+):(\w+)\)\./gm)) elements.set(sort, [...elements.get(sort) ?? [], name]);
    // A predicate that does not hold has a tilde before it, and a function has a value behind it.
    for (const [, name, args] of text.matchAll(/^\s+(?:& )?([a-z]\w*)\(([^()]*)\)$/gm)) rows.set(name, [...rows.get(name) ?? [], args.split(',')]);
    return { elements, rows, constants: new Map([...text.matchAll(/^tff\(\w+,axiom,(\w+) = (fmb_\w+)\)\./gm)].map(([, name, element]) => [name, element])),
        numbers: new Map([...text.matchAll(/^tff\(\w+,axiom,(fmb_\w+) = (-?\d+\/\d+)\)\./gm)].map(([, element, value]) => [element, value])) };
}

/** Why a model gives no state. */
export type Obstacle =
    /** Its order has more days, or more times, than there are between two that the axioms name. */
    | 'values'
    /** It has something that a state of this ontology has no way to say. */
    | 'words';

interface Link { readonly slot: Slot; readonly left: string; readonly right: string }
interface Thing {
    readonly element: string;
    readonly types: readonly string[];
    readonly label: string;
    /** The types among them that only the state introduces, by their elements. */
    readonly further: readonly string[];
    /** Whether its declaration has to say that it no longer exists, since no date does. */
    readonly isFormer?: boolean;
    /** Of a type that the state introduces: what it specializes, among the types of the ontology and among those of the state. */
    readonly introduced?: { readonly stereotype: string; readonly above: readonly string[]; readonly further: readonly string[] };
}

/** What a state can leave out and still be the example that it is. */
export type Part = Thing | Link;

const DAY = 86_400, FIRST = Date.UTC(2026, 0, 1) / 1000;

/**
 * The situation that a finite model describes, written as a state. The model
 * has no names for its things and values, so they get plain ones here, and
 * each number, day or time that fits its place in the order.
 */
export class Situation {
    readonly things: readonly Thing[];
    readonly links: readonly Link[];
    readonly obstacles = new Set<Obstacle>();
    /** Links to an individual of the axioms that has no name, which a state cannot write. */
    readonly unsaid = new Set<Link>();
    private readonly model: FiniteModel;
    private readonly contents: Contents;
    /** The individuals and types that have a name already, by their elements. */
    private readonly named = new Map<string, string>();
    private readonly values = new Map<Kind, Map<string, string>>();
    private readonly inheritedLinks = new Map<Slot, Set<string>>();

    constructor(private readonly theory: Theory, private readonly names: Names, output: string | FiniteModel) {
        this.model = typeof output === 'string' ? read(output) : output;
        this.contents = new Contents(theory);
        for (const [name, constant] of names.entities) {
            const element = this.model.constants.get(constant);
            if (element) this.named.set(element, name);
        }
        this.things = this.findThings();
        this.links = this.findLinks();
        for (const { slot, left, right } of this.links) for (const [kind, element] of [[this.contents.ownerKind(slot), left], [slot.kind, right]] as const) if (kind !== 'entity') this.valueOf(kind, element);
    }

    /** The datatype of a thing that is a value of one. A state writes it as a value and declares nothing. */
    private isValue(element: string): boolean {
        const { schema } = this.theory, name = this.named.get(element);
        return name !== undefined ? schema.isValue(name) : this.typesOf(element).some(type => schema.grouped.has(type));
    }

    /** The types that the situation has instances of, and the relations and attributes that it has values of. */
    shown(without: ReadonlySet<Part> = new Set()): Set<string> {
        const { schema } = this.theory, members = membersOf(schema);
        return new Set([...this.things.filter(t => !without.has(t)).flatMap(({ types, label }) => [...types, label]).flatMap(type => [...schema.lineage.get(type)!]), ...this.links.filter(l => !without.has(l)).flatMap(({ slot }) => [...members.get(slot.forward)?.above ?? []])]);
    }

    private holds(name: string): readonly (readonly string[])[] {
        return this.model.rows.get(name) ?? this.model.elements.get(name)?.map(element => [element]) ?? [];
    }

    private typesOf(element: string): string[] {
        return [...this.theory.schema.classes.keys()].filter(type => this.holds(this.names.type(type)).some(([x]) => x === element));
    }

    /** Those among some types that no other of them specializes. */
    private lowest(types: readonly string[]): string[] {
        return types.filter(t => !types.some(other => other !== t && this.theory.schema.lineage.get(other)!.has(t)));
    }

    private findThings(): Thing[] {
        const { schema } = this.theory, { defined } = this.contents, { levels } = this.names, found: Thing[] = [], elements = this.model.elements.get(this.names.sort('entity')) ?? [];
        const [instances, below] = levels ? [this.holds(levels.instance), this.holds(levels.specializes)] : [[], []], byElement = new Map(elements.map(e => [e, this.typesOf(e)]));
        // Something above the individuals that the ontology does not name is a type that the state introduces.
        const own = new Set(elements.filter(e => !this.named.has(e) && (byElement.get(e)!.some(t => schema.bases.has(t)) || instances.some(([, type]) => type === e) || below.some(([type]) => type === e))));
        const above = (element: string) => below.filter(([type, general]) => type === element && general !== element).map(([, general]) => general);
        /** Those types of the state that no other one of them specializes. */
        const nearest = (types: readonly string[]) => types.filter(t => own.has(t) && !types.some(other => other !== t && own.has(other) && above(other).includes(t)));
        for (const element of elements) {
            const types = byElement.get(element)!, given = this.lowest(types.filter(t => !defined.has(t))), isOwn = own.has(element);
            if (!types.length && !isOwn) {
                const was = this.formerTypeOf(element);
                if (was) found.push({ element, types: [was], label: was, further: [], isFormer: !this.hasEnd(element) });
                continue;
            }
            const general = isOwn ? this.lowest(above(element).flatMap(e => this.named.get(e) ?? [])) : [], stereotype = isOwn ? this.stereotypeOf(general) : undefined;
            if (!this.named.has(element) && !given.length || isOwn && !stereotype) { this.obstacles.add('words'); continue; }
            found.push({
                element, types: given, label: this.lowest(types)[0], further: nearest(instances.flatMap(([x, type]) => x === element ? [type] : [])),
                ...stereotype && { introduced: { stereotype, above: general, further: nearest(above(element)) } }
            });
        }
        const order = [...schema.classes.keys()], depth = ({ introduced, element }: Thing) => introduced ? above(element).length - elements.length : 0;
        return found.sort((a, b) => depth(a) - depth(b) || order.indexOf(a.label) - order.indexOf(b.label));
    }

    private isAt(slot: Slot, side: 0 | 1, element: string): boolean {
        return this.holds(this.names.field(slot.forward)).some(pair => pair[slot === slot.forward ? side : 1 - side] === element);
    }

    /** Whether a date says already that something has ceased to exist. */
    private hasEnd(element: string): boolean {
        return [...Existence.of(this.theory.schema).ends].some(slot => this.isAt(slot, 0, element));
    }

    /** What something was that no longer exists, for a state to say. The model has it in no type. */
    private formerTypeOf(element: string): string | undefined {
        const { schema, kinds } = this.theory, existence = Existence.of(schema), { fields } = this.contents;
        if (this.named.has(element)) return undefined;
        const isAt = (slot: Slot, side: 0 | 1) => this.isAt(slot, side, element);
        // Only what ended is of no type. Whatever else is of none has nothing to do with the axioms.
        if (!this.hasEnd(element) && !existence.formerEnds.some(end => isAt(end, 1))) return undefined;
        const types = [...existence.formerEnds.filter(end => isAt(end, 1)).map(end => end.target), ...fields.filter(slot => !slot.relation && existence.mayBeOfFormer(slot) && isAt(slot, 0)).map(slot => slot.owner)];
        const own = kinds.filter(kind => existence.mayCease(kind) && types.every(type => existence.canShare(kind, type)));
        // Of several, the one that is spoken of itself.
        const kind = own.find(k => types.some(type => schema.lineageOf(type).has(k))) ?? own[0];
        // A rigid type that an attribute belongs to says more than its kind does.
        return kind && ([...types].filter(type => schema.lineageOf(type).has(kind) && isRigid(schema.classes.get(type)!.stereotype))
            .sort((a, b) => schema.lineageOf(b).size - schema.lineageOf(a).size)[0] ?? kind);
    }

    /** What to declare a type as that specializes these, whose instances have a kind already. */
    private stereotypeOf(above: readonly string[]): string | undefined {
        const { classes, lineage } = this.theory.schema, stereotypes = above.map(t => classes.get(t)!.stereotype);
        return above.some(t => [...lineage.get(t)!].some(g => isUltimateSortal(classes.get(g)!.stereotype))) ? stereotypes.find(isAntiRigid) ?? 'subkind' : undefined;
    }

    private findLinks(): Link[] {
        const { defined, fields } = this.contents, things = new Set([...this.things.map(t => t.element), ...this.named.keys()]), found: Link[] = [], further = new Map(this.things.map(t => [t.element, t.further]));
        // That something instantiates a type is said where it is declared, and what follows from that is not said again.
        const isDeclared = (slot: Slot, x: string, type: string) => slot.relation?.stereotype === 'instantiation' && this.isImplied(type, further.get(x) ?? []);
        const inherited = (end: Slot, of: string) => {
            const owners = this.inheritedLinks.get(end) ?? new Set();
            owners.add(of);
            this.inheritedLinks.set(end, owners);
        };
        for (const slot of fields) if (!defined.has(slot)) {
            // What a more specific relation says need not be said again.
            const said = new Set([...slot.specifics, ...slot.inverse?.specifics ?? []].filter(s => !defined.has(s.forward)).flatMap(specific => {
                const isTurned = slot.specifics.has(specific) !== (specific === specific.forward);
                return this.holds(this.names.field(specific)).map(([a, b]) => isTurned ? `${b} ${a}` : `${a} ${b}`);
            }));
            const isThere = (kind: Kind, element: string) => kind !== 'entity' || things.has(element);
            for (const [left, right] of this.holds(this.names.field(slot))) {
                if (!slot.relation && (this.contents.ownerKind(slot) === 'data' || this.isValue(left))) continue;
                if (said.has(`${left} ${right}`)) {
                    inherited(slot, left);
                    if (slot.inverse) inherited(slot.inverse, right);
                } else if (!isDeclared(slot, left, right) && isThere(this.contents.ownerKind(slot), left) && isThere(slot.kind, right)) found.push({ slot, left, right });
            }
        }
        return found;
    }

    /** Whether one of some types that the state introduces is this one or specializes it. */
    private isImplied(type: string, further: readonly string[]): boolean {
        const { levels } = this.names;
        return further.some(own => own === type || !!levels && this.holds(levels.specializes).some(([a, b]) => a === own && b === type));
    }

    // Values.

    /** A value as a state writes it. */
    private valueOf(kind: Kind, element: string): string {
        if (kind === 'data') return this.datum(element, 0);
        if (!this.values.has(kind)) this.values.set(kind, this.placed(kind));
        return this.values.get(kind)!.get(element) ?? '';
    }

    private datum(element: string, depth: number): string {
        const { schema } = this.theory, structures = this.contents.structures(), all = [...structures.keys()].filter(t => this.holds(this.names.type(t)).some(([x]) => x === element));
        const type = all.find(t => all.every(other => schema.lineageOf(t).has(other)));
        if (!type || depth > 5) { this.obstacles.add('words'); return ''; }
        const parts = structures.get(type)!.flatMap(slot => {
            const read = (value: string) => slot.kind === 'data' ? this.datum(value, depth + 1) : slot.kind === 'entity' ? this.named.get(value) ?? this.datum(value, depth + 1) : this.valueOf(slot.kind, value);
            const own = this.holds(this.names.field(slot)).filter(([x]) => x === element).map(([, value]) => read(value));
            return own.length ? [`${slot.name} = ${slot.bounds.upper === 1 ? own[0] : `{${own.join(', ')}}`}`] : [];
        });
        return `${type} { ${parts.join(' ')} }`;
    }

    /** A value for each element of a kind, in the order that the model has them in. */
    private placed(kind: Kind): Map<string, string> {
        const known = new Map([...this.names.constants.get(kind) ?? []].flatMap(([text, constant]) => {
            const element = this.model.constants.get(constant);
            return element ? [[element, kind === 'number' ? calculate('+', text, '0')! : text] as const] : [];
        }));
        if (kind === 'number' && this.model.numbers.size) {
            for (const [element, value] of this.model.numbers) known.set(element, calculate('+', value, '0')!);
        }
        const elements = this.model.elements.get(this.names.sort(kind)) ?? [], order = this.names.orders.get(kind), before = new Map(elements.map(e => [e, 0]));
        if (kind === 'string') {
            const taken = new Set(known.values()), letters = Array.from({ length: elements.length + taken.size }, (_, i) => JSON.stringify(i < 26 ? String.fromCharCode(65 + i) : `A${i - 25}`)).filter(text => !taken.has(text));
            // The first letters go to what the state mentions first, and not to what it leaves out.
            const mentioned = new Set(this.links.flatMap(l => l.slot.kind === 'string' ? [l.right] : []));
            return new Map([...new Set([...mentioned, ...elements])].map(e => [e, known.get(e) ?? letters.shift()!]));
        }
        if (order) for (const [, later] of this.holds(order)) before.set(later, before.get(later)! + 1);
        // Without an order, whatever has no value yet comes after everything that has one.
        const last = (e: string) => known.has(e) ? 0 : 1, compare = kind === 'number' ? compareNumbers : compareTemporal;
        const sorted = [...elements].sort((a, b) => order ? before.get(a)! - before.get(b)! : last(a) - last(b) || (known.has(a) ? compare(known.get(a)!, known.get(b)!) : 0));
        const found = new Map(known);
        for (let i = 0; i < sorted.length;) {
            if (found.has(sorted[i])) { i++; continue; }
            let end = i;
            while (end < sorted.length && !known.has(sorted[end])) end++;
            const own = sorted.slice(i, end), between = this.between(kind, own.length, i ? found.get(sorted[i - 1]) : undefined, end < sorted.length ? known.get(sorted[end]) : undefined);
            if (!between) { this.obstacles.add('values'); return found; }
            own.forEach((e, j) => found.set(e, between[j]));
            i = end;
        }
        return found;
    }

    /** Some values of a kind in ascending order, after one and before another. */
    private between(kind: Kind, count: number, low?: string, high?: string): string[] | undefined {
        const steps = Array.from({ length: count }, (_, i) => i + 1);
        if (kind === 'number') {
            const whole = (value: string) => { const [top, bottom] = fractionOf(value); return (top - (top % bottom + bottom) % bottom) / bottom; };
            if (low === undefined && high === undefined) return steps.map(String);
            if (low === undefined) return steps.map(i => String(whole(high!) - BigInt(count + (fractionOf(high!)[1] === 1n ? 1 : 0) - i)));
            const next = steps.map(i => String(whole(low) + BigInt(i)));
            if (high === undefined || compareNumbers(next[count - 1], high) < 0) return next;
            // Halves, quarters and so on, all of which have a decimal spelling.
            const parts = String(2 ** Math.ceil(Math.log2(count + 1))), step = calculate('/', calculate('-', high, low)!, parts)!;
            return steps.map(i => calculate('+', low, calculate('*', step, String(i))!)!);
        }
        if (kind !== 'date' && kind !== 'time' && kind !== 'datetime') { this.obstacles.add('words'); return undefined; }
        // Days for a date, and seconds for the others.
        const zones = new Set([...this.names.constants.get(kind)?.keys() ?? []].map(text => text.endsWith('Z"'))), zone = zones.has(true) ? 'Z' : '', unit = kind === 'date' ? DAY : 1;
        if (zones.size > 1) return undefined;
        const at = (text: string) => { const content = contentOf(kind, text).replace(/Z$/, ''); return Math.floor(Date.parse(`${kind === 'time' ? '1970-01-01T' : ''}${content}${kind === 'date' ? 'T00:00:00' : ''}Z`) / 1000 / unit); };
        const usual = kind === 'time' ? 3600 : DAY / unit, start = kind === 'time' ? 8 * 3600 : (FIRST + (kind === 'datetime' ? 9 * 3600 : 0)) / unit;
        const from = low === undefined ? high === undefined ? start : kind === 'time' ? -1 : at(high) - usual * (count + 1) : at(low), to = high === undefined ? kind === 'time' ? DAY : Infinity : at(high);
        const step = Math.min(usual, Math.floor((to - from) / (count + 1)));
        if (step < 1) return undefined;
        return steps.map(i => {
            const moment = new Date((from + step * i) * unit * 1000).toISOString();
            return `${kind} "${kind === 'date' ? moment.slice(0, 10) : (kind === 'time' ? moment.slice(11, 19) : moment.slice(0, 19)) + zone}"`;
        });
    }

    // The state.

    private needed?: readonly { readonly element: string; readonly links: readonly Link[]; readonly lower: number }[];

    /** The links of which each thing needs a number, by the multiplicities. */
    private get needs() {
        const { defined, fields } = this.contents;
        return this.needed ??= fields.flatMap(field => defined.has(field) ? [] : [field, ...field.inverse ? [field.inverse] : []]).filter(slot => slot.bounds.lower > 0 && this.isSayable(slot)).flatMap(slot => {
            const own = new Map<string, Link[]>(), all = new Set([slot, ...slot.specifics]);
            for (const link of this.links) for (const [side, element] of [[link.slot, link.left], [link.slot.inverse, link.right]] as const) if (side && all.has(side)) own.set(element, [...own.get(element) ?? [], link]);
            return [...own].map(([element, links]) => ({ element, links, lower: slot.bounds.lower }));
        });
    }

    /** Whether a fact can state a link of this. One that no state can have ties nothing together in it. */
    private isSayable(slot: Slot): boolean {
        return !slot.relation || this.theory.schema.isReachable(slot);
    }

    /** The things in groups that have nothing to do with each other: no link leads from one to another. */
    get islands(): Thing[][] {
        const islands = new Map(this.things.map(thing => [thing.element, [thing]]));
        for (const { slot, left, right } of this.links) if (this.isSayable(slot)) {
            const [one, other] = [islands.get(left), islands.get(right)];
            if (!one || !other || one === other) continue;
            one.push(...other);
            for (const { element } of other) islands.set(element, one);
        }
        return [...new Set(islands.values())];
    }

    /** Some parts with others, and with whatever has too few links then. An edge goes with a vertex that it needs. */
    withNeedy(parts: ReadonlySet<Part>, others: readonly Part[]): Set<Part> {
        const gone = new Set([...parts, ...others]), things = new Map(this.things.map(thing => [thing.element, thing])), isThere = (element: string) => !things.has(element) || !gone.has(things.get(element)!);
        for (let size = 0; size < gone.size;) {
            size = gone.size;
            for (const { element, links, lower } of this.needs) if (things.has(element) && links.length >= lower && links.filter(link => !gone.has(link) && isThere(link.left) && isThere(link.right)).length < lower) gone.add(things.get(element)!);
        }
        return gone;
    }

    /** The state without some of its parts. Whatever is said of a thing goes with it. */
    write(header: string, last: string, without: ReadonlySet<Part> = new Set()): string {
        const things = this.things.filter(t => !without.has(t)), names = new Map(this.named), counts = new Map<string, number>(), values = new Set([...things.map(t => t.element), ...names.keys()].filter(e => this.isValue(e)));
        for (const element of values) if (!names.has(element)) names.set(element, this.datum(element, 0));
        const { schema } = this.theory, taken = new Set([...schema.locations.keys(), ...schema.slots.flatMap(s => s.name ?? [])]);
        for (const { element, label, introduced } of things) if (!names.has(element)) {
            const word = label.slice(label.lastIndexOf('.') + 1), base = (introduced ? word[0].toUpperCase() : word[0].toLowerCase()) + word.slice(1) + (/\d$/.test(word) ? '_' : '');
            let n = (counts.get(base) ?? 0) + 1;
            while (taken.has(base + n)) n++;
            counts.set(base, n);
            names.set(element, base + n);
        }
        const facts = new Map<string, Map<string, { values: string[]; isOne: boolean; isOpen?: boolean }>>(), claims: string[] = [];
        /** What the axioms say of an individual without a name. Nothing else can say anything of it. */
        const isGiven = (forward: Slot, owner: string, value: string) => this.theory.population.given.links.some(({ slot, subject, values }) => slot.forward === forward &&
            (slot === forward ? subject === owner && values.includes(value) : subject === value && values.includes(owner)));
        const say = (kind: Kind, element: string) => kind === 'entity' ? names.get(element) : this.valueOf(kind, element);
        for (const link of this.links) if (!without.has(link)) {
            const { slot, left, right } = link, [owner, value] = [say(this.contents.ownerKind(slot), left), say(slot.kind, right)];
            if (owner === undefined || value === undefined) continue;
            if (isNameless(owner) || isNameless(value)) {
                if (!(slot === slot.forward ? isGiven(slot, owner, value) : isGiven(slot.forward, value, owner))) {
                    this.obstacles.add('words');
                    this.unsaid.add(link);
                }
                // The other end can be a list that this one is missing from.
                for (const { end, of, rest } of [{ end: slot, of: left, rest: value }, ...slot.inverse ? [{ end: slot.inverse, of: right, rest: owner }] : []]) {
                    const name = names.get(of);
                    const word = schema.calledIn(end);
                    if (!word || !name || isNameless(name) || !isNameless(rest)) continue;
                    const own = facts.get(of) ?? new Map<string, { values: string[]; isOne: boolean; isOpen?: boolean }>();
                    facts.set(of, own.set(word, { ...own.get(word) ?? { values: [], isOne: end.bounds.upper === 1 }, isOpen: true }));
                }
                continue;
            }
            const sides = [{ slot, of: left, value }, ...slot.inverse ? [{ slot: slot.inverse, of: right, value: owner }] : []].filter(side => schema.calledIn(side.slot) && names.has(side.of) && !values.has(side.of));
            // A name that the author has chosen says more than that of a type.
            const chosen = sides.filter(s => s.slot.name), usable = chosen.length || slot.relation?.name ? chosen : sides, side = usable.find(s => s.slot.bounds.upper === 1) ?? usable[0];
            if (!side) {
                if (slot.relation?.name) claims.push(`${this.relationName(slot)}(${owner}, ${value})`);
                else this.obstacles.add('words');
                continue;
            }
            const own = facts.get(side.of) ?? new Map<string, { values: string[]; isOne: boolean; isOpen?: boolean }>(), word = schema.calledIn(side.slot)!;
            // A more specific fact can supply other values. An exact assignment of just these would exclude them.
            const fact = own.get(word) ?? { values: [], isOne: side.slot.bounds.upper === 1, isOpen: this.inheritedLinks.get(side.slot)?.has(side.of) };
            facts.set(side.of, own.set(word, fact));
            fact.values.push(side.value);
        }
        const written = (element: string, prefix = '') => [...facts.get(element) ?? []].flatMap(([name, { values, isOne, isOpen }]) => isOpen ? values.map(value => `${value} in ${prefix}${name}`) : `${prefix}${name} = ${isOne && values.length === 1 ? values[0] : `{${values.join(', ')}}`}`);
        const present = new Map(things.map(t => [t.element, t])), elementOf = new Map([...this.named].map(([element, name]) => [name, element]));
        /** Types of the ontology and of the state by their names, without those that others among them imply. */
        const together = (types: readonly string[], further: readonly string[]) => {
            const own = further.filter(e => present.has(e));
            return [...types.filter(t => !elementOf.has(t) || !this.isImplied(elementOf.get(t)!, own)), ...own.map(e => names.get(e)!)];
        };
        const lines = things.flatMap(({ element, types, further, introduced, isFormer }) => {
            const name = names.get(element)!, known = this.named.has(element) ? this.contents.typesOf(name) : undefined, all = together(types, further);
            if (values.has(element)) {
                // Its datatype is written with it wherever it is.
                const own = known ?? all.filter(t => schema.isDatatype(t));
                return all.filter(t => !schema.isDatatype(t) && !own.some(k => schema.lineageOf(k).has(t))).map(t => `${t}(${name})`);
            }
            if (known && isNameless(name)) {
                if (all.some(t => !known.some(k => schema.lineage.get(k)!.has(t)))) this.obstacles.add('words');
                return [];
            }
            if (known) return all.filter(t => !known.some(k => schema.lineage.get(k)!.has(t))).map(t => `${t}(${name})`);
            if (introduced) return [`${introduced.stereotype} ${name} (: ${all.join(', ')}) specializes ${together(introduced.above, introduced.further).join(', ')}`, ...written(element, `${name}.`)];
            const own = written(element);
            return [`${isFormer ? 'former ' : ''}individual ${name}: ${all.join(', ')}${own.length ? ` {\n${own.join('\n')}\n}` : ''}`];
        });
        for (const [element, name] of this.named) lines.push(...written(element, `${name}.`));
        return `${header} {\n${[...lines, ...claims, last].filter(Boolean).join('\n')}\n}\n`;
    }

    private relationName(slot: Slot): string {
        const { relation, owner } = slot, type = this.theory.schema.classes.get(owner);
        return type && relation!.$container === type ? `${owner}.${relation!.name}` : relation!.name!;
    }
}
