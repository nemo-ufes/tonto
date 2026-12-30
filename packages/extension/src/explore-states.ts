import { parseExplorationScope, type AlloyScopeSuggestion, type ExampleCoverage, type ExplorationEngine, type ExplorationScope, type ExplorationStatus, type ExploredStateInstance,
    type ExploreStatesRequest, type ExploreStatesResult, type StateContents, type StateExplorationApiV1, type StateExplorationSnapshot, type StateFinding, type StatePlace } from 'tonto-language';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { SaveExampleState } from './example-state.js';
import { saveStateTests } from './examples.js';

const SCHEME = 'tonto-exploration';
type Found = Extract<ExploreStatesResult, { status: 'state' }>;
type EngineChoice = vscode.QuickPickItem & { engine: ExplorationEngine };
const ENGINES: readonly EngineChoice[] = [
    { engine: 'alloy', label: 'Alloy', description: 'Uses the installed Alloy distribution' },
    { engine: 'z3', label: 'Bundled Z3', description: 'Runs the Z3 solver shipped with Tonto' },
    { engine: 'tonto', label: 'Tonto', description: 'Constructs verified examples for classes and associations' }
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
    maximum?: number;
    ontologyUri?: string;
    coverage?: ExampleCoverage;
    notes: readonly string[];
    status: ExplorationStatus;
    message?: string;
    stop?: vscode.CancellationTokenSource;
}

interface Instance {
    readonly value: ExploredStateInstance;
    readonly previewText: string;
    readonly saveBeside?: string;
}

const comments = (lines: readonly string[]) => lines.flatMap(line => line.split(/\r?\n/).map(one => `// ${one}`));
const unsavedAxioms = () => vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.isDirty && d.uri.scheme === 'file')
    .map(d => ({ source: d.uri.toString(), text: d.getText() }));

function alloyScopePrompt(suggestion: AlloyScopeSuggestion | null): string {
    if (!suggestion) return 'Maximum number of individuals and type objects. Leave blank for the suggested scope.';
    const basis = { witness: 'fits a verified example', requirements: 'from the goal and axioms', declarations: 'from the ontology declarations' }[suggestion.basis];
    return `Suggested total ${suggestion.maximum} (${basis}). Leave blank to use it or enter your own total.`;
}

function instanceOf(search: Search, found: Found): Instance {
    const lines = comments([
        found.target ? `Example ${found.number} · ${found.target.name}` :
            `Instance ${found.number} · ${search.label} scope up to ${found.maximum} individuals and type objects.`,
        ...found.coverage ? [`Declaration ${found.coverage.attempted} of ${found.coverage.total}.`] : [],
        ...search.scope.bounds?.map(bound => `${bound.type} ${bound.exact ? '=' : '≤'} ${bound.maximum}`) ?? [],
        ...search.where ? [`Find states where ${search.where}`] : [],
        ...search.vary.length ? [`Vary ${search.vary.join(', ')}`] : [],
        ...found.notes, ...found.saveBeside ? [] : ['Include these draft axioms in the ontology before saving an instance as a test.']
    ]);
    const contents = previewContents(found.contents, search.uri.toString(), lines.length + 1);
    return { value: { number: found.number, text: found.state, contents, ...found.target && { target: found.target } },
        previewText: `${lines.join('\n')}\n\n${found.state}`, saveBeside: found.saveBeside };
}

/** The preview is the source of generated facts. Ontology and axiom declarations keep their real locations. */
function previewContents(contents: StateContents, preview: string, skipped: number): StateContents {
    const source = contents.at.source;
    const place = <T extends StatePlace>(at: T): T => at.source === source ? { ...at, source: preview, line: at.line + skipped } : at;
    const item = <T extends { at: StatePlace }>(one: T): T => ({ ...one, at: place(one.at) });
    const finding = (one: StateFinding): StateFinding => ({
        ...place(one), endLine: one.endLine + (one.source === source ? skipped : 0),
        // A repair of generated text has nowhere to write.
        repairs: one.repairs?.filter(repair => repair.edits.every(edit => edit.source !== source))
    });
    const values = (own: StateContents['individuals'][number]['values']) => own.map(value => ({ ...value, declaration: place(value.declaration) }));
    return {
        ...contents, at: place(contents.at), findings: contents.findings.map(finding), expected: contents.expected.map(finding), refuted: contents.refuted.map(place),
        individuals: contents.individuals.map(one => ({ ...item(one), types: one.types.map(item), values: values(one.values) })),
        types: contents.types.map(one => ({ ...item(one), instanceOf: one.instanceOf.map(item), specializes: one.specializes.map(item), values: values(one.values) })),
        links: contents.links.map(link => ({ ...link, relation: place(link.relation), at: link.at && place(link.at) }))
    };
}

