import { isAbsolute } from 'node:path';
import { CstUtils, URI } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import type { Position } from 'vscode-languageserver';
import { isAttribute, isClassDeclaration, isRelation, isRelationEndMetaAttributes, type Attribute, type ClassDeclaration, type Relation } from '../generated/ast.js';
import { ownerOf, publicationWorkspace } from '../publication/workspace.js';
import { theoryOf } from '../standalone-check.js';
import type { AxiomDocument } from '../state/evaluate.js';
import type { Schema, Slot } from '../state/schema.js';
import { StateError, type StateDiagnostic } from '../state/syntax.js';
import { ProveError } from '../prove.js';
import { constructWitness, verifyWitness, type WitnessResult } from '../witness.js';
import { standaloneOntology } from './standalone.js';
import { axiomsWith } from './standalone-proof.js';

interface ExampleStateSource {
    readonly source: string;
    readonly unsaved: readonly AxiomDocument[];
}

export interface ExampleStateTargetsRequest extends ExampleStateSource { readonly at?: Position }

export interface ExampleStateTarget {
    readonly name: string;
    readonly kind: 'type' | 'attribute' | 'relation';
    readonly where: string;
}

interface Problem {
    readonly status: 'problem';
    readonly message: string;
    readonly at?: { uri: string; line: number; column: number };
}

export type ExampleStateTargets = Problem | {
    readonly status: 'targets';
    readonly targets: readonly ExampleStateTarget[];
    readonly contextual?: ExampleStateTarget;
};

export interface ExampleStateRequest extends ExampleStateSource {
    readonly where: string;
    /** A preview being rechecked before it is saved. */
    readonly state?: string;
}

export type ExampleStateResult = Problem | { readonly status: 'canceled' }
    | Omit<Exclude<WitnessResult, { status: 'constructed' }>, 'finding'>
    | { readonly status: 'constructed'; readonly state: string; readonly ontology: string; readonly reads: readonly string[]; readonly isDraft: boolean };

const uriOf = (name: string) => name.startsWith('file:') ? URI.parse(name).toString() : isAbsolute(name) ? URI.file(name).toString() : undefined;

function problem({ source, message, line, column }: StateDiagnostic, ontology: string): Problem {
    const uri = uriOf(source === 'ontology' ? ontology : source);
    return { status: 'problem', message, at: uri ? { uri, line, column } : undefined };
}

function readError(error: unknown, source: string): Problem {
    if (error instanceof StateError) return problem(error.diagnostic, source);
    if (error instanceof ProveError) return { status: 'problem', message: error.message };
    throw error;
}

const buffers = (request: ExampleStateSource) => new Map(request.unsaved.map(d => [d.source, d.text]));
const writable = (name: string) => !name.includes('::');
const typeTarget = (name: string): ExampleStateTarget => ({ kind: 'type', name, where: `some ${name}.instances` });

function endTarget(schema: Schema, slot: Slot | undefined): ExampleStateTarget | undefined {
    if (!slot || !schema.classes.has(slot.owner) || !writable(slot.owner)) return;
    const member = schema.calledIn(slot);
    if (member) return {
        kind: slot.relation ? 'relation' : 'attribute', name: `${slot.owner}.${member}`, where: `some x: ${slot.owner} | some x.${member}`
    };
}

function relationTarget(schema: Schema, relation: Relation): ExampleStateTarget | undefined {
    const slot = schema.orientations.get(relation);
    if (!slot) return;
    const { owner, target } = slot;
    if (relation.name && schema.classes.has(owner) && schema.classes.has(target) && writable(owner) && writable(target)) {
        const name = `${owner}.${relation.name}`;
        return { kind: 'relation', name, where: `some x: ${owner}, y: ${target} | ${name}(x, y)` };
    }
    // A declared end can name a relation even if there is no verb for it.
    return endTarget(schema, slot) ?? endTarget(schema, slot.inverse);
}

function attributeTarget(schema: Schema, attribute: Attribute): ExampleStateTarget | undefined {
    return endTarget(schema, [...schema.slots, ...schema.refinements].find(slot => !slot.relation && slot.declarations.includes(attribute)));
}

function contextualTarget(shared: LangiumSharedServices, schema: Schema, source: string, at: Position): ExampleStateTarget | undefined {
    const document = shared.workspace.LangiumDocuments.getDocument(URI.parse(source)), root = document?.parseResult.value.$cstNode;
    if (!root) return;
    const leaf = CstUtils.findLeafNodeAtOffset(root, document.textDocument.offsetAt(at));
    for (let node = leaf?.astNode; node; node = node.$container) {
        if (isAttribute(node)) return attributeTarget(schema, node);
        if (isRelationEndMetaAttributes(node)) {
            const relation = node.$container, slot = schema.orientations.get(relation);
            return endTarget(schema, relation.sourceMeta === node ? slot?.inverse : slot) ?? relationTarget(schema, relation);
        }
        if (isRelation(node)) return relationTarget(schema, node);
        if (isClassDeclaration(node)) {
            const name = schema.vocabulary.key(node);
            if (schema.classes.has(name)) return typeTarget(name);
        }
    }
}

