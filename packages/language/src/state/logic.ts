import type { Kind } from './expressions.js';
import { compareNumbers } from './numbers.js';
import type { Slot } from './schema.js';

/**
 * First-order formulas over the declarations of an ontology, into which every
 * axiom is resolved before it is translated. No sets, auxiliaries or implicit
 * receivers are left: an expression that denotes a set has become the
 * condition for one value to be in it. Each translation then needs a reading
 * of these few forms, and never of the expression language again.
 */
export interface Variable { readonly id: number; readonly name: string; readonly kind: Kind }

export type Term =
    | { readonly op: 'variable'; readonly variable: Variable }
    /** An individual, or a type taken as an entity. */
    | { readonly op: 'entity'; readonly name: string }
    /** A value as a state writes it. */
    | { readonly op: 'value'; readonly kind: Kind; readonly text: string }
    | { readonly op: 'count'; readonly variable: Variable; readonly body: Formula }
    /** The sum of the amounts for which the body holds, one for each combination of values of the variables. */
    | { readonly op: 'sum'; readonly variables: readonly Variable[]; readonly amount: Variable; readonly body: Formula }
    | { readonly op: 'arithmetic'; readonly operator: string; readonly args: readonly [Term, Term] };

export type Comparison = '=' | '!=' | '<' | '<=' | '>' | '>=';

export type Formula =
    | { readonly op: 'and' | 'or'; readonly args: readonly Formula[] }
    | { readonly op: 'not'; readonly arg: Formula }
    | { readonly op: 'implies' | 'iff'; readonly args: readonly [Formula, Formula] }
    | { readonly op: 'some'; readonly variable: Variable; readonly body: Formula }
    /** Every value that satisfies the first formula satisfies the second. */
    | { readonly op: 'all'; readonly variable: Variable; readonly args: readonly [Formula, Formula] }
    /** Membership in a class, a datatype or an enumeration. With `composed`, of a value that an axiom puts together from its attributes. */
    | { readonly op: 'instance'; readonly of: Term; readonly type: string; readonly composed?: boolean }
    | { readonly op: 'nature'; readonly of: Term; readonly nature: string }
    /**
     * Membership in a type that a term stands for. The candidates are the
     * defined types that this could be, so that a definition depends on those
     * alone. With `repeated`, through one or more steps.
     */
    | { readonly op: 'classified'; readonly of: Term; readonly type: Term; readonly candidates: readonly string[]; readonly repeated?: boolean }
    | { readonly op: 'specializes'; readonly specific: Term; readonly general: Term }
    /** A link, read from the owner of the slot, or the value of an attribute. */
    | { readonly op: 'link'; readonly slot: Slot; readonly left: Term; readonly right: Term }
    /** One or more links, each through one of these slots. */
    | { readonly op: 'reach'; readonly slots: readonly Slot[]; readonly left: Term; readonly right: Term }
    | { readonly op: 'compare'; readonly operator: Comparison; readonly left: Term; readonly right: Term };

export const TRUE: Formula = { op: 'and', args: [] };
export const FALSE: Formula = { op: 'or', args: [] };
const isTrue = (f: Formula) => f.op === 'and' && !f.args.length;
const isFalse = (f: Formula) => f.op === 'or' && !f.args.length;

export const read = (variable: Variable): Term => ({ op: 'variable', variable });
export const entity = (name: string): Term => ({ op: 'entity', name });
export const number = (n: number): Term => ({ op: 'value', kind: 'number', text: String(n) });
export const truth = (value: boolean): Term => ({ op: 'value', kind: 'boolean', text: String(value) });

export function and(...args: Formula[]): Formula {
    const flat = args.flatMap(f => f.op === 'and' ? f.args : [f]);
    if (flat.some(isFalse)) return FALSE;
    return flat.length === 1 ? flat[0] : { op: 'and', args: flat };
}

export function or(...args: Formula[]): Formula {
    const flat = args.flatMap(f => f.op === 'or' ? f.args : [f]);
    if (flat.some(isTrue)) return TRUE;
    return flat.length === 1 ? flat[0] : { op: 'or', args: flat };
}

