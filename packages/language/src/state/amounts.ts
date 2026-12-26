import { walk, type Formula } from './logic.js';
import { calculate, compareNumbers, fractionOf } from './numbers.js';
import type { Theory } from './theory.js';

/** How many numbers each search has where the axioms calculate. A few are enough for most, and each operation has a table with every pair of them. */
const LENGTHS = [8, 16];

/**
 * Lists of numbers with which a calculation in the axioms can come to
 * different results, the shorter one first: those that the axioms mention,
 * small whole ones, what lies next to the first, and what the operations of
 * the axioms make of all these. That is a guess. Other numbers can be needed,
 * so finding nothing with these says nothing.
 */
export function amountsFor(theory: Theory): string[][] {
    const { schema, rules, typing, checks, conjectures } = theory, found = new Set<string>(), operators = new Set<string>();
    const formulas: Formula[] = [...rules, ...typing, ...checks, ...conjectures].flatMap(({ domain, condition }) => [domain, condition]);
    for (const f of formulas) for (const part of walk(f)) {
        if (part.op === 'arithmetic') operators.add(part.operator);
        if (part.op === 'sum') operators.add('+');
        if (part.op === 'value' && part.kind === 'number') found.add(calculate('+', part.text, '0')!);
    }
    for (const slot of schema.slots) if (slot.kind === 'number') for (const values of slot.data.values()) for (const value of values) found.add(calculate('+', value, '0')!);

    const given = [...found];
    for (const small of ['0', '1', '2', '-1', '3', '4', '-2']) found.add(small);
    for (const value of given) {
        const [top, bottom] = fractionOf(value);
        // A tenth of something is a whole number if there are ten of it.
        for (const near of bottom === 1n ? [calculate('-', value, '1')!, calculate('+', value, '1')!] : [String(bottom), String(top)]) found.add(near);
    }
    const size = (value: string) => { const [top, bottom] = fractionOf(value); return Number(top < 0n ? -top * 2n : top) + Number(bottom) * 5; };
    const results = [...operators].flatMap(op => [...found].flatMap(a => [...found].map(b => calculate(op, a, b)))).filter(value => value !== undefined);
    for (const value of [...new Set(results)].sort((a, b) => size(a) - size(b))) found.add(value);
    return LENGTHS.map(length => [...found].slice(0, Math.max(length, given.length)).sort(compareNumbers));
}
