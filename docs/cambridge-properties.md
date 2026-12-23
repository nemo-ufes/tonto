# Cambridge properties and change in Tonto

**Open design review.** A university withdraws approval for FormatX.
The [examination](examples/settlement/README.md#withdrawal-of-approval)
still has the format it had when it finished.

| Query on E1 | At completion | After withdrawal |
|---|---|---|
| `E1.format` | `{FormatX}` | `{FormatX}` |
| `E1.approvedFormat` | `{FormatX}` | `{}` |

The second answer changes because of a decision about FormatX.
This is a **Cambridge property** of E1. The same distinction explains
why Ana can forget a [theorem](design-decisions/temporal-semantics.md#time-04-multiplicities-count-the-navigable-relation)
without changing anything intrinsic to the theorem.

The structural checker recommends `const` on `approvedFormat`. Applying
`check --fix` to a copy of the structural declarations and supplying the
same approval definition separately produces `const-changed` at position
4. An explicit `const` rules out withdrawal while E1 keeps FormatX.

For an `@instantiation` association from B to H, the pair (x, t)
requires `I(x,B)`, `I(t,H)` and `I(x,t)`. Here only the middle
condition changes. Testing the rigidity of H alone would miss other
cases. A rigid AgePhase can classify Child throughout Child's lifetime
while Ana ceases to instantiate Child. In that case the last condition
changes.

## Three questions for each end

1. **What fixes the pair?** Hold the owner and its intrinsic facts fixed.
   Can someone else's decision, existence, classification or activity
   change the answer? Even two rigid endpoint types can have a varying
   relation.
2. **When does the pair qualify?** A birth keeps the person born even
   after death. A curriculum lists the theorems it requires today.
   Use the same pairs for a predicate, its inverse and both counts
   [at each instant](temporal-integration.md#settled-participation).
3. **Can this owner's set gain or lose members?** Compare the actual
   partners during the [applicable interval](temporal-integration.md#when-multiplicities-apply).
   Equality supports `const`. Retention with possible additions supports
   `addOnly`. If a partner can leave, or the evidence is insufficient,
   infer neither. A fixed count alone permits replacement.

A completed graduation keeps its graduates. A graduate can acquire
further graduations. Both directions use the same retained pairs.
The set is closed at completion only on the graduation side.

## What the tools do today

Suppose one person at a time can be assigned to review a concert,
investigate an outage or curate a theorem in a collection.

```tonto
ontology review
kind Person
event Concert
situation Outage
abstractum Theorem
relation Person (reviewer) [0..1] -- reviews -- [*] (concerts) Concert
relation Person (investigator) [0..1] -- investigates -- [*] (outages) Outage
relation Person (curator) [0..1] -- curates -- [*] (theorems) Theorem
@participation relation Person (const performers) [1..*] -- performedIn -- [*] (addOnly performances) Concert
```

In a two-state history Ana hands all three assignments to Bo. Ana
remains the performer. The preview accepts the handover. Each named end
on the left belongs to the classifier on the right.

| End | `check --fix` on a copy | Lifetime upper bound of one in both exports before repair |
|---|---|---|
| `Concert.reviewer` | Adds `const` | Omitted |
| `Outage.investigator` | Adds `const` | Emitted |
| `Theorem.curator` | Adds `const` | Emitted |

All three trigger `immutable-end-not-const`. After repair the preview
rejects the handover and both exports emit `owl:InverseFunctionalProperty`
for all three relations. Over a history this would identify Ana and Bo
if both assignments were asserted, contradicting their distinctness
if declared. Each individual state satisfies `[0..1]`.

The [shared exporter](../packages/language/src/gufo.ts) exempts plain
associations owned solely by events. That exception misses situations,
abstract individuals, mixed immutable natures and stereotyped relations.
It emits `owl:FunctionalProperty` for `hasApprovedFormat` too. Withdrawal
alone is compatible with that axiom. A lifetime maximum forbids two
distinct targets across time, whereas `const` also forbids losing the
only target. In this example the unique fixed underlying format can
independently justify the maximum.

Two further checks expose the difference between growth and replacement.

- Add `kind Paper` and
  `relation Paper (addOnly citations) [*] -- cites -- [*] Theorem`.
  A new paper can cite an old theorem. `add-only-on-immutable` replaces
  the author's `addOnly` with `const` under batch repair.
- Give an extrinsic mode DutyToInvestigate a Person as bearer and
  `@externalDependence (duties) [*] -- concerns -- [1] (const subject) Outage`.
  Each duty keeps its subject. Duties can arise and end while the outage
  stays the same. Batch repair adds `const` to `Outage.duties` too.

## Association inventory

These are tests for a proposed rule across the
[23 stereotypes](../packages/language/src/validation/relation-nature-table.ts).
The [settlement decisions](design-decisions/temporal-semantics.md#time-10-which-links-settle)
supply specific guarantees. Other rows identify dependencies to examine.
The [preview](../packages/language/src/state/schema.ts) implements only
some of these relations.

| Association | What to check in each direction |
|---|---|
| Ordinary association | A wedding's actual venue can be fixed. Its current reviewer can change. The declarations alone may leave the difference unstated. Check unnamed ends too. |
| `@instantiation` | Test all [three memberships](relational-extension.md#312-instantiation-associations). The event keeps its format, the format loses approval, and the pair leaves both restricted navigations. New exams can also join the inverse of the fixed format end. |
| `@characterization`, `@mediation`, `@externalDependence` | A dependent retains what it depends on. Check whether it can gain further dependencies. A bearer, mediated individual or subject can gain and lose dependents. The subject can be a situation. |
| `@material` | Check each endpoint and the grounds. The last qualifying employment can end. Losing one of two grounds for the same pair need not remove it. |
| `@comparative` | Read both operands. A fixed measure can stand in a changing comparison as the other measure varies. Check the admissible grounds separately. |
| `@componenthood`, `@membership`, `@subCollection`, `@subQuantity` | Check essential parts, sharing and replacement separately. A fixed part for one whole need not fix every whole that uses the part. Preserve the rule for essential quantity parts. |
| Plain parthood | Situations and running processes can accumulate parts. Check when a part can acquire a whole independently of the part's own beginning. |
| `@constitution` | A running process accumulates constituting events. Check the process attribution of each completed event separately. A statue can change its matter. Event-to-event constitution needs its own timing analysis. |
| `@historicalDependence` | Fix the past depended on at the dependent's origin, or its completion for an event. Further dependents can accrue after the other endpoint has ceased to exist. |
| `@participation`, `@creation`, `@termination`, `@change`, `@manifestation` | A completed event fixes its participants or affected entities. The inverse history can grow. Creation has a unique origin. A termination can be added once. Participation in a running process is current. |
| `@structural`, `@temporal`, `@participational` | The whole fixes its parts at completion. A finished leg can await its [particular relay](temporal-integration.md#when-multiplicities-apply). Begin comparison on the pending end when that whole settles. |
| `@presence` | Distinguish what constitutes the situation from further situations in which an entity figures. |
| `@triggering`, `@bringingAbout` | Distinguish the trigger or cause of a result from the results accruing to a situation, event or process. Check when a result qualifies and whether it is retained. |

The [existing exceptions](../packages/language/src/validation/relation-nature-checks.ts)
already distinguish situation parthood, historical dependents, situations
involving an entity, triggered occurrences and situations brought about.
Suppressing a warning does not establish retention.

## A separate problem with subsets

A committee has fixed members. Its chair rotates between them.

```tonto
ontology staff
kind Person
kind Committee {
    [*] -- hasMember -- [2..*] (const members) Person
    [*] -- hasChair -- [1] (chair subsets Committee.members) Person
    [*] -- hadChair -- [1..*] (addOnly pastChairs) Person
    [*] -- lastChairedBy -- [0..1] (lastChair subsets Committee.pastChairs) Person
}
```

| End | First term shown | Next term |
|---|---|---|
| `members` | Ana, Bo | Ana, Bo |
| `chair` | Ana | Bo |
| `pastChairs` | Bo | Bo, Ana |
| `lastChair` | Bo | Ana |

The preview accepts this history. `const-not-propagated` would freeze
the chair. `add-only-not-propagated` would prevent replacing the last
chair. Both repairs run automatically. The exporter treats both relations
as functional over the lifetime even before repair.

[Inclusion](relational-extension.md#212-specialization-inheritance-and-redefinition)
holds at both instants. Neither inclusion by `subsets` nor relation
specialization entails persistence of the smaller set. Requiring that
would be a separate language restriction. In contrast, `redefines`
requires equality for the applicable receiver. Check its interval and
direction. If several redefinitions cover an end, the applicable
branches can change as the receiver changes roles. Each applicable
branch still owes the full set for that receiver.
An `inverseOf` declaration swaps the directions of the same relation.

## Classifications and expressions

- **Classification.** A theorem can become required by a curriculum
  [under TIME-07](design-decisions/temporal-semantics.md#time-07-a-timeless-entity-can-acquire-an-extrinsic-classification).
  The checker rejects `role RequiredTheorem specializes Theorem`.
  The [choice of stereotype and ground](language-design.md#extrinsic-classifications-of-abstract-individuals)
  remains open. Investigate analogous classifications of completed
  events and situations separately. A changing reviewer already makes
  sense without reclassifying the concert.
- **Intrinsic change.** The [nature table](../packages/language/src/validation/natures.ts)
  groups events, situations and abstract individuals together. Changing
  that table globally would also admit intrinsic phases. Review roles,
  role mixins, historical roles and semi-rigid mixins separately, including
  non-sortals that span multiple natures. The [history check](../packages/language/src/state/history.ts)
  currently compares the entire classification of a settled event.
  Withdrawal in the example reclassifies FormatX alone.
- **Attributes.** The concert's actual duration is fixed. In the preview,
  `reviewerCount: number = #reviewer` drops from one to zero when the
  reviewer leaves without replacement. Adding `const` rejects that history.
  The [structural check](../packages/language/src/validation/attribute-checks.ts)
  skips legacy `derived` attributes. A separate equation can make an
  otherwise ordinary declaration depend on outside facts. Preserve
  independent reasons for fixing `@begin`, `@end` and the components of
  datatype and enumeration values. The things using a value can change.
- **Navigation.** For a fixed classifier, `supertypes` is fixed and
  `subtypes` can grow. Its `instances` can change even if it is rigid.
  An entity's `types` can vary with roles. Analyze receiver sets, endpoint
  restrictions, witnesses, filters and every step of a path or closure.
  Follow [definitions](relational-extension.md#87-ontological-well-formedness-of-definitions)
  through equations, predicates and auxiliary expressions. A count can
  stay constant through replacement.
- **Time.** Apply event invariants and equations from completion onward.
  A new reviewer can affect a later invariant check. A settled
  participation keeps its original witnesses. Compare an end owned by
  a role during each continuous spell. Comparison across spells remains
  [open](relational-extension.md#13-open-questions).

## Recommended order of work

1. **Protect model edits.** Keep explicit flags binding. Where the only
   evidence is the owner's nature or inclusion in another end, withhold
   automatic strengthening. Any remaining modeling choice should be
   `batchSafe: false`. Review the [repair list](../packages/language/src/lsp/tonto-code-action-provider.ts)
   used by fix-all, the CLI and agent tools, and the
   [completion snippets](../packages/language/src/lsp/tonto-completion-provider.ts)
   that insert `const`. Check `immutable-attribute-not-const` when
   equations are supplied separately. Align the guide and rule examples.
2. **Check exports independently.** Require a reason for each
   [lifetime bound](gufo-mapping.md#10-multiplicities) in gUFO and plain
   OWL. Test the three assignments and rotating chair before and after
   repair. Preserve per-state bounds in the snapshot layer. If extrinsic
   classifications become expressible, revisit lifetime disjointness,
   redefinitions and generalization sets as well.
3. **Share the reasoning.** Distinguish fixed, growing and unrestricted
   projections from cases still unknown. Track the reason and starting
   instant for each direction. Use that evidence in structural advice,
   definition analysis and history checks. Keep acceptance of explicit
   restrictions separate from proving that the model already entails them.

For regression tests, keep the [withdrawal history](examples/settlement/examinations.json)
and the two handovers above. Include a new citation, a discharged duty
and a comparison with a changing operand. Keep negative controls for
changing a settled participant, replacing a dependency and removing an
explicitly `addOnly` link.
