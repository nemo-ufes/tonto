import { getDirectGeneralizations } from '../utils/generalizations.js';
import type { Schema, Slot } from './schema.js';
import { isMemberProperty, spelledOut, type MemberProperty } from './member-properties.js';
import type { Definition, Domain, Expression, Location } from './syntax.js';
import { nameOf } from './theory.js';

/** Something for a state to make true, so that it shows what an axiom says. */
export interface Wanted {
    readonly formula: string;
    /** Whether the axiom says nothing of a state in which this is false. */
    readonly isNeeded: boolean;
}

/** An axiom, with what a state has to have for a reader to see what it says. */
export interface Statement {
    readonly at: Location;
    readonly name: string;
    /** An invariant can be broken. What a definition says of a state is computed there, and never wrong. */
    readonly kind: 'invariant' | 'definition';
    /** Whether a state can expect a violation of it by its name. */
    readonly isNamed: boolean;
    /** The type in whose context it is written. */
    readonly owner?: string;
    /** How to call its examples. */
    readonly title: string;
    /** The most telling first, and one that asks for nothing last. */
    readonly wanted: readonly Wanted[];
    /** What a definition gives: the instances of a type, or the value of a path for each of them. */
    readonly gives?: { readonly type: string; readonly member?: string };
}

/** An independence claim, with what to look for on either side of it. */
export interface Independence {
    readonly at: Location;
    /** How to call its states, before the word that tells them apart. */
    readonly title: string;
    /** The whole formula, as a state can expect it to hold or not. That of a context is about each of its instances. */
    readonly formula: string;
    /** What makes a state in which the formula is true worth more, since something satisfies its condition there, and the same for one in which it is false. */
    readonly whenTrue: readonly Wanted[];
    readonly whenFalse: readonly Wanted[];
}

const TRUE = 'true';
const isTrue = ({ op, name }: Expression) => op === 'atom' && name === TRUE;

/** How strongly an operator binds. A quantifier takes everything after it. */
const strengths: Readonly<Record<string, number>> = {
    quantifier: 0, let: 0, 'let iff': 0, iff: 1, implies: 2, or: 3, and: 4, not: 5, some: 6, no: 6, one: 6,
    '=': 7, '!=': 7, '<': 7, '<=': 7, '>': 7, '>=': 7, in: 7, subsets: 7, disjoint: 7, '+': 8, '-': 8, '&': 9, '*': 10, '/': 10, '#': 11,
    // It takes in everything up to a comparison, so parentheses go around it wherever it is a part of something else.
    aggregate: 7
};
const [SUM, PREFIX, PATH] = [8, 11, 12];
const strengthOf = ({ op, args }: Expression) => op === '-' && args.length === 1 ? PREFIX : strengths[op] ?? PATH;

/**
 * Writes expressions as a query, in which nothing is implicit: a member of
 * `self` is one of the variable that stands for it. A name that a query cannot
 * see, such as that of a reusable `let`, is found when the query is read.
 */
class Writer {
    constructor(private readonly isMember: (name: string) => boolean = () => false, private readonly self = 'self', private readonly bound: ReadonlySet<string> = new Set()) {}

    private within(names: Iterable<string>): Writer {
        return new Writer(this.isMember, this.self, new Set([...this.bound, ...names]));
    }

    private tight(expr: Expression, least: number): string {
        const text = this.write(expr);
        return strengthOf(expr) < least ? `(${text})` : text;
    }

    private domain({ names, type, values }: Domain): string {
        return `${names.map(n => n.text).join(', ')}: ${type ?? this.tight(values!, SUM)}`;
    }

