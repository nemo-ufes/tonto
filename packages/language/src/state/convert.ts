import { AstUtils, CstUtils, GrammarUtils, type AstNode, type CstNode } from 'langium';
import * as ast from '../generated-axioms/ast.js';
import { formatBounds, getBounds } from '../validation/cardinality-checks.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';
import { bareConstraint, formulasFor, inItsContext, withoutContext } from './constraint-text.js';
import { meaningOf } from './idioms.js';
import { memberProperty, type MemberProperty } from './member-properties.js';
import { chainApart, change, defaultApart, inContext, nearest, onPage, repair, restated, withoutParameter } from './repairs.js';
import { attached, attempt, emptyInput, fail, memberProperties, nameless, propositions, quoted, type Auxiliary, type Datum, type Definition, type Domain, type Expression, type Fact, type Ground, type Helpers, type Input,
    type Location, type Name, type Observer, type Parameter, type Proposition, type Violation } from './syntax.js';
import { readTemporal, type Temporal } from './temporal.js';

const examples = { date: 'a date such as "2026-02-28"', time: 'a time such as "14:30:00"',
    datetime: 'a date and time such as "2026-02-28T14:30:00Z"' };

const { findNodeForKeyword, findNodeForProperty, findNodesForProperty } = GrammarUtils;

/** One segment of a dotted name, or the segments that name a declaration of a package or an import. */
interface Segment { text: string; qualifier: CstNode[]; node: CstNode }
type Dotted = ast.DottedName | ast.Violation;

export type PropositionNode = ast.Invariant | ast.Conjecture | ast.Independence;
export const isProposition = (node: unknown): node is PropositionNode => ast.isInvariant(node) || ast.isConjecture(node) || ast.isIndependence(node);

/** What is read as one operand, so that a default beside it has a single reading. */
const isOperand = (node: ast.Expression) => ast.isGrouping(node) || ast.isNavigation(node) || ast.isFilteredPath(node) ||
    ast.isApplication(node) || ast.isNameReference(node) || ast.isSelfReference(node) || ast.isComprehension(node) || ast.isSetExpression(node) ||
    ast.isTextValue(node) || ast.isStructuredValue(node) || ast.isStringLiteral(node) || ast.isNumberLiteral(node) || ast.isBooleanLiteral(node) || ast.isTemporalLiteral(node);

/** For an equation at the top level that names no type. */
export const needsContext = (member: string) => `This equation needs the context of a type. Write "context … { definition: ${member} = … }".`;

/**
 * Turns the parsed document into what the evaluator reads. The grammar admits
 * a few things that have two readings, or that belong elsewhere, so that they
 * can be refused here in words.
 */
export class Converter {
    private readonly input = emptyInput();
    private helpers: Helpers = { document: [] };
    /** The name of a document of axioms, whose lines are not those of the state. */
    private document?: string;

    /** States that start from each other have the lines of one file, and so share the names of those without one. */
    constructor(private readonly source: string, private readonly names: ReadonlyMap<string, string> = new Map(), private readonly observer?: Observer, private readonly unnamed = new Set<string>()) {
        this.input.helpers.push(this.helpers);
    }

    private at(node: CstNode | undefined): Location {
        const { line, character } = node!.range.start;
        return { source: this.source, line: line + 1, column: character + 1 };
    }

    private property<N extends AstNode>(node: N, name: keyof N & string, index?: number): Location {
        return this.at(findNodeForProperty(node.$cstNode, name, index));
    }

    private keyword(node: AstNode, word: string): Location {
        return this.at(findNodeForKeyword(node.$cstNode, word));
    }

    private name(node: AstNode & { name?: string }): Name {
        return { ...this.property(node, 'name'), text: node.name! };
    }

    /** Where a dotted name begins, with the names that it consists of. */
    private place([head, ...others]: Segment[]): Location {
        const name = (node: CstNode): Name => ({ ...this.at(node), text: node.text });
        const at = this.at(head.qualifier[0] ?? head.node);
        return !others.length && !head.qualifier.length ? at
            : { ...at, written: { qualifier: head.qualifier.map(name), parts: [head, ...others].map(s => name(s.node)) } };
    }

    /** Where a `let` begins. An editor looks for its name. */
    private auxiliaryAt(node: ast.Auxiliary): Location {
        return { ...this.at(node.$cstNode), written: { qualifier: [], parts: [this.name(node)] } };
    }

