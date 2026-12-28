# Structural changes since the axiom work began

**`.tonto` declarations · December 18 to 27, 2026 · Not released yet**

The [relational extension](relational-extension.md) brought two formats of
their own, `.axioms` and `.state`. A `.tonto` file still holds declarations only.
Some of those declarations gained notation, some are read differently, and
some mistakes are now reported. This page lists these changes for anyone who has
a model or a tool written for tonto 0.9.4.

The class and association stereotypes, the natures, what may specialize
what, and which natures each association relates are as they were.

| Change | An existing model |
|---|---|
| [A header lists axioms](#a-header-lists-axioms) | Unaffected |
| [A colon for `instanceOf`](#a-colon-for-instanceof) | Unaffected |
| [`unique` attributes](#unique-attributes) | `unique` can no longer name an attribute, a type, a package or an ontology |
| [An attribute declared again](#an-attribute-declared-again) | Can have new errors |
| [Enumerations](#enumerations-have-exactly-their-own-literals) | Can have new errors |
| [When an association end is fixed](#when-an-association-end-is-fixed) | Loses warnings. Some `const` may say too much |
| [Subsets of a fixed end](#subsets-of-a-fixed-end) | Loses warnings. Some `const` may say too much |
| [Two inverse material relations](#two-inverse-material-relations) | Multiplicities can be read the other way round |
| [Two partitions of one type](#two-partitions-of-one-type) | Loses an error |
| [What `@end` commits to](#what-end-commits-to) | No new diagnostic. Check the attributes that carry it |
| [Further checks](#further-checks) | Can have new errors and warnings |
| [The OWL exports](#the-owl-exports) | The Turtle can differ |

## New notation

### A header lists axioms

```tonto
ontology fleet axioms inventory, loans
kind Bicycle
```

This includes `inventory.axioms` and `loans.axioms`, which are beside the ontology
file. In an ontology with packages the clause follows the last bundle entry.
An ontology that imports `fleet` gets these axioms too. `axioms` can still be a name.
See [documents of axioms](relational-extension.md#252-documents-of-axioms).

### A colon for `instanceOf`

```tonto
type Species
kind Lion (: Species)
```

`(: Species)` and `(instanceOf Species)` say the same. The parentheses stay, so that
nobody takes `Species` for a supertype of `Lion`
([REL-55](design-decisions/relational-language.md#rel-55-a-colon-binds-and-in-tests)).

### Unique attributes

```tonto
kind Vehicle {
    plate: unique string [0..1]
    chassisNumber: const unique string
}
```

No two vehicles share a value. The word stands after `const` or `addOnly` and
before `derived`. On an attribute of a datatype it is the error `unique-on-datatype`,
since two values with the same attributes are one value. Like `ordered` and
`const`, `unique` is therefore no name for an attribute, a type, a package or an
ontology. An end or an association can still have it
([Unique attributes](language-design.md#unique-attributes),
[REL-58](design-decisions/relational-language.md#rel-58-the-ontology-says-which-attribute-is-unique)).

## Declarations that are read differently

### An attribute declared again

```tonto
kind Document { expiresOn: const date [0..1] }
subkind Passport specializes Document { expiresOn: const date }
```

These were two attributes with one name. They are now one attribute, which the
second declaration narrows. A type or a multiplicity that is wider or unrelated is an
error, and so is a declaration that would merge two inherited attributes. Leaving
out `const`, `addOnly`, `ordered` or `unique` gets a warning
([Attributes declared again](language-design.md#attributes-declared-again),
[REL-57](design-decisions/relational-language.md#rel-57-an-attribute-declared-again-is-the-inherited-one)).

An end is different, since it belongs to an association of its own. One with the
name of an inherited end gets the warning `end-hides-inherited`, which offers
`subsets` and `redefines`.

### Enumerations have exactly their own literals

An enumeration could specialize a datatype or another enumeration, and a datatype an
enumeration. Each is now the error `enumeration-specialization`, since no literal is
a value of another type. A class of abstract individuals can still group enumerations
and datatypes:

```tonto
abstractum Shade
enum Color specializes Shade { red, green, blue }
enum Gray specializes Shade { light, dark }
```

The literals and values below such a class are its instances. To admit only
some literals in a more specific class, write an axiom
([Values of an enumeration](language-design.md#values-of-an-enumeration),
[REL-61](design-decisions/relational-language.md#rel-61-an-enumeration-has-exactly-its-own-literals),
[REL-62](design-decisions/relational-language.md#rel-62-literals-and-values-are-instances-of-the-class-above-them)).

### When an association end is fixed

```tonto
kind Person
event Concert
relation Person (reviewer) [0..1] -- reviews -- [*] (concerts) Concert
@participation relation Person (const performers) [1..*] -- performedIn -- [*] (addOnly performances) Concert
```

Almost every end of an event, a situation or an abstract individual had to be `const`, because
these do not change. That confused a change of the concert with a change in what
others do. The performers are settled when the concert is over. Its reviewer can
still be replaced.

`immutable-end-not-const` and `add-only-on-immutable` now ask for `const` only where the
completion of an event settles the end: who took part, what was created, terminated or
changed, what manifested itself, which parts the event has, and which process it
constitutes. The rules about `@characterization`, `@mediation`, `@externalDependence`,
`@historicalDependence` and the origin of what an event created are as before
([TIME-13](design-decisions/temporal-semantics.md#time-13-when-an-association-end-is-fixed)).

An ordinary association between two individuals that do not change
intrinsically, such as a theorem and a past conference, has fixed pairs without any
flag. No diagnostic asks for one. States, histories and the OWL exports take it into account
([TIME-15](design-decisions/temporal-semantics.md#time-15-ordinary-associations-between-intrinsically-immutable-individuals)).

**In an older model**, `check --fix` may have written a `const` that says too much. It is
valid and is kept. Remove it if the partners can change, as the reviewer can.

### Subsets of a fixed end

```tonto
kind Person
kind Committee {
    [*] -- hasMember -- [2..*] (const members) Person
    [*] -- hasChair -- [1] (chair subsets members) Person specializes hasMember
}
```

A committee with fixed members can rotate its chair. So an end that `subsets` another
no longer has to repeat its `const` or `addOnly`. One that `redefines` it still does,
because the two have the same values
([TIME-14](design-decisions/temporal-semantics.md#time-14-subsetting-and-persistence)).

### Two inverse material relations

```tonto
kind Person
relator Supervision {
    @mediation [*] -- hasSupervisor -- [1] (const supervisor) Person
    @mediation [0..1] -- hasSupervisee -- [1] (const supervisee) Person
}
@material relation Person [*] -- isSupervisedBy -- [0..1] Person inverseOf Person.supervises derivedFrom Supervision
@material relation Person [0..1] -- supervises -- [*] Person derivedFrom Supervision
```

A relator can mediate one type twice. Of two inverse relations derived from it, the one
that is written later used to take the mediations in reverse. Now the one that says
`inverseOf` does, wherever it stands. So `supervises` leads from the supervisor to the
supervisee here, and moving a declaration changes nothing. If each says `inverseOf` the other, the
order in the file still decides, and in different files `material-cardinality-ambiguous` asks you to
([REL-42](design-decisions/relational-language.md#rel-42-which-of-two-inverses-reads-backwards)).

### Two partitions of one type

```tonto
kind Car
type CarModel
subkind PopulatedCarModel specializes CarModel
@instantiation relation Car [*] -- hasModel -- [1] CarModel
@instantiation relation Car [1..*] -- hasPopulatedModel -- [1] PopulatedCarModel
```

`partition-specializes-partition` rejected this and is gone. The models that have cars
partition the cars just as all the models do
([MLT-14](design-decisions/multi-level-modeling.md#mlt-14-categorizer-rigidity-and-t14)).

### What `@end` commits to

`@end` has always marked the time at which something ceased to exist. States, axioms and proofs
now apply that. An endurant with a value for it is an instance of nothing any more.
A completed process stays, with what is past. So give `@end` to
`returnedOn` of a loan, and not to a planned end such as `dueOn`. No check of a `.tonto` file
can tell which of the two was meant
([TIME-17](design-decisions/temporal-semantics.md#time-17-a-value-for-end-says-that-something-no-longer-exists),
[TIME-18](design-decisions/temporal-semantics.md#time-18-a-completed-process-keeps-what-is-past)).

The ends of a `@participation` in a process follow from this. Taking part lasts only while the process
goes on, so the patterns no longer mark these ends `addOnly`. The events that constitute the
process say who took part.

## Further checks

`tonto rules <code>` explains each code, with the smallest model that has it.

| New code | Severity | What it reports |
|---|---|---|
| `attribute-type-not-narrower` | error | An attribute declared again with a type that does not specialize the inherited one |
| `attribute-multiplicity-not-narrower` | error | An attribute declared again with a multiplicity outside the inherited one |
| `attribute-refines-several` | error | An attribute declared again that is inherited from two unrelated types |
| `ordered-not-propagated`, `unique-not-propagated` | warning | An attribute declared again without a flag that it has |
| `time-point-only-refined` | warning | `@begin` or `@end` only where the attribute is declared again |
| `unique-on-datatype` | error | `unique` on an attribute of a datatype |
| `enumeration-specialization` | error | An enumeration under a type of values, or a datatype under an enumeration |
| `end-hides-inherited` | warning | An end or an attribute with the name of an inherited end, or an end with that of an inherited attribute, that nothing relates to it |
| `material-end-narrower-than-ground` | warning | A material relation that ends in `Car` where its relator mediates any `Vehicle` |
| `multiplicity-on-next-line` | warning | A bracket below an attribute that looks as if it belonged to the association after it |

Checks that existed before also find more:

- `specialization-cycle` covers datatypes, enumerations and relations, and what a
  generalization set adds. It covered classes only.
- `datatype-attribute-cycle` follows inherited attributes.
- `override-type-not-narrower` compares datatypes and enumerations at the ends
  of associations. Only classes were compared.
- `duplicate-member` reports an association that gives an imported class a name that
  the class already has.
- `const-not-propagated` and `add-only-not-propagated` cover attributes declared again.
- An `=` in a `.tonto` file is still an error. The message now says that equations go in an
  `.axioms` file.

## The OWL exports

These differences concern models without axioms, in the gUFO export and the plain OWL export
unless one is named. (The plain OWL export itself is newer than 0.9.4.) What the axioms add is in the [mapping](gufo-mapping.md#19-axioms).

- An upper bound holds over all time only where the links are known to stay. It was also
  written for a subset of a fixed end, and for most ends of a situation or an abstract
  individual. A committee has one chair at a time and several in succession, so the `[1]` of
  `chair` is now in the snapshot layer only ([section 10](gufo-mapping.md#10-multiplicities)).
- The gUFO export writes `gufo:partitions` only if every individual instantiates exactly one of the
  higher-order type's instances, as `[1]` on an `@instantiation` says. A
  `disjoint complete` generalization set with a categorizer now gives `gufo:categorizes`. Only
  the stronger of the two is written
  ([section 7](gufo-mapping.md#7-types-of-types)).
- An attribute declared again is one property, with restrictions on the more specific class
  ([section 8.4](gufo-mapping.md#84-an-attribute-declared-again)).
- A material relation with an end narrower than its mediation gets no property chain.
  The chain would make every owned vehicle a car.
- `unique` is checked by the SHACL shapes of the snapshot layer and is not in the
  ontology, which `gufo-axiom-only-in-shapes` says.

## For tools that read the parsed model

In the AST, `Attribute` has `isUnique`, and `Ontology` has `axioms`, the listed names.
`(: Species)` gives the same `instanceOf` reference as the longer form. A tool with a parser of its own needs
the modifier `unique`, the colon and the `axioms` clause.

## Checking an older model

    npx tonto check .

This reports whatever this page calls an error or a warning, with the repairs. Then look at
three things that no diagnostic points to: a `const` that an earlier `--fix` wrote,
`@end` on a planned date, and an ontology's `.ttl` file that has to be exported again.

## Designed and not built

The specifications also describe structural declarations that tonto does not have:
[orderless types](language-design.md#proposed-structural-extension-for-orderless-types)
and individuals in `.tonto` files, which are deferred.
[Power types as non-sortals](design-decisions/multi-level-modeling.md#mlt-11-power-types-are-rigid-non-sortals)
can be written as `category CarType of types isPowerType`. The existing form
`type CarType isPowerType` is still accepted, except in the axioms and states preview.
