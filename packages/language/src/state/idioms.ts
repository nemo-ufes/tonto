import { STEREOTYPES } from '../validation/stereotype-model.js';
import { conditions, type Format } from './recovery.js';
import { comparisons, connectives, givesTypes, isName, operators, propositions, quantifiers, quoted, type Proposition, type Token } from './syntax.js';

/**
 * What people and models write from the habit of OCL, Alloy, logic or a
 * programming language, said in this one. Where a parser stops explains none
 * of it: `items->size() > 1` goes wrong at the second `>`, after `items-` was
 * read as a name.
 */
export interface Translation {
    text: string;
    /** What to write, for what was written. */
    said: string;
    /** Where that begins in the original text. */
    at: number;
    /** Whether it says the same thing, and nothing that only the author can decide. */
    isSafe: boolean;
}

interface Step {
    from: number;
    to: number;
    text: string;
    said?: string;
    isGuess?: boolean;
    /** Whether it counts values where other languages can also measure a text, as in `name.size()`. */
    isLength?: boolean;
}

/** What the same operator is called in other languages, the longest spelling first. */
export const foreign: ReadonlyArray<readonly [written: string, ...meant: string[]]> = [
    ['<=>', 'iff'], ['<->', 'iff'], ['&&', 'and'], ['||', 'or'], ['===', '='], ['==', '='], ['=>', '>=', 'implies'], ['->', 'implies'], ['<>', '!='], ['=<', '<='],
    ['⇔', 'iff'], ['↔', 'iff'], ['⇒', 'implies'], ['→', 'implies'], ['∧', 'and'], ['∨', 'or'], ['¬', 'not'], ['≠', '!='], ['≤', '<='], ['≥', '>='],
    ['∀', 'all'], ['∃!', 'one'], ['∃', 'some'], ['∈', 'in'], ['∉', 'not in'], ['⊆', 'subsets'], ['∩', '&'], ['∪', '+'], ['!', 'not']
];
export const quantified: Readonly<Record<string, string>> = { forall: 'all', every: 'all', each: 'all', foreach: 'all', exists: 'some', any: 'some' };

const lookup = <T>(table: Readonly<Record<string, T>>, word: string): T | undefined => Object.hasOwn(table, word) ? table[word] : undefined;
const named = <T extends string>(...entries: [T, string][]): Readonly<Record<string, T>> =>
    Object.fromEntries(entries.flatMap(([meaning, words]) => words.split(' ').map(word => [word, meaning])));

/** What functions, methods and properties of a set ask. */
const questions = named(['count', 'size count length len card cardinality'], ['no', 'isEmpty empty isNull isUndefined oclIsUndefined'],
    ['some', 'notEmpty nonEmpty isNotEmpty isDefined defined isPresent exists'], ['same', 'asSet asBag asSequence asOrderedSet toSet toList'], ['instances', 'allInstances']);
/** What a method asks with another set or a type. */
const relating = named(['in', 'includes contains has'], ['not in', 'excludes'], ['subsets', 'includesAll containsAll'], ['apart', 'excludesAll disjoint disjointFrom isDisjointFrom disjointWith isDisjoint'], ['+', 'union'],
    ['&', 'intersection intersect'], ['-', 'difference minus'], ['type', 'oclIsKindOf oclIsTypeOf isKindOf isInstanceOf instanceOf'], ['filter', 'oclAsType'], ['step', 'collect map']);
/** What stands between two sets elsewhere, where this language has another word or the other order. */
const between = named(['overlaps', 'overlaps overlap intersects intersect'], ['in', 'contains includes'], ['not in', 'excludes'], ['disjoint', 'disjointFrom disjointWith isDisjointFrom'],
    ['subsets', 'subsetOf isSubsetOf includedIn'], ['+', 'union'], ['&', 'intersection'], ['-', 'minus']);
/** What a method does with a variable, as in `items->forAll(i | …)`. */
const iterating = named(['all', 'forAll all every'], ['some', 'exists any some'], ['one', 'one'], ['no', 'none'], ['select', 'select filter'], ['reject', 'reject'], ['step', 'collect map']);
/** What calculates one value from several. */
const calculating = named(['sum', 'sum'], ['min', 'min minimum'], ['max', 'max maximum'], ['average', 'avg average mean']);
const lengths = ['size', 'length', 'len'];
const absent = ['null', 'nil', 'none', 'undefined'];

/** The words that other languages begin a statement with. */
const headed = named(['invariant', 'inv axiom constraint rule fact always'], ['conjecture', 'assert assertion theorem lemma check claim'], ['independence', 'independent']);
const defining = ['define', 'def', 'definition', 'derive'], predicates = ['pred', 'predicate', 'fun', 'func', 'function'];
const individuals = ['individual', 'object', 'instance', 'entity'];
const typed = ['instanceOf', 'instanceof', 'isa', 'is'];

const closing: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const isCapital = (word: string) => /^\p{Lu}/u.test(word);

/** One line of a text, short enough to quote. */
function brief(text: string): string {
    const line = text.trim().replace(/\s+/g, ' ');
    return line.length > 70 ? `${line.slice(0, 48).trimEnd()} … ${line.slice(-16).trimStart()}` : line;
}
const instead = (written: string, meant: string) => `Write "${brief(meant)}" for "${brief(written)}".`;

/** How to write a total, where nothing says what it is taken of. */
export const howToTotal = (name: string) => `Write what each value is taken from before the bar, as in ${lookup(calculating, name) === 'average' ? '"(sum i: items | i.price) / #items"' : `"${lookup(calculating, name)} i: items | i.price"`}.`;

/** `sum x: items | x.price` for the values of `items.price`, of which equal ones count each. An attribute of a single thing, such as `self.grades`, is a set of its own. */
function totalOf(kind: string, path: string, x: string, isSingle: (name: string) => boolean): string {
    const [, owner = '', member = ''] = /^(.*)\.(\w+)$/s.exec(path) ?? [], isOfEach = owner && !isSingle(owner);
    const [things, value] = isOfEach ? [owner, `${x}.${member}`] : [path, x];
    return kind === 'average' ? `(sum ${x}: ${things} | ${value}) / #${things}` : `${kind} ${x}: ${things} | ${value}`;
}

/** What to write for a function or a method of another language, if a name is one. The argument is a path, where it is known. What is no member can only be a variable or an individual there. */
export function meaningOf(name: string, args: number, argument?: string, isMember: (name: string) => boolean = () => true): string | undefined {
    const last = name.slice(name.lastIndexOf('.') + 1), isMethod = name !== last, path = isMethod ? name.slice(0, -last.length - 1) : argument ?? 'items', x = argument ?? 'x';
    const question = lookup(questions, last), related = lookup(relating, last);
    const total = lookup(calculating, last), of = isMethod ? path : argument;
    if (total && args <= (isMethod ? 0 : 1)) return of ? instead(`${name}(${isMethod ? '' : of})`, totalOf(total, of, 'x', name => name === 'self' || /^\w+$/.test(name) && !isMember(name))) : howToTotal(last);
    if (['min', 'max'].includes(total!) && !isMethod && args > 1) return `Write "${total} x: {…, …} | x" for the ${total === 'min' ? 'least' : 'greatest'} of several values.`;
    const meant = question && args === (isMethod ? 0 : 1) ? { count: `#${path}`, no: `no ${path}`, some: `some ${path}`, same: path, instances: `${path}.instances` }[question]
        : isMethod && related && args === 1 ? { in: `${x} in ${path}`, 'not in': `${x} not in ${path}`, subsets: `${x} subsets ${path}`, apart: `${path} disjoint ${x}`, '+': `${path} + ${x}`,
            '&': `${path} & ${x}`, '-': `${path} - ${x}`, type: `${argument ?? 'Type'}(${path})`, filter: `${path}[${argument ?? 'Type'}]`, step: `${path}.${x}` }[related] : undefined;
    return meant && instead(`${name}(${isMethod ? args ? x : '' : path})`, meant);
}