    /**
     * Only the names of packages and imports tell a qualification from a
     * navigation, so the longest known one is taken and every other dot stays.
     */
    private qualify(segments: Segment[]): Segment[] {
        let path = segments[0].text, count = 0, name: string | undefined;
        for (let i = 1; i < segments.length; i++) {
            path += '.' + segments[i].text;
            const found = this.names.get(path);
            if (found) [name, count] = [found, i];
        }
        return name === undefined ? segments
            : [{ text: name, qualifier: segments.slice(0, count).map(s => s.node), node: segments[count].node }, ...segments.slice(count + 1)];
    }

    private segments(name: Dotted): Segment[] {
        const nodes = findNodesForProperty(name.$cstNode, 'segments');
        return this.qualify(name.segments.map((text, i) => ({ text, qualifier: [], node: nodes[i] })));
    }

    /** The whole name as one. If it names nothing, whoever looks it up says so. */
    private dotted(name: Dotted): Name {
        const segments = this.segments(name);
        return { ...this.place(segments), text: segments.map(s => s.text).join('.') };
    }

    // Canonical spellings keep identifiers, quoted strings and numbers
    // distinct, and make decimal equality independent of floating point.
    private literal(node: ast.StringLiteral | ast.BooleanLiteral | ast.TemporalLiteral | ast.NumberLiteral): string {
        if (ast.isBooleanLiteral(node)) return node.value;
        if (ast.isStringLiteral(node)) return JSON.stringify(node.value);
        if (ast.isTemporalLiteral(node)) {
            const datatype = node.datatype as Temporal;
            return readTemporal(datatype, node.value) ??
                fail(this.at(node.$cstNode), 'invalid-temporal-literal', `"${node.value}" is no ${datatype}. Write ${examples[datatype]}.`);
        }
        const [integer, fraction = ''] = node.value.split('.');
        const digits = fraction.replace(/0+$/, '');
        const value = integer.replace(/^0+(?=\d)/, '') + (digits ? '.' + digits : '');
        return node.negative && value !== '0' ? '-' + value : value;
    }

    expression(node: ast.Expression): Expression {
        const at = this.at(node.$cstNode);
        if (ast.isGrouping(node)) return this.expression(node.expression);
        if (ast.isDefaultedValue(node)) return this.defaulted(node);
        if (ast.isBinaryExpression(node)) {
            const { left, right, operator, negated } = node;
            const at = this.property(node, negated ? 'negated' : 'operator');
            const result: Expression = { at, op: operator, args: [this.expression(left), this.expression(right)] };
            if (operator === 'iff' && ast.isBinaryExpression(left) && left.operator === 'iff') this.chained(node, false);
            // `x not in E` is `not (x in E)`.
            return negated ? { at, op: 'not', args: [result] } : result;
        }
        if (ast.isNegation(node)) return { at, op: 'not', args: [this.expression(node.operand)] };
        if (ast.isSetTest(node)) return { at, op: node.quantifier, args: [this.expression(node.operand)] };
        if (ast.isPrefixExpression(node)) return { at, op: node.operator, args: [this.expression(node.operand)] };
        if (ast.isQuantifiedFormula(node)) {
            return { at, op: 'quantifier', name: node.quantifier, domains: node.domains.map(d => this.domain(d)), args: [this.expression(node.body)] };
        }
        if (ast.isAggregate(node)) return { at, op: 'aggregate', name: node.function, domains: node.domains.map(d => this.domain(d)), args: [this.expression(node.body)] };
        if (ast.isLocalAuxiliary(node)) {
            const { at, name, parameters, formula, body } = this.auxiliary(node.auxiliary);
            return { at, op: formula ? 'let iff' : 'let', name, parameters, args: [body, this.expression(node.body)] };
        }
        if (ast.isComprehension(node)) {
            return { at, op: 'comprehension', domains: [this.domain(node.domain)], args: [this.expression(node.condition)] };
        }
        if (ast.isSetExpression(node)) return { at, op: 'set', args: node.elements.map(e => this.expression(e)) };
        if (ast.isFilteredPath(node)) {
            const { text, ...step } = this.dotted(node.predicate);
            if (node.closure) {
                const repeated = node.closure, { $cstNode: receiver } = node.receiver, written = findNodeForProperty(node.$cstNode, 'closure')!;
                const isStep = (ast.isNavigation(node.receiver) || ast.isNameReference(node.receiver)) && !node.receiver.closure;
                fail(step, 'syntax-error', 'Only a step can be repeated, and a filter is not one. Put "+" or "*" after the name of the end.', { remedy: isStep
                    ? onPage(step, page => [repair(`Put "${repeated}" before the filter`, [page.edit(receiver!.end, receiver!.end, repeated), page.edit(written.offset, written.end, '')])]) : undefined });
            }
            return { at: step, op: 'filter', name: text, args: [this.expression(node.receiver)] };
        }
        if (ast.isApplication(node)) return this.application(node);
        if (ast.isTextValue(node) || ast.isStructuredValue(node)) return this.datum(node);
        if (ast.isNavigation(node) || ast.isNameReference(node)) return this.path(node);
        if (ast.isSelfReference(node)) {
            const self: Expression = { at, op: 'atom', name: 'self', args: [] };
            return node.closure ? { at, op: '.', name: 'self', closure: closure(node.closure), args: [self] } : self;
        }
        return { at, op: 'atom', name: this.literal(node as ast.StringLiteral), args: [] };
    }

