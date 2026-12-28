# Tonto language design decisions

These records preserve the alternatives, counterexamples and reasoning
behind the proposed language extensions. They reconstruct the design
discussion through December 27, 2026, together with the technical notes.
An alternative considered in a record need never have been adopted.
The records are a rationale for the specifications, which remain
authoritative. Acceptance here concerns design. Consult the language
guide for current implementation support.

| For the rules | For the reasoning |
|---|---|
| [Relational axioms and definitions](../relational-extension.md) | [Relational notation and semantics](relational-language.md) |
| [Individuals, classifier instances and states](../instances-extension.md) | [Instances and identity](instances-and-identity.md) |
| [Classification and generalization sets](../language-design.md#classification-and-generalization-sets) | [Multi-level modeling](multi-level-modeling.md) |
| [Temporal interpretation](../temporal-integration.md#4-temporal-interpretation) | [Temporal semantics](temporal-semantics.md) |
| [State evaluation](../relational-extension.md#9-evaluating-a-state) and [entailment](../relational-extension.md#10-satisfiability-and-entailment) | [Verification](verification.md) |

[Findings across the formal experiments](../solver-studies.md#findings-across-the-techniques)
explain the decisions on enumeration and the gUFO export, and the
remaining questions about the reverse multiplicity and rigid partitioners.

The [review of structural entailments](../structural-entailments.md)
compares the roles, relations and classifications that Tonto already
determines with those that need a further axiom. It includes a case of
[elimination across generalization sets](../structural-entailments.md#when-is-only-one-classification-left)
with positive and negative tests.

## Revisions to multi-level modeling

- **Can a listed specific leave its categorizer?** [MLT-16](multi-level-modeling.md#mlt-16-essential-membership-in-a-named-categorizer)
  fixes its membership for its lifetime. [MLT-17](multi-level-modeling.md#mlt-17-rigidity-under-exhaustive-enumeration)
  explains when that makes the categorizer rigid. [VER-07](verification.md#ver-07-when-the-gufo-export-asserts-partitioning)
  gives the separate test for asserting a partition.
- **Why does VehicleModel specialize VehicleType?** Necessary inclusion
  generally fails to establish [essential refinement](multi-level-modeling.md#mlt-10-specialization-is-an-essential-refinement).
  [Canonical power types](multi-level-modeling.md#mlt-12-canonical-power-types)
  explain why T13 survives and how T10–T12 follow.
- **Can a university abolish an examination format?** The earlier
  [Alloy trace](../solver-studies.md#4-what-survives-settlement) forced
  a choice between losing the pair and retaining a former target.
  [TIME-09](temporal-semantics.md#time-09-types-are-created-and-persist)
  separates withdrawal of approval from the existence of the type.

## Three decisions that changed direction

- **Can a categorizer admit a third style?** A binary choice between
  closure and inclusion missed the interaction with multiplicity.
  Start with the [VehicleModel counterexample](multi-level-modeling.md#mlt-06-multiplicity-bounds-can-be-strengthened),
  then follow [the return to Table 3](multi-level-modeling.md#mlt-07-when-a-categorizer-is-exhaustive).
- **Does Ana still count for the theorem after she forgets it?**
  The [Cambridge property example](temporal-semantics.md#time-04-multiplicities-count-the-navigable-relation)
  explains why counting different histories at opposite ends would
  break the correspondence between navigation and multiplicity.
- **Can the diagram determine an Agent's kind?** A missing premise
  changed both [inference by elimination](instances-and-identity.md#ins-07-inference-by-elimination-needs-an-exhaustive-candidate-set)
  and the [scope of structural validation](verification.md#ver-02-general-proofs-of-necessary-coverage).

## Research questions

| Question | Case a proposed answer must explain |
|---|---|
| How would a contextual possibility identify the same individual across alternatives? | Could each current employee exist without that role? Contextual possibilities are deferred under [VER-10](verification.md#ver-10-top-level-possibility-commitments). |
| How should temporal MLT relate possible instantiation, current extensions and classifier lifetimes? | An unused car model can exist. A third mutually exclusive style under an exhaustive partition can never have an instance. See [MLT-04](multi-level-modeling.md#mlt-04-empty-now-versus-impossible-to-instantiate) and [TIME-09](temporal-semantics.md#time-09-types-are-created-and-persist). |
| Which structural and modal commitments admit useful complete checks? | A zero lower bound permits one value, yet a matching complete generalization set can make the declaration invalid. Explore how [MLT-07](multi-level-modeling.md#mlt-07-when-a-categorizer-is-exhaustive) interacts with [open-ended classification](verification.md#ver-02-general-proofs-of-necessary-coverage). |
| Should the language offer a separate way to name an extrinsic classification of abstract individuals? | A curriculum can drop a theorem. [TIME-16](temporal-semantics.md#time-16-abstract-individuals-do-not-play-roles) excludes `role` and `roleMixin`. The [association](../examples/classification/README.md#what-makes-a-theorem-featured) already answers the current question. |
| Does a second spell in a role reset a `const` end? | The end is fixed within each [continuous spell](../temporal-integration.md#multiplicity-and-a-deadline). Should a returning role holder be compared with the last values in the earlier spell? See [relational §13](../relational-extension.md#13-open-questions). |
| Can T14 be recovered for rigid partitioners? | The [dynamic counterexample](multi-level-modeling.md#mlt-14-categorizer-rigidity-and-t14) leaves open which rigidity and existence assumptions suffice. See [MLT-15](multi-level-modeling.md#mlt-15-rigid-partitioners). |
| When can a reverse minimum justify a structural check? | A [positive minimum of cars per model](../solver-studies.md#the-bound-at-the-other-end) on the broader partitioner excludes an empty model while both partitions apply. Can the checker establish that the constraints apply throughout coexistence? |
| When may orderless classifiers justify one another's introduction? | A consistent membership cycle might never reach an ontology declaration. See [MLT-08](multi-level-modeling.md#mlt-08-orderlessness-requires-structural-support). |
| Which apparent definition cycles can be eliminated soundly? | The sale has four fixed points before the endpoint and count checks. See [VER-04](verification.md#ver-04-a-solvable-endpoint-dependency-need-not-license-recursion) and the [finite comparison](../endpoint-dependencies.md#5-reproduce-the-finite-check). |

## Maintaining the record

Use the next unused ID within a topic. Keep existing IDs and heading
links stable. Each record has a status, a question with alternatives,
the decision, the reason it matters, consequences and references to
the applicable specification or investigation. Preserve the smallest
example that distinguishes the readings.

- **Accepted** records an agreed design rule.
- **Provisional** identifies a working choice and what could change it.
- **Deferred** marks a question or capability deliberately left open
  and the behavior that applies in the meantime.
- **Superseded** preserves a former decision. Link it to the replacement
  and link back from the new decision. Keep the original rationale.

When revising a rule, update its specification, examples and index
entry together. Keep open research questions separate from accepted
behavior. The topic prefixes group decisions by subject. The numbers
are local to each topic and imply no chronology.

## Decision index

### Relational language

| ID | Decision | Status |
|---|---|---|
| REL-01 | [What a definition commits the ontology to](relational-language.md#rel-01-what-a-definition-commits-the-ontology-to) | Accepted |
| REL-02 | [A relation definition binds both participants](relational-language.md#rel-02-a-relation-definition-binds-both-participants) | Accepted |
| REL-03 | [Full Tonto semantics in every host](relational-language.md#rel-03-full-tonto-semantics-in-every-host) | Accepted |
| REL-04 | [A dot can name a declaration or navigate from a type](relational-language.md#rel-04-a-dot-can-name-a-declaration-or-navigate-from-a-type) | Accepted |
| REL-05 | [Helpers have lexical scope](relational-language.md#rel-05-helpers-have-lexical-scope) | Accepted |
| REL-06 | [A ground may leave the extension open](relational-language.md#rel-06-a-ground-may-leave-the-extension-open) | Accepted |
| REL-07 | [Navigation returns sets even at multiplicity one](relational-language.md#rel-07-navigation-returns-sets-even-at-multiplicity-one) | Accepted |
| REL-08 | [Arithmetic and ordered values](relational-language.md#rel-08-arithmetic-and-ordered-values) | Accepted |
| REL-09 | [Compact bindings and repeated navigation](relational-language.md#rel-09-compact-bindings-and-repeated-navigation) | Accepted |
| REL-10 | [Typing set expressions](relational-language.md#rel-10-typing-set-expressions) | Accepted |
| REL-11 | [Positive membership tests in comprehensions](relational-language.md#rel-11-positive-membership-tests-in-comprehensions) | Accepted |
| REL-12 | [Order-independent refinement in conjunctions](relational-language.md#rel-12-order-independent-refinement-in-conjunctions) | Accepted |
| REL-13 | [Refinement through implication](relational-language.md#rel-13-refinement-through-implication) | Superseded |
| REL-14 | [Order-independent refinement in disjunctions](relational-language.md#rel-14-order-independent-refinement-in-disjunctions) | Accepted |
| REL-15 | [Composing typing guarantees](relational-language.md#rel-15-composing-typing-guarantees) | Accepted |
| REL-16 | [Symmetric refinement through implication](relational-language.md#rel-16-symmetric-refinement-through-implication) | Accepted |
| REL-17 | [Refinement through auxiliaries](relational-language.md#rel-17-refinement-through-auxiliaries) | Accepted |
| REL-18 | [Standalone attribute equations require a context](relational-language.md#rel-18-standalone-attribute-equations-require-a-context) | Accepted |
| REL-19 | [Exactly one](relational-language.md#rel-19-exactly-one) | Accepted |
| REL-20 | [Binding over a path](relational-language.md#rel-20-binding-over-a-path) | Accepted |
| REL-21 | [Biconditional formulas](relational-language.md#rel-21-biconditional-formulas) | Accepted |
| REL-22 | [Unique and acyclic](relational-language.md#rel-22-unique-and-acyclic) | Accepted |
| REL-23 | [Defining a relation through an end](relational-language.md#rel-23-defining-a-relation-through-an-end) | Accepted |
| REL-24 | [Spacing separates closure from union](relational-language.md#rel-24-spacing-separates-closure-from-union) | Accepted |
| REL-25 | [A type definition has no parameter](relational-language.md#rel-25-a-type-definition-has-no-parameter) | Accepted |
| REL-26 | [A header names the ontology](relational-language.md#rel-26-a-header-names-the-ontology) | Accepted |
| REL-27 | [Several variables and fewer parentheses](relational-language.md#rel-27-several-variables-and-fewer-parentheses) | Accepted |
| REL-28 | [A bare name in a context is a member first](relational-language.md#rel-28-a-bare-name-in-a-context-is-a-member-first) | Accepted |
| REL-29 | [An operand must be present](relational-language.md#rel-29-an-operand-must-be-present) | Accepted |
| REL-30 | [A default for an absent value](relational-language.md#rel-30-a-default-for-an-absent-value) | Accepted |
| REL-31 | [Membership and inclusion](relational-language.md#rel-31-membership-and-inclusion) | Accepted |
| REL-32 | [Standalone relation predicates go at the top level](relational-language.md#rel-32-standalone-relation-predicates-go-at-the-top-level) | Accepted |
| REL-33 | [Filters in brackets](relational-language.md#rel-33-filters-in-brackets) | Accepted |
| REL-34 | [Not in](relational-language.md#rel-34-not-in) | Accepted |
| REL-35 | [An invariant needs no name](relational-language.md#rel-35-an-invariant-needs-no-name) | Accepted |
| REL-36 | [A variable cannot take the name of a type](relational-language.md#rel-36-a-variable-cannot-take-the-name-of-a-type) | Accepted |
| REL-37 | [A multiplicity on the next line](relational-language.md#rel-37-a-multiplicity-on-the-next-line) | Accepted |
| REL-38 | [Absence satisfies an inequality](relational-language.md#rel-38-absence-satisfies-an-inequality) | Superseded |
| REL-39 | [The diagonal of a comma form](relational-language.md#rel-39-the-diagonal-of-a-comma-form) | Accepted |
| REL-40 | [Symmetric presence for equality, strict `else`, and empty inclusion](relational-language.md#rel-40-symmetric-presence-for-equality-strict-else-and-empty-inclusion) | Accepted |
| REL-41 | [Operands with nothing in common](relational-language.md#rel-41-operands-with-nothing-in-common) | Accepted |
| REL-42 | [Which of two inverses reads backwards](relational-language.md#rel-42-which-of-two-inverses-reads-backwards) | Accepted |
| REL-43 | [Axioms and states have formats of their own](relational-language.md#rel-43-axioms-and-states-have-formats-of-their-own) | Accepted |
| REL-44 | [The ontology lists the axioms checked together](relational-language.md#rel-44-the-ontology-lists-the-axioms-checked-together) | Accepted |
| REL-45 | [Parts never form a cycle](relational-language.md#rel-45-parts-never-form-a-cycle) | Accepted |
| REL-46 | [The values of a datatype carry its name](relational-language.md#rel-46-the-values-of-a-datatype-carry-its-name) | Accepted |
| REL-47 | [Which values count at the opposite end](relational-language.md#rel-47-which-values-count-at-the-opposite-end) | Accepted |
| REL-48 | [A state can say what it expects](relational-language.md#rel-48-a-state-can-say-what-it-expects) | Accepted |
| REL-49 | [An import brings the axioms along](relational-language.md#rel-49-an-import-brings-the-axioms-along) | Accepted |
| REL-50 | [A relation of any stereotype can be defined](relational-language.md#rel-50-a-relation-of-any-stereotype-can-be-defined) | Accepted |
| REL-51 | [Parts and constituents are intrinsic to the whole](relational-language.md#rel-51-parts-and-constituents-are-intrinsic-to-the-whole) | Accepted |
| REL-52 | [A state quotes an axiom that has no name](relational-language.md#rel-52-a-state-quotes-an-axiom-that-has-no-name) | Accepted |
| REL-53 | [A state writes a multiplicity with the end that has it](relational-language.md#rel-53-a-state-writes-a-multiplicity-with-the-end-that-has-it) | Accepted |
| REL-54 | [A definition begins with `definition:`](relational-language.md#rel-54-a-definition-begins-with-definition) | Accepted |
| REL-55 | [A colon binds and `in` tests](relational-language.md#rel-55-a-colon-binds-and-in-tests) | Accepted |
| REL-56 | [A check evaluates every state](relational-language.md#rel-56-a-check-evaluates-every-state) | Accepted |
| REL-57 | [An attribute declared again is the inherited one](relational-language.md#rel-57-an-attribute-declared-again-is-the-inherited-one) | Accepted |
| REL-58 | [The ontology says which attribute is unique](relational-language.md#rel-58-the-ontology-says-which-attribute-is-unique) | Accepted |
| REL-59 | [Disjoint compares two sets](relational-language.md#rel-59-disjoint-compares-two-sets) | Accepted |
| REL-60 | [A constraint is the formula of an invariant](relational-language.md#rel-60-a-constraint-is-the-formula-of-an-invariant) | Accepted |
| REL-61 | [An enumeration has exactly its own literals](relational-language.md#rel-61-an-enumeration-has-exactly-its-own-literals) | Accepted |
| REL-62 | [Literals and values are instances of the class above them](relational-language.md#rel-62-literals-and-values-are-instances-of-the-class-above-them) | Accepted |
| REL-63 | [A sum takes one number for each thing](relational-language.md#rel-63-a-sum-takes-one-number-for-each-thing) | Accepted |
| REL-64 | [What UFO says of individuals holds in every state](relational-language.md#rel-64-what-ufo-says-of-individuals-holds-in-every-state) | Accepted |

### Instances and identity

| ID | Decision | Status |
|---|---|---|
| INS-01 | [A complete state needs no clock](instances-and-identity.md#ins-01-a-complete-state-needs-no-clock) | Accepted |
| INS-02 | [Names distinguish entities within a state](instances-and-identity.md#ins-02-names-distinguish-entities-within-a-state) | Accepted |
| INS-03 | [Facts supply evidence and exact sets add obligations](instances-and-identity.md#ins-03-facts-supply-evidence-and-exact-sets-add-obligations) | Accepted |
| INS-04 | [Limits on what a state may declare](instances-and-identity.md#ins-04-limits-on-what-a-state-may-declare) | Accepted |
| INS-05 | [Identity can be required before its source is known](instances-and-identity.md#ins-05-identity-can-be-required-before-its-source-is-known) | Accepted |
| INS-06 | [Evidence for joint classification](instances-and-identity.md#ins-06-evidence-for-joint-classification) | Accepted |
| INS-07 | [Inference by elimination needs an exhaustive candidate set](instances-and-identity.md#ins-07-inference-by-elimination-needs-an-exhaustive-candidate-set) | Accepted |
| INS-08 | [Member lookup across contributions](instances-and-identity.md#ins-08-member-lookup-across-contributions) | Accepted |
| INS-09 | [A state calls an unnamed end by its type](instances-and-identity.md#ins-09-a-state-calls-an-unnamed-end-by-its-type) | Accepted |

### Multi-level modeling

| ID | Decision | Status |
|---|---|---|
| MLT-01 | [One entity can classify and be classified](multi-level-modeling.md#mlt-01-one-entity-can-classify-and-be-classified) | Accepted |
| MLT-02 | [What authorizes a new classifier](multi-level-modeling.md#mlt-02-what-authorizes-a-new-classifier) | Accepted |
| MLT-03 | [Ultimate sortals recur across levels](multi-level-modeling.md#mlt-03-ultimate-sortals-recur-across-levels) | Accepted |
| MLT-04 | [Empty now versus impossible to instantiate](multi-level-modeling.md#mlt-04-empty-now-versus-impossible-to-instantiate) | Accepted |
| MLT-05 | [Omitted modifiers still make commitments](multi-level-modeling.md#mlt-05-omitted-modifiers-still-make-commitments) | Accepted |
| MLT-06 | [Multiplicity bounds can be strengthened](multi-level-modeling.md#mlt-06-multiplicity-bounds-can-be-strengthened) | Accepted |
| MLT-07 | [When a categorizer is exhaustive](multi-level-modeling.md#mlt-07-when-a-categorizer-is-exhaustive) | Accepted |
| MLT-08 | [Orderlessness requires structural support](multi-level-modeling.md#mlt-08-orderlessness-requires-structural-support) | Deferred |
| MLT-09 | [Application criteria and type identity](multi-level-modeling.md#mlt-09-application-criteria-and-type-identity) | Accepted |
| MLT-10 | [Specialization is an essential refinement](multi-level-modeling.md#mlt-10-specialization-is-an-essential-refinement) | Accepted |
| MLT-11 | [Power types are rigid non-sortals](multi-level-modeling.md#mlt-11-power-types-are-rigid-non-sortals) | Accepted |
| MLT-12 | [Canonical power types](multi-level-modeling.md#mlt-12-canonical-power-types) | Accepted |
| MLT-13 | [Optional power types and creation](multi-level-modeling.md#mlt-13-optional-power-types-and-creation) | Accepted |
| MLT-14 | [Categorizer rigidity and T14](multi-level-modeling.md#mlt-14-categorizer-rigidity-and-t14) | Accepted |
| MLT-15 | [Rigid partitioners](multi-level-modeling.md#mlt-15-rigid-partitioners) | Deferred |
| MLT-16 | [Essential membership in a named categorizer](multi-level-modeling.md#mlt-16-essential-membership-in-a-named-categorizer) | Accepted |
| MLT-17 | [Rigidity under exhaustive enumeration](multi-level-modeling.md#mlt-17-rigidity-under-exhaustive-enumeration) | Accepted |
| MLT-18 | [When to check a classifier's identity](multi-level-modeling.md#mlt-18-when-to-check-a-classifiers-identity) | Accepted |
| MLT-19 | [Navigation by proper specialization](multi-level-modeling.md#mlt-19-navigation-by-proper-specialization) | Accepted |
| MLT-20 | [What a higher-order type classifies](multi-level-modeling.md#mlt-20-what-a-higher-order-type-classifies) | Accepted |
| MLT-21 | [Inheriting several bases](multi-level-modeling.md#mlt-21-inheriting-several-bases) | Accepted |

### Temporal semantics

| ID | Decision | Status |
|---|---|---|
| TIME-01 | [Identity persists across changes of domain membership](temporal-semantics.md#time-01-identity-persists-across-changes-of-domain-membership) | Accepted |
| TIME-02 | [A declaration does not prescribe a lifetime](temporal-semantics.md#time-02-a-declaration-does-not-prescribe-a-lifetime) | Accepted |
| TIME-03 | [Event completion establishes lasting participation](temporal-semantics.md#time-03-event-completion-establishes-lasting-participation) | Accepted |
| TIME-04 | [Multiplicities count the navigable relation](temporal-semantics.md#time-04-multiplicities-count-the-navigable-relation) | Accepted |
| TIME-05 | [A process minimum and a completion deadline differ](temporal-semantics.md#time-05-a-process-minimum-and-a-completion-deadline-differ) | Accepted |
| TIME-06 | [A classifier has a lifetime of its own](temporal-semantics.md#time-06-a-classifier-has-a-lifetime-of-its-own) | Superseded |
| TIME-07 | [A timeless entity can acquire an extrinsic classification](temporal-semantics.md#time-07-a-timeless-entity-can-acquire-an-extrinsic-classification) | Accepted |
| TIME-08 | [A retained classification can outlive its association target](temporal-semantics.md#time-08-a-retained-classification-can-outlive-its-association-target) | Superseded |
| TIME-09 | [Types are created and persist](temporal-semantics.md#time-09-types-are-created-and-persist) | Accepted |
| TIME-10 | [Which links settle](temporal-semantics.md#time-10-which-links-settle) | Accepted |
| TIME-11 | [When an event enters its types](temporal-semantics.md#time-11-when-an-event-enters-its-types) | Accepted |
| TIME-12 | [Timeless classifiers](temporal-semantics.md#time-12-timeless-classifiers) | Accepted |
| TIME-13 | [When an association end is fixed](temporal-semantics.md#time-13-when-an-association-end-is-fixed) | Accepted |
| TIME-14 | [Subsetting and persistence](temporal-semantics.md#time-14-subsetting-and-persistence) | Accepted |
| TIME-15 | [Ordinary associations between intrinsically immutable individuals](temporal-semantics.md#time-15-ordinary-associations-between-intrinsically-immutable-individuals) | Accepted |
| TIME-16 | [Abstract individuals do not play roles](temporal-semantics.md#time-16-abstract-individuals-do-not-play-roles) | Accepted |
| TIME-17 | [A value for `@end` says that something no longer exists](temporal-semantics.md#time-17-a-value-for-end-says-that-something-no-longer-exists) | Accepted |
| TIME-18 | [A completed process keeps what is past](temporal-semantics.md#time-18-a-completed-process-keeps-what-is-past) | Accepted |

### Verification

| ID | Decision | Status |
|---|---|---|
| VER-01 | [Separate the judgments a checker can make](verification.md#ver-01-separate-the-judgments-a-checker-can-make) | Accepted |
| VER-02 | [General proofs of necessary coverage](verification.md#ver-02-general-proofs-of-necessary-coverage) | Deferred |
| VER-03 | [Preserve independent evidence for definitions](verification.md#ver-03-preserve-independent-evidence-for-definitions) | Accepted |
| VER-04 | [A solvable endpoint dependency need not license recursion](verification.md#ver-04-a-solvable-endpoint-dependency-need-not-license-recursion) | Accepted |
| VER-05 | [Preserve exactness across representations](verification.md#ver-05-preserve-exactness-across-representations) | Accepted |
| VER-06 | [Keep history checking independent of the simulator](verification.md#ver-06-keep-history-checking-independent-of-the-simulator) | Accepted |
| VER-07 | [When the gUFO export asserts partitioning](verification.md#ver-07-when-the-gufo-export-asserts-partitioning) | Accepted |
| VER-08 | [Commitments, expectations and exploration](verification.md#ver-08-commitments-expectations-and-exploration) | Accepted |
| VER-09 | [Refinements preserve possibility commitments](verification.md#ver-09-refinements-preserve-possibility-commitments) | Accepted |
| VER-10 | [Top-level possibility commitments](verification.md#ver-10-top-level-possibility-commitments) | Accepted |
| VER-11 | [Conjectures belong to verification](verification.md#ver-11-conjectures-belong-to-verification) | Accepted |
| VER-12 | [Explicit possibility declarations](verification.md#ver-12-explicit-possibility-declarations) | Deferred |
| VER-13 | [Conjectures are written beside the axioms](verification.md#ver-13-conjectures-are-written-beside-the-axioms) | Accepted |
| VER-14 | [A valid state refutes a conjecture](verification.md#ver-14-a-valid-state-refutes-a-conjecture) | Accepted |
| VER-15 | [A type that the axioms leave empty is a warning](verification.md#ver-15-a-type-that-the-axioms-leave-empty-is-a-warning) | Accepted |
| VER-16 | [A prover answers proved, refuted or undecided](verification.md#ver-16-a-prover-answers-proved-refuted-or-undecided) | Accepted |
| VER-17 | [A counterexample is a state that an evaluation confirms](verification.md#ver-17-a-counterexample-is-a-state-that-an-evaluation-confirms) | Accepted |
| VER-18 | [A redundant invariant is pointed out, not reported as wrong](verification.md#ver-18-a-redundant-invariant-is-pointed-out-not-reported-as-wrong) | Accepted |
| VER-19 | [An independence claim needs a state for either side](verification.md#ver-19-an-independence-claim-needs-a-state-for-either-side) | Accepted |
| VER-20 | [A saved state is evidence for the prover](verification.md#ver-20-a-saved-state-is-evidence-for-the-prover) | Accepted |
| VER-21 | [A search for a state has a sort for each kind](verification.md#ver-21-a-search-for-a-state-has-a-sort-for-each-kind) | Accepted |
| VER-22 | [A proof and its witnesses share a scope](verification.md#ver-22-a-proof-and-its-witnesses-share-a-scope) | Accepted |