function availableTargets(schema: Schema): ExampleStateTarget[] {
    const local = (declared: ClassDeclaration | Relation) => ownerOf(declared) === schema.vocabulary.root, targets: ExampleStateTarget[] = [];
    for (const [name, declaration] of schema.classes) if (local(declaration)) {
        targets.push(typeTarget(name));
        for (const attribute of declaration.attributes) {
            const target = attributeTarget(schema, attribute);
            if (target) targets.push(target);
        }
    }
    for (const declaration of schema.orientations.keys()) if (local(declaration)) {
        const target = relationTarget(schema, declaration);
        if (target) targets.push(target);
    }
    return targets.sort((a, b) => a.name.localeCompare(b.name));
}

/** One example per class or association declared by this ontology, across its packages. */
export function coverageTargets(schema: Schema): (ExampleStateTarget | { name: string; where?: undefined })[] {
    const local = (declared: ClassDeclaration | Relation) => ownerOf(declared) === schema.vocabulary.root;
    const types = [...schema.classes].filter(([, declaration]) => local(declaration)).map(([name]) => typeTarget(name));
    const associations = new Map<Slot, ExampleStateTarget | { name: string; where?: undefined }>();
    for (const [declaration, slot] of schema.orientations) {
        if (!local(declaration)) continue;
        const target = relationTarget(schema, declaration), existing = associations.get(slot.forward);
        if (!existing || !existing.where && target) {
            associations.set(slot.forward, target ?? { name: `${slot.owner} — ${slot.target}` });
        }
    }
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    return [...types.sort(byName), ...[...associations.values()].sort(byName)];
}

export async function exampleStateTargets(shared: LangiumSharedServices, request: ExampleStateTargetsRequest): Promise<ExampleStateTargets> {
    try {
        const unsaved = buffers(request), unit = axiomsWith(shared, request.source, unsaved);
        if ('code' in unit) return problem(unit, request.source);
        const { theory, findings } = await theoryOf(shared, unit.root, unit.axioms, [], unsaved);
        if (!theory) return unreadable(findings, unit.root.uri.toString());
        return { status: 'targets', targets: availableTargets(theory.schema),
            contextual: request.at && contextualTarget(shared, theory.schema, request.source, request.at) };
    } catch (error) {
        return readError(error, request.source);
    }
}

const unreadable = (findings: readonly StateDiagnostic[], ontology: string): Problem => findings[0] ? problem(findings[0], ontology)
    : { status: 'problem', message: 'Tonto could not read the ontology and its axioms.' };

/** The linked ontology is current in the language server, and the editor supplies its axiom buffers. */
export async function exampleState(shared: LangiumSharedServices, request: ExampleStateRequest,
    canceled: () => boolean = () => false): Promise<ExampleStateResult> {
    if (canceled()) return { status: 'canceled' };
    try {
        const unsaved = buffers(request), unit = axiomsWith(shared, request.source, unsaved);
        if ('code' in unit) return problem(unit, request.source);
        const ontology = unit.root.uri.toString(), { where, state } = request;
        if (state !== undefined && standaloneOntology(state) !== unit.name) {
            return { status: 'stalled', message: 'This example belongs to another ontology. Create an example for the current ontology.' };
        }
        const { theory, findings } = await theoryOf(shared, unit.root, unit.axioms, [where], unsaved);
        if (canceled()) return { status: 'canceled' };
        if (!theory) return unreadable(findings, ontology);
        const options = { source: ontology.replace(/[^/]*$/, 'Witness.state'), where, axioms: unit.axioms, unsaved, deadline: performance.now() + 1000, canceled };
        const found = state === undefined ? await constructWitness(shared, theory, options) : await verifyWitness(shared, options, state);
        if (canceled()) return { status: 'canceled' };
        if (found.status !== 'constructed') return { status: found.status, message: found.message };
        const reads = new Set([request.source, ...publicationWorkspace(shared).selected([unit.root]).documents.map(d => d.uri.toString())]);
        for (const { source } of unit.axioms) reads.add(source);
        for (const { file } of theory.documents.values()) {
            const uri = uriOf(file);
            if (uri) reads.add(uri);
        }
        return { status: 'constructed', state: found.state, ontology, reads: [...reads], isDraft: unit.isDraft };
    } catch (error) {
        return readError(error, request.source);
    }
}
