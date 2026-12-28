# A plain OWL export: study

**Status:** implemented; the [plain OWL mapping](owl-mapping.md) specifies
the plain OWL export. This study proposed it -- a second export, the plain OWL export,
written by the generator that writes the gUFO export but with no reference to
gUFO -- and records why each choice was made. Decision 4 was later revised:
the plain OWL export states no categorization at class level (section 9). A citation such as “mapping §3” refers to the
[gUFO mapping](gufo-mapping.md). “Section 3” refers to this study.

## 1. In short

One generator writes both formats. They share model-term IRIs, the reading
of time and the axioms in section 3. The gUFO export adds its alignment.
The plain OWL export adds direct nature-based disjointness and the datatype
declarations in section 6.
Both formats gain properties for writable `@instantiation` relations
in the same change. The later [instantiation study](owl-instantiation.md)
extends both exports with the connection between a property assertion and
membership in a known class.

The filter-only prototype was checked by running it, not by reading the code
(section 2). Every pattern and every ontology of the example corpus, exported
that way, is OWL 2 DL, consistent, and has no unsatisfiable class. The one
repair needed was a declaration of `xsd:date`, which gUFO's own file has
supplied until now. The adopted additions still need those checks when
implemented.

What it costs is what gUFO's axioms were saying (section 5). The most
important losses are the language's distinctions -- stereotype, rigidity,
sortality and nature -- which leave no trace as such. The plain export will,
however, state the disjointness between classes whose natures cannot share an
instance (section 5, item 1), and give each writable `@instantiation` a
property (section 9). It states no categorization at class level (decision
4, as revised).

## 2. The prototype

A copy of the built exporter was changed in one place: `Graph.add` dropped any
statement whose subject, predicate or object mentions `gufo:` or the gUFO
namespace. That removes the `owl:imports`, the `gufo` prefix, every typing
and superclass in gUFO, and every restriction or union whose blank node
mentions a gUFO term. The measurements below describe that filter-only
prototype. They do not include the now-adopted nature disjointness, the
`categorizes` and `partitions` properties, or the properties of
instantiations. The categorization properties and one instantiation's
property were checked on a hand-written export (section 9).

| Run | Files | OWL 2 DL (ROBOT) | Consistent, all classes satisfiable (HermiT) |
|---|---|---|---|
| `tonto patterns`, all 35 | 35 | 29, and 6 with only `xsd:date` undeclared | 35 |
| example corpus (`test/fixtures/models`), 12 ontologies importing one another | 12 | the same finding | 12 |
| patterns with `snapshot: true`, the `xsd:date` declaration added | 35 cores + 35 snapshot modules | 70 | 70 |

Adding `xsd:date a rdfs:Datatype .` makes the six files OWL 2 DL as far as
ROBOT can tell. It is still outside OWL 2's normative datatype map, which is
the same exception gUFO's own file makes (mapping §8.1). After filtering,
only the comment ``Written by `tonto gufo` `` and the corpus's own
`…/gufo-examples/…` namespaces mentioned gUFO.

A model where the filter alone loses something:

```tonto
kind Person
category Agent of functional-complexes
kind Organization specializes Agent
relator Employment {
    @mediation [0..*] -- [1] (const) Employee
    @mediation [0..*] -- [1] (const) Employer
}
role Employee specializes Person
role Employer specializes Organization
```

An individual asserted to be both an `Agent` and an `Employment` makes the
gUFO export inconsistent, since `gufo:FunctionalComplex` and `gufo:Relator`
are disjoint. The filter-only prototype accepted it: `Agent` is not an
ultimate sortal, and nothing else separated the two. The nature rule
in section 5, item 1 restores the inconsistency. It states directly that a
`category of functional-complexes` and a `relator` cannot share an instance.

## 3. What mostly stays as it is

Both formats share the following mappings.

- **The reading of time** (mapping §3), and with it every decision about which
  upper bounds, disjointness and redefinition restrictions may be written.
