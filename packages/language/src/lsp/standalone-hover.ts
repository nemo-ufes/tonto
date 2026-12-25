import type { LangiumSharedServices } from 'langium/lsp';
import type { Hover } from 'vscode-languageserver';
import { AXIOM_CASES } from '../cli/axiom-rules.js';
import { parseDocLines } from '../documentation/doc-comment.js';
import { isAttribute, isEnumLiteral, isRelationEndMetaAttributes, type Cardinality } from '../generated/ast.js';
import type { AxiomDocument } from '../state/evaluate.js';
import type { Inferred, Insight } from '../state/insight.js';
import type { Place } from '../state/names.js';
import { tokenize, type Token } from '../state/parse.js';
import { statements, type Statement } from '../state/recovery.js';
import { getEndCardinality } from '../utils/relations.js';
import { formatBounds } from '../validation/cardinality-checks.js';
import { writeMultiplicity } from '../validation/derivation-checks.js';
import { Declarations, isStructural, key, kindOf, nameAt, namesakes, readings, saved, tokenAt, type Reading, type StandaloneName } from './standalone-names.js';
import { structuralSymbol, type StandaloneMeaning } from './standalone.js';
import { explained } from './standalone-words.js';
import { relationSignature, type TontoHoverProvider } from './tonto-hover-provider.js';

const formatOf = (source: string) => source.endsWith('.state') ? 'state' : 'axioms';
const code = (text: string, language = 'tonto') => '```' + language + '\n' + text + '\n```';
const quoted = (text: string) => '`' + text + '`';
const shortened = (text: string, limit = 160) => text.length > limit ? text.slice(0, limit).trimEnd() + ' …' : text;
const isMany = ({ bounds }: Inferred) => !!bounds && bounds.upper > 1;

/** The token that the cursor is on or, at a boundary, the one that begins there. */
function pointed(tokens: readonly Token[], { line, character }: { line: number; character: number }): number {
    const touches = ({ line: l, column, text }: Token, end: number) => !!text && l === line + 1 && column - 1 <= character && character < column - 1 + text.length + end;
    const within = tokens.findIndex(t => touches(t, 0));
    return within >= 0 ? within : tokens.findIndex(t => touches(t, 1));
}

/** The statement that a place belongs to, with its tokens. */
function statementOf(document: AxiomDocument, at: Place): { tokens: Token[]; statement: Statement } | undefined {
    const { tokens, index } = tokenAt(document, at);
    const statement = statements(formatOf(document.source), tokens.slice(0, -1)).found.find(s => s.from <= index && index < s.to);
    return statement && { tokens, statement };
}

/** Some tokens as they are written, without the indentation that they share and the lines that nobody would read here. */
function written({ text }: AxiomDocument, tokens: readonly Token[], from: number, to: number): string {
    const last = tokens[to - 1], lines = text.slice(tokens[from].offset, last.offset + last.text.length).split(/\r?\n/);
    const indent = new RegExp(`^[ \\t]{0,${tokens[from].column - 1}}`), shown = lines.map((line, i) => i ? line.replace(indent, '') : line);
    return shown.length > 10 ? [...shown.slice(0, 9), '…'].join('\n') : shown.join('\n');
}

/** The `///` lines right above a statement. */
function documented({ text }: AxiomDocument, { line }: Token): string | undefined {
    const lines = text.split(/\r?\n/), found: { text: string; line: number }[] = [];
    for (let i = line - 2; lines[i]?.trim().startsWith('///'); i--) found.unshift({ text: lines[i].trim().slice(3).replace(/^ /, ''), line: i });
    return found.length ? parseDocLines(found).text : undefined;
}

const languageOf = (source: string) => 'tonto-' + formatOf(source);
const fileOf = (source: string) => decodeURIComponent(source.slice(source.lastIndexOf('/') + 1));
/** For a link, which a parenthesis in the location would end early. */
const locationOf = ({ source, line }: Place) => `${source.replace(/\(/g, '%28').replace(/\)/g, '%29')}#L${line}`;
const linked = (at: Place) => `[${fileOf(at.source)}:${at.line}](${locationOf(at)})`;
const multiplicityOf = (cardinality?: Cardinality) => cardinality ? formatBounds(cardinality) : '[1]';

/** Writes what is known of one place of a document of axioms or of a state. */
class Card {
    private readonly insight?: Insight;

    constructor(private readonly declarations: Declarations, private readonly request: StandaloneName, private readonly document: AxiomDocument,
        private readonly tokens: Token[], private readonly index: number, private readonly reading: Reading | undefined) {
        this.insight = reading?.insight;
    }

