import * as path from 'node:path';
import { isTranslation, TontoSession, TRANSLATIONS } from 'tonto-language';
import type { TranslationName } from 'tonto-language';
import type { ExtensionContext, Uri } from 'vscode';
import * as vscode from 'vscode';
import {
    chooseOntologies, count, displayUri, reportDiagnostics, saveChangedModelFiles, targetDocument, workspaceRoot, writeBeside
} from './ontology-export.js';
import type { Target } from './ontology-export.js';

/**
 * The exports to languages of logic. Each is of an ontology together with the
 * axioms that `tonto.json` lists for it, or of a state, whose file has then
 * its facts as well.
 */
export function registerLogicExports(context: ExtensionContext): void {
    for (const format of Object.keys(TRANSLATIONS).filter(isTranslation)) {
        const { name } = TRANSLATIONS[format], command = `tonto.export${format[0].toUpperCase()}${format.slice(1)}`;
        const output = vscode.window.createOutputChannel(`tonto ${name}`), problems = vscode.languages.createDiagnosticCollection(`tonto-${format}`);
        context.subscriptions.push(output, problems,
            vscode.commands.registerCommand(command, (resource?: Uri) => exportLogic(format, output, problems, resource)),
            // What was withheld is known of the texts that were exported, and any of them can say something else now.
            vscode.workspace.onDidChangeTextDocument(({ document }) => {
                if (document.languageId.startsWith('tonto')) problems.clear();
            }));
    }
}

async function exportLogic(format: TranslationName, output: vscode.OutputChannel, problems: vscode.DiagnosticCollection, resource?: Uri): Promise<void> {
    const { name } = TRANSLATIONS[format], active = resource ?? vscode.window.activeTextEditor?.document.uri;
    const state = active?.scheme === 'file' && active.path.endsWith('.state') ? active : undefined;
    const document = resource && !state ? await targetDocument(resource) : undefined;
    if (resource && !state && !document) return;
    const root = state ? vscode.workspace.getWorkspaceFolder(state)?.uri.fsPath ?? path.dirname(state.fsPath)
        : await workspaceRoot(document ?? vscode.window.activeTextEditor?.document);
    if (!root || !await saveChangedModelFiles(root)) return;
    problems.clear();
    output.clear();
    try {
        const session = new TontoSession({ workspace: root });
        let targets: Target[] | undefined;
        if (state) targets = [{ name: path.basename(state.fsPath, '.state'), file: state.fsPath }];
        else {
            const listed = await session.ontologies(), file = document?.uri.fsPath;
            targets = file ? [listed.find(ontology => ontology.files.includes(file)) ?? { name: path.basename(file, '.tonto'), file }]
                : await chooseOntologies(listed, `Export to ${name}`);
        }
        if (!targets?.length) return;
        const { files, diagnostics } = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Exporting to ${name}…` },
            () => session.translate(format, { files: targets!.map(target => target.file) }));
        reportDiagnostics(diagnostics, output, problems, name);
        const errors = diagnostics.filter(d => d.severity === 'error').length, notices = diagnostics.length;
        // An ontology with an error has no file here, and the others are written all the same.
        const uris = files.length ? writeBeside(files, targets[0]!) : [];
        for (const uri of uris) output.appendLine(`Written: ${displayUri(uri)}`);
        const show = `Show ${name} Output`;
        if (errors) {
            if (await vscode.window.showErrorMessage(`${uris.length ? `Exported ${count(uris.length, 'file')}. ` : ''}The ${name} export found ${count(errors, 'error')}, which Problems lists.`, show)) output.show(true);
            return;
        }
        if (uris.length === 1) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uris[0]!), { preview: false });
        const message = `Exported ${uris.length === 1 ? path.basename(uris[0]!.path) : count(uris.length, 'file')}${notices ? `, with ${count(notices, 'note')} in Problems` : ''}.`;
        if (await vscode.window.showInformationMessage(message, ...notices ? [show] : [])) output.show(true);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        output.appendLine(`error       ${message}`);
        void vscode.window.showErrorMessage(`The ${name} export failed: ${message}`);
    }
}
