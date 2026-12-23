// Sale after independently computing the paths through positions.
// Both copies read the same inputs. No preference among fixed points.
abstract sig Person {}
one sig Ana, Bo extends Person {}
lone sig Cy extends Person {}
abstract sig Relator {}
one sig Goods, Price, Sale extends Relator {}
one sig Input {
  path: Relator -> Person,
  eligible, required, alternative: set Person
}
sig Answer {
  partner: set Person,
  mediates: Relator -> Person
}
pred satisfies[p: set Person, m: Relator -> Person] {
  m = Input.path :> p
  p = Input.eligible & (Input.alternative + Relator.m)
  Input.required in p
}
fact Equations {
  all a: Answer | satisfies[a.partner, a.mediates]
}
pred positionsOnly { no Cy and no Input.alternative }
pred sale {
  positionsOnly
  Input.path = Relator -> Person
  Input.eligible = Person
}
pred twoEach { all a: Answer, r: Relator | #(r.(a.mediates)) = 2 }
pred disagreement {
  some disj a, b: Answer | a.partner != b.partner or a.mediates != b.mediates
}

// Enumerate all interpretations of the equations for each fixed input.
raw: run { sale and no Input.required } for exactly 1 Answer expect 1
oneParty: run { sale and Input.required = Ana } for exactly 1 Answer expect 1
endpoints: run { sale and Input.required = Person } for exactly 1 Answer expect 1
bounds: run { sale and no Input.required and twoEach } for exactly 1 Answer expect 1
// Change only the pool of reachable candidates for the bound-only variant.
threeBounds: run {
  some Cy
  no Input.alternative
  Input.path = Relator -> Person
  Input.eligible = Person
  no Input.required
  twoEach
} for exactly 1 Answer expect 1
threeRequired: run {
  some Cy
  no Input.alternative
  Input.path = Relator -> Person
  Input.eligible = Person
  Input.required = Person
  twoEach
} for exactly 1 Answer expect 0
conflict: run {
  positionsOnly
  Input.path = Relator -> Ana
  Input.eligible = Person
  Input.required = Person
} for exactly 1 Answer expect 0

// Search for two solutions on the SAME facts, including a positive control.
ambiguous: run { sale and no Input.required and disagreement } for exactly 2 Answer expect 1
determined: run { sale and Input.required = Person and disagreement } for exactly 2 Answer expect 0

// Vary all inputs, including an independent way to qualify as a partner.
fun reached: set Person { Relator.(Input.path) }
pred covered { (Input.eligible & reached) in Input.alternative + Input.required }
assert CoveredPathsDetermine { covered implies not disagreement }
check CoveredPathsDetermine for exactly 2 Answer expect 0

// With no Answer atoms, the fact above cannot preselect consistent inputs.
// Check the construction itself, including detection of unsupported endpoints.
fun result: set Person { Input.eligible & (Input.alternative + reached) }
assert Construction {
  covered implies ((Input.required in result) iff satisfies[result, Input.path :> result])
}
check Construction for exactly 0 Answer expect 0
assert Agreement {
  covered implies (all a: Answer | a.partner = result and a.mediates = Input.path :> result)
}
check Agreement for exactly 1 Answer expect 0
// Removing the eligibility guard from the final relation can add a spurious pair.
guardMatters: run {
  positionsOnly
  Input.eligible = Ana
  Input.required = Ana
  Input.path = Relator -> Person
  some a: Answer | a.mediates != Input.path
} for exactly 1 Answer expect 1
