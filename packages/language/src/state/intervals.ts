/** How many values an expression can have (relational-extension.md, 8.4.1). The bounds are safe and need not be attainable. */
export interface Bounds { lower: number; upper: number }

export const single: Bounds = { lower: 1, upper: 1 };

/** Nothing times anything is nothing, also where the other factor is unbounded. */
const times = (a: number, b: number) => a && b ? a * b : 0;

/** Two receivers can share what a step leads to, so the lower bounds do not multiply. */
export function stepped(source: Bounds, step: Bounds, closure?: '+' | '*'): Bounds {
    const lower = source.lower && step.lower;
    // The start is among what `*` reaches, if there is one.
    return { lower: closure === '*' ? Math.max(source.lower && 1, lower) : lower, upper: closure ? Infinity : times(source.upper, step.upper) };
}

/** A union, and a set of listed values. Some of them can be the same. */
export const united = (parts: readonly Bounds[]): Bounds =>
    ({ lower: Math.max(0, ...parts.map(p => p.lower)), upper: parts.reduce((sum, p) => sum + p.upper, 0) });

export const defaulted = (left: Bounds, right: Bounds): Bounds =>
    ({ lower: left.lower || Math.min(1, right.lower), upper: Math.max(left.upper, right.upper) });
