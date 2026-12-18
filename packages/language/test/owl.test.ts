import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import type { GufoResult } from '../src/gufo.js';
import { catalog } from '../src/cli/patterns.js';
import { canonicalPath } from '../src/utils/paths.js';
import { asOntology, withNamespace } from './in-ontology.js';
import { refersToGufo, statementsOf, withoutLiterals } from './turtle-statements.js';

const NAMESPACE = 'https://example.org/test';

/** One snippet in both exports, published at `<namespace>#`. */
async function both(source: string, options: { snapshot?: boolean } = {}, namespace = NAMESPACE): Promise<{ gufo: GufoResult; owl: GufoResult }> {
    const text = asOntology(withNamespace(source, `${namespace}#`));
    const session = new TontoSession();
    return {
        gufo: await session.gufoText(text, options),
        owl: await session.owlText(text, options)
    };
}

/** A document's statements, one line each (see turtle-statements.ts). */
function facts(turtle: string): string[] {
    return [...statementsOf(turtle)];
}

/** A restriction as `facts` spells it: its pairs in order, `rdf:type owl:Restriction` among them. */
function restriction(...pairs: string[]): string {
    return `[ ${[...pairs, 'rdf:type owl:Restriction'].sort().join(' ; ')} ]`;
}

function codes(result: GufoResult): string[] {
    return result.diagnostics.map(entry => entry.code);
}

/**
 * What the two exports share, compared triple by triple (section 6 of
 * docs/owl-mapping.md): the gUFO export less what refers to gUFO, against
 * the plain OWL export less what only it adds -- the disjointness of
 * natures, the declarations of its categorization properties and of
 * `xsd:date` and `xsd:time` -- with its categorization predicates read as
 * gUFO's, which they stand in for.
 */
function sharedDifference(gufo: string, owl: string): { onlyGufo: string[]; onlyOwl: string[] } {
    const fromGufo = statementsOf(gufo);
    const categorization = /^(\S+) \S+:(categorizes|partitions) (\S+)$/;
    const vocabulary = /^\S+:(categorizes|partitions) /;
    const shared = [...fromGufo].filter(statement => !refersToGufo(statement));
    const owlShared = [...statementsOf(owl)].flatMap(statement => {
        if (vocabulary.test(statement) || /^xsd:(date|time) rdf:type rdfs:Datatype$/.test(statement)) return [];
        if (/ owl:disjointWith /.test(statement) && !fromGufo.has(statement)) return [];
        const assertion = categorization.exec(withoutLiterals(statement));
        if (assertion) {
            const gufoForm = `${assertion[1]} gufo:${assertion[2]} ${assertion[3]}`;
            if (fromGufo.has(gufoForm)) return [];
        }
        return [statement];
    });
    const ownSet = new Set(owlShared);
    const sharedSet = new Set(shared);
    // The gUFO export's categorizations, found above by their plain form.
    const categorized = [...fromGufo].filter(statement => / gufo:(categorizes|partitions) /.test(statement));
    return {
        onlyGufo: shared.filter(statement => !ownSet.has(statement)),
        onlyOwl: [...owlShared.filter(statement => !sharedSet.has(statement)),
            ...categorized.filter(statement => {
                const [subject, predicate, object] = statement.split(' ');
                const local = predicate!.slice('gufo:'.length);
                return ![...statementsOf(owl)].some(each => {
                    const match = categorization.exec(each);
                    return match && match[1] === subject && match[2] === local && match[3] === object;
                });
            }).map(statement => `missing ${statement}`)]
    };
}

const roots: string[] = [];
function workspace(files: Record<string, string>): string {
    const root = canonicalPath(mkdtempSync(join(tmpdir(), 'tonto-owl-')));
    roots.push(root);
    for (const [name, source] of Object.entries(files)) {
        const path = join(root, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, source, 'utf8');
    }
    return root;
}

