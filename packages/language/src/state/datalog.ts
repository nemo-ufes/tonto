import { Existence } from './existence.js';
import type { Kind } from './expressions.js';
import { and, compare, hasCount, not, or, renewed, separated, some, walk, free, type Comparison, type Formula, type Term, type Variable } from './logic.js';
import type { Slot } from './schema.js';
import { contentOf, Symbols, Untranslatable, type Omission, type Translation } from './symbols.js';
import { kindsOf, sortedThings, type Axiom, type Rule, type Theory } from './theory.js';

const reserved = ['abs', 'and', 'as', 'autoinc', 'band', 'bnot', 'bor', 'brie', 'btree', 'bshl', 'bshr', 'bxor', 'cat', 'choice', 'comp', 'contains', 'count', 'decl', 'eqrel', 'false',
    'float', 'functor', 'include', 'inline', 'input', 'itof', 'itou', 'land', 'limitsize', 'lnot', 'lor', 'lxor', 'magic', 'match', 'max', 'mean', 'min', 'nil', 'number', 'ord', 'output',
    'overridable', 'override', 'plan', 'pragma', 'printsize', 'range', 'recursive_iteration_cnt', 'stateful', 'strlen', 'substr', 'sum', 'symbol', 'to_float', 'to_number', 'to_string',
    'to_unsigned', 'true', 'type', 'unsigned', 'utof', 'utoi', 'violation', 'refuted', 'answer'];

/** A condition in the body of a rule. Its variables get their names once the rule is complete. */
interface Literal { pieces: readonly (string | Variable)[]; binds: readonly Variable[]; needs: readonly Variable[] }

