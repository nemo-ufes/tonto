# Relational language

[Decision index](README.md) · [Relational specification](../relational-extension.md) · [Tutorial](../relational-tutorial.md)

## REL-01 What a definition commits the ontology to

**Accepted**

**Question.** If every borrower has a loan, does everyone with a loan
qualify as a borrower? A necessary condition alone leaves the converse
open. Other axioms, such as a mediation's endpoint type, may settle it.

**Decision.** Use `iff` for necessary and sufficient conditions on
classifiers and relations. Use `=` for the complete value of an
attribute. An invariant constrains interpretations without selecting a
term to compute.

**Reason.** Consider a person with a loan who is outside Borrower.
An invariant on borrowers alone never examines that person.
`role Borrower specializes Person iff some loans` does. Conversely,
an assertion of Borrower in an open ontology entails a loan.

**Consequence.** Evaluate the predicate on eligible candidates, including
people whose membership is still to be determined. A class invariant
applies to the resulting extension. Keep domain obligations distinct
from invariants. A late return may breach a lending rule, while a loan
beginning before its bicycle exists contradicts the intended ontology.

[Axioms and definitions](../relational-extension.md#1-axioms-and-definitions) · [Candidate domain](../relational-extension.md#21-necessary-and-sufficient-conditions-for-instantiation) · [Invariants](../relational-extension.md#210-invariants)

## REL-02 A relation definition binds both participants

**Accepted**

**Question.** Should a relation be defined by a navigation from one
end, or by a predicate on the pair? Should the head repeat the types
in `borrows(p: Person, b: Bicycle)`?

**Decision.** Write `borrows(p, b) iff …`. The structural declaration
supplies the parameter types in source-to-target order. Both names are
explicit even inside a class. The predicate has no implicit `self`.

**Reason.** Two independent tests for a person having a loan and a
bicycle being on loan can join the wrong person to the wrong bicycle.
One predicate can require the **same loan** to witness both ends.
Repeating the types gives the author a second signature to keep in sync.

**Consequence.** Compute one collection of ordered pairs. Both ends,
an inverse declaration and predicate application must agree. Two loans
with the same participants give one pair and two distinct witnesses.
Check multiplicities on the loans as well as on the derived relation.

[Relation predicates](../relational-extension.md#23-defining-when-a-relation-holds) · [Association identity](../relational-extension.md#26-association-identity-and-navigation)

## REL-03 Full Tonto semantics in every host

**Accepted**

**Question.** Could a standalone formula language work from a list of
names and signatures? That would let a graphical modeler parse a
predicate while losing the reason it may be illegal.

**Decision.** Support the full axiom language both embedded and
standalone. A host supplies the structural ontology, scopes, declaration
identities and semantic information. Standalone definitions target
existing vocabulary. Resolve ownership and duplicates across documents.

**Reason.** The same comparison of a mutable age with 18 can define a
phase but conflicts with the rigidity of a subkind. A signature alone
cannot explain the difference. A graphical layout also cannot settle
which of two same-typed mediations supplies the source.

**Consequence.** Compare equivalent embedded and standalone examples
for both results and diagnostics. Imports keep their definitions. A
host can associate an ontology, axiomatizations, a state and queries
independently. File discovery and a particular editor or playground
remain separate choices.

[Host model](../relational-extension.md#14-the-host-model) · [Ownership](../relational-extension.md#254-ownership-and-uniqueness) · [Equivalence tests](../relational-extension.md#116-standalone-axioms-contexts-and-auxiliaries)

## REL-04 A dot can name a declaration or navigate from a type

**Accepted**

**Question.** If `Person` is itself an instance, how can a dot both
qualify a property and read a property of Person? We considered a
second separator, `::`, and treating a class name as shorthand for
all its instances.

**Decision.** Keep Tonto's dot. Declaration positions resolve qualified
names. Value positions navigate from the denoted entity. Use
`context Person` to group axioms about people.

**Reason.** In `context Person`, Person identifies the owner of an
attribute such as age. In a value expression `Person.age` asks for a property
of the classifier itself. A silent switch to `Person.instances.age`
would make the meaning depend on whether a higher-order property of
the same name happened to be present.

**Consequence.** A missing classifier member merits a diagnostic.
`context BikeStyle` binds a style such as MountainBike. Inside it,
`#instances` counts bicycles. The context does not create a classifier.

[Contexts](../relational-extension.md#253-contexts) · [Qualification and navigation](../relational-extension.md#34-qualification-and-navigation-share-) · [REL-18](#rel-18-standalone-attribute-equations-require-a-context)

## REL-05 Helpers have lexical scope

**Accepted**

**Question.** A reusable expression can look like a new ontology
relation. Should every named calculation introduce vocabulary?

**Decision.** Reserve `let` for auxiliary values and predicates. A
parameterized helper supplies its own parameter types, for example
`let stylesOf(p: Person) = p.bikes.style`.

**Reason.** The helper has no structural declaration from which to
recover a signature. Naming a repeated calculation should not create
a relation that a state can populate.

**Consequence.** Preserve bindings on expansion. Check dependencies
and mutable reads through helpers. A document-local helper is invisible
to another document and contributes no independent IRI.

[Auxiliary definitions](../relational-extension.md#64-auxiliary-definitions-with-let) · [REL-02](#rel-02-a-relation-definition-binds-both-participants)

## REL-06 A ground may leave the extension open

**Accepted**

**Question.** Can every `derivedFrom` clause replace an explicit definition?

**Decision.** Honor an explicit predicate subject to its ground. Otherwise
elaborate a ground that uniquely determines the extension. Then consider
eligible covering redefinitions. Keep unresolved grounds as constraints.

**Reason.** A loan with one borrower and one bicycle supplies the pair.
Height alone could ground taller-than, shorter-than or equal-height.
Choosing an operator would supply a missing domain decision. Likewise,
parthood alone cannot say that everyone participating in a relay ran a leg.

**Consequence.** Check elaborated and written definitions alike. An
explicit definition can select participant roles but cannot dispense
with a required common witness. How to establish dependence on aspect
values alone remains open.

[Grounding](../relational-extension.md#27-grounding-and-elaboration-with-derivedfrom) · [Comparatives](../relational-extension.md#274-comparative-relation) · [Relay](../relational-extension.md#78-who-ran-in-a-relay)

## REL-07 Navigation returns sets even at multiplicity one

**Accepted**

**Question.** Should an absent optional value become a special null,
and should a singleton silently change the meaning of equality?

**Decision.** Use sets throughout value expressions, including finite
literals and `{}`. Use equality for the whole set and `in` for inclusion.
Distinguish a formula's truth from the absence of a Boolean value.

**Reason.** If optional numbers a and b are absent, `a = b` holds,
`a < b` fails and `not (a < b)` holds. An absent optional Boolean
also fails equality with `false`. A null or an implicit conversion to
false would collapse these distinctions.

**Consequence.** A definition and an exact fact can compare whole
extensions with the same operators. Counting uses distinct values.
An empty argument to a predicate application fails that test. Empty-set
inclusion still succeeds, which matters for identity across time.

[Values and sets](../relational-extension.md#51-values-and-sets) · [Predicate application](../relational-extension.md#56-predicate-application) · [Cross-instant binding](../temporal-integration.md#5-how-a-formula-could-cross-instants)

## REL-08 Arithmetic and ordered values

**Provisional**

**Question.** How much datatype policy must the first evaluator settle
before the separate datatype design?

**Decision.** Use exact rationals for numbers, value equality and
comparisons within a temporal type. Retain supplied order in the host
while ordinary navigation reads distinct values.

**Reason.** A computed count of 1 must agree with `1.0`. Rounding a
third before multiplying by three can invalidate an exact equation.
Conversely, a set of paragraphs contains too little information to
determine which comes first.

**Consequence.** Division by zero yields the empty set. Defer equations
defining ordered attributes, sequence syntax, temporal arithmetic and
the RDF representation of nonterminating decimals. Revisit these
choices with datatype refinement.

[Attribute equations](../relational-extension.md#24-defining-the-values-of-an-attribute) · [Datatype rules](../relational-extension.md#51-values-and-sets) · [Open questions](../relational-extension.md#13-open-questions)

## REL-09 Compact bindings and repeated navigation

**Accepted**

**Question.** How can an author express a search through related
entities without declaring an auxiliary relation for every step?

**Decision.** Use typed bindings such as `some t: CarModel | t(c)`
and comprehensions such as `{ t: CarModel | some t.instances }`.
Keep the enclosing `self` in scope. Apply postfix `+` or `*` to the
immediately preceding repeatable navigation step.

**Reason.** A binding needs a domain. The explicit type tells the reader
whether the candidates are cars or models. A path such as
`self.parent+.organization` follows parent links repeatedly and
collects organizations once. Repeating the whole path would ask a
different question and may be ill-typed.

**Consequence.** A named relation can expose a composed step for
repetition. Traversing `types+` can reach a higher-order type without
asserting direct membership. A return path through a cycle alone
establishes no self-instantiation.

[Quantification](../relational-extension.md#6-typed-comprehension-and-quantification) · [Closure](../relational-extension.md#4-relational-closure-operators)

## REL-10 Typing set expressions

**Accepted**

**Question.** Must the ontology name a common subtype before an author
can use the members guaranteed by both sides of a set intersection?

**Decision.** For entity sets, keep the alternatives of a union, combine
the guarantees of an intersection and retain the left operand's
guarantees for a difference.

**Reason.** A model in the intersection of TruckModel and
BatteryElectricModel classifies vehicles with both a rated payload and
a battery capacity. The union can also include diesel truck models.
Removing the battery-electric models still leaves only truck models.

**Consequence.** The two attribute paths through the intersection
remain well typed without a named ElectricTruckModel. Declaring that
subtype alone leaves open whether it exhausts the intersection.

[Set expressions](../relational-extension.md#822-typing-set-expressions) · [Inherited bases](multi-level-modeling.md#mlt-21-inheriting-several-bases) · [Conformance cases](../relational-extension.md#115-multi-level-modeling)

## REL-11 Positive membership tests in comprehensions

**Accepted**

[REL-15](#rel-15-composing-typing-guarantees) generalizes the rules
in REL-11 through REL-14 to compound formulas.

**Question.** Should rewriting an intersection as a comprehension
lose a classification needed for subsequent navigation?

**Decision.** Retain the declared type and each classification of the
bound variable established by an explicit positive membership test
in the filter or its conjunctions. Recognize all three spellings of
[instantiation](multi-level-modeling.md#mlt-01-one-entity-can-classify-and-be-classified).

**Reason.** Selecting the truck models that instantiate BatteryElectricModel
gives the same models as intersecting the two extensions. In either
form their vehicles have both a payload and a battery capacity.

**Consequence.** The checker can recover these guarantees from the
resolved expression without proving arbitrary implications. The rule
concerns the elements returned by the comprehension. The scope of
refinement within a conjunction is covered by [REL-12](#rel-12-order-independent-refinement-in-conjunctions).

[Result typing](../relational-extension.md#823-typing-comprehension-results) · [Set expressions](#rel-10-typing-set-expressions) · [Conformance cases](../relational-extension.md#115-multi-level-modeling)

## REL-12 Order-independent refinement in conjunctions

**Accepted**

**Question.** Must a membership test precede the navigation it justifies?

**Decision.** Collect explicit positive membership tests across the
conjunction. Use them to refine the same variable in other conjuncts
regardless of textual order.

**Reason.** A truck has a battery capacity available through its
classification as a battery-electric vehicle. Reversing the order of
the classification test and the capacity comparison asks the same
question about the same trucks.

**Consequence.** Check membership before a dependent read. A diesel
truck outside the classification makes the conjunction false and
remains in the domain of a quantifier over trucks.

[Typing rule](../relational-extension.md#824-refinement-within-a-conjunction) · [Evaluation](../relational-extension.md#94-comprehension-evaluation) · [Conformance cases](../relational-extension.md#115-multi-level-modeling)

## REL-13 Refinement through implication

**Superseded** by [REL-16](#rel-16-symmetric-refinement-through-implication).

**Question.** Can a formula about all trucks refer to battery capacity
when its antecedent establishes that the truck is battery-electric?

**Decision.** In `P implies Q`, check P in the enclosing context.
Use its explicit positive membership tests, including tests combined
by [conjunction](#rel-12-order-independent-refinement-in-conjunctions),
to refine the corresponding variables throughout Q only.

**Reason.** A diesel truck outside BatteryElectricVehicle satisfies
the implication without a battery value. For a battery-electric truck,
the test establishes exactly the classification needed to read it.

**Consequence.** Preserve the quantifier domain. A successful
implication alone establishes no membership from its antecedent.
Keep the dependencies of both operands even when the population
contains no battery-electric trucks.

[Typing rule](../relational-extension.md#825-refinement-through-implication) · [Evaluation](../relational-extension.md#94-comprehension-evaluation) · [Conformance cases](../relational-extension.md#115-multi-level-modeling)

## REL-14 Order-independent refinement in disjunctions

**Accepted**

**Question.** Should writing `P implies Q` as `not P or Q` lose the
classification that permits a read in Q?

**Decision.** For an explicit membership test P, use the falsity of
`not P` to refine the same variable in the other disjuncts. Accept
all three membership spellings and either order of the operands.

**Reason.** A diesel truck already satisfies the negated membership
test. Only a battery-electric truck needs the capacity comparison.
Reversing the disjuncts changes neither the question nor the vehicles
for which the comparison matters.

**Consequence.** Check the membership before the dependent read.
The refinement ends with the disjunction. A positive membership test
as a disjunct supplies no such guarantee to its siblings.

[Typing rule](../relational-extension.md#826-refinement-within-a-disjunction) · [Implication](#rel-16-symmetric-refinement-through-implication) · [Conformance cases](../relational-extension.md#115-multi-level-modeling)

## REL-15 Composing typing guarantees

**Accepted**

**Question.** Can the checker handle nested formulas and shared
supertypes without searching for logical equivalents?

**Decision.** Compute the positive classifications guaranteed by
each truth value of a formula. Negation swaps the two sets. Combine
guarantees that hold together and retain common guarantees across
alternatives. Include semantic supertypes before taking the intersection
and keep each classification attached to its resolved variable.

**Reason.** If `not (Truck(v) and BatteryElectricVehicle(v))` is false,
v has both classifications. If `Car(v) or Truck(v)` is true, v has
their common supertype Vehicle. The latter inference would be lost
if the checker compared only the two written classifier names.

**Consequence.** Use the same calculation for [comprehension results](#rel-11-positive-membership-tests-in-comprehensions),
[conjunction](#rel-12-order-independent-refinement-in-conjunctions),
[implication](#rel-16-symmetric-refinement-through-implication) and
[disjunction](#rel-14-order-independent-refinement-in-disjunctions).
Preserve the original binding domains and definition dependencies.
The calculation establishes sufficient guarantees and can miss
consequences that require further logical reasoning.

[Composition table](../relational-extension.md#827-composing-typing-guarantees) · [Semantic specialization](multi-level-modeling.md#mlt-19-navigation-by-proper-specialization) · [Conformance cases](../relational-extension.md#115-multi-level-modeling)

## REL-16 Symmetric refinement through implication

**Accepted** · Supersedes [REL-13](#rel-13-refinement-through-implication).

**Question.** Should taking the contrapositive of a well-typed
implication make an attribute read invalid?

**Decision.** In `P implies Q`, check P with the classifications
guaranteed by the falsity of Q. Check Q with those guaranteed by
the truth of P. Use the [composition table](#rel-15-composing-typing-guarantees)
to compute both sets independently of the reads they justify.

**Reason.** The earlier rule handled the battery capacity of a truck
when the antecedent classified it as battery-electric. Taking the
contrapositive moves the read to the antecedent and the negated test
to the consequent. The same trucks still require a capacity check.
Writing `not P or Q` already permits both refinements under
[REL-14](#rel-14-order-independent-refinement-in-disjunctions).

**Consequence.** Check the relevant membership before a dependent
read on either side. The converse can still fail to type-check.
Preserve the quantifier domain, both operands' dependencies and the
separate guarantees of the whole formula.

[Typing rule](../relational-extension.md#825-refinement-through-implication) · [Evaluation](../relational-extension.md#94-comprehension-evaluation) · [Conformance cases](../relational-extension.md#115-multi-level-modeling)

## REL-17 Refinement through auxiliaries

**Accepted**

**Question.** Can extracting a condition into a `let` binding make a
previously valid navigation ill-typed?

**Decision.** Preserve the true and false guarantees of the expanded
body at each use, with actual arguments substituted in lexical scope.

**Reason.** Naming the test for electric trucks changes neither the
vehicles selected nor the attributes available on those vehicles.

**Consequence.** A checker can reuse results when they agree with
expansion. This decision concerns auxiliaries. Whether to unfold
ontological definitions for refinement remains open.

[Auxiliaries](../relational-extension.md#64-auxiliary-definitions-with-let) · [Example](../relational-extension.md#827-composing-typing-guarantees)

## REL-18 Standalone attribute equations require a context

**Accepted**

**Question.** Should an author also be able to define an attribute
with a function-style head such as `bikeCount(borrower) = #borrower.bikes`?

**Decision.** Use `context Borrower { bikeCount = #bikes }` as the
only standalone form, even for one attribute. The context names the
declaring classifier and binds `self` to each instance in turn.

**Reason.** The context selects the owner even when several classifiers
declare `bikeCount`. An author reads the value through `Ana.bikeCount`.
Allowing a call only in the definition would teach a second notation
that cannot be used to read the value.

**Consequence.** Keep named parameters for classifier and relation
predicates and typed parameters for `let` helpers. A fact about a
single owner still uses navigation. The evaluator preview currently
also accepts the retired form.

[REL-04](#rel-04-a-dot-can-name-a-declaration-or-navigate-from-a-type) · [Grammar](../relational-extension.md#252-standalone-forms) · [Tutorial](../relational-tutorial.md#the-same-axioms-standalone)
