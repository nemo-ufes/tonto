import { and, keyOf, not, or, some, type Formula, type Term } from './logic.js';

/** A proposition by its number, negated below zero. */
type Literal = number;

/** One of these holds, because of these statements. Without any, it holds by what the propositions mean. */
interface Clause { readonly literals: readonly Literal[]; readonly statements: readonly number[] }

/** Keep the compact constraint when replaying statements to explain a contradiction. */
type Statement = Formula | { readonly exclusive: readonly Formula[] };

/** Either which propositions can hold together, or the statements that exclude it. */
export type Answer = { readonly holds: (f: Formula) => boolean } | { readonly because: ReadonlySet<number> };

/** Harder questions than anybody asks of one individual stay open. */
const patience = 20000;

const none: ReadonlySet<number> = new Set();

const isNumeral = (t: Term): t is Term & { op: 'value' } => t.op === 'value' && t.kind === 'number' && Math.abs(Number(t.text)) < 1e9;
const mirrored = { '=': '=', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' } as const;

/**
 * What a set of closed or equally instantiated formulas says when only its
 * connectives and its counts are read. Whatever else a formula consists of
 * holds or does not, independently of everything that is not the same
 * formula. An exclusion found here therefore holds of every state, and one
 * that rests on more than this is not found.
 */
export class Propositions {
    private readonly numbers = new Map<string, number>();
    private readonly limits = new Map<string, Map<number, number>>();
    private readonly clauses: Clause[] = [];
    /** The clauses that each literal is in. */
    private readonly occurrences = new Map<Literal, Clause[]>();
    private readonly stated: Statement[] = [];
    private size = 0;
    private readonly truth = this.fresh();

    constructor() {
        this.add([this.truth]);
    }

    /** The number under which an answer refers to this statement. */
    state(f: Statement): number {
        const statement = this.stated.length;
        if ('exclusive' in f) {
            // A prefix says that an earlier member holds. This needs linear
            // space, while stating every pair needs a quadratic number of clauses.
            const literals = f.exclusive.map(g => this.literal(g, statement));
            let previous = literals[0];
            for (let i = 1; i < literals.length; i++) {
                const current = literals[i];
                this.add([-previous, -current], statement);
                if (i + 1 === literals.length) break;
                const prefix = this.fresh();
                this.add([-previous, prefix], statement);
                this.add([-current, prefix], statement);
                previous = prefix;
            }
        } else this.require(f, statement);
        return this.stated.push(f) - 1;
    }

    private fresh(): number {
        return ++this.size;
    }

    private add(literals: readonly Literal[], statement?: number): void {
        const clause = { literals: [...new Set(literals)], statements: statement === undefined ? [] : [statement] };
        this.clauses.push(clause);
        for (const l of clause.literals) {
            const others = this.occurrences.get(l);
            if (others) others.push(clause);
            else this.occurrences.set(l, [clause]);
        }
    }

    private require(f: Formula, statement: number): void {
        if (f.op === 'and') for (const g of f.args) this.require(g, statement);
        else if (f.op === 'not' && f.arg.op === 'or') for (const g of f.arg.args) this.require(not(g), statement);
        else if (f.op === 'iff') for (const [a, b] of [f.args, [f.args[1], f.args[0]]]) this.add([-this.literal(a, statement), this.literal(b, statement)], statement);
        else this.add(this.disjuncts(f).map(g => this.literal(g, statement)), statement);
    }

    private disjuncts(f: Formula): Formula[] {
        if (f.op === 'or') return f.args.flatMap(g => this.disjuncts(g));
        if (f.op === 'implies') return [not(f.args[0]), f.args[1]].flatMap(g => this.disjuncts(g));
        return f.op === 'not' && f.arg.op === 'and' ? f.arg.args.flatMap(g => this.disjuncts(not(g))) : [f];
    }

    private atom(f: Formula): Literal {
        const key = keyOf(f);
        if (!this.numbers.has(key)) this.numbers.set(key, this.fresh());
        return this.numbers.get(key)!;
    }

    /** That a number of things is below another. Of any two such limits, the lower implies the higher. */
    private below(count: Term, limit: number): Literal {
        if (limit <= 0) return -this.truth;
        const key = keyOf(count), known = this.limits.get(key) ?? new Map<number, number>();
        this.limits.set(key, known);
        if (!known.has(limit)) {
            const own = this.fresh();
            for (const [other, literal] of known) this.add(other < limit ? [-literal, own] : [-own, literal]);
            known.set(limit, own);
        }
        return known.get(limit)!;
    }

    private comparison(f: Formula & { op: 'compare' }, statement?: number): Literal {
        const [count, operator, other] = f.left.op === 'count' ? [f.left, f.operator, f.right] : [f.right, mirrored[f.operator], f.left];
        if (count.op !== 'count' || !isNumeral(other)) return f.operator === '!=' && [f.left, f.right].every(t => ['variable', 'entity', 'value'].includes(t.op)) ? -this.atom({ ...f, operator: '=' }) : this.atom(f);
        const n = Number(other.text), under = this.below(count, Math.ceil(n)), upTo = this.below(count, Math.floor(n) + 1);
        if (operator === '<') return under;
        if (operator === '<=') return upTo;
        if (operator === '>=') return -under;
        if (operator === '>') return -upTo;
        const equal = this.together([-under, upTo], statement);
        return operator === '=' ? equal : -equal;
    }

    /** A proposition that holds if and only if all of these do. */
    private together(literals: readonly Literal[], statement?: number): Literal {
        const own = this.fresh();
        for (const l of literals) this.add([-own, l], statement);
        this.add([own, ...literals.map(l => -l)], statement);
        return own;
    }

    private literal(f: Formula, statement?: number): Literal {
        switch (f.op) {
            case 'and': return f.args.length ? this.together(f.args.map(g => this.literal(g, statement)), statement) : this.truth;
            case 'or': return f.args.length ? -this.together(f.args.map(g => -this.literal(g, statement)), statement) : -this.truth;
            case 'not': return -this.literal(f.arg, statement);
            case 'implies': return this.literal(or(not(f.args[0]), f.args[1]), statement);
            case 'iff': {
                const [a, b] = f.args.map(g => this.literal(g, statement));
                return -this.together([-this.together([a, b], statement), -this.together([-a, -b], statement)], statement);
            }
            // There is a value if and only if their number is not below one.
            case 'some': return -this.below({ op: 'count', variable: f.variable, body: f.body }, 1);
            case 'all': return -this.literal(some(f.variable, and(f.args[0], not(f.args[1]))), statement);
            case 'compare': return this.comparison(f, statement);
            default: return this.atom(f);
        }
    }

    /**
     * Whether an elementary formula can hold. The search assumes of everything
     * else that it does not hold as long as nothing requires it. No answer
     * means that the search took too long.
     */
    ask(f: Formula): Answer | undefined {
        const asked = this.numbers.get(keyOf(f));
        // Nothing says anything of it.
        return asked === undefined ? { holds: g => keyOf(g) === keyOf(f) } : this.search(asked);
    }

    /** The statements from which a formula follows, if it does and that was found in time. Some of them can be left out of account. */
    follows(f: Formula, without = none): ReadonlySet<number> | undefined {
        const answer = this.search(-this.literal(f), without);
        return answer && 'because' in answer ? answer.because : undefined;
    }

    private search(asked: Literal, without = none): Answer | undefined {
        const isOut = without.size ? (clause: Clause) => clause.statements.some(s => without.has(s)) : () => false;
        const values = new Int8Array(this.size + 1), trail: Literal[] = [], choices: { at: number; literal: Literal }[] = [];
        /** What requires the value of each proposition. A choice and what is asked have nothing that does. */
        const reasons: (Clause | undefined)[] = [];
        const valueOf = (l: Literal) => l > 0 ? values[l] : -values[-l];
        const set = (l: Literal, reason?: Clause) => { values[Math.abs(l)] = Math.sign(l); reasons[Math.abs(l)] = reason; trail.push(l); };
        const holds = (g: Formula) => valueOf(this.numbers.get(keyOf(g)) ?? -this.truth) > 0;
        /** What a clause without a literal that could still hold comes from: some statements, and some of the choices. */
        const analyzed = (failed: Clause): Clause => {
            const statements = new Set<number>(), chosen = new Set<Literal>(), seen = new Set<number>(), open = [failed];
            for (let clause = open.pop(); clause; clause = open.pop()) {
                for (const s of clause.statements) statements.add(s);
                for (const l of clause.literals) {
                    const own = Math.abs(l);
                    if (seen.has(own)) continue;
                    seen.add(own);
                    const reason = reasons[own];
                    if (reason) open.push(reason);
                    else if (own !== Math.abs(asked)) chosen.add(-Math.sign(values[own]) * own);
                }
            }
            return { literals: [...chosen], statements: [...statements] };
        };
        let done = 0, next = 1;
        const failing = (): Clause | undefined => {
            while (done < trail.length) for (const clause of this.occurrences.get(-trail[done++]) ?? []) {
                let open = 0, isMet = false;
                for (const l of clause.literals) {
                    const value = valueOf(l);
                    if (value > 0) { isMet = true; break; }
                    if (!value) open = open ? Infinity : l;
                }
                if (isMet || open === Infinity || isOut(clause)) continue;
                if (!open) return clause;
                set(open, clause);
            }
            return undefined;
        };
        set(asked);
        for (const clause of this.clauses) if (clause.literals.length < 2 && !isOut(clause)) {
            const [l] = clause.literals, value = l === undefined ? -1 : valueOf(l);
            if (value < 0) return { because: new Set(analyzed(clause).statements) };
            if (!value) set(l, clause);
        }
        for (let steps = 0; steps < patience;) {
            const clause = failing();
            if (clause) {
                const { literals, statements } = analyzed(clause);
                if (!literals.length) return { because: new Set(statements) };
                // The last of the choices to blame was wrong, given the others. Those made since have no part in it.
                let last = choices.pop()!;
                while (!literals.includes(-last.literal)) last = choices.pop()!;
                for (const l of trail.splice(last.at)) values[Math.abs(l)] = 0;
                done = trail.length;
                next = 1;
                steps++;
                set(-last.literal, { literals, statements });
                continue;
            }
            while (next <= this.size && values[next]) next++;
            if (next > this.size) return { holds };
            choices.push({ at: trail.length, literal: -next });
            set(-next);
        }
        return undefined;
    }

    /** As few of some statements as exclude a formula. Those named first are given up first. */
    least(f: Formula, statements: readonly number[]): number[] {
        return this.fewest(statements, others => {
            const answer = others.ask(f);
            return answer && 'because' in answer ? answer.because : undefined;
        });
    }

    /** The same for those from which it follows. */
    leastFor(f: Formula, statements: readonly number[]): number[] {
        return this.fewest(statements, others => others.follows(f));
    }

    private fewest(statements: readonly number[], because: (others: Propositions) => ReadonlySet<number> | undefined): number[] {
        let needed = [...statements];
        for (const s of statements) if (needed.includes(s)) {
            const others = needed.filter(n => n !== s), fewer = new Propositions();
            for (const n of others) fewer.state(this.stated[n]);
            const enough = because(fewer);
            if (enough) needed = others.filter((_, i) => enough.has(i));
        }
        return needed;
    }
}
