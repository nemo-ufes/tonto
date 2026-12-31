# Guided State Construction

Tonto can construct a verified standalone `.state` for a positive existence
goal such as `some Final.instances`. This gives authors a concrete test when
a search would have to discover many related individuals at once. Construction
uses the resolved ontology and its axioms to build a candidate, then checks
the generated text with the standalone evaluator.

## Construct one witness

| Interface | Entry point |
| --- | --- |
| CLI | `tonto examples events.tonto --construct --where='some Final.instances'` |
| MCP | Call `tonto_examples` with `{"paths":["events.tonto"],"construct":true,"where":["some Final.instances"]}`. |
| VS Code | Choose **Create Example State** on a type, association, or attribute. The command palette also offers a declaration picker and a formula prompt. |

Give one ontology and one positive existence goal. A goal can ask for an
instance, a value of a direct attribute, or a link of a direct association.
These examples assume the corresponding declarations exist.

- `some Person.instances`
- `some p: Person | some p.nickname`
- `some p: Person, b: Book | reads(p, b)`

The constructor recognizes these shapes after resolving and translating the
formula. Arbitrary formulas are available in solver-backed `tonto examples --where`
and **Explore States**, within the chosen engine's supported fragment.

The CLI and MCP use saved model inputs. The ontology header selects the local
axioms, and imports bring their own axioms. The CLI accepts `--axioms` to
override the local selection for a run. VS Code can preview a witness against
current ontology and axiom buffers. **Save as Test** rechecks the preview and
requires the relevant changes to be saved. For a draft axiom file, list it in
the ontology and recreate the preview before saving it as a test. On the CLI,
`--write` creates the verified state beside the ontology and preserves any
file with that name. MCP returns the state text for the caller to use.

## Browse witnesses and alternatives

The **Tonto** engine in **Explore States** tours the classes and associations
declared in an ontology, including its packages. Each successful result
witnesses one declaration. An association and its inverse share one target.
The tour reports skipped declarations, including associations for which it
could not write an unambiguous formula. Choose **Create Example State** to
target an individual attribute.

```sh
tonto explore events.tonto --engine=tonto --limit=5 --json
```

Over MCP, call `tonto_explore` with `{"path":"events.tonto","engine":"tonto"}`.
Pass the same path and the returned `search` number to continue. A tour can
pause between declarations and resume on the next request. In VS Code,
**Next Instance** advances the tour and **Save as Test** keeps a selected
example with its expectation.

To search for alternative states, select **Bundled Z3** or **Alloy**. The CLI
and MCP default to bundled Z3. These engines accept a formula, a finite
scope, and an optional projection that determines which facts must differ
between returned states. Bundled Z3 also accepts exact or upper bounds for
individual ultimate sortals. Solver candidates are checked by Tonto before
being returned. Exhaustion applies within the reported scope and the engine's
supported fragment.

When **Create Example State** cannot produce a witness, its **Explore States**
action carries the formula into a solver search. From a terminal, start that
search with `tonto explore` and the same `--where` formula. CLI exploration
distinguishes the result limit, scope exhaustion, and timeout.

## How construction works

[`witness.ts`](../packages/language/src/witness.ts) coordinates candidate
generation, formatting, and verification.
[`state/construct.ts`](../packages/language/src/state/construct.ts) builds
candidates from a resolved `Theory` and a single goal, identified by the
patterns in [`state/cardinality.ts`](../packages/language/src/state/cardinality.ts).

```mermaid
flowchart TD
    A["Resolve ontology, axioms, and goal"] --> B["Choose a seed for the existence goal"]
    B --> C["Allocate objects and close supported constraints"]
    C --> D["Write and format a candidate state"]
    D --> E["Evaluate the state and query its goal"]
    E -->|"Accepted"| F["Return the verified witness"]
    E -->|"Rejected and another attempt fits"| B
    E -->|"Attempts used or budget reached"| G["Report the construction outcome"]
```

1. **Start from ground facts and a seed.** The allocator uses the named
   individuals and classifiers available in the theory and respects exact
   ground assignments. It tries existing compatible individuals and new
   instances with a suitable classification. Candidate classifications
   account for ultimate sortals, exclusions, and complete and disjoint
   generalization sets.
2. **Fill obligations.** The allocator adds required objects, attributes,
   and links until an allocation pass adds nothing. It handles multiplicity
   bounds in both directions, relation specialization, simple existential
   invariants, and recognized lower bounds on sets reached in one or two
   steps. It checks supported uniqueness and sharing constraints while
   proposing links. A compatible existing endpoint can satisfy several
   requirements when the bounds and sharing rules allow it.
