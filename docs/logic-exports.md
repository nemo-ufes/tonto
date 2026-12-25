# Exports to languages of logic

An ontology and its axioms can be handed to a tool that reasons in another
language. Each export takes an ontology, the axioms that `tonto.json` lists
for it and those that its imports bring along, and optionally one state.
For OWL and SHACL, see [axioms in the gUFO export](gufo-mapping.md#19-axioms).

| Export | File | What it is for |
|---|---|---|
| [Datalog](#2-datalog) | `shop.dl` | A Soufflé program that computes what follows from the facts and lists what they violate. |

```sh
tonto datalog shop.tonto --write        # shop.dl beside shop.tonto
tonto datalog monday.state --write      # monday.dl, with the facts of the state
tonto datalog monday.state --query=Customer.instances
```

`--axioms=<file.axioms>` replaces the listed axioms, and `--out` and
`--out-dir` write elsewhere. Without any of these options the file goes to
stdout. The editor has the same exports as commands, on an ontology or on a
state, and agents have `tonto_translate`. All of them follow the
[rules for every export](ontology-publication.md#11-exports-and-publication).

To check a state, `tonto evaluate` needs no other tool. An export is for
running the axioms on data that lives elsewhere, for searching for states or
proofs, and for comparing the evaluator with an independent engine.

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
redefinition, acyclic parthood and constitution, and the grounds of derived
relations and historical roles.

What a state says of a defined type or relation is a claim. It is never used
as evidence for itself (instances-extension.md, 2.9).

Two conditions are reported, under the name of the format.

| Code | Severity | Meaning |
|---|---|---|
| `datalog-axiom-withheld` | warning | An axiom has no counterpart in the language. The message says which and why. Any axiom that depends on it is withheld too, and has a message of its own. |
| `datalog-numbers-approximated` | information | The numbers of the language can differ from those of the axioms, which are exact. |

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
| `parent+` | A recursive relation, `reaches_parent`. No other rule is recursive, since a circular definition is refused before. |

An ontology without a state gives the same program with the individuals of the
axioms only. Append facts to it, or load them with `.input` directives.

**Differences from `tonto evaluate`.** The evaluator stops once a kind of
violation makes the rest meaningless, so a program can list more violations
for the same state. Where the axioms use only whole numbers, both calculate
exactly. A decimal or a division makes Soufflé calculate in binary floating
point, where 0.1 + 0.2 is not 0.3, and `datalog-numbers-approximated` says so. An axiom that puts
together a new value of a datatype, such as `Bill { due = … amount = … }`, is
withheld if no fact gives that value, since a rule selects among the values that there are.

The [Datalog study](datalog-semantics.md) derives these rules and says why a
circular definition has to be resolved before they can be written.

## 3. Tests

`test/translations.fixture.ts` holds states that together use every form of
the resolved formulas and break every rule that an export carries over. For
each of them, an export has to find the violations and answers that
`evaluateState` finds. The comparison runs the engine, so it is skipped where
that is not installed.
