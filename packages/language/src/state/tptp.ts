import { causeOf, ONE_NATURE, ONE_SORTAL, type Cause } from './causes.js';
import { isWithin } from './commitments.js';
import { completing } from './completeness.js';
import { Contents, labelOf } from './contents.js';
import { Existence } from './existence.js';
import type { Kind } from './expressions.js';
import { inductionsOf } from './induction.js';
import { all as every, alternatives, and, conjuncts, free, freeIn, isVariable, keyOf, mentions, not, number, or, read, renewed, some, substitute, walk, type Comparison, type Formula, type Term, type Variable } from './logic.js';
import { calculate, compareNumbers, fractionOf } from './numbers.js';
import { kindOfTerm } from './quantities.js';
import type { Schema, Slot } from './schema.js';
import type { Single } from './smt.js';
import type { Division } from './sorted.js';
import { PRODUCTS } from './tff.js';
import { contentOf, lacks, plain, Symbols, Untranslatable, type Approximation, type Translation } from './symbols.js';
import { compareTemporal, shiftTemporal, isTemporal } from './temporal.js';
import { kindsOf, sortedThings, type Axiom, type Theory } from './theory.js';

const sorts: Partial<Record<Kind, string>> = { entity: 'thing', number: 'number', string: 'text', boolean: 'truth', date: 'date', time: 'time', datetime: 'moment', data: 'value' };
const calculations: Record<string, string> = { '+': '$sum', '-': '$difference', '*': '$product', '/': '$quotient' };
const comparisons: Partial<Record<Comparison, string>> = { '<': '$less', '<=': '$lesseq', '>': '$greater', '>=': '$greatereq' };

const [truth, falsehood] = ['$true', '$false'];
/** The largest number of things that a search with a list of numbers can count. */
const MOST = 4;
/** The spelling under which a number is a constant. */
const plainNumber = (text?: string) => text === undefined ? '' : fractionOf(text).join('/').replace(/\/1$/, '');
/** A formula as an operand of a connective, a negation or a quantifier. */
const unit = (text: string): string => lacks(text, / (&|\||=>|<=>) /) ? text : `(${text})`;

function all(parts: readonly string[]): string {
    const kept = [...new Set(parts)].filter(p => p !== truth);
    return kept.includes(falsehood) ? falsehood : kept.length === 1 ? kept[0] : kept.length ? kept.map(unit).join(' & ') : truth;
}

function any(parts: readonly string[]): string {
    const kept = [...new Set(parts)].filter(p => p !== falsehood);
    return kept.includes(truth) ? truth : kept.length === 1 ? kept[0] : kept.length ? kept.map(unit).join(' | ') : falsehood;
}

const negated = (text: string): string => text === truth ? falsehood : text === falsehood ? truth : `~ ${lacks(text, / (&|\||=>|<=>|!?=) /) ? text : `(${text})`}`;
const implied = (given: string, then: string): string => given === truth ? then : given === falsehood || then === truth ? truth : then === falsehood ? negated(given) : `${unit(given)} => ${unit(then)}`;
const same = (a: string, b: string): string => a === truth ? b : b === truth ? a : a === falsehood ? negated(b) : b === falsehood ? negated(a) : `${unit(a)} <=> ${unit(b)}`;
/** Every sort has something of it, so what holds regardless of a variable needs no quantifier. */
const quantified = (word: '!' | '?', variables: readonly string[], body: string): string => !variables.length || body === truth || body === falsehood ? body : `${word} [${variables.join(', ')}]: ${unit(body)}`;
/** That some of these names are of one and the same thing. */
const alike = (names: readonly string[]): string[] => names.flatMap((a, i) => names.slice(i + 1).map(b => `${a} = ${b}`));

/** The predicates that put the things of a type in some order. */
interface Row { kind: Kind; type?: string; first: string; next: string; final: string; before: string; lines: string[] }

const capital = (word: string): string => word[0].toUpperCase() + word.slice(1);

/** How many things there are that satisfy a condition, for each value of the variables that it leaves open. */
interface Count { name: string; parameters: readonly Variable[]; variable: Variable; body: Formula }

/** What some amounts add up to, one for each combination of the variables, for each value of the variables that this leaves open. */
interface Total extends Pick<Term & { op: 'sum' }, 'variables' | 'amount' | 'body'> { name: string; parameters: readonly Variable[]; /** Each amount is one, and the function gives a whole number. */ isCount?: boolean }

/** A state with more combinations than this in one sum would make a problem that no prover can read in time. */
const MOST_ADDED = 1000;

/**
 * An ontology, or one state, as axioms in the typed first-order form of TPTP.
 * What there is are individuals of one sort, and each type is a predicate.
 *
 * What an ontology says is an axiom, and nothing else is assumed, so whatever
 * a prover derives holds in every state. The facts of a state determine every
 * extension instead. Its conditions have names, and the conjecture is that
 * they hold.
 */
class Tptp {
    private readonly contents: Contents;
    private readonly schema: Schema;
    /** Words in lower case, which TPTP tells apart from variables by their first letter. */
    private readonly symbols = new Symbols([], word => word[0].toLowerCase() + word.slice(1), word => word);
    private readonly titles = new Symbols([], word => word[0].toLowerCase() + word.slice(1), word => word);
    private readonly declarations = { sort: [] as string[], type: [] as string[], field: [] as string[], entity: [] as string[], value: [] as string[], other: [] as string[] };
    private readonly constants = new Map<Kind, Map<string, string>>();
    private readonly natures = new Map<string, string>();
    private readonly counts: (Count | Total)[] = [];
    /** The orders in which the things of a type are added up, by that type. */
    private readonly rows = new Map<string, Row>();
    private readonly closures: { name: string; slots?: readonly Slot[]; nearer?: string }[] = [];
    /** The statements that say what a function counts. */
    private readonly counters = new Map<string, string>();
    private readonly earlier = new Map<Kind, string>();
    private pairs = new Map<Slot, readonly (readonly [string, string])[]>();
    /** How the variables of the current axiom are written. */
    private written = new Map<Variable, string>();
    private taken = new Symbols([], capital, word => word);

    /** The statement of the axioms or of the ontology that each one here says. */
    private readonly origins = new Map<string, Cause>();
    /** The statements that say what the first thing in each relation and attribute is, and those by which such a thing has at most one value. */
    private readonly owners = new Map<string, string>();
    private readonly limits = new Map<string, string>();

    /**
     * A search for finite models cannot have the rationals. In a problem for one, `order` makes numbers a sort
     * with an order, which says all of it where they are only compared: between any two of them there is room for
     * more. Where the axioms calculate, a list gives the only numbers that there are, with a table for each
     * operation. A result outside the list is one of a few others, which no attribute has as its value.
     * With `real`, there are finitely many things and all numbers, which is for a solver that calculates and finds models.
     */
    constructor(private readonly theory: Theory, private readonly numbers: 'rational' | 'order' | 'real' | readonly string[] = 'rational') {
        this.contents = new Contents(theory);
        this.schema = theory.schema;
        this.pairs = this.contents.pairs();
    }

    // Names. Each is declared as it is given, and what it stands for is said beside it if it reads otherwise.

    private get isFinite(): boolean {
        return this.numbers !== 'rational';
    }

    /** Whether numbers are those of TPTP, with its arithmetic. */
    private get isNumeric(): boolean {
        return this.numbers === 'rational' || this.numbers === 'real';
    }

    private declare(part: keyof Tptp['declarations'], key: string, wanted: string, signature: string, original = wanted): string {
        if (this.symbols.isGiven(key)) return this.symbols.of(key);
        const name = this.symbols.of(key, wanted);
        this.declarations[part].push(`tff(${this.titles.of(`declaration ${key}`, `${name}_decl`)}, type, ${name}: ${signature}).${name === original ? '' : ` % ${original.replace(/\s+/g, ' ')}`}`);
        return name;
    }

    private sort(kind: Kind): string {
        if (kind === 'number' && this.isNumeric) return '$rat';
        const isNew = !this.symbols.isGiven(`sort ${kind}`), name = this.declare('sort', `sort ${kind}`, kind.startsWith('enum ') ? kind.slice(5) : sorts[kind]!, '$tType');
        // A situation with more colors than there are is none.
        if (isNew && this.isFinite) for (const literal of this.literals(kind) ?? []) this.constant(kind, literal);
        return name;
    }

    private beyond(): string {
        return this.declare('value', 'beyond', 'beyond', this.sort('number'));
    }

    /**
     * What stands for the results that a list of numbers leaves out, by how many of the list are smaller, each with
     * the first result there. So a result compares rightly with every listed number. Two in the same place are taken for one, and what
     * is calculated from one of them is a guess. An evaluation finds out.
     */
    private unlisted(): Map<number, { name: string; value: string }> {
        const known = [...this.constants.get('number')?.keys() ?? []].sort(compareNumbers), found = new Map<number, { name: string; value: string }>();
        if (!Array.isArray(this.numbers) || !known.length) return found;
        const add = (value: string) => {
            const place = known.filter(one => compareNumbers(one, value) < 0).length;
            if (known.includes(value) || found.has(place)) return false;
            found.set(place, { value, name: place === known.length ? this.beyond() : this.declare('value', `outside ${place}`, place ? `between_${place}` : 'below', this.sort('number')) });
            return true;
        };
        const size = (value: string) => value.replace(/\D/g, '').length;
        for (let isMore = true; isMore;) {
            const operands = [...known, ...[...found.values()].map(one => one.value)];
            const results = [...this.operations.keys()].flatMap(op => operands.flatMap(a => operands.flatMap(b => calculate(op, a, b) ?? []))).map(plainNumber);
            isMore = [...new Set(results)].sort((a, b) => size(a) - size(b) || compareNumbers(a, b)).map(add).some(Boolean);
        }
        // Counts and what has no result use it too.
        add(calculate('+', known.at(-1)!, '1')!);
        return found;
    }

    private predicate(kinds: readonly Kind[]): string {
        const names = kinds.map(k => this.sort(k));
        return `${names.length > 1 ? `(${names.join(' * ')})` : names[0]} > $o`;
    }

    private type(name: string): string {
        return this.declare('type', `type ${name}`, name, this.predicate([this.schema.classes.has(name) ? 'entity' : 'data']));
    }

