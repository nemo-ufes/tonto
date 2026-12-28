import { PRODUCTS, STATEMENT, treeOf, type Term, type Tree } from './tff.js';

/** A relation or an attribute of which each thing has at most one value, by its predicate. It is so if the text has all of these statements. */
export interface Single {
    readonly predicate: string;
    readonly by: readonly string[];
    /** Whether an axiom defines it, so that a state does not write its values. */
    readonly isDefined?: boolean;
}

/** What a solver says of a problem. A `model` has the form in which Vampire prints a finite one, or nothing if it cannot be written that way. */
export type Solved = { readonly op: 'proof'; /** Statements that are enough for it, if the solver says which. */ readonly from?: readonly string[] } | { readonly op: 'model'; readonly output?: string } | { readonly op: 'nothing' };

interface Declared { readonly args: readonly string[]; readonly result: string }

const SORTS: Record<string, string> = { $o: 'Bool', $rat: 'Real', $int: 'Int' };
const OPERATIONS: Record<string, string> = { $sum: '+', $difference: '-', $product: '*', $quotient: '/', $less: '<', $lesseq: '<=', $greater: '>', $greatereq: '>=', $to_rat: 'to_real', $distinct: 'distinct' };

/** With the parentheses that a statement has around it. */
const KNOWN = new Set(Object.values(PRODUCTS).flatMap(text => [text, `(${text})`]));

/** The words of the solver do not begin like this, nor does any that it makes up. */
const own = (name: string) => `$${name}`;
const sorted = (name: string) => SORTS[name] ?? own(name);
const joined = (op: string, args: readonly string[]): string => args.length > 1 ? `(${op} ${args.join(' ')})` : args[0];

function numeral(text: string): string {
    const [top, bottom] = text.replace('-', '').split('/'), size = bottom === undefined ? top : bottom === '1' ? `${top}.0` : `(/ ${top}.0 ${bottom}.0)`;
    return text.startsWith('-') ? `(- ${size})` : size;
}

/**
 * A problem that `tptp.ts` writes, for a solver that reads SMT-LIB and calculates.
 *
 * Where a thing has at most one value, the relation of things to values is written
 * as a function, with a predicate that says whether there is a value. Two values of the same
 * attribute are then the same term, and nothing has to be concluded to make them one.
 */
class Script {
    private readonly statements: { readonly name: string; readonly role: string; readonly body: string }[] = [];
    private readonly declared = new Map<string, Declared>();
    private readonly sorts: string[] = [];
    private readonly singles: ReadonlyMap<string, Single>;

    /** With `isSearch`, a finite situation is wanted and no proof. With `isNamed`, a proof says what it needs, for which the solver has to do without some of what makes it quick. */
    constructor(text: string, singles: readonly Single[], private readonly isSearch: boolean, private readonly isNamed = false, private readonly parts?: number) {
        for (const [, name, role, body] of text.matchAll(STATEMENT)) {
            if (role !== 'type') {
                // This solver knows what a product is, and only loses its way with more about it.
                if (!KNOWN.has(body)) this.statements.push({ name, role, body });
                continue;
            }
            const [, symbol, signature] = /^(\w+): ([^]*)$/.exec(body)!;
            if (signature === '$tType') { this.sorts.push(symbol); continue; }
            const [args, result] = signature.includes('>') ? signature.split(' > ') : ['', signature];
            this.declared.set(symbol, { args: args.match(/\$?\w+/g) ?? [], result });
        }
        const said = new Set(this.statements.map(s => s.name));
        this.singles = new Map(singles.filter(({ by }) => by.every(name => said.has(name))).map(single => [single.predicate, single]));
    }

    /** In a situation of finitely many things there are finitely many numbers that something has. Each has a place among them. */
    private isListed(name: string): boolean {
        return this.isSearch && !this.singles.has(name) && this.declared.get(name)!.args.length === 2 && this.declared.get(name)!.args[1] === '$rat';
    }

    /** Whether the values of an attribute are looked for among some numbers only. What is calculated from these can be another one. */
    private isStepped(name: string): boolean {
        return this.parts !== undefined && this.declared.get(name)!.args[1] === '$rat' && !this.singles.get(name)?.isDefined;
    }

    /** A number of the solver as a value, which is so many hundredths, for example. */
    private stepped(number: string): string {
        return this.parts === 1 ? `(to_real ${number})` : `(/ (to_real ${number}) ${this.parts}.0)`;
    }

