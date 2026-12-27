import { settlingEventSide } from '../validation/relation-nature-checks.js';
import { isRigid } from '../validation/stereotype-model.js';
import type { Relation } from '../generated/ast.js';
import { classifiesOnly } from '../utils/nature-reasoning.js';
import { Change, type Analysis, type Context, type Read, type Value } from './analysis.js';
import { mentions } from './expand.js';
import type { Notify } from './notices.js';
import type { Schema, Slot } from './schema.js';
import type { Definition, Expression, Location, StateDiagnostic } from './syntax.js';

/** What the pairs of a relation wait for before they stay, if they do: the type of the event, or of what depends on the past. */
export function lastingAfter(relation: Relation): 'source' | 'target' | undefined {
    return relation.stereotype === 'historicalDependence' ? 'source' : settlingEventSide(relation);
}

/** Something that holds where a requirement applies. */
interface Premise {
    /** Whether it stays once it holds. */
    stays: boolean;
    /** The links to past events that it reads. */
    links: Slot[];
    /** The variables that it is about. */
    names: string[];
    /** The variables whose values exist because of it. */
    present: string[];
}

/** A type that something is required to be an instance of. */
interface Required { at: Location; type: string; subject: Expression }

/** `C.instances`, as a set to be in. */
const instancesOf = ({ op, name, closure, args }: Expression): string | undefined => op === '.' && name === 'instances' && !closure && args[0].op === 'atom' ? args[0].name : undefined;

/** `C(x)` in each of the ways to write it. */
function membershipIn({ at, op, name, args }: Expression): Required | undefined {
    if (op === 'predicate' && args.length === 1) return { at, type: name!, subject: args[0] };
    if (op !== 'in') return undefined;
    const type = instancesOf(args[1]);
    if (type) return { at, type, subject: args[0] };
    return args[0].op === 'atom' && args[1].op === '.' && args[1].name === 'types' && !args[1].closure ? { at, type: args[0].name!, subject: args[1].args[0] } : undefined;
}

/**
 * Invariants that take what happened for what is so. A link to a past event
 * stays, so whatever an invariant requires of whoever has one, it requires from
 * then on (relational-extension.md, 8.7). It also finds tests of a
 * type that a variable was introduced with, which are always true.
 */
export class Lasting {
    readonly errors: StateDiagnostic[] = [];

    constructor(private readonly schema: Schema, private readonly analysis: Analysis, private readonly notify: Notify) {
        for (const def of schema.invariants) {
            this.analysis.attempt(() => {
                const { body, context, self } = this.analysis.opened(def);
                this.walk(body, true, self ? [{ stays: this.stays(def.owner!), links: [], names: [self], present: [self] }] : [], context);
            });
        }
        for (const def of [...schema.invariants, ...schema.definitions.values()]) this.tests(def.body, new Map(def.kind === 'invariant' && def.owner ? [['self', def.owner]] : []));
        for (const { equation, predicate } of schema.slots) {
            if (equation) this.tests(equation.body, new Map(equation.owner ? [['self', equation.owner]] : []));
            if (predicate) this.tests(predicate.body, new Map());
        }
    }

    private stays(type: string): boolean {
        return this.analysis.membership(type).change !== Change.Mutable;
    }

    // What a formula requires, given what has to hold for it to say anything.

    private walk(expr: Expression, isTrue: boolean, premises: readonly Premise[], context: Context): void {
        const { op, name, args } = expr, [a, b] = args;
        const given = (...further: (readonly [Expression, boolean])[]) => [...premises, ...further.flatMap(([e, truth]) => this.assumed(e, truth, context))];
        const required = isTrue ? membershipIn(expr) : undefined;
        if (required) return this.check(required, premises, context);
        switch (op) {
            case 'not': return this.walk(a, !isTrue, premises, context);
            case 'and': case 'or': {
                // Only one of these has to hold, so each is required where the other one fails.
                const isEither = (op === 'or') === isTrue;
                this.walk(a, isTrue, isEither ? given([b, !isTrue]) : premises, context);
                return this.walk(b, isTrue, isEither ? given([a, !isTrue]) : premises, context);
            }
            case 'implies':
                this.walk(a, !isTrue, isTrue ? given([b, false]) : premises, context);
                return this.walk(b, isTrue, isTrue ? given([a, true]) : premises, context);
            case 'iff':
                if (!isTrue) return;
                this.walk(a, true, given([b, true]), context);
                return this.walk(b, true, given([a, true]), context);
            case 'subsets': {
                const type = isTrue ? instancesOf(b) : undefined;
                return type ? this.check({ at: expr.at, type, subject: a }, premises, context) : undefined;
            }
            // Of what only something has to satisfy, there is nobody to name.
            case 'quantifier': return isTrue && ['all', 'no'].includes(name!) || !isTrue && name === 'some' ? this.walk(a, isTrue && name === 'all', [...premises, ...this.domains(expr, context)], context) : undefined;
        }
    }

    private domains({ domains = [], at }: Expression, context: Context): Premise[] {
        return domains.map(({ type, values, names }) => {
            const reads: Read[] = [], { domain, element } = this.analysis.bind(type, values, at, { ...context, reads }), own = names.map(n => n.text);
            const about = values ? this.namesIn(values, context) : [];
            for (const n of own) context.variables.set(n, element);
            return { stays: type ? this.stays(type) : domain.change !== Change.Mutable, links: this.lasting(reads), names: [...own, ...about], present: type ? own : [] };
        });
    }

