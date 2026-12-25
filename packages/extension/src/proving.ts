import * as path from 'node:path';
import { axiomsIn, conjecturesIn, emptyIn, examplesIn, explainedConflict, explainedInvariant, renderExamples, renderProofs, someOf, tally } from 'tonto-language';
import type { AxiomConflict, ProofStep, ProvedClaim, ProvedOntology, RedundantInvariant, Repair, SpareInvariantsRequest, StandaloneProof, StandaloneProofRequest } from 'tonto-language';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { count, displayPath } from './ontology-export.js';
import { allFiles, editOf } from './standalone.js';

/** What was found for the conjecture or the invariant at one place, or for all the axioms of a document. */
interface Finding { ontology: ProvedOntology; claim?: ProvedClaim; invariant?: RedundantInvariant; reason?: string; seconds: number }

/** One question to the prover, which is of one conjecture if it has a place, or for examples of one axiom. */
interface Run { uri: vscode.Uri; at?: vscode.Position; examples?: boolean; stop: vscode.CancellationTokenSource }

const SECONDS = 10, LONGER = 60;
/** How many conflicts get a button of their own. The rest is in the whole answer. */
const SHOWN = 3;
const EMPTY = 'type-always-empty';
const languages = ['tonto', 'tonto-axioms'];
const keyOf = (uri: vscode.Uri, at?: vscode.Position) => `${uri}${at ? ` ${at.line}:${at.character}` : ''}`;
const positionOf = ({ line = 1, column = 1 }: { line?: number; column?: number }) => new vscode.Position(line - 1, column - 1);
/** The language server names a file by its path, and what was retrieved from the web by its location. */
const uriOf = (file: string) => /^https?:/.test(file) ? vscode.Uri.parse(`tonto-cache:/source.tonto?${encodeURIComponent(file)}`) : vscode.Uri.file(file);
/** The statements that an editor can show. It has no document for axioms from the web. */
const written = (uses: readonly ProofStep[]) => uses.flatMap(use => use.file === undefined || /^https?:.*\.axioms$/.test(use.file) ? []
    : [{ ...use, location: new vscode.Location(uriOf(use.file), positionOf(use)) }]);
const baseName = (file: string) => path.basename(file);

/**
 * Conjectures with what the prover says about each of them, written above it.
 * A verdict is about the texts as they were, so it goes with the first change
 * to an ontology or to axioms. A state changes nothing that a proof rests on.
 */