3. **Construct supported grounds.** The allocator follows positive parts of
   supported definitions and invariant conditions. It can supply the facts
   that establish some defined types and relations. Unresolved conditions
   are checked by the evaluator. Scalar values come from deterministic
   choices such as positive integers, strings, booleans, known literals,
   and temporal anchors. Temporal and arithmetic constraints are still
   checked in full on the candidate.
4. **Write and replay the state.**
   [`state/situation.ts`](../packages/language/src/state/situation.ts)
   serializes the facts and an `expect:` for the requested goal. Tonto
   formats the candidate, parses it as one standalone state, evaluates it
   against the active axioms, and queries the goal. A returned witness has
   one confirmed expectation, a true goal, and no evaluation errors or
   expected violations.
5. **Try alternatives within the budget.** The allocator rolls back rejected
   local choices. After a candidate fails verification, the constructor can
   try another seed, including another subtype, or a distinct relation
   endpoint where a self-link was possible. It skips duplicate candidate
   texts before evaluation.

## Outcomes and limits

| Outcome | Meaning |
| --- | --- |
| `constructed` | The evaluator accepted the state and confirmed the goal. |
| `unsupported` | The formula is outside the positive existence shapes handled by the constructor. |
| `stalled` | Allocation or verification failed to confirm a candidate. The result can include the evaluator's finding. |
| `budget-exceeded` | A time, work, or allocation limit prevented a verified result. |

Allocation considers up to eight seeds and caps each draft at 256 new
objects. Construction and evaluation have step budgets and share a deadline.
The single-witness CLI and MCP default to 10 seconds, configurable with
`--time` or `seconds`, respectively. The editor's single-witness request and
each attempt in a native tour give construction and verification about one
second. A native tour request can pause after about 15 seconds between
declarations. The CLI has a separate total time budget for its exploration run.

Malformed models and unresolved formulas produce input diagnostics. For an
accepted construction request, CLI JSON reports `construction` on the
situation, with `verdict: "found"` for a verified witness and
`verdict: "undecided"` for an unsuccessful attempt. An unsuccessful
construction exits with status 1 and leaves the existence question open.
A successful state can serve as evidence for a later `tonto prove` run.
See [reasoning with optional provers](logic-exports.md#reasoning-with-optional-provers).

### Suggested Alloy scope

[`state/population-sizes.ts`](../packages/language/src/state/population-sizes.ts)
estimates likely populations from the goal, named individuals, mandatory
multiplicities, recognized cardinality constraints, and disjoint partitions.
The estimate is capped and accounts for sharing allowed by inverse bounds.
The theorem prover uses this estimate to guide finite-model searches.

When Alloy exploration needs a suggested scope,
[`state/alloy-scope.ts`](../packages/language/src/state/alloy-scope.ts)
combines a declaration-based default, the population estimate, and space for
type objects. For a supplied formula, Tonto also gives guided construction a
short attempt. If it verifies a witness, the suggestion makes room for its
actual population and the type objects. An explicit scope overrides the
suggestion. The Alloy export uses a declaration-based default. Bundled Z3
uses that default when a total scope and a complete set of per-type bounds
are both absent.

## Worked example

The [football fixture](../packages/language/test/fixtures/guided-state)
includes the ontology and the axioms used by the regression test. Copy the
fixture into a temporary directory before using `--write`.

```sh
fixture=packages/language/test/fixtures/guided-state
work=$(mktemp -d)
cp "$fixture/events.tonto" "$fixture/footballRules.axioms" "$work/"

tonto examples "$work/events.tonto" --construct --where='some Final.instances' --time=2 --write
tonto evaluate "$work/events.tonto" "$work/WitnessFinal.state" \
  --query='#SemiFinal.instances' --query='#PlayerParticipation.instances' --query='#Person.instances'
```

The verified witness contains one tournament, one final, two semifinals,
nine player participations, and nine people, for 22 individuals. The final
requires two semifinals. Each of the three matches requires more than two
distinct players, and the fixture's participation axiom keeps a player from
being shared across matches. The constructor supplies the required match
dates and adds `expect: some Final.instances`. Replaying the state confirms
the expectation and returns `2`, `9`, and `9` for the three queries.

For that same fixture and goal, the Alloy scope suggestion reports a
maximum of 22 with the verified witness as its basis.

The [construction tests](../packages/language/test/examples.test.ts) replay
the football witness and exercise sharing, uniqueness, optional targets,
alternative classifications, and unsuccessful attempts. The
[exploration tests](../packages/language/test/explore-states.test.ts) cover
the scope suggestion, tour coverage, and resumption after a pause.
