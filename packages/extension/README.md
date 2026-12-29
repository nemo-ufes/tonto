# tonto: a textual ontology modeling language

**tonto** is a textual ontology modeling language. It was designed to bring the way development feels today — textual, direct, tool-friendly, and iterative — to ontology-based conceptual modeling. Models are plain text and require no special tools to view, edit and publish, while dedicated tooling adds editor support, immediate feedback, modularity, refactoring, and seamless integration with version control.

tonto brings the ontological distinctions of the Unified Foundational Ontology (UFO) (ISO/IEC DIS 21838-5) directly into the modeling language, guiding the development of well-founded ontology models.

The project includes a VS Code extension for tonto and an accompanying command-line tool. Write a `.tonto` file to describe an ontology using kinds, roles, relators, events, and the relations between them. The tools help you choose valid constructs and explain problems as you model.

tonto and its tools were designed from the outset to support LLM-based agents. Language guidance and formal rules provide agents with the context and constraints needed to create, inspect, and modify ontology models while preserving their structural and semantic integrity. Humans and LLM agents benefit from many of the same properties: explicit textual representation, clear rules, fast feedback, and good tooling.

The name is a backronym for *t*extual *onto*logies. It also means “silly” or “dizzy” in Portuguese. The wordplay is intentional: **serious ontologies, seriously fun.**


## Start modeling in VS Code

Install the tonto VSIX in VS Code 1.95 or later, then run **Tonto: Get Started**. The walkthrough can create your first ontology, open the language guide, show validation, and introduce the optional OWL gUFO-based export. The VSIX includes everything needed to edit models and use that export; it does not require a separate Node.js installation.

A VS Code workspace can start as an ordinary folder with one `.tonto` file and can later hold several ontologies. Run **Tonto: New Ontology...** to create one, or write this as `people.tonto`:

```tonto
/// People and their employment.
ontology people

/// A person, in the everyday sense.
kind Person

/// A person employed by an organization.
role Employee specializes Person

/// An organization of people.
kind Organization

/// An organization that employs people.
role Employer specializes Organization

/// The employment binding an employee and an organization.
relator Employment {
    @mediation [1..*] -- [1] (const) Employee
    @mediation [1..*] -- [1] (const) Employer
}

@material relation Employee [1..*] -- worksFor -- [1..*] Employer derivedFrom Employment
```

The `ontology` header makes this a one-file ontology. `kind` gives `Person` and `Organization` their own identity. `Employee` and `Employer` are roles their instances play while an employment holds. Each `Employment` binds exactly one employee and one employer: the `[1]` at each mediated end says that. The `[1..*]` at each relator end says an employee or employer participates in at least one employment and may participate in several. `worksFor` is the material relation derived from that relator. A `///` line immediately above a declaration documents its domain meaning; VS Code shows that text on hover and in completion proposals.

For the complete vocabulary, run **Tonto: Open Language Guide** in VS Code or `npx tonto guide` in a source checkout. Its catalogs are printed from the same tables used by validation and completion.

## Model with feedback

The extension provides:

| In the editor | What you can do |
|---|---|
| **Problems and Quick Fix** | See errors and warnings with concrete repairs. Where a repair requires a modeling decision, choose from the offered alternatives. |
| **Completion and snippets** | Find admissible stereotypes, types, relation ends, documentation tags, and common declaration shapes. |
| **Hover and navigation** | Read a declaration's meaning, natures, inheritance, and multiplicities; go to definitions, find references, and rename across files. |
| **Formatting and highlighting** | Keep the model consistently laid out and distinguish its semantic elements as you read. |
| **Modeling patterns** | Run **Tonto: Insert Modeling Pattern...** on a blank line to insert a validated example with linked domain names. In an `.axioms` file, it inserts axioms. |

The pattern catalog includes roles and their founding relators, phase partitions, parthood, constitution, causation, and multi-level modeling. Read a pattern when choosing a modeling shape: `npx tonto patterns` lists them in a source checkout, and `npx tonto patterns role-and-relator` shows one. For axioms it includes roles defined by their relators, computed values, uniqueness within a whole, acyclic dependencies, and periods that do not overlap.

tonto checks a model as part of its workspace because relations in other files can establish whether a class is well formed. The optional `tonto.antiPatterns` setting adds advisory OntoUML anti-pattern diagnostics when reviewing a model.

## Standalone axioms and states (preview)

