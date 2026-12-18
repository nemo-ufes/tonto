import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';

const compare = (before: string, after: string) =>
    new TontoSession().compareText('ontology example\n' + before, 'ontology example\n' + after);
const bicycle = 'kind Bicycle\nkind Wheel\n@componenthood relation Bicycle [1] <>-- [2] Wheel';

describe('resolved declarations in an edit', () => {
    test('two clean versions can require different numbers of parts', async () => {
        const result = await compare(bicycle, bicycle.replace('[2]', '[3]'));
        expect(result).toMatchObject({ introduced: [], resolved: [], left: [], changes: [{
            element: 'relation Bicycle → Wheel', property: 'target multiplicity', before: '[2]', after: '[3]',
            meaning: expect.stringContaining('Each Bicycle must relate to exactly 3 instances of Wheel')
        }] });
    });

    test('normalizes shorthand, order, comments and internal relations', async () => {
        const before = bicycle + '\nkind Person { aliases: string [*] }';
        const after = 'kind Person { aliases: string [0..*] }\n/// A wheel.\nkind Wheel\nkind Bicycle { @componenthood <>-- [2..2] Wheel }';
        expect((await compare(before, after)).changes).toEqual([]);
    });

    test('covers stereotypes, flags, enumeration values and generalization sets', async () => {
        const before = `kind Vehicle { color: const Color }
enum Color { red, blue }
subkind Truck specializes Vehicle
subkind Car specializes Vehicle
disjoint complete genset Fleet where Car, Truck specializes Vehicle`;
        const after = before.replace('const ', '').replace('red, blue', 'blue, green, red')
            .replace('disjoint complete ', '').replace('Car, Truck', 'Truck, Car').replace('subkind Car', 'role Car');
        const { changes } = await compare(before, after);
        expect(changes?.map(one => one.property).sort()).toEqual(['complete', 'const', 'disjoint', 'literals', 'stereotype']);
    });

    test('reports the grounding separately from diagnostics', async () => {
        const before = `kind Person
kind Company
relator Employment { @mediation [*] -- (const) Person @mediation [*] -- (const) Company }
@material relation Person [*] -- worksFor -- [*] Company derivedFrom Employment`;
        const result = await compare(before, before.replace(' derivedFrom Employment', ''));
        expect(result.changes).toMatchObject([{ property: 'derivedFrom', before: 'Employment', after: null }]);
    });

    test('preserves the significant order of same-type mediations', async () => {
        const before = `kind Person
relator Mentoring {
    @mediation [*] -- mentor -- (const) Person
    @mediation [*] -- mentee -- (const) Person
}
@material relation Person [*] -- mentors -- [*] Person derivedFrom Mentoring`;
        const after = before.replace('mentor --', 'temp --').replace('mentee --', 'mentor --').replace('temp --', 'mentee --');
        expect((await compare(before, after)).changes).toMatchObject([
            { property: 'source mediation', before: 'mentor', after: 'mentee' },
            { property: 'target mediation', before: 'mentee', after: 'mentor' }
        ]);
    });

    test('does not turn parse errors into deletions', async () => {
        const result = await compare(bicycle, 'kind');
        expect(result.changes).toBeNull();
        expect(result.introduced.some(one => one.severity === 'error')).toBe(true);
    });
});
