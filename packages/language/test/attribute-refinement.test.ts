import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import type { SimulationHistory } from '../src/index.js';
import { evaluateHistory, evaluateState } from './documents.js';

/**
 * An attribute that a more specific type declares again is the inherited one.
 * Reading it as another attribute gave one name two sets of values, and an
 * axiom about the general type said nothing about those of the specific one.
 */
const session = new TontoSession();
const archive = (general: string, specific: string) => `ontology archive
datatype Code
datatype NationalCode specializes Code
kind Document { ${general} }
subkind Letter specializes Document { ${specific} }`;
const shown = async (model: string) => (await session.validateText(model)).map(d => `${d.line}:${d.column} ${d.severity} ${d.code}`);

describe('an attribute that is declared again', () => {
    test.each([
        ['the same', 'title: string [0..1]', 'title: string [0..1]'],
        ['a narrower multiplicity', 'title: string [0..1]', 'title: string'],
        ['a narrower one of several', 'title: string [*]', 'title: string [2..5]'],
        ['a datatype below the inherited one', 'code: Code', 'code: NationalCode'],
        ['a stricter flag', 'title: addOnly string [*]', 'title: const string [*]'],
        ['flags that are kept', 'title: ordered const string [*]', 'title: ordered const string [1..*]']
    ])('may have %s', async (_, general, specific) => {
        expect(await shown(archive(general, specific))).toEqual([]);
    });

    // The mark is where the problem is reported.
    test.each([
        ['another type', 'number: number', 'number: §string', 'error attribute-type-not-narrower', 'number: number'],
        ['a more general type', 'code: NationalCode', 'code: §Code', 'error attribute-type-not-narrower', 'code: NationalCode'],
        ['fewer values', 'title: string', 'title: string §[0..1]', 'error attribute-multiplicity-not-narrower', 'title: string [1]'],
        ['more values', 'title: string [0..2]', 'title: string §[1..*]', 'error attribute-multiplicity-not-narrower', 'title: string [1..2]'],
        ['a multiplicity apart from it', 'title: string [2..3]', 'title: string §[5]', 'error attribute-multiplicity-not-narrower', 'title: string [2..3]'],
        ['the default multiplicity', 'title: string [2..3]', '§title: string', 'error attribute-multiplicity-not-narrower', 'title: string [2..3]'],
        ['no "const"', 'title: const string', '§title: string', 'warning const-not-propagated', 'title: const string'],
        ['no "addOnly"', 'title: addOnly string [*]', '§title: string [*]', 'warning add-only-not-propagated', 'title: addOnly string [*]'],
        ['no "ordered"', 'title: ordered const string [*]', '§title: const string [*]', 'warning ordered-not-propagated', 'title: ordered const string [*]']
    ])('may not have %s if the general type excludes that, and one repair fits it', async (_, general, marked, problem, repaired) => {
        const text = archive(general, marked.replace('§', '')), column = archive(general, marked).split('\n')[4].indexOf('§') + 1;
        expect(await shown(text)).toEqual([`5:${column} ${problem}`]);
        const [{ code, fixes }] = await session.validateText(text);
        expect(fixes).toHaveLength(1);
        const { text: after, left } = await session.applyFix(text, code, fixes[0].title);
        expect([after, left]).toEqual([archive(general, repaired), []]);
    });

    test('cannot be two attributes, unless they are one further up', async () => {
        const model = (shared: string, own: string) => `ontology archive
category Thing of functional-complexes { ${shared} }
category Insured specializes Thing { ${own} }
category Listed specializes Thing { ${own} }
kind Painting specializes Insured, Listed { number: string }`;
        expect(await shown(model('', 'number: string'))).toEqual(['5:45 error attribute-refines-several']);
        expect(await shown(model('number: string [*]', 'number: string [0..1]'))).toEqual([]);
    });

    test('is for all instances what it is for some', async () => {
        const model = (general: string) => `ontology archive\nkind Person { ${general}bornOn: const date }\nsubkind Citizen specializes Person { @begin bornOn: const date }`;
        expect(await shown(model(''))).toEqual(['3:39 warning time-point-only-refined']);
        expect(await shown(model('@begin '))).toEqual([]);
    });

    test('is narrowed by a datatype too, and through several levels', async () => {
        expect(await shown(`ontology archive
datatype Amount { unit: const string [0..1] }
datatype Money specializes Amount { unit: const string }
datatype Fee specializes Money { unit: const string [0..1] }`)).toEqual(['4:53 error attribute-multiplicity-not-narrower']);
    });
});

