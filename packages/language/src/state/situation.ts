import { Contents } from './contents.js';
import type { Kind } from './expressions.js';
import { calculate, compareNumbers, fractionOf } from './numbers.js';
import type { Slot } from './schema.js';
import { contentOf } from './symbols.js';
import { compareTemporal } from './temporal.js';
import type { Theory } from './theory.js';
import type { Names } from './tptp.js';

/** A finite model as a prover prints it: what each sort has, what each predicate holds of, and what each constant is. */
interface Model {
    readonly elements: ReadonlyMap<string, readonly string[]>;
    readonly rows: ReadonlyMap<string, readonly (readonly string[])[]>;
    readonly constants: ReadonlyMap<string, string>;
}

function read(output: string): Model {
    const text = /SZS output start FiniteModel[^\n]*\n([^]*?)% SZS output end/.exec(output)?.[1] ?? '', elements = new Map<string, string[]>(), rows = new Map<string, string[][]>();
    for (const [, name, sort] of text.matchAll(/^tff\(declare_\w+,type,(fmb_\w+):(\w+)\)\./gm)) elements.set(sort, [...elements.get(sort) ?? [], name]);
    // A predicate that does not hold has a tilde before it, and a function has a value behind it.
    for (const [, name, args] of text.matchAll(/^\s+(?:& )?([a-z]\w*)\(([^()]*)\)$/gm)) rows.set(name, [...rows.get(name) ?? [], args.split(',')]);
    return { elements, rows, constants: new Map([...text.matchAll(/^tff\(\w+,axiom,(\w+) = (fmb_\w+)\)\./gm)].map(([, name, element]) => [name, element])) };
}

/** Why a model gives no state. */
export type Obstacle =
    /** Its order has more days, or more times, than there are between two that the axioms name. */
    | 'values'
    /** It has something that a state of this ontology has no way to say. */
    | 'words';

