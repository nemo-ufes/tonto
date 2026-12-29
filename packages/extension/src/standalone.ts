import * as vscode from 'vscode';
import type { Hover, LanguageClient, Location, MarkupContent, Range } from 'vscode-languageclient/node';
import { calledIn, claimLines, formatStandalone, rootOf, selectionFor, standaloneOntology, stateAt, statesOf, withSelection } from 'tonto-language';
import type { AxiomHighlight, AxiomSelections, Repair, SpareInvariantsRequest, StandaloneFiles, StandaloneName, StandaloneRename, StandaloneRequest, StandaloneSymbol, StateDocument, StateResult } from 'tonto-language';

const axiomSelector = { scheme: 'file', language: 'tonto-axioms' };
const selector = [axiomSelector, { scheme: 'file', language: 'tonto-state' }];
const axiomTokenLegend = new vscode.SemanticTokensLegend(['property', 'method', 'variable'], ['tontoRetained']);
const standalone = (doc: vscode.TextDocument) => vscode.languages.match(selector, doc) > 0;
const isSettings = (doc: vscode.TextDocument) => doc.uri.scheme === 'file' && doc.uri.path.endsWith('/tonto.json');
const relative = (uri: vscode.Uri) => vscode.workspace.asRelativePath(uri, false).replaceAll('\\', '/');

/** The axioms that ontology headers list, including unsaved files. */
const selectionsOf = (client: LanguageClient) => client.sendRequest<AxiomSelections>('tonto/axiomSelections', {
    unsaved: vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.isDirty).map(d => ({ source: d.uri.toString(), text: d.getText() }))
});

/** The text of a file, which an open editor may hold without having saved it. */
async function textOf(uri: vscode.Uri): Promise<string> {
    const open = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
    return open?.getText() ?? new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}

/** The states of a file, or nothing for a document of axioms. */
const statesIn = (doc: vscode.TextDocument): StateDocument[] => doc.languageId === 'tonto-state' ? statesOf({ source: doc.uri.toString(), text: doc.getText() }) : [];

/** The state around a position, or the one above. */
const stateIn = (doc: vscode.TextDocument, { line, character }: vscode.Position): StateDocument | undefined => {
    const states = statesIn(doc);
    return states.length ? stateAt(states, { line: line + 1, column: character + 1 }) : undefined;
};

/** A document that is not listed is checked on its own, even when its header names the ontology of listed axioms. Of a file with several states, one is read at a time. */
async function withAxioms(doc: vscode.TextDocument, selections: AxiomSelections, state?: StateDocument): Promise<StandaloneRequest> {
    const document = state ?? { source: doc.uri.toString(), text: doc.getText() };
    const selection = selectionFor(selections, document.source, state ? state.ontology : standaloneOntology(document.text));
    const axioms = selection && await Promise.all(selection.files.map(async source => ({ source, text: await textOf(vscode.Uri.parse(source)) })));
    // The server finds the axioms that the imports of the ontology bring along, and reads what is saved of them.
    const unsaved = vscode.workspace.textDocuments.filter(d => d.isDirty && d !== doc && d.uri.scheme === 'file' && d.languageId === 'tonto-axioms')
        .map(d => ({ source: d.uri.toString(), text: d.getText() })).filter(d => !axioms?.some(a => a.source === d.source));
    if (!selection) return { document, unsaved };
    return { document, axioms, unsaved, ...doc.languageId === 'tonto-axioms' ? { ontology: selection.ontology } : {} };
}

/** What a document is read with, to say what its names mean. */
async function filesOf(client: LanguageClient, doc: vscode.TextDocument, position: vscode.Position): Promise<StandaloneFiles> {
    const selections = await selectionsOf(client), { axioms = [], unsaved = [] } = await withAxioms(doc, selections, stateIn(doc, position));
    // The names of one state can be declared in another, so the server is given the whole file.
    return { documents: [...new Map([...unsaved, ...axioms, { source: doc.uri.toString(), text: doc.getText() }].map(d => [d.source, d])).values()], selections };
}

