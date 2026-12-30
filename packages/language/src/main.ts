import { startLanguageServer } from 'langium/lsp';
import { NodeFileSystem } from 'langium/node';
import { createConnection, LSPErrorCodes, ProposedFeatures, ResponseError } from 'vscode-languageserver/node';
import { createTontoServices } from './tonto-module.js';
import { axiomsAbout } from './lsp/stated-axioms.js';
import type { TontoHoverProvider } from './lsp/tonto-hover-provider.js';
import { publicationWorkspace } from './publication/workspace.js';
import { DocumentState, URI } from 'langium';
import { authoredOntologies, newPackageEdit } from './lsp/ontology-actions.js';
import { standaloneSymbols } from './lsp/standalone-completion.js';
import { validateStandalone, type StandaloneRequest } from './lsp/standalone.js';
import { reasoningCapabilities } from './reasoning.js';
import { ProofMemory } from './proof-memory.js';
import type { AxiomDocument } from './state/evaluate.js';
import { setCompanionBuffers } from './lsp/axiom-references.js';
import { readSelections } from './state/selection.js';
import { standaloneProof, type ProofWaits, type StandaloneProofRequest } from './lsp/standalone-proof.js';
import { StateExploration, type ExplorationGoal, type ExploreStatesRequest } from './lsp/explore-states.js';
import { exampleState, exampleStateTargets, type ExampleStateRequest, type ExampleStateTargetsRequest } from './lsp/example-state.js';
import { standaloneHover } from './lsp/standalone-hover.js';
import { movedAxiom } from './lsp/move-axiom.js';
import { spareInvariants, type SpareInvariantsRequest } from './lsp/spare-invariants.js';
import { axiomHighlights, standaloneMeaning, standaloneReferences, standaloneRename, standaloneRenameRange, type StandaloneName } from './lsp/standalone-names.js';

const connection = createConnection(ProposedFeatures.all);

const { shared, Tonto } = createTontoServices({ connection, ...NodeFileSystem });
(Tonto.lsp.HoverProvider as TontoHoverProvider).axiomsAbout = (document, nodes) => axiomsAbout(shared, document, nodes);

connection.onRequest('tonto/fetch', async (params: { paths: string[]; refresh?: boolean; publication?: boolean }) => {
    let result: { retrieved: string[]; cached: string[] } | undefined;
    await shared.workspace.WorkspaceLock.write(async () => {
        const folders = shared.workspace.WorkspaceManager.workspaceFolders ?? [];
        const roots = folders.map(folder => URI.parse(folder.uri).fsPath);
        const publication = publicationWorkspace(shared);
        publication.configure(roots, { publication: params.publication });
        try { result = await publication.fetch(params.paths, params.refresh); }
        finally {
            publication.configure(roots, { publication: false });
            await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
        }
    });
    return result;
});

connection.onRequest('tonto/reloadPublication', async () => {
    await shared.workspace.WorkspaceLock.write(async () => {
        await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
    });
});

connection.onRequest('tonto/cachedSource', (params: { uri: string }) => shared.workspace.WorkspaceLock.read(() => {
    const source = shared.workspace.LangiumDocuments.getDocument(URI.parse(params.uri));
    if (!source || !/^https?:/.test(params.uri)) throw new Error('This remote source is not loaded in the offline cache.');
    return source.textDocument.getText();
}));

// The ontologies a package can be added to, for the editor's New Package... command.
connection.onRequest('tonto/ontologies', () => shared.workspace.WorkspaceLock.read(() =>
    authoredOntologies(publicationWorkspace(shared))));

// The edit New Package... applies: the package file and its bundle entry, the
// ontology split first when it is one file. The editor applies it, so it can be undone.
connection.onRequest('tonto/newPackage', (params: { ontology: string; name: string; folder: string }) =>
    shared.workspace.WorkspaceLock.read(() => {
        const documents = shared.workspace.LangiumDocuments;
        const document = documents.getDocument(URI.parse(params.ontology));
        if (!document) return { problem: 'That ontology file is not loaded.' };
        return newPackageEdit(document, params.name, params.folder, publicationWorkspace(shared), uri => documents.hasDocument(uri));
    }));

// The standalone grammars share the linked ontology, but have no place
// in the structural index, even temporarily while an editor is typing.
connection.onRequest('tonto/standalone', (request: StandaloneRequest, token) =>
    shared.workspace.WorkspaceLock.read(() => validateStandalone(publicationWorkspace(shared), request, {
        milliseconds: request.evaluate ? 5000 : 100, canceled: () => token.isCancellationRequested
    })));
connection.onRequest('tonto/standaloneSymbols', (request: StandaloneRequest & { offset: number }) =>
    shared.workspace.WorkspaceLock.read(() => standaloneSymbols(publicationWorkspace(shared), request)));
