import type { LangiumDocument } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import { ontologyNamed, standaloneOntology, validateStandalone, type StandaloneRequest } from './lsp/standalone.js';
import { publicationWorkspace } from './publication/workspace.js';
import type { AxiomDocument, StateResult } from './state/evaluate.js';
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
 * of them is asked about. A state is evaluated only if it says what it
 * expects, since one that breaks an invariant can be the point of an example.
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
    return { findings: (await answer(shared, requests, texts)).findings, texts };
}

export interface StandaloneAnswer {
    findings: StandaloneFinding[];
    answers: StateResult['answers'];
    /** The violations that a state says it is an example of. */
    expected: StandaloneFinding[];
    /** How many formulas a state expects to hold, once each of them does. */
    tested: number;
    /** The axioms that were read because an imported ontology has them. */
    imported: string[];
}

/** Evaluate one state with some axioms, and answer queries about it if nothing is wrong. */
export async function evaluateStandaloneState(shared: LangiumSharedServices, state: AxiomDocument, axioms: AxiomDocument[],
    queries: readonly string[]): Promise<StandaloneAnswer> {
    const texts = new Map([state, ...axioms].map(({ source, text }) => [source, text]));
    for (const [i, query] of queries.entries()) texts.set(`query ${i + 1}`, query);
    return answer(shared, [{ document: state, axioms, evaluate: true, queries }], texts);
}

async function answer(shared: LangiumSharedServices, requests: readonly StandaloneRequest[], texts: ReadonlyMap<string, string>): Promise<StandaloneAnswer> {
    const workspace = publicationWorkspace(shared), needed = new Set<LangiumDocument>();
    for (const { document, ontology = standaloneOntology(document.text) } of requests) {
        const unit = ontology === undefined ? undefined : ontologyNamed(workspace, ontology, document.source).unit;
        if (unit) for (const one of workspace.selected([unit.root!]).documents) needed.add(one);
    }
    // What an ontology says of itself decides whether its axioms can be read.
    if (needed.size) await shared.workspace.DocumentBuilder.build([...needed], { validation: true });
    const found = new Map<string, StandaloneFinding>(), answered: StateResult['answers'] = [], violated: StandaloneFinding[] = [];
    const brought = new Set<string>();
    let holding = 0;
    for (const request of requests) {
        const { diagnostics, warnings = [], information = [], hints = [], answers, expected = [], tested = 0, imported = [] } = await validateStandalone(workspace, request);
        answered.push(...answers);
        for (const source of imported) brought.add(source);
        violated.push(...expected.map((d): StandaloneFinding => ({ ...d, severity: 'information', ...endOf(d, texts.get(d.source)) })));
        holding += tested;
        for (const [severity, all] of [['error', diagnostics], ['warning', warnings], ['information', information], ['hint', hints]] as const) {
            for (const d of all) found.set(JSON.stringify([d.source, d.line, d.column, d.code, d.message]), { ...d, severity, ...endOf(d, texts.get(d.source)) });
        }
    }
    return { findings: [...found.values()], answers: answered, expected: violated, tested: holding, imported: [...brought] };
}

function endOf({ line, column }: StateDiagnostic, text = ''): { endLine: number; endColumn: number } {
    const token = tokenize('', text).find(t => t.line === line && t.column === column);
    return { endLine: line, endColumn: column + (token?.text.length || 1) };
}
