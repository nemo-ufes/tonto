import { AstUtils, GrammarUtils, type AstNode } from 'langium';
import * as ast from '../generated-axioms/ast.js';
import type { PropositionNode } from '../state/convert.js';
import { and, keyOf, not, or, some, type Formula } from '../state/logic.js';
import { comments } from '../state/parse.js';
import { References } from '../state/references.js';
import type { Page } from '../state/repairs.js';
import { connectives, navigation, quantifiers, type Edit } from '../state/syntax.js';
import type { Axiom, Theory } from '../state/theory.js';
import { pathOf } from '../utils/paths.js';

export type Statement = PropositionNode;
/** A part of a document in other words. */
export interface Change { from: number; to: number; text: string }
/** A statement with the comments that belong to it. */
export interface Block { from: number; to: number; comments: string[]; trailing: string; isOnLines: boolean; indent: number }
/** How a statement reads in the other place, where that is, and what a state writes for it then, given what comes last in that. */
export interface Moved { title: string; text: string; place(block: Block): Edit[]; named(parts: string[], isOwn: boolean, last: string): string[] }

/** A name with its qualifiers, if an expression is nothing else. */
function dotted(node: ast.Expression): string | undefined {
    if (ast.isNameReference(node)) return node.closure ? undefined : node.name;
    const before = ast.isNavigation(node) && !node.closure ? dotted(node.receiver) : undefined;
    return before && `${before}.${(node as ast.Navigation).member}`;
}

/** The type that a formula speaks of the instances of: `all c: Customer | …`. */
export function domainOf({ formula }: Statement): { formula: ast.QuantifiedFormula; domain: ast.Domain; type: string } | undefined {
    if (!ast.isQuantifiedFormula(formula) || !['all', 'no'].includes(formula.quantifier)) return undefined;
    const [domain] = formula.domains, type = domain.sign === ':' ? dotted(domain.values) : undefined;
    return type === undefined ? undefined : { formula, domain, type };
}

/** What breaks an axiom. It is the same whether the axiom says that all satisfy something or that none breaks it. */
export function exceptions(f: Formula): Formula {
    if (f.op === 'all') return some(f.variable, and(plain(f.args[0]), exceptions(f.args[1])));
    if (f.op === 'and') return or(...f.args.map(exceptions));
    if (f.op === 'or') return and(...f.args.map(exceptions));
    return f.op === 'not' ? plain(f.arg) : not(plain(f));
}

/** The same formula, which denies no more than it has to: `no c: Customer | c.a != c.b` says that `c.a = c.b` for all of them. */
function plain(f: Formula): Formula {
    if (f.op === 'not') return exceptions(f.arg);
    if (f.op === 'some') return some(f.variable, plain(f.body));
    return f.op === 'and' ? and(...f.args.map(plain)) : f.op === 'or' ? or(...f.args.map(plain)) : f;
}

export const exceptionsTo = ({ variables, domain, condition }: Axiom): Formula => variables.reduceRight((f, v) => some(v, f), and(plain(domain), exceptions(condition)));
export const statementsOf = ({ checks, conjectures, independences }: Theory) => [...checks.filter(c => c.code === 'invariant-violated'), ...conjectures, ...independences];
/** What each statement says, whatever its author called the variables. */
export const meaningsOf = (theory: Theory) => statementsOf(theory).map(axiom => `${axiom.code} ${keyOf(exceptionsTo(axiom))}`).sort();

export function blockOf({ text }: Page, { $cstNode }: Statement): Block {
    const { offset, end } = $cstNode!, start = text.lastIndexOf('\n', offset - 1) + 1, isFirst = !text.slice(start, offset).trim();
    const [trailing] = /^[ \t]*\/\/[^\r\n]*/.exec(text.slice(end)) ?? [''], to = end + trailing.length;
    let from = isFirst ? start : offset;
    const said: string[] = [];
    while (isFirst && from) {
        const above = text.lastIndexOf('\n', from - 2) + 1, line = text.slice(above, from).trim();
        if (!line.startsWith('//')) break;
        said.unshift(line);
        from = above;
    }
    return { from, to, comments: said, trailing, isOnLines: isFirst && /^[ \t]*(\r?\n|$)/.test(text.slice(to)), indent: isFirst ? offset - start : 0 };
}