// The axioms that are checked together. An editor supplies unsaved axiom files.
connection.onRequest('tonto/axiomSelections', ({ unsaved }: { unsaved: AxiomDocument[] }) => shared.workspace.WorkspaceLock.read(() => {
    const workspace = publicationWorkspace(shared), buffers = new Map(unsaved.map(d => [d.source, d.text]));
    setCompanionBuffers(workspace, buffers);
    return readSelections(workspace, buffers);
}));
/** An editor without a place to keep them has lost no answer that it shows. */
function keepProofs(): void {
    try {
        proofs.save();
    } catch (error) {
        connection.console.warn(`Reasoning results could not be saved: ${error instanceof Error ? error.message : String(error)}`);
    }
}

// What a prover said outlasts the server if the editor names a file for it.
let proofs = new ProofMemory();
shared.lsp.LanguageServer.onInitialize(({ initializationOptions }) => {
    const file = (initializationOptions as { proofs?: string } | undefined)?.proofs;
    if (file) proofs = new ProofMemory(file);
});
connection.onRequest('tonto/reasoningCapabilities', () => reasoningCapabilities());
connection.onRequest('tonto/standaloneProof', async (request: StandaloneProofRequest, token) => {
    // An editor cancels when a text that was read changes, and the prover then has to stop.
    const stop = new AbortController(), listener = token.onCancellationRequested(() => stop.abort());
    try {
        const { run } = request, waits = (isWaiting: boolean) => { void connection.sendNotification('tonto/proofWaits', { run: run!, isWaiting } satisfies ProofWaits); };
        const answered = () => {
            if (!stop.signal.aborted) void connection.sendNotification('tonto/proofAnswered', { run });
        };
        return await standaloneProof(shared, request, proofs, stop.signal, run === undefined ? {} : {
            waits, ...!request.at && !request.examples && !request.isRecall && { answered }
        });
    } catch (error) {
        if (!stop.signal.aborted) throw error;
        return new ResponseError(LSPErrorCodes.RequestCancelled, 'The proof was stopped.');
    } finally {
        listener.dispose();
        // Also what was found before it was stopped.
        if (!request.isRecall) keepProofs();
    }
});
connection.onRequest('tonto/spareInvariants', (request: SpareInvariantsRequest) =>
    shared.workspace.WorkspaceLock.read(() => spareInvariants(shared, request)));
const exploration = new StateExploration(shared);
connection.onRequest('tonto/suggestAlloyScope', (request: ExplorationGoal, token) =>
    exploration.suggestAlloyScope(request, () => token.isCancellationRequested));
connection.onRequest('tonto/exploreStates', async (request: ExploreStatesRequest | { id: number }, token) => {
    const stop = new AbortController(), listener = token.onCancellationRequested(() => stop.abort());
    if (token.isCancellationRequested) stop.abort();
    try {
        return await ('source' in request ? exploration.start(request, stop.signal) : exploration.next(request.id, stop.signal));
    } finally {
        listener.dispose();
    }
});
connection.onNotification('tonto/closeExploration', ({ id }: { id: number }) => exploration.close(id));
connection.onShutdown(() => exploration.close());
connection.onRequest('tonto/exampleStateTargets', (request: ExampleStateTargetsRequest) =>
    shared.workspace.WorkspaceLock.read(() => exampleStateTargets(shared, request)));
connection.onRequest('tonto/exampleState', (request: ExampleStateRequest, token) =>
    shared.workspace.WorkspaceLock.read(() => exampleState(shared, request, () => token.isCancellationRequested)));
connection.onRequest('tonto/movedAxiom', (request: StandaloneName) =>
    shared.workspace.WorkspaceLock.read(() => movedAxiom(shared, request)));
connection.onRequest('tonto/standaloneHover', (request: StandaloneName) =>
    shared.workspace.WorkspaceLock.read(() => standaloneHover(shared, request)));
connection.onRequest('tonto/axiomHighlights', (request: StandaloneName) =>
    shared.workspace.WorkspaceLock.read(() => axiomHighlights(shared, request)));
connection.onRequest('tonto/standaloneMeaning', (request: StandaloneName) =>
    shared.workspace.WorkspaceLock.read(() => standaloneMeaning(shared, request)));
connection.onRequest('tonto/standaloneReferences', (request: StandaloneName & { includeDeclaration?: boolean }) =>
    shared.workspace.WorkspaceLock.read(() => standaloneReferences(shared, request)));
connection.onRequest('tonto/standaloneRenameRange', (request: StandaloneName) =>
    shared.workspace.WorkspaceLock.read(() => standaloneRenameRange(shared, request)));
connection.onRequest('tonto/standaloneRename', (request: StandaloneName & { newName: string }) =>
    shared.workspace.WorkspaceLock.read(() => standaloneRename(shared, request)));
shared.workspace.DocumentBuilder.onBuildPhase(DocumentState.Validated, () => {
    void connection.sendNotification('tonto/structureChanged');
});

startLanguageServer(shared);
