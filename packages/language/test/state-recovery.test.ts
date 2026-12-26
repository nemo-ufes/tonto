import { describe, expect, test } from 'vitest';
import { checkAxioms, evaluateState } from '../src/index.js';
import { parseInput } from '../src/state/parse.js';
import type { Format } from '../src/state/recovery.js';

/** Every syntax error of a document, and what is still read of it. */
function reading(format: Format, text: string) {
    const errors: string[] = [];
    const input = parseInput(format, text, 'document', undefined,
        { tolerate: ({ diagnostic: { line, column, message } }) => { errors.push(`${line}:${column} ${message}`); } });
    return { errors, input };
}

describe('a document with several syntax errors', () => {
    test('reports each one, and reads the statements between them', () => {
        const { errors, input } = reading('axioms', `axioms a of b
invariant one: x >
invariant two: y > 1 and
context Foo {
    total = a +
    invariant fine: total > 1
    invariant bad: some x in | y
    let z = 3
}
Worker iff some (loans
individual Ana instanceOf Person
Ana.age = 3`);
        expect(errors).toEqual([
            '2:18 Something is missing after ">".',
            '3:22 Something is missing after "and".',
            '5:15 Something is missing after "+".',
            '7:30 Expecting an expression but found `|`.',
            '10:17 This "(" is not closed.']);
        expect(input.definitions.map(d => d.name)).toEqual(['fine']);
        expect(input.contexts.map(c => c.text)).toEqual(['Foo']);
        expect(input.individuals.map(i => i.text)).toEqual(['Ana']);
    });

    test('does the same for a state, and remembers the names that are lost', () => {
        const { errors, input } = reading('state', `state S of b {
    subkind A specializes B
    subkind C D
    individual Ana instanceOf Person {
        age = 3 + 4
        name = "x"
        loans = {L1, L2
    }
    individual Bob instanceOf {
        a = 3
    }
    Ana.age = 3
    foo(Ana, Bob
    individual Carl
}`);
        expect(errors).toEqual([
            '3:15 Write "subkind C specializes D" to give the supertype.',
            '5:17 A fact gives values with "=" or "in", and computes nothing, so "+" has no place here.',
            '7:17 This "{" is not closed.',
            '9:20 Something is missing after "instanceOf".',
            '13:8 This "(" is not closed.']);
        expect(input.individuals.map(i => i.text)).toEqual(['Ana', 'Carl']);
        expect(input.lost).toEqual(['C', 'Bob']);
    });

    test('reads on where a block is not closed', () => {
        const items = '{\n    invariant x: total > 1\n    let k = 3\n', named = (text: string) => {
            const { errors, input } = reading('axioms', text);
            return [errors, input.contexts.map(c => c.text), input.lost];
        };
        // What the first block declares is not read, but known to be lost.
        expect(named(`context Foo ${items}\ncontext Bar ${items}}`)).toEqual([['1:13 This "{" is not closed.'], ['Bar'], ['k']]);
        expect(named(`context Foo ${items}`)).toEqual([['4:1 Expecting \'}\' but found the end of the file.'], ['Foo'], []]);
    });

    test('stops at a damaged header, without which nothing can be read', () => {
        const { errors, input } = reading('axioms', 'axioms a off b\nFoo iff\nBar iff');
        expect(errors).toHaveLength(1);
        expect(input.definitions).toEqual([]);
    });
});

const hiring = `ontology hiring
kind Person { name: string age: number }
role Employee specializes Person
kind Company
relation Person (staff) [*] -- worksFor -- [*] (employers) Company`;

