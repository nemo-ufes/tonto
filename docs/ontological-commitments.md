# What must an ontology leave possible?

Can a person borrow two bicycles at once? Consider the
[fleet](examples/fleet/fleet.tonto). Each bicycle has at most one
current loan. A person can have several.

## An invariant or a conjecture?

To limit each person to one bicycle, add an invariant to the
ontology's [axioms](examples/fleet/fleet.axioms). Both forms below impose the same limit. Choose one.

```tonto
invariant: all person: Person | #person.bikes <= 1
```

```tonto
invariant oneBikePerPerson: all person: Person | #person.bikes <= 1
```

To check whether the original fleet already entails the limit, write a
[conjecture](relational-extension.md#2102-conjectures) in the same file. The
ontology remains unchanged.

```tonto
conjecture oneBikePerPerson: all person: Person | #person.bikes <= 1
```

[S1](examples/fleet/S1.state) satisfies the formula. Give Ana a second
loan for bike41. The resulting state is admissible in the original
fleet and refutes the conjecture. With the invariant in force, the
same state violates it. [VER-11](design-decisions/verification.md#ver-11-conjectures-belong-to-verification)
keeps the conjecture out of the ontology. The evaluator preview reports each
valid state that refutes a conjecture. It proves none.
[`tonto prove`](logic-exports.md#5-proving-a-conjecture) asks a theorem prover whether a
conjecture follows from the axioms, and the Alloy Analyzer can look for a
counterexample in the [model exported to it](logic-exports.md#3-alloy).

If the fleet leaves the limit open on purpose, say that with an
[independence claim](relational-extension.md#2103-independence-claims):

```tonto
independence oneBikePerPerson: all person: Person | #person.bikes <= 1
```

It constrains nothing either. `tonto prove` finds a state in which the limit
holds and one in which it does not. If the invariant is added later, the answer is that
the axioms settle the matter.

## Three different uses of one formula

Now consider the negation of that limit.

```tonto
some person: Person | #person.bikes > 1
```

| Where it belongs | What the author means | What happens if the ontology rules out two bikes |
|---|---|---|
| Explicit ontological commitment (deferred) | The domain must admit such a case. | The ontology conflicts with that commitment. |
| Verification or validation specification | I expect this ontology to admit such a case. | The expectation fails. Review the model and the expectation. |
| Exploratory reasoning | Can it happen? Show me how, or explain why it cannot. | Impossibility is an answer to the question. |

[VER-08](design-decisions/verification.md#ver-08-commitments-expectations-and-exploration)
settles this separation. Only the first row contributes to the
ontology. A checker must keep the conjecture it is testing out of its
premises. It may use a scenario's facts as local assumptions for that
case. A completion it finds supplies evidence for review. It adds no
facts to the user's ontology or state.

The first row illustrates the [deferred extension](#deferred-extension).
Tonto already requires witnesses for some structural declarations.

## What Tonto already commits us to

| Declaration | What must hold | What one state can show |
|---|---|---|
| A type | It must be [possible to instantiate it](design-decisions/multi-level-modeling.md#mlt-04-empty-now-versus-impossible-to-instantiate). | Its extension can be empty. |
| A proper specialization | While the two types coexist, a [difference must be possible](design-decisions/multi-level-modeling.md#mlt-10-specialization-is-an-essential-refinement). | Their extensions can coincide. |
| An incomplete generalization set | A general instance outside all the listed specifics must be possible. | Every observed instance can fall under a listed specific. |
| An overlapping generalization set | Some two distinct specifics must be able to share an instance simultaneously. | All observed extensions can be disjoint. |
| A multiplicity | The lower and upper bounds apply whenever the end applies. | A count within the bounds says nothing about which other counts are attainable. |

The [generalization set defaults](language-design.md#possibility-and-the-defaults)
apply even when the modifiers are omitted. By contrast, an optional
end can be required by other axioms. An unbounded maximum can be
tightened. [MLT-06](design-decisions/multi-level-modeling.md#mlt-06-multiplicity-bounds-can-be-strengthened)
deliberately leaves that room for refinement.

This also changes the choice of example. If Employee properly
specializes Person, the possibility of a person outside Employee
already follows while the two types coexist. Whether that person has
no employments depends on how Employee and employment are connected.
The stronger claim that **each employee** could exist without being
an employee raises a question about the same individual in alternatives.

## What a new declaration can change

The runnable fleet declares Borrower. It leaves the number of bikes
per person unbounded. Compare it with the [tutorial](relational-tutorial.md#who-is-borrowing-several-bikes),
which also declares MultiBikeBorrower and defines it by `#loans > 1`.

Each loan has one borrower and one bicycle. A bicycle has at most one
current loan. The material relation follows those loans. Consequently,
two distinct current loans for one borrower require two distinct
bicycles. This last step would fail if a bicycle could have two current
loans to the same person.

Now tighten the upper bound on `bikes` to one.

| Starting point | Consequence of the tighter bound |
|---|---|
| The runnable fleet | The bound excludes some populations. The original `[*]` alone gives no reason to reject the refinement. |
| The fleet with MultiBikeBorrower | The role becomes impossible to instantiate. This violates an existing ontological commitment. |
| The fleet with an explicit possibility of several bikes (deferred) | The bound conflicts directly with the commitment. No new role is needed. |
| The fleet with the same possibility as a validation expectation | The test fails. The test itself adds no inconsistency to the ontology. |

The second row matters when extracting a formula into a named type.
Introducing a classifier adds commitments about its instances and
specialization. A `let` helper for the same calculation adds neither.
An author should be able to ask about two bicycles of the same style
without introducing a new type of borrower.

### Reproduce the state check

Start with [S1](examples/fleet/S1.state). In a copy add this loan.

```tonto
individual L2 instanceOf Loan {
    borrower = Ana
    bike = bike41
}
```

In a second copy of that state, change bike41 from RoadBike to
MountainBike. Treat these as alternative populations. They describe
no transition between rigid styles. Evaluate the following formula.

```tonto
some person: Person | #person.bikes = 2 and #person.bikes.style = 1
```

| Population | `Ana.bikes` | `Ana.bikes.style` | Formula |
|---|---|---|---|
| S1 | bike17 | MountainBike | False |
| Add L2 | bike17, bike41 | MountainBike, RoadBike | False |
| Both bikes are mountain bikes | bike17, bike41 | MountainBike | True |

In a copy of the fleet ontology replace `[*] (bikes)` with `[0..1] (bikes)`.
S1 still passes. The two-loan example fails with `multiplicity-violated`.
The bound itself proves that no population can satisfy the formula.
Rejecting one example alone would leave open other ways to satisfy it.

Now include the tutorial's MultiBikeBorrower declaration in the
restricted ontology. The preview still accepts S1 and returns `{}` for
`MultiBikeBorrower.instances`. The state check has established that
the extension is correct in S1. It has not checked whether the role
can ever have an instance. Here the bound and the one-loan-per-bike
rule settle that question by deduction.

## Deferred extension

[VER-12](design-decisions/verification.md#ver-12-explicit-possibility-declarations)
leaves `possibility` out of the current grammar. The following sketch
would add an ontological commitment to the fleet.

```tonto
possibility multipleBikes: some person: Person | #person.bikes > 1
```

The sections below preserve the intended meaning and examples for
that extension. Syntax for axioms about [histories and transitions](temporal-integration.md#5-how-a-formula-could-cross-instants)
also remains open.

## The scope of a possibility

Consider a closed formula P over one population. All its variables
are bound. A possibility commitment requires
at least one admissible alternative in which P holds. An invariant
requires P in every applicable population. A complete state where P is
false can satisfy the ontology with the possibility commitment.

For a nonempty family of admissible alternatives W, the difference is

```text
Invariant P        every member of W satisfies P
Possibility P      at least one member of W satisfies P
```

In a refinement, W consists of alternatives admissible under the
combined ontology. A candidate witness must
respect the structural rules, definitions, facts and invariants. Where
history matters, it must be realizable at an instant in an admissible
history. A standalone evaluation alone cannot establish that. All
commitments apply to the same family, even when their witnesses differ.

Three tests distinguish readings that are easy to confuse.

1. **Separate or joint witnesses.** A fleet with no active loans and
   a fleet with active loans can each be possible. Demanding a single
   population with both `no Loan.instances` and `some Loan.instances`
   is inconsistent. To require the same person to have two bikes of
   the same style, keep both tests inside one binding as above.
2. **Possibility or contingency.** A possibility is satisfied even if
   every alternative meets it. To require contingency, require a
   witness for P and another for its negation.
3. **One individual or every individual.** Some person outside Employee
   cannot witness that Ana could lack the role. Two independent states
   using the spelling `Ana` do not identify her across alternatives.
   An observed change of employment answers a further, temporal question.

[VER-10](design-decisions/verification.md#ver-10-top-level-possibility-commitments)
limits the deferred extension to top-level declarations with closed formulas.
Consider changing the quantifier in the opening formula.

```tonto
all person: Person | #person.bikes > 1
```

As a possibility commitment, this requires **one population** in which
everyone there borrows several bikes. Asking whether **each person in
S1** could borrow several bikes would allow different alternatives for
Ana and Bo. That reading requires identifying the same individual
across alternatives. Contextual possibilities are deferred. A top-level
formula with an unbound `person` would also be invalid.

## The refinement test

Suppose a general lending ontology explicitly requires the possibility
of borrowing several bicycles at once. A local application imports it.
[Every refinement must preserve the possibility.](design-decisions/verification.md#ver-09-refinements-preserve-possibility-commitments) The application
may rule out particular examples as long as a witness remains.

| Restriction added by the application | Consequence |
|---|---|
| At most two bicycles per person | Ana with two bicycles still witnesses the possibility. |
| At most one bicycle per person | The combined ontology is inconsistent. Even the last possible witness is excluded. |
| At most one bicycle per member of a particular scheme | The commitment survives if someone outside the scheme can still borrow several. |

If the commitment itself concerns scheme members, the witness must
belong to the scheme. If the author only expects the base ontology
to admit the example, use a validation expectation scoped to that
ontology.

A verifier must account for all further restrictions, including those
introduced through other imports. A witness found for the base must
still qualify under the combined axioms or another witness must exist.
A bounded search that finds none must report its scope and leave the
unrestricted question open.
