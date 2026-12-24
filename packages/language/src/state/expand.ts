import { navigation, type Schema } from './schema.js';
import { fail, type Auxiliary, type Definition, type Expression, type Location } from './syntax.js';

export function atom(at: Location, name: string): Expression {
    return { at, op: 'atom', name, args: [] };
}

export const named = (e: Expression, name: string) => e.op === 'atom' && e.name === name;

/** Whether a generated name occurs, which nothing else can have. */
export const mentions = ({ name, args, domains = [] }: Expression, fresh: string): boolean =>
    name === fresh || args.some(e => mentions(e, fresh)) || domains.some(d => d.values && mentions(d.values, fresh));

const generated = ' endpoint ';

export const isFresh = (name: string) => name.startsWith(generated);

interface Environment {
    variables: Map<string, Expression>;
    helpers: Map<string, { auxiliary: Auxiliary; environment: Environment }>;
    receiver?: { type: string; value: Expression };
}

/** Rewrites a definition without its auxiliaries and with every receiver written out. */
export class Expander {
    private counter = 0;
    readonly helpers = new Set<string>();

    constructor(protected readonly schema: Schema) {}

    // Generated names cannot be captured by a user binding. In particular
    // the relation parameters may have the same spelling as a helper's.
    fresh(): string { return generated + this.counter++; }

    body(def: Definition, variables: Map<string, Expression>): Expression {
        const document: Environment = { variables: new Map(), helpers: new Map() };
        for (const auxiliary of def.helpers?.document ?? []) {
            document.helpers.set(auxiliary.name, { auxiliary, environment: document });
        }
        const owner = def.kind === 'type' ? def.name : def.kind === 'relation' ? this.participant(def) : def.owner;
        const self = variables.get('self');
        const block: Environment = { variables: new Map(), helpers: new Map(document.helpers),
            receiver: owner && self ? { type: owner, value: self } : undefined };
        for (const auxiliary of def.helpers?.block?.auxiliaries ?? []) {
            block.helpers.set(auxiliary.name, { auxiliary, environment: block });
        }
        return this.expand(def.body, { ...block, variables }, []);
    }

    /** The type at the end that `self` stands for, whichever block or none holds the definition. */
    private participant(def: Definition): string | undefined {
        const slot = this.schema.relations.find(s => s.predicate === def);
        return def.parameter === 'self' ? slot?.owner : slot?.target;
    }

    private expand(expr: Expression, env: Environment, stack: Auxiliary[]): Expression {
        const { at, op, name, args, domains, parameters } = expr;
        // A qualified name denotes a declaration, whatever else has its last part.
        if (op === 'atom' && expr.namespace) return expr;
        if (op === 'let' || op === 'let iff') {
            const auxiliary = { at, name: name!, parameters, formula: op === 'let iff', body: args[0] };
            const helpers = new Map(env.helpers).set(name!, { auxiliary, environment: env });
            return this.expand(args[1], { ...env, helpers }, stack);
        }
        const variables = new Map(env.variables);
        const ranges = domains?.map(d => {
            const values = d.values && this.expand(d.values, { ...env, variables }, stack);
            const names = d.names.map(n => {
                const text = this.fresh();
                variables.set(n.text, atom(n, text));
                return { ...n, text };
            });
            return { ...d, names, values };
        });
        const parts = args.map(a => this.expand(a, { ...env, variables }, stack));
        const binding = variables.get(name!);
        if (op === 'atom' && binding) return binding;
        const helper = name && env.helpers.get(name);
        if (helper && (op === 'atom' || op === 'predicate')) {
            const { auxiliary, environment } = helper;
            if (stack.includes(auxiliary)) fail(at, 'definition-cycle', `Circular "let" through ${name}.`);
            this.helpers.add(auxiliary.name);
            const params = auxiliary.parameters ?? [];
            if (params.length !== parts.length) fail(at, 'auxiliary-arity-mismatch', `Expected ${params.length} arguments for ${name}.`);
            const bindings = new Map(environment.variables);
            params.forEach((p, i) => bindings.set(p.name.text, parts[i]));
            return this.expand(auxiliary.body, { ...environment, variables: bindings }, [...stack, auxiliary]);
        }
        if (op === 'atom' && env.receiver) {
            const { value, type } = env.receiver;
            if (name === 'self') return value;
            const lineage = this.schema.lineage.get(type)!;
            if (navigation.includes(name!) || this.schema.slots.some(s => s.name === name && lineage.has(s.owner))) {
                return { at, op: '.', name, args: [value] };
            }
        }
        if (op === 'filter' && helper) {
            const text = this.fresh(), element = atom(at, text);
            const test = this.expand({ at, op: 'predicate', name, args: [element] }, env, stack);
            return { at, op: 'comprehension', domains: [{ at, names: [{ ...at, text }], values: parts[0] }], args: [test] };
        }
        // With two arguments it is the name of a relation (relational-extension.md, 3.5).
        const target = (op === 'predicate' && args.length === 1 || op === 'filter') && binding?.op === 'atom' ? binding.name : name;
        return { ...expr, name: target, domains: ranges, args: parts };
    }
}