    /** What follows for each part if a formula is true, or false. */
    private assumed(expr: Expression, isTrue: boolean, context: Context): Premise[] {
        const { op, args } = expr;
        if (op === 'not') return this.assumed(args[0], !isTrue, context);
        // What is false of "no" is true of "some", and that can stay so.
        if (!isTrue && op === 'no') return this.assumed({ ...expr, op: 'some' }, true, context);
        if (!isTrue && op === 'quantifier' && expr.name === 'no') return this.assumed({ ...expr, name: 'some' }, true, context);
        if (op === (isTrue ? 'and' : 'or')) return args.flatMap(arg => this.assumed(arg, isTrue, context));
        if (op === 'implies' && !isTrue) return [...this.assumed(args[0], true, context), ...this.assumed(args[1], false, context)];
        const reads: Read[] = [], { change } = this.analysis.formula(expr, { ...context, reads }), tested = isTrue ? membershipIn(expr)?.subject : undefined;
        // Of what only grows, it can become true and does not become false again.
        return [{ stays: change === Change.Fixed || isTrue && change === Change.Growing, links: this.lasting(reads), names: this.namesIn(expr, context), present: tested?.op === 'atom' ? [tested.name!] : [] }];
    }

    private namesIn(expr: Expression, { variables }: Context): string[] {
        return [...variables.keys()].filter(name => mentions(expr, name));
    }

    private lasting(reads: readonly Read[]): Slot[] {
        return reads.flatMap(({ slot }) => slot?.relation && lastingAfter(slot.relation) ? [slot] : []);
    }

    private check({ at, type, subject }: Required, premises: readonly Premise[], context: Context): void {
        const found = this.schema.classes.get(type);
        if (!found || premises.some(p => !p.stays)) return;
        const reads: Read[] = [], value = this.analysis.value(subject, { ...context, reads }), variable = subject.op === 'atom' ? subject.name! : undefined;
        if (value.change === Change.Mutable) return;
        const [link] = [...this.lasting(reads), ...premises.flatMap(p => variable && p.names.includes(variable) ? p.links : [])];
        if (!link) return;
        const relation = link.relation!, label = `"${relation.name ?? link.name ?? link.inverse!.name}"`, side = settlingEventSide(relation);
        const holds = `${label} holds for good${side ? ` once the ${short(side === 'target' ? link.forward.target : link.forward.owner)} is over` : ', since it is about the past'}`;
        if (!this.stays(type)) {
            // Where the end has that type, the ontology requires as much, and that is reported there.
            if (this.isKnown(value, type)) return;
            const isRole = found.stereotype.startsWith('role');
            this.notify(isRole ? 'warning' : 'hint', at, 'past-event-requires-membership', `${holds}, but an instance of ${type} can cease to be one. ` +
                `This requires whoever has such a link to remain an instance of ${type} for as long as they exist. If they only had to be one at the time, say with dated events when they became one and ceased to be one. ` +
                (isRole ? `If nobody ceases to be one, make ${type} a ${found.stereotype.replace('role', 'historicalRole')}.` : `If nobody ever leaves ${type}, nothing is wrong.`));
        } else if (!(['events', 'types', 'abstract-individuals'] as const).some(nature => classifiesOnly(found, nature)) && !(variable && premises.some(p => p.present.includes(variable)))) {
            this.notify('hint', at, 'past-event-requires-existence', `${holds}, also when whoever has such a link ceases to exist, and then they are no instance of ${type}. ` +
                `This is false as soon as one of them has died, in a state or in a history. ${this.isKnown(value, type) && isRigid(found.stereotype) ? 'The type of the end already says what they were at the time.'
                    : `To speak only of those who exist, introduce them by their type, as in "all x: ${short(type)} | …".`}`);
        }
    }

    private isKnown({ types }: Value, type: string): boolean {
        return types.length > 0 && types.every(receiver => receiver.types.has(type));
    }

    // Tests of what is known.

    /** `types` has the type that each variable was introduced with. One that ranges over other values hides it. */
    private tests(expr: Expression, types: ReadonlyMap<string, string | undefined>): void {
        const { op, name, args, domains = [], parameters = [] } = expr, required = membershipIn(expr), own = required?.subject.op === 'atom' ? types.get(required.subject.name!) : undefined;
        if (required && own && this.schema.classes.has(required.type) && !types.has(required.type) && this.schema.lineageOf(own)?.has(required.type)) {
            const subject = required.subject.name!, said = own === required.type ? '' : `, and every ${short(own)} is an instance of ${required.type}`;
            this.notify('hint', required.at, 'membership-test-redundant', `${subject === 'self' ? `"self" is an instance of ${own} here` : `"${subject}" was introduced as an instance of ${own}`}${said}. This test is always true.`);
        }
        let known = types;
        for (const { type, values, names } of domains) {
            if (values) this.tests(values, known);
            known = new Map([...known, ...names.map(n => [n.text, type] as const)]);
        }
        if (op === 'let' || op === 'let iff') {
            this.tests(args[0], new Map([...known, ...parameters.map(p => [p.name.text, p.type] as const)]));
            return this.tests(args[1], new Map([...known, [name!, undefined]]));
        }
        for (const arg of args) this.tests(arg, known);
    }
}

const short = (type: string) => type.slice(type.lastIndexOf('.') + 1);
