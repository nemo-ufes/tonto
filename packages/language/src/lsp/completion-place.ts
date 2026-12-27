import { AstUtils, GrammarAST } from 'langium';
import { findNextFeatures } from 'langium/lsp';
import { completionParser } from '../state/parse.js';
import { conditions, statements, type Format } from '../state/recovery.js';
import { aggregates, givesOneType, givesTypes, isName, memberProperties, quantifiers, type Token } from '../state/syntax.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';

/** What a name can stand for at a place in a document of axioms or in a state. */
export type Role =
    /** The ontology of the header. */
    | 'ontology'
    /** The other state that one starts from. */
    | 'state'
    | 'class'
    /** What a variable ranges over: a class, an enumeration, or whatever has values. */
    | 'range'
    /** The type of a parameter, which can be any. */
    | 'parameter'
    /** A class or a `let` with one parameter, between brackets. */
    | 'filter'
    | 'nature'
    | 'violation'
    /** What begins a fact. */
    | 'statement'
    /** What a variant leaves out of the state that it starts from. */
    | 'removed'
    /** What a definition is of, outside a context. */
    | 'defined'
    /** An attribute or an end of the type whose block this is. */
    | 'member'
    /** The same, after `unique` or `acyclic`. */
    | 'constrained'
    /** A fact about the individual whose block this is. */
    | 'own'
    /** The attribute or the end of an individual, after `in` or `no`. */
    | 'slot'
    /** An attribute of a datatype, between the braces of a value. */
    | 'attribute'
    /** A value of a fact. */
    | 'value'
    | 'expression';

export interface Place {
    /** The words of the language that fit here. */
    words: Set<string>;
    /** Absent if no existing name fits: only words do, or a new name. */
    role?: Role;
    /** The token before whatever list or qualified name goes on at the cursor. */
    introducer: number;
    /** Whether a statement can begin here. */
    begins: boolean;
}

/** Words that begin a statement of their own, and a value that could begin a fact. */
const starters = ['context', 'definition', ...conditions, 'let', 'individual', 'former', 'no', 'without', 'expect'];
const values = ['true', 'false', 'date', 'time', 'datetime'];
/** Words that begin a formula, which no comparison takes on its right. */
const formulas = ['not', 'all', 'some', 'no', 'one', 'let'];
/** After one of these, a new name follows, or that of what the statement is about. */
const introducing = ['axioms', 'state', 'context', 'individual', 'let', 'definition', ...conditions, 'expect'];

/** Where a list or a qualified name begins that goes on at the end of some tokens, given by the token before it. */
function introducerOf(before: readonly Token[]): number {
    let i = before.length - 1, depth = 0;
    while (before[i]?.text === '.') i -= 2;
    if (before[i]?.text !== ',') return i;
    for (; i > 0; i--) {
        const { text } = before[i];
        if ([')', ']', '}'].includes(text)) depth++;
        else if (['(', '[', '{'].includes(text) && depth-- === 0) return i;
        else if (!depth && (['specializes', 'of', 'without', ...memberProperties].includes(text) && before[i - 1].text !== '.' || givesTypes(before, i) && !givesOneType(before, i))) return i;
    }
    return i;
}

/** Whether a colon is in `let f(x: …)`, where a variable of a domain has no such parenthesis. */
export function isOfParameter(tokens: readonly Token[], colon: number): boolean {
    let open = colon - 1;
    while (open > 0 && !['(', '{', '|'].includes(tokens[open].text)) open--;
    return tokens[open].text === '(' && tokens[open - 2]?.text === 'let';
}

/** Whether what a variable stands for follows a `:` or an `in`, after a quantifier or within the braces of a set. */
export const bindsVariable = (tokens: readonly Token[], sign: number): boolean => [':', 'in'].includes(tokens[sign]?.text) && isName(tokens[sign - 1]?.text) &&
    // The first statement of a block comes after a brace too, and its first word before a colon.
    [...quantifiers, ...aggregates, '{', ','].includes(tokens[sign - 2]?.text) && !['definition', 'expect', ...conditions].includes(tokens[sign - 1].text) &&
    tokens[sign - 3]?.text !== '.' && !isOfParameter(tokens, sign);

/** Whether what follows is compared, and is not what an equation gives to an attribute. */
const goesWithoutFormula = (before: readonly Token[], i: number, statement: number) =>
    ['!=', '<', '<=', '>', '>=', 'in', 'subsets', 'disjoint'].includes(before[i].text) || before[i].text === '=' && i > statement + 1;

