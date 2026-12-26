import { STEREOTYPES } from '../validation/stereotype-model.js';
import { afterTypes, conditions, statements, type Format, type Statement } from './recovery.js';
import { arrowed, foreign, masked, quantified } from './idioms.js';
import { inItsContext, writtenConstraint } from './constraint-text.js';
import { contextFor, nearest, onPage, repair, type Page } from './repairs.js';
import { comparisons, connectives, givesTypes, isName, quantifiers, type Edit, type Location, type Remedy, type Repair, type Token } from './syntax.js';

/** What the parser stopped at, with the statements that may have caused it. */
export interface Misfit {
    at: Location;
    offset: number;
    /** The token at which the message is, if there is one. */
    token: number;
    suspects: readonly Statement[];
    /** Whether a bracket is left open here, or an operand is missing that only the author knows. */
    cut?: 'bracket' | 'operand' | 'stray' | 'unopened';
}

/** A change to the text, by its offsets. */
interface Change { from: number; to: number; text: string }
interface Attempt { title: string; changes: Change[]; batchSafe?: boolean }

const keywords: Readonly<Record<Format, readonly string[]>> = {
    axioms: ['axioms', 'of', 'definition', ...conditions, 'context', 'let', 'individual', 'instanceOf', 'unique', 'disjoint', 'acyclic', 'self', 'true', 'false',
        ...connectives, ...quantifiers, 'in', 'subsets'],
    state: ['state', 'of', 'individual', 'instanceOf', 'specializes', 'expect', 'violation', 'self', 'true', 'false', ...connectives, ...quantifiers, 'in', 'subsets']
};

const closers = [')', ']', '}'];

/** What can be missing between two tokens, and what only stands there if nothing else does. A colon says what `instanceOf` does, so one of them is enough. */
const missing: Readonly<Record<Format, readonly (readonly string[])[]>> = {
    axioms: [closers, [':', '|', ',', 'iff', '=', 'in'], ['of', '{']],
    state: [closers, [',', '=', ':', 'specializes', 'in'], ['of', '{']]
};

/** What someone can have meant by another sign, such as `all p in staff: …`. */
const exchangeable: Readonly<Record<string, readonly string[]>> = {
    ':': ['|', '=', 'iff', 'in'], '=': ['iff', ':', 'in'], ',': ['|'], '|': [':', ','], 'iff': ['='], 'in': [':'], 'of': ['instanceOf'], 'is': ['instanceOf', '=']
};

const superfluous = [',', ';', '.', ':', '|', ')', ']', '}'];

/** A longer document takes too long to read again for each attempt. */
export const limit = 40_000;
const offered = 3;

function* both(...groups: Iterable<Attempt>[]): Generator<Attempt> {
    for (const group of groups) yield* group;
}

/** Everything but some statements, and the blocks that they are in, becomes blank. Nothing changes its place. */
export function isolated(text: string, format: Format, tokens: readonly Token[], suspects: readonly Pick<Statement, 'from' | 'end'>[]): string {
    if (!suspects.length) return text;
    const { found } = statements(format, tokens), [first] = suspects, last = suspects.at(-1)!;
    // A sign that is no token, such as `;`, can come after the last one.
    const end = (s: Statement) => tokens[s.end]?.offset ?? text.length;
    let rest = text;
    for (const s of found) {
        const isHeader = !s.from && tokens[0].text === format, isAround = s.from <= first.from && s.end >= last.end;
        if (isHeader || isAround || suspects.some(other => other.from <= s.from && s.end <= other.end) || s.end <= s.from) continue;
        const from = tokens[s.from].offset, to = end(s);
        // What follows the last item of a block closes it.
        rest = rest.slice(0, from) + rest.slice(from, to).replace(/[^\r\n]/g, ' ') + rest.slice(to);
    }
    return rest;
}

const applied = (text: string, changes: readonly Change[]) =>
    [...changes].sort((a, b) => b.from - a.from).reduce((rest, { from, to, text }) => rest.slice(0, from) + text + rest.slice(to), text);

/** A word in place of something, apart from the words on either side of it. */
function spaced(text: string, from: number, to: number, word: string): Change {
    const isApart = (c: string | undefined, brackets: string) => !c || /\s/.test(c) || brackets.includes(c);
    return { from, to, text: (isApart(text[from - 1], '([{|,:') ? '' : ' ') + word + (isApart(text[to], ')]},') ? '' : ' ') };
}

