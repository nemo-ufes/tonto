/**
 * What tells the kinds of things apart in a problem that has one sort for all of them.
 * Predicates, functions and constants are called as in its text, and kinds by their number.
 */
export interface Division {
    /** The sort of all things. */
    readonly sort: string;
    /** The ultimate sortals. Whatever is of a type has one of them. */
    readonly kinds: readonly string[];
    /** Of each type and nature, the kinds of what can be of it. */
    readonly types: ReadonlyMap<string, readonly number[]>;
    /** Of each relation and attribute, the kinds that can be at either end, or nothing where that end has a value. */
    readonly fields: ReadonlyMap<string, readonly (readonly number[] | undefined)[]>;
    /** Of each closure, the relations that it takes steps in, some of them backwards, and what tells which of two things is nearer to its end. */
    readonly closures: ReadonlyMap<string, { readonly steps: readonly { readonly field: string; readonly isTurned: boolean }[]; readonly nearer?: string }>;
    /** The kind of each thing that has a name. */
    readonly constants: ReadonlyMap<string, number>;
    /** The statements that say what a function counts, by their names. */
    readonly counts: ReadonlyMap<string, string>;
    /** The statements that say nothing once each kind has a sort of its own. */
    readonly needless: ReadonlySet<string>;
}

/** The same problem with a sort for each kind, and how to read a model of it as one of the problem that it was. */
export interface Sorted { readonly text: string; read(output: string): string }

interface Term { readonly name: string; readonly args: readonly Term[] }
type Tree = boolean
    | { readonly op: '~'; readonly arg: Tree }
    | { readonly op: '&' | '|'; readonly args: readonly Tree[] }
    | { readonly op: '=>' | '<=>' | '='; readonly args: readonly [Tree, Tree] | readonly [Term, Term] }
    | Quantified
    | { readonly op: 'atom'; readonly term: Term };
interface Quantified { readonly op: '!' | '?'; readonly variables: readonly (readonly [string, string])[]; readonly body: Tree }
type Equation = { readonly op: '='; readonly args: readonly [Term, Term] };
type Arrow = { readonly op: '=>' | '<=>'; readonly args: readonly [Tree, Tree] };
interface Statement { readonly name: string; readonly role: string; readonly body: string }
/** The kinds of the variables that are decided. */
type Kinds = ReadonlyMap<string, number>;
type Combination = readonly number[];

const STATEMENT = /^tff\((\w+), (\w+),\s*([^]*?)\)\.(?: *%.*)?$/gm, TOKEN = /\s*(\$?\w+|<=>|=>|!=|[()[\],:&|~=!?])/y;

/** Trees are not changed, so problems with the same statements share them. */
const trees = new Map<string, Tree>(), SOME = 5_000;

function treeOf(text: string): Tree {
    const known = trees.get(text);
    if (known !== undefined) return known;
    if (trees.size > SOME) trees.clear();
    const tree = new Reader(text).read();
    trees.set(text, tree);
    return tree;
}

/** Reads what `tptp.ts` writes. */
class Reader {
    private readonly tokens: string[] = [];
    private at = 0;

    constructor(text: string) {
        TOKEN.lastIndex = 0;
        for (let found = TOKEN.exec(text); found; found = TOKEN.exec(text)) this.tokens.push(found[1]);
    }

    read(): Tree {
        const tree = this.formula();
        if (this.at < this.tokens.length) throw new Error(`Unexpected ${this.tokens[this.at]}`);
        return tree;
    }

    private is(token: string): boolean {
        if (this.tokens[this.at] !== token) return false;
        this.at++;
        return true;
    }

    private expect(token: string): void {
        if (!this.is(token)) throw new Error(`Expected ${token} and not ${this.tokens[this.at]}`);
    }

    private formula(): Tree {
        const first = this.unit(), op = this.tokens[this.at];
        if (op === '&' || op === '|') {
            const args = [first];
            while (this.is(op)) args.push(this.unit());
            return { op, args };
        }
        if (op !== '=>' && op !== '<=>') return first;
        this.at++;
        return { op, args: [first, this.unit()] };
    }

    private unit(): Tree {
        const op = this.tokens[this.at];
        if (this.is('~')) return { op: '~', arg: this.unit() };
        if (this.is('(')) {
            const inner = this.formula();
            this.expect(')');
            return inner;
        }
        if (op === '!' || op === '?') {
            this.at++;
            this.expect('[');
            const variables: [string, string][] = [];
            do {
                const name = this.tokens[this.at++];
                this.expect(':');
                variables.push([name, this.tokens[this.at++]]);
            } while (this.is(','));
            this.expect(']');
            this.expect(':');
            return { op, variables, body: this.unit() };
        }
        const left = this.term();
        if (this.is('=')) return { op: '=', args: [left, this.term()] };
        if (this.is('!=')) return { op: '~', arg: { op: '=', args: [left, this.term()] } };
        return left.name === '$true' || (left.name === '$false' ? false : { op: 'atom', term: left });
    }

