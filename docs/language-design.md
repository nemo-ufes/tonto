# Language design notes

This document explains decisions behind the current tonto language. For the
vocabulary and admissible combinations, use the language guide
(**Tonto: Open Language Guide** or `npx tonto guide`). Its catalogs are
printed from the validator's tables; the principles beside them are prose.
This document is about the reasons for particular shapes, not a second
specification.

If you are coming from OWL or Protégé, [From OWL and Protégé to
tonto](from-owl-and-protege.md) introduces the modeling workflow before these
design notes.

tonto models OntoUML/UFO in its own textual form. An ontology consists of an
`ontology` header and declarations, optionally organized into packages. OWL
and gUFO are export targets, not prerequisites for authoring a tonto model.
The details of packages, imports, and publication are in
[ontology-publication.md](ontology-publication.md); the optional gUFO mapping is
in [gufo-mapping.md](gufo-mapping.md). Changes from earlier tonto versions are
documented separately in [From legacy tonto](legacy-tonto-changes.md), and those since
0.9.4 in [Structural changes](structural-changes.md).

## Association readings

`@structural`, `@temporal`, and `@participational` distinguish *why* one event
is a part of another. A structural part belongs to the definition of the whole
event. A temporal part is a maximal segment projected by an external temporal
scheme. A participational part is projected by exclusive dependence on one
participant. Occupying only part of the whole's duration does not by itself
make an event part temporal. `@presence` expresses a situation's relation to
something it exemplifies.

## End names, bounds, and change

An association and its ends can each have a name. Both names may be qualified
by the source classifier, but they identify different model elements:

```tonto
kind Person
collective Team {
    @membership [*] <>-- hasMember -- [2..*] (members) Person
}
```

`Team.hasMember` names the **association**: `hasMember` is the relation name
written between the dashes and scoped by its source, `Team`. `Team.members`
names an **association end**: `(members)` is the role name beside `Person`.
That end has type `Person`: it names the people who are members of a team. Its
qualifier is `Team`, the classifier at the opposite end of the association. A
name beside `Team` would name the teams of which a person is a member, and
its qualifier would be `Person`.

This distinction matters for references. `subsets` and `redefines` target
named ends such as `Team.members`; naming the association `Team.hasMember`
does not identify an end. A relation written inside a class and one written
at package level express the same association; the parser keeps their source
forms distinct.

The diamond marks the whole in a parthood association. Thus `Wheel --<> [1] Car`
reads “a wheel is part of one car.” A bound at either end counts instances of
that end's type for each instance at the opposite end: the bound beside the
whole counts how many wholes each part belongs to, and the bound beside the
part counts how many parts each whole has. So `[0..1]` at the whole end allows
a part to have no whole or one whole; a bound above one allows sharing. A
second diamond does not express sharing. Omitted multiplicity means `[1]`.

Write `[n]` for exactly `n`, or `[lower..upper]` for a range; `*` is an
unbounded upper bound, and `[*]` is shorthand for `[0..*]`.

