import { PARTHOOD_NATURE_PAIRS, signatureOf, TABLE_NATURE_NAMES } from '../validation/relation-nature-table.js';
import { RELATION_STEREOTYPES } from '../validation/relation-stereotypes.js';
import { STEREOTYPES, SUGGESTED_CLASS_STEREOTYPES } from '../validation/stereotype-model.js';

/**
 * The language in one page.
 *
 * Written for something that has to hold the whole language in its context
 * before writing any of it -- a person new to tonto, or a model doing the
 * same job. That was not possible while the taxonomy was a hundred listed
 * edges and the end-nature table five hundred pairs; it is now six principles
 * and twenty-three category signatures, which fits.
 *
 * The catalogs -- stereotype lists, nature names, association signatures --
 * are read off the tables, so those cannot drift from what the validator
 * enforces. The principles and the other prose are written. A sentence that
 * disagrees with the tables is a bug; the guide tests lock the ones that
 * already did.
 */

type Stereotype = keyof typeof STEREOTYPES;

const byKind = (kind: string): Stereotype[] => SUGGESTED_CLASS_STEREOTYPES
    .filter(stereotype => STEREOTYPES[stereotype].sortality === kind);

/**
 * The worked example, exported so a test can validate it: documentation that
 * does not parse is worse than none, and this is the first tonto anyone reads.
 */
export const SAMPLE = `/// Who buys what.
ontology sales

/// Someone who buys, or could.
kind Person
kind Product
role Customer specializes Person

relator Purchase {
    units: const number
    unitPrice: const number
    total: const number
    @mediation (purchases) [1..*] -- [1] (const buyer) Customer
    @mediation [0..*] -- [1] (const product) Product
}

kind Store {
    @begin openedOn: const date
    @end closedOn: const date [0..1]
}

@material relation Customer [0..*] -- buys -- [1..*] Product derivedFrom Purchase
`;

/** Axioms and a state of the worked example, which the same test evaluates. */
export const SAMPLE_AXIOMS = `axioms rules of sales

definition: Customer iff some purchases

context Purchase {
    definition: total = units * unitPrice
    invariant soldSomething: units > 0
}
`;

export const SAMPLE_STATE = `state Monday of sales {
    individual Ana, Bo: Person
    individual P1: Purchase {
        buyer = Ana
        product = individual Bread: Product
        units = 3
        unitPrice = 2.5
    }
    expect: Customer.instances = {Ana}
    expect: P1.total = 7.5
}
`;

/** Further states of the same file, which start from that one. */
export const SAMPLE_VARIANTS = `state LargerPurchase like Monday {
    P1.units = 4
    expect: P1.total = 10
}

state NothingSold like Monday {
    without P1
    expect: no Customer.instances
}
`;

const indented = (sample: string) => sample.trimEnd().split('\n').map(line => line && `    ${line}`).join('\n');