    private term(): Term {
        const name = this.tokens[this.at++], args: Term[] = [];
        if (this.is('(')) {
            do args.push(this.term()); while (this.is(','));
            this.expect(')');
        }
        return { name, args };
    }
}

/** Of all that is written as an operand, only an equation begins with a word and has an equals sign. */
const denied = (said: string | boolean): string | boolean => typeof said === 'boolean' ? !said : !/^[$\w]/.test(said) || !said.includes('=') ? `~ ${said}` : said.includes(' != ') ? said.replace(' != ', ' = ') : said.replace(' = ', ' != ');

const not = (tree: Tree): Tree => typeof tree === 'boolean' ? !tree : tree.op === '~' ? tree.arg : { op: '~', arg: tree };

/** One that decides the whole leaves the others out, which are then not written at all. */
function joined(op: '&' | '|', parts: Iterable<() => string | boolean>): string | boolean {
    const decides = op === '|', kept = new Set<string>();
    for (const part of parts) {
        const said = part();
        if (said === decides) return said;
        if (typeof said === 'string') kept.add(said);
    }
    return kept.size > 1 ? `(${[...kept].join(` ${op} `)})` : kept.size ? [...kept][0] : !decides;
}

/** Which kinds the things can have that a predicate holds of. */
class Extent {
    private known = new Map<string, boolean>();
    private ends: (readonly number[])[] = [];

    constructor(private all: Combination[]) {}

    get combinations(): readonly Combination[] { return this.all; }

    set combinations(all: readonly Combination[]) {
        this.all = [...all];
        this.known = new Map();
        this.ends = [];
    }

    /** The kinds at one of the places. */
    at(place: number): readonly number[] {
        return this.ends[place] ??= [...new Set(this.all.map(one => one[place]))];
    }

    /** Some of the kinds can be open. */
    admits(kinds: readonly (number | undefined)[]): boolean {
        const key = kinds.join(), known = this.known.get(key) ?? this.all.some(one => one.every((kind, i) => kinds[i] === undefined || kinds[i] === kind));
        this.known.set(key, known);
        return known;
    }
}

/** How much longer the text may be, and how long it may be in any case. */
const LONGER = 4, SHORT = 400_000;
/** How many combinations of kinds may be looked at. Four things of forty kinds can be combined in millions of ways. */
const MOST = 50_000;

class TooLong extends Error {}

/**
 * Gives each kind of thing a sort of its own.
 *
 * A search for a finite model tries a number of things after the other, and for each number every way to
 * say what they are. With one sort, a state of five persons and four bicycles has nine things, and each
 * relation can hold of any pair of them. With two sorts it holds of a person and a bicycle, or not at all.
 *
 * "Everything that is so and so" then speaks of the things of each kind in turn. Whatever is false of things of
 * a kind goes from the text, and with it most of the repetitions: a type or a relation has only a few kinds.
 * That it can have no others is an assumption at worst: the text says the same as before of
 * those situations in which it is so. Whoever finds one has found one for the problem that it was.
 *
 * There is none if the text would become much longer.
 */
export function sortedBy(text: string, division: Division): Sorted | undefined {
    try {
        return new Sorter(text, division).sorted();
    } catch (error) {
        if (error instanceof TooLong) return undefined;
        throw error;
    }
}

class Sorter {
    private readonly statements: Statement[] = [];
    /** Of each predicate, function and constant that has to do with things: the sorts of its arguments, and its own. */
    private readonly signatures = new Map<string, { readonly args: readonly string[]; readonly result: string }>();
    private readonly extents = new Map<string, Extent>();
    private readonly taken: Set<string>;
    private readonly sorts: readonly string[];
    private readonly every: readonly number[];
    /** The names for each predicate and function with each combination of kinds that the text mentions. */
    private readonly names = new Map<string, { readonly name: string; readonly of: string; readonly kinds: Combination }>();
    /** The functions among them, of which it still has to be said what they count. */
    private readonly counted: { readonly of: string; readonly kinds: Combination }[] = [];
    private looked = 0;
    private readonly length: number;