/** What to write where a path goes on with the property of a set. */
export const propertyOf = (name: string): string | undefined => lookup(questions, name) === 'count' ? 'Write "#" before the path for how many values it has.' : undefined;

/** An arrow of OCL that the lexer takes apart without an error, as in `items->isEmpty()`. */
export const misread = (text: string): { offset: number; name: string } | undefined => {
    const found = text.includes('->') ? arrowed.exec(masked(text)) : undefined;
    return found ? { offset: found.index, name: /^\w+/.exec(text.slice(found.index + found[0].length))![0] } : undefined;
};
export const isTotal = (name: string) => lookup(calculating, name) !== undefined;

export const isAbsent = (name: string) => absent.includes(name.toLowerCase());

/** The tokens of a text, and the parts of an expression that they make up. */
class Reader {
    readonly tokens: readonly Token[];

    constructor(readonly text: string, tokenize: (text: string) => Token[]) { this.tokens = tokenize(text); }

    word(i: number): string { return this.tokens[i]?.text ?? ''; }
    start(i: number): number { return i < 0 ? 0 : this.tokens[i]?.offset ?? this.text.length; }
    end(i: number): number { return this.start(i) + this.word(i).length; }
    /** The text of some tokens, with whatever is between them. */
    slice(from: number, to: number): string { return from < to ? this.text.slice(this.start(from), this.end(to - 1)) : ''; }
    /** Whether nothing stands between a token and the one before it. */
    isAttached(i: number): boolean { return this.end(i - 1) === this.start(i); }

    /** The bracket that closes the one at a token, or the end of the text. */
    closing(i: number): number {
        for (let j = i, depth = 0; j < this.tokens.length; j++) {
            if (Object.hasOwn(closing, this.word(j))) depth++;
            else if (Object.values(closing).includes(this.word(j)) && !--depth) return j;
        }
        return this.tokens.length;
    }

    private opening(i: number): number {
        for (let j = i, depth = 0; j >= 0; j--) {
            if (Object.values(closing).includes(this.word(j))) depth++;
            else if (Object.hasOwn(closing, this.word(j)) && !--depth) return j;
        }
        return 0;
    }

    /** Where the path begins that ends before a token, as in `self.items[Book]` or `(a + b).c`. */
    path(before: number): number {
        let i = before - 1;
        for (;;) {
            if (this.tokens[i]?.closure) i--;
            if (Object.values(closing).includes(this.word(i))) {
                i = this.opening(i);
                if (this.word(i) !== '{' && isName(this.word(i - 1))) i--;
            }
            if (this.word(i - 1) !== '.') return Math.max(i, 0);
            i -= 2;
        }
    }

    /** The token after a dotted name. A dot before a space ends a domain, as in `∀p: Purchase. …`. */
    afterName(i: number): number {
        while (this.word(i + 1) === '.' && this.isAttached(i + 2) && isName(this.word(i + 2))) i += 2;
        return i + 1;
    }

    /** The first token from a place that is one of these, outside any bracket. */
    find(from: number, to: number, words: readonly string[]): number {
        for (let i = from; i < to; i++) {
            if (words.includes(this.word(i)) && this.word(i - 1) !== '.') return i;
            if (Object.hasOwn(closing, this.word(i))) i = this.closing(i);
        }
        return to;
    }

    /** Where the formula ends that a token belongs to: at the bracket around it, or before the next statement. */
    formulaEnd(from: number): number {
        for (let i = from; i < this.tokens.length; i++) {
            if (Object.values(closing).includes(this.word(i)) || i > from && this.heads(i)) return i;
            if (Object.hasOwn(closing, this.word(i))) i = this.closing(i);
        }
        return this.tokens.length;
    }

