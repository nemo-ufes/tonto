# What the formal experiments tell us about Tonto

**Design experiments for the relational and instances proposals**

## Findings across the techniques

What follows about **all instances of a categorizer** from a list of
some of them? Four experiments distinguish what the structural rules
require, what the logic entails and what the gUFO export can assert.

| Finding | Consequence for the proposals |
|---|---|
| [Alloy with dynamic membership](#dynamic-membership-and-enumeration) | Exactly one classification per bicycle can coexist with an additional, currently empty classifier. Preserve MLT-07 as a structural rule. Its logical justification needs an extra premise about when a classifier can have instances. |
| [Actual gUFO output](#what-the-gufo-export-asserts) | The gUFO export now distinguishes a partition of the named specifics from an exact-one restriction across the categorizer. The example below reproduces the earlier overstatement. |
| [Instantiation in plain OWL and gUFO](owl-instantiation.md) | A known classifier can connect membership to a property even in an open list. Test qualification at the same instant, closure of the list and distinctness of names separately. |
| [Alloy with a reverse minimum](#the-bound-at-the-other-end) | A positive minimum of cars per model can rule out proper specialization between partitioners independently of rigidity. This is narrower than the removed prohibition. |

The remaining studies support existing decisions or expose work for the
implementation. They give no reason to choose a single solver for all
the tasks.

| Evidence | What to carry into implementation |
|---|---|
| [WebAssembly bundling](wasm-solvers.md) | Bundle Z3 lazily with preserved loader assets and serialized access. A Node-compatible cvc5 loader can extend finite-set coverage. |
| [cvc5, Vampire and Z3](cvc5.md) | Recover set operations for counts. Prove local edge constraints before reasoning about paths. Recheck counterexamples from a weaker theory in Tonto. |
| [Datalog](datalog-semantics.md#5-why-stratification-alone-is-insufficient), [Alloy and FO[·]](#1-the-sale) | Preserve both directions of definitions. Prove the endpoint rewrite structurally, retain the original checks and reject residual cycles. Compare invalid inputs as well as computed tuples. |
| [IDP-Z3](#2-what-can-be-inferred) | Distinguish a forced answer, a possible witness and a complete state. Assemble the allowed kinds before inferring a unique one. |
| [SPARQL translation](relational-extension.md#97-what-the-gufo-export-writes) | Count by Tonto value, preserve empty bindings under negation and keep assertions apart from computed triples. These are translation requirements. A full SPARQL evaluator remains to be tested. |
| [SHACL and RDFS](temporal-integration.md#a-participant-who-has-died-in-the-rdf-snapshot-layer) | Restoring a deceased participant's present class subjects her to current obligations. A history needs evidence of past qualification. Its RDF representation remains open. |
| [Temporal Alloy trace](#4-what-survives-settlement) | The old format example motivated TIME-09. Types persist and approvals can lapse. The trace exercises the superseded assumption. |

[Canonicality](design-decisions/multi-level-modeling.md#mlt-12-canonical-power-types)
also affects [navigation](design-decisions/multi-level-modeling.md#mlt-19-navigation-by-proper-specialization).
When VehicleModel specializes VehicleType by T13, both
`VehicleModel.supertypes` and `VehicleModel.supertypes+` include
VehicleType. Test the same hierarchy with the implied edge omitted
and explicitly written. Navigation, membership, identity checks and
power type consequences must agree. An RDF subclass path over written
edges alone can miss an implied specialization.

## Reading the experiments

A sale has two parties. Requiring exactly two partners recovers the
expected answer. So does requiring each party named on a position to
be a partner. Add a third party and the difference becomes visible.
The count permits **three choices** of whom to leave out. The endpoint
obligations identify **all three** and expose the count violation.

That is the main lesson for the evaluator. Preserve **why** a result
follows. A unique answer on one example gives too little information
to decide how to compute a definition on the next state.

These are small, hand-written translations. [Alloy 6](https://alloytools.org/alloy6.html)
searches for competing interpretations and temporal counterexamples.
[FO[·] in IDP-Z3](https://docs.idp-z3.be/en/stable/introduction.html)
lets us compare equivalences with inductive definitions, enumerate
completions and ask what follows in all of them. The
[Datalog study](datalog-semantics.md) starts from ordinary facts and
computes extensions. All three studies use the same sale.

| Question | Experiment |
|---|---|
| Does one input determine one result? | [The sale in both tools](#1-the-sale) |
| Can the evaluator supply a missing witness? | [Loans and kinds in IDP-Z3](#2-what-can-be-inferred) |
| What does the structural table add? | [Bicycle styles in Alloy](#3-when-two-styles-exhaust-the-categorizer) |
| Which evidence must survive a change? | [Two events in Alloy](#4-what-survives-settlement) |
| What should we implement first? | [Architecture recommendations](#5-implications-for-implementation) |

[Run the checks](#6-reproduction) from the repository root. The proposals
remain authoritative. These experiments change no language rule.

## 1. The sale

Start after following the independent position links in the
[exchange](instances-extension.md#61-the-partners-to-an-exchange).
Each of Goods, Price and Sale reaches Ana and Bo. Consider the
[variant definition](endpoint-dependencies.md#1-what-forces-the-answer-in-the-sale)
where a person is a partner iff some relator mediates that person.
Mediation itself requires the target to be a partner.

Let H be the six reachable pairs, P the set of partners, R the
mediation relation and E the people independently required to be
partners. In this first example everyone is eligible.

```text
R = { (r,p) in H | p in P }
P = range(R)
E ⊆ P
```

The [Alloy model](examples/semantics/partners.als) and the
[FO[·] theory](examples/semantics/partners.idp) agree on every
extension of P and every pair of R in the five shared cases.

| Conditions on the same paths unless indicated | Possible partner sets | Solutions |
|---|---|---|
| Equations alone | ∅, {Ana}, {Bo}, {Ana, Bo} | 4 |
| Require Ana | {Ana}, {Ana, Bo} | 2 |
| Require both parties | {Ana, Bo} | 1 |
| Require exactly two per relator, no endpoint obligations | {Ana, Bo} | 1 |
| Require both parties but remove all paths to Bo | None | 0 |
| Add Cy to all paths, require exactly two, no endpoint obligations (Alloy) | {Ana, Bo}, {Ana, Cy}, {Bo, Cy} | 3 |
| Same three candidates, require all three and exactly two (Alloy) | None | 0 |

The count-only rows deliberately remove information that the actual
sale supplies. In the last row the evaluator can still compute the
partners and report the offending bound. An unsatisfiable conjunction
alone gives the modeler less help.

### Two answers on one input

Alloy's `ambiguous` asks for two distinct answers **sharing a single
Input**. It finds disagreement. With both endpoint obligations,
`determined` finds none. The separate `endpoints` run establishes that
a solution exists. Otherwise an inconsistent input would pass the
disagreement test too.

The next three checks vary the paths, eligible domain D, independent
alternative B and endpoint obligations E. They use up to three people
and exactly three relators. Under the coverage condition
`D ∩ range(H) ⊆ B ∪ E`, take `U = D ∩ (B ∪ range(H))`.

| Check | Counterexample sought | Found |
|---|---|---|
| `CoveredPathsDetermine` | Two answers disagree on P or R | No |
| `Construction` | The constructed answer satisfies all conditions while E extends outside U, or fails despite E being contained in U | No |
| `Agreement` | An existing solution differs from that construction | No |
| `guardMatters` | Using H directly adds pairs after membership was uniquely determined | Yes |

In `guardMatters` only Ana is eligible and required. Bo is reachable.
Publishing H would expose three spurious links to Bo. In
`Construction` there are zero answer objects so even inconsistent
inputs remain available for testing the candidate computation.

The [algebraic proof](endpoint-dependencies.md#2-a-precise-fragment)
establishes the general result. The bounded checks exercise the
translation. The [static rule](relational-extension.md#831-resolving-an-endpoint-dependency)
still requires a proof from the declarations for **every branch**.

### What the rule arrow changes

The IDP-Z3 file holds three versions of the same small calculation.
The [FO[·] language](https://docs.idp-z3.be/en/latest/FO-dot.html)
distinguishes logical equivalences from rules in a definition.

| Encoding | Without obligations | Require Ana and Bo | Require both, remove paths to Bo |
|---|---|---|---|
| Two equivalences | Four answers | Six pairs | No solution |
| One positive recursive definition | Empty P and R | No solution | No solution |
| Compute P from paths, then guard R | Six pairs | Six pairs | No solution |

The positive rules start with no
partners and no mediations. Neither rule supplies a first fact. Adding
the obligations as constraints rejects that result. They cannot seed
the definition. This reproduces the [Datalog finding](datalog-semantics.md#a-counterexample-with-four-fixed-points)
even in a tool that can also solve the original equations.

The last row has its own trap. Without the obligations it silently
selects one of four answers. Apply the rewrite only after proving
coverage, then keep the endpoint checks. The missing path to Bo must
still produce a violation.

## 2. What can be inferred?

### Ana must have borrowed a bicycle

The [fleet theory](examples/semantics/fleet.idp) isolates the loan
fragment of the [fleet example](instances-extension.md#1-a-fleet-and-one-of-its-states).
There are two people, one bicycle and two distinct possible loan
identities. Each active loan has one borrower and the bicycle. The
bicycle admits at most one loan. Inactive slots contribute no loans.
Giving an exact borrower relation suffices to fix this whole fragment.

| Input | Completions | What follows |
|---|---:|---|
| Leave loans open | 5 | No loan, or either person borrowing via either slot |
| Assert Borrower(Ana) | 2 | Ana borrows bike17. Either loan identity works. |
| Assert borrows(Ana, bike17) | 2 | Ana is a borrower. Either loan identity works. |
| Supply the empty borrower relation | 1 | Neither person borrows |
| Add either claim to that empty relation | 0 | The claim fails |
| Supply L1 with Ana and assert Borrower(Ana) | 1 | The loan supports the claim |
| Supply L1 with Bo and assert Borrower(Ana) | 0 | Bo's loan cannot support Ana's claim |
| Supply both loans with Ana | 0 | Two loans violate the bound even though they yield one material pair |

With the claim asserted and the loans open, IDP-Z3 propagates the material pair
while leaving each slot undecided. This gives **one answer to the
query across two models**. The identity of the bicycle follows from the
one-bicycle scope. No such inference is warranted in an unrestricted
fleet. Selecting the first model would invent a particular loan.

In a complete state, compute from the supplied ordinary relations and
[check the claim](relational-extension.md#29-assertions-about-defined-types-and-members).
In an open theory, the same claim can constrain the completions. Neither
operation authorizes insertion of a loan into the user's state.

### Acme needs an ultimate sortal

In the [registry](instances-extension.md#37-identity-and-joint-classification),
Acme instantiates Agent and LegalEntity. These have no common supertype
in the example. The [identity theory](examples/semantics/identity.idp)
takes the assembled specialization graph as input. Corporation and
Cooperative specialize both types. A third kind specializes only Agent.

| Available common kinds | Additional assertion | Completions | Consequence |
|---|---|---:|---|
| None | — | 0 | Inconsistent for this fixed vocabulary |
| Corporation | — | 1 | Infer Corporation |
| Corporation, Cooperative | — | 2 | Neither choice is forced |
| Both | Corporation | 1 | Exclude Cooperative |
| Both | Both | 0 | Conflicting ultimate sortals |

The third kind is always excluded. In the two-choice case propagation
can exclude it while withholding both positive choices. A complete
state still needs enough information to determine Acme's kind.

The host supplies the permitted kinds **after** resolving state-local
declarations and their higher-order grounding. The solver neither
introduces a kind nor proves that the list is exhaustive. In particular
the zero row cannot refute the open ontology, which allows Registry
to introduce Corporation through OrganizationKind. See
[INS-07](design-decisions/instances-and-identity.md#ins-07-inference-by-elimination-needs-an-exhaustive-candidate-set).

## 3. When two styles exhaust the categorizer

Take the [two-style ontology](instances-extension.md#36-closing-a-higher-order-extension).
A bicycle can instantiate MountainBike, RoadBike or both, subject to
the generalization set. Could BikeStyle also admit another classifier?

The [Alloy model](examples/semantics/styles.als) uses one probe for
one possible bicycle's set of styles. Probes can witness different
possibilities. They need never occur together in a state. For each
combination of modifiers and declared bounds, try the listed styles
alone, then try adding one extra style.

Both experiments require each style to have a possible instance.
An incomplete set needs a possible bicycle outside the list. An
overlapping set needs a possible bicycle in both listed styles.
Completeness and disjointness constrain the **list**. Multiplicity
counts **all** styles of a bicycle.

1. **Bounds** applies only the necessary cardinality restrictions
   contributed by the multiplicity.
2. **Pattern** also asks for a possible bicycle with no style for a
   zero minimum and one with multiple styles for an unbounded maximum.
   These extra witnesses reconstruct the structural outcomes of
   [Table 3](language-design.md#multiplicities-and-categorizers).
   Applying them to arbitrary association ends would conflict with
   [MLT-06](design-decisions/multi-level-modeling.md#mlt-06-multiplicity-bounds-can-be-strengthened).

Each cell shows **bounds → pattern** where the two differ. E means
only the list works (enumerated), N only the expanded vocabulary works
(non-enumerated), S both work (silent), I neither works (invalid).

| At BikeStyle | Complete disjoint | Incomplete disjoint | Complete overlapping | Incomplete overlapping |
|---|---|---|---|---|
| `[1]` | E | N | I | I |
| `[0..1]` | **E → I** | S | I | I |
| `[1..*]` | **S → N** | N | S | N |
| `[*]` | **S → I** | **S → N** | **S → I** | S |

All 16 pattern outcomes agree with the structural table. **Five cells
change** under ordinary multiplicities. Three involve completeness
paired with zero. The other two involve disjoint specifics and the
possibility of multiple styles.

For example, with complete disjoint specifics and `[1..*]`, the
profiles `{MountainBike}` and `{RoadBike}` suffice for the bounds.
They leave no way to witness multiple styles. Adding the profile
`{MountainBike, Extra}` supplies that witness without overlapping
MountainBike and RoadBike. The ontology must leave room for Extra.
A state can still list just the first two styles. The evaluator must
never create Extra to satisfy a population check.

These 64 searches keep the categorizer's membership fixed. See the
[dynamic comparison](#dynamic-membership-and-enumeration)
for the scope of the enumeration result. The searches use at most
seven probes each. Three can witness
instantiability and four can witness a gap, overlap, absence and
multiplicity. This abstraction assumes independent bicycle choices.
It omits cross-bicycle constraints, time and arbitrary ontology axioms.
With no matching association there is no structural table lookup.
An existing association with an omitted bound uses the `[1]` row.

### Dynamic partitioners

Does the original dynamic MLT theory prohibit specialization between
partitioners of one base? The [two-world example](examples/semantics/partitioners.als)
checks this separately from the Tonto translations. In each world
only one model has a car. CarModel and PopulatedCarModel both partition
Car. The latter properly specializes the former. Alloy finds a witness
that falsifies T14 with ten entities and two worlds. The worlds carry
no temporal ordering.

In the same scope, Alloy finds no counterexample to
`DifferenceIsEmpty`. The assertion ranges beyond the example. The
[argument for T14′](design-decisions/multi-level-modeling.md#mlt-14-categorizer-rigidity-and-t14)
explains the result without a scope bound. The case of two rigid
partitioners remains open.

### The bound at the other end

Consider two declarations for the same base B. P properly specializes
Q and each B must instantiate exactly one classifier in each of P and Q.
[T14′](design-decisions/multi-level-modeling.md#mlt-14-categorizer-rigidity-and-t14)
requires every classifier in Q outside P to have an empty extension
where both partitions apply.

Now require each Q classifier to have at least one B. This is the
lower bound at the **B end** of the association from B to Q. Every Q
classifier is a specialization of B. It must therefore belong to P
while these constraints apply. If the bounds apply throughout coexistence,
they exclude the possible difference required by
[proper specialization](design-decisions/multi-level-modeling.md#mlt-10-specialization-is-an-essential-refinement).
No assumption of rigidity was used.

For CarModel, the base end `[*]` permits an empty model. Both
`[1..*]` and the omitted bound (default `[1]`) rule it out.
A minimum only for PopulatedCarModel leaves unpopulated models outside
it unconstrained. The direction matters.

The [additional Alloy runs](examples/semantics/partitioners.als)
use eleven entities and two worlds. The narrower classifier is free
to vary subject to the indicated conditions.

| Command | Assumptions | Solution |
|---|---|---|
| `optionalCars` | Both partitioners and proper specialization, no reverse minimum | Yes |
| `widerOnly` | Wider partitioner and a car for each of its models | Yes |
| `mandatoryCars` | Both sets of assumptions together | No |

This identifies a possible targeted check. First establish when the
two partitions and the reverse minimum apply together. The
[rigid case](design-decisions/multi-level-modeling.md#mlt-15-rigid-partitioners)
without a reverse minimum remains open.

### Dynamic membership and enumeration

The 64 style searches above used a **fixed** set of styles across
probes. For each style they required a possible bicycle of that style
while it belongs to the categorizer. Dynamic MLT allows those two
memberships to vary independently. The
[second two-world experiment](examples/semantics/dynamic_categorization.als)
keeps the complete disjoint list Left and Right fixed. Both specialize
Base. H categorizes Base.

| World | Left instances | Right instances | Extra instances | H instances |
|---|---|---|---|---|
| W1 | a | b | Empty | Left, Right, Extra |
| W2 | a | b | a | Left, Right |

In W1 Extra counts as an instance of H but classifies no base
individual. In W2 Extra classifies a, yet falls outside H. Thus a
and b each instantiate exactly one member of H in both worlds.
Every type has a possible instance. The list still fails to exhaust H
in W1. This example varies membership in a **dynamic** H. The earlier
BikeStyle example uses an ultimate sortal.

Alloy finds this model (`variable`) under the original dynamic MLT
axioms. Requiring rigid H while preserving the partition makes this
particular example impossible (`fixed`). Keeping H rigid and allowing
overlap instead succeeds (`overlap`). Each run uses eleven entities
and two worlds.

The structural table in [MLT-07](design-decisions/multi-level-modeling.md#mlt-07-when-a-categorizer-is-exhaustive)
still excludes Extra for `[1]` with a complete disjoint list. That
exclusion is an additional Tonto commitment. For this cell one
sufficient premise for a logical derivation would require each
admitted extra classifier to be possibly populated **while it belongs
to H and the list and bound apply**. Requiring this of all categorizers
would rule out useful classifications of empty types. The experiment
makes no such proposal.

Tonto instead combines the structural exclusion with
[essential membership of the listed specifics](design-decisions/multi-level-modeling.md#mlt-16-essential-membership-in-a-named-categorizer).
In the enumerated case these two commitments
[entail rigidity of H](design-decisions/multi-level-modeling.md#mlt-17-rigidity-under-exhaustive-enumeration).
An exact-one association on its own still permits dynamic partitioners.

### What the gUFO export asserts

The [gUFO definition of partitioning](https://nemo-ufes.github.io/gufo/)
counts all classifiers in H. The `overlap` run provides a witness
against inferring this property from a complete disjoint list alone.
In W2, a instantiates Left and Extra. Exactly one is listed, but two
belong to H. Even rigid H allows this when there is no upper bound of one.

I checked the [two-style example](instances-extension.md#36-closing-a-higher-order-extension)
with `TontoSession.gufoText`. The input declared Bicycle, BikeStyle,
MountainBike and RoadBike, the complete disjoint set with BikeStyle as
categorizer, and the association variants below. No explicit enumeration
invariant was present. All three inputs passed structural validation.

| Bound at BikeStyle | Earlier gUFO export | Current gUFO export |
|---|---|---|
| No association | `gufo:partitions` | `gufo:categorizes` |
| `[1..*]` | `gufo:partitions` and `gufo:categorizes` | `gufo:categorizes` |
| `[1]` | `gufo:partitions` | `gufo:partitions` |

The [generalization set mapping](gufo-mapping.md#6-specialization-and-generalization-sets)
and [association mapping](gufo-mapping.md#7-types-of-types) now
contribute evidence for one predicate per pair in each ontology.
The same exact-one test governs which categorizers trigger the
additional pairwise disjointness checks. The listed specifics retain
their own coverage and disjointness. The [regression tests](../packages/language/test/gufo.test.ts)
also cover omitted bounds and complementary restrictions.

## 4. What survives settlement

**Historical experiment.** The format rows below test the earlier
assumption that a type could cease to exist. [TIME-09](design-decisions/temporal-semantics.md#time-09-types-are-created-and-persist)
supersedes that assumption. The trace is retained to explain the
change. The participation example still applies.

The [temporal model](examples/semantics/history.als) combines two
independent examples on one fixed four-step trace. A graduation and
an examination settle together for convenience. Identities are stable.
The instantiation relation varies, and a type can itself be an instance.
The last step repeats indefinitely.

| Phase | Mary is a Person | Mary graduated in G1 | Mary is a Graduate | Exam1 instantiates FormatX | FormatX is an ExaminationFormat |
|---|---|---|---|---|---|
| Events occurring | Yes | No | No | Yes | Yes |
| Events settled | Yes | Yes | Yes | Yes | Yes |
| Mary has died | No | Yes | No | Yes | Yes |
| FormatX abolished | No | Yes | No | Yes | No |

Alloy finds a trace and confirms the expected Graduate extension at
every step. It gives a counterexample to requiring every participant
to be a current Person. Mary still counts for G1 after death. Her
historical qualification and her current classification answer
different questions. See [settled participation](temporal-integration.md#settled-participation).

The second example exposed a conflict in the earlier proposal. Restrict instantiation
to current examinations and current formats. After abolition,
`FormatX(Exam1)` remains true but the restriction loses the pair.
Requiring exactly one such pair at every step after settlement makes
the trace impossible. Freezing the pair at settlement preserves the
count, but then the association can reach a former format outside its
current target domain.

The [original question](design-decisions/temporal-semantics.md#time-08-a-retained-classification-can-outlive-its-association-target)
led us to reconsider what the university withdraws. In the
[adopted interpretation](temporal-integration.md#classifier-lifetimes)
FormatX persists as an ExaminationFormat and can lose its approval.
The ordinary restriction then preserves the format pair. The Alloy
trace above tests the old hypothesis only.

## 5. Implications for implementation

I recommend a small TypeScript evaluator for complete states and
independent solver examples as reference tests. Keep the solvers
optional. Use the [same resolved declarations](relational-extension.md#12-implementation-roadmap)
for the axioms, the state and the queries. Preserve four distinctions
through evaluation.

| Keep separate | First regression test |
|---|---|
| Declared bounds and effective restrictions | Two listed styles satisfy the state query. Closing the ontology can still conflict with the structural pattern. |
| Original equivalences and the plan used to evaluate them | Check both against the sale, including the unreachable endpoint and three-party cases. |
| Ordinary evidence, claims and computed tuples | Report the missing support for Ana and the two distinct loans behind one pair. |
| Persistent identities, current membership and dated qualification | Retain Mary's participation without restoring her current Person membership. |

For the first implementation, run structural checks, assemble the
vocabulary, justify forced classifications, then evaluate definitions in
[dependency order](relational-extension.md#95-evaluation-order). Retain
the endpoint obligations and the source links that establish them.
Compare computed extensions and violations with the fixtures here.
Test the original equations independently of the optimized plan so
a shared error in rewriting cannot make both sides agree.

For a future verifier, distinguish a witness, a forced answer and
absence of a solution within stated bounds. To test whether a query
is determined, fix the ordinary input, establish existence, and ask
for two admissible completions disagreeing **on that query**. Two
different loans can give the same answer. Conversely, an inconsistent
theory admits no disagreement at all. Report the scope of the search
with the result, as required by [VER-01](design-decisions/verification.md#ver-01-separate-the-judgments-a-checker-can-make).

## 6. Reproduction

The [runner](examples/semantics/check.py) accepts either option
individually or both together. Tested with Python 3.13, IDP-Z3
`idp-engine` 0.12.2, Java 25 and the
[Alloy 6.2.0 distribution JAR](https://repo.maven.apache.org/maven2/org/alloytools/org.alloytools.alloy.dist/6.2.0/org.alloytools.alloy.dist-6.2.0.jar).
With the JAR downloaded, run from the repository root.

```sh
python3.13 -m venv /tmp/tonto-study
/tmp/tonto-study/bin/python -m pip install idp-engine==0.12.2
/tmp/tonto-study/bin/python docs/examples/semantics/check.py \
  --alloy /path/to/org.alloytools.alloy.dist-6.2.0.jar --idp
```

The runner creates the 64 style commands and Alloy receipts in a
temporary directory. A successful Alloy `run` finds a witness. A
successful search in a `check` finds a counterexample. The commands
declare which outcome to expect. IDP-Z3 must finish enumerating each
case. The runner checks the extensions and compares propagation on
selected predicates with agreement across all completions. A mismatch,
incomplete enumeration or failed solver invocation fails the run.

For the optional [partitioning experiments](#dynamic-partitioners),
download the original [dynamic MLT module](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als)
and add `--mlt /path/to/mlt_dynamicclassification.als` to the Alloy
invocation above. The runner copies it beside both example modules
in the temporary directory and checks the stated outcomes.

The solver examples contain no generated translations from Tonto. They check
the indicated fragments within fixed scopes. For the separate Datalog
suite, follow the [Soufflé instructions](datalog-semantics.md#1-run-the-examples).