describe('the plain OWL export', () => {
    test('is the gUFO export without gUFO, for every pattern', async () => {
        for (const pattern of await catalog()) {
            const { gufo, owl } = await both(`package pattern\n${pattern.model}`, {},
                `https://example.org/patterns/${pattern.name}`);
            expect(owl.diagnostics.filter(entry => entry.severity === 'error'), pattern.name).toEqual([]);
            expect([...statementsOf(owl.turtle)].filter(refersToGufo), pattern.name).toEqual([]);
            expect(sharedDifference(gufo.turtle, owl.turtle), pattern.name).toEqual({ onlyGufo: [], onlyOwl: [] });
        }
    });

    test('is the gUFO export without gUFO, for every ontology of the corpus, snapshot layers too', async () => {
        const corpus = join(__dirname, 'fixtures', 'models');
        const session = new TontoSession({ workspace: [corpus] });
        const gufo = await session.gufoFiles([corpus], { snapshot: true });
        const owl = await session.owlFiles([corpus], { snapshot: true });
        expect(owl.diagnostics.filter(entry => entry.severity === 'error')).toEqual([]);
        expect(owl.files.map(file => file.file).sort()).toEqual(gufo.files.map(file =>
            file.file.replace(/(\.snapshot|\.shapes)?\.ttl$/, '.owl$1.ttl')).sort());
        for (const file of owl.files) {
            const counterpart = gufo.files.find(each => each.ontology === file.ontology)!;
            expect([...statementsOf(file.content)].filter(refersToGufo), file.file).toEqual([]);
            expect(sharedDifference(counterpart.content, file.content), file.file).toEqual({ onlyGufo: [], onlyOwl: [] });
        }
    });

    test('mentions gUFO only in text, and the plain OWL command in its provenance', async () => {
        const { owl } = await both('package p\n/// Not a gufo:Kind, though gUFO would say so.\nkind Person\n');
        expect(owl.turtle).not.toContain('@prefix gufo:');
        expect(owl.turtle).not.toContain('<http://purl.org/nemo/gufo#>');
        expect(owl.turtle).toContain('gufo:Kind, though');
        expect(owl.turtle).toContain('# Written by `tonto owl`');
        expect(owl.files.map(file => file.file)).toEqual(['p.owl.ttl']);
    });

    test('says once per ontology that it states no UFO semantics, and reports under its own codes', async () => {
        const { gufo, owl } = await both('package p\nkind Person\nrole Student specializes Person\nevent Lecture\n'
            + '@change relation Person -- [0..*] Lecture\n');
        expect(codes(owl).filter(code => code === 'owl-no-ufo-semantics')).toHaveLength(1);
        expect(owl.diagnostics.find(entry => entry.code === 'owl-no-ufo-semantics')?.severity).toBe('information');
        expect(codes(owl).every(code => code.startsWith('owl-'))).toBe(true);
        expect(codes(gufo)).toContain('gufo-no-counterpart');
        expect(codes(gufo)).not.toContain('gufo-no-ufo-semantics');
        // Nothing of gUFO's to miss: the change has no superproperty in either.
        expect(owl.diagnostics.map(entry => entry.message).join(' ')).not.toContain('gUFO superproperty');
    });

    test('refuses a model with errors under its own code', async () => {
        const { owl } = await both('package p\nkind Person specializes Nothing\n');
        expect(codes(owl)[0]).toBe('owl-model-has-errors');
    });

    test('declares xsd:date and xsd:time where it uses them, as gUFO did for the gUFO export', async () => {
        const { gufo, owl } = await both('package p\nkind Person {\n    @begin birthDate: const date\n    wakesAt: time\n}\n');
        expect(owl.turtle).toContain('xsd:date a rdfs:Datatype .');
        expect(owl.turtle).toContain('xsd:time a rdfs:Datatype .');
        expect(gufo.turtle).not.toContain('a rdfs:Datatype .\n\nxsd:');
        const { owl: none } = await both('package p\nkind Person {\n    @begin born: const datetime\n}\n');
        expect(none.turtle).not.toContain('rdfs:Datatype');
    });

    test('says when a derivation or participation carried up is not exported', async () => {
        const { owl } = await both('package p\nkind Person\nquality Height {\n    @characterization [1] -- [1] (const) Person\n}\n'
            + '@comparative relation Person [*] -- tallerThan -- [*] Person derivedFrom Height\n'
            + 'event Conference {\n    @structural (const) [1] <>-- [2..*] (const) Meeting\n}\nevent Meeting\n'
            + '@participation relation Person (const) [1..*] -- attended -- [1..*] (const) Meeting\n');
        expect(owl.diagnostics.filter(entry => entry.severity === 'error')).toEqual([]);
        const notes = owl.diagnostics.filter(entry => entry.code === 'owl-no-counterpart').map(entry => entry.message);
        expect(notes.join(' ')).toContain('The derivation of this relation from "Height" is not exported');
        expect(notes.join(' ')).toContain('That a Person took part in a Conference, having taken part in a part of one, is not exported');
    });
});

