# Which types classify a scooter?

Run `npm run build` at the repository root. Then evaluate the
[transport ontology](transport.ontology) with [state T](T.state).

```sh
node packages/language/bin/tonto.js evaluate docs/examples/transport/transport.ontology docs/examples/transport/T.state \
  --query=scooter17.types --query=scooter17.types+ \
  --query=VehicleType.instances --query=VehicleCategory.instances \
  --query='VehicleType.instances = Vehicle.subtypes*'
```

The first query reaches Scooter and Vehicle. The second continues from
those two classifiers to the types they instantiate. It also reaches
VehicleType and VehicleCategory. The scooter itself belongs to neither
higher-order type.

| Expression | Result |
|---|---|
| `VehicleType.instances` | `{Vehicle, Scooter}` |
| `VehicleCategory.instances` | `{Scooter}` |
| `VehicleType.instances = Vehicle.subtypes*` | `true` |

Try two edits in a copy of T.

1. Remove the declaration of scooter17 and rerun just the last three
   queries. The answers stay the same. VehicleType classifies Vehicle
   and every specialization, even an empty one.
2. Remove `(instanceOf VehicleCategory)` from Scooter too. The state
   fails with `invalid-ultimate-sortal`. VehicleType still classifies
   Scooter. VehicleCategory supplied the identity required for a type
   introduced by the state. Add `VehicleCategory(Scooter)` as a
   separate fact to restore it.

Vehicle is declared in the ontology and its higher-order membership
follows from the power type rule alone. Restating `VehicleType(Vehicle)`
changes nothing. Asserting `VehicleCategory(Vehicle)` would fail because
a categorizer requires a proper specialization of its base.

See [when a state may introduce a type](../../instances-extension.md#34-when-a-state-may-introduce-a-type)
and the [preview's scope](../fleet/README.md#scope-of-the-preview).

## What can we check without a population?

The [multi-level cases](../../relational-extension.md#115-multi-level-modeling)
separate three questions.

1. **Is `m` a type?** If `m: CarModel` and `CarModel` is a `type`,
   we can write `m(c)` even when the base of CarModel is missing.
   A variable that might also denote an individual cannot serve as
   a predicate.
2. **What can we read from its instances?** To read `m.instances.vin`
   we need a base that provides `vin`. Finding only cars in the state
   cannot supply that guarantee. A membership test can narrow a
   variable within a formula. The [navigation tests](../../../packages/language/test/state-levels.test.ts)
   check that a guarded battery read never reaches a diesel truck.
3. **Is the list exhaustive?** A query can find exactly the listed
   models today. An ontology invariant equating the extension to that
   list rules out even an empty additional model. The
   [classifier tests](../../../packages/language/test/state-classifiers.test.ts)
   check both readings against every cell of the
   [categorizer table](../../language-design.md#multiplicities-and-categorizers).

The preview recognizes a direct equality in a top-level invariant,
with the set on either side. It infers the specialization between the
power types of Car and Vehicle when Car specializes Vehicle. Structural
`tonto check` still requires that edge to be written. The tests use
Tonto facts for membership and association claims. RDF input, export
and explicitly orderless types are outside this review.
