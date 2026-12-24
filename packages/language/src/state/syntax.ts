import { TontoTerminals } from '../generated/ast.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';
import { isTemporal, readTemporal } from './temporal.js';

export interface Location { source: string; line: number; column: number }
export interface StateDiagnostic extends Location { code: string; message: string }

export class StateError extends Error {
    constructor(readonly diagnostic: StateDiagnostic, readonly related: StateDiagnostic[] = []) { super(diagnostic.message); }
}

export function fail(at: Location, code: string, message: string, previous?: Location): never {
    const diagnostic = ({ source, line, column }: Location) => ({ source, line, column, code, message });
    throw new StateError(diagnostic(at), previous ? [diagnostic(previous)] : []);
}

export interface Token extends Location { text: string; offset: number; spelling?: string }
export interface Expression {
    at: Location;
    op: string;
    name?: string;
    closure?: '+' | '*';
    args: Expression[];
    /** The namespace that qualified the name. */
    namespace?: string;
    /** What a quantifier or a comprehension ranges over. */
    domains?: Domain[];
    parameters?: Parameter[];
}

export type Name = Location & { text: string };
export interface Parameter { name: Name; type: string }

/** A `let`, which names a value or a formula within its scope. */
export interface Auxiliary {
    at: Location;
    name: string;
    parameters?: Parameter[];
    formula: boolean;
    body: Expression;
}

/** The reusable auxiliaries that an axiom can see, in whatever order they are written. */
export interface Helpers {
    document: Auxiliary[];
    block?: { owner: string; auxiliaries: Auxiliary[] };
}

/** Variables written before one domain share it, as in `a, b in staff`. */
export interface Domain {
    at: Location;
    names: Name[];
    type?: string;
    values?: Expression;
}

export interface Definition {
    at: Location;
    kind: 'type' | 'attribute' | 'invariant' | 'relation';
    owner?: string;
    name: string;
    unnamed?: boolean;
    parameter?: string;
    second?: string;
    participants?: Name[];
    /** The value that an equation gives to an end of the owner. */
    end?: Expression;
    /** The association that a relation predicate directly follows. */
    after?: { verb?: string };
    body: Expression;
    helpers?: Helpers;
}

/** `unique a, b`, `disjoint a, b` or `acyclic e` in a class or a context. */
export interface Constraint {
    at: Location;
    owner: string;
    form: string;
    members: Name[];
}

export type Fact = { at: Location } & (
    | { kind: 'membership'; entity: string; type: string }
    | { kind: 'pair'; name: string; left: string; right: string }
    | { kind: 'slot'; entity: string; member: string; values: string[]; exact: boolean; sequence?: boolean }
);

export interface Input {
    ontology: string;
    /** The header of a standalone axiom document, which may be left out. */
    header?: Location;
    modular?: boolean;
    structure: string;
    individuals: Token[];
    classifiers: Token[];
    definitions: Definition[];
    constraints: Constraint[];
    helpers: Helpers[];
    facts: Fact[];
    /** The types that one `instanceOf` lists. */
    entries: Name[][];
    warnings: StateDiagnostic[];
}

const examples = { date: 'a date such as "2026-02-28"', time: 'a time such as "14:30:00"',
    datetime: 'a date and time such as "2026-02-28T14:30:00Z"' };

const { ID, STRING, WS, SL_COMMENT, ML_COMMENT } = TontoTerminals;
export const identifier = new RegExp('^' + ID.source + '$');
const decimal = /^\d+(?:\.\d+)?$/;

