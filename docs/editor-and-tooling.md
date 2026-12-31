# Editor and tooling

The VS Code extension is the main editing surface for tonto. It bundles the
language server, validator, formatter, gUFO export, and agent tools; a modeler
installing the VSIX does not need a separate Node.js installation. See
[installation.md](installation.md) for installation and workspace setup.

## Editing a model

| Feature | Behavior |
|---|---|
| Problems | Reports syntax and ontology diagnostics with stable codes and source positions. Optional anti-pattern diagnostics are advisory. |
| Quick Fix | Offers concrete edits: correcting keywords or references, repairing cardinalities, imports, natures, and specializations, or choosing among alternative modeling repairs. |
| Completion | Narrows stereotypes, `of` natures, supertypes, relation ends, and references to what is admissible at the cursor. It also proposes declaration snippets and documentation tags. |
| Hover | Explains a declaration's stereotype, effective natures, inheritance, ultimate sortal, members, relation ends, and implicit `[1]` bounds. It includes `///` documentation, and the [axioms](#standalone-axioms-and-states-preview) that define or constrain the declaration. |
| Navigation | Supports definitions, references, rename, document and workspace symbols, and folding across files. |
| Highlighting | Distinguishes stereotypes, types, attributes, relations, end names, natures, and cardinalities using semantic tokens. |
| Formatting | Normalizes spacing and indentation while preserving blank lines used for grouping; it does not change the parsed model. |

On a blank package-level line, **Tonto: Insert Modeling Pattern...** opens
the validated pattern catalog. The inserted domain names are linked: changing
a declaration updates its references in the inserted model. In an `.axioms` file the
same command offers the patterns for axioms, whose names are then those to replace
by the names of your ontology. **Tonto: Open
Language Guide** displays the guide. Its catalogs are printed from the
validator's tables; the principles beside them are prose.

Quick fixes distinguish a rule-forced edit from a modeling choice. A duplicate
token or an impossible bound can be repaired automatically. A phase with no
sibling, or an association with two plausible readings, needs the modeler to
choose. Each proposed repair names its edits; a repair that would leave an
error is not offered.

Three refactorings are available at the cursor rather than as diagnostics:
write the relator from which a material relation derives, move a relation
between its package-level and class-body forms, and split a one-file ontology
into an ontology file and package. The two written forms of a relation keep
the same meaning when moved.

## Standalone axioms and states (preview)

Open a folder containing `fleet.tonto`.

```tonto
ontology fleet
kind Bicycle { maker: string serial: string }
```

Two makers can use the same serial number. In `inventory.axioms`, require that no two bicycles of one maker do.

```tonto
axioms inventory of fleet
context Bicycle { invariant: unique maker, serial }
```

