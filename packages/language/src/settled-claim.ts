import { GrammarUtils, type LangiumDocument } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import { TextDocument } from 'vscode-languageserver-textdocument';
import * as ast from './generated-axioms/ast.js';
import { blockOf, denied, exceptions, exceptionsTo, meaningsOf, Mover, reworded, statementsOf, worded, type Change } from './lsp/axiom-rewriting.js';
import { theoryOf } from './standalone-check.js';
import type { AxiomDocument } from './state/evaluate.js';
import type { Unsaved } from './state/imports.js';
import { keyOf } from './state/logic.js';
import { pageOf } from './state/parse.js';
import type { Edit, Location } from './state/syntax.js';
import type { Theory } from './state/theory.js';
import { pathOf } from './utils/paths.js';

/** The conjecture that can take the place of an independence claim, once it is known what its formula always is. */
export interface Settled {
    title: string;
    /** The conjecture, as it would be written. */
    text: string;
    /** Whether it goes outside of the context in which the claim is. */
    isMoved?: true;
    /** All of them are in the document of the claim. */
    edits: Omit<Edit, 'source'>[];
}

/** An ontology with the axioms that were read, and what an editor has not saved. */
export interface Source { readonly root: LangiumDocument; readonly theory: Theory; readonly axioms: readonly AxiomDocument[]; readonly unsaved?: Unsaved }

/**
 * An independence claim whose formula the axioms settle says something wrong.
 * What is right is a conjecture: the formula if it is always true, and what
 * denies it if it is always false. In a context the claim is about all
 * instances together, so what denies it speaks of one of them, outside of the
 * context. Nothing is offered unless the document says exactly this after the change.
 */
export async function settledClaim(shared: LangiumSharedServices, { root, theory, axioms, unsaved }: Source, at: Location, isTrue: boolean): Promise<Settled | undefined> {
    const file = theory.documents.get(at.source)?.file, document = file === undefined ? undefined : axioms.find(a => pathOf(a.source) === pathOf(file));
    if (!document) return undefined;
    const { source } = document, page = pageOf(source, document.text, 'axioms'), offset = page.offset({ ...at, source });
    const node = [...page.nodes].find((n): n is ast.Independence => ast.isIndependence(n) && n.$cstNode!.offset === offset), claim = theory.independences.find(a => a.at.source === at.source && page.offset({ ...a.at, source }) === offset);
    if (!node || !claim) return undefined;
    // Whether two instances share a value depends on which there are, so only the facts of the axioms themselves could always break it.
    if (!isTrue && ast.isMemberProperty(node.formula)) return undefined;
    let text: string, edits: Edit[];
    if (isTrue || !ast.isContext(node.$container)) {
        const changes = conjectured(node, isTrue);
        text = worded(page.text, offset, node.$cstNode!.end, changes);
        edits = changes.map(({ from, to, text }) => page.edit(from, to, text));
    } else {
        const [moved] = Mover.of(theory, page, node)?.ways() ?? [], outside = moved && conjecturedText(moved.text);
        if (!outside) return undefined;
        text = outside;
        edits = moved.place(reworded(blockOf(page, node), text));
    }
    const changed = TextDocument.applyEdits(TextDocument.create(source, '', 0, document.text), edits), texts = new Map([...unsaved ?? [], [source, changed]]);
    const after = (await theoryOf(shared, root, axioms.map(a => a === document ? { source, text: changed } : a), [], texts)).theory;
    const wanted = statementsOf(theory).map(axiom => axiom === claim ? `conjecture-refuted ${keyOf(isTrue ? exceptionsTo(claim) : exceptions(exceptionsTo(claim)))}` : `${axiom.code} ${keyOf(exceptionsTo(axiom))}`).sort();
    if (!after || meaningsOf(after).join('\n') !== wanted.join('\n')) return undefined;
    return {
        title: isTrue ? 'Turn into a conjecture' : 'Turn into a conjecture that says the opposite', text,
        ...!isTrue && ast.isContext(node.$container) && { isMoved: true as const }, edits: edits.map(({ range, newText }) => ({ range, newText }))
    };
}

/** A claim as a conjecture, or as the conjecture of the opposite, which the name has to say as well. */
function conjectured({ $cstNode, formula }: ast.Independence, isTrue: boolean): Change[] {
    const { offset } = $cstNode!, name = GrammarUtils.findNodeForProperty($cstNode, 'name');
    const word = { from: offset, to: offset + 'independence'.length, text: 'conjecture' };
    return isTrue ? [word] : [word, ...name ? [{ from: name.offset, to: name.end, text: opposite(name.text) }] : [], ...refuted(formula)];
}

function conjecturedText(claim: string): string | undefined {
    const { text, nodes } = pageOf('claim', `axioms claim of claim\n${claim}`, 'axioms'), node = [...nodes].find(ast.isIndependence);
    return node && worded(text, node.$cstNode!.offset, node.$cstNode!.end, conjectured(node, false));
}

/** `notManyLoans` for `manyLoans`, and the other way around. */
const opposite = (name: string): string => /^not\p{Lu}/u.test(name) ? name[3].toLowerCase() + name.slice(4) : `not${name[0].toUpperCase()}${name.slice(1)}`;

/** What denies a formula. That not all of some are so says that some are not. */
function refuted(formula: ast.Expression): Change[] {
    if (!ast.isQuantifiedFormula(formula) || formula.quantifier !== 'all') return denied(formula);
    const { offset } = formula.$cstNode!;
    return [{ from: offset, to: offset + 'all'.length, text: 'some' }, ...denied(formula.body)];
}
