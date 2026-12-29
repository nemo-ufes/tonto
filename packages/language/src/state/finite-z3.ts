import { possibleNaturesOf } from '../utils/nature-reasoning.js';
import { amountsFor } from './amounts.js';
import { completing } from './completeness.js';
import { Contents } from './contents.js';
import { Existence } from './existence.js';
import { suggestedScope, variedMembers, type ExplorationScope } from './exploration.js';
import type { Kind } from './expressions.js';
import { walk, type Comparison, type Formula, type Term, type Variable } from './logic.js';
import { calculate, compareNumbers, fractionOf } from './numbers.js';
import type { Slot } from './schema.js';
import type { FiniteModel } from './situation.js';
import { Untranslatable } from './symbols.js';
import { compareTemporal, incomparable, isTemporal, shiftTemporal } from './temporal.js';
import type { Axiom, Rule, Theory } from './theory.js';
import type { Names } from './tptp.js';

interface Value {
    readonly id: string;
    readonly kind: Kind;
    readonly text: string;
}

type Ground = Value | { readonly kind: 'number'; readonly script: string };
type Binding = ReadonlyMap<Variable, Value>;
interface Cell { readonly symbol: string; readonly tuple: readonly Value[]; readonly bit: string }

const app = (op: string, parts: readonly string[]) => `(${op} ${parts.join(' ')})`;
const negate = (text: string) => text === 'true' ? 'false' : text === 'false' ? 'true' : app('not', [text]);
function combine(op: 'and' | 'or', parts: readonly string[]): string {
    const [unit, zero] = op === 'and' ? ['true', 'false'] : ['false', 'true'];
    if (parts.includes(zero)) return zero;
    const kept = [...new Set(parts.filter(part => part !== unit))];
    return kept.length ? kept.length === 1 ? kept[0] : app(op, kept) : unit;
}
const all = (parts: readonly string[]) => combine('and', parts);
const any = (parts: readonly string[]) => combine('or', parts);
const equals = (a: string, b: string) => a === b ? 'true' : a === 'true' ? b : b === 'true' ? a :
    a === 'false' ? negate(b) : b === 'false' ? negate(a) : app('=', [a, b]);
const implication = (a: string, b: string) => a === b || a === 'false' || b === 'true' ? 'true' :
    a === 'true' ? b : b === 'false' ? negate(a) : app('=>', [a, b]);
const add = (parts: readonly string[], zero: string) => parts.length > 1 ? app('+', parts) : parts[0] ?? zero;
const tally = (parts: readonly string[], real = false) => {
    const [zero, one] = real ? ['0.0', '1.0'] : ['0', '1'];
    return add(parts.flatMap(bit => bit === 'false' ? [] : bit === 'true' ? [one] : [app('ite', [bit, one, zero])]), zero);
};
const numeral = (n: bigint): string => n < 0n ? `(- ${-n}.0)` : `${n}.0`;
function real(value: string): string {
    const [n, d] = fractionOf(value);
    return d === 1n ? numeral(n) : app('/', [numeral(n), numeral(d)]);
}
const numeric = (value: Ground): string => 'script' in value ? value.script : real(value.text);

function holds(operator: Comparison, order: number): string {
    return String(operator === '=' ? !order : operator === '!=' ? !!order : operator === '>' ? order > 0 :
        operator === '>=' ? order >= 0 : operator === '<' ? order < 0 : order <= 0);
}

/** A closed, finite carrier. Each membership or link is a Boolean cell, including when it is false. */
export class FiniteZ3 {
    readonly maximum: number;
    readonly notes: readonly string[];
    readonly names: Names;
    readonly projection: readonly string[];
    readonly script: string;
    readonly bits: readonly string[];
    private readonly contents: Contents;
    private readonly carrier: readonly Value[];
    private readonly named = new Map<string, Value>();
    private readonly pools = new Map<Kind, Map<string, Value>>();
    private readonly literals = new Map<Kind, Set<string>>();
    private readonly kinds: readonly string[];
    private readonly natures = new Map<string, ReadonlySet<string> | undefined>();
    private readonly typeSymbols: ReadonlyMap<string, string>;
    private readonly fieldSymbols: ReadonlyMap<Slot, string>;
    private readonly tuples = new Map<string, Cell>();
    private readonly paths = new Map<string, { domain: readonly Value[]; cells: readonly (readonly string[])[] }>();
    private readonly symbols: string[] = [];
    private readonly assertions = new Set<string>();
    private readonly instance = 'classification';
    private readonly specializes = 'specialization';

