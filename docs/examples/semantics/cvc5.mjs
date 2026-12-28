// Experimental proof obligations for check_cvc5.py. These are projections of
// four standalone theories, never translations of arbitrary Tonto inputs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveAxioms } from '../../../packages/language/out/state/evaluate.js';

const inputs = {}, cases = [];
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

async function resolve(file, axioms, queries = []) {
    const { theory, found } = await resolveAxioms({
        ontology: read(file), axioms: axioms && read(axioms), queries
    });
    assert.deepEqual(found.diagnostics, []);
    assert(!theory.isState && theory.scope === 'standalone');
    inputs[theory.name] = { file, queries };
    return theory;
}

// Named assumptions let a core point back to the source or to a lemma we supplied.
function problem(name, declarations, assumptions, counterexample, expected, options = {}) {
    cases.push({ name, declarations, assumptions: { ...assumptions, goal: counterexample }, expected, ...options });
}

const neg = x => '(not ' + x + ')';
const one = (xs, predicate) => {
    const matches = xs.filter(predicate);
    assert.equal(matches.length, 1);
    return matches[0];
};
const claim = (t, name) => one(t.conjectures, a => a.name === name);
const check = (t, name) => one(t.checks, a => a.name === name);
const definition = (t, name) => one(t.rules, r => r.head === name || r.head.name === name);
const variable = v => 'v' + v.id;
const sort = v => {
    assert(['entity', 'number'].includes(v.kind));
    return v.kind === 'entity' ? 'D' : 'Int'; // only integer counts in these obligations
};

// Resolve the fragment of state/logic.ts used by the selected formulas.
// Unsupported terms fail the experiment instead of becoming unconstrained.
function emit(f, env = new Map(), sets = extension) {
    const term = x => emit(x, env, sets);
    const v = f.variable;
    switch (f.op) {
        case 'variable': return env.get(v) ?? variable(v);
        case 'entity': return f.name;
        case 'value':
            assert(f.kind === 'number' && /^\d+$/.test(f.text));
            return f.text;
        case 'instance': return '(is_' + f.type + ' ' + term(f.of) + ')';
        case 'classified':
            assert(!f.repeated);
            return '(inst ' + term(f.of) + ' ' + term(f.type) + ')';
        case 'link':
            assert(f.slot === f.slot.forward && f.slot.name);
            return '(' + f.slot.name + ' ' + term(f.left) + ' ' + term(f.right) + ')';
        case 'reach':
            assert.equal(f.slots.length, 1);
            assert(f.slots[0] === f.slots[0].forward);
            return '(set.member (tuple ' + term(f.left) + ' ' + term(f.right) + ') (rel.tclosure ' + f.slots[0].name + 'Pairs))';
        case 'count': return '(set.card ' + sets(f.body, v, env) + ')';
        case 'arithmetic':
            assert.equal(f.operator, '+');
            return '(+ ' + f.args.map(term).join(' ') + ')';
        case 'compare':
            return '(' + (f.operator === '!=' ? 'distinct' : f.operator) + ' ' + term(f.left) + ' ' + term(f.right) + ')';
        case 'not': return neg(term(f.arg));
        case 'and': case 'or': case 'implies': case 'iff':
            if (!f.args.length) return f.op === 'and' ? 'true' : 'false';
            return '(' + ({ implies: '=>', iff: '=' }[f.op] ?? f.op) + ' ' + f.args.map(term).join(' ') + ')';
        case 'some': case 'all': {
            const binder = '((' + variable(v) + ' ' + sort(v) + ')) ';
            return f.op === 'some' ? '(exists ' + binder + term(f.body) + ')'
                : '(forall ' + binder + '(=> ' + f.args.map(term).join(' ') + '))';
        }
        default: throw Error('Unsupported IR operation ' + f.op);
    }
}

