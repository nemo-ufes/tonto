import type { AstNode, LangiumDocument } from 'langium';
import { AstUtils } from 'langium';
import type { Attribute, RelationEndTarget } from '../generated/ast.js';
import { isAttribute, isClassDeclaration } from '../generated/ast.js';
import { getBounds } from '../validation/cardinality-checks.js';
import { collectAncestors, directSupertypes } from './generalizations.js';

/** Everything above a class, a datatype or an enumeration, without itself. */
function above(type: RelationEndTarget): ReadonlySet<RelationEndTarget> {
    if (isClassDeclaration(type)) {
        return collectAncestors(type);
    }
    const found = new Set(directSupertypes(type));
    // A set also visits what is added to it meanwhile.
    for (const one of found) {
        for (const parent of directSupertypes(one)) {
            found.add(parent);
        }
    }
    return found;
}

const ownerOf = (attribute: Attribute): RelationEndTarget => attribute.$container as RelationEndTarget;

function inherited(attribute: Attribute): Attribute[] {
    const owner = ownerOf(attribute);
    return [...above(owner)].filter(type => type !== owner)
        .flatMap(type => type.attributes.find(other => other.name === attribute.name) ?? []);
}

/**
 * The declarations that this one refines: those of the same name in what its
 * owner specializes, without the ones that another of them refines already.
 *
 * An attribute is what its instances have values of, and a more specific type
 * has the values that it inherits. So a second declaration of the name is not
 * a second attribute. It says more about the one that is there.
 */
export function refinedBy(attribute: Attribute): Attribute[] {
    const all = inherited(attribute);
    return all.filter(one => !all.some(other => other !== one && above(ownerOf(other)).has(ownerOf(one))));
}

/**
 * Where the attribute is declared first. Several only if its owner inherits
 * attributes of this name from types that have none in common, which
 * `attribute-refines-several` reports.
 */
export function originsOf(attribute: Attribute): Attribute[] {
    const all = inherited(attribute), first = all.filter(one => !inherited(one).length);
    return first.length ? first : [attribute];
}

/** Every declaration of the attribute that this node declares, which share one name. Of any other node, only that one. */
export function declarationsOf(node: AstNode, documents: Iterable<LangiumDocument>): AstNode[] {
    if (!isAttribute(node)) {
        return [node];
    }
    const origins = originsOf(node);
    return [node, ...[...documents].flatMap(document => AstUtils.streamAst(document.parseResult.value).filter(isAttribute)
        .filter(other => other !== node && other.name === node.name && originsOf(other).some(origin => origins.includes(origin))).toArray())];
}

/** The multiplicity an attribute states, written or implied: nothing means one. */
export function attributeBounds({ cardinality }: Attribute): { lower: number; upper: number } {
    return cardinality && getBounds(cardinality) || { lower: 1, upper: 1 };
}

/** How the attribute is written as a reference: `Person.name`. */
export function qualifiedAttributeName({ $container, name }: Attribute): string {
    return `${$container.name}.${name}`;
}
