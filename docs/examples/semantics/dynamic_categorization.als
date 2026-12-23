module dynamic_categorization
open mlt_dynamicclassification

// The two listed types cover the base disjointly in both worlds.
// Only the higher-order membership of Extra varies between the runs.
one sig W1, W2 extends World {}
one sig Base, Left, Right, Extra, H, a, b, outside extends Entity {}

pred scheme {
  Base + Left + Right + Extra in W1.iof.FOT
  H in W1.iof.SOT
  outside in W1.iof.Individual
  all w: World | {
    w.iof.Base = a + b
    w.iof.Left = a
    w.iof.Right = b
    Left + Right in w.iof.H
  }
  no W1.iof.Extra
  W2.iof.Extra = a
  W1.iof.H = Left + Right + Extra
  Base in H.characterizes
}

// A third classifier can be in H precisely where it is empty.
variable: run {
  scheme
  W2.iof.H = Left + Right
  Base in H.partitions
} for exactly 11 Entity, exactly 2 World expect 1

// If Extra stays in H, then a has two classifications in W2.
fixed: run {
  scheme
  rigid[H]
  Base in H.partitions
} for exactly 11 Entity, exactly 2 World expect 0

// The complete disjoint list itself does not imply that H partitions Base.
overlap: run {
  scheme
  rigid[H]
  Base in H.compCharacterizes
  Base not in H.partitions
} for exactly 11 Entity, exactly 2 World expect 1
