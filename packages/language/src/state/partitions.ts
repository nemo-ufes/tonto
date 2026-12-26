import { getDirectGeneralizations } from '../utils/generalizations.js';
import type { Analysis, Read } from './analysis.js';
import { collection, evaluate, formula, kindOf, strict, values, type Kind, type Receiver, type Scope, type Values } from './expressions.js';
import type { Notify } from './notices.js';
import { calculate, compareNumbers } from './numbers.js';
import type { Schema, Slot } from './schema.js';
import { StateError, type Definition, type Expression, type Remedy, type StateDiagnostic } from './syntax.js';
import { compareTemporal, isTemporal, shiftTemporal, type Temporal } from './temporal.js';

/** Whether a set holds is left to the populations. */
class Undecided extends Error {}

type Witness = ReadonlyMap<Slot, readonly string[]>;

const undecided = (): never => { throw new Undecided(); };
const limit = 4096;

function* atoms(expr: Expression): Generator<string> {
    if (expr.op === 'atom') yield expr.name!;
    for (const part of [...expr.args, ...expr.domains?.flatMap(d => d.values ?? []) ?? []]) yield* atoms(part);
}

/**
 * Looks for the attributes of an instance that several specifics of a disjoint
 * set would classify, or none of a complete one (relational-extension.md, 8.8).
 * The values tried are those on, beside and between the constants of the
 * conditions. Finding none proves nothing, and then nothing is reported.
 */
export class Partitions {
    readonly errors: StateDiagnostic[] = [];

    constructor(private readonly schema: Schema, private readonly analysis: Analysis, private readonly notify: Notify) {
        for (const { at, name, general, specifics, disjoint, complete, declaration } of schema.groups) {
            // Where another set lists every instance of the general, no
            // further one could have the values tried here.
            if (this.isListed(general)) continue;
            const defined = specifics.filter(t => this.isSelected(t, general));
            const error = (code: string, message: string) => this.errors.push({ source: at.source, line: at.line, column: at.column, code, message,
                remedy: without(code === 'defined-specifics-overlap' ? 'disjoint' : 'complete') });
            const without = (word: 'disjoint' | 'complete'): Remedy | undefined => declaration &&
                schema.inOntology(`Remove "${word}" from ${name}`, [schema.edits.withoutWord(declaration, word)]);
            const definitions = (types: string[]) => types.map(t => schema.definitions.get(t)!);
            const overlap = disjoint && defined.flatMap((a, i) => defined.slice(i + 1).map(b => [a, b])).map(pair => ({
                pair, witness: this.find(general, definitions(pair), results => results.every(Boolean))
            })).find(o => o.witness);
            if (overlap) error('defined-specifics-overlap',
                `${name} is disjoint, but an instance of ${general} ${this.describe(overlap.witness!)} would belong to both ${overlap.pair.join(' and ')}.`);
            if (!complete || defined.length < specifics.length) continue;
            const gap = this.find(general, definitions(specifics), results => !results.some(Boolean));
            if (!gap) continue;
            const optional = [...gap].flatMap(([slot, items]) => items.length ? [] : [slot]), absent = optional.map(slot => slot.name!);
            const message = `${name} is complete, but an instance of ${general} ${this.describe(gap)} would belong to none of ${specifics.join(', ')}.`;
            if (absent.length) notify('warning', at, 'defined-specifics-incomplete',
                `${message} If every instance has a value for ${absent.join(' and ')}, make it mandatory.`,
                schema.inOntology(`Make ${absent.join(' and ')} mandatory`, optional.map(slot => schema.edits.multiplicity(slot, { ...slot.bounds, lower: 1 }))));
            else error('defined-specifics-incomplete', message);
        }
    }

    private isListed(type: string): boolean {
        const { groups, lineage } = this.schema;
        return groups.some(g => g.closed && lineage.get(type)!.has(g.categorizer!)) ||
            groups.some(g => g.complete && g.general === type && g.specifics.every(s => this.isListed(s)));
    }

    /** Whether the condition alone decides which instances of the general belong to a specific. */
    private isSelected(type: string, general: string): boolean {
        const def = this.schema.definitions.get(type), domain = this.schema.lineage.get(general)!;
        return !!def && def.body.op !== 'historical' &&
            getDirectGeneralizations(this.schema.classes.get(type)!).every(p => domain.has(this.schema.vocabulary.key(p)));
    }

    private describe(witness: Witness): string {
        const present = [...witness].filter(([, items]) => items.length).map(([{ name }, items]) =>
            `${name} = ${items.length > 1 ? `{${items.join(', ')}}` : items[0]}`);
        const absent = [...witness].filter(([, items]) => !items.length).map(([{ name }]) => name);
        return [...present.length ? ['with ' + present.join(' and ')] : [], ...absent.length ? ['without ' + absent.join(' or ')] : []].join(' and ');
    }