function extension(f, v, env) {
    if (f.op === 'instance' && f.of.variable === v) return f.type;
    if (f.op === 'link' && f.right.variable === v && f.slot.name === 'members') return '(membersOf ' + emit(f.left, env) + ')';
    if (f.op === 'reach' && f.right.variable === v && f.slots.length === 1 && f.slots[0] === f.slots[0].forward) {
        return '(rel.join (set.singleton (tuple ' + emit(f.left, env) + ')) (rel.tclosure ' + f.slots[0].name + 'Pairs))';
    }
    throw Error('Unsupported set expression ' + f.op);
}

// A violation of #S <= k has k+1 distinct witnesses. Keep witnesses
// accessible to the model reader rather than hiding them under a quantifier.
function excess(f, env) {
    assert(f.op === 'compare' && f.operator === '<=' && f.left.op === 'count' && f.right.op === 'value');
    const names = Array.from({ length: Number(emit(f.right)) + 1 }, (_, i) => 'w' + i);
    const members = names.map(n => emit(f.left.body, new Map(env).set(f.left.variable, n)));
    return {
        declarations: names.map(n => '(declare-const ' + n + ' D)').join('\n'),
        goal: '(and (distinct ' + names.join(' ') + ') ' + members.join(' ') + ')'
    };
}

const domain = '(declare-sort D 0)\n';
const divisions = await resolve('divisions/divisions.tonto', 'divisions/hierarchy.axioms', [
    '#AdministrativeDivision.instances = #RegionalType.instances.instances + #IntermediateType.instances.instances + #MunicipalType.instances.instances',
    'all d: AdministrativeDivision | #d.parent+ <= 2',
    'all d: AdministrativeDivision | #d.parent+ <= 1',
    'all d: AdministrativeDivision | d not in d.parent+',
    'all d: AdministrativeDivision | no d.parent.parent.parent',
    'all d: AdministrativeDivision | d.parent+ subsets d.parent + d.parent.parent'
]);
const { schema } = divisions;
const forms = one(schema.groups, g => g.name === 'byForm');
const levels = one(schema.groups, g => g.name === 'byLevel');
assert(forms.general === 'AdministrativeDivision' && forms.categorizer === levels.general);
for (const g of [forms, levels]) assert(g.complete && g.disjoint && g.enumerated);
const levelOf = name => one(levels.specifics, t => schema.classes.get(name).instanceOf.ref === schema.classes.get(t));

// Only an enumerated categorizer justifies expanding H.instances.instances
// by the union of the named extensions. The level partition fixes each form.
function countTiers(f, v, env) {
    if (f.op !== 'some') return extension(f, v, env);
    assert.equal(f.body.op, 'and');
    const [level, member] = f.body.args;
    assert(f.body.args.length === 2 && level.op === 'instance' && level.of.variable === f.variable);
    assert(member.op === 'classified' && !member.repeated && member.type.variable === f.variable && member.of.variable === v);
    assert(levels.specifics.includes(level.type));
    return level.type;
}
function union(names) {
    if (!names.length) return '(as set.empty (Set D))';
    return names.length === 1 ? names[0] : '(set.union ' + names.join(' ') + ')';
}
function partition(names) {
    const declared = domain + [forms.general, ...names].map(n => '(declare-const ' + n + ' (Set D))').join('\n');
    const cover = '(= ' + forms.general + ' ' + union(names) + ')';
    const separate = '(and ' + names.flatMap((a, i) => names.slice(i + 1).map(b =>
        '(= (set.inter ' + a + ' ' + b + ') (as set.empty (Set D)))')).join(' ') + ')';
    return { declared, cover, separate };
}
const { declared, cover, separate } = partition(forms.specifics);
const groups = new Map(levels.specifics.map(level =>
    [level, union(forms.specifics.filter(name => levelOf(name) === level))]));
