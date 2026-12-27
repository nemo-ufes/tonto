import { comments, outline, punctuated, tokenize, type Token } from './parse.js';
import type { Format } from './recovery.js';
import { stretches } from './states.js';
import { connectives, givesTypes, isName, operators, quantifiers } from './syntax.js';

const step = 4;

/** The width of the blanks that a line begins with. */
const indentation = (line: string) => /^[ \t]*/.exec(line)![0].replaceAll('\t', ' '.repeat(step)).length;

/** Whether an expression can end with a token, so that what follows is an infix operator. */
function endsOperand(tokens: readonly Token[], i: number): boolean {
    const token = tokens[i];
    if (!token) return false;
    return !!token.closure || /^["')\]}\d]/.test(token.text) || isWord(tokens, i) && !isOperator(tokens, i);
}

const isWord = (tokens: readonly Token[], i: number) => isName(tokens[i].text) || /^[a-z]+$/i.test(tokens[i].text);

/** An operator word after a dot is a name (relational-extension.md, 5.1). */
const isOperator = (tokens: readonly Token[], i: number) =>
    tokens[i - 1]?.text !== '.' && [...operators, ...connectives, ...quantifiers].includes(tokens[i].text);

/** The braces that open the block of a statement, and those around a comprehension or the attributes of a value. All have a space inside. */
function spacedBraces(tokens: readonly Token[], blocks: ReadonlySet<number>): Set<number> {
    const result = new Set<number>(), open: number[] = [];
    let last = -1;
    for (const [i, { text }] of tokens.entries()) {
        if (['(', '[', '{'].includes(text)) {
            open.push(i);
            if (blocks.has(i) || text === '{' && i && isWord(tokens, i - 1) && !isOperator(tokens, i - 1)) result.add(i);
        }
        if (text === '|' && tokens[open.at(-1) ?? -1]?.text === '{') result.add(open.at(-1)!);
        if ([')', ']', '}'].includes(text)) {
            const start = open.pop();
            // An empty block has nothing to set apart.
            if (start !== undefined && start === last) result.delete(start);
            else if (start !== undefined && result.has(start)) result.add(i);
        }
        last = i;
    }
    return result;
}

/** Whether a space separates a token from the one before it. */
function isApart(tokens: readonly Token[], i: number, spaced: ReadonlySet<number>): boolean {
    const { text, closure } = tokens[i], previous = tokens[i - 1].text;
    // The bracket of a multiplicity stands by itself, and that of a filter is attached to its path.
    if (text === '[' && /^[\d*]/.test(tokens[i + 1]?.text ?? '')) return true;
    if (closure || ['.', ',', ':', ')', ']', '['].includes(text) || ['.', '(', '[', '#'].includes(previous)) return false;
    if (previous === '{' || text === '}') return spaced.has(previous === '{' ? i - 1 : i);
    if (previous === '-' && !endsOperand(tokens, i - 2)) return false;
    // An argument list is attached to its name, but the classification of a new type is not.
    if (text === '(') return !isWord(tokens, i - 1) || isOperator(tokens, i - 1) || givesTypes(tokens, i + 1);
    return true;
}

/**
 * The document in canonical layout, or nothing if it has a syntax error. The
 * author decides where a line ends, since a formula is broken by its meaning.
 * A line that continues a statement keeps its distance from the beginning.
 */
export function formatStandalone(format: Format, original: string): string | undefined {
    const newline = /\r\n?|\n/.exec(original)?.[0] ?? '\n', parts = format === 'state' ? stretches(original).map(part => laidOut(format, part, newline)) : [laidOut(format, original, newline)];
    // Each part ends its last line, so an empty line sets the next state apart.
    return parts.some(part => part === undefined) ? undefined : parts.join(newline);
}

function laidOut(format: Format, original: string, newline: string): string | undefined {
    const text = punctuated(format, original), found = outline(format, text);
    if (!found) return undefined;
    const tokens = tokenize('', text).slice(0, -1), indexOf = new Map(tokens.map((t, i) => [t.offset, i])), lines = text.split(/\r\n?|\n/);
    /** The first tokens of statements, the braces that open a block, and those that close one with the statement they belong to. */
    const starts = new Set([0]), blocks = new Set<number>(), lists = new Set<number>(), closing = new Map<number, number>();
    if (format === 'state') {
        blocks.add(tokens.findIndex(t => t.text === '{'));
        closing.set(tokens.length - 1, 0);
    }
    for (const { offset, end, hasBlock, isList } of found) {
        const from = indexOf.get(offset)!;
        starts.add(from);
        if (!hasBlock) continue;
        const brace = tokens.findIndex((t, i) => i > from && t.text === '{');
        blocks.add(brace);
        if (isList) lists.add(brace);
        closing.set(indexOf.get(end - 1)!, from);
    }
    const spaced = spacedBraces(tokens, new Set([...blocks].filter(brace => !lists.has(brace))));
    const notes = comments(text), items = [...tokens.map((token, index) => ({ token, index })), ...notes.map(token => ({ token, index: -1 }))]
        .sort((a, b) => a.token.offset - b.token.offset);

    const result: string[] = [], indents = new Map<number, number>();
    /** Where each statement begins now, and where its line began. */
    const moved = new Map<number, { from: number; to: number }>();
    let depth = 0, current: number | undefined, last = -1;
    const lineOf = new Map<number, typeof items>();
    for (const item of items) lineOf.set(item.token.line, [...lineOf.get(item.token.line) ?? [], item]);
    for (const [n, line] of lines.entries()) {
        // The rest of a comment moves with its beginning, and is otherwise left as it is.
        const shift = indents.get(n + 1);
        const own = lineOf.get(n + 1) ?? [];
        if (shift !== undefined && !own.length) {
            result.push((' '.repeat(Math.max(0, indentation(line) + shift)) + line.trim()).trimEnd());
            continue;
        }
        if (!own.length) {
            if (result.length && result.at(-1) !== '') result.push('');
            continue;
        }
        const old = indentation(line), [{ token: first, index }] = own;
        const next = last + 1, within = index < 0 && next < tokens.length && !starts.has(next) && !closing.has(next);
        const start = closing.get(index);
        let indent: number;
        if (shift !== undefined) indent = Math.max(0, old + shift);
        else if (start !== undefined) indent = moved.get(start)?.to ?? (depth - 1) * step;
        else if (starts.has(index) || index < 0 && !within) indent = depth * step;
        else {
            const { from, to } = moved.get(current!) ?? { from: old, to: depth * step }, distance = old - from;
            // A bracket can close, and a block open, below the beginning of the statement.
            const isEdge = [')', ']', '}'].includes(first.text) || blocks.has(index);
            indent = to + (distance > 0 && !blocks.has(index) ? distance : isEdge ? 0 : step);
        }
        // A comment that began on an earlier line can end before these tokens.
        let written = shift === undefined ? '' : line.slice(0, first.column - 1).trimStart();
        for (const [k, { token, index }] of own.entries()) {
            if (index >= 0) {
                if (closing.has(index)) depth--;
                if (starts.has(index)) {
                    current = index;
                    moved.set(index, { from: old, to: indent });
                }
                if (blocks.has(index)) depth++;
            }
            const before = own[k - 1];
            if (before) {
                const gap = token.offset - before.token.offset - before.token.text.length;
                // The space around a comment can align it with others.
                written += index < 0 || before.index < 0 ? ' '.repeat(Math.max(gap, index < 0 ? 1 : gap)) : isApart(tokens, index, spaced) ? ' ' : '';
            }
            const parts = token.text.split(/\r\n?|\n/);
            written += parts[0].trimEnd();
            for (let i = 1; i < parts.length; i++) indents.set(token.line + i, indent - old);
            if (index >= 0) last = index;
        }
        result.push(' '.repeat(indent) + written);
    }
    while (result.at(-1) === '') result.pop();
    const formatted = result.length ? result.join(newline) + newline : '';
    return isSame(tokens, tokenize('', formatted)) ? formatted : undefined;
}

/** The layout must not change what is read. A `+` that is no longer attached would be an operator. */
function isSame(before: Token[], after: Token[]): boolean {
    return after.length === before.length + 1 && before.every(({ text, closure }, i) => after[i].text === text && !!after[i].closure === !!closure);
}
