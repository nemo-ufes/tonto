# Multi-level modeling

[Decision index](README.md) · [Structural rules](../language-design.md#classification-and-generalization-sets) · [Classifier instances](../instances-extension.md#33-multi-level-membership)

## MLT-01 One entity can classify and be classified

**Accepted**

**Question.** Does using a type as a value require a second individual
standing for the type? Can an instantiation association store a
different classification from `instanceOf`?

**Decision.** Use one identity and one instantiation relation.
`T(x)`, `x in T.instances` and `T in x.types` agree for a single
entity. An `@instantiation` association restricts this relation to its
declared endpoints.

**Reason.** MountainBike has a terrain and classifies bike17.
The bicycle instantiates Bicycle through specialization. It does not
instantiate BikeStyle just because MountainBike does. Treating
instantiation as transitive would confuse the two levels.

**Consequence.** A style link and the equivalent membership contribute
one pair. Count all qualifying types, including inherited ones. A car
classified under two nested models can violate a single-model bound
even if only the more specific model was named.

[Instantiation](../relational-extension.md#31-instantiation) · [Association restriction](../relational-extension.md#312-instantiation-associations)

## MLT-02 What authorizes a new classifier

**Accepted**

**Question.** Does an incomplete generalization set authorize a state
to introduce a missing subtype? Must a type introduced in a state
always have a written `instanceOf` clause?

**Decision.** The ontology and its imports fix the vocabulary except
for instances of higher-order types. Require a qualifying membership
in the completed interpretation. The evidence can be explicit, inherited
or independently computed. Apply the identity rule in MLT-03.

**Reason.** A vehicle outside Car and Bicycle can simply be a Vehicle.
That gap gives no authority to declare Scooter. A power type of Vehicle,
on the other hand, classifies Vehicle and every specialization, including
Scooter even before its first instance. Ordinary categorization gives
no such converse.

**Consequence.** Collect candidate types before evaluating the
membership that justifies their introduction. Neither the need for
admission nor the existence of a scooter supplies that evidence.
A separate fact and the inline membership have the same force.

[VehicleType and Scooter](../instances-extension.md#34-when-a-state-may-introduce-a-type) · [Coverage](../instances-extension.md#35-coverage-of-instances)

## MLT-03 Ultimate sortals recur across levels

**Accepted**

**Question.** Does a classifier need a higher-order classification
only at introduction? Must every qualifying type originate in the
ontology file?

**Decision.** Apply the ultimate sortal principle at each level.
A state may introduce the higher-order ultimate sortal as well, provided
it too qualifies. In the ordered fragment the chain reaches a declaration
in the ontology or an import.

**Reason.** Examination supplies identity to exam1. ExaminationFormat
supplies identity to FormatX. ExaminationClassificationScheme supplies
identity to ExaminationFormat. Confusing the first two would make the
format itself an examination. A contingent classification can lapse
while the source of identity persists.

**Consequence.** A type cannot continue to exist after losing its
ultimate sortal. Losing `PopulatedCarModel` leaves CarModel intact.
An ontology declaration needs no further level simply for classifying
something. Orderless cycles raise a separate question in MLT-08.

[Three levels in Finals](../instances-extension.md#34-when-a-state-may-introduce-a-type) · [Classifier lifetimes](../temporal-integration.md#classifier-lifetimes)

## MLT-04 Empty now versus impossible to instantiate

**Accepted**

**Question.** Does the existence of a type entail the existence of an
instance in the current state? The nonemptiness assumptions in the
2016 formalization matter when moving to histories.

**Decision.** Every admissible type must be possibly instantiated.
Its extension may be empty at an instant or throughout a particular
history. This is the temporal design's adaptation of the earlier account.

**Reason.** A car model may precede production. Now suppose every
bicycle has exactly one style and the two listed styles cover Bicycle.
Any bicycle instantiating a third style would have at least two styles.
The third style could **never** have an instance. An empty fleet today
cannot reveal that distinction.

**Consequence.** Count an empty style when counting styles. Reject
direct structural contradictions such as the enumerated case in MLT-07.
General proof of possible instantiation belongs to a future verifier.

[Possibility](../language-design.md#possibility-and-the-defaults) · [Carvalho, Almeida and Guizzardi (2016), Table 1](https://nemo.inf.ufes.br/wp-content/papercite-data/pdf/using_a_well_founded_multi_level_theory_to_support_the_analysis_and_representation_of_the_powertype_pattern_in_conceptual_modeling_2016.pdf#page=4)

## MLT-05 Omitted modifiers still make commitments

**Accepted**

**Question.** Should omission mean that coverage or exclusivity is
unspecified? That would introduce a third reading on each axis.

**Decision.** Keep the defaults incomplete and overlapping. Some
admissible interpretation must have an uncovered instance. Some
admissible interpretation must allow one instance in two distinct
specifics simultaneously. One pair suffices. The witnesses may occur
in different interpretations.

**Reason.** A person may be both Employee and Student without every
pair of roles being compatible. Two distinct ultimate sortals under
Agent cannot overlap at all. Omitting `disjoint` in a set containing
only those kinds therefore creates a structural error.

**Consequence.** Check required coverage and exclusion in each state.
Never demand a gap or shared instance in every state. Reject provably
impossible overlap across all pairs. The temptation to infer a missing
`complete` from the visible kinds alone led to VER-02.

[Defaults and direct checks](../language-design.md#possibility-and-the-defaults) · [Defined specifics](../relational-extension.md#88-generalization-sets-over-defined-types)

## MLT-06 Multiplicity bounds can be strengthened

**Accepted**

**Question.** Should a lower bound of zero require possible absence,
or an unbounded upper limit require possible multiplicity? The first
proposal carried those readings of instantiation into modal logic.

**Decision.** A multiplicity gives necessary bounds. Other axioms may
tighten them. Keep additional structural constraints on paired
generalization sets and instantiation associations in MLT-07.

**Reason.** Suppose Car and Bicycle cover Vehicle. Each redefines an
optional model end to require exactly one value. Every vehicle then has
a model. Reading `[0..1]` as requiring a possible model-less vehicle
would rule out this refinement. Similarly, covering redefinitions with
one value each can tighten a general `[1..*]` end to one.

**Consequence.** Preserve declared bounds even when the effective bounds
are stronger. A model that satisfies every cardinality formula can still
fail a structural check. This distinction resolved the disagreement
about pairing `complete` with a lower bound of zero.

[Multiplicity checking](../relational-extension.md#84-multiplicity-checking) · [Covering redefinitions](../relational-extension.md#213-definitions-from-covering-redefinitions)

## MLT-07 When a categorizer is exhaustive

**Accepted**

**Question.** The simulator assumes a generalization set closes its
categorizer. Would simple inclusion suffice instead? Both blanket
readings lose distinctions captured by the original MLT analysis.

**Decision.** Each listed specific instantiates the categorizer. With
no matching `@instantiation` association, infer no association or bound
from the modifiers. With one, keep all 16 outcomes of the
[structural enumeration table](../language-design.md#multiplicities-and-categorizers).
The ordinary default `[1]` applies to an omitted bound on an existing
association.

**Reason.** The decisive case was BusinessRole in Figure 4(b).
Complete, disjoint specifics give every employee exactly one *listed*
role. The paper's `[1..*]` interpretation requires room for additional
roles because the listed roles cannot overlap. Weakening multiplicities
alone would lose that result. The same issue arises with `[*]` and
incomplete, disjoint specifics. The adopted design retains both
non-enumeration results as structural commitments. It also retains the
invalid pairing of `complete` with a zero lower bound.

**Consequence.** In a non-enumerated case an additional type must be
admissible. An invariant closing the extension to the list conflicts
with that requirement. The very same equality can hold as a query today.
In an enumerated case the list is exhaustive even for empty types.
In a silent case other axioms decide. A Cardelli power type includes
the base itself and cannot categorize a generalization set.

[Two styles and explicit closure](../instances-extension.md#36-closing-a-higher-order-extension) · [2016 paper, Figure 4](https://nemo.inf.ufes.br/wp-content/papercite-data/pdf/using_a_well_founded_multi_level_theory_to_support_the_analysis_and_representation_of_the_powertype_pattern_in_conceptual_modeling_2016.pdf#page=10) · [Table 3](https://nemo.inf.ufes.br/wp-content/papercite-data/pdf/using_a_well_founded_multi_level_theory_to_support_the_analysis_and_representation_of_the_powertype_pattern_in_conceptual_modeling_2016.pdf#page=11)

## MLT-08 Orderlessness requires structural support

**Deferred**

**Question.** Can the evaluator treat an unknown order as orderless
or accept an instantiation cycle as evidence of orderlessness?

**Decision.** Only an explicit structural declaration can establish
orderlessness. Preserve order constraints even when no number can be
inferred. Defer the structural extension and its implementation.

**Reason.** Each instantiation step between ordered types raises the
order. A cycle is inconsistent for every starting number. Explicitly
orderless types can admit cycles subject to the other axioms. The
nature restriction `of types` alone answers neither question.

**Consequence.** Keep proper specialization acyclic. A permitted
instantiation cycle would still give no permission for recursive
definitions. Revisit mixed hierarchies and whether a group of local
orderless types can justify itself without a path to the ontology.

[Structural proposal](../language-design.md#proposed-structural-extension-for-orderless-types) · [Open membership question](../instances-extension.md#7-deferred-questions)
