# From a Tonto state to a history

**Temporal semantics for the proposed extensions · December 2026**

[Temporal design decisions](design-decisions/temporal-semantics.md) · [Verification decisions](design-decisions/verification.md)

The [instances proposal](instances-extension.md) and the
[relational proposal](relational-extension.md) can supply the language
for asking what holds at one instant of a history. Keep a standalone
state evaluable without a clock. Give a history a way to supply the same
evaluator with identities, a signature and facts at a chosen instant,
plus evidence for facts about the past.

The key distinction concerns **what a relation means at an instant**.
At a graduation, Mary can be a participant before she is a graduate.
After her death she still counts among those who graduated. A single
list of pairs read as current facts cannot answer all three questions.

The [temporal interpretation](#4-temporal-interpretation) gives the
decisions for Tonto. Sections 1–3 use observations from the simulator
to motivate them. Section 5 proposes a first extension for constraints
on two states. Its syntax is illustrative. The experimental evaluator
checks standalone states and [selected positions in a simulator
history](examples/relay/README.md). Temporal operators, a narrative
language and a general history verifier are deferred.

The comparison used Tonto at `0b96ec8` and the working tree of
`tonto-simulator` at `7ad5145`, including its local design drafts.
The simulator uses Tonto at `cda8939`. Its behavior below was checked
with that dependency. The RDF checks used this repository. Neither
Tonto proposal is implemented yet.

## 1. What the terms mean

| Term | Use across the two projects |
|---|---|
| **State** | In Tonto, a proposed finite, complete interpretation in a given scope. It can violate an axiom. In the simulator, what holds at an instant of a particular history. It can have unmet requirements. Supplying the latter for complete validation requires specifying the scope and evidence. |
| **Instant**, **position**, **date** | Instant 0 precedes the first step. Step k leads from instant k−1 to k. Position orders instants. A step's optional date may even go backward. Tonto's `date`, `time` and `datetime` are values. Two steps on the same date can have different effects. |
| **Narrative**, **step** | A narrative supplies putative changes. Changes in one step are simultaneous. The order in which the author lists them has no significance. |
| **History**, **transition** | Playing out a narrative under a model's signature gives states alternating with transitions. A transition contains the changes effected, both admitted and entailed. A difference between states loses information such as which process brought a change about. |
| **Record**, **revision** | The record explains outcomes, including refused changes. A correction revises the narrative. Ask what held **at** an instant **as of** a revision. Correcting a birth date introduces no change: the person's life. |
| **Signature** | The available classifiers, specializations, relations, attributes, generalization sets and cross-level structure. A history can extend it. A created classifier persists. A timeless classifier is always available. |

Reserve *moment* for the UFO sense of an aspect, *world* for a possible
world, and *snapshot* for the RDF layer. A Tonto `state` declaration
introduces no situation individual. Likewise, `@temporal` says why an
event is part of another event. It supplies no operator over instants.

The simulator distinguishes membership in the state from temporal
presence (D11). These are the cases for a fixed history.

| Individual | When included in the state | Status |
|---|---|---|
| Endurant | From creation until termination, excluding termination | Mutable |
| Process | From beginning until completion, excluding completion | Mutable while running |
| Event | From beginning onward in the simulator's history | Occurring until completion, settled from completion |
| Situation | From when it first obtains onward | Settled even while it obtains. It can cease to obtain and remain in the state. |
| Abstract individual | At every instant | Timeless |

A standalone state differs for processes. A
[completed process](#completed-processes) stays in it.

In Tonto, only a **completed** event belongs to its type extensions.
The simulator can supply earlier evidence of occurrence (§4).

Links have their own statuses — present, occurring, settled or timeless.
A settled link can outlast an endpoint. A situation's obtaining interval
and a person's membership in a role both require information beyond the
identity of the named entity.

## 2. What carries over directly

Take the [fleet example](instances-extension.md#1-a-fleet-and-one-of-its-states).
Ana borrows bike17 through L1. For a second loan L2 involving the same
person and bicycle, the simulator produced the following results.
The probe used the structural subset with Person, Bicycle, Loan, the
two mediations and the material relation. The last column is the
prediction of the proposed `definition: Borrower iff some loans`.

| Change after L1 | Active loans after each step | Number of `borrows(Ana, bike17)` pairs | Borrower |
|---|---|---|---|
| End L1 and start L2 together, in either order | L2 | 1 | Yes throughout |
| End L1, then start L2 in a later step | None, then L2 | 0, then 1 | No, then yes |
| Start L2 while L1 continues | L1 and L2 | 1 | Yes, with a violation of bike17's loan bound |

Each loan must itself mediate both parties. The two loans remain
distinct witnesses even when they yield the same ordered pair. In the
third case the engine admitted the changes and reported
`multiplicity-above` on bike17. A checker using only the material
relation would miss it. Conversely, examining an intermediate order of
changes in the first case could invent a gap or an overlap.

Keep the [state evaluation order](instances-extension.md#5-evaluating-a-state).
Resolve identities, normalize ordinary facts, compute definitions in
dependency order, then check claims, endpoints, bounds and invariants.
Preserve the evidence for each result. In particular, a claim that Ana
is a Borrower cannot keep her in that defined class after the last
loan ends. An independent assertion of an ordinary role in the
simulator can survive its last mediation and leave an unmet requirement
(A7). An expectation that a role should follow supplies no evidence.

## 3. What the history must supply

### Graduation and the meaning of a historical ground

I played out a birth, the start of a ceremony, speeches, completion and
Mary's death against the simulator's university example. The completion
step names the earlier beginning and links Mary to the graduation.
The full run had no refusals or unmet requirements.

| Instant | Graduation G1 in the simulator | Simulator participation | Mary in the state | Graduate |
|---|---|---|---|---|
| 1 | Absent | Absent | Yes | No |
| 2 and 3 | Occurring | Occurring | Yes | No |
| 4 | Settled | Settled | Yes | Yes |
| 5 | Settled | Settled | No | Outside the current Person extension |

Playing out just the first three steps produced no graduation at
instant 3. The longer narrative establishes an earlier occurrence.
In both accounts `Graduation.instances` excludes G1 at instant 3.
Cache a result by history and instant, and invalidate affected earlier
results when a later step supplies such evidence (P5).

An event participation says someone took part at some time during the
event, including its boundaries. It cannot establish continuous attendance
or a quorum. In a second run Mary died during the ceremony. The engine
still counted her as a participant at settlement. A check requiring
her presence at completion would reject this history.

The [historical role elaboration](relational-extension.md#273-historical-role)
gives `definition: Graduate iff some graduations`. Applying
it to all visible simulator links would confer Graduate at instant 2.
Tonto keeps evidence of occurrence separate. The ordinary participation
tuple first enters the relation at instant 4 and persists at instant 5.
See [settled participation](#settled-participation) for the queries.

### A participant who has died in the RDF snapshot layer

Simulator question 2 in `docs/TONTO.md` asks whether the generated
shapes accept this case. I tested the [gUFO export](gufo-mapping.md)
and the [plain OWL export](owl-mapping.md) with `snapshot` enabled.
Both gave the same results in pySHACL with their respective ontology
as the extra ontology graph.

The test used the graduation declarations from relational §2.7.3,
with `kind Person { name: string }` and `event Graduation`. In all
cases the data includes a Graduation. The only participant is Mary.

| Data about Mary | Without inference | With RDFS inference |
|---|---|---|
| Person, name and participation | Pass | Pass |
| Participation alone | Fails the participant class check | The property domain infers Person. The required name is missing. |
| No remaining triples | Fails the graduation minimum | Fails the graduation minimum |

Retaining an old name and class could satisfy this small example while
also putting Mary back among the people subject to current constraints.
Keep the dated evidence of participation and endpoint qualification
available to a history checker. Define separately how an RDF graph
would carry that evidence before treating the generated shapes as a
test of temporal conformance.

### Multiplicity and a deadline

[Run the two weddings](examples/wedding/README.md) to compare a
running minimum with a requirement due at completion.

For each end, separate four questions.

1. **When does the bound apply to its owner?** Read the bound from
   the opposite end. A running process is bound from its first instant.
   An occurring event's own bounds apply only once it settles.
2. **Which witnesses count?** In Tonto, whenever a bound applies, count
   the distinct values of the navigable end, including specializations.
   The simulator's D14 instead counts per owner. When Ana forgets a
   theorem, D14 can still count her for the theorem. In Tonto the pair
   leaves `knows` in both directions. Whether Ana ever knew the theorem
   is a separate historical question.
3. **When must a witness have qualified?** A current participant in a
   process must qualify while participating. An event participant
   qualifies at the relevant time during the event.
4. **What changes are permitted?** Compare the applicable extensions
   for equality under `const` and inclusion under `addOnly`, including
   computed extensions. Losing the last ground for a derived pair can
   remove it without any explicit unlink. A role's `const` end is fixed
   for a continuous spell in that role. D14 currently counts retained
   event links across spells. Whether a second spell resets such a
   bound remains open.

I repeated the simulator's wedding experiment and added a second
wedding. The fixture requires at least one Vow to constitute a Wedding.
The first step starts W with both people. The second completes W.

| Vow | Unmet minimum for W while running | Unmet minimum for W after completion | Proposed deadline for W |
|---|---|---|---|
| In W's first step | No | No | Met |
| In W's completing step | Yes | No | Met |
| Never | Yes | No | Missed |
| Only in another wedding completing in the same step | Yes | No | Missed |

At completion W has left the state. Its running minimum no longer
applies. The engine still entails the constitution link for a final
vow. To require a vow **by completion**, allow zero while running and
require, for each completion of W, a vow that constituted that same W
during its execution, including the completing transition. An open
wedding can still fulfill this obligation. Checking the last state
alone misses a vowless completion. Checking every running state with a
minimum of one rejects the final vow case.

## 4. Temporal interpretation

### What an axiom says in a history

Use the ordinary expression language at a selected state. In the simulator
a position selects an instant. In [related states](related-states.md#time-and-participation)
a state can also hold throughout an interval. Its facts and the results of
ordinary formulas must hold throughout that interval. The account can leave
gaps between states. Checking the supplied states establishes nothing about
an unobserved intermediate population.

| Statement | At a selected state | Across a history |
|---|---|---|
| Definition | Determine the extension or value under the timing rules below | Preserve results that have settled |
| Invariant | Require the formula for every applicable receiver, or once for a top-level formula | Check at every applicable state |
| Conjecture | Test the formula without assuming it | One failure on an admissible history refutes a claim about all such histories |
| Independence | A valid observation can witness one truth value | Require both truth values within the scope of the question |

Two positions of one admissible history can witness independence of a
state formula. They need not be on different branches. A formula about
a whole history instead needs a history for each answer. Neither a
conjecture nor an independence claim restricts the admissible histories.

Keep four questions separate.

1. Does the population satisfy its state constraints, given the relevant
   evidence of earlier facts?
2. Is the step from its predecessor permitted?
3. Does the supplied branch satisfy its opening conditions, every state
   and step, and all obligations due by its end?
4. Can this population occur in *some* admissible history starting from
   the prescribed initial conditions?

For example, either borrower of L1 in [the fleet](related-states.md#1-the-notation-at-a-glance)
can occur in a valid standalone state. Changing the borrower of that same
loan violates the step rule. A valid history reaching a population answers
the fourth question positively. One failed attempt to reach it does not
settle the question. See [proof scope](logic-exports.md#scope-of-a-proof).

### Domain and scope of facts

**Keep identity independent of spelling and presence.** Two declarations
of `Bo` in standalone states establish no identity across them. A history
must supply stable identities for entities and distinguish successive
occurrences of the same link. A variable bound to Mary must still denote
her when a formula moves to another instant. Evaluate `Person.instances`
in the selected state. Provide a separate way to range over the history's
domain when asking about everyone who ever participated. Keep
classification, presence, obtaining and inclusion in the state distinct.

For a fixed history use one domain of identities. At each instant t,
ordinary typed quantifiers range over the extension at t. A binding
`x: E` ranges over the values of `E` at t, which can include a settled
participant who is no longer present. Use the
inclusion rules in §1 for endurants, processes, situations and
abstract individuals. Distinguish a known occurrence from a completed
event. Until completion an event belongs to **none** of its type
extensions, including those of supertypes. Keep the evidence of its
beginning and progress separately. A resolved name or bound variable still denotes
a singleton when the entity is absent. An unresolved name is an error.
For example, if Mary is a person during her life, the following hold.

| Expression | Before birth | During life | After death |
|---|---|---|---|
| `Mary` | `{Mary}` | `{Mary}` | `{Mary}` |
| `Person(Mary)` | False | True | False |
| `Mary in Person.instances` | False | True | False |
| `Person in Mary.types` | False | True | False |

Rigidity preserves the classification whenever its bearer exists.
For an event this commitment starts at completion. Learning when it
began leaves the earlier type extensions unchanged.
Death ends Mary's presence. It is no counterexample to the rigidity
of Person or the persistence of a historical role during life.

**Give ontology facts an explicit scope in a history.** The fleet
ontology names Ana. Requiring every state to include Ana would make
it impossible to consider a time before her birth or after her death.
Treat her identity as available throughout the history and require
her rigid classification whenever she is present. The declaration
alone requires no instant of presence within the history. For a contingent
fact such as a loan, require the author to distinguish a condition on
every applicable state from an opening assumption or a dated fact.
In a standalone state, a fact from a
[document of axioms](relational-extension.md#252-documents-of-axioms) holds
as it stands. An opening population may have an unknown past. Its first
appearance in the account supplies no birth date. If a contingent
assertion has no temporal scope, require one before interpreting it
in a history. Never silently make it an initial fact or an invariant.

Use the existing formats to distinguish the following commitments.

| Commitment | How to express it |
|---|---|
| A name and a rigid classification during existence | Declare `individual Ana: Person` in the axioms |
| Presence in the opening population | Include the individual in the opening state |
| Presence in every state | Require `invariant: Person(Ana)` for the named person. See the [prover regression case](logic-exports.md#regression-cases-for-related-states). |
| A general condition during existence | For a named loan, require `invariant: Loan(L1) implies L1.borrower = Ana` |
| A particular borrower at the outset | Give the loan and borrower in the opening `.state` description |
| A fact at a later observation | Give it in that state, subject to the usual inheritance and change rules |

An opening state written with `of` includes the individuals supplied by its
standalone interpretation. A host supplying a history with a different
opening population must give that population explicitly. In neither case
does an ontology name force presence at every later position.

A conditional invariant allows the loan to be absent. While it exists,
the invariant requires that borrower even if the member otherwise allows
change. An initial assignment alone makes no such commitment. Keep this
distinction for imported facts too. No new spelling for a dated assertion
in an axiom document is required for related states.

### Settled participation

[Run the family and glass examples](examples/settlement/README.md)
to compare earlier qualification with qualification during an event.

At event completion, establish the participation tuple using evidence
that the participant qualified at a relevant time during the event,
including either boundary. Preserve it after the participant leaves the
state. Check the endpoint against that evidence even for a participation
computed by a definition. For example, retain the runners of a settled
[relay](relational-extension.md#78-who-ran-in-a-relay) when the current
Person extension later shrinks.

Use one relation for application and both navigations. In the example
below `graduates` names the inverse end on graduation G1.

| Expression | While G1 occurs | At completion with Mary alive | After Mary's death |
|---|---|---|---|
| `graduatedIn(Mary, G1)` | False | True | True |
| `G1 in Mary.graduations` | False | True | True |
| `Mary in G1.graduates` | False | True | True |
| `Graduate(Mary)` | False | True | False |

The set of participants is fixed at completion. Omitting the link to Mary
in a later population leaves it in the relation. Repeating the same link
has no further effect. If Rosa was present but did not graduate in G1,
a later `Rosa in G1.graduates` gives `late-settled-link`. The same rule
applies to `G1 in Rosa.graduations`. See the [worked case](related-states.md#54-marys-graduation).

Assume G1 is Mary's only graduation. The final row restricts candidates
to current persons. Mary still counts for G1's bound after death.
Never reintroduce her into `Person.instances` to satisfy an endpoint
check. If evidence of past qualification is unavailable, identify the
missing evidence. The RDF snapshot alone may be insufficient (§3).

**Other relations fixed by the event or situation.** Mary dies long after her
[birth](relational-extension.md#273-historical-role). The Birth still
has exactly one person. Apply the same settlement rule to each relation
below. The pair enters the ordinary relation at completion of the
indicated event and stays in both directions. Use dated evidence for
the other endpoint, including the relevant side of a transition.

| Relation | What settles the pair | Evidence for the other endpoint |
|---|---|---|
| `@participation` in an event | Event participated in | Qualified during the event, including either boundary |
| `@creation` | Creating event | Qualified upon creation |
| `@termination` | Terminating event | Qualified just before termination, even if absent in the resulting state |
| `@change`, `@manifestation` | Event of change or manifestation | Qualified at the change or when the aspect manifested |
| Event parthood (`@structural`, `@temporal`, `@participational`) | Whole event | The part qualifies and has settled by the whole's completion |
| `@constitution` between events | Constituted event | The constituent qualifies and has settled by the completion of what it constitutes |
| `@triggering` of an event | Triggered event | The situation obtained by then, even if it has ended since |
| `@bringingAbout` | The situation begins to obtain | The event has settled by then |
| `@presence` | The situation begins to obtain | Present when it begins |

The first leg can finish before the relay. Who ran that leg is then
fixed. The relay names its legs only when the relay finishes.
Resolve an inverse to the same pair and use the same settling event.
Participation in a process holds only while the
participant takes part, and ends with the process at the latest. An ordinary association to an event gains no
retention simply because one endpoint is an event. The situation that
triggers a process is fixed when the process begins.

**Historical dependence.** A child can depend historically on a parent
who died before the child's birth. Require evidence that the dependee
qualified earlier. Fix `@historicalDependence` at the dependent's
origin (creation, process beginning or first obtaining), or at completion
for a dependent event. Retain the pair after either endpoint leaves,
including through a declared inverse. New dependents can accrue to the
same dependee. A correction of the original evidence revises the history.
See [TIME-10](design-decisions/temporal-semantics.md#time-10-which-links-settle).

### What has ceased to exist

**Status:** accepted ([TIME-17](design-decisions/temporal-semantics.md#time-17-a-value-for-end-says-that-something-no-longer-exists)).
Standalone states, the provers and the exports of axioms apply these rules to endurants. The history of a
simulation says itself what exists, and dates in it are not consulted.

```tonto
kind Person {
    weight: number
    @begin birthDate: const date
    @end deathDate: const date [0..1]
}
kind Copy
relator Loan {
    @end returnedOn: const date [0..1]
    @mediation (loans) [0..1] -- [1] (const copy) Copy
    @mediation (loans) [*] -- [1] (const borrower) Person
}
event Race { heldOn: const date }
@participation relation Person (const runners) [1..*] -- ranIn -- [*] (addOnly races) Race
```

`@end` gives the time at which something ceased to exist. An endurant
that has a value for it therefore no longer exists. The value causes
nothing: what has ceased to exist without a known date, or by `without` in
a history or [without a date](#what-has-ceased-to-exist) in a state, is subject to the same rules. An event is not affected. It has
ended, and it remains. So does a [completed process](#completed-processes).

Suppose that Rosa ran in a race and has since died, that Ana returned the copy
of loan L1, and that Bo now has it on loan L2.

| Formula | Value | Why |
|---|---|---|
| `Person(Rosa)`, `Rosa in Person.instances` | false | What does not exist is an instance of nothing. |
| `all p: Person \| …` | leaves Rosa out | A typed variable stands for what exists. |
| `Rosa in race.runners`, `race in Rosa.races` | true | The race has settled this link. |
| `race.runners.deathDate` | includes her date | A `const` attribute keeps its value. |
| `race.runners.weight` | has no value for her | She has no weight now. |
| `copy.loans` | `{L2}` | Both sides of a loan's links have to exist. |
| `#copy.loans` | 1 | The bound `[0..1]` counts the same links. |

**Links.** A link holds while both individuals exist, unless it is one of those
that an [event or situation settles](#settled-participation) or a historical
dependence. If L1 kept its copy, `copy.loans` would contain L1 as well, since a
relation has one extension in both directions. The bound would then have to
skip what `#copy.loans` counts, against
[TIME-04](design-decisions/temporal-semantics.md#time-04-multiplicities-count-the-navigable-relation).

**Attributes.** What a `const` attribute says of an individual concerns no
other one and cannot change any more. It can be read wherever something leads to the
individual. Other attributes have no value, and neither has one that is
computed, even if it is `const`. An attribute with `[1]` can therefore be absent for an individual
reached through a settled link. `all p in race.runners | p.weight > 40` needs a
test, as in `Person(p) implies p.weight > 40`.

**Existing individuals have no value for `@end`.** So `no l.returnedOn` is always
true for `l: Loan`, and `some l.returnedOn` always false. Report such a test (`end-of-existing`). The
value can only be reached through a settled link. An equation cannot
give it (`end-computed`), since whether the individual exists would then depend on what is
computed for it. Going from no value to one is no change of a `const` attribute,
since the individual ceases to exist with it.

**In a state,** `individual Rosa: Person { deathDate = … }` says that Rosa was a
person. The type has to be rigid. Give her `const` attributes and her links to
events, and nothing that would have to hold now. A fact such as
`L1 in copy.loans` contradicts a value for `L1.returnedOn` (`fact-after-end`). In a state that
starts from [another one](related-states.md), a link that the other one gives lapses without a word. The dates are still
compared: nobody dies before they are born, or before a race in which they
run.

**Without a date,** `former individual Rosa: Person { … }` says that Rosa was a person and no longer exists. The same rules
apply. No attribute with `@end` is needed: that an ontology has none for when people die does not mean that they live forever. An event,
a situation, a type or something abstract does not cease to exist, and a process [is completed](#completed-processes), so
none of them can be `former` (`former-persists`). In a state that starts from another one, `former individual Ana: Person`
ends someone that the other one has.

**In a proof,** a link to a past event can therefore lead to an endurant of any type that no longer exists. The claim
`all p in race.runners | Person(p)` is refuted by a state in which a runner has died. So is
`some p: Person | ranIn(p, race)`, although `[1..*]` requires a runner of each race. In an axiom,
`p.weight` needs a test for `p in race.runners`, whatever the ontology says of deaths.

**A planned end** is an ordinary attribute, such as `dueOn` or `validUntil`. What it
says holds of something that exists.

**What has to be remembered** is said with events. Their links stay, so an
invariant can ask who was a player at the time of a match:

```tonto
event Signing { signedOn: const date }
event Departure {
    leftOn: const date
    @historicalDependence (addOnly departure) [0..1] -- [1] (const signing) Signing
}
@participation relation Person (const person) [1] -- signedOnIn -- [*] (addOnly signings) Signing
```

```tonto
definition: Player iff some s in signings | no s.departure
invariant playedAsPlayer: all p: Person, m in p.matches |
    some s in p.signings | s.signedOn <= m.playedOn and
        (no s.departure or s.departure.leftOn >= m.playedOn)
```

**Situations** are left as they are: one that has ceased to obtain stays in the
state ([TIME-01](design-decisions/temporal-semantics.md#time-01-identity-persists-across-changes-of-domain-membership)).

### Completed processes

**Status:** accepted ([TIME-18](design-decisions/temporal-semantics.md#time-18-a-completed-process-keeps-what-is-past)).
The same tools apply it as the section above. A simulation still removes a process when it is completed.

```tonto
kind Person
kind Oven
process Baking {
    speed: number
    recipe: const string
    @end finishedAt: const date [0..1]
    @constitution (const baking) [1] -- [1..*] (addOnly kneadings) Kneading
}
event Kneading
phase Ongoing specializes Baking
phase Complete specializes Baking
disjoint complete genset stages where Ongoing, Complete specializes Baking
@participation relation Person (performers) [1..*] -- performs -- [0..1] (baking) Baking
@participation relation Person (const kneaders) [1..*] -- kneaded -- [*] (addOnly) Kneading
@historicalDependence relation Baking (addOnly bakings) [*] -- tookPlaceIn -- [1] (const oven) Oven
```

A process with a value for `@end` is complete. It does not become an event, and it does not
leave the state. It stays an instance of its types, so its phases can be defined by its end:

```axioms
definition: Ongoing iff no finishedAt
definition: Complete iff some finishedAt
```

| What is said of a process | Once it is complete |
|---|---|
| `@constitution`, and the situation that triggered it | stays |
| `@historicalDependence`, in both directions | stays |
| `const` attributes, including the one with `@end` | stay |
| `@participation`, `@manifestation`, `@change` | hold no more |
| `@characterization`: its qualities and modes | hold no more |
| Attributes that can change | have no value |

**Participation in a process is about the present.** Ana performs the baking, as long as she takes part
and it goes on. Who took part is said by the events that constitute it, `baking.kneadings.kneaders`.
Those links are settled. This gives participation in a process one meaning, and it is the
same for what is manifested in the process, for what changes in it and for the qualities that it has.

**Bounds count what an end contains.** `[0..1]` at `baking` limits the bakings that Ana performs
at the same time, and `#ana.baking` counts the same ones. A lower bound of a process on something that lapses
applies while it goes on: a complete baking needs an oven, a recipe and a kneading, but
no performer and no speed. What is defined by an axiom lapses likewise.

**In an axiom,** `b.speed > 1` needs a test for `b: Baking`, since a complete one has no speed: `some b.speed implies …`, or
`no b.finishedAt implies …`. None is needed for `b: Ongoing`, nor for what is reached through a
participation, as in `ana.baking.speed`.

**In a state,** a fact that a complete process still has a performer or a speed is an error (`fact-after-end`).
In a state that starts from another one, those that the other one gives lapse without a word. As for an
endurant, an equation cannot give the end (`end-computed`).

### Ordinary associations between intrinsically immutable individuals

Was theorem T presented at conference C? Once C completes, the answer
is fixed. The theorem can still be presented at a later conference.

```tonto
relation Theorem (theorems) [*] -- wasPresentedAt -- [*] (conferences) Conference
```

For an ordinary association, presume the truth value for a pair is
fixed if both individuals are intrinsically immutable and no external
ground is supplied. This covers abstract individuals, completed events
and situations in any combination. During continuous qualification at
both ends, a true pair cannot disappear and a false pair cannot appear.
An occurrence before completion supplies no initial false value.

Check the set of eligible partners separately in each direction.
All theorems already exist when C completes, so `C.theorems` is fixed.
New conferences can complete, so `T.conferences` can grow. A restriction
to a classification that can lapse may also remove a partner from a
navigation. Ordinary associations still require current endpoint
qualification.

When a definition supplies an external ground, evaluate that ground.
Two theorems can [share a syllabus](examples/classification/README.md#what-can-change-between-two-theorems)
until the last club studying both dissolves. An explicit `const` or
`addOnly` still constrains the result. Associations with a stereotype
retain their own rules. See [TIME-15](design-decisions/temporal-semantics.md#time-15-ordinary-associations-between-intrinsically-immutable-individuals).

### Event definitions and invariants

The declaration and its grounds determine when to evaluate a definition.
The author need not annotate it with a timing rule.

| What is defined | When to evaluate it | Example |
|---|---|---|
| An ordinary current classification, link or value | Recompute in every state on its applicable domain | `Borrower iff some loans` |
| A link settled by an event | Determine the pair at completion using evidence of qualification, then retain it | `ranIn(p, r) iff p in r.legs.runner` |
| A current classification with historical grounds | Recompute for current candidates using the accumulated evidence | `Graduate iff some graduations` on persons |

For a completed event, distinguish a settled participation from an equation
about the event. Recheck equations and invariants where they apply. A
`const` annotation requires the result to stay equal. Freezing the first
computed answer without rechecking the equation could hide a violation.

Consider a [relay](relational-extension.md#78-who-ran-in-a-relay)
with four distinct runners. Its first leg has finished. That leg
belongs to `Leg.instances`. The relay is still absent from
`Relay.instances`, so no relay is being classified on the basis of
an empty set of runners.

At completion, include the event in its ordinary asserted types and
evaluate definitions in dependency order. A claim about a defined
type still needs independent support. Use the settled parts and the
evidence for the participants, including anyone who died before
completion. Establish the defined event classifications then. A rigid
classification holds from that point onward. Apply event invariants
and attribute equations from completion onward and compare `const`
values beginning with the completion value. A package invariant still
applies at each instant. Its typed quantifiers only see settled events.

For a defined participation, determine the pairs at completion and
retain them. The [history equivalence](relational-extension.md#10-satisfiability-and-entailment)
uses the participants who qualified during the event. A later change
in the population cannot change who ran. Corrections to the history
can change the evidence and require a new evaluation.

A standalone state presents completed events. Evaluate it directly,
using the endpoint populations it supplies. It needs no occurrence
interval or evidence from other states.

### When multiplicities apply

Whenever a bound applies, count the distinct values of the corresponding
end or attribute at that instant. For an unnamed end use the same
projection of the relation. Apply the rule equally to asserted and
computed extensions. Specializations and several derivations of a pair
cannot inflate the count. Apply bounds of a particular classification
while the owner is in its extension, subject to the following timing.

| Owner | Applicability |
|---|---|
| Endurant | Throughout its existence |
| Process | Throughout execution, including its first instant. Of a [completed process](#completed-processes), only the bounds on what it keeps |
| Event | From completion onward |
| Situation | From first obtaining onward, including its settled constitution after it ceases to obtain |
| Abstract individual | At every instant, using the applicable relations at that instant |

**A part awaiting its whole.** In the [relay](relational-extension.md#78-who-ran-in-a-relay)
the `[1]` at the whole end belongs to each leg. If evidence places a
finished leg in a particular relay still occurring, defer that check
until the relay settles. Use the values then as the starting point
for `const` comparisons on that end. The pending attribution supplies
no navigable pair.
At settlement require the actual link and check the full count.
An unrelated running relay cannot excuse a missing whole. The leg's
completion is the origin of the obligation. In [related states](related-states.md#checking-each-branch)
the attribution can be supplied retrospectively, so keep the check pending
until the relevant settlement or the end of the branch. If no qualifying
attribution was supplied, the branch fails at closure. Name the leg's
completion in the diagnostic and match the expectation at the branch end.
A standalone state has no later evidence to wait for. The simulator
preview currently reports a missing attribution at the leg itself.
An unfinished account must identify pending checks.
A [definition](relational-extension.md#87-ontological-well-formedness-of-definitions)
can say which legs a relay has. No evidence then names the relay in advance,
so defer the check while any event that could be the whole is occurring.

For example, one vow required only by the completion of a wedding
needs a separate history constraint. A minimum of one on a running
wedding applies immediately (§3). Keep transition evidence so that a
vow in the completing transition can be attributed to that wedding.

### Classifier lifetimes

[Run the fleet history](examples/fleet/README.md#when-does-a-bicycle-style-exist)
to see a style created before its first bicycle and retained after its
last bicycle leaves.

**Separate classifier availability from membership.** Use the signature
at the selected instant. Preserve one instantiation relation for
`instanceOf`, `@instantiation`, `types` and `instances`. A style can have
an empty fleet and still count as a style. Three questions need
different tests.

- Does every bicycle have exactly one style?
- Does every instance of a general type fall under a listed specific in
  a complete generalization set?
- Are the listed styles the only permitted instances of BikeStyle?

The simulator closes every generalization set's categorizer to creation
(A22). Tonto uses the [enumeration rules](language-design.md#multiplicities-and-categorizers)
and [explicit closure](instances-extension.md#36-closing-a-higher-order-extension).

**Created and timeless types.** Write `I(x,T,w,t)` for
instantiation in world w at instant t. Along each history, for types
T and U, require

```text
existsAt(T,w,t) and t ≤ u       ⇒ existsAt(T,w,u)
I(x,T,w,t)                      ⇒ existsAt(T,w,t)
T specializes U                 ⇒ creation(U) ≤ creation(T)
```

Created types have a genuine beginning. A timeless type exists at
every instant. For the last comparison alone, give all timeless types
the same rank before every creation. This assigns them no creation
event, even in a history with a first instant. The source of a type's
identity must likewise be available whenever the type exists.
Simultaneous creation is permitted. Apply these constraints recursively.
An optional [power type](language-design.md#type-identity-and-power-types)
is timeless with a timeless base and otherwise begins with its base.
Its existence requires power types for the base's
supertypes. A state declaration introduces a name into the account.
It supplies no creation date by itself.

A type may precede its first instance, outlast its last or remain
empty throughout a history. Its application criteria and essential
specializations persist. It draws identity from the same
[higher-order ultimate sortal](instances-extension.md#34-when-a-state-may-introduce-a-type).
A car model can lose the computed role `PopulatedCarModel` and remain
a CarModel. Dynamic classifications must respect rigidity at each level.

For a fixed classifier, [`supertypes`](relational-extension.md#32-specialization)
is `const`. All essential supertypes must already exist when it begins,
and the specialization relation is immutable. The inverse navigation
`subtypes` is `addOnly`. A new subtype can come into existence, and existing ones
persist. These guarantees concern one history. A revision can reveal
a previously unknown specialization.

**Withdrawal of approval.** [Run the examination example](examples/settlement/README.md#withdrawal-of-approval).
Suppose FormatX instantiates
ExaminationFormat as its ultimate sortal and also instantiates
ApprovedExaminationFormat while approved. E1 is an examination under
FormatX. The university withdraws approval after E1 settles.

| Question | While E1 occurs | At completion | After withdrawal |
|---|---|---|---|
| Does E1 instantiate FormatX? | No | Yes | Yes |
| Is FormatX an ExaminationFormat? | Yes | Yes | Yes |
| Is FormatX an ApprovedExaminationFormat? | Yes | Yes | No |
| Does the association to ExaminationFormat include (E1, FormatX)? | No | Yes | Yes |
| Would a restriction to currently approved formats include the pair? | No | Yes | No |

Keep the [same endpoint restriction](relational-extension.md#312-instantiation-associations)
for application, both navigations and counting. A mandatory format
end still counts FormatX. Asking whether the format was approved
during E1 requires evidence from that time. Similarly, an alert that
has ceased to obtain retains its RedAlert classification. An authority
can discontinue use of RedAlert while it remains an AlertCategory.
[Earlier alternatives and the reason for the change](design-decisions/temporal-semantics.md#time-09-types-are-created-and-persist)
include the proposal to freeze pairs at settlement.

### Completeness and revisions

**Make completeness an explicit input to checking.** An open ontology
can leave Ana's loan unknown. A complete state with no loan makes
`some loans` false. A simulator can admit a change and still report
something unmet. A history under construction may leave a deadline
pending. Keep those judgments separate, and return the relevant
witnesses or missing facts with each one. A correction compares
revisions. A modal question about what could have happened requires
alternatives beyond the observed history.

### Extrinsic classification of abstract individuals

An abstract individual belongs to the domain at every instant. A type
that rigidly classifies abstract individuals is timeless. At the first
instant, the Pythagorean theorem already instantiates Theorem. Its
classifier, every required supertype and its power type if present
must already be available. The same rule applies recursively to their
essential classifications. A timeless classifier can still gain
instances as other types or individuals come into existence.

Provisionally, datatypes and enumerations and their value domains
are timeless. Declaring a literal makes a name available to the model.
It creates no value in the history. Revisit this convention in the
separate datatype design.

An abstract individual's extrinsic classifications can vary with their grounds. Suppose a
university introduces a classifier for the theorems its curriculum
currently requires. Let T be the Pythagorean theorem.

| Curriculum decision | T is a theorem | The curriculum requires T | T belongs to the required class |
|---|---|---|---|
| First instant, before the curriculum classifier exists | Yes | No | No |
| Introduce the class with no requirements | Yes | No | No |
| Require T | Yes | Yes | Yes |
| Withdraw the requirement | Yes | No | No |

The classifier must exist while T instantiates it. T is timeless even
though the classifier has a beginning. Withdrawing the last requirement
leaves the classifier in existence with an empty extension.
[TIME-16](design-decisions/temporal-semantics.md#time-16-abstract-individuals-do-not-play-roles)
excludes `role` and `roleMixin` for abstract individuals. Use the
[association](language-design.md#extrinsic-classifications-of-abstract-individuals)
to ask whether T is currently required. See [TIME-07](design-decisions/temporal-semantics.md#time-07-a-timeless-entity-can-acquire-an-extrinsic-classification)
and [TIME-12](design-decisions/temporal-semantics.md#time-12-timeless-classifiers).

### Acceptance cases for histories

Use the [birth](relational-extension.md#273-historical-role) and
[relay](relational-extension.md#78-who-ran-in-a-relay) examples.
Assume four different people run one leg each.

| Observation | Expected result |
|---|---|
| Mary dies after her birth B | `wasBornIn(Mary, B)` remains true. B counts one person. `Person(Mary)` is false. |
| The dependee dies before the dependent is born | Earlier qualification suffices for historical dependence. The link survives the dependent's death too. |
| First leg complete, relay r still occurring | The leg has a runner. Its whole is pending. No `ranIn(p, r)` pair or navigable whole yet. `FourRunnerRelay(r)` is false and the invariant `severalRunners` has no receiver. |
| Completed leg without a qualifying whole at branch end | Report the missing whole at closure, citing the leg's completion, even if another relay is running. |
| One branch supplies the relay and another ends without it | Only the latter fails at closure. Both can proceed past the first leg. |
| [ChangedRunner](related-states.md#expecting-a-violation) ends after the first leg | Check the runner change and the missing whole at the end of this branch. Neither failure belongs to the shared predecessor. |
| Completed leg whose relay is computed, with a relay still occurring | The check is pending. Once no relay is occurring, report a missing whole. |
| Query the same instant after the relay finishes | Both `Relay(r)` and `FourRunnerRelay(r)` remain false there. The `severalRunners` invariant has no receiver there. |
| Relay completes with four legs | All four whole links settle. `severalRunners` holds. `FourRunnerRelay(r)` is true and `runnerCount` starts at four. With only three legs, report the bound violation at completion. |
| First runner dies after running, before or after the relay finishes | From completion onward the relay retains all four runners and the count stays four. After death the runner is outside `Person.instances`. |
| First instant of the theorem example | Theorem exists and classifies T. A later introduction of the curriculum classifier affects neither fact. |
| T is presented at a second conference that now completes | T can gain the second conference. Adding or removing T at the already completed first conference violates the default. |
| The last club studying T and U dissolves | The defined `sharesSyllabusWith(T, U)` becomes false. Both remain theorems. |

## 5. How a formula could cross instants

The simulator's `docs/AXIOMS.md` suggests three scopes. The relational
proposal already supplies quantification, navigation and tests of
membership. Try changing only the state of evaluation inside a formula
and keeping the bindings of its outer variables. The following is
illustrative notation for questions about the fleet.

| Scope | Question | Formula |
|---|---|---|
| State at t | Does Ana have a loan? | `some Ana.loans` |
| Consecutive instants | Does at least one of her current loans continue through the next step? | `some l: Ana.loans \| next { l in Ana.loans }` |
| Two selected instants | Does she borrow the same bicycle at t and u? | `some b: Ana.bikes \| at u { b in Ana.bikes }` evaluated at t |

Assume Ana is present at both instants. For simultaneous replacement of
L1 by L2 the answers are yes, no, yes. The last answer is also yes
across a gap. To require continuous borrowing of that bicycle, bind
the bicycle once and test its membership at **every** intervening
instant. Moving the bicycle quantifier inside that test would allow a
different bicycle each time.

There is a subtle consequence for the [application rules](relational-extension.md#56-predicate-application).
At the next instant, L1 has ceased but the variable `l` still denotes
L1. If a host translated it to the empty set, `l subsets Ana.loans` would
succeed by empty-set inclusion, even after all loans ended. A bound
identity must remain a singleton across a change of instant. A
navigation that finds no value can still yield the empty set. This is
worth testing in the evaluator before adding any temporal syntax.

### First extension for change constraints

The first proposed operator moves evaluation to the predecessor. Reserve
it initially for a separate `transition` constraint in `.axioms`. Ordinary
definitions and invariants keep their existing syntax. The following
example illustrates the intended meaning. The grammar is still open.

```tonto
context Account {
    transition creditLimitNeverDecreases:
        creditLimit >= before.creditLimit
}
```

Check the formula once per applicable receiver on each `after` step.
There is no step into an opening state or across a `like` reference.
In this example the unqualified limit belongs to the successor.
`before.creditLimit` reads the same account's limit in the predecessor.
A change of evaluation state moves the lookup, preserving outer bindings
including `self`. Quantifiers introduced inside a predecessor expression
range over the predecessor's extensions. A missing value follows the
ordinary rules for absence and cardinality. No value is copied across the
boundary to make a comparison possible.

For a context type T, let A and B be its extensions before and after the
step. Use these domains for the proposed forms.

| Receivers | Domain | Example obligation |
|---|---|---|
| Continuing (default) | Intersection of A and B | The credit limit cannot decrease |
| Introduced | Members of B outside A | The opening balance is zero |
| Departing | Members of A outside B | The last observed balance was zero |

An account leaving a role may still exist. Apply these tests to membership
in T. Introduction and departure alone establish neither birth nor death.
A top-level transition constraint would apply once per pair. Violations
belong to the step and should identify its two states and any receiver.

**Which changes are observed?** `after` relates consecutive observations
on a branch. It does not count domain actions. Suppose the allowed increase
in balance between observations is 100. The observations 100, 200, 300
pass both checks. The shorter account 100, 300 fails. Nondecrease passes
in either account, but an unobserved dip could still have occurred. To
constrain each deposit, model deposits and constrain their amounts, or
require evidence of every deposit. A departing account's last observed
balance similarly need not be its balance at the moment of closure.

Keep general navigation through time, deadlines and quantification over
histories for a later extension. The examples with `next` and `at` above
explore the binding rules for that work.

## 6. A path to integration

The steps below concern evaluation of **supplied** histories. Follow the
[build order for related states](related-states.md#8-in-which-order-to-build-it)
for the language and tools. The preview already isolates the
[standalone prover's assumptions and evidence](logic-exports.md#preparing-the-standalone-prover).
The evaluator can check a supplied transition without translating it
into a proof obligation. [Temporal proof and search](logic-exports.md#temporal-proof-and-search)
can follow separately.

1. **Share the structural model first.** Extend the
   [host interface](relational-extension.md#14-the-host-model) with public
   queries for effective natures, rigidity, founding alternatives,
   cross-level relations and end modifiers, with their grounds. Distinguish
   a written flag, an implied restriction and a suggested repair.
   The simulator's `packages/schema/src/language.ts` already concentrates
   its private imports from Tonto in one place.
2. **Build one finite evaluator.** Let a standalone state and a history
   at a selected instant supply the same resolved inputs. Identify
   occurring and settled events separately. Supply completion evidence,
   including pending attributions of parts to wholes. Keep ordinary
   relation tuples separate from dated evidence for endpoint checks,
   historical grounds and checks across instants. Require the two inputs
   to agree on the fleet example whenever they describe the same facts.
   Keep ordered values available even when an expression reads a set.
   Tonto already specifies membership preservation for `ordered addOnly`
   in [language design](language-design.md#end-names-bounds-and-change).
3. **Check histories independently of how they were produced.** Leave
   step admission, refusal, editing and explanations in the simulator.
   Let Tonto state the obligations. Start with invariants at each
   applicable instant, then compare consecutive states for change
   restrictions. Add access to transitions and quantification over
   instants for historical requirements. A holder changing from A to B
   through a gap passes a check for direct transfers, yet violates
   “at most one holder ever.”
4. **Test completion before choosing temporal syntax.** Express the
   wedding deadline as a test of a history first. Include the final
   transition and check attribution to the same process. Promote it to
   a language constraint only once the evidence and behavior on an
   unfinished history are clear.

The preview compares the [standalone fleet](examples/fleet/S1.state)
with [position 3 of its history](examples/fleet/history.json), including
the creation of RoadBike. It checks explicit `const` and `addOnly`
modifiers on consecutive applicable extensions. The [relay](examples/relay/README.md)
exercises event settlement. The [wedding experiment](examples/wedding/README.md)
uses the incoming process classification and an effected completion in
the same transition as the final vow. The deadline remains a test.
General temporal syntax and comparisons across separate spells in a
role remain open. A [proposal](related-states.md) would let a `.state` file
describe such a history.

### Sources in tonto-simulator

- `docs/SEMANTICS.md` D1–D22, A4–A17, A21–A23, P5 and §10 give
  the draft definitions, assumptions and open points. `docs/TIME.md`
  and `docs/MULTIPLICITIES.md` explain their motivation and application.
- `docs/TONTO.md` questions 1–5, 9, 13, 18–20, 24 and 27 identify
  decisions for Tonto. `docs/AXIOMS.md`, `docs/NARRATIVE.md` and
  `docs/TEMPORAL-REVIEW.md` propose extensions and tests.
- `packages/engine/src/history.ts` (`playOut`, `markOccurring`,
  `transitionsOf`, `counted`), `packages/engine/src/checks.ts` and
  `packages/engine/test/state.test.ts` give the executable behavior.
  The probes used `examples/university` and
  `examples/cardinality-readings/wedding.tonto`.
