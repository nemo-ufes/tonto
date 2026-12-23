# Verification

[Decision index](README.md) · [State evaluation](../relational-extension.md#9-evaluating-a-state) · [Satisfiability and entailment](../relational-extension.md#10-satisfiability-and-entailment)

## VER-01 Separate the judgments a checker can make

**Accepted**

**Question.** What does passing a check establish? An early source of
confusion was that one formula can be evaluated in a state, asserted
as an invariant or proposed as a consequence of the ontology.

**Decision.** Report the scope and evidence of each judgment.

| Question | Decisive evidence |
|---|---|
| Are the declarations structurally compatible? | The declarations, their bounds and applicable structural rules |
| Does this state satisfy an invariant? | A complete interpretation, including computed extensions |
| Was an `addOnly` end preserved? | Comparable values for the same owner over the applicable interval |
| Did this process meet a deadline? | Attributed evidence up to and including the completing transition |
| Could a type have instances? | An admissible witness or a proof that none is possible |

**Reason.** A state with exactly two bike styles can satisfy the query
that enumerates them even when closing the ontology to those two styles
would violate the structural requirements. Conversely, two valid states
can jointly exhibit loss of a graduation from an `addOnly` end.

**Consequence.** Distinguish a false query, an invalid state, an
unsupported judgment and an outstanding obligation. A bounded search
with no witness settles only the search scope. A complete state does
not establish what is necessary in every alternative history.

[Interpretation and evaluation](../relational-extension.md#12-interpretation-entailment-and-evaluation) · [Temporal verification](../relational-extension.md#96-interpretations-and-time) · [MLT-07](multi-level-modeling.md#mlt-07-when-a-categorizer-is-exhaustive)

## VER-02 General proofs of necessary coverage

**Deferred**

**Question.** Can an ontology checker reject an incomplete set by
inspecting the visible ultimate sortals of its general type?

**Decision.** Keep the semantic requirement for a possible uncovered
instance. Defer general proofs that no such instance could exist.
Retain direct structural checks, including impossible overlap and
incompatible instantiation bounds.

**Reason.** In the Agent example the attempted argument assumed Person
and Organization exhausted the admissible kinds. The diagram established
only that they were listed. Another kind could be compatible through a
shared type, or a state could introduce one through a higher-order
classification. The missing premise was precisely what needed proof.

**Consequence.** Never offer `complete` as a forced repair on that
basis. Inferring one named entity's kind from an exhaustive candidate
set is a narrower task. For a declared complete set, still report an
actual uncovered instance and preserve direct reasoning about defined
specifics. Revisit the general question when a verifier can justify its
domain and permitted vocabulary extensions.

[Structural limits](../language-design.md#possibility-and-the-defaults) · [Defined specifics](../relational-extension.md#88-generalization-sets-over-defined-types) · [INS-07](instances-and-identity.md#ins-07-inference-by-elimination-needs-an-exhaustive-candidate-set)

## VER-03 Preserve independent evidence for definitions

**Accepted**

**Question.** Can ordinary closure rules run indiscriminately before
checking a definition?

**Decision.** Separate ordinary evidence, computed extensions, claims
and violations. Normalize inverses, retain provenance and compute in
dependency order. Use specialization to populate ordinary superrelations
from ordinary facts. Check an independently supplied general relation
against computed subrelations without silently repairing it.

**Reason.** Filtering Employment by the computed Worker extension
before finding workers erases their evidence. Conversely, counting
a claim of `borrows` as its own support invents a loan. A related
problem arises when the general end is defined by its complete set
of redefinitions. The sale's two position pairs support the same two
partners. A claim on the general end cannot supply a missing branch.

**Consequence.** A valid cover can compute the general relation by
union. Compare every applicable branch with the full result, including
an empty branch. A count alone can hide a mismatch. Keep details of how
the witnesses were obtained when reporting a violation.

[Evaluation order](../relational-extension.md#95-evaluation-order) · [Covering redefinitions](../relational-extension.md#213-definitions-from-covering-redefinitions) · [Datalog input distinctions](../datalog-semantics.md#2-what-the-input-commits-us-to)

## VER-04 A solvable endpoint dependency need not license recursion

**Accepted**

**Question.** If an association requires a partner at its endpoint and
Partner is defined by that same association, should the evaluator use
the least fixed point or reject every apparent cycle?

**Decision.** Allow the restricted static elimination in relational
§8.3.1. Require independent grounds for the candidate domain and
proof for each contributing path. Check the original endpoint
restrictions and reject remaining definition cycles.

**Reason.** The circular sale equations alone have four fixed points.
The least one omits the partners. In the supported example the positions
independently require each bearer and counterparty to be a partner.
Widening just the counterparty to Person can remove that proof even if
today's data happen to give the same answer.

**Consequence.** Compute membership from independent witnesses first.
Evaluate the original associations on their declared domains afterward.
Do not count provisional witness pairs. A backend may use recursion
for transitive closure without choosing a meaning for arbitrary
recursive user definitions.

[Endpoint rule](../relational-extension.md#831-resolving-an-endpoint-dependency) · [Proof and limits](../endpoint-dependencies.md) · [Four fixed points](../datalog-semantics.md#a-counterexample-with-four-fixed-points) · [Alloy and FO[·] comparison](../solver-studies.md#1-the-sale)

## VER-05 Preserve exactness across representations

**Accepted**

**Question.** Can an OWL property chain, a raw SPARQL count or an
accumulated RDF graph stand in for checking a complete Tonto state?

**Decision.** Preserve the semantics of the original expression.
Translate only what the target can express faithfully. Keep the
accumulated ontology separate from the RDF snapshot layer.

**Reason.** A chain can add an employer supported by an employment
without excluding an extra employer. Three RDF terms may denote the
same numeric value. Combining facts from different dates can produce a
path that never existed at one instant. Restoring a deceased participant's
current class to satisfy a shape can wrongly subject her to current
attribute requirements.

**Consequence.** Compare both directions of exact definitions, normalize
by value, preserve empty sets and keep dated evidence for historical
qualification. Compare backends on invalid cases as well as successful
ones. The Datalog examples investigate feasibility without selecting
a required implementation technology.

[gUFO and SPARQL](../relational-extension.md#97-what-the-gufo-export-writes) · [Deceased participant experiment](../temporal-integration.md#a-participant-who-has-died-in-the-rdf-snapshot-layer) · [Datalog correspondence](../datalog-semantics.md#6-scope-of-the-correspondence-argument)

## VER-06 Keep history checking independent of the simulator

**Accepted**

**Question.** Should replaying an accepted sequence of changes certify
that a history meets every ontology requirement?

**Decision.** Keep admission of changes, refusal, revisions and
explanations in the simulator. Use the same finite evaluator for
standalone states and for the corresponding evidence at a selected
instant. Defer temporal notation and a general history verifier.

**Reason.** A simultaneous loan replacement has no intermediate gap
or overlap. A later completion can establish an earlier occurrence
that a shorter narrative did not reveal. Replaying one change at a
time or caching by instant alone can therefore change the answer.

**Consequence.** Preserve atomic transitions and distinguish the time
of observation from the revision of the account. Recheck affected
earlier results. Start with agreement on the fleet, then use graduation
and wedding cases to test what additional evidence is needed.

[Fleet experiment](../temporal-integration.md#2-what-carries-over-directly) · [Integration plan](../temporal-integration.md#6-a-path-to-integration)

## VER-07 When the gUFO export asserts partitioning

**Accepted**

**Question.** Does a complete disjoint list with categorizer H suffice
to assert that H partitions the base B?

**Decision.** Emit `gufo:partitions` when the ontology establishes that
each B instantiates exactly one member of H, counting all members.
Otherwise emit `gufo:categorizes`. Emit just the strongest supported
predicate for the pair in that ontology.

**Reason.** A bicycle can instantiate one listed style and an unlisted
one. The listed styles still partition Bicycle. A matching `[1]` end
rules out the second classification even without a list. Conversely,
an ontology axiom exhausting H with the complete disjoint list suffices
even without an association.

**Consequence.** Preserve covering, disjointness and membership of the
listed types independently. Combine bounds on the same instantiation
relation. The default `[1]` applies only to an existing association.
Recognition of explicit enumeration invariants awaits the relational
extension. A single state's population cannot justify the stronger
predicate.

[gUFO mapping](../gufo-mapping.md#6-specialization-and-generalization-sets) · [Bicycle experiment](../solver-studies.md#what-the-gufo-export-asserts)
