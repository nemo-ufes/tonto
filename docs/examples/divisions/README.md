# What do Vitória, Pisa and Alexandria have in common?

In [ThreeCountries](Comparison.state) the three municipalities belong to
different national types. Each of those types is itself an instance of
`MunicipalType`. Follow the same chain up from Vitória in the
[ontology](divisions.tonto).

| Expression | Result | Meaning |
|---|---|---|
| `Vitoria.form` | `BrazilianMunicipality` | The form of this division in Brazil |
| `Vitoria.form.level` | `MunicipalType` | The tier shared by all three municipal forms |
| `AdministrativeLevel(MunicipalType)` | `true` | The municipal tier is one of the administrative levels |

The two partitions in the ontology close the lists of forms and levels.
The [axioms](hierarchy.axioms) assign each form to one country, so
`Vitoria.country` follows from its form. A wrong parent cannot change it.

## What follows in OWL?

In [plain OWL](divisions.owl.ttl) and [gUFO](divisions.ttl), add just
`divisions:Vitoria a divisions:BrazilianMunicipality .` The
[instantiation rules](../../owl-instantiation.md) entail the form and
its level. The property chain then gives Vitória's country. The two
enumerations limit the lists to the eleven forms and three levels.
An alias for a listed name is still possible. The state files also
check the parent rules, which the core OWL documents leave open.

## Which divisions can contain others?

The example covers selected subnational divisions. A parent is the next
wider unit in the hierarchy used here. The link makes no claim about
which government can direct another.

- [Brazil](Brazil.state) puts Vitória in Espírito Santo. The
  [IBGE account of the federal units](https://www.ibge.gov.br/apps/quadrogeografico/pdf/qg_2023_020_UF.pdf)
  distinguishes the Federal District, which has no municipalities.
- [Italy](Italy.state) covers the arrangements in which a comune belongs
  to a province or a metropolitan city. The comune of Firenze and the
  metropolitan city of Firenze are distinct entities at different levels.
  [Article 114](https://www.senato.it/istituzione/la-costituzione/parte-ii/titolo-v/articolo-114)
  identifies the four Italian forms used here. Special regional arrangements
  outside these two paths are out of scope.
- [United States](UnitedStates.state) gives counties and incorporated
  municipalities a state as parent. County overlap is a separate relation.
  [Atlanta extends into Fulton and DeKalb counties](https://dca.georgia.gov/document/plans/community-assessment-part-2-2011/download#page=33).
  [Alexandria is an independent city](https://www.alexandriava.gov/hub/alexandria-city-government)
  in Virginia and has no county affiliation.

## Run the tests

From the repository root, check all four state files and query the comparison.

```sh
d=docs/examples/divisions
npx tonto check "$d"
npx tonto evaluate "$d/divisions.tonto" "$d/Comparison.state" --state=ThreeCountries \
  --query=Vitoria.form --query=Vitoria.form.level \
  --query=MunicipalType.instances --query=MunicipalType.instances.instances
```

The four valid states exercise all eleven forms. Each invariant has a
variant that violates it. The `TwoLevels` state also checks that assigning
a second level to a form fails even when no division of that form exists.

With Vampire installed, run `npx tonto prove docs/examples/divisions/divisions.tonto`
to verify that a division can never be its own ancestor.
