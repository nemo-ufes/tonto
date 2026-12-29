import { Contents, labelOf } from './contents.js';
import { Existence } from './existence.js';
import type { Kind } from './expressions.js';
import { all as every, alternatives, and, conjuncts, free, freeIn, isVariable, keyOf, mentions, not, or, read, some, substitute, walk, type Comparison, type Formula, type Term, type Variable } from './logic.js';
import { compareNumbers } from './numbers.js';
import { kindOfTerm, type Quantities, type Results } from './quantities.js';
import type { Schema, Slot } from './schema.js';
import { contentOf, lacks, plain, Symbols, Untranslatable, type Omission, type Translation } from './symbols.js';
import { compareTemporal, isTemporal } from './temporal.js';
import { kindsOf, nameOf, sortedThings, type Axiom, type Rule, type Theory } from './theory.js';
import type { Names } from './tptp.js';

export interface AlloyExploration extends Translation {
    readonly maximum: number;
    readonly names: Names;
    readonly scale: bigint;
    readonly projection: readonly string[];
    readonly orderedAttributes: boolean;
    readonly boundedValues: boolean;
}

interface Explore {
    readonly maximum?: number;
    readonly vary: readonly string[];
}

const reserved = ['abstract', 'after', 'all', 'always', 'and', 'as', 'assert', 'before', 'but', 'check', 'disj', 'else', 'enum', 'eventually', 'exactly', 'expect', 'extends', 'fact', 'for', 'fun',
    'historically', 'iden', 'iff', 'implies', 'in', 'int', 'Int', 'invariant', 'let', 'lone', 'module', 'no', 'none', 'not', 'once', 'one', 'open', 'or', 'pred', 'private', 'releases', 'run', 'seq',
    'set', 'sig', 'since', 'some', 'steps', 'String', 'sum', 'this', 'triggered', 'univ', 'until', 'var',
    // What the module of integers defines, which every file has.
    'plus', 'minus', 'mul', 'div', 'rem', 'add', 'sub', 'negate', 'eq', 'gt', 'lt', 'gte', 'lte', 'zero', 'pos', 'neg', 'nonpos', 'nonneg', 'signum', 'max', 'min', 'next', 'nexts', 'prev', 'prevs',
    'larger', 'smaller', 'int2elem', 'elem2int', 'valid', 'number'];

/** A whole number over another one: `factor * text / (scale * under)`. Alloy has no fractions, so a comparison multiplies them out. */
interface Quantity { factor: bigint; text?: string; scale: bigint; under: string[] }

/** A set with everything that satisfies a condition, the better for a path the lower its rank. */
interface Source { f: Formula; set: string; rank: number; type?: string }

interface Range { set: string; rest: Formula[]; guards: Formula[]; isAnything?: boolean }

/** How often a calculation reads a variable, or more than once if it does so in some other way. */
const timesRead = (term: Term, v: Variable): number => term.op === 'arithmetic' ? timesRead(term.args[0], v) + timesRead(term.args[1], v) : isVariable(term, v) ? 1 : freeIn(term).has(v) ? 2 : 0;

/** A comparison as it reads from its other side. */
const turned = (operator: Comparison): Comparison => operator.replace(/[<>]/, c => c === '<' ? '>' : '<') as Comparison;
const operations: Record<string, string> = { '+': 'added', '-': 'subtracted', '*': 'multiplied', '/': 'divided' };
const sorts: Partial<Record<Kind, string>> = { entity: 'Thing', number: 'Number', string: 'Text', boolean: 'Truth', date: 'Date', time: 'Time', datetime: 'Moment', data: 'Data' };

const isSame = (a: Term, b: Term): boolean => a.op === 'variable' && isVariable(b, a.variable);
const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a < 0n ? -a : a;

