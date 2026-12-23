# Two bikes, one style

*A hands-on tutorial for [relational axioms and definitions in Tonto](relational-extension.md).*

A bike library lends bicycles to the people of a town. Ana has borrowed
two mountain bikes, one for herself and one for a friend who is visiting.
How many bikes has she borrowed? **Two.** How many styles of bike?
**One.**

We'll build a small ontology that gives both answers. Along the way
we'll distinguish three things you can say about a loan.

- **A fact about one loan.** Ana borrowed bike 17 on May 28.
- **An invariant.** A loan cannot begin before the bicycle exists.
- **A definition.** A person is a borrower exactly when they have a
  current loan.

Work through the steps in order, then [try the exercises](#try-it-yourself).
At the end, compare the [complete model](#the-complete-proposed-model)
with [the same axioms written separately](#the-same-axioms-standalone).

> **Language preview.** The structural declarations use today's Tonto.
> The formulas are proposed syntax, so evaluate them by hand using the
> tables. The [instances proposal](instances-extension.md#1-a-fleet-and-one-of-its-states)
> shows how to name individuals such as Ana and bike 17 in Tonto.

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
loans.

```tonto
ontology bikeloans

kind Person

kind Bicycle {
    @begin builtOn: const date
}

relator Loan {
    @begin startedOn: const date
    dueOn: date [0..1]

    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}
```

A `Loan` is a **relator**. It binds a person and a bicycle. The names in
parentheses let you move between them in either direction.

| Start from | Follow | Reach |
|---|---|---|
| A loan | `borrower` | Exactly one person |
| A loan | `bike` | Exactly one bicycle |
| A person | `loans` | Any number of current loans |
| A bicycle | `loan` | One current loan or none |

A loan keeps the same borrower and the same bike for as long as it
lasts. That is what `const` says. The two `@begin` attributes say when
the bicycle and the loan came into existence. The optional `dueOn` says
when the bike should come back. The borrower may return it earlier or
later.

### Follow a path

Let `p` stand for Ana. Each dot takes one step. Try each expression on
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

Add this line inside `Loan`.

```tonto
invariant builtByLoanDate: bike.builtOn <= startedOn
```

Here `self` denotes the loan being tested. Written out in full, the
formula is `self.bike.builtOn <= self.startedOn`. The left side steps to
the bike to get its date. The right side stays on the loan.

| Loan | `bike.builtOn` | `startedOn` | Result |
|---|---|---|---|
| L2 as given | May 20 | May 29 | True |
| L2 lent on the day the bike was built | May 20 | May 20 | True |
| L2 with the impossible start | May 20 | May 19 | False |

The invariant rules out the last combination. It does not say which of
the two dates is the mistake.

We can say the same thing outside the class with a **quantifier**.

```tonto
invariant builtByLoanDate:
    all l: Loan | l.bike.builtOn <= l.startedOn
```

Read this as “For every loan `l`, the bike was built on or before the
day the loan began.” The bar separates the variable from the formula.
Outside a class there is no `self`, so we name the loan ourselves. Keep
just one of the two spellings in the ontology.

## 3. Define who is a borrower

Now a different question. Given the loans, can we work out **exactly
who** is a borrower?

An invariant gets us halfway. The word `some` tests whether a set has at
least one member.

```tonto
role Borrower specializes Person {
    invariant hasLoan: some loans
}
```

Every borrower has a loan. Cy has none, so Cy is not a borrower. What
about Ana? She has two loans, but nothing here says that a person with a
loan **is** a borrower. The invariant would still hold if we said that
nobody is one.

To state both directions, replace the invariant with a **definition**.

```tonto
role Borrower specializes Person
    iff some loans
```

Read `iff` as “if and only if.” `Person` supplies the candidates. For
each candidate, `self` is that person and `loans` means `self.loans`.

| Candidate | `loans` | `some loans` | Is a `Borrower`? |
|---|---|---|---|
| Ana | {L1, L2} | True | Yes |
| Bo | {L3} | True | Yes |
| Cy | ∅ | False | No |

The state now settles who the borrowers are. `Borrower.instances`
contains Ana and Bo.

The capital letter matters. `Borrower(p)` asks whether the person `p` is
a borrower. The lowercase `borrower` in `l.borrower` is a step from a
loan to a person.

**What if the facts are incomplete?** We could rule Cy out because the
tables list *every* current loan. If all you know is that Cy is a person,
you cannot say whether Cy is a borrower. Conversely, if you learn only
that Cy is a borrower, the definition tells you that Cy has some loan,
even though you don't know of which bike.

## 4. Define which person borrows which bike

Ana is a borrower and bike 41 is on loan. Does Ana borrow bike 41? No.
The row for bike 41 names Bo. Knowing about each of them separately is
not enough. We need to look at the **pair**.

Add this relation, followed immediately by its definition.

```tonto
@material relation Person (borrower) [0..1] -- borrows -- [*] (bikes) Bicycle
    derivedFrom Loan
borrows(p, b) iff
    some l: Loan | l.borrower = p and l.bike = b
```

Read the definition as “`p` borrows `b` if and only if there is a loan
`l` whose borrower is `p` and whose bike is `b`.” Both tests concern
**the same loan**.

The relation runs from `Person` to `Bicycle`, so `p` is a person and `b`
is a bicycle. There is no need to repeat their types. The quantifier
introduces a third variable, and there we do write `l: Loan`. Both
participants have names, so there is no `self`.

| Person `p` | Bike `b` | Loan connecting them | `borrows(p, b)` |
|---|---|---|---|
| Ana | 17 | L1 | True |
| Ana | 41 | None | False |
| Bo | 41 | L3 | True |

The clause `derivedFrom Loan` says what makes a pair hold, namely a loan.
A loan has only one borrower and one bike, so under the proposal Tonto
could work out this definition by itself. We write it out here so that
you can read it.

The two ends give you new steps. From a person, `bikes` reaches the
borrowed bicycles. From a bicycle, `borrower` reaches the person who has
it. The following three formulas ask the same question about one person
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
    fleetSize: number = #instances
}

subkind MountainBike (instanceOf BikeStyle) specializes Bicycle
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle

disjoint complete genset styles where MountainBike, RoadBike specializes Bicycle

@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) BikeStyle
```

`MountainBike` appears here in two ways.

- It **specializes** `Bicycle`. Every mountain bike is a bicycle.
- It is an **instance of** `BikeStyle`. The mountain bike is one of the
  styles.

| This | is an instance of | Attribute | Value |
|---|---|---|---|
| Bike 17 | `MountainBike`, and so `Bicycle` | `builtOn` | 2026-03-12 |
| `MountainBike` | `BikeStyle` | `fleetSize` | 2 |

In `fleetSize`, `self` is a style, and `instances` reaches the bicycles of
that style. The `disjoint complete` line says that every bicycle in this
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

Replace the bare `kind Person` from step 1 with this declaration.

```tonto
kind Person {
    bikeCount: number = #bikes
    styleCount: number = #bikes.style
}
```

An equation gives the value of the attribute for each person. The step
`bikes` reaches the bicycles that person has on loan, and one more step
reaches their styles.

| Person | `bikes` | `bikes.style` | `bikeCount` | `styleCount` |
|---|---|---|---:|---:|
| Ana | {17, 23} | {MountainBike} | 2 | 1 |
| Bo | {41} | {RoadBike} | 1 | 1 |
| Cy | ∅ | ∅ | 0 | 0 |

**Which of these is true of every person, whatever they borrow?**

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
{ p: Person | p.bikeCount > p.styleCount }
```

This gives **{Ana}**. The condition is true of Ana and false of Bo and
Cy.

*Which* style does Ana have more than one of? Let `p` stand for Ana, and
start with the mountain bikes she has borrowed.

```tonto
{ b: Bicycle | borrows(p, b) and MountainBike(b) }
```

This gives {17, 23}, which has more than one member. We want to ask the
same about every style. Replace `MountainBike` with a variable `s` and
keep the styles for which the count exceeds one.

```tonto
{ s: BikeStyle | #{ b: Bicycle | borrows(p, b) and s(b) } > 1 }
```

| Try this `s` | `s(b)` means | Inner set | Keep `s`? |
|---|---|---|---|
| `MountainBike` | `MountainBike(b)` | {17, 23} | Yes |
| `RoadBike` | `RoadBike(b)` | ∅ | No |

The result is **{MountainBike}**. The variable `s` plays both parts from
step 5. It is one of the things we collect, and it is also a type that we
test each bicycle against.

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
has borrowed. Then `b.borrower` is the empty set.

| Formula | Result | Reason |
|---|---|---|
| `some b.borrower` | False | The set is empty |
| `Borrower(b.borrower)` | False | There is nobody to be a borrower |
| `b.borrower in Borrower.instances` | True | The empty set is included in every set |

The last row is easy to miss. `in` tests **set inclusion**, and an empty
set passes. To require that a person is there, use one of the first two
forms.

Dates can be absent too. Find the loans due before June 2.

```tonto
{ l: Loan | l.dueOn < date "2026-06-02" }
```

This gives {L1, L2}. L3 has no due date, and a comparison with an absent
value is false. For the same reason, L3 also fails the opposite test,
`l.dueOn >= date "2026-06-02"`. To find open-ended loans, write
`no l.dueOn`.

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
Bicycle.instances - Person.instances.bikes
```

Both give **{58}**. The second starts with every person, collects their
bikes and subtracts them.

</details>

### B. Do all of a person's loans have a due date?

Write a formula with `p` bound to a person. Predict its truth value for
Ana, Bo and Cy. Take care with Cy.

<details>
<summary>Check the empty case</summary>

```tonto
all l: Loan | l in p.loans implies some l.dueOn
```

This is true for Ana and false for Bo. It is also true for Cy, who has no
loan that lacks a due date. To ask whether someone has at least one loan
*and* all their loans have due dates, write

```tonto
some p.loans and (all l: Loan | l in p.loans implies some l.dueOn)
```

</details>

### C. Which styles are on loan?

Define a role `StyleOnLoan`, played by a style when at least one bicycle
of that style is on loan. What happens when Bo returns bike 41?

<details>
<summary>Compare a style with its bicycles</summary>

```tonto
role StyleOnLoan specializes BikeStyle
    iff some b: Bicycle | b in self.instances and some b.loan
```

Here `self` is a style, such as `RoadBike`, and `b` is a bicycle. At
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

```tonto
relation Person [*] -- sharesStyleWith -- [*] (peers) Person
sharesStyleWith(p, q) iff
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

| Form | Question in this model |
|---|---|
| `invariant` | Which loans are possible? |
| Type with `iff` | Who is a borrower? Which styles are on loan? |
| Relation with `iff` | Who borrows which bike? Who shares a style with whom? |
| Attribute with `=` | How many bikes and styles does each person have? How many bikes are there of each style? |

```tonto
ontology bikeloans

kind Person {
    bikeCount: number = #bikes
    styleCount: number = #bikes.style
}

kind Bicycle {
    @begin builtOn: const date
}

relator Loan {
    @begin startedOn: const date
    dueOn: date [0..1]

    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle

    invariant builtByLoanDate: bike.builtOn <= startedOn
}

role Borrower specializes Person
    iff some loans

@material relation Person (borrower) [0..1] -- borrows -- [*] (bikes) Bicycle
    derivedFrom Loan
borrows(p, b) iff
    some l: Loan | l.borrower = p and l.bike = b

type BikeStyle {
    fleetSize: number = #instances
}

subkind MountainBike (instanceOf BikeStyle) specializes Bicycle
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle

disjoint complete genset styles where MountainBike, RoadBike specializes Bicycle

@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) BikeStyle

role StyleOnLoan specializes BikeStyle
    iff some b: Bicycle | b in self.instances and some b.loan

relation Person [*] -- sharesStyleWith -- [*] (peers) Person
sharesStyleWith(p, q) iff
    p != q and some (p.bikes.style & q.bikes.style)
```

## The same axioms standalone

Suppose you drew this model in a graphical editor. The editor already
knows that `Borrower` specializes `Person`, that `borrows` is derived
from `Loan`, and that each bicycle has exactly one style. You should not
have to type any of that again.

Leave all the structural declarations where they are, including the
roles, the three `number` attributes and the `derivedFrom` clause. Move
only the invariant, the `iff` definitions and the equations into a
separate document. The editor supplies the rest of the model.

```tonto
context Loan {
    invariant builtByLoanDate: bike.builtOn <= startedOn
}

Borrower(p) iff some p.loans

borrows(p, b) iff
    some l: Loan | l.borrower = p and l.bike = b

let stylesOf(p: Person) = p.bikes.style

bikeCount(p) = #p.bikes
styleCount(p) = #stylesOf(p)
fleetSize(s) = #s.instances

StyleOnLoan(s) iff
    some b: Bicycle | b in s.instances and some b.loan

sharesStyleWith(p, q) iff
    let common = stylesOf(p) & stylesOf(q) |
        p != q and some common
```

Define each element in one place only, either in the model or in the
separate document.

If you check just the structural declarations in today's Tonto, expect
`role-without-relator` hints for `Borrower` and `StyleOnLoan`. The
proposed checker would also read the separate definitions, which say when
each role is played.

### Where did `self` go?

It depends on how the axiom begins.

- **In a context**, `self` is still there. Inside `context Loan`, it
  denotes each loan in turn.
- **In a definition with a head**, you choose the name. `Borrower(p)`
  calls the candidate `p`, and `StyleOnLoan(s)` calls it `s`. The
  right-hand side has no `self`.
- **For a relation**, nothing changes. Both participants already had
  names.

A context saves repetition when several axioms concern the same type.
This block can replace the equations for `bikeCount` and `styleCount`.

```tonto
context Person {
    bikeCount = #bikes
    styleCount = #bikes.style
}
```

If another class also declares a `bikeCount`, write
`Person.bikeCount(p) = #p.bikes` to say which one you mean.

### Give a calculation a name

The path `p.bikes.style` helps answer two questions. How many styles has
a person borrowed? Which styles do two people have in common? The line
`let stylesOf(p: Person)` gives the path a name that you can use
throughout this document. Here we do write the type of `p`, because no
declaration in the model supplies it. The second `let` names the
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

For the formal rules, see [standalone definitions](relational-extension.md#252-standalone-forms),
[auxiliary definitions](relational-extension.md#64-auxiliary-definitions-with-let),
[definitions and invariants](relational-extension.md#2-definitions-and-invariants),
[instantiation associations](relational-extension.md#312-instantiation-associations),
[expressions](relational-extension.md#5-expression-language) and
[state evaluation](relational-extension.md#9-evaluating-a-state).
