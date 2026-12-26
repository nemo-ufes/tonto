# Two bikes, one style

*A hands-on tutorial for [relational axioms and definitions in Tonto](relational-extension.md).*

A bike library lends bicycles to the people of a town. Ana has borrowed
two mountain bikes, one for herself and one for a friend who is visiting.
How many bikes has she borrowed? **Two.** How many styles of bike?
**One.**

We'll build a small ontology that gives both answers, and write axioms
about it in a file of their own. Along the way we'll distinguish four
things you can say about a loan.

- **A fact about one loan.** Ana borrowed bike 17 on May 28.
- **A structural consequence.** The borrower on each loan plays the
  Borrower role. Every borrower has at least one loan.
- **An invariant.** A loan cannot begin before the bicycle exists.
- **A definition.** A borrower plays the MultiBikeBorrower role exactly
  when they have more than one current loan.

Work through the steps in order, then [try the exercises](#try-it-yourself).
At the end, compare your two files with the
[complete model](#the-complete-proposed-model).

> **Language preview.** The structural declarations use today's Tonto.
> Work through the full model using the tables. The evaluator supports
> part of the proposal. The [runnable fleet](examples/fleet/README.md)
> uses a different endpoint to make `loans` available on every person.
> [Compare the two models](structural-entailments.md#who-is-a-borrower).

## 1. Read the fleet

It's May 30, 2026. The library owns four bikes. Ana and Bo have bikes
on loan. Cy has none. These two tables list every bike and every current
loan at that instant. Together with the people and styles, they
describe one **state** of the fleet. A state can hold throughout an
interval in which the modeled facts stay the same.

| Bike | Style | Built on |
|---|---|---|
| 17 | Mountain bike | 2026-03-12 |
| 23 | Mountain bike | 2026-05-20 |
| 41 | Road bike | 2026-04-10 |
| 58 | Road bike | 2026-05-02 |

| Loan | Borrower | Bike | Started on | Due on |
|---|---|---|---|---|
| L1 | Ana | 17 | 2026-05-28 | 2026-06-01 |
| L2 | Ana | 23 | 2026-05-29 | 2026-06-01 |
| L3 | Bo | 41 | 2026-05-30 | — |

A loan begins when the library hands over the bike and ends when the
borrower returns it. L3 has no agreed return date. Bike 58 is not on
loan.

### Connect a loan to its participants

We'll leave the styles for step 5 and start with people, bicycles and
loans. This is the **ontology**, in a file `bikeloans.tonto`.

```tonto
ontology bikeloans

kind Person
role Borrower specializes Person

kind Bicycle {
    @begin builtOn: const date
}

relator Loan {
    @begin startedOn: const date
    dueOn: date [0..1]

    @mediation (loans) [1..*] -- [1] (const borrower) Borrower
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}
```

A `Loan` is a **relator**. It binds a person and a bicycle. The names in
parentheses let you move between them in either direction.

| Start from | Follow | Reach |
|---|---|---|
| A loan | `borrower` | Exactly one borrower |
| A loan | `bike` | Exactly one bicycle |
| A borrower | `loans` | One or more current loans |
| A bicycle | `loan` | One current loan or none |

A loan keeps the same borrower and the same bike for as long as it
lasts. That is what `const` says. The two `@begin` attributes say when
the bicycle and the loan came into existence. The optional `dueOn` says
when the bike should come back. The borrower may return it earlier or
later.

### Follow a path

Let `p` stand for Ana in her role as a borrower. Each dot takes one step. Try each expression on
the tables before reading its result.

| Expression | Result | How to read it |
|---|---|---|
| `p.loans` | {L1, L2} | Ana's current loans |
| `p.loans.bike` | {17, 23} | The bike of each loan |
| `p.loans.borrower` | {Ana} | Both loans lead back to Ana |
| `#p.loans` | 2 | How many loans |
| `#p.loans.dueOn` | 1 | How many different due dates |

A path gives a **set**, and `#` counts its distinct elements. Both of
Ana's loans are due on June 1. The last path meets that date twice, but
the set contains it once.

## 2. State what has to be true of every loan

Consider two changes to loan L2, one at a time.

1. Ana keeps bike 23 past June 1.
2. L2 began on May 19, although bike 23 was built on May 20.

Which change describes something impossible?

<details>
<summary>Compare the two cases</summary>

The first describes a late return. That happens. The second would mean
that the library handed Ana a bicycle that did not exist yet. At least
one of those dates must be wrong.

</details>

A due date tells us when someone **ought to** return a bike. An
**invariant** states what **is necessarily true** in every situation the
ontology admits. Late returns belong in our ontology. Loans of bikes
that have not been built do not.

The ontology declares what there is. Axioms about it go in a separate
file. Start one called `lending.axioms`.

```tonto
axioms lending of bikeloans

context Loan {
    invariant builtByLoanDate: bike.builtOn <= startedOn
}
```

The first line names this document `lending` and says which ontology it
is about. `context Loan` says that what follows is about each loan.
Here `self` denotes the loan being tested. Written out in full, the
formula is `self.bike.builtOn <= self.startedOn`. The left side steps to
the bike to get its date. The right side stays on the loan.

| Loan | `bike.builtOn` | `startedOn` | Result |
|---|---|---|---|
| L2 as given | May 20 | May 29 | True |
| L2 lent on the day the bike was built | May 20 | May 20 | True |
| L2 with the impossible start | May 20 | May 19 | False |

The invariant rules out the last combination. It does not say which of
the two dates is the mistake. The name `builtByLoanDate` appears in the
message when a state violates the invariant. You can leave it out and
write `invariant: bike.builtOn <= startedOn`. The message then quotes the
formula.

We can say the same thing outside the context with a **quantifier**.

```tonto
invariant builtByLoanDate:
    all l: Loan | l.bike.builtOn <= l.startedOn
```

Read this as “For every loan `l`, the bike was built on or before the
day the loan began.” The bar separates the variable from the formula.
Outside a context there is no `self`, so we name the loan ourselves. Keep
just one of the two spellings in the file.

## 3. When does a role need a definition?

Who are the borrowers? Read the first mediation from step 1 in both
directions.

```tonto
@mediation (loans) [1..*] -- [1] (const borrower) Borrower
```

- L1 names Ana as its borrower. The type at that end makes Ana a
  `Borrower`. L2 reaches Ana again and L3 reaches Bo.
- Every `Borrower` has at least one loan, by `[1..*]`. Our table lists
  every current loan. None reaches Cy, so Cy cannot be a borrower.

Together these tell us exactly who plays the role. We can already
answer `Borrower.instances` with **{Ana, Bo}**. The axiom
`definition: Borrower iff some loans` would repeat what the mediation says.

**Try changing one premise.** Replace `[1..*]` with `[*]`. Ana and Bo
still have to be borrowers. Now the mediation alone cannot rule Cy
out. Restore the original bound before going on.

**What if the facts are incomplete?** Even with the original bound,
knowing only that Cy is a person leaves the question open. Learning
that Cy is a borrower entails a loan, even if we don't know which bike.

### Who is borrowing several bikes?

Ana has two loans. Bo has one. We want a name for the borrowers who
have more than one bike at a time. Each loan covers one bike and a bike
has at most one current loan, so counting loans works here.

Declare a new role in the ontology.

```tonto
role MultiBikeBorrower specializes Borrower
```

Then consider an invariant in the axioms.

```tonto
context MultiBikeBorrower {
    invariant severalLoans: #loans > 1
}
```

This rules Bo out. Would it also put Ana in? Suppose nobody played
the new role. The invariant would still hold, since it applies only
to people already in that role.

Replace the invariant with a **definition**.

```tonto
definition: MultiBikeBorrower iff #loans > 1
```

Read `iff` as “if and only if.” The declaration says that the role
specializes `Borrower`, so the borrowers are the candidates.
For each candidate, `self` is that borrower and `loans` means `self.loans`.

| Candidate | `loans` | `#loans > 1` | Is a `MultiBikeBorrower`? |
|---|---|---|---|
| Ana | {L1, L2} | True | Yes |
| Bo | {L3} | False | No |

Cy never enters this table. The definition tells us something new
about Ana without imposing a second loan on every borrower.

## 4. Find which borrower has which bike

Ana is a borrower and bike 41 is on loan. Does Ana borrow bike 41? No.
The row for bike 41 names Bo. The **same loan** must reach both the
borrower and the bicycle.

Add the material relation to the ontology.

```tonto
@material relation Borrower (borrower) [0..1] -- borrows -- [1..*] (bikes) Bicycle
    derivedFrom Loan
```

Here `Loan` has just one mediation to each participant type. Tonto can
work out exactly which pairs belong to `borrows`. Each borrower has at
least one bike, and each bike has at most one borrower.

| Borrower `p` | Bike `b` | Loan connecting them | `borrows(p, b)` |
|---|---|---|---|
| Ana | 17 | L1 | True |
| Ana | 41 | None | False |
| Bo | 41 | L3 | True |

To see what `derivedFrom Loan` supplies, read the equivalent axiom.
There is no need to add it to your file.

```tonto
definition: borrows(person, bicycle) iff
    some loan: Loan | loan.borrower = person and loan.bike = bicycle
```

`some` asks whether at least one loan passes both tests. The relation
declaration supplies the types of `person` and `bicycle`. The quantifier
introduces a third variable, so we write `loan: Loan`. Both participants
have names and there is no implicit `self`.

The two ends give you new steps. From a borrower, `bikes` reaches the
borrowed bicycles. From a bicycle, `borrower` reaches the person who has
it. The following three formulas ask the same question about one borrower
and one bicycle.

```tonto
borrows(p, b)
b in p.bikes
p in b.borrower
```

**Try it.** Starting at bike 17, what does `b.borrower.bikes` give? And
starting at bike 58?

<details>
<summary>Follow the two steps</summary>

From bike 17, the first step reaches Ana. The second reaches both of her
bikes, 17 and 23. From bike 58, the first step gives the empty set, so
the whole path is empty.

</details>

## 5. Count bicycles and styles

Ana's two bikes are different bicycles of the same style. To count
styles, we need to talk about a style as a thing in its own right.

Compare two questions. *When was it built?* makes sense for bike 17, but
not for the mountain bike as a style. *How many of them does the library
own?* makes sense for the style, but not for bike 17.

```tonto
type BikeStyle {
    fleetSize: number
}

subkind MountainBike (instanceOf BikeStyle) specializes Bicycle
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle

disjoint complete genset styles where MountainBike, RoadBike specializes Bicycle

@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) BikeStyle
```

The ontology says that a style has a fleet size. An **equation** in the
axioms gives its value.

```tonto
context BikeStyle {
    definition: fleetSize = #instances
}
```

`MountainBike` appears here in two ways.

- It **specializes** `Bicycle`. Every mountain bike is a bicycle.
- It is an **instance of** `BikeStyle`. The mountain bike is one of the
  styles.

| This | is an instance of | Attribute | Value |
|---|---|---|---|
| Bike 17 | `MountainBike`, and so `Bicycle` | `builtOn` | 2026-03-12 |
| `MountainBike` | `BikeStyle` | `fleetSize` | 2 |

In the context of `BikeStyle`, `self` is a style such as MountainBike, and
`instances` reaches the bicycles of that style. The `disjoint complete` line says that every bicycle in this
library is either a mountain bike or a road bike, never both. The `[1]`
on `hasStyle` says that each bicycle has exactly one style.

Let `b` denote bike 17.

| Expression | Result |
|---|---|
| `MountainBike(b)` | True |
| `Bicycle(b)` | True, since every mountain bike is a bicycle |
| `BikeStyle(MountainBike)` | True |
| `b.style` | {MountainBike} |
| `b.style.fleetSize` | 2 |
| `MountainBike.instances` | {17, 23} |
| `BikeStyle.instances` | {MountainBike, RoadBike} |
| `BikeStyle.instances.instances` | {17, 23, 41, 58} |

**Is bike 17 a style of bike?** No. Bike 17 is a mountain bike, and the
mountain bike is a style, but that does not make bike 17 a style.
`BikeStyle(b)` is a type error, because `b` is an individual bicycle and
`BikeStyle` classifies only types.

The step `style` needs no list of its own. It picks out those types of
the bicycle that are styles.

```tonto
b.style = b.types & BikeStyle.instances
```

Here `&` means intersection. Bike 17 has two types, `MountainBike` and
`Bicycle`. Only `MountainBike` is a style.

<details>
<summary>Going further: climb the types</summary>

A `+` after a step repeats it one or more times, and a `*` repeats it
zero or more times. Compare the two ways of climbing.

| Expression | Follows | Result |
|---|---|---|
| `MountainBike.supertypes` | Proper specialization | {Bicycle} |
| `MountainBike.supertypes+` | Repeated proper specialization | {Bicycle} |
| `MountainBike.supertypes*` | Specialization, starting point included | {MountainBike, Bicycle} |
| `b.types+` | Instantiation | {MountainBike, Bicycle, BikeStyle} |

`supertypes` already reaches every proper supertype, so `+` adds
nothing, even in a deeper hierarchy. Instantiation works differently.
The last path reaches `BikeStyle` through `MountainBike`. Bike 17
itself instantiates only MountainBike and Bicycle.

</details>

### Answer the opening questions

Give `Borrower` two attributes in the ontology.

```tonto
role Borrower specializes Person {
    bikeCount: number
    styleCount: number
}
```

Define them in the axioms.

```tonto
context Borrower {
    definition: bikeCount = #bikes
    definition: styleCount = #bikes.style
}
```

Each equation gives the value of the attribute for each borrower. The step
`bikes` reaches the bicycles that borrower has on loan, and one more step
reaches their styles.

| Borrower | `bikes` | `bikes.style` | `bikeCount` | `styleCount` |
|---|---|---|---:|---:|
| Ana | {17, 23} | {MountainBike} | 2 | 1 |
| Bo | {41} | {RoadBike} | 1 | 1 |

Cy has no current loans. The two attributes belong to `Borrower`, so
Cy has no row here.

**Which of these is true of every borrower?**

```tonto
styleCount = bikeCount
styleCount <= bikeCount
```

<details>
<summary>Test each formula on Ana, then generalize</summary>

The first fails for Ana, whose two bikes share a style. The second always
holds. Every bike has exactly one style, so two bikes can share a style,
but one bike can never add two.

There is no need for an invariant saying so. The two equations and the
`[1]` on `hasStyle` already entail it.

</details>

## 6. Find people with several bikes of one style

A **comprehension** describes a set by giving a condition for its
members. Who has borrowed more bikes than styles?

```tonto
{ p: Borrower | p.bikeCount > p.styleCount }
```

This gives **{Ana}**. The condition is true of Ana and false of Bo.

*Which* style does Ana have more than one of? Let `p` stand for Ana, and
start with the mountain bikes she has borrowed.

```tonto
{ b: Bicycle | borrows(p, b) and MountainBike(b) }
```

This gives {17, 23}. You can also start from Ana's bikes and put the type
you want in brackets. This is a **filter**.

```tonto
p.bikes[MountainBike]
```

It gives the same two bikes. To ask about every style, replace
`MountainBike` with a variable `s` and keep the styles for which there is
more than one bike.

```tonto
{ s: BikeStyle | #p.bikes[s] > 1 }
```

| Try this `s` | `p.bikes[s]` means | Selected bikes | Keep `s`? |
|---|---|---|---|
| `MountainBike` | `p.bikes[MountainBike]` | {17, 23} | Yes |
| `RoadBike` | `p.bikes[RoadBike]` | ∅ | No |

The result is **{MountainBike}**. The variable `s` plays both parts from
step 5. It is one of the things we collect, and it is also a type that
selects among the bicycles.

**Change the state.** Ana returns bike 23 and borrows bike 58, a road
bike. Which of her two counts changes? What does the first comprehension
give now?

<details>
<summary>Check the effect of the exchange</summary>

Ana still has two bikes, now 17 and 58. They differ in style, so her
`styleCount` rises to two. Nobody has more bikes than styles, and the
comprehension gives the empty set. Ana is still a borrower.

</details>

## 7. Handle an absent value

Go back to the original state. Let `b` denote bike 58, which nobody
has borrowed. Then `b.borrower` is the empty set. Applied to a set,
`some` asks whether the set has at least one member.

| Formula | Result | Reason |
|---|---|---|
| `some b.borrower` | False | The set is empty |
| `Borrower(b.borrower)` | False | There is nobody to be a borrower |
| `b.borrower subsets Borrower.instances` | True | The empty set is included in every set |

The last row is easy to miss. `subsets` compares two **sets**, and an empty
set is included in every other. Use `in` to ask about **one** element, as
in `Ana in Borrower.instances`, or `not in`, as in
`Cy not in Borrower.instances`. The proposed checker rejects
`b.borrower in Borrower.instances`, and also `Borrower(b.borrower)`, in an
axiom. It knows from the multiplicity `[0..1]` that there may be nobody
to ask about. To require that a person is there, write
`some b.borrower` first, as in `some b.borrower and Borrower(b.borrower)`.

Dates can be absent too. A loan should not be due before it starts.
You might write

```tonto
context Loan {
    invariant dueAfterStart: startedOn <= dueOn
}
```

L3 has no due date. Does it satisfy the invariant? The formula does not say
what you intended, so the checker asks you to choose.

```tonto
all d in dueOn | startedOn <= d
some d in dueOn | startedOn <= d
```

The first holds for a loan with no due date, since there is no `d` to
check. The second fails, because it requires a due date. Here you want
the first.

A query works the same way. Find the loans due before June 2.

```tonto
{ l: Loan | some d in l.dueOn | d < date "2026-06-02" }
```

This gives {L1, L2}. L3 would also be left out of the loans due *after* June
2. To find open-ended loans, write `no l.dueOn`. To treat a missing value
as some other value, use `else`. For example, `l.dueOn else l.startedOn`
gives the start date of a loan that has no due date.

To follow the path from such loans, name the condition with `let` and use
the name as a filter.

```tonto
let openEnded(l: Loan) iff no l.dueOn | Loan.instances[openEnded].borrower
```

This gives {Bo}. The part after the bar starts with every loan, keeps L3
and steps to its borrower.

## Try it yourself

Start each exercise from the [original tables](#1-read-the-fleet).
The [complete model](#the-complete-proposed-model) includes the answers
to the last two.

### A. Which bikes are available?

Find the bicycles with no current loan. Do it in two ways, first by
testing each bike, then by subtracting the borrowed bikes from all
bicycles.

<details>
<summary>Compare the two expressions</summary>

```tonto
{ b: Bicycle | no b.loan }
Bicycle.instances - Borrower.instances.bikes
```

Both give **{58}**. The second starts with every borrower, collects their
bikes and subtracts them.

</details>

### B. Do all of a person's loans have a due date?

Write a formula with `p` bound to a person. Predict its truth value for
Ana, Bo and Cy. Only borrowers have a `loans` end, so start from the
loans and test who borrowed each bike. Then ask the same of a borrower,
starting from their own loans.

<details>
<summary>Check the empty case</summary>

```tonto
all l: Loan | l.borrower = p implies some l.dueOn
```

This is true for Ana and false for Bo. It is also true for Cy, who has no
loan that lacks a due date. To ask whether someone has at least one loan
*and* all their loans have due dates, write

```tonto
Borrower(p) and all l: Loan | l.borrower = p implies some l.dueOn
```

With `p` bound to a borrower, you can range over their loans directly.

```tonto
all l in p.loans | some l.dueOn
```

This is true for Ana and false for Bo. Write `l: Loan` to consider every
loan and `l in p.loans` to consider only the ones a path reaches.

</details>

### C. Which styles are on loan?

Define a role `StyleOnLoan`, played by a style when at least one bicycle
of that style is on loan. What happens when Bo returns bike 41?

<details>
<summary>Compare a style with its bicycles</summary>

Declare the role in the ontology.

```tonto
role StyleOnLoan specializes BikeStyle
```

Define it in the axioms.

```tonto
definition: StyleOnLoan iff some b in instances | some b.loan
```

Here `instances` means `self.instances`, where `self` is a style such as
`RoadBike`, and `b` is one of its bicycles. At
first both styles qualify. After Bo returns bike 41, only `MountainBike`
does. `RoadBike` is still a style, and bikes 41 and 58 are still its
instances. It has merely stopped playing this role.

</details>

### D. Who has borrowed the same style?

Define `sharesStyleWith(p, q)` for two **different** people who each have
a bike of the same style on loan. Predict the pairs in the original
state and after Ana exchanges bike 23 for bike 58.

<details>
<summary>Compare the pairs before and after the exchange</summary>

The ontology declares the relation.

```tonto
relation Borrower [*] -- sharesStyleWith -- [*] (peers) Borrower
```

The axioms say when it holds.

```tonto
definition: sharesStyleWith(p, q) iff
    p != q and some (p.bikes.style & q.bikes.style)
```

At first Ana has only mountain bikes and Bo has only a road bike. They
have no style in common, so there are no pairs.

After the exchange, both have a road bike, Ana 58 and Bo 41. The result
contains both (Ana, Bo) and (Bo, Ana). Without `p != q`, every borrower
would also share a style with themselves.

</details>

## The complete proposed model

Each new form answers its own kind of question.

| Form | Written in | Question in this model |
|---|---|---|
| Mediation and bounds | The ontology | Who is a borrower? |
| `derivedFrom Loan` | The ontology | Who borrows which bike? |
| `invariant` | The axioms | Which loans are possible? |
| Type with `iff` | The axioms | Who has several bikes? Which styles are on loan? |
| Relation with `iff` | The axioms | Who shares a style with whom? |
| Attribute with `=` | The axioms | How many bikes and styles does each borrower have? How many bikes are there of each style? |

The ontology is in `bikeloans.tonto`.

```tonto
ontology bikeloans

kind Person

role Borrower specializes Person {
    bikeCount: number
    styleCount: number
}

kind Bicycle {
    @begin builtOn: const date
}

relator Loan {
    @begin startedOn: const date
    dueOn: date [0..1]

    @mediation (loans) [1..*] -- [1] (const borrower) Borrower
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}

role MultiBikeBorrower specializes Borrower

@material relation Borrower (borrower) [0..1] -- borrows -- [1..*] (bikes) Bicycle
    derivedFrom Loan

type BikeStyle {
    fleetSize: number
}

subkind MountainBike (instanceOf BikeStyle) specializes Bicycle
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle

disjoint complete genset styles where MountainBike, RoadBike specializes Bicycle

@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) BikeStyle

role StyleOnLoan specializes BikeStyle

relation Borrower [*] -- sharesStyleWith -- [*] (peers) Borrower
```

The axioms are in `lending.axioms`. The [last step](#give-a-calculation-a-name)
explains the two lines that begin with `let`.

```tonto
axioms lending of bikeloans

context Loan {
    invariant builtByLoanDate: bike.builtOn <= startedOn
}

definition: MultiBikeBorrower iff #loans > 1

let stylesOf(p: Borrower) = p.bikes.style

context Borrower {
    definition: bikeCount = #bikes
    definition: styleCount = #stylesOf(self)
}

context BikeStyle {
    definition: fleetSize = #instances
}

definition: StyleOnLoan iff
    some b in instances | some b.loan

definition: sharesStyleWith(p, q) iff
    let common = stylesOf(p) & stylesOf(q) |
        p != q and some common
```

Why two files? Suppose you drew this ontology in a graphical editor. It
already shows that `Borrower` specializes `Person`, that `borrows` is
derived from `Loan`, and that each bicycle has exactly one style. A
diagram has no good way to show when two people share a style. That part
stays a text, which refers to the drawing by name. The editor can also say
which ontology the text is about, and then you can leave out its first
line.

The axioms can only define what the ontology declares, and each element
only once.

Checking just the ontology gives a `role-without-relator`
hint for `StyleOnLoan`. The proposed checker would also read its
definition. `MultiBikeBorrower` already inherits the mediation of
`Borrower`.

### Who is `self`?

It depends on how the axiom begins.

- **In a context**, `self` denotes each instance in turn. Inside
  `context Loan`, it is a loan.
- **In the definition of a type**, `self` is the candidate.
  `definition: MultiBikeBorrower iff #loans > 1` counts `self.loans`.
- **In a relation predicate**, there is no `self`. You name
  both participants. Choose fresh names. `definition: sharesStyleWith(Ana, Bo) iff …` is an
  error in an ontology whose axioms name Ana, because a definition covers
  every pair.

Write each attribute equation in the context of the type
that declares the attribute, even when there is only one equation.
In `context Borrower`, `bikes` means `self.bikes`. For Ana, the first
equation counts her bicycles and the second passes Ana to `stylesOf`.
Read the results with `Ana.bikeCount` and `Ana.styleCount`.

In `context BikeStyle`, `self` can be MountainBike. The equation
counts `MountainBike.instances`, the bicycles of that style.
Read the result with `MountainBike.fleetSize`.

### Define an association through one end

In [the loan example](#4-find-which-borrower-has-which-bike),
`derivedFrom Loan` already determines `borrows`. If you wanted to
spell out that definition, you could write it through `bikes`.

```tonto
context Borrower {
    definition: bikes = loans.bike
}
```

For Ana, `self.loans.bike` reaches bikes 17 and 23. This one equation
also tells you who borrows bike 17. Ana belongs to `bike17.borrower`
because bike 17 belongs to `Ana.bikes`.

Choose one explicit definition for the whole association. Use an
equation in the context of the end's owner, or write the two-participant
predicate at the top level. Giving both would define `borrows` twice.

### Give a calculation a name

The path `p.bikes.style` helps answer two questions. How many styles has
a person borrowed? Which styles do two people have in common? The line
`let stylesOf(p: Borrower)` gives the path a name that you can use
throughout this document. Here we do write the type of `p`, because no
declaration in the ontology supplies it. The second `let` names the
intersection `common`, only for the formula after the bar.

**Try it.** Take Ana and Bo as `p` and `q`. Evaluate `common` before and
after Ana exchanges bike 23 for bike 58.

<details>
<summary>Trace both uses of the helper</summary>

| State | `stylesOf(p)` | `stylesOf(q)` | `common` | `sharesStyleWith(p, q)` |
|---|---|---|---|---|
| Original | {MountainBike} | {RoadBike} | ∅ | False |
| After the exchange | {MountainBike, RoadBike} | {RoadBike} | {RoadBike} | True |

Counting the elements in the second column gives Ana's `styleCount` in
each state.

</details>

A helper is a convenience for the author and adds nothing to the
ontology. Other ontologies that import this one can use `styleCount` and
`sharesStyleWith`, but they will not see `stylesOf` or `common`.

For the formal rules, see [documents of axioms](relational-extension.md#252-documents-of-axioms),
[auxiliary definitions](relational-extension.md#64-auxiliary-definitions-with-let),
[definitions and invariants](relational-extension.md#2-definitions-and-invariants),
[instantiation associations](relational-extension.md#312-instantiation-associations),
[expressions](relational-extension.md#5-expression-language) and
[state evaluation](relational-extension.md#9-evaluating-a-state).
