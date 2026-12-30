import type { ExampleStateRequest, ExampleStateResult, ExampleStateTarget, ExampleStateTargets, ExampleStateTargetsRequest } from 'tonto-language';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { saveStateTests, type ExampleDocuments } from './examples.js';

const EDIT_GOAL = 'Edit Goal';
const EXPLORE = 'Explore States…';
const OPEN_PROBLEM = 'Go to Problem';
const modelFile = (uri: vscode.Uri) => uri.scheme === 'file' && /(?:\.tonto|\.axioms|\/tonto\.json)$/.test(uri.path);

const axiomBuffers = () => vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.isDirty && d.uri.scheme === 'file')
    .map(d => ({ source: d.uri.toString(), text: d.getText() }));

const hasUnsaved = (reads: readonly string[]) => vscode.workspace.textDocuments.some(d => d.isDirty && reads.includes(d.uri.toString()));
const targetItem = ({ name, kind, where }: ExampleStateTarget) => ({ label: name, description: kind, detail: where, where });

export type SaveExampleState = (source: string, where: string, state: string, canSave?: () => boolean) => Promise<readonly string[] | undefined>;

export function registerExampleStates(context: vscode.ExtensionContext, client: LanguageClient, previews: ExampleDocuments): SaveExampleState {
    let revision = 0, configuration = 0;
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.tonto,*.axioms,tonto.json}'), edits = new Map<string, number>();
    const changed = (uri: vscode.Uri) => {
        edits.set(uri.toString(), ++revision);
        if (uri.path.endsWith('/tonto.json')) configuration = revision;
        previews.witnessChanged(uri);
    };
    const isCurrent = (reads: readonly string[], version: number) =>
        configuration <= version && reads.every(uri => (edits.get(uri) ?? 0) <= version);

    const openProblem = async ({ uri, line, column }: NonNullable<Extract<ExampleStateResult, { status: 'problem' }>['at']>) => {
        const position = new vscode.Position(line - 1, column - 1);
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.parse(uri)), { selection: new vscode.Range(position, position) });
    };

    function sayProblem(result: Extract<ExampleStateResult, { status: 'problem' }>, edit?: () => Promise<void>): void {
        const actions = [...result.at ? [OPEN_PROBLEM] : [], ...edit ? [EDIT_GOAL] : []];
        void vscode.window.showErrorMessage(result.message, ...actions).then(async action => {
            if (action === OPEN_PROBLEM && result.at) await openProblem(result.at);
            else if (action === EDIT_GOAL && edit) await edit();
        });
    }

    async function ask(source: string, where: string, state?: string): Promise<ExampleStateResult> {
        const request: ExampleStateRequest = { source, where, state, unsaved: axiomBuffers() };
        return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
            title: state === undefined ? 'Creating an example state' : 'Checking the example state', cancellable: true }, async (_, token) => {
            try {
                return await client.sendRequest<ExampleStateResult>('tonto/exampleState', request, token);
            } catch (error) {
                return token.isCancellationRequested ? { status: 'canceled' } :
                    { status: 'problem', message: error instanceof Error ? error.message : String(error) };
            }
        });
    }

    const save: SaveExampleState = async (source, where, state, canSave) => {
        const version = revision, result = await ask(source, where, state);
        if (result.status === 'canceled') return;
        if (result.status === 'problem') { sayProblem(result); return; }
        if (result.status !== 'constructed') {
            void vscode.window.showWarningMessage(`The example state could not be saved. ${result.message}`);
            return;
        }
        if (result.isDraft || hasUnsaved(result.reads)) {
            void vscode.window.showInformationMessage(result.isDraft ? 'Include these draft axioms in the ontology before saving the state as a test.'
                : 'Save the ontology and axiom changes before saving the state as a test.');
            return;
        }
        const current = () => isCurrent(result.reads, version) && (canSave?.() ?? true);
        if (current()) await saveStateTests(vscode.Uri.parse(result.ontology), [state], [], current);
        if (current()) return result.reads;
        void vscode.window.showInformationMessage('The ontology or its axioms changed during verification. Save the test again to recheck it.');
    };

    async function askWhere(source: string, previous?: string): Promise<void> {
        const where = await vscode.window.showInputBox({ title: 'Create Example State', prompt: 'Enter a Tonto existence formula.',
            placeHolder: 'some Final.instances', value: previous, ignoreFocusOut: true,
            validateInput: value => value.trim() ? undefined : 'Enter a formula.' });
        if (where?.trim()) await show(source, where.trim());
    }

    async function show(source: string, where: string): Promise<void> {
        const version = revision, result = await ask(source, where);
        if (result.status === 'canceled') return;
        if (result.status === 'problem') {
            sayProblem(result, () => askWhere(source, where));
            return;
        }
        if (result.status !== 'constructed') {
            void vscode.window.showInformationMessage(`Could not create an example state. ${result.message}`, EXPLORE, EDIT_GOAL).then(async action => {
                if (action === EXPLORE) await vscode.commands.executeCommand('tonto.exploreStates', { source, where });
                else if (action === EDIT_GOAL) await askWhere(source, where);
            });
            return;
        }
        if (!isCurrent(result.reads, version)) {
            void vscode.window.showInformationMessage('The ontology or its axioms changed. Create the example state again.');
            return;
        }
        const notes = [hasUnsaved(result.reads) ? 'Verified with unsaved ontology or axiom changes.' : 'Verified against the current ontology and axioms.'];
        if (result.isDraft) notes.push('Include these draft axioms in the ontology before saving the state as a test.');
        await previews.showWitness(result.state, vscode.Uri.parse(result.ontology), result.reads, notes, () => save(source, where, result.state));
    }

    async function create(useContext: boolean): Promise<void> {
        const editor = vscode.window.activeTextEditor, document = editor?.document;
        if (!document || document.uri.scheme !== 'file' || !['tonto', 'tonto-axioms'].includes(document.languageId)) {
            void vscode.window.showInformationMessage('Open an ontology or its axioms to create an example state.');
            return;
        }
        const source = document.uri.toString(), request: ExampleStateTargetsRequest = { source, at: editor.selection.active, unsaved: axiomBuffers() };
        const answer = await client.sendRequest<ExampleStateTargets>('tonto/exampleStateTargets', request).catch((error: unknown) =>
            ({ status: 'problem' as const, message: error instanceof Error ? error.message : String(error) }));
        if (answer.status === 'problem') { sayProblem(answer); return; }
        const { contextual, targets } = answer;
        if (useContext && contextual) return show(source, contextual.where);
        const items = [...contextual ? [targetItem(contextual)] : [], ...targets.filter(t => t.where !== contextual?.where).map(targetItem),
            { label: 'Where…', description: 'Enter a formula', where: '' }];
        const chosen = await vscode.window.showQuickPick(items, { title: 'Create Example State', placeHolder: 'Choose what the state should show',
            matchOnDescription: true, matchOnDetail: true, ignoreFocusOut: true });
        if (chosen) await (chosen.where ? show(source, chosen.where) : askWhere(source));
    }

    context.subscriptions.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed),
        vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
            if (contentChanges.length && modelFile(document.uri)) changed(document.uri);
        }),
        vscode.commands.registerCommand('tonto.createExampleState', () => create(false)),
        vscode.commands.registerCommand('tonto.createExampleStateAtCursor', () => create(true)));
    return save;
}