    /** The names at the start of a path, up to the first repeated step. */
    private leading(node: ast.Expression): { segments: Segment[]; closure?: string } | undefined {
        if (ast.isNameReference(node)) {
            const name = findNodeForProperty(node.$cstNode, 'name')!;
            return { segments: [{ text: node.name, qualifier: [], node: name }], closure: node.closure };
        }
        if (!ast.isNavigation(node)) return undefined;
        const before = this.leading(node.receiver);
        if (!before || before.closure) return undefined;
        const member = findNodeForProperty(node.$cstNode, 'member')!;
        before.segments.push({ text: node.member, qualifier: [], node: member });
        return { ...before, closure: node.closure };
    }

    private path(node: ast.Navigation | ast.NameReference): Expression {
        const names = this.leading(node);
        if (!names) {
            const { receiver, member, closure: repeated } = node as ast.Navigation;
            return { at: this.property(node as ast.Navigation, 'member'), op: '.', name: member, closure: closure(repeated), args: [this.expression(receiver)] };
        }
        return this.steps(names.segments, closure(names.closure));
    }

    private steps(segments: Segment[], last?: '+' | '*'): Expression {
        const [head, ...steps] = this.qualify(segments);
        const at = this.place([head]), name = head.text;
        const namespace = head.qualifier.length ? segments[0].text : undefined;
        // Only a step can be repeated, so `parent+` is `self.parent+`.
        let result: Expression = last && !steps.length ? { at, op: '.', name, closure: last, args: [{ at, op: 'atom', name: 'self', args: [] }] }
            : { at, op: 'atom', name, args: [], namespace };
        for (const [i, { node, text }] of steps.entries()) {
            result = { at: this.at(node), op: '.', name: text, closure: i === steps.length - 1 ? last : undefined, args: [result] };
        }
        return result;
    }

    private application(node: ast.Application): Expression {
        const callee = this.leading(node.callee);
        if (!callee || callee.closure) {
            const at = this.keyword(node, '('), meant = ast.isNavigation(node.callee) ? meaningOf(`self.${node.callee.member}`, node.arguments.length) : undefined;
            fail(at, 'syntax-error', meant ?? 'Only the name of a type, a relation or a "let" takes arguments, as in "Person(x)".', { remedy: meant ? restated(at, () => false) : undefined });
        }
        const segments = this.qualify(callee.segments);
        return { at: this.place(segments), op: 'predicate', name: segments.map(s => s.text).join('.'), args: node.arguments.map(a => this.expression(a)) };
    }

    private datum(node: ast.TextValue | ast.StructuredValue): Expression {
        const datatype = this.leading(node.datatype);
        const content = ast.isTextValue(node) ? this.property(node, 'text') : this.keyword(node, '{');
        if (datatype?.closure) fail(content, 'syntax-error', attached(datatype.closure, datatype.segments.at(-1)!.text));
        if (!datatype) fail(content, 'syntax-error', 'Only the name of a datatype takes a text or attributes, as in "Address { city = … }".');
        const segments = this.qualify(datatype.segments), at = this.place(segments), name = segments.map(s => s.text).join('.');
        if (ast.isTextValue(node)) return { at, op: 'datum', name, args: [{ at: content, op: 'atom', name: JSON.stringify(node.text), args: [] }] };
        return { at, op: 'datum', name, attributes: this.attributes(node.attributes), args: node.attributes.map(a => this.expression(a.value)) };
    }

    private attributes(nodes: (ast.AttributeValue | ast.GroundAttribute)[]): Name[] {
        const names = nodes.map(a => this.name(a));
        const repeated = names.find((n, i) => names.slice(0, i).some(other => other.text === n.text));
        if (repeated) fail(repeated, 'syntax-error', `${repeated.text} already has a value here. Several values go in braces, as in "${repeated.text} = {…, …}".`);
        return names;
    }

