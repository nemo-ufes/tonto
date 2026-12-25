import * as vscode from 'vscode';
import type { LanguageClient, Location, Range } from 'vscode-languageclient/node';
import { formatStandalone, rootOf, selectionFor, standaloneOntology, withSelection } from 'tonto-language';
import type { AxiomSelections, StandaloneFiles, StandaloneName, StandaloneRename, StandaloneRequest, StandaloneSymbol, StateResult } from 'tonto-language';

const selector = [{ scheme: 'file', language: 'tonto-axioms' }, { scheme: 'file', language: 'tonto-state' }];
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

/** A document that is not listed is checked on its own, even when its header names the ontology of listed axioms. */
async function withAxioms(doc: vscode.TextDocument, selections: AxiomSelections): Promise<StandaloneRequest> {
    const document = { source: doc.uri.toString(), text: doc.getText() };
    const selection = selectionFor(selections, document.source, standaloneOntology(document.text));
    const axioms = selection && await Promise.all(selection.files.map(async source => ({ source, text: await textOf(vscode.Uri.parse(source)) })));
    // The server finds the axioms that the imports of the ontology bring along, and reads what is saved of them.
    const unsaved = vscode.workspace.textDocuments.filter(d => d.isDirty && d !== doc && d.uri.scheme === 'file' && d.languageId === 'tonto-axioms')
        .map(d => ({ source: d.uri.toString(), text: d.getText() })).filter(d => !axioms?.some(a => a.source === d.source));
    if (!selection) return { document, unsaved };
    return { document, axioms, unsaved, ...doc.languageId === 'tonto-axioms' ? { ontology: selection.ontology } : {} };
}

/** What a document is read with, to say what its names mean. */
async function filesOf(client: LanguageClient, doc: vscode.TextDocument): Promise<StandaloneFiles> {
    const selections = await selectionsOf(client), { document, axioms = [], unsaved = [] } = await withAxioms(doc, selections);
    return { documents: [...new Map([...unsaved, ...axioms, document].map(d => [d.source, d])).values()], selections };
}