interface Link { readonly slot: Slot; readonly left: string; readonly right: string }
interface Thing { readonly element: string; readonly types: readonly string[]; readonly label: string }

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
    private readonly model: Model;
    private readonly contents: Contents;
    /** The individuals and types that have a name already, by their elements. */
    private readonly named = new Map<string, string>();
    private readonly values = new Map<Kind, Map<string, string>>();

    constructor(private readonly theory: Theory, private readonly names: Names, output: string) {
        this.model = read(output);
        this.contents = new Contents(theory);
        for (const [name, constant] of names.entities) {
            const element = this.model.constants.get(constant);
            if (element) this.named.set(element, name);
        }
        this.things = this.findThings();
        this.links = this.findLinks();
        for (const { slot, left, right } of this.links) for (const [kind, element] of [[this.contents.ownerKind(slot), left], [slot.kind, right]] as const) if (kind !== 'entity') this.valueOf(kind, element);
    }

    /** The types that the situation has instances of. */
    get shown(): Set<string> {
        return new Set(this.things.flatMap(({ types, label }) => [...types, label]).flatMap(type => [...this.theory.schema.lineage.get(type)!]));
    }

    private holds(name: string): readonly (readonly string[])[] {
        return this.model.rows.get(name) ?? [];
    }

    private typesOf(element: string): string[] {
        return [...this.theory.schema.classes.keys()].filter(type => this.holds(this.names.type(type)).some(([x]) => x === element));
    }

    /** Those among some types that no other of them specializes. */
    private lowest(types: readonly string[]): string[] {
        return types.filter(t => !types.some(other => other !== t && this.theory.schema.lineage.get(other)!.has(t)));
    }

    private findThings(): Thing[] {
        const { schema } = this.theory, { defined } = this.contents, found: Thing[] = [];
        for (const element of this.model.elements.get(this.names.sort('entity')) ?? []) {
            const types = this.typesOf(element), given = this.lowest(types.filter(t => !defined.has(t)));
            if (!types.length) continue;
            const isNamed = this.named.has(element);
            // A state can introduce a type, which this does not try to.
            if (!isNamed && (!given.length || types.some(t => schema.bases.has(t)))) { this.obstacles.add('words'); continue; }
            found.push({ element, types: given, label: this.lowest(types)[0] });
        }
        const order = [...schema.classes.keys()];
        return found.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
    }

    private findLinks(): Link[] {
        const { defined, fields } = this.contents, things = new Set([...this.things.map(t => t.element), ...this.named.keys()]), found: Link[] = [];
        for (const slot of fields) if (!defined.has(slot)) {
            // What a more specific relation says need not be said again.
            const said = new Set([...slot.specifics, ...slot.inverse?.specifics ?? []].filter(s => !defined.has(s.forward)).flatMap(specific => {
                const isTurned = slot.specifics.has(specific) !== (specific === specific.forward);
                return this.holds(this.names.field(specific)).map(([a, b]) => isTurned ? `${b} ${a}` : `${a} ${b}`);
            }));
            const isThere = (kind: Kind, element: string) => kind !== 'entity' || things.has(element);
            for (const [left, right] of this.holds(this.names.field(slot))) {
                if (this.contents.ownerKind(slot) === 'data' && !slot.relation) continue;
                if (!said.has(`${left} ${right}`) && isThere(this.contents.ownerKind(slot), left) && isThere(slot.kind, right)) found.push({ slot, left, right });
            }
        }
        return found;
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
            const own = this.holds(this.names.field(slot)).filter(([x]) => x === element).map(([, value]) => slot.kind === 'data' ? this.datum(value, depth + 1) : this.valueOf(slot.kind, value));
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

    /** The state without some of its parts. Whatever is said of a thing goes with it. */
    write(header: string, last: string, without: ReadonlySet<Part> = new Set()): string {
        const things = this.things.filter(t => !without.has(t)), names = new Map(this.named), counts = new Map<string, number>();
        const { schema } = this.theory, taken = new Set([...schema.locations.keys(), ...schema.slots.flatMap(s => s.name ?? [])]);
        for (const { element, label } of things) if (!names.has(element)) {
            const word = label.slice(label.lastIndexOf('.') + 1), base = word[0].toLowerCase() + word.slice(1) + (/\d$/.test(word) ? '_' : '');
            let n = (counts.get(base) ?? 0) + 1;
            while (taken.has(base + n)) n++;
            counts.set(base, n);
            names.set(element, base + n);
        }
        const facts = new Map<string, Map<string, { values: string[]; isOne: boolean }>>(), claims: string[] = [];
        const say = (kind: Kind, element: string) => kind === 'entity' ? names.get(element) : this.valueOf(kind, element);
        for (const link of this.links) if (!without.has(link)) {
            const { slot, left, right } = link, [owner, value] = [say(this.contents.ownerKind(slot), left), say(slot.kind, right)];
            if (owner === undefined || value === undefined) continue;
            const sides = [{ slot, of: left, value }, ...slot.inverse ? [{ slot: slot.inverse, of: right, value: owner }] : []].filter(side => side.slot.name && names.has(side.of));
            const side = sides.find(s => s.slot.bounds.upper === 1) ?? sides[0];
            if (!side) {
                if (slot.relation?.name) claims.push(`${this.relationName(slot)}(${owner}, ${value})`);
                else this.obstacles.add('words');
                continue;
            }
            const own = facts.get(side.of) ?? new Map<string, { values: string[]; isOne: boolean }>(), fact = own.get(side.slot.name!) ?? { values: [], isOne: side.slot.bounds.upper === 1 };
            facts.set(side.of, own.set(side.slot.name!, fact));
            fact.values.push(side.value);
        }
        const written = (element: string, prefix = '') => [...facts.get(element) ?? []].map(([name, { values, isOne }]) => `${prefix}${name} = ${isOne && values.length === 1 ? values[0] : `{${values.join(', ')}}`}`);
        const lines = things.flatMap(({ element, types }) => {
            const name = names.get(element)!, known = this.named.has(element) ? this.contents.typesOf(name) : undefined;
            if (known) return types.filter(t => !known.some(k => schema.lineage.get(k)!.has(t))).map(t => `${t}(${name})`);
            const own = written(element);
            return [`individual ${name} instanceOf ${types.join(', ')}${own.length ? ` {\n${own.join('\n')}\n}` : ''}`];
        });
        for (const [element, name] of this.named) lines.push(...written(element, `${name}.`));
        return `${header} {\n${[...lines, ...claims, last].filter(Boolean).join('\n')}\n}\n`;
    }

    private relationName(slot: Slot): string {
        const { relation, owner } = slot, type = this.theory.schema.classes.get(owner);
        return type && relation!.$container === type ? `${owner}.${relation!.name}` : relation!.name!;
    }
}
