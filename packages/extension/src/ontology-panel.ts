import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { OutlineOntology } from 'tonto-language';

/*
 * The Ontology view, as a page rather than a tree: a tree gives every fact a
 * row of the same weight, and what an ontology is -- its name, whether it is
 * sound, how large it is -- read as one more row among its license and its
 * file. The page leads with those and folds the rest away. It holds no state
 * of its own: the extension sends it the outline, and it sends back what was
 * clicked.
 */

/** What the page asks of the extension. */
type Request =
    | { type: 'ready' }
    | { type: 'open'; uri: string; range?: { start: { line: number; character: number }; end: { line: number; character: number } } }
    | { type: 'command'; command: string; args?: unknown[] }
    | { type: 'copy'; text: string };

/** The commands the page may run; anything else it sends is ignored. */
const ALLOWED = new Set([
    'workbench.actions.view.problems', 'tonto.taxonomy.focus', 'tonto.newOntology', 'tonto.getStarted',
    'tonto.openGuide', 'tonto.newPackage', 'tonto.exportGufo', 'workbench.action.files.openFolder'
]);

export class OntologyPanel implements vscode.WebviewViewProvider {
    private view: vscode.WebviewView | undefined;

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly ontologies: () => OutlineOntology[] | undefined,
        private readonly open: (uri: string, range?: Extract<Request, { type: 'open' }>['range']) => Thenable<unknown>
    ) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        const media = vscode.Uri.joinPath(this.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: [media] };
        view.webview.html = this.html(view.webview, media);
        view.webview.onDidReceiveMessage((message: Request) => { void this.handle(message); });
        view.onDidDispose(() => { this.view = undefined; });
    }

    /** Sends the page the outline, once it is listening. */
    update(): void {
        const ontologies = this.ontologies();
        if (!this.view || ontologies === undefined) return;
        const folders = vscode.workspace.workspaceFolders?.length ?? 0;
        void this.view.webview.postMessage({
            type: 'outline',
            workspace: folders > 0,
            ontologies: ontologies.map(ontology => ({
                ...ontology,
                path: vscode.workspace.asRelativePath(vscode.Uri.parse(ontology.uri), folders > 1),
                packages: ontology.packages.map(pkg => ({ ...pkg, path: vscode.workspace.asRelativePath(vscode.Uri.parse(pkg.uri), folders > 1) }))
            }))
        });
    }

    private async handle(message: Request): Promise<void> {
        switch (message.type) {
            case 'ready':
                this.update();
                break;
            case 'open':
                await this.open(message.uri, message.range);
                break;
            case 'command':
                if (ALLOWED.has(message.command)) await vscode.commands.executeCommand(message.command, ...message.args ?? []);
                break;
            case 'copy':
                await vscode.env.clipboard.writeText(message.text);
                void vscode.window.setStatusBarMessage('$(check) Copied', 2000);
                break;
        }
    }

    private html(webview: vscode.Webview, media: vscode.Uri): string {
        const nonce = randomBytes(16).toString('base64');
        const style = webview.asWebviewUri(vscode.Uri.joinPath(media, 'ontology-panel.css'));
        const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'ontology-panel.js'));
        return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${style}">
</head>
<body>
<main id="root" aria-live="polite"><p class="muted loading">Reading the workspace…</p></main>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }
}