/** Every document of the workspace that can use a name. */
async function allFiles(client: LanguageClient): Promise<StandaloneFiles> {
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

function diagnostic(message: string, code: string, line = 1, column = 1, severity = vscode.DiagnosticSeverity.Error, doc?: vscode.TextDocument) {
    const point = new vscode.Position(line - 1, column - 1);
    const d = new vscode.Diagnostic(doc?.getWordRangeAtPosition(point) ?? new vscode.Range(point, point.translate(0, 1)), message, severity);
    d.code = code;
    d.source = 'tonto';
    return d;
}

/** A separate collection lets the same structural declaration carry both
 * a structural diagnostic and a violation in the state just evaluated. */
export function registerStandalone(context: vscode.ExtensionContext, client: LanguageClient): void {
    const problems = vscode.languages.createDiagnosticCollection('tonto-standalone');
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.axioms,tonto.json}');
    // Editing one state leaves every other state's inputs unchanged.
    // A structural rebuild invalidates all snapshots, including imports.
    let checked = new Map<string, StateResult>();
    let revision = 0;
    let timer: NodeJS.Timeout | undefined;

    async function refresh(evaluate?: vscode.TextDocument): Promise<boolean> {
        clearTimeout(timer);
        const version = ++revision;
        const next = new Map<string, StateResult>();
        const rows = new Map<string, vscode.Diagnostic[]>();
        const add = (source: string, d: vscode.Diagnostic) => {
            const group = rows.get(source) ?? [];
            if (!group.some(other => d.range.isEqual(other.range) && other.code === d.code && other.message === d.message)) group.push(d);
            rows.set(source, group);
        };
        let valid = false, violated = false, selections: AxiomSelections;
        try {
            selections = await selectionsOf(client);
        } catch {
            // The server stops, or has not started.
            return false;
        }
        if (version !== revision) return false;
        const open = vscode.workspace.textDocuments.filter(standalone);
        // With a listed file missing, a state that breaks its axioms would pass for valid.
        const header = evaluate && selectionFor(selections, evaluate.uri.toString(), standaloneOntology(evaluate.getText()))?.at.source;
        const isPartial = selections.problems.some(d => d.source === header);
        for (const d of selections.problems) add(d.source, diagnostic(d.message, d.code, d.line, d.column));
        for (const doc of open) {
            try {
                const request = await withAxioms(doc, selections);
                if (version !== revision) return false;
                const snapshot = JSON.stringify(request);
                // Following a violation into a previously closed axiom file
                // must keep the evaluation visible until an input changes.
                // An explicit run replaces the previous state's results.
                const previous = evaluate ? undefined : checked.get(snapshot);
                const result = previous ?? await client.sendRequest<StateResult>('tonto/standalone', { ...request, evaluate: doc === evaluate });
                next.set(snapshot, result);
                if (doc === evaluate) {
                    valid = !result.diagnostics.length && !isPartial;
                    violated = !!result.expected?.length;
                }
                const { Error, Warning, Information, Hint } = vscode.DiagnosticSeverity;
                for (const [severity, found] of [[Error, result.diagnostics], [Warning, result.warnings], [Information, result.information], [Hint, result.hints]] as const) {
                    for (const d of found ?? []) add(d.source, diagnostic(d.message, d.code, d.line, d.column, severity,
                        vscode.workspace.textDocuments.find(open => open.uri.toString() === d.source)));
                }
            } catch (error) {
                add(doc.uri.toString(), diagnostic(String(error), 'standalone-check-failed'));
            }
            if (version !== revision) return false;
        }
        checked = next;
        problems.clear();
        for (const [source, diagnostics] of rows) problems.set(vscode.Uri.parse(source), diagnostics);
        if (evaluate) {
            if (valid) void vscode.window.showInformationMessage(relative(evaluate.uri) + (violated ? ' violates what it expects to violate, and nothing else.'
                : ' satisfies the listed axioms and structural constraints.'));
            else void vscode.commands.executeCommand('workbench.actions.view.problems');
        }
        return valid;
    }

    const schedule = () => {
        revision++;
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), 180);
    };
    // A document can depend on this file through an import, and a request says nothing of the text that the server reads.
    const replaced = (uri: vscode.Uri) => {
        if (!vscode.workspace.textDocuments.some(d => d.uri.toString() === uri.toString())) checked.clear();
        schedule();
    };
    const changed = (doc: vscode.TextDocument) => { if (standalone(doc) || isSettings(doc)) schedule(); };
    const symbols = async (doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken) => {
        const range = doc.getWordRangeAtPosition(pos);
        const offset = doc.offsetAt(range?.start ?? pos);
        const request = await withAxioms(doc, await selectionsOf(client));
        return client.sendRequest<StandaloneSymbol[]>('tonto/standaloneSymbols', { ...request, offset }, token);
    };
    const meaning = async (doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken) =>
        client.sendRequest<StandaloneSymbol[]>('tonto/standaloneMeaning', nameAt(await filesOf(client, doc), doc, pos), token);
    context.subscriptions.push(problems, watcher, watcher.onDidCreate(replaced), watcher.onDidDelete(replaced), watcher.onDidChange(replaced),
        client.onNotification('tonto/structureChanged', () => { checked.clear(); schedule(); }),
        vscode.workspace.onDidOpenTextDocument(changed), vscode.workspace.onDidCloseTextDocument(changed),
        vscode.workspace.onDidChangeTextDocument(e => {
            // An open document that follows its file has nothing unsaved that would tell the two texts apart.
            if (e.contentChanges.length && !e.document.isDirty && standalone(e.document)) checked.clear();
            changed(e.document);
        }),
        { dispose() { revision++; clearTimeout(timer); } },
        vscode.commands.registerCommand('tonto.selectAxioms', () => selectAxioms(client)),
        vscode.commands.registerCommand('tonto.evaluateState', () => {
            const doc = vscode.window.activeTextEditor?.document;
            if (doc?.languageId === 'tonto-state') return refresh(doc);
            return false;
        }),
        vscode.languages.registerCompletionItemProvider(selector, {
            async provideCompletionItems(doc, pos, token) {
                return (await symbols(doc, pos, token)).map(s => {
                    const item = new vscode.CompletionItem(s.label);
                    item.detail = s.detail;
                    item.documentation = s.documentation;
                    return item;
                });
            }
        }, '.'),
        vscode.languages.registerHoverProvider(selector, {
            async provideHover(doc, pos, token) {
                const found = await meaning(doc, pos, token);
                if (found.length) return new vscode.Hover(found.map(s => new vscode.MarkdownString()
                    .appendCodeblock(s.detail, 'tonto').appendText(s.documentation ? '\n' + s.documentation : '')));
                return undefined;
            }
        }),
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
                    nameAt(await filesOf(client, doc), doc, pos), token);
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
