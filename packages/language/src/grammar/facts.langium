import "./expressions";

/**
 * Individuals and ground facts (docs/instances-extension.md, sections 3 and 4).
 * A state consists of them, and a document of axioms may hold those that
 * belong to every state.
 */

/** `Person(Ana)`, `worksFor(Ana, Acme)` or `prefers(Ana, Color.red)`. */
interface Claim {
    predicate: DottedName
    arguments: GroundValue[]
}

/** `Ana.age = 30` or `Ana.loans = {L1, L2}`, which give the whole value. */
interface ValueFact {
    slot: DottedName
    enumerated: boolean
    values: GroundValue[]
}

/**
 * What a value of a datatype has after the name of the datatype:
 * `"529.982.247-25"`, or `{ street = "Rua Sete" city = "Vitória" }`.
 */
interface Content {
    text?: string
    structured: boolean
    attributes: GroundAttribute[]
}

/** `L1 in Ana.loans`, which leaves other values open. A value with content names its datatype in `value`. */
interface MemberFact extends Content {
    value: GroundValue
    slot: DottedName
}

/** `no Ana.loans`. */
interface EmptyFact {
    slot: DottedName
}

/** `CPF "529.982.247-25"` or `Address { street = "Rua Sete" city = "Vitória" }` */
interface GroundDatum extends Content {
    datatype: DottedName
}

interface GroundAttribute {
    name: string
    enumerated: boolean
    values: GroundValue[]
}

/** A value can also be an individual that is declared right there, since nothing else needs it. */
type GroundValue = StringLiteral | BooleanLiteral | TemporalLiteral | NumberLiteral | DottedName | GroundDatum | Individual;

type Fact = Claim | ValueFact | MemberFact | EmptyFact;

GroundLiteral returns GroundValue:
    StringLiteral | BooleanLiteral | TemporalLiteral | SignedNumber
;

SignedNumber returns NumberLiteral:
    negative?='-'? value=NUMBER
;

GroundValue returns GroundValue:
    GroundLiteral
  // Before a name, since `individual` can be one.
  | PlacedIndividual
  | NamedValue
;

/** Between braces, one declaration can introduce several individuals. */
ListedValue returns GroundValue:
    GroundLiteral | ListedIndividual | NamedValue
;

NamedValue returns GroundValue:
    DottedName ({GroundDatum.datatype=current} Content)?
;

fragment Content:
    text=TEXT | structured?='{' (attributes+=GroundAttribute (','? attributes+=GroundAttribute)*)? '}'
;

GroundAttribute returns GroundAttribute:
    name=Word '=' ExactValue
;

/** What follows the `=` of a fact. */
fragment ExactValue:
    enumerated?='{' (values+=ListedValue (',' values+=ListedValue)*)? '}' | values+=GroundValue
;

/** A fact that begins with a value or with `no`. */
ValueLedFact returns Fact:
    {EmptyFact} 'no' slot=DottedName
  | GroundLiteral {MemberFact.value=current} 'in' slot=DottedName
;

/** In the body of an individual, the slot leaves its owner out. */
OwnFact returns Fact:
    ValueLedFact
  | DottedName (
        {ValueFact.slot=current} '=' ExactValue
      | {MemberFact.value=current} Content? 'in' slot=DottedName
    )
;

/** Its names, and none for one that nothing else refers to. What is said of several is said of each. */
interface Individual {
    /** What it was has ceased to exist. */
    isFormer: boolean
    names: string[]
    types: DottedName[]
    facts: Fact[]
}

Individual returns Individual:
    isFormer?='former'? 'individual' (
        names+=Word (',' names+=Word)* (('instanceOf' | ':') types+=DottedName (',' types+=DottedName)*)?
      | ':' types+=DottedName (',' types+=DottedName)*
    ) OwnFacts?
;

/** One type only, since a comma after it begins the next value or fact. */
PlacedIndividual returns Individual:
    isFormer?='former'? 'individual' (names+=Word ('instanceOf' | ':') | ':') types+=DottedName OwnFacts?
;

ListedIndividual returns Individual:
    isFormer?='former'? 'individual' (names+=Word (',' names+=Word)* ('instanceOf' | ':') | ':') types+=DottedName OwnFacts?
;

/** Commas can separate facts that share a line. */
fragment OwnFacts:
    '{' (facts+=OwnFact (','? facts+=OwnFact)*)? '}'
;