function countSet(f, v, env) {
    const set = countTiers(f, v, env);
    return groups.get(set) ?? set;
}
const count = neg(emit(divisions.queries[0].holds, new Map(), countSet));
problem('count', declared, { byForm_complete: cover, byForm_disjoint: separate }, count, 'unsat');
// Combine the forms by level before counting. Check both derived
// assumptions by looking for a single division that violates either one.
const byTier = partition(levels.specifics);
const tierSets = [...groups].map(([level, set]) => '(define-fun ' + level + ' () (Set D) ' + set + ')');
problem('tier_lemma', [declared, ...tierSets].join('\n'), { byForm_complete: cover, byForm_disjoint: separate },
    neg('(and ' + byTier.cover + ' ' + byTier.separate + ')'), 'unsat');
problem('tier_count', byTier.declared, { tier_lemma: '(and ' + byTier.cover + ' ' + byTier.separate + ')' },
    neg(emit(divisions.queries[0].holds, new Map(), countTiers)), 'unsat');
problem('populated', declared, { byForm_complete: cover, byForm_disjoint: separate },
    '(and ' + forms.specifics.map(n => '(> (set.card ' + n + ') 0)').join(' ') + ')', 'sat');
problem('overlapping', declared, { byForm_complete: cover }, count, 'sat');
problem('uncovered', declared, { byForm_disjoint: separate, specializes: '(set.subset ' + union(forms.specifics) + ' ' + forms.general + ')' }, count, 'sat');

// Project a putative counterexample to its nonempty division population.
// Form and level are total functions. A common carrier with uninterpreted
// functions permits additional identifications, weakening the theory.
for (const name of ['form', 'level']) {
    const slot = one(schema.slots, s => s.name === name);
    assert(slot.bounds.lower === 1 && slot.bounds.upper === 1 && slot.relation.stereotype === 'instantiation');
}
const parent = one(schema.slots, s => s.name === 'parent');
assert(parent.owner === forms.general && parent.target === forms.general && parent.bounds.upper === 1);
const relation = `
(declare-const parentPairs (Relation D D))
(define-fun parent ((x D)(y D)) Bool (set.member (tuple x y) parentPairs))`;
const predicate = '(declare-fun parent (D D) Bool)';
const endpoints = `
(define-fun is_AdministrativeDivision ((x D)) Bool true)
(declare-fun is_ItalianMunicipality (D) Bool)
(declare-fun formOf (D) D)
(declare-fun levelOf (D) D)
(define-fun form ((x D)(y D)) Bool (= (formOf x) y))
(define-fun level ((x D)(y D)) Bool (= (levelOf x) y))
(declare-const x D)
` + levels.specifics.map(n => '(declare-const ' + n + ' D)').join('\n');
const paths = domain + relation + endpoints;

function universal(a) {
    const [v] = a.variables;
    assert.equal(a.variables.length, 1);
    return '(forall ((' + variable(v) + ' D)) (=> ' + emit(a.domain) + ' ' + emit(a.condition) + '))';
}
const edges = {
    levels_distinct: '(distinct ' + levels.specifics.join(' ') + ')',
    comune_level: '(forall ((a D)) (=> (is_ItalianMunicipality a) (= (levelOf (formOf a)) ' + levelOf('ItalianMunicipality') + ')))'
};
for (const name of ['regionalRoots', 'comuneInIntermediateUnit', 'otherParentsRegional']) edges[name] = universal(check(divisions, name));
const functionality = '(forall ((a D)(b D)(c D)) (=> (and (parent a b) (parent a c)) (= b c)))';
const hierarchy = { ...edges, parent_max_1: functionality };
const [two, oneParent] = divisions.queries.slice(1).map(q => q.holds);
const bind = f => new Map([[f.variable, 'x']]);
const three = excess(two.args[1], bind(two));
const pair = excess(oneParent.args[1], bind(oneParent));
// Factor the local consequence of the Tonto rules from the reachability
// search. Every abstract edge assumption must first follow in the direct encoding.
const local = '(forall ((a D)(b D)) (=> (parent a b) (and (not (regional a)) ' +
    '(ite (is_ItalianMunicipality a) (and (not (regional b)) (not (is_ItalianMunicipality b))) (regional b)))))';