/** The same statement in other words, with the comments that it has. */
export const reworded = (block: Block, text: string): Block => ({ ...block, comments: [...block.comments, ...text.split(/\r?\n/).map((line, i) => i ? line : `${line}${block.trailing}`)] });

/** The lines of a statement, as far to the right as its place takes. */
function laidOut({ comments: lines, indent }: Block, by: number): string {
    return lines.map(line => {
        const own = /^[ \t]*/.exec(line)![0].length;
        return line.trim() && ' '.repeat(Math.max(by, own ? own + by - indent : by)) + line.trim();
    }).join('\n');
}

/** Take out a statement, with a blank line that then separates nothing. */
function cut(page: Page, { from, to, isOnLines }: Block): Edit {
    const { text } = page;
    if (!isOnLines) return page.edit(from - /[ \t]*$/.exec(text.slice(0, from))![0].length, to, '');
    const stop = to + /^[ \t]*(\r?\n)?/.exec(text.slice(to))![0].length, before = text.slice(0, from), after = text.slice(stop);
    const [blankAfter] = /^([ \t]*\r?\n)+/.exec(after) ?? [''], [blankBefore] = /(?<=^|\n)([ \t]*\r?\n)+$/.exec(before) ?? [''];
    if (blankAfter && (blankBefore || /(\{[ \t]*\r?\n|^)$/.test(before))) return page.edit(from, stop + blankAfter.length, '');
    return page.edit(from - (/^[ \t]*(\}|$)/.test(after) ? blankBefore.length : 0), stop, '');
}

/** A part of a text with these changes. Of two at the same place, the first comes first. */
export function worded(text: string, from: number, to: number, changes: readonly Change[]): string {
    let written = '', at = from;
    for (const change of changes.filter(c => from <= c.from && c.to <= to).sort((a, b) => a.from - b.from)) {
        written += text.slice(at, change.from) + change.text;
        at = change.to;
    }
    return written + text.slice(at, to);
}

export class Mover {
    private constructor(private readonly theory: Theory, private readonly page: Page, private readonly node: Statement, private readonly label: string, private readonly axiom: Axiom, private readonly owner: string, private readonly lets: ReadonlySet<string>) {}

    static of(theory: Theory, page: Page, node: Statement): Mover | undefined {
        const [label] = [...theory.documents].find(([, { file }]) => pathOf(file) === pathOf(page.source)) ?? [], { invariants, conjectures, independences } = theory.schema, own = node.$cstNode!.offset;
        const isHere = ({ at }: Pick<Axiom, 'at'>) => at.source === label && page.offset(at) === own, axiom = statementsOf(theory).find(isHere), definition = [...invariants, ...conjectures, ...independences].find(isHere);
        if (label === undefined || !axiom || !definition) return undefined;
        // Outside of a context, the type is that of the first variable.
        const { helpers, owner = domainOf(node)?.type } = definition;
        return owner === undefined || !theory.schema.lineage.has(owner) ? undefined : new Mover(theory, page, node, label, axiom, owner, new Set([...helpers?.document ?? [], ...helpers?.block?.auxiliaries ?? []].map(a => a.name)));
    }

    /** The texts to try, the plainest first. */
    ways(): Moved[] {
        const { $container: context } = this.node;
        return ast.isContext(context) ? [this.outside(context)] : [true, false].map(isPlain => this.inside(isPlain));
    }

    /** Whether a name by itself means a member of the instance that a context is about. */
    private isMember(name: string): boolean {
        const { schema } = this.theory, { label: source } = this;
        return schema.isMember({ source }, schema.lineage.get(this.owner) ?? new Set(), name);
    }

    /** Whether a name by itself means something else, or could be taken to, as that of a literal. */
    private isDeclared(name: string): boolean {
        const { theory: { schema }, axiom: { at } } = this;
        return this.lets.has(name) || schema.isNamespace(at, name) || schema.declared(at, name) !== undefined || [...schema.enumerations.values()].some(literals => literals.includes(name));
    }

