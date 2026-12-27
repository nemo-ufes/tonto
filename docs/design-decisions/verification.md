# Verification

[Decision index](README.md) · [State evaluation](../relational-extension.md#9-evaluating-a-state) · [Satisfiability and entailment](../relational-extension.md#10-satisfiability-and-entailment)

## VER-01 Separate the judgments a checker can make

**Accepted**

**Question.** What does passing a check establish? An early source of
confusion was that one formula can be evaluated in a state, asserted
as an invariant or proposed as a consequence of the ontology.

**Decision.** Report the scope and evidence of each judgment.

| Question | Decisive evidence |
|---|---|
| Are the declarations structurally compatible? | The declarations, their bounds and applicable structural rules |
| Does this state satisfy an invariant? | A complete interpretation, including computed extensions |
| Was an `addOnly` end preserved? | Comparable values for the same owner over the applicable interval |
| Did this process meet a deadline? | Attributed evidence up to and including the completing transition |
| Could a type have instances? | An admissible witness or a proof that none is possible |

**Reason.** A state with exactly two bike styles can satisfy the query
that enumerates them even when closing the ontology to those two styles
would violate the structural requirements. Conversely, two valid states
can jointly exhibit loss of a graduation from an `addOnly` end.

**Consequence.** Distinguish a false query, an invalid state, an
unsupported judgment and an outstanding obligation. A bounded search
with no witness settles only the search scope. A complete state does
not establish what is necessary in every alternative history.

[Interpretation and evaluation](../relational-extension.md#12-interpretation-entailment-and-evaluation) · [Temporal verification](../relational-extension.md#96-interpretations-and-time) · [MLT-07](multi-level-modeling.md#mlt-07-when-a-categorizer-is-exhaustive)

## VER-02 General proofs of necessary coverage

**Deferred**

**Question.** Can an ontology checker reject an incomplete set by
inspecting the visible ultimate sortals of its general type?

**Decision.** Keep the semantic requirement for a possible uncovered
instance. Defer general proofs that no such instance could exist.
Retain direct structural checks, including impossible overlap and
incompatible instantiation bounds.

**Reason.** In the Agent example the attempted argument assumed Person
and Organization exhausted the admissible kinds. The diagram established
only that they were listed. Another kind could be compatible through a
shared type, or a state could introduce one through a higher-order
classification. The missing premise was precisely what needed proof.

**Consequence.** Never offer `complete` as a forced repair on that
basis. Inferring one named entity's kind from an exhaustive candidate
set is a narrower task. For a declared complete set, still report an
actual uncovered instance and preserve direct reasoning about defined
specifics. Revisit the general question when a verifier can justify its
domain and permitted vocabulary extensions.

[Structural limits](../language-design.md#possibility-and-the-defaults) · [Defined specifics](../relational-extension.md#88-generalization-sets-over-defined-types) · [INS-07](instances-and-identity.md#ins-07-inference-by-elimination-needs-an-exhaustive-candidate-set)

## VER-03 Preserve independent evidence for definitions

**Accepted**

**Question.** Can ordinary closure rules run indiscriminately before
checking a definition?

**Decision.** Separate ordinary evidence, computed extensions, claims
and violations. Normalize inverses, retain provenance and compute in
dependency order. Use specialization to populate ordinary superrelations
from ordinary facts. Check an independently supplied general relation
against computed subrelations without silently repairing it.

**Reason.** Filtering Employment by the computed Worker extension
before finding workers erases their evidence. Conversely, counting
a claim of `borrows` as its own support invents a loan. A related
problem arises when the general end is defined by its complete set
of redefinitions. The sale's two position pairs support the same two
partners. A claim on the general end cannot supply a missing branch.

**Consequence.** A valid cover can compute the general relation by
union. Compare every applicable branch with the full result, including
an empty branch. A count alone can hide a mismatch. Keep details of how
the witnesses were obtained when reporting a violation.

[Evaluation order](../relational-extension.md#95-evaluation-order) · [Covering redefinitions](../relational-extension.md#213-definitions-from-covering-redefinitions) · [Datalog input distinctions](../datalog-semantics.md#2-what-the-input-commits-us-to)

## VER-04 A solvable endpoint dependency need not license recursion

**Accepted**

**Question.** If an association requires a partner at its endpoint and
Partner is defined by that same association, should the evaluator use
the least fixed point or reject every apparent cycle?

**Decision.** Allow the restricted static elimination in relational
§8.3.1. Require independent grounds for the candidate domain and
proof for each contributing path. Check the original endpoint
restrictions and reject remaining definition cycles.

**Reason.** The circular sale equations alone have four fixed points.
The least one omits the partners. In the supported example the positions
independently require each bearer and counterparty to be a partner.
Widening just the counterparty to Person can remove that proof even if
today's data happen to give the same answer.

**Consequence.** Compute membership from independent witnesses first.
Evaluate the original associations on their declared domains afterward.
Do not count provisional witness pairs. A backend may use recursion
for transitive closure without choosing a meaning for arbitrary
recursive user definitions.

[Endpoint rule](../relational-extension.md#831-resolving-an-endpoint-dependency) · [Proof and limits](../endpoint-dependencies.md) · [Four fixed points](../datalog-semantics.md#a-counterexample-with-four-fixed-points) · [Alloy and FO[·] comparison](../solver-studies.md#1-the-sale)

## VER-05 Preserve exactness across representations

**Accepted**

**Question.** Can an OWL property chain, a raw SPARQL count or an
accumulated RDF graph stand in for checking a complete Tonto state?

**Decision.** Preserve the semantics of the original expression.
Translate only what the target can express faithfully. Keep the
accumulated ontology separate from the RDF snapshot layer.

**Reason.** A chain can add an employer supported by an employment
without excluding an extra employer. Three RDF terms may denote the
same numeric value. Combining facts from different dates can produce a
path that never existed at one instant. Restoring a deceased participant's
current class to satisfy a shape can wrongly subject her to current
attribute requirements.

**Consequence.** Compare both directions of exact definitions, normalize
by value, preserve empty sets and keep dated evidence for historical
qualification. Compare backends on invalid cases as well as successful
ones. The Datalog examples investigate feasibility without selecting
a required implementation technology.

[gUFO and SPARQL](../relational-extension.md#97-what-the-gufo-export-writes) · [Deceased participant experiment](../temporal-integration.md#a-participant-who-has-died-in-the-rdf-snapshot-layer) · [Datalog correspondence](../datalog-semantics.md#6-scope-of-the-correspondence-argument)

## VER-06 Keep history checking independent of the simulator

**Accepted**

**Question.** Should replaying an accepted sequence of changes certify
that a history meets every ontology requirement?

**Decision.** Keep admission of changes, refusal, revisions and
explanations in the simulator. Use the same finite evaluator for
standalone states and for the corresponding evidence at a selected
instant. Defer temporal notation and a general history verifier.

**Reason.** A simultaneous loan replacement has no intermediate gap
or overlap. A later completion can establish an earlier occurrence
that a shorter narrative did not reveal. Replaying one change at a
time or caching by instant alone can therefore change the answer.

**Consequence.** Preserve atomic transitions and distinguish the time
of observation from the revision of the account. Recheck affected
earlier results. Start with agreement on the fleet, then use graduation
and wedding cases to test what additional evidence is needed.

[Fleet experiment](../temporal-integration.md#2-what-carries-over-directly) · [Integration plan](../temporal-integration.md#6-a-path-to-integration)

## VER-07 When the gUFO export asserts partitioning

**Accepted**

**Question.** Does a complete disjoint list with categorizer H suffice
to assert that H partitions the base B?

**Decision.** Emit `gufo:partitions` when the ontology establishes that
each B instantiates exactly one member of H, counting all members.
Otherwise emit `gufo:categorizes`. Emit just the strongest supported
predicate for the pair in that ontology.

**Reason.** A bicycle can instantiate one listed style and an unlisted
one. The listed styles still partition Bicycle. A matching `[1]` end
rules out the second classification even without a list. Conversely,
an ontology axiom exhausting H with the complete disjoint list suffices
even without an association.

**Consequence.** Preserve covering, disjointness and membership of the
listed types independently. Combine bounds on the same instantiation
relation. The default `[1]` applies only to an existing association.
The gUFO export recognizes an [enumeration invariant](../gufo-mapping.md#19-axioms)
among the ontology's axioms. A single state's population cannot justify
the stronger predicate.

[gUFO mapping](../gufo-mapping.md#6-specialization-and-generalization-sets) · [Bicycle experiment](../solver-studies.md#what-the-gufo-export-asserts)

## VER-08 Commitments, expectations and exploration

**Accepted** · Extends [VER-01](#ver-01-separate-the-judgments-a-checker-can-make).

**Question.** If an author asks whether a person can borrow two
bicycles, does a negative answer invalidate the ontology?

**Decision.** Distinguish three uses of the language.

| Use | Effect |
|---|---|
| Ontological commitments | Declarations, definitions, facts and invariants constrain what the ontology admits. Some structural rules also require possibilities. |
| Verification and validation specifications | State what should follow, what cases should be admitted or excluded, or what a supplied example should yield. A failed expectation calls for review. |
| Exploratory reasoning services | Ask for consequences, examples, explanations, redundancies or differences between versions without prescribing an answer. |

**Reason.** A maximum of one bicycle conflicts with a requirement
that borrowing two must remain possible. If that possibility was
only expected, the maximum may reveal a modeling error or an
outdated expectation. An exploratory question need imply neither.

**Consequence.** Only commitments enter the ontology. Keep the
conclusion under test out of the premises. When checking redundancy,
ask whether the other axioms suffice. Keep assumptions of a particular
test local to it. Report the scope and evidence for each result.

[VER-11](#ver-11-conjectures-belong-to-verification) names the declaration
for an expected consequence. [VER-09](#ver-09-refinements-preserve-possibility-commitments)
settles the force of a possibility.

[Investigation](../ontological-commitments.md) · [Existing possibility requirements](../language-design.md#possibility-and-the-defaults) · [Satisfiability and entailment](../relational-extension.md#10-satisfiability-and-entailment)

## VER-09 Refinements preserve possibility commitments

**Accepted** · Extends [VER-08](#ver-08-commitments-expectations-and-exploration).

**Question.** If a lending ontology requires that someone can borrow
several bicycles at once, does a witness in the original ontology
suffice when an importing ontology limits everyone to one?

**Decision.** A possibility required by the ontology is a commitment. Every
refinement must preserve it. An importing ontology must admit a witness
under the combined axioms, including any further restrictions it adds.

**Reason.** An unbounded maximum alone leaves room to impose a maximum
of one. The explicit commitment rules out that refinement. A maximum
of two can still preserve the possibility even if it excludes the
original example of someone borrowing three.

**Consequence.** Losing the last possible witness makes the refinement
inconsistent. A particular state can still have no loans. An expectation
about the base ontology alone belongs in a validation specification.
[VER-10](#ver-10-top-level-possibility-commitments) settles the initial
scope of an explicit declaration. [VER-12](#ver-12-explicit-possibility-declarations)
defers that extension.

[Refinement test](../ontological-commitments.md#the-refinement-test) · [Modal verification](../relational-extension.md#10-satisfiability-and-entailment) · [MLT-06](multi-level-modeling.md#mlt-06-multiplicity-bounds-can-be-strengthened)

## VER-10 Top-level possibility commitments

**Accepted** · Extends [VER-09](#ver-09-refinements-preserve-possibility-commitments).

**Question.** Can an author require a possibility for each instance
in a `context`, or only for a whole population?

**Decision.** When [explicit possibilities](#ver-12-explicit-possibility-declarations)
are introduced, initially allow only top-level declarations
with closed formulas. Bind all variables inside the formula. Defer
contextual possibilities.

**Reason.** One alternative where everyone borrows several bikes
answers a different question from whether each person here could
borrow several. The latter requires identifying each current person
in an alternative, which might differ from person to person.

**Consequence.** Quantifiers range over the witness population.
There is no implicit `self`. Revisit contexts when identity and
existence across alternatives are settled.

[Scope examples](../ontological-commitments.md#the-scope-of-a-possibility) · [Relational semantics](../relational-extension.md#10-satisfiability-and-entailment)

## VER-11 Conjectures belong to verification

**Accepted** · Extends [VER-08](#ver-08-commitments-expectations-and-exploration).

**Question.** Does a claim that each person borrows at most one bicycle
constrain the fleet or ask whether the fleet already entails the limit?

**Decision.** Use `invariant` to impose the condition. Its name is
optional. Use `conjecture` to state an
expected consequence. It belongs to verification. Check it against the ontology without adding
it to the premises.

**Reason.** Ana borrowing two bikes refutes the conjecture in the
original fleet. Adding the claim as an invariant would exclude that
very counterexample.

**Consequence.** A refuted conjecture leaves the ontology and its
admissible states unchanged. A state satisfying the formula alone
cannot establish entailment.

[Invariant names](relational-language.md#rel-35-an-invariant-needs-no-name) · [Fleet example](../ontological-commitments.md#an-invariant-or-a-conjecture)

## VER-12 Explicit possibility declarations

**Deferred**

**Question.** Should the current language include a declaration that
requires a witness for an arbitrary closed formula?

**Decision.** Defer `possibility` as an extension of the ontology
language. Existing structural commitments to possible instantiation,
gaps and overlaps remain in force.

**Reason.** An invariant and a conjecture suffice to distinguish
imposing a condition from testing whether it follows. Requiring a
possible witness is a separate capability. Its syntax can await
the design of axioms over histories and transitions.

**Consequence.** Keep the refinement rule of [VER-09](#ver-09-refinements-preserve-possibility-commitments)
and the initial scope of [VER-10](#ver-10-top-level-possibility-commitments)
for the deferred extension. A validation expectation adds no such
commitment.

[Deferred extension](../ontological-commitments.md#deferred-extension) · [Structural commitments](../language-design.md#possibility-and-the-defaults)

## VER-13 Conjectures are written beside the axioms

**Accepted** · Extends [VER-11](#ver-11-conjectures-belong-to-verification)
and [REL-43](relational-language.md#rel-43-axioms-and-states-have-formats-of-their-own).

**Question.** A conjecture is no commitment of the ontology. Where does an
author write it: in a format of its own, in a state, or among the axioms?

**Decision.** In a document of axioms, wherever an invariant can stand. The
word `conjecture` marks it.

**Reason.** A conjecture is about all admissible states, so none of
them is its place. It is written while the axioms are, and speaks of the same
types, contexts and auxiliaries. Its author may later impose it, which
then takes one word: `invariant` in place of `conjecture`. A further format would add
files to every ontology and separate a conjecture from what it is about.

**Consequence.** What a document of axioms contains is no longer all part of the
ontology. A checker keeps the conjectures apart as it reads them. They
constrain no state, prove no coverage or disjointness, and are absent from the
gUFO export and its shapes.

[Conjectures](../relational-extension.md#2102-conjectures) · [Fleet example](../ontological-commitments.md#an-invariant-or-a-conjecture)

## VER-14 A valid state refutes a conjecture

**Accepted** · Extends [VER-13](#ver-13-conjectures-are-written-beside-the-axioms).

**Question.** Ana borrows two bikes in a state, and a conjecture says that
nobody does. What should a tool say, and of which states?

**Decision.** Report `conjecture-refuted`, a warning, if the state has no violation.
The state remains valid. A state that violates an axiom is no counterexample.
A check evaluates every state for this, including those that
expect nothing. Give the warning at the state, and once at the conjecture, where it names
the states. An editor also gives it at a conjecture that a prover refuted.

`expect violation of oneBikeEach` records the state as a counterexample. The warning at
that state is then left out, and so is the one at the conjecture, whatever other states
say. The conjectures of an imported ontology are not read.

**Reason.** A counterexample settles the question that the author asked, so it
should be hard to miss. Whoever wrote the conjecture may never open the states. It is no error, since the ontology and the state are
both as they should be. The two readings of `expect violation of` agree on what the
author looks for: a state in which the formula is false. A second phrase
for conjectures would have to change with each change from `conjecture` to
`invariant`.

**Consequence.** A conjecture that stays after its refutation keeps its warnings, until
one of the states that refute it says that it is meant to. The other states keep theirs. To test the
conjectures of an imported ontology, write states of that ontology.

[What a state expects](../instances-extension.md#51-what-a-state-expects) · [Evaluation order](../relational-extension.md#95-evaluation-order)

## VER-15 A type that the axioms leave empty is a warning

**Accepted** · Extends [VER-01](#ver-01-separate-the-judgments-a-checker-can-make)
and [VER-09](#ver-09-refinements-preserve-possibility-commitments).

**Question.** Planets are terrestrial, gas giants or ice giants, and nothing is two of
them. An author defines an ice giant as a planet that is no gas giant. No planet
can then be terrestrial. Is that an error, and what should find it?

**Decision.** Report `type-always-empty`, a warning, at the axiom, with the
other axioms and declarations that it takes. The check reasons about one
individual, by connectives and counts. It leaves the rest to a prover or a
search for examples.

**Reason.** The finding holds for every state, so it is worth making on each
check, while the author still has the axiom in mind. Every type must be able to
have instances, which would make it an error. It is a warning because
the axioms can still be evaluated, and a state that has no
terrestrial planet satisfies them. An error would withhold the evaluation, and
with it the states that help to find what is wrong.

**Consequence.** Silence does not establish that a type can have instances.
A contradiction between two amounts, or one that involves a second individual, is
not reported.

[Types without possible instances](../relational-extension.md#101-types-without-possible-instances)

## VER-16 A prover answers proved, refuted or undecided

**Accepted** · Extends [VER-13](#ver-13-conjectures-are-written-beside-the-axioms)
and [VER-14](#ver-14-a-valid-state-refutes-a-conjecture).

**Question.** An author asks whether a conjecture follows from the axioms. A theorem
prover can say yes, say no, or run out of time, and what it is given does not say
everything that is known of dates, of amounts and of paths of any length. What may a tool
report?

**Decision.** Settle first whether the axioms contradict each other. If they do,
report that with the axioms involved, and examine no conjecture. Leave out of them what
the contradiction does not need. Do the same for each type that the axioms leave without a possible
instance. Otherwise report each conjecture as

- `proved`, with the axioms and declarations that the proof uses, or with what keeps its
  condition from being satisfied if nothing can satisfy it,
- `refuted`, if the axioms admit a finite situation in which it is false,
- `undecided`, with the reason, in every other case. That includes a situation that
  may be none ([VER-17](#ver-17-a-counterexample-is-a-state-that-an-evaluation-confirms)).

The commands name no prover in their options or answers. An editor names the one that it asks,
since whoever clicks **Prove** should know what runs.

**Reason.** The two answers are claims about every state, and an author changes axioms
because of them. A proof from part of what is known is still a proof. A
situation that satisfies part of it can violate the rest. A contradiction proves
everything, so a proof is worth nothing until it is excluded. A state is finite, so a
situation that needs infinitely many things is no counterexample.

**Consequence.** A conjecture that is plainly wrong can stay undecided, as where a
calculation needs numbers that no search tried. The answer names the reason, and a state
that shows the counterexample settles it. Another prover, or a search made for tonto, can replace
the present one without a change to what the answers mean.

[Proving a conjecture](../logic-exports.md#5-proving-a-conjecture) · [Conjectures](../relational-extension.md#2102-conjectures)

## VER-17 A counterexample is a state that an evaluation confirms

**Accepted** · Refines [VER-16](#ver-16-a-prover-answers-proved-refuted-or-undecided)

**Question.** What a search is told of numbers, days and paths is a description of them. A
situation that fits the description can still be impossible. And a prover knows that an
ontology is open: that something is an `Agent` does not make it a `Person`
or an `Organization`, though those are the only kinds of agent that the ontology
declares. When is a conjecture refuted, and by what?

**Decision.** Write the situation as a state of the ontology, and evaluate it. The
conjecture is refuted if the state satisfies every axiom and makes the conjecture false. Show
the state, without what the example does not need.

A state has to [settle the ultimate sortal](../instances-extension.md#37-identity-and-joint-classification)
of each individual, and a common subtype where its types need one. If only a situation without them
makes the conjecture false, report it as `undecided` with that reason, and not as `proved`.

**Reason.** A state can be read, corrected, saved and checked again. The word of a prover
cannot. The evaluation decides what a state means everywhere else, so an answer that
disagreed with it would be wrong for the author.

An ontology that imports this one can declare another kind of agent. A proof that relied on
there being none would fail there, though nothing in this ontology changed. A `complete`
generalization set is how an author says that there are no others, and with
it the conjecture is proved.

**Consequence.** Every refuted conjecture comes with a test that later checks repeat. The
report of a missing kind can surprise an author who takes the ontology for closed. It
points to the declaration that is missing, if one is.

[Proving a conjecture](../logic-exports.md#5-proving-a-conjecture)

## VER-18 A redundant invariant is pointed out, not reported as wrong

**Accepted** · Extends [VER-16](#ver-16-a-prover-answers-proved-refuted-or-undecided)

**Question.** An invariant can follow from other axioms, or from the declarations. It excludes
nothing, yet a reader takes it for a rule of its own, and whoever changes the others has it to
change too. What does a tool say about it?

**Decision.** Say so with the axioms and declarations that it follows from, none of which is
superfluous. A check finds what follows for one individual without calculating, as it does for a
[type without instances](#ver-15-a-type-that-the-axioms-leave-empty-is-a-warning), and gives the hint
`invariant-redundant`. The rest takes a prover, and is said only on request. An editor shows it as a hint too, and nothing twice. Offer first to turn the invariant into a
[conjecture](#ver-13-conjectures-are-written-beside-the-axioms), and then to remove it. If
several are redundant, say which can go together.

Do not list an invariant that follows only because one of its types can have no instance. Where the
search ends without an answer, say that it is undecided, and never that the invariant is needed. A state that breaks
the invariant and nothing else shows that it is, whether a prover found that state or [somebody saved it](#ver-20-a-saved-state-is-evidence-for-the-prover).

**Reason.** Stating a consequence can be deliberate, so a warning would be wrong as often as right. A
conjecture says the same without the claim to constrain, and a check of it fails if a
later change of the axioms takes the consequence away. Of two invariants that say the same, each
follows from the other, so a list of what is redundant is not a list of what can be removed.

**Consequence.** Redundancy depends on all the axioms together. Leaving a file out of the list
in the ontology header can make an invariant necessary that was not.

[Invariants that say nothing new](../relational-extension.md#102-invariants-that-say-nothing-new) · [With a prover](../logic-exports.md#52-invariants-that-say-nothing-new)

## VER-19 An independence claim needs a state for either side

**Accepted** · Extends [VER-13](#ver-13-conjectures-are-written-beside-the-axioms),
[VER-16](#ver-16-a-prover-answers-proved-refuted-or-undecided)
and [VER-17](#ver-17-a-counterexample-is-a-state-that-an-evaluation-confirms)

**Question.** An author leaves open on purpose whether a person can have several bikes. An axiom
that is added later can settle this unnoticed. How does the author write down that it is open,
and what shows that it is?

**Decision.** Write `independence severalBikes: some p: Person | #p.bikes > 1` beside the axioms, where a
conjecture could stand. It claims that the axioms admit a state in which the whole formula is true, and
one in which it is false. It is no axiom. Report it as

- `independent`, with both states, each confirmed by an evaluation,
- `refuted`, shown as *not independent*, if the axioms settle the formula. Say which way, and
  from which axioms and declarations. This takes the knowledge that the axioms are consistent.
  Offer the conjecture that says what is right: the formula if it is always true, and what denies it
  if it is always false,
- `undecided`, with the state that was found, if there is one, in every other case.

Do not report such a claim for a single state. Once a prover has found it not independent, an editor gives it a
warning that links to what settles it, until an edit makes that uncertain. Refuse `expect violation of severalBikes`, which would say
that one state refutes it.

Deny the whole formula, and not what it says of each instance. A state in which nothing satisfies the
condition of a formula counts, but look first for one in which something does, and say so if there is none.

**Reason.** Two conjectures, one of the formula and one of its negation, would say the same if both are refuted.
But `refuted` reads as a mistake there, and nothing would connect the two. The word `independence` is the usual one
in logic for a formula that neither follows from the axioms nor contradicts them. A modifier, as in
`independent conjecture`, would call something a conjecture that is not believed to follow.

Whether the claim is wrong or an axiom is, only the author can say. So the conjecture is offered,
and nothing replaces the claim unasked. As a conjecture, what was found stays written down, and every later check tests it.

From axioms that contradict each other both the formula and its negation follow. That says nothing
about the formula, so the contradiction is what to report.

There is no form that takes an existing invariant and leaves it out of the axioms, to ask whether it is
independent of the others. [VER-18](#ver-18-a-redundant-invariant-is-pointed-out-not-reported-as-wrong) answers that.

The claim says what the axioms should leave open, and they do not. One of them is therefore wrong, unlike a
[redundant invariant](#ver-18-a-redundant-invariant-is-pointed-out-not-reported-as-wrong), which may be meant.

**Consequence.** An axiom that settles something left open is noticed the next time a prover is asked, and not
by a check. The two states can be saved beside the axioms. Every later check then tests that both are still possible.

[Independence claims](../relational-extension.md#2103-independence-claims) · [With a prover](../logic-exports.md#54-independence-claims)

## VER-20 A saved state is evidence for the prover

**Accepted** · Extends [VER-16](#ver-16-a-prover-answers-proved-refuted-or-undecided)
and [VER-17](#ver-17-a-counterexample-is-a-state-that-an-evaluation-confirms)

**Question.** `tonto prove` cannot tell whether every group is commutative. The state beside the axioms has a group that is
not. May the answer use it, and what if the state is wrong?

**Decision.** Evaluate the saved states of the ontology before a prover is asked. One that satisfies the axioms as they are now settles
what it shows: that the axioms are consistent, that a type, a relation or an attribute is possible, that a conjecture is
false, and a side of an independence claim. One that breaks a single invariant, expects that, and satisfies everything else
settles that this invariant does not follow from the others. Name the file. Ask the prover only the rest.

Give a saved state no more trust than a situation that the prover found. One that has any error is no evidence, and
one that breaks an axiom is none of anything else, even if it says which. Name those that should satisfy the axioms and do not.

If a proof and a state disagree in the [same scope](#ver-22-a-proof-and-its-witnesses-share-a-scope),
report both and take no side.

Do not judge whether a state is true of its subject. If one that is evidence expects nothing, say so.

**Reason.** A state that satisfies the axioms and makes a conjecture false refutes it, whoever found it. The authors of a
state often know a situation that a search does not reach, as a group with 6 elements and 36 compositions.

An unrealistic state gives no wrong answer. It shows that the axioms admit it, which is what was asked. That it should be
impossible is worth knowing too, and only its author can tell. So the answer names the file.

The evaluation of a state and a proof go through different parts of Tonto. A disagreement between them can only be a defect in one of
the two or in the prover, and to hide it behind either answer would keep it from being found.

**Consequence.** A state counts twice: as a test of the axioms, and as an answer about them. `tonto prove` can give
another answer after a state is added, but only in place of `undecided`.

[What saved states settle](../logic-exports.md#55-what-saved-states-settle)

## VER-21 A search for a state has a sort for each kind

**Accepted** · Extends [VER-16](#ver-16-a-prover-answers-proved-refuted-or-undecided)
and [VER-17](#ver-17-a-counterexample-is-a-state-that-an-evaluation-confirms)

**Question.** A prover gets one sort for all things, and a predicate for each type. A search for a finite model then tries every
relation with every pair of things. It found no example of an agreement between two persons in 45 seconds. Nothing is of two
ultimate sortals, so each could have a sort of its own. What becomes of the types that several of them specialize?

**Decision.** Give each ultimate sortal a sort in the search for a state, and leave the problem for a proof as it is.

A type that is no sortal gets no sort. Every type stays a predicate, with a copy for each kind that its instances can have. What
an axiom says of all things is said of the things of each kind in turn, and what is false of a kind is left out.

Take the kinds that a type can have from the rules that the check of a state has already: which types exclude each other, and
which two need a common subtype. Do not derive them from who specializes what alone.

Use one sort where the text would repeat too much, where types are among the things, and for the last search, which admits
individuals of a kind that no ontology declares yet.

Read what is found as a situation with one sort, and evaluate it as before. That the search finds nothing proves nothing.

**Reason.** With sorts, the same example takes a few hundredths of a second. In an ontology with 40 kinds under 25
categories, every type and relation turned out to be possible in the time in which one sort left more than 100 of them undecided.

A sort for each group of kinds that share a category would avoid the copies. With multiple inheritance most
kinds end up in one group, and nothing is gained. In 26 ontologies the copies made the problem one and a half times
as long.

A proof holds for the ontologies that import this one, and these can declare further kinds. A problem with a sort for each kind
says that there are no others.

**Consequence.** If a type is wrongly taken to have no instance of some kind, the search misses states. It still
finds none that breaks an axiom, since the text says the same of every state that it admits.

[How `tonto prove` looks for a state](../logic-exports.md#5-proving-a-conjecture)

## VER-22 A proof and its witnesses share a scope

**Accepted** · Extends [VER-20](#ver-20-a-saved-state-is-evidence-for-the-prover).

**Question.** How can the prover establish that every runner is a current
person when the evaluator finds a runner who has died?

**Decision.** Use one semantics for formulas. Identify the assumptions
under which the question is asked. Check witnesses and reuse results
only under compatible assumptions. Implement this first for the
[standalone prover](../logic-exports.md#preparing-the-standalone-prover).
Representing initial conditions and permitted steps in the solver belongs
to the separate [temporal extension](../logic-exports.md#temporal-proof-and-search).

**Reason.** In the [relay experiment](../logic-exports.md#regression-cases-for-related-states), the
standalone theory requires every runner to be in the supplied population
of persons. The history supplies evidence of earlier qualification.
Applying the standalone conclusion to the history would rule out the
death of a runner.

**Consequence.** A history can refute a general claim even when the
standalone restriction proves it. A pair that violates an induction step
can start in an unreachable state. Preserve the evidence that distinguishes
these judgments in proofs, counterexamples and caches. See
[scope of a proof](../logic-exports.md#scope-of-a-proof).