/** What a qualified name can be, by the token that introduces it. */
function roleOf(before: readonly Token[], i: number, block?: string): Role {
    const previous = before[i - 1]?.text, isWord = previous !== '.';
    switch (before[i]?.text) {
        case 'context': case 'instanceOf': case 'specializes': return isWord ? 'class' : 'statement';
        case 'of': return isWord && previous === 'violation' ? 'violation' : 'statement';
        case 'in': case 'no': return isWord ? 'slot' : 'statement';
        case 'without': return isWord ? 'removed' : 'statement';
        case '[': return 'filter';
        // `expect violation of [2..5] Person.playsIn`, where a bracket after a name ends the entry.
        case ']': return ['of', ','].includes(before[before.slice(0, i).map(t => t.text).lastIndexOf('[') - 1]?.text) ? 'violation' : 'statement';
        case ':': {
            if (givesTypes(before, i)) return 'class';
            if (previous === 'definition' && before[i - 2]?.text !== '.') return 'defined';
            // What a variable of a domain stands for is read as an expression.
            return 'parameter';
        }
        case '=': case '(': return 'value';
        case '{': if (previous === '=') return 'value';
    }
    return block === 'individual' ? 'own' : 'statement';
}

/**
 * What the grammar lets follow some tokens. Only the statement at their end
 * is read, below the header of its block, so that a mistake in another one
 * does not matter. Nothing is said of a statement that is wrong itself.
 */