- **IRIs and names** (mapping §4), including the minted names of unnamed
  relations (mapping §9.1). The stems `mediates`, `isComponentOf` and
  `hasComponent` are tonto strings. Both formats use the same term IRIs.
- **Classes and specialization:** `owl:Class`, `rdfs:subClassOf`, and
  `owl:AllDisjointClasses` over the ultimate sortals of each ontology.
  Disjointness and completeness of generalization sets follow
  mapping §6.
- **Datatypes and enumerations** (mapping §5.3): literal datatypes as
  `rdfs:Literal`, reified ones as classes, enumerations closed with
  `owl:oneOf` and `owl:AllDifferent`.
- **Properties:** one per attribute and writable relation, with domain, range,
  `specializes`, `inverseOf`, `subsets`, and the `redefines` restriction
  (mapping §8.2, mapping §9.1 and mapping §9.6).
- **Multiplicities and functional characteristics** (mapping §10).
- **Relational conditions** (mapping §10.1): a role's founding restriction or
  union, and a historical role's definition with `owl:equivalentClass`.
- **Derivation chains** (mapping §9.2): `owl:propertyChainAxiom` through a
  relator's mediations, or through a mode's characterization and external
  dependence. This is all of a material relation's derivation that a reasoner
  ever uses.
- **Types of types,** as far as OWL itself can say them: `(instanceOf H)` and
  a categorizer's specifics as `rdf:type` by punning (`ex:Child a
  ex:AgePhase`), and a Cardelli powertype's `B a H`. Both formats add
  instantiation properties. The class-level predicates differ (section 9).
- **Documentation and the ontology header** (mapping §11).
- **The snapshot layer and its shapes** (mapping §18). Both formats
  gain snapshot bounds and SHACL constraints for instantiations (section 9).

## 4. What goes, by section

| Reference | The gUFO export writes | The plain export writes | Lost |
|---|---|---|---|
| mapping §2 | `owl:imports gufo` | nothing | -- |
| mapping §5.1 | `rdf:type gufo:Kind`, `gufo:Role`, `gufo:EventType`, … | `owl:Class` only, plus direct disjointness axioms where nature rules prove classes cannot share instances | stereotype, rigidity, sortality, and the nature labels themselves |
| mapping §5.2 | `rdfs:subClassOf gufo:FunctionalComplex`, or a union of nature classes | nothing | nature labels; disjointness consequences are stated directly |
| mapping §5.2 | a participational portion `⊑ gufo:Participation` | nothing | the portion has exactly one participant |
| mapping §5.3 | a reified datatype `a gufo:AbstractIndividualType ; ⊑ gufo:QualityValue` | `owl:Class` only | that its instances are values |
| mapping §6 | `C gufo:categorizes G` from the set alone | the specifics' `rdf:type C`, and the set's disjointness and covering | the class-level link (decision 4, as revised) |
| mapping §7 | a higher-order class `⊑ gufo:Type` | nothing | that its instances are types |
| mapping §7 | Odell's `@instantiation` as `H gufo:categorizes B`, or `gufo:partitions` where the higher end is `[1]` | the instantiation's property, from `B` to `H` | the class-level link (decision 4, as revised) |
| mapping §7, mapping §9.1 | a named or minted property for each writable `@instantiation` (new in both formats) | the same property and restrictions | literal sources cannot be represented in either format |
| mapping §8.2 | attributes under `gufo:hasQualityValue`, `hasReifiedQualityValue`, `hasValueComponent` | nothing | -- |
| mapping §8.3 | `@begin`/`@end` under `gufo:hasBeginPointInXSDDate` and the rest | nothing | which attribute is the lifetime |
| mapping §9.2 | each stereotyped relation `⊑ gufo:mediates`, `isComponentOf`, `participatedIn`, …, or under its inverse | nothing | the relation's kind, and what its superproperty entails |
| mapping §9.2 | `@material`/`@comparative` typed as a relationship type, with `gufo:isDerivedFrom` | nothing; the chain is kept | the derivation edge as data |
| mapping §10.2 | participation carried up event parthood, on `gufo:participatedIn` | nothing | all of it |

## 5. What a reasoner no longer concludes

1. **Nature labels.** The plain export does not say that a class is a
   functional complex, event, quality, or other nature. It does state the
   resulting disjointness wherever two classes' possible natures
   (`possibleNaturesOf`) are **both defined, both non-empty and have an
   empty intersection**, unless ultimate-sortal disjointness already entails
   it. A bare `class` returns `undefined`. A `category` without an `of`
   clause or a restricting ancestor admits every nature, so it overlaps
   every non-empty set. A `roleMixin` or `phaseMixin` already excludes
   events, situations and abstract individuals by stereotype alone.
   An empty set indicates conflicting constraints.
   Use only the nature test. The full `cannotShareInstances` also proves
   disjointness from `disjoint` sets declared in either lineage, which
   mapping §3 withholds for classes that can alternate over a life, such as a
   `Child` and an `Adult` phase. The axiom is sound under the reading of
   time, because natures never change.

   Each ontology compares its own classes with one another and with classes
   in its transitive import closure. The importing ontology owns each
   local/imported pair. For example, if B imports A, B states that its
   `Employment` relator is disjoint with A's `Agent` category of functional
   complexes. A stays independent of B. Pairs with two foreign classes
   are outside this pass. Combining independent documents later can
   therefore leave cross-ontology disjointness unstated.

   Write minimal pairs. Skip a pair only if the local or imported axioms
   already separate the two classes through their ancestors (including
   themselves). Each ontology lists only its own ultimate sortals in
   its ultimate-sortal `owl:AllDisjointClasses` axiom. That axiom never
   separates classes across ontologies. If A declares `kind Person` and
   B imports A and declares `kind Dog`, both kinds admit functional
   complexes. Neither format entails their disjointness from these
   declarations alone. This gap remains in both formats. Consider
   ancestors first and count only axioms available in this import closure.
   OWL inheritance carries each axiom to the subclasses. Topmost classes alone
   would not do, because a class may narrow the natures of what it
   specializes:

   ```tonto
   category Thing of functional-complexes, collectives
   category Agent of functional-complexes
   category Group of collectives specializes Thing
   ```

   `Agent` and `Group` cannot share an instance, but `Agent` and `Thing` can,
   so the axiom belongs on `Agent` and `Group`.

   Events and processes are distinct natures in tonto, but both map to
   `gufo:Event`.
   A `category of events` and a `category of processes` are disjoint in the
   plain export and not in the gUFO export. An `event` and a `process` class
   in the same ontology are already separated by the ultimate-sortal axiom
   in both formats. The same distinction applies to multi-nature classes whose
   other natures are disjoint.

2. **Parthood and dependence as one relation.** Under gUFO, every
   componenthood is a `gufo:isComponentOf`, which is a transitive
   `gufo:isProperPartOf`. A query for every part of a car, or a check that
   nothing is part of itself, reads one property. In plain OWL each relation
   stands alone. This cannot be repaired by declaring the model's own
   properties transitive: that makes them non-simple, and OWL 2 DL then
   forbids the cardinality restrictions written on them (mapping §9.2).

3. **Participation carried up event parthood** (mapping §10.2). It is written
   on `gufo:participatedIn` because no single model property is the one
   meant. Without a common property there is nowhere to write it.

4. **The language's distinctions.** A consumer cannot tell a role from a
   kind, a quality from a relator, or a type of types from a class of
   individuals, nor which type of types categorizes or partitions which
   type (decision 4, as revised). Nothing is false; the omitted distinctions
   are simply not said.

## 6. What the plain export could say, and should not yet

Several things in the gUFO export are decided by gUFO, and would be free
without it:

- a process could stop being written as a `gufo:Event` (mapping §15.1);
- a higher-order type could be an endurant, as the language holds (mapping §7);
- a derivation chain withheld because its property sits under a gUFO
  property (mapping §9.2) could be written;
- a `datetime` time point could take `xsd:dateTime` rather than the
  `xsd:dateTimeStamp` that gUFO's timeline asks for (mapping §8.3).

The first two cost nothing either way: the plain export says nothing about
processes being events or types being endurants. The last two would change
what is written.

Keep the same chain eligibility and time-point datatype choices in both
formats. The invariant is equality of the shared axioms after removing
each format's additions from the comparison.

- The gUFO export adds its import, alignment axioms and gUFO categorization
  predicates (section 4).
- The plain OWL export adds nature disjointness and declarations of
  `xsd:date` and `xsd:time` when used.
- The provenance comment names the command that wrote each document.

Each format needs its own conformance run. The filter-only prototype predates
the shared instantiation properties and the plain OWL additions.

## 7. Options

### 7.1 A second export, or a layer

**(A) A second export (recommended).** `tonto owl` writes the plain document.
`tonto gufo` keeps its command and file layout. Both commands use the same
generator and gain the instantiation mapping together.

**(B) A core and alignment layers.** A shared core would need separate
layers for the two sets of additions in section 6. Making `shop.ttl` that
core would break consumers that load it expecting the gUFO alignment.

### 7.2 The ontology IRI

Use the same ontology IRI for both formats. A publisher serves one variant
at that IRI. Resolve the entire import closure, including snapshot imports,
against a catalog for the selected format. If a plain document resolves a
dependency to its gUFO variant, it imports the alignment transitively.
Separate file names alone cannot control resolution. Serving both variants
under distinct ontology IRIs would require rewriting dependency IRIs.

### 7.3 File names

Both exports cannot write `shop.ttl` beside `shop.tonto`. The proposal is
`shop.owl.ttl`, with `shop.owl.snapshot.ttl` and `shop.owl.shapes.ttl` for the
snapshot layer. `ExportedFile` already takes the extension as the format's
own choice ([publication specification](ontology-publication.md) §11).

### 7.4 Naming the format in prose

The gUFO export is OWL too, so "the OWL export" would be ambiguous. "The plain
OWL export" names it. Command `tonto owl`, MCP tool `tonto_owl`, editor
command *Export to Plain OWL...*.

### 7.5 Diagnostics

The gUFO export's codes are not in `tonto rules`; they live in `gufo.ts` and
mapping §12. The conditions shared by both exports would be reported under an
`owl-` prefix in the plain export: `owl-model-has-errors`,
`owl-upper-bound-not-expressible`, `owl-disjointness-not-expressible`,
`owl-iri-collision`, and so on, both drawn from one table so that they cannot
drift. `gufo-alignment-dropped` has no counterpart, since nothing is aligned.

To follow principle 6 ("say what was lost") without a flood, the plain export
would report:

- **once, at the ontology header**, `owl-no-ufo-semantics`, as information:
  stereotypes, natures and the UFO relation kinds are not exported, and the
  gUFO export says them;
- **per element**, only a claim that is omitted outright: participation
  carried up event parthood, or a material relation's derivation where no
  chain is written. Keep the literal-source
  diagnostic for an unwritable instantiation and report any class-level
  mapping that cannot be expressed (section 9).

### 7.6 Annotations of stereotypes

The stereotype could be kept as an annotation, for example
`ex:Employee tonto:stereotype "role"`. That needs a published `tonto:`
vocabulary with a stable IRI, which the project does not have, and it would
be a reference to something other than OWL. Leave it out of the first
version.

## 8. Implementation sketch

- **Generator.** Add an internal `alignment: 'gufo' | 'plain-owl'` to the
  options of `generateGufo`, renamed or wrapped as a format-neutral generator.
  Guard each emission point rather than filtering the graph. Filtering after
  generation would still emit `gufo-alignment-dropped`
  and messages that name gUFO. The points are `gUfoType`,
  `emitNatureSuperclass`, the participational portion and reified datatype
  typing in `emitClassifiers`, `categorizes`/`partitions` in
  `emitGeneralizationSets` and `emitInstantiation`,
  `attributeSuperproperties`, the alignment and relationship typing in
  `emitRelations`, the whole of `emitParticipationUpward`, the import and the
  prefix. `directSpecializations` is a gUFO-shapes option and does not apply.
- **Nature disjointness.** In the plain profile, write `owl:disjointWith`
  for the minimal pairs defined in section 5, item 1. Read natures
  with `possibleNaturesOf`, the same function the validator uses. Use
  only the nature clause of `cannotShareInstances`, never its
  declared-`disjoint` lineage clause.
- **Categorization** (superseded by the revision of decision 4: the plain
  OWL export writes no categorization assertion, and keeps the bookkeeping
  that decides disjointness). Before emitting triples, identify each ontology that
  needs a categorization assertion. In plain OWL declare one pair
  of object properties per owning ontology. Form their
  full IRIs by appending `categorizes` and `partitions` to the ontology's
  resolved namespace, preserving its trailing `#` or `/`. All packages
  in the ontology share its namespace and use the same pair, including
  when an endpoint is imported. The ontology declaring the set or
  relation owns the assertion. Give each property a label, a comment and
  `rdfs:isDefinedBy` the ontology. Make `partitions` a subproperty of
  `categorizes`. Use the existing choice of predicate for generalization
  sets and Odell relations. Retain the specifics' `rdf:type` assertions.
