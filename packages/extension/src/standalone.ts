import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { standaloneOntology } from 'tonto-language';
import type { StandaloneRequest, StandaloneSymbol, StateResult } from 'tonto-language';

const selector = [{ scheme: 'file', language: 'tonto-axioms' }, { scheme: 'file', language: 'tonto-state' }];
const standalone = (doc: vscode.TextDocument) => vscode.languages.match(selector, doc) > 0;
const selections = (uri: vscode.Uri) => vscode.workspace.getConfiguration('tonto', uri).get<Record<string, string[]>>('axioms', {});
const relative = (uri: vscode.Uri) => vscode.workspace.asRelativePath(uri, false).replaceAll('\\', '/');

function requestFor(doc: vscode.TextDocument): StandaloneRequest {
    const document = { source: doc.uri.toString(), text: doc.getText() };
    const names = Object.entries(selections(doc.uri)).filter(([, files]) => files.includes(relative(doc.uri))).map(([name]) => name);
    if (names.length > 1) throw new Error('Select ' + relative(doc.uri) + ' for just one ontology in tonto.axioms.');
    return { document, ontology: names[0] };
}

async function withAxioms(doc: vscode.TextDocument): Promise<StandaloneRequest> {
    const request = requestFor(doc);
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const name = request.ontology ?? standaloneOntology(request.document.text);
    // An unselected draft can be checked independently, even when its
    // header names the same ontology as a selected set of axioms.
    if (!folder || !name || (!request.ontology && doc.languageId === 'tonto-axioms')) return request;
    const files = selections(doc.uri);
    const paths = Object.hasOwn(files, name) ? files[name] : [];
    const axioms = await Promise.all([...new Set(paths)].map(async file => {
        const uri = vscode.Uri.joinPath(folder.uri, file);
        if (!file.endsWith('.axioms') || relative(uri) !== file || vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() !== folder.uri.toString()) {
            throw new Error('Use a workspace-relative .axioms path in tonto.axioms. Check ' + file + '.');
        }
        const source = uri.toString();
        const open = vscode.workspace.textDocuments.find(d => d.uri.toString() === source);
        const text = open?.getText() ?? new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
        return { source, text };
    }));
    return { ...request, axioms };
}

async function selectAxioms(client: LanguageClient): Promise<void> {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc) return;
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (!folder) return;
    const declared = standaloneOntology(doc.getText());
    const name = declared ?? await vscode.window.showQuickPick(
        (await client.sendRequest<{ name: string }[]>('tonto/ontologies')).map(o => o.name), { title: 'Ontology for the axioms' });
    if (!name) return;
    const config = vscode.workspace.getConfiguration('tonto', doc.uri);
    const current = selections(doc.uri);
    const paths = new Set(Object.hasOwn(current, name) ? current[name] : []);
    const found = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.axioms'));
    const selection = await vscode.window.showQuickPick([...new Set([...paths, ...found.map(relative)])].sort()
        .map(label => ({ label, picked: paths.has(label) })), { canPickMany: true, title: 'Axioms of ' + name,
        placeHolder: 'Choose the files to check together and use for states of ' + name });
    if (selection) await config.update('axioms', { ...current, [name]: selection.map(item => item.label) }, vscode.ConfigurationTarget.WorkspaceFolder);
}

function diagnostic(message: string, code: string, line = 1, column = 1, warning = false) {
    const point = new vscode.Position(line - 1, column - 1);
    const d = new vscode.Diagnostic(new vscode.Range(point, point.translate(0, 1)), message,
        warning ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
    d.code = code;
    d.source = 'tonto';
    return d;
}

/** A separate collection lets the same structural declaration carry both
 * a structural diagnostic and a violation in the state just evaluated. */
export function registerStandalone(context: vscode.ExtensionContext, client: LanguageClient): void {
    const problems = vscode.languages.createDiagnosticCollection('tonto-standalone');
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.axioms');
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
        let valid = false;
        for (const doc of vscode.workspace.textDocuments.filter(standalone)) {
            try {
                const request = await withAxioms(doc);
                if (version !== revision) return false;
                const snapshot = JSON.stringify(request);
                // Following a violation into a previously closed axiom file
                // must keep the evaluation visible until an input changes.
                // An explicit run replaces the previous state's results.
                const previous = evaluate ? undefined : checked.get(snapshot);
                const result = previous ?? await client.sendRequest<StateResult>('tonto/standalone', { ...request, evaluate: doc === evaluate });
                next.set(snapshot, result);
                if (doc === evaluate) valid = !result.diagnostics.length;
                for (const d of result.diagnostics) add(d.source, diagnostic(d.message, d.code, d.line, d.column));
                for (const d of result.warnings ?? []) add(d.source, diagnostic(d.message, d.code, d.line, d.column, true));
            } catch (error) {
                add(doc.uri.toString(), diagnostic(String(error), 'standalone-check-failed'));
            }
            if (version !== revision) return false;
        }
        checked = next;
        problems.clear();
        for (const [source, diagnostics] of rows) problems.set(vscode.Uri.parse(source), diagnostics);
        if (evaluate) {
            if (valid) void vscode.window.showInformationMessage(relative(evaluate.uri) + ' satisfies the selected axioms and structural constraints.');
            else void vscode.commands.executeCommand('workbench.actions.view.problems');
        }
        return valid;
    }

    const schedule = () => {
        revision++;
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), 180);
    };
    const changed = (doc: vscode.TextDocument) => { if (standalone(doc)) schedule(); };
    const symbols = async (doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken) => {
        const range = doc.getWordRangeAtPosition(pos);
        const offset = doc.offsetAt(range?.start ?? pos);
        // The problems view reports a selected file that cannot be read.
        const request = await withAxioms(doc).catch(() => requestFor(doc));
        return client.sendRequest<StandaloneSymbol[]>('tonto/standaloneSymbols', { ...request, offset }, token);
    };
    const lookup = async (doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken) => {
        const range = doc.getWordRangeAtPosition(pos);
        if (!range) return [];
        const word = doc.getText(range);
        return (await symbols(doc, pos, token)).filter(s => s.label === word && s.location);
    };
    context.subscriptions.push(problems, watcher, watcher.onDidCreate(schedule), watcher.onDidDelete(schedule), watcher.onDidChange(schedule),
        client.onNotification('tonto/structureChanged', () => { checked.clear(); schedule(); }),
        vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('tonto.axioms')) schedule(); }),
        vscode.workspace.onDidOpenTextDocument(changed), vscode.workspace.onDidCloseTextDocument(changed),
        vscode.workspace.onDidChangeTextDocument(e => changed(e.document)),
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
                const found = await lookup(doc, pos, token);
                if (found.length) return new vscode.Hover(found.map(s => new vscode.MarkdownString()
                    .appendCodeblock(s.detail, 'tonto').appendText(s.documentation ? '\n' + s.documentation : '')));
                return undefined;
            }
        }),
        vscode.languages.registerDefinitionProvider(selector, {
            async provideDefinition(doc, pos, token) {
                const found = await lookup(doc, pos, token);
                return found.map(({ location }) => new vscode.Location(vscode.Uri.parse(location!.uri),
                    new vscode.Position(location!.line, location!.character)));
            }
        }));
    schedule();
}
