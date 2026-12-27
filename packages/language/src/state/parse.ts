import { AstUtils, GrammarUtils, type AstNode } from 'langium';
import type { IToken } from 'chevrotain';
import { createAxiomServices } from '../axioms-module.js';
import type { Axiomatization, Individual, Query, StateDescription, StructuredValue, ValueFact } from '../generated-axioms/ast.js';
import type { AxiomParserErrorMessageProvider } from '../parser/parser-error-messages.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';
import { claimed, withoutContext } from './constraint-text.js';
import { Converter, needsContext } from './convert.js';
import { asDefinition, braced, isBareFormula, howToTotal, isTotal, misread, translated } from './idioms.js';
import { conditions, declaredIn, statements, suspects, type Statement } from './recovery.js';
import { nearest, onPage, Page, rewritten } from './repairs.js';
import { isolated, limit as readable, syntaxRepairs } from './syntax-repairs.js';
import { aggregates, attached, attempt, comparisons, connectives, emptyInput, fail, isName, memberProperties, operators, propositions, quantifiers, type Expression, type Input, type Location, type Observer, type Proposition, type Remedy, type Token } from './syntax.js';

export type { Token };

let services: ReturnType<typeof createAxiomServices> | undefined;
const languages = () => services ??= createAxiomServices();

/** Reads as far as a text goes, to say what the grammar lets follow it. */
export const completionParser = (format: 'axioms' | 'state') => languages()[format].parser.CompletionParser;

/** The tokens of a document of axioms or a state, without comments, and an empty one at its end. */
export function tokenize(source: string, text: string): Token[] {
    const tokens = languages().axioms.parser.Lexer.tokenize(text).tokens
        .map((t): Token => ({ source, text: t.image, offset: t.startOffset, line: t.startLine!, column: t.startColumn!,
            closure: t.tokenType.name === 'CLOSURE' }));
    return [...tokens, { source, text: '', offset: text.length, ...end(text) }];
}

/** The comments of a document, which no token includes. */
export function comments(text: string): Token[] {
    return languages().axioms.parser.Lexer.tokenize(text).hidden
        .map((t): Token => ({ source: '', text: t.image, offset: t.startOffset, line: t.startLine!, column: t.startColumn! }));
}

/**
 * Where the statements within a document begin and which of them have a block, or nothing if it has a syntax error.
 * A list with individuals that are declared in it is laid out like a block of them.
 */
export function outline(format: 'axioms' | 'state', text: string): Array<{ offset: number; end: number; hasBlock: boolean; isList?: boolean }> | undefined {
    const { value, error } = parse<StateDescription | Axiomatization>(format, text);
    if (error) return undefined;
    const nested = 'items' in value ? value.items : value.statements;
    const partsOf = (node: AstNode): AstNode[] => {
        const { facts = [], values = [] } = node as Partial<Individual & ValueFact>, isList = (values as AstNode[]).some(value => value.$type === 'Individual');
        return [node, ...(node.$type === 'Individual' ? facts : isList ? values : []).flatMap(partsOf)];
    };
    return nested.flatMap((node): AstNode[] => node.$type === 'Context' ? [node, ...node.items] : partsOf(node)).map(node => {
        const { $type, $cstNode } = node, isList = $type === 'ValueFact' && (node as ValueFact).enumerated && ((node as ValueFact).values as AstNode[]).some(value => value.$type === 'Individual');
        return { offset: $cstNode!.offset, end: $cstNode!.end, isList, hasBlock: isList || ['Context', 'Individual'].includes($type) && $cstNode!.text.endsWith('}') };
    });
}

/** The document with commas between the facts and the attributes that share a line, and with none where a line ends. */
export function punctuated(format: 'axioms' | 'state', text: string): string {
    const { value, error } = parse<StateDescription | Axiomatization>(format, text), edits: { from: number; to: number; text: string }[] = [];
    if (error) return text;
    const bare = comments(text).reduce((all, { offset, text: note }) => all.slice(0, offset) + ' '.repeat(note.length) + all.slice(offset + note.length), text);
    for (const node of AstUtils.streamAst(value)) {
        const parts = node.$type === 'Individual' ? (node as Individual).facts : (node as Partial<StructuredValue>).attributes ?? [];
        for (const [i, { $cstNode: next }] of parts.entries()) {
            const previous = parts[i - 1]?.$cstNode;
            if (!previous) continue;
            const isShared = previous.range.end.line === next!.range.start.line, comma = bare.slice(previous.end, next!.offset).indexOf(',');
            if (isShared && comma < 0) edits.push({ from: previous.end, to: previous.end, text: ',' });
            if (!isShared && comma >= 0) edits.push({ from: previous.end + comma, to: previous.end + comma + 1, text: '' });
        }
    }
    return edits.sort((a, b) => b.from - a.from).reduce((all, { from, to, text }) => all.slice(0, from) + text + all.slice(to), text);
}

