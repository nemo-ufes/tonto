import type { Schema, Slot } from './schema.js';
import { fail, type Auxiliary, type Definition, type Expression, type Location } from './syntax.js';

// Compile the independent witness test of §8.3.1 to ordinary expressions.
// No unguarded tuple enters a relation table. The original definitions
// still run, including the endpoint tests that this proof can set aside.
function atom(at: Location, name: string): Expression {
    return { at, op: 'atom', name, args: [] };
}

function combine(op: string, terms: Expression[]): Expression {
    return terms.reduce((left, right) => ({ at: left.at, op, args: [left, right] }));
}

function split(expr: Expression, op: string): Expression[] {
    return expr.op === op ? expr.args.flatMap(e => split(e, op)) : [expr];
}

const named = (e: Expression, name: string) => e.op === 'atom' && e.name === name;

// Compare the same test on the candidate, independent of local binder
// spellings. The expansion has already resolved parameters and implicit self.
function shape(expr: Expression, bound = new Map<string, number>()): unknown {
    const { op, name, closure, args, domains } = expr;
    const names = new Map(bound);
    const ranges = domains?.map(d => {
        const range = d.type ?? shape(d.values!, names);
        for (const n of d.names) names.set(n.text, names.size);
        return [d.names.length, range];
    });
    return [op, op === '.' ? name : bound.get(name!) ?? name, closure, ranges, args.map(a => shape(a, names))];
}

interface Environment {
    variables: Map<string, Expression>;
    helpers: Map<string, { auxiliary: Auxiliary; environment: Environment }>;
    receiver?: { type: string; value: Expression };
}

export interface EndpointPlan {
    test: Expression;
    expanded: string[];
}

class Proof {
    private counter = 0;
    private readonly candidate: Expression;
    private alternative?: Expression;
    private readonly helpers = new Set<string>();

    constructor(private readonly schema: Schema, private readonly role: Definition) {
        this.candidate = atom(role.at, role.parameter ?? 'self');
    }

    // Generated names cannot be captured by a user binding. In particular
    // the relation parameters may have the same spelling as a helper's.
    private fresh(): string { return ' endpoint ' + this.counter++; }

    private body(def: Definition, variables: Map<string, Expression>): Expression {
        const document: Environment = { variables: new Map(), helpers: new Map() };
        for (const auxiliary of def.helpers?.document ?? []) {
            document.helpers.set(auxiliary.name, { auxiliary, environment: document });
        }
        const owner = def.kind === 'type' ? def.name : def.owner;
        const self = variables.get('self');
        const block: Environment = { variables: new Map(), helpers: new Map(document.helpers),
            receiver: owner && self ? { type: owner, value: self } : undefined };
        for (const auxiliary of def.helpers?.block?.auxiliaries ?? []) {
            block.helpers.set(auxiliary.name, { auxiliary, environment: block });
        }
        return this.expand(def.body, { ...block, variables }, []);
    }