- **Instantiations.** Remove the `@instantiation` skips from relation
  planning and `emitRelations`. Give `relationAlignment` an early return
  of `{ direct: true, stem: 'instantiates' }` with no gUFO property.
  Both formats then use the ordinary path for IRI assignment, collision
  checks, domain, range, `specializes`, `inverseOf`, end subproperties,
  documentation and `emitRelationRestrictions`. That function alone
  handles both ends' bounds and shape records. Keep `emitInstantiation`
  for class-level assertions and bookkeeping only. Remove the
  `gufo-no-counterpart` note triggered solely by a declared name.
- **Source representation.** Follow the existing datatype plan. Enumerations
  and reified datatypes are OWL classes and support the ordinary object
  property. Extend the class-level Odell mapping to those bases too,
  using the same predicate choice as for a class declaration. For a
  Cardelli powertype include the base and its specializations that map
  to OWL classes. Keep class-lineage operations confined to classes.
  A literal datatype cannot supply an RDF subject for the instance link
  or an OWL class for the punned base. Omit both mappings and explain both
  losses in the literal-source diagnostic. Do not mint a phantom property.
- **Names checked with the rest.** `publicNames` (`publication/checks.ts`)
  skips `@instantiation`, because no export has minted a name for one.
  Include it, so that `namespace-member-clash` reports a minted
  `Person.instantiatesPersonBySex` that collides with another member, as it
  does for every other relation. The check is the same whichever export is
  used: the public identifier space does not depend on the format.
