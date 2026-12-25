import { GrammarUtils, UriUtils, type LangiumDocument, type URI } from 'langium';
import { CompletionItemKind, CompletionList, type Position } from 'vscode-languageserver';
import { isModel, type Ontology } from '../generated/ast.js';
import { companionStem } from '../names.js';
import type { PublicationWorkspace } from '../publication/workspace.js';
import { tokenize } from '../state/parse.js';

const { findNodesForProperty, findNodesForKeyword } = GrammarUtils;

// The extension sends the complete set on each edit, save and close.
// Keep these buffers out of the structural document index.
const buffers = new WeakMap<PublicationWorkspace, ReadonlyMap<string, string>>();

export function setCompanionBuffers(workspace: PublicationWorkspace, unsaved: ReadonlyMap<string, string>): void {
    buffers.set(workspace, unsaved);
}

export const companionBuffers = (workspace: PublicationWorkspace): ReadonlyMap<string, string> => buffers.get(workspace) ?? new Map();

/** Only the names in the clause denote files. Even the word axioms is legal as a name. */
function companionAt(document: LangiumDocument, position: Position) {
    const model = document.parseResult.value;
    if (!isModel(model) || document.uri.scheme !== 'file') return undefined;
    const offset = document.textDocument.offsetAt(position);
    for (const ontology of model.ontologies) {
        const node = findNodesForProperty(ontology.$cstNode, 'axioms').find(n => n.offset <= offset && offset <= n.end);
        if (!node) continue;
        const file = node.text + '.axioms';
        if (companionStem(file)) return { ontology, file, range: node.range, uri: UriUtils.joinPath(UriUtils.dirname(document.uri), file) };
    }
    return undefined;
}

/** A document may omit its header. Where present, its own title need not be the file stem. */
function header(text: string) {
    const tokens = tokenize('', text);
    return tokens[0].text === 'axioms' && tokens[2]?.text === 'of' ? { title: tokens[1], owner: tokens[3].text } : undefined;
}

export function companionInfo(workspace: PublicationWorkspace, document: LangiumDocument, position: Position) {
    const ref = companionAt(document, position);
    if (!ref) return undefined;
    try {
        const text = buffers.get(workspace)?.get(ref.uri.toString()) ?? workspace.fileSystem.readFileSync(ref.uri);
        const declared = header(text);
        const title = declared?.title;
        const start = { line: (title?.line ?? 1) - 1, character: (title?.column ?? 1) - 1 };
        const target = { start, end: { ...start, character: start.character + (title?.text.length ?? 0) } };
        const description = text.trimStart().split(/\r?\n/, 32);
        const prose: string[] = [];
        for (const line of description) {
            if (!line.trimStart().startsWith('///')) break;
            prose.push(line.trimStart().slice(3).trim());
        }
        const about = declared ? 'axioms ' + declared.title.text + ' of ' + declared.owner : 'Axioms of ' + ref.ontology.name;
        return { ...ref, target, summary: [ref.file, about, prose.join('\n')].filter(Boolean).join('\n\n') };
    } catch {
        return undefined;
    }
}

/** Both completion and spelling repairs must exclude files already claimed by a sibling ontology. */
export function companions(workspace: PublicationWorkspace, uri: URI, ontology: Ontology, unsaved = buffers.get(workspace)): string[] {
    const folder = UriUtils.dirname(uri);
    const used = new Set(ontology.axioms);
    for (const unit of workspace.units) {
        if (unit.root && unit.declaration && UriUtils.equals(UriUtils.dirname(unit.root.uri), folder)) {
            for (const name of unit.declaration.axioms) used.add(name);
        }
    }
    const names: string[] = [];
    try {
        for (const entry of workspace.fileSystem.readDirectorySync(folder)) {
            if (!entry.isFile) continue;
            const name = companionStem(UriUtils.basename(entry.uri));
            if (!name || used.has(name)) continue;
            try {
                const text = unsaved?.get(entry.uri.toString()) ?? workspace.fileSystem.readFileSync(entry.uri);
                const owner = header(text)?.owner;
                if (!owner || owner === ontology.name) names.push(name);
            } catch { /* Unreadable files cannot complete the theory. */ }
        }
    } catch { /* A draft can have a virtual parent folder. */ }
    return names.sort();
}

export function completeCompanions(workspace: PublicationWorkspace, document: LangiumDocument, position: Position): CompletionList | undefined {
    const model = document.parseResult.value;
    if (!isModel(model) || document.uri.scheme !== 'file') return undefined;
    const offset = document.textDocument.offsetAt(position);
    for (const ontology of model.ontologies) {
        const node = ontology.$cstNode;
        const after = ontology.bundles.at(-1)?.$cstNode ?? GrammarUtils.findNodeForProperty(node, 'name');
        const keyword = findNodesForKeyword(node, 'axioms').find(n => after && n.offset >= after.end);
        if (!keyword || offset <= keyword.end) continue;
        const names = findNodesForProperty(node, 'axioms');
        const current = names.find(n => n.offset <= offset && offset <= n.end);
        const separator = [keyword, ...findNodesForKeyword(node, ',')].filter(n => n.end <= offset).at(-1)!;
        const gap = document.textDocument.getText().slice(separator.end, current?.offset ?? offset);
        if (gap.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').trim()) continue;
        const prefix = current?.text.slice(0, offset - current.offset).toLowerCase() ?? '';
        const range = current?.range ?? { start: position, end: position };
        return CompletionList.create(companions(workspace, document.uri, ontology)
            .filter(name => name.toLowerCase().startsWith(prefix))
            .map(label => ({ label, detail: label + '.axioms', kind: CompletionItemKind.File, textEdit: { range, newText: label } })), true);
    }
    return undefined;
}