problem('edge_lemma', domain + predicate + endpoints + '\n(define-fun regional ((x D)) Bool (= (levelOf (formOf x)) RegionalType))',
    edges, neg(local), 'unsat', { peers: true });
problem('three_steps', domain + predicate + endpoints, edges, neg(emit(divisions.queries[4].holds)), 'unsat', { peers: true });
const abstract = domain + relation + `
(define-fun is_AdministrativeDivision ((x D)) Bool true)
(declare-fun is_ItalianMunicipality (D) Bool)
(declare-fun regional (D) Bool)
(declare-const x D)
`;
const step = { edge_lemma: local };
const tree = { ...step, parent_max_1: functionality };
problem('depth_direct', paths + '\n' + three.declarations, hierarchy, three.goal, 'probe');
problem('depth', abstract + '\n' + three.declarations, tree, three.goal, 'unsat');
problem('depth_card', abstract, tree, neg(emit(two)), 'probe');
problem('branching', abstract + three.declarations, step, three.goal, 'sat', { finite: true });
problem('depth_one', abstract + pair.declarations, tree, pair.goal, 'sat', { finite: true, replay: 'divisions', query: divisions.queries[2].text });
problem('cycle', abstract, step, neg(universal(claim(divisions, 'noContainmentCycle'))), 'unsat');
problem('two_joins', abstract, step, '(not (set.subset (rel.tclosure parentPairs) (set.union parentPairs (rel.join parentPairs parentPairs))))', 'unsat');

// Higher types classify identities, even when two extensions are empty.
// Only necessary consequences of the power type are needed for these goals.
const transport = await resolve('transport/transport.tonto', undefined, [
    'Vehicle in VehicleType.instances',
    'VehicleType.instances.instances = Vehicle.instances',
    'VehicleType.instances = {Vehicle}'
]);
assert.equal(transport.schema.powers.get('Vehicle'), 'VehicleType');
const vehicles = domain + `
(declare-const Vehicle D)
(declare-fun inst (D D) Bool)
(define-fun is_Vehicle ((x D)) Bool (inst x Vehicle))
(declare-fun is_VehicleType (D) Bool)`;
const power = {
    base_is_instance: '(is_VehicleType Vehicle)',
    specializes_base: '(forall ((t D)(x D)) (=> (and (is_VehicleType t) (inst x t)) (is_Vehicle x)))'
};
const [base, population, closed] = transport.queries.map(q => neg(emit(q.holds)));
problem('power_base', vehicles, power, base, 'unsat');
problem('power_population', vehicles, power, population, 'unsat', { peers: true });
problem('no_base', vehicles, { specializes_base: power.specializes_base }, population, 'sat', { finite: true });
problem('power_open', vehicles + '\n(declare-const extra D)', {
    ...power, another_type: '(is_VehicleType extra)', empty: '(forall ((x D)) (not (is_Vehicle x)))'
}, '(and (distinct Vehicle extra) ' + closed + ')', 'sat', { finite: true, replay: 'transport', query: transport.queries[2].text });

// For an arbitrary successor pair, instantiate the two definition bodies.
// Acyclicity entails that n does not belong to its own member set.
const sets = await resolve('structures/sets.tonto', 'structures/membership.axioms');
const next = claim(sets, 'next');
const successor = definition(sets, 'successor');
const value = definition(sets, 'value');
const acyclic = check(sets, 'Invariant "acyclic members"');
const reach = acyclic.condition.arg;
assert(acyclic.condition.op === 'not' && reach.op === 'reach' && reach.slots.length === 1 &&
    reach.slots[0].name === 'members' && reach.left.variable === acyclic.variables[0] && reach.right.variable === acyclic.variables[0]);
