# Answer the anti-pattern checks

A model of surgery says who is on the staff of a case and who the
patient is. Can they be the same person? The [structure](surgery.tonto)
does not say. The optional anti-pattern checks of `tonto check` ask about
such gaps. The [axioms](answers.axioms) answer them.

| The check asks | Answer |
|---|---|
| `RelOver`: can one person be on the staff and the patient of a case? | `staff disjoint patient` |
| `BinOver`: can a provider report to themselves? | `acyclic supervisor`, which also excludes longer cycles |
| `RepRel`: can a provider have two appointments at one hospital? | `unique provider, hospital` |
| `AssocCyc`: must the staff of a case be appointed at its hospital? | The invariant `appointedHere` |

Each answer is an invariant. One answer needs none: that a license number
belongs to one provider is said where the number is declared, in
`licenseNumber: unique number [0..1]`.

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
`staff disjoint patient` allows this, since it compares the ends of one
case. A `disjoint genset` of providers and patients would not. Cy has no
license number, which `unique` ignores.

The end `supervisor` has no facts of its own. The equation
`supervisor = supervision.overseer` computes it from the supervisions.

## What Tuesday gets wrong

[Tuesday](Tuesday.state) breaks every invariant, and the declaration of
`licenseNumber`. Without the axioms only the last is reported.

```text
Invariant "acyclic supervisor" fails. Ana → Cy → Bo → Ana is a cycle.
Invariant "unique provider, hospital" fails. The StaffAppointment on line 9 and the StaffAppointment on line 11 have the same provider Ana and hospital Mercy.
Invariant "staff disjoint patient" fails for kneeRepair, where staff and patient share Bo.
appointedHere fails for appendectomy, where s = Ana and StaffAppointment.instances = {the StaffAppointment on line 9, the StaffAppointment on line 11, the StaffAppointment on line 12, the StaffAppointment on line 13}.
CareProvider.licenseNumber is unique. Ana and Bo have the same licenseNumber 101.
```

The states give no names to the appointments and the supervisions, so a message says where each
of them is written. Each message follows the location of the invariant or the attribute, and
the code `invariant-violated` or `unique-violated`. See
[the constraints](../../relational-extension.md#2101-constraints-on-ends-and-attributes)
and [why they exist](../../design-decisions/relational-language.md#rel-22-unique-and-acyclic).