    constructor(private readonly theory: Theory, scope: ExplorationScope, vary: readonly string[], private readonly checkTime: () => void) {
        const { schema, kinds } = theory, bounds = scope.bounds ?? [];
        const query = theory.queries.find(q => !q.derived);
        if (query && !query.holds) throw new Untranslatable(`“${query.text}” gives values. Enter a formula that is true or false.`);
        const contents = this.contents = new Contents({ ...theory, conjectures: [], independences: [] });
        this.kinds = kinds;
        this.typeSymbols = new Map([...schema.classes.keys()].map((name, index) => [name, `type${index}`]));
        this.fieldSymbols = new Map(contents.fields.map((slot, index) => [slot, `field${index}`]));
        for (const type of kinds) this.natures.set(type, possibleNaturesOf(schema.classes.get(type)!));
        for (const bound of bounds) if (!kinds.includes(bound.type)) throw new Untranslatable(`“${bound.type}” is not an ultimate sortal. Use Find states where to constrain a more specific type.`);
        const named = contents.things, allBounded = kinds.length && kinds.every(kind => bounds.some(bound => bound.type === kind));
        const typeObjects = named.filter(name => schema.classes.has(name)).length;
        this.maximum = scope.maximum ?? (allBounded ? typeObjects + bounds.reduce((n, bound) => n + bound.maximum, 0) : suggestedScope(contents));
        // The worker accepts at most 8 MiB per request. Leave room for constraints and model blockers.
        const slots = Math.max(this.maximum, named.length);
        if (slots > 4096 || slots * slots * contents.fields.filter(slot => slot.kind === 'entity').length > 100_000) {
            throw new Untranslatable('This scope needs too many ground facts for bundled Z3. Reduce the scope or use Alloy.');
        }
        if (schema.departed.size || named.some(name => schema.isValue(name) && schema.isStructured(schema.typeOf(name)!))) {
            throw new Untranslatable('Bundled Z3 cannot yet explore declared former individuals or structured values. Use Alloy for this ontology.');
        }
        this.carrier = Array.from({ length: slots }, (_, i): Value => {
            const id = `object${i}`, text = named[i] ?? id, value = { id, kind: 'entity', text } as const;
            if (i < named.length) this.named.set(text, value);
            else this.symbols.push(`(declare-const live_${id} Bool)`);
            return value;
        });
        const type = (name: string) => this.typeSymbols.get(name) ?? name;
        const field = (slot: Slot) => this.fieldSymbols.get(slot.root.forward)!;
        this.scanValues();
        for (const slot of contents.fields) {
            this.domain(contents.ownerKind(slot));
            this.domain(slot.kind);
        }
        const values = new Map([...this.pools].map(([kind, pool]) => [kind, new Map([...pool].flatMap(([text, value]) =>
            kind !== 'string' || this.literals.get(kind)?.has(text) ? [[text, value.id] as const] : []))]));
        this.names = {
            type, field, sort: kind => kind, constants: values, orders: new Map(),
            entities: new Map([...this.named].map(([name, value]) => [name, value.id])),
            ...contents.hasTypes && { levels: { instance: this.instance, specializes: this.specializes } }
        };
        this.projection = variedMembers(contents, vary).map(member => typeof member === 'string' ? type(member) : field(member));
        const history = Existence.of(schema);
        this.notes = [
            ...contents.fields.some(slot => !['entity', 'boolean'].includes(slot.kind) && !slot.kind.startsWith('enum '))
                ? ['Bundled Z3 searches finite pools of attribute values.'] : [],
            ...contents.fields.some(slot => slot.ordered) ? ['Bundled Z3 explores the values of ordered attributes as sets.'] : [],
            ...contents.hasTypes ? ['Bundled Z3 explores the type objects declared in the ontology.'] : [],
            ...history.ends.size || history.formerEnds.length ? ['Bundled Z3 explores states with no former individuals.'] : []
        ];
        if (this.maximum < named.length) this.emit('false');
        else {
            this.structure(bounds);
            this.facts();
            for (const axiom of [...theory.typing, ...theory.checks, ...completing(theory)]) this.axiom(axiom);
            for (const rule of theory.rules) this.definition(rule);
            if (query?.holds) this.emit(this.formula(query.holds, new Map()));
            this.orderSlots();
        }
        this.bits = [...this.tuples.values()].map(cell => cell.bit);
        this.script = [...this.symbols, ...[...this.assertions].map(assertion => `(assert ${assertion})`)].join('\n');
    }

