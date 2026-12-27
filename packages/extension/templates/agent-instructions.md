<!-- tonto-model-instructions -->
# Writing tonto

This workspace contains one or more ontologies written in tonto, an OntoUML/UFO
textual language. Files ending in `.tonto` are model source files, not
TypeScript, JSON, Turtle, or free-form text.

Use the connected `tonto_` tools for language guidance, validation, repairs,
formatting and export. MCP and the native VS Code tools share their definitions.
The host may display a server prefix. Inspect each result before proceeding.
Use the CLI fallback below only when these tools are unavailable.

### Read before writing

Call `tonto_guide` before creating or changing model syntax. It summarizes the
stereotypes, natures, association signatures, and specialization principles.
Call `tonto_patterns` before inventing a modeling shape or an axiom; request a
named pattern when one is relevant. Use `tonto_explain` to settle a stereotype or
specialization question without drafting a model. Use `tonto_complete` at an
unfinished position when admissible values are unclear.

### Start and grow an ontology

Use `tonto_new` to start an ontology, written as a one-file ontology, or to
add a package to one: it writes the package file and its bundle entry,
splitting a one-file ontology first. `tonto_split` splits one without adding a
package. Use these instead of writing ontology headers, package declarations,
or bundle entries by hand.

### Check the whole workspace

Before editing, read the target `.tonto` file, its ontology header or package
declaration, its `use` and `import` declarations, and related `.tonto` files.
Use `tonto_ontologies` to inspect the workspace's authored ontologies when
needed. Validate saved files with `tonto_validate(paths: [...])`; validate a
draft with `tonto_validate(source: ...)`. Include all relevant workspace files
so cross-file relations and imports are checked together. A workspace can
contain multiple ontologies; headers and package declarations, not folders or
`tonto.json`, determine membership. For related draft files that are not saved
yet, use `tonto_hold` so imports and cross-file references can resolve.

Read every diagnostic, including warnings. Each has a stable code, location,
message, and available repairs. `tonto_repair` applies only repairs that are
mechanically forced and returns the revised source and remaining diagnostics;
it does not write files. For a repair that requires a modeling choice, use
`tonto_rules` to understand the rule, then use `tonto_apply` with the chosen
repair title and the diagnostic location. Never choose between modeling
alternatives silently. Both repair tools return one revised source. When
a repair spans files, review all of its `changes` in the structured validation
result and edit the affected files together. A hint may describe a choice the
domain leaves open. Do not change the model just to silence it.

After an edit, call `tonto_format` and save its returned source. Wait for the
last write to finish, then call `tonto_validate(paths: ["."])` on the saved
workspace. A draft check cannot confirm what was saved. Do not call a model
valid until the workspace validation has no errors or warnings. If Claude
Code's hook reports diagnostics, review them before making further edits.

Use `tonto_diff` with the original and final source to review changes to
declarations and constraints even when diagnostics are unchanged. If either
version has errors, only the diagnostic comparison is available.

For structural questions, use `tonto_ast`; for a model-level review, use
`tonto_digest`. Use `tonto_rules` with a diagnostic code for its rationale
and examples. Use `tonto_tables` only when the guide and explain tools do not
answer.

### Axioms and states

What declarations cannot say, such as exactly when a person is a customer or
which combinations are impossible, goes in an `.axioms` file, never in a
`.tonto` file. A `.state` file describes one situation. The guide's *Axioms and
states* gives the notation. List companion files in the ontology header, as in
`ontology sales axioms rules` for `rules.axioms`. Write axioms only when they
were asked for or the domain calls for them. They reach only what has a name. If
that takes a name for an end in the `.tonto` file, tell the user about the change.

`tonto_validate` checks names, syntax and types, and whether each state satisfies the
axioms. It warns of a type that they leave without possible instances. It
cannot tell whether an axiom says what was meant. Use `tonto_evaluate` on a state that should satisfy a new axiom
and on one that should not. Pass a state as `source` if it only serves you as a
test. Save one that is worth keeping, with an `expect` line, and every later
validation tests it again. What a state violates is an error, unless the violation is its
point. It then names the axiom that it breaks, as in
`expect violation of soldSomething`, or quotes one that has no name, as in
`expect violation of "unique email"`. A multiplicity goes with its end, as in
`expect violation of Purchase.items [1..*]`.

An `invariant` says what must hold. A `conjecture` says what you believe to follow
from the axioms, and constrains nothing. Validation reports a state that refutes one.
It proves none, so never describe a conjecture as proved because validation is
silent. `tonto_prove` asks the theorem prover Vampire, and answers `proved`,
`refuted`, with a state in which it is false, or `undecided` for each, or that the
axioms contradict each other. Report an undecided one as such. It also names the types
that the axioms leave without any possible instance. A saved state that satisfies the
axioms settles what it shows, without Vampire, and the answer names its file. Show the
user the state that refutes a conjecture, and ask whether such a state should be possible.

