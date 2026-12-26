import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { evaluateState, example } from './documents.js';

const read = (file: string) => readFileSync(new URL('../../../docs/' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const ontology = example('exchange/exchange');
const sale = read('examples/exchange/Sale.state');
const alternative = ontology.replace('some (positionsHeld + positionsOwedTo)', 'some mediatedBy');
const empty = 'state Empty of exchange {}';
const cy = 'individual Cy instanceOf Person';
const add = (more: string) => sale.trimEnd().slice(0, -1) + more + '\n}';
const third = add(cy).replace(/individual payment[\s\S]*?individual goods/, text => text.replaceAll('Ana', 'Cy'));
const queries = ['goods.pairPartners', 'price.pairPartners', 'sale.agreementPartners', 'sale.partners',
    'Ana.mediatedBy', 'Bo.mediatedBy', 'AgreementPartner.instances', 'mediates(sale, Ana)',
    'mediatesInPair(goods, Bo)', 'mediatesInAgreement(sale, Ana)', 'mediatesInPair(sale, Ana)'];
const people = '{Ana, Bo}', relators = '{goods, price, sale}';
const expected = [people, people, people, people, relators, relators, people, 'true', 'true', 'true', 'false'];

async function answers(model: string, state: string, queriesToRun = queries, axioms?: string) {
    const result = await evaluateState({ ontology: model, state, queries: queriesToRun, axioms });
    expect(result.diagnostics).toEqual([]);
    return result.answers.map(a => a.result);
}

async function issues(model: string, state: string, code: string) {
    const result = await evaluateState({ ontology: model, state, queries });
    expect(result.answers).toEqual([]);
    expect(result.diagnostics[0]).toMatchObject({ code });
    return result.diagnostics;
}

test('the example files match the two specifications', () => {
    for (const file of ['exchange.tonto', 'exchange.axioms']) {
        expect(read('relational-extension.md')).toContain('```tonto\n' + read('examples/exchange/' + file) + '```');
    }
    expect(read('instances-extension.md')).toContain('```tonto\n' + sale + '```');
});

describe.each([['ordinary positions', ontology], ['computed mediations', alternative]])('partners from %s', (_, model) => {
    test('six distinct links, including the inverse of a covering union', async () => {
        expect(await answers(model, sale)).toEqual(expected);
        expect(await answers(model, add('mediates(sale, Ana)'))).toEqual(expected);
        expect(await answers(model, add('Ana.mediatedBy = {sale, price, goods}'))).toEqual(expected);
        expect(await answers(model, empty, ['AgreementPartner.instances', 'EconomicRelator.instances.partners'])).toEqual(['{}', '{}']);
    });

    test('claims check the computed branch and union without adding links', async () => {
        const general = await issues(model, add('sale.partners = {Ana}'), 'exact-set-mismatch');
        expect(general[0].message).toContain('unexpected {Bo}');
        const branch = await issues(model, add('goods.pairPartners = {}'), 'exact-set-mismatch');
        expect(branch[0].message).toContain('unexpected {Ana, Bo}');
        await issues(model, add(cy + ' mediates(sale, Cy)'), 'tuple-contradicts-definition');
        await issues(model, add(cy + ' AgreementPartner(Cy)'), 'membership-contradicts-definition');
    });

    test('seven links remain visible to the multiplicity checks', async () => {
        const errors = await issues(model, third, 'multiplicity-violated');
        expect(errors.map(d => d.message)).toEqual([
            'sale.partners requires [2], found {Ana, Bo, Cy}.',
            'sale.agreementPartners requires [2], found {Ana, Bo, Cy}.'
        ]);
        const relaxed = model.replace('mediates -- [2]', 'mediates -- [2..3]')
            .replace('mediatesInAgreement -- [2]', 'mediatesInAgreement -- [2..3]');
        expect(await answers(relaxed, third, ['#goods.partners', '#price.partners', '#sale.partners', 'Cy.mediatedBy']))
            .toEqual(['2', '2', '3', '{price, sale}']);
    });

    test('the same bearer and counterparty count only once', async () => {
        const one = sale.replace(/individual delivery[\s\S]*?individual payment/, text => text.replaceAll('Bo', 'Ana'));
        const errors = await issues(model, one, 'multiplicity-violated');
        expect(errors.some(d => d.message === 'goods.pairPartners requires [2], found {Ana}.')).toBe(true);
    });

    test('the mirror invariant is independent of the participant count', async () => {
        const broken = sale.replace(/individual deliveryClaim[\s\S]*?individual payment/,
            text => text.replace('bearer = Bo', 'bearer = Ana').replace('counterparty = Ana', 'counterparty = Bo'));
        const errors = await issues(model, broken, 'invariant-violated');
        expect(errors[0].message).toContain('mirrored fails for goods');
    });

    test('a standalone predicate has the same parameters and no implicit receiver', async () => {
        const predicate = 'definition: mediatesInAgreement(agreement, partner) iff\n    partner in agreement.pairs.pairPartners';
        expect(await answers(model.replace(predicate, ''), sale, queries, predicate)).toEqual(expected);
    });

    test('a path through the general association still recurses', async () => {
        const bad = model.replace('agreement.pairs.pairPartners', 'agreement.pairs.partners');
        for (const state of [sale, empty]) await issues(bad, state, 'definition-cycle');
    });
});

test('an unpaired commitment requires both a supported endpoint and a whole', async () => {
    const more = add(cy + '\nindividual extra instanceOf Commitment { bearer = Cy counterparty = Ana }');
    const errors = await issues(alternative, more, 'membership-contradicts-definition');
    expect(errors).toMatchObject([
        { message: expect.stringMatching(/extra\.bearer = Cy.*AgreementPartner\(Cy\).*mediatedBy/) },
        { code: 'multiplicity-violated', message: expect.stringMatching(/extra requires \[1\] EconomicPositionPair/) }
    ]);
});

test.each([
    alternative.replace('(const counterparty) AgreementPartner', '(const counterparty) Person'),
    alternative.replace('some mediatedBy', 'no mediatedBy'),
    alternative.replace('some mediatedBy', '#mediatedBy > 0'),
    alternative.replace('partner in (pair.commitment', 'AgreementPartner(partner) and partner in (pair.commitment')
])('an unproved cycle is rejected even without a population %#', async model => {
    for (const state of [empty, sale]) {
        const [error] = await issues(model, state, 'definition-cycle');
        if (model.includes('counterparty) Person')) expect(error.message).toContain('counterparty');
    }
});

test('a general predicate takes precedence over a cover and every redefinition is checked', async () => {
    const model = ontology + '\ndefinition: mediates(x, y) iff y in Person.instances';
    expect(await answers(model, sale)).toEqual(expected);
    const wrong = model.replace('y in Person.instances', 'y != y');
    await issues(wrong, sale, 'subsets-violated');
});

test.each([
    ontology.replace('disjoint complete', 'disjoint'),
    ontology.replace('pairPartners redefines', 'pairPartners subsets'),
    ontology.replace('pairPartners redefines partners', 'pairPartners')
])('ordinary general relations require their own evidence without a covering equality %#', async model => {
    await issues(model, sale, 'subsets-violated');
    const supplied = add('goods.partners = {Ana, Bo} price.partners = {Ana, Bo} sale.partners = {Ana, Bo}');
    expect(await answers(model, supplied)).toEqual(expected);
});

test('a material relation waits for both computed mediations of the same relator', async () => {
    const fleet = example('fleet/fleet')
        .replace('@mediation (loans) [*] -- [1] (const borrower) Person', `(loans) [*] -- [1] (const borrower) Person
        @mediation [*] -- bindsPerson -- [1] (const debtor) Person`)
        .replace('@mediation (loan) [0..1] -- [1] (const bike) Bicycle', `(loan) [0..1] -- [1] (const bike) Bicycle
        @mediation [0..1] -- bindsBike -- [1] (const asset) Bicycle`) +
        '\ndefinition: bindsPerson(l, p) iff p in l.borrower\ndefinition: bindsBike(l, b) iff b in l.bike';
    const state = read('examples/fleet/S1.state').trimEnd().slice(0, -1) +
        'individual L2 instanceOf Loan { borrower = Bo bike = bike41 } }';
    expect(await answers(fleet, state, ['Ana.bikes', 'Bo.bikes'])).toEqual(['{bike17}', '{bike41}']);
});

test('a role defined by transposed participant paths is resolved in source order', async () => {
    const model = `ontology people
        kind Person
        role Member specializes Person\ndefinition: Member iff some clubs
        kind Club {
            [*] -- [*] (enrolled) Member
        }
        relation Member (members) [*] -- joined -- [*] (clubs) Club
        definition: joined(m, c) iff m in c.enrolled`;
    const state = 'state S of people { individual Ada instanceOf Person individual C instanceOf Club { enrolled = Ada } }';
    expect(await answers(model, state, ['joined(Ada, C)', 'C.members', 'Ada.clubs'])).toEqual(['true', '{Ada}', '{C}']);
});

test('an independent alternative may establish membership without creating any links', async () => {
    const model = `ontology people
        kind Person { eligible: boolean }
        role Member specializes Person\ndefinition: Member iff eligible or some clubs
        kind Club {
            [*] -- [*] (enrolled) Member
            (clubs) [*] -- includes -- [*] (members) Member
        }
        definition: includes(c, m) iff m in c.enrolled`;
    const state = `state S of people {
        individual A instanceOf Person { eligible = true }
        individual B instanceOf Person { eligible = false }
        individual C instanceOf Club { enrolled = B }
    }`;
    expect(await answers(model, state, ['Member.instances', 'A.clubs', 'C.members'])).toEqual(['{A, B}', '{}', '{B}']);
});

test('overlapping receivers must satisfy both redefinitions, even when the union meets its bounds', async () => {
    const model = `ontology groups
        kind Person
        kind Group {
            [*] -- hasFounder -- [*] (founders) Person
            [*] -- hasOrganizer -- [*] (organizers) Person
            [*] -- involves -- [*] (people) Person
        }
        subkind Association specializes Group {
            [*] -- foundedBy -- [*] (involvedFounders redefines people) Person specializes involves
        }
        subkind Committee specializes Group {
            [*] -- organizedBy -- [*] (involvedOrganizers redefines people) Person specializes involves
        }
        definition: foundedBy(g, p) iff p in g.founders
        definition: organizedBy(g, p) iff p in g.organizers
        complete genset groupsByKind where Association, Committee specializes Group`;
    const state = `state S of groups {
        individual Ana instanceOf Person
        individual Bo instanceOf Person
        individual G instanceOf Association, Committee { founders = Ana organizers = Ana }
    }`;
    expect(await answers(model, state, ['G.people'])).toEqual(['{Ana}']);
    const [error] = await issues(model, state.replace('organizers = Ana', 'organizers = Bo'), 'redefinition-violated');
    expect(error.message).toContain('G.people yielded {Ana, Bo}');
});