describe('half of a statement', () => {
    const rest = 'definition: Adult iff age >= 18\ninvariant few: #Person.instances < 100';

    test.each<[string, string[]]>([
        ['Adu', ['2:1 Something is missing after "Adu".']],
        ['definition', ['2:1 Something is missing after "definition".']],
        ['definition: Adu', ["2:13 Expecting 'iff' or '=' after \"Adu\"."]],
        ['invariant', ['2:1 Something is missing after "invariant".']],
        ['let', ['2:1 Something is missing after "let".']],
        ['let cheap', ["2:5 Expecting '=' or 'iff' after \"cheap\"."]],
        ['individual instanceOf Person', ['2:12 Give a name before "instanceOf", as in "individual Ana instanceOf Person".']],
        ['individual Ana instanceOf Person foo', ['2:34 "foo" has no place here. Separate several types with commas.']],
        ['individual Ana instanceOf Person Person', ['2:34 "Person" is here twice.']],
        ['individual Ana instanceOf instanceOf Person', ['2:27 "instanceOf" is here twice.']]
    ])('is reported where it is, and what follows is read: %s', (line, said) => {
        const { errors, input } = reading('axioms', `axioms a of b\n${line}\n${rest}`);
        expect(errors).toEqual(said);
        expect(input.definitions.map(d => d.name)).toEqual(['Adult', 'few']);
    });

    test.each<[string, string]>([
        ['individual Ana instanceOf Person cars { age = 20 }', '2:34 "cars" has no place here. Separate several types with commas.'],
        ['individual Ana instanceOf { age = 20 }', '2:16 Something is missing after "instanceOf".'],
        ['individual Ana instanceOf Person\ncars', '3:1 Something is missing after "cars".']
    ])('does the same in a state: %s', (line, said) => {
        const { errors, input } = reading('state', `state S of b {\n${line}\nindividual Bo instanceOf Person\n}`);
        expect(errors).toEqual([said]);
        expect(input.individuals.map(i => i.text)).toContain('Bo');
    });

    test('a state that a brace too many or too few surrounds', () => {
        const body = '\n    individual Ana instanceOf Person\n    individual Bo instanceOf Person\n';
        expect(reading('state', `state S of b${body}}`).errors).toEqual(['2:5 What a state holds goes in braces, as in "state S of b { … }".']);
        expect(reading('state', `state S of b {\n    }${body}}`).errors).toEqual(['2:5 This "}" has no "{" before it.']);
    });

    // An extension host once ran out of memory over this.
    test('a stray comma before a statement ends', () => {
        const { errors } = reading('state', 'state S of b {\n    individual Ana instanceOf Person\n    ,x: A = {Ana}\n}');
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.every(e => e.startsWith('3:'))).toBe(true);
    }, 5_000);
});

describe('a document with errors of several kinds', () => {
    const said = async (axioms: string) => (await checkAxioms({ ontology: hiring, axioms })).diagnostics.map(d => `${d.line} ${d.code}`);

    test('reports the unknown names, the types and the syntax of one document together', async () => {
        expect(await said(`invariant: some Missing.instances
invariant: all p in Person.instances | p.name > 3
Employee iff some employers and
context Person {
    invariant: some salary
    invariant: some employers.staff
    invariant: unique nickname
}
Company.staff = 3`)).toEqual(expect.arrayContaining(['1 navigation-end-unresolved', '2 expression-type-mismatch', '3 syntax-error', '7 navigation-end-unresolved']));
    });

    test('says nothing of a name whose declaration has the error', async () => {
        expect(await said(`let seniors = { p in Person.instances | p.age > }
invariant: some seniors
individual Acme instanceOf
invariant: Company(Acme)`)).toEqual(['1 syntax-error', '3 syntax-error']);
    });

    test('survives a sign before the first word', async () => {
        for (const sign of [';', '"', '∀', '" ==', '?']) {
            const { diagnostics } = await checkAxioms({ ontology: 'ontology people\nkind Person', axioms: `${sign} axioms rules of people\ninvariant a: some Person.instances` });
            expect(diagnostics[0], sign).toMatchObject({ code: 'syntax-error' });
        }
    });

    test('lists every error of a state, and does not evaluate it', async () => {
        const { diagnostics } = await evaluateState({ ontology: hiring, axioms: 'invariant: no Person.instances', state: `state S of hiring {
    individual Ana instanceOf Persona
    individual Bo instanceOf Person { name = 3 nickname = "x" }
    individual Cy instanceOf Person { age = 3 + }
    worksFor(Bo, Nobody)
}` });
        expect(diagnostics.map(d => d.line)).toEqual([2, 3, 3, 4, 5]);
        expect(diagnostics.map(d => d.code)).not.toContain('invariant-violated');
    });
});