    private domain({ variables, sign, values }: ast.Domain): Domain {
        const names = variables.map(v => this.name(v)), at = this.at(variables[0].$cstNode), said = sign === ':' ? this.leading(values) : undefined;
        if (!said || said.closure) return { at, names, values: this.expression(values) };
        const segments = this.qualify(said.segments);
        return { at, names, type: segments.map(s => s.text).join('.'), typeAt: this.place(segments), path: this.steps(said.segments) };
    }

    /**
     * A default has no precedence relative to other operators: it is a whole
     * expression or it is in parentheses, so nobody has to remember whether
     * `a + b else 0` completes the term or the sum.
     */
    private defaulted(node: ast.DefaultedValue): Expression {
        const { left, right } = node, at = this.keyword(node, 'else');
        const misplaced = (at: Location): never => fail(at, 'syntax-error',
            'Put the default in parentheses, as in "(dueOn else startedOn)", to show what it applies to.', { remedy: defaultApart(at, node, isOperand) });
        if (!ast.isDefaultedValue(left) && !isOperand(left)) misplaced(at);
        if (!isOperand(right)) misplaced(ast.isBinaryExpression(right) ? this.property(right, 'operator') : this.at(right.$cstNode));
        return { at, op: 'else', args: [this.expression(left), this.expression(right)] };
    }

    /** The condition of a definition, whose own `iff` is the first of any chain. */
    private condition(node: ast.Expression): Expression {
        if (ast.isBinaryExpression(node) && node.operator === 'iff') this.chained(node, true);
        return this.expression(node);
    }

    // Readers could take `A iff B iff C` to say that all three agree, though
    // either grouping also holds when just one of them is true.
    private chained(node: ast.BinaryExpression, isDefinition: boolean): never {
        const at = this.property(node, 'operator');
        fail(at, 'syntax-error', 'Put one "iff" in parentheses. A chain of them has two readings.', { remedy: chainApart(at, node, isDefinition) });
    }

    private auxiliary(node: ast.Auxiliary): Auxiliary {
        const formula = node.operator === 'iff';
        const parameters = node.parameters.map((p): Parameter => {
            const { text: type, ...typeAt } = this.dotted(p.type);
            return { name: this.name(p), type, typeAt };
        });
        return { at: this.auxiliaryAt(node), name: node.name, parameters: parameters.length ? parameters : undefined, formula,
            body: formula ? this.condition(node.body) : this.expression(node.body) };
    }

    private define(definition: Definition): void {
        this.input.definitions.push({ ...definition, helpers: this.helpers });
    }

    /**
     * Without its first word a definition looks like a fact or a formula. It
     * is one all the same, so that nothing else has to go without it.
     */
    private marked({ $cstNode }: AstNode, head: CstNode, sign: string): void {
        const { offset, end } = head, at = this.at(head);
        if ($cstNode!.offset === offset) attempt(this.observer, () => fail(at, 'bare-definition',
            `Begin a definition with "definition:", as in "definition: ${$cstNode!.root.fullText.slice(offset, end)} ${sign} …".`,
            { remedy: onPage(at, page => [repair('Insert "definition:"', [page.edit(offset, offset, 'definition: ')], true)]) }));
    }

    /** A formula without a name is quoted in a message, on one line and without comments. */
    private written(formula: ast.Expression): string {
        const tokens = CstUtils.flattenCst(formula.$cstNode!).filter(t => !t.hidden).toArray();
        return tokens.map(({ text, offset }, i) => (i && tokens[i - 1].end < offset ? ' ' : '') + text).join('');
    }

    private proposition(node: PropositionNode, owner?: string): void {
        const kind = node.$type.toLowerCase() as Proposition, start = this.at(node.$cstNode), at = node.name ? { ...start, written: { qualifier: [], parts: [this.name(node)] } } : start;
        const text = this.written(node.formula), { formula } = node;
        if (ast.isApplication(formula) && ast.isNameReference(formula.callee) && memberProperties.includes(formula.callee.name)) this.applied(formula, owner);
        this.define({ at, kind, owner, unnamed: !node.name, written: { text, at: this.at(node.formula.$cstNode) }, name: node.name ?? `${node.$type} ${quoted(text) ?? `"${text}"`}`,
            body: ast.isMemberProperty(node.formula) ? this.memberProperty(node.formula, node, owner) : this.expression(node.formula) });
    }