- **Collisions** (superseded with it). Only an ontology that emits a categorization assertion
  claims the two property IRIs. Claim both once in the plain OWL
  collision check. Compare fully expanded IRIs with the other claims.
  A class at `https://example.org/shop#categorizes` clashes with that
  exact property IRI (`owl-iri-collision`, error). A class at
  `https://example.org/other#categorizes` can coexist with it.
- **Chain eligibility.** `propertyHierarchy` currently reads emitted
  triples. Preserve the fitted gUFO superproperty edges in the shared
  eligibility calculation even when the plain renderer omits them.
  Follow superproperties and inverses transitively. Both formats must
  withhold the same chains and make the same snapshot bound decisions.
- **Datatypes.** Declare `xsd:date` and `xsd:time` as `rdfs:Datatype` when
  used. The gUFO export declares neither, since it gets `xsd:date` from gUFO.
- **Hosts.** CLI `tonto owl` with `--write`, `--out`, `--out-dir`, `--snapshot`
  and the workspace options. `tonto_owl` defined once in `tools.ts`, then
  `npm run tools:sync`. The editor command in `ontology-export.ts`, reusing
  the namespace prompt.
- **Documents.** Write `docs/owl-mapping.md` as a difference from the gUFO
  mapping. Add §11.2 to the publication specification and update
  the guide. In the same change revise naming (mapping §4), types of
  types (mapping §7), property rules (mapping §9.1), the alignment
  table (mapping §9.2), bounds (mapping §10), diagnostics (mapping §12),
  verification cases (mapping §16), snapshots (mapping §18) and shapes
  (mapping §18.1). Document the impact on existing gUFO data in the
  release notes.

