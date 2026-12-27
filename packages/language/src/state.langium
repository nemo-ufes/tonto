grammar TontoState

import "./grammar/facts";

/**
 * One population of an ontology (docs/instances-extension.md, section 1),
 * with the types that it introduces. A variant starts from what another state
 * of the same file says, and so from the ontology of that one
 * (docs/related-states.md, section 2).
 */
interface StateDescription {
    name: string
    ontology?: string
    base?: string
    items: StateItem[]
}

type StateItem = StateType | Individual | Fact | Removal | Expectation | ExpectedViolation;

/** `without L1, L2 in Ana.loans, Child(Ana)` */
interface Removal {
    removed: Removed[]
}

/** What the other state says, in the same words. A name alone is that of an individual or a type. */
type Removed = DottedName | MemberFact | Claim;

/** `expect: Customer.instances = {Ana}`, which a fact cannot begin like. The colon tells it from the claim `expect(Ana)`. */
interface Expectation {
    formula: Expression
}

/** `expect violation of adult, "age < 130", Purchase.items [1..*]` */
interface ExpectedViolation {
    violations: Violation[]
}

/**
 * The name of an invariant or a conjecture, or in quotation marks the text of
 * an axiom without a name or the code of a rule of the language. A name before
 * a text is that of the class that the axiom is about. A multiplicity follows
 * the name of the member that has it, or goes before that of the opposite end.
 */
interface Violation {
    segments: string[]
    quotation?: string
    opposite?: Multiplicity
    multiplicity?: Multiplicity
}

/** As in the ontology. `state/expectations.ts` compares it with what is declared there. */
interface Multiplicity {
    lowerBound: string
    upperBound?: string
}

/**
 * The header of a type. No other item begins with two names, so the
 * stereotype is an ordinary name here and `state/convert.ts` checks it. As a
 * keyword it could no longer name an end, which Tonto allows.
 */
interface StateType {
    stereotype: string
    name: string
    natures: string[]
    types: DottedName[]
    supertypes: DottedName[]
}

entry StateDescription returns StateDescription:
    'state' name=MemberWord ('of' ontology=MemberWord | 'like' base=MemberWord) '{' items+=StateItem* '}'
;

StateItem returns StateItem:
    Expectation | ExpectedViolation | Removal | StateType | Individual | ValueLedFact
  | DottedName (
        {ValueFact.slot=current} '=' ExactValue
      | {MemberFact.value=current} Content? 'in' slot=DottedName
      | {Claim.predicate=current} '(' arguments+=GroundValue (',' arguments+=GroundValue)? ')'
    )
;

Removal returns Removal:
    'without' removed+=Removed (',' removed+=Removed)*
;

RemovedLiteral returns MemberFact:
    GroundLiteral {MemberFact.value=current} 'in' slot=DottedName
;

Removed returns Removed:
    RemovedLiteral
  | DottedName (
        {MemberFact.value=current} Content? 'in' slot=DottedName
      | {Claim.predicate=current} '(' arguments+=GroundValue (',' arguments+=GroundValue)? ')'
    )?
;

Expectation returns Expectation:
    'expect' ':' formula=Expression
;

ExpectedViolation returns ExpectedViolation:
    'expect' 'violation' 'of' violations+=Violation (',' violations+=Violation)*
;

/** It spells out a `DottedName`, which would take the dot before a quotation for its own. */
Violation returns Violation:
    quotation=(STRING | TEXT)
  | opposite=Multiplicity segments+=Word ('.' segments+=MemberWord)*
  | segments+=(Word | 'self') ('.' segments+=MemberWord)* ('.' quotation=(STRING | TEXT) | multiplicity=Multiplicity)?
;

Multiplicity returns Multiplicity:
    '[' lowerBound=(NUMBER | '*') ('..' upperBound=(NUMBER | '*'))? ']'
;

StateType returns StateType:
    stereotype=ID name=Word
    ('of' natures+=Word (',' natures+=Word)*)?
    ('(' ('instanceOf' | ':') types+=DottedName (',' types+=DottedName)* ')')?
    ('specializes' supertypes+=DottedName (',' supertypes+=DottedName)*)?
;