    private expand(expr: Expression, env: Environment, stack: Auxiliary[]): Expression {
        const { at, op, name, args, domains, parameters } = expr;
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
            if (this.schema.slots.some(s => s.name === name && lineage.has(s.owner))) {
                return { at, op: '.', name, args: [value] };
            }
        }
        if (op === 'filter' && helper) {
            const text = this.fresh(), element = atom(at, text);
            const test = this.expand({ at, op: 'predicate', name, args: [element] }, env, stack);
            return { at, op: 'comprehension', domains: [{ at, names: [{ ...at, text }], values: parts[0] }], args: [test] };
        }
        const target = binding && (op === 'predicate' || op === 'filter') && binding.op === 'atom' ? binding.name : name;
        return { ...expr, name: target, domains: ranges, args: parts };
    }

    // Recognize either navigation from the candidate or an application
    // quantified over the full opposite domain, in either orientation.
    private association(term: Expression): Slot | undefined {
        const [read] = term.args;
        if (term.op === 'some' && read.op === '.' && !read.closure && named(read.args[0], this.candidate.name!)) {
            return this.schema.slots.find(s => s.owner === this.role.name && s.name === read.name)?.inverse;
        }
        if (term.op !== 'quantifier' || term.name !== 'some' || term.domains?.length !== 1 ||
            read.op !== 'predicate' || read.args.length !== 2) return;
        const [{ type, names, values }] = term.domains;
        const domain = type ?? (values?.op === '.' && values.name === 'instances' && !values.closure &&
            values.args[0].op === 'atom' ? values.args[0].name : undefined);
        if (names.length !== 1 || !domain) return;
        const [a, b] = read.args;
        const slot = this.schema.association(read.at, read.name!);
        const end = named(a, names[0].text) && named(b, this.candidate.name!) ? slot :
            named(b, names[0].text) && named(a, this.candidate.name!) ? slot.inverse : undefined;
        if (end?.owner === domain && end.target === this.role.name) return end;
    }

    plan(): EndpointPlan | undefined {
        const role = this.role;
        const body = this.body(role, new Map([[this.candidate.name!, this.candidate]]));
        const terms = body.op === 'or' ? body.args : [body];
        for (const term of terms) {
            const end = this.association(term);
            if (!end || !(end.forward.predicate || end.forward.cover || end.forward.material)) continue;
            this.alternative = terms.find(t => t !== term);
            const witness = this.via(end, []);
            const test = this.alternative ? combine('or', [this.alternative, witness]) : witness;
            return { test, expanded: [...this.helpers] };
        }
    }

    private reject(at: Location, reason: string): never {
        const via = this.helpers.size ? ' through ' + [...this.helpers].join(', ') : '';
        fail(at, 'definition-cycle', `${this.role.name}${via}: ${reason}`);
    }

    private via(end: Slot, stack: Slot[], prefix?: Expression): Expression {
        const forward = end.forward, def = forward.predicate, at = def?.at ?? this.role.at;
        const chain = [...stack, forward];
        if (stack.includes(forward)) this.reject(at, `Circular association path ${chain.map(s => s.relation!.name).join(' → ')}.`);
        if (end.target !== this.role.name) this.reject(at, 'The path changes the guarded endpoint.');
        if (forward.cover) {
            return combine('or', forward.cover.map(s => this.via(end === forward ? s : s.inverse!, chain, prefix)));
        }
        if (forward.material) {
            const { ground, left, right } = forward.material;
            const [guard, opposite] = end === forward ? [right, left] : [left, right];
            if (guard.target !== this.role.name) this.reject(at, `The mediation to ${guard.target} cannot establish ${this.role.name}.`);
            const text = this.fresh(), source = atom(at, text);
            const step = (s: Slot): Expression => ({ at, op: '.', name: this.schema.step(s), args: [source] });
            const reached: Expression = guard.defined ? this.via(guard, chain, source)
                : { at, op: 'in', args: [this.candidate, step(guard)] };
            const domain: Expression = { at, op: '.', name: 'instances', args: [atom(at, end.owner)] };
            const other = combine('&', [step(opposite), domain, ...prefix ? [prefix] : []]);
            const test = combine('and', [reached, { at, op: 'some', args: [other] }]);
            return { at, op: 'quantifier', name: 'some', domains: [{ at, type: ground, names: [{ ...at, text }] }], args: [test] };
        }
        if (!def) this.reject(at, `No independent paths for ${forward.relation!.name}.`);
        const from = end === forward ? def.parameter! : def.second!;
        const to = end === forward ? def.second! : def.parameter!;
        const text = this.fresh(), source = atom(at, text);
        const body = this.body(def, new Map([[from, source], [to, this.candidate]]));
        const branches = split(body, 'or').map(branch => this.branch(branch, source, end.owner, chain));
        const test = combine('or', branches);
        // Retain the opposite domain even for an inherited or narrowed
        // path. Quantifying over the intersection avoids a Cartesian join.
        const domain: Expression = { at, op: '.', name: 'instances', args: [atom(at, end.owner)] };
        const range = prefix ? { values: combine('&', [prefix, domain]) } : { type: end.owner };
        return { at, op: 'quantifier', name: 'some', domains: [{ at, ...range, names: [{ ...at, text }] }], args: [test] };
    }

    // A filter on the last step tests this same candidate. Bound
    // variables are fresh, so substitution cannot capture a local name.
    private tests(expr: Expression): Expression[] {
        if (expr.op === 'and') return expr.args.flatMap(e => this.tests(e));
        if (expr.op !== 'in' || !named(expr.args[0], this.candidate.name!)) return [expr];
        const [participant, set] = expr.args;
        if (set.op === 'filter') {
            return [...this.tests({ ...expr, args: [participant, set.args[0]] }),
                { at: set.at, op: 'predicate', name: set.name, args: [participant] }];
        }
        if (set.op === 'comprehension' && set.domains![0].values) {
            const [{ names, values }] = set.domains!;
            const substitute = (e: Expression): Expression => named(e, names[0].text) ? participant : {
                ...e, args: e.args.map(substitute),
                domains: e.domains?.map(d => ({ ...d, values: d.values && substitute(d.values) }))
            };
            return [...this.tests({ ...expr, args: [participant, values!] }), ...this.tests(substitute(set.args[0]))];
        }
        return [expr];
    }

    private branch(branch: Expression, source: Expression, owner: string, stack: Slot[]): Expression {
        const terms = this.tests(branch);
        const alternative = this.alternative && JSON.stringify(shape(this.alternative));
        const justified = terms.some(f => JSON.stringify(shape(f)) === alternative);
        let failure = 'Expected a positive path to the guarded participant.';
        // Conjunct order carries no meaning. A second membership test
        // may prove the endpoint even where the first only filters it.
        for (const guard of terms) {
            if (guard.op !== 'in' || !named(guard.args[0], this.candidate.name!)) continue;
            const paths: Expression[] = [];
            const branches = split(guard.args[1], '+');
            for (const path of branches) {
                const steps: Expression[] = [];
                let root = path;
                while (root.op === '.' && !root.closure) {
                    steps.unshift(root);
                    root = root.args[0];
                }
                if (!steps.length || !named(root, source.name!)) break;
                let type = owner;
                for (const step of steps) {
                    const slot = this.schema.member(step.at, this.schema.lineage.get(type)!, step.name!);
                    if (!slot.relation) break;
                    if (step === path) {
                        if (slot.defined && slot.target === this.role.name) paths.push(this.via(slot, stack, step.args[0]));
                        else if (justified || slot.target === this.role.name) paths.push({ ...guard, args: [this.candidate, path] });
                        else failure = `${steps.map(s => s.name).join('.')} does not independently require ${this.role.name}.`;
                    } else if (slot.target === this.role.name) break;
                    type = slot.target;
                }
            }
            if (paths.length === branches.length) return combine('and', [combine('or', paths), ...terms.filter(t => t !== guard)]);
        }
        return this.reject(branch.at, failure);
    }
}

export function endpointPlans(schema: Schema): Map<Definition, EndpointPlan> {
    const plans = new Map<Definition, EndpointPlan>();
    for (const role of schema.definitions.values()) {
        if (!schema.relations.some(s => (s.predicate || s.cover || s.material) && (s.owner === role.name || s.target === role.name))) continue;
        const plan = new Proof(schema, role).plan();
        if (plan) plans.set(role, plan);
    }
    return plans;
}