### 8.1 Acceptance tests for both formats

- Update the affected gUFO golden Turtle, snapshot and shape expectations
  and diagnostic assertions in the same change. Replace expectations of
  an absent property or an unused-name note. Check that other
  `gufo-no-counterpart` diagnostics survive. Add plain OWL golden Turtle
  for the worked example in mapping §13 and both formats for
  decision 5 below.
- Compare the shared graphs in both directions over every pattern and
  corpus ontology, allowing only the differences in section 6. Exercise
  a chain withheld through an aligned superproperty. Check actual IRI
  references and imports for the gUFO namespace in plain output. Allow
  user documentation and unrelated IRIs containing the text `gufo`.
- Exercise named and unnamed Odell and Cardelli relations, both ends'
  bounds, documentation and property hierarchy. Check the minted name
  `Base.instantiatesHigher` and a `namespace-member-clash` with another
  member. Cover literal, reified and enumeration bases separately.
- For decision 5, require exact cardinality one and functionality in
  the core, an inverse minimum of one and no additional snapshot bound.
  Check both SHACL paths on populated graphs with and without explicit
  links, including a graph with only class typing. Separately, use a
  changing age-phase partition with a mutable `[1]` end. Require its
  minimum in the core and its maximum and functionality in the snapshot.
- (Superseded.) Check one pair of categorization properties across multiple packages,
  both namespace delimiters, equal local names in distinct namespaces,
  a true IRI collision and an ontology needing neither property. Verify
  that a reasoner infers `categorizes` from `partitions`.
