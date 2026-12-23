import { EmptyFileSystem, URI } from 'langium';
import { isClassDeclaration, isExternalRelation, type Cardinality, type ClassDeclaration, type Model, type Relation } from '../generated/ast.js';
import { createTontoServices } from '../tonto-module.js';
import { getRelationSource } from '../utils/relations.js';
import { collectAncestors } from '../utils/generalizations.js';
import { formatBounds, getBounds } from '../validation/cardinality-checks.js';
import { fail, type Definition, type Input, type Location } from './syntax.js';
import type { Kind } from './expressions.js';

export class Slot {
    readonly data = new Map<string, Set<string>>();
    readonly bounds;
    readonly label;
    inverse?: Slot;
    equation?: Definition;

    constructor(readonly owner: string, readonly name: string | undefined,
        readonly target: string, readonly kind: Kind, cardinality?: Cardinality, readonly relation?: Relation) {
        this.bounds = cardinality ? getBounds(cardinality)! : { lower: 1, upper: 1 };
        this.label = cardinality ? formatBounds(cardinality) : '[1]';
    }

    add(subject: string, value: string): void {
        if (!this.data.has(subject)) this.data.set(subject, new Set());
        this.data.get(subject)!.add(value);
    }

    link(subject: string, value: string): void {
        this.add(subject, value);
        this.inverse?.add(value, subject);
    }

    read(subject: string): Set<string> {
        return this.data.get(subject) ?? new Set();
    }
}

export class Schema {
    readonly classes = new Map<string, ClassDeclaration>();
    readonly lineage = new Map<string, Set<string>>();
    readonly slots: Slot[] = [];
    readonly relations: Slot[] = [];
    readonly locations = new Map<string, Location>();
    readonly definitions = new Map<string, Definition>();
    readonly invariants: Definition[] = [];

    constructor(model: Model, ontology: Input, state: Input, axioms: Input) {
        for (const input of [ontology, state]) {
            for (const token of [...input.classifiers, ...input.individuals]) {
                if (this.locations.has(token.text)) fail(token, 'duplicate-name', `Duplicate declaration of ${token.text}.`);
                if (['true', 'false'].includes(token.text)) fail(token, 'reserved-name', `${token.text} is a literal.`);
                this.locations.set(token.text, token);
            }
        }
        const declarations = model.packages.flatMap(p => p.declarations);
        for (const type of declarations.filter(isClassDeclaration)) {
            this.classes.set(type.name, type);
            this.lineage.set(type.name, new Set([type.name, ...[...collectAncestors(type)].map(c => c.name)]));
            for (const attr of type.attributes) {
                const target = attr.type.$refText;
                if (target !== 'string' && target !== 'number' && target !== 'boolean') {
                    fail(this.locations.get(type.name)!, 'unsupported-datatype', `Cannot evaluate ${target} yet.`);
                }
                this.slots.push(new Slot(type.name, attr.name, target, target, attr.cardinality));
            }
            for (const relation of type.relations) this.relation(relation);
        }
        for (const relation of declarations.filter(isExternalRelation)) this.relation(relation);
        for (const def of [...ontology.definitions, ...axioms.definitions]) {
            const { at, owner, name } = def;
            if (owner) this.classifier(at, owner);
            if (def.kind === 'type') {
                const type = this.classifier(at, name);
                if (!['role', 'phase'].includes(type.stereotype)) {
                    fail(at, 'unsupported-definition', 'The preview supports iff on roles and phases.');
                }
                if (!type.specializes.length) fail(at, 'missing-domain', `${name} needs a supertype for its candidate domain.`);
                if (this.definitions.has(name)) fail(at, 'duplicate-definition', `Two definitions of ${name}.`);
                this.definitions.set(name, def);
            } else if (def.kind === 'attribute') {
                const slots = this.slots.filter(s => !s.relation && s.name === name && (!owner || s.owner === owner));
                if (slots.length !== 1) fail(at, 'unresolved-attribute', `Expected one attribute named ${name}.`);
                if (slots[0].equation) fail(at, 'duplicate-definition', `Two equations for ${name}.`);
                slots[0].equation = def;
            } else this.invariants.push(def);
        }
        // These associations are elaborated from ordinary membership and
        // mediation facts before any user-defined classification runs.
        for (const slot of this.relations) {
            const r = slot.relation!;
            if (!['material', 'instantiation'].includes(r.stereotype ?? '')) continue;
            for (const type of [slot.owner, slot.target, ...r.derivedFrom.map(ref => ref.$refText)]) {
                const def = this.definitions.get(type);
                if (def) fail(def.at, 'unsupported-dependency', `Cannot elaborate ${r.stereotype} with defined endpoint or ground ${type}.`);
            }
        }
    }

