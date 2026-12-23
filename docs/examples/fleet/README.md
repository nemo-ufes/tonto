# Evaluate a bicycle fleet

From the repository root, run `npm run build` once. Then ask who borrowed
a bicycle in [S1](S1.state) under the [fleet ontology](fleet.ontology).

```sh
node packages/language/bin/tonto.js evaluate docs/examples/fleet/fleet.ontology docs/examples/fleet/S1.state \
  --query=Borrower.instances --query=Ana.bikes --query=Bo.bikes \
  --query=bike17.style --query=MountainBike.fleetSize
```

```text
Borrower.instances = {Ana}
Ana.bikes = {bike17}
Bo.bikes = {}
bike17.style = {MountainBike}
MountainBike.fleetSize = 1
```

Loan L1 connects Ana to bike17. The same loan makes Ana a borrower.
Remove the whole declaration of L1 in a copy of S1 and run the command
on that copy. Both `Borrower.instances` and `Ana.bikes` become empty.
The number of mountain bikes stays the same.

Try `--query='borrows(Bo, bike41)'`. The result is `false`. Now add
`borrows(Bo, bike41)` as a fact inside S1. The state fails with
`tuple-contradicts-definition`. To make the assertion true, add a loan
in the same state.

```tonto
individual L2 instanceOf Loan {
    borrower = Bo
    bike = bike41
}
```

## Standalone axioms

To try a separate axiomatization, remove `iff some loans` and
`= #instances` from a copy of the ontology. Put the following two
definitions in a file and pass its path with `--axioms=<file>`.
The answers stay the same.

```tonto
Borrower(p) iff some p.loans
context BikeStyle {
    fleetSize = #instances
}
```

Omit queries to check the state alone. Use `--json` for structured
output. Exit status 0 includes false queries. Status 1 reports the
first error and returns no answers. Status 2 indicates a usage or
file error. The `tonto-language` API exposes the same operation as
`evaluateState({ ontology, state, axioms, queries })` with source strings
and an array of query strings. Each answer pairs the query with its
result in Tonto notation.

## Scope of the preview

The command reads one self-contained ontology, one complete standalone
state and an optional axioms file. The file suffixes here are examples.
Only `evaluate` reads the proposed syntax. The editor, `check` and the
publication tools still use the structural language.

- Use unqualified names, named individuals, state-local classifier
  headers, ordinary links and exact member facts. The preview checks
  ultimate sortals, association and attribute bounds, and claims about
  computed results. It reports structural errors and omits structural
  warnings.
- Define roles or phases over declared supertypes with `iff`. Use
  attribute equations, named invariants, and contexts. The fleet uses
  one instantiation association and a material relation grounded in
  one relator with a distinct mediation to each endpoint.
- Query names, literals, sets, paths, membership and relation predicates,
  counts, comparisons and Boolean combinations. Attributes support
  `number`, `string` and `boolean`. Decimal comparisons are exact.

This is a first implementation of the
[fleet scenario](../../instances-extension.md#1-a-fleet-and-one-of-its-states).
It does not implement the full static or multi-level semantics. Examples
outside its scope include imports, generalization sets, power types,
relation definitions written with `iff`, recursive definitions, general
path closure, arithmetic, quantifiers, temporal histories and reasoning
over incomplete information.