    write(milliseconds: number): string {
        const { isSearch, isNamed } = this, lines = [`(set-option :timeout ${Math.max(1, Math.floor(milliseconds))})`, ...isNamed ? ['(set-option :produce-unsat-cores true)'] : []];
        lines.push(...this.sorts.map(sort => `(declare-sort ${own(sort)} 0)`), ...isSearch ? ['(declare-sort number 0)', '(declare-fun number.value (number) Real)'] : []);
        for (const [name, { args, result }] of this.declared) {
            const given = args.map(sorted);
            if (this.singles.has(name)) lines.push(`(declare-fun ${own(name)}.has (${given[0]}) Bool)`, `(declare-fun ${own(name)}.of (${given[0]}) ${this.isStepped(name) ? 'Int' : given[1]})`);
            else lines.push(`(declare-fun ${own(name)} (${(this.isListed(name) ? [given[0], 'number'] : given).join(' ')}) ${sorted(result)})`);
        }
        for (const { name, role, body } of this.statements) {
            const said = this.formula(treeOf(body)), claim = role === 'conjecture' ? `(not ${said})` : said;
            lines.push(isNamed ? `(assert (! ${claim} :named said.${name}))` : `(assert ${claim})`);
        }
        return [...lines, '(check-sat)', ...isSearch ? ['(get-model)'] : isNamed ? ['(get-unsat-core)'] : [], ''].join('\n');
    }

    private formula(tree: Tree): string {
        if (typeof tree === 'boolean') return String(tree);
        switch (tree.op) {
            case '~': return `(not ${this.formula(tree.arg)})`;
            case '&': case '|': return joined(tree.op === '&' ? 'and' : 'or', tree.args.map(arg => this.formula(arg)));
            case '=>': case '<=>': return joined(tree.op === '=>' ? '=>' : '=', (tree.args as readonly Tree[]).map(arg => this.formula(arg)));
            case '=': return joined('=', (tree.args as readonly Term[]).map(arg => this.term(arg)));
            case 'atom': return this.atom(tree.term);
            case '!': case '?': return `(${tree.op === '!' ? 'forall' : 'exists'} (${tree.variables.map(([name, sort]) => `(${name} ${sorted(sort)})`).join(' ')}) ${this.formula(tree.body)})`;
        }
    }

    private atom(term: Term): string {
        const [left, right] = term.args.map(arg => this.term(arg)), name = own(term.name);
        if (this.singles.has(term.name)) return `(and (${name}.has ${left}) (= ${right} ${this.isStepped(term.name) ? this.stepped(`(${name}.of ${left})`) : `(${name}.of ${left})`}))`;
        if (this.declared.has(term.name) && this.isListed(term.name)) return `(exists ((number number)) (and (${name} ${left} number) (= ${right} (number.value number))))`;
        return this.term(term);
    }

    private term({ name, args }: Term): string {
        if (/^-?\d/.test(name)) return numeral(name);
        const word = OPERATIONS[name] ?? (/^[A-Z]/.test(name) ? name : own(name));
        return args.length ? `(${word} ${args.map(arg => this.term(arg)).join(' ')})` : word;
    }

    // Answers.

