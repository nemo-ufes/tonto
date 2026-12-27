import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { formatStandalone } from '../src/state/format.js';
import type { Format } from '../src/state/recovery.js';

const examples = fileURLToPath(new URL('../../../docs/examples/', import.meta.url));
const documents = readdirSync(examples, { recursive: true, encoding: 'utf8' }).filter(name => /\.(axioms|state)$/.test(name));
const formatOf = (name: string) => name.split('.').at(-1) as Format;

describe('the layout of axioms and states', () => {
    test.each(documents)('leaves the example %s as it is', name => {
        const text = readFileSync(join(examples, name), 'utf8');
        expect(formatStandalone(formatOf(name), text)).toBe(text);
    });

    test.each(documents)('restores the indentation and the spacing of %s', name => {
        // The space before a comment is the author's, so this leaves the comments out.
        const text = readFileSync(join(examples, name), 'utf8').replaceAll(/\/\/.*|\/\*[^]*?\*\//g, '').replaceAll(/[ \t]+$/gm, '').trimStart();
        const expected = formatStandalone(formatOf(name), text)!;
        const disturbed = expected.replaceAll(/ *([,:|=()[\]{}]) */g, (all, mark: string) => mark === '(' ? all : mark).replaceAll(/^(?=\S)|^ +/gm, blanks => blanks + '   ');
        expect(disturbed).not.toBe(expected);
        expect(formatStandalone(formatOf(name), disturbed)).toBe(expected);
    });

    test.each<[string, Format, string, string]>([
        ['the parts of an expression', 'axioms',
            'definition: Worker   iff some  jobs and #jobs>3\ndefinition: worksFor( p ,o )iff o in p . jobs+ . employer [ Company ]\nlet  f( x :Person )=x.age*-1- -x.age+(2 -1)',
            'definition: Worker iff some jobs and #jobs > 3\ndefinition: worksFor(p, o) iff o in p.jobs+.employer[Company]\nlet f(x: Person) = x.age * -1 - -x.age + (2 - 1)\n'],
        ['sets and comprehensions', 'axioms',
            'invariant a:{ 1,2 }subsets{x in ages|x>1}\ninvariant :  no { }&{ y in{ 3 }|some(y) }',
            'invariant a: {1, 2} subsets { x in ages | x > 1 }\ninvariant: no {} & { y in {3} | some (y) }\n'],
        ['a word that is a name after a dot', 'axioms', 'invariant: x.in (y) and not(x in z)\ninvariant: some x.not+3', 'invariant: x.in(y) and not (x in z)\ninvariant: some x.not + 3\n'],
        ['the items of a context', 'axioms',
            'context Person{\ndefinition: total=a\n        + b\n  invariant :\n    total>0\n\n\n\n      invariant :unique name ,age }',
            'context Person {\n    definition: total = a\n            + b\n    invariant:\n      total > 0\n\n    invariant: unique name, age }\n'],
        ['a line that continues a statement without being set off', 'axioms', 'definition: Worker iff\nsome jobs\nand (\nx\n)', 'definition: Worker iff\n    some jobs\n    and (\n    x\n)\n'],
        ['the items of a state', 'state',
            '\n\nstate S of x{\nsubkind Van( instanceOf Model,Kind )specializes Car\n individual v instanceOf Van{ a= -3\nL in loans}\nno v.b\n  }\n\n',
            'state S of x {\n    subkind Van (instanceOf Model, Kind) specializes Car\n    individual v instanceOf Van { a = -3\n        L in loans }\n    no v.b\n}\n'],
        ['a colon before types and before values', 'state',
            'state S of x {\nsubkind Van(:Model , Kind)specializes Car\nindividual v:Van{ a = 3 }\nindividual w :Van,Car\nexpect:all x:v.loans,y :Van|x!=y\n}',
            'state S of x {\n    subkind Van (: Model, Kind) specializes Car\n    individual v: Van { a = 3 }\n    individual w: Van, Car\n    expect: all x: v.loans, y: Van | x != y\n}\n'],
        ['the values of a datatype', 'state',
            'state S of x {\na.home=Address{city="x"  lines={"a","b"}}\na.cpf  =  CPF"1"\na.bill = Bill {\nsum=Money{ amount=1 }\n}\n}',
            'state S of x {\n    a.home = Address { city = "x", lines = {"a", "b"} }\n    a.cpf = CPF "1"\n    a.bill = Bill {\n        sum = Money { amount = 1 }\n    }\n}\n'],
        ['a value in an expression', 'axioms', 'invariant: home=Address{city="x"} or {Address{}}={}\n', 'invariant: home = Address { city = "x" } or {Address {}} = {}\n'],
        ['an empty block', 'state', 'state S of x { }\n', 'state S of x {}\n'],
        ['tabs', 'axioms', 'context A {\n\tinvariant a:\n\t\t\tx\n}', 'context A {\n    invariant a:\n            x\n}\n'],
        ['comments', 'axioms',
            '  // about it all\naxioms a of b   // the header\ncontext A {\n// before\n  definition: x = 3 // aligned\n  definition: yy = 4   // aligned\n  /* two\n     lines\n\n   */ definition: z = 5 /* and */ + 1\n    // within\n    + 2\n// last\n}\n// after',
            '// about it all\naxioms a of b   // the header\ncontext A {\n    // before\n    definition: x = 3 // aligned\n    definition: yy = 4   // aligned\n    /* two\n       lines\n\n     */ definition: z = 5 /* and */ + 1\n      // within\n      + 2\n    // last\n}\n// after\n']
    ])('sets out %s', (_, format, text, expected) => {
        expect(formatStandalone(format, text)).toBe(expected);
        expect(formatStandalone(format, expected)).toBe(expected);
        const crlf = (s: string) => s.replaceAll('\n', '\r\n');
        expect(formatStandalone(format, crlf(text))).toBe(crlf(expected));
    });

    test('does nothing to a document with a syntax error', () => {
        expect(formatStandalone('axioms', 'Worker   iff')).toBeUndefined();
        expect(formatStandalone('state', 'state S of x {')).toBeUndefined();
        expect(formatStandalone('axioms', '')).toBe('');
    });
});
