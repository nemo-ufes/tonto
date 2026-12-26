import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { afterAll, describe, expect, test } from 'vitest';
import { AXIOM_PATTERNS } from '../src/cli/axiom-patterns.js';
import { movedAxiom } from '../src/lsp/move-axiom.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { readSelections } from '../src/state/selection.js';
import { createTontoServices } from '../src/tonto-module.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const folders: string[] = [];
afterAll(() => { for (const folder of folders) rmSync(folder, { recursive: true }); });

const shop = `ontology shop axioms rules
enum Level { gold, silver }
kind Person {
    age: number
    level: Level [0..1]
    gold: Level [0..1]
    [0..*] -- hasFriend -- [0..*] (friends) Person
}
role Customer specializes Person { discount: number [0..1] }
kind Product { price: number }
relator Purchase {
    @mediation (purchases) [1..*] -- [1] (const buyer) Customer
    @mediation [*] -- [1..*] (const products) Product
}`;

/** The files after the move of the axiom at the first place of a text, with the title, or nothing if none is offered. */
async function workspace(files: Record<string, string>) {
    const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-move-'))), uri = (name: string) => URI.file(join(folder, name)).toString();
    folders.push(folder);
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, name)), { recursive: true });
        writeFileSync(join(folder, name), text);
    }
    const { shared } = createTontoServices(NodeFileSystem);
    await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'model', uri: URI.file(folder).toString() }]);
    await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
    return async (at: string, given = files, file = Object.keys(given).find(name => name.endsWith('.axioms') && given[name].includes(at))!) => {
        const texts = new Map(Object.entries(given).filter(([name]) => !name.endsWith('.tonto')).map(([name, text]) => [uri(name), text]));
        const position = TextDocument.create('', '', 0, given[file]).positionAt(given[file].indexOf(at));
        const [found, ...others] = await movedAxiom(shared, { uri: uri(file), position, documents: [...texts].map(([source, text]) => ({ source, text })), selections: readSelections(publicationWorkspace(shared), texts) });
        expect(others).toEqual([]);
        return found && { title: found.title, files: Object.fromEntries(Object.entries(given).map(([name, text]) =>
            [name, TextDocument.applyEdits(TextDocument.create('', '', 0, text), found.edits.filter(e => e.source === uri(name)))])) };
    };
}

/** What is left of the axioms of the shop after the move of the statement at a place. */
async function moved(axioms: string, at: string): Promise<[title: string, axioms: string] | undefined> {
    const found = await (await workspace({ 'shop.tonto': shop, 'rules.axioms': axioms }))(at);
    return found && [found.title, found.files['rules.axioms']];
}
const OUT = 'Write this at document level', into = (type: string) => `Write this in the context of "${type}"`, header = 'axioms rules of shop\n';