export function not(arg: Formula): Formula {
    if (isTrue(arg)) return FALSE;
    if (isFalse(arg)) return TRUE;
    return arg.op === 'not' ? arg.arg : { op: 'not', arg };
}

export const implies = (a: Formula, b: Formula): Formula => isTrue(a) ? b : isFalse(a) || isTrue(b) ? TRUE : { op: 'implies', args: [a, b] };
export const iff = (a: Formula, b: Formula): Formula => isTrue(a) ? b : isTrue(b) ? a : { op: 'iff', args: [a, b] };

export function sameTerm(a: Term, b: Term): boolean {
    if (a.op === 'variable') return b.op === 'variable' && a.variable === b.variable;
    if (a.op === 'entity') return b.op === 'entity' && a.name === b.name;
    return a.op === 'value' && b.op === 'value' && a.kind === b.kind && a.text === b.text;
}

export function compare(operator: Comparison, left: Term, right: Term): Formula {
    if (sameTerm(left, right)) return ['=', '<=', '>='].includes(operator) ? TRUE : FALSE;
    // Two names are two entities, and one spelling is one value of every kind that is not compared by its size.
    if ((operator === '=' || operator === '!=') && left.op === right.op && (left.op === 'entity' ||
        left.op === 'value' && (left.kind === 'boolean' || left.kind === 'string' || left.kind.startsWith('enum ')))) return operator === '=' ? FALSE : TRUE;
    if (left.op === 'value' && right.op === 'value' && left.kind === 'number') {
        const order = compareNumbers(left.text, right.text);
        return (operator === '=' ? order === 0 : operator === '!=' ? order !== 0 : order === 0 ? operator.endsWith('=') : operator.startsWith(order < 0 ? '<' : '>')) ? TRUE : FALSE;
    }
    return { op: 'compare', operator, left, right };
}

/** The parts of a formula, with a copy that has other parts in their place. */
function parts(f: Formula): { terms: readonly Term[]; formulas: readonly Formula[]; with(terms: Term[], formulas: Formula[]): Formula } {
    switch (f.op) {
        case 'and': return { terms: [], formulas: f.args, with: (_, args) => and(...args) };
        case 'or': return { terms: [], formulas: f.args, with: (_, args) => or(...args) };
        case 'not': return { terms: [], formulas: [f.arg], with: (_, [arg]) => not(arg) };
        case 'implies': return { terms: [], formulas: f.args, with: (_, [a, b]) => implies(a, b) };
        case 'iff': return { terms: [], formulas: f.args, with: (_, [a, b]) => iff(a, b) };
        case 'some': return { terms: [], formulas: [f.body], with: (_, [body]) => some(f.variable, body) };
        case 'all': return { terms: [], formulas: f.args, with: (_, [a, b]) => all(f.variable, a, b) };
        case 'instance': case 'nature': return { terms: [f.of], formulas: [], with: ([of]) => ({ ...f, of }) };
        case 'classified': return { terms: [f.of, f.type], formulas: [], with: ([of, type]) => ({ ...f, of, type }) };
        case 'specializes': return { terms: [f.specific, f.general], formulas: [], with: ([specific, general]) => ({ ...f, specific, general }) };
        case 'link': case 'reach': return { terms: [f.left, f.right], formulas: [], with: ([left, right]) => ({ ...f, left, right }) };
        case 'compare': return { terms: [f.left, f.right], formulas: [], with: ([left, right]) => compare(f.operator, left, right) };
    }
}

/** What a term with a body of its own binds there. */
export const boundBy = (term: Term): readonly Variable[] => term.op === 'count' ? [term.variable] : term.op === 'sum' ? [...term.variables, term.amount] : [];

/** Whether something has to be counted or added up, for which most engines have a form of their own. */
export const hasCount = (term: Term): boolean => term.op === 'count' || term.op === 'sum' || term.op === 'arithmetic' && term.args.some(hasCount);

/**
 * What an atom or its negation says, with a variable in the place of each
 * argument that an engine takes in an equation only.
 */