    /** `unique(a, b)`, which looks like the application of a relation. */
    private applied(formula: ast.Application, owner?: string): void {
        const bare = bareConstraint(CstUtils.flattenCst(formula.$cstNode!).filter(t => !t.hidden).map(t => t.text).toArray()), at = this.at(formula.$cstNode);
        if (!bare || bare.owner && owner && bare.owner !== owner || bare.form === 'acyclic' && bare.members.length > 1) return;
        const [text] = formulasFor(bare), { offset, end } = formula.$cstNode!;
        if (!owner) {
            const written = inItsContext(bare), { offset: start, end: last } = formula.$container!.$cstNode!, isInvariant = ast.isInvariant(formula.$container) && !formula.$container.name;
            fail(at, 'syntax-error', withoutContext(bare.form, written), { remedy: written && isInvariant ? onPage(at, page => [repair(`Write "${written}"`, [page.edit(start, last, written)], true)]) : undefined });
        }
        fail(at, 'syntax-error', `"${bare.form}" takes no parentheses. Write "${text}".`, { remedy: onPage(at, page => [repair(`Write "${text}"`, [page.edit(offset, end, text)], true)]) });
    }

    private memberProperty(node: ast.MemberProperty, { $type }: PropositionNode, owner?: string): MemberProperty {
        const form = node.form as MemberProperty['op'], members = node.members.map(m => this.name(m)), at = this.at(node.$cstNode);
        if (!owner) fail(at, 'syntax-error', withoutContext(form));
        if (form === 'acyclic' && members.length > 1) fail(members[1], 'syntax-error', `Write ${propositions[$type.toLowerCase() as Proposition]} for each end.`, { remedy: $type === 'Invariant' ? onPage(at, page => {
            const { offset, end } = node.$cstNode!, line = page.text.slice(0, offset).split('\n').at(-1)!, indent = /^[ \t]*/.exec(line)![0];
            return [repair('Write one for each end', [page.edit(offset, end, members.map(m => `acyclic ${m.text}`).join(`\n${indent}invariant: `))], true)];
        }) : undefined });
        return memberProperty(at, form, owner, members);
    }

    /** The declaration of a refused statement is still one that others may name. */
    private attempt(node: AstNode, action: () => void): void {
        if (attempt(this.observer, action)) return;
        if (ast.isAuxiliary(node) || ast.isStateType(node)) this.input.lost.push(node.name);
        for (const inner of AstUtils.streamAst(node)) if (ast.isIndividual(inner)) this.input.lost.push(...inner.names);
    }

    private context(node: ast.Context): void {
        const type = this.dotted(node.type), owner = type.text, outer = this.helpers;
        this.input.contexts.push(type);
        this.helpers = { document: outer.document, block: { owner, auxiliaries: [] } };
        this.input.helpers.push(this.helpers);
        for (const item of node.items) this.attempt(item, () => this.contextItem(item, owner));
        this.helpers = outer;
    }

    private contextItem(item: ast.ContextItem, owner: string): void {
        if (isProposition(item)) this.proposition(item, owner);
        else if (ast.isAuxiliary(item)) this.helpers.block!.auxiliaries.push(this.auxiliary(item));
        else {
            const member = findNodeForProperty(item.$cstNode, 'member')!, at = this.at(member);
            this.marked(item, member, '=');
            this.define({ at, kind: 'attribute', owner, name: item.member, body: this.expression(item.value) });
        }
    }

    private definition(node: ast.Definition): void {
        const { head, operator, body } = node, { text: name, ...at } = this.dotted(head.predicate), [argument] = head.arguments;
        if (operator === '=') {
            if (argument) fail(at, 'syntax-error', `This equation needs the context of the class that declares it. Write "context … { definition: ${name} = … }"${instead(this.participant(argument))}.`);
            const owner = head.predicate.segments.slice(0, -1).join('.'), member = head.predicate.segments.at(-1)!;
            fail(at, 'syntax-error', owner ? `Define an attribute or an end in the context of its type, as in "context ${owner} { definition: ${member} = … }".` : needsContext(member), { remedy: owner ? inContext(at, node) : undefined });
        }
        this.marked(node, head.$cstNode!, operator);
        if (argument) this.relation(node, name, at);
        else this.define({ at, kind: 'type', name, body: this.condition(body) });
    }

