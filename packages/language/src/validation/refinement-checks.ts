import type { AstNode, ValidationAcceptor } from 'langium';
import type { Attribute, ClassDeclaration, Relation, RelationEndMetaAttributes } from '../generated/ast.js';
import { isClassDeclaration, isRelation, isRelationEndMetaAttributes } from '../generated/ast.js';
import { attributeBounds, originsOf, qualifiedAttributeName, refinedBy } from '../utils/attributes.js';
import { collectAncestors, directSupertypes } from '../utils/generalizations.js';
import { getEndCardinality, getEndOwner, getEndSide, getEndType, isParthood, type RelationEndSide } from '../utils/relations.js';
import { formatBounds, getBounds } from './cardinality-checks.js';
import type { ReverseLookup } from './incoming-relations.js';
import { isEndTypeCompatible } from './relation-checks.js';
import { TIME_POINT_STEREOTYPES } from './attribute-checks.js';

/** The multiplicity of an attribute as it is written, or the one that nothing means. */
const written = ({ cardinality }: Attribute): string => cardinality ? formatBounds(cardinality) : '[1]';

/**
 * An attribute declared again in a more specific type is the attribute that
 * is inherited, and the second declaration can only narrow it.
 *
 * Every instance of the specific type is one of the general type, and what it
 * has for `id` it has once. Reading the second declaration as another
 * attribute gave one name two sets of values, and an axiom about one of them
 * said nothing about the other -- `unique id` in the general type did not
 * apply to the instances that had to have an `id`.
 */
export function checkAttributeRefines(attribute: Attribute, accept: ValidationAcceptor): void {
    const origins = originsOf(attribute), { name } = attribute;
    if (origins.length > 1) {
        const [first, ...others] = origins.map(origin => `"${qualifiedAttributeName(origin)}"`);
        accept('error',
            `"${name}" would refine ${first} and ${others.join(' and ')}, which are attributes of their own, each with its values. ` +
            'Declare it once in a type that all of them specialize, or give this attribute another name.',
            { node: attribute, property: 'name', code: 'attribute-refines-several' });
        return;
    }
    for (const general of refinedBy(attribute)) {
        const { lower, upper } = attributeBounds(attribute), outer = attributeBounds(general);
        const same = `"${name}" is the attribute that "${attribute.$container.name}" inherits from "${general.$container.name}", so both have the same values`;
        const type = attribute.type?.ref, generalType = general.type?.ref;
        if (type && generalType && !isEndTypeCompatible(type, generalType)) {
            accept('error',
                `${same}: "${type.name}" does not specialize "${generalType.name}". Write "${generalType.name}" or a type that specializes it, or give this attribute another name.`,
                { node: attribute, property: 'type', code: 'attribute-type-not-narrower' });
        }
        if (lower < outer.lower || upper > outer.upper) {
            accept('error',
                `${same}: ${written(attribute)} admits a number of them that the ${written(general)} of "${qualifiedAttributeName(general)}" excludes. Write a multiplicity within ${written(general)}.`,
                { node: attribute, property: attribute.cardinality ? 'cardinality' : 'name', code: 'attribute-multiplicity-not-narrower' });
        }
        if (general.isConst && !attribute.isConst) {
            accept('warning', `${same}, and they are "const". Mark it "const" here too.`,
                { node: attribute, property: 'name', code: 'const-not-propagated' });
        } else if (general.isAddOnly && !attribute.isConst && !attribute.isAddOnly) {
            accept('warning', `${same}, and they are "addOnly". Mark it "addOnly" or "const" here too.`,
                { node: attribute, property: 'name', code: 'add-only-not-propagated' });
        }
        if (general.isOrdered && !attribute.isOrdered) {
            accept('warning', `${same}, and they are "ordered". Mark it "ordered" here too.`,
                { node: attribute, property: 'name', code: 'ordered-not-propagated' });
        }
        if (general.isUnique && !attribute.isUnique) {
            accept('warning', `${same}, and no two instances share one of them. Mark it "unique" here too.`,
                { node: attribute, property: 'name', code: 'unique-not-propagated' });
        }
        for (const [index, stereotype] of attribute.stereotypes.entries()) {
            if (!(TIME_POINT_STEREOTYPES as readonly string[]).includes(stereotype) || general.stereotypes.includes(stereotype)) {
                continue;
            }
            accept('warning',
                `"@${stereotype}" says what "${name}" is, and it is the attribute of every "${general.$container.name}". Write "@${stereotype}" at "${qualifiedAttributeName(general)}", or give this attribute another name.`,
                { node: attribute, property: 'stereotypes', index, code: 'time-point-only-refined' });
        }
    }
}

/** An end of an association, whether or not it has a decorator. */
interface End {
    relation: Relation;
    side: RelationEndSide;
}

const metaOf = ({ relation, side }: End): RelationEndMetaAttributes | undefined => side === 'source' ? relation.sourceMeta : relation.targetMeta;
const endOf = (meta: RelationEndMetaAttributes): End => ({ relation: meta.$container, side: getEndSide(meta) ?? 'target' });

/** The end of the inverse declarations that is the same end. */
function sameEnds(lookup: ReverseLookup, { relation, side }: End): End[] {
    const other: RelationEndSide = side === 'source' ? 'target' : 'source';
    const inverses = [relation.inverseOf?.ref, ...lookup.referrers(relation).filter(isRelation).filter(one => one.inverseOf?.ref === relation)];
    return inverses.flatMap(inverse => inverse && inverse !== relation ? [{ relation: inverse, side: other }] : []);
}