describe('the disjointness of natures, in the plain OWL export', () => {
    const employment = 'package p\nkind Person\ncategory Agent of functional-complexes\nkind Organization specializes Agent\n'
        + 'relator Employment {\n    @mediation [0..*] -- [1] (const) Employee\n    @mediation [0..*] -- [1] (const) Employer\n}\n'
        + 'role Employee specializes Person\nrole Employer specializes Organization\n';

    test('separates a category from a relator, which gUFO separates by their natures', async () => {
        const { gufo, owl } = await both(employment);
        expect(facts(owl.turtle)).toContain('p:Agent owl:disjointWith p:Employment');
        expect(gufo.turtle).not.toContain('owl:disjointWith');
    });

    test('states only the minimal pairs, ancestors first', async () => {
        const { owl } = await both('package p\ncategory Thing of functional-complexes, collectives\n'
            + 'category Agent of functional-complexes\ncategory Group of collectives specializes Thing\n'
            + 'kind Person specializes Agent\ncollective Crowd specializes Group\n');
        const disjoint = facts(owl.turtle).filter(statement => statement.includes('owl:disjointWith'));
        // Person and Crowd are ultimate sortals, separated already; Agent and
        // Group by their natures; Thing overlaps both, and nothing below the
        // pair is stated again.
        expect(disjoint).toEqual(['p:Agent owl:disjointWith p:Group']);
    });

    test('reads natures as the validator does: a bare class and an unrestricted category exclude nothing', async () => {
        const { owl } = await both('package p\nclass Anything\ncategory Whatever\nevent Lecture\nroleMixin Party\n'
            + 'phaseMixin Stage\nsituation Weather\ndatatype Code\n');
        const disjoint = facts(owl.turtle).filter(statement => statement.includes('owl:disjointWith'));
        expect(disjoint.some(statement => statement.includes('p:Anything'))).toBe(false);
        expect(disjoint.some(statement => statement.includes('p:Whatever'))).toBe(false);
        // A role mixin or phase mixin classifies endurants by its stereotype alone.
        expect(disjoint).toContain('p:Lecture owl:disjointWith p:Party');
        expect(disjoint).toContain('p:Lecture owl:disjointWith p:Stage');
        expect(disjoint).toContain('p:Party owl:disjointWith p:Weather');
    });

    test('tells events from processes, which gUFO does not', async () => {
        const { gufo, owl } = await both('package p\ncategory Happening of events\ncategory Ongoing of processes\n');
        expect(facts(owl.turtle)).toContain('p:Happening owl:disjointWith p:Ongoing');
        expect(gufo.turtle).not.toContain('owl:disjointWith');
    });

    test('leaves out the disjointness of phases, which a life passes through', async () => {
        const { owl } = await both('package p\nkind Person\nphase Child specializes Person\nphase Adult specializes Person\n'
            + 'disjoint complete genset byAge {\n    general Person\n    specifics Child, Adult\n}\n');
        expect(owl.turtle).not.toContain('owl:disjointWith');
        expect(owl.turtle).not.toContain('owl:AllDisjointClasses');
        expect(codes(owl)).toContain('owl-disjointness-not-expressible');
    });

    test('is stated by the importing ontology, for its own classes against those it imports', async () => {
        const root = workspace({
            'a.tonto': '/// @namespace https://example.org/a#\nontology a\nkind Person\ncategory Agent of functional-complexes\n',
            'b.tonto': '/// @namespace https://example.org/b#\nontology b\nimport a from <a.tonto>\n'
                + 'relator Employment {\n    @mediation [0..*] -- [1] (const) Employee\n    @mediation [0..*] -- [1] (const) a.Person\n}\n'
                + 'role Employee specializes a.Person\nkind Dog\nsubkind Puppy specializes Dog\n'
        });
        const session = new TontoSession({ workspace: [root] });
        const owl = await session.owlFiles([join(root, 'a.tonto'), join(root, 'b.tonto')]);
        expect(owl.diagnostics.filter(entry => entry.severity === 'error')).toEqual([]);
        const b = owl.files.find(file => file.file === 'b.owl.ttl')!.content;
        const a = owl.files.find(file => file.file === 'a.owl.ttl')!.content;
        const disjoint = facts(b).filter(statement => statement.includes('owl:disjointWith'));
        expect(disjoint).toContain('a:Agent owl:disjointWith b:Employment');
        expect(disjoint).toContain('a:Person owl:disjointWith b:Employment');
        // Two kinds of one nature in two ontologies: neither format separates them.
        expect(disjoint.some(statement => statement.includes('b:Dog') && statement.includes('a:Person'))).toBe(false);
        // A stays as it was: nothing about B's classes.
        expect(a).not.toContain('Employment');

        // An unrelated ontology in the workspace changes neither document.
        writeFileSync(join(root, 'c.tonto'), '/// @namespace https://example.org/c#\nontology c\nrelator Contract {\n'
            + '    @mediation [0..*] -- [1] (const) Party\n    @mediation [0..*] -- [1] (const) Other\n}\nkind Party\nkind Other\n');
        const again = await new TontoSession({ workspace: [root] }).owlFiles([join(root, 'a.tonto'), join(root, 'b.tonto')]);
        expect(again.files.map(file => file.content)).toEqual(owl.files.map(file => file.content));
    });

    test('counts an axiom an imported ontology states, through an imported ancestor', async () => {
        const root = workspace({
            'a.tonto': '/// @namespace https://example.org/a#\nontology a\ncategory Agent of functional-complexes\n'
                + 'category Happening of events\n',
            'b.tonto': '/// @namespace https://example.org/b#\nontology b\nimport a from <a.tonto>\n'
                + 'kind Person specializes a.Agent\nevent Lecture specializes a.Happening\n'
        });
        const owl = await new TontoSession({ workspace: [root] }).owlFiles([join(root, 'a.tonto'), join(root, 'b.tonto')]);
        const a = owl.files.find(file => file.file === 'a.owl.ttl')!.content;
        const b = owl.files.find(file => file.file === 'b.owl.ttl')!.content;
        expect(facts(a)).toContain('a:Agent owl:disjointWith a:Happening');
        // Person and Lecture are below the pair A states, and B imports it.
        expect(b).not.toContain('owl:disjointWith');
    });
});