export function separated(f: Formula, isSeparate: (term: Term) => boolean, fresh: () => Variable): Formula {
    const atom = f.op === 'not' ? f.arg : f, { terms, formulas, with: rebuild } = parts(atom), equations: [Variable, Formula][] = [];
    if (!terms.some(isSeparate)) return f;
    const plain = rebuild(terms.map(term => {
        if (!isSeparate(term)) return term;
        const variable = fresh();
        equations.push([variable, compare('=', read(variable), term)]);
        return read(variable);
    }), [...formulas]);
    return equations.reduce((inner, [variable, equation]) => some(variable, and(equation, inner)), f.op === 'not' ? not(plain) : plain);
}

export function substitute(f: Formula, variable: Variable, by: Term): Formula {
    const { terms, formulas, with: rebuild } = parts(f);
    return rebuild(terms.map(t => replace(t, variable, by)), formulas.map(g => substitute(g, variable, by)));
}

function replace(term: Term, variable: Variable, by: Term): Term {
    if (term.op === 'variable') return term.variable === variable ? by : term;
    if (term.op === 'count' || term.op === 'sum') return { ...term, body: substitute(term.body, variable, by) };
    if (term.op === 'arithmetic') return { ...term, args: [replace(term.args[0], variable, by), replace(term.args[1], variable, by)] };
    return term;
}

/**
 * A copy in which the free variables stand for these terms, and in which each
 * quantifier has a variable of its own. A definition can then take the place
 * of what it defines any number of times.
 */
export function renewed(f: Formula, terms: ReadonlyMap<Variable, Term>, fresh: (like: Variable) => Variable): Formula {
    const term = (t: Term, by: ReadonlyMap<Variable, Term>): Term => {
        if (t.op === 'variable') return by.get(t.variable) ?? t;
        if (t.op === 'arithmetic') return { ...t, args: [term(t.args[0], by), term(t.args[1], by)] };
        if (t.op !== 'count' && t.op !== 'sum') return t;
        const own = new Map(boundBy(t).map(v => [v, fresh(v)])), body = copy(t.body, new Map([...by, ...[...own].map(([v, w]) => [v, read(w)] as const)]));
        return t.op === 'count' ? { ...t, variable: own.get(t.variable)!, body } : { ...t, variables: t.variables.map(v => own.get(v)!), amount: own.get(t.amount)!, body };
    };
    const copy = (g: Formula, by: ReadonlyMap<Variable, Term>): Formula => {
        if (g.op === 'some' || g.op === 'all') {
            const variable = fresh(g.variable), inner = new Map([...by, [g.variable, read(variable)]]);
            return g.op === 'some' ? some(variable, copy(g.body, inner)) : all(variable, copy(g.args[0], inner), copy(g.args[1], inner));
        }
        const { terms: own, formulas, with: rebuild } = parts(g);
        return rebuild(own.map(t => term(t, by)), formulas.map(h => copy(h, by)));
    };
    return copy(f, terms);
}

/** The variables that a formula or a term mentions and does not bind, in the order of their first mention. */
export function free(f: Formula): Set<Variable> {
    const { terms, formulas } = parts(f), found = new Set([...terms.flatMap(t => [...freeIn(t)]), ...formulas.flatMap(g => [...free(g)])]);
    if (f.op === 'some' || f.op === 'all') found.delete(f.variable);
    return found;
}

export function freeIn(term: Term): Set<Variable> {
    if (term.op === 'variable') return new Set([term.variable]);
    if (term.op === 'arithmetic') return new Set(term.args.flatMap(t => [...freeIn(t)]));
    const found = term.op === 'count' || term.op === 'sum' ? free(term.body) : new Set<Variable>();
    for (const v of boundBy(term)) found.delete(v);
    return found;
}

/** What a formula requires a variable to equal, if a conjunct says so. */
function determined(conjuncts: readonly Formula[], variable: Variable): { at: number; term: Term } | undefined {
    for (const [at, f] of conjuncts.entries()) {
        if (f.op !== 'compare' || f.operator !== '=') continue;
        const [own, other] = f.left.op === 'variable' && f.left.variable === variable ? [f.left, f.right] : [f.right, f.left];
        if (own.op === 'variable' && own.variable === variable && ['variable', 'entity', 'value'].includes(other.op) && !freeIn(other).has(variable)) return { at, term: other };
    }
    return undefined;
}

