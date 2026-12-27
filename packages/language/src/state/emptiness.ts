import { labelsOf, type Cause } from './causes.js';
import type { Individual } from './individual.js';
import { enumerate, type Notify } from './notices.js';
import type { Theory } from './theory.js';
import type { Location } from './syntax.js';

/**
 * Looks for types that the axioms leave without any possible instance
 * (relational-extension.md, section 10.1). What excludes an instance
 * is found if it concerns that individual alone. It then excludes an instance
 * in every state. What takes a second individual or a calculation is not
 * found, and nothing is said.
 */
export class Emptiness {
    private readonly theory: Theory;
    /** Each empty type, with the axioms that make it so unless it follows from another. */
    private readonly empty = new Map<string, number[] | undefined>();

    constructor(private readonly individual: Individual, private readonly isOwn: (at: Location) => boolean, private readonly notify: Notify) {
        this.theory = individual.theory;
        this.search();
        this.report();
    }

    /** The types that something reported here excludes, those below them among them. */
    get reported(): string[] {
        return [...this.empty.keys()].filter(type => [...this.theory.schema.lineage.get(type)!].some(t => this.empty.get(t)?.some(i => this.isAxiom(i))));
    }

    /** Every type that can have no instance, whatever makes it so. */
    get found(): ReadonlySet<string> {
        return new Set(this.empty.keys());
    }

    private search(): void {
        const { theory: { schema }, individual: { known, causes } } = this, possible = new Set<string>();
        const types = [...schema.classes.keys()].sort((a, b) => schema.lineage.get(a)!.size - schema.lineage.get(b)!.size);
        // Those of the axioms are given up first. Where the declarations suffice, no axiom is to blame.
        const order = causes.map((_, i) => i).sort((a, b) => Number(this.isAxiom(b)) - Number(this.isAxiom(a)));
        for (const type of types) {
            if (possible.has(type)) continue;
            if ([...schema.lineage.get(type)!].some(t => this.empty.has(t))) {
                this.empty.set(type, undefined);
                continue;
            }
            const answer = known.ask(this.individual.is(type));
            if (!answer) continue;
            if ('holds' in answer) for (const other of types) if (answer.holds(this.individual.is(other))) possible.add(other);
            if ('because' in answer) this.empty.set(type, known.least(this.individual.is(type), order.filter(i => answer.because.has(i))));
        }
    }

    private isAxiom(cause: number): boolean {
        const { at } = this.individual.causes[cause];
        return !!at && this.isOwn(at);
    }

    /** The types whose instances each need one of an empty type. */
    private following(roots: readonly string[]): string[] {
        const { schema } = this.theory, isBelow = (type: string, of: Iterable<string>) => [...of].some(t => schema.lineage.get(type)?.has(t));
        const gone = new Set(roots), found: string[] = [];
        for (let isNew = true; isNew;) {
            isNew = false;
            for (const slot of schema.slots) {
                if (!slot.relation || !slot.bounds.lower || !schema.classes.has(slot.owner) || !isBelow(slot.target, gone) || isBelow(slot.owner, gone)) continue;
                gone.add(slot.owner);
                found.push(`${slot.owner} then has none either, since each needs an instance of ${slot.target}.`);
                isNew = true;
            }
        }
        return found.length > 3 ? [...found.slice(0, 2), `The same follows for ${found.length - 2} more types.`] : found;
    }

    private report(): void {
        const groups = new Map<string, { types: string[]; causes: Cause[] }>(), { causes: all } = this.individual;
        for (const [type, needed] of this.empty) {
            if (!needed?.some(i => this.isAxiom(i))) continue;
            const causes = needed.filter(i => all[i].label).sort((a, b) => Number(this.isAxiom(b)) - Number(this.isAxiom(a)) || a - b), key = causes.join(' ');
            if (!groups.has(key)) groups.set(key, { types: [], causes: causes.map(i => all[i]) });
            groups.get(key)!.types.push(type);
        }
        const messages = new Map<string, { at: Location; text: string[] }>();
        for (const { types, causes: [first, ...others] } of groups.values()) {
            const at = first.at!, key = [at.source, at.line, at.column].join(' ');
            const own = first.isDefinitionOf === undefined ? `This ${first.form}` : types.length === 1 && types[0] === first.isDefinitionOf ? 'Its definition' : `This definition of ${first.isDefinitionOf}`;
            const labels = labelsOf(others, at);
            if (!messages.has(key)) messages.set(key, { at, text: [] });
            messages.get(key)!.text.push(`${enumerate(types)} can have no instances. ${own} excludes them${labels.length ? `, together with ${enumerate(labels)}` : ''}.`, ...this.following(types));
        }
        for (const { at, text } of messages.values()) this.notify('warning', at, 'type-always-empty', `${text.join(' ')} Scope: standalone states.`);
    }
}