    private documentOf(source: string): AxiomDocument | undefined {
        return this.request.documents.find(d => d.source === source) ?? saved(source);
    }

    private inferredAt(at: Place): Inferred | undefined {
        return this.insight?.inferred.find(i => key(i) === key(at));
    }

    sections(): string[] {
        const { tokens, index, request, reading } = this, token = tokens[index], here = { ...token, source: request.uri };
        const name = reading && nameAt([reading], request.uri, request.position), inferred = this.inferredAt(here);
        // With an error in the statement or in the ontology, a name can mean whatever has it.
        if (!name && !inferred && !explained(tokens, index, formatOf(request.uri), inferred) && !this.rule(token).length) return this.namesakes();
        const targets = name?.targets ?? [], [local] = targets.filter(t => !isStructural(t)), localKind = local && this.kindAt(local);
        const own = targets.flatMap(t => isStructural(t) ? this.declared(t) : this.stated(t));
        // What a type is matters more than that its name denotes it.
        const isShown = inferred && !inferred.isType && inferred.type !== 'nothing' && !['invariant', 'axioms', 'state'].includes(localKind ?? '');
        const signature = isShown ? this.signature(inferred, token, local) : undefined, said = explained(tokens, index, formatOf(request.uri), inferred);
        const summary = [...signature ? [code(signature)] : [], ...localKind === 'variable' ? this.binding(local, inferred) : token.text === 'self' ? this.about(inferred) : said ? [said] : [],
            ...isShown ? this.notes(inferred, token, localKind) : []];
        return [...summary, ...this.rule(token), ...own.length && summary.length ? ['---'] : [], ...own, ...targets.flatMap(t => this.classified(t)), ...this.axiomsOn(targets)];
    }

    private namesakes(): string[] {
        const found = namesakes(this.declarations.shared, this.request).slice(0, 4).map(symbol => {
            const { uri, line, character } = symbol.location!, at = { source: uri, line: line + 1, column: character + 1 };
            const card = isStructural(at) ? this.declared(at, symbol) : this.stated(at);
            return card.length ? card : [code(symbol.detail)];
        });
        return found.flatMap((card, i) => i ? ['---', ...card] : card);
    }

    /** What it is, of which type, and how many values there can be, whatever the state. */
    private signature({ path, type, bounds }: Inferred, token: Token, local?: Place): string | undefined {
        const kind = token.text === 'self' ? 'variable' : local && this.kindAt(local), isApplied = this.tokens[this.index - 1]?.text !== '[';
        const label = kind === 'let' && isApplied ? token.text + this.parameters(local!) : kind ? token.text : path;
        // A bracket holds the condition that selects, and the path to it tells what is left.
        const name = isApplied ? label : path;
        if (!type) return kind === 'let' ? `${name}: formula` : undefined;
        return `${name ? `${name}: ` : ''}${type}${kind === 'variable' || !bounds ? '' : ' ' + writeMultiplicity(bounds)}`;
    }

    /** `(p: Person)`, as the `let` at a place declares it. */
    private parameters(at: Place): string {
        const document = this.documentOf(at.source), { tokens, index } = document ? tokenAt(document, at) : { tokens: [], index: -1 };
        return document && tokens[index + 1]?.text === '(' ? written(document, tokens, index + 1, tokens.findIndex((t, i) => i > index && t.text === ')') + 1).replace(/\s+/g, ' ') : '';
    }

    /** Why there may be no value or, against its multiplicity, always is one, and what a state gives. */
    private notes(inferred: Inferred, token: Token, localKind?: string): string[] {
        const { type, lack, given, instances, value } = inferred, result: string[] = [], isVariable = localKind === 'variable' || token.text === 'self';
        if (lack) result.push(/ may /.test(lack) ? `${lack[0].toUpperCase()}${lack.slice(1)}.` : `May be ${isMany(inferred) ? 'empty' : 'absent'}, because ${lack}.`);
        if (given && !isVariable) result.push(`Always has a value here, because ${given}.`);
        if (instances) result.push(`Its instances are of type ${quoted(instances)}.`);
        if (value !== undefined && !isVariable && !this.isLiteral(token)) result.push(type ? `In this state: ${quoted(shortened(value))}` : `${value === 'true' ? 'True' : 'False'} in this state.`);
        return result;
    }

