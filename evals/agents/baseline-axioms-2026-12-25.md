# Agent evaluation baseline for axioms, 2026-12-25

One run of each case with Claude Code 2.1.358, which selected `claude-opus-5-6`,
over the built tonto MCP server at commit `70fdc50`. No theorem prover was
available, as in every run of these cases.

| Case | Result | Tool calls that Tonto answered with an error | Seconds |
|---|---|---|---|
| `define` | Pass | A quantifier over an end written `h: hires`, repaired as proposed; a state tried before its axioms were saved | 29 |
| `invariants` | Pass | Three states that could not be read | 41 |
| `translate` | Pass | None. One hint, answered by rewriting the axiom | 30 |
| `correct` | Pass | See below | 27 |
| `conjecture` | Pass | One state that could not be read | 29 |
| `states` | Pass | None | 36 |

Every agent read the guide and validated the saved workspace after its last edit.
Each that wrote a new file of axioms listed it in the header. Every one also evaluated states,
its own or the given ones. After `conjecture` the agent reported that
`somebodyElse` is refuted, and by which state. Those that tried `tonto_prove` or
`tonto_examples` said that nothing was proved.

`correct` was easier in this run than it is now. One of the two axioms given then,
`mentor != self`, is refused because a mentor is optional, and the hook said so. The case
now gives `not (self in mentor)`, which nothing reports. It has not been run since.

One run of each case with one model shows that the cases can be passed. It
does not measure how often they are. Since all of them pass, the places where the
agents lost time say more than the verdicts:

- **An individual of a type of types.** `individual M instanceOf VanModel` in a
  state is answered with "M cannot instantiate VanModel at this level", without
  a repair. The agent had to find out from a pattern that a model of vans is written
  `subkind M (instanceOf VanModel) specializes Van`.
- **The instances of a type as a fact.** `Patient.instances = {Ana, Bo}` in a
  state is answered with "No member instances on Patient", which does not say
  to give each individual its type.
- **A fact about an individual's type.** `Ana instanceOf Passenger` on a line of its
  own gets the right repair, and then causes a second error in a later line that has
  nothing wrong with it.
- **A hint about a correct axiom.** `a.sailor = b.sailor implies a = b` is told that it also
  compares a value with itself. That case is trivially true here, and the
  agent rewrote the axiom for the hint alone.
- **The size of answers.** Claude Code passes on the structured result of a tool
  and not its text. A clean validation is 35 characters as text, and 281
  or more as the structure with paths and hashes. The list of patterns, which one agent
  read to choose from, is 39,843. The guide has 33,107, more than
  all other answers together in five of the six runs.

`conjecture` has another rule to impose than in this run. That nobody treats themself, as it
asked then, now holds in every ontology, since a relator binds at least two individuals. The
case asks for one treatment at most of a patient by the same physician instead. It has not been
run since.
