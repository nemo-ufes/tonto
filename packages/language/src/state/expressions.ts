import { checkCombinations } from './combinations.js';
import type { Notify, Severity } from './notices.js';
import { defaulted, united, type Bounds } from './intervals.js';
import { calculate, compareNumbers } from './numbers.js';
import { addedForEach, applied, askedFor, comparedByInstances, eachOf, eachOwner, inclusion, instancesCompared, instantiated, named, presence, setsCompared, together, typedDomain, unwrapped, withoutTest } from './repairs.js';
import { compareTemporal, incomparable, isTemporal, type Temporal } from './temporal.js';
import { aggregates, fail, type Auxiliary, type Domain, type Expression, type Location, type Name, type Parameter, type Remedy } from './syntax.js';
import type { Slot } from './schema.js';

/** The values of a datatype with attributes, or without a built-in datatype above it, are `data`. Their types say which one. */
export type Kind = 'entity' | 'string' | 'number' | 'empty' | 'boolean' | 'data' | Temporal | `enum ${string}`;

export const enumerationOf = (name: string): Kind => `enum ${name}`;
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
    // A selection may leave nothing and a divisor may be zero, but only the
    // population can tell. That is weaker than a step whose multiplicity says
    // it can have no value.
    contingent?: boolean;
    /** Gives the optional step a value in every state. */
    remedy?: Remedy;
    /** What to write instead, where a test with "some" would vouch for nothing. */
    advice?: string;
    /** The path to test instead, where the value is taken from what this leads to. */
    from?: string;
    /** What a test can guarantee instead of the value itself, as that a process is not complete. */
    unless?: readonly string[];
}

export interface Values {
    kind: Kind;
    items: Set<string>;
    alternatives: Receiver[];
    single: boolean;
    lack?: Lack;
    /** Why it has a value, where a multiplicity or a test ensures one. */
    given?: string;
    /** The entity is given by name, so its types are facts to ask about. No declaration guarantees them. */
    named?: boolean;
    /** The link to a past event that leads here, and stays when what it leads to ceases to exist. Without it, all of these exist. */
    outlived?: string;
    /** These are all instances of a type, so to be among them is to instantiate it. */
    extension?: boolean;
    /** What instantiates these types, where they are the types of something. */
    instances?: Receiver[];
    /** An argument that a body can count on, though a use of it need not supply one. */
    assumed?: boolean;
    // Value known independently of the population (for constant divisors).
    constant?: boolean;
    // A count of a path that is present, which can therefore be a divisor.
    nonzero?: boolean;
    // The steps from a variable or a name, for matching a test to a read.
    path?: string;
    // The type whose definition is being checked against this entity. Its own
    // minimums hold only once the entity is known to be an instance.
    candidate?: string;
    /** How many there can be, for a reader. The checks need only `single` and `lack`. */
    bounds?: Bounds;
    /** The attribute or the end whose values these are. */
    member?: Slot;
}

/** How many values there can be, whatever a state contains. */
export function boundsOf({ single: isSingle, lack, bounds }: Values): Bounds {
    const upper = isSingle ? 1 : bounds?.upper ?? Infinity;
    // A test can ensure a value that no multiplicity does.
    return { lower: lack ? 0 : Math.min(upper, Math.max(1, bounds?.lower ?? 1)), upper };
}

export interface Report {
    (at: Location, code: string, message: string, lack?: Lack, remedy?: Remedy): void;
    /** Takes what leaves an expression usable. */
    readonly notify?: Notify;
    /** The type or relation whose extension is being computed. */
    readonly defines?: string;
    /** Whether what satisfies the formula is kept out of that extension, as under `not`. */
    readonly excludes?: boolean;
    /** The formula is about the state at hand alone, so a value that it has cannot be absent. */
    readonly settled?: boolean;
    /** The formula stands for another one, so an editor learns nothing about what is written. */
    readonly unobserved?: boolean;
}

/** The same report, passing on only findings of one severity. */
function only(severity: Severity, report: Report, problem: Report = report): Report {
    const { notify, defines, excludes, settled, unobserved } = report;
    return Object.assign(((...args) => problem(...args)) satisfies Report,
        { defines, excludes, settled, unobserved, notify: notify && ((...[found, ...rest]: Parameters<Notify>) => { if (found === severity) notify(found, ...rest); }) });
}

/** The same report for a formula that counts when it is false. */
function negated(report: Report): Report {
    const { notify, defines, excludes, unobserved } = report;
    return defines ? Object.assign(((...args) => report(...args)) satisfies Report, { notify, defines, unobserved, excludes: !excludes }) : report;
}

/** In an axiom the first problem ends the evaluation. */
export const strict: Report = (at, code, message, _, remedy) => fail(at, code, message, { remedy });

export type Result = Values | boolean;

export function values(kind: Kind, items: Iterable<string>, alternatives: Receiver[] = [], single = false): Values {
    return { kind, items: new Set(items), alternatives, single };
}

export function intersection(left: Receiver[], right: Receiver[]): Receiver[] {
    return left.flatMap(a => right.map(b => ({
        ...a,
        types: new Set([...a.types, ...b.types]),
        bases: a.bases || b.bases ? new Set([...a.bases ?? [], ...b.bases ?? []]) : undefined
    })));
}