const canSave = (search: Search) => search.status !== 'stale' && search.status !== 'closed' && !!search.states[search.index]?.saveBeside;

function snapshot(search: Search): StateExplorationSnapshot {
    const { uri, source, ontologyUri, engine, where, vary, maximum, scope, coverage, status, notes, message, index, states } = search;
    const canNavigate = status !== 'searching' && status !== 'closed';
    return { previewUri: uri.toString(), sourceUri: source.toString(), ontologyUri, engine, where, vary, maximum,
        bounds: scope.bounds ?? [], ...coverage && { coverage }, notes, status, message, instance: states[index]?.value, canGoBack: canNavigate && index > 0,
        canGoNext: canNavigate && (index + 1 < states.length || status === 'ready'), canSave: canSave(search) };
}

export function registerStateExploration(context: vscode.ExtensionContext, client: LanguageClient, saveExampleState: SaveExampleState): StateExplorationApiV1 {
    const changed = new vscode.EventEmitter<vscode.Uri>();
    const changedSearch = new vscode.EventEmitter<StateExplorationSnapshot>();
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.tonto,*.axioms,tonto.json}');
    let run: Search | undefined, nextId = 0;
    const owns = (preview?: string) => run && preview === run.uri.toString() ? run : undefined;
    const active = (uri?: vscode.Uri) => (uri ?? vscode.window.activeTextEditor?.document.uri)?.toString();
    const publish = (search: Search) => {
        changed.fire(search.uri);
        changedSearch.fire(snapshot(search));
    };
    const finish = (search: Search, status: 'stale' | 'closed' | 'canceled', message: string) => {
        search.status = status;
        search.message = message;
        search.stop?.cancel();
        void client.sendNotification('tonto/closeExploration', { id: search.id });
        publish(search);
    };
    const edited = () => {
        if (!run || run.status === 'stale' || run.status === 'closed') return;
        finish(run, 'stale', 'The ontology or its axioms changed. Run Explore States again to use the new version.');
    };
    const closed = (tabs: readonly vscode.Tab[]) => {
        const search = run;
        const showsSearch = (tab: vscode.Tab) => tab.input instanceof vscode.TabInputText && owns(tab.input.uri.toString());
        if (search && tabs.some(showsSearch) && !vscode.window.tabGroups.all.some(group => group.tabs.some(showsSearch))) {
            run = undefined;
            finish(search, 'closed', 'The exploration was closed.');
        }
    };
    const provider: vscode.TextDocumentContentProvider = {
        onDidChange: changed.event,
        provideTextDocumentContent(uri) {
            const search = owns(uri.toString());
            if (!search) return '// This exploration has ended. Run Explore States again to start a new one.\n';
            const instance = search.states[search.index];
            const ending = comments([
                ...search.message ? [search.message] : [],
                ...search.engine === 'tonto' ? search.notes : []
            ]).join('\n');
            if (!instance) return (ending || '// Finding a state…') + '\n';
            // Status can change after an instance is selected, so it follows the text and cannot move its locations.
            return instance.previewText + (ending ? '\n' + ending + '\n' : '');
        }
    };

    async function ask(search: Search, request: ExploreStatesRequest | { id: number }): Promise<void> {
        const stop = search.stop = new vscode.CancellationTokenSource();
        search.status = 'searching';
        search.message = undefined;
        publish(search);
        let answer: ExploreStatesResult;
        try {
            answer = stop.token.isCancellationRequested ? { status: 'closed' } :
                await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
                    title: search.engine === 'tonto' ? 'Creating the next example state' : `Finding a Tonto state with ${search.label}`, cancellable: true },
                async (_, token) => {
                    const listener = token.onCancellationRequested(() => stop.cancel());
                    try { return await client.sendRequest<ExploreStatesResult>('tonto/exploreStates', request, stop.token); }
                    finally { listener.dispose(); }
                });
        } catch (error) {
            answer = { status: 'error', message: error instanceof Error ? error.message : String(error) };
        } finally {
            if (stop.token.isCancellationRequested) answer = { status: 'closed' };
            stop.dispose();
            search.stop = undefined;
        }
        if (run !== search || search.status !== 'searching') return;
        if (answer.status === 'state' || answer.status === 'end' || answer.status === 'paused') {
            search.maximum = answer.maximum;
            search.ontologyUri = answer.ontologyUri;
            search.notes = answer.notes;
            search.coverage = answer.coverage;
        }
        if (answer.status === 'state') {
            search.states.push(instanceOf(search, answer));
            search.index = search.states.length - 1;
            search.status = 'ready';
            publish(search);
            if ('source' in request && run === search) {
                await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(search.uri), { viewColumn: vscode.ViewColumn.Beside, preview: true });
            }
            return;
        }
        if (answer.status === 'closed') {
            finish(search, 'canceled', 'The search was stopped.');
            return;
        }
        if (answer.status === 'paused') {
            const { attempted, total } = answer.coverage;
            search.status = 'ready';
            search.message = `Tried ${attempted} of ${total} declarations. Choose Next Instance to continue.`;
            publish(search);
            if (!search.states.length && 'source' in request && run === search) {
                await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(search.uri), { viewColumn: vscode.ViewColumn.Beside, preview: true });
            }
            void vscode.window.showInformationMessage(search.message);
            return;
        }
        const coverage = answer.status === 'end' ? answer.coverage : undefined;
        const ending = coverage ? coverage.total ? [
            `Constructed ${search.states.length} of ${coverage.total} examples.`,
            ...coverage.skipped ? ['The preview lists the skipped declarations.'] : []
        ].join(' ') : 'This ontology has no classes or associations to explore.' : answer.status === 'end' ? [
            answer.notes.length || answer.skipped ? `${search.label} exhausted its search at scope ${answer.maximum}.` :
                `No ${search.states.length ? 'more ' : ''}instances within scope ${answer.maximum}.`,
            ...answer.skipped ? [`Tonto could not represent or validate ${answer.skipped} results.`] : [],
            ...answer.notes.length && !search.states.length ? answer.notes : []
        ].join(' ') : answer.status === 'error' ? answer.message : `The ${search.label} search timed out. Start a new search to try another scope or formula.`;
        search.status = answer.status === 'end' ? 'exhausted' : answer.status === 'error' ? 'failed' : 'timed-out';
        search.message = ending;
        publish(search);
        if (coverage && !search.states.length && 'source' in request) {
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(search.uri), { viewColumn: vscode.ViewColumn.Beside, preview: true });
        }
        if (search.status === 'failed') void vscode.window.showErrorMessage(ending);
        else void vscode.window.showInformationMessage(ending);
    }

    async function begin(source: vscode.Uri, { engine, label }: EngineChoice, where = '', scope: ExplorationScope = {}, vary: readonly string[] = []): Promise<void> {
        if (run) finish(run, 'closed', 'A new exploration has started.');
        const id = ++nextId, search: Search = { id, uri: vscode.Uri.from({ scheme: SCHEME, path: '/Explored State.state', query: String(id) }),
            source, engine, label, scope, where, vary, states: [], index: -1,
            notes: [], maximum: scope.maximum, status: 'searching' };
        run = search;
        await ask(search, { id, source: source.toString(), engine, where, vary, ...scope,
            jar: engine === 'alloy' ? vscode.workspace.getConfiguration('tonto.alloy').get<string>('jar')?.trim() : undefined,
            unsaved: unsavedAxioms() });
    }

    async function explore(input?: { source: string; where: string }): Promise<void> {
        const prefill = typeof input?.source === 'string' && typeof input.where === 'string' ? input : undefined;
        const previous = prefill ? undefined : owns(active()), source = prefill ? vscode.Uri.parse(prefill.source) : previous?.source;
        const document = source ? await vscode.workspace.openTextDocument(source) : vscode.window.activeTextEditor?.document;
        if (!document || document.uri.scheme !== 'file' || !['tonto', 'tonto-axioms'].includes(document.languageId)) {
            void vscode.window.showInformationMessage('Open an ontology or its axioms to explore states.');
            return;
        }
        // Tonto tours the declarations and takes no formula, so only a solver can continue with the one given.
        const engines = prefill?.where ? ENGINES.filter(({ engine }) => engine !== 'tonto') : ENGINES;
        const chosen = await vscode.window.showQuickPick(engines, { title: 'State exploration engine', ignoreFocusOut: true });
        if (!chosen) return;
        if (chosen.engine === 'tonto') return begin(document.uri, chosen);
        const { engine, label } = chosen, perType = engine === 'z3';
        const where = await vscode.window.showInputBox({ title: 'Find states where (2/4)', prompt: 'Enter a Tonto formula, or leave blank to explore any valid state.',
            value: prefill?.where ?? previous?.where, ignoreFocusOut: true });
        if (where === undefined) return;
        const formula = where.trim(), suggestion = perType ? null : await client.sendRequest<AlloyScopeSuggestion | null>('tonto/suggestAlloyScope', {
            source: document.uri.toString(), where: formula, unsaved: unsavedAxioms()
        }).catch(() => null);
        const recalled = previous?.where === formula ? previous?.scope.maximum : undefined;
        const total = perType ? previous?.maximum : recalled;
        const boundText = perType
            ? previous?.scope.bounds?.map(bound => `${bound.type}${bound.exact ? '=' : '<='}${bound.maximum}`) ?? [] : [];
        const scopeText = await vscode.window.showInputBox({
            title: `${label} scope (3/4)`, prompt: perType ? 'Enter a total or type bounds, such as 10, Person<=3, Loan=1. Leave blank for the suggested scope.'
                : alloyScopePrompt(suggestion), ignoreFocusOut: true,
            value: [...total !== undefined ? [String(total)] : [], ...boundText].join(', '),
            placeHolder: suggestion ? String(suggestion.maximum) : undefined,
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
        await begin(document.uri, chosen, formula, scope, vary.split(',').map(name => name.trim()).filter(Boolean));
    }

    async function next(preview?: string) {
        const search = owns(preview);
        if (!search || search.status === 'searching' || search.status === 'closed') return;
        if (search.index + 1 < search.states.length) { search.index++; publish(search); }
        else if (search.status === 'ready') await ask(search, { id: search.id });
        else if (search.message) void vscode.window.showInformationMessage(search.message);
    }
    function previous(preview?: string) {
        const search = owns(preview);
        if (search && search.status !== 'searching' && search.status !== 'closed' && search.index > 0) { search.index--; publish(search); }
    }
    async function saveAsTest(preview?: string) {
        const search = owns(preview), instance = search?.states[search.index];
        if (!search || !instance || search.status === 'stale' || search.status === 'closed') {
            void vscode.window.showInformationMessage(search?.message ?? 'There is no current instance to save.');
        } else if (!instance.saveBeside) {
            void vscode.window.showInformationMessage('Include these draft axioms in the ontology before saving an instance as a test.');
        } else if (instance.value.target) {
            await saveExampleState(search.source.toString(), instance.value.target.where, instance.value.text, () => run === search && canSave(search));
        } else {
            await saveStateTests(vscode.Uri.parse(instance.saveBeside), [instance.value.text]);
        }
    }

    context.subscriptions.push(changed, changedSearch, watcher, vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider),
        watcher.onDidCreate(edited), watcher.onDidChange(edited), watcher.onDidDelete(edited),
        vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
            if (contentChanges.length && document.uri.scheme === 'file' && /(?:\.(?:tonto|axioms)|\/tonto\.json)$/.test(document.uri.path)) edited();
        }),
        vscode.window.tabGroups.onDidChangeTabs(event => closed(event.closed)),
        vscode.window.tabGroups.onDidChangeTabGroups(event => closed(event.closed.flatMap(group => group.tabs))),
        vscode.commands.registerCommand('tonto.exploreStates', explore),
        vscode.commands.registerCommand('tonto.nextInstance', (uri?: vscode.Uri) => next(active(uri))),
        vscode.commands.registerCommand('tonto.previousInstance', (uri?: vscode.Uri) => previous(active(uri))),
        vscode.commands.registerCommand('tonto.saveExploredState', (uri?: vscode.Uri) => saveAsTest(active(uri))));
    return {
        version: 1, onDidChange: changedSearch.event,
        get(preview) {
            const search = preview === undefined ? run : owns(preview);
            return search && snapshot(search);
        },
        previous, next, saveAsTest,
        cancel(preview) {
            const search = owns(preview);
            if (search?.status === 'searching') finish(search, 'canceled', 'The search was stopped.');
        }
    };
}
