import * as path from 'node:path';
import { axiomsIn, conjecturesIn, examplesIn, renderExamples, renderProofs } from 'tonto-language';
import type { ProofStep, ProvedClaim, ProvedOntology, StandaloneProof, StandaloneProofRequest } from 'tonto-language';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { count, displayPath } from './ontology-export.js';

/** What was found for the conjecture at one place, or for all the axioms of a document. */
interface Finding { ontology: ProvedOntology; claim?: ProvedClaim; reason?: string; seconds: number }

/** One question to the prover, which is of one conjecture if it has a place, or for examples of one axiom. */
interface Run { uri: vscode.Uri; at?: vscode.Position; examples?: boolean; stop: vscode.CancellationTokenSource }

const SECONDS = 10, LONGER = 60;
const languages = ['tonto', 'tonto-axioms'];
const keyOf = (uri: vscode.Uri, at?: vscode.Position) => `${uri}${at ? ` ${at.line}:${at.character}` : ''}`;
const positionOf = ({ line = 1, column = 1 }: { line?: number; column?: number }) => new vscode.Position(line - 1, column - 1);
/** The language server names a file by its path, and what was retrieved from the web by its location. */
const uriOf = (file: string) => /^https?:/.test(file) ? vscode.Uri.parse(`tonto-cache:/source.tonto?${encodeURIComponent(file)}`) : vscode.Uri.file(file);
/** The statements that an editor can show. It has no document for axioms from the web. */
const written = (uses: readonly ProofStep[]) => uses.flatMap(use => use.file === undefined || /^https?:.*\.axioms$/.test(use.file) ? []
    : [{ label: use.label, location: new vscode.Location(uriOf(use.file), positionOf(use)) }]);

/**
 * Conjectures with what the prover says about each of them, written above it.
 * A verdict is about the texts as they were, so it goes with the first change
 * to an ontology or to axioms. A state changes nothing that a proof rests on.
 */
