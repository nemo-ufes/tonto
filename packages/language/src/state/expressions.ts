import { fail, type Expression, type Location } from './syntax.js';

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
            'Test it with "some … and" or "no … or", or give a default with "(… else …)".');
    }
}

/** What a formula guarantees about presence when it is true and when it is false. */
export interface Guarantees { whenTrue: Set<string>; whenFalse: Set<string> }

const either = (a: string, b: string) => [a, b].sort().join(' | ');
const union = (a: Set<string>, b: Set<string>) => new Set([...a, ...b]);

// One of two formulas holds. What both guarantee is certain, and a pair of
// separate guarantees leaves at least one of the two values present.
function alternatives(a: Set<string>, b: Set<string>): Set<string> {
    const result = new Set([...a].filter(x => b.has(x)));
    for (const x of a) for (const y of b) if (x !== y && !x.includes('|') && !y.includes('|')) result.add(either(x, y));
    return result;
}

export interface Names {
    /** The path that a name stands for, such as `self.loans` for `loans`. */
    path(name: string): string;
    /** The paths from `self` that every instance of a type has. */
    implied(type: string): Iterable<string>;
}

/** Read paths from `self` as paths from another entity. */
export function rebase(paths: Iterable<string>, entity: string): string[] {
    return [...paths].map(p => p.split(' | ').map(x => entity + x.slice('self'.length)).sort().join(' | '));
}

function pathOf(expr: Expression, names: Names): string | undefined {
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
    // `C(x)` and `x in C.instances`. Neither shows that `x` itself is present.
    const type = op === 'predicate' && args.length === 1 ? expr.name
        : op === 'in' && args[1].op === '.' && args[1].name === 'instances' && !args[1].closure ? args[1].args[0].name : undefined;
    if (type) {
        const entity = pathOf(args[0], names);
        return { whenTrue: new Set(entity ? rebase(names.implied(type), entity) : []), whenFalse: new Set() };
    }
    if (op === 'some' || op === 'no') {
        const present = new Set<string>();
        const path = pathOf(args[0], names);
        for (let p = path ?? ''; p; p = p.slice(0, Math.max(0, p.lastIndexOf('.')))) present.add(p);
        return op === 'some' ? { whenTrue: present, whenFalse: new Set() } : { whenTrue: new Set(), whenFalse: present };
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
    return { whenTrue: new Set(), whenFalse: new Set() };
}

export interface Scope extends Names {
    report: Report;
    atom(at: Location, name: string): Values;
    navigate(at: Location, subject: Values, name: string, closure?: '+' | '*'): Values;
    predicate(at: Location, name: string, args: Values[]): boolean;
}

/** `present` holds the paths that the enclosing formula or type guarantees. */
export function evaluate(expr: Expression, scope: Scope, present: ReadonlySet<string> = new Set()): Result {
    const { at, op, name } = expr;
    const { report } = scope;
    const known = (value: Values): Values => value.path && present.has(value.path) ? { ...value, lack: undefined } : value;
    if (op === 'and' || op === 'or') {
        // Each operand matters only where the other leaves the result open.
        const [left, right] = expr.args.map(arg => guarantees(arg, scope)[op === 'and' ? 'whenTrue' : 'whenFalse']);
        const a = formula(at, evaluate(expr.args[0], scope, new Set([...present, ...right])), report);
        const b = formula(at, evaluate(expr.args[1], scope, new Set([...present, ...left])), report);
        return op === 'and' ? a && b : a || b;
    }
    const args = expr.args.map(arg => evaluate(arg, scope, present));
    if (op === 'atom') return known(scope.atom(at, name!));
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
