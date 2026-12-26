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

type Statement = Definition | Invariant | Conjecture | Independence | Context | Auxiliary | Individual | Fact;

/**
 * `definition: Worker iff …` or `definition: worksFor(e, o) iff …`. A head
 * without arguments is that of a type. One with `=` is read only so that the
 * answer can show the context in which an attribute gets its equation.
 */
interface Definition {
    head: Claim
    operator: string
    body: Expression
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

/** What the axioms should leave open: some states make it true and others false (docs/relational-extension.md, section 2.10.3). */
interface Independence {
    name?: string
    formula: Expression
}

interface Context {
    type: DottedName
    items: ContextItem[]
}

type ContextItem = Equation | Invariant | Conjecture | Independence | Auxiliary;

/** `definition: total = …`, for an attribute or an end of the context's type. */
interface Equation {
    member: string
    value: Expression
}

/**
 * `unique a, b` or `acyclic e`: the whole formula of an invariant, a conjecture
 * or an independence claim in a context. It is about the members of its type
 * themselves, so nothing takes it for an operand.
 */
interface MemberProperty extends Expression {
    form: string
    members: Member[]
}

interface Member {
    name: string
}

entry Axiomatization returns Axiomatization:
    {Axiomatization} ('axioms' name=Word 'of' ontology=MemberWord)? statements+=Statement*
;

/**
 * A definition without its first word begins like a fact, so one rule reads
 * the name and the next token decides. It is read so that the answer can say
 * what to write, and so that nothing else has to go without it.
 */
Statement returns Statement:
    Definition | Invariant | Conjecture | Independence | Context | Auxiliary | Individual | ValueLedFact
  | DottedName (
        {Claim.predicate=current} {Definition.head=current} operator='iff' body=Expression
      | {ValueFact.slot=current} '=' ExactValue
      | {MemberFact.value=current} Content? 'in' slot=DottedName
      | {Claim.predicate=current} '(' arguments+=GroundValue (',' arguments+=GroundValue)? ')'
        ({Definition.head=current} operator=('iff' | '=') body=Expression)?
    )
;

Definition returns Definition:
    'definition' ':' head=DefinitionHead operator=('iff' | '=') body=Expression
;

DefinitionHead returns Claim:
    predicate=DottedName ('(' arguments+=GroundValue (',' arguments+=GroundValue)? ')')?
;

Invariant returns Invariant:
    'invariant' name=MemberWord? ':' formula=Claimed
;

Conjecture returns Conjecture:
    'conjecture' name=MemberWord? ':' formula=Claimed
;

Independence returns Independence:
    'independence' name=MemberWord? ':' formula=Claimed
;

Claimed returns Expression:
    MemberProperty | Expression
;

Context returns Context:
    'context' type=DottedName '{' items+=ContextItem* '}'
;

ContextItem returns ContextItem:
    Invariant | Conjecture | Independence | Auxiliary | Equation
;

Equation returns Equation:
    ('definition' ':')? member=Word '=' value=Expression
;

MemberProperty returns MemberProperty:
    form=('unique' | 'acyclic') members+=Member (',' members+=Member)*
;

Member returns Member:
    name=Word
;