    write(expr: Expression): string {
        const { op, name, args, domains = [], closure = '', attributes } = expr, [a, b] = args, strength = strengthOf(expr);
        switch (op) {
            case 'atom': return name === 'self' ? this.self : !expr.namespace && !this.bound.has(name!) && this.isMember(name!) ? `${this.self}.${name}` : name!;
            case '.': return `${this.tight(a, PATH)}.${name}${closure}`;
            case 'filter': return `${this.tight(a, PATH)}[${name}]`;
            case 'predicate': return `${name}(${args.map(arg => this.write(arg)).join(', ')})`;
            case 'set': return `{${args.map(arg => this.write(arg)).join(', ')}}`;
            case 'datum': return attributes ? `${name} { ${attributes.map((attribute, i) => `${attribute.text} = ${this.tight(args[i], SUM)}`).join(' ')} }` : `${name} ${a.name}`;
            case 'else': return `(${this.tight(a, PATH)} else ${this.tight(b, PATH)})`;
            case 'comprehension': return `{ ${this.domain(domains[0])} | ${this.within(domains[0].names.map(n => n.text)).write(a)} }`;
            case 'quantifier': return this.quantified(expr);
            case 'aggregate': return `${name} ${domains.map(d => this.domain(d)).join(', ')} | ${this.within(domains.flatMap(d => d.names.map(n => n.text))).tight(a, SUM)}`;
            case 'let': case 'let iff': {
                const parameters = expr.parameters ?? [], inner = this.within(parameters.map(p => p.name.text)), taken = parameters.map(p => `${p.name.text}: ${p.type}`).join(', ');
                return `let ${name}${expr.parameters ? `(${taken})` : ''} ${op === 'let' ? '=' : 'iff'} ${inner.tight(a, 1)} | ${this.within([name!]).write(b)}`;
            }
            case '#': return `#${this.tight(a, PATH)}`;
            case 'not': case 'some': case 'no': case 'one': return `${op} ${this.tight(a, op === 'not' ? 5 : PATH)}`;
        }
        if (!b) return `${op}${this.tight(a, PATH)}`;
        // Only some operators read the same whichever of two comes first.
        const isAssociative = op === 'and' || op === 'or';
        return `${this.tight(a, strength + (strength >= SUM || isAssociative ? 0 : 1))} ${op} ${this.tight(b, strength + (isAssociative ? 0 : 1))}`;
    }

    private quantified({ name, domains = [], args: [body] }: Expression): string {
        const [{ names, type, values }, ...others] = domains;
        if (name === 'some' && isTrue(body) && !others.length && names.length === 1) return `some ${type ? `${type}.instances` : this.tight(values!, PATH)}`;
        return `${name} ${domains.map(d => this.domain(d)).join(', ')} | ${this.within(domains.flatMap(d => d.names.map(n => n.text))).write(body)}`;
    }
}

/**
 * What has to be the case for a formula to say something of a state. Nothing
 * is returned for one that always does. A strict answer is necessary for that,
 * and another one asks for more, where the result is worth more to a reader.
 */
function premiseOf(expr: Expression, isStrict: boolean): Expression | undefined {
    const { at, op, name, args: [a, b] } = expr, truth: Expression = { at, op: 'atom', name: TRUE, args: [] };
    const both = (x: Expression, y?: Expression): Expression => y && !isTrue(y) ? { at, op: 'and', args: [x, y] } : x;
    const something = (of: Expression, body = truth): Expression => ({ ...of, name: 'some', args: [body] });
    // Of two things that never go together, one is a start.
    const first = (body: Expression) => !isStrict && body.op === 'and' ? body.args[0] : truth;
    if (op === 'let' || op === 'let iff') {
        const inner = premiseOf(b, isStrict);
        return inner && { ...expr, args: [a, inner] };
    }
    if (op === 'quantifier' && name === 'all') return something(expr, premiseOf(a, isStrict));
    if (op === 'quantifier' && name === 'no') return something(expr, first(a));
    if (op === 'not' && a.op === 'quantifier' && a.name === 'some') return something(a, first(a.args[0]));
    if (op === 'implies') return both(a, premiseOf(b, isStrict));
    if (op === 'subsets') return { at, op: 'some', args: [a] };
    if (isStrict) return undefined;
    if (op === 'iff') return both(a, premiseOf(b, false));
    if (op === 'and') {
        const [p, q] = [a, b].map(arg => premiseOf(arg, false));
        return p ? both(p, q) : q;
    }
    const shared = op === 'disjoint' ? [a, b] : op === 'no' && a.op === '&' ? a.args : undefined;
    if (shared) return both({ at, op: 'some', args: [shared[0]] }, { at, op: 'some', args: [shared[1]] });
    return undefined;
}

