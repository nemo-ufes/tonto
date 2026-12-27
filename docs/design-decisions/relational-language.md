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
`definition: Borrower iff some loans` does. Conversely, an assertion of Borrower in an open ontology entails a loan.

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

**Decision.** Write `definition: borrows(p, b) iff …`. [REL-23](#rel-23-defining-a-relation-through-an-end)
adds a form for relations given by a single path, and [REL-25](#rel-25-a-type-definition-has-no-parameter)
removes the parameter from the definition of a type. The structural declaration
supplies the parameter types in source-to-target order. Both names are
explicit. The predicate has no implicit `self`.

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

**Accepted** · Amended by [REL-43](#rel-43-axioms-and-states-have-formats-of-their-own).

**Question.** Could a standalone formula language work from a list of
names and signatures? That would let a graphical modeler parse a
predicate while losing the reason it may be illegal.

**Decision.** Support the full axiom language in every host. A host
supplies the structural ontology, scopes, declaration identities and
semantic information. Axioms target existing vocabulary. Resolve
ownership and duplicates across documents. We first allowed axioms
inside the ontology's declarations too. REL-43 withdrew that form.

**Reason.** The same comparison of a mutable age with 18 can define a
phase but conflicts with the rigidity of a subkind. A signature alone
cannot explain the difference. A graphical layout also cannot settle
which of two same-typed mediations supplies the source.

**Consequence.** Every host gives the same results and diagnostics for
the same ontology and axioms. Imports keep their definitions. A
host can associate an ontology, axiomatizations, a state and queries
independently. File discovery and a particular editor or playground
remain separate choices.

[Host model](../relational-extension.md#14-the-host-model) · [Ownership](../relational-extension.md#254-ownership-and-uniqueness) · [Tests](../relational-extension.md#116-axiom-documents-contexts-and-auxiliaries)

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
[REL-28](#rel-28-a-bare-name-in-a-context-is-a-member-first) settles what
a bare name means inside the context.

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
with a required common witness. Nor can a historical role admit someone
without a founding event. `definition-exceeds-ground` reports either case
on a state. The evaluator preview checks both, for relators and for
extrinsic modes. For a comparison without a definition it compares the
values of the named aspects, if each endpoint has one of each and no
value is absent. How to establish dependence on aspect values alone
remains open.

[Grounding](../relational-extension.md#27-grounding-and-elaboration-with-derivedfrom) · [Comparatives](../relational-extension.md#274-comparative-relation) · [Relay](../relational-extension.md#78-who-ran-in-a-relay)

## REL-07 Navigation returns sets even at multiplicity one

**Accepted**

**Question.** Should an absent optional value become a special null,
and should a singleton silently change the meaning of equality?

**Decision.** Use sets throughout value expressions, including finite
literals and `{}`. Use equality for the whole set and a separate operator
for inclusion, first `in` and since [REL-31](#rel-31-membership-and-inclusion) `subsets`.
Distinguish a formula's truth from the absence of a Boolean value.

**Reason.** If optional numbers a and b are absent, `a = b` holds,
`a < b` fails and `not (a < b)` holds. An absent optional Boolean
also fails equality with `false`. A null or an implicit conversion to
false would collapse these distinctions.

**Consequence.** A definition and an exact fact can compare whole
extensions with the same operators. Counting uses distinct values.
An empty argument to a predicate application fails that test. Empty-set
inclusion still succeeds, which matters for identity across time.
[REL-29](#rel-29-an-operand-must-be-present) later made the checker
reject single-valued operands that may be absent. The results themselves
are unchanged.

[Values and sets](../relational-extension.md#51-values-and-sets) · [Predicate application](../relational-extension.md#56-predicate-application) · [Cross-instant binding](../temporal-integration.md#5-how-a-formula-could-cross-instants)

## REL-08 Arithmetic and ordered values

**Accepted**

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
the RDF representation of nonterminating decimals. They belong to the
datatype design, and add to these rules without changing them. Until then no
formula can use the order or the repetition of values.

[Attribute equations](../relational-extension.md#24-defining-the-values-of-an-attribute) · [Datatype rules](../relational-extension.md#51-values-and-sets) · [Open questions](../relational-extension.md#13-open-questions)

## REL-09 Compact bindings and repeated navigation

**Accepted**

**Question.** How can an author express a search through related
entities without declaring an auxiliary relation for every step?

**Decision.** Use typed bindings such as `some t: CarModel | t(c)`
and comprehensions such as `{ t: CarModel | some t.instances }`.
[REL-20](#rel-20-binding-over-a-path) adds bindings over a path.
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
establishes no self-instantiation. We considered a prefix form,
`unit.^parent`, which would need no rule to tell closure from union.
Keep the postfix form, familiar from regular expressions and SPARQL
paths. [REL-24](#rel-24-spacing-separates-closure-from-union) tells it
from union by spacing.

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

**Decision.** Use `context Borrower { definition: bikeCount = #bikes }` as the
only form, even for one attribute. The context names the
declaring classifier and binds `self` to each instance in turn.

**Reason.** The context selects the owner even when several classifiers
declare `bikeCount`. An author reads the value through `Ana.bikeCount`.
Allowing a call only in the definition would teach a second notation
that cannot be used to read the value.

**Consequence.** Keep named parameters for relation predicates and typed
parameters for `let` helpers. [REL-25](#rel-25-a-type-definition-has-no-parameter)
later removed them from type definitions. A fact about a
single owner still uses navigation. The evaluator preview rejects the
retired form and shows the equation to write in a context.

[REL-04](#rel-04-a-dot-can-name-a-declaration-or-navigate-from-a-type) · [Grammar](../relational-extension.md#252-documents-of-axioms) · [Tutorial](../relational-tutorial.md#who-is-self)

## REL-19 Exactly one

**Accepted**

**Question.** `some` and `no` test a set and quantify a variable.
Counting to one needed `#E = 1`, or a count of a comprehension.
Should `one` complete the pair?

**Decision.** Add `one E` and `one x: T | F` for exactly one, in the
grammar positions of `some` and `no`. Add no word for "at most one"
and no other counted quantifier.

**Reason.** The rule that a provider has one appointment per hospital
reads as `one a: StaffAppointment | a.provider = provider and
a.hospital = hospital`. The alternative intersects two inverse
navigations and counts the result, and is unavailable for attributes.
The same form can compare license numbers. [REL-22](#rel-22-unique-and-acyclic)
abbreviates such cases as `unique`. Alloy's `lone`
is hard to guess, and `#E <= 1` is already clear.

**Consequence.** `one` counts distinct values and ignores absent ones.
It can become false as a set grows, so it cannot define a historical
role. Nested uses count one variable at a time and do not say "exactly
one pair". [REL-27](#rel-27-several-variables-and-fewer-parentheses) adds
a form that does. A hint recommends the multiplicity `[1]` where `one` merely
restates it.

[Values and sets](../relational-extension.md#51-values-and-sets) · [Quantification](../relational-extension.md#6-typed-comprehension-and-quantification) · [REL-07](#rel-07-navigation-returns-sets-even-at-multiplicity-one)

## REL-20 Binding over a path

**Accepted** · Extends [REL-09](#rel-09-compact-bindings-and-repeated-navigation). Its spelling is that of [REL-55](#rel-55-a-colon-binds-and-in-tests).

**Question.** Must an author name a type and then filter it to talk
about the values a path reaches?

**Decision.** Allow `x in E` wherever a comprehension or quantifier
binds a variable. Keep `x: T` for ranging over a type. Parameters of
auxiliaries remain typed.

**Reason.** `all l: Loan | l in loans implies some l.dueOn` needs
`implies`, while the existential version needs `and`. Writing `and`
under `all` demands that every loan belong to this borrower.
`all l in loans | some l.dueOn` leaves no such choice. The path form
also ranges over a set of numbers, which has no type extension to
enumerate.

**Consequence.** The variable takes its type from the expression and
reads only what the expression reads. It adds no dependency on a type's
definition. In a history it can reach a settled participant who has
left the type's extension.

[Bindings](../relational-extension.md#6-typed-comprehension-and-quantification) · [Dependencies](../relational-extension.md#83-dependency-analysis) · [Interpretations and time](../relational-extension.md#96-interpretations-and-time)

## REL-21 Biconditional formulas

**Accepted**

**Question.** `iff` introduces a definition. Should the same word join
two formulas, as `implies` does?

**Decision.** Allow `P iff Q` as a formula, below `implies` in
precedence and without chaining. The `iff` of a definition counts
toward the chain.

**Reason.** An invariant can require that a loan is closed exactly when
it has a return date. Without `iff` the author must state both
implications or compare Boolean values. The word means the same thing
in both places. A chain has two common readings that disagree, so the
author must write the intended grouping.

**Consequence.** Only a definition selects what to compute. An invariant
with `iff` constrains it. Neither operand of a biconditional can rely on
the other for a classification, since each needs a truth value in both
cases.

[Grammar](../relational-extension.md#55-core-grammar) · [Boundaries](../relational-extension.md#53-postfix-and-infix--and-) · [Refinement](../relational-extension.md#825-refinement-through-implication) · [REL-01](#rel-01-what-a-definition-commits-the-ontology-to)

## REL-22 Unique and acyclic

**Accepted** · Amended by [REL-58](#rel-58-the-ontology-says-which-attribute-is-unique),
[REL-59](#rel-59-disjoint-compares-two-sets) and [REL-60](#rel-60-a-constraint-is-the-formula-of-an-invariant).

**Question.** The constraints that answer common
[anti-patterns](../editor-and-tooling.md) can be hard to read as
formulas. Which of them deserve a form of their own?

**Decision (amended 2026-12-26).** Add `unique a, b` over the ends and attributes of a
classifier, and `acyclic e` over one of its ends. Define
each as an abbreviation of an invariant. Two instances break `unique a, b` if they have a value of
`a` in common and one of `b`. Leave the other constraints as formulas.

**Reason.** With [`one`](#rel-19-exactly-one), uniqueness can be written
as a formula, but the author must bind a second appointment and repeat
each member. The formula also has a trap. Without a guard, two providers
who both lack a license number count as having the same one. `unique
licenseNumber` names the intent and leaves out absent values.

`not (self in supervisor+)` is a standard statement about an end that makes the reader
decode closure. By contrast, a
condition that staff be appointed at the hospital of the case depends
on a path specific to the domain. A keyword would add nothing.

At first `unique` compared all the values of a member as one set. Two people with the e-mail addresses
`{a, b}` and `{b, c}` then satisfied `unique emails`, although they share an address, which is what
an author wants to exclude. It also made an attribute with several values differ from an end. For an end, the
maximum of one on the other side says that no value is shared. A key in OWL (`owl:hasKey`) is about shared values
as well. For members with at most one value the two readings agree.

**Consequence.** `unique` compares the instances of one state, so an
appointment can follow another with the same provider and hospital.
Whoever means that no two teams have exactly the same members compares the sets in a formula. The
anti-pattern checks can recognize these answers by
their form. Symmetry, transitivity and similar properties get no
keywords. `supervisor != self` is already short. A way to record that a
reported situation is intended remains open. The evaluator preview checks
both on a state, as the [surgery example](../examples/surgery/README.md)
shows, and gives the hint `unique-restates-multiplicity`.

[Constraints on ends and attributes](../relational-extension.md#2101-constraints-on-ends-and-attributes) · [Closure](../relational-extension.md#4-relational-closure-operators) · [REL-19](#rel-19-exactly-one)

## REL-23 Defining a relation through an end

**Accepted** · Extends [REL-02](#rel-02-a-relation-definition-binds-both-participants).
See [REL-32](#rel-32-standalone-relation-predicates-go-at-the-top-level)
for the placement of a predicate.

**Question.** A runner in a relay is whoever ran one of its legs. Must
the author bind both participants to say so?

**Decision.** Allow `context Relay { definition: runners = legs.runner }`. The
equation gives the value of an end that the class owns and defines the
whole association. Keep `definition: R(x, y) iff …` for conditions on the pair.

**Reason.** Most predicates in our examples only restate a path from one
participant to the other. REL-02 rejected navigation from one end because
two independent tests can join the wrong person to the wrong bicycle.
A single path cannot do that, since each value it yields comes with its
own witness. The equation also reads like the one for an attribute.

The left side is unambiguous. A class has at most one member of each
name, whether an attribute, a relation or an end, wherever the relation
is written. An ontology that adds an end to an imported class is held to
the same rule.

**Consequence.** One association still has one definition. An equation
for each end, or an equation and a predicate, is a duplicate. Only the
class that owns the end can define it, so a subclass that inherits
`members` cannot redefine it by accident. Ownership of the definition
follows the association, which lets an ontology define an end it adds to
an imported class. The value must already have the type at the end. A
predicate would drop other pairs silently. The evaluator preview applies
this rule.

[Ends](../relational-extension.md#261-defining-an-association-through-an-end) · [Association identity](../relational-extension.md#26-association-identity-and-navigation) · [REL-18](#rel-18-standalone-attribute-equations-require-a-context)

## REL-24 Spacing separates closure from union

**Accepted** · Extends [REL-09](#rel-09-compact-bindings-and-repeated-navigation).

**Question.** Axioms have no terminator. When a line ends in `parent+`,
how does a reader know that the next line is not its right operand?

**Decision.** `+` or `*` attached to the name of a step, with no operand
attached to it, is a closure. Any other `+` or `*` is infix.

**Reason.** We first decided by looking ahead and ignored spacing. The
rule needed an exception for each kind of declaration that could follow,
and every new one added to the list. It still joined `ancestorCount =
#parent+` to an equation on the next line, so the author had to write
`#(parent+)`. The examples already wrote closures attached and infix
operators spaced. Tonto names can contain `-` and `/`, so `a-b` and
`a - b` already differ by spacing alone. We also considered semicolons.
They would burden every axiom to settle a few.

**Consequence.** An axiom can end in a closure whatever follows it.
`a+ b` becomes an error with a repair. Unspaced `a+b` remains infix, and
the formatter adds the spaces. The evaluator preview applies the same
rule.

[Operators](../relational-extension.md#53-postfix-and-infix--and-) · [Closure](../relational-extension.md#4-relational-closure-operators)

## REL-25 A type definition has no parameter

**Accepted** · Amends [REL-02](#rel-02-a-relation-definition-binds-both-participants).

**Question.** The definition of a type was written
`definition: Worker(p) iff some p.employments`, like that of a relation. Does it
need the parameter?

**Decision.** Write `definition: Worker iff some employments`. The candidate is
`self`. Drop the form with a parameter.

**Reason.** A type definition concerns one entity at a time,
like a context, so a bare name can only belong to that entity. A
relation has two participants and neither has a claim to `self`.
Parentheses in a head now always mean a relation. We kept the definition
outside `context Worker`, because a context ranges over the workers and
the definition says who they are.

**Consequence.** A participant in a relation head cannot take the name of a classifier or an individual. `definition: worksFor(Ana, Acme) iff
…` would otherwise look like a fact and define every pair. The evaluator
preview rejects the retired form and shows the new one.

[Documents of axioms](../relational-extension.md#252-documents-of-axioms) · [Candidate domain](../relational-extension.md#21-necessary-and-sufficient-conditions-for-instantiation) · [REL-18](#rel-18-standalone-attribute-equations-require-a-context)

## REL-26 A header names the ontology

**Accepted** · Extends [REL-03](#rel-03-full-tonto-semantics-in-every-host).

**Question.** A file of axioms did not say which ontology it was about.
Only the host knew. Should the document say it?

**Decision.** Allow `axioms lending of bikeloans` as the first line. It
applies to the whole document and takes no braces. It is optional where
a host supplies the ontology.

**Reason.** A reader who opens the file, or a tool that finds it in a
folder, needs to know the vocabulary. `state S1 of fleet` already
answers this for states in the same words. A state is a block of facts,
whereas a file of axioms is one document, so braces would only
indent it. We considered `use` for each package. A definition belongs to
the ontology rather than to a package, and the names of all its packages
are what its axioms are about.

**Consequence.** A header that disagrees with the host is an error. The
document's name adds no vocabulary. [REL-43](#rel-43-axioms-and-states-have-formats-of-their-own)
gives these files the extension `.axioms`.
[REL-44](#rel-44-the-ontology-lists-the-axioms-checked-together) says how a
host finds them. Imports of their own remain open. The evaluator preview
reads the header and checks the ontology.

[Documents of axioms](../relational-extension.md#252-documents-of-axioms) · [Host model](../relational-extension.md#14-the-host-model) · [Open questions](../relational-extension.md#13-open-questions)

## REL-27 Several variables and fewer parentheses

**Accepted** · Extends [REL-20](#rel-20-binding-over-a-path).

**Question.** Comparing two members of a staff took two nested
quantifiers. A quantifier after `and` needed parentheses. Are both
necessary?

**Decision.** Let a quantifier bind several variables, as in
`all a, b: staff | F` and `some s: Surgeon, c: SurgicalCase | F`.
Allow a quantifier or local `let` as the last operand of a connective
and after `not`. Its body extends as far right as possible.

**Reason.** The nested forms repeat the quantifier and the domain. For
`one`, nesting also gives the wrong answer, since it counts one variable
at a time. `one s: Surgeon, c: SurgicalCase | F` counts combinations,
which is what the words suggest. The parentheses marked no choice,
because nothing followed them.

**Consequence.** Variables may denote the same entity, as in logic.
Alloy has `disj` to exclude that. We leave the author to write
`a != b`, which keeps the condition visible. Under `all` that inequality
belongs in an antecedent; a bare one is false for every self-pair.
[REL-39](#rel-39-the-diagonal-of-a-comma-form) warns when the comma form
hides the choice. `A and some x: T | B or C`
puts `C` inside the body, so an operand that belongs outside still needs
parentheses around the quantifier. Comprehensions bind one variable
because an expression denotes a set of values, not of pairs.

[Quantification](../relational-extension.md#6-typed-comprehension-and-quantification) · [Precedence](../relational-extension.md#52-operators-and-precedence) · [REL-19](#rel-19-exactly-one)

## REL-28 A bare name in a context is a member first

**Accepted** · Extends [REL-04](#rel-04-a-dot-can-name-a-declaration-or-navigate-from-a-type).

**Question.** In `context Loan`, `bike` can name an end of the loan. If
the ontology also declares an individual `bike`, which one does the
expression mean?

**Decision.** The end. Resolve bound variables first, then namespaces,
then members of `self`, then classifiers and individuals.

**Reason.** Contexts exist so that authors can leave out `self`. We
first put classifiers and individuals ahead of members. Declaring an
individual elsewhere in the ontology could then change an axiom that
nobody touched. An author who adds an end to a class is at least
editing the class that the axiom is about. Namespaces stay ahead of
members, since a namespace alone is not a value and qualified names must
keep their meaning.

**Consequence.** A warning reports each hidden reading. `self.bike`
confirms the member, and a package qualifies the other. A relation
predicate has no `self`, so its bare names always refer to declarations.
The evaluator preview already resolved names in this order.

Two later cases follow the same reasoning.

- **Enumeration literals.** In `status = closed`, a Boolean attribute
  `closed` still wins, and the message offers `LoanStatus.closed`. A
  literal comes before classifiers and individuals. An individual named
  `electric` would otherwise break `powertrain = electric`. The preview
  applies this rule.
- **Members of a narrower type.** `Truck(self) implies payload > 0` does
  not find the payload of a truck. The author writes `self.payload`. If the
  test changed which names are visible, adding it could silently change
  what another name means. The preview applies this rule.

[Resolving the first segment](../relational-extension.md#resolving-the-first-segment) · [Predicates](../relational-extension.md#35-resolving-a-predicate)

## REL-29 An operand must be present

**Accepted** · Extends [REL-07](#rel-07-navigation-returns-sets-even-at-multiplicity-one).

**Question.** An optional due date is absent. Does `startedOn <= dueOn`
hold? REL-07 answers no, but an author who writes the invariant rarely
means that every loan needs a due date. Is a rule for evaluation enough?

**Decision.** Reject an operation on single values if an operand may
be absent. The author can test for a value, bind it with `all d: dueOn`
or `some d: dueOn`, supply a [default](#rel-30-a-default-for-an-absent-value)
or change the multiplicity. Keep the rules of evaluation, and keep
operations on sets as they are. Report only a warning in queries.

**Reason.** No fixed result suits both readings. False makes the invariant
too strong, and under `not` it makes the formula too weak. We first
considered a warning on invariants alone, which would miss the second
case. The checker already computed a minimum and a maximum for every
expression and rejected an operand with several values. It now uses both.

Languages with null safety such as Kotlin and TypeScript require a check
before use and follow it through the code.
[Cedar](https://docs.cedarpolicy.com/policies/validation.html) does the
same for optional attributes in policies. The
[formal core of EdgeQL](https://arxiv.org/pdf/2507.16089), whose values
are also sets, gives equality one value on each side. Alloy has no
such check, and its users report the
[same surprise](https://alloytools.discourse.group/t/tip-pitfalls-with-using-in-for-typechecking/420)
with inclusion. In Tonto an omitted multiplicity means `[1]`, so few
operands need attention.

**Consequence.** Only an explicit test shows that a value is present. If
a comparison counted, two comparisons could justify each other, because
conjuncts have no order. We enumerated small formulas with two optional
values. No accepted formula changed its result when a comparison with an
absent operand was taken to be true instead of false. Counting comparisons as
evidence broke this.

The same reasoning covers an equation. With `deadline: date` in the ontology,
`definition: deadline = dueOn` claims that every loan has a deadline and takes
it from a value that a loan may lack, so it is an error. A filter that might leave nothing still gets only
a hint. Its minimum of zero says that the analysis does not know, and an
error would leave no way to write an equation that the author knows to be right.

We first made a divisor that may be zero an error in an equation. The same
objection applies. In `definition: average = total / units` no multiplicity can
say that `units` differs from zero, so only an invented default remained.
It now gets the hint, and a state with zero units violates the bound. We
also let `#items` count as nonzero when there are items. An average over
the items of an order could not be written before.

Inclusion between sets needs no value. A constraint such as
`staff subsets hospital.employees` is common and correct for a case
without staff. [REL-31](#rel-31-membership-and-inclusion) separates it
from membership, which does need one.

Equality originally needed only one side to be present, and
[REL-38](#rel-38-absence-satisfies-an-inequality) warned when absence
satisfied an inequality. [REL-40](#rel-40-symmetric-presence-for-equality-strict-else-and-empty-inclusion)
later amended this rule so single-valued `=` and `!=` require both sides
to be present unless compared with `{}`.

[Operands that may be absent](../relational-extension.md#843-operands-that-may-be-absent) · [Composing guarantees](../relational-extension.md#827-composing-typing-guarantees) · [REL-12](#rel-12-order-independent-refinement-in-conjunctions)

## REL-30 A default for an absent value

**Accepted**

**Question.** The total of an order includes a shipping cost that may be
absent. How can an equation say that it then counts as zero?

**Decision.** Add `E else F`, which gives `E` or, if it is empty, `F`.
Require parentheses around it when it is an operand.

**Reason.** Nothing in the language expressed this. Selecting from
`{shippingCost, 0}` yields a set whose maximum is two, which arithmetic
rejects. Since [REL-29](#rel-29-an-operand-must-be-present) rejects the
bare sum, authors need a direct repair. Other languages write `??` or
`?:`. We prefer a word, like the other operators on formulas and sets.
They also give the operator a precedence, which readers must remember to
tell the default of a term from the default of the sum.

The right side of `implies` and `iff` needs the parentheses as well. We
first allowed a bare default there. `late implies waived else onTime` then
looked like a condition with two cases. If the loan is not late, that
reading requires `onTime`, while the formula simply holds.

**Consequence.** `else` works for entities as well as numbers. Its result
can change when a value is added, so it cannot define a historical role.
We added no `if … then … else`, for lack of an example that needs one. The
evaluator preview supports `else` and asks for the parentheses.

[Values and sets](../relational-extension.md#51-values-and-sets) · [Grammar](../relational-extension.md#55-core-grammar)

## REL-31 Membership and inclusion

**Accepted** · Amends [REL-07](#rel-07-navigation-returns-sets-even-at-multiplicity-one).

**Question.** `E in F` held when every element of `E` was in `F`. With
one value on the left it tested membership, and with several it
compared sets. Should one operator do both?

**Decision.** `x in F` tests whether a single value is an element of `F`.
`E subsets F` tests whether a set is included in another.

**Reason.** The two agree only when the left side has exactly one value.
`pet in Dog.instances` held for a person without a pet, which surprised
readers because `in` sounds like membership. It also means membership in
facts such as `bike17 in Ana.bikes`.

The difference matters most for types. `Corolla in CarModel.instances` concerns
instantiation. `Corolla.instances subsets Car.instances` concerns what
specialization implies. Tonto keeps these two relations apart everywhere else.

We had taken the single operator from
[Alloy](https://alloytools.org/tutorials/online/sidenote-set-ops.html),
which does not distinguish an atom from a singleton set. Dafny, OCL and set theory
use two operators. We reused `subsets` because the declaration of an end already
gives it this meaning. `<=` would suggest an order on values.

**Consequence.** `x in C.instances` now agrees with `C(x)` even when `x` is
absent. In an axiom the checker asks for a value in both. We first let `C(x)`
stand for "x exists and is a C". `not C(x)` would then hold for an absent `x`, the
same surprise that led to [REL-29](#rel-29-an-operand-must-be-present) for comparisons.
An author with several values must choose between
`subsets` and `some (E & F)`. An empty set is still included in every
set, as the word leads one to expect. The evaluator preview implements
both operators. It rejects several values on the left of `in` and
requires a value there and in the arguments of `C(x)` and `R(x, y)`.

[Values and sets](../relational-extension.md#51-values-and-sets) · [Operands that may be absent](../relational-extension.md#843-operands-that-may-be-absent) · [REL-29](#rel-29-an-operand-must-be-present)

## REL-32 Standalone relation predicates go at the top level

**Accepted**

**Question.** Should `context EconomicAgreement` also admit
`definition: mediatesInAgreement(agreement, partner) iff …`?

**Decision.** Write the predicate at the top level. To define the
association inside a context, use an equation for a named end.

```tonto
context EconomicAgreement {
    definition: agreementPartners = pairs.pairPartners
}
```

**Reason.** The equation reads from `self`, the current agreement.
The predicate names both participants and has no implicit receiver.
Source qualification already resolves a shared relation name.

**Consequence.** Each form determines the whole relation, including
its inverse navigation. Choose one explicit definition per association.
The placement rule concerns definitions. A formula inside a context
can still apply a relation predicate.

[REL-23](#rel-23-defining-a-relation-through-an-end) · [Documents of axioms](../relational-extension.md#252-documents-of-axioms) · [Contexts](../relational-extension.md#253-contexts)

## REL-33 Filters in brackets

**Accepted**

**Question.** To follow only registered ownerships and keep only cars,
an author wrote `(ownerships & RegisteredOwnership.instances).vehicle &
Car.instances`. Can the path say this in the order in which it is read?

**Decision.** `E[P]` selects the values of `E` that satisfy `P`, as in
`ownerships[RegisteredOwnership].vehicle[Car]`. `P` names a classifier, a
variable that denotes one, or an auxiliary with one parameter.

**Reason.** The intersection names a set of instances when the author is
thinking of a type, and needs parentheses in the middle of a path. OCL added
`selectByKind` for the same purpose, FHIRPath has `ofType`, CodeQL writes
`x.(Foo)` and Gel `Media[is Movie]`. All of them put the type after the
path. XPath writes conditions in brackets.

We considered these alternatives.

- `pets[is Dog]` needs an operator that Tonto does not have, and
  `instanceOf` would only repeat what the name already says.
- `pets & Dog` is ambiguous, because a type is also an individual that can
  belong to a set.
- `pets{Dog}` puts the braces of sets and comprehensions to a second use.
- `loans[no dueOn]` would make a bare name belong to the loan. Everywhere
  else it belongs to `self`
  ([REL-28](#rel-28-a-bare-name-in-a-context-is-a-member-first)).

`P` is anything that can be applied to one argument, so a single rule
covers all three kinds of name.

**Consequence.** A multiplicity begins with a number or `*`, so brackets
after a complete formula remain unambiguous. A filter guarantees
what the comprehension does. `some pet[Dog]` also shows that `pet`
is present. A condition used only once is still written as a
comprehension. Computing a new value for each element, as OCL's `collect`
does, takes a variable and `sum`, `min` or `max`
([REL-63](#rel-63-a-sum-takes-one-number-for-each-thing)). The
evaluator preview supports filters.

[Filters](../relational-extension.md#57-filters) · [REL-05](#rel-05-helpers-have-lexical-scope) · [REL-10](#rel-10-typing-set-expressions)

## REL-34 Not in

**Accepted** · Extends [REL-31](#rel-31-membership-and-inclusion).

**Question.** Must an author write `not (self in supervisor+)`?

**Decision.** Add `x not in E` with the same meaning.

**Reason.** The word order follows English, as in Python and SQL. In
`not self in supervisor+` a reader has to recall which operator
binds first. We did not add `not subsets`. For two sets it could mean that
one is not included in the other or that they have nothing in common.

**Consequence.** It needs a value on the left, like `in`. Whatever `x in E`
guarantees when true, `x not in E` guarantees when false.

[Values and sets](../relational-extension.md#51-values-and-sets)

## REL-35 An invariant needs no name

**Accepted**

**Question.** In `invariant threeWheels: #wheels = 3` the name repeats the
formula. Is it needed?

**Decision.** Make the name optional, as in `invariant: #wheels = 3`.
Keep the colon.

**Reason.** A name helps when it says something that the formula does
not, such as the reason for a rule. Authors who must always supply one
write names that only paraphrase. Without the colon, `invariant closed`
could be a formula or an unfinished declaration.

**Consequence.** Messages quote the formula of an unnamed invariant.
Names must still be distinct where they are given.

[Invariants](../relational-extension.md#210-invariants)

## REL-36 A variable cannot take the name of a type

**Accepted** · Extends [REL-25](#rel-25-a-type-definition-has-no-parameter).

**Question.** A variable that denotes a type can be applied like one, as in
`some s: BikeStyle | s(b)`. What does `Truck(t)` mean in
`some Truck: Vehicle | Truck(t)`?

**Decision.** Reject the variable. No participant, quantified variable or
auxiliary parameter can have the name of a visible classifier.

**Reason.** Both readings are legal somewhere. If the variable won, a type
test copied into the formula would change its meaning. If the type won, a
name in scope would be ignored. Neither author nor reader gains anything
from the shared name.

**Consequence.** `parameter-names-declaration` covers every binding. Only a
participant in a relation head is also kept apart from named individuals,
because `definition: worksFor(Ana, Acme) iff …` looks like a fact. Elsewhere a variable
simply hides an individual. The evaluator preview applies this rule.

[Typing of bindings](../relational-extension.md#62-typing) · [Predicates](../relational-extension.md#35-resolving-a-predicate) · [REL-28](#rel-28-a-bare-name-in-a-context-is-a-member-first)

## REL-37 A multiplicity on the next line

**Accepted**

**Question.** An attribute `age: number` is followed on the next line by
`[*] -- knows -- [*] Person`. Whose multiplicity is `[*]`?

**Decision.** The attribute's, as in Tonto today. Warn when the bracket
begins a line and relation notation follows it.

**Reason.** The layout says that the bracket belongs to `knows`, and the
parser gives it to `age`. The model then allows several ages and exactly
one person at the source of `knows`. Nothing reported this. Letting the
line break decide would change what existing models mean.

**Consequence.** `age: number [1]` gives the bracket to the association.
Moving the bracket up confirms the other reading. The author chooses,
since either may be meant. `tonto check` gives the warning
`multiplicity-on-next-line` with both repairs, and so does the editor.

[Filters](#rel-33-filters-in-brackets)

## REL-38 Absence satisfies an inequality

**Superseded** by [REL-40](#rel-40-symmetric-presence-for-equality-strict-else-and-empty-inclusion) · Extends [REL-29](#rel-29-an-operand-must-be-present).

**Question.** `currency != "EUR"` is allowed when the currency may be
absent, because the literal is present. It is true when the currency is
missing. Is that the constraint the author wrote?

**Decision.** Keep set equality. Warn with `inequality-holds-when-absent`
on `!=` and on `not` applied to `=`, when both sides have a maximum of
one, exactly one may be absent, and no guard establishes it. Offer
`some currency and currency != "EUR"` and `no currency or currency != "EUR"`.
Apply neither. In a query, warn and still evaluate.

**Reason.** The two repairs disagree on the empty case. The bare
inequality is already the second: `{}` differs from `{"EUR"}`. The words
"is not EUR" are also read as the first, which requires a value. Rejecting
the formula would reopen REL-29, and would make `currency = "EUR"` and
its negation asymmetric. `currency not in {"EUR"}` is already rejected,
because `not in` requires a value. The warning exists because set
inequality was left open and then reads as that rejected test.

A multi-valued `emails != {"a@b.com"}` is true when empty too, but there
the author is comparing sets. Warning on every such inequality would fire
on ordinary set algebra.

**Consequence.** An invariant written with the bare inequality holds for
every loan that states no currency. A definition classifies those loans,
and the message says so. A guard such as `some currency and`, or the weak
reading written out, suppresses the warning. Both sides absent remains
`operand-may-be-absent`. The evaluator preview gives this warning. For an
auxiliary it depends on the arguments, so an auxiliary that nothing uses
gets none.

[Operands that may be absent](../relational-extension.md#843-operands-that-may-be-absent) · [REL-29](#rel-29-an-operand-must-be-present) · [REL-34](#rel-34-not-in)

## REL-39 The diagonal of a comma form

**Accepted** · Extends [REL-27](#rel-27-several-variables-and-fewer-parentheses).

**Question.** `all a, b: staff | knows(a, b)` requires every member to
know themselves. `one a, b: staff | worksWith(a, b)` counts `(x, x)`.
Should the comma form exclude that pair?

**Decision.** No. Variables may still denote the same entity. Hint with
`quantifier-includes-diagonal` when `all`, `no` or `one` binds two or
more variables from one domain and still tests a self-pair. Do not hint
for `some`. Offer `a != b implies (F)` under `all` and `a != b and (F)`
under `no`, and the reading that keeps the self-pairs. Apply neither.
Under `one`, offer no edit. Do not hint when equal values decide the
formula by themselves, as in `a.badge = b.badge implies a = b`.

When `one` already excludes the self-pair and exchanging the names leaves
the remainder unchanged, hint with `one-counts-ordered-pairs` and offer
no edit.

**Reason.** The comma form reads as two members. Nested `some` has the
same diagonal, and a hint there would lint ordinary quantification.
A bare `a != b` under `all` does not repair the formula: `(x, x)` fails
it, so the quantifier is false whenever the domain is nonempty. The
license example already puts the inequality in an antecedent. Under
`one`, `a != b` drops `(x, x)` and still leaves `(x, y)` and `(y, x)`.
`one a, b: staff | a != b` is never true. A `disj` keyword would hide
that, and would hide the choice between `a != b` and `a != b implies`
under `all`.

**Consequence.** `all a, b: staff | a != b implies F` and
`no a, b: staff | a != b and F` need no hint, whatever else the
antecedent requires. A top-level `a != b` under `all` still does. `s: Surgeon, c: SurgicalCase` is a different
pair of domains. The checker does not prove that two different
expressions denote the same set, and it does not search for a formula
equivalent to the exclusion. The evaluator preview gives these hints, also
for a query.

[Quantification](../relational-extension.md#6-typed-comprehension-and-quantification) · [REL-27](#rel-27-several-variables-and-fewer-parentheses)

## REL-40 Symmetric presence for equality, strict `else`, and empty inclusion

**Accepted** · Amends [REL-29](#rel-29-an-operand-must-be-present) and [REL-30](#rel-30-a-default-for-an-absent-value); supersedes [REL-38](#rel-38-absence-satisfies-an-inequality).

**Question.** Even after REL-29 and REL-38, optional `[0..1]` values
behaved asymmetrically across closely related formulas: `currency = "EUR"`
and `closed = false` silently evaluated to false when absent,
`currency != "EUR"` evaluated to true with only a warning,
`age = shoeSize` was an error, and `pets subsets Dog.instances` inside a
classifier definition silently admitted everyone with no pets. In
addition, `defaulted ::= prefix ("else" prefix)+` allowed `-a else 0`
and `#a else 0` without parentheses even though §5.1 stated that `else`
has no precedence relative to other operators.

**Decision.**

1. **Single-valued `=` and `!=` require both sides to be present** in
   axioms (`operand-may-be-absent`) whenever both operands have static
   upper bound at most one and neither is `{}`. Comparisons with `{}`
   (explicit set tests) and multi-valued set comparisons remain allowed.
   Queries still warn and evaluate with set semantics.
2. **`defaulted ::= path ("else" path)+`.** Unary `#` and `-` no longer
   bind tighter than `else`; write `-(a else 0)` or `a else (-1)` to
   make grouping explicit.
3. **Warn with `inclusion-holds-when-empty`** when `E subsets F` inside
   a type or relation `iff` definition has an unguarded left side that
   may be empty (`min = 0`), offering `some E and …` and `no E or …`.
   Invariants remain silent, since vacuous universal inclusion is
   standard there. So does a definition that needs the inclusion to be
   false, as in `iff not (E subsets F)`: an empty `E` then admits nothing.

**Reason.** One rule covers `a = "EUR"`, `a != "EUR"`, `not (a = "EUR")`,
`closed = false`, `closed = true`, and `a = b` instead of leaving silent
holes or special-case warnings. The warning on `subsets` in definitions
closes the remaining vacuous-inclusion trap without breaking ordinary
invariants such as `staff subsets hospital.employees`. Tightening
`defaulted` matches the stated no-precedence rule.

**Consequence.** Formulas such as `currency = "EUR"`, `currency != "EUR"`,
`active = true`, and `p.licenseNumber = licenseNumber` require a guard
(`some currency and …`, `no currency or …`, `all c: currency | …`), a
default (`currency else …`), or a membership test (`"EUR" in currency`).
The evaluator preview implements all three parts and removes
`inequality-holds-when-absent` and the `not (a = b)` rewrite.

[Values and sets](../relational-extension.md#51-values-and-sets) · [Core grammar](../relational-extension.md#55-core-grammar) · [Operands that may be absent](../relational-extension.md#843-operands-that-may-be-absent)

## REL-41 Operands with nothing in common

**Accepted**

**Question.** In an employment, `employee = employer` compares a person
with an organization. Nothing can be both, so it is false in every state.
Should it be evaluated, warned about or rejected?

**Decision.** Reject it with `expression-type-mismatch`. Two sets of
entities are incompatible when their types have different ultimate sortals
or no ontological nature in common, or when one holds classifiers and the
other individuals. Apply this to `=`, `!=`, `in`, `subsets`, `&` and
difference, and to the membership tests that ask the same: `C(x)`,
`R(x, y)`, `C in x.types` and `E[C]`.

**Reason.** The declarations settle the answer, so the formula says nothing
about the domain. It is a slip, usually a wrong path. Comparing a person
with a number is already an error for this reason. A warning would leave
`employee != employer` in force as an invariant that nothing can violate.
A declared `disjoint` set differs. The checker cannot rely on a claim that
an axiom may be written to test, as in
`no (Adult.instances & Minor.instances)`.

**Consequence.** A category can still be compared with each kind that
specializes it. Set literals, unions and defaults accept entities of
several kinds, and a comparison is rejected only if every
pair of alternatives is incompatible. A query may ask `Person(Acme)`
about an entity given by name, since its classification is a fact of the
state. The evaluator preview applies the rule.

[Values and sets](../relational-extension.md#51-values-and-sets) · [REL-10](#rel-10-typing-set-expressions) · [REL-31](#rel-31-membership-and-inclusion)

## REL-42 Which of two inverses reads backwards

**Accepted**

**Question.** `supervises` and `supervisedBy` are inverse, and both are derived
from a relator with two mediations of the same type. The order of the
mediations gives the supervisor and the supervisee. Which of the two
relations takes them in that order?

**Decision.** The one without `inverseOf`. The declaration that says
`inverseOf` reads the mediations in reverse, wherever it is written. If
each says it of the other, the later one in their common file does. In
different files that is ambiguous.

**Reason.** Under the earlier rule the later of the two declarations
was read in reverse. Swapping two declarations then exchanged supervisors
and supervisees, and across files the order of the file names decided.
`inverseOf` already says which declaration is read backwards.

**Consequence.** Declarations can move between files and change places
without a change of meaning. A model that writes the declaration with
`inverseOf` first is now read the other way round. The order of the two
mediations still matters, and still needs one file.

[Material relation from a relator](../relational-extension.md#271-material-relation-from-a-relator)

## REL-43 Axioms and states have formats of their own

**Accepted** · Amends [REL-03](#rel-03-full-tonto-semantics-in-every-host).

**Question.** An earlier draft let a role carry its condition, and a
class its equations and invariants. The same file could also name
individuals and state facts about them. Should a `.tonto` file admit all
of this?

**Decision.** No. Keep three formats.

- A `.tonto` file declares the types, relations and attributes, and how
  they are structured.
- An `.axioms` document holds definitions, invariants, constraints and
  auxiliaries, together with the individuals and facts supplied to
  every standalone state. [TIME-02](temporal-semantics.md#time-02-a-declaration-does-not-prescribe-a-lifetime)
  gives their scope in histories.
- A `.state` document holds a population. [Related states](../related-states.md)
  proposes several populations in the same format.

**Reason.** Tonto keeps the grammar and the keywords it has. A tool that
draws or exports an ontology can read every `.tonto` file without knowing
about axioms, and one ontology can serve several sets of axioms. The
embedded form also gave each definition two spellings, one beside the
declaration and one apart from it. It needed rules to tell where an axiom
stops and the next declaration begins.

The condition of a role is no longer next to its declaration. The header of
[REL-26](#rel-26-a-header-names-the-ontology) says which ontology a
document is about, so an editor can connect the two.

**Consequence.** An axiom in a `.tonto` file is an error that says where
it belongs. So is a declaration in a document of axioms.
`subkind MountainBike (instanceOf BikeStyle)` stays in the ontology,
since the declaration itself says what the type instantiates.
`MountainBike.terrain = "trails"` goes in a document of axioms. Naming
individuals in a `.tonto` file is
[left for later](../relational-extension.md#13-open-questions). The
evaluator preview reads the three formats.

[Three formats](../relational-extension.md#251-three-formats) · [Documents of axioms](../relational-extension.md#252-documents-of-axioms) · [The fleet](../instances-extension.md#1-a-fleet-and-one-of-its-states)

## REL-44 The ontology lists the axioms checked together

**Accepted** · Extends [REL-26](#rel-26-a-header-names-the-ontology).

**Question.** An ontology can have several documents of axioms, and a
folder can also hold drafts and alternatives. Which of them apply to its
states?

**Decision (amended 2026-12-25).** Those named in the ontology header,
as in `ontology fleet axioms inventory` for the sibling `inventory.axioms`. The
editor, the command line and the tools for agents read the same list. A
document that is not listed is checked on its own.

**Reason.** The header says which ontology a document is about. It does not
say whether the document is in force. If every document in the folder
applied, one unfinished draft would add errors to every state, and two
alternative definitions of a role would be duplicates. Listing the files in the
ontology header keeps the choice with the published theory.

**Consequence.** A state that uses an individual of a document that is not
listed reports an unknown name. A listed file that is missing is an error,
since the state might break an axiom in it. An ontology that imports this one
uses the same list ([REL-49](#rel-49-an-import-brings-the-axioms-along)).

[Documents of axioms](../relational-extension.md#252-documents-of-axioms) · [Open questions](../relational-extension.md#13-open-questions) · [Axioms and states in the editor](../editor-and-tooling.md#standalone-axioms-and-states-preview)

## REL-45 Parts never form a cycle

**Accepted** · Complements [REL-22](#rel-22-unique-and-acyclic).

**Question.** A state says that A is a part of B and B a part of A. The
multiplicities can admit that. Does the author have to write `acyclic` to
exclude it? And does a part of a part count as a part?

**Decision.** The diamond alone excludes the cycle. Report `parthood-cycle`,
reading together the links of every parthood. Derive no part from other
parts.

**Reason.** Proper parthood is irreflexive and transitive on individuals.
The ontology's own checks rely on this when they report a required
parthood that never ends. Componenthood is not transitive, since a part of
an engine need not have a function for the car, and neither is
membership. Both are still parthoods in the general sense, which gUFO
declares transitive as `gufo:isProperPartOf`. A cycle is therefore
impossible even where it alternates between a membership and a
componenthood. If the preview added the parts of parts to a
componenthood, it would state functions that nobody has asserted.

**Consequence.** `acyclic` on an end with a diamond says nothing new. A
relation without a diamond, such as supervision, still needs it. For all
the parts at any depth, write a closure such as `unit.children+`. Two states of a history are
checked separately, so a part can become the whole of its former whole.
Constitution is asymmetric and transitive as well. Report `constitution-cycle` for the
individuals of a state without any axiom, as for the types of an ontology.

[Constraints on ends](../relational-extension.md#2101-constraints-on-ends-and-attributes) · [Ancestors](../relational-extension.md#72-ancestors) · [Evaluation order](../relational-extension.md#95-evaluation-order)

## REL-46 The values of a datatype carry its name

**Accepted**

**Question.** `datatype Address` declares a street and a city, and
`datatype CPF` declares nothing. How does an axiom or a state write one of
their values? If two people give the same street and city, do they have
one address or two?

**Decision.** Write `Address { street = "Rua Sete", city = "Vitória" }` and
`CPF "529.982.247-25"`. Values of one datatype with the same attributes
are the same value. A datatype that specializes a built-in one has the
literals of that one.

**Reason.** The braces and equations are those of an individual's body,
but no name is introduced. A value has no identity beyond its attributes, so two
people with equal addresses have one address. The name of the datatype
says which attributes are possible, and which specialization is meant
where an `Address` is expected. It also separates a CPF from any other
string, as `date "2026-02-28"` already does for a date. The alternative
`Address("Rua Sete", "Vitória")` would depend on the order of the
declarations and look like a test of membership.

**Consequence.** Within a value, braces after an `ordered` attribute give
its sequence, although a set literal elsewhere has no order. Otherwise a
state could not say which value it means. An
equation can compute a value, and a path can read its attributes. The values of a
datatype still cannot be listed, so a quantifier needs an expression to
range over. A datatype with attributes that also specializes `string` has
no notation, because neither form gives both parts.

[Values of a datatype](../relational-extension.md#542-values-of-a-datatype) · [Facts](../instances-extension.md#4-facts) · [Open questions](../relational-extension.md#13-open-questions)

## REL-47 Which values count at the opposite end

**Accepted**

**Question.** In `relation Person (fans) [1..*] -- likes -- [*] Color`,
every color needs a fan. In `relation Person (residents) [2..*] -- livesAt
-- [*] Address`, every address needs two residents. A state has no
declaration of a color or an address. Which of them does it have to check?

**Decision.** Check every literal of an enumeration. Of a datatype, check
the values that occur at that end in the state.

**Reason.** The ontology lists the literals, and they exist in every state.
A color that nobody likes therefore breaks the bound. There are infinitely many
addresses, so no state could give each of them two residents. An author
who writes that bound means the addresses where somebody lives.

**Consequence.** A lower bound of one at the end opposite a datatype is
always met. The preview reports either violation at the relation, since a
state has no line that declares the value.

[Evaluation order](../relational-extension.md#95-evaluation-order) · [Defining when a relation holds](../relational-extension.md#23-defining-when-a-relation-holds)

## REL-48 A state can say what it expects

**Accepted** · Extends [VER-08](verification.md#ver-08-commitments-expectations-and-exploration).

**Question.** `definition: Customer iff some purchases` has a state in which Ana buys
bread. Somebody evaluated it once and saw that Ana is a customer. After the
definition changes, how does anybody notice that she no longer is one? And how
does a state that should be impossible say so, without an error in every check?

**Decision.** Let a state say `expect: Customer.instances = {Ana}`, and
`expect violation of soldSomething` where it is meant to break that invariant.
A rule of the language goes by its code, as in
`expect violation of "disjointness-violated"`. An axiom without a name is
[quoted](#rel-52-a-state-quotes-an-axiom-that-has-no-name), and a multiplicity goes
[with its end](#rel-53-a-state-writes-a-multiplicity-with-the-end-that-has-it). A check evaluates such a state,
and [every other one](#rel-56-a-check-evaluates-every-state).

**Reason.** The expected result belongs beside the facts that produce it, where
an author changes both together. A separate file of tests would need names for
states and could go out of date unnoticed. The colon separates the formula from
a fact, and it is the one that an invariant has. Without it, `expect(Ana)`
could be a claim or a formula in parentheses. The codes are quoted because they
name a rule of the tool and nothing in the domain.

**Consequence.** A state that expects a violation passes only if it occurs and
no other does. An expectation is no axiom: it is about one state, supplies no
fact, and constrains no other state. It is read after the definitions are
computed, so it can use the members that Ana has as a customer, which an
invariant about Ana could not.

[What a state expects](../instances-extension.md#51-what-a-state-expects) · [Evaluating a state](../instances-extension.md#5-evaluating-a-state)

## REL-49 An import brings the axioms along

**Accepted** · Extends [REL-44](#rel-44-the-ontology-lists-the-axioms-checked-together).

**Question.** `people` defines `definition: Adult iff age >= 18` and `shop` imports
`people`. A state of `shop` says that Bo is 30. Is Bo a `people.Adult`? Or
does the importer have to list the axioms of `people` again?

**Decision.** Bo is one. An import brings along the axioms that the
imported ontology declares, through any number of
imports. They keep the meaning that they have in `people`. An importer writes
the individuals and invariants of `people` with its qualifier, as in
`people.Ana`.

**Reason.** The definition of `Adult` belongs to `people`, and `shop` cannot
give another. Without it, `shop` had to classify Bo by hand and could
contradict `people` unnoticed. A list in `shop` would repeat what `people`
already decides, and would go out of date with it. The words of the two
ontologies can differ in meaning, so the axioms of `people` are checked by
themselves and then read under qualified names. A document of `people` that
says `order` for a person means no order of `shop`.

**Consequence.** An error in the axioms of `people` keeps the states of `shop`
from being evaluated, since a conclusion could depend on it. It is reported
there once, and in detail where the axioms are. `--axioms` replaces the listed
axioms of the evaluated ontology and leaves those of its imports. For a web import, `tonto fetch` caches the companion documents as well.

[Documents of axioms](../relational-extension.md#252-documents-of-axioms) · [Ownership](../relational-extension.md#254-ownership-and-uniqueness) · [Open questions](../relational-extension.md#13-open-questions)

## REL-50 A relation of any stereotype can be defined

**Accepted** · Extends [REL-02](#rel-02-a-relation-definition-binds-both-participants)
and [REL-23](#rel-23-defining-a-relation-through-an-end).

**Question.** A galaxy has stars and planetary systems as components, and each
system has stars. The author wants the stars of a galaxy to be those of its
systems. May `context Galaxy { definition: stars = systems.stars }` define a
`@componenthood`? We first allowed a definition only without a stereotype and
for `@material`, `@comparative`, `@mediation` and `@participation`. The pairs
of every other relation counted as facts of their own.

**Decision.** It may, and so may a relation of any other stereotype. The one
exception is `@instantiation`, whose pairs follow from what is an instance
of what.

**Reason.** A stereotype says what kind of relation holds and what its pairs
have to satisfy. A definition says which pairs there are. The two answer
different questions, so neither stands in the way of the other. Without the
definition an author had to write
`invariant: stars = systems.stars`, which rules out the same situations and
makes every state repeat each star. The same definition was already accepted
for a diamond without a stereotype, which is a parthood too.

**Consequence.** Everything that a stereotype requires is checked on the
computed pairs: natures, multiplicities at both ends, flags, and that nothing
is a part of itself. The equation is a claim about these galaxies. It does not
make componenthood transitive. In a history, a part of an event can finish
before its whole, and a definition gives the whole only when that has finished,
so the check of the part waits for it.

[Defining when a relation holds](../relational-extension.md#23-defining-when-a-relation-holds) · [Well-formed definitions](../relational-extension.md#87-ontological-well-formedness-of-definitions) · [A part awaiting its whole](../temporal-integration.md#4-temporal-interpretation)

## REL-51 Parts and constituents are intrinsic to the whole

**Accepted** · Qualifies the reads of
[well-formed definitions](../relational-extension.md#87-ontological-well-formedness-of-definitions).

**Question.** `definition: SingleStarSystem iff one stars` defines a type of planetary
system by its stars, which are its components. Is this a `phase`? We first
counted every association with another entity as relational and proposed a
`role`.

**Decision.** It is a phase. What a definition reads of the parts of
an entity, or of what constitutes it, is intrinsic to that entity. This holds
through any number of steps, and for the attributes, aspects and phases of the
parts. A step from a part to its whole, or from a constituent to what
it constitutes, remains relational.

**Reason.** Parts and constituents contribute to the character of the whole. A system
that loses its second star has itself changed. A star that joins a system need
not have changed intrinsically.

**Consequence.** `phase-definition-not-intrinsic` is no longer reported for
such a definition. A `role` whose definition reads nothing else gets
`role-definition-intrinsic`, which offers `phase`.

[Well-formed definitions](../relational-extension.md#87-ontological-well-formedness-of-definitions)

## REL-52 A state quotes an axiom that has no name

**Accepted** · Extends [REL-48](#rel-48-a-state-can-say-what-it-expects).

**Question.** `invariant: age < 130` has no name, and neither has `invariant: unique email`. How does a state say that it is an example of breaking one of them? We
first let it expect `"invariant-violated"`, the code that all of them share.

**Decision.** Quote the axiom as it is written: `expect violation of "age < 130"`,
`expect violation of "unique email"`. The class goes before it where two classes have the
same text, as in `Room."beds > 0"`. This also serves for a conjecture without
a name. The shared code is no longer accepted.

**Reason.** A state that expected the shared code passed whatever axiom it
broke. A guest of 12 years was accepted as an example of breaking
`age < 130`, because the state broke another invariant, `age >= 18`. The messages already quote
a formula without a name, so an author can copy it from there. Requiring a
name instead would not help with the axioms of others. Nobody could write an
example for an unnamed axiom of an ontology that others maintain.

**Consequence.** After a change of the formula, the state has an error until
its quotation is corrected. That is a good moment to look at the example again, and
the quick fix offers the axioms that the state now violates. An author who does not want
this gives the axiom a name. Renaming a class or a member changes the
quotations too.

[What a state expects](../instances-extension.md#51-what-a-state-expects) · [Invariants](../relational-extension.md#210-invariants)

## REL-53 A state writes a multiplicity with the end that has it

**Accepted** · Extends [REL-52](#rel-52-a-state-quotes-an-axiom-that-has-no-name).

**Question.** How does a state say which multiplicity it is an example of
violating? The code `"multiplicity-violated"` is that of all of them.

**Decision.** Write it after the name of its end, its attribute or its relation, as in
`expect violation of Purchase.items [1..*]`. If the end has no name, write it before
that of the opposite end or of the relation, as in `[1..*] Loan.borrower`. It has to be
the multiplicity that the ontology declares. The shared code is no longer accepted.

**Reason.** With the code, a purchase without a buyer passed as an example of
a purchase without items. The form is that of the messages, which say
`monday.items requires [1..*]`. The brackets tell the multiplicity from an
invariant that has the name of the end, and show a reader what is violated without a look at the
ontology. `Purchase.items."multiplicity-violated"` would need no new syntax, but it
says less and could not refer to an end without a name.

**Consequence.** After a change of the multiplicity, the state has an error until it is
corrected, as after a change of a quoted axiom. The quick fix writes the new one.
The other rules of the language still go by their code, so a state that expects
`"disjointness-violated"` does not say of which generalization set.

[What a state expects](../instances-extension.md#51-what-a-state-expects)

## REL-54 A definition begins with `definition:`

**Accepted** · Extends [REL-25](#rel-25-a-type-definition-has-no-parameter).

**Question.** How does a reader tell a definition from a formula and from a fact?
`Worker iff some jobs` looks like the formula that two conditions are equivalent, and
`total = 11` in a context like a fact in a state. Every other statement about all states begins
with a word that says what it is.

**Decision.** Begin every definition with `definition:`, whether of a type, a relation, an
attribute or an end: `definition: Worker iff some jobs` and, in the context of `Order`,
`definition: total = subtotal + shippingCost`. The word is required.

**Reason.** The word is the same as that of the messages and of the proofs, which cite "the definition
of Worker". With `definition:` optional, there would be two ways of writing one thing, and a reader
of the short one would still have to know the difference. The colon is that of `invariant:`. A
definition has no name between the two, since what it defines already identifies it.

**Consequence.** A definition without the word is still read, so that everything else in the document
can be checked, but it is the error `bare-definition`. `tonto check --fix=bare-definition` inserts the word
throughout a workspace. After `definition:` nothing but a name can follow, so a relation or an
attribute named `invariant` can now be defined like any other.

[Documents of axioms](../relational-extension.md#252-documents-of-axioms)

## REL-55 A colon binds and `in` tests

**Accepted** · Extends [REL-09](#rel-09-compact-bindings-and-repeated-navigation) and [REL-20](#rel-20-binding-over-a-path).

**Question.** A variable for the instances of a type is written `p: Person`, and one for the values
of a path `b in order.items`. Must an author know which of the two a name is before writing the sign after
the variable? And can `individual Ana: Person` say what `individual Ana instanceOf Person` says?

**Decision.** A colon follows the variable in every binding: `all p: Person | …` and
`all b: order.items | …`. A type goes through its instances, and any other expression through its values.
`in` tests whether something is a member. A colon can also stand for `instanceOf`, as in
`individual Ana: Person` and `subkind RoadBike (: BikeStyle) specializes Bicycle`. The older
spellings are still accepted: `all b in order.items | …` and `instanceOf`.

**Reason.** `in` had two uses. In `all p in staff | p in invited` the first introduces a name and the second
asks a question about it. With the colon, each sign has one use, and what stands after it can change
from a type to a path without changing the sign. Someone who wrote a path after a colon got an
error whose repair was to write `in`. The parentheses of `(: BikeStyle)` stay, since
`subkind RoadBike : BikeStyle` would look as if a road bike were a kind of style.

**Consequence.** A name after the colon can be that of a type and also of an end or an auxiliary. The type is
meant, whatever the ontology adds to a class later, and `self.Color` reads the end. A variable that stands for a type is one
entity and not its instances, so `v: k` is an error for `k: CarModel`, and the repair writes `v: k.instances`.
The parameter of an auxiliary still needs a type, since it goes through nothing. Repairs, messages and
generated states write the colon, for a variable and for an individual. The formatter leaves the spelling of the author.

[Bindings](../relational-extension.md#6-typed-comprehension-and-quantification) · [Instantiation](../relational-extension.md#311-several-instanceof-entries)

## REL-56 A check evaluates every state

**Accepted** · Extends [REL-48](#rel-48-a-state-can-say-what-it-expects).

**Question.** Two states leave out the same link, so in both a planetary system belongs to no galaxy. One
has an `expect:` and the check reports the missing galaxy. The other has none and the check is
silent. How does its author find out?

**Decision.** Evaluate every state in a check. What a state violates is an error, unless the state
says `expect violation of` it. The repair writes this with everything that the state violates.

**Reason.** REL-48 first left out every state that expects nothing, so that a counterexample would not
bring an error into each check. The silence looked like approval. A counterexample can say which
axiom or multiplicity it breaks, so one that does not say so has a mistake as far as anyone can tell.

For a short time such a state had warnings, and errors only if it expected something. Two states with the same
mistake then had different results, and nothing in either message said why. An author who met this
took it for a bug, twice.

Listing only some of what the state violates would leave the rest as errors, and so the repair lists all of it.
It is not offered where something else that the state expects would then fail.

**Consequence.** `tonto check` fails for a draft that still leaves out what a multiplicity requires. A state is evaluated with the
axioms that its ontology lists. If a file of axioms is not listed yet, its definitions are missing, and what they would give
can be reported as absent.

[What a state expects](../instances-extension.md#51-what-a-state-expects) · [Evaluating a state](../instances-extension.md#5-evaluating-a-state)

## REL-57 An attribute declared again is the inherited one

**Accepted**

**Question.** A celestial body may have an `id`, and an identified one must have it. The ontology
says `id: const string [0..1]` in `CelestialBody` and `id: const string` in `IdentifiedCelestialBody`,
which specializes it. Are these two attributes or one?

**Decision.** One. The second declaration narrows the first for the instances of the more specific type. Its type is
the same or a more specific one, and its multiplicity lies within the inherited one. Anything wider is an error.
No keyword is needed. For an association end, a warning asks whether it `subsets` or `redefines`
the inherited end of the same name.

**Reason.** Before, they were two attributes. With `unique id` for every `CelestialBody`, two identified bodies could
share an `id` without any violation, since they had their value under the second attribute. A state then said
nothing about the first. No author who writes this means two identifiers.

Such a declaration could have needed `redefines`, as an end does. An end belongs to an association, which has a name, links and
another end, so two associations are the ordinary case and whether their links coincide is a real question. An attribute is no more
than its name and its values, so there is only one answer.

**Consequence.** The gUFO and plain OWL exports write one property, with a restriction on the more specific class for what it adds. Renaming
one of the declarations renames all of them. An attribute that shares its name with an inherited one and means something
else needs another name. No enumeration narrows another ([REL-61](#rel-61-an-enumeration-has-exactly-its-own-literals)).

[Specialization, inheritance and redefinition](../relational-extension.md#212-specialization-inheritance-and-redefinition)

## REL-58 The ontology says which attribute is unique

**Accepted** · Amends [REL-22](#rel-22-unique-and-acyclic).

**Question.** No two people have the same license number. That an end has this property is part of the ontology,
since the multiplicity `[0..1]` at the other end says it. Why does an attribute need an axiom for the same thing?

**Decision.** Add the modifier `unique` to an attribute, as in `id: const unique string [0..1]`. No two instances of the class
have a value of it in common. A combination of several members, and what holds only in a more specific
class, stay in the axioms.

**Reason.** An attribute is written from one side, so there is no place for the opposite multiplicity. With an axiom, the reader of the
ontology does not learn that the number identifies the person. An identifier is one of the first
things that a structural model says, in UML as `{id}` and in database schemas as a key.

Neither word fits better. `key` and `{id}` say that the attribute is what identifies the instances, although they can have several such
attributes or a unique one that is absent. `[0..1]` in front of the name would repeat the notation of an end where
nothing is an end. UML uses `{unique}` for a collection without repetitions. Every
collection here is a set unless it is `ordered`, so that sense is not needed, and the guide says which one is meant.

A datatype has no use for it. Two addresses with the same zip code are two values, and nothing prevents both from being there.
What could be unique is the address of a person, and that is an attribute of the person.

**Consequence.** A declaration in a more specific type keeps the property ([REL-57](#rel-57-an-attribute-declared-again-is-the-inherited-one)),
and a warning asks to repeat the word. An invariant without a name that says this of one attribute gets a hint that offers to move it.
The states, the prover and each export read the declaration as they read an axiom. The gUFO and plain OWL exports state it only in the
shapes of the snapshot layer, because two people can have the same number at different times.
A state can expect the violation with `expect violation of "unique id"`.

[A unique attribute](../relational-extension.md#2101-constraints-on-ends-and-attributes) · [Unique attributes](../language-design.md#unique-attributes)

## REL-59 Disjoint compares two sets

**Accepted** · Amends [REL-22](#rel-22-unique-and-acyclic). Extends [REL-31](#rel-31-membership-and-inclusion).

**Question.** `disjoint staff, patient` was a statement about two ends of a context. How does an author say that the staff of a
case has nobody in common with the staff of another hospital, or that two people have no friend in common?

**Decision.** Make `disjoint` an operator between two sets, with the precedence of `subsets`. `a disjoint b` means `no (a & b)`. Remove
the statement. There is no `overlaps`, since `some (a & b)` says that.

**Reason.** `no (a & b)` was available, but it hides a common question in set algebra, and authors who knew the statement looked for the
word inside formulas. As an operator it takes any path, and can be combined with other conditions, denied, and used under a quantifier.
Inclusion already works this way. The declaration of an end says `subsets`, and so does a formula.

**Consequence.** For three sets the author writes three comparisons, which `disjoint a, b, c` abbreviated. The quick fix for the old
form writes them. As inclusion does, `disjoint` holds for an empty set, so a definition that depends on it gets the same warning.
Two sets that can never share a value, such as people and rooms, are an error, as in any comparison ([REL-41](#rel-41-operands-with-nothing-in-common)).
An end and one that subsets it are compared with a warning, because this leaves the narrower one empty. In an ontology, `disjoint` keeps its place in a `genset`.

[Membership, inclusion and disjointness](../relational-extension.md#51-values-and-sets)

## REL-60 A constraint is the formula of an invariant

**Accepted** · Amends [REL-22](#rel-22-unique-and-acyclic). Extends [REL-54](#rel-54-a-definition-begins-with-definition).

**Question.** Every other statement in a context begins with the word that says what it is. `unique email` did not. Is it an axiom, or something
that is only believed? And how is it given a name?

**Decision.** `unique a, b` and `acyclic e` stand where a formula can: after `invariant:`, `conjecture:` or `independence:`, with a name or
without one. They need a context and are the whole formula.

**Reason.** Without the word, the short forms could state an axiom and nothing else. An author who believed that an `id` identifies stars
had to write out the comparison of two stars in order to have a conjecture about it, and could not say that a combination is
left open on purpose. A state could not refer to the constraint by a name. A reader had to learn a second kind of statement with rules of its own.

They are not formulas like any other. A formula in a context is about one instance, `self`, and these are about all of them. Inside a larger
formula, `some staff implies unique patient` would seem to compare only the cases with staff. For such a condition the
equivalent formula with `one` or `no` shows what is compared.

**Consequence.** The form without `invariant:` is an error with a quick fix. Messages, quotations and proofs treat these as any other
invariant. A state quotes one without a name as `"unique patient, staff"`.

[Constraints on ends and attributes](../relational-extension.md#2101-constraints-on-ends-and-attributes) · [Documents of axioms](../relational-extension.md#252-documents-of-axioms)

## REL-61 An enumeration has exactly its own literals

**Accepted**

**Question.** A lamp has a `Color`, and a sodium lamp is only yellow or orange. May the author write
`enum SodiumColor specializes Color { yellow, orange }`?

**Decision.** No. An enumeration specializes neither a datatype nor another enumeration, and no datatype specializes an
enumeration. A class of abstract individuals can still group enumerations and datatypes, as in `abstractum Shade` and
`enum Color specializes Shade { red, green, blue }`.

**Reason.** Specialization says that each instance of the specific type is an instance of the general one. The literals of an enumeration
are all its values, and they are its own: `SodiumColor.orange` is not `Color.orange`, although the names are the same. So
no value of `SodiumColor` is a value of `Color`, and the declaration contradicts itself. Reading the two as the same value because their
names agree would make a name decide identity, and nothing would say what a literal without a counterpart means. The same holds
under a datatype, whose values are written in another way, and for a datatype under an enumeration, which has no further values
for it to have.

The type is not what differs here. A sodium lamp has a color like any other lamp, and fewer of them are possible. That is a constraint,
written in the context of `SodiumLamp` as `invariant: color in {yellow, orange}`.

A class of abstract individuals has no list of its instances, so nothing is contradicted when the literals of an enumeration are among them.

**Consequence.** `enumeration-specialization` reports the declaration, and its quick fix removes the supertype. What the instances of such a class are
is settled in [REL-62](#rel-62-literals-and-values-are-instances-of-the-class-above-them).

[Values of an enumeration](../language-design.md#values-of-an-enumeration) · [Specialization, inheritance and redefinition](../relational-extension.md#212-specialization-inheritance-and-redefinition)

## REL-62 Literals and values are instances of the class above them

**Accepted** · Extends [REL-46](#rel-46-the-values-of-a-datatype-carry-its-name) and [REL-61](#rel-61-an-enumeration-has-exactly-its-own-literals).

**Question.** An exam receives a grade, which is a letter in one school and a number of points in another:

```tonto
abstractum Grade
enum LetterGrade specializes Grade { A, B, C, F }
datatype PointGrade specializes Grade { points: const number }
kind Exam { [*] -- gradedWith -- [0..1] (grade) Grade }
```

What are the instances of `Grade` in a state, and how does a state say that an exam has an A?

**Decision.** A literal of an enumeration and a value of a datatype are instances of every class of abstract individuals that the
enumeration or the datatype specializes.

- The literals are there in every state, without a declaration. `Grade.instances` contains `LetterGrade.A`.
- A state writes `grade = LetterGrade.A` or `grade = PointGrade { points = 8 }`. `grade = A` is enough if only one enumeration below
  `Grade` has that literal and no individual has its name.
- Tests, selections and ends treat the enumeration and the datatype as subtypes. `LetterGrade(e.grade)` is a formula, and an end
  typed by `LetterGrade` can subset one typed by `Grade`.
- The class can have individuals of its own, as in `individual Incomplete: Grade`. The enumeration cannot.
- With a datatype below it, the class has more instances than can be listed. `all g: Grade | …` and `Grade.instances` give
  `binding-over-datatype`, as for the datatype itself. `Exam.instances.grade` still works.
- A datatype that also specializes a built-in one, as in `datatype Weight specializes Quantity, number`, has numbers as values. A number is
  written where a `Weight` is expected, and not where a `Quantity` is.

**Reason.** Specialization says that each instance of the specific type is an instance of the general one. Reading it as anything
less gave wrong answers: `Grade.instances` was empty although four grades were declared, and an invariant about all grades held without having looked at one.
The gUFO export already declares each literal an individual of the class.

An abstract individual does not begin or cease to exist, so a state has nothing to say about whether a literal exists. It is there as the
type `Person` is. The same is true of a value, but there is one for each number of points, so the evaluator only considers those that something has.

To treat the number 8 as an individual when a class is above `number` would make every number an instance of `Quantity`, also one that counts
exams. If a quantity and a number are to be told apart, `datatype Weight specializes Quantity { kilograms: const number }` says so.

**Consequence.** A literal and a value below a class can have attributes and take part in relations. Facts give those of a literal, as in
`LetterGrade.A.remark = "excellent"`, and since nothing about it changes, they can stand in the axioms. A value is what its attributes make it, so
those of the class are written with it, as in `PointGrade { points = 5, remark = "just" }`. The prover and each export state that the
enumeration has no further instances. Datalog withholds a definition that puts together a value that no fact gives.

[Values that are instances of a class](../relational-extension.md#543-values-that-are-instances-of-a-class) · [Values of an enumeration](../language-design.md#values-of-an-enumeration)

## REL-63 A sum takes one number for each thing

**Accepted** · Extends [REL-33](#rel-33-filters-in-brackets).

**Question.** How does an axiom say that the total of an order is what its items cost together?

```tonto
kind Order { total: number  <>-- [1..*] (items) Item }
kind Item { price: number }
```

`items.price` is a set. If two items cost 4, it has the 4 once, and a function of the set would give 4 for both.

**Decision.** `sum` binds variables as a quantifier does, and adds the number after the bar for each combination of their values.
`min` and `max` have the same form.

```tonto
context Order {
    definition: total = sum i: items | i.price
}
```

- Equal numbers of different items all count. The variable says what counts once.
- The sum of nothing is 0. The least and the greatest value of nothing are absent.
- The body is a single value that is present. It ends before a comparison or a connective, as an operand of `#` does.
- The words mean this only before a variable with its domain. Elsewhere they are names, since many ontologies have a `max`.

**Reason.** Alloy writes `sum i: o.items | i.price` with this meaning. OCL writes `items.price->sum()` and gets
it right because `items.price` is a bag there. A path here is a set wherever it appears
([REL-10](#rel-10-typing-set-expressions)), and a second kind of collection only for sums would make a reader ask in each place which
of the two it is. SQL has the same trap with `SUM(DISTINCT price)`.

We considered these alternatives.

- `sum(items.price)` as a function of a set drops equal prices without a word. Authors who know OCL or a spreadsheet expect the
  opposite.
- `sum(items, price)` with a member as an argument has no place for `units * price`.
- A body that goes on as far as possible, as that of a quantifier does, would make `sum i: items | i.price <= 100` an
  error, since nobody can add up truth values. The comparison of the sum is what its author means.
- A sum of nothing without a value would require a default in nearly every definition of a total.

**Consequence.** `sum p: items.price | p` still is a sum over a set. `sum-of-equal-values` warns about it and its quick fix writes the
form above. `items.price->sum()`, `sum(items.price)` and `max(a, b)` are recognized, and the message gives the same in this notation.
A mean is a sum divided by a number, and has no word of its own.

First-order logic cannot define a sum. A state is evaluated exactly, and so is every state that `tonto prove` looks for. For a proof, the
axioms given to the prover say only some of what is true of sums, and `tptp-sums-approximated`
says so. A conjecture that takes more stays undecided.

[Sums, least and greatest values](../relational-extension.md#58-sums-least-and-greatest-values) · [REL-19](#rel-19-exactly-one)

## REL-64 What UFO says of individuals holds in every state

**Accepted** · Extends [REL-45](#rel-45-parts-never-form-a-cycle).

**Question.** An employment has an employee `[1]` and an employer `[1]`, both persons. May a state name the same person twice?
The multiplicities admit it. UFO does not, since a relator binds distinct individuals. Does the author have to write
`employee != employer`?

**Decision.** No. Check seven conditions of UFO in every state, whatever the axioms say.

- A relator binds at least two individuals (`relator-binds-one`).
- An extrinsic mode depends on something other than its bearer (`depends-on-bearer`).
- Inherence has no cycles (`inherence-cycle`), and neither has historical dependence (`historical-dependence-cycle`).
- Nothing ends before it begins (`end-before-beginning`).
- The parts of an event lie within its time (`part-outside-event`).
- A participant exists at some time during the event (`participant-outside-event`).

**Reason.** The stereotypes commit the author to these already. The checks of the ontology read multiplicities, which count the
values of one end and say nothing of two ends that name the same individual.

The conditions belong to the evaluation of a state and not to an export alone. `tonto prove` shows a counterexample as a state, and
evaluates it. A prover that knew more than the evaluator would call a conjecture proved that a saved state refutes.

**Consequence.** An invariant that repeats one of these is redundant, as `startedOn <= endedOn` is with `@begin` and `@end`.
`tonto prove --invariants` reports it. A state that breaks one on purpose says so by its code, as in
`expect violation of "relator-binds-one"`. An ontology whose relator can bind one individual at most is reported once, by
`relator-mediates-one`, and not by every state.

We left these out.

- *Weak supplementation.* A whole has more than one part, but models name the parts that matter and leave out the rest. A person with one
  organ in a state would be an error. The hint `whole-with-one-part` stays.
- *Rigidity and existential dependence.* They compare several situations, and a state is one.
- *The parts of objects.* A wheel can be older than its car and outlast it, so only events confine their parts.
- *Times of day and numbers.* A concert from 22:00 to 01:00 ends after it begins, and a number can be of any unit.

[Evaluation order](../relational-extension.md#95-evaluation-order) · [What every export starts from](../logic-exports.md#1-what-every-export-starts-from)

## REL-65 An individual can do without a name

**Accepted**

**Question.** Three appointments and three supervisions make up a Monday at a hospital, and no fact refers to any of them.
Does each one still need a name, and a statement of its own?

**Decision.** No. Leave the name out, as in `individual: StaffAppointment { provider = Ana, hospital = Mercy }`. An individual can also be
declared where it is used, as in `bike = individual bike17: MountainBike`, and one declaration can introduce several, as in
`individual Ana, Bo: Person`. A comma between two facts is optional.

**Reason.** Names such as `anaAtMercy` and `anaAtMercyAgain` say in a word what the facts say already, and suggest that the
name matters. Reading the state, one looks for where they are used.

We considered these alternatives.

- *Braces without the word*, as in `bike = { … }` or `bike = MountainBike { … }`. The second is how a value of a datatype is written, and such
  a value is the same wherever it has the same attributes. Two loans with the same facts are two. The word `individual` keeps these apart.
- *One individual for two declarations that say the same.* A state that enters an appointment twice should be reported and not repaired.
- *A generated name*, such as `loan1`. An axiom or another fact could then use it, and would change its meaning
  when a declaration is added above.
- *Commas everywhere, or nowhere.* Facts on lines of their own read well without them, and facts that share a line do not. The formatter
  follows this.

**Consequence.** Messages say `the Loan on line 5`. The states that `tonto prove` writes cannot refer to an unnamed individual of the axioms, so
they leave out what depends on naming it. The gUFO export and the plain OWL export make it a blank node. A name that a declaration of several individuals would give to one thing for
each of them is an error, since only one individual can have it.

[Introducing an entity](../instances-extension.md#31-introducing-an-entity) · [Unique names within a state](../instances-extension.md#32-unique-names-within-a-state)
