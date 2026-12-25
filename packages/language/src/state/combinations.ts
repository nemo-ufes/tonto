import type { Notify } from './notices.js';
import { keptApart } from './repairs.js';
import type { Expression } from './syntax.js';

/** One text for formulas that differ only in the order of the operands of `=` and `!=`. */
function canonical(expr: Expression, names: ReadonlyMap<string, string> = new Map()): string {
    const rename = (name = '') => names.get(name) ?? name;
    const args = expr.args.map(arg => canonical(arg, names));
    if (expr.op === '=' || expr.op === '!=') args.sort();
    const domains = expr.domains?.map(d => `${d.names.map(n => n.text)}:${d.type ?? canonical(d.values!, names)}`) ?? [];
    const fields = expr.attributes?.map(a => a.text).join() ?? '';
    const named = ['atom', 'filter'].includes(expr.op) || expr.op === 'predicate' && args.length === 1;
    const name = named ? rename(expr.name) : expr.name ?? '';
    return `${expr.op} ${name}${expr.closure ?? ''}${fields}(${[...domains, ...args].join('; ')})`;
}

const conjuncts = (expr: Expression): Expression[] => expr.op === 'and' ? expr.args.flatMap(conjuncts) : [expr];

const pair = (a: string, b: string) => [a, b].sort().join(' ');

/** The two names that `a != b` or `not (a = b)` keeps apart. */
function exclusion(expr: Expression): string | undefined {
    const comparison = expr.op === 'not' && expr.args[0].op === '=' ? expr.args[0] : expr.op === '!=' ? expr : undefined;
    const [a, b] = comparison?.args ?? [];
    return a?.op === 'atom' && b.op === 'atom' ? pair(a.name!, b.name!) : undefined;
}

/**
 * The pairs of names that decide a formula by standing for the same value:
 * they make `a = b or F` true, and `a != b and F` false, whatever `F` says.
 */
function decided(expr: Expression, truth: boolean): Set<string> {
    const { op, args } = expr;
    const both = (first: Set<string>, second: Set<string>, isEither: boolean) => new Set([...first, ...second].filter(p => isEither || first.has(p) && second.has(p)));
    switch (op) {
        case '=': case '!=':
            return new Set((op === '=') === truth && args.every(a => a.op === 'atom') ? [pair(args[0].name!, args[1].name!)] : []);
        case 'not': return decided(args[0], !truth);
        case 'and': case 'or': return args.map(a => decided(a, truth)).reduce((found, next) => both(found, next, (op === 'or') === truth));
        case 'implies': return both(decided(args[0], !truth), decided(args[1], truth), truth);
        default: return new Set();
    }
}

/**
 * `all a, b in staff | F` reads as being about two members, but it also tests
 * each one with itself (relational-extension.md, 6). `some` has the same
 * combinations as its nested form, which nobody misreads. `pathOf` gives
 * `staff` and `self.staff` one name.
 */
export function checkCombinations({ at, name, domains, args: [body] }: Expression, pathOf: (expr: Expression) => string | undefined, notify: Notify): void {
    if (name === 'some') return;
    const groups = new Map<string, string[]>();
    for (const { type, values, names } of domains!) {
        const domain = type ? ': ' + type : pathOf(values!) ?? canonical(values!);
        groups.set(domain, [...groups.get(domain) ?? [], ...names.map(n => n.text)]);
    }
    const shared = [...groups.values()].filter(names => names.length > 1);
    if (!shared.length) return;
    // `a.badge = b.badge implies a = b` holds of any value paired with itself, so nothing is wrong with testing it.
    const apart = decided(body, name === 'all');
    const missing = shared.flatMap(names => names.flatMap((a, i) => names.slice(i + 1).filter(b => !apart.has(pair(a, b))).map(b => [a, b])));
    if (missing.length) {
        const names = [...new Set(missing.flat())], test = missing.map(p => p.join(' != ')).join(' and ');
        const advice = name === 'all' ? `To leave that out, write "${test} implies (…)".`
            : name === 'no' ? `To leave that out, write "${test} and (…)".` : 'That counts as a combination.';
        notify('hint', at, 'quantifier-includes-diagonal',
            `${names.slice(0, -1).join(', ')} and ${names.at(-1)} have the same domain, so "${name}" also tests a value paired with itself. ${advice}`, name === 'one' ? undefined : keptApart(at, name!, test));
        return;
    }
    const bound = [...groups.values()].flat();
    if (name !== 'one' || bound.length !== 2) return;
    const [a, b] = bound, rest = conjuncts(body).filter(c => exclusion(c) !== pair(a, b));
    const read = (names?: ReadonlyMap<string, string>) => rest.map(c => canonical(c, names)).sort().join();
    if (read() === read(new Map([[a, b], [b, a]]))) notify('hint', at, 'one-counts-ordered-pairs',
        `Exchanging ${a} and ${b} gives another combination that satisfies this, so "one" never holds. It counts ordered pairs.`);
}
