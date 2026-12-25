# Evaluate a bicycle fleet

From the repository root, run `npm run build` once. Then ask who borrowed
a bicycle in [S1](S1.state) under the [fleet ontology](fleet.tonto) and
its [axioms](fleet.axioms).

```sh
d=docs/examples/fleet
node packages/language/bin/tonto.js evaluate $d/fleet.tonto $d/S1.state \
  --axioms=$d/fleet.axioms --query=Borrower.instances --query=Ana.bikes --query=Bo.bikes \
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
node packages/language/bin/tonto.js evaluate $d/fleet.tonto $d/S1.state \
  --axioms=$d/fleet.axioms \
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

## Several documents of axioms

An ontology can have more than one document of axioms. Split
[the fleet's](fleet.axioms) in two, in your working directory. Put Ana and
the borrower definition in `lending.axioms`.

```tonto
axioms lending of fleet

individual Ana instanceOf Person

Borrower iff some loans
```

Put the facts and the equation about styles in `inventory.axioms`.

```tonto
MountainBike.terrain = "trails"

context BikeStyle {
    fleetSize = #instances
}
```

Pass both files to the same evaluation. Swapping them gives the same answers.

```sh
node packages/language/bin/tonto.js evaluate $d/fleet.tonto $d/S1.state \
  --axioms=lending.axioms --axioms=inventory.axioms \
  --query=Borrower.instances --query=MountainBike.fleetSize
```

```text
Borrower.instances = {Ana}
MountainBike.fleetSize = 1
```

If you check these files often, list them in a `tonto.json`. The
[one of this folder](tonto.json) lists `fleet.axioms`, so both of these
commands use it.

```sh
node packages/language/bin/tonto.js check $d
node packages/language/bin/tonto.js evaluate $d/fleet.tonto $d/S1.state --query=Borrower.instances
```

The first checks names and types in all three files and prints one hint
about the role `Borrower`. It does not evaluate the state. The second
answers `Borrower.instances = {Ana}`.

`evaluate` names the ontology, so the header is optional. A header
must name that ontology. Both files, and the state, can use the name
`Ana`. Each file keeps its own `let` bindings. A second
definition of the same element is an error at both sites, even if one
defines the relation and the other defines its opposite end.

For a model split into packages, pass its ontology file. The evaluator
follows its bundles and imports. Axioms can use names from every package
of that ontology and the import aliases declared in its ontology file.
For example, with `import people from <registry.tonto>`, an invariant
can refer to `people.Person.instances`. Only the owner can define
`people.Person` or its attributes. A local association can still
contribute an end to `people.Person` and define that end locally.

Omit queries to check the state alone. Use `--json` for structured
output. Exit status 0 includes false queries. Status 1 reports errors
and returns no answers. Endpoint and multiplicity failures can appear
together. Status 2 indicates a usage or
file error. The `tonto-language` API exposes the same operation as
`evaluateState({ ontology, state, axioms, queries })` with source strings
and an array of query strings. For multiple files, pass `axioms` as an
array of `{ source, text }` objects. The source labels the diagnostics.
Supply `ontologyPath` alongside the ontology text to resolve relative
locations and workspace mappings. Each answer pairs the query with its
result in Tonto notation.

## When does a bicycle style exist?

In [this simulator history](history.json), the fleet introduces
RoadBike before it has a single road bike. Try the four positions
after the opening state.

```sh
for n in 1 2 3 4; do
  node packages/language/bin/tonto.js evaluate $d/fleet.tonto $d/history.json \
    --axioms=$d/fleet.axioms --at="$n" --query=Bicycle.subtypes --query='BikeStyle(RoadBike)' \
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

Try adding this role to a copy of the ontology.

```tonto
role PopulatedStyle specializes BikeStyle
```

Define it in a copy of the axioms.

```tonto
PopulatedStyle iff some instances
```

Ask for `RoadBike.types`. At position 3 you get
`{BikeStyle, PopulatedStyle}`. At position 4 you get `{BikeStyle}`.
The role depends on the fleet. The classifier keeps its identity.

Now change `(bikes)` to `(addOnly bikes)` in the material relation of the
ontology.
The evaluator reports `add-only-removed` at position 4. Ending L1
removes bike17 from `Ana.bikes` even though the history contains no
explicit instruction to remove that pair. The check compares the
computed sets at adjacent positions while the owner qualifies.

### Supplying the signature

Pass the simulator's `playOut` result directly to
`evaluateHistory({ ontology, axioms, history: played, position: 3, queries })`.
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

## Arithmetic on the fleet

What fraction of the bicycles are on loan? Count distinct bicycles
and divide by the fleet size. In S1 one of the two bicycles is on loan.

```sh
node packages/language/bin/tonto.js evaluate $d/fleet.tonto $d/S1.state \
  --axioms=$d/fleet.axioms \
  --query='#Loan.instances.bike / #Bicycle.instances' \
  --query='(1 / 3) * 3 = 1'
```

The results are `0.5` and `true`. A third by itself prints as `1/3`.
Calculations use exact rational numbers. Dividing by zero gives the
empty set. If an empty fleet should give zero, write
`(#Loan.instances.bike / #Bicycle.instances) else 0`.

## Inverse relations and generalization sets

Consider this fragment from a second ontology.

```tonto
kind Person
kind Company
relation Person [*] -- worksFor -- [*] (employers) Company
relation Company [*] -- employs -- [*] (employees) Person inverseOf Person.worksFor
relation Company [*] -- employsFullTime -- [*] Person
relation Company [*] -- employsPartTime -- [*] Person

disjoint complete genset Hours where
    employsFullTime, employsPartTime specializes Company.employs
```