    /** The statements of a proof, and those by which something in them has one value, if they are not among them. */
    proof(output: string): Solved {
        if (!this.isNamed) return { op: 'proof' };
        const from = [...(/^unsat\n\(([^)]*)\)/m.exec(output)?.[1] ?? '').matchAll(/said\.(\w+)/g)].map(match => match[1]), all = new Set(from), bodies = this.statements.filter(({ name }) => all.has(name)).map(({ body }) => body);
        const words = new Set(bodies.flatMap(body => body.match(/\w+/g) ?? []));
        const more = [...this.singles.values()].filter(({ predicate }) => words.has(predicate)).flatMap(({ by }) => by).filter(name => !all.has(name));
        return { op: 'proof', from: [...new Set([...from, ...more])] };
    }

    /** A model as Vampire prints a finite one, with the numbers that it has. */
    model(output: string): Solved {
        const model = readModel(output);
        if (!model) return { op: 'model' };
        const { sorts, evaluate } = model, lines: string[] = [], elements = new Map<string, readonly Value[]>(), names = new Map<Value, string>(), numbers = new Map<string, string>();
        try {
            for (const sort of this.sorts) {
                // The solver mentions no universe where it is indifferent what is in it.
                elements.set(sort, sorts.get(own(sort)) ?? []);
                for (const [i, element] of elements.get(sort)!.entries()) {
                    names.set(element, `fmb_${sort}_${i + 1}`);
                    lines.push(`tff(declare_fmb_${sort}_${i + 1},type,fmb_${sort}_${i + 1}:${sort}).`);
                }
            }
            const nameOf = (value: Value): string => {
                if (typeof value === 'string') return names.get(value) ?? fail();
                if (typeof value === 'boolean') return fail();
                const text = `${value[0]}/${value[1]}`, name = numbers.get(text) ?? `fmb_number_${numbers.size + 1}`;
                numbers.set(text, name);
                return name;
            };
            const rows: string[] = [];
            for (const [name, { args, result }] of this.declared) {
                if (!args.length) {
                    if (result !== '$o' && result !== '$rat' && result !== '$int') lines.push(`tff(${name}_definition,axiom,${name} = ${nameOf(evaluate(own(name), []))}).`);
                    continue;
                }
                // Functions say how many things there are, and what tells the kinds apart. A state calculates the first and knows the other.
                if (result !== '$o') continue;
                if (this.singles.has(name)) {
                    for (const x of elements.get(args[0]) ?? fail()) if (evaluate(`${own(name)}.has`, [x]) === true) rows.push(`${name}(${nameOf(x)},${nameOf(this.isStepped(name) ? stepped(evaluate(`${own(name)}.of`, [x]), this.parts!) : evaluate(`${own(name)}.of`, [x]))})`);
                    continue;
                }
                const isListed = this.isListed(name), places = args.map((sort, i) => i && isListed ? sorts.get('number') ?? [] : elements.get(sort) ?? fail());
                for (const values of combined(places)) if (evaluate(own(name), values) === true) rows.push(`${name}(${values.map((value, i) => nameOf(i && isListed ? evaluate('number.value', [value]) : value)).join(',')})`);
            }
            for (const [text, name] of numbers) lines.push(`tff(${name}_value,axiom,${name} = ${text}).`);
            return { op: 'model', output: `% SZS output start FiniteModel for problem\n${lines.join('\n')}\n${[...new Set(rows)].map(row => `    & ${row}`).join('\n')}\n% SZS output end FiniteModel for problem\n` };
        } catch (error) {
            if (error instanceof Unreadable) return { op: 'model' };
            throw error;
        }
    }
}

function* combined(places: readonly (readonly Value[])[]): Generator<Value[]> {
    if (!places.length) { yield []; return; }
    for (const rest of combined(places.slice(1))) for (const value of places[0]) yield [value, ...rest];
}

// Models.

/** Something of a sort by its name, a truth value, or a number as one whole number over another. */
type Value = string | boolean | readonly [bigint, bigint];
export type Expression = string | readonly Expression[];

/** A model that has a root of an equation as a number, or anything else that is no number of a state. */
class Unreadable extends Error {}
function fail(): never { throw new Unreadable(); }

interface Model { readonly sorts: ReadonlyMap<string, readonly string[]>; evaluate(name: string, args: readonly Value[]): Value }

export function expressionsOf(text: string): Expression[] {
    const stack: Expression[][] = [[]];
    for (const [token] of text.matchAll(/;[^\n]*|[()]|[^\s()]+/g)) {
        if (token.startsWith(';')) continue;
        if (token === '(') stack.push([]);
        else if (token === ')') { const done = stack.pop()!; stack.at(-1)?.push(done); } else stack.at(-1)!.push(token);
    }
    return stack[0];
}

const fraction = (top: bigint, bottom: bigint): Value => {
    let [a, b] = [top < 0n ? -top : top, bottom < 0n ? -bottom : bottom];
    while (b) [a, b] = [b, a % b];
    const sign = bottom < 0n ? -1n : 1n;
    return [sign * top / (a || 1n), sign * bottom / (a || 1n)];
};
const isNumber = (value: Value): value is readonly [bigint, bigint] => Array.isArray(value);
const stepped = (value: Value, parts: number): Value => isNumber(value) ? fraction(value[0], value[1] * BigInt(parts)) : fail();
const isSame = (a: Value, b: Value) => isNumber(a) && isNumber(b) ? a[0] * b[1] === b[0] * a[1] : a === b;

