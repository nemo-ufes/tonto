import { AstUtils, GrammarUtils } from 'langium';
import type { AstNode } from 'langium';
import type { Range } from 'vscode-languageserver';
import type { ClassDeclaration, Package } from '../generated/ast.js';
import { isClassDeclaration, isDatatype, isEnumeration, isExternalRelation, isGeneralizationSet, isOntologyBody } from '../generated/ast.js';
import { docLinesAbove, parseDocLines } from '../documentation/doc-comment.js';
import { ownerOf } from '../publication/workspace.js';
import type { OntologyUnit, PublicationWorkspace } from '../publication/workspace.js';

/**
 * The workspace's ontologies read for the editor's side bar: what each one
 * says about itself above its header, what it is written in, and its classes
 * with what each specializes. The taxonomy is drawn from `specializes`, which
 * is also what the validator reads, so the tree cannot show a lineage the
 * checks do not see.
 */
export interface OutlineOntology {
    name: string;
    /** Its ontology file, the one holding the header. */
    uri: string;
    oneFile: boolean;
    namespace?: string;
    version?: string;
    license?: string;
    creators: string[];
    /** The prose above the header, if any. */
    description?: string;
    packages: Array<{ name: string; uri: string }>;
    imports: string[];
    errors: number;
    warnings: number;
    counts: { classes: number; relations: number; datatypes: number; enumerations: number; gensets: number };
    classes: OutlineClass[];
}

/** One class and where it is written. */
export interface OutlineClass {
    /** Unique in the workspace: the ontology and the name, which an ontology declares once. */
    id: string;
    name: string;
    stereotype: string;
    natures: string[];
    package?: string;
    uri: string;
    range?: Range;
    /** The ids of what it specializes, in its own ontology or another. */
    specializes: string[];
    /** Its first line of documentation. */
    summary?: string;
}

function classId(declaration: ClassDeclaration): string {
    return `${ownerOf(declaration)?.name ?? AstUtils.getDocument(declaration).uri.toString()}::${declaration.name}`;
}

function nameRange(node: AstNode): Range | undefined {
    return (GrammarUtils.findNodeForProperty(node.$cstNode, 'name') ?? node.$cstNode)?.range;
}

function describe(declaration: ClassDeclaration): OutlineClass {
    const pkg = AstUtils.getContainerOfType(declaration, (node): node is Package => node.$type === 'Package' || node.$type === 'OntologyBody');
    const summary = parseDocLines(docLinesAbove(declaration)).text?.split('\n')[0]?.trim();
    return {
        id: classId(declaration),
        name: declaration.name,
        stereotype: declaration.stereotype,
        natures: declaration.natures,
        package: pkg && !isOntologyBody(pkg) ? pkg.name : undefined,
        uri: AstUtils.getDocument(declaration).uri.toString(),
        range: nameRange(declaration),
        specializes: declaration.specializes.flatMap(reference => reference.ref ? [classId(reference.ref)] : []),
        summary: summary || undefined
    };
}

function outlineOf(unit: OntologyUnit): OutlineOntology {
    const header = parseDocLines(docLinesAbove(unit.declaration!));
    const documents = [...new Set([unit.root!, ...unit.packages.map(pkg => AstUtils.getDocument(pkg))])];
    const diagnostics = documents.flatMap(document => document.diagnostics ?? []);
    const declarations = unit.packages.flatMap(pkg => pkg.declarations);
    const classes = declarations.filter(isClassDeclaration);
    // Classes outside the ontology that one of its own specializes, so the
    // tree can root an imported lineage instead of leaving a dangling parent.
    const external = new Map<string, OutlineClass>();
    for (const declaration of classes) for (const reference of declaration.specializes) {
        const parent = reference.ref;
        if (parent && ownerOf(parent) !== unit) external.set(classId(parent), describe(parent));
    }
    return {
        name: unit.declaration!.name,
        uri: unit.root!.uri.toString(),
        oneFile: unit.packages.some(isOntologyBody),
        namespace: unit.namespace ?? header.namespace,
        version: header.version,
        license: header.license,
        creators: header.creators,
        description: header.text?.trim() || undefined,
        packages: unit.packages.filter(pkg => !isOntologyBody(pkg) && pkg.name)
            .map(pkg => ({ name: pkg.name!, uri: AstUtils.getDocument(pkg).uri.toString() })),
        imports: [...unit.dependencies].map(dependency => dependency.name).sort(),
        errors: diagnostics.filter(diagnostic => diagnostic.severity === 1).length,
        warnings: diagnostics.filter(diagnostic => diagnostic.severity === 2).length,
        counts: {
            classes: classes.length,
            relations: declarations.filter(isExternalRelation).length
                + classes.reduce((sum, declaration) => sum + declaration.relations.length, 0),
            datatypes: declarations.filter(isDatatype).length,
            enumerations: declarations.filter(isEnumeration).length,
            gensets: declarations.filter(isGeneralizationSet).length
        },
        classes: [...classes.map(describe), ...external.values()]
    };
}

/**
 * The ontologies the workspace authors, outlined. Dependencies are someone
 * else's and are not listed, though a class of one appears where an
 * authored class specializes it.
 */
export function workspaceOutline(workspace: PublicationWorkspace): OutlineOntology[] {
    return workspace.units
        .filter(unit => unit.declaration && unit.root?.uri.scheme === 'file' && !unit.unbundled && !workspace.isReadOnly(unit.root))
        .map(outlineOf)
        .sort((one, two) => one.name < two.name ? -1 : one.name > two.name ? 1 : 0);
}