const quoted = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** The operators of other languages in a statement, all of them at once, since each of them keeps it from being read. */
function* foreignOperators(text: string, tokens: readonly Token[], { suspects }: Misfit): Generator<Attempt> {
    const found: Array<{ at: number; written: string; meant: readonly string[] }> = [];
    for (const { from, to } of suspects) {
        const start = tokens[from].offset, end = tokens[to - 1].offset + tokens[to - 1].text.length;
        const read = masked(text.slice(start, end + 2));
        // The arrow of `items->size()` implies nothing.
        if (arrowed.test(read)) return;
        for (let i = 0; i < read.length; i++) {
            const [written, ...meant] = foreign.find(([written]) => read.startsWith(written, i)) ?? [''];
            if (!written || written === '!' && read[i + 1] === '=') continue;
            found.push({ at: start + i, written, meant });
            i += written.length - 1;
        }
        for (let i = from; i < to - 2; i++) {
            const { offset, text: written } = tokens[i], meant = Object.hasOwn(quantified, written.toLowerCase()) ? quantified[written.toLowerCase()] : undefined;
            if (meant && isName(tokens[i + 1].text) && ['in', ':', ','].includes(tokens[i + 2].text)) found.push({ at: offset, written, meant: [meant] });
        }
    }
    if (!found.length) return;
    // Only one of them has two meanings, and it has the same one throughout.
    for (const choice of found.some(f => f.meant.length > 1) ? [0, 1] : [0]) {
        const meant = found.map(f => ({ ...f, meant: f.meant[choice] ?? f.meant[0] }));
        const said = [...new Set(meant.map(({ written, meant }) => `"${written}" to "${meant}"`))];
        yield { title: said.length > 1 ? `Change ${quoted(said)}` : `Change to "${meant[0].meant}"`, batchSafe: true,
            changes: meant.map(({ at, written, meant }) => spaced(text, at, at + written.length, meant)) };
    }
}

/** What the message says to write. */
function* advised(text: string, format: Format, tokens: readonly Token[], i: number): Generator<Attempt> {
    const word = (j: number) => tokens[j]?.text ?? '', end = (j: number) => tokens[j].offset + tokens[j].text.length;
    if (format === 'state') {
        const from = conditions.includes(word(i)) ? i : i - 1, colon = word(from + 1) === ':' ? from + 1 : from + 2;
        if (conditions.includes(word(from)) && word(colon) === ':') yield { title: 'Write "expect: …"', changes: [{ from: tokens[from].offset, to: end(colon), text: 'expect:' }] };
    }
    if (format === 'axioms') {
        const isInContext = word(i) === '(', from = isInContext ? i - 1 : i, constraint = writtenConstraint(tokens.map(t => t.text), from);
        if (constraint && (isInContext || constraint.owner)) {
            const written = isInContext ? `${constraint.form} ${constraint.members}` : inItsContext(constraint);
            yield { title: `Write "${written}"`, batchSafe: true, changes: [{ from: tokens[from].offset, to: end(constraint.end - 1), text: written }] };
        }
    }
    // `definition: worksFor(x: Person, y: Company) iff …`
    if (format === 'axioms' && word(i) === ':' && isName(word(i - 1))) {
        const changes: Change[] = [];
        let last = i, open = i;
        while (isName(word(open)) || [':', ',', '.'].includes(word(open))) open--;
        for (; tokens[last] && word(last) !== ')'; last++) {
            if (word(last) !== ':' || !tokens[last + 1]) continue;
            let type = last + 1;
            while (word(type + 1) === '.') type += 2;
            if (tokens[type]) changes.push({ from: end(last - 1), to: end(type), text: '' });
        }
        if (word(open) === '(' && word(last + 1) === 'iff') yield { title: 'Leave the types out', changes };
    }
    if (word(i) === 'subsets' && word(i - 1) === 'not' || word(i + 1) === 'subsets' && word(i) === 'not') {
        const not = word(i) === 'not' ? i : i - 1, from = operand(tokens, not);
        const to = operandEnd(tokens, not + 2), left = text.slice(tokens[from].offset, end(not - 1)), right = text.slice(tokens[not + 2]?.offset ?? 0, end(to));
        for (const written of [`not (${left} subsets ${right})`, `no (${left} & ${right})`]) {
            yield { title: `Write "${written}"`, changes: [{ from: tokens[from].offset, to: end(to), text: written }] };
        }
    }
    if (comparisons.includes(word(i))) {
        const from = operand(tokens, i), before = tokens.slice(from, i).findIndex(t => comparisons.includes(t.text));
        if (before > 0 && from + before + 1 < i) {
            const middle = text.slice(tokens[from + before + 1].offset, end(i - 1));
            yield { title: `Write "… and ${middle} ${word(i)} …"`, changes: [{ from: end(i - 1), to: end(i - 1), text: ` and ${middle}` }] };
        }
    }
    for (const at of [i - 1, i]) {
        if (!['+', '*'].includes(word(at)) || !isName(word(at - 1))) continue;
        const { offset } = tokens[at], [before, after] = [end(at - 1) < offset, end(at) < (tokens[at + 1]?.offset ?? text.length)];
        if (before) yield { title: `Write "${word(at - 1)}${word(at)}"`, changes: [{ from: end(at - 1), to: offset, text: '' }] };
        else yield { title: `Write "${word(at - 1)} ${word(at)} …"`, changes: [{ from: offset, to: offset + 1, text: ` ${word(at)}${after ? '' : ' '}` }] };
    }
}