describe('an end with the name of an inherited member', () => {
    const teams = (end: string, more = '') => `ontology teams
kind Person
role Player specializes Person
kind Team { motto: string [0..1] }
relation Team [*] -- hasMember -- [1..*] (members) Person
subkind Squad specializes Team
${more}relation Squad [*] -- hasPlayer -- [1..*] (${end}) Player`;
    const reported = async (text: string) => (await session.validateText(text)).filter(d => d.code === 'end-hides-inherited');

    test('is another end, and two repairs say how they relate', async () => {
        const [{ severity, message, fixes }, ...others] = await reported(teams('members'));
        expect([severity, others]).toEqual(['warning', []]);
        expect(message).toContain('nothing relates this end to it, so this one hides it. Write "subsets Team.members" if its values are among those of that end');
        expect(fixes.map(f => [f.title, f.batchSafe])).toEqual([['Write "subsets Team.members"', false], ['Write "redefines Team.members"', false]]);
        for (const { title } of fixes) {
            const { text, left } = await session.applyFix(teams('members'), 'end-hides-inherited', title);
            expect(text).toBe(teams(`members ${title.slice(7, -1)}`));
            expect(left.filter(d => d.severity !== 'information' && d.severity !== 'hint').map(d => d.code)).toEqual([]);
        }
    });

    test.each(['members subsets Team.members', 'members redefines Team.members', 'players', 'players subsets Team.members'])('is related, or has a name of its own: (%s)', async end => {
        expect(await reported(teams(end))).toEqual([]);
    });

    test('is related through another end or an association above it', async () => {
        expect(await reported(teams('members subsets Group.members', `subkind Group specializes Team
relation Group [*] -- hasGroupMember -- [1..*] (members subsets Team.members) Person\n`).replace('subkind Squad specializes Team', 'subkind Squad specializes Group'))).toEqual([]);
        expect(await reported(teams('members').replace(/$/, ' specializes Team.hasMember'))).toEqual([]);
    });

    test('hides an attribute, and an attribute hides an end', async () => {
        const [end] = await reported(teams('motto'));
        expect([end.message, end.fixes]).toEqual([expect.stringContaining('"Squad" inherits an attribute "motto" from "Team"'), []]);
        const [attribute] = await reported(teams('players').replace('subkind Squad specializes Team', 'subkind Squad specializes Team { members: string }'));
        expect([attribute.message, attribute.fixes]).toEqual([expect.stringContaining('an attribute cannot narrow an end'), []]);
    });
});

const sky = `ontology astronomy
datatype Name
datatype CatalogName { catalog: const string  number: const number }
category Body of functional-complexes {
    id: const string [0..1]
    tags: string [*]
    size: number
}
category Identified specializes Body { id: const string  tags: string [*] }
category Tagged specializes Body { tags: string [1..2] }
kind Star specializes Identified
kind Planet specializes Identified, Tagged
kind Rock specializes Body`;
const laws = 'context Body {\n    invariant: unique id\n    definition: size = #tags\n}\ncontext Identified { invariant known: id != "none" }';

async function evaluate(facts: string, queries: string[] = [], axioms = laws, ontology = sky) {
    const { diagnostics, answers } = await evaluateState({ ontology, axioms: 'axioms laws of astronomy\n' + axioms, state: `state Tonight of astronomy {\n${facts}\n}`, queries });
    return { found: diagnostics.map(d => `${d.code}: ${d.message}`), answers: answers.map(a => a.result) };
}