export function placeAt(format: Format, text: string, before: readonly Token[], offset: number): Place | undefined {
    const introducer = introducerOf(before), last = before.at(-1);
    if (!last && format === 'state') return { words: new Set([format]), introducer, begins: true };
    const { found, unclosed } = statements(format, before), statement = found.at(-1);
    // Only another state can follow a state that has ended.
    if (format === 'state' && last!.text === '}' && !unclosed) return { words: new Set([format]), introducer, begins: true };
    const block = unclosed > (format === 'state' ? 1 : 0)
        ? found.filter(s => (s.head === 2 && ['context', 'individual'].includes(before[s.from].text) || s.head === 3 && before[s.from].text === 'former') && before[s.to - 1].text === '{').at(-1) : undefined;
    const isHeader = !statement?.from && last?.line !== undefined && before[0].text === format;
    const written = (from: number, end: number) => text.slice(before[from].offset, end);
    const read = [
        ...isHeader ? [] : [format === 'state' ? 'state s of o {' : 'axioms a of o'],
        ...block && block !== statement ? [written(block.from, before[block.to - 1].offset + 1)] : [],
        ...statement ? [written(statement.from, offset)] : []
    ].join('\n') + ' ';
    // The parser takes a brace at the end for that of a value, which only one after a name can be.
    const isSet = last?.text === '{' && !isName(before.at(-2)?.text);
    const { tokens, tokenIndex, elementStack } = completionParser(format).parse(isSet ? read.trimEnd().slice(0, -1) : read);
    // Langium compares a token that it has not read yet with the patterns of names too, which a word of the language also fits.
    const unread = [...tokens.slice(tokenIndex), ...isSet ? completionParser(format).parse('{').tokens : []]
        .map(t => t.tokenType.name === t.image ? { ...t, image: '' } : t);
    const words = new Set<string>(), punctuation = new Set<string>(), names = new Set<string>();
    for (const { feature, property } of findNextFeatures([elementStack.map(feature => ({ feature }))], unread)) {
        const rule = AstUtils.getContainerOfType(feature, GrammarAST.isParserRule)!.name;
        if (!GrammarAST.isKeyword(feature)) names.add(['Word', 'MemberWord'].includes(rule) ? `${rule}.${property}` : rule);
        // These rules are for the words that an ontology uses as names.
        else if (!['PositionalWord', 'OperatorWord', 'DottedName'].includes(rule)) (/^\p{L}/u.test(feature.value) ? words : punctuation).add(feature.value);
    }
    if (!words.size && !punctuation.size && !names.size) return undefined;
    if (names.has('Aggregate')) for (const word of aggregates) words.add(word);
    const isExpression = names.has('NumberLiteral'), closes = punctuation.has('}');
    if (statement && before.length - statement.from === 1 && (introducing.includes(last!.text) || format === 'state' && Object.hasOwn(STEREOTYPES, last!.text))) {
        // The word could also be a name, about which nothing else is known.
        for (const word of words) if (word !== 'violation') words.delete(word);
        const role = last!.text === 'context' ? 'class' : undefined;
        return { words, role, introducer, begins: false };
    }
    // So could this one, in a fact about whatever has that name.
    if (statement && before.length - statement.from === 1 && last!.text === 'without') words.delete('in');
    // On its own the word reads as a name, which has no such meaning right after the colon of an axiom.
    if (block && statement && memberProperties.includes(last!.text) && before.at(-2)!.text === ':' && conditions.includes(before[statement.from].text) && before.length - statement.from <= 4) {
        return { words: new Set(), role: 'constrained', introducer, begins: false };
    }
    let role: Role | undefined;
    // An expression follows the name of an axiom too, and there it can be a formula.
    const isDomain = before[introducer]?.text === ':' && bindsVariable(before, introducer) && (isExpression || names.has('MemberWord.member'));
    if (isDomain) role = 'range';
    else if (isExpression || names.has('MemberWord.member')) role = 'expression';
    else if (names.has('Violation')) role = 'violation';
    else if (names.has('MemberWord.ontology')) role = 'ontology';
    else if (names.has('MemberWord.base')) role = 'state';
    else if (names.has('Word.natures')) role = 'nature';
    else if (names.has('Word.members')) role = 'constrained';
    else if (names.has('Word.member')) role = 'member';
    else if (names.has('Word.name')) role = closes ? 'attribute' : undefined;
    else if (names.has('Word.segments') || names.has('MemberWord.segments')) role = roleOf(before, introducer, block && (before[block.from].text === 'former' ? 'individual' : before[block.from].text));
    if (isExpression && statement && goesWithoutFormula(before, introducer, statement.from)) for (const word of formulas) words.delete(word);
    if (isExpression && (isDomain || ['in', 'subsets', 'disjoint'].includes(before[introducer].text))) for (const word of values) words.delete(word);
    // What a variable goes through is a set, and a sum is one number.
    if (isDomain) for (const word of [...formulas, ...aggregates]) words.delete(word);
    // They are about the members of a context.
    if (isExpression && !block) for (const word of memberProperties) words.delete(word);
    const begins = !isExpression && !isSet && role !== 'value' && (closes || words.has('individual') || words.has('invariant'));
    if (begins) {
        const goesOn = [...words].filter(word => !starters.includes(word) && !values.includes(word));
        // On the same line, what is there goes on, if it can. The attributes of a value usually share a line.
        if (role !== 'attribute' && goesOn.length && last && !['{', '}'].includes(last.text) && !text.slice(last.offset, offset).includes('\n')) return { words: new Set(goesOn), introducer, begins: false };
        for (const word of values) words.delete(word);
        // The grammar also reads a definition without its first word, to say what to write.
        if (role === 'member') role = undefined;
        if (!last) words.add(format);
    }
    // The grammar lists it last among what a context takes.
    return { words: begins && words.has('definition') ? new Set(['definition', ...words]) : words, role, introducer, begins };
}

/** What closes everything that is open after some tokens, with a condition for each variable that has none yet. */
export function closing(before: readonly Token[]): string {
    const open: string[] = [], word = (i: number) => before[i]?.text ?? '';
    const binds = (i: number) => isName(word(i)) && ['in', ':', ','].includes(word(i + 1));
    for (const [i, { text }] of before.entries()) {
        if (text === '|' && open.at(-1) === '|') open.pop();
        if ([')', ']', '}'].includes(text)) {
            while (open.at(-1) === '|') open.pop();
            open.pop();
        }
        if (['(', '[', '{'].includes(text)) open.push(text === '(' ? ')' : text === '[' ? ']' : '}');
        // A set can begin like a comprehension, up to the comma.
        if (text === '{' && binds(i + 1) && word(i + 2) !== ',' || [...quantifiers, ...aggregates].includes(text) && word(i - 1) !== '.' && binds(i + 1) ||
            text === 'let' && ['|', '(', '=', 'and', 'or', 'not', 'implies', 'iff', ':'].includes(word(i - 1))) open.push('|');
    }
    return open.reverse().map(one => one === '|' ? ' | true' : one).join('');
}
