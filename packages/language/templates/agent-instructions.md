<!-- tonto-model-instructions (cli) -->
# Writing tonto

This workspace contains one or more ontologies written in tonto, an OntoUML/UFO
textual language. Files ending in `.tonto` are model source files, not
TypeScript, JSON, Turtle, or free-form text.

Use the installed `tonto` command as the source of truth for language guidance,
validation, repairs, formatting, and export. Run it as `tonto` when it is on
the path, or as `npx --no -- tonto` when it is installed only in this project;
`--no` makes npx refuse to download a package it does not find. Check with
`npx --no -- tonto --version`. Do not download or run any other copy of the
CLI. If no installed CLI can be reached, tell the user that validation could
not be run, make only small, reviewable edits, and do not describe the model as
valid.

### Read before writing

Run `tonto guide` before creating or changing model syntax. It summarizes the
stereotypes, natures, association signatures, and specialization principles.
Run `tonto patterns` before inventing a modeling shape or an axiom, and
`tonto patterns <name>` for one that is relevant. Use
`tonto explain <subject> <object>` to settle whether one stereotype may
specialize another, and `tonto explain @<stereotype> [<nature> <nature>]` for
what an association stereotype relates, without drafting a model.

### Start and grow an ontology

`tonto new ontology <name> [folder]` writes `<name>.tonto`, a one-file
ontology. `tonto new package <name> --in=<ontology> [folder]` writes a package
file and adds its bundle entry to the ontology file, splitting a one-file
ontology first. `tonto split <ontology-file>` splits one without adding a
package. Use these instead of writing ontology headers, package declarations,
or bundle entries by hand.

### Check the whole workspace

Before editing, read the target `.tonto` file, its ontology header or package
declaration, its `use` and `import` declarations, and related `.tonto` files.
Use `tonto ontologies <workspace-root>` to list the workspace's authored
ontologies. A workspace can contain multiple ontologies; headers and package
declarations, not folders or `tonto.json`, determine membership.

Validate the workspace together: `tonto check <workspace-root> --json`. For an
unsaved draft, pipe it to `tonto check - --json --workspace=<workspace-root>`.
Avoid `--isolated` for ordinary validation, because cross-file checks need the
related files.

Read every diagnostic, including warnings. `--json` reports each with a stable
code, location, message, and available repairs. Run `tonto rules <code>` for a
rule's rationale, example, and repairs. `tonto check <workspace-root> --fix`
writes only the repairs a rule forces. Repairs that choose a modeling
interpretation are not applied by default; naming a code with `--fix=<code>`
makes that choice, so do so only when the intended modeling decision is clear,
and say which decision it was. Never choose between modeling alternatives
silently. A repair may change more than one file; keep a copy of each file
before repairing, and review every changed file before accepting the result.

After an edit, run `tonto format <file>` and save the returned text. Never
redirect the command directly to its input file, since the shell truncates
it first. Wait for the last write to finish and run
`tonto check <workspace-root> --json` again. Check the saved changes against
the intended constraints even if the diagnostics stayed the same. Do not call
a model valid until the workspace check reports no errors or warnings.
In Claude Code, a hook checks each `.tonto`, `.axioms` or `.state` file after
it is edited; resolve its diagnostics before making further model edits.

Use `tonto ast <file>` for exact structural questions. After ordinary
diagnostics are resolved, `tonto check <workspace-root> --anti-patterns` adds
the advisory anti-pattern review.

### Axioms and states

What declarations cannot say, such as exactly when a person is a customer or
which combinations are impossible, goes in an `.axioms` file, never in a
`.tonto` file. A `.state` file describes one situation. The guide's *Axioms and
states* gives the notation. List companion files in the ontology header, as in
`ontology sales axioms rules` for `rules.axioms`. Write axioms only when they
were asked for or the domain calls for them. They reach only what has a name. If
that takes a name for an end in the `.tonto` file, tell the user about the change.

`tonto check` checks names, syntax and types, and whether each state satisfies the
axioms. It warns of a type that they leave without possible instances. It
cannot tell whether an axiom says what was meant. Run
`tonto evaluate <ontology-file> <state-file> --query=<expression>` on a state
that should satisfy a new axiom and on one that should not. Keep a state outside
the workspace if it only serves you as a test. Save one that is worth keeping,
with an `expect` line, and every later check tests it again. What a state
violates is an error, unless the violation is its point. It then names the axiom
that it breaks, as in `expect violation of soldSomething`, or quotes one that has
no name, as in `expect violation of "unique email"`. A multiplicity goes with its
end, as in `expect violation of Purchase.items [1..*]`.

An `invariant` says what must hold. A `conjecture` says what you believe to follow
from the axioms, and constrains nothing. A check reports a state that refutes one.
It proves none, so never describe a conjecture as proved because the check is
silent. `tonto prove <ontology-file>` asks the theorem prover Vampire, and answers
`proved`, `refuted`, with a state in which it is false, or `undecided` for each, or
that the axioms contradict each other. Report an undecided one as such. It also names
the types that the axioms leave without any possible instance. A saved state that
satisfies the axioms settles what it shows, without Vampire, and the answer names its
file. Show the user the state that refutes a conjecture, and ask whether such a state
should be possible.

An `independence` claim says that the axioms leave a formula open on purpose. It
constrains nothing either. `tonto prove` answers `independent`, with a state in which the
formula is true and one in which it is false, or `not independent`, with the axioms that
settle it and the conjecture to write instead if they are right. No single state refutes it.
If an axiom that you add settles one, ask the user which of the two is right before you
replace the claim.

If Vampire is not installed, tell the user what it is for, and install it only if they
agree. The same goes for Z3, which decides more where axioms calculate. The answer says when it would help. `tonto alloy <ontology-file>` prints the axioms for the Alloy Analyzer, which
looks for situations too. Read what it says was not translated before you rely on a
result. Ask the user before you add an exported file to the workspace.

### Imports and exports

Checking stays offline. If an imported ontology is not in the workspace cache,
retrieve it explicitly with `tonto fetch <ontology-file>`, then check the
workspace again.

Use `tonto gufo <ontology-file>` to preview the checked model's gUFO Turtle,
and add `--write` to regenerate each ontology's `.ttl` beside its ontology
file. An ontology header may carry `@namespace`; without one, a preview uses a
placeholder and warns. The `@version`, `@license`, and `@creator` tags above
the ontology header are included in the exported header, and `--snapshot` also
writes the snapshot module and its SHACL shapes. Each ontology is exported as
its own document. `tonto owl` takes the same options except
`--direct-specializations` and writes plain OWL,
with no reference to gUFO, as `<name>.owl.ttl`. Never edit generated Turtle in
place of the source model.

### Diagrams

When a diagram of a model is wanted as an image -- SVG -- look
for a `tonto-view` command (`command -v tonto-view`, or
`npx --no -- tonto-view` when it is installed only in this project). It is a
separate tool from `tonto`; run `tonto-view --help` to learn which formats and
options the installed copy offers rather than guessing them. If it is not
installed, tell the user that
`npm install -g @nemo-ufes/tonto-visualizer-cli` installs it, and install it
only if they agree; do not run it through `npx` without installing. Do not
draw the diagram by hand in its place. Draw from a model that checks clean,
and change the `.tonto` source, never the image.

Before changing a diagram, run `tonto-view --guide` and follow it.
Views live under `views/` beside the model.

### With the editor

The tonto VS Code extension adds completion, hover, Problems, and quick fixes.
Its **Tonto: Set Up Codex and Claude in Workspace** command connects agents to
the same operations as tools, and replaces these instructions with ones for
those tools.
<!-- /tonto-model-instructions -->