    private relation(node: ast.Definition, name: string, at: Location): void {
        const { head, body } = node, participants = head.arguments.map(a => this.participant(a));
        const [left, right] = participants;
        if (!right) fail(at, 'syntax-error', `A type definition has no parameter. Write "definition: ${name} iff …"${instead(left)}.`, { remedy: withoutParameter(at, node, left.text) });
        if (left.text === right.text) fail(at, 'relation-participant-repeated', 'Use distinct names for the two participants.');
        this.define({ at, kind: 'relation', name, parameter: left.text, second: right.text, participants, body: this.condition(body) });
    }

    /** A definition covers every instance, so its head takes variables. */
    private participant(node: ast.GroundValue): Name {
        return ast.isDottedName(node) ? this.dotted(node) : fail(this.at(node.$cstNode), 'syntax-error',
            'A definition covers every instance, so give its participants names, as in "definition: worksFor(x, y) iff …".');
    }

    /** A value of a fact, and where it is written. */
    private ground(node: ast.GroundValue): { at: Location; value: Ground } {
        if (ast.isDottedName(node)) {
            const { text, ...at } = this.dotted(node);
            return { at, value: text };
        }
        if (ast.isGroundDatum(node)) return this.content(node.datatype, node);
        if (ast.isIndividual(node)) return this.grounds([node])[0];
        return { at: this.at(node.$cstNode), value: this.literal(node) };
    }

    /** One that is declared in the place of a value can introduce several. */
    private grounds(nodes: readonly ast.GroundValue[]): { at: Location; value: Ground }[] {
        return nodes.flatMap(node => ast.isIndividual(node) ? this.individual(node).map(({ text, ...at }) => ({ at, value: text })) : [this.ground(node)]);
    }

    private content(type: ast.DottedName, { text, attributes }: ast.Content): { at: Location; value: Datum } {
        const datatype = this.dotted(type);
        if (text !== undefined) return { at: datatype, value: { datatype, text } };
        const names = this.attributes(attributes);
        return { at: datatype, value: { datatype, attributes: attributes.map(({ values }, i) => {
            const found = this.grounds(values);
            return { name: names[i], values: found.map(f => f.value), terms: found.map(f => f.at) };
        }) } };
    }

    private fact(node: ast.Fact, local?: Name): void {
        if (ast.isClaim(node)) {
            const { text: name, ...at } = this.dotted(node.predicate);
            // With two members or one it reads as a fact, though nothing in one is named by a path.
            const constraint = bareConstraint(CstUtils.flattenCst(node.$cstNode!).filter(t => !t.hidden).map(t => t.text).toArray());
            const written = constraint && inItsContext(constraint);
            if (written) {
                const { offset, end } = node.$cstNode!;
                fail(at, 'syntax-error', withoutContext(name, written), { remedy: onPage(at, page => [repair(`Write "${written}"`, [page.edit(offset, end, written)], true)]) });
            }
            const [left, right] = node.arguments.map(a => this.ground(a));
            if (right) this.input.facts.push({ at, terms: [left.at, right.at], kind: 'pair', name, left: left.value, right: right.value });
            else if (typeof left.value !== 'string') this.input.facts.push({ at, terms: [left.at, at], kind: 'claim', type: name, value: left.value });
            else if (!ast.isDottedName(node.arguments[0]) && !ast.isIndividual(node.arguments[0])) fail(left.at, 'syntax-error', `${name}(…) classifies an individual, and this is a value.`);
            else this.input.facts.push({ at, terms: [left.at, at], kind: 'membership', type: name, entity: left.value });
            return;
        }
        const at = this.at(node.$cstNode), slot = this.segments(node.slot);
        if (ast.isValueFact(node) && !node.enumerated && ast.isIndividual(node.values[0])) {
            // Below a fact that is not finished, the next declaration would pass for its value.
            const sign = findNodeForKeyword(node.$cstNode, '=')!, value = node.values[0].$cstNode!;
            if (value.range.start.line > sign.range.start.line) fail(this.at(sign), 'syntax-error', 'Something is missing after "=". An individual that is its value is declared on the same line.');
        }
        // In `LetterGrade.A.points = 9` it is a literal that has the member. Whoever looks it up knows whether it is one.
        const isOfLiteral = !local && slot.length === 3;
        if (slot.length !== (local ? 1 : 2) && !isOfLiteral) {
            const { text } = slot[0];
            if (!local && ast.isValueFact(node) && ast.isAxiomatization(node.$container)) {
                fail(at, 'syntax-error', needsContext(text));
            }
            fail(this.place(slot), 'syntax-error', local ? `Write a fact about ${local.text} without its name, as in "${slot.at(-1)!.text} = …".`
                : `A fact names one entity and one of its members, as in "${slot.length > 1 ? `${text}.${slot[1].text}` : `Ana.${text}`} = …".`, { remedy: local && slot.length === 2 && text === local.text
                ? onPage(at, page => { const [from, to] = [slot[0].qualifier[0] ?? slot[0].node, slot[1].node]; return [repair(`Leave ${text} out`, [page.edit(from.offset, to.offset, '')], true)]; }) : undefined });
        }
        const [entity, member] = [...local ? [local] : [], ...(isOfLiteral ? [slot.slice(0, 2), slot.slice(2)] : slot.map(s => [s]))
            .map((parts): Name => ({ ...this.place(parts), text: parts.map(s => s.text).join('.') }))];
        const values = ast.isValueFact(node) ? this.grounds(node.values) : ast.isMemberFact(node)
            ? [ast.isDottedName(node.value) && (node.structured || node.text !== undefined) ? this.content(node.value, node) : this.ground(node.value)] : [];
        const fact: Fact = { at, terms: [entity, member, ...values.map(v => v.at)], kind: 'slot', entity: entity.text, member: member.text,
            values: values.map(v => v.value), exact: !ast.isMemberFact(node) };
        this.input.facts.push(fact);
    }

