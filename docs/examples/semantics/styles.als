// One probe represents the memberships of one possible bicycle.
// Different probes need not coexist in any one population.
abstract sig Style {}
one sig Mountain, Road extends Style {}
lone sig Extra extends Style {}
sig Probe { uses: set Style }
enum Switch { On, Off }

fun listed: set Style { Mountain + Road }

// A finite experiment for two listed styles and at most one extra.
// Assume no constraints connecting the choices of different bicycles.
pred profiles[minimumOne, maximumOne, complete, disjoint, strong: Switch] {
  // Ordinary bounds apply to all styles, set modifiers to the list.
  minimumOne = On implies (all p: Probe | some p.uses)
  maximumOne = On implies (all p: Probe | lone p.uses)
  complete = On implies (all p: Probe | some (p.uses & listed))
  disjoint = On implies (all p: Probe | lone (p.uses & listed))

  // Possibility commitments can use different witnesses.
  all s: Style | some p: Probe | s in p.uses
  complete = Off implies (some p: Probe | no (p.uses & listed))
  disjoint = Off implies (some p: Probe | listed in p.uses)

  // Comparison only. Reconstruct the stronger pattern requirements.
  // These are NOT the general meaning of a Tonto multiplicity.
  strong = On implies {
    minimumOne = Off implies (some p: Probe | no p.uses)
    maximumOne = Off implies (some p: Probe | not lone p.uses)
  }
}

// Single cases for the Analyzer. check.py adds all combinations.
onlyBounds: run { no Extra and profiles[On, Off, On, On, Off] } for 7 Probe expect 1
requireOverlap: run { no Extra and profiles[On, Off, On, On, On] } for 7 Probe expect 0
withExtra: run { some Extra and profiles[On, Off, On, On, On] } for 7 Probe expect 1