/** Whether an expression is a path that starts from the instance that it is about. */
function isOwn({ op, name, namespace, args }: Expression, isMember: (name: string) => boolean): boolean {
    return op === 'atom' ? !namespace && isMember(name!) : ['.', 'filter'].includes(op) && (args[0].op === 'atom' && args[0].name === 'self' || isOwn(args[0], isMember));
}

/** The paths that an expression reads, each as far as it goes. What depends on a variable of its own is left out. */
function pathsIn(expr: Expression, isMember: (name: string) => boolean): Expression[] {
    // Everything has a type, so that something has one says nothing.
    if (isOwn(expr, isMember)) return expr.name === 'types' ? [] : [expr];
    const { domains = [], args, op, name } = expr, own = new Set([...domains.flatMap(d => d.names.map(n => n.text)), ...op.startsWith('let') ? [name!] : []]);
    const isFree = (member: string) => !own.has(member) && isMember(member);
    return [...domains.flatMap(d => d.values ? pathsIn(d.values, isMember) : []), ...args.flatMap(arg => pathsIn(arg, isFree))];
}

/** The same expression with other names for some variables. */
function withNames(expr: Expression, names: ReadonlyMap<string, string>): Expression {
    const { op, name, namespace, args, domains } = expr, renamed = (d: Domain): Domain => ({ ...d, ...d.values && { values: withNames(d.values, names) } });
    return { ...expr, ...op === 'atom' && !namespace && names.has(name!) && { name: names.get(name!) }, args: args.map(arg => withNames(arg, names)), ...domains && { domains: domains.map(renamed) } };
}

/**
 * Of each sum, least and greatest value in an expression, that two of its amounts are different. A sum
 * of nothing, or the greatest of one number, says little about what it is. What depends on a variable is left out.
 */
function differing(expr: Expression, newName: (name: string) => string): Expression[] {
    const { op, at, args, domains = [] } = expr, [body] = args;
    if (op === 'aggregate') {
        const names = new Map(domains.flatMap(d => d.names.map(({ text }) => [text, newName(text)] as const)));
        const others = domains.map((d): Domain => ({ ...d, names: d.names.map(n => ({ ...n, text: names.get(n.text)! })), ...d.values && { values: withNames(d.values, names) } }));
        return [{ at, op: 'quantifier', name: 'some', domains: [...domains, ...others], args: [{ at, op: '<', args: [body, withNames(body, names)] }] }];
    }
    return domains.length || op.startsWith('let') ? [] : args.flatMap(arg => differing(arg, newName));
}

/** The first type of the ontology that an expression names. */
function typeIn({ op, name, args, domains = [] }: Expression, isType: (name: string) => boolean): string | undefined {
    for (const { type, values } of domains) {
        const found = type && isType(type) ? type : values && typeIn(values, isType);
        if (found) return found;
    }
    if ((op === 'atom' || op === 'predicate' && args.length === 1 || op === 'filter') && isType(name!)) return name;
    for (const arg of args) {
        const found = typeIn(arg, isType);
        if (found) return found;
    }
    return undefined;
}

/** Every axiom of an ontology, with the examples that would show what it says. */
class Statements {
    private readonly taken = new Set<string>();

    constructor(private readonly schema: Schema) {}

    get all(): Statement[] {
        const { schema } = this, found: Statement[] = [];
        for (const def of schema.invariants) {
            const { at, owner, name, unnamed } = def;
            found.push({ at, owner, kind: 'invariant', isNamed: !unnamed, wanted: this.ofInvariant(def), title: this.title(unnamed ? `line ${at.line}` : name, owner),
                name: unnamed || !owner || name.startsWith(`${owner}.`) ? name : `${owner}.${name}` });
        }
        const definition = (def: Definition, name: string, wanted: Wanted[], gives?: Statement['gives']) =>
            found.push({ at: def.at, owner: def.owner, kind: 'definition', isNamed: false, wanted: this.tidy(wanted), title: this.title(name), name, gives });
        for (const [type, def] of schema.definitions) if (!schema.historical.has(def)) definition(def, type, this.ofType(type), { type });
        for (const slot of schema.slots) if (slot.equation) definition(slot.equation, nameOf(schema, slot), this.ofMember(slot, slot.equation.body), { type: slot.owner, member: slot.name });
        for (const slot of schema.relations) if (slot.predicate) {
            const end = slot.name && !(slot.predicate.end && slot.predicate.parameter !== 'self') ? slot : slot.inverse?.name ? slot.inverse : undefined;
            definition(slot.predicate, nameOf(schema, end ?? slot), end ? this.ofMember(end, slot.predicate.end) : this.ofPairs(slot), end && { type: end.owner, member: end.name });
        }
        return found;
    }

