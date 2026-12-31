# Exports to languages of logic

An ontology and its axioms can be handed to a tool that reasons in another
language. Each export takes an ontology, the axioms its header lists and those that its imports bring along, and optionally one state.
For OWL and SHACL, see [axioms in the gUFO export](gufo-mapping.md#19-axioms).

| Export | File | What it is for |
|---|---|---|
| [Datalog](#2-datalog) | `shop.dl` | A Soufflé program that computes what follows from the facts and lists what they violate. |
| [Alloy](#3-alloy) | `shop.als` | A model for the Alloy Analyzer, which finds situations that the axioms admit and counterexamples to what one expects of them. |
| [TPTP](#4-tptp) | `shop.p` | A problem for a theorem prover such as Vampire or E, which shows that something follows from the axioms in every state. |
| [SMT-LIB](#smt-lib) | `shop.smt2` | A problem for cvc5 using finite sets, relations and cardinalities. |

```sh
tonto datalog shop.tonto --write        # shop.dl beside shop.tonto
tonto datalog monday.state --write      # monday.dl, with the facts of the state
tonto datalog monday.state --query=Customer.instances
tonto alloy shop.tonto --write          # shop.als
tonto smtlib shop.tonto --write         # shop.smt2
tonto tptp shop.tonto --write           # shop.p
tonto tptp shop.tonto --query='all p: Purchase | Customer(p.buyer)'
```

`--axioms=<file.axioms>` replaces the listed axioms, and `--out` and
`--out-dir` write elsewhere. Without any of these options the file goes to
stdout. The editor has the same exports as commands, on an ontology or on a
state, and agents have `tonto_translate`. A file with several standalone
states gives one export per state. Select one with `--state=<name>` or
the tool's `state` parameter. All of them follow the
[rules for every export](ontology-publication.md#11-exports-and-publication).

To check a state, `tonto evaluate` needs no other tool. To find out whether the
conjectures of an ontology hold in every state, [`tonto prove`](#5-proving-a-conjecture)
runs a prover and reads its answer, and [`tonto examples`](#6-showing-an-axiom-by-examples) lets it
find states that show what each axiom says. An export is for
running the axioms on data that lives elsewhere, for searching for states or
proofs, and for comparing the evaluator with an independent engine.

Sections 1–7 describe the current tools. Here “every state” means every
standalone state in the translated theory. `prove`, `examples`, `datalog`,
`alloy`, `tptp` and `smtlib` accept `--scope=standalone` and default to it. The API
and agent tools take the same value as `scope`. Other scopes are rejected
before consulting a prover or its cache. To check a supplied history, use
`tonto evaluate` with `--at`.

Reports and generated logic files say `Scope: standalone states.` The JSON
report carries `"scope": "standalone"`, as does each ontology's proof
result, including its examples. The scope applies to every conclusion in
that result. [Section 8](#8-proposal-for-related-states) explains the
boundary and the proposed extensions for histories.

## 1. What every export starts from

The axioms are checked first, as `tonto check` does, and an error stops the
export. They are then resolved into first-order formulas, once for all formats:

- Every name has become a type, a relation or an attribute. An end is read
  through the canonical direction of its relation.
- An expression that denotes a set has become the condition for one value to be
  in it, so `Ana.purchases.total` becomes "some purchase of Ana has this total".
- `let`, the implicit `self` and the auxiliaries of a `context` are gone.
- A definition that depends on itself through the end of a relation is replaced
  by its [independent evidence](relational-extension.md#831-resolving-an-endpoint-dependency).
  The condition as written is then checked against the result.

The formulas say what the ontology declares as well: natures and
specializations, generalization sets, multiplicities, subsetting and
redefinition, and the grounds of derived relations and historical roles. They also say
[what holds of the individuals of every ontology](relational-extension.md#95-evaluation-order):
no cycles in parthood, constitution, inherence and historical dependence, relators
that bind two individuals, extrinsic modes that depend on something other than
their bearer, and the order of beginnings and ends. Each is included only where the
declarations leave room for breaking it. A fact among the axioms holds in every standalone state and gives all the
values that there are, so `no zero.previous` is a condition too.

Alloy and TPTP both check [joint classification](instances-extension.md#37-identity-and-joint-classification)
against the exported type hierarchy. When an individual belongs to two types
that share no supertype, it must also belong to a declared common subtype,
unless a definition establishes one of the memberships. The Alloy ontology
export makes this a fact for every command. Both formats report the condition
when checking an exported concrete state.

A [conjecture](relational-extension.md#2102-conjectures) is resolved like an
invariant and kept apart from everything else. Each format asks about it and
none assumes it. An [independence claim](relational-extension.md#2103-independence-claims) is
kept apart too. It takes two situations to answer, which only the model for Alloy looks for. The other formats
withhold it, with a warning, and so does every format that is given a state.

What a state says of a defined type or relation is a claim. It is never used
as evidence for itself (instances-extension.md, 2.9).

These conditions are reported, under the name of the format.

| Code | Severity | Meaning |
|---|---|---|
| `datalog-axiom-withheld` | warning | An axiom has no counterpart in the language. The message says which and why. Any axiom that depends on it is withheld too, and has a message of its own. |
| `datalog-numbers-approximated` | information | The numbers of the language can differ from those of the axioms, which are exact. |
| `tptp-closures-approximated` | information | Paths of any length, as in `parent+`, are described in part. |
| `smtlib-axiom-withheld` | warning | A statement or query uses an unsupported feature. The file lists the omissions. |
| `smtlib-numbers-approximated` | information | Rational attributes use real values. Pure counts and integer arithmetic stay integral. |
| `tptp-sums-approximated` | information | Sums of any number of things, as in `sum i: items \| i.price`, are described in part. |

See [§8](#8-proposal-for-related-states) for the proposed scope of proofs and exports over histories.

## 2. Datalog

The program is written for [Soufflé](https://souffle-lang.github.io/), and
was tested with version 2.5.

```sh
souffle -D - monday.dl
```

`violation` lists what is wrong, with the code of the rule, the name of the
axiom and the counterexample. An empty table means that the state satisfies
everything. Each defined type, relation and attribute is printed as well, and
`answer_1` holds the values of the first query.

| In the ontology and its axioms | In the program |
|---|---|
| A type | A relation with one column, such as `Customer(x)`. |
| A relation, an attribute | A relation with two columns, such as `borrows(x, y)` or `Order_total(x, y)`. |
| A fact about something ordinary | A fact, with rules for the types and relations above it. |
| A fact about something defined | A fact of `claimed_Customer`, which a violation compares with `Customer`. |
| A definition | Rules for its relation, one for each alternative. Nothing else adds to it, so together they are an `iff`. |
| An invariant, a multiplicity | Rules for `violation`, which find its counterexamples. |
| `all`, `no`, and negation inside a condition | A relation `some_1` with the exceptions, and its absence. |
| `#e` | `count`, over a relation that lists each value once. |
| `sum i: items \| i.price` | `sum`, over a relation `added_1` that has a row for each combination of the variables, so that equal numbers all count. |
| `min`, `max` | A value such that no other one comes before or after it. |
| `parent+` | A recursive relation, `reaches_parent`. No other rule is recursive, since a circular definition is refused before. |

If the axioms have conjectures, `refuted` lists each one that the facts refute,
with the counterexample. It is empty while `violation` has anything but a failed
expectation, since facts that break an axiom are no counterexample.

An ontology without a state gives the same program with the individuals of the
axioms only. Append facts to it, or load them with `.input` directives.

**Differences from `tonto evaluate`.** The evaluator stops once a kind of
violation makes the rest meaningless, so a program can list more violations
for the same state. Where the axioms use only whole numbers, both calculate
exactly. A decimal or a division makes Soufflé calculate in binary floating
point, where 0.1 + 0.2 is not 0.3, and `datalog-numbers-approximated` says so. An axiom that puts
together a new value of a datatype, such as `Bill { due = …, amount = … }`, is
withheld if no fact gives that value, since a rule selects among the values that there are.
Whatever depends on such an axiom is withheld too.

The [Datalog study](datalog-semantics.md) derives these rules and says why a
circular definition has to be resolved before they can be written.

## 3. Alloy

The model is for the [Alloy Analyzer](https://alloytools.org/), and was tested
with version 6.1. It opens in the Analyzer's window, where the *Execute* menu
lists the commands at the end of the file.

**An ontology** becomes a model of the situations that it admits. Its commands
look for one:

- `run example` finds a situation in which every condition holds.
- `run Customer_possible` finds one that has a customer. Where there is none,
  the axioms and declarations exclude customers, or the scope is too small.
- `check oneBikeEach_follows` looks for a counterexample to the conjecture
  `oneBikeEach`. A conjecture without a name is `conjecture_1`, by its place
  among them, with its formula in a comment.
- `run severalBikes_can_be_true` and `run severalBikes_can_be_false` look for the two situations of the
  independence claim `severalBikes`. Where Alloy finds both, the axioms leave it open.

To test something else that should follow from the axioms, add a command such as

```alloy
check { valid implies all p: Purchase | p.buyer in Customer } for 4 but 8 Thing, exactly 8 Number
```

with the scope of the other commands. A counterexample is a situation that the
axioms admit. Finding none is evidence within that scope and no proof.

**A state** becomes a model with one instance, which has the facts of the state.
`check everything_holds` tests it, and one command for each condition tells
which of them fails. For a conjecture, `check oneBikeEach_holds` finds the state
if it is a counterexample. `run state` shows it. With `--query`, the functions
`answer_1`, `answer_2` and so on hold the answers, and the evaluator of the
window prints them.

| In the ontology and its axioms | In the model |
|---|---|
| An ultimate sortal | A signature of its own, `sig Person extends Thing`. |
| Another type | A subset, `sig Customer in Person`. |
| A relation, an attribute | A field of its source, named after its end, its relation or its target. |
| A definition | A fact, such as `Customer = { customer: Person \| some buyer.customer }`. |
| An invariant, a multiplicity, a generalization set | A predicate, after a comment with the code of its rule. `valid` is all of them. |
| A path in an expression | A join: `sale.buyer.age`, and `buyer.customer` for the end at the other side. |
| `parent+` | `^parent`. |
| `sum i: items \| i.price` | `sum i: order.items \| i.price`, with integers. In a state, whose numbers are atoms, an axiom with a sum is withheld. |
| An individual | `one sig Ana`. |
| A type that is an instance of another | `one sig Mountain_type`, with the fields `types` and `specializes`. They are there only if the ontology has types of types or an axiom speaks of types. |
| A datatype with attributes | A signature in `Data`. Two values with the same attributes are one. |
| An enumeration or a datatype below a class | A subset of the class, as in `sig LetterGrade in Grade`, with `one sig LetterGrade_A` for each literal. A fact says that there are no others, and that two values of a datatype with the same attributes are one. |
| A string, a date or a number | An atom such as `Number_18`. |

A model of an ontology with an individual, a category or a role that no
declared ultimate sortal covers has the signature `Other` for what other
ontologies bring along.

**Numbers.** Alloy has few integers and no decimals, so an export avoids them
where it can. A number that is only compared is an atom, and the field
`next_number` leads from each to the one that follows. A model of an ontology also
has atoms between the numbers that its axioms mention, as in
`Number_between_0_and_18`, so that a situation can have such a value. Dates and
times are the same.

In a state every number is known, so its sums and products are listed in fields
such as `added`, and are exact. In a model of an ontology, a number that an
axiom calculates with or that a count is compared with is an integer of Alloy.
Where the axioms mention decimals, each unit stands for a fraction, such as a
tenth. `alloy-numbers-approximated` says which numbers there are: a command
misses the situations that need others, and one can raise the number before
`Int` to look further. An axiom that calculates with a number above 500 is
withheld. What it defines is then left open, so that a situation can appear
which that axiom would exclude.

**Other differences.** The values of an `ordered` attribute are a set, without
their order. The commands of an ontology look at no more things than their scope
says. It is chosen so that every type can have an instance as far as the
multiplicities say.

## 4. TPTP

The problem is in the typed first-order form of
[TPTP](https://tptp.org/), TFF, which most theorem provers read. It was tested
with [Vampire](https://vprover.github.io/) 5.1 and
[E](https://www.eprover.org/) 3.2.

```sh
tonto tptp shop.tonto --query='all p: Purchase | Customer(p.buyer)' > question.p
vampire --mode casc question.p
eprover --auto -s question.p
```

**An ontology** becomes axioms for its declarations, definitions and
conditions, including joint classification in the exported type hierarchy.
Unnamed individuals can exist, and facts about them are open wherever the
axioms leave them open. A query that is true or false becomes the goal, and
`Theorem` means it holds in every model of those premises. Without such a query the goal is that all conjectures of the axioms
hold. Each has a name in the file, as in `oneBikeEach <=> …`, so if there is
no proof, replace the goal by one name at a time to see which of them
follow. `CounterSatisfiable` means that one does not. One can also write a
goal by hand:

```tptp
tff(goal, conjecture, ! [X: thing]: (customer(X) => person(X))).
```

[`tonto prove`](#5-proving-a-conjecture) asks about each conjecture by itself.
Its entailment search leaves room for importing ontologies to declare further
common subtypes. It checks candidate counterexamples against the current
ontology before reporting a refutation. A theorem that uses the TPTP export's
joint classification axioms applies to that exported hierarchy.

Without a goal a prover looks for a contradiction, so leave the last line out to
ask for one. From axioms that contradict each other every conjecture follows. `Unsatisfiable` means
that no state satisfies the axioms. To find out whether there can be a customer,
ask for a proof that there is none, `! [X: thing]: ~ customer(X)`.

**A state** determines everything: each type, relation and attribute has
exactly the extension that the state gives it. Each condition has a name, as
in `grownUp <=> …`, and the goal is that all of them hold. A conjecture
of the axioms has a name there too, and is not in the goal. For a state
that violates one, a prover finds no proof, and most often runs until its time
limit. Replace the goal by one of the names, or by its negation, to see
which. `tonto evaluate` says it at once. With `--query`, the predicates
`answer_1`, `answer_2` and so on hold of the answers, and queries that are true
or false replace the goal.

| In the ontology and its axioms | In the problem |
|---|---|
| A type | A predicate, `customer(X)`. |
| A relation, an attribute | A predicate of two arguments, `bindsBuyer(X, Y)` or `person_age(X, Y)`. |
| A nature | A predicate, `functional_complexes(X)`. No two natures have an instance in common. |
| An ultimate sortal | An axiom such as `person(X) => ultimate_sortal(X) = person_type`, so that nothing has two. |
| A definition | An equivalence, `customer(X) <=> …`. |
| An invariant, a multiplicity, a generalization set | An axiom, after a comment with the code of its rule. |
| `#e` | A bound such as `#e >= 2` says that there are two different ones. Any other count is a function, `number_of_loans(X)`. |
| `sum i: items \| i.price` | A function, `sum_of_price(X)`. `min` and `max` become a condition: a value that something has, and nothing a smaller or a greater one. |
| `parent+` | A predicate, `parent_plus(X, Y)`. |
| An individual | A constant, `ana`. Different names are different things. |
| A type as a thing | A constant, `mountain_type`, with the predicates `instance_of` and `specializes`. |
| A datatype with attributes | A predicate on the sort `value`. Two values with the same attributes are one. |
| An enumeration or a datatype below a class | A predicate on things, as for a type. An axiom says that the instances of the enumeration are its literals, and another that two values of a datatype with the same attributes are one. |
| A string, a date, a literal of any other enumeration | A constant, `text_Oslo`, of a sort with that name. Dates and times have an order, `earlier_date`. |

Words begin in lower case in TPTP, where a capital marks a variable. A comment
beside a declaration gives the original name if it differs.

**Numbers** are the rationals of TPTP, `$rat`, so 0.1 is `1/10` and
calculations are exact. They need a prover that calculates, such as Vampire. E
does not know the order of numbers, and refuses a file in which something is
calculated or a count is a function.

**Counts** are exact too. In a state the function adds up what the condition
selects. In an ontology an axiom numbers what is counted from one to that many,
so that a prover can go from a count to the things and back.

**Sums** cannot be defined for any number of things in first-order logic. The problem of an ontology says
what a sum is of nothing, of one thing and of two, that it is no less than any part of it if all parts
are positive, and which of two sums over the same things is greater if the parts of one are. Whatever a prover derives
from this holds. It cannot find that two sums are equal because one splits up the other, and
`tptp-sums-approximated` says so. For a state the sums are exact, unless a state gives more than 1000
amounts, or only the axioms say which numbers are added. They are exact in each
[counterexample](#5-proving-a-conjecture) that `tonto prove` finds.

**Paths of any length.** No first-order axioms can say that `parent+` has the
pairs with a path and no others. The problem of an ontology says that every
path counts, that paths join, and that each begins and ends with a step.
That what holds of each step can hold of every path takes a proof by induction,
which no prover finds by itself. The problem has an axiom of that form for whatever an
invariant says of one step, as in "a parent is older", and for whatever a
conjecture says of a path. Whatever a prover derives from all this holds. A
situation that it finds as a counterexample can have a path that never arrives, and
`tptp-closures-approximated` says so. Where a path
goes through some of the relations of another one, as `divisions+` does through
one of all the parthoods, an axiom says that its pairs are among those of the other. The rule that nothing is a part of
itself is about all of them together, and applies to `divisions+` for this reason.
Where the axioms only exclude cycles, as
`acyclic parent` does, nothing is lost. For a state the pairs are exact.

As in the other formats, the values of an `ordered` attribute are a set.

### SMT-LIB

```sh
tonto smtlib shop.tonto --query='all p: Purchase | Customer(p.buyer)' --write
cvc5 shop.smt2
```

The SMT-LIB export uses the finite sets and relations of
[cvc5](https://cvc5.github.io/). Exporting needs no solver. A class has a
set of instances and, when types are individuals, its own identity. Two
types can have the same extension. A power type includes its base and
all its specializations. Membership in a named classifier agrees with
membership in its extension. Relations are sets of pairs. Navigation uses
existential quantification or joins, and paths use transitive closure.
A count uses `set.card`. A filtered count may introduce a set for each
combination of its free variables. The SMT-LIB theory leaves population size unbounded.

Without a formula query, an ontology asks whether any conjecture can fail,
and a standalone state asks whether any check or expectation fails. One
or more formula queries replace those goals. A set query defines an
`answerN` membership predicate. With no translated goal the file checks
satisfiability of the premises alone. Named assertions allow inspection
with `cvc5 --dump-unsat-cores shop.smt2`.

Read the diagnostics before using the result. A goal and `unsat` exclude
a counterexample in the translated theory, which can itself be inconsistent.
A `sat` result supplies a candidate model. Validate it in Tonto. An
`unknown` result settles nothing. Rational attributes use real values,
and sums, structured values, enumerations and temporal values can cause
omissions. A warning identifies each withheld statement. An independence
claim needs two searches. Use `tonto prove` for those.

## 5. Proving a conjecture

```sh
tonto prove shop.tonto
tonto prove shop.tonto --conjecture=onePurchase
tonto prove shop.tonto --query='all p: Purchase | Customer(p.buyer)'
```

`tonto prove`, and `tonto_prove` for agents, give the TPTP problem of an ontology to
[Vampire](https://vprover.github.io/), and say what follows from its axioms:

```text
The axioms of shop are consistent, every type can have instances, and every relation and attribute can have values.
rules.axioms:4:1  proved  grown
    From the invariant adult (line 3).
rules.axioms:5:1  refuted  onePurchase
    The axioms admit a state in which it is false:
        state OnePurchaseFails of shop {
            individual customer1: Person {
                age = 18
            }
            individual product1: Product
            individual purchase1: Purchase {
                buyer = customer1
                product = product1
            }
            individual purchase2: Purchase {
                buyer = customer1
                product = product1
            }
            expect violation of onePurchase
        }
1 proved, 1 refuted
```

Vampire is a separate program, which `brew install vampire` installs. The
command looks for `vampire` on the path. The environment variable `VAMPIRE`
can name another file. The exit status is 0 if the axioms are consistent, nothing that the
ontology declares is impossible and everything asked about is proved, 1 if not, and 2 if the question
could not be asked because of an invalid model or request. Missing provers leave unresolved questions undecided. If the axioms calculate, a second program, Z3, [helps if it is
installed](#56-axioms-that-calculate). `--time` gives the seconds for each question, 10 if absent, and
`--json` the whole answer.

**In the editor**, **Prove** above a conjecture asks about that one, and **Prove
all** above the header of the axioms asks about all of them, about [independence claims](#54-independence-claims), about contradictions,
and about types, relations and attributes that are impossible. **Tonto: Prove Conjectures** does the latter
from the ontology too. The question is about the texts as they are on the
screen, saved or not. The verdict then takes the place of **Prove**, and a click on it
shows the statements that the proof uses, or opens the counterexample as a new
state, or tells why there is neither. A refuted conjecture also gets the warning `conjecture-refuted`,
unless a saved state [says that it is meant to refute it](relational-extension.md#2102-conjectures). After an edit, whatever is [still known](#53-what-stays-known-after-a-change)
stays, and Vampire is asked only about the rest. If axioms exclude something, **Why there can
be no …** beside the verdict lists them, and each has a warning in **Problems** that links to the
others. **Prove all** also finds the [invariants that say nothing new](#52-invariants-that-say-nothing-new). The output channel **tonto Proofs** has the whole answer, with the version of
Vampire that gave it, and of Z3 if that is installed. While they run, **Proving with Vampire…** stands above the conjecture. If Vampire
is not installed, a message says so. Nothing else answers in its place.

Several clicks run at the same time. Each question takes two processes, one that looks for a proof and one that looks for a
state. All questions of the editor together have at most half of the processors, and no more than eight processes. Z3 has
up to three more for a question, for a second at most while Vampire is at work. A
click that finds them all in use shows **Waiting for Vampire…**, and its time begins only when its turn comes. It does
not have to wait for all the questions of a **Prove all**, but only for the next one that is done. **Stop** ends what it stands
beside: one conjecture or example, or above the header everything that **Prove all** asks. What was answered until then is kept.

**The axioms come first.** Anything follows from axioms that contradict each
other. The command therefore looks for a state that satisfies them, or a proof
that there is none. A contradiction is reported with the axioms that it takes, as a
[conflict](#51-which-axioms-are-in-conflict), and no conjecture is examined. If neither is found, the answer says that a proof
may mean nothing.

**Types without instances come next.** The command looks for situations in which
the types have instances, or a proof that one of them can have none. Such a type is
reported as `impossible`, with the
[axioms and declarations that exclude it](#51-which-axioms-are-in-conflict). This finds
what [`type-always-empty`](relational-extension.md#101-types-without-possible-instances)
does not: a contradiction between two amounts, or one that involves other individuals.

**So do relations and attributes without values.** Every type can have instances while a
relation between them cannot hold. Here one invariant says that whoever is supervised is over 17, and
another that they are under 12:

```tonto
ontology club axioms rules

kind Person { age: number }
subkind Adult specializes Person
relation Adult [0..*] -- supervises -- [0..*] (supervised) Person
```

```tonto
axioms rules of club

invariant onlyAdults: all a: Adult, p: a.supervised | p.age > 17
invariant onlyChildren: all a: Adult, p: a.supervised | p.age < 12
```

A state without any supervision satisfies both. The answer reports the relation:

```text
The axioms of club are consistent only without a value of Adult.supervised.
club.tonto:5:48  impossible  Adult.supervised
    Excluded by the invariant onlyAdults (rules.axioms:3), the invariant onlyChildren (rules.axioms:4) and the multiplicity [1] of Person.age (line 3) together.
    If either of the two axioms is left out, there can be a value of Adult.supervised.
1 impossible relation
```

Only what can be absent is asked about: a relation with a minimum of 0 at both ends, and an attribute with a
minimum of 0. Where every instance of a type needs a value, the value is as possible as the type. The
relations and attributes of an impossible type are not reported, since the type is. What specializes an
impossible relation is named with it. A relation without any name is left out, since no axiom can refer to it.

All types, relations and attributes together have the time of one conjecture, and the types come first. What is not
settled by then is named as undecided. With `--conjecture` or `--query`, only those are examined.

**Proved** means that the conjecture holds in every state in the scope of the proof, whatever its size. The
answer names the axioms and declarations that the proof uses. Another proof may use
others. A conjecture such as `all p: Person | p.age > 3 and p.age < 2
implies …` also holds, since nobody satisfies its condition. The answer then is that
it says nothing, and why.

**Refuted** means that the axioms admit a finite situation in which the
conjecture is false. One that you [saved](#55-what-saved-states-settle) is enough. Without it, Vampire looks for one at the same time as for a proof. It
describes the situation without names or values, so `tonto prove` writes a state for it, with
the types of types that it needs,
leaves out what the example does not need, and evaluates it. The conjecture is
refuted if the state satisfies the axioms and makes it false, as `tonto evaluate`
would find. Save the state beside the axioms, and every later check tests it.

The problem for a proof has one sort for all things, as in [section 4](#4-tptp), since an ontology that imports this one can
declare more kinds. The search for a state has a sort for each [ultimate sortal](instances-extension.md#37-identity-and-joint-classification)
instead, as a state is complete and everything in it has one of them. A relation between persons and purchases is
then tried with these only, so larger situations are found, and sooner. A category or a mixin has no sort, whatever it specializes.
What an axiom says of its instances is said of each kind that they can have. A long problem in which this would
repeat too much keeps the one sort, and so does an ontology that has types of types.

Vampire looks for a state with one thing of each sort, then with two, and so on. To find out that eight are too few can take
longer than everything else, since it tries who could share what with whom: a final and two semifinals, each with three
players who play in no other match, take nine persons and nine participations. So Tonto estimates from the multiplicities, the axioms
and the question how many individuals of each kind a state needs. If these are many, or if nothing is found within a second, the search begins
again with that many, and then with twice as many. What it finds is evaluated as any other state. That it finds none says nothing, and
the search from one on has the rest of the time.

If the axioms calculate, as in `total = price * copies`, the search of Vampire has a list of numbers to
try: those in the axioms, their neighbors, and a few others that the calculations lead
to. It leaves out a total that nothing else mentions, since the evaluation adds it. [Z3](#56-axioms-that-calculate) needs no such list.

**Undecided** is everything else, with the reason:

| Reason | What it means |
|---|---|
| No answer in the time given | More time may settle it. |
| The axioms calculate | None of the numbers that were tried gives a counterexample. Others might. [Z3](#56-axioms-that-calculate) often settles it. |
| No finite counterexample | Only a situation with infinitely many things could be one. |
| A kind that the ontology does not declare | The conjecture is false only of an individual that is of no [ultimate sortal](instances-extension.md#37-identity-and-joint-classification) of this ontology, or of two types without a common subtype. No state of the ontology has one. An ontology that imports it could declare what is missing. |
| Days and times | The counterexample has more days, or more times, than there are between two that the axioms name. |
| Not confirmed | The evaluation of the state did not agree with the prover. |

### 5.1 Which axioms are in conflict

Axioms can be consistent for no better reason than that a state may be empty. Here a planet
orbits only stars of its own system, and those are stars of its galaxy. The last invariant says of
each galaxy that one of its planets orbits a star elsewhere:

```tonto
axioms orbits of astronomy

context PlanetarySystem {
    invariant ownStars: planets.orbitedStars subsets stars
}

context Galaxy {
    invariant systemStars: systems.stars subsets stars
    invariant strayPlanets: not systems.planets.orbitedStars subsets stars
}

conjecture nearby: all g: Galaxy, p: Planet | p in g.systems.planets implies p.orbitedStars subsets g.stars
```

No galaxy satisfies all three, so whatever is said of every galaxy holds. The answer says which
statements are in conflict:

```text
The axioms of astronomy are consistent only without an instance of Galaxy or PlanetarySystem.
astronomy.tonto:9:6  impossible  Galaxy
    Excluded by the invariant ownStars (orbits.axioms:4), the invariant systemStars (orbits.axioms:8) and the invariant strayPlanets (orbits.axioms:9) together.
    Then there can be no instance of PlanetarySystem either.
    If any one of the 3 axioms is left out, there can be an instance of Galaxy.
orbits.axioms:12:1  proved  nearby
    It says nothing, since no state can have an instance of Galaxy.
2 impossible types, 1 proved (which says nothing)
```

**None of the statements is superfluous.** A proof can go through more than it needs. `tonto
prove` therefore leaves out one statement after the other, and keeps out those without which there
still is a proof. What remains is a minimal unsatisfiable core. If the time runs out, or the
axioms calculate, a statement stays unless a proof without it was found. There can be other such sets, as
when two axioms say the same.

**One mistake is reported once.** Types that are impossible because of the same axioms share
an entry. The first is the one that takes the fewest statements to exclude. The others need an
instance of an impossible type, as each planetary system here needs its galaxy. Relations and attributes
are reported in the same way.

**The last line tells what would resolve it.** For each axiom of the conflict, Vampire looks for a
state that satisfies all the others and has an instance of the type, or a value of the relation or attribute. The line names the axioms for which there is
one. Which of them is wrong is up to the author. The line is missing if none is enough, since
something else then excludes it too, and if the axioms calculate and Z3 is not installed.

With `--json`, each ontology has its `conflicts`, and a conjecture that says nothing has the index of
the one that is the reason.

### 5.2 Invariants that say nothing new

An invariant can follow from the rest of the ontology. It then excludes no state that the others
admit. With `--invariants`, `tonto prove` lists each one as `redundant`. Without the stray planets, the
galaxies above could have these invariants:

```tonto
context Galaxy {
    invariant systemStars: systems.stars subsets stars
    invariant orbitedStars: systems.planets.orbitedStars subsets stars
    invariant manyStars: #stars >= 2
}
```

```text
orbits.axioms:9:5  redundant  Galaxy.orbitedStars
    Follows from the invariant ownStars (line 4) and the invariant systemStars (line 8).
orbits.axioms:10:5  redundant  Galaxy.manyStars
    Follows from the multiplicity [2..*] of Galaxy.stars (astronomy.tonto:10).
Both redundant invariants can go together.
```

**What it follows from** is reduced as a conflict is, so none of the statements is superfluous. An
invariant can also be true whatever a state says, as `all s: Star | s = s`, or say
nothing, since nothing can satisfy its condition.

**The last line tells which can go together.** Of two that say the same, each follows from the other,
and one has to stay. The later one is taken to be the repetition.

**Redundant is not wrong.** An invariant can state plainly what is otherwise a consequence of
several others. Written as a [conjecture](relational-extension.md#2102-conjectures), it still does,
each state still tests it, and `tonto prove` tells when it no longer follows. It then no
longer gives the impression that it constrains something.

**In the editor**, **Prove all** looks for them too. Those that
[follow for one individual without calculating](relational-extension.md#102-invariants-that-say-nothing-new) get their
hint, `invariant-redundant`, as you type, without Vampire. **Follows from other axioms: show why** above such an
invariant lists what it follows from. This is a hint too, and no warning. The editor marks it with a few dots under
its first letters, and does not list it in **Problems**. Its quick fixes are **Turn into a conjecture, which is tested and constrains
nothing** and **Remove the invariant**, for this one or for all that can go together. Neither is offered where it would cause
an error, as in a state with `expect violation of` an invariant that would be gone.

**What is not listed.** An invariant about something impossible follows from the
[conflict](#51-which-axioms-are-in-conflict), which is what has to be corrected. An invariant such as
`Style.instances = {Firm, Agency}` is not listed either, since the gUFO export and the plain OWL export read from it that nothing
else is a `Style`. All invariants together have the time of one conjecture. If the axioms calculate, that may not be enough without [Z3](#56-axioms-that-calculate), and
the answer says `Whether … follows from the others is undecided.` Such an invariant may or may not be needed. A saved
state that breaks it and nothing else [shows that it is](#55-what-saved-states-settle).

With `--json`, each ontology has `redundant`, with `uses` for each, `isIdle` if it says nothing, `stays` if it has to stay
and `isReported` if `tonto check` says so too,
`undecidedInvariants`, and `needed`, with the `state` that shows it for each.

### 5.3 What stays known after a change

A proof takes time, so no question is asked twice. The editor and the MCP server remember what Vampire
answered, by what each question says. Comments, the layout, the place of a statement and
the names of conjectures and invariants are no part of it. The scope and
the version of its assumptions are part of every key. A saved cache with
either missing or incompatible is ignored, even if the file format is
unchanged.

| What was found | Stays known as long as |
|---|---|
| A proof | every statement that it uses still says the same. Further axioms make no difference. |
| A counterexample | an evaluation finds that the state still satisfies the axioms and makes the conjecture false. This takes no prover. |
| That a type can have instances | the axioms are the same, or an evaluation confirms the state with an instance of it. |
| That an invariant does not follow from the others | the axioms are the same. |
| Undecided | the axioms are the same. With more time, the question is asked again. |

So a change of one conjecture leaves the verdicts on all others as they are. An added invariant
leaves every proof, and each counterexample that satisfies it. An invariant that is turned into a
conjecture is proved at once, if it was known to follow from the others.

**In the editor**, each verdict stays above its conjecture while you write, and is looked at again
when you pause. If a changed axiom takes it away, **Was proved: ask again** or **Was refuted: ask
again** stands in its place. **Prove the rest** above the header asks only what is not known. A proof
that is under way goes on if you edit another conjecture, and stops if the axioms change. What
was found is kept with the other data that VS Code has of the workspace, so it is there after the window was closed.

`tonto prove` in a terminal asks everything anew each time, except what your [saved states](#55-what-saved-states-settle) show.

See [standalone cache requirements](#preparing-the-standalone-prover) and [later reuse across histories](#reusing-results-across-changes).

### 5.4 Independence claims

An [independence claim](relational-extension.md#2103-independence-claims) says that the axioms leave a formula
open. This one is about the [fleet](examples/fleet/fleet.tonto):

```tonto
independence severalBikes: some p: Person | #p.bikes > 1
```

`tonto prove` looks for a state in which the formula is true and for one in which it is false. All axioms are in
force in both searches, and in each it also looks for a proof that there is no such state.

```text
The axioms of fleet are consistent.
fleet.axioms:12:1  independent  severalBikes
    The axioms admit a state in which it is true and one in which it is false.
    It is true here:
        // Independence: severalBikes is true here.
        state SeveralBikesTrue of fleet {
            individual mountainBike1: MountainBike
            individual mountainBike2: MountainBike
            individual loan1: Loan {
                borrower = Ana
                bike = mountainBike2
            }
            individual loan2: Loan {
                borrower = Ana
                bike = mountainBike1
            }
            expect: some p: Person | #p.bikes > 1
        }
    It is false here:
        // Independence: severalBikes is false here.
        state SeveralBikesFalse of fleet {
            expect: not (some p: Person | #p.bikes > 1)
        }
1 independent
```

With `invariant: all p: Person | #p.bikes <= 1` in the axioms, the answer is another:

```text
fleet.axioms:12:1  not independent  severalBikes
    It is false in every state. From the invariant "all p: Person | #p.bikes <= 1" (line 13).
    If the axioms are right, write instead: conjecture notSeveralBikes: no p: Person | #p.bikes > 1
```

What the axioms settle is not open, so either an axiom is wrong or the claim is. If it is the claim, the conjecture
in the last line says what is right: the formula itself where it is always true, and what denies it where it is always
false. In a `context` a claim is about all instances together. What denies it is about one of them, so
it goes outside of the context. No conjecture is given if the formula is settled only because something that it is about is impossible, or if
another statement already has the name.

| Verdict | What it means |
|---|---|
| **Independent** | There is a state for either side, and an evaluation confirms each. |
| **Not independent** | The formula is true in every state, or false in every one. The answer says which, and from which axioms and declarations. |
| **Undecided** | One side or both have neither a state nor a proof that there is none. The answer has the state that was found, and for each other side one of the reasons above. It is also undecided if the formula is settled, but not whether the axioms are consistent. |

If the axioms contradict each other, that is reported instead, and no claim is examined.

A formula with a condition, such as `all p: Person | some p.loans implies p.age > 17`, is true where nothing
satisfies the condition. The search tries to find a state in which something does, for up to 3 seconds. If it finds none, the claim
is still independent, and a comment in the state and the answer say that nothing there satisfies the condition.

The exit status is 0 only if every claim is independent. `--conjecture` takes the name of an independence claim
too. With `--json`, such a claim has `"kind": "independence"` and `sides`, with what was found for `true` and for `false`. If the
axioms settle the formula, the verdict is `refuted`, and `forced` says to what. `instead` then has the conjecture
to write in its place: its `text`, and the `edits` that put it there.

Save the two states beside the axioms. Since each says what it `expect`s, every later `tonto check` tests that
both are still possible, without a prover, and `tonto prove` [need not look for them again](#55-what-saved-states-settle).

**In the editor**, **Check independence** stands above such a claim, and then its verdict. **Show where it is true**
and **Show where it is false** open the states. A claim that is not independent gets a warning, which links to
the axioms that settle it. Beside **Not independent**, **Turn into a conjecture**, or **Turn into a
conjecture that says the opposite**, replaces the claim, and there is a quick fix that does the same. The conjecture is mostly known to be proved
at once. After a change, each state stays as long as an evaluation
confirms it. If one is lost, **Was independent: ask again** takes the place of the verdict.

### 5.5 What saved states settle

A state that you wrote can show what Vampire would have to find. So
`tonto prove` evaluates each saved standalone state of the ontology and
asks Vampire only what is still open. A state declared with `of` and each
resolved `like` variant are evaluated separately. A failure in one does
not disqualify another. A chain that depends on a history never supplies
standalone evidence. A state that satisfies the axioms settles the following.

| In the state | What follows |
|---|---|
| The axioms hold | They do not contradict each other. |
| A type has an instance, or a relation or an attribute has a value | That is possible, and so is everything above it. |
| A conjecture is false, or the formula of `--query` | It is refuted. |
| The formula of an independence claim is true, or it is false | There is a state for that side. |

A state that breaks one invariant, has `expect violation of` it, and is otherwise as it should be settles one thing too: that this
invariant does not follow from the others. If it did, no state could break it alone. With `--invariants`, the answer
says so, and Vampire is not asked:

```text
few does not follow from the others, since Three.state breaks nothing else.
```

[`tonto examples --write`](#6-showing-an-axiom-by-examples) saves such a state for each invariant.

The answer identifies the state and its file. In prose, `Three.state`
suffices for a state named `Three`. Otherwise the name appears alongside
the file, as in `Three (Tests.state)`. In the [example of groups](examples/structures/README.md), one state has a group in which
the order of the operands makes no difference, and another has one in which it does:

```text
The axioms of groups are consistent, every type can have instances, and every relation and attribute can have values.
Rearrangements.state and Turns.state satisfy them.
composition.axioms:27:5  independent  Group.commutative
    It is true in Turns.state, which satisfies the axioms.
    It is false in Rearrangements.state, which satisfies the axioms.
```

No state proves a conjecture, since the next one could refute it. If no saved state does, Vampire is asked.

**Which states count.** Those in the workspace whose header names the ontology. Nobody has to trust them: each run evaluates them with
the axioms as they are now, as `tonto check` does, and one with an error shows nothing. So these do not count:

- a state that breaks an axiom, a multiplicity or another rule, also if it says `expect violation of` it. The exception is the one
  invariant above,
- a state in which something that it `expect`s is not so,
- a state that was valid until an axiom changed.

A state that expects the violation of a *conjecture* does count, since no axiom is broken there. The answer names the states with an
error, so that you know why they made no difference.

**Whether a state is true of its subject** is for you to say. A state in which 4 divides 6 can satisfy every axiom of an order. What it
settles is still right, because the questions are only about what the axioms allow. If it refutes a conjecture and should not be possible, an axiom is missing.
Write in the state what you know of it, as in `expect: d12.lower = {d4, d6}`. The answer says so if a state that it relies on expects nothing.

**If a proof and a state disagree**, one of them is wrong, and so is Tonto or Vampire. `tonto prove` then takes no side. Where Vampire is
remembered to have proved a conjecture that a saved state refutes, the answer is `undecided`, with the proof and the file. Where Vampire
derives a contradiction from axioms that a state satisfies, nothing else is concluded. Please report either.

**In the editor**, **Refuted by Parallel.state: show it** stands above a conjecture as soon as a saved state refutes it. This takes no
prover. The conjecture gets the warning `conjecture-refuted`, which links to the state, unless that state has `expect violation of` it.
A state counts as it was saved last, and not as it is being edited. While you write, a state whose evaluation takes more than a fifth of a second
waits until you ask.

`tonto examples` still looks for states of its own, since an example should be small and differ from the next one in one thing only.

With `--json`, `states` lists the files that were `used`, and those that were `unused` because of an error. `saved` beside a verdict or a side has the `file`,
`isUntested` if that state expects nothing, and `isExpected` if it says that it is meant to refute the conjecture.

See [standalone witness eligibility](#preparing-the-standalone-prover) and [later rules for historical evidence](#which-witnesses-count).

### 5.6 Axioms that calculate

Vampire is strong where axioms speak of things, types, relations and paths. It is weaker with numbers.
[Z3](https://github.com/Z3Prover/z3) knows arithmetic, products of unknown numbers included. `brew install z3` installs
it. No setting is needed: if it is there, `tonto prove`, `tonto examples`, the editor and
the agents' tools use it beside Vampire wherever the axioms calculate. Without it everything works, but more is undecided.

```tonto
ontology billing axioms rules

kind Customer { creditLimit: number }

kind Invoice {
    net: number
    taxRate: number
    tax: number
    total: number
}

relation Invoice [*] -- issuedTo -- [1] (customer) Customer
```

```tonto
axioms rules of billing

context Invoice {
    definition: tax = net * taxRate
    definition: total = net + tax
    invariant charged: net > 0
    invariant rates: taxRate >= 0 and taxRate <= 1
    invariant covered: total <= customer.creditLimit
}

conjecture atMostDouble: all i: Invoice | i.total <= 2 * i.net
conjecture someTax: all i: Invoice | i.tax > 0
```

With Z3, the answer takes about a second:

```text
rules.axioms:11:1  proved  atMostDouble
    From the definition of Invoice.tax (line 4), the definition of Invoice.total (line 5), the invariant charged (line 6), the invariant rates (line 7) and the multiplicity [1] of Invoice.net (billing.tonto:6).
rules.axioms:12:1  refuted  someTax
    The axioms admit a state in which it is false:
        state SomeTaxFails of billing {
            individual customer1: Customer {
                creditLimit = 1
            }
            individual invoice1: Invoice {
                customer = customer1
                net = 1
                taxRate = 0
            }
            expect violation of someTax
        }
```

Without Z3, `atMostDouble` is undecided after ten seconds, and the answer says what to install.

**What Z3 is asked.** It gets the same axioms, for a proof and for a state. The first answer counts, whichever
program gives it. Z3 begins a fifth of a second earlier and stops after a second, since it hardly finds anything later.

**What becomes of its answers.** A state that it finds is evaluated like any other, and refutes a conjecture only if the
evaluation agrees. Whole numbers are tried first, then hundredths, then all others. For a proof, it is asked again without some of the statements, until
those are left that matter.

**What stays undecided.** Some counterexamples need a number that no state can write. The conjecture
`all s: Square | s.side * s.side != 2` is false only of a side of √2, so it is neither proved nor refuted. Z3 also
gives up on some products of unknown numbers. What the axioms say of [sums](#4-tptp) and of paths of any length is only part of
what there is to say, as for Vampire. That Z3 finds no proof there does not mean that something is false.

Native Z3 is found on PATH or through the `Z3` environment variable. An unavailable native executable selects the
[bundled fallback](#bundled-z3-fallback). To disable both on a machine with native Z3, use
`TONTO_Z3_WASM=0 Z3=none tonto prove shop.tonto`.

### 5.7 Finite sets with cvc5

Install the cvc5 executable on PATH or set `CVC5` to its absolute path.
Each prover is optional. If cvc5 is missing or cannot answer, the
other provers continue. Saved states still take precedence. The editor,
CLI and agent tools share this behavior. The JSON claim carries
`"solver": "cvc5"` when this solver supplied the answer.

```sh
tonto prove docs/examples/divisions/divisions.tonto --query='all d: AdministrativeDivision | #d.parent+ <= 2'
tonto prove docs/examples/structures/sets.tonto --conjecture=Numeral.next
```

For a standalone conjecture or formula query the prover can use a smaller
problem than the full export. The [study](cvc5.md) motivated three reductions.

- Counting the parts of a complete disjoint partition counts the whole.
  Grouping the parts by a second partition preserves this property when
  the first categorizer enumerates exactly those parts.
- For a partial function, reaching more than `k` distinct things requires
  a path of `k + 1` steps. For bounds from zero through eight the prover
  can try excluding such a path using the local invariants. A path may
  revisit a node, so finding one does not refute the bound.
- For a pair in a defined relation, the prover can instantiate its
  definition, recover set inclusions and substitute attributes defined
  by counts. Acyclicity excludes self-membership when the domain applies.

Each reduction needs only necessary conditions for a counterexample.
A proof needs an unsatisfiable core containing the goal. Its named
premises are traced back to the declarations and axioms, and the cache
requires the identical SMT-LIB obligation. A reduced problem never
establishes consistency or supplies a refutation. For other claims in the
entity-only fragment the prover can use the direct translation. It can
read finite models of ground sets and pairs and reports a refutation
only after writing a state and checking the original claim with the evaluator.
A timeout, an unsupported model or an unsuccessful replay yields no answer
from cvc5. The ordinary consistency and vacuity checks still apply.

## 6. Showing an axiom by examples

```sh
tonto examples shop.tonto
tonto examples shop.tonto --axiom=adult
tonto examples shop.tonto --where='some p: Purchase | p.total > 100'
```

Use `--construct` to build a state for one positive existence target without a prover.

```sh
tonto examples shop.tonto --construct --where='some Purchase.instances'
tonto examples shop.tonto --construct --where='some p: Purchase | some p.buyer' --write
```

A target can ask for an instance, a direct relation or an attribute value.
Construction reuses individuals and classifiers declared in the axioms or
ontology. It follows multiplicities, relation specialization, simple path
counts and sharing constraints, and can build the facts behind some definitions.
It tries alternative individuals or subtypes when a choice conflicts with a
constraint or a draft fails verification. The prototype allocates at most 256
new individuals per draft and uses `--time` for construction and verification.
It returns a state only when standalone evaluation confirms every active axiom
and the target. If construction stalls or reaches its budget, the command exits
with status 1 and the question remains open.
See [Guided State Construction](guided-state-construction.md) for the shared
implementation, exploration options, and the worked football example.

An axiom that has been checked may still say something other than what was meant. `tonto
examples`, and `tonto_examples` for agents, show what it says. For each invariant, they give a state that the axioms allow, and the smallest
change to it that this invariant forbids and no other axiom does:

```text
rules.axioms:3:20  Customer.adult
    Allowed:
        state AdultHolds of shop {
            individual customer1: Person {
                age = 18
                name = "A"
            }
            individual purchase1: Purchase {
                buyer = customer1
                items = {product1}
                total = 18
            }
            // The rest is only here because the ontology or other axioms require it.
            individual product1: Product {
                price = 0
            }
            expect: some c: Customer | some c.age
        }
    Forbidden with customer1.age = 17 instead of 18: adult fails for customer1, where age = 17.
```

Read both. If the state has something that should be impossible, an axiom is missing. If the
change should be allowed, the axiom is too strong. A definition gets one state,
with an instance or a value of what it defines, and if possible with something that could
have been one and is not.

**How the change is found.** Vampire finds one state that satisfies all the axioms and one that breaks only this
invariant, which seldom have much in common. From each of them, single changes are then tried: another value,
one link more or less, another type, an individual more or less. What the invariant mentions comes first. Each
change is evaluated and counts only if all the axioms hold on one side and only this one fails on the other. A number,
date or time is moved to where the invariant begins to fail, which is why the example has 18 and 17, and not
100 and 0. The search takes a few seconds at most. If no single change does it, the answer has both
states as Vampire found them.

Each state is evaluated, as a counterexample to a conjecture is, and has no more in it than it
needs. It says what it expects. With `--write`, each is saved as a `.state` file beside the
axioms, the one with the forbidden change too, and every later check tests it. A file that is there already is
left as it is. `--json` has both states in full.

**What a state that satisfies an invariant has to show.** An empty state satisfies most of them.
The state therefore has something that the invariant is about. For
`all b: Booking | some b.canceledOn implies …`, that is a booking that was canceled. For
`unique email`, it is two people with an email address, and for a sum, a least or a greatest value,
it is two things with different numbers. If there is no such state, a simpler one is given that still meets the
condition of the invariant. If nothing can meet that, the invariant says nothing, and the
answer says so, with the axioms and declarations that prevent it.

**If an association that the ontology requires has no name**, and neither end has one or can
[go by its type](instances-extension.md#41-member-facts), no fact can state a link of it,
and a check reports the state as `association-without-name`. An example is shown all the same. Above it is a comment
with what it lacks and the end to name:

```text
// The ontology requires these links too, and no fact can state them until it names an end of each:
//     match1 requires [1] Team. Name the end at Team.
```

Such a state is no test, so `--write` and **Save as Tests** leave it out. With the ends named, the example is complete.
The same comment is above a counterexample to a conjecture.

**If a type that an axiom is about can have no instance**, or a relation or an attribute no value, there is nothing to show. The answer is then
which axioms exclude it together, once for all the axioms that this concerns.

**An invariant that forbids nothing** follows from the other axioms and the declarations. The
answer names those that it follows from. That is what `tonto prove --invariants` reports as `redundant`.

**With `--where`**, the command looks for a state that satisfies the axioms and in which a formula is
true, or says why there is none. Use it to ask whether something is possible, as `tonto prove --query` asks
whether something is necessary.

The searches have the limits of [section 5](#5-proving-a-conjecture). `--time` gives the seconds
for each state, 10 if absent. The exit status is 0 if every state was found, 1 if not, and 2 if
the question could not be asked.

**In the editor**, **Show what it allows and forbids** above an invariant compares the two states side by side,
with what is forbidden on the left, what is allowed on the right, and the change marked. The forbidden state also
has its `expect violation of …`, without which it would be an error. **Show an example** above a definition opens its
state. Both open beside the axioms, are not files, and leave out every `expect:` that names a formula.
**Save as Tests** at the top of that editor writes both states together in one `.state` file beside the axioms,
with their expectations.

For histories, see [generating examples of changes](#generating-examples-of-changes).

## 7. Tests

`test/translations.fixture.ts` holds states that together use every form of
the resolved formulas and break every rule that an export carries over. For
each of them, an export has to find the violations and answers that
`evaluateState` finds. The comparison runs the engine, so it is skipped where
that is not installed. For Alloy, set `ALLOY_JAR` to the JAR of its
distribution, or install the application in the usual place on macOS. For TPTP,
`VAMPIRE` and `EPROVER` name the provers if they are not on the `PATH`. The tests hide Z3, since more would be
decided with it. Only `test/prove-z3.test.ts` uses it, if it is installed.

`test/prove-worlds.test.ts` compares `tonto prove` with an enumeration. It writes
random axioms and conjectures, and works out by itself in which worlds of one or two things
they hold. A conjecture that is false in one of those has to be refuted, with a state that
the evaluation confirms.

See also the [regression cases for related states](#regression-cases-for-related-states).

## 8. Proposal for related states

### Scope of a proof

Identify the interpretations covered by each question, translation and
answer. Use the same [state semantics](temporal-integration.md#what-an-axiom-says-in-a-history)
as the evaluator. Evidence, including the scope of ground facts, is part
of the input. A proof for a restricted population of states answers only
that restricted question.

### Preparing the standalone prover

The preview implements the work [between steps 2 and 3](related-states.md#8-in-which-order-to-build-it).
It retains the single-population theory, translations and solver queries.
The following rules keep the only supported scope, **standalone**, explicit.

1. **Make assumptions explicit.** Keep the rules that require current
   endpoint membership and include individuals declared in the axioms
   in the construction of the standalone theory. Keep shared name and
   type resolution independent of those assumptions. Any simplification,
   inferred bound, emptiness or redundancy result relying on them is
   valid only in that scope.
2. **Check evidence at the boundary.** Pass the prover independently
   evaluated standalone populations with their file and state names.
   A resolved `like` variant qualifies under the usual [witness rules](#55-what-saved-states-settle).
   A result obtained by evaluating a position in a history does not.
   Select evidence per state, so a mixed file can still contribute
   standalone examples. Never drop the history from a result and treat
   the remaining population as standalone.
3. **Keep verdicts in scope.** Carry the scope through proofs, counterexamples,
   independence, consistency, possibility, redundancy, generated examples
   and exports. State it in human and machine-readable results. A caller
   asking for a temporal judgment must learn that it is unsupported.
   A standalone answer cannot settle that question.
4. **Separate saved results.** Include the scope and a version of its
   assumptions in the cache key. Discard entries with unknown scope or
   incompatible semantics. Apply [§5.3](#53-what-stays-known-after-a-change)
   within that scope. Use the same checks in the editor and agent tools.

The caller can enforce this boundary before invoking the solver. No time
parameter, second population, history replay in the prover or new axiom
syntax is required. The two cases below are exercised in [`test/proof-scope.test.ts`](../packages/language/test/proof-scope.test.ts).

### Regression cases for related states

**Endpoint typing.** In the existing [relay history](examples/relay/README.md#the-fourth-runner),
Ana dies after the finish. Ask exactly the same question of both tools.

```sh
d=docs/examples/relay
q='all r: Relay | all p: r.runners | Person(p)'
tonto evaluate "$d/relay.tonto" "$d/history.json" --at=6 --query="$q"
tonto evaluate "$d/relay.tonto" "$d/history.json" --at=7 --query="$q"
tonto prove "$d/relay.tonto" --query="$q"
```

The preview returns true, false and refuted, respectively. At 7 the four
runners include Ana, while only three people remain. A standalone state can
say the same with `former individual Ana: Person`, and `tonto prove` answers with one.

**Presence of a named individual.** Add the following invariant to the
[small fleet](related-states.md#1-the-notation-at-a-glance), whose axioms
already declare `individual Ana: Person`.

```tonto
invariant anaPresent: Person(Ana)
```

Today `tonto prove fleet.tonto --invariants` reports `anaPresent` as
redundant because the facts about Ana imply it in every standalone state.
For a history, test whether it follows from the *other* axioms. Start
with `First` and add the following state in the proposed notation.

```tonto
state AfterAna after First {
    without L1, Ana
    expect: not Person(Ana)
}
```

Without `anaPresent` this branch is admissible. Ending L1 avoids leaving
a loan without a borrower. With the invariant restored, `AfterAna` violates
it. Before `after` is implemented, use the same two populations in the
simulator's history format.

| Case | Required before step 3 | Later, for a question about histories |
|---|---|---|
| Relay | Keep the proof labeled standalone. Evaluating position 7 still tests `Person(p)` and returns false. | Accept the admissible history as a refutation at 7. Also test [death before completion](related-states.md#53-a-relay-whose-first-runner-dies). |
| Ana | Report redundancy only for standalone states. The evaluator still checks `anaPresent` after Ana dies and reports the violation. | Replay the branch without the invariant to show that it does not follow from the other axioms. |

For both cases, run evaluation before and after caching the standalone
verdict. The answers must be independent of order. A history observation
cannot overturn the standalone verdict, and that verdict cannot suppress
a history diagnostic. A saved standalone counterexample must still work
under [§5.5](#55-what-saved-states-settle).

### Temporal proof and search

This work is separate from preparing the standalone prover and from
checking supplied histories. It begins when the prover itself must reason
about a transition or about the histories an ontology admits. The rest
of §8 describes that extension.

| Question | What the theory must represent | What can refute a universal claim |
|---|---|---|
| State | One population under the stated assumptions. Distinguish a standalone description from a position with evidence of the past. | An admissible population with that evidence |
| Transition | Two populations sharing identities, the constraints at each and the allowed changes between them | An admissible pair violating the proposed condition |
| History | Opening conditions, admissible steps and obligations over the branch | An admissible history with the offending position or step identified |

For the proposed history semantics, ordinary conjectures apply at every
applicable position in every admissible history. A standalone proof alone
cannot discharge that obligation. A solver may prove it using a weaker
theory if **every** admissible position satisfies the weaker theory.
A model of that theory still needs independent validation before it can
refute the conjecture. If the translation cannot cover the requested
scope, report the unsupported obligation and leave it undecided.

**Endpoint typing.** For an ordinary current relation constrain the
endpoints in the selected state. For a settled participation constrain
the participant at the relevant time during the event. Preserve the
[completion rule](relational-extension.md#10-satisfiability-and-entailment)
for defined pairs. A sort identifying the kind of an individual cannot
establish its presence. Apply these distinctions before simplifying
formulas or inferring domains, counts, emptiness or redundancy. They apply
to proofs and to the search for examples alike.

**Two states.** Share one domain of identities. Give each varying predicate
a copy for each observation, including membership, links and attribute
values. For example, `Loan₀(l)` and `Loan₁(l)` concern the same l. Where
both hold, `const Loan.borrower` requires
`borrower₀(l,p) ⇔ borrower₁(l,p)` for every p. Use implication from
earlier to later for `addOnly`. Include rigid classifications, entry and
departure, and the [receiver domain](temporal-integration.md#first-extension-for-change-constraints)
of each explicit transition constraint. Carry any required earlier evidence
or outstanding obligations. Two populations alone cannot rule out a
return after an earlier gap in existence.

**Induction.** To prove a state property P for histories of arbitrary
length, let I describe admissible openings and T cover every allowed
step. Include the evidence needed for subsequent steps in the state
of the proof. Discharge both obligations without assuming P as an axiom.

```text
I(s)           ⇒ P(s)
P(s) ∧ T(s,u)  ⇒ P(u)
```

Check consistency in the requested scope. Retain the assumptions used
for each obligation. A failing induction step may start from an
unreachable state. Report the failed step separately. Only a replayable
admissible history reaching a failure refutes the history claim.
For bounded searches report the bounds on populations and on steps.
Exhausting those bounds gives no unbounded proof.

#### Exporting related states

| Target | Requirements when taking a history as input |
|---|---|
| Datalog | Index varying facts and computed relations by position on a branch. Keep the evidence for settled pairs. |
| Alloy | Bound the length as well as the populations. Check opening conditions and adjacent steps, and discharge pending obligations on each complete branch. |
| TPTP and the proof obligations sent to Vampire or Z3 | Identify the state theory, the pair of states or the induction obligation being translated. Include only assumptions sound for it. |
| gUFO and plain OWL | Separate accumulated facts from current membership. Preserve the [limits of the snapshot mapping](gufo-mapping.md#18-the-snapshot-layer). |
| SHACL | Check a historical position only with sufficient endpoint and completion evidence. Report checks the graph cannot support. |

An export of a selected position must identify its branch when relevant.
When a target cannot express a rule, report the omission and any dependent
checks. Never present a standalone translation as a check of the history.

#### Which witnesses count

Apply the [table in §5.5](#55-what-saved-states-settle) only
after checking eligibility for the question. Replay generated and saved
examples with the same evaluator. For a standalone question check the
population independently under standalone assumptions. For a transition
keep both states and the evidence that qualifies the step. For reachability
or a claim about histories, keep the admissible branch, including any later
evidence on which the selected position depends. Cite the file, state and
branch. Never join evidence from alternative futures.

Require the same scope for consistency, possibility, both sides of
independence and invariant redundancy. To witness non-redundancy, replay
under the assumptions with the tested invariant removed and show exactly
where it fails. A test expecting a violation cannot establish consistency
of the full theory. If a proof and a validated witness disagree in the
same scope, report both and withhold a verdict.

#### Reusing results across changes

Apply the [reuse rules of §5.3](#53-what-stays-known-after-a-change)
only within the same
[proof scope](#scope-of-a-proof). Include the version of the semantics,
the interpretation of facts and endpoints, initial and transition
assumptions, and any search bounds in the question. Changing those can
invalidate a result without changing a line of the conjecture. Recheck
historical witnesses along their branch, including later completions that
can change an earlier judgment. Do this in the CLI, editor and agent tools
wherever they reuse results.

#### Generating examples of changes

Generate enough evidence to demonstrate the rule. A change to a constant
borrower needs two states with the same loan. An example of a runner who has died needs the earlier
participation and later absence. Preserve the history when minimizing
and saving these examples. Replay both the allowed case and the
deliberate violation. A pair of independent variants cannot show a
forbidden change.

### Reasoning with optional provers

Tonto uses whichever of Vampire, Z3 and cvc5 it finds. Missing executables,
including invalid environment overrides, do not prevent checking saved states
or reusing applicable cached proofs. A report identifies missing provers.
When none is available, unresolved claims give the reason `unavailable`.
Static validation, local emptiness and redundancy diagnostics, and state
evaluation always work independently of the external provers.

Without Vampire, Z3 also tries first-order problems through the existing
SMT conversion, and has all the time of a question. Beside Vampire it has a
second at first, and what is left of the time if Vampire gives up early. cvc5 contributes its supported finite-set proofs. Consistency
must still be established by an admissible state or model. An unresolved
consistency question remains explicit in the report.

A prover that is installed and does not work does not end the request either.
Vampire or cvc5 that cannot be started is left out, and the others are asked
instead. The bundled Z3 takes the place of a native one that does not work. If
Vampire cannot read one problem, only that problem goes to the others. The
report names the prover and says what was wrong, and in JSON `failedProvers`
has the same. It is an error only if no other prover can be asked.

**Tonto: Check Reasoning Capabilities** lists executables and versions seen by
the language server, any missing or invalid overrides, their reasoning tasks
and installation links. Set `VAMPIRE`, `Z3` or `CVC5` to an executable path
and restart the extension host after changing its environment. A proof action
with missing provers offers this command from its warning notification.
Use `tonto prove --capabilities [--json]` in the terminal or call
`tonto_prove` with `{ "capabilities": true }` to inspect the environment
of either host without opening an ontology.

The extension persists its proof memory in `proofs.json` under VS Code's
workspace storage directory, supplied through `context.storageUri`. CLI and
MCP sessions keep their caches in memory. Cache reuse checks the current
premises and re-evaluates saved counterexamples. Native cvc5 proofs require
the identical SMT-LIB obligation and can be recalled after removing cvc5.

### Bundled Z3 fallback

Tonto includes Z3 5.5.0 as WebAssembly in the CLI package and extension.
When native Z3 is absent, proofs and model searches use this bundled copy.
The capability command identifies it separately from native executables,
and JSON claims answered by it carry `"solver": "z3-wasm"`.

The module starts only for an applicable proof request. It runs in isolated
Node processes, three or four depending on the number of processors, so that
a proof is looked for in two ways, and a situation at the same time. Each process does one
check at a time in a fresh context, with a solver memory limit of 512 MiB.
The time of a check begins when a process has it. Loading the solver and
waiting for other checks take none of it, but the time of the whole question
still ends the wait. Canceling a check interrupts it and keeps the process for
the next one. A process that does not react within half a second is ended.
Idle processes release their threads after five seconds. A process whose
reported RSS exceeds 512 MiB is recycled after the check.

Native Z3 takes precedence. Set `TONTO_Z3_WASM=0` before launching the CLI or
extension host to disable the fallback. `Z3` names a native executable, while
an invalid native override still permits bundled reasoning unless disabled.
If neither is available, Tonto continues with other provers and saved evidence.
A bundled timeout, parser error or failed launch supplies no verdict. Models
still pass through the existing state evaluator before becoming counterexamples.

The pinned loader, worker, WASM asset and license notices are packaged together
under `out/solvers/z3`. They require no network access during use. The build
keeps the upstream loader outside the esbuild bundle and marks its directory
as CommonJS. See the [WebAssembly study](wasm-solvers.md) for measurements and
coverage limits. Bundled Z3 does not supply cvc5's finite-set reasoning, and
the browser extension host remains outside this implementation.