export function kindOf(value: string): Kind {
    if (value.startsWith('"')) return 'string';
    const name = /[}"]$/.test(value) ? value.slice(0, value.indexOf(' ')) : undefined;
    if (name) return isTemporal(name) ? name : 'data';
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

export function mismatch(at: Location, message: string, remedy?: Remedy): never {
    fail(at, 'expression-type-mismatch', message, { remedy });
}

/** What an expression says where something has to be true or false. */
export function formula(expr: Expression, result: Result, scope: Scope, report: Report = strict): boolean {
    if (typeof result === 'boolean') return result;
    if (result.kind === 'boolean' && result.single) {
        requirePresent(expr.at, 'This Boolean value', result, report);
        return result.items.has('true');
    }
    return noFormula(expr.at, result, scope);
}

const kindNames: Partial<Record<Kind, string>> = { string: 'a string', number: 'a number', date: 'a date', time: 'a time', datetime: 'a datetime' };

/** A type, a number or a set says nothing by itself. What to ask of it depends on what it is. */
function noFormula(at: Location, value: Values, scope: Scope): never {
    const { kind, single: isSingle, lack } = value, path = spoken(value.path), said = path ?? '…', isEntity = kind === 'entity', need = ', and a condition has to be true or false. ';
    if (path && isTypeItself(value)) {
        const isFit = (name: string) => {
            const subject = scope.isBound(name) || name === 'self' ? scope.atom(at, name) : undefined;
            return subject?.kind === 'entity' && subject.single && !scope.incompatibility(subject.alternatives, [scope.receiver(path)]);
        };
        mismatch(at, `${path} is a type${need}Write "${path}(x)" to ask whether x is an instance of it.`, applied(at, path, isFit));
    }
    if (kind === 'empty') mismatch(at, 'A set without values is neither true nor false. Write what has to hold.');
    if (kind === 'boolean') mismatch(at, `${path ?? 'This'} can have several values${need}Write "true in ${said}" to ask whether it has this one.`);
    const what = !isSingle ? isEntity ? 'stands for individuals' : 'can have several values' : isEntity ? 'is an individual' : `is ${kindNames[kind] ?? 'a value'}`;
    const compared = isSingle && !isEntity ? `ompare it, as in "${said} ${kind === 'number' ? '> 0' : '= …'}"` : undefined, asked = lack && `rite "some ${said}" to ask whether there is ${isSingle ? 'one' : 'any'}`;
    const advice = compared ? `C${compared}${asked ? `, or w${asked}` : ''}` : asked ? `W${asked}` : isSingle ? `Write what has to hold of it, as in "some ${said}.…"` : `Write what has to hold of them, as in "all x: ${said} | …"`;
    mismatch(at, `${path ?? 'This'} ${what}${need}${advice}.`, asked ? askedFor(at) : undefined);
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

/**
 * What two sets can have in common is asked by a comparison, an intersection,
 * a difference and a test of membership. Where their types already exclude
 * it, the answer says nothing about the domain (relational-extension.md, 5.1).
 */
function requireCompatible(at: Location, operation: string, left: Receiver[], right: Receiver[], scope: Scope, named = false, remedy?: Remedy): void {
    const reason = scope.incompatibility(left, right, named);
    if (reason) mismatch(at, `${operation} relates values that can never be the same, since ${reason}.`, remedy);
}

/** Which operand it is, counted from zero, tells what can be written instead. */
function requirePresent(at: Location, operand: string, value: Values, report: Report, index?: number): void {
    if (value.lack && !(report.settled && value.items.size)) {
        report(at, 'operand-may-be-absent', `${operand} may be absent, because ${value.lack.reason}. ` +
            (value.lack.advice ?? 'Test it with "some … and" or "some … implies", or give a default with "(… else …)".'), value.lack,
            together(index === undefined || value.lack.advice && !value.lack.from ? undefined : presence(at, index, value.lack.from), value.lack.contingent ? undefined : value.lack.remedy));
    }
}

/** What a formula guarantees about presence when it is true and when it is false. */
export interface Guarantees { whenTrue: Set<string>; whenFalse: Set<string> }

/** That a path has no value is kept beside the paths too. */
export const valueless = (path: string) => `${path}:absent`;

/** A classification of a variable is kept beside the paths, as `?v: Truck`. */
const classified = (path: string, type: string) => `${path}: ${type}`;
const isVariable = (path: string) => !/[.[]/.test(path) && (path === 'self' || path.startsWith('?'));

const union = (a: Set<string>, b: Set<string>) => new Set([...a, ...b]);

// One of two formulas holds. Keep only guarantees established by both.
function alternatives(a: Set<string>, b: Set<string>): Set<string> {
    return new Set([...a].filter(x => b.has(x)));
}

/** An expression to be read in the scope where it was written. */
export interface Deferred { body: Expression; scope: Scope }
export interface Helper extends Deferred, Pick<Auxiliary, 'parameters' | 'formula'> {}

/** How the values of a datatype are written: as a text, or with some of its attributes. */
export interface Structure {
    receiver: Receiver;
    /** The attributes given, in the order in which they are written. */
    fields: Slot[];
    /** Fails if a mandatory attribute is not among them. */
    requireAll(): void;
    compose(content: string | ReadonlyMap<Slot, readonly string[]>): string;
}

export interface Scope {
    /** An interactive evaluation may stop between expressions or assignments. */
    checkpoint?(): void;
    /** Static checks and readings that collect values must visit every binding. */
    readonly shortCircuit?: boolean;
    /** Optional inspection during a static check at an editor position. */
    inspect?(at: Location, subject?: Values): void;
    /** Tell an editor which variable or `let` is named here. */
    refer?(at: Location, name: string): void;
    /** Where an editor wants to know what an expression or a variable at this place stands for. */
    observe?(at: Location, subject: object): ((result: Result) => void) | undefined;
    /** The path that a name stands for, such as `self.loans` for `loans`. */
    path(name: string): string;
    /** The paths from `self` that every instance of a type has. */
    implied(type: string): Iterable<string>;
    /** A type and its supertypes. */
    lineage(type: string): Iterable<string>;
    /** What a `let` or an argument in scope abbreviates. */
    local(name: string): Deferred | Helper | undefined;
    /** Whether a name stands for a value rather than for a declaration. */
    isBound(name: string): boolean;
    /** What identifies a `let`, whatever else has its name. */
    identity(name: string): string;
    /** A name, read as a literal if it is one of the enumeration expected here. */
    atom(at: Location, name: string, expected?: Kind, present?: Facts): Values;
    /** What a qualified name denotes, which no variable or member can hide. */
    declared(at: Location, name: string): Values;
    /** The value of an enumeration that `Powertrain.electric` names, with the place of each part. */
    literal(at: Location, type: string, name: string, typeAt: Location): Values | undefined;
    /** Warn that a member is read here and not the literal of the same name. */
    hides(at: Location, name: string, expected: Kind): string | undefined;
    /** Warn that a path starts with this namespace and not with the member of that name. */
    outranks(at: Location, namespace: string): void;
    /** What the values of a datatype or an enumeration are, or the instances of a class. */
    kindOfType(name: string): Kind;
    /** What a literal without its enumeration can be where something of a type is written, or beside a value. */
    expects(of: string | Values): Kind | undefined;
    /** What a literal can be at each of the two ends of a relation. */
    sides(name: string): (Kind | undefined)[];
    /** The attributes that a value of a datatype is given, or none for one written as a text. */
    datatype(name: Name, given?: Name[]): Structure;
    navigate(at: Location, subject: Values, name: string, closure?: '+' | '*'): Values;
    predicate(at: Location, name: string, args: Values[]): boolean;
    checkLevel(at: Location, name: string, argument: Values, types: Iterable<string>): void;
    /** Why no entity can be in both of two sets, whatever a state contains, or why this named one cannot be in the second. */
    incompatibility(left: Receiver[], right: Receiver[], named?: boolean): string | undefined;
    receiver(type: string, at?: Location): Receiver;
    /** The instances of a type that a variable ranges over. */
    extension(at: Location, type: string): Values;
    /** What the types of a variable guarantee about paths from it. */
    guaranteed(value: Values): string[];
    /** A value of the type of a parameter, without saying which. */
    typical(parameter: Parameter): Values;
    bind(at: Location, name: string, value: Values | Deferred): Scope;
    define(auxiliary: Auxiliary): Scope;
}

export const isHelper = (local?: Deferred | Helper): local is Helper => !!local && 'formula' in local;

/** The scope of a body in which each parameter abbreviates its argument. */
function substitute({ scope, parameters }: Helper, args: Expression[], from: Scope): Scope {
    return parameters!.reduce((inner, { name }, i) => inner.bind(name, name.text, { body: args[i], scope: from }), scope);
}

/** The body of the auxiliary that an application uses, in which each parameter abbreviates its argument. */
export function call(expr: Expression, scope: Scope): Deferred | undefined {
    const local = expr.op === 'predicate' ? scope.local(expr.name!) : undefined;
    return isHelper(local) && local.parameters?.length === expr.args.length
        ? { body: local.body, scope: substitute(local, expr.args, scope) } : undefined;
}

/** Read paths from `self`, and counts of them, as paths from another entity. */
export function rebase(paths: Iterable<string>, entity: string): string[] {
    return [...paths].map(p => p.replace(/^(#?)self(?=[.[:]|$)/, (_, count) => count + entity));
}

/** The paths that have a value wherever this one has: shorter ones, and those with fewer filters. */
export function prefixes(path = ''): Set<string> {
    const result = new Set(path ? [path] : []);
    for (const p of result) {
        // A filter can hold a dot too, as in `self.employer[registry.Company]`.
        result.add(p.replace(/\.[^.[\]]+(\[[^\]]*\])*$/, ''));
        for (const { 0: { length }, index } of p.matchAll(/\[[^\]]*\]/g)) result.add(p.slice(0, index) + p.slice(index + length));
    }
    return result;
}

/** The predicate of a filter as part of a path, if it means the same wherever that path is read. */
function selector(name: string, names: Scope): string | undefined {
    const local = names.local(name);
    if (isHelper(local)) return names.identity(name);
    const path = local ? pathOf(local.body, local.scope) : names.isBound(name) ? names.path(name) : name;
    // An imported type has a dot in its name, and is no path for that.
    const isType = !!path && [...names.lineage(path)].length > 0;
    return path && path !== 'self' && (isType || !/[.[]/.test(path)) ? path : undefined;
}

const filtered = (path?: string, by?: string) => path && by && `${path}[${by}]`;

// A count is never absent, so only a test that it differs from zero uses this.
const counted = (path?: string) => path && '#' + path;

// A qualified name denotes a declaration, whatever else has its last part.
export const abbreviated = ({ name, namespace }: Expression, scope: Scope) => namespace ? undefined : scope.local(name!);

export function pathOf(expr: Expression, names: Scope): string | undefined {
    const local = expr.op === 'atom' ? abbreviated(expr, names) : call(expr, names);
    if (local) return pathOf(local.body, local.scope);
    if (expr.op === 'atom') return kindOf(expr.name!) !== 'entity' ? undefined : expr.namespace ? expr.name : names.path(expr.name!);
    if (expr.op === 'filter') return filtered(pathOf(expr.args[0], names), selector(expr.name!, names));
    if (expr.op === '#') return counted(pathOf(expr.args[0], names));
    if (expr.op !== '.') return undefined;
    const receiver = pathOf(expr.args[0], names);
    return receiver && `${receiver}.${expr.name}${expr.closure ?? ''}`;
}

/** What tells a union, an intersection or a difference of paths, as `x.above & y.above`, from any other. */
function combined({ op, args }: Expression, names: Scope): string | undefined {
    if (!['+', '-', '&'].includes(op) || args.length < 2) return undefined;
    const sides = args.map(arg => combined(arg, names) ?? pathOf(arg, names));
    return sides.every(Boolean) ? `(${sides.join(` ${op} `)})` : undefined;
}

/**
 * Only an explicit test counts (relational-extension.md, 8.4.3). A comparison
 * that holds does have two values, but `a < 5 and a > 3` would then let each
 * side vouch for the other, since conjuncts are read in either order.
 */
export function guarantees(expr: Expression, names: Scope): Guarantees {
    const { op, args } = expr;
    const local = op === 'atom' ? abbreviated(expr, names) : call(expr, names);
    if (local) return guarantees(local.body, local.scope);
    // `C(x)`, `x in C.instances` and `C in x.types`. None shows that `x`
    // itself is present.
    const step = op === 'in' && args[1].op === '.' && !args[1].closure ? args[1] : undefined;
    const [subject, type] = op === 'predicate' && args.length === 1 ? [args[0], expr.name]
        : step?.name === 'instances' ? [args[0], step.args[0].name]
            : step?.name === 'types' && args[0].op === 'atom' ? [step.args[0], args[0].name] : [];
    // The values of a variable are not known to share more than its type.
    if (subject && type && names.isBound(type)) return { whenTrue: new Set(), whenFalse: new Set() };
    if (subject && type) {
        const entity = pathOf(subject, names);
        const types = entity && isVariable(entity) ? [...names.lineage(type)].map(t => classified(entity, t)) : [];
        return { whenTrue: new Set(entity ? [...rebase(names.implied(type), entity), ...types] : []), whenFalse: new Set() };
    }
    // Nonzero is independent of presence. In particular an absent
    // optional attribute also compares unequal to zero.
    if (['!=', '=', '>', '<'].includes(op)) {
        const zero = args.findIndex(a => a.op === 'atom' && a.name === '0');
        const path = zero >= 0 && pathOf(args[1 - zero], names);
        if (path) {
            const nonzero = new Set([path + ':nonzero']);
            return op === '=' ? { whenTrue: new Set(), whenFalse: nonzero } : { whenTrue: nonzero, whenFalse: new Set() };
        }
    }
    if (op === 'some' || op === 'one' || op === 'no') {
        const present = prefixes(pathOf(args[0], names));
        // A value that a filter selects satisfies its predicate.
        for (let e = args[0]; e.op === '.' || e.op === 'filter'; e = e.args[0]) {
            if (e.op !== 'filter') continue;
            for (const path of guarantees({ ...e, op: 'predicate', args: [e] }, names).whenTrue) {
                if (!/[|:]/.test(path)) for (const p of prefixes(path)) present.add(p);
            }
        }
        const path = pathOf(args[0], names), none = new Set(path ? [valueless(path)] : []);
        return op !== 'no' ? { whenTrue: present, whenFalse: op === 'some' ? none : new Set() } : { whenTrue: none, whenFalse: present };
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

export type Facts = ReadonlySet<string>;

/** The types that tests give to a variable. */
export function classesOf(path: string, facts: Facts): string[] {
    const start = classified(path, '');
    return [...facts].filter(f => f.startsWith(start)).map(f => f.slice(start.length));
}

function classify(value: Values, facts: Facts, scope: Scope, at?: Location): Values {
    if (!value.path || !isVariable(value.path)) return value;
    const types = classesOf(value.path, facts);
    // Check the branch even when a guard is false, but without reading
    // an electric vehicle's attributes on a diesel truck (§8.2.4).
    // Whatever is an instance of a type exists.
    const refined = types.reduce((v, type): Values => ({ ...v, outlived: undefined, alternatives: intersection(v.alternatives, [scope.receiver(type)]) }), value);
    if (at && value.items.size && types.some(type => !scope.predicate(at, type, [value]))) {
        return { ...refined, items: new Set() };
    }
    return refined;
}

interface Assignment { scope: Scope; facts: Facts; element: Values; exists: boolean; /** Why there may be no combination. */ lack?: Lack }

/**
 * Every combination of values for the variables. An empty domain still gives
 * one with `exists` false, since names and types must be checked there too.
 */
export function* assignments(domains: Domain[], scope: Scope, facts: Facts, report: Report, exists = true, element = values('empty', []), lack?: Lack): Generator<Assignment> {
    const [domain, ...rest] = domains;
    if (!domain) return yield { scope, facts, element, exists, lack };
    const { at, names, type, typeAt = at } = domain;
    // The variables of a domain are not visible in it, so read it once.
    // Whatever is being typed there can still become a path.
    if (type && !typeAt.written) scope.inspect?.(typeAt);
    const range = type ? scope.extension(typeAt, type) : collection(at, evaluate(domain.values!, scope, facts, report));
    // `all p in Purchase` would give the type itself to `p`, and no purchase. So would `p: t` for a variable that stands for a type.
    if (!type && domain.values!.op === 'atom') {
        const { at, name = '' } = domain.values!, variables = names.map(n => n.text).join(', ');
        const ask = (what: string, type: string) => mismatch(at, `${name} ${what}. Write "${variables}: ${type}" for each of its instances.`, typedDomain(at, variables, type));
        if (isTypeItself(range)) ask('names the type itself here', name);
        if (range.single && scope.isBound(name) && isTypeItself({ ...range, named: true })) ask('stands for the type itself here', `${name}.instances`);
    }
    // A variable that ranges over `a & b` has one of its values, so that is not empty for it.
    const selected = domain.values && combined(domain.values, scope);
    const within = new Set([...facts, ...prefixes(range.path), ...selected ? [selected] : []]);
    const items = [...range.items], missing = lack ?? absence(range, type, facts);
    const bind = function* (index: number, scope: Scope, facts: Facts, exists: boolean, element: Values): Generator<Assignment> {
        const name = names[index];
        if (!name) return yield* assignments(rest, scope, facts, report, exists, element, missing);
        for (const item of items.length ? items : [undefined]) {
            scope.checkpoint?.();
            // Two variables of one name never share a fact, not even where a
            // `let` that binds one is used in the scope of the other.
            const path = `?${name.text}@${name.line}-${name.column}`;
            const value = { ...values(range.kind, item === undefined ? [] : [item], range.alternatives, true), path, member: range.member, outlived: range.outlived };
            if (!report.unobserved) scope.observe?.(name, name)?.(value);
            const known = new Set([...facts, ...value.kind === 'entity' ? scope.guaranteed(value) : []]);
            yield* bind(index + 1, scope.bind(name, name.text, value), known, exists && item !== undefined, value);
        }
    };
    yield* bind(0, scope, within, exists, element);
}

/** Why there may be nothing for a variable to stand for, with the path that a test for it needs. */
function absence({ lack, path }: Values, type: string | undefined, facts: Facts): Lack | undefined {
    const own = type ? `${type}.instances` : path;
    return !lack || own && facts.has(own) || lack.unless?.some(fact => facts.has(fact)) ? undefined : { ...lack, from: spoken(own) };
}

/** These comparisons cannot reveal a missing value or another finding in a later binding. */
function totalComparison(expr: Expression, bound: ReadonlySet<string>): boolean {
    if (expr.op === 'atom') return !expr.namespace && bound.has(expr.name!);
    return ['=', '!=', 'and', 'or', 'not', 'implies', 'iff'].includes(expr.op) && expr.args.every(arg => totalComparison(arg, bound));
}

function quantify(expr: Expression, scope: Scope, facts: Facts, report: Report): boolean {
    const { at, name, domains, args: [body] } = expr;
    const inner = name === 'no' ? negated(report) : report;
    if (report.notify) checkCombinations(expr, e => pathOf(e, scope), report.notify);
    let met = 0, failed = 0;
    const mayStop = scope.shortCircuit && domains!.every(d => !!d.type) && totalComparison(body, new Set(domains!.flatMap(d => d.names.map(n => n.text))));
    for (const { exists, ...context } of assignments(domains!, scope, facts, report)) {
        const holds = formula(body, evaluate(body, context.scope, context.facts, inner), context.scope, report);
        if (exists && holds) met++;
        else if (exists) failed++;
        if (mayStop && exists) {
            if (name === 'all' && failed) return false;
            if (name === 'some' && met) return true;
            if (name === 'no' && met || name === 'one' && met > 1) return false;
        }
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
        const holds = formula(body, evaluate(body, context.scope, context.facts, report), context.scope, report);
        // The filter holds for every value that remains, and so do its guarantees.
        const { alternatives, outlived } = classify(element, guarantees(body, context.scope).whenTrue, scope);
        result ??= { ...values(element.kind, [], alternatives, source?.single), outlived, bounds: source?.bounds, member: element.member, lack: { reason: 'the selection may be empty', contingent: true } };
        if (exists && holds) for (const item of element.items) result.items.add(item);
    }
    return result!;
}

/**
 * `sum i: items | i.price` takes one number for each combination of values, so two items of the same price both count
 * (relational-extension.md, 5.8). Of nothing the sum is zero, and there is no least and no greatest.
 */
function aggregate(expr: Expression, scope: Scope, facts: Facts, report: Report): Values {
    const { at, domains, args: [body] } = expr, name = expr.name!, isSum = name === 'sum', known = `the ${name === 'min' ? 'least' : 'greatest'}`;
    let isFirst = true, kind: Kind = 'number', answer: string | undefined = isSum ? '0' : undefined, absent: Lack | undefined, member: Slot | undefined;
    for (const { exists, lack, ...context } of assignments(domains!, scope, facts, report)) {
        // A domain can mention the variables before it, so all of them are read in here.
        if (isFirst && isSum && report.notify) for (const [i, domain] of domains!.entries()) checkMerged(expr, i, domain, context.scope, context.facts, report.notify);
        isFirst = false;
        const value = evaluate(body, context.scope, context.facts, report), last = domains!.at(-1)!.names.at(-1)!.text;
        if (typeof value === 'boolean' && isSum) mismatch(body.at, `"sum" adds numbers, and this is true or false. Write "#{ ${last}: … | … }" for how many satisfy a condition.`);
        if (typeof value === 'boolean' || value.kind !== 'number' && value.kind !== 'empty' && (isSum || !isTemporal(value.kind))) {
            mismatch(body.at, isSum ? `"sum" adds numbers. Write one after "|", as in "sum ${last}: … | ${last}.price".`
                : `"${name}" gives ${known} of some numbers, dates, times or datetimes. Write one of them after "|", as in "${name} ${last}: … | ${last}.price".`);
        }
        const each = `"${name}" takes one value for each combination of its variables`, remedy = addedForEach(at, isSum && value.single);
        if (!value.single) fail(body.at, 'operand-may-be-multivalued', `${each}, and this can be several. Let another variable range over them, as in "${name} ${last}: …, x: ${spoken(value.path) ?? '…'} | x".`, { remedy });
        if (value.lack && !(report.settled && (!exists || value.items.size))) {
            report(body.at, 'operand-may-be-absent', `${each}, and this one may be absent, because ${value.lack.reason}. ` +
                `Give a default, as in "(${spoken(value.path) ?? '…'} else 0)", or leave out what has none, as in "${name} ${last}: …, x: ${spoken(value.path) ?? '…'} | x".`, value.lack, remedy);
        }
        if (value.kind !== 'empty') kind = value.kind;
        // A query may take the least of values of which none is there. No test in front of it can read the variables.
        absent = lack ?? (value.lack && { ...value.lack, from: undefined });
        member = value.member;
        const [item] = value.items;
        if (!exists || item === undefined) continue;
        if (isSum) answer = calculate('+', answer!, item);
        else if (answer === undefined) answer = item;
        else {
            if (kind !== 'number' && incomparable(answer, item)) mismatch(body.at, `Only one of ${answer} and ${item} gives its offset from UTC, so neither is known to come first.`);
            const order = (kind === 'number' ? compareNumbers : compareTemporal)(item, answer);
            if (name === 'min' ? order < 0 : order > 0) answer = item;
        }
    }
    const reason = absent && `there may be nothing to take ${known} of: ${absent.reason}`, tested = absent?.from ? `Write "some ${absent.from} and …" or "some ${absent.from} implies …" before it` : 'Test first that there is something';
    return { ...values(kind, answer === undefined ? [] : [answer], [], true), member: isSum ? undefined : member, lack: isSum || !absent ? undefined
        : { ...absent, reason: reason!, advice: `${tested}, or give a default, as in "((${name} … | …) else …)".` } };
}

/** A path from several things leads to a set, in which equal values are one. Adding them up needs a variable for the things too. */
function checkMerged({ at }: Expression, index: number, { values: domain, names: [variable] }: Domain, scope: Scope, facts: Facts, notify: Notify): void {
    if (domain?.op !== '.' && domain?.op !== 'atom') return;
    // A member written alone is that of one instance.
    const [found, owners] = [domain, ...domain.args].map(e => evaluate(e, scope, facts, silent)) as Values[];
    const { member } = found, [all, several] = [found, owners].map(v => spoken(v?.path) ?? '…');
    if (found.kind === 'entity' || !member || member.unique && !member.ordered) return;
    if (member.ordered) return notify('warning', variable, 'sum-of-equal-values', `${all} can list a value more than once, and it is a set here, in which equal values are one. So each value is added once.`);
    if (!owners || owners.single) return;
    notify('warning', variable, 'sum-of-equal-values', `${all} is a set, in which equal values are one, so what two of ${several} have in common is added once. ` +
        `Let a variable range over ${several}, as in "sum x: ${several}, ${variable.text}: x.${domain.name} | …".`, eachOwner(at, index, member.bounds.lower > 0 && member.bounds.upper === 1));
}

const silent: Report = () => {};

/**
 * Check a `let` for names and types where it is written, even if nothing uses
 * it. Absent operands are reported where it is used, since a test there may
 * exclude them. Hints concern the text itself, so they are given here alone.
 */
export function checkAuxiliary({ at, name, parameters = [], formula: isFormula, body }: Auxiliary, scope: Scope, facts: Facts, report: Report): void {
    const typical = parameters.map(p => [p.name, scope.typical(p)] as const);
    const inner = typical.reduce((s, [name, value]) => s.bind(name, name.text, value), scope);
    if (!report.unobserved) for (const [name, value] of typical) scope.observe?.(name, name)?.(value);
    const known = new Set([...facts, ...typical.flatMap(([, value]) => value.kind === 'entity' ? scope.guaranteed(value) : [])]);
    const result = evaluate(body, inner, known, only('hint', report, silent));
    if (!report.unobserved) scope.observe?.(at, body)?.(result);
    if (!isFormula && typeof result === 'boolean') mismatch(body.at, `${name} stands for a formula here. Write "let ${name}${parameters.length ? '(…)' : ''} iff …" to name one.`, named(at, 'iff'));
    if (isFormula && typeof result !== 'boolean' && result.kind !== 'boolean') mismatch(body.at, `${name} stands for a value here. Write "let ${name}${parameters.length ? '(…)' : ''} = …" to name one.`, named(at, '='));
    if (isFormula) formula(body, result, inner, silent);
}

function checkArguments({ at, name, args }: Expression, { parameters = [] }: Helper, scope: Scope, facts: Facts, report: Report): void {
    if (args.length !== parameters.length) {
        const expected = parameters.map(p => `${p.name.text}: ${p.type}`).join(', ');
        fail(at, 'auxiliary-arity-mismatch', `${name} takes ${expected ? `(${expected})` : 'no arguments'}.`);
    }
    for (const [i, { name: parameter, type }] of parameters.entries()) {
        // Nothing requires a value here. The body says what it needs.
        const value = collection(args[i].at, evaluate(args[i], scope, facts, only('hint', report, silent)));
        if (!value.single) fail(args[i].at, 'operand-may-be-multivalued', `${name} expects a single ${parameter.text}.`);
        conform(args[i].at, value, scope.typical(parameters[i]), `The argument ${parameter.text} of ${name} requires ${type}.`);
    }
}

/** A type that is named, and stands for no set of its instances. */
const isTypeItself = ({ named, alternatives }: Values) => !!named && alternatives.length > 0 && alternatives.every(r => r.bases);

function conform(at: Location, value: Values, typical: Values, message: string): void {
    if (value.kind === 'empty') return;
    const required = typical.alternatives.flatMap(r => [...r.types]);
    if (value.kind !== typical.kind || !value.alternatives.every(r => required.every(t => r.types.has(t)))) mismatch(at, message);
}

/** `E[P]` selects the values of E that satisfy P, like `{ x: E | P(x) }`. */
function select(expr: Expression, scope: Scope, facts: Facts, report: Report): Values {
    const { at, args: [source] } = expr, name = expr.name!;
    let result: Values;
    if (isHelper(scope.local(name))) {
        // Nobody can write this name, so it hides nothing.
        const element = { ...at, text: ' element' };
        const condition = { at, op: 'predicate', name, args: [{ at, op: 'atom', name: element.text, args: [] }] };
        result = comprehend({ at, op: 'comprehension', domains: [{ at, names: [element], values: source }], args: [condition] }, scope, facts, report);
    } else {
        const values = collection(at, evaluate(source, scope, facts, report));
        const { kind, has, receivers } = classifierNamed(at, name, scope, facts, report);
        if (values.kind === 'empty') return values;
        if (values.kind !== kind) mismatch(at, `${name} selects ${kind === 'data' ? 'values of a datatype' : 'entities'}.`);
        if (kind === 'entity') for (const { types } of receivers) scope.checkLevel(at, name, values, types);
        requireCompatible(at, `[${name}]`, values.alternatives, receivers, scope, values.named);
        result = { ...values, outlived: undefined, items: new Set([...values.items].filter(has)), alternatives: intersection(values.alternatives, receivers) };
    }
    const lack = { reason: result.lack && !result.lack.contingent ? result.lack.reason : `[${name}] may select nothing`, contingent: true };
    return { ...result, lack, path: pathOf(expr, scope) };
}

/** A type, or a variable whose values are types. */
function classifierNamed(at: Location, name: string, scope: Scope, facts: Facts, report: Report) {
    if (!scope.isBound(name)) {
        const receiver = scope.receiver(name, at), kind = scope.kindOfType(name);
        const test = (items: string[]) => scope.predicate(at, name, [values(kind, items, [{ types: new Set() }], true)]);
        // Resolve the type even where there is nothing to select.
        test([]);
        return { kind, has: (x: string) => test([x]), receivers: [receiver] };
    }
    const classifier = collection(at, evaluate({ at, op: 'atom', name, args: [] }, scope, facts, report));
    if (!classifier.single) fail(at, 'operand-may-be-multivalued', `${name} must stand for a single type.`);
    if (!classifier.alternatives.every(r => r.bases)) mismatch(at, `The value of ${name} need not be a type, so it cannot classify anything.`);
    requirePresent(at, `The type ${name}`, classifier, report);
    const { items, alternatives } = scope.navigate(at, classifier, 'instances');
    return { kind: 'entity' as Kind, has: (x: string) => items.has(x), receivers: alternatives };
}

/** Whether a set holds nothing that an attribute or an end cannot take. */
export const suits = ({ kind, alternatives }: Values, slot: Slot): boolean =>
    kind === 'empty' || kind === slot.kind && alternatives.every(r => r.types.has(slot.target));

/** The value of a datatype that `Address { city = E }` gives, or none if a mandatory attribute gets none. */
function construct({ at, name, attributes, args }: Expression, scope: Scope, facts: Facts, report: Report): Values {
    const { receiver, fields, requireAll, compose } = scope.datatype({ ...at, text: name! }, attributes), kind = scope.kindOfType(name!);
    if (!attributes) return { ...values(kind, [compose(JSON.parse(args[0].name!) as string)], [receiver], true), constant: true };
    const content = new Map<Slot, string[]>();
    let lack: Lack | undefined, isConstant = true;
    for (const [i, field] of fields.entries()) {
        const { at } = args[i], label = `${name}.${field.name}`;
        const read = (expr: Expression): Values => {
            const result = evaluate(expr, scope, facts, report, scope.expects(field.target));
            // A formula gives the value of a Boolean attribute.
            return typeof result === 'boolean' ? values('boolean', [String(result)], [], true) : result;
        };
        const value = read(args[i]);
        if (!suits(value, field)) mismatch(at, `${label} requires ${field.target}.`);
        if (field.bounds.upper === 1 && !value.single) fail(at, 'operand-may-be-multivalued', `${label} is ${field.label}, so give it a single value.`);
        if (field.bounds.lower) requirePresent(at, label, value, report);
        if (field.bounds.lower) lack ??= value.lack;
        const isListed = args[i].op === 'set';
        isConstant &&= isListed ? args[i].args.every(e => read(e).constant) : !!value.constant;
        if (field.ordered && !value.single && !isListed) {
            fail(at, 'ordered-attribute-definition', `${label} is ordered, and this expression gives a set. List its values in braces.`);
        }
        // Braces give the values in their order, among which some can be equal.
        content.set(field, field.ordered && isListed ? args[i].args.flatMap(e => [...read(e).items]) : [...value.items]);
    }
    // While someone types, the next attribute is missing. The values already there have a scope.
    requireAll();
    const complete = fields.every(f => !f.bounds.lower || content.get(f)!.length);
    return { ...values(kind, complete ? [compose(content)] : [], [receiver], true), lack, constant: isConstant };
}

/** A name that no variable, `let` or member claims, which can therefore be a literal. */
export const isFree = ({ name, namespace }: Expression, scope: Scope) => !!namespace ||
    kindOf(name!) === 'entity' && !scope.local(name!) && !scope.isBound(name!) && scope.path(name!) === name;

/** The operations whose operands hold values of the same type as the result. */
export const uniform = ['set', 'else', '+', '-', '&'];

/** The names in an operand that could be literals. A qualified one denotes a declaration. */
export const names = (expr: Expression): Expression[] => expr.op === 'atom' ? expr.namespace ? [] : [expr] : uniform.includes(expr.op) ? expr.args.flatMap(names) : [];

/** Two operands of one type, of which either can say what a bare literal in the other means. */
export function operands([a, b]: Expression[], scope: Scope, present: Facts, report: Report): [Result, Result] {
    const read = (expr: Expression, expected?: Kind) => evaluate(expr, scope, present, report, expected);
    const kind = (result: Result) => typeof result !== 'boolean' ? scope.expects(result) : undefined;
    const last = names(a).some(e => isFree(e, scope)) && !names(b).some(e => isFree(e, scope));
    const first = last ? read(b) : read(a), expected = kind(first);
    const second = read(last ? a : b, expected);
    for (const [expr, type, own] of [[a, last ? expected : kind(second), last ? second : first],
        [b, last ? kind(second) : expected, last ? first : second]] as const) {
        const hidden = type && names(expr).map(e => scope.hides(e.at, e.name!, type)).find(Boolean), owner = hidden?.slice(0, hidden.lastIndexOf('.'));
        // A member can also give a literal of another enumeration below the same class, or anything else that this class has.
        const isOne = typeof own !== 'boolean' && owner && own.kind === scope.kindOfType(owner);
        if (hidden && !isOne) mismatch(expr.at, `This is no ${owner}. For the literal, write ${hidden}.`);
    }
    return last ? [second, first] : [first, second];
}

// Conjuncts can be read in either order, so the left one can rely on a test
// in the right one. A test that only a later one repeats is not redundant,
// or `some a and some a` would lose both.
const later = 'later ';
export const adding = (facts: Facts, further: Iterable<string>): Facts =>
    new Set([...facts, ...[...further].filter(f => !facts.has(f)).flatMap(f => [f, later + f])]);

/** A path as its author could write it. */
export const spoken = (path?: string) => path?.replace(/\?([^\s@.[]+)(@\d+-\d+)?/g, '$1').replace(/let ([^\s@#]+)[@#][^\]]*/g, '$1').replace(/^self\./, '');

/** `some P`, `no P` or `P else F` where P has a value whatever the state (relational-extension.md, 8.4.3). */
function checkPresence({ at, op, args: [tested] }: Expression, value: Values, scope: Scope, present: Facts, report: Report): void {
    if (value.lack || value.assumed || !report.notify) return;
    const earlier = [...present].filter(f => !f.startsWith(later) && !present.has(later + f));
    if (earlier.length < present.size && collection(at, evaluate(tested, scope, new Set(earlier), silent)).lack) return;
    report.notify('hint', at, 'presence-test-redundant', `${spoken(value.path) ?? 'This'} always has a value here` +
        `${value.given ? `, because ${value.given}` : ''}. ${op === 'else' ? 'The default never applies.' : `The test with "${op}" is always ${op === 'some'}.`}`, withoutTest(at, op));
}

/**
 * An empty set is included in every set and has nothing in common with any, which adds candidates to a definition
 * (relational-extension.md, 8.4.3). Under `not` it keeps them out instead.
 */
function checkInclusion(at: Location, { path, lack, kind }: Values, { notify, defines, excludes }: Report, operand?: number): boolean {
    if (!notify || !defines || excludes || !lack || kind === 'empty') return false;
    const optional = spoken(path) ?? 'E';
    notify('warning', at, 'inclusion-holds-when-empty', `${path ? optional : `The ${operand ? 'right' : 'left'} side, E,`} may be empty, because ${lack.reason}. ` +
        `${operand === undefined ? 'The inclusion holds then' : 'Nothing is shared then'}, which adds whatever has no value to ${defines}. ` +
        `Write "some ${optional} and …" to require a value, or "no ${optional} or …" to say that there need not be one.`, inclusion(at, operand));
    return true;
}

/** `present` holds the paths that the enclosing formula or type guarantees. */
export function evaluate(expr: Expression, scope: Scope, present: Facts, report: Report, expected?: Kind): Result {
    scope.checkpoint?.();
    // At the place of a `let` is its name, which stands for its body alone.
    const observed = report.unobserved || expr.op.startsWith('let') ? undefined : scope.observe?.(expr.at, expr);
    const result = compute(expr, scope, present, report, expected);
    observed?.(result);
    return result;
}

function compute(expr: Expression, scope: Scope, present: Facts, report: Report, expected?: Kind): Result {
    const { at, op, name } = expr;
    const known = (value: Values): Values => value.lack && (value.path && present.has(value.path) || value.lack.unless?.some(fact => present.has(fact)))
        ? { ...value, lack: undefined, given: 'a test or a type already ensures it' } : value;
    if (op === 'and' || op === 'or' || op === 'implies' || op === 'iff') {
        // Each operand matters only where the other leaves the result open.
        // Both sides of `iff` matter whatever the other one is.
        const [p, q] = expr.args.map(arg => guarantees(arg, scope));
        const left = op === 'iff' ? [] : op === 'or' ? p.whenFalse : p.whenTrue;
        const right = op === 'iff' ? [] : op === 'and' ? q.whenTrue : q.whenFalse;
        const a = formula(expr.args[0], evaluate(expr.args[0], scope, adding(present, right), op === 'implies' ? negated(report) : report), scope, report);
        const b = formula(expr.args[1], evaluate(expr.args[1], scope, new Set([...present, ...left]), report), scope, report);
        return op === 'and' ? a && b : op === 'or' ? a || b : op === 'implies' ? !a || b : a === b;
    }
    if (op === 'quantifier') return quantify(expr, scope, present, report);
    // Whoever reads the members has nothing to learn from the formula that stands for them.
    if (op === 'unique' || op === 'acyclic') return evaluate(expr.args[0], scope, present, Object.assign(only('warning', report), { unobserved: true }));
    if (op === 'comprehension') return comprehend(expr, scope, present, report);
    if (op === 'aggregate') return aggregate(expr, scope, present, report);
    if (op === 'filter') return known(select(expr, scope, present, report));
    if (op === 'datum') return construct(expr, scope, present, report);
    if (op === 'let' || op === 'let iff') {
        const [body, use] = expr.args;
        const auxiliary = { at, name: name!, parameters: expr.parameters, formula: op === 'let iff', body };
        const inner = scope.define(auxiliary);
        checkAuxiliary(auxiliary, scope, present, report);
        return evaluate(use, inner, present, report);
    }
    if (op === 'atom' || op === 'predicate') {
        scope.inspect?.(at);
        const local = abbreviated(expr, scope);
        if (isHelper(local) || op === 'atom' && !expr.namespace && (local || scope.isBound(name!))) scope.refer?.(at, name!);
        if (isHelper(local)) checkArguments(expr, local, scope, present, report);
        const expansion = op === 'atom' ? local : call(expr, scope);
        if (expansion) return evaluate(expansion.body, expansion.scope, present, Object.assign(only('warning', report), { unobserved: true }));
    }
    const head = op === '.' && expr.args[0].op === 'atom' ? expr.args[0] : undefined;
    const literal = head && isFree(head, scope) ? scope.literal(at, head.name!, name!, head.at) : undefined;
    if (literal) return literal;
    const sides = op === 'predicate' && expr.args.length === 2 ? scope.sides(name!) : [];
    const args = ['=', '!=', 'in'].includes(op) ? operands(expr.args, scope, present, report)
        : expr.args.map((arg, i) => evaluate(arg, scope, present, op === 'not' || op === 'no' ? negated(report) : report, uniform.includes(op) ? expected : sides[i]));
    if (op === 'atom') {
        if (expr.namespace) scope.outranks(at, expr.namespace);
        return known(classify(expr.namespace ? scope.declared(at, name!) : scope.atom(at, name!, expected, present), present, scope, at));
    }
    if (op === 'not') return !formula(expr.args[0], args[0], scope, report);
    const sets = args.map(arg => collection(at, arg));
    const [left, right] = sets;
    if (op === '.') {
        scope.inspect?.(at, left);
        const result = scope.navigate(at, left, name!, expr.closure);
        return known({ ...result, path: left.path && `${left.path}.${name}${expr.closure ?? ''}` });
    }
    if (op === 'predicate') {
        let holds: boolean;
        // With two arguments the name is that of a relation, whatever
        // variable has it too (relational-extension.md, 3.5).
        if (sets.length === 1 && scope.isBound(name!)) {
            const { has, receivers } = classifierNamed(at, name!, scope, present, report);
            if (!left.single) fail(at, 'operand-may-be-multivalued', `${name} stands for a type, which takes a single argument.`);
            if (left.kind !== 'entity' && left.kind !== 'empty') mismatch(at, `${name} expects an entity.`);
            for (const { types } of receivers) scope.checkLevel(at, name!, left, types);
            requireCompatible(at, `${name}(…)`, left.alternatives, receivers, scope, left.named);
            holds = [...left.items].some(has);
        } else holds = scope.predicate(at, name!, sets);
        for (const [i, arg] of sets.entries()) requirePresent(at, `An argument of ${name}`, arg, report, i);
        return holds;
    }
    if (op === 'set') {
        const result: Values = { ...values('empty', [], [], sets.length <= 1), bounds: united(sets.map(boundsOf)), outlived: sets.find(s => s.outlived)?.outlived };
        if (sets.every(part => part.lack)) result.lack = sets[0]?.lack ?? { reason: 'the set is empty' };
        for (const part of sets) {
            if (!part.single) fail(at, 'operand-may-be-multivalued', 'Expected a single set entry.');
            result.kind = combine(at, result, part);
            for (const item of part.items) result.items.add(item);
            result.alternatives.push(...part.alternatives);
        }
        return result;
    }
    if (op === '-' && !right) return arithmetic(at, op, { ...values('number', ['0'], [], true), constant: true }, left, present, report);
    if (op === '#') return { ...values('number', [String(left.items.size)], [], true), path: counted(left.path), nonzero: !left.lack };
    if (op === 'some' || op === 'no' || op === 'else') checkPresence(expr, left, scope, present, report);
    if (op === 'some') return left.items.size > 0;
    if (op === 'no') return left.items.size === 0;
    if (op === 'one') return left.items.size === 1;
    const kind = combine(at, left, right);
    if (op === 'else') {
        const result = left.items.size ? left : right;
        return { ...values(kind, result.items, [...left.alternatives, ...right.alternatives], left.single && right.single), bounds: defaulted(boundsOf(left), boundsOf(right)),
            lack: left.lack && right.lack, outlived: left.outlived ?? right.outlived };
    }
    if (['=', '!=', 'in', 'subsets', 'disjoint', '&', '-'].includes(op)) {
        const asked = op === 'in' && left.named && right.extension;
        if (op === 'in' && isTypeItself(right) && left.kind === 'entity' && !left.alternatives.some(r => r.bases)) {
            const subject = spoken(left.path) ?? 'x', type = right.path;
            mismatch(at, `${type} names the type itself here, which has no members. Write ` +
                `${left.single ? `"${type}(${subject})"` : `"${subject} subsets ${type}.instances"`} to ask for its instances.`, instantiated(at, left.single));
        }
        const ofTypes = op === 'subsets' || op === 'disjoint' ? sets.map(isTypeItself) : [];
        if (ofTypes.some(Boolean) && sets.every((side, i) => ofTypes[i] || side.kind === 'entity' && !side.alternatives.some(r => r.bases))) {
            const texts = sets.map((side, i) => (spoken(side.path) ?? '…') + (ofTypes[i] ? '.instances' : '')), names = sets.flatMap((side, i) => ofTypes[i] ? [side.path!] : []);
            const instances = sets.map(side => side.alternatives.map(r => ({ types: r.bases ?? r.types }))), reason = scope.incompatibility(instances[0], instances[1]);
            const said = `${names.join(' and ')} ${names.length > 1 ? 'name the types themselves' : 'names the type itself'} here`;
            if (reason) mismatch(at, `${said}, and nothing is an instance of both, since ${reason}.`);
            mismatch(at, `${said}. Write "${texts.join(` ${op} `)}" to compare instances.`, comparedByInstances(at, ofTypes));
        }
        // `Corolla in Car.instances` asks of a type what holds of its instances.
        const instances = op === 'in' && right.extension && left.path && left.alternatives.every(r => r.bases) ? left.alternatives.map(r => ({ types: r.bases! })) : undefined;
        requireCompatible(at, `"${op}"`, left.alternatives, right.alternatives, scope, asked,
            instances?.length && !scope.incompatibility(instances, right.alternatives) ? instancesCompared(at) : undefined);
        // A type is among those of an entity if the entity instantiates it.
        if (op === 'in' && right.instances) {
            const classified = left.alternatives.map(r => ({ types: r.bases ?? new Set<string>() }));
            requireCompatible(at, '"in"', classified, right.instances, scope);
        }
    }
    const a = [...left.items], b = [...right.items];
    const isSelected = (side: number) => present.has(combined(expr.args[side], scope) ?? '');
    if (op === 'in') {
        // Membership concerns one element. Taking the empty set for one would
        // make `Ana.pet in Dog.instances` hold when she has no pet.
        if (expr.args[0].op === 'set') mismatch(at, 'Expected a single value before "in". Compare two sets with "subsets".', unwrapped(at));
        if (!left.single) {
            fail(at, 'operand-may-be-multivalued',
                'Expected a single value before "in". Use "subsets" for all of them, "some (… & …)" for at least one, or "disjoint" for none.', { remedy: setsCompared(at) });
        }
        requirePresent(at, 'The value before "in"', left, report, 0);
        return a.length === 1 && right.items.has(a[0]);
    }
    if (['=', '!=', 'subsets'].includes(op)) {
        const included = a.every(value => right.items.has(value));
        const equal = included && a.length === b.length;
        // `{}` is written to say that there is no value.
        if (op !== 'subsets' && left.kind !== 'empty' && right.kind !== 'empty' && left.single && right.single) {
            requirePresent(at, `The left side of "${op}"`, left, report, 0);
            requirePresent(at, `The right side of "${op}"`, right, report, 1);
        }
        if (op === 'subsets' && !isSelected(0)) checkInclusion(at, left, report);
        return op === 'subsets' ? included : op === '=' ? equal : !equal;
    }
    if (op === 'disjoint') {
        for (const [i, side] of sets.entries()) if (!isSelected(i) && checkInclusion(at, side, report, i)) break;
        return !a.some(value => right.items.has(value));
    }
    if (['>', '<', '>=', '<='].includes(op)) {
        if (kind !== 'number' && !isTemporal(kind)) mismatch(at, 'Ordering requires numbers, dates, times or datetimes.');
        if (!left.single || !right.single) {
            fail(at, 'operand-may-be-multivalued', 'Expected single values to order.', { remedy: left.single || right.single ? eachOf(at, left.single ? 1 : 0) : undefined });
        }
        requirePresent(at, `The left side of "${op}"`, left, report, 0);
        requirePresent(at, `The right side of "${op}"`, right, report, 1);
        if (!a.length || !b.length) return false;
        if (kind !== 'number' && incomparable(a[0], b[0])) {
            mismatch(at, `Only one of ${a[0]} and ${b[0]} gives its offset from UTC, so neither is known to come first.`);
        }
        const order = (kind === 'number' ? compareNumbers : compareTemporal)(a[0], b[0]);
        return op === '>' ? order > 0 : op === '<' ? order < 0 : op === '>=' ? order >= 0 : order <= 0;
    }
    const selection = { reason: left.lack?.reason ?? 'the selection may be empty', contingent: true };
    if (op === '&') {
        const [{ upper }] = [left, right].map(boundsOf).sort((x, y) => x.upper - y.upper);
        return { ...values(kind, a.filter(x => right.items.has(x)), intersection(left.alternatives, right.alternatives), left.single || right.single),
            bounds: { lower: 0, upper }, lack: selection, outlived: left.outlived && right.outlived };
    }
    if (kind === 'number' || op === '*' || op === '/') return arithmetic(at, op, left, right, present, report);
    if (op === '-') return { ...values(kind, a.filter(x => !right.items.has(x)), left.alternatives, left.single), bounds: left.bounds, lack: selection, outlived: left.outlived };
    return { ...values(kind, [...a, ...b], [...left.alternatives, ...right.alternatives]), bounds: united([left, right].map(boundsOf)), lack: left.lack && right.lack, outlived: left.outlived ?? right.outlived };
}

function arithmetic(at: Location, op: string, left: Values, right: Values, present: Facts, report: Report): Values {
    for (const [i, value] of [left, right].entries()) {
        if (value.kind !== 'number' && value.kind !== 'empty') mismatch(at, 'Arithmetic requires numbers.');
        if (!value.single) fail(at, 'operand-may-be-multivalued', 'Arithmetic requires single numbers.');
        requirePresent(at, 'An operand of "' + op + '"', value, report, i);
    }
    const [a] = left.items, [b] = right.items;
    const answer = a && b ? calculate(op, a, b) : undefined;
    const mayDivideByZero = op === '/' && !right.nonzero && !(right.constant && b && b !== '0') && !(right.path && present.has(right.path + ':nonzero'));
    // Report a step that may be absent before a divisor that may be zero.
    const lack = [left.lack, right.lack].find(l => l && !l.contingent) ?? left.lack ?? right.lack ??
        (mayDivideByZero ? { reason: 'the divisor may be zero', contingent: true,
            // Only a divisor that is a path can be tested beforehand.
            advice: (right.path ? 'Test the divisor first, as in "units != 0 implies …", or give' : 'Give') + ' a default, as in "((total / units) else 0)".' } : undefined);
    return { ...values('number', answer === undefined ? [] : [answer], [], true), lack, constant: left.constant && right.constant };
}