/** `Cake.share = weight / 3`, which is about every cake. */
function* contextual(text: string, tokens: readonly Token[], { token: start, suspects }: Misfit): Generator<Attempt> {
    const statement = suspects.at(-1);
    if (statement?.from !== start) return;
    const { offset, text: final } = tokens[statement.end - 1], found = contextFor(text, tokens.slice(start, statement.end));
    if (found) yield { title: found.title, changes: [{ from: tokens[start].offset, to: offset + final.length, text: found.text }] };
}

/** The start of the operand that ends before a token. */
function operand(tokens: readonly Token[], before: number): number {
    let depth = 0, i = before;
    for (; i > 0; i--) {
        const { text } = tokens[i - 1];
        if ([')', '}', ']'].includes(text)) depth++;
        else if (depth && ['(', '{', '['].includes(text)) depth--;
        else if (!depth && ['(', '{', '[', ',', ':', '|', ...connectives].includes(text)) break;
    }
    return i;
}

/** The last token of the operand that begins at a token. */
function operandEnd(tokens: readonly Token[], from: number): number {
    let depth = 0, i = from;
    for (; i < tokens.length; i++) {
        const { text } = tokens[i];
        if (['(', '{', '['].includes(text)) depth++;
        else if (depth && [')', '}', ']'].includes(text)) depth--;
        else if (!depth && ([')', '}', ']', ',', '|', ...connectives, ...comparisons].includes(text) || i > from && tokens[i].line > tokens[i - 1].line)) break;
    }
    return Math.max(from, i - 1);
}

function* misspelled(text: string, format: Format, tokens: readonly Token[], at: readonly number[]): Generator<Attempt> {
    for (const j of at) {
        const { text: written, offset } = tokens[j] ?? { text: '', offset: 0 };
        if (!/^[\p{L}_]+$/u.test(written)) continue;
        for (const keyword of nearest(written, keywords[format])) {
            yield { title: `Change to "${keyword}"`, changes: [{ from: offset, to: offset + written.length, text: keyword }], batchSafe: true };
        }
    }
}

function* exchanged(tokens: readonly Token[], at: readonly number[]): Generator<Attempt> {
    for (const j of at) {
        const { text: written, offset } = tokens[j] ?? { text: '', offset: 0 };
        for (const other of Object.hasOwn(exchangeable, written) ? exchangeable[written] : []) {
            // Only a colon and a comma are attached to the word before them.
            const isAttached = [':', ','].includes(written) && /^\w/.test(other) || other === '|' || other === '=' && written === ':';
            yield { title: `Change to "${other}"`, changes: [{ from: offset, to: offset + written.length, text: (isAttached ? ' ' : '') + other }] };
        }
    }
}

