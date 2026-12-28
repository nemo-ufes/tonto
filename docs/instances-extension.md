# Individuals, classifier instances and states in Tonto

**Requirements for the instances extension · Working proposal**

[Design rationale](design-decisions/instances-and-identity.md) · [Multi-level decisions](design-decisions/multi-level-modeling.md)

An author must be able to name individuals and describe the types they
instantiate as instances in their own right. For example, a bicycle
instantiates MountainBike, which in turn instantiates BikeStyle.
The same facts can contribute to an open ontology or present a complete
state for evaluation. This document specifies the difference.

Neither goes into a `.tonto` file, which holds declarations of types and
relations. Individuals and facts supplied by the ontology go in a
[document of axioms](relational-extension.md#251-three-formats) (`.axioms`),
and observations in a `.state` file. Below, **the ontology** means
its declarations together with its documents of axioms.

Try the [fleet](examples/fleet/README.md), [transport](examples/transport/README.md),
[exchange](examples/exchange/README.md) and [relay](examples/relay/README.md)
examples with `tonto evaluate`. [Abstract structures](examples/structures/README.md)
has states of graphs, trees, sequences and groups.
The preview implements part of these requirements. The
[relational proposal](relational-extension.md) supplies the expression
language, definitions and evaluation rules.
Compare the standalone fleet with [the same fleet at position 3 of
a history](examples/fleet/README.md#when-does-a-bicycle-style-exist).

| Question | Section |
|---|---|
| What can I write? | [Worked example](#1-a-fleet-and-one-of-its-states) |
| What does a state commit me to? | [States](#2-states) |
| What introduces a new entity? | [Declarations and identity](#3-declarations-and-identity) |
| When may a state introduce a type? | [Higher-order instantiation](#34-when-a-state-may-introduce-a-type) · [Generalization sets](#35-coverage-of-instances) |
| What establishes identity and compatible classifications? | [Ultimate sortals and common subtypes](#37-identity-and-joint-classification) |
| What changes in a history? | [Temporal interpretation](temporal-integration.md#4-temporal-interpretation) |
| How can an ontology limit the available types? | [Closing a higher-order extension](#36-closing-a-higher-order-extension) |
| How do I assert a link, a classification or an exact set? | [Facts](#4-facts) |
| Which declarations and facts can I combine? | [Grammar](#43-grammar) |
| What can a checker infer or reject? | [Evaluation](#5-evaluating-a-state) · [Acceptance cases](#6-acceptance-cases) |
| How can one state start from another? | [Related states](related-states.md) |
| What remains undecided? | [Deferred questions](#7-deferred-questions) |

## 1. A fleet and one of its states

Start with a smaller variant of the [bicycle tutorial](relational-tutorial.md).
Here Loan mediates Person directly. This lets us ask for any person's
loans, including Bo's empty set. The role now needs its own definition.
[Compare the two signatures](structural-entailments.md#who-is-a-borrower).
The ontology declares the types and relations.

```tonto
ontology fleet axioms fleet

kind Person

kind Bicycle

type BikeStyle {
    terrain: const string
    fleetSize: number
}

subkind MountainBike (instanceOf BikeStyle) specializes Bicycle

@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) BikeStyle

relator Loan {
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}

role Borrower specializes Person

@material relation Person (borrower) [0..1] -- borrows -- [*] (bikes) Bicycle
    derivedFrom Loan
```

Its axioms define the role and the size of a fleet. They also name Ana and
give the terrain of mountain bikes. Every standalone state includes both facts.

```tonto
axioms rentals of fleet

individual Ana: Person
MountainBike.terrain = "trails"

definition: Borrower iff some loans

context BikeStyle {
    definition: fleetSize = #instances
}
```

The ontology leaves open whether Ana has a loan. It also leaves open
whether any mountain bikes exist. `MountainBike` itself is already an
instance of `BikeStyle`, so we can state its terrain.

Now supply a state. It introduces another person, a second style, two
bicycles and a loan. It uses Ana and MountainBike by reference. The
ontology declares `BikeStyle`, so the state can introduce `RoadBike`
as one of its instances.

```tonto
state S1 of fleet {
    subkind RoadBike (instanceOf BikeStyle) specializes Bicycle
    RoadBike.terrain = "roads"

    individual Bo: Person
    individual bike17: MountainBike
    individual bike41: RoadBike

    individual L1: Loan { borrower = Ana, bike = bike17 }
}
```

Read the following as queries on `S1`. The two mediations give the
material relation its [exact definition](relational-extension.md#271-material-relation-from-a-relator).
No additional assertion of `borrows` is needed. The `[1]` bound on
`hasStyle` requires each bicycle to instantiate exactly one bike style.
The ontology can impose this requirement without listing all the styles.
For example, if `bike17` also instantiates `RoadBike`, the state violates
the bound even though no generalization set names the two styles.

| Expression | Result in `S1` | Why |
|---|---|---|
| `Person.instances` | `{Ana, Bo}` | One person comes from the axioms and one from the state |
| `Borrower.instances` | `{Ana}` | Only Ana has a loan |
| `Ana.bikes` | `{bike17}` | L1 binds Ana to bike17 |
| `Bo.bikes` | `{}` | No loan binds Bo to a bicycle |
| `BikeStyle.instances` | `{MountainBike, RoadBike}` | Both classifiers instantiate BikeStyle |
| `bike17.style` | `{MountainBike}` | The instantiation association selects the bike's style |
| `MountainBike.fleetSize` | `1` | The receiver is the classifier. Its instance is bike17 |
| `{MountainBike, RoadBike}.instances` | `{bike17, bike41}` | Each classifier contributes its bicycles |

Remove `bike41` and the size of the road bike fleet becomes zero.
`RoadBike` remains an instance of `BikeStyle`. Remove the declaration of
`Bo` instead and `Bo.bikes` becomes an unresolved reference. An absent
entity and a present entity with an empty collection are different cases.

## 2. States

A **state** presents one finite, complete interpretation of an ontology
in the vocabulary available to that state. A proposed state can fail
validation. Only a state satisfying all applicable axioms is a model
of the ontology.

### 2.1 Completeness

The ontology, including its imports, fixes the available types except
where a state can supply instances of higher-order types (§3.4).
Knowing which types there are leaves open which individuals instantiate
them. A state supplies one complete interpretation after combining all
contributions and applying the semantic rules. Generalization sets
constrain membership within that interpretation (§3.5).

Completeness here means that queries have a determinate population to
range over. In a particular state the listed specifics of an incomplete
generalization set may cover every instance of the general type.
The [possibility commitments](language-design.md#possibility-and-the-defaults)
of the ontology extend beyond any one population.

Completeness includes computed extensions. For example, when
[covering redefinitions](relational-extension.md#213-definitions-from-covering-redefinitions)
determine a general association, the state can supply the evidence for
the specialized definitions and omit every general link (§6.1).

| Question | In an ontology | In a state |
|---|---|---|
| Are there other people? | Further people are possible unless excluded | All people must be accounted for |
| What if Ana has no stated loan? | Her borrower status can remain undecided | If the completed facts supply no loan, `Borrower(Ana)` is false |
| What if `Borrower(Ana)` alone is asserted? | A loan is entailed, possibly with no name | Check the claim against independent evidence of a loan |
| What if a mandatory value is missing? | An unspecified value may satisfy the bound | Report a violation if the value is still missing after evaluation |

Absence in a state is relative to that interpretation. A list of the
loans known to one branch cannot establish that a person has no loan
anywhere. An author using it as a complete state must intend the
domain and relations to have that scope.

### 2.2 Containers and time

- A state identifies its ontology. A host must be able to supply the
  association directly, including for a standalone state or a graphical
  editor. Use the same Tonto semantics in every presentation.
- A state can be assembled from several documents. The host identifies
  the contributions and their scopes. Resolve and check them together.
  File boundaries and loading order have no effect on completeness.
- Keep the state name outside the domain vocabulary. Declaring `S1`
  creates no individual, classification or situation in `fleet`.
  State-local declarations and facts affect only that state. They
  cannot alter the published ontology or another state.
- A state requires no timestamp, predecessor, world or intervening
  population container. Its interpretation may hold at an instant or
  throughout an interval. All current facts must hold together.
  Combining facts true at different times can give a different answer.

For example, if Ana returns one bike before borrowing another, a state
with both loans current would say she borrowed both simultaneously.
The dates of the handovers alone cannot justify that state.

Standalone states include the individuals and facts declared in the
ontology. A [history](temporal-integration.md#4-temporal-interpretation)
supplies stable identities, a selected state and the temporal
scope of contingent facts. An ontology name alone gives no guarantee
of continued presence. Put the opening population in a state and use
[invariants for general requirements](temporal-integration.md#domain-and-scope-of-facts).
A state may hold for an instant or an interval. Matching names in independent
states supply no evidence of shared identity. Neither does a state that is written as
a [variant](related-states.md#4-like-a-variant-for-a-test) of another one in its file. A notation for
a [later state](related-states.md#3-after-the-same-world-later) is proposed.

**Events.** A named event in a standalone state
counts as completed for checking its definitions, invariants and bounds.
Apply the ordinary endpoint checks in that state. No earlier population
or completion date is implied. Only a [history](temporal-integration.md#event-definitions-and-invariants)
can distinguish an occurring event from a settled one.

## 3. Declarations and identity

### 3.1 Introducing an entity

Use `individual` to introduce an individual in a document of axioms or a
state. Use the existing classifier keywords to declare types in an ontology.
A state may use those keywords only for instances of higher-order
types (§3.4). Compare these declarations from §1.

```tonto
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle
individual bike41: RoadBike
```

An individual can
omit its classifiers or list one or more after a colon. For example,
`individual Acme: Agent, LegalEntity` asserts both memberships.
`individual Acme` with separate `Agent(Acme)` and `LegalEntity(Acme)`
asserts the same facts. In either form §3.7 still applies.
The word `instanceOf` says the same as the colon, as in `individual Acme instanceOf Agent, LegalEntity`.
In the parentheses after the name of a type, either can stand too, as in `subkind RoadBike (: BikeStyle) specializes Bicycle`
([relational extension, §3.1.1](relational-extension.md#311-several-instanceof-entries)).
Further memberships can be asserted about that same entity
without declaring it again. For example, `Borrower(Ana)` concerns the
person already named `Ana`. Reject undeclared references and duplicate
declarations. Resolve forward references within the applicable scope.

**Several individuals at once.** One declaration can introduce several
individuals, with commas between their names. What it says is said of each.

```tonto
individual Bo, Cy: Person { age = 30 }
```

This is the same as two declarations with the same types and the same facts.

**Individuals without a name.** Leave out the name of an individual that
nothing else refers to.

```tonto
individual: Loan { borrower = Ana, bike = bike17 }
individual: Loan { borrower = Ana, bike = bike41 }
```

Each such declaration introduces a new individual, so these are two loans, even if
all their facts are the same. No fact and no axiom can name one of them. Call it by its type
and its place in messages and results, as in `the Loan on line 5`. Where one line has two
of the same type, the other is `the second Loan on line 5`, and one in a document of axioms is
`the Loan on line 5 of rentals`. An unnamed individual needs a type.

**Where it is used.** An individual can be declared as the value of a fact or as
the participant of a relation, with or without a name.

```tonto
individual L1: Loan { borrower = Ana, bike = individual bike17: MountainBike }
Bo.loans = {
    individual L2: Loan { bike = bike41 },
    individual: Loan { bike = individual: RoadBike }
}
```

The declaration is the same as one in a statement of its own, followed by the name as the value.
Every fact in the scope can use `bike17`, also one before it. Three limits keep such a declaration readable:

- It gives one type, since a comma after it begins the next value or fact.
  State further memberships as facts.
- It begins on the line of the `=` before it.
- Outside braces it introduces one individual. Inside braces it can have several names.

If a declaration of several individuals contains another one without a name, each of the several has one of its own.
`individual L1, L2: Loan { bike = individual: MountainBike }` is about two bicycles. With a name in its place it would
have to be the same bicycle for both. Reject that, and say how to write either.

**What no longer exists.** `former individual Rosa: Person` declares someone who was a person and has died, as
`former individual: Loan` does a loan that is over. Such an individual is an instance of nothing, and links to past
events still lead to it ([What has ceased to exist](temporal-integration.md#what-has-ceased-to-exist)).

A document of axioms admits the same declarations. Each standalone state includes its anonymous individuals.

Apply Tonto's structural checks to the combined model, including
stereotypes, natures, specialization, grounding, generalization sets
and higher-order classification. A state cannot weaken an existing
axiom, replace a definition or change the list of specifics in an
ontology's generalization set. Recheck affected
constraints even when their declarations are in the ontology.

**Scope of state-local types.** A state may declare a
qualifying type, specify its specializations and memberships, and supply
facts about it. Defer new attributes, associations, generalization sets
and an `iff` definition of the new type. Definitions already in the
ontology still apply to the enlarged population, including the new type.
For example, §1 computes `RoadBike.fleetSize` from the definition on
`BikeStyle`. A state cannot define an existing ontology element.

### 3.2 Unique names within a state

Distinct declarations of named individuals or classifiers denote
distinct entities within the assembled state. Apply this rule to
resolved identities, including the ontology's declarations and those
reached through imports. Qualification, an alias and repeated references
to one declaration all denote the same entity.

For example, two loans with different names remain two loans even when
they have the same borrower and bicycle, and so do two loans without a name. If the bicycle admits at most
one current loan, report both loans and the violated bound. Never merge
them to satisfy the bound. Datatype values retain
[value equality](relational-extension.md#51-values-and-sets).

The unique name assumption is scoped to a state. It imposes no new
inequality axiom on an open ontology. Comparing two states by matching
the spellings of their local names establishes neither identity nor
difference across them.

### 3.3 Multi-level membership

Use one instantiation relation for individuals and classifiers. Apply
the nature, specialization and order constraints to every membership,
including those established by definitions. An ordered type retains
its order constraints even if the state supplies too little information
to infer its order. Treatment of orderless types awaits the
[structural extension](language-design.md#proposed-structural-extension-for-orderless-types)
and is outside the first implementation (§7).

- `MountainBike(bike17)` and `BikeStyle(MountainBike)` hold in §1.
  Specialization also gives `Bicycle(bike17)`. Applying `BikeStyle` to
  the individual `bike17` is a type error.
- `MountainBike.terrain` refers to a property of the classifier itself.
  `MountainBike.instances` reaches its bicycles. There is no separate
  individual standing for the classifier.
- Either a membership or its equivalent `@instantiation` link can
  supply an ordinary classification. If both occur, count one pair
  and retain both sources. For a defined classifier, both forms are
  claims to verify. Check the bounds against all
  qualifying types, including those reached by specialization. Apply
  the [instantiation association rules](relational-extension.md#312-instantiation-associations)
  even to a type introduced in a state.

### 3.4 When a state may introduce a type

Every type introduced in a state must itself instantiate a higher-order
type in the **completed interpretation** and draw identity from exactly
one ultimate sortal at that higher level (§3.7). The membership may be
explicit, inherited or independently entailed. Merely needing a
classification to justify a declaration supplies no evidence for it.
The ontology and its imports fix the remaining vocabulary.

Apply the same test recursively to a higher-order ultimate sortal
introduced by the state. For example, the university declares what an
examination is and allows more than one way of classifying examinations.

```tonto
ontology examinations

type ExaminationClassificationScheme
event Examination
kind Person
@participation relation Person (const candidates) [1..*] -- took -- [*] (addOnly exams) Examination
```

```tonto
state Finals of examinations {
    type ExaminationFormat (instanceOf ExaminationClassificationScheme)
    subkind FormatX (instanceOf ExaminationFormat) specializes Examination
    individual exam1: FormatX
    individual Ana: Person
    took(Ana, exam1)
}
```

| Entity | Ultimate sortal | Reason |
|---|---|---|
| `Ana` | `Person` | Ana is a candidate in exam1 |
| `exam1` | `Examination` | FormatX specializes Examination |
| `FormatX` | `ExaminationFormat` | FormatX is itself a format |
| `ExaminationFormat` | `ExaminationClassificationScheme` | The format classifier instantiates the scheme declared in the ontology |

In the ordered fragment each such chain must reach the ontology or an
import. A structural declaration there needs no further level merely
because it classifies something. A type's own ultimate sortal and the
one supplying identity to its instances answer different questions.

For example, consider three alternative declarations in a state of
`fleet`.

| Declaration | Result |
|---|---|
| `subkind RoadBike (instanceOf BikeStyle) specializes Bicycle` | Admissible. RoadBike is a new instance of BikeStyle |
| `subkind RoadBike specializes Bicycle` | Insufficient on its own. It states a specialization and supplies no higher-order membership |
| `type BikeFinish` | Rejected on its own. Classifying other types does not establish that BikeFinish itself instantiates a higher-order type |

Collect the new classifiers as candidates before testing this condition.
Check the resolved memberships across all contributions. A separate
`BikeStyle(RoadBike)` assertion has the same meaning as the inline
clause. The fact that `bike41` instantiates `RoadBike` says nothing
by itself about which higher-order type `RoadBike` instantiates.
Verify claims about defined higher-order types independently (§4.2).
If a type lacks a qualifying membership, identify the declaration and
explain that an ordinary addition to the type vocabulary belongs in
the ontology.

**Membership by consequence.** In a separate example, suppose the
ontology declares the power type of Vehicle. The existing `category`
spelling expresses a rigid non-sortal. How to treat existing
[`type … isPowerType` declarations](design-decisions/multi-level-modeling.md#mlt-11-power-types-are-rigid-non-sortals)
remains open.

```tonto
ontology transport

kind Vehicle
category VehicleType of types isPowerType
@instantiation relation Vehicle [*] -- hasType -- [1..*] VehicleType
```

```tonto
state T of transport {
    subkind Scooter specializes Vehicle
    individual scooter17: Scooter
}
```

| Entity | Order in this example | Membership |
|---|---|---|
| `scooter17` | Individual | Instantiates `Scooter` and, by specialization, `Vehicle` |
| `Scooter` | First-order type | Instantiates `VehicleType` because it specializes `Vehicle` |
| `Vehicle` | First-order type | Instantiates its own power type `VehicleType` |
| `VehicleType` | Second-order type | Classifies `Vehicle` and all its specializations |

The power type axiom supplies `VehicleType(Scooter)` even if no scooter
exists. The individual `scooter17` does not instantiate `VehicleType`.
An ordinary categorizer lacks the power type's converse implication.
This is why specializing `Bicycle` alone is insufficient in `fleet`.

**Identity still needs a source.** Under the revised account VehicleType
is a rigid non-sortal. As written, T lacks an ultimate sortal for
Scooter at the higher level. Vehicle supplies identity to scooter17.
It cannot do that for Scooter. To supply that ground, let the ontology
also supply an ultimate sortal VehicleCategory that categorizes Vehicle,
and establish `VehicleCategory(Scooter)` in T. Canonicality makes
VehicleCategory specialize VehicleType. VehicleCategory alone supplies
identity to Scooter in this example. Membership in the power type
does not itself entail membership in VehicleCategory.

Add these declarations to `transport`.

```tonto
type VehicleCategory specializes VehicleType
@instantiation relation Vehicle [*] -- categoryOf -- [*] VehicleCategory
```

In T, use `subkind Scooter (instanceOf VehicleCategory) specializes Vehicle`.
Vehicle itself cannot instantiate VehicleCategory. A categorizer
classifies proper specializations of its base. Under §3.7,
Vehicle's automatic membership in VehicleType requires
no further declaration. Scooter still needs its own source of identity
because T introduces it.

The same principle applies to a membership computed from `iff`.
Use the [candidate domain](relational-extension.md#21-necessary-and-sufficient-conditions-for-instantiation)
of the defined classifier and check the predicate independently.
An assertion of the intended result cannot make its own predicate true.

**Orderless types (deferred).** A permissible cycle of orderless types need never
reach an ontology declaration by following `types`. Finiteness therefore
does not establish such a path. Check the membership requirement above
separately from cycle validity. The treatment of a group supported
solely by its own orderless memberships remains open (§7).

### 3.5 Coverage of instances

A generalization set constrains the **instances of its general type**.
For a general `G` with specifics `A` and `B`, `complete` requires
`G.instances = A.instances + B.instances`. Without `complete`, some
admissible interpretation must have a G in neither specific.
Independently, `disjoint` forbids shared instances. Without it some
pair of distinct specifics must be able to share an instance. Neither
possibility needs a witness in the state under test. See the
[defaults and structural checks](language-design.md#possibility-and-the-defaults).

```tonto
ontology vehicles

kind Vehicle
subkind Car specializes Vehicle
subkind Bicycle specializes Vehicle

disjoint genset vehiclesByKind where Car, Bicycle specializes Vehicle
```

```tonto
state V of vehicles {
    individual v: Vehicle
}
```

The state is complete. The generalization set is incomplete. In `V`,
`Vehicle(v)` is true, and `Car(v)` and `Bicycle(v)` are both false.
Adding `complete` to the set makes `V` invalid. Leaving it off gives
no permission to declare `subkind Scooter specializes Vehicle` in `V`.
There is no higher-order type in this ontology for Scooter to instantiate.

**When the state already determines the choice.** In the
[race example](structural-entailments.md#when-is-only-one-classification-left),
every bicycle must be electric or unassisted. Class A excludes electric
bicycles. A class A bicycle therefore counts as unassisted without a
second assertion. The drive categories need only be complete for this
inference. The exclusion comes from a different set.

For each member of the general still uncovered, eliminate specifics
incompatible with its established classifications. If exactly one specific
remains and it is ordinary, infer it and its supertypes. Repeat until no further
classification follows. A defined specific must satisfy its predicate
independently. With several choices still open, require evidence for
at least one. With none, report the conflict and its grounds.

The same rule applies one level up. Suppose the ontology in §1 also
declares the following types and generalization set.

```tonto
subkind RacingStyle specializes BikeStyle
subkind LeisureStyle specializes BikeStyle
disjoint genset byUse where RacingStyle, LeisureStyle specializes BikeStyle
```

Here the coverage test concerns `MountainBike` and `RoadBike` themselves.
Either style may fall outside both specifics. With `complete`, each
style must instantiate one of them. For example, the following facts
would satisfy coverage in `S1`.

```tonto
LeisureStyle(MountainBike)
RacingStyle(RoadBike)
```

The test on `bike17` and `bike41` remains the separate requirement of
exactly one style per bicycle. Neither version of `byUse` authorizes
a new specific of `BikeStyle` merely because it specializes that type.

### 3.6 Closing a higher-order extension

An ontology can specify exactly which types instantiate a higher-order
type. For example, add this [invariant](relational-extension.md#210-invariants)
to the axioms in §1.

```tonto
invariant availableStyles: BikeStyle.instances = {MountainBike}
```

Every admissible interpretation now has exactly one bike style.
The state `S1` violates the invariant because `RoadBike` is an additional
style. Removing `bike41` leaves the violation in place. An empty style
still counts as a style. A state may introduce any number of additional
mountain bikes, subject to the other axioms.

The membership requirement in §3.4 and this invariant answer separate
questions. Instantiating `BikeStyle` qualifies `RoadBike` for introduction
in a state. The ontology can still exclude it through the invariant.
An author who wants both styles in every state can move the declaration
of `RoadBike` into the ontology and its terrain fact into the axioms, and
enumerate `{MountainBike, RoadBike}` instead.

**Closure and categorization.** In that two-style ontology, consider
the following generalization set, initially without the equality.

```tonto
disjoint complete genset byStyle {
    general Bicycle
    categorizer BikeStyle
    specifics MountainBike, RoadBike
}
```

The [enumeration table](language-design.md#multiplicities-and-categorizers)
uses the declared bound at BikeStyle. Compare the following alternatives.

| Association from Bicycle | May a state contain just the two listed styles? | May the ontology close BikeStyle to exactly those two? |
|---|---|---|
| None (remove `hasStyle`) | Yes | Yes. The set alone leaves additional styles possible. |
| `[1]` at BikeStyle | Yes | Yes. The equality already follows. |
| `[1..*]` at BikeStyle | Yes | No. Additional styles must remain admissible. |
| `[0..1]` at BikeStyle | Invalid declaration | The lower bound conflicts structurally with `complete`. |

With `[1]`, every bicycle already instantiates one listed style. The
structural rule excludes a third style even if it classifies no bicycles.
With `[1..*]`, the very same equality can be true as a query in a state
and impermissible as an invariant. The association in §1 alone has no
matching generalization set and leaves room for RoadBike.

The listed types necessarily instantiate BikeStyle throughout their
existence. Whenever the ontology makes this list exhaustive, that
commitment [entails rigidity](design-decisions/multi-level-modeling.md#mlt-17-rigidity-under-exhaustive-enumeration)
even for a categorizer whose stereotype would otherwise allow
contingent classification. A state containing only the two styles
cannot establish that conclusion on its own.

### 3.7 Identity and joint classification

**Ultimate sortals.** Each named individual and each classifier
presented as an instance must instantiate exactly one ultimate sortal
at the relevant level, directly or by consequence. Additional
classifications must be compatible with it. An open ontology can leave
the choice unresolved. A complete state must establish it. Unique
names (§3.2) settle which declarations denote different entities.
They cannot settle which sortal supplies identity.

**Presented as an instance.** Always check a classifier
introduced by a state, even when its only higher-order membership
comes from a power type. For a classifier declared in the ontology
or an import, check for a higher-order ultimate sortal when the
completed interpretation establishes a higher-order classification
beyond what the power type rule and its specialization consequences
already supply. Count assertions and independent inferences alike.
Restating an automatic membership changes nothing.

Thus `VehicleType(Vehicle)` alone leaves Vehicle a structural declaration.
Keep that membership for queries, bounds and compatibility checks.
The [exception](design-decisions/multi-level-modeling.md#mlt-18-when-to-check-a-classifiers-identity)
concerns only when the state must establish a source of identity.
A power type never supplies one.

For classifiers, matching extensions in a state or even across all
admissible interpretations generally leave identity open. Never merge
two type declarations on that basis. Enforce the [uniqueness of a
canonical power type](language-design.md#type-identity-and-power-types)
for its base.

**Common types.** For any two classifications of the same entity,
consider the reflexive, transitive specialization hierarchy at their
level. Include each classifier itself by using
[`supertypes*` and `subtypes*`](relational-extension.md#32-specialization).
The unstarred steps give all proper supertypes and subtypes.

1. The classifiers must have a common supertype or a common subtype.
   Compatible natures alone do not suffice. A shared supertype permits
   overlap subject to all other constraints, including disjointness and
   the uniqueness of the ultimate sortal.
2. If there is no common supertype, the entity must instantiate at
   least one common subtype. An open description can leave the witness
   undetermined. In a complete state the membership must be established.
   A common subtype elsewhere in the hierarchy with no such membership
   is insufficient.

**Elimination.** Assemble the applicable vocabulary, including all
candidate state declarations, before eliminating alternatives. Consider
all compatible ultimate sortals. For example, if Agent and Organization
share the supertype SocialEntity, an Agent may be an Organization
without Organization specializing Agent. Listing only the kinds
directly under Agent would miss this possibility.

Exclude candidates ruled out by known natures, specialization,
disjointness, coverage and other established constraints. Apply the
same reasoning to required common subtypes. Count inherited membership
once. If a classification is forced, infer it and retain its grounds.
When several witnesses are possible, one established common subtype
suffices. Never select arbitrarily among alternatives. An empty set of
admissible candidates is inconsistent. Unresolved alternatives in a
complete state require more classification information. For an open
ontology, account for permitted higher-order introductions before
concluding that the list is exhaustive. This check requires no general
search for models. A forced claim about a defined type still faces the
independent check in §4.2.

**A common subtype supplied by a state.** Consider the following open
ontology and one completion.

```tonto
ontology organizations

category Agent of functional-complexes
category LegalEntity of functional-complexes
type OrganizationKind
```

```tonto
axioms registered of organizations

individual Acme: Agent
LegalEntity(Acme)
```

```tonto
state Registry of organizations {
    kind Corporation (instanceOf OrganizationKind) specializes Agent, LegalEntity
    Corporation(Acme)
}
```

The ontology permits a new kind through OrganizationKind. Registry
supplies it. Corporation is both a common subtype and Acme's ultimate
sortal. OrganizationKind is Corporation's ultimate sortal. No ontology
axiom acquires a new name binding.

## 4. Facts

A fact asserts something about an entity or a pair. It introduces no
name, except where it contains a declaration (§3.1). Use the [relational language](relational-extension.md#5-expression-language)
for the terms and their meaning. The following are alternative ways
to describe parts of §1.

| Form | Assertion |
|---|---|
| `MountainBike(bike17)` | Membership in a classifier |
| `BikeStyle(MountainBike)` | Membership of a classifier in a higher-order type |
| `borrows(Ana, bike17)` | One ordered pair of a named relation |
| `L1.borrower = Ana` | The complete set of L1's borrowers is the singleton containing Ana |
| `MountainBike.terrain = "trails"` | A value of the classifier's own attribute, specified exactly |
| `L1 in Ana.loans` | At least this loan belongs to Ana |
| `Ana.loans = {L1}` | This is Ana's only loan |
| `Bo.loans = {}` or `no Bo.loans` | Bo has no loans |

A state admits declarations, facts and what the state
[expects](#51-what-a-state-expects). Arbitrary
formulas as state-local constraints are deferred. Put invariants in
a document of axioms. For example,
`Ana.loans = {L1}` supplies an exact fact. A comparison such as
`Ana.loans = Bo.loans` can be evaluated as a query, or expected. It supplies no
loans to either person, so it is no fact.

**Fact syntax.** Use named entities as participants and
ground values as member values. These are references, individuals that are [declared there](#31-introducing-an-entity), literals, enumeration
values and [values of a datatype](relational-extension.md#542-values-of-a-datatype),
whose attributes are ground too. Where a relation ends in a datatype or an
enumeration, its participant there is such a value, as in
`likes(Ana, Color.red)`. Below a class of abstract individuals, literals and values
are [instances of that class](relational-extension.md#543-values-that-are-instances-of-a-class),
and a fact can begin with a literal, as in `LetterGrade.A.remark = "excellent"`. An exact member fact may also enumerate those values in a set
literal. In an individual's body the receiver is implicit (§4.1).
Use a named relation or an end to assert a link in text. An end without a
name [goes by its type](#41-member-facts) where that is clear. Where it is not, the
association remains legal and the host can identify it by declaration. Where a state in
text lacks a link that such an association requires, report
`association-without-name` once, at its declaration, with the end to name.

Preserve the order of values supplied for an `ordered` attribute by a
host. For an attribute of an entity, a set literal specifies only
membership. Its spelling supplies no order. Relational navigation reads
distinct values as in
[§2.4](relational-extension.md#24-defining-the-values-of-an-attribute). Within
a value of a datatype the braces do give the order, since it says which
value is meant. The syntax for supplying sequences to an entity awaits the
separate datatype design.

The distinction between inclusion and equality applies even in an open
ontology. An additional loan for Ana is compatible with `L1 in Ana.loans`
and contradicts `Ana.loans = {L1}`. In a state, a second contribution
can reveal this contradiction. No statement overwrites an earlier one.

### 4.1 Member facts

A member equation in an individual's body has that individual as its
receiver. The declaration of `L1` in §1 is equivalent to the following.

```tonto
individual L1: Loan
L1.borrower = Ana
L1.bike = bike17
```

A comma between two member facts is optional, and changes nothing. The same holds between the
attributes of a value. The formatter writes one between facts that share a line, and none after a fact that ends its line.

**Member lookup.** Collect explicit classifications across
the relevant contributions before resolving members. Include inherited
and statically forced classifications (§3.7). A member spelling cannot
select a sortal. Reject classifications that imply distinct ultimate
sortals. For example, if `Employee` specializes the kind `Person`,
both classifications draw identity from Person. If `Employee` declares
`employeeNumber`, then `Employee(Ana)` makes `Ana.employeeNumber`
available even when Ana is declared as a Person. Being a Person alone
does not establish that Ana is an Employee. Neither does a definition of
`Employee` that holds for Ana, since its result comes later. Name
the types that have the member in the error, and offer the classification.

**An end without a name** goes by its type in a state, in lower camel case. For
`@mediation [*] -- [1] (const) Customer` in `Purchase`, that is `P1.customer = Ana`, and `Ana.purchase = {P1}` from the other
side. Look for a declared name first. The name of the type counts only if nothing else that an instance of the owner
could have, through any subtype, is called so or would be. Axioms do not have this, since they
rest on the names that the ontology gives
([INS-09](design-decisions/instances-and-identity.md#ins-09-a-state-calls-an-unnamed-end-by-its-type)).

Apply the same rule to classifiers. A separate `BikeStyle(RoadBike)`
makes `RoadBike.terrain` available just as the inline membership does.
Specializing Bicycle alone does not supply that attribute. Two paths
to the same member identify one declaration. Report ambiguity for
unrelated members of the same name. A classification used for lookup
still requires independent verification when defined (§4.2).

Check the declared value type, endpoint types and multiplicities.
A declaration body on a classifier continues to describe its instances.
Use `MountainBike.terrain = "trails"` to supply a fact about MountainBike
itself. The [equation](relational-extension.md#253-contexts)
`context BikeStyle { definition: fleetSize = #instances }` defines a value for
each bicycle style. The fact `MountainBike.fleetSize = 1` makes a
claim about one style.

### 4.2 Evidence and exactness

Support membership and relation assertions about named entities,
inclusion of values in an end or attribute, and exact member values
supplied as singletons or [set literals](relational-extension.md#541-set-literals).
Resolve names, enumeration literals and datatype values before collecting
the facts. An explicit empty set supplies an exact constraint with no
positive tuples.

For an ordinary member, collect each supplied pair, including pairs
listed in an equality. Keep the equality as a separate obligation on
the final extension. A fact given at the opposite end of the association
can add a pair that makes the equality false.

For a defined member, check every supplied pair against the computed
extension. Also check any exact equality in full. Consider the
following claims about §1.

- `bike17 in Ana.bikes` succeeds because L1 supplies the witness.
- `Ana.bikes = {}` fails because the definition yields bike17.
- `borrows(Bo, bike41)` fails without a loan binding Bo to bike41.
  The claim creates no loan.

Apply the same distinction separately to each specializing relation
and to a general relation computed from them. A claimed general
link supplies no evidence for any branch. An asserted exact set on
the general end must agree with the whole computed union.

Where [an endpoint dependency can be resolved](relational-extension.md#831-resolving-an-endpoint-dependency),
keep each ordinary link that requires membership, even if the
individual fails the candidate restrictions. A provisional witness
pair is internal to evaluation. It cannot supply an asserted link,
satisfy a claim or count toward a bound.

An expression that tests a result must never supply the evidence for
that result. The [rules for defined elements](relational-extension.md#29-assertions-about-defined-types-and-members)
apply equally to assertions in the ontology, its imports and the state.

### 4.3 Grammar

Use the [relational grammar](relational-extension.md#55-core-grammar)
for names, literals, predicate names and set literals. The following
productions restrict their use to ground facts. A document of axioms may
also contain `individualDecl` and `fact`
([relational extension, §2.5.2](relational-extension.md#252-documents-of-axioms)).
A `.state` file contains one or more states, each with a name of its own. One that starts from another
has the header and the removals of [related states, §6](related-states.md#6-grammar).

```ebnf
states         ::= stateDecl+
stateDecl      ::= "state" name "of" name "{" stateItem* "}"
stateItem      ::= individualDecl | localType | fact | expectation
individualDecl ::= "individual" (names (isA typeList)? | ":" typeList) body?
placed         ::= "individual" (name isA | ":") qualifiedName body?
several        ::= "individual" name ("," name)+ isA qualifiedName body?
names          ::= name ("," name)*
isA            ::= "instanceOf" | ":"
body           ::= "{" (localFact (","? localFact)*)? "}"
typeList       ::= qualifiedName ("," qualifiedName)*
localType      ::= stereotype name ("of" natureList)? ("(" ("instanceOf" | ":") typeList ")")?
                   ("specializes" typeList)?
fact           ::= predicateName "(" ground ("," ground)? ")"
                 | slot "=" exact | ground "in" slot | "no" slot
localFact      ::= member "=" exact | ground "in" member | "no" member
slot           ::= entity "." member
entity         ::= qualifiedName
exact          ::= ground | "{" (listed ("," listed)*)? "}"
listed         ::= ground | several
ground         ::= qualifiedName | literal | "-" number | value | placed
value          ::= qualifiedName (string | "{" (attribute (","? attribute)*)? "}")
attribute      ::= name "=" exact
expectation    ::= "expect" ":" formula
                 | "expect" "violation" "of" violation ("," violation)*
violation      ::= qualifiedName ("." string | multiplicity)?
                 | string | multiplicity qualifiedName
multiplicity   ::= "[" bound (".." bound)? "]"
bound          ::= number | "*"
```

A `localType` reads as the header of a type in Tonto, subject to §3.1.
Its `stereotype` and `natureList` are Tonto's. Its optional
`(instanceOf …)` clause, which can also be written `(: …)`, uses the same
nonempty `typeList` as the [relational extension](relational-extension.md#311-several-instanceof-entries).
Only individuals have a fact body.
In `slot` the final segment names one end or attribute on the named
receiver. In `ground` a name resolves to an entity or enumeration
literal. Each entry of a set must itself be ground. Thus
`Ana.loans = Bo.loans` fails even though the right side has the shape
of a qualified name. Resolve applications as classifier membership
or a named relation and check arity. An auxiliary is never a fact.

## 5. Evaluating a state

Use the relational proposal's [evaluation order](relational-extension.md#95-evaluation-order).
A state supplies the data for that procedure. The checker follows these steps.

1. Resolve ontology axioms in their original scopes. Assemble the state
   without rebinding those names. Include new candidate classifiers,
   even those with empty extensions, in the specialization graph and
   in the domains used for dependency analysis. Validate the structure.
   Apply relational §8.3.1 without using population facts to prove
   coverage of the paths. Reject remaining definition cycles.
2. Collect ordinary facts, exact constraints and claims about defined
   elements separately. Preserve their sources. Normalize inverse
   orientations and equivalent instantiation facts. Apply ordinary
   specialization consequences, including the candidate restrictions
   entailed by claims about defined types. Apply power type membership
   to the combined hierarchy, including implied specializations.
   Establish forced ordinary
   classifications (§3.7) before evaluating their dependents.
3. Compute definitions in dependency order, including elaborations
   from grounds and covering redefinitions. For a resolved endpoint
   compute membership from the independent paths and candidate restrictions,
   then compute the relations over both declared domains. Compute each
   contributing relation before its union. Include dependencies of
   classification inferences. A conclusion cannot supply its own evidence.
4. Check the completed instantiation relation for order conflicts
   within the supported structural language (§3.3).
   Check each new type's higher-order membership and ultimate sortal
   chain. Apply §3.7 to ontology and imported classifiers too, preserving
   the exception for automatic power type membership alone.
   Check identity and required common subtypes for the completed
   classifications (§3.7).
   Check claims, exact sets, endpoints,
   bounds, declared disjointness and coverage, specialization, subsetting,
   redefinition equalities and invariants. Recheck the original membership
   conditions and endpoint obligations for resolved dependencies. Never
   manufacture an unnamed witness to make a state pass.
5. Make the resulting extensions available for expression evaluation.
   Distinguish an invalid state from a false formula in a valid state.
   Report the relevant entities, source assertions and violated rule.
   For a failed exact set, identify missing and unexpected values.

The [state evaluator](relational-extension.md#9-evaluating-a-state)
must give the same results for equivalent inputs supplied as text,
through another host or as an RDF graph. A host that lacks the
information needed to establish a complete state must identify that
limitation before treating silence as absence.

Distinguish structural diagnostics from failed checks on instances.
For example, folding the two styles in §1 into an ordinary Tonto
ontology triggers `partition-instances-not-disjoint`. That warning
concerns the absence of an explicit disjointness declaration. To check
the state, count each bicycle's qualifying styles. Report a violation
with the bicycle and its styles if the count differs from one.

### 5.1 What a state expects

An example shows what an axiom means only if somebody
checks what the example gives. Write the expected results into the state, and
every check can compare them. They
[belong to verification](design-decisions/verification.md#ver-08-commitments-expectations-and-exploration):
an expectation is about this example and never a premise.

```tonto
state S1 of fleet {
    // … the facts of §1 …
    expect: Borrower.instances = {Ana}
    expect: MountainBike.fleetSize = 1
}
```

The formula after `expect:` is one of the
[relational language](relational-extension.md#5-expression-language), read
like a query. It can use the names of the state, has no `self`, and sees no
`let` of an axiom document. It is tested in the completed state (step 5
above) and supplies nothing. A false one is reported as
`expectation-failed`, with the values that make it false.

A state can instead be an example of what the axioms exclude. Name each
invariant that it violates, with its context where several have that name, and
write each multiplicity with the end or the attribute that has it. Suppose that `context BikeStyle` also has
`invariant inUse: fleetSize > 0`. The next state introduces a style that no
bicycle has, and a bicycle that has no style.

```tonto
state S2 of fleet {
    subkind TandemBike (instanceOf BikeStyle) specializes Bicycle
    TandemBike.terrain = "roads"

    individual bike17: MountainBike
    individual bike52: Bicycle

    expect violation of inUse, Bicycle.style [1]
}
```

A multiplicity has to say what it belongs to, since a state can violate several of them:

- `Bicycle.style [1]` says how many styles each bicycle has. The name is that of
  an attribute, an end or a relation, after the class that declares it. The class
  can be left out if no other multiplicity reads the same.
- An end may have no name. Its multiplicity then goes before the name of the
  opposite end or of the relation, as in the declaration. Without the name
  `loan`, `[0..1] Loan.bike` would say how many loans each bicycle has.
- One that differs from that of the ontology is reported as
  `expected-violation-unresolved`, with what the ontology says. So is one that
  allows any number, since no state violates it.
- `"multiplicity-violated"` is the code of a violation of any multiplicity, so it does not
  say which one is meant. It is reported in the same way, with those that the state violates.

The other rules of the language have no name and no text in the model, so give
their code between quotation marks, as in `"disjointness-violated"`.

An invariant can [do without a name](relational-extension.md#210-invariants). Quote its formula
as the axioms have it. Suppose that each `Bicycle` has a `maker: string` and a
`serial: string`, and that its context has `invariant: unique maker, serial` and
`invariant: serial != ""`:

```tonto
state S3 of fleet {
    individual bike60: MountainBike { maker = "Rota", serial = "A1" }
    individual bike61: MountainBike { maker = "Rota", serial = "A1" }

    expect violation of "unique maker, serial"
}
```

- Two texts are the same if they have the same words and signs. Spacing,
  comments and the kind of quotation marks do not matter. A formula that contains `"` goes
  between `'`, as in `'serial != ""'`. One that contains both needs a name.
- A name before the text is that of the class, as in `Bicycle."serial != ''"`. It
  can be left out if only one class has an axiom with this text. An axiom outside
  of any class comes first, and one of an imported ontology last.
- A text that no such axiom has is reported as `expected-violation-unresolved`, and so
  is the text of an axiom that has a name. Say which axioms the state does violate,
  and offer them and those with a similar text.
- `"invariant-violated"` is the code of a violation of any axiom, so it does not say
  which one is meant. It is reported in the same way.
- Renaming something also renames it within the quotations.

The same holds for every entry of the list:

- Each listed violation has to occur. Otherwise report
  `expected-violation-absent`.
- Any other violation is still an error, so the state is not an example of
  something it does not mention.
- Expected formulas are tested in the invalid state too, as far as it can be
  evaluated. Some violations leave nothing to evaluate, such as an individual
  of two kinds. Then report `expectation-not-tested` for the others.
- A mistake in reading an axiom or a state is no violation, so
  `"syntax-error"` cannot be expected.

A state can also be a counterexample to a
[conjecture](relational-extension.md#2102-conjectures). Name or quote the conjecture
in the same place, as in `expect violation of oneBikeEach`. The state is valid
then, and has to be, since only a state that satisfies the axioms shows that
something does not follow from them. If it violates an axiom, report
`expectation-not-tested`. If the conjecture holds in it, report
`expected-violation-absent`.

An [independence claim](relational-extension.md#2103-independence-claims) is not refuted by one
state, so none can expect its violation. Write `expect:` with its formula, or with `not` before it.

A tool that only checks documents evaluates every state too, and reports the same. A
violation is an error whether or not the state expects something else, and a conjecture that a valid state
refutes is a warning. Offer to expect all that the state violates, since whatever is left out would
still be an error. Do not offer it if something else that the state expects would then
fail. A violation can lie at an
invariant that many states share, so such a tool reports it at the name of
the state. See [REL-56](design-decisions/relational-language.md#rel-56-a-check-evaluates-every-state).

## 6. Acceptance cases

Use §1 as the baseline and apply each change independently. The
[fleet tests](../packages/language/test/state.test.ts) and
[multi-level tests](../packages/language/test/state-levels.test.ts)
exercise a subset of the cases. The full table gives the target behavior.

| Case | Expected result |
|---|---|
| Evaluate the ontology alone | Neither `Borrower(Ana)` nor its negation follows |
| Evaluate `S1` | Every result in §1 holds. The ontology remains unchanged |
| Move the declaration of Ana from the axioms to S1 | Same results. The axioms can no longer name her |
| Leave out the name of L1, or declare bike17 as the value of `bike` | Same results. Without a name, the loan is `the Loan on line 9` |
| Declare `individual L1, L2: Loan { borrower = Ana, bike = individual: MountainBike }` | Two loans of two bicycles |
| Name the bicycle in that declaration | `syntax-error`. One bicycle cannot be declared twice |
| Declare Ana in the axioms and in S1 | `duplicate-name` with both locations |
| Put the declaration of L1 and its member facts in different contributions | Same state, in either loading order |
| Refer to Ana through two visible names resolving to her declaration | One person. A second declaration of the same name in that scope is an error |
| Give two distinct loans the same participants | The upper bound on `bike17.loan` fails with both loan identities |
| Remove the bike from L1 | Missing mandatory endpoint. No bicycle is chosen automatically |
| Remove L1 and assert `Borrower(Ana)` | `membership-contradicts-definition`. With the same claim in the open ontology, a loan is entailed |
| Add `borrows(Bo, bike41)` | `tuple-contradicts-definition` |
| Add `Ana.loans = {}` | The inverse of `L1.borrower` contributes the unexpected L1 |
| Add `Ana.loans = {L1, L1}` | The equality holds. Repetition changes no bound |
| Also assert `hasStyle(bike17, MountainBike)` | One membership and one style for bike17 |
| Replace `individual bike17: MountainBike` with `individual bike17: Bicycle` and `hasStyle(bike17, MountainBike)` | Same classification and fleet size |
| Remove bike41 | RoadBike remains a style with a computed fleet size of zero |
| Add `MountainBike.fleetSize = 1.0` | Agrees with the computed count by value equality |
| Give bike17 both styles | Violates the single-style bound |
| Remove only the `instanceOf BikeStyle` clause from RoadBike | Reject the new type without a higher-order membership. Its specialization of Bicycle is insufficient |
| Supply `BikeStyle(RoadBike)` separately after `RoadBike.terrain = "roads"` | The attribute resolves. Same classification and results as in §1 |
| Give the state-local RoadBike an `iff` definition | Outside the first implementation. The ontology's definition of Borrower remains available |
| Evaluate T in §3.4 with or without scooter17 | The power type supplies `VehicleType(Scooter)` in both cases. Report the missing higher-order ultimate sortal in T as written. |
| Vehicle declared in §3.4 or imported, with only `VehicleType(Vehicle)` | Accept Vehicle without a further sortal. Restating the membership makes no difference. |
| Assert `VehicleCategory(Vehicle)` in the extended example | Reject. Vehicle is the base itself. |
| Add VehicleCategory and the membership from §3.4 | Accept Scooter with one source of identity. Count its membership in VehicleType once. |
| An independently computed higher-order membership entails a unique ultimate sortal | Accept it without an explicit `instanceOf` clause |
| A state introduces an individual named `loans` | `some loans` in the ontology's definition of Borrower still reads `self.loans` |
| State body contains `Ana.loans = Bo.loans` | Reject the general constraint in this position. The expression remains available as a query |
| Declare an additional `kind Company` in S1 with no higher-order membership | Reject the declaration even if Company has no instances |
| Evaluate V in §3.5 with and without `complete` | Only the complete set requires v to instantiate a listed specific |
| Add `subkind Scooter specializes Vehicle` to V | Reject under either coverage rule |
| Evaluate [Race](structural-entailments.md#when-is-only-one-classification-left) with only the class A assertion | Infer UnassistedBike for bike17. Removing the exclusion leaves a choice. Removing completeness permits a bicycle outside both specifics. |
| Add `byUse` from §3.5 to the ontology, then mark it `complete` | Report the uncovered styles MountainBike and RoadBike. Classifying the styles resolves the gap |
| Add `availableStyles` from §3.6 to the axioms | Report `invariant-violated` for S1 with RoadBike as the unexpected style, even without bike41 |
| Replace the equality in §3.6 with `{MountainBike} subsets BikeStyle.instances` | S1 satisfies the inclusion. RoadBike is allowed |
| Use RoadBike in a sibling state without declaring it there or in the ontology | Unresolved name |
| Compare two local declarations spelled `Bo` in different states | No cross-state identity judgment |
| Supply a state without a time or world | Fully evaluable |
| Check exam1 in Finals (§3.4) without a completion date | Treat exam1 as completed and check its candidate bound. Removing the only candidate link violates the bound. |

### 6.1 The partners to an exchange

[Run the sale](examples/exchange/README.md) · [Preview tests](../packages/language/test/state-exchange.test.ts)

Use the [exchange ontology](relational-extension.md#77-the-parties-to-an-economic-agreement).
Ana owes Bo a bicycle and Bo owes Ana payment. Each commitment has
a matching claim held by the other person.

```tonto
state Sale of exchange {
    individual Ana, Bo: Person

    individual goods: EconomicPositionPair {
        commitment = individual: Commitment { bearer = Ana, counterparty = Bo }
        claim = individual: Claim { bearer = Bo, counterparty = Ana }
    }
    individual price: EconomicPositionPair {
        commitment = individual: Commitment { bearer = Bo, counterparty = Ana }
        claim = individual: Claim { bearer = Ana, counterparty = Bo }
    }
    individual sale: EconomicAgreement { pairs = {goods, price} }
}
```

The position links establish `AgreementPartner` for Ana and Bo. Each
pair mediates both of them. The agreement therefore mediates two
people, even though each can be reached through both pairs.

| Query or independent change | Expected result |
|---|---|
| `goods.pairPartners`, `price.pairPartners`, `sale.agreementPartners` | Each yields `{Ana, Bo}` |
| `sale.partners` | `{Ana, Bo}` from the union, without an assertion |
| `Ana.mediatedBy` | `{goods, price, sale}` from six general tuples in total |
| Add `mediates(sale, Ana)` | The claim agrees. Both partners remain |
| Add `sale.partners = {Ana}` | Exact equality fails with unexpected Bo |
| Add `goods.pairPartners = {}` | Exact equality fails with unexpected Ana and Bo. The computed union still includes both |
| Replace Ana with a third person Cy in the payment commitment and claim only | Both pairs still have two partners. The agreement has three and violates its bound |

Repeat the table with the [alternative role definition](relational-extension.md#77-the-parties-to-an-economic-agreement)
`definition: AgreementPartner iff some mediatedBy`. The six links in the unmodified sale and the
seven in the three-person variant are the same under both definitions.
In the variant retain the seventh link for the failed count check.

With the alternative definition, add a person Cy with no position.
Claiming `AgreementPartner(Cy)` or `mediates(sale, Cy)` fails the
respective membership or tuple check. Neither assertion changes the
six computed links. In a separate run give Cy an additional commitment
to Ana outside both pairs. The bearer link now requires Cy to be a partner,
yet no pair reaches Cy. Report the bearer endpoint and the missing
path as well as the commitment's missing whole. Keep the two existing
pairs unchanged.

### 6.2 Classification and enumeration

| Case | Expected result |
|---|---|
| Finals in §3.4, presenting the format before or after FormatX | Resolve both higher-order levels. Only exam1 instantiates FormatX. |
| Remove the scheme membership of ExaminationFormat in Finals | Reject the ungrounded higher level even though FormatX has a classification. |
| Open `organizations` in §3.7 | Leave the common subtype and ultimate sortal unresolved. The ontology permits a state to supply both. |
| Give Acme both classifications in one list or both as separate facts after `individual Acme` | Same result in Registry. A colon or `instanceOf` without an entry is a syntax error. |
| Declare an individual without any asserted or entailed classification in a complete state | Report the missing ultimate sortal. |
| Registry without `Corporation(Acme)`, with Corporation the sole admissible common subtype | Infer the membership and both inherited classifications. |
| Add a second eligible kind and leave Acme's kind unresolved | Require a classification in the state. Asserting either one suffices. Asserting both violates uniqueness. |
| Remove Corporation and supply no common subtype in the state | Reject the state. No new kind is invented. |
| Two classifications share a supertype but imply different ultimate sortals | Reject the combination. |
| A higher-order role lapses while the type retains its ultimate sortal | Loss of the role alone does not end the type. |
| An overlapping set has three specifics and only one pair can share an instance | The pair suffices. A particular state need not exhibit the overlap. |
| Every pair of specifics is necessarily disjoint in an overlapping set | Structural error before evaluating any state. |
| In §3.6, `byStyle` with `[1..*]` and just the two styles | Accept the population. Reject an invariant limiting BikeStyle to those styles. |

## 7. Deferred questions

- **Orderless membership.** Revisit with the structural language.
  When does membership in an orderless
  classifier satisfy §3.4? Should every state-local type also require
  a membership path to an ontology declaration, even if an orderless
  cycle is valid? This additional path requirement is undecided.
- **Individuals in a `.tonto` file.** Permanent individuals and facts
  belong to a document of axioms. An ontology that could name them itself
  would need its own rules for publishing, importing and exporting them.
- **Definitions and facts.** Defer a definition of a type introduced by a state
  (§3.1) and expressions beyond the ground facts in §4.
  Arbitrary state-local constraints remain deferred independently of
  these questions.
- **Situations.** A situation individual can be named and classified.
  Whether its declaration in a state implies that it obtains there
  remains open. So do the representation of non-obtaining situations,
  conditions for obtaining, and any correspondence between a state and
  a maximal situation. Do not infer an answer from the unique name or
  completeness rules.
- **Worlds and time.** The [temporal interpretation](temporal-integration.md#4-temporal-interpretation)
  specifies identity, lifetimes and facts in a history. [Related states](related-states.md)
  proposes a notation for one. Defer temporal
  syntax in axioms, interval representation and execution of history checks.
  Keep the existing structural checks on `const` and `addOnly`.
- **Reasoning over possibilities.** Defer general proofs of necessary
  coverage, possible instantiation and satisfiability. Preserve the
  direct structural checks and the complete-state checks above.
- **Selective completeness.** Partial descriptions remain meaningful
  as ontology assertions. Closing particular extensions or portions
  of a domain in an otherwise incomplete state requires a later design.
- **Concrete syntax and tooling.** Settle discovery
  and how to associate several documents with a state separately.
- **Expectations.** An [expected violation](#51-what-a-state-expects) names or quotes
  an axiom or a multiplicity and not the instance that breaks it. Of another rule of the
  language, such as the disjointness of a generalization set, it gives only the code. A state cannot yet say that a formula has no value, or expect
  something at one position of a history.