    /** The independence claims. A state in which one is true can be that because there is nothing that it is about, so one with more in it is asked for first. */
    get independences(): Independence[] {
        return this.schema.independences.map(def => {
            const { at, owner, name, unnamed, written } = def, body = this.spelled(def.body), variable = owner && this.variable(owner, body), told = (wanted: readonly Wanted[]) => wanted.filter(w => w.formula !== TRUE);
            return {
                at, title: this.title(unnamed ? `line ${at.line}` : name, owner), whenTrue: told(this.ofInvariant(def)),
                formula: owner ? `all ${variable}: ${owner} | ${new Writer(this.isMemberOf(owner), variable).write(body)}` : written!.text,
                // An instance of the context that makes it false is something already.
                whenFalse: owner ? [] : told(this.ofInvariant({ ...def, body: { at: body.at, op: 'not', args: [body] } }))
            };
        });
    }

    /** A word for the name of a state, which no other statement gets. */
    private title(name: string, owner = ''): string {
        const words = (text: string) => text.split(/[^\p{L}\p{N}_]+/u).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join('');
        const [short, long] = [words(name.slice(name.lastIndexOf('::') + 1)), words(`${owner.slice(owner.lastIndexOf('.') + 1)} ${name}`)];
        let title = this.taken.has(short) ? long : short;
        for (let i = 2; this.taken.has(title); i++) title = `${long}_${i}`;
        this.taken.add(title);
        return title;
    }

    /** Each formula once, and whatever is asked for, a state that shows nothing in particular is better than none. */
    private tidy(wanted: readonly Wanted[]): Wanted[] {
        const needed = new Set(wanted.filter(w => w.isNeeded).map(w => w.formula)), all = [...new Set(wanted.map(w => w.formula)), TRUE];
        return [...new Set(all)].map(formula => ({ formula, isNeeded: needed.has(formula) }));
    }

    /** A variable for an instance of a type, which no name in an expression is. */
    private variable(type: string, ...within: Expression[]): string {
        const letter = type.slice(type.lastIndexOf('.') + 1)[0].toLowerCase();
        return this.unused([letter, 'x', 'y', 'z', ...Array.from({ length: 9 }, (_, i) => `x${i + 1}`)], ...within);
    }

    private unused(names: readonly string[], ...within: Expression[]): string {
        const used = new Set<string>();
        const visit = ({ name, args, domains = [] }: Expression) => {
            if (name) used.add(name);
            for (const { names, values } of domains) {
                for (const n of names) used.add(n.text);
                if (values) visit(values);
            }
            args.forEach(visit);
        };
        within.forEach(visit);
        return names.find(v => !used.has(v) && !this.schema.locations.has(v)) ?? 'subject';
    }

    private isMemberOf(owner: string): (name: string) => boolean {
        const { lineage, slots } = this.schema, types = lineage.get(owner)!, names = new Set(slots.flatMap(s => s.name && types.has(s.owner) ? [s.name] : []));
        return name => name === 'types' || name === 'instances' || names.has(name);
    }

    /** A formula in which a query can write everything. It has no context whose members a property could be about. */
    private spelled(body: Expression): Expression {
        if (!isMemberProperty(body)) return body;
        const isMember = this.isMemberOf(body.name), other = ['other', 'another', ...Array.from({ length: 9 }, (_, i) => `other${i + 1}`)].find(v => !isMember(v) && !this.schema.locations.has(v));
        return spelledOut(body, other!);
    }