/** Whether a statement can still take one of the signs that it has only once, or open its block. */
function isFree(tokens: readonly Token[], from: number, at: number, word: string): boolean {
    // `iff` would make a type of a word that begins a statement.
    if (word !== ':' && !closers.includes(word) && at === from + 1 && ['definition', ...conditions, 'context'].includes(tokens[from].text)) return false;
    // A header goes on with "of".
    if (!from && word !== 'of' && word !== '{' && ['axioms', 'state'].includes(tokens[0].text) && at < 4) return false;
    if (word === 'of') return !from || tokens[at - 1].text === 'violation';
    if (word === 'instanceOf') return tokens[at - 2]?.text === 'individual' && tokens[at - 1].text !== word || tokens[at - 1].text === '(';
    if (word === 'specializes') return Object.hasOwn(STEREOTYPES, tokens[from].text) && !tokens.slice(from, at).some(t => t.text === word);
    if (word === '{') return ['context', 'individual', 'state'].includes(tokens[from].text) && tokens.slice(from + 1, at).every((t, i) => isName(t.text) || ['.', ',', 'of'].includes(t.text) || givesTypes(tokens, from + 1 + i));
    if (!['iff', '='].includes(word)) return true;
    // No statement has two of its own.
    if (word === 'iff' && [...tokens.slice(at)].some((t, i, all) => t.text === 'iff' && t.line === all[0].line)) return false;
    let depth = 0;
    for (const { text } of tokens.slice(from, at)) {
        if (['(', '{', '['].includes(text)) depth++;
        else if ([')', '}', ']'].includes(text)) depth--;
        else if (!depth && ['iff', ':', '|', ...comparisons].includes(text)) return false;
    }
    return true;
}

/** What one place lacks. A bracket can also be closed at the end of the statement. */
function* inserted(text: string, tokens: readonly Token[], j: number, { suspects }: Misfit, words: readonly string[]): Generator<Attempt> {
    // A sign before the first token is in no statement.
    if (!suspects.length) return;
    const last = suspects.at(-1)!.end;
    const end = (j: number) => tokens[j].offset + tokens[j].text.length;
    for (const word of words) for (const at of new Set(closers.includes(word) ? [j, last] : [j])) {
        if (!at || !tokens[at - 1] || !isFree(tokens, suspects.filter(s => s.from < at).at(-1)?.from ?? 0, at, word)) continue;
        const from = end(at - 1), next = /\w/.test(text[from] ?? '') ? ' ' : '';
        const opening = word === '}' ? tokens.slice(0, at).map(t => t.text).lastIndexOf('{') : -1;
        const before = word === '}' ? tokens[opening]?.line === tokens[at - 1].line ? ' ' : '\n' : [')', ']', ':', ','].includes(word) ? '' : ' ';
        yield { title: `Insert "${word}"`, changes: [{ from, to: from, text: before + word + next }] };
    }
}

/** For a brace that nothing opens. The other one follows the types of an individual. */
function* opened(text: string, format: Format, tokens: readonly Token[], token: number, { suspects }: Misfit): Generator<Attempt> {
    const [{ from }] = suspects, at = afterTypes(format, tokens, from, token), { offset } = tokens[token], before = at === undefined ? undefined : tokens[at - 1];
    if (before) yield { title: 'Insert "{"', changes: [{ from: before.offset + before.text.length, to: before.offset + before.text.length, text: ' {' }] };
    yield { title: 'Remove "}"', changes: [{ from: text.slice(0, offset).trimEnd().length, to: offset + 1, text: '' }] };
}