    /** Prefer a witness that has a value for everything. */
    private find(general: string, tested: Definition[], accept: (results: boolean[]) => boolean): Witness | undefined {
        try {
            let partial: Witness | undefined;
            for (const witness of this.witnesses(general, tested)) {
                if (!accept(tested.map(def => this.holds(general, def, witness)))) continue;
                if ([...witness.values()].every(items => items.length)) return witness;
                partial ??= witness;
            }
            return partial;
        } catch (error) {
            // Whatever is wrong with a condition is reported when it is evaluated.
            if (error instanceof Undecided || error instanceof StateError) return undefined;
            throw error;
        }
    }

    /** The attributes of the entity itself that a definition reads, if it reads nothing else. */
    private own(def: Definition, domain: Set<string>, reads: Read[] | undefined = this.analysis.condition(def)?.reads): Slot[] {
        return (reads ?? undecided()).flatMap(({ slot, relational }) => {
            if (relational || !slot || slot.relation || !domain.has(slot.root.owner)) return undecided();
            return slot.equation ? this.own(slot.equation, domain, this.analysis.equation(slot)?.reads) : [this.schema.asDeclared(slot, domain)];
        });
    }

    private *witnesses(general: string, tested: Definition[]): Generator<Witness> {
        const { schema, analysis } = this, domain = schema.lineage.get(general)!;
        const slots = new Set(tested.flatMap(def => this.own(def, domain)));
        // An instance also has to satisfy what else is said about it.
        const required = [...domain].flatMap(t => schema.definitions.get(t) ?? []);
        for (const def of required) for (const slot of this.own(def, domain)) slots.add(slot);
        const others = new Set(schema.invariants);
        // An equation can yield no value or several, where its attribute
        // takes neither. That rules out values of what it reads.
        const here = (slot: Slot) => schema.asDeclared(slot, domain), isRead = (slot: Slot) => [...this.sources(slot)].some(s => slots.has(here(s)));
        const doubtful = new Set(schema.slots.filter(s => s.equation && !this.isBounded(here(s)))), bounded: Slot[] = [];
        for (let grown = true; grown;) {
            grown = false;
            for (const slot of doubtful) {
                if (!isRead(slot)) continue;
                if (!domain.has(slot.owner)) undecided();
                for (const source of this.own(slot.equation!, domain, analysis.equation(slot)?.reads)) slots.add(source);
                bounded.push(here(slot));
                doubtful.delete(slot);
                grown = true;
            }
            for (const def of others) {
                const reads = analysis.condition(def)?.reads ?? undecided();
                if (!reads.some(r => r.slot && isRead(r.slot))) continue;
                if (!def.owner || !domain.has(def.owner)) undecided();
                for (const slot of this.own(def, domain)) slots.add(slot);
                required.push(def);
                others.delete(def);
                grown = true;
            }
        }
        const equations = [...schema.slots].flatMap(s => s.equation && domain.has(s.owner) ? [s.equation] : []);
        const constants = new Set([...tested, ...required, ...equations].flatMap(def => [...atoms(def.body), ...this.constants(def)]));
        let combinations: Map<Slot, readonly string[]>[] = [new Map()];
        for (const slot of slots) {
            const choices = this.choices(slot, constants);
            if (combinations.length * choices.length > limit) return;
            combinations = combinations.flatMap(c => choices.map(items => new Map([...c, [slot, items]])));
        }
        for (const witness of combinations) {
            if (required.every(def => this.holds(general, def, witness)) && bounded.every(slot => this.fits(general, slot, witness))) yield witness;
        }
    }

    /** Whether an equation alone keeps to the multiplicity of its attribute. */
    private isBounded(slot: Slot): boolean {
        const derived = this.analysis.equation(slot);
        return !!derived?.known && derived.lower >= slot.bounds.lower && derived.upper <= slot.bounds.upper;
    }

    private fits(general: string, slot: Slot, witness: Witness): boolean {
        const { size } = this.value(general, slot, witness).items;
        return size >= slot.bounds.lower && size <= slot.bounds.upper;
    }

    /** The attributes behind a computed one. */
    private sources(slot: Slot, seen = new Set<Slot>()): Set<Slot> {
        if (seen.has(slot)) return seen;
        seen.add(slot);
        for (const read of slot.equation && this.analysis.equation(slot)?.reads || []) if (read.slot) this.sources(read.slot, seen);
        return seen;
    }

    private constants(def: Definition): Iterable<string> {
        return atoms(this.analysis.expanded(def).body);
    }

    private choices({ kind, bounds, target }: Slot, constants: Set<string>): (readonly string[])[] {
        if (bounds.lower > 1) return undecided();
        const items = kind === 'entity' ? this.schema.literalsOf(target) ?? undecided() : this.samples(kind, [...constants].filter(c => kindOf(c) === kind));
        const several = bounds.upper > 1 && items.length <= 8 ? items.flatMap((a, i) => items.slice(i + 1).map(b => [a, b])) : [];
        return [...items.map(item => [item]), ...several, ...bounds.lower ? [] : [[]]];
    }