/** Every document of the workspace that can use a name. */
export async function allFiles(client: LanguageClient): Promise<StandaloneFiles> {
    const uris = [...await vscode.workspace.findFiles('**/*.{axioms,state}', '**/node_modules/**'),
        ...vscode.workspace.textDocuments.filter(standalone).map(d => d.uri)];
    const documents = await Promise.all([...new Map(uris.map(uri => [uri.toString(), uri])).values()]
        .map(async uri => ({ source: uri.toString(), text: await textOf(uri) })));
    return { documents, selections: await selectionsOf(client) };
}

const nameAt = (files: StandaloneFiles, doc: vscode.TextDocument, { line, character }: vscode.Position): StandaloneName =>
    ({ ...files, uri: doc.uri.toString(), position: { line, character } });

/** Rename a declaration of the ontology in the axioms and the states too. */
export async function renameWithStandalone(client: LanguageClient, doc: vscode.TextDocument, position: vscode.Position, newName: string,
    token: vscode.CancellationToken, structural: () => Promise<vscode.WorkspaceEdit | null | undefined>): Promise<vscode.WorkspaceEdit | null | undefined> {
    const [edit, files] = await Promise.all([structural(), allFiles(client)]);
    if (!edit || !files.documents.length) return edit;
    const result = await client.sendRequest<StandaloneRename>('tonto/standaloneRename', { ...nameAt(files, doc, position), newName }, token);
    const others = await renamed(client, result);
    for (const [uri, edits] of others?.entries() ?? []) {
        const known = edit.get(uri);
        for (const other of edits) if (!known.some(e => e.range.isEqual(other.range))) edit.replace(uri, other.range, other.newText);
    }
    return edit;
}

async function renamed(client: LanguageClient, { edit, problem, left }: StandaloneRename): Promise<vscode.WorkspaceEdit | undefined> {
    if (problem) throw new Error(problem);
    if (left) void vscode.window.showWarningMessage(`The old name stays in ${left.join(', ')}. An error there leaves open what it means.`);
    return client.protocol2CodeConverter.asWorkspaceEdit(edit);
}

async function selectAxioms(client: LanguageClient): Promise<void> {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc) return;
    const selections = await selectionsOf(client), { roots, selected } = selections, root = rootOf(roots, doc.uri.toString());
    if (!root) return;
    const ontologies = (await client.sendRequest<{ name: string; uri: string }[]>('tonto/ontologies'))
        .filter(o => rootOf(roots, o.uri) === root);
    const name = standaloneOntology(doc.getText()) ?? ontologies.find(o => o.uri === doc.uri.toString())?.name
        ?? await vscode.window.showQuickPick(ontologies.map(o => o.name), { title: 'Ontology for the axioms' });
    if (!name) return;
    const targets = ontologies.filter(o => o.name === name);
    if (targets.length !== 1) {
        void vscode.window.showErrorMessage('Choose a uniquely named ontology in this workspace.');
        return;
    }
    const target = vscode.Uri.parse(targets[0].uri), folder = vscode.Uri.joinPath(target, '..');
    const picked = selected.find(s => s.at.source === target.toString())?.files ?? [];
    const found = (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '*.axioms'))).map(uri => uri.toString());
    const label = (uri: string) => vscode.Uri.parse(uri).path.split('/').at(-1)!;
    const selection = await vscode.window.showQuickPick([...new Set([...picked, ...found])].sort()
        .map(uri => ({ label: label(uri), picked: picked.includes(uri) })), { canPickMany: true, title: 'Axioms of ' + name,
        placeHolder: 'Choose the files to check together and use for states of ' + name });
    if (!selection) return;
    const document = await vscode.workspace.openTextDocument(target);
    const before = document.getText();
    try {
        const after = withSelection(before, name, selection.map(item => item.label));
        const edit = new vscode.WorkspaceEdit();
        edit.replace(target, new vscode.Range(document.positionAt(0), document.positionAt(before.length)), after);
        if (!await vscode.workspace.applyEdit(edit)) throw new Error('Could not edit the ontology header.');
    } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
}

const QUOTATION = /"[^"]*"|'[^']*'/;