function end(text: string): { line: number; column: number } {
    const lines = text.split(/\r\n?|\n/);
    return { line: lines.length, column: lines.at(-1)!.length + 1 };
}

type Format = 'axioms' | 'state' | 'query';
interface Advice { at: number; message: string; isFinal?: boolean }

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
const expected = (kind: string) => `A state gives facts. Write ${propositions[kind as Proposition]} in a document of axioms, or "expect: …" for what holds in this state.`;
const computesNothing = (operator: string) => `A fact gives values with "=" or "in", and computes nothing, so "${operator}" has no place here.`;

/** What to say of a character that no token of the language begins with. */
function unexpected(format: Format, text: string, offset: number): string {
    const character = text[offset];
    if (character === '?') return 'There is no "?" here. Write "a implies b" for a condition, or "(a else b)" for a default.';
    if (character === '@' && format === 'axioms') return 'An axiom adds no relation. Write this relation in the ontology.';
    if (/["']/.test(character)) return 'Expected a closed string.';
    return `Unexpected \`${character}\`.`;
}

/**
 * An equation outside the context of its type. A fact begins in the same way,
 * so the parser goes wrong only at what a fact cannot compute.
 */
function outsideContext(tokens: IToken[], start: number, i: number): Advice | undefined {
    let last = start;
    while (tokens[last + 1]?.image === '.') last += 2;
    if (!isName(tokens[start]?.image) || tokens[last + 1]?.image !== '=' || i <= last + 1 || open(tokens, start).length) return undefined;
    const computes = tokens.slice(last + 2, i + 1).find(({ image }, j, { [j + 1]: next }) =>
        ['#', '(', '|', ...operators, ...connectives, ...quantifiers].includes(image) && !(image === '-' && /^\d/.test(next?.image ?? '')))?.image;
    if (!computes) return undefined;
    const member = tokens[last].image, owner = tokens.slice(start, last - 1).map(t => t.image).join('');
    if (!owner) return { at: start, message: needsContext(member) };
    return declaredIn('axioms', tokens.map(t => ({ ...t, text: t.image }) as unknown as Token)).includes(owner) ? { at: i, message: computesNothing(computes) }
        : { at: start, message: `A fact computes nothing. For an equation about every ${owner}, write "context ${owner} { definition: ${member} = … }".` };
}

/** Outside every bracket of a document of axioms. */
function atTopLevel(tokens: IToken[], i: number): Advice | undefined {
    // A declaration goes wrong at its second or its third name.
    const at = [i - 3, i - 2, i - 1, i].find(j => structural(tokens, j));
    if (at !== undefined) {
        const declared = structural(tokens, at)!;
        return { at, message: `An axiom adds no ${declared}. Write this ${declared} in the ontology` +
            `${Object.hasOwn(STEREOTYPES, declared) ? `, and its condition here, as in "definition: ${tokens[at + 1].image} iff …"` : ''}.` };
    }
    if (tokens[i - 1]?.image === 'axioms') return { at: i - 1, message: 'Write the header "axioms … of …" once, before everything else.' };
    return undefined;
}

/** `unique` and `acyclic` say something of the members of a context themselves, so they take no path and are part of no formula. `disjoint` compares two sets. */
function aboutMembers(tokens: IToken[], statement: number, i: number): Advice | undefined {
    const word = (j: number) => tokens[j]?.image ?? '', brackets = open(tokens, i).length;
    let from = Math.min(i, tokens.length - 1);
    while (from > statement && (word(from - 1) === '.' || ![...memberProperties, 'disjoint'].includes(word(from)) || open(tokens, from).length > brackets)) from--;
    const form = word(from);
    if (form === 'disjoint') {
        if (from === statement || word(from - 1) === ':') return { at: from,
            message: brackets ? '"disjoint" stands between two sets, as in "invariant: staff disjoint patients".' : withoutContext(form) };
        return word(i) === ',' && i > from ? { at: i, message: '"disjoint" compares two sets. Write a comparison for each pair, joined with "and".' } : undefined;
    }
    if (!memberProperties.includes(form) || !isName(word(from + 1)) || i <= from) return undefined;
    if (from === statement && !brackets) return { at: from, message: withoutContext(form), isFinal: true };
    if (from > statement && word(from - 1) !== ':' || [...connectives, ...comparisons].includes(word(i))) {
        return { at: from, isFinal: true, message: `"${form}" is about the attributes or ends of a context themselves, so it is all that a formula says. Write an invariant of its own for it.` };
    }
    const path = from === statement ? from + 2 : i;
    return word(path) !== '.' ? undefined : { at: path, isFinal: true, message: `"${form}" names attributes or ends of its context, and this is a path. ` + (form === 'unique'
        ? 'Compare two instances instead, as in "no other: … | other != self and some (… & other.…)".' : 'Repeat the path in a formula instead, as in "not (self in ….…+)".') };
}

/** Directly inside one bracket of a document of axioms: a context, or the participants of a relation. */
function inBlock(tokens: IToken[], bracket: number, i: number): Advice | undefined {
    const word = tokens[i]?.image, name = tokens[i - 1]?.image;
    if (tokens[bracket].image === '(' && word === ':' && isName(tokens[bracket - 1]?.image)) {
        return { at: i, message: 'The declaration of the relation gives the types of its participants. Write only their names, as in ' +
            `"definition: ${tokens[bracket - 1].image}(x, y) iff …".` };
    }
    let start = bracket - 1;
    while (tokens[start - 1]?.image === '.') start -= 2;
    if (tokens[start - 1]?.image !== 'context' || !isName(name)) return undefined;
    const owner = tokens.slice(start, bracket).map(t => t.image).join('');
    return word === '(' ? { at: i - 1, message: `Define a relation outside the context, as in "definition: ${owner}.${name}(x, y) iff …".` }
        : word === 'iff' ? { at: i - 1, message: `Define a type outside the context, as in "definition: ${name} iff …".` } : undefined;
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
    return { at: at + 1, message: attached(tokens[at].image, tokens[at - 1].image) };
}

/** A name after that of an individual or a type, where a word has to say what it is. */
function withoutKeyword(format: Format, tokens: IToken[], i: number): Advice | undefined {
    for (let at = i; at > 1; at--) {
        const [keyword, name, other] = tokens.slice(at - 2, at + 1);
        const isType = format === 'state' && Object.hasOwn(STEREOTYPES, keyword.image);
        if (!isType && keyword.image !== 'individual' || !isName(name.image) || tokens[at - 3]?.image === '.') continue;
        // Another statement can follow, even on the same line.
        if (!isName(other?.image) || other.startLine !== name.startLine || Object.hasOwn(STEREOTYPES, other.image) ||
            ['instanceOf', 'specializes', 'of', 'individual', 'context', 'definition', ...conditions, 'let'].includes(other.image) ||
            ['.', '=', '(', 'in', 'iff'].includes(tokens[at + 1]?.image)) continue;
        const [word] = nearest(other.image, [isType ? 'specializes' : 'instanceOf']);
        if (['instanceOf', 'specializes'].includes(name.image)) return { at: at - 1, message: `Give a name before "${name.image}", as in "${keyword.image} ${isType ? 'RoadBike specializes Bicycle' : 'Ana instanceOf Person'}".` };
        if (word) return { at, message: `Write "${word}" here, and not "${other.image}".` };
        return { at, message: isType ? `Write "${keyword.image} ${name.image} specializes ${other.image}" to give the supertype.`
            : `Write "individual ${name.image}: ${other.image}" to give the type.` };
    }
    return undefined;
}

/** Between `expect` and what it is about. */
function inExpectation(tokens: IToken[], i: number): Advice | undefined {
    const [previous, before, first] = [1, 2, 3].map(n => tokens[i - n]?.image);
    if (previous === 'expect') return { at: i, message: 'Write "expect: some Ana.loans" for a formula that holds in this state, or "expect violation of …" for what it violates.' };
    return previous === 'violation' && before === 'expect' && first !== '.'
        ? { at: i, message: 'Write "expect violation of …", with the names of invariants or conjectures. One without a name goes between quotation marks, as it is written.' } : undefined;
}

/** After `without`, which takes what a fact says and gives no value. */
function inRemoval(tokens: IToken[], statement: number, i: number): Advice | undefined {
    const [first, second, third] = tokens.slice(statement).map(t => t.image);
    if (first !== 'without') return undefined;
    if (second === 'individual' && isName(third)) return { at: statement + 1, message: `What is left out is declared in the other state. Write its name alone, as in "without ${third}".` };
    return tokens[i]?.image === '=' ? { at: i, message: 'Name each value first, as in "without L1 in Ana.loans". For other values, write the new fact alone, as in "Ana.loans = {L2}".' } : undefined;
}

/** Within an expression of any of the formats, or a value of a fact. */
function inExpression(format: Format, tokens: IToken[], bracket: number | undefined, i: number): Advice | undefined {
    const word = tokens[i]?.image ?? '';
    if (bracket !== undefined && tokens[bracket].image === '[') {
        return { at: i, message: 'Brackets take the name of one type or of a "let" with one parameter. ' +
            'Write another condition as in "{ x: loans | no x.dueOn }".' };
    }
    if (bracket !== undefined && listsValues(tokens, bracket, i) && [...comparisons, ...connectives, ...quantifiers].includes(word)) {
        return { at: i, message: 'A set lists values, not formulas. To select its members, bind one variable as in "{ x: loans | no x.dueOn }".' };
    }
    if (format === 'state' && [...operators, '#', '|'].includes(word)) return { at: i, message: computesNothing(word) };
    if (word === 'subsets' && tokens[i - 1]?.image === 'not') {
        return { at: i - 1, message: 'Only "in" takes "not" before it. Write "not (a subsets b)" if some member is outside, or "a disjoint b" if all are.' };
    }
    if (word === 'disjoint' && tokens[i - 1]?.image === 'not') return { at: i - 1, message: 'Only "in" takes "not" before it. Write "some (a & b)" for two sets that share a value.' };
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
 * parser stops at token `i`, which may come after the mistake, and begin a
 * statement of its own. `earlier` is where the one before it begins.
 */
function advice(format: Format, tokens: IToken[], i: number, statement = 0, earlier = statement): Advice | undefined {
    // `sum i | i.price`, where nothing says what the variable stands for.
    if (aggregates.includes(tokens[i - 2]?.image) && tokens[i - 3]?.image !== '.' && isName(tokens[i - 1].image) && tokens[i]?.image === '|') return { at: i - 2, message: howToTotal(tokens[i - 2].image) };
    const word = tokens[i]?.image ?? '', previous = tokens[i - 1]?.image, brackets = open(tokens, i), bracket = brackets.at(-1);
    // The items of a state are already within its braces.
    const top = brackets.length === (format === 'state' ? 1 : 0);
    const unclassified = format === 'query' ? undefined : withoutKeyword(format, tokens, i);
    if (unclassified) return unclassified;
    if (format === 'state' && (word === 'iff' || top && ['definition', ...conditions, 'context', 'let'].includes(previous!))) {
        return { at: word === 'iff' ? i : i - 1, message: conditions.includes(previous!) ? expected(previous!) : factsOnly };
    }
    if (format === 'state' && i === 2 && tokens[0].image === 'state') return { at: i, message: `Write "state ${previous} of … { … }", with the name of the ontology.` };
    const left = format === 'state' ? inRemoval(tokens, statement, i) : undefined;
    if (left) return left;
    if (word === 'then' && tokens.slice(statement, i).some(t => t.image === 'if')) {
        return { at: i, message: 'A value has no "if". Write "(discount else 0)" for a default, or an invariant for each case, as in "paid implies total = 1".' };
    }
    if (bracket !== undefined && tokens[bracket - 2]?.image === 'let' && [')', ','].includes(word)) {
        return { at: i, message: `A parameter has a type, as in "let ${tokens[bracket - 1].image}(${previous}: Person) …".` };
    }
    const introduced = format === 'state' ? inExpectation(tokens, i) : undefined;
    if (introduced) return introduced;
    // Only here does a state have an expression.
    const isFormula = format === 'state' && tokens[statement]?.image === 'expect' && tokens[statement + 1]?.image === ':';
    const equation = format === 'axioms' ? outsideContext(tokens, statement, i) : undefined;
    if (equation) return equation;
    const known = format !== 'axioms' ? undefined : top ? atTopLevel(tokens, i) : brackets.length === 1 ? inBlock(tokens, bracket!, i) : undefined;
    if (known) return known;
    const property = format === 'axioms' ? aboutMembers(tokens, statement, i) ?? (earlier < statement ? aboutMembers(tokens, earlier, i) : undefined) : undefined;
    if (property) return property;
    const placed = withoutType(tokens, i);
    if (placed) return { at: i, message: placed };
    if (word === ',' && bracket !== undefined && tokens[bracket].image === '{' && !listsValues(tokens, bracket, i)) {
        return { at: i, message: 'No comma belongs here. Several values of one attribute go in braces, as in "… = {…, …}".' };
    }
    const other = spacing(tokens, i) ?? inExpression(isFormula ? 'query' : format, tokens, bracket, i);
    if (other || format === 'query' || isFormula || !top || word === 'in' || !/^["'\d]|^(true|false)$/.test(previous ?? '')) return other;
    // A value can begin a fact, so the parser goes wrong only after it.
    return { at: i - 1, message: `Only a fact begins with a value, as in "${previous} in …". Otherwise an operator is missing before it.` };
}

/**
 * What is missing where an individual is declared as a value, as in `borrower = individual Ana`. In a statement of
 * its own it needs no type if a claim gives one, but in a value a comma after it begins something else.
 */
function withoutType(tokens: IToken[], i: number): string | undefined {
    let from = i - 1;
    while (tokens[from - 1]?.image === ',' || from > 1 && tokens[from - 1].image !== 'individual' && tokens[from].image === ',') from--;
    if (tokens[from - 1]?.image !== 'individual' || !['=', '{', ',', '('].includes(tokens[from - 2]?.image ?? '')) return undefined;
    let to = i;
    while (tokens[to]?.image === ',' && isName(tokens[to + 1]?.image ?? '')) to += 2;
    const names = tokens.slice(from, to).map(t => t.image).join(' ').replaceAll(' ,', ',');
    return names.includes(',') && [':', 'instanceOf'].includes(tokens[to]?.image ?? '')
        ? `Several individuals in one value go in braces, as in "… = {individual ${names}: ${tokens[to + 1]?.image ?? '…'}}".`
        : `Write the type of ${tokens[from].image}, as in "individual ${tokens[from].image}: Person".`;
}

const limit = 50;

interface SyntaxError {
    offset: number;
    line: number;
    column: number;
    message: string;
    /** The token that the message is about, by its index. */
    token: number;
    cut?: 'bracket' | 'operand' | 'stray' | 'unopened';
    /** The statements that may have caused it, the likeliest one first. */
    suspects: Statement[];
    meant?: Meant;
    /** There is nothing to write instead that the parser could find. */
    isFinal?: boolean;
}

/** What a part of the text says in the words of this language, if its author used those of another one. */
interface Meant { from: number; to: number; text?: string; said: string; at: number; isSafe: boolean; statement: Statement }

/**
 * Tries the statement at an error in the words of this language. Only what can
 * then be read is what its author meant.
 */
function meantBy(format: Format, text: string, found: readonly Statement[], at: number): Meant | undefined {
    if (text.length > readable) return undefined;
    const read = (part: string) => tokenize('', part).slice(0, -1), tokens = read(text), end = (i: number) => tokens[i].offset + tokens[i].text.length;
    const header = format === 'state' ? braced(text, read) : undefined;
    if (header) {
        // Without its header nothing of a state is read, so its statements are said in other words with it.
        let whole = header.text;
        for (const { from, end: last, to } of [...statements('state', read(whole)).found].reverse()) {
            const words = read(whole);
            // What a damaged statement contains can have become shorter before it.
            if (last > words.length) continue;
            if (!from || last <= from || to < last && words[to - 1].text === '{' && words[from].text === 'state') continue;
            const start = words[from].offset, stop = words[last - 1].offset + words[last - 1].text.length;
            whole = whole.slice(0, start) + (translated('state', whole.slice(start, stop), read)?.text ?? whole.slice(start, stop)) + whole.slice(stop);
        }
        const all = { from: 0, to: tokens.length, end: tokens.length, head: 0 }, text = parses(format, whole) ? whole : header.text;
        return { ...header, text, from: 0, to: end(tokens.length - 1), statement: all };
    }
    if (format === 'query') {
        const said = translated(format, text, read), all = { from: 0, to: tokens.length, end: tokens.length, head: 0 };
        return said && parses(format, said.text) ? { ...said, from: 0, to: text.length, statement: all } : undefined;
    }
    const suspected = [...suspects(found, at)].reverse(), [{ from: first } = { from: 0 }] = suspected;
    // `individual Ana is a Customer { name = …` can go wrong only after its brace, in the next statement.
    const opener = tokens[first - 1]?.text === '{' ? found.filter(s => s.from && s.to === first) : [];
    for (const suspect of [...suspected, ...opener]) {
        const statement = { ...suspect };
        // `context Purchase inv: …` has its conditions after it, in no block. They can be statements of their own.
        const opened = found.filter(s => s.from <= suspect.from && tokens[s.from].text === 'context' && tokens[s.end - 1].text !== '}' && tokens[s.to - 1].text !== '{').at(-1);
        if (opened) {
            const next = found.find(({ from }) => from > opened.from && !((tokens[from].text === 'inv' || conditions.includes(tokens[from].text)) && (tokens[from].text === 'inv' || tokens[from].line < tokens[from - 1].line + 2)));
            if (!next || next.from > suspect.from) Object.assign(statement, { from: opened.from, end: next?.from ?? tokens.length });
        }
        if (statement.end <= statement.from) continue;
        const from = tokens[statement.from].offset, to = end(statement.end - 1), written = text.slice(from, to);
        const alone = isolated(text, format, tokens, [statement]), known = new Set(tokens.filter((_, i) => tokens[i - 1]?.text === 'let').map(t => t.text));
        const fits = (part: string) => parses(format, alone.slice(0, from) + part + alone.slice(to));
        const block = found.find(s => s.from < statement.from && s.end > statement.from && tokens[s.from].text === 'context'), isInContext = !!block || found.some(s => s.from < statement.from && s.end > statement.from);
        const property = format === 'axioms' ? claimed(tokens.slice(statement.from, statement.end).map(t => t.text), block && tokens.slice(block.from + 1, tokens.findIndex((t, j) => j > block.from && t.text === '{')).map(t => t.text).join('')) : undefined;
        if (property && fits(property.text)) return { ...property, at: from, from, to, isSafe: true, statement };
        const word = format === 'state' ? 'expect' : 'invariant';
        const other = translated(format, written, read, name => known.has(name)), said = other && (format === 'state' ? other : { ...other, text: asDefinition(other.text, read, isInContext) });
        if (said && fits(said.text)) return { ...said, at: from + said.at, from, to, statement };
        const formula = said?.text ?? written;
        if (isBareFormula(formula, read) && fits(`${word}: ${formula}`)) {
            const reads = read(formula).some(t => t.text === 'self') && !isInContext && format === 'axioms';
            if (reads) return { said: 'Write "context … { invariant: … }" for a formula about "self", with the type that it stands for.', at: from, from, to, isSafe: false, statement };
            return { text: `${word}: ${formula}`, said: `Write "${word}: …" for a formula that holds in ${format === 'state' ? 'this state' : 'every state'}.`, at: from, from, to, isSafe: false, statement };
        }
    }
    return undefined;
}

/**
 * Where a text that can be read is still in the notation of another language.
 * `items->isEmpty()` compares `items-` with an application, and `Customer Ana`
 * declares a type with a stereotype that nobody has heard of.
 */
function unlike(format: Format, value: AstNode, text: string): number | undefined {
    const arrow = misread(text);
    return arrow || format === 'query' ? arrow?.offset : format === 'state' ? unlikeItem(value)?.offset : swallowed(value as Axiomatization);
}

/** An unfinished `invariant` takes the word that begins the next statement for its name, as in `invariant` above `definition: Adult iff …`. */
const swallowed = ({ statements = [] }: Axiomatization): number | undefined => statements.flatMap((s): AstNode[] => s.$type === 'Context' ? s.items : [s]).flatMap(s => {
    const name = ['Invariant', 'Conjecture', 'Independence'].includes(s.$type) ? GrammarUtils.findNodeForProperty(s.$cstNode, 'name') : undefined;
    return name && ['definition', ...conditions].includes(name.text) && name.range.start.line > s.$cstNode!.range.start.line ? [name.offset] : [];
})[0];

const unlikeItem = (value: AstNode) => (value as StateDescription).items?.find(i => i.$type === 'StateType' ? i.name && !Object.hasOwn(STEREOTYPES, i.stereotype)
    : i.$type === 'ValueFact' && i.slot?.segments.length === 1 && i.values.some(v => v.$type === 'GroundDatum'))?.$cstNode;

/** Parse, and say what is wrong at the first syntax error. */
function parse<T extends AstNode>(format: Format, text: string): { value: T; error?: SyntaxError } {
    const { parser } = languages()[format];
    const { value, lexerErrors, parserErrors } = parser.LangiumParser.parse<T>(text);
    const [lexical] = lexerErrors;
    const messages = parser.ParserErrorMessageProvider as AxiomParserErrorMessageProvider;
    const place = (offset: number) => { const before = text.slice(0, offset).split(/\r\n?|\n/); return { offset, line: before.length, column: before.at(-1)!.length + 1 }; };
    // The first one reported. Those after it come from the parser's recovery, and may lie before it.
    const [first] = parserErrors.map(({ message, token }) => {
        const { startOffset } = messages.misfit(token, message);
        return { offset: Number.isNaN(startOffset) ? text.length : startOffset,
            message: format === 'query' ? message.replace('the end of the file', 'the end of the query') : message };
    });
    const strange = lexical || first ? undefined : unlike(format, value, text);
    if (!lexical && !first && strange === undefined) return { value };
    const tokens = parser.Lexer.tokenize(text).tokens, { found } = format === 'query' ? { found: [] } : statements(format, tokenize('', text).slice(0, -1));
    const upTo = (offset: number) => tokens.filter(t => t.startOffset <= offset).length - 1;
    const isLexical = lexical && (!first || lexical.offset <= first.offset);
    const reached = upTo(strange ?? (isLexical ? lexical.offset : first.offset));
    // `Ana instanceOf Customer` begins like a type named "instanceOf". What follows it is then misread too,
    // and the parser stops only there, at a statement that has nothing wrong with it.
    const misled = strange === undefined && format === 'state' ? unlikeItem(value) : undefined, cause = misled && upTo(misled.offset);
    const meant = !tokens.length ? undefined : cause !== undefined && cause < reached && meantBy(format, text, found, cause) || meantBy(format, text, found, Math.max(reached, 0));
    if (meant) return { value, error: { ...place(meant.at), message: meant.said, token: reached, suspects: [meant.statement], meant } };
    const arrow = misread(text);
    if (arrow && isTotal(arrow.name) && upTo(arrow.offset) <= reached) return { value, error: { ...place(arrow.offset), message: howToTotal(arrow.name), token: reached, suspects: suspects(found, reached).slice(-1), isFinal: true } };
    if (strange !== undefined && (format !== 'axioms' || arrow)) return { value };
    // `subkind C D` and the next line can still look like the start of another statement.
    if (isLexical && (format === 'query' || !withoutKeyword(format, tokens, upTo(lexical.offset)))) {
        const { offset, line, column } = lexical;
        return { value, error: { offset, line: line!, column: column!, message: unexpected(format, text, offset), token: upTo(offset) + 1, suspects: suspects(found, upTo(offset)).slice(-1) } };
    }
    const i = isLexical ? upTo(lexical.offset) : strange !== undefined ? reached : first.offset < text.length ? upTo(first.offset) : tokens.length;
    const cut = found.find(({ cut }) => cut && cut.at < i && (!cut.next || i <= cut.next.to)), starts = found.map(s => s.from).filter(from => from <= i), known = cut ? undefined : advice(format, tokens, i, starts.at(-1), starts.at(-1) === i ? starts.at(-2) : undefined);
    // An unfinished statement is noticed only at the next one, or at the end of its block, where nothing is wrong.
    const awaited = !cut && !known && i > 0 && i < tokens.length && tokens[i - 1].startLine! < tokens[i].startLine! ? /^Expecting (.+) but found/.exec(first?.message ?? '')?.[1] : undefined;
    const lacking = awaited && (!awaited.includes(',') || tokens[i].image === '}' || found.some(s => s.from === i && s.head)) ? awaited : undefined;
    const at = tokens[cut ? cut.cut!.at : known?.at ?? (lacking ? i - 1 : i)], blamed = cut ? [cut] : suspects(found, known?.at ?? i).slice(known ? -1 : 0);
    const { isStray, isUnopened } = cut?.cut ?? {}, isOpen = !!cut && !isStray && ['(', '{', '['].includes(at.image);
    return { value, error: { offset: at?.startOffset ?? text.length, ...at ? { line: at.startLine!, column: at.startColumn! } : end(text),
        message: isStray ? tokens[cut!.cut!.at - 1].image === at.image ? `"${at.image}" is here twice.` : `"${at.image}" has no place here. Separate several types with commas.` : isUnopened ? 'This "}" has no "{" before it.' : isOpen ? `This "${at.image}" is not closed.`
            : cut || lacking?.includes(',') ? `Something is missing after "${at.image}".` : lacking ? `Expecting ${lacking} after "${at.image}".` : known?.message ?? first.message,
        token: isStray || isUnopened ? cut!.cut!.at : known?.at ?? i, suspects: blamed, cut: isStray ? 'stray' : isUnopened ? 'unopened' : isOpen ? 'bracket' : cut && 'operand', isFinal: !cut && known?.isFinal } };
}

/** Whether a text can be read as it stands. */
function parses(format: Format, text: string): boolean {
    const { lexerErrors, parserErrors } = languages()[format].parser.LangiumParser.parse(text);
    return !lexerErrors.length && !parserErrors.length;
}

/** How many statements of a text still say nothing, such as a fact about two entities. Nothing for a text that cannot be parsed. */
function misreadings(format: 'axioms' | 'state', text: string): number | undefined {
    const { value, lexerErrors, parserErrors } = languages()[format].parser.LangiumParser.parse<StateDescription | Axiomatization>(text);
    if (lexerErrors.length || parserErrors.length) return undefined;
    let count = 0;
    const converter = new Converter('', undefined, { tolerate: ({ diagnostic }) => { if (diagnostic.code === 'syntax-error') count++; } });
    if (format === 'state') converter.state(value as StateDescription);
    else converter.axioms(value as Axiomatization);
    return count;
}

const repairsOf = (format: 'axioms' | 'state', text: string, at: Location, error: SyntaxError): Remedy =>
    error.isFinal ? () => [] : error.meant ? onPage(at, page => [rewritten(page, error.meant!)]) : syntaxRepairs(format, text, { at, ...error }, t => tokenize(at.source, t).slice(0, -1), t => misreadings(format, t));

/** Nobody goes through more suggestions than these, and each takes several attempts at reading a statement. */
const repaired = 10;

/** Fail at the first syntax error. */
function parseStrictly<T extends AstNode>(format: Format, text: string, source: string): T {
    const { value, error } = parse<T>(format, text);
    if (error) {
        const at = { source, line: error.line, column: error.column };
        fail(at, 'syntax-error', error.message, { remedy: format === 'query' ? undefined : repairsOf(format, text, at, error) });
    }
    return value;
}

/**
 * Report every syntax error, and parse what the statements with an error
 * leave. They become blanks, so that everything else keeps its place.
 */
function recover<T extends AstNode>(format: 'axioms' | 'state', text: string, source: string, observer: Observer): { value?: T; lost: string[] } {
    let { value, error } = parse<T>(format, text);
    if (!error) return { value, lost: [] };
    const tokens = tokenize(source, text).slice(0, -1), { unclosed } = statements(format, tokens);
    const reported = new Set<number>(), left = new Set(tokens), introduced: string[] = [];
    let rest = text, closed = false;
    while (error) {
        // The braces that are added below are nobody's mistake.
        if (closed && error.offset >= text.length) reported.add(error.offset);
        const { offset, message, suspects, meant } = error, place = { source, line: error.line, column: error.column };
        const remedy = reported.size < repaired ? repairsOf(format, rest, place, error) : undefined;
        if (!reported.has(offset)) attempt(observer, () => fail(place, 'syntax-error', message, { remedy }));
        reported.add(offset);
        introduced.push(...[...(meant?.text ?? '').matchAll(/\bindividual ([^\s:,]+(?:, [^\s:,]+)*)/g)].flatMap(([, names]) => names.split(', ')));
        if (offset >= text.length && unclosed && !closed) {
            // An unfinished document can still be read as far as it goes.
            rest += '}'.repeat(unclosed);
            closed = true;
        } else {
            const current = tokenize(source, rest).slice(0, -1);
            const [{ from, end } = { from: 0, end: 0 }] = suspects;
            // Nothing else can be read without its header, and nobody reads that many errors at once.
            if (from === end || !from && (format === 'state' || tokens[0].text === format) || reported.size === limit) return { lost: [...declaredIn(format, tokens), ...introduced] };
            const [first, last] = [current[from], current[end - 1]], after = last.offset + last.text.length;
            for (const t of tokens) if (t.offset >= first.offset && t.offset < after) left.delete(t);
            rest = rest.slice(0, first.offset) + rest.slice(first.offset, after).replace(/[^\r\n]/g, ' ') + rest.slice(after);
        }
        ({ value, error } = parse<T>(format, rest));
    }
    return { value, lost: [...declaredIn(format, tokens.filter(t => !left.has(t))), ...introduced.filter(name => !declaredIn(format, tokens).includes(name))] };
}

/** A document for the repairs of what is found in it. Its tree has no part for a statement that cannot be read. */
export function pageOf(source: string, text: string, format: 'axioms' | 'state'): Page {
    return new Page(source, text, format, (part = text) => tokenize(source, part), () => recover(format, text, source, { tolerate: () => {} }).value);
}

/** Without an observer, the first error ends the reading. */
export function parseInput(source: 'state' | 'axioms', text: string, label: string = source, names?: ReadonlyMap<string, string>, observer?: Observer, unnamed?: Set<string>): Input {
    const converter = new Converter(label, names, observer, unnamed);
    if (!observer?.tolerate) {
        return source === 'state' ? converter.state(parseStrictly<StateDescription>(source, text, label))
            : converter.axioms(parseStrictly<Axiomatization>(source, text, label));
    }
    const { value, lost } = recover<StateDescription | Axiomatization>(source, text, label, observer);
    if (!value) return { ...emptyInput(), lost };
    const input = source === 'state' ? converter.state(value as StateDescription) : converter.axioms(value as Axiomatization);
    input.lost.push(...lost);
    return input;
}

export function parseQuery(text: string, index: number, names?: ReadonlyMap<string, string>): Expression {
    const source = `query ${index + 1}`;
    return new Converter(source, names).expression(parseStrictly<Query>('query', text, source).expression);
}
