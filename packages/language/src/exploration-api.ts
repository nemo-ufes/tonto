import type { ExampleStateTarget } from './lsp/example-state.js';
import type { ExampleCoverage, ExplorationEngine } from './lsp/explore-states.js';
import type { StateContents } from './state-contents.js';
import type { TypeBound } from './state/exploration.js';

export type ExplorationStatus = 'searching' | 'ready' | 'exhausted' | 'timed-out' | 'canceled' | 'stale' | 'failed' | 'closed';

export interface ExploredStateInstance {
    readonly number: number;
    /** The .state text as it is saved. Locations in contents refer to the preview, which also has a heading. */
    readonly text: string;
    readonly contents: StateContents;
    /** The declaration witnessed by a Tonto example. */
    readonly target?: ExampleStateTarget;
}

/** A read-only snapshot of one search. URIs use the spelling VS Code's Uri.toString() returns. */
export interface StateExplorationSnapshot {
    readonly previewUri: string;
    readonly sourceUri: string;
    /** The ontology file, once resolved by the language server. The source can instead be a package or an axiom file. */
    readonly ontologyUri?: string;
    readonly engine: ExplorationEngine;
    readonly where: string;
    readonly vary: readonly string[];
    readonly maximum?: number;
    readonly bounds: readonly TypeBound[];
    readonly coverage?: ExampleCoverage;
    readonly notes: readonly string[];
    readonly status: ExplorationStatus;
    readonly message?: string;
    /** The selected result, which stays visible while a search runs or after it ends. */
    readonly instance?: ExploredStateInstance;
    readonly canGoBack: boolean;
    readonly canGoNext: boolean;
    readonly canSave: boolean;
}

/** Returned by the activation of the nemo-ufes.tonto-vscode extension. */
export interface TontoExtensionApi {
    readonly stateExploration: StateExplorationApiV1;
}

export interface StateExplorationApiV1 {
    readonly version: 1;
    /** Read the active search, or the search for this specific preview. */
    get(previewUri?: string): StateExplorationSnapshot | undefined;
    /** Receives snapshots keyed by preview URI, including a final closed snapshot. */
    onDidChange(listener: (snapshot: StateExplorationSnapshot) => void): { dispose(): void };
    previous(previewUri: string): void;
    next(previewUri: string): Promise<void>;
    saveAsTest(previewUri: string): Promise<void>;
    cancel(previewUri: string): void;
}