    private emit(assertion: string): void { if (assertion !== 'true') this.assertions.add(assertion); }

    private scanValues(): void {
        const { rules, typing, checks, queries } = this.theory;
        const add = (kind: Kind, text: string) => {
            const known = this.literals.get(kind) ?? new Set<string>();
            known.add(kind === 'number' ? calculate('+', text, '0')! : text);
            this.literals.set(kind, known);
        };
        for (const formula of [...rules, ...typing, ...checks].flatMap(item => [item.domain, item.condition]).concat(queries.map(q => q.holds ?? q.condition))) {
            this.checkTime();
            for (const node of walk(formula)) if (node.op === 'value') add(node.kind, node.text);
        }
        for (const { slot, subject, values } of this.theory.population.given.links) {
            const kind = this.contents.ownerKind(slot);
            if (kind !== 'entity') add(kind, subject);
            if (slot.kind !== 'entity') for (const value of values) add(slot.kind, value);
        }
    }

    private domain(kind: Kind): readonly Value[] {
        if (kind === 'entity') return this.carrier;
        if (!this.pools.has(kind)) {
            const known = this.literals.get(kind) ?? new Set<string>(), fresh = new Set(known);
            if (kind === 'number') {
                const numbers = [...known];
                for (const value of amountsFor({ ...this.theory, conjectures: [] }).at(-1) ?? []) fresh.add(value);
                for (let i = 0; i <= this.maximum; i++) fresh.add(String(i));
                for (const a of numbers) for (const b of numbers) {
                    this.checkTime();
                    const divided = calculate('/', a, b);
                    if (divided !== undefined) fresh.add(divided);
                }
                // The state language has decimal literals. Non-terminating results are not writable facts.
                for (const value of fresh) if (value.includes('/')) fresh.delete(value);
            } else if (kind === 'string') {
                for (let i = 0; i < Math.max(3, this.maximum); i++) fresh.add(JSON.stringify(i < 26 ? String.fromCharCode(65 + i) : `A${i - 25}`));
            } else if (kind === 'boolean') {
                fresh.add('true').add('false');
            } else if (isTemporal(kind)) {
                if (!fresh.size) fresh.add(kind === 'date' ? 'date "2026-01-01"' : kind === 'time' ? 'time "12:00:00"' : 'datetime "2026-01-01T12:00:00Z"');
                for (const value of [...fresh]) for (const offset of [-1, 1] as const) {
                    const next = shiftTemporal(value, offset);
                    if (next) fresh.add(next);
                }
            } else if (kind.startsWith('enum ')) {
                for (const literal of this.theory.schema.literalsOf(kind.slice(5)) ?? []) fresh.add(literal);
            } else if (kind !== 'empty') {
                throw new Untranslatable('Bundled Z3 cannot yet explore structured datatypes. Use Alloy for this ontology.');
            }
            const prefix = `value${this.pools.size}_`;
            this.pools.set(kind, new Map([...fresh].map((text, i) => [text, { id: prefix + i, kind, text }])));
        }
        return [...this.pools.get(kind)!.values()];
    }

    private value(kind: Kind, text: string): Value {
        if (kind === 'entity') {
            const value = this.named.get(text);
            if (!value) throw new Untranslatable(`Bundled Z3 could not bind the named individual ${text}.`);
            return value;
        }
        this.domain(kind);
        const value = this.pools.get(kind)!.get(kind === 'number' ? calculate('+', text, '0')! : text);
        if (!value) throw new Untranslatable(`Bundled Z3 cannot represent ${text} as a finite value.`);
        return value;
    }

    private isType(value: Value): boolean { return this.named.get(value.text) === value && this.theory.schema.classes.has(value.text); }
    private present(value: Value): string { return value.kind === 'entity' && this.named.get(value.text) !== value ? `live_${value.id}` : 'true'; }

    private cell(symbol: string, ...tuple: Value[]): string {
        const key = [symbol, ...tuple.map(value => value.id)].join('_');
        if (!this.tuples.has(key)) {
            this.checkTime();
            this.tuples.set(key, { symbol, tuple, bit: key });
            this.symbols.push(`(declare-const ${key} Bool)`);
        }
        return key;
    }

