import { STEREOTYPES } from '../validation/stereotype-model.js';
import { givesTypes, introduced, isFormerAt, isName, isPlaced, propositions, type Token } from './syntax.js';

export type Format = 'axioms' | 'state';

/**
 * The tokens of one statement, by their indices. The items of a context or of
 * an individual are statements of their own, and `end` is where its block ends.
 */
export interface Statement {
    from: number;
    to: number;
    end: number;
    /** How many of its first tokens show that a statement begins here. */
    head: number;
    cut?: Cut;
}

/** The token after which something is missing, or a word or a brace that has no place there. Unless it certainly is so, only the next statement shows it. */
export interface Cut { at: number; next?: Statement; isCertain?: boolean; isStray?: boolean; isUnopened?: boolean }

/** The words that a formula follows, after a colon and perhaps a name. */
export const conditions: readonly string[] = Object.keys(propositions);

/** After one of these tokens an expression or a fact can be complete. */
const endsOperand = ({ text, closure }: Token) => closure || /^["')\]}\d]/.test(text) || isName(text) || ['true', 'false', 'self'].includes(text);

const beginsStatement = ({ text }: Token) => isName(text) || /^["'\d]/.test(text) || ['no', 'true', 'false', 'self'].includes(text);

/** The token after the types that the declaration of an individual or of a type gives it, if it gives any. */
export function afterTypes(format: Format, tokens: readonly Token[], from: number, to: number): number | undefined {
    const word = (i: number) => tokens[i]?.text ?? '';
    const isType = format === 'state' && Object.hasOwn(STEREOTYPES, word(from)), introduces = (i: number) => isType ? word(i) === 'specializes' : givesTypes(tokens, i);
    let last = isType || word(from) === 'individual' ? tokens.findIndex(({ text }, i) => i > from + (text === ':' ? 0 : 1) && i < to && introduces(i)) : -1;
    if (last < 0) return undefined;
    do {
        last++;
        while (word(last + 1) === '.') last += 2;
    } while (word(++last) === ',');
    return last;
}

/** What a state can say after its name: whose state it is, or which other one it starts from. */
export const relations: readonly string[] = ['of', 'like', 'after'];

/**
 * The tokens at which the states of a file begin. A whole header can stand nowhere else, so it also ends a state that lacks
 * its closing brace. After a state that has one, a header that is not finished yet or misspells its first word is enough.
 */
export function stateHeaders(tokens: readonly Token[]): number[] {
    const word = (i: number) => tokens[i]?.text ?? '', found: number[] = [];
    let depth = 0;
    for (let i = 0; i < tokens.length; i++) {
        const isWhole = isName(word(i + 1)) && relations.includes(word(i + 2)) && isName(word(i + 3)) && word(i + 4) === '{';
        const isAfter = !i || !depth && word(i - 1) === '}';
        if (word(i) === 'state' ? isAfter || isWhole && word(i - 1) !== '.' && found.at(-1) !== i - 1 : isAfter && isWhole && isName(word(i))) {
            found.push(i);
            depth = 0;
        }
        if (word(i) === '{') depth++;
        if (word(i) === '}') depth = Math.max(0, depth - 1);
    }
    return found;
}

/** Tells the statements of a document apart without parsing it. Those of a file with several states are found for each state alone. */
export function statements(format: Format, tokens: readonly Token[]): { found: Statement[]; unclosed: number } {
    const later = format === 'state' ? stateHeaders(tokens).filter(from => from > 0) : [];
    if (!later.length) return statementsOf(format, tokens);
    const parts = [0, ...later].map((from, i) => ({ from, ...statementsOf(format, tokens.slice(from, later[i])) }));
    for (const { from, found } of parts) for (const one of found) {
        one.from += from;
        one.to += from;
        one.end += from;
        if (one.cut) one.cut.at += from;
    }
    return { found: parts.flatMap(part => part.found), unclosed: parts.at(-1)!.unclosed };
}

/**
 * This is for a document that does not parse. It relies on the words that begin a statement, and
 * otherwise on the layout: a statement begins on a line of its own that is
 * indented no further than the one before it.
 */
function statementsOf(format: Format, tokens: readonly Token[]): { found: Statement[]; unclosed: number } {
    const word = (i: number) => tokens[i]?.text ?? '';
    const opensLine = (i: number) => !tokens[i - 1] || tokens[i - 1].line < tokens[i].line;
    const named = (i: number) => isName(word(i + 1)) && tokens[i].line === tokens[i + 1].line;
    /** The sign after the head of a definition. */
    const defines = (i: number) => {
        let last = i;
        while (word(last + 1) === '.') last += 2;
        return isName(word(i)) && ['iff', '=', '('].includes(word(last + 1));
    };
    /** Two words that nothing but the start of a statement can combine. */
    const keyword = (i: number): number => {
        if (word(i - 1) === '.') return 0;
        // One that is declared as the value of a fact belongs to that statement.
        if (format === 'state' && word(i) === 'without') return isName(word(i + 1)) && word(i + 1) !== 'in' || word(i + 1) === 'self' || /^["'\d-]/.test(word(i + 1)) || ['true', 'false'].includes(word(i + 1)) ? 1 : 0;
        // Nothing is declared where a state leaves something out.
        if (format === 'state' && word(i) === 'individual' && word(i - 1) === 'without') return 0;
        // The word before it begins the statement.
        if (isFormerAt(tokens, i)) return 0;
        if (word(i) === 'former') return word(i + 1) === 'individual' && keywordOf(i + 1) ? 3 : 0;
        return keywordOf(i);
    };
    const keywordOf = (i: number): number => {
        if (word(i) === 'individual') return isPlaced(tokens, i) ? 0 : named(i) || word(i + 1) === ':' && introduced(tokens, i) ? 2 : 0;
        if (format === 'state' && word(i) === 'expect' && word(i + 1) === ':') return 2;
        if (format === 'state' && word(i) === 'expect' && word(i + 1) === 'violation' && word(i + 2) === 'of') return 3;
        if (format === 'state') return Object.hasOwn(STEREOTYPES, word(i)) && named(i) ? 2 : 0;
        return word(i) === 'context' && named(i) || word(i) === 'definition' && word(i + 1) === ':' && defines(i + 2) ? 2 : conditions.includes(word(i)) && word(i + 2) === ':' && named(i) ? 3 : 0;
    };
    const head = (i: number): number => {
        const known = keyword(i);
        if (known) return known;
        if (format === 'axioms' && ['definition', ...conditions].includes(word(i)) && word(i + 1) === ':') return 2;
        // Below `invariant:` they are its formula.
        if (format === 'axioms' && ['let', 'unique', 'disjoint', 'acyclic'].includes(word(i)) && word(i - 1) !== ':' && named(i)) return 2;
        if (!isName(word(i))) return 0;
        let last = i;
        while (word(last + 1) === '.') last += 2;
        return ['iff', '=', '('].includes(word(last + 1)) ? last + 2 - i : 0;
    };

    const found: Statement[] = [], blocks: Statement[] = [];
    let current: Statement = { from: 0, to: 0, end: 0, head: head(0) }, brackets: number[] = [];
    const close = (to: number) => {
        current.to = current.end = to;
        if (current.to > current.from) found.push(current);
    };
    const begin = (from: number) => {
        current = { from, to: from, end: from, head: tokens[from] ? head(from) : 0 };
        brackets = [];
    };
    /** Whether a statement can end after a token. A header goes on after the words that introduce its types. */
    const ends = (i: number) => endsOperand(tokens[i]) &&
        !(['instanceOf', 'specializes', 'of'].includes(word(i)) && i > current.from + 1 && word(i - 1) !== '.' && word(current.from) !== 'context' && keyword(current.from));
    /** The current statement cannot end before this token if a bracket is open or an operand is missing. */
    const cut = (i: number) => {
        const at = brackets.at(-1) ?? (i > current.from && !ends(i - 1) ? i - 1 : undefined), stray = strayIn(i);
        if (stray !== undefined) current.cut = { at: stray, isStray: true, isCertain: true };
        else if (at !== undefined) current.cut = { at };
        else if (isNameOnly(i)) current.cut = { at: i - 1, isCertain: true };
    };
    /** No statement is a name and nothing else. The parser would look for the rest of it in those that follow. */
    const isNameOnly = (to: number) => to > current.from && !(isHeader && !current.from) && tokens.slice(current.from, to).every((t, j) => t.text && (j % 2 ? t.text === '.' : isName(t.text)));
    /** The word after the types of an individual, as in `individual Ana instanceOf Person foo`, unless it begins a statement on the same line. */
    const strayIn = (to: number) => {
        const last = afterTypes(format, tokens, current.from, to);
        if (last === undefined) return undefined;
        // `instanceOf instanceOf Person` reads the second one as the name of a type, and so does `: instanceOf Person`.
        if (last < to && ['instanceOf', 'specializes'].includes(word(last - 1)) && [':', word(last - 1)].includes(word(last - 2))) return last - 1;
        return last < to && isName(word(last)) && tokens[last].line === tokens[last - 1].line && !keyword(last) && word(last) !== 'expect' && !['.', '=', '(', 'in'].includes(word(last + 1)) ? last : undefined;
    };
    const isHeader = ['axioms', 'state'].includes(word(0)) && isName(word(1)) && (format === 'state' ? relations.includes(word(2)) : word(2) === 'of');
    // The items of a state are within its braces, where nothing else is a block of their level.
    const outermost = format === 'state' ? 1 : 0;
    let excess = tokens.reduce((excess, { text }) => excess + (text === '}' ? 1 : text === '{' ? -1 : 0), 0);
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i], { text } = token;
        // Below a header without the name of its ontology, the first word of the next statement would pass for that.
        if (isHeader && !current.from && i === 3 && opensLine(i) && keyword(i)) {
            current.cut = { at: 2, isCertain: true };
            close(i);
            begin(i);
        }
        if (isHeader && i < 4 && !current.from) continue;
        if (isHeader && format === 'axioms' && i === 4 && !current.from) {
            close(i);
            begin(i);
        } else if (i > current.from) {
            const isKeyword = keyword(i) > 0, outdented = opensLine(i) && token.column <= tokens[current.from].column;
            if (isKeyword || outdented && (head(i) > 0 || ends(i - 1) && beginsStatement(token))) {
                const before = current;
                cut(i);
                close(i);
                begin(i);
                if (before.cut && !isKeyword && !before.cut.isCertain) before.cut.next = current;
            }
        }
        // No block nests in another, so the one before this lacks its closing brace.
        const block = blocks.at(-1);
        if (block && blocks.length > outermost && current.from === i && opensLine(i) && head(i) &&
            (['context', 'individual'].includes(text) && keyword(i) || token.column <= tokens[block.from].column && opensLine(block.from))) {
            block.end = i;
            block.cut = { at: block.to - 1 };
            blocks.pop();
        }
        if (['(', '['].includes(text)) brackets.push(i);
        if ([')', ']'].includes(text)) brackets.pop();
        if (text === '{') {
            const opens = !brackets.length && (isHeader && format === 'state' && i === 4 || current.head === 2 && ['context', 'individual'].includes(word(current.from)));
            if (opens) {
                cut(i);
                blocks.push(current);
                close(i + 1);
                begin(i + 1);
            } else brackets.push(i);
        }
        if (text === '}') {
            const block = blocks.at(-1);
            // A brace on a line of its own closes the block, even after a statement that leaves one open.
            if (block && blocks.length === outermost && excess > 0 && tokens[i + 1]?.text) {
                // It would end the state before the rest of it, so it belongs to the statement before it, which lacks the other brace.
                excess--;
                current.cut = { at: i, isCertain: true, isUnopened: true };
                close(i + 1);
                begin(i + 1);
            } else if (block && (!brackets.length || opensLine(i) && token.column <= tokens[block.from].column)) {
                cut(i);
                close(i);
                block.end = i + 1;
                blocks.pop();
                begin(i + 1);
            } else brackets.pop();
        }
    }
    cut(tokens.length);
    close(tokens.length);
    for (const block of blocks) block.end = tokens.length;
    return { found, unclosed: blocks.length };
}

/** What a damaged statement declares, so that nobody is told that it does not exist. */
export function declaredIn(format: Format, tokens: readonly Token[]): string[] {
    return tokens.flatMap(({ text }, i) => {
        const before = tokens[i - 1]?.text;
        if (text === 'individual') return introduced(tokens, i)?.names.map(name => tokens[name].text) ?? [];
        return isName(text) && (format === 'axioms' ? before === 'let' : Object.hasOwn(STEREOTYPES, before ?? '')) ? [text] : [];
    });
}

/** The statements to leave out for an error at a token, the likeliest one first. */
export function suspects(found: readonly Statement[], at: number): Statement[] {
    const [previous, statement] = [undefined, ...found.filter(s => s.from <= at)].slice(-2);
    if (!statement) return [];
    // The parser notices that a statement is unfinished only once the next one has begun.
    return statement.head && at === statement.from && previous?.end === at ? [previous, statement] : [statement];
}