const [n, s] = successor.variables;
const [owner, amount] = value.variables;
assert(next.condition.op === 'all' && next.condition.args[0].slot === successor.head);
const [from, to] = [next.variables[0], next.condition.variable];
assert(next.condition.args[0].left.variable === from && next.condition.args[0].right.variable === to);
const numerals = domain + `
(declare-const n D)
(declare-const s D)
(declare-fun membersOf (D) (Set D))
(define-fun members ((a D)(b D)) Bool (set.member b (membersOf a)))
(define-fun value ((a D)(k Int)) Bool ${emit(value.condition, new Map([[owner, 'a'], [amount, 'k']]))})`;
const pairEnv = new Map([[n, 'n'], [s, 's']]);
const different = '(not (members n n))';
const wrongValue = neg(emit(next.condition.args[1], new Map([[from, 'n'], [to, 's']])));
problem('next_direct', numerals, { acyclic_members: different, successor: emit(successor.condition, pairEnv) }, wrongValue, 'probe');

// Recover set inclusions from the IR instead of quantifying over elements.
function inclusion(f) {
    if (f.op !== 'all') return emit(f, pairEnv);
    function collect(g) {
        if (g.op === 'or') return union(g.args.map(collect));
        if (g.op === 'compare' && g.operator === '=' && g.left.variable === f.variable) {
            assert(pairEnv.has(g.right.variable));
            return '(set.singleton ' + pairEnv.get(g.right.variable) + ')';
        }
        assert(g.op === 'link' && pairEnv.has(g.left.variable));
        return extension(g, f.variable, pairEnv);
    }
    return '(set.subset ' + f.args.map(collect).join(' ') + ')';
}
assert.equal(successor.condition.op, 'and');
const subsets = '(and ' + successor.condition.args.map(inclusion).join(' ') + ')';
problem('next', numerals, { acyclic_members: different, successor: subsets }, wrongValue, 'unsat');
problem('self_member', numerals, { successor: subsets }, wrongValue, 'sat');

// Restrict the domain to the elements of the putative counterexample lattice.
// Each element has exactly one order. The within invariant keeps above and
// therefore its inverse inside that order. Its elements are nonempty.
const orders = await resolve('structures/orders.tonto', 'structures/comparison.axioms');
const elements = one(orders.schema.slots, slot => slot.name === 'elements');
assert(elements.bounds.lower === 1 && elements.inverse.bounds.lower === 1 && elements.inverse.bounds.upper === 1);
check(orders, 'within');
const order = domain + `
(declare-fun above (D D) Bool)
(define-fun elements ((p D)(x D)) Bool true)
(define-fun is_Element ((x D)) Bool true)
(declare-const p D)`;
const oneTop = claim(orders, 'oneTop'), hasTop = claim(orders, 'hasTop');
const lattice = definition(orders, 'Lattice');
const unique = excess(oneTop.condition, new Map([[oneTop.variables[0], 'p']]));
const partial = { antisymmetric: universal(check(orders, 'antisymmetric')), transitive: universal(check(orders, 'transitive')) };
problem('one_top_default', order + '\n' + unique.declarations, partial, unique.goal, 'probe');
problem('one_top', order + '\n' + unique.declarations, partial, unique.goal, 'unsat', { enumerate: true, peers: true });
const noTop = neg(emit(hasTop.condition, new Map([[hasTop.variables[0], 'p']])));
const laws = { ...partial, lattice: emit(lattice.condition, new Map([[lattice.variables[0], 'p']])) };
problem('top_direct', order, laws, noTop, 'probe', { enumerate: true, peers: true });
// This lemma comes from finiteness, not from the first-order prover.
const maximal = '(exists ((m D)) (forall ((y D)) (=> (above m y) (= m y))))';
problem('top_with_lemma', order, { ...laws, finite_maximal: maximal }, noTop, 'unsat', { enumerate: true, peers: true });
problem('no_lattice', order, { ...partial, finite_maximal: maximal }, noTop, 'sat', { finite: true });

console.log(JSON.stringify({ inputs, cases }));
