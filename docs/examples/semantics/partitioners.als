module partitioners
open mlt_dynamicclassification

// Keep the example out of the facts so the checks can range over other inputs.
one sig W1, W2 extends World {}
one sig Car, ModelA, ModelB, CarModel, PopulatedCarModel, a, b extends Entity {}

pred example {
  Car + ModelA + ModelB in W1.iof.FOT
  CarModel + PopulatedCarModel in W1.iof.SOT
  all w: World | {
    w.iof.CarModel = ModelA + ModelB
    w.iof.PopulatedCarModel = { m: w.iof.CarModel | some (w.iof).m }
    w.iof.Car = w.iof.ModelA + w.iof.ModelB
  }
  W1.iof.ModelA = a
  no W1.iof.ModelB
  W2.iof.ModelB = b
  no W2.iof.ModelA
}

dynamic: run {
  example
  rigid[CarModel]
  Car in CarModel.partitions & PopulatedCarModel.partitions
  CarModel in PopulatedCarModel.properSpecializes
  not theoremT14
} for exactly 10 Entity, exactly 2 World expect 1

// An extra classifier in the wider partitioner must be empty in that world.
assert DifferenceIsEmpty {
  all p, q, base: Entity, w: World |
    (base in p.partitions & q.partitions and q in p.specializes) implies
      (all t: w.iof.q - w.iof.p | no (w.iof).t)
}
check DifferenceIsEmpty for exactly 10 Entity, exactly 2 World expect 0

// The reverse lower bound matters even with no assumption of rigidity.
pred alsoPartitions {
  Car in PopulatedCarModel.partitions
  CarModel in PopulatedCarModel.properSpecializes
}
pred wider {
  Car + ModelA + ModelB in W1.iof.FOT
  CarModel + PopulatedCarModel in W1.iof.SOT
  Car in CarModel.partitions
}
pred requiredCars {
  all w: World, m: w.iof.CarModel | some (w.iof).m
}

// Allow an extra Individual outside Car so even two populated models fit.
optionalCars: run { wider and alsoPartitions } for exactly 11 Entity, exactly 2 World expect 1
widerOnly: run { wider and requiredCars } for exactly 11 Entity, exactly 2 World expect 1
mandatoryCars: run { wider and alsoPartitions and requiredCars } for exactly 11 Entity, exactly 2 World expect 0