describe('the values of an attribute that is declared again', () => {
    test('are those that the general type has, so an axiom about that applies', async () => {
        const stars = (second: string) => `individual sirius: Star { id = "A" }\nindividual vega: Star { id = "${second}" }\nindividual pebble: Rock`;
        expect((await evaluate(stars('A'))).found).toEqual(['invariant-violated: Invariant "unique id" fails. sirius and vega have the same id "A".']);
        expect(await evaluate(stars('B'), ['Body.instances.id', 'Identified.instances.id', '{ b: Body | b.id = "A" }', '#pebble.id']))
            .toEqual({ found: [], answers: ['{"A", "B"}', '{"A", "B"}', '{sirius}', '0'] });
    });

    test('are as many as each type of the instance admits', async () => {
        const { found } = await evaluate('individual sirius: Star\nindividual mars: Planet { id = "M" tags = {"a", "b", "c"} }\nindividual venus: Planet { id = "V" }\nindividual pebble: Rock { tags = {"a", "b", "c"} }');
        expect(found).toEqual(['multiplicity-violated: sirius.id requires [1], found {}.', 'multiplicity-violated: mars.tags requires [1..2], found {"a", "b", "c"}.',
            'multiplicity-violated: venus.tags requires [1..2], found {}.']);
    });

    test('and a state can be meant to violate the multiplicity of either', async () => {
        expect((await evaluate('individual sirius: Star\nexpect violation of Identified.id [1]')).found).toEqual([]);
        expect((await evaluate('individual sirius: Star\nexpect violation of id [1]')).found).toEqual([]);
        expect((await evaluate('individual pebble: Rock\nexpect violation of Body.id [0..1]')).found).toEqual([
            'expected-violation-absent: This state does not violate Body.id [0..1]. Change its facts so that it does, or remove this line.']);
        // One that says nothing new is not another multiplicity.
        expect((await evaluate('expect violation of Identified.tags [*]')).found).toEqual([expect.stringContaining('expected-violation-unresolved')]);
    });

    test('can be computed for all of them, and the definition is where the attribute is declared first', async () => {
        const model = sky.replace('category Tagged specializes Body {', 'category Tagged specializes Body { size: number');
        expect((await evaluate('individual mars: Planet { id = "M" tags = {"a", "b"} }', ['mars.size'], laws, model))).toEqual({ found: [], answers: ['2'] });
        const { found } = await evaluate('', [], 'context Tagged { definition: size = #tags }', model);
        expect(found).toEqual([expect.stringContaining('Body')]);
    });

    test('are certain where the more specific type requires one', async () => {
        expect((await evaluate('', [], 'invariant short: all b: Body | b.id != ""')).found).toEqual([expect.stringMatching(/^operand-may-be-absent: .* because Body\.id is \[0\.\.1\]/)]);
        expect((await evaluate('', [], 'invariant short: all b: Identified | b.id != ""\ninvariant tested: all b: Body | Identified(b) implies b.id != ""')).found).toEqual([]);
    });

    test('are of the narrower type, whether they are given or computed', async () => {
        const model = `ontology astronomy
datatype Name { text: const string }
datatype CatalogName specializes Name { catalog: const string }
kind Star { name: Name  given: Name }
subkind Listed specializes Star { name: CatalogName }`;
        const run = (facts: string, axioms = '') => evaluate(facts, [], axioms, model);
        expect((await run('individual sirius: Listed { name = Name { text = "Sirius" } given = Name { text = "S" } }')).found).toEqual([expect.stringContaining('CatalogName')]);
        expect((await run('individual sirius: Listed { name = CatalogName { text = "Sirius" catalog = "HR" } given = Name { text = "S" } }')).found).toEqual([]);
        expect((await run('individual sirius: Listed { given = Name { text = "S" } }\nindividual vega: Star { given = Name { text = "V" } }', 'context Star { definition: name = given }')).found)
            .toEqual(['refined-type-violated: sirius is an instance of Listed, so sirius.name is a value of CatalogName, found Name { text = "S" }.']);
        expect((await run('individual sirius: Listed { given = Name { text = "S" } }\nexpect violation of "refined-type-violated"', 'context Star { definition: name = given }')).found).toEqual([]);
    });

    test('and those of a datatype are written once, with what the datatype requires', async () => {
        const model = `ontology astronomy
datatype Amount { number: const number  unit: const string [0..1] }
datatype Distance specializes Amount { unit: const string }
kind Star { distance: Amount }`;
        const run = (value: string) => evaluate(`individual sirius: Star { distance = ${value} }`, ['sirius.distance.unit'], '', model);
        expect(await run('Distance { number = 9 unit = "ly" }')).toEqual({ found: [], answers: ['"ly"'] });
        expect((await run('Amount { number = 9 }')).found).toEqual([]);
        expect((await run('Distance { number = 9 }')).found).toEqual([expect.stringMatching(/^multiplicity-violated: Distance\.unit requires \[1\]/)]);
    });

    test('over a history, keep what either type says of change', async () => {
        const text = 'ontology p\nkind Person { nick: string }\nsubkind Artist specializes Person { nick: const string }';
        const at = (value: string) => ({ individuals: { x: { id: 'x', nature: 'endurant', status: 'mutable', classes: ['p::Artist'], values: { nick: value } } }, types: {}, links: [] });
        const codes = async (...values: string[]) => (await evaluateHistory({ ontology: text, history: { states: values.map(at) } as SimulationHistory, position: values.length - 1 })).diagnostics.map(d => d.code);
        expect(await codes('Ana', 'Ana')).toEqual([]);
        expect(await codes('Ana', 'Bea')).toEqual(['const-changed']);
    });
});
