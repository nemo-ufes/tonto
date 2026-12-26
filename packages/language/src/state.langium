grammar TontoState

import "./grammar/facts";

/**
 * One population of an ontology (docs/instances-extension.md, section 1),
 * with the types that it introduces.
 */
interface StateDescription {
    name: string
    ontology: string
    items: StateItem[]
}

type StateItem = StateType | Individual | Fact | Expectation | ExpectedViolation;

/** `expect: Customer.instances = {Ana}`, which a fact cannot begin like. The colon tells it from the claim `expect(Ana)`. */
interface Expectation {
    formula: Expression
}

/** `expect violation of adult, "age < 130", "multiplicity-violated"` */
interface ExpectedViolation {
    violations: Violation[]
}

/**
 * The name of an invariant or a conjecture, or in quotation marks the text of
 * an axiom without a name or the code of a rule of the language. A name before
 * a text is that of the class that the axiom is about.
 */
interface Violation {
    segments: string[]
    quotation?: string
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
    'state' name=MemberWord 'of' ontology=MemberWord '{' items+=StateItem* '}'
;

StateItem returns StateItem:
    Expectation | ExpectedViolation | StateType | Individual | ValueLedFact
  | DottedName (
        {ValueFact.slot=current} '=' ExactValue
      | {MemberFact.value=current} Content? 'in' slot=DottedName
      | {Claim.predicate=current} '(' arguments+=GroundValue (',' arguments+=GroundValue)? ')'
    )
;

Expectation returns Expectation:
    'expect' ':' formula=Expression
;

ExpectedViolation returns ExpectedViolation:
    'expect' 'violation' 'of' violations+=Violation (',' violations+=Violation)*
;

/** It spells out a `DottedName`, which would take the dot before a quotation for its own. */
Violation returns Violation:
    segments+=(Word | 'self') ('.' segments+=MemberWord)* ('.' quotation=(STRING | TEXT))? | quotation=(STRING | TEXT)
;

StateType returns StateType:
    stereotype=ID name=Word
    ('of' natures+=Word (',' natures+=Word)*)?
    ('(' 'instanceOf' types+=DottedName (',' types+=DottedName)* ')')?
    ('specializes' supertypes+=DottedName (',' supertypes+=DottedName)*)?
;
