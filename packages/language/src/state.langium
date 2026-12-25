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

type StateItem = StateType | Individual | Fact;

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
    StateType | Individual | ValueLedFact
  | DottedName (
        {ValueFact.slot=current} '=' ExactValue
      | {MemberFact.value=current} Content? 'in' slot=DottedName
      | {Claim.predicate=current} '(' arguments+=GroundValue (',' arguments+=GroundValue)? ')'
    )
;

StateType returns StateType:
    stereotype=ID name=Word
    ('of' natures+=Word (',' natures+=Word)*)?
    ('(' 'instanceOf' types+=DottedName (',' types+=DottedName)* ')')?
    ('specializes' supertypes+=DottedName (',' supertypes+=DottedName)*)?
;
