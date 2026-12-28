# Can Tonto say what a tree is?

**Investigation · December 26, 2026.** Graphs, trees, orders, sequences,
sets and groups consist of abstract individuals and nothing else. What
matters about them is their form, so nearly all of it has to be said in
axioms. These six small ontologies test how far Tonto and its axioms get.

| Ontology | What it describes | Axioms | States |
|---|---|---|---|
| [graphs](graphs.tonto) | Graphs with and without directions, maps between them | [connections](connections.axioms) | [Square](Square.state), [Triangle](Triangle.state), [Parallel](Parallel.state) |
| [trees](trees.tonto) | Trees and rooted trees, on top of the graphs | [growth](growth.axioms) | [Family](Family.state) |
| [orders](orders.tonto) | Partial orders, chains, lattices | [comparison](comparison.axioms) | [Divisors](Divisors.state) |
| [sequences](sequences.tonto) | Sequences with repetitions | [succession](succession.axioms) | [Level](Level.state) |
| [sets](sets.tonto) | Sets of sets, and the numbers built from them | [membership](membership.axioms) | [Numbers](Numbers.state), [Twins](Twins.state) |
| [groups](groups.tonto) | Groups, given by a table | [composition](composition.axioms) | [Turns](Turns.state), [Rearrangements](Rearrangements.state) |

**In short.** Finite structures can be defined, recognized and checked, and
the definitions stay close to those of a textbook. Two things are out of
reach: recursion beyond the closure of an end, and the claim that
something exists which no state lists. None of the conjectures here that need
induction, counting or a finite structure was proved in this run, although every state tests them.
The [cvc5 study](../../cvc5.md) later proved the counting step in
`Numeral.next` and identified the finite-order lemma needed for
`Lattice.hasTop`.

After `npm run build`, run these commands from the repository root. The first checks
everything and reports only hints.

```sh
d=docs/examples/structures
node packages/language/bin/tonto.js check $d
node packages/language/bin/tonto.js evaluate $d/trees.tonto $d/Family.state \
  --query=tree.types --query=tree.root --query=tree.height --query=low.depth
```

```text
tree.types = {graphs.Graph, graphs.ConnectedGraph, Tree, graphs.DirectedGraph, RootedTree, graphs.SimpleGraph, graphs.BipartiteGraph, graphs.AcyclicGraph}
tree.root = {top}
tree.height = 2
low.depth = 2
```

The state says only that `tree` is a graph with five vertices and four arrows.
That it is a tree, where its root is and how high it is all follow.

## What can be defined?

**The form of a structure.** Each special graph is a `subkind` with a
definition. It is rigid, as it should be, since an abstract individual cannot
lose its form.

```tonto
definition: RootedTree iff graphs.DirectedGraph(self)
    and (one r: vertices | no r.incoming and vertices subsets r.successors*)
    and all v: vertices | #v.incoming <= 1
```

