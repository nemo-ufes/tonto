import { causeOf, ONE_NATURE, ONE_SORTAL, type Cause } from './causes.js';
import { Contents } from './contents.js';
import { Existence } from './existence.js';
import type { Kind } from './expressions.js';
import { and, free, implies, isVariable, mentions, type Formula, type Term, type Variable } from './logic.js';
import { fractionOf } from './numbers.js';
import type { Slot } from './schema.js';
import { Symbols, Untranslatable, type Omission, type Translation } from './symbols.js';
import { kindsOf, nameOf, sortedThings, type Axiom, type Theory } from './theory.js';

export const join = (op: string, xs: string[], empty = op === 'and' ? 'true' : 'false'): string =>
    !xs.length ? empty : xs.length === 1 ? xs[0] : `(${op} ${xs.join(' ')})`;
export const emptySet = (sort: string) => `(as set.empty (Set ${sort}))`;
export const union = (xs: string[], sort = 'D') => join('set.union', xs, emptySet(sort));
const singleton = (x: string) => `(set.singleton ${x})`;
const listed = (xs: string[], sort = 'D') => union(xs.map(singleton), sort);
const member = (x: string, set: string) => `(set.member ${x} ${set})`;
const pair = (x: string, y: string) => `(tuple ${x} ${y})`;
const clean = (s: string) => s.replace(/[\r\n]/g, ' ');
export function apart(sets: string[]): string {
    return join('and', sets.flatMap((a, i) => sets.slice(i + 1).map(b => `(= (set.inter ${a} ${b}) ${emptySet('D')})`)));
}

function sort(kind: Kind): string {
    switch (kind) {
        case 'entity': return 'D';
        case 'boolean': return 'Bool';
        case 'number': return 'Real';
        case 'string': return 'String';
        default: throw new Untranslatable(`the SMT-LIB translation does not cover ${kind} values`);
    }
}

/** A type and the set of its instances have separate names, even for two empty types. */
export class Smt {
    readonly contents: Contents;
    readonly declarations = new Map<string, string>();
    readonly origins = new Map<string, readonly Cause[]>();
    readonly statements: string[] = [];
    readonly classes = new Map<string, string>();
    readonly entities = new Map<string, string>();
    readonly relations = new Map<Slot, string>();
    readonly natures = new Map<string, string>();
    readonly omitted: Omission[] = [];
    private readonly symbols = new Symbols();
    private readonly variables = new Map<Variable, string>();
    private lifted = 0;
    private reals = false;

    constructor(readonly theory: Theory) {
        this.contents = new Contents(theory);
    }

    declare(name: string, type: string): string {
        this.declarations.set(name, `(declare-const ${name} ${type})`);
        return name;
    }

    type(name: string): string {
        if (!this.theory.schema.classes.has(name)) throw new Untranslatable('the class is a structured datatype');
        const set = this.declare(this.symbols.of('type ' + name, 'instances_' + name), '(Set D)');
        this.classes.set(name, set);
        return set;
    }

    entity(name: string): string {
        const id = this.declare(this.symbols.of('entity ' + name, 'id_' + name), 'D');
        this.entities.set(name, id);
        return id;
    }

    nature(name: string): string {
        const set = this.declare(this.symbols.of('nature ' + name, 'nature_' + name), '(Set D)');
        this.natures.set(name, set);
        return set;
    }

    relation(slot: Slot): string {
        const known = this.relations.get(slot);
        if (known) return known;
        if (slot !== slot.forward) return `(rel.transpose ${this.relation(slot.forward)})`;
        const kinds = [this.contents.ownerKind(slot), slot.kind];
        if (kinds.includes('number')) this.reals = true;
        const type = `(Relation ${kinds.map(sort).join(' ')})`;
        const set = this.declare(this.symbols.of('slot ' + this.relations.size, 'pairs_' + nameOf(this.theory.schema, slot)), type);
        this.relations.set(slot, set);
        return set;
    }

    variable(v: Variable): string {
        if (!this.variables.has(v)) this.variables.set(v, 'v' + this.variables.size);
        return this.variables.get(v)!;
    }

    quantify(vs: readonly Variable[], body: string, op = 'forall'): string {
        return vs.length ? `(${op} (${vs.map(v => `(${this.variable(v)} ${sort(v.kind)})`).join(' ')}) ${body})` : body;
    }