    /** A relation, or the relation of things to the values of an attribute. */
    private field(slot: Slot): string {
        const { forward } = slot, { owner, name, relation, target } = forward, wanted = relation ? relation.name ?? `${plain(owner)}_${name ?? target}` : `${plain(owner)}_${name}`;
        return this.declare('field', `slot ${this.schema.slots.indexOf(forward)}`, wanted, this.predicate([this.contents.ownerKind(forward), forward.kind]), relation?.name ?? `${owner}.${name ?? target}`);
    }

    private atom(name: string): string {
        const wanted = this.schema.classes.has(name) ? `${name}_type` : this.schema.isValue(name) ? this.contents.valueLabel(name) : name;
        return this.declare('entity', `entity ${name}`, wanted, this.sort('entity'), this.schema.classes.has(name) ? `the type ${name}` : name);
    }

    private constant(kind: Kind, text: string): string {
        if (kind === 'entity') return this.atom(text);
        if (kind === 'number') {
            if (this.isNumeric) return fractionOf(text).join('/');
            text = plainNumber(text);
        }
        const known = this.constants.get(kind) ?? new Map<string, string>();
        this.constants.set(kind, known);
        if (known.has(text)) return known.get(text)!;
        const content = contentOf(kind, text), sort = this.sort(kind);
        const wanted = kind.startsWith('enum ') || kind === 'boolean' ? text : kind === 'data' ? `${this.contents.datatypeOf(content)}_${known.size + 1}` : `${sort}_${content.trim().slice(0, 30) || 'empty'}`;
        const name = this.declare('value', `value ${kind} ${text}`, wanted, sort, kind === 'boolean' ? text : content);
        known.set(text, name);
        // An enumeration has no other values, so naming one of them names them all.
        for (const literal of this.literals(kind) ?? []) this.constant(kind, literal);
        return name;
    }

    /** Every value of a kind that has few of them. */
    private literals(kind: Kind): string[] | undefined {
        return kind === 'boolean' ? ['true', 'false'] : kind.startsWith('enum ') ? this.schema.enumerations.get(kind.slice(5))!.map(l => `${kind.slice(5)}.${l}`) : undefined;
    }

    private nature(nature: string): string {
        this.natures.set(nature, nature);
        return this.declare('type', `nature ${nature}`, plain(nature), this.predicate(['entity']), nature);
    }

    private instanceOf(): string {
        return this.declare('field', 'instance of', 'instance_of', this.predicate(['entity', 'entity']), 'instance_of');
    }

    private specializes(): string {
        return this.declare('field', 'specializes', 'specializes', this.predicate(['entity', 'entity']));
    }

    private nameOf(v: Variable): string {
        const known = this.written.get(v);
        if (known) return known;
        const name = this.taken.of(String(v.id), v.name);
        this.written.set(v, name);
        return name;
    }

    private bound(v: Variable, name = this.nameOf(v)): string {
        return `${name}: ${this.sort(v.kind)}`;
    }

    /** Start an axiom, whose variables have nothing to do with those of another. */
    private fresh<T>(make: () => T): T {
        this.written = new Map();
        this.taken = new Symbols([], capital, word => word);
        return make();
    }

    // Terms and formulas.

    private term(t: Term, isWhole = false): string {
        switch (t.op) {
            case 'variable': return this.nameOf(t.variable);
            case 'entity': return this.atom(t.name);
            case 'value': return isWhole ? t.text : this.constant(t.kind, t.text);
            case 'count': return isWhole || this.isFinite ? this.count(t) : `$to_rat(${this.count(t)})`;
            case 'sum': return this.total(t);
            case 'arithmetic':
                if (t.operator === '*' && t.args.every(arg => arg.op !== 'value')) this.isMultiplying = true;
                return `${this.operation(t.operator)}(${t.args.map(arg => this.term(arg)).join(', ')})`;
        }
    }

    private operation(operator: string): string {
        if (this.isNumeric) return calculations[operator];
        if (this.numbers === 'order') throw new Untranslatable('it calculates');
        const number = this.sort('number'), name = this.declare('other', `operation ${operator}`, calculations[operator].slice(1), `(${number} * ${number}) > ${number}`);
        this.operations.set(operator, name);
        return name;
    }

    private readonly operations = new Map<string, string>();

    private formula(f: Formula): string {
        switch (f.op) {
            case 'and': return all(this.settled(f.args).map(g => this.formula(g)));
            case 'or': {
                // Everything has one of the natures that there are.
                const natures = f.args.filter(g => g.op === 'nature').length;
                return natures === 12 ? truth : any(f.args.map(g => this.formula(g)));
            }
            case 'not': return f.arg.op === 'compare' && f.arg.operator === '=' ? this.compared('!=', f.arg.left, f.arg.right) : negated(this.formula(f.arg));
            case 'implies': return implied(this.formula(f.args[0]), this.formula(f.args[1]));
            case 'iff': return same(this.formula(f.args[0]), this.formula(f.args[1]));
            case 'some': {
                // Whatever is there for one part of a conjunction can be named with the others.
                const variables: Variable[] = [], parts: Formula[] = [], open = (g: Formula) => {
                    if (g.op === 'some' && !variables.includes(g.variable)) { variables.push(g.variable); conjuncts(g.body).forEach(open); } else parts.push(g);
                };
                open(f);
                return this.isFinite ? this.once(variables, parts) : quantified('?', variables.map(v => this.bound(v)), this.formula(and(...parts)));
            }
            case 'all': return this.each([f.variable], f.args[0], f.args[1]);
            case 'compare': return this.compared(f.operator, f.left, f.right);
            case 'link': return `${this.field(f.slot)}(${this.term(f.left)}, ${this.term(f.right)})`;
            // Any value of the sort is one of a built-in datatype or of an enumeration.
            case 'instance': return this.schema.classes.has(f.type) || this.schema.isStructured(f.type) ? `${this.type(f.type)}(${this.term(f.of)})` : truth;
            case 'nature': return `${this.nature(f.nature)}(${this.term(f.of)})`;
            case 'classified': return `${f.repeated ? this.closure() : this.instanceOf()}(${this.term(f.of)}, ${this.term(f.type)})`;
            case 'specializes': return `${this.specializes()}(${this.term(f.specific)}, ${this.term(f.general)})`;
            case 'reach': return `${this.closure(f.slots)}(${this.term(f.left)}, ${this.term(f.right)})`;
        }
    }

    /**
     * That there are such values, where one that is read twice, as the size in
     * "size * 2 <= 3 - size", is one variable. A search tries every combination
     * of values for the variables of a formula.
     */
    private once(variables: readonly Variable[], parts: readonly Formula[]): string {
        const first = new Map<string, Variable>();
        for (const part of parts) if (part.op === 'link' && part.slot.bounds.upper === 1 && part.right.op === 'variable' && variables.includes(part.right.variable)) {
            const { slot, left, right: { variable } } = part, key = `${this.schema.slots.indexOf(slot)} ${keyOf(left)}`, known = first.get(key);
            if (known && known !== variable) return this.once(variables.filter(v => v !== variable), parts.map(p => substitute(p, variable, read(known))));
            first.set(key, variable);
        }
        return quantified('?', variables.map(v => this.bound(v)), this.formula(and(...parts)));
    }

    /** Where an attribute of a value has exactly one value, that this is the one leaves no other to exclude. */
    private settled(parts: readonly Formula[]): readonly Formula[] {
        const implied = new Set<string>(), found = parts.map(f => {
            if (f.op !== 'all' || f.args[0].op !== 'link' || !isVariable(f.args[0].right, f.variable)) return f;
            const [has, given] = f.args, { relation, owner, bounds } = f.args[0].slot, back = conjuncts(every(f.variable, given, has)).map(g => keyOf(g));
            if (relation || !this.schema.isStructured(owner) || bounds.lower !== 1 || bounds.upper !== 1 || !back.every(key => parts.some(g => keyOf(g) === key))) return f;
            for (const key of back) implied.add(key);
            return some(f.variable, and(has, given));
        });
        return found.filter((f, i) => f !== parts[i] || !implied.has(keyOf(f)));
    }

    /** What holds for all values of some variables, with every condition on them before the one arrow. */
    private each(variables: readonly Variable[], domain: Formula, body: Formula): string {
        const bound = [...variables], given = [domain];
        while (body.op === 'all' || body.op === 'implies') {
            if (body.op === 'all') bound.push(body.variable);
            given.push(body.args[0]);
            body = body.args[1];
        }
        const names = bound.map(v => this.bound(v));
        return quantified('!', names, implied(this.formula(and(...given)), this.formula(body)));
    }

    private compared(operator: Comparison, left: Term, right: Term): string {
        const kind = kindOfTerm(left);
        if (kind === 'number') {
            for (const [own, other, isTurned] of [[left, right, false], [right, left, true]] as const) {
                if (own.op !== 'count' || other.op !== 'value') continue;
                const text = this.counted(isTurned ? operator.replace(/[<>]/, c => c === '<' ? '>' : '<') as Comparison : operator, own, fractionOf(other.text));
                if (text) return text;
            }
        }
        const isWhole = kind === 'number' && !this.isFinite && [left, right].some(t => t.op === 'count') && [left, right].every(t => t.op === 'count' || t.op === 'value' && /^-?\d+$/.test(t.text));
        const [a, b] = [left, right].map(t => this.term(t, isWhole));
        if (operator === '=' || operator === '!=') return a === b ? operator === '=' ? truth : falsehood : `${a} ${operator} ${b}`;
        if (kind === 'number' && this.isNumeric) return `${comparisons[operator]}(${a}, ${b})`;
        const before = this.before(kind);
        // Of two values one is the earlier, unless they are the same.
        return { '<': `${before}(${a}, ${b})`, '>': `${before}(${b}, ${a})`, '<=': `~ ${before}(${b}, ${a})`, '>=': `~ ${before}(${a}, ${b})` }[operator];
    }

    private before(kind: Kind): string {
        const name = this.declare('field', `order ${kind}`, `earlier_${this.sort(kind)}`, this.predicate([kind, kind]));
        this.earlier.set(kind, name);
        return name;
    }

    // Counting.

