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

type GroundValue = StringLiteral | BooleanLiteral | TemporalLiteral | NumberLiteral | DottedName | GroundDatum;

type Fact = Claim | ValueFact | MemberFact | EmptyFact;

GroundLiteral returns GroundValue:
    StringLiteral | BooleanLiteral | TemporalLiteral | SignedNumber
;

SignedNumber returns NumberLiteral:
    negative?='-'? value=NUMBER
;

GroundValue returns GroundValue:
    GroundLiteral
  | DottedName ({GroundDatum.datatype=current} Content)?
;

fragment Content:
    text=TEXT | structured?='{' attributes+=GroundAttribute* '}'
;

GroundAttribute returns GroundAttribute:
    name=Word '=' ExactValue
;

/** What follows the `=` of a fact. */
fragment ExactValue:
    enumerated?='{' (values+=GroundValue (',' values+=GroundValue)*)? '}' | values+=GroundValue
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

interface Individual {
    name: string
    types: DottedName[]
    facts: Fact[]
}

Individual returns Individual:
    'individual' name=Word (('instanceOf' | ':') types+=DottedName (',' types+=DottedName)*)? ('{' facts+=OwnFact* '}')?
;