function readModel(output: string): Model | undefined {
    const text = /^\(\n[^]*?^\)$/m.exec(output)?.[0], [all] = text ? expressionsOf(text) : [];
    if (!all || typeof all === 'string') return undefined;
    const sorts = new Map<string, string[]>(), functions = new Map<string, { parameters: readonly string[]; body: Expression }>(), elements = new Set<string>();
    for (const one of all) {
        if (typeof one === 'string') continue;
        const [word, name, parameters, sort, body] = one as [string, string, Expression[], string, Expression];
        if (word.startsWith('declare')) { sorts.set(sort, [...sorts.get(sort) ?? [], name]); elements.add(name); }
        if (word.startsWith('define')) functions.set(name, { parameters: parameters.map(p => p[0] as string), body });
    }
    let steps = 0;
    const apply = (name: string, args: readonly Value[]): Value => {
        const known = functions.get(name) ?? fail();
        return of(known.body, new Map(known.parameters.map((p, i) => [p, args[i]])));
    };
    const each = (variables: readonly Expression[], body: Expression, scope: ReadonlyMap<string, Value>, stops: boolean): boolean => {
        const names = variables.map(v => v[0] as string);
        for (const values of combined(variables.map(v => sorts.get(v[1] as string) ?? fail()))) if (of(body, new Map([...scope, ...names.map((name, i) => [name, values[i]] as const)])) === stops) return stops;
        return !stops;
    };
    const of = (e: Expression, scope: ReadonlyMap<string, Value>): Value => {
        // One that takes this long is not worth it.
        if (++steps > 2_000_000) fail();
        if (typeof e === 'string') {
            if (scope.has(e)) return scope.get(e)!;
            if (e === 'true' || e === 'false') return e === 'true';
            if (elements.has(e)) return e;
            const [, whole, part = ''] = /^(\d+)(?:\.(\d+))?$/.exec(e) ?? [];
            return whole === undefined ? apply(e, []) : fraction(BigInt(whole + part), 10n ** BigInt(part.length));
        }
        const [word, ...args] = e as readonly [string, ...Expression[]];
        const value = (i: number) => of(args[i], scope), number = (i: number) => { const found = value(i); return isNumber(found) ? found : fail(); };
        switch (word) {
            case 'and': return args.every(arg => of(arg, scope) === true);
            case 'or': return args.some(arg => of(arg, scope) === true);
            case 'not': return value(0) !== true;
            case '=>': return value(0) !== true || value(1) === true;
            case 'ite': return value(0) === true ? value(1) : value(2);
            case '=': return isSame(value(0), value(1));
            case 'distinct': { const all = args.map((_, i) => value(i)); return all.every((a, i) => all.slice(i + 1).every(b => !isSame(a, b))); }
            case 'let': return of(args[1], new Map([...scope, ...(args[0] as readonly Expression[]).map(one => [one[0] as string, of(one[1], scope)] as const)]));
            case 'exists': case 'forall': return each(args[0] as readonly Expression[], args[1], scope, word === 'exists');
            case '<': case '<=': case '>': case '>=': {
                const [[a, b], [c, d]] = [number(0), number(1)], [left, right] = [a * d, c * b];
                return word === '<' ? left < right : word === '<=' ? left <= right : word === '>' ? left > right : left >= right;
            }
            case '+': return args.map((_, i) => number(i)).reduce(([a, b], [c, d]) => fraction(a * d + c * b, b * d) as [bigint, bigint]);
            case '*': return args.map((_, i) => number(i)).reduce(([a, b], [c, d]) => fraction(a * c, b * d) as [bigint, bigint]);
            case '-': { const [a, b] = number(0); if (args.length === 1) return [-a, b]; const [c, d] = number(1); return fraction(a * d - c * b, b * d); }
            case '/': { const [[a, b], [c, d]] = [number(0), number(1)]; return c ? fraction(a * d, b * c) : fail(); }
            case 'to_real': return value(0);
            default: return typeof word === 'string' && functions.has(word) ? apply(word, args.map((_, i) => value(i))) : fail();
        }
    };
    return { sorts, evaluate: apply };
}

/** The text to give to a solver, and what its answer to that means. */
export interface Asked { write(milliseconds: number): string; read(output: string): Solved }

/** What a solver decides. After an error it would speak of another problem than this one. */
const verdictOf = (output: string): string | undefined => /^(?:\(error|sat$|unsat$|unknown$)/m.exec(output)?.[0];

/** Whether there is a proof. Without one, a solver that ends says that there is none. */
export function proofBy(text: string, singles: readonly Single[], isNamed = false): Asked {
    const script = new Script(text, singles, false, isNamed);
    return { write: milliseconds => script.write(milliseconds), read: output => {
        const verdict = verdictOf(output);
        return verdict === 'unsat' ? script.proof(output) : { op: verdict === 'sat' ? 'model' : 'nothing' };
    } };
}

/** The numbers that a search has for the values of attributes: whole ones, which are the easiest to read, then hundredths, and then all. A state has no way to write a third. */
export const PARTS = [1, 100, undefined] as const;

/** A situation of finitely many things. A solver that gives up often has one that is right, and an evaluation tells. */
export function situationBy(text: string, singles: readonly Single[], parts?: number): Asked {
    const script = new Script(text, singles, true, false, parts);
    return { write: milliseconds => script.write(milliseconds), read: output => ['sat', 'unknown'].includes(verdictOf(output) ?? '') ? script.model(output) : { op: 'nothing' } };
}
