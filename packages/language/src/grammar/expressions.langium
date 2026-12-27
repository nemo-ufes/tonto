import "./lexical";

/**
 * Expressions of axioms and queries (docs/relational-extension.md, section 5).
 *
 * The rules accept what can be read in one way, and `state/convert.ts` refuses
 * what can be read but should not be: a default beside another operator, a
 * chain of `iff`. So a message can say how to write it, where a parser would
 * only list the tokens it expected.
 */

terminal NUMBER returns string: /[0-9]+(\.[0-9]+)?/;

/**
 * A `+` or `*` that repeats a step, as in `supervisor+`. Spacing tells it from
 * the infix operator (section 5.3), which a pattern alone cannot see: the
 * token before it has to be a name. `parser/axiom-token-builder.ts` decides.
 */
terminal CLOSURE: '+' | '*';

/**
 * The text of a value whose datatype declares no attributes, as in
 * `CPF "529.982.247-25"`. A fact can begin with a string too, so
 * `parser/axiom-token-builder.ts` decides here as well.
 */
terminal TEXT: /'[^']*'|"[^"]*"/;

/**
 * Before variables and their domain, as in `sum i: items | i.price`. Anywhere else each of these is a name, which
 * the next statement can follow, so `parser/axiom-token-builder.ts` decides this one too.
 */
terminal AGGREGATE: 'sum' | 'min' | 'max';

/**
 * An ontology may already use any of the words of this language as a name.
 * These begin an axiom or a header, or stand between two names, so they are
 * names wherever one is expected.
 */
PositionalWord returns string:
    'axioms' | 'state' | 'of' | 'definition' | 'invariant' | 'conjecture' | 'independence' | 'context' | 'let' | 'individual' | 'instanceOf' | 'specializes' |
    'unique' | 'acyclic' | 'date' | 'time' | 'datetime' | 'expect' | 'violation' | 'like' | 'without' | 'former'
;

/** These have a meaning inside an expression, so they are names only after a dot. */
OperatorWord returns string:
    'iff' | 'implies' | 'or' | 'and' | 'not' | 'in' | 'subsets' | 'disjoint' | 'else' |
    'some' | 'no' | 'all' | 'one' | 'self' | 'true' | 'false'
;

Word returns string:
    ID | PositionalWord
;

MemberWord returns string:
    ID | PositionalWord | OperatorWord
;

/**
 * A name with whatever qualifies it, as in `core.Person` or
 * `Company.worksFor`. Only the ontology says how far the qualification goes.
 * A relation can be called `self`, and is then defined by `definition: self(x, y) iff …`.
 */
interface DottedName {
    segments: string[]
}

DottedName returns DottedName:
    segments+=(Word | 'self') ('.' segments+=MemberWord)*
;

interface Expression {}

interface DefaultedValue extends Expression {
    left: Expression
    right: Expression
}

interface BinaryExpression extends Expression {
    left: Expression
    negated: boolean
    operator: string
    right: Expression
}

interface Negation extends Expression {
    operand: Expression
}

/** `some E`, `no E` or `one E`. */
interface SetTest extends Expression {
    quantifier: string
    operand: Expression
}

interface QuantifiedFormula extends Expression {
    quantifier: string
    domains: Domain[]
    body: Expression
}

interface LocalAuxiliary extends Expression {
    auxiliary: Auxiliary
    body: Expression
}

/** `sum i: items | i.price`, and the same with `min` and `max`. */
interface Aggregate extends Expression {
    function: string
    domains: Domain[]
    body: Expression
}

/** `#E` or `-E`. */
interface PrefixExpression extends Expression {
    operator: string
    operand: Expression
}

interface Grouping extends Expression {
    expression: Expression
}

interface Navigation extends Expression {
    receiver: Expression
    member: string
    closure?: string
}

interface FilteredPath extends Expression {
    receiver: Expression
    predicate: DottedName
    closure?: string
}

interface Application extends Expression {
    callee: Expression
    arguments: Expression[]
}

/** `CPF "529.982.247-25"` */
interface TextValue extends Expression {
    datatype: Expression
    text: string
}

/** `Address { street = "Rua Sete" city = "Vitória" }` */
interface StructuredValue extends Expression {
    datatype: Expression
    attributes: AttributeValue[]
}

interface AttributeValue {
    name: string
    value: Expression
}

interface Comprehension extends Expression {
    domain: Domain
    condition: Expression
}

interface SetExpression extends Expression {
    elements: Expression[]
}

interface NameReference extends Expression {
    name: string
    closure?: string
}

interface SelfReference extends Expression {
    closure?: string
}

interface BooleanLiteral extends Expression {
    value: string
}

interface StringLiteral extends Expression {
    value: string
}

/** A temporal literal such as `date "2026-02-28"`. */
interface TemporalLiteral extends Expression {
    datatype: string
    value: string
}

/** Only a fact has a sign of its own. In an expression, `-` is an operator. */
interface NumberLiteral extends Expression {
    negative: boolean
    value: string
}

/**
 * Variables written before one domain share it, as in `a, b: staff`. A name
 * after the colon can be that of a type, which the grammar cannot tell from an
 * end. After `in` it never is one.
 */
interface Domain {
    variables: Variable[]
    sign: string
    values: Expression
}