export function some(variable: Variable, body: Formula): Formula {
    if (isTrue(body) || isFalse(body)) return body;
    if (body.op === 'or') return or(...body.args.map(f => some(variable, f)));
    const conjuncts = body.op === 'and' ? body.args : [body];
    const value = determined(conjuncts, variable);
    if (value) return and(...conjuncts.filter((_, i) => i !== value.at).map(f => substitute(f, variable, value.term)));
    // What does not mention the variable is no concern of the quantifier.
    const [inner, outer] = [true, false].map(inside => conjuncts.filter(f => free(f).has(variable) === inside));
    const nested = inner.length ? { op: 'some' as const, variable, body: and(...inner) } : TRUE;
    return outer.length ? and(...outer, nested) : nested;
}

export function all(variable: Variable, domain: Formula, body: Formula): Formula {
    if (isTrue(body) || isFalse(domain)) return TRUE;
    if (domain.op === 'or') return and(...domain.args.map(f => all(variable, f, body)));
    const conjuncts = domain.op === 'and' ? domain.args : [domain];
    const value = determined(conjuncts, variable);
    if (value) return implies(and(...conjuncts.filter((_, i) => i !== value.at).map(f => substitute(f, variable, value.term))), substitute(body, variable, value.term));
    if (isFalse(body)) return not(some(variable, domain));
    return { op: 'all', variable, args: [domain, body] };
}

/** Every formula and term within a formula, itself first. */
export function* walk(f: Formula): Generator<Formula | Term> {
    yield f;
    const { terms, formulas } = parts(f);
    for (const t of terms) yield* walkTerm(t);
    for (const g of formulas) yield* walk(g);
}

function* walkTerm(term: Term): Generator<Formula | Term> {
    yield term;
    if (term.op === 'count' || term.op === 'sum') yield* walk(term.body);
    if (term.op === 'arithmetic') for (const t of term.args) yield* walkTerm(t);
}

export const conjuncts = (f: Formula): readonly Formula[] => f.op === 'and' ? f.args : [f];
/** The conjunctions of which one has to hold. */
export const alternatives = (f: Formula): (readonly Formula[])[] => f.op === 'or' ? f.args.flatMap(alternatives) : [conjuncts(f)];
export const isVariable = (t: Term, v: Variable): boolean => t.op === 'variable' && t.variable === v;
export const mentions = (f: Formula | Term, v: Variable): boolean => (isTerm(f) ? freeIn(f) : free(f)).has(v);
const isTerm = (part: Formula | Term): part is Term => ['variable', 'entity', 'value', 'count', 'sum', 'arithmetic'].includes(part.op);

/**
 * A sum over some variables. One that gets its only value from the others, as `d` in `i: items, d: i.discount`,
 * makes no further combination. It only leaves out what has none.
 */
export function sum(variables: readonly Variable[], amount: Variable, body: Formula): Term {
    const isGiven = (v: Variable) => v.kind !== 'entity' && conjuncts(body).some(f => f.op === 'link' && f.slot.bounds.upper === 1 && isVariable(f.right, v) && !freeIn(f.left).has(v)), given = variables.find(isGiven);
    if (given) return sum(variables.filter(v => v !== given), amount, some(given, body));
    return isFalse(body) ? number(0) : { op: 'sum', variables, amount, body };
}

/** What two formulas have in common if they differ only in the names of the variables that they bind. */
export function keyOf(part: object, bound: readonly Variable[] = []): string {
    const { op, variable } = part as { op?: string; variable?: Variable }, own = op === 'sum' ? boundBy(part as Term) : variable ? [variable] : [], inner = [...bound, ...own];
    if (op === 'variable') return bound.includes(variable!) ? `bound ${bound.lastIndexOf(variable!)}` : `free ${variable!.id}`;
    const written = (value: unknown): string => Array.isArray(value) ? `[${value.map(written).join()}]` : typeof value !== 'object' || !value ? JSON.stringify(value) : 'op' in value ? keyOf(value, inner)
        : `${(value as Slot).owner}.${(value as Slot).name ?? (value as Slot).relation?.name}.${(value as Slot).target}.${(value as Slot).inverse?.name}`;
    return `{${Object.entries(part).filter(([k]) => !['variable', 'variables', 'amount'].includes(k)).map(([k, value]) => `${k}:${written(value)}`).join()}}`;
}
