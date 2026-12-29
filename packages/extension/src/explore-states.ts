import { parseExplorationScope, type ExplorationEngine, type ExplorationScope, type ExploreStatesRequest, type ExploreStatesResult } from 'tonto-language';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { saveStateTests } from './examples.js';

const SCHEME = 'tonto-exploration';
type Instance = Extract<ExploreStatesResult, { status: 'state' }>;
const ENGINES: readonly (vscode.QuickPickItem & { engine: ExplorationEngine })[] = [
    { engine: 'alloy', label: 'Alloy', description: 'Uses the installed Alloy distribution' },
    { engine: 'z3', label: 'Bundled Z3', description: 'Runs the Z3 solver shipped with Tonto' }
];

interface Search {
    readonly id: number;
    readonly uri: vscode.Uri;
    readonly source: vscode.Uri;
    readonly engine: ExplorationEngine;
    readonly label: string;
    readonly scope: ExplorationScope;
    readonly where: string;
    readonly vary: readonly string[];
    readonly states: Instance[];
    index: number;
    isDone?: string;
    isStale?: boolean;
    stop?: vscode.CancellationTokenSource;
}

export function registerStateExploration(context: vscode.ExtensionContext, client: LanguageClient): void {
    const changed = new vscode.EventEmitter<vscode.Uri>();
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.tonto,*.axioms,tonto.json}');
    let run: Search | undefined, nextId = 0;
    const owns = (uri?: vscode.Uri) => {
        const target = uri ?? vscode.window.activeTextEditor?.document.uri;
        return run && target?.toString() === run.uri.toString() ? run : undefined;
    };
    const finish = (search: Search, message: string, isStale = false) => {
        search.isDone = message;
        search.isStale = isStale;
        search.stop?.cancel();
        void client.sendNotification('tonto/closeExploration', { id: search.id });
    };
    const edited = () => {
        if (!run || run.isStale) return;
        finish(run, 'The ontology or its axioms changed. Run Explore States again to use the new version.', true);
        changed.fire(run.uri);
    };
    const closed = (tabs: readonly vscode.Tab[]) => {
        const search = run;
        if (search && tabs.some(tab => tab.input instanceof vscode.TabInputText && owns(tab.input.uri)) &&
            !vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.input instanceof vscode.TabInputText && owns(tab.input.uri)))) {
            finish(search, 'The exploration was closed.');
            run = undefined;
        }
    };
    const provider: vscode.TextDocumentContentProvider = {
        onDidChange: changed.event,
        provideTextDocumentContent(uri) {
            const search = owns(uri), instance = search?.states[search.index];
            if (!search || !instance) return '// This exploration has ended. Run Explore States again to start a new one.\n';
            const lines = [
                `Instance ${instance.number} · ${search.label} scope up to ${instance.maximum} individuals and type objects.`,
                ...search.scope.bounds?.map(bound => `${bound.type} ${bound.exact ? '=' : '≤'} ${bound.maximum}`) ?? [],
                ...search.where ? [`Find states where ${search.where}`] : [],
                ...search.vary.length ? [`Vary ${search.vary.join(', ')}`] : [],
                ...instance.notes, ...search.isDone ? [search.isDone] : [],
                ...instance.saveBeside ? [] : ['Include these draft axioms in the ontology before saving an instance as a test.']
            ].flatMap(line => line.split(/\r?\n/).map(one => `// ${one}`));
            return `${lines.join('\n')}\n\n${instance.state}`;
        }
    };

    async function ask(search: Search, request: ExploreStatesRequest | { id: number }): Promise<void> {
        const stop = search.stop = new vscode.CancellationTokenSource();
        try {
            const answer = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Finding a Tonto state with ${search.label}`, cancellable: true },
                async (_, token) => {
                    const listener = token.onCancellationRequested(() => stop.cancel());
                    try { return await client.sendRequest<ExploreStatesResult>('tonto/exploreStates', request, stop.token); }
                    finally { listener.dispose(); }
                });
            if (run !== search || search.isStale) return;
            if (answer.status === 'state') {
                search.states.push(answer);
                search.index = search.states.length - 1;
                changed.fire(search.uri);
                if ('source' in request) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(search.uri), { viewColumn: vscode.ViewColumn.Beside, preview: true });
                return;
            }
            const ending = answer.status === 'end' ? [
                answer.notes.length || answer.skipped ? `${search.label} exhausted its search at scope ${answer.maximum}.` :
                    `No ${search.states.length ? 'more ' : ''}instances within scope ${answer.maximum}.`,
                ...answer.skipped ? [`Tonto could not represent or validate ${answer.skipped} results.`] : [],
                ...answer.notes.length && !search.states.length ? answer.notes : []
            ].join(' ') : answer.status === 'timeout' ? `The ${search.label} search timed out. Start a new search to try another scope or formula.` :
                answer.status === 'error' ? answer.message : 'The search was stopped.';
            search.isDone = ending;
            changed.fire(search.uri);
            if (answer.status === 'error') void vscode.window.showErrorMessage(ending);
            else void vscode.window.showInformationMessage(ending);
        } catch (error) {
            if (run !== search || search.isStale) return;
            search.isDone = stop.token.isCancellationRequested ? 'The search was stopped.' : String(error);
            changed.fire(search.uri);
            if (!stop.token.isCancellationRequested) void vscode.window.showErrorMessage(search.isDone);
        } finally {
            stop.dispose();
            search.stop = undefined;
        }
    }

    async function explore(): Promise<void> {
        const previous = owns(), document = previous ? await vscode.workspace.openTextDocument(previous.source) : vscode.window.activeTextEditor?.document;
        if (!document || document.uri.scheme !== 'file' || !['tonto', 'tonto-axioms'].includes(document.languageId)) {
            void vscode.window.showInformationMessage('Open an ontology or its axioms to explore states.');
            return;
        }
        const chosen = await vscode.window.showQuickPick(ENGINES, { title: 'State exploration engine (1/4)', ignoreFocusOut: true });
        if (!chosen) return;
        const { engine, label } = chosen, perType = engine === 'z3';
        const where = await vscode.window.showInputBox({ title: 'Find states where (2/4)', prompt: 'Enter a Tonto formula, or leave blank to explore any valid state.',
            value: previous?.where, ignoreFocusOut: true });
        if (where === undefined) return;
        const total = previous?.states[previous.index]?.maximum, boundText = perType
            ? previous?.scope.bounds?.map(bound => `${bound.type}${bound.exact ? '=' : '<='}${bound.maximum}`) ?? [] : [];
        const scopeText = await vscode.window.showInputBox({
            title: `${label} scope (3/4)`, prompt: perType ? 'Enter a total or type bounds, such as 10, Person<=3, Loan=1. Leave blank for the suggested scope.'
                : 'Maximum number of individuals and type objects. Leave blank for the suggested scope.', ignoreFocusOut: true,
            value: [...total !== undefined ? [String(total)] : [], ...boundText].join(', '),
            validateInput: text => {
                try { parseExplorationScope(text, perType); return undefined; }
                catch (error) { return error instanceof Error ? error.message : String(error); }
            }
        });
        if (scopeText === undefined) return;
        const scope = parseExplorationScope(scopeText, perType);
        const vary = await vscode.window.showInputBox({
            title: 'Vary (4/4)', prompt: 'Separate types or members such as Loan.bike by commas. Leave blank to vary the whole state.',
            value: previous?.vary.join(', '), ignoreFocusOut: true
        });
        if (vary === undefined) return;
        if (run) {
            finish(run, 'A new exploration has started.');
            changed.fire(run.uri);
        }
        const id = ++nextId, search: Search = { id, uri: vscode.Uri.from({ scheme: SCHEME, path: '/Explored State.state', query: String(id) }),
            source: document.uri, engine, label, scope, where: where.trim(), vary: vary.split(',').map(name => name.trim()).filter(Boolean), states: [], index: -1 };
        run = search;
        await ask(search, { id, source: document.uri.toString(), engine: search.engine, where: search.where, vary: search.vary, ...scope,
            jar: vscode.workspace.getConfiguration('tonto.alloy').get<string>('jar')?.trim(),
            unsaved: vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.isDirty && d.uri.scheme === 'file').map(d => ({ source: d.uri.toString(), text: d.getText() })) });
    }

    context.subscriptions.push(changed, watcher, vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider),
        watcher.onDidCreate(edited), watcher.onDidChange(edited), watcher.onDidDelete(edited),
        vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
            if (contentChanges.length && document.uri.scheme === 'file' && /(?:\.(?:tonto|axioms)|\/tonto\.json)$/.test(document.uri.path)) edited();
        }),
        vscode.window.tabGroups.onDidChangeTabs(event => closed(event.closed)),
        vscode.window.tabGroups.onDidChangeTabGroups(event => closed(event.closed.flatMap(group => group.tabs))),
        vscode.commands.registerCommand('tonto.exploreStates', explore),
        vscode.commands.registerCommand('tonto.nextInstance', async (uri?: vscode.Uri) => {
            const search = owns(uri);
            if (!search || search.stop) return;
            if (search.index + 1 < search.states.length) { search.index++; changed.fire(search.uri); }
            else if (search.isDone) void vscode.window.showInformationMessage(search.isDone);
            else await ask(search, { id: search.id });
        }),
        vscode.commands.registerCommand('tonto.previousInstance', (uri?: vscode.Uri) => {
            const search = owns(uri);
            if (search && search.index > 0) { search.index--; changed.fire(search.uri); }
        }),
        vscode.commands.registerCommand('tonto.saveExploredState', async (uri?: vscode.Uri) => {
            const search = owns(uri), instance = search?.states[search.index];
            if (!instance || search?.isStale) {
                void vscode.window.showInformationMessage(search?.isDone ?? 'There is no current instance to save.');
            } else if (!instance.saveBeside) {
                void vscode.window.showInformationMessage('Include these draft axioms in the ontology before saving an instance as a test.');
            } else {
                await saveStateTests(vscode.Uri.parse(instance.saveBeside), [instance.state]);
            }
        }));
}
