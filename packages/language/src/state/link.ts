import { dirname } from 'node:path';
import { AstUtils, EmptyFileSystem, GrammarUtils, URI, type AstNode, type LangiumDocument } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { workspaceRootOf } from '../api.js';
import { isClassDeclaration, isDatatype, isEnumeration, isExternalRelation, isOntologyBody, type Model, type Package } from '../generated/ast.js';
import { closureOf, ownerOf, publicationWorkspace, type OntologyUnit, type PublicationWorkspace } from '../publication/workspace.js';
import { createTontoServices } from '../tonto-module.js';
import { canonicalPath } from '../utils/paths.js';
import { fail, type Input, type Location } from './syntax.js';

function sourceOf(doc: LangiumDocument): string {
    return doc.uri.scheme === 'file' ? doc.uri.fsPath : doc.uri.toString();
}

/** Use declaration ownership for identity. Only the entry's imports give
 * names to the axioms, even when other packages have private imports. */
export class Vocabulary {
    readonly namespaces = new Set<string>();
    readonly qualifications = new Map<string, string>();
    readonly packages: Package[];
    private readonly prefixes = new Map<OntologyUnit, string>();

    constructor(readonly root: OntologyUnit, publication: PublicationWorkspace, statePackage?: string) {
        const units = [...closureOf(root)];
        this.packages = units.flatMap(unit => unit.packages);
        this.prefixes.set(root, '');
        const model = root.root!.parseResult.value;
        const imports = [...model.imports, ...model.packages.filter(isOntologyBody).flatMap(p => p.imports)];
        for (const imp of imports) {
            const target = publication.imported.get(imp);
            if (!target || !imp.alias) continue;
            this.namespaces.add(imp.alias);
            if (!this.prefixes.has(target)) this.prefixes.set(target, imp.alias + '.');
            for (const pkg of target.packages) this.expose(pkg, imp.alias);
        }
        for (const pkg of root.packages) {
            if (!pkg.name || pkg.name === statePackage) continue;
            this.namespaces.add(pkg.name.split('.')[0]);
            this.expose(pkg, pkg.name);
        }
        // Indirect dependencies still contribute their hierarchy, links and
        // bounds. Their internal names cannot be written as local identifiers.
        for (const unit of units) {
            if (!this.prefixes.has(unit)) this.prefixes.set(unit, unit.name + '::');
        }
    }

    private expose(pkg: Package, qualifier: string): void {
        for (const d of pkg.declarations) {
            if (isClassDeclaration(d)) {
                this.qualifications.set(qualifier + '.' + d.name, this.key(d));
                for (const r of d.relations) if (r.name) this.qualifications.set(qualifier + '.' + r.name, this.key(r));
            } else if ((isExternalRelation(d) || isDatatype(d) || isEnumeration(d)) && d.name) this.qualifications.set(qualifier + '.' + d.name, this.key(d));
        }
    }

    key(node: AstNode & { name?: string }): string {
        return this.prefixes.get(ownerOf(node)!)! + node.name!;
    }

    location(node: AstNode): Location {
        const doc = AstUtils.getDocument(node);
        const start = (GrammarUtils.findNodeForProperty(node.$cstNode, 'name') ?? node.$cstNode!).range.start;
        return { source: doc === this.root.root ? 'ontology' : sourceOf(doc), line: start.line + 1, column: start.character + 1 };
    }

    /** State headers can use every package without adding a use to an author's package. */
    stateHeader(): { name: string; text: string } | undefined {
        const names = this.root.packages.flatMap(p => p.name ?? []);
        if (!names.length) return undefined;
        let name = '_state';
        while (this.namespaces.has(name)) name += '_';
        return { name, text: ['package ' + name, ...names.map(n => 'use ' + n), ''].join('\n') };
    }
}

export async function link(ontology: Input, path?: string, extension?: { base: Vocabulary; state: Input }): Promise<Vocabulary> {
    const { shared } = createTontoServices(path ? NodeFileSystem : EmptyFileSystem);
    const { workspace } = shared;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const publication = publicationWorkspace(shared);
    if (path) publication.configure([workspaceRootOf(dirname(path))]);
    // Langium selects the grammar by suffix. Preview files can have other suffixes.
    const uri = path ? URI.file(canonicalPath(path.endsWith('.tonto') ? path : path + '.tonto')) : URI.parse('memory:///model.tonto');
    const header = extension?.base.stateHeader();
    const prefix = ontology.structure + '\n' + (header?.text ?? '');
    const text = extension ? prefix + extension.state.structure : ontology.structure;
    const stateLine = extension ? prefix.split(/\r\n?|\n/).length - 1 : Infinity;
    const doc = workspace.LangiumDocumentFactory.fromString<Model>(text, uri);
    workspace.LangiumDocuments.addDocument(doc);
    // State-local types need a private link, but its dependencies must be
    // the very versions the editor linked, including unsaved package edits.
    const inputs: LangiumDocument[] = [doc];
    if (extension && path) {
        const dependencies = new Set(extension.base.packages.map(pkg => AstUtils.getDocument(pkg)));
        for (const unit of closureOf(extension.base.root)) if (unit.root) dependencies.add(unit.root);
        for (const dep of dependencies) {
            if (dep === extension.base.root.root || dep.uri.scheme !== 'file') continue;
            const copy = workspace.LangiumDocumentFactory.fromString<Model>(dep.textDocument.getText(), dep.uri);
            workspace.LangiumDocuments.addDocument(copy);
            inputs.push(copy);
        }
    }
    await workspace.DocumentBuilder.build(inputs, { validation: true });
    return linkedVocabulary(publication, doc, stateLine, header?.name);
}

export function linkedVocabulary(publication: PublicationWorkspace, doc: LangiumDocument, stateLine = Infinity, statePackage?: string): Vocabulary {
    const { documents, units } = publication.selected([doc]);
    for (const current of documents) {
        // The structural checker asks for an explicit edge between power
        // types. Schema.completeHierarchy entails it and checks for cycles
        // even when it was omitted (relational §§3.2, 11.5).
        const error = current.diagnostics?.find(d => d.severity === 1 && d.code !== 'powertype-hierarchy-mismatch');
        if (!error) continue;
        const { line, character } = error.range.start;
        const state = current === doc && line >= stateLine;
        const source = current !== doc ? sourceOf(current) : state ? 'state' : 'ontology';
        const message = typeof error.message === 'string' ? error.message : error.message.value;
        fail({ source, line: line + 1 - (state ? stateLine : 0), column: character + 1 },
            String(error.code ?? 'structural-error'), doc.uri.scheme === 'memory' && error.code === 'publication-location'
                ? 'Supply ontologyPath to resolve bundles and imports.' : message);
    }
    const root = [...units].find(unit => unit.root === doc && unit.declaration);
    if (!root) fail({ source: 'ontology', line: 1, column: 1 }, 'wrong-ontology', 'Expected an ontology file.');
    return new Vocabulary(root, publication, statePackage);
}
