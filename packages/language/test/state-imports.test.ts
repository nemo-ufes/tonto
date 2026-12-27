import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { TextDocument, URI } from 'langium';
import { describe, expect, test, vi } from 'vitest';
import { TontoSession } from '../src/api.js';
import { run } from '../src/cli/index.js';
import { NodeFileSystem } from 'langium/node';
import { createTontoServices } from '../src/index.js';
import { standaloneSymbols } from '../src/lsp/standalone-completion.js';
import { validateStandalone } from '../src/lsp/standalone.js';
import { standaloneMeaning, standaloneReferences, standaloneRename } from '../src/lsp/standalone-names.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { evaluateHistory, evaluateState } from '../src/state/evaluate.js';
import { canonicalRealPath } from '../src/utils/paths.js';

/** Folders with some files, as the command line finds them. */
function folder(files: Record<string, string>): string {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-imports-')));
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), text);
    }
    return root;
}
const people = `ontology people axioms rules
import org from <../org/org.tonto>
enum Tier { Gold, Silver }
kind Person { age: number  tier: Tier [0..1] }
phase Adult specializes Person
phase Child specializes Person
disjoint complete genset ages { general Person specifics Adult, Child }
subkind Gold specializes Person
relation Person (employees) [*] -- worksFor -- [*] (employers) org.Company
relation Person (friends) [*] -- knows -- [*] (known) Person`;

/** Each word that a shop uses for something else must keep its meaning here. */
const peopleRules = `axioms rules of people
individual Ana instanceOf Person
individual order instanceOf Person
let grown = 18
let senior(p: Person) iff p.age > 65
definition: Adult iff age >= grown
definition: Child iff age < grown
definition: knows(placed, customer) iff placed != customer and placed.age = customer.age
invariant golden: all Order: Gold | some Order.tier implies Order.tier = Gold
invariant few: #{ total in Person.instances | senior(total) } < 3
context Person {
    let orders = age
    invariant plausible: orders < 150
}
Ana.age = 40
order.age = 66`;

const files = {
    'org/org.tonto': 'ontology org axioms rules\nkind Company { size: number }',
    'org/rules.axioms': 'axioms rules of org\nindividual Acme instanceOf Company\nAcme.size = 3\ninvariant sized: all c: Company | c.size > 0',
    'org/tonto.json': '{}',
    'people/people.tonto': people,
    'people/rules.axioms': peopleRules,
    'people/tonto.json': '{}',
    'shop/shop.tonto': `ontology shop axioms shop
import people from <../people/people.tonto>
kind Order { total: const number  tier: string [0..1] }
role Customer specializes people.Person { tier: people.Tier [0..1] }
subkind Adult specializes Order
subkind Grown specializes Order
relation Customer (customer) [0..1] -- placed -- [*] (orders) Order
relation people.Person (referrers) [*] -- refers -- [*] (senior) people.Person`,
    'shop/shop.axioms': `axioms sales of shop
individual order instanceOf Order
individual Ana instanceOf Order
definition: Customer iff some orders
definition: Adult iff total > 100
invariant grown: all c in Customer.instances | people.Adult(c)
order.total = 1000
Ana.total = 1`,
    'shop/tonto.json': '{}'
};

const state = (...lines: string[]) => ['state Monday of shop {', ...lines, '}'].join('\n    ').replace(/\s+}$/, '\n}');

const customer = ['individual Bo instanceOf people.Person { age = 30 }', 'placed(Bo, order)', 'placed(Bo, Ana)'];

/** What an evaluation says of a state of the shop. */
async function evaluate(text: string, changes: Record<string, string> = {}, queries: string[] = []) {
    const root = folder({ ...files, ...changes, 'shop/monday.state': text });
    const { diagnostics, ...rest } = await new TontoSession({ workspace: root }).evaluateState({ file: join(root, 'shop/monday.state'), queries });
    const within = (file: string) => relative(root, file).replaceAll('\\', '/');
    return { ...rest, axioms: rest.axioms.map(within), found: diagnostics.map(d => `${within(d.file)}:${d.line} ${d.severity} ${d.code}`), messages: diagnostics.map(d => d.message) };
}