/** A word that is there twice, or that has no place where it is. */
function* superseded(tokens: readonly Token[], token: number, isStray: boolean): Generator<Attempt> {
    for (const j of isStray ? [token] : [token, token - 1, token + 1]) {
        const { text: written, offset } = tokens[j] ?? { text: '', offset: 0 }, before = tokens[j - 1], isDouble = !!written && before?.text === written;
        if (isStray || isDouble && !/^[()[\]{}#-]$/.test(written)) yield { title: `Remove "${written}"`, changes: [{ from: before.offset + before.text.length, to: offset + written.length, text: '' }], batchSafe: isDouble };
    }
}

function* removed(text: string, tokens: readonly Token[], at: readonly number[], offset: number, { suspects }: Misfit): Generator<Attempt> {
    if (text[offset] === ';') {
        // Whoever ends one fact with it ends all of them so.
        const from = tokens[suspects[0]?.from]?.offset ?? offset, to = tokens[suspects.at(-1)?.end ?? tokens.length]?.offset ?? text.length;
        const all = [...masked(text.slice(from, to)).matchAll(/;/g)].map(m => from + m.index);
        yield { title: 'Remove ";"', changes: (all.length ? all : [offset]).map(at => ({ from: at, to: at + 1, text: '' })), batchSafe: true };
    }
    for (const j of at) {
        const { text: written, offset } = tokens[j] ?? { text: '', offset: 0 };
        if (!superfluous.includes(written)) continue;
        yield { title: `Remove "${written}"`, changes: [{ from: offset, to: offset + written.length, text: '' }], batchSafe: written === ',' };
    }
}

/** A string that nothing closes goes to the end of its line, or to the bracket that ends it. */
function* closed(text: string, offset: number): Generator<Attempt> {
    const quote = text[offset];
    if (!/["']/.test(quote ?? '')) return;
    const line = /^[^\r\n]*/.exec(text.slice(offset))![0].trimEnd();
    for (const length of new Set([line.length - (/[)\]},\s]*$/.exec(line)![0].length), line.length])) {
        yield { title: `Insert ${quote}`, changes: [{ from: offset + length, to: offset + length, text: quote }] };
    }
}

/**
 * One small change after which the statement can be read. Each of them is
 * tried, since where the parser stops says little about what the author meant.
 * `misreadings` counts the statements that a text still leaves without a meaning, if it can be parsed.
 */
export const syntaxRepairs = (format: Format, text: string, misfit: Misfit, tokenize: (text: string) => Token[], misreadings: (text: string) => number | undefined): Remedy =>
    onPage(misfit.at, page => {
        const { offset, token, suspects, cut } = misfit;
        if (text.length > limit) return [];
        const tokens = tokenize(text), rest = isolated(text, format, tokens, suspects);
        // A misspelled keyword can pass for a name, and then the parser stops only after a few more words.
        const at = [0, -1, 1, -2, -3, -4, -5, -6].map(d => token + d).filter(j => j >= 0), places = [token, token - 1, token + 1];
        const insertions = missing[format].flatMap(words => places.map(j => inserted(text, tokens, j, misfit, words)));
        const [first] = suspects, beyond = tokens[suspects.at(-1)?.end ?? 0]?.offset ?? text.length;
        /** What is wrong with the other statements of the document is not for this repair to answer. */
        let others: number | undefined;
        const isRead = (whole: string) => (misreadings(whole) ?? Infinity) <= (others ??= first ? misreadings(text.slice(0, tokens[first.from].offset) + text.slice(beyond)) ?? 0 : 0);
        /** Statements with an earlier error are blank by now, and nothing goes where they are. */
        const isThere = ({ to }: Change) => page.text.slice(to).trimStart()[0] === text.slice(to).trimStart()[0];
        const last = tokens.findIndex(t => t.offset === offset), isFullStop = cut === 'operand' && tokens[last]?.text === '.' && /[\d)\]}"']$/.test(tokens[last - 1]?.text ?? '');
        // The first group with something to offer is the one that explains the error.
        for (const group of isFullStop ? [removed(text, tokens, [last], offset, misfit)] : cut === 'operand' ? [] : cut === 'unopened' ? [opened(text, format, tokens, token, misfit)] : cut === 'stray' ? [both(superseded(tokens, token, true), tokens[token - 1].text === tokens[token].text ? [] : inserted(text, tokens, token, misfit, [',']))] : [
            superseded(tokens, token, false),
            foreignOperators(text, tokens, misfit), advised(text, format, tokens, token), ...format === 'axioms' ? [contextual(text, tokens, misfit)] : [], closed(text, offset), misspelled(text, format, tokens, at),
            exchanged(tokens, [token, token - 1]), ...insertions, removed(text, tokens, [token, token - 1], offset, misfit)
        ]) {
            const found = new Map<string, Attempt>();
            for (const attempt of group) {
                const after = applied(rest, attempt.changes), opensBlock = /[{}]|context|individual|state|axioms|of"/.test(attempt.title) || cut === 'unopened';
                if (found.has(after) || !attempt.changes.every(isThere)) continue;
                // These also decide what the statements after them belong to.
                if (misreadings(after) === 0 || opensBlock && isRead(applied(text, attempt.changes))) found.set(after, attempt);
                if (found.size === offered) break;
            }
            if (found.size) return [...found.values()].map(({ title, changes, batchSafe }) => written(page, title, changes, !!batchSafe && found.size === 1));
        }
        return [];
    });

function written(page: Page, title: string, changes: readonly Change[], batchSafe: boolean): Repair {
    return repair(title, changes.map(({ from, to, text }): Edit => page.edit(from, to, text)), batchSafe);
}
