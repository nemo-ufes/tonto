# tonto to plain OWL: the mapping

The plain OWL export writes a tonto model as OWL 2 DL with no reference to
[gUFO](https://nemo-ufes.github.io/gufo/): no `owl:imports` of it, and none
of its terms. It is implemented by `tonto owl`,
`TontoSession.owlText` / `owlFiles`, the MCP tool `tonto_owl`, and the
editor's **Tonto: Export to Plain OWL...** command.

One generator, `packages/language/src/gufo.ts`, writes both exports, so this
mapping is written as the difference from the [gUFO mapping](gufo-mapping.md).
A citation such as "mapping §3" refers to that document. The
[study](plain-owl-export.md) records why each choice was made and what was
measured before it was.

## Contents

1. [In short](#1-in-short)
2. [What is the same](#2-what-is-the-same)
3. [What is left out](#3-what-is-left-out)
4. [Categorization](#4-categorization)
5. [The disjointness of natures](#5-the-disjointness-of-natures)
6. [Decided alike in both exports](#6-decided-alike-in-both-exports)
7. [What it reports](#7-what-it-reports)
8. [Files, IRIs and hosting](#8-files-iris-and-hosting)
9. [Verification](#9-verification)

## 1. In short

The plain OWL export is the gUFO export without its alignment, and with
two additions of its own:

- each class pair whose natures cannot share an instance is stated disjoint
  (section 5), since no gUFO class says it for them;
- `xsd:date` and `xsd:time` are declared where they are used (section 6),
  which gUFO's own file did for the gUFO export.

It keeps the domain's vocabulary and what of the model OWL can express, and
introduces no vocabulary of its own. What it loses is the language's
distinctions: stereotype, rigidity, sortality and nature leave no trace as
such, and neither does the kind of UFO relation a property is, nor which
type of types categorizes or partitions which type (section 4). Nothing in
it is false; what is left out is not said.

## 2. What is the same

Everything the gUFO mapping says that does not mention gUFO:

- the reading of time (mapping §3), and with it which upper bounds,
  disjointness and redefinition restrictions are written;
- every IRI (mapping §4): term IRIs, minted names and the ontology IRI are
  those of the gUFO export;
- classes, specialization and generalization sets (mapping §5 and §6), less
  their gUFO typing;
- datatypes and enumerations (mapping §5.3), less their gUFO typing;
- one property per attribute and relation, `@instantiation` included
  (mapping §7 and §9.1), with domain, range, `specializes`, `inverseOf`,
  `subsets` and `redefines` (mapping §9.6);
- one property for an attribute that more specific types declare again, with their
  restrictions (mapping §8.4);
- multiplicities and functional characteristics (mapping §10), relational
  conditions and historical-role definitions (mapping §10.1);
- derivation chains (mapping §9.2), withheld where the gUFO export withholds
  them (section 6);
- `(instanceOf H)`, a categorizer's specifics and a Cardelli powertype's
  instances as `rdf:type` (mapping §6 and §7);
- documentation and the ontology header (mapping §11);
- the snapshot layer and its shapes (mapping §18);
- individuals, and the axioms that the ontology and the shapes state (mapping
  §19), except that a closed list of specifics only shows in the shapes, since
  `gufo:partitions` is all that the ontology would say of it.

For [related states](related-states.md), the same limits apply to
[historical role equivalences](gufo-mapping.md#101-relational-conditions)
and [snapshot evidence](gufo-mapping.md#18-the-snapshot-layer). An OWL
domain or range inference over accumulated links cannot certify current
membership. Preserve separate evidence or report the unsupported check.

## 3. What is left out

| Mapping | The gUFO export writes | The plain OWL export writes | Lost |
|---|---|---|---|
| §2 | `owl:imports gufo` | nothing | -- |
| §5.1 | `rdf:type gufo:Kind`, `gufo:Role`, `gufo:EventType`, … | `owl:Class` only | stereotype, rigidity, sortality |
| §5.2 | `rdfs:subClassOf gufo:FunctionalComplex`, or a union of nature classes | the disjointness that follows from them (section 5) | the natures themselves |
| §5.2 | a participational portion `⊑ gufo:Participation` | nothing | that the portion has exactly one participant |
| §5.3 | a reified datatype `a gufo:AbstractIndividualType ; ⊑ gufo:QualityValue` | `owl:Class` only | that its instances are values |
| §6, §7 | `gufo:categorizes`, `gufo:partitions` | nothing (section 4) | which type of types categorizes or partitions which type, as a statement |
| §7 | a higher-order class `⊑ gufo:Type` | nothing | that its instances are types |
| §8.2 | attributes under `gufo:hasQualityValue`, `hasReifiedQualityValue`, `hasValueComponent` | nothing | -- |
| §8.3 | `@begin`/`@end` under `gufo:hasBeginPointInXSDDate` and the rest | nothing | which attribute is the lifetime |
| §9.2 | each stereotyped relation under `gufo:mediates`, `isComponentOf`, `participatedIn`, …, or under its inverse | nothing | the relation's kind, and what its superproperty entails -- transitive parthood, for one |
| §9.2 | `@material`/`@comparative` typed as a relationship type, with `gufo:isDerivedFrom` | nothing; a chain is kept | the derivation as data |
| §10.2 | participation carried up event parthood, on `gufo:participatedIn` | nothing | all of it |

Parthood cannot be given back by declaring the model's own properties
transitive: that makes them non-simple, and OWL 2 DL then forbids the
cardinality restrictions written on them (mapping §9.2). Participation
carried up event parthood is written on `gufo:participatedIn` because no
single property of the model is the one meant, and without one there is
nowhere to write it.

## 4. Categorization

A categorization -- a generalization set with a categorizer, or an
`@instantiation` under Odell's reading (mapping §6 and §7) -- is stated by
the gUFO export at class level. A set alone gives
`AgePhase gufo:categorizes Person`. An exact-one restriction over all
age phases gives `AgePhase gufo:partitions Person`. The plain
OWL export states no such assertion, and declares no property to state it
with: the only vocabulary it could use would be one of its own, which no
reader shares and which nothing in OWL defines. This is the same choice it
makes about rigidity and sortality: a distinction the language draws, which the plain OWL
export leaves unsaid.

What the categorization implies is kept, in both exports:

- **The instances.** `(instanceOf H)` and a categorizer's specifics are
  `rdf:type` of the type of types -- `Child a AgePhase` -- with or without an
  instantiation relation; so are a Cardelli powertype's.
- **The property.** An `@instantiation` is a property like any relation
  (mapping §9.1), with its domain, range, bounds, characteristics,
  documentation, place in the property hierarchy and shapes.
- **The connection to membership.** For each applicable classifier an
  `owl:hasValue` restriction implies membership in the class. Essential
  qualification gives an equivalence. A changing qualification gives
  the conditional converse in the snapshot. A closed list gives
  `owl:oneOf` or, for an empty list, `owl:Nothing`. Names may be aliases
  unless there is separate evidence of inequality. The [shared rules
  and examples](gufo-mapping.md#71-membership-and-property-assertions)
  apply to both formats.
- **The partition's consequences.** Which disjointness and bounds may be
  written follows from the categorization, whether or not it is stated: a
  `disjoint complete` set's specifics are disjoint and cover the general,
  rigid ones in the core and phases at one instant only (mapping §3 and
  §18), and the instances of a type of types that partitions are stated
  disjoint as one set where the model makes them so.

What is lost is the class-level link alone. For a categorizer with no
instantiation relation -- `CarColor` over `RedCar` and `BlueCar`, below `Car`
-- nothing in the plain OWL export says that `CarColor` is about `Car`; a
reader can see only that each of its instances is a subclass of `Car`.
Nothing is reasoned from that link in either export, so no entailment about
the model's individuals is lost with it. The gUFO export states it.

No annotation, marker property or naming convention stands in for it, and
`categorizes` and `partitions` are ordinary names in a model.

## 5. The disjointness of natures

gUFO's nature classes are disjoint -- `FunctionalComplex`, `Collection` and
`Quantity`; `Endurant`, `Event` and `Situation`; and the rest -- so the gUFO
export makes two classes disjoint whenever their natures are, by placing each
under its nature. The plain OWL export says it directly: `A owl:disjointWith
B` wherever `possibleNaturesOf` gives both a defined, non-empty set of
natures, and the two sets have nothing in common.

```tonto
category Agent of functional-complexes
relator Employment
```

gives `Agent owl:disjointWith Employment`. An individual of both is
inconsistent in either export.

- **Only the natures.** `cannotShareInstances` proves disjointness three
  ways. The other two -- different ultimate sortals, and a `disjoint` set in
  either lineage -- are written where the gUFO export writes them, and the
  second may hold of phases a life passes through, which mapping §3
  withholds. Natures never change, so this one holds over every life.
- **What says nothing excludes nothing.** A bare `class` has no natures of its
  own, and an empty set is a conflict the validator reports; neither is
  disjoint with anything. A `category` or `mixin` with no `of` admits every
  nature. A `roleMixin` or `phaseMixin` with none admits every nature but
  events, situations and abstract individuals, so it is disjoint with an
  `event` without saying so.
- **Each ontology states its own.** An ontology compares its classes with one
  another and with those of every ontology it imports, transitively; the
  importing ontology states each pair that mixes the two. An ontology never
  states a pair of two classes from elsewhere, which would make its axioms
  depend on what else is exported. If B imports A, B says that its
  `Employment` and A's `Agent` share nothing, and A is unchanged.
- **Minimal pairs.** A pair is left out when an axiom the ontology can see --
  its own or an import's: ultimate sortals, a `disjoint` set, a partition, or
  another pair of natures -- already separates an ancestor of one from an
  ancestor of the other, either being the class itself. Ancestors are
  compared first, so the axiom lands as high as it can, and OWL carries it
  down. Topmost classes alone would not do, since a class may narrow the
  natures of what it specializes:

  ```tonto
  category Thing of functional-complexes, collectives
  category Agent of functional-complexes
  category Group of collectives specializes Thing
  ```

  `Agent` and `Group` cannot share an instance, but `Agent` and `Thing` can:
  the axiom is `Agent owl:disjointWith Group`.

Two gaps remain, in both exports:

- **Across ontologies, among ultimate sortals.** Each ontology lists only its
  own ultimate sortals in its `owl:AllDisjointClasses`. A's `kind Person` and
  B's `kind Dog`, both functional complexes, are not stated disjoint by
  either, whether or not B imports A.
- **Pairs no single ontology sees.** Combining two documents that do not
  import each other may leave a disjointness neither states.

One difference is deliberate. Events and processes are distinct natures in
tonto, and both are `gufo:Event`. A `category of events` and a `category of
processes` are disjoint in the plain OWL export and not in the gUFO export;
so are an `event` and a `roleMixin` with no `of`, which admits processes. An
`event` and a `process` class of one ontology are disjoint in both, through
the ultimate-sortal axiom.

## 6. Decided alike in both exports

Some of what the gUFO export decides is decided by gUFO, and would be free
without it:

- a derivation chain is withheld when its property sits under a gUFO
  property (mapping §9.2);
- a `datetime` time point takes `xsd:dateTimeStamp`, which gUFO's timeline
  asks for (mapping §8.3).

The plain OWL export decides both as the gUFO export does. The gUFO
superproperty a relation fits under is kept in the calculation of which
chains OWL 2 DL allows, and of which snapshot bounds a chain forbids, even
though it is not written. Both exports therefore write the same chains and
the same bounds.

What both exports share is, triple for triple, the same:

- the gUFO export less every statement that refers to gUFO: its import, its
  alignment, and its `gufo:categorizes` and `gufo:partitions`;
- the plain OWL export less its disjointness of natures and its
  declarations of `xsd:date` and `xsd:time`.

`xsd:date` and `xsd:time` are outside OWL 2's datatype map. The gUFO export
has `xsd:date` declared by gUFO's own file. The plain OWL export declares
each, `xsd:date a rdfs:Datatype`, in every document that uses it: the
exception gUFO itself makes.

The provenance comment names the command that wrote each document.

## 7. What it reports

The plain OWL export reports the conditions of mapping §12 under `owl-`
rather than `gufo-`: `owl-model-has-errors`, `owl-iri-collision`,
`owl-upper-bound-not-expressible` and the rest. Both are drawn from one list,
`EXPORT_CONDITIONS` in `gufo.ts`, so that they cannot drift apart.

A relation to a structured value may specialize one to a literal datatype in
Tonto. When this would mix object and data properties in a subproperty axiom,
both properties are kept and the axiom is omitted with the warning
`owl-property-specialization-not-expressible` (mapping §9.6).

What only gUFO can meet, it does not report: `gufo-alignment-dropped`, and
what gUFO lacks of a stereotype -- historical roles, anti-rigid event types,
`@change`, the kinds of event parthood. In their place:

| Code | Severity | When |
|---|---|---|
| `owl-no-ufo-semantics` | information | once, at each ontology's header: stereotypes, natures, the kinds of UFO relation and which types categorize or partition which are not exported, and the gUFO export states them |
| `owl-no-counterpart` | information | as `gufo-no-counterpart`, and also: a material or comparative relation's derivation where no chain is written; participation carried up event parthood |
| `owl-derivation-chain-withheld` | information | as in the gUFO export, saying that the derivation is therefore not exported |

`owl-no-ufo-semantics` is information, not a warning: every model has
stereotypes, and a warning would fire on every export.

## 8. Files, IRIs and hosting

Each ontology is `<name>.owl.ttl` beside its ontology file -- `shop.owl.ttl`
beside `shop.tonto`, where the gUFO export writes `shop.ttl` -- and with the
snapshot layer `shop.owl.snapshot.ttl` and `shop.owl.shapes.ttl`. `--write`,
`--out`, `--out-dir`, `--snapshot` and the workspace options are those of
`tonto gufo`; `--direct-specializations` is not, since gufoshapes reads only
the gUFO export.

Both exports give an ontology the same IRI. A publisher serves one of them
there, and a consumer resolves the whole import closure, snapshot imports
included, with a catalog for the one it chose. A plain OWL document whose
dependency resolves to its gUFO export imports gUFO through it. See the
[publication specification](ontology-publication.md), section 11.2.

## 9. Verification

`npm run test:gufo-conformance` runs both exports:

- every pattern, the regressions and the example corpus, with and without the
  snapshot layer, are OWL 2 DL, consistent and coherent under HermiT -- the
  gUFO export with gUFO 1.0.0 in its catalog, the plain OWL export with an
  empty catalog, so that a reference to gUFO left in it would fail to load;
- no plain OWL document refers to gUFO, as a prefix or an IRI;
- an individual of two classes is inconsistent in an export that separates
  them, and consistent in one that does not, each export as it should be:
  an `Agent` that is an `Employment` in both, a `category of events` that is
  a `category of processes` only in the plain OWL export, and the
  instantiation cases of the study's decision 5 -- that `PersonBySex` does
  not categorize `Person` is inconsistent with the gUFO export, which states
  it, and not tested against the plain OWL export, which has no property to
  say it with;
- with `PYSHACL` set, the shapes of every pattern load and conform with no
  data, those of the corpus load, and populated graphs conform to an
  instantiation's shapes or not as they should.

`test/owl.test.ts` compares the two exports triple by triple over every
pattern and the corpus, allowing only the differences of section 6, and
covers categorization in both exports, the disjointness of natures and the
instantiation properties of both exports.