describe('the axioms of an imported ontology', () => {
    test('hold in a state, whatever the importing ontology calls something else', async () => {
        const { found, answers, tested, axioms } = await evaluate(state(...customer,
            'expect: Customer.instances = {Bo}', 'expect: people.Adult.instances = {Bo, people.Ana, people.order}', 'expect: Adult.instances = {order}'), {},
        ['people.Person.instances', 'people.Ana.age', 'Ana.total', 'people.Child.instances', 'people.order.known']);
        expect([found, tested]).toEqual([[], 3]);
        expect(answers.map(a => a.result)).toEqual(['{people.Ana, people.order, Bo}', '40', '1', '{}', '{}']);
        expect(axioms).toEqual(['shop/shop.axioms', 'org/rules.axioms', 'people/rules.axioms']);
    });

    test('bring along several individuals of one declaration, and those without a name', async () => {
        const changes = { 'people/rules.axioms': files['people/rules.axioms'] + '\nindividual Eve, Flo: Person { age = 50 }\nindividual: Person { age = 51 }' };
        const line = changes['people/rules.axioms'].split('\n').length;
        const { found, answers } = await evaluate(state(...customer, 'people.Eve.friends = people.Flo'), changes, ['people.Eve.age', 'people.Flo.known', 'people.Person.instances']);
        expect(found).toEqual([]);
        expect(answers.map(a => a.result).slice(0, 2)).toEqual(['50', '{people.Eve}']);
        expect(answers[2].result).toContain(`the Person on line ${line} of rules`);
    });

    test('report a violation where the imported ontology states the rule', async () => {
        const { found, messages } = await evaluate(state('individual Bo instanceOf people.Person { age = 200 }', 'individual Cy instanceOf people.Person { age = 70 }',
            'individual Di instanceOf people.Person { age = 71 }'));
        expect(found).toEqual(['people/rules.axioms:10 error invariant-violated', 'people/rules.axioms:13 error invariant-violated']);
        expect(messages).toEqual([expect.stringContaining('people.few fails'), 'plausible fails for Bo, where age = 200.']);
    });

    test('define a type or an association also for the individuals of the importing ontology', async () => {
        const { found, messages } = await evaluate(state('individual Bo instanceOf people.Child { age = 30 }'));
        expect([found, messages]).toEqual([['shop/monday.state:2 error membership-contradicts-definition'], [expect.stringContaining('people.Child')]]);
        const { answers } = await evaluate(state('individual Bo instanceOf people.Person { age = 40 }'), {}, ['people.Ana.known', 'Bo.friends']);
        expect(answers.map(a => a.result)).toEqual(['{Bo}', '{people.Ana}']);
    });

    test('can be violated by an example', async () => {
        const result = await evaluate(state('individual Bo instanceOf people.Person { age = 200 }', 'individual Cy instanceOf people.Person { age = 70 }',
            'individual Di instanceOf people.Person { age = 71 }', 'expect violation of people.few, people.Person.plausible'));
        expect(result.found).toEqual([]);
        expect(result.expected).toHaveLength(2);
        for (const name of ['people.plausible', 'people.Person.plausible']) {
            expect((await evaluate(state('individual Bo instanceOf people.Person { age = 200 }', 'expect violation of ' + name))).found).toEqual([]);
        }
        for (const name of ['plausible', 'people.fewer', 'org.sized']) {
            const { found, messages } = await evaluate(state('expect violation of ' + name));
            expect(found).toEqual(['shop/monday.state:2 error expected-violation-unresolved']);
            expect(messages[0]).toContain('The axioms name grown, people.golden, people.few, people.Person.plausible.');
        }
    });

    test('can be violated by an example that quotes one without a name', async () => {
        const of = (rules: string) => ({ 'people/rules.axioms': files['people/rules.axioms'] + rules });
        const wrong = 'individual Bo instanceOf people.Person { age = 41 }', rules = '\ncontext Person {\n    invariant: age != 41\n}\ninvariant: no { p: Person | p.age = 41 }';
        for (const entry of ['"age != 41", "no { p: Person | p.age = 41 }"', 'people.Person."age != 41", people."no { p: Person | p.age = 41 }"']) {
            expect((await evaluate(state(wrong, 'expect violation of ' + entry), of(rules))).found).toEqual([]);
        }
        // What this ontology says itself comes first, and the other has to be written with its qualifier.
        const same = '\ninvariant: 1 + 1 = 3', both = { ...of(same), 'shop/shop.axioms': files['shop/shop.axioms'] + same };
        expect((await evaluate(state('expect violation of "1 + 1 = 3"'), both)).found).toEqual(['people/rules.axioms:17 error invariant-violated']);
        expect((await evaluate(state('expect violation of "1 + 1 = 3", people."1 + 1 = 3"'), both)).found).toEqual([]);
    });

    test('come with multiplicities that an example can violate', async () => {
        const wrong = 'individual Bo instanceOf people.Person { age = 41 tier = {people.Tier.Gold, people.Tier.Silver} }';
        expect((await evaluate(state(wrong, 'expect violation of people.Person.tier [0..1]'))).found).toEqual([]);
        expect((await evaluate(state(wrong, 'expect violation of tier [0..1]'))).messages).toEqual(['Several attributes or ends are named tier. Write Order.tier [0..1] or people.Person.tier [0..1].']);
        expect((await evaluate(state(wrong, 'expect violation of "multiplicity-violated"'))).messages).toEqual([expect.stringContaining('This state violates people.Person.tier [0..1].')]);
        // What only an import imports has no name here.
        const unsized = { 'org/rules.axioms': 'axioms rules of org\nindividual Acme instanceOf Company' };
        expect((await evaluate(state('expect violation of "multiplicity-violated"'), unsized)).messages).toEqual([expect.stringContaining('This state violates one of org. Import that ontology too')]);
    });

    test('are not another definition of the same thing', async () => {
        const { found, messages } = await evaluate(state(), { 'shop/shop.axioms': 'axioms sales of shop\ndefinition: people.Adult iff age > 21' });
        expect(found).toEqual(['shop/shop.axioms:2 error definition-not-owned']);
        expect(messages[0]).toContain('people');
    });

    test('are read once each, and in a circle too', async () => {
        const { found, axioms, answers, messages } = await evaluate(state(...customer), {
            'org/org.tonto': 'ontology org axioms rules\nimport people from <../people/people.tonto>\nkind Company { size: number }\nrelation Company (runs) [*] -- leads -- [1] (leader) people.Person',
            'org/rules.axioms': 'axioms rules of org\nindividual Acme instanceOf Company\nAcme.size = 3\nAcme.leader = people.Ana'
        }, ['people.Ana.runs.leader']);
        expect(messages).toEqual([]);
        expect([found, answers]).toEqual([[], [{ query: 'people.Ana.runs.leader', result: '{people.Ana}' }]]);
        expect(axioms).toEqual(['shop/shop.axioms', 'org/rules.axioms', 'people/rules.axioms']);
    });
});

