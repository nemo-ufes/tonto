import { AstUtils, type AstNode, type LangiumDocument } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import { isRelation } from '../generated/ast.js';
import { closureOf, publicationWorkspace } from '../publication/workspace.js';
import type { AxiomDocument } from '../state/evaluate.js';
import type { Insight, Stated } from '../state/insight.js';
import type { Place } from '../state/names.js';
import type { Token } from '../state/parse.js';
import { statements, type Statement } from '../state/recovery.js';
import { getNamedEnds } from '../utils/relations.js';
import { companionBuffers } from './axiom-references.js';
import { declarationOf, isStructural, key, readingOf, saved, tokenAt } from './standalone-names.js';

export const formatOf = (source: string) => source.endsWith('.state') ? 'state' : 'axioms';
export const languageOf = (source: string) => 'tonto-' + formatOf(source);
export const code = (text: string, language = 'tonto') => '```' + language + '\n' + text + '\n```';
const fileOf = (source: string) => decodeURIComponent(source.slice(source.lastIndexOf('/') + 1));
/** For a link, which a parenthesis in the location would end early. */
const locationOf = ({ source, line }: Place) => `${source.replace(/\(/g, '%28').replace(/\)/g, '%29')}#L${line}`;
export const linked = (at: Place) => `[${fileOf(at.source)}:${at.line}](${locationOf(at)})`;

/** The statement that a place belongs to, with its tokens. */
export function statementOf(document: AxiomDocument, at: Place): { tokens: Token[]; statement: Statement } | undefined {
    const { tokens, index } = tokenAt(document, at);
    const statement = statements(formatOf(document.source), tokens.slice(0, -1)).found.find(s => s.from <= index && index < s.to);
    return statement && { tokens, statement };
}

/** Some tokens as they are written, without the indentation that they share and the lines that nobody would read here. */
export function written({ text }: AxiomDocument, tokens: readonly Token[], from: number, to: number): string {
    const last = tokens[to - 1], lines = text.slice(tokens[from].offset, last.offset + last.text.length).split(/\r?\n/);
    const indent = new RegExp(`^[ \\t]{0,${tokens[from].column - 1}}`), shown = lines.map((line, i) => i ? line.replace(indent, '') : line);
    return shown.length > 10 ? [...shown.slice(0, 9), '…'].join('\n') : shown.join('\n');
}

const propositions = [['invariant', 'invariants'], ['conjecture', 'conjectures'], ['independence', 'independence claims']] as const;

/** The axioms that define or constrain declarations of the ontology, unless `at` is in one of them, and the invariants, conjectures and independence claims that a type has or inherits. */
export function statedOn({ stated }: Insight, targets: readonly Place[], documentOf: (source: string) => AxiomDocument | undefined, at?: Place): string[] {
    const wanted = new Set(targets.map(key)), isAbout = (places: readonly Place[] = []) => places.some(p => wanted.has(key(p)));
    const axioms = stated.filter(s => !isStructural(s)), all = axioms.filter(s => isAbout(s.targets));
    const document = at && documentOf(at.source), here = document && statementOf(document, at);
    const named = (found: Stated[]) => found.map(s => `[${s.name ?? 'line ' + s.line}](${locationOf(s)})`);
    const inherited = axioms.filter(s => isAbout(s.heirs)), owners = [...new Set(inherited.map(s => s.owner!))];
    const listed = (label: string, links: string[], most: number) =>
        links.length ? [`${label}: ${links.slice(0, most).join(', ')}${links.length > most ? `, and ${links.length - most} more` : ''}`] : [];
    const others = [...all.filter(s => s.role === 'defined'), ...all.filter(s => s.role === 'constrained')], quoted = others.splice(0, 4).flatMap(axiom => {
        const document = documentOf(axiom.source), statement = document && statementOf(document, axiom);
        if (!document || !statement) return [];
        const { tokens, statement: { from, to } } = statement;
        if (axiom.source === at?.source && here?.statement.from === from) return [];
        return [`*${axiom.role} in* ${linked(axiom)}\n${code(written(document, tokens, from, to), languageOf(axiom.source))}`];
    });
    return [...quoted, ...listed('*also in*', others.map(linked), 8), ...propositions.flatMap(([role, called]) => [
        ...listed(`*${called}*`, named(all.filter(s => s.role === role)), 8),
        // The internal name of a type that only an import reaches begins with its ontology.
        ...owners.flatMap(owner => listed(`*${called} inherited from* \`${owner.replace(/^.*::/, '')}\``, named(inherited.filter(s => s.role === role && s.owner === owner)), 8))
    ])];
}

/**
 * What the axioms say about declarations that a structural document shows. The
 * ontology of that document decides which axioms count: those that it lists
 * and those that come with its imports. A file that it does not list is a draft.
 */
export async function axiomsAbout(shared: LangiumSharedServices, document: LangiumDocument, nodes: readonly AstNode[]): Promise<string[]> {
    const workspace = publicationWorkspace(shared);
    const ontology = () => workspace.units.find(u => u.root && u.declaration && (u.root === document || u.packages.some(p => AstUtils.getDocument(p) === document)));
    // Most ontologies have no axioms, and then there is nothing to wait for.
    const has = (unit = ontology()) => !!unit && [...closureOf(unit)].some(u => u.declaration?.axioms.length);
    if (!has()) return [];
    // An association is also what is said of its ends. An edit can replace the nodes during the wait.
    const targets = nodes.flatMap(n => [n, ...isRelation(n) ? getNamedEnds(n).map(e => e.node) : []]).map(n => declarationOf(AstUtils.getDocument(n), n));
    return shared.workspace.WorkspaceLock.read(async () => {
        const unit = ontology(), unsaved = companionBuffers(workspace), reading = has(unit) ? await readingOf(shared, unit!, unsaved) : undefined;
        if (!reading?.insight) return [];
        const buffer = (source: string) => unsaved.has(source) ? { source, text: unsaved.get(source)! } : undefined;
        return statedOn(reading.insight, targets, source => reading.axioms.find(d => d.source === source) ?? buffer(source) ?? saved(source));
    });
}
