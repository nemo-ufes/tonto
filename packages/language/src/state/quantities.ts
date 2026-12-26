import type { Kind } from './expressions.js';
import { freeIn, walk, type Formula, type Term, type Variable } from './logic.js';
import { calculate } from './numbers.js';
import type { Schema, Slot } from './schema.js';
import { Untranslatable } from './symbols.js';

export const kindOfTerm = (term: Term): Kind => term.op === 'variable' ? term.variable.kind : term.op === 'value' ? term.kind : term.op === 'entity' ? 'entity' : 'number';

/**
 * Which numbers an ontology calculates with. An attribute, and every variable
 * for its values, that is only ever compared can be a point in an order. Only
 * the others need a language's own numbers.
 */
export class Quantities {
    private readonly parents = new Map<string, string>();
    private readonly calculated = new Set<string>();

    constructor(private readonly schema: Schema, private readonly formulas: readonly Formula[]) {
        for (const f of formulas) for (const part of walk(f)) {
            if (part.op === 'link' && part.slot.kind === 'number') this.join({ slot: part.slot }, part.right);
            if (part.op === 'arithmetic') for (const t of part.args) for (const v of freeIn(t)) if (v.kind === 'number') this.calculated.add(this.of(v));
            if (part.op === 'sum') this.calculated.add(this.of(part.amount));
            if (part.op !== 'compare' || kindOfTerm(part.left) !== 'number') continue;
            const [a, b] = [part.left, part.right];
            if (a.op === 'variable') this.join(a.variable, b);
            else if (b.op === 'variable') this.join(b.variable, a);
        }
    }

    private of(part: { slot: Slot } | Variable): string {
        let key = 'slot' in part ? `slot ${this.schema.slots.indexOf(part.slot.forward)}` : `variable ${part.id}`;
        while (this.parents.has(key)) key = this.parents.get(key)!;
        return key;
    }

    private join(part: { slot: Slot } | Variable, term: Term): void {
        const own = this.of(part);
        if (term.op === 'arithmetic' || term.op === 'count' || term.op === 'sum') this.calculated.add(own);
        if (term.op !== 'variable') return;
        const other = this.of(term.variable);
        if (own === other) return;
        this.parents.set(other, own);
        if (this.calculated.has(other)) this.calculated.add(own);
    }

    isCalculated(part: { slot: Slot } | Variable): boolean {
        return this.calculated.has(this.of(part));
    }

    /** The numbers that are calculated with, and those that a calculated one is compared with. */
    constants(): string[] {
        const found: string[] = [], isCalculated = (t: Term) => t.op === 'arithmetic' || t.op === 'sum' || t.op === 'variable' && this.isCalculated(t.variable);
        const add = (...terms: Term[]) => { for (const t of terms) if (t.op === 'value') found.push(t.text); };
        for (const f of this.formulas) for (const part of walk(f)) {
            if (part.op === 'arithmetic') add(...part.args);
            if (part.op === 'compare' && [part.left, part.right].some(isCalculated)) add(part.left, part.right);
            if (part.op === 'link' && part.slot.kind === 'number' && this.isCalculated({ slot: part.slot })) add(part.right);
        }
        for (const slot of this.schema.slots) if (slot.kind === 'number' && !slot.relation && this.isCalculated({ slot })) for (const values of slot.data.values()) found.push(...values);
        return found;
    }

    /**
     * The result of every calculation that a state can lead to, from the
     * numbers that it gives. A definition takes further what others gave, so
     * the rounds end after as many as there can be definitions in a row.
     */
    results(most: number, rounds: number): Results {
        const values = new Map<string, Set<string>>(), results = new Results(), counts = Array.from({ length: most + 1 }, (_, i) => String(i));
        const at = (part: { slot: Slot } | Variable): Set<string> => {
            const key = this.of(part);
            if (!values.has(key)) values.set(key, new Set());
            return values.get(key)!;
        };
        for (const slot of this.schema.slots) if (slot.kind === 'number' && !slot.relation) for (const given of slot.data.values()) for (const value of given) at({ slot }).add(value);
        const of = (term: Term): Iterable<string> => term.op === 'variable' ? at(term.variable) : term.op === 'value' ? [term.text] : term.op === 'count' ? counts
            : term.op === 'arithmetic' ? results.of(term.operator, [...of(term.args[0])], [...of(term.args[1])]) : [];
        const formulas = this.formulas.flatMap(f => [...walk(f)]);
        try {
            for (let round = 0, before = -1; round <= rounds; round++) {
                for (const part of formulas) {
                    if (part.op === 'arithmetic') of(part);
                    if (part.op === 'link' && part.slot.kind === 'number' && part.right.op !== 'variable') for (const value of of(part.right)) at({ slot: part.slot }).add(value);
                    if (part.op !== 'compare' || part.operator !== '=' || kindOfTerm(part.left) !== 'number') continue;
                    for (const [a, b] of [[part.left, part.right], [part.right, part.left]]) if (a.op === 'variable' && b.op !== 'variable') for (const value of of(b)) at(a.variable).add(value);
                }
                const size = [...values.values()].reduce((sum, set) => sum + set.size, results.size);
                if (size === before) break;
                before = size;
            }
        } catch (error) {
            if (!(error instanceof Untranslatable)) throw error;
            results.tooMany = error.message;
        }
        return results;
    }
}

/** What some calculations come to, for a language in which a number is no more than a name. */
export class Results {
    readonly tables = new Map<string, Map<string, readonly [string, string, string]>>();
    size = 0;
    /** Set if they could not all be listed. */
    tooMany?: string;

    of(operator: string, left: readonly string[], right: readonly string[]): Set<string> {
        const table = this.tables.get(operator) ?? new Map<string, readonly [string, string, string]>(), found = new Set<string>();
        this.tables.set(operator, table);
        for (const a of left) for (const b of right) {
            const known = table.get(`${a} ${b}`), result = known ? known[2] : calculate(operator, a, b);
            if (result === undefined) continue;
            found.add(result);
            if (known) continue;
            table.set(`${a} ${b}`, [a, b, result]);
            if (++this.size > 5000) throw new Untranslatable('it calculates with more numbers than can be listed');
        }
        return found;
    }
}
