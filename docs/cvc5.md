# Where would cvc5 help Tonto?

**Feasibility study · December 28, 2026 · Standalone states**

The [implemented solver path](logic-exports.md#57-finite-sets-with-cvc5) now automates the three reductions below. The measurements here describe the earlier prototype.

Start with an optional proof procedure for **finite sets and their
cardinalities**. Recover set operations from Tonto's resolved formulas,
especially when a definition introduces one new member or a partition
divides a population into disjoint groups. For paths, first try proving
a local constraint on each edge. That improvement can benefit the
existing provers too.

The [prototype](examples/semantics/cvc5.mjs) and
[runner](examples/semantics/check_cvc5.py) live alongside the other
[solver studies](solver-studies.md). They leave the CLI, editor, project
dependencies and proof cache unchanged.

## Results

Three questions that `tonto prove` left undecided had successful proofs
using cvc5 on selected consequences of the same ontologies. A fourth
needed an additional mathematical lemma about finite partial orders.

| Question | Tonto with Vampire and Z3 available | cvc5 experiment |
|---|---|---|
| Does the sum across the three levels count each division exactly once? | Undecided | Proved from the two partitions |
| Can a division have more than two distinct ancestors? | Undecided | Excluded after proving a constraint on one parent edge |
| Does a numeral's successor increase its value by one? | Undecided | Proved using set inclusion and cardinality |
| Does every lattice have a top? | Undecided | Undecided directly. Proved given a maximal element |
| Can a division have two ancestors? | Yes, in Tuscany | Yes, new witness accepted by Tonto |
| Can VehicleType have an instance other than Vehicle? | Yes, in T | Yes, even in a state with no vehicles. Tonto accepted the witness |

The comparison used a three-second limit per question or solver call.
A two-step proof gets two calls. Tonto reads the full ontology, checks
saved states and runs its [normal proof strategy](logic-exports.md#5-proving-a-conjecture).
The prototype selects assumptions by hand and translates the corresponding
parts of the resolved theory. The times below measure only `checkSat()`
in one run. They illustrate encoding costs, not relative solver speeds.

**Scope of the evidence.** Each proof checks that the selected assumptions
and the negated claim are unsatisfiable. It applies to Tonto when every
admissible counterexample would satisfy that translation. The reduction
arguments below are part of the evidence and have not been mechanized.
No proof here imposes a fixed population bound. A model of fewer axioms
can violate omitted ones. Only replay against the original ontology
establishes a Tonto counterexample.

## 1. Counting across levels

The [divisions ontology](examples/divisions/divisions.tonto) has eleven
forms of administrative division. The forms themselves fall into three
levels. The query counts individual divisions on both sides.

```text
#AdministrativeDivision.instances =
    #RegionalType.instances.instances +
    #IntermediateType.instances.instances +
    #MunicipalType.instances.instances
```

The [logical IR](../packages/language/src/state/logic.ts) expresses
membership in the last set as existence of a form t such that
MunicipalType(t) and x instantiates t. The generator checks that both
groups are complete, disjoint and enumerated in the resolved schema.
The first enumeration closes the list of forms. Their higher memberships
and the level partition determine which union each contributes to.
For example, the municipal population is the union of the extensions of
BrazilianMunicipality, ItalianMunicipality and USMunicipality. Replacing
an open list by the names seen so far would lose possible witnesses.

| Obligation | Encoding | cvc5 |
|---|---|---|
| `count` | Eleven independently sized sets, their 55 pairwise disjointness conditions and the covering union | Unsat, 1,269 ms |
| `tier_lemma` | Check that the three unions are disjoint and cover all divisions | Unsat, 15 ms |
| `tier_count` | Count three arbitrary sets satisfying that lemma | Unsat, 4 ms |

The second and third checks together establish the same result as the
first. They separate set equality and disjointness from arithmetic.
This suggests a general strategy for counting over a hierarchy of
partitions.

The `populated` control admits at least one division of every form.
Removing disjointness (`overlapping`) or coverage (`uncovered`) admits
a discrepancy. The latter retains each form's inclusion in the general
type. These are tests of the mathematical premises in isolation.

## 2. Reachability and the number of ancestors

```text
all d: AdministrativeDivision | #d.parent+ <= 2
```

For a nonnegative integer k, more than k members means there are k+1
distinct witnesses. For k = 2 this gives three pairwise distinct
ancestors of one division. Each must be reachable by a positive-length
path. The witnesses may be at different distances.

The [hierarchy axioms](examples/divisions/hierarchy.axioms) give a useful
intermediate result. Write R for being regional and C for being an
Italian municipality. For every parent edge from a to b,

```text
¬R(a)  ∧  (C(a) ⇒ ¬R(b) ∧ ¬C(b))  ∧  (¬C(a) ⇒ R(b))
```

The `edge_lemma` problem proves this formula. Its named core contains
`regionalRoots`, `comuneInIntermediateUnit`, `otherParentsRegional`,
the municipal level of an Italian municipality and distinct level
identities, together with the negated goal. The exact-one ends justify
the total functions for form and level used in the definitions.

The first step can use a common carrier for divisions and the values of
these functions. The translation imposes the division axioms everywhere.
To embed a Tonto counterexample, keep its divisions and parent pairs,
and pad the carrier for any other required identities. Give the extra
elements no parent, a regional form and no Italian municipality membership.
They then meet all three retained axioms. The second step forgets the
functions and uses only R, C, the edge lemma and the parent upper bound.

| Case | Result |
|---|---|
| `depth_direct` with the quantified hierarchy rules and three witnesses | Timeout |
| `depth_card` with the edge lemma and cardinality of the relational image of the closure | Unknown, incomplete |
| `depth` with the edge lemma and three distinct reachable ancestors | Unsat, 25 ms |
| `branching` with the same witnesses, dropping the parent upper bound | Sat |
| `cycle` and `two_joins` using just the edge lemma | Both unsat |

The last row excludes cycles and shows that every reachable pair occurs
in one or two steps. The `branching` control explains why a bound on path
length alone does not bound the number of ancestors. Tonto itself also
proved the two related queries `no d.parent.parent.parent` and
`d.parent+ subsets d.parent + d.parent.parent` for every division.
With at most one parent per division, each of those first two distances
can contribute at most one ancestor. This gives a route to the original
count bound with the existing provers.

For `depth_one`, cvc5 found a model with two distinct ancestors. The
runner follows the model's actual parent pairs, checks the two witnesses
in either order and completes the path with an Italian municipality,
province and region. Tonto evaluated the resulting state without
diagnostics and returned false for the one-ancestor bound.

## 3. A counting conjecture from the structures corpus

The existing [axioms of sets](examples/structures/membership.axioms)
define successor by `s.members = n.members + n`. Here `+` takes a union
with a singleton. A numeral's value is its number of members. The
conjecture `Numeral.next` says that the successor's value is one greater.

For an arbitrary successor pair the two directions of the set equality
resolve to inclusions and a membership. The direct element-by-element
translation (`next_direct`) returned unknown. For `next`, recovering
the set operations gives the following conditions, with N and S the
respective member sets.

```text
S ⊆ N ∪ {n}       N ⊆ S       n ∈ S       n ∉ N
```

The last condition follows from acyclicity of membership. With these
conditions cvc5 ruled out `|S| ≠ |N| + 1` in 2 ms. Without the last
condition it found a model (`self_member`). The result uses only this
local consequence of acyclicity. The proof needs no enumeration of all
numerals and no induction over the successor relation.

This is a good first target for automatic translation. A rule recovering
set inclusion must check the bound variable, direction of the slot and
free variables. Retain a quantified formula whenever those checks fail.

## 4. Power types, identity and open extensions

In [transport](examples/transport/transport.tonto), VehicleType is the
power type of Vehicle. The experiment gives Vehicle an identity v and
uses a binary predicate `inst(x,t)` for instantiation. The two necessary
consequences are

```text
VehicleType(v)
VehicleType(t) ∧ inst(x,t) ⇒ inst(x,v)
```

They prove `Vehicle in VehicleType.instances` (`power_base`) and
`VehicleType.instances.instances = Vehicle.instances`
(`power_population`). Removing the first premise allows the second
claim to fail (`no_base`). The full power type law also classifies every
specialization, which these two consequences alone do not enforce.

For `power_open`, the solver sought a second type identity with an
empty vehicle population. The runner names that identity ExtraVehicle
and supplies VehicleCategory as its ultimate sortal, as required for a
[state-declared type](examples/transport/README.md). Tonto accepted the
state and refuted `VehicleType.instances = {Vehicle}`. Two empty
extensions can belong to different classifiers. Encoding the classifier
itself as its extension would get this case wrong.

## 5. What comes from finiteness?

The [orders example](examples/structures/comparison.axioms) separates
uniqueness of a top from existence. Consider one lattice and restrict
the domain to its nonempty set of elements. Unique ownership and the
`within` invariant keep both directions of the order inside that set.

Antisymmetry suffices for `Lattice.oneTop`. Default cvc5 returned
unknown on `one_top_default`. With enumerative instantiation it proved
`one_top` in under 1 ms. This option changes the search strategy and
imposes no fixed number of elements.

The first-order theory admits infinite lattices with no top, such as
the integers in their usual order. A Tonto state is finite. In a nonempty
finite partial order one can start anywhere and ascend strictly until
there is no larger element. Transitivity and antisymmetry prevent a
repeat. This supplies a maximal element m. For every x the join of x
and m lies above m and must equal m. Hence x is below m.

The runner supplies the existence of a maximal element as
`finite_maximal`. The core of `top_with_lemma` uses it, the lattice
definition and the negated goal. **The solver proves the last step.
The argument from finiteness supplies the first.** Dropping the lattice
condition admits incomparable elements with no top (`no_lattice`).

### Same first-order obligations, three engines

The `--peers` run supplies the same declarations and assertions to the
three engines on six problems in their common first-order fragment.
Solver options differ. The run does not translate native cvc5 set or
closure operators into another engine's approximations.

| Negated claim | cvc5 | Vampire | Z3 |
|---|---|---|---|
| `edge_lemma` | Unsat | Unsat | Unsat |
| `three_steps` | Unsat | Unsat | Unsat |
| `power_population` | Unsat | Unsat | Unsat |
| `one_top` | Unsat | Unsat | Unsat |
| `top_direct` | Unknown | Unknown | Unknown |
| `top_with_lemma` | Unsat | Unsat | Unknown |

The agreement on the first four makes these useful regression tests.
The result on maximality suggests keeping finite-state lemmas available
to more than one prover, with a record of why each lemma applies.

## 6. Reproduce the study

From the repository root after building the language, use an isolated
Python environment. The recorded run used Node 23.9.0, Tonto 0.9.4,
Python 3.13.7, cvc5 1.5.0, Vampire 5.1.2 and Z3 4.15.4.

```sh
npm run build -w packages/language
work=$(mktemp -d)
python3.13 -m venv "$work/env"
"$work/env/bin/python" -m pip install cvc5==1.5.0
"$work/env/bin/python" docs/examples/semantics/check_cvc5.py \
    --out "$work/results" --milliseconds 3000 --compare 3 --peers
```

- Omit `--compare` and `--peers` to run just cvc5 and the two Tonto
  replays. The optional comparisons use Vampire and Z3 on PATH or
  the `VAMPIRE` and `Z3` environment variables.
- `--compare 3` runs the CLI on the six division queries, the three
  transport queries and the listed conjectures and independence claim
  of sets and orders. It requires an admissible saved state for each
  ontology. Some extra CLI claims, including `Numeral.ordered`, have
  no cvc5 translation in the study.
- `--out` saves the SMT-LIB problems, JSON results, models, named core
  entries, replayed states and optional CLI reports. A core is relative
  to the supplied definitions and the encoding choices. It need not be
  minimal. The experiment does not check a proof certificate.
- The run produced **13 unsat, 9 sat and 5 unknown** across 27 calls.
  These include intermediate lemmas, alternative encodings and controls.
  All 22 fixed expectations passed. Five probes record where a strategy
  ran out of time or returned incomplete. Only the two replayed models
  count as refutations of the original queries.

The [set and relation reference](https://cvc5.github.io/docs/cvc5-1.5.0/theories/sets-and-relations.html)
explains the native operators and the limitations with quantifiers.
See also the [solver options](https://cvc5.github.io/docs/cvc5-1.5.0/options.html)
for `enum-inst`, `finite-model-find` and `tlimit-per`. Finite model
finding helps seek examples. It does not establish the mathematical
premise behind the maximal-element argument.

## 7. Integration decision

1. Target set membership, inclusion, union, intersection, singleton
   insertion and cardinality first. Preserve the reasons that authorize
   expansion of a closed classifier list. Keep the arithmetic fragment
   limited to integer counts until Tonto's rational semantics are covered.
2. Try distinct witnesses for small constant bounds. Check proposed
   edge lemmas independently and carry their assumptions into the result.
   If a proof step fails, leave dependent claims undecided.
3. Keep the existing proof and counterexample paths. A separate solver
   result should carry scope, premises and all extra lemmas. Reject a
   proposed counterexample unless the evaluator accepts the state and
   confirms the original query is false.
4. Before enabling a backend, test automatic selection of premises on
   unseen ontologies, including imports, open hierarchies and invalid
   states. The present four projections are specific to their examples.
   They provide no coverage claim for arbitrary theories, sums, histories
   or all forms of specialization.

The natural integration point is the [resolved theory](../packages/language/src/state/theory.ts)
before [TPTP generation](../packages/language/src/state/tptp.ts). Once
counts have been encoded by numbering witnesses and paths by first-order
axioms, the structure that made the successful translations possible
is harder to recover.