End modifiers sit in parentheses before the name: `(const father)`,
`(addOnly children)`, `(staff subsets Team.members)`. `const` says links or
values do not change. `addOnly` says they can only grow: at every later time,
all links or values held earlier are still held, though more may have been
added. This also applies to an optional single link or value, which may go
from absent to present once but cannot be removed or replaced. Multiplicity
must hold [whenever the bound applies](temporal-integration.md#when-multiplicities-apply).
With a fixed multiplicity, nothing can be added and `const` is the
meaningful flag.

For an ordinary association between two intrinsically immutable
individuals, the pair is [fixed by default](temporal-integration.md#ordinary-associations-between-intrinsically-immutable-individuals)
unless the model supplies an external ground. A completed conference
keeps the theorems presented there. Each theorem can still be presented
at further conferences. The [preview](cambridge-properties.md#two-intrinsically-immutable-relata)
checks both directions even when the flags are omitted.

For an ordered attribute, `addOnly` preserves membership but does not require
new values to be appended or the earlier sequence to remain a prefix. It
therefore does not express the stronger prefix condition in the process
constitution axiom. Attributes put modifiers before the type:
`nicknames: ordered string [*]`. `const` and `addOnly` are alternatives.

The event and process distinction affects these claims. An event has
occurred, so its intrinsic properties are fixed. A process may still be
unfolding and its constituting events can accumulate. An end or attribute
marked `addOnly` can express that accumulation. An event participation should
be named in the past (`delivered`, `participatedIn`); a participation in an
ongoing process may use the present.

### Unique attributes

The multiplicity at the opposite end of an association says that nothing is shared, as in
`Person [0..1] -- has -- [*] Phone`. An attribute has no opposite end, so a modifier says it:

```tonto
kind Vehicle {
    plate: unique string [0..1]
    chassisNumber: const unique string
}
```

No two vehicles have a value in common for either attribute at the same time. A vehicle without a
plate clashes with nothing, and the plate of one can later go to another. If the attribute has several
values, as `emails: unique string [*]` does, two instances cannot share any of them.

UML's `{unique}` is something else. It says that one collection has no repetitions, which here holds of
every collection that is not `ordered`. The modifier goes on attributes of classes. A datatype takes none, since two values
with the same attributes are one value. That a combination of attributes or ends is unique is
[said in an axiom](relational-extension.md#2101-constraints-on-ends-and-attributes),
`invariant: unique provider, hospital`. See
[REL-58](design-decisions/relational-language.md#rel-58-the-ontology-says-which-attribute-is-unique).

### Attributes declared again

A more specific type can declare an attribute that it inherits again. This is
the same attribute, with the same values, and the second declaration narrows it:

```tonto
kind Document {
    expiresOn: const date [0..1]
}
subkind Passport specializes Document {
    expiresOn: const date
}
```

A document may have an expiry date, and a passport must have one. The type written
there is the inherited one or a type that specializes it, and the multiplicity lies
within the inherited one. Anything wider is an error, since both declarations hold
of a passport. `const`, `addOnly`, `ordered` and `unique` carry over, and a warning asks to repeat them.

An end is different, since each belongs to an association with links of its own. An end
with the name of an inherited one is another end, and hides it. The warning
`end-hides-inherited` offers `subsets` and `redefines` to say how the two relate.
See [REL-57](design-decisions/relational-language.md#rel-57-an-attribute-declared-again-is-the-inherited-one).

### Values of an enumeration

The values of an enumeration are exactly its own literals. It therefore
specializes neither a datatype nor another enumeration, and no datatype
specializes it. `enumeration-specialization` reports either. That a more
specific class admits only some of the literals is
[said in an axiom](relational-extension.md#212-specialization-inheritance-and-redefinition),
such as `invariant: color in {yellow, orange}` for sodium lamps.

A class of abstract individuals can group an enumeration with other types of values:

```tonto
abstractum Shade
enum Color specializes Shade { red, green, blue }
enum Gray specializes Shade { light, dark }
```

The literals are then instances of `Shade`, in every state and without a declaration, and so are the
values of a datatype below it. See [REL-61](design-decisions/relational-language.md#rel-61-an-enumeration-has-exactly-its-own-literals)
and [REL-62](design-decisions/relational-language.md#rel-62-literals-and-values-are-instances-of-the-class-above-them).

### Approval and event ends

In the [examination example](examples/settlement/README.md#withdrawal-of-approval),
E1 keeps FormatX as its format. Withdrawal of approval removes the
pair from a second `@instantiation` association restricted to
ApprovedExaminationFormat. [TIME-13](design-decisions/temporal-semantics.md#time-13-when-an-association-end-is-fixed)
requires grounds for fixing each end. Completion fixes the candidates
who took the exam. It leaves later decisions about approval open.

The [review of Cambridge properties](cambridge-properties.md) traces
the consequences for ordinary associations, dependence,
definitions, automatic repairs and the two OWL exports. For this
association check all three memberships in the restriction. An explicit
`const` remains a constraint on its result. See
[classifier lifetimes](temporal-integration.md#classifier-lifetimes).

## Relationships and their grounds

A role is anti-rigid: an individual can cease to play it. A relator can found
the role by mediating its bearer and another participant. Read mediation
bounds in both directions. For
`@mediation [1..*] -- [1] (const) Employee`, one employment binds exactly
one employee, while each employee participates in one or more employments.
Run `npx tonto patterns role-and-relator` to see both participants in a
validated model.

A material relation holds because a relator or extrinsic mode binds its ends.
A comparative relation is read from qualities or intrinsic modes. The
`derivedFrom` clause identifies that ground on the relation itself:

```tonto
@material relation Employee [1..*] -- worksFor -- [1..*] Employer derivedFrom Employment
```

Only material and comparative relations take this clause. The declaration
must name its ground; two different relators may bind the same pair. The gUFO
export maps this to `gufo:isDerivedFrom`.

`@begin` and `@end` attributes state when a concrete individual began and
ceased to exist. Both are `const`. `@end` is `[0..1]` on anything that may
still be going on -- an endurant, a process, or a situation -- and `[1]` on
an event, which has ended. Neither attribute is required. Reified qualities and modes
need a bearer with a life, such as an endurant or process. For an event or
situation, write the corresponding fixed property as an attribute instead.

## Documentation belongs to the declaration

`//` is an ordinary comment. Consecutive `///` lines immediately above a
declaration are its documentation. The language server shows it on hover and
with completion proposals. A blank line ends the run. Documentation can
include `@label`, translated labels such as `@label:pt-br`, and translated
prose such as `@pt-br`. Older `label { }` and `description { }` blocks still
parse and have a conversion repair, described in
[From legacy tonto](legacy-tonto-changes.md#documentation-and-modifiers).

Write the meaning of an individual or relationship in domain language.
“A person's contribution as an author” describes the model; “the record
storing authorship” describes a database representation that may not exist.

The guide's catalogs, the rules, the patterns, and the tests are the places
to check whether a design decision still matches the implementation. The
principles in the guide are prose, so cross-check them against the checks.
The current AST
and grammar layout are described in [development.md](development.md#grammar-and-ast).

## Classification and generalization sets

The [design decision index](design-decisions/README.md) links the
alternatives and counterexamples behind the proposed extensions.
See [multi-level modeling](design-decisions/multi-level-modeling.md)
for the reasoning behind the enumeration table.

**Design for the extensions.** The following rules distinguish what
an ontology commits to, what a structural checker can reject and what
one complete state must exhibit. They include proposed checks beyond
the current validator.

### Type identity and power types

An application criterion is essential to a type. Two independently
established types can nevertheless have the same possible extensions.
Use [identity at the appropriate level](instances-extension.md#37-identity-and-joint-classification)
to distinguish them. A [created type persists](temporal-integration.md#classifier-lifetimes).
A timeless type exists at every instant.
Its contingent classifications can change.

Specialization is an immutable, reflexive, transitive and antisymmetric
relation. It entails necessary inclusion. A proper specialization
also requires a possible instance of the supertype outside the subtype
while both exist. Strict necessary inclusion alone does not generally
establish specialization. The [rationale for revising A5–A7](design-decisions/multi-level-modeling.md#mlt-09-application-criteria-and-type-identity)
explains the additional essential dependence.

A power type P of B is a rigid non-sortal. It classifies B and all
its specializations. A classifier H of types specializes P exactly when
every possible instance of H specializes B. This [canonicality principle](design-decisions/multi-level-modeling.md#mlt-12-canonical-power-types)
makes each categorizer of B a proper specialization of P whenever P
exists. It also makes the power type of a specialization of B specialize P.
For example, CarType specializes VehicleType if they are the respective
power types of Car and Vehicle and Car specializes Vehicle.

A base has at most one power type. A power type has exactly one base.
Power types are optional. A power type is timeless when its base is
timeless and begins with its base when the base is created. Its
existence requires power types for all supertypes of the base.
Declaration order carries no temporal commitment. Write
`category VehicleType of types isPowerType`. The treatment of existing
`type … isPowerType` declarations remains a
[structural design issue](design-decisions/multi-level-modeling.md#mlt-11-power-types-are-rigid-non-sortals).

### A higher-order type without a base

`type CarModel` says that its instances are classifiers. To say that
each model classifies only cars, establish Car as a base. For example,
the following declaration permits any number of models per car and
any number of cars per model.

```tonto
kind Car { vin: const string }
type CarModel { modelName: const string }
@instantiation relation Car [*] -- hasModel -- [*] CarModel
```

**Proposed structural warning.** The [preview](examples/fleet/README.md#scope-of-the-preview)
gives this warning where axioms or a state are checked, also for an ontology with
packages. An ontology with neither does not get it yet.
Check every declaration with the
`type` stereotype after resolving the applicable declarations across
packages and imports. If no base is established, report
`higher-order-type-without-base` once on the type name, even if
the type has no known instances and no expression uses it.

An `@instantiation` from Car or a generalization set of Car naming
CarModel as categorizer establishes the base. A higher-order type
also inherits the guarantee from a supertype, including a power type
of Car. A particular model specializing Car supplies no such rule for
other models. Never infer a base by inspecting the current population
or insert an association automatically.

A general non-sortal such as `category CatalogEntry of types` may
classify types across domains. Leave it outside this warning. A power
type requires its own base. Use `powertype-without-base` for a missing
base there and suppress the weaker warning.

[Rationale](design-decisions/multi-level-modeling.md#mlt-20-what-a-higher-order-type-classifies) · [Typing navigation](relational-extension.md#82-type-checking)

### Possibility and the defaults

Every admissible type must have a possible instance. Its extension may
be empty in a particular state or throughout a particular history.
The obligation also applies to types introduced in a state.

Every generalization set makes two commitments. Omitting a modifier
selects its default. There is no unspecified case or new keyword.

| Written modifiers | Coverage | Exclusivity |
|---|---|---|
| Neither | Incomplete | Overlapping |
| `complete` | Complete | Overlapping |
| `disjoint` | Incomplete | Disjoint |
| `complete disjoint` | Complete | Disjoint |

For a general type G and the listed specifics, use these readings at
every classification level.

| Reading | Commitment |
|---|---|
| Complete | In every admissible interpretation, every G instantiates at least one specific. |
| Incomplete | Some admissible interpretation has a G outside all the specifics. |
| Disjoint | In every admissible interpretation, each G instantiates at most one specific. |
| Overlapping | Some admissible interpretation has a G instantiating two distinct specifics simultaneously. One such pair suffices. |

Different possibilities can have different witnesses in different
interpretations. A [complete state](instances-extension.md#21-completeness)
must respect coverage and exclusion where required. It need not exhibit
a gap, an overlap or an instance of every type.

Every refinement must [preserve these possibilities](design-decisions/verification.md#ver-09-refinements-preserve-possibility-commitments).
A modeler's expectation that a
particular example should be possible has a [different status](design-decisions/verification.md#ver-08-commitments-expectations-and-exploration).
The [fleet investigation](ontological-commitments.md#what-a-new-declaration-can-change)
compares an unbounded multiplicity, a declared role and the
[deferred extension](design-decisions/verification.md#ver-12-explicit-possibility-declarations)
for explicit possibilities.

**Structural checks.** Reject an overlapping set if every pair of
specifics is provably disjoint, even with no population. For example,
two distinct kinds under a category cannot share an instance. With
three specifics, proving just one pair disjoint is insufficient.
Use established structural incompatibilities and
[classification rules](instances-extension.md#37-identity-and-joint-classification).
An incomplete set whose specifics necessarily cover G would also be
inconsistent. Defer general proofs of necessary coverage and type
satisfiability. Counting the known descendants of G cannot prove
coverage. Keep the direct checks below.

### Multiplicities and categorizers

Two categorizers can each partition the same base even when one
specializes the other. Every car with exactly one model also has
exactly one populated model. The two target extensions can differ
only on classifiers with empty extensions at that point. Keep the
individual partition checks. See [the dynamic counterexample and
proof](design-decisions/multi-level-modeling.md#mlt-14-categorizer-rigidity-and-t14)
and the [open question for rigid partitioners](design-decisions/multi-level-modeling.md#mlt-15-rigid-partitioners).

Multiplicities constrain cardinalities wherever they apply. A zero
lower bound permits absence. An unbounded upper bound places no maximum.
Neither requires a possible witness at a particular cardinality.
Specialization, subsetting, redefinition and other axioms can tighten a
bound. For example, covering redefinitions each requiring exactly one
value can make a general `[0..1]` end effectively mandatory.

A generalization set naming H as categorizer commits each listed
specific to [essential membership in H](design-decisions/multi-level-modeling.md#mlt-16-essential-membership-in-a-named-categorizer).
Whenever the specific exists, H exists and classifies it. This excludes
an anti-rigid H. A semi-rigid H can classify unlisted types contingently.
Instances of H properly specialize the general type B.

**Without a matching `@instantiation` association**, infer only these
consequences and those of the other axioms. Do not synthesize an
association or infer its multiplicities from the modifiers. Even a
complete, disjoint set alone does not close H. A Cardelli power type
includes B itself and cannot serve as the categorizer.

**With a matching association from B to H**, apply the following
additional structural check. The row uses the declared multiplicity
at H, including the usual default `[1]` on an existing association.
The columns describe the listed specifics. This preserves the outcomes
of [Carvalho, Almeida and Guizzardi (2016), Table 3](https://nemo.inf.ufes.br/wp-content/papercite-data/pdf/using_a_well_founded_multi_level_theory_to_support_the_analysis_and_representation_of_the_powertype_pattern_in_conceptual_modeling_2016.pdf#page=11)
as a well-formedness criterion for the four patterns.

| At H | Complete, disjoint | Incomplete, disjoint | Complete, overlapping | Incomplete, overlapping |
|---|---|---|---|---|
| `[1]` | Enumerated | Non-enumerated | Invalid | Invalid |
| `[0..1]` | Invalid | Silent | Invalid | Invalid |
| `[1..*]` | Non-enumerated | Non-enumerated | Silent | Non-enumerated |
| `[*]` | Invalid | Non-enumerated | Invalid | Silent |

- **Enumerated.** The listed specifics exhaust H. A further instance
  of H is excluded even if it currently classifies nothing.
- **Non-enumerated.** Additional instances of H must be admissible.
  An explicit axiom closing H to just the listed specifics conflicts
  with this requirement. A state containing only the listed types can
  still be valid. Never manufacture another type to populate a state.
- **Silent.** The combination leaves enumeration to the other axioms.
- **Invalid.** Reject the declarations independently of the population.
  Retain the [existing structural checks](../packages/language/src/validation/mlt-checks.ts)
  for `complete` paired with a lower bound of zero and overlapping
  paired with an upper bound of one.

For example, with complete, disjoint specifics and `[1..*]`, every
individual must instantiate exactly one *listed* type. The pattern
must leave room for another type to overlap that partition. This is
why closing H to the list fails the structural check even though the
cardinality formula alone would allow it. With `[1]`, an additional
type must be empty whenever it belongs to H and the partition applies.
In the [dynamic case](solver-studies.md#dynamic-membership-and-enumeration)
it could be populated elsewhere. The structural table still excludes
the type from H.

If the list exhausts H by this rule or by an independent ontology axiom,
[H is rigid](design-decisions/multi-level-modeling.md#mlt-17-rigidity-under-exhaustive-enumeration).
Every possible member has essential membership. For example, AgePhase
can be rigid even though Child and Adult are anti-rigid. Equality in a
[single state](instances-extension.md#36-closing-a-higher-order-extension)
does not establish exhaustiveness.

## Extrinsic classifications of abstract individuals

**Temporal decision.** An abstract individual and the types that
[rigidly classify it](temporal-integration.md#extrinsic-classification-of-abstract-individuals)
are timeless. Its intrinsic classifications are fixed, but it can
acquire and lose a classification
grounded in a changing relation to something else. A university can
require a theorem in its curriculum and later drop that requirement.
Being required by the curriculum is a Cambridge property of the theorem.
The theorem undergoes no intrinsic change.

**Structural decision.** [TIME-16](design-decisions/temporal-semantics.md#time-16-abstract-individuals-do-not-play-roles)
keeps `role` and `roleMixin` unavailable for abstract individuals.
Use the relation to the curriculum. For the [featured theorem](examples/classification/README.md#what-makes-a-theorem-featured),
`some T.featuredBy` asks whether any club currently features T.
The place that something has in an abstract structure never changes. A leaf
of a [tree](examples/structures/README.md) is a `subkind` of its nodes.
Whether to introduce another way to name the classification remains
open. The [curator example](cambridge-properties.md#what-the-tools-do-today)
shows the effect of changing links on exported upper bounds.

## Proposed structural extension for orderless types

**Design requirement, pending implementation.** A classifier can be
explicitly declared **orderless**. This is a property of its declaration
in the structural model. Preserve it across imports and expose it to
textual and graphical hosts. The concrete spelling remains open.

| Declaration and evidence | Consequence |
|---|---|
| Ordered type whose order is known | Enforce that order, whether stated or inferred |
| Ordered type whose order is still undetermined | Retain the order constraints and reject contradictions even before a numerical order is known |
| Explicitly orderless type | The type has no fixed ontological order. Its instances need not all have the same order |

An omitted number, a lack of instances and a failure to infer a consistent
order never establish orderlessness. The `of types` clause restricts the
nature of the instances. It does not declare the classifier orderless.
An orderless classifier remains subject to its nature restrictions,
stereotype, specializations and other axioms.

For ordered types, instantiation raises order by one. A cycle of such
steps is inconsistent even if no starting order is known. Explicitly
orderless types can instantiate themselves or each other when the
remaining constraints permit it. Proper specialization stays acyclic.
Never infer orderlessness as a repair for a cycle.

The [current validator](../packages/language/src/validation/mlt-checks.ts)
checks declared instantiation cycles without this distinction. The
[relational extension](relational-extension.md#31-instantiation) also
checks memberships established by definitions. The [instances
extension](instances-extension.md#34-when-a-state-may-introduce-a-type)
separately checks whether a state may introduce a given type.
