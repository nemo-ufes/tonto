# Which theorem is featured?

**Investigation · December 24, 2026.** A mathematics club has a fixed
syllabus of two theorems. It features one at a time. This week it
switches from T to U. Later the club dissolves. What changes for T?

| Query | First week | Second week | After dissolution |
|---|---|---|---|
| `Theorem.instances` | `{T, U}` | `{T, U}` | `{T, U}` |
| `some T.studiedBy` | true | true | false |
| `some T.featuredBy` | true | false | false |
| `some U.featuredBy` | false | true | false |

Run the [ontology](club.tonto) against the [history](club.json)
from the repository root after `npm run build`.

```sh
d=docs/examples/classification
for n in 0 1 2; do
  node packages/language/bin/tonto.js evaluate "$d/club.tonto" "$d/club.json" \
    --at="$n" --query=Theorem.instances --query='some T.studiedBy' \
    --query='some T.featuredBy' --query='some U.featuredBy'
done
```

## What follows from subsetting?

```tonto
kind MathematicsClub {
    (studiedBy) [*] -- studies -- [2] (const syllabus) Theorem
    (featuredBy) [*] -- features -- [1] (featured subsets syllabus) Theorem specializes MathematicsClub.studies
}
```

The club studies the same two theorems each week. Its choice must belong
to that pair each week. Removing `subsets syllabus` leaves exactly that
obligation through `specializes`. With either spelling the checker
accepts the structure, automatic repair preserves the choice, and
the evaluator accepts the switch. Both exports keep the upper bound
of one per state. Earlier versions froze the choice and exported
lifetime functionality when `subsets` was present.

Try the repair on a copy. Inspect the two exports before running it.
Lifetime functionality would force T and U to denote the same theorem
if both weeks' links were asserted together.

```sh
copy=$(mktemp -d)
cp "$d/club.tonto" "$copy/club.tonto"
for format in gufo owl; do
  node packages/language/bin/tonto.js "$format" "$copy/club.tonto" --isolated |
    grep '^club:MathematicsClub.features a '
done
node packages/language/bin/tonto.js check "$copy/club.tonto" --isolated --fix
node packages/language/bin/tonto.js evaluate "$copy/club.tonto" "$d/club.json" --at=1 --query=C.featured
```

Two variations check `addOnly`.

- Give the syllabus `[2..*] (addOnly syllabus)`. The same switch is legal.
  Repair leaves `featured` alone.
- Keep the syllabus fixed and allow `[0..1] (addOnly featured subsets syllabus)`.
  Start without a featured theorem and choose U later. Repair preserves
  the explicit `addOnly`. Replacement would now violate it.

### Two instants and three possible partners

For one continuously applicable receiver, enumerate all four sets
`G₀, G₁, S₀, S₁` over three distinct partners. Keep `Sᵢ ⊆ Gᵢ` and
either `G₀ = G₁` or `G₀ ⊆ G₁`. Count a loss whenever `S₀ − S₁`
is nonempty, including replacement.

| General end | Specific end | Histories | Specific changed | Specific lost a partner |
|---|---|---:|---:|---:|
| `const` | Any subset | 125 | 98 | 61 |
| `addOnly` | Any subset | 343 | 279 | 127 |
| `const` | Subset of size one at each instant | 24 | 12 | 12 |
| `addOnly` | Subset of size one at each instant | 63 | 36 | 36 |
| `const` | Equal at each instant | 8 | 0 | 0 |
| `addOnly` | Equal at each instant | 27 | 19 | 0 |

For example, with `const` each partner is absent throughout or present
in G with four possible membership patterns in S. That gives 5³ cases.
Excluding the pattern that loses that partner leaves 4³ cases.
With `addOnly` two more patterns are possible for a new member of G.
Even requiring G to grow strictly leaves 24 replacements in 39 cases
with a singleton S.

### What equality buys