Assume the company classifies each employee by their total working
hours. Given `employsFullTime(Co, Ana)`, both `employs(Co, Ana)` and
`worksFor(Ana, Co)` hold. The same company may employ Bo part time.
It cannot also classify Ana as part time. Stating only
`worksFor(Ana, Co)` leaves the pair uncovered. The evaluator reports
the missing classification without guessing which one applies.

## Scope of the preview

The command reads one ontology with its dependencies, one complete
state and the axiom files that you pass or list. With `--at`, a simulator
history supplies the population. The ontology and its dependencies are
`.tonto` files, which contain no axioms, individuals or facts. The evaluator
also reads [the axioms of each imported ontology](../../relational-extension.md#252-documents-of-axioms)
that the `tonto.json` in the folder of that ontology lists.
The [VS Code preview](../../editor-and-tooling.md#standalone-axioms-and-states-preview)
checks `.axioms` and `.state` files against the ontology in the workspace.
`tonto check` does the same for a folder. The exports and the publication
tools read the `.tonto` files alone.

- Use local names, named individuals, state-local classifier
  headers, ordinary links and exact member facts. The preview checks
  ultimate sortals, classifier and relation generalization sets, association and
  attribute bounds, and claims about computed results.
- Explore [power types and classifier identity](../transport/README.md).
  The four built-in navigation steps accept `+` and `*`. A declared
  base lets the evaluator check paths like `CarModel.instances.instances.vin`
  even when there are no cars. For each `type` without a declared or
  inherited base, `evaluate` emits a warning on stderr or in the JSON
  `warnings` array. It also warns about a participant that a predicate never
  uses. Information and hints have
  arrays of their own. None of these keeps a state from being valid. Other
  structural warnings remain outside the preview.
- Define roles, historical roles or phases over declared supertypes with
  `iff`. A subkind or a non-sortal can have a condition too, and an
  ultimate sortal cannot. Without a supertype, a non-sortal takes its
  candidates from everything of its natures. Use attribute equations,
  contexts, and invariants with or without a name.
  The fleet uses one instantiation association and a material relation
  grounded in one relator with a distinct mediation to each endpoint.
  A material relation can restrict a mediation to a defined participant
  type. Two mediations to the same type follow declaration order.
  An extrinsic mode grounds a relation between its bearer and what it
  depends on. If a ground could relate a pair in several ways,
  `material-cardinality-ambiguous` asks for a definition.
  A predicate beside `derivedFrom` replaces what the ground would supply.
  `definition-exceeds-ground` reports a pair without a common relator, or
  someone in a historical role without a founding event.
- The evaluator analyzes what each definition reads before it looks at the
  state. It reports a [rigid type that reads something mutable](../../relational-extension.md#87-ontological-well-formedness-of-definitions),
  a historical role that can lapse, a phase and a role that should change
  places, and a flag or a multiplicity that the definition does not give.
  For a disjoint or complete set of defined types it
  [tries attribute values](../../relational-extension.md#88-generalization-sets-over-defined-types)
  on, beside and between the constants of the conditions. It reports an
  overlap or a gap with those values. Finding none is no proof.
- Links classify what they relate as ordinary endpoint types, so
  `endpoint-type-violated` does not occur here. A state that names only a
  defined type of an individual gets the information `domain-rests-on-claim`.
- Qualify an ambiguous verb with its source, as in
  `Company.employs(Co, Ana)`. Read an association through either verb of an `inverseOf` pair.
  Both declarations share facts, navigation and a single definition.
  In a relation generalization set, `complete` checks coverage of each
  general pair and `disjoint` excludes pairs shared by two specifics.
  Sharing just one participant is fine.
- Try [the economic agreement](../exchange/README.md) for binary
  relation definitions, specialization and covering redefinitions.
  An equation in the context of the class that owns an end defines the
  same relation, as in `context EconomicAgreement { agreementPartners =
  pairs.pairPartners }`. Remove the predicate first.
  For a role defined through a computed end, the preview follows
  positive paths and unions through auxiliaries and independent filters.
  Each branch must [justify the endpoint](../../endpoint-dependencies.md#3-recognizing-the-case-in-the-dependency-graph).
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
  `string`, `boolean`, `date`, `time`, `datetime`, enumerations and
  datatypes. Write `date "2026-02-28"` for a
  date, and `electric` or `Powertrain.electric` for a literal. A datetime
  with an offset from UTC cannot be ordered against one without it.
  Write a value of a datatype with its attributes, as in
  `Address { street = "Rua Sete" city = "Vitória" }`, or with a text if it
  declares none, as in `CPF "529.982.247-25"`. Relations can end in a
  datatype or an enumeration. Use `+`, `-`, `*`, `/` and unary minus on
  single numbers. Write spaces around `-` and `/` between names.
  Both characters can occur inside an identifier.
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
  `mandatory-value-may-be-absent` reports an attribute equation that reads
  an optional step where the attribute requires a value. A divisor that may
  be zero needs a test within a formula, as in
  `some items implies total / #items > 1`. In the equation of a mandatory
  attribute it is accepted, and `multiplicity-violated` reports each
  division by zero. `presence-test-redundant` points out a test that always
  has the same answer. `inclusion-holds-when-empty` warns that
  `pets subsets Dog.instances` in a definition holds when `pets` is empty.
  Single-valued `=` and `!=` require both sides to be present unless
  compared with `{}`.
- `all a, b in staff | …` also tests each member with itself, which
  [a hint](../../relational-extension.md#6-typed-comprehension-and-quantification)
  points out for `all`, `no` and `one`.

The preview covers the [fleet scenario](../../instances-extension.md#1-a-fleet-and-one-of-its-states)
and selected multi-level cases. It can infer a unique eligible common
subtype or ultimate sortal. It does not search for models. General
recursive definitions, temporal operators and reasoning over
incomplete information remain outside its scope.
