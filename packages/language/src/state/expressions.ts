import { fail, type Domain, type Expression, type Location } from './syntax.js';

export type Kind = 'entity' | 'string' | 'number' | 'empty' | 'boolean';
// A union preserves alternatives. An intersection combines the guarantees
// on each alternative. Neither depends on which receivers happen to exist.
export interface Receiver {
    types: Set<string>;
    // A named entity may still be queried through an end of a role
    // it previously held. Prefer a declaration on its current types.
    former?: Set<string>;
    // An empty set establishes classifierhood without a known base.
    bases?: Set<string>;
}

/** Why an expression may have no value, whatever the state at hand contains. */
export interface Lack {
    reason: string;
    // A selection may leave nothing, but only the population can tell. That is
    // weaker than a step whose multiplicity says it can have no value.
    selection?: boolean;
}

export interface Values {
    kind: Kind;
    items: Set<string>;
    alternatives: Receiver[];
    single: boolean;
    lack?: Lack;
    // The steps from a variable or a name, for matching a test to a read.
    path?: string;
    // The type whose definition is being checked against this entity. Its own
    // minimums hold only once the entity is known to be an instance.
    candidate?: string;
}

export type Report = (at: Location, code: string, message: string) => void;

export type Result = Values | boolean;

export function values(kind: Kind, items: Iterable<string>, alternatives: Receiver[] = [], single = false): Values {
    return { kind, items: new Set(items), alternatives, single };
}

function intersection(left: Receiver[], right: Receiver[]): Receiver[] {
    return left.flatMap(a => right.map(b => ({
        ...a,
        types: new Set([...a.types, ...b.types]),
        bases: a.bases || b.bases ? new Set([...a.bases ?? [], ...b.bases ?? []]) : undefined
    })));
}

export function kindOf(value: string): Kind {
    if (value.startsWith('"')) return 'string';
    if (/^[-\d]/.test(value)) return 'number';
    if (value === 'true' || value === 'false') return 'boolean';
    return 'entity';
}

export function render(result: Result): string {
    if (typeof result === 'boolean') return String(result);
    const items = [...result.items];
    return result.kind !== 'entity' && result.single && items.length === 1
        ? items[0] : `{${items.join(', ')}}`;
}

export function mismatch(at: Location, message: string): never {
    fail(at, 'expression-type-mismatch', message);
}

export function formula(at: Location, result: Result, report: Report = fail): boolean {
    if (typeof result === 'boolean') return result;
    if (result.kind === 'boolean' && result.single) {
        requirePresent(at, 'This Boolean value', result, report);
        return result.items.has('true');
    }
    return mismatch(at, 'Expected a formula.');
}

export function collection(at: Location, result: Result): Values {
    return typeof result !== 'boolean' ? result : mismatch(at, 'Expected a set of values.');
}

function combine(at: Location, left: Values, right: Values): Kind {
    if (left.kind === 'empty') return right.kind;
    if (right.kind !== 'empty' && right.kind !== left.kind) {
        mismatch(at, `Cannot combine ${left.kind} and ${right.kind}.`);
    }
    return left.kind;
}

function compareNumbers(a: string, b: string): number {
    const [x, f = ''] = a.split('.'), [y, g = ''] = b.split('.');
    const width = Math.max(f.length, g.length);
    const diff = BigInt(x + f.padEnd(width, '0')) - BigInt(y + g.padEnd(width, '0'));
    return Math.sign(Number(diff));
}

function requirePresent(at: Location, operand: string, value: Values, report: Report): void {
    if (value.lack) {
        report(at, 'operand-may-be-absent', `${operand} may be absent, because ${value.lack.reason}. ` +
            'Test it with "some … and" or "some … implies", or give a default with "(… else …)".');
    }
}

/** What a formula guarantees about presence when it is true and when it is false. */
export interface Guarantees { whenTrue: Set<string>; whenFalse: Set<string> }

/** A classification of a variable is kept beside the paths, as `?v: Truck`. */
const classified = (path: string, type: string) => `${path}: ${type}`;
const isVariable = (path: string) => !path.includes('.') && (path === 'self' || path.startsWith('?'));

const either = (a: string, b: string) => [a, b].sort().join(' | ');
const union = (a: Set<string>, b: Set<string>) => new Set([...a, ...b]);

// One of two formulas holds. What both guarantee is certain, and a pair of
// separate guarantees leaves at least one of the two values present.
function alternatives(a: Set<string>, b: Set<string>): Set<string> {
    const result = new Set([...a].filter(x => b.has(x)));
    const one = (x: string) => !/[|:]/.test(x);
    for (const x of a) for (const y of b) if (x !== y && one(x) && one(y)) result.add(either(x, y));
    return result;
}

