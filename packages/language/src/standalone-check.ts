import type { LangiumSharedServices } from 'langium/lsp';
import { DocumentState, URI, type LangiumDocument } from 'langium';
import { ontologyNamed, standaloneOntology, target, validateStandalone, type StandaloneRequest } from './lsp/standalone.js';
import { UnsupportedProofScope } from './proof-scope.js';
import { publicationWorkspace } from './publication/workspace.js';
import { resolveAxioms, type AxiomDocument, type Further, type Independent, type Refuted, type Settling, type StateResult } from './state/evaluate.js';
import type { Unsaved } from './state/imports.js';
import { linkedVocabulary } from './state/link.js';
import { enumerate } from './state/notices.js';
import { tokenize } from './state/parse.js';
import { statements, type Format } from './state/recovery.js';
import { selectionFor, type AxiomSelection, type AxiomSelections } from './state/selection.js';
import { calledIn, placed, statesOf, type StateDocument } from './state/states.js';
import { StateError, type StateDiagnostic, type Token } from './state/syntax.js';
import type { Theory } from './state/theory.js';
import type { EvaluationBudget } from './state/work.js';
import { translate, type TranslationName } from './translations.js';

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

/** Where a statement of a document is known to be, and what it says without its comments and its layout within a line. */
export interface Stated { line: number; column: number; said: string }

/** A definition is known by the name in its head, which its first word and a colon precede. */
const known = (tokens: readonly Token[], from: number): Token => tokens[from].text === 'definition' && tokens[from + 1]?.text === ':' ? tokens[from + 2] ?? tokens[from] : tokens[from];

const stated = (tokens: readonly Token[], { from, to }: { from: number; to: number }): Stated => ({
    line: known(tokens, from).line, column: known(tokens, from).column,
    // The last token is the end of the text.
    said: tokens.slice(from, to).filter(token => token.text).reduce((text, token, i, all) => `${text}${!i ? '' : all[i - 1].line === token.line ? ' ' : '\n'}${token.text}`, '')
});

/** What a prover is asked about: a conjecture, or that the axioms leave something open. */
export interface StatedClaim extends Stated { kind: 'conjecture' | 'independence' }

/** Where a document of axioms states its conjectures and independence claims, also one with an error elsewhere. */
export function claimsIn(text: string): StatedClaim[] {
    const tokens = tokenize('', text), word = (i: number) => tokens[i]?.text;
    return statements('axioms', tokens).found.flatMap(one => {
        const kind = word(one.from), isClaim = kind === 'conjecture' || kind === 'independence';
        return isClaim && [word(one.from + 1), word(one.from + 2)].includes(':') ? [{ ...stated(tokens, one), kind }] : [];
    });
}

/** How many claims no check settles. A state can refute a conjecture, and shows only one side of an independence claim. */
export interface Unproved { unprovedConjectures: number; unprovedIndependences: number }

export function unprovedIn(texts: Iterable<string>): Unproved {
    const kinds = [...texts].flatMap(claimsIn).map(claim => claim.kind), count = (kind: StatedClaim['kind']) => kinds.filter(one => one === kind).length;
    return { unprovedConjectures: count('conjecture'), unprovedIndependences: count('independence') };
}

/** The text of the statement that is known to be somewhere, as its author wrote it, or nothing if none does. */
export function statementAt(text: string, { line, column }: { line: number; column: number }): string {
    const tokens = tokenize('', text), one = statements('axioms', tokens).found.find(({ from }) => known(tokens, from).line === line && known(tokens, from).column === column);
    if (!one) return '';
    const last = tokens.slice(one.from, one.to).filter(token => token.text).at(-1);
    return !last ? '' : text.slice(tokens[one.from].offset, last.offset + last.text.length);
}

/** Where a document of axioms has one that states can show by examples: an invariant, or the definition of a type, a relation or an attribute. */
export function axiomsIn(text: string): Stated[] {
    const tokens = tokenize('', text), word = (i: number) => tokens[i]?.text, { found } = statements('axioms', tokens);
    const isAxiom = (from: number): boolean => {
        const first = word(from)!, next = word(from + 1) ?? '';
        return first === 'definition' && next === ':' || first === 'invariant' && [next, word(from + 2)].includes(':');
    };
    return found.filter(({ from }) => isAxiom(from)).map(one => stated(tokens, one));
}

