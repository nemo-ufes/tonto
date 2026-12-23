# Who ran in the relay?

After `npm run build`, run these commands from the repository root.
Both examples use [the same ontology](relay.ontology). A relay has
four legs. Each leg has one runner. A person ran in the relay if
they ran at least one of its legs.

```tonto
ranIn(p, r) iff p in r.legs.runner
```

## Four legs, three runners

In [Heat](Heat.state), Ana ran the first and last legs. Bo and Cy ran
the other two.

```sh
node packages/language/bin/tonto.js evaluate docs/examples/relay/relay.ontology docs/examples/relay/Heat.state \
  --query='#r.legs' --query=r.runners --query=r.runnerCount --query='FourRunnerRelay(r)'
```

```text
#r.legs = 4
r.runners = {Ana, Bo, Cy}
r.runnerCount = 3
FourRunnerRelay(r) = false
```

Every named event in a standalone state has completed. The invariant
`fourLegs` holds. The count of distinct runners determines membership
in `FourRunnerRelay`.

## The fourth runner

In [this simulator history](history.json), Di runs the last leg.
The opening state is position 0. At position 1 all four people are
present. Positions 2 through 5 mark the end of each leg. The relay
finishes at 6. Ana dies at 7.

```sh
for n in 2 6 7; do
  node packages/language/bin/tonto.js evaluate docs/examples/relay/relay.ontology docs/examples/relay/history.json \
    --at="$n" --query=l1.runner --query='Relay(r)' --query='FourRunnerRelay(r)' \
    --query=r.runnerCount --query='ranIn(Ana, r)' --query=Ana.relaysRun \
    --query='RelayRunner(Ana)' --query='Person(Ana)'
done
```

| Query | First leg complete | Relay complete | After Ana dies |
|---|---|---|---|
| `l1.runner` | `{Ana}` | `{Ana}` | `{Ana}` |
| `Relay(r)` | `false` | `true` | `true` |
| `FourRunnerRelay(r)` | `false` | `true` | `true` |
| `r.runnerCount` | `{}` | `4` | `4` |
| `ranIn(Ana, r)` | `false` | `true` | `true` |
| `Ana.relaysRun` | `{}` | `{r}` | `{r}` |
| `RelayRunner(Ana)` | `false` | `true` | `false` |
| `Person(Ana)` | `true` | `true` | `false` |

At position 2 the name `r` denotes the relay. It has yet to enter
`Relay.instances`. The later attribution of `l1` to this particular
relay lets its required whole wait until completion. Try `--query=r.legs`.
It returns `{}` even at position 5.

At position 6 the relay acquires its four parts and its first runner
count. At position 7 the four runners still count. The historical
role `RelayRunner` ranges over current persons, leaving Bo, Cy and Di.
See [settled participation](../../temporal-integration.md#settled-participation).

## Supplying a history

The experimental `tonto-language` API accepts the `states` from a
simulator `playOut` result. For the CLI, save `JSON.stringify({ states: played.states })`.
The example uses the structural declarations in `relay.ontology`
with the equation, invariant and two `iff` clauses omitted for the
simulator. Tonto evaluates the full ontology.

```js
const result = await evaluateHistory({
    ontology, history: played, position: 7,
    queries: ['ranIn(Ana, r)', 'Person(Ana)']
});
```

Use the whole sequence, including the opening state and any later
completions. The evaluator resolves names and pending parts across
the sequence. It checks populations in order through the requested
position and stops at the first invalid one. Queries use individual
IDs. Changing a display name leaves the answers unchanged.

This example uses a fixed set of classifiers. For a history that
introduces types, also supply the [signatures](../fleet/README.md#supplying-the-signature).
It supports event participation, creation, termination and event
parthood, including links computed at completion. It checks event
`const` values from completion. A history needs enough evidence to
qualify the endpoints. A lone final state can lack that evidence.

The [standalone preview limits](../fleet/README.md#scope-of-the-preview)
also apply. Try the [wedding experiment](../wedding/README.md) to see
how a process can end with its final event. Temporal operators and
verification of simulator steps remain outside this example.