export interface Names {
    /** The path that a name stands for, such as `self.loans` for `loans`. */
    path(name: string): string;
    /** The paths from `self` that every instance of a type has. */
    implied(type: string): Iterable<string>;
    /** A type and its supertypes. */
    lineage(type: string): Iterable<string>;
    /** What a `let` in scope abbreviates, to be read where it was written. */
    local(name: string): { body: Expression; scope: Names } | undefined;
}

/** Read paths from `self` as paths from another entity. */
export function rebase(paths: Iterable<string>, entity: string): string[] {
    return [...paths].map(p => p.split(' | ').map(x => entity + x.slice('self'.length)).sort().join(' | '));
}

function prefixes(path = ''): string[] {
    const result: string[] = [];
    for (let p = path; p; p = p.slice(0, Math.max(0, p.lastIndexOf('.')))) result.push(p);
    return result;
}

function pathOf(expr: Expression, names: Names): string | undefined {
    const local = expr.op === 'atom' && names.local(expr.name!);
    if (local) return pathOf(local.body, local.scope);
    if (expr.op === 'atom') return kindOf(expr.name!) === 'entity' ? names.path(expr.name!) : undefined;
    if (expr.op !== '.') return undefined;
    const receiver = pathOf(expr.args[0], names);
    return receiver && `${receiver}.${expr.name}${expr.closure ?? ''}`;
}

/**
 * Only an explicit test counts (relational-extension.md, 8.4.3). A comparison
 * that holds does have two values, but `a < 5 and a > 3` would then let each
 * side vouch for the other, since conjuncts are read in either order.
 */
export function guarantees(expr: Expression, names: Names): Guarantees {
    const { op, args } = expr;
    const local = op === 'atom' && names.local(expr.name!);
    if (local) return guarantees(local.body, local.scope);
    // `C(x)`, `x in C.instances` and `C in x.types`. None shows that `x`
    // itself is present.
    const step = op === 'in' && args[1].op === '.' && !args[1].closure ? args[1] : undefined;
    const [subject, type] = op === 'predicate' && args.length === 1 ? [args[0], expr.name]
        : step?.name === 'instances' ? [args[0], step.args[0].name]
            : step?.name === 'types' && args[0].op === 'atom' ? [step.args[0], args[0].name] : [];
    if (subject && type) {
        const entity = pathOf(subject, names);
        const types = entity && isVariable(entity) ? [...names.lineage(type)].map(t => classified(entity, t)) : [];
        return { whenTrue: new Set(entity ? [...rebase(names.implied(type), entity), ...types] : []), whenFalse: new Set() };
    }
    if (op === 'some' || op === 'one' || op === 'no') {
        const present = new Set(prefixes(pathOf(args[0], names)));
        return op !== 'no' ? { whenTrue: present, whenFalse: new Set() } : { whenTrue: new Set(), whenFalse: present };
    }
    if (op === 'not') {
        const { whenTrue, whenFalse } = guarantees(args[0], names);
        return { whenTrue: whenFalse, whenFalse: whenTrue };
    }
    if (op === 'and' || op === 'or') {
        const [a, b] = args.map(arg => guarantees(arg, names));
        return op === 'and'
            ? { whenTrue: union(a.whenTrue, b.whenTrue), whenFalse: alternatives(a.whenFalse, b.whenFalse) }
            : { whenTrue: alternatives(a.whenTrue, b.whenTrue), whenFalse: union(a.whenFalse, b.whenFalse) };
    }
    if (op === 'implies' || op === 'iff') {
        const [a, b] = args.map(arg => guarantees(arg, names));
        return op === 'implies'
            ? { whenTrue: alternatives(a.whenFalse, b.whenTrue), whenFalse: union(a.whenTrue, b.whenFalse) }
            : { whenTrue: alternatives(union(a.whenTrue, b.whenTrue), union(a.whenFalse, b.whenFalse)),
                whenFalse: alternatives(union(a.whenTrue, b.whenFalse), union(a.whenFalse, b.whenTrue)) };
    }
    return { whenTrue: new Set(), whenFalse: new Set() };
}

export interface Scope extends Names {
    atom(at: Location, name: string): Values;
    navigate(at: Location, subject: Values, name: string, closure?: '+' | '*'): Values;
    predicate(at: Location, name: string, args: Values[]): boolean;
    receiver(type: string): Receiver;
    /** The instances of a type that a variable ranges over. */
    extension(at: Location, type: string): Values;
    /** What the types of a variable guarantee about paths from it. */
    guaranteed(value: Values): string[];
    bind(at: Location, name: string, value: Values): Scope;
    define(at: Location, name: string, body: Expression): Scope;
    local(name: string): { body: Expression; scope: Scope } | undefined;
}

type Facts = ReadonlySet<string>;