export function guide(): string {
    const parthood = [...PARTHOOD_NATURE_PAIRS]
        .map(pair => pair.split(':'))
        .filter(([whole, part]) => whole !== part)
        .map(([whole, part]) => `${whole} → ${part}`);
    return `# tonto in one page

Stereotype lists, nature names, and association signatures are generated
from the tables the validator reads. The principles are prose beside them.
Run \`tonto check <path>\` to validate, \`--json\` for machine-readable
diagnostics with their repairs.

## Shape of a file

${indented(SAMPLE)}

This is a one-file ontology: its header, \`ontology sales\`, then its
declarations. One file, nothing else to set up. How an ontology grows into
packages and files, and how it imports others, is under *Ontologies, packages
and files*.

\`//\` is an ordinary comment. A run of \`///\` lines immediately above a
declaration is that declaration's documentation, which an editor shows on hover
and on the declaration's completion proposals. The run ends at the first line
that is not a \`///\` line, blank lines included.

A tag says the same thing in another language, or gives a display name:

    /// Someone who buys, or could.
    /// @label Customer
    /// @label:pt-br Cliente
    /// @pt-br Alguém que compra, ou poderia.
    role Customer specializes Person

Prose runs until the first tag; \`@<lang>\` stays open over the untagged lines
after it; \`@label\` is one line. \`label { }\` and \`description { }\` are the
older spelling of the same two things, and \`tonto check --fix=legacy-text-block\`
converts them.

Write comments and documentation in the language of the modeled domain. Say
what an individual is, what a relationship means, or what happened; do not
describe a declaration as storing, tracking, capturing, or recording facts.
A model element is not a database record. For example, write \`A person's
contribution as an author of a published paper\`, not \`The relationship
recording a person's authorship of a published paper\`; write \`An invited
speaker delivered the keynote speech\`, not \`Records the invited speaker who
delivers a keynote speech\`. Such verbs are appropriate only when they name an
action or concept in the domain itself -- for example, a civil register really
does record a birth.

## Ontologies, packages and files

Three words, each for one thing:

- An **ontology** is what is published and imported: one namespace, one
  version. It is declared by its header, \`ontology sales\`, in its
  **ontology file**. Every ontology has exactly one ontology file, and an
  import names it.
- A **package** is a named part of one ontology. It organizes the
  declarations and says which may refer to which. It is never published or
  imported on its own.
- A **file** only holds text. Nothing but an ontology header makes an
  ontology: not a folder, a file name, a shared namespace or a
  \`tonto.json\`. A package with no header above it and no \`in\` is an
  error, \`package-without-ontology\`.

Ontology and package names are lower case, a package's a segment at a time:
\`university.people\`.

### One file, or several

A small ontology is a **one-file ontology**: the header, then its
declarations, as above. It has no packages.

When it outgrows the file, split it with the editor's *Split into an ontology
file and package* refactoring, \`tonto split <ontology-file>\`, or MCP's
\`tonto_split\`. Each moves the declarations into a **package file** and
leaves the header behind, now listing the ontology's packages after
\`bundles\`, each with the location of its package file:

    /// @namespace https://example.org/shop#
    ontology shop bundles
        core from <foundation/core.tonto>
        sales from <commerce/sales.tonto>

A package file says which ontology it is in, so it reads alone:

    package sales in shop
    use core
    role Customer specializes core.Person

Packages may also be written in the ontology file itself, after its header or
its \`bundles\` list; those need no \`in\`. An ontology file holds either
declarations or packages, never both. No folder layout is imposed, and no
public name changes when an ontology is split: importers name the ontology,
not its packages.

### Use a package, import an ontology

Packages are **used**; ontologies are **imported**.

Within one ontology, a package refers to another only through \`use\`, even in
one file. \`use core\` makes \`core.Person\` and \`Person\` available, and
\`use commerce.sales as sales\` adds a shorter qualifier. Identifiers are
unique across the whole ontology, used or not, because its packages share one
namespace.

Another ontology is imported by the location of its ontology file, under an
alias that qualifies its names:

    ontology clients
    import shop from <https://example.org/shop.tonto>
    role PreferredCustomer specializes shop.Customer

An importer sees the ontology's names, not its packages: \`shop.Customer\`,
however \`shop\` is divided. A \`use\` cannot reach a package of another
ontology, and a package file cannot be imported: import its ontology file.
\`import core\`, naming a package, is an error: write \`use core\`.

### Header, and every export

The \`///\` lines above the header describe the ontology. \`@namespace\` says
where its terms are published when it is exported to OWL -- an absolute IRI
ending in \`#\` or \`/\`. \`@version\`, \`@license\` and \`@creator\` (one line
each, the last repeatable) go into the exported header with its label and
prose:

    /// Who buys what.
    /// @label Sales
    /// @namespace https://w3id.org/shop/sales#
    /// @version 1.2.0
    /// @license https://creativecommons.org/licenses/by/4.0/
    /// @creator Ana Silva
    ontology sales

Every export of an ontology is written beside its ontology file and named
after the ontology, with its format's extension. The gUFO export is one
Turtle document per ontology, \`sales.ttl\`, with all its packages in its one
namespace; several ontologies are several documents, and nothing joins them. The plain OWL export, \`tonto owl\`, is the
same ontology with no reference to gUFO, \`sales.owl.ttl\`: the stereotypes are
not in it. Publishing on the web needs a hash namespace (ending in
\`#\`); a slash namespace is accepted for a local RDF preview.

### Diagrams

The separate \`tonto-view\` command renders \`.tonto\` models as SVG diagrams.
Saved \`.tontoview\` files hold diagram layout and display options. They live
under \`views/\` beside the model. Before changing a diagram, run
\`tonto-view --guide\` and follow it.

### The workspace and tonto.json

The **workspace** is the folder whose \`.tonto\` files are loaded and checked
together. It may hold several ontologies. \`tonto.json\` is its optional
settings file: its folder is a workspace root, in the editor as on the
command line, and its \`locations\` redirect import locations -- to a local
copy of a dependency, say. It never says which files make an ontology.

Builtin datatypes need no \`use\` or import. Checking never goes to the
network: run \`tonto fetch\` first. \`tonto fetch --publication\` and
\`tonto check --publication\` verify the original import locations with the
location mappings switched off.

## Class stereotypes

Ultimate sortal — supplies a principle of identity, tops its lineage, and no
two share an instance:
${byKind('ultimate-sortal').map(s => `  ${s} (${(STEREOTYPES[s].natures ?? []).filter(n => n !== 'objects').join(', ')})`).join('\n')}

Base sortal — specializes exactly one ultimate sortal:
${byKind('base-sortal').map(s => `  ${s} (${STEREOTYPES[s].rigidity})`).join('\n')}

Non-sortal — generalizes sortals, carries no identity of its own:
${byKind('non-sortal').map(s => `  ${s} (${STEREOTYPES[s].rigidity})`).join('\n')}

  class — states nothing; use \`of <natures>\` to say what it classifies

A class may be restricted with \`of\`: \`category Agent of functional-complexes\`.
\`isPowerType\` marks Cardelli's reading on a class restricted to types.

## Ontological natures

${Object.keys(TABLE_NATURE_NAMES).join(' · ')}

\`objects\` abbreviates functional-complexes, collectives and quantities.
A rigid type may classify anything; an anti-rigid one only what can change —
an endurant, or a process, whose constitution varies in time.

## What may specialize what

Six principles decide every case:

  1. A non-sortal takes no identity from a sortal.
  2. A rigid or semi-rigid type does not sit under an anti-rigid one.
  3. An ultimate sortal tops its lineage: it specializes no sortal.
  4. The two must share an ontological nature.
  5. Among anti-rigid types, an intrinsic condition cannot narrow one that
     depends on something else. A phase or phaseMixin may narrow only another
     intrinsic type; a role, roleMixin, historicalRole or historicalRoleMixin
     may narrow any anti-rigid type.
  6. Anti-rigidity needs an individual that can change: an endurant, or a
     process, whose constitution varies in time.

A \`phase\` comes in a partition: at least two, in a \`disjoint complete genset\`,
and that set holds phases and nothing else. One phase alone is not that
partition yet -- the one it alternates with may not have been written -- so
\`lone-phase\` only hints. A \`historicalRole\` holds because something
happened, so the event is named: its own \`@participation\`,
\`@creation\` or \`@termination\` in it, or a \`derivedFrom\` naming one written
where it happened (see Derived relations).

## Association stereotypes

Written \`@stereotype relation A [n] -- name -- [m] B\`, or inside a class body
with the source left out. Ends read source → target, except parthood, where
the diamond marks the whole.

A relation name belongs to its source class in either form: \`Person.worksFor\`
and \`Company.worksFor\` may coexist. It must be distinct from other relation
names, attributes and named ends owned by the same class. Qualify a bare
relation reference with its source class when the name alone is ambiguous.

Names are lower-camel-case verbal phrases read from source to target. A
modeled \`event\` has occurred, so name an \`@participation\` toward an event in
the past: \`Person -- delivered -- KeynoteSpeech\` or
\`Person -- participatedIn -- Conference\`. Do not write \`delivers\` or
\`participatesIn\`. A participation in a \`process\` may use the present when the
process may still be unfolding: \`Baker -- performs -- Baking\`.

A link to a completed event remains part of the participant's history. A
termination event remains in the endurant's history too. Its event end is \`addOnly\`, so it cannot be removed; use \`const\` when the
event links are fixed by the domain. A fixed cardinality calls
for \`const\`, since \`addOnly\` has nothing to add. Its source should be a
rigid type such as \`Person\`: a \`Student\` may cease to be one while still
being the person who graduated. The temporal role held at the event is a
separate claim. \`historical-event-source-can-lapse\` warns when a lasting
event link instead starts at a type whose membership can end.

${RELATION_STEREOTYPES.map(s => `  @${s.padEnd(20)} ${signatureOf(s)}`).join('\n')}

The three event-parthood stereotypes answer different decomposition criteria:

- \`@structural\` is for an event that belongs to the definition of the whole,
  such as a goal in a soccer match.
- \`@temporal\` is only for a maximal temporal segment projected from the whole
  by an external temporal scheme: a clock interval, a duration, or a temporal
  relation to another event. The portions of a day-long meeting before and
  after noon are temporal segments; an event part does not become
  \`@temporal\` merely because it occupies some of the whole's duration.
- \`@participational\` is for a maximal portion projected by exclusive
  dependence on one endurant, such as John's participation in a meeting. Its
  \`@participation\` has maximum \`1\` at the participant end. One participant
  means one participation that requires it: a portion that a \`Person\` and a
  \`Message\` must each take part in has two, and
  \`participational-portion-two-participants\` says so. Different participants
  determine disjoint portions under that criterion.

## Derived relations

A \`@material\` relation holds because an extrinsic aspect connects its ends:
usually a relator that binds both, or an extrinsic mode that inheres in one and
depends on the other. A \`@comparative\` relation holds because of the qualities
of what it relates. \`derivedFrom\` says which, after the target:

    @material relation Customer [0..*] -- buys -- [1..*] Product derivedFrom Purchase
    @comparative relation Person [0..*] -- tallerThan -- [0..*] Person derivedFrom Height

A material relation is derived from one relator that mediates both ends, or
from one extrinsic mode inhering in one and depending on the other; a
comparative one from qualities or intrinsic modes that characterize both. No
other relation is derived from anything. An inverse is the same association
read backwards, so when one material declaration names its ground, its inverse
need not repeat the \`derivedFrom\` clause.

A material end can be narrower than its mediation. If Ownership mediates a
Vehicle and ownsCar requires a Car, only ownerships of cars qualify. Tonto
warns so you can decide whether all vehicles should qualify instead.

With one exact mediation to each distinct end, the material multiplicities
are derived too. For \`R [rPerS] -- [sPerR] S\` and
\`R [rPerT] -- [tPerR] T\`, the \`S\`s per \`T\` are at most
\`rPerT * sPerR\`, and at least the lower bound of \`sPerR\` when a \`T\` must
have a relator (otherwise none): two relators may bind the same pair, so the
lower bounds do not multiply. The \`T\`s per \`S\` are derived the same way.
A written multiplicity no count could share with the derived one is an error;
one admitting counts the mediations rule out is a warning; a narrower one is a
constraint of the relation's own, and only noted.
When both material ends have the same type, two exact mediations distinguish
their roles: the mediation written first supplies the source, and the one
written later supplies the target. A declaration that says \`inverseOf\`
reads the same association backwards, so it takes them the other way round.

A historical role is derived the same way, from what happened. Name the
participation, creation or termination that makes one, written where it
happened, after what the role specializes:

    @participation relation Person (const) [1..*] -- graduatedIn -- [0..*] (addOnly) Graduation
    historicalRole Graduate specializes Person derivedFrom Person.graduatedIn

Naming the event, \`derivedFrom Graduation\`, is enough where only one such
relation reaches it, and a narrower event type is read for that type:
\`historicalRole BornInBrazil specializes Person derivedFrom BirthInBrazil\`
derives from a creation written into \`Birth\`. Only a historical role is
derived this way: what happened stays happened, so it never lapses.

## Parthood

The diamond states parthood and marks the whole: \`<>--\` puts it at the source,
\`--<>\` at the target. A parthood stereotype needs one. The bound beside an
end counts instances of that end's type for each instance at the opposite end.
So the bound at the whole end counts how many wholes each part may belong to:
\`[0..1]\` allows no whole or one, while \`[1]\` (also the omitted bound)
requires exactly one. A bound above one there allows sharing. The bound at the
part end counts how many parts each whole has.
\`const\` at the part end says the whole cannot come to have a different part;
with a lower bound of one that is an *essential* part -- but only if the whole
is rigid. Under a \`role\` or a \`phase\` the same words say the part is fixed
while the individual plays it, which is an *immutable* part. \`const\` at the
whole end reads the other way round: inseparable, or immutable-whole.

A quantity is extensional -- change a part and it is a different portion -- so
every part of one is essential: the part end is \`const\`, there is exactly
one sub-quantity of a kind, and it is never shared. For each declared kind,
Tonto requires a collective to have exactly one sub-collection, with \`[1]\` at
the part end. Whether its *members* are essential is the model's to say, by
writing \`const\` at the member end or not.

Most parthood stays within one nature. These crossings are admitted:

${parthood.map(pair => `  ${pair}`).join('\n')}

## Multiplicity and end decorators

Use \`[n]\` for exactly \`n\`, or \`[lower..upper]\` for a range; \`*\` means
unbounded, so \`[*]\` is shorthand for \`[0..*]\`. An omitted multiplicity
means exactly one. For parthood, the whole-end bound counts wholes per part,
and the part-end bound counts parts per whole. An end is written in
parentheses: the flags first, then a name, then what it draws from --
\`(const father)\`, \`(addOnly children)\`,
\`(staff subsets Team.members)\`. The flags are written in the order
\`const addOnly\`.

\`const\` says the links or values cannot change. \`addOnly\` says they can
only grow: at every later time, everything linked or valued before is still
there, though more may have been added. For an optional single value or link,
this allows it to go from absent to present once, but never to be removed or
replaced. The multiplicity must still hold at every time. A fixed
multiplicity leaves nothing to add, so \`const\` is the meaningful flag there.

\`addOnly\` does not say that additions come last in an ordered collection. It
preserves membership; it does not say the earlier sequence is a *prefix* of
the later one. That stronger claim is what the process axiom makes, and tonto
has no end modifier for it. \`ordered\` and \`derived\` are attribute flags.

An end belongs to the classifier at the *opposite* end. A concert keeps
its performers when it ends. Its current reviewer can change. Use
\`const\` when the relation fixes the partners, as event participation
does at completion. An event, situation or abstract individual can
gain or lose other associations without changing intrinsically.

For an ordinary association between two intrinsically immutable
individuals, each pair is fixed while both qualify unless an external
ground is supplied. A completed conference keeps its theorems. A theorem
can be presented at further conferences. A subset can change within a
fixed set, as a committee's chair rotates among its members.

\`@characterization\`, \`@mediation\` and \`@externalDependence\` express
existential dependence. An aspect cannot lose what it depends on.
\`@historicalDependence\` fixes what the dependent owes to its past.

## Attributes, and when an individual began

An attribute is \`name: modifiers Type [n]\`, the modifiers being \`ordered\`,
then \`const\` or \`addOnly\`, then \`unique\`, then \`derived\`, written in front of the type.
\`const\` and \`addOnly\` are alternatives: the first says nothing changes and
the second says nothing is taken away, so both is the second said twice.
\`unique\` says that no two instances of the class share a value, as in
\`chassisNumber: const unique string\`. It is what a maximum of one at the opposite end says of an
association. Whoever has no value clashes with nobody. It is not UML's
\`{unique}\`, which excludes repetitions within one collection. That a combination of several
attributes or ends is unique goes in an axiom. Two stereotypes may precede the name:

### Datatypes and values

An attribute's type is a datatype or an enumeration. The built-in datatypes
are \`string\`, \`number\`, \`boolean\`, \`date\`, \`time\` and \`datetime\`;
they are available in every file without a \`use\` or \`import\`. Use them for
text, numbers, truth values, calendar dates, times of day and date-times.
\`number\` allows decimal values.

Declare a \`datatype\` for a value with components, and an \`enum\` for a
closed set of named values:

    datatype Address {
        street: const string
        city: const string
    }
    enum Color { red, green, blue }
    kind House {
        address: Address
        exteriorColor: Color
    }

A datatype describes values, not concrete individuals. Its attributes are
components of the value, so write each one with \`const\` before its type, as
in \`street: const string\` above. An address with a different street is a
different value. Use an attribute when a value describes a property of an
individual; a relation to a datatype or enumeration is also possible, but
usually says the same property less directly.

The values of an enumeration are exactly its own literals, so it specializes no datatype
and no other enumeration. Where a more specific class admits only some of them, keep the
type and write an axiom, \`invariant: exteriorColor in {red, green}\`. An \`abstractum\` can
group enumerations and datatypes: \`enum Color specializes Shade { red, green, blue }\`. The
literals and values are then instances of \`Shade\`, and a state writes \`shade = Color.red\` for an
end typed by it. Never declare an individual for each literal.

  @begin   the instant the individual began to exist
  @end     the instant it ceased to

They are for concrete individuals -- everything but the abstract ones, a
high-order \`type\` included, since a type is an endurant too. Both are
\`const\`: when something began does not change, and neither does when it
ended. \`@end\` is \`[0..1]\` on anything that may still be going on -- an
endurant that exists, a process unfolding, a situation obtaining -- and
\`[1]\` on an event, which has ended. Both stereotypes on one attribute says
the individual is instantaneous.

An event and a situation change in no other way either, so every intrinsic
property of one is \`const\`, and an aspect of one is not reified: what would
have been a \`quality\` or an \`intrinsicMode\` characterizing it is written as
those properties. A situation accumulates parts, which is \`addOnly\`. Outward
histories may accumulate too: what later stands in a situation, what it
triggers, or what an event brings about changes the world around the settled
individual, not that individual itself.

A value is the same: a datatype's attributes are its components, and an
address with another street is another address, so each is \`const\`.

Nothing requires them. A class that never says when its instances began is
well formed, and no check asks it to.

## Axioms and states (preview)

A \`.tonto\` file declares types, relations and attributes. What they cannot
say goes in an \`.axioms\` file: when someone is a customer, how a total is
computed, what is impossible. A \`.state\` file describes one situation to try
them on. Conditions, equations and individuals are errors in a \`.tonto\` file.
These are axioms of the ontology above:

${indented(SAMPLE_AXIOMS)}

And this is a state of it:

${indented(SAMPLE_STATE)}

The state is valid. In it, \`Customer.instances\` is \`{Ana}\` and \`P1.total\` is
\`7.5\`. \`buys(Ana, Bread)\` is \`true\`, because \`buys\` is derived from purchases.

An axiom has one of four forms:

- **The definition of a type.** \`definition: Customer iff ...\` says that exactly
  the people who meet the condition are customers. The declaration stays in the
  ontology. An ultimate sortal takes no definition.
- **The definition of a relation.** \`definition: worksFor(e, o) iff ...\` names the
  source, then the target. Any relation but an \`@instantiation\` can have one, and it
  still has to satisfy its stereotype and multiplicities. A
  \`@material\` relation with a \`derivedFrom\` seldom needs
  one, since its relator already settles which pairs are related. A
  \`@comparative\` one does, to say which comparison it makes.
- **The definition of an attribute or a named end**, in the \`context\` of the
  class that owns it: \`definition: total = ...\`.
- **An \`invariant\`** for every instance of its context. Its name is optional.
  Outside a context, bind each variable:
  \`invariant: all p: Purchase | p.units > 0\`. In a context, \`unique a, b\` and
  \`acyclic e\` can be the whole formula: \`invariant: unique buyer, product\` says that no
  two purchases have a buyer and a product in common, and \`acyclic parent\` that no chain
  of parents comes back. For one attribute, write \`unique\` where it is declared.

A \`conjecture\` is written like an invariant and is no axiom. It says what you
believe follows from the axioms, as in
\`conjecture onePurchase: all c: Customer | #c.purchases <= 1\`, and it constrains
nothing. A valid state in which it is false refutes it: \`conjecture-refuted\`,
a warning at the state and at the conjecture, says so at each check, until a state that refutes it has \`expect violation of\` it. Use one to find out whether an invariant is
needed, and not to impose anything. That no state refutes it proves nothing.
\`tonto prove sales.tonto\`, or \`tonto_prove\`, asks the theorem prover Vampire, if it
is installed. The answer for each conjecture is \`proved\`, with the axioms that the
proof uses, \`refuted\`, with a state in which it is false, or \`undecided\`. If the axioms
contradict each other, it says so instead, since anything follows from those.
When installed, Z3 helps with calculations and cvc5 with finite sets and cardinalities.
It evaluates the saved states first. One that satisfies the axioms refutes a conjecture that is
false in it, and shows that what it has is possible, so the prover is asked only the rest.

An \`independence\` claim says that the axioms leave something open on purpose, as in
\`independence severalPurchases: some c: Customer | #c.purchases > 1\`. It constrains nothing
either. \`tonto prove\` finds it \`independent\` if there is a state in which the formula is true and one
in which it is false, and shows both. If the axioms settle the formula, the claim is \`not independent\`, and the
answer says which way and by which axioms, and gives the \`conjecture\` to write instead if these are right. One state shows only one side, so no check reports it.

To see what the axioms say, let Vampire give examples. \`tonto examples sales.tonto\`, or
\`tonto_examples\`, finds for each invariant a state that the axioms allow and the smallest change to it that
this invariant forbids, and for each definition a state with an instance or a value of it. If a
state has something that should be impossible, an axiom is missing. If a change that is forbidden
should be allowed, the invariant is too strong. The answer also says which
invariants follow from the others or say nothing. Write such an invariant as a \`conjecture\` to
keep it as a test that constrains nothing. \`--axiom=<name>\` asks about one,
\`--where=<formula>\` asks for a state in which a formula is true, and \`--write\` saves the states as tests.

The hint \`invariant-redundant\` marks an invariant that follows from the declarations or from other
axioms, as \`#stars >= 1\` does where \`[2..*]\` is declared. It looks at one individual at a time.

\`type-always-empty\` warns that the axioms leave a type without any possible
instance, and names those that do. Correct one of them. The check looks at one
individual at a time, so its silence is no proof that a type can have instances.
\`tonto prove\` looks at whole states. It names each type that none can have an instance of, each
relation and attribute that can have no value, and the axioms that exclude it together, each of which the
conflict needs.

Define each element at most once. Axioms reach only what has a
name, so name the ends, as in \`(const buyer)\`. In a state, an end without a name goes by its type,
as in \`P1.product\` for an end at \`Product\`, unless something else could be meant. In a context, a bare name such
as \`units\` is read from \`self\`, the instance in question. A path gives a set,
without repetitions: \`purchases.product\` is everything that a customer bought.

  C.instances, x.types         the instances of a type, the types of x
  C(x), worksFor(x, y)         x is a C, the pair is related
  some E, no E, one E, #E      E has members, has none, has one; how many
  x in E, E subsets F          membership, inclusion; = and != compare sets
  E disjoint F                 no member in common, so also where one is empty
  E + F, E - F, E & F          union, difference, intersection
  a + b, a - b, a * b, a / b   arithmetic, when the operands are numbers
  { x: C | ... }, E[C]         the instances of C that qualify, those of E in C
  sum x: E | x.price           adds a number for each x; also min, max
  all x: C | ...               for each instance of C; also some, no, one
  all x: E | ...               for each value of E, as in all b: order.items | ...
  not, and, or, implies, iff   from the tightest to the loosest
  parent+, parent*             one or more steps, zero or more steps
  E else F                     F where E has no value
  let n = E | ...              a name for part of an expression

A sum has a variable because \`items.price\` is a set, in which equal prices are one. It ends before
a comparison, and needs parentheses before anything else: \`(sum i: items | i.price) + shipping\`.

Text is \`"trails"\`, a date \`date "2026-01-31"\`, an enumeration literal
\`Color.red\`, and a value of a datatype
\`Address { street = "Rua Sete", city = "Vitória" }\`. Where a value is optional,
say what holds without it, with \`some e and\`, \`some e implies\` or \`else\`.

A variable takes its values after a colon, from a type or from any other expression. Use \`in\` to
test for a member, as in \`all p: Person | p in team.members\`. In a state, \`individual Ana: Person\`
says the same as \`individual Ana instanceOf Person\`, and in an ontology
\`kind Lion (: Species)\` the same as \`kind Lion (instanceOf Species)\`.

In a state, leave out the name of an individual that nothing else refers to. One can also be declared where it is
used, as \`Bread\` is above. \`individual: Person\` is a new person each time.
One declaration can introduce several individuals, as in \`individual Ana, Bo: Person { age = 30 }\`. Separate facts on
one line with commas.

A state is complete: what neither its facts nor the definitions give is not the
case. Give every mandatory value, and leave out what is defined.
\`Ana.purchases = {P1}\` says that this is all, \`P1 in Ana.purchases\` that it is
one of them. A fact about something defined, such as \`P1.total = 8\`, is checked
against the definition and supplies nothing. Individuals and facts that belong
to every state go in the axioms.

Some conditions hold in every ontology, so do not write them as invariants. Nothing
is a part of itself, constitutes itself, inheres in itself or depends historically on
itself, directly or through others. A relator binds at least two individuals, also where two of its ends
could name the same one, and an extrinsic mode depends on something other than its
bearer. With \`@begin\` and \`@end\` of type \`date\` or \`datetime\`, nothing ends before it
begins, the parts of an event lie within its time, and a participant exists at
some time during the event.

A person or a loan need not exist for good, whether or not the ontology says when it ends. Write \`former individual Rosa: Person\` in a
state for someone who has died, or give a value for an attribute with \`@end\`, which says the same with a date. A person with a \`deathDate\` is not
in \`Person.instances\`, no \`p: Person\` stands for them, and a returned loan is not in \`copy.loans\`. What is past
stays: they are still in \`race.runners\`, and their \`const\` attributes can be read there, as in
\`race.runners.deathDate\`. So a test such as \`no loan.returnedOn\` says nothing. A planned end is an attribute
without \`@end\`, such as \`dueOn\`. Say with events what has to be remembered, as who was a player at the time of a match:
a signing and a departure, each with its date.

A process with a value for its \`@end\` attribute is complete. It stays an instance of its types, so its phases can be
defined by it: \`definition: Complete iff some finishedAt\`. It keeps what is past: the events that constitute it, what it
depends on historically and its \`const\` attributes. Nobody takes part in it any more, and the attributes that can change have no
value, so multiplicities count and require only what goes on. Who took part is said by its events, as in
\`baking.kneadings.kneaders\`.

Write \`ontology sales axioms rules\` to check \`rules.axioms\` beside the ontology
file with every state. List several by name, as in \`axioms pricing, eligibility\`.
In an ontology with packages the clause follows the last bundle entry. An ontology that imports
\`sales\` gets these axioms too, and writes \`sales.Ana\` for their individual
\`Ana\`. \`tonto check\` and MCP's
\`tonto_validate\` check names, syntax and types, and whether each state
satisfies the axioms. To ask what holds in a state, use
\`tonto evaluate sales.tonto monday.state --query=Customer.instances\`, or
\`tonto_evaluate\`. Try each axiom on a state that should satisfy it and on one
that should not. Fifteen of the patterns that \`tonto patterns\` lists are axioms with two
such states, for example \`defined-role\`, \`unique-in-context\` and \`no-overlap\`.

A state can say what it should give. \`expect: F\` takes a formula that has to hold in it.
What a state violates is an error, unless it expects that. A state that should not
satisfy the axioms says which one it breaks, \`expect violation of soldSomething\`.
Quote one that has no name as it is written, \`expect violation of "unique email"\`,
with its class if two have the same, \`Person."age < 130"\`. Write a multiplicity
with the end or attribute that has it, \`expect violation of Purchase.items [1..*]\`,
or before the name of the opposite end if its own has none, \`[1..*] Loan.borrower\`. Another
rule of the language goes by its code, \`"disjointness-violated"\`. That
violation is then no error, and any other still is. After the name of a
conjecture, it says that this valid state refutes it.

A file can hold several states, each with a name of its own, and every check evaluates them all. To
evaluate one, add \`--state=Monday\`. With \`like\` in place of \`of\`, a state is a variant of another one in
the same file:

${indented(SAMPLE_VARIANTS)}

A variant starts from the individuals, types and facts of the other state, and neither of the two is the
later one. Declare new individuals in it, and use those of the other state without declaring them again. \`=\` and \`no\` replace every
value that the other state gives to that attribute or end, and \`in\` adds one. \`without\` leaves out an
individual with all that is said of it, as in \`without P1, Bo\`, or a single fact, in the words in which one
would give it, as in \`without P1 in Ana.purchases\`. What is defined is computed again. What only follows from
other facts cannot be left out, so leave those out. What the other state expects is not taken over. To test
an axiom, write one state that satisfies it and a variant that changes just enough to break it.

\`tonto datalog sales.tonto\` writes an ontology with its axioms as a program for
the Datalog engine Soufflé, and \`tonto datalog monday.state\` one with the facts
of a state. \`tonto alloy\` writes a model for the Alloy Analyzer, which looks for
situations that the axioms admit. \`tonto tptp sales.tonto --query=F\` writes
axioms for a theorem prover other than the one that \`tonto prove\` runs. \`tonto smtlib sales.tonto --write\`
writes a finite-set problem for cvc5. Without a query the prover is asked for the conjectures, and Alloy looks for a
counterexample to each, and for both states of an \`independence\` claim. For MCP
these are \`tonto_translate\`. \`tonto gufo\` and \`tonto owl\` read the axioms
too. A definition becomes part of the ontology where OWL can state
it, and with \`--snapshot\` the SHACL shapes check a graph against every axiom.

## Further modeling cautions

A role is founded on a relationship that may cease to exist: an \`Employee\`,
for example, is an \`Employee\` while an employment holds. Model it as a \`role\`
and name the relator behind it. A \`subkind\` is a rigid subdivision. When a
relator mediates what is modeled as a \`subkind\`, \`subkind-founded-on-relator\`
signals that the model may be treating a relationship-dependent type as
rigid. A relator binds at least two things.

A non-sortal needs an \`of\` clause naming the natures it classifies. When
\`non-sortal-natures-unstated\` applies, its repair can suggest natures from
the types beneath it.

### Parthood chains

Required parthood must not continue forever. \`parthood-descends-forever\`
reports a chain in which every whole requires another part; for example,
a required part of every node, recursively. \`parthood-climbs-forever\` reports
a chain in which every part requires another whole. A tree can have a root
with no parent and leaves with no children: \`[0..1] <>-- [*]\`.

### Inherited references

Within a class, \`subsets parts\` and \`specializes hasPart\` can refer to
inherited declarations; the nearest declaration in the inheritance chain is
used. If two inheritance branches declare the same name without relating
those declarations, qualify the reference, for example
\`ComplexPhysicalObject.parts\`. \`short-reference-ambiguous\` reports this
ambiguity.

An attribute that a class inherits can be declared again to narrow it. It is
still the same attribute, with the same values:

    kind Document {
        expiresOn: const date [0..1]
    }
    subkind Passport specializes Document {
        expiresOn: const date
    }

A document may have an expiry date, and a passport must have one. Write the
inherited type or one that specializes it, a multiplicity within the
inherited one, and the same flags. An attribute that means something else
needs another name.

An end with the name of an inherited one is another end, since it belongs to
another association. Say how the two relate, with \`subsets\` or
\`redefines\`, or give it another name.

### Changing qualities and optional bounds

A quality whose value changes over time can remain one quality; a changing
value alone does not imply multiple qualities. When appropriate in the domain,
model an act of measurement as an event or the value during a period as a
situation.

A lower bound of zero means the relationship is allowed to be absent. It
does not mean that the relationship exists but its value is unknown:
\`[0..1]\` permits zero or one link, and \`[0..*]\` permits zero or more.

### Legacy syntax and corrections

End modifiers are written in parentheses, such as \`(const father)\` or
\`(addOnly children)\`, not in braces. For attributes, modifiers precede the
type, as in \`nicknames: ordered string [*]\`.

\`mode\` is deprecated. Use \`intrinsicMode\` or \`extrinsicMode\` when one of
those natures is meant, or a \`category\` with the appropriate \`of\` clause when
the class spans them. The \`deprecated-stereotype\` diagnostic offers a
replacement supported by the model.

When an unresolved name is close to one already in scope, prefer the
suggested correction—for example, \`Person\` for a one-letter misspelling—
over creating a new declaration.
`;
}
