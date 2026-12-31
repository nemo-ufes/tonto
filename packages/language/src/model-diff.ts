import type { Reference } from 'langium';
import type { Difference, Reported } from './api.js';
import type { Cardinality, Classifier, Relation, RelationEndMetaAttributes } from './generated/ast.js';
import { isClassDeclaration, isEnumeration, isGeneralizationSet, isRelation, isRelationEndMetaAttributes } from './generated/ast.js';
import type { OntologyUnit } from './publication/workspace.js';
import { ownerOf } from './publication/workspace.js';
import { getDirectGeneralizations } from './utils/generalizations.js';
import { getEndOwner, getRelationSource, getRelationNotation } from './utils/relations.js';
import { getBounds } from './validation/cardinality-checks.js';
import { selfMediations, writeMultiplicity } from './validation/derivation-checks.js';
import type { ReverseLookup } from './validation/incoming-relations.js';
import { expandNatures } from './validation/stereotype-model.js';

export interface ModelChange {
    element: string;
    property: string;
    before: string | null;
    after: string | null;
    meaning?: string;
}

export function renderDifference({ changes, introduced, resolved, left }: Difference, diagnostics: (reports: Reported[]) => string,
    limit = Infinity): string {
    const summary = !changes ? 'Model changes unavailable because one or both versions have errors.'
        : changes.length === 0 ? 'No changes to the compared declarations.'
            : 'Model changes:\n' + [
                ...changes.slice(0, limit).map(change =>
                    `  ${change.element}  ${change.property}  ${change.before ?? 'absent'} → ${change.after ?? 'absent'}`
                    + (change.meaning ? `  ${change.meaning}` : '')),
                ...changes.length > limit ? [`... and ${changes.length - limit} more`] : []
            ].join('\n');
    const verdict = introduced.length > 0 ? 'This edit introduced something.'
        : resolved.length > 0 ? 'This edit resolved something and introduced nothing.'
            : 'This edit changed no diagnostic.';
    const sections = [['Introduced', introduced], ['Resolved', resolved], ['Left', left]] as const;
    return [summary, verdict, ...sections.flatMap(([title, reports]) => reports.length ? [`${title}:\n${diagnostics(reports)}`] : [])].join('\n\n');
}

type Properties = Record<string, string>;
export type ModelFacts = Map<string, Properties[]>;

function bounds(cardinality?: Cardinality): string {
    if (!cardinality) return '[1]';
    const value = getBounds(cardinality);
    return value ? writeMultiplicity(value) : '?';
}

function describe(entry: Properties): string {
    return Object.entries(entry).filter(([, value]) => value).map(([key, value]) => `${key} ${value}`).join(', ');
}

function list(values: Iterable<string>): string {
    return [...new Set(values)].sort().join(', ');
}

/** Freeze resolved names before the draft leaves and its references are invalidated. */
export function modelFacts(units: Set<OntologyUnit>, lookup: ReverseLookup): ModelFacts {
    const facts: ModelFacts = new Map();
    const put = (element: string, properties: Properties): void => {
        const entries = facts.get(element) ?? [];
        entries.push(Object.fromEntries(Object.entries(properties).filter(([, value]) => value)));
        facts.set(element, entries);
    };
    for (const unit of units) {
        const qualify = (type?: Classifier): string => {
            if (!type) return '?';
            const owner = ownerOf(type);
            return owner && owner !== unit ? `${owner.name}.${type.name}` : type.name;
        };
        const name = (ref?: Reference<Classifier | Relation | RelationEndMetaAttributes>): string => {
            const node = ref?.ref;
            if (!node) return ref?.$refText ?? '';
            if (isRelation(node)) return `${qualify(getRelationSource(node))}.${node.name}`;
            if (isRelationEndMetaAttributes(node)) return `${qualify(getEndOwner(node))}.${node.name}`;
            return qualify(node);
        };
        const end = (side: string, meta?: RelationEndMetaAttributes): Properties => ({
            [side + ' name']: meta?.name ?? '',
            [side + ' const']: meta?.isConst ? 'true' : '',
            [side + ' addOnly']: meta?.isAddOnly ? 'true' : '',
            [side + ' subsets']: name(meta?.subsets),
            [side + ' redefines']: name(meta?.redefines)
        });
        const relation = (one: Relation): void => {
            const source = qualify(getRelationSource(one));
            const target = name(one.target);
            const label = one.name ? `${source}.${one.name}` : `${source} → ${target}`;
            const ordered = selfMediations(lookup, one);
            put(`relation ${label}`, {
                stereotype: one.stereotype ? '@' + one.stereotype : '',
                source, target, whole: getRelationNotation(one).wholeEnd ?? '',
                'source multiplicity': bounds(one.sourceCardinality),
                'target multiplicity': bounds(one.targetCardinality),
                ...end('source', one.sourceMeta), ...end('target', one.targetMeta),
                specializes: name(one.specializes), inverseOf: name(one.inverseOf),
                derivedFrom: list(one.derivedFrom.map(name)),
                // Only the two roles of a self material relation depend on written order.
                ...Object.fromEntries((ordered ?? []).map((mediation, i) => [
                    i ? 'target mediation' : 'source mediation',
                    mediation.name ?? describe({
                        source: bounds(mediation.sourceCardinality), target: bounds(mediation.targetCardinality),
                        ...end('source', mediation.sourceMeta), ...end('target', mediation.targetMeta)
                    })
                ]))
            });
        };
        if (unit.declaration) put('ontology', { name: unit.name, namespace: unit.namespace ?? '',
            imports: list([...unit.dependencies].map(other => other.name)) });
        for (const pkg of unit.packages) {
            for (const one of pkg.declarations) {
                if (isRelation(one)) {
                    relation(one);
                } else if (isGeneralizationSet(one)) {
                    put('genset ' + one.name, {
                        general: name(one.general), specifics: list(one.specifics.map(name)),
                        categorizers: list(one.categorizers.map(name)),
                        complete: String(one.complete), disjoint: String(one.disjoint)
                    });
                } else {
                    put('classifier ' + one.name, {
                        natures: list(expandNatures(one.natures)),
                        ...isClassDeclaration(one) ? {
                            stereotype: one.stereotype, specializes: list(getDirectGeneralizations(one).map(qualify)),
                            isPowerType: one.isPowerType ? 'true' : '', instanceOf: name(one.instanceOf),
                            derivedFrom: list(one.derivedFrom.map(name))
                        } : {
                            stereotype: isEnumeration(one) ? 'enum' : 'datatype', specializes: list(one.specializes.map(name)),
                            literals: isEnumeration(one) ? list(one.literals.map(literal => literal.name)) : ''
                        }
                    });
                    for (const attr of one.attributes) {
                        put(`attribute ${one.name}.${attr.name}`, {
                            type: name(attr.type), multiplicity: bounds(attr.cardinality), stereotypes: list(attr.stereotypes),
                            ordered: attr.isOrdered ? 'true' : '', const: attr.isConst ? 'true' : '',
                            addOnly: attr.isAddOnly ? 'true' : '', unique: attr.isUnique ? 'true' : '', derived: attr.isDerived ? 'true' : ''
                        });
                    }
                    if (isClassDeclaration(one)) one.relations.forEach(relation);
                }
            }
        }
    }
    return facts;
}

