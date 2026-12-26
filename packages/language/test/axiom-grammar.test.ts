import { readFileSync } from 'node:fs';
import { EmptyFileSystem, isAstNode } from 'langium';
import { describe, expect, test } from 'vitest';
import { createAxiomServices } from '../src/axioms-module.js';
import type { Query } from '../src/generated-axioms/ast.js';
import { TontoGrammar } from '../src/generated/grammar.js';
import { parseInput, parseQuery } from '../src/state/parse.js';
import { StateError } from '../src/state/syntax.js';
import { createTontoServices } from '../src/tonto-module.js';

const services = createAxiomServices();
type Format = 'axioms' | 'state' | 'query';

/** The first mistake, as `line:column message`, or `undefined`. */
function mistake(format: Format, text: string): string | undefined {
    try {
        if (format === 'query') parseQuery(text, 0);
        else parseInput(format, text);
        return undefined;
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        const { line, column, message } = error.diagnostic;
        return `${line}:${column} ${message}`;
    }
}

/** A tree in prefix notation, so that a test can say how operators group. */
function shape(node: unknown): string {
    if (!isAstNode(node)) return String(node);
    const n = node as unknown as Record<string, unknown> & { $type: string };
    switch (n.$type) {
        case 'Query': return shape(n.expression);
        case 'BinaryExpression': return `(${n.negated ? 'not ' : ''}${n.operator} ${shape(n.left)} ${shape(n.right)})`;
        case 'DefaultedValue': return `(else ${shape(n.left)} ${shape(n.right)})`;
        case 'Negation': return `(not ${shape(n.operand)})`;
        case 'PrefixExpression': case 'SetTest': return `(${n.operator ?? n.quantifier} ${shape(n.operand)})`;
        case 'QuantifiedFormula': return `(${n.quantifier}| ${shape(n.body)})`;
        case 'LocalAuxiliary': return `(let| ${shape(n.body)})`;
        case 'Grouping': return shape(n.expression);
        case 'Navigation': return `${shape(n.receiver)}.${n.member}${n.closure ?? ''}`;
        case 'NameReference': return `${n.name}${n.closure ?? ''}`;
        case 'SelfReference': return `self${n.closure ?? ''}`;
        case 'NumberLiteral': case 'StringLiteral': case 'BooleanLiteral': return String(n.value);
        case 'SetExpression': return `{${(n.elements as unknown[]).map(shape).join(' ')}}`;
        case 'Comprehension': return `{| ${shape(n.condition)}}`;
        default: throw new Error(n.$type);
    }
}

function read(text: string): string {
    const { value, lexerErrors, parserErrors } = services.query.parser.LangiumParser.parse<Query>(text);
    expect([...lexerErrors, ...parserErrors].map(e => e.message), text).toEqual([]);
    return shape(value);
}

describe('operators (relational-extension §5.2)', () => {
    test.each([
        ['a + b * c', '(+ a (* b c))'],
        ['a - b - c', '(- (- a b) c)'],
        ['a + b & c', '(+ a (& b c))'],
        ['# a.b + 1 = - c', '(= (+ (# a.b) 1) (- c))'],
        ['not a = b and c', '(and (not (= a b)) c)'],
        ['a not in b or c and d', '(or (not in a b) (and c d))'],
        ['a implies b implies c', '(implies a (implies b c))'],
        ['a implies b iff c or d', '(iff (implies a b) (or c d))'],
        ['some a + b and no c', '(and (some (+ a b)) (no c))'],
        // What a quantifier or a "let" binds reaches as far as it can.
        ['a and some x: T | b or c', '(and a (some| (or b c)))'],
        ['(some x: T | b) or c', '(or (some| b) c)'],
        ['not all x in a, y, z in b | c implies d', '(not (all| (implies c d)))'],
        ['let busy iff some l in loans | some l.dueOn | busy', '(let| busy)'],
        ['a else b else 3', '(else (else a b) 3)'],
        ['{ x in a | b iff c }', '{| (iff b c)}'],
        ['{a, b.c, (d else 1), {}}', '{a b.c (else d 1) {}}'],
        ['{}', '{}']
    ])('%s', (text, expected) => expect(read(text)).toBe(expected));
});

