import { GrammarUtils, type AstNode, type CstNode } from 'langium';
import { isAttribute, type ClassDeclaration, type RelationEndMetaAttributes } from '../generated/ast.js';
import { writeMultiplicity } from '../validation/derivation-checks.js';
import type { Vocabulary } from './link.js';
import type { Slot } from './schema.js';
import type { Edit } from './syntax.js';

const { findNodeForProperty } = GrammarUtils;

interface Bounds { lower: number; upper: number }

/** The changes to an ontology that a repair of its axioms can need. Its declarations say where they are written. */
export class OntologyEdits {
    constructor(private readonly vocabulary: Vocabulary, private readonly refinements: readonly Slot[]) {}

    private edit(node: AstNode, { range: { start, end } }: CstNode, newText: string): Edit {
        return { source: this.vocabulary.location(node).source, range: { start, end }, newText };
    }

    private before(node: AstNode, { range: { start } }: CstNode, newText: string): Edit {
        return { source: this.vocabulary.location(node).source, range: { start, end: start }, newText };
    }

    /** Take out a word, with the space after it. */
    private without(node: AstNode, word: CstNode): Edit {
        const space = /^[ \t]*/.exec(word.root.fullText.slice(word.end))![0].length, { start, end } = word.range;
        return { source: this.vocabulary.location(node).source, range: { start, end: { line: end.line, character: end.character + space } }, newText: '' };
    }

    /** Write how many values an attribute has, or an end. */
    multiplicity(slot: Slot, bounds: Bounds): Edit | undefined {
        const { relation } = slot, [attribute] = slot.declarations, text = writeMultiplicity(bounds);
        if (!relation) {
            // Whatever declares the attribute again has to stay within what it refines.
            const isWithin = (inner: Bounds, outer: Bounds) => inner.lower >= outer.lower && inner.upper <= outer.upper;
            if (!isAttribute(attribute) || slot !== slot.root && !isWithin(bounds, slot.root.bounds)) return undefined;
            if (this.refinements.some(s => s.root === slot.root && s.owner !== slot.owner && !isWithin(s.bounds, bounds))) return undefined;
            const written = attribute.cardinality?.$cstNode, type = findNodeForProperty(attribute.$cstNode, 'type')!;
            if (written) return this.edit(attribute, written, text);
            const { end } = type.range;
            return { source: this.vocabulary.location(attribute).source, range: { start: end, end }, newText: ' ' + text };
        }
        const isForward = slot === slot.forward, written = (isForward ? relation.targetCardinality : relation.sourceCardinality)?.$cstNode;
        if (written) return this.edit(relation, written, text);
        // The multiplicity stands between the line of the association and what else is said of the end.
        const next = isForward ? relation.targetMeta?.$cstNode ?? findNodeForProperty(relation.$cstNode, 'target') : this.line(relation);
        return next && this.before(relation, next, text + ' ');
    }

    /** Where the notation of an association begins. */
    private line(relation: NonNullable<Slot['relation']>): CstNode | undefined {
        const found = ['isAssociation', 'isAggregation', 'isAggregationInverted', 'name'].flatMap(p => findNodeForProperty(relation.$cstNode, p) ?? []);
        // A name can come before the diamond, and then follows a line of its own.
        const [first] = found.sort((a, b) => a.offset - b.offset);
        return first?.text.startsWith('--') || first?.text.startsWith('<') ? first : undefined;
    }

    /** Take out a flag of an attribute or an end. */
    unflagged(slot: Slot, flag: 'const' | 'addOnly' | 'derived' | 'ordered' | 'unique'): Edit | undefined {
        const { relation } = slot, [attribute] = slot.declarations;
        const property = { const: 'isConst', addOnly: 'isAddOnly', derived: 'isDerived', ordered: 'isOrdered', unique: 'isUnique' }[flag];
        const node = !relation ? attribute : slot === slot.forward ? relation.targetMeta : relation.sourceMeta;
        const word = node && findNodeForProperty(node.$cstNode, property);
        if (!node || !word) return undefined;
        const { name, subsets, redefines } = node as RelationEndMetaAttributes;
        return this.without(node, relation && !name && !subsets && !redefines ? node.$cstNode! : word);
    }

    /** Say that the value of an attribute never changes. */
    fixed(slot: Slot): Edit | undefined {
        const [attribute] = slot.declarations;
        if (!attribute || !isAttribute(attribute)) return undefined;
        const first = ['isUnique', 'isDerived', 'type'].flatMap(p => findNodeForProperty(attribute.$cstNode, p) ?? [])[0];
        return this.before(attribute, first, 'const ');
    }

    /** Say that no two instances share a value of an attribute. */
    unique(slot: Slot): Edit | undefined {
        const [attribute] = slot.declarations;
        if (!attribute || !isAttribute(attribute) || attribute.isUnique) return undefined;
        return this.before(attribute, ['isDerived', 'type'].flatMap(p => findNodeForProperty(attribute.$cstNode, p) ?? [])[0], 'unique ');
    }

    /** Take out a word that a declaration has for a property. */
    withoutWord(node: AstNode, property: string): Edit | undefined {
        const word = findNodeForProperty(node.$cstNode, property);
        return word && this.without(node, word);
    }

    stereotype(type: ClassDeclaration, stereotype: string): Edit | undefined {
        const word = findNodeForProperty(type.$cstNode, 'stereotype');
        return word && this.edit(type, word, stereotype);
    }

    /** Name an end that has none. */
    named(slot: Slot, name: string): Edit | undefined {
        const relation = slot.relation!, isForward = slot === slot.forward, meta = isForward ? relation.targetMeta : relation.sourceMeta;
        if (meta) {
            const flags = [meta.isConst && 'const ', meta.isAddOnly && 'addOnly '].filter(Boolean).join('');
            const rest = ['subsets', 'redefines'].flatMap(p => findNodeForProperty(meta.$cstNode, p) ? [` ${p} ${findNodeForProperty(meta.$cstNode, p)!.text}`] : []);
            return this.edit(relation, meta.$cstNode!, `(${flags}${name}${rest.join('')})`);
        }
        const next = isForward ? findNodeForProperty(relation.$cstNode, 'target') : relation.sourceCardinality?.$cstNode ?? this.line(relation);
        return next && this.before(relation, next, `(${name}) `);
    }
}