- Test the nature predicate with undefined and empty sets on either
  side. Require consistency for a shared individual in a bare `class`
  or unrestricted `category` and an event. In plain OWL require
  inconsistency for a shared individual in a `roleMixin` or `phaseMixin`
  without an `of` clause and an event, situation or abstract individual.
  Exercise all six pairs.
- Require inconsistency for shared instances of `Agent` and `Employment`,
  inherited narrowing and disjoint multi-nature pairs. Require consistency
  for overlapping natures and successive phases in the core. A shared
  instance of event and process categories must be inconsistent in plain
  OWL and consistent with the gUFO alignment alone.
- With B importing A, require plain OWL to separate A's `kind Person`
  from B's `relator Employment`. A shared instance of A's `kind Person`
  and B's `kind Dog` must remain consistent in both formats. Cover
  imported ancestors and verify that adding an unrelated workspace
  ontology leaves both documents unchanged.
- Run `npm test` and `npm run test:gufo-conformance` against the revised
  gUFO output. Run equivalent plain OWL conformance checks with a
  plain-only catalog and no gUFO dependency. Check patterns, regressions,
  corpus imports and snapshot modules for OWL 2 DL, consistency and
  satisfiability of every named class. Check SHACL separately. Verify
  that requesting snapshots leaves each core byte-for-byte identical.

## 9. Decisions

1. **Nature disjointness: adopted.** The plain export states disjointness
   directly where nature reasoning proves it. This is a deliberate addition
   beyond the filtered gUFO graph.
2. **Export shape: A.** `tonto owl` is a second export. The same change
   updates the gUFO mapping, output, diagnostics and tests for decision 5.
3. **Models using gUFO-specific semantics: export, with information.** The
   plain export remains available and reports `owl-no-ufo-semantics` once per
   ontology, at information level: every model has stereotypes, so a warning
   would fire on every plain export. Constructs that cannot be stated are
   reported at the affected element.