describe('closure and infix operators (relational-extension §5.3)', () => {
    test.each([
        ['parent+', 'parent+'],
        ['parent+.organization', 'parent+.organization'],
        ['parent+ + relatedUnits', '(+ parent+ relatedUnits)'],
        ['parent* = ancestorsOrSelf', '(= parent* ancestorsOrSelf)'],
        ['parent+ - x', '(- parent+ x)'],
        ['parent + relatedUnits', '(+ parent relatedUnits)'],
        ['parent+relatedUnits', '(+ parent relatedUnits)'],
        ['parent+(relatedUnits)', '(+ parent relatedUnits)'],
        ['parent+{x}', '(+ parent {x})'],
        ['parent+#x', '(+ parent (# x))'],
        ['parent+-x', '(+ parent (- x))'],
        ['parent+// a comment\n', 'parent+'],
        ['parent+/* a comment */.name', 'parent+.name'],
        ['units*2', '(* units 2)'],
        ['units * 2', '(* units 2)'],
        ['(a)+ b', '(+ a b)'],
        ['3+ b', '(+ 3 b)'],
        ['self.unité+', 'self.unité+'],
        // Tonto's names contain these characters, so only spaces make them operators.
        ['a-b', 'a-b'], ['a/b', 'a/b'], ['a - b', '(- a b)']
    ])('%s', (text, expected) => expect(read(text)).toBe(expected));
});

describe('the words of these formats are also names (relational-extension §3.3)', () => {
    const operators = ['iff', 'implies', 'or', 'and', 'not', 'in', 'subsets', 'disjoint', 'else', 'some', 'no', 'all', 'one', 'self', 'true', 'false'];
    const spelled = (format: Format) => services[format].parser.TokenBuilder.buildTokens(services[format].Grammar) as { name: string }[];
    const keywords = [...new Set((['axioms', 'state', 'query'] as const).flatMap(format => spelled(format).map(t => t.name)))]
        .filter(name => /^[a-z]+$/i.test(name) && !/^[A-Z]+$/.test(name));

    test('every one is a name after a dot', () => {
        expect(keywords).toEqual(expect.arrayContaining([...operators, 'axioms', 'context', 'date']));
        for (const word of keywords) {
            expect(mistake('query', `p.${word} = q.${word}.x`), word).toBeUndefined();
            expect(mistake('axioms', `definition: core.${word} iff some x\ndefinition: core.${word}(a, b) iff some a\nPerson(core.${word})`), word).toBeUndefined();
            expect(mistake('state', `state S of x { individual a instanceOf core.${word} { b = x } a.${word} = 3 }`), word).toBeUndefined();
        }
    });

    test('those that are no operators are names wherever one is expected', () => {
        for (const word of keywords.filter(word => !operators.includes(word))) {
            for (const text of [`definition: ${word} iff some x`, `context ${word} { invariant: unique ${word}, ${word} conjecture ${word}: acyclic ${word} }`, `individual ${word} instanceOf ${word}, ${word}`,
                `invariant ${word}: all ${word}: ${word} | ${word}(${word}) and some ${word}.x`, `let ${word}(${word}: ${word}) = ${word}`,
                `axioms ${word} of ${word}`, `${word}(${word}) ${word}.x = ${word}`]) {
                expect(mistake('axioms', text), text).toBeUndefined();
            }
            expect(mistake('state', `state ${word} of ${word} { individual ${word} kind ${word} specializes ${word} ${word}(${word}) }`), word).toBeUndefined();
            expect(mistake('query', `${word} in {${word}, #${word}}`), word).toBeUndefined();
        }
    });

    test('an operator is a name nowhere else', () => {
        for (const word of operators) {
            if (word !== 'self') expect(mistake('axioms', `definition: ${word} iff some x`), word).toBeDefined();
            expect(mistake('axioms', `context C { definition: ${word} = 3 }`), word).toBeDefined();
        }
        // Tonto lets a relation be called "self", and no receiver can be meant here.
        expect(mistake('axioms', 'definition: self(x, y) iff x = y')).toBeUndefined();
    });

    test('a definition can be of something that is called like the start of an axiom', () => {
        for (const word of ['definition', 'invariant', 'context', 'let', 'individual']) {
            expect(mistake('axioms', `definition: Person.${word}(x, y) iff x = y`), word).toBeUndefined();
            expect(mistake('axioms', `definition: ${word}(x, y) iff x = y`), word).toBeUndefined();
            expect(mistake('axioms', `definition: ${word} iff true`), word).toBeUndefined();
            expect(mistake('axioms', `context C { definition: ${word} = 3 }`), word).toBeUndefined();
        }
    });

    test.each([
        ['Worker iff some jobs', '1:1', 'Worker iff'], ['core.Worker iff some jobs', '1:1', 'core.Worker iff'], ['definition iff some jobs', '1:1', 'definition iff'],
        ['worksFor(e, o) iff o in e.employers', '1:1', 'worksFor(e, o) iff'], ['context Order { total = 3 }', '1:17', 'total ='], ['context Order { definition = 3 }', '1:17', 'definition =']
    ])('a definition without its first word is told to have one: %s', (text, at, head) => {
        expect(mistake('axioms', text)).toBe(`${at} Begin a definition with "definition:", as in "definition: ${head} …".`);
    });

    test('Tonto shares the header keyword, and what it says of an attribute or a generalization set', () => {
        const { TokenBuilder } = createTontoServices(EmptyFileSystem).Tonto.parser;
        const tonto = (TokenBuilder.buildTokens(TontoGrammar()) as { name: string }[]).map(t => t.name);
        for (const word of ['axioms', 'unique', 'disjoint']) expect(tonto).toContain(word);
        for (const word of ['state', 'context', 'invariant', 'let', 'iff', 'individual', 'acyclic', 'self', 'some']) {
            expect(tonto).not.toContain(word);
        }
    });

    test('the editor colors every one', () => {
        const patterns = (file: string) => {
            const { patterns } = JSON.parse(readFileSync(new URL(`../../extension/syntaxes/${file}.tmLanguage.json`, import.meta.url), 'utf8')) as
                { patterns: { match?: string }[] };
            return JSON.stringify(patterns);
        };
        const colored = patterns('tonto-axioms') + patterns('tonto-state') + patterns('tonto');
        for (const word of keywords) expect(colored, word).toMatch(new RegExp(`(\\\\b|[(|])${word}([|)]|\\\\)`));
    });
});