function classify(value: Values, facts: Facts, scope: Scope): Values {
    if (!value.path || !isVariable(value.path)) return value;
    const start = classified(value.path, '');
    const types = [...facts].filter(f => f.startsWith(start)).map(f => f.slice(start.length));
    return types.reduce((v, type) => ({ ...v, alternatives: intersection(v.alternatives, [scope.receiver(type)]) }), value);
}

interface Assignment { scope: Scope; facts: Facts; element: Values; exists: boolean }

/**
 * Every combination of values for the variables. An empty domain still gives
 * one with `exists` false, since names and types must be checked there too.
 */
function* assignments(domains: Domain[], scope: Scope, facts: Facts, report: Report, exists = true, element = values('empty', [])): Generator<Assignment> {
    const [domain, ...rest] = domains;
    if (!domain) return yield { scope, facts, element, exists };
    const { at, names, type } = domain;
    // The variables of a domain are not visible in it, so read it once.
    const range = type ? scope.extension(at, type) : collection(at, evaluate(domain.values!, scope, facts, report));
    const within = new Set([...facts, ...prefixes(range.path)]);
    const items = [...range.items];
    const bind = function* (index: number, scope: Scope, facts: Facts, exists: boolean, element: Values): Generator<Assignment> {
        const name = names[index];
        if (!name) return yield* assignments(rest, scope, facts, report, exists, element);
        for (const item of items.length ? items : [undefined]) {
            // Two variables of one name never share a fact, not even where a
            // `let` that binds one is used in the scope of the other.
            const path = `?${name.text}@${name.line}-${name.column}`;
            const value = { ...values(range.kind, item === undefined ? [] : [item], range.alternatives, true), path };
            const known = new Set([...facts, ...value.kind === 'entity' ? scope.guaranteed(value) : []]);
            yield* bind(index + 1, scope.bind(name, name.text, value), known, exists && item !== undefined, value);
        }
    };
    yield* bind(0, scope, within, exists, element);
}

function quantify({ at, name, domains, args: [body] }: Expression, scope: Scope, facts: Facts, report: Report): boolean {
    let met = 0, failed = 0;
    for (const { exists, ...context } of assignments(domains!, scope, facts, report)) {
        const holds = formula(body.at, evaluate(body, context.scope, context.facts, report), report);
        if (exists && holds) met++;
        else if (exists) failed++;
    }
    switch (name) {
        case 'all': return !failed;
        case 'some': return met > 0;
        case 'no': return !met;
        case 'one': return met === 1;
        default: return mismatch(at, `Unknown quantifier ${name}.`);
    }
}

function comprehend({ at, domains, args: [body] }: Expression, scope: Scope, facts: Facts, report: Report): Values {
    const [{ type, values: range }] = domains!;
    const source = type ? undefined : collection(at, evaluate(range!, scope, facts, report));
    let result: Values | undefined;
    for (const { exists, element, ...context } of assignments(domains!, scope, facts, report)) {
        const holds = formula(body.at, evaluate(body, context.scope, context.facts, report), report);
        // The filter holds for every value that remains, and so do its guarantees.
        const { alternatives } = classify(element, guarantees(body, context.scope).whenTrue, scope);
        result ??= { ...values(element.kind, [], alternatives, source?.single), lack: { reason: 'the selection may be empty', selection: true } };
        if (exists && holds) for (const item of element.items) result.items.add(item);
    }
    return result!;
}

