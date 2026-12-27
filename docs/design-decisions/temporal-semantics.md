# Temporal semantics

[Decision index](README.md) · [Temporal interpretation](../temporal-integration.md#4-temporal-interpretation)

These decisions concern the meaning of a history. Simulator observations
are evidence for the cases the design must distinguish. A standalone
state remains evaluable without a history.

## TIME-01 Identity persists across changes of domain membership

**Accepted**

**Question.** Should a person disappear from the domain at death?
Should every person in a history count in every state?

**Decision.** Fix identities for a history. Evaluate classifier
extensions and typed quantifiers at the selected instant. Distinguish
identity, classification, temporal presence and inclusion in the state.

**Reason.** After Ana dies, `Ana` denotes the same singleton and
`Person(Ana)` is false. Counting her as a current person would
subject her to current obligations. Erasing her identity would break
historical references. Worse, if a variable bound to a terminated
loan became the empty set, testing its inclusion in Ana's next set of
loans would succeed even when she had returned every bicycle.

**Consequence.** A rigid classification holds whenever its bearer
exists. A resolved absent entity, an unknown name and an empty
navigation give different answers. Completed events and situations
that have ceased to obtain can remain in the state.

[Domain and scope](../temporal-integration.md#domain-and-scope-of-facts) · [Moving a binding across instants](../temporal-integration.md#5-how-a-formula-could-cross-instants)

## TIME-02 A declaration does not prescribe a lifetime

**Accepted**

**Question.** Must someone named in an ontology appear throughout a
history, or at least once? Does a contingent assertion initialize
the first state?

**Decision.** Make the identity available throughout the history.
Require rigid classifications during existence. Require an explicit
scope for contingent facts, such as an invariant, an opening
assumption or a fact at a selected instant.

**Reason.** A history of a fleet can end before Ana is born. A loan
mentioned in an account may start long after the fleet opens.
Interpreting every assertion as an invariant would keep the loan
in force indefinitely. Treating the opening population as a set of
births would invent earlier facts.

**Consequence.** The facts in a document of axioms hold in a standalone
state. A history needs additional scope information. Correcting a
recorded birth date changes the account without causing a new birth.

[Scope of facts](../temporal-integration.md#domain-and-scope-of-facts) · [Revisions](../temporal-integration.md#completeness-and-revisions)

## TIME-03 Event completion establishes lasting participation

**Accepted**

**Question.** Should an occurring participation already confer Graduate?
Should a participant's death remove the tuple?

**Decision.** Keep evidence of occurrence separate. At event
completion establish the ordinary participation tuple and retain it.
Qualify the participant at the relevant time during the event,
including its boundaries.

**Reason.** Mary can take part in the ceremony before she is a graduate.
She can also die during it. Requiring her presence at settlement would
erase a real participation. Removing the tuple later would alter the
constitution of a completed graduation and could break its minimum.

**Consequence.** After Mary's death, application and both navigations
still report the pair. The Person domain excludes Mary from Graduate.
Attendance at some point establishes neither continuous attendance
nor a quorum. Preserve evidence for defined participations too. A
later reconstruction from current persons could lose a relay runner.

[Graduation experiment](../temporal-integration.md#graduation-and-the-meaning-of-a-historical-ground) · [Settled participation](../temporal-integration.md#settled-participation) · [Historical roles](../relational-extension.md#273-historical-role)

**Follow-up.** [TIME-10](#time-10-which-links-settle) extends retention
to the other event relations. [TIME-11](#time-11-when-an-event-enters-its-types)
distinguishes occurrence evidence from event membership.

## TIME-04 Multiplicities count the navigable relation

**Accepted**

**Question.** May an end's multiplicity count a different set from the
one returned by navigation? Simulator rule D14 can count retained links
differently for the two owners.

**Decision.** Whenever a bound applies, count distinct values in the
corresponding end. Both directions project the same relation.

**Reason.** Ana learns a theorem and later forgets it. Being known by
Ana is a Cambridge property of the theorem. Its timelessness gives no
reason to retain the pair in `knows` on the theorem's side. Asking
who ever knew the theorem is a separate historical question.

**Consequence.** The pair leaves both navigations together. Death
leaves a settled graduation tuple intact under TIME-03. The ordinary
count works in both cases because the relations have different
persistence conditions.

[Bound applicability](../temporal-integration.md#when-multiplicities-apply) · [Association identity](../relational-extension.md#26-association-identity-and-navigation)

## TIME-05 A process minimum and a completion deadline differ

**Accepted**

**Question.** A wedding starts without a vow. A vow constitutes it in
the completing transition. Has a minimum of one been respected?

**Decision.** A process owner's bounds apply from the start and
throughout execution. An event owner's bounds apply from completion.
Express a deadline separately from a running minimum.

**Reason.** The example violates a running minimum but meets a deadline.
Checking only the final state misses a wedding completed without a
vow, since a history then no longer has the process. Counting any vow in the
completing step would let another wedding's vow discharge this one.

**Consequence.** A model requiring a vow only by completion must allow
zero while running. Preserve transition evidence and attribution to
the same wedding. A still-running wedding may have an outstanding
deadline. Temporal syntax and general deadline checking remain deferred.

[Four wedding cases](../temporal-integration.md#multiplicity-and-a-deadline) · [Timing by nature](../temporal-integration.md#when-multiplicities-apply)

## TIME-06 A classifier has a lifetime of its own

**Superseded** by [TIME-09](#time-09-types-are-created-and-persist).
The following records the earlier question and its assumptions.

**Question.** Should a dynamically introduced type last forever or
exist exactly while its extension is populated?

**Decision.** Its lifetime can begin before its first instance and end
after its last. Require the type to exist during the temporal presence
of its instances under that classification. Preserve the type's identity
for historical reference. No new instance may enter it after cessation.

**Reason.** Designing a car model precedes manufacture. Ending production
and destroying the last car each say something different from abolishing
the model. At another level, settled events can remain in a state
indefinitely. Requiring their classifier to remain alive for that entire
period would prevent abolishing an examination format ever used.

**Consequence.** FormatX must exist during the examination. RedAlert
must exist while its situation obtains. Later, the examination and
the situation retain their classifications even if the classifiers
cease to instantiate their own higher-order types. This revises the
simulator's A23 reading for the proposed language.

[Classifier lifetimes](../temporal-integration.md#classifier-lifetimes) · [Recursive identity](multi-level-modeling.md#mlt-03-ultimate-sortals-recur-across-levels)

## TIME-07 A timeless entity can acquire an extrinsic classification

**Accepted**

**Question.** If a theorem has no lifetime to divide, must all its
classifications be timeless?

**Decision.** Intrinsic classifications remain fixed. Extrinsic
classifications can vary with their grounds. The classifier must
exist during the corresponding membership.

**Reason.** Adding the Pythagorean theorem to a curriculum makes it
required by that curriculum. Dropping the requirement changes no
intrinsic property of the theorem. The curriculum can introduce and
later withdraw the requirement without making the theorem temporal.
The category persists even when its extension becomes empty.

**Consequence.** The choice of stereotypes and grounding checks
remains open. Broadening the set of changeable natures would also
permit intrinsic phases. Check inverse ends as well as classifiers
when revisiting the structural language.

[Curriculum example](../temporal-integration.md#extrinsic-classification-of-abstract-individuals) · [Open structural issue](../language-design.md#extrinsic-classifications-of-abstract-individuals)

**Follow-up.** [TIME-12](#time-12-timeless-classifiers) distinguishes
Theorem from the classifier introduced by the curriculum.
[TIME-16](#time-16-abstract-individuals-do-not-play-roles) excludes
two candidate stereotypes.

## TIME-08 A retained classification can outlive its association target

**Superseded** by [TIME-09](#time-09-types-are-created-and-persist).
The following records the earlier proposal.

**Question.** What should a mandatory format end count after FormatX
ceases to be an ExaminationFormat?

**Decision.** Keep the ordinary standalone association rule and the
settled membership. Defer the historical endpoint rule for this case.

**Reason.** E1 still instantiates FormatX. Filtering by the current
extension of ExaminationFormat would discard the pair. Keeping FormatX
alive solely to satisfy that filter would undo TIME-06.

**Consequence.** A proposed solution must give consistent answers for
membership, relation application, both navigations and the applicable
bound. Test an abolished alert category as well as an examination format.
Do not restore the classifier's higher-order membership implicitly.

[Revised history rule](../temporal-integration.md#classifier-lifetimes) · [Four-step Alloy trace](../solver-studies.md#4-what-survives-settlement) · [Standalone restriction](../relational-extension.md#312-instantiation-associations)

## TIME-09 Types are created and persist

**Accepted** · Supersedes [TIME-06](#time-06-a-classifier-has-a-lifetime-of-its-own)
and [TIME-08](#time-08-a-retained-classification-can-outlive-its-association-target).
See [TIME-12](#time-12-timeless-classifiers) for the exception to creation.

**Question.** When a university withdraws an examination format, must
a settled examination lose its format link? Should the association
retain a copy of the pair established at settlement?

**Decision.** A type genuinely comes into existence. It persists from
creation onward, even if it never has an instance in the actual history.
Its essential supertypes and the ultimate sortal it instantiates must
exist by its creation. Simultaneous creation is permitted. Every
instantiation requires the classifier to exist at the evaluation
instant. Allow dynamic classification at every level subject to the
applicable rigidity and persistence conditions.

**Reason.** The [earlier trace](../solver-studies.md#4-what-survives-settlement)
removed FormatX from ExaminationFormat after E1 settled. The current
endpoint restriction then lost the pair. Freezing it preserved the
count but made the association reach outside its target. Both readings
assumed the university could end the existence of FormatX. The
[dynamic version of MLT](https://github.com/nemo-ufes/mlt-ontology/blob/master/mlt_dynamicclassification.als#L11-L24)
supports changing membership across worlds. We apply that distinction
across time. FormatX remains an ExaminationFormat while
it loses a contingent classification such as ApprovedExaminationFormat.
A type can have a creation date even though its application criteria
are immutable. The first use, last use, declaration and withdrawal of
approval are all separate from its creation.

**Consequence.** Keep one instantiation relation and restrict it to the
current endpoints. E1 still has exactly one format. The question
whether that format was approved when E1 occurred needs the earlier
classification. A rule forbidding new uses after withdrawal requires
its own ground. Persistence of the type alone leaves that question
open. The rule for [settled participation](#time-03-event-completion-establishes-lasting-participation)
still applies when a person dies.

[Classifier lifetimes](../temporal-integration.md#classifier-lifetimes) · [Application criteria](multi-level-modeling.md#mlt-09-application-criteria-and-type-identity) · [Power type creation](multi-level-modeling.md#mlt-13-optional-power-types-and-creation)

## TIME-10 Which links settle

**Accepted**

**Question.** Should only participation survive an endpoint's death?

**Decision.** At completion retain the event's participation, creation,
termination, change and manifestation pairs and the parts of the whole
event. Check qualification from the relevant evidence. Historical
dependence is fixed at the dependent's origin, or at completion for an
event, and survives the loss of either endpoint. What constitutes an event
and the situation that triggered it are fixed at the event's completion.
What is present in a situation, and the event that brought the situation
about, are fixed when the situation begins to obtain.

**Reason.** Removing Mary from her birth after she dies would leave
the birth with no person. Requiring both endpoints to be present would
also rule out dependence on a parent who died before the child was born.
Compare the simulator's D3, D12, A9 and A11–A13. A situation is
individuated by what is present in it. If a drought in another region
could join a drought that already obtains, there would be another drought.

**Consequence.** The whole settles its own links. A completed leg
attributed to an occurring relay awaits that relay's completion for
its whole-end check. No earlier link is visible. Running process
participation still ends when the participant stops taking part.

[TIME-03](#time-03-event-completion-establishes-lasting-participation) · [Settlement](../temporal-integration.md#settled-participation) · [Timing of bounds](../temporal-integration.md#when-multiplicities-apply)

## TIME-11 When an event enters its types

**Accepted**

**Question.** Should an occurring relay instantiate Relay before its
legs and runners are settled?

**Decision.** An event enters its type extensions at completion.
Evaluate defined event types there. From then on check invariants,
attribute equations and change restrictions. Establish defined
participations at completion using dated endpoint evidence. Treat an
event in a standalone state as completed.

**Reason.** An occurring relay can have a finished leg. Classifying
the relay before settlement would give it a runner count of zero and
could make it acquire FourRunnerRelay later. Backdating that subtype
would put the event in an earlier extension despite its being unfinished.

**Consequence.** A later completion can establish when the relay began.
It cannot give a runner an earlier completed relay. A runner who later
dies remains among the four. Standalone checking uses the same
equivalences and endpoint checks as before.

[TIME-03](#time-03-event-completion-establishes-lasting-participation) · [Relay](../relational-extension.md#78-who-ran-in-a-relay) · [Event definitions](../temporal-integration.md#event-definitions-and-invariants) · [History equivalence](../relational-extension.md#10-satisfiability-and-entailment)

## TIME-12 Timeless classifiers

**Accepted**

**Question.** Can Theorem begin after the first instant at which a
theorem exists?

**Decision.** A type rigidly classifying abstract individuals is
timeless. For creation comparisons, timeless types precede every
creation. Their supertypes and any corresponding power types must
also be timeless.

**Reason.** The Pythagorean theorem instantiates Theorem even at the
first instant. Instantiation requires Theorem to exist. Making the
first instant a creation would confuse the start of an account with
the origin of its subject.

**Consequence.** The university can still introduce a classifier for
the theorems it requires. Provisionally treat datatypes, enumerations
and their value domains as timeless pending the datatype design.

[TIME-07](#time-07-a-timeless-entity-can-acquire-an-extrinsic-classification) · [TIME-09](#time-09-types-are-created-and-persist) · [Classifier lifetimes](../temporal-integration.md#classifier-lifetimes) · [Theorem example](../temporal-integration.md#extrinsic-classification-of-abstract-individuals)

## TIME-13 When an association end is fixed

**Accepted**

**Question.** If a concert cannot change intrinsically, must every
association end it owns be `const`?

**Decision.** Require independent grounds for inferring `const` or
`addOnly` on each end. An explicit flag constrains the result. The
nature of the owner alone supplies neither flag.

**Reason.** Completion fixes who performed in the concert. A reviewer
may be assigned later and replaced. Similarly, a university can withdraw
approval for a format while an exam keeps the format it had.

**Consequence.** Check the settling event and the direction of the
association before suggesting a repair. A settled pair persists in
both directions even when one partner can acquire further links.
For lifetime upper bounds, check retention and continuing owner
membership separately. Keep current bounds in the snapshot layer.
The treatment of subsets and the stereotypes for extrinsic
classifications remain open.

[TIME-10](#time-10-which-links-settle) · [Approval](../language-design.md#approval-and-event-ends) · [Cambridge properties](../cambridge-properties.md)

## TIME-14 Subsetting and persistence

**Accepted** · Resolves the subsetting question in [TIME-13](#time-13-when-an-association-end-is-fixed).

**Question.** Does a subset inherit `const` or `addOnly` from the
larger end, or does inclusion apply separately at each instant?

**Decision.** Check inclusion at each instant. Neither `subsets` nor
relation specialization alone propagates either flag. Retain explicit
flags and any independent grounds for persistence.

**Reason.** A committee can rotate its chair among fixed members.
Its list of former chairs grows even as its most recent former chair
is replaced.

**Consequence.** Subsetting alone warrants no repair and cannot
justify exporting the subset's tighter maximum over a lifetime.
The larger end's lifetime ceiling still bounds the subset. Equality
under `redefines` preserves a restriction for the same receiver
throughout continuous applicability. Separate spells remain open.

[End semantics](../relational-extension.md#212-specialization-inheritance-and-redefinition) · [Committee](../cambridge-properties.md#a-separate-problem-with-subsets) · [Finite check](../examples/classification/README.md#two-instants-and-three-possible-partners)

## TIME-15 Ordinary associations between intrinsically immutable individuals

**Accepted** · Refines [TIME-13](#time-13-when-an-association-end-is-fixed).

**Question.** Must the author explicitly fix an ordinary relation
between two intrinsically immutable individuals?

**Decision.** Presume the truth of the relation for that pair is fixed
unless the model supplies an external ground. Apply the default while
both individuals qualify. With an external ground, analyze what can
change in the ground and how it affects the result.

**Reason.** A theorem and a completed conference cannot change whether
the theorem was presented there. Two timeless theorems can cease to
share a syllabus because the club studying them dissolves.

**Consequence.** Test both natures. A fixed pair does not close the
set of partners. A later conference can join the theorem's history.
Analyze each direction separately and preserve explicit constraints.

[History rule](../temporal-integration.md#ordinary-associations-between-intrinsically-immutable-individuals) · [Shared syllabus](../examples/classification/README.md#what-can-change-between-two-theorems) · [End flags](../relational-extension.md#211-flags-and-subsetting-on-defined-members)

## TIME-16 Abstract individuals do not play roles

**Accepted** · Narrows the structural question in [TIME-07](#time-07-a-timeless-entity-can-acquire-an-extrinsic-classification).

**Question.** Should a theorem required by a curriculum instantiate
a `role` or a `roleMixin` on that account?

**Decision.** Neither stereotype admits abstract individuals. Keep
the existing restrictions on their natures and specializations.

**Reason.** The curriculum changes its requirements. The theorem
has no lifetime to divide into spells of playing a role.

**Consequence.** Ask which curricula require the theorem through the
association. A positive reverse minimum can establish an equivalence
without making a proposed stereotype admissible. Whether to offer
another way to name this classification remains open.

[Structural rule](../language-design.md#extrinsic-classifications-of-abstract-individuals) · [Featured theorem](../examples/classification/README.md#what-makes-a-theorem-featured)

## TIME-17 A value for `@end` says that something no longer exists

**Accepted** · Applies [TIME-01](#time-01-identity-persists-across-changes-of-domain-membership) and [TIME-04](#time-04-multiplicities-count-the-navigable-relation) to standalone states.

**Question.** A loan has a return date, and the date is marked `@end`. Is it still
one of the copy's loans? Three answers were considered.

- It exists like any other, and an author tests for the date.
- It is settled as an event is: it keeps its links, and bounds do not count it.
- It no longer exists.

**Decision.** It no longer exists. That holds of endurants. [TIME-18](#time-18-a-completed-process-keeps-what-is-past) is about processes. It is an
instance of nothing, no typed variable stands for it, and its links lapse except
those that an event or a situation settles and historical dependences. Its `const`
attributes can still be read where such a link leads to it, unless they are computed. Report a test of
an `@end` attribute of something that has to exist.

**Reason.** `@end` is defined as the time at which something ceased to exist, and
`Person(x)` implies that x exists. The first answer contradicts one of them, and a
history already contradicts it: going from no date to a date would change a
`const` attribute of something that exists. With the second answer,
`#copy.loans` counts a returned loan and the bound on `loans` does not. An event
can stay because being a race means having occurred. Being a person means
existing.

Letting types range over whatever has existed is consistent too, with a further
test for what exists now. Nearly every invariant would need that test.

**Consequence.** A standalone state can describe a race whose runner has since
died. It can no longer list ended loans as a record of the past. Model the events for
that, or use a history. A mandatory attribute can be absent for someone reached
through a past event, unless it is `const`. A planned end is an ordinary attribute.

An ontology without an `@end` attribute for people does not say that they live forever. So a proof
reckons with the death of anyone whom a past event leads to, and a state can say that someone no longer exists without a date:
`former individual Rosa: Person`. The word goes before the declaration and not before the type, since a former
player is usually somebody who is alive and no longer plays.

[What has ceased to exist](../temporal-integration.md#what-has-ceased-to-exist) · [Settled participation](../temporal-integration.md#settled-participation) · [Invariants about what is past](../relational-extension.md#invariants-about-what-is-past)

## TIME-18 A completed process keeps what is past

**Accepted** · Applies [TIME-04](#time-04-multiplicities-count-the-navigable-relation) and [TIME-10](#time-10-which-links-settle) to standalone states.

**Question.** A baking has the phases `Ongoing` and `Complete`, and its `@end` attribute has a value. If it
no longer existed, as an endurant would ([TIME-17](#time-17-a-value-for-end-says-that-something-no-longer-exists)), nothing could be in
the phase `Complete`. Is it still there, and who takes part in it?

**Decision.** It stays an instance of its types, and does not become an event. It keeps
what is past: the events that constitute it, the situation that triggered it, its historical dependences and its
`const` attributes. `@participation`, `@manifestation`, `@change` and `@characterization` of a process hold only
while it goes on, and so do the values of attributes that can change. Its own lower bounds on these
apply until then.

**Reason.** A process is constituted by events, and these remain. So there is something
that is complete, as there is no person who is dead. Two other answers were considered. If a complete
process kept its participants without being counted in bounds, `#ana.baking` would count what the
bound `[0..1]` does not. If only some of these relations lapsed, participation in a process would
have two meanings, one for the present and one for the past. The events that constitute
a process already say who took part.

**Consequence.** Phases of a process can be defined by its end. An axiom about all bakings has to test for
a value that can change, unless it is about ongoing ones. `(addOnly)` at the end of a participation
in a process claims too much, since these links end with it. That an offering of a course is carried
out by its delivery is a historical dependence of the delivery, not a manifestation, if it should last.
A simulation still removes a process upon completion.

[Completed processes](../temporal-integration.md#completed-processes) · [What has ceased to exist](../temporal-integration.md#what-has-ceased-to-exist)
