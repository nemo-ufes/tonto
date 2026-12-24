import type { AstNode } from 'langium';
import type { IToken } from 'chevrotain';
import { createAxiomServices } from '../axioms-module.js';
import type { Axiomatization, Query, StateDescription } from '../generated-axioms/ast.js';
import type { AxiomParserErrorMessageProvider } from '../parser/parser-error-messages.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';
import { Converter } from './convert.js';
import { fail, identifier, type Expression, type Input, type Location } from './syntax.js';

export interface Token extends Location { text: string; offset: number }

let services: ReturnType<typeof createAxiomServices> | undefined;
const languages = () => services ??= createAxiomServices();

/** The tokens of a document of axioms or a state, without comments, and an empty one at its end. */
export function tokenize(source: string, text: string): Token[] {
    const tokens = languages().axioms.parser.Lexer.tokenize(text).tokens
        .map((t): Token => ({ source, text: t.image, offset: t.startOffset, line: t.startLine!, column: t.startColumn! }));
    return [...tokens, { source, text: '', offset: text.length, ...end(text) }];
}

function end(text: string): { line: number; column: number } {
    const lines = text.split(/\r\n?|\n/);
    return { line: lines.length, column: lines.at(-1)!.length + 1 };
}

type Format = 'axioms' | 'state' | 'query';
interface Advice { at: number; message: string }

const comparisons = ['=', '!=', '<', '<=', '>', '>=', 'in', 'subsets'];
const operators = [...comparisons, '+', '-', '&', '*', '/'];
const connectives = ['and', 'or', 'implies', 'iff', 'not', 'else'];
const quantifiers = ['all', 'some', 'no', 'one'];
const isName = (word = '') => identifier.test(word) && ![...operators, ...connectives, ...quantifiers].includes(word);

/** What a declaration of the ontology would begin with here, if one does. */
function structural(tokens: IToken[], i: number): string | undefined {
    const word = tokens[i]?.image, next = tokens[i + 1]?.image ?? '';
    if (['disjoint', 'complete'].includes(word) && ['genset', 'complete'].includes(next)) return 'generalization set';
    if (!isName(next)) return undefined;
    return word === 'relation' ? word : word === 'datatype' ? word : word === 'enum' ? 'enumeration' : word === 'genset' ? 'generalization set'
        : Object.hasOwn(STEREOTYPES, word) ? word : undefined;
}

/** Where the brackets begin that are still open before a token. */
function open(tokens: IToken[], before: number): number[] {
    const brackets: number[] = [];
    for (const [i, { image }] of tokens.slice(0, before).entries()) {
        if (['(', '{', '['].includes(image)) brackets.push(i);
        if ([')', '}', ']'].includes(image)) brackets.pop();
    }
    return brackets;
}

/** The start of the operand of a connective that ends before a token. */
function operand(tokens: IToken[], before: number): number {
    let depth = 0, i = before;
    for (; i > 0; i--) {
        const { image } = tokens[i - 1];
        if ([')', '}', ']'].includes(image)) depth++;
        else if (depth && ['(', '{', '['].includes(image)) depth--;
        else if (!depth && ['(', '{', '[', ',', ':', '|', ...connectives].includes(image)) break;
    }
    return i;
}

const factsOnly = 'A state gives facts. Write definitions and invariants in a document of axioms.';
const computesNothing = (operator: string) => `A fact gives values with "=" or "in", and computes nothing, so "${operator}" has no place here.`;

