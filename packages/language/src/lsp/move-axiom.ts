import { readFileSync } from 'node:fs';
import { GrammarUtils, URI } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import { TextDocument } from 'vscode-languageserver-textdocument';
import * as ast from '../generated-axioms/ast.js';
import { checkStandaloneDocuments, theoryOf } from '../standalone-check.js';
import { isProposition } from '../state/convert.js';
import { pageOf, tokenize } from '../state/parse.js';
import { repair, type Page } from '../state/repairs.js';
import { quoted, StateError, type Edit, type Repair } from '../state/syntax.js';
import type { Theory } from '../state/theory.js';
import { blockOf, domainOf, meaningsOf, Mover, reworded, type Statement } from './axiom-rewriting.js';
import { axiomsWith } from './standalone-proof.js';
import { readings, type StandaloneName } from './standalone-names.js';

/**
 * The invariant, conjecture or independence claim at a position, written at the other level:
 * `invariant: age >= 18` in the context of Customer says what
 * `invariant: all c: Customer | c.age >= 18` says outside of it. A move is
 * offered only if every axiom resolves to the same formula after it, and a check of
 * the axioms and of the states that name this one finds nothing that it did not find before.
 */
export async function movedAxiom(shared: LangiumSharedServices, request: StandaloneName): Promise<Repair[]> {
    const { uri, position, documents } = request, texts = new Map(documents.map(({ source, text }) => [source, text]));
    const read = (source: string) => texts.get(source) ?? readFileSync(URI.parse(source).fsPath, 'utf8');
    const page = pageOf(uri, read(uri), 'axioms'), at = page.offset({ source: uri, line: position.line + 1, column: position.character + 1 });
    const node = [...page.nodes].find((n): n is Statement => isProposition(n) && n.$cstNode!.offset <= at && at <= n.$cstNode!.end);
    // Outside of a context there are no members that `unique` could be about.
    if (!node || ast.isMemberProperty(node.formula) || ast.isAxiomatization(node.$container) && !domainOf(node)) return [];
    const theoryWith = async (changed: ReadonlyMap<string, string>): Promise<Theory | undefined> => {
        try {
            const found = axiomsWith(shared, uri, changed);
            return 'code' in found ? undefined : (await theoryOf(shared, found.root, found.axioms, [], changed)).theory;
        } catch (error) {
            // A draft can be about an ontology that is not here, and the check of its header says so.
            if (error instanceof StateError) return undefined;
            throw error;
        }
    };
    const theory = await theoryWith(texts), mover = theory && Mover.of(theory, page, node);
    if (!mover) return [];
    // A state refers to it by its name, or by its text if it has none.
    const states = documents.filter(({ source, text }) => source.endsWith('.state') && /\bviolation\b/.test(text) && (!node.name || text.includes(node.name))), sources = [uri, ...states.map(d => d.source)];
    const uses = !states.length ? [] : (await readings(shared, request)).flatMap(({ names, ontology }) => names.filter(n => n.source.endsWith('.state') && !!n.isQuotation === !node.name &&
        n.targets.some(t => t.source === uri && isNameOf(page, node, t))).map(name => ({ name, isOwn: ontology === theory.name })));
    const said = async (changed: ReadonlyMap<string, string>) => (await checkStandaloneDocuments(shared, sources, request.selections, source => changed.get(source) ?? read(source))).findings
        .filter(f => f.severity === 'error' || f.severity === 'warning').map(({ source, code }) => `${source} ${code}`).sort();
    const known = await said(texts), meaning = meaningsOf(theory).join('\n'), block = blockOf(page, node);
    for (const { title, text, place, named } of mover.ways()) {
        const last = node.name ?? quoted(textOf(text));
        if (last === undefined && uses.length) continue;
        const edits = [...place(reworded(block, text)),
            ...uses.flatMap(({ name, isOwn }) => renamed(pageOf(name.source, read(name.source), 'state'), name, parts => named(parts, isOwn, last!)))];
        const changed = new Map(texts);
        for (const source of new Set(edits.map(e => e.source))) changed.set(source, TextDocument.applyEdits(TextDocument.create(source, '', 0, read(source)), edits.filter(e => e.source === source)));
        const after = await theoryWith(changed);
        if (!after || meaningsOf(after).join('\n') !== meaning) continue;
        const rest = [...known];
        if ((await said(changed)).every(finding => rest.includes(finding) && rest.splice(rest.indexOf(finding), 1))) return [repair(title, edits)];
    }
    return [];
}

/** The formula of a statement on one line, without the comments in it. */
const textOf = (statement: string) => tokenize('', statement.slice(statement.indexOf(':') + 1)).map(({ text, offset }, i, all) => (i && all[i - 1].offset + all[i - 1].text.length < offset ? ' ' : '') + text).join('').trim();

function isNameOf(page: Page, node: Statement, { line, column }: { line: number; column: number }): boolean {
    const offset = page.offset({ source: page.source, line, column }), name = GrammarUtils.findNodeForProperty(node.$cstNode, 'name');
    return offset === name?.offset || offset === node.$cstNode!.offset;
}

/** `expect violation of Customer.adult` names the class of the context, and `expect violation of adult` can do without. */
function renamed(page: Page, at: { source: string; line: number; column: number; text: string }, named: (parts: string[]) => string[]): Edit[] {
    const last = page.index(at);
    let first = last;
    while (page.tokens[first - 1]?.text === '.') first -= 2;
    const parts = page.tokens.slice(first, last + 1).filter(t => t.text !== '.').map(t => t.text), now = named(parts).join('.');
    return now === parts.join('.') ? [] : [page.edit(page.tokens[first].offset, page.tokens[last].offset + at.text.length, now)];
}