describe('imported axioms that cannot be read', () => {
    test('a text with no location needs the declared companions supplied explicitly', async () => {
        const request = { ontology: 'ontology people axioms rules\nkind Person', state: 'state Monday of people {}' };
        expect((await evaluateState(request)).diagnostics).toMatchObject([{ source: 'ontology', code: 'publication-configuration' }]);
        expect((await evaluateState({ ...request, axioms: 'invariant: some Person.instances' })).diagnostics)
            .toMatchObject([{ code: 'invariant-violated' }]);
    });

    test('are one error at the state that needs them', async () => {
        for (const [changes, file, line] of [
            [{ 'people/rules.axioms': peopleRules.replace('>= grown', '>= grwn') }, 'rules.axioms', 6],
            [{ 'people/rules.axioms': peopleRules + '\nAna.' }, 'rules.axioms', 17],
            [{ 'people/people.tonto': people.replace('axioms rules', 'axioms rules, missing') }, 'people.tonto', 1]
        ] as const) {
            const { found, messages } = await evaluate(state(...customer), changes);
            expect(found).toEqual(['shop/monday.state:1 error imported-axioms-invalid']);
            expect(messages[0]).toContain(`The axioms of people come with its import, and line ${line} of ${file} has an error.`);
        }
    });

    test('are named even if a further import has them', async () => {
        const { found, messages } = await evaluate(state(), { 'org/rules.axioms': 'axioms rules of org\ninvariant a: some Missing.instances' });
        expect(found).toEqual(['shop/monday.state:1 error imported-axioms-invalid']);
        expect(messages[0]).toContain('The axioms of org');
    });

    test('do not matter if they are those of another ontology, or nothing lists them', async () => {
        const other = await evaluate(state(...customer), { 'people/other.tonto': 'ontology others axioms missing' });
        expect(other.found).toEqual([]);
        const none = await evaluate(state('individual Bo instanceOf people.Person { age = 200 }'),
            { 'people/people.tonto': people.replace(' axioms rules', ''), 'shop/shop.axioms': 'axioms sales of shop\ndefinition: Customer iff some orders' });
        expect([none.found, none.axioms]).toEqual([['shop/monday.state:2 error coverage-violated'], ['shop/shop.axioms', 'org/rules.axioms']]);
    });
});

