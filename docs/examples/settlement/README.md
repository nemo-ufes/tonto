# Which links survive?

A father can die before his child is born. A glass can cease to
exist as it shatters. A university can withdraw approval for an
examination format. Which links should a later query still find?

Run `npm run build` once from the repository root. Each example pairs
an ontology with the states from a simulator history. The examination
example also supplies the signatures of the created format.

## A father who died before his child was born

In the [family history](family.json), Paul is alive at position 1.
He dies at 2. Ana is born at 3 and dies at 4. The [ontology](family.tonto)
allows a person to have at most one father.

```sh
d=docs/examples/settlement
for n in 2 3 4; do
  node packages/language/bin/tonto.js evaluate $d/family.tonto $d/family.json \
    --at="$n" --query=Person.instances --query='hasFather(Ana, Paul)' \
    --query=Ana.father --query=Paul.children
done
```

| Query | Before Ana's birth | At birth | After Ana dies |
|---|---|---|---|
| `Person.instances` | `{}` | `{Ana}` | `{}` |
| `hasFather(Ana, Paul)` | `false` | `true` | `true` |
| `Ana.father` | `{}` | `{Paul}` | `{Paul}` |
| `Paul.children` | `{}` | `{Ana}` | `{Ana}` |

The earlier Person classification qualifies Paul. The pair becomes
fixed at Ana's origin. Another child can still join `Paul.children`.
For an event dependent the pair becomes fixed at event completion.

Try removing the link at position 3 alone. The first assertion at 4
is too late. A correction must revise the earlier evidence. With no
earlier evidence of Paul as a person the evaluator reports
`missing-endpoint-evidence`. A history that opens with both people
already present can therefore need more evidence.

## A glass shatters

The [glass](glass.tonto) is `g` and its fragility is `f`. The
[shattering](glass.json) is occurring at 2. It completes at 3, when
both the glass and its fragility cease to exist.

```sh
d=docs/examples/settlement
for n in 2 3 4; do
  node packages/language/bin/tonto.js evaluate $d/glass.tonto $d/glass.json \
    --at="$n" --query=Glass.instances --query=g.fragility \
    --query=s.object --query=s.disposition --query=g.changes --query=f.manifestations
done
```

| Query | Occurring | At completion and later |
|---|---|---|
| `Glass.instances` | `{g}` | `{}` |
| `g.fragility` | `{f}` | `{}` |
| `s.object` | `{}` | `{g}` |
| `s.disposition` | `{}` | `{f}` |
| `g.changes` | `{}` | `{s}` |
| `f.manifestations` | `{}` | `{s}` |

The event has one object that changed and one disposition that
manifested. The evaluator uses the occurrence interval and its
boundaries to check qualification. These simulator states give no
finer date within the event. Both pairs settle when the event completes.
The characterization `g.fragility` ends with its bearer.

## Withdrawal of approval

The [university](examinations.tonto) introduces FormatX at position
1. [Examination E1](examinations.json) is occurring at 2 and settles
at 3. At 4 the university withdraws approval. The example uses a
Boolean attribute on the format to express this university's decision.
The [axioms](examinations.axioms) define the phase
`ApprovedExaminationFormat` by it.

```tonto
definition: ApprovedExaminationFormat iff approved = true
```

```sh
d=docs/examples/settlement
for n in 2 3 4; do
  node packages/language/bin/tonto.js evaluate $d/examinations.tonto $d/examinations.json \
    --axioms=$d/examinations.axioms --at="$n" --query='FormatX(E1)' --query='ApprovedExaminationFormat(FormatX)' \
    --query=E1.format --query=E1.approvedFormat --query=FormatX.exams --query=FormatX.approvedExams
done
```

| Query | Occurring | At completion | After withdrawal |
|---|---|---|---|
| `FormatX(E1)` | `false` | `true` | `true` |
| `ApprovedExaminationFormat(FormatX)` | `true` | `true` | `false` |
| `E1.format` | `{}` | `{FormatX}` | `{FormatX}` |
| `E1.approvedFormat` | `{}` | `{FormatX}` | `{}` |
| `FormatX.exams` | `{}` | `{E1}` | `{E1}` |
| `FormatX.approvedExams` | `{}` | `{E1}` | `{}` |

Both associations restrict the same instantiation relation.
The mandatory `format` end still counts one. The optional
`approvedFormat` end counts zero because its target requires current
approval. A former classification lets the evaluator resolve a named end like
`FormatX.approvedExams` when no current type declares that name.
It contributes no current membership.

Try making `approvedFormat` mandatory. The history then fails at 4.
To ask whether FormatX was approved when E1 finished, query position 3.
For the difference between fixed and current ends, see
[approval and event ends](../../language-design.md#approval-and-event-ends).