    private relation(r: Relation): void {
        const left = getRelationSource(r)!.name, right = r.target!.ref!.name;
        const start = r.$cstNode!.range.start;
        const at = { source: 'ontology', line: start.line + 1, column: start.character + 1 };
        if ((r.stereotype && !['instantiation', 'mediation', 'material'].includes(r.stereotype)) ||
            r.sourceMeta?.subsets || r.targetMeta?.subsets || r.sourceMeta?.redefines || r.targetMeta?.redefines ||
            !isClassDeclaration(getRelationSource(r)) || !isClassDeclaration(r.target?.ref) ||
            (r.stereotype === 'material' && r.derivedFrom.length !== 1)) {
            fail(at, 'unsupported-relation', `Unsupported relation between ${left} and ${right}.`);
        }
        const forward = new Slot(left, r.targetMeta?.name, right, 'entity', r.targetCardinality, r);
        const backward = new Slot(right, r.sourceMeta?.name, left, 'entity', r.sourceCardinality, r);
        forward.inverse = backward;
        backward.inverse = forward;
        this.relations.push(forward);
        this.slots.push(forward, backward);
    }

    entity(at: Location, name: string): Location {
        const location = this.locations.get(name);
        if (!location || (location.source === 'state' && ['ontology', 'axioms'].includes(at.source))) {
            fail(at, 'unresolved-reference', `Unknown entity ${name}.`);
        }
        return location;
    }

    classifier(at: Location, name: string): ClassDeclaration {
        this.entity(at, name);
        return this.classes.get(name) ?? fail(at, 'expected-classifier', `${name} is not a classifier.`);
    }

    association(at: Location, name: string): Slot {
        const matches = this.relations.filter(s => s.relation!.name === name);
        if (matches.length !== 1) fail(at, 'unresolved-relation', `Expected one relation named ${name}.`);
        return matches[0];
    }

    member(at: Location, types: Set<string>, name: string): Slot {
        const matches = this.slots.filter(s => s.name === name && types.has(s.owner));
        if (matches.length !== 1) fail(at, 'unresolved-member', `Expected one member ${name} on {${[...types].join(', ')}}.`);
        return matches[0];
    }
}

async function link(text: string, stateLine = Infinity): Promise<Model> {
    const { workspace } = createTontoServices(EmptyFileSystem).shared;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const doc = workspace.LangiumDocumentFactory.fromString<Model>(text, URI.parse('memory:///model.tonto'));
    workspace.LangiumDocuments.addDocument(doc);
    await workspace.DocumentBuilder.build([doc], { validation: true });
    const error = doc.diagnostics?.find(d => d.severity === 1);
    if (error) {
        const { line, character } = error.range.start;
        const state = line >= stateLine;
        fail({ source: state ? 'state' : 'ontology', line: line + 1 - (state ? stateLine : 0), column: character + 1 },
            String(error.code ?? 'structural-error'), typeof error.message === 'string' ? error.message : error.message.value);
    }
    return doc.parseResult.value;
}

export async function schemaFor(ontology: Input, state: Input, axioms: Input): Promise<Schema> {
    // A state-local declaration must never repair an unbound ontology name.
    let model = await link(ontology.structure);
    if (state.classifiers.length) {
        model = await link(ontology.structure + '\n' + state.structure, ontology.structure.split(/\r\n?|\n/).length);
    }
    return new Schema(model, ontology, state, axioms);
}
