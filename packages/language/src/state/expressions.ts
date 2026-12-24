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

export interface Values {
    kind: Kind;
    items: Set<string>;
    alternatives: Receiver[];
    single: boolean;
}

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

export function formula(at: Location, result: Result): boolean {
    if (typeof result === 'boolean') return result;
    if (result.kind === 'boolean' && result.single) return result.items.has('true');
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

export interface Scope {
    atom(at: Location, name: string): Values;
    navigate(at: Location, subject: Values, name: string, closure?: '+' | '*'): Values;
    predicate(at: Location, name: string, args: Values[]): boolean;
}

export function evaluate(expr: Expression, scope: Scope): Result {
    const { at, op, name } = expr;
    const args = expr.args.map(arg => evaluate(arg, scope));
    if (op === 'atom') return scope.atom(at, name!);
    if (op === 'not') return !formula(at, args[0]);
    if (op === 'and' || op === 'or') {
        const [a, b] = args.map(arg => formula(at, arg));
        return op === 'and' ? a && b : a || b;
    }
    const sets = args.map(arg => collection(at, arg));
    const [left, right] = sets;
    if (op === '.') return scope.navigate(at, left, name!, expr.closure);
    if (op === 'predicate') return scope.predicate(at, name!, sets);
    if (op === 'set') {
        const result = values('empty', [], [], sets.length <= 1);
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
    const a = [...left.items], b = [...right.items];
    if (op === 'in') {
        // Membership concerns one element. Taking the empty set for one would
        // make `Ana.pet in Dog.instances` hold when she has no pet.
        if (expr.args[0].op === 'set') mismatch(at, 'Expected a single value before "in". Compare two sets with "subsets".');
        if (!left.single) {
            fail(at, 'operand-may-be-multivalued',
                'Expected a single value before "in". Use "subsets" for all of them, or "some (… & …)" for at least one.');
        }
        return a.length === 1 && right.items.has(a[0]);
    }
    if (['=', '!=', 'subsets'].includes(op)) {
        const included = a.every(value => right.items.has(value));
        const equal = included && a.length === b.length;
        return op === 'subsets' ? included : op === '=' ? equal : !equal;
    }
    if (['>', '<', '>=', '<='].includes(op)) {
        if (kind !== 'number') mismatch(at, 'Ordering requires numbers.');
        if (!left.single || !right.single) fail(at, 'operand-may-be-multivalued', 'Expected single numbers.');
        if (!a.length || !b.length) return false;
        const order = compareNumbers(a[0], b[0]);
        return op === '>' ? order > 0 : op === '<' ? order < 0 : op === '>=' ? order >= 0 : order <= 0;
    }
    if (op === '&') return values(kind, a.filter(x => right.items.has(x)), intersection(left.alternatives, right.alternatives), left.single || right.single);
    if (kind === 'number') fail(at, 'unsupported-expression', 'Numeric arithmetic is outside the state preview.');
    if (op === '-') return values(kind, a.filter(x => !right.items.has(x)), left.alternatives, left.single);
    return values(kind, [...a, ...b], [...left.alternatives, ...right.alternatives]);
}