/** What to say of a character that no token of the language begins with. */
function unexpected(format: Format, text: string, offset: number): string {
    const character = text[offset];
    if (character === '@' && format === 'axioms') return 'An axiom adds no relation. Write this relation in the ontology.';
    if (/["']/.test(character)) return 'Expected a closed string.';
    // The format of a state has no operators, so its lexer already stops at them.
    if (format === 'state' && character === ':' && /\binvariant\s*$/.test(text.slice(0, offset))) return factsOnly;
    if (format === 'state' && /[+*/&<>!#|]/.test(character)) return computesNothing(character);
    return `Unexpected \`${character}\`.`;
}

/** Outside every bracket of a document of axioms. */
function atTopLevel(tokens: IToken[], i: number): Advice | undefined {
    // A declaration goes wrong at its second or its third name.
    const at = [i - 3, i - 2, i - 1, i].find(j => structural(tokens, j));
    if (at !== undefined) {
        const declared = structural(tokens, at)!;
        return { at, message: `An axiom adds no ${declared}. Write this ${declared} in the ontology` +
            `${Object.hasOwn(STEREOTYPES, declared) ? `, and its condition here, as in "${tokens[at + 1].image} iff …"` : ''}.` };
    }
    if (tokens[i - 1]?.image === 'axioms') return { at: i - 1, message: 'Write the header "axioms … of …" once, before everything else.' };
    return undefined;
}

/** Directly inside one bracket of a document of axioms: a context, or the participants of a relation. */
function inBlock(tokens: IToken[], bracket: number, i: number): Advice | undefined {
    const word = tokens[i]?.image, name = tokens[i - 1]?.image;
    if (tokens[bracket].image === '(' && word === ':' && isName(tokens[bracket - 1]?.image)) {
        return { at: i, message: 'The declaration of the relation gives the types of its participants. Write only their names, as in ' +
            `"${tokens[bracket - 1].image}(x, y) iff …".` };
    }
    let start = bracket - 1;
    while (tokens[start - 1]?.image === '.') start -= 2;
    if (tokens[start - 1]?.image !== 'context' || !isName(name)) return undefined;
    const owner = tokens.slice(start, bracket).map(t => t.image).join('');
    return word === '(' ? { at: i - 1, message: `Define a relation outside the context, as in "${owner}.${name}(x, y) iff …".` }
        : word === 'iff' ? { at: i - 1, message: `Define a type outside the context, as in "${name} iff …".` } : undefined;
}

/** Whether a brace lists values. The brace of a context or an individual follows a name, and a comprehension has a bar. */
function listsValues(tokens: IToken[], brace: number, before: number): boolean {
    return tokens[brace].image === '{' && !isName(tokens[brace - 1]?.image) && !tokens.slice(brace, before).some(t => t.image === '|');
}

/** A `+` or `*` whose spacing says something else than its author meant (section 5.3). */
function spacing(tokens: IToken[], i: number): Advice | undefined {
    const previous = tokens[i - 1], step = tokens[i - 2]?.image;
    if (previous && ['+', '*'].includes(previous.image) && previous.tokenType.name !== 'CLOSURE' && isName(step)) {
        return { at: i, message: `"${previous.image}" needs something to its right here. To repeat "${step}", attach it, as in "${step}${previous.image}".` };
    }
    // After a closure, a name can still begin the next axiom, and the parser goes wrong only after that name.
    const at = [i - 1, i - 2].find(j => tokens[j]?.tokenType.name === 'CLOSURE');
    const next = at === undefined ? undefined : tokens[at + 1]?.image;
    if (at === undefined || !next || !/^[\w"'({#]|^[^\x00-\x7f]/.test(next) || [...operators, ...connectives].includes(next)) return undefined;
    const { image } = tokens[at];
    return { at: at + 1, message: `"${image}" is attached to "${tokens[at - 1].image}" and repeats it. ` +
        `If it should join two operands, put a space on each side of it.` };
}

/** Within an expression of any of the formats, or a value of a fact. */
function inExpression(format: Format, tokens: IToken[], bracket: number | undefined, i: number): Advice | undefined {
    const word = tokens[i]?.image ?? '';
    if (bracket !== undefined && tokens[bracket].image === '[') {
        return { at: i, message: 'Brackets take the name of one type or of a "let" with one parameter. ' +
            'Write another condition as in "{ x in loans | no x.dueOn }".' };
    }
    if (bracket !== undefined && listsValues(tokens, bracket, i) && [...comparisons, ...connectives, ...quantifiers].includes(word)) {
        return { at: i, message: 'A set lists values, not formulas. To select its members, bind one variable as in "{ x in loans | no x.dueOn }".' };
    }
    if (format === 'state' && operators.includes(word)) return { at: i, message: computesNothing(word) };
    if (word === 'subsets' && tokens[i - 1]?.image === 'not') {
        return { at: i - 1, message: 'Only "in" takes "not" before it. Write "not (a subsets b)" if some member is outside, or "no (a & b)" if all are.' };
    }
    const found = word === 'not' && tokens[i + 1]?.image === 'in' ? 'not in' : word;
    if (!operators.includes(word) && found !== 'not in') return undefined;
    const from = operand(tokens, i), first = tokens[from]?.image;
    if (['some', 'no', 'one'].includes(first)) {
        return { at: i, message: `"${first}" gives a formula, which "${found}" cannot take. Put its operand in parentheses.` };
    }
    return tokens.slice(from, i).some(t => comparisons.includes(t.image))
        ? { at: i, message: `"${found}" cannot take the comparison before it. Join two comparisons with "and".` } : undefined;
}

/**
 * What to write instead, where the tokens that would fit do not say it. The
 * parser stops at token `i`, which may come after the mistake.
 */
function advice(format: Format, tokens: IToken[], i: number): Advice | undefined {
    const word = tokens[i]?.image ?? '', previous = tokens[i - 1]?.image, brackets = open(tokens, i), bracket = brackets.at(-1);
    // The items of a state are already within its braces.
    const top = brackets.length === (format === 'state' ? 1 : 0);
    if (format === 'state' && (word === 'iff' || top && ['invariant', 'context', 'let'].includes(previous!))) {
        return { at: word === 'iff' ? i : i - 1, message: factsOnly };
    }
    const known = format !== 'axioms' ? undefined : top ? atTopLevel(tokens, i) : brackets.length === 1 ? inBlock(tokens, bracket!, i) : undefined;
    if (known) return known;
    const other = spacing(tokens, i) ?? inExpression(format, tokens, bracket, i);
    if (other || format === 'query' || !top || word === 'in' || !/^["'\d]|^(true|false)$/.test(previous ?? '')) return other;
    // A value can begin a fact, so the parser goes wrong only after it.
    return { at: i - 1, message: `Only a fact begins with a value, as in "${previous} in …". Otherwise an operator is missing before it.` };
}

/** Parse, or fail at the first syntax error. */
function parse<T extends AstNode>(format: Format, text: string, source: string): T {
    const { parser } = languages()[format];
    const { value, lexerErrors, parserErrors } = parser.LangiumParser.parse<T>(text);
    const [lexical] = lexerErrors;
    const messages = parser.ParserErrorMessageProvider as AxiomParserErrorMessageProvider;
    // The first one reported. Those after it come from the parser's recovery, and may lie before it.
    const [first] = parserErrors.map(({ message, token }) => {
        const { startOffset } = messages.misfit(token, message);
        return { offset: Number.isNaN(startOffset) ? text.length : startOffset,
            message: format === 'query' ? message.replace('the end of the file', 'the end of the query') : message };
    });
    if (lexical && (!first || lexical.offset <= first.offset)) {
        fail({ source, line: lexical.line!, column: lexical.column! }, 'syntax-error', unexpected(format, text, lexical.offset));
    }
    if (first) {
        const tokens = parser.Lexer.tokenize(text).tokens;
        const i = tokens.findIndex(t => t.startOffset >= first.offset);
        const known = advice(format, tokens, i < 0 ? tokens.length : i);
        const at = known ? tokens[known.at] : tokens[i];
        fail({ source, ...at ? { line: at.startLine!, column: at.startColumn! } : end(text) }, 'syntax-error', known?.message ?? first.message);
    }
    return value;
}

export function parseInput(source: 'state' | 'axioms', text: string, label: string = source, names?: ReadonlyMap<string, string>): Input {
    const converter = new Converter(label, names);
    return source === 'state' ? converter.state(parse<StateDescription>(source, text, label))
        : converter.axioms(parse<Axiomatization>(source, text, label));
}

export function parseQuery(text: string, index: number, names?: ReadonlyMap<string, string>): Expression {
    const source = `query ${index + 1}`;
    return new Converter(source, names).expression(parse<Query>('query', text, source).expression);
}