    private member(type: string, value: Value): string {
        const { schema } = this.theory, symbol = this.typeSymbols.get(type);
        if (!symbol) {
            if (schema.isDatatype(type)) return String(schema.kindOfType(type) === value.kind);
            const base = value.kind.startsWith('enum ') ? value.kind.slice(5) : value.kind;
            return String(!!schema.lineageOf(base)?.has(type));
        }
        return value.kind === 'entity' && schema.acceptsLevel(type, this.isType(value)) ? this.cell(symbol, value) : 'false';
    }

    private link(slot: Slot, a: Value, b: Value): string {
        const forward = slot.root.forward, symbol = this.fieldSymbols.get(forward);
        if (!symbol) throw new Untranslatable(`Bundled Z3 cannot identify the member ${slot.owner}.${slot.name ?? slot.target}.`);
        return slot.root === forward ? this.cell(symbol, a, b) : this.cell(symbol, b, a);
    }

    private structure(bounds: readonly { type: string; maximum: number; exact: boolean }[]): void {
        const { contents, carrier, kinds } = this, { schema } = this.theory;
        const classification = (x: Value) => kinds.map(type => this.member(type, x));
        for (const x of carrier) {
            const own = classification(x), present = this.present(x);
            if (!this.isType(x)) this.emit(equals(present, any(own)));
            this.emit(app('<=', [tally(own), '1']));
            for (const type of schema.classes.keys()) this.emit(implication(this.member(type, x), present));
        }
        for (const { type, maximum, exact } of bounds) this.emit(app(exact ? '=' : '<=', [tally(carrier.map(x => this.member(type, x))), String(maximum)]));
        for (const slot of contents.fields) {
            for (const a of this.domain(contents.ownerKind(slot))) for (const b of this.domain(slot.kind)) {
                this.emit(implication(this.link(slot, a, b), all([this.member(slot.owner, a), this.member(slot.target, b)])));
            }
        }
        if (!contents.hasTypes) return;
        const types = carrier.filter(x => this.isType(x));
        for (const x of carrier) for (const t of types) this.emit(equals(this.cell(this.instance, x, t), this.member(t.text, x)));
        for (const x of types) for (const t of types) this.emit(equals(this.cell(this.specializes, x, t), String(x !== t && schema.lineageOf(x.text).has(t.text))));
        for (const [higher, bases] of schema.bases) for (const base of bases) for (const x of types) {
            const eligible = String(schema.lineageOf(x.text).has(base) && (schema.classes.get(higher)!.isPowerType || x.text !== base));
            const member = this.member(higher, x);
            this.emit(schema.classes.get(higher)!.isPowerType ? equals(member, eligible) : implication(member, eligible));
        }
    }

    private orderSlots(): void {
        const { carrier, kinds, contents } = this;
        const anonymous = carrier.filter(x => this.present(x) !== 'true');
        if (anonymous.length < 2) return;
        // Renaming preserves all these counts, even when the other endpoint can also move.
        const rank = (x: Value) => kinds.reduceRight((last, type, i) => app('ite', [this.member(type, x), String(i), last]), String(kinds.length));
        const classes = [...this.theory.schema.classes.keys()].filter(type => !kinds.includes(type));
        const relations = contents.fields.filter(slot => !!slot.relation && slot.kind === 'entity' && contents.ownerKind(slot) === 'entity');
        const closures = [...this.paths.values()].filter(({ domain }) => domain === carrier).map(({ cells }) => cells);
        const profile = (x: Value) => {
            const i = carrier.indexOf(x);
            return [rank(x), ...classes.map(type => tally([this.member(type, x)])),
                ...closures.flatMap(cells => [tally(cells[i]), tally(cells.map(row => row[i]))]),
                ...relations.flatMap(slot => [tally(carrier.map(y => this.link(slot, x, y))), tally(carrier.map(y => this.link(slot, y, x)))])];
        };
        const profiles = anonymous.map(x => profile(x).map((term, i) => {
            const name = `profile_${x.id}_${i}`;
            this.symbols.push(`(define-fun ${name} () Int ${term})`);
            return name;
        }));
        for (const [i, right] of profiles.slice(1).entries()) this.emit(profiles[i].reduceRight((rest, left, column) => {
            const other = right[column];
            return any([app('<', [left, other]), all([equals(left, other), rest])]);
        }, 'true'));
    }