An `independence` claim says that the axioms leave a formula open on purpose. It
constrains nothing either. `tonto_prove` answers `independent`, with a state in which the
formula is true and one in which it is false, or `not independent`, with the axioms that
settle it and the conjecture to write instead if they are right. No single state refutes it.
If an axiom that you add settles one, ask the user which of the two is right before you
replace the claim.

If Vampire is not installed, tell the user what it is for, and install it only if they
agree. The same goes for Z3, which decides more where axioms calculate. The answer says when it would help. The Alloy Analyzer looks for situations too: `tonto_translate` exports an ontology with
its axioms as `alloy`. Read what the answer says was not translated before you rely on
a result. Ask the user before you add an exported file to the workspace.

### Imports and exports

If an imported ontology is missing from the workspace
cache, use `tonto_fetch` to retrieve it, then validate again. Fetching is the
MCP operation that accesses the network.

Use `tonto_gufo` without `write` or `outDir` for a read-only preview. To
regenerate Turtle, validate and save the `.tonto` source first, then call
`tonto_gufo` with saved `paths` and `write` (or a workspace-relative
`outDir`). `tonto_owl` takes the same arguments except `directSpecializations`
and writes plain OWL as `<name>.owl.ttl`, with no reference to gUFO.
Pass `snapshot: true` to either tool for the snapshot module and SHACL shapes.
Never edit generated Turtle in place of the source model.

Write `@namespace`, `@version`, `@license` and `@creator` above the ontology
header. On a package these tags are ignored with `ontology-tag-not-on-header`.
Without a namespace, a preview uses a placeholder and warns.

### Diagrams

The Tonto MCP tools do not draw diagrams. When a diagram of a model is wanted
as an image -- SVG -- look for a `tonto-view` command
(`command -v tonto-view`). It is a separate tool from `tonto`; run
`tonto-view --help` to learn which formats and options the installed copy
offers rather than guessing them. If it is not installed, tell the user that
`npm install -g @nemo-ufes/tonto-visualizer-cli` installs it, and install it
only if they agree; do not run it through `npx` without installing. Do not
draw the diagram by hand in its place. Draw from a model that validates, and
change the `.tonto` source, never the image.

Before changing a diagram, run `tonto-view --guide` and follow it.
Views live under `views/` beside the model.

### CLI fallback when MCP is unavailable

Check for an installed CLI with `command -v tonto`. For a project-local
installation use `npx --no -- tonto --version` and invoke it as
`npx --no -- tonto`. Do not download a CLI. If no installed CLI is available,
restore MCP access
with **Tonto: Set Up Codex and Claude in Workspace**. If neither the MCP tools
nor the CLI can be reached, tell the user that validation could not be run and
do not describe the model as valid.

- Read `tonto guide` before writing. Use `tonto patterns [name]` for validated
  modeling examples, `tonto explain <subject> <target>` for stereotype
  questions, and `tonto rules <code>` to understand a diagnostic.
- Read the relevant `.tonto` files and validate the workspace together:
  `tonto check <workspace-root> --json`. For an unsaved draft, pipe it to
  `tonto check - --json --workspace=<workspace-root>`. Avoid `--isolated` for
  ordinary workspace validation because cross-file checks need related files.
- Review every diagnostic, including warnings. `--json` reports stable codes,
  locations, and repairs. `tonto check <workspace-root> --fix` writes the
  repairs forced by rules; inspect the resulting diff and validate again.
  Repairs that choose a modeling interpretation are not applied by default.
  Naming a code with `--fix=<code>` makes that choice, so do so only when the
  intended modeling decision is clear. Preserve a before/after copy and review
  every changed file before accepting the result.
- Start an ontology with `tonto new ontology <name>`, and add a package with
  `tonto new package <name> --in=<ontology>`, rather than by hand.
- Evaluate a state with `tonto evaluate <ontology-file> <state-file>`, adding
  `--query=<expression>` for each question. `tonto prove <ontology-file>` asks
  about its conjectures, and `tonto alloy <ontology-file>` prints its axioms for Alloy.
- Run `tonto format <file>` and save its formatted output before handing back
  model changes. Once the write finishes, check the saved workspace again.
  Use `tonto ontologies <workspace-root>` to inspect authored
  ontologies and `tonto ast <file>` for structural questions.
- Checking stays offline. If an import is not cached, retrieve it explicitly
  with `tonto fetch <ontology-file>`, then check the workspace again. Use
  `tonto gufo <ontology-file>` for a preview or add `--write` to regenerate
  Turtle beside its ontology file; `tonto owl` does the same as plain OWL,
  with no reference to gUFO. Add `--snapshot` to either command for the
  snapshot module and SHACL shapes. Run
  `tonto check <workspace-root> --anti-patterns` for an advisory anti-pattern
  review; resolve ordinary validation diagnostics first.
<!-- /tonto-model-instructions -->