    /** Whether a condition or a definition begins here, as in `inv positive: …`. */
    heads(i: number): boolean {
        if (this.word(i) === 'definition' && this.word(i + 1) === ':') return this.word(i - 1) !== '.';
        const isHead = conditions.includes(this.word(i)) || lookup(headed, this.word(i)) !== undefined;
        const next = /^[\p{L}_"']/u.test(this.word(i + 1)) ? i + 2 : i + 1;
        return isHead && this.word(i - 1) !== '.' && (this.word(next) === ':' || next > i + 1 && ['{', '='].includes(this.word(next)));
    }

    /** Whether a formula can begin here. */
    opens(i: number): boolean {
        return !i || ['(', '{', ',', ':', '|', ...connectives].includes(this.word(i - 1)) || conditions.includes(this.word(i - 1));
    }

    has(from: number, to: number, words: readonly string[]): boolean { return this.find(from, to, words) < to; }

    /** A formula within another one, in parentheses if one of these would tear it apart. */
    within(from: number, to: number, words: readonly string[]): string {
        const text = this.slice(from, to);
        return this.has(from, to, words) ? `(${text})` : text;
    }

    /** The tokens within parentheses that go around all of them. */
    inner(from: number, to: number): [number, number] {
        return this.word(from) === '(' && this.closing(from) === to - 1 ? this.inner(from + 1, to - 1) : [from, to];
    }

    step(from: number, to: number, text: string, said?: string, isGuess = false): Step {
        return { from: this.start(from), to: from < to ? this.end(to - 1) : this.start(from), text, said, isGuess };
    }

    /** What replaces some tokens, with the reason in the words of both. */
    written(from: number, to: number, text: string, isGuess = false): Step {
        return this.step(from, to, text, instead(this.slice(from, to), text), isGuess);
    }
}

/** Whether a name is one that the ontology or a `let` declares, and so none of another language. */
type Known = (name: string) => boolean;
type Rule = (r: Reader, format: Format | 'query', known: Known, isRead: boolean) => Step | undefined;

/** The text with its strings and comments blank, since those can hold any sign. */
export const masked = (text: string) => text.replace(/"[^"\r\n]*"|'[^'\r\n]*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, t => ' '.repeat(t.length));

const methods = [...Object.keys(questions), ...Object.keys(relating), ...Object.keys(iterating), ...Object.keys(calculating)];
/** `->` before one of the operations of OCL, which OCL calls on collections and other languages with a dot. */
export const arrowed = new RegExp(`\\s*->\\s*(?=(?:${methods.join('|')})\\s*\\()`);
const lambda = /([.(]\s*[\p{L}_]\w*\s*\(\s*[\p{L}_]\w*\s*)(=>|->)\s*/u;
const signs = foreign.filter(([written]) => written !== '!');

/** One sign of another language after the other. What stands for them is short, so nothing is said of it. */
const symbols: Rule = r => {
    const text = masked(r.text), arrow = arrowed.exec(text), variable = lambda.exec(text);
    if (arrow) return { from: arrow.index, to: arrow.index + arrow[0].length, text: '.' };
    if (variable) return { from: variable.index + variable[1].length, to: variable.index + variable[0].length, text: '| ' };
    for (let i = 0; i < text.length; i++) {
        const [written, ...meant] = signs.find(([written]) => text.startsWith(written, i)) ?? (text[i] === '!' && text[i + 1] !== '=' ? ['!', 'not'] : ['']);
        if (!written) continue;
        const after = text.slice(i + written.length), isBound = written === '=>' && /^\s*-?\d/.test(after);
        const word = meant.length > 1 && !isBound ? meant[1] : meant[0], pad = (c: string | undefined) => !c || /[\s([{]/.test(c) ? '' : ' ';
        return { from: i, to: i + written.length, text: pad(text[i - 1]) + word + (/^[\s,)]/.test(after) ? '' : ' '), isGuess: meant.length > 1 };
    }
    const semicolon = text.indexOf(';'), spelled = /(?<![\w.])(AND|OR|NOT|IMPLIES|IFF)(?!\w)/.exec(text);
    if (semicolon >= 0) return { from: semicolon, to: semicolon + 1, text: '' };
    return spelled ? { from: spelled.index, to: spelled.index + spelled[0].length, text: spelled[0].toLowerCase() } : undefined;
};

/** The words for "all" and "some", wherever variables follow. */
const words: Rule = r => {
    for (let i = 0; i < r.tokens.length; i++) {
        const [first, second] = [r.word(i).toLowerCase(), r.word(i + 1).toLowerCase()];
        const both = first === 'for' && ['all', 'any', 'each', 'every'].includes(second) ? 'all' : first === 'there' && ['exists', 'is', 'exist'].includes(second) ? 'some' : undefined;
        if (both && isName(r.word(i + 2))) return r.written(i, i + 2, both);
        const word = lookup(quantified, first);
        // `exists(items)` asks for a value, and `exists(p: Purchase | …)` binds one.
        const isCall = r.word(i + 1) === '(', next = i + (isCall ? 2 : 1), isBinding = isName(r.word(next)) && (['in', ':', ','].includes(r.word(next + 1)) || !isCall && ['(', '|', '.'].includes(r.word(next + 1)));
        if (!word || r.word(i - 1) === '.' && r.isAttached(i) || !isBinding) continue;
        if (!isCall) return r.step(i, i + 1, word);
        const close = r.closing(i + 1);
        return r.step(i, close + 1, `(${word} ${r.slice(next, close)})`);
    }
    return undefined;
};

/** `Type(x)` for each variable that has no domain, taken out of what the formula asks first. */
function guards(r: Reader, quantifier: string, names: readonly string[], from: number, to: number): string | undefined {
    const [start, end] = r.inner(from, to), split = quantifier === 'all' ? r.find(start, end, ['implies']) : end;
    if (quantifier === 'all' && split === end) return undefined;
    const parts: [number, number][] = [], [left, right] = r.inner(start, split);
    for (let i = left; i < right;) {
        const next = r.find(i, right, ['and', '&']);
        parts.push([i, next]);
        i = next + 1;
    }
    const types = names.map(name => {
        const i = parts.findIndex(([a, b]) => { const open = r.afterName(a); return isCapital(r.word(open - 1)) && open === b - 3 && r.word(open) === '(' && r.word(open + 1) === name; });
        return i < 0 ? undefined : r.slice(parts[i][0], parts.splice(i, 1)[0][1] - 3);
    });
    if (types.includes(undefined)) return undefined;
    const domains = names.map((name, i) => `${name}: ${types[i]}`).join(', '), rest = parts.map(([a, b]) => r.within(a, b, ['or', 'implies', 'iff', '|'])).join(' and ');
    const [first, last] = r.inner(split + 1, end), then = quantifier === 'all' ? rest ? r.within(split + 1, end, ['implies', 'iff']) : r.slice(first, last) : '';
    return `${quantifier} ${domains} | ${quantifier === 'all' ? (rest && `${rest} implies `) + then : rest || 'true'}`;
}

/** What a quantifier binds and where, in the ways of logic and Alloy. */
const domains: Rule = r => {
    for (let q = 0; q < r.tokens.length; q++) {
        const quantifier = r.word(q), isLone = quantifier === 'lone';
        if (!quantifiers.includes(quantifier) && !isLone || r.word(q - 1) === '.') continue;
        const distinct = r.word(q + 1) === 'disj' && isName(r.word(q + 2)), end = r.formulaEnd(q);
        if (distinct) {
            const bar = r.find(q, end, ['|']), names = [2, 4].map(d => r.word(q + d));
            if (r.word(q + 3) !== ',' || r.word(q + 5) === ',' || bar === end) return undefined;
            const isAll = quantifier === 'all', body = r.within(bar + 1, end, isAll ? ['implies', 'iff'] : ['or', 'implies', 'iff']);
            return r.written(q, end, `${quantifier} ${r.slice(q + 2, bar)} | ${names.join(' != ')} ${isAll ? 'implies' : 'and'} ${body}`);
        }
        if (isLone && isName(r.word(q + 1)) && [':', 'in'].includes(r.word(q + 2))) return r.written(q, end, `#{ ${r.slice(q + 1, end)} } <= 1`);
        let i = q + 1;
        for (;;) {
            const names: string[] = [];
            for (; isName(r.word(i)) && !(names.length && isCapital(r.word(i)) && r.word(i + 1) === '('); i += r.word(i + 1) === ',' ? 2 : 1) {
                names.push(r.word(i));
                if (r.word(i + 1) !== ',') { i++; break; }
            }
            const sign = r.word(i);
            if (!names.length || isLone) break;
            // `∀x. ∀y. …` binds them together.
            if (['|', '.', ',', ':'].includes(sign) && r.word(i + 1) === quantifier && isName(r.word(i + 2)) && !['in', ':'].includes(r.word(i + 3))) return { from: r.end(i - 1), to: r.end(i + 1), text: ',' };
            if (![':', 'in'].includes(sign) || sign === ':' && r.word(r.afterName(i + 1)) === '(' && r.isAttached(r.afterName(i + 1))) {
                // Without a domain, the formula has to say what its variables are.
                const isPath = sign === '.' && r.isAttached(i + 1) && r.isAttached(i), from = ['|', ':', '.', ','].includes(sign) ? i + 1 : i;
                const bound = isPath || from === i && sign !== '(' && r.word(i - 1) !== ',' ? undefined : guards(r, quantifier, names, from, end);
                if (bound) return r.step(q, end, bound, `Write "${bound.slice(0, bound.indexOf(' |'))} | …" to say what the variable${names.length > 1 ? 's stand' : ' stands'} for.`);
                break;
            }
            const after = r.afterName(i + 1), isType = isName(r.word(i + 1)) && isCapital(r.word(after - 1));
            const limit = r.find(i + 1, end, ['|', ':', ',', 'where', 'such', 'and', 'or', 'implies', 'iff']);
            const stop = isName(r.word(i + 1)) && (after < limit || ['(', '{', '.'].includes(r.word(after))) && (['{', '.'].includes(r.word(after)) || r.word(after) === '(' && !r.isAttached(after)) ? after : limit;
            if (sign === 'in' && isType && after === stop) {
                return { from: r.end(i - 1), to: r.end(i), text: ':', said: instead(r.slice(q, stop), `${r.slice(q, i)}: ${r.slice(i + 1, stop)}`) };
            }
            const separator = r.word(stop);
            if (stop >= end || separator === '|') break;
            if (separator === ',' && isName(r.word(stop + 1)) && [':', 'in', ','].includes(r.word(stop + 2))) {
                i = stop + 1;
                continue;
            }
            if (separator === '{' && r.closing(stop) === end - 1) return r.step(stop, end, `| ${r.slice(stop + 1, end - 1)}`, instead(`${quantifier} … { … }`, `${quantifier} … | …`));
            if (separator === '(' || separator === 'and' || separator === 'or') return separator === '(' ? { ...r.step(stop, stop, '| '), said: instead(`${r.slice(q, stop)} (…)`, `${r.slice(q, stop)} | …`) } : undefined;
            if (['where', 'such'].includes(separator)) {
                const from = separator === 'such' && r.word(stop + 1) === 'that' ? stop + 2 : stop + 1, bar = r.find(from, end, ['|']);
                const isAll = quantifier === 'all', guard = bar < end ? `| ${r.within(from, bar, isAll ? ['implies', 'iff'] : ['or', 'implies', 'iff'])} ${isAll ? 'implies' : 'and'}` : '|';
                return { ...r.step(stop, bar < end ? bar + 1 : from, guard), said: instead(`… ${r.slice(stop, bar < end ? bar + 1 : from)} …`, `… ${guard} …`) };
            }
            return { ...r.step(stop, stop + 1, r.isAttached(stop) ? ' |' : '|'), ...separator === '.' ? { said: instead(`${r.slice(q, stop)}. …`, `${r.slice(q, stop)} | …`) } : {} };
        }
    }
    return undefined;
};

/** `items.size()`, `items.forAll(i | …)` and `buyer.oclIsKindOf(Person)`. */
const calls: Rule = (r, _, known) => {
    for (let i = 1; i < r.tokens.length; i++) {
        if (r.word(i) !== '.' || r.word(i + 2) !== '(') continue;
        const name = r.word(i + 1), from = r.path(i), open = i + 2, close = r.closing(open), args = r.find(open + 1, close, [',']) === close;
        const question = lookup(questions, name), related = lookup(relating, name), iterated = lookup(iterating, name);
        const receiver = r.slice(from, i);
        // A collection of OCL keeps equal values, and `oclIsTypeOf` leaves out what is of a subtype.
        const written = (text: string): Step => ({ ...r.written(from, close + 1, text, ['collect', 'map', 'oclIsTypeOf'].includes(name)), isLength: lengths.includes(name) });
        if (known(name)) continue;
        if (open + 1 === close && question) {
            return written({ count: `#${receiver}`, no: `no ${receiver}`, some: `some ${receiver}`, same: receiver, instances: `${receiver}.instances` }[question]);
        }
        const bar = r.find(open + 1, close, ['|']);
        if (iterated && bar < close && isName(r.word(open + 1))) {
            const colon = r.find(open + 1, bar, [':']), names = r.slice(open + 1, colon), body = r.slice(bar + 1, close);
            const type = /^(.*)\.instances$/.exec(receiver)?.[1], domain = `${names}: ${type ?? receiver}`;
            if (iterated === 'step') {
                // `collect(i | i.price)` is a step of the path.
                const isStep = r.word(bar + 1) === names && r.word(bar + 2) === '.' && r.afterName(bar + 1) === close;
                return isStep ? written(`${receiver}.${r.slice(bar + 3, close)}`) : undefined;
            }
            if (iterated === 'select' || iterated === 'reject') return written(`{ ${domain} | ${iterated === 'reject' ? `not (${body})` : body} }`);
            const formula = `${iterated} ${domain} | ${body}`;
            return written(r.formulaEnd(close + 1) > close + 1 ? `(${formula})` : formula);
        }
        if (!related || open + 1 === close || !args || bar < close) continue;
        const arg = r.slice(open + 1, close);
        return written({ in: `${arg} in ${receiver}`, 'not in': `${arg} not in ${receiver}`, subsets: `${arg} subsets ${receiver}`, apart: `${receiver} disjoint ${arg}`,
            '+': `(${receiver} + ${arg})`, '&': `(${receiver} & ${arg})`, '-': `(${receiver} - ${arg})`, type: `${arg}(${receiver})`, filter: `${receiver}[${arg}]`, step: `${receiver}.${arg}` }[related]);
    }
    return undefined;
};

/** `count(items)`, `|items|` and, where nothing has such a member, `items.size`. */
const functions: Rule = (r, _, known, isRead) => {
    for (let i = 0; i < r.tokens.length; i++) {
        const question = lookup(questions, r.word(i));
        if (isRead && question === 'count' && r.word(i - 1) === '.' && r.word(i + 1) !== '(' && !known(r.word(i))) {
            const from = r.path(i - 1);
            return { ...r.written(from, i + 1, `#${r.slice(from, i - 1)}`), isLength: lengths.includes(r.word(i)) };
        }
        if (r.word(i) === '|' && r.opens(i) && !r.opens(i + 2)) {
            const last = r.find(i + 1, r.tokens.length, ['|', ...connectives, ...comparisons]);
            if (r.word(last) === '|' && r.path(last) === i + 1) return r.written(i, last + 1, `#${r.slice(i + 1, last)}`);
        }
        if (!question || r.word(i + 1) !== '(' || r.word(i - 1) === '.' || known(r.word(i))) continue;
        const close = r.closing(i + 1), arg = r.slice(i + 2, close);
        if (close === i + 2 || r.has(i + 2, close, [',', '|', ':'])) continue;
        const operand = r.path(close) === i + 2 ? arg : `(${arg})`;
        return { ...r.written(i, close + 1, { count: `#${operand}`, no: `no ${operand}`, some: `some ${operand}`, same: operand, instances: `${operand}.instances` }[question]), isLength: lengths.includes(r.word(i)) };
    }
    return undefined;
};

/** `items.price.sum()`, `sum(items.price)`, `items.sum(i | i.price)`, `sum(i.price for i in items)` and `max(a, b)`. */
const totals: Rule = (r, _, known) => {
    for (let i = 0; i < r.tokens.length; i++) {
        const name = r.word(i), kind = lookup(calculating, name), isMethod = r.word(i - 1) === '.';
        if (!kind || known(name)) continue;
        const end = r.afterName(i + 1), isBare = !isMethod && isName(r.word(i + 1)) && !r.heads(i + 1) && ![':', ',', '|', 'in', '('].includes(r.word(end)) && r.tokens[i].line === r.tokens[i + 1].line;
        // `sum items.price`, where an attribute called "sum" would have an operator after it.
        if (isBare) return r.written(i, end, totalOf(kind, r.slice(i + 1, end), 'x', name => name === 'self' || isBoundIn(r, 0, r.tokens.length, name)), true);
        if (r.word(i + 1) !== '(') continue;
        const open = i + 1, close = r.closing(open), from = isMethod ? r.path(i - 1) : i, bar = r.find(open + 1, close, ['|']), loop = r.find(open + 1, close, ['for']), comma = r.find(open + 1, close, [',']);
        const x = ['x', 'y', 'z'].find(x => !r.tokens.some(t => t.text === x)) ?? 'x', receiver = isMethod ? r.slice(from, i - 1) : '', isSingle = (name: string) => name === 'self' || isBoundIn(r, 0, r.tokens.length, name);
        const over = (domain: string, body: string, things: string) => kind === 'average' ? `(sum ${domain} | ${body}) / #${things}` : `${kind} ${domain} | ${body}`;
        /** What each value is taken from is named already, or else a path leads to the values. */
        const bound = (): string | undefined => {
            const isBinding = isName(r.word(open + 1)) && [':', 'in'].includes(r.word(open + 2));
            if (bar < close && isBinding) return over(r.slice(open + 1, bar), r.slice(bar + 1, close), r.slice(open + 3, bar));
            if (bar < close && isMethod && bar === open + 2) return over(`${r.word(open + 1)}: ${receiver}`, r.slice(bar + 1, close), receiver);
            return loop < close && !isMethod && isName(r.word(loop + 1)) && r.word(loop + 2) === 'in' ? over(`${r.word(loop + 1)}: ${r.slice(loop + 3, close)}`, r.slice(open + 1, loop), r.slice(loop + 3, close)) : undefined;
        };
        const given = bound(), path = isMethod ? open + 1 === close ? receiver : undefined : open + 1 < close && comma === close && bar === close ? r.slice(open + 1, close) : undefined;
        const listed = !given && !isMethod && comma < close && bar === close && ['min', 'max'].includes(kind) ? `${kind} ${x}: {${r.slice(open + 1, close)}} | ${x}` : undefined;
        const text = given ?? (path && isName(r.word(isMethod ? from : open + 1)) && r.path(isMethod ? i - 1 : close) === (isMethod ? from : open + 1) ? totalOf(kind, path, x, isSingle) : listed);
        if (!text) continue;
        // It would take in what comes after it.
        const isAlone = [undefined, ')', '}', ',', '|', ...connectives.filter(word => word !== 'else')].includes(r.tokens[close + 1]?.text) || r.heads(close + 1), isPart = ['+', '-', '*', '/', '#'].includes(r.word(from - 1));
        return r.written(from, close + 1, isAlone && !isPart ? text : `(${text})`, !given && !listed);
    }
    return undefined;
};

/** `buyer is a Person`, `age is not null` and `age != null`. */
const tests: Rule = (r, format) => {
    if (individuals.includes(r.word(0)) || format === 'state' && r.word(0) !== 'expect') return undefined;
    for (let i = 1; i < r.tokens.length; i++) {
        const word = r.word(i), isTyped = typed.includes(word);
        if (!isTyped && !['=', '!=', ':'].includes(word) || !isName(r.word(i - 1)) && ![')', ']'].includes(r.word(i - 1)) || r.word(i - 1) === 'individual') continue;
        const negates = r.word(i + 1) === 'not', next = i + (negates ? 2 : 1), from = r.path(i), subject = r.slice(from, i);
        if (isAbsent(r.word(next)) && !['isa', ':'].includes(word)) return r.written(from, next + 1, `${negates !== (word === '!=') ? 'some' : 'no'} ${subject}`);
        const type = isTyped && ['a', 'an'].includes(r.word(next)) ? next + 1 : next, after = r.afterName(type);
        const isAsked = isTyped || word === ':' && [':', '|', ...connectives].includes(r.word(from - 1)) && !r.has(i + 1, r.formulaEnd(i), ['|', ',', '=', 'iff']);
        if (isAsked && isName(r.word(type)) && isCapital(r.word(after - 1))) return r.written(from, after, `${negates ? 'not ' : ''}${r.slice(type, after)}(${subject})`);
    }
    return undefined;
};

/** `friends overlaps enemies` and the like. What stands on each side is a path, or several with signs between them. */
const infixes: Rule = (r, format, known) => {
    for (let i = 1; i < r.tokens.length; i++) {
        const meant = lookup(between, r.word(i)), isOperand = (text: string) => isName(text) || [')', ']', '}'].includes(text);
        if (!meant || r.word(i - 1) === '.' || !isOperand(r.word(i - 1)) || !isName(r.word(i + 1)) && !['(', '{'].includes(r.word(i + 1)) || known(r.word(i))) continue;
        let from = r.path(i);
        while (['+', '-', '&', '*', '/'].includes(r.word(from - 1))) from = r.path(from - 1);
        const end = r.find(i + 1, r.formulaEnd(i + 1), [...connectives, ...comparisons, ',', '|']), [left, right] = [r.slice(from, i), r.slice(i + 1, end)], before = r.word(from - 1);
        if (meant === 'overlaps') {
            const isDenied = ['no', 'not'].includes(before);
            return r.written(isDenied || before === 'some' ? from - 1 : from, end, isDenied ? `${left} disjoint ${right}` : `some (${left} & ${right})`);
        }
        return r.written(from, end, meant === 'in' || meant === 'not in' ? `${right} ${meant} ${left}` : `${left} ${meant} ${right}`);
    }
    return undefined;
};

/** `a xor b`, which holds where the two differ. */
const exclusive: Rule = r => {
    const i = r.tokens.findIndex((t, i) => t.text === 'xor' && r.word(i - 1) !== '.');
    if (i < 0) return undefined;
    const stop = [...connectives, '|', 'xor'], end = r.find(i + 1, r.formulaEnd(i + 1), stop);
    let from = r.path(i);
    while (!r.opens(from)) from = [...operators, 'in'].includes(r.word(from - 1)) ? r.path(from - 1) : from - 1;
    return r.written(from, end, `not (${r.slice(from, i)} iff ${r.slice(i + 1, end)})`);
};

/** `if … then … else …`, which only a formula can be. The innermost one comes last. */
const conditional: Rule = r => {
    const i = r.tokens.map((t, i) => t.text === 'if' && r.opens(i)).lastIndexOf(true);
    if (i < 0) return undefined;
    const stop = r.formulaEnd(i), end = r.find(i + 1, stop, ['endif', 'fi']), then = r.find(i + 1, end, ['then']), other = r.find(i + 1, end, ['else']);
    if (then === end) return undefined;
    const weak = ['implies', 'iff', '|'], [condition, result] = [r.within(i + 1, then, weak), r.within(then + 1, other, weak)];
    const text = other === end ? `${condition} implies ${result}` : `(${condition} implies ${result}) and (not (${r.slice(i + 1, then)}) implies ${r.within(other + 1, end, weak)})`;
    return r.written(i, end < stop ? end + 1 : end, text);
};

/** Another name for a variable, unless something in the formula is called the same. */
function asSelf(r: Reader, from: number, to: number, name: string): string {
    let text = '', last = r.start(from);
    for (let i = from; i < to; i++) {
        if (r.word(i) !== name || r.word(i - 1) === '.') continue;
        text += r.text.slice(last, r.start(i)) + 'self';
        last = r.end(i);
    }
    return text + r.text.slice(last, from < to ? r.end(to - 1) : last);
}

/** Whether something in a formula binds a name again. */
const isBoundIn = (r: Reader, from: number, to: number, name: string) =>
    r.tokens.slice(from, to).some((t, j) => t.text === name && [':', 'in', ','].includes(r.word(from + j + 1)) && !['.', '('].includes(r.word(from + j - 1)));

/** How a document of axioms begins its statements. */
const heads: Rule = r => {
    const last = r.tokens.length;
    if (r.word(0) === 'context') {
        // The parts of a context go in braces, and `self` is the instance.
        const isNamed = r.word(2) === ':', type = isNamed ? 3 : 1, after = r.afterName(type);
        if (isNamed) return r.step(0, last, `context ${asSelf(r, type, last, r.word(1))}`, `Write "self" for the instance, and not a name as in "context ${r.word(1)}: …".`);
        if (r.heads(after)) {
            const isLong = r.tokens[after - 1].line < r.tokens[last - 1].line;
            return r.step(0, last, `${r.slice(0, after)} {${r.text.slice(r.end(after - 1), r.end(last - 1))}${isLong ? '\n' : ' '}}`, `Write "context ${r.slice(type, after)} { … }", with what holds of each instance in braces.`);
        }
    }
    for (let i = 0; i < last; i++) {
        if (!r.heads(i) || r.word(i) === 'definition') continue;
        const word = r.word(i), kind = lookup(headed, word), next = r.word(i + 1), end = r.formulaEnd(i);
        if (kind) return r.step(i, i + 1, kind, `Write "${kind}" for "${word}".`, ['assert', 'check', 'claim'].includes(word));
        if (/^["']/.test(next)) {
            const parts = next.slice(1, -1).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
            const name = parts.map((p, i) => i ? p[0].toUpperCase() + p.slice(1) : p[0].toLowerCase() + p.slice(1)).join('');
            return isName(name) ? r.step(i + 1, i + 2, name, `The name of ${propositions[word as Proposition]} is one word, as in "${word} ${name}: …".`) : undefined;
        }
        if (r.word(i + 2) === '{' && r.closing(i + 2) === end - 1) return r.step(i + 1, end, `${next}: ${r.slice(i + 3, end - 1)}`, `Write "${word} ${next}: …", without braces.`);
    }
    if (defining.includes(r.word(0)) && (isName(r.word(1)) || r.word(0) !== 'definition' && r.word(1) === ':')) {
        // `def Customer: …` and `def: Customer iff …`
        const from = r.word(1) === ':' ? 2 : 1, after = r.afterName(from), isColon = r.word(after) === ':' && r.word(after + 1) !== '=', name = r.slice(from, after);
        return isName(name.split('.')[0]) ? r.step(0, isColon ? after + 1 : after, `definition: ${name}${isColon ? ' iff' : ''}`, `Begin a definition with "definition:", as in "definition: ${name} ${isColon ? 'iff' : r.word(after) === '=' ? '=' : 'iff'} …".`) : undefined;
    }
    if (predicates.includes(r.word(0)) && isName(r.word(1)) && r.word(2) === '(') {
        let from = r.closing(2) + 1, to = last;
        const parameters = r.slice(1, from);
        if (r.word(from) === ':') from += 2;
        if (r.word(from) === '{' && r.closing(from) === last - 1) to--;
        return r.step(0, last, `let ${parameters} iff ${r.slice(from + 1, to)}`, `Write "let ${brief(parameters)} iff …" for a formula with parameters.`);
    }
    return undefined;
};

/** `Customer(c) := …` and `∀c: Person | Customer(c) iff …`, which are about the instance. */
const definitions: Rule = r => {
    const first = r.word(0) === 'definition' && r.word(1) === ':' ? 2 : 0, last = r.tokens.length, close = r.word(first + 1) === '(' ? r.closing(first + 1) : 0;
    const said = (type: string, isGuess = false) => ({ said: `Write "definition: ${type} iff …" to define ${type}, with "self" for the instance.`, isGuess });
    const signed = (i: number) => r.word(i) === 'iff' ? i + 1 : r.word(i) === ':' && r.word(i + 1) === '=' ? i + 2 : [':', '=', 'if'].includes(r.word(i)) ? i + 1 : 0;
    if (r.word(first) === 'all') {
        // The variable, its type and the bar.
        // Without a type, the colon or the bar is right before what is defined.
        const variable = r.word(first + 1), type = first + 3, isTyped = r.word(first + 2) === ':' && r.word(r.afterName(type)) === '|', bar = isTyped ? r.afterName(type) : first + 2, after = r.afterName(bar + 1), sign = signed(after + 3);
        if (!['|', ':', '.', ','].includes(r.word(bar)) || !isCapital(r.word(after - 1)) || r.slice(after, after + 3).replace(/\s/g, '') !== `(${variable})` || !sign || isBoundIn(r, sign, last, variable)) return undefined;
        return { ...r.step(0, last, `definition: ${r.slice(bar + 1, after)} iff ${asSelf(r, sign, last, variable)}`), ...said(r.slice(bar + 1, after), true) };
    }
    const type = r.word(first);
    if (!isCapital(type) || !isName(type)) return undefined;
    if (close && isName(r.word(first + 2)) && !r.has(first + 2, close, [','])) {
        const sign = signed(close + 1), name = r.word(first + 2);
        return sign && !isBoundIn(r, sign, last, name) ? { ...r.step(0, last, `definition: ${type} iff ${asSelf(r, sign, last, name)}`), ...said(type) } : undefined;
    }
    // `Customer = { p: Person | … }` gives the instances by their condition.
    const set = signed(first + 1);
    if (set && r.word(set) === '{' && r.closing(set) === last - 1 && isName(r.word(set + 1)) && r.word(set + 2) === ':') {
        const bar = r.afterName(set + 3), name = r.word(set + 1);
        if (r.word(bar) === '|' && !isBoundIn(r, bar + 1, last, name)) return { ...r.step(0, last, `definition: ${type} iff ${asSelf(r, bar + 1, last - 1, name)}`), ...said(type) };
    }
    return r.word(first + 1) === ':' && r.word(first + 2) === '=' ? { ...r.step(0, first + 3, `definition: ${type} iff`), ...said(type) } : undefined;
};

/** `Ana: Customer { name: "Ana", age: 3 }` and the other ways to introduce an individual. */
const introductions: Rule = (r, format) => {
    const isMarked = individuals.includes(r.word(0)) && isName(r.word(1)), first = isMarked ? 1 : 0, last = r.tokens.length;
    if (!isMarked && format === 'axioms' || !isName(r.word(first)) || Object.hasOwn(STEREOTYPES, r.word(0)) || ['expect', 'state', 'definition'].includes(r.word(0))) return undefined;
    const names = [r.word(first)];
    let i = first + 1;
    for (; isMarked && r.word(i) === ',' && isName(r.word(i + 1)); i += 2) names.push(r.word(i + 1));
    const word = r.word(i), isEquated = word === '=' || word === ':' && r.word(i + 1) === '=', skips = ['a', 'an', 'new'];
    let type = word === ':' && r.word(i + 1) === '=' ? i + 2 : i + 1;
    const isNew = r.word(type) === 'new';
    while (skips.includes(r.word(type)) && isName(r.word(type + 1))) type++;
    const isIntroduced = [':', 'of', ...typed].includes(word) || isEquated && (isNew || ['{', '('].includes(r.word(r.afterName(type))));
    const block = (from: number): string | undefined => {
        const open = r.word(from), close = r.closing(from);
        if (['with', 'having', 'where'].includes(open) && from + 1 < last) return ` { ${r.slice(from + 1, last)} }`;
        return from === last ? '' : Object.hasOwn(closing, open) && close === last - 1 ? close === from + 1 ? '' : ` {${r.text.slice(r.end(from), r.start(close))}}` : undefined;
    };
    const gives = /^instanceof$/i.test(word) ? ' instanceOf' : ':', written = (types: string, after: string) => `individual ${names.join(', ')}${gives} ${types}${after}`;
    if (isIntroduced && isCapital(r.word(r.afterName(type) - 1))) {
        let after = r.afterName(type);
        while (r.word(after) === ',' && isCapital(r.word(r.afterName(after + 1) - 1))) after = r.afterName(after + 1);
        const facts = block(after), isCanonical = r.word(0) === 'individual' && ['instanceOf', ':'].includes(word) && type === i + 1;
        if (facts === undefined || isCanonical && (after === last || r.word(after) === '{')) return undefined;
        const text = written(r.slice(type, after), facts), short = `individual ${names.join(', ')}${gives} ${r.slice(type, after)}`;
        return r.step(0, last, text, isCanonical ? 'What an individual has goes in braces, as in "{ name = … }".' : `Write "${short}" to introduce an individual.`);
    }
    // `Customer Ana { … }`
    const after = r.afterName(0), facts = isCapital(r.word(after - 1)) && isName(r.word(after)) && !isMarked ? block(after + 1) : undefined;
    if (facts === undefined) return undefined;
    // Without any facts, the first word can also be a stereotype that does not exist.
    const name = r.word(after), kind = r.slice(0, after);
    return r.step(0, last, `individual ${name}: ${kind}${facts}`, facts ? `Write "individual ${name}: ${kind}" to introduce an individual.`
        : `"${kind}" is no stereotype. Declare a type as in "subkind ${name} specializes …", or an individual as in "individual ${name}: ${kind}".`, !facts);
};

/** `name: "Ana", tags: ["a", "b"]` within the facts of an individual. */
const facts: Rule = (r, format) => {
    if (format === 'axioms' && r.word(0) !== 'individual' || ['expect', 'context', 'definition', ...conditions].includes(r.word(0))) return undefined;
    // `individual Ana Bo: Person` and `individual Ana, Bo Person`
    if (r.word(0) === 'individual' && isName(r.word(1))) {
        let last = 1;
        while (r.word(last + 1) === ',' && isName(r.word(last + 2))) last += 2;
        const next = r.word(last + 1), after = r.word(last + 2), names = r.slice(1, last + 1);
        if (isName(next) && ![...typed, 'of'].includes(next) && [':', ',', 'instanceOf'].includes(after)) {
            return { from: r.end(last), to: r.end(last), text: ',', said: `Several names are separated by commas, as in "individual ${names}, ${next}: …".` };
        }
        if (last > 1 && isCapital(next) && ['', '{'].includes(after)) {
            return { from: r.end(last), to: r.end(last), text: ':', said: `Write "individual ${names}: ${next}" to introduce the individuals.` };
        }
    }
    for (let i = 0; i < r.tokens.length; i++) {
        if (r.word(i) === ':' && isName(r.word(i - 1)) && !givesTypes(r.tokens, i) && (i === 1 || !['.', 'expect'].includes(r.word(i - 2))) && r.word(i + 1) !== '=' && r.word(0) !== r.word(i + 1)) {
            return { from: r.end(i - 1), to: r.end(i), text: ' =', said: `Write "${r.word(i - 1)} = …" for the value of ${r.word(i - 1)}.` };
        }
        if (r.word(i) === ',' && i === r.tokens.length - 1) return { from: r.end(i - 1), to: r.end(i), text: '', said: 'A comma separates two facts, and no other one follows this one.' };
        const close = r.closing(i);
        if (r.word(i) === '[' && r.word(i - 1) === '=') return r.step(i, close + 1, `{${r.slice(i + 1, close)}}`, 'Several values go in braces, as in "… = {…, …}".');
    }
    return undefined;
};

/** Where something begins in a list of violations that is neither a name nor a quotation. */
function unquoted(r: Reader): number {
    const isQuotation = (i: number) => /^["']/.test(r.word(i));
    const isMultiplicity = (i: number) => /^\[(\d+|\*)(\.\.(\d+|\*))?\]$/.test(r.slice(i, r.closing(i) + 1).replace(/\s/g, ''));
    for (let from = 3; from < r.tokens.length;) {
        // A multiplicity goes before a name or after it.
        let i = r.word(from) === '[' && isMultiplicity(from) ? r.closing(from) + 1 : from;
        while (r.word(i + 1) === '.' && isName(r.word(i))) i += 2;
        if (!isQuotation(i) && !isName(r.word(i))) return from;
        if (r.word(i + 1) === '[' && isMultiplicity(i + 1)) i = r.closing(i + 1);
        if (![',', ''].includes(r.word(i + 1))) return from;
        from = i + 2;
    }
    return r.tokens.length;
}

/** `Purchase [1..n] items` in the form that a multiplicity has here, if a name is there too. */
function multiplicityIn(entry: string): string | undefined {
    const [bounds, lower, upper] = /\[?\s*(\d+)\s*\.\.\s*(\d+|[*n])\s*\]?/.exec(entry) ?? [];
    const names = bounds ? (entry.replace(bounds, ' ').match(/[^\s.,:()[\]]+/g) ?? []).filter(isName) : [];
    return names.length ? `${names.join('.')} [${lower}..${upper === 'n' ? '*' : upper}]` : undefined;
}

/** What a state expects. */
const expectations: Rule = (r, format) => {
    if (format !== 'state') return undefined;
    if (r.word(0) === 'expect' && ![':', 'violation', '.', '='].includes(r.word(1)) && r.tokens.length > 1) {
        return { from: r.end(0), to: r.end(0), text: ':', said: 'Write "expect: some Ana.loans" for a formula that holds in this state, or "expect violation of …" for what it violates.' };
    }
    if (r.word(0) === 'expect' && r.word(1) === 'violation' && r.word(2) === ':') return r.step(1, 3, 'violation of', 'Write "expect violation of …", with the names of invariants or conjectures.');
    if (r.word(0) === 'expect' && r.word(1) === 'violation' && r.word(2) === 'of') {
        const from = unquoted(r), last = r.tokens.length, axiom = r.slice(from, last), quotation = quoted(axiom);
        if (r.word(from) === 'multiplicity' && r.word(from + 1) === 'of') return r.step(from, from + 3, r.word(from + 2), 'Write a multiplicity after the name of its attribute or end, as in "Purchase.items [1..*]".');
        const comma = r.tokens.findIndex((t, i) => i > from && t.text === ','), to = comma < 0 ? last : comma, multiplicity = from < last ? multiplicityIn(r.slice(from, to)) : undefined;
        if (multiplicity) return r.step(from, to, multiplicity, `A multiplicity goes in brackets after the name of its attribute or end: ${multiplicity}.`);
        if (from < last && quotation && !axiom.includes('\n') && !axiom.includes('..')) return r.step(from, last, quotation, `Quote an axiom that has no name as it is written: ${quotation}.`);
    }
    const from = r.word(1) === ':' ? 2 : 1;
    return ['assert', 'check'].includes(r.word(0)) && r.tokens.length > 2 && r.word(1) !== '.' ? r.step(0, from, 'expect:', 'Write "expect: …" for a formula that holds in this state.') : undefined;
};

const leaving = ['remove', 'delete', 'omit', 'drop', 'minus', 'except', 'excluding'];

/** What a state leaves out of the one that it starts from. */
const removals: Rule = (r, format) => {
    if (format !== 'state') return undefined;
    if (leaving.includes(r.word(0)) && isName(r.word(1)) && r.word(1) !== 'in') return r.step(0, 1, 'without', 'Write "without …" for what the other state has and this one does not.');
    if (r.word(0) !== 'without') return undefined;
    if (r.word(1) === 'individual' && isName(r.word(2))) return r.step(1, [':', 'instanceOf'].includes(r.word(3)) ? r.find(3, r.tokens.length, [',']) : 3, r.word(2), `What is left out is declared in the other state. Write its name alone, as in "without ${r.word(2)}".`);
    const last = r.tokens.length, sign = r.find(1, last, ['=', 'in']), comma = r.find(1, last, [',']);
    if (r.word(1) === 'no' && comma === last) return { ...r.step(0, 2, 'no', 'To leave out all values that the other state gives, write "no …" without the word "without".'), isGuess: true };
    if (r.word(sign) === '=' && comma === last && sign + 1 < last && r.word(sign + 1) !== '{') {
        return r.step(1, last, `${r.slice(sign + 1, last)} in ${r.slice(1, sign)}`, 'Name the value first, as in "without L1 in Ana.loans". For another value, write the new fact alone, as in "Ana.loans = {L2}".');
    }
    // Each value goes with its member, since a name alone would be that of an individual.
    if (/^["'\d]/.test(r.word(1)) && r.word(2) === ',' && r.word(sign) === 'in' && r.find(sign, last, [',']) === last) {
        const values = r.slice(1, sign), path = r.slice(sign + 1, last);
        if (r.tokens.slice(1, sign).every(({ text }, i) => i % 2 ? text === ',' : /^["'\d]/.test(text))) {
            return r.step(1, last, r.tokens.slice(1, sign).filter((_, i) => i % 2 === 0).map(t => `${t.text} in ${path}`).join(', '), `Write each value with its member, as in "without ${r.word(1)} in ${path}, …", and not "without ${values} in ${path}".`);
        }
    }
    return undefined;
};

const expressions = [calls, functions, totals, infixes, tests, exclusive, conditional, domains];
const rules: Readonly<Record<Format | 'query', readonly Rule[]>> = {
    axioms: [symbols, words, heads, definitions, introductions, facts, ...expressions],
    state: [symbols, expectations, removals, introductions, facts, words, ...expressions],
    query: [symbols, words, ...expressions]
};

/** These say how a whole statement begins, which matters more than what else is in it. */
const structural: readonly Rule[] = [heads, definitions, introductions, removals];

/** No statement needs as many steps. The limit keeps two rules from undoing each other forever, and one that repeats a part of the text from doubling it each time. */
const enough = 60, longest = (text: string) => 4 * text.length + 1000;

/**
 * A statement with everything in it that belongs to another language said in
 * this one. Nothing is known here of whether it can then be read.
 *
 * `isRead` is for a statement that the parser accepts and whose names do not
 * exist, where even a name after a dot can be a function of another language.
 */
export function translated(format: Format | 'query', text: string, tokenize: (text: string) => Token[], known: Known = () => false, isRead = false): Translation | undefined {
    let r = new Reader(text, tokenize), isSafe = true, steps = 0, valued = 0, isWhole = false, isBinding = false, first: { said: string; at: number } | undefined;
    // Where each character of the current text comes from.
    const origin = Array.from({ length: text.length + 1 }, (_, i) => i);
    for (let n = 0; n < enough; n++) {
        const rule = rules[format].find(rule => rule(r, format, known, isRead)), step = rule?.(r, format, known, isRead);
        if (!step) break;
        const { from, to, text: replacement, said, isGuess, isLength } = step, at = origin[from];
        const next = r.text.slice(0, from) + replacement + r.text.slice(to);
        if (next === r.text || next.length > longest(text)) break;
        steps++;
        if (rule === facts) valued++;
        if (said && !isWhole && (structural.includes(rule!) || !first || at < first.at)) first = { said, at };
        isWhole ||= structural.includes(rule!);
        isBinding ||= rule === domains;
        // An arrow of OCL is only for collections.
        isSafe &&= !isGuess && !(isLength && !arrowed.test(masked(text)));
        origin.splice(from, to - from, ...Array.from(replacement, () => at));
        r = new Reader(next, tokenize);
    }
    // Signs alone are exchanged by a repair that names them, but not one that is before the place where the parser stops, as in "all i: items, cheap(i)".
    if (r.text === text || !first && !isBinding) return undefined;
    // Several steps are told as one, in the words of the author, from the first token that changes to the last.
    // What is wrong with the first value of an individual is then wrong with the others.
    const whole = (steps > 1 || !first) && !isWhole && valued < steps ? difference(new Reader(text, tokenize), r) : undefined, told = whole ?? first;
    return told && { text: r.text, ...told, isSafe };
}

function difference(before: Reader, after: Reader): { said: string; at: number } | undefined {
    const [m, n] = [before, after].map(r => r.tokens.length);
    let start = 0, end = 0;
    while (start < Math.min(m, n) && before.word(start) === after.word(start)) start++;
    while (end < Math.min(m, n) - start && before.word(m - 1 - end) === after.word(n - 1 - end)) end++;
    // With a sign that is no token, such as `∀`.
    const between = (r: Reader, to: number) => r.text.slice(start ? r.end(start - 1) : 0, to > start ? r.end(to - 1) : r.start(to)).trim();
    const isWhole = (text: string) => ['()', '[]', '{}'].every(([open, close]) => text.split(open).length === text.split(close).length);
    // A part of a path or of brackets says little without the rest of it.
    if (end < m - start && end < n - start) start = Math.min(before.path(start + 1), start);
    while (end && !(isWhole(between(before, m - end)) && isWhole(between(after, n - end)))) end--;
    const [written, meant] = [between(before, m - end), between(after, n - end)];
    return written && meant ? { said: instead(written, meant), at: before.text.indexOf(written, start ? before.end(start - 1) : 0) } : undefined;
}

/** A statement that defines something, with the word that a definition begins with. Within a context an attribute can get an equation. */
export function asDefinition(text: string, tokenize: (text: string) => Token[], isInContext: boolean): string {
    const r = new Reader(text, tokenize), after = r.afterName(0), sign = r.word(after) === '(' ? r.closing(after) + 1 : after;
    return isName(r.word(0)) && !['definition', 'let', ...conditions].includes(r.word(0)) && (r.word(sign) === 'iff' || isInContext && after === 1 && r.word(1) === '=') ? `definition: ${text}` : text;
}

/** Whether a statement is a formula that no word introduces. An equation is also how a fact begins. */
export function isBareFormula(text: string, tokenize: (text: string) => Token[]): boolean {
    const r = new Reader(text, tokenize), [first] = [r.word(0)];
    if ([...quantifiers, 'not', 'self', '#', '('].includes(first)) return true;
    const sign = r.find(0, r.tokens.length, [...comparisons, ...connectives]);
    return isName(first) && !['individual', 'context', 'let', 'unique', 'acyclic', 'expect', 'without', 'definition', ...conditions].includes(first) && sign < r.tokens.length &&
        !['=', 'in', 'iff'].includes(r.word(sign)) && [...operators, ...connectives].includes(r.word(sign));
}

/** What other languages say between the names of two of their descriptions. */
const extending = ['like', 'after', 'extends', 'extending', 'from', 'as', 'specializes'];

/** `state Monday of sales` without braces around its facts, or with another word for `of` or for `like`. */
export function braced(text: string, tokenize: (text: string) => Token[]): Translation | undefined {
    const r = new Reader(text, tokenize);
    // The other state says which ontology they are about.
    const at = r.word(2) === 'of' && extending.includes(r.word(4)) && isName(r.word(5)) ? 4 : 2, isVariant = extending.includes(r.word(at)), relation = isVariant ? 'like' : 'of';
    if (r.word(0) !== 'state' || !isName(r.word(1)) || !isName(r.word(at + 1))) return undefined;
    const more = r.word(at + 2), open = r.find(at + 2, r.tokens.length, ['{']);
    const isListed = r.word(at) === 'like' && [',', 'and', 'of', 'like'].includes(more), isStray = ['of', 'like'].includes(r.word(at)) && open === at + 3;
    if (open < r.tokens.length && (isListed || isStray)) {
        return { text: `${r.text.slice(0, r.start(0))}state ${r.word(1)} ${r.word(at)} ${r.word(at + 1)} {${r.text.slice(r.end(open))}`, at: r.start(at + 2), isSafe: more === 'of',
            said: !isListed ? `Nothing stands between "${r.word(at + 1)}" and the "{" of the state.` : more === 'of' ? `The ontology is that of ${r.word(at + 1)}, so only ${r.word(at + 1)} is named here.`
                : 'A state starts from one other state. That one can start from a further one.' };
    }
    const isOf = at === 2 && r.word(2) === relation, isOpen = r.word(at + 2) === '{', rest = at + (r.word(at + 2) === ':' ? 3 : 2);
    if (isOf && isOpen || !isOf && !isVariant && !['for', 'about', 'in'].includes(r.word(2))) return undefined;
    const header = `state ${r.word(1)} ${relation} ${r.word(at + 1)} {`;
    // Only the first of the two can be missing.
    const depth = r.tokens.reduce((depth, { text }) => depth + (text === '{' ? 1 : text === '}' ? -1 : 0), 0), inside = r.text.slice(r.end(rest - 1));
    const body = isOpen ? r.text.slice(r.end(at + 2)) : depth < 0 ? inside : `${inside.trimEnd()}\n}\n`;
    return { text: r.text.slice(0, r.start(0)) + header + body, at: r.start(isOf ? 4 : 2), isSafe: r.word(at) !== 'after',
        said: isOf ? `What a state holds goes in braces, as in "${header} … }".` : r.word(at) === 'after' ? 'A state cannot follow another one yet. With "like" it starts from the facts of the other, and neither of the two is the later one.'
            : isVariant ? `Write "${header} … }" to start from what ${r.word(at + 1)} says. The ontology is that of ${r.word(at + 1)}.` : `Write "state ${r.word(1)} of ${r.word(3)}" to say whose state this is.` };
}
