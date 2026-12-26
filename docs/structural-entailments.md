# What Tonto already entails

**Design review.** Before writing a definition, try removing it. Can
two interpretations agree on all the remaining facts and differ on
the answer? If they can, the definition adds information. If the
answer is forced, identify the rules that force it in both directions.

The [state evaluator](instances-extension.md#5-evaluating-a-state)
has a further question. Which facts establish the result independently?
A required witness may be unnamed in an open ontology. A complete state
must supply enough evidence to identify it. A successful run on one
state illustrates the argument. It cannot establish equivalence for
every interpretation.

## Who is a borrower?

Compare the [tutorial](relational-tutorial.md#3-when-does-a-role-need-a-definition)
with the [runnable fleet](examples/fleet/README.md).

| Loan's borrower | Loans per person at that end | What follows from this mediation alone |
|---|---|---|
| `Borrower` | `[1..*]` | Borrowers are exactly the people reached by a loan. |
| `Borrower` | `[*]` | A loan establishes membership. Someone else could also be a borrower. |
| `Person` | `[*]` | The mediation identifies people and leaves membership in Borrower open. |
| `Person` | `[1..*]` | Every person needs a loan, including Cy. This changes the domain constraint. |

For the first row, a borrower must have a loan by the lower bound.
Everyone reached by the mediation must be a borrower by endpoint typing.
The same reasoning applies to **any current association** with a positive
lower bound at the opposite end, including an unnamed end. It applies at
the declared type. A bound inherited by MultiBikeBorrower cannot tell
us which borrowers play that more specific role.

There is a vocabulary choice here. With `Borrower` at the endpoint,
`loans` is a member of Borrower. To ask about an arbitrary person `p`,
use `some l: Loan | l.borrower = p`. With `Person` at the endpoint,
`p.loans` is available for every person. The fleet defines
`definition: Borrower iff some loans` to select exactly the borrowers. Moving the endpoint also affects the
source of the material relation and its bounds.

**Preview check.** In a copy of the fleet, remove the definition of
Borrower from the axioms. In the ontology, change the first mediation
and replace the material declaration as below.

```tonto
@mediation (loans) [1..*] -- [1] (const borrower) Borrower
```

```tonto
@material relation Borrower (borrower) [0..1] -- borrows -- [1..*] (bikes) Bicycle
    derivedFrom Loan
```

In [S1](examples/fleet/S1.state), `Borrower.instances` is `{Ana}` and
`borrows(Ana, bike17)` is true. Change Bo's declaration to
`individual Bo instanceOf Borrower` and the evaluator reports a missing
loan for Bo. It creates no loan. Two optional mediations, as in
[Worker](relational-extension.md#76-defining-worker), leave open whether a
worker needs at least one of them. Requiring both would exclude a worker
with only a service contract.

## Who is an agreement partner?

The [exchange](examples/exchange/README.md#can-we-omit-the-role-definition)
combines four rules. Remove the definition of the role from the axioms
and keep the two relation predicates.

1. Each position requires an AgreementPartner as bearer and counterparty.
   This establishes membership directly from the position facts.
2. Every AgreementPartner must occur in `mediatedBy` by `[1..*]`.
3. The complete generalization set and the two redefinitions make
   `mediates` exactly the union of the two specific relations.
4. Following either predicate ends at a bearer or counterparty.
   This proves that every partner has a position.

The first step supplies independent evidence. The other three exclude
extra members. The preview returns Ana and Bo and all six general links.
Adding a third partner with no positions violates the lower bound.
Without completeness a further kind of economic relator could mediate
someone independently of those positions. The first step alone would
establish only one direction.

This also explains why a declaration's usefulness can outlive its
logical necessity. A modeler may want to state explicitly what a partner
is. An evaluator must still [check the evidence](design-decisions/verification.md#ver-03-preserve-independent-evidence-for-definitions)
for a written definition. Never remove it automatically.

## When is only one classification left?

The race organizer admits only unassisted bicycles to class A.
The catalog recognizes two kinds of drive.

```tonto
ontology catalog
kind Bicycle
subkind ElectricBike specializes Bicycle
subkind UnassistedBike specializes Bicycle
subkind ClassACompetitionBike specializes Bicycle
disjoint complete genset drive where ElectricBike, UnassistedBike specializes Bicycle
disjoint genset raceRules where ClassACompetitionBike, ElectricBike specializes Bicycle
```

```tonto
state Race of catalog {
    individual bike17 instanceOf ClassACompetitionBike
}
```

Every class A bicycle is a Bicycle, so `drive` requires at least one
listed classification. The disjointness in `raceRules` excludes ElectricBike.
Consequently every class A bicycle instantiates UnassistedBike. The proof
uses completeness of the first set and disjointness of the second.
Disjointness of the first set is unnecessary. This establishes inclusion
of extensions. A declaration of essential specialization is a
[separate commitment](design-decisions/multi-level-modeling.md#mlt-10-specialization-is-an-essential-refinement).

| Change made independently | Consequence | Preview result |
|---|---|---|
| As written | UnassistedBike is forced | `UnassistedBike.instances` is `{bike17}` |
| Assert `UnassistedBike(bike17)` too | Consistent | Accepted |
| Assert `ElectricBike(bike17)` instead | Conflicts with raceRules | `disjointness-violated` |
| Remove `complete` from drive | Neither listed choice is forced | Accepted with neither |
| Remove raceRules | Both choices remain possible | `coverage-violated` until a choice is supplied |

The preview applies [elimination](design-decisions/instances-and-identity.md#ins-07-inference-by-elimination-needs-an-exhaustive-candidate-set)
to [ordinary classifications](../packages/language/src/state/identity.ts)
before evaluating definitions. The [final check](../packages/language/src/state/population.ts)
distinguishes an unresolved choice from a contradiction and explains
exclusions. A defined specific still needs independent evidence.
The [regression tests](../packages/language/test/state-coverage.test.ts)
also cover chained inferences, higher-order types and histories.

## Other sources of consequences

| Tonto commitment | What follows | Where a choice remains |
|---|---|---|
| Ordinary endpoint typing and specialization | A supplied link classifies its participants, including inherited types. | Requiring a partner does not pick a named partner. A claim on a defined link still needs verification. |
| `inverseOf` | One association determines both directions after exchanging arguments. | Different bounds or flags on opposite ends can be appropriate. |
| `specializes` or `subsets` on a relation | Every specific pair belongs to the general relation. | Equality and [persistence of the subset](cambridge-properties.md#a-separate-problem-with-subsets) require further premises. |
| `redefines` | Equal value sets for each applicable receiver. A [complete cover](relational-extension.md#213-definitions-from-covering-redefinitions) can determine the whole general relation. | Even overlapping branches must each give the full result where applicable. |
| `@material` and `derivedFrom` | With unambiguous paths and no overriding predicate, a shared relator or extrinsic mode supplies the pairs. | One symmetric mediation to two spouses leaves orientation open. Independent witnesses for each participant do not suffice. |
| Historical role with founding relations | Each resolved ground supplies an event test. Multiple grounds give a disjunction. | Check the event time and the current candidate domain separately. |
| `@comparative` and `derivedFrom` | The ground constrains which aspects can determine the answer. | Height alone cannot choose between taller and equally tall. |
| Complete generalization set | The general extension equals the union of the specifics. | The union alone rarely determines an individual specific. Disjointness adds exclusion. |
| Ultimate sortals and common subtypes | Identity and exclusions can force the only admissible classification. | Seeing one kind under a category in a diagram does not establish exhaustiveness. |
| `@instantiation` | The association restricts the single instantiation relation to the declared endpoints. | A type can lose approval while keeping its own instances. |
| Power type | Membership follows from specialization, including the base itself. | Membership in a more specific categorizer needs its own grounds. |
| Named categorizer and enumeration | Listed specifics have essential membership. An [exhaustive list](instances-extension.md#36-closing-a-higher-order-extension) also entails rigidity of the categorizer. | Coverage of bicycles alone leaves room for other styles. A matching categorization and its bounds matter. |
| Equations and functionality | Each bicycle has exactly one style, so distinct borrowed styles cannot outnumber borrowed bikes. | Several bikes can share a style. Equal counts need further evidence. |

## How to use the review

- **Modeling.** Start from the structural declarations. Give a
  counterexample for each direction that still needs an axiom. If an
  explicit predicate selects a narrower material relation, retain it.
- **Evaluation.** Use independent facts first, then compute definitions
  and verify claims. Keep the original bounds, coverage and endpoint
  checks. A required pair can fail even when both entities exist.
- **Histories.** Apply the projection argument only where both
  directions concern the same instant. A [settled birth](temporal-integration.md#settled-participation)
  establishes earlier qualification. It cannot establish that the
  person born is alive now.
- **Tooling.** Prefer an explanation that cites the endpoint, bound,
  cover or excluded alternative. A general redundancy checker would
  need more than these local proofs. No new diagnostic is proposed here.