    private facts(): void {
        const { population } = this.theory, { contents } = this;
        for (const [name, value] of this.named) for (const type of contents.typesOf(name)) this.emit(this.member(type, value));
        for (const { entity, type } of population.stated.memberships) this.emit(this.member(type, this.value('entity', entity)));
        for (const [slot, pairs] of contents.pairs()) for (const [owner, value] of pairs) {
            this.emit(this.link(slot, this.value(contents.ownerKind(slot), owner), this.value(slot.kind, value)));
        }
        for (const { slot, subject, expected, exact } of population.stated.links) {
            const owner = this.value(contents.ownerKind(slot), subject);
            for (const value of this.domain(slot.kind)) if (expected.has(value.text) || exact) {
                const pair = this.link(slot, owner, value);
                this.emit(expected.has(value.text) ? pair : negate(pair));
            }
        }
    }

    private each<T>(variables: readonly Variable[], bound: Binding, take: (bound: Binding, values: readonly Value[]) => T): T[] {
        const bindings = new Map(bound), values: Value[] = [], found: T[] = [];
        const loop = (i: number) => {
            this.checkTime();
            if (i === variables.length) { found.push(take(bindings, values)); return; }
            const variable = variables[i];
            for (const value of this.domain(variable.kind)) {
                bindings.set(variable, value);
                values[i] = value;
                loop(i + 1);
            }
            bindings.delete(variable);
        };
        loop(0);
        return found;
    }

    private axiom({ variables, domain, condition }: Axiom): void {
        this.each(variables, new Map(), (bound, values) => {
            const when = all([...values.map(value => this.present(value)), this.formula(domain, bound)]);
            if (when !== 'false') this.emit(implication(when, this.formula(condition, bound)));
        });
    }

    private definition({ head, variables, domain, condition }: Rule): void {
        this.each(variables, new Map(), (bound, [a, b]) => {
            const lhs = typeof head === 'string' ? this.member(head, a) : this.link(head, a, b);
            const when = all([this.present(a), ...b ? [this.present(b)] : [], this.formula(domain, bound)]);
            this.emit(equals(lhs, when === 'false' ? when : all([when, this.formula(condition, bound)])));
        });
    }

    private term(term: Term, bound: Binding): Ground {
        switch (term.op) {
            case 'variable': return bound.get(term.variable)!;
            case 'entity': return this.value('entity', term.name);
            case 'value': return this.value(term.kind, term.text);
            case 'arithmetic': return { kind: 'number', script: app(term.operator, term.args.map(part => numeric(this.term(part, bound)))) };
            case 'count': return { kind: 'number', script: tally(this.each([term.variable], bound, (inner, [value]) =>
                all([this.present(value), this.formula(term.body, inner)])), true) };
            case 'sum': return { kind: 'number', script: add(this.each([...term.variables, term.amount], bound, (inner, values) => {
                const test = all([...values.map(value => this.present(value)), this.formula(term.body, inner)]);
                return test === 'false' ? '0.0' : app('ite', [test, numeric(inner.get(term.amount)!), '0.0']);
            }), '0.0') };
        }
    }

    private comparison(op: Comparison, left: Ground, right: Ground): string {
        if (!('script' in left) && !('script' in right)) {
            if (left.kind === 'number' && right.kind === 'number') return holds(op, compareNumbers(left.text, right.text));
            if (op === '=' || op === '!=') return String((left.id === right.id) === (op === '='));
            if (isTemporal(left.kind) && !incomparable(left.text, right.text)) return holds(op, compareTemporal(left.text, right.text));
            return 'false';
        }
        return app(op === '!=' ? 'distinct' : op, [numeric(left), numeric(right)]);
    }

    private lookup(value: Ground, of: (a: Value) => string): string {
        if (!('script' in value)) return of(value);
        return any(this.domain(value.kind).map(candidate => all([of(candidate), this.comparison('=', value, candidate)])));
    }

