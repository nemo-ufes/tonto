import { expandNatures, NATURE_KEYWORDS } from '../validation/stereotype-model.js';
import { and, or, read, walk, type Formula, type Variable } from './logic.js';
import { kindsOf, type Axiom, type Theory } from './theory.js';

/**
 * What a complete state has to establish of each individual, and an ontology
 * can leave open: its ultimate sortal, and a type below any two that share no
 * supertype. A proof does not rest on it, since an ontology that imports this
 * one can declare what is missing here. A counterexample is a state of this
 * ontology only if it has all of it.
 */
export function completing(theory: Theory): Axiom[] {
    const { schema, typing, kinds } = theory, { lineage, definitions } = schema, names = [...schema.classes.keys()], x: Variable = { id: -3, name: 'x', kind: 'entity' };
    const is = (type: string): Formula => ({ op: 'instance', of: read(x), type }), found: Axiom[] = [];
    const add = (code: string, name: string, type: string, domain: Formula, condition: Formula) => found.push({ code, name, at: schema.placeOf(type), variables: [x], domain, condition });

    const natures = new Map(typing.flatMap(({ code, domain, condition }) => code === 'nature' && domain.op === 'instance' ? [[domain.type, [...walk(condition)].flatMap(f => f.op === 'nature' ? [f.nature] : [])] as const] : []));
    // Of a nature without any ultimate sortal, the ontology leaves all of them to others.
    const foreign = new Set([...expandNatures(NATURE_KEYWORDS)].filter(nature => !kindsOf(theory, nature).length));
    for (const name of names) if (lineage.get(name)!.size === 1 && !kinds.includes(name)) {
        const others = (natures.get(name) ?? [...foreign]).filter(n => foreign.has(n)).map((nature): Formula => ({ op: 'nature', of: read(x), nature }));
        add('invalid-ultimate-sortal', name, name, is(name), or(...kinds.map(is), ...others));
    }

    const below = new Map(names.map(name => [name, names.filter(other => lineage.get(other)!.has(name))]));
    const isSorted = (type: string) => kinds.some(kind => lineage.get(type)!.has(kind)), isApart = (a: string, b: string) => ![...lineage.get(a)!].some(t => lineage.get(b)!.has(t));
    const common = (a: string, b: string) => below.get(a)!.filter(t => lineage.get(t)!.has(b)), above = (type: string) => [...lineage.get(type)!].filter(t => t !== type);
    for (const a of names) if (!isSorted(a) && !definitions.has(a)) for (const b of names) if (!definitions.has(b) && isApart(a, b) && (isSorted(b) || a < b)) {
        const shared = common(a, b);
        // What holds of two types holds of those below them, unless these have fewer types in common.
        const isImplied = above(a).some(t => !definitions.has(t) && common(t, b).length === shared.length) || above(b).some(t => !definitions.has(t) && common(a, t).length === shared.length);
        if (!isImplied) add('missing-common-subtype', `${a} and ${b}`, a, and(is(a), is(b)), or(...shared.map(is)));
    }
    return found;
}