    /** A comparison of a count with a small number, which some variables can say. */
    private counted(operator: Comparison, { variable, body }: Term & { op: 'count' }, [top, bottom]: readonly [bigint, bigint]): string | undefined {
        const isFraction = bottom !== 1n, floor = Number(top < 0n && isFraction ? top / bottom - 1n : top / bottom);
        if (isFraction && (operator === '=' || operator === '!=')) return operator === '=' ? falsehood : truth;
        // With at least `n`, or with at most `n`, of them.
        const least = operator === '>' || isFraction && operator === '>=' ? floor + 1 : floor, most = operator === '<' && !isFraction ? floor - 1 : floor;
        const needed = operator.startsWith('>') ? least : most + 1;
        // Each variable is compared with every other one. In a state, adding up is simpler from four on.
        if (needed > (this.theory.isState ? 3 : 8)) return undefined;
        const names = (n: number) => Array.from({ length: n }, () => this.taken.of(`copy ${this.copies++}`, variable.name));
        const says = (name: string) => {
            this.written.set(variable, name);
            const text = this.formula(body);
            this.written.delete(variable);
            return text;
        };
        const apart = (own: readonly string[]) => alike(own).map(text => text.replace(' = ', ' != ')), bound = (own: readonly string[]) => own.map(name => this.bound(variable, name));
        if (operator.startsWith('>')) {
            const own = names(Math.max(least, 0));
            return quantified('?', bound(own), all([...own.map(says), ...apart(own)]));
        }
        if (most < 0) return operator === '!=' ? truth : falsehood;
        if (operator.startsWith('<')) {
            const own = names(most + 1);
            return quantified('!', bound(own), implied(all(own.map(says)), any(alike(own))));
        }
        const own = names(most), [other] = names(1), only = quantified('!', bound([other]), implied(says(other), any(own.map(name => `${other} = ${name}`))));
        const exactly = quantified('?', bound(own), all([...own.map(says), ...apart(own), only]));
        return operator === '=' ? exactly : negated(exactly);
    }

    private copies = 0;

    /** A number of things as a function of whatever it depends on. */
    private count({ variable, body }: Term & { op: 'count' }): string {
        if (this.numbers === 'order') throw new Untranslatable('it calculates');
        const parameters = [...free(body)].filter(v => v !== variable), key = `count ${parameters.map(p => p.kind).join()} ${keyOf(body, [...parameters, variable])}`, isNew = !this.symbols.isGiven(key);
        const name = this.declare('other', key, `number_of_${variable.name}`, `${this.domainOf(parameters)}${this.isFinite ? this.sort('number') : '$int'}`);
        if (isNew) this.counts.push({ name, parameters, variable, body });
        return this.applied(name, parameters.map(p => this.nameOf(p)));
    }

    /** A sum as a function of whatever it depends on. */
    private total({ variables, amount, body }: Term & { op: 'sum' }): string {
        if (this.numbers === 'order') throw new Untranslatable('it calculates');
        const own = [...variables, amount], parameters = [...free(body)].filter(v => !own.includes(v)), key = `sum ${parameters.map(p => p.kind).join()} ${keyOf(body, [...parameters, ...own])}`, isNew = !this.symbols.isGiven(key);
        const name = this.declare('other', key, `sum_of_${amount.name}`, `${this.domainOf(parameters)}${this.sort('number')}`);
        if (isNew) this.counts.push({ name, parameters, variables, amount, body });
        return this.applied(name, parameters.map(p => this.nameOf(p)));
    }

    private domainOf(parameters: readonly Variable[]): string {
        const names = parameters.map(p => this.sort(p.kind));
        return names.length ? `${names.length > 1 ? `(${names.join(' * ')})` : names[0]} > ` : '';
    }

    private applied(name: string, args: readonly string[]): string {
        return args.length ? `${name}(${args.join(', ')})` : name;
    }

    /** What in a state could satisfy a condition, as far as the facts tell. */
    private candidates(v: Variable, body: Formula): readonly string[] | undefined {
        const { schema, contents: { things }, theory: { population, rules } } = this, found: (readonly string[])[] = [];
        const selected = (head: string | Slot, i: number) => {
            const rule = rules.find(r => r.head === head), values = rule && this.candidates(rule.variables[i], and(rule.domain, rule.condition));
            if (values) found.push(values);
            return !!rule;
        };
        for (const f of conjuncts(body)) {
            if (f.op === 'some') {
                const values = this.candidates(v, f.body);
                if (values) found.push(values);
            }
            if (f.op === 'link') for (const [i, end] of [f.left, f.right].entries()) if (isVariable(end, v) && !selected(f.slot, i)) found.push([...new Set(this.pairs.get(f.slot)!.map(pair => pair[i]))]);
            if (f.op === 'instance' && isVariable(f.of, v) && schema.classes.has(f.type) && !selected(f.type, 0)) found.push(things.filter(x => population.has(x, f.type)));
            if (f.op === 'compare' && f.operator === '=') for (const [end, other] of [[f.left, f.right], [f.right, f.left]]) if (isVariable(end, v) && other.op === 'value') found.push([other.text]);
            if (f.op !== 'or') continue;
            const each = f.args.map(g => this.candidates(v, g));
            if (each.every(c => c)) found.push([...new Set(each.flatMap(c => c!))]);
        }
        const every = v.kind === 'entity' ? things : this.literals(v.kind);
        return [...found, ...every ? [every] : []].sort((a, b) => a.length - b.length)[0];
    }

    /** What makes each count the number of things that it counts. */
    private counting(): string[] {
        const lines: string[] = [];
        for (const count of this.counts) {
            if ('amount' in count) {
                lines.push(...this.isFinite ? this.addedInRow(count) : this.theory.isState && this.added(count) || this.addedUp(count));
                continue;
            }
            const { name, parameters, variable, body } = count, add = (label: string, make: () => string) => {
                lines.push(this.statement(`${name}_${label}`, 'axiom', this.fresh(make)));
                this.counters.set(this.latest, name);
            };
            const values = this.theory.isState ? this.candidates(variable, body) : undefined, own = () => parameters.map(p => this.nameOf(p)), bound = () => parameters.map(p => this.bound(p));
            if (this.isFinite) {
                const count: Term & { op: 'count' } = { op: 'count', variable, body }, says = (value: string) => `${this.applied(name, own())} = ${value}`;
                for (let n = 0; n <= MOST; n++) add(`is_${n}`, () => quantified('!', bound(), implied(this.counted('=', count, [BigInt(n), 1n])!, says(this.constant('number', String(n))))));
                add('is_more', () => quantified('!', bound(), implied(this.counted('>', count, [BigInt(MOST), 1n])!, this.isNumeric ? `$greater(${this.applied(name, own())}, ${MOST}/1)` : says(this.beyond()))));
                continue;
            }
            if (values) {
                const share = this.declare('other', `share ${name}`, `${name}_share`, `${this.domainOf([...parameters, variable])}$int`);
                if (values.length) add('share', () => {
                    const text = this.applied(share, [...own(), this.nameOf(variable)]), holds = this.formula(body);
                    return quantified('!', [...bound(), this.bound(variable)], all([implied(holds, `${text} = 1`), implied(negated(holds), `${text} = 0`)]));
                });
                add('sum', () => {
                    const shares = values.map(value => this.applied(share, [...own(), this.constant(variable.kind, value)]));
                    return quantified('!', bound(), `${this.applied(name, own())} = ${shares.length ? shares.reduceRight((sum, one) => `$sum(${one}, ${sum})`) : '0'}`);
                });
                continue;
            }
            // They can be numbered from one to that many, each with a number of its own and each number for one of them.
            const index = this.declare('other', `index ${name}`, `${name}_index`, `${this.domainOf([...parameters, variable])}$int`);
            const says = (v: string) => { this.written.set(variable, v); return this.formula(body); }, at = (v: string) => this.applied(index, [...own(), v]), [a, b, n] = ['A', 'B', 'N'];
            const total = () => this.applied(name, own()), of = (v: string) => this.bound(variable, v);
            const start = () => { for (const taken of [a, b, n]) this.taken.of(`own ${taken}`, taken); };
            const one: Variable = { id: -1 - this.copies++, name: 'one', kind: 'number' };
            lines.push(...this.beside({ name, parameters, variables: [variable], amount: one, body: and(body, { op: 'compare', operator: '=', left: read(one), right: number(1) }), isCount: true }));
            add('numbered', () => {
                start();
                return quantified('!', bound(), all([`$lesseq(0, ${total()})`, quantified('!', [of(a)], implied(says(a), `$lesseq(1, ${at(a)}) & $lesseq(${at(a)}, ${total()})`))]));
            });
            add('distinguished', () => { start(); return quantified('!', [...bound(), of(a), of(b)], implied(all([says(a), says(b), `${at(a)} = ${at(b)}`]), `${a} = ${b}`)); });
            add('reached', () => { start(); return quantified('!', [...bound(), `${n}: $int`], implied(`$lesseq(1, ${n}) & $lesseq(${n}, ${total()})`, quantified('?', [of(a)], all([says(a), `${at(a)} = ${n}`])))); });
        }
        return lines;
    }

    // Adding up.

    /** In a state, each combination that there can be has a share in the sum, which is nothing if it is not one of those that count. Nothing lists the values that are calculated. */
    private added({ name, parameters, variables, amount, body }: Total): string[] | undefined {
        const lists = variables.map(v => this.candidates(v, body)), size = lists.reduce((all, list) => all * (list?.length ?? Infinity), 1);
        if (size > MOST_ADDED) return undefined;
        const share = this.declare('other', `share ${name}`, `${name}_share`, `${this.domainOf([...parameters, ...variables])}${this.sort('number')}`), zero = this.constant('number', '0');
        const add = (label: string, make: () => string) => this.statement(`${name}_${label}`, 'axiom', this.fresh(make)), all = [...parameters, ...variables], own = (v: Variable) => this.nameOf(v), bound = (vs: readonly Variable[]) => vs.map(v => this.bound(v));
        const combinations = lists.reduce<string[][]>((all, list, i) => all.flatMap(one => list!.map(value => [...one, this.constant(variables[i].kind, value)])), [[]]);
        return [...size ? [
            add('share', () => quantified('!', bound([...all, amount]), implied(this.formula(body), `${this.applied(share, all.map(own))} = ${own(amount)}`))),
            add('no_share', () => quantified('!', bound(all), implied(negated(this.formula(some(amount, body))), `${this.applied(share, all.map(own))} = ${zero}`)))
        ] : [], add('sum', () => {
            const shares = combinations.map(one => this.applied(share, [...parameters.map(own), ...one]));
            return quantified('!', bound(parameters), `${this.applied(name, parameters.map(own))} = ${shares.length ? shares.reduceRight((sum, one) => `$sum(${one}, ${sum})`) : zero}`);
        })];
    }

