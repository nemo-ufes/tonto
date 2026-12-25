import { enumerate, type Notify } from './notices.js';
import { and, iff, implies, not, read, substitute, type Formula, type Variable } from './logic.js';
import { Propositions } from './propositions.js';
import type { Axiom, Rule, Theory } from './theory.js';
import type { Location } from './syntax.js';

/** What a finding says of one of the statements that it rests on. Whoever knows the taxonomy needs none about specialization. */
interface Cause { at?: Location; label?: string; isDefinitionOf?: string; form?: 'definition' | 'invariant' | 'constraint' }

const isConstraint = (name: string) => /^(unique|disjoint|acyclic) /.test(name);

function causeOf(part: Axiom | Rule): Cause {
    const { at } = part;
    if (!('code' in part)) return { at, form: 'definition', label: `the definition of ${String(part.head)}`, isDefinitionOf: String(part.head) };
    const { code, name } = part;
    switch (code) {
        case 'specialization': case 'nature': return {};
        case 'invariant-violated': return isConstraint(name) ? { at, form: 'constraint', label: `the constraint "${name}"` }
            : { at, form: 'invariant', label: name.startsWith('Invariant "') ? 'the i' + name.slice(1) : `the invariant ${name}` };
        case 'membership-contradicts-definition': return { at, form: 'definition', label: `the definition of ${name}`, isDefinitionOf: name };
        case 'disjointness-violated': return { at, label: `the disjoint set ${name}` };
        case 'coverage-violated': return { at, label: `the complete set ${name}` };
        case 'multiplicity-violated': return { at, label: `the multiplicity ${name.slice(name.lastIndexOf(' ') + 1)} of ${name.slice(0, name.lastIndexOf(' '))}` };
        case 'incompatible-classifications': return { at, label: `the nature of ${name}` };
        default: return { at, label: `what is declared of ${name}` };
    }
}

/**
 * Looks for types that the axioms leave without any possible instance
 * (relational-extension.md, section 10.1). Each axiom about every instance of
 * a type is read of one and the same individual, so what excludes an instance
 * is found if it concerns that individual alone. It then excludes an instance
 * in every state. What takes a second individual or a calculation is not
 * found, and nothing is said.
 */
export class Emptiness {
    private readonly x: Variable;
    private readonly known = new Propositions();
    private readonly causes: Cause[] = [];
    /** Each empty type, with the axioms that make it so unless it follows from another. */
    private readonly empty = new Map<string, number[] | undefined>();

    constructor(private readonly theory: Theory, private readonly isOwn: (at: Location) => boolean, private readonly notify: Notify) {
        this.x = { id: -1, name: 'x', kind: 'entity' };
        const { rules, typing, checks, kinds } = theory;
        for (const rule of rules) if (typeof rule.head === 'string') {
            const [v] = rule.variables;
            this.state(iff({ op: 'instance', of: read(v), type: rule.head }, and(rule.domain, rule.condition)), rule, v);
        }
        for (const axiom of [...typing, ...checks]) this.read(axiom);
        const pairs = kinds.flatMap((a, i) => kinds.slice(i + 1).map(b => not(and(this.is(a), this.is(b)))));
        this.causes[this.known.state(and(...pairs))] = { label: 'the rule that nothing has two ultimate sortals' };
        this.search();
        this.report();
    }

    private is(type: string): Formula {
        return { op: 'instance', of: read(this.x), type };
    }

    private state(f: Formula, part: Axiom | Rule, about?: Variable): void {
        this.causes[this.known.state(about ? substitute(f, about, read(this.x)) : f)] = causeOf(part);
    }

    private read(axiom: Axiom): void {
        const { variables: [v, ...others], domain, condition } = axiom;
        if (others.length) return;
        if (v) {
            if (v.kind === 'entity') this.state(implies(domain, condition), axiom, v);
            return;
        }
        this.state(condition, axiom);
        // What holds of everything holds of this individual.
        for (const f of condition.op === 'and' ? condition.args : [condition]) {
            if (f.op === 'all' && f.variable.kind === 'entity') this.state(implies(...f.args), axiom, f.variable);
            else if (f.op === 'not' && f.arg.op === 'some' && f.arg.variable.kind === 'entity') this.state(not(f.arg.body), axiom, f.arg.variable);
        }
    }

    private search(): void {
        const { schema } = this.theory, possible = new Set<string>();
        const types = [...schema.classes.keys()].sort((a, b) => schema.lineage.get(a)!.size - schema.lineage.get(b)!.size);
        // Those of the axioms are given up first. Where the declarations suffice, no axiom is to blame.
        const order = this.causes.map((_, i) => i).sort((a, b) => Number(this.isAxiom(b)) - Number(this.isAxiom(a)));
        for (const type of types) {
            if (possible.has(type)) continue;
            if ([...schema.lineage.get(type)!].some(t => this.empty.has(t))) {
                this.empty.set(type, undefined);
                continue;
            }
            const answer = this.known.ask(this.is(type));
            if (!answer) continue;
            if ('holds' in answer) for (const other of types) if (answer.holds(this.is(other))) possible.add(other);
            if ('because' in answer) this.empty.set(type, this.known.least(this.is(type), order.filter(i => answer.because.has(i))));
        }
    }

    private isAxiom(cause: number): boolean {
        const { at } = this.causes[cause];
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
        const groups = new Map<string, { types: string[]; causes: Cause[] }>();
        for (const [type, needed] of this.empty) {
            if (!needed?.some(i => this.isAxiom(i))) continue;
            const causes = needed.filter(i => this.causes[i].label).sort((a, b) => Number(this.isAxiom(b)) - Number(this.isAxiom(a)) || a - b), key = causes.join(' ');
            if (!groups.has(key)) groups.set(key, { types: [], causes: causes.map(i => this.causes[i]) });
            groups.get(key)!.types.push(type);
        }
        const messages = new Map<string, { at: Location; text: string[] }>();
        for (const { types, causes: [first, ...others] } of groups.values()) {
            const at = first.at!, key = [at.source, at.line, at.column].join(' ');
            const own = first.isDefinitionOf === undefined ? `This ${first.form}` : types.length === 1 && types[0] === first.isDefinitionOf ? 'Its definition' : `This definition of ${first.isDefinitionOf}`;
            const labels = [...new Set(others.map(({ label, at: place, form }) => label + (form && place?.source === at.source && place.line !== at.line ? ` in line ${place.line}` : '')))];
            if (!messages.has(key)) messages.set(key, { at, text: [] });
            messages.get(key)!.text.push(`${enumerate(types)} can have no instances. ${own} excludes them${labels.length ? `, together with ${enumerate(labels)}` : ''}.`, ...this.following(types));
        }
        for (const { at, text } of messages.values()) this.notify('warning', at, 'type-always-empty', text.join(' '));
    }
}