describe('a move of an axiom between a context and the level of the document', () => {
    test('takes the place of a context that has nothing else, and makes one where there is none', async () => {
        const inside = `${header}\ncontext Customer {\n    invariant adult: age >= 18\n}\n`, outside = `${header}\ninvariant adult: all c: Customer | c.age >= 18\n`;
        expect(await moved(inside, 'adult')).toEqual([OUT, outside]);
        expect(await moved(outside, 'adult')).toEqual([into('Customer'), inside]);
        // The cursor can be anywhere in the statement, and nowhere else.
        expect(await moved(inside, '18')).toEqual([OUT, outside]);
        expect(await moved(inside, 'Customer')).toBeUndefined();
    });

    test('joins the variables of a quantifier, and takes one out of it', async () => {
        const inside = `${header}context Person { conjecture near: all f in friends, p in friends | f = p or f.age != self.age }\n`;
        const outside = `${header}conjecture near: all person: Person, f in person.friends, p in person.friends | f = p or f.age != person.age\n`;
        expect(await moved(inside, 'near')).toEqual([OUT, outside]);
        expect(await moved(outside, 'near')).toEqual([into('Person'), `${header}context Person {\n    conjecture near: all f in friends, p in friends | f = p or f.age != age\n}\n`]);
        // Of two people, one becomes the instance that the context is about.
        expect(await moved(`${header}invariant mutual: all p, q: Person | p in q.friends implies q in p.friends\n`, 'mutual'))
            .toEqual([into('Person'), `${header}context Person {\n    invariant mutual: all q: Person | self in q.friends implies q in friends\n}\n`]);
    });

    test('says the opposite where nothing may satisfy a condition', async () => {
        const inside = async (formula: string) => (await moved(`${header}invariant x: ${formula}\n`, 'x:'))?.[1].split('\n')[2].trim();
        expect(await inside('no p: Person | p.age < 0')).toBe('invariant x: not (age < 0)');
        expect(await inside('no p: Person | some p.friends')).toBe('invariant x: no friends');
        expect(await inside('no p: Person | not p in p.friends')).toBe('invariant x: self in friends');
        expect(await inside('no p: Person | some f in p.friends | f.age > p.age')).toBe('invariant x: no f in friends | f.age > age');
        expect(await inside('no p: Person, f in p.friends | f.age > p.age')).toBe('invariant x: no f in friends | f.age > age');
        expect(await inside('no p: Person | Customer(p)')).toBe('invariant x: not Customer(self)');
        expect(await inside('no p: Person | p.friends != Person.instances')).toBe('invariant x: not (friends != Person.instances)');
        // A part that does not depend on the person leaves it a statement about each of them.
        expect(await inside('all p: Person, c: Customer | c.age > 3 or p in c.friends')).toBe('invariant x: all c: Customer | c.age > 3 or self in c.friends');
        expect(await inside('all p: Person, c: Customer | c.age > 3')).toBe('invariant x: all c: Customer | c.age > 3');
        expect(await moved(`${header}context Person { invariant x: no f in friends | f.age > age }`, 'x:')).toEqual([OUT, `${header}invariant x: no p: Person, f in p.friends | f.age > p.age`]);
    });

    test('keeps each name with what it stands for', async () => {
        // A member that a variable, a declaration or a literal hides needs "self", as does one that only a condition gives.
        const formula = 'all p: Person | (all age in p.friends | age.age < p.age) and (some p.gold implies p.gold = Level.gold) and (Customer(p) and some p.discount implies p.discount > 1)';
        const inside = `${header}context Person {\n    invariant x: (all age in friends | age.age < self.age) and (some self.gold implies self.gold = Level.gold) and (Customer(self) and some self.discount implies self.discount > 1)\n}\n`;
        expect(await moved(`${header}invariant x: ${formula}\n`, 'x:')).toEqual([into('Person'), inside]);
        expect(await moved(inside, 'x:')).toEqual([OUT, `${header}invariant x: all p: Person | (all age in p.friends | age.age < p.age) and (some p.gold implies p.gold = Level.gold) and (Customer(p) and some p.discount implies p.discount > 1)\n`]);
        expect(await moved(`${header}invariant x: all p: Person | some p[Customer] implies p in p.friends[Customer]\n`, 'x:'))
            .toEqual([into('Person'), `${header}context Person {\n    invariant x: some self[Customer] implies self in friends[Customer]\n}\n`]);
        expect((await moved(`${header}context Person { invariant x: #friends + #{ f in friends | f.age > age } < 9 and no friends+ & {self} }`, 'x:'))?.[1])
            .toBe(`${header}invariant x: all p: Person | #p.friends + #{ f in p.friends | f.age > p.age } < 9 and no p.friends+ & {p}`);
    });

    test('takes comments along, and leaves those of others', async () => {
        const inside = `${header}
// Whoever buys.
context Customer {
    // Only adults buy.
    // This is the law.
    invariant adult: age >= 18 // or older

    // One is enough.
    invariant some: some purchases
}

conjecture last: true
`;
        const outside = `${header}
// Whoever buys.
context Customer {
    // One is enough.
    invariant some: some purchases
}

// Only adults buy.
// This is the law.
invariant adult: all c: Customer | c.age >= 18 // or older

conjecture last: true
`;
        expect(await moved(inside, 'adult:')).toEqual([OUT, outside]);
        expect(await moved(outside, 'adult:')).toEqual([into('Customer'), inside.replace(/ {4}\/\/ Only[^]*\/\/ or older\n\n/, '').replace('some purchases\n', 'some purchases\n    // Only adults buy.\n    // This is the law.\n    invariant adult: age >= 18 // or older\n')]);
        // A comment that belongs to nothing keeps its context.
        expect(await moved(`${header}context Customer {\n    // To do.\n\n    invariant adult: age >= 18\n}\n`, 'adult')).toEqual([OUT, `${header}context Customer {\n    // To do.\n}\n\ninvariant adult: all c: Customer | c.age >= 18\n`]);
    });

    test('gives a context on one line a line for each of its statements', async () => {
        const axioms = `${header}context Customer { invariant adult: age >= 18 }\ninvariant x: all c: Customer |\n    some c.purchases\n    and c.age > 3\n`;
        expect(await moved(axioms, 'x:')).toEqual([into('Customer'), `${header}context Customer {\n    invariant adult: age >= 18\n    invariant x: some purchases\n        and age > 3\n}\n`]);
        expect(await moved(`${header}context Customer {}\ninvariant x: all c: Customer | c.age > 3`, 'x:')).toEqual([into('Customer'), `${header}context Customer {\n    invariant x: age > 3\n}\n`]);
        expect(await moved(`${header}context Customer { invariant a: age > 3 invariant b: age > 4 }\n`, 'a:')).toEqual([OUT, `${header}context Customer { invariant b: age > 4 }\n\ninvariant a: all c: Customer | c.age > 3\n`]);
        // In the line endings of the file.
        const windows = axioms.replace(/\n/g, '\r\n');
        expect((await moved(windows, 'x:'))?.[1]).toBe(`${header}context Customer {\n    invariant adult: age >= 18\n    invariant x: some purchases\n        and age > 3\n}\n`.replace(/\n/g, '\r\n'));
    });

    test('changes the states that name the class of the context', async () => {
        const state = (name: string) => `state Odd of shop {\n    individual Ana instanceOf Person { age = 3 }\n    expect violation of ${name}\n}\n`, inside = `${header}context Person {\n    invariant adult: age >= 18\n}\n`;
        const files = { 'shop.tonto': shop, 'rules.axioms': inside, 'odd.state': state('Person.adult'), 'short.state': state('adult') }, move = await workspace(files), outside = (await move('adult'))!.files;
        expect(outside).toMatchObject({ 'odd.state': state('adult'), 'short.state': state('adult') });
        // The name is enough on the way back, unless something else has it too.
        expect((await move('adult', outside))!.files).toMatchObject({ 'rules.axioms': inside, 'odd.state': state('adult') });
        const two = { ...outside, 'rules.axioms': `${outside['rules.axioms']}context Product { invariant adult: price > 0 }\n` };
        expect((await move('adult', two))!.files).toMatchObject({ 'odd.state': state('Person.adult'), 'short.state': state('Person.adult') });
    });

    test('is not offered where it would change what is said, or cannot be said', async () => {
        // A name that only the context has.
        expect(await moved(`${header}context Person {\n    let old = 60\n    invariant x: age < old\n}`, 'x:')).toBeUndefined();
        // The name is taken there.
        expect(await moved(`${header}context Person { invariant adult: age > 1 }\ninvariant adult: true`, 'adult: age')).toBeUndefined();
        // It is about no type, or about whether there is an instance.
        for (const formula of ['true', 'some Person.instances', 'some p: Person | p.age > 3', 'all p in Person.instances | p.age > 3', 'one p: Person | p.age > 3']) expect(await moved(`${header}invariant x: ${formula}`, 'x:')).toBeUndefined();
        // Only an invariant and a conjecture have another place.
        expect(await moved(`${header}context Person { invariant: unique age }`, 'unique')).toBeUndefined();
        expect(await moved(`definition: ${header}Customer iff age > 3`, 'iff')).toBeUndefined();
        // Nothing can be compared with an axiom that cannot be read.
        expect(await moved(`${header}context Person { invariant x: age > nothing }`, 'x:')).toBeUndefined();
        expect(await moved(`${header}context Person { invariant x: age > }`, 'x:')).toBeUndefined();
        // A draft is read with an ontology only if it names one.
        const draft = async (first: string) => (await workspace({ 'shop.tonto': shop.replace(' axioms rules', ''), 'draft.axioms': `${first}invariant x: all p: Person | p.age > 3` }))('x:');
        expect([(await draft('axioms draft of shop\n'))?.title, await draft('axioms draft of nothing\n'), await draft('')]).toEqual([into('Person'), undefined, undefined]);
    });

    test('can use what the document defines with "let"', async () => {
        const inside = `${header}let grown(p: Person) iff p.age > 17\ncontext Customer {\n    invariant x: grown(self) and (let n = #friends | n < age)\n}\n`;
        expect(await moved(inside, 'x:')).toEqual([OUT, `${header}let grown(p: Person) iff p.age > 17\ninvariant x: all c: Customer | grown(c) and (let n = #c.friends | n < c.age)\n`]);
    });

    test('changes the states that quote one without a name', async () => {
        const state = (entry: string) => `state Odd of shop {\n    individual Ana instanceOf Person { age = 3 }\n    expect violation of ${entry}\n}\n`, inside = `${header}context Person {\n    invariant: age >= 18\n}\n`;
        const files = { 'shop.tonto': shop, 'rules.axioms': inside, 'odd.state': state('Person."age >= 18"'), 'short.state': state('"age>=18"') }, move = await workspace(files), outside = (await move('age'))!.files;
        expect(outside).toMatchObject({ 'odd.state': state('"all p: Person | p.age >= 18"'), 'short.state': state('"all p: Person | p.age >= 18"') });
        expect((await move('all p', outside))!.files).toMatchObject({ 'rules.axioms': inside, 'odd.state': state('"age >= 18"') });
        // Another class has one that reads the same.
        const two = { ...outside, 'rules.axioms': `${outside['rules.axioms']}\ncontext Customer {\n    invariant: age >= 18\n}\n` };
        expect((await move('all p', two))?.files).toMatchObject({ 'odd.state': state('Person."age >= 18"') });
    });

    test('is made in an ontology with packages, and in a state of an ontology that imports it', async () => {
        const files = {
            'library.tonto': 'ontology library bundles\n    people from <people.tonto>\naxioms rules', 'people.tonto': 'package people in library\nkind Reader { age: number }',
            'rules.axioms': 'axioms rules of library\ncontext Reader {\n    invariant grown: age > 9\n}\n',
            'town.tonto': 'ontology town\nimport library from <library.tonto>\nkind House', 'odd.state': 'state Odd of town {\n    individual Ana instanceOf library.Reader { age = 3 }\n    expect violation of library.Reader.grown\n}\n'
        };
        const found = await (await workspace(files))('grown');
        expect(found?.files).toMatchObject({ 'rules.axioms': 'axioms rules of library\ninvariant grown: all r: Reader | r.age > 9\n', 'odd.state': files['odd.state'].replace('Reader.grown', 'grown') });
    });

    test('is as possible for an independence claim, which no state can name', async () => {
        expect(await moved(`${header}context Customer {\n    invariant adult: age >= 18\n    independence old: age > 60\n}`, 'old')).toEqual([OUT, `${header}context Customer {\n    invariant adult: age >= 18\n}\n\nindependence old: all c: Customer | c.age > 60`]);
        expect(await moved(`${header}independence: all c: Customer | c.age > 60`, 'all c')).toEqual([into('Customer'), `${header}context Customer {\n    independence: age > 60\n}`]);
    });

    test('is possible for every invariant and conjecture of the patterns', async () => {
        const word = (kind: string, text: string) => new RegExp(`${kind} ([\\w-]+)`).exec(text)![1];
        const refused = await Promise.all(AXIOM_PATTERNS.map(async ({ name, model, axioms, states }) => {
            const move = await workspace({ [`${word('ontology', model)}.tonto`]: model, [`${word('axioms', axioms)}.axioms`]: axioms, ...Object.fromEntries(states.map(state => [`${word('state', state)}.state`, state])) });
            const found = await Promise.all([...axioms.matchAll(/(?<=\{\s*|^\s*)(invariant|conjecture) \w+:.*/gm)].map(async ([said]) => await move(said) ? [] : [`${name}: ${said}`]));
            return found.flat();
        }));
        expect(refused.flat()).toEqual([]);
    });
});