    /**
     * What a proof about sums needs to know. First-order logic has no way to say what a sum is, so this lists what follows:
     * what it is of up to two amounts, that none of them nor two together exceed it if none is negative, and which of two sums is the greater one.
     */
    private addedUp(total: Total): string[] {
        const { name, parameters, variables, amount, body } = total, zero = number(0), known = { op: 'variable', variable: { ...amount, id: -1 - this.copies++, name: 'total' } } as const;
        this.isAdding = true;
        /** The combinations, each with variables of its own. */
        const another = () => {
            const own = new Map([...variables, amount].map(v => [v, { ...v, id: -1 - this.copies++ }])), at = (v: Variable) => own.get(v)!;
            return { variables: variables.map(at), amount: read(at(amount)), all: [...own.values()], holds: renewed(body, new Map([...own].map(([v, w]) => [v, read(w)])), like => ({ ...like, id: -1 - this.copies++ })) };
        };
        type One = ReturnType<typeof another>;
        const alike = (a: One, b: One) => and(...a.variables.map((v, i) => compared('=', read(v), read(b.variables[i])))), compared = (operator: Comparison, left: Term, right: Term): Formula => ({ op: 'compare', operator, left, right });
        const each = (one: One, then: Formula) => one.all.reduceRight((inner, v, i): Formula => every(v, i === one.all.length - 1 ? one.holds : and(), inner), then), exists = (one: One) => one.all.reduceRight((inner, v) => some(v, inner), one.holds);
        const add = (label: string, make: () => Formula) => this.statement(`${name}_${label}`, 'axiom', this.fresh(() => {
            // The function is written for the variable that stands for it.
            this.written.set(known.variable, this.applied(name, parameters.map(p => this.nameOf(p))));
            const made = make(), given = made.op === 'implies' ? implied(this.formula(made.args[0]), this.formula(made.args[1])) : this.formula(made);
            return quantified('!', parameters.map(p => this.bound(p)), given);
        }));
        const plus = (a: Term, b: Term): Term => ({ op: 'arithmetic', operator: '+', args: [a, b] }), [a, b, c] = [another(), another(), another()], isSingle = !variables.length;
        const lines = [
            add('of_none', () => ({ op: 'implies', args: [not(exists(a)), compared('=', known, zero)] })),
            add('of_one', () => each(a, isSingle ? compared('=', known, a.amount) : { op: 'implies', args: [each(b, alike(a, b)), compared('=', known, a.amount)] })),
            ...isSingle ? [] : [add('of_two', () => each(a, each(b, { op: 'implies', args: [and(not(alike(a, b)), each(c, or(alike(a, c), alike(b, c)))), compared('=', known, plus(a.amount, b.amount))] }))),
                add('of_positive', () => ({ op: 'implies', args: [each(a, compared('>=', a.amount, zero)), and(compared('>=', known, zero), each(b, compared('>=', known, b.amount)), each(b, each(c, { op: 'implies', args: [not(alike(b, c)), compared('>=', known, plus(b.amount, c.amount))] })))] })),
                add('of_negative', () => ({ op: 'implies', args: [each(a, compared('<=', a.amount, zero)), compared('<=', known, zero)] }))]
        ];
        return [...lines, ...isSingle ? [] : this.beside(total)];
    }

    /** Which of two sums is the greater one, or of a sum and a number of things, if both are about the same things. */
    private beside(total: Total): string[] {
        const lines: string[] = [], zero = number(0), compared = (operator: Comparison, left: Term, right: Term): Formula => ({ op: 'compare', operator, left, right });
        for (const other of this.totals) for (const [less, more] of [[total, other], [other, total]] as const) {
            if (total.isCount && other.isCount || less.parameters.map(p => p.kind).join() !== more.parameters.map(p => p.kind).join() || less.variables.map(v => v.kind).join() !== more.variables.map(v => v.kind).join()) continue;
            lines.push(this.statement(`${less.name}_up_to_${more.name}`, 'axiom', this.fresh(() => {
                const same = new Map([...less.parameters, ...less.variables].map((v, i) => [[...more.parameters, ...more.variables][i], read(v)])), beside = renewed(more.body, same, like => ({ ...like, id: -1 - this.copies++ }));
                const own = less.amount, theirs = more.amount;
                const at = (t: Total) => { const text = this.applied(t.name, less.parameters.map(p => this.nameOf(p))); return t.isCount ? `$to_rat(${text})` : text; };
                const upTo = [...less.variables, own].reduceRight((inner, v, i, all): Formula => every(v, i === all.length - 1 ? less.body : and(), inner), some(theirs, and(beside, compared('<=', read(own), read(theirs)))));
                const rest = [...less.variables, theirs].reduceRight((inner, v, i, all): Formula => every(v, i === all.length - 1 ? beside : and(), inner), or(compared('>=', read(theirs), zero), some(own, less.body)));
                return quantified('!', less.parameters.map(p => this.bound(p)), implied(this.formula(and(upTo, rest)), `$lesseq(${at(less)}, ${at(more)})`));
            })));
        }
        this.totals.push(total);
        return lines;
    }

    private readonly totals: Total[] = [];
    private isAdding = false;
    private isMultiplying = false;

    /** What the arithmetic of a prover does not know of the product of two unknown numbers. */
    private multiplying(): string[] {
        if (!this.isMultiplying || this.isFinite || this.theory.isState) return [];
        return Object.entries(PRODUCTS).map(([word, text]) => this.statement(`product_${word}`, 'axiom', text));
    }

    /**
     * Among finitely many things the sum is found by going through them in some order, whatever that is, and adding
     * the share of each. With several variables, the share of something in the first is the sum over the others.
     */
    private addedInRow({ name, parameters, variables, amount, body }: Total): string[] {
        const lines: string[] = [], sum = this.operation('+'), zero = this.constant('number', '0');
        const add = (label: string, of: string, make: () => string) => {
            const text = this.fresh(make);
            if (text === truth) return;
            lines.push(this.statement(label, 'axiom', text));
            this.counters.set(this.latest, of);
        };
        const shares = [name, ...variables.map((_, i) => this.declare('other', `share ${i} ${name}`, `${name}_${i === variables.length - 1 ? 'share' : `share_${i + 1}`}`, `${this.domainOf([...parameters, ...variables.slice(0, i + 1)])}${this.sort('number')}`))];
        const at = (of: string, vs: readonly Variable[]) => this.applied(of, vs.map(v => this.nameOf(v))), bound = (vs: readonly Variable[]) => vs.map(v => this.bound(v)), all = [...parameters, ...variables], last = shares.at(-1)!;
        add(`${last}_is_amount`, last, () => quantified('!', bound([...all, amount]), implied(this.formula(body), `${at(last, all)} = ${this.nameOf(amount)}`)));
        add(`${last}_is_nothing`, last, () => quantified('!', bound(all), implied(negated(this.formula(some(amount, body))), `${at(last, all)} = ${zero}`)));
        for (const [i, variable] of variables.entries()) {
            const outer = all.slice(0, parameters.length + i), own = [...outer, variable], before: Variable = { ...variable, id: -1 - this.copies++ }, { first, next, final, holds } = this.row(variable, body);
            const run = this.declare('other', `run ${i} ${name}`, `${shares[i]}_up_to`, `${this.domainOf(own)}${this.sort('number')}`), share = shares[i + 1];
            add(`${run}_first`, run, () => quantified('!', bound(own), implied(`${first}(${this.nameOf(variable)})`, `${at(run, own)} = ${at(share, own)}`)));
            add(`${run}_next`, run, () => quantified('!', bound([...own, before]), implied(`${next}(${this.nameOf(before)}, ${this.nameOf(variable)})`, `${at(run, own)} = ${sum}(${at(run, [...outer, before])}, ${at(share, own)})`)));
            add(`${shares[i]}_is_last`, shares[i], () => quantified('!', bound(own), implied(`${final}(${this.nameOf(variable)})`, `${at(shares[i], outer)} = ${at(run, own)}`)));
            add(`${shares[i]}_is_none`, shares[i], () => quantified('!', bound(outer), implied(negated(quantified('?', [this.bound(variable)], holds(this.nameOf(variable)))), `${at(shares[i], outer)} = ${zero}`)));
        }
        return lines;
    }

    /** Things of a type, or the values of a kind, one after the other. Which comes first does not matter, as long as each has its place. */
    private row(variable: Variable, body: Formula): Row & { holds(x: string): string } {
        const { kind } = variable, type = kind !== 'entity' ? undefined : conjuncts(body).flatMap(f => f.op === 'instance' && isVariable(f.of, variable) ? [f.type] : f.op === 'link' && isVariable(f.right, variable) ? [f.slot.target] : f.op === 'link' && isVariable(f.left, variable) ? [f.slot.owner] : [])
            .find(name => this.schema.classes.has(name)), key = type ?? (kind === 'entity' ? '' : `kind ${kind}`), holds = (x: string) => type ? `${this.type(type)}(${x})` : truth, known = this.rows.get(key);
        if (known) return { ...known, holds };
        const thing = this.sort(kind), name = type ? this.type(type) : kind === 'entity' ? 'things' : thing, one = this.predicate([kind]), two = this.predicate([kind, kind]), isOrdered = kind === 'number' || isTemporal(kind);
        const [first, next, final] = [['first', one], ['next', two], ['last', one]].map(([word, of]) => this.declare('other', `row ${word} ${key}`, `${word}_of_${name}`, of));
        // Nothing goes through all numbers, one after the other.
        if (kind === 'number' && this.isNumeric) throw new Untranslatable('it adds for each of some numbers');
        // Numbers and dates have an order already.
        const before = isOrdered ? this.before(kind) : this.declare('other', `row before ${key}`, `before_of_${name}`, two);
        const made: Row = { kind, type, first, next, final, before, lines: [] }, add = (label: string, text: string) => made.lines.push(this.statement(`${label}_${name}`, 'axiom', text)), [x, y, z] = ['X', 'Y', 'Z'].map(v => `${v}: ${thing}`);
        const both = all([holds('X'), holds('Y')]), is = (label: string, own: string, says: string) => add(label, quantified('!', own.includes('Y') ? [x, y] : [x], same(own, says)));
        if (!isOrdered) {
            if (type) add('ends_of', quantified('!', [x, y], implied(`${before}(X, Y)`, both)));
            add('order_of', quantified('!', [x, y, z], implied(`${before}(X, Y) & ${before}(Y, Z)`, `${before}(X, Z)`)));
            add('strict_order_of', quantified('!', [x], `~ ${before}(X, X)`));
            add('total_order_of', quantified('!', [x, y], implied(both, any([`${before}(X, Y)`, 'X = Y', `${before}(Y, X)`]))));
        }
        is('beginning_of', `${first}(X)`, all([holds('X'), quantified('!', [y], `~ ${before}(Y, X)`)]));
        is('end_of', `${final}(X)`, all([holds('X'), quantified('!', [y], `~ ${before}(X, Y)`)]));
        is('step_of', `${next}(X, Y)`, all([`${before}(X, Y)`, quantified('!', [z], `~ (${before}(X, Z) & ${before}(Z, Y))`)]));
        this.rows.set(key, made);
        return { ...made, holds };
    }

