import { DefaultLexerErrorMessageProvider, LangiumParserErrorMessageProvider } from 'langium';
import type { IToken, TokenType } from 'chevrotain';

/**
 * What the parser says when no alternative fits.
 *
 * Chevrotain's own message lists every token sequence any alternative could
 * begin with, and tonto lets nearly every keyword stand as a name, so one
 * slip -- a single dash for `--`, a relation stereotype on an attribute --
 * was answered with 189 sequences and five kilobytes. What helps is the
 * first token of each, once: `Expecting '--', '<>--' or '--<>' but found
 * `finishedAt``. A keyword that could equally be a name is counted as one.
 */
export class TontoParserErrorMessageProvider extends LangiumParserErrorMessageProvider {

    override buildNoViableAltMessage(options: { expectedPathsPerAlt: TokenType[][][]; actual: IToken[] }): string {
        return expecting(options.expectedPathsPerAlt.flat(), options.actual[0]);
    }

    override buildEarlyExitMessage(options: { expectedIterationPaths: TokenType[][]; actual: IToken[] }): string {
        return expecting(options.expectedIterationPaths, options.actual[0]);
    }

    /** One token expected: said in the same words, `token of type '}'` being Chevrotain's. */
    override buildMismatchTokenMessage(options: { expected: TokenType; actual: IToken }): string {
        return expecting([[options.expected]], options.actual);
    }
}

/**
 * The same for documents of axioms, states and queries, whose words do say
 * what is missing: `of`, `iff`, `instanceOf`. Their grammars look ahead, and
 * what does not fit may be the second or the third token of the alternatives.
 */
export class AxiomParserErrorMessageProvider extends LangiumParserErrorMessageProvider {

    /** Several rules can fail at one token, each at a place of its own, so the message is part of the key. */
    private readonly reached = new WeakMap<IToken, Map<string, IToken>>();

    /** The token that does not fit. For a choice among alternatives, the parser reports the one where they begin. */
    misfit(token: IToken, message: string): IToken {
        return this.reached.get(token)?.get(message) ?? token;
    }

    override buildNoViableAltMessage({ expectedPathsPerAlt, actual }: { expectedPathsPerAlt: TokenType[][][]; actual: IToken[] }): string {
        let paths = expectedPathsPerAlt.flat(), depth = 0;
        for (; depth < actual.length - 1; depth++) {
            const further = paths.filter(path => path.length > depth + 1 && path[depth] === actual[depth].tokenType);
            if (!further.length) break;
            paths = further;
        }
        const message = expectingAny(paths.map(path => path[depth]), actual[depth]);
        const reached = this.reached.get(actual[0]) ?? new Map<string, IToken>();
        this.reached.set(actual[0], reached.set(message, actual[depth]));
        return message;
    }

    override buildEarlyExitMessage(options: { expectedIterationPaths: TokenType[][]; actual: IToken[] }): string {
        return expectingAny(options.expectedIterationPaths.map(path => path[0]), options.actual[0]);
    }

    override buildMismatchTokenMessage(options: { expected: TokenType; actual: IToken }): string {
        return expectingAny([options.expected], options.actual);
    }

    override buildNotAllInputParsedMessage(options: { firstRedundant: IToken }): string {
        return `Unexpected ${found(options.firstRedundant)}.`;
    }
}

function expectingAny(expected: TokenType[], actual: IToken | undefined): string {
    const names = new Set(expected.filter(token => token).map(token => token.name));
    names.delete('CLOSURE');
    names.delete('TEXT');
    if (names.size === 1 && names.has('EOF')) return `Unexpected ${found(actual)}.`;
    // Nothing but an expression begins with a count.
    if (names.has('#') && names.has('ID')) return `Expecting an expression but found ${found(actual)}.`;
    // Where a name fits, the words of the language fit as names.
    const words = names.has('ID') ? [...names].filter(name => !/^[a-z]/i.test(name) || name in TERMINALS) : [...names];
    return oneOf(words.map(name => TERMINALS[name] ?? `'${name}'`), actual);
}

/** Equations and comparisons use a character that Tonto does not have. */
export class TontoLexerErrorMessageProvider extends DefaultLexerErrorMessageProvider {
    override buildUnexpectedCharactersMessage(text: string, offset: number, length: number, line?: number, column?: number): string {
        const comparison = /^!?=/.exec(text.slice(offset, offset + 2))?.[0];
        return comparison ? `Unexpected \`${comparison}\`. Write equations and conditions in an .axioms document, as in "context Order { definition: total = … }".`
            : super.buildUnexpectedCharactersMessage(text, offset, length, line, column);
    }
}

/** How a terminal is named to someone writing a model rather than a parser. */
const TERMINALS: Record<string, string> = {
    ID: 'a name', INT: 'a number', NUMBER: 'a number', STRING: 'a quoted string', LOCATION: 'a location in angle brackets', EOF: 'the end of the file'
};

/** At most this many alternatives are named; beyond it the message says how many more. */
const NAMED = 8;

function expecting(paths: TokenType[][], actual: IToken | undefined): string {
    const firsts = new Map<string, string>();
    let name = false;
    for (const path of paths) {
        const token = path[0];
        if (!token) continue;
        if (token.name === 'ID' || (!TERMINALS[token.name] && /^[A-Za-z][\w-]*$/.test(token.name))) {
            // A word: the identifier itself, or a keyword that a name may be
            // spelled with. Either way what fits here is a name.
            name = true;
            continue;
        }
        firsts.set(token.name, TERMINALS[token.name] ?? `'${token.LABEL ?? token.name}'`);
    }
    const options = [...firsts.values()];
    if (name) options.unshift('a name');
    return oneOf(options, actual);
}

const found = (actual: IToken | undefined): string =>
    actual && actual.image && actual.tokenType?.name !== 'EOF' ? `\`${actual.image}\`` : 'the end of the file';

function oneOf(options: string[], actual: IToken | undefined): string {
    if (options.length === 0) {
        return `Unexpected ${found(actual)}.`;
    }
    const shown = options.slice(0, NAMED);
    const rest = options.length - shown.length;
    const list = shown.length === 1 ? shown[0]
        : `${shown.slice(0, -1).join(', ')}${rest > 0 ? ', ' : ' or '}${shown.at(-1)}${rest > 0 ? ` or ${rest} more` : ''}`;
    return `Expecting ${list} but found ${found(actual)}.`;
}
