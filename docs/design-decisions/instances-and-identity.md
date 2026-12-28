# Instances and identity

[Decision index](README.md) · [Instances specification](../instances-extension.md)

## INS-01 A complete state needs no clock

**Accepted**

**Question.** Does presenting instances require a world, a timestamp or
a situation individual? The original term *snapshot* suggested an
instant even when all stated facts held throughout an interval.

**Decision.** A standalone state supplies one finite, complete
interpretation in a stated scope. Assemble all contributions before
checking it. Keep *snapshot* for the RDF layer.

**Reason.** An ontology that names Ana and says nothing about loans
leaves her borrower status open. In a complete state whose evidence
supplies no loan, `Borrower(Ana)` is false. A branch's partial list of
loans cannot by itself establish that result for an entire fleet.

**Consequence.** File boundaries carry no completeness assumption.
Declaring S1 creates no situation individual. Assertions about separate
times cannot simply be pooled. Two consecutive loans could then look
simultaneous. Selective completeness and a correspondence with maximal
situations remain deferred.

[States](../instances-extension.md#2-states) · [Deferred questions](../instances-extension.md#7-deferred-questions)

## INS-02 Names distinguish entities within a state

**Accepted**

**Question.** When two loans have identical participants, can the
checker identify the loans to satisfy a bound?

**Decision.** Apply the unique name assumption to distinct declarations
in an assembled state. Resolve aliases and qualification before comparing
identities. Use `individual` for individuals and the existing classifier
keywords for types that are themselves instances.

**Reason.** L1 and L2 can support one pair in `borrows` and still
violate the bound on current loans for one bicycle. Conversely, two
visible names for one imported declaration give only one loan.

**Consequence.** Never merge declarations to repair a violation. The
assumption adds no inequality to an open ontology and establishes no
identity between two local declarations spelled Bo in separate states.
A history must supply that identity.

[Declarations and identity](../instances-extension.md#3-declarations-and-identity) · [Loan replacement](../temporal-integration.md#2-what-carries-over-directly)

## INS-03 Facts supply evidence and exact sets add obligations

**Accepted**

**Question.** Is `Ana.loans = {L1}` an assignment that can overwrite
an earlier description? Can a claim about a defined element make
itself true?

**Decision.** Combine ordinary facts from all sources. Inclusion supplies
a member. Equality additionally fixes the complete value set. Check
claims on defined elements against independent evidence.

**Reason.** If L2 names Ana as borrower, `L1 in Ana.loans` can still
hold. The equality fails with unexpected L2, regardless of load order.
An explicit empty set is equally informative. A claim of Borrower cannot
create a missing loan in a complete state.

**Consequence.** Keep positive tuples, exact sets and claims separate.
Preserve sources through inverse normalization. In an open ontology a
definition can entail an unnamed witness. A state checker reports
what is missing. The same principle applies to general links computed
from a union of redefinitions.

[Evidence and exactness](../instances-extension.md#42-evidence-and-exactness) · [Assertions about defined elements](../relational-extension.md#29-assertions-about-defined-types-and-members)

## INS-04 Limits on what a state may declare

**Accepted**

**Question.** Should a state become a second place to extend the
ontology or impose arbitrary formulas?

**Decision.** Start with declarations and ground facts. A qualifying
new type may specify specializations and memberships. Defer its own
`iff`, new attributes, associations, generalization sets and arbitrary
state-local constraints. A state cannot redefine an ontology element.

**Reason.** `RoadBike.terrain = "roads"` supplies a fact about a style.
The definition of `fleetSize` already applies to it. Allowing
`Ana.loans = Bo.loans` as input would introduce a constraint without
supplying either person's loans. It is already useful as a query.

**Consequence.** Keep queries independent of population evidence. For
textual links use a named relation or end. Hosts may use declaration
identity for unnamed associations. What such a constraint would test in one
state can be [expected](relational-language.md#rel-48-a-state-can-say-what-it-expects) there.

[Local declarations](../instances-extension.md#31-introducing-an-entity) · [Facts](../instances-extension.md#4-facts) · [Deferred forms](../instances-extension.md#7-deferred-questions)

## INS-05 Identity can be required before its source is known

**Accepted**

**Question.** Must the declaration of a named entity always state its
ultimate sortal explicitly?

**Decision.** Require exactly one ultimate sortal for an individual or
a classifier presented as an instance. An open description may leave
the choice unresolved. A complete state must determine it.

**Reason.** `individual Ana: Agent` can express what is
known. A separate `Employee(Ana)` may establish Person through
specialization. Requiring the kind again would duplicate a consequence.
The name Ana settles which entity is meant, independently of how its
identity is grounded.

**Consequence.** Check inherited, explicit and independently entailed
classifications together. Two distinct ultimate sortals are a conflict
even when they share a supertype. Apply the same reasoning one level
up to a classifier that is itself classified.

[Identity and joint classification](../instances-extension.md#37-identity-and-joint-classification) · [Higher-order introduction](../instances-extension.md#34-when-a-state-may-introduce-a-type)

## INS-06 Evidence for joint classification

**Accepted**

**Question.** Can two types share an instance merely because they admit
the same nature? Conversely, must one directly specialize the other?

**Decision.** Require a common supertype or common subtype, using
reflexive and transitive specialization. Without a common supertype
the entity must instantiate a common subtype. Other incompatibilities
still apply.

**Reason.** Agent and Organization may both classify functional complexes
without sharing any type. A shared SocialEntity permits overlap even
when Organization does not specialize Agent. If Agent and LegalEntity
lack a common supertype, an unrelated corporation elsewhere in the
population cannot justify the two classifications of Acme.

**Consequence.** The common subtype can be unknown in an open
description. A state may supply Corporation as an instance of
OrganizationKind and establish `Corporation(Acme)`. Resolve the combined
hierarchy before rejecting the state. A shared higher-order classifier
is a different relationship from a common supertype.

[Acme and Corporation](../instances-extension.md#37-identity-and-joint-classification) · [Acceptance cases](../instances-extension.md#62-classification-and-enumeration)

## INS-07 Inference by elimination needs an exhaustive candidate set

**Accepted**

**Question.** If Person is the only kind drawn under Agent, must an
Agent be a Person? An early example assumed the diagram settled this.

**Decision.** Infer a required classification when only one admissible
choice remains. Establish which candidates are available before
eliminating alternatives. Apply this rule also to required common subtypes.

**Reason.** A compatible kind can share a supertype with Agent without
appearing below it. Higher-order declarations can also admit kinds
supplied later. A fixed vocabulary still leaves questions about
individual memberships open.

**Consequence.** Retain the grounds for exclusions. If no candidate
can qualify, report inconsistency. If alternatives remain and the
complete state supplies no required witness, report the missing
classification. Keep claims about defined classifiers subject to their
definitions. This local inference does not prove general coverage.

[Elimination](../instances-extension.md#37-identity-and-joint-classification) · [Scope of reasoning](verification.md)

## INS-08 Member lookup across contributions

**Accepted**

**Question.** Should `Ana.employeeNumber` resolve when Ana is declared
as Person and a second document asserts Employee? Should spelling a
member be enough to select a kind?

**Decision.** Resolve members using explicit, inherited and statically
forced classifications across contributions. Keep ontology bindings
fixed when loading a state.

**Reason.** The shared kind establishes compatibility, but Person alone
does not establish Employee. Similarly, specializing Bicycle gives
RoadBike no `terrain` property on the classifier itself. A separate
`BikeStyle(RoadBike)` supplies the missing classification.

**Consequence.** Do not let loading order, a member spelling or a later
query result select a classification. If `definition: Adult iff age >= 18` is given and Ana is 40,
a state still says `Adult(Ana)` before it gives her a member that only adults
have. The error names the types that have the member. Collapse repeated paths to the
same declaration. Report unrelated members of the same name as
ambiguous. A defined membership used for lookup still needs verification.

[Member facts](../instances-extension.md#41-member-facts) · [Name resolution](../relational-extension.md#81-name-resolution)

## INS-09 A state calls an unnamed end by its type

**Accepted**

**Question.** `@mediation [*] -- [1] (const) Customer` names neither end. Does a state need a name in the
ontology before it can say who the customer is?

**Decision.** No. In a state, and in a question about one, the end goes by its type in lower camel case, as in
`P1.customer = Ana`. This holds only if no other member that an instance of the owner could have is called so,
whether it has that name or would go by it. A name that the ontology gives takes precedence.

**Reason.** The error asked for exactly this name. OCL has the same convention. The type fails to
identify an end only where two could be meant, so only that is an error.

- *Axioms too.* They are part of the ontology and exported with it, and rest on the names that its author has chosen.
- *A plural for `[*]`.* A rule for plurals would be wrong for many words, and for most languages.
- *Any end that the types of the individual leave as the only one.* A further classification would then change what a fact means.

**Consequence.** A change to the ontology can make such a name ambiguous, and then the state has an error.
Renaming the type renames these uses as well. Messages and the states that `tonto prove` and
`tonto examples` write use the name of the opposite end or of the relation if there is one.

[Member facts](../instances-extension.md#41-member-facts)