/** The quotation around the cursor in what a state expects to violate, where an axiom without a name or the code of a rule goes. */
function quotationAt(doc: vscode.TextDocument, pos: vscode.Position): vscode.Range | undefined {
    const range = doc.languageId === 'tonto-state' ? doc.getWordRangeAtPosition(pos, QUOTATION) : undefined;
    if (!range?.start.isBefore(pos) || !range.end.isAfter(pos)) return undefined;
    const before = doc.getText(new vscode.Range(new vscode.Position(0, 0), range.start)).replace(new RegExp(QUOTATION, 'g'), '');
    return /\bviolation\s+of\s[^:={}]*$/.test(before) ? range : undefined;
}

/** The code of an invariant that says nothing new. */
const REDUNDANT = 'invariant-redundant';

function diagnostic(message: string, code: string, line = 1, column = 1, severity = vscode.DiagnosticSeverity.Error, doc?: vscode.TextDocument) {
    const point = new vscode.Position(line - 1, column - 1);
    // What says nothing new is the whole statement, of which the first line stands for the rest.
    const range = code === REDUNDANT && doc ? new vscode.Range(point, doc.lineAt(point).range.end) : doc?.getWordRangeAtPosition(point, QUOTATION) ?? doc?.getWordRangeAtPosition(point);
    const d = new vscode.Diagnostic(range ?? new vscode.Range(point, point.translate(0, 1)), message, severity);
    d.code = code;
    d.source = 'tonto';
    return d;
}

/** The state that somebody asked to have evaluated. */
interface Evaluated { doc: vscode.TextDocument; state: StateDocument }

/** A finding of the last check, with the repairs that it offers. */
type Creation = AxiomSelections['problems'][number]['create'];
interface Repairable { diagnostic: vscode.Diagnostic; repairs: Repair[]; create?: Creation }

/** One repair, wherever it writes: a declaration in the ontology can be what has to change. */
export function editOf(...repairs: Repair[]): vscode.WorkspaceEdit {
    const edit = new vscode.WorkspaceEdit();
    for (const { source, range: { start, end }, newText } of repairs.flatMap(r => r.edits)) {
        edit.replace(vscode.Uri.parse(source), new vscode.Range(start.line, start.character, end.line, end.character), newText);
    }
    return edit;
}

/**
 * What can be done with an invariant that says nothing new, or with all of them. Whether that leaves
 * an error, as in a state that expects a violation of one, depends on files that the check did not read.
 */
async function sparing(client: LanguageClient, uri: string, here: readonly Repairable[], all: readonly Repairable[]): Promise<vscode.CodeAction[]> {
    if (!here.length) return [];
    const { documents } = await allFiles(client), placeOf = ({ diagnostic: { range: { start } } }: Repairable) => ({ source: uri, line: start.line + 1, column: start.character + 1 });
    const offered = await Promise.all([...here.map(one => [one]), ...all.length > 1 ? [all] : []].map(async some => {
        const repairs = await client.sendRequest<Repair[]>('tonto/spareInvariants', { places: some.map(placeOf), documents } satisfies SpareInvariantsRequest);
        return quickFixes({ diagnostic: some.length > 1 ? here[0].diagnostic : some[0].diagnostic, repairs });
    }));
    return offered.flat();
}

function quickFixes({ diagnostic, repairs, create }: Repairable): vscode.CodeAction[] {
    const actions = repairs.map(repair => {
        const action = new vscode.CodeAction(repair.title, vscode.CodeActionKind.QuickFix);
        action.diagnostics = [diagnostic];
        action.edit = editOf(repair);
        action.isPreferred = repair.batchSafe && repairs.length === 1;
        return action;
    });
    if (create) {
        const uri = vscode.Uri.parse(create.uri);
        const action = new vscode.CodeAction('Create ' + uri.path.split('/').at(-1), vscode.CodeActionKind.QuickFix);
        action.diagnostics = [diagnostic];
        action.edit = new vscode.WorkspaceEdit();
        action.edit.createFile(uri, { overwrite: false, ignoreIfExists: false });
        action.edit.insert(uri, new vscode.Position(0, 0), create.text);
        actions.push(action);
    }
    return actions;
}

