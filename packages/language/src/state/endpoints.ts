import type { Population } from './population.js';
import type { Schema, Slot } from './schema.js';
import { fail, type Definition, type Expression } from './syntax.js';

// A string restricts the current receiver to a declared domain. A slot
// follows an ordinary link. No provisional tuple enters a relation table.
type Path = [string, ...(string | Slot)[]];

export interface EndpointPlan {
    paths: Path[];
    alternative?: Expression;
}

function pathsOf(expr: Expression): Expression[] {
    return expr.op === '+' ? expr.args.flatMap(pathsOf) : [expr];
}

function memberPath(expr: Expression, root: string): string[] {
    if (expr.op === 'atom' && expr.name === root) return [];
    // An equation for an end reads members of `self` without naming it.
    if (expr.op === 'atom' && root === 'self') return [expr.name!];
    if (expr.op !== '.' || expr.closure) {
        fail(expr.at, 'definition-cycle', `Expected an independent path from ${root} to the guarded endpoint.`);
    }
    return [...memberPath(expr.args[0], root), expr.name!];
}

// Expand a definition in the direction of the participant whose membership
// is in question. Only its implicit endpoint test may be removed (§8.3.1).
function expand(schema: Schema, role: Definition, end: Slot, stack: Slot[]): Path[] {
    const forward = end.forward;
    const def = forward.predicate;
    const at = def?.at ?? role.at;
    const chain = [...stack, forward];
    if (stack.includes(forward)) {
        fail(at, 'definition-cycle', `Circular association path ${chain.map(s => s.relation!.name).join(' → ')}.`);
    }
    if (end.target !== role.name || schema.definitions.has(end.owner)) {
        fail(at, 'definition-cycle', `Expected an independent domain and the same ${role.name} endpoint.`);
    }
    if (forward.cover) {
        return forward.cover.flatMap(branch => expand(schema, role, end === forward ? branch : branch.inverse!, chain));
    }
    if (!def) fail(at, 'definition-cycle', `No independent paths for ${forward.relation!.name}.`);
    const source = end === forward ? def.parameter! : def.second!;
    const participant = end === forward ? def.second! : def.parameter!;
    const [candidate, set] = def.body.args;
    if (def.body.op !== 'in' || candidate.op !== 'atom' || candidate.name !== participant) {
        fail(at, 'definition-cycle', `${def.name} must reach ${participant} through independent paths.`);
    }

    return pathsOf(set).flatMap(expr => {
        const steps = memberPath(expr, source);
        const prefix: Path = [end.owner];
        let owner = end.owner;
        for (const [i, name] of steps.entries()) {
            const slot = schema.member(expr.at, schema.lineage.get(owner)!, name);
            const last = i === steps.length - 1;
            if (last && slot.defined) {
                return expand(schema, role, slot, chain).map((suffix): Path => [...prefix, ...suffix]);
            }
            if (!slot.relation || slot.defined || slot.forward.specifics.size || (!last && slot.target === role.name)) {
                fail(expr.at, 'definition-cycle', `${source}.${steps.join('.')} depends on an intermediate or computed endpoint.`);
            }
            prefix.push(slot);
            owner = slot.target;
        }
        if (!steps.length || owner !== role.name) {
            fail(expr.at, 'definition-cycle', `${source}.${steps.join('.')} does not independently require ${role.name}.`);
        }
        return [prefix];
    });
}

// Resolve before loading any facts. Even an empty state cannot establish
// that a path ending in Person always yields an AgreementPartner.
export function endpointPlans(schema: Schema): Map<Definition, EndpointPlan> {
    const plans = new Map<Definition, EndpointPlan>();
    for (const def of schema.definitions.values()) {
        const terms = def.body.op === 'or' ? def.body.args : [def.body];
        for (const term of terms) {
            if (term.op !== 'some') continue;
            const [read] = term.args;
            const bare = read.op === 'atom' && !def.parameter;
            const explicit = read.op === '.' && !read.closure && read.args[0].op === 'atom' &&
                read.args[0].name === (def.parameter ?? 'self');
            if (!bare && !explicit) continue;
            const slot = schema.slots.find(s => s.name === read.name && s.owner === def.name);
            if (!slot?.inverse || !(slot.forward.predicate || slot.forward.cover)) continue;
            const paths = expand(schema, def, slot.inverse, []);
            plans.set(def, { paths, alternative: terms.find(other => other !== term) });
            break;
        }
    }
    return plans;
}

export function witnesses(plan: EndpointPlan, population: Population): Set<string> {
    const reached = new Set<string>();
    for (const path of plan.paths) {
        let current = new Set(population.instances(path[0]));
        for (const step of path.slice(1)) {
            const next = new Set<string>();
            for (const x of current) {
                if (typeof step === 'string') {
                    if (population.has(x, step)) next.add(x);
                } else for (const y of step.read(x)) next.add(y);
            }
            current = next;
        }
        for (const x of current) reached.add(x);
    }
    return reached;
}