[Redefinition](../../relational-extension.md#212-specialization-inheritance-and-redefinition)
requires `Sᵢ = Gᵢ` for every applicable receiver. Substitution in
`G₀ = G₁` or `G₀ ⊆ G₁` proves the corresponding restriction on S.
This argument works for any number of partners.

In a second trial a SponsoredClub redefines `syllabus` as
`sponsoredSyllabus`. Omitting U while C is sponsored gives
`redefinition-violated`. When sponsorship ends, T still has C in
`studiedBy` and loses C from `studiedBySponsored`. Equality on clubs
applies only while C is a SponsoredClub. It gives no such equality
for all the clubs studying T.

**[TIME-14](../../design-decisions/temporal-semantics.md#time-14-subsetting-and-persistence).** Neither flag propagates through `subsets` in the [checker](../../../packages/language/src/validation/relation-checks.ts)
or the [exporter](../../../packages/language/src/gufo.ts). Preserve
written flags and independent grounds such as settlement. Follow
`redefines` in the declared direction during continuous applicability.
An intervening subset breaks that proof. A missing flag on a redefinition
is at most a matter of explicitness. The inherited obligation already
holds. Leave [separate spells](../../relational-extension.md#13-open-questions) open.

A lifetime maximum needs its own argument. If G has at most two
partners over the lifetime, S inherits that ceiling by inclusion.
Its weekly maximum of one still permits two over the lifetime.
Conversely, a fixed singleton G bounds even a disappearing optional
subset by one over the lifetime. Where S must have at least as many
partners as G can have, inclusion forces equality. This alone does
not make S a [covering redefinition](../../relational-extension.md#213-definitions-from-covering-redefinitions)
that supplies a definition for G.

## What can change between two theorems?

Do T and U appear together on any current club syllabus? Add
`--query='some (T.studiedBy & U.studiedBy)'` to the command above.
The answer is true in both weeks and false after dissolution. Both
theorems are timeless. The club supplies the common witness.

Under [TIME-15](../../design-decisions/temporal-semantics.md#time-15-ordinary-associations-between-intrinsically-immutable-individuals)
an ordinary association between these theorems would be fixed by
default. Supply the external ground explicitly. Append the relation
to a copy of [the ontology](club.tonto).

```tonto
relation Theorem [*] -- sharesSyllabusWith -- [*] Theorem
```

Define it in a document of axioms, and select that with `--axioms`.

```tonto
definition: sharesSyllabusWith(first, second) iff some (first.studiedBy & second.studiedBy)
```

In the preview, `--query='sharesSyllabusWith(T, U)'` returns true,
true, false. A second club studying both would keep the pair true.
The definition supplies the reason the relation can vary. An ordinary
association name alone supplies no such reason.

## What makes a theorem featured?

[TIME-07](../../design-decisions/temporal-semantics.md#time-07-a-timeless-entity-can-acquire-an-extrinsic-classification)
allows the membership to change. The same theorem, with the same
intrinsic properties, is featured this week and loses that distinction
next week. Its classifier can be introduced later than Theorem and
persist when no club exists. The condition for membership stays the same.

**[TIME-16](../../design-decisions/temporal-semantics.md#time-16-abstract-individuals-do-not-play-roles).**
Use `some T.featuredBy`. A theorem plays no role. Both `role` and
`roleMixin` exclude abstract individuals, including when the condition
is explicitly relational.

The investigation considered two alternatives. The first declares a role
and defines it by `definition: FeaturedTheorem iff some featuredBy`. The declaration
already fails structural validation.

```tonto
role FeaturedTheorem specializes Theorem
```

Placing the proposed role at the endpoint, with no definition, would
still fail. The following association illustrates why the condition
itself would then be redundant.

```tonto
(featuredBy) [1..*] -- features -- [1] (featured subsets syllabus) FeaturedTheorem specializes MathematicsClub.studies
```

Each choice implies FeaturedTheorem by endpoint typing. Every
FeaturedTheorem needs a choice by the reverse minimum. As for
[Borrower](../../structural-entailments.md#who-is-a-borrower), the two
directions suffice. Here `featuredBy` belongs to FeaturedTheorem.
To ask about an arbitrary theorem, use `T in MathematicsClub.instances.featured`.
Changing the minimum back to zero would allow an unchosen FeaturedTheorem.

**Check today.** Both role declarations fail structural validation.
As a control, a bare `class FeaturedTheorem specializes Theorem`
elicits `unspecific-stereotype`. With explicit endpoint memberships
the preview accepts the handover. Keeping T classified after the switch
violates the reverse minimum. Omitting the current classification from
the supplied history gives `missing-endpoint-evidence`. The history
reader expects that evidence even when the structural implication holds.
Defining the bare `class` as in the first alternative works.
`FeaturedTheorem.instances` is `{T}`, then `{U}`, then `{}`.

### How strong is the evidence?

- **External dependence.** A club's choice can change the answer for T.
  Even `some studiedBy` can cease to hold when the club dissolves.
  The club's `const` commitment never fixed the inverse set.
- **Dependence of the answer.** Switching the theorem changes the
  members of `C.featured` but leaves `some C.featured` true by `[1]`.
  Follow the whole predicate, including bounds, filters, definitions
  and the candidate domain. A relational read alone proves little.
- **Anti-rigidity.** The switch witnesses contingency for T. It cannot
  establish that every possible holder could lack the classification.
  The modeler makes that commitment by choosing a role. Treat a
  demonstrably fixed predicate on a fixed domain as grounds for review.
- **History.** Compare clubs that featured T then U and U both weeks.
  Their second states coincide. Only the first has ever featured T.
  A historical classification needs its own retained evidence or history
  operator. A current link alone cannot answer the historical question.

### Which stereotypes?

The [stereotype rules](../../../packages/language/src/validation/stereotype-model.ts)
exclude `role` under `abstractum` and `roleMixin` over
`abstract-individuals`. A changing relation alone gives no reason to
admit intrinsic phases either. Whether to offer another way to name
the classification remains open.

### How far does the analogy extend?

I removed the three assignments in the [review example](../../cambridge-properties.md#what-the-tools-do-today)
without replacing anyone. The evaluator made `some C.reviewer`,
`some O.investigator` and `some T.curator` false. `some C.performers`
remained true. The structural checker rejects `role`, `roleMixin` and
`historicalRole` for each of these three natures. A `subkind` is rigid.

| Subject | Earliest candidate | Question left by a changing assignment |
|---|---|---|
| Theorem | Once the extrinsic classifier exists | Which grounds demonstrate the relation? |
| Concert | Completion | Should a later review confer a role on the concert itself? |
| Outage | When it first obtains | Can it be under investigation even after it ceases to obtain? |

Keep the last two as separate decisions. Today the preview rejects a
change even to a bare `class` on a completed concert with
`event-classification-changed`. The same control succeeds for a theorem
and a situation. Allowing event roles would require distinguishing
[the types fixed at completion](../../design-decisions/temporal-semantics.md#time-11-when-an-event-enters-its-types)
from classifications evaluated later. Changing the global test for
intrinsic change would also admit phases.

## A second export test

This structural control already parses with two warnings.

```tonto
ontology club
abstractum Theorem
class FeaturedTheorem specializes Theorem
class UnfeaturedTheorem specializes Theorem
disjoint complete genset ByExposure {
    general Theorem
    specifics FeaturedTheorem, UnfeaturedTheorem
}
```

Supply T under the first specific at position 0 and the second at 1.
The preview accepts the history. Both exports now withhold lifetime
disjointness for this pair. Earlier versions emitted `owl:AllDisjointClasses`
and made the accumulated memberships inconsistent.
The names alone impose no relation to a club. This isolates the
[assumption about lifetime membership](../../gufo-mapping.md#6-specialization-and-generalization-sets).

Lifetime disjointness, upper bounds and the range restriction from
redefinition need evidence about membership. A bare `class` supplies
no rigidity guarantee. The [gUFO nature mapping](../../gufo-mapping.md#51-the-gufo-type)
still identifies the classifier as an abstract individual type.