/** Whether the model already says that the values at one end are among those at the other. */
function drawsFrom(lookup: ReverseLookup, specific: End, general: RelationEndMetaAttributes): boolean {
    const reached = [specific];
    // An array also visits what is added to it meanwhile.
    for (const end of reached) {
        const meta = metaOf(end);
        if (meta === general) {
            return true;
        }
        const next = [
            ...sameEnds(lookup, end),
            ...[meta?.subsets?.ref, meta?.redefines?.ref].flatMap(one => one ? [endOf(one)] : []),
            ...directSupertypes(end.relation).filter(isRelation).map(relation => ({ relation, side: end.side }))
        ];
        reached.push(...next.filter(one => !reached.some(({ relation, side }) => relation === one.relation && side === one.side)));
    }
    return false;
}

/** What an end may write about an inherited one without contradicting it. */
function clausesFor(end: RelationEndMetaAttributes, general: RelationEndMetaAttributes): Array<'subsets' | 'redefines'> {
    const [type, generalType] = [end, general].map(getEndType);
    const [inner, outer] = [end, general].map(one => {
        const cardinality = getEndCardinality(one);
        return cardinality ? getBounds(cardinality) : { lower: 1, upper: 1 };
    });
    if (end.subsets || end.redefines || !type || !generalType || !isEndTypeCompatible(type, generalType) || !inner || !outer
        || inner.upper > outer.upper || isParthood(end.$container) !== isParthood(general.$container)) {
        return [];
    }
    return inner.lower < outer.lower ? ['subsets'] : ['subsets', 'redefines'];
}

/** The inherited ends and attributes of a name, without those that a nearer class of the same lineage hides. */
function inheritedAs(lookup: ReverseLookup, owner: ClassDeclaration, name: string): Array<{ owner: ClassDeclaration; node: AstNode }> {
    const found = [...collectAncestors(owner)].filter(one => one !== owner).flatMap(ancestor => [
        ...ancestor.attributes.filter(attribute => attribute.name === name),
        ...lookup.touching(ancestor).flatMap(relation => [relation.sourceMeta, relation.targetMeta])
            .filter(end => end?.name === name && getEndOwner(end) === ancestor)
    ].map(node => ({ owner: ancestor, node: node as AstNode })));
    return found.filter(one => !found.some(other => other.owner !== one.owner && collectAncestors(other.owner).has(one.owner)));
}

/**
 * An end with the name of one that its class inherits, and nothing that says
 * how the two relate.
 *
 * They are two ends, unlike two declarations of one attribute: an end belongs
 * to an association of its own, with links of its own. So `(members)` in a
 * squad hides the `members` that it has as a team, and a path from a squad
 * leads to other people than a path from the team that it is. Which of the
 * two relations was meant is for the author to say.
 */
export function checkEndReusesInheritedName(
    lookup: ReverseLookup, locate: (node: AstNode) => string, end: RelationEndMetaAttributes, accept: ValidationAcceptor
): void {
    const owner = getEndOwner(end), { name } = end;
    if (!name || !owner || !isClassDeclaration(owner)) {
        return;
    }
    // Both declarations of an association can name the end, which is one mistake.
    if (end.$container.inverseOf?.ref && sameEnds(lookup, endOf(end)).some(one => metaOf(one)?.name === name)) {
        return;
    }
    const found = inheritedAs(lookup, owner, name)
        .filter(({ node }) => !isRelationEndMetaAttributes(node) || !drawsFrom(lookup, endOf(end), node));
    if (!found.length) {
        return;
    }
    const [{ owner: general, node }] = found, qualified = `${general.name}.${name}`;
    const clauses = isRelationEndMetaAttributes(node) ? clausesFor(end, node) : [];
    const advice = [
        ...clauses.includes('subsets') ? [`write "subsets ${qualified}" if its values are among those of that end`] : [],
        ...clauses.includes('redefines') ? [`"redefines ${qualified}" if they are the same`] : [],
        `${clauses.length ? 'or ' : ''}give it another name`
    ].join(', ');
    accept('warning',
        `"${owner.name}" inherits ${isRelationEndMetaAttributes(node) ? 'an end' : 'an attribute'} "${name}" from "${general.name}", and nothing relates this end to it, so this one hides it. ` +
        `${advice[0].toUpperCase()}${advice.slice(1)}.`,
        { node: end, property: 'name', code: 'end-hides-inherited', data: { general: locate(node), clauses } });
}

/** An attribute with the name of an inherited end, which it cannot refine. */
export function checkAttributeReusesEndName(lookup: ReverseLookup, attribute: Attribute, accept: ValidationAcceptor): void {
    const owner = attribute.$container, { name } = attribute;
    if (!name || !isClassDeclaration(owner)) {
        return;
    }
    const found = inheritedAs(lookup, owner, name).find(({ node }) => isRelationEndMetaAttributes(node));
    if (found) {
        accept('warning',
            `"${owner.name}" inherits an end "${name}" from "${found.owner.name}", and an attribute cannot narrow an end, so this one hides it. Give it another name.`,
            { node: attribute, property: 'name', code: 'end-hides-inherited', data: { clauses: [] } });
    }
}