**What a place is in it.** A leaf is a node without children, the depth of
a node is the number of its ancestors, `#parent+`, and the height of a tree is the
greatest depth in it, `max v: vertices[Node] | v.depth`. `root`, `parent` and `children` are ends with a definition.
A [role](../../design-decisions/temporal-semantics.md#time-16-abstract-individuals-do-not-play-roles)
would be wrong for any of them, because no vertex can stop being the root of its tree.

**Bounds.** The common upper bounds of two elements are `x.above & y.above`.
With that, a lattice takes four lines.

```tonto
definition: Lattice iff all x: elements, y: elements |
    (some u: x.above & y.above | x.above & y.above subsets u.above) and
    (some l: x.below & y.below | x.below & y.below subsets l.below)
```

**When two are the same.** An individual has an identity of its own, even if it is
abstract. That a set is no more than its members has to be said, and then
[two empty sets](Twins.state) violate it. A graph has no such axiom here, because two graphs
of one form are two graphs. `Isomorphism` says that they have the same form.

**One individual in every state.** The empty set is declared in the
[axioms](membership.axioms), so each state can use `zero`. The others are declared
where they are needed.

## What can be proved?

The 21 conjectures and two independence claims test the prover as well. This
needs Vampire and takes ten to twenty seconds for each ontology. The states are
[evaluated first](../../logic-exports.md#55-what-saved-states-settle), and what one of them shows is not asked.

```sh
node packages/language/bin/tonto.js prove docs/examples/structures/orders.tonto
```

| Conjecture | `tonto prove` | Alloy, up to 4 of a type | True of every state? |
|---|---|---|---|
| `noLoops`, `sameRoot`, `chainsAreLattices`, `oneJoin`, `oneTop`, `oneEmptySet`, `sameSet`, `oneIdentity` | proved | no counterexample | yes |
| `hasTop`, `hasSource`, `hasLeaf`, `numbered` | undecided | no counterexample | yes, because a state is finite |
| `withoutCycle`, `twoColors`, `ordered` | undecided | no counterexample, `ordered` not finished | yes, by induction |
| `isTree`, `deeper`, `next` | undecided | no counterexample | yes, by induction and counting |
| `handshakes` | undecided | not finished | yes, by induction and a sum |
| `involution` | undecided | no counterexample | yes, by a short calculation |
| `sameDegrees` | refuted by [Parallel](Parallel.state) | counterexample | no |

- **Finite and infinite.** What Vampire proves holds in infinite structures as
  well. The whole numbers in their order form a lattice without a top, so
  `hasTop` has no proof. No state is a counterexample either, and the answer stays `undecided`.
- **Induction.** For Vampire, `successors+` is a relation with the axioms of a
  closure. No axioms of first-order logic [say that it is the smallest one](../../logic-exports.md#4-tptp).
  Tonto adds the step of an induction for what an axiom says of a single step or a conjecture
  of a path, as in "a parent is older". The conjectures here need more than that.
- **Calculation.** `x.inverse.inverse = x` needs only the laws of a group, and is still not found.
  For a proof, the translation has one sort for everything and tests the type in each axiom.
  Written by hand with a sort for each type, two similar laws took Vampire
  less than two seconds. With one sort, the tests and a relation for each end, as Tonto writes them,
  they had no answer in 20.
- **Sums.** `handshakes` says that the degrees of all vertices add up to twice the number of edges.
  Every state tests it. A proof would have to count each edge from its ends, and what Vampire
  knows of a sum is [too little for that](../../logic-exports.md#4-tptp).
- **A wrong conjecture.** `sameDegrees` says that an isomorphism keeps the degree of each
  vertex. Alloy found that it does not. The definition looks at neighbors only, and two edges can
  connect the same two vertices. [Parallel](Parallel.state) keeps the case as a test. Without that file, `tonto prove`
  finds a counterexample itself.
- **Independence.** That a lattice can be a chain or not, and a group commutative or not, is shown with
  two states each. For a group that is not commutative Vampire would have to find 6 elements and
  36 compositions, and it does not. [Rearrangements](Rearrangements.state) has them.

## What cannot be said?

| Wanted | What happens | What to write instead |
|---|---|---|
| Depth by recursion, `depth = (parent.depth else 0) + 1` | `definition-cycle` | `#parent+`, which works where ancestors form a chain. The distance between two vertices of a graph has no such form |
| The graph can be colored with three colors | `some m: GraphMap` finds only a map that the state has | List the map. For two colors, `BipartiteGraph` manages with a closure |
| A tree falls apart without any one of its edges | A closure repeats a named end, not a path that leaves out an edge | Count: `#edges = #vertices - 1` |
| Each number has a next one | No state is valid, since it would not end. `tonto prove` cannot tell whether the axioms are consistent | `[0..1]`, so a state has the numbers up to some point |
| `x * y` for two elements | An end has one source | `Composition`, with `unique left, right` and an axiom that no combination is missing |
| `letters = {"l", "e", "v", "e", "l"}` for an `ordered` attribute | An expression [reads it as a set](../../relational-extension.md#24-defining-the-values-of-an-attribute), here with three members | Positions, as in [Level](Level.state) |

The second row deserves attention. A mathematician says that a coloring exists if
there could be one. A state is complete, so in it exists what it
lists. This is right for persons and purchases. For abstract individuals, which do not come into
being, it means that each state chooses the part of mathematics it speaks of.

## What is awkward?

- **Tables.** A group of 6 elements takes 36 individuals, because an
  operation on two elements has to be an individual for each pair.
- **Parts.** `<>--` fits the vertices of a graph, and each association takes `const` on
  both ends. But a graph can have a single vertex, and `whole-with-one-part` asks
  for a second one, as if it were a car. None of the stereotypes of parthood
  admits abstract individuals.
- **Pairs.** The hint `quantifier-includes-diagonal` appears eight times, wherever a law
  speaks of any two elements. Here the two may be the same.
- **Other formats.** Datalog and Alloy take every definition and invariant. The SHACL shapes leave
  out connected and bipartite graphs, trees, depth and height, because a
  property path cannot repeat what these repeat. OWL states few of the definitions.

## What would help most?

1. **Give each type a sort of its own** in what Vampire reads for a proof, where the axioms never
   mix them. The search for a state [does so already](../../logic-exports.md#5-proving-a-conjecture).
2. **Say when only an infinite structure would do**, instead of `undecided`.
3. **Recursion along an end without cycles**, for values such as depth, distance and size.
   It is an [open question](../../relational-extension.md#13-open-questions).

## Changes to try

Try each on a copy of the folder.

| Change | Expected result |
|---|---|
| In Triangle, turn `ca` around: `tail = a head = c` | The graph is acyclic, which the state does not expect |
| In Family, add an arrow from `right` to `low` | `low` can be reached in two ways. The graph is no longer a rooted tree and has no member `root` |
| In Level, give `p4` the content `V` | The word is no palindrome |
| In Numbers, add another set with the only member `n1` | `extensional` fails for both |
| In Square, map `d` to `black` | `keepsEdges` fails: `a` and `d` are neighbors, and `black` is not its own |
| In Turns, let `third` and `third` give `third` | `associative` fails |
| In sets, require a successor: `[1] (successor)` | `n3.successor requires [1]`, however many numbers the state has |