/** No check settles a claim, and one that reports nothing could be taken for a proof. Without any, there is nothing to say. */
export const unprovedText = ({ unprovedConjectures, unprovedIndependences }: Unproved): string => {
    const all = ([[unprovedConjectures, 'conjecture'], [unprovedIndependences, 'independence claim']] as const).flatMap(([count, name]) => count ? [`${count} ${name}${count > 1 ? 's' : ''}`] : []);
    return all.length ? `${all.join(' and ')}, not checked by a prover` : '';
};

/**
 * Check documents of axioms and states by their URIs, as an editor does while
 * they are open. Axioms that are listed together are read together, whichever
 * of them is asked about. Each state is evaluated. What it violates is an
 * error, unless it says that it does. A conjecture that some of them refute gets a
 * warning of its own, since whoever wrote it need not look at the states.
 */
export async function checkStandaloneDocuments(shared: LangiumSharedServices, sources: readonly string[], selections: AxiomSelections,
    read: (source: string) => string): Promise<{ findings: StandaloneFinding[]; texts: Map<string, string> }> {
    const texts = new Map<string, string>(), requests: StandaloneRequest[] = [], seen = new Set<AxiomSelection>();
    const load = (source: string) => {
        if (!texts.has(source)) texts.set(source, read(source));
        return { source, text: texts.get(source)! };
    };
    for (const source of sources) {
        const document = load(source), listed = (ontology?: string) => selectionFor(selections, source, ontology);
        if (source.endsWith('.state')) {
            requests.push(...statesOf(document).map(state => ({ document: state, axioms: listed(state.ontology)?.files.map(load) ?? [] })));
            continue;
        }
        const selection = listed(standaloneOntology(document.text)), axioms = selection?.files.map(load) ?? [];
        if (!selection) requests.push({ document });
        else if (!seen.has(selection)) {
            seen.add(selection);
            requests.push({ document: axioms[0], ontology: selection.ontology, axioms });
        }
    }
    const { findings, counterexamples } = await answer(shared, requests, texts), asked = new Set(requests.flatMap(({ document, axioms = [] }) => document.source.endsWith('.state') ? [] : [document, ...axioms]).map(d => d.source));
    const own = [...counterexamples.values()].filter(({ conjecture, states }) => asked.has(conjecture.source) && !states.some(state => state.isExpected));
    return { findings: [...findings, ...own.map(({ conjecture: { source, line, column, name }, states }): StandaloneFinding => {
        const d = { source, line, column, code: 'conjecture-refuted', message: refutation(name, states.map(state => state.called)) };
        return { ...d, severity: 'warning', ...endOf(d, texts.get(source)) };
    })], texts };
}

const nameOf = (source: string) => decodeURIComponent(URI.parse(source).path.split('/').at(-1)!);

/** What to say at a conjecture that is false in some states. */
export function refutation(name: string, states: readonly string[]): string {
    const all = states.length > 4 ? [...states.slice(0, 3), `${states.length - 3} other states`] : states, [satisfies, one] = all.length > 1 ? ['satisfy', 'one of those states'] : ['satisfies', 'that state'];
    return `${name} is false in ${enumerate(all)}, which ${satisfies} the axioms, so it does not follow from them. Correct it, or add the axiom that is missing. If ${one} is meant to show this, write "expect violation of" there.`;
}

export interface StandaloneAnswer {
    findings: StandaloneFinding[];
    answers: StateResult['answers'];
    /** The violations that a state says it is an example of. */
    expected: StandaloneFinding[];
    /** How many formulas a state expects to hold and conjectures to be refuted, once each of them is. */
    tested: number;
    /** What the formula of each independence claim is in the state. */
    independences: readonly Independent[];
    /** The conjectures that are false in the state. */
    refuted: readonly Refuted[];
    /** The axioms that were read because an imported ontology has them. */
    imported: string[];
    /** Whether the time was up before all of this was known. */
    isIncomplete?: true;
}