/** An invariant, a conjecture or an independence claim written in a context instead of at the level of the document, or the other way around. */
async function movesOf(client: LanguageClient, doc: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.CodeAction[]> {
    let found: Repair[];
    try {
        found = await client.sendRequest<Repair[]>('tonto/movedAxiom', nameAt(await allFiles(client), doc, position), token);
    } catch {
        // Quick fixes are offered along with it, and should not go because of it.
        return [];
    }
    return found.map(move => {
        const action = new vscode.CodeAction(move.title, vscode.CodeActionKind.RefactorRewrite);
        action.edit = editOf(move);
        return action;
    });
}

/** The same kind as the server's for a model, so that one setting fixes every file on saving. */
const FIX_ALL = vscode.CodeActionKind.SourceFixAll.append('tonto');

/** Every repair within a document that leaves nothing to choose, as `tonto check --fix` applies them. */
function fixAll(uri: string, found: Repairable[]): vscode.CodeAction[] {
    const taken = new Map<string, Set<number>>();
    const chosen = found.flatMap(({ repairs }) => repairs.length === 1 && repairs[0].batchSafe && repairs[0].edits.every(e => e.source === uri)
        && claimLines(taken, [[uri, repairs[0].edits]]) ? repairs : []);
    if (!chosen.length) return [];
    const action = new vscode.CodeAction(chosen.length === 1 ? 'Apply the one repair that decides nothing' : `Apply the ${chosen.length} repairs that decide nothing`, FIX_ALL);
    action.edit = editOf(...chosen);
    return [action];
}

/** The sign in front of a proposal. */
const proposalKinds: Record<StandaloneSymbol['kind'], vscode.CompletionItemKind> = {
    keyword: vscode.CompletionItemKind.Keyword, qualifier: vscode.CompletionItemKind.Module, ontology: vscode.CompletionItemKind.Module, state: vscode.CompletionItemKind.File,
    class: vscode.CompletionItemKind.Class, datatype: vscode.CompletionItemKind.Struct, enumeration: vscode.CompletionItemKind.Enum,
    literal: vscode.CompletionItemKind.EnumMember, relation: vscode.CompletionItemKind.Interface, attribute: vscode.CompletionItemKind.Field,
    end: vscode.CompletionItemKind.Reference, individual: vscode.CompletionItemKind.Constant, variable: vscode.CompletionItemKind.Variable,
    let: vscode.CompletionItemKind.Function, invariant: vscode.CompletionItemKind.Event, step: vscode.CompletionItemKind.Property, rule: vscode.CompletionItemKind.Value
};

/** A separate collection lets the same structural declaration carry both
 * a structural diagnostic and a violation in the state just evaluated. */
export function registerStandalone(context: vscode.ExtensionContext, client: LanguageClient): void {
    const problems = vscode.languages.createDiagnosticCollection('tonto-standalone');
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.axioms,tonto.json}');
    const highlightsChanged = new vscode.EventEmitter<void>();
    // Editing one state leaves every other state's inputs unchanged.
    // A structural rebuild invalidates all snapshots, including imports.
    let checked = new Map<string, StateResult>();
    let revision = 0;
    // The edits of a repair hold for the texts of the check that found it, and for no later ones.
    let repairable = { revision: -1, found: new Map<string, Repairable[]>() };
    let timer: NodeJS.Timeout | undefined;
    let active: vscode.CancellationTokenSource | undefined;
    const waiting = new Set<() => void>();

    async function refresh(evaluate?: Evaluated): Promise<boolean> {
        clearTimeout(timer);
        const version = ++revision;
        active?.cancel();
        const stop = new vscode.CancellationTokenSource();
        active = stop;
        try {
            return await check(version, stop.token, evaluate);
        } finally {
            if (active === stop) active = undefined;
            stop.dispose();
            // Any other check than the last is followed by one.
            if (version === revision) for (const go of waiting) go();
        }
    }

    /** The findings of a document as it is now. Saving right after a change asks for them before the check has run. */
    async function currentRepairs(uri: string, token: vscode.CancellationToken): Promise<Repairable[]> {
        if (repairable.revision !== revision && !token.isCancellationRequested) {
            await new Promise<void>(resolve => {
                const listener = token.onCancellationRequested(() => go());
                const go = () => { waiting.delete(go); listener.dispose(); resolve(); };
                waiting.add(go);
            });
        }
        return repairable.revision === revision ? repairable.found.get(uri) ?? [] : [];
    }

    async function check(version: number, token: vscode.CancellationToken, evaluate?: Evaluated): Promise<boolean> {
        const next = new Map<string, StateResult>();
        const rows = new Map<string, vscode.Diagnostic[]>(), offered = new Map<string, Repairable[]>();
        const add = (source: string, d: vscode.Diagnostic, repairs?: Repair[], create?: Creation) => {
            const group = rows.get(source) ?? [], known = offered.get(source) ?? [];
            rows.set(source, group);
            const same = group.find(other => d.range.isEqual(other.range) && other.code === d.code && other.message === d.message);
            if (!same) group.push(d);
            // What is wrong with a state is found again in each one that starts from it, where nothing can repair it.
            if ((repairs || create) && !known.some(other => other.diagnostic === same)) offered.set(source, [...known, { diagnostic: same ?? d, repairs: repairs ?? [], create }]);
        };
        let valid = false, violated = false, refuting = false, selections: AxiomSelections;
        try {
            selections = await selectionsOf(client);
        } catch {
            // The server stops, or has not started.
            return false;
        }
        if (version !== revision) return false;
        const open = vscode.workspace.textDocuments.filter(standalone);
        // With a listed file missing, a state that breaks its axioms would pass for valid.
        const header = evaluate && selectionFor(selections, evaluate.state.source, evaluate.state.ontology)?.at.source;
        const isPartial = selections.problems.some(d => d.source === header);
        for (const d of selections.problems) {
            const doc = vscode.workspace.textDocuments.find(open => open.uri.toString() === d.source);
            add(d.source, diagnostic(d.message, d.code, d.line, d.column, vscode.DiagnosticSeverity.Error, doc), d.repairs, d.create);
        }
        const parts = open.flatMap((doc): { doc: vscode.TextDocument; state?: StateDocument }[] => {
            const states = statesIn(doc);
            return states.length ? states.map(state => ({ doc, state })) : [{ doc }];
        });
        for (const { doc, state } of parts) {
            const isEvaluated = !!evaluate && doc === evaluate.doc && state?.at.line === evaluate.state.at.line && state.at.column === evaluate.state.at.column;
            try {
                const request = await withAxioms(doc, selections, state);
                if (version !== revision) return false;
                // Listed axiom files are one check, regardless of which is open.
                if (request.ontology && request.axioms?.length) request.document = request.axioms[0];
                const snapshot = JSON.stringify(request);
                // Following a violation into a previously closed axiom file
                // must keep the evaluation visible until an input changes.
                // An explicit run replaces the previous state's results.
                const previous = evaluate ? undefined : checked.get(snapshot);
                const result = next.get(snapshot) ?? previous ?? await client.sendRequest<StateResult>('tonto/standalone', { ...request, evaluate: isEvaluated }, token);
                if (version !== revision) return false;
                next.set(snapshot, result);
                if (result.incomplete) add(doc.uri.toString(), diagnostic(
                    result.incomplete + (isEvaluated ? ' No verdict was reached about this state.' : ' Run Evaluate State to allow more time.'),
                    'evaluation-incomplete', state?.at.line, state?.at.column, vscode.DiagnosticSeverity.Warning, doc));
                if (isEvaluated) {
                    valid = !result.diagnostics.length && !result.incomplete && !isPartial;
                    violated = !!result.expected?.length;
                    refuting = !!result.warnings?.some(d => d.code === 'conjecture-refuted');
                }
                const { Error, Warning, Information, Hint } = vscode.DiagnosticSeverity;
                for (const [severity, found] of [[Error, result.diagnostics], [Warning, result.warnings], [Information, result.information], [Hint, result.hints]] as const) {
                    for (const d of found ?? []) add(d.source, diagnostic(d.message, d.code, d.line, d.column, severity,
                        vscode.workspace.textDocuments.find(open => open.uri.toString() === d.source)), d.repairs);
                }
            } catch (error) {
                add(doc.uri.toString(), diagnostic(String(error), 'standalone-check-failed'));
            }
            if (version !== revision) return false;
        }
        checked = next;
        repairable = { revision: version, found: offered };
        problems.clear();
        for (const [source, diagnostics] of rows) problems.set(vscode.Uri.parse(source), diagnostics);
        if (evaluate) {
            if (valid) void vscode.window.showInformationMessage(calledIn(evaluate.state, relative(evaluate.doc.uri)) + (violated ? ' violates what it expects to violate, and nothing else.'
                : ' satisfies the listed axioms and structural constraints.') + (refuting ? ' It refutes a conjecture.' : ''));
            if (!valid || refuting) void vscode.commands.executeCommand('workbench.actions.view.problems');
        }
        return valid;
    }

    const schedule = () => {
        revision++;
        active?.cancel();
        clearTimeout(timer);
        timer = setTimeout(() => {
            highlightsChanged.fire();
            void refresh();
        }, 180);
    };
    // A document can depend on this file through an import, and a request says nothing of the text that the server reads.
    const replaced = (uri: vscode.Uri) => {
        if (!vscode.workspace.textDocuments.some(d => d.uri.toString() === uri.toString())) checked.clear();
        schedule();
    };
    const changed = (doc: vscode.TextDocument) => { if (standalone(doc) || isSettings(doc)) schedule(); };
    const symbols = async (doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken, range = doc.getWordRangeAtPosition(pos), endName = '') => {
        const offset = doc.offsetAt(range?.start ?? pos);
        const request = await withAxioms(doc, await selectionsOf(client), stateIn(doc, range?.start ?? pos));
        // The server is given the whole file, since a state can name another one.
        return client.sendRequest<StandaloneSymbol[]>('tonto/standaloneSymbols', { ...request, document: { source: doc.uri.toString(), text: doc.getText() }, offset, endName }, token);
    };
    const nameEnd = async (doc: vscode.TextDocument, range: vscode.Range, proposal: StandaloneSymbol) => {
        const original = proposal.nameEnd!, uri = vscode.Uri.parse(original.edit.source);
        const version = doc.version, ontology = await vscode.workspace.openTextDocument(uri);
        const modelVersion = ontology.version;
        const cancel = new vscode.CancellationTokenSource();
        const resolve = async (value: string) => {
            const found = await symbols(doc, range.start, cancel.token, range, value);
            return found.find(s => s.label === proposal.label && s.nameEnd?.edit.source === original.edit.source &&
                s.nameEnd.offset === original.offset && s.nameEnd.declaration === original.declaration)?.nameEnd;
        };
        try {
            const name = await vscode.window.showInputBox({
                title: `Name the end in ${vscode.workspace.asRelativePath(uri)}`,
                prompt: 'Enter a name to insert in both the ontology and this axiom',
                value: proposal.label,
                validateInput: async value => {
                    if (!value.trim()) return 'Enter an end name.';
                    return await resolve(value) ? undefined : 'Choose a valid, unused member name or request completion again if the ontology changed.';
                }
            });
            if (!name) return;
            // Completion can outlive both the expression and the declaration it described.
            const current = await resolve(name);
            if (!current || doc.isClosed || ontology.isClosed || doc.version !== version || ontology.version !== modelVersion ||
                ontology.getText().slice(original.offset, original.offset + original.declaration.length) !== original.declaration) {
                void vscode.window.showWarningMessage('The documents changed. Request completion again.');
                return;
            }
            const { range: { start, end }, newText } = current.edit;
            const declaration = new vscode.Range(start.line, start.character, end.line, end.character);
            const oldEnd = ontology.getText(declaration), prefix = doc.getText(range);
            const edit = new vscode.WorkspaceEdit();
            edit.replace(uri, declaration, newText);
            edit.replace(doc.uri, range, name);
            if (!await vscode.workspace.applyEdit(edit)) {
                void vscode.window.showErrorMessage('Could not name the end. Request completion again.');
                return;
            }
            const endRange = new vscode.Range(declaration.start, declaration.start.translate(0, newText.length));
            const useRange = new vscode.Range(range.start, range.start.translate(0, name.length));
            const applied = [doc.version, ontology.version];
            const action = await vscode.window.showInformationMessage(`Named the end “${name}” in ${vscode.workspace.asRelativePath(uri)}.`, 'Undo', 'Open');
            if (action === 'Open') await vscode.window.showTextDocument(uri, { selection: endRange });
            if (action === 'Undo') {
                // A notification can stay open while the author edits another file.
                if (doc.isClosed || ontology.isClosed || doc.version !== applied[0] || ontology.version !== applied[1] ||
                    doc.getText(useRange) !== name || ontology.getText(endRange) !== newText) {
                    void vscode.window.showWarningMessage('The documents changed. Use Undo in the editor.');
                    return;
                }
                const undo = new vscode.WorkspaceEdit();
                undo.replace(uri, endRange, oldEnd);
                undo.replace(doc.uri, useRange, prefix);
                if (!await vscode.workspace.applyEdit(undo)) void vscode.window.showErrorMessage('Could not undo naming the end.');
            }
        } finally {
            cancel.dispose();
        }
    };
    const meaning = async (doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken) =>
        client.sendRequest<StandaloneSymbol[]>('tonto/standaloneMeaning', nameAt(await filesOf(client, doc, pos), doc, pos), token);
    context.subscriptions.push(problems, watcher, highlightsChanged, watcher.onDidCreate(replaced), watcher.onDidDelete(replaced), watcher.onDidChange(replaced),
        client.onNotification('tonto/structureChanged', () => { checked.clear(); schedule(); }),
        vscode.workspace.onDidOpenTextDocument(changed), vscode.workspace.onDidCloseTextDocument(changed),
        vscode.workspace.onDidChangeTextDocument(e => {
            // An open document that follows its file has nothing unsaved that would tell the two texts apart.
            if (e.contentChanges.length && !e.document.isDirty && standalone(e.document)) checked.clear();
            changed(e.document);
        }),
        { dispose() { revision++; active?.cancel(); clearTimeout(timer); for (const go of waiting) go(); } },
        vscode.commands.registerCommand('tonto.nameEnd', nameEnd),
        vscode.commands.registerCommand('tonto.selectAxioms', () => selectAxioms(client)),
        vscode.commands.registerCommand('tonto.evaluateState', () => {
            const editor = vscode.window.activeTextEditor, state = editor && stateIn(editor.document, editor.selection.active);
            return !!state && refresh({ doc: editor.document, state });
        }),
        vscode.languages.registerCompletionItemProvider(selector, {
            async provideCompletionItems(doc, pos, token, { triggerCharacter }) {
                const quotation = quotationAt(doc, pos);
                if (triggerCharacter === '"' && !quotation) return [];
                const proposals = await symbols(doc, pos, token, quotation);
                const range = doc.getWordRangeAtPosition(pos) ?? new vscode.Range(pos, pos);
                const items = proposals.map(s => {
                    const item = new vscode.CompletionItem(s.label, proposalKinds[s.kind]);
                    if (quotation) item.range = quotation;
                    if (s.nameEnd) {
                        item.label = { label: s.label, description: s.detail };
                        item.kind = vscode.CompletionItemKind.Event;
                        item.preselect = false;
                        item.commitCharacters = [];
                        // Leave the prefix intact until the user confirms both edits.
                        item.range = range;
                        item.insertText = doc.getText(range) || new vscode.SnippetString('$0');
                        item.command = { command: 'tonto.nameEnd', title: 'Name this end', arguments: [doc, range, s] };
                    }
                    item.sortText = `${s.rank ?? 0} ${s.label}`;
                    item.detail = s.detail;
                    item.documentation = s.documentation;
                    return item;
                });
                return new vscode.CompletionList(items, proposals.some(s => s.nameEnd));
            }
        }, '.', '"'),
        // A violation can also be reported in the ontology, so its repairs are offered there too.
        vscode.languages.registerCodeActionsProvider([...selector, { scheme: 'file', language: 'tonto' }], {
            async provideCodeActions(doc, range, { only }, token) {
                const wants = (kind: vscode.CodeActionKind) => !only || only.contains(kind);
                const moves = wants(vscode.CodeActionKind.RefactorRewrite) && doc.languageId === 'tonto-axioms' ? movesOf(client, doc, range.start, token) : [];
                if (!wants(vscode.CodeActionKind.QuickFix) && !(wants(FIX_ALL) && standalone(doc))) return moves;
                const uri = doc.uri.toString(), found = await currentRepairs(uri, token), isSpare = (f: Repairable) => f.diagnostic.code === REDUNDANT;
                const here = wants(vscode.CodeActionKind.QuickFix) ? found.filter(f => f.diagnostic.range.intersection(range)) : [];
                return [...await moves, ...here.filter(f => !isSpare(f)).flatMap(quickFixes), ...await sparing(client, uri, here.filter(isSpare), found.filter(isSpare)),
                    // The server answers for a model.
                    ...wants(FIX_ALL) && standalone(doc) ? fixAll(uri, found) : []];
            }
        }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite, FIX_ALL] }),
        vscode.languages.registerHoverProvider(selector, {
            async provideHover(doc, pos, token) {
                const found = await client.sendRequest<Hover | null>('tonto/standaloneHover', nameAt(await filesOf(client, doc, pos), doc, pos), token);
                return found ? new vscode.Hover(new vscode.MarkdownString((found.contents as MarkupContent).value), client.protocol2CodeConverter.asRange(found.range)) : undefined;
            }
        }),
        vscode.languages.registerDocumentSemanticTokensProvider(axiomSelector, {
            onDidChangeSemanticTokens: highlightsChanged.event,
            async provideDocumentSemanticTokens(doc, token) {
                const version = doc.version, at = new vscode.Position(0, 0);
                const request = nameAt(await filesOf(client, doc, at), doc, at);
                if (token.isCancellationRequested || doc.version !== version) return;
                const highlights = await client.sendRequest<AxiomHighlight[]>('tonto/axiomHighlights', request, token);
                if (token.isCancellationRequested || doc.version !== version) return;
                const tokens = new vscode.SemanticTokensBuilder(axiomTokenLegend);
                for (const { kind, range } of highlights) tokens.push(client.protocol2CodeConverter.asRange(range), kind, ['tontoRetained']);
                return tokens.build();
            }
        }, axiomTokenLegend),
        vscode.languages.registerDefinitionProvider(selector, {
            async provideDefinition(doc, pos, token) {
                const found = await meaning(doc, pos, token);
                return found.map(({ location }) => new vscode.Location(vscode.Uri.parse(location!.uri),
                    new vscode.Position(location!.line, location!.character)));
            }
        }),
        // The editor joins what several providers find, so this one adds the axioms and states to the server's references.
        vscode.languages.registerReferenceProvider([...selector, { scheme: 'file', language: 'tonto' }], {
            async provideReferences(doc, pos, { includeDeclaration }, token) {
                const files = await allFiles(client);
                if (!files.documents.length) return [];
                const found = await client.sendRequest<Location[]>('tonto/standaloneReferences', { ...nameAt(files, doc, pos), includeDeclaration }, token);
                return client.protocol2CodeConverter.asReferences(found);
            }
        }),
        vscode.languages.registerRenameProvider(selector, {
            async prepareRename(doc, pos, token) {
                const found = await client.sendRequest<{ range: Range; placeholder: string } | { problem: string }>('tonto/standaloneRenameRange',
                    nameAt(await filesOf(client, doc, pos), doc, pos), token);
                if ('problem' in found) throw new Error(found.problem);
                return { range: client.protocol2CodeConverter.asRange(found.range), placeholder: found.placeholder };
            },
            async provideRenameEdits(doc, pos, newName, token) {
                return renamed(client, await client.sendRequest<StandaloneRename>('tonto/standaloneRename', { ...nameAt(await allFiles(client), doc, pos), newName }, token));
            }
        }),
        vscode.languages.registerDocumentFormattingEditProvider(selector, {
            provideDocumentFormattingEdits(doc) {
                const text = doc.getText(), formatted = formatStandalone(doc.languageId === 'tonto-state' ? 'state' : 'axioms', text);
                // A document with a syntax error stays as it is, and the problems view says why.
                return formatted === undefined || formatted === text ? []
                    : [vscode.TextEdit.replace(new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), formatted)];
            }
        }));
    schedule();
}
