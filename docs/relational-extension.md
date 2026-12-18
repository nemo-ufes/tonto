# Relational axioms and definitions in Tonto

**Working language proposal**

Tonto already lets an author say that every worker is a person, that an employment
binds a worker to an organization, and how many parties it binds. Some
commitments need more than one declaration. For example, a worker must
have an employment or a service contract, and either suffices.

This extension lets authors state such commitments in the ontology, in
the vocabulary of the domain. Its relational expressions range over
individuals and types, follow associations and compare values. They
can express general constraints and define when a type is instantiated,
when a relation holds or which values an attribute has.

The examples use proposed syntax and omit surrounding declarations
where possible. The current parser supports `derivedFrom` and the old
attribute flag but cannot validate the new expressions.

| To find | Sections |
|---|---|
| What a declaration means | [Principles](#1-axioms-and-definitions) · [Definitions and invariants](#2-definitions-and-invariants) · [Grounding](#27-grounding-and-elaboration-with-derivedfrom) |
| How to write a formula | [Navigation](#3-built-in-ontological-navigation) · [Closure](#4-relational-closure-operators) · [Expressions](#5-expression-language) · [Bindings](#6-typed-comprehension-and-quantification) · [Examples](#7-examples) |
| How to check a model | [Static analysis](#8-static-analysis) · [Diagnostics](#86-diagnostics) · [Evaluation](#9-evaluating-a-snapshot) · [Reasoning](#10-satisfiability-and-entailment) |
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

```tonto
role Worker specializes Person
    iff some (employments + contracts)
```

The axiom has two directions.

- **Necessity.** Every worker has at least one employment or service
  contract.
- **Sufficiency.** Every person with an employment or service contract
  is a worker.

A class invariant can state the necessary condition alone.

```tonto
role Worker specializes Person {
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
| Type with `iff` | `self` is a candidate, statically typed as the type being defined | Exactly the candidates satisfying the predicate instantiate the type |
| Relation with `iff` | A named source and target, no implicit `self` | Exactly the pairs satisfying the predicate stand in the relation |
| Attribute with `=` | `self` is the owner | The expression gives exactly its values |
| Class invariant | `self` ranges over instances, including instances of subtypes | Every instance satisfies the condition |
| Package invariant | No implicit receiver | The condition holds in the interpretation |

A definition and a ground answer different questions. For example,
`derivedFrom Height` identifies the quality on which a comparison
depends. It leaves open whether two people are compared for equal
height or whether one is taller. A defining predicate settles which
pairs stand in the relation (§2.7.4).

### 1.1 Classifiers and extensions

A classifier can itself be an instance of another classifier. In an
expression, `Person` denotes the classifier entity. `Person.instances`
denotes the people who instantiate it. In `{ p: Person | p != self }`,
`Person` specifies the domain and static type of `p`.

At a given instant, a classifier's **extension** is its set of instances,
an association's extension is its set of ordered pairs, and an attribute's
extension pairs each owner with its values. Navigation returns sets even
at multiplicity one. A missing value yields the empty set.

### 1.2 Interpretation, entailment and evaluation

An interpretation at an instant specifies which entities exist, which
types they instantiate, which pairs stand in each relation and which
values each attribute has. It satisfies the ontology when all its axioms
hold together. The stereotypes and change constraints also impose
commitments across instants (§8.7).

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
checking a complete snapshot. Section 10 covers reasoning about possible
interpretations. Neither evaluation order nor the choice of a graph
format determines the meaning of an axiom.

Section 11 gives conformance cases. The roadmap in §12 is advisory.
If a result depends on an open question in §13, identify the unsupported
case instead of silently choosing a meaning.

## 2. Definitions and invariants

### 2.1 Necessary and sufficient conditions for instantiation

Write `iff` after a type's declaration to state its instantiation
condition. The stereotype still says what kind of type it is. For
example, `Worker` is a role. The `iff` clause states when a person
instantiates that role.

Let `C` specialize a single type `S`, and let `P(x)` stand for the
predicate with `self` bound to `x`. In every admissible interpretation,
for every entity `x`,

```text
x instantiates C  ⇔  x instantiates S and P(x)
```

Specialization restricts the domain to instances of `S`. Within that
domain, `P` is both necessary and sufficient. Outside it, nothing
instantiates `C` and the predicate need not be evaluated. Section 13
leaves the domain open for a root non-sortal or multiple supertypes.
Ultimate sortals cannot take an `iff` clause (§8.7).

The static type of `self` is `C`. The predicate can therefore refer to
members declared on `C` and members inherited from `S`. In §7.6,
`Person` supplies the candidates but the ends belong to `Worker`.
Section 2.8 explains how the evaluator can read these links before
checking endpoint types. Section 8.3 distinguishes that case from a
circular definition.

### 2.2 Defining a higher-order type

```tonto
enum Powertrain { combustion, hybrid, electric }

type CarModel {
    powertrain: const Powertrain
}

subkind ElectricCarModel specializes CarModel
    iff powertrain = electric
```

The same rule applies. The candidates are `CarModel.instances`, which
are classifiers. The predicate reads each candidate's own powertrain.
It never enumerates the cars of that model. The population includes
classifiers from the ontology and its imports (§9.6). Only interpreted
members of `CarModel` enter this candidate domain (§3.1).

### 2.3 Defining when a relation holds

A relation definition gives necessary and sufficient conditions for
two participants to stand in the relation. Name the relation and bind
its participants in source-to-target order.

```tonto
@material relation Employee (employees) [*] -- worksFor -- [1..*] (employers) Organization
    derivedFrom Employment
worksFor(e: Employee, o: Organization) iff
    some x: Employment | x.employee = e and x.employer = o
```

An employee `e` works for an organization `o` if and only if **the same
employment** has `e` as its employee and `o` as its employer. Each such
employment entails the pair. Conversely, the pair entails the existence
of at least one such employment. Several employments can witness the
same pair.

The declaration gives the relation its name, ends, multiplicities and
ground. The line beginning `worksFor(` defines that relation. Here the
two mediations in §2.7.1 already determine the predicate, so the author
can omit the explicit definition. In §2.7.4 the ground leaves the
comparison open and the predicate makes the choice.

For a relation `R` from `A` to `B` with predicate `P`, every admissible
interpretation satisfies

```text
For every a in A.instances and b in B.instances,
    (a, b) belongs to R  ⇔  P(a, b) holds.
```

Every pair in `R` must also have the declared endpoint types. There is
no implicit `self`, even when the declaration is inside a class. The
predicate speaks about both participants. From it one can determine
either participant's neighbors by fixing the other (§2.6).

### 2.4 Defining the values of an attribute

```tonto
kind Order {
    subtotal: number
    shippingCost: number
    total: number = subtotal + shippingCost
}
```

For each order, `total` has exactly the values of its expression. Both
operands are mandatory single numbers, so `+` adds them. An order
with a total of 11 and a subtotal of 8 must have a shipping cost of 3.
The same equation entails the total given the two costs. Check the result
against the declared type and multiplicity. For example, if `shippingCost`
were optional, its absence would yield an empty sum and violate the
mandatory `total`. Section 5.1 gives the rules for absence.

**Migration.** The existing flag in `total: derived number` leaves the
defining expression unstated. Keep parsing this form and report
`legacy-derived-flag`. Replace the flag with a definition when the
intended equation is known. A tool may offer to remove the flag with
`batchSafe: false` because removal drops a modeling claim. Other
modifiers retain their order, as in `total: const number = …`.

### 2.5 Declaration syntax

The following productions extend the existing declarations.
`classHeader` ends before the optional class body. `associationDecl`
covers internal and package-level associations, including any
`derivedFrom` clause. `attributeDecl` includes the stereotypes,
modifiers, type and multiplicity. Section 5.5 gives the expression
grammar and §6 gives the rules for `binding`.

```ebnf
typeDeclaration        ::= classHeader ("iff" formula)?
associationDeclaration ::= associationDecl relationDefinition?
relationDefinition     ::= relationName "(" binding "," binding ")" "iff" formula
attributeDeclaration   ::= attributeDecl ("=" setExpr)?
invariantDecl          ::= "invariant" name ":" formula
```

Use `iff` for both kinds of predicate. For a type, the subject is the
candidate `self`. For a relation, the subjects are the two explicit
participants. Use `=` to specify the values of an attribute. Inside a
predicate, `=` compares sets (§5.1).

A relation definition immediately follows its declaration, at the same
level. The repeated `relationName` uses the existing delimited name rule
and must match the declared verb. It refers to that declaration even
if another class owns a relation with
the same name. An unnamed relation needs a name before it can have an
explicit definition. An elaboration can use the declaration directly.

The two distinct variables have scope only in the formula. Their types
must resolve to the declared source and target, respectively, using
the enclosing class as the source for an internal relation. Even for
a self relation, the variables occupy different positions. They may
denote the same entity unless the predicate or another axiom excludes
that possibility. A relation definition introduces no general syntax
for calling relations in expressions. Moving a relation between a class
and package level moves its definition with it. The participants and
the predicate stay the same.

A declaration without a defining clause retains its structural meaning.
A ground can itself supply a definition (§2.7). Placement of a class
body alongside `iff` remains open (§13).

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

This is a consequence about one navigation end. The proposal provides
no separate definition for either end. An unnamed end has no user-written
navigation name. The elaborator can still refer to it by declaration.
Two employments with the same organization yield one employer. Count
`#employments` to count the employments and `#employers` to count the
distinct organizations.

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

Use the following order to select **one** definition.

1. An explicit `iff` takes precedence. It must respect the named ground.
   For a material relation, each related pair must have a common witness
   of the named type in the selected roles. A predicate can select the
   roles even when declaration order would select another pair. Analyze
   the actual predicate when inferring bounds (§8.4.1).
2. Otherwise, use the complete elaboration if available. Attribute
   diagnostics to the `derivedFrom` clause.
3. Otherwise, retain the grounding axioms. Several extensions may
   satisfy them. For example, naming a quality as a ground still
   leaves the choice of comparison open (§2.7.4).

An elaborated definition participates in typing, dependency analysis,
evaluation and verification exactly as an explicit one does.

#### 2.7.1 Material relation from a relator

For distinct endpoint types, select exactly one mediation from the
relator to each endpoint type. For a self relation, select exactly two
mediations to that type in the same file. The earlier mediation supplies
the source and the later one the target. When two inverse declarations
both name this ground, the later declaration reads the pair in reverse.
Require one instance of the relator that reaches both participants.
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

The following clause makes the chosen direction explicit.

```tonto
supervises(a: Employee, b: Employee) iff
    some s: Supervision | s.supervisor = a and s.supervisee = b
```

Report `material-cardinality-ambiguous` when several exact choices
remain or the two same-typed mediations lack a common file order.
For example, if an employment mediates a person as `worker` and another
as `supervisor`, choosing `x.worker = p` or `x.supervisor = p` selects
different relations to `x.employer`. Offer each expressible, valid
definition with `batchSafe: false`. Leave unnamed ends unnamed.

A missing exact step can still have a valid ground through a supertype.
The current multiplicity check skips such a path. Whether to elaborate it
remains open (§13).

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
isLoyalTo(p: Person, b: Brand) iff
    some m: BrandLoyalty | m.loyalPerson = p and m.brand = b
```

Require one exact pair and one direction. If the mode inheres in and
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
// elaborates to:  iff some (birth & BirthInBrazil.instances)
```

If even one founding reference fails to resolve, withhold the whole
elaboration. Omitting its disjunct could exclude legitimate members.
The [gUFO mapping, §10.1](gufo-mapping.md) already gives the equivalence
`Graduate ≡ Person ⊓ ∃graduatedIn.Graduation`. Section 9.7 distinguishes
this equivalence from a one-way property chain.

#### 2.7.4 Comparative relation

`Height` could ground `tallerThan`, `sameHeightAs` or `muchTallerThan`.
The ground alone cannot select a comparison.

**With an explicit definition**, inspect navigation from each bound
participant. Each such navigation must go through a characterization of
a named quality or intrinsic mode. Report `comparative-reads-beyond-ground`
for a read outside that ground.

```tonto
quality Height {
    centimeters: number
    @characterization (height) [1] -- [1] (const bearer) Person
}

@comparative relation Person (taller) [*] -- tallerThan -- [*] (shorter) Person
    derivedFrom Height
tallerThan(a: Person, b: Person) iff
    a.height.centimeters > b.height.centimeters
```

Each person has exactly one `height`, and each height exactly one `centimeters`, so both operands of `<` are single-valued (§5.1).

**Without an explicit definition**, the relation must supervene on the
named aspects in every interpretation.
For each endpoint, compare the attribute values of the named aspects.
If `a` and `a′` agree on those values, and `b` and `b′` agree on theirs,
then `R(a,b)` and `R(a′,b′)` must have the same truth value. Report
`comparative-not-supervenient` with both pairs if they differ. Section 13
lists cases where equality of the aspect values still needs a definition.

### 2.8 Endpoint axioms and evidence in a snapshot

An endpoint type imposes a necessary condition on every link. In a
snapshot the same link can supply evidence for this condition. In §7.6, suppose the population has two people,
Ana and Bo, and an employment whose employee is Ana.

| Stage | Result |
|---|---|
| Select candidates from `Person.instances` | Ana and Bo |
| Read the asserted employments and contracts for each | One employment for Ana, no links for Bo |
| Evaluate the predicate | `Worker.instances` contains only Ana |
| Check the mediation's endpoint | Ana satisfies the required `Worker` type |

Filtering the mediation by `Worker.instances` before evaluation would
erase the evidence. Conversely, an employee outside `Person.instances`
cannot enter the candidate domain through this link. Retain the tuple
and report its endpoint violation.

Read asserted links directly. Read a defined relation only after computing
its definition. Enumerating `Worker.instances` also requires the computed
extension. Only the latter two operations introduce definition dependencies in this example.

### 2.9 Assertions about defined types and members

**In a declaration**, the proposed syntax disallows naming a defined
type in `instanceOf`. This is a restriction on how the ontology is
written. An assertion of instantiation still has a clear meaning. It
entails the defining condition.
For `subkind Corolla (instanceOf ElectricCarModel) specializes Car`,
report `instance-of-defined-type`. Offer the unique admissible
supertype `CarModel` when that edit is valid, with `batchSafe: false`.
The example assumes the population supplies the model’s powertrain.

**In a snapshot**, evaluate each definition independently of any
claims about its extension, then check those claims (§9).
A missing assertion requires no repair. A supplied fact outside the
computed extension is an error.

| Claim | Required check |
|---|---|
| Membership in a defined type | The entity belongs to the computed extension |
| Membership in a subtype of a defined type | The entity also belongs to the computed supertype extension |
| Tuple of a defined association | The computed relation contains that ordered pair |
| Value of a defined attribute | The computed values for that owner include the value |

Report `membership-contradicts-definition` for membership conflicts and
`tuple-contradicts-definition` for conflicting pairs, including owner–value
pairs. Membership in a subtype entails the supertype’s defining
condition. If a complete snapshot contradicts that condition, the
snapshot violates the ontology. Preserve both the membership claim
and the conflicting evidence for diagnostics (§9.5).

### 2.10 Invariants

An invariant states a formula that every admissible interpretation must
satisfy. It can rule out a combination of facts and thereby entail other
facts. It designates no term for definition, so it adds no edge to the
definition dependency graph (§8.3).

A class invariant applies to each instance, including instances of
subtypes. In this example, `self` is a supervision.

```tonto
relator Supervision {
    @mediation (supervisionsGiven) [*] -- involvesSupervisor -- [1] (const supervisor) Employee
    @mediation (supervisionsReceived) [*] -- involvesSupervisee -- [1] (const supervisee) Employee

    invariant notSelfSupervision: supervisor != supervisee
}
```

Like a relation definition, a package invariant has no `self`. Bind every variable and give every
member an explicit receiver. Report `navigation-end-unresolved` for a
bare member. The same condition can be written at package level.

```tonto
invariant notSelfSupervision: all s: Supervision | s.supervisor != s.supervisee
```

**Names.** An invariant's name is unique among the invariants of its class, or among the package-level invariants of its ontology. A duplicate is reported as `invariant-name-duplicate` (error).

A false invariant is reported on a population as `invariant-violated`, with the instance and the values that made it false. The snapshot layer carries every invariant as a SHACL-SPARQL constraint (§9.7).

### 2.11 Flags and subsetting on defined members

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
`definition-flag-not-implied` as a hint. A snapshot alone cannot check it.

For `subsets`, check that every result for a receiver belongs to the
referenced end for **that same receiver**. For example, a predicate
`p in team.members and p in team.eligible` guarantees that each related
person belongs to that team's members. A predicate such as
`p in team.members.manager` may reach someone outside `team.members`.
A shared path prefix proves nothing about the final targets. Check any
unproved inclusion on the population and report `subsets-violated` with
the receiver and offending targets. Section 13 covers `redefines`.

## 3. Built-in ontological navigation

| Step | Receiver | Result |
|---|---|---|
| `x.types` | Individual or classifier | All classifiers instantiated by `x` |
| `T.instances` | Classifier | All entities instantiating `T` |
| `T.supertypes` | Classifier | Direct supertypes of `T` |
| `T.subtypes` | Classifier | Direct subtypes of `T` |

Each step takes the union over its receivers. With an implicit receiver,
`some instances` means `some self.instances`.

### 3.1 Instantiation

`x in T.instances` and `T in x.types` express the same membership. Include
asserted memberships and all memberships entailed by the axioms. If `x` instantiates `T` and
`T` specializes `U`, then `x` instantiates `U`. Instantiation itself is
nontransitive. Cecil instantiates `Lion` and `Lion` instantiates `Species`.
Neither fact makes Cecil a species.

Tonto uses no numbered ontological orders. Use the existing
[classifiesTypes](../packages/language/src/utils/nature-reasoning.ts)
test to establish that a classifier classifies only types. A `type` or a
classifier restricted to `of types` meets this test. Where the possible
natures include both individuals and types, retain that uncertainty.
An unrestricted non-sortal alone cannot establish that a receiver is a
classifier.

#### 3.1.1 Several `instanceOf` entries

Extend the existing single reference to a nonempty comma-separated list.

```tonto
enum Powertrain { combustion, hybrid, electric }

type CarModel {
    powertrain: const Powertrain
}
category ProductType of types {
    listPrice: number
}
kind Car
subkind Corolla (instanceOf CarModel, ProductType) specializes Car
```

`Corolla.types` contains both classifiers. `Corolla.powertrain` and
`Corolla.listPrice` navigate from the same classifier entity. The example
uses one ultimate sortal and one non-sortal. Listing several classifiers
does not waive disjointness or grant an entity two principles of identity.

Apply the [higher-order target check](../packages/language/src/validation/member-checks.ts)
and the [base specialization checks](../packages/language/src/validation/mlt-checks.ts)
to each entry. Preserve the distinction between proper specialization and
the inclusive `isPowerType` reading. Apply the restriction on naming
a defined type in `instanceOf` (§2.9). When specialization of another entry already entails
an entry, report `instance-of-redundant` and offer its removal.

### 3.2 Specialization

If `T specializes U`, then `U in T.supertypes` and `T in U.subtypes`.
These steps expose only direct edges. For `Poodle specializes Dog` and
`Dog specializes Animal`, a poodle's `types` includes `Animal`.
`Poodle.supertypes` contains only `Dog` in this hierarchy, while
`Poodle.supertypes+` contains both `Dog` and `Animal`.

### 3.3 Name resolution and reserved words

Reserve `instances`, `types`, `supertypes` and `subtypes` as member names.
An end or attribute using one of them would be hidden. Report
`builtin-navigation-name-reused` and leave the choice of a new name to
the author. Classes, packages, relations, enumeration literals and
datatypes retain their existing naming rules. `types` already serves as
a nature keyword. Accept it also in navigation positions.

#### Keyword positions

Keep each word-shaped keyword usable as a name in at least one position,
as required by the [grammar tests](../packages/language/test/grammar.test.ts).

| Word | Where it stands | Class | Nameable as |
|---|---|---|---|
| `invariant` | Begins a declaration | Hard keyword, like a class stereotype | A relation name, an end name, and any other delimited position |
| `iff` | Introduces a type or relation predicate | Hard keyword | The same delimited positions |
| `self` | Begins an expression as a value | Hard keyword | A relation name only. Reserve it for the receiver at a path head (§3.4) |
| `some`, `no`, `all`, `in`, `and`, `or`, `not`, `implies`, `true`, `false` (§5) | Only inside expressions | Soft keyword, like `in` and the relation stereotypes today | Any name position |

`in` already appears in `package sales in shop`. An operator word in
operator position takes its operator meaning. After `.` a word is a
name, so use `self.some` to reach an end named `some`.

### 3.4 Qualification and navigation share `.`

In existing declaration clauses, keep qualified references unchanged.
For example, `Person.graduatedIn` in `derivedFrom` identifies the relation
owned by `Person`. The same rule applies to `specializes`, `subsets`,
`redefines` and `inverseOf`.

In an expression, qualify a name through an import alias or a package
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

1. `self` or a lexically bound variable.
2. A namespace in scope.
3. A classifier or enumeration qualifier.
4. An attribute, ordinary end or built-in end on the implicit `self`.

When a namespace or classifier hides a member, warn with
`path-head-hides-member` and offer the explicit `self.` form.
For later steps, look up the member on the receiver's static type.
Report `short-reference-ambiguous` for unrelated inherited ends with
the same name. This proposal adds no syntax for qualifying such ends
inside an expression.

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
`A` return `{A, B}`. Specialization must remain acyclic, so only
`supertypes*` includes the starting classifier in a valid taxonomy.

### 4.1 Binding

In `self.parent+.organization`, follow `parent` one or more times,
then collect the organizations of all reached entities. In
`self.employers.departments.children*`, include the departments
themselves and all descendants along `children`. `parent+` abbreviates
`self.parent+` where `self` is available.

Closure applies only to the immediately preceding step. Prefix `^` is
absent from the proposal. Closure over a composed expression remains open.

### 4.2 Ordinary ends

For `r` from `A` to `B`, a target must be a legal receiver of that same
step. This holds when `B` is `A` or specializes `A` and the step resolves
to the same relation. A common supertype alone is insufficient. For
`r+` the results have type `B`. For `r*` the result type must also admit
the starting entities. Reject nonrepeatable ends and attributes with
`closure-not-repeatable`.

### 4.3 Ontological ends

`supertypes` and `subtypes` repeat over classifiers. `x.types+` follows
chains of instantiation upwards. In §3.1, Cecil reaches `Species` by this
path without instantiating it. `T.instances+` follows the inverse links.
A branch ends when it reaches an individual. This special traversal rule
does not authorize `p.instances` when `p` is statically an individual.
Preserve all possible result kinds when checking subsequent steps.

## 5. Expression language

### 5.1 Values and sets

A value expression yields a set of entities or datatype values. A
formula yields a truth value. A classifier name, bound variable, literal
or `self` used as a value yields a singleton. Navigation from an empty
set yields an empty set. No special null value participates in a set.

Track a static upper bound for every value expression. Singletons and
`#E` have bound one. Arithmetic has bound one but may yield nothing.
Compose a path starting with the bound of its receiver (§8.4.1).
Use an unbounded upper estimate when no finite one is known. Observing
one value in a particular population cannot justify a static bound.

| Operator | Operands | Meaning |
|---|---|---|
| `=`, `!=` | Two sets of compatible type | Set equality and inequality |
| `in` | Two sets of compatible type | `E in F`: every element of `E` is in `F` |
| `some E`, `no E` | Any set | `E` is non-empty, or empty |
| `#E` | Any set | The number of distinct elements, including zero for the empty set |
| `<`, `<=`, `>`, `>=` | Two values of the same ordered type (`number`, `date`, `time` or `datetime`), each with upper bound at most one | Ordering. False when either operand is empty |
| `+`, `-`, `*`, `/` | `number` values, each with upper bound at most one | Arithmetic. The result is empty when either operand is empty, and when dividing by zero |
| `+`, `-`, `&` | Two sets of entities | Union, difference, intersection |

Use arithmetic for numbers and union or difference for entity sets.
Report `expression-type-mismatch` when the operand kinds do not fit,
and `operand-may-be-multivalued` when an arithmetic or ordering operand
may have more than one value. Datatype-set union remains open (§13).

**Boolean context.** A `boolean` value expression with upper bound at
most one satisfies a formula precisely when its result contains `true`.
An absent value therefore fails this test, but also fails equality with
`false`. A formula used to define a Boolean attribute supplies its truth
value. A direct value expression preserves absence. For example,
`overdue: boolean = dueDate < today` yields false when
`dueDate` is absent. Copying an absent optional Boolean attribute
directly yields the empty set.

**Absence.** Suppose `a` and `b` are optional numbers and both are absent.

| Expression | Result | Reason |
|---|---|---|
| `a = b` | True | Both sets are empty |
| `a in b` | True | The empty set is a subset of every set |
| `a < b` or `a >= b` | False for each | Ordering requires two values |
| `not (a < b)` | True | Negation applies to the comparison result |
| `a + b` | Empty set | Addition requires two numbers |
| `#a` | Singleton containing zero | The set has no elements |

### 5.2 Operators and precedence

The table runs from highest to lowest precedence.

| Level | Operators | Associativity |
|---|---|---|
| 1 | Primary: literals, `self`, names, `( … )`, comprehension `{ x: T \| … }` | |
| 2 | Navigation `.`, postfix closure `+` `*` | left |
| 3 | `#` | prefix |
| 4 | `*`, `/` (arithmetic) | left |
| 5 | `&` | left |
| 6 | `+`, `-` (arithmetic, or union and difference) | left |
| 7 | `=`, `!=`, `<`, `<=`, `>`, `>=`, `in` | none |
| 8 | `not`, `some E`, `no E` | prefix |
| 9 | `and` | left |
| 10 | `or` | left |
| 11 | `implies` | right |
| 12 | `all x: T \| F`, `some x: T \| F`, `no x: T \| F` | the body extends as far right as possible |

`some x: T | F` and `some E` are told apart by the name and `:` that follow `some`.

Postfix closure binds tighter than infix union, so `parent+ + relatedUnits` means `(parent+) + relatedUnits`.

### 5.3 Postfix and infix `+` and `*`

Determine the operator by grammatical position, independent of spacing.
After a navigation step, use the infix form if a right operand begins
there. Otherwise close the step. A right operand can start with a path
head, literal, `(`, `{` or `#`. A following connective such as `and`,
a comparison such as `in`, or a declaration boundary ends the operand.
Account for keyword positions (§3.3) before treating a token as a name.

| Written | Read as |
|---|---|
| `parent+.organization` | Closure, then navigation |
| `parent+ + relatedUnits` | Closure, then union |
| `parent* = ancestorsOrSelf` | Closure, then comparison |
| `parent+ (relatedUnits)` | Union with a parenthesized operand |
| `units * 2` | Multiplication |

There is no unary minus, which would make `parent+ - x` ambiguous. Write a negative constant as `0 - 100` (§13).

Closure applies only to a relation step. `units+` on an attribute is reported as `closure-not-repeatable`.

Preserve the [existing identifier syntax](../packages/language/src/grammar/terminals.langium).
An identifier can contain `-`, `/` and `#` after its initial character.
Thus `a-b` and `a/b` can each be a single name. Write `a - b` and `a / b`
for the operations. At a token boundary `//` starts a comment. Keep
`<…>` import locations distinct from ordering comparisons.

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
  defined. Use the qualified form to disambiguate.

Compare existing `date`, `time` and `datetime` values within their own
types. Their literal syntax and arithmetic remain open (§13).

### 5.5 Core grammar

The grammar below parses expressions before checking their result kinds.
Use `expression` for `formula` and `setExpr` in §2.5, then enforce the
expected kind. This lets parentheses group either a set or a predicate.

```ebnf
expression    ::= quantified | implication
quantified    ::= ("all" | "some" | "no") binding "|" expression
binding       ::= name ":" qualifiedName
implication   ::= disjunction ("implies" expression)?
disjunction   ::= conjunction ("or" conjunction)*
conjunction   ::= negation ("and" negation)*
negation      ::= "not" negation | ("some" | "no") sum | comparison
comparison    ::= sum (compOp sum)?
compOp        ::= "=" | "!=" | "<" | "<=" | ">" | ">=" | "in"
sum           ::= intersection (("+" | "-") intersection)*
intersection  ::= product ("&" product)*
product       ::= count (("*" | "/") count)*
count         ::= "#" count | path
path          ::= (primary | head closure?) ("." member closure?)*
closure       ::= "+" | "*"
primary       ::= literal | "self" | "(" expression ")" | comprehension
comprehension ::= "{" binding "|" expression "}"
literal       ::= number | string | "true" | "false"
```

`name` and `qualifiedName` use Tonto's name rules. `head` and `member`
admit names in the positions specified by §3.3, including `types`.
Resolve enumeration literals as names. Apply §5.3 to distinguish postfix
and infix operators. A closure on a head is legal only if that head
resolves to a navigation step on the implicit receiver. Parenthesize a
quantifier used inside a conjunction or under `not`.

## 6. Typed comprehension and quantification

A binding `x: T` ranges over `T.instances` for a classifier or the
declared literals of an enumeration. Reject built-in and user-defined
datatypes with `binding-over-datatype`. A binding names a type directly.
It cannot take an arbitrary set expression as its domain.

| Form | Result | Empty domain |
|---|---|---|
| `{ x: T \| F }` | Set of domain members satisfying `F` | Empty set |
| `all x: T \| F` | Every member satisfies `F` | True |
| `some x: T \| F` | At least one member satisfies `F` | False |
| `no x: T \| F` | No member satisfies `F` | True |

### 6.1 Scope

```tonto
{ p: Person | p.birthDate != birthDate }
```

Within this predicate, `p.birthDate` belongs to the candidate person.
The unqualified `birthDate` belongs to the enclosing `self`. Binding a
variable never changes `self` or introduces one at package level.

### 6.2 Typing

Relation participants follow the same rules for variable names and
scope. Their domains come from the association ends (§2.5). Both are
in scope throughout the predicate, including nested quantifiers.

The variable is fresh within the enclosing bindings and cannot reuse
a namespace in scope. Its scope is the body of the comprehension or
quantifier. Its static type is `T`. Check the body as a formula. Report
ambiguous references with the competing declarations.

### 6.3 Higher-order comprehension

```tonto
{ t: CarModel | some t.instances }
```

This returns the car models that have at least one instance. Each `t`
is a classifier, so `t.powertrain` reads the model's own attribute and
`t.instances` reaches its cars.

## 7. Examples

### 7.1 Different birth dates

```tonto
kind Person {
    @begin birthDate: const date

    @comparative [*] -- bornOnDifferentDateFrom -- [*] (bornOnOtherDates) Person
    bornOnDifferentDateFrom(a: Person, b: Person) iff
        a.birthDate != b.birthDate
}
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
    hasAncestor(unit: OrganizationalUnit, ancestor: OrganizationalUnit) iff
        ancestor in unit.parent+
}
```

The diamond marks the parent as the whole. The whole end's `[0..1]`
permits a root and rules out multiple parents. The part end's `[*]`
permits leaves.

The defined relation reaches every ancestor. Leave it unstereotyped
because functional parthood need not be transitive.

Here `ancestor` denotes a singleton, so `in` tests whether that unit is
reachable from `unit`. The same pairs determine the inverse end
`descendants`.

### 7.3 Ancestors including self

Use `self.parent*` to include the unit itself. For a root, this gives
a singleton where `self.parent+` gives the empty set.

### 7.4 Higher-order membership by a property of the classifier

```tonto
enum Powertrain { combustion, hybrid, electric }

type CarModel {
    powertrain: const Powertrain
}

kind Car
subkind Corolla (instanceOf CarModel) specializes Car

subkind ElectricCarModel specializes CarModel
    iff powertrain = electric
```

Suppose `Corolla.powertrain` is `hybrid`. Then `Corolla` belongs to
`CarModel` and falls outside `ElectricCarModel`. A model with powertrain
`electric` belongs to both, even before its first car exists. A constant
powertrain makes this a rigid distinction.

For Cardelli's power type, use `isPowerType`. It includes the base itself.
`Person in supertypes+` selects only proper specializations. Using `*`
includes `Person` too, but a predicate can still see only its candidates.

### 7.5 Higher-order membership based on instances

```tonto
type CarModel

role PopulatedCarModel specializes CarModel
    iff some instances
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
    iff some (employments + contracts)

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

Here the employment and contract ends belong to `Worker`. The two
mediations already entail the sufficient condition in §1. The `iff`
clause also requires every worker to have at least one of the two relationships. Each
multiplicity constrains one mediation alone, so `[1..*]` on both would
require both. With `[*]` on each, a contractor can be a worker with
no employer.

With just one founding mediation, `[1..*]` at its relator end can
already require every employee to have an employment (§2.7.1).
The two formulations can then admit the same interpretations. The
explicit `iff` identifies a definition that the snapshot evaluator can
use to establish membership (§2.8).

## 8. Static analysis

### 8.1 Name resolution

Resolve references to declarations before analyzing dependencies. Keep
the relation identity and direction of every navigation step. Preserve
the original source location of a generated step (§2.7). Apply §3.4 to
paths and §6.1 to lexical scope.

### 8.2 Type checking

Check a relation definition against the immediately preceding relation
(§2.5). Resolve both endpoint types before checking the predicate as
a formula. A set such as `e.employments.employer` alone is ill-typed
here. `o in e.employments.employer` is a formula about the pair.
Reject `self` and implicit member navigation in this context.

For each expression, determine whether it is a formula or a value. For a
value, track possible element types, whether they are individuals,
classifiers or datatype values, and an upper bound on the set size.
Check all possible alternatives when navigating a union. For example,
`employments + contracts` may contain two different kinds of relators.
`some` accepts the union even though only an employment has an `employer`.

Check the form of each axiom in §1, the operand requirements in §5 and
the binding rules in §6. Keep endpoint and cardinality obligations
that require actual population data for §9.5.

### 8.3 Dependency analysis

The proposal requires acyclic definitions so the snapshot evaluator
can determine extensions in dependency order. This restriction concerns
evaluation. A cycle alone does not imply a logical contradiction.

Make one node for each exact definition, including elaborations. Draw
`D → E` when computing `D` requires a result computed by `E`. Both ends
of a defined association refer to the same node.

| Operation in `D` | Required results |
|---|---|
| Select candidates, both participant domains or attribute owners | Any definition supplying that domain |
| Read a defined attribute or navigate either end of a defined association | The member's definition |
| Enumerate `T.instances`, including a binding over `T` | Definitions contributing to that extension, including subtypes with definitions under an ordinary `T` |
| Read `x.types` | Memberships established by definitions that can contribute to the result |
| Follow `instances` from a classifier-valued expression | Membership definitions for every possible receiver, plus the results needed to find those receivers |
| Follow a closure | The same dependencies at every reachable step |
| Read asserted links or fixed specialization edges | No definition solely because of an endpoint annotation or classifier name |

Distinguish a domain of candidates from an enumeration of its **completed**
extension. When computing `Worker`, take `Person` candidates independently
of `Worker`. Specialization requires every worker to be a person, so the
computation can add no new candidate to that domain. By contrast,
`Worker.instances` in the predicate reads the very result being computed.
Do not feed subtype claims into an exact supertype definition (§2.9).

For `PopulatedCarModel` (§7.5), include a dependency on each car model
with a definition whose instances can affect the test. Account for possible
receivers from higher-order definitions as well as explicit `instanceOf`
entries. Use possible receivers when building the graph. Waiting for
computed membership to discover an edge can hide a cycle.

Reject a self-loop or a strongly connected component with several nodes.
Report `definition-cycle` with the path of declarations and reads.
For example, `Worker → Worker.isEmployedBy → Worker` is cyclic when the
predicate reads that defined end and the relation needs the extension
of `Worker` as one of its participant domains. Reachability over an
independently established relation requires no recursion between definitions.

### 8.4 Multiplicity checking

Count distinct targets per source and distinct sources per target.
Check both directions even when only one end has a name. A defined
attribute has a value count for each owner. Check all declared bounds
on the completed population, including an omitted bound's default `[1]`.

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

Start with the [material multiplicity rule](../packages/language/src/validation/derivation-checks.ts).
For two consecutive steps with bounds `[l₁..u₁]` and `[l₂..u₂]`,
multiply the upper bounds. The lower bound is `l₂` if `l₁ > 0`, otherwise
zero. Two paths may reach the same target, so multiplying lower bounds
would overcount. For example, two employments with one employer each
yield between one and two distinct employers.

| Form | Lower bound | Upper bound |
|---|---|---|
| Singleton, including a literal or `self` | 1 | 1 |
| `#E` | 1 | 1 |
| Arithmetic | 0 if a value may be absent or division by zero is possible, otherwise 1 | 1 |
| Single end or attribute from one receiver | Declared minimum | Declared maximum |
| Path `a.b` | As above | Product of maxima |
| Union `E + F` | Greater minimum | Sum of maxima |
| Intersection `E & F` | 0 | Smaller maximum |
| Difference `E - F` | 0 | Maximum of `E` |
| `r+` from one receiver | Minimum of one step | Unbounded |
| `r*` from one receiver | Greater of 1 and the one-step minimum | Unbounded |
| Comprehension or built-in step without more information | 0 | Unbounded |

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
associations. For example, `[0..2]` written against `[1..3]` should
offer `[1..2]`. The analysis cannot prove that every count inside the
inferred interval is attainable.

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
mandatory.

| Code | Severity | Condition | Detail and repair |
|---|---|---|---|
| `navigation-end-unresolved` | error | Unknown end or use of `self` or implicit navigation where no receiver is in scope | Receiver type and available ends. A near name is offered as `Change to "…"`. |
| `navigation-by-relation-name` | error | A relation's verb name used as a navigation step | Offer the appropriate named end if available. |
| `member-navigated-from-classifier` | error | A member of a classifier's instances navigated from the classifier entity (`Person.employers`) | Offer `Person.instances.employers`. |
| `path-head-hides-member` | warning | A namespace or classifier hides a member of the implicit `self` at a path head | Name both readings. Offer the explicit `self.` form. |
| `bound-variable-names-namespace` | error | A bound variable shares its name with a namespace in scope | Name the namespace. The author chooses a new name. |
| `comprehension-name-ambiguous` | error | A name in a comprehension cannot be resolved uniquely | Show the competing scopes. Offer each explicit form, `batchSafe: false`. |
| `builtin-navigation-name-reused` | error | An end or attribute named `instances`, `types`, `supertypes`, or `subtypes` (§3.3) | The author chooses a new name. |
| `relation-definition-mismatch` | error | The preceding relation has no name or its name or endpoint types disagree with the definition (§2.5) | Show the declared name and ordered endpoint types beside the supplied signature. |
| `relation-participant-repeated` | error | Both participant bindings use the same name | Identify both bindings. The author chooses a fresh name. |
| `expression-type-mismatch` | error | A definition's right-hand side, a navigation result, or an operand has the wrong type, including a classifier-valued expression where individuals are expected or the reverse | Expected and actual type, with the expression path. |
| `operand-may-be-multivalued` | error | An ordering or arithmetic operand whose static upper bound exceeds 1 (§5.1) | The operand and the steps that make it multi-valued. |
| `binding-over-datatype` | error | A comprehension or quantifier ranging over a datatype (§6.2) | The binding. |
| `invariant-name-duplicate` | error | Two invariants of one class, or two package-level invariants of one ontology, share a name (§2.10) | Both declarations. |
| `instance-of-defined-type` | error | An `instanceOf` names a defined type (§2.9) | Offer replacing it with the defined type's supertype, `batchSafe: false`. |
| `membership-contradicts-definition` | error | Concrete: an asserted membership in a defined type, or in a subtype of one, disagrees with the definition (§2.9) | The entity, the classifier, and the predicate's evaluated values. |
| `tuple-contradicts-definition` | error | Concrete: an asserted association tuple or attribute value disagrees with its definition (§2.9) | The tuple and the definition's evaluated result. |
| `definition-flag-not-implied` | hint | A `const` or `addOnly` written on a defined end or attribute that its definition does not imply (§2.11) | The reads that are not immutable or monotone. |
| `subsets-violated` | error | A defined end's targets are not among the subsetted end's: proven statically, or found on a population (§2.11) | The source and the targets outside the subsetted end. |
| `ultimate-sortal-with-definition` | error | An ultimate sortal with an `iff` clause (§8.7) | The stereotype. |
| `relation-definition-not-allowed` | error | A relation definition with a stereotype other than `@material` or `@comparative` (§8.7) | The stereotype. |
| `rigid-definition-reads-mutable` | error | A rigid type’s definition reads something mutable (§8.7) | The mutable reads. |
| `anti-rigid-definition-immutable` | warning | An anti-rigid type’s definition reads only immutable things (§8.7) | Offer `subkind` or `category`, `batchSafe: false`. |
| `phase-definition-not-intrinsic` | warning | A phase definition reads something relational (§8.7) | The relational reads. Offer `role` (or `roleMixin`), `batchSafe: false`. |
| `role-definition-intrinsic` | warning | A role definition reads only intrinsic things (§8.7) | Offer `phase` (or `phaseMixin`), `batchSafe: false`. |
| `historical-definition-can-lapse` | error | A historical role definition can become false again (§8.7) | The non-monotone reads. |
| `defined-specifics-overlap` | error | Defined specifics of a `disjoint` set can share an instance: proven statically, or found on a population (§8.8) | The two specifics and a witness. |
| `defined-specifics-incomplete` | error, or warning | Defined specifics of a `complete` set can leave an instance of the general uncovered: an error when proven or found, a warning when only absent values leave the gap (§8.8) | For the warning, offer `[1]` on the attribute. |
| `closure-not-repeatable` | error | A closure step whose result cannot receive the same step again (§4.2) | The step, its source and target types. |
| `legacy-derived-flag` | error | The former attribute flag `name: derived Type` (§2.4) | Offer removing the flag, `batchSafe: false`. |
| `definition-cycle` | error | A direct or indirect cycle among definitions | Show the dependency path. |
| `material-cardinality-ambiguous` | warning | Existing code. Several mediation choices or no common file order. Extend this to ambiguous extrinsic-mode paths (§2.7.1–2.7.2) | List the candidates. Offer each candidate definition, `batchSafe: false`. |
| `material-cardinality-mismatch`, `material-cardinality-weaker`, `material-cardinality-narrower` | error, warning, hint | Existing codes. Written vs derived multiplicity of a material relation (§8.4.1) | As today. |
| `definition-multiplicity-mismatch`, `definition-multiplicity-weaker`, `definition-multiplicity-narrower` | error, warning, hint | The same three outcomes for every other defined association (§8.4.1) | The derived bound. A tighter bound offered for `-weaker`. |
| `multiplicity-violated` | error | Concrete: a defined association or attribute breaks a bound | The violated bound and a witness tuple or entity. |
| `comparative-reads-beyond-ground` | error | A comparative definition reads an end other than through the named aspects (§2.7.4) | The offending navigation and the aspects named. |
| `comparative-not-supervenient` | error | Concrete: an undefined comparative relation separates two pairs with indiscernible aspects | The two pairs. |
| `instance-of-redundant` | warning | An `instanceOf` entry is entailed by another entry through specialization (§3.1.1) | Name the entailing entry. Offer to remove the redundant one. |
| `invariant-violated` | error | Concrete: a class or package invariant is false | The receiver or bound witnesses and relevant values. |
| `modal-analysis-unavailable` | information | A `mixin` with an `iff` clause whose form cannot establish semi-rigidity (§8.7) | Keep separate from ordinary type or relation errors. |

When no interval can be inferred, defer the check to the population (§8.4.1).

### 8.7 Ontological well-formedness of definitions

A snapshot shows who belongs to a classifier at one instant. To check
how its membership may change, analyze the form of the predicate and
the commitments of the declarations it reads (§9.6).

#### Kinds of read

**Immutability** concerns change while the reader exists. Treat `const`
members, direct taxonomy edges, membership of a fixed entity in a rigid
classifier and literals as immutable. A path is immutable when every step
is. Comparisons and arithmetic inherit immutability from their operands.

**Intrinsic reads** stay within the entity. These include its attributes,
its qualities and intrinsic modes reached through `@characterization`,
their attributes, and its own rigid or phase memberships. Other reads
are relational. For example, `instances` reads other entities.

A set is **monotone** if it can only grow. A predicate is monotone if,
once true, it stays true. Immutable expressions qualify. Positive paths,
union and intersection preserve growth. Applying `some` to a growing
set preserves truth. Negation, `no`, universal quantification over a
growing domain and comparisons of mutable values provide no such
guarantee in general. Treat reads through defined members transitively.

A rigid membership test on a fixed entity differs from enumerating all
instances of a rigid classifier. New persons can appear without anyone
ceasing to be a person. Include changes to the binding domain in the
analysis of quantifiers, comprehensions and `instances`.

#### Rules

Ultimate sortals supply identity for the candidates. Reject
an `iff` clause on an ultimate sortal with `ultimate-sortal-with-definition`. A base
sortal or non-sortal may have a definition subject to the rules below.
An unstereotyped `class` makes no rigidity commitment.

Allow a defined association with `@material`, `@comparative` or no
stereotype. Report `relation-definition-not-allowed` for other stereotypes.
Attributes may have definitions subject to their existing structural
constraints. Section 13 identifies the question of ordered results.

| Classifier | Check on the predicate |
|---|---|
| `subkind`, `category` | All reads must be immutable |
| `phase`, `phaseMixin` | Warn for any relational read |
| `role`, `roleMixin` | Warn if all reads are intrinsic. The predicate states the relational condition, so omit `role-without-relator` |
| `historicalRole`, `historicalRoleMixin` | Require a monotone predicate. `no graduations` would lapse at the first graduation |
| `mixin` | Report `modal-analysis-unavailable`. The form alone cannot distinguish rigid from anti-rigid cases |

Also warn with `anti-rigid-definition-immutable` when a phase, role,
phase mixin or role mixin reads only immutable inputs. The candidate
domain itself may vary. Exempt historical roles and historical role
mixins. For example, `BornInBrazil` can read a `const` creation link.

These checks rely on declared facts. An attribute that happens to remain
unchanged in a sample population supplies no static guarantee. Declare
`const` only when that commitment holds in the domain.

### 8.8 Generalization sets over defined types

A `disjoint` set requires mutual exclusion among the specifics. A `complete`
set requires them to cover the general's extension. The following cases
admit direct proofs.

- Equality with distinct literals on one single-valued attribute implies
  disjointness.
- Testing every literal of a mandatory single-valued enumeration covers
  the domain.
- Complementary comparisons such as `a < c` and `a >= c` on a mandatory
  single-valued number prove both properties.

Compare predicates over the same candidate domain. For a mixed set,
include the membership of ordinary specifics in the check. A static
counterexample must identify an admissible witness, such as an age
of 16 for overlapping limits of 18 and 21. Use `defined-specifics-overlap`
or `defined-specifics-incomplete`. Check undecided cases on populations.
An actual uncovered or multiply classified instance is an error.

```tonto
kind Person {
    ageInYears: number
}

phase Child specializes Person
    iff ageInYears < 18

phase Adult specializes Person
    iff ageInYears >= 18

disjoint complete genset LifeStage {
    general Person
    specifics Child, Adult
}
```

This is the standard shape of a phase partition given by definitions. Both predicates read one intrinsic attribute, and their comparisons are complementary.

If `ageInYears` were optional, an absent age would satisfy neither
comparison (§5.1). Warn with `defined-specifics-incomplete` when
absence is the only potential gap. Offer `[1]` if a mandatory age would
be appropriate. An actual uncovered person is an error.

## 9. Evaluating a snapshot

### 9.1 Evaluation model

The following procedure checks a specified population against the
axioms. It assumes completeness for the facts on which the definitions
depend. Applying it to a partial description could turn a missing fact
into an unwarranted negative conclusion (§1.2).

Use the same semantics for eager evaluation, caching and on-demand
queries. Evaluate every definition over its domain at one instant.
A value that existed in a previous snapshot cannot supply a missing
value in this one.

### 9.2 Built-in navigation

Use one interpreted membership relation for `types` and its inverse
`instances`. Include specialization consequences as definitions become
available. Keep the direct specialization graph separate, so transitive
inference never changes the result of one `supertypes` step.

### 9.3 Closure evaluation

For `+`, initialize a worklist with the first-step targets. For `*`,
initialize it with the starting entities. On removing an entity, add it
to the result and enqueue its successors only if it has not already been
processed. This terminates on a finite graph and lets a positive-length
cycle reach its starting entity.

### 9.4 Comprehension evaluation

Enumerate the binding domain from §6, retaining each member for which
the predicate holds. Indexes and query rewrites may avoid a full scan.
They must preserve distinct results, empty domains and the enclosing
receiver.

### 9.5 Evaluation order

Resolve and type-check definitions, including elaborations, then validate
the dependency graph (§8.3). In §7.6 the graph has only one edge.

```text
Worker.isEmployedBy → Worker
```

The relation ranges over workers and organizations. Only `Worker` has
a definition, so only that domain requires an edge. Both definitions
read asserted mediations. The `Worker` endpoint annotations impose
checks on the result.

1. Load the population. Separate claims about defined memberships, tuples
   and values before applying any inference that could use them as facts.
   Retain raw asserted links and ordinary subtype memberships.
2. Establish ordinary memberships and their specialization consequences.
   Where a consequence requires a defined membership, retain that
   obligation for checking against the definition.
3. Evaluate in dependency order, prerequisites first. For each result,
   update the corresponding membership, link or value indexes, including
   inverse navigation and ordinary specialization consequences.
   For a relation, include exactly the pairs in the two domains that
   satisfy its predicate. An implementation may join the participants
   through a common witness instead of enumerating every pair. Preserve
   the original asserted facts for endpoint and contradiction checks.
4. Check the claims from step 1 and the obligations from step 2. Check
   endpoint types, multiplicities, specialization, `subsets`, comparative
   grounds, generalization sets and the remaining structural rules.
5. Evaluate class and package invariants on the completed interpretation.
   Report the receiver or binding and the values that explain a failure.

### 9.6 Interpretations and time

A population is a finite graph of current facts in the gUFO export's
vocabulary. Tonto still declares types and introduces no syntax for
individuals. Use the ontology and its imports for the classifier universe.
Keep the schema's direct edges distinct from inferred graph triples.

Concrete evaluation assumes the supplied facts are complete for the
expressions being checked. For example, `no contracts` succeeds when
the input and applicable definitions supply no contract for that receiver.
An incomplete graph cannot establish absence in the world. Report
results relative to the supplied snapshot.

`const`, `addOnly` and historical founding constrain changes across
instants. The form checks in §8.7 use those commitments. Evaluating a
single population cannot prove that a flag or modal property holds
throughout a lifetime.

### 9.7 What the gUFO export writes

The [gUFO mapping](gufo-mapping.md) distinguishes the ontology's
“at some time” reading (§3) from the snapshot layer (§18). Keep the
snapshot OWL module and its companion SHACL shapes distinct. Generating
the snapshot layer must leave the ontology unchanged.

**Snapshot layer.** Include every definition and invariant. Generate
SHACL rules or equivalent SPARQL `CONSTRUCT` queries for memberships,
association pairs and attribute values. Run them in §9.5 order, keeping
claims separate. A merge with the original graph before checking would
let a false claim verify itself. Use SHACL-SPARQL constraints for the
concrete checks, including package invariants even when there are no
class instances.

A path can use SPARQL sequence `p1/p2`, inverse `^p`, and closure `p+`
or `p*` over the corresponding edges. Preserve set semantics, including
distinct counts when several paths reach one target. Translate equality
as equality of whole sets. A match between one pair of values cannot
establish that two sets are equal.

**Ontology.** Emit only axioms that hold for facts accumulated over time
and meet the existing OWL 2 DL restrictions. For an exact equivalence,
evaluating on the accumulated graph must give the union of the per-instant
results. In particular, several witnesses found in that graph may have
existed at different times.

| Form | What can be written |
|---|---|
| Classifier defined by existence along one path or a union of paths | `owl:equivalentClass` with the candidate domain and existential restrictions when the witnesses coincide in time |
| Relation whose predicate is equivalent to membership in a path | `owl:propertyChainAxiom` where sound and allowed by the gUFO mapping §9.2. This implies the association from the path in one direction only |
| Definition lacking a sound translation | Retain independent structural axioms, withhold the definition and report the omission |

For a relation, prove that every pair reached by the proposed chain
satisfies the predicate. A shared employment witness in §2.3 suffices.
If the predicate also requires a particular kind of contract, emitting
the unqualified chain could entail extra pairs. Withhold it in that case.

For the path cases, require each step after the first to stay fixed
while its intermediate entity exists. Check the candidate domain and
any type filter as well. Rigid membership suffices for an existing
witness. For historical membership, show that the path and membership
overlap. A link that ended before a historical role began would fail
that test. A filter on a mutable classification may likewise combine
facts from different instants.

In §7.6, each employment or contract identifies a worker at the instant
it holds, and every worker has at least one of them. The ontology can
therefore express the equivalence for `Worker`. For `worksFor`, the
property chain cannot exclude a claimed employer without an employment.
The snapshot check still has to enforce exactness.

Withhold definitions using negation, `no`, `all`, independent conjuncts,
counts or comparisons of mutable values under this translation. For
example, the accumulated graph may contain both a person's childhood
and adult ages. Check the partition in §8.8 on each snapshot.

## 10. Satisfiability and entailment

A verifier can ask whether the axioms admit any interpretation
(**satisfiability**) or whether every admissible interpretation satisfies
a proposed consequence (**entailment**). To challenge an entailment,
look for an interpretation satisfying the axioms and falsifying the
consequence. A completed snapshot supplies one particular interpretation.

For example, take §1 with Ana known to be a person with a contract.
With only the invariant, an interpretation in which she is outside
`Worker` is a counterexample to sufficiency. Adding the definition
excludes every such interpretation. The endpoint axioms in §7.6
would also exclude it.

For a type `C` with candidate domain `D` and predicate `P`, a relation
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

Keep instantiation distinct from specialization, enforce the acyclic
specialization hierarchy and encode closure as reachability, including
the identity case for `*`. Preserve higher-order memberships and their
specialization consequences.

Distinguish a violation in a supplied population from a counterexample
found by searching possible populations. Report the witnesses and, for
bounded search, the scope of each domain. Finding no counterexample
within a bound proves nothing outside it. An acyclic dependency graph
establishes an evaluation order alone.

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
| `self.supertypes+` | All reachable supertypes |
| `self.supertypes*` | Source classifier plus supertypes |
| `self.subtypes+` | All reachable subtypes |
| `self.supertypes` | Direct supertypes only |
| `self.subtypes` | Direct subtypes only |
| `self.instances` | Interpreted instances, including membership inherited through specialization |
| `self.types` | Interpreted types, including membership inherited through specialization |
| `Person` in expression position | The classifier entity itself |
| `{ p: Person \| some p.birthDate }` | Typed comprehension |
| Higher-order comprehension | Returns classifier values |
| `x.types+` | Reachability up instantiation chains. Contains classifiers `x` does not instantiate |
| `p.instances` with `p` statically an individual of a first-order class | `expression-type-mismatch` |
| Classifier definition with `iff` | Exact membership equivalence over the candidate domain |
| Type or relation declaration followed by `= …` | Syntax error. Only an attribute takes a defining equation |
| Attribute definition using `=` | Exact value definition with type and cardinality checks |
| `worksFor(e: Employee, o: Organization) iff …` in §2.3 | One predicate defines the relation and determines both ends |
| One employment of Ana at A and another of Bo at B | Neither (Ana, B) nor (Bo, A) follows from these witnesses |
| Two employments of Ana at A | One pair (Ana, A), visible from each end |
| Wrong relation name or reversed distinct endpoint types | `relation-definition-mismatch` |
| `supervises(x: Employee, x: Employee) iff …` | `relation-participant-repeated` |
| `self` in an internal relation predicate | `navigation-end-unresolved` |
| `iff e.employments.employer` as a relation predicate | `expression-type-mismatch`. A set of organizations cannot serve as a formula |
| `iff o in e.employments.employer` | Equivalent to the shared-witness predicate in §2.3 |
| Invariant with the same predicate as a defined type | Constraint only. It does not define membership |
| Closure over cyclic finite relation | Evaluation terminates |
| Defined type over asserted mediation | No spurious computational cycle |
| Cyclic definitions | Dependency error |
| Defined association multiplicity violation | Verification counterexample |
| User-defined end named `instances` | `builtin-navigation-name-reused` error |
| Candidate outside a defined type's domain satisfies its predicate | Not classified as an instance |
| Candidate inside the domain satisfies the `iff` predicate | Must instantiate the defined type |
| Candidate inside the domain fails the predicate | Must not instantiate the defined type |
| Asserted pair outside a defined relation’s endpoint types | Report the offending pair. No silent filtering |
| `.types` includes specialization-entitled membership | Included in interpreted typing |
| `.instances` includes instances inherited from a subtype | Included in interpreted extension |
| `.supertypes` omits indirect ancestors | Immediate edges only |
| `.supertypes+` includes indirect ancestors | All reachable supertypes |
| `self.parent*` with no parent edge | Singleton set containing `self` |
| `self.parent+` with no parent edge | Empty set |
| Unqualified `parent+` in a context with `self` | Equivalent to `self.parent+` |
| Unqualified outer attribute inside a comprehension | Resolves against enclosing `self` |
| Ambiguous comprehension name | Static ambiguity diagnostic. No guessed binding |
| Asserted mediation endpoint typed by defined type | Evidence is readable before membership validation |
| Defined relation depends on its own closure | Rejected as a definition cycle |
| `shop.Customer.instances` in an expression | Qualified classifier name, then navigation |
| `Person.graduatedIn` in a `derivedFrom` clause | Qualified relation reference, unchanged |
| `Person.employers` in an expression, `Person` first-order | `member-navigated-from-classifier`, with `Person.instances.employers` offered |
| `Corolla.listPrice` where `Corolla` instantiates `ProductType`, which owns `listPrice` | Navigation from the classifier `Corolla` |
| Path head names both a used package and a member of `self` | Resolves to the package. `path-head-hides-member` warning, `self.` form offered |
| Comprehension variable named like an import alias | `bound-variable-names-namespace` error |

### 11.2 Grounding, membership and migration

| Test | Expected result |
|---|---|
| `@material … derivedFrom Employment`, one exact mediation per end | One employment witnesses the pair (§2.3) |
| Self material relation over two same-typed mediations in one file | Earlier mediation supplies the source. The inverse declaration reads it crossed |
| Same, with the mediations in two files | No elaboration. `material-cardinality-ambiguous` with each candidate offered |
| `@material … derivedFrom BrandLoyalty` (extrinsic mode) | One loyalty has the person as bearer and the brand as dependence target (§2.7.2) |
| `historicalRole … derivedFrom Person.graduatedIn` | Equivalent to `iff some graduations`. Agrees with the gUFO export's `owl:equivalentClass` |
| `historicalRole … derivedFrom BirthInBrazil` | Equivalent to `iff some (birth & BirthInBrazil.instances)` |
| `@comparative … derivedFrom Height` without `iff` | No elaboration. Supervenience checked on concrete models |
| `tallerThan(a: Person, b: Person) iff …` grounded in `Height` but reading an unrelated property | `comparative-reads-beyond-ground` error |
| Explicit `iff` beside an elaborating `derivedFrom` | The explicit definition replaces the elaboration |
| Written multiplicity disjoint from the derived one | Error, as `material-cardinality-mismatch` today |
| Derived multiplicity of `employments.employer` | Composition of the two mediations' bounds |
| `(instanceOf CarModel, ProductType)` | `.types` contains both |
| `instanceOf` listing a type and one of its supertypes | `instance-of-redundant` warning, removal offered |
| `subkind ElectricCarModel specializes CarModel iff …` | Candidates are `CarModel`'s instances |
| `self` in a defined type's `iff` | Typed as the classifier being defined. Its ends and its supertypes' ends resolve |
| `Worker iff some (employments + contracts)` with `Worker`-typed mediations | Membership computed from the asserted tuples. No cycle |
| A defined type's `iff` reading a defined member of the same classifier | `definition-cycle` |
| `name: derived number` (former flag) | `legacy-derived-flag` error. Flag removal offered, not batch-safe |
| `total: number = …` | Defined attribute |
| `total: number` | Attribute constrained by its type and multiplicity alone |
| `total: number =` | Syntax error. The expression is missing |
| A class or relation named `instances` | Accepted |
| `x.types` in an expression | Built-in navigation, although `types` is a keyword |
| An end named `some`, navigated as `self.some` | Navigation. A bare `some` is the operator |
| An end named `self` | Error under the name rules in §3.3 |
| A relation named `invariant`, `iff`, or `self` | Accepted |

### 11.3 Expressions and invariants

| Test | Expected result |
|---|---|
| `some (employments + contracts)` | Parenthesized set accepted |
| `not (ageInYears < 18)` | Parenthesized predicate accepted |
| `some x: T \| F`, `no x: T \| F`, `all x: T \| F` over empty `T` | False, true, true respectively |
| `#employers` with two employments at the same organization | Singleton containing one |
| `units / 0` | Empty set |
| `a-b` and `a - b` | One identifier and a subtraction or difference, respectively |
| `p.birthDate != self.birthDate`, both absent | False |
| `ageInYears < 18`, `ageInYears` absent | False |
| `a < b` where `a` may hold several values | `operand-may-be-multivalued` |
| `subtotal + shippingCost`, both single-valued numbers | Addition |
| `employers + volunteerOrganizations` | Union |
| A number added to an entity set | `expression-type-mismatch` |
| `units * 2` | Multiplication |
| `parent* .organization`, `parent+ = x` | Closure, then navigation or comparison |
| `parent+ (relatedUnits)` | Union with a parenthesized operand |
| `units+` on an attribute | `closure-not-repeatable` |
| `powertrain = electric`, `powertrain` of an enumeration type | Bare literal resolved by the expected type |
| `{ d: date \| … }`, `all a: Address \| …` | `binding-over-datatype` |
| `all c: Color \| …` over an enumeration | Accepted |
| Invariant in a class body | Holds for every instance, including subtypes' instances |
| Package-level invariant using an unqualified member name | `navigation-end-unresolved` |
| Two invariants of one class with one name | `invariant-name-duplicate` |
| `subkind Corolla (instanceOf ElectricCarModel) specializes Car` | `instance-of-defined-type`. `CarModel` offered |

### 11.4 Population checks and stereotypes

| Test | Expected result |
|---|---|
| Claimed total 12 with subtotal 8 and shipping cost 3 | Computed total 11 and `tuple-contradicts-definition` |
| `p in team.members.manager` for an end subsetting `members` | No static proof from the prefix. Report an outside manager on a population |
| Two nodes linked in a cycle | Both closures reach both nodes from either node |
| Written `[0..2]` and derived `[1..3]` | Warning with `[1..2]` offered |
| Population asserts a `Worker` with neither employment nor contract | `membership-contradicts-definition` |
| Instance of an ordinary subtype fails its supertype’s `iff` predicate | `membership-contradicts-definition`. Not removed from the subtype |
| Asserted tuple of a defined association that its definition does not produce | `tuple-contradicts-definition` |
| Defined end over a stable domain with only `const` steps | Implied `const` |
| `const` written on a defined end over mutable steps | `definition-flag-not-implied` (hint) |
| `kind … iff …` | `ultimate-sortal-with-definition` |
| `@mediation` with a relation predicate | `relation-definition-not-allowed` |
| `subkind … iff some employments` | `rigid-definition-reads-mutable` |
| `role … iff powertrain = electric`, `powertrain` `const` | `anti-rigid-definition-immutable` and `role-definition-intrinsic`. Offer legal stereotype changes |
| `phase … iff some employments` | `phase-definition-not-intrinsic`. `role` offered |
| `role … iff ageInYears >= 65` | `role-definition-intrinsic`. `phase` offered |
| `historicalRole … iff no graduations` | `historical-definition-can-lapse` |
| `role PopulatedCarModel … iff some instances`, nothing mediates it | Accepted. `role-without-relator` does not apply |
| `Child iff ageInYears < 18`, `Adult iff ageInYears >= 18`, `disjoint complete`, age mandatory | Proven disjoint and complete |
| The same with `ageInYears: number [0..1]` | `defined-specifics-incomplete` (warning). `[1]` offered |
| `Child iff ageInYears < 18`, `Minor iff ageInYears < 21`, `disjoint` | `defined-specifics-overlap` |
| `iff some instances` over `CarModel` with a defined type among its instances | Dependency on that classifier |
| `overdue: boolean = dueDate < today`, optional `dueDate` absent | Singleton containing false |
| A material path implies a link, but a second claimed link has no supporting path | The OWL chain implies the first link. The snapshot rejects the second |
| gUFO export of `Worker iff some (employments + contracts)` | `owl:equivalentClass` in the ontology. SHACL rule in the snapshot layer |
| gUFO export of `Child iff ageInYears < 18` | Snapshot layer only. Withheld from the ontology and noted |

## 12. Implementation roadmap

Keep the formulas inline in a single Langium language and document.
Use distinct typed AST nodes for invariants, definitions and expressions.
Grammar fragments may live in separate files. Keep expression resolution,
type checking and diagnostics in dedicated services. They can share the
linking and validation pipeline and use either Langium scopes or a
dedicated resolver. Read declarations through a model interface that
preserves the existing structural rules.

1. Extend the [entry grammar and fragments](../packages/language/src/grammar/)
   and regenerate the AST. Test both placements of relation definitions,
   participant scope, keyword positions, adjacent declarations,
   grouping, closure, migration and `instanceOf` lists.
2. Implement resolution and typing through the model interface above. Reuse
   Tonto's scopes, nature checks, mediation selection and interval logic.
   Give each diagnostic a `tonto rules` entry and a worked example.
3. Elaborate grounds and construct the graph. Test cycles, candidate
   evidence, both directions of a relation, flags and phase partitions.
4. Build the snapshot evaluator and compare computed extensions and
   violations against the cases in §11. Use the same cases for verifier
   translations.
5. Extend the gUFO export and test the snapshot layer separately from
   the accumulated ontology. Check that an OWL property chain alone
   never counts as verification of an exact association.

## 13. Open questions

The following choices remain open. The examples in earlier sections do
not decide them.

| Area | Decision needed |
|---|---|
| Candidate domains | How should a root non-sortal specify its domain? With several supertypes, is the intersection sufficient? Is any further syntax needed for higher-order domains? |
| Type definitions with bodies | Where does `iff` go when the same declaration has a body? How does the parser distinguish a body from a comprehension or the next declaration? |
| Specialization and inheritance | Does a specialized end restrict an existing relation, introduce a new one, or both? How does dispatch work before membership is known? Are concrete definitions inherited or overridable? How does `redefines` apply? |
| Assertions | Should the restriction on `instanceOf` in §2.9 apply only to snapshot evaluation? As an axiom, `Corolla (instanceOf ElectricCarModel)` would entail a fact about its powertrain. |
| Instantiation | How do explicit `@instantiation` links and their RDF properties interact with `types`, `instances` and claims of defined membership during population loading? |
| Grounding | Can an inherited mediation, characterization or external dependence supply an exact path? Which restrictions are required to respect narrower endpoints? |
| Comparative relations | How should the comparison of aspect values handle absent or multivalued attributes and multiple aspects of the same type? |
| Values | What syntax and semantics should temporal literals and arithmetic, unary minus and datatype-set union have? How would a set-valued definition supply the order of an `ordered` attribute? |
| Closure and classification | Should closure extend to composed binary expressions? Is any extension operation needed beyond `.instances`? Would a future version check stratification by ontological order? |
| Verification | What model of successive instants would support proofs of rigidity, historical persistence and written change constraints? |
