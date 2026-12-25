# Answer the anti-pattern checks

A model of surgery says who is on the staff of a case and who the
patient is. Can they be the same person? The [structure](surgery.tonto)
does not say. The optional anti-pattern checks of `tonto check` ask about
such gaps. The [axioms](answers.axioms) answer them.

| The check asks | Answer |
|---|---|
| `RelOver`: can one person be on the staff and the patient of a case? | `disjoint staff, patient` |
| `BinOver`: can a provider report to themselves? | `acyclic supervisor`, which also excludes longer cycles |
| `RepRel`: can a provider have two appointments at one hospital? | `unique provider, hospital` |
| `AssocCyc`: must the staff of a case be appointed at its hospital? | The invariant `appointedHere` |

`unique licenseNumber` answers no check. Nothing else says that a license
number belongs to one provider.

`RepRel` also asks about `SurgicalCase`. There the answer is that nothing
is missing. The same team can operate twice on the same patient. The
language has no way to record that answer yet.

## A valid Monday

From the repository root, run `npm run build` once. Then evaluate
[Monday](Monday.state).

```sh
d=docs/examples/surgery
node packages/language/bin/tonto.js evaluate $d/surgery.tonto $d/Monday.state \
  --axioms=$d/answers.axioms --query='Cy.supervisor+' --query=CareProvider.instances
```

```text
Cy.supervisor+ = {Bo, Ana}
CareProvider.instances = {Ana, Bo, Cy}
```

Bo is on the staff of the knee repair and the patient of the appendectomy.
`disjoint staff, patient` allows this, since it compares the ends of one
case. A `disjoint genset` of providers and patients would not. Cy has no
license number, which `unique` ignores.

The end `supervisor` has no facts of its own. The equation
`supervisor = supervision.overseer` computes it from the supervisions.

## What Tuesday gets wrong

[Tuesday](Tuesday.state) breaks every constraint. Without the axioms it
is accepted.

```text
appointedHere fails for appendectomy, where s = Ana and StaffAppointment.instances = {anaAtMercy, anaAtMercyAgain, boAtMercy, cyAtMercy}.
unique licenseNumber fails. Ana and Bo have the same licenseNumber 101.
acyclic supervisor fails. Ana → Cy → Bo → Ana is a cycle.
unique provider, hospital fails. anaAtMercy and anaAtMercyAgain have the same provider Ana and hospital Mercy.
disjoint staff, patient fails. In kneeRepair, Bo is in staff and patient.
```

Each message follows the location of the constraint and the code
`invariant-violated`. See [the constraints](../../relational-extension.md#2101-constraints-on-ends-and-attributes)
and [why they exist](../../design-decisions/relational-language.md#rel-22-unique-disjoint-and-acyclic).