Write standalone axioms in a `.axioms` file beginning with
`axioms staffing of people`. A `.state` file such as
`state Today of people { individual Ana, Bo: Person }` supplies
a population. Both refer to the workspace ontology named `people`.

The editor checks names and types as you work, and whether each state
satisfies the axioms. Hover shows the inferred type of
a variable or a path, how many values it can have, and the axioms that define
or constrain what is named. Completion offers what fits at the cursor, and
**Quick Fix** offers repairs, some of which change the ontology. It also
rewrites statements in the notation of OCL, logic or Alloy. Renaming a
declaration of the ontology also changes the axioms and states that use it, and
**Format Document** works in both. In the state editor, run **Tonto: Select
Axiom Files...** to choose the axioms for that ontology, then **Tonto: Evaluate
State** to check the population. Violations appear in **Problems**, with the
values that cause them. The choice
is written in the ontology header, so `tonto check` and `tonto evaluate` use it
too, and so does the `tonto_evaluate` tool that agents call. Axiom files that
are not listed there remain independent drafts. Hover on a declaration of the
ontology shows the listed axioms that are about it.

A state can say what it should give, as in `expect: Adult.instances = {Ana}`,
or what it should break, as in `expect violation of plausible` or, for an axiom
without a name, `expect violation of "age < 130"`. A multiplicity goes with its
end, as in `expect violation of Loan.book [1]`. Whatever else a state violates
is an error, while you type and in every `tonto check`.

A file can hold several states. **Evaluate State** evaluates the one at the
cursor. A state with `like` in its header starts from another one of the file,
and `without` leaves something out of what that one says:
`state NotLent like Friday { without L1 }`.

With the cursor on an invariant, a conjecture or an independence claim, *Write this at document level* and *Write this in the
context of "X"* turn `context Loan { invariant dueLater: lentOn < dueOn }` into
`invariant dueLater: all l: Loan | l.lentOn < l.dueOn`, and back.

