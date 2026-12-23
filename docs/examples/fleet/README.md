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
output. Exit status 0 includes false queries. Status 1 reports errors
and returns no answers. Endpoint and multiplicity failures can appear
together. Status 2 indicates a usage or
file error. The `tonto-language` API exposes the same operation as
`evaluateState({ ontology, state, axioms, queries })` with source strings
and an array of query strings. Each answer pairs the query with its
result in Tonto notation.

## Scope of the preview

The command reads one self-contained ontology, one complete standalone
state and an optional axioms file. With `--at`, a simulator history
supplies the population. The file suffixes here are examples.
Only `evaluate` reads the proposed syntax. The editor, `check` and the
publication tools still use the structural language.

- Use unqualified names, named individuals, state-local classifier
  headers, ordinary links and exact member facts. The preview checks
  ultimate sortals, classifier generalization sets, association and
  attribute bounds, and claims about computed results.
- Explore [power types and classifier identity](../transport/README.md).
  The four built-in navigation steps accept `+` and `*`. A declared
  base lets the evaluator check paths like `CarModel.instances.instances.vin`
  even when there are no cars. For each `type` without a declared or
  inherited base, `evaluate` emits a warning on stderr or in the JSON
  `warnings` array. Other structural warnings remain outside the preview.
- Define roles or phases over declared supertypes with `iff`. Use
  attribute equations, named invariants, and contexts. The fleet uses
  one instantiation association and a material relation grounded in
  one relator with a distinct mediation to each endpoint.
- Try [the economic agreement](../exchange/README.md) for binary
  relation definitions, specialization and covering redefinitions.
  For a role defined through a computed end, the preview recognizes
  the exchange's positive paths and unions ending in ordinary links
  that require that role. Other forms of the endpoint rule, including
  proofs through conjunctive filters, remain outside this subset.
- Try [the relay](../relay/README.md) for event parthood, historical
  roles, event subkinds and participation after a runner dies.
- Query names, literals, sets, paths, membership and relation predicates,
  counts, comparisons and Boolean combinations. Attributes support
  `number`, `string` and `boolean`. Decimal comparisons are exact.

The preview covers the [fleet scenario](../../instances-extension.md#1-a-fleet-and-one-of-its-states)
and selected multi-level cases. It can infer a unique eligible common
subtype or ultimate sortal. It does not search for models. Imports,
relation generalization sets, explicit inverse declarations, unresolved
recursive definitions, general path closure, arithmetic, quantifiers,
temporal operators and reasoning over incomplete information remain
outside its scope.