    // Closures.

    /** One or more steps through some links, or from something to a type that it instantiates if there are none. */
    private closure(slots?: readonly Slot[]): string {
        const key = `closure ${slots?.map(s => this.schema.slots.indexOf(s)).join() ?? 'types'}`, isNew = !this.symbols.isGiven(key), kind: Kind = slots ? this.contents.ownerKind(slots[0]) : 'entity';
        const wanted = slots ? slots.length === 1 && slots[0] === slots[0].forward ? `${this.field(slots[0])}_plus` : 'reaches' : `${this.instanceOf()}_plus`;
        const name = this.declare('other', key, wanted, this.predicate([kind, kind]));
        if (isNew) this.closures.push({ name, slots });
        return name;
    }

    private closing(inductions: ReadonlyMap<string, readonly string[]>): string[] {
        const { isState } = this.theory, lines: string[] = [];
        for (const closure of this.closures) {
            const { name, slots } = closure, kind = slots ? this.contents.ownerKind(slots[0]) : 'entity', sort = this.sort(kind), [x, y, z] = ['X', 'Y', 'Z'], both = [`${x}: ${sort}`, `${y}: ${sort}`], middle = `${z}: ${sort}`;
            const step = (a: string, b: string) => slots ? any(slots.map(s => `${this.field(s)}(${s === s.forward ? `${a}, ${b}` : `${b}, ${a}`})`)) : `${this.instanceOf()}(${a}, ${b})`;
            const add = (label: string, text: string) => lines.push(this.statement(`${name}_${label}`, 'axiom', text));
            if (!isState) {
                add('step', quantified('!', both, implied(step(x, y), `${name}(${x}, ${y})`)));
                add('path', quantified('!', [...both, middle], implied(`${name}(${x}, ${y}) & ${name}(${y}, ${z})`, `${name}(${x}, ${z})`)));
                // Where nothing but a cycle is excluded, it does not matter which other pairs there are.
                if (!this.isFollowed(slots)) continue;
                // That nothing is a part of itself is said of all kinds of parts together, and holds for the paths of one kind only as these are among the others.
                if (slots && !this.isFinite) for (const { name: wider, slots: others } of this.closures) if (others && wider !== name) for (const isTurned of [false, true]) {
                    if (!slots.every(s => others.some(t => { const own = isTurned ? s.inverse : s; return own && (own === t || isWithin(own, t)); }))) continue;
                    add(`in_${wider}`, quantified('!', both, implied(`${name}(${x}, ${y})`, `${wider}(${isTurned ? `${y}, ${x}` : `${x}, ${y}`})`)));
                    break;
                }
                for (const text of inductions.get(name) ?? []) add('induction', text);
                if (this.isFinite) {
                    // Each step comes nearer to the end. Among finitely many things that cannot go on forever, so the path arrives.
                    const nearer = this.declare('other', `nearer ${name}`, `${name}_nearer`, this.predicate([kind, kind, kind])), last = `W: ${sort}`;
                    closure.nearer = nearer;
                    add('nearer_irreflexive', quantified('!', both, `~ ${nearer}(${y}, ${x}, ${x})`));
                    add('nearer_transitive', quantified('!', [...both, middle, last], implied(`${nearer}(${y}, ${x}, ${z}) & ${nearer}(${y}, ${z}, W)`, `${nearer}(${y}, ${x}, W)`)));
                    add('arrives', quantified('!', both, implied(`${name}(${x}, ${y})`, any([step(x, y), quantified('?', [middle], all([step(x, z), `${name}(${z}, ${y})`, `${nearer}(${y}, ${z}, ${x})`]))]))));
                    continue;
                }
                this.isApproximated = true;
                add('first', quantified('!', both, implied(`${name}(${x}, ${y})`, any([step(x, y), quantified('?', [middle], all([step(x, z), `${name}(${z}, ${y})`]))]))));
                add('last', quantified('!', both, implied(`${name}(${x}, ${y})`, any([step(x, y), quantified('?', [middle], all([`${name}(${x}, ${z})`, step(z, y)]))]))));
                continue;
            }
            if (slots?.every(s => !this.contents.defined.has(s.forward))) {
                const links = new Map<string, Set<string>>();
                for (const s of slots) for (const [a, b] of this.pairs.get(s.forward)!) {
                    const [from, to] = s === s.forward ? [a, b] : [b, a];
                    links.set(from, (links.get(from) ?? new Set()).add(to));
                }
                const rows = [...links.keys()].flatMap(from => {
                    const reached = new Set<string>(), next = [...links.get(from)!];
                    for (let to = next.pop(); to !== undefined; to = next.pop()) if (!reached.has(to)) { reached.add(to); next.push(...links.get(to) ?? []); }
                    return [...reached].map(to => [from, to]);
                });
                lines.push(this.extension(name, [kind, kind], rows));
                continue;
            }
            // Each predicate takes paths of twice the length of the one before. None is longer than there are things.
            let last = step, reached = 1;
            for (let i = 1; reached < this.contents.things.length; i++, reached *= 2) {
                const part = this.declare('other', `${name} ${i}`, `${name}_${reached * 2}`, this.predicate([kind, kind])), before = last;
                add(`up_to_${reached * 2}`, quantified('!', both, same(`${part}(${x}, ${y})`, any([before(x, y), quantified('?', [middle], all([before(x, z), before(z, y)]))]))));
                last = (a, b) => `${part}(${a}, ${b})`;
            }
            add('definition', quantified('!', both, same(`${name}(${x}, ${y})`, last(x, y))));
        }
        return lines;
    }

    private isApproximated = false;

    private approximations(): Approximation[] {
        return [...this.isApproximated ? [{ what: 'closures' as const, where: 'Paths of any length, as in `parent+`, are described by what follows from them. What a prover derives holds, but a situation that it finds as a counterexample may have a path that never arrives.' }] : [],
            ...this.isAdding ? [{ what: 'sums' as const, where: 'Sums are described by what follows from them. What a prover derives holds, but it may not find a proof about a sum of more than two amounts, and a situation that it finds as a counterexample may have another sum.' }] : []];
    }

    /** What a proof about paths needs to know of them. A search for a situation has the paths themselves. */
    private inductions(): Map<string, string[]> {
        const { checks, conjectures, queries, isState } = this.theory, found = new Map<string, string[]>();
        if (isState || this.isFinite) return found;
        const asked = queries.flatMap(({ holds }) => holds ? [{ variables: [], domain: and(), condition: holds }] : []);
        for (const { name, slots } of this.closures) if (slots && this.isFollowed(slots)) {
            found.set(name, inductionsOf([...conjectures, ...asked, ...checks], slots).map(f => this.fresh(() => this.formula(f))));
        }
        return found;
    }

    /** Whether an axiom asks for more of a closure than to have no cycle. */
    private isFollowed(slots?: readonly Slot[]): boolean {
        const isCycle = ({ domain, condition }: Axiom) => domain.op === 'reach' || condition.op === 'not' && condition.arg.op === 'reach';
        const cycles = new Set(this.theory.checks.filter(isCycle).flatMap(({ domain, condition }) => [domain, condition])), key = (own?: readonly Slot[]) => own?.map(s => this.schema.slots.indexOf(s)).join();
        return this.contents.formulas.some(f => !cycles.has(f) && [...walk(f)].some(g => slots ? g.op === 'reach' && key(g.slots) === key(slots) : g.op === 'classified' && !!g.repeated));
    }

    // Statements.

    private statement(name: string, role: 'axiom' | 'definition' | 'conjecture', text: string, comment?: string, cause?: Cause): string {
        const title = this.latest = this.titles.of(`statement ${this.titled++}`, name);
        if (cause) this.origins.set(title, cause);
        const line = `tff(${title}, ${role},`, body = lacks(text, / (&|\||=>|<=>) /) ? text : `(${text})`;
        return `${comment ? `% ${comment.replace(/\s+/g, ' ')}\n` : ''}${line}${line.length + body.length > 110 ? '\n    ' : ' '}${body}).`;
    }

    private titled = 0;
    private latest = '';

    /** Exactly what a predicate holds of. */
    private extension(name: string, kinds: readonly Kind[], rows: readonly (readonly string[])[], except = falsehood): string {
        const variables = ['X', 'Y'].slice(0, kinds.length), head = `${name}(${variables.join(', ')})`;
        const cases = rows.map(row => all(row.map((value, i) => `${variables[i]} = ${this.constant(kinds[i], value)}`)));
        return this.statement(name, 'axiom', quantified('!', variables.map((v, i) => `${v}: ${this.sort(kinds[i])}`), implied(negated(except), same(head, any(cases)))));
    }

    private axiomText({ variables, domain, condition }: Axiom): string {
        return this.fresh(() => this.each(variables, domain, condition));
    }