export function registerProving(context: vscode.ExtensionContext, client: LanguageClient): void {
    const output = vscode.window.createOutputChannel('tonto Proofs'), problems = vscode.languages.createDiagnosticCollection('tonto-proofs');
    const changed = new vscode.EventEmitter<void>(), findings = new Map<string, Finding>(), runs = new Set<Run>();
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.tonto,*.axioms,tonto.json}');
    let last: Promise<unknown> = Promise.resolve();

    function forget(): void {
        for (const run of runs) run.stop.cancel();
        if (!findings.size && !runs.size) return;
        findings.clear();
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
    async function answer({ uri, at, examples, stop }: Run, seconds: number): Promise<{ ontology: ProvedOntology; reasons: string[] } | undefined> {
        const request: StandaloneProofRequest = {
            source: uri.toString(), seconds, examples, ...at && { at: { line: at.line + 1, column: at.character + 1 } },
            unsaved: vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.isDirty && d.uri.scheme === 'file').map(d => ({ source: d.uri.toString(), text: d.getText() }))
        };
        const { found, reasons = [], problem } = await client.sendRequest<StandaloneProof>('tonto/standaloneProof', request, stop.token);
        if (stop.token.isCancellationRequested) return undefined;
        if (problem) { void explain(problem); return undefined; }
        return { ontology: found!, reasons };
    }

    /** The states that show what an axiom says, each in an editor of its own, and why there is none where one is missing. */
    async function showExamples(run: Run, seconds: number): Promise<void> {
        const answered = await answer(run, seconds);
        if (!answered) return;
        const { ontology, reasons } = answered, [axiom] = ontology.examples ?? [];
        output.clear();
        output.appendLine(renderExamples({ ontologies: [ontology] }, displayPath, seconds));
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
        const { ontology, reasons } = answered, whole: Finding = { ontology, seconds };
        for (const [i, claim] of ontology.claims.entries()) findings.set(keyOf(uriOf(claim.file), positionOf(claim)), { ontology, claim, reason: reasons[i], seconds });
        if (at && !ontology.claims.length) findings.set(keyOf(uri, at), whole);
        if (!at) {
            findings.set(keyOf(uri), whole);
            reportTypes(ontology);
        }
        output.clear();
        output.appendLine(renderProofs({ ontologies: [ontology] }, displayPath, seconds));
        return ontology.claims.length === 1 ? findings.get(keyOf(uriOf(ontology.claims[0]!.file), positionOf(ontology.claims[0]!))) : whole;
    }

    /** A type without any possible instance is a mistake of the axioms or of the ontology, wherever it is noticed. */
    function reportTypes({ types }: ProvedOntology): void {
        const rows = new Map<string, vscode.Diagnostic[]>();
        for (const { type, file, uses, below, ...place } of types?.impossible ?? []) {
            const uri = uriOf(file), at = positionOf(place);
            // A check while typing finds the simplest of them by itself.
            if (vscode.languages.getDiagnostics(uri).some(d => d.code === 'type-always-empty' && d.range.start.line === at.line)) continue;
            const also = below.length ? ` The same holds for ${below.length > 3 ? count(below.length, 'type') + ' below it' : below.join(' and ')}.` : '';
            const document = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
            const d = new vscode.Diagnostic(document?.getWordRangeAtPosition(at) ?? new vscode.Range(at, at.translate(0, 1)), `No state can have an instance of ${type}.${also}`, vscode.DiagnosticSeverity.Warning);
            d.code = 'type-always-empty';
            d.source = 'tonto';
            d.relatedInformation = written(uses).map(({ label, location }) => new vscode.DiagnosticRelatedInformation(location, label));
            rows.set(uri.toString(), [...rows.get(uri.toString()) ?? [], d]);
        }
        problems.clear();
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

    /** What a verdict rests on: the axioms of a proof, a state, or why there is neither. */
    async function show(uri: vscode.Uri, at?: vscode.Position): Promise<void> {
        const finding = findings.get(keyOf(uri, at));
        if (!finding) return;
        const { claim, reason = '', seconds, ontology } = finding, uses = claim ? claim.uses : ontology.contradiction, places = written(uses).map(use => use.location);
        if (claim?.verdict === 'refuted' && claim.state !== undefined) return openState(claim.state, uri);
        if (claim?.verdict === 'undecided') {
            const more = `Try for ${LONGER} Seconds`;
            if (await vscode.window.showInformationMessage(`${claim.name} is undecided. ${reason}`, ...seconds < LONGER ? [more] : []) === more) await prove(uri, at, LONGER);
        } else if (places.length) await vscode.commands.executeCommand('editor.action.peekLocations', uri, at ?? new vscode.Position(0, 0), places, 'peek');
        else if (claim) void vscode.window.showInformationMessage([`${claim.name} is ${claim.verdict}.`, reason].filter(Boolean).join(' '));
        else output.show(true);
    }

    function summary({ consistency, claims, types }: ProvedOntology): string {
        if (consistency === 'contradictory') return 'The axioms contradict each other';
        const impossible = types?.impossible.reduce((sum, { below }) => sum + 1 + below.length, 0) ?? 0;
        const parts = (['proved', 'refuted', 'undecided'] as const).flatMap(verdict => {
            const amount = claims.filter(c => c.verdict === verdict).length;
            return amount ? [`${amount} ${verdict}`] : [];
        });
        return [consistency === 'consistent' ? 'The axioms are consistent' : 'It is undecided whether the axioms are consistent', ...impossible ? [count(impossible, 'impossible type')] : [], ...parts].join(', ');
    }

    function verdict({ ontology, claim, reason }: Finding): { title: string; tooltip?: string } {
        const isContradictory = ontology.consistency === 'contradictory', tooltip = isContradictory ? 'Show the axioms that no state satisfies together' : reason;
        if (!claim) return { title: `$(${isContradictory ? 'error' : ontology.types?.impossible.length ? 'warning' : 'check'}) ${summary(ontology)}`, tooltip: isContradictory ? tooltip : 'Show the whole answer' };
        if (claim.verdict === 'refuted') return { title: `$(error) Refuted${claim.state === undefined ? '' : ': show counterexample'}`, tooltip };
        if (claim.verdict === 'undecided') return { title: '$(question) Undecided: show why', tooltip };
        if (claim.isIdle) return { title: '$(warning) Proved, but nothing satisfies its condition', tooltip };
        return { title: ontology.consistency === 'consistent' ? '$(check) Proved' : '$(check) Proved, if the axioms are consistent', tooltip };
    }

    function lensesOf(document: vscode.TextDocument): vscode.CodeLens[] {
        const { uri } = document, places = conjecturesIn(document.getText()).map(positionOf), first = /\S/.exec(document.getText().replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, comment => comment.replace(/\S/g, ' ')));
        const working = (place: vscode.Position, title: string) => [new vscode.CodeLens(new vscode.Range(place, place), { title: `$(loading~spin) ${title}`, command: '' }), new vscode.CodeLens(new vscode.Range(place, place), { title: 'Stop', command: 'tonto.stopProving' })];
        const isAbout = (run: Run) => run.uri.toString() === uri.toString();
        const example = (at: vscode.Position): vscode.CodeLens[] => [...runs].some(run => isAbout(run) && run.examples && run.at?.isEqual(at)) ? working(at, 'Looking for examples…')
            : [new vscode.CodeLens(new vscode.Range(at, at), { title: '$(beaker) Show examples', tooltip: 'Find a state that satisfies this axiom, and one that breaks it and nothing else', command: 'tonto.showExamples', arguments: [uri, at] })];
        const lens = (at: vscode.Position | undefined, title: string): vscode.CodeLens[] => {
            const place = at ?? document.positionAt(first?.index ?? 0), range = new vscode.Range(place, place), finding = findings.get(keyOf(uri, at));
            const isRunning = [...runs].some(run => isAbout(run) && !run.examples && (!run.at || at && run.at.isEqual(at)));
            if (isRunning) return working(place, 'Proving…');
            return [new vscode.CodeLens(range, finding ? { ...verdict(finding), command: 'tonto.showProof', arguments: [uri, at] } : { title: `$(play) ${title}`, command: at ? 'tonto.proveConjecture' : 'tonto.proveConjectures', arguments: [uri, at] })];
        };
        return [...lens(undefined, places.length ? 'Prove all' : 'Check consistency'), ...places.flatMap(at => lens(at, 'Prove')), ...axiomsIn(document.getText()).map(positionOf).flatMap(example)];
    }

    /** All conjectures of a document of axioms, or of the ontology that a file belongs to. */
    async function proveAll(resource?: vscode.Uri): Promise<void> {
        const document = resource ? await vscode.workspace.openTextDocument(resource) : vscode.window.activeTextEditor?.document;
        if (!document || document.uri.scheme !== 'file' || !languages.includes(document.languageId)) {
            void vscode.window.showErrorMessage('Open an ontology or a document of axioms to prove its conjectures.');
            return;
        }
        const finding = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, cancellable: true, title: `Asking the prover about ${path.basename(document.uri.fsPath)}…` }, (_, token) => {
            const listener = token.onCancellationRequested(stopAll);
            return prove(document.uri).finally(() => listener.dispose());
        });
        if (!finding) return;
        const { ontology } = finding, isWrong = ontology.consistency === 'contradictory' || ontology.types?.impossible.length || ontology.claims.some(c => c.verdict === 'refuted');
        const details = 'Show Details', message = `${ontology.ontology}: ${summary(ontology).replace(/^The/, 'the')}.`;
        if (await (isWrong ? vscode.window.showWarningMessage(message, details) : vscode.window.showInformationMessage(message, details)) === details) output.show(true);
    }

    const stopAll = () => { for (const run of runs) run.stop.cancel(); };
    context.subscriptions.push(output, problems, changed, watcher, { dispose: stopAll },
        vscode.languages.registerCodeLensProvider({ scheme: 'file', language: 'tonto-axioms' }, { onDidChangeCodeLenses: changed.event, provideCodeLenses: lensesOf }),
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