    private samples(kind: Kind, constants: string[]): string[] {
        if (kind === 'boolean') return ['true', 'false'];
        if (kind.startsWith('enum ')) {
            const type = kind.slice(5);
            return this.schema.enumerations.get(type)!.map(literal => `${type}.${literal}`);
        }
        if (kind === 'string') return [...constants, ...['"a"', '"b"'].filter(s => !constants.includes(s))];
        if (kind === 'number') {
            const sorted = (constants.length ? constants : ['0']).sort(compareNumbers);
            const between = sorted.slice(1).map((c, i) => calculate('/', calculate('+', sorted[i], c)!, '2')!);
            const items = [...new Set([...sorted.flatMap(c => [calculate('-', c, '1')!, c, calculate('+', c, '1')!]), ...between, '0'])];
            // An age of 16 explains more than one of -1.
            return items.sort((a, b) => Number(a.startsWith('-')) - Number(b.startsWith('-')));
        }
        if (!isTemporal(kind)) return undecided();
        const start: Record<Temporal, string> = { date: 'date "2000-01-01"', time: 'time "12:00:00"', datetime: 'datetime "2000-01-01T12:00:00Z"' };
        const sorted = (constants.length ? constants : [start[kind]]).sort(compareTemporal);
        return [...new Set(sorted.flatMap(c => [shiftTemporal(c, -1), c, shiftTemporal(c, 1)]).filter(c => c !== undefined))];
    }

    private holds(general: string, def: Definition, witness: Witness): boolean {
        const { body, scope } = this.reading(general, def, witness);
        return formula(body, evaluate(body, scope, new Set(), strict), scope);
    }

    private reading(general: string, def: Definition, witness: Witness): { body: Expression; scope: Scope } {
        const { body, names: [self] } = this.analysis.expanded(def);
        const entity = { ...values('entity', [' witness'], [this.schema.receiver(this.schema.lineage.get(general)!)], true), path: 'self' };
        return { body, scope: this.scope(general, witness, new Map([[self.name!, entity]])) };
    }

    private value(general: string, slot: Slot, witness: Witness): Values {
        const { equation, kind, bounds, owner, name, label, target } = slot;
        if (equation) {
            const { body, scope } = this.reading(general, equation, witness);
            const result = evaluate(body, scope, new Set(), strict, this.schema.expects(target));
            return typeof result === 'boolean' ? values('boolean', [String(result)], [], true) : collection(equation.at, result);
        }
        return { ...values(kind, witness.get(slot) ?? undecided(), this.alternatives(target), bounds.upper === 1),
            lack: bounds.lower ? undefined : { reason: `${owner}.${name} is ${label}` } };
    }

    /** A literal is an instance of the class above its enumeration. */
    private alternatives(type: string): Receiver[] {
        return this.schema.grouped.has(type) ? [this.schema.receiverOf(type)] : [];
    }

    /** Only what `own` accepts can be read here. */
    private scope(general: string, witness: Witness, bindings: ReadonlyMap<string, Values>): Scope {
        const { schema } = this;
        const constant = (kind: Kind, value: string) => ({ ...values(kind, [value], [], true), constant: true });
        const literalOf = (type: string, value: string) => ({ ...constant(schema.kindOfType(type), value), alternatives: this.alternatives(type) });
        return {
            path: name => bindings.get(name)?.path ?? name,
            isBound: name => bindings.has(name),
            identity: name => name,
            local: () => undefined,
            implied: () => [],
            lineage: () => [],
            guaranteed: () => [],
            hides: () => undefined,
            outranks: () => {},
            declared: undecided,
            atom: (_, name, expected) => {
                const bound = bindings.get(name), literal = schema.literal(expected, name);
                return bound ?? (literal ? literalOf(literal.slice(0, literal.lastIndexOf('.')), literal) : kindOf(name) === 'entity' ? undecided() : constant(kindOf(name), name));
            },
            literal: (at, type, name) => {
                const value = schema.qualified(at, type, name);
                return value === undefined ? undefined : literalOf(type, value);
            },
            navigate: (at, subject, name) => {
                if (subject.path !== 'self') undecided();
                return this.value(general, schema.member(at, subject.alternatives[0].types, name), witness);
            },
            extension: (_, type) => {
                const literals = schema.literalsOf(type) ?? undecided();
                return { ...values(schema.kindOfType(type), literals, this.alternatives(type)), constant: true };
            },
            bind: (_, name, value) => 'items' in value ? this.scope(general, witness, new Map([...bindings, [name, value]])) : undecided(),
            kindOfType: name => schema.kindOfType(name),
            expects: of => schema.expects(of),
            sides: name => schema.sides(name).map(t => schema.expects(t)),
            datatype: undecided,
            predicate: undecided,
            checkLevel: undecided,
            incompatibility: (left, right, named) => schema.incompatibility(left, right, named),
            receiver: undecided,
            typical: undecided,
            define: undecided
        };
    }
}