    literal(kind: Kind, text: string): string {
        switch (kind) {
            case 'entity': return this.entity(text);
            case 'boolean': return text === 'true' ? 'true' : 'false';
            case 'string': return '"' + [...JSON.parse(text) as string].map(c => c === '"' ? '""' :
                /[ -~]/.test(c) && c !== '\\' ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`).join('') + '"';
            case 'number': {
                const [n, d] = fractionOf(text), abs = n < 0n ? -n : n;
                const value = d === 1n ? `${abs}.0` : `(/ ${abs}.0 ${d}.0)`;
                return n < 0n ? `(- ${value})` : value;
            }
            default: throw new Untranslatable(`the SMT-LIB translation does not cover ${kind} values`);
        }
    }

    /** Keep pure counts and integer arithmetic in Int. Values of a
     * numeric attribute, and divisions, require Real. */
    private integer(t: Term): boolean {
        return t.op === 'count' || t.op === 'value' && t.kind === 'number' && /^-?\d+$/.test(t.text)
            || t.op === 'arithmetic' && t.operator !== '/' && t.args.every(a => this.integer(a));
    }

    term(t: Term, integer = false): string {
        switch (t.op) {
            case 'variable': return this.variable(t.variable);
            case 'value': return integer ? String(BigInt(t.text)).replace(/^-(.+)$/, '(- $1)') : this.literal(t.kind, t.text);
            case 'entity': return this.entity(t.name);
            case 'arithmetic': return `(${t.operator} ${t.args.map(a => this.term(a, integer)).join(' ')})`;
            case 'count': {
                const size = `(set.card ${this.counted(t.variable, t.body)})`;
                return integer ? size : `(to_real ${size})`;
            }
            case 'sum': throw new Untranslatable('the SMT-LIB translation does not yet add up a family of values');
        }
    }

    private closure(slots: readonly Slot[]): string {
        return `(rel.tclosure ${union(slots.map(s => this.relation(s)), '(Tuple D D)')})`;
    }

    /** Recover the extension when the resolver has reduced a set expression to a membership test. */
    extension(v: Variable, f: Formula): string | undefined {
        if (f.op === 'instance' && isVariable(f.of, v) && this.theory.schema.classes.has(f.type)) return this.type(f.type);
        if (f.op === 'compare' && f.operator === '=' && isVariable(f.left, v) && !mentions(f.right, v)) return singleton(this.term(f.right));
        if ((f.op === 'or' || f.op === 'and') && f.args.length) {
            const xs = f.args.map(g => this.extension(v, g));
            if (xs.every(x => x !== undefined)) return join(f.op === 'or' ? 'set.union' : 'set.inter', xs);
        }
        return undefined;
    }

    /** A unary tuple and its component have the same cardinality. Other
     * comprehensions get a set parameterized by precisely the free variables. */
    protected counted(v: Variable, f: Formula): string {
        const direct = this.extension(v, f);
        if (direct) return direct;
        if (f.op === 'link' || f.op === 'reach') {
            const pairs = f.op === 'link' ? this.relation(f.slot) : this.closure(f.slots);
            if (isVariable(f.right, v) && !mentions(f.left, v)) return `(rel.join (set.singleton (tuple ${this.term(f.left)})) ${pairs})`;
            if (isVariable(f.left, v) && !mentions(f.right, v)) return `(rel.join ${pairs} (set.singleton (tuple ${this.term(f.right)})))`;
        }
        const args = [...free(f)].filter(x => x !== v), name = 'group' + this.lifted++;
        const result = args.length ? `(${name} ${args.map(x => this.variable(x)).join(' ')})` : name;
        const body = this.formula(f);
        this.declarations.set(name, `(declare-fun ${name} (${args.map(x => sort(x.kind)).join(' ')}) (Set ${sort(v.kind)}))`);
        this.add(this.quantify([...args, v], `(= ${member(this.variable(v), result)} ${body})`), 'membership of ' + name);
        return result;
    }

    formula(f: Formula): string {
        const term = (t: Term) => this.term(t), write = (g: Formula): string => this.formula(g);
        switch (f.op) {
            case 'and': case 'or': return join(f.op, f.args.map(write));
            case 'not': return `(not ${write(f.arg)})`;
            case 'iff': case 'implies': return join(f.op === 'iff' ? '=' : '=>', f.args.map(write));
            case 'compare': {
                const integer = this.integer(f.left) && this.integer(f.right);
                return `(${f.operator === '!=' ? 'distinct' : f.operator} ${this.term(f.left, integer)} ${this.term(f.right, integer)})`;
            }
            case 'instance': return this.theory.schema.classes.has(f.type) || this.theory.schema.isStructured(f.type)
                ? member(term(f.of), this.type(f.type)) : 'true';
            case 'nature': return member(term(f.of), this.nature(f.nature));
            case 'link': return member(pair(term(f.left), term(f.right)), this.relation(f.slot));
            case 'reach': return member(pair(term(f.left), term(f.right)), this.closure(f.slots));
            case 'classified': {
                const r = this.declare('inst', '(Relation D D)');
                return member(pair(term(f.of), term(f.type)), f.repeated ? `(rel.tclosure ${r})` : r);
            }
            case 'specializes': return member(pair(term(f.specific), term(f.general)), this.declare('below', '(Relation D D)'));
            case 'some': return this.quantify([f.variable], write(f.body), 'exists');
            case 'all': {
                const a = this.extension(f.variable, f.args[0]), b = a && this.extension(f.variable, f.args[1]);
                if (a && b) return `(set.subset ${a} ${b})`;
                return this.quantify([f.variable], write(implies(...f.args)));
            }
        }
    }

    axiom(a: Axiom): string {
        return this.quantify(a.variables, this.formula(implies(a.domain, a.condition)));
    }

    add(text: string, label: string, causes: readonly Cause[] = [], name = 'a' + this.origins.size): void {
        this.origins.set(name, causes);
        this.statements.push(`; ${clean(label)}\n(assert (! ${text} :named ${name}))`);
    }

    script(title: string): string {
        return [title, '(set-logic ALL)', '(declare-sort D 0)', ...this.declarations.values(), ...this.statements, '(check-sat)', ''].join('\n');
    }

    private attempt(name: string, work: () => void, at = { source: 'ontology', line: 1, column: 1 }): void {
        try { work(); } catch (error) {
            if (!(error instanceof Untranslatable)) throw error;
            this.omitted.push({ name, at, reason: error.message });
        }
    }

    private hierarchy(): void {
        const { schema, isState } = this.theory, classes = [...schema.classes.keys()];
        const inst = this.declare('inst', '(Relation D D)'), below = this.declare('below', '(Relation D D)');
        const types = this.nature('types');
        for (const t of classes) {
            const id = this.entity(t), above = [...schema.lineage.get(t)!].filter(u => u !== t);
            this.add(`(forall ((x D)) (= ${member(pair('x', id), inst)} ${member('x', this.type(t))}))`, 'instances of ' + t);
            this.add(`(forall ((y D)) (= ${member(pair(id, 'y'), below)} ${member('y', listed(above.map(u => this.entity(u))))}))`, 'supertypes of ' + t);
            if (!isState) this.add(member(id, types), t + ' is a type');
        }
        if (isState) {
            this.add(`(forall ((x D) (y D)) (=> (or ${member(pair('x', 'y'), inst)} ${member(pair('x', 'y'), below)}) ${member('y', types)}))`, 'only declared types classify');
            this.add(`(forall ((x D) (y D)) (=> ${member(pair('x', 'y'), below)} ${member('x', types)}))`, 'only declared types specialize');
            return;
        }
        this.add('(forall ((x D)) (not (or (set.member (tuple x x) inst) (set.member (tuple x x) below))))', 'proper classification and specialization');
        this.add('(set.subset (rel.join below below) below)', 'transitive specialization');
        this.add('(set.subset (rel.join inst below) inst)', 'inherited membership');
        this.add(`(forall ((x D) (t D)) (and (=> (set.member (tuple x t) inst) ${member('t', types)}) (=> (set.member (tuple x t) below) (and ${member('x', types)} ${member('t', types)}))))`, 'types classify and specialize');
        for (const [higher, bases] of schema.bases) for (const base of bases) {
            const b = this.entity(base), h = member('x', this.type(higher)), sub = member(pair('x', b), below);
            const power = schema.classes.get(higher)!.isPowerType;
            if (power || !this.contents.defined.has(higher)) this.add(`(forall ((x D)) ${power ? `(= ${h} (or (= x ${b}) ${sub}))` : `(=> ${h} ${sub})`})`,
                higher + ' classifies types of ' + base, [{ label: 'the declaration of ' + higher, at: schema.placeOf(higher) }]);
        }
    }

    write(title: string): Translation {
        const { theory, contents } = this, { schema, isState, population, kinds, queries } = theory;
        const goals: string[] = [], asking = queries.some(q => q.holds);
        const condition = (text: string, label: string, cause: Cause) => {
            if (!isState) this.add(text, label, [cause]);
            else if (!asking) goals.push(text);
        };
        const things = contents.things.map(x => this.entity(x));
        if (things.length > 1) this.add(`(distinct ${things.join(' ')})`, 'different names');
        for (const t of schema.classes.keys()) {
            const set = this.type(t);
            if (isState && !contents.defined.has(t)) this.add(`(= ${set} ${listed(contents.things.filter(x => population.has(x, t)).map(x => this.entity(x)))})`, t);
        }
        if (contents.hasTypes) this.hierarchy();
        if (!isState) {
            for (const x of contents.things) for (const t of contents.typesOf(x)) this.add(member(this.entity(x), this.type(t)), x + ' is a ' + t, [{ label: 'the facts about ' + x }]);
            for (const a of theory.typing) this.attempt(a.name, () => this.add(this.axiom(a), a.name, [causeOf(a)]), a.at);
        }
        if (kinds.length > 1) condition(apart(kinds.map(k => this.type(k))), ONE_SORTAL.label!, ONE_SORTAL);
        if (isState && !asking && kinds.length) goals.push(`(set.subset ${listed(sortedThings(theory).map(x => this.entity(x)))} ${union(kinds.map(k => this.type(k)))})`);
        for (const [s, rows] of contents.pairs()) this.attempt(nameOf(schema, s), () => {
            const r = this.relation(s), owner = contents.ownerKind(s);
            const pairs = rows.map(([x, y]) => pair(this.literal(owner, x), this.literal(s.kind, y)));
            if (isState) this.add(`(= ${r} ${listed(pairs, `(Tuple ${sort(owner)} ${sort(s.kind)})`)})`, 'values of ' + r);
            else {
                for (const p of pairs) this.add(member(p, r), 'given ' + r, [{ label: 'the facts about ' + nameOf(schema, s) }]);
                if (!s.relation && schema.classes.has(s.owner) && !Existence.of(schema).mayBeOfFormer(s)) {
                    this.add(`(forall ((x D) (y ${sort(s.kind)})) (=> ${member(pair('x', 'y'), r)} ${member('x', this.type(s.owner))}))`, 'owner of ' + r);
                }
            }
        });
        for (const rule of theory.rules) {
            const { head, variables, domain, condition: body, at } = rule, [x, y] = variables;
            const label = typeof head === 'string' ? head : nameOf(schema, head);
            this.attempt(label, () => {
                const lhs = typeof head === 'string' ? member(this.variable(x), this.type(head)) : member(pair(this.variable(x), this.variable(y)), this.relation(head));
                this.add(this.quantify(variables, `(= ${lhs} ${this.formula(and(domain, body))})`), 'definition of ' + label, [causeOf(rule)]);
            }, at);
        }
        for (const claim of contents.claims()) this.attempt(claim.code, () => {
            if (claim.code === 'membership-contradicts-definition') {
                condition(member(this.entity(claim.entity), this.type(claim.head)), claim.code, { label: 'the facts about ' + claim.entity });
                return;
            }
            const { subject, slot, values } = claim, r = this.relation(slot), x = this.literal(contents.ownerKind(slot), subject);
            const ys = values.map(y => this.literal(slot.kind, y));
            const text = claim.code === 'exact-set-mismatch' ? `(forall ((y ${sort(slot.kind)})) (=> ${member(pair(x, 'y'), r)} ${member('y', listed(ys, sort(slot.kind)))}))`
                : join('and', ys.map(y => member(pair(x, y), r)));
            condition(text, claim.code, { label: 'the facts about ' + subject });
        });
        for (const a of [...theory.checks, ...theory.expectations]) this.attempt(a.name, () => condition(this.axiom(a), a.name, causeOf(a)), a.at);
        if (!asking && !isState) for (const a of theory.conjectures) this.attempt(a.name, () => {
            this.statements.push('; conjecture ' + clean(a.name));
            goals.push(this.axiom(a));
        }, a.at);
        for (const [i, q] of queries.entries()) this.attempt(q.text, () => {
            if (q.holds) {
                this.statements.push('; query ' + clean(q.text));
                goals.push(this.formula(q.holds));
            }
            else this.statements.push(`; ${clean(q.text)}\n(define-fun answer${i + 1} ((${this.variable(q.variable)} ${sort(q.variable.kind)})) Bool ${this.formula(q.condition)})`);
        });
        if (isState) for (const [nature, set] of this.natures) {
            const own = kindsOf(theory, nature).map(t => this.type(t));
            if (nature === 'types' && contents.hasTypes) own.push(listed([...schema.classes.keys()].map(t => this.entity(t))));
            this.add(`(= ${set} ${union(own)})`, nature);
        }
        else if (this.natures.size > 1) this.add(apart([...this.natures.values()]), ONE_NATURE.label!, [ONE_NATURE]);
        if (goals.length) this.add(`(not ${join('and', goals)})`, asking ? 'counterexample to the queries' : isState ? 'a failed check' : 'a false conjecture', [], 'goal');
        else this.statements.push('; No translated goal. Check satisfiability of the premises.');
        for (const { name, reason } of this.omitted) this.statements.push('; Withheld ' + clean(name + ' because ' + reason));
        return { text: this.script(title), omitted: this.omitted, approximated: this.reals ? [{ what: 'numbers', where: 'SMT-LIB uses real values for rational attributes.' }] : [] };
    }
}

export function smtlibOf(theory: Theory, title: string): Translation {
    return new Smt(theory).write(title);
}
