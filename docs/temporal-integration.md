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
to motivate them. Section 5 explores notation. The initial evaluator
checks standalone states. Temporal operators, a narrative language
and a general history verifier are deferred.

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
| **Record**, **revision** | The record explains outcomes, including refused changes. A correction revises the narrative. Ask what held **at** an instant **as of** a revision. Correcting a birth date introduces no change in the person's life. |
| **Signature** | The available classifiers, specializations, relations, attributes, generalization sets and cross-level structure. A history can extend it. In the proposed semantics a classifier persists from creation onward. |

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
| Event | From beginning onward | Occurring until completion, settled from completion |
| Situation | From when it first obtains onward | Settled even while it obtains. It can cease to obtain and remain in the state. |
| Abstract individual | At every instant | Timeless |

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
prediction of the proposed `Borrower iff some loans` definition.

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

| Instant | Graduation | Simulator participation | Mary in the state | Graduate |
|---|---|---|---|---|
| 1 | Absent | Absent | Yes | No |
| 2 and 3 | Occurring | Occurring | Yes | No |
| 4 | Settled | Settled | Yes | Yes |
| 5 | Settled | Settled | No | Outside the current Person extension |

Playing out just the first three steps produced no graduation at
instant 3. The longer narrative establishes an earlier occurrence.
Cache a result by history and instant, and invalidate affected earlier
results when a later step supplies such evidence (P5).

An event participation says someone took part at some time during the
event, including its boundaries. It cannot establish continuous attendance
or a quorum. In a second run Mary died during the ceremony. The engine
still counted her as a participant at settlement. A check requiring
her presence at completion would reject this history.