    private formula(formula: Formula, bound: Binding): string {
        const term = (value: Term) => this.term(value, bound), read = (part: Formula) => this.formula(part, bound);
        const pair = (a: Term, b: Term, of: (x: Value, y: Value) => string) => this.lookup(term(a), x => this.lookup(term(b), y => of(x, y)));
        switch (formula.op) {
            case 'and': return all(formula.args.map(read));
            case 'or': return any(formula.args.map(read));
            case 'not': return negate(read(formula.arg));
            case 'iff': return equals(read(formula.args[0]), read(formula.args[1]));
            case 'implies': {
                const when = read(formula.args[0]);
                return when === 'false' ? 'true' : implication(when, read(formula.args[1]));
            }
            case 'compare': return this.comparison(formula.operator, term(formula.left), term(formula.right));
            case 'instance': return this.lookup(term(formula.of), value => this.member(formula.type, value));
            case 'nature': return this.lookup(term(formula.of), x => this.isType(x) ? String(formula.nature === 'types') :
                any(this.kinds.filter(type => this.natures.get(type)?.has(formula.nature)).map(type => this.member(type, x))));
            case 'link': return pair(formula.left, formula.right, (a, b) => this.link(formula.slot, a, b));
            case 'classified': return pair(formula.of, formula.type, (x, t) => this.isType(t) ? formula.repeated
                ? this.reaches(this.instance, this.carrier, (a, b) => this.isType(b) ? this.member(b.text, a) : 'false', x, t) : this.member(t.text, x) : 'false');
            case 'specializes': return pair(formula.specific, formula.general, (a, b) => String(this.isType(a) && this.isType(b) &&
                a !== b && this.theory.schema.lineageOf(a.text).has(b.text)));
            case 'reach': {
                const key = formula.slots.map(slot => `${this.fieldSymbols.get(slot.root.forward)}_${Number(slot === slot.forward)}`).join('_');
                const domain = this.domain(this.contents.ownerKind(formula.slots[0]));
                return pair(formula.left, formula.right, (a, b) => this.reaches(key, domain,
                    (x, y) => any(formula.slots.map(slot => this.link(slot, x, y))), a, b));
            }
            case 'some': return any(this.each([formula.variable], bound, (inner, [value]) => all([this.present(value), this.formula(formula.body, inner)])));
            case 'all': return all(this.each([formula.variable], bound, (inner, [value]) => {
                const when = all([this.present(value), this.formula(formula.args[0], inner)]);
                return when === 'false' ? 'true' : implication(when, this.formula(formula.args[1], inner));
            }));
        }
    }

    /** Shared stages keep the transitive closure exact without expanding all paths. */
    private reaches(key: string, domain: readonly Value[], link: (a: Value, b: Value) => string, from: Value, to: Value): string {
        if (!this.paths.has(key)) {
            const name = `path${this.paths.size}`;
            let paths = domain.map(a => domain.map(b => link(a, b)));
            for (const k of domain.keys()) {
                this.checkTime();
                paths = paths.map((row, i) => row.map((direct, j) => {
                    const via = all([paths[i][k], paths[k][j]]), body = any([direct, via]);
                    if (body === direct || body === via || body === 'true') return body;
                    const bit = `${name}_${k}_${i}_${j}`;
                    this.symbols.push(`(define-fun ${bit} () Bool ${body})`);
                    return bit;
                }));
            }
            this.paths.set(key, { domain, cells: paths });
        }
        return this.paths.get(key)!.cells[domain.indexOf(from)]?.[domain.indexOf(to)] ?? 'false';
    }

    blocker(assignment: ReadonlyMap<string, boolean>, projected: boolean): string {
        const selected = new Set(this.projection);
        const cells = [...this.tuples.values()].filter(cell => !projected || selected.has(cell.symbol));
        return `(assert ${any(cells.map(({ bit }) => assignment.get(bit) ? negate(bit) : bit))})`;
    }

    model(assignment: ReadonlyMap<string, boolean>): FiniteModel {
        const elements = new Map<string, string[]>([['entity', []]]), rows = new Map<string, string[][]>();
        const constants = new Map<string, string>(), numbers = new Map<string, string>();
        for (const signature of [this.names.entities, ...this.names.constants.values()]) for (const atom of signature.values()) constants.set(atom, atom);
        for (const x of this.carrier) if (this.present(x) === 'true') elements.get('entity')!.push(x.id);
        for (const { symbol, tuple, bit } of this.tuples.values()) if (assignment.get(bit)) {
            if (tuple.length === 1) {
                if (!elements.get('entity')!.includes(tuple[0].id)) elements.get('entity')!.push(tuple[0].id);
                const own = elements.get(symbol) ?? [];
                own.push(tuple[0].id);
                elements.set(symbol, own);
            } else {
                const own = rows.get(symbol) ?? [];
                own.push(tuple.map(value => value.id));
                rows.set(symbol, own);
            }
            for (const value of tuple) if (value.kind === 'number') numbers.set(value.id, value.text);
        }
        for (const [kind, pool] of this.pools) elements.set(kind, [...pool.values()].map(value => value.id));
        return { elements, rows, constants, numbers };
    }
}