If `serial` alone were enough to tell bicycles apart, the ontology could say so with
[`serial: unique string`](language-design.md#unique-attributes).

The two files are [separate formats](relational-extension.md#251-three-formats).
The editor can check the second on its own. Try changing `serial` to
`serialNumber`. The reference fails even before a bicycle has been
declared. Restore `serial` and use **Go to Definition** to find its
declaration. Completion and hover also use the workspace model.

Try this invariant in the same file.

```tonto
invariant nonemptySerial: all bike: Bicycle | bike.serial != ""
```

After `Bicycle.` the editor offers `instances`. After `bike.` it offers
`serial`. The domain of the quantifier tells the checker that `bike`
stands for an individual bicycle. **Go to Definition** on the second
`bike` takes you to its binding. On `serial` it takes you to the attribute
in `fleet.tonto`. The same scope rules apply to parameters and local
`let` bindings. A membership test can make further members available
within a [guarded expression](relational-extension.md#824-refinement-within-a-conjunction).

Hover shows what the checker knows at that place. On `serial` it says
`bike.serial: string [1]`, the type of the path and how many values it can
have in any state.

| On | Hover shows |
|---|---|
| A path | Its type, the number of values that the [whole path can have](relational-extension.md#841-multiplicities-implied-by-definitions), as in `self.loans.books: Book [0..*]`, and which step can leave it without any. After a test such as `some dueOn and`, `dueOn` is `[1]`. |
| A variable or `self` | The inferred type and what binds it. Where a test narrows the type, both types. |
| A `let` | Its parameters, its result and its text. |
| A type, an attribute or an end | Its declaration and documentation, and the axioms that define or constrain it, with links to them. A type also has the invariants, conjectures and independence claims of its supertypes. |
| A keyword or a sign | What it says, above all where a value is missing. |
| A name in a state | What the state and its axioms give: the instances of a type, the types of an individual, and values that come from a definition or from the other end of a link. In a formula after `expect:`, the result of each part. |

Now open `Monday.state`.

```tonto
state Monday of fleet {
    individual Blue: Bicycle { maker = "Rota", serial = "A37" }
    individual Red: Bicycle { maker = "Rota", serial = "A37" }
}
```

1. Run **Tonto: Evaluate State**. With no axioms listed, the state
   satisfies the structural model. Both bicycles have a maker and a serial number.
2. Run **Tonto: Select Axiom Files...** and choose `inventory.axioms`.
   Evaluate again. In **Problems**, the violation at `unique maker, serial`
   names Blue, Red and the values that they share.
3. Give Red a different serial number and evaluate again. There is no
   need to save first.

The command edits the ontology header to read `ontology fleet axioms inventory`.
Save the ontology file to make the same choice available on the command line.
In `ontology fleet axioms inventory`, use **Go to Definition** on
`inventory` to open `inventory.axioms`. Hover shows its header and leading
`///` documentation. Completion after `axioms` or a comma offers available
files beside the ontology file. A quick fix can correct a spelling, create
a missing file or remove a duplicate. Renaming a file in the VS Code
Explorer updates the list when the new file stays beside the ontology
file and its stem is a valid, unused name.

Companion files live beside the ontology file. The listed files
are checked together, including duplicate definitions. An
[individual declared in one](relational-extension.md#252-documents-of-axioms)
is offered by completion in the others and in the states. Each file keeps
its own `let` bindings.
In `fleet.tonto`, hover on `serial` now also shows `unique maker, serial`, with a
link to its line. A type has the axiom that defines it and links to its
invariants, conjectures and independence claims, with those that it inherits listed by supertype. An association
has what is said of either end. Unsaved changes count. The axioms are those
that the ontology lists and those that its imports bring along. They are
left out while the ontology has an error.

A file that is not listed is checked on its own, and needs a header. In a
listed file the header is optional. If present, it must name the ontology
that the file is listed for. The ontology name must identify one authored
ontology in the workspace. Packages and imports follow that ontology's
declarations.

Rename `serial` in any of the three files. The new name goes into every
axiom and state of the workspace that uses it, open or not, and
**Find All References** lists the same places. A rename that would give
some name another meaning is refused with the place where it would. So is
one that starts in an axiom or a state while an error elsewhere hides what
the old name means. If it starts in the ontology, it goes ahead and names
the places it left.

**Format Document** normalizes the spacing and the indentation. It keeps
your line breaks, and a line that continues a statement keeps its distance
from the beginning. A document with a syntax error stays as it is.

Editing checks the syntax, references and types in open documents and
the axioms listed with them. It lists every error it can tell apart, at most one
syntax error for each statement. Once a state has none, the editor evaluates it, and
reports the multiplicities, invariants and other rules that the state violates.
**Evaluate State** does the same with more time, and says when the state is valid. State-local classifiers are private to that
state. Structural `.tonto` files keep their existing grammar.

A violated invariant says why, as in `dueLater fails for L2, where lentOn =
date "2026-05-30" and dueOn = date "2026-05-14"`. It gives the values that
decide the formula and leaves out the rest. A conjecture that a state refutes
and an `expect:` that is false do the same.

Notation of other languages is recognized. `items->size() > 1` from OCL,
`forall p: Purchase. …` from logic, `pred big(p: Purchase) { … }` from Alloy
and `Ana: Customer { name: "Ana" }` as programs write it are errors, and each
message gives the same statement in Tonto. Its quick fix writes it. Where Tonto
has nothing with the same meaning, such as a value that depends on a condition, the message
says so.

Where a rule can say what to write instead, **Quick Fix** offers it. For
the misspelled `seriel` it offers `serial`, and where an optional
value is used it offers to test the value first, to give a default, or to
make the attribute mandatory in `fleet.tonto`. A violation in a state that has
been evaluated is answered the same way, for example with a type for an
individual that a complete set leaves out. A repair that would leave an error
in its place is not offered. The *Fix All* source action (`source.fixAll.tonto`)
and `tonto check --fix` apply only the repairs that leave nothing to choose,
such as a misspelled keyword. `--fix=<code>` also applies the one repair of the
rule that it names, and changes no file that the command was not given.

Completion depends on the position. After `context` it offers classes,
after `unique` the attributes and ends of the context, and after `=` the
individuals, literals and variables of the type on the other side. What fits best
comes first. An error in another statement does not matter.

After a dot in an axiom, VS Code also offers to name an unnamed end when
its type identifies it unambiguously. For example, at `p.` you can choose
`product` for an end at `Product`. The suggestion names the ontology file
it would change. Accept or edit the proposed name in the input box.
Enter writes the name in both files, without saving them. Escape
cancels. The notification lets you open the declaration or undo both edits.
Imported declarations are excluded. In a state, `p.product` can already
refer to the unnamed end, so completion there needs no ontology edit.

`tonto check .` makes the same checks for every `.axioms` and `.state` file
of the folder, and so do `tonto_validate` and Claude Code's hook. `tonto evaluate`
evaluates a state, with the listed axioms unless
you pass others with `--axioms`. Agents do the same with `tonto_evaluate`.
The [axioms of imported ontologies](relational-extension.md#252-documents-of-axioms)
are read as well, also where another folder holds them.

A state can also [say what it expects](instances-extension.md#51-what-a-state-expects),
as in `expect: #Bicycle.instances = 2` or `expect violation of numbered`. An axiom without a
name is quoted, as in `expect violation of "unique maker, serial"`, and a multiplicity goes with its
end, as in `expect violation of Bicycle.style [1]`. Completion offers all of these, the
quotations also between quotation marks that are already there. A quotation leads to
its axiom, and renaming a member or a class changes each entry that mentions it. The
editor evaluates every state while you type, and so does every check above. What a state violates is
an error, unless the state expects it. For a state that is meant to violate the axioms, a quick fix
adds `expect violation of` with everything that it violates. The violation of an
axiom is reported at the name of the state, since many states can break the same invariant.

A file can hold [several states](related-states.md). Each is checked on its own, and an error in one leaves the
others alone. **Tonto: Evaluate State** evaluates the one at the cursor, and `tonto evaluate` the one
that `--state=<name>` names. A state such as `state Restocked like Monday { … }` starts from what
Monday says. Completion offers the individuals and types of Monday there, also after `without`, which leaves
something out. Go to Definition leads from them to Monday, and Rename changes both states. What is
wrong with Monday itself is reported only there.

An invariant, a conjecture or an independence claim can be written in a `context` or
[at the level of the document](relational-extension.md#253-contexts). With the cursor on it, *Write this at document
level* and *Write this in the context of "X"* turn one form into the other. The
edit adds or removes the variable, `self` and the names that are read from it, takes the comments
along, and changes the states that quote the axiom or name it with its class, as in
`expect violation of Bicycle.numbered`. It is offered only if every axiom means exactly the same
afterwards. An invariant that uses a `let` of its context, for instance, has to stay there.

If the axioms have a [conjecture](relational-extension.md#2102-conjectures), any
state can refute it. The editor and every check above look for that in each state, and
report `conjecture-refuted` at the name of a valid one that does. The quick fix
adds `expect violation of` with the conjecture. The conjecture gets a warning too, which names the
states, unless one of them expects this. In the editor, it also gets one if only Vampire refuted it. No check proves a conjecture. The
summary of `tonto check` and the answer of `tonto_validate` say how many there are
that no prover has checked. [`tonto prove`](logic-exports.md#5-proving-a-conjecture)
and `tonto_prove` ask one, if Vampire is installed, with [Z3](logic-exports.md#56-axioms-that-calculate) where the axioms calculate, and so does **Prove** above each
conjecture in the editor. What a [saved state](logic-exports.md#55-what-saved-states-settle) shows is not
asked: the editor says **Refuted by Parallel.state: show it** as soon as that file is saved.

An [independence claim](relational-extension.md#2103-independence-claims) says that the axioms leave a
formula open, as in `independence severalBikes: some p: Person | #p.bikes > 1`. A check reads its names and types, and
reports it for no state. **Check independence** above it has Vampire [look for a state in which it is
true and one in which it is false](logic-exports.md#54-independence-claims), and so do `tonto prove` and `tonto_prove`.
If the axioms settle the formula, the claim gets a warning, which links to them.

Axioms can also exclude every instance of a type. The editor and `tonto check`
then report `type-always-empty` at one of them and name the others. They
[look at one individual at a time](relational-extension.md#101-types-without-possible-instances),
so a type can be empty without a report. `tonto prove` looks at whole states, as
does **Prove all** above the header of the axioms. Both also find relations and attributes that can have no value, and name the smallest set of axioms and declarations that
[exclude something together](logic-exports.md#51-which-axioms-are-in-conflict). The editor reports it in
**Problems** at each of those axioms, and **Why there can be no …** above the header lists them.

During **Prove all**, each verdict appears above its claim as soon as it
is available. Click it to inspect the proof or counterexample while the
remaining checks run. **Stop** above the header keeps the answers already
found.

Vampire is asked only once. After an edit, each verdict stays that the edit [does not concern](logic-exports.md#53-what-stays-known-after-a-change),
and **Prove the rest** above the header asks about the others.

The hint `invariant-redundant` marks an invariant that [says nothing new](relational-extension.md#102-invariants-that-say-nothing-new),
as `#stars >= 1` where `[2..*]` is declared. It names what the invariant follows from, and a quick fix turns
it into a conjecture or removes it. This check too looks at one individual at a time.
**Prove all** finds [the others](logic-exports.md#52-invariants-that-say-nothing-new), which follow from the other axioms or from the ontology. **Follows from other axioms: show why** above one
lists those, and a quick fix turns it into a conjecture or removes it. `tonto prove --invariants` lists them too.

To see what an invariant says, click **Show what it allows and forbids** above it. Vampire then finds a state
that the axioms allow, and the editor compares it with the same state after the smallest change that the
invariant forbids. **Show an example** does this for a definition, with a single state. Neither is saved
unless you click **Save as Tests**. [`tonto examples`](logic-exports.md#6-showing-an-axiom-by-examples) and
`tonto_examples` do this for all the axioms of an ontology.

To browse alternatives, run **Tonto: Explore States...** from an ontology or
its axioms. Choose Alloy or bundled Z3, then enter a Tonto formula to match
and a finite scope. Bundled Z3 also takes bounds for individual ultimate
sortals, for example `Person<=3, Loan=1`.
**Vary** optionally names the types or qualified members that must differ
between displayed states. **Next Instance** continues the same search,
**Previous Instance** revisits an earlier result, and **Save as Test** saves
the current state with its formula as an expectation. Run **Explore States...**
from the preview to try the same search with the other engine. See the
[VS Code setup instructions](../packages/extension/README.md) for solver coverage
and the Alloy and Java requirements.

Agents can call `tonto_explore` with a saved `.tonto` or `.axioms` path.
Pass the returned search number and the same path to continue. For Alloy,
set `ALLOY_JAR` in the MCP server's environment.
In a terminal, `tonto explore fleet.tonto --limit=5 --json` runs one
search and returns its verified states and stopping status.

```sh
npx tonto check .
npx tonto evaluate fleet.tonto Monday.state
```

The language server handles these buffers through `tonto/standalone` and
the requests beside it in `packages/language/src/main.ts`. Hosts using the language package can call
`checkAxioms({ ontology, axioms })` without supplying a state. The same
[preview limits](examples/fleet/README.md#scope-of-the-preview) apply.

## What validation sees

Some checks need incoming relations. Whether a role has a founding relator,
whether a relator mediates enough participants, and whether a moment has a
bearer can depend on declarations in other files. The extension validates the
workspace together and revalidates documents that a changed file points at,
as well as documents that refer to it.

The command line uses the nearest ancestor with `tonto.json` as a workspace
root, or otherwise the highest ancestor that still contains `.tonto` files.
`--workspace=<dir>` sets the root explicitly; `--isolated` checks only the
named files. Ontology membership comes from headers and package declarations,
not from a folder layout. A workspace can hold several ontologies.

The optional `tonto.antiPatterns` setting enables advisory checks such as
`RelOver`, `RepRel`, `DepPhase`, `MixIden`, and `HetColl`. They are off by
default because a large model can produce many advisory findings. Use them
when reviewing an ontology.

## Working from a terminal

From a source checkout with Node.js 22 or later, `npx tonto` exposes the same
language implementation:

```sh
npx tonto guide
npx tonto patterns role-and-relator
npx tonto check model.tonto --json
npx tonto rules material-cardinality-weaker
npx tonto format model.tonto
npx tonto ast model.tonto
npx tonto ontologies
npx tonto new ontology shop
npx tonto new package sales --in=shop
```

`check` returns status 1 for errors. Its JSON diagnostics include a stable
code, position, message, and available repairs with edits. With `--fix`, it
applies repairs forced by their rule; `--fix=<code>` selects specific rules,
including a repair that needs a deliberate choice. Standard input (`-`)
supports an unsaved draft. `format` prints the layout of a `.tonto`,
`.axioms` or `.state` file. `rules` explains each diagnostic with a minimal
example; `patterns` shows validated models to write instead, and axioms with a
state that satisfies them and one that does not; `explain` asks whether a stereotype or relation-end combination is admissible.

`npx tonto gufo model.tonto` previews the optional gUFO/Turtle export.
`--write` writes the ontology's Turtle beside its ontology file. The editor
provides **Tonto: Export to gUFO...** and **Tonto: Export to gUFO with Snapshot
Layer...**. Export checks the complete ontology first, with the axioms that
its header lists. A definition that facts gathered over time can
establish [becomes part of the ontology](gufo-mapping.md#19-axioms), and the
shapes of the snapshot layer check a graph against every axiom. The
[gUFO mapping](gufo-mapping.md) specifies the output; the tonto source remains
the authored model.

`npx tonto datalog model.tonto` exports an ontology together with its axioms
to [Datalog](logic-exports.md#2-datalog), and of a state with its facts.
`npx tonto alloy model.tonto` writes a model for the
[Alloy Analyzer](logic-exports.md#3-alloy), and `npx tonto tptp model.tonto`
axioms for a [theorem prover](logic-exports.md#4-tptp). In the editor these are
**Tonto: Export to Datalog...**, **Tonto: Export to Alloy...** and **Tonto:
Export to TPTP...**.

`npx tonto owl model.tonto` is the plain OWL export: the same ontology with no
reference to gUFO, written as `<name>.owl.ttl`, and in the editor **Tonto:
Export to Plain OWL...** and **Tonto: Export to Plain OWL with Snapshot
Layer...**. The [plain OWL mapping](owl-mapping.md) says how it differs.

## Agent tools

`packages/language/src/tools.ts` defines twenty-six tools once. The extension
exposes them as VS Code language-model tools and through its bundled local MCP
server for Codex and Claude Code. They cover the guide, validation, the
evaluation and exploration of states, proofs and examples of axioms, rules, patterns, completion, repairs, formatting, AST,
structural review, edit comparison, held draft files, new ontologies and
packages, dependency retrieval, and gUFO export. Four resources and two
prompts provide the reading and draft/review workflows over MCP.

Run **Tonto: Set Up Codex and Claude in Workspace** to install project
instructions and configure the bundled server. The extension also installs
a Claude Code hook that checks each edited `.tonto`, `.axioms` or `.state`
file immediately. See
[installation.md](installation.md#3-use-the-codex-or-claude-code-extension)
for the generated files and connection steps.

An update of the extension can bring new instructions. When you open a folder
whose tonto block in `AGENTS.md` differs from them, the extension offers to replace the
block. The rest of the file stays as it is.

Without the editor, `tonto init` sets a folder up for Codex and Claude Code
with the installed CLI instead: instructions written for the CLI in
`AGENTS.md`, `CLAUDE.md` importing them, the same Claude Code hook run as
`tonto hook`, and a one-file ontology when the folder has no model yet. It
registers no MCP server. Running the editor's setup later replaces the CLI's
instructions and hook with its own.

Modeling tools return proposed source or edits; they do not silently rewrite
`.tonto` files. `tonto_new` and `tonto_split` write new model files when called,
and never replace one; the gUFO export tool can write generated Turtle when
explicitly asked to do so. The shared tool definitions keep the editor and MCP answers
consistent.

### Evaluation while editing

Automatic state evaluation has a 100 ms work budget. If it runs out, the
editor keeps the static diagnostics and shows `evaluation-incomplete` instead
of treating the state or its expectations as satisfied. **Evaluate State**
allows five seconds, and also keeps the static diagnostics. If that runs
out too, use `tonto evaluate` for an unrestricted evaluation. A hover then
says that it shows no values. These are cooperative limits on evaluation, not
on parsing or structural checking; the language server still performs the
work in its own process. Editing cancels superseded requests.

Axiom files listed together share one diagnostic check. Repeated hovers and
reference requests reuse checked readings; structural rebuilds and changes
to saved, unsaved or imported axioms invalidate them. The cache is bounded
and scoped to the current structural ontology.

For repeatable performance measurements after building, run
`node scripts/benchmark-axioms.mjs`. It reports warmed medians and checks
that an interrupted evaluation never returns a successful test count.
