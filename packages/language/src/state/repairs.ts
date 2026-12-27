import { AstUtils, GrammarUtils, type AstNode, type CstNode } from 'langium';
import * as ast from '../generated-axioms/ast.js';
import { translated } from './idioms.js';
import type { Format } from './recovery.js';
import { connectives, isName, isNameless, navigation, type Edit, type Location, type Remedy, type Repair, type Token } from './syntax.js';

const { findNodeForKeyword, findNodeForProperty, findNodesForProperty } = GrammarUtils;

type Is<N extends AstNode> = (node: unknown) => node is N;

/** A document as its repairs read it. Nothing is read of one that needs none. */
export class Page {
    private lines?: number[];
    private words?: Token[];
    private root?: { tree?: AstNode };

    constructor(readonly source: string, readonly text: string, readonly format: Format, readonly tokenize: (text?: string) => Token[], private readonly read: () => AstNode | undefined) {}

    /** With an empty one at the end. */
    get tokens(): Token[] { return this.words ??= this.tokenize(); }

    private get starts(): number[] {
        return this.lines ??= [0, ...[...this.text.matchAll(/\r\n?|\n/g)].map(m => m.index + m[0].length)];
    }

    offset({ line, column }: Location): number { return this.starts[line - 1] + column - 1; }

    index(at: Location): number {
        const offset = this.offset(at);
        return this.tokens.findIndex(t => t.offset === offset);
    }

    edit(from: number, to: number, newText: string): Edit {
        const position = (offset: number) => {
            const line = this.starts.filter(start => start <= offset).length - 1;
            return { line, character: offset - this.starts[line] };
        };
        // Written with the line endings of the file it goes into.
        const written = this.text.includes('\r\n') ? newText.replace(/\r?\n/g, '\r\n') : newText;
        return { source: this.source, range: { start: position(from), end: position(to) }, newText: written };
    }

    /** The outermost node of a kind that begins at a place, or has something there. */
    find<N extends AstNode>(at: Location, is: Is<N>, part: (node: N) => CstNode | undefined = node => node.$cstNode): N | undefined {
        const offset = this.offset(at);
        for (const node of this.nodes) if (is(node) && part(node)?.offset === offset) return node;
        return undefined;
    }

    get nodes(): Iterable<AstNode> {
        this.root ??= { tree: this.read() };
        return this.root.tree ? AstUtils.streamAst(this.root.tree) : [];
    }