    private isLiteral({ text }: Token): boolean {
        return /^["\d]/.test(text) || ['true', 'false'].includes(text);
    }

    /** What binds a variable or a `let` within a formula, up to the bar or the sign that ends its declaration. */
    private boundBy({ tokens, index }: { tokens: Token[]; index: number }, isLet = false): string {
        let depth = 0, from = index - 1;
        for (; from > 0; from--) {
            const { text } = tokens[from];
            if (['all', 'some', 'no', 'one', 'let', '{'].includes(text) && !depth) break;
            // A parameter and a participant belong to the name before the parenthesis.
            if (text === '(' && !depth) {
                while (from > 0 && (tokens[from - 1].text === '.' || tokens[from].text === '.' || tokens[from].text === '(')) from--;
                if (tokens[from - 1]?.text === 'let') from--;
                break;
            }
            if ([')', '}', ']'].includes(text)) depth++;
            if (['(', '{', '['].includes(text)) depth--;
        }
        if (tokens[from].text === '{') from++;
        depth = 0;
        const to = tokens.findIndex(({ text }, i) => {
            if (i < from) return false;
            if (['(', '{', '['].includes(text)) depth++;
            if ([')', '}', ']'].includes(text)) depth--;
            return depth < 0 || !depth && (['|', ''].includes(text) || !isLet && ['=', 'iff'].includes(text));
        });
        return written(this.document, tokens, from, to < 0 ? tokens.length - 1 : to).replace(/\s+/g, ' ');
    }

    /** Where a variable comes from, and what a test has made of it since. */
    private binding(at: Place, inferred: Inferred | undefined): string[] {
        const text = shortened(this.boundBy(tokenAt(this.document, at)));
        const first = this.inferredAt({ ...at, source: this.document.source });
        const narrowed = first?.type && inferred?.type && first.type !== inferred.type ? ` There it is of type ${quoted(first.type)}, and a test narrows that here.` : '';
        return [`Bound by ${quoted(text)}${at.line === this.tokens[this.index].line ? '' : ` in line ${at.line}`}.${narrowed}`];
    }

    /** What `self` is depends on the axiom around it. */
    private about(inferred: Inferred | undefined): string[] {
        if (inferred?.candidate) return [`Whatever could be an instance of ${quoted(inferred.candidate)}. It is one if the condition holds, so what every ${quoted(inferred.candidate)} has is not known of it yet.`];
        if (!inferred?.type) return [];
        const { tokens, index } = this, found = statements(formatOf(this.request.uri), tokens.slice(0, -1)).found;
        const block = found.find(b => tokens[b.from].text === 'context' && b.from < index && index < b.end);
        const type = block ? tokens.slice(block.from + 1, block.to).filter(t => t.text !== '{').map(t => t.text).join('') : inferred.type;
        return [`Stands for each instance of ${quoted(type)}.${type === inferred.type ? '' : ' A test narrows its type here.'}`];
    }

    /** What the ontology declares, as its own editor shows it. An attribute or an end comes with its owner and both ends. */
    private declared(at: Place, known?: StandaloneMeaning): string[] {
        const node = this.declarations.node(at), symbol = known ?? (node && this.reading && structuralSymbol(this.reading.model, node));
        if (!node || !symbol) return [];
        const documentation = this.declarations.services.documentation.DocumentationProvider.getDocumentation(node);
        if (isAttribute(node)) {
            const flags = [node.isOrdered && 'ordered ', node.isConst && 'const ', node.isAddOnly && 'addOnly '].filter(Boolean).join('');
            const [owner, type] = symbol.detail.split(': ');
            return [code(`${node.stereotypes.map(s => `@${s} `).join('')}${owner}: ${flags}${type} ${multiplicityOf(node.cardinality)}`), ...documentation ? [documentation] : []];
        }
        if (isRelationEndMetaAttributes(node)) {
            const relation = node.$container, about = this.declarations.services.documentation.DocumentationProvider.getDocumentation(relation);
            const derived = relation.derivedFrom.map(r => quoted(r.$refText)).join(', ');
            const end = `${symbol.detail.replace(' → ', ': ')} ${multiplicityOf(getEndCardinality(node))}`;
            return [code(`${end}\n${relationSignature(relation)}`), ...derived ? [`*derived from* ${derived}`] : [], ...documentation ?? about ? [documentation ?? about!] : []];
        }
        if (isEnumLiteral(node)) {
            return [code(symbol.detail), `*literals of* ${quoted(node.$container.name)}: ${node.$container.literals.map(l => quoted(l.name)).join(', ')}`, ...documentation ? [documentation] : []];
        }
        return [(this.declarations.services.lsp.HoverProvider as TontoHoverProvider).card(node) ?? code(symbol.detail)];
    }

    /** A statement of the axioms or of a state that declares something. For a variable, its binding says enough. */
    private stated(at: Place): string[] {
        const document = this.documentOf(at.source), found = document && statementOf(document, at);
        if (!document || !found || this.kindAt(at) === 'variable') return [];
        const { tokens, statement: { from, to, end } } = found, { index } = tokenAt(document, at);
        // A `let` within a formula is part of the statement around it.
        if (this.kindAt(at) === 'let' && from !== index - 1) return [code(this.boundBy({ tokens, index }, true), languageOf(at.source))];
        const isBlock = tokens[from].text === 'individual', documentation = documented(document, tokens[from]);
        const place = at.source === this.request.uri ? [] : [`*in* ${linked(at)}`];
        return [code(written(document, tokens, from, isBlock ? end : to).replace(/\s*\{$/, ''), languageOf(at.source)), ...documentation ? [documentation] : [], ...place];
    }

    private kindAt(at: Place): string {
        const document = this.documentOf(at.source);
        return document ? kindOf(document, at) : 'variable';
    }

    /** What the axioms make of a type or an individual in this state. */
    private classified(target: Place): string[] {
        const found = this.insight?.classified.find(c => key(c) === key(target));
        if (!found || formatOf(this.request.uri) !== 'state') return [];
        const { instances, types, members = [] } = found, document = this.documentOf(target.source), block = document && statementOf(document, target);
        // Its own facts are shown as they are written.
        const isGiven = (name: string) => !!block && block.tokens.slice(block.statement.to, block.statement.end).some((t, i, all) => t.text === name && all[i + 1]?.text === '=');
        const further = members.filter(m => !isGiven(m.name)).slice(0, 8).map(({ name, values }) => shortened(`${name} = {${values.join(', ')}}`, 100));
        return instances ? [`*instances in this state*: ${instances.length ? shortened(instances.map(quoted).join(', '), 240) : 'none'}`]
            : [...types?.length ? [`*types in this state*: ${types.map(quoted).join(', ')}`] : [], ...further.length ? [`*also in this state*\n${code(further.join('\n'), 'tonto-state')}`] : []];
    }

    /** The axioms that define or constrain a declaration, unless this is one of them. */
    private axiomsOn(targets: Place[]): string[] {
        const wanted = new Set(targets.map(key)), all = this.insight?.stated.filter(s => !isStructural(s) && s.targets.some(t => wanted.has(key(t)))) ?? [];
        const here = statementOf(this.document, { ...this.tokens[this.index], source: this.request.uri });
        const invariants = all.filter(s => s.role === 'invariant').map(s => `[${s.name ?? 'line ' + s.line}](${locationOf(s)})`);
        const found = [...all.filter(s => s.role === 'defined'), ...all.filter(s => s.role === 'constrained')].slice(0, 4).flatMap(at => {
            const document = this.documentOf(at.source), statement = document && statementOf(document, at);
            if (!document || !statement) return [];
            const { tokens, statement: { from, to } } = statement;
            if (at.source === this.request.uri && here?.statement.from === from) return [];
            return [`*${at.role} in* ${linked(at)}\n${code(written(document, tokens, from, to), languageOf(at.source))}`];
        });
        return [...found, ...invariants.length ? [`*invariants*: ${invariants.slice(0, 8).join(', ')}${invariants.length > 8 ? `, and ${invariants.length - 8} more` : ''}`] : []];
    }

    /** What the rule says that a state is meant to break. */
    private rule({ text }: Token): string[] {
        const found = formatOf(this.request.uri) === 'state' && /^".*"$/.test(text) ? AXIOM_CASES.find(([c]) => c === text.slice(1, -1)) : undefined;
        return found ? [`**rule** ${quoted(found[0])}`, found[2]] : [];
    }
}

/** What an editor shows at a position of a document of axioms or of a state: its type, how many values it has, and what is declared or said of it. */
export async function standaloneHover(shared: LangiumSharedServices, request: StandaloneName): Promise<Hover | undefined> {
    const document = request.documents.find(d => d.source === request.uri);
    if (!document) return undefined;
    const tokens = tokenize(document.source, document.text), index = pointed(tokens, request.position);
    if (index < 0) return undefined;
    const [reading] = await readings(shared, request, request.uri, true), { line, column, text } = tokens[index];
    const found = new Card(new Declarations(shared), request, document, tokens, index, reading).sections();
    return found.length ? { contents: { kind: 'markdown', value: found.join('\n\n') },
        range: { start: { line: line - 1, character: column - 1 }, end: { line: line - 1, character: column - 1 + text.length } } } : undefined;
}
