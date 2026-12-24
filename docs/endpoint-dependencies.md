# When a defined relation can establish its endpoint type

**Rationale for [relational §8.3.1](relational-extension.md#831-resolving-an-endpoint-dependency).**
This note derives the condition under which the proposal eliminates
an apparent cycle. The specification fixes the supported path forms.

**Recommendation.** Compute the possible witnesses independently.
Prove that every eligible witness is already required to have the
endpoint type. That determines membership. Then evaluate the original
relation over its declared domains. These are two different questions.
Even a unique answer for membership need not justify removing a type
restriction from the relation.

## 1. What forces the answer in the sale?

In the [exchange ontology](relational-extension.md#77-the-parties-to-an-economic-agreement)
a person qualifies as an agreement partner through a position held
or owed to them. Consider replacing just that definition with

```tonto
role AgreementPartner specializes Person
    iff some mediatedBy
```

Both specialized mediations have `AgreementPartner` as their target.
The general mediation is their [covering union](relational-extension.md#213-definitions-from-covering-redefinitions).
How can the evaluator know which partners to consider before it knows
whom the relators mediate?

Trace a particular witness in the [sale](instances-extension.md#61-the-partners-to-an-exchange).
The goods pair contains the delivery commitment. Ana bears it. The
asserted `bearer` link ends at `AgreementPartner`, so every satisfying
interpretation already requires Ana to be a partner. This obligation
exists even if we temporarily set aside **all** the mediation definitions.
The same argument applies to the counterparty, to both ends of the
claim and to the other position pair.

Let `H` contain the pairs of relators and people reached through these
positions before applying the partner restriction. Let `E` contain
every bearer and counterparty on the independently supplied position
links. Keep their identities even if an endpoint check will fail.

- Every target in `H` belongs to `E`. Every path terminates in one of
  the two asserted links. Passing through an agreement adds no new
  kind of target.
- The endpoint axioms require every member of `E` to be a partner.
- The proposed `iff` requires every partner to be a person reached
  by a mediation, hence a target in `H`.

Consequently, in every satisfying interpretation,

```text
range(H) ⊆ E ⊆ AgreementPartner ⊆ Person ∩ range(H) ⊆ range(H).
```

All four sets coincide. This explains why the
[four solutions of the equations alone](datalog-semantics.md#a-counterexample-with-four-fixed-points)
leave only one choice after applying the endpoint axioms. The bound
of two plays no part in the proof. In the three-person variant the
same reasoning identifies all three partners. The agreement then
fails the count check.

The reverse implication matters too. An independently supplied position
whose bearer is unreachable through any pair would still impose an
endpoint obligation. Keep that failure visible. Do not create a pair
or accept a claimed mediation to make the obligation true.

## 2. A precise fragment

Orient the relation so the type being defined occurs on the right.
For a source type being defined, transpose the relation throughout.
Write `P` for the unknown extension. Resolve the following independently
of the component containing `P`.

| Symbol | Meaning | In the sale |
|---|---|---|
| D | Candidate domain, with all supertype and nature restrictions | People |
| H | Witness pairs with the opposite domain and all independent filters applied | Pair and agreement paths to position parties |
| W | Range of H | People reached by those paths |
| B | Independent alternative in the membership condition, empty if absent | Empty |
| E | Individuals required to instantiate P by independent endpoint axioms | All position bearers and counterparties |

The two definitions and the independent obligation have the following form.

```text
R(P) = { (x,y) in H | y in P }
P    = D ∩ (B ∪ range(R(P)))
E    ⊆ P
```

For example, `B` can express a separate way of qualifying via an
ordinary contract. A definition may read the computed relation for
existence. The relation body must admit the displayed factorization.
An explicit test of another entity's membership in `P`, a count of
members of `P`, or a filter depending on `P` elsewhere in the path
requires separate analysis.

### All solutions, without a fixed-point convention

Define two sets from independent inputs.

```text
L = E ∪ (D ∩ B)
U = D ∩ (B ∪ W)
```

**Claim.** Exactly the sets `P` satisfying `L ⊆ P ⊆ U` solve the three
conditions above, with `R` then uniquely determined by `P`.

**Proof.** Projection through the guard gives
`range(R(P)) = W ∩ P`. The right side of the membership equation
therefore equals `(D ∩ B) ∪ (D ∩ W ∩ P)`. Equality requires all
of `D ∩ B` in `P`, and every member of `P` in `U`. The endpoint axiom
adds `E` to the lower bound. Conversely, for any set between the
bounds, both disjuncts are contained in `P`. Each member of `P` is in
`D` and either belongs to `B` or witnesses the second disjunct through
`W ∩ P`. This proves both directions.

| Bounds for one input | Consequence for this fragment |
|---|---|
| A member of L lies outside U | No solution. The offending member lies in E and lacks a candidate restriction or a qualifying reason. |
| L equals U | Exactly one solution, with the declared endpoint guard applied to H. |
| L is a proper subset of U | Each subset of the gap can be added to L. Other axioms might narrow the choices. |

This calculation uses the two definitions and the indicated endpoint
obligations only. Later structural checks and invariants can reject a
solution. A gap alone does not prove that the full ontology has two models.

### A sufficient static test

Before seeing the population, prove the following inclusion from
the resolved paths and independent evidence.

```text
D ∩ W ⊆ B ∪ E                 equivalently, U ⊆ L
```

This is the direction that rules out ambiguity. The converse is an
obligation to check on the state. In particular, avoid clipping `E`
to `D`, which would hide an invalid endpoint.

Under that proof the original three conditions are equivalent to

```text
P = U
E ⊆ U
R = { (x,y) in H | y in U }
```

Indeed, every solution has `L ⊆ P ⊆ U ⊆ L`. Conversely, if `E ⊆ U`,
then `L ⊆ U` and the solution follows by the claim. This establishes
equivalence for all fixed independent inputs, including rejection
when no solution exists. Substituting these equations leaves the
other axioms in force. The proof is pointwise and does not require a
finite universe. Evaluation still assumes a finite state.

**When can the entire relation be computed before membership?**
The equality `R = H` additionally requires `W ⊆ P`. The sale meets
this stronger condition in every valid state because `W ⊆ E`.
The sufficient static test alone only covers candidates in `D`.
Keeping the final guard works in both cases and preserves evidence on
invalid input.

## 3. Recognizing the case in the dependency graph

The proposal admits a deliberately small syntactic fragment. The
inclusion above is the proof goal. The following tests discharge it
without running a theorem prover.

1. **Find the component.** Resolve auxiliaries, inverse orientations,
   grounds and covers as in [§8.3](relational-extension.md#83-dependency-analysis).
   Require one defined classifier `P` in the cyclic component. Its
   predicate is an existence test on the relation, optionally joined
   by `or` to an independent predicate. Identify all dependencies,
   including endpoint domains and possible higher-order receivers.
2. **Factor out the guard.** Temporarily replace just the implicit
   endpoint restrictions on `P` by a symbolic condition on the same
   individual. Require the remaining relation computations to be
   acyclic. A union distributes over that condition. A prefix join
   preserves it when the restricted individual remains the final
   value. Multiple copies of the same guard reduce to one. Reject
   this transformation if the value changes, a branch can bypass the
   guard, or any other read of the component remains unresolved.
3. **Prove each branch.** Accept positive paths ending in
   an independently supplied ordinary end typed exactly by `P`.
   Use its raw targets as obligations in `E`, as in
   [§2.8](relational-extension.md#28-endpoint-axioms-and-evidence-in-a-state).
   A prefix or an independent filter can discard results. Neither
   adds a target outside that final end. Every alternative in a union
   needs proof. A matching independent disjunct `B` required on the
   final individual also suffices. A static type annotation on the very
   relation being computed supplies no evidence.
4. **Schedule and check.** Replace the cyclic computation by the
   independent witnesses, the candidate-restricted membership `U`,
   and the original guarded relation definitions in dependency order.
   Reject any remaining cycle. Preserve the source declarations and
   report the original cycle path if the proof fails. Never select a
   different interpretation based on the occupants of one state.

For the exchange the independent witnesses can be generated as follows.
The names follow the [earlier Soufflé example](examples/datalog-states.dl)
with the scenario column omitted.

```prolog
pairPath(P,A) :- pair(P), position(P,X), party(X,A).
agreementPath(G,A) :- agreement(G), pairs(G,P), pairPath(P,A).
reached(A) :- pairPath(_,A).
reached(A) :- agreementPath(_,A).
partner(A) :- person(A), reached(A).
atPair(P,A) :- pairPath(P,A), partner(A).
atAgreement(G,A) :- agreement(G), pairs(G,P), atPair(P,A), partner(A).
mediates(P,A) :- atPair(P,A).
mediates(G,A) :- atAgreement(G,A).
badEndpoint(X,A) :- party(X,A), !partner(A).
```

In the agreement path the same `A` passes through both restrictions.
Expanding the definition of `atPair` shows why one guard suffices.
The transformation uses the specific pair end. Reading the general
union in the agreement's own definition would leave a separate cycle.

For diagnostics retain the actual position link, its orientation
and source location. Check the original role equivalence, bounds,
coverage, branch equalities, invariants and claims on the completed
results. If `E ⊈ U`, show the member, the requiring link and the failed
candidate test or absent path. Any computed rows then describe a
failed attempt, never a satisfying state. Preserve the ordinary
supertype and provenance rules in
[§2.9](relational-extension.md#29-assertions-about-defined-types-and-members).
A claim about a defined classifier or association cannot act as a
terminal path witness. This analysis leaves the static and temporal
checks on the original declarations intact.

## 4. Counterexamples and limits

| Change | Why the distinction matters |
|---|---|
| Only Ana is an eligible employee. The raw path reaches Ana and Bo, and an independent qualification already covers Ana. | With `D = B = {Ana}` and `E = {}`, both bounds equal `{Ana}`. Dropping the guard would also link Bo. |
| A path ends at Person and only some people are managers. | An ordinary Person endpoint supplies no Manager obligation. Treating all reached people as managers can accept an unsupported classification. |
| One branch reaches a required partner and another can reach anyone. | A proof for the first branch does not cover the second. With two eligible people, one required and both reached, there are two solutions before additional checks. |
| A required individual is outside D. | Even a person reached by the path can fail a second supertype or nature restriction. Report the endpoint violation. |
| A required individual has no witness and no independent qualification. | The membership equation excludes that person. Inserting the required membership would hide the missing witness. |
| A path passes through a required partner and then navigates to that person's employer. | The obligation concerns the partner. It cannot justify a guard on the employer. |
| A role is defined by having no such links, or its definition counts them. | The interval proof assumes an existential positive occurrence. Keep the existing cycle rejection. |

An empty population can make all inclusions hold accidentally. A
multiplicity may select a unique answer in a particular state. Neither
justifies accepting an otherwise unsupported definition. Mixed
asserted and defined redefinitions, new coverage proofs and general
recursive definitions remain separate questions.

## 5. Reproduce the finite check

Run the [Soufflé comparison](examples/endpoint-dependencies.dl) from
the repository root.

```sh
souffle -D - docs/examples/endpoint-dependencies.dl
```

Each of two sources can reach any subset of two individuals. Choose
`D`, `B` and `E` independently from the same four subsets. This gives
`4² × 4³ = 1,024` inputs. For each input the direct evaluator tries
all four proposed memberships, builds the guarded pairs and tests
both directions of the equation and the endpoint obligation. A
separate calculation uses only the bounds. Compare all 4,096 trials
and, when uniquely determined, the memberships and relation tuples.

| Input satisfies U ⊆ L (`covered`) | Solutions per input | Inputs |
|---|---:|---:|
| yes | 0 | 441 |
| yes | 1 | 400 |
| no | 0 | 54 |
| no | 2 | 120 |
| no | 4 | 9 |

The `difference` table should be empty. Its input identifier encodes
the two rows of `H`, then `D`, `B` and `E` as five base-four digits.
A digit of 1 selects the first individual, 2 the second, 3 both and
0 neither. Here `covered` tests the inclusion for a single input.
It says nothing about a generalization set or a proof for all states.

This checks the algebra independently of the path recognizer.
The [exchange experiment](datalog-semantics.md#5-why-stratification-alone-is-insufficient)
exercises the concrete paths. The [state preview](examples/exchange/README.md)
now evaluates both definitions of AgreementPartner. Its
[tests](../packages/language/test/state-exchange.test.ts) cover reversed
orientation, cycles, unproved paths, and embedded and standalone predicates.

The [dependency tests](../packages/language/test/state-dependencies.test.ts)
also exercise a club with a computed membership list. Compare
`includes(c, m) iff m in c.enrolled and c.open` with the same predicate
without the final test. If `enrolled` requires a Member, the link
still requires membership when the club closes. A closed club can
no longer supply a witness through that path.

The preview expands helpers and checks each positive path before
reading the state. It evaluates the resulting witness test with the
ordinary expression evaluator, then checks the original definitions.
An existential application over the whole opposite domain works in
either direction. An independent alternative can justify a wider
path when a conjunct tests that alternative on the same individual.
An explicit test of the role being computed still creates a cycle.
The preview makes no general attempt to solve recursive definitions.