    private things(): string[] {
        const { schema, contents, contents: { defined, fields, things, hasTypes }, theory: { population, isState, typing, kinds } } = this, lines: string[] = [];
        const add = (name: string, text: string, cause?: Cause) => { if (text !== truth) lines.push(this.statement(name, 'axiom', text, undefined, cause)); };
        if (!isState) {
            for (const axiom of typing) {
                const { code, domain } = axiom, head = domain.op === 'instance' ? domain.type : [...walk(domain)].find(f => f.op === 'link')?.slot;
                // A definition says that much of what it defines.
                if (head === undefined || defined.has(head) && code !== 'apart') continue;
                const name = typeof head === 'string' ? this.type(head) : this.field(head);
                add(`${name}_${{ specialization: 'specializes', nature: 'nature', endpoint: 'ends', owner: 'owner', end: 'over', apart: 'apart', literals: 'literals', values: 'values' }[code] ?? 'subsets'}`, this.axiomText(axiom), causeOf(axiom));
                if (code === 'endpoint') this.owners.set(name, this.latest);
            }
            if (kinds.length > 1 && this.isFinite) {
                // With a constant for each kind, every situation would have as many things as there are kinds. Each has a number here, in binary.
                const digits = Array.from({ length: Math.ceil(Math.log2(kinds.length)) }, (_, i) => this.declare('other', `sortal digit ${i}`, `sortal_digit_${i}`, this.predicate(['entity'])));
                for (const [n, k] of kinds.entries()) add(`${this.type(k)}_sortal`, quantified('!', [`X: ${this.sort('entity')}`], implied(`${this.type(k)}(X)`, all(digits.map((digit, i) => n >> i & 1 ? `${digit}(X)` : `~ ${digit}(X)`)))), ONE_SORTAL);
            } else if (kinds.length > 1) {
                const sortal = this.declare('other', 'ultimate sortal', 'ultimate_sortal', `${this.sort('entity')} > ${this.sort('entity')}`);
                for (const k of kinds) add(`${this.type(k)}_sortal`, `! [X: ${this.sort('entity')}]: (${this.type(k)}(X) => ${sortal}(X) = ${this.atom(k)})`, ONE_SORTAL);
            }
        }
        for (const slot of fields) if (!slot.relation && !defined.has(slot)) {
            const [owner, value] = [slot.owner, slot.target].map((t, i) => schema.classes.has(t) || schema.isStructured(t) ? !i && Existence.of(schema).mayBeOfFormer(slot) ? truth : `${this.type(t)}(${'XY'[i]})` : truth), kind = contents.ownerKind(slot);
            if (!isState || schema.isStructured(slot.owner)) add(`${this.field(slot)}_ends`, quantified('!', [`X: ${this.sort(kind)}`, `Y: ${this.sort(slot.kind)}`], implied(`${this.field(slot)}(X, Y)`, all([owner, value]))));
            if (owner !== truth) this.owners.set(this.field(slot), this.latest);
        }
        if (isState) {
            // There are more values than those that the state has, so only for something else is it known what it is.
            const others = things.filter(x => !schema.isValue(x)), below = (type: string) => schema.valuesBelow(type).filter(t => schema.grouped.has(t));
            for (const name of schema.classes.keys()) if (!defined.has(name)) {
                const X = [`X: ${this.sort('entity')}`], values = below(name).map(t => `${this.type(t)}(X)`), own = `${this.type(name)}(X)`, are = (sign: string, all: readonly string[]) => all.map(x => `X ${sign} ${this.atom(x)}`);
                if (schema.isDatatype(name)) add(this.type(name), quantified('!', X, implied(own, all(are('!=', others)))));
                else if (values.length) add(this.type(name), quantified('!', X, same(own, any([...are('=', others.filter(x => population.has(x, name))), ...values]))));
                else lines.push(this.extension(this.type(name), ['entity'], things.filter(x => population.has(x, name)).map(x => [x])));
            }
            for (const [slot, pairs] of this.pairs) if (slot.relation || !schema.isStructured(slot.owner)) {
                const values = slot.relation ? [] : below(slot.owner).map(t => `${this.type(t)}(X)`), kinds = [contents.ownerKind(slot), slot.kind];
                lines.push(values.length ? this.extension(this.field(slot), kinds, pairs.filter(([x]) => !schema.isValue(x)), any(values)) : this.extension(this.field(slot), kinds, pairs));
            }
        } else {
            for (const x of things) for (const t of contents.typesOf(x)) add(`${this.atom(x)}_${this.type(t)}`, `${this.type(t)}(${this.atom(x)})`, schema.typeOf(x) === t ? { at: schema.placeOf(t), label: `the literals of ${t}` } : { label: `the facts about ${x}` });
            for (const [slot, pairs] of this.pairs) if (slot.relation || !schema.isStructured(slot.owner)) {
                for (const [a, b] of pairs) if (slot.relation || !schema.isValue(a)) add(this.field(slot), `${this.field(slot)}(${this.constant(contents.ownerKind(slot), a)}, ${this.constant(slot.kind, b)})`, { label: `the facts about ${contents.ownerKind(slot) === 'entity' ? a : b}` });
            }
        }
        if (hasTypes) this.typesAsThings(add);
        return lines;
    }

    /** What holds of types because of what they specialize or what classifies them. */
    private typesAsThings(add: (name: string, text: string) => void): void {
        const { schema, contents: { defined, things }, theory: { isState, population } } = this, classes = [...schema.classes.keys()], thing = this.sort('entity'), has = this.instanceOf(), below = this.specializes();
        const above = (t: string) => [...schema.lineage.get(t)!].filter(u => u !== t).map(u => this.atom(u));
        for (const t of classes) add(`instance_of_${this.type(t)}`, `! [X: ${thing}]: (${has}(X, ${this.atom(t)}) <=> ${this.type(t)}(X))`);
        if (isState) {
            const used = classes.filter(t => defined.has(t) || things.some(x => population.has(x, t))), pairs = classes.flatMap(t => [...schema.lineage.get(t)!].filter(u => u !== t).map(u => [t, u]));
            add('instance_of', `! [X: ${thing}, T: ${thing}]: (${implied(`${has}(X, T)`, any(used.map(t => `T = ${this.atom(t)}`)))})`);
            add('specializes', `! [X: ${thing}, Y: ${thing}]: (${same(`${below}(X, Y)`, any(pairs.map(([a, b]) => `X = ${this.atom(a)} & Y = ${this.atom(b)}`)))})`);
            return;
        }
        const isType = this.nature('types');
        add('known_types', all(classes.map(t => `${isType}(${this.atom(t)})`)));
        add('instance_of_types', `! [X: ${thing}, T: ${thing}]: (${has}(X, T) => ${isType}(T))`);
        add('specializes_types', `! [T: ${thing}, U: ${thing}]: (${below}(T, U) => (${isType}(T) & ${isType}(U)))`);
        add('specializes_proper', `! [T: ${thing}]: ~ ${below}(T, T)`);
        add('specializes_transitive', `! [T: ${thing}, U: ${thing}, V: ${thing}]: ((${below}(T, U) & ${below}(U, V)) => ${below}(T, V))`);
        add('instance_of_inherited', `! [X: ${thing}, T: ${thing}, U: ${thing}]: ((${has}(X, T) & ${below}(T, U)) => ${has}(X, U))`);
        add('instance_of_proper', `! [T: ${thing}]: ~ ${has}(T, T)`);
        for (const t of classes) add(`${this.atom(t)}_specializes`, `! [U: ${thing}]: (${same(`${below}(${this.atom(t)}, U)`, any(above(t).map(u => `U = ${u}`)))})`.replace(/\((~ \S+ ?\S*)\)$/, '$1'));
        for (const [higher, bases] of schema.bases) for (const base of bases) {
            const [h, b] = [this.type(higher), this.atom(base)];
            if (schema.classes.get(higher)!.isPowerType) add(`${h}_power`, `! [T: ${thing}]: (${h}(T) <=> (T = ${b} | ${below}(T, ${b})))`);
            else if (!defined.has(higher)) add(`${h}_categorizes`, `! [T: ${thing}]: (${h}(T) => ${below}(T, ${b}))`);
        }
    }

    /** What makes two values with attributes one, and what the named ones are. */
    private values(): string[] {
        return (['data', 'entity'] as const).flatMap(kind => this.valuesOf(kind));
    }

    /** Those below a class are things. */
    private valuesOf(kind: Kind): string[] {
        const { schema, contents } = this, structures = contents.structures(), names = [...structures.keys()].filter(name => schema.kindOfType(name) === kind), lines: string[] = [];
        if (!names.length) return lines;
        const sort = this.sort(kind), add = (name: string, text: string) => { if (text !== truth) lines.push(this.statement(name, 'axiom', text)); }, is = (type: string, v = 'V') => `${this.type(type)}(${v})`;
        const known = [...contents.values()].filter(value => schema.kindOfType(contents.datatypeOf(value)) === kind);
        const alikes = contents.alike(new Set([...known, ...this.constants.get(kind)?.keys() ?? []])).map(value => this.constant(kind, value));
        for (const name of names) {
            const parents = contents.structuresAbove(name);
            for (const p of parents) add(`${this.type(name)}_specializes`, `! [V: ${sort}]: (${is(name)} => ${is(p)})`);
            for (const other of names.slice(names.indexOf(name) + 1)) {
                if (schema.lineageOf(name).has(other) || schema.lineageOf(other).has(name)) continue;
                const common = names.filter(n => schema.lineageOf(n).has(name) && schema.lineageOf(n).has(other));
                add(`${this.type(name)}_apart`, `! [V: ${sort}]: ${common.length ? `((${is(name)} & ${is(other)}) => ${unit(any(common.map(n => is(n))))})` : `~ (${is(name)} & ${is(other)})`}`);
            }
            const members = structures.get(name)!;
            for (const slot of members) if (slot.owner === name || !parents.length && !schema.isStructured(slot.owner)) {
                const has = (v: string, w = 'V') => `${this.field(slot)}(${w}, ${v})`, { lower, upper } = slot.bounds, of = this.sort(slot.kind);
                add(`${this.field(slot)}_multiplicity`, quantified('!', [`V: ${sort}`], implied(is(name), all([lower ? `? [X: ${of}]: ${has('X')}` : truth, upper === 1 ? `! [X: ${of}, Y: ${of}]: ((${has('X')} & ${has('Y')}) => X = Y)` : truth,
                    schema.admitsAll(slot) ? truth : `! [X: ${of}]: (${has('X')} => ${is(slot.target, 'X')})`]))));
                if (upper === 1 && slot === slot.forward && slot.owner === name) this.limits.set(this.field(slot), this.latest);
            }
            if (!members.length || parents.some(p => structures.get(p)!.length)) continue;
            const below = names.filter(n => n !== name && schema.lineageOf(n).has(name)), slots = new Set([name, ...below].flatMap(n => structures.get(n)!.map(s => s.root)));
            const equal = [...below.map(n => `${is(n)} <=> ${is(n, 'W')}`), ...[...slots].map(s => `! [X: ${this.sort(s.kind)}]: (${this.field(s)}(V, X) <=> ${this.field(s)}(W, X))`)];
            add(`${this.type(name)}_identity`, `! [V: ${sort}, W: ${sort}]: (${implied(all([is(name), is(name, 'W'), ...equal]), any(['V = W', ...alikes.length ? [all(['V', 'W'].map(v => any(alikes.map(a => `${v} = ${a}`))))] : []]))})`);
        }
        for (const value of known) {
            const type = contents.datatypeOf(value), own = this.constant(kind, value), lineage = schema.lineageOf(type);
            add(`${own}_types`, all(names.map(n => lineage.has(n) ? is(n, own) : `~ ${is(n, own)}`)));
            for (const slot of structures.get(type) ?? []) {
                add(`${own}_${slot.name}`, `! [X: ${this.sort(slot.kind)}]: (${same(`${this.field(slot)}(${own}, X)`, any([...slot.data.get(value) ?? []].map(v => `X = ${this.constant(slot.kind, v)}`)))})`.replace(/\((~ [^&|=]*)\)$/, '$1'));
            }
        }
        return lines;
    }