    constructor(private readonly text: string, private readonly division: Division) {
        this.length = Math.max(text.length * LONGER, SHORT);
        for (const [, name, role, body] of text.matchAll(STATEMENT)) {
            this.statements.push({ name, role, body });
            if (role !== 'type') continue;
            const [, symbol, signature] = /^(\w+): ([^]*)$/.exec(body)!, [args, result] = signature.includes('>') ? signature.split(' > ') : ['', signature];
            this.signatures.set(symbol, { args: args.match(/\$?\w+/g) ?? [], result });
        }
        this.taken = new Set(text.match(/\$?\w+/g));
        this.every = division.kinds.map((_, i) => i);
        this.sorts = division.kinds.map(kind => this.unused(`${division.sort}_${kind}`));
    }

    private look(combinations = 1): void {
        this.looked += combinations;
        if (this.looked > MOST) throw new TooLong();
    }

    private unused(wanted: string): string {
        while (this.taken.has(wanted)) wanted += '_';
        this.taken.add(wanted);
        return wanted;
    }

    sorted(): Sorted {
        const { division: { counts, needless, sort, constants } } = this, lines: string[] = [];
        this.findExtents();
        let length = 0;
        const add = (name: string, role: string, said: string | boolean) => {
            // Without a goal, the question would be another one.
            if (said === true && role !== 'conjecture') return;
            lines.push(`tff(${name}, ${role}, ${typeof said === 'boolean' ? `$${said}` : said}).`);
            length += lines.at(-1)!.length;
            if (length > this.length) throw new TooLong();
        };
        const counting = new Map<string, Statement[]>();
        for (const one of this.statements) {
            if (one.role === 'type' || needless.has(one.name)) continue;
            const counted = counts.get(one.name);
            if (counted !== undefined) counting.set(counted, [...counting.get(counted) ?? [], one]);
            else add(one.name, one.role, this.write(treeOf(one.body), new Map()));
        }
        // Something is counted only for those kinds that the rest asks about, and a count can lead to others.
        for (let next = this.counted.pop(); next; next = this.counted.pop()) for (const { name, role, body } of counting.get(next.of) ?? []) add(this.unused(name), role, this.count(treeOf(body), next.of, next.kinds));
        const declarations = this.sorts.map(name => `tff(${this.unused(`${name}_decl`)}, type, ${name}: $tType).`), declare = (name: string, args: readonly string[], result: string) =>
            declarations.push(`tff(${this.unused(`${name}_decl`)}, type, ${name}: ${args.length > 1 ? `(${args.join(' * ')}) > ` : args.length ? `${args[0]} > ` : ''}${result}).`);
        for (const [name, { args, result }] of this.signatures) {
            if (name === sort || args.includes(sort)) continue;
            declare(name, args, result === sort ? this.sorts[constants.get(name)!] : result);
        }
        for (const { name, of, kinds } of this.names.values()) {
            const { args, result } = this.signatures.get(of)!, rest = [...kinds];
            declare(name, args.map(arg => arg === sort ? this.sorts[rest.shift()!] : arg), result);
        }
        return { text: `${[...declarations, ...lines].join('\n')}\n`, read: output => this.read(output) };
    }

    /** A model with the names of the problem that it was. Its things are of one sort again. */
    private read(output: string): string {
        const names = new Map([...this.names.values()].map(({ name, of }) => [name, of])), { sort } = this.division;
        let things = 0;
        for (const [, thing, own] of output.matchAll(/^tff\(declare_\w+,type,(fmb_\w+):(\w+)\)\./gm)) if (this.sorts.includes(own)) names.set(thing, `fmb_${sort}_${++things}`);
        for (const own of this.sorts) names.set(own, sort);
        return output.replace(/\b[a-z]\w*/g, word => names.get(word) ?? word);
    }

    // What can be of which kind.

