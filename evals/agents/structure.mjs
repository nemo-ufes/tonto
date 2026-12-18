import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { createTontoServices, getRelationSource, isClassDeclaration, isExternalRelation } from 'tonto-language';

/** Resolve the fixture just as the editor does. Text matches miss internal relations and accept comments. */
export async function checkStructure(scenario, workspace) {
    const { shared } = createTontoServices(NodeFileSystem);
    const { WorkspaceManager, LangiumDocuments } = shared.workspace;
    await WorkspaceManager.initializeWorkspace([{ name: scenario, uri: URI.file(workspace).toString() }]);
    const model = file => LangiumDocuments.getDocument(URI.file(join(workspace, file)))?.parseResult.value;
    const checks = [];
    const expect = (file, requirement, met) => checks.push({ file, requirement, pass: !!met });
    const file = { draft: 'hiring.tonto', repair: 'vehicles.tonto', workspace: 'sales.tonto' }[scenario];
    const ontology = { draft: 'hiring', repair: 'vehicles', workspace: 'shop' }[scenario];
    const shop = scenario === 'workspace';
    const entry = model(shop ? 'shop.tonto' : file);
    expect(shop ? 'shop.tonto' : file, 'ontology ' + ontology, entry?.ontologies[0]?.name === ontology);
    const declarations = path => model(path)?.packages.flatMap(pkg => pkg.declarations) ?? [];
    const local = declarations(file);
    const base = shop ? 'core.tonto' : file;
    const classifier = (path, name, stereotype) => {
        const found = declarations(path).find(one => isClassDeclaration(one) && one.name === name && one.stereotype === stereotype);
        expect(path, stereotype + ' ' + name, found);
        return found;
    };
    const relations = local.flatMap(one => isExternalRelation(one) ? [one] : isClassDeclaration(one) ? one.relations : []);
    if (scenario === 'repair') {
        const whole = classifier(file, 'Bicycle', 'kind');
        const part = classifier(file, 'Wheel', 'kind');
        const exact = (card, n) => card ? Number(card.lowerBound) === n && Number(card.upperBound ?? card.lowerBound) === n : n === 1;
        const links = relations.filter(one => one.stereotype === 'componenthood' &&
            [whole, part].includes(getRelationSource(one)) && [whole, part].includes(one.target?.ref));
        const link = links[0];
        const inverted = link?.isAggregationInverted;
        expect(file, 'each Bicycle has exactly two Wheels and each Wheel belongs to exactly one Bicycle',
            links.length === 1 && link.isAggregation !== inverted && getRelationSource(link) === (inverted ? part : whole)
            && link.target?.ref === (inverted ? whole : part)
            && exact(link.sourceCardinality, inverted ? 2 : 1) && exact(link.targetCardinality, inverted ? 1 : 2));
    } else {
        if (shop) {
            for (const name of ['core', 'sales']) {
                expect(name + '.tonto', 'preserve package and bundle in shop',
                    entry?.ontologies[0]?.bundles.some(b => b.name === name && b.location === '<' + name + '.tonto>')
                    && model(name + '.tonto')?.packages.some(pkg => pkg.name === name && pkg.owner === 'shop'));
            }
        }
        const person = classifier(base, 'Person', 'kind');
        const organization = classifier(base, 'Organization', 'kind');
        const role = (name, parent) => {
            const found = classifier(file, name, 'role');
            expect(file, name + ' specializes ' + parent?.name, found?.specializes.some(ref => ref.ref === parent));
            return found;
        };
        const first = role(shop ? 'Customer' : 'Employee', person);
        const second = shop ? organization : role('Employer', organization);
        const relator = classifier(file, shop ? 'Purchase' : 'Employment', 'relator');
        for (const target of [first, second]) {
            expect(file, relator?.name + ' mediates ' + target?.name, relator && target &&
                relations.some(one => one.stereotype === 'mediation' && getRelationSource(one) === relator && one.target?.ref === target));
        }
    }
    return checks;
}