    private worded(from: number, to: number, changes: Change[]): string { return worded(this.page.text, from, to, changes); }

    private outside(context: ast.Context): Moved {
        const { page, node } = this, { formula } = node, type = context.type.segments.join('.'), variable = this.variable(type.split('.').at(-1)!);
        const changes = [...AstUtils.streamAst(formula)].flatMap((n): Change[] => {
            const { offset } = n.$cstNode!;
            if (ast.isSelfReference(n)) return [{ from: offset, to: offset + 'self'.length, text: variable }];
            return ast.isNameReference(n) && !['callee', 'datatype'].includes(n.$containerProperty!) && !navigation.includes(n.name) && !isBound(n, n.name) && !this.lets.has(n.name) && this.isMember(n.name)
                ? [{ from: offset, to: offset, text: `${variable}.` }] : [];
        });
        const { offset, end } = node.$cstNode!, { offset: start } = formula.$cstNode!, isJoined = ast.isQuantifiedFormula(formula) && ['all', 'no'].includes(formula.quantifier), head = isJoined ? start + formula.quantifier.length : start;
        const text = this.worded(offset, end, [{ from: head, to: head, text: isJoined ? ` ${variable}: ${type},` : `all ${variable}: ${type} | ` }, ...changes]);
        return {
            title: 'Write this at document level', text,
            // The class goes, and the qualifier of an import stays.
            named: (parts, isOwn, last) => parts.length < 2 || isOwn ? [last] : [parts[0], last],
            place: block => {
                const { offset: from, end: to } = context.$cstNode!, indent = from - page.text.lastIndexOf('\n', from - 1) - 1;
                const others = comments(page.text).filter(c => c.offset >= from && c.offset < to && !(c.offset >= block.from && c.offset < block.to));
                if (context.items.length === 1 && !others.some(c => c.text.trim())) return [page.edit(from, to, laidOut(block, indent).trimStart())];
                const line = to + /^[ \t]*(\/\/[^\r\n]*)?/.exec(page.text.slice(to))![0].length;
                return [cut(page, block), page.edit(line, line, `\n\n${laidOut(block, indent)}`)];
            }
        };
    }

    private inside(isPlain: boolean): Moved {
        const { page, node } = this, { formula, domain, type } = domainOf(node)!, [{ name: variable }, second] = domain.variables;
        const changes = [...AstUtils.streamAst(formula)].flatMap((n): Change[] => {
            if (!ast.isNameReference(n) || n.name !== variable) return [];
            const { offset, end } = n.$cstNode!, path = n.$container;
            const isBare = isPlain && ast.isNavigation(path) && n.$containerProperty === 'receiver' && isWord(path.member) && this.isMember(path.member) && !this.isDeclared(path.member) && !isBound(path, path.member);
            return [{ from: offset, to: isBare ? GrammarUtils.findNodeForProperty(path.$cstNode, 'member')!.offset : end, text: isBare ? '' : 'self' }];
        });
        const { offset, end } = node.$cstNode!, start = formula.$cstNode!.offset, head = page.text.slice(offset, start), next = second ?? formula.domains[1];
        const without = next && { from: (second ? domain.variables[0] : domain).$cstNode!.offset, to: next.$cstNode!.offset, text: '' };
        const bar = GrammarUtils.findNodeForKeyword(formula.$cstNode, '|')!.end, body = (extra: Change[] = []) => this.worded(bar, end, [...extra, ...changes]).trimStart();
        return {
            title: `Write this in the context of "${type}"`,
            text: head + (without ? this.worded(start, end, [...changes, without]) : body(formula.quantifier === 'no' ? denied(formula.body) : [])),
            named: (parts, _, last) => [...parts.slice(0, -1), ...this.isShared(last) ? type.split('.') : [], last],
            place: block => {
                const contexts = [...page.nodes].filter(ast.isContext).filter(c => c.type.segments.join('.') === type), context = contexts.filter(c => c.$cstNode!.offset < offset).at(-1) ?? contexts[0];
                if (context) return [cut(page, block), ...added(page, context, block)];
                const by = block.isOnLines ? block.indent : 0, margin = ' '.repeat(by);
                return [page.edit(block.from, block.to, `${block.isOnLines ? margin : ''}context ${type} {\n${laidOut(block, by + 4)}\n${margin}}`)];
            }
        };
    }