/** A set as an operand of `.`, `#`, `&` or `->`. */
const tight = (set: string): string => lacks(set, /[\s&+#-]/) ? set : `(${set})`;
/** A set after a dot, which joins what is before it first. */
const after = (set: string): string => /^\w+$/.test(set) ? set : `(${set})`;
/** A formula as an operand of a connective. */
const joined = (formula: string): string => lacks(formula, / (and|or|implies|iff|else) | \| /) ? formula : `(${formula})`;
const [truth, falsehood] = ['no none', 'some none'];

/** A conjunction, without what says nothing and with two bounds as one where Alloy has a word for both. */
function all(parts: readonly string[]): string {
    const kept = [...new Set(parts)].filter(p => p !== truth);
    if (kept.includes(falsehood)) return falsehood;
    const merged = kept.flatMap(p => {
        if (p.startsWith('some ') && kept.includes(`lone ${p.slice(5)}`)) return [`one ${p.slice(5)}`];
        if (p.startsWith('lone ') && kept.includes(`some ${p.slice(5)}`)) return [];
        if (/^#.* >= \d+$/.test(p) && kept.includes(p.replace(/>= (?=\d+$)/, '<= '))) return [p.replace(/>= (?=\d+$)/, '= ')];
        return /^#.* <= \d+$/.test(p) && kept.includes(p.replace(/<= (?=\d+$)/, '>= ')) ? [] : [p];
    });
    return merged.length === 1 ? merged[0] : merged.length ? merged.map(joined).join(' and ') : truth;
}

const union = (sets: readonly string[]): string => sets.length ? sets.join(' + ') : 'none';

/**
 * An Alloy model of what an ontology admits, or of one state. What there is
 * are atoms. An ultimate sortal has a signature of its own, and any other
 * type is a subset. Definitions are facts, and each condition is a predicate,
 * so that a command can ask for a situation in which all of them hold or
 * whether one of them holds in a state.
 *
 * A state is fixed by what it gives. Its numbers are names too, and the
 * results of its calculations are listed, so nothing is approximated. Other
 * models calculate with the integers of Alloy, of which there are few.
 */
class Alloy {
    private readonly symbols = new Symbols(reserved, undefined, word => word);
    private readonly contents: Contents;
    private readonly schema: Schema;
    private readonly defined: ReadonlySet<string | Slot>;
    /** The definitions that have no counterpart here, with the reason for each axiom that reads them. */
    private readonly missing = new Map<string | Slot, string>();
    private readonly quantities: Quantities;
    private readonly results?: Results;
    /** What an integer of Alloy is multiplied by, so that every decimal of the axioms is whole. */
    private readonly scale: bigint;
    private readonly hasTypes: boolean;
    private readonly individuals: readonly string[];
    private readonly fields: readonly Slot[];
    private readonly foreign: ReadonlySet<string>;
    /** Whether anything can be reached that no longer exists. */
    private readonly hasFormer: boolean;
    private readonly sortsInUse = new Set<Kind>();
    private readonly constants = new Map<Kind, Map<string, string>>();
    private readonly ordered = new Set<Kind>();
    private readonly operators = new Set<string>();
    private countsNumbers = false;
    private widest = 7n;
    /** How the variables of the current axiom are written. */
    private written = new Map<Variable, string | Quantity>();
    private taken = new Symbols();
    private readonly types = new Map<Variable, string>();
    /** The variables that others have been written before, which are not moved back. */
    private readonly moved = new Set<Variable>();

    constructor(private readonly theory: Theory) {
        const contents = this.contents = new Contents(theory), { schema } = contents;
        this.schema = schema;
        this.defined = contents.defined;
        this.quantities = contents.quantities;
        this.fields = contents.fields;
        this.hasTypes = contents.hasTypes;
        if (this.hasTypes) {
            this.symbols.of('classification field', 'types');
            this.symbols.of('specialization field', 'specializes');
        }
        this.individuals = contents.individuals;
        this.foreign = new Set(this.naturesOfOthers());
        this.hasFormer = (Existence.of(schema).ends.size > 0 || Existence.of(schema).formerEnds.length > 0) && (!theory.isState || theory.population.former.size > 0);
        if (theory.isState) this.results = this.quantities.results(this.things.length + schema.slots.length, this.things.length * 2 + this.defined.size);
        this.scale = theory.isState ? 1n : this.quantities.constants().reduce((scale, text) => {
            const { scale: own } = this.fraction(text);
            return scale * own / gcd(scale, own);
        }, 1n);
    }

    private get things(): string[] {
        return this.contents.things;
    }

    // Names.

    private type(name: string): string {
        return this.symbols.of(`type ${name}`, name);
    }

    private atom(name: string): string {
        return this.symbols.of(`entity ${name}`, this.schema.classes.has(name) ? `${name}_type` : this.schema.isValue(name) ? this.contents.valueLabel(name) : name);
    }

    private field(slot: Slot): string {
        const { forward } = slot, { owner, name, relation, target } = forward;
        return this.symbols.of(`slot ${this.schema.slots.indexOf(forward)}`, name ?? relation?.name ?? `${plain(owner)}_${target}`);
    }

    private sort(kind: Kind): string {
        if (kind.startsWith('enum ')) return this.type(kind.slice(5));
        this.sortsInUse.add(kind);
        return this.symbols.of(`sort ${kind}`, sorts[kind]!);
    }

    /** The field that leads from a value to the next one, in the order that the comparisons go by. */
    private following(kind: Kind): string {
        this.ordered.add(kind);
        return this.symbols.of(`order ${kind}`, `next_${this.sort(kind).toLowerCase()}`);
    }

    private constant(kind: Kind, text: string): string {
        if (kind.startsWith('enum ') || kind === 'boolean') {
            const atom = kind === 'boolean' ? this.symbols.of(`truth ${text}`, text === 'true' ? 'True' : 'False') : this.symbols.of(`literal ${text}`, text);
            const known = this.constants.get(kind) ?? new Map<string, string>();
            this.constants.set(kind, known.set(text, atom));
            if (kind === 'boolean') this.sort(kind);
            return atom;
        }
        this.sort(kind);
        const known = this.constants.get(kind) ?? new Map<string, string>(), content = contentOf(kind, text);
        this.constants.set(kind, known);
        const label = kind === 'data' ? content.slice(0, content.indexOf(' ')) : `${this.sort(kind)}_${kind === 'number' ? content.replace('-', 'minus_') : content.trim().slice(0, 30) || 'empty'}`;
        if (!known.has(text)) known.set(text, this.symbols.of(`value ${kind} ${text}`, kind === 'data' ? `${label}_${known.size + 1}` : label));
        return known.get(text)!;
    }

    private nameOf(v: Variable): string {
        const known = this.written.get(v);
        if (known !== undefined) return typeof known === 'string' ? known : this.textOf(known);
        // A field that has the name of a variable could not be read where the variable is.
        const wanted = this.symbols.has(plain(v.name)) ? plain(v.name)[0].toLowerCase() : v.name, name = this.taken.of(String(v.id), this.symbols.has(wanted) ? `${wanted}_1` : wanted);
        this.written.set(v, name);
        return name;
    }

    /** The least general type that is no matter of definition, whose signature can have the field. */
    private home(type: string): string | undefined {
        if (!this.schema.classes.has(type)) return type;
        const ordinary = [...this.schema.lineageOf(type)].filter(t => !this.defined.has(t));
        return ordinary.sort((a, b) => this.schema.lineageOf(b).size - this.schema.lineageOf(a).size)[0];
    }

    private homeOf(type: string): string {
        return this.signature(this.home(type));
    }

    private signature(home: string | undefined): string {
        return home === undefined ? this.sort('entity') : this.type(home);
    }

    /** Whether something of no type, which no longer exists, can have this field. */
    private isOfFormer(slot: Slot): boolean {
        return this.hasFormer && Existence.of(this.schema).mayBeOfFormer(slot);
    }

    /** Whether a field can lead to something that no longer exists. */
    private leadsToFormer(slot: Slot): boolean {
        return this.hasFormer && Existence.of(this.schema).mayLeadToFormer(slot);
    }

    /** The type whose signature has a field, or none if anything can have it. */
    private ownerOf(slot: Slot): string | undefined {
        return this.isOfFormer(slot) ? undefined : this.home(slot.owner);
    }

    /** What has ceased to exist, which is in no other signature of an ontology. */
    private sortOfFormer(): string {
        return this.symbols.of('sort of former', 'Former');
    }

    private available(head: string | Slot): void {
        const reason = this.missing.get(head);
        if (reason && this.theory.isState) throw new Untranslatable(reason);
    }

    // Whole numbers.

    private isWhole(part: Variable | { slot: Slot }): boolean {
        return !this.theory.isState && ('slot' in part ? part.slot.kind : part.kind) === 'number' && this.quantities.isCalculated(part);
    }

    private isWholeTerm(term: Term): boolean {
        return !this.theory.isState && (term.op === 'variable' ? this.isWhole(term.variable) : term.op === 'arithmetic' || term.op === 'count' || term.op === 'sum');
    }

    private fraction(text: string): Quantity {
        const [n, d = '1'] = text.split('/'), [whole, digits = ''] = n.split('.');
        const top = BigInt(whole + digits) * (whole.startsWith('-') && !BigInt(whole) && digits ? -1n : 1n), bottom = BigInt(d) * 10n ** BigInt(digits.length), common = gcd(top, bottom) || 1n;
        return { factor: top / common, scale: bottom / common, under: [] };
    }

    private literal(n: bigint): string {
        const size = n < 0n ? -n : n;
        if (size > 500n) throw new Untranslatable(`it calculates with ${n}, and Alloy has to list every whole number up to there`);
        if (size > this.widest) this.widest = size;
        return String(n);
    }

    private times(factor: bigint, texts: readonly string[]): string {
        if (!texts.length || !factor) return this.literal(factor);
        const product = texts.slice(1).reduce((a, b) => `mul[${a}, ${b}]`, texts[0]);
        return factor === 1n ? product : `mul[${product}, ${this.literal(factor)}]`;
    }

    private textOf({ factor, text, scale, under }: Quantity): string {
        if (scale !== this.scale || under.length || factor !== 1n || !text) throw new Error('This number is no value of an attribute.');
        return text;
    }

    private quantity(term: Term): Quantity {
        if (term.op === 'value') return this.fraction(term.text);
        if (term.op === 'count') return { factor: 1n, text: `#${tight(this.setOf(term.variable, conjuncts(term.body)))}`, scale: 1n, under: [] };
        if (term.op === 'variable') {
            const known = this.written.get(term.variable);
            return typeof known === 'object' ? known : { factor: 1n, text: this.nameOf(term.variable), scale: this.scale, under: [] };
        }
        if (term.op === 'sum') return this.added(term.variables, term.amount, conjuncts(term.body));
        if (term.op !== 'arithmetic') throw new Error(`No number for "${term.op}".`);
        const [a, b] = term.args.map(t => this.quantity(t));
        return this.combined(term.operator, a, b);
    }

    private combined(operator: string, a: Quantity, b: Quantity): Quantity {
        const texts = (...qs: Quantity[]) => qs.flatMap(q => q.text ? [q.text] : []);
        const made = (factor: bigint, parts: string[], scale: bigint, under: string[]): Quantity => {
            const common = gcd(factor, scale) || 1n;
            return { factor: factor / common, scale: scale / common, under, ...parts.length && { text: this.times(1n, parts) } };
        };
        if (operator === '*') return made(a.factor * b.factor, texts(a, b), a.scale * b.scale, [...a.under, ...b.under]);
        if (operator === '/') {
            const sign = b.factor < 0n ? -1n : 1n;
            return made(sign * a.factor * b.scale, [...texts(a), ...b.under], a.scale * b.factor * sign, [...a.under, ...texts(b)]);
        }
        const scale = a.scale * b.scale / gcd(a.scale, b.scale), sign = operator === '-' ? -1n : 1n, [x, y] = [a.factor * scale / a.scale, b.factor * scale / b.scale];
        const under = [...a.under, ...b.under], [left, right] = [[...texts(a), ...b.under], [...texts(b), ...a.under]];
        if (!left.length && !right.length) return made(x + sign * y, [], scale, under);
        return { factor: 1n, text: `${sign > 0n ? 'plus' : 'minus'}[${this.times(x, left)}, ${this.times(y, right)}]`, scale, under };
    }

    /**
     * A sum as Alloy writes it, `sum i: o.items | i.price`, with one variable inside another. What the amount is calculated
     * from takes its place, since a result that is no whole number of units would otherwise be left out.
     */
    private added(variables: readonly Variable[], amount: Variable, parts: readonly Formula[]): Quantity {
        const over = ({ factor, text, scale, under }: Quantity, head: string): Quantity => {
            if (under.length) throw new Untranslatable('it adds up fractions of which something else gives the denominator, and Alloy has whole numbers only');
            return { factor: text ? factor : 1n, text: `(${head} | ${text ?? this.literal(factor)})`, scale, under };
        };
        const [variable, ...others] = variables;
        if (variable) {
            const own = parts.filter(f => mentions(f, variable) && ![...others, amount].some(v => mentions(f, v))), set = this.setOf(variable, own);
            return over(this.added(others, amount, parts.filter(f => !own.includes(f))), `sum ${this.nameOf(variable)}: ${set}`);
        }
        const only = ({ factor, text, scale, under }: Quantity, conditions: readonly Formula[]): Quantity => {
            const given = all(conditions.map(f => this.formula(f)));
            return given === truth ? { factor, text, scale, under } : { factor: text ? factor : 1n, text: `(${joined(given)} => ${text ?? this.literal(factor)} else 0)`, scale, under };
        };
        const inlined = this.inlined(amount, parts);
        if (inlined) return only(this.quantity(read(amount)), inlined.rest);
        const cases = this.cases(amount, parts);
        if (cases) return cases.map(c => this.added([], amount, conjuncts(c))).reduce((a, b) => this.combined('+', a, b));
        const nested = parts.find(f => f.op === 'some');
        if (nested?.op !== 'some') throw new Untranslatable('Alloy has no name for the amounts that it adds up');
        const inner = [...conjuncts(nested.body), ...parts.filter(f => f !== nested)], given = inner.filter(f => !mentions(f, amount)), value = this.inlined(nested.variable, given);
        // There is one such value, so a sum over it is what is calculated from it.
        return value ? only(this.added([], amount, inner.filter(f => mentions(f, amount))), value.rest) : this.added([nested.variable], amount, inner);
    }

    private comparison(operator: Comparison, a: Quantity, b: Quantity): string {
        const common = gcd(a.scale, b.scale), [x, y] = [[a, b], [b, a]].map(([own, other]) => ({ factor: own.factor * other.scale / common, texts: [...own.text ? [own.text] : [], ...other.under] }));
        const shared = gcd(x.factor, y.factor) || 1n, [left, right] = [x, y].map(({ factor, texts }) => this.times(factor / shared, texts));
        // What is below a fraction turns an inequality around if it is negative, which a count never is.
        const signs = operator === '=' || operator === '!=' ? [] : [...a.under, ...b.under].filter(text => !text.startsWith('#'));
        if (!signs.length) return `${left} ${operator} ${right}`;
        return `(${this.times(1n, signs)} > 0 => ${left} ${operator} ${right} else ${left} ${turned(operator)} ${right})`;
    }

    // Sets.

    private set(term: Term): string {
        switch (term.op) {
            case 'variable': return this.nameOf(term.variable);
            case 'entity': return this.atom(term.name);
            case 'value': return this.isWholeTerm(term) ? this.literal(this.fraction(term.text).factor) : this.constant(term.kind, term.text);
            case 'count':
                this.countsNumbers = true;
                return `number[${this.setOf(term.variable, conjuncts(term.body))}]`;
            case 'sum': throw new Untranslatable('it adds up numbers, and those of a state are only names in Alloy');
            case 'arithmetic':
                if (this.results!.tooMany) throw new Untranslatable(this.results!.tooMany);
                this.operators.add(term.operator);
                return `${tight(this.set(term.args[0]))}.${operations[term.operator]}[${this.set(term.args[1])}]`;
        }
    }

    /** What a step through a field leads to, from either of its ends. */
    private step(slot: Slot, from: Term, isBackward: boolean): string {
        this.available(slot.forward);
        const own = this.set(from), name = this.field(slot);
        return isBackward ? `${name}.${after(own)}` : `${tight(own)}.${name}`;
    }

    private closure(slots: readonly Slot[]): string {
        for (const slot of slots) this.available(slot.forward);
        const steps = slots.map(slot => `${slot === slot.forward ? '' : '~'}${this.field(slot)}`);
        return steps.length === 1 && !steps[0].startsWith('~') ? `^${steps[0]}` : `^(${steps.join(' + ')})`;
    }

    private natured(nature: string): string {
        const kinds = kindsOf(this.theory, nature).map(k => this.type(k));
        if (nature === 'types' && this.hasTypes) kinds.push(...this.theory.isState ? [...this.schema.classes.keys()].map(t => this.atom(t)) : [this.sortOfTypes()]);
        return union(!kinds.length && this.foreign.has(nature) ? [this.sortOfOthers()] : kinds);
    }

    /** What has an ultimate sortal that the ontology does not declare, for an ontology that leaves that to the ones that import it. */
    private sortOfOthers(): string {
        return this.symbols.of('sort of others', 'Other');
    }

    /** The natures of which an ontology speaks without having an ultimate sortal of them. */
    private naturesOfOthers(): string[] {
        const { typing, isState } = this.theory;
        return isState ? [] : typing.flatMap(({ code, condition }) => {
            const natures = code === 'nature' ? [...walk(condition)].flatMap(f => f.op === 'nature' ? [f.nature] : []) : [];
            return natures.some(n => n === 'types' || kindsOf(this.theory, n).length) ? [] : natures;
        });
    }

    /** The ultimate sortal of a type, whose signature keeps its instances apart from those of any other. */
    private sortOf(type: string | undefined): string | undefined {
        return type === undefined || this.theory.isState ? undefined : this.theory.kinds.find(k => this.schema.lineageOf(type).has(k));
    }

    /** Whether two types have no instance in common because of their ultimate sortals. Alloy warns of an expression that could never have a member. */
    private areApart(a: string | undefined, b: string | undefined): boolean {
        const [x, y] = [this.sortOf(a), this.sortOf(b)];
        return x !== undefined && y !== undefined && x !== y;
    }

    private typeOf(term: Term): string | undefined {
        return term.op === 'variable' ? this.types.get(term.variable) : term.op === 'entity' ? this.contents.kindOf(term.name) : undefined;
    }

    /** Whether links can lead from something to itself, which its ultimate sortal can keep them from doing. */
    private canReturn(slots: readonly Slot[]): boolean {
        const { kinds, isState } = this.theory, sortsOf = (type: string) => { const own = this.sortOf(type); return own ? [own] : kinds; };
        const steps = slots.map(({ owner, target }) => [sortsOf(owner), sortsOf(target)]), reachable = (from: string): Set<string> => {
            const found = new Set<string>(), next = [from];
            for (let sort = next.pop(); sort !== undefined; sort = next.pop()) for (const [a, b] of steps) if (a.includes(sort)) for (const other of b) if (!found.has(other)) { found.add(other); next.push(other); }
            return found;
        };
        return isState || !kinds.length || kinds.some(k => reachable(k).has(k));
    }

    /** The types that nothing classifies but themselves, which no ultimate sortal has. */
    private sortOfTypes(): string {
        return this.symbols.of('sort of types', 'Type');
    }

    /** A set that has whatever satisfies a condition on a variable, and nothing else, with the type of what is in it. */
    private source(v: Variable, f: Formula): Omit<Source, 'f'> | undefined {
        const free = (t: Term) => !freeIn(t).has(v);
        switch (f.op) {
            case 'link':
                if (isVariable(f.right, v) && free(f.left)) return { set: this.step(f.slot, f.left, false), rank: 1, type: f.slot.target };
                return isVariable(f.left, v) && free(f.right) && !this.isWholeTerm(f.right) && !(this.isWhole(f)) ? { set: this.step(f.slot, f.right, true), rank: 1, type: f.slot.owner } : undefined;
            case 'reach':
                if (isVariable(f.right, v) && free(f.left)) return { set: `${tight(this.set(f.left))}.${this.closure(f.slots)}`, rank: 3 };
                return isVariable(f.left, v) && free(f.right) ? { set: `(${this.closure(f.slots)}).${after(this.set(f.right))}`, rank: 3 } : undefined;
            case 'instance': return isVariable(f.of, v) && this.contents.isListed(f.type) ? { set: this.classOf(f.type), rank: f.composed ? -1 : 4 } : undefined;
            case 'nature': return isVariable(f.of, v) ? { set: this.natured(f.nature), rank: 6 } : undefined;
            case 'classified': {
                const steps = f.repeated ? '^types' : 'types';
                if (isVariable(f.type, v) && free(f.of)) return { set: `${tight(this.set(f.of))}.${steps}`, rank: 3 };
                return isVariable(f.of, v) && free(f.type) ? { set: `${f.repeated ? `(${steps})` : steps}.${after(this.set(f.type))}`, rank: 3 } : undefined;
            }
            case 'specializes':
                if (isVariable(f.general, v) && free(f.specific)) return { set: `${tight(this.set(f.specific))}.specializes`, rank: 3 };
                return isVariable(f.specific, v) && free(f.general) ? { set: `specializes.${after(this.set(f.general))}`, rank: 3 } : undefined;
            case 'compare': {
                const other = isVariable(f.left, v) ? f.right : isVariable(f.right, v) ? f.left : undefined;
                if (!other || !free(other) || this.isWholeTerm(other) || this.isWhole(v) || f.operator === '!=') return undefined;
                return f.operator === '=' ? { set: this.set(other), rank: 0 } : { set: this.beyond(this.set(other), other === f.left ? turned(f.operator) : f.operator, v.kind), rank: 3.5 };
            }
            case 'or': {
                const each = f.args.map(arg => conjuncts(arg)), ranges = each.map(parts => this.range(v, parts));
                if (!each.length || ranges.some(r => r.isAnything)) return undefined;
                const [a, b] = ranges, isChoice = ranges.length === 2 && a.guards.length && b.guards.length && keyOf(and(...b.guards)) === keyOf(not(and(...a.guards)));
                if (isChoice) return { set: `(${this.nested(and(...a.guards))} => ${tight(this.setOf(v, a.rest, a.set))} else ${tight(this.setOf(v, b.rest, b.set))})`, rank: 5 };
                return { set: union(each.map(parts => this.setOf(v, parts))), rank: ranges.some(r => r.rest.length) ? 5.5 : 5 };
            }
            case 'some': return this.through(v, f.variable, conjuncts(f.body));
            default: return undefined;
        }
    }

    /** A path of two steps, over something in between of which nothing else is said, or a calculation from what is at the end of several paths. */
    private through(v: Variable, middle: Variable, parts: readonly Formula[], others: readonly Variable[] = []): Omit<Source, 'f'> | undefined {
        const own = parts.filter(f => mentions(f, v)), [last] = own;
        if (own.length !== 1 || this.isWhole(middle) || parts.some(f => f !== last && others.some(other => mentions(f, other)))) return undefined;
        if (last.op === 'compare' || last.op === 'some') {
            const { set, rest, guards, isAnything } = this.range(middle, parts.filter(f => f !== last)), values = [...others, middle];
            if (rest.length || guards.length || isAnything) return undefined;
            this.written.set(middle, set);
            const found = last.op === 'some' ? this.through(v, last.variable, conjuncts(last.body), values) : this.calculated(v, last, values);
            // Anywhere else, this is a variable again.
            this.written.delete(middle);
            return found;
        }
        if (others.length) return undefined;
        if (last.op !== 'link' && last.op !== 'classified') return undefined;
        const [from, to] = last.op === 'link' ? [last.left, last.right] : [last.of, last.type];
        if (!(isVariable(from, middle) && isVariable(to, v) || isVariable(from, v) && isVariable(to, middle))) return undefined;
        const first = parts.filter(f => f !== last && !(f.op === 'instance' && last.op === 'link' && this.isKnown(f, middle, isVariable(from, middle) ? last.slot.owner : last.slot.target)));
        const { set, rest, guards, isAnything } = this.range(middle, first);
        if (rest.length || guards.length || isAnything) return undefined;
        if (last.op === 'classified') return isVariable(from, middle) ? { set: `${tight(set)}.${last.repeated ? '^' : ''}types`, rank: 3 } : { set: `${last.repeated ? '(^types)' : 'types'}.${after(set)}`, rank: 3 };
        this.available(last.slot.forward);
        return isVariable(from, middle) ? { set: `${tight(set)}.${this.field(last.slot)}`, rank: 2, type: last.slot.target }
            : { set: `${this.field(last.slot)}.${after(set)}`, rank: 2, type: last.slot.owner };
    }

    /** What a comparison with a calculation says a variable is. What is calculated from each member of a set is a set too, if the calculation reads the member once. */
    private calculated(v: Variable, { left, right, operator }: Formula & { op: 'compare' }, values: readonly Variable[]): Omit<Source, 'f'> | undefined {
        const isLeft = isVariable(left, v), other = isLeft ? right : left;
        if (operator === '!=' || !isLeft && !isVariable(right, v) || this.isWholeTerm(other) || this.isWhole(v) || values.some(value => timesRead(other, value) !== 1)) return undefined;
        const set = this.set(other);
        return operator === '=' ? { set, rank: 2 } : { set: this.beyond(set, isLeft ? operator : turned(operator), v.kind), rank: 3.5 };
    }

    /** What is smaller or larger than a member of a set. */
    private beyond(set: string, operator: Comparison, kind: Kind): string {
        const steps = `${operator.endsWith('=') ? '*' : '^'}${this.following(kind)}`;
        return operator.startsWith('>') ? `${tight(set)}.${steps}` : `(${steps}).${after(set)}`;
    }

    /** Whether something is known to be of a type since it is at the end of a field. */
    private isKnown(f: Formula, v: Variable, end?: string): boolean {
        if (f.op !== 'instance' || !isVariable(f.of, v) || f.composed || end === undefined) return false;
        const home = this.home(end);
        return home !== undefined && this.schema.lineageOf(home).has(f.type);
    }

    /** Where a variable takes its values from, the conditions that are left, and those that are not about it. */
    private range(v: Variable, parts: readonly Formula[]): Range {
        const own = parts.filter(f => mentions(f, v)), guards = parts.filter(f => !mentions(f, v));
        const sources = own.flatMap((f): Source[] => { const found = this.source(v, f); return found ? [{ f, ...found }] : []; }).sort((a, b) => a.rank - b.rank);
        const [best] = sources;
        if (!best) return { set: this.isWhole(v) ? 'Int' : this.sort(v.kind), rest: own, guards, isAnything: true };
        const type = best.f.op === 'instance' ? best.f.type : best.type;
        if (type) this.types.set(v, type);
        const isRepeated = (f: Formula) => best.f.op === 'instance' && f.op === 'instance' && isVariable(f.of, v) && !f.composed && this.schema.lineageOf(best.f.type).has(f.type);
        const rest = own.filter(f => f !== best.f && !isRepeated(f) && !this.isKnown(f, v, best.type));
        const paths = sources.filter(s => rest.includes(s.f) && s.rank < 4 && !this.areApart(type, s.type));
        return paths.length === rest.length && best.rank < 4 ? { set: [best, ...paths].map(s => tight(s.set)).join(' & '), rest: [], guards } : { set: best.set, rest, guards };
    }

    private setOf(v: Variable, parts: readonly Formula[], within?: string): string {
        this.written.delete(v);
        const { set, rest, guards } = within === undefined ? this.range(v, parts) : { set: within, rest: parts, guards: [] }, body = rest.length ? this.formula(and(...rest)) : truth;
        const found = body === truth ? set : body === falsehood ? 'none' : `{ ${this.nameOf(v)}: ${set} | ${body} }`;
        return guards.length ? `(${this.nested(and(...guards))} => ${tight(found)} else none)` : found;
    }

    private classOf(type: string): string {
        this.available(type);
        return this.type(type);
    }

    // Formulas.

    private nested(f: Formula): string {
        return joined(this.formula(f));
    }

    private formula(f: Formula): string {
        switch (f.op) {
            case 'and': return this.conjunction(f.args);
            case 'or': {
                const keys = new Set(f.args.map(g => keyOf(g)));
                if (f.args.some(g => keys.has(keyOf(not(g))))) return truth;
                const parts = [...new Set(f.args.map(g => this.formula(g)))].filter(p => p !== falsehood);
                return parts.includes(truth) ? truth : parts.length ? parts.length === 1 ? parts[0] : parts.map(joined).join(' or ') : falsehood;
            }
            case 'implies': return `${this.nested(f.args[0])} implies ${this.nested(f.args[1])}`;
            case 'iff': return `${this.nested(f.args[0])} iff ${this.nested(f.args[1])}`;
            case 'some': return this.exists('some', f.variable, conjuncts(f.body));
            case 'all': return this.each(f.variable, conjuncts(f.args[0]), f.args[1]);
            case 'compare': return this.compared(f.operator, f.left, f.right);
            case 'not': {
                if (f.arg.op === 'some') return this.exists('no', f.arg.variable, conjuncts(f.arg.body));
                if (f.arg.op === 'compare' && f.arg.operator === '=') return this.compared('!=', f.arg.left, f.arg.right);
                const text = this.formula(f.arg), [, left, right] = /^(\S+) in (.+)$/.exec(text) ?? [];
                return left && lacks(text, / (and|or|implies|iff|else) | \| /) ? `${left} not in ${right}` : `not (${text})`;
            }
            case 'link': return this.linked(f);
            case 'instance': {
                if (!this.contents.isListed(f.type)) return truth;
                return this.areApart(this.typeOf(f.of), f.type) ? falsehood : `${this.set(f.of)} in ${this.classOf(f.type)}`;
            }
            case 'nature': return `${this.set(f.of)} in ${this.natured(f.nature)}`;
            case 'classified': return `${this.set(f.type)} in ${tight(this.set(f.of))}.${f.repeated ? '^' : ''}types`;
            case 'specializes': return `${this.set(f.general)} in ${tight(this.set(f.specific))}.specializes`;
            case 'reach': return isSame(f.left, f.right) && !this.canReturn(f.slots) ? falsehood : `${this.set(f.right)} in ${tight(this.set(f.left))}.${this.closure(f.slots)}`;
        }
    }

    /** A conjunction in which two sets that are said to have the same members are said to be equal. */
    private conjunction(parts: readonly Formula[]): string {
        const keys = new Map(parts.map(f => [keyOf(f), f] as const)), used = new Set<Formula>(), equal = new Map<Formula, string>();
        for (const f of parts) {
            if (f.op !== 'all' || used.has(f)) continue;
            const { variable, args: [members, others] } = f, back = conjuncts(every(variable, others, members)).map(g => keys.get(keyOf(g)));
            if (back.some(g => !g || used.has(g))) continue;
            const ranges = this.isWhole(variable) ? [members, others].map(g => this.range(variable, conjuncts(g))) : [];
            if (ranges.some(r => r.isAnything || r.rest.length)) continue;
            for (const g of [f, ...back]) used.add(g!);
            const [left, right] = [members, others].map(g => this.setOf(variable, conjuncts(g)));
            equal.set(f, left === right ? truth : `${left} = ${right}`);
        }
        return all(parts.flatMap(f => equal.has(f) ? [equal.get(f)!] : used.has(f) ? [] : [this.formula(f)]));
    }

    private linked(f: Formula & { op: 'link' }): string {
        const { slot, left, right } = f;
        if (this.areApart(this.typeOf(left), slot.owner) || this.areApart(this.typeOf(right), slot.target)) return falsehood;
        const values = this.step(slot, left, false);
        if (!this.isWhole({ slot })) return `${this.set(right)} in ${values}`;
        if (right.op === 'variable' && typeof (this.written.get(right.variable) ?? '') === 'string') return `${this.nameOf(right.variable)} in ${values}`;
        const value = this.quantity(right), own: Quantity = { factor: 1n, text: values, scale: this.scale, under: [] };
        if (this.isSingle(slot)) return `some ${values} and ${this.comparison('=', own, value)}`;
        const name = this.taken.of(`value of ${values}`, 'n');
        return `some ${name}: ${values} | ${this.comparison('=', { ...own, text: name }, value)}`;
    }

    private isSingle(slot: Slot): boolean {
        return slot.bounds.upper <= 1;
    }

    /** A variable for a whole number that one attribute or one equation gives, which is written as that instead. */
    private inlined(v: Variable, parts: readonly Formula[]): { guards: string[]; rest: Formula[] } | undefined {
        if (!this.isWhole(v)) return undefined;
        for (const f of parts) {
            const rest = parts.filter(g => g !== f);
            if (f.op === 'link' && isVariable(f.right, v) && !freeIn(f.left).has(v) && this.isSingle(f.slot)) {
                const text = this.step(f.slot, f.left, false);
                this.written.set(v, { factor: 1n, text, scale: this.scale, under: [] });
                // Where the value is read, another condition says that there is one.
                return { guards: f.slot.bounds.lower && rest.length ? [] : [`some ${text}`], rest };
            }
            const other = f.op !== 'compare' || f.operator !== '=' ? undefined : isVariable(f.left, v) ? f.right : isVariable(f.right, v) ? f.left : undefined;
            if (!other || freeIn(other).has(v)) continue;
            this.written.set(v, this.quantity(other));
            return { guards: [], rest };
        }
        return undefined;
    }

    /** What a whole number depends on, before the number, so that an equation for it can take its place. */
    private lifted(v: Variable, parts: readonly Formula[]): { variable: Variable; outer: Formula[]; inner: Formula } | undefined {
        const f = this.isWhole(v) ? parts.find(g => g.op === 'some' && !this.moved.has(g.variable) && [...walk(g)].some(h => h.op === 'compare' && h.operator === '=')) : undefined;
        if (f?.op !== 'some') return undefined;
        this.moved.add(v);
        const body = conjuncts(f.body);
        return { variable: f.variable, outer: body.filter(g => !mentions(g, v)), inner: and(...body.filter(g => mentions(g, v)), ...parts.filter(g => g !== f)) };
    }

    /** The cases of a whole number that is given in each of them. */
    private cases(v: Variable, parts: readonly Formula[]): Formula[] | undefined {
        const isGiven = (f: Formula): boolean => f.op === 'or' ? f.args.every(isGiven) : conjuncts(f).some(g => g.op === 'compare' && g.operator === '=' && (isVariable(g.left, v) || isVariable(g.right, v)) || g.op === 'link' && isVariable(g.right, v) || g.op === 'some' && isGiven(g.body));
        const split = this.isWhole(v) ? parts.find(f => f.op === 'or' && isGiven(f)) : undefined;
        return split?.op === 'or' ? split.args.map(f => and(f, ...parts.filter(g => g !== split))) : undefined;
    }

    private exists(word: 'some' | 'no' | 'one' | 'lone', v: Variable, parts: readonly Formula[]): string {
        this.written.delete(v);
        const isPlain = word === 'some' || word === 'no', inlined = isPlain ? this.inlined(v, parts) : undefined, lifted = isPlain && !inlined ? this.lifted(v, parts) : undefined;
        if (lifted) return this.exists(word, lifted.variable, [...lifted.outer, ...conjuncts(some(v, lifted.inner))]);
        if (inlined) {
            const text = all([...inlined.guards, ...inlined.rest.map(f => this.formula(f))]);
            return word === 'some' ? text : `not (${text})`;
        }
        const cases = isPlain && !inlined ? this.cases(v, parts) : undefined;
        if (cases) return this.formula(word === 'some' ? or(...cases.map(c => some(v, c))) : and(...cases.map(c => not(some(v, c)))));
        const { set, rest, guards } = this.range(v, parts);
        const body = rest.length ? this.formula(and(...rest)) : truth, name = body === truth ? '' : this.nameOf(v);
        if (body === falsehood) return word === 'some' || word === 'one' ? falsehood : truth;
        const merged = word === 'some' && rest.length === 1 && rest[0].op === 'some' && /^some \w+: /.test(body) ? `some ${name}: ${set}, ${body.slice(5)}` : undefined;
        const found = merged ?? (name ? `${word} ${name}: ${set} | ${body}` : `${word} ${set}`);
        if (!guards.length) return found;
        const given = this.nested(and(...guards));
        return word === 'some' ? `${given} and ${joined(found)}` : word === 'one' ? `${given} and ${joined(found)}` : `${given} implies ${joined(found)}`;
    }

    private each(v: Variable, parts: readonly Formula[], body: Formula): string {
        this.written.delete(v);
        const inlined = this.inlined(v, parts);
        const implied = (parts: string[], then: string) => {
            const given = all(parts);
            return given === truth || then === truth ? then : given === falsehood ? truth : `${joined(given)} implies ${joined(then)}`;
        };
        if (inlined) return implied([...inlined.guards, ...inlined.rest.map(f => this.formula(f))], this.formula(body));
        const lifted = this.lifted(v, parts), cases = lifted ? undefined : this.cases(v, parts);
        if (cases) return this.formula(and(...cases.map(c => every(v, c, body))));
        if (lifted) return this.each(lifted.variable, lifted.outer, every(v, lifted.inner, body));
        const { set, rest, guards } = this.range(v, parts), given = guards.map(f => this.formula(f));
        if (!mentions(body, v)) return implied([this.exists('some', v, parts)], this.formula(body));
        const name = this.nameOf(v), left = rest.map(f => this.formula(f)), then = this.formula(body);
        if (then === truth) return truth;
        const text = !left.length && body.op === 'all' && /^all \w+: /.test(then) ? `all ${name}: ${set}, ${then.slice(4)}` : `all ${name}: ${set} | ${implied(left, then)}`;
        return implied(given, text);
    }

    private compared(operator: Comparison, left: Term, right: Term): string {
        const [a, b] = [left, right], counts = [a, b].filter(t => t.op === 'count'), constant = [a, b].find(t => t.op === 'value');
        if (counts.length === 1 && constant) return this.counted(a === constant ? turned(operator) : operator, counts[0] as Term & { op: 'count' }, (constant as { text: string }).text);
        if (counts.length === 2) return [a, b].map(t => this.quantity(t).text!).join(` ${operator} `);
        const kind = kindOfTerm(a);
        if (kind === 'number' && [a, b].some(t => this.isWholeTerm(t))) return this.comparison(operator, this.quantity(a), this.quantity(b));
        const [x, y] = [this.set(a), this.set(b)];
        if (this.areApart(this.typeOf(a), this.typeOf(b))) return operator === '=' ? falsehood : truth;
        if (operator === '=' || operator === '!=') return x !== y ? `${x} ${operator} ${y}` : operator === '=' ? truth : falsehood;
        return operator.startsWith('<') ? `${y} in ${this.beyond(x, turned(operator), kind)}` : `${x} in ${this.beyond(y, operator, kind)}`;
    }

    /** A number of things as Alloy likes to say it. */
    private counted(operator: Comparison, { variable, body }: Term & { op: 'count' }, text: string): string {
        const parts = conjuncts(body), { factor, scale } = this.fraction(text), n = Number(factor) / Number(scale);
        const is = (...forms: [Comparison, number][]) => forms.some(([o, m]) => o === operator && m === n);
        if (is(['>=', 1], ['>', 0], ['!=', 0])) return this.exists('some', variable, parts);
        if (is(['<=', 0], ['<', 1], ['=', 0])) return this.exists('no', variable, parts);
        if (is(['=', 1])) return this.exists('one', variable, parts);
        if (is(['<=', 1], ['<', 2])) return this.exists('lone', variable, parts);
        const count = `#${tight(this.setOf(variable, parts))}`;
        // Nothing there is comes in halves.
        if (scale !== 1n) return operator === '=' ? 'some none' : operator === '!=' ? 'no none' : operator.startsWith('<') ? `${count} <= ${this.literal(BigInt(Math.floor(n)))}` : `${count} > ${this.literal(BigInt(Math.floor(n)))}`;
        return `${count} ${operator} ${this.literal(factor)}`;
    }

    /** Start an axiom, whose variables have nothing to do with those of another. */
    private fresh<T>(make: () => T): T {
        this.written = new Map();
        this.taken = new Symbols(reserved, undefined, word => word);
        return make();
    }

    // Definitions.

    /** The existence of a value, moved to the equation that gives it. */
    private pushed(v: Variable, f: Formula): Formula {
        if (!mentions(f, v)) return f;
        if (f.op === 'or') return or(...f.args.map(g => this.pushed(v, g)));
        if (f.op === 'some') return some(f.variable, this.pushed(v, f.body));
        const parts = conjuncts(f), equation = parts.find(g => g.op === 'compare' && g.operator === '=' && (isVariable(g.left, v) && !freeIn(g.right).has(v) || isVariable(g.right, v) && !freeIn(g.left).has(v))) as Formula & { op: 'compare' } | undefined;
        if (equation) return and(...parts.filter(g => g !== equation).map(g => substitute(g, v, isVariable(equation.left, v) ? equation.right : equation.left)));
        const own = parts.filter(g => mentions(g, v));
        return own.length === 1 && own[0] !== f ? and(...parts.filter(g => g !== own[0]), this.pushed(v, own[0])) : some(v, f);
    }

    private definition({ head, variables: [x, y], domain, condition }: Rule): string[] {
        if (typeof head === 'string') {
            const { set, rest } = this.range(x, conjuncts(domain)), left = [...rest, ...conjuncts(condition)], name = this.type(head);
            const isTrue = !left.length || left.every(f => f.op === 'and' && !f.args.length);
            const guard = left.filter(f => !mentions(f, x)), own = left.filter(f => mentions(f, x));
            const found = isTrue || !own.length ? set : `{ ${this.nameOf(x)}: ${set} | ${this.formula(and(...own))} }`;
            return [`${name} = ${guard.length && !isTrue ? `(${this.nested(and(...guard))} => ${tight(found)} else none)` : found}`];
        }
        const owner = this.signature(this.ownerOf(head)), field = this.field(head), parts = [...conjuncts(domain), ...conjuncts(condition)].filter(f => this.isOfFormer(head) || !this.isKnown(f, x, head.owner));
        const isEquation = this.isWhole({ slot: head }) && this.isSingle(head) && [...walk(condition)].some(f => f.op === 'compare' && f.operator === '=' && (isVariable(f.left, y) || isVariable(f.right, y)));
        if (isEquation) {
            const name = this.nameOf(x), value = `${name}.${field}`, given = this.formula(this.pushed(y, and(...parts)));
            this.written.set(y, { factor: 1n, text: value, scale: this.scale, under: [] });
            const equal = this.formula(and(...parts.filter(f => mentions(f, y))));
            return [`all ${name}: ${owner} | ${given === truth ? `one ${value} and ${joined(equal)}` : `${joined(given)} implies (one ${value} and ${joined(equal)}) else no ${value}`}`];
        }
        const composed = [...walk(condition)].some(f => f.op === 'instance' && f.composed);
        // Whatever an axiom puts together has to be there for a field to lead to it.
        const exists = composed ? alternatives(condition).flatMap(branch => {
            const [made, given] = [true, false].map(inside => branch.filter(f => mentions(f, y) === inside));
            return made.some(f => f.op === 'instance' && f.composed) ? [this.fresh(() => this.each(x, [{ op: 'instance', of: read(x), type: this.home(head.owner) ?? head.owner }, ...given], some(y, and(...made))))] : [];
        }) : [];
        return this.fresh(() => {
            const name = this.nameOf(x), set = this.setOf(y, parts);
            return [...exists, `all ${name}: ${owner} | ${name}.${field} = ${set}`];
        });
    }

    private definitions(omitted: Omission[]): string[] {
        for (;;) {
            const before = this.missing.size, found: string[] = [];
            for (const rule of this.theory.rules) {
                const { head, at } = rule, name = typeof head === 'string' ? head : head.name ?? head.relation?.name ?? head.target;
                if (this.missing.has(head)) continue;
                try {
                    const lines = this.fresh(() => this.definition(rule));
                    found.push(`fact ${this.symbols.of(`definition ${found.length} ${name}`, `${name}_definition`)} {`, ...lines.map(l => `    ${l}`), '}');
                } catch (error) {
                    if (!(error instanceof Untranslatable)) throw error;
                    omitted.push({ at, name, reason: error.message });
                    this.missing.set(head, `it depends on ${name}, which is not defined here`);
                }
            }
            if (this.missing.size === before || !this.theory.isState) return found;
        }
    }

    // Conditions.

    private axiom({ variables, domain, condition }: Axiom): string {
        const parts = conjuncts(domain).filter(f => f.op !== 'and' || f.args.length), used = new Set<Formula>();
        const nest = ([v, ...rest]: readonly Variable[], bound: Variable[]): string | Formula => {
            if (!v) return condition;
            const known = [...bound, v], own = parts.filter(f => !used.has(f) && [...free(f)].every(w => known.includes(w)));
            for (const f of own) used.add(f);
            const inner = nest(rest, known);
            return { op: 'all', variable: v, args: [and(...own), inner as Formula] };
        };
        return this.fresh(() => this.formula(nest(variables, []) as Formula));
    }

    private predicates(omitted: Omission[]): { name: string; lines: string[] }[] {
        const { checks, expectations, isState, kinds } = this.theory, found: { name: string; lines: string[] }[] = [];
        const add = (label: string, comment: string, lines: string[]) => {
            const name = this.symbols.of(`condition ${found.length}`, label);
            found.push({ name, lines: [`// ${comment}`, `pred ${name} {`, ...lines.map(l => `    ${l}`), '}'] });
        };
        // What is said of something defined, and which sets are said to be complete.
        const claims = new Map<string, Set<string>>(), note = (code: string, name: string, line: string) => {
            const key = `${code}: ${name}`;
            if (!claims.has(key)) claims.set(key, new Set());
            claims.get(key)!.add(line);
        };
        this.fresh(() => {
            for (const claim of this.contents.claims()) {
                if (this.missing.has(claim.head)) continue;
                if (claim.code === 'membership-contradicts-definition') {
                    note(claim.code, this.type(claim.head), `${this.atom(claim.entity)} in ${this.type(claim.head)}`);
                    continue;
                }
                const { code, slot, subject } = claim, own = slot.relation && slot.inverse!.kind !== 'entity' ? this.constant(slot.inverse!.kind, subject) : this.atom(subject);
                const values = claim.values.map(value => slot.kind === 'entity' ? this.atom(value) : this.valueOf(slot, value)).join(' + '), path = slot === slot.forward ? `${own}.${this.field(slot)}` : `${this.field(slot)}.${own}`;
                note(code, this.field(slot), code === 'tuple-contradicts-definition' ? `${values} in ${path}` : values ? `${path} in ${values}` : `no ${path}`);
            }
        });
        for (const [key, lines] of claims) {
            const [code, name] = key.split(': ');
            add(`${code === 'exact-set-mismatch' ? 'only' : 'stated'}_${name}`, `${code}: what is said of ${name}`, [...lines]);
        }
        if (isState && kinds.length) {
            const individuals = sortedThings(this.theory).map(x => this.atom(x)), sigs = kinds.map(k => this.type(k)), lines = sigs.length > 1 ? [`disj[${sigs.join(', ')}]`] : [];
            if (individuals.length) lines.push(`${individuals.join(' + ')} in ${union(sigs)}`);
            if (lines.length) add('one_ultimate_sortal', 'invalid-ultimate-sortal: everything has one ultimate sortal', lines);
        }
        for (const [i, axiom] of [...checks, ...expectations].entries()) {
            // The signatures of an ontology say that ultimate sortals and their natures are disjoint.
            const { code, name } = axiom;
            if (!isState && code === 'incompatible-classifications' && kinds.includes(name)) continue;
            const text = this.stated(axiom, omitted);
            // Nothing of these ultimate sortals could be a part of itself.
            if (text !== undefined && (text !== truth || !code.endsWith('-cycle'))) add(labelOf(axiom, i - checks.length), `${code}: ${name}`, [text]);
        }
        return found;
    }

    /** An axiom, unless Alloy cannot say it. */
    private stated(axiom: Axiom, omitted: Omission[]): string | undefined {
        try {
            return this.axiom(axiom);
        } catch (error) {
            if (!(error instanceof Untranslatable)) throw error;
            omitted.push({ at: axiom.at, name: axiom.name, reason: error.message });
            return undefined;
        }
    }

    /** What should follow from the conditions, and what they should leave open, each as a predicate that is none of them. */
    private conjectures(omitted: Omission[]): { name: string; lines: string[]; isOpen: boolean }[] {
        return this.theory.conjectures.flatMap((axiom, i) => {
            const text = this.stated(axiom, omitted), name = this.symbols.of(`conjecture ${i}`, labelOf(axiom, i));
            return text === undefined ? [] : [{ name, isOpen: axiom.code === 'independence', lines: [`// ${axiom.name.replace(/\s+/g, ' ')}`, `pred ${name} {`, `    ${text}`, '}'] }];
        });
    }

    /** A value of an attribute as a fact gives it. */
    private valueOf(slot: Slot, value: string): string {
        return this.isWhole({ slot }) ? this.literal(this.scaled(value)) : this.constant(slot.kind, value);
    }

    private scaled(value: string): bigint {
        const { factor, scale } = this.fraction(value);
        return factor * this.scale / scale;
    }

    // Facts.

    /** The links and values that the facts give each field. */
    private given(): (readonly [Slot, readonly string[]])[] {
        return [...this.contents.pairs()].map(([slot, pairs]) => {
            const owner = this.contents.ownerKind(slot);
            return [slot, [...new Set(pairs.map(([subject, value]) => `${owner === 'entity' ? this.atom(subject) : this.constant(owner, subject)}->${slot.kind === 'entity' ? this.atom(value) : this.valueOf(slot, value)}`))]];
        });
    }

    private facts(): string[] {
        const { schema, theory: { population, isState } } = this, lines: string[] = [];
        // Every value that has attributes, with them. Those below a class are things.
        const values = new Map([...this.contents.values()].map(value => [value, this.valueAtom(value)] as const)), data = [...values].flatMap(([value, atom]) => schema.isValue(value) ? [] : [atom]);
        const valuesOf = (type: string) => [...values].filter(([value]) => schema.lineageOf(this.contents.datatypeOf(value)).has(type)).map(([, atom]) => atom);
        const only = (known: readonly string[], slot: Slot, pairs: readonly string[]) => { if (known.length) lines.push(pairs.length ? `${tight(known.join(' + '))} <: ${this.field(slot)} = ${pairs.join(' + ')}` : `no ${tight(known.join(' + '))}.${this.field(slot)}`); };
        for (const type of this.contents.structures().keys()) {
            if (schema.classes.has(type)) continue;
            const own = valuesOf(type), others = data.filter(atom => !own.includes(atom));
            if (own.length) lines.push(`${own.join(' + ')} in ${this.type(type)}`);
            if (others.length && isState) lines.push(`no ${this.type(type)} & ${tight(others.join(' + '))}`);
        }
        if (isState) {
            // There may be more values than those that the state has, and nothing else.
            const isOpen = this.madeValues('entity') > 0, others = this.things.filter(x => !schema.isValue(x));
            for (const name of schema.classes.keys()) {
                if (this.defined.has(name)) continue;
                const isValue = schema.isDatatype(name), datatypes = isOpen && !isValue ? schema.valuesBelow(name).filter(t => schema.grouped.has(t)) : [];
                const own = [...(datatypes.length ? others : this.things).filter(x => population.has(x, name)).map(x => this.atom(x)), ...datatypes.map(t => this.type(t))];
                if (!isOpen || !isValue) lines.push(own.length ? `${this.type(name)} = ${own.join(' + ')}` : `no ${this.type(name)}`);
                else {
                    const apart = this.things.filter(x => !population.has(x, name)).map(x => this.atom(x));
                    if (own.length) lines.push(`${own.join(' + ')} in ${this.type(name)}`);
                    if (apart.length) lines.push(`no ${this.type(name)} & ${tight(apart.join(' + '))}`);
                }
            }
            if (isOpen) lines.push(`${this.sort('entity')} = ${[...others.map(x => this.atom(x)), ...[...schema.grouped.keys()].filter(t => schema.isDatatype(t)).map(t => this.type(t))].join(' + ')}`);
            for (const [slot, pairs] of this.given()) {
                if (schema.isStructured(slot.owner)) only(valuesOf(slot.owner), slot, pairs);
                else if (isOpen && !slot.relation && valuesOf(slot.owner).length) only(this.things.map(x => this.atom(x)), slot, pairs);
                else lines.push(pairs.length ? `${this.field(slot)} = ${pairs.join(' + ')}` : `no ${this.field(slot)}`);
            }
        } else {
            for (const x of this.things) {
                // The declarations list the literals of each enumeration.
                for (const t of this.contents.typesOf(x, this.contents.kindOf(x))) if (schema.typeOf(x) !== t || schema.isValue(x)) lines.push(`${this.atom(x)} in ${this.type(t)}`);
            }
            for (const [slot, pairs] of this.given()) {
                const known = slot.relation ? [] : valuesOf(slot.owner), own = pairs.filter(pair => known.includes(pair.slice(0, pair.indexOf('->')))), rest = pairs.filter(pair => !own.includes(pair));
                only(known, slot, own);
                if (rest.length) lines.push(`${rest.join(' + ')} in ${this.field(slot)}`);
            }
            const unsorted = this.things.filter(x => !this.contents.kindOf(x) && !schema.classes.has(x)).map(x => this.atom(x));
            if (unsorted.length > 1) lines.push(`disj[${unsorted.join(', ')}]`);
        }
        return lines;
    }

    /** A value that has attributes, or none, as something of its own. */
    private valueAtom(value: string): string {
        return this.schema.isValue(value) ? this.atom(value) : this.constant('data', value);
    }

    /** What makes two values one, and which types have none in common. */
    private identities(): string[] {
        return (['data', 'entity'] as const).flatMap(kind => this.identitiesOf(kind));
    }

    private identitiesOf(kind: Kind): string[] {
        const { schema } = this, structures = this.contents.structures(), names = [...structures.keys()].filter(name => schema.kindOfType(name) === kind), lines: string[] = [];
        const same = this.contents.alike(kind === 'data' ? this.constants.get('data')?.keys() ?? [] : this.individuals.filter(x => schema.isValue(x))).map(value => this.valueAtom(value));
        if (!names.length) return lines;
        const parents = (name: string) => this.contents.structuresAbove(name);
        if (kind === 'data') lines.push(`${this.sort('data')} = ${union(names.filter(n => !parents(n).length).map(n => this.type(n)))}`);
        for (const [i, a] of names.entries()) for (const b of names.slice(i + 1)) {
            if (schema.lineageOf(a).has(b) || schema.lineageOf(b).has(a)) continue;
            const common = names.filter(n => schema.lineageOf(n).has(a) && schema.lineageOf(n).has(b));
            lines.push(common.length ? `${this.type(a)} & ${this.type(b)} in ${union(common.map(n => this.type(n)))}` : `no ${this.type(a)} & ${this.type(b)}`);
        }
        for (const name of names) {
            const members = structures.get(name)!;
            for (const slot of members) if (slot.owner === name || !parents(name).length && !schema.isStructured(slot.owner)) {
                const { lower, upper } = slot.bounds, word = lower === 1 && upper === 1 ? 'one' : upper === 1 ? 'lone' : lower === 1 ? 'some' : undefined;
                if (word) lines.push(`all v: ${this.type(name)} | ${word} v.${this.field(slot)}`);
                if (!schema.admitsAll(slot)) lines.push(`${this.type(name)}.${this.field(slot)} in ${this.type(slot.target)}`);
            }
            if (!members.length || parents(name).some(p => structures.get(p)!.length)) continue;
            const below = names.filter(n => n !== name && schema.lineageOf(n).has(name)), slots = new Set([name, ...below].flatMap(n => structures.get(n)!.map(s => s.root)));
            const equal = [...below.map(n => `(v in ${this.type(n)} iff w in ${this.type(n)})`), ...[...slots].map(s => `v.${this.field(s)} = w.${this.field(s)}`)];
            lines.push(`all v, w: ${this.type(name)} | ${equal.length > 1 ? `(${equal.join(' and ')})` : equal[0]} implies ${same.length ? `(v = w or v + w in ${same.join(' + ')})` : 'v = w'}`);
        }
        return lines;
    }

    /** What holds of types because of the types that they specialize or that classify them. */
    private typeFacts(): string[] {
        if (!this.hasTypes) return [];
        const { schema, theory: { isState } } = this, thing = this.sort('entity'), types = this.natured('types');
        const lines = [...schema.classes.keys()].map(t => `types.${this.atom(t)} = ${this.type(t)}`), specializes = (t: string) => [...schema.lineage.get(t)!].filter(u => u !== t).map(u => this.atom(u));
        lines.push(`${thing}.types in ${types}`);
        if (isState) {
            const pairs = [...schema.classes.keys()].flatMap(t => specializes(t).map(u => `${this.atom(t)}->${u}`));
            return [...lines, pairs.length ? `specializes = ${pairs.join(' + ')}` : 'no specializes'];
        }
        for (const t of schema.classes.keys()) lines.push(specializes(t).length ? `${this.atom(t)}.specializes = ${specializes(t).join(' + ')}` : `no ${this.atom(t)}.specializes`);
        lines.push(`specializes in ${tight(types)}->${tight(types)}`, 'specializes.specializes in specializes', `no t: ${thing} | t in t.specializes or t in t.^types`, `all t: ${thing} | types.t in types.(t.*specializes - t) or no t.specializes`.replace(/.*/, `all t: ${thing}, u: t.specializes | types.t in types.u`));
        for (const [higher, bases] of schema.bases) for (const base of bases) {
            const [h, b] = [this.type(higher), this.atom(base)];
            if (schema.classes.get(higher)!.isPowerType) lines.push(`${h} = ${b} + specializes.${b}`);
            else if (!this.defined.has(higher)) lines.push(`${h} in specializes.${b}`);
        }
        return lines;
    }

    /** The relations and types that a type of an ontology has besides those of its signature. */
    private typing(): string[] {
        if (this.theory.isState) return [];
        const { kinds, typing } = this.theory, kindSets = [...kinds.map(k => this.type(k)), ...this.foreign.size ? [this.sortOfOthers()] : []];
        const isOpen = (slot: Slot) => this.isOfFormer(slot) || this.leadsToFormer(slot);
        return typing.flatMap(axiom => {
            const { code, domain, condition } = axiom;
            if (code === 'specialization' && domain.op === 'instance' && condition.op === 'instance') {
                return this.parentOf(domain.type) === condition.type || this.defined.has(domain.type) ? [] : [`${this.type(domain.type)} in ${this.type(condition.type)}`];
            }
            if (code === 'nature' && domain.op === 'instance') {
                if (kinds.includes(domain.type) || this.defined.has(domain.type)) return [];
                const own = [...new Set([...walk(condition)].flatMap(f => f.op === 'nature' ? this.natured(f.nature).split(' + ') : []))].filter(s => s !== 'none');
                return kindSets.every(k => own.includes(k)) ? [] : [own.length ? `${this.type(domain.type)} in ${own.join(' + ')}` : `no ${this.type(domain.type)}`];
            }
            if (code === 'literals') return [`${this.type(axiom.name)} = ${union(this.schema.literalsOf(axiom.name)!.map(l => this.atom(l)))}`];
            if (code === 'values') {
                const others = this.things.filter(x => !this.schema.isValue(x) && !this.areApart(this.contents.kindOf(x), axiom.name)).map(x => this.atom(x));
                return others.length ? [`no ${this.type(axiom.name)} & ${tight(others.join(' + '))}`] : [];
            }
            return code === 'subsets-violated' ? [this.axiom(axiom)] : [];
        }).filter(line => line !== truth).concat(this.hasFormer ? this.departures(isOpen) : [], this.fields.filter(slot => !this.defined.has(slot) && !isOpen(slot)).flatMap(slot => {
            const { owner, target } = slot, field = this.field(slot);
            return [...this.home(owner) === owner ? [] : [`${field}.${this.rangeOf(slot)} in ${this.type(owner)}`], ...slot.kind !== 'entity' || this.home(target) === target ? [] : [`${this.homeOf(owner)}.${field} in ${this.type(target)}`]];
        }));
    }

    /** What the end of something means, and where what no longer exists can be. */
    private departures(isOpen: (slot: Slot) => boolean): string[] {
        const { schema, theory: { kinds } } = this, existence = Existence.of(schema), former = this.sortOfFormer(), lines: string[] = [];
        const roots = [...schema.classes.keys()].filter(t => schema.lineage.get(t)!.size === 1 && !kinds.includes(t) && !this.defined.has(t));
        if (roots.length) lines.push(`no ${tight(roots.map(t => this.type(t)).join(' + '))} & ${former}`);
        const having = (slot: Slot) => `${this.field(slot)}.${this.rangeOf(slot)}`, either = (type: string) => `${this.type(type)} + ${former}`;
        for (const slot of existence.ends) lines.push(`${having(slot)} in ${[...new Set([former, ...existence.persistingNatures(slot.owner).map(nature => this.natured(nature)).filter(s => s !== 'none')])].join(' + ')}`);
        for (const slot of this.fields) {
            if (this.defined.has(slot) || !isOpen(slot)) continue;
            lines.push(`${having(slot)} in ${this.isOfFormer(slot) ? either(slot.owner) : this.type(slot.owner)}`);
            if (slot.kind === 'entity') lines.push(`${this.signature(this.ownerOf(slot))}.${this.field(slot)} in ${this.leadsToFormer(slot) ? either(slot.target) : this.type(slot.target)}`);
        }
        const reached = (end: Slot) => { const { forward } = end; return end === forward ? `${this.signature(this.ownerOf(forward))}.${this.field(forward)}` : having(forward); };
        for (const [i, end] of existence.formerEnds.entries()) {
            for (const other of existence.formerEnds.slice(i + 1)) if (!existence.canShare(end.target, other.target)) lines.push(`no ${reached(end)} & ${reached(other)} & ${former}`);
        }
        return lines;
    }

    /** The signature of what a field leads to. */
    private rangeOf(slot: Slot): string {
        return slot.kind === 'entity' ? this.leadsToFormer(slot) ? this.sort('entity') : this.homeOf(slot.target) : this.isWhole({ slot }) ? 'Int' : slot.kind === 'data' ? this.type(slot.target) : this.sort(slot.kind);
    }

    // Signatures.

    /** The type of the ontology of which another one's signature is a subset. */
    private parentOf(name: string): string | undefined {
        for (const { code, domain, condition } of this.theory.typing) if (code === 'specialization' && domain.op === 'instance' && condition.op === 'instance' && domain.type === name) return condition.type;
        return undefined;
    }

    private signatures(): string[] {
        const { schema, theory: { kinds, isState } } = this, lines: string[] = [], thing = this.sort('entity');
        const fieldsOf = (home: string | undefined) => this.fields.filter(s => this.ownerOf(s) === home).map(s => `${this.field(s)}: set ${this.rangeOf(s)}`);
        const sig = (head: string, fields: readonly string[]) => fields.length ? lines.push(`${head} {`, ...fields.map((f, i) => `    ${f}${i < fields.length - 1 ? ',' : ''}`), '}') : lines.push(`${head} {}`);
        sig(`abstract sig ${thing}`, [...this.hasTypes ? [`types: set ${thing}`, `specializes: set ${thing}`] : [], ...fieldsOf(undefined)]);
        for (const name of schema.classes.keys()) {
            const parent = this.parentOf(name);
            sig(`sig ${this.type(name)} ${isState ? `in ${thing}` : kinds.includes(name) ? `extends ${thing}` : `in ${parent ? this.type(parent) : thing}`}`, fieldsOf(name));
        }
        if (this.hasTypes && !isState) sig(`sig ${this.sortOfTypes()} extends ${thing}`, []);
        if (this.hasFormer && !isState) lines.push('// What no longer exists, to which only what is past leads.', `sig ${this.sortOfFormer()} extends ${thing} {}`);
        if (this.foreign.size) lines.push('// What has an ultimate sortal that this ontology does not declare.', `sig ${this.sortOfOthers()} extends ${thing} {}`);
        for (const x of this.things) {
            const kind = isState ? undefined : this.contents.kindOf(x);
            lines.push(`one sig ${this.atom(x)} ${isState ? `extends ${thing}` : kind ? `extends ${this.type(kind)}` : schema.classes.has(x) ? `extends ${this.sortOfTypes()}` : `in ${thing}`} {}`);
        }
        for (const [name, literals] of schema.enumerations) {
            if (![...this.fields].some(s => s.owner === name || s.target === name) && !this.symbols.isGiven(`type ${name}`)) continue;
            sig(`abstract sig ${this.type(name)}`, fieldsOf(name));
            if (literals.length) lines.push(`one sig ${literals.map(l => this.constant(`enum ${name}`, `${name}.${l}`)).join(', ')} extends ${this.type(name)} {}`);
        }
        for (const name of this.contents.structures().keys()) if (!schema.classes.has(name)) sig(`sig ${this.type(name)} in ${this.sort('data')}`, fieldsOf(name));
        return lines;
    }

    /** The values that are named, in their order where they have one. */
    private values(): { signatures: string[]; facts: string[]; scopes: string[] } {
        const { theory: { isState } } = this, signatures: string[] = [], facts: string[] = [], scopes: string[] = [];
        if (this.results && this.operators.size) for (const operator of this.operators) {
            const rows = [...this.results.tables.get(operator)?.values() ?? []].map(row => row.map(n => this.constant('number', n)).join('->'));
            facts.push(rows.length ? `${operations[operator]} = ${rows.join(' + ')}` : `no ${operations[operator]}`);
        }
        const most = this.things.length + this.schema.slots.length;
        if (this.countsNumbers) for (let i = 0; i <= most; i++) this.constant('number', String(i));
        for (const kind of this.sortsInUse) {
            if (kind === 'entity') continue;
            const name = this.sort(kind), known = [...this.constants.get(kind) ?? []], isOrdered = this.ordered.has(kind);
            if (kind === 'boolean') {
                signatures.push(`abstract sig ${name} {}`, `one sig ${this.constant(kind, 'true')}, ${this.constant(kind, 'false')} extends ${name} {}`);
                continue;
            }
            if (kind === 'number' || isTemporal(kind)) known.sort(([a], [b]) => (kind === 'number' ? compareNumbers : compareTemporal)(a, b));
            const fields = [...isOrdered ? [`${this.following(kind)}: lone ${name}`] : [], ...kind === 'number' ? [...this.operators].map(o => `${operations[o]}: ${name}->${name}`) : []];
            signatures.push(fields.length ? `sig ${name} { ${fields.join(', ')} }` : `sig ${name} {}`);
            const values = isOrdered && !isState ? this.interspersed(kind, known.map(([, atom]) => atom)) : known.map(([, atom]) => atom);
            if (values.length) signatures.push(`one sig ${values.join(', ')} extends ${name} {}`);
            const extra = kind === 'data' ? Math.min(12, this.madeValues('data')) || (isState && known.length ? 0 : 3) : !isState ? isOrdered ? 0 : 3 : known.length ? 0 : 1;
            scopes.push(`${kind !== 'data' && (isState || isOrdered) ? 'exactly ' : ''}${values.length + extra} ${name}`);
            if (!isOrdered) continue;
            const next = this.following(kind), pairs = values.slice(1).map((atom, i) => `${values[i]}->${atom}`);
            facts.push(pairs.length ? `${next} = ${pairs.join(' + ')}` : `no ${next}`);
        }
        return { signatures, facts, scopes };
    }

    /** The values that the axioms name, with others between them, so that the order of all of them is known and Alloy need not look for one. */
    private interspersed(kind: Kind, known: readonly string[]): string[] {
        const sort = this.sort(kind), another = (label: string) => this.symbols.of(`other ${kind} ${label}`, `${sort}_${label}`), words = kind === 'number' ? ['below', 'above'] : ['before', 'after'];
        if (!known.length) return ['a', 'b', 'c', 'd'].map(another);
        const bare = known.map(atom => atom.slice(sort.length + 1)), gap = (i: number, label: string) => known.length < 5 ? [another(label), another(`${label}_${i}`)] : [another(label)];
        return [...gap(2, `${words[0]}_${bare[0]}`), ...known.flatMap((atom, i) => i ? [...gap(2, `between_${bare[i - 1]}_and_${bare[i]}`), atom] : [atom]), ...gap(2, `${words[1]}_${bare.at(-1)}`)];
    }

    /** How many values of datatypes the definitions can put together. */
    private madeValues(kind: 'data' | 'entity'): number {
        const made = this.theory.rules.filter(r => [...walk(r.condition)].some(f => f.op === 'instance' && f.composed && this.schema.kindOfType(f.type) === kind)).length;
        return made * (this.theory.isState ? this.individuals.length : this.scopeOfThings());
    }

    /** How many things a model of an ontology can have, which is enough for any type to have an instance as far as the bounds of the relations say. */
    private scopeOfThings(): number {
        const { schema, theory: { kinds } } = this, sortOf = (type: string) => kinds.find(k => schema.lineageOf(type).has(k)) ?? kinds.find(k => schema.lineageOf(k).has(type)) ?? type;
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
        return this.things.length + Math.min(18, Math.max(10, ...needed.map(n => n + 2)));
    }

    /** The number that a count is, for whatever compares it with the value of an attribute. */
    private numbers(): string[] {
        if (!this.countsNumbers) return [];
        const most = this.things.length + this.schema.slots.length, name = this.sort('number');
        if (BigInt(most) > this.widest) this.widest = BigInt(most);
        const steps = Array.from({ length: most + 1 }, (_, i) => `#s = ${i} => ${this.constant('number', String(i))} else`);
        return [`fun number[s: set univ]: lone ${name} {`, `    ${steps.join(' ')} none`, '}', ''];
    }

    private answers(omitted: Omission[]): string[] {
        return this.theory.queries.flatMap(({ text, variable, condition }, i) => {
            try {
                const set = this.fresh(() => this.setOf(variable, conjuncts(condition)));
                return [`// ${text}`, `fun answer_${i + 1}: set ${this.isWhole(variable) ? 'Int' : this.sort(variable.kind)} { ${set} }`];
            } catch (error) {
                if (!(error instanceof Untranslatable)) throw error;
                omitted.push({ at: { source: `query ${i + 1}`, line: 1, column: 1 }, name: text, reason: error.message });
                return [];
            }
        });
    }

    private projection(vary: readonly string[]): string[] {
        const { schema, fields } = this;
        if (!vary.length) return [
            ...[...schema.classes.keys()].map(name => this.type(name)), ...fields.map(slot => this.field(slot)),
            ...this.hasTypes ? ['types', 'specializes'] : [], ...this.hasFormer ? [this.sortOfFormer()] : []
        ];
        return [...new Set(vary.map(name => {
            if (schema.classes.has(name)) return this.type(name);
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
            return this.field([...slots][0]);
        }))];
    }

    write(title: string): Translation;
    write(title: string, explore: Explore): AlloyExploration;
    write(title: string, explore?: Explore): Translation | AlloyExploration {
        const { isState, kinds } = this.theory, omitted: Omission[] = [];
        // The names of the ontology come before those that are made up here.
        for (const name of this.schema.classes.keys()) this.type(name);
        for (const x of this.individuals) this.atom(x);
        for (const slot of this.fields) this.field(slot);
        const query = explore ? this.theory.queries.find(q => !q.derived) : undefined, holds = query?.holds;
        if (query && !holds) throw new Untranslatable(`“${query.text}” gives values. Enter a formula that is true or false.`);
        const wanted = holds ? this.fresh(() => this.formula(holds)) : truth;
        const projection = explore && this.projection(explore.vary);
        const facts = this.facts(), definitions = this.definitions(omitted), predicates = this.predicates(omitted), conjectures = explore ? [] : this.conjectures(omitted), answers = explore ? [] : this.answers(omitted), typing = this.typing(), types = this.typeFacts(), signatures = this.signatures(), identities = this.identities(), counts = this.numbers();
        const values = this.values(), conditions = predicates.map(p => p.name), following = conjectures.filter(c => !c.isOpen), open = conjectures.filter(c => c.isOpen);
        const block = (heading: string, name: string, lines: readonly string[]) => lines.length ? [`// ${heading}`, `fact ${this.symbols.of(`block ${name}`, name)} {`, ...lines.map(l => `    ${l}`), '}', ''] : [];
        const made = Math.min(12, this.madeValues('entity')), maximum = explore?.maximum ?? (isState ? this.things.length + made : this.scopeOfThings() + Math.min(4, made));
        const most = Math.max(this.things.length, ...this.theory.checks.length ? [1] : [], explore ? maximum : 0), size = this.widest * (isState ? 1n : 4n);
        let bits = 4;
        while (2n ** BigInt(bits - 1) <= size || 2 ** (bits - 1) <= most) bits++;
        const things = `${isState && !made ? 'exactly ' : ''}${maximum} ${this.sort('entity')}`;
        const scope = `for ${isState ? 1 : 4} but ${[things, ...values.scopes, `${isState ? bits : Math.max(bits, 6)} Int`].join(', ')}`;
        const command = (word: string, name: string, body: string) => `${word} ${this.symbols.of(`command ${name}`, name)} { ${body} } ${scope}`;
        const isCounting = !isState && this.fields.some(slot => this.isWhole({ slot }));
        const text = [title, '',
            `// What there is. ${isState ? 'Each type is a set of it, and the conditions below keep the ultimate sortals apart.' : 'Each ultimate sortal has instances of its own, and any other type is a subset.'}`, ...signatures, '',
            ...values.signatures.length ? ['// Values.', ...values.signatures, ''] : [],
            ...block('The order of the values that are named, and what the calculations come to.', 'values', values.facts),
            ...block('Two values with the same attributes are one.', 'identity_of_values', identities),
            ...block('Types as things of their own.', 'types_as_things', types),
            ...block('What the declarations say of types and relations.', 'declarations', typing),
            ...block(isState ? 'The state. What it says of something defined is checked below.' : 'What holds in every state.', 'given', facts),
            ...definitions.length ? ['// Definitions.', ...definitions, ''] : [],
            ...counts,
            '// Conditions, each after the code of the rule that a state without it violates.', ...predicates.flatMap(p => [...p.lines, '']),
            `// ${isState ? 'All of them together.' : 'A situation that the ontology admits.'}`, 'pred valid {', ...conditions.length ? conditions.map(n => `    ${n}`) : [`    ${truth}`], '}', '',
            ...following.length ? ['// What should follow from all of them, and is not one of them.', ...following.flatMap(c => [...c.lines, ''])] : [],
            ...open.length ? ['// What all of them should leave open. One command looks for a situation in which it is true, and another for one in which it is false.', ...open.flatMap(c => [...c.lines, ''])] : [],
            ...answers.length ? ['// Answers.', ...answers, ''] : [],
            ...explore ? [command('run', 'explore', all(['valid', wanted]))] : isState ? [command('run', 'state', truth), command('check', 'everything_holds', 'valid'), ...conditions.map(n => command('check', `${n}_holds`, n))]
                : [command('run', 'example', 'valid'), ...[...this.schema.classes.keys()].filter(() => kinds.length + this.foreign.size).map(c => command('run', `${this.type(c)}_possible`, `valid and some ${this.type(c)}`))],
            // A situation that violates an axiom is no counterexample.
            ...following.map(({ name }) => command('check', `${name}_${isState ? 'holds' : 'follows'}`, `valid implies ${name}`)),
            ...open.flatMap(({ name }) => [command('run', `${name}_can_be_true`, `valid and ${name}`), command('run', `${name}_can_be_false`, `valid and not ${name}`)]), ''].join('\n');
        const translated: Translation = { text, omitted, ...isCounting && { approximated: [{ what: 'numbers' as const, where: `Alloy calculates with whole numbers from -${2 ** (Math.max(bits, 6) - 1)} to ${2 ** (Math.max(bits, 6) - 1) - 1} here`
            + `${this.scale > 1n ? `, each worth 1/${this.scale}` : ''}, so a command misses the situations that need others. Raise the number before "Int" in the command to look further.` }] } };
        if (!explore) return translated;
        const names: Names = {
            type: name => this.type(name), sort: kind => this.sort(kind), field: slot => this.field(slot),
            entities: new Map(this.things.map(name => [name, this.atom(name)])),
            constants: this.constants, orders: new Map([...this.ordered].map(kind => [kind, this.following(kind)])),
            ...this.hasTypes && { levels: { instance: 'types', specializes: 'specializes' } }
        };
        const boundedValues = [...this.sortsInUse].some(kind => kind !== 'entity' && kind !== 'boolean');
        return { ...translated, names, maximum, scale: this.scale, projection: projection!, boundedValues,
            orderedAttributes: this.schema.slots.some(slot => slot.ordered) };
    }
}

export function alloyOf(theory: Theory, title: string): Translation {
    // Whether something is open is a question about all states, and not about one.
    return new Alloy(theory.isState ? theory : { ...theory, conjectures: [...theory.conjectures, ...theory.independences] }).write(title);
}

export function exploreWithAlloy(theory: Theory, options: Explore): AlloyExploration {
    return new Alloy(theory).write('// Bounded exploration of a Tonto ontology.', options);
}