export function registerProving(context: vscode.ExtensionContext, client: LanguageClient): void {
    const output = vscode.window.createOutputChannel('tonto Proofs'), problems = vscode.languages.createDiagnosticCollection('tonto-proofs');
    const changed = new vscode.EventEmitter<void>(), findings = new Map<string, Finding>(), runs = new Set<Run>();
    /** By their axioms, since one conjecture after the other can find further types that the same axioms exclude. */
    const conflicts = new Map<string, AxiomConflict>();
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.tonto,*.axioms,tonto.json}');
    let last: Promise<unknown> = Promise.resolve();

    function forget(): void {
        for (const run of runs) run.stop.cancel();
        if (!findings.size && !runs.size) return;
        findings.clear();
        conflicts.clear();
        problems.clear();
        changed.fire();
    }

    const prove = (uri: vscode.Uri, at?: vscode.Position, seconds = SECONDS) => inTurn({ uri, at }, 'Nothing was proved', run => ask(run, seconds));
    const exemplify = (uri: vscode.Uri, at: vscode.Position, seconds = SECONDS) => inTurn({ uri, at, examples: true }, 'No example was found', run => showExamples(run, seconds));

    async function inTurn<T>(question: Omit<Run, 'stop'>, failure: string, work: (run: Run) => Promise<T | undefined>): Promise<T | undefined> {
        const run: Run = { ...question, stop: new vscode.CancellationTokenSource() }, { token } = run.stop;
        runs.add(run);
        changed.fire();
        // One question after the other. Each keeps several processors busy.
        const asked = last.then(() => token.isCancellationRequested ? undefined : work(run));
        last = asked.catch(() => undefined);
        try {
            const found = await asked;
            return token.isCancellationRequested ? undefined : found;
        } catch (error) {
            if (!token.isCancellationRequested) void vscode.window.showErrorMessage(`${failure}: ${error instanceof Error ? error.message : String(error)}`);
            return undefined;
        } finally {
            runs.delete(run);
            run.stop.dispose();
            changed.fire();
        }
    }

    /** What the prover says, unless something is wrong, which is then shown. */
    async function answer({ uri, at, examples, stop }: Run, seconds: number): Promise<{ ontology: ProvedOntology; reasons: string[]; prover: string } | undefined> {
        const request: StandaloneProofRequest = {
            source: uri.toString(), seconds, examples, ...at && { at: { line: at.line + 1, column: at.character + 1 } },
            unsaved: vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.isDirty && d.uri.scheme === 'file').map(d => ({ source: d.uri.toString(), text: d.getText() }))
        };
        const { found, reasons = [], prover = 'Vampire', problem } = await client.sendRequest<StandaloneProof>('tonto/standaloneProof', request, stop.token);
        if (stop.token.isCancellationRequested) return undefined;
        if (problem) { void explain(problem); return undefined; }
        return { ontology: found!, reasons, prover };
    }

    /** The whole answer, with who gave it. */
    function tell(prover: string, answer: string): void {
        output.clear();
        output.appendLine(`Answered by ${prover}.\n\n${answer}`);
    }

    /** The states that show what an axiom says, each in an editor of its own, and why there is none where one is missing. */
    async function showExamples(run: Run, seconds: number): Promise<void> {
        const answered = await answer(run, seconds);
        if (!answered) return;
        const { ontology, reasons, prover } = answered, [axiom] = ontology.examples ?? [];
        tell(prover, renderExamples({ ontologies: [ontology] }, displayPath, seconds));
        const shown = axiom ? examplesIn(axiom).map(({ shown }) => shown) : [], missing = reasons.filter((_, i) => shown[i]?.state === undefined);
        for (const { state } of shown) if (state !== undefined) await openState(state, run.uri, true);
        if (axiom && !missing.length) return;
        const isUndecided = shown.some(s => s.verdict === 'undecided') && seconds < LONGER, [more, details] = [`Try for ${LONGER} Seconds`, 'Show Details'];
        const message = axiom ? `${axiom.name}: ${missing.join(' ')}` : ontology.consistency === 'contradictory' ? 'The axioms contradict each other, so no state satisfies them.' : 'There is no axiom here that a state could show.';
        // The answer can come much later, when the prover has long been free.
        void vscode.window.showInformationMessage(message, ...isUndecided ? [more] : [], details).then(choice => {
            if (choice === more) return exemplify(run.uri, run.at!, LONGER);
            if (choice === details) output.show(true);
            return undefined;
        });
    }

    async function ask(run: Run, seconds: number): Promise<Finding | undefined> {
        const { uri, at } = run, answered = await answer(run, seconds);
        if (!answered) return undefined;
        const { ontology, reasons, prover } = answered, whole: Finding = { ontology, seconds };
        for (const [i, claim] of ontology.claims.entries()) findings.set(keyOf(uriOf(claim.file), positionOf(claim)), { ontology, claim, reason: reasons[i], seconds });
        if (at && !ontology.claims.length) findings.set(keyOf(uri, at), whole);
        for (const invariant of ontology.redundant ?? []) findings.set(keyOf(uriOf(invariant.file), positionOf(invariant)), { ontology, invariant, reason: explainedInvariant(invariant, baseName), seconds });
        if (!at) {
            findings.set(keyOf(uri), whole);
            conflicts.clear();
        }
        ontology.conflicts.forEach(remember);
        report();
        tell(prover, renderProofs({ ontologies: [ontology] }, displayPath, seconds));
        return ontology.claims.length === 1 ? findings.get(keyOf(uriOf(ontology.claims[0]!.file), positionOf(ontology.claims[0]!))) : whole;
    }

    /** A conjecture whose condition nothing satisfies says so itself. Nothing else is wrong because of it. */
    function remember(conflict: AxiomConflict): void {
        if (conflict.conjecture !== undefined) return;
        const axioms = conflict.uses.filter(use => use.isAxiom), key = JSON.stringify(axioms.length ? axioms : [conflict.uses, conflict.types]), known = conflicts.get(key);
        conflicts.set(key, known ? { ...known, types: [...known.types, ...conflict.types.filter(({ type }) => !emptyIn(known).includes(type))] } : conflict);
    }

    /**
     * Every axiom that has a part in a conflict gets a warning that names the others,
     * since any of them can be the wrong one. If declarations alone exclude a type, the warning is at the type.
     * An invariant that says nothing new is no mistake, so it gets a hint, which offers what to do.
     */
    function report(): void {
        const rows = new Map<string, vscode.Diagnostic[]>();
        // What was reported before would count as found by someone else.
        problems.clear();
        // A check while typing finds the simplest of them by itself.
        const isKnown = ({ uri, range }: vscode.Location) => vscode.languages.getDiagnostics(uri).some(d => d.code === EMPTY && d.range.start.line === range.start.line);
        const add = ({ uri, range: { start } }: vscode.Location, uses: ReturnType<typeof written>, message: string, isWhole: boolean, severity = vscode.DiagnosticSeverity.Warning) => {
            const document = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
            const range = document && (isWhole ? new vscode.Range(start, document.lineAt(start).range.end) : document.getWordRangeAtPosition(start));
            const d = new vscode.Diagnostic(range ?? new vscode.Range(start, start.translate(0, 1)), message, severity);
            d.source = 'tonto';
            d.relatedInformation = uses.map(({ label, location }) => new vscode.DiagnosticRelatedInformation(location, label));
            rows.set(uri.toString(), [...rows.get(uri.toString()) ?? [], d]);
            return d;
        };
        for (const conflict of conflicts.values()) {
            const { uses, types } = conflict, all = written(uses), axioms = all.filter(use => use.isAxiom), [first, ...others] = emptyIn(conflict);
            const along = others.length ? ` Then there can be no instance of ${someOf(others)} either.` : '';
            if (axioms.some(({ location }) => isKnown(location))) continue;
            for (const axiom of axioms) {
                const rest = uses.filter(({ label, file, line }) => label !== axiom.label || file !== axiom.file || line !== axiom.line).map(({ label }) => label), by = rest.length ? ` together with ${someOf(rest, 'and')}` : '';
                const d = add(axiom.location, all.filter(use => use !== axiom), first ? `No state can have an instance of ${first} because of this${by}.${along}` : `No state satisfies this${by}.`, true);
                if (first) d.code = EMPTY;
            }
            const [type] = types;
            if (axioms.length || !type) continue;
            const location = new vscode.Location(uriOf(type.file), positionOf(type));
            if (!isKnown(location)) add(location, all, `No state can have an instance of ${first}.${along}`, false).code = EMPTY;
        }
        for (const { invariant, reason } of findings.values()) {
            if (invariant) add(new vscode.Location(uriOf(invariant.file), positionOf(invariant)), written(invariant.uses), reason!.replace(/^Follows/, 'This follows'), true, vscode.DiagnosticSeverity.Hint);
        }
        for (const [uri, found] of rows) problems.set(vscode.Uri.parse(uri), found);
    }

    async function explain({ message, at, isProverMissing }: NonNullable<StandaloneProof['problem']>): Promise<void> {
        if (isProverMissing) {
            const get = 'Get Vampire';
            if (await vscode.window.showErrorMessage(message, get) === get) await vscode.env.openExternal(vscode.Uri.parse('https://vprover.github.io'));
            return;
        }
        const show = 'Show', choice = await vscode.window.showErrorMessage(`Nothing can be proved before this is repaired. ${message}`, ...at ? [show] : []);
        if (choice && at) await vscode.window.showTextDocument(uriOf(at.file), { selection: new vscode.Range(positionOf(at), positionOf(at)) });
    }

    /** What a verdict rests on: the axioms of a proof, a state, or why there is neither. With `index`, the statements of that conflict. */
    async function show(uri: vscode.Uri, at?: vscode.Position, index?: number): Promise<void> {
        const finding = findings.get(keyOf(uri, at));
        if (!finding) return;
        const { claim, invariant, reason = '', seconds, ontology } = finding, conflict = index ?? claim?.conflict ?? (ontology.consistency === 'contradictory' ? 0 : undefined);
        const uses = conflict === undefined ? (invariant ?? claim)?.uses ?? [] : ontology.conflicts[conflict]!.uses, places = written(uses).map(use => use.location);
        if (claim?.verdict === 'refuted' && claim.state !== undefined) return openState(claim.state, uri);
        if (claim?.verdict === 'undecided') {
            const more = `Try for ${LONGER} Seconds`;
            if (await vscode.window.showInformationMessage(`${claim.name} is undecided. ${reason}`, ...seconds < LONGER ? [more] : []) === more) await prove(uri, at, LONGER);
        } else if (places.length) await vscode.commands.executeCommand('editor.action.peekLocations', uri, at ?? new vscode.Position(0, 0), places, 'peek');
        else if (invariant) void vscode.window.showInformationMessage(`${invariant.name}: ${reason}`);
        else if (claim) void vscode.window.showInformationMessage([`${claim.name} is ${claim.verdict}.`, reason].filter(Boolean).join(' '));
        else output.show(true);
    }

    function summary({ consistency, claims, conflicts, redundant = [] }: ProvedOntology): string {
        if (consistency === 'contradictory') return 'The axioms contradict each other';
        const empty = [...new Set(conflicts.flatMap(emptyIn))], consistent = empty.length ? `The axioms are consistent only without an instance of ${someOf(empty)}` : 'The axioms are consistent';
        return [consistency === 'consistent' ? consistent : 'It is undecided whether the axioms are consistent', ...tally(claims), ...redundant.length ? [count(redundant.length, 'redundant invariant')] : []].join(', ');
    }

    function verdict({ ontology, claim, reason }: Finding): { title: string; tooltip?: string } {
        const isContradictory = ontology.consistency === 'contradictory', tooltip = isContradictory ? 'Show the axioms that no state satisfies together' : reason;
        if (!claim) return { title: `$(${isContradictory ? 'error' : ontology.conflicts.some(c => c.types.length) ? 'warning' : 'check'}) ${summary(ontology)}${isContradictory ? ': show which' : ''}`, tooltip: isContradictory ? tooltip : 'Show the whole answer' };
        if (claim.verdict === 'refuted') return { title: `$(error) Refuted${claim.state === undefined ? '' : ': show counterexample'}`, tooltip };
        if (claim.verdict === 'undecided') return { title: '$(question) Undecided: show why', tooltip };
        if (claim.isIdle) return { title: `$(warning) Says nothing: ${claim.missing ? `there can be no instance of ${claim.missing}` : 'nothing can satisfy its condition'}${claim.conflict === undefined ? '' : ', show why'}`, tooltip };
        return { title: ontology.consistency === 'consistent' ? '$(check) Proved' : '$(check) Proved, if the axioms are consistent', tooltip };
    }

    /** What takes the place of a verdict above an invariant that says nothing new. */
    function redundancy({ uses, isIdle }: RedundantInvariant): string {
        if (isIdle) return `Says nothing: nothing can satisfy its condition${uses.length ? ', show why' : ''}`;
        return uses.length ? `Follows from ${uses.some(use => use.isAxiom) ? 'other axioms' : 'the ontology'}: show why` : 'Always true';
    }

    /** What can be done with the invariants in a range that say nothing new. It changes with every edit, as they do. */
    async function spare(document: vscode.TextDocument, range: vscode.Range): Promise<vscode.CodeAction[]> {
        const all = [...findings.values()].flatMap(({ invariant, ontology }) => invariant ? [{ ...invariant, ontology }] : []);
        const here = all.filter(one => uriOf(one.file).toString() === document.uri.toString() && document.lineAt(positionOf(one)).range.intersection(range));
        if (!here.length) return [];
        // Which can go together is known only of those that one answer is about.
        const going = all.filter(one => !one.stays && one.ontology === here[0]!.ontology), { documents } = await allFiles(client), placeOf = ({ file, line, column }: RedundantInvariant) => ({ source: uriOf(file).toString(), line, column });
        const asked = [...here.map(one => [one]), ...going.length > 1 && here.some(one => !one.stays) ? [going] : []];
        const offered = await Promise.all(asked.map(some => client.sendRequest<Repair[]>('tonto/spareInvariants', { places: some.map(placeOf), documents } satisfies SpareInvariantsRequest)));
        return offered.flat().map(repair => {
            const action = new vscode.CodeAction(repair.title, vscode.CodeActionKind.QuickFix);
            action.edit = editOf(repair);
            action.diagnostics = (problems.get(document.uri) ?? []).filter(d => d.severity === vscode.DiagnosticSeverity.Hint && d.range.intersection(range));
            return action;
        });
    }

    function lensesOf(document: vscode.TextDocument): vscode.CodeLens[] {
        const { uri } = document, places = conjecturesIn(document.getText()).map(positionOf), first = /\S/.exec(document.getText().replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, comment => comment.replace(/\S/g, ' ')));
        const working = (place: vscode.Position, title: string) => [new vscode.CodeLens(new vscode.Range(place, place), { title: `$(loading~spin) ${title}`, command: '' }), new vscode.CodeLens(new vscode.Range(place, place), { title: 'Stop', command: 'tonto.stopProving' })];
        const isAbout = (run: Run) => run.uri.toString() === uri.toString();
        const example = (at: vscode.Position): vscode.CodeLens[] => [...runs].some(run => isAbout(run) && run.examples && run.at?.isEqual(at)) ? working(at, 'Looking for examples with Vampire…')
            : [new vscode.CodeLens(new vscode.Range(at, at), { title: '$(beaker) Show examples', tooltip: 'Have the theorem prover Vampire find a state that satisfies this axiom, and one that breaks it and nothing else', command: 'tonto.showExamples', arguments: [uri, at] })];
        const lens = (at: vscode.Position | undefined, title: string): vscode.CodeLens[] => {
            const place = at ?? document.positionAt(first?.index ?? 0), range = new vscode.Range(place, place), finding = findings.get(keyOf(uri, at));
            const isRunning = [...runs].some(run => isAbout(run) && !run.examples && (!run.at || at && run.at.isEqual(at)));
            if (isRunning) return working(place, 'Proving with Vampire…');
            if (!finding) return [new vscode.CodeLens(range, { title: `$(play) ${title}`, tooltip: `Ask the theorem prover Vampire ${at ? 'whether this holds in every state that satisfies the axioms' : 'whether the axioms contradict each other, which types can have no instance, whether each conjecture holds, and which invariants follow from the others'}`,
                command: at ? 'tonto.proveConjecture' : 'tonto.proveConjectures', arguments: [uri, at] })];
            const empty = at ? [] : finding.ontology.conflicts.flatMap((conflict, i) => conflict.types.length ? [new vscode.CodeLens(range, {
                title: `$(search) Why there can be no ${conflict.types[0]!.type}`, tooltip: explainedConflict(conflict, baseName), command: 'tonto.showProof', arguments: [uri, undefined, i]
            })] : []);
            return [new vscode.CodeLens(range, { ...verdict(finding), command: 'tonto.showProof', arguments: [uri, at] }), ...empty.slice(0, SHOWN)];
        };
        const implied = (at: vscode.Position): vscode.CodeLens[] => {
            const { invariant, reason } = findings.get(keyOf(uri, at)) ?? {};
            return invariant ? [new vscode.CodeLens(new vscode.Range(at, at), { title: `$(info) ${redundancy(invariant)}`, tooltip: reason, command: 'tonto.showProof', arguments: [uri, at] })] : [];
        };
        return [...lens(undefined, places.length ? 'Prove all' : 'Check consistency'), ...places.flatMap(at => lens(at, 'Prove')), ...axiomsIn(document.getText()).map(positionOf).flatMap(at => [...implied(at), ...example(at)])];
    }

    /** All conjectures of a document of axioms, or of the ontology that a file belongs to. */
    async function proveAll(resource?: vscode.Uri): Promise<void> {
        const document = resource ? await vscode.workspace.openTextDocument(resource) : vscode.window.activeTextEditor?.document;
        if (!document || document.uri.scheme !== 'file' || !languages.includes(document.languageId)) {
            void vscode.window.showErrorMessage('Open an ontology or a document of axioms to prove its conjectures.');
            return;
        }
        const finding = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, cancellable: true, title: `Asking Vampire about ${path.basename(document.uri.fsPath)}…` }, (_, token) => {
            const listener = token.onCancellationRequested(stopAll);
            return prove(document.uri).finally(() => listener.dispose());
        });
        if (!finding) return;
        const { ontology } = finding, isWrong = ontology.consistency === 'contradictory' || ontology.conflicts.length || ontology.claims.some(c => c.verdict === 'refuted');
        const details = 'Show Details', message = `${ontology.ontology}: ${summary(ontology).replace(/^The/, 'the')}.`;
        if (await (isWrong ? vscode.window.showWarningMessage(message, details) : vscode.window.showInformationMessage(message, details)) === details) output.show(true);
    }

    const stopAll = () => { for (const run of runs) run.stop.cancel(); };
    context.subscriptions.push(output, problems, changed, watcher, { dispose: stopAll },
        vscode.languages.registerCodeLensProvider({ scheme: 'file', language: 'tonto-axioms' }, { onDidChangeCodeLenses: changed.event, provideCodeLenses: lensesOf }),
        vscode.languages.registerCodeActionsProvider({ scheme: 'file', language: 'tonto-axioms' }, { provideCodeActions: spare }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
        vscode.commands.registerCommand('tonto.proveConjectures', proveAll),
        vscode.commands.registerCommand('tonto.proveConjecture', async (uri: vscode.Uri, at: vscode.Position) => { await prove(uri, at); }),
        vscode.commands.registerCommand('tonto.showExamples', async (uri: vscode.Uri, at: vscode.Position) => { await exemplify(uri, at); }),
        vscode.commands.registerCommand('tonto.showProof', show),
        vscode.commands.registerCommand('tonto.stopProving', stopAll),
        // Saving changes no text.
        vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => { if (contentChanges.length && document.uri.scheme === 'file' && languages.includes(document.languageId)) forget(); }),
        // What an open editor shows is what was read, and it says so itself when it follows its file.
        ...[watcher.onDidChange, watcher.onDidCreate, watcher.onDidDelete].map(event => event(uri => {
            if (!vscode.workspace.textDocuments.some(d => d.uri.toString() === uri.toString())) forget();
        })));
}

/** A counterexample or an example as a document that was not saved, beside the axioms. Saving it keeps it as a test of them. */
async function openState(text: string, axioms: vscode.Uri, preserveFocus = false): Promise<void> {
    const place = { viewColumn: vscode.ViewColumn.Beside, preserveFocus, preview: false };
    const name = /^state\s+(\S+)/m.exec(text)?.[1] ?? 'Counterexample', open = vscode.workspace.textDocuments;
    for (let i = 1; ; i++) {
        const file = vscode.Uri.joinPath(axioms, '..', `${name}${i === 1 ? '' : i}.state`), uri = file.with({ scheme: 'untitled' });
        const shown = open.find(d => [file.toString(), uri.toString()].includes(d.uri.toString()));
        if (shown?.getText() === text) return void await vscode.window.showTextDocument(shown, place);
        if (shown || await exists(file)) continue;
        const document = await vscode.workspace.openTextDocument(uri), edit = new vscode.WorkspaceEdit();
        edit.insert(uri, new vscode.Position(0, 0), text);
        await vscode.workspace.applyEdit(edit);
        return void await vscode.window.showTextDocument(document, place);
    }
}

const exists = (uri: vscode.Uri) => vscode.workspace.fs.stat(uri).then(() => true, () => false);