4. **Categorization: none at class level** (revised). The plain OWL export
   states no `categorizes` or `partitions` assertion and declares no
   property for one. It preserves the domain vocabulary and what of the
   model OWL can express, and introduces no auxiliary vocabulary for
   higher-order relationships. The loss of explicit categorization and
   partition assertions is accepted as the loss of rigidity and sortality
   is. What follows from a categorization is kept: its instances as
   `rdf:type`, an instantiation's property and bounds, and every
   disjointness and covering a partition allows (owl-mapping.md, section 4).

   *As first decided, and implemented before the revision:* `categorizes` and
   `partitions`, in the ontology's own namespace. `partitions` is a
   sub-property of `categorizes`, so the
   distinction gUFO draws is kept, and a reasoner still finds every
   partition by asking for `categorizes`. Each ontology that categorizes has
   its own pair of properties. They are not shared across ontologies, but
   they need no published vocabulary, which section 7.6 notes the project
   does not have.
5. **Instantiations.** Both formats write an object property for each
   writable instantiation through the ordinary relation path (section 8).
   For example, consider this partition.

   ```tonto
   kind Person
   type PersonBySex
   subkind Man (instanceOf PersonBySex) specializes Person
   subkind Woman (instanceOf PersonBySex) specializes Person
   disjoint complete genset bySex {
       general Person
       specifics Man, Woman
   }
   @instantiation relation Person [1..*] -- hasSex -- [1] (const) PersonBySex
   ```

   The property `Person.hasSex` has domain `Person` and range
   `PersonBySex`. Each person belongs to exactly one sex category for
   life, and each category has at least one person. The higher end is
   `[1]`, so the gUFO export also states the class-level partition,
   `ex:PersonBySex gufo:partitions ex:Person`. The plain OWL export states
   none (decision 4, as revised).

   The property relates an *instance* of the base to the type it
   instantiates: Ana to `Woman`. That is why it is not a sub-property of
   `categorizes` or `partitions`, which relate the higher-order type to the
   base type, one level up. As a sub-property of the inverse of `partitions`,
   `Ana Person.hasSex Woman` would conclude that `Woman` partitions Ana.
   OWL 2 DL has no object property for `rdf:type`. The later
   [instantiation mapping](owl-instantiation.md) uses a value restriction
   for each known classifier to infer that Ana is a Woman.

   An unnamed writable `@instantiation` follows mapping §9.1 with the
   stem `instantiates`. Without `hasSex`, the property above
   would be `Person.instantiatesPersonBySex`. The Cardelli pattern's
   `@instantiation relation Person [1..*] -- [1..*] PersonType` gives
   `Person.instantiatesPersonType`. The language reads the source of an
   `@instantiation` as the base, so the stem needs no inverse. Like `has`,
   `changedIn` and `involves`, it is a tonto stem, not the name of a gUFO
   property.

   A writable Cardelli instantiation has a named or minted property
   and no categorization edge.

   In both formats, `Person` is rigid and the higher end is `const`.
   Under mapping §10 the core therefore states exact cardinality one
   and makes `Person.hasSex` functional. The inverse minimum is one.
   The snapshot adds no bound for this relation. The SHACL shapes
   check both directions. An existing graph that types Ana as `Woman`
   can fail the new minimum count on `Person.hasSex` even when the
   class hierarchy entails that Ana is a `Person`. Supply the explicit
   link to `Woman` for that check. Each category targeted by the inverse
   shape also needs at least one incoming link.

   The earlier hand-written plain OWL example used the original end
   without `const`. The following results apply to that version, and are
   kept as historical results: its `categorizes` and `partitions`
   declarations, since dropped, were included in the check.
   ROBOT finds it OWL 2 DL, alone and with an individual typed `Woman`
   and linked to `Woman` by
   `Person.hasSex`. HermiT finds both consistent and coherent, and infers
   `PersonBySex categorizes Person` from `partitions`. The gUFO export of the
   same example was checked too, with `Person.hasSex` added and gUFO
   imported. It is OWL 2 DL and, with the same individual, consistent and
   coherent. gUFO's disjointness of individuals and types is not violated:
   the property links an individual to a class read as an individual of
   type `PersonBySex`, which is a `gufo:Type`.
