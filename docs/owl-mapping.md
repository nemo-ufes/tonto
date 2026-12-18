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
three additions of its own:

- each class pair whose natures cannot share an instance is stated disjoint
  (section 5), since no gUFO class says it for them;
- each ontology that categorizes has its own `categorizes` and `partitions`
  (section 4), in place of gUFO's;
- `xsd:date` and `xsd:time` are declared where they are used (section 6),
  which gUFO's own file did for the gUFO export.

What it loses is the language's distinctions: stereotype, rigidity,
sortality and nature leave no trace as such, and neither does the kind of
UFO relation a property is. Nothing in it is false; what is left out is not
said.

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
- multiplicities and functional characteristics (mapping §10), relational
  conditions and historical-role definitions (mapping §10.1);
- derivation chains (mapping §9.2), withheld where the gUFO export withholds
  them (section 6);
- `(instanceOf H)`, a categorizer's specifics and a Cardelli powertype's
  instances as `rdf:type` (mapping §6 and §7);
- documentation and the ontology header (mapping §11);
- the snapshot layer and its shapes (mapping §18).

## 3. What is left out

| Mapping | The gUFO export writes | The plain OWL export writes | Lost |
|---|---|---|---|
| §2 | `owl:imports gufo` | nothing | -- |
| §5.1 | `rdf:type gufo:Kind`, `gufo:Role`, `gufo:EventType`, … | `owl:Class` only | stereotype, rigidity, sortality |
| §5.2 | `rdfs:subClassOf gufo:FunctionalComplex`, or a union of nature classes | the disjointness that follows from them (section 5) | the natures themselves |
| §5.2 | a participational portion `⊑ gufo:Participation` | nothing | that the portion has exactly one participant |
| §5.3 | a reified datatype `a gufo:AbstractIndividualType ; ⊑ gufo:QualityValue` | `owl:Class` only | that its instances are values |
| §6, §7 | `gufo:categorizes`, `gufo:partitions` | the ontology's own (section 4) | the shared definitions of gUFO's |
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

An ontology that states a categorization -- a generalization set with a
categorizer, or an `@instantiation` under Odell's reading (mapping §6 and
§7) -- declares two object properties of its own: `categorizes`, and
`partitions` as a sub-property of it. Their IRIs are the ontology's
namespace followed by `categorizes` and `partitions`, whichever delimiter the
namespace ends in, so `<https://example.org/shop#categorizes>`. Each has a
label, a comment saying what it means and `rdfs:isDefinedBy` the ontology.

```turtle
shop:AgePhase shop:partitions shop:Person .

shop:categorizes a owl:ObjectProperty ;
    rdfs:label "categorizes" ;
    rdfs:comment "A type of types categorizes a type when every instance of it is a specialization of that type." ;
    rdfs:isDefinedBy <https://example.org/shop> .

shop:partitions a owl:ObjectProperty ;
    rdfs:label "partitions" ;
    rdfs:comment "A type of types partitions a type when it categorizes it and every instance of that type is an instance of exactly one of its instances." ;
    rdfs:isDefinedBy <https://example.org/shop> ;
    rdfs:subPropertyOf shop:categorizes .
```

The choice between the two is the gUFO export's: `partitions` for a
`disjoint complete` set, or an `@instantiation` whose higher end is `[1]`.
A reasoner finds every partition by asking for `categorizes`.

- **One pair per ontology**, whatever its packages, since they share its
  namespace. The ontology that declares the set or the relation states the
  assertion, with its own pair, even when the types it relates are imported.
- **Only where used.** An ontology that categorizes nothing declares neither.
- **Not shared.** Two ontologies that categorize have two pairs, which
  nothing relates. That is the price of needing no published vocabulary.
- **Claimed with every other term.** A class called `categorizes` or
  `partitions` in an ontology that categorizes would be the property too:
  `owl-iri-collision`, an error. The same class in an ontology of another
  namespace is a different IRI, and is allowed.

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

- the gUFO export less its import, its alignment and its `categorizes` and
  `partitions`;
- the plain OWL export less its disjointness of natures, its categorization
  vocabulary and assertions, and its declarations of `xsd:date` and
  `xsd:time`.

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

What only gUFO can meet, it does not report: `gufo-alignment-dropped`, and
what gUFO lacks of a stereotype -- historical roles, anti-rigid event types,
`@change`, the kinds of event parthood. In their place:

| Code | Severity | When |
|---|---|---|
| `owl-no-ufo-semantics` | information | once, at each ontology's header: stereotypes, natures and the kinds of UFO relation are not exported, and the gUFO export states them |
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
  instantiation cases of the study's decision 5.

`test/owl.test.ts` compares the two exports triple by triple over every
pattern and the corpus, allowing only the differences of section 6, and
covers the categorization vocabulary, the disjointness of natures and the
instantiation properties of both exports.