    /** What is said of several individuals is said of each, so one without a name within it is another one for each of them. */
    private individual(node: ast.Individual): Name[] {
        const [first, second] = node.names, shared = second === undefined ? undefined
            : AstUtils.streamAst(node).find((inner): inner is ast.Individual => inner !== node && ast.isIndividual(inner) && inner.names.length > 0);
        if (shared) fail(this.property(shared, 'names', 0), 'syntax-error', `${first} and ${second} would each declare ${shared.names[0]}, which can be only one individual. ` +
            `Leave its name out for one each, or declare ${shared.names[0]} in a statement of its own.`);
        const names = node.names.length ? node.names.map((text, i): Name => ({ ...this.property(node, 'names', i), text })) : [this.withoutName(node)];
        for (const name of names) {
            this.input.individuals.push(name);
            if (node.isFormer) this.input.departed.push(name);
            this.classify(name, node.types);
            for (const fact of node.facts) this.attempt(fact, () => this.fact(fact, name));
        }
        return names;
    }

    private withoutName(node: ast.Individual): Name {
        const at = this.at(node.$cstNode), type = node.types[0].segments.at(-1)!;
        let nth = 1, text: string;
        while (this.unnamed.has(text = nameless(type, at.line, this.document, nth))) nth++;
        this.unnamed.add(text);
        return { ...at, text };
    }

    private classify(entity: Name, types: ast.DottedName[], asserted = 0): void {
        if (!types.length) return;
        const entry = types.map(t => this.dotted(t));
        this.input.entries.push(entry);
        for (const at of entry.slice(asserted)) this.input.facts.push({ at, terms: [entity, at], kind: 'membership', entity: entity.text, type: at.text });
    }

    axioms(node: ast.Axiomatization): Input {
        if (node.name) {
            this.input.header = this.at(node.$cstNode);
            this.input.ontology = node.ontology!;
        }
        this.document = node.name ?? this.source;
        for (const statement of node.statements) this.attempt(statement, () => this.statement(statement));
        return this.input;
    }

    private statement(statement: ast.Statement): void {
        if (ast.isDefinition(statement)) this.definition(statement);
        else if (isProposition(statement)) this.proposition(statement);
        else if (ast.isContext(statement)) this.context(statement);
        else if (ast.isAuxiliary(statement)) this.helpers.document.push(this.auxiliary(statement));
        else if (ast.isIndividual(statement)) this.individual(statement);
        else this.fact(statement);
    }

    state(node: ast.StateDescription): Input {
        this.input.ontology = node.ontology ?? '';
        this.input.title = this.property(node, 'name');
        if (node.base) this.input.base = { ...this.property(node, 'base'), text: node.base };
        const text = node.$cstNode!.root.fullText;
        const kept = text.replace(/[^\r\n]/g, ' ').split('');
        for (const item of node.items) {
            this.attempt(item, () => {
                if (ast.isStateType(item)) this.stateType(item, text, kept);
                else if (ast.isIndividual(item)) this.individual(item);
                else if (ast.isExpectation(item)) this.expectation(item);
                else if (ast.isExpectedViolation(item)) this.input.violations.push(...item.violations.map(v => this.violation(v)));
                else if (ast.isRemoval(item)) for (const one of item.removed) this.attempt(one, () => this.removal(one));
                else this.fact(item);
            });
        }
        this.input.structure = kept.join('');
        return this.input;
    }