/** Evaluate one state with some axioms, and answer queries about it if nothing is wrong. */
export async function evaluateStandaloneState(shared: LangiumSharedServices, given: AxiomDocument | StateDocument, axioms: AxiomDocument[],
    queries: readonly string[], unsaved: Unsaved = new Map(), budget?: EvaluationBudget, settling?: Settling, unsaid?: string[]): Promise<StandaloneAnswer> {
    const state = 'problems' in given ? given : statesOf(given)[0], texts = new Map([{ ...state, text: placed(state) }, ...axioms].map(({ source, text }) => [source, text]));
    for (const [i, query] of queries.entries()) texts.set(`query ${i + 1}`, query);
    return answer(shared, [{ document: state, axioms, evaluate: true, queries, unsaved: [...unsaved].map(([source, text]) => ({ source, text })) }], texts, budget, settling, unsaid);
}

export interface StandaloneTranslation {
    findings: StandaloneFinding[];
    /** Absent if something in the ontology, the axioms or the state is wrong. */
    text?: string;
    ontology?: string;
}

/**
 * Translate one ontology with its axioms, or one state of it. The caller
 * names the ontology file, or the state whose header names the ontology.
 */
export async function translateStandalone(shared: LangiumSharedServices, format: TranslationName, subject: { root: LangiumDocument } | { state: StateDocument },
    axioms: readonly AxiomDocument[], queries: readonly string[], file: string): Promise<StandaloneTranslation> {
    const workspace = publicationWorkspace(shared), state = 'state' in subject ? subject.state : undefined;
    const texts = new Map([...state ? [{ ...state, text: placed(state) }] : [], ...axioms].map(({ source, text }) => [source, text]));
    for (const [i, query] of queries.entries()) texts.set(`query ${i + 1}`, query);
    let ontology = '';
    const located = (severity: StandaloneFinding['severity']) => (d: StateDiagnostic): StandaloneFinding => {
        const source = d.source === 'ontology' ? ontology : d.source === 'state' ? state!.source : d.source;
        return { ...d, source, severity, ...endOf(d, texts.get(source)) };
    };
    if (state?.problems.length) return { findings: state.problems.map(located('error')) };
    if (state?.ontology && !state.isStandalone) throw new UnsupportedProofScope('history');
    try {
        const root = 'root' in subject ? subject.root : target(workspace, { document: subject.state }).root!;
        ontology = root.uri.toString();
        await shared.workspace.DocumentBuilder.build(workspace.selected([root]).documents, { validation: true });
        const text = root.textDocument.getText(), request = { ontology: text, ontologyPath: root.uri.fsPath, axioms };
        const { found, theory } = await resolveAxioms(state ? { ...request, state: state.text, bases: state.bases, queries } : { ...request, queries }, linkedVocabulary(workspace, root));
        if (!theory) return { findings: found.diagnostics.map(located('error')) };
        const listed = [...[ontology, ...axioms.map(a => a.source)].map(nameOf), ...state ? [calledIn(state, nameOf(state.source))] : []];
        const { text: translated, warnings, information } = translate(theory, format, file, listed.join(', '));
        return { findings: [...warnings.map(located('warning')), ...information.map(located('information'))], text: translated, ontology: theory.name };
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        return { findings: [error.diagnostic].map(located('error')) };
    }
}

/** The axioms of an ontology whose documents have been built, with questions about it. */
export async function theoryOf(shared: LangiumSharedServices, root: LangiumDocument, axioms: readonly AxiomDocument[], queries: readonly string[] = [],
    unsaved?: Unsaved, further?: Further): Promise<{ theory?: Theory; findings: StandaloneFinding[] }> {
    const ontology = root.uri.toString(), text = root.textDocument.getText(), texts = new Map([[ontology, text], ...axioms.map(({ source, text }) => [source, text] as const),
        ...queries.map((query, i) => [`query ${i + 1}`, query] as const)]);
    const located = (d: StateDiagnostic): StandaloneFinding => {
        const source = d.source === 'ontology' ? ontology : d.source;
        return { ...d, source, severity: 'error', ...endOf(d, texts.get(source)) };
    };
    try {
        const { found, theory } = await resolveAxioms({ ontology: text, ontologyPath: root.uri.fsPath, axioms: [...axioms], queries, unsaved }, linkedVocabulary(publicationWorkspace(shared), root), further);
        return { theory, findings: found.diagnostics.map(located) };
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        return { findings: [located(error.diagnostic)] };
    }
}