describe('instantiation, in both exports', () => {
    const partition = 'package p\nkind Person\ntype PersonBySex\nsubkind Man (instanceOf PersonBySex) specializes Person\n'
        + 'subkind Woman (instanceOf PersonBySex) specializes Person\n'
        + 'disjoint complete genset bySex {\n    general Person\n    specifics Man, Woman\n}\n';

    test('gives a named instantiation its property, beside the partition it states', async () => {
        const { gufo, owl } = await both(`${partition}/// Which of the sexes a person is.\n`
            + '@instantiation relation Person [1..*] -- hasSex -- [1] (const) PersonBySex\n', { snapshot: true });
        for (const [name, result, partitions] of [['gUFO', gufo, 'gufo:partitions'], ['plain OWL', owl, 'p:partitions']] as const) {
            const core = facts(result.files[0]!.content);
            expect(core, name).toEqual(expect.arrayContaining([
                'p:Person.hasSex rdf:type owl:ObjectProperty',
                'p:Person.hasSex rdf:type owl:FunctionalProperty',
                'p:Person.hasSex rdfs:comment "Which of the sexes a person is."',
                'p:Person.hasSex rdfs:domain p:Person',
                'p:Person.hasSex rdfs:range p:PersonBySex',
                `p:PersonBySex ${partitions} p:Person`,
                // The higher end is const and Person rigid: exactly one, for life.
                `p:Person rdfs:subClassOf ${restriction('owl:onClass p:PersonBySex', 'owl:onProperty p:Person.hasSex',
                    'owl:qualifiedCardinality "1"^^xsd:nonNegativeInteger')}`,
                `p:PersonBySex rdfs:subClassOf ${restriction('owl:onProperty [ owl:inverseOf p:Person.hasSex ]', 'owl:someValuesFrom p:Person')}`
            ]));
            // Not below categorizes: the property is one level down.
            expect(core.filter(statement => statement.startsWith('p:Person.hasSex rdfs:subPropertyOf')), name).toEqual([]);
            const snapshot = result.files.find(file => file.snapshot && !file.shapes)!.content;
            expect(snapshot, name).not.toContain('Person.hasSex');
            const shapes = facts(result.files.find(file => file.shapes)!.content).join('\n');
            expect(shapes, name).toContain('sh:maxCount 1 ; sh:minCount 1 ; sh:name "hasSex" ; sh:path p:Person.hasSex');
            expect(shapes, name).toContain('sh:minCount 1 ; sh:name "hasSex" ; sh:path [ sh:inversePath p:Person.hasSex ]');
            expect(codes(result), name).not.toContain(name === 'gUFO' ? 'gufo-no-counterpart' : 'owl-no-counterpart');
        }
    });

    test('mints the name of an unnamed instantiation from its stem, Odell and Cardelli alike', async () => {
        const { gufo, owl } = await both('package p\nkind Person\ntype AgePhase\nphase Child (instanceOf AgePhase) specializes Person\n'
            + 'phase Adult (instanceOf AgePhase) specializes Person\n'
            + 'disjoint complete genset byAge {\n    general Person\n    specifics Child, Adult\n}\n'
            + '@instantiation relation Person [1..*] -- [1] AgePhase\n'
            + 'kind Car\ntype CarType isPowerType\n@instantiation relation Car [1..*] -- [1..*] CarType\n', { snapshot: true });
        for (const result of [gufo, owl]) {
            const core = facts(result.files[0]!.content);
            expect(core).toEqual(expect.arrayContaining([
                'p:Person.instantiatesAgePhase rdf:type owl:ObjectProperty',
                'p:Person.instantiatesAgePhase rdfs:label "Person.instantiatesAgePhase"',
                'p:Car.instantiatesCarType rdf:type owl:ObjectProperty',
                // A phase is left, so the core states the minimum only.
                `p:Person rdfs:subClassOf ${restriction('owl:onProperty p:Person.instantiatesAgePhase', 'owl:someValuesFrom p:AgePhase')}`,
                // Cardelli: the closure as instances.
                'p:Car rdf:type p:CarType'
            ]));
            expect(core).not.toContain('p:Person.instantiatesAgePhase rdf:type owl:FunctionalProperty');
            // Cardelli: no categorization.
            expect(core.filter(statement => /^p:CarType \S+:(categorizes|partitions)/.test(statement))).toEqual([]);
            const snapshot = facts(result.files.find(file => file.snapshot && !file.shapes)!.content);
            expect(snapshot).toEqual(expect.arrayContaining([
                `p:Person rdfs:subClassOf ${restriction('owl:onClass p:AgePhase', 'owl:onProperty p:Person.instantiatesAgePhase',
                    'owl:maxQualifiedCardinality "1"^^xsd:nonNegativeInteger')}`,
                'p:Person.instantiatesAgePhase rdf:type owl:FunctionalProperty'
            ]));
        }
    });

    test('takes part in the property hierarchy as any relation does', async () => {
        const { gufo, owl } = await both('package p\nkind Person\ntype PersonType\n'
            + '@instantiation relation Person [*] -- classifiedAs -- [*] PersonType\n'
            + '@instantiation relation Person [*] -- primarilyAs -- [0..1] PersonType specializes classifiedAs\n');
        for (const result of [gufo, owl]) {
            expect(facts(result.turtle)).toContain('p:Person.primarilyAs rdfs:subPropertyOf p:Person.classifiedAs');
        }
    });

    test('is checked for clashes with the rest, with its minted name', async () => {
        const reported = await new TontoSession().validateText(asOntology(
            'package p\nkind Person {\n    instantiatesPersonType: string\n}\ntype PersonType\n'
            + '@instantiation relation Person [*] -- [*] PersonType\n'));
        expect(reported.map(entry => entry.code)).toContain('namespace-member-clash');
    });

    test('claims its minted name only where a property is written for it', async () => {
        // Within one ontology a literal datatype has no attribute to clash
        // with -- one would make it structured -- so the attribute is that of
        // another ontology's class of the same name.
        const root = workspace({
            'a.tonto': '/// @namespace https://example.org/a#\nontology a\ndatatype Code\nkind Thing\n',
            'b.tonto': '/// @namespace https://example.org/b#\nontology b\nimport a from <a.tonto>\n'
                + 'type CodeKind\ntype ThingKind\n'
                + 'kind Code {\n    instantiatesCodeKind: string\n}\nkind Thing {\n    instantiatesThingKind: string\n}\n'
                + '@instantiation relation a.Code [*] -- [1] CodeKind\n@instantiation relation a.Thing [*] -- [1] ThingKind\n'
        });
        const reported = await new TontoSession({ workspace: [root] }).validateFiles([join(root, 'b.tonto')]);
        const clashes = reported.filter(entry => entry.code === 'namespace-member-clash').map(entry => entry.message);
        expect(clashes.length).toBeGreaterThan(0);
        expect(clashes.every(message => message.includes('"Thing.instantiatesThingKind"'))).toBe(true);
    });

    test('maps an instantiation from a structured datatype or an enumeration, and says why not from a literal one', async () => {
        const { gufo, owl } = await both('package p\ndatatype Money { amount: const number }\nenum Color { Red, Green }\n'
            + 'datatype Code\ntype MoneyKind\ntype ColorKind\ntype CodeKind\n'
            + '@instantiation relation Money [*] -- [1] MoneyKind\n@instantiation relation Color [*] -- [1..*] ColorKind\n'
            + '@instantiation relation Code [*] -- [1] CodeKind\n');
        for (const [result, ns] of [[gufo, 'gufo'], [owl, 'p']] as const) {
            const core = facts(result.turtle);
            expect(core).toEqual(expect.arrayContaining([
                'p:Money.instantiatesMoneyKind rdf:type owl:ObjectProperty',
                'p:Color.instantiatesColorKind rdf:type owl:ObjectProperty',
                `p:MoneyKind ${ns}:partitions p:Money`,
                `p:ColorKind ${ns}:categorizes p:Color`
            ]));
            expect(result.turtle).not.toContain('Code.instantiates');
            expect(core.filter(statement => /^p:CodeKind \S+:(categorizes|partitions)/.test(statement))).toEqual([]);
            const literal = result.diagnostics.find(entry => entry.message.includes('"Code" is a literal datatype'));
            expect(literal?.code).toBe(ns === 'gufo' ? 'gufo-no-counterpart' : 'owl-no-counterpart');
        }
    });
});