/** Parallel unnamed relations share a key. Cancel exact matches before comparing a unique pair. */
export function changedFacts(before: ModelFacts, after: ModelFacts): ModelChange[] {
    const changes: ModelChange[] = [];
    for (const element of [...new Set([...before.keys(), ...after.keys()])].sort()) {
        const added = [...after.get(element) ?? []];
        const removed = (before.get(element) ?? []).filter(old => {
            const index = added.findIndex(next => JSON.stringify(next) === JSON.stringify(old));
            if (index === -1) return true;
            added.splice(index, 1);
            return false;
        });
        if (removed.length === 1 && added.length === 1) {
            const [old] = removed;
            const [next] = added;
            for (const property of new Set([...Object.keys(old), ...Object.keys(next)])) {
                if (old[property] !== next[property]) {
                    const meaning = explain(property, next);
                    changes.push({ element, property, before: old[property] ?? null, after: next[property] ?? null,
                        ...(meaning ? { meaning } : {}) });
                }
            }
        } else {
            for (const old of removed) changes.push({ element, property: 'declaration', before: describe(old), after: null });
            for (const next of added) changes.push({ element, property: 'declaration', before: null, after: describe(next) });
        }
    }
    return changes;
}

/** State what the declaration requires, without assuming that no other constraint applies. */
function explain(property: string, next: Properties): string | undefined {
    if (property === 'source multiplicity' || property === 'target multiplicity') {
        const source = property === 'source multiplicity';
        const [lower, upper] = next[property].slice(1, -1).split('..');
        const quantity = !upper ? 'exactly ' + lower : upper === '*' ? 'at least ' + lower : `${lower} to ${upper}`;
        const unit = !upper && lower === '1' ? 'instance' : 'instances';
        const owner = source ? next.target : next.source;
        const type = source ? next.source : next.target;
        if (lower === '0') return `Each ${owner} may relate to ${upper === '*' ? 'any number of' : 'up to ' + upper} `
            + `${upper === '1' ? 'instance' : 'instances'} of ${type}.`;
        return `Each ${owner} must relate to ${quantity} ${unit} of ${type}.`;
    }
    if (property === 'complete') return next.complete === 'true'
        ? 'The specifics must cover the general.' : 'This set no longer requires the specifics to cover the general.';
    if (property === 'disjoint') return next.disjoint === 'true'
        ? 'The specifics must be mutually exclusive.' : 'This set no longer requires mutually exclusive specifics.';
    if (property === 'const' || property.endsWith(' const')) return next[property]
        ? 'The property is fixed.' : 'This declaration no longer fixes the property.';
    if (property === 'derivedFrom' && !next.derivedFrom) return 'The declaration no longer names its ground.';
    if (property === 'stereotype' && next.stereotype === 'role') return 'Membership now depends on a relationship that may cease.';
    return undefined;
}
