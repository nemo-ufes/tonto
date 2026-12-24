import "./expressions";

/**
 * Individuals and ground facts (docs/instances-extension.md, sections 3 and 4).
 * A state consists of them, and a document of axioms may hold those that
 * belong to every state.
 */

/** `Person(Ana)` or `worksFor(Ana, Acme)`. */
interface Claim {
    predicate: DottedName
    arguments: DottedName[]
}

/** `Ana.age = 30` or `Ana.loans = {L1, L2}`, which give the whole value. */
interface ValueFact {
    slot: DottedName
    enumerated: boolean
    values: GroundValue[]
}

/** `L1 in Ana.loans`, which leaves other values open. */
interface MemberFact {
    value: GroundValue
    slot: DottedName
}

/** `no Ana.loans`. */
interface EmptyFact {
    slot: DottedName
}

type GroundValue = StringLiteral | BooleanLiteral | TemporalLiteral | NumberLiteral | DottedName;

type Fact = Claim | ValueFact | MemberFact | EmptyFact;

GroundLiteral returns GroundValue:
    StringLiteral | BooleanLiteral | TemporalLiteral | SignedNumber
;

SignedNumber returns NumberLiteral:
    negative?='-'? value=NUMBER
;

GroundValue returns GroundValue:
    GroundLiteral | DottedName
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
  | DottedName ({ValueFact.slot=current} '=' ExactValue | {MemberFact.value=current} 'in' slot=DottedName)
;

interface Individual {
    name: string
    types: DottedName[]
    facts: Fact[]
}

Individual returns Individual:
    'individual' name=Word ('instanceOf' types+=DottedName (',' types+=DottedName)*)? ('{' facts+=OwnFact* '}')?
;