    /** Whether something else has the name, so that a state has to say which of them it means. */
    private isShared(last: string): boolean {
        const { schema } = this.theory, { name } = this.node;
        return name ? [...schema.invariants, ...schema.conjectures].filter(d => !d.unnamed && d.name === name).length > 1 : References.of(schema).reading(last.slice(1, -1)).length > 0;
    }

    /** `c` for a Customer, unless something here has that name. */
    private variable(type: string): string {
        const { offset, end } = this.node.$cstNode!, words = new Set(this.page.tokens.filter(t => t.offset >= offset && t.offset < end).map(t => t.text)), letter = type[0].toLowerCase();
        const isFree = (name: string) => isWord(name) && !words.has(name) && !this.isDeclared(name);
        return [letter, letter + type.slice(1)].find(isFree) ?? Array.from({ length: words.size + 9 }, (_, i) => `${letter}${i + 1}`).find(isFree)!;
    }
}

/** Whether a path can begin with a name. */
const isWord = (name: string) => ![...connectives, ...quantifiers, ...navigation, 'in', 'subsets', 'disjoint', 'self', 'true', 'false'].includes(name);

/** Whether a variable or a local `let` has this name where a node stands. */
function isBound(node: AstNode, name: string): boolean {
    for (let inner = node, outer = node.$container; outer; [inner, outer] = [outer, outer.$container]) {
        const domains = ast.isQuantifiedFormula(outer) ? inner.$containerProperty === 'body' ? outer.domains : outer.domains.slice(0, inner.$containerIndex)
            : ast.isComprehension(outer) && inner.$containerProperty === 'condition' ? [outer.domain] : [];
        if (domains.some(d => d.variables.some(v => v.name === name))) return true;
        if (ast.isLocalAuxiliary(outer) && inner.$containerProperty === 'body' && outer.auxiliary.name === name) return true;
        if (ast.isAuxiliary(outer) && outer.parameters.some(p => p.name === name)) return true;
    }
    return false;
}

/** The opposite of a formula, in the words that are closest to it. */
export function denied(body: ast.Expression): Change[] {
    const { offset, end } = body.$cstNode!, insert = (at: number, text: string): Change => ({ from: at, to: at, text });
    if (ast.isNegation(body)) return [{ from: offset, to: body.operand.$cstNode!.offset, text: '' }];
    const opposite = ast.isSetTest(body) || ast.isQuantifiedFormula(body) ? { some: 'no', no: 'some' }[body.quantifier] : undefined;
    if (opposite) return [{ from: offset, to: offset + (body as ast.SetTest).quantifier.length, text: opposite }];
    return ast.isBinaryExpression(body) || ast.isDefaultedValue(body) || ast.isQuantifiedFormula(body) || ast.isLocalAuxiliary(body) ? [insert(offset, 'not ('), insert(end, ')')] : [insert(offset, 'not ')];
}

/** A statement as the last one of a context, which gets a line for each if it had only one. */
function added(page: Page, { $cstNode, items }: ast.Context, block: Block): Edit[] {
    const { text } = page, { offset, end } = $cstNode!, start = text.lastIndexOf('\n', offset - 1) + 1, indent = offset - start, close = end - 1, line = text.lastIndexOf('\n', close) + 1;
    const said = laidOut(block, items.length && items[0].$cstNode!.range.start.line > $cstNode!.range.start.line ? items[0].$cstNode!.range.start.character : indent + 4);
    if (line > offset && !text.slice(line, close).trim()) return [page.edit(line, line, `${said}\n`)];
    const from = close - /\s*$/.exec(text.slice(0, close))![0].length, [first] = items, open = GrammarUtils.findNodeForKeyword($cstNode, '{')!.end;
    const isOneLine = first && !text.slice(open, first.$cstNode!.offset).includes('\n');
    return [...isOneLine ? [page.edit(open, first.$cstNode!.offset, `\n${' '.repeat(indent + 4)}`)] : [], page.edit(from, close, `\n${said}\n${' '.repeat(indent)}`)];
}