describe('a mistake is reported where it is', () => {
    test.each<[Format, string, string]>([
        // Far into a formula, and not where the axiom or the quantifier begins.
        ['axioms', 'definition: Worker iff\n    some x in jobs, y in x.tasks | x.a = 3 and', '2:44 Something is missing after "and".'],
        ['axioms', 'definition: Worker iff some jobs\ncontext Loan { definition: total = 3 + }', '2:38 Something is missing after "+".'],
        ['axioms', 'Worker if some jobs', "1:8 Expecting 'iff', '=', '{', 'in' or '(' but found `if`."],
        ['axioms', 'individual', '1:1 Something is missing after "individual".'],
        ['axioms', 'definition: Worker iff a 3 b', '1:26 Only a fact begins with a value, as in "3 in …". Otherwise an operator is missing before it.'],
        ['axioms', 'definition: Worker iff some jobs\naxioms a of b', '2:1 Write the header "axioms … of …" once, before everything else.'],
        ['axioms', "context C { name = 'Ana }", '1:20 Expected a closed string.'],
        ['axioms', 'context C { disjoint a }', '1:13 "disjoint" stands between two sets, as in "invariant: staff disjoint patients".'],
        ['query', 'some x in E', "1:12 Expecting '|' but found the end of the query."],
        ['query', 'parent+ relatedUnits', '1:9 "+" is attached to "parent" and repeats it. If it should join two operands, put a space on each side of it.'],
        ['axioms', 'context C { definition: a = parent+ {} }', '1:37 "+" is attached to "parent" and repeats it. If it should join two operands, put a space on each side of it.'],
        ['axioms', 'definition: Worker iff some parent+ units\ncontext C { definition: a = 3 }', '1:37 "+" is attached to "parent" and repeats it. If it should join two operands, put a space on each side of it.'],
        ['query', '#parent +', '1:10 "+" needs something to its right here. To repeat "parent", attach it, as in "parent+".'],
        ['query', 'some a = b', '1:8 "some" gives a formula, which "=" cannot take. Put its operand in parentheses.'],
        ['query', 'a subsets b subsets c', '1:13 "subsets" cannot take the comparison before it. Join two comparisons with "and".'],
        ['query', 'a not subsets b', '1:3 Only "in" takes "not" before it. Write "not (a subsets b)" if some member is outside, or "a disjoint b" if all are.'],
        ['axioms', 'context core.Employee { definition: worksFor(e, o) iff some e }', '1:37 Define a relation outside the context, as in "definition: core.Employee.worksFor(x, y) iff …".'],
        ['axioms', 'context Person { definition: Worker iff some jobs }', '1:30 Define a type outside the context, as in "definition: Worker iff …".'],
        ['axioms', 'context Person { Worker iff some jobs }', '1:18 Define a type outside the context, as in "definition: Worker iff …".'],
        ['axioms', 'definition: worksFor(e: Employee, o: Organization) iff some e', '1:23 The declaration of the relation gives the types of its participants. Write only their names, as in "definition: worksFor(x, y) iff …".'],
        ['axioms', 'definition: Worker', "1:19 Expecting 'iff' or '=' but found the end of the file."],
        ['axioms', 'definition: total(o) = 3', '1:13 This equation needs the context of the class that declares it. Write "context … { definition: total = … }", with "self" in place of o.'],
        ['axioms', 'definition: total = 3', '1:13 This equation needs the context of a type. Write "context … { definition: total = … }".'],
        ['axioms', 'definition: Order.total = 3', '1:13 Define an attribute or an end in the context of its type, as in "context Order { definition: total = … }".'],
        ['query', '{a = b}', '1:4 A set lists values, not formulas. To select its members, bind one variable as in "{ x: loans | no x.dueOn }".'],
        ['query', '{x, y in E | F}', '1:7 A set lists values, not formulas. To select its members, bind one variable as in "{ x: loans | no x.dueOn }".'],
        ['query', 'loans[no dueOn]', '1:7 Brackets take the name of one type or of a "let" with one parameter. Write another condition as in "{ x: loans | no x.dueOn }".'],
        ['query', 'p.f()()', '1:6 Only the name of a type, a relation or a "let" takes arguments, as in "Person(x)".'],
        ['state', 'state S of x {\n    context P { age = 3 }\n}', '2:5 A state gives facts. Write definitions and invariants in a document of axioms.'],
        ['state', 'state S of x {\n    invariant: a\n}', '2:5 A state gives facts. Write an invariant in a document of axioms, or "expect: …" for what holds in this state.'],
        ['state', 'state S of x { definition: P iff a }', '1:16 A state gives facts. Write definitions and invariants in a document of axioms.'],
        ['state', 'state S of x { P iff a }', '1:18 A state gives facts. Write definitions and invariants in a document of axioms.'],
        ['state', 'state S of x { a.b = 3 + 4 }', '1:24 A fact gives values with "=" or "in", and computes nothing, so "+" has no place here.'],
        ['state', 'state S of x { Foo A }', '1:16 "Foo" is no stereotype. Declare a type as in "subkind A specializes …", or an individual as in "individual A: Foo".']
    ])('%s: %s', (format, text, expected) => expect(mistake(format, text)).toBe(expected));
});

test('a string has no escapes', () => {
    expect(parseQuery('"C:\\new"', 0)).toMatchObject({ name: JSON.stringify('C:\\new') });
});

test('the generator does not find the output of one project in that of the other', () => {
    // It would ask whether to delete it, and an unattended build would wait for the answer.
    const [tonto, axioms] = ['langium-config', 'langium-config.axioms'].map(file =>
        (JSON.parse(readFileSync(new URL(`../${file}.json`, import.meta.url), 'utf8')) as { out: string }).out + '/');
    expect(tonto.startsWith(axioms) || axioms.startsWith(tonto)).toBe(false);
});