/** `present` holds the paths that the enclosing formula or type guarantees. */
export function evaluate(expr: Expression, scope: Scope, present: Facts, report: Report): Result {
    const { at, op, name } = expr;
    const known = (value: Values): Values => value.path && present.has(value.path) ? { ...value, lack: undefined } : value;
    if (op === 'and' || op === 'or' || op === 'implies' || op === 'iff') {
        // Each operand matters only where the other leaves the result open.
        // Both sides of `iff` matter whatever the other one is.
        const [p, q] = expr.args.map(arg => guarantees(arg, scope));
        const left = op === 'iff' ? [] : op === 'or' ? p.whenFalse : p.whenTrue;
        const right = op === 'iff' ? [] : op === 'and' ? q.whenTrue : q.whenFalse;
        const a = formula(at, evaluate(expr.args[0], scope, new Set([...present, ...right]), report), report);
        const b = formula(at, evaluate(expr.args[1], scope, new Set([...present, ...left]), report), report);
        return op === 'and' ? a && b : op === 'or' ? a || b : op === 'implies' ? !a || b : a === b;
    }
    if (op === 'quantifier') return quantify(expr, scope, present, report);
    if (op === 'comprehension') return comprehend(expr, scope, present, report);
    if (op === 'let' || op === 'let iff') {
        const [body, use] = expr.args;
        // An unused `let` is still checked for names and types. Absent operands
        // are reported where it is used, since a test there may exclude them.
        const value = evaluate(body, scope, present, () => {});
        if (op === 'let') collection(body.at, value);
        else formula(body.at, value, () => {});
        return evaluate(use, scope.define(at, name!, body), present, report);
    }
    const local = op === 'atom' && scope.local(name!);
    if (local) return evaluate(local.body, local.scope, present, report);
    const args = expr.args.map(arg => evaluate(arg, scope, present, report));
    if (op === 'atom') return known(classify(scope.atom(at, name!), present, scope));
    if (op === 'not') return !formula(at, args[0], report);
    const sets = args.map(arg => collection(at, arg));
    const [left, right] = sets;
    if (op === '.') {
        const result = scope.navigate(at, left, name!, expr.closure);
        return known({ ...result, path: left.path && `${left.path}.${name}${expr.closure ?? ''}` });
    }
    if (op === 'predicate') {
        const holds = scope.predicate(at, name!, sets);
        for (const arg of sets) requirePresent(at, `An argument of ${name}`, arg, report);
        return holds;
    }
    if (op === 'set') {
        const result = values('empty', [], [], sets.length <= 1);
        if (sets.every(part => part.lack)) result.lack = sets[0]?.lack ?? { reason: 'the set is empty' };
        for (const part of sets) {
            if (!part.single) fail(at, 'operand-may-be-multivalued', 'Expected a single set entry.');
            result.kind = combine(at, result, part);
            for (const item of part.items) result.items.add(item);
            result.alternatives.push(...part.alternatives);
        }
        return result;
    }
    if (op === '#') return values('number', [String(left.items.size)], [], true);
    if (op === 'some') return left.items.size > 0;
    if (op === 'no') return left.items.size === 0;
    if (op === 'one') return left.items.size === 1;
    const kind = combine(at, left, right);
    if (op === 'else') {
        const result = left.items.size ? left : right;
        return { ...values(kind, result.items, [...left.alternatives, ...right.alternatives], left.single && right.single),
            lack: left.lack && right.lack };
    }
    const a = [...left.items], b = [...right.items];
    if (op === 'in') {
        // Membership concerns one element. Taking the empty set for one would
        // make `Ana.pet in Dog.instances` hold when she has no pet.
        if (expr.args[0].op === 'set') mismatch(at, 'Expected a single value before "in". Compare two sets with "subsets".');
        if (!left.single) {
            fail(at, 'operand-may-be-multivalued',
                'Expected a single value before "in". Use "subsets" for all of them, or "some (… & …)" for at least one.');
        }
        requirePresent(at, 'The value before "in"', left, report);
        return a.length === 1 && right.items.has(a[0]);
    }
    if (['=', '!=', 'subsets'].includes(op)) {
        const included = a.every(value => right.items.has(value));
        const equal = included && a.length === b.length;
        // `{}` is written to say that there is no value.
        const compared = op !== 'subsets' && left.kind !== 'empty' && right.kind !== 'empty' && left.single && right.single;
        if (compared && left.lack && right.lack && !(left.path && right.path && present.has(either(left.path, right.path)))) {
            report(at, 'operand-may-be-absent', `Both sides of "${op}" may be absent, because ${left.lack.reason}` +
                `${left.lack.reason === right.lack.reason ? '' : ` and ${right.lack.reason}`}. ` +
                'Two absent values are equal. Add "some … and" to exclude that, or "(no … and no …) or" to include it.');
        }
        return op === 'subsets' ? included : op === '=' ? equal : !equal;
    }
    if (['>', '<', '>=', '<='].includes(op)) {
        if (kind !== 'number') mismatch(at, 'Ordering requires numbers.');
        if (!left.single || !right.single) fail(at, 'operand-may-be-multivalued', 'Expected single numbers.');
        requirePresent(at, `The left side of "${op}"`, left, report);
        requirePresent(at, `The right side of "${op}"`, right, report);
        if (!a.length || !b.length) return false;
        const order = compareNumbers(a[0], b[0]);
        return op === '>' ? order > 0 : op === '<' ? order < 0 : op === '>=' ? order >= 0 : order <= 0;
    }
    const selection = { reason: left.lack?.reason ?? 'the selection may be empty', selection: true };
    if (op === '&') {
        return { ...values(kind, a.filter(x => right.items.has(x)), intersection(left.alternatives, right.alternatives), left.single || right.single),
            lack: selection };
    }
    if (kind === 'number') fail(at, 'unsupported-expression', 'Numeric arithmetic is outside the state preview.');
    if (op === '-') return { ...values(kind, a.filter(x => !right.items.has(x)), left.alternatives, left.single), lack: selection };
    return { ...values(kind, [...a, ...b], [...left.alternatives, ...right.alternatives]), lack: left.lack && right.lack };
}