Write `conjecture oneBikeEach: #loans <= 1` in the axioms for what you believe
follows from them. It constrains nothing, and a valid state that makes it false
gets a warning. If the theorem prover [Vampire](https://vprover.github.io/) is
installed, **Prove** above the conjecture asks it whether the conjecture follows. The
answer appears in its place: click **Proved** to see the axioms that the proof uses, or
**Refuted** to open a state in which the conjecture is false. If the axioms calculate with numbers,
install [Z3](https://github.com/Z3Prover/z3) as well. It is used beside Vampire and settles much more there. If a state that you saved satisfies the
axioms and refutes it, **Refuted by …** names that state, without asking Vampire. **Prove all** above the
header, or **Tonto: Prove Conjectures**, asks about every conjecture, and also whether the
axioms contradict each other or leave a type without any possible instance, or a relation or an attribute without any possible value. An invariant that
follows from a multiplicity or repeats another axiom gets a hint as you type. **Prove all** finds the less obvious ones, which get **Follows from other axioms: show why**, and a quick fix that
turns it into a conjecture or removes it. An edit takes back only the answers that it concerns, and
**Prove the rest** asks about those. In a
terminal `tonto prove` does the same, and agents have `tonto_prove`. The exports to Alloy and TPTP
ask about each conjecture too.

Write `independence severalBikes: some p: Person | #p.loans > 1` for what the axioms leave open on
purpose. It constrains nothing either. **Check independence** above it has Vampire look for a state in which
it is true and one in which it is false. **Independent** means that there are both, and **Show where it is
true** and **Show where it is false** open them. **Not independent** shows which axioms settle it.
If they are right, **Turn into a conjecture** beside it, also a quick fix, writes what they settle in place of the
claim: the formula if it is always true, or else its opposite.

Vampire also shows what an axiom says. **Show what it allows and forbids** above an
invariant opens a state that the axioms allow, beside the same state with the smallest change that the
invariant forbids. **Show an example** above a definition opens a state with an instance or a value of
it. Read them to find out whether the axiom says what you meant. **Save as Tests**, at the top of
that editor, saves both states in one `.state` file beside the axioms, and every later check tests the axioms with them.
In a terminal, use `tonto examples`. Agents have `tonto_examples`.

Run **Tonto: Explore States...** from an ontology or its axioms to browse the
states they admit. Choose **Alloy** or **Bundled Z3**, then enter a Tonto formula
such as `some p: Person`, or leave it blank. The total scope limits the number of
individuals and type objects. With bundled Z3, `10, Person<=3, Loan=1` gives a
total of up to ten, up to three persons, and exactly one loan. Per-type bounds
name ultimate sortals. Use a formula for a bound on a role or a subkind.
Leave the scope blank to use the suggested bound.

In **Vary**, enter types or qualified members such as
`Loan.bike` to see alternatives that differ there. Leave it blank to vary the
whole state. **Next Instance** and **Previous Instance** browse the read-only
preview. **Save as Test** writes the current state with its formula as an
expectation. Run **Explore States...** again from the preview to try the other
engine with the same formula, total scope, and fields to vary.

Both searches use standalone states and finite pools of attribute values.
Tonto checks each displayed state with its evaluator and reports translation
limits, exhaustion, and timeout. Bundled Z3 runs without a separate solver
installation. It currently explores present individuals and the types declared
in the ontology, with primitive and enumeration attribute values. For Alloy,
install the Alloy distribution and Java 11 or later. Point the user setting
`tonto.alloy.jar` or `ALLOY_JAR` at the distribution JAR. Tonto also looks for
it in `/Applications/Alloy.app` on macOS.

**Tonto: Export to Datalog...** writes the ontology with its axioms, or a state
with its facts, as a program for the Datalog engine Soufflé. **Tonto: Export to
Alloy...** writes a model for the Alloy Analyzer, which looks for situations
that the axioms admit. **Tonto: Export to TPTP...** writes axioms for a theorem
prover, which shows that something holds in every state.

## Grow and share an ontology

Start with one file. When the ontology grows, **Tonto: New Package...** creates a package file and updates the ontology file; the *Split into an ontology file and package* refactoring on the `ontology` header performs the initial split. Package files start with `package <name> in <ontology>`. Use `use` to refer to another package of the same ontology, and `import` to refer to an external ontology by the location of its ontology file. The `.tonto` ontology can be shared and imported in its own form.

If the `people.tonto` ontology above is published on the web,
`conference.tonto` can import it from its URL:

```tonto
ontology conference
import people from <https://example.org/people.tonto>

event Conference
@participation relation people.Person (const participants) [0..*] -- attended -- [0..*] (addOnly) Conference
```

`people.Person` refers to `Person` in the imported `people` ontology. Replace
the example URL with the published file's URL. Run `npx tonto fetch
conference.tonto` to retrieve it before checking; checking itself stays
offline. For a file of the imported ontology in the same folder, use
`<people.tonto>` instead.

## Export the ontology

If you also need gUFO-aligned OWL/Turtle, add a namespace above the ontology header and run **Tonto: Export to gUFO...**:

```tonto
/// People and their employment.
/// @label People
/// @namespace https://example.org/people#
ontology people
```

The gUFO export checks the ontology and its listed axioms and writes `people.ttl` beside its ontology file. If the header has no namespace, the gUFO export command asks for one and saves it in the header. **Tonto: Export to Plain OWL...** writes the same ontology with no reference to gUFO, as `people.owl.ttl`.

## Agents

The extension also exposes the language guide, validation, repairs, patterns, and export as tools to VS Code agents. **Tonto: Set Up Codex and Claude in Workspace** configures the bundled MCP server and project instructions for those agents.

## Acknowledgements

Matheus Lenke Coutinho and João Paulo A. Almeida are the original designers of tonto. This project reimplements the grammar, validation and other features of the [legacy tonto project](https://github.com/nemo-ufes/tonto-legacy), which was mainly authored by Matheus Lenke Coutinho at the [NEMO Ontology & Conceptual Modeling research group](https://nemo.inf.ufes.br) at the Federal University of Espírito Santo (UFES), Brazil.

tonto's language design, concrete syntax, and OntoUML/UFO semantics are the work of the [NEMO Ontology & Conceptual Modeling research group](https://nemo.inf.ufes.br), in cooperation with the [Semantics, Cybersecurity & Services (SCS) group](https://www.utwente.nl/en/eemcs/scs/) throughout various research projects, which have received among others the support of CNPq, CAPES and FAPES over the years.

Giancarlo Guizzardi, Tiago Prince Sales and Claudenir M. Fonseca should be acknowledged for their ongoing contributions, along with the contributors to [OntoUML](https://github.com/OntoUML).

## License

MIT. The extension includes code from other open-source packages; their
licenses and notices are in `out/THIRD-PARTY-NOTICES.txt` inside the installed
extension.