export function tokenize(source: string, input: string): Token[] {
    const pattern = new RegExp([WS, SL_COMMENT, ML_COMMENT, STRING, ID,
        /\d+(?:\.\d+)?/, /<>--|--<>|--|\.\.|!=|<=|>=|./].map(r => r.source).join('|'), 'gy');
    const tokens: Token[] = [];
    let line = 1, start = 0;
    for (const item of input.matchAll(pattern)) {
        const text = item[0], offset = item.index;
        if (!/^\s|^\/\/|^\/\*/.test(text)) {
            tokens.push({ text, offset, line, column: offset - start + 1, source });
        }
        for (const newline of text.matchAll(/\r\n?|\n/g)) {
            line++;
            start = offset + newline.index + newline[0].length;
        }
    }
    tokens.push({ text: '', offset: input.length, line, column: input.length - start + 1, source });
    return tokens;
}

// Resolve only known package and import qualifications. Leave each
// subsequent dot to the expression reader (navigation or a binary verb).
function qualify(tokens: Token[], text: string, names: ReadonlyMap<string, string>): Token[] {
    const result: Token[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const first = tokens[i];
        let path = first.text, token = first;
        if (tokens[i - 1]?.text !== '.') {
            for (let j = i + 1; tokens[j]?.text === '.'; j += 2) {
                const last = tokens[j + 1];
                path += '.' + last.text;
                const name = names.get(path);
                if (name) {
                    token = { ...first, text: name, spelling: text.slice(first.offset, last.offset + last.text.length) };
                    i = j + 1;
                }
            }
        }
        result.push(token);
    }
    return result;
}

const precedence = new Map([
    ['iff', 1], ['implies', 2], ['or', 3], ['and', 4], ['=', 5], ['!=', 5], ['in', 5], ['subsets', 5],
    ['<', 5], ['>', 5], ['<=', 5], ['>=', 5], ['+', 6], ['-', 6], ['&', 7], ['*', 8], ['/', 8]
]);
const condition = 2, comparison = 5, sum = 6, prefix = 9;
const quantifiers = ['all', 'some', 'no', 'one'];
const notation = ['--', '<>--', '--<>'];
const narrowing = ['subsets', 'redefines'];

export function emptyInput(): Input {
    return { ontology: '', structure: '', individuals: [], classifiers: [], definitions: [], constraints: [], helpers: [], facts: [], entries: [], warnings: [] };
}

// Keep structural text at its original offsets. Langium still links and checks the declarations.
class Reader {
    private readonly tokens: Token[];
    private readonly projection: string[];
    private index = 0;
    private readonly input = emptyInput();
    private helpers: Helpers = { document: [] };
    // The association just read, which a definition right after it is about.
    private previous?: { verb?: string };

    constructor(source: string, text: string, names?: ReadonlyMap<string, string>) {
        const tokens = tokenize(source, text);
        this.tokens = names?.size ? qualify(tokens, text, names) : tokens;
        this.projection = text.split('');
        this.input.helpers.push(this.helpers);
    }

    private get at(): Token { return this.tokens[this.index]; }
    private peek(n = 0): string { return this.tokens[this.index + n]?.text ?? ''; }

    private error(expected: string): never {
        fail(this.at, 'syntax-error', `Expected ${expected}, found ${this.peek() || 'end of input'}.`);
    }

    private take(text: string): boolean {
        if (text !== this.peek()) return false;
        this.index++;
        return true;
    }

    private expect(text: string): void {
        if (!this.take(text)) this.error(text);
    }

    private name(): string {
        if (!this.at.spelling && !identifier.test(this.peek())) this.error('a name');
        return this.tokens[this.index++].text;
    }