    private definitions(): string[] {
        return this.theory.rules.flatMap(rule => {
            const { head, variables, domain, condition } = rule, cause = causeOf(rule), name = typeof head === 'string' ? this.type(head) : this.field(head), lines: string[] = [];
            lines.push(this.statement(`${name}_definition`, 'axiom', this.fresh(() => {
                const bound = variables.map(v => this.bound(v)), text = this.applied(name, variables.map(v => this.nameOf(v)));
                return quantified('!', bound, same(text, this.formula(and(domain, condition))));
            }), undefined, cause));
            const [x, y] = variables;
            if (typeof head === 'string') return lines;
            if (conjuncts(domain).some(f => f.op === 'instance' && f.type === head.owner && isVariable(f.of, x))) this.owners.set(name, this.latest);
            // Whatever an axiom puts together from its attributes is a value that there is.
            for (const branch of alternatives(condition)) {
                const [made, given] = [true, false].map(inside => branch.filter(f => mentions(f, y) === inside));
                if (made.some(f => f.op === 'instance' && f.composed)) lines.push(this.statement(`${name}_exists`, 'axiom', this.fresh(() =>
                    this.each([x], and(domain, ...given), { op: 'some', variable: y, body: and(...made) })), undefined, cause));
            }
            return lines;
        });
    }

    /** Every condition, with the name that a state gives it. */
    private conditions(): { name: string; comment: string; text: string; cause: Cause; limits?: string }[] {
        const { contents, contents: { defined }, theory: { checks, expectations, isState, kinds } } = this, found: { name: string; comment: string; text: string; cause: Cause; limits?: string }[] = [];
        const add = (name: string, comment: string, text: string, cause: Cause, limits?: string) => { if (text !== truth) found.push({ name, comment, text, cause, limits }); };
        const claims = new Map<string, { comment: string; label: string; texts: string[]; cause: Cause }>();
        for (const claim of contents.claims()) {
            const name = typeof claim.head === 'string' ? this.type(claim.head) : this.field(claim.head), comment = `${claim.code}: what is said of ${name}`;
            // In an ontology each is an axiom of its own, so that a proof can say whose facts it uses.
            const about = isState ? undefined : 'subject' in claim ? claim.subject : claim.entity, key = `${claim.code} ${name} ${about ?? ''}`;
            if (!claims.has(key)) claims.set(key, { comment, label: `${claim.code === 'exact-set-mismatch' ? 'only' : 'stated'}_${name}`, texts: [], cause: { label: about ? `the facts about ${about}` : comment.replace(/^.*?: /, '') } });
            const { texts } = claims.get(key)!;
            if (claim.code === 'membership-contradicts-definition') { texts.push(`${name}(${this.atom(claim.entity)})`); continue; }
            const { slot, subject, values } = claim, own = this.constant(slot.relation ? slot.inverse!.kind : 'entity', subject), others = values.map(v => this.constant(slot.kind, v));
            const pair = (v: string) => `${name}(${slot === slot.forward ? `${own}, ${v}` : `${v}, ${own}`})`;
            texts.push(...claim.code === 'tuple-contradicts-definition' ? others.map(pair) : [quantified('!', [`X: ${this.sort(slot.kind)}`], implied(pair('X'), any(others.map(v => `X = ${v}`))))]);
        }
        for (const { comment, label, texts, cause } of claims.values()) add(label, comment, all(texts), cause);
        if (isState && kinds.length) {
            const things = sortedThings(this.theory), used = kinds.filter(k => defined.has(k) || things.some(x => this.theory.population.has(x, k))).map(k => this.type(k)), sort = this.sort('entity');
            const pairs = used.flatMap((a, i) => used.slice(i + 1).map(b => `~ (${a}(X) & ${b}(X))`));
            add('one_ultimate_sortal', 'invalid-ultimate-sortal: everything has one ultimate sortal',
                all([things.length ? `! [X: ${sort}]: (${implied(any(things.map(x => `X = ${this.atom(x)}`)), any(used.map(k => `${k}(X)`)))})` : truth, quantified('!', [`X: ${sort}`], all(pairs))]), ONE_SORTAL);
        }
        for (const [i, axiom] of [...checks, ...expectations].entries()) {
            // The natures of an ontology exclude one another already.
            if (!isState && axiom.code === 'incompatible-classifications') continue;
            add(labelOf(axiom, i - checks.length), `${axiom.code}: ${axiom.name}`, this.axiomText(axiom), causeOf(axiom), this.limited(axiom));
        }
        return found;
    }

    /** The relation or attribute of which an axiom says that each thing it can be of has at most one value. */
    private limited({ code, variables: [x], domain, condition }: Axiom): string | undefined {
        if (code !== 'multiplicity-violated' || domain.op !== 'instance' || !isVariable(domain.of, x)) return undefined;
        const [slot] = conjuncts(condition).flatMap(f => f.op === 'compare' && f.left.op === 'count' && f.left.body.op === 'link' ? [f.left.body.slot] : []);
        return slot && slot === slot.forward && slot.bounds.upper === 1 && slot.owner === domain.type ? this.field(slot) : undefined;
    }

    /** What keeps the names of an ontology apart, and what each sort with a few values or an order says. */
    private naming(): string[] {
        const { schema, contents: { things, hasTypes }, theory: { isState, kinds } } = this, lines: string[] = [], outside = this.unlisted();
        const add = (name: string, text: string, cause?: Cause) => lines.push(this.statement(name, 'axiom', text, undefined, cause)), distinct = (name: string, names: readonly string[]) => {
            // Vampire crashes when it prints a finite model of ten names that are said to be distinct in one word.
            if (names.length > 1) add(name, this.isFinite ? all(names.flatMap((a, i) => names.slice(i + 1).map(b => `${a} != ${b}`))) : `$distinct(${names.join(', ')})`);
        };
        // Between two days that are close to each other there are few, so each of them has a name.
        if (!isState && this.earlier.has('date')) for (const day of [...this.constants.get('date')?.keys() ?? []]) {
            const after: string[] = [];
            for (let next = shiftTemporal(day, 1); next && after.length < 7; next = shiftTemporal(next, 1)) {
                if (this.constants.get('date')!.has(next)) { for (const one of after) this.constant('date', one); break; }
                after.push(next);
            }
        }
        const named = [...things, ...!isState && !this.isFinite && !hasTypes && kinds.length > 1 ? kinds : []];
        distinct('different_things', named.map(x => this.atom(x)));
        // What makes two values one could tell two of these apart no better than their order.
        for (const [kind, known] of this.constants) if (kind !== 'data') {
            const sort = this.sort(kind), isListed = kind === 'number' && Array.isArray(this.numbers), names = [...known.values(), ...isListed ? [...outside.values()].map(one => one.name) : []];
            distinct(`different_${sort}`, names);
            if (this.literals(kind) || isListed) add(`every_${sort}`, `! [X: ${sort}]: (${any(names.map(name => `X = ${name}`))})`);
        }
        for (const [kind, before] of this.earlier) {
            const sort = this.sort(kind), values = [...this.constants.get(kind) ?? [], ...kind === 'number' ? [...outside.values()].map(({ value, name }) => [value, name] as const) : []]
                .sort(([a], [b]) => kind === 'number' ? compareNumbers(a, b) : compareTemporal(a, b)), known = values.map(([, name]) => name);
            add(`${before}_irreflexive`, `! [X: ${sort}]: ~ ${before}(X, X)`);
            add(`${before}_transitive`, `! [X: ${sort}, Y: ${sort}, Z: ${sort}]: ((${before}(X, Y) & ${before}(Y, Z)) => ${before}(X, Z))`);
            add(`${before}_total`, `! [X: ${sort}, Y: ${sort}]: (${before}(X, Y) | X = Y | ${before}(Y, X))`);
            if (known.length > 1) add(`${before}_known`, all(known.slice(1).map((name, i) => `${before}(${known[i]}, ${name})`)));
            if (isState) continue;
            for (const [i, [value, name]] of values.entries()) {
                if (kind === 'date' && values[i + 1]?.[0] === shiftTemporal(value, 1)) add(`no_${sort}_between`, `! [X: ${sort}]: ~ (${before}(${name}, X) & ${before}(X, ${known[i + 1]}))`);
                if (kind === 'time' && /"00:00:00Z?"/.test(value)) add(`no_${sort}_before`, `! [X: ${sort}]: ~ ${before}(X, ${name})`);
            }
        }
        for (const [operator, name] of this.operations) {
            const listed = this.constants.get('number')!, known = [...listed, ...[...outside.values()].map(({ value, name }) => [value, name] as const)];
            const placed = (value: string) => outside.get([...listed.keys()].filter(one => compareNumbers(one, value) < 0).length)!.name;
            const result = (a: string, b: string) => { const value = calculate(operator, a, b); return value === undefined ? this.beyond() : listed.get(plainNumber(value)) ?? placed(value); };
            add(`${name}_table`, all(known.flatMap(([a, x]) => known.map(([b, y]) => `${name}(${x}, ${y}) = ${result(a, b)}`))));
        }
        if (Array.isArray(this.numbers)) for (const slot of this.contents.fields) if (slot.kind === 'number') {
            add(`${this.field(slot)}_listed`, quantified('!', [`X: ${this.sort(this.contents.ownerKind(slot))}`], all([...outside.values()].map(one => `~ ${this.field(slot)}(X, ${one.name})`))));
        }
        const natures = [...this.natures.keys()], { theory } = this;
        if (isState) for (const nature of natures) {
            const own = kindsOf(theory, nature).map(k => `${this.type(k)}(X)`), types = nature === 'types' && hasTypes ? [...schema.classes.keys()].map(t => `X = ${this.atom(t)}`) : [];
            add(this.nature(nature), quantified('!', [`X: ${this.sort('entity')}`], same(`${this.nature(nature)}(X)`, any([...own, ...types]))));
        } else if (natures.length > 1) add('different_natures', quantified('!', [`X: ${this.sort('entity')}`], all(natures.flatMap((a, i) => natures.slice(i + 1).map(b => `~ (${this.nature(a)}(X) & ${this.nature(b)}(X))`)))), ONE_NATURE);
        return lines;
    }