The [historical role elaboration](relational-extension.md#273-historical-role)
gives `Graduate iff some graduations` in the Person context. Applying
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
ordinary typed quantifiers range over the extension at t. Use the
inclusion rules in §1 for endurants, processes, events, situations and
abstract individuals. A resolved name or bound variable still denotes
a singleton when the entity is absent. An unresolved name is an error.
For example, if Mary is a person during her life, the following hold.

| Expression | Before birth | During life | After death |
|---|---|---|---|
| `Mary` | `{Mary}` | `{Mary}` | `{Mary}` |
| `Person(Mary)` | False | True | False |
| `Mary in Person.instances` | False | True | False |
| `Person in Mary.types` | False | True | False |

Rigidity preserves the classification whenever its bearer exists.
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
Preserve the existing meaning of ontology assertions for standalone
states. An opening population may have an unknown past. Its first
appearance in the account supplies no birth date. If a contingent
assertion has no temporal scope, require one before interpreting it
in a history. Never silently make it an initial fact or an invariant.

### Settled participation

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

Assume G1 is Mary's only graduation. The final row restricts candidates
to current persons. Mary still counts for G1's bound after death.
Never reintroduce her into `Person.instances` to satisfy an endpoint
check. If evidence of past qualification is unavailable, identify the
missing evidence. The RDF snapshot alone may be insufficient (§3).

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
| Process | Throughout execution, including its first instant |
| Event | From completion onward |
| Situation | From first obtaining onward, including its settled constitution after it ceases to obtain |
| Abstract individual | At every instant, using the applicable relations at that instant |

For example, one vow required only by the completion of a wedding
needs a separate history constraint. A minimum of one on a running
wedding applies immediately (§3). Keep transition evidence so that a
vow in the completing transition can be attributed to that wedding.

### Classifier lifetimes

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

**Types have a beginning and persist.** Write `I(x,T,w,t)` for
instantiation in world w at instant t. Along each history, for types
T and U, require

```text
existsAt(T,w,t) and t ≤ u       ⇒ existsAt(T,w,u)
I(x,T,w,t)                      ⇒ existsAt(T,w,t)
T specializes U                 ⇒ creation(U) ≤ creation(T)
```

The last line compares creations in the same history. The source of a
type's identity must likewise exist by its creation. Simultaneous
creation is permitted. Apply these constraints recursively. An optional
[power type](language-design.md#type-identity-and-power-types) begins
with its base. Its existence requires power types for the base's
supertypes. A state declaration introduces a name into the account.
It supplies no creation date by itself.

A type may precede its first instance, outlast its last or remain
empty throughout a history. Its application criteria and essential
specializations persist. It draws identity from the same
[higher-order ultimate sortal](instances-extension.md#34-when-a-state-may-introduce-a-type).
A car model can lose the computed role `PopulatedCarModel` and remain
a CarModel. Dynamic classifications must respect rigidity at each level.

**Withdrawal of approval.** Suppose FormatX instantiates
ExaminationFormat as its ultimate sortal and also instantiates
ApprovedExaminationFormat while approved. E1 is an examination under
FormatX. The university withdraws approval after E1 settles.

| Question | During E1 | After withdrawal |
|---|---|---|
| Does E1 instantiate FormatX? | Yes | Yes |
| Is FormatX an ExaminationFormat? | Yes | Yes |
| Is FormatX an ApprovedExaminationFormat? | Yes | No |
| Does the association to ExaminationFormat include (E1, FormatX)? | Yes | Yes |
| Would a restriction to currently approved formats include the pair? | Yes | No |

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

An abstract individual belongs to the domain at every instant. Its
extrinsic classifications can vary with their grounds. Suppose a
university introduces a classifier for the theorems its curriculum
currently requires. Let T be the Pythagorean theorem.

| Curriculum decision | T is a theorem | The curriculum requires T | T belongs to the required class |
|---|---|---|---|
| Introduce the class with no requirements | Yes | No | No |
| Require T | Yes | Yes | Yes |
| Withdraw the requirement | Yes | No | No |

The classifier must exist while T instantiates it. T is timeless even
though the classifier has a beginning. Withdrawing the last requirement
leaves the classifier in existence with an empty extension. The
[choice of Tonto stereotypes and structural checks](language-design.md#extrinsic-classifications-of-abstract-individuals)
remains open.

## 5. How a formula could cross instants

The simulator's `docs/AXIOMS.md` suggests three scopes. The relational
proposal already supplies quantification, navigation and tests of
membership. Try changing only the state of evaluation inside a formula
and keeping the bindings of its outer variables. The following is
illustrative notation for questions about the fleet.

| Scope | Question | Formula |
|---|---|---|
| State at t | Does Ana have a loan? | `some Ana.loans` |
| Consecutive instants | Does at least one of her current loans continue through the next step? | `some l: Loan \| l in Ana.loans and next { l in Ana.loans }` |
| Two selected instants | Does she borrow the same bicycle at t and u? | `some b: Bicycle \| b in Ana.bikes and at u { b in Ana.bikes }` evaluated at t |

Assume Ana is present at both instants. For simultaneous replacement of
L1 by L2 the answers are yes, no, yes. The last answer is also yes
across a gap. To require continuous borrowing of that bicycle, bind
the bicycle once and test its membership at **every** intervening
instant. Moving the bicycle quantifier inside that test would allow a
different bicycle each time.

There is a subtle consequence for the [application rules](relational-extension.md#56-predicate-application).
At the next instant, L1 has ceased but the variable `l` still denotes
L1. If a host translated it to the empty set, `l in Ana.loans` would
succeed by empty-set inclusion, even after all loans ended. A bound
identity must remain a singleton across a change of instant. A
navigation that finds no value can still yield the empty set. This is
worth testing in the evaluator before adding any temporal syntax.

## 6. A path to integration

1. **Share the structural model first.** Extend the
   [host interface](relational-extension.md#14-the-host-model) with public
   queries for effective natures, rigidity, founding alternatives,
   cross-level relations and end modifiers, with their grounds. Distinguish
   a written flag, an implied restriction and a suggested repair.
   The simulator's `packages/schema/src/language.ts` already concentrates
   its private imports from Tonto in one place.
2. **Build one finite evaluator.** Let a standalone state and a history
   at a selected instant supply the same resolved inputs. Keep ordinary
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

The first useful milestone is agreement on the fleet cases **and** the
ability to explain why graduation needs additional evidence. Neither
requires a timestamp on a standalone state or a new narrative format.

### Sources in tonto-simulator

- `docs/SEMANTICS.md` D1–D22, A4–A10, A17, A21–A23, P5 and §10 give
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