    /**
     * Takes a `+` or `*` that repeats the step just read. Spacing decides
     * (relational-extension.md, 5.3): attached to the name, with no operand
     * attached to it, it is a closure, and anything else is infix. So an axiom
     * may end in a closure whatever declaration the next line begins.
     */
    private closure(): '+' | '*' | undefined {
        const operator = this.peek(), previous = this.tokens[this.index - 1], next = this.tokens[this.index + 1];
        if (operator !== '+' && operator !== '*') return undefined;
        const spaced = previous.offset + (previous.spelling ?? previous.text).length !== this.at.offset;
        const operand = next.offset === this.at.offset + 1 && /^(?:[\w"'({#]|-$)|^[^\x00-\x7f]/.test(next.text);
        if (spaced || operand) return undefined;
        this.index++;
        return operator;
    }

    private omit(from: Token): void {
        for (let i = from.offset; i < this.at.offset; i++) {
            if (!/[\r\n]/.test(this.projection[i])) this.projection[i] = ' ';
        }
    }

    private list<T>(end: string, read: () => T): T[] {
        const values: T[] = [];
        if (!this.take(end)) {
            do { values.push(read()); } while (this.take(','));
            this.expect(end);
        }
        return values;
    }

    // Canonical spellings keep identifiers, quoted strings and numbers
    // distinct, and make decimal equality independent of floating point.
    private ground(): string {
        const token = this.peek();
        if (/^["']/.test(token)) {
            if (token.length < 2) this.error('a closed string');
            this.index++;
            return JSON.stringify(token.slice(1, -1));
        }
        if (isTemporal(token) && /^["']/.test(this.peek(1))) {
            const at = this.at, text = this.peek(1);
            this.index += 2;
            return readTemporal(token, text.slice(1, -1)) ??
                fail(at, 'invalid-temporal-literal', `${text} is no ${token}. Write ${examples[token]}.`);
        }
        const negative = this.take('-');
        if (!decimal.test(this.peek())) {
            if (negative) this.error('a number');
            return this.name();
        }
        const [integer, fraction = ''] = this.tokens[this.index++].text.split('.');
        const digits = fraction.replace(/0+$/, '');
        const value = integer.replace(/^0+(?=\d)/, '') + (digits ? '.' + digits : '');
        return negative && value !== '0' ? '-' + value : value;
    }

    /** A value in a fact, where the name of an enumeration can qualify a literal. */
    private value(): string {
        const value = this.ground();
        return this.take('.') ? `${value}.${this.name()}` : value;
    }

    // A source-qualified binary verb can also be followed by a class
    // member. A single parenthesized end decorator has no comma.
    private qualifiedCall(): boolean {
        if (this.peek(1) !== '.' || this.peek(3) !== '(') return false;
        let depth = 0;
        for (let i = 4; this.peek(i); i++) {
            const token = this.peek(i);
            if (!depth && (token === ',' || token === ')')) return token === ',';
            if (token === '(' || token === '{') depth++;
            if (token === ')' || token === '}') depth--;
        }
        return false;
    }

    /**
     * `(peers) [*] -- knows` begins the next association, after an expression
     * that is complete. No end is named `self`, so `ready(self)` never does.
     */
    private decorator(): boolean {
        if (this.peek() !== '(') return false;
        let i = 1;
        if (['const', 'addOnly'].includes(this.peek(i)) && this.peek(i + 1) !== ')') i++;
        if (identifier.test(this.peek(i)) && this.peek(i) !== 'self' && !narrowing.includes(this.peek(i))) i++;
        while (narrowing.includes(this.peek(i))) {
            for (i++; this.peek(i + 1) === '.'; i += 2);
            i++;
        }
        if (this.peek(i++) !== ')') return false;
        if (this.peek(i) === '[') while (this.peek(i) && this.peek(i++) !== ']');
        return notation.includes(this.peek(i));
    }

    /** A bare default can only be the whole of what is read here. */
    expression(min = 0, whole = !min): Expression {
        const at = this.at, op = this.peek();
        let left: Expression, formula = false, prefixed = false;
        if (this.take('(')) {
            left = this.expression();
            this.expect(')');
        } else if (this.take('{')) {
            if (this.binding()) {
                left = { at, op: 'comprehension', domains: [this.domain()], args: [this.body()] };
                this.expect('}');
            } else left = { at, op: 'set', args: this.list('}', () => this.expression()) };
        } else if (op === 'all' || (quantifiers.includes(op) && this.binding(1))) {
            this.index++;
            const domains = this.separated(() => this.domain());
            return { at, op: 'quantifier', name: op, domains, args: [this.body()] };
        } else if (op === 'let' && identifier.test(this.peek(1))) {
            return this.auxiliary();
        } else if (quantifiers.includes(op) || op === 'not') {
            this.index++;
            formula = true;
            left = { at, op, args: [this.expression(op === 'not' ? comparison : sum)] };
        } else if (this.take('#') || this.take('-')) {
            prefixed = true;
            left = { at, op, args: [this.expression(prefix)] };
        } else if (this.qualifiedCall()) {
            const name = this.qualifiedName();
            this.expect('(');
            left = { at, op: 'predicate', name, args: this.list(')', () => this.expression()) };
        } else {
            const name = this.ground();
            const reference = at.spelling || identifier.test(name);
            const closure = reference ? this.closure() : undefined;
            // Only a step can be repeated, so `parent+` is `self.parent+`.
            if (closure) left = { at, op: '.', name, closure, args: [{ at, op: 'atom', name: 'self', args: [] }] };
            else left = reference && !this.decorator() && this.take('(')
                ? { at, op: 'predicate', name, args: this.list(')', () => this.expression()) }
                : { at, op: 'atom', name, args: [], namespace: at.spelling?.split('.')[0].trim() };
        }
        while (this.peek() === '.' || (this.peek() === '[' && (this.tokens[this.index + 1].spelling || identifier.test(this.peek(1))))) {
            const filter = this.peek() === '[';
            this.index++;
            const step = this.at;
            if (filter) this.filter();
            const name = this.name();
            left = { at: step, op: filter ? 'filter' : '.', name, args: [left] };
            if (!filter) left.closure = this.closure();
            else if (this.take(']') && this.closure()) {
                fail(step, 'syntax-error', 'Only a step can be repeated, and a filter is not one. Put "+" or "*" after the name of the end.');
            }
        }
        // A default has no precedence relative to other operators: it is a whole
        // expression or it is in parentheses, so nobody has to remember whether
        // `a + b else 0` completes the term or the sum.
        // `late implies waived else onTime` would look like two cases.
        if (whole && this.peek() === 'else' && !formula) {
            if (prefixed) this.misplacedDefault();
            while (this.peek() === 'else') {
                const operator = this.at;
                this.index++;
                if (['#', '-'].includes(this.peek())) this.misplacedDefault();
                left = { at: operator, op: 'else', args: [left, this.expression(prefix)] };
            }
            if (precedence.has(this.peek())) this.misplacedDefault();
            return left;
        }
        for (;;) {
            // `x not in E` is `not (x in E)`.
            const operator = this.at, negated = operator.text === 'not' && this.peek(1) === 'in';
            const level = negated ? comparison : precedence.get(operator.text) ?? -1;
            if (level < min) break;
            if (formula && level >= comparison) {
                const found = negated ? 'not in' : operator.text;
                fail(operator, 'syntax-error', `"${op}" gives a formula, which "${found}" cannot take. Put its operand in parentheses.`);
            }
            this.index += negated ? 2 : 1;
            const right = this.expression(operator.text === 'implies' ? level : level + 1, false);
            left = { at: operator, op: negated ? 'in' : operator.text, args: [left, right] };
            if (negated) left = { at: operator, op: 'not', args: [left] };
            formula = false;
            if (operator.text === 'iff') this.unchained();
        }
        if (min <= condition && this.peek() === 'else') this.misplacedDefault();
        return left;
    }

    /** The condition of a definition, whose own `iff` is the first of any chain. */
    private condition(): Expression {
        const result = this.expression(condition, true);
        this.unchained();
        return result;
    }

    // Readers could take `A iff B iff C` to say that all three agree, though
    // either grouping also holds when just one of them is true.
    private unchained(): void {
        if (this.peek() === 'iff') fail(this.at, 'syntax-error', 'Put one "iff" in parentheses. A chain of them has two readings.');
    }

    // `some x in E` begins a binding and `some x` tests a set.
    private binding(from = 0): boolean {
        return identifier.test(this.peek(from)) && (from ? [':', 'in', ','] : [':', 'in']).includes(this.peek(from + 1));
    }

    private separated<T>(read: () => T): T[] {
        const items = [read()];
        while (this.take(',')) items.push(read());
        return items;
    }

    private names(): Token[] {
        return this.separated(() => {
            const at = this.at;
            this.name();
            return at;
        });
    }

    private domain(): Domain {
        const at = this.at;
        const names = this.names();
        if (this.take(':')) return { at, names, type: this.name() };
        this.expect('in');
        return { at, names, values: this.expression(sum) };
    }

    private body(): Expression {
        if (!this.take('|')) this.error('"|" and a formula about the variable');
        return this.expression();
    }

    // A multiplicity never begins with a name, so `iff some loans` can be
    // followed by a member that begins with `[*]`.
    private filter(): void {
        if (this.peek(1) !== ']') {
            fail(this.at, 'syntax-error', 'Brackets take the name of one type or of a "let" with one parameter. ' +
                'Write another condition as in "{ x in loans | no x.dueOn }".');
        }
    }

    private auxiliary(): Expression {
        const { at, name, parameters, formula, body } = this.helper();
        return { at, op: formula ? 'let iff' : 'let', name, parameters, args: [body, this.body()] };
    }

    private helper(): Auxiliary {
        const at = this.at;
        this.index++;
        const name = this.name();
        const parameters = this.take('(') ? this.separated((): Parameter => {
            const name = this.at;
            this.name();
            this.expect(':');
            return { name, type: this.name() };
        }) : undefined;
        if (parameters) this.expect(')');
        const formula = this.take('iff');
        if (!formula) this.expect('=');
        return { at, name, parameters, formula, body: formula ? this.condition() : this.expression() };
    }

    private misplacedDefault(): never {
        fail(this.at, 'syntax-error', 'Put the default in parentheses, as in "(dueOn else startedOn)", to show what it applies to.');
    }

    private reusable(): boolean {
        if (this.peek() !== 'let' || !identifier.test(this.peek(1))) return false;
        const at = this.at, auxiliary = this.helper();
        (this.helpers.block?.auxiliaries ?? this.helpers.document).push(auxiliary);
        this.omit(at);
        return true;
    }

    /** Read the axioms between braces, whose auxiliaries are local to them. */
    private block(owner: string, read: () => void): void {
        const outer = this.helpers;
        this.helpers = { document: outer.document, block: { owner, auxiliaries: [] } };
        this.input.helpers.push(this.helpers);
        while (!this.take('}')) {
            if (this.reusable() || this.constraint(owner)) this.previous = undefined;
            else read();
        }
        this.helpers = outer;
    }

    private define(definition: Definition): void {
        this.input.definitions.push({ ...definition, helpers: this.helpers });
    }

    end(): void {
        if (this.peek()) this.error('end of input');
    }

    private fact(local?: string, owner?: string): void {
        const at = this.at;
        // As after the header of a type, the candidate is `self`.
        if (!local && !owner && at.source !== 'state' && this.peek(1) === 'iff') {
            const name = this.name();
            this.expect('iff');
            this.define({ at, kind: 'type', name, body: this.condition() });
            return;
        }
        if (!local && (this.peek(1) === '(' || this.qualifiedCall())) {
            const name = this.qualifiedName();
            this.expect('(');
            const participants = [this.at];
            const left = this.name();
            if (this.take(',')) participants.push(this.at);
            const right = participants.length === 2 ? this.name() : undefined;
            this.expect(')');
            if (owner || this.peek() === 'iff' || this.peek() === '=') {
                if (at.source === 'state') this.error('a ground fact');
                if (!right) {
                    if (owner) this.error('two relation parameters');
                    const self = left === 'self' ? '' : `, with "self" in place of ${left}`;
                    fail(at, 'syntax-error', this.peek() === 'iff'
                        ? `A type definition has no parameter. Write "${name} iff …"${self}.`
                        : `An attribute equation needs the context of the class that declares it. Write "context … { ${name} = … }"${self}.`);
                }
                this.expect('iff');
                if (right === left) fail(at, 'relation-participant-repeated', 'Use distinct names for the two participants.');
                this.define({ at, kind: 'relation', owner, name, parameter: left, second: right, participants, after: this.previous, body: this.condition() });
            } else {
                this.input.facts.push(right ? { at, kind: 'pair', name, left, right }
                    : { at, kind: 'membership', type: name, entity: left });
            }
            return;
        }
        const empty = this.peek(1) !== '=' && this.take('no');
        const inclusion = !empty && (this.peek(1) === 'in' || this.peek() === '-' || this.peek(1) === '.' && this.peek(3) === 'in' ||
            isTemporal(this.peek()) && this.peek(2) === 'in');
        const values = inclusion ? [this.value()] : [];
        if (inclusion) this.expect('in');
        const entity = local ?? this.name();
        if (!local) this.expect('.');
        const member = this.name();
        if (!empty && !inclusion) {
            this.expect('=');
            if (this.take('{')) values.push(...this.list('}', () => this.value()));
            else values.push(this.value());
        }
        this.input.facts.push({ at, kind: 'slot', entity, member, values, exact: !inclusion });
    }

    private individual(): void {
        const at = this.at;
        if (at.spelling) this.error('an unqualified individual name');
        const entity = this.name();
        this.input.individuals.push(at);
        if (this.take('instanceOf')) {
            const types = this.names();
            this.input.entries.push(types);
            for (const at of types) this.input.facts.push({ at, kind: 'membership', entity, type: at.text });
        }
        if (this.take('{')) while (!this.take('}')) this.fact(entity);
    }

    private invariant(owner?: string): void {
        const at = this.at;
        this.expect('invariant');
        const name = this.peek() === ':' ? undefined : this.name();
        this.expect(':');
        const start = this.index, body = this.expression();
        this.define({ at, kind: 'invariant', owner, unnamed: !name, name: name ?? `Invariant "${this.written(start)}"`, body });
        this.omit(at);
    }

    /** The source from a token to the last one read, on one line and without comments. */
    private written(start: number): string {
        return this.tokens.slice(start, this.index).map(({ text, offset, spelling }, i, tokens) => {
            const previous = tokens[i - 1];
            return (previous && previous.offset + (previous.spelling ?? previous.text).length < offset ? ' ' : '') + (spelling ?? text);
        }).join('');
    }

    // `acyclic: boolean` declares an attribute and `acyclic = …` defines one.
    private constraint(owner: string): boolean {
        const at = this.at, form = at.text;
        if (!['unique', 'disjoint', 'acyclic'].includes(form) || !identifier.test(this.peek(1))) return false;
        this.index++;
        const members = form === 'acyclic' ? [this.at] : this.names();
        if (form === 'acyclic') this.name();
        if (form === 'disjoint' && members.length < 2) this.error('"," and another end');
        this.input.constraints.push({ at, owner, form, members });
        this.omit(at);
        return true;
    }

    private equation(owner: string, name: string): void {
        const at = this.at;
        this.expect('=');
        this.define({ at, kind: 'attribute', owner, name, body: this.expression() });
        this.omit(at);
    }

    private bracket(open: string, close: string): void {
        if (this.take(open)) while (!this.take(close)) {
            if (!this.peek()) this.error(close);
            this.index++;
        }
    }

    /**
     * Langium reads past an axiom that is left out, and would give the
     * multiplicity of an association to the attribute before that axiom
     * (relational-extension.md, 5.3). Writing the default `[1]` where the
     * axiom was leaves every other declaration at its place.
     */
    private separate(from: Token): void {
        const room = [];
        for (let i = from.offset; i < this.at.offset; i++) if (!/[\r\n]/.test(this.projection[i])) room.push(i);
        // Only an equation such as `=3` is shorter.
        for (const [i, text] of (room.length < 3 ? ['[1]'] : [...'[1]']).entries()) this.projection[room[i]] = text;
    }

    /** The multiplicity of an attribute, or the token after one that has none. */
    private multiplicity(attribute: string): Token | undefined {
        const at = this.at;
        if (at.text !== '[') return at;
        const wrapped = at.line > this.tokens[this.index - 1].line;
        this.bracket('[', ']');
        if (wrapped && notation.includes(this.peek())) {
            const { source, line, column } = at;
            this.input.warnings.push({ source, line, column, code: 'multiplicity-on-next-line',
                message: `This multiplicity belongs to ${attribute}, and the association after it has [1]. ` +
                    `Write [1] after the type of ${attribute} to give the bracket to the association, or move the bracket up to keep this reading.` });
        }
        return undefined;
    }

    private relation(external: boolean): void {
        if (this.take('@')) this.name();
        let verb: string | undefined;
        if (external) {
            this.expect('relation');
            this.name();
        }
        this.bracket('(', ')');
        this.bracket('[', ']');
        if (!this.take('<>--') && !this.take('--<>')) this.expect('--');
        if (this.peek(1) === '--' || this.peek(1) === '--<>') { verb = this.name(); this.index++; }
        this.bracket('[', ']');
        this.bracket('(', ')');
        this.name();
        if (this.take('specializes')) this.qualifiedName();
        if (this.take('inverseOf')) this.qualifiedName();
        if (this.take('derivedFrom')) do { this.qualifiedName(); } while (this.take(','));
        this.previous = { verb };
    }

    private qualifiedName(): string {
        const head = this.name();
        return this.take('.') ? head + '.' + this.name() : head;
    }

    private generalizationSet(): void {
        this.take('disjoint');
        this.take('complete');
        this.expect('genset');
        this.name();
        if (this.take('where')) {
            do { this.qualifiedName(); } while (this.take(','));
            this.expect('specializes');
            this.qualifiedName();
        } else {
            this.expect('{');
            this.expect('general');
            this.qualifiedName();
            if (this.take('categorizer')) this.qualifiedName();
            this.expect('specifics');
            do { this.qualifiedName(); } while (this.take(','));
            this.expect('}');
        }
    }

    /** A datatype or an enumeration, which has no axioms of its own. */
    private datatype(): void {
        this.index++;
        this.name();
        if (this.take('of')) do { this.name(); } while (this.take(','));
        if (this.take('specializes')) do { this.name(); } while (this.take(','));
        this.bracket('{', '}');
    }

    private classifier(state: boolean): void {
        this.index++;
        this.input.classifiers.push(this.at);
        const owner = this.name();
        if (this.take('of')) do { this.name(); } while (this.take(','));
        if (!state) this.take('isPowerType');
        if (this.take('(')) {
            this.expect('instanceOf');
            const first = this.at;
            this.name();
            // Langium accepts one inline reference. Further entries have
            // the same semantics as separate membership assertions.
            const extra = this.at, others = this.take(',') ? this.names() : [];
            this.input.entries.push([first, ...others]);
            for (const at of others) this.input.facts.push({ at, kind: 'membership', entity: owner, type: at.text });
            this.omit(extra);
            this.expect(')');
        }
        if (this.take('specializes')) do { this.name(); } while (this.take(','));
        if (state) return;
        if (this.take('derivedFrom')) {
            do {
                this.name();
                if (this.take('.')) this.name();
            } while (this.take(','));
        }
        const head = this.at;
        if (this.take('iff')) {
            this.define({ at: head, kind: 'type', name: owner, body: this.condition() });
            this.omit(head);
        }
        if (!this.take('{')) return;
        let bare: Token | undefined;
        this.block(owner, () => {
            let decorators = 0;
            while (this.peek(decorators) === '@') decorators += 2;
            if (this.peek() === 'invariant') this.invariant(owner);
            else if (this.peek(decorators + 1) === ':') {
                this.index += decorators;
                const name = this.name();
                this.expect(':');
                this.take('ordered');
                if (!this.take('const')) this.take('addOnly');
                this.take('derived');
                this.name();
                bare = this.multiplicity(name);
                if (this.peek() === '=') this.equation(owner, name);
            }
            else if (this.peek(1) === '=') {
                const at = this.at;
                this.equation(owner, this.name());
                this.omit(at);
            } else if (identifier.test(this.peek()) && this.peek(1) === '(') {
                const at = this.at;
                this.fact(undefined, owner);
                this.omit(at);
            } else {
                if (bare && this.peek() === '[') this.separate(bare);
                bare = undefined;
                this.relation(false);
                return;
            }
            this.previous = undefined;
        });
    }

    document(source: 'ontology' | 'state' | 'axioms'): Input {
        const state = source === 'state';
        if (state) {
            const start = this.at;
            this.expect('state');
            this.name();
            this.expect('of');
            this.input.ontology = this.name();
            this.expect('{');
            this.omit(start);
        } else if (source === 'ontology') {
            // Modular ontologies use ordinary structural Tonto. Let the
            // structural parser read the entire entry, including locations.
            if (this.peek() === 'package' || (this.peek() === 'ontology' && ['bundles', 'package'].includes(this.peek(2))) ||
                this.tokens.some((t, i) => t.text === 'import' && this.peek(i + 2) === 'from')) {
                this.input.modular = true;
                this.input.structure = this.projection.join('');
                return this.input;
            }
            this.expect('ontology');
            this.input.ontology = this.name();
        } else if (this.peek() === 'axioms' && this.peek(1) !== 'iff' && identifier.test(this.peek(1))) {
            this.input.header = this.at;
            this.index++;
            this.name();
            this.expect('of');
            this.input.ontology = this.name();
        }
        while (this.peek() && !(state && this.peek() === '}')) {
            const at = this.at;
            if (source !== 'axioms' && Object.hasOwn(STEREOTYPES, this.peek())) {
                this.classifier(state);
            } else if (source === 'ontology' && ['@', 'relation'].includes(this.peek())) {
                this.relation(true);
                continue;
            } else if (source === 'ontology' && ['datatype', 'enum'].includes(this.peek()) && identifier.test(this.peek(1))) {
                this.datatype();
            } else if (source === 'ontology' && ['disjoint', 'complete', 'genset'].includes(this.peek())) {
                this.generalizationSet();
            } else {
                if (source !== 'axioms' && this.peek(1) !== '.' && this.take('individual')) this.individual();
                else if (!state && this.peek() === 'invariant') this.invariant();
                else if (!state && this.take('context')) {
                    const owner = this.name();
                    this.expect('{');
                    this.block(owner, () => {
                        if (this.peek() === 'invariant') this.invariant(owner);
                        else this.equation(owner, this.name());
                    });
                } else if (state || !this.reusable()) this.fact();
                this.omit(at);
            }
            this.previous = undefined;
        }
        if (state) {
            const end = this.at;
            this.expect('}');
            this.omit(end);
        }
        this.end();
        this.input.structure = this.projection.join('');
        return this.input;
    }
}

export function parseInput(source: 'ontology' | 'state' | 'axioms', text: string, label: string = source, names?: ReadonlyMap<string, string>): Input {
    return new Reader(label, text, names).document(source);
}

export function parseQuery(text: string, index: number, names?: ReadonlyMap<string, string>): Expression {
    const reader = new Reader(`query ${index + 1}`, text, names);
    const result = reader.expression();
    reader.end();
    return result;
}
