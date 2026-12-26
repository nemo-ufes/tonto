# Datalog for Tonto state evaluation

**Design analysis and executable examples**

The [exchange](instances-extension.md#61-the-partners-to-an-exchange)
has two position pairs, one agreement and no asserted mediations.
The proposed evaluator computes six mediation links. Change just the
definition of a partner to “someone mediated by an economic relator”
and the rules become circular. On the same facts the circular equations
have **four fixed points**. Only one satisfies the endpoint and count
checks. A positive Datalog program selects the empty one.

That difference is a reason to [resolve the endpoint dependency](relational-extension.md#831-resolving-an-endpoint-dependency)
before evaluating the rules. The rewritten sale recovers all six
links. The proposal still rejects every remaining definition cycle.
The [Datalog export](logic-exports.md#2-datalog) implements this analysis.
Datalog gives us an executable account of much of the proposed
[state evaluation procedure](relational-extension.md#95-evaluation-order).
Allowing every program an engine can run would change the language.

## 1. Run the examples

With [Soufflé](https://souffle-lang.github.io/) installed, run this
from the repository root. The examples were checked with version 2.5.

```sh
souffle -D - docs/examples/datalog-states.dl
```

The [program](examples/datalog-states.dl) contains the facts, rules and
expected tuples. An empty `difference` table means all comparisons
passed. Read the rows even on a successful exit. They give the missing
or unexpected tuple and the test that produced it. To inspect all
results, add `.output observed` to a scratch copy.

| Case | What to look for |
|---|---|
| Worker | A contractor qualifies without an employer. An unsupported claim fails. |
| Sale | Two partners for each of three relators. Changing the payee gives three partners for the agreement alone. |
| Circular sale | The raw least fixed point fails. A separate enumeration tests all four choices of partners. The rewritten rules recover both partners. |
| Overlapping redefinitions | Each applicable branch must agree with the union, even an empty branch. |
| Relay | Four legs give three runners and three historical role memberships. |
| Bicycle styles | Two spellings of one membership count once. An unpopulated style has size zero. |

These are hand translations of selected predicates. They omit unrelated
declarations and checks. The interpreter receives neither Tonto text
nor a generated program. The rules below sometimes omit the example
identifier or use shorter names. An underscore denotes a fresh
anonymous variable, a comma means conjunction and `!` tests absence.

## 2. What the input commits us to

The ontology supplies axioms. A [state](instances-extension.md#21-completeness)
supplies a finite interpretation once the evaluator has applied the
specified consequences and definitions. An open description that omits
a contract still permits one. In a complete state with no contract,
a test for its absence succeeds. The same translation cannot answer
both questions by looking for a missing tuple.

Resolve names, normalize inverse orientations and select definitions
before classifying input facts. Use a stable identifier for each
declaration, individual and classifier. Two relations with the same
verb can have different owners. A classifier used as a value keeps
the identity it has in a membership assertion. Compare datatype
values by their Tonto equality. Retain source locations separately
so two derivations of one value still count once.

Keep these predicates separate even if they share the same arity.

| Predicate family | Contents and permitted use |
|---|---|
| Input facts (EDB) | Ordinary memberships, ordinary links and values, structural declarations, identities and natures. Retain raw links even when their endpoints fail a check. |
| Claims and exact sets (also EDB) | Statements to verify, with a separate marker for each exact set, including an empty one. |
| Computed predicates (IDB) | Ordinary consequences, definitions, intermediate results and closures. Only the selected rules can populate each defined extension. |
| Violations (IDB) | Failed obligations and witnesses. No definition reads these predicates. |

A claim about a defined type can supply its **ordinary** supertype
memberships under [§2.9](relational-extension.md#29-assertions-about-defined-types-and-members).
Track that origin for `domain-rests-on-claim`. A claimed defined
membership itself still needs independent evidence. A claimed defined
tuple supplies neither the tuple nor an existential witness.

### Inclusion has two operational readings

Suppose `R specializes S`. In every admissible interpretation
`R ⊆ S`. Which predicate can the evaluator populate?

| Status after elaboration | Operation |
|---|---|
| Both ordinary | Include the pairs of R when completing S. |
| R defined, S ordinary | Check every computed pair against the independently completed S. |
| S independently defined | Compute S from its definition. Check inclusion for R. |
| S defined by a cover containing R | Include R in the selected union. Check the redefinition for each applicable receiver. |

For the second row, generate the following violation.

```prolog
outside(X,Y) :- specific(X,Y), !general(X,Y).
```

Generating `general(X,Y) :- specific(X,Y).` here would conceal the
missing pair. It could also introduce a dependency cycle if the
specific filters the general. The distinction follows from
[§2.11](relational-extension.md#211-flags-and-subsetting-on-defined-members).
It does not weaken inclusion as a logical consequence in an open
description.

## 3. From expressions to rules

For each expression carry the tuple of its free variable bindings,
including the receiver when present. Write `env(K)` for the finite
relation of those bindings. Here `K` abbreviates columns. A top-level
formula starts with one empty binding, even in an empty population.
A class invariant starts with one binding per instance. A value
expression produces rows `value(K,V)`. A formula produces `holds(K)`
for the bindings that make it true.

The environment is essential. If an expression yields nothing for Ana,
we must still be able to test its emptiness, count its values or
compare it with another empty expression.

| Tonto expression | Translation for each binding |
|---|---|
| Name, literal, bound variable, `self` | Produce the corresponding singleton. A classifier name yields its identity. |
| `e.end` | Join each value of `e` with the oriented association or attribute. Project away the intermediate receiver. |
| Set union, intersection, difference | Two rules with the same head, a join on the same value, or a positive row filtered by absence in the other result. |
| `x in f` | Join the value of `x` with the values of `f`. An absent `x` produces no successful binding. `x not in f` is its complement. |
| `e subsets f`, `e = f`, `e != f` | Look for a left-only value, a difference in either direction, or its presence, respectively. Inclusion and equality succeed when their counterexamples are absent. |
| `some e`, `no e`, `#e` | Project to bindings, subtract that projection from the environment, or count the distinct projected values for each binding. |
| `e else f` | The rows of `e`, and the rows of `f` for bindings with no row in `e`. |
| `one e` | Project to bindings, then exclude those with two different values. |
| `C(x)`, `R(x,y)` | Join single-valued argument results with the interpreted predicate. An empty argument produces no successful binding. |
| `and`, `or`, `not`, `implies` | Intersection, union, complement relative to the environment, or absence of a true antecedent with a false consequent. |
| `P iff Q` | Union of the bindings where both hold and the environment less those where either holds. |
| Comprehension | Extend the environment by the classifier's instances or enumeration literals for `x: T`, or join it with the values of `e` for `x in e`. Keep successful rows and project the bound value. |
| `e[P]` | Join the values of `e` with the extension of the classifier `P`, or with the predicate that an auxiliary `P` names. |
| `some`, `no`, `all`, `one` with a binding | Project successes, exclude successes, exclude counterexamples, or require a single distinct success. Universal quantification over an empty domain succeeds. |
| `e disjoint f` | Look for a value of both, and succeed when there is none. |
| `unique a, b`, a `unique` attribute | Report two different receivers that have a value in common for every listed member. |
| `acyclic e` | Report a receiver in its own closure under `e`. |
| `let` | Substitute with lexical bindings preserved, or name the intermediate predicate and pass all free variables. |

For example, inclusion, universal quantification and counts can share
the same environment even if neither input contains a row for `K`.

```prolog
extra(K,V) :- leftValue(K,V), !rightValue(K,V).
included(K) :- env(K), !extra(K,_).
counterexample(K,X) :- env(K), domain(X), !satisfies(K,X).
universal(K) :- env(K), !counterexample(K,_).
size(K,N) :- env(K), N = count : { leftValue(K,_) }.
```

Count a projection onto the value being counted. Counting the join
that produced it can count two paths to one person. Soufflé evaluates
[aggregates over stable relations](https://souffle-lang.github.io/aggregates).
Only cardinality is needed here.

Resolve overloaded operators first. Numeric `+` and `-` are arithmetic.
Join present operands, suppress division by zero and preserve the
[datatype and absence rules](relational-extension.md#51-values-and-sets).
For an absent optional Boolean, copying the value yields no row.
Testing it as a formula fails. A formula defining a Boolean attribute
must also produce `false` for each failing binding. The example program
uses small integer counts. Exact rationals, temporal values and
datatype equality need a faithful representation before extending
these results to the full language.

### Producing an extension

Use all declared supertype and nature restrictions to construct a type's
candidate domain. For a relation bind both participant domains. For an
attribute bind its owner. The generic rules have these shapes.

```prolog
classified(X) :- candidate(X), condition(X).
related(X,Y) :- source(X), target(Y), conditionForPair(X,Y).
attribute(X,V) :- owner(X), expression(X,V).
```

Why does a one-way rule implement an `iff` here? Every satisfying
binding produces a tuple. Conversely, every result has a derivation
from the selected body because no other input or rule can add to the
head. With disjunction, take all clauses of that one definition.
This argument depends on completed prerequisites. It also explains
why adding a claimed result as a fact breaks exactness.

### Checking an extension

For an exact assertion, keep an identifier `J` for each contributing
assertion. Two separate equalities must succeed independently.

```prolog
missing(J,X,Y) :- listed(J,X,Y), !related(X,Y).
unexpected(J,X,Y) :- exact(J,X), related(X,Y), !listed(J,X,Y).
falseClaim(X,Y) :- claimed(X,Y), !related(X,Y).
brokenInvariant(X) :- instance(X), !holds(X).
```

An exact empty assertion supplies `exact(J,X)` with no listed values.
A positive inclusion claim permits additional values. Run the same
checks in either orientation and check multiplicities over both owner
domains, including owners with zero links. Preserve the offending
binding for each failed invariant. A violation never repairs its input.

## 4. Four translations

### Workers and employment

In [the Worker example](relational-extension.md#76-defining-worker),
an employment or a service contract suffices. The asserted links are
available before checking whether their endpoints qualify as workers.

```prolog
worker(P) :- person(P), employee(_,P).
worker(P) :- person(P), contractor(_,P).
employedBy(P,O) :- worker(P), organization(O), employment(E),
                   employee(E,P), employer(E,O).
unsupported(P) :- workerClaim(P), !worker(P).
```

Ana has a job and Bo has a contract. Only Ana has an employer through
the job. The shared `E` prevents an employee of one employment from
being joined to the employer of another. Cy's claim has no witness.
Prefiltering `employee` by `worker` would lose Ana's evidence. Preserve
the input for endpoint checks even if a link names a non-person.

### The economic agreement

For [the exchange ontology](relational-extension.md#77-the-parties-to-an-economic-agreement),
let `position(P,X)` unite the commitment and claim ends of a pair.
Use the original ends separately for the mirror invariant. In the
ordinary sale the rules reduce to the following.

```prolog
party(X,A) :- bearer(X,A).
party(X,A) :- counterparty(X,A).
partner(A) :- person(A), party(_,A).
atPair(P,A) :- pair(P), partner(A), position(P,X), party(X,A).
atAgreement(G,A) :- agreement(G), partner(A), pairs(G,P), atPair(P,A).
mediates(R,A) :- atPair(R,A).
mediates(R,A) :- atAgreement(R,A).
```

The last two rules implement one definition. They are justified by
[covering redefinitions](relational-extension.md#213-definitions-from-covering-redefinitions).
Each branch is included in the general association. Every general pair
has a receiver in a specific, where equality requires that pair in
the corresponding branch. The two inclusions establish equality.
Apply the declared coverage test independently. An uncovered receiver
with no links would escape a check on tuples alone.

| State | Goods pair | Price pair | Agreement |
|---|---|---|---|
| Sale | Ana, Bo | Ana, Bo | Ana, Bo |
| Cy receives payment | Ana, Bo | Bo, Cy | Ana, Bo, Cy |

In the second row the agreement violates its bound of two. Keep the
three computed partners in the diagnostic. The bound cannot select
which partner to discard.

**Overlap.** For each applicable branch `B` and receiver `X`, test
both directions of the equality. The inclusion into the union holds
by construction for contributors. The other direction can still fail.

```prolog
missingFromBranch(B,X,Y) :- applies(B,X), general(X,Y), !branch(B,X,Y).
```

Build `applies` from the receiver's classifications. A branch with no
rows can still owe Ana. Deriving applicability from `branch` itself
would miss exactly that case. The example checks an empty branch,
two disagreeing nonempty branches and a receiver in just one specific.

### Relay and historical role

The [relay](relational-extension.md#78-who-ran-in-a-relay) defines
which people ran in a completed race. A runner may run several legs.

```prolog
ranIn(P,R) :- person(P), relay(R), leg(R,L), ran(P,L).
relayRunner(P) :- person(P), ranIn(P,_).
```

The four legs have runners Ana, Bo, Cy and Ana. Projection removes the
second witness for Ana. The result contains three participations and
three role memberships. The first rule expresses the domain's exact
definition of running in the relay. Participation in a part alone does
not establish that the whole has no other participants. A single state
cannot establish that an event's participants stay fixed across time.

### Bicycles and higher-order types

Use [the fleet state](instances-extension.md#1-a-fleet-and-one-of-its-states)
without bike41. The following rules apply to the **ordinary**
memberships in that example. Both the property assertion and the
ordinary membership for bike17 supply the same tuple.

```prolog
member(X,T) :- ordinary(X,T).
member(X,T) :- assertedStyle(X,T).
member(X,U) :- member(X,T), specializes(T,U).
hasStyle(X,T) :- member(X,"Bicycle"), member(T,"BikeStyle"), member(X,T).
fleetSize(T,N) :- member(T,"BikeStyle"), N = count : { member(_,T) }.
```

MountainBike has size one and RoadBike size zero. Specialization makes
bike17 a Bicycle. Its style instantiates BikeStyle. Instantiation is
nontransitive, so bike17 does not instantiate BikeStyle.

For the general translation, normalize both spellings before splitting
ordinary memberships from claims. Restrict propagation into a defined
type to an obligation to check. Include power type consequences over
the assembled classifier graph, including state-local classifiers.
For [`supertypes` and `subtypes`](relational-extension.md#32-specialization),
project the full semantic specialization relation in each direction,
excluding identity pairs. Include canonical power type consequences.

One logical instantiation relation need not mean one recursive Datalog
predicate. For example, computing a type from the complement of another
type through an undifferentiated `member(X,T)` can look like recursion
through negation. Generate separate predicates for resolved classifiers
or for each completed stage. For a classifier variable, combine all
statically possible targets. Assemble the final membership view from
those predicates. Retain the [order and nature checks](relational-extension.md#31-instantiation).

## 5. Why stratification alone is insufficient

In a stratified program, a positive dependency can stay in the same
stratum. Negation and the aggregates used here read completed lower
strata. Evaluate each positive recursive component to its least fixed
point. See [Abiteboul, Hull and Vianu, chapter 15](https://wiki.epfl.ch/provenance2011/documents/foundations%2Bof%2Bdatabases-abiteboul-1995.pdf#page=396)
for the treatment of stratified negation.

Check the Tonto dependency graph **before** translation. Include the
participant domains, auxiliaries, ground paths and covering unions.
Resolve provable endpoint dependencies under relational §8.3.1.
Reject every remaining cycle among user definitions. Allow positive recursion
inside the implementation of an operator with specified reachability
semantics. For a repeatable step the following rules compute `+` and
`*` over the allowed starts.

```prolog
plus(X,Y) :- start(X), step(X,Y).
plus(X,Z) :- plus(X,Y), step(Y,Z).
star(X,X) :- start(X).
star(X,Y) :- plus(X,Y).
```

Paths of length one seed `plus`. Each application appends one edge.
Induction on path length gives every reachable target. Induction on
derivations excludes other targets. The least fixed point here is
exactly the requested reachability relation.

### A counterexample with four fixed points

Replace the partner definition in the sale with
`definition: AgreementPartner iff some mediatedBy`. The program's `cycle` case deliberately runs
the raw recursive rules alongside the acyclic translation.

Write `P` for a proposed set of partners. Let `H` contain the unfiltered
pairs of relators and parties reached through the positions, including
the agreement's parties. In this sale every relator reaches both Ana
and Bo. The target guard on the pair mediation and the union give

```text
M(P) = { (r,a) in H | a in P }
F(P) = { a: Person | some r has (r,a) in M(P) }
     = P ∩ {Ana, Bo}
```

The circular membership equation is `P = F(P)`. The companion checks
each possible interpretation separately from the positive recursive run.

| P | Fixed point? | Partners per relator | Position endpoints valid? | Bound of two satisfied? |
|---|---|---:|---|---|
| Empty | Yes | 0 | No | No |
| Ana | Yes | 1 | No | No |
| Bo | Yes | 1 | No | No |
| Ana and Bo | Yes | 2 | Yes | Yes |

Starting with the empty extension derives nothing. Rejecting that
result on its violations would miss the admissible interpretation.
Choosing the largest fixed point in general would be equally
unjustified. Remove the endpoint evidence and mandatory bounds in an
abstract example with the same equation and several solutions remain.
The ontology has made no choice among them.

### Resolving the endpoint dependency

In this exchange every party reached through the positions is required
to be a partner by an **independent asserted link's endpoint axiom**.
Those constraints imply `range(H) ⊆ P`. The circular equation implies
`P ⊆ range(H)`. Together they force `P = range(H)` in any satisfying
interpretation. The [endpoint analysis](endpoint-dependencies.md)
proves a more general result. In this case the program computes
`qualified` from people reached through the positions. It then
evaluates `guardedPair` and `guarded` with those people as the
participant domain. It compares every resulting tuple with the
independent position-based definition. Both produce six links in the
sale and seven when Cy receives payment.

Deleting target guards generally is unsound. If an organization
employs Ana and Bo and only Ana is a manager, restricting an employee
path to a Manager target legitimately drops Bo. Treating the target as
a check on all employees would reject that valid state. Retain the
candidate restrictions and both association domains after the rewrite.

## 6. Scope of the correspondence argument

For a resolved acyclic ontology and a finite complete state, compare
the computed extensions and the witnesses for violations, including
on invalid input. The reference is the state procedure in
[§9.5](relational-extension.md#95-evaluation-order), separate from
[entailment over possible interpretations](relational-extension.md#10-satisfiability-and-entailment).

1. **Safety.** Bind variables in positive domain or value predicates
   before negation, comparisons and aggregation. Bind each output to a
   positive input or a finite deterministic result. Use the enclosing
   environment for complements. No rule creates a domain individual.
2. **Termination.** Finite ordinary closure and reachability add only
   tuples over existing identifiers. Each subsequent nonrecursive
   expression has finite input and finite output. This argument
   excludes recursive arithmetic and functions generating fresh values
   on a cycle. It assumes the datatype operations terminate.
3. **Agreement.** For a fixed binding, prove by induction that each
   value predicate enumerates exactly the expression's set and each
   formula predicate retains exactly its successful bindings. Joins
   witness navigation, projection removes duplicates, complements use
   the same domain, and §5 handles closure. Induct next over definition
   order using §3's exactness argument and §4's union argument. Finally
   compare the two differences for each equality and retain every
   violating binding. Source locations require a separate mapping.
4. **Conservativity.** With the same selected definitions and inputs,
   introducing auxiliary predicates for expressions leaves the old
   predicates unchanged after projection. Check changes to definition
   selection separately. An association newly determined by a cover
   may now be omitted from a state where the previous procedure
   required its tuples. Logical redundancy of the union does not imply
   identical input requirements.

These are proof obligations and arguments for the fragment described
here. The companion exercises individual cases. It cannot establish
full correspondence for every datatype, higher-order model or diagnostic.

## 7. Implications for the proposals

- Keep a table of which structural consequences supply state facts
  and which produce obligations. In particular, qualify “ordinary
  specialization consequences” in §9.5 step 3 by the inclusion rules
  in §2.11. A computed subrelation must not silently fill an ordinary one.
- Test the Tonto dependency graph separately from the generated rule
  graph. The former must be acyclic after the endpoint rewrite. The
  latter can safely contain recursion implementing closure.
- Preserve exact-set markers, receiver domains and diagnostic
  witnesses in every backend. Compare the same invalid inputs across
  native and snapshot evaluation, including the empty overlap branch
  and the zero-size fleet.
- Test any proposed extension to the endpoint rule against the
  [finite comparison](examples/endpoint-dependencies.dl). Matching
  a single fixed point in one state cannot justify a general rewrite.