    private ofInvariant({ owner, body }: Definition): Wanted[] {
        if (isMemberProperty(body)) return this.ofProperty(body);
        const loose = premiseOf(body, false), strict = premiseOf(body, true), isType = (name: string) => this.schema.classes.has(name), wanted: Wanted[] = [];
        if (owner) {
            const variable = this.variable(owner, body), isMember = this.isMemberOf(owner), writer = new Writer(isMember, variable);
            const about = (formulas: readonly string[]) => `some ${variable}: ${owner} | ${formulas.join(' and ')}`, given = (premise: Expression) => about([writer.write(premise)]);
            const paths = this.present(pathsIn(body, isMember), writer);
            const unlike = this.unlike(body, writer);
            if (unlike.length) wanted.push({ formula: about([...paths, ...unlike]), isNeeded: false });
            if (loose) wanted.push({ formula: given(loose), isNeeded: false });
            else if (paths.length) wanted.push({ formula: about(paths), isNeeded: false });
            if (strict) wanted.push({ formula: given(strict), isNeeded: true });
            wanted.push({ formula: `some ${owner}.instances`, isNeeded: true });
        } else {
            const type = typeIn(body, isType), writer = new Writer();
            if (loose) wanted.push({ formula: writer.write(loose), isNeeded: false });
            if (strict) wanted.push({ formula: writer.write(strict), isNeeded: true });
            else if (type) wanted.push({ formula: `some ${type}.instances`, isNeeded: false });
        }
        return this.tidy(wanted);
    }

    /** That each sum, least and greatest value is about different amounts. */
    private unlike(body: Expression, writer: Writer): string[] {
        return differing(body, name => this.unused([1, 2, 3, 4].map(i => `${name}${i + 1}`), body)).map(formula => `(${writer.write(formula)})`);
    }

    /** That each of some paths leads to something. */
    private present(paths: readonly Expression[], writer: Writer): string[] {
        return [...new Set(paths.map(path => `some ${writer.write(path)}`))];
    }

    private ofProperty({ op, name: owner, attributes }: MemberProperty): Wanted[] {
        const has = (...variables: string[]) => variables.flatMap(v => attributes.map(({ text }) => `some ${v}.${text}`)).join(' and ');
        return this.tidy([
            { formula: op === 'unique' ? `some x, y: ${owner} | x != y and ${has('x', 'y')}` : `some x: ${owner} | ${has('x')}`, isNeeded: op === 'acyclic' },
            { formula: `some ${owner}.instances`, isNeeded: true }
        ]);
    }

    /** One that is an instance, and one that could be and is not. */
    private ofType(type: string): Wanted[] {
        const above = getDirectGeneralizations(this.schema.classes.get(type)!).map(p => `${this.schema.vocabulary.key(p)}.instances`), is = `some ${type}.instances`;
        return [...above.length ? [{ formula: `${is} and some (${above.length > 1 ? `(${above.join(' & ')})` : above[0]} - ${type}.instances)`, isNeeded: false }] : [], { formula: is, isNeeded: true }];
    }

    /** An attribute or an end whose value a definition gives, together with whatever that is computed from. */
    private ofMember({ owner, name, kind, target }: Slot, body?: Expression): Wanted[] {
        const variable = this.variable(owner, ...body ? [body] : []), isMember = this.isMemberOf(owner), has = `some ${variable}.${name}`, others = `some x: ${owner}, y: ${target} | not (y in x.${name})`;
        const writer = new Writer(isMember, variable), read = body ? this.present(pathsIn(body, isMember), writer) : [], unlike = body ? this.unlike(body, writer) : [];
        const formula = (...parts: string[]) => `some ${variable}: ${owner} | ${[...new Set(parts)].join(' and ')}`;
        return [
            ...kind === 'entity' ? [{ formula: `(${formula(has)}) and (${others})`, isNeeded: false }] : [],
            ...unlike.length ? [{ formula: formula(has, ...read, ...unlike), isNeeded: false }] : [],
            ...read.length ? [{ formula: formula(has, ...read), isNeeded: false }] : [],
            { formula: formula(has), isNeeded: true }
        ];
    }

    private ofPairs({ owner, target, relation }: Slot): Wanted[] {
        return [{ formula: `some x: ${owner}, y: ${target} | ${owner}.${relation!.name}(x, y)`, isNeeded: true }];
    }
}

export const statementsOf = (schema: Schema): Statement[] => new Statements(schema).all;
export const independencesOf = (schema: Schema): Independence[] => new Statements(schema).independences;
