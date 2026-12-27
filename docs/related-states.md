# Related states: a later one, and a variant of one

**Proposal · Not implemented**

[States](instances-extension.md#2-states) · [Temporal interpretation](temporal-integration.md#4-temporal-interpretation)

A `.state` file holds one state today, and that state is related to no other.
Two things are missing. A test often needs a state that differs from another
one in a single fact. And `const`, `addOnly` and historical roles say what
can change from one state to the next, which one state cannot show. This
document proposes a notation for both. It changes nothing in the meaning of a state.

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

A state now describes the fleet at one time. The other states refer to it with the new notation.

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
| `individual r: Relay since First` | The event completes here, and was already occurring in First |

Each of these states is complete. `Second` says who exists in it and what holds in it,
partly by reference to `First`. It is evaluated, queried and tested as any other state.

## 2. What a state takes from another

These rules are the same for `after` and `like`.

- **What is taken.** The individuals, the types that the state introduces, and every
  membership, link and attribute value that holds and is not computed. What a definition
  or a derived relation gives is computed again. `Second` has no borrower Ana,
  because `First` never stated that she is one.
- **What holds, and not how it was written.** Suppose `First` says `Ana.loans = {L1}`. In `Second` it is still
  true that L1 is a loan of Ana. That it is the only one is not carried over, so `L2 in Ana.loans` is allowed there.
- **`=` replaces.** `L1.borrower = Cy` gives the whole value, so Ana is no longer
  the borrower. `in` adds a value to those that are there. `no Ana.loans` takes all of them away.
- **`without` takes back** an individual, a membership or a link. Several go in one list,
  as for the two [weddings](#52-two-weddings-of-which-one-has-a-vow) in `without W, X`. What is not there cannot be taken back.
- **Nothing else follows.** If Ana ceases to exist, her loan does not go with her. The
  state violates the multiplicity of `Loan.borrower` until it says `without L1` too.
- **Expectations are not taken.** Each `expect` is about its own state.
- **Only a name can be changed.** An individual without a name stays as it is.
  To change it later, give it a name where it is declared.
- The other state is in the same file, and has the same ontology. A state cannot be related
  to itself, directly or through others.

## 3. `after`: the same world, later

`Ana` in `Second` is the same person as in `First`. That is what `after`
adds to the rules above, and it brings these conditions.

1. **One predecessor.** Two states can follow the same one, as `Second` and
   `HandedOver` do. They are alternative futures, and nothing said in one is true
   in the other. No state follows two.
2. **Existence without gaps.** An individual that has ceased to exist does not come
   back, so its name is not available again in the states that follow.
3. **What cannot change does not.** Compare each state with its predecessor.
   A `const` member keeps its value, an `addOnly` one keeps those it had, and nothing loses
   a rigid type. A step can violate this on purpose, as in `expect violation of const Loan.borrower` or
   `expect violation of addOnly Person.graduations` in the ontology of [§5.4](#54-marys-graduation). Any other violation of a rule of the language is expected by its code,
   as in `expect violation of "rigid-classification-changed"`.
4. **The past stays.** An event that has completed cannot be taken back with
   `without`, and its links outlast its participants. After Ana's death
   she is still one of the runners of the relay
   ([settled participation](temporal-integration.md#settled-participation)). A process ends with `without`,
   as in the wedding below. It never becomes an event.
5. **A possible world.** No state follows one that violates an axiom, whether or not the violation is expected.

A state after another holds later, at no particular distance. What
happens in between is not described. Everything that changes in one step changes together. Dates are
those that the attributes give.

**Events.** An event that a state introduces has completed there. It began
and ended since the predecessor, and whoever existed in either of the two states could take
part in it. `since` says that it began earlier: it was already occurring in the named state,
which has to be one of those before. This matters in two ways.

- A participant may have died before the event was over. `since` says from which state on
  a participant is looked for.
- A part may have completed before its whole. The first leg of a relay belongs to a relay
  that no state has yet. A state later on supplies it, and `since` says that the relay was occurring by then.
  The multiplicity of the whole then waits until the relay completes
  ([when multiplicities apply](temporal-integration.md#when-multiplicities-apply)).

## 4. `like`: a variant for a test

`LentTwice` starts from what `First` says and adds a loan. It is another
description, and neither state comes before the other. No rule about change applies. So
`L1.borrower = Cy` in a variant is no violation of `const`. It says that Cy borrowed the bicycle from the beginning.

In the first version, `like` cannot name a state that is `after` another one. Such a state can
have links to individuals that no longer exist. A variant without the past would have no evidence of them.

## 5. Four histories

The results below are those of the preview today, given the same
populations as [histories of the simulator](examples/fleet/README.md#supplying-the-signature),
one for each branch.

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
Whoever ran a leg ran in the relay, and stays a `RelayRunner` for life.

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

The relay ends with its last leg, so no state has it before `Finish`.

```tonto
state Start of race {
    individual Ana, Bo, Cy, Di: Person
}
state First after Start { individual l1: Leg { runner = Ana } }
state Second after First { individual l2: Leg { runner = Bo } }
state Third after Second { individual l3: Leg { runner = Cy } }

state Finish after Third {
    individual l4: Leg { runner = Di }
    individual r: Relay since First { legs = {l1, l2, l3, l4} }
    expect: FourRunnerRelay(r) and RelayRunner(Ana)
}

state Later after Finish {
    without Ana
    expect: Ana in r.runners
    expect: not Person(Ana) and not RelayRunner(Ana)
}
```

Without `since First`, the state `First` would have a leg that belongs to
no relay. That violates the `[1]` before `<>--`, which gives each leg its relay.

### 5.4 Mary's graduation

Graduating is an event with one or more graduates. `Graduate` is a historical role: whoever has graduated has it from then on.

```tonto
ontology university

kind Person
event Graduation
@participation relation Person (const graduates) [1..*] -- graduatedIn -- [*] (addOnly graduations) Graduation
historicalRole Graduate specializes Person derivedFrom Person.graduatedIn
```

```tonto
state Student of university {
    individual Mary: Person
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

// Another future: Mary dies during the speeches.
state Speeches after Student { without Mary }

state Awarded after Speeches {
    individual G2: Graduation since Speeches { graduates = Mary }
    expect: G2.graduates = {Mary}
    expect: no Graduate.instances
}
```

`G2` was occurring in `Speeches`, so it began in the step in which Mary died,
and she took part. Without `since`, it would have begun after her death. The
participation would then lack its evidence (`missing-endpoint-evidence`).

## 6. Grammar

These productions extend [those of a state](instances-extension.md#43-grammar).

```ebnf
states         ::= stateDecl+
stateDecl      ::= "state" name ("of" | "after" | "like") name "{" stateItem* "}"
stateItem      ::= individualDecl | localType | fact | expectation | removal
removal        ::= "without" removed ("," removed)*
removed        ::= qualifiedName | predicateName "(" ground ("," ground)? ")"
individualDecl ::= "individual" (names (isA typeList)? | ":" typeList) since? body?
since          ::= "since" name
violation      ::= … | ("const" | "addOnly") qualifiedName
```

Only a state with `of` names its ontology. The others have that of the state they name. The four new
words can still be used as names.

## 7. Why this notation

**One construct.** A history could have had a block of its own, with a list of steps. We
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

1. Several states in one file, `like` and `without`. No rule about time is needed. The commands
   need a way to say which state a query is about, such as `--state=Second`.
2. `after`, with the checks of `const`, `addOnly` and rigidity that
   [histories](temporal-integration.md#6-a-path-to-integration) already have. The preview does not yet reject an
   individual that comes back.
3. `since`, and the parts that wait for their whole.

## 9. Open points

- **Individuals of the axioms.** Ana is declared in the axioms of the fleet. A
  [history](temporal-integration.md#domain-and-scope-of-facts) needs no instant at which she exists. A state on its own always
  has her. Can a later state say `without Ana`?
- **States of other files.** `after` and `like` could name them if a workspace had one name for each state.
- **A leg on two branches.** If the relay completes on one branch and is never
  mentioned on another, does the first leg lack its whole on the other one?
- **Situations.** One can cease to obtain and still be part of the history. Is `without` the word for that?
- **Dates.** A state could give the date at which it holds, so that ages and deadlines are checked against it.
- **Axioms about change.** An invariant could compare a state with its predecessor, as in
  `before.fee <= fee`. See [how a formula could cross instants](temporal-integration.md#5-how-a-formula-could-cross-instants).
