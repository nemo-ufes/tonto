import { DefaultTokenBuilder, type GrammarAST } from 'langium';
import type { CustomPatternMatcherFunc, TokenType, TokenVocabulary } from 'chevrotain';
import { TontoTerminals } from '../generated/ast.js';
import { aggregates, identifier, isName } from '../state/syntax.js';
import { isTemporal } from '../state/temporal.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';

/** What an operand attached to the operator would begin with. A comment is none. */
const operand = /[\w"'({#]|-(?!-)|[^\x00-\x7f]/y;

/**
 * Tells the closure in `parent+` from the union in `parent + children`
 * (docs/relational-extension.md, section 5.3). Attached to the name of a step,
 * with no operand attached to it, the operator is a closure, and anything else
 * is infix. So an axiom may end in a closure whatever the next line begins.
 *
 * A `]` counts as a name here. A filter cannot be repeated, and reading the
 * closure lets the answer say so.
 */
const closure: CustomPatternMatcherFunc = (text, offset, tokens) => {
    if (text[offset] !== '+' && text[offset] !== '*') return null;
    const previous = tokens.at(-1);
    if (previous?.endOffset !== offset - 1 || previous.image !== ']' && !identifier.test(previous.image)) return null;
    operand.lastIndex = offset + 1;
    return operand.test(text) ? null : [text[offset]] as unknown as RegExpExecArray;
};

const quoted = /"[^"]*"|'[^']*'/y;

/** After one of these words a name is no datatype, and ends the statement before a string. */
const beforeName = ['in', 'no', 'of', 'individual', 'instanceOf', 'specializes', 'context', 'axioms', 'state'];

/** Whether what follows a comma is another thing that a state leaves out, and so begins with a value and no fact. */
function isLeftOut(tokens: ReadonlyArray<{ image: string }>, comma: number): boolean {
    for (let i = comma, depth = 0; i >= 0; i--) {
        const { image } = tokens[i];
        if ([')', '}'].includes(image)) depth++;
        else if (['(', '{'].includes(image) && !depth--) return false;
        else if (!depth && image === '=') return false;
        else if (!depth && image === 'without' && tokens[i - 1]?.image !== '.') return true;
    }
    return false;
}

/**
 * Tells the text of a value, as in `cpf = CPF "529.982.247-25"`, from a string
 * that begins the next fact, as in `friend = Bo "Annie" in nicknames`. The
 * text follows the name of its datatype on the same line. Where that name can
 * also be a whole value, an `in` after the string shows that a fact begins.
 */
const text: CustomPatternMatcherFunc = (source, offset, tokens) => {
    quoted.lastIndex = offset;
    const [string] = quoted.exec(source) ?? [], name = tokens.at(-1);
    if (!string || !name || !isName(name.image) || isTemporal(name.image) || ['self', 'true', 'false'].includes(name.image)) return null;
    if (/[\r\n]/.test(source.slice(name.endOffset! + 1, offset))) return null;
    let first = tokens.length - 1;
    while (tokens[first - 1]?.image === '.') first -= 2;
    const before = tokens[first - 1]?.image ?? '';
    if (beforeName.includes(before) || Object.hasOwn(STEREOTYPES, before) || before === ':' && tokens[first - 3]?.image === 'individual') return null;
    const isMember = /^\s*in\b/.test(source.slice(offset + string.length));
    const beginsFact = isMember && (before === '=' || before === ',' && !isLeftOut(tokens, first - 1) || name.image === 'without' && before !== '(');
    return beginsFact ? null : [string] as unknown as RegExpExecArray;
};

const word = new RegExp(TontoTerminals.ID.source, 'y'), between = /(\s|\/\/[^\r\n]*|\/\*[^]*?\*\/)*/y;
/** What begins a statement and has a colon after it, as the variables of a sum have. */
const headings = ['definition', 'invariant', 'conjecture', 'independence', 'expect'];

/**
 * Tells `sum i: items | i.price` from a name, as in `definition: grand = sum`,
 * after which the next statement can follow. Only a variable has a name before
 * `:`, `in` or a comma.
 */
const aggregate: CustomPatternMatcherFunc = (source, offset, tokens) => {
    const take = (pattern: RegExp, from: number) => { pattern.lastIndex = from; return pattern.exec(source)?.[0] ?? ''; };
    const [found, before] = [take(word, offset), tokens.at(-1)?.image];
    if (!aggregates.includes(found) || before === '.') return null;
    const from = offset + found.length + take(between, offset + found.length).length, name = take(word, from), next = from + name.length;
    const after = next + take(between, next).length;
    return name && isName(name) && !headings.includes(name) && (/[:,]/.test(source[after]) || take(word, after) === 'in') ? [found] as unknown as RegExpExecArray : null;
};

const custom: Record<string, Pick<TokenType, 'PATTERN' | 'START_CHARS_HINT' | 'LINE_BREAKS'>> = {
    CLOSURE: { PATTERN: closure, START_CHARS_HINT: ['+', '*'], LINE_BREAKS: false },
    TEXT: { PATTERN: text, START_CHARS_HINT: ['"', "'"], LINE_BREAKS: true },
    AGGREGATE: { PATTERN: aggregate, START_CHARS_HINT: aggregates.map(name => name[0]), LINE_BREAKS: false }
};

export class AxiomTokenBuilder extends DefaultTokenBuilder {

    /** The first pattern that matches wins, so these go before the keywords `+` and `*` and before other strings. */
    override buildTokens(grammar: GrammarAST.Grammar): TokenVocabulary {
        const tokens = super.buildTokens(grammar) as TokenType[];
        const isCustom = (token: TokenType) => Object.hasOwn(custom, token.name);
        return [...tokens.filter(isCustom), ...tokens.filter(token => !isCustom(token))];
    }

    protected override buildTerminalToken(terminal: GrammarAST.TerminalRule): TokenType {
        return Object.hasOwn(custom, terminal.name) ? { name: terminal.name, ...custom[terminal.name] } : super.buildTerminalToken(terminal);
    }
}