describe('a check', () => {
    test('says of the axioms only what is wrong with them, and once', async () => {
        const root = folder({ ...files, 'shop/monday.state': state(...customer, 'expect: people.Adult(Bo)'), 'shop/friday.state': state('expect: some Customer.instances') });
        const { diagnostics } = await new TontoSession({ workspace: root }).validateSavedFiles([root]);
        expect(diagnostics.filter(d => d.severity !== 'hint').map(d => `${relative(root, d.file).replaceAll('\\', '/')}:${d.line} ${d.code}`)).toEqual(['shop/friday.state:2 expectation-failed']);
    });

    test('reads what an editor has not saved', async () => {
        const root = folder(files), uri = (name: string) => URI.file(join(root, name)).toString();
        const request = { ontology: files['shop/shop.tonto'], ontologyPath: join(root, 'shop/shop.tonto'), axioms: [], state: state('individual Bo instanceOf people.Person { age = 30 }') };
        const codes = async (unsaved: Record<string, string>) => (await evaluateState({ ...request, unsaved: new Map(Object.entries(unsaved).map(([name, text]) => [uri(name), text])) })).diagnostics.map(d => d.code);
        expect(await codes({})).toEqual([]);
        expect(await codes({ 'people/rules.axioms': peopleRules.replace('< 150', '< 20') })).toEqual(['invariant-violated', 'invariant-violated', 'invariant-violated']);
    });
});

test('the command line names the imported file by its path', async () => {
    const root = folder({ ...files, 'shop/monday.state': state('individual Bo instanceOf people.Person { age = 200 }') });
    const written: string[] = [], write = process.stdout.write;
    process.stdout.write = ((text: string) => (written.push(text), true)) as typeof write;
    try {
        expect(await run(['evaluate', join(root, 'shop/shop.tonto'), join(root, 'shop/monday.state'), '--json'])).toBe(1);
    } finally {
        process.stdout.write = write;
    }
    const { diagnostics, imported } = JSON.parse(written.join(''));
    expect(diagnostics.map((d: { source: string }) => d.source)).toEqual([relative(process.cwd(), join(root, 'people/rules.axioms'))]);
    expect(imported).toHaveLength(2);
});

