import { DefaultTokenBuilder, type GrammarAST } from 'langium';
import type { CustomPatternMatcherFunc, TokenType, TokenVocabulary } from 'chevrotain';
import { identifier } from '../state/syntax.js';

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

export class AxiomTokenBuilder extends DefaultTokenBuilder {

    /** The first pattern that matches wins, so the closure goes before the keywords `+` and `*`. */
    override buildTokens(grammar: GrammarAST.Grammar): TokenVocabulary {
        const tokens = super.buildTokens(grammar) as TokenType[];
        const isClosure = (token: TokenType) => token.name === 'CLOSURE';
        return [...tokens.filter(isClosure), ...tokens.filter(token => !isClosure(token))];
    }

    protected override buildTerminalToken(terminal: GrammarAST.TerminalRule): TokenType {
        return terminal.name === 'CLOSURE' ? { name: 'CLOSURE', PATTERN: closure, START_CHARS_HINT: ['+', '*'], LINE_BREAKS: false }
            : super.buildTerminalToken(terminal);
    }
}
