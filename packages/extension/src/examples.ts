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

    /** Save the states beside their axioms. Each says what it is an example of, so every later check tests the axioms with it. */
    private async save(uri?: vscode.Uri): Promise<void> {
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input, active = input instanceof vscode.TabInputTextDiff ? input.modified : input instanceof vscode.TabInputText ? input.uri : undefined;
        const kept = [uri, active].flatMap(one => one && this.kept.get(one.toString()) || [])[0];
        if (!kept) return void vscode.window.showInformationMessage('There is no state here to save.');
        const saved: string[] = [], there: string[] = [];
        for (const text of kept.view.tests) {
            const name = nameOf(text);
            for (let i = 1; ; i++) {
                const file = vscode.Uri.joinPath(kept.axioms, '..', `${name}${i === 1 ? '' : i}.state`), content = await vscode.workspace.fs.readFile(file).then(bytes => Buffer.from(bytes).toString(), () => undefined);
                if (content === undefined) await vscode.workspace.fs.writeFile(file, Buffer.from(text));
                // Another state of that name can have become a test of its own.
                else if (content !== text) continue;
                (content === undefined ? saved : there).push(path.basename(file.fsPath));
                break;
            }
        }
        const notes = [
            ...saved.length ? [`Saved ${saved.join(' and ')}.`] : [],
            ...there.length ? [`Found ${there.join(' and ')} already on disk.`] : [],
            ...(kept.view.saveNotes ?? [])
        ];
        void vscode.window.showInformationMessage(notes.join(' ') || 'There is no state here to save.');
    }
}
