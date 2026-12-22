# Individuals, classifier instances and states in Tonto

**Requirements for the instances extension · Working proposal**

An author must be able to name individuals and describe the types they
instantiate as instances in their own right. For example, a bicycle
instantiates MountainBike, which in turn instantiates BikeStyle.
The same facts can contribute to an open ontology or present a complete
state for evaluation. This document specifies the difference.

The examples illustrate proposed syntax. The current parser does not
accept the extension. The [relational proposal](relational-extension.md)
supplies the expression language, definitions and evaluation rules.

| Question | Section |
|---|---|
| What can I write? | [Worked example](#1-a-fleet-and-one-of-its-states) |
| What does a state commit me to? | [States](#2-states) |
| What introduces a new entity? | [Declarations and identity](#3-declarations-and-identity) |
| When may a state introduce a type? | [Higher-order instantiation](#34-when-a-state-may-introduce-a-type) · [Generalization sets](#35-coverage-of-instances) |
| How can an ontology limit the available types? | [Closing a higher-order extension](#36-closing-a-higher-order-extension) |
| How do I assert a link, a classification or an exact set? | [Facts](#4-facts) |
| What can a checker infer or reject? | [Evaluation](#5-evaluating-a-state) · [Acceptance cases](#6-acceptance-cases) |
| What remains undecided? | [Deferred questions](#7-deferred-questions) |

## 1. A fleet and one of its states

Start with a smaller variant of the [bicycle tutorial](relational-tutorial.md).
The ontology names one person and one style. It says what makes a
person a borrower and how to count the bicycles of a style.

```tonto
ontology fleet

kind Person
individual Ana instanceOf Person

kind Bicycle

type BikeStyle {
    terrain: const string
    fleetSize: number = #instances
}

subkind MountainBike (instanceOf BikeStyle) specializes Bicycle
MountainBike.terrain = "trails"

@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) BikeStyle

relator Loan {
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}

role Borrower specializes Person
    iff some loans

@material relation Person (borrower) [0..1] -- borrows -- [*] (bikes) Bicycle
    derivedFrom Loan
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

    individual Bo instanceOf Person
    individual bike17 instanceOf MountainBike
    individual bike41 instanceOf RoadBike

    individual L1 instanceOf Loan {
        borrower = Ana
        bike = bike17
    }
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
| `Person.instances` | `{Ana, Bo}` | One person comes from the ontology and one from the state |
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

## 3. Declarations and identity

### 3.1 Introducing an entity

Use `individual` to introduce an individual in an ontology or a state.
Use the existing classifier keywords to declare types in an ontology.
A state may use those keywords only for instances of higher-order
types (§3.4). Compare these declarations from §1.

```tonto
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle
individual bike41 instanceOf RoadBike
```

A declaration introduces one entity. Its `instanceOf` clause asserts a
membership. Further memberships can be asserted about that same entity
without declaring it again. For example, `Borrower(Ana)` concerns the
person already named `Ana`. Reject undeclared references and duplicate
declarations. Resolve forward references within the applicable scope.

Apply Tonto's structural checks to the combined model, including
stereotypes, natures, specialization, grounding, generalization sets
and higher-order classification. A state cannot weaken an existing
axiom, replace a definition or change the list of specifics in an
ontology's generalization set. Recheck affected
constraints even when their declarations are in the ontology.

**Provisional scope for state-local types.** A state may declare a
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
they have the same borrower and bicycle. If the bicycle admits at most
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

Every type introduced in a state must itself instantiate at least one
higher-order type in the **completed interpretation**. A membership
established by the ontology's semantics counts just as an explicit
membership does. All other types are completely specified in the
ontology and its imports. Apply the rule to each new type, including
a new higher-order type.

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
ontology declares the power type of Vehicle.

```tonto
ontology transport

kind Vehicle
type VehicleType isPowerType
@instantiation relation Vehicle [*] -- hasType -- [1..*] VehicleType
```

```tonto
state T of transport {
    subkind Scooter specializes Vehicle
    individual scooter17 instanceOf Scooter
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
`G.instances = A.instances + B.instances`. Without `complete`, the set
allows an instance of `G` to belong to neither specific. It requires
no such witness in any given state. Independently, `disjoint` forbids
an instance from belonging to both.

```tonto
ontology vehicles

kind Vehicle
subkind Car specializes Vehicle
subkind Bicycle specializes Vehicle

disjoint genset vehiclesByKind where Car, Bicycle specializes Vehicle
```

```tonto
state V of vehicles {
    individual v instanceOf Vehicle
}
```

The state is complete. The generalization set is incomplete. In `V`,
`Vehicle(v)` is true, and `Car(v)` and `Bicycle(v)` are both false.
Adding `complete` to the set makes `V` invalid. Leaving it off gives
no permission to declare `subkind Scooter specializes Vehicle` in `V`.
There is no higher-order type in this ontology for Scooter to instantiate.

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
to the ontology in §1.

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
of `RoadBike` and its terrain fact into the ontology and enumerate
`{MountainBike, RoadBike}` instead.

## 4. Facts

A fact asserts something about an entity or a pair. It introduces no
name. Use the [relational language](relational-extension.md#5-expression-language)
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

The initial state language admits declarations and facts. Arbitrary
formulas as state-local constraints are deferred. Put invariants in
the ontology or its associated axiomatization. For example,
`Ana.loans = {L1}` supplies an exact fact. A comparison such as
`Ana.loans = Bo.loans` can be evaluated as a query. It supplies no
loans to either person and is outside the initial state syntax.

**Provisional fact syntax.** Use named entities as participants and
ground values (references, literals or enumeration values) as member
values. An exact member fact may also enumerate those values in a set
literal. In an individual's body the receiver is implicit (§4.1).
Use a named relation or a named end to assert a link in text. If neither
has a name, the association remains legal and the host can identify it
by declaration. Do not invent a name from its endpoints.

Preserve the order of values supplied for an `ordered` attribute by a
host. A set literal specifies only membership. Its spelling supplies
no order. Relational navigation reads distinct values as in
[§2.4](relational-extension.md#24-defining-the-values-of-an-attribute). The syntax
for supplying sequences and the treatment of user-defined datatype
values await the separate datatype design.

The distinction between inclusion and equality applies even in an open
ontology. An additional loan for Ana is compatible with `L1 in Ana.loans`
and contradicts `Ana.loans = {L1}`. In a state, a second contribution
can reveal this contradiction. No statement overwrites an earlier one.

### 4.1 Member facts

A member equation in an individual's body has that individual as its
receiver. The declaration of `L1` in §1 is equivalent to the following.

```tonto
individual L1 instanceOf Loan
L1.borrower = Ana
L1.bike = bike17
```

**Provisional member lookup.** Collect explicit classifications across
the relevant contributions before resolving members. Include inherited
classifications. Reject classifications that imply distinct ultimate
sortals. For example, if `Employee` specializes the kind `Person`,
both classifications draw identity from Person. If `Employee` declares
`employeeNumber`, then `Employee(Ana)` makes `Ana.employeeNumber`
available even when Ana is declared as a Person. Being a Person alone
does not establish that Ana is an Employee.

Apply the same rule to classifiers. A separate `BikeStyle(RoadBike)`
makes `RoadBike.terrain` available just as the inline membership does.
Specializing Bicycle alone does not supply that attribute. Two paths
to the same member identify one declaration. Report ambiguity for
unrelated members of the same name. A classification used for lookup
still requires independent verification when defined (§4.2).

Check the declared value type, endpoint types and multiplicities.
A declaration body on a classifier continues to describe its instances.
Use `MountainBike.terrain = "trails"` to supply a fact about MountainBike
itself. An attribute equation such as `fleetSize(s) = #s.instances`
defines a value for every owner. The fact `MountainBike.fleetSize = 1`
makes a claim about one owner.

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

An expression that tests a result must never supply the evidence for
that result. The [rules for defined elements](relational-extension.md#29-assertions-about-defined-types-and-members)
apply equally to assertions in the ontology, its imports and the state.

## 5. Evaluating a state

Use the relational proposal's [evaluation order](relational-extension.md#95-evaluation-order).
A state supplies the data for that procedure. The checker follows these steps.

1. Resolve ontology axioms in their original scopes. Assemble the state
   without rebinding those names. Include new candidate classifiers,
   even those with empty extensions, in the specialization graph and
   in the domains used for dependency analysis. Validate the structure.
2. Collect ordinary facts, exact constraints and claims about defined
   elements separately. Preserve their sources. Normalize inverse
   orientations and equivalent instantiation facts. Apply ordinary
   specialization consequences, including the candidate restrictions
   entailed by claims about defined types. Apply power type membership
   to the combined specialization graph.
3. Compute definitions in dependency order, including elaborations
   from grounds. Reject cycles of definition dependencies.
4. Check the completed instantiation relation for order conflicts
   within the supported structural language (§3.3).
   Check that every new type has a qualifying higher-order membership.
   Check claims, exact sets, endpoints,
   bounds, declared disjointness and coverage, and invariants. Never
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

## 6. Acceptance cases

Use §1 as the baseline and apply each change independently. These
are requirements for future tests of the extension.

| Case | Expected result |
|---|---|
| Evaluate the ontology alone | Neither `Borrower(Ana)` nor its negation follows |
| Evaluate `S1` | Every result in §1 holds. The ontology remains unchanged |
| Put the declaration of L1 and its member facts in different contributions | Same state, in either loading order |
| Refer to Ana through two visible names resolving to her declaration | One person. A second declaration of the same name in that scope is an error |
| Give two distinct loans the same participants | The upper bound on `bike17.loan` fails with both loan identities |
| Remove the bike from L1 | Missing mandatory endpoint. No bicycle is chosen automatically |
| Remove L1 and assert `Borrower(Ana)` | `membership-contradicts-definition`. With the same claim in the open ontology, a loan is entailed |
| Add `borrows(Bo, bike41)` | `tuple-contradicts-definition` |
| Add `Ana.loans = {}` | The inverse of `L1.borrower` contributes the unexpected L1 |
| Add `Ana.loans = {L1, L1}` | The equality holds. Repetition changes no bound |
| Also assert `hasStyle(bike17, MountainBike)` | One membership and one style for bike17 |
| Replace `individual bike17 instanceOf MountainBike` with `individual bike17 instanceOf Bicycle` and `hasStyle(bike17, MountainBike)` | Same classification and fleet size |
| Remove bike41 | RoadBike remains a style with a computed fleet size of zero |
| Add `MountainBike.fleetSize = 1.0` | Agrees with the computed count by value equality |
| Give bike17 both styles | Violates the single-style bound |
| Remove only the `instanceOf BikeStyle` clause from RoadBike | Reject the new type without a higher-order membership. Its specialization of Bicycle is insufficient |
| Supply `BikeStyle(RoadBike)` separately after `RoadBike.terrain = "roads"` | The attribute resolves. Same classification and results as in §1 |
| Give the state-local RoadBike an `iff` definition | Outside the first implementation. The ontology's definition of Borrower remains available |
| Evaluate T in §3.4 with or without scooter17 | The power type supplies `VehicleType(Scooter)` in both cases |
| An independently computed higher-order membership is the only qualifying membership of a new type | Accept it without an explicit `instanceOf` clause |
| A state introduces an individual named `loans` | `some loans` in the ontology's definition of Borrower still reads `self.loans` |
| State body contains `Ana.loans = Bo.loans` | Reject the general constraint in this position. The expression remains available as a query |
| Declare an additional `kind Company` in S1 with no higher-order membership | Reject the declaration even if Company has no instances |
| Evaluate V in §3.5 with and without `complete` | Only the complete set requires v to instantiate a listed specific |
| Add `subkind Scooter specializes Vehicle` to V | Reject under either coverage rule |
| Add `byUse` from §3.5 to the ontology, then mark it `complete` | Report the uncovered styles MountainBike and RoadBike. Classifying the styles resolves the gap |
| Add `availableStyles` from §3.6 to the ontology | Report `invariant-violated` for S1 with RoadBike as the unexpected style, even without bike41 |
| Replace the equality in §3.6 with `{MountainBike} in BikeStyle.instances` | S1 satisfies the inclusion. RoadBike is allowed |
| Use RoadBike in a sibling state without declaring it there or in the ontology | Unresolved name |
| Compare two local declarations spelled `Bo` in different states | No cross-state identity judgment |
| Supply a state without a time or world | Fully evaluable |

## 7. Deferred questions

- **Orderless membership.** Revisit with the structural language.
  When does membership in an orderless
  classifier satisfy §3.4? Should every state-local type also require
  a membership path to an ontology declaration, even if an orderless
  cycle is valid? This additional path requirement is undecided.
- **Definitions and facts.** Defer `iff` on a type introduced by a state
  (§3.1) and expressions beyond the provisional ground facts in §4.
  Arbitrary state-local constraints remain deferred independently of
  these questions.
- **Situations.** A situation individual can be named and classified.
  Whether its declaration in a state implies that it obtains there
  remains open. So do the representation of non-obtaining situations,
  conditions for obtaining, and any correspondence between a state and
  a maximal situation. Do not infer an answer from the unique name or
  completeness rules.
- **Worlds and time.** Defer identity across states, succession,
  associating states with intervals, and checks across a history.
  Keep the existing structural checks on `const` and `addOnly`.
- **Selective completeness.** Partial descriptions remain meaningful
  as ontology assertions. Closing particular extensions or portions
  of a domain in an otherwise incomplete state requires a later design.
- **Concrete syntax and tooling.** Settle document headers, discovery,
  how to associate several documents with a state, and the syntax for
  executable expectations separately. The queried results in §1 are
  examples of evaluation, independent of a future `expect` construct.
