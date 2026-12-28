# When does membership imply an OWL property assertion?

**Implemented, December 28, 2026.** The shared generator of
[plain OWL](owl-mapping.md) and [gUFO-based OWL](gufo-mapping.md#71-membership-and-property-assertions)
now emits these rules. The [reasoner checks](#6-reproduction-and-limits)
exercise its output.

## Mapping

Generate a rule for each **known classifier and applicable instantiation
property**. A property assertion implies class membership. Membership
implies the property assertion when both endpoints qualify at the time
of membership. Often the declarations guarantee that, even for a phase,
an open list or an imported classifier.

Decide separately whether the higher type has any other instances and
whether two names denote different things. In the
[divisions example](examples/divisions/divisions.tonto), the 14
equivalences alone recover Vitória's form, level and country. The two
enumerations constrain additional classifiers. The three lists of
different individuals test a stronger identity assumption specific to
the example's assembled state.

| Question | Evidence to require |
|---|---|
| Does a link to T imply membership in T? | T denotes a domain classifier represented by an OWL class and an individual. The property represents the indicated instantiation relation. |
| Does T membership imply the link? | Whenever x instantiates T, x qualifies at the source and T qualifies at the target. |
| Does a list exhaust H? | A structural enumeration or an independent closure axiom valid in the scope being exported. |
| Are the listed individuals distinct? | Inequality in that scope, including the unique-name rule when exporting an assembled state. |

## 1. Compile the two directions separately

[MLT-01](design-decisions/multi-level-modeling.md#mlt-01-one-entity-can-classify-and-be-classified)
gives one instantiation relation. For an [association](relational-extension.md#312-instantiation-associations)
R from B to H, the following holds at each instant i.

```text
Rᵢ(x,T)  ⇔  Bᵢ(x) ∧ Hᵢ(T) ∧ Tᵢ(x)
```

In OWL, the same IRI can denote a class T and an individual t. Under
[OWL 2 punning](https://www.w3.org/TR/owl2-primer/#OWL_2_DL_and_OWL_2_Full)
the two interpretations are independent. Write V(R,t) for
`ObjectHasValue(R t)`. Its extension is exactly the set of subjects of
the pairs with object t under the [OWL 2 Direct Semantics, §§2.2–2.3](https://www.w3.org/TR/owl2-direct-semantics/).

**From link to membership.** Emit `V(R,t) ⊑ T`. Every witness to the
link is a witness to membership, including in the [accumulated graph](gufo-mapping.md#3-the-reading-of-time),
where each fact means it held at some time. The existing domain and
range imply B(x) and H(t). This direction needs no rigidity. Limit the
rule to named Tonto classifiers that can be represented in both roles.
Do not generate it for arbitrary RDF resources or literal datatypes.

**From membership to link.** Emit `T ⊑ V(R,t)` if the endpoints follow
at that same instant. Sufficient evidence is semantic specialization
T ≤ B (including equality) and membership of T in H throughout T's
existence. Instantiation requires T to exist. Thus the time witnessing
T(x) also witnesses the link. If both inclusions hold, emit one equivalence.

```turtle
:BrazilianMunicipality owl:equivalentClass [
    a owl:Restriction ;
    owl:onProperty :AdministrativeDivision.takesForm ;
    owl:hasValue :BrazilianMunicipality
] .

:MunicipalType owl:equivalentClass [
    a owl:Restriction ;
    owl:onProperty :DivisionType.belongsToLevel ;
    owl:hasValue :MunicipalType
] .
```

Given only `:Vitoria a :BrazilianMunicipality` as new data, the first
axiom produces the named form. The second applies to the **form**,
already a MunicipalType, and supplies its level. The existing property
chain through `isRecognizedIn` supplies Brazil. Nothing makes Vitória
an instance of MunicipalType. A link to ItalianMunicipality would entail
membership in a disjoint class, so the wrong form becomes inconsistent
without a functional property or unique names.

This is a finite compilation. It cannot quantify over future class IRIs.
There is no need to make `rdf:type` an OWL object property, to make
instantiation transitive, or to place it below `gufo:categorizes`.

## 2. Which classifiers qualify?

| Case | Consequence for a property from B to H |
|---|---|
| T is a listed specific of a set with general B and categorizer H | Emit the equivalence. [MLT-16](design-decisions/multi-level-modeling.md#mlt-16-essential-membership-in-a-named-categorizer) supplies essential membership even for a semi-rigid H. The list may be incomplete. |
| T instantiates K, and K specializes H | Inherit membership through the resolved specialization relation. If K membership is essential, so is this qualification in H. A static fact about a rigid H also suffices wherever it establishes membership throughout T's existence. |
| H is the Cardelli power type of B | Include B itself and each known specialization, including indirect ones. Keep the possibility of future specializations. |
| T qualifies through a variable phase, role or definition | Keep the link-to-membership inclusion. Require a same-time proof for the converse. A fact from one state supplies no lifetime guarantee. |
| T and U both qualify and T specializes U | Emit both rules. Each instance of T has both links. If an applicable upper bound of one and distinct identities exclude such an instance, preserve that consequence. |
| Two associations have the same ordered endpoints | Their extensions agree. Apply the rules to each property. Equivalent properties are another possible optimization, subject to OWL property hierarchy checks. |
| Only a generalization set names H | Keep the class assertions. There is no instantiation property to constrain. |
| The source has only a literal representation | Retain the existing omission and diagnostic. A literal cannot be the subject of the required object property assertion. |

The first two rows use **the membership of the classifier**, not the
rigidity of its instances. For example, Child always qualifies as an
AgeGroup even though a person ceases to be a child. The accumulated
graph can entail both links for one person. A lifetime maximum of one
would incorrectly rule this out. Keep the existing
[temporal tests for bounds and disjointness](gufo-mapping.md#3-the-reading-of-time).

### A conditional rule for one instant

For a known T whose higher membership can change, a snapshot can still
express the full equation. The condition below tests H(t) by asking
whether the universal object property reaches an individual that is
both t and an H.

```text
V(R,t) ≡ B ⊓ T ⊓ ∃owl:topObjectProperty.({t} ⊓ H)
```

The last conjunct is the whole domain if H(t) holds and empty otherwise.
Omit B when T ≤ B. The experiment uses that simplification, the reverse
inclusion and the guarded forward inclusion. HermiT accepted it in OWL
2 DL. Its cost on large ontologies remains unmeasured. Prefer the
simple equivalence when its premises hold. Use the conditional form
only for a graph of one instant unless co-occurrence is independently
guaranteed.

**Counterexample.** Move withdrawal of approval in the
[examination history](examples/settlement/examinations.json) one
position earlier. The Tonto evaluator gives the following answers with
the [approval definition](examples/settlement/examinations.axioms).

| Position | FormatX(E1) | ApprovedExaminationFormat(FormatX) | E1.approvedFormat |
|---|---|---|---|
| 2, occurring | false | true | ∅ |
| 3, completed | true | false | ∅ |
| 4, still settled | true | false | ∅ |

Across the history both memberships have a witness. They have no shared
witness. Applying the snapshot rule to the union would invent a link.
The reverse inclusion alone admits this history. Using a permanent
`FormatX` equivalence would fail even in the unapproved snapshot.

## 3. When to enumerate

There are three independent statements about a set of specifics S.

- `B ≡ ⋃ S` covers the instances of B.
- `H ⊑ ObjectOneOf(S)` excludes other classifiers from H.
- `ObjectOneOf(S) ⊑ H` says every listed classifier is an H.

The last two together permit `owl:equivalentClass` with `owl:oneOf`.
Where the mapping already asserts each listed membership, only the
upper inclusion adds information. For a history ending before a
classifier is created, an upper inclusion cannot force that classifier
to have existed. Retain the lower inclusion only where membership is
supported in the exported scope. See [TIME-02](design-decisions/temporal-semantics.md#time-02-a-declaration-does-not-prescribe-a-lifetime)
and [TIME-09](design-decisions/temporal-semantics.md#time-09-types-are-created-and-persist).

Use the [structural table](language-design.md#multiplicities-and-categorizers)
and the [closure invariant](instances-extension.md#36-closing-a-higher-order-extension).
A disjoint complete list and a matching exact-one association enumerate
the categorizer. The exact-one bound alone does not. Neither does a
`gufo:partitions` assertion. An explicit equality can close a list even
without a matching association. Reject closure where the structural
rules require openness. Never infer it from the population of a test
state, an empty class, or a scan of all currently available files.

The runner supplies a third style, Touring, with no bicycles. Road and
Mountain form the same disjoint complete set in all four Tonto checks.

| Evidence | Is Touring admitted? |
|---|---|
| No matching association | Yes |
| A matching `[1..*]` end | Yes |
| A matching `[1]` end | No, enforces the structural enumeration |
| No association and an invariant equating Style.instances to the pair | No, violates the invariant |

For example, these two triples and the RDF list close the level names
without asserting that there are three different levels.

```turtle
:AdministrativeLevel owl:equivalentClass [
    owl:oneOf ( :RegionalType :IntermediateType :MunicipalType )
] .
```

A closed set of names still permits aliases in OWL. An extra level
declared different from all three is inconsistent after enumeration.
An extra name alone remains consistent. A closed list with one member
still matters. For an independently proved empty extension use
`owl:Nothing`, since `ObjectOneOf` requires at least one member.

## 4. When to assert inequality

[INS-02](design-decisions/instances-and-identity.md#ins-02-names-distinguish-entities-within-a-state)
scopes unique names to an assembled state. The three `owl:AllDifferent` lists
belong to the test data. The generator publishes `owl:differentFrom`
for a global invariant such as `invariant: Brazil != Italy` when both
names denote entities. In particular, accepting `Brazil owl:sameAs Italy`
shows a difference from the assembled state. It does not by itself
show a defect in the mapping of an open ontology.

For an assembled state, compare resolved declarations, including those
reached through imports. Deduplicate aliases first. Apply the rule to
individuals and the individual facets of classifiers. Keep datatype
value equality separate. An OWL module of snapshot **constraints** alone
does not supply a state's population. For the open ontology require
independent evidence of inequality. Preserve the existing handling of
enumeration literals.

`owl:AllDisjointClasses` disallows shared instances. It cannot in
general establish inequality of the corresponding punned individuals.
Conversely, two different classifiers can have identical, even empty,
extensions. [OWL's identity and class axioms](https://www.w3.org/TR/owl2-direct-semantics/)
make these separate commitments.

## 5. Implementation boundaries

The [shared generator](../packages/language/src/gufo.ts) resolves each
writable property's IRI, including generated names. It indexes the
specializations visible from each ontology, including generalization
sets and the hierarchy implied by power types. It combines declared
higher membership with the essential membership of listed specifics.
Only known specializations of the base are candidates. In particular,
a state introducing a fresh classifier cannot retroactively add a rule
to a published document.

Dependencies are processed first. An importer introducing Bicycle
under Vehicle supplies both its power type membership and its links to
the imported properties. The dependency stays independent of Bicycle.
Nominal lists use resolved classifier IRIs in lexical order.

The [state schema](../packages/language/src/state/schema.ts) and the
exporter share the structural enumeration test and recognition of
direct instance-list equalities. This also handles exports without an
axiom file, reversed equalities, and a higher type with no corresponding
generalization set. More complex formulas that imply closure require
an independent proof and are outside this implementation.

The [simple property restrictions](https://www.w3.org/TR/owl2-syntax/#Global_Restrictions_on_Axioms_in_OWL_2_DL)
still apply to functionality and cardinality. A value restriction
needs neither. The checks for supporting evidence during
[RDF validation](relational-extension.md#92-built-in-navigation)
remain separate from OWL inference.

## 6. Reproduction and limits

From the repository root after building the language, run the
[Python study](examples/semantics/check_owl.py) with Node, Python 3,
Java and ROBOT on PATH, or set `ROBOT_JAR` to the ROBOT jar.

```sh
python3 docs/examples/semantics/check_owl.py
```

The runner calls the local Tonto CLI, uses a temporary workspace,
resolves gUFO 1.0.0 through the repository fixture, and checks each
graph with ROBOT's OWL 2 DL profile validator and HermiT. It reads the
generated core, imports and snapshot directly. For the snapshot it
declares FormatX in a copy of the examination ontology, since the
history introduces that classifier only at runtime. To test entailment,
add its negation and require inconsistency. Positive controls guard
against a contradictory theory. The runner also adds deliberately
unsafe alternatives to show where they give different results.

| Family | Cases per format | What the checks distinguish |
|---|---:|---|
| Divisions | 13 | Form, level and country inferences, a wrong form, closed lists, aliases, distinct names and a remaining cycle |
| Age groups | 4 | Both phase memberships over time, a required link, a closed list and an unsafe lifetime maximum |
| Bicycle styles | 2 | An explicit list without a property and the possibility of an alias |
| Imported vehicle type | 7 | Base and specialization of a power type, reverse inference, and an open extension versus premature closure |
| Examination approval | 6 | The two snapshot cases, a forced link, its reverse, separate times and unsafe unconditional inference |

**Observed results.** ROBOT 1.9.11 accepted all 64 graphs in OWL 2 DL.
HermiT gave the expected consistency verdict in every case, including
the deliberately inconsistent controls. Both formats agreed on all 32
cases. The four Tonto closure checks and the three history queries at
each of the three positions also passed.

These checks address named instantiation and identity. They leave the
seven divisions invariants and the temporal treatment of upper bounds
unchanged. A self-parent remains consistent in both generated OWL
ontologies. Use Tonto's state checks for those conditions. A finite
set of successful reasoner checks gives evidence for the examples.
The two implication arguments establish why the rules apply
beyond them.
