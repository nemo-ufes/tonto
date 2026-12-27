# Related states: a later one, and a variant of one

**Proposal · The preview implements several states in one file and `like` with `without`** ([steps 1 and 2 of §8](#8-in-which-order-to-build-it))

[States](instances-extension.md#2-states) · [Temporal interpretation](temporal-integration.md#4-temporal-interpretation)

A state on its own is related to no other, and two needs call for more.
A test often needs a state that differs from another
one in a single fact. And `const`, `addOnly` and historical roles say what
can change from one state to the next, which one state cannot show. This
document specifies a notation for both. The preview has the one for the first, `like`. The one for
the second, `after`, is still a proposal. A history can supply evidence about the past that a state on its own lacks.

## 1. The notation at a glance

The examples of this section are about a bicycle fleet. Each loan binds one person to one bicycle.

```tonto
ontology fleet axioms fleet

kind Person
kind Bicycle
subkind MountainBike specializes Bicycle

relator Loan {
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}

role Borrower specializes Person

@material relation Person (borrower) [0..1] -- borrows -- [*] (bikes) Bicycle
    derivedFrom Loan
```

Its header includes the file `fleet.axioms`:

```tonto
axioms rentals of fleet

individual Ana: Person

definition: Borrower iff some loans
```

This is the [fleet of the other documents](examples/fleet/README.md) without its bicycle styles. Four things in it matter below:

- `const borrower` and `const bike`: a loan keeps its borrower and its bicycle for as long as it exists.
- `(loan) [0..1]`: a bicycle has at most one loan at a time.
- `borrows` is derived from the loans, and `Borrower` is defined by them. No state has to say who
  borrows what, or who is a borrower.
- Ana is declared in the axioms, so every state can use her name.

The first state describes the fleet while Ana has the bicycle. The other states refer to it with the new notation.

```tonto
state First of fleet {
    individual Bo, Cy: Person
    individual bike17: MountainBike
    individual L1: Loan { borrower = Ana, bike = bike17 }
    expect: Borrower.instances = {Ana}
}

// Later: Ana has returned the bike, and Bo takes it.
state Second after First {
    without L1
    individual L2: Loan { borrower = Bo, bike = bike17 }
    expect: Borrower.instances = {Bo}
}

// Another future of First: a loan cannot change hands.
state HandedOver after First {
    L1.borrower = Cy
    expect violation of const Loan.borrower
}

// Not later, only a variant of First.
state LentTwice like First {
    individual L2: Loan { borrower = Bo, bike = bike17 }
    expect violation of Bicycle.loan [0..1], Bicycle.borrower [0..1]
}
```

| State | What it shows, given the ontology |
|---|---|
| `First` | Ana is a borrower, because she has a loan |
| `Second` | L1 is gone, so Ana is no longer a borrower. The bicycle is free for a new loan |
| `HandedOver` | The same loan has another borrower, which `const borrower` forbids |
| `LentTwice` | bike17 has two loans, and `(loan)` allows one. It therefore also has two borrowers, and `(borrower)` of `borrows` allows one |

The notation has these parts. `since` appears in the [relay](#53-a-relay-whose-first-runner-dies).

| Notation | Meaning |
|---|---|
| Several `state … { … }` in one file | Their order means nothing |
| `state Second after First { … }` | The same world, later |
| `state LentTwice like First { … }` | A variant of a description, for a test. Nothing connects the two worlds |
| `without L1` | L1 no longer exists, or in a variant is not there |
| `without Child(Ana)` | This no longer holds, or in a variant does not hold. Here `Child` would be a phase of `Person` |
| `without L1 in Ana.loans` | Remove one link through a named end. The same form removes one value of an attribute |
| `individual r: Relay since First` | The relay was under way throughout First and every intervening state, and has finished by the start of this state |

Each of these states is complete. `Second` says who exists in it and what holds in it,
partly by reference to `First`. It is evaluated, queried and tested as any other state.

## 2. What a state takes from another

`after` and `like` both start with the description supplied by the named state.
Follow the references back to a state with `of`. All states along the way have
the same ontology. References stay within the file. Cycles are forbidden.

| What the named state supplies | What the new state takes from it |
|---|---|
| Individuals and state-local types | The population and type declarations, including those inherited in turn |
| Ordinary memberships, links and attribute values | The facts supplied directly, in either direction of a link |
| Memberships inferred from specialization or structural constraints | Infer them again |
| Links implied by specialization or subsetting | Infer them again from the more specific facts |
| Ordinary definitions, derived relations and historical roles | Recompute from their grounds over the current candidates |
| Links settled at completion, including computed pairs | In a history retain the pairs and their evidence. In a variant check the description independently. |
| Exactness of an assignment, claims about computed results and expectations | These apply only where written |

For example, `Ana.loans = {L1}` and `L1.borrower = Ana` supply the same pair.
The first also says that Ana has no other loan. That restriction ends with
the description in which it was written. A variant can add `L2 in Ana.loans`.
Replacing `L1.borrower` displaces the pair whichever way it was written.

An anonymous individual keeps its identity along a history. An author cannot
refer to it directly, but replacing a named individual's links can affect it,
and its computed classifications can change.

### Withdrawing a single value

Use the same spelling as for supplying a value. The two mediations of
`Loan` in §1 have named ends and no relation names. Either end identifies
the same link, so `without L1 in Ana.loans` and `without Ana in L1.borrower`
have the same effect. The first spelling also works if only `loans` has
a name. Writing `loans(Ana, L1)` gives `predicate-unresolved` because
`loans` names an end. The predicate form remains available for a named
relation.

```tonto
state DifferentBorrower like First {
    without L1 in Ana.loans
    Bo in L1.borrower
    expect: no Ana.loans and L1 in Bo.loans
}
```

L1 and Ana both remain. With no new borrower the loan would violate
its minimum of one. This variant satisfies the minimum. The same change
in an `after` state would violate `const Loan.borrower`.

For a multivalued attribute such as `nicknames: string [*]`,
`without "Annie" in Ana.nicknames` leaves every other nickname in place.
Match the value by the attribute's ordinary value equality. To clear
the entire attribute use `no Ana.nicknames`.

### How to obtain the new state

Apply the following steps once for the whole state. The order of statements
within the braces has no effect.

1. Collect the inherited declarations and ordinary facts. Keep their sources.
   Treat inverse descriptions of a link as one fact. Do the same for equivalent
   ways of asserting membership, as in [state evaluation](instances-extension.md#5-evaluating-a-state).
2. Determine all removals against this same starting population. `without`
   takes back a listed individual, membership, link or attribute value. On an ordinary member,
   `=` and `no` displace all inherited values of that member for that owner.
   `in` displaces none.
3. Make the removals together. Removing an individual removes its current
   memberships, attributes and incident links. Other individuals remain.
   If Ana dies while L1 still exists, L1 lacks its required borrower.
   Preserve [settled links](temporal-integration.md#settled-participation) and their evidence
   in a history.
4. Combine the remaining facts with all declarations and positive facts of the
   new state, including the values supplied by `=`. Apply the ontology and its
   axioms in their [applicable scope](#individuals-and-types).
5. Apply the [timing rules for definitions](temporal-integration.md#event-definitions-and-invariants).
   Compute newly settled links at completion. Recompute current consequences,
   including roles founded on those links. Check the new state's assertions (including
   exact sets and absences), constraints, any rules about change, and its own
   expectations. A surviving fact may still imply a more general one.

Each item of `without` must be present in the starting population and absent
from the result. Reject a direct withdrawal of a purely inferred or computed
fact and identify its grounds. For example, `without Borrower(Ana)` cannot
make Ana cease to be a borrower. Removing her last loan does that. An
assignment to a defined member checks the computed result, as in a standalone
state.

Replacement affects only inherited facts. In this deliberately inconsistent
variant, both statements must hold.

```tonto
state Conflicting like First {
    L1.borrower = Bo
    L1 in Ana.loans
}
```

The second statement supplies Ana as a borrower of L1. The first requires
Bo to be its only borrower. Either order gives `exact-set-mismatch` on
`L1.borrower`, with Ana as the unexpected value.

## 3. `after`: the same world, later

`Ana` in `Second` is the same person as in `First`. That is what `after`
adds to the rules above, and it brings these conditions.

1. **One predecessor.** Two states can follow the same one, as `Second` and
   `HandedOver` do. They describe alternative futures. Neither inherits changes
   from the other. No state follows two.
2. **Existence without gaps.** An individual that has ceased to exist does not come
   back. Its name still denotes it and cannot be reused for someone else.
3. **Rigidity.** An individual present in both states neither gains nor loses
   a rigid classification. This includes inferred classifications.
4. **The past stays.** An event that has completed cannot be taken back with
   `without`, and its links outlast its participants. After Ana's death
   she is still one of the runners of the relay
   ([settled participation](temporal-integration.md#settled-participation)). A process is completed by a value for
   its `@end` attribute, and then [stays with what is past](temporal-integration.md#completed-processes).
   Without such an attribute it ends with `without`, as in the wedding below. It never becomes an event.
5. **A possible history.** Each step requires its predecessor to have passed
   the checks due so far. A pending check permits a step. A test may
   deliberately end in a violation.

### Individuals and types

An individual named in the axioms keeps the same identity throughout a
history. Its rigid classifications apply whenever it is present. In §1,
the opening state includes Ana under the ordinary rules for a state with
`of`. A later state may say `without Ana`. Her name continues to denote
her and her earlier membership in `Person` still holds in `First`.

Keep the [scope of ontology facts](temporal-integration.md#domain-and-scope-of-facts)
distinct from the identity of their subjects. Standalone descriptions,
including variants, must satisfy the facts in the axioms. A contingent
assertion in the axioms, such as a particular loan binding Ana to bike17,
needs a temporal scope before a history can use it. Report a missing scope
instead of assuming the fact holds initially or forever. Give an opening
assignment in the first state, as for L1 in §1. Use an invariant for a
general condition, guarded by membership if it applies only during the
individual's existence.

The rules for [classifier lifetimes](temporal-integration.md#classifier-lifetimes)
apply at every level. A type introduced in a state persists along the branch,
even with no instances. It cannot be removed with `without` or redeclared.
Its stereotype, source of identity and essential supertypes stay fixed.
The supertypes must exist by the time the type begins. No individual can
instantiate an unavailable type. A type's own classifications, links and
attributes obey the same rules about change as those of other individuals.
For example, the [bicycle style](examples/fleet/README.md#when-does-a-bicycle-style-exist)
`RoadBike` remains a style when its fleet size falls to zero.

### Comparing two states

Compare a member for a given owner when it applies to that owner in both
consecutive states. Use the final values, including computed ones. Check
each end of an association in its own direction.

- `const` requires equal values, including order where an ordered sequence
  is supplied.
- `addOnly` requires every earlier value to remain a member. The later
  collection may contain additional values.

In `Second`, L1 has ended, so there is no borrower of L1 to compare.
In `HandedOver`, L1 survives and the change from Ana to Cy violates
`const Loan.borrower`. A member of a role applies during a continuous
spell in that role. Losing the role ends the comparisons for that spell.
Any additional constraints across separate spells remain open.

### Time and participation

**Duration.** A state may hold for an instant or throughout an interval. Mary might
be a graduate for decades. The facts of the state hold throughout its extent.
An `after` state begins after its predecessor ends. The durations of both
states and the gap between them may be unknown. All changes hold by the
start of the successor. Their order between states is unspecified.

**`without`.** If `Second after First` says `without L1`, the loan exists
throughout `First`. It ceases to exist after `First` ends and no later than
the start of `Second`. It is absent throughout `Second` and all its successors.
The name L1 remains available for referring to the former loan.

The same timing applies when a membership or link ceases to hold.
For example, `without Child(Ana)` ends Ana's membership in `Child`.
Ana herself remains present. Whether a membership or link may hold again
depends on the ontology.

**Events and `since`.** An event introduced in an `after` state completes
after the predecessor ends and no later than the start of the declaring
state. Without `since`, it also begins after the predecessor ends.

With `since First`, the event began at or before the start of `First`.
It was occurring throughout `First` and continued without interruption
through every intervening state until completion. `First` must be an
ancestor on the same branch. The clause leaves the exact beginning open.
Until completion the event is absent from its type's extension.

- A participant may have died before the event was over. A state in which
  the participant was alive and the event was under way supplies evidence of overlap.
- A part may have completed before its whole. In the [relay](#53-a-relay-whose-first-runner-dies),
  `since First` places the relay in progress throughout `First`, when the first leg
  is already complete. The check that the leg belongs to exactly one relay
  waits until the relay completes
  ([when multiplicities apply](temporal-integration.md#when-multiplicities-apply)).

**Participation.** A participant must have qualified at some time during the
event, including its boundaries. The participation becomes available at completion
and persists. The [relay](#53-a-relay-whose-first-runner-dies) shows how an
earlier state can supply the evidence. A standalone state can supply only its
own classifications. The same requirement applies in both cases.

The preview also accepts qualification on entry to the transition in which
the event begins. If a person dies and an event begins between the same two
states, the states alone leave their order open. Whether to adopt this
convention is an [open point](#9-open-points).

### Checking each branch

Keep the [four judgments](temporal-integration.md#what-an-axiom-says-in-a-history)
separate. Report which constraints fail in a state, which fail on entry
to it, and which depend on the branch as a whole. A successful local check
alone cannot establish reachability.

For a saved test, follow every path from an opening state through its
`after` successors to a state with no successor. Treat each such branch as complete.
A variant starts a separate description and can be the opening state of
its own history. Only evidence on the branch under examination counts.

**When a check is due.** Check ordinary bounds, invariants and changes
as soon as they apply. A violation then prevents further `after` steps,
even if expected. A failed test expectation leaves the world's validity
unchanged. A refuted conjecture likewise permits a successor. If a syntax
or reference error prevents construction of a state, neither `after` nor
`like` can use it.

A completed part can await a whole whose occurrence and attribution
will be supplied together by a later `since` declaration. Keep the
[eligible lower bound](temporal-integration.md#when-multiplicities-apply)
**pending** while reading the branch. Remember the part, the bound and
the state where it first applied. This supplies no navigable link and
does not postpone the part's other checks. For example, the first leg
must already have its runner.

**Settlement and branch end.** When a whole settles, use its attribution
and occurrence interval to establish which parts it covers. Check the
full bound for those parts then and start comparing the `const` end.
At branch end resolve every check still pending. For a part still
lacking a qualifying whole, report the missing whole once at
the final state, citing the part and its state of origin. Match the
violation against expectations at that final state. The failure prevents
the branch from serving as a valid history. It does not retroactively
block steps taken while the check was pending.

For example, add this alternative ending to the [relay](#53-a-relay-whose-first-runner-dies).

```tonto
state Abandoned after First {
    expect violation of [1] Relay.legs
}
```

Both paths reach `First` with the same pending check for l1. On the path
to `Finish`, the relay settles and supplies the whole. On the path to
`Abandoned`, the check fails at branch end. The `[1]` names the unnamed
whole end opposite `legs`. No expectation belongs in `First`. If `First`
itself ends the history, it is also where the missing whole is reported.

### Expecting a violation

Use `expect violation of const Loan.borrower` or, in
[§5.4](#54-marys-graduation), `expect violation of addOnly Person.graduations`.
The member must carry the named modifier. Follow the existing
[expectation rules](instances-extension.md#51-what-a-state-expects).
An unresolved constraint gives `expected-violation-unresolved`. At least
one violation of the named constraint must occur on this step, or the
test reports `expected-violation-absent`. The expectation covers all
violations of that constraint on the step, even if several loans changed
borrowers. Other violations still need their own expectations. For a
transition rule without a member, use its code, as in
`expect violation of "rigid-classification-changed"`.

A branch can end with both a forbidden change and an outstanding
obligation. Check both, even when the change alone would prevent a
further step. For example, this alternative to `Second` in the relay
changes the first runner and ends before the relay finishes.

```tonto
state ChangedRunner after First {
    l1.runner = Bo
    expect violation of const Leg.runner, addOnly Person.legsRun, "late-settled-link"
    expect violation of [1] Relay.legs
}
```

The first expectation concerns the change from Ana to Bo. It changes
a constant end, removes l1 from Ana's legs and gives a completed leg
a new participant. The second concerns the missing whole at the end
of this branch, just as in `Abandoned`. Neither expectation affects
the branch ending in `Finish`.

## 4. `like`: a variant for a test

`LentTwice` starts from what `First` says and adds a loan. It is another
description, and neither state comes before the other. No rule about change applies. So
`L1.borrower = Cy` in a variant is no violation of `const`. It says that Cy borrowed the bicycle from the beginning.

In a variant, `without L1` simply omits the loan. It says nothing about whether the loan ever existed.

A variant can start from a description that violates an invariant or a
multiplicity, provided its declarations and facts can be determined.
For example, the following test repairs both violations in `LentTwice`.

```tonto
state Repaired like LentTwice {
    without L2
    expect: Borrower.instances = {Ana}
}
```

The expectations of `LentTwice` apply only there. Check `Repaired` afresh.

In the first version, `like` cannot name a state that is `after` another one. Such a state can
have links to individuals that no longer exist. A variant without the past would have no evidence of them.

## 5. Four histories

The populations below can be checked with the preview as
[histories of the simulator](examples/fleet/README.md#supplying-the-signature).
For a branch without a qualifying whole, the preview currently stops
at the leg itself. The proposed rule above separates
where the obligation arose from where the branch fails.

### 5.1 A fleet

The ontology, its axioms and the states are those of §1.
`First` and `Second` satisfy everything. `HandedOver` is reported as `const-changed`, and `LentTwice` as
`multiplicity-violated`, once for each of its two multiplicities.

### 5.2 Two weddings, of which one has a vow

A [wedding](examples/wedding/README.md) is a process, which goes on for a while and then ends. A vow is an event, and
belongs to one wedding. The bound `[*]` lets a wedding begin without any.

```tonto
ontology wedding

kind Person
event Vow
process Wedding {
    @constitution (const ceremony) [1] -- [*] (addOnly vows) Vow
}

@participation relation Person (const couple) [2] -- weds -- [0..1] (ceremony) Wedding
```

```tonto
state Before of wedding {
    individual Ann, Bob, Cal, Dee: Person
}

state Ceremonies after Before {
    individual W: Wedding { couple = {Ann, Bob} }
    individual X: Wedding { couple = {Cal, Dee} }
    expect: no W.vows
}

// Both weddings end, the first one with a vow.
state Married after Ceremonies {
    individual v: Vow { ceremony = W }
    without W, X
    expect: W.vows = {v} and no X.vows
    expect: no Wedding.instances
}
```

The name `W` still denotes the wedding after its end, and the vow is still
part of it. A name that a history has introduced can be used in every later state.

### 5.3 A relay whose first runner dies

A [relay](examples/relay/README.md) is an event with four legs, and each leg is part of exactly one relay.
Whoever ran a leg ran in the relay. When the relay ends, its surviving runners
hold the role `RelayRunner` for the rest of their lives.

```tonto
ontology race axioms relay

kind Person
event Leg
event Relay {
    @structural (const) [1] <>-- [4] (const legs) Leg
    runnerCount: const number
}
subkind FourRunnerRelay specializes Relay

@participation relation Person (const runner) [1] -- ran -- [*] (addOnly legsRun) Leg
@participation relation Person (const runners) [1..4] -- ranIn -- [*] (addOnly relaysRun) Relay

historicalRole RelayRunner specializes Person derivedFrom Person.ranIn
```

```tonto
axioms running of race

definition: ranIn(p, r) iff p in r.legs.runner

definition: FourRunnerRelay iff #runners = 4

context Relay {
    definition: runnerCount = #runners
    invariant severalRunners: #runners > 1
}
```

Here Ana dies after her leg and before the relay ends. In the
[simulator example](examples/relay/README.md#the-fourth-runner) she dies after the finish.

```tonto
state Start of race {
    individual Ana, Bo, Cy, Di: Person
}
state First after Start {
    individual l1: Leg { runner = Ana }
    expect: Person(Ana) and not RelayRunner(Ana)
}
state Second after First {
    without Ana
    individual l2: Leg { runner = Bo }
    expect: l1.runner = {Ana}
}
state Third after Second { individual l3: Leg { runner = Cy } }

state Finish after Third {
    individual l4: Leg { runner = Di }
    individual r: Relay since First { legs = {l1, l2, l3, l4} }
    expect: FourRunnerRelay(r)
    expect: r.runners = {Ana, Bo, Cy, Di}
    expect: not (all p: r.runners | Person(p))
    expect: RelayRunner.instances = {Bo, Cy, Di}
    expect: not Person(Ana) and not RelayRunner(Ana)
}
```

Throughout `First`, Ana is alive and the relay is under way. Her leg has finished,
so we know she ran it. She dies after `First` ends and by the start of `Second`,
while the relay is still under way. At `Finish`, the definition
of `ranIn` gives all four runners from the four legs. Ana counts even though
she never held the role `RelayRunner` in this history. That role requires
both a completed relay and a living person.

The quantifier over `r.runners` binds Ana even though a quantifier over
`Person` at `Finish` would skip her. This is a [test of proof scope](logic-exports.md#regression-cases-for-related-states)
as well as of evaluation. Without `since First`, the later attribution
does not cover the first leg's completion. The branch fails the
[check originating in `First`](#checking-each-branch).

### 5.4 Mary's graduation

Graduating is an event with one or more graduates. `Graduate` is a historical role: a person holds it from graduation until death.

```tonto
ontology university

kind Person
event Graduation
@participation relation Person (const graduates) [1..*] -- graduatedIn -- [*] (addOnly graduations) Graduation
historicalRole Graduate specializes Person derivedFrom Person.graduatedIn
```

```tonto
state Student of university {
    individual Mary, Rosa: Person
    expect: no Graduate.instances
}

state Graduated after Student {
    individual G1: Graduation { graduates = Mary }
    expect: Graduate(Mary)
}

state Died after Graduated {
    without Mary
    expect: G1.graduates = {Mary}
    expect: not Person(Mary) and not Graduate(Mary)
}
```

Mary alone graduated in G1. Rosa was present in the population throughout.
Mary became a graduate when G1 ended. She held that role for as long as
`Graduated` lasted. In `Died` we can still ask who graduated in G1.
Mary counts towards its minimum of one graduate even though she no longer
belongs to `Person.instances` or `Graduate.instances`.

The graduates of G1 are settled at completion. `Died` supplies no link
to Mary, yet the link remains in both directions. Repeating
`Mary in G1.graduates` would assert the same pair. In contrast, adding
`Rosa in G1.graduates` in a later state gives `late-settled-link`.
Rosa was present when G1 ended, but she was not among its graduates.
The preview rejects the addition even though `[1..*]` allows more than
one graduate. In the proposed language, check the applicable modifiers
too. Adding Rosa would also change `const Graduation.graduates`.

Omission differs from explicit withdrawal. `without Mary in G1.graduates`,
`no G1.graduates` and an exact assignment leaving Mary out all propose
removing a settled pair. Check the proposed change against the settled
values, including any applicable `const` and `addOnly` constraints. No
such edit can revise the earlier event. To correct who graduated, edit
`Graduated` and check its successors again.

#### What a proof can assume

Consider the claim that everyone who graduated is still a person.

```tonto
conjecture: all g: Graduation | all p: g.graduates | Person(p)
```

`Died` refutes it. The declaration of `graduatedIn` requires Mary to have
been a person when she participated. It gives no guarantee that she is
alive when we ask. A translation that requires every participant to belong
to the current extension of `Person` would prove the claim.

A proof based on that restriction applies only to standalone states.
Report that scope explicitly. Before using a [saved state](logic-exports.md#55-what-saved-states-settle)
as a witness, check it under the assumptions of the proof target. For a
claim about histories, retain the history that supplies the evidence.
The same [proof scope](logic-exports.md#scope-of-a-proof) applies to
possibility, independence, redundancy and generated examples.

## 6. Grammar

These productions extend [those of a state](instances-extension.md#43-grammar).

```ebnf
states         ::= stateDecl+
stateDecl      ::= "state" name ("of" | "after" | "like") name "{" stateItem* "}"
stateItem      ::= individualDecl | localType | fact | expectation | removal
removal        ::= "without" removed ("," removed)*
removed        ::= qualifiedName | predicateName "(" ground ("," ground)? ")"
                 | ground "in" slot
individualDecl ::= "individual" (names (isA typeList)? | ":" typeList) since? body?
since          ::= "since" name
violation      ::= … | ("const" | "addOnly") qualifiedName
```

State names are unique within a file, even across ontologies. They are
separate from domain names. Resolve references in either file order.
Only a state with `of` names its ontology. The others have that of the
state they name. The new words can still be used as names.

Use `without` only in a state with `after` or `like`. The items in the list
refer to existing individuals, memberships, links or attribute values.
Resolve `ground in slot` as in a positive fact, including the direction
of the named end. No `ground` in a removal may declare an individual.
Use `since` only on a declaration of events in an `after`
state. Its argument must occur earlier on the same chain of `after` steps.

### Diagnostic codes

These errors are new to the proposal. Point to the offending name or
edit and identify the related declaration or earlier state where relevant.

| Code | When to report it |
|---|---|
| `duplicate-state-name` | Two states in one file have the same name. Identify both declarations. |
| `state-reference-unresolved` | The name after `after`, `like` or `since` names no state in the file. |
| `state-reference-cycle` | Following `after` and `like` returns to the same state. Show the cycle, including a direct self-reference. |
| `like-after-history` | The base of a variant is an `after` state. |
| `invalid-predecessor` | A step depends on an already invalid predecessor. Cite the blocking violation. A pending check or a failed test expectation does not count. |
| `since-not-applicable` | `since` occurs outside an `after` state or on a declaration of something other than an event. |
| `since-not-ancestor` | The named state exists but is outside the strict chain of `after` predecessors. |
| `without-no-base` | `without` occurs in a state with `of`, which has no inherited description to edit. |
| `nothing-to-withdraw` | The individual, membership, pair or value resolves but is absent from the starting population. |
| `withdrawal-of-inferred-fact` | Only inference or computation supplies the fact. Identify its grounds. |
| `withdrawal-conflict` | The new state also asserts or entails the withdrawn fact. Show the conflicting evidence. |
| `settled-link-removed` | An explicit edit would remove a settled pair. Where `const-changed` or `add-only-removed` already reports that removal, use the modifier diagnostics instead. |
| `individual-returned` | An individual that ceased to exist is introduced again on the same branch. Cite the state where it ceased to exist. Referring to its identity is legal. |

Resolve names before testing for absence. For example, an unknown predicate
still gives `predicate-unresolved`. Check for an inferred fact before
reporting a conflict. A return after a gap is a transition violation
that a test can expect by code. Errors that prevent reading the state
or constructing its population cannot be expected.

Reuse the preview's `const-changed`, `add-only-removed`,
`rigid-classification-changed`, `missing-settled-event`,
`late-settled-link`, `missing-endpoint-evidence` and `missing-temporal-scope`.
A missing whole at branch end still gives `multiplicity-violated`.

### Selecting a state

These are the proposed command forms for a file named `loans.state`
containing the four states of §1.

```sh
tonto check loans.state
tonto evaluate fleet.tonto loans.state --state=Second --query=Borrower.instances
tonto prove fleet.tonto
```

- `check` checks every state and every complete branch, including variants
  and alternative futures. An error in one branch leaves the others available.
- `evaluate` selects the sole state in a file automatically. With several,
  require `--state` and list the available names if the selection is missing
  or unknown. Resolve the selected state's dependencies and use the history
  through that state, including any later evidence needed to interpret it.
  The query above returns `{Bo}`. If validity or the answer depends on the
  continuation, give the result separately for each branch through the state.
- Through step 4, `prove` uses only [standalone witnesses](logic-exports.md#preparing-the-standalone-prover).
  `examples` generates standalone states. Generating a pair or a history to
  show a forbidden change belongs to [later work](#later-temporal-work).

Identify the file and state in diagnostics and saved witnesses. Where a
result depends on a branch, also identify its final state. The state at
which a rule was violated may be earlier than the one that settles the check.

## 7. Why this notation

**One way to describe a population.** A history could have had a block of its own, with a list of steps. We
considered it, and also a shared section for what several states have in common. Both add a second
place where facts can stand, and a reader of one state has to know what the
place means. With `after` and `like` there is only the state, and what it
refers to is written in its first line.

**Two words and not one.** `after` and `like` take the same facts, and differ in what
they claim. A variant in which another person borrowed the bicycle is a good test of a definition. It would be
an error if it were read as a change of the loan.

**The position in the file.** A state that continued the one above it would change
its meaning when somebody moved it, and could not have two futures.

**Changes and not whole populations.** The alternative is to repeat everything in each
state. Then what stays the same has to be compared by the reader, and what changes is hard to see.
Taking over whatever is not changed is the usual answer to
the [frame problem](#prior-work).

### Prior work

- Benevides, Guizzardi, Braga and Almeida (2010),
  [Validating modal aspects of OntoUML conceptual models using automatically generated visual world structures](https://doi.org/10.3217/jucs-016-20-2904).
  Worlds with one predecessor each, branches, and individuals that exist without gaps. The conditions of §3 follow it.
- Guerson and Almeida (2016),
  [Representing dynamic invariants in ontologically well-founded conceptual models](https://doi.org/10.1007/978-3-319-39429-9_19).
  Constraints over such worlds, which a later version of the axioms could express.
- Reiter (2001), [Knowledge in Action](https://doi.org/10.7551/mitpress/4074.001.0001), and Gelfond and Lifschitz (1993),
  [Representing action and change by logic programs](https://doi.org/10.1016/0743-1066(93)90035-f).
  What an action does not change persists.
- Gogolla, Hamann, Hilken, Kuhlmann and France (2014), *From Application Models to Filmstrip Models: An Approach to
  Automatic Validation of Model Dynamics*, Modellierung 2014. A sequence of UML object diagrams as one, to test constraints on change.
- The runs of Quint and the traces of Forge are tests in this sense too. Gherkin's `Background` is a shared
  section of the kind that §7 leaves out.

## 8. In which order to build it

### Standalone states

1. Several independent states in one file, with state selection and diagnostics.
2. `like` and `without`, including simultaneous replacements, recomputation
   and variants of invalid descriptions.

Both steps use the standalone evaluator. They can ship with the existing
proof theory. Where the tools previously identified a population by file,
also give the state name.

The preview implements both, with the codes of [§6](#diagnostic-codes) from `duplicate-state-name` to
`state-reference-cycle` and from `without-no-base` to `withdrawal-conflict`. A state with `after`
is a `syntax-error` there, which says that a state cannot follow another one yet.

### Between steps 2 and 3, keep proofs about standalone states

The prover still reasons about one population. Make that assumption
explicit in its inputs, results and caches. Only independently checked
standalone populations can supply witnesses. Keep conclusions that depend
on standalone typing or presence from simplifying a history check.
The [prover preparation](logic-exports.md#preparing-the-standalone-prover)
specifies the work and its acceptance tests.

The preview implements this stage. The standalone relay proof and Ana
redundancy result coexist with the contrary observations in the simulator
preview, including after the prover reuses a cached answer. A request for
a history proof is rejected. The prover still has no representation of time.

### Checking supplied histories

3. `after`, with persistent identities, classifier lifetimes, settled links,
   transition expectations and the checks of `const`, `addOnly` and rigidity
   that [histories](temporal-integration.md#6-a-path-to-integration) already
   have. Reject an individual that comes back after a gap.
4. `since`, with pending checks and evidence evaluated separately on each branch.

These steps belong to `check` and `evaluate`. The author supplies the history.
Both steps can ship while `prove` and `examples` still handle only standalone
states. For instance, `check` can exhibit Ana's death in a supplied history
without asking a solver whether such a history exists.

### Later temporal work

- **Language and evaluation.** Add [constraints on pairs of observations](temporal-integration.md#first-extension-for-change-constraints)
  in `.axioms` and check them on supplied steps. This can proceed independently
  of a temporal prover.
- **Proof and search.** Add [temporal reasoning](logic-exports.md#temporal-proof-and-search)
  for admissible transitions and histories, including reachability, induction,
  generation of histories and exports that represent time explicitly.

Neither is a prerequisite for steps 1–4. General temporal operators remain
separate work.

## 9. Open points

- **Participation at a transition.** If a participant disappears in the step in
  which an event begins, is presence in the preceding state sufficient evidence
  of overlap, or must the history show the participant while the event is occurring?
- **Dated facts.** Should an axiom document also have a way to give a
  fact at a particular date, independently of the supplied observations?
- **Separate spells in a role.** If a person leaves a role and later returns,
  which obligations, if any, carry over from the earlier spell?
- **States of other files.** `after` and `like` could name them if a workspace had one name for each state.
- **Situations.** One can cease to obtain and still be part of the history. Is `without` the word for that?
- **Ceased to exist at an unknown time.** A value for `@end` says that an individual
  [has ceased to exist](temporal-integration.md#what-has-ceased-to-exist), and in an `after` state so
  does `without`. How does a standalone state say it of a runner whose date of death is unknown?
- **Dates and durations.** A state could give the interval or instant at which it holds,
  so that ages and deadlines can be checked against it.
- **Syntax for change constraints.** How should a `transition` declaration
  specify introduced or departing receivers and delimit predecessor expressions?