    private findExtents(): void {
        const { types, fields, closures } = this.division, { extents } = this;
        for (const [name, kinds] of types) extents.set(name, new Extent(kinds.map(kind => [kind])));
        for (const [name, ends] of fields) extents.set(name, new Extent(ends.reduce<Combination[]>((all, kinds) => kinds ? all.flatMap(one => kinds.map(kind => [...one, kind])) : all, [[]])));
        // Whatever a declaration or a definition says of an instance or a link, it says of the kinds too.
        const narrowing = this.statements.flatMap(({ role, body }) => {
            const tree = role === 'axiom' && /^[^(]*\(\w+\([\w, ]*\) <?=> /.test(body) && treeOf(body), arrow = tree && tree !== true && tree.op === '!' ? tree.body as Arrow : undefined;
            if (!arrow || arrow.op !== '=>' && arrow.op !== '<=>') return [];
            const given = arrow.args[0];
            if (typeof given === 'boolean' || given.op !== 'atom' || !extents.has(given.term.name)) return [];
            const names = this.things(given.term).map(arg => arg.name), own = new Set((tree as Quantified).variables.map(([name]) => name));
            return new Set(names).size === names.length && names.every(name => own.has(name)) ? [{ extent: extents.get(given.term.name)!, names, says: arrow.args[1] }] : [];
        });
        for (let isOpen = true; isOpen;) {
            isOpen = false;
            this.close(closures);
            for (const { extent, names, says } of narrowing) {
                this.look(extent.combinations.length);
                const kept = extent.combinations.filter(kinds => this.simplify(says, new Map(names.map((name, i) => [name, kinds[i]]))) !== false);
                if (kept.length === extent.combinations.length) continue;
                extent.combinations = kept;
                isOpen = true;
            }
        }
    }

    /** The kinds at the ends of the paths that there can be. */
    private close(closures: Division['closures']): void {
        for (const [name, { steps, nearer }] of closures) {
            const next = new Map<number, Set<number>>();
            for (const { field, isTurned } of steps) for (const [a, b] of this.extents.get(field)!.combinations) {
                const [from, to] = isTurned ? [b, a] : [a, b];
                next.set(from, (next.get(from) ?? new Set()).add(to));
            }
            const paths = [...next].flatMap(([from, first]) => {
                const reached = new Set(first);
                for (const middle of reached) next.get(middle)?.forEach(to => reached.add(to));
                return [...reached].map(to => [from, to]);
            });
            this.extents.set(name, new Extent(paths));
            this.look(paths.length * (nearer ? paths.length : 1));
            if (nearer) this.extents.set(nearer, new Extent(paths.flatMap(([a, to]) => paths.flatMap(([b, end]) => end === to ? [[to, a, b]] : []))));
        }
    }

    private things({ name, args }: Term): readonly Term[] {
        const signature = this.signatures.get(name);
        return args.filter((_, i) => signature?.args[i] === this.division.sort);
    }

    private kindOf({ name }: Term, kinds: Kinds): number | undefined {
        return kinds.get(name) ?? this.division.constants.get(name);
    }

    /** What is left of a formula where the kinds of some variables are known. */
    private simplify(tree: Tree, kinds: Kinds): Tree {
        if (typeof tree === 'boolean') return tree;
        switch (tree.op) {
            case '~': return not(this.simplify(tree.arg, kinds));
            case '&': case '|': {
                const ends = tree.op === '|', args: Tree[] = [];
                for (const arg of tree.args) {
                    const one = this.simplify(arg, kinds);
                    if (one === ends) return ends;
                    if (one !== !ends) args.push(one);
                }
                return args.length > 1 ? { op: tree.op, args } : args[0] ?? !ends;
            }
            case '=>': case '<=>': {
                const [left, right] = tree.args as Arrow['args'], a = this.simplify(left, kinds);
                if (tree.op === '=>' && a === false) return true;
                const b = this.simplify(right, kinds);
                if (a === true) return b;
                if (b === false) return not(a);
                if (b === true) return tree.op === '=>' || a;
                return a === false ? not(b) : { op: tree.op, args: [a, b] };
            }
            case '=': {
                const [a, b] = tree.args as Equation['args'], [one, other] = [a, b].map(term => this.kindOf(term, kinds));
                return one !== undefined && other !== undefined && one !== other ? false : !a.args.length && a.name === b.name || tree;
            }
            case 'atom': {
                const extent = this.extents.get(tree.term.name);
                return !extent || extent.admits(this.things(tree.term).map(arg => this.kindOf(arg, kinds))) ? tree : false;
            }
            case '!': case '?': {
                const own = tree.variables.some(([name]) => kinds.has(name)) ? new Map([...kinds].filter(([name]) => !tree.variables.some(([variable]) => variable === name))) : kinds, body = this.simplify(tree.body, own);
                return typeof body === 'boolean' ? body : { ...tree, body };
            }
        }
    }

    // Text. A connective has parentheses around it, so what is written is an operand anywhere.

    private write(tree: Tree, kinds: Kinds): string | boolean {
        if (typeof tree === 'boolean') return tree;
        switch (tree.op) {
            case '~': return denied(this.write(tree.arg, kinds));
            case '&': case '|': return joined(tree.op, tree.args.map(arg => () => this.write(arg, kinds)));
            case '=>': case '<=>': {
                const [a, b] = (tree.args as Arrow['args']).map(arg => this.write(arg, kinds));
                if (tree.op === '=>' && (a === false || b === true)) return true;
                if (a === true) return b;
                if (b === true) return a;
                return a === false ? denied(b) : b === false ? denied(a) : `(${a} ${tree.op} ${b})`;
            }
            case '=': {
                const said = this.simplify(tree, kinds), [a, b] = (tree.args as Equation['args']);
                return typeof said === 'boolean' ? said : `${this.term(a, kinds)} = ${this.term(b, kinds)}`;
            }
            case 'atom': return this.simplify(tree, kinds) !== false && this.term(tree.term, kinds);
            case '!': case '?': return this.split(tree, kinds);
        }
    }

    /** Each sort has something of it, so what holds regardless of a variable needs no quantifier. */
    private quantified({ op, variables }: Quantified, body: string | boolean, kinds: Kinds): string | boolean {
        if (typeof body === 'boolean') return body;
        const words = new Set(body.match(/\b[A-Z]\w*/g)), bound = variables.filter(([name]) => words.has(name)).map(([name, sort]) => `${name}: ${sort === this.division.sort ? this.sorts[kinds.get(name)!] : sort}`);
        return bound.length ? `${op} [${bound.join(', ')}]: ${/^[(~!?]/.test(body) || !body.includes('=') ? body : `(${body})`}` : body;
    }

    /** What is said of all things is said of those of each kind, and the same for some things. */
    private split(tree: Quantified, outer: Kinds): string | boolean {
        const things = tree.variables.filter(([, sort]) => sort === this.division.sort).map(([name]) => name);
        const parts = function* (this: Sorter, i: number, body: Tree, kinds: Kinds): Generator<() => string | boolean> {
            this.look();
            if (typeof body === 'boolean') yield () => body;
            else if (i === things.length) yield () => this.quantified(tree, this.write(body, kinds), kinds);
            else for (const kind of this.kindsFor(things[i], tree.op, body)) {
                const known = new Map(kinds).set(things[i], kind);
                yield* parts.call(this, i + 1, this.simplify(body, known), known);
            }
        };
        const kinds = new Map(outer);
        for (const [name] of tree.variables) kinds.delete(name);
        return joined(tree.op === '!' ? '&' : '|', parts.call(this, 0, tree.body, kinds));
    }

    /** The kinds of a variable of which a formula is not settled at once: nothing is said of the others, or there is nothing of them. */
    private kindsFor(variable: string, op: Quantified['op'], body: Exclude<Tree, boolean>): readonly number[] {
        const given = op === '?' ? body : body.op === '=>' ? (body.args as Arrow['args'])[0] : body.op === '~' ? body.arg : undefined;
        let least = this.every;
        if (given && typeof given === 'object') for (const part of given.op === '&' ? given.args : [given]) {
            if (typeof part === 'boolean' || part.op !== 'atom') continue;
            const place = this.things(part.term).findIndex(arg => arg.name === variable), kinds = place < 0 ? undefined : this.extents.get(part.term.name)?.at(place);
            if (kinds && kinds.length < least.length) least = kinds;
        }
        return least;
    }

    private term(term: Term, kinds: Kinds): string {
        const { name, args } = term, things = this.things(term), own = things.length ? this.named(name, things.map(arg => this.kindOf(arg, kinds)!)) : name;
        return args.length ? `${own}(${args.map(arg => this.term(arg, kinds)).join(', ')})` : own;
    }

    private named(of: string, kinds: Combination): string {
        const key = `${of} ${kinds.join(' ')}`, known = this.names.get(key);
        if (known) return known.name;
        const name = this.unused(`${of}_${kinds.join('_')}`);
        this.names.set(key, { name, of, kinds });
        if (this.signatures.get(of)!.result !== '$o') this.counted.push({ of, kinds });
        return name;
    }

    /** What a function counts, for some kinds of whatever that depends on. */
    private count(tree: Tree, of: string, combination: Combination): string | boolean {
        if (typeof tree === 'boolean' || tree.op !== '!') return this.write(tree, new Map());
        const body = tree.body as Arrow | Equation, says = (body.op === '=' ? body : body.args[1]) as Equation, counted = says.args.find(term => term.name === of)!;
        const kinds = new Map(this.things(counted).map((arg, i) => [arg.name, combination[i]])), [own, others] = [true, false].map(isOwn => tree.variables.filter(([name]) => kinds.has(name) === isOwn));
        // A sum goes from one thing to the next, which can be of any kind.
        if (others.some(([, sort]) => sort === this.division.sort)) return this.quantified({ ...tree, variables: own }, this.split({ ...tree, variables: others }, kinds), kinds);
        return this.quantified(tree, this.write(this.simplify(tree.body, kinds), kinds), kinds);
    }
}
