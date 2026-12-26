import { causeOf, ONE_SORTAL, type Cause } from './causes.js';
import { and, conjuncts, iff, implies, not, read, substitute, type Formula, type Variable } from './logic.js';
import { Propositions } from './propositions.js';
import type { Axiom, Rule, Theory } from './theory.js';

/**
 * What the axioms say of one and the same individual, whichever it is. What
 * they say of every instance of a type is read of that individual alone, and
 * what takes a second one is left out. A conclusion therefore holds in every
 * state, and one that needs more than this is not found.
 */
export class Individual {
    readonly known = new Propositions();
    /** The cause of each statement, by its number. */
    readonly causes: Cause[] = [];
    private readonly x: Variable = { id: -1, name: 'x', kind: 'entity' };
    private readonly numbers = new Map<Axiom, number[]>();

    constructor(readonly theory: Theory) {
        const { rules, typing, checks, kinds } = theory;
        for (const rule of rules) if (typeof rule.head === 'string') {
            const [v] = rule.variables;
            this.state(substitute(iff({ op: 'instance', of: read(v), type: rule.head }, and(rule.domain, rule.condition)), v, read(this.x)), rule);
        }
        for (const axiom of [...typing, ...checks]) this.numbers.set(axiom, this.readings(axiom).map(f => this.state(f, axiom)));
        this.causes[this.known.state({ exclusive: kinds.map(type => this.is(type)) })] = ONE_SORTAL;
    }

    /** That it is an instance of a type. */
    is(type: string): Formula {
        return { op: 'instance', of: read(this.x), type };
    }

    /** The numbers of the statements that an axiom was read as. */
    statementsOf(axiom: Axiom): readonly number[] {
        return this.numbers.get(axiom) ?? [];
    }

    private state(f: Formula, part: Axiom | Rule): number {
        const number = this.known.state(f);
        this.causes[number] = causeOf(part);
        return number;
    }

    private readings(axiom: Axiom): Formula[] {
        const { variables, domain, condition } = axiom, claim = this.claimOf(axiom);
        if (!claim) return [];
        // That nothing reaches itself through several relations together excludes that it does through one of them, in either direction.
        if (domain.op === 'reach') return [claim, ...domain.slots.flatMap(slot => [slot, slot.inverse!]).map(slot => substitute(implies({ ...domain, slots: [slot] }, condition), variables[0], read(this.x)))];
        // As a whole it is the same as where another axiom has it as a part.
        return variables.length ? [claim] : [condition, ...conjuncts(condition).flatMap(f => this.ofEach(f) ?? [])];
    }

    /** What is true of this individual, whichever it is, if and only if the axiom holds. Nothing if the axiom is about more than one. */
    claimOf({ variables: [v, ...others], domain, condition }: Axiom): Formula | undefined {
        if (others.length || v && v.kind !== 'entity') return undefined;
        return v ? substitute(implies(domain, condition), v, read(this.x)) : and(...conjuncts(condition).map(f => this.ofEach(f) ?? f));
    }

    /** What a formula about everything says of this individual. */
    private ofEach(f: Formula): Formula | undefined {
        if (f.op === 'all' && f.variable.kind === 'entity') return substitute(implies(...f.args), f.variable, read(this.x));
        return f.op === 'not' && f.arg.op === 'some' && f.arg.variable.kind === 'entity' ? substitute(not(f.arg.body), f.arg.variable, read(this.x)) : undefined;
    }
}
