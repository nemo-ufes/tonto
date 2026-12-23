# Did the wedding include a vow?

Two weddings, W and X, end in the same transition. The couple in W
makes a vow in that transition. There is no vow in X.

The [ontology](wedding.ontology) allows a wedding to start with no
vows. Each vow belongs to one wedding.

```tonto
process Wedding {
    @constitution (const ceremony) [1] -- [*] (addOnly vows) Vow
}
```

## During the ceremony and at completion

Run `npm run build` once. From the repository root, ask the same
questions at two positions in [the simulator history](history.json).

```sh
for n in 2 3; do
  node packages/language/bin/tonto.js evaluate docs/examples/wedding/wedding.ontology docs/examples/wedding/history.json \
    --at="$n" --query=Wedding.instances --query='weds(Ann, W)' \
    --query=W.vows --query=X.vows --query=v.ceremony
done
```

| Query | Both running at 2 | Both completed at 3 |
|---|---|---|
| `Wedding.instances` | `{W, X}` | `{}` |
| `weds(Ann, W)` | `true` | `false` |
| `W.vows` | `{}` | `{v}` |
| `X.vows` | `{}` | `{}` |
| `v.ceremony` | `{}` | `{W}` |

Ann participates in a running process. That participation ends with
the wedding. The vow is a completed event. Its link to W survives
in both directions.

Try changing `[*]` to `[1..*]` on `vows`. At position 2 both weddings
violate the minimum. A requirement to make a vow **by completion**
would still be pending there. At position 3 W has met it and X has
missed it. An invariant on current weddings has no receiver left
at that position.

## Evidence for the final vow

Include `transitions` alongside `states` when saving this simulator
history. Transition 2 takes position 2 to position 3. Its effected
changes show that W completed. W qualified as a Wedding on the
incoming side. The settled constitution link identifies W as the
ceremony for v. The simultaneous completion of X gives X no claim
to that vow.

The [experiment](../../../packages/language/test/state-process.test.ts)
checks a vow at the start, a final vow, no vow, and a vow in another
wedding. It also tests an open wedding and missing evidence. The
preview follows the simulator's retention of process constitution.
The deadline itself remains a test under
[TIME-05](../../design-decisions/temporal-semantics.md#time-05-a-process-minimum-and-a-completion-deadline-differ).
The CLI answers the queries and checks ordinary bounds. It has no
deadline syntax.
