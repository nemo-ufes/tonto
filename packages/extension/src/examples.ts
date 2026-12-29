import * as path from 'node:path';
import type { ExampleView } from 'tonto-language';
import * as vscode from 'vscode';

const SCHEME = 'tonto-example';
/** How many texts are kept. An editor that shows one can be closed and opened again. */
const KEPT = 60;

interface Kept { text: string; view: ExampleView; axioms: vscode.Uri }

const nameOf = (state: string) => /^state\s+(\S+)/m.exec(state)?.[1] ?? 'Example';

/**
 * What an axiom allows and forbids, as texts to read. They are no files, so
 * nothing has to be saved or thrown away afterwards. The states in them
 * become files if the reader wants them as tests.
 */
export class ExampleDocuments implements vscode.TextDocumentContentProvider {
    private readonly kept = new Map<string, Kept>();
    private readonly changed = new vscode.EventEmitter<vscode.Uri>();
    readonly onDidChange = this.changed.event;

    register(): vscode.Disposable {
        return vscode.Disposable.from(this.changed, vscode.workspace.registerTextDocumentContentProvider(SCHEME, this), vscode.commands.registerCommand('tonto.saveExamples', (uri?: vscode.Uri) => this.save(uri)));
    }

    provideTextDocumentContent(uri: vscode.Uri): string {
        return this.kept.get(uri.toString())?.text ?? '';
    }

    private keep(name: string, side: string, text: string, view: ExampleView, axioms: vscode.Uri): vscode.Uri {
        // The path tells the language and the title. The rest tells the axioms of one ontology from those of another.
        const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${name}.state`, query: `${side} ${axioms}` }), key = uri.toString();
        this.kept.delete(key);
        this.kept.set(key, { text, view, axioms });
        for (const old of [...this.kept.keys()].slice(0, -KEPT)) this.kept.delete(old);
        this.changed.fire(uri);
        return uri;
    }

    /** Two states side by side with their one difference marked, or everything there is to say in one text. The axioms keep the focus. */
    async show(title: string, view: ExampleView, axioms: vscode.Uri): Promise<void> {
        const place: vscode.TextDocumentShowOptions = { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, preview: true }, { allowed, forbidden, text = '', tests } = view;
        if (allowed !== undefined && forbidden !== undefined) {
            // The editor marks what only the left side has in red, and what only the right side has in green.
            const name = nameOf(allowed), [left, right] = [this.keep(name, 'forbidden', forbidden, view, axioms), this.keep(name, 'allowed', allowed, view, axioms)];
            await vscode.commands.executeCommand('vscode.diff', left, right, `${title}: forbidden ↔ allowed`, place);
            return;
        }
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(this.keep(tests[0] === undefined ? 'Examples' : nameOf(tests[0]), 'all', text, view, axioms)), place);
    }

    /** Keep the examples of one axiom together, with their expectations for later checks. */
    private async save(uri?: vscode.Uri): Promise<void> {
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input, active = input instanceof vscode.TabInputTextDiff ? input.modified : input instanceof vscode.TabInputText ? input.uri : undefined;
        const kept = [uri, active].flatMap(one => one && this.kept.get(one.toString()) || [])[0];
        if (!kept) return void vscode.window.showInformationMessage('There is no state here to save.');
        await saveStateTests(kept.axioms, kept.view.tests, kept.view.saveNotes);
    }
}

/** Keep generated states with their expectations, without overwriting an existing test. */
export async function saveStateTests(beside: vscode.Uri, tests: readonly string[], notes: readonly string[] = []): Promise<void> {
    if (!tests.length) return void vscode.window.showInformationMessage(notes.join(' ') || 'There is no state here to save.');
    const name = tests.length === 1 ? nameOf(tests[0]) : nameOf(tests[0]).replace(/Holds$/, '');
    const text = tests.length === 1 ? tests[0] : tests.map(state => state.trimEnd()).join('\n\n') + '\n';
    for (let i = 1; ; i++) {
        const file = vscode.Uri.joinPath(beside, '..', `${name}${i === 1 ? '' : i}.state`);
        const content = await vscode.workspace.fs.readFile(file).then(bytes => Buffer.from(bytes).toString(), error => {
            if (error.code !== 'FileNotFound') throw error;
        });
        // A file with this name may already contain tests of its own.
        if (content !== undefined && content !== text) continue;
        if (content === undefined) {
            const edit = new vscode.WorkspaceEdit();
            edit.createFile(file, { overwrite: false, contents: Buffer.from(text) });
            if (!await vscode.workspace.applyEdit(edit)) {
                void vscode.window.showErrorMessage(`Could not save ${path.basename(file.fsPath)}.`);
                return;
            }
        }
        const filename = path.basename(file.fsPath);
        const result = content === undefined ? `Saved ${filename}.` : `Found ${filename} already on disk.`;
        void vscode.window.showInformationMessage([result, ...notes].join(' '));
        return;
    }
}