describe('the plain OWL export\'s options', () => {
    test('ignore the direct specializations, which only gufoshapes reads', async () => {
        const source = asOntology(withNamespace('package p\nkind Person\nclass Agentive of functional-complexes specializes Person\n'
            + 'subkind Worker specializes Agentive\n', `${NAMESPACE}#`));
        const session = new TontoSession();
        const asked = await session.owlText(source, { directSpecializations: true });
        expect(asked.turtle).toBe((await session.owlText(source)).turtle);
        // Where the gUFO export writes one.
        expect((await session.gufoText(source, { directSpecializations: true })).turtle)
            .not.toBe((await session.gufoText(source)).turtle);
    });
});

describe('the plain OWL export\'s categorization properties', () => {
    test('are one pair per ontology, whatever its packages, under its own namespace', async () => {
        const root = workspace({
            'shop.tonto': '/// @namespace https://example.org/shop/\nontology shop bundles\n    one from <one.tonto>\n    two from <two.tonto>\n',
            'one.tonto': 'package one in shop\nkind Person\ntype PersonType\n@instantiation relation Person [*] -- [*] PersonType\n',
            'two.tonto': 'package two in shop\nuse one\ntype AgePhase\nphase Child (instanceOf AgePhase) specializes one.Person\n'
                + 'phase Adult (instanceOf AgePhase) specializes one.Person\n'
                + 'disjoint complete genset byAge {\n    general one.Person\n    categorizer AgePhase\n    specifics Child, Adult\n}\n'
        });
        const owl = await new TontoSession({ workspace: [root] }).owlFiles([join(root, 'shop.tonto')]);
        expect(owl.diagnostics.filter(entry => entry.severity === 'error')).toEqual([]);
        const core = facts(owl.turtle);
        expect(core.filter(statement => statement.endsWith('rdfs:label "categorizes"'))).toHaveLength(1);
        expect(core).toEqual(expect.arrayContaining([
            'shop:categorizes rdf:type owl:ObjectProperty',
            'shop:partitions rdf:type owl:ObjectProperty',
            'shop:partitions rdfs:subPropertyOf shop:categorizes',
            'shop:categorizes rdfs:isDefinedBy <https://example.org/shop>',
            'shop:AgePhase shop:partitions shop:Person',
            'shop:PersonType shop:categorizes shop:Person'
        ]));
    });

    test('are declared only where an ontology categorizes', async () => {
        const { owl } = await both('package p\nkind Person\n');
        expect(owl.turtle).not.toContain('categorizes');
        expect(owl.turtle).not.toContain('partitions');
    });

    test('clash with a term of the same IRI, and only of the same IRI', async () => {
        const categorizing = 'type PersonType\nkind Person\n@instantiation relation Person [*] -- [*] PersonType\n';
        const { owl } = await both(`package p\nkind categorizes\n${categorizing}`);
        const collision = owl.diagnostics.find(entry => entry.code === 'owl-iri-collision');
        expect(collision?.message).toContain(`<${NAMESPACE}#categorizes>`);
        const root = workspace({
            'a.tonto': '/// @namespace https://example.org/a#\nontology a\nkind categorizes\nkind partitions\n',
            'b.tonto': `/// @namespace https://example.org/b#\nontology b\nimport a from <a.tonto>\n${categorizing}`
        });
        const separate = await new TontoSession({ workspace: [root] }).owlFiles([join(root, 'b.tonto')]);
        expect(separate.diagnostics.filter(entry => entry.severity === 'error')).toEqual([]);
        // The gUFO export has no such property to clash with.
        const { gufo } = await both(`package p\nkind categorizes\n${categorizing}`);
        expect(gufo.diagnostics.filter(entry => entry.severity === 'error')).toEqual([]);
    });
});
