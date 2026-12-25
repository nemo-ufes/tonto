grammar TontoAxioms

import "./grammar/facts";

/**
 * A document of axioms (docs/relational-extension.md, section 2.5.2). It
 * defines and constrains what an ontology declares, so it declares nothing.
 */
interface Axiomatization {
    name?: string
    ontology?: string
    statements: Statement[]
}

type Statement = Definition | Invariant | Conjecture | Context | Auxiliary | Constraint | Individual | Fact;

type Definition = TypeDefinition | RelationDefinition | ParameterizedEquation;

/** `Worker iff …` */
interface TypeDefinition {
    target: DottedName
    condition: Expression
}

/** `worksFor(e, o) iff …`, whose head reads as a claim until the `iff`. */
interface RelationDefinition {
    head: Claim
    condition: Expression
}

/** `total(o) = …`, which no attribute takes. It is read so that the answer can show the context to write. */
interface ParameterizedEquation {
    head: Claim
    value: Expression
}

interface Invariant {
    name?: string
    formula: Expression
}

/** What should follow from the axioms, and is none of them (docs/relational-extension.md, section 2.10.2). */
interface Conjecture {
    name?: string
    formula: Expression
}

interface Context {
    type: DottedName
    items: ContextItem[]
}

type ContextItem = Equation | Invariant | Conjecture | Constraint | Auxiliary;

/** `total = …`, for an attribute or an end of the context's type. */
interface Equation {
    member: string
    value: Expression
}

/** `unique a, b`, `disjoint a, b` or `acyclic e`. */
interface Constraint {
    form: string
    members: Member[]
}

interface Member {
    name: string
}

entry Axiomatization returns Axiomatization:
    {Axiomatization} ('axioms' name=Word 'of' ontology=MemberWord)? statements+=Statement*
;

/** Definitions and facts begin alike, so one rule reads the name and the next token decides. */
Statement returns Statement:
    Invariant | Conjecture | Context | Auxiliary | Constraint | Individual | ValueLedFact
  | DottedName (
        {TypeDefinition.target=current} 'iff' condition=Expression
      | {ValueFact.slot=current} '=' ExactValue
      | {MemberFact.value=current} Content? 'in' slot=DottedName
      | {Claim.predicate=current} '(' arguments+=GroundValue (',' arguments+=GroundValue)? ')' (
            {RelationDefinition.head=current} 'iff' condition=Expression
          | {ParameterizedEquation.head=current} '=' value=Expression
        )?
    )
;

Invariant returns Invariant:
    'invariant' name=MemberWord? ':' formula=Expression
;

Conjecture returns Conjecture:
    'conjecture' name=MemberWord? ':' formula=Expression
;

Context returns Context:
    'context' type=DottedName '{' items+=ContextItem* '}'
;

ContextItem returns ContextItem:
    Invariant | Conjecture | Constraint | Auxiliary | Equation
;

Equation returns Equation:
    member=Word '=' value=Expression
;

Constraint returns Constraint:
    form=('unique' | 'disjoint' | 'acyclic') members+=Member (',' members+=Member)*
;

Member returns Member:
    name=Word
;
