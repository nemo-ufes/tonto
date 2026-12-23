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
Power type membership still leaves the [source of identity](#mlt-11-power-types-are-rigid-non-sortals)
to be established. A separate fact and the inline membership have the same force.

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

**Consequence.** A type retains its ultimate sortal from creation
onward. Losing `PopulatedCarModel` leaves CarModel intact.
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

**Scope of the argument.** The structural rule applies even when the
categorizer is dynamic. The [two-world comparison](../solver-studies.md#dynamic-membership-and-enumeration)
shows why possible instantiation alone cannot derive the enumerated
cell for a dynamic categorizer. An extra type might have instances
only while outside the categorizer.

[Two styles and explicit closure](../instances-extension.md#36-closing-a-higher-order-extension) · [Alloy comparison of all 16 cases](../solver-studies.md#3-when-two-styles-exhaust-the-categorizer) · [2016 paper, Figure 4](https://nemo.inf.ufes.br/wp-content/papercite-data/pdf/using_a_well_founded_multi_level_theory_to_support_the_analysis_and_representation_of_the_powertype_pattern_in_conceptual_modeling_2016.pdf#page=10) · [Table 3](https://nemo.inf.ufes.br/wp-content/papercite-data/pdf/using_a_well_founded_multi_level_theory_to_support_the_analysis_and_representation_of_the_powertype_pattern_in_conceptual_modeling_2016.pdf#page=11)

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

## How the proposal revises MLT

Start with two questions about Corolla. **Which cars count as Corollas?**
concerns its application criteria. **Which model is Corolla?** concerns
the identity of the classifier itself. Discontinuing production can
change the answers to questions about Corolla's status while leaving
both its identity and its application criteria intact.

| Topic | Change from the original account |
|---|---|
| A5 | [Separate coextension from identity](#mlt-09-application-criteria-and-type-identity) |
| A6–A7 | [Require essential refinement and a possible difference](#mlt-10-specialization-is-an-essential-refinement) |
| A9 | [Distinguish the identity of a power type from that of its instances](#mlt-11-power-types-are-rigid-non-sortals) |
| T10–T13 | [Recover the results by canonicality](#mlt-12-canonical-power-types) |
| Creation | [Keep power types optional and close their existence upward](#mlt-13-optional-power-types-and-creation) |
| T14 | [Allow dynamic partitioning and keep the rigid case open](#mlt-14-categorizer-rigidity-and-t14) |

The reference is the [dynamic MLT Alloy specification](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als).
Its [world-indexed instantiation](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als#L11-L24)
allows extensions to vary at several levels. Its worlds carry no
temporal order or creation events. Tonto adds histories with genuine
[creation and persistence](temporal-semantics.md#time-09-types-are-created-and-persist).
In the records below, necessity ranges over admissible alternatives,
including the relevant instants. A single history cannot establish
necessity. The arguments are design rationale for the proposed theory.
The original Alloy checks concern the original axioms.

## MLT-09 Application criteria and type identity

**Accepted**

**Question.** Do two types with necessarily the same instances have
to be one type?

**Decision.** Keep a type's application criteria essential and immutable.
Allow distinct types to be necessarily coextensional. Preserve the
implication from identity to necessary coextension in
[MLT A5](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als#L93-L103).
Drop its converse as a general principle.

**Reason.** Suppose two standards bodies independently establish
categories at the same instant. Each applies to exactly the bicycles
weighing less than 10 kg. Even if they coincide in every possible
extension, one body can withdraw its endorsement while the other
retains it. Whether there are two categories depends on how such
categories are individuated. Their matching criteria alone cannot
decide it. An institutional origin could matter to identity. Endorsement
is contingent. Neither is a universal identity test for types.

**Consequence.** Distinguish the identity of a type, its application
criteria and the extensions those criteria determine. Equal extensions
today establish even less than necessary coextension. A change in
weight can change which bicycles qualify. Changing the threshold
changes the criteria and requires a different type. Apply the
[ultimate sortal principle](#mlt-03-ultimate-sortals-recur-across-levels)
at the level of the category as well as that of the bicycle.

[Identity and joint classification](../instances-extension.md#37-identity-and-joint-classification)

## MLT-10 Specialization is an essential refinement

**Accepted**

**Question.** Does necessary inclusion suffice for specialization?
Can a proper specialization have exactly the same possible extensions
as its supertype?

**Decision.** Take specialization as primitive, reflexive, transitive,
antisymmetric and immutable. A proper specialization is essentially
a refinement of that particular supertype. Keep necessary inclusion
from [A6 and the distinctness test of A7](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als#L105-L124).
Require a possible difference for every proper specialization.

Write `S(A,B)` for specialization including identity and `I(x,A)` for
instantiation at the point of evaluation.

```text
S(A,B)           ⇒ necessarily, every instance of A is an instance of B
proper(A,B)      ⇔ S(A,B) and A ≠ B
proper(A,B)      ⇒ possibly, A and B coexist and some B is outside A
```

**Reason.** VeryLightBicycle refines LightBicycle by reducing its
weight limit from 10 kg to 8 kg. A competition category established
independently for bicycles under 8 kg can imply exactly the same
inclusion. That implication alone establishes no dependence on the
particular LightBicycle type. Even incorporating the same words would
fail to select between two independently established supertypes with
identical criteria.

Conversely, a national scheme adopting an international criterion
unchanged could depend on that scheme and still admit exactly the
same products in every alternative. Such dependence alone falls short
of proper specialization. The adopted test requires genuine narrowing.
A product that existed only before the national scheme began cannot
witness the difference.

**Consequence.** A single proper specific cannot cover its general
type necessarily. A population entirely in that specific today is
unremarkable. Never infer a generalization from observed inclusion or
an arbitrary inclusion invariant alone. Discovering an existing edge
can correct the model. Adding a new essential supertype to an existing
type would change its identity. [Canonical power types](#mlt-12-canonical-power-types)
supply a particular ground for specialization.

[Specialization in expressions](../relational-extension.md#32-specialization) · [Possibility and coverage](../language-design.md#possibility-and-the-defaults)

## MLT-11 Power types are rigid non-sortals

**Accepted**

**Question.** If the base uniquely determines the power type, does
the power type supply identity to its instances?

**Decision.** A power type is a rigid category of types. Its own
identity is determined by its base. Its instances draw identity from
their respective ultimate sortals.

**Reason.** VehicleType includes Vehicle itself, manufacturer-defined
models, legal categories and roles specializing Vehicle. What makes
them specializations of Vehicle gives no common principle for
individuating them. Making VehicleType a second ultimate sortal would
give Corolla conflicting sources of identity when it already
instantiates VehicleModel.

**Consequence.** VehicleModel can be an ultimate sortal specializing
VehicleType. Corolla then instantiates both, with VehicleModel supplying
its identity. A new Scooter's membership in VehicleType alone leaves
the higher-order identity check outstanding. The existing spelling
`isPowerType` does not resolve how the structural language should
express and check the revised nature of a power type.

[State introductions](../instances-extension.md#34-when-a-state-may-introduce-a-type) · [Structural proposal](../language-design.md#type-identity-and-power-types)

## MLT-12 Canonical power types

**Accepted**

**Question.** Once necessary inclusion loses its general converse,
what grounds specialization of a power type?

**Decision.** Preserve [A9](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als#L140-L149)
for membership and adopt one canonicality principle for specialization.
Let P be the power type of B. The first rule applies to existing types
T at each instant when P and B exist. The second concerns classifiers
H of types.

```text
I(T,P)  ⇔ S(T,B)
S(H,P)  ⇔ necessarily, every instance T of H satisfies S(T,B)
```

The second rule concerns the nature of H across admissible
interpretations. An empty H today proves nothing. In a history the
resulting specialization must respect the [creation constraints](#mlt-13-optional-power-types-and-creation).

**Reason.** We considered retaining only strict necessary inclusion
for a categorizer, then allowing that inclusion to bypass the common
type check for joint classification. That overlooked what makes P
canonical. Being a specialization of B is the whole criterion for
membership in P. A classifier that necessarily classifies only such
types thereby refines that particular P. This grounds the generalization
without relaxing the common type check or reinstating A6 everywhere.

**Consequence.** Four [original results T10–T13](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als#L257-L280)
follow without separate exceptions. In each argument assume the named
power types exist.

| Result | Argument under the revised principles |
|---|---|
| T10. At most one power type per base | Each candidate necessarily classifies only specializations of the base. Canonicality gives mutual specialization and antisymmetry gives identity. |
| T11. At most one base per power type | Each base instantiates the common power type by reflexivity. A9 makes each a specialization of the other. |
| T12. Power types preserve specialization | If Car specializes Vehicle, every specialization of Car specializes Vehicle by transitivity. Hence CarType specializes VehicleType. For proper specialization, Vehicle itself witnesses strictness. |
| T13. A categorizer properly specializes the power type of its base | Every instance of VehicleModel properly specializes Vehicle. Hence VehicleModel specializes VehicleType. Vehicle itself belongs to VehicleType and cannot belong to VehicleModel. |

Thus T10 needs no separate uniqueness axiom, and T12 and T13 need no
independent stipulations. Even an arbitrary H necessarily coextensional
with P must specialize P. Proper specialization would require a
possible difference, so H equals P. This recovers the identity result
for canonical power types without extending it to arbitrary types.

[Joint classification](../instances-extension.md#37-identity-and-joint-classification) · [Categorization](../language-design.md#multiplicities-and-categorizers)

## MLT-13 Optional power types and creation

**Accepted**

**Question.** Can VehicleType first come into existence after Vehicle,
or after the creation of CarType?

**Decision.** Power types are optional. When present they are created
simultaneously with their bases. Their existence is closed upward
along specialization.

```text
powerTypeOf(P,A)                     ⇒ created(P) = created(A)
powerTypeOf(P,A) and S(A,B)          ⇒ some Q is the power type of B
```

**Reason.** A9 includes Vehicle in its own power type. Creating
VehicleType later would make an existing Vehicle acquire a rigid
classification. We retained rigidity throughout the instance's
existence over a weaker rule restricted to coexistence. Creating
CarType before VehicleType would also give an existing type a new
essential supertype under T12. Requiring a power type for every type
would generate an unbounded succession of higher orders.

**Consequence.** If Vehicle was created without a power type, a later
Car specializing Vehicle cannot have one either. If VehicleType exists,
Car can be created with or without CarType. CarType, if chosen, begins
with Car and specializes VehicleType from that instant. A later
declaration can reveal an earlier creation. Silence in an incomplete
account establishes no absence.

[Creation in histories](../temporal-integration.md#classifier-lifetimes) · [Canonicality](#mlt-12-canonical-power-types)

## MLT-14 Categorizer rigidity and T14

**Accepted**

**Question.** Does [T14](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als#L282-L286)
exclude proper specialization between two partitioners of one base
when classification can change?

**Decision.** Allow dynamic categorization and partitioning. Drop T14
as an unrestricted theorem. Remove the structural prohibition
`partition-specializes-partition` without introducing a redundancy
warning. Keep the ordinary cardinality and disjointness checks.

**Reason.** Suppose every car instantiates exactly one car model.
[PopulatedCarModel](../relational-extension.md#75-higher-order-membership-based-on-instances)
specializes CarModel and classifies exactly the models with cars.
Each car itself establishes that its model is populated.

| World | ModelA instances | ModelB instances | CarModel instances | PopulatedCarModel instances |
|---|---|---|---|---|
| W1 | a | None | ModelA, ModelB | ModelA |
| W2 | None | b | ModelA, ModelB | ModelB |

Both classifiers partition Car in both worlds. Each model has a
possible instance, yet each is empty precisely when outside the narrower
partitioner. The two possibilities need different witnesses. Requiring
all categorizers or even just all partitioners to be rigid would
exclude this case. The [Alloy example](../examples/semantics/partitioners.als)
uses the original dynamic MLT axioms. The counterexample already
arises before revising A5 and A6.

**Consequence (T14′).** If P specializes Q and both partition B,
then at each point where both partitions apply, every classifier in
`Q.instances - P.instances` has an empty extension. To see why,
suppose such a classifier T had an instance x. Then x is a B.
Coverage by P gives x a classifier U in P, hence in Q. Uniqueness
under Q forces U = T, contradicting T's absence from P.

Consequently the restrictions from B to P and Q yield identical
instantiation pairs. The target types can still expose different
properties. Equal pairs alone give no reason to flag a declaration.
A [positive reverse minimum](../solver-studies.md#the-bound-at-the-other-end)
that applies to every classifier of Q throughout coexistence excludes
the required difference. Whether rigidity alone suffices remains
[open](#mlt-15-rigid-partitioners).

[Reproduce the Alloy check](../solver-studies.md#dynamic-partitioners) · [Possible instances](#mlt-04-empty-now-versus-impossible-to-instantiate)

## MLT-15 Rigid partitioners

**Deferred**

**Question.** Under what conditions can we recover T14 for two
rigid partitioners?

**Decision.** Keep the investigation open. No special diagnostic for
rigid partitioners follows from MLT-14.

**Reason.** A proof needs to establish that a classifier witnessing
proper specialization can have an instance while both partitioners
apply and the classifier remains outside the narrower one. Check the
scope of rigidity across alternatives and the creation times of the
classifier and both partitioners. A witness before the narrower
partitioner exists would not by itself settle the question.

**Consequence.** Separate the fixed-domain argument from its temporal
counterpart. Require a proof under explicit assumptions or a
counterexample before proposing a restricted check.

[Dynamic case and T14′](#mlt-14-categorizer-rigidity-and-t14) · [Type creation](temporal-semantics.md#time-09-types-are-created-and-persist)