    /** Take out a statement, with its line if nothing else is there, and with its context if nothing else is in that. */
    without({ $container, $cstNode }: AstNode): Edit {
        const { offset, end } = $cstNode!;
        if (ast.isContext($container) && $container.items.length === 1) {
            const { offset: from, end: to } = $container.$cstNode!;
            // A comment may be worth keeping, and says what the context was for.
            if (!/\/[/*]/.test(this.text.slice(from, offset) + this.text.slice(end, to))) {
                const [below] = /^(?:[ \t]*(?:\r\n?|\n)){2}/.exec(this.text.slice(to)) ?? [''];
                const isApart = below && /(^|(\r\n?|\n)[ \t]*(\r\n?|\n))$/.test(this.text.slice(0, from));
                return isApart ? this.edit(from, to + below.length, '') : this.without($container);
            }
        }
        const before = /(^|[\r\n])[ \t]*$/.exec(this.text.slice(0, offset)), after = /^[ \t]*(\r\n?|\n|$)/.exec(this.text.slice(end));
        if (before && after) return this.edit(before.index + before[1].length, end + after[0].length, '');
        // One space is enough between what comes before and after it.
        const [space] = /^\s/.test(this.text.slice(end)) ? /[ \t]*$/.exec(this.text.slice(0, offset))! : [''];
        return this.edit(offset - space.length, end, '');
    }

    /** Take out one entry of a list, with the comma that separates it from another. */
    withoutEntry(at: Location, length: number): Edit {
        const start = this.offset(at), end = start + length;
        const previous = this.tokens.filter(t => t.offset < start).at(-1), next = this.tokens.find(t => t.offset >= end)!;
        if (previous?.text === ',') return this.edit(previous.offset, end, '');
        return this.edit(start, next.text === ',' ? this.tokens[this.tokens.indexOf(next) + 1].offset : end, '');
    }

    /** A name that nothing here has. */
    unused(names: Iterable<string>, isTaken: (name: string) => boolean = () => false): string {
        const written = new Set(this.tokens.map(t => t.text));
        for (const name of names) if (!written.has(name) && !isTaken(name)) return name;
        return this.unused(numbered(), isTaken);
    }
}

function* numbered(): Generator<string> {
    for (let i = 1; ; i++) yield `x${i}`;
}

export const repair = (title: string, edits: Edit[], batchSafe = false): Repair => ({ title, batchSafe, edits });

/** Repairs that are read off the document in which the finding is. A query has none. */
export const onPage = (at: Location, work: (page: Page) => Array<Repair | undefined>): Remedy => pages => {
    const page = pages.get(at.source);
    return page ? work(page).filter(r => r !== undefined) : [];
};

/** The tokens of a text and whatever stands between them, such as a ";" or a comment. */
function pieces(text: string, tokens: readonly Token[]): Array<{ offset: number; text: string }> {
    const ends = [0, ...tokens.map(t => t.offset + t.text.length)], starts = [...tokens.map(t => t.offset), text.length];
    return starts.flatMap((start, i) => {
        const between = text.slice(ends[i], start), offset = ends[i] + between.search(/\S/);
        return [...between.trim() ? [{ offset, text: between.trim() }] : [], ...tokens[i] ? [tokens[i]] : []];
    });
}

/** Another text for a part of a document. The edit leaves out the words that stay the same at either end. */
export function rewritten(page: Page, { from, to, text, isSafe }: { from: number; to: number; text?: string; isSafe: boolean }): Repair | undefined {
    if (text === undefined) return undefined;
    const both = [page.text.slice(from, to), text], words = both.map(t => pieces(t, page.tokenize(t).slice(0, -1))), limit = Math.min(...words.map(w => w.length));
    const same = (i: number, j: number) => words[0].at(i)!.text === words[1].at(j)!.text;
    let start = 0, end = 0;
    while (start < limit && same(start, start)) start++;
    while (end < limit - start && same(-1 - end, -1 - end)) end++;
    const [before, after] = both.map((t, i) => {
        const last = words[i][start - 1], next = words[i][words[i].length - end];
        return [last ? last.offset + last.text.length : 0, next?.offset ?? t.length];
    });
    let [old, now] = [both[0].slice(...before), text.slice(...after)], at = from + before[0];
    for (; /^\s/.test(old) && old[0] === now[0]; at++) [old, now] = [old.slice(1), now.slice(1)];
    for (; /\s$/.test(old) && old.at(-1) === now.at(-1);) [old, now] = [old.slice(0, -1), now.slice(0, -1)];
    const line = text.trim().replace(/\s+/g, ' '), [wrong, right] = [old, now].map(t => t.trim()), isWord = !/\s/.test(wrong + right);
    return repair(!isWord ? `Write "${line.length > 90 ? line.slice(0, 88).trimEnd() + ' …' : line}"` : !wrong ? `Insert "${right}"` : right ? `Change to "${right}"` : `Remove "${wrong}"`,
        [page.edit(at, at + old.length, now)], isSafe);
}

/** For a function of another language in a statement that can be read. The ontology may have a member of the same name. */
export const restated = (at: Location, isDeclared: (name: string) => boolean): Remedy => onPage(at, page => {
    const offset = page.offset(at), node = [...page.nodes].filter(({ $container: outer, $cstNode: cst }) => cst && cst.offset <= offset && offset < cst.end &&
        (ast.isAxiomatization(outer) || ast.isContext(outer) || ast.isStateDescription(outer))).at(-1);
    if (!node || ast.isContext(node)) return [];
    const { offset: from, end: to } = node.$cstNode!, said = translated(page.format, page.text.slice(from, to), text => page.tokenize(text).slice(0, -1), isDeclared, true);
    return [said && rewritten(page, { ...said, from, to })];
});

export const together = (...remedies: Array<Remedy | undefined>): Remedy => pages => remedies.flatMap(r => r?.(pages) ?? []);

/** A dotted name begins at its place and goes on to its last part. Any other name is one token. */
function extent(page: Page, at: Location): { from: number; to: number } {
    const from = page.offset(at), last = at.written?.parts.at(-1);
    return { from, to: last ? page.offset(last) + last.text.length : from + page.tokens[page.index(at)].text.length };
}

const changed = (page: Page, at: Location, name: string, batchSafe = false): Repair => {
    const { from, to } = extent(page, at);
    return repair(`Change to "${name}"`, [page.edit(from, to, name)], batchSafe);
};

/** Each of these names in place of the one written. */
export const change = (at: Location, names: Iterable<string>, batchSafe = false): Remedy =>
    onPage(at, page => [...names].map(name => changed(page, at, name, batchSafe)));

const last = (name: string) => name.slice(name.lastIndexOf('.') + 1);

/** How many slips turn one word into the other. Two letters in the wrong order are one slip. */
export function slips(a: string, b: string): number {
    let before: number[] = [], previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        for (let j = 1; j <= b.length; j++) {
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) current[j] = Math.min(current[j], before[j - 2] + 1);
        }
        [before, previous] = [previous, current];
    }
    return previous[b.length];
}

/** The names that a misspelled one could be, the likeliest first. Two short names always resemble each other. */
export function nearest(written: string, names: Iterable<string>): string[] {
    const word = last(written), limit = word.length > 4 ? 2 : 1;
    return [...new Set(names)].filter(name => name !== written && !/::|\s/.test(name))
        .map(name => ({ name, off: slips(last(name).toLowerCase(), word.toLowerCase()), exact: slips(last(name), word) })).filter(({ off }) => off <= limit)
        .sort((a, b) => a.off - b.off || a.exact - b.exact || a.name.length - b.name.length).slice(0, 3).map(({ name }) => name);
}

/** The names that would be known here and resemble the one written. */
export const similar = (at: Location, written: string, names: () => Iterable<string>): Remedy =>
    onPage(at, page => nearest(written, names()).map(name => changed(page, at, name)));

export const insert = (at: Location, text: string, title: string, batchSafe = false): Remedy =>
    onPage(at, page => [repair(title, [page.edit(page.offset(at), page.offset(at), text)], batchSafe)]);

/** For a variable that would stand for a type itself, where its instances were meant. */
export const typedDomain = (at: Location, name: string, type: string): Remedy => onPage(at, page => {
    let node: AstNode | undefined = page.find(at, ast.isNameReference) ?? page.find(at, ast.isSelfReference);
    while (node && !ast.isDomain(node.$container)) node = node.$container;
    if (!node || !ast.isDomain(node.$container)) return [];
    return [repair(`Write "${name}: ${type}"`, [page.edit(node.$container.variables.at(-1)!.$cstNode!.end, node.$cstNode!.end, `: ${type}`)], true)];
});

/** For `buyer in Customer`, which asks whether the buyer is that type. */
export const instantiated = (at: Location, isSingle: boolean): Remedy => onPage(at, page => {
    const node = comparisonAt(page, at);
    if (!node) return [];
    const [left, right] = [inner(node.left), inner(node.right)].map(textOf), { offset, end } = node.$cstNode!, not = node.negated ? 'not ' : '';
    const text = isSingle ? `${not}${right}(${left})` : node.negated ? `no (${left} & ${right}.instances)` : `${left} subsets ${right}.instances`;
    return [repair(`Write "${text}"`, [page.edit(offset, end, text)], true)];
});

/** For types on one side or both of a comparison of sets, which was meant for their instances. */
export const comparedByInstances = (at: Location, isType: readonly boolean[]): Remedy => onPage(at, page => {
    const node = comparisonAt(page, at);
    if (!node) return [];
    const text = [node.left, node.right].map((side, i) => textOf(isType[i] ? inner(side) : side) + (isType[i] ? '.instances' : '')).join(` ${node.operator} `), { offset, end } = node.$cstNode!;
    return [repair(`Write "${text}"`, [page.edit(offset, end, text)], true)];
});

/** For an attribute or an end that takes its owner as an argument, as in `total(p)` and `buyer(p, c)`. */
export const readAsPath = (at: Location, member: string, isSingle: boolean): Remedy => onPage(at, page => {
    const node = page.find(at, ast.isApplication), [owner, value] = node?.arguments ?? [];
    if (!node || !isPath(inner(owner))) return [];
    const path = `${textOf(inner(owner))}.${member}`, { offset, end } = node.$cstNode!;
    const text = !value ? path : isSingle ? `${path} = ${textOf(value)}` : `${textOf(value)} in ${path}`;
    return [repair(`Write "${text}"`, [page.edit(offset, end, value && ast.isNegation(node.$container) ? `(${text})` : text)], true)];
});

/** For a type where a condition belongs: ask whether what is spoken of there is an instance. The innermost variable that can be one is meant. */
export const applied = (at: Location, type: string, isFit: (name: string) => boolean): Remedy => onPage(at, page => {
    const { from, to } = extent(page, at), found: string[] = [];
    // The use of a "let" can stand for a type.
    if (page.text.slice(from, to) !== type) return [];
    for (let node = [...page.nodes].filter(n => n.$cstNode?.offset === from).at(-1); node?.$container; node = node.$container) {
        const { $container: outer, $containerProperty: property } = node;
        const domains = (ast.isQuantifiedFormula(outer) || ast.isAggregate(outer)) && property === 'body' ? outer.domains : ast.isComprehension(outer) && property === 'condition' ? [outer.domain] : [];
        found.push(...domains.flatMap(d => d.variables.map(v => v.name)).reverse(), ...ast.isDefinition(outer) ? outer.head.arguments.map(a => a.$cstNode!.text).reverse() : [], ...ast.isContext(outer) || ast.isDefinition(outer) ? ['self'] : []);
    }
    const subject = found.find(isFit);
    return [subject !== undefined ? repair(`Write "${type}(${subject})"`, [page.edit(from, to, `${type}(${subject})`)]) : undefined];
});

/** For a path where a condition belongs: ask whether it leads to anything. */
export const askedFor = (at: Location): Remedy => onPage(at, page => {
    const node = page.find(at, ast.isNavigation, n => findNodeForProperty(n.$cstNode, 'member')) ?? page.find(at, ast.isNameReference);
    if (!node || !isPath(node)) return [];
    const { $container: outer } = node, isDenied = ast.isNegation(outer), text = `${isDenied ? 'no' : 'some'} ${textOf(node)}`, { offset, end } = (isDenied ? outer : node).$cstNode!;
    return [repair(`Write "${text}"`, [page.edit(offset, end, text)])];
});

/** For a `let` that names a formula with "=", or a value with "iff". */
export const named = (at: Location, sign: string): Remedy => onPage(at, page => {
    const operator = findNodeForProperty(page.find(at, ast.isAuxiliary)?.$cstNode, 'operator');
    return [operator && repair(`Change to "${sign}"`, [page.edit(operator.offset, operator.end, sign)], true)];
});

/** For the value of a fact that is written as other languages do. */
export const valueMeant = (at: Location, kind: string): Remedy => onPage(at, page => {
    const { text, offset } = page.tokens[page.index(at)], put = (value: string) => [repair(`Write ${value}`, [page.edit(offset, offset + text.length, value)])];
    if (kind === 'boolean' && /^(true|yes|false)$/i.test(text)) return put(String(!/^false$/i.test(text)));
    if (kind === 'string' && !/["']/.test(text)) return put(`"${text}"`);
    return ['date', 'time', 'datetime'].includes(kind) && /^["']/.test(text) ? put(`${kind} ${text}`) : [];
});

/** For a fact that gives nothing as a value, as in `age = null`. */
export const withoutFact = (at: Location, batchSafe = true): Remedy => onPage(at, page => {
    const offset = page.offset(at), fact = [...page.nodes].find(n => ast.isValueFact(n) && n.$cstNode!.offset <= offset && offset < n.$cstNode!.end);
    return [fact && repair('Leave the fact out', [page.without(fact)], batchSafe)];
});

/** What an operator, a test or an application at a place is. */
const operatorOf = (node: ast.BinaryExpression) => findNodeForProperty(node.$cstNode, node.negated ? 'negated' : 'operator');
const comparisonAt = (page: Page, at: Location) => page.find(at, ast.isBinaryExpression, operatorOf);
const textOf = (node: AstNode) => node.$cstNode!.text;

const inner = (node: ast.Expression): ast.Expression => ast.isGrouping(node) ? inner(node.expression) : node;

/** Only the presence of what a path leads to can be tested for. */
const isPath = (node: ast.Expression): boolean => ast.isNameReference(node) || ast.isSelfReference(node) ||
    (ast.isNavigation(node) || ast.isFilteredPath(node)) && isPath(inner(node.receiver));

function isFormula(node: AstNode): boolean {
    const { $container: outer, $containerProperty: property } = node;
    if (ast.isGrouping(outer) || ast.isLocalAuxiliary(outer) && property === 'body') return isFormula(outer);
    return ast.isInvariant(outer) || ast.isExpectation(outer) || ast.isDefinition(outer) && property === 'body' || ast.isNegation(outer) ||
        ast.isQuantifiedFormula(outer) && property === 'body' ||
        ast.isComprehension(outer) && property === 'condition' || ast.isAuxiliary(outer) && outer.operator === 'iff' ||
        ast.isBinaryExpression(outer) && connectives.includes(outer.operator);
}

/** The smallest formula that an expression belongs to, if it belongs to one. */
function formulaAround(node: AstNode): AstNode | undefined {
    for (let found: AstNode | undefined = node; found; found = found.$container) if (isFormula(found)) return found;
    return undefined;
}

/** Put a formula in place of another one. Parentheses show what it belongs to, unless there is nothing beside it. */
function replaced(page: Page, node: AstNode, text: string, isTight = false): Edit {
    const { offset, end } = node.$cstNode!, { $container: outer } = node;
    const beside = ast.isNegation(outer) || !isTight && (ast.isBinaryExpression(outer) || ast.isDefaultedValue(outer));
    return page.edit(offset, end, beside ? `(${text})` : text);
}

/** The sum, or the least or the greatest value, that something is calculated for. */
function aggregateAround(node: AstNode): ast.Aggregate | undefined {
    for (let found: AstNode | undefined = node; found?.$container && !isFormula(found); found = found.$container) {
        if (ast.isAggregate(found.$container) && found.$containerProperty === 'body') return found.$container;
    }
    return undefined;
}

/** Another variable for what a path in a sum leads to. It takes each of several values, and leaves out what has none. */
function ranged(page: Page, { domains }: ast.Aggregate, path: AstNode): Repair {
    const variable = page.unused(['x', 'y', 'z']), { end: last } = domains.at(-1)!.$cstNode!, { offset, end } = path.$cstNode!;
    return repair(`Write "…, ${variable}: ${textOf(path)} | …"`, [page.edit(last, last, `, ${variable}: ${textOf(path)}`), page.edit(offset, end, variable)]);
}

const completedWithZero = (page: Page, path: AstNode): Repair => {
    const { offset, end } = path.$cstNode!, text = `(${textOf(path)} else 0)`;
    return repair(`Write "${text}"`, [page.edit(offset, end, text)]);
};

/** For what a sum takes of each thing, if that can be absent or several values. */
export const addedForEach = (at: Location, isDefaulted: boolean): Remedy => onPage(at, page => {
    const node = page.find(at, ast.isAggregate), path = node && inner(node.body);
    return path && isPath(path) ? [ranged(page, node, path), isDefaulted ? completedWithZero(page, path) : undefined] : [];
});

/** For a sum of the values of several things, of which equal ones would be added once. */
export const eachOwner = (at: Location, index: number, isMandatory: boolean): Remedy => onPage(at, page => {
    const node = page.find(at, ast.isAggregate), domain = node?.domains[index], path = domain && inner(domain.values), body = node && inner(node.body);
    if (!ast.isNavigation(path) || domain!.variables.length > 1) return [];
    const [{ name }] = domain!.variables, own = page.unused(['x', 'y', 'z']), { offset, end } = domain!.$cstNode!, owners = `${own}: ${textOf(path.receiver)}`, value = `${own}.${path.member}`;
    if (isMandatory && node!.domains.length === 1 && ast.isNameReference(body) && body.name === name) {
        return [repair(`Write "sum ${owners} | ${value}"`, [page.edit(offset, node!.$cstNode!.end, `${owners} | ${value}`)])];
    }
    return [repair(`Write "${owners}, ${name}: ${value}"`, [page.edit(offset, end, `${owners}, ${name}: ${value}`)])];
});

const weak = (node: ast.Expression, operators: string[]) => ast.isDefaultedValue(node) || ast.isBinaryExpression(node) && operators.includes(node.operator);
const parenthesized = (node: ast.Expression, operators: string[]) => weak(node, operators) ? `(${textOf(node)})` : textOf(node);

/** For an operand that can be missing: ask for it, let the formula hold without it, or give a default to a sum. */
export const presence = (at: Location, operand: number, from?: string): Remedy => onPage(at, page => {
    const comparison = comparisonAt(page, at);
    const node = comparison ? [comparison.left, comparison.right][operand] : page.find(at, ast.isApplication)?.arguments[operand];
    if (!node || !from && !isPath(inner(node))) return [];
    // No test outside a sum can read its variables.
    const added = aggregateAround(node), isAdded = !!comparison && ['+', '-'].includes(comparison.operator);
    if (added) return from ? [] : [ranged(page, added, node), isAdded ? completedWithZero(page, inner(node)) : undefined];
    const formula = formulaAround(node), path = from ?? textOf(inner(node)), { offset, end } = node.$cstNode!;
    const tested = !formula ? [] : [
        repair(`Write "some ${path} and …"`, [replaced(page, formula, `some ${path} and ${parenthesized(formula as ast.Expression, ['or', 'implies', 'iff'])}`, true)]),
        repair(`Write "some ${path} implies …"`, [replaced(page, formula, `some ${path} implies ${parenthesized(formula as ast.Expression, ['implies', 'iff'])}`)])
    ];
    // Whoever has no value has none outside the set either.
    if (comparison?.operator === 'in' && !comparison.negated && tested.length && !from) {
        const { offset, end } = comparison.$cstNode!, text = `${textOf(comparison.left)} subsets ${textOf(comparison.right)}`;
        tested[1] = repair(`Write "${text}"`, [page.edit(offset, end, text)]);
    }
    return [...tested, isAdded && !from ? repair(`Write "(${path} else 0)"`, [page.edit(offset, end, `(${path} else 0)`)]) : undefined];
});

/** For an operand with several values, where an order needs one. */
export const eachOf = (at: Location, operand: number): Remedy => onPage(at, page => {
    const comparison = comparisonAt(page, at);
    if (!comparison || !isFormula(comparison)) return [];
    const { left, right, operator } = comparison, variable = page.unused(['x', 'y', 'z']);
    const [values, sides] = operand ? [right, [textOf(left), variable]] : [left, [variable, textOf(right)]];
    return ['all', 'some'].map(quantifier => repair(`Write "${quantifier} ${variable}: ${textOf(values)} | …"`,
        [replaced(page, comparison, `${quantifier} ${variable}: ${textOf(values)} | ${sides.join(` ${operator} `)}`)]));
});

/** For several values before "in", which takes one. */
export const setsCompared = (at: Location): Remedy => onPage(at, page => {
    const node = comparisonAt(page, at);
    if (!node || node.negated) return [];
    const [left, right] = [node.left, node.right].map(textOf), { offset, end } = node.$cstNode!;
    return [`${left} subsets ${right}`, `some (${left} & ${right})`, `${left} disjoint ${right}`].map((text, i) =>
        repair(`Write "${text}"`, [i === 1 ? replaced(page, node, text, true) : page.edit(offset, end, text)]));
});

/** For a type before "in", where the other side has instances. */
export const instancesCompared = (at: Location): Remedy => onPage(at, page => {
    const node = comparisonAt(page, at);
    if (!node || node.negated || !isPath(inner(node.left))) return [];
    const text = `${textOf(inner(node.left))}.instances subsets ${textOf(node.right)}`, { offset, end } = node.$cstNode!;
    return [repair(`Write "${text}"`, [page.edit(offset, end, text)])];
});

/** For a set of one value before "in", which takes the value itself. */
export const unwrapped = (at: Location): Remedy => onPage(at, page => {
    const set = comparisonAt(page, at)?.left;
    if (!ast.isSetExpression(set) || set.elements.length !== 1) return [];
    const { offset, end } = set.$cstNode!, text = textOf(set.elements[0]);
    return [repair(`Write "${text} in …"`, [page.edit(offset, end, ast.isDefaultedValue(set.elements[0]) ? `(${text})` : text)])];
});

const memberOf = (node: ast.Equation) => findNodeForProperty(node.$cstNode, 'member');

/** For an equation in the context of a type that does not declare its member. */
export const relocated = (at: Location, owner: string): Remedy => onPage(at, page => {
    const equation = page.find(at, ast.isEquation, memberOf), context = equation?.$container;
    if (!equation || !ast.isContext(context) || !isWritable(owner)) return [];
    const title = `Move it to "context ${owner}"`, { offset, end } = context.type.$cstNode!;
    if (context.items.length === 1) return [repair(title, [page.edit(offset, end, owner)])];
    const { end: after } = context.$cstNode!, text = textOf(equation);
    return [repair(title, [page.without(equation), page.edit(after, after, `\n\ncontext ${owner} {\n    ${text}\n}`)])];
});

/** For a test or a default that changes nothing. What is left says the same. */
export const withoutTest = (at: Location, op: string): Remedy => onPage(at, page => {
    const whole = (node: AstNode, text: string): Repair => {
        const { offset, end } = node.$cstNode!;
        return repair(op === 'else' ? 'Remove the default' : `Remove the test with "${op}"`, [page.edit(offset, end, text)]);
    };
    if (op === 'else') {
        const node = page.find(at, ast.isDefaultedValue, n => findNodeForKeyword(n.$cstNode, 'else'));
        return node ? [whole(ast.isGrouping(node.$container) ? node.$container : node, textOf(node.left))] : [];
    }
    let test: AstNode | undefined = page.find(at, ast.isSetTest);
    while (ast.isGrouping(test?.$container)) test = test.$container;
    const outer = test?.$container;
    if (!test || !ast.isBinaryExpression(outer)) return [];
    const isLeft = test.$containerProperty === 'left', rest = textOf(isLeft ? outer.right : outer.left);
    const isIdle = op === 'some' ? outer.operator === 'and' || outer.operator === 'implies' && isLeft : outer.operator === 'or';
    return isIdle ? [whole(outer, rest)] : [];
});

/** For an inclusion that whoever has no value satisfies. */
export const inclusion = (at: Location, operand = 0): Remedy => onPage(at, page => {
    const node = comparisonAt(page, at), side = node && [node.left, node.right][operand];
    if (!side || !isPath(inner(side)) || !isFormula(node)) return [];
    const path = textOf(inner(side)), text = textOf(node);
    return [repair(`Write "some ${path} and …"`, [replaced(page, node, `some ${path} and ${text}`, true)]),
        repair(`Write "no ${path} or …"`, [replaced(page, node, `no ${path} or ${text}`)])];
});

/** For variables that can stand for one and the same value. */
export const keptApart = (at: Location, quantifier: string, test: string): Remedy => onPage(at, page => {
    const body = page.find(at, ast.isQuantifiedFormula)?.body;
    if (!body) return [];
    const { offset, end } = body.$cstNode!, title = `Write "${test} ${quantifier === 'all' ? 'implies' : 'and'} …"`;
    // A condition that is there already takes the test in.
    const guarded = quantifier === 'all' && ast.isBinaryExpression(body) && body.operator === 'implies' ? body.left : undefined;
    const text = guarded ? `${test} and ${parenthesized(guarded, ['or'])}${page.text.slice(guarded.$cstNode!.end, end)}`
        : quantifier === 'all' ? `${test} implies ${parenthesized(body, ['implies', 'iff'])}` : `${test} and ${parenthesized(body, ['or', 'implies', 'iff'])}`;
    return [repair(title, [page.edit(offset, end, text)])];
});

/** What a name binds, and the expressions that can read it. */
function bindingOf(page: Page, at: Location): { name: CstNode; readers: AstNode[] } | undefined {
    const variable = page.find(at, ast.isVariable) ?? page.find(at, ast.isParameter);
    if (variable) {
        const { $container: domain } = variable, outer = domain.$container!;
        const readers = ast.isAuxiliary(domain) ? [domain.body]
            : ast.isComprehension(outer) ? [outer.condition] : ast.isQuantifiedFormula(outer) || ast.isAggregate(outer) ? [...outer.domains.slice(outer.domains.indexOf(domain as ast.Domain) + 1), outer.body] : [];
        return { name: findNodeForProperty(variable.$cstNode, 'name')!, readers };
    }
    const auxiliary = page.find(at, ast.isAuxiliary);
    if (auxiliary) {
        const { $container: outer } = auxiliary;
        // What others read of a reusable one is in too many places to tell apart from what it hides.
        return ast.isLocalAuxiliary(outer) ? { name: findNodeForProperty(auxiliary.$cstNode, 'name')!, readers: [outer.body] } : undefined;
    }
    const participant = page.find(at, ast.isDottedName), claim = participant?.$container, outer = claim?.$container;
    return ast.isClaim(claim) && ast.isDefinition(outer) ? { name: participant!.$cstNode!, readers: [outer.body] } : undefined;
}

/** For a variable with a name that something else has: another name, wherever the variable is read. */
export const renamed = (at: Location, name: string, isTaken: (name: string) => boolean): Remedy => onPage(at, page => {
    const binding = bindingOf(page, at);
    if (!binding) return [];
    const lower = name[0].toLowerCase() + name.slice(1);
    const fresh = page.unused([lower, lower[0], ...[2, 3, 4, 5].map(i => lower + i)].filter(isName), isTaken);
    const read = binding.readers.flatMap(reader => AstUtils.streamAst(reader).toArray()).flatMap((node): CstNode[] =>
        ast.isNameReference(node) && node.name === name ? [findNodeForProperty(node.$cstNode, 'name')!]
            : ast.isFilteredPath(node) && node.predicate.segments.join('.') === name ? [node.predicate.$cstNode!] : []);
    return [repair(`Rename to "${fresh}"`, [binding.name, ...read].map(({ offset, end }) => page.edit(offset, end, fresh)))];
});

/** The operand at one side of an expression, as far as its operators go. */
function edge(node: ast.Expression, side: 'left' | 'right'): ast.Expression {
    if (ast.isBinaryExpression(node)) return edge(node[side], side);
    if (side === 'right' && ast.isAggregate(node)) return edge(node.body, side);
    return side === 'right' && (ast.isPrefixExpression(node) || ast.isSetTest(node) || ast.isNegation(node)) ? edge(node.operand, side) : node;
}

const wrapped = (page: Page, from: AstNode, to = from): Repair => {
    const [start, end] = [from.$cstNode!.offset, to.$cstNode!.end], text = page.text.slice(start, end).replace(/\s+/g, ' ');
    return repair(`Write "(${text})"`, [page.edit(start, start, '('), page.edit(end, end, ')')]);
};

/** For a default beside another operator: what it can complete. */
export const defaultApart = (at: Location, { left, right }: ast.DefaultedValue, isOperand: (node: ast.Expression) => boolean): Remedy => onPage(at, page => {
    const isLeft = ast.isDefaultedValue(left) || isOperand(left);
    if (!isLeft && !isOperand(right)) return [];
    const operand = isLeft ? edge(right, 'left') : edge(left, 'right');
    return [isOperand(operand) ? isLeft ? wrapped(page, left, operand) : wrapped(page, operand, right) : undefined, wrapped(page, isLeft ? right : left)];
});

/** For `A iff B iff C`, where the head of a definition can be the first of the three. */
export const chainApart = (at: Location, node: ast.BinaryExpression, isDefinition: boolean): Remedy => onPage(at, page => {
    const { left, right } = node;
    const isLonger = ast.isBinaryExpression(left) && left.operator === 'iff' && (isDefinition || ast.isBinaryExpression(left.left) && left.left.operator === 'iff');
    return isLonger ? [] : isDefinition ? [wrapped(page, node)] : [wrapped(page, left), wrapped(page, (left as ast.BinaryExpression).right, right)];
});

/** `definition: Adult(p) iff p.age >= 18` becomes `definition: Adult iff self.age >= 18`, unless something else in it is called `p` as well. */
export const withoutParameter = (at: Location, { head, body }: ast.Definition, parameter: string): Remedy => onPage(at, page => {
    const nodes = AstUtils.streamAst(body).toArray();
    const isBound = nodes.some(n => (ast.isVariable(n) || ast.isParameter(n) || ast.isAuxiliary(n)) && n.name === parameter ||
        ast.isFilteredPath(n) && n.predicate.segments[0] === parameter);
    if (isBound) return [];
    const { end } = head.predicate.$cstNode!, read = nodes.flatMap(n => ast.isNameReference(n) && n.name === parameter ? [findNodeForProperty(n.$cstNode, 'name')!] : []);
    return [repair(`Write "${textOf(head.predicate)} iff …"`, [page.edit(end, head.$cstNode!.end, ''),
        ...parameter === 'self' ? [] : read.map(n => page.edit(n.offset, n.end, 'self'))], true)];
});

/** The invariant that begins at a place. */
export const statementAt = (page: Page, at: Location): ast.Invariant | undefined => page.find(at, ast.isInvariant);

/** What the types that a document names are. A qualified name can stand for the type of a package. */
export interface Types { key(written: string): string; above(type: string): ReadonlySet<string> }

/** An individual of a state gets another type, which can make some of those it has superfluous. */
export const classified = (at: Location, choices: () => readonly string[], { key, above }: Types): Remedy => onPage(at, page => {
    const found = individualAt(page, at);
    if (!found || at.source !== 'state') return [];
    const { node, name: { end, text: own }, isOnly } = found, name = (type: ast.DottedName) => type.segments.join('.');
    // The others that are declared with it keep the types that they have, and only one type fits where a value is.
    const isPlaced = !ast.isStateDescription(node.$container), isFree = isOnly && (!isPlaced || node.types.some(t => choices().some(choice => above(choice).has(key(name(t))))));
    if (!isFree) return node.names.length ? choices().filter(isWritable).slice(0, 5).flatMap(choice => preceded(page, at, `Add "${choice}(${own})"`, `${choice}(${own})`)) : [];
    return choices().filter(isWritable).slice(0, 5).map(choice => {
        const [general, ...others] = node.types.filter(t => above(choice).has(key(name(t))));
        const edits = general ? [page.edit(general.$cstNode!.offset, general.$cstNode!.end, choice), ...others.map(t => entry(page, t))]
            : node.types.length ? [page.edit(node.types.at(-1)!.$cstNode!.end, node.types.at(-1)!.$cstNode!.end, `, ${choice}`)]
                : [page.edit(end, end, `: ${choice}`)];
        return repair(general ? `Change ${name(general)} to ${choice}` : `Add ${choice}`, edits);
    });
});

/** A name that only an ontology further away gives cannot be written, and an individual without one has nothing to write. */
const isWritable = (name: string) => !name.includes('::') && !isNameless(name);

/** The declaration of an individual with this name at a place, and whether it declares no other one. */
function individualAt(page: Page, at: Location): { node: ast.Individual; name: CstNode; isOnly: boolean } | undefined {
    const offset = page.offset(at);
    for (const node of page.nodes) if (ast.isIndividual(node)) {
        const name = node.names.length ? findNodesForProperty(node.$cstNode, 'names').find(n => n.offset === offset) : findNodeForKeyword(node.$cstNode, 'individual');
        if (name?.offset === offset) return { node, name, isOnly: node.names.length < 2 };
    }
    return undefined;
}

/** The individual exists, or is something that does not cease to. */
export const withoutFormer = (at: Location): Remedy => onPage(at, page => {
    const { node } = individualAt(page, at) ?? {}, word = node && findNodeForKeyword(node.$cstNode, 'former'), next = node && findNodeForKeyword(node.$cstNode, 'individual');
    return word && next ? [repair('Leave out "former"', [page.edit(word.offset, next.offset, '')])] : [];
});

function entry(page: Page, { $cstNode }: AstNode): Edit {
    const { offset, end } = $cstNode!, { start } = $cstNode!.range;
    return page.withoutEntry({ source: page.source, line: start.line + 1, column: start.character + 1 }, end - offset);
}

/** An individual of a state loses one of the types that exclude each other. */
export const declassified = (at: Location, excluding: readonly string[], { key, above }: Types): Remedy => onPage(at, page => {
    const { node, isOnly } = individualAt(page, at) ?? {};
    if (!node || !isOnly || at.source !== 'state') return [];
    const types = node.types.map(t => ({ type: t, all: above(key(t.segments.join('.'))) }));
    return types.flatMap(({ type, all }) => {
        const [own, ...several] = excluding.filter(t => all.has(t));
        // Another of its types can lead to the same one.
        const isLeft = own && types.some(t => t.type !== type && t.all.has(own));
        return own && !several.length && !isLeft && types.length > 1 ? [repair(`Remove ${type.segments.join('.')}`, [entry(page, type)])] : [];
    });
});

/** The statement of a document that something is in. */
function outermost(page: Page, at: Location): AstNode | undefined {
    const offset = page.offset(at);
    return [...page.nodes].find(({ $container: outer, $cstNode: cst }) => (ast.isStateDescription(outer) || ast.isAxiomatization(outer)) &&
        cst!.offset <= offset && offset < cst!.end);
}

/** A statement on a line of its own, before the one that needs it. */
function preceded(page: Page, at: Location, title: string, text: string): Repair[] {
    const statement = outermost(page, at);
    if (!statement) return [];
    const { offset } = statement.$cstNode!, indent = /[ \t]*$/.exec(page.text.slice(0, offset))![0];
    return [repair(title, [page.edit(offset, offset, `${text}\n${indent}`)])];
}

/** Declare an individual that a fact names, before the statement with the fact. */
export const declared = (at: Location, name: string, type: string): Remedy => onPage(at, page => isName(name) && isWritable(type)
    ? preceded(page, at, `Declare ${name} as an instance of ${type}`, `individual ${name}: ${type}`) : []);

/** Say that something has a type, before a fact that relies on it. */
export const claimed = (at: Location, name: string, type: string): Remedy => onPage(at, page => isWritable(name) && isWritable(type)
    ? preceded(page, at, `Add "${type}(${name})"`, `${type}(${name})`) : []);

/** These facts in place of the statement that something is in. */
export const asserted = (at: Location, facts: readonly string[]): Remedy => onPage(at, page => {
    const statement = outermost(page, at);
    if (!ast.isValueFact(statement) && !ast.isMemberFact(statement) || !facts.every(isWritable)) return [];
    const { offset, end } = statement.$cstNode!, indent = /[ \t]*$/.exec(page.text.slice(0, offset))![0];
    return [repair(`Write ${facts.slice(0, 2).map(f => `"${f}"`).join(', ')}${facts.length > 2 ? ', …' : ''}`, [page.edit(offset, end, facts.join('\n' + indent))])];
});

/** A fact that reads as the formula of a test. */
export const prefixed = (at: Location, words: string): Remedy => onPage(at, page => {
    const statement = outermost(page, at);
    if (!ast.isValueFact(statement) && !ast.isMemberFact(statement)) return [];
    const { offset, text } = statement.$cstNode!;
    return [repair(`Write "${words}${text.replace(/\s+/g, ' ')}"`, [page.edit(offset, offset, words)])];
});

/** An individual that has to be a type. The header of a type has no body, so what it has comes after it. */
export const asType = (at: Location, name: string, stereotype: string, general: string): Remedy => onPage(at, page => {
    const node = outermost(page, at);
    if (at.source !== 'state' || !ast.isIndividual(node) || node.names.join() !== name || node.types.length !== 1 || !node.facts.every(f => ast.isValueFact(f) && f.slot.segments.length === 1)) return [];
    const { offset, end } = node.$cstNode!, indent = /[ \t]*$/.exec(page.text.slice(0, offset))![0], header = `${stereotype} ${name} (: ${node.types[0].segments.join('.')}) specializes ${general}`;
    return [repair(`Write "${header}"`, [page.edit(offset, end, [header, ...node.facts.map(f => `${name}.${f.$cstNode!.text}`)].join('\n' + indent))])];
});

/** A fact about a type that was meant for each of its instances. */
export const contextual = (at: Location, owner: string): Remedy => onPage(at, page => {
    const fact = outermost(page, at);
    return ast.isValueFact(fact) && isWritable(owner) ? [moved(page, fact, fact.slot)] : [];
});

/** For `definition: Cake.share = weight / 3`. */
export const inContext = (at: Location, node: ast.Definition): Remedy => onPage(at, page => [moved(page, node, node.head.predicate)]);

function moved(page: Page, statement: AstNode, target: ast.DottedName): Repair | undefined {
    const { offset, end } = statement.$cstNode!, from = target.$cstNode!.offset;
    const found = contextFor(page.text, page.tokens.filter(t => t.offset >= from && t.offset < end));
    return found && repair(found.title, [page.edit(offset, end, found.text)]);
}

/** `Cake.share = weight / 3`, given by its tokens, as a definition within the context of the type. */
export function contextFor(text: string, tokens: readonly Token[]): { title: string; text: string } | undefined {
    const word = (j: number) => tokens[j]?.text ?? '';
    let last = 0;
    while (word(last + 1) === '.') last += 2;
    if (!last || word(last + 1) !== '=' || tokens.length < last + 3) return undefined;
    const type = tokens.slice(0, last - 1).map(t => t.text), owner = type.join(''), member = word(last), final = tokens.at(-1)!;
    let value = '', from = tokens[last + 2].offset;
    for (let j = last + 2; j < tokens.length; j++) {
        // Within the context, its members need no type in front of them.
        const step = j + type.length + 1;
        if (word(j - 1) === '.' || word(step - 1) !== '.' || navigation.includes(word(step)) || type.some((part, k) => part !== word(j + k))) continue;
        value += text.slice(from, tokens[j].offset);
        from = tokens[step].offset;
    }
    return { title: `Write "context ${owner} { definition: ${member} = … }"`,
        text: `context ${owner} {\n    definition: ${member} = ${value + text.slice(from, final.offset + final.text.length)}\n}` };
}

/** Keep a state as a known example of what it violates or refutes. A title has no room for a long list. */
export const expected = (...entries: string[]): Remedy => pages => {
    const page = pages.get('state'), last = page?.tokens.filter(t => t.text).at(-1);
    if (!page || last?.text !== '}') return [];
    const line = `expect violation of ${entries.join(', ')}`, isAlone = /(^|[\r\n])[ \t]*$/.test(page.text.slice(0, last.offset));
    const title = entries.length > 2 ? `Write "expect violation of …" with all ${entries.length} that this state violates` : line.includes('"') ? `Write ${line}` : `Write "${line}"`;
    return [repair(title, [page.edit(last.offset, last.offset, isAlone ? `    ${line}\n` : ` ${line} `)])];
};

/** A fact that gives all values of an attribute or an end gets those that other facts add. */
export const completed = (at: Location, values: readonly string[]): Remedy => onPage(at, page => {
    const fact = page.find(at, ast.isValueFact), first = fact?.values[0]?.$cstNode;
    if (!fact || !first) return [];
    const from = (fact.enumerated ? findNodeForKeyword(fact.$cstNode, '{')! : first).offset;
    const given = fact.values.map(textOf), text = `{${[...given, ...values.filter(v => !given.includes(v))].join(', ')}}`;
    return [repair(`Write "${textOf(fact.slot)} = ${text}"`, [page.edit(from, fact.$cstNode!.end, text)])];
});

/**
 * An individual that the axioms or another state declare is not declared again. What is
 * said of it here becomes separate facts.
 */
export const separateFacts = (at: Location, title: string): Remedy => onPage(at, page => {
    const found = individualAt(page, at);
    if (!found) return [];
    const { node, name: { text: name }, isOnly } = found, statement = outermost(page, at)!.$cstNode!, { offset, end } = node.$cstNode!, indent = /[ \t]*$/.exec(page.text.slice(0, statement.offset))![0];
    const facts = node.facts.map(fact => {
        const { offset: from, end: to } = fact.$cstNode!, slot = (fact as ast.ValueFact).slot.$cstNode!.offset;
        return page.text.slice(from, slot) + name + '.' + page.text.slice(slot, to);
    });
    const lines = [...node.types.map(t => `${textOf(t)}(${name})`), ...facts], isPlaced = offset !== statement.offset;
    const before = lines.map(line => `${line}\n${indent}`).join('');
    return [repair(title, isOnly && !isPlaced ? [lines.length ? page.edit(offset, end, lines.join('\n' + indent)) : page.without(node)]
        : [page.edit(statement.offset, statement.offset, before), isOnly ? page.edit(offset, end, name) : page.withoutEntry(at, name.length)])];
});