    private names(): Names {
        return {
            type: name => this.type(name), field: slot => this.field(slot), sort: kind => this.sort(kind),
            ...this.contents.hasTypes && { levels: { instance: this.instanceOf(), specializes: this.specializes() } },
            entities: new Map(this.contents.things.map(x => [x, this.atom(x)])), constants: this.constants, orders: this.earlier
        };
    }

    /** What tells the kinds apart, unless types are among the things or one of these has a kind that nobody says. */
    private division(): Division | undefined {
        if (!this.isFinite || this.isNumeric) return undefined;
        const { schema, theory, theory: { kinds }, contents, contents: { defined, fields, hasTypes, things } } = this, { lineage } = schema, names = [...schema.classes.keys()];
        if (hasTypes || kinds.length < 2) return undefined;
        const constants = new Map(things.map(x => [this.atom(x), kinds.indexOf(contents.kindOf(x) ?? '')]));
        if ([...constants.values()].includes(-1)) return undefined;
        // Something can be of a type and of a kind if nothing keeps them apart, and there is a type above or below both. A definition says itself what is an instance.
        const isPossible = (type: string, kind: string) => !schema.incompatibility([{ types: new Set([type]) }], [{ types: new Set([kind]) }])
            && (defined.has(type) || [...lineage.get(type)!].some(t => lineage.get(kind)!.has(t)) || names.some(t => lineage.get(t)!.has(type) && lineage.get(t)!.has(kind)));
        const some = (isIncluded: (kind: string) => boolean) => kinds.flatMap((kind, i) => isIncluded(kind) ? [i] : []), types = new Map(names.map(name => [name, some(kind => isPossible(name, kind))]));
        const natures = [...this.natures.keys()].map(nature => { const own = kindsOf(theory, nature); return [this.nature(nature), some(kind => own.includes(kind))] as const; });
        const ends = (slot: Slot) => [slot.owner, slot.target].map((type, i) => [contents.ownerKind(slot), slot.kind][i] === 'entity' ? types.get(type)! : undefined);
        const paths = this.closures.flatMap(({ name, slots, nearer }) => slots && contents.ownerKind(slots[0]) === 'entity' ? [[name, { nearer, steps: slots.map(slot => ({ field: this.field(slot), isTurned: slot !== slot.forward })) }] as const] : []);
        return {
            sort: this.sort('entity'), kinds: kinds.map(kind => this.type(kind)), constants, counts: this.counters, types: new Map([...[...types].map(([name, all]) => [this.type(name), all] as const), ...natures]),
            fields: new Map([...fields.map(slot => [this.field(slot), ends(slot)] as const), ...[...this.rows.values()].filter(row => row.kind === 'entity').flatMap(({ type, first, next, final, before }) => {
                const own = type === undefined ? kinds.map((_, i) => i) : types.get(type)!;
                return [[first, [own]], [final, [own]], [next, [own, own]], [before, [own, own]]].map(([name, ends]) => [name as string, ends as number[][]] as const);
            })]), closures: new Map(paths), needless: new Set([...this.origins].flatMap(([statement, cause]) => cause === ONE_SORTAL ? [statement] : []))
        };
    }

    write(title: string): TptpProblem {
        const { schema, contents: { individuals, fields }, theory: { isState, queries } } = this;
        // The names of the ontology come before those that are made up here.
        for (const name of schema.classes.keys()) this.type(name);
        for (const slot of fields) this.field(slot);
        for (const x of individuals) this.atom(x);
        if (Array.isArray(this.numbers)) for (const n of this.numbers) this.constant('number', n);
        const things = this.things(), definitions = this.definitions(), conditions = this.conditions();
        const asked: string[] = [], goals: string[] = [];
        const conjectures = this.theory.conjectures.map((axiom, i) => ({ label: labelOf(axiom, i), name: axiom.name, text: this.axiomText(axiom) }));
        for (const [i, { text, variable, condition, holds }] of queries.entries()) {
            if (holds) { goals.push(this.fresh(() => this.formula(holds))); continue; }
            const name = this.declare('other', `answer ${i}`, `answer_${i + 1}`, this.predicate([variable.kind]));
            asked.push(this.statement(name, 'axiom', this.fresh(() => quantified('!', [this.bound(variable)], same(`${name}(${this.nameOf(variable)})`, this.formula(condition)))), text));
        }
        const said = conditions.map(({ name, comment, text, cause, limits }) => {
            if (!isState) {
                const line = this.statement(name, 'axiom', text, comment, cause);
                if (limits) this.limits.set(limits, this.latest);
                return line;
            }
            const own = this.declare('other', `condition ${name} ${comment}`, name, '$o');
            if (!goals.length || !queries.some(q => q.holds)) goals.push(own);
            return this.statement(own, 'axiom', same(own, text), comment);
        });
        // A name that nothing else mentions adds nothing to the axioms, so none of these is a premise.
        const supposed = conjectures.map(({ label, name, text }, i) => {
            const own = this.declare('other', `conjecture ${i}`, label, '$o');
            if (!isState && !queries.some(q => q.holds)) goals.push(own);
            return this.statement(own, 'definition', same(own, text), name);
        });
        // Counts and closures can lead to more of them.
        const inductions = this.inductions(), counting = this.counting(), rows = [...this.rows.values()].flatMap(row => row.lines), closing = this.closing(inductions), products = this.multiplying(), values = this.values(), naming = this.naming();
        const section = (heading: string, lines: readonly string[]) => lines.length ? [`% ${heading}`, ...lines, ''] : [];
        const { sort, type, field, entity, value, other } = this.declarations;
        const calculated = new Set([...this.contents.defined].flatMap(head => typeof head === 'string' ? [] : [this.field(head)]));
        const singles = [...this.limits].flatMap(([predicate, limit]) => this.owners.has(predicate) ? [{ predicate, by: [this.owners.get(predicate)!, limit], isDefined: calculated.has(predicate) }] : []);
        return { origins: this.origins, names: this.names(), singles, omitted: [], division: this.division(), approximated: this.approximations(), text: [title, '',
            ...section('What there is.', sort), ...section('Types.', type), ...section('Relations and attributes.', field), ...section('Things that have a name.', entity), ...section('Values.', value),
            ...section(isState ? 'What the conditions, the answers and the axioms use.' : 'What the axioms use.', other),
            ...section('Different names, and the order of the values that have one.', naming), ...section('Values with attributes. Two with the same attributes are one.', values),
            ...section(isState ? 'The state. What it says of something defined is checked below.' : 'What the declarations say, and what holds in every state.', things),
            ...section('Definitions.', definitions), ...section('Products.', products), ...section('Numbers of things, and sums.', [...rows, ...counting]), ...section('One or more steps.', closing),
            ...section(isState ? 'Conditions, each after the code of the rule that a state without it violates.' : 'Conditions that every state satisfies.', said),
            ...section('What the conjectures say. Each has a name here and is no axiom.', supposed),
            ...section('Answers.', asked),
            ...goals.length ? section(isState && !queries.some(q => q.holds) ? 'That the state satisfies all of them.' : 'What is asked.', [this.statement('goal', 'conjecture', all(goals))]) : [], ''].join('\n').replace(/\n+$/, '\n') };
    }
}

export interface TptpProblem extends Translation {
    /** What each statement that has a source stands for, by its name in the text. */
    readonly origins: ReadonlyMap<string, Cause>;
    readonly names: Names;
    /** The relations and attributes of which each thing has at most one value. */
    readonly singles: readonly Single[];
    /** What a search needs to give each kind a sort, where that is possible. */
    readonly division?: Division;
}

/** How a problem calls what an ontology and its axioms speak of, for whoever reads a model of it. */
export interface Names {
    type(name: string): string;
    /** A relation in its canonical direction, or an attribute. */
    field(slot: Slot): string;
    sort(kind: Kind): string;
    /** The predicates for what is an instance of a type and what specializes it, where types are among the things. */
    readonly levels?: { readonly instance: string; readonly specializes: string };
    readonly entities: ReadonlyMap<string, string>;
    /** The values of each kind that have a name, by their text. */
    readonly constants: ReadonlyMap<Kind, ReadonlyMap<string, string>>;
    /** The predicate that says which of two values is less or earlier, for each kind whose values are compared. */
    readonly orders: ReadonlyMap<Kind, string>;
}

/** Premises for an entailment proof that may also be used by an importing ontology. */
export function tptpOf(theory: Theory, title: string): TptpProblem {
    return new Tptp(theory).write(title);
}

/** The public export uses the declared type hierarchy to check joint classifications. */
export function exportTptp(theory: Theory, title: string): TptpProblem {
    const joint = completing(theory).filter(axiom => axiom.code === 'missing-common-subtype');
    return tptpOf({ ...theory, checks: [...theory.checks, ...joint] }, title);
}

/** The same for a solver that knows arithmetic and looks for a situation of finitely many things. */
export function realOf(theory: Theory): TptpProblem | undefined {
    return finiteOf(theory, '', 'real');
}

/**
 * The same for a search for finite models, whose numbers are only compared. Where the axioms calculate, those
 * in the list are all that there are, and there is no problem without a list.
 */
export function finiteOf(theory: Theory, title: string, numbers?: readonly string[] | 'real'): TptpProblem | undefined {
    try {
        return new Tptp(theory, numbers ?? 'order').write(title);
    } catch (error) {
        if (error instanceof Untranslatable) return undefined;
        throw error;
    }
}
