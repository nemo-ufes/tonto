# Relational axioms and definitions in Tonto

**Working language proposal**

[Design rationale](design-decisions/relational-language.md) · [Verification decisions](design-decisions/verification.md)

Start with [Two bikes, one style](relational-tutorial.md) for a guided
example with an ontology, its axioms, a state and worked answers.

The companion [instances extension](instances-extension.md) proposes
how to name individuals, state facts about them and about classifiers,
and supply a complete interpretation with `state`.
The [classification rules](language-design.md#classification-and-generalization-sets)
specify structural and modal commitments. The
[temporal interpretation](temporal-integration.md#4-temporal-interpretation)
specifies what carries over to a history.

Tonto already lets an author say that every worker is a person, that an employment
binds a worker to an organization, and how many parties it binds. Some
commitments need more than one declaration. For example, a worker must
have an employment or a service contract, and either suffices.

This extension lets authors state such commitments in the
vocabulary of the ontology. Its relational expressions range over
individuals and types, follow associations and compare values. They
can express general constraints and define when a type is instantiated,
when a relation holds or which values an attribute has.

Axioms are written in documents of their own, with the extension
`.axioms`. The ontology in `.tonto` declares the types, relations and
attributes, and a document of axioms says what else holds of them. For
example, the ontology declares a role `Worker` specializing `Person`, and
an axiom defines it.

```tonto
definition: Worker iff some (employments + contracts)
```

The examples use proposed syntax and omit surrounding declarations
where possible. Each block belongs to one document. Where declarations
and axioms are shown together, the declarations come first, in a block of
their own. The [fleet](examples/fleet/README.md) and
[transport](examples/transport/README.md) examples evaluate
a subset of the expressions with `tonto evaluate`. The [VS Code preview](editor-and-tooling.md#standalone-axioms-and-states-preview)
checks `.axioms` and `.state` files as you type. For definitions of graphs, trees and
lattices, and for what cannot be said of them, see [abstract structures](examples/structures/README.md). Only the ontology header changes in
Tonto. It can list the companion documents. Tonto already has `derivedFrom` and the old
attribute flag.

| To find | Sections |
|---|---|
| How to supply an axiomatization | [Host model](#14-the-host-model) · [Documents and syntax](#25-documents-and-syntax) · [Contexts](#253-contexts) · [Auxiliary definitions](#64-auxiliary-definitions-with-let) |
| What a declaration means | [Principles](#1-axioms-and-definitions) · [Definitions and invariants](#2-definitions-and-invariants) · [Constraints on ends and attributes](#2101-constraints-on-ends-and-attributes) · [Relations through an end](#261-defining-an-association-through-an-end) · [Grounding](#27-grounding-and-elaboration-with-derivedfrom) |
| How types relate | [Candidate domains](#21-necessary-and-sufficient-conditions-for-instantiation) · [Inheritance](#212-specialization-inheritance-and-redefinition) · [Covering redefinitions](#213-definitions-from-covering-redefinitions) · [Instantiation associations](#312-instantiation-associations) · [Multi-level tests](#115-multi-level-modeling) |
| How to write a formula | [Navigation](#3-built-in-ontological-navigation) · [Closure](#4-relational-closure-operators) · [Expressions](#5-expression-language) · [Set literals](#541-set-literals) · [Absent values](#843-operands-that-may-be-absent) · [Predicate application](#56-predicate-application) · [Filters](#57-filters) · [Bindings](#6-typed-comprehension-and-quantification) · [Examples](#7-examples) |
| How to check a model | [Static analysis](#8-static-analysis) · [Endpoint dependencies](#831-resolving-an-endpoint-dependency) · [Diagnostics](#86-diagnostics) · [Evaluation](#9-evaluating-a-state) · [Reasoning](#10-satisfiability-and-entailment) |
| How to implement the proposal | [Conformance tests](#11-conformance-tests) · [Roadmap](#12-implementation-roadmap) · [Open questions](#13-open-questions) |

## 1. Axioms and definitions

An **axiom** states a condition that holds in every admissible
interpretation of the ontology. Specialization, multiplicities, disjointness
and the new `invariant` declarations all express axioms.

A **definition** is an axiom that specifies exactly when a statement
involving the defined term is true. For a type, it gives necessary and
sufficient conditions for instantiation. An invariant can impose a
necessary condition, express a prohibition or relate several terms
without singling out any one of them for definition.

Suppose `employments` and `contracts` are ends on `Person`. A person
is a worker if and only if they have an employment or a service contract.
The ontology declares the role.

```tonto
role Worker specializes Person
```

An axiom defines it.

```tonto
definition: Worker iff some (employments + contracts)
```

The axiom has two directions.

- **Necessity.** Every worker has at least one employment or service
  contract.
- **Sufficiency.** Every person with an employment or service contract
  is a worker.

An invariant about workers can state the necessary condition alone.

```tonto
context Worker {
    invariant hasWork: some (employments + contracts)
}
```

Consider an interpretation in which Ana is a person with a contract
and does not instantiate `Worker`. It satisfies this invariant as far
as Ana is concerned, but violates the definition. Other axioms can
also entail the converse. In [§7.6](#76-defining-worker), for example,
the mediations themselves require workers at their ends.

| Declaration | Variables in scope | What the axiom states |
|---|---|---|
| Type with `iff` | `self` is the candidate, statically typed as the type being defined | Exactly the candidates satisfying the predicate instantiate the type |
| Relation with `iff` | A named source and target, no implicit `self` | Exactly the pairs satisfying the predicate stand in the relation |
| Association end with `=` | `self` ranges over instances of the end's owner | The expression gives exactly the partners of each receiver, determining the whole association |
| Attribute with `=` | `self` ranges over instances of the declaring classifier | The expression gives exactly its values |
| Invariant in a context | `self` ranges over instances, including instances of subtypes | Every instance satisfies the condition |
| Top-level invariant | No implicit receiver | The condition holds in the interpretation |

A definition and a ground answer different questions. For example,
`derivedFrom Height` identifies the quality on which a comparison
depends. It leaves open whether two people are compared for equal
height or whether one is taller. A defining predicate settles which
pairs stand in the relation (§2.7.4).

### 1.1 Classifiers and extensions

A classifier can itself be an instance of another classifier. In an
expression, `Person` denotes the classifier entity. `Person.instances`
denotes the people who instantiate it. In `{ p: Person | p != self }`,
`Person` specifies the domain and static type of `p`. In a formula,
`Person(p)` says that `p` instantiates that same classifier.

In an interpretation, a classifier's **extension** is its set of instances,
an association's extension is its set of ordered pairs, and an attribute's
extension pairs each owner with its values. Navigation returns sets even
at multiplicity one. A missing value yields the empty set.

### 1.2 Interpretation, entailment and evaluation

Distinguish [three uses of a formula](design-decisions/verification.md#ver-08-commitments-expectations-and-exploration).
An ontological commitment constrains the interpretations admitted by
the ontology. A verification or validation specification states an
expected result. An exploratory question asks for a result without
prescribing it. Only the first contributes axioms. Keep a test's
additional assumptions local to that test.

Use an [`invariant`](#210-invariants) to impose a condition, with or
without a name. A [`conjecture`](design-decisions/verification.md#ver-11-conjectures-belong-to-verification)
states an expected consequence. It is written among the axioms (§2.10.2)
and is none of them. A counterexample refutes the
conjecture and remains admissible under the ontology. An [`independence`](#2103-independence-claims)
claim says that the axioms settle a formula neither way.

An interpretation specifies which entities exist, which
types they instantiate, which pairs stand in each relation and which
values each attribute has. Each admissible interpretation must satisfy
the axioms that apply to it. Possibility commitments constrain the
family of admissible interpretations (§10). The stereotypes and change
constraints also impose commitments across instants (§8.7).

Distinguish three judgments. Structural validation checks the
declarations even without a population. A state check tests one
completed interpretation. Modal requirements concern what is possible
across interpretations (§10). In particular, a type can be empty here
and must be capable of having an instance somewhere.

A [**state**](instances-extension.md#2-states) presents one finite,
complete interpretation for evaluation. The same state can hold at an
instant or throughout an interval. Evaluating it requires no timestamp.

A statement **follows from** the ontology and given facts when it holds
in every interpretation satisfying both. For the definition in §1, if
Ana is a person with a contract, it follows that she is a worker.
Conversely, if Ana is a worker, it follows that she has an employment
or a contract. Neither particular alternative follows on its own.

With only the fact that Ana is a person, both possibilities remain open.
She may be a worker or she may not. If the interpretation specifies that Ana has no
contracts, `no contracts` holds for her. Silence about contracts in a
partial description leaves the truth of that formula open.

The axioms also have consequences for the ontology itself. For example,
the two definitions in §8.8 entail that the phases are disjoint and
complete when age is mandatory. This conclusion needs no population
of particular people.

### 1.3 Scope of the specification

Sections 2–7 give the declarations and their meaning. Section 8 specifies
which declarations are well formed, including restrictions that permit
evaluation in dependency order. Section 9 describes one application,
checking a state. Section 10 covers reasoning about possible
interpretations. Neither evaluation order nor the choice of a graph
format determines the meaning of an axiom.

Section 11 gives conformance cases. The roadmap in §12 is advisory.
If a result depends on an open question in §13, identify the unsupported
case instead of silently choosing a meaning.

### 1.4 The host model

The meaning of an axiom always depends on a Tonto structural model. A textual Tonto document and a
graphical editor can supply the same model. Given the same declarations,
axioms and population, both must produce the same judgments and results.

The host supplies the ontology being axiomatized, the documents that
contribute to it and a scope for each. It exposes the following facts
through one model interface.

| Model element | What the language needs |
|---|---|
| Vocabulary | Stable declaration identities, names, owning ontologies, visible packages, imports and aliases |
| Classifiers | Stereotypes, admissible natures, order constraints, declared specializations and memberships, power types and generalization sets |
| Attributes and associations | Declaring owners, ordered endpoints, names, types, multiplicities, modifiers, stereotypes, grounds and any shared declaration order used by §2.7.1 |
| Relationships among members | Inverses, specialization, subsetting, redefinition and inherited members |
| Axioms | The definitions, invariants, individuals and facts in every associated document, including those of imported ontologies, with locations for diagnostics |

Use Tonto's existing reasoning about identity, rigidity, dependence,
grounding, classification and change in every host. For instance,
`definition: Adult iff ageInYears >= 18` reads a mutable attribute if that is
how `ageInYears` is declared. The same formula can define a phase and
would give `rigid-definition-reads-mutable` for a subkind (§8.7).
The host must expose the distinction. A missing semantic capability
cannot silently disable a check. For example, if two mediations have
no shared declaration order, a graphical editor must preserve the
ambiguity in §2.7.1. Their positions on a diagram cannot select a
direction.

A document of axioms can name its ontology in a [header](#252-documents-of-axioms).
Otherwise the association with the host model is an input to the
language. Discovery remains open (§13).

For evaluation, let the host supply four inputs independently. Combine
the structural ontology with zero or more documents of axioms. Check each supplied state in its own scope
against that model. Evaluate queries against the resulting extensions.
The same model can serve several states. A query contributes no facts,
and a failed state check is distinct from a false query.

## 2. Definitions and invariants

### 2.1 Necessary and sufficient conditions for instantiation

Write `iff` after a type's name to state its instantiation condition.
The stereotype in the ontology still says what kind of type it is. For example, `Worker` is a role. The `iff` clause states when a person
instantiates that role.

For a classifier `C`, form its **candidate domain** from the entities
in the interpretation, including classifiers. In a [history](temporal-integration.md#event-definitions-and-invariants),
exclude occurring events from the candidates even when `C` has no
declared supertype. Apply each restriction that the declaration supplies.

- An entity must instantiate **every** supertype required by the declaration of `C`. Inherited membership covers their supertypes too (§3.2).
- If `C` has an `of` clause, the entity must have **one of** the
  listed natures. Expand `objects` as in the existing nature rules.

An omitted restriction contributes no test. The existing stereotype
and specialization constraints still apply. Let `P(x)` denote the
predicate evaluated with `self` bound to the candidate `x`.

```text
x instantiates C  ⇔  x belongs to the candidate domain of C and P(x)
```

For example, a teaching assistant must be both a student and an
employee in the following example. Only someone in both extensions
is tested for a teaching assignment. In the second example Agent
shares a supertype with Person and Organization. Its definition
selects just those social entities that are people or organizations.

```tonto
role TeachingAssistant specializes Student, Employee

category SocialEntity of functional-complexes
kind Person specializes SocialEntity
kind Organization specializes SocialEntity

category Agent of functional-complexes specializes SocialEntity
```

```tonto
definition: TeachingAssistant iff some teachingAssignments

definition: Agent iff Person(self) or Organization(self)
```

The predicate alone decides membership in `C`. An instance needs no
declared type below both `C` and its other types.

Outside the domain, nothing instantiates `C` and the predicate need
not be evaluated. Ultimate sortals cannot take an `iff` clause (§8.7).

The candidate `self` has static type `C`.
The predicate can therefore refer to
members declared on `C` and members inherited from its supertypes. In §7.6,
`Person` supplies the candidates but the ends belong to `Worker`.
Section 2.8 explains how the evaluator can read these links before
checking endpoint types. Section 8.3 distinguishes that case from a
circular definition.

### 2.2 Defining a higher-order type

```tonto
enum Powertrain { combustion, hybrid, electric }

kind Car
type CarModel {
    powertrain: const Powertrain
}
@instantiation relation Car [*] -- hasModel -- [1] (model) CarModel

subkind ElectricCarModel specializes CarModel
```

```tonto
definition: ElectricCarModel iff powertrain = electric
```

The same rule applies. The candidates are `CarModel.instances`, which
are classifiers. The association says that they classify cars (§3.1.2).
The predicate reads each candidate's own powertrain.
It never enumerates the cars of that model. The population includes
classifiers from the ontology, its imports and the state (§9.6). Only interpreted
members of `CarModel` enter this candidate domain (§3.1).

### 2.3 Defining when a relation holds

A relation definition gives necessary and sufficient conditions for
two participants to stand in the relation. A predicate names the relation
and binds its participants in source-to-target order. An
[end equation](#261-defining-an-association-through-an-end) gives the
same information by specifying all the partners of each receiver.

```tonto
@material relation Employee (employees) [*] -- worksFor -- [1..*] (employers) Organization
    derivedFrom Employment
```

```tonto
definition: worksFor(e, o) iff
    some x: Employment | x.employee = e and x.employer = o
```

An employee `e` works for an organization `o` if and only if **the same
employment** has `e` as its employee and `o` as its employer. Each such
employment entails the pair. Conversely, the pair entails the existence
of at least one such employment. Several employments can witness the
same pair.

The declaration gives the relation its name, ends, multiplicities and
ground. The axiom defines that relation. The
source supplies `Employee` as the type of `e` and the target supplies
`Organization` as the type of `o`. Here the
two mediations in §2.7.1 already determine the predicate, so the author
can omit the explicit definition. In §2.7.4 the ground leaves the
comparison open and the predicate makes the choice.

For a relation `R` from `A` to `B` with predicate `P`, every admissible
standalone interpretation satisfies

```text
For every a in A.instances and b in B.instances,
    (a, b) belongs to R  ⇔  P(a, b) holds.
```

Every pair in `R` must also have the declared endpoint types. There is
no implicit `self`, even when the relation is declared inside a class. The
predicate speaks about both participants. From it one can determine
either participant's neighbors by fixing the other (§2.6).
These domain restrictions apply even when independent paths establish
membership in one endpoint type (§8.3.1).
For a history, §10 gives the equivalence for a relation settled by an
event. Its endpoint witnesses can come from earlier instants.

An explicit predicate can define a relation of any stereotype except
`@instantiation` (§8.7).
The relation retains its stereotype and all structural constraints.
For example, a relator can mediate exactly the parties to its constituent
positions (§7.7). A completed relay can have exactly the runners of
its legs (§7.8). A car can have exactly the cylinders of its engine as
components, although a component of a component need not be one in general.
Each equivalence is a commitment of that ontology.
Parthood alone supplies none of these definitions.

Both endpoints must be classifiers or enumerations. An enumeration
endpoint ranges over its declared literals. Tonto also allows a relation
to end in a datatype, but a predicate such as `n > p.age` would then
relate each person to infinitely many numbers. Report
`relation-definition-over-datatype`, also for an endpoint that has the
values of a datatype among its instances (§5.4.3). An equation says what the values
are, so use one for an attribute (§2.4) or for the end at the datatype
(§2.6.1), as in `context Person { definition: addresses = homes.address }`.

### 2.4 Defining the values of an attribute

```tonto
kind Order {
    subtotal: number
    shippingCost: number
    total: number
}
```

```tonto
context Order {
    definition: total = subtotal + shippingCost
}
```

For each order, `total` has exactly the values of its expression. Both
operands are mandatory single numbers, so `+` adds them. An order
with a total of 11 and a subtotal of 8 must have a shipping cost of 3.
The same equation entails the total given the two costs. Check the result
against the declared type and multiplicity. For example, if `shippingCost`
were optional, the addition would be an error (§8.4.3). Say what its
absence means for the total, as in `subtotal + (shippingCost else 0)` (§5.1).

An expression reads an `ordered` attribute as the set of its distinct
values. Thus `#paragraphs` counts distinct paragraphs and ignores their
positions. A set cannot determine an order. Reject `ordered` attributes
with a defining equation (`ordered-attribute-definition`) until the
language supports sequences. Preserve the order in the underlying model.

**Migration.** The existing flag in `total: derived number` leaves the
defining expression unstated. Keep parsing this form and warn with
`legacy-derived-flag`, so existing models stay valid. When the intended
equation is known, remove the flag and define the attribute in an axiom.
A tool may offer to remove the flag with `batchSafe: false` because
removal drops a modeling claim. The other modifiers stay in the
declaration.

### 2.5 Documents and syntax

A definition supplies a condition or a value for an existing declaration.
The declaration supplies **all** parameter and result types. The head
of a relation predicate binds fresh names for the two participants. A type annotation
in such a head is a syntax error. Bindings in quantifiers and comprehensions, and
auxiliary parameters, supply their own types (§6).

#### 2.5.1 Three formats

Declarations, axioms and states are written in separate formats. See
[REL-43](design-decisions/relational-language.md#rel-43-axioms-and-states-have-formats-of-their-own).

| Extension | What it holds | What it cannot hold |
|---|---|---|
| `.tonto` | Types, relations, attributes, generalization sets and their grounds | Conditions, equations, invariants, individuals and facts |
| `.axioms` | Definitions, invariants, auxiliaries, and ontology-wide names and facts subject to [§2.5.2](#252-documents-of-axioms). Also [conjectures](#2102-conjectures) and [independence claims](#2103-independence-claims), which are no axioms | Declarations of types, relations, attributes or generalization sets |
| `.state` | A population with its individuals, facts and [local types](instances-extension.md#34-when-a-state-may-introduce-a-type), or several under the [related states proposal](related-states.md) | Definitions, invariants, conjectures and independence claims |

For example, the ontology declares `role Worker specializes Person`, a
document of axioms adds `definition: Worker iff …`, and a state says that Ana has an
employment. One ontology can have several documents of axioms, and many
states.

Tonto's grammar and its keywords stay as they are, except for the modifier `unique`
of an attribute (§2.10.1). When a `.tonto` file
contains a condition, an equation or an invariant, report the error and
say that it belongs in a document of axioms. When a document of axioms
contains a declaration, say that it belongs in the ontology, and show the
axiom that defines the declared type, as in `definition: Worker iff …`.

Whether a `.tonto` file should also name individuals is a
[later question](#13-open-questions).

#### 2.5.2 Documents of axioms

```ebnf
axiomatization   ::= axiomsHeader? (definition | invariantDecl | conjectureDecl
                                    | independenceDecl | contextDecl | auxiliary
                                    | individualDecl | fact)*
axiomsHeader     ::= "axioms" name "of" name
definition       ::= "definition" ":" target "iff" condition
                   | "definition" ":" target "(" name "," name ")" "iff" condition
target           ::= head ("." member)*
invariantDecl    ::= "invariant" name? ":" claimed
conjectureDecl   ::= "conjecture" name? ":" claimed
independenceDecl ::= "independence" name? ":" claimed
claimed          ::= formula | memberProperty
memberProperty   ::= "unique" name ("," name)* | "acyclic" name
contextDecl      ::= "context" qualifiedName "{" contextItem* "}"
contextItem      ::= equation | invariantDecl | conjectureDecl
                   | independenceDecl | auxiliary
equation         ::= "definition" ":" name "=" setExpr
```

A `memberProperty` needs a context (§2.10.1). A `condition` is a formula with no `iff` of its own outside parentheses
or a binding's body (§5.5). `individualDecl` and `fact` are those of the
[instances extension](instances-extension.md#43-grammar).
Section 5.5 gives the shared expression grammar.

Every definition begins with `definition:`, as every invariant begins
with `invariant`. Without the word, `Worker iff …` reads like a
formula that two conditions are equivalent, and `total = 11` like a fact.
Still read a definition that lacks it, report `bare-definition`, and offer to
insert the word. See
[REL-54](design-decisions/relational-language.md#rel-54-a-definition-begins-with-definition).

An equation defines an attribute, or an association through an end
(§2.6.1). Only a `context` block can contain one. Resolve
its left side against the declaring classifier. After `definition:` it has the
bare name of the member, which can be `invariant` or another keyword.

| Head | Target | Bindings |
|---|---|---|
| `definition: C iff …` | Classifier `C` | `self` is the candidate of §2.1, with static type `C` |
| `definition: R(x, y) iff …` | Named association `R` | `x` is the source, `y` the target |
| `context C { definition: a = … }` | Attribute `a` declared by `C` | `self` has type `C`. Check the result against the attribute type and multiplicity |
| `context C { definition: e = … }` | The association with the end `e` owned by `C` (§2.6.1) | `self` has type `C`. Check the result against the type and multiplicity at `e` |

For example, one document can hold the definitions of §§1, 2.3 and 2.4.

```tonto
definition: Worker iff some (employments + contracts)

definition: worksFor(e, o) iff
    some x: Employment | x.employee = e and x.employer = o

context Order {
    definition: total = subtotal + shippingCost
}
```

In the definition of `Worker`, `employments` abbreviates
`self.employments`, where `self` is the candidate. `definition: Worker(p) iff …` is a syntax error. Offer the form without
the parameter, with `self` in place of `p`. In the equation, `subtotal`
abbreviates `self.subtotal`. The equation defines the total for every
order. In a formula, `o.total = 11` compares the total of one order
with 11.

Write a relation predicate at the top level. If the
relation name is ambiguous, qualify it by its source, as in
`definition: Employee.worksFor(e, o) iff …` (§3.4). Neither participant is the
implicit receiver. They have distinct variable names even for a
self relation. They may denote the same entity unless the predicate
or another axiom excludes it. A relation can be named `self` or `invariant`
(§3.3), and `definition: self(x, y) iff …` then defines it. No receiver can stand in
the place of a head. `definition: worksFor(e, o) iff …` binds names.
`worksFor(e, o)` in a formula tests a pair (§5.6). See
[REL-25](design-decisions/relational-language.md#rel-25-a-type-definition-has-no-parameter).

**Participant names.** A head such as `definition: worksFor(Ana, Acme) iff …` looks
like a statement about Ana and Acme, but would bind two variables with
those names and define the relation for every pair. Report
`parameter-names-declaration` if a participant has the name of a visible
classifier or named individual. Warn with `relation-participant-unused`
if the condition never uses a participant. In `definition: worksFor(e, o) iff some
e.employments`, every employed person would work for every organization.

**Header.** A document can begin by naming itself and its ontology.

```tonto
axioms lending of bikeloans

context Loan {
    invariant builtByLoanDate: bike.builtOn <= startedOn
}
```

The header applies to the whole document, so it takes no braces. The
name `lending` identifies the document in diagnostics and adds nothing
to the vocabulary. The document sees the names in every package of
`bikeloans` and the import aliases of its ontology file. Qualify a name
that two packages declare.

Omit the header where a host supplies the ontology. If both are present,
they must agree. Report `wrong-ontology` otherwise. A document with
neither cannot be checked. Report `axioms-without-ontology`. See
[REL-26](design-decisions/relational-language.md#rel-26-a-header-names-the-ontology).

**Documents checked together.** The ontology header lists its companions.
Write their names without the extension, after the last bundle entry if
there is one.

```tonto
ontology bikeloans axioms lending, inventory
```

Read the listed documents together, and check every state of the ontology
with them. Each name denotes a sibling file, here `lending.axioms` and `inventory.axioms`. A document can be
listed for one ontology. One that is not listed is a draft. Check it on
its own, against the ontology in its header. See
[REL-44](design-decisions/relational-language.md#rel-44-the-ontology-lists-the-axioms-checked-together).

**Axioms of imported ontologies.** An import brings along the axioms that
the imported ontology declares, and those of the
ontologies that it imports itself. If `people` has the axiom `definition: Adult iff age >= 18`
and `shop` imports `people`, then a state of `shop` in which Bo is 30
classifies Bo as a `people.Adult`.

Read these axioms as `people` means them, also where `shop` uses the same
word for something else. They cannot name anything that `shop` adds. The
documents of `shop` write the individual `Ana` of `people` as `people.Ana`,
and its invariant `plausible` as `people.plausible`.

Check the axioms of each imported ontology on their own first. Report an
error in them, or in their list, once in each document or state that depends
on them (`imported-axioms-invalid`). For web imports, `tonto fetch` retrieves the declared companions and checking uses the offline cache. See
[REL-49](design-decisions/relational-language.md#rel-49-an-import-brings-the-axioms-along).

**Names and facts of the ontology.** A document of axioms can name
individuals and state facts about them.

```tonto
axioms rentals of fleet

individual Ana: Person
MountainBike.terrain = "trails"
```

Every standalone state of `fleet` includes Ana as a person and gives
MountainBike the terrain "trails". All documents of axioms for the
ontology, and all its states, can use the name `Ana`.
Declaring Ana again in another document or in a state gives `duplicate-name`. An axiom
cannot name an individual that only a state declares.

An ontology fact holds together with those of each standalone state. It is
[evidence or a claim](instances-extension.md#42-evidence-and-exactness)
under the same rules. For example, a state that gives `MountainBike`
another terrain contradicts this one (`exact-set-mismatch`). A document of
axioms leaves everything else open. This one says nothing about other people.

In a history the name remains available after Ana dies. Rigid classification
applies while she exists. A contingent fact needs an explicit scope. State
a general requirement as an invariant, conditional on presence where
appropriate. Supply initial populations and later observations in
`.state` files. See [the readings and examples](temporal-integration.md#domain-and-scope-of-facts).
Imports preserve the same scope. The [proposed rules for two states](temporal-integration.md#first-extension-for-change-constraints)
are separate from the grammar below.

#### 2.5.3 Contexts

`context T` groups axioms about instances of `T`. It introduces no
classification or other axiom by itself. For example, these two blocks
use declarations from the [tutorial](relational-tutorial.md).

```tonto
context Borrower {
    definition: bikeCount = #bikes
    definition: styleCount = #bikes.style
}

context Loan {
    invariant builtByLoanDate: bike.builtOn <= startedOn
}
```

- A bare equation defines an attribute declared by `T`. Use the
  declaring classifier's [context](design-decisions/relational-language.md#rel-18-standalone-attribute-equations-require-a-context)
  even for a single equation. An inherited attribute retains its
  original owner and definition (§2.12).
- A bare equation can also name an end owned by `T` and define its
  association (§2.6.1). A class has at most one member of each name, so
  the name alone tells an end from an attribute.
- An invariant applies to every instance of `T`, including subtype
  instances. So does one that says [`unique` or `acyclic`](#2101-constraints-on-ends-and-attributes).
  Outside a context, `invariant builtByLoanDate: all l: Loan | l.bike.builtOn <= l.startedOn` says
  the same. A state names it `builtByLoanDate` there, and `Loan.builtByLoanDate` or
  `builtByLoanDate` in the context.
- In each case, `self` denotes the current instance. For `context
  BikeStyle`, that instance can itself be a classifier such as `MountainBike`.
- To define an association here, write an equation for a named end.
  Keep [two-parameter definitions](design-decisions/relational-language.md#rel-32-standalone-relation-predicates-go-at-the-top-level)
  outside the block. An invariant inside the block may still test a pair
  with `R(self, other)` when `other` is in scope.
- A context can have its own auxiliary bindings (§6.4). A type's
  membership condition is written outside the context as `definition: T iff …`,
  since its candidates may include entities outside `T.instances`.

#### 2.5.4 Ownership and uniqueness

Resolve targets to declaration identities across all documents of the
ontology. A definition can target only an element owned by that ontology.
A qualifier, an alias, a context or a local subtype cannot transfer
ownership. Invariants and auxiliaries may reference any visible
vocabulary. A local invariant about imported instances belongs to the
importing ontology. Imported definitions keep their original meaning and
apply to the individuals of the importing ontology too (§2.5.2).

Each element has **at most one explicit definition** across all
documents. Report `definition-duplicate` at both
sites even for identical formulas or different parameter names. Additional
conditions can be written as invariants. Two orientations of the same
association count once (§2.6). So do an equation for either end and a
predicate for the association (§2.6.1). An explicit definition takes precedence
over automatic elaboration and must respect the ground (§2.7).
Specializing associations have distinct identities. Each may have its
own definition, even when its end redefines an inherited end (§2.13).

For instance, if `shop` is an imported ontology, a local axiom may test
`shop.Customer(p)`. It cannot supply `shop.Customer iff …`. Use
`definition-not-owned` for an attempt to define an imported element.
An unresolved head never declares a new term. Use `let` for a local
abstraction.

### 2.6 Association identity and navigation

A relation name belongs to its source class. `Employee.worksFor` identifies
one binary relation whether declared inside `Employee` or at package level.
An expression navigates by the end names. For sets `X` of employees and
`Y` of organizations, the two directions are

```text
X.employers = { b | some a in X has (a, b) in worksFor }
Y.employees = { a | some b in Y has (a, b) in worksFor }
```

Both views follow from the same pairs. For example, the definition in
§2.3 entails the following equality for each employee `e`.

```text
e.employers = e.employments.employer
```

Each view determines the pairs, so an author can define the association
through either end (§2.6.1). An unnamed end has no user-written
navigation name. The elaborator can still refer to it by declaration.
Two employments with the same organization yield one employer. Count
`#employments` to count the employments and `#employers` to count the
distinct organizations.

Two declarations connected by `inverseOf` name one association in
opposite directions. Normalize the argument order before elaboration,
dependency analysis and evaluation. A definition on either side
determines both extensions. Defining both sides is a duplicate (§2.5.4).
Keep track of which participant owns each end when orienting
redefinitions (§2.13).
Check ownership before accepting either orientation. A local inverse
cannot supply a new definition of an imported association.

#### 2.6.1 Defining an association through an end

Many relations hold between a participant and whatever a path reaches
from it. State the path as the value of the end.

```tonto
context Employee {
    definition: employers = employments.employer
}

context Relay {
    definition: runners = legs.runner
}
```

The first equation defines `worksFor` of §2.3 and the second `ranIn` of
§7.8. For an end `e` owned by `C`, the equation `e = E` means that each
instance of `C` is related to exactly the values of `E`. It is
equivalent to a predicate on the association, here with the participants
in source-to-target order.

```tonto
definition: worksFor(e, o) iff o in e.employments.employer
definition: ranIn(p, r) iff p in r.legs.runner
```

The equation determines the whole association. The opposite end follows
from the same pairs, even if it has no name. Apply every rule about
explicit predicates to the equivalent predicate, including
what its [stereotype requires](#87-ontological-well-formedness-of-definitions),
grounds, dependencies, multiplicities and flags. A single path leads from
one participant to the other, so its steps cannot come from different
witnesses. Use a predicate for a condition that compares the participants,
such as `tallerThan` (§2.7.4).

**Resolving the end.** An end belongs to the class at the opposite side
of the association. In `Person (runners) -- ranIn -- Relay`, `runners`
belongs to Relay, as the navigation `relay.runners` shows. An equation
names an end owned by the classifier of the context itself.

- For an inherited end, use the context of the class that owns it. If
  a subclass owns an end of the same name, its context defines that one.
- Ownership of the definition follows the association (§2.5.4). Suppose
  the ontology `crm` relates the imported `shop.Customer` to its own
  `Agent`. It can write `context shop.Customer { contacts = … }` for the
  end that its own relation contributes. An equation for an end or
  attribute declared by `shop` gives `definition-not-owned`.
- Two associations connected by `inverseOf` can name the same end. The
  equation defines the one association that both declare.
- An association with no named end needs a predicate.

Report `definition-target-unresolved` for a name the classifier does not
own. If the end belongs to the class at the other side, or to a
superclass, name that class and offer its context.

**Values.** The type of `E` must guarantee the type at the end. Otherwise
report `expression-type-mismatch`. In §2.7.1 an ownership reaches any
vehicle. To define `ownsRegisteredCar` through an end `registeredCars`,
state the restriction to cars in the equation, here with
[filters](#57-filters).

```tonto
context Person {
    definition: registeredCars = ownerships[RegisteredOwnership].vehicle[Car]
}
```

A predicate leaves the endpoint types to restrict the pairs. An equation
says that the two sets are equal, so nothing is dropped silently. As with
an attribute, `invariant n: employers = employments.employer` compares
the two sets and defines neither. See
[REL-23](design-decisions/relational-language.md#rel-23-defining-a-relation-through-an-end).

### 2.7 Grounding and elaboration with `derivedFrom`

A ground states why a declaration holds. **Elaboration** turns a ground
that determines the extension into an exact definition. Apply the existing
[grounding checks](../packages/language/src/validation/derivation-checks.ts)
first, including `derivation-on-underived-relation`, `derivation-source-nature`,
`material-derived-from-many` and `derivation-not-grounded`. Keep the
existing checks on historical founding relations too.

| Ground | Definition when the required choices are unique |
|---|---|
| `@material` from a relator | One relator mediates both participants in the selected roles (§2.7.1) |
| `@material` from an extrinsic mode | One mode inheres in one participant and depends on the other (§2.7.2) |
| Historical role from founding relations or event types | Disjunction of event tests (§2.7.3) |
| `@comparative` from qualities or intrinsic modes | No automatic definition. The ground constrains the comparison (§2.7.4) |

Use the following order to select **one** definition per element, after
resolving ownership, inverse orientation and duplicates (§§2.5–2.6).

1. An explicit `iff` takes precedence. It must respect the named ground,
   which then gives a necessary condition.
   For a material relation, each related pair must have a common witness
   of the named type in the selected roles. A predicate can select the
   roles even when declaration order would select another pair.
   For a historical role, each holder must satisfy the condition that
   the ground would supply without the predicate (§2.7.3).
   Report `definition-exceeds-ground` for a pair or holder that lacks
   this witness. Analyze the actual predicate when inferring bounds (§8.4.1).
2. Otherwise, use the complete elaboration from the ground if
   available. Attribute diagnostics to the `derivedFrom` clause.
3. Otherwise, for an eligible association, use the union supplied by
   covering redefinitions (§2.13). Keep the grounding axioms in force.
4. Otherwise, retain the grounding axioms. Several extensions may
   satisfy them. For example, naming a quality as a ground still
   leaves the choice of comparison open (§2.7.4).

An elaborated definition participates in typing, dependency analysis,
evaluation and verification exactly as an explicit one does.
An elaborated material relation can read a defined mediation, and a
historical role can read a defined participation. Apply the same path
selection rules and include the definitions read in the dependency
graph (§8.3). The mediation and participation themselves take no
`derivedFrom` clause.

**Selecting a material path.** Consider the named ground's own and
inherited mediations, characterizations and external dependences.
Count a declaration inherited along several branches once. A step
can reach an endpoint of its declared type or of a subtype. Include
all compatible paths when checking for ambiguity. A closer declaration
alone cannot decide which role the author intended. If it `redefines`
an inherited end, there is nothing to decide. Both declarations then reach
the same participants from an instance of the ground (§2.12), so only the
redefining one counts. One that `subsets` an inherited end can reach
fewer, and both count.

Bind the witness to the **named ground** and each participant to the
**declared endpoint**. Keep these restrictions through evaluation,
multiplicity inference (§8.4.1) and export (§9.7). Retain the existing
`material-end-narrower-than-ground` warning when applicable.

#### 2.7.1 Material relation from a relator

For distinct endpoint types, require a unique assignment of two
distinct mediations to the two endpoints. For a self relation, select
exactly two compatible mediations in the same file. The earlier mediation supplies
the source and the later one the target. A declaration that says
`inverseOf` reads the pair in reverse. Require one instance of the relator that reaches both participants.
For a multivalued mediation use membership, as in `e in x.employees`.
For a single-valued end, `x.employee = e` expresses the same test.

```tonto
relator Employment {
    @mediation (employments) [1..*] -- [1] (const employee) Employee
    @mediation (employments) [*] -- [1] (const employer) Organization
}

@material relation Employee (employees) [*] -- worksFor -- [1..*] (employers) Organization
    derivedFrom Employment
```

This declaration entails the `worksFor` predicate in §2.3. The next
example uses the order of the two mediations to distinguish the
supervisor from the supervisee.

```tonto
relator Supervision {
    @mediation (supervisionsGiven) [*] -- involvesSupervisor -- [1] (const supervisor) Employee
    @mediation (supervisionsReceived) [*] -- involvesSupervisee -- [1] (const supervisee) Employee
}

@material relation Employee (supervisors) [*] -- supervises -- [*] (supervisees) Employee
    derivedFrom Supervision
```

The inverse can be declared before `supervises` or in another file. It
is the declaration with `inverseOf` that reads the mediations in reverse,
even if it alone names the ground.

```tonto
@material relation Employee [*] -- supervisedBy -- [*] Employee
    inverseOf supervises derivedFrom Supervision
```

If each of the two says `inverseOf` of the other, the later one in their
common file reads in reverse. In different files neither comes first, and
nothing selects a direction. See
[REL-42](design-decisions/relational-language.md#rel-42-which-of-two-inverses-reads-backwards).

The following clause makes the chosen direction explicit.

```tonto
definition: supervises(a, b) iff
    some s: Supervision | s.supervisor = a and s.supervisee = b
```

One mediation can also bind both participants. For example, a `Marriage`
with a single end `(const spouses)` of multiplicity `[2]` supports a self
relation, but nothing assigns its spouses to a source and a target.
Generate no elaboration and no ambiguity warning. The ground remains a
constraint, and the author can write the definition.

```tonto
definition: marriedTo(a, b) iff
    some m: Marriage | a in m.spouses and b in m.spouses and a != b
```

Report `material-cardinality-ambiguous` when several compatible choices
remain, when the two same-typed mediations lack a common file order, or
when two declarations in different files each name the other as inverse.
For example, if an employment mediates a person as `worker` and another
as `supervisor`, choosing `x.worker = p` or `x.supervisor = p` selects
different relations to `x.employer`. Offer each expressible, valid
definition with `batchSafe: false`. Leave unnamed ends unnamed.

For example, a registered ownership inherits both mediations from
`Ownership`. The second one reaches any vehicle.

```tonto
kind Vehicle
subkind Car specializes Vehicle
relator Ownership {
    @mediation (ownerships) [*] -- [1] (const owner) Person
    @mediation (ownerships) [*] -- [1] (const vehicle) Vehicle
}
subkind RegisteredOwnership specializes Ownership

@material relation Person [*] -- ownsRegisteredCar -- [*] Car
    derivedFrom RegisteredOwnership
```

The following predicate preserves both restrictions.

```tonto
definition: ownsRegisteredCar(p, c) iff
    some r: RegisteredOwnership | r.owner = p and r.vehicle = c
```

An unregistered ownership of a car fails the witness test. A registered
ownership of a truck outside `Car` fails the target test. An unrestricted
join through the two inherited relations would admit both.

#### 2.7.2 Material relation from an extrinsic mode

An extrinsic mode inheres in one end through `@characterization` and
depends on the other through `@externalDependence`. Start at the source,
follow the appropriate link backwards to the mode, then follow the other
link forwards to the target. When the mode inheres in the target, the
external dependence is the first step.

```tonto
extrinsicMode BrandLoyalty {
    @characterization (loyalties) [*] -- [1] (const loyalPerson) Person
    @externalDependence (loyaltiesReceived) [*] -- [1] (const brand) Brand
}

@material relation Person (loyalCustomers) [*] -- isLoyalTo -- [*] (brands) Brand
    derivedFrom BrandLoyalty
```

The following clause expresses the same condition.

```tonto
definition: isLoyalTo(p, b) iff
    some m: BrandLoyalty | m.loyalPerson = p and m.brand = b
```

Require one compatible pair and one direction. If the mode inheres in and
depends on the same type, both directions may fit. Several external
dependences can also leave a choice. Handle ambiguity as in §2.7.1.

#### 2.7.3 Historical role

Each founding relation contributes `some` of its event end. For a named
event type, use the unique founding relation into that type or a
supertype, then restrict the result to instances of the named event
type. Combine several grounds with `or`.

```tonto
@participation relation Person (const) [1..*] -- graduatedIn -- [0..*] (addOnly graduations) Graduation
historicalRole Graduate specializes Person derivedFrom Person.graduatedIn
// elaborates to:  iff some graduations

@creation relation Person (const) [1] -- wasBornIn -- [1] (const birth) Birth
historicalRole BornInBrazil specializes Person derivedFrom BirthInBrazil
// elaborates to:  iff BirthInBrazil(birth)
```

The person's birth must instantiate `BirthInBrazil`. Since `birth` has
multiplicity `[1]`, this is equivalent to `birth in BirthInBrazil.instances`.
An application needs a single value that is present (§5.6). For an optional or
multivalued event end, the elaboration quantifies over the events. If `birth`
were optional, it would be `some b: birth | BirthInBrazil(b)`.

In a history, `graduatedIn` enters the ordinary extension at graduation
completion. Earlier evidence of participation cannot confer Graduate.
The tuple persists after a participant dies. The Person restriction on
the definition of Graduate still selects only current persons. See
[settled participation](temporal-integration.md#settled-participation).
Likewise, `wasBornIn(Mary, B)` holds from completion of B onward.
After Mary dies, B still has its one person. Neither Person nor
BornInBrazil includes Mary then.

If even one founding reference fails to resolve, withhold the whole
elaboration. Omitting its disjunct could exclude legitimate members.
The current [gUFO mapping](gufo-mapping.md#101-relational-conditions)
gives `Graduate ≡ Person ⊓ ∃graduatedIn.Graduation`. For a history, apply
the overlap test of §9.7 before exporting this equivalence. A participant
who dies before completion may never acquire the role.

**With an explicit definition**, the predicate can select among those
who have a founding event. For example, not every graduate has honors.

```tonto
historicalRole HonorsGraduate specializes Person derivedFrom Person.graduatedIn
```

```tonto
definition: HonorsGraduate iff some g: graduations | g.withHonors
```

The ground still requires a graduation of everyone in the role. It no
longer gives the equivalence above. A predicate such as `iff some awards`
would admit a person who never graduated, contrary to the ground.

#### 2.7.4 Comparative relation

`Height` could ground `tallerThan`, `sameHeightAs` or `muchTallerThan`.
The ground alone cannot select a comparison.

**With an explicit definition**, inspect reads of both participants.
Each must go through a characterization of a named quality or intrinsic
mode. Apply the same restriction to predicate applications, including
the definitions they use. Report `comparative-reads-beyond-ground` for
a read outside that ground.

```tonto
quality Height {
    centimeters: number
    @characterization (height) [1] -- [1] (const bearer) Person
}

@comparative relation Person (taller) [*] -- tallerThan -- [*] (shorter) Person
    derivedFrom Height
```

```tonto
definition: tallerThan(a, b) iff
    a.height.centimeters > b.height.centimeters
```

Each person has exactly one `height`, and each height exactly one
`centimeters` value, so both operands of `>` are single-valued (§5.1).

**Without an explicit definition**, the relation must supervene on the
named aspects in every interpretation.
For each endpoint, compare the attribute values of the named aspects.
If `a` and `a′` agree on those values, and `b` and `b′` agree on theirs,
then `R(a,b)` and `R(a′,b′)` must have the same truth value. Report
`comparative-not-supervenient` with both pairs if they differ. Section 13
lists cases where equality of the aspect values still needs a definition.
The read restriction alone cannot prove supervenience. For example,
`a.height = b.height` compares quality identities even when the two
heights have equal values. How to enforce value dependence for explicit
definitions remains open (§13).

### 2.8 Endpoint axioms and evidence in a state

An endpoint type imposes a necessary condition on every link. In a
standalone state, the same link can supply evidence for this condition.
For a settled event in a history, the time of endpoint qualification
can differ from the time of evaluation (§9.6). A death can establish
an `@termination` pair even though the person qualifies immediately
before the transition and is absent just afterward. Check the dated
evidence for both asserted and computed pairs. In §7.6,
suppose the state includes two people, Ana and Bo, and an employment
whose employee is Ana.

| Stage | Result |
|---|---|
| Select candidates from `Person.instances` | Ana and Bo |
| Read the asserted employments and contracts for each | One employment for Ana, no links for Bo |
| Evaluate the predicate | `Worker.instances` contains only Ana |
| Check the mediation's endpoint | Ana satisfies the required `Worker` type |

Filtering the mediation by `Worker.instances` before evaluation would
erase the evidence. Conversely, an employee outside `Person.instances`
cannot enter the candidate domain through this link. Retain the tuple
and report `membership-contradicts-definition` with the link that
requires the membership. If the type at the end has no definition,
report `endpoint-type-violated`.

Read asserted links directly. Read a defined relation only after computing
its definition. Enumerating `Worker.instances` also requires the computed
extension. Only the latter two operations introduce definition dependencies in this example.

An inverse of a defined mediation can occur in the membership condition
of its endpoint type. Usually this creates a cycle. In §7.7 the
ordinary position links already require every person reached by the
mediation paths to be a partner. [§8.3.1](#831-resolving-an-endpoint-dependency)
specifies when those paths determine membership before the evaluator
computes the mediation. A claim about the mediation supplies no path.

### 2.9 Assertions about defined types and members

**In the ontology**, `instanceOf` may name a defined classifier.
Its assertion entails the entire defining condition, including the
candidate restrictions. Given §2.2, the following declaration entails
both `CarModel(Corolla)` and `Corolla.powertrain = Powertrain.electric`.

```tonto
subkind Corolla (instanceOf ElectricCarModel) specializes Car
```

The same consequences follow from an assertion in a partial description.
Silence about the powertrain in such a description is consistent with
this declaration. An explicit `hybrid` value contradicts it because the
powertrain is single-valued.

**In a state**, evaluate each definition independently of any
claims about its extension, including those from the ontology and
its imports, then check those claims (§9). For example, the
state must supply the powertrain independently of the claim above.
A missing assertion requires no repair. A supplied fact outside the
computed extension is an error.

A claim does supply the **ordinary** supertypes it entails. RDF data
often states only the most specific type. If a state asserts only
`TeachingAssistant(x)`, then `x` is also a `Student` and an `Employee`
and enters the candidate domain of §2.1. The claim supplies no
membership in a defined type, no link and no value, so the teaching
assignment still needs its own evidence. Report `domain-rests-on-claim`
when a computed membership depends on ordinary supertypes known only
from claims about that same type or its subtypes.

| Claim | Required check |
|---|---|
| Membership in a defined type | The entity belongs to the computed extension |
| Membership in a subtype of a defined type | The entity also belongs to the computed supertype extension |
| Tuple of a defined association | The computed relation contains that ordered pair |
| Value of a defined attribute | The computed values for that owner include the value |

Report `membership-contradicts-definition` for membership conflicts and
`tuple-contradicts-definition` for conflicting pairs, including owner–value
pairs. Membership in a subtype entails the supertype’s defining
condition. A state that contradicts that condition violates the ontology.
Preserve both the membership claim and the conflicting evidence for
diagnostics (§9.5).

This includes a general association computed from its redefinitions.
Check claims in either orientation against the computed union and
claims about each specializing association against its own result.

### 2.10 Invariants

An invariant states a formula that every admissible interpretation must
satisfy. An obligation can be breached in a possible situation. For
example, returning a bike late is possible, while handing it over before
it exists is impossible. Use an invariant for the latter constraint.
It can rule out a combination of facts and thereby entail other
facts. It designates no term for definition, so it adds no edge to the
definition dependency graph (§8.3).

An invariant in a context applies to each instance, including instances
of subtypes. In this example, `self` is a supervision.

```tonto
relator Supervision {
    @mediation (supervisionsGiven) [*] -- involvesSupervisor -- [1] (const supervisor) Employee
    @mediation (supervisionsReceived) [*] -- involvesSupervisee -- [1] (const supervisee) Employee
}
```

```tonto
context Supervision {
    invariant notSelfSupervision: supervisor != supervisee
}
```

Like a relation predicate, a top-level invariant has no `self`. Bind every variable and give every
member an explicit receiver. Report `navigation-end-unresolved` for a
bare member. The same condition can be written at the top level.

```tonto
invariant notSelfSupervision: all s: Supervision | s.supervisor != s.supervisee
```

**Names.** The name is optional. Give one to an invariant that people
will discuss, and leave it out where the formula says enough. A message
about an unnamed invariant quotes its formula, and so does a state that is
[an example of breaking it](instances-extension.md#51-what-a-state-expects).

```tonto
context Tricycle {
    invariant: #wheels = 3
}
```

Within the contributing ontology, check invariant names per
classifier across its contexts, and separately
across top-level invariants. Report duplicates
as `invariant-name-duplicate`. Several invariants of one classifier can
do without a name. See
[REL-35](design-decisions/relational-language.md#rel-35-an-invariant-needs-no-name).

If a state violates an invariant, report `invariant-violated` with the
instance, if it is in a context, and the values that made it false.

```text
notSelfSupervision fails, where s = S1, s.supervisor = Ana and s.supervisee = Ana.
```

Of a formula with several parts, give those that decide it: the conjunct
that is false, and the values of a quantified variable for which the body
fails. For `some`, where no value decides alone, give the reason for each of
a few candidates, or list the candidates. The gUFO snapshot layer
carries every invariant as a SHACL-SPARQL constraint (§9.7).

**Closing a higher-order extension.** An ontology can equate a
higher-order type's extension with a [set literal](#541-set-literals)
of classifiers. For example, the [tutorial](relational-tutorial.md)
declares both styles named in this invariant.

```tonto
invariant availableStyles: BikeStyle.instances = {MountainBike, RoadBike}
```

The equality requires both styles and excludes every other style.
The inclusion `{MountainBike, RoadBike} subsets BikeStyle.instances` requires
both and adds no upper bound. Other axioms can still exclude additional
styles. In the tutorial, BikeStyle is an ultimate sortal and therefore
rigid. A third style would remain a style whenever it had a bicycle.
Coverage by the two listed styles and exactly one style per bicycle
would make that impossible, contrary to possible instantiation.
A [dynamic categorizer](solver-studies.md#dynamic-membership-and-enumeration)
could instead classify the extra type only while it was empty.
The [fleet example](instances-extension.md#36-closing-a-higher-order-extension)
shows where equality adds a constraint.

Check equality against the completed extension, including inherited
and computed memberships and [types introduced by a state](instances-extension.md#36-closing-a-higher-order-extension).
Evaluate this top-level invariant even when the extension is empty.
Report missing and unexpected classifiers. The invariant never supplies
evidence for a definition or filters its result.

#### 2.10.1 Constraints on ends and attributes

Two constraints have a short form of their own. Each stands as the
whole formula of an invariant in a context, and says something about
every instance of that classifier. A third concerns two sets and has an
operator, `disjoint` (§5.1).

```tonto
context StaffAppointment {
    invariant: unique provider, hospital
}

context CareProvider {
    invariant: acyclic supervisor
}

context SurgicalCase {
    invariant: staff disjoint patient
}
```

| Form | Equivalent invariant |
|---|---|
| `unique a, b` in the context of `T` | `no x: T \| x != self and some (x.a & a) and some (x.b & b)` |
| `acyclic e` | `not (self in e+)` |

**Unique combinations.** The first example says that no two appointments
have the same provider and the same hospital. A provider can still have
appointments at several hospitals, and a hospital many appointments.
List one or more different ends or attributes available on the classifier.
The constraint concerns the combination. To make each member unique by
itself, write one invariant for each.

- Two instances clash if they share a value of every listed member. For a
  member with several values, one value in common is enough. Two cases with
  the same patient and one nurse in common break `unique patient, staff`,
  whatever other staff each has.
- An instance with no value for a listed member satisfies the constraint.
  Two providers without a license number do not clash. This is the
  difference from writing `one` without a guard (§6).
- Compare the instances of `T` in one state. An appointment that has
  ended does not prevent a later one with the same provider and hospital.
  Completed events remain, so for them the constraint covers every
  earlier occurrence too.
- For one end, the opposite multiplicity says the same. If a patient has
  at most one current case, write `[0..1]` or `[1]` at the case end instead
  of `unique patient`. Report `unique-restates-multiplicity`.

That no two cases have exactly the same staff is another condition.
Compare the sets in a formula, as in
`all x, y: SurgicalCase | x != y implies x.staff != y.staff`.

**A unique attribute.** An attribute has no opposite end that could have a
maximum of one, so the ontology says it with a modifier.

```tonto
kind Person {
    licenseNumber: unique number [0..1]
}
kind Vehicle {
    plate: unique string [0..1]
    chassisNumber: const unique string
}
```

No two instances of the class have a value in common for this attribute. This is
`unique licenseNumber` in the context of the class that declares it, and a
modifier of the structure like `const`. It follows `ordered` and
`const` or `addOnly`, and precedes `derived`. Report a violation as
`unique-violated`.

- Report `unique-belongs-to-declaration` for an unnamed invariant that says this
  of one attribute in the context of the class that declares it, and offer to
  move it. Keep it where the context is a more specific class, since it then
  concerns fewer instances, and where the invariant has a name, which others may use.
- The declaration of an inherited attribute in a more specific type (§2.12)
  is the same attribute, and stays unique whether or not it repeats the word. Report
  `unique-not-propagated` if it does not. It can add the word, and then only the instances
  of that type have different values.
- An attribute of a datatype takes no `unique`. Values with different attributes
  are different values, so there are no two instances that a value could
  tell apart. Report `unique-on-datatype`.
- UML's `{unique}` says that one collection has no repetitions. In Tonto every
  collection that is not `ordered` is a set, so nothing has to say that.

**Acyclic relations.** The second example says that nobody is their own
supervisor, directly or through others. The end must be repeatable
(§4.2). Naming the opposite end states the same constraint when that
end is repeatable too. For a cycle through several associations, define
a relation for the composed path and name its end, as for closure (§4.1).

Suppose every care provider were required to have a supervisor. Without
a cycle the supervisors would never end. Report `acyclic-end-required`
if the named end has a minimum above zero, or if its opposite does and
is repeatable. Apply this check when the constraint is on the classifier
that declares the end. A constraint on a subtype alone excludes only
the cycles through its instances. This is the condition that
`parthood-climbs-forever` and `parthood-descends-forever` report for
parthood.

A parthood needs no such constraint. Nothing is a part of itself, so a
state whose parts form a cycle is wrong, whatever the axioms say (§9.5).

**Form.** Both take bare names without parentheses. `acyclic` takes one end.
Each is the whole formula of an invariant, a conjecture or an independence
claim, with a name or without one, as in `conjecture oneCase: unique patient`.
It cannot be a part of another formula, because it speaks of all the instances and
a formula in a context of one. A member whose name is a hard keyword and a
path both need the equivalent invariant.

Without `invariant:` the form is an error, with the word as its repair.
Report a violation as `invariant-violated` with
the instances that share a combination or the cycle. Report each set of
clashing instances once.

**Answering an anti-pattern.** The optional anti-pattern checks look
for constraints an author may have left unstated. They can recognize
the following answers by their form, without reasoning about formulas.

| Report | Answer |
|---|---|
| `RelOver` on a relator with overlapping mediated types | An invariant `a disjoint b` for each pair of ends that share no value |
| `BinOver` on a relation that could relate an individual to itself | An invariant `acyclic e` on either end |
| `RepRel` on a relator that may be repeated for the same individuals | An invariant `unique a, b` on that relator over mediated ends with a minimum above zero, or the equivalent one with `one` |

The [surgery example](examples/surgery/README.md) runs these answers on two
states. See [REL-22](design-decisions/relational-language.md#rel-22-unique-and-acyclic),
[REL-58](design-decisions/relational-language.md#rel-58-the-ontology-says-which-attribute-is-unique),
[REL-59](design-decisions/relational-language.md#rel-59-disjoint-compares-two-sets) and
[REL-60](design-decisions/relational-language.md#rel-60-a-constraint-is-the-formula-of-an-invariant).

#### 2.10.2 Conjectures

An author often believes that a condition follows from the axioms, and wants to
know. State it as a conjecture. It has the form of an invariant and can
stand wherever one can.

```tonto
context Person {
    conjecture oneBikeEach: #loans <= 1
}

conjecture noBikeTwice: no l: Loan, m: Loan | l != m and l.bike = m.bike
```

A conjecture is checked like an invariant for its names and types. Its name is
optional, and distinct from those of the invariants beside it. There
the likeness ends. A conjecture constrains no state, defines nothing, and
supports no conclusion about the ontology, such as the coverage of a
generalization set. It is not part of the ontology in the gUFO export. See
[VER-11](design-decisions/verification.md#ver-11-conjectures-belong-to-verification)
and [VER-13](design-decisions/verification.md#ver-13-conjectures-are-written-beside-the-axioms).

**What refutes it.** Within the [scope of the claim](logic-exports.md#scope-of-a-proof),
a state that satisfies every axiom and makes the formula
false is a counterexample, reported as `conjecture-refuted`, at the state and once at the
conjecture. The state remains valid. In the example, one person with two loans refutes
`oneBikeEach`. If such a person is possible, the conjecture was wrong. If not, an
axiom is missing, and replacing `conjecture` by `invariant` supplies it. A
state that violates an axiom refutes nothing. A state can also
[say that it is a counterexample](instances-extension.md#51-what-a-state-expects),
as in `expect violation of oneBikeEach`. Then nothing is reported at that state, nor at the conjecture.

**What proves it.** No number of states does. `noBikeTwice` holds in all of
them because each bicycle has at most one loan, and a theorem
prover can show that. [`tonto prove`](logic-exports.md#5-proving-a-conjecture) asks
one, and says which axioms and declarations the proof uses, or gives a state that refutes
the conjecture. A [saved state](logic-exports.md#55-what-saved-states-settle) that satisfies the axioms and refutes it is
enough, and no prover is asked. A proof from axioms that
contradict each other establishes nothing, so it settles that first.

**Imports.** The conjectures of an imported ontology stay behind. Whether they
follow is a question for the ontology that states them.

#### 2.10.3 Independence claims

Nothing in the fleet says whether a person can have several bikes on loan. An author can leave
this open on purpose, and wants to notice when a later axiom settles it. State it as an
independence claim. Like a conjecture, it can stand wherever an invariant can.

```tonto
independence severalBikes: some p: Person | #p.bikes > 1
```

The claim is that the axioms admit a state in which the formula is true, and a state in which it is
false. It constrains no state, defines nothing, supports no conclusion, and stays behind when
another ontology imports this one. Its name is optional, and distinct from those of the
invariants and conjectures beside it. See
[VER-19](design-decisions/verification.md#ver-19-an-independence-claim-needs-a-state-for-either-side).

**In a context**, the formula is about every instance, as in an invariant, and it is denied as a
whole. `context Person { independence old: age > 60 }` asks for a state in which everybody is over 60,
and for one in which somebody is not. It does not ask for one in which nobody is.

**What establishes it.** Both states do. In the example, one has a person with two bikes, and the other has
nobody with more than one. [`tonto prove`](logic-exports.md#54-independence-claims) looks for them. All axioms
are in force in both.

**What refutes it.** If the formula is true in every state, or false in every one, it is not
independent of the axioms. Report which, with the axioms and declarations that settle it. Adding
`invariant: all p: Person | #p.bikes <= 1` to the fleet refutes `severalBikes`, which is then false in
every state. A single state refutes nothing, since it shows one side. So a check of a state says nothing about
these claims, and `expect violation of severalBikes` is an error. Write `expect:` with the formula to say
which side a state is on.

**States about nothing.** A formula such as `all p: Person | some p.loans implies p.age > 17` is
true where nobody has a loan. That is a state like any other, and it can establish the
claim. It shows little, so look first for one in which something satisfies the condition,
and say so if there is none.

### 2.11 Flags and subsetting on defined members

For ordinary associations apply the [default for two intrinsically
immutable individuals](temporal-integration.md#ordinary-associations-between-intrinsically-immutable-individuals)
after resolving definitions, including separate axioms and covering
redefinitions. A definition can supply an external ground. To infer
a flag for the entire end from the default, establish that it covers
all possible pairs and account for changes in endpoint eligibility.

Analyze each direction independently. For a relation, consider the set
of partners satisfying its predicate with the given participant fixed.
Use path rules only where the predicate is equivalent to path membership
(§8.4.1). A path of immutable steps implies `const` for that direction.
A positive path or union of immutable and
`addOnly` steps implies at most `addOnly` when it may grow (§8.7).
Include the domain and any filters in the analysis. A fixed employer for
each employment does not fix the set of employments for an employer.

Use implied flags wherever Tonto reads flags. A written flag that cannot
be inferred imposes an additional constraint across instants. Report
`definition-flag-not-implied` as a hint. Checking it requires more than one state.

For `subsets`, check that every result for a receiver belongs to the
referenced end for **that same receiver**. For example, a predicate
`p in team.members and p in team.eligible` guarantees that each related
person belongs to that team's members. A predicate such as
`p in team.members.manager` may reach someone outside `team.members`.
A shared path prefix proves nothing about the final targets. Check any
unproved inclusion on the population and report `subsets-violated` with
the receiver and offending targets.

First determine whether covering redefinitions supply a definition
(§2.13). A defined end or relation supplies no links to an ordinary one that it
subsets or specializes. The state's supplied facts are complete for
that ordinary relation (§9.6), so a computed pair missing from it is a
violation. In the example above, the predicate can therefore read
`team.members` without a cycle (§8.3). Apply the same check when `R
specializes S` and `R` is defined. In a partial description, the
inclusion still entails the missing pair (§1.2).

### 2.12 Specialization, inheritance and redefinition

Specialization preserves every axiom of every supertype. A subtype may
impose additional conditions. It cannot override an inherited definition
or cancel an invariant. If `Senior` specializes `Adult` and has its own
`iff` clause, first require membership in `Adult`, including its defining
condition. Evaluate the new predicate within that domain. An inherited
attribute equation still determines the value for every subtype instance.

| Declaration | Constraint |
|---|---|
| `R specializes S` | Every ordered pair of `R` belongs to `S`. |
| `x subsets y` | For each receiver of `x`, its `x` values are included in its `y` values. |
| `x redefines y` | For each receiver of `x`, its `x` and `y` values are equal. |

In a history, inclusion holds at each instant. Neither `subsets` nor
`specializes` alone propagates `const` or `addOnly`. A committee can
rotate its chair among fixed members. Equality under `redefines`
preserves the restriction for the same receiver while the redefinition
applies continuously. See [TIME-14](design-decisions/temporal-semantics.md#time-14-subsetting-and-persistence).

For example, if `ResearchTeam.researchers` redefines `Team.members`,
both navigations yield the same people on a research team. Other teams
remain subject to the original `members` rules. If both ends have
definitions, compute both and check equality on research teams. Report
`redefinition-violated` with the receiver and the differing values.

**An attribute declared again.** An attribute has no links of its own, only
values, and a more specific type has the values that it inherits. So a second
declaration of an inherited attribute declares no other attribute. It narrows
the inherited one for the instances of that type.

```tonto
category CelestialBody of functional-complexes {
    id: const unique string [0..1]
}
category IdentifiedCelestialBody specializes CelestialBody {
    id: const unique string
}
```

Here `id` has the same values under both types. An identified body must have
one, and no two bodies share one, identified or not. An axiom of either type
therefore applies to its instances with these values, and
`all x, y: IdentifiedCelestialBody | x.id = y.id implies x = y` follows.

- The type is the inherited one or a type that specializes it
  (`attribute-type-not-narrower`), and the multiplicity lies within the
  inherited one (`attribute-multiplicity-not-narrower`). Keep `const`,
  `addOnly`, `ordered` and `unique`, which apply whether or not they are repeated.
- An instance has to satisfy every declaration that applies to it. A value of
  the general type only gives `refined-type-violated`, and a wrong number of them
  `multiplicity-violated` for the declaration whose multiplicity it breaks.
- A defining equation belongs to the first declaration, as for any inherited
  attribute (§2.5.3). In the more specific type, write an invariant.
- Two unrelated attributes of one name stay two attributes, so a type that
  inherits both cannot declare the name again (`attribute-refines-several`).
- An enumeration has no more specific types
  ([REL-61](design-decisions/relational-language.md#rel-61-an-enumeration-has-exactly-its-own-literals)).
  To admit only some of its literals, write an invariant such as
  `color in {yellow, orange}`.

An association end is different. Each belongs to an association with links of
its own, so an end with the name of an inherited one is another end and hides it.
Report `end-hides-inherited`, and offer `subsets` and `redefines`, between
which only the author can decide. See
[REL-57](design-decisions/relational-language.md#rel-57-an-attribute-declared-again-is-the-inherited-one).

Resolve each reference once against its static receiver type (§3.4).
The chosen declaration remains the same even when more specific
memberships become known. During candidate evaluation this permits a
read of an asserted end without first deciding subtype membership (§2.8).

### 2.13 Definitions from covering redefinitions

Suppose the `partners` of every economic relator are exactly its
`pairPartners` when it is a position pair and exactly its
`agreementPartners` when it is an agreement. If these two types cover
all economic relators, the two specialized associations together
determine every pair of the general association (§7.7).

Apply this rule to either end of an association eligible for an explicit
predicate (§§2.3, 8.7). Respect ownership (§2.5.4), the precedence in
§2.7 and the built-in definition of `@instantiation` (§3.1.2). Resolve
the owner's ontology independently of any additional declarations in
importing ontologies or states.

For an end `e` owned by `C`, require all of the following.

1. A declared `complete` generalization set has general `C` and
   specifics `C₁, …, Cₙ`.
2. For each `Cᵢ`, select one end `eᵢ` declared on it that directly
   `redefines e`. Each qualifying selection constitutes a cover. An end
   that redefines `eᵢ` contributes to `eᵢ` instead, whose association can
   then contribute here in a later round.
3. Each contributing association has a definition. It can be explicit,
   elaborated from a ground, or supplied by a cover in an earlier round.
   A declaration of `specializes` or `subsets` alone cannot
   stand in for the equality in step 2.

Orient each association from the owner of the redefining end to its
values. For each receiver `x` in `C.instances`, compute

```text
x.e = union of x.eᵢ over all i for which Cᵢ(x)
```

In association terms this is the set union of the specializing
relations, with each pair restored to the general association's
source-to-target order. Compute one extension for both navigations.
Every contributed pair belongs to the general association by
specialization. Conversely, every receiver belongs to at least one
specific by completeness, and the redefinition there requires every
general value to occur among its specialized values.

Find covers in rounds, starting with the independently defined
associations. In each round use only definitions established before
that round. For each still undefined association combine all qualifying
covers found in that round into one union, counting each oriented pair
once. Repeat until no definition is added. This makes the result
independent of declaration order. Check every redefinition, including
those outside the selected covers. Attribute the elaboration to its
generalization sets and redefining ends.

Disjointness is optional. Where specifics overlap, compare each
applicable end with the full result for that receiver. Different sets
violate `redefines` even when their union satisfies the general bounds.
Report `redefinition-violated` with the differing values. An uncovered
receiver violates `complete` (§8.8). Neither violation authorizes
choosing a branch or filling the gap with a claim.

Without a qualifying cover, retain the ordinary interpretation if no
other definition applies (§2.11). Actual coverage in one state, matching
multiplicities and a mixture of asserted and defined branches supply
no elaboration.

## 3. Built-in ontological navigation

| Step | Receiver | Result |
|---|---|---|
| `x.types` | Individual or classifier | All classifiers instantiated by `x` |
| `T.instances` | Classifier | All entities instantiating `T` |
| `T.supertypes` | Classifier | All proper supertypes of `T` |
| `T.subtypes` | Classifier | All proper subtypes of `T` |

Each step takes the union over its receivers. With an implicit receiver,
`some instances` means `some self.instances`. A classifier name in value
position always denotes the classifier itself. Use `.instances` to get
its extension, even when an expression expects a set of individuals.

### 3.1 Instantiation

Write `I(x,T)` in the semantics for the single instantiation relation.
For a single entity `x`, the formulas `T(x)`, `x in T.instances` and
`T in x.types` all express `I(x,T)`. Include asserted memberships
and all memberships entailed by the axioms. If `x` instantiates `T` and
`T` specializes `U`, then `x` instantiates `U`. Instantiation itself is
nontransitive. Cecil instantiates `Lion` and `Lion` instantiates `Species`.
Neither fact makes Cecil a species.

Apply the [identity and joint classification rules](instances-extension.md#37-identity-and-joint-classification)
to the completed membership relation at every level. A common type
is found by specialization. Two classifiers instantiating the same
higher-order type do not thereby share a supertype.

The expression language requires no order numbers. Use the existing
[classifiesTypes](../packages/language/src/utils/nature-reasoning.ts)
test to establish that a classifier classifies only types. A `type` or a
classifier restricted to `of types` meets this test. Where the possible
natures include both individuals and types, retain that uncertainty.
An unrestricted non-sortal alone cannot establish that a receiver is a
classifier.

**Order.** Apply the same structural checks to ordinary, inherited
and computed memberships. Neither `of types` nor the absence of a
known order makes a type orderless.

**Orderlessness (deferred).** All requirements concerning explicitly
orderless types in this proposal await the
[structural extension](language-design.md#proposed-structural-extension-for-orderless-types).
Once available, hosts must preserve explicit orderlessness across
imports and expose it to the evaluator.

For example, consider a category restricted to types with the predicate
`iff self = self`. Its candidates include the category itself. Computing
the predicate reads only identity. It creates no definition dependency
on the category's extension, yet the result includes self-instantiation.
For an ordered category this is an order conflict. For an explicitly
orderless category self-instantiation alone is permissible. In either
case, retain all other checks on the resulting memberships.

**Power types.** A power type classifies its base and every specialization
of that base, including specializations supplied by a state. Apply this
rule before evaluating formulas that read those memberships. A power
type is a rigid non-sortal. Automatic membership alone triggers no
further [identity check](instances-extension.md#37-identity-and-joint-classification)
for an ontology or import declaration. A state-introduced type still
needs its own ultimate sortal. For a regular categorizer, specializing
the base alone entails no membership. If the base also has a power type, the
categorizer properly specializes it by [canonicality](language-design.md#type-identity-and-power-types). See the
[VehicleType example](instances-extension.md#34-when-a-state-may-introduce-a-type).

#### 3.1.1 Several `instanceOf` entries

Extend the existing single reference to a nonempty comma-separated list.

```tonto
enum Powertrain { combustion, hybrid, electric }

category CatalogType of types
type CarModel specializes CatalogType {
    powertrain: const Powertrain
}
category ProductType of types specializes CatalogType {
    listPrice: number
}
kind Car
subkind Corolla (instanceOf CarModel, ProductType) specializes Car
```

`Corolla.types` contains both classifiers and their shared supertype
`CatalogType`. `Corolla.powertrain` and
`Corolla.listPrice` navigate from the same classifier entity. The example
uses one ultimate sortal and one non-sortal. Listing several classifiers
does not waive disjointness or grant an entity two principles of identity.

Apply the [higher-order target check](../packages/language/src/validation/member-checks.ts)
and the [base specialization checks](../packages/language/src/validation/mlt-checks.ts)
to each entry. Preserve the distinction between proper specialization and
the inclusive `isPowerType` reading. An entry naming a defined type
entails its defining condition (§2.9). When specialization of another
entry already entails an entry, report `instance-of-redundant` and
offer its removal.

**A colon for `instanceOf`.** Accept `:` in place of `instanceOf`, both here
and after the name of an individual.

```tonto
subkind Corolla (: CarModel, ProductType) specializes Car
```

```tonto
individual Ana: Person
```

Both spellings mean the same and give the same diagnostics. Keep the
parentheses of a type. Without them, a reader could take what follows the colon
for what the type specializes. See
[REL-55](design-decisions/relational-language.md#rel-55-a-colon-binds-and-in-tests).

#### 3.1.2 Instantiation associations

An `@instantiation` association `R` from `B` to `H` has an implicit
exact definition. It restricts instantiation to the two endpoints.

```text
R(x,t)  ⇔  I(x,B) and I(t,H) and I(x,t)
```

For example, add this relation to §3.1.1.

```tonto
@instantiation relation Car [*] -- hasModel -- [1] (model) CarModel
```

For each car `c`, `c.model = c.types & CarModel.instances`. A
`hasModel(c, Corolla)` link entails `Corolla(c)` and the two endpoint
memberships. Conversely, a car that instantiates `Corolla` has the
`hasModel` link by virtue of `CarModel(Corolla)`. Two associations with
the same ordered endpoints have the same pairs, whatever their names.

Count distinct partners in the restriction in both directions. Here
`[1]` requires exactly one model per car. If `CorollaHybrid` specializes
`Corolla` and both instantiate `CarModel`, a car instantiating
`CorollaHybrid` has two models by specialization and violates the bound.
Selecting only the most specific model would hide the violation.
The existing base, categorization, partition and power type rules still
apply. Section 9.2 describes the two RDF representations of membership.

When a generalization set of B names H as its categorizer, each listed
specific necessarily instantiates H throughout its existence. Check the
[structural enumeration table](language-design.md#multiplicities-and-categorizers)
against a matching declaration from B to H. Without that declaration,
the set alone supplies neither an implicit `[1]` nor an exhaustive list
of H's instances. A set equality can [close the extension](instances-extension.md#36-closing-a-higher-order-extension)
where the structural commitments permit it. Exhaustion by the listed
specifics [makes H rigid](design-decisions/multi-level-modeling.md#mlt-17-rigidity-under-exhaustive-enumeration).

### 3.2 Specialization

For `Poodle specializes Dog` and `Dog specializes Animal`,
`Poodle.supertypes` contains both Dog and Animal. Conversely,
`Animal.subtypes` contains both Dog and Poodle. Writing the redundant
specialization of Poodle under Animal changes neither answer.

Use the same [semantic specialization](language-design.md#type-identity-and-power-types)
for navigation, inherited membership and power type reasoning. Write
`S(T,U)` for specialization including identity. For a single classifier T,

```text
U in T.supertypes  ⇔  T in U.subtypes  ⇔  S(T,U) and T != U
T.supertypes+ = T.supertypes       T.subtypes+ = T.subtypes
T.supertypes* = T.supertypes + {T}  T.subtypes* = T.subtypes + {T}
```

Include [canonical power type consequences](design-decisions/multi-level-modeling.md#mlt-12-canonical-power-types).
Suppose Car specializes Vehicle, with respective power types CarType
and VehicleType. If CarModel categorizes Car, `CarModel.supertypes`
includes both CarType and VehicleType even when neither specialization
is written. An invariant forcing extension inclusion alone generally
establishes no specialization.

**Current validator.** In this example, omitting both implied edges
triggers `powertype-hierarchy-mismatch` for CarType and
`categorizer-not-under-powertype` for CarModel. Write both edges
to check the example today. The proposed [conformance cases](#115-multi-level-modeling)
require the same semantic answers with either spelling.

To find the immediate supertypes of one classifier T, use
`T.supertypes - T.supertypes.supertypes`. The second path reaches
exactly those supertypes with an intervening classifier. The same
expression with `subtypes` finds immediate subtypes. The structural
API retains the author's declarations for editing and explanation.
See [MLT-19](design-decisions/multi-level-modeling.md#mlt-19-navigation-by-proper-specialization).

### 3.3 Name resolution and reserved words

Reserve `instances`, `types`, `supertypes` and `subtypes` as member names.
An end or attribute using one of them would be hidden. Report
`builtin-navigation-name-reused` and leave the choice of a new name to
the author. Classes, packages, relations, enumeration literals and
datatypes retain their existing naming rules. `types` already serves as
a nature keyword. Accept it also in navigation positions.

#### Keyword positions

The header keyword `axioms` remains usable as a name. The words below belong to the formats of axioms
and states. An ontology may already use any of them as a name, so an
axiom has to be able to refer to it.

| Word | Where it stands | An element of that name |
|---|---|---|
| `definition`, `invariant`, `conjecture`, `independence`, `context`, `let`, `individual` | Begin an axiom, a claim about the axioms or a declaration | Preserve the name after `.`, after `definition:`, and wherever a name is expected, as in `definition: invariant(x, y) iff …` (§2.5.2) |
| `axioms`, `state` | Begin a header, before a name (§2.5.2) | Preserve the name elsewhere, including a relation defined by `definition: axioms(x, y) iff …` |
| `unique`, `acyclic` | Begin the formula of an invariant or a claim, before a name (§2.10.1) | Preserve the name elsewhere, including an attribute defined by `definition: acyclic = …`. In an ontology, `unique` is a modifier like `const`, and only an end can have that name |
| `subsets`, `disjoint` | Compare two sets in an expression (§5.1) | After `.` |
| `sum`, `min`, `max` | Before a variable and its domain (§5.8) | Preserve the name elsewhere |
| `iff` | Introduces a type or relation predicate, or joins two formulas (§5.5) | After `.` |
| `self` | Begins an expression as a value | A relation in a head (§2.5.2), or a member after `.`. Reserve it for the receiver at a path head (§3.4) |
| `some`, `no`, `one`, `all`, `in`, `and`, `or`, `not`, `implies`, `else`, `true`, `false` (§5) | Only inside expressions | After `.` |

An operator word in
operator position takes its operator meaning. After `.` a word is a
name, so use `self.some` to reach an end named `some`.

### 3.4 Qualification and navigation share `.`

In existing declaration clauses, keep qualified references unchanged.
For example, `Person.graduatedIn` in `derivedFrom` identifies the relation
owned by `Person`. The same rule applies to `specializes`, `subsets`,
`redefines` and `inverseOf`.

Use the same dot in axioms. In a definition head,
resolve the entire name as a declaration reference. Qualify an
ambiguous relation by its source classifier and, if necessary, its
namespace. For an attribute, qualify the classifier in `context`
when needed and keep the attribute name bare. In `context Person`
an equation for `age` defines the age of each person. In a value
expression, `Person.age` navigates from the classifier entity.

In a navigation path, qualify a name through an import alias or a package
in scope through `use`, including a package alias. An enumeration can
qualify a literal (§5.4). Once a segment denotes a classifier or a value,
each subsequent step is navigation.

```tonto
shop.Customer                  // qualified name: the classifier Customer
shop.Customer.instances        // navigation from that classifier
core.Person.instances.employers
self.employers.departments
```

In §3.1.1, `Corolla.listPrice` is the price of the model itself.
`Corolla.instances` reaches the cars. Similarly, `Person.employers`
requires the classifier entity `Person` to have an `employers` member
through one of its own types. If only individual people have that end,
report `member-navigated-from-classifier` and offer
`Person.instances.employers`.

#### Resolving the first segment

Resolve a path head in this order.

1. `self`, a lexically bound variable or a visible auxiliary value (§6.4).
2. A namespace in scope.
3. An attribute, ordinary end or built-in end on the implicit `self`.
4. A literal of the enumeration expected at that position (§5.4).
5. A classifier, a named individual supplied by the instances extension,
   or an enumeration qualifier.

A bare name in a context therefore means the member whenever there is
one. Otherwise, adding an individual named `bike` to the ontology would
change what `bike.builtOn` means in `context Loan`. Warn with
`member-hides-declaration` when a member hides a classifier, individual,
enumeration or expected literal. Offer `self.` to confirm the member and,
where a package or enumeration qualifies the declaration, its qualified
name. The order concerns only the first name of a path. The type of a
binding always refers to a declaration. A predicate name refers to a
declaration, an auxiliary or a variable that denotes a classifier (§3.5).

For example, suppose a loan has a Boolean attribute `closed` and a
`status` whose enumeration `LoanStatus` has a literal `closed`. In
`context Loan`, `status = closed` compares the status with the Boolean.
Report `expression-type-mismatch` and offer `LoanStatus.closed`. A literal
comes before a classifier or an individual, since neither could be
a value of the enumeration. Where an instance of a class is expected, an
individual could be one, and comes before a literal below that class (§5.4.3).

A namespace comes before a member because it has no value of its own.
`core.Person` would otherwise change meaning with an end named `core`.
When a namespace hides a member, warn with `path-head-hides-member` and
offer the explicit `self.` form. See
[REL-28](design-decisions/relational-language.md#rel-28-a-bare-name-in-a-context-is-a-member-first).

**Members of a narrower type.** Look up a bare name on the declared type
of `self`. A membership test in the formula leaves the meaning of the name
unchanged. To use a member that the test makes available (§8.2.7), write
`self.` before it, as in this example with the vehicles of §8.2.1.

```tonto
context Vehicle {
    invariant: BatteryElectricVehicle(self) implies self.batteryCapacityKWh > 0
}
```

A bare `batteryCapacityKWh` gives `navigation-end-unresolved` here.
Offer the form with `self.`. If the test counted, adding it to one
operand could change what a name in the other operand denotes.

For later steps, look up the member on the receiver's static type.
Where a subclass declares an inherited name again, as in
`(members subsets Group.members)`, the nearest declaration is
meant, as in the ontology itself. For an attribute, this decides which type and
multiplicity the expression has. The values are the same (§2.12). Report `short-reference-ambiguous`
for unrelated inherited ends with the same name. This proposal adds no
syntax for qualifying such ends inside an expression.

### 3.5 Resolving a predicate

In an expression, parentheses after a name introduce arguments. Resolve
a bare auxiliary call in its lexical scope first (§6.4). Otherwise
resolve the whole predicate name before the opening parenthesis, then
check the arguments in the enclosing scope. The number of arguments
selects the kind of declaration.

- With one argument, resolve a classifier name such as `Person` or
  `shop.Customer`. A bound variable can also occupy this position
  when its static type guarantees that its value is a classifier.
  A variable never has the name of a visible classifier (§6.2), so the
  name has one reading.
- With two arguments, resolve a named relation using the same visibility
  and source-class qualification as a relation reference in `derivedFrom`.
  If several relations named `worksFor` are visible, write
  `Employee.worksFor(e, o)`, qualifying the class further when needed.
  The qualifier selects the declaration. It supplies neither argument.

Thus `Employee.worksFor(e, o)` applies a relation, while `e.employers`
navigates an end. Neither `e.worksFor(o)` nor `employers(e, o)` is a
shorthand for the relation. No implicit receiver is inserted.
Only classifier names and classifier-valued bound variables can act
as unary type predicates. A navigation such as `b.model` cannot serve
as the predicate in `b.model(x)`. Bind a classifier instead.

Resolve the name in the brackets of a [filter](#57-filters) in the same
way, as that of a predicate with one argument.

Keep the operator rules of §3.3. For example,
`some (employments + contracts)` tests for a nonempty set. Qualify a
relation whose bare name would be read as an operator, as in
`Employee.some(e, o)`.

## 4. Relational closure operators

Closure repeats one navigation step. For a set of starting entities `X`,
let `step(X)` be the union of their targets. Apply it zero times to get
`X`, once to get `X.r`, twice to get `X.r.r`, and so on.

| Expression | Number of steps | Result when `self` has no parent |
|---|---|---|
| `self.parent+` | One or more | Empty set |
| `self.parent*` | Zero or more | Singleton containing `self` |

Take the union of results at the indicated lengths. A cycle can return
the starting entity even for `+`. In `A → B → A`, both closures from
`A` return `{A, B}`. Proper specialization is acyclic. From one
classifier, only `*` includes that classifier along either direction
of specialization.

### 4.1 Binding

In `self.parent+.organization`, follow `parent` one or more times,
then collect the organizations of all reached entities. In
`self.employers.departments.children*`, include the departments
themselves and all descendants along `children`. `parent+` abbreviates
`self.parent+` where `self` is available.

Closure applies only to the immediately preceding step. A
[filter](#57-filters) is not a step. `parent+[Retired]` follows every
parent and then keeps the retired ones, while `parent[Retired]+` is a
syntax error. To repeat a composed or filtered path, define a relation
for the path and apply closure to its named end. Prefix `^` is absent from the proposal.

### 4.2 Ordinary ends

For `r` from `A` to `B`, a target must be a legal receiver of that same
step. This holds when `B` is `A` or specializes `A` and the step resolves
to the same relation. A common supertype alone is insufficient. For
`r+` the results have type `B`. For `r*` the result type must also admit
the starting entities. Reject nonrepeatable ends and attributes with
`closure-not-repeatable`.

### 4.3 Ontological ends

`supertypes` and `subtypes` are already transitive (§3.2). Adding
`+` to either leaves the result unchanged. By contrast, `x.types+` follows
one or more instantiation steps. In §3.1, Cecil reaches `Species` by this
path without instantiating it. `T.instances+` follows the inverse links.
A branch ends when it reaches an individual. This special traversal rule
does not authorize `p.instances` when `p` is statically an individual.
Preserve all possible result kinds when checking subsequent steps.
With an allowed instantiation cycle, `T.types+` and `T.instances+`
can both contain `T`. Use the finite traversal in §9.3 in either
direction. A return path of length greater than one does not by
itself imply `T(T)`.

## 5. Expression language

### 5.1 Values and sets

A value expression yields a set of entities or datatype values. A
formula yields a truth value. A classifier name, individual name, bound
quantifier variable, scalar literal or `self` used as a value yields a
singleton. A set literal can have any finite size (§5.4.1).
Navigation from an empty set yields an empty set. No special null
value participates in a set.

**Value equality.** Two representations of the same value of a Tonto
datatype contribute one element to a set. For example, `1`, `1.0` and
`01` denote one number. The strings `"1"` and `"01"` are distinct. Two
addresses with the same street and city are one address (§5.4.2).
Apply the declared datatype's equality after type checking. There is
no implicit conversion between a string and a number.

Use this rule throughout the language, including `=`, `!=`, inclusion,
set operations, cardinality, multiplicity checks and attribute
definitions. For instance, a claimed total of `11.0` agrees with a
computed total of `11`. Entities retain their identity. Two distinct
height qualities with the same numeric value still count as two
qualities (§2.7.4).

**Exact numbers.** Interpret `number` as rational. Read finite decimals
exactly and perform arithmetic without intermediate rounding. For
example, `(1 / 3) * 3 = 1` holds. Division by zero still yields the
empty set. Use the same rules for facts, definitions and
queries, including same-type temporal comparisons (§5.4) and the
set-valued reading of ordered attributes (§2.4).

Track a static upper bound for every value expression. Singletons and
`#E` have bound one. Arithmetic has bound one but may yield nothing.
Compose a path starting with the bound of its receiver (§8.4.1).
Use an unbounded upper estimate when no finite one is known. Observing
one value in a particular population cannot justify a static bound.

| Operator | Operands | Meaning |
|---|---|---|
| `C(x)`, `R(x, y)` | One or two single-valued arguments | Instantiation or relation membership (§5.6) |
| `=`, `!=` | Two sets of compatible types | Set equality and inequality |
| `in` | A single value and a set of compatible types | `x in F`: x is an element of `F`. False when `x` is absent |
| `subsets` | Two sets of compatible types | `E subsets F`: every element of `E` is in `F` |
| `disjoint` | Two sets of compatible types | `E disjoint F`: no element of `E` is in `F`, as in `no (E & F)` |
| `some E`, `no E`, `one E` | Any set | `E` is non-empty, is empty, or has exactly one element |
| `#E` | Any set | The number of distinct elements, including zero for the empty set |
| `<`, `<=`, `>`, `>=` | Two values of the same ordered type (`number`, `date`, `time` or `datetime`), each with upper bound at most one | Ordering. False when either operand is empty |
| Prefix `-` | One `number` with upper bound at most one | Negation. Empty for an absent value |
| Infix `+`, `-`, `*`, `/` | `number` values, each with upper bound at most one | Arithmetic. The result is empty when either operand is empty, and when dividing by zero |
| `+` | Two entity sets or two sets of values of one non-numeric datatype | Union |
| `-` | Two sets of compatible types, other than numbers | Difference |
| `&` | Two sets of compatible types, including numbers | Intersection |
| `E else F` | Two entity sets or two sets of values of one datatype, including numbers | `E` if it has any value, otherwise `F` |

These results are defined for every operand, so a state can be evaluated
even when it lacks a mandatory value. In an axiom, an operation on single
values also needs each of them to be present. The checker rejects an
operand that may be absent (§8.4.3).

Select the operation by element type before checking multiplicity.
For numbers, binary `+` and `-` always mean arithmetic. Numeric union
and difference have no spelling. Changing a numeric multiplicity to
`[*]` makes an arithmetic operand invalid. For strings, even two
singletons give a set under `+`. The following equation also works
when a person has several addresses of each kind.

```tonto
kind Person {
    personalEmails: string [*]
    professionalEmails: string [*]
    emails: string [*]
}
```

```tonto
context Person {
    definition: emails = personalEmails + professionalEmails
}
```

An address present in both sets occurs once in `emails`. For navigation
from entity sets, use the [typing rules in §8.2.2](#822-typing-set-expressions).
Report `expression-type-mismatch` for
incompatible operand kinds and `operand-may-be-multivalued` for an
arithmetic or ordering operand that may have more than one value.
The numeric domain and precision remain open (§13).

**Compatible types.** A comparison asks whether two sets have values in
common, and so do `&` and difference. Where the declarations already
exclude that, the question makes no sense.

```tonto
context Employment {
    invariant: employee != employer
}
```

No person is an organization, so this invariant would hold whatever the
domain is like. Report `expression-type-mismatch`. Two datatypes are
compatible if they are the same, if one specializes the other, or if they
have a common specialization. For entities, compare the types guaranteed
for the elements of each set (§8.2). Two types are incompatible

- if they take their identity from different ultimate sortals, as `Person`
  and `Organization` do, or
- if they have no ontological nature in common, as with a category
  `Agent of functional-complexes` and an event.

An individual is also incompatible with a classifier, as in `p = Person`.
The operands are incompatible if every alternative on one side is
incompatible with every alternative on the other. A category that covers both kinds
is compatible with each of them, `{}` is compatible with every set, and
`p in {p, o}` is accepted for a person `p` and an organization `o`.

A `disjoint` generalization set does not make its specifics incompatible.
`Adult.instances disjoint Minor.instances` asks whether two definitions
keep to it.

A test of membership asks the same question. Apply the rule to the
argument of `C(x)`, to `C in x.types`, to both arguments of `R(x, y)` and
to the filter `E[C]`. An entity given by name is an exception. The query
`Person(Acme)` is false if Acme is an organization, because what Acme
instantiates is a fact that one can ask about. Its level remains
an error (§5.6). Unions, defaults and set literals only collect values, so
they accept entities of any types. See
[REL-41](design-decisions/relational-language.md#rel-41-operands-with-nothing-in-common).

**Boolean context.** A `boolean` value expression with upper bound at
most one satisfies a formula precisely when its result contains `true`.
An absent value therefore fails this test, and also fails equality with
`false` in a query. Where `closed` is optional, write `closed else false`,
`some closed and closed = true`, or `true in closed`. A formula used to
define a Boolean attribute supplies its truth value. A direct value
expression preserves absence. For example,
`definition: late = some d: dueDate | d < paidOn` yields false when
`dueDate` is absent. Copying an absent optional Boolean attribute
directly yields the empty set.

**Absence.** Suppose `a` and `b` are optional numbers (`[0..1]`) and
`closed` is an optional Boolean, all absent. Evaluation yields the
results below; in axioms, the checker enforces presence as in §8.4.3.

| Expression | Value when absent | In axioms (§8.4.3) |
|---|---|---|
| `a = 3`, `closed = true`, `closed = false` | False | Error (`operand-may-be-absent`) |
| `a != 0`, `not (closed = true)` | True | Error (`operand-may-be-absent`) |
| `a = b` (both absent) | True | Error (`operand-may-be-absent`) |
| `a != b` (both absent) | False | Error (`operand-may-be-absent`) |
| `a = {}` / `a != {}` | True / False | Allowed (explicit set test) |
| `a < b` / `not (a < b)` | False / True | Error (`operand-may-be-absent`) |
| `a in F` | False | Error (`operand-may-be-absent`) |
| `a subsets F` | True | Allowed in invariants; warns in definitions (`inclusion-holds-when-empty`) |
| `a disjoint F`, `F disjoint a` | True | The same |
| `closed` (Boolean context) | False | Error (`operand-may-be-absent`) |
| `a + b` | Empty set | Error (`operand-may-be-absent`) |
| `#a` | Singleton `0` | Allowed |
| `one a` | False | Allowed |
| `a else 0` | `0` | Allowed |

Queries warn with `operand-may-be-absent` where an axiom errors and
still evaluate using the table above. See
[REL-40](design-decisions/relational-language.md#rel-40-symmetric-presence-for-equality-strict-else-and-empty-inclusion).

**Membership, inclusion and disjointness.** `in` asks whether one entity or value belongs to a
set. `subsets` and `disjoint` compare two sets.

```tonto
o in e.employers
Corolla in CarModel.instances
staff subsets hospital.employees
Corolla.instances subsets Car.instances
staff disjoint patient
```

The second formula says that Corolla is a car model, so it concerns
instantiation. The fourth says that every Corolla is a car, which follows when
Corolla specializes Car. `subsets` has the same sense as in the declaration of an
end, such as `(leadSurgeon subsets staff)`.

The left side of `in` must be a single value (§8.4.3). If it can have
several, report `operand-may-be-multivalued`. `pets in Dog.instances` could
mean that all pets are dogs or that some pet is. Write
`pets subsets Dog.instances` or `some pets[Dog]` (§5.7). A set
literal on the left, as in `{Corolla} in CarModel.instances`, is an
`expression-type-mismatch`. See
[REL-31](design-decisions/relational-language.md#rel-31-membership-and-inclusion).

`x not in E` means `not (x in E)`. It has the same requirements on its
operands and gives the same guarantees with true and false exchanged
(§8.2.7).

```tonto
context CareProvider {
    invariant: self not in supervisor+
}
```

The last formula, in the context of a surgical case, says that nobody is both
on the staff and the patient of that case. A nurse can still be the patient in
another case. A `disjoint genset` of the ontology would say that no care provider
is ever a patient. For several sets, write a comparison for each pair. For
two sets that do share an element, write `some (a & b)`. See
[REL-59](design-decisions/relational-language.md#rel-59-disjoint-compares-two-sets).

Two ends of the same instance of which one subsets the other share every
value of the narrower one, so `lead disjoint staff` only holds without a
lead surgeon. Warn with `disjoint-ends-related`, and offer `no lead`.

There is no `not subsets`. A reader could take it to say that the sets
have nothing in common. Write `a disjoint b` for that, and
`not (a subsets b)` when some element of `a` is missing from `b`. Nor is there
a `not disjoint`. See [REL-34](design-decisions/relational-language.md#rel-34-not-in).

**Comparing absent values.** Read `<=` as a comparison of two values. When both are absent, `a = b`
holds and `a <= b` does not. When only `a` is absent, `a != 5` and
`not (a = 5)` hold. A query shows these results with a warning. An axiom
has to settle the case first, for example with `some a and` (§8.4.3).

**Defaults.** `E else F` gives the values of `E`, or those of `F` when `E`
is empty.

```tonto
kind Order {
    subtotal: number
    shippingCost: number [0..1]
    total: number
}
```

```tonto
context Order {
    definition: total = subtotal + (shippingCost else 0)
}
```

`else` has no precedence relative to other operators. Put the whole
expression in parentheses when it is an operand. In `subtotal +
shippingCost else 0`, a reader could take 0 as the default of the sum. The
same goes for `#` and prefix `-`. Write `-(shippingCost else 0)` rather
than `-shippingCost else 0`, and `a else (-1)` rather than `a else -1`.
A chain `a else b else c` takes the first that has a value. Both operands
are value expressions. A formula is never absent. With Boolean values
the default can be a whole condition, as in `invariant: closed else false`.

The right side of `implies` or `iff` is an operand too. Without
parentheses, `late implies waived else onTime` is a syntax error. A reader
could take `onTime` as the condition for a loan that is not late. Write
`late implies (waived else onTime)` if `waived` is optional and `onTime`
is its default. For the two cases, write
`(late implies waived) and (not late implies onTime)`.

A default is a claim about the domain. It is right for a shipping cost
if no cost means that shipping was free. It is wrong if the cost
is still to be determined. See
[REL-30](design-decisions/relational-language.md#rel-30-a-default-for-an-absent-value).

**Exactly one.** `one E` means `#E = 1`. It counts distinct values, so
several paths to one value count once and an absent value counts for
nothing. For example, `one items.sterilizationCycle` says that the items
on a surgical tray share a sterilization cycle. If the cycle were
optional, a tray with one known cycle and an item without any would
also satisfy it. Add `all i: items | some i.sterilizationCycle` to
exclude that case.

`some` means at least one. Use `#E` for every other count, as in
`#loans <= 1` or `#legs = 4`. Where every instance has exactly one value
for an end or attribute, write the multiplicity `[1]`. Other checks and
both exports read multiplicities. Report `one-restates-multiplicity`
for an invariant that consists of `one e`, where `e` is an end or
attribute that the same classifier declares. See
[REL-19](design-decisions/relational-language.md#rel-19-exactly-one).

### 5.2 Operators and precedence

The table runs from highest to lowest precedence.

| Level | Operators | Associativity |
|---|---|---|
| 1 | Primary expressions including scalar and set literals, `self`, names, predicate and auxiliary calls, `( … )` and comprehensions `{ x: T \| … }` | |
| 2 | Navigation `.`, postfix closure `+` `*`, filter `[P]` | left |
| 3 | `#`, unary `-` | prefix, right to left |
| 4 | `*`, `/` (arithmetic) | left |
| 5 | `&` | left |
| 6 | `+`, `-` (arithmetic, or union and difference) | left |
| 7 | `=`, `!=`, `<`, `<=`, `>`, `>=`, `in`, `not in`, `subsets`, `disjoint` | none |
| 8 | `not`, `some E`, `no E`, `one E` | prefix |
| 9 | `and` | left |
| 10 | `or` | left |
| 11 | `implies` | right |
| 12 | `iff` | none |
| 13 | `all`, `some`, `no` or `one` with bindings, as in `x: T \| F` or `x, y: E \| F`, and `let` with its use, as in `let x = E \| F`, `let p iff C \| F` or `let p(y: T) iff C \| F` | the body extends as far right as possible |

A name followed by `:`, `in` or `,` after `some`, `no` or `one` begins a
binding. Otherwise the word tests a set. Thus `some x: E` and `some x in E`
without a bar are syntax errors. Write `some (x & E)` to test for a common element.

A bar belongs to the innermost quantifier or `let` that still lacks one.
Thus `let busy iff some l: loans | some l.dueOn | busy` first closes the
quantifier and then the `let`.

A quantifier or local `let` can be the last operand of any connective
and can follow `not`, without parentheses.

```tonto
some loans and all l: loans | some l.dueOn
not some l: loans, d: l.dueOn | d < l.startedOn
```

Its body takes everything to its right. `A and some x: T | B or C` means
`A and (some x: T | (B or C))`. Parenthesize the quantifier when another
operand follows it, as in `(some x: T | B) or C`. The formatter keeps
parentheses that an author writes around a quantifier.

`sum`, `min` and `max` with bindings (§5.8) can stand wherever `#` can. Their body extends up
to the next operator of level 7 or below, so `sum i: items | i.price <= limit` compares the sum.

Postfix closure binds tighter than infix union, so `parent+ + relatedUnits` means `(parent+) + relatedUnits`.

### 5.3 Postfix and infix `+` and `*`

Spacing tells the two apart. `+` or `*` is a **closure** when it directly
follows the name of a step and no operand directly follows it. In every
other position it is **infix** and needs an operand on each side.

```tonto
context OrganizationalUnit {
    definition: ancestorCount = #parent+
    definition: childCount = #children
    definition: related = parent+ + children
}
```

The first `+` is attached to `parent` and followed by a line break, so it
repeats that step and the equation ends there. In the third equation the
second `+` has a space before it and forms a union.

| Written | Read as |
|---|---|
| `parent+.organization` | Closure, then navigation |
| `parent+ + relatedUnits` | Closure, then union |
| `parent* = ancestorsOrSelf` | Closure, then comparison |
| `parent+ - x` | Closure, then difference |
| `parent + relatedUnits`, `parent+relatedUnits` | Union |
| `parent + (relatedUnits)`, `parent+(relatedUnits)` | Union with a parenthesized operand |
| `parent+` before another axiom | Closure. The next axiom is separate |
| `units * 2`, `units*2` | Multiplication |
| `a + -b`, `a * (-b)` | Addition or multiplication with a negated operand |
| `temperature >= -273.15` | Comparison with a negated number |
| `parent+ relatedUnits` | Syntax error. Offer `parent + relatedUnits` |
| `parent +` with no operand | Syntax error. Offer `parent+` |

An operand begins with a name, a literal, `(`, `{`, `#` or `-`. A line
break or a comment counts as space. After anything other than a name,
such as `)` or a number, the operator is always infix. The formatter
writes a closure against its step and puts a space on each side of an
infix operator.

Tonto identifiers already make spacing significant. An identifier can
contain `-`, `/` and `#` after its [initial character](../packages/language/src/grammar/lexical.langium).
Thus `a-b` and `a/b` can each be a single name. Write `a - b` and `a / b`
for the operations. At a token boundary `//` starts a comment. Keep
`<…>` import locations distinct from ordering comparisons.

**Where an axiom ends.** With the operators settled, an axiom ends where
the next token cannot continue its expression. Every axiom begins with a
name or a keyword, so no separator is needed.

- **Braces.** In an operand position, an opening binding and `|` mark a
  comprehension. Other braces there enclose a set literal. After a
  complete expression a brace is a syntax error. Thus `some
  parent + {}` tests a union with the empty set, and `some parent+ {}`
  is rejected.
- **Parentheses and brackets.** Directly after a name, `(` begins the
  arguments of a predicate (§5.6). A bracket after an expression is
  always a filter (§5.7).
- **Facts.** A fact can begin with a value, as in `"Ana" in p.nicknames`.
  One that begins with a minus sign would continue the expression before
  it. Write such a fact before the axioms, or in the body of the
  individual.

Closure applies only to a relation step. Report `units+` on an attribute
as `closure-not-repeatable`. If an operand follows after a space, as in
`units+ 2`, offer the infix spacing instead.

### 5.4 Literals

- Numbers consist of digits with an optional decimal point followed by
  digits, as in `18` or `2.5`. Keep `1..3` in a multiplicity distinct
  from a decimal.
- Strings use Tonto's existing single or double quotes. The delimiter
  cannot occur inside the string. The current terminal defines no escapes.
- Boolean literals are `true` and `false`.
- An enumeration may qualify a literal, as in `Powertrain.electric`.
  A bare literal such as `electric` needs an expected enumeration from
  the other operand of `=`, `!=` or `in`, or from the attribute being
  defined. A class with enumerations below it is enough if only one of them
  has the literal (§5.4.3). Use the qualified form to disambiguate.

Temporal literals pair a type name with a quoted ISO 8601 value of
that type. Recognize these words as literal prefixes only before a
string. Validate the calendar date and clock fields. Each comparison
below uses two values of the same temporal type.

```tonto
foundationDate >= date "1822-09-07"
openingTime < time "14:30:00"
arrival >= datetime "2026-01-01T14:30:00Z"
```

Use equality and ordering within the same temporal type. There are no
implicit conversions between temporal types. Use the ordinary set rules
for sets of dates, times or datetimes. Temporal arithmetic, including a
duration obtained by subtracting two instants, is deferred (§13).

The value of a datatype that the ontology declares has the notation of
§5.4.2.

#### 5.4.1 Set literals

Write `{}` for the empty set and enclose a comma-separated list of
values in braces to enumerate a set. A comprehension selects members
from a domain. A literal lists the values directly.

```tonto
{MountainBike, RoadBike}.instances
{p, q} subsets Person.instances
{p.birthDate, q.birthDate}
{1, 1.0, 2}
p.loans = {}
```

The first expression collects the instances of the two classifiers.
The second tests whether both values are people. In the third,
an absent date contributes nothing and a shared date occurs once.
The set of numbers has cardinality two (§5.1). The last formula is
equivalent to `no p.loans`.

- Evaluate each entry as a value expression with static upper bound
  at most one. An empty result contributes no element. Reject a
  potentially multivalued entry with `operand-may-be-multivalued`. Use
  set operations to combine collections. There are no sets of sets.
- An entry cannot be a formula. `{a = b}` is a syntax error, since a
  comprehension already begins with `{x: E` or `{x in E`. Report `expression-type-mismatch` for
  `{Person(p)}` and for a formula in parentheses.
- Retain every possible entity type as for union (§8.2). Datatype
  entries must have compatible types. Propagate an expected element
  type to the entries, including enumeration literals. Reject mixtures
  of entities and datatype values. Numeric literals are permitted
  independently of the arithmetic meaning of `+`.
- Order and repetition have no effect. Compare entities by identity
  and datatype values by §5.1. A safe static upper bound is the sum
  of the entry bounds. Check every entry for reads and dependencies,
  even if several yield the same value.
- `{}` has bound zero. Infer its element type from context when needed.
  `#{}` is zero, `no {}` is true and `{} = {}` is true without choosing
  an element type. Report `expression-type-mismatch` if a member or
  overloaded operation requires a type the context cannot supply.

These rules apply in both entry grammars and in the
[facts about instances](instances-extension.md#4-facts). A set literal
alone makes no assertion of completeness. The choice between inclusion
and equality determines what the author asserts.

#### 5.4.2 Values of a datatype

```tonto
datatype CPF
datatype Address {
    street: const string [0..1]
    city: const string
}
datatype ForeignAddress specializes Address {
    country: const string
}
kind Person {
    cpf: const CPF [0..1]
    home: Address [0..1]
}
relation Person (residents) [*] -- livesAt -- [*] (addresses) Address
```

A value of `Address` is written with the name of the datatype and its
attributes, and a value of `CPF`, which declares none, with a text.

```tonto
context Person {
    invariant: some home implies home.city != "Vitória"
    invariant: some cpf and cpf = CPF "529.982.247-25" implies some home
    invariant: Address { street = "Rua Sete", city = "Vitória" } not in addresses
}
```

- Two values are the same if they have the same datatype and the same
  value of each attribute. The order in which the attributes are written
  is irrelevant.
- Give each attribute at most once. A comma between two of them is
  optional. Several values of one attribute go in braces. Check the types and multiplicities
  as for the attributes of an entity. An omitted attribute has no value,
  so omitting `city` gives `multiplicity-violated`.
- In an expression, any value expression can follow the `=`, as in
  `Address { city = birthplace.name }`. If it may be absent, a mandatory
  attribute gives `operand-may-be-absent`, and if it may have several
  values, one with a maximum of one gives `operand-may-be-multivalued`.
- For an `ordered` attribute, the braces give the sequence, including
  repetitions. The order belongs to the value, so `{"a", "b"}` and
  `{"b", "a"}` make two values. Reject any other expression that may have
  several values with `ordered-attribute-definition`, since it gives a set.
- A path goes on from a value to its attributes, and to the named ends of
  relations at its datatype, as in `home.city` and `home.residents`.
- `ForeignAddress { … }` is a value of `Address` too. Test the datatype
  with `ForeignAddress(home)` or select with `addresses[ForeignAddress]`.
- A datatype that specializes a built-in one has the literals of that one.
  With `datatype Email specializes string`, write `mail = "a@x.org"`.
- Keep the text on the line of the name. A string on the next line begins
  another fact.

A datatype that has attributes and also specializes a built-in datatype
has no notation for its values ([§13](#13-open-questions)). Such an
ontology can still be evaluated as long as nothing writes one.

Where the values of one declaration are among those of another, both need
values that are written alike. An end that subsets another, a relation that
specializes another and an attribute declared again are refused with
`unsupported-datatype` if one side has individuals and the other numbers,
as with an `abstractum` and a datatype that specializes both it and `number`. See
[REL-46](design-decisions/relational-language.md#rel-46-the-values-of-a-datatype-carry-its-name).

#### 5.4.3 Values that are instances of a class

An enumeration or a datatype can specialize a class of abstract
individuals. Its literals or values are then instances of that class.

```tonto
abstractum Grade { remark: const string [0..1] }
enum LetterGrade specializes Grade { A, B, C, F }
enum PassFail specializes Grade { Passed, F }
datatype PointGrade specializes Grade { points: const number }
kind Exam {
    [*] -- gradedWith -- [0..1] (grade) Grade
    [*] -- lettered -- [0..1] (letter subsets grade) LetterGrade
}
```

- The literals exist in every state. No fact introduces them, and the
  enumeration has no other instance. `individual Merit: LetterGrade` gives
  `expected-classifier`.
- Write one with its enumeration, as in `grade = LetterGrade.A`. `grade = A`
  is enough if one enumeration below `Grade` has the literal. `F` could be
  that of either, so `grade = F` gives `unresolved-reference` with both. An individual
  of the class with the same name comes first.
- Write a value with its datatype, as in `grade = PointGrade { points = 8 }`.
- The class may have individuals of its own, such as
  `individual Incomplete: Grade`.
- An enumeration and a datatype are tested for and selected like
  subtypes, as in `LetterGrade(grade)` and `grade[PointGrade].points`. Two that share no
  value exclude each other, so `letter[PassFail]` can have none and is an error.
- An end typed by one of them can subset or redefine an end typed by the class.
- A literal has the attributes and ends of the class. Facts give them, as in
  `LetterGrade.A.remark = "excellent"`, also in a document of axioms, since
  nothing about an abstract individual changes. The attributes of a value are part of it, so
  write `PointGrade { points = 5, remark = "just" }`.
- A literal or a value can be an instance of another subtype of the class too, such as
  `subkind PassingGrade specializes Grade`. A fact says so, as in `PassingGrade(LetterGrade.A)` or
  `PassingGrade(PointGrade { points = 9 })`, or an end typed by the subtype.
- If a datatype is below a class, its instances cannot be listed. Reject
  `Grade.instances`, `all g: Grade | …`, `context Grade` and a definition of
  a subtype of `Grade` with `binding-over-datatype`, and offer the path to
  those that something has, such as `Exam.instances.grade`. `LetterGrade.instances` stays available.
- A datatype that also specializes a built-in one has the values of that
  one, which are no individuals. With `datatype Weight specializes Quantity, number`, `3` is
  written where a `Weight` is expected. Where a `Quantity` is expected, it gives
  `expression-type-mismatch`.

See [REL-62](design-decisions/relational-language.md#rel-62-literals-and-values-are-instances-of-the-class-above-them).

### 5.5 Core grammar

The grammar below parses expressions before checking their result kinds.
Use `expression` for `formula` and `setExpr` in §2.5, then enforce the
expected kind. `condition` admits `defaulted` only for optional Boolean
value expressions in Boolean context (such as `closed else false`), not
for formulas. This lets parentheses group either a set or a predicate.

```ebnf
expression    ::= biconditional | defaulted
condition     ::= implication | defaulted
defaulted     ::= path ("else" path)+
localLet      ::= auxiliary "|" expression
quantified    ::= ("all" | "some" | "no" | "one") domain ("," domain)* "|" expression
domain        ::= name ("," name)* (":" | "in") sum
binding       ::= name ":" qualifiedName
biconditional ::= implication ("iff" implication)?
implication   ::= disjunction ("implies" implication)?
disjunction   ::= conjunction ("or" conjunction)*
conjunction   ::= negation ("and" negation)*
negation      ::= "not" negation | localLet | quantified
                | ("some" | "no" | "one") sum | comparison
comparison    ::= sum (compOp sum)?
compOp        ::= "=" | "!=" | "<" | "<=" | ">" | ">=" | "not"? "in"
                | "subsets" | "disjoint"
sum           ::= intersection (("+" | "-") intersection)*
intersection  ::= product ("&" product)*
product       ::= prefix (("*" | "/") prefix)*
prefix        ::= ("#" | "-") prefix | aggregate | path
aggregate     ::= ("sum" | "min" | "max") domain ("," domain)* "|" sum
path          ::= (primary | head closure?) ("." member closure? | filter)*
filter        ::= "[" predicateName "]"
closure       ::= "+" | "*"
primary       ::= literal | value | "self" | "(" expression ")" | comprehension | setLiteral | application
application   ::= predicateName "(" expression ("," expression)* ")"
predicateName ::= head ("." member)*
comprehension ::= "{" name (":" | "in") sum "|" expression "}"
setLiteral    ::= "{" (entry ("," entry)*)? "}"
entry         ::= sum | defaulted
literal       ::= number | string | "true" | "false" | temporal
temporal      ::= ("date" | "time" | "datetime") string
value         ::= qualifiedName (string | "{" (attributeValue (","? attributeValue)*)? "}")
attributeValue ::= name "=" expression
```

`name` and `qualifiedName` use Tonto's name rules. `head` and `member`
admit names in the positions specified by §3.3, including `types`.
After finding where the axiom ends (§5.3), recognize a name
followed by an argument list as an application (§3.5)
before consuming its segments as navigation. At the top level,
two untyped names in parentheses followed by `iff` bind the participants
of a relation.
After `definition:`, a bare attribute or end name followed by `=` begins an
equation (§2.5). Elsewhere `=` is equality. Check call arity after
resolution. Structural predicates take one or two arguments. An auxiliary
takes exactly its declared parameters. Resolve enumeration
literals as names. Spacing distinguishes postfix
and infix operators (§5.3). A closure on a head is legal only if that head
resolves to a navigation step on the implicit receiver. The body of a
quantifier or local `let` extends as far right as possible (§5.2).
The `sum` of a domain is a type if it is no more than the name of one after a
colon (§6).

**Biconditional.** `P iff Q` holds when P and Q are both true or both
false. Its operands are formulas. Compare sets with `=`. For example,
a hotel booking has a cancellation date exactly when it is canceled.

```tonto
context Booking {
    invariant canceledOnSomeDay: canceled iff some canceledOn
}
```

`iff` binds more loosely than `implies`, so `A implies B iff C` means
`(A implies B) iff C`. A chain `A iff B iff C` is a syntax error. Readers
could take it to mean that all three agree, whereas either grouping
also holds when just one of them is true. The `iff` of a definition or
an auxiliary counts as the first of a chain. To define a type or relation
by a biconditional, parenthesize it, as in `definition: T iff (A(self) iff B(self))`.
A biconditional in the body of a binding needs no parentheses.

An invariant with `iff` defines nothing. The one above compares the
stated value of `canceled` with the stated date. To compute the
value instead, write `definition: canceled = some canceledOn` (§2.4). See
[REL-21](design-decisions/relational-language.md#rel-21-biconditional-formulas).

### 5.6 Predicate application

A predicate application is a formula. For arguments denoting single
entities, its truth conditions are

| Formula | Holds exactly when |
|---|---|
| `C(x)` | The entity denoted by `x` instantiates `C` |
| `R(x, y)` | The ordered pair denoted by `x` and `y` belongs to the extension of `R` |

The type of each argument must be compatible with `C`, or with the type at
the corresponding end of `R` (§5.1).

For example, `BirthInBrazil(birth)` asks whether this birth was in
Brazil. `worksFor(e, o)` says that this employee works for this
organization. With the ends from §2.3 and both arguments present,
the latter is equivalent to both `o in e.employers` and
`e in o.employees`. It remains writable even if neither end has a name.

Higher-order instantiation uses the same notation. In §3.1.1,
`CarModel(Corolla)` holds. For a car `c`, `Corolla(c)` concerns that
car's model. Together those statements do not entail `CarModel(c)`.
A variable bound to a classifier can be used in the same way. For
example, `some t: CarModel | t(c)` asks whether the car instantiates
any of the models.

**Single-valued arguments.** Each argument is a value expression with
static upper bound at most one, and the checker requires it to be present
(§8.4.3). If an argument is empty all the same, as in a query, the
application is false. In particular, when `x` is absent, `C(x)` is false, and so is
`x in C.instances`. Absence here concerns
an interpretation. Missing information in a partial description still
has the meaning given in §1.2.

**Collections.** An argument that may contain several values requires
an explicit choice of quantifier. Suppose `graduations` can contain
several events and `GraduationInBrazil` specializes `Graduation`.

```tonto
some g: graduations | GraduationInBrazil(g)
all g: graduations | GraduationInBrazil(g)
```

The first formula requires at least one graduation in Brazil. The second
requires every graduation of the enclosing person to have been in Brazil
and holds even if the person never graduated. Writing
`GraduationInBrazil(graduations)` would leave that choice implicit and
is an error.

### 5.7 Filters

`E[P]` selects the values of `E` that satisfy `P`. It means
`{ x: E | P(x) }` (§6).

```tonto
pets[Dog]
ownerships[RegisteredOwnership].vehicle[Car]
```

The first expression gives the dogs among someone's pets. The second
follows the registered ownerships and keeps the cars they reach. Read a
path with filters from left to right, one step or selection at a time.

The brackets hold the name of a predicate with one argument.

| Name | Example | What is selected |
|---|---|---|
| A classifier | `pets[Dog]` | The instances of `Dog`, as in `pets & Dog.instances` |
| A variable or parameter that denotes a classifier | `bikes[s]` in `some s: BikeStyle \| #bikes[s] > 1` | The instances of that classifier |
| An auxiliary with one parameter and `iff` (§6.4) | `loans[openEnded]` | The values for which `openEnded` holds |

For example, an auxiliary can select the loans without a due date.

```tonto
let openEnded(l: Loan) iff no l.dueOn

definition: OpenEndedBorrower iff some loans[openEnded]
```

Each value of `E` must be a legal argument of `P`. Apply the checks of
§5.6 and, for an auxiliary, of §6.4. A name that takes another number of
arguments gives `auxiliary-arity-mismatch` or `predicate-unresolved`.
Filters can follow one another, as in `pets[Dog][Vaccinated]`.

**What is known about the result.** Every selected value satisfies `P`.
A later step can use the members of the classifier in the brackets, or
whatever an auxiliary's condition guarantees (§8.2.3). The result keeps
the maximum of `E` and has a minimum of zero (§8.4.1).
`some pet[Dog]` says that there is a pet and that it is a dog, so it
also shows that `pet` is present (§8.4.3).

**Other conditions.** Brackets take a name, so `loans[no dueOn]` is a
syntax error. A bare name in a formula belongs to `self`, and here a
reader would expect it to belong to the loan. Write
`{ l: loans | no l.dueOn }`, or name the condition with `let`. See
[REL-33](design-decisions/relational-language.md#rel-33-filters-in-brackets).

### 5.8 Sums, least and greatest values

`sum`, `min` and `max` calculate one value from several. They bind variables as a
quantifier does (§6), and take the value after the bar for each combination.

```tonto
context Order {
    definition: total = sum i: items | i.units * i.product.price
    definition: weight = sum i: items, p: i.product.parts | p.weight
    invariant withinBudget: (sum i: items | i.price) <= (budget else 1000)
    invariant similar: (max i: items | i.price) - (min i: items | i.price) <= 50
}
```

- **Every combination counts.** Two items with the price 4 add 8. The set
  `items.price` has the 4 once, which is why the variable ranges over the items.
- **Nothing to add.** A sum of nothing is 0. There is no least and no greatest value of
  nothing, so `min` and `max` may be absent if every domain may be empty. Test first, as in
  `some items and (max i: items | i.price) < 50`, or give a default, as in
  `((max i: items | i.price) else 0)`.
- **What is taken.** `sum` adds numbers. `min` and `max` also compare dates, times and
  datetimes. The body is a single value that is always present. If it may be absent or be
  several values, another variable takes those there are, as in
  `sum i: items, d: i.discount | d`. For an absent number, `(i.discount else 0)` gives the same sum.
- **Where it ends.** The body goes on up to a comparison, a connective or a closing
  parenthesis. `sum i: items | i.price + 1` adds 1 for each item, and
  `(sum i: items | i.price) + 1` adds it once.
- **A mean** is the sum divided by the number, as in `(sum i: items | i.price) / #items`, where there is an item.

The three words are names wherever no variable follows, so an ontology can have
an attribute `max`.

A variable over a set of values takes equal ones once. That is right for
`sum g: grades | g` with a set of grades, and rarely for `sum p: items.price | p`. Warn with
`sum-of-equal-values` if the path to the values begins at several things, and offer
`sum x: items | x.price`. Give the same warning for an `ordered` attribute, which can list a value twice
but is a set in an expression (§2.4). See
[REL-63](design-decisions/relational-language.md#rel-63-a-sum-takes-one-number-for-each-thing).

## 6. Typed comprehension and quantification

A binding gives a variable one of two domains.

| Binding | Domain |
|---|---|
| `x: T` | `T.instances` for a classifier, or the declared literals of an enumeration. Reject built-in and user-defined datatypes, and a classifier above one (§5.4.3), with `binding-over-datatype` |
| `x: E` | The distinct values of the set expression `E`, which may be entities, classifiers or datatype values |

Both bindings are available in every form.

**Which of the two.** What follows the colon is a type if it is the name of a
classifier, an enumeration or a datatype, qualified or not, and nothing more.
Any other expression gives its values, and so does a name in parentheses. If an end or an auxiliary has the same
name as a type, the type is meant. Write `self.Color` for the
values at an end `Color`. If a variable or `self` stands for a type `t`, `x: t`
is an error, since `t` is one entity. Offer `x: t.instances`.

**`in` for a colon.** Accept `x in E` as another spelling of `x: E`. It always
takes `E` as an expression, so `x in T` for a type `T` is an error,
and its repair writes the colon. Write a binding with a colon, and keep `in` for
testing whether something is a member (§5.1).

```tonto
all b: order.items | b.price >= 0
all p: Person | p in team.members
```

See [REL-55](design-decisions/relational-language.md#rel-55-a-colon-binds-and-in-tests).

| Form | Result | Empty domain |
|---|---|---|
| `{ x: T \| F }`, `{ x: E \| F }` | Set of domain members satisfying `F` | Empty set |
| `all x: T \| F`, `all x: E \| F` | Every member satisfies `F` | True |
| `some x: T \| F`, `some x: E \| F` | At least one member satisfies `F` | False |
| `no x: T \| F`, `no x: E \| F` | No member satisfies `F` | True |
| `one x: T \| F`, `one x: E \| F` | Exactly one member satisfies `F` | False |

**Binding over a path.** Use `x: E` to range over what a path reaches.

```tonto
all l: loans | some l.dueOn
some a: staff | Anesthetist(a) and a != leadSurgeon
all s: scores | s >= 0
```

The first formula concerns the loans of the enclosing borrower. The
second asks for an anesthetist on the staff other than the lead surgeon.
The third reads a numeric attribute with several values. A type could not
stand there, since there are infinitely many numbers.

If every value of `E` instantiates `T`, `some x: E | F` agrees with
`some x: T | x in E and F`, and `all x: E | F` with
`all x: T | x in E implies F`. The path form keeps the author from
writing `and` under `all`, which would require every instance of `T` to
belong to `E`. In a history the two can differ. A path can reach
an entity that has left `T.instances` (§9.6), and only `x: E` ranges
over it. See [REL-20](design-decisions/relational-language.md#rel-20-binding-over-a-path).

**Several variables.** A quantifier can bind several variables.
Variables listed before one domain share it. Commas also separate
domains. A comprehension binds one variable, since it returns a set of
values.

```tonto
all a, b: staff | a != b implies a.licenseNumber != b.licenseNumber
some s: Surgeon, c: SurgicalCase | s in c.staff
all s: staff, boss: s.supervisor | boss in staff
```

`all`, `some` and `no` with several variables abbreviate nested forms.
`some x: T, y: U | F` means `some x: T | some y: U | F`, and likewise
for `all`. `no x: T, y: U | F` means `not some x: T, y: U | F`. A
domain can use the variables to its left, as `s.supervisor` does above. Two
variables can denote the same entity. Write `a != b` to exclude that
case. Under `all`, the exclusion belongs in an antecedent, as the first
formula does. A bare `a != b` there is false for every member paired
with itself. See
[REL-27](design-decisions/relational-language.md#rel-27-several-variables-and-fewer-parentheses).

**The diagonal.** `all a, b: staff | F`, `no a, b: staff | F` and
`one a, b: staff | F` test the pair `(x, x)`. The comma form reads as
two members. `some` needs no hint: nested `some` has the same diagonal.

Hint with `quantifier-includes-diagonal` when the variables share a
domain and the combinations being tested still include `(x, x)`. They
share a domain when several names stand before one domain, when two
domains resolve to the same expression (`a: staff, b: staff`), or
when both name the same classifier (`a, b: Surgeon`). Do not compare
two different expressions. `s: Surgeon, c: SurgicalCase` is not this
hint. More than two names on one domain are the same hint.

Do not offer a bare `a != b` under `all`. It makes the quantifier false
whenever the domain is nonempty. Offer `a != b implies (F)` and the
reading that keeps the self-pairs. Apply neither. For `no`, offer
`a != b and (F)` and the same choice. The parentheses keep a following
`or`, `implies` or `iff` inside the exclusion. For `one`, offer no edit:
`(x, x)` counts as a combination, and excluding it does not produce an
unordered pair.

Suppress the hint when `a = b` alone decides the body, whatever the rest
of it says: when it makes the body true under `all`, or false under `no`
and `one`. The pair `(x, x)` then changes nothing. Read this off the
connectives, taking `a = b` for true and any other atomic formula for
unknown. So `a != b implies F` needs no hint under `all`, and neither do
the uniqueness axiom `a.badge = b.badge implies a = b` and `a = b or F`.
Under `no` and `one`, `a != b and F` needs none. With more than two names
on one domain, this must hold of every two of them. A top-level `a != b`
under `all` does not suppress the hint, since `(x, x)` makes it false. Do
not search for an equivalent formula.

When `one` binds two variables from the same domain and the body already
excludes `(x, x)`, hint with `one-counts-ordered-pairs` if the remainder
is unchanged by exchanging the two names. Unchanged means the exchanged
formula differs only by the order of operands of `=` and `!=` and by the
order of top-level `and` conjuncts. `one a, b: staff | a != b` is the
case with an empty remainder: it is never true, because the exchange is
a second combination. If the remainder distinguishes order, do not guess
and do not hint. Offer no edit. See
[REL-39](design-decisions/relational-language.md#rel-39-the-diagonal-of-a-comma-form).

**Exactly one.** `one x: T | F` means `#{ x: T | F } = 1`. For example,
no two care providers have the same license number.

```tonto
context CareProvider {
    invariant ownLicense: one p: CareProvider | p.licenseNumber = licenseNumber
}
```

The provider itself is the one match. If the number were optional, two
providers without one would match each other, since both sets are empty.
The checker requires a value on both sides (§8.4.3), so write
`some licenseNumber implies one p: CareProvider | some p.licenseNumber and
p.licenseNumber = licenseNumber` in that case. The short form
`unique licenseNumber` leaves out absent values by itself (§2.10.1).

Nested bindings count one variable at a time. The first formula below
says that exactly one surgeon has exactly one case. It holds even if
other surgeons have two. The second says that exactly one case has a
surgeon on its staff.

```tonto
one s: Surgeon | one c: SurgicalCase | s in c.staff
one c: SurgicalCase | some s: Surgeon | s in c.staff
```

Neither says that there is exactly one pair of a surgeon and a case.
For that, bind both variables with a single `one`, which counts the
combinations that satisfy the body.

```tonto
one s: Surgeon, c: SurgicalCase | s in c.staff
```

Combinations are ordered. `one a, b: staff | a != b` is never true,
because exchanging `a` and `b` always gives a second one. That is
`one-counts-ordered-pairs`, not a count of unordered pairs.

### 6.1 Scope

```tonto
{ p: Person | p.birthDate != birthDate }
```

Within this predicate, `p.birthDate` belongs to the candidate person.
The unqualified `birthDate` belongs to the enclosing `self`. Binding a
variable never changes `self` or introduces one at package level.
In `x: E`, resolve `E` in the enclosing scope and with the variables
of any domains to its left. The variable `x` is not visible in `E`.
Report `binding-name-conflict` if one quantifier binds a name twice.

### 6.2 Typing

Relation participants follow the same rules for variable names and
scope. Their domains come from the association ends (§2.5). Both are
in scope throughout the predicate, including nested quantifiers.

The variable is fresh within the enclosing bindings. It cannot reuse a
namespace in scope or the name of a visible classifier. In
`some Truck: Vehicle | Truck(t)`, `Truck` could be the variable or the
type. Report `parameter-names-declaration`. The same holds for the
parameters of an auxiliary (§6.4). See
[REL-36](design-decisions/relational-language.md#rel-36-a-variable-cannot-take-the-name-of-a-type).
The scope of a variable is the body of the comprehension or quantifier.
Its declared type is `T`. For `x: E` it has the type and all
classifications known for the elements of `E` (§8.2.2), and upper bound
one. Report `expression-type-mismatch` if `E` is a formula. Check the body
as a formula. Report ambiguous references with the competing declarations.
The result of a comprehension can carry
[additional classifications](#823-typing-comprehension-results). Within a
conjunction,
[positive membership tests](#824-refinement-within-a-conjunction) can also
justify navigation in other conjuncts. An implication can
[refine either operand](#825-refinement-through-implication). A negated
membership test can
[refine other disjuncts](#826-refinement-within-a-disjunction). For
compound formulas, use the
[guarantees of each truth value](#827-composing-typing-guarantees).

### 6.3 Higher-order comprehension

```tonto
{ t: CarModel | some t.instances }
```

This returns the car models that have at least one instance. Each `t`
is a classifier, so `t.powertrain` reads the model's own attribute and
`t.instances` reaches its cars.

### 6.4 Auxiliary definitions with `let`

An auxiliary gives a reusable name to an expression. It adds no term to
the ontology. It has no stereotype, independent extension, population
assertions or exported IRI. A host can eliminate it by substituting its
body with the original bindings preserved.

```ebnf
auxiliary     ::= "let" name parameters? ("=" setExpr | "iff" condition)
parameters    ::= "(" binding ("," binding)* ")"
```

Use `=` for a value, including a set, and `iff` for a formula. Use a
bare name for a binding without parameters and a call for a
parameterized binding. Each parameter names its type because there is
no structural declaration from which to infer it. These parameters
bind arguments, without enumerating a domain, so an expression cannot take the
place of the type (`expected-classifier`). The type may be a
classifier, enumeration or datatype. Section 6's restriction on
quantification over datatypes applies only to enumeration of a domain.

**Local.** The bar separates the auxiliary from the expression that
uses it. The latter determines the result kind of the whole `let`.
For example, the tutorial compares the styles borrowed by two borrowers.

```tonto
definition: sharesStyleWith(p, q) iff
    let common = p.bikes.style & q.bikes.style |
        p != q and some common
```

**Reusable.** The following is an alternative definition of the same
relation. The first auxiliary yields a set of classifiers. The second
tests a pair. Both remain local to this document.

```tonto
let stylesOf(p: Borrower) = p.bikes.style

let haveCommonStyle(p: Borrower, q: Borrower) iff
    some (stylesOf(p) & stylesOf(q))

definition: sharesStyleWith(p, q) iff p != q and haveCommonStyle(p, q)
```

**Scope.** Collect declarations in each scope before checking bodies.
Resolve references lexically, irrespective of declaration order.

| Placement | Visibility and receiver |
|---|---|
| Top level | The same axiomatization document, including its contexts. No implicit receiver. Never exported by `use` or `import` |
| Inside `context T` | That block only. May read the enclosing `self` where available |
| `let … \| E` inside an expression | Only `E`, including nested expressions. May read enclosing bindings |
| Parameters | The auxiliary's defining expression only |

Each binding has a distinct name in its scope. No parameter, local variable or
auxiliary may shadow an enclosing binding. Keep the names of namespaces
and classifiers available (§6.2). Reject an auxiliary that would hide a
visible structural name in the same lookup position. Reusing `p` in two
independent definitions is legal. A second context for the same classifier
cannot see auxiliaries in the first.

```tonto
context Borrower {
    let borrowedStyles = bikes.style
    definition: styleCount = #borrowedStyles
}
```

Here `borrowedStyles` depends on `self` and is local to the block.
An end equation in that block can use it. A top-level relation
predicate can pass a participant to the document's `stylesOf(p)` instead.
Taking a binding into a different expression must never capture a
same-named variable or change which entity `self` denotes.

**Checking and expansion.** Check parameter types, argument counts
and bodies even when a binding is unused. An argument is a value
expression of the declared type with static upper bound at most one.
An empty argument is substituted as an empty set. For example,
`let absent(p: Person) iff no p` applied to an empty optional end
returns true. This is substitution, so the empty-argument rule for
structural predicates (§5.6) is applied only to actual predicate tests
in the expanded body.

Check the expanded meaning at every use, preserving the result type,
[typing guarantees](#827-composing-typing-guarantees), cardinality,
reads, source locations and dependencies. In particular,
an auxiliary cannot conceal a mutable read from a rigid definition or
a read outside a comparative ground. Check auxiliary cycles before
expansion (§8.3).

## 7. Examples

### 7.1 Different birth dates

```tonto
kind Person {
    @begin birthDate: const date

    @comparative [*] -- bornOnDifferentDateFrom -- [*] (bornOnOtherDates) Person
}
```

```tonto
definition: bornOnDifferentDateFrom(a, b) iff
    a.birthDate != b.birthDate
```

Two people are related exactly when their birth dates differ. The
relation is symmetric and irreflexive. If Ana and Bo have the same birth date
and Cy was born on a different date, Ana and Cy are related, as are Cy
and Bo, yet Ana and Bo are unrelated. Transitivity therefore fails.

The comparison reads an attribute directly, so it has no named aspect
ground (§2.7.4). Symmetry makes the named forward end sufficient.

### 7.2 Ancestors

```tonto
kind OrganizationalUnit {
    @componenthood (parent) [0..1] <>-- contains -- [*] (children) OrganizationalUnit

    (descendants) [*] -- hasAncestor -- [*] (ancestors) OrganizationalUnit
}
```

```tonto
definition: hasAncestor(unit, ancestor) iff
    ancestor in unit.parent+
```

The diamond marks the parent as the whole. The whole end's `[0..1]`
permits a root and rules out multiple parents. The part end's `[*]`
permits leaves.

The defined relation reaches every ancestor. Leave it unstereotyped
because functional parthood need not be transitive. The diamond already
excludes a unit that is its own ancestor (§9.5).

Here `ancestor` denotes a singleton, so `in` tests whether that unit is
reachable from `unit`. The same pairs determine the inverse end
`descendants`.

### 7.3 Ancestors including self

Use `self.parent*` to include the unit itself. For a root, this gives
a singleton where `self.parent+` gives the empty set.

### 7.4 Higher-order membership by a property of the classifier

```tonto
enum Powertrain { combustion, hybrid, electric }

kind Car
type CarModel {
    powertrain: const Powertrain
}
@instantiation relation Car [*] -- hasModel -- [1] (model) CarModel
subkind Corolla (instanceOf CarModel) specializes Car

subkind ElectricCarModel specializes CarModel
```

```tonto
definition: ElectricCarModel iff powertrain = electric
```

Suppose `Corolla.powertrain` is `hybrid`. Then `Corolla` belongs to
`CarModel` and falls outside `ElectricCarModel`. A model with powertrain
`electric` belongs to both, even before its first car exists. A constant
powertrain makes this a rigid distinction.

For Cardelli's power type, use `isPowerType`. It includes the base itself.
`Person in supertypes` selects only proper specializations. Using `*`
includes `Person` too, but a predicate can still see only its candidates.

### 7.5 Higher-order membership based on instances

```tonto
kind Car
type CarModel
@instantiation relation Car [*] -- hasModel -- [1] (model) CarModel

role PopulatedCarModel specializes CarModel
```

```tonto
definition: PopulatedCarModel iff some instances
```

A car model belongs to `PopulatedCarModel` exactly when at least one car of that model exists.

- **Candidates.** They are the instances of `CarModel` (§2.2).
- **Stereotype.** The predicate reads instantiation, which is about other entities, so it is relational and the classifier is a `role` (§8.7). The predicate states the relational condition, so `role-without-relator` does not apply.
- **Change over time.** Membership varies from one instant to another: a model whose last car is scrapped stops being populated.
- **Dependencies.** Evaluating the predicate requires the extension of each possible car model, including any model with its own definition (§8.3).

### 7.6 Defining Worker

```tonto
kind Person
kind Organization

role Worker specializes Person

relator Employment {
    @mediation (employments) [*] -- [1] (const employee) Worker
    @mediation (employments) [*] -- [1] (const employer) Organization
}

relator ServiceContract {
    @mediation (contracts) [*] -- [1] (const contractor) Worker
    @mediation (contracts) [*] -- [1] (const client) Organization
}

@material relation Worker (employees) [*] -- isEmployedBy -- [*] (employers) Organization
    derivedFrom Employment
```

```tonto
definition: Worker iff some (employments + contracts)
```

Here the employment and contract ends belong to `Worker`. The two
mediations already entail the sufficient condition in §1. The
definition also requires every worker to have at least one of the two relationships. Each
multiplicity constrains one mediation alone, so `[1..*]` on both would
require both. With `[*]` on each, a contractor can be a worker with
no employer.

With a mediation to Employee and `[1..*]` at its relator end (§2.7.1),
the employees are exactly the people reached at that endpoint.
An ordinary employment link establishes membership (§2.8). The bound
rules out a claimed employee with no employment in a complete state.
Neither step needs an explicit `iff`. See the
[review of structural entailments](structural-entailments.md) for
the same argument with several relations and its limits.

### 7.7 The parties to an economic agreement

[Run this example](examples/exchange/README.md) · [State and expected results](instances-extension.md#61-the-partners-to-an-exchange)

In this exchange a commitment and its matching claim form a position
pair. Each agreement consists of two such pairs. Each pair and the
agreement itself mediate exactly two distinct people.

```tonto
ontology exchange axioms exchange

kind Person
role AgreementPartner specializes Person

category Position of extrinsic-modes {
    @characterization (positionsHeld) [*] -- [1] (const bearer) AgreementPartner
    @externalDependence (positionsOwedTo) [*] -- [1] (const counterparty) AgreementPartner
}

extrinsicMode Commitment specializes Position
extrinsicMode Claim specializes Position

category EconomicRelator of relators {
    @mediation (mediatedBy) [1..*] -- mediates -- [2] (const partners) AgreementPartner
}

relator EconomicPositionPair specializes EconomicRelator {
    (const) [1] <>-- [1] (const commitment) Commitment
    (const) [1] <>-- [1] (const claim) Claim

    @mediation [*] -- mediatesInPair -- [2] (const pairPartners redefines partners)
        AgreementPartner specializes mediates
}

relator EconomicAgreement specializes EconomicRelator {
    (const) [1] <>-- [2] (const pairs) EconomicPositionPair

    @mediation [*] -- mediatesInAgreement -- [2] (const agreementPartners redefines partners)
        AgreementPartner specializes mediates
}

disjoint complete genset EconomicRelators {
    general EconomicRelator
    specifics EconomicPositionPair, EconomicAgreement
}
```

The axioms define the role and the two mediations.

```tonto
axioms partners of exchange

definition: AgreementPartner iff some (positionsHeld + positionsOwedTo)

definition: mediatesInPair(pair, partner) iff
    partner in (pair.commitment.bearer + pair.commitment.counterparty
              + pair.claim.bearer + pair.claim.counterparty)

definition: mediatesInAgreement(agreement, partner) iff
    partner in agreement.pairs.pairPartners

context EconomicPositionPair {
    invariant mirrored: claim.bearer = commitment.counterparty
        and claim.counterparty = commitment.bearer
}
```

The inverse ends `positionsHeld` and `positionsOwedTo` read asserted
characterizations and external dependences. They establish the partners
from the people in the state (§2.8). Compute `mediatesInPair` over those
partners, then `mediatesInAgreement` using the specific `pairPartners`
end.

The predicate defines the whole association (§2.6). For example,
`mediatesInAgreement(sale, Ana)` puts Ana in `sale.agreementPartners`
and counts the sale toward Ana's `[*]` end. That end is unnamed.
The general association supplies the name `mediatedBy` and includes
both the agreement and its position pairs (§2.13).

```text
mediates = mediatesInPair ∪ mediatesInAgreement
```

**Try omitting the role definition.** Remove `definition: AgreementPartner iff …`.
Every bearer and counterparty must be a partner. Conversely, each
partner must occur in `mediatedBy` by `[1..*]`. Every such link comes
from the union above, and both paths lead back to a bearer or
counterparty. The definition of the role is therefore redundant. Keeping it in
this example lets us compare two explicit definitions.

**Alternative role definition.** Replace only the definition of the role
with

```tonto
definition: AgreementPartner iff some mediatedBy
```

Every path from a pair to a partner ends at `bearer` or `counterparty`.
Both ordinary ends require an `AgreementPartner`. Following `pairs`
first preserves that same person. Thus §8.3.1 lets us find the people
reached through the positions, establish their role and then compute
both mediations and their union. For example, the delivery commitment
requires Ana to be a partner before any claim about `mediates` is read.

Reading `agreement.pairs.partners` instead of `agreement.pairs.pairPartners`
would still depend on the general relation being computed. Resolving the participant
domain cannot break that separate cycle.
See the [exchange state](instances-extension.md#61-the-partners-to-an-exchange)
for a population requiring no mediation assertions.

### 7.8 Who ran in a relay

[Run the standalone relay and the simulator history](examples/relay/README.md)

A four-leg relay admits repeat runners in this example. Each leg has
one runner. Exactly those who ran a leg count as runners in the relay.

```tonto
kind Person
event Leg
event Relay {
    @structural (const) [1] <>-- [4] (const legs) Leg
}

@participation relation Person (const runner) [1] -- ran -- [*] (addOnly legsRun) Leg
@participation relation Person (const runners) [1..4] -- ranIn -- [*] (addOnly relaysRun) Relay

historicalRole RelayRunner specializes Person derivedFrom Person.ranIn
```

```tonto
definition: ranIn(p, r) iff p in r.legs.runner
```

The person is the source of each participation. If Ana runs two legs,
Bo one and Cy one, the relay has three runners. The historical role
uses the resulting participation just as it would an asserted one.
Another participant, such as an official, need not be a runner.

Replace the Relay declaration as follows and add a subkind. Keep both
participations.

```tonto
event Relay {
    @structural (const) [1] <>-- [4] (const legs) Leg
    runnerCount: const number
}
subkind FourRunnerRelay specializes Relay
```

Keep the definition of `ranIn` above and add these axioms.

```tonto
definition: FourRunnerRelay iff #runners = 4

context Relay {
    definition: runnerCount = #runners
    invariant severalRunners: #runners > 1
}
```

In a history, the first completed leg has a runner. The occurring
relay is still outside `Relay.instances`. At completion with four
different runners, the count starts at four, the invariant holds
and the relay instantiates FourRunnerRelay. With Ana running twice
in the original example the count starts at three. The invariant
still holds. See the [history cases](temporal-integration.md#acceptance-cases-for-histories).

## 8. Static analysis

### 8.1 Name resolution

Resolve references to declarations before analyzing dependencies.
Collect all contributions for the ontology, retaining each document's
lexical scopes. Resolve a definition's head before its body. Apply
§2.5.4 to the resolved identity. Keep
the relation identity and direction of every navigation step. Preserve
the original source location of a generated step (§2.7). Apply §3.4 to
paths, §3.5 to predicate names and §6.1 to lexical scope.

### 8.2 Type checking

Use the named target or context member to infer the complete signature
from its declaration (§2.5).
For a relation predicate, resolve both endpoint types before
checking the predicate as a formula. A set such as
`e.employments.employer` alone is ill-typed
here. `o in e.employments.employer` is a formula about the pair.
Reject `self` and implicit member navigation in this context.

For an application, check the argument count, value types and static
upper bounds. A type predicate can test a more specific classification
than the one already known. For example, `Employee(p)` is meaningful
for `p: Person`, just as `BirthInBrazil(birth)` is meaningful for a
`Birth`. Reject incompatible kinds, such as a number supplied to
`Person` or an individual supplied to a type that classifies only types.
For a relation, check each argument against the corresponding endpoint
in declaration order. Reject a formula in an argument position. A
predicate application itself has no navigable members or set cardinality.

For each expression, determine whether it is a formula or a value. For a
value, track possible element types, whether they are individuals,
classifiers or datatype values, and an upper bound on the set size.
Check all possible alternatives when navigating a union. For example,
`employments + contracts` may contain two different kinds of relators.
`some` accepts the union even though only an employment has an `employer`.

**A navigable type and a current classification.** Track separately which
declaration supplies the members of a value and which classifications the
expression guarantees at the selected state. An ordinary current link
requires current endpoint membership. A settled participation requires
qualification during the event. Preserve that distinction through inverse
ends, paths, filters, unions, local bindings and auxiliary expansion.

In [the relay](#78-who-ran-in-a-relay), `r.runners` supplies identities
on which `relaysRun` is a legal navigation. The path
`r.runners.relaysRun` can still traverse Ana's settled links after her
death. A variable bound by `p: r.runners` can denote Ana, whereas one
bound by `p: Person` then cannot. The test `Person(p)` is meaningful in
the former binding. In particular, this invariant can fail.

```tonto
context Relay {
    invariant allRunnersAlive: all p: runners | Person(p)
}
```

Do not simplify that test to true or discard the invariant as redundant
in a history. The bound on `r.runners` counts the entire settled set.
An ordinary required attribute of a current person gives no lower bound
for an absent runner's current values. Carry only bounds whose owner
and applicability are established. An explicit current membership
test can supply that evidence. Apply the same rule to endpoint inference,
contradictions, impossible types, redundancy, generated examples and
translations. A conclusion requiring standalone assumptions must say so.

**Two steps through `instances`.** In the [CarModel example](language-design.md#a-higher-order-type-without-a-base),
the first step reaches models. The second reaches cars. For a variable
`t: CarModel`, the declaration of CarModel establishes that t is a
classifier. Categorization establishes that each instance of t is a Car.

| Expression | Static guarantee |
|---|---|
| `CarModel.instances.modelName` | The receiver of `modelName` is a CarModel. The result contains strings. |
| `CarModel.instances.instances.vin` | The receiver of `vin` is a Car. The result contains strings. |
| `CarModel.instances.vin` | Reject. The models themselves have no such member. |

For a categorizer H of B, each instance of H properly specializes B.
For the power type of B, B itself also qualifies. In either case
`H.instances.instances subsets B.instances` holds. Carry this guarantee
through specialization of H. A positive lower bound at H on an
`@instantiation` from B also establishes the reverse inclusion for H.
That coverage need not hold for a specialization of H.

Remove the association in the example. `t.instances` remains legal,
as does `CarModel.instances.instances`. Without another ground for
the base, reject the subsequent `.vin` step. Even if every known model
specializes Car today, a later state could introduce a model outside
that hierarchy. Retain whatever restrictions the declarations do
establish. An unknown base assigns no numerical order.

Check the form of each axiom in §1, the operand requirements in §5 and
the binding rules in §6. Keep endpoint and cardinality obligations
that require actual population data for §9.5.

#### 8.2.1 Inheriting several bases

A manufacturer offers diesel trucks, electric buses and electric
trucks. Truck models and battery-electric models classify vehicles
along different dimensions.

```tonto
kind Vehicle
subkind Truck specializes Vehicle {
    ratedPayloadKg: const number
}
subkind BatteryElectricVehicle specializes Vehicle {
    batteryCapacityKWh: number
}

type VehicleModel
subkind TruckModel specializes VehicleModel
subkind BatteryElectricModel specializes VehicleModel
subkind ElectricTruckModel specializes TruckModel, BatteryElectricModel

@instantiation relation Vehicle [*] -- hasModel -- [*] VehicleModel
@instantiation relation Truck [*] -- hasTruckModel -- [*] TruckModel
@instantiation relation BatteryElectricVehicle [*] -- hasElectricModel -- [*] BatteryElectricModel
```

Take `m: ElectricTruckModel`. Since m instantiates TruckModel, it
properly specializes Truck. Since it also instantiates BatteryElectricModel,
it properly specializes BatteryElectricVehicle. Every vehicle of model
m therefore satisfies both classifications.

| Expression | Static result |
|---|---|
| `m.instances` | Every element is both a Truck and a BatteryElectricVehicle |
| `m.instances.ratedPayloadKg` | Numbers, through Truck |
| `m.instances.batteryCapacityKWh` | Numbers, through BatteryElectricVehicle |
| `m.ratedPayloadKg` | Reject. Payload is a property of the truck |

Keep all applicable base guarantees together as an intersection in
the type checker. Apply this rule to declared and inherited guarantees,
even when no model or vehicle has been introduced. No additional
syntax or named lower-level type is required. Resolve members against
all guaranteed classifications. Two paths to one declaration agree.
Unrelated declarations of the same name remain ambiguous (§3.4).

Compare `(TruckModel.instances + BatteryElectricModel.instances).instances`.
This union can reach a diesel truck or an electric bus. Neither
attribute is available across all alternatives. The population in
one state cannot strengthen that static guarantee.

The common bases constrain the result by inclusion. They do not
require every battery-electric truck to instantiate a model in
`ElectricTruckModel.instances`. See [MLT-21](design-decisions/multi-level-modeling.md#mlt-21-inheriting-several-bases).

#### 8.2.2 Typing set expressions

Omit ElectricTruckModel from §8.2.1. We can still ask for the battery
capacities of trucks whose model belongs to both classifications.

```tonto
(TruckModel.instances & BatteryElectricModel.instances).instances.batteryCapacityKWh
```

Every model selected by `&` is both a truck model and a battery-electric
model. Its vehicles therefore have both `batteryCapacityKWh` and
`ratedPayloadKg`. Apply the following rules to entity sets after
checking operand compatibility (§5.1).

| Expression | What is known about each element | Member lookup |
|---|---|---|
| `A + B` | It can come from either operand | Check the step for every alternative |
| `A & B` | It belongs to both operands | Combine the guarantees of both sides. A member supplied by either is available, subject to the ordinary ambiguity rules |
| `A - B` | It comes from A | Keep A's guarantees. Removing elements supplies no additional member |
| `A[P]` | It comes from A and satisfies P | As for `{ x: A \| P(x) }` (§8.2.3). For a classifier `C`, as for `A & C.instances` |
| `A else B` | It can come from either operand | As for `A + B` |

Carry the result through subsequent steps, including `instances`.
Apply the rules recursively. For example, intersecting a union with
a third set adds the third set's guarantees to each alternative.
A repeated path to the same member still identifies one declaration.

Restoring the declaration of ElectricTruckModel gives
`ElectricTruckModel.instances subsets (TruckModel.instances & BatteryElectricModel.instances)`.
The converse needs an additional axiom. Neither the expression nor
the inferred intersection declares a classifier or supplies membership
in a named subtype. See [REL-10](design-decisions/relational-language.md#rel-10-typing-set-expressions).

#### 8.2.3 Typing comprehension results

The query in §8.2.2 can also be written as a comprehension.

```tonto
{ m: TruckModel | BatteryElectricModel(m) }.instances.batteryCapacityKWh
```

`TruckModel.instances[BatteryElectricModel]` selects the same models (§5.7).
Every selected model instantiates both TruckModel and BatteryElectricModel.
The same two classifications hold if we also require the model to
have at least one vehicle.

```tonto
{ m: TruckModel | some m.instances and BatteryElectricModel(m) }
```

For `{ x: T | F }`, start with T and add the classifications guaranteed
for x when F is true (§8.2.7). For a named classifier C, each of these
tests on the bound variable x establishes C when true.

- `C(x)`
- `x in C.instances`
- `C in x.types`

For `{ x: E | F }`, start with the guarantees of `E` (§8.2.2) and
add those of F in the same way.

Resolve names first. The three tests express the same membership
because x denotes one entity (§3.1). Combine all such guarantees as
for intersection (§8.2.2), even when the result is empty. Other
conjuncts still filter the result. A test on a different variable
or on a navigation from x supplies no classification of x.

For a disjunction, retain only guarantees shared by the alternatives.
For example,
`BatteryElectricModel(m) or some m.instances` admits a diesel model
with vehicles. Keep the original binding domain, predicate and
definition dependencies. This rule governs navigation from the
result. See [REL-11](design-decisions/relational-language.md#rel-11-positive-membership-tests-in-comprehensions).

#### 8.2.4 Refinement within a conjunction

Using the vehicles in §8.2.1, select battery-electric trucks with
more than 400 kWh of battery capacity. Both orders are well typed.

```tonto
{ v: Truck | BatteryElectricVehicle(v) and v.batteryCapacityKWh > 400 }
{ v: Truck | v.batteryCapacityKWh > 400 and BatteryElectricVehicle(v) }
```

Check each conjunct with the guarantees that follow when all the
other conjuncts are true (§8.2.7). Combine those guarantees with
the enclosing context for each variable. Reordering or regrouping
`and` leaves the result unchanged.

In both queries `v` ranges over Truck. The test on `v` makes the
battery attribute available in the comparison. A test on another
truck cannot justify that read. Neither can a test in just one branch
of an `or`. Preserve all membership checks and definition dependencies.
See [REL-12](design-decisions/relational-language.md#rel-12-order-independent-refinement-in-conjunctions).

#### 8.2.5 Refinement through implication

Using §8.2.1, ask whether every battery-electric truck has a positive
battery capacity.

```tonto
all v: Truck |
    BatteryElectricVehicle(v) implies v.batteryCapacityKWh > 0
```

In `P implies Q`, extend the enclosing context separately for each
operand. Use the [guarantees in §8.2.7](#827-composing-typing-guarantees).

| Operand being checked | Additional classifications |
|---|---|
| Antecedent P | `F(Q)`, guaranteed when Q is false |
| Consequent Q | `T(P)`, guaranteed when P is true |

This gives each operand the same context as in `not P or Q`. Several
tests can contribute to one context.

```tonto
all v: Vehicle |
    Truck(v) and BatteryElectricVehicle(v)
    implies v.ratedPayloadKg > 0 and v.batteryCapacityKWh > 0
```

Both attributes are available in the consequent in either order of
the two tests. Now take the contrapositive of the first query.

```tonto
all v: Truck |
    not (v.batteryCapacityKWh > 0) implies not BatteryElectricVehicle(v)
```

The consequent is false only for a battery-electric vehicle. This
establishes the classification needed to read capacity in the
antecedent. Simply reversing the original implication gives
`v.batteryCapacityKWh > 0 implies BatteryElectricVehicle(v)`.
Here the falsity of the consequent supplies no such guarantee. Reject
the read.

A biconditional refines neither operand. In `P iff Q` each operand
needs a truth value whether the other is true or false. Reject
`definition: BatteryElectricVehicle(v) iff v.batteryCapacityKWh > 0` for a truck v.
Write `BatteryElectricVehicle(v) implies v.batteryCapacityKWh > 0`.

Keep these assumptions local to their respective operands. For the
result of a comprehension, use the guarantees of the whole filter.
Preserve the dependencies of both operands.
See [REL-16](design-decisions/relational-language.md#rel-16-symmetric-refinement-through-implication).

#### 8.2.6 Refinement within a disjunction

The first query in §8.2.5 can also be written in either order below.

```tonto
all v: Truck |
    not BatteryElectricVehicle(v) or v.batteryCapacityKWh > 0

all v: Truck |
    v.batteryCapacityKWh > 0 or not BatteryElectricVehicle(v)
```

The comparison matters only when the negated test is false. In that
case v is a battery-electric vehicle and has a battery capacity.

Check each disjunct with the guarantees that follow when all the
other disjuncts are false (§8.2.7), regardless of the order or grouping
of `or`. For example, the falsity of `not C(x)`, `x not in C.instances`
or `C not in x.types` establishes C for the same variable x (§8.2.3).

A positive disjunct `C(x)` cannot justify a member of C in another
disjunct. It is precisely when x falls outside C that the other
disjunct can decide the result. The assumptions used to check a branch
are local to that branch. The whole disjunction can still guarantee
classifications shared by every alternative. Preserve all dependencies.
See [REL-14](design-decisions/relational-language.md#rel-14-order-independent-refinement-in-disjunctions).

#### 8.2.7 Composing typing guarantees

Consider another way of writing the second query in §8.2.5.

```tonto
all v: Vehicle |
    not (Truck(v) and BatteryElectricVehicle(v))
    or (v.ratedPayloadKg > 0 and v.batteryCapacityKWh > 0)
```

When the first disjunct is false, both membership tests hold.
That licenses both attribute reads in the second disjunct.

For each formula P, compute two sets of additional classifications.
`T(P)` lists those guaranteed when P is true and `F(P)` those
guaranteed when P is false. Each entry
pairs a resolved variable, or `self`, with a classifier. Include all semantic
supertypes (§3.2) of that classifier before combining sets. Union
(`∪`) combines guarantees that hold together. Intersection (`∩`)
keeps only guarantees common to the alternatives.

| Formula | Guaranteed when true | Guaranteed when false |
|---|---|---|
| `C(x)` or either equivalent test in §8.2.3 | x instantiates C and its supertypes | ∅ |
| `not P` | `F(P)` | `T(P)` |
| `P and Q` | `T(P) ∪ T(Q)` | `F(P) ∩ F(Q)` |
| `P or Q` | `T(P) ∩ T(Q)` | `F(P) ∪ F(Q)` |
| `P implies Q` | `F(P) ∩ T(Q)` | `T(P) ∪ F(Q)` |
| `P iff Q` | `(T(P) ∪ T(Q)) ∩ (F(P) ∪ F(Q))` | `(T(P) ∪ F(Q)) ∩ (F(P) ∪ T(Q))` |

For example, if Car and Truck specialize Vehicle, either branch of
`Car(v) or Truck(v)` establishes Vehicle for v. Neither classification
alone follows from the disjunction. In `Car(v) or Truck(w)` the
variables differ, so neither gains Vehicle from the formula.

Compute these sets from the resolved tests outward. For other atomic
formulas use two empty sets. Section 8.4.3 combines evidence that a value
is present in the same way. Check quantified bodies in their own
scope. The quantifier itself contributes no guarantees here. An empty
set leaves the enclosing context unchanged. It says nothing about
whether the formula can hold.

Use the sets to check the contexts specified in §§8.2.3–8.2.6.
Never use a formula's own conclusion to justify a read needed to
establish it. Keep all original tests, including tests on defined
classifiers that require independent verification. No search for
equivalent formulas is required. See [REL-15](design-decisions/relational-language.md#rel-15-composing-typing-guarantees).

**Auxiliaries.** Apply the same calculation after substituting the
arguments of a `let` binding (§6.4). For example, extract the condition
in §8.2.5 into a reusable predicate.

```tonto
let isElectricTruck(v: Vehicle) iff Truck(v) and BatteryElectricVehicle(v)

invariant positiveRatings:
    all t: Vehicle |
        isElectricTruck(t) implies t.ratedPayloadKg > 0 and t.batteryCapacityKWh > 0
```

When the call is true, t has both classifications. When it is false,
neither is guaranteed. Preserve lexical bindings and the actual
arguments' cardinalities. A cached calculation must agree with
expansion, including when two parameters receive the same variable
or an optional argument is empty (§5.6). See [REL-17](design-decisions/relational-language.md#rel-17-refinement-through-auxiliaries).

### 8.3 Dependency analysis

Keep three relations separate.

| Relation | What a cycle means |
|---|---|
| Proper specialization | Invalid hierarchy, regardless of orderlessness |
| Instantiation | Check order constraints on the participating memberships (§3.1). Cycles among explicitly orderless types can be valid |
| One definition depends on another | Reject recursion, including for definitions of orderless types |

The language requires an acyclic evaluation order after the restricted
rewrite in §8.3.1. Reject remaining recursion even when it is positive.
Each definition states an ordinary equivalence. There is no
implicit choice of a least or greatest fixed point. A cycle alone does
not imply a logical contradiction.

Normalize an equation in a context to the same bound expression
as a top-level definition. Check all auxiliary references for cycles,
including forward references and unused bindings. Track calls through
auxiliaries when computing the dependencies of their users. For example,
`let active(p: Person) iff Worker(p)` and `definition: Worker iff active(self)`
give `Worker → active → Worker`. Retain the full path for diagnostics.

Make one node for each defined extension, including elaborations. Draw
`D → E` when computing `D` requires a result computed by `E`. Both ends
and any `inverseOf` declaration refer to the same node. Include reads
from its unique definition and any auxiliaries used. Resolving the same
equation through inheritance adds no new node.

| Operation in `D` | Required results |
|---|---|
| Select candidates, both participant domains or attribute owners | Definitions needed for each domain, including every required supertype. Nature tests use the entity's nature independently of the definition under evaluation |
| Read a defined attribute or navigate either end of a defined association | The member's definition |
| Apply `C(x)` or select with `E[C]` | Definitions contributing to membership in `C`, including possible classifiers when `C` is a bound variable |
| Apply `R(x, y)` | The definition of `R`, if any, just as for navigation of either end |
| Use an `@instantiation` relation | Its implicit definition reads both endpoint domains and membership in each possible target classifier (§3.1.2) |
| Read a path through an inherited ground | Membership in the named ground and the narrowed endpoints, as well as the steps read |
| Read an ordinary relation | None. A defined subrelation is checked against it and supplies no pairs (§2.11). Check obligations on a defined superrelation independently |
| Compute a general association from covering redefinitions (§2.13) | The contributing association definitions and definitions needed for their domains, in addition to the general participant domains |
| Enumerate `T.instances`, including a binding over `T` | The definition of `T`, if any. A defined subtype draws its candidates from `T`, so it adds neither a member nor a dependency |
| Bind over an expression, `x: E` | The definitions that `E` requires. The binding enumerates no classifier |
| Evaluate `E else F` | The definitions that either operand requires, whichever one supplies the values |
| Read `x.types` | Memberships established by definitions that can contribute to the result |
| Follow `instances` from a classifier-valued expression | Membership definitions for every possible receiver, plus the results needed to find those receivers |
| Follow a closure | The same dependencies at every reachable step |
| Read asserted links or fixed specialization edges | No definition solely because of an endpoint annotation or classifier name |

Distinguish a domain of candidates from an enumeration of its **completed**
extension. When computing `Worker`, take `Person` candidates independently
of `Worker`. Specialization requires every worker to be a person, so the
computation can add no new candidate to that domain. The same holds when
a predicate enumerates the supertype. For example, given
`role Leader specializes Person`, the following
definition reads all people and has no cycle.

```tonto
definition: Leader iff some p: Person | p.manager = self
```

By contrast, `Worker.instances` in the definition of `Worker` reads the
very result being computed.
Applying `Worker(self)` there creates the same cycle. Every application
also depends on the definitions used by its argument expressions.
Do not feed subtype claims into an exact supertype definition (§2.9).
Check inclusions and redefinition equalities as constraints (§2.12).
An equality check between two computed extensions adds no recursive
read. An actual reference in either equation does.

Select elaborations before analyzing cycles. In §7.7 the union depends
on both specialized mediations and the agreement mediation depends on
the pair mediation. If any contributor reads the resulting union, even
through its inverse, report `definition-cycle`. Keep the original
dependencies on both participant domains. Do not drop an elaboration
to break a cycle.

For `PopulatedCarModel` (§7.5), include a dependency on each car model
with a definition whose instances can affect the test. Account for possible
receivers from higher-order definitions as well as explicit `instanceOf`
entries. Use possible receivers when building the graph. Waiting for
computed membership to discover an edge can hide a cycle. Include
state-local classifiers when determining possible receivers. Keep
ontology references bound to their original declarations (§2.12).

For each strongly connected component containing a cycle, try §8.3.1.
Reject every remaining self-loop or cycle through several definitions.
Report `definition-cycle` with the original path of declarations and
reads. Reachability over an independently established relation requires
no recursion between definitions.

#### 8.3.1 Resolving an endpoint dependency

Suppose `P` means “a candidate related to something by `R`” and `R`
requires a participant of type `P`. The apparent cycle can be eliminated
when independent paths already require the relevant individuals to
instantiate `P`. Apply the following rule statically, before looking at
the population. It introduces no new syntax.

**Recognize the component.** After resolving aliases, expanding
auxiliaries and orienting inverses, require exactly one classifier
definition `P` in the component. The remaining nodes must be association
definitions. Orient `R` with `P` on the right for the analysis only,
transposing a source endpoint when needed. A computation is independent
if it reads no result of the component, directly or indirectly.
Require all of the following.

1. The candidate domain `D` of §2.1 is independent of the component.
   The predicate is `some end` from the candidate along `R`, optionally
   disjoined in either order with an independent condition `B`. An
   existential over the full opposite domain applying `R` to the two
   participants has the same reading. Take `B` to be false when omitted.
2. Every dependency on `P` inside the contributing associations is an
   implicit endpoint test on the **same individual**. Setting aside
   just those tests leaves an acyclic computation. Retain the opposite
   domains and all other restrictions. Reject explicit reads of `P`,
   including through helpers, classifier variables or built-in navigation.
3. Expand the association predicates into positive path membership
   tests, unions (including §2.13) and independent conjunctive filters.
   A path may prefix a contributing relation with independent steps.
   Its guarded participant must remain the final value. Every branch
   must retain the same guard. A test on an intermediate individual,
   a negated dependency or a count over the component is outside this rule.

This gives an independent relation of witnesses `H`. Repeated tests
of the same endpoint reduce to one. Write `W` for the range of `H` and
use `B` also for the set satisfying the independent alternative.

```text
R = { (x,y) in H | y in P }
P = D ∩ (B ∪ range(R))
```

**Prove every branch.** Require a structural proof of
`D ∩ W ⊆ B ∪ E`. Here `E` contains the individuals whom ordinary
links independently require to instantiate `P`. Accept exactly these
proofs for each branch, after the expansion above.

- The final step is an ordinary end whose value type is exactly `P`.
  Include every raw value of that end in `E`, even values outside
  `D` or unreachable by the prefix. Preserve the originating links.
- The branch requires the independent alternative `B` on the same
  individual. Match the resolved expression after substitution of the
  candidate, ignoring bound variable names. A matching conjunct suffices.

An independent prefix or filter may discard values. It cannot add a
new terminal value. The endpoint annotation of a computed relation,
an asserted claim about it, multiplicities and accidental coverage in
one state supply no proof. If any branch lacks a proof, retain the cycle.

**Replace the dependency.** In the evaluation graph replace the read
of `R` in the membership predicate by the independent computation of
`W`. Keep all dependencies of that computation and recheck the graph.
At evaluation time use `U = D ∩ (B ∪ W)` for membership in `P`.
Keep the obligation `E ⊆ U`.
Build all original relations using both participant domains, including
the computed `P`. Only these guarded pairs are visible to navigation,
claims, counts and other definitions. Check the original equivalences
and all structural obligations.

To see why this works, every solution has
`E ∪ (D ∩ B) ⊆ P ⊆ U`. The branch proof gives the reverse inclusion
`U ⊆ E ∪ (D ∩ B)`. Thus every solution has `P = U`. Conversely, when
`E ⊆ U`, each candidate in `U` satisfies `B` or has a witness surviving
the guard on `U`. Nothing outside `U` qualifies. A failed obligation
rules out a solution. See the [proof and counterexamples](endpoint-dependencies.md)
for the bounds and the [finite comparison](examples/endpoint-dependencies.dl).

### 8.4 Multiplicity checking

Count distinct targets per source and distinct sources per target.
Check both directions even when only one end has a name. A defined
attribute has a value count for each owner. Check all declared bounds
on the completed population, including an omitted bound's default `[1]`.

Bounds are necessary constraints. A declared `[0..1]` can become
effectively `[1]` through a covering redefinition. An unbounded end
need never have multiple values. Preserve the declared bounds and
check the independent structural requirements of §3.1.2. In a history
use the [applicability of each bound](temporal-integration.md#when-multiplicities-apply).

#### 8.4.1 Multiplicities implied by definitions

For a relation predicate, fix one participant and count the distinct
partners that satisfy it. A Boolean result does not imply an upper bound
of one on the number of partners.

Apply path bounds when the predicate is equivalent to membership in a
path with the declared endpoint types. For example, the shared witness
in §2.3 gives exactly `o in e.employments.employer`. The reverse path
is `o.employments.employee`. The analyzer can use both paths without
introducing an independent definition for either end. A disjunction of
such tests gives a union. An additional filter can remove targets, so
the original path's lower bound need no longer hold. For a predicate
without a proven bound, leave that direction unknown.

For the inherited path in §2.7.1, restrictions to `RegisteredOwnership`
and `Car` can only reduce the targets of the unrestricted path. Its
upper bound remains safe. Drop the lower bound to zero whenever a
required step could lose all its witnesses or targets to a filter.
Reconsider this separately in each direction. A fixed car on the
reverse path already satisfies the `Car` test.

Start with the [material multiplicity rule](../packages/language/src/validation/derivation-checks.ts).
For two consecutive steps with bounds `[l₁..u₁]` and `[l₂..u₂]`,
multiply the upper bounds. The lower bound is `l₂` if `l₁ > 0`, otherwise
zero. Two paths may reach the same target, so multiplying lower bounds
would overcount. For example, two employments with one employer each
yield between one and two distinct employers.

| Form | Lower bound | Upper bound |
|---|---|---|
| Singleton, including a scalar literal or `self` | 1 | 1 |
| Set literal | Greatest minimum of its entries, or 0 for `{}` | Sum of the maxima of its entries |
| `#E` | 1 | 1 |
| `sum x: E \| F` | 1 | 1 |
| `min x: E \| F`, `max x: E \| F` | The smaller of 1 and the minimum of `E` | 1 |
| Arithmetic | 0 if a value may be absent or division by zero is possible, otherwise 1 | 1 |
| Single end or attribute from one receiver | Declared minimum | Declared maximum |
| Path `a.b` | As above | Product of maxima |
| Union `E + F` | Greater minimum | Sum of maxima |
| Intersection `E & F` | 0 | Smaller maximum |
| Difference `E - F` | 0 | Maximum of `E` |
| Default `E else F` | Minimum of `E` if positive, otherwise the smaller of 1 and the minimum of `F` | Greater maximum |
| `r+` from one receiver | Minimum of one step | Unbounded |
| `r*` from one receiver | Greater of 1 and the one-step minimum | Unbounded |
| Comprehension `{ x: E \| F }` or filter `E[P]` | 0 | Maximum of `E` |
| Other comprehension or built-in step without more information | 0 | Unbounded |

These are conservative bounds. A zero factor gives a zero upper bound
even when the other factor is unbounded. For a path, reverse the steps
and use the opposite ends to analyze its inverse. Where a definition
has no analyzable inverse, leave that direction unknown. An unbounded
fallback carries no evidence. A known path can still derive `[0..*]`.
Avoid using a declared lower bound on a candidate before establishing
its membership.

Compare a written interval `W` with an inferred interval `I` in this
order. A partial overlap can both admit extra counts and exclude others.

| Condition | Result | Existing material code |
|---|---|---|
| No inferred interval, or `W = I` | No diagnostic | — |
| Empty intersection | Error. No count satisfies both | `material-cardinality-mismatch` |
| `W` admits a count outside `I` | Warning. Offer the intersection, retaining any stricter written bound | `material-cardinality-weaker` |
| `W` is a proper subset of `I` | Hint. The declaration adds a constraint to check on populations | `material-cardinality-narrower` |

Use the corresponding `definition-multiplicity-*` codes for other defined
associations and for equations. The outcomes are the same. The material
codes are older and also cover a relation whose only definition is its
ground, so they keep their names. For example, `[0..2]` written against `[1..3]` should
offer `[1..2]`. The analysis cannot prove that every count inside the
inferred interval is attainable. For the equation of a mandatory attribute, §8.4.3
turns some of these hints into errors.

#### 8.4.2 Bounds for covering redefinitions

For one cover, take the bounds `[lᵢ..uᵢ]` of the contributing ends in
the direction from each specific to its values. Every receiver has at
least one applicable end, and all applicable ends must agree. A safe
interval is `[minᵢ lᵢ .. maxᵢ uᵢ]`. In §7.7 two ends with bound
`[2]` imply two partners per relator.

In reverse, one partner may belong to several pairs and agreements.
Use the union rule of §8.4.1 on the reverse intervals, allowing a
lower bound of zero for any branch whose target domain can exclude
that partner. Orient each cover consistently. Multiple complete covers
constrain the same result, so intersect their proven intervals in
each direction. Check the actual distinct counts at both ends.

#### 8.4.3 Operands that may be absent

Some operations concern single values. Two bounds matter for each
operand. `operand-may-be-multivalued` reports a maximum above one. A minimum
of zero is just as much of a problem. Whatever result an absent operand
gives, it suits some axioms and not others.

```tonto
context Loan {
    invariant dueAfterStart: startedOn <= dueOn
}
```

If `dueOn` is optional, this invariant fails for every open-ended loan
(§5.1). The author probably meant to constrain only the loans with a due
date. Report `operand-may-be-absent` and let the author say which.

| Meaning | Axiom |
|---|---|
| Any due date follows the start | `all d: dueOn \| startedOn <= d` |
| There is a due date and it follows the start | `some d: dueOn \| startedOn <= d` |
| The same two, with a test | `some dueOn implies startedOn <= dueOn`, `some dueOn and startedOn <= dueOn` |
| A loan without a due date is due at a standard date | `startedOn <= (dueOn else standardDueOn)` |
| Every loan has a due date | Declare `dueOn: date` |

Often the declaration is what needs to change. In §8.2.1
`batteryCapacityKWh` is mandatory on `BatteryElectricVehicle`. An
optional attribute on `Vehicle` would leave unsaid which vehicles have it
and why. Reading the capacity needs only a test of membership.

**What needs a value.** Compute the minimum of each operand by §8.4.1 and
require it to be positive, or the operand to be known to be present as
described below. Use the effective minimum of a step where other axioms
raise the declared one, for example through a covering redefinition (§8.4.2).

| Operation | Requirement |
|---|---|
| `<`, `<=`, `>`, `>=`, arithmetic and prefix `-` | Every operand is present |
| `E / F` as an operand that has to be present | Both are present and `F` is known to differ from zero |
| A Boolean value used as a formula | It is present |
| `x in F`, `x not in F` | `x` is present |
| `C(x)`, `R(x, y)` | Every argument is present |
| `sum x: E \| F`, and the same with `min` or `max` | `F` is present for every `x` |
| `E = F` and `E != F`, where both have a maximum of one and neither is `{}` | Every operand is present |

Sets need nothing. `staff subsets hospital.employees`, `#loans`, `some
loans` and `dueOn = {}` are meaningful for an empty set, and so is an
equality between sets that can have several values (such as
`emails != {"a@b.com"}`).

**Symmetric equality and inequality.** Under
[REL-40](design-decisions/relational-language.md#rel-40-symmetric-presence-for-equality-strict-else-and-empty-inclusion),
`currency = "EUR"`, `currency != "EUR"`, `not (currency = "EUR")`,
`closed = false`, `closed = true` and `a.badgeNumber = b.badgeNumber`
all follow the same rule: when both sides are single-valued (`max <= 1`)
and neither is `{}`, both sides must be present in an axiom. Report
`operand-may-be-absent` otherwise. In a query, warn and evaluate with
the set semantics in §5.1.

| Reading | Formula |
|---|---|
| There is a currency, and it is EUR / not EUR | `some currency and currency = "EUR"`, `some currency and currency != "EUR"` |
| If there is a currency, it is not EUR | `no currency or currency != "EUR"` (or `some currency implies currency != "EUR"`) |
| Single membership test (false when absent) | `"EUR" in currency` |
| Explicit default | `(currency else "NONE") = "EUR"` |

**Membership and inclusion.** Suppose a person has at most one `pet`. Neither
`Dog(pet)` nor `pet in Dog.instances` says whether the person must have a
pet. An invariant with either would fail for a person without one, while
`not Dog(pet)` would hold. The checker rejects both. To require a dog,
write `some pet[Dog]` or `some pet and Dog(pet)`. To constrain
only an existing pet, write `pet subsets Dog.instances` or
`all p: pet | Dog(p)`.

Inclusion always holds for an empty set. For an end `pets` with several values,
`pets subsets Dog.instances` holds for a person without pets. In an
invariant this is the standard universal reading ("every pet, if any, is a
dog") and needs no warning. In the definition of a type or a relation,
however, `definition: DogOwner iff pets subsets Dog.instances`
silently classifies everyone who has no pets. Warn with
`inclusion-holds-when-empty` when `E subsets F` inside a definition has
an unguarded left side that may be empty (`min = 0`), and offer
`some E and …` and `no E or …` (`batchSafe: false`). Do not warn where the
definition needs the inclusion to be false, as in
`iff not (pets subsets Dog.instances)`. Someone without pets is then left out.
`E disjoint F` holds if either side is empty, so give the same warning for each side that may be.

**What shows that a value is present.** A path from a given entity is
present if every step has a positive minimum, or if a test establishes it.

| Formula | Guaranteed when true | Guaranteed when false |
|---|---|---|
| `some P`, `one P` | P is present, and so is every path that P extends | None |
| `some P[C]`, `one P[C]` | P[C] and P are present, and so is whatever `C(x)` guarantees for them | None |
| `no P` | None | The same |
| `C(x)` or either equivalent test in §8.2.3 | The minimums declared by C and its supertypes, and whatever their conditions guarantee | None |
| `P != 0`, `P > 0`, `P < 0` | P differs from zero, if it is present | None |
| `P = 0` | None | The same |
| Any other atomic formula, including every comparison | None | None |

Here P is a path, which can contain filters. In the two rows about zero,
P can also be a count `#Q` of a path Q. Removing a filter from a
path only adds values, so `some pet[Dog].tag` also shows that `pet.tag` is
present. The converse fails. `some pet` leaves open whether
`pet[Dog]` is present. An auxiliary in the brackets guarantees what its
condition does. Combine these guarantees as in §8.2.7, and use them in
the contexts of §§8.2.4–8.2.6. When one alternative guarantees P and the other
guarantees Q, neither is guaranteed. `(some a or some b) and a = b` is
therefore an error. The body of a binding over `E` can rely on the
variable, on `E` and on the paths that `E` extends. The right operand of
`else` gains nothing.

For example, let `BorrowedBike` be a role of bicycles.

```tonto
definition: BorrowedBike iff some loan

context BorrowedBike {
    invariant builtByLoanDate: builtOn <= loan.startedOn
}
```

By the condition of the type, the invariant can compare `loan.startedOn`
without a further test. When checking
the condition of a type, use the minimums of its supertypes. Those of the
type itself hold only for its instances, which are still to be determined.

**Divisors.** A number literal other than 0 differs from zero. So does
`#Q` when Q is present. If every order has at least one item,
`total / #items > 1` needs no test. If an order can have none, write
`some items implies total / #items > 1`, or test `#items > 0`. An
invariant such as `units > 0` does not count, even in the same context. It
can fail in the state being evaluated, where the division would then
have no result.

**A comparison is not evidence.** A comparison that holds has two values.
Even so, it cannot vouch for another one. In `units < 5 and units > 3`
each would justify the other, since conjuncts can be read in either order.
Both would be accepted with `units` absent, and the result would again depend
on a convention. With explicit tests alone, an accepted formula has the same
result whatever a comparison with an absent operand yields.

**Two absent values.** `a.badgeNumber = b.badgeNumber` holds if neither
appointment has a badge. If that is intended, write
`(no a.badgeNumber and no b.badgeNumber) or a.badgeNumber = b.badgeNumber`.
Otherwise write `some a.badgeNumber and a.badgeNumber = b.badgeNumber`.

**Mandatory attributes.** The equation of an attribute with a positive
minimum must supply a value. Report `mandatory-value-may-be-absent` if the
minimum of the expression is zero because a step is optional.

```tonto
relator Loan {
    dueOn: date [0..1]
    deadline: date
}
```

```tonto
context Loan {
    definition: deadline = dueOn
}
```

The declaration and the equation disagree about a loan without a due date. Offer a
default, as in `dueOn else startedOn`, an optional `deadline`, or a
mandatory `dueOn`. The author chooses.

A filter also has a minimum of zero, but only because the analysis cannot
tell what remains. The equation `mainEmail = { e: emails |
e in verifiedEmails }` for a mandatory `mainEmail` may well give one address for every person. Keep the
hint of §8.4.1 for a minimum of zero that comes from an intersection, a difference, a filter or a
comprehension, and check the bound on populations. Keep it for the ends
of associations as well. There a minimum can state an additional constraint
on the links, such as that every relay has a runner.

Keep the hint for a divisor that may be zero, too. The equation
`average = total / units` for a mandatory `average` claims that every order has an average,
so its `units` cannot be zero. No multiplicity could say this, and a
default would invent an average. Report `multiplicity-violated` for an
order with zero units. If `total` or `units` is optional, the error above
applies. A division that is itself an operand, as in `total / units > 3`,
still needs a test or a default.

**Where to check.** Report an error in axioms. In a query report a
warning and evaluate it by §5.1, since its author sees the answer. Check
the body of an auxiliary on the assumption that its arguments are
present, and check its expansion at each use. Conversely, give the hint
`presence-test-redundant` for `some P`, `no P` or `P else F` where P is
already known to be present. Do not report a test on a parameter of an auxiliary.

These rules rely on the declared minimums. A state can violate them, and
in a history a path can reach an entity that has left the type that
declares the attribute (§9.6). Evaluation then follows §5.1 and also
reports any bound that applies. See
[REL-29](design-decisions/relational-language.md#rel-29-an-operand-must-be-present) and
[REL-40](design-decisions/relational-language.md#rel-40-symmetric-presence-for-equality-strict-else-and-empty-inclusion).

### 8.5 Closure validation

Resolve the step, check repeatability (§4) and check the result type,
including the identity component of `*`. Reject an attribute even if
it has a single value. Keep the distinction between reachability along
`types` and actual membership.

### 8.6 Diagnostics

Use stable kebab-case codes. Keep severity separate and reuse an
existing code for the same condition. Give each code a `tonto rules`
entry with the reason, a minimal example and its diagnostic. Include
the population for a concrete example. Distinguish static findings
from concrete failures and identify the affected declaration.

Offer only edits that resolve the problem without introducing an error.
Mark changes that choose a modeling interpretation `batchSafe: false`.
This applies to changes of stereotype and to making an attribute
mandatory. It also applies to a name that resembles the one written,
since only the author knows which one was meant.

For a `syntax-error`, offer the word or sign that the text can only have
meant, such as `and` for `&&` or `invariant` for `invarient`. Where
something is missing or left over, offer to insert or remove it. Offer
none of these unless the statement can then be read. An equation outside
the context of its type is a frequent case, since a fact begins in the same
way. For `Order.total = subtotal + shippingCost`, offer
`context Order { definition: total = subtotal + shippingCost }`.

| Code | Severity | Condition | Detail and repair |
|---|---|---|---|
| `bare-definition` | error | A definition without `definition:` before it (§2.5.2) | Read it as the definition all the same. Offer to insert the word. |
| `navigation-end-unresolved` | error | Unknown end or use of `self` or implicit navigation where no receiver is in scope | Receiver type and available ends. A near name is offered as `Change to "…"`. For a member of a type that a test establishes for `self`, offer the explicit `self.` form (§3.4). For a fact, name the types that have the member and offer the missing classification, as in `Adult(Ana)`, `batchSafe: false`. For `Adult.instances = {Ana}` or `Ana.types = {Adult}`, offer `Adult(Ana)`, or an `expect:` in front if that is known already. If the entity is itself such a type, offer the equation in its context. |
| `navigation-by-relation-name` | error | A relation's verb name used as a navigation step | Offer the appropriate named end if available. |
| `member-navigated-from-classifier` | error | A member of a classifier's instances navigated from the classifier entity (`Person.employers`) | Offer `Person.instances.employers`. |
| `path-head-hides-member` | warning | A namespace hides a member of the implicit `self` at a path head (§3.4) | Name both readings. Offer the explicit `self.` form. |
| `member-hides-declaration` | warning | A member of the implicit `self` hides a classifier, named individual, enumeration or expected enumeration literal at a path head (§3.4) | Name both readings. Offer the explicit `self.` form and any qualified name of the declaration, `batchSafe: false`. |
| `bound-variable-names-namespace` | error | A bound variable shares its name with a namespace in scope | Name the namespace. Offer a free name for the variable and its uses, `batchSafe: false`. |
| `builtin-navigation-name-reused` | error | An end or attribute named `instances`, `types`, `supertypes`, or `subtypes` (§3.3) | The author chooses a new name. |
| `higher-order-type-without-base` | warning | A `type` declaration lacks an [established base](language-design.md#a-higher-order-type-without-a-base), even with no instances | Explain that the types it classifies have no guaranteed base. Suggest declaring the intended categorization. Leave the base and bounds to the author. |
| `definition-target-unresolved` | error | No declaration of the required kind and owner resolves for the head | Show the expected kind and scope. An auxiliary starts with `let`. For an end or attribute that another class owns, name that class and offer its context (§2.6.1). |
| `definition-target-ambiguous` | error | Several declarations match a head | Offer valid qualified heads with `batchSafe: false`. |
| `definition-not-owned` | error | The resolved definition would define an imported element (§2.5.4) | Identify the owning ontology and the original declaration. |
| `definition-duplicate` | error | More than one explicit definition for the same element | Identify both definitions, including across documents, inverse orientations and the two ends of an association. |
| `binding-name-conflict` | error | A binding duplicates or shadows a name under §6.4 | Identify both bindings. Offer a free name for a variable and its uses, `batchSafe: false`. Keep the more specific namespace and relation participant diagnostics. |
| `auxiliary-arity-mismatch` | error | A visible auxiliary is used with the wrong number of arguments | Show its parameters and the call. |
| `relation-participant-repeated` | error | Both participant bindings use the same name | Identify both bindings. The author chooses a fresh name. |
| `parameter-names-declaration` | error | A participant in a relation head has the name of a visible classifier or named individual (§2.5.2), or another variable or an auxiliary parameter has the name of a visible classifier (§6.2) | Identify the declaration. For a participant, explain that a definition covers every pair. Offer a free name for the variable and its uses, `batchSafe: false`. |
| `relation-participant-unused` | warning | A relation predicate never uses one of its named participants (§2.5.2) | Name the participant. Explain that the relation then holds with every entity at that end, or with none. |
| `wrong-ontology` | error | The header of a document of axioms or a state names a different ontology from the one supplied by the host (§2.5.2) | Show both names. Offer the expected one, `batchSafe: false`. |
| `axioms-without-ontology` | error | A document of axioms has no header and no host supplies its ontology (§2.5.2) | Explain the header `axioms … of …`. Offer it for the ontologies of the workspace, `batchSafe: false`. |
| `imported-axioms-invalid` | error | The axioms that an import brings along have an error, or their list has one (§2.5.2) | Name the ontology, the file and the line, with the error itself. |

| `expression-type-mismatch` | error | A definition's right-hand side, a navigation result, or an operand has the wrong type, including a classifier-valued expression where individuals are expected or the reverse. Also two operands, or an argument and its predicate, that can have no value: common (§5.1) | Expected and actual type, with the expression path. For two operands, name the two types and say whether their kinds or their natures differ. |
| `predicate-unresolved` | error | No visible predicate of the requested name and arity (§3.5) | Identify the name and expected kind. If a declaration of the other kind exists, show its argument count. |
| `predicate-ambiguous` | error | A predicate reference has multiple visible candidates (§3.5) | Offer each valid qualified reference with `batchSafe: false`. |
| `operand-may-be-multivalued` | error | An arithmetic or ordering operand, the left side of `in`, a set literal entry or a predicate argument has a static upper bound above one (§§5.1, 5.4.1, 5.6) | Identify the steps that allow several values. For predicates, explain explicit quantification. For `in`, offer `subsets` and `some (E & F)`. For a comparison, offer `all x: E \| …` and `some x: E \| …`. Mark all of them `batchSafe: false`. |
| `operand-may-be-absent` | error, or warning in a query | An operation on single values has an operand that may be absent, or a division whose divisor may be zero (§8.4.3) | Identify the optional step and what the result would be without a value. Offer the tests `some E and …` and `some E implies …`, whose results differ without a value. In a sum, offer `else 0`. For `in`, offer `subsets`. If the attribute is declared in the same ontology, also offer `[1]`. Mark all of them `batchSafe: false`. For a divisor, say to test it with `units != 0 implies …` or to give a default, and offer no test with `some`. |
| `inclusion-holds-when-empty` | warning | `E subsets F` or `E disjoint F` inside a type or relation `iff` definition where `E`, or either side of `disjoint`, may be empty (`min = 0`) and no guard establishes it, unless the definition needs the comparison to be false (§8.4.3) | Name the side. Say an empty set satisfies the comparison and adds candidates to the definition. Offer `some E and …` and `no E or …`, `batchSafe: false`. |
| `mandatory-value-may-be-absent` | error | The equation of an attribute with a positive minimum reads an optional step (§8.4.3) | Identify the step and both multiplicities. Offer `else` and, within the same ontology, a mandatory step. Offer an optional attribute only where the equation takes the value over unchanged, since arithmetic needs its operands in any case. Mark all of them `batchSafe: false`. |
| `sum-of-equal-values` | warning | A variable of `sum` ranges over the values that several things have, or over an `ordered` attribute (§5.8) | Say that equal values are added once. Offer a variable for the things, `batchSafe: false`. |
| `presence-test-redundant` | hint | `some P`, `no P` or `P else F` where P is always present (§8.4.3) | Name the multiplicity or test that guarantees it. Offer removing the test or default, `batchSafe: false`. |
| `membership-test-redundant` | hint | `C(x)`, or the same as a membership test, where x was introduced by C or a specialization of it (§8.7) | The variable and the type that it was introduced with. Not said if the whole invariant is reported as redundant. |
| `binding-over-datatype` | error | A comprehension or quantifier with a binding `x: T` over a datatype (§6) | The binding. Explain that `x: E` ranges over the values of an expression. |
| `one-restates-multiplicity` | hint | An invariant that consists of `one e` for an end or attribute declared by the same classifier (§5.1) | Offer the multiplicity `[1]` in place of the invariant, `batchSafe: false`. If the member already has it, the invariant is redundant and `invariant-redundant` says so. |
| `quantifier-includes-diagonal` | hint | `all`, `no` or `one` binds two or more variables from one domain and still tests a pair of a value with itself (§6) | Name the variables. For `all`, offer `a != b implies (F)`. For `no`, offer `a != b and (F)`. Mark either `batchSafe: false`. For `one`, offer no edit and say that `(x, x)` counts. |
| `one-counts-ordered-pairs` | hint | `one` over one domain excludes a value paired with itself, and exchanging the names leaves the remainder unchanged (§6) | Say that the exchange is a second combination, so this does not count an unordered pair. Offer no edit. |
| `unique-restates-multiplicity` | hint | An invariant `unique e` over a single end, on the classifier that declares it (§2.10.1) | Offer a maximum of one at the opposite end in place of the invariant, `batchSafe: false`. If that end already has it, offer to remove the invariant. |
| `unique-belongs-to-declaration` | hint | An invariant `unique a` over a single attribute, on the class that declares it, where the invariant has no name or the declaration already says `unique` (§2.10.1) | Offer to declare the attribute `unique` in place of the invariant, `batchSafe: false`. If it is already, offer to remove the invariant. |
| `unique-not-propagated` | warning | An attribute that is declared again in a more specific type leaves out the `unique` of the inherited declaration (§2.12) | Offer to add it. |
| `unique-on-datatype` | error | `unique` at an attribute of a datatype (§2.10.1) | Offer to remove it. |
| `constraint-member-repeated` | error | `unique` names one member twice (§2.10.1) | Offer to remove the repetition. |
| `disjoint-ends-related` | warning | An invariant `a disjoint b` compares an end with itself or with one that it subsets or redefines (§5.1) | The two ends. Offer `no a` for the narrower one, `batchSafe: false`. |
| `acyclic-end-required` | error | `acyclic` on the classifier that declares the end, where the end or its repeatable opposite has a minimum above zero (§2.10.1) | The end and its bound. Offer a minimum of zero and dropping the invariant, `batchSafe: false`. |
| `invariant-name-duplicate` | error | Two invariants, conjectures or independence claims of one classifier share a name across its contexts, or two at the top level of one ontology do (§2.10) | Both declarations. Offer a free name, or none, `batchSafe: false`. |
| `ordered-attribute-definition` | error | A defining equation on an `ordered` attribute (§2.4), or a set for one within a value (§5.4.2) | Explain that a set cannot determine the order. Offer removing `ordered`, `batchSafe: false`. |
| `invalid-temporal-literal` | error | Invalid ISO 8601 value for the stated temporal type (§5.4) | Identify the type and offending literal. |
| `membership-contradicts-definition` | error | Concrete: an asserted membership in a defined type or in a subtype of one, or a membership that a link requires at its end, disagrees with the definition (§§2.8, 2.9) | The entity, the classifier, any requiring link and the predicate's evaluated values. |
| `endpoint-type-violated` | error | Concrete: a link has an entity at one end that does not instantiate the ordinary type declared there (§2.8) | The link, the end and the types of the entity. |
| `domain-rests-on-claim` | information | Concrete: a computed membership depends on ordinary supertypes known only from a claim about the defined type or a subtype (§2.9) | The entity, the claim and the supertypes it supplies. |
| `tuple-contradicts-definition` | error | An association tuple or attribute value disagrees with its definition (§2.9) | The tuple, its sources and the evaluated results. |
| `definition-flag-not-implied` | hint | A `const` or `addOnly` written on a defined end or attribute that its definition does not imply (§2.11) | The reads that are not immutable or monotone. Offer removing the flag, `batchSafe: false`. |
| `subsets-violated` | error | A defined end or relation goes beyond the one it subsets or specializes: proven statically, or found on a population (§2.11) | The source and the targets outside the subsetted end or the general relation. |
| `redefinition-violated` | error | Two ends related by `redefines` give different sets for a receiver in the specializing domain (§2.12) | Show the receiver and values exclusive to either end. |
| `refined-type-violated` | error | An instance of a type that declares an attribute again has a value of the general type only (§2.12) | The instance, the value and the narrower type. |
| `ultimate-sortal-with-definition` | error | An ultimate sortal with an `iff` clause (§8.7) | The stereotype. |
| `relation-definition-not-allowed` | error | An explicit relation predicate or end equation on an `@instantiation` (§8.7) | Explain its built-in definition. Suggest defining the types. |
| `relation-definition-over-datatype` | error | A relation predicate where an endpoint is a built-in or user-defined datatype (§2.3) | Identify the endpoint. Suggest an equation for its end. |
| `rigid-definition-reads-mutable` | error | A rigid type’s definition reads something mutable (§8.7) | The mutable reads. Offer `const` on an attribute that is read, and `phase` or `role` for the type, `batchSafe: false`. |
| `anti-rigid-definition-immutable` | warning | An anti-rigid type’s definition reads only immutable things (§8.7) | Offer `subkind` or `category`, `batchSafe: false`. |
| `phase-definition-not-intrinsic` | warning | A phase definition reads something relational (§8.7) | The relational reads. Offer `role` (or `roleMixin`), `batchSafe: false`. |
| `role-definition-intrinsic` | warning | A role definition reads only intrinsic things (§8.7) | Offer `phase` (or `phaseMixin`), `batchSafe: false`. |
| `past-event-requires-membership` | warning, hint | An invariant requires whoever has a link to a past event to be in a role (warning), or in a phase or a mixin (hint) (§8.7) | The link, the event and the type. Suggest dated events, or a historical role. Offer no edit. |
| `past-event-requires-existence` | hint | The same for a type that its instances leave only when they cease to exist, unless the condition says that they exist (§8.7) | The link and the type. Say that it is false once one of them has died. |
| `end-of-existing` | warning | An axiom or a query reads an `@end` attribute of an endurant that has to exist, so there is never a value ([What has ceased to exist](temporal-integration.md#what-has-ceased-to-exist)) | The attribute and the expression. Suggest an ordinary attribute for a planned end, and events for what has to be remembered. |
| `end-computed` | error | An equation for an `@end` attribute of an endurant or a process (the same section, and [Completed processes](temporal-integration.md#completed-processes)) | The attribute. Suggest an ordinary one for a planned end. |
| `fact-after-end` | error | Concrete: an individual is declared as `former` or has a value for its `@end` attribute, and a fact says of it what holds only while it exists or, for a process, while it goes on (the same sections) | The date and the fact. Offer leaving the fact out, `batchSafe: false`. |
| `former-persists` | error | Concrete: `former` before the declaration of an event, a process, a situation, a type or something abstract (the same sections) | The kind of thing, and for a process the attribute with `@end`. Offer leaving the word out. |
| `historical-definition-can-lapse` | error | A historical role definition can become false again (§8.7) | The non-monotone reads. |
| `defined-specifics-overlap` | error | Static: defined specifics of a `disjoint` set can share an instance (§8.8) | The two specifics and an admissible witness. Offer removing `disjoint`, `batchSafe: false`. |
| `disjointness-violated` | error | Concrete: an instance belongs to several specifics of a `disjoint` set (§8.8) | The generalization set, the instance and its specifics. Offer to remove one of the claims, `batchSafe: false`. |
| `defined-specifics-incomplete` | error, or warning | Static: defined specifics of a `complete` set can leave an instance of the general uncovered. A warning when only absent values leave the gap (§8.8) | Offer removing `complete`. For the warning, also offer `[1]` on the attribute. Mark either `batchSafe: false`. |
| `coverage-violated` | error | Concrete: an instance of the general belongs to no specific of a `complete` set (§8.8) | The generalization set, the instance and the available specifics. Offer each specific without a definition as the type of the instance, `batchSafe: false`. |
| `closure-not-repeatable` | error | A closure step whose result cannot receive the same step again (§4.2) | The step, its source and target types. Offer the step without repetition, `batchSafe: false`. |
| `legacy-derived-flag` | warning | The former attribute flag `name: derived Type` (§2.4) | Offer removing the flag, `batchSafe: false`. |
| `definition-cycle` | error | A cycle remaining after §8.3.1, including auxiliary cycles | Show the original dependency path and, where applicable, the unproved branch or remaining recursive read. |
| `instantiation-cycle` | error | A cycle of memberships is incompatible with the order constraints, including a cycle established by a definition | Show the membership path and the source of each step. Preserve explicit orderlessness. |
| `material-cardinality-ambiguous` | warning | Several compatible paths, no common file order for two same-typed roles, or two declarations in different files that are each the `inverseOf` the other. Include inherited and extrinsic-mode paths (§2.7.1–2.7.2) | List the candidates. Offer each expressible candidate definition, `batchSafe: false`. |
| `material-cardinality-mismatch`, `material-cardinality-weaker`, `material-cardinality-narrower` | error, warning, hint | Existing codes. Written vs derived multiplicity of a material relation (§8.4.1) | As today. |
| `definition-multiplicity-mismatch`, `definition-multiplicity-weaker`, `definition-multiplicity-narrower` | error, warning, hint | The same three outcomes for every other defined association (§8.4.1) | The derived bound. A tighter bound offered for `-weaker`. |
| `multiplicity-violated` | error | Concrete: an association or attribute breaks a bound, whether defined or ordinary | The violated bound and a witness tuple or entity. |
| `definition-exceeds-ground` | error | Concrete: an explicit definition admits a pair without a common witness of the named material ground, or a historical role holder without a founding event (§2.7) | The pair or holder and the ground. |
| `comparative-reads-beyond-ground` | error | A comparative definition reads an end other than through the named aspects (§2.7.4) | The offending navigation and the aspects named. |
| `comparative-not-supervenient` | error | Concrete: an undefined comparative relation separates two pairs with indiscernible aspects | The two pairs. |
| `instance-of-redundant` | warning | An `instanceOf` entry is entailed by another entry through specialization (§3.1.1) | Name the entailing entry. Offer to remove the redundant one. |
| `invariant-violated` | error | Concrete: a class or package invariant is false | The receiver or bound witnesses and relevant values. For `unique` and `acyclic`, the instances that clash and the cycle (§2.10.1). |
| `unique-violated` | error | Concrete: two instances share a value of an attribute that is declared `unique` (§2.10.1) | The attribute, the instances and the value. |
| `invariant-redundant` | hint | An invariant follows from the declarations and the other axioms, or is true whatever a state says, or nothing can satisfy its condition (§10.2) | The declarations and axioms that it follows from. Offer to turn the invariant into a conjecture and to remove it, both `batchSafe: false`. |
| `type-always-empty` | warning | The axioms exclude every instance of a type (§10.1) | The type, the axioms and declarations that exclude its instances, and the types that then have none either. Offer no edit. |
| `conjecture-refuted` | warning | Concrete: a state or a history without any violation makes a conjecture false (§2.10.2) | At the state, the instances for which it is false. Offer to expect it in the state, `batchSafe: false`. At the conjecture, the states that refute it, unless one of them expects this. |
| `modal-analysis-unavailable` | information | A `mixin` with an `iff` clause whose form cannot establish semi-rigidity (§8.7) | Keep separate from ordinary type or relation errors. |

When no interval can be inferred, defer the check to the population (§8.4.1).

### 8.7 Ontological well-formedness of definitions

A state shows who belongs to a classifier while it holds. To check
how its membership may change, analyze the form of the predicate and
the commitments of the declarations it reads (§9.6).

#### Kinds of read

**Immutability** concerns change while the reader exists. Treat `const`
members, scalar literals and `supertypes` of a fixed classifier as
immutable. Treat `subtypes` as `addOnly`. A new type can specialize an
existing one. The same guarantees apply to `+` and `*` for that
receiver. Analyze changes to the receiver set separately. See
[classifier lifetimes](temporal-integration.md#classifier-lifetimes).

An ordinary association between two abstract individuals is immutable
without any flag. From an abstract individual to completed events it is
`addOnly`, since another event can follow
([TIME-15](design-decisions/temporal-semantics.md#time-15-ordinary-associations-between-intrinsically-immutable-individuals)).
If a definition gives an association by a condition and no path, as in
`some e: Edge | e.ends = v + w`, its partners change only as far as what
the condition reads or the instances of their type can change.

For an event, start at completion. In §7.8, `runners` is fixed then.
An earlier occurring relay supplies no candidate for FourRunnerRelay
and no initial `runnerCount` of zero.
Rigid membership is stable while the entity exists. A fixed identity
alone does not guarantee continuing presence (§9.6). A set literal inherits the
reads of all its entries. A path is immutable when every step
is. Comparisons and arithmetic inherit immutability from their operands.

**Intrinsic reads** stay within the entity. These include its attributes,
its values at the end of a relation to a datatype or an enumeration,
its qualities and intrinsic modes reached through `@characterization`,
its parts, what constitutes it, and the same of each of these. They also
include the rigid or phase memberships of the entity, its aspects, its parts and
its constituents. Thus `Elevated(temperature)`, where `Elevated` is a phase
of the quality, is intrinsic to the patient, and `one stars` is
intrinsic to a planetary system. Other reads
are relational. For example, `instances` reads other entities. So does a
step from a part to its whole, or from a constituent to what it
constitutes. See [REL-51](design-decisions/relational-language.md#rel-51-parts-and-constituents-are-intrinsic-to-the-whole).

A set is **monotone** if it can only grow. A predicate is monotone if,
once true, it stays true. Immutable expressions qualify. Positive paths,
union and intersection preserve growth. Applying `some` to a growing set
preserves truth. Negation, `no`, `one`, `implies`, `iff`, `else`, set
difference, universal quantification over a growing domain and comparisons
of mutable values provide no such guarantee in general. Nor do `sum`, `min` and `max`, whose
value can change with each addition to the domain. For example,
`one graduations` lapses at the second graduation. Treat reads through
defined members transitively.

After §8.3.1 analyze the equivalent membership expression `U`, including
the candidate domain, the independent alternative and every witness
path. Analyze the associations with their original endpoint restrictions.
Keep all stereotype and change obligations on the original declarations.

A rigid membership test on a fixed entity differs from enumerating all
instances of a rigid classifier. New persons can appear without anyone
ceasing to be a person. Include changes to the binding domain in the
analysis of quantifiers, comprehensions and `instances`. For `x: E`
the binding domain changes exactly as `E` does. A quantifier over a
`const` end therefore has a fixed domain.

For `C(x)`, analyze the argument and the membership being tested.
For `R(x, y)`, analyze both arguments and the relation. Changing from
navigation to predicate notation preserves the underlying dependencies
and change constraints. In particular, `BirthInBrazil(birth)` relies
on a fixed birth and a rigid event classification.

#### Rules

Ultimate sortals supply identity for the candidates. Reject
an `iff` clause on an ultimate sortal with `ultimate-sortal-with-definition`. A base
sortal or non-sortal may have a definition subject to the rules below.
An unstereotyped `class` makes no rigidity commitment.

Allow an explicit association predicate with any stereotype except
`@instantiation`, and with none. A stereotype says what kind of relation this
is and constrains its pairs. A definition says which pairs there are. Report
`relation-definition-not-allowed` for `@instantiation`, which already has the
exact definition in §3.1.2. See
[REL-50](design-decisions/relational-language.md#rel-50-a-relation-of-any-stereotype-can-be-defined).
Attribute equations must respect the existing
structural constraints and the restriction on `ordered` in §2.4.

Apply the ordinary endpoint, nature, multiplicity and change rules to
computed pairs. Computed parts form no cycle, among themselves or with
asserted ones (§9.5). In a history, a computed dependence, creation or event
parthood is settled as an asserted one is
([temporal interpretation](temporal-integration.md#4-temporal-interpretation)).
A relator depends on at least two
distinct mediated individuals. Its mediated individuals remain fixed
while it exists. A completed event's participants are fixed, and each
participant's history of completed events can only grow. Preserve the
separate rules for participation in an ongoing process.

Analyze each direction as in §2.11. For a covering union include the
memberships that determine which redefinitions apply. Even if each
step is fixed, changing from one phase to another can change the
result. Apply `definition-flag-not-implied` to an unproved written
flag and retain the obligation across states (§9.6).

| Classifier | Check on the predicate |
|---|---|
| `subkind`, `category` | All reads must be immutable |
| `phase`, `phaseMixin` | Warn for any relational read |
| `role`, `roleMixin` | Warn if all reads are intrinsic. The predicate states the relational condition, so omit `role-without-relator` |
| `historicalRole`, `historicalRoleMixin` | Require a monotone predicate. `no graduations` would lapse at the first graduation and `one graduations` at the second |
| `mixin` | Report `modal-analysis-unavailable`. The form alone cannot distinguish rigid from anti-rigid cases |

Also warn with `anti-rigid-definition-immutable` when a phase, role,
phase mixin or role mixin reads only immutable inputs. The candidate
domain itself may vary. Exempt historical roles and historical role
mixins. For example, `BornInBrazil` can read a `const` creation link.

Apply the checks to the whole membership condition, including its
candidate restrictions. In particular, a historical role that requires
membership in a type that can lapse also requires that membership to
persist for each historical role holder. A monotone predicate alone
cannot establish that the domain condition persists.

These checks rely on declared facts. An attribute that happens to remain
unchanged in a sample population supplies no static guarantee. Declare
`const` only when that commitment holds in the domain.

#### Invariants about what is past

A link to a completed event stays, and so does a `@historicalDependence`. An
invariant that requires something of whoever has such a link requires it from
then on, and not only at the time of the event:

```tonto
invariant: all p: Person, m: Match | playedIn(p, m) implies Player(p)
```

With `role Player` this forbids anyone who has ever played to stop being a
player. Report `past-event-requires-membership` if an invariant requires `C(x)`
under conditions that all stay true once they are, one of them being such a link
of x, and membership in C can lapse. Read `x in C.instances`, `C in x.types` and
`e subsets C.instances` in the same way, and `not A or B`, `not B implies not A`
and `no x | A and not B` as `A implies B`. This is a warning for a role or role
mixin. For a phase or a mixin it is a hint, since a phase can be the last one.

To say that someone had to be a player at the time, compare dates of events, since
these stay. With a `Signing` and a `Departure` that ends it, a player is whoever
has signed and not left:

```tonto
definition: Player iff some s in signings | no s.departure
invariant: all p: Person, m in p.matches |
    some s in p.signings | s.signedOn <= m.playedOn and
        (no s.departure or s.departure.leftOn >= m.playedOn)
```

A membership that has ended cannot say it, since it
[no longer exists](temporal-integration.md#what-has-ceased-to-exist).
If nobody ceases to be a player, the type is a historical role.

Membership in any other type ends with the individual. An invariant that reaches
individuals through a past event and requires them to be instances of such a
type is true of every state in which they all exist, but becomes false when one of
them has [ceased to exist](temporal-integration.md#what-has-ceased-to-exist), in a
state or in a history. Report
`past-event-requires-existence`, a hint, unless the condition introduces the
individual by its type or tests one, since then it exists. In
`all p: Person, m: Match | playedIn(p, m) implies Person(p)` it does, and the
conclusion is always true: `membership-test-redundant`.

### 8.8 Generalization sets over defined types

A `disjoint` set requires mutual exclusion among the specifics. A `complete`
set requires them to cover the general's extension. The
[defaults](language-design.md#possibility-and-the-defaults) are incomplete
and overlapping. Each expresses a possibility. The checker must reject
an overlapping set when every pair is provably disjoint. It must not
require an overlap or an uncovered individual in any particular state.
General proofs that an incomplete set necessarily covers its general
remain deferred. Apply the direct structural checks in §3.1.2.
Coverage applies equally when those instances are classifiers. The
[rule for introducing types in a state](instances-extension.md#34-when-a-state-may-introduce-a-type)
is independent of coverage. The following cases admit direct proofs.

- Equality with distinct literals on one single-valued attribute implies
  disjointness.
- Testing every literal of a mandatory single-valued enumeration covers
  the domain.
- Complementary comparisons such as `a < c` and `a >= c` on a mandatory
  single-valued number prove both properties.

Compare predicates over the same candidate domain. For a mixed set,
include the membership of ordinary specifics in the check. A static
counterexample must identify an admissible witness, such as an age
of 16 for overlapping limits of 18 and 21. If the general is a
categorizer whose list of types is
[closed](instances-extension.md#36-closing-a-higher-order-extension), no further type can
be a witness, so leave the set to populations. A list that is
only `disjoint` leaves room for others. Use `defined-specifics-overlap`
or `defined-specifics-incomplete`. Check undecided cases and ordinary
specifics on populations. Report `coverage-violated` for an instance that
a `complete` set leaves uncovered and `disjointness-violated` for one in
several specifics of a `disjoint` set.

```tonto
kind Person {
    ageInYears: number
}

phase Child specializes Person
phase Adult specializes Person

disjoint complete genset LifeStage {
    general Person
    specifics Child, Adult
}
```

```tonto
definition: Child iff ageInYears < 18
definition: Adult iff ageInYears >= 18
```

This is the standard shape of a phase partition given by definitions. Both predicates read one intrinsic attribute, and their comparisons are complementary.

If `ageInYears` were optional, both comparisons would be errors (§8.4.3).
Written as `some a: ageInYears | a < 18` and `some a: ageInYears | a >= 18`,
they leave out a person without an age. Warn with
`defined-specifics-incomplete` when absence is the only potential gap.
Offer `[1]` if a mandatory age would be appropriate. An actual uncovered
person gives `coverage-violated`.

Section 2.13 uses declared completeness even for ordinary specifics.
Check coverage and any declared disjointness independently of the
computed links. An empty set of values cannot establish membership
in a missing specific.

## 9. Evaluating a state

### 9.1 Evaluation model

The following procedure checks a state against the ontology's axioms.
It relies on the completeness of the state. Applying it to a partial
description could turn a missing fact into an unwarranted negative
conclusion (§1.2).

Use the same semantics for eager evaluation, caching and on-demand
queries. Evaluate every definition over its domain in one interpretation.
A value supplied in another state cannot fill a gap in this one.

### 9.2 Built-in navigation

Use one interpreted membership relation for `types` and its inverse
`instances`. Include specialization consequences as definitions become
available. For `supertypes` and `subtypes`, use the two directions of
proper specialization (§3.2). Include state-local classifiers and
deduplicate results across all paths. Preserve declaration sources
separately. Adding or omitting a redundant RDF subclass triple must
leave navigation unchanged.

Evaluate applications against these same extensions. For `C(x)`, test
the interpreted membership of the argument, including specialization
consequences. For `R(x, y)`, test the ordered pair in the relation.
An empty argument makes the test false before either lookup.

**RDF input.** Read domain memberships expressed by `rdf:type`,
ontology `instanceOf` entries and `@instantiation` properties into the
same interpretation. An asserted property tuple `(x,t)` contributes
the claim `I(x,t)` and requires both endpoint types (§3.1.2). Retain
the original tuple for checking even when an endpoint is invalid.
Deduplicate memberships while retaining each source of the claim.
Keep RDF schema vocabulary out of the domain membership index.

If `t` has a definition, either spelling of `I(x,t)` is a claim to
check against the computed membership. Neither may establish that
membership during evaluation. If `t` is ordinary, the property can
supply the membership just as `rdf:type` can. Conversely, compute
all property pairs from the interpreted memberships in the two domains.
An omitted property triple is harmless when membership supplies the
pair. Count it once even if both representations occur. This procedure
uses §9.5 before any inference that could obscure the origin of a claim.

### 9.3 Closure evaluation

For `+`, initialize a worklist with the first-step targets. For `*`,
initialize it with the starting entities. On removing an entity, add it
to the result and enqueue its successors only if it has not already been
processed. This terminates on a finite graph and lets a positive-length
cycle reach its starting entity.

### 9.4 Comprehension evaluation

Enumerate the binding domain from §6, retaining each member for which
the predicate holds. For `x: E`, evaluate `E` once for each enclosing
binding. Evaluate `E[P]` as the comprehension it stands for. Indexes and query rewrites may avoid a full scan.
They must preserve distinct results, empty domains and the enclosing
receiver.

When a navigation relies on a membership test in the same conjunction
(§8.2.4), establish that membership before evaluating the dependent
read, regardless of the written order. A diesel truck outside
BatteryElectricVehicle makes the conjunction false. It requires no
battery value. Keep the original quantifier domain too. Under `all`
that diesel truck would be a counterexample to the conjunction.

For [implication](#825-refinement-through-implication), establish the
memberships needed for a read before evaluating it, whichever side
contains the read. The diesel truck satisfies the first query by a
false antecedent and its contrapositive by a true consequent. Neither
requires its battery capacity. The quantifier still ranges over all
trucks.

For the [equivalent disjunction](#826-refinement-within-a-disjunction),
establish the required memberships before any dependent read. A true
disjunct suffices for the whole formula. In either order the diesel
truck satisfies it without a battery read. In §8.2.7 a vehicle outside
either classification satisfies the first disjunct, so neither
attribute is needed.

### 9.5 Evaluation order

Resolve ontology axioms in their declaring scopes. A name supplied by
a state cannot change what an ontology expression refers to. Assemble
the candidate classifiers for the state before finalizing the dependency
graph (§8.3). Resolve and type-check definitions and elaborations.
In §7.6 the graph has only one edge.

```text
Worker.isEmployedBy → Worker
```

The relation ranges over workers and organizations. Only `Worker` has
a definition, so only that domain requires an edge. Both definitions
read asserted mediations. The `Worker` endpoint annotations impose
checks on the result.

1. Load the population and the ontology's assertions, including imports.
   Normalize inverse pairs (§2.6) and membership claims (§9.2). Set
   aside claims about defined memberships, tuples and values, including
   tuples of associations defined by §2.13. Retain raw asserted links
   and ordinary memberships.
2. Establish the candidate universe and the natures of its entities.
   Include classifier entities even when their own extensions are empty.
   Include implied specializations (§3.2) across the assembled
   classifiers and apply power type membership.
   Establish ordinary memberships, including ordinary supertypes required
   by asserted classifications in defined types (§2.9), and inclusions
   between ordinary relations. Include forced classifications by
   [elimination](instances-extension.md#37-identity-and-joint-classification)
   before their dependents. Track their grounds as for other
   classification dependencies. Keep
   every consequence about a defined extension as an obligation for
   independent checking. In §2.9, `Corolla` enters the `CarModel` domain
   but the assertion cannot supply the powertrain needed by the predicate.
3. Evaluate in dependency order, prerequisites first. For each result,
   update the corresponding membership, link or value indexes, including
   inverse navigation and ordinary specialization consequences subject
   to §2.11. For a type, apply all domain restrictions in §2.1. Where
   §8.3.1 applies, compute `U` from independent inputs before evaluating
   the guarded associations. Keep witness pairs out of the link indexes.
   For a relation, include exactly the pairs in the two domains that
   satisfy its predicate. An implementation may join the participants
   through a common witness instead of enumerating every pair. For
   §2.13, union the oriented pairs after computing all contributors.
   Retain the contributing ends for each pair so an overlap disagreement
   can identify the receiver, ends and differences (§2.12). Preserve
   the original asserted facts for endpoint and contradiction checks.
   Evaluate one definition for both inverse orientations, reversing
   pairs as appropriate. An auxiliary can be expanded or cached with
   its bindings. It never contributes a separate population.
4. Check the completed instantiation relation against the structural
   order rules, including memberships obtained through definitions.
   For each type introduced in a state, use this same relation to
   [check higher-order membership](instances-extension.md#34-when-a-state-may-introduce-a-type).
   Check the required ultimate sortals and common subtype memberships
   after all contributions and independent consequences are available.
   Check that no parts form a cycle, reading together the links of every
   relation with a diamond or a parthood stereotype, from whole to part.
   Report `parthood-cycle` with the individuals in it. Proper parthood is
   irreflexive and transitive on individuals in general, although
   componenthood and membership are not transitive themselves. Derive
   no further parts from this. Report `constitution-cycle` likewise for
   the links of every `@constitution`, which is asymmetric and transitive,
   `inherence-cycle` for those of every `@characterization`, and
   `historical-dependence-cycle` for those of every `@historicalDependence`.
   Check that each relator is linked by its mediations to two individuals
   or more, and report `relator-binds-one` otherwise. Leave this out if a
   multiplicity asks for a value that is missing, or if the ontology
   allows one individual at most, which `relator-mediates-one` reports.
   Report `depends-on-bearer` if an extrinsic mode is linked by an
   `@externalDependence` to what it inheres in. Compare the values of
   `@begin` and `@end` attributes of type `date`, or of type `datetime`:
   those of one individual (`end-before-beginning`), those of an event and
   of each of its parts (`part-outside-event`), and those of an event or
   process and of each participant, whose life has to overlap with it
   (`participant-outside-event`). Draw no conclusion where a value is
   absent. This includes individuals that have
   [ceased to exist](temporal-integration.md#what-has-ceased-to-exist), which no other check
   counts among the instances of a type. The [exports](logic-exports.md) state the same conditions.
   Count every declared literal of an enumeration for a multiplicity at
   the opposite end. The values of a datatype cannot be listed, so count
   those that occur at that end in the state.
   Check the claims from step 1 and the obligations from step 2. Check
   endpoint types, multiplicities, specialization, `subsets`, `redefines`,
   grounding conditions, generalization sets and the remaining structural
   rules. Include bounds on computed `@instantiation` pairs. For §8.3.1
   recheck the original membership condition against the completed
   relation. For each required individual outside `U`, report the
   original endpoint violation (§2.8), identifying the requiring link and
   the failed candidate restriction or missing qualifying path.
   A failed check cannot authorize further membership or links.
5. Evaluate class and package invariants on the completed interpretation.
   Report the receiver or binding and the values that explain a failure.
6. If nothing is wrong, evaluate the conjectures (§2.10.2). One that is
   false is refuted. The interpretation remains admissible. An independence
   claim (§2.10.3) is about two interpretations, so evaluating one
   reports nothing.

### 9.6 Interpretations and time

A state can be supplied as a finite graph in the gUFO export's
vocabulary or through the proposed [state declaration](instances-extension.md#2-states).
Take the classifiers from the ontology and its imports. A state may
introduce additional classifiers only as instances of higher-order
types. Derive specialization from Tonto's rules (§3.2). An arbitrary
RDF subclass triple alone cannot establish an essential refinement.

Report results relative to the supplied state. For example,
`no contracts` succeeds when the input and applicable definitions
supply no contract for that receiver. An incomplete graph cannot
establish absence in the world.

The initial implementation checks the form of definitions (§8.7)
and verifies states. Keep two further questions separate.

- **Temporal verification** uses states, transitions and evidence
  of earlier qualification. For example,
  removing a graduation from a surviving person's `addOnly graduations`
  violates the flag. If it was their only graduation, losing the
  resulting `Graduate` membership also violates historical persistence.
  Either state alone could satisfy the defining equivalence.
- **Modal verification** concerns possibilities. Observing an employee
  remain employed throughout a history cannot establish whether that
  person could have ceased to be an employee while continuing to exist.

In a [history](temporal-integration.md#4-temporal-interpretation), use
a fixed domain of identities and evaluate typed quantifiers over the
selected instant's extensions. A bound variable still denotes one
entity after it leaves the state. Translating it to the empty set
would make inclusion vacuously true. A binding `x: E` ranges over the
values of `E` at the selected instant, including a participant in a
settled event who is no longer present. Use a single relation extension
for navigation, inverse lookup, application and applicable bounds.
Preserve [settled links](temporal-integration.md#settled-participation)
in both directions even when current endpoint populations shrink.
Other cases such as an ordinary loan follow their current grounds.
Types [are timeless or persist from creation](temporal-integration.md#classifier-lifetimes). Withdrawal
of a format's approval can change a restriction to approved formats
while leaving the format of a settled examination intact.

An [occurring event](temporal-integration.md#event-definitions-and-invariants)
is absent from every type extension. At completion, apply the ordinary
candidate and definition rules. Evaluate event invariants, attribute
equations and bounds from then onward. Start comparisons of `const`
values at completion. A standalone state checks its events as completed.

Use the [timing of definitions](temporal-integration.md#event-definitions-and-invariants)
during dependency evaluation. Retain computed settled pairs and their
evidence across states. Recompute the historical roles they ground over
the current candidate domain. Evaluate ordinary invariants and conjectures
at each applicable state with those same extensions. A failed transition
is distinct from a failed invariant at either end. General temporal and
modal verification remain outside the initial implementation (§13).

### 9.7 What the gUFO export writes

The preview implements this section, and the [mapping](gufo-mapping.md#19-axioms)
describes the result.

The gUFO mapping distinguishes the ontology's
[“at some time” reading](gufo-mapping.md#3-the-reading-of-time) from
the [snapshot layer](gufo-mapping.md#18-the-snapshot-layer) used to
check a single state. The name **snapshot layer** and the `--snapshot`
option belong to the gUFO export. Keep the layer's OWL module and
its companion SHACL shapes distinct. Generating the layer must leave
the ontology unchanged.

Use the resolved axioms of every document. Expand auxiliaries with their lexical bindings before translation.
No auxiliary gets a class, property or other term in the gUFO export.

**Partitioning.** Apply the [exact-one test](design-decisions/verification.md#ver-07-when-the-gufo-export-asserts-partitioning)
across all instances of the categorizer. An ontology invariant
equating `H.instances` with the listed specifics of a complete disjoint
generalization set establishes `gufo:partitions` even without a matching
association. A subset assertion or an equality observed in one state
leaves open the possibility of overlapping unlisted classifiers.

**Snapshot layer.** Include every definition and invariant. Generate
SHACL rules or equivalent SPARQL `CONSTRUCT` queries for memberships,
association pairs and attribute values. Run them in §9.5 order, keeping
claims separate. A merge with the original graph before checking would
let a false claim verify itself. Use SHACL-SPARQL constraints for the
concrete checks, including package invariants even when there are no
class instances.

For §8.3.1 use local query bindings or private intermediate relations
for witnesses. Compute membership before emitting the guarded pairs.
Retain all asserted endpoint evidence for the checks. A witness alone
must never appear as an association triple.

For a covering union, construct general pairs from computed specialized
pairs in the selected orientations. Check exact redefinition on each
applicable domain, including overlaps. Keep asserted general pairs out
of that computation. In the accumulated ontology retain the sound
subproperty inclusions. These express only the direction from each
specialization to the general relation.

For `@instantiation`, implement the correspondence in §9.2 in both
directions before checking bounds. The existing [gUFO mapping,
§7](gufo-mapping.md#7-types-of-types) keeps an RDF property alongside
`rdf:type`. OWL 2 DL alone cannot express their correspondence for a
variable classifier. When evaluating a state, supply missing
pairs before running shapes that currently count only explicit links.

A path can use SPARQL sequence `p1/p2`, inverse `^p`, and closure `p+`
or `p*` over the corresponding edges. Preserve set semantics, including
distinct counts when several paths reach one target. Translate equality
as equality of whole sets. A match between one pair of values cannot
establish that two sets are equal.

Apply §5.1 to both asserted and computed values. For example, the
[gUFO mapping](gufo-mapping.md#181-shapes) admits both `xsd:integer`
and `xsd:decimal` for `number`. The literals `1`, `1.0` and
`"01"^^xsd:integer` are three [RDF terms](https://www.w3.org/TR/rdf11-concepts/#section-Graph-Literal)
for one number. A raw [SPARQL DISTINCT](https://www.w3.org/TR/sparql11-query/#modDistinct)
can therefore overcount. Casting all three terms to `xsd:decimal`
alone can leave distinct spellings. Use one representative per Tonto
value in the evaluation graph or compare by value when matching and
counting.
Apply the same rule to SHACL bounds. Retain the original literals
and their sources for diagnostics.

Translate a predicate application as an existence test over the
interpreted membership or relation. Bind the arguments inside that
test so an absent argument makes it false without removing the enclosing
solution. This matters under negation, where the enclosing formula may
then hold.

Check `unique` in the snapshot layer too, for a declared attribute as well as
for an invariant. An `owl:hasKey` axiom in the accumulated ontology would let a
reasoner identify two successive appointments of one provider at one hospital,
or two vehicles that had one plate at different times.

**Ontology.** Emit only axioms that hold for facts accumulated over time
and meet the existing OWL 2 DL restrictions. For an exact equivalence,
evaluating on the accumulated graph must give the union of the per-instant
results. In particular, several witnesses found in that graph may have
existed at different times.

| Form | What can be written |
|---|---|
| Classifier defined by existence along one path or a union of paths | `owl:equivalentClass` with the candidate domain and existential restrictions when the witnesses coincide in time |
| Relation whose predicate is equivalent to membership in a path | `owl:propertyChainAxiom` where sound and allowed by the [gUFO alignment rules](gufo-mapping.md#92-alignment-with-gufo). This implies the association from the path in one direction only |
| Definition lacking a sound translation | Retain independent structural axioms, withhold the definition and report the omission |

For a relation, prove that every pair reached by the proposed chain
satisfies the predicate. A shared employment witness in §2.3 suffices.
If the predicate also requires a particular kind of contract, emitting
the unqualified chain could entail extra pairs. Withhold it in that case.
Likewise, withhold the chain for `ownsRegisteredCar` (§2.7.1). The
inherited mediations alone enforce neither `RegisteredOwnership` nor
`Car`. Keep both tests in the query over the state.

For the path cases, require each step after the first to stay fixed
while its intermediate entity exists. Check the candidate domain and
any type filter as well. Rigid membership suffices for an existing
witness. For historical membership, show that the path and membership
overlap. A link that ended before a historical role began would fail
that test. A filter on a mutable classification may likewise combine
facts from different instants.

In §7.6, each employment or contract identifies a worker at the instant
it holds, and every worker has at least one of them. The ontology can
therefore express the equivalence for `Worker`. For `isEmployedBy`, the
property chain cannot exclude a claimed employer without an employment.
Check exactness when evaluating each state.

Withhold definitions using negation, `no`, `one`, `all`, `implies`,
`else`, a nested `iff`, set difference, independent conjuncts, counts or
comparisons of mutable values under this translation. For example, the
accumulated graph may contain both a person's childhood and adult ages.
Check the partition in §8.8 in each state.

## 10. Satisfiability and entailment

A verifier can ask whether the axioms admit any interpretation
(**satisfiability**) or whether every admissible interpretation satisfies
a proposed consequence (**entailment**). To challenge an entailment,
look for an interpretation satisfying the axioms and falsifying the
consequence. A state supplies one particular interpretation. A
[conjecture](#2102-conjectures) proposes such a consequence. An
[independence claim](#2103-independence-claims) says that neither a formula nor its
negation is one, so it takes two interpretations.

Fix the [scope of the question](logic-exports.md#scope-of-a-proof) before
drawing these conclusions. Evaluation uses one interpretation of the
operators with the evidence available at the selected state. A theorem
about all standalone interpretations may rely on an endpoint restriction
that a position in a history does not satisfy. For a conjecture about all
reachable states, supply an admissible history reaching the counterexample.
For independence use the same assumptions for both witnesses. For a
transition, check both populations, shared identities and the step rules.

For example, take §1 with Ana known to be a person with a contract.
With only the invariant, an interpretation in which she is outside
`Worker` is a counterexample to sufficiency. Adding the definition
excludes every such interpretation. The endpoint axioms in §7.6
would also exclude it.

For a standalone interpretation, given a type `C` with candidate domain
`D` and predicate `P`, a relation
`R` from `A` to `B` with predicate `Q`, and an attribute `F` on `O` with
value expression `V`, require the following equivalences.

```text
x instantiates C    ⇔ x belongs to D and P(x) holds
(a, b) belongs to R ⇔ a instantiates A and b instantiates B and Q(a, b) holds
(o, v) belongs to F ⇔ o belongs to O and v belongs to V(o)
```

Interpret each predicate only on its declared domain. An asserted pair
outside the endpoint types contradicts the second equivalence. Report
that pair even if an evaluator visited only well-typed candidates.
Check the attribute value type, all bounds and each invariant separately.

**History form for settled relations.** Orient the pair with the
settling event e second. Let c be its completion, B the event type
and A the other endpoint type. For a defined relation R use

```text
R(x,e) at t  ⇔  e has completed by t
                 and B(e) at c
                 and x qualified for A at the relevant time for R and e
                 and Q(x,e) at c
```

Use the [qualification rule](temporal-integration.md#settled-participation)
for the relation. Bind x to its identity even if it has already left
A at c. Evaluate the predicate at completion, with any explicit typed
quantifiers ranging over their extensions then. In §7.8 the settled
legs and their runners establish `p in r.legs.runner`. A subsequent
death cannot remove that pair. Before completion there is no pair.
Reverse the same pairs for inverse navigation.

This changes no permission in §8.7. Any relation fixed at the completion
of an event can have a predicate, whatever its stereotype
([REL-50](design-decisions/relational-language.md#rel-50-a-relation-of-any-stereotype-can-be-defined)).
For an asserted link require the same timing and qualification and
the supplied evidence of the link itself. Keep §3.1.2's current
endpoint restriction for `@instantiation`.

Keep instantiation distinct from specialization, enforce acyclicity
of proper specialization and encode closure as reachability, including
the identity case for `*`. Preserve higher-order memberships and their
specialization consequences. Use the same `I` for every occurrence of
instantiation, including the two directions of §3.1.2. Constrain `I`
by the order rules of §3.1. A blanket acyclicity axiom on `I` would
exclude valid interpretations with orderless types. Include ontology
assertions about defined types as axioms alongside their equivalences.
Enforce the inclusions and receiver-specific equalities in §2.12.
These requirements describe the intended semantics for a future
verifier. State evaluation requires no search over interpretations.

For modal verification, require possible instantiation for every type
and the witnesses specified by the [generalization set defaults](language-design.md#possibility-and-the-defaults).
Incompleteness requires a possible gap. Overlap requires a possible
shared instance. Neither a single population nor one history must
contain all these witnesses. Rejecting a direct structural contradiction
requires no general proof procedure.

[Every refinement must preserve each required
possibility](design-decisions/verification.md#ver-09-refinements-preserve-possibility-commitments).
For an import, evaluate the requirement under the combined axioms.
The witness may change. A refinement that excludes every witness for
even one commitment is inconsistent. A standalone state need not
exhibit any particular witness.

For example, declaring the role [MultiBikeBorrower](ontological-commitments.md#what-a-new-declaration-can-change)
requires that it be possible to instantiate it. Limiting everyone to
one bicycle would make this role impossible in the fleet. The unbounded
multiplicity alone makes no such commitment. A future
[`possibility` declaration](ontological-commitments.md#deferred-extension)
could express the commitment directly. That extension is deferred.

Distinguish a violation in a supplied population from a counterexample
found by searching possible populations. Report the witnesses and, for
bounded search, the scope of each domain. Finding no counterexample
within a bound proves nothing outside it. An acyclic dependency graph
establishes an evaluation order alone.

### 10.1 Types without possible instances

Every type must be able to have instances. Axioms can exclude them all without
their author noticing. Suppose that a disjoint set divides planets into
`TerrestrialPlanet`, `GasGiant` and `IceGiant`, and that ice giants are defined as
follows.

```tonto
definition: IceGiant iff not GasGiant(self)
```

The definition makes every terrestrial planet an ice giant, and the disjoint
set forbids that. No planet can be terrestrial. Report this as
`type-always-empty`.

A checker finds such a case without a search over states. It reads every axiom
that concerns all instances of a type as a statement about one individual, and
adds what the ontology declares of it: specializations, ultimate
sortals, generalization sets and multiplicities. If the statements exclude that
the individual instantiates the type, no state has an instance of it. This
reasoning uses connectives and counts. It performs no arithmetic and compares no
second individual, so a type of which nothing is reported can still be empty.
A theorem prover does both, and [`tonto prove`](logic-exports.md#5-proving-a-conjecture)
reports each type that no state can have an instance of, and
[why](logic-exports.md#51-which-axioms-are-in-conflict).

Name the axioms and declarations that the conclusion needs, and report it at
one of the axioms. Leave out the subtypes of an empty type. A type
whose mandatory end requires an instance of an empty one is empty as well, so
mention it in the same report. Neither a conjecture nor an independence claim is a premise. If the
declarations suffice without any axiom, the report belongs to the checks of the
ontology ([VER-15](design-decisions/verification.md#ver-15-a-type-that-the-axioms-leave-empty-is-a-warning)).

### 10.2 Invariants that say nothing new

An invariant can follow from the declarations or from other axioms. A galaxy has
`[2..*]` stars, so `invariant enough: #stars >= 1` excludes no state. Report this as
`invariant-redundant`, a hint, with the declarations and axioms that the
invariant follows from.

The same statements about one individual decide it. Assume all of them except those of the
invariant, together with the opposite of what the invariant says. If that is impossible, the
invariant follows. What takes arithmetic or a second individual is not found, so
an invariant of which nothing is reported can still be redundant. `tonto prove --invariants`
asks a prover about each of them ([logic exports](logic-exports.md#52-invariants-that-say-nothing-new)).

Of two invariants that say the same, report the later one. All that are reported can then go
together, and each is explained by what remains. An invariant whose condition nothing can satisfy
is reported as saying nothing. Do not report

- an invariant about a type without possible instances, since that is what `type-always-empty` reports,
- an invariant if the axioms contradict each other, since everything then follows,
- the invariant that closes the list of the instances of a categorizer, since both exports read it.

See [VER-18](design-decisions/verification.md#ver-18-a-redundant-invariant-is-pointed-out-not-reported-as-wrong).

## 11. Conformance tests

Test the logical consequences, evaluation results and diagnostics. Each row assumes the necessary
surrounding declarations. The rows specify future implementation tests.
For current-parser regression tests, retain the underlying structural
models separately from the proposed syntax.

### 11.1 Axioms, navigation and scope

| Test | Expected result |
|---|---|
| §1 with Ana a person and her contract given, only the invariant in force | Her being a worker remains undecided |
| Same facts with the type definition | Ana necessarily instantiates `Worker` |
| §1 with only Ana's `Worker` membership and the definition | Employment or contract follows. Neither disjunct alone follows |
| §1 with only Ana's `Person` membership | Neither membership in `Worker` nor its negation follows |
| §2.3 with an asserted `worksFor` pair | Some employment must bind them |
| §2.4 with total 11 and subtotal 8 | Shipping cost must be 3 |
| `parent+` | One-or-more-step reachability |
| `parent*` | Includes source and reachable targets |
| `parent+ + relatedUnits` | Closure followed by union |
| `self.supertypes` and `self.supertypes+` | Both give all proper supertypes |
| `self.subtypes` and `self.subtypes+` | Both give all proper subtypes |
| `self.supertypes*` and `self.subtypes*` | Each adds the source classifier, even when there are no proper relatives in that direction |
| `self.instances` | Interpreted instances, including membership inherited through specialization |
| `self.types` | Interpreted types, including membership inherited through specialization |
| `Person` in expression position | The classifier entity itself |
| `{ p: Person \| some p.birthDate }` | Typed comprehension |
| Higher-order comprehension | Returns classifier values |
| `x.types+` | Reachability up instantiation chains. Contains classifiers `x` does not instantiate |
| `p.instances` with `p` statically an individual of a first-order class | `expression-type-mismatch` |
| Classifier definition with `iff` | Exact membership equivalence over the candidate domain |
| `TeachingAssistant` in §2.1 with a teaching assignment, only one required supertype and no claim of membership | Outside the domain. A candidate with both supertypes and the assignment qualifies |
| `Agent` in §2.1 | Test the functional complexes in SocialEntity. Exactly those instantiating Person or Organization qualify |
| Root category `of functional-complexes, events` | Both natures supply candidates. A quality is outside the domain |
| `iff some parent+ {}` | Syntax error. Closure ends the predicate, and no axiom begins with a brace |
| `role Worker specializes Person iff …`, `total: number = …` or an `invariant` in a `.tonto` file | Syntax error. Say that it belongs in a document of axioms (§2.5.1) |
| A definition of a type or a relation with `=` | Syntax error. An equation defines an attribute, or an association through a named end (§2.6.1) |
| `parent + {self}` and `parent + { p: Person \| p != self }` | Union with a set literal and with a comprehension, respectively |
| A closure ending an axiom, followed by a definition head with `iff`, an equation, an invariant, a `let`, a `context` block or an individual | Closure ends the axiom. The next one is separate |
| `definition: ancestorCount = #parent+` followed by `definition: childCount = #children` in `context OrganizationalUnit` | Two equations. The same for `#(parent+)` |
| `some parent + others(u) iff F` in an invariant | One biconditional whose left side tests a union |
| `context Order { invariant balanced: subtotal + shippingCost = total }` | One invariant over a sum |
| Attribute definition using `=` | Exact value definition with type and cardinality checks |
| `definition: worksFor(e, o) iff …` in §2.3 | Infer `Employee` and `Organization` from the declaration. One predicate determines both ends |
| One employment of Ana at A and another of Bo at B | Neither (Ana, B) nor (Bo, A) follows from these witnesses |
| Two employments of Ana at A | One pair (Ana, A), visible from each end |
| `definition: supervises(x, x) iff …` | `relation-participant-repeated` |
| `self` in an internal relation predicate | `navigation-end-unresolved` |
| `iff e.employments.employer` as a relation predicate | `expression-type-mismatch`. A set of organizations cannot serve as a formula |
| `iff o in e.employments.employer` | Equivalent to the shared-witness predicate in §2.3 |
| Invariant with the same predicate as a defined type | Constraint only. It does not define membership |
| Closure over cyclic finite relation | Evaluation terminates |
| Defined type over asserted mediation | No spurious computational cycle |
| Cyclic definitions | Dependency error |
| `definition: Leader iff some p: Person \| p.manager = self` for a role of Person | Accepted. Enumerating `Person` does not depend on `Leader` |
| A positive cycle remaining after §8.3.1, including one through an `inverseOf` reference | `definition-cycle`. No fixed point is chosen |
| `unit.parent+` versus `unit.(parent.parent)+` | The first repeats a single step. Reject the second. A named end of a defined relation may be repeated |
| Defined association multiplicity violation | Verification counterexample |
| User-defined end named `instances` | `builtin-navigation-name-reused` error |
| Candidate outside a defined type's domain satisfies its predicate | Not classified as an instance |
| Candidate inside the domain satisfies the `iff` predicate | Must instantiate the defined type |
| Candidate inside the domain fails the predicate | Must not instantiate the defined type |
| Asserted pair outside a defined relation’s endpoint types | `endpoint-type-violated` with the pair, or `membership-contradicts-definition` if the type at that end is defined. No silent filtering |
| `.types` includes specialization-entitled membership | Included in interpreted typing |
| `.instances` includes instances inherited from a subtype | Included in interpreted extension |
| Poodle, Dog and Animal in §3.2, with or without a redundant declaration | `Poodle.supertypes = {Dog, Animal}` and `Animal.subtypes = {Dog, Poodle}` |
| `Poodle.supertypes - Poodle.supertypes.supertypes` in that hierarchy | Only Dog |
| `self.parent*` with no parent edge | Singleton set containing `self` |
| `self.parent+` with no parent edge | Empty set |
| Unqualified `parent+` in a context with `self` | Equivalent to `self.parent+` |
| Unqualified outer attribute inside a comprehension | Resolves against enclosing `self` |
| Member of a comprehension variable inherited from two unrelated ends of one name | `short-reference-ambiguous`. No guessed binding |
| Asserted mediation endpoint typed by defined type | Evidence is readable before membership validation |
| Defined relation depends on its own closure | Rejected as a definition cycle |
| `shop.Customer.instances` in an expression | Qualified classifier name, then navigation |
| `Person.graduatedIn` in a `derivedFrom` clause | Qualified relation reference, unchanged |
| `e.worksFor` for the association in §2.3 | `navigation-by-relation-name`, with `e.employers` offered |
| `Person.employers` in an expression, `Person` first-order | `member-navigated-from-classifier`, with `Person.instances.employers` offered |
| `Corolla.listPrice` where `Corolla` instantiates `ProductType`, which owns `listPrice` | Navigation from the classifier `Corolla` |
| Path head names both a used package and a member of `self` | Resolves to the package. `path-head-hides-member` warning, `self.` form offered |
| `bike.builtOn` in `context Loan`, with an individual also named `bike` | Reads the end of the loan. `member-hides-declaration` warning. In a relation predicate, which has no receiver, `bike` is the individual |
| A classifier `Person` and an end named `Person`, in `Person(x)` or `some p: Person \| F` | The classifier in both cases |
| Comprehension variable named like an import alias | `bound-variable-names-namespace` error |
| `some Truck: Vehicle \| Truck(t)`, or an auxiliary parameter named `Truck` | `parameter-names-declaration` |
| `status = closed` in `context Loan`, with a Boolean attribute `closed` and a status literal `closed` | Reads the attribute. `expression-type-mismatch`, with the qualified literal offered. Without the attribute, the literal |
| `powertrain = electric`, with an individual also named `electric` | The literal |
| `BatteryElectricVehicle(self) implies batteryCapacityKWh > 0` in `context Vehicle` of §8.2.1 | `navigation-end-unresolved`. Accept `self.batteryCapacityKWh` |

### 11.2 Grounding, membership and migration

| Test | Expected result |
|---|---|
| `@material … derivedFrom Employment`, one exact mediation per end | One employment witnesses the pair (§2.3) |
| Self material relation over two same-typed mediations in one file | Earlier mediation supplies the source |
| Same, with the mediations in two files | No elaboration. `material-cardinality-ambiguous` with each candidate offered |
| One file for the mediations, and `supervisedBy` as `inverseOf supervises`, declared after it, before it or in another file | `supervisedBy` reads the mediations crossed in every case, whichever of the two names the ground |
| Each of the two says `inverseOf` of the other | The later one reads crossed. In different files, no elaboration and `material-cardinality-ambiguous` |
| The named ground redefines one of its inherited mediations | One path, through the redefining mediation. With `subsets` instead, `material-cardinality-ambiguous` |
| Self material relation over one mediation with end `(const spouses)` `[2]` | No elaboration and no ambiguity warning. An explicit `iff` supplies the definition |
| `@material … derivedFrom BrandLoyalty` (extrinsic mode) | One loyalty has the person as bearer and the brand as dependence target (§2.7.2) |
| `ownsRegisteredCar` in §2.7.1 with one registered car, an unregistered car and a registered truck | Only the registered car qualifies. Keep both filters in the query over the state and withhold the unrestricted OWL chain |
| Each person must have an ownership but none need be registered | The path gives no positive minimum for registered cars |
| One inherited characterization and one inherited external dependence with a unique direction | Restrict the witness to the named extrinsic mode and filter both endpoints |
| Two compatible mediation paths, one inherited | `material-cardinality-ambiguous` if neither the self-relation rule nor an explicit predicate selects the roles |
| `historicalRole … derivedFrom Person.graduatedIn` | Equivalent to `iff some graduations`. Agrees with the gUFO export's `owl:equivalentClass` |
| `historicalRole … derivedFrom BirthInBrazil` with `birth` of multiplicity `[1]` | Equivalent to `iff BirthInBrazil(birth)`. With `[0..1]`, to `iff some b: birth \| BirthInBrazil(b)` |
| `@comparative … derivedFrom Height` without `iff` | No elaboration. Supervenience checked on concrete models |
| `definition: tallerThan(a, b) iff …` grounded in `Height` but reading an unrelated property | `comparative-reads-beyond-ground` error |
| Explicit `iff` beside an elaborating `derivedFrom` | The explicit definition replaces the elaboration |
| `definition: worksFor(e, o) iff o in e.admiredOrganizations` with `derivedFrom Employment`, and a pair without an employment | `definition-exceeds-ground`. Accept the state if each such pair has an employment |
| `HonorsGraduate` in §2.7.3 with one graduate without honors | Accepted. That person is outside the role |
| The same role with `iff some awards` and an award holder who never graduated | `definition-exceeds-ground` |
| Written multiplicity disjoint from the derived one | Error, as `material-cardinality-mismatch` today |
| `definition: worksFor(e, o) iff o in e.employments.employer` on a relation without a stereotype, written `[3]` against an inferred `[1..2]` | `definition-multiplicity-mismatch` |
| The same written `[0..2]` | `definition-multiplicity-weaker`, with `[1..2]` offered |
| Derived multiplicity of `employments.employer` | Composition of the two mediations' bounds |
| `(instanceOf CarModel, ProductType)` or `(: CarModel, ProductType)` in §3.1.1 | `.types` contains both and CatalogType. CarModel supplies identity |
| `instanceOf` listing a type and one of its supertypes | `instance-of-redundant` warning, removal offered |
| `definition: ElectricCarModel iff …` for a subkind of CarModel | Candidates are `CarModel`'s instances |
| `self` in a defined type's `iff` | Typed as the classifier being defined. Its ends and its supertypes' ends resolve |
| `definition: Worker iff some (employments + contracts)` with `Worker`-typed mediations | Membership computed from the asserted tuples. No cycle |
| A defined type's `iff` reading a defined attribute of that same classifier | `definition-cycle` |
| `name: derived number` (former flag) | `legacy-derived-flag` warning. Flag removal offered, not batch-safe |
| `definition: total = …` | Defined attribute |
| `total: number` | Attribute constrained by its type and multiplicity alone |
| `definition: total =` | Syntax error. The expression is missing |
| A class or relation named `instances` | Accepted |
| `x.types` in an expression | Built-in navigation, although `types` is a keyword |
| An end named `some`, navigated as `self.some` | Navigation. A bare `some` is the operator |
| An end named `self` | Error under the name rules in §3.3 |
| A relation named `invariant`, `iff`, or `self` | Accepted |

### 11.3 Expressions and invariants

| Test | Expected result |
|---|---|
| `Employee(p)` for `p: Person` | Tests whether this person instantiates the role |
| `Person(p)` when `p` instantiates `Employee` in §2.3 and `Employee` specializes `Person` | True by specialization |
| `CarModel(Corolla)` and `Corolla(c)` | The former concerns the model, the latter the car |
| `some t: CarModel \| t(c)` | Applies the classifier bound to `t` |
| `some worksFor: Rank \| worksFor(e, o)` | Two arguments select the relation `worksFor`, not the variable |
| `worksFor(e, o)` and `Employee.worksFor(e, o)` with a unique visible relation | Same ordered pair, even without named ends |
| Two visible relations called `worksFor` and an unqualified application | `predicate-ambiguous`. Offer source qualification |
| `worksFor(e)` with only the binary relation in scope | `predicate-unresolved` |
| `Person(42)` or `CarModel(c)` for an individual car `c` | `expression-type-mismatch` |
| `C(x)` or `R(x, y)` with an argument that may be absent | `operand-may-be-absent` in an axiom. In a query a warning, then false. Negating the application yields true |
| `Dog(pet)` with an optional `pet` | `operand-may-be-absent`. Accept `some pet[Dog]`, `some pet and Dog(pet)` and `no pet or Dog(pet)` |
| `pets[Dog]`, `pets & Dog.instances` and `{ p: pets \| Dog(p) }` | Same set, type, bounds and dependencies |
| `ownerships[RegisteredOwnership].vehicle[Car]` in §2.6.1 | The cars reached by registered ownerships only |
| `{ s: BikeStyle \| #bikes[s] > 1 }` | The styles of which there are several bikes |
| `loans[openEnded]` in §5.7 | The loans without a due date. The same as `{ l: loans \| no l.dueOn }` |
| `some pet[Dog] and pet[Dog].licenseNumber > 0`, with a mandatory `licenseNumber` on `Dog` | Accepted. With `some pet` instead, `operand-may-be-absent` |
| `parent+[Retired]` and `parent[Retired]+` | The first selects among all ancestors. The second is a syntax error |
| `loans[no dueOn]` | Syntax error. Offer `{ l: loans \| no l.dueOn }` |
| `pets[Missing]`, `pets[worksFor]` and `pets[ownedBy]` where `ownedBy` is an auxiliary with two parameters | `predicate-unresolved` for the first two and `auxiliary-arity-mismatch` |
| `Dog(pet) and Friendly(pet)` | `operand-may-be-absent` for both. Neither application shows that the pet exists |
| `GraduationInBrazil(graduations)` with `graduations` of multiplicity `[*]` | `operand-may-be-multivalued` even with one observed event |
| The two quantified formulas in §5.6 with no graduations | False for `some`, true for `all` |
| `Worker(self)` in the definition of `Worker` | `definition-cycle` |
| `worksFor(e, o)` in its own defining formula | `definition-cycle` |
| `some (employments + contracts)` | Parenthesized set accepted |
| `not (ageInYears < 18)` | Parenthesized predicate accepted |
| `some x: T \| F`, `no x: T \| F`, `all x: T \| F`, `one x: T \| F` over empty `T` | False, true, true, false respectively |
| The same four forms with `x: E` and an empty `E` | The same four results |
| Any form with `x in E` for `x: E` | The same result |
| `one E` with zero, one and two distinct values | False, true, false. Same as `#E = 1` |
| `one employers` with two employments at the same organization | True |
| `one a = b` | Syntax error, as for `some a = b` |
| An end named `one`, navigated as `self.one` | Navigation. A bare `one` is the operator |
| `one licenseNumber` in `context CareProvider`, which declares that attribute | `one-restates-multiplicity`. No hint for `one items.sterilizationCycle` |
| `one p: CareProvider \| p.licenseNumber = licenseNumber`, with an optional number | `operand-may-be-absent`. Prefixing `some licenseNumber implies` is accepted, and holds for two providers without a number |
| The first nested formula in §6 with one surgeon on one case and another on two | True, although three pairs satisfy the body |
| `some x: E` or `some x in E` without a bar | Syntax error |
| `all s: scores \| s >= 0` for `scores: number [*]` | Accepted. Repeated scores are one value |
| `some u: parent+ \| F` | Closure, then the body |
| `all x: x.parts \| F` with no enclosing `x` | Unresolved. The variable is not visible in its own domain |
| `some x: (a = b) \| F` | `expression-type-mismatch` |
| `{ m: TruckModel.instances \| BatteryElectricModel(m) }.instances.batteryCapacityKWh` | Accepted, as in §8.2.3 |
| The definition of `C` reads `some x: e \| F`, where `e` is an ordinary end with values in `C` | No cycle from the binding. `some x: C \| x in e and F` gives `definition-cycle` |
| `P iff Q` for each combination of truth values | True exactly when both agree |
| `A implies B iff C`, `A iff B implies C` | `(A implies B) iff C` and `A iff (B implies C)` |
| `A iff B iff C`, or `definition: T iff A(self) iff B(self)` | Syntax error. Accept `definition: T iff (A(self) iff B(self))` |
| `all x: T \| A(x) iff B(x)` as the whole condition of a definition | Accepted. The `iff` belongs to the body of the binding |
| `invariant a: P(x)` before `definition: Q iff F` or `definition: R(u, v) iff F` | The invariant ends and a definition begins |
| `A and some x: T \| B or C` | `A and (some x: T \| (B or C))` |
| `(some x: T \| B) or C` | The disjunction applies outside the quantifier |
| `not all x: T \| A implies B` | `not (all x: T \| (A implies B))` |
| `A iff some x: T \| B iff C` | `A iff (some x: T \| (B iff C))` |
| `some x, y: E \| x != y` with one and two values in `E` | False, true. No diagonal hint |
| `all a, b: staff \| knows(a, b)` | `quantifier-includes-diagonal`. Offer `a != b implies (F)`. Do not apply it |
| `all a, b: staff \| a != b` | The same hint. A bare inequality does not suppress it |
| `all a, b: staff \| a != b implies F` | No hint |
| `no a, b: staff \| conflicts(a, b)` | The hint. Offer `a != b and (F)` |
| `no a, b: staff \| a != b and conflicts(a, b)` | No hint |
| `some a, b: staff \| knows(a, b)` | No hint |
| `one a, b: staff \| worksWith(a, b)` | The hint. No repair. `(x, x)` counts |
| `one a, b: staff \| a != b` | `one-counts-ordered-pairs`. Never true |
| `one a, b: staff \| a != b and a.reportsTo = b` | No hint. The remainder distinguishes order |
| `all a: Surgeon, b: Surgeon \| F` and `all a: staff, b: staff \| F` | The hint |
| `all s: Surgeon, c: SurgicalCase \| F` | No hint |
| `all x: T, y: x.parts \| F` | Same as `all x: T \| all y: x.parts \| F` |
| `some y: x.parts, x: T \| F` with no enclosing `x` | Unresolved. A domain sees only the variables to its left |
| `some x, x: T \| F` | `binding-name-conflict` |
| `{ x, y: T \| F }` | Syntax error. A comprehension binds one variable |
| `one s: Surgeon, c: SurgicalCase \| s in c.staff` with one surgeon on two cases | False. True with one surgeon on one case |
| `one a, b: E \| a != b` | Always false |
| `a iff b` for two sets of entities | `expression-type-mismatch`. Use `=` |
| `x.employee = x.employer`, the same with `!=`, `in`, `subsets`, `&` or `-`, `Organization(x.employee)`, `Organization in x.employee.types` and `x.employee[Organization]` in §2.3 | `expression-type-mismatch`. The two are of different kinds |
| `p = Person` for a person `p`, and an agent of a category `of functional-complexes` compared with an event | `expression-type-mismatch` |
| `a = p` for `a: Agent` and `p: Person`, where Person specializes the category | Accepted |
| `p in {p, o}`, `p != {}` and `no (Adult.instances & Minor.instances)` with the two in a `disjoint` set | Accepted |
| `Agent(a) and Person(a) and a = o` for an organization `o` | `expression-type-mismatch`, from the guarantee of `Person(a)` |
| `Person(Acme)` and `Acme in Person.instances` in a query, with Acme an organization | False. `Acme = Ana` gives `expression-type-mismatch` |
| `canceled iff some canceledOn` with `canceled` optional | `operand-may-be-absent`. `(canceled else false) iff some canceledOn` holds with neither value |
| `definition: BatteryElectricVehicle(v) iff v.batteryCapacityKWh > 0` for `v: Truck` | `navigation-end-unresolved`. Neither operand refines the other |
| `unique provider, hospital` with two appointments of Ana at one hospital | `invariant-violated` once, naming both appointments. Accept one appointment at each of two hospitals |
| The same constraint in a history where one appointment ends before the other begins | Accepted |
| `unique licenseNumber` with two providers without a number | Accepted |
| `unique hospital, badgeNumber` with two appointments at one hospital, one of them without a badge number | Accepted |
| `unique patient, staff` for two cases with the same patient and overlapping, unequal staff | `invariant-violated` with the shared patient and staff. Accept two with the same patient and no staff in common |
| `invariant: unique patient` on SurgicalCase | `unique-restates-multiplicity`. Offer a maximum of one at the other end, or removal of the invariant if it is there already |
| `licenseNumber: unique number [0..1]` with two providers that have one number | `unique-violated` once, naming both. Accept two without a number |
| `invariant: unique licenseNumber` in the context of the class that declares the number | `unique-belongs-to-declaration`. Offer the modifier, or removal of the invariant if it is there already. Accept the invariant in the context of a more specific class |
| `zip: unique string` in a datatype | `unique-on-datatype` |
| `conjecture oneCase: unique patient` and a state with two cases of one patient | `conjecture-refuted` |
| `invariant: unique patient and some staff` or `not unique patient` | Syntax error. `unique` is the whole formula |
| `unique patient`, `disjoint staff, patient` or `acyclic supervisor` in a context, without `invariant:` | Syntax error. Offer `invariant: unique patient`, `invariant: staff disjoint patient` and `invariant: acyclic supervisor` |
| `unique provider, provider` | `constraint-member-repeated` |
| `staff disjoint patient` with Ana in both ends of one case | `invariant-violated` naming Ana. Accept Ana on the staff of one case and the patient of another |
| `E disjoint F` for an empty `E`, `E = F` with elements, and two sets with one element in common | True, false, false |
| `definition: Free iff loans.bike disjoint Reserved.instances` with optional loans | `inclusion-holds-when-empty` warning |
| `staff disjoint leadSurgeon` where `leadSurgeon` subsets `staff` | `disjoint-ends-related`. Offer `no leadSurgeon` |
| `staff disjoint operatingRoom`, a person and a room | `expression-type-mismatch` |
| `Cat disjoint Dog` | `expression-type-mismatch`. The names stand for the types. Offer `Cat.instances disjoint Dog.instances` if the two can have an instance in common |
| `acyclic supervisor` where Ana supervises Bo and Bo supervises Ana, or Ana supervises herself | `invariant-violated` with the cycle |
| `acyclic supervisor` with `supervisor` of multiplicity `[1]` | `acyclic-end-required` |
| `acyclic employers` | `closure-not-repeatable` |
| `definition: acyclic = …` in the context of a type with an attribute `acyclic: boolean` | An equation |
| `invariant: unique patient` at the top level | Syntax error. It needs a context |
| `#employers` with two employments at the same organization | Singleton containing one |
| `units / 0` | Empty set |
| `a-b` and `a - b` | One identifier and a subtraction or difference, respectively |
| `p.birthDate != self.birthDate` in a state that omits both mandatory dates | False, beside a `multiplicity-violated` for each |
| `ageInYears < 18` in a state that omits the mandatory age | False, beside `multiplicity-violated` |
| `startedOn <= dueOn` with an optional `dueOn` | `operand-may-be-absent` in an axiom. A warning and false in a query |
| `all d: dueOn \| startedOn <= d` and `some d: dueOn \| startedOn <= d`, no due date | True, false |
| `some dueOn and startedOn <= dueOn`, in either order | Accepted |
| `no dueOn or startedOn <= dueOn`, `some dueOn implies startedOn <= dueOn` | Accepted |
| `not (dueOn < startedOn)` | `operand-may-be-absent` |
| `units < 5 and units > 3` with optional `units` | `operand-may-be-absent` for both. Prefixing `some units and` accepts both |
| `some a.b and a.b.c < 5`, `b` optional and `c` mandatory | Accepted |
| `leadSurgeon in staff` with an optional lead surgeon | `operand-may-be-absent`. Accept `leadSurgeon subsets staff`, which holds without a lead surgeon |
| `staff subsets hospital.employees` | Accepted, and true without staff |
| `pet in Dog.instances` with an optional `pet` | `operand-may-be-absent`. Offer `some pet and pet in Dog.instances` and `pet subsets Dog.instances`. Without a pet they are false and true |
| `pets in Dog.instances` for `pets` of multiplicity `[*]` | `operand-may-be-multivalued`. Offer `pets subsets Dog.instances` and `some pets[Dog]`. Without pets they are true and false |
| `x not in E` | Same result, checks and guarantees as `not (x in E)` |
| `a not subsets b` | Syntax error. Offer `not (a subsets b)` and `a disjoint b` |
| `a not disjoint b` or `a overlaps b` | Syntax error. Offer `some (a & b)` |
| `{Corolla} in CarModel.instances` | `expression-type-mismatch`. Offer `Corolla in CarModel.instances` |
| `Corolla in Car.instances`, where Corolla specializes Car | `expression-type-mismatch`. Corolla is a classifier. Offer `Corolla.instances subsets Car.instances` |
| `E subsets F` for an empty `E`, `E = F` and `E` with a value outside `F` | True, true, false |
| `a subsets b subsets c` | Syntax error, as for `a = b = c` |
| `definition: deadline = dueOn` with a mandatory `deadline` and an optional `dueOn` | `mandatory-value-may-be-absent`. Accept `dueOn else startedOn`, and the same equation for `deadline: date [0..1]` |
| `total / units = 2`, both mandatory | `operand-may-be-absent`, since `units` may be zero. Prefixing `units != 0 implies` is accepted |
| `(some a or some b) and a = b`, both optional | `operand-may-be-absent`. Accept `some a and some b and a = b` |
| `units > 0` and `total / units > 1` as two invariants of one class | `operand-may-be-absent` for the second. Accept one invariant that joins them with `and` |
| `definition: average = total / units`, all mandatory | `definition-multiplicity-narrower`, since `units` may be zero. Report `multiplicity-violated` for zero units. No hint for `total / 2` |
| The same with an optional `units` | `mandatory-value-may-be-absent` |
| `definition: average = total / #items` with a mandatory `average` and `items` `[1..*]` | Accepted without a hint. With `[*]`, `definition-multiplicity-narrower` |
| `total / #items > 1` with `items` `[*]` | `operand-may-be-absent`. Prefixing `some items implies` or `#items > 0 implies` is accepted |
| `definition: mails = {privateMail, workMail}` for `mails: string [1..*]`, both mandatory | Accepted. The literal supplies one or two values |
| `definition: late = some d: dueOn \| d < paidOn` for a mandatory `late` | Accepted. A formula always supplies a value |
| `definition: mainEmail = { e: emails \| e in verifiedEmails }` for a mandatory `mainEmail` | `definition-multiplicity-narrower`. Report `multiplicity-violated` for a person with no verified address, or with two |
| `definition: runners = legs.runner` with `runners` declared `[1..*]` and `legs` `[*]` | `definition-multiplicity-narrower`. An association keeps the hint |
| An optional general end that a covering redefinition makes effectively `[1]` | Counts as present |
| `a.badgeNumber = b.badgeNumber`, both optional | `operand-may-be-absent`. Accept either form in §8.4.3 |
| `currency = "EUR"`, `currency != "EUR"`, `not (currency = "EUR")` and `closed = false` with optional attributes | `operand-may-be-absent` in axioms. In queries, warning and false, true, true, false respectively |
| `some currency and currency != "EUR"`, `no currency or currency != "EUR"`, `some currency and currency = "EUR"`, `"EUR" in currency` | Accepted. No warning |
| `currency != "EUR" or no currency` | Accepted. No warning. The disjunct establishes presence |
| `emails != {"a@b.com"}` with `emails` `[*]` | Accepted. No warning |
| `currency = {}` and `currency != {}` with an optional currency | Accepted. Explicit set tests |
| `definition: DogOwner iff pets subsets Dog.instances` with `pets` `[*]` | `inclusion-holds-when-empty` warning. Silent with `some pets and` or `no pets or`, in an invariant, and in `iff not (pets subsets Dog.instances)` |
| `-shippingCost else 0`, `#items else 0`, `a else -b` | Syntax error. Offer parentheses around the unary expression |
| `-(shippingCost else 0)`, `a else (-1)` | Accepted |
| `(-shippingCost) else 0` with an optional `shippingCost` | `operand-may-be-absent`, since `-` needs an operand. A query warns and yields 0 without a cost |
| `builtOn <= loan.startedOn` in `BorrowedBike` (§8.4.3) | Accepted from the condition `some loan`. In `context Bicycle`, `operand-may-be-absent` |
| A role with a mandatory end `employment` and the condition `employment.salary > 1000` | `operand-may-be-absent`. A candidate need not have an employment |
| `cost / units > 3`, both mandatory | `operand-may-be-absent`, since `units` may be zero. Prefixing `units > 0 implies` is accepted |
| `subtotal + (shippingCost else 0)` with subtotal 10 and no shipping cost | 10 |
| `subtotal + shippingCost else 0`, `a < b else c`, `some a else b` | Syntax error. Offer parentheses around the default |
| `late implies waived else onTime`, `closed iff paid else false` | Syntax error. Offer parentheses around the default |
| `a else b else c` with only `c` present | The value of `c` |
| `let busy iff some l: loans \| some l.dueOn \| busy` | The first bar closes the quantifier and the second the `let` |
| `subtotal else 0` with a mandatory subtotal | `presence-test-redundant` |
| `(a < b) else c` | `expression-type-mismatch` |
| `(preferred else general).name`, two entity sets | Resolve `name` on both alternatives |
| An attribute or end named `else` | Navigation as `self.else` |
| `a < b` where `a` may hold several values | `operand-may-be-multivalued` |
| `subtotal + shippingCost`, both single-valued numbers | Addition |
| `employers + volunteerOrganizations` | Union |
| A number added to an entity set | `expression-type-mismatch` |
| `units * 2` | Multiplication |
| `temperature >= -273.15`, `-temperature` | Numeric negation, for a mandatory temperature |
| `parent+ - x` | Subtract `x` from the completed closure |
| `a + (-b)` | Add the arithmetic negation of `b` |
| `personalEmails + professionalEmails` with one shared address | String union includes the shared address once. Subtracting the professional addresses removes it |
| `a + b` or `a - b` for two `number [*]` attributes | `operand-may-be-multivalued`. `a & b` still gives the numeric intersection |
| `01 = 1.0`, `1 != 01`, `1 in 1.0` and `#(01 & 1.0)` | True, false, true and one, respectively |
| `"01" != "1"` and `"01" = 1` | The first is true. The second gives `expression-type-mismatch` |
| `#{}`, `no {}`, `{} = {}` | Zero, true and true |
| `{1, 01, 1.0, 2} = {2, 1}` | True by value equality |
| `{p.birthDate, q.birthDate}` with optional dates | Empty if both are absent. A single date if only one is present or both have the same value |
| `{MountainBike, RoadBike}.instances` in the tutorial | All four bicycles. The literal contains two classifiers |
| `{1, "1"}`, `{Person(p)}`, `{(a = b)}` | `expression-type-mismatch` |
| `{a = b}`, `{some x}`, `{x: E}`, `{x in E}` | Syntax error. A set lists values |
| `{p.loans}` with a many-valued end | `operand-may-be-multivalued`. Use `p.loans` directly |
| `sum i: items \| i.price` for two items with the price 4 | 8. Without items, 0 |
| `sum p: items.price \| p` | `sum-of-equal-values`. Offer `sum x: items \| x.price` |
| `sum i: items \| i.price <= 100` | Compares the sum |
| `max i: items \| i.price` where `items` may be empty, as an operand | `operand-may-be-absent`. Accepted after `some items and`, or with `else` |
| `sum i: items \| i.discount` with an optional discount | `operand-may-be-absent`. Offer `sum i: items, x: i.discount \| x` and `(i.discount else 0)` |
| `sum i: items \| i.product` , `sum i: items \| i.gift` for a Boolean `gift` | `expression-type-mismatch` |
| `definition: grand = sum` for an attribute `sum` | Accepted, also before another statement |
| `#paragraphs` on an ordered attribute | Count distinct values. An equation defining the ordered attribute gives `ordered-attribute-definition` |
| The three comparisons in §5.4 with matching temporal types | Accepted. `date "2025-02-29"` gives `invalid-temporal-literal` |
| `date "2026-01-01" = datetime "2026-01-01T00:00:00Z"` or `birthDate + 18` | `expression-type-mismatch` |
| `parent* .organization`, `parent+ = x` | Closure, then navigation or comparison |
| `parent+(relatedUnits)` and `parent + (relatedUnits)` | Union with a parenthesized operand |
| `parent+ (relatedUnits)` or `parent+ relatedUnits` within one axiom | Syntax error. Offer a space before the operator |
| `parent + ` at the end of an axiom | Syntax error. Offer `parent+` |
| `parent+relatedUnits`, `units*2` | Infix. The formatter adds the spaces |
| `parent+ // up the hierarchy` | Closure. A comment counts as space |
| `units+` on an attribute | `closure-not-repeatable` |
| `powertrain = electric`, `powertrain` of an enumeration type | Bare literal resolved by the expected type |
| `{ d: date \| … }`, `all a: Address \| …` | `binding-over-datatype` |
| `all c: cars \| …` for an end `cars` | Accepted. `c` goes through the values at the end |
| `all c: Color \| …` for a class `Color`, in the context of a class with an end `Color` | `c` goes through the instances of the class |
| `all c in Car \| …` for a class `Car` | `expression-type-mismatch`. Offer `c: Car` |
| `all v: k \| …` in the scope of `k: CarModel` | `expression-type-mismatch`. Offer `v: k.instances` |
| `let expensive(c: cars) iff …` | `expected-classifier` |
| `all c: Color \| …` over an enumeration | Accepted |
| `Address { city = "Rome" street = "Sete" } = Address { street = "Sete" city = "Rome" }` | True. The attributes have no order |
| `Address { street = "Sete" }` where `city` is mandatory | `multiplicity-violated` |
| `home = CPF "529"` for `home: Address` | `expression-type-mismatch` |
| `addresses[ForeignAddress].country` | The countries of the addresses that are foreign |
| `Address { lines = others.lines }` where `lines` is `ordered` | `ordered-attribute-definition`. Values listed in braces are accepted |
| Invariant in a context | Holds for every instance, including subtypes' instances |
| Top-level invariant using an unqualified member name | `navigation-end-unresolved` |
| Two invariants of one class with one name | `invariant-name-duplicate` |
| Two invariants of one class without a name, as in `invariant: #wheels = 3` | Accepted. A violation quotes the formula |
| An invariant and a conjecture of one class with one name | `invariant-name-duplicate` |
| An independence claim and a conjecture of one class with one name | `invariant-name-duplicate` |
| `definition: IceGiant iff not GasGiant(self)` with the disjoint `TerrestrialPlanet`, `GasGiant` and `IceGiant` | `type-always-empty` for `TerrestrialPlanet`, naming the definition and the disjoint set. None with `and not TerrestrialPlanet(self)` added |
| `invariant: #stars >= 1` for galaxies with `[2..*]` stars | `invariant-redundant`, naming the multiplicity. None for `#stars >= 3`, or for a conjecture |
| Two invariants with the same formula | `invariant-redundant` at the later one, naming the earlier |
| `invariant: #stars < 2` for galaxies with `[2..*]` stars, each star in a galaxy | `type-always-empty` for `Galaxy`, with `Star` as a consequence |
| `conjecture: no IceGiant.instances` | No `type-always-empty`. A conjecture excludes nothing |
| `definition: Child iff age < 18` and `definition: Adult iff age > 18` in a complete set, with `invariant: age != 18` for every person | Coverage established. With `conjecture` in place of `invariant`, `defined-specifics-incomplete` |
| `subkind Corolla (instanceOf ElectricCarModel) specializes Car` in §2.9 | Accepted. Entails `CarModel(Corolla)` and an electric powertrain |

### 11.4 Population checks and stereotypes

| Test | Expected result |
|---|---|
| [Fleet with two bikes on loan to Ana](ontological-commitments.md#an-invariant-or-a-conjecture) and a conjectured limit of one | Valid state in the original fleet. Counterexample to the conjecture |
| Same limit as a named or unnamed invariant | Both yield `invariant-violated` on that state |
| A conjectured limit of one with a state that also violates a multiplicity | The violation alone. The state refutes nothing |
| That fleet imported by another ontology | The conjecture stays behind. Its invariants come along |
| `independence severalBikes: some p: Person \| #p.bikes > 1` in the fleet | Independent, with a state for either side. Not reported in any state, whether the formula is true or false there |
| The same with `invariant: all p: Person \| #p.bikes <= 1` | Not independent. False in every state, from the invariant |
| The same with two invariants that contradict each other | The contradiction alone |
| `expect violation of severalBikes` | `expected-violation-unresolved`. Offer to remove it |
| Import the fleet with MultiBikeBorrower from §10 and limit everyone to one bicycle | The role becomes impossible to instantiate even though S1 still meets the bound |
| Claimed total 12 with subtotal 8 and shipping cost 3 | Computed total 11 and `tuple-contradicts-definition` |
| Claimed total `11.0` with subtotal 8 and shipping cost 3 | Agrees with the computed value. Exactly one total |
| RDF values `1`, `1.0` and `"01"^^xsd:integer` for one owner's `number [1]` attribute | Cardinality one in both native and SPARQL evaluation. The bound holds. Adding `2` violates it |
| `p in team.members.manager` for an end subsetting `members` | No static proof from the prefix. Report an outside manager on a population |
| `p in team.members and p in team.eligible` for an end subsetting `members` | Inclusion proven. No `definition-cycle`, since the defined end supplies nothing to `members` |
| A defined relation specializes an ordinary one that lacks a computed pair | `subsets-violated`. The pair is not added to the ordinary relation |
| Two nodes linked in a cycle | Both closures reach both nodes from either node |
| The same with a diamond at one end | `parthood-cycle`, once, with the path from whole to part |
| A collective with a member that has the collective as a component | `parthood-cycle`, although the two relations differ |
| Two wholes that share a part, or a part reached from a whole in two ways | Accepted where the bounds admit it |
| Two states of a history with opposite parthoods | Accepted unless an end is `const`. Each state is checked by itself |
| Written `[0..2]` and derived `[1..3]` | Warning with `[1..2]` offered |
| Population asserts a `Worker` with neither employment nor contract | `membership-contradicts-definition` |
| Only `TeachingAssistant(x)` and a teaching assignment for `x` asserted | Qualifies, with `domain-rests-on-claim` naming `Student` and `Employee` |
| Only `TeachingAssistant(x)` asserted, with no teaching assignment | `membership-contradicts-definition` |
| §2.9 with an independently supplied `hybrid` powertrain | `membership-contradicts-definition` on the asserted classification. Preserve both sources |
| A subtype of `Order` in §2.4 claims a different total for the same costs | The inherited equation applies. Report `tuple-contradicts-definition` |
| A research team's `researchers` omit one of its `members` | Satisfies `subsets`. Violates `redefines` with `redefinition-violated` for that team |
| `id: unique string [0..1]` on a general type, and `id: unique string` on a more specific one, two of whose instances have the same `id` | `unique-violated`. The conjecture that `id` identifies the specific type's instances is proved |
| `keywords: string [1..3]` in one supertype and `[2..*]` in another, on an instance of both with one keyword | `multiplicity-violated` for the second alone |
| An equation for an attribute in the context of a type that declares it again | Refused. It belongs where the attribute is declared first |
| Only `employs` is defined and `worksFor` names its inverse | The same pairs in opposite orders. Check claims in either direction against the definition |
| Instance of an ordinary subtype fails its supertype’s `iff` predicate | `membership-contradicts-definition`. Not removed from the subtype |
| Asserted tuple of a defined association that its definition does not produce | `tuple-contradicts-definition` |
| Defined end over a stable domain with only `const` steps | Implied `const` |
| `const` written on a defined end over mutable steps | `definition-flag-not-implied` (hint) |
| `kind … iff …` | `ultimate-sortal-with-definition` |
| A relation of each stereotype except `@instantiation`, defined by another with the same stereotype, bounds and flags | Accepted. Both have the same pairs, in a state and at every position of a history |
| A galaxy with `stars` and `systems` as components, and `context Galaxy { definition: stars = systems.stars }` | Accepted. A star outside every system violates the `[1]` at its whole end |
| `context Unit { definition: subunits = overseen }`, where two units oversee each other and `subunits` is a `@componenthood` | `parthood-cycle` |
| `relation Person [*] -- exceedsAge -- [*] number` with `definition: exceedsAge(p, n) iff n > p.age` | `relation-definition-over-datatype` |
| `definition: likes(p, c) iff c in p.bike.colors` with an enumeration `Color` at the second end | Accepted. Each literal is a candidate |
| `relation Person (fans) [1..*] -- likes -- [*] Color` and nobody who likes `blue` | `multiplicity-violated` for `Color.blue.fans` |
| `relation Person (residents) [2..*] -- livesAt -- [*] Address` | Each address where someone lives needs two residents. An address without any is not counted |
| A statue made of clay that is in turn made of the statue | `constitution-cycle` |
| An employment whose employee and employer are one person, where each end is `[1]` | `relator-binds-one` |
| An employment without an employer, where that end is `[1]` | `multiplicity-violated` alone |
| An admiration that inheres in the person whom it depends on | `depends-on-bearer` |
| Two shades that inhere in each other, or two events that depend historically on each other | `inherence-cycle`, `historical-dependence-cycle` |
| A concert that ended on the day it began | Accepted |
| A concert with a part that ended a day later than the concert | `part-outside-event` |
| A car with a wheel that is older than the car | Accepted. Only the parts of an event lie within its time |
| A concert played by somebody born on its last day | Accepted. Born the day after, `participant-outside-event` |
| A concert played by somebody who died before it began | `participant-outside-event` |
| A concert whose singer has since died | Accepted. The singer is in `concert.singers` and not in `Person.instances` |
| A claim that whoever sang in a concert exists, where the ontology has no attribute for deaths | Refuted, by a state with a `former individual` |
| A returned loan, `returnedOn` marked `@end`, that a fact still puts in `copy.loans` | `fact-after-end` |
| A concert from `time "22:00"` to `time "01:00"` | Accepted. A time of day comes round again |
| `subkind … iff some employments` | `rigid-definition-reads-mutable` |
| `role … iff powertrain = electric`, `powertrain` `const` | `anti-rigid-definition-immutable` and `role-definition-intrinsic`. Offer legal stereotype changes |
| `phase … iff some employments` | `phase-definition-not-intrinsic`. `role` offered |
| `phase SingleStarSystem … iff one stars`, where the stars are components of the system | Accepted. So is a phase that reads what constitutes its instances |
| `phase … iff some system`, where a star is a component of the system | `phase-definition-not-intrinsic`. `role` offered |
| `role … iff ageInYears >= 65` | `role-definition-intrinsic`. `phase` offered |
| `historicalRole … iff no graduations` | `historical-definition-can-lapse` |
| `role PopulatedCarModel … iff some instances`, nothing mediates it | Accepted. `role-without-relator` does not apply |
| `definition: Child iff ageInYears < 18`, `definition: Adult iff ageInYears >= 18`, `disjoint complete`, age mandatory | Proven disjoint and complete |
| The same with `ageInYears: number [0..1]` | `operand-may-be-absent` for each. With `some a: ageInYears \| …` in both, `defined-specifics-incomplete` (warning). `[1]` offered in both cases |
| A general with two subkinds in a `disjoint` set without `complete` and an instance of neither subkind | Accepted. Adding `complete` gives `coverage-violated` for that instance |
| `definition: Child iff ageInYears < 18`, `definition: Minor iff ageInYears < 21`, `disjoint` | `defined-specifics-overlap` |
| `iff some instances` over `CarModel` with a defined type among its instances | Dependency on that classifier |
| `definition: late = some d: dueDate \| d < paidOn`, optional `dueDate` absent | Singleton containing false |
| A material path implies a link, but a second claimed link has no supporting path | The OWL chain implies the first link. The second makes the state invalid |
| gUFO export of `definition: Worker iff some (employments + contracts)` | `owl:equivalentClass` in the ontology. SHACL rule in the snapshot layer |
| gUFO export of `definition: Child iff ageInYears < 18` | Snapshot layer only. Withheld from the ontology and noted |

### 11.5 Multi-level modeling

**Priority for the initial implementation.** Check multi-level typing and
evaluation together, without requiring numerical ontological orders.
See [what can be checked without a population](examples/transport/README.md#what-can-we-check-without-a-population)
for the distinction between applying a classifier and navigating through its base.
Defer only the parts of these tests that require explicit orderlessness
until the structural language supports it (§3.1).
Use a state in which a car `c` instantiates `Corolla`, `Corolla`
specializes `Car` and instantiates `CarModel`, and `CarModel` classifies
only models of individual cars in this state.

| Test | Expected result |
|---|---|
| `c.types` and `c.types+` | Both reach `Corolla` and `Car`. Only the closure reaches `CarModel`. |
| `CarModel.instances` and `CarModel.instances.instances` | The first reaches `Corolla`. The second reaches `c`. |
| [CarModel example](language-design.md#a-higher-order-type-without-a-base) without the association, with or without `subkind Corolla (instanceOf CarModel) specializes Car` | `higher-order-type-without-base` once on CarModel in both cases. Two `instances` steps are legal. A subsequent `.vin` fails static lookup. |
| Restore the association with `[*]` at CarModel | No warning. Accept `.vin` after both steps. A car without a model need not occur in the result. |
| Use `[1..*]` at CarModel instead | Same static type. Every car occurs in the result. |
| The sole base comes from a generalization set naming CarModel as categorizer or from its supertype | No warning. The same `.vin` navigation is legal without a local association. |
| `m: ElectricTruckModel` in §8.2.1, even with no vehicles | Accept both attribute paths through `m.instances`. No missing-base warning. |
| `ElectricTruckModel.instances.instances` in §8.2.1 | Each result belongs to `Truck.instances & BatteryElectricVehicle.instances`. Equality is not required. |
| The union in §8.2.1 contains only electric truck models in a state | Still reject navigation to either attribute after the union's `instances` step. |
| Intersect the two model populations in §8.2.2, with or without ElectricTruckModel | Accept both vehicle attribute paths, even for an empty intersection. Reversing the operands preserves both results. |
| `(TruckModel.instances - BatteryElectricModel.instances).instances` | Accept a further `.ratedPayloadKg` step. Reject `.batteryCapacityKWh`. Reversing the difference reverses the available attributes. |
| A model instantiates both TruckModel and BatteryElectricModel | Include it in the intersection. The two memberships alone do not establish `ElectricTruckModel` membership. |
| Replace the membership test in the first query of §8.2.3 with either inclusion spelling | Same models, permitted paths and battery capacities as in §8.2.2 |
| Add `some m.instances` as a conjunct in either order | Exclude empty models. Both vehicle attribute paths remain legal even if no model qualifies. |
| Use `not BatteryElectricModel(m)` or the disjunction in §8.2.3 | Retain TruckModel alone. After `.instances`, accept `.ratedPayloadKg` and reject `.batteryCapacityKWh`. |
| Both queries in §8.2.4 with a diesel truck and battery-electric trucks of 400 and 450 kWh | Select only the 450 kWh truck in either order. Never read a battery capacity on the diesel truck. |
| Replace `BatteryElectricVehicle(v)` with `v in BatteryElectricVehicle.instances` or `BatteryElectricVehicle in v.types` | Same typing and results in both orders. |
| Remove the membership test or apply it only to a different bound variable | Reject the battery navigation on `v`, even in an all-electric fleet. |
| Use the conjunction in §8.2.4 under `all v: Truck` with a diesel truck and a 450 kWh battery-electric truck | False in either order. Both trucks belong to the quantifier domain. |
| First query in §8.2.5 on the same trucks, using any of the three membership spellings | True. No battery read on the diesel truck. A battery-electric truck with zero capacity makes the query false. |
| Second query in §8.2.5 with the two antecedent tests in either order | Accept both reads. Removing either test leaves its corresponding attribute unavailable. |
| Take the contrapositive in §8.2.5 with any of the three membership spellings | Accept the read in the antecedent. Same results as the first query, including no battery read on the diesel truck. |
| Take the converse of the first query in §8.2.5 | Reject the battery read in the antecedent. Falsity of the positive membership test establishes no classification. |
| Use the first implication in §8.2.5 as a comprehension filter over Truck | A diesel truck qualifies. Reject a subsequent `.batteryCapacityKWh` on the result. |
| Both orders in §8.2.6 with each of the three negated membership tests | Same results as §8.2.5. A diesel truck needs no battery read. A battery-electric truck with zero capacity falsifies the query. |
| Drop `not` in either query in §8.2.6 or test a different variable | Reject the battery read on v. |
| For `v: Vehicle`, test `not Truck(v) or not BatteryElectricVehicle(v) or (v.ratedPayloadKg > 0 and v.batteryCapacityKWh > 0)` | Both reads are legal in any order of the three disjuncts. |
| Use the disjunction in §8.2.6 as a comprehension filter over Truck | A diesel truck qualifies. The result alone provides no battery attribute. |
| Compare §8.2.7 with the second query of §8.2.5 and the three-disjunct form above | Same typing and answers, including for a diesel truck and an electric bus. Both attributes are required for an electric truck. |
| Car and Truck specialize Vehicle. Compare `Car(v) or Truck(v)` and `Car(v) or Truck(w)` | Only the first guarantees Vehicle for v. Neither guarantees Truck for v. |
| `not (Truck(v) implies not BatteryElectricVehicle(v))` | Truth establishes both classifications of v. Replacing the implication with `not Truck(v) or not BatteryElectricVehicle(v)` preserves both guarantees. |
| `not (not Car(v) and not Truck(v))` with the same hierarchy | Truth guarantees Vehicle for v, just as the positive disjunction does. |
| `not BatteryElectricVehicle(v) implies BatteryElectricVehicle(v)` | Truth guarantees BatteryElectricVehicle for v through both alternatives. |
| A non-sortal restricted to types with no base, or a power type missing its base | No warning for the non-sortal. Report only the missing-base error for the power type. |
| `(CarModel.instances+).instances` | Reject the final step. The closure can return individuals as well as classifiers (§4.3). |
| `some t: CarModel \| t(c)` | True with `Corolla` as a witness. The same witness satisfies `c in t.instances` and `t in c.types`. |
| §3.1.2 with either `rdf:type` for `Corolla` or a `hasModel` triple, or both, and the endpoint memberships | The same `Corolla(c)` and `hasModel(c, Corolla)` hold in all three representations of the state. Count one model. |
| A second `@instantiation` association with the same endpoints | Both relations have the same extension. |
| A generalization set names an anti-rigid categorizer | Reject. Every listed specific necessarily instantiates the categorizer. |
| A semi-rigid categorizer with essential listed members and contingent unlisted members | Allow if other axioms permit the unlisted members. Reject exhaustive closure to the list. |
| A complete disjoint set with categorizer H, no matching association and only `{A, B} subsets H.instances` for its listed specifics | Emit `gufo:categorizes`. With the ontology invariant `H.instances = {A, B}` instead, emit `gufo:partitions` and require H to be rigid. |
| `c` instantiates `CorollaHybrid` in §3.1.2 | Both models count. Report `multiplicity-violated` at `[1]` even with only one explicit link. |
| A property tuple claims membership in a defined classifier whose predicate fails | `membership-contradicts-definition`. The tuple cannot establish the membership it claims. |
| `@instantiation` with a user-written `iff` | `relation-definition-not-allowed`. The endpoint restriction already defines the pairs. |
| A model with no cars acquires its first car, then loses its last (§7.5) | Membership in `PopulatedCarModel` changes from false to true to false. The model remains an instance of `CarModel` throughout. |
| A power type with a new state-local specialization of its base | Include the specialization in the power type's extension even before it has instances |
| CarModel in §3.2 with the implied specializations omitted or stated | Both CarType and VehicleType are in `CarModel.supertypes`. Both inverse navigations include CarModel. Membership and identity judgments agree. |
| In a history, a new type specializes Car | `Vehicle.subtypes` gains it. `Car.supertypes` stays fixed. Infer `addOnly` for the former and `const` for the latter. |
| The equality in §2.10 with exactly the listed styles and no bicycles | Satisfied. The styles themselves are the elements being compared |
| The equality in §2.10 with a missing listed style or an additional style inferred by specialization | `invariant-violated`. Identify the missing or unexpected classifier |
| Two ordered types instantiate one another, with neither numerical order supplied | `instantiation-cycle`. No choice of starting order satisfies the cycle |
| Otherwise admissible, explicitly orderless A and B instantiate each other, with no self-membership | Both `A.types+` and `A.instances+` contain A and B. `A(A)` is false |
| Self-membership computed by the identity predicate in §3.1 | Reject for an ordered type. Allow for an explicitly orderless type subject to the other axioms. Neither has a definition cycle |
| An orderless type tests its own membership in its defining predicate | `definition-cycle`, regardless of whether self-membership would be allowed |
| Two orderless types properly specialize each other | Reject the specialization cycle |

### 11.6 Axiom documents, contexts and auxiliaries

Run the [tutorial](relational-tutorial.md) with its axioms in one document
and divided between two. Compare resolved targets,
inferred types, dependencies, populations, violations and exported
axioms. Allow the source locations to differ.

| Test | Expected result |
|---|---|
| The same `definition: Adult iff ageInYears >= 18` given a phase or a subkind and a mutable age | The subkind gives `rigid-definition-reads-mutable` in every host |
| `definition: Worker iff some (employments + contracts)` in §7.6 | Search people, resolve the two ends on `Worker`, and read the asserted links before checking endpoints |
| The tutorial roles `MultiBikeBorrower` and `StyleOnLoan` defined in a document of axioms | Both definitions supply a relational condition. Omit `role-without-relator` in both cases |
| Two same-typed mediations with no shared order in a graphical editor | Moving their symbols leaves `material-cardinality-ambiguous` unchanged. An explicit definition can select the roles |
| `context Order { definition: total = subtotal + shippingCost }` | Same definition as §2.4. Read its value with `o.total` |
| `Worker iff some (employments + contracts)`, or `total = subtotal + shippingCost` in `context Order` | `bare-definition`. Offer to insert `definition:`. Everything else is reported as if it were there |
| `definition: total(o) = o.subtotal + o.shippingCost` or `definition: Order.total(o) = …` | Syntax error even with a unique owner. Use `context Order` |
| `definition: total = subtotal + shippingCost` at the top level | Syntax error. An equation needs a context |
| Two classifiers declare `total` | `context Order` selects the declaration on Order |
| Two classes each declare a relation `has`, and `definition: has(a, b) iff …` | `definition-target-ambiguous`. Offer both qualified heads |
| `definition: invariant(x, y) iff …` and `definition: invariant = …` for a relation and an end of that name, or the same with `conjecture`, `independence` or `definition` | Accepted |
| `age` in an equation in `context Person` and `Person.age` in a value expression | Resolve the former on the owner and navigate the classifier entity in the latter |
| `context Relay { definition: runners = legs.runner }` in place of the predicate in §7.8 | Same pairs, inverse navigation, dependencies, bounds and diagnostics |
| `context Person { definition: runners = … }` in §7.8 | `definition-target-unresolved`. Relay owns the end. Offer `context Relay` |
| Equations for both ends of `ranIn`, or one equation and a predicate | `definition-duplicate` with both locations |
| `Team` specializes `Group` and both own an end `members` | `context Team` defines `Team.members`. `Group.members` is unaffected |
| `Team` only inherits `members` from `Group` | `definition-target-unresolved` in `context Team`. Offer `context Group` |
| `crm` relates `shop.Customer` to its own `Agent` by an end `contacts` | `crm` can define it in `context shop.Customer`. An equation there for an end that `shop` declares gives `definition-not-owned` |
| An equation for an end that an `inverseOf` pair names twice | One definition of one association |
| `registeredCars` in §2.6.1 without `[Car]` | `expression-type-mismatch`. Offer the filter |
| `definition: runners = runners` | `definition-cycle` |
| `invariant sameRunners: runners = legs.runner` beside a definition of `ranIn` | Accepted. The invariant defines nothing |
| `context BikeStyle { definition: fleetSize = #instances }` with an existing numeric attribute | Count the bicycles of each style separately |
| `context Employee { definition: worksFor(e, o) iff … }` | Syntax error. Offer to move the predicate to the top level and qualify it by `Employee` if needed |
| `definition: Employee.worksFor(e, o) iff o in e.employments.employer` at the top level | Resolve the relation on Employee. Bind both participants. Reject an implicit `self` in the predicate |
| `context Employee { definition: employers = employments.employer }` instead | Same association, including the inverse `employees`. Supplying both definitions gives `definition-duplicate` |
| `definition: Worker(p) iff some p.employments` | Syntax error. Offer `definition: Worker iff some self.employments` |
| `definition: worksFor iff F` for a relation | `definition-target-unresolved`. Offer a head with two participants |
| `definition: Worker iff F` inside `context Person` or `context Worker` | Syntax error. Offer to move it out of the context |
| `definition: worksFor(Ana, o) iff F` with an individual `Ana` | `parameter-names-declaration` |
| `definition: worksFor(e, o) iff some e.employments` | `relation-participant-unused` for `o` |
| `axioms lending of bikeloans` before the first axiom | The document belongs to `bikeloans`. `lending` is not a name in scope |
| The same header with a host that supplies `fleet` | `wrong-ontology` |
| No header, with and without an ontology from the host | Accepted, and `axioms-without-ontology` |
| `people` has `definition: Adult iff age >= 18`. A state of `shop`, which imports it and has a subkind `Adult` of its own, gives Bo the age 30 | Bo is a `people.Adult` and no `Adult` |
| The same with an unknown name in the axioms of `people` | `imported-axioms-invalid` once at the state |
| A header after an axiom, or two headers | Syntax error |
| A name declared by two packages of the ontology | Ambiguous until qualified by its package |
| Explicit participant types in a structural definition head | Syntax error. Infer them from the declaration. Require types in parameterized `let` declarations |
| Unknown target, even with a well-typed body | `definition-target-unresolved`. No vocabulary is created |
| `role Worker specializes Person` or `relation Person -- knows -- Person` in a document of axioms | Syntax error. Say that it belongs in the ontology |
| `individual Ana: Person` in one document of axioms, and `Ana` in another or in a state | One person. A second declaration gives `duplicate-name` with both locations |
| An axiom names an individual that only the state declares | `navigation-end-unresolved` or `unresolved-reference` |
| `MountainBike.terrain = "trails"` among the axioms and `"roads"` in a state | `exact-set-mismatch` |
| Two definitions of one element, even in different documents | `definition-duplicate` with both locations |
| Explicit definitions on both sides of `inverseOf` | `definition-duplicate` after orientation is resolved |
| One explicit definition beside an elaborating `derivedFrom` | Check the ground, use the explicit predicate once |
| A local definition targeting an imported classifier, relation or attribute | `definition-not-owned`, including through aliases or a local inverse |
| A local invariant or auxiliary reading an imported definition | Accepted. The imported meaning is unchanged |
| A top-level auxiliary used before its declaration | Accepted in that document. The binding is invisible in a sibling document or importing ontology |
| Inline `isElectricTruck(t)` in §8.2.7 or use the auxiliary in the contrapositive | Same guarantees and results. Only battery-electric trucks require both reads. |
| A context binding read in a different block, or an expression binding read outside its body | Out of scope |
| A helper that needs `self` used from a relation predicate | `navigation-end-unresolved`. Pass the participant explicitly |
| A nested binding shadows a parameter | `binding-name-conflict` |
| `stylesOf(p, q)` given §6.4 | `auxiliary-arity-mismatch` |
| `let x = y` and `let y = x`, even if unused | `definition-cycle` with both bindings |
| A helper calls a classifier whose definition uses that helper | `definition-cycle` with the helper on the path |
| A rigid definition reads a mutable value through `let` | Same diagnostic as the expanded formula. Attribute the read to its source |
| Local, reusable and expanded forms of `sharesStyleWith` | Identical ordered pairs. No auxiliary terms in the exported ontology |

### 11.7 Defined mediations, participations and covering redefinitions

| Test | Expected result |
|---|---|
| §7.7 with the exchange state in the instances extension | Accept both mediation predicates. Compute two partners per pair and per agreement, with six distinct general pairs |
| One position pair with the same bearer and counterparty on both positions | Only one distinct partner. Report `multiplicity-violated` |
| Pairs binding Ana and Bo, then Bo and Cy, with mirrored positions | Both pairs meet their bounds. The agreement has three partners and violates its bound |
| One defined mediation reads a mutable step to determine a written `const` end | `definition-flag-not-implied` unless stability is otherwise established |
| §2.7.1 with the two selected mediations independently defined | Compute both before the material relation. Keep the shared witness requirement |
| §7.8 with four legs and three distinct runners | Three `ranIn` pairs for the relay. All three people qualify as `RelayRunner` |
| §7.8 in a history, first with a single finished leg and later with four distinct runners | Apply the [history cases](temporal-integration.md#acceptance-cases-for-histories). No relay membership or `ranIn` pair until completion. |
| Remove `complete` in §7.7, even with all relators covered in the state | No union. Supply `mediates` independently and check redefinitions |
| Keep `complete` but replace one redefinition with subsetting or specialization alone | No union, even with equal multiplicities. Check inclusion |
| One specific has only an ordinary redefining relation | No union from that set. The general relation remains ordinary absent another definition |
| A complete set permits overlap and two applicable ends both yield Ana | One pair for that receiver and Ana |
| The overlapping ends yield Ana and Bo respectively | `redefinition-violated` even if the union meets the general bound |
| A receiver falls outside every specific in a declared complete set | `coverage-violated` even if the general lower bound is zero |
| A contributing association is defined on its inverse | Reverse pairs before union. Both navigations agree |
| Two covers qualify in the same round | One union independent of declaration order. Deduplicate pairs and check every redefinition |
| A contributing relation itself needs a covering union | Select the inner union first. Compute it before the outer union |
| A complete phase partition selects different fixed targets for a general end declared `const` | The changing classifications prevent inferring `const`. Retain the flag and report `definition-flag-not-implied` |
| A partner belongs to both pairs in §7.7 | Two partners per relator, three distinct relators in that partner's inverse navigation |
| The general association has its own explicit predicate | Compute it independently and check each equality. No duplicate definition |
| A contributor reads `agreement.pairs.partners` in §7.7 | `definition-cycle` through the union |
| Replace the role predicate in §7.7 with `some mediatedBy` | §8.3.1 applies. Compute the same six tuples as for the original sale |
| A supplied general tuple lies outside the computed union | `tuple-contradicts-definition` in native and snapshot evaluation |

### 11.8 Endpoint dependencies

Use the alternative role definition of §7.7. Apply each change
independently. Require the same static decision with an empty state.

| Test | Expected result |
|---|---|
| Read the same association through an inverse declaration or an expanded auxiliary | Same proof and orientation. The candidate remains the guarded individual |
| In an unstereotyped example, transpose the declaration, predicate and ends so the candidate is the source | Use the domain projection in the original orientation. Restore source-to-target order for the computed tuples |
| Widen only `counterparty` to `Person` | `definition-cycle` naming the unproved path, even if the mirror invariant holds |
| A path goes through a required partner to a different person | The intermediate endpoint proves nothing about the final one. Report `definition-cycle` |
| Add an explicit `AgreementPartner(a)` test inside the pair predicate through a helper | `definition-cycle` including the helper. The explicit read remains after removing the implicit endpoint test |
| Replace `some mediatedBy` with `no mediatedBy` or `#mediatedBy > 0` | `definition-cycle`. Neither form qualifies for the syntactic rule |
| Use the general `partners` in the agreement predicate | The association cycle survives factoring out the endpoint. Report `definition-cycle` |
| An independent disjunct `B` occurs as a filter on the final individual in an otherwise unproved branch | Accept that branch. Test all the others separately |
| A required individual is outside one declared supertype of the candidate | `membership-contradicts-definition` with the requiring link. Preserve the evidence even though the guarded pair is absent |
| Only the guard excludes a noncandidate reached by a branch justified by `B` | No tuple for that individual in either navigation, native results or snapshot triples |
| A membership or mediation claim offers the only support for an unproved branch | The claim cannot discharge the proof. Report `definition-cycle` |

## 12. Implementation roadmap

Give axioms and states a grammar each, beside Tonto's, over a single
semantic model (§1.4). Share the expression grammar between the axioms,
the facts of a state and queries. Keep source locations
through resolution and substitution.
An adapter supplies structural declarations to the same Tonto checks
whether the author works in a text editor or a graphical modeler.

1. Write the grammars of axioms and states, with shared fragments for
   names, literals and expressions. Leave the grammar of Tonto as it is.
   The preview has [both grammars](development.md#axioms-states-and-queries)
   and reads them in its evaluator and its language server. Test
   document headers, untyped relation heads, typed auxiliary parameters, argument lists,
   lexical scope, context blocks, participant scope,
   keyword positions, adjacent axioms,
   grouping, closure, filters, bindings over a path and of several variables,
   quantifiers as last operands, defaults, biconditionals, constraints on
   ends and attributes, unary minus, set and temporal literals, migration and
   `instanceOf` lists.
2. Resolve targets across documents, enforce ownership and uniqueness,
   and infer signatures. Reuse Tonto's scopes, nature reasoning,
   specialization principles, mediation selection and interval logic.
   Give each diagnostic a `tonto rules` entry and a worked example. The
   preview has one for every code.
3. Normalize inverse declarations before checking duplicates. Resolve
   auxiliary dependencies, elaborate grounds, instantiation restrictions
   and covering redefinitions, and construct the graph. Apply §8.3.1
   and test remaining cycles, candidate evidence, inherited paths,
   flags and phase partitions.
4. Build the state evaluator and compare computed extensions and
   violations against §11, including multi-level cases, contexts and
   auxiliaries (§§11.5–11.6), and the defined
   associations, covering redefinitions and endpoint cases in §§11.7–11.8.
   Include the [classification and enumeration cases](instances-extension.md#62-classification-and-enumeration).
   The [Datalog examples](datalog-semantics.md) exercise individual
   translations. The [Alloy and FO[·] studies](solver-studies.md)
   compare alternative interpretations and distinguish forced answers
   from individual completions. Keep cases about entailment from partial
   information separate for future verifier translations.
5. Extend the gUFO export and test the snapshot layer separately from
   the accumulated ontology. Check that an OWL property chain alone
   never counts as verification of an exact association.

## 13. Open questions

The following questions remain open. The scope decisions in the earlier
sections apply until these questions are resolved.

| Area | Decision needed |
|---|---|
| Explicit possibilities (deferred) | How should [`possibility`](ontological-commitments.md#deferred-extension) fit future history and transition axioms? [VER-10](design-decisions/verification.md#ver-10-top-level-possibility-commitments) limits the proposed form to closed formulas at the top level. |
| Inferring change constraints | Which further proofs of `const` or `addOnly` can a checker recognize for filtered paths and changing candidate domains (§§2.11, 8.7)? Consider [withdrawal of approval](cambridge-properties.md). |
| Documents of axioms | Should a document of axioms be able to import others? It can name its ontology in a header, and the ontology header can include it. |
| Individuals in a `.tonto` file (deferred) | Should an ontology also be able to name individuals (§2.5.1)? Ontology-wide names and facts belong in a document of axioms for now. |
| Orderlessness (deferred to structural design) | Specify the declaration, order inference and compatibility in mixed ordered and orderless hierarchies. An undetermined order never grants orderlessness. |
| Comparative supervenience | Which attributes constitute the value of an aspect? Should authors designate them? How should absence, collections and several aspects of the same type affect indiscernibility? How should explicit definitions be checked for dependence on values alone (§2.7.4)? |
| Intended anti-pattern situations | How should an author record that a situation reported by an anti-pattern check is intended (§2.10.1)? |
| Datatypes | Settle rounding and precision in the separate datatype design. Say what a value is if its datatype has attributes and also specializes a built-in one. Decide how to represent results with no finite decimal expansion in RDF. |
| Sequences | What expressions could determine order as well as membership for an `ordered` attribute? |
| Temporal arithmetic | How should durations, calendar units and elapsed time interact with temporal values? |
| Repeated roles | If a person leaves a role and later resumes it, does a `const` end reset or retain its earlier values? Keep it fixed within each [continuous spell](temporal-integration.md#multiplicity-and-a-deadline). |
| Recursion | Would explicit fixed-point operators be useful beyond single-step closure? What semantics and restrictions would they require? |
| Temporal and modal verification | Extend the shared evaluator with [two-state constraints](temporal-integration.md#first-extension-for-change-constraints) after checking histories against the existing language. Check the [scope of reverse bounds](solver-studies.md#the-bound-at-the-other-end) and [rigid partitioners](design-decisions/multi-level-modeling.md#mlt-15-rigid-partitioners). Defer general satisfiability, necessary coverage and reasoning over alternative histories. |
