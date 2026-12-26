import { readFileSync } from 'node:fs';
import { URI } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import { TextDocument } from 'vscode-languageserver-textdocument';
import * as ast from '../generated-axioms/ast.js';
import { publicationWorkspace } from '../publication/workspace.js';
import { checkStandaloneDocuments } from '../standalone-check.js';
import type { AxiomDocument } from '../state/evaluate.js';
import { pageOf } from '../state/parse.js';
import { asConjecture, spared } from '../state/redundancy.js';
import { repair, statementAt } from '../state/repairs.js';
import { readSelections } from '../state/selection.js';
import type { Repair } from '../state/syntax.js';

export interface SpareInvariantsRequest {
    /** Where invariants begin that follow from the others, and still do if all of these go. */
    places: { source: string; line: number; column: number }[];
    /** Every document of axioms and every state, as an editor has it. */
    documents: AxiomDocument[];
}

/**
 * What can be done with invariants that a prover found redundant. As a
 * conjecture, one still says what it says and is tested by each state, and
 * constrains nothing. Neither change is offered if a check finds a new error
 * after it, as in a state that expects a violation of what is gone, or where only the
 * invariant shows a check, which proves nothing, that a definition leaves nothing out.
 */
export async function spareInvariants(shared: LangiumSharedServices, { places, documents }: SpareInvariantsRequest): Promise<Repair[]> {
    const texts = new Map(documents.map(({ source, text }) => [source, text])), read = (source: string) => texts.get(source) ?? readFileSync(URI.parse(source).fsPath, 'utf8');
    const pages = new Map([...new Set(places.map(p => p.source))].map(source => [source, pageOf(source, read(source), 'axioms')]));
    const found = places.flatMap(at => {
        const page = pages.get(at.source)!, node = statementAt(page, at);
        return node ? [{ page, node }] : [];
    });
    if (!found.length || found.length < places.length) return [];
    const invariants = found.filter(({ node }) => ast.isInvariant(node)), all = (count: number) => `${count} redundant invariants`;
    const offered = found.length === 1 ? spared(found[0].page, found[0].node) : [
        ...invariants.length > 1 ? [repair(`Turn ${all(invariants.length)} into conjectures`, invariants.flatMap(({ page, node }) => ast.isInvariant(node) ? [asConjecture(page, node)] : []))] : [],
        repair(`Remove ${all(found.length)}`, found.map(({ page, node }) => page.without(node)))
    ];
    // A state quotes one that has no name.
    const names = found.flatMap(({ node }) => ast.isInvariant(node) && node.name ? [node.name] : []), isNamed = names.length === found.length;
    const sources = [...pages.keys(), ...documents.filter(({ source, text }) => source.endsWith('.state') && /\bviolation\b/.test(text) && (!isNamed || names.some(name => text.includes(name)))).map(d => d.source)];
    const selections = readSelections(publicationWorkspace(shared), texts), errorsOf = async (changed: ReadonlyMap<string, string> = new Map()) =>
        (await checkStandaloneDocuments(shared, sources, selections, source => changed.get(source) ?? read(source))).findings.filter(f => f.severity === 'error')
            // Lines move where something is removed, and what is said of a conjecture differs from what is said of an invariant.
            .map(({ source, code, message, line, column }) => JSON.stringify([source, code, ...changed.has(source) || pages.has(source) ? [message] : [line, column]]));
    const known = new Set(await errorsOf()), kept: Repair[] = [];
    for (const one of offered) {
        const changed = new Map([...pages.keys()].map(source => [source, TextDocument.applyEdits(TextDocument.create(source, 'tonto-axioms', 0, read(source)), one.edits.filter(e => e.source === source))]));
        if ((await errorsOf(changed)).every(error => known.has(error))) kept.push(one);
    }
    return kept;
}