    /** It says what a fact says, though not as one of this state. */
    private removal(node: ast.Removed): void {
        const placed = AstUtils.streamAst(node).find(ast.isIndividual);
        if (placed) fail(this.at(placed.$cstNode), 'syntax-error', 'What is left out is there already, so nothing is declared here. Write its name alone.', { remedy: placed.names.length !== 1 ? undefined
            : onPage(this.at(placed.$cstNode), page => [repair(`Write ${placed.names[0]}`, [page.edit(placed.$cstNode!.offset, placed.$cstNode!.end, placed.names[0])], true)]) });
        if (!ast.isDottedName(node)) {
            const { facts } = this.input;
            this.input.facts = [];
            try {
                this.fact(node);
                this.input.removals.push(...this.input.facts);
            } finally {
                this.input.facts = facts;
            }
            return;
        }
        const segments = this.segments(node), { text, ...at } = this.dotted(node);
        if (segments.length > 1) {
            const only = (node.$container as ast.Removal).removed.length === 1, { offset } = node.$container!.$cstNode!;
            fail(at, 'syntax-error', `Name the value to leave out, as in "without … in ${text}". To leave out all that the other state gives, write "no ${text}".`,
                { remedy: only ? onPage(at, page => [repair(`Write "no ${text}"`, [page.edit(offset, node.$cstNode!.end, `no ${text}`)])]) : undefined });
        }
        this.input.removals.push({ at, kind: 'entity', entity: text });
    }

    private expectation({ $cstNode, formula }: ast.Expectation): void {
        this.input.expectations.push({ at: this.at($cstNode), kind: 'invariant', name: this.written(formula), unnamed: true,
            body: this.expression(formula), helpers: this.helpers });
    }

    private violation(node: ast.Violation): Violation {
        const quotation = node.quotation === undefined ? undefined : { text: node.quotation, at: this.property(node, 'quotation') };
        if (!node.segments.length) return { at: quotation!.at, quotation };
        const { text: name, ...at } = this.dotted(node), written = node.opposite ?? node.multiplicity;
        if (!written) return { at, name, quotation };
        // The entry can begin with its bracket, and what is named there comes later.
        const named = at.written ?? { qualifier: [], parts: [{ ...at, text: name }] };
        return { at: { ...this.at(node.$cstNode), written: named }, name, multiplicity: { label: formatBounds(written), bounds: getBounds(written), isOpposite: !!node.opposite } };
    }

    private stateType(item: ast.StateType, text: string, kept: string[]): void {
        if (!Object.hasOwn(STEREOTYPES, item.stereotype)) {
            const at = this.at(item.$cstNode), siblings = (item.$container as ast.StateDescription).items, before = siblings[siblings.indexOf(item) - 1];
            // `subkind Van specialises Vehicle` reads as two types, and `individual Ana instanceof Person` as an individual and a type.
            const word = ast.isStateType(before) && !before.supertypes.length ? 'specializes' : ast.isIndividual(before) && !before.types.length && !before.facts.length ? 'instanceOf' : undefined;
            if (word && nearest(item.stereotype, [word]).length) {
                fail(at, 'syntax-error', `Write "${word}" here, and not "${item.stereotype}".`, { remedy: change(at, [word], true) });
            }
            const remedy = change(at, nearest(item.stereotype, ['without', ...Object.keys(STEREOTYPES)]));
            fail(at, 'syntax-error', `"${item.stereotype}" is no stereotype. Declare a type as in "subkind ${item.name} specializes …", ` +
                `or an individual as in "individual ${item.name}: …".`, { remedy });
        }
        const name = this.name(item);
        this.input.classifiers.push(name);
        this.input.supertypes.push(...item.supertypes.map(t => this.dotted(t)));
        // Tonto takes one type here. The others have the same meaning as separate facts.
        this.classify(name, item.types, 1);
        const { offset, end } = item.$cstNode!;
        for (let i = offset; i < end; i++) kept[i] = text[i];
        if (item.types.length > 1) {
            const first = item.types[0].$cstNode!.end, last = item.types.at(-1)!.$cstNode!.end;
            for (let i = first; i < last; i++) if (!/[\r\n]/.test(kept[i])) kept[i] = ' ';
        }
    }
}

const closure = (text?: string) => text as '+' | '*' | undefined;

/** How to rewrite the parameter of a retired form. */
const instead = ({ text }: Name) => text === 'self' ? '' : `, with "self" in place of ${text}`;
