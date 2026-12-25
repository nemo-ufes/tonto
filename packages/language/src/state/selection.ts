import { statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { GrammarUtils, URI } from 'langium';
import type { Ontology } from '../generated/ast.js';
import { validAxiomName, type PublicationWorkspace } from '../publication/workspace.js';
import { canonicalRealPath } from '../utils/paths.js';
import type { Location, StateDiagnostic } from './syntax.js';

export interface AxiomSelection {
    /** The workspace root, as a URI like the files. */
    root: string;
    ontology: string;
    files: string[];
    /** The ontology header. */
    at: Location;
}

export interface SelectionProblem extends StateDiagnostic {
    ontology: string;
}

export interface AxiomSelections {
    roots: string[];
    selected: AxiomSelection[];
    /** What is wrong with an ontology header. */
    problems: SelectionProblem[];
}

/** The innermost workspace that a file is in. */
export function rootOf(roots: readonly string[], source: string): string | undefined {
    return roots.filter(root => source.startsWith(root + '/')).sort((a, b) => b.length - a.length)[0];
}

/** What a document of axioms is listed with, or the axioms for a state of an ontology. */
export function selectionFor({ roots, selected }: AxiomSelections, source: string, ontology?: string): AxiomSelection | undefined {
    if (!source.endsWith('.state')) return selected.find(s => s.files.includes(source));
    const root = rootOf(roots, source);
    return selected.find(s => s.root === root && s.ontology === ontology);
}

export function axiomPlace(source: string, declaration: Ontology, index: number): Location {
    const start = GrammarUtils.findNodeForProperty(declaration.$cstNode, 'axioms', index)?.range.start;
    return { source, line: (start?.line ?? 0) + 1, column: (start?.character ?? 0) + 1 };
}

/** A name denotes a sibling of the ontology file, independent of the workspace root. */
function selectHeader(result: AxiomSelections, source: string, declaration: Ontology, unsaved: ReadonlyMap<string, string>): void {
    const { roots, selected, problems } = result, root = rootOf(roots, source);
    if (!root || !declaration.axioms.length) return;
    const ontology = declaration.name, files: string[] = [];
    declaration.axioms.forEach((name, index) => {
        const at = axiomPlace(source, declaration, index);
        const report = (message: string) => problems.push({ ...at, ontology, code: 'publication-configuration', message });
        const file = name + '.axioms', path = join(dirname(URI.parse(source).fsPath), file), uri = URI.file(path).toString();
        const other = selected.find(s => s.files.includes(uri));
        if (!validAxiomName(name)) report('Use a file name without a path or fragment.');
        else if (declaration.axioms.indexOf(name) !== index) report(`List ${name} only once in the axioms of ${ontology}.`);
        else if (other) report(`${file} already belongs to ${other.ontology}. Give each ontology its own axioms.`);
        else if (!unsaved.has(uri) && !statSync(path, { throwIfNoEntry: false })?.isFile()) report(`There is no file ${file} beside the ontology file.`);
        else if (!unsaved.has(uri) && basename(canonicalRealPath(path)) !== file) report(`Use the exact file name for ${file}.`);
        else files.push(uri);
    });
    selected.push({ root, ontology, files, at: axiomPlace(source, declaration, 0) });
}

export function readSelections(workspace: PublicationWorkspace, unsaved: ReadonlyMap<string, string> = new Map()): AxiomSelections {
    const result: AxiomSelections = { roots: workspace.workspaceRoots.map(path => URI.file(path).toString()), selected: [], problems: [] };
    for (const { root, declaration } of workspace.units) {
        if (root?.uri.scheme === 'file' && declaration && !workspace.isReadOnly(root)) selectHeader(result, root.uri.toString(), declaration, unsaved);
    }
    return result;
}

export function problemsFor({ roots, problems }: AxiomSelections, root: string | undefined, ontology: string | undefined): StateDiagnostic[] {
    return problems.filter(p => rootOf(roots, p.source) === root && p.ontology === ontology);
}
