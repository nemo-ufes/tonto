import type { ValidationAcceptor } from 'langium';
import type { Attribute, Datatype, Enumeration, RelationEndTarget } from '../generated/ast.js';
import { isClassDeclaration, isEnumeration } from '../generated/ast.js';
import { classifiesOnly } from '../utils/nature-reasoning.js';
import { directSupertypes } from '../utils/generalizations.js';
import { getBounds } from './cardinality-checks.js';

type DatatypeLike = Datatype | Enumeration;

export function checkDatatypeNatureRestriction(datatype: DatatypeLike, accept: ValidationAcceptor): void {
    const invalid = datatype.natures.filter(n => n !== 'abstract-individuals');
    if (invalid.length > 0) {
        accept('error', `A datatype classifies abstract individuals, so its "of" clause cannot say ${invalid.join(', ')}.`, {
            node: datatype,
            property: 'natures',
            code: 'datatype-nature-not-abstract'
        });
    }
}

/** An enumeration with no literals has no instances and cannot be used. */
export function checkEnumerationHasLiterals(enumeration: Enumeration, accept: ValidationAcceptor): void {
    if (enumeration.literals.length === 0) {
        accept('warning', `Enumeration "${enumeration.name}" declares no literals, so it has no possible values.`, {
            node: enumeration,
            property: 'name',
            code: 'enum-without-literals'
        });
    }
}

/**
 * A datatype whose attributes lead back to itself describes an
 * infinitely-nested value, which can never be instantiated. Reported on the
 * datatype that closes the cycle.
 *
 * Only through attributes that must be there. `datatype Node { next: Node
 * [0..1] }` is a linked list and `{ children: Node [0..*] }` is a tree: both
 * are finite, because the recursion stops wherever the optional part is left
 * out, and following every attribute regardless of its multiplicity rejected
 * the two commonest recursive shapes there are. A derived attribute is
 * computed rather than held, so it nests nothing either.
 */
export function checkNoDatatypeAttributeCycle(datatype: DatatypeLike, accept: ValidationAcceptor): void {
    const path = findAttributeCycle(datatype, datatype, new Set());
    if (!path) return;
    const first = path[0];
    const inherited = first.$container !== datatype
        ? `"${datatype.name}" inherits "${first.name}" from "${first.$container.name}". ` : '';
    const steps = (path.length === 1 ? 'its attribute ' : '') + path.map(attribute => `"${attribute.name}"`).join(', then ');
    accept('error', inherited + `Datatype "${datatype.name}" contains itself through ${steps}, requiring infinite nesting. Make an attribute optional if nesting may stop there.`, {
        node: datatype, property: 'name', code: 'datatype-attribute-cycle'
    });
}

/** Whether a value of the datatype always holds one of these. */
function mustBeThere(attribute: Attribute): boolean {
    if (attribute.isDerived) {
        return false;
    }
    const bounds = attribute.cardinality ? getBounds(attribute.cardinality) : { lower: 1, upper: 1 };
    return !bounds || bounds.lower >= 1;
}

function findAttributeCycle(current: DatatypeLike, start: DatatypeLike, visited: Set<DatatypeLike>): Attribute[] | undefined {
    if (visited.has(current)) return undefined;
    visited.add(current);
    // Inheritance contributes attributes, never a containment step of its own.
    const owners = new Set<RelationEndTarget>([current]);
    for (const owner of owners) {
        for (const parent of directSupertypes(owner)) owners.add(parent);
        for (const attribute of owner.attributes) {
            const type = attribute.type?.ref;
            if (!type || !mustBeThere(attribute)) continue;
            if (type === start) return [attribute];
            const rest = findAttributeCycle(type, start, visited);
            if (rest) return [attribute, ...rest];
        }
    }
    return undefined;
}

/**
 * Whether the values of the one can all be values of the other. An enumeration
 * has exactly its own literals, so nothing else is among them and they are
 * among no others: a literal is no text, and has no attributes. A class of
 * abstract individuals says nothing of what its instances look like, so either
 * can stand below one.
 */
export function mayValueTypeSpecialize(specific: DatatypeLike, general: RelationEndTarget): boolean {
    return isClassDeclaration(general) ? classifiesOnly(general, 'abstract-individuals')
        : !isEnumeration(specific) && !isEnumeration(general);
}

export function checkDatatypeSpecializationTarget(datatype: DatatypeLike, accept: ValidationAcceptor): void {
    datatype.specializes.forEach((ref, index) => {
        const target = ref.ref;
        if (!target || mayValueTypeSpecialize(datatype, target)) {
            return;
        }
        if (!isClassDeclaration(target)) {
            accept(
                'error',
                isEnumeration(datatype)
                    ? `"${datatype.name}" cannot specialize "${target.name}". The values of an enumeration are exactly its own literals, and none of them is a value of "${target.name}". To group it with other types of values, let it specialize a class of abstract individuals.`
                    : `"${datatype.name}" cannot specialize "${target.name}". The values of an enumeration are exactly its own literals, and they are the values of no other type. Use "${target.name}" itself, and say in an axiom which of its literals are meant.`,
                { node: datatype, property: 'specializes', code: 'enumeration-specialization', index }
            );
            return;
        }
        // Asked of the natures, not the stereotype: `abstractum` is the
        // stereotype for abstract individuals, and a `class of
        // abstract-individuals` or a `category` restricted to them classifies
        // the same things.
        accept(
            'error',
            `"${datatype.name}" can only specialize a class whose instances are abstract individuals -- an "abstractum", or a class restricted to "abstract-individuals" -- not "${target.name}".`,
            { node: datatype, property: 'specializes', code: 'datatype-specializes-non-abstract', index }
        );
    });
}
