import type { Schema } from './schema.js';
import type { Definition, Domain, Expression, Input, Parameter } from './syntax.js';

/** What a name can be where a domain stands: a variable, a `let`, or a member of what `self` is there. */
interface Surroundings { names: ReadonlySet<string>; owner?: string }

const and = ({ names, owner }: Surroundings, added: Iterable<string>): Surroundings => ({ names: new Set([...names, ...added]), owner });
const namesOf = (parameters: Parameter[] = []) => parameters.map(p => p.name.text);

/**
 * Decides what a name after `:` stands for. The text alone cannot tell:
 * `all p: staff` goes through the instances of a type called `staff`, or
 * through the values of an end. A type comes first. A name that is neither is
 * left as a type, since that is what most often is misspelled there.
 *
 * It is done once, before anything else reads a formula. From then on a domain
 * has a type or it has values, however its author introduced them.
 */
export class Ranges {
    constructor(private readonly schema: Schema) {}

    read(inputs: readonly Input[]): void {
        for (const { helpers, definitions, expectations } of inputs) {
            for (const { document, block } of helpers) {
                const known: Surroundings = { names: new Set([...document, ...block?.auxiliaries ?? []].map(a => a.name)), owner: block?.owner };
                for (const { parameters, body } of block?.auxiliaries ?? document) this.expression(body, and(known, namesOf(parameters)));
            }
            for (const def of [...definitions, ...expectations]) this.expression(def.body, this.around(def));
        }
    }

    private around(def: Definition): Surroundings {
        const { kind, name, owner, parameter, second, helpers } = def;
        const names = new Set([...helpers?.document ?? [], ...helpers?.block?.auxiliaries ?? []].map(a => a.name));
        for (const participant of [parameter, second]) if (participant && participant !== 'self') names.add(participant);
        return { names, owner: kind === 'type' ? name : kind === 'relation' ? this.schema.participant(def) : owner };
    }

    expression(expr: Expression, known: Surroundings = { names: new Set() }): Expression {
        const { op, name, args, domains = [], parameters } = expr;
        if (op === 'let' || op === 'let iff') {
            this.expression(args[0], and(known, namesOf(parameters)));
            this.expression(args[1], and(known, [name!]));
            return expr;
        }
        let inner = known;
        for (const domain of domains) {
            this.domain(domain, inner);
            inner = and(inner, domain.names.map(n => n.text));
        }
        for (const arg of args) this.expression(arg, inner);
        return expr;
    }

    private domain(domain: Domain, known: Surroundings): void {
        const { path } = domain;
        delete domain.path;
        if (path && this.isPath(domain, path, known)) {
            domain.values = path;
            delete domain.type;
            delete domain.typeAt;
        }
        if (domain.values) this.expression(domain.values, known);
    }

    private isPath({ type, typeAt }: Domain, path: Expression, { names, owner }: Surroundings): boolean {
        if (this.schema.namesType(typeAt!, type!)) return false;
        let head = path;
        while (head.op === '.') [head] = head.args;
        const { name, namespace } = head, isAlone = head === path;
        if (!namespace && (name === 'self' || names.has(name!) || this.schema.observer?.lost?.has(name!))) return true;
        if (!namespace && owner && this.schema.isMember(typeAt!, this.schema.lineage.get(owner) ?? new Set(), name!)) return true;
        // `Person.instances`, or an individual. A literal alone has no type that would say which one it is.
        return this.schema.isDeclared(head.at, name!) || !isAlone && this.schema.namesType(head.at, name!);
    }
}
