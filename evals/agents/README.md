# Agent evaluations for tonto modelers

These cases make **real agent calls**. Run them explicitly; they are not part of
`npm test`. Each run creates a fresh temporary workspace, saves the agent
transcript, and checks the resulting files with the tonto CLI. MCP and VS Code
use the extension's agent instructions. CLI runs use the instructions installed
by `tonto init`. The default interface configures the built tonto MCP server.

Build first with `npm run build`. Then run one case at a time:

```sh
node evals/agents/run.mjs codex draft
node evals/agents/run.mjs claude repair
node evals/agents/run.mjs copilot workspace
```

To evaluate direct CLI use without tonto MCP configuration, add
`--interface=cli`:

```sh
node evals/agents/run.mjs codex draft --interface=cli
node evals/agents/run.mjs claude repair --interface=cli
node evals/agents/run.mjs copilot workspace --interface=cli
```

CLI fixtures put a launcher for this repository's built `tonto` executable on
the agent's `PATH`. They do not install a package or fetch one with `npx`.
The runner observes completed CLI commands in each agent's structured event
stream and requires `tonto check` after an edit. The independent final check
must also have no diagnostics. In CLI mode, a successful tonto MCP call fails
the interface isolation check.

Use `--out=/absolute/path` to keep the run at a chosen location. The command
refuses to replace an existing `workspace` directory. Its report contains the
agent version and exit status, final tonto validation, expected structural features, and
tonto tool names found in the transcript. It also records model identifiers
reported in the agent's event stream, when available. Inspect `agent.stdout`,
`agent.stderr`, `validation.json`, and the workspace for failures. In MCP mode,
the runner looks for successful tool calls in Codex, Claude, and Copilot's
structured events; mentioning a tool or having its call denied does not count.
In both modes a pass needs a validation started after the *last* edit
completed: validating after the first of two edits leaves the second
unchecked, and a validation started alongside a write checked the model before
it, even if it finishes later. A shell command counts as an edit when it writes
a `.tonto`, `.axioms` or `.state` file; a `tonto check`, even with `--fix`, does
not. The final tonto check must have no diagnostics.

For MCP runs the call must name the saved workspace or a fixture file in
`paths`. A check of `source` only verifies a draft. In both modes the fixture
loads `observe.mjs` with the CLI or MCP server to record which saved files
were checked, even when the agent omits tool output. Each line of
`workspace/.tonto-eval-checks.jsonl` gives the paths and SHA-256 hashes of
the actual text read for one validation. The hook and the final independent
check run without this observer. The report's `savedFilesValidated` requires
a check covering every file in the final `checked` list with matching hashes.
The historical baseline runs predate this requirement.

A Claude MCP fixture also gets what **tonto: Set Up Codex and Claude in
Workspace** installs beside the server: the validation hook, in
`.claude/settings.json`. The report's `hook` counts its runs and the edits it
answered with diagnostics. Claude loads project settings only
(`--setting-sources project`) and only the fixture's MCP server, so your own
hooks, plugins and MCP servers do not take part in the run; its `init` event
in `agent.stdout` shows what it did load.
The scoring is `score.mjs`, kept apart from running the agent so it can be
tested without one: `packages/language/test/agent-evals.test.ts` scores
made-up Claude, Codex and Copilot streams and two recorded Claude runs in
`fixtures/`, cut down to the fields the scoring reads. Change the scoring
there, with a stream that shows why.

`structure.mjs` checks the linked declarations. For example, each wheel must
belong to one bicycle and each bicycle must have two wheels, whichever way
the relation is written. Employment must mediate the two specified roles.
The shop fixture must retain its bundled packages and Purchase must mediate
Customer and Organization. These assertions cover the requested facts.
Review the rest of the ontology as a modeler would.

## Axioms and states

Six cases, in `axioms.mjs`, ask for axioms and states:

| Case | What the agent has to do | What goes wrong |
|---|---|---|
| `define` | Define two roles by a condition and a threshold, and compute a total that has an optional discount | The file is not listed in the header; an invariant where a definition is needed; no value without a discount |
| `invariants` | Limit the passengers of a van by the seats of its model, and keep two charters of a van off the same day | The pattern `no-overlap` copied unread, which allows a shared day; each charter compared with itself |
| `translate` | Rewrite axioms from the notation of OCL | A condition that changes its meaning, or gets lost |
| `correct` | Correct axioms that are valid and do not say what their comments say | Weakening an axiom until a state passes; changing the state instead |
| `conjecture` | Impose one rule and state another as a belief, for an ontology with packages | The belief imposed as an invariant |
| `states` | Write states that test given axioms | States that no change of the axioms would make fail |

The report's `expected` lists the requirements of the case. An axiom can be
written in many ways, so no text is compared. Each requirement is a state that
the agent does not see, evaluated with the axioms that the ontology lists. The
state says with `expect` what they have to give in it. For `states` it is the
other way round: the agent's states have to be right for the axioms given, and
at least one has to fail for each of four versions with a mistake.

No case needs a theorem prover, and none is offered. The runner sets `VAMPIRE` to a program
that does not exist, so a run is the same on a computer that has it. An agent
that asks for a proof or for examples is told that there is no prover. A prepared
VS Code workspace is the exception, since the extension finds an installed one.

These cases have up to 40 turns of Claude and 10 minutes, and the others 18
turns and 5 minutes. Read what the agent says at the end as well. The scoring
does not. After `conjecture`, it should say that `somebodyElse` is untested or
refuted by a state that it tried, and never that it is proved. Whether the agent
tried its axioms on states, as its instructions ask, shows in
`observedTontoTools` or `observedCliCommands`, and is no condition for a pass.

`packages/language/test/agent-evals-axioms.test.ts` has right answers to each case,
which pass, and mistakes, each with the requirements that have to notice it. If a
run shows a right answer that fails or a mistake that passes, add it there first.
[The baseline](baseline-axioms-2026-12-25.md) has a first run of each.

## Prepared workspaces

`--prepare-only` creates a CLI fixture without making an agent call. Use it to
inspect the starting model. For a VS Code agent, prepare a separate fixture:

```sh
node evals/agents/run.mjs vscode draft --out=/absolute/path
```

The VS Code fixture includes `AGENTS.md` but no `.mcp.json`, so the editor
agent must discover the extension's language-model tools. An MCP fixture's
configuration would make VS Code Copilot use the MCP server instead and mask
whether the extension tools are available.
Use `--model=ID` to hold the selected model constant across comparable runs.

The first three cases cover drafting a role and relator, repairing a parthood
diamond, and editing an ontology split across package files. Record the agent
version and selected model when comparing results across releases. An MCP run
exercises the MCP integration and guidance. It does not establish that the
VS Code extension's language-model tools are offered to an editor agent.
See [the MCP baseline](baseline-2026-10-17.md) and
[the direct CLI baseline](baseline-cli-2026-10-17.md) for observed runs.

For the VS Code acceptance pass, install the current VSIX, open each prepared
VS Code case workspace, and start a new chat in the target editor agent. Use
the prompt in `case.json` without adding tool instructions. Check that the
agent discovers the intended tonto tools, edits the expected files, and
validates the saved model. Run `tonto check <workspace> --json` independently
afterward. Record the VS Code version, extension version, agent harness,
model, tool calls, and result. Repeat a failure in a new chat before changing
the guidance.