/** Whether the axioms hold where there is nothing but the individuals that they name. If so, they do not contradict each other. */
export async function admitsNothing(shared: LangiumSharedServices, root: LangiumDocument, name: string, axioms: AxiomDocument[], unsaved?: Unsaved): Promise<boolean> {
    const source = root.uri.toString().replace(/[^/]*$/, 'Nothing.state');
    return !(await evaluateStandaloneState(shared, { source, text: `state Nothing of ${name} {}` }, axioms, [], unsaved)).findings.some(d => d.severity === 'error');
}

/** A conjecture with the states in which it is false. */
interface Refutations { conjecture: Refuted; states: readonly { called: string; isExpected: boolean }[] }

async function answer(shared: LangiumSharedServices, requests: readonly StandaloneRequest[], texts: ReadonlyMap<string, string>, budget?: EvaluationBudget, settling?: Settling, unsaid?: string[]): Promise<StandaloneAnswer & { counterexamples: Map<string, Refutations> }> {
    const workspace = publicationWorkspace(shared), needed = new Set<LangiumDocument>();
    for (const { document, ontology = document.ontology ?? standaloneOntology(document.text) } of requests) {
        const unit = ontology === undefined ? undefined : ontologyNamed(workspace, ontology, document.source).unit;
        if (unit) for (const one of workspace.selected([unit.root!]).documents) needed.add(one);
    }
    // What an ontology says of itself decides whether its axioms can be read. In a language server that is known already, and it announces every build.
    const unread = [...needed].filter(d => d.state < DocumentState.Validated);
    if (unread.length) await shared.workspace.DocumentBuilder.build(unread, { validation: true });
    const found = new Map<string, StandaloneFinding>(), answered: StateResult['answers'] = [], violated: StandaloneFinding[] = [], independences: Independent[] = [], refuted: Refuted[] = [];
    const brought = new Set<string>(), counterexamples = new Map<string, Refutations>();
    let holding = 0, isIncomplete = false;
    for (const request of requests) {
        const { incomplete, diagnostics, warnings = [], information = [], hints = [], answers, expected = [], tested = 0, independences: open = [], refuted: wrong = [], imported = [] } = await validateStandalone(workspace, request, budget, settling, unsaid);
        isIncomplete ||= incomplete !== undefined;
        answered.push(...answers);
        independences.push(...open);
        refuted.push(...wrong);
        for (const conjecture of wrong) {
            const key = JSON.stringify([conjecture.source, conjecture.line, conjecture.column]), { states } = counterexamples.get(key) ?? { states: [] };
            counterexamples.set(key, { conjecture, states: [...states, { called: calledIn(request.document, nameOf(request.document.source)), isExpected: !!conjecture.isExpected }] });
        }
        for (const source of imported) brought.add(source);
        violated.push(...expected.map((d): StandaloneFinding => ({ ...d, severity: 'information', ...endOf(d, texts.get(d.source)) })));
        holding += tested;
        for (const [severity, all] of [['error', diagnostics], ['warning', warnings], ['information', information], ['hint', hints]] as const) {
            for (const d of all) {
                const key = JSON.stringify([d.source, d.line, d.column, d.code, d.message]);
                // What is wrong with a state is found again in each one that starts from it, where nothing can repair it.
                if (!found.get(key)?.repairs) found.set(key, { ...d, severity, ...endOf(d, texts.get(d.source)) });
            }
        }
    }
    return { findings: [...found.values()], answers: answered, expected: violated, tested: holding, independences, refuted, counterexamples, imported: [...brought], ...isIncomplete && { isIncomplete } };
}

export function endOf({ line, column }: StateDiagnostic, text = ''): { endLine: number; endColumn: number } {
    const token = tokenize('', text).find(t => t.line === line && t.column === column);
    return { endLine: line, endColumn: column + (token?.text.length || 1) };
}
