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

## A bicycle that nobody has borrowed

A bicycle has at most one `borrower`, and bike41 has none. Ask whether
its borrower is a `Borrower`.

```sh
node packages/language/bin/tonto.js evaluate docs/examples/fleet/fleet.ontology docs/examples/fleet/S1.state \
  --query='Borrower(bike41.borrower)' --query='bike41.borrower subsets Borrower.instances'
```

```text
Borrower(bike41.borrower) = false
bike41.borrower subsets Borrower.instances = true
```

The first query also prints the warning `operand-may-be-absent`. It asks
about one person, and there may be none. The second compares sets, and an
empty set is included in every set. In an axiom the first is an error,
because its author has to say what should hold for such a bicycle. An
invariant of `Bicycle` can say `some borrower and Borrower(borrower)` to
require a borrower, or `some borrower implies Borrower(borrower)` to allow none.

## Standalone axioms

To try a separate axiomatization, remove `iff some loans` and
`= #instances` from a copy of the ontology. Put the following two
definitions in a file and pass its path with `--axioms=<file>`.
The answers stay the same. The first line names the document and its
ontology, and is optional here because the command supplies the ontology.

```tonto
axioms rentals of fleet

Borrower iff some loans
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

## When does a bicycle style exist?

In [this simulator history](history.json), the fleet introduces
RoadBike before it has a single road bike. Try the four positions
after the opening state.

```sh
for n in 1 2 3 4; do
  node packages/language/bin/tonto.js evaluate docs/examples/fleet/fleet.ontology docs/examples/fleet/history.json \
    --at="$n" --query=Bicycle.subtypes --query='BikeStyle(RoadBike)' \
    --query=RoadBike.fleetSize --query=bike41.style --query=Ana.bikes
done
```

| Position | `BikeStyle(RoadBike)` | `RoadBike.fleetSize` | `bike41.style` | `Ana.bikes` |
|---|---|---|---|---|
| 1. Only MountainBike exists as a style | `false` | `{}` | `{}` | `{}` |
| 2. RoadBike comes into existence | `true` | `0` | `{}` | `{}` |
| 3. The fleet gains bike41 and Ana borrows bike17 | `true` | `1` | `{RoadBike}` | `{bike17}` |
| 4. The loan ends and bike41 leaves | `true` | `0` | `{}` | `{}` |

The name `RoadBike` resolves throughout the history. At position 1
its size has no value yet. At position 2 it appears in
`Bicycle.subtypes` and its empty extension has size zero. At position 3
the queries give the same answers as [S1](S1.state). At position 4
the style still exists.

Try adding this line to a copy of the ontology.

```tonto
role PopulatedStyle specializes BikeStyle iff some instances
```

Ask for `RoadBike.types`. At position 3 you get
`{BikeStyle, PopulatedStyle}`. At position 4 you get `{BikeStyle}`.
The role depends on the fleet. The classifier keeps its identity.

Now change `(bikes)` to `(addOnly bikes)` in the material relation.
The evaluator reports `add-only-removed` at position 4. Ending L1
removes bike17 from `Ana.bikes` even though the history contains no
explicit instruction to remove that pair. The check compares the
computed sets at adjacent positions while the owner qualifies.

### Supplying the signature

Pass the simulator's `playOut` result directly to
`evaluateHistory({ ontology, history: played, position: 3, queries })`.
For the CLI, save the following object as JSON.

```js
const history = {
    states: played.states,
    signatures: played.signatures.map(({ schema }) => ({
        schema: { classes: schema.classes.filter(c => c.created) }
    }))
};
```

The example keeps only `id` and `supertypes` for each created classifier
in the signatures. The state says that RoadBike instantiates BikeStyle.
The signature says that RoadBike specializes Bicycle. Supply both for
each position where RoadBike exists. A fixed set of classifiers needs
no signatures. For a process that ends with its final event, include
the [transitions](../wedding/README.md#evidence-for-the-final-vow) too.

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
  attribute equations, contexts, and invariants with or without a name.
  The fleet uses one instantiation association and a material relation
  grounded in one relator with a distinct mediation to each endpoint.
- Try [the economic agreement](../exchange/README.md) for binary
  relation definitions, specialization and covering redefinitions.
  An equation in the context of the class that owns an end defines the
  same relation, as in `context EconomicAgreement { agreementPartners =
  pairs.pairPartners }`. Remove the predicate first.
  For a role defined through a computed end, the preview recognizes
  the exchange's positive paths and unions ending in ordinary links
  that require that role. Other forms of the endpoint rule, including
  proofs through conjunctive filters or a `let`, remain outside this
  subset.
- Try [the relay](../relay/README.md) for event parthood, historical
  roles, event subkinds and participation after a runner dies.
- Compare [historical dependence, change and manifestation](../settlement/README.md)
  with the withdrawal of approval for an examination format. The
  latter example uses a computed higher-order role as an endpoint
  of `@instantiation`.
- A simulator history can introduce subkinds, roles and phases.
  Created types persist. Their supertypes and rigid classifications
  must remain the same. The evaluator compares explicit `const` and
  `addOnly` attributes and ends at adjacent applicable positions.
  For an ordered attribute, `const` preserves the sequence and
  `addOnly` preserves membership. Queries read distinct values.
  Comparisons across separate spells in a role remain open.
- Query names, literals, sets, paths, membership and relation predicates,
  counts, comparisons and defaults with `else`. Combine formulas with
  `not`, `and`, `or`, `implies` and `iff`. Attributes support `number`,
  `string` and `boolean`. Decimal comparisons are exact.
- Quantify with `all`, `some`, `no` and `one`, over a type as in
  `all l: Loan | l.bike in l.borrower.bikes` or over a path as in
  `some b in Ana.bikes | MountainBike(b)`. Select with
  `{ p: Person | #p.loans > 1 }`. Membership tests refine types and
  presence across connectives, in any order.
- Name a value or a formula with `let`, within one expression, for one
  context or for the whole document, as in
  `let ridesInStyle(p: Person, s: BikeStyle) iff s in p.bikes.style`.
  A variable that ranges over types can be applied like a type, as in
  `s: BikeStyle | some b in Ana.bikes | s(b)`.
- Select with a type or with a `let` of one parameter in brackets, as in
  `Ana.bikes[MountainBike]`. It stands for
  `{ b in Ana.bikes | MountainBike(b) }`.
- Repeat a step with `+` or `*`, as in `supervisor+`. The step can be an
  ordinary or computed end that leads back to the class it starts from.
- Constrain the ends and attributes of a class with `unique`, `disjoint`
  and `acyclic`. Try [the surgery example](../surgery/README.md).
- An operation on single values needs [operands that are present](../../relational-extension.md#843-operands-that-may-be-absent).
  `operand-may-be-absent` is an error in axioms and a warning in queries.
  `mandatory-value-may-be-absent` reports an attribute equation that may
  give no value where the attribute requires one. The preview does not
  report a redundant test.

The preview covers the [fleet scenario](../../instances-extension.md#1-a-fleet-and-one-of-its-states)
and selected multi-level cases. It can infer a unique eligible common
subtype or ultimate sortal. It does not search for models. Imports,
relation generalization sets, explicit inverse declarations, unresolved
recursive definitions, arithmetic, temporal operators and reasoning over
incomplete information remain outside its scope.