describe('an importing ontology', () => {
    test('can add types to a state, use packages and import from another workspace or by two names', async () => {
        const types = await evaluate(state('subkind Nurse (instanceOf people.Profession) specializes people.Person', 'individual Bo instanceOf Nurse { age = 30 }', 'expect: people.Adult(Bo) and Nurse(Bo)'),
            { 'people/people.tonto': people + '\ntype Profession', 'people/rules.axioms': peopleRules + '\ninvariant nurses: #Profession.instances < 2' });
        expect([types.found, types.tested]).toEqual([['people/people.tonto:11 warning higher-order-type-without-base'], 1]);

        const packaged = await evaluate(state('individual Bo instanceOf Person { age = 200 }').replace('Person', 'people.Person'), {
            'people/people.tonto': 'ontology people bundles core from <core.tonto> work from <work.tonto> axioms rules',
            'people/core.tonto': people.replace('ontology people axioms rules\nimport org from <../org/org.tonto>', 'package core in people').replace(/\nrelation Person \(employees.*/, ''),
            'people/work.tonto': 'package work in people\nuse core\nkind Tool\nrelation Person (user) [*] -- uses -- [*] (tools) Tool',
            'people/rules.axioms': peopleRules + '\nindividual Hammer instanceOf Tool\nAna.tools = {Hammer}'
        }, ['people.Ana.tools', 'people.Hammer.user']);
        expect(packaged.found).toEqual(['people/rules.axioms:13 error invariant-violated']);

        const twice = await evaluate(state('individual Bo instanceOf people.Person { age = 40 }', 'expect: folk.Ana = people.Ana and folk.Ana in Bo.friends'),
            { 'shop/shop.tonto': files['shop/shop.tonto'].replace('kind Order', 'import folk from <../people/people.tonto>\nkind Order') });
        expect([twice.found, twice.tested]).toEqual([[], 1]);

        const root = folder(files);
        writeFileSync(join(root, 'shop/monday.state'), state('individual Bo instanceOf people.Person { age = 200 }'));
        const outside = await new TontoSession({ workspace: join(root, 'shop') }).evaluateState({ file: join(root, 'shop/monday.state') });
        expect(outside.diagnostics.map(d => d.code)).toEqual(['invariant-violated']);
    });

    test('reads the axioms beside a local copy of an ontology, and from the offline cache', async () => {
        const files = {
            'shop/shop.tonto': '/// @namespace https://example.org/shop#\nontology shop\nimport people from <https://example.org/people.tonto>\nkind Order',
            'copy/people.tonto': '/// @namespace https://example.org/people#\nontology people axioms rules\nkind Person { age: number }', 'copy/tonto.json': '{}',
            'copy/rules.axioms': 'axioms rules of people\ninvariant young: all p: Person | p.age < 150', 'shop/monday.state': 'state Monday of shop { individual Bo instanceOf people.Person { age = 200 } }',
            'shop/tonto.json': JSON.stringify({ locations: { 'https://example.org/people.tonto': '../copy/people.tonto' } })
        };
        const root = folder(files);
        const said = async (workspace: string) => (await new TontoSession({ workspace }).evaluateState({ file: join(root, 'shop/monday.state') })).diagnostics
            .map(d => `${relative(root, d.file).replaceAll('\\', '/')}:${d.line}:${d.column} ${d.severity} ${d.code}`);
        expect(await said(root)).toEqual(['copy/rules.axioms:2:1 error invariant-violated']);

        // Fetch the same ontology and its companion without a mapping.
        writeFileSync(join(root, 'shop/tonto.json'), '{}');
        vi.stubGlobal('fetch', async (url: string) => Object.defineProperty(new Response(files[url.endsWith('.axioms') ? 'copy/rules.axioms' : 'copy/people.tonto']), 'url', { value: url }));
        try {
            await new TontoSession({ workspace: join(root, 'shop') }).fetch([join(root, 'shop')]);
        } finally {
            vi.unstubAllGlobals();
        }
        expect(await said(join(root, 'shop'))).toEqual([expect.stringContaining('rules.axioms:2:1 error invariant-violated')]);
        expect((await new TontoSession({ workspace: join(root, 'shop') }).validateSavedFiles([join(root, 'shop')])).diagnostics.filter(d => d.code.startsWith('imported'))).toEqual([]);
    });

    test('has a history held to the imported axioms at each position', async () => {
        const root = folder({ ...files, 'shop/shop.axioms': 'axioms sales of shop\ndefinition: Customer iff some orders', 'org/org.tonto': files['org/org.tonto'].replace(' axioms rules', ''),
            'people/rules.axioms': peopleRules.split('\n').filter(l => !/^(Ana|order)\.|individual/.test(l)).join('\n') }), bo = (age: number) => ({ id: 'Bo', name: 'Bo', status: 'mutable', nature: 'endurant', classes: ['people::Person'], values: { age } });
        const at = (position: number, ...ages: number[]) => evaluateHistory({
            ontology: files['shop/shop.tonto'], ontologyPath: join(root, 'shop/shop.tonto'), axioms: [], position,
            history: { states: ages.map(age => ({ individuals: { Bo: bo(age) }, types: {}, links: [] })) } as never, queries: ['people.Adult(Bo)']
        });
const said = async (...given: Parameters<typeof at>) => {
            const { diagnostics, answers } = await at(...given);
            return [...diagnostics.map(d => d.message), ...answers.map(a => a.result)];
        };
        expect([await said(0, 17, 18), await said(1, 17, 18), await said(1, 17, 200)]).toEqual([['false'], ['true'], ['At position 1: plausible fails for Bo, where age = 200.']]);
    });
});

describe('in an editor', () => {
    /** An editor on some folders, where `§` in a text marks the cursor. */
    async function editor(changes: Record<string, string> = {}) {
        const all: Record<string, string> = { ...files, ...changes }, root = folder(all), uri = (name: string) => URI.file(join(root, name)).toString();
        const { shared } = createTontoServices(NodeFileSystem), { workspace } = shared;
        publicationWorkspace(shared).configure([root]);
        await workspace.WorkspaceManager.initializeWorkspace([{ name: 'all', uri: URI.file(root).toString() }]);
        await workspace.DocumentBuilder.build([...workspace.LangiumDocuments.all], { validation: true });
        const standalone = Object.entries(all).filter(([name]) => /\.(axioms|state)$/.test(name)).map(([name, text]) => ({ source: uri(name), text }));
        const selected = ['org', 'people', 'shop'].map(ontology => ({ root: uri(ontology), ontology, files: [uri(`${ontology}/${ontology === 'shop' ? 'shop' : 'rules'}.axioms`)],
            at: { source: uri(`${ontology}/${ontology}.tonto`), line: 1, column: 1 } }));
        const request = (name: string, fragment: string) => {
            const text = all[name], start = text.indexOf(fragment.replace('§', '')), position = TextDocument.create('', '', 0, text).positionAt(start + fragment.indexOf('§'));
            expect(start, fragment).toBeGreaterThan(-1);
            return { documents: standalone, selections: { roots: selected.map(s => s.root), problems: [], selected }, uri: uri(name), position };
        };
        const short = (source: string) => relative(root, URI.parse(source).fsPath).replaceAll('\\', '/');
        return {
            complete: (name: string, marked: string) => standaloneSymbols(publicationWorkspace(shared), { document: { source: uri(name), text: marked.replace('§', '') }, offset: marked.indexOf('§'),
                axioms: name.startsWith('shop/shop') ? [] : [{ source: uri('shop/shop.axioms'), text: all['shop/shop.axioms'] }] }).map(s => s.label),
            validate: (name: string, unsaved: Record<string, string>) => validateStandalone(publicationWorkspace(shared), { document: { source: uri(name), text: all[name] }, evaluate: true,
                axioms: [{ source: uri('shop/shop.axioms'), text: all['shop/shop.axioms'] }], unsaved: Object.entries(unsaved).map(([name, text]) => ({ source: uri(name), text })) }),
            meaning: async (name: string, fragment: string) => (await standaloneMeaning(shared, request(name, fragment))).map(s => `${s.detail} at ${short(s.location!.uri)}:${s.location!.line + 1}`),
            references: async (name: string, fragment: string) => (await standaloneReferences(shared, { ...request(name, fragment), includeDeclaration: true })).map(l => `${short(l.uri)}:${l.range.start.line + 1}`).sort(),
            async rename(name: string, fragment: string, newName: string) {
                const { edit, problem } = await standaloneRename(shared, { ...request(name, fragment), newName });
                return problem ?? Object.fromEntries(Object.entries(edit!.changes!).map(([source, edits]) =>
                    [short(source), TextDocument.applyEdits(TextDocument.create('', '', 0, all[short(source)]), edits).split('\n').filter(l => l.includes(newName))]));
            }
        };
    }

    test('completion offers what the imported axioms declare, and what those individuals have', async () => {
        const { complete } = await editor();
        const at = (text: string) => complete('shop/new.state', `state New of shop {\n    ${text}\n}`);
        expect(at('§')).toContain('people.Ana');
        expect(at('expect: people.§')).toEqual(expect.arrayContaining(['Ana', 'order', 'Person', 'Adult', 'worksFor']));
        expect(at('expect: people.Ana.§')).toEqual(expect.arrayContaining(['age', 'tier', 'known', 'senior', 'types']));
        expect(at('expect: people.Ana.known.§')).toContain('age');
        expect(at('people.Ana.§')).toEqual(expect.arrayContaining(['age', 'tier']));
        expect(at('expect violation of §')).toEqual(expect.arrayContaining(['grown', 'people.golden', 'people.few', 'people.plausible']));
        expect(at('expect violation of people.§')).toEqual(expect.arrayContaining(['golden', 'few', 'Person.plausible']));
        expect(at('expect: Ana.§')).toEqual(expect.arrayContaining(['total', 'customer']));
        expect(complete('shop/shop.axioms', 'axioms sales of shop\ninvariant a: people.Ana.§')).toContain('age');
        // An error in them leaves the declarations of the ontologies.
        const broken = await editor({ 'people/rules.axioms': 'axioms rules of people\ninvariant a: some Missing' });
        expect(broken.complete('shop/new.state', 'state New of shop { expect: people.§ }')).toContain('Person');
    });

    test('a name leads to its declaration in the imported axioms, and changes together with it', async () => {
        const { meaning, references, rename } = await editor({ 'shop/monday.state': state(...customer, 'expect: people.Ana in people.Adult.instances', 'expect: Bo not in people.Ana.known') });
        expect(await meaning('shop/monday.state', 'people.A§na in')).toEqual(['individual Ana at people/rules.axioms:2']);
        expect(await references('people/rules.axioms', 'individual A§na')).toEqual(['people/rules.axioms:15', 'people/rules.axioms:2', 'shop/monday.state:5', 'shop/monday.state:6']);
        const renamed = {
            'people/rules.axioms': ['individual Eve instanceOf Person', 'Eve.age = 40'],
            'shop/monday.state': ['    expect: people.Eve in people.Adult.instances', '    expect: Bo not in people.Eve.known']
        };
        expect(await rename('people/rules.axioms', 'individual A§na', 'Eve')).toEqual(renamed);
        expect(await rename('shop/monday.state', 'people.A§na in', 'Eve')).toEqual(renamed);
        expect(await references('shop/shop.axioms', 'individual A§na')).toEqual(['shop/monday.state:4', 'shop/shop.axioms:3', 'shop/shop.axioms:8']);
        expect(await rename('people/rules.axioms', 'individual A§na', 'order')).toContain('order');
    });

    test('text that is not saved counts, and an error in it is one at the document', async () => {
        const { validate } = await editor({ 'shop/monday.state': state('individual Bo instanceOf people.Person { age = 30 }') });
        expect((await validate('shop/monday.state', {})).diagnostics).toEqual([]);
        expect((await validate('shop/monday.state', { 'people/rules.axioms': peopleRules.replace('< 150', '< 20') })).diagnostics.map(d => d.code)).toContain('invariant-violated');
        expect((await validate('shop/monday.state', { 'people/rules.axioms': peopleRules + '\ninvariant' })).diagnostics.map(d => d.code)).toEqual(['imported-axioms-invalid']);
    });
});