interface Variable {
    name: string
}

/** A `let`, which names a value (`=`) or a formula (`iff`). */
interface Auxiliary {
    name: string
    parameters: Parameter[]
    operator: string
    body: Expression
}

interface Parameter {
    name: string
    type: DottedName
}

Expression returns Expression:
    Biconditional ({DefaultedValue.left=current} 'else' right=Biconditional)*
;

Biconditional returns Expression:
    Implication ({BinaryExpression.left=current} operator='iff' right=Implication)*
;

Implication returns Expression:
    Disjunction ({BinaryExpression.left=current} operator='implies' right=Implication)?
;

Disjunction returns Expression:
    Conjunction ({BinaryExpression.left=current} operator='or' right=Conjunction)*
;

Conjunction returns Expression:
    Conjunct ({BinaryExpression.left=current} operator='and' right=Conjunct)*
;

Conjunct returns Expression:
    Negation | Formula | Comparison
;

Negation returns Expression:
    {Negation} 'not' operand=Conjunct
;

/**
 * What gives a truth value without comparing anything. None can be the left
 * side of a comparison, which is how `some x in E | F` is told from `some x`
 * at its third token.
 */
Formula returns Expression:
    QuantifiedFormula | LocalAuxiliary | SetTest
;

QuantifiedFormula returns QuantifiedFormula:
    quantifier=('all' | 'some' | 'no' | 'one') domains+=Domain (',' domains+=Domain)* '|' body=Expression
;

LocalAuxiliary returns LocalAuxiliary:
    auxiliary=Auxiliary '|' body=Expression
;

SetTest returns SetTest:
    quantifier=('some' | 'no' | 'one') operand=Sum
;

/** The right side takes a formula so that the checker can say what `closed = some returnedOn` should be. */
Comparison returns Expression:
    Sum ({BinaryExpression.left=current}
        (operator=('=' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'subsets' | 'disjoint') | negated?='not' operator='in')
        right=(Negation | Formula | Sum))?
;

Sum returns Expression:
    Intersection ({BinaryExpression.left=current} operator=('+' | '-') right=Intersection)*
;

Intersection returns Expression:
    Product ({BinaryExpression.left=current} operator='&' right=Product)*
;

Product returns Expression:
    Prefix ({BinaryExpression.left=current} operator=('*' | '/') right=Prefix)*
;

Prefix returns Expression:
    {PrefixExpression} operator=('#' | '-') operand=Prefix | Aggregate | Path
;

/** Its body is no formula, so it ends before a comparison: `sum i: items | i.price <= 100` compares the sum. */
Aggregate returns Aggregate:
    function=AGGREGATE domains+=Domain (',' domains+=Domain)* '|' body=Sum
;

Path returns Expression:
    Primary (
        {Navigation.receiver=current} '.' member=MemberWord closure=CLOSURE?
      | {FilteredPath.receiver=current} '[' predicate=DottedName ']' closure=CLOSURE?
      | {Application.callee=current} '(' (arguments+=Expression (',' arguments+=Expression)*)? ')'
      | {TextValue.datatype=current} text=TEXT
      | {StructuredValue.datatype=current} '{' (attributes+=AttributeValue (','? attributes+=AttributeValue)*)? '}'
    )*
;

AttributeValue returns AttributeValue:
    name=Word '=' value=Expression
;

Primary returns Expression:
    Grouping | Comprehension | SetExpression | Literal | SelfReference | NameReference
;

Grouping returns Grouping:
    '(' expression=Expression ')'
;

/** A comprehension binds one variable. */
Comprehension returns Comprehension:
    '{' domain=SingleDomain '|' condition=Expression '}'
;

SetExpression returns SetExpression:
    {SetExpression} '{' (elements+=SetElement (',' elements+=SetElement)*)? '}'
;

/**
 * A set lists values, so a formula in one needs parentheses and is then
 * refused for its type. Without them, `{x in E` could begin either a
 * comprehension or a set.
 */
SetElement returns Expression:
    Sum ({DefaultedValue.left=current} 'else' right=Sum)*
;

SelfReference returns SelfReference:
    {SelfReference} 'self' closure=CLOSURE?
;

NameReference returns NameReference:
    name=Word closure=CLOSURE?
;

Literal returns Expression:
    StringLiteral | BooleanLiteral | TemporalLiteral | NumberLiteral
;

StringLiteral returns StringLiteral:
    value=STRING
;

BooleanLiteral returns BooleanLiteral:
    value=('true' | 'false')
;

/** The word is a literal prefix only before a string. An attribute may well be called `date`. */
TemporalLiteral returns TemporalLiteral:
    datatype=('date' | 'time' | 'datetime') value=STRING
;

NumberLiteral returns NumberLiteral:
    value=NUMBER
;

Domain returns Domain:
    variables+=Variable (',' variables+=Variable)* sign=(':' | 'in') values=Sum
;

SingleDomain returns Domain:
    variables+=Variable sign=(':' | 'in') values=Sum
;

Variable returns Variable:
    name=Word
;

Auxiliary returns Auxiliary:
    'let' name=Word ('(' parameters+=Parameter (',' parameters+=Parameter)* ')')? operator=('=' | 'iff') body=Expression
;

Parameter returns Parameter:
    name=Word ':' type=DottedName
;
