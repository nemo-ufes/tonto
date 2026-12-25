import type { LangiumDocument } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import { ontologyNamed, standaloneOntology, validateStandalone, type StandaloneRequest } from './lsp/standalone.js';
import { publicationWorkspace } from './publication/workspace.js';
import { tokenize } from './state/parse.js';
import type { Format } from './state/recovery.js';
import { selectionFor, type AxiomSelection, type AxiomSelections } from './state/selection.js';
import type { StateDiagnostic } from './state/syntax.js';

export interface StandaloneFinding extends StateDiagnostic {
    severity: 'error' | 'warning' | 'information' | 'hint';
    endLine: number;
    endColumn: number;
}

/** Whether a text without a file name is a document of axioms or a state. No ontology begins with either word. */
export function standaloneFormat(text: string): Format | undefined {
    const [first, name] = tokenize('', text);
    return (first.text === 'axioms' || first.text === 'state') && name ? first.text : undefined;
}

/**
 * Check documents of axioms and states by their URIs, as an editor does while
 * they are open. Axioms that are listed together are read together, whichever
 * of them is asked about. A state is not evaluated, since one that breaks an
 * invariant can be the point of an example.
 */
export async function checkStandaloneDocuments(shared: LangiumSharedServices, sources: readonly string[], selections: AxiomSelections,
    read: (source: string) => string): Promise<{ findings: StandaloneFinding[]; texts: Map<string, string> }> {
    const texts = new Map<string, string>(), requests: StandaloneRequest[] = [], seen = new Set<AxiomSelection>();
    const load = (source: string) => {
        if (!texts.has(source)) texts.set(source, read(source));
        return { source, text: texts.get(source)! };
    };
    for (const source of sources) {
        const document = load(source), selection = selectionFor(selections, source, standaloneOntology(document.text));
        const axioms = selection?.files.map(load) ?? [];
        if (source.endsWith('.state')) requests.push({ document, axioms });
        else if (!selection) requests.push({ document });
        else if (!seen.has(selection)) {
            seen.add(selection);
            requests.push({ document: axioms[0], ontology: selection.ontology, axioms });
        }
    }
    const workspace = publicationWorkspace(shared), needed = new Set<LangiumDocument>();
    for (const { document, ontology = standaloneOntology(document.text) } of requests) {
        const unit = ontology === undefined ? undefined : ontologyNamed(workspace, ontology, document.source).unit;
        if (unit) for (const one of workspace.selected([unit.root!]).documents) needed.add(one);
    }
    // What an ontology says of itself decides whether its axioms can be read.
    if (needed.size) await shared.workspace.DocumentBuilder.build([...needed], { validation: true });
    const found = new Map<string, StandaloneFinding>();
    for (const request of requests) {
        const { diagnostics, warnings = [], information = [], hints = [] } = await validateStandalone(workspace, request);
        for (const [severity, all] of [['error', diagnostics], ['warning', warnings], ['information', information], ['hint', hints]] as const) {
            for (const d of all) found.set(JSON.stringify([d.source, d.line, d.column, d.code, d.message]), { ...d, severity, ...endOf(d, texts.get(d.source)) });
        }
    }
    return { findings: [...found.values()], texts };
}

function endOf({ line, column }: StateDiagnostic, text = ''): { endLine: number; endColumn: number } {
    const token = tokenize('', text).find(t => t.line === line && t.column === column);
    return { endLine: line, endColumn: column + (token?.text.length || 1) };
}