const opposite: Record<Comparison, Comparison> = { '=': '!=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };

/** One step towards literals: a connective in terms of `and`, `or`, `some` and the negation of an atom or of `some`. */
function opened(f: Formula): Formula {
    const next = step(f);
    return next === f ? f : opened(next);
}

function step(f: Formula): Formula {
    if (f.op === 'implies') return or(not(f.args[0]), f.args[1]);
    if (f.op === 'iff') return or(and(...f.args), and(not(f.args[0]), not(f.args[1])));
    if (f.op === 'all') return not(some(f.variable, and(f.args[0], not(f.args[1]))));
    if (f.op !== 'not') return f;
    const g = f.arg;
    switch (g.op) {
        case 'and': return or(...g.args.map(not));
        case 'or': return and(...g.args.map(not));
        case 'implies': return and(g.args[0], not(g.args[1]));
        case 'iff': return or(and(g.args[0], not(g.args[1])), and(not(g.args[0]), g.args[1]));
        case 'all': return some(g.variable, and(g.args[0], not(g.args[1])));
        // Both sides of a comparison have a value, so the opposite one holds where this one does not.
        case 'compare': return compare(opposite[g.operator], g.left, g.right);
        default: return f;
    }
}

const COUNT = 'count : { ';
const SUM = 'sum ';

const isAtom = (f: Formula) => ['instance', 'nature', 'classified', 'specializes', 'link', 'reach'].includes(f.op);

/**
 * A Soufflé program that computes a state and lists what it violates
 * (datalog-semantics.md). What a state says of an ordinary type, relation or
 * attribute is a fact. What it says of a defined one is a claim, kept apart
 * from the computed instances so that no claim is its own evidence. The
 * engine orders the rules, since the check has refused circular definitions.
 */
class Datalog {
    private readonly symbols = new Symbols(reserved);
    private readonly declared = new Map<string, string>();
    /** The rules of each section, in the order in which they were asked for. */
    private readonly helpers: string[] = [];
    private readonly known = new Map<string, string>();
    /** The heads that have no rule here, with the reason, which is one for each axiom that reads them. */
    private readonly missing = new Map<string, string>();
    private readonly rules = new Map<string, Rule>();
    private readonly numeral: 'number' | 'float';
    private auxiliaries = 0;
    private counts = 0;

    constructor(private readonly theory: Theory) {
        for (const rule of theory.rules) this.rules.set(this.keyOf(rule.head), rule);
        this.numeral = this.isInteger() ? 'number' : 'float';
    }

    private get schema() { return this.theory.schema; }

    /** Whether whole numbers do for every value, which an engine compares exactly. */
    private isInteger(): boolean {
        const { given } = this.theory.population;
        const isWhole = (text: string) => /^-?\d{1,9}$/.test(text);
        if (given.links.some(({ slot, values }) => slot.kind === 'number' && !values.every(isWhole))) return false;
        if (this.schema.slots.some(s => s.kind === 'number' && !s.relation && [...s.data.values()].some(vs => ![...vs].every(isWhole)))) return false;
        const formulas = [...this.theory.rules, ...this.theory.checks, ...this.theory.expectations, ...this.theory.conjectures, ...this.theory.queries].map(part => part.condition);
        for (const f of formulas) for (const part of walk(f)) {
            if (part.op === 'arithmetic' && part.operator === '/' || part.op === 'value' && part.kind === 'number' && !isWhole(part.text)) return false;
        }
        return true;
    }

    private keyOf(head: string | Slot): string {
        return typeof head === 'string' ? head : `slot ${this.schema.slots.indexOf(head)}`;
    }

    private sort(kind: Kind): string {
        return kind === 'number' ? this.numeral : 'symbol';
    }

    /** The relation for a type, for the links of an association or for the values of an attribute. */
    private relation(head: string | Slot): string {
        const key = this.keyOf(head);
        if (typeof head === 'string') {
            const name = this.symbols.of(key, head);
            this.declared.set(name, 'x: symbol');
            return name;
        }
        const { owner, relation, name: member } = head;
        const name = this.symbols.of(key, relation ? relation.name ?? `${owner}_${member ?? head.target}` : `${owner}_${member}`);
        const ends = relation ? [head.inverse!.kind, head.kind] : ['entity' as Kind, head.kind];
        this.declared.set(name, `x: ${this.sort(ends[0])}, y: ${this.sort(ends[1])}`);
        return name;
    }

    /** The relation that takes what a state says, which is another one where a rule decides. */
    private supplied(head: string | Slot): string {
        const name = this.relation(head);
        if (!this.rules.has(this.keyOf(head))) return name;
        const claimed = this.symbols.of(`claimed ${this.keyOf(head)}`, `claimed_${name}`);
        this.declared.set(claimed, this.declared.get(name)!);
        return claimed;
    }

    private constant(kind: Kind, text: string): string {
        if (kind !== 'number') return this.quoted(contentOf(kind, text));
        return this.numeral === 'float' && !text.includes('.') ? `${text}.0` : text;
    }

    private quoted(text: string): string {
        return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;
    }

    private helper(key: string, wanted: string, columns: string, define: (name: string) => string[]): string {
        const known = this.known.get(key);
        if (known) return known;
        const name = this.symbols.of(`helper ${key}`, wanted);
        this.known.set(key, name);
        this.declared.set(name, columns);
        this.helpers.push(...define(name));
        return name;
    }

    /** The closure of some oriented links, from pairs to pairs. */
    private closure(slots: readonly Slot[]): string {
        const wanted = slots.length === 1 ? `reaches_${this.relation(slots[0])}` : 'reaches';
        const sort = this.sort(slots[0].kind);
        return this.helper(`reach ${slots.map(s => this.keyOf(s)).join()}`, wanted, `x: ${sort}, y: ${sort}`, name => slots.flatMap(slot => {
            const step = (x: string, y: string) => slot === slot.forward ? `${this.relation(slot)}(${x}, ${y})` : `${this.relation(slot.forward)}(${y}, ${x})`;
            return [`${name}(x, y) :- ${step('x', 'y')}.`, `${name}(x, z) :- ${name}(x, y), ${step('y', 'z')}.`];
        }));
    }

    /** Each entity with the types that it instantiates, among the ordinary ones and some defined ones. */
    private typed(candidates: readonly string[], repeated: boolean): string {
        const types = [...this.schema.classes.keys()].filter(t => !this.rules.has(t) || candidates.includes(t));
        const direct = this.helper(`typed ${candidates.join()}`, 'has_type', 'x: symbol, t: symbol', name =>
            types.map(t => `${name}(x, ${this.quoted(t)}) :- ${this.available(t)}(x).`));
        return !repeated ? direct : this.helper(`typed repeatedly ${candidates.join()}`, 'has_type_through', 'x: symbol, t: symbol', name =>
            [`${name}(x, t) :- ${direct}(x, t).`, `${name}(x, u) :- ${name}(x, t), ${direct}(t, u).`]);
    }

    private classifiers(): string {
        return this.helper('classifiers', 'classifier', 't: symbol', name => [...this.schema.classes.keys()].map(t => `${name}(${this.quoted(t)}).`));
    }

    private specialization(): string {
        return this.helper('specializes', 'specializes', 'specific: symbol, general: symbol', name =>
            [...this.schema.lineage].flatMap(([t, all]) => [...all].filter(u => u !== t).map(u => `${name}(${this.quoted(t)}, ${this.quoted(u)}).`)));
    }

    /** What has a nature, which its ultimate sortal determines. */
    private nature(nature: string): string {
        return this.helper(`nature ${nature}`, `has_nature_${nature}`, 'x: symbol', name => {
            return [...kindsOf(this.theory, nature).map(t => `${name}(x) :- ${this.available(t)}(x).`), ...nature === 'types' ? [`${name}(x) :- ${this.classifiers()}(x).`] : []];
        });
    }

    /** A relation that an axiom reads, which has to have all of its rules. */
    private available(head: string | Slot): string {
        const reason = this.missing.get(this.keyOf(head));
        if (reason) throw new Untranslatable(reason);
        return this.relation(head);
    }

    private atom(f: Formula): Literal {
        const literal = (relation: string, ...terms: Term[]): Literal => {
            const pieces = terms.flatMap((t, i) => [...i ? [', '] : [], ...this.pieces(t)]), variables = terms.flatMap(t => t.op === 'variable' ? [t.variable] : []);
            return { pieces: [`${relation}(`, ...pieces, ')'], binds: variables, needs: [] };
        };
        switch (f.op) {
            case 'instance': return literal(this.schema.kindOfType(f.type) === 'entity' || this.schema.isStructured(f.type) || this.schema.enumerations.has(f.type)
                ? this.available(f.type) : this.scalar(f.type), f.of);
            case 'nature': return literal(this.nature(f.nature), f.of);
            case 'classified': return literal(this.typed(f.candidates, !!f.repeated), f.of, f.type);
            case 'specializes': return literal(this.specialization(), f.specific, f.general);
            case 'link': return literal(this.available(f.slot), f.left, f.right);
            case 'reach':
                for (const slot of f.slots) this.available(slot.forward);
                return literal(this.closure(f.slots), f.left, f.right);
            default: throw new Error(`No literal for "${f.op}".`);
        }
    }

    private scalar(type: string): never {
        throw new Untranslatable(`the values of ${type} cannot be listed`);
    }

    private pieces(term: Term): (string | Variable)[] {
        switch (term.op) {
            case 'variable': return [term.variable];
            case 'entity': return [this.quoted(term.name)];
            case 'value': return [this.constant(term.kind, term.text)];
            case 'arithmetic': return ['(', ...this.pieces(term.args[0]), ` ${term.operator} `, ...this.pieces(term.args[1]), ')'];
            case 'count': case 'sum': throw new Error('A count and a sum need a literal of their own.');
        }
    }

    /** What some variables get their values from, among the literals so far. */
    private grounding(variables: Iterable<Variable>, literals: readonly Literal[]): Literal[] {
        const found = new Set<Literal>(), pending = [...variables];
        for (const v of pending) {
            const source = literals.find(l => l.binds.includes(v));
            if (!source) throw new Untranslatable(`nothing lists the values of ${v.name}`);
            if (found.has(source)) continue;
            found.add(source);
            pending.push(...source.needs);
        }
        return literals.filter(l => found.has(l));
    }

    /** A relation with the values for which a formula holds, among those that the variables outside it can have. */
    private auxiliary(formula: Formula, variables: readonly Variable[], own: readonly Variable[], literals: readonly Literal[], wanted: string): string {
        const context = this.grounding(variables, literals), name = `${wanted}_${++this.auxiliaries}`;
        const bodies = this.bodies([formula], context).map(body => this.written([name, '(', ...listed([...variables, ...own]), ')'], body));
        // The same condition in two branches of a disjunction needs one relation.
        const key = bodies.map(b => b.replaceAll(name, '')).join('\n'), known = this.known.get(key);
        if (known && bodies.length) return known;
        const relation = this.symbols.of(name);
        this.known.set(key, relation);
        this.declared.set(relation, [...variables, ...own].map((v, i) => `x${i + 1}: ${this.sort(v.kind)}`).join(', '));
        this.helpers.push(...bodies);
        return relation;
    }

    /** A variable for what is added up. It has no meaning outside the braces of its sum, so one is enough. */
    private readonly summand: Variable = { id: Number.MIN_SAFE_INTEGER, name: 'a', kind: 'number' };

    /** A term as an operand, with the literals that its counts and sums need. */
    private operand(term: Term, literals: readonly Literal[], isWhole = false): { pieces: (string | Variable)[]; added: Literal[] } {
        if (term.op === 'arithmetic') {
            const [a, b] = term.args.map(t => this.operand(t, literals));
            return { pieces: ['(', ...a.pieces, ` ${term.operator} `, ...b.pieces, ')'], added: [...a.added, ...b.added] };
        }
        if (term.op === 'sum') {
            // Two equal amounts are different rows, since each comes with what it is the amount of.
            const { variables, amount, body } = term, own = [...variables, amount], outside = [...free(body)].filter(v => !own.includes(v)), relation = this.auxiliary(body, outside, own, literals, 'added');
            const n: Variable = { id: -++this.counts, name: 'total', kind: 'number' };
            return { pieces: [n], added: [{ pieces: [n, ' = ', SUM, this.summand, ' : { ', relation, '(', ...listed([...outside, ...own]).map(v => v === amount ? this.summand : variables.includes(v as Variable) ? '_' : v), ') }'], binds: [n], needs: outside }] };
        }
        if (term.op !== 'count') return { pieces: isWhole ? [(term as { text: string }).text] : this.pieces(term), added: [] };
        const { variable, body } = term, outside = [...free(body)].filter(v => v !== variable);
        const n: Variable = { id: -++this.counts, name: 'n', kind: 'number' };
        let counted: (string | Variable)[];
        if ((body.op === 'link' || body.op === 'instance') && isSimple(body, variable)) counted = this.atom(body).pieces.map(p => p === variable ? '_' : p);
        else {
            const relation = this.auxiliary(body, outside, [variable], literals, 'counted');
            counted = [relation, '(', ...outside.flatMap(v => [v, ', ']), '_)'];
        }
        const aggregate = [COUNT, ...counted, ' }'];
        return { pieces: this.numeral === 'float' && !isWhole ? ['to_float(', n, ')'] : [n], added: [{ pieces: [n, ' = ', ...aggregate], binds: [n], needs: outside }] };
    }

    /** A formula as `opened` gives it, in which no relation has a count as its argument. */
    private separated(f: Formula): Formula {
        const g = opened(f);
        return isAtom(g.op === 'not' ? g.arg : g) ? separated(g, hasCount, () => ({ id: -++this.counts, name: 'n', kind: 'number' })) : g;
    }

    /** The bodies of the rules that together hold where every one of some formulas does. */
    private bodies(formulas: readonly Formula[], literals: readonly Literal[]): Literal[][] {
        // A condition that is copied for each of some values has the same quantifiers in each copy, and here they end up in one body.
        const distinct = (f: Formula) => renewed(f, new Map(), like => ({ ...like, id: -++this.counts }));
        const pending = formulas.map(f => this.separated(distinct(f))), taken = [...literals];
        const isBound = (vs: Iterable<Variable>) => [...vs].every(v => taken.some(l => l.binds.includes(v)));
        // The facts have the values that a state gives, and an axiom can put together others. So a value is tested here, after something else gives it.
        const isMade = (f: Formula): f is Formula & { op: 'instance' } => f.op === 'instance' && !!f.composed && !isBound(free(f));
        // Its attributes say which value it is, and not that there is one.
        const isPart = (f: Formula) => f.op === 'link' && !f.slot.relation && f.left.op === 'variable' && pending.some(g => isMade(g) && free(g).has((f.left as { variable: Variable }).variable));
        const isOpen = (f: Formula) => f.op === 'instance' && (this.schema.isStructured(f.type) || !!this.schema.valuesBelow(f.type).length) && !isBound(free(f)) || isMade(f) || isPart(f);
        for (;;) {
            const at = pending.findIndex(f => isAtom(f) && !isOpen(f));
            if (at >= 0) {
                taken.push(this.atom(pending.splice(at, 1)[0]));
                continue;
            }
            const nested = pending.findIndex(f => f.op === 'and' || f.op === 'some');
            if (nested >= 0) {
                const [f] = pending.splice(nested, 1);
                pending.push(...(f.op === 'and' ? f.args : f.op === 'some' ? [f.body] : []).map(g => this.separated(g)));
                continue;
            }
            // An equation gives a value to a variable that no relation lists.
            const equation = pending.findIndex(f => f.op === 'compare' && f.operator === '=' && [[f.left, f.right], [f.right, f.left]].some(([a, b]) =>
                a.op === 'variable' && !isBound([a.variable]) && isBound(free({ op: 'compare', operator: '=', left: b, right: b }))));
            if (equation >= 0) {
                const [f] = pending.splice(equation, 1) as (Formula & { op: 'compare' })[];
                const [own, other] = f.left.op === 'variable' && !isBound([f.left.variable]) ? [f.left, f.right] : [f.right, f.left];
                const { pieces, added } = this.operand(other, taken), needs = [...free({ op: 'compare', operator: '=', left: other, right: other }), ...added.flatMap(l => l.binds)];
                taken.push(...added, { pieces: [...this.pieces(own), ' = ', ...pieces], binds: [(own as { variable: Variable }).variable], needs });
                continue;
            }
            const choice = pending.findIndex(f => f.op === 'or');
            if (choice >= 0) {
                const [f] = pending.splice(choice, 1) as (Formula & { op: 'or' })[];
                return f.args.flatMap(arg => this.bodies([arg, ...pending], taken));
            }
            // What is about each value is about those that there are.
            const listed = pending.some(isMade) ? -1 : pending.findIndex(isOpen);
            if (listed < 0) break;
            taken.push(this.atom(pending.splice(listed, 1)[0]));
        }
        const made = pending.find(isMade);
        if (made) throw new Untranslatable(`it puts together a value of ${made.type}, and a rule selects among the values that there are`);
        for (const f of pending) {
            if (f.op === 'compare') {
                // Counts are whole numbers, also in a program with others.
                const isWhole = [f.left, f.right].every(t => t.op === 'count' || t.op === 'value' && /^-?\d+$/.test(t.text));
                const [a, b] = [f.left, f.right].map(t => this.operand(t, taken, isWhole));
                this.grounding(free(f), taken);
                taken.push(...a.added, ...b.added, { pieces: [...a.pieces, ` ${f.operator} `, ...b.pieces], binds: [], needs: [] });
            } else if (f.op === 'not' && f.arg.op === 'some') {
                const variables = [...free(f)], relation = this.auxiliary(f.arg, variables, [], taken, 'some');
                taken.push({ pieces: variables.length ? [`!${relation}(`, ...listed(variables), ')'] : [`!${relation}()`], binds: [], needs: [] });
            } else if (f.op === 'not') {
                this.grounding(free(f), taken);
                taken.push({ pieces: ['!', ...this.atom(f.arg).pieces], binds: [], needs: [] });
            } else throw new Error(`No literal for "${f.op}".`);
        }
        // A disjunction can leave a body that contradicts itself.
        const texts = new Set(taken.map(l => this.texts(l))), isFalse = [...texts].some(t => t.startsWith('!') && texts.has(t.slice(1)));
        return isFalse ? [] : [taken];
    }

    private texts({ pieces }: Pick<Literal, 'pieces'>): string {
        return pieces.map(p => typeof p === 'string' ? p : `?${p.id}`).join('');
    }

    /** The text of a rule, in which each variable has a name of its own. */
    private written(head: readonly (string | Variable)[], body: readonly Literal[]): string {
        const symbols = new Symbols(reserved), counts = new Map<string, Variable>(), same = new Map<string | Variable, Variable>();
        // Soufflé 2.5 ends with a memory fault if a rule counts the same twice, so the second count goes by the variable of the first.
        for (const { pieces: [n, , ...counted] } of body) {
            if (typeof n === 'string' || counted[0] !== COUNT && counted[0] !== SUM) continue;
            const key = this.texts({ pieces: counted }), first = counts.get(key);
            if (first) same.set(n, first);
            else counts.set(key, n);
        }
        const once = (pieces: readonly (string | Variable)[]) => pieces.map(p => same.get(p) ?? p);
        head = once(head);
        let distinct = [...new Map(body.map(l => once(l.pieces)).map(pieces => [this.texts({ pieces }), pieces])).values()], mentions = [...head, ...distinct.flat()];
        for (let before = Infinity; distinct.length < before;) {
            before = distinct.length;
            // An equation for a value that nothing reads says only that there is one, as there always is.
            distinct = distinct.filter(([first, second]) => typeof first === 'string' || second !== ' = ' || mentions.filter(q => q === first).length > 1);
            mentions = [...head, ...distinct.flat()];
        }
        // What only one literal mentions has no name.
        const write = (pieces: readonly (string | Variable)[]) => pieces.map(p => typeof p === 'string' ? p
            : mentions.filter(q => q === p).length === 1 ? '_' : symbols.of(String(p.id), p.name)).join('');
        const start = write(head), literals = distinct.map(write);
        return literals.length ? `${start} :- ${literals.join(', ')}.` : `${start}.`;
    }

    private rule({ head, variables, domain, condition }: Rule): string[] {
        const bodies = this.bodies([domain, condition], []);
        for (const body of bodies) this.grounding(variables, body);
        return bodies.map(body => this.written([`${this.relation(head)}(`, ...listed(variables), ')'], body));
    }

    /** Whatever makes a rule fail, the axioms that read its head have no translation either. */
    private definitions(omitted: Omission[]): string[] {
        const failed = (rule: Rule, reason: string) => {
            const { head, at } = rule, name = typeof head === 'string' ? head : head.name ?? head.relation?.name ?? head.target;
            omitted.push({ at, name, reason });
            this.missing.set(this.keyOf(head), `it depends on ${name}, for which there are no rules here`);
        };
        for (;;) {
            const before = this.missing.size, marks = { helpers: this.helpers.length, known: new Map(this.known), auxiliaries: this.auxiliaries };
            const result = this.theory.rules.filter(r => !this.missing.has(this.keyOf(r.head))).flatMap(rule => {
                try {
                    return this.rule(rule);
                } catch (error) {
                    if (!(error instanceof Untranslatable)) throw error;
                    failed(rule, error.message);
                    return [];
                }
            });
            if (this.missing.size === before) return result;
            // Start again without what turned out to be missing.
            this.helpers.length = marks.helpers;
            this.known.clear();
            for (const [k, v] of marks.known) this.known.set(k, v);
            this.auxiliaries = marks.auxiliaries;
        }
    }

    /** What an ordinary membership or link entails, and what a claim about a defined one entails. */
    private consequences(): string[] {
        const result: string[] = [], add = (head: string, body: string) => { if (!result.includes(`${head} :- ${body}.`)) result.push(`${head} :- ${body}.`); };
        for (const { code, domain, condition } of this.theory.typing) {
            if (code === 'specialization' && domain.op === 'instance' && condition.op === 'instance') add(`${this.supplied(condition.type)}(x)`, `${this.supplied(domain.type)}(x)`);
            if (code === 'subsets-violated') result.push(this.written(this.atom(condition).pieces, [this.atom(domain)]));
        }
        const existence = Existence.of(this.schema), { ends } = existence, declared = [...this.schema.departed.keys()].filter(x => this.theory.population.former.has(x)), over = ends.size || declared.length ? this.helper('over', 'no_longer_exists', 'x: symbol', name => [...declared.map(x => `${name}(${this.quoted(x)}).`), ...[...ends].map(slot => {
            const staying = existence.persistingNatures(slot.owner).flatMap(nature => kindsOf(this.theory, nature)).map(k => `, !${this.supplied(k)}(x)`);
            return `${name}(x) :- ${this.supplied(slot)}(x, _)${staying.join('')}.`;
        })]) : '';
        for (const slot of this.schema.relations) {
            const pairs = this.supplied(slot), unlessOver = (end: Slot) => over && existence.mayLeadToFormer(end) ? `, !${over}(x)` : '';
            if (this.schema.classes.has(slot.owner)) add(`${this.supplied(slot.owner)}(x)`, `${pairs}(x, _)${unlessOver(slot.inverse!)}`);
            if (this.schema.classes.has(slot.target)) add(`${this.supplied(slot.target)}(x)`, `${pairs}(_, x)${unlessOver(slot)}`);
            if (slot.relation!.stereotype !== 'instantiation') continue;
            for (const [t, lineage] of this.schema.lineage) if (lineage.has(slot.owner)) add(`${this.supplied(t)}(x)`, `${pairs}(x, ${this.quoted(t)})`);
        }
        return result;
    }

    private facts(): string[] {
        const { population } = this.theory, result = new Set<string>();
        for (const { entity, type } of population.given.memberships) result.add(`${this.supplied(type)}(${this.quoted(entity)}).`);
        const data = new Set<string>();
        for (const { slot, subject, values } of population.given.links) for (const value of values) {
            const [x, y] = [this.constant(slot.relation ? slot.inverse!.kind : 'entity', subject), this.constant(slot.kind, value)];
            result.add(`${this.supplied(slot.forward)}(${slot === slot.forward ? `${x}, ${y}` : `${y}, ${x}`}).`);
            if (slot.kind === 'data') data.add(value);
            if (slot.relation && slot.inverse!.kind === 'data') data.add(subject);
        }
        // The attributes of a value of a datatype belong to it in every state.
        for (const slot of this.schema.slots) if (!slot.relation) for (const [value, items] of slot.data) {
            if (!this.schema.isStructured(slot.owner) && !this.schema.isValue(value)) continue;
            data.add(value);
            for (const item of items) result.add(`${this.supplied(slot)}(${this.constant('data', value)}, ${this.constant(slot.kind, item)}).`);
        }
        for (const value of data) for (const type of this.schema.lineageOf(value.slice(0, value.indexOf(' ')))) if (this.schema.isStructured(type)) result.add(`${this.relation(type)}(${this.constant('data', value)}).`);
        for (const [type, literals] of this.schema.enumerations) for (const literal of literals) result.add(`${this.relation(type)}(${this.quoted(`${type}.${literal}`)}).`);
        return [...result];
    }

    /** What a state says of a defined type or relation, and which sets it says are complete. */
    private claims(): string[] {
        const result: string[] = [], { given } = this.theory.population;
        const violation = (code: string, name: string, witness: string, body: string) => `violation(${this.quoted(code)}, ${this.quoted(name)}, ${witness}) :- ${body}.`;
        for (const rule of this.rules.values()) {
            if (this.missing.has(this.keyOf(rule.head))) continue;
            const { head } = rule, name = this.relation(head);
            if (typeof head === 'string') result.push(violation('membership-contradicts-definition', head, 'x', `${this.supplied(head)}(x), !${name}(x)`));
            else result.push(violation('tuple-contradicts-definition', name, this.witness(['x', head.relation ? head.inverse!.kind : 'entity'], ['y', head.kind]).join(''), `${this.supplied(head)}(x, y), !${name}(x, y)`));
        }
        for (const [i, { slot, subject, values, exact }] of given.links.entries()) {
            const isDefined = this.rules.has(this.keyOf(slot.forward)), found = slot.read(subject);
            // Which ordinary links there are is known in a state, so an exact set of them is checked only where it is wrong.
            if (!exact || this.missing.has(this.keyOf(slot.forward)) || this.theory.isState && !isDefined && [...found].every(v => values.includes(v))) continue;
            const kind = slot.kind, x = this.constant(slot.relation ? slot.inverse!.kind : 'entity', subject), relation = this.relation(slot.forward);
            const listed = this.helper(`listed ${i}`, `listed_${i + 1}`, `y: ${this.sort(kind)}`, name => values.map(v => `${name}(${this.constant(kind, v)}).`));
            result.push(violation('exact-set-mismatch', `${subject}.${slot.name ?? relation}`, this.witness(['y', kind]).join(''), `${relation}(${slot === slot.forward ? `${x}, y` : `y, ${x}`}), !${listed}(y)`));
        }
        return result;
    }

    /** The counterexample that a violation names. */
    private witness(...columns: [string | Variable, Kind][]): (string | Variable)[] {
        const texts = columns.flatMap(([v, kind], i): (string | Variable)[] => [...i ? [', ", ", '] : [], ...kind === 'number' ? ['to_string(', v, ')'] : [v]]);
        return columns.length > 1 ? ['cat(', ...texts, ')'] : columns.length ? texts : ['""'];
    }

    private checks(omitted: Omission[]): string[] {
        const { checks, expectations } = this.theory;
        const result = this.exceptions([...checks, ...expectations], ({ code, name }) => `violation(${this.quoted(code)}, ${this.quoted(name)}, `, omitted);
        // Everything has one ultimate sortal, which says what it is.
        const kind = this.helper('kinds', 'has_kind', 'x: symbol, t: symbol', name => this.theory.kinds.map(t => `${name}(x, ${this.quoted(t)}) :- ${this.relation(t)}(x).`));
        result.push(`violation("invalid-ultimate-sortal", "two ultimate sortals", x) :- ${kind}(x, t), ${kind}(x, u), t != u.`);
        const individuals = sortedThings(this.theory);
        if (individuals.length) {
            const individual = this.helper('individuals', 'individual', 'x: symbol', name => individuals.map(x => `${name}(${this.quoted(x)}).`));
            result.push(`violation("invalid-ultimate-sortal", "no ultimate sortal", x) :- ${individual}(x), !${kind}(x, _).`);
        }
        return result;
    }

    /** A rule for each way in which one of some conditions can fail, whose head begins as given and ends with the counterexample. */
    private exceptions(axioms: readonly Axiom[], begin: (axiom: Axiom) => string, omitted: Omission[], given: readonly Literal[] = []): string[] {
        const result: string[] = [];
        for (const axiom of axioms) {
            const { name, at, variables, domain, condition } = axiom;
            try {
                const head = [begin(axiom), ...this.witness(...variables.map((v): [Variable, Kind] => [v, v.kind])), ')'];
                for (const body of this.bodies([domain, not(condition)], [])) result.push(this.written(head, [...body, ...given]));
            } catch (error) {
                if (!(error instanceof Untranslatable)) throw error;
                omitted.push({ at, name, reason: error.message });
            }
        }
        return result;
    }

    /** What breaks an axiom is no counterexample to what follows from them. */
    private refutations(omitted: Omission[]): string[] {
        const { conjectures } = this.theory;
        if (!conjectures.length) return [];
        const broken = this.helper('broken', 'broken', 'rule: symbol', name => [`${name}(r) :- violation(r, _, _), r != "expectation-failed".`]);
        this.declared.set('refuted', 'conjecture: symbol, witness: symbol');
        return this.exceptions(conjectures, ({ name }) => `refuted(${this.quoted(name)}, `, omitted, [{ pieces: [`!${broken}(_)`], binds: [], needs: [] }]);
    }

    private answers(omitted: Omission[]): string[] {
        return this.theory.queries.flatMap(({ text, variable, condition }, i) => {
            try {
                const name = `answer_${i + 1}`, bodies = this.bodies([condition], []);
                for (const body of bodies) this.grounding([variable], body);
                this.declared.set(name, `value: ${this.sort(variable.kind)}`);
                return [`// ${text}`, `.output ${name}`, ...bodies.map(body => this.written([`${name}(`, variable, ')'], body))];
            } catch (error) {
                if (!(error instanceof Untranslatable)) throw error;
                omitted.push({ at: { source: `query ${i + 1}`, line: 1, column: 1 }, name: text, reason: error.message });
                return [];
            }
        });
    }

    write(title: string): Translation {
        const omitted: Omission[] = [];
        const definitions = this.definitions(omitted), consequences = this.consequences();
        const facts = this.facts(), claims = this.claims(), checks = this.checks(omitted), answers = this.answers(omitted);
        const refuted = this.refutations(omitted);
        const outputs = [...this.rules.values()].filter(r => !this.missing.has(this.keyOf(r.head))).map(r => `.output ${this.relation(r.head)}`);
        const section = (heading: string, lines: readonly string[]) => lines.length ? [`// ${heading}`, ...lines, ''] : [];
        const declarations = [...this.declared].map(([name, columns]) => `.decl ${name}(${columns})`);
        const text = [title, '', '// Nothing can be said yet of some of these relations.', '.pragma "suppress-warnings" "*"', '',
            ...section('The relations. What a state says of a defined one is a claim, which its rules have to bear out.', [...declarations, '.decl violation(rule: symbol, axiom: symbol, witness: symbol)']),
            ...section('Consequences of ordinary memberships and links, and of claims.', consequences),
            ...section('Definitions.', definitions),
            ...section('Conditions that the rules use.', this.helpers),
            ...section('Facts.', facts),
            ...section('What is wrong. No other rule reads it.', [...claims, ...checks]),
            ...section('Conjectures that the facts refute. Only facts without a violation do.', refuted),
            ...section('Answers.', answers),
            '.output violation', ...this.theory.conjectures.length ? ['.output refuted'] : [], ...outputs, ''].join('\n');
        return { text, omitted, ...this.numeral === 'float' && {
            approximated: [{ what: 'numbers' as const, where: 'Soufflé calculates decimals in binary floating point, so a program can find a difference where 0.1 + 0.2 is compared with 0.3, or miss one between long decimals. "tonto evaluate" calculates them exactly.' }] } };
    }
}

const listed = (variables: readonly Variable[]) => variables.flatMap((v, i): (string | Variable)[] => i ? [', ', v] : [v]);

/** Whether an atom has a variable as one of its arguments, and once. */
function isSimple(f: Formula, variable: Variable): boolean {
    const terms = f.op === 'link' ? [f.left, f.right] : f.op === 'instance' ? [f.of] : [];
    return terms.filter(t => t.op === 'variable' && t.variable === variable).length === 1 && !terms.some(hasCount);
}

export function datalogOf(theory: Theory, title: string): Translation {
    return new Datalog(theory).write(title);
}
