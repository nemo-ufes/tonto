import { EmptyFileSystem, TextDocument, URI, type AstNode } from 'langium';
import type { TextEdit } from 'vscode-languageserver';
import { describe, expect, test } from 'vitest';
import { AXIOM_PATTERNS, type AxiomPattern } from '../src/cli/axiom-patterns.js';
import { createTontoServices } from '../src/index.js';
import { movedAxiom } from '../src/lsp/move-axiom.js';
import { standaloneHover } from '../src/lsp/standalone-hover.js';
import { checkStandaloneDocuments } from '../src/standalone-check.js';
import { formatStandalone } from '../src/state/format.js';
import { tokenize } from '../src/state/parse.js';

/** The same numbers on every machine and in every run. */
function sequence(seed: number): (below: number) => number {
    let state = seed * 7919 + 17;
    return below => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ state >>> 15, 1 | state);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) % below;
    };
}

/** What a slip of the hand does to a text: a word or a sign is lost, doubled, moved, or there for no reason. */
function damaged(text: string, pick: (below: number) => number): string {
    for (let n = 1 + pick(2); n; n--) {
        const tokens = tokenize('', text).filter(token => token.text), token = tokens[pick(tokens.length)], other = tokens[pick(tokens.length)];
        if (!token) return text;
        const end = token.offset + token.text.length, at = pick(text.length);
        text = [
            () => text.slice(0, token.offset) + text.slice(end),
            () => `${text.slice(0, end)} ${token.text}${text.slice(end)}`,
            () => text.slice(0, token.offset) + other.text + text.slice(end),
            () => `${text.slice(0, end)} ${other.text} ${text.slice(end)}`,
            () => text.slice(0, end),
            () => text.slice(0, at) + '\'"{}()[]|:.,#+*-/=<>!&@;\\\n '[pick(28)] + text.slice(at)
        ][pick(6)]();
    }
    return text;
}

const root = 'file:///damage', rules = `${root}/rules.axioms`, situation = `${root}/situation.state`;

async function workspaceOf({ model }: AxiomPattern) {
    const { shared } = createTontoServices(EmptyFileSystem), { workspace } = shared;
    await workspace.WorkspaceManager.initializeWorkspace([{ name: 'damage', uri: root }]);
    const document = workspace.LangiumDocumentFactory.fromString<AstNode & { ontology?: { name: string } }>(model, URI.parse(`${root}/model.tonto`));
    workspace.LangiumDocuments.addDocument(document);
    await workspace.DocumentBuilder.build([document], { validation: true });
    const ontology = /ontology (\w+)/.exec(model)![1];
    return { shared, selections: { roots: [root], problems: [], selected: [{ root, ontology, files: [rules], at: { source: document.uri.toString(), line: 1, column: 1 } }] } };
}

// What an editor sees while somebody types is a damaged document most of the time.
describe('a damaged document', () => {
    test.each([1, 2, 3, 4])('is reported within itself, and stops no feature of the editor: %i', async seed => {
        const pick = sequence(seed);
        for (const pattern of AXIOM_PATTERNS.filter((_, i) => i % 4 === seed - 1)) {
            const { shared, selections } = await workspaceOf(pattern);
            for (let i = 0; i < 12; i++) {
                const isState = i % 2 === 0, uri = isState ? situation : rules, whole = isState ? pattern.states[pick(pattern.states.length)] : pattern.axioms, text = damaged(whole, pick);
                const documents = [{ source: rules, text: isState ? pattern.axioms : text }, ...isState ? [{ source: situation, text }] : []];
                const check = (given: typeof documents) => checkStandaloneDocuments(shared, given.map(d => d.source), selections, source => given.find(d => d.source === source)?.text ?? '');
                const { findings } = await check(documents), started = Date.now();
                for (const { source, line, column, message, repairs = [] } of findings) {
                    const lines = documents.find(d => d.source === source)?.text.split('\n');
                    if (lines) expect(line >= 1 && line <= lines.length && column >= 1 && column <= lines[line - 1].length + 1, `${line}:${column} ${message}\n${text}`).toBe(true);
                    // A repair can be taken, and whatever it leaves can be read again.
                    for (const { edits } of repairs.slice(0, 1)) {
                        const edited = (source: string, before: string) => TextDocument.applyEdits(TextDocument.create('', '', 0, before), edits.filter(e => e.source === source) as unknown as TextEdit[]);
                        await check(documents.map(d => ({ ...d, text: edited(d.source, d.text) })));
                    }
                }
                const position = TextDocument.create('', '', 0, text).positionAt(pick(text.length + 1)), request = { documents, selections, uri, position };
                await standaloneHover(shared, request);
                if (!isState) movedAxiom(shared, request);
                const once = formatStandalone(isState ? 'state' : 'axioms', text);
                if (once !== undefined) expect(formatStandalone(isState ? 'state' : 'axioms', once)).toBe(once);
                expect(Date.now() - started, text).toBeLessThan(5_000);
            }
        }
    }, 60_000);
});
