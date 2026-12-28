import type { SimulationHistory } from '../state/simulator.js';

/** The files of an example about axioms or states. The problem can be in any of them. */
export interface AxiomExample {
    ontology: string;
    /** Further `.tonto` files, by their paths or by the locations that they are retrieved from. */
    others?: Record<string, string>;
    axioms?: string;
    state?: string;
    /** Checked through its last position. */
    history?: SimulationHistory;
    /** The ontology that lists the axioms, which can be an imported one. */
    listed?: string;
}

const NAMES = 'Axioms: documents and names', VALUES = 'Axioms: values and conditions', DEFINITIONS = 'Axioms: definitions',
    CONSTRAINTS = 'Axioms: constraints', LEVELS = 'Axioms: types of types', LIMITS = 'Axioms: limits of the preview',
    STATES = 'States', HISTORIES = 'Histories';

const clinic = 'ontology clinic\nkind Patient { name: string }';
const hiring = 'ontology hiring\nkind Person\nkind Company\nrelation Person [*] -- worksFor -- [*] (employers) Company';
const people = 'ontology people\nkind Person { age: number }';
const adults = 'ontology people\nkind Person { age: number }\nphase Adult specializes Person';
const ages = 'ontology people\nkind Person { age: number }\nphase Child specializes Person\nphase Adult specializes Person\n';
const products = 'ontology shop\nkind Product { price: number weight: number [0..1] }\nkind Order\nrelation Order [*] -- contains -- [1..*] (products) Product';
const team = 'ontology sports\nkind Player { shirtNumber: number }\nkind Team\nrelation Team [*] -- fields -- [*] (players) Player';
const heights = `ontology people
kind Person { age: number }
quality Height {
    centimeters: number
    @characterization (height) [1] -- [1] (const bearer) Person
}
@comparative relation Person [*] -- tallerThan -- [*] Person derivedFrom Height`;

const races = 'ontology races\nkind Person\nevent Race\n@participation relation Person (const runners) [*] -- ranIn -- [*] (addOnly races) Race';
const fleet = 'ontology fleet\nkind Bicycle\ntype Style\n@instantiation relation Bicycle [*] -- hasStyle -- [*] Style';

// What the simulator writes, without the names that nothing here reads.
type State = SimulationHistory['states'][number];
const individual = (nature: string) => (id: string, status: string, type: string) => ({ id, nature, status, classes: [type], values: {} });
const person = (id: string, type = 'races::Person') => individual('endurant')(id, 'mutable', type);
const event = (id: string, status: string, type = 'races::Race') => individual('event')(id, status, type);
const abstract = (id: string, type: string) => individual('abstract')(id, 'timeless', type);
const link = (name: string, source: string, target: string, ends = 'races::Person->races::Race:participation') =>
    ({ relation: `rel:${ends}:${name}`, source, target, status: 'settled' });
const style = (name: string, stereotype = 'subkind') => ({ id: 'fleet::' + name, stereotype, declared: false, classes: ['fleet::Style'], values: {} });
const signature = (supertypes: Record<string, string>) =>
    ({ schema: { classes: Object.entries(supertypes).map(([name, parent]) => ({ id: 'fleet::' + name, supertypes: ['fleet::' + parent] })) } });
const byId = <T extends { id: string }>(entries: T[]) => Object.fromEntries(entries.map(entry => [entry.id, entry]));
const state = (individuals: State['individuals'][string][], links: State['links'] = [], types: State['types'][string][] = []): State =>
    ({ individuals: byId(individuals), types: byId(types), links });

/**
 * The rules about axioms, states and histories. Like those about a model, each
 * has the smallest example that trips it, which `catalog()` checks.
 */
export const AXIOM_CASES: ReadonlyArray<readonly [code: string, group: string, rationale: string, example: AxiomExample]> = [
['axioms-without-ontology', NAMES, 'Axioms are about the types of one ontology, and nothing in this document says which. Begin with "axioms admissions of clinic", or list the file in the ontology header.',
 { ontology: clinic, axioms: 'invariant admitted: some Patient.instances' }],
['unknown-ontology', NAMES, 'The header names an ontology that no ontology file of this workspace declares. Correct the name, or move the document into the workspace of its ontology.',
 { ontology: clinic, axioms: 'axioms admissions of hospital\ninvariant admitted: some Patient.instances' }],
['ambiguous-ontology', NAMES, 'Several ontology files of this workspace declare the ontology that the header names, so its types could be those of either. Give the ontologies distinct names, or put a tonto.json in the folder of one of them to make it a workspace of its own.',
 { ontology: clinic, others: { 'archive/clinic.tonto': 'ontology clinic\nkind Patient' }, axioms: 'axioms admissions of clinic\ninvariant admitted: some Patient.instances' }],
['imported-axioms-invalid', NAMES, 'An import brings along the axioms that the imported ontology declares. There is an error in them, so nothing can be concluded from them here either. Correct it in the file that the message names.',
 { ontology: '/// @namespace https://example.org/hiring#\nontology hiring\nimport people from <people.tonto>\nkind Company', others: { 'people.tonto': '/// @namespace https://example.org/people#\n' + people }, listed: 'people',
   axioms: 'axioms rules of people\ninvariant plausible: all p: Person | p.aeg < 150', state: 'state Monday of hiring {\n    individual Ana: people.Person { age = 200 }\n}' }],
['wrong-ontology', NAMES, 'The document is listed for one ontology and its header names another. Correct the header, or move the entry to the ontology that the axioms are about.',
 { ontology: clinic, listed: 'clinic', axioms: 'axioms admissions of hospital\ninvariant admitted: some Patient.instances' }],
['invalid-ontology', NAMES, 'The ontology has an error of its own, so what its names mean is not settled. Axioms and states are checked once "tonto check" finds no error in the ontology.',
 { ontology: 'ontology clinic\nkind Patient\nrole Inpatient', axioms: 'axioms admissions of clinic\ninvariant admitted: some Patient.instances' }],
['syntax-error', NAMES, 'The statement does not follow the grammar of axioms and states. The message says what was expected where the reading stopped, or how Tonto says what is written in the notation of OCL, logic or Alloy. The statements after it are checked all the same.',
 { ontology: clinic, axioms: 'axioms admissions of clinic\ninvariant admitted some Patient.instances' }],
['duplicate-name', NAMES, 'An individual, a type, an enumeration and a datatype need distinct names, also across the axioms and the state that are checked together. An individual that the axioms name exists in every state, so a state uses it without declaring it again.',
 { ontology: clinic, axioms: 'axioms staff of clinic\nindividual Ana: Patient', state: 'state Monday of clinic {\n    individual Ana: Patient { name = "Ana" }\n}' }],
['unresolved-reference', NAMES, 'Nothing with this name is visible here. In a state, an individual of the axioms is visible only if the ontology lists those axioms, or "tonto evaluate" is given them. Axioms never see the individuals of a state.',
 { ontology: clinic, state: 'state Monday of clinic {\n    individual Ana: Patient { name = "Ana" }\n    Bo.name = "Bo"\n}' }],
['duplicate-state-name', NAMES, 'The states of a file are told apart by their names, in "tonto evaluate --state=" and where one starts from another. This is so for states of different ontologies too. In different files, two states can have the same name.',
 { ontology: clinic, state: 'state Monday of clinic {\n    individual Ana: Patient { name = "Ana" }\n}\n\nstate Monday of clinic {\n    individual Bo: Patient { name = "Bo" }\n}' }],
['state-reference-unresolved', NAMES, 'After "like" comes the name of another state of the same file, written above or below. The name of an ontology comes after "of". A state that starts from another one is about the ontology of that one and does not name it again.',
 { ontology: clinic, state: 'state Monday of clinic {\n    individual Ana: Patient { name = "Ana" }\n}\n\nstate Later like Mondy {\n    individual Bo: Patient { name = "Bo" }\n}' }],
['state-reference-cycle', NAMES, 'Each state that starts from another one adds to what that one describes, so the first of them has to describe its situation on its own, with the ontology after "of". These lead back to where they began. The message lists them in order.',
 { ontology: clinic, state: 'state Monday like Tuesday {\n    individual Ana: Patient { name = "Ana" }\n}\n\nstate Tuesday like Monday {\n    individual Bo: Patient { name = "Bo" }\n}' }],
['expected-classifier', NAMES, 'After "instanceOf" and "context", and after the ":" of an individual, comes the name of a class. This is the name of an individual, of a datatype or of an enumeration. Only a variable can also go through the values of an expression, as in "all c: cars".',
 { ontology: hiring, axioms: 'axioms staff of hiring\nindividual Acme: Company\nindividual Ana: Acme' }],
['navigation-end-unresolved', NAMES, 'A path goes from an entity to an attribute or to the named end of an association, and the type that the path has reached has none with this name. A bare name can also be a variable, an individual or a type, and there is none of those either. A fact gives a type to one individual, as in "Employee(Ana)", and not a set of instances to a type.',
 { ontology: hiring, axioms: 'axioms staff of hiring\ninvariant employed: all p: Person | some p.employer' }],
['navigation-by-relation-name', NAMES, 'A path takes the name of an end, such as "employers", which says what it leads to. The verb between the ends names the association as a whole and tests a pair, as in "worksFor(p, c)".',
 { ontology: hiring, axioms: 'axioms staff of hiring\ninvariant employed: all p: Person | some p.worksFor' }],
['member-navigated-from-classifier', NAMES, 'The type Person has no employers. Its instances have them. "Person.instances.employers" gives the employers of everyone.',
 { ontology: hiring, axioms: 'axioms staff of hiring\ninvariant employed: some Person.employers' }],
['predicate-unresolved', NAMES, 'A test such as "Employee(p)" takes the name of a type or of a "let", and "worksFor(p, c)" that of a relation. Nothing visible has this name.',
 { ontology: hiring, axioms: 'axioms staff of hiring\ninvariant employed: all p: Person | some p.employers implies Employee(p)' }],
['predicate-ambiguous', NAMES, 'The name of a relation belongs to its source class, so two classes can each have a relation of this name. Write the class before it.',
 { ontology: 'ontology hiring\nkind Person\nkind Company\nrelation Person [*] -- recommends -- [*] Company\nrelation Company [*] -- recommends -- [*] Person',
   axioms: 'axioms staff of hiring\ninvariant noFavors: no p: Person, c: Company | recommends(p, c)' }],
['parameter-names-declaration', NAMES, 'The names in the head of a definition, and those that "all", "some" and "let" bind, are variables. "definition: worksFor(Ana, c) iff ..." would define the relation for everyone, though it reads like a statement about Ana. Choose a name that no type or individual has.',
 { ontology: hiring, axioms: 'axioms staff of hiring\nindividual Ana: Person\ndefinition: worksFor(Ana, c) iff c in Company.instances' }],
['bound-variable-names-namespace', NAMES, 'A package or an imported ontology has the name of this variable, so "people.age" could begin with either. Choose another name for the variable.',
 { ontology: 'ontology hiring\nimport people from <people.tonto>\nrole Applicant specializes people.Person\nkind Company\nrelator Application {\n    @mediation [*] -- [1] (const applicant) Applicant\n    @mediation [*] -- [1] (const company) Company\n}',
   others: { 'people.tonto': '/// @namespace https://example.org/people#\nontology people\nkind Person { age: number }' }, axioms: 'axioms rules of hiring\ninvariant ofAge: all people: Applicant.instances | people.age >= 16' }],
['binding-name-conflict', NAMES, 'A variable or a "let" would hide another one of the same name that is still in use here. Choose another name.',
 { ontology: people, axioms: 'axioms ages of people\ninvariant ages: all p: Person | some p: Person | p.age > 0' }],
['member-hides-declaration', NAMES, 'In a context, a bare name is first an attribute or an end of the instance. An individual, a type or a literal has the same name here, and the attribute wins. If the attribute is meant, say so with "self.", and otherwise qualify the other name.',
 { ontology: 'ontology weather\nenum Level { low, high }\nkind Station { current: Level high: Level }', axioms: 'axioms readings of weather\ncontext Station {\n    invariant atPeak: current = high\n}' }],
['path-head-hides-member', NAMES, 'This path begins with the name of a package or an imported ontology, which an end or an attribute of the instance has too. Write "self." before the name if the member is meant.',
 { ontology: 'ontology shop\npackage suppliers\nkind Supplier\npackage catalog\nuse suppliers\nkind Product\nrelation Product [*] -- suppliedBy -- [*] (suppliers) suppliers.Supplier',
   axioms: 'axioms supply of shop\ncontext catalog.Product {\n    invariant supplied: some suppliers.Supplier.instances implies some self.suppliers\n}' }],
['builtin-navigation-name-reused', NAMES, 'Every type has the steps "instances", "types", "supertypes" and "subtypes". An attribute or an end of the same name would hide one of them. Choose another name in the ontology.',
 { ontology: 'ontology shop\nkind Service { instances: number }', axioms: 'axioms catalog of shop\ninvariant offered: some Service.instances' }],

['auxiliary-arity-mismatch', VALUES, 'A "let" with parameters is used with one argument for each of them, and one without parameters is used without parentheses.',
 { ontology: products, axioms: 'axioms prices of shop\nlet cheaper(p: Product) = { q: Product | q.price < p.price }\ninvariant range: all p: Product | #cheaper(p, 5) < 10' }],
['binding-over-datatype', VALUES, 'There are infinitely many numbers, so "n: number" gives a quantifier nothing to go through. Take the values from an expression, as in "all n: Product.instances.price". The same holds of a class of abstract individuals with a datatype below it, whose values are among its instances.',
 { ontology: products, axioms: 'axioms prices of shop\ninvariant positive: all n: number | n >= 0' }],
['closure-not-repeatable', VALUES, 'With "+" or "*" a step is repeated from wherever it leads, as in "parent+" for all the ancestors. This step leads to something that does not have the same step.',
 { ontology: products, axioms: 'axioms prices of shop\ncontext Order {\n    invariant filled: some products+\n}' }],
['expression-type-mismatch', VALUES, 'The value cannot be of the type that is needed here, or the two sides of a comparison can have no value in common. A test that can never hold says nothing about the domain, so it is an error and not merely false.',
 { ontology: products, axioms: 'axioms prices of shop\ninvariant affordable: all p: Product | p.price < "100"' }],
['invalid-temporal-literal', VALUES, 'A date, a time or a datetime is written as in ISO 8601, and has to exist.',
 { ontology: 'ontology clinic\nkind Patient { admittedOn: date }', axioms: 'axioms admissions of clinic\ncontext Patient {\n    invariant recent: admittedOn > date "2025-02-30"\n}' }],
['operand-may-be-absent', VALUES, 'The value can be missing, and then the comparison is false without anyone having said what should hold. State it, as in "some weight implies weight < 30", or give a default with "else". A divisor that can be zero is tested with "units != 0 implies …". In a query this is a warning.',
 { ontology: products, axioms: 'axioms shipping of shop\ncontext Product {\n    invariant light: weight < 30\n}' }],
['operand-may-be-multivalued', VALUES, 'An order can have several products, so "products.price" can be several numbers, and "<" compares two. Say which are meant, as in "all p: products | p.price < 1000".',
 { ontology: products, axioms: 'axioms shipping of shop\ncontext Order {\n    invariant small: products.price < 1000\n}' }],
['mandatory-value-may-be-absent', VALUES, 'Every instance must have the attribute, but its equation gives no value where something it reads is missing. Give a default with "else". An attribute that only takes over the other value can also be optional.',
 { ontology: 'ontology shop\nkind Order { subtotal: number discount: number [0..1] total: number }', axioms: 'axioms totals of shop\ncontext Order {\n    definition: total = subtotal - discount\n}' }],
['inclusion-holds-when-empty', VALUES, 'The empty set is included in every set, so this definition also selects whoever has nothing on the left side. Someone without pets would be a dog owner. In the same way, two sets are "disjoint" where one of them is empty. Add "some pets and", or "no pets or" to say that it is intended.',
 { ontology: 'ontology pets\ncategory Animal of functional-complexes\nkind Dog specializes Animal\nkind Person\nrelation Person [*] -- keeps -- [*] (pets) Animal\nrole DogOwner specializes Person',
   axioms: 'axioms owners of pets\ndefinition: DogOwner iff pets subsets Dog.instances' }],
['sum-of-equal-values', VALUES, 'A path leads to a set, so two products of the same price give one price, and the sum has it once. Let the variable stand for each product, as in "sum p: products | p.price". Then both prices count.',
 { ontology: 'ontology shop\nkind Product { price: number }\nkind Order { total: number }\nrelation Order [*] -- contains -- [1..*] (products) Product', axioms: 'axioms totals of shop\ncontext Order {\n    definition: total = sum p: products.price | p\n}' }],
['presence-test-redundant', VALUES, 'The multiplicity, or a test before this one, already says that there is a value. Remove the test or the default. If the value can be missing, correct the multiplicity.',
 { ontology: products, axioms: 'axioms prices of shop\ncontext Product {\n    invariant positive: some price and price > 0\n}' }],
['membership-test-redundant', VALUES, 'A variable that is introduced by a type stands only for instances of it, so asking whether one is an instance of that type, or of a more general one, is always true. The invariant then says less than it seems to. Remove the test, or name the type that was meant.',
 { ontology: races, axioms: 'axioms rules of races\ninvariant onlyPeopleRun: all p: Person, r: Race | ranIn(p, r) implies Person(p)' }],
['quantifier-includes-diagonal', VALUES, 'Two variables over one set also stand for the same value, so each player is compared with itself here. Add "a != b implies" after "all", or "a != b and" after "no". Nothing is reported if equal values satisfy the formula anyway, as in "a.shirtNumber = b.shirtNumber implies a = b".',
 { ontology: team, axioms: 'axioms rules of sports\ncontext Team {\n    invariant numbered: all a, b: players | a.shirtNumber != b.shirtNumber\n}' }],
['one-counts-ordered-pairs', VALUES, '"one" counts combinations of values, and (a, b) and (b, a) are two of them. If exchanging the names changes nothing, no pair can be the only one. Count the values instead, as in "#players = 2".',
 { ontology: team, axioms: 'axioms rules of sports\ncontext Team {\n    invariant doubles: one a, b: players | a != b\n}' }],

['bare-definition', DEFINITIONS, 'A definition begins with "definition:", so that nobody takes it for a fact, which can also have "=", or for a formula that two conditions are equivalent. What follows it is read as the definition all the same. "tonto check --fix=bare-definition" inserts the word.',
 { ontology: adults, axioms: 'axioms ages of people\nAdult iff age >= 18' }],
['definition-target-unresolved', DEFINITIONS, 'The left side of "iff" names a type or a relation of the ontology, and the left side of "=" in a context an attribute or an end that the class declares. A definition declares nothing, so add the declaration to the ontology. A name that is used only in axioms is written with "let".',
 { ontology: 'ontology people\nkind Person { age: number }\nphase Adult specializes Person', axioms: 'axioms ages of people\ndefinition: GrownUp iff age >= 18' }],
['definition-target-ambiguous', DEFINITIONS, 'Two classes each have a relation of this name, and the definition is about one of them. Write the source class before it, as in "definition: Person.recommends(p, c) iff ...".',
 { ontology: 'ontology hiring\nkind Person\nkind Company\nrelation Person [*] -- recommends -- [*] Company\nrelation Company [*] -- recommends -- [*] Person\nrelation Person [*] -- worksFor -- [*] (employers) Company',
   axioms: 'axioms staff of hiring\ndefinition: recommends(p, c) iff c in p.employers' }],
['definition-duplicate', DEFINITIONS, 'A type, an attribute and an association each have one definition. A second one, also in another document or from the other end of the association, could disagree with it. Join the two, or state the second as an invariant.',
 { ontology: adults, axioms: 'axioms ages of people\ndefinition: Adult iff age >= 18\ndefinition: Adult iff age >= 21' }],
['definition-not-owned', DEFINITIONS, 'Only the ontology that declares a type or a relation can say what it means. An importer that needs a narrower notion declares a type of its own. It can also state an invariant about the imported one.',
 { ontology: 'ontology hiring\nimport people from <people.tonto>\nrole Applicant specializes people.Person\nkind Company\nrelator Application {\n    @mediation [*] -- [1] (const applicant) Applicant\n    @mediation [*] -- [1] (const company) Company\n}',
   others: { 'people.tonto': '/// @namespace https://example.org/people#\nontology people\nkind Person { age: number }\nphase Adult specializes Person' }, axioms: 'axioms rules of hiring\ndefinition: people.Adult iff age >= 18' }],
['definition-cycle', DEFINITIONS, 'The definition depends on itself, directly or through others, so it determines nothing. Define one of them by something else. For all the ancestors of someone, repeat a step, as in "parent+".',
 { ontology: 'ontology school\nkind Person\nrole Teacher specializes Person\nrole Mentor specializes Teacher\nrelation Person [*] -- advises -- [*] (advisees) Person', axioms: 'axioms staff of school\ndefinition: Teacher iff some Mentor.instances and some advisees\ndefinition: Mentor iff Teacher(self)' }],
['ultimate-sortal-with-definition', DEFINITIONS, 'A kind, a relator or another ultimate sortal gives its instances their identity, so there is nothing to select them from. A condition can define a type that specializes it.',
 { ontology: people, axioms: 'axioms ages of people\ndefinition: Person iff age >= 0' }],
['rigid-definition-reads-mutable', DEFINITIONS, 'The instances of a subkind or a category are instances for as long as they exist. This condition can become false, and then one of them would leave the type. Read only what is "const", or use a phase or a role.',
 { ontology: 'ontology roads\nkind Vehicle { weight: number }\nsubkind HeavyVehicle specializes Vehicle', axioms: 'axioms classes of roads\ndefinition: HeavyVehicle iff weight > 3500' }],
['anti-rigid-definition-immutable', DEFINITIONS, 'An instance of a phase or a role can cease to be one. Nothing that this condition reads ever changes, so nobody could. Use "subkind", or "category" for a mixin, if that is what is meant.',
 { ontology: 'ontology people\nkind Person { birthYear: const number }\nphase Millennial specializes Person', axioms: 'axioms generations of people\ndefinition: Millennial iff birthYear >= 1981 and birthYear <= 1996' }],
['phase-definition-not-intrinsic', DEFINITIONS, 'A phase depends on the individual alone, as being a child does. Its parts and what constitutes it belong to it. This condition depends on someone or something else, which is what makes a role.',
 { ontology: hiring + '\nphase Employed specializes Person', axioms: 'axioms staff of hiring\ndefinition: Employed iff some employers' }],
['role-definition-intrinsic', DEFINITIONS, 'Someone plays a role in relation to others, as an employee does. This condition reads only what is intrinsic to the individual, such as its attributes and its parts, which is what makes a phase.',
 { ontology: 'ontology people\nkind Person { age: number }\nrole Adult specializes Person', axioms: 'axioms ages of people\ndefinition: Adult iff age >= 18' }],
['historical-definition-can-lapse', DEFINITIONS, 'Whoever is in a historical role stays in it, since what happened cannot be undone. This condition can become false again. Read an event that has occurred or a value that never changes, or use a role.',
 { ontology: 'ontology sports\nkind Player { ranking: number }\nhistoricalRole Champion specializes Player', axioms: 'axioms titles of sports\ndefinition: Champion iff ranking = 1' }],
['modal-analysis-unavailable', DEFINITIONS, 'A mixin has some instances that can leave it and others that cannot. A condition does not show which are which, so nothing was checked about that.',
 { ontology: 'ontology insurance\ncategory Asset of functional-complexes { policyNumber: string [0..1] }\nmixin InsuredAsset specializes Asset\nkind Car specializes Asset', axioms: 'axioms cover of insurance\ndefinition: InsuredAsset iff some policyNumber' }],
['relation-definition-not-allowed', DEFINITIONS, 'An @instantiation relates each type to its instances, so its pairs follow from what is an instance of what. A second definition could only repeat that or contradict it. Define the types instead. A relation of any other stereotype takes a definition, and what its stereotype requires is checked on the pairs that result.',
 { ontology: 'ontology styles\ntype Style\nkind Bike\nsubkind Racer (instanceOf Style) specializes Bike\n@instantiation relation Bike [*] -- hasStyle -- [*] (styles) Style', axioms: 'axioms looks of styles\ndefinition: hasStyle(b, s) iff b in s.instances' }],
['relation-definition-over-datatype', DEFINITIONS, 'A condition could relate an entity to infinitely many values here. Name the end at the datatype and give it an equation, which says what the values are.',
 { ontology: 'ontology people\nkind Person { age: number }\nrelation Person [*] -- isOlderThan -- [*] number', axioms: 'axioms ages of people\ndefinition: isOlderThan(p, n) iff p.age > n' }],
['relation-participant-repeated', DEFINITIONS, 'The two participants of a relation need a name each, also when both are of one type. To say that they are the same, write "a = b" in the condition.',
 { ontology: 'ontology people\nkind Person\nrelation Person [*] -- knows -- [*] Person', axioms: 'axioms contacts of people\ndefinition: knows(p, p) iff p in Person.instances' }],
['relation-participant-unused', DEFINITIONS, 'The condition never mentions one of the two participants, so the relation would hold with everything at that end or with nothing. Say what connects them.',
 { ontology: 'ontology hiring\nkind Person\nkind Company\nrelation Person [*] -- worksFor -- [*] (employers) Company\nrelation Person [*] -- isPaidBy -- [*] Company', axioms: 'axioms staff of hiring\ndefinition: isPaidBy(p, c) iff some p.employers' }],
['comparative-reads-beyond-ground', DEFINITIONS, 'A comparative relation compares the qualities it is derived from. This definition reads something else, so two people of the same height could compare differently. Compare the qualities, or name in "derivedFrom" what is compared.',
 { ontology: heights, axioms: 'axioms sizes of people\ndefinition: tallerThan(a, b) iff a.age > b.age' }],
['ordered-attribute-definition', DEFINITIONS, 'An equation gives a set of values, and a set has no order. State the ordered values of each individual instead, or remove "ordered" from the attribute.',
 { ontology: 'ontology library\nkind Poem { lines: ordered string [*] }', axioms: 'axioms texts of library\ncontext Poem {\n    definition: lines = {"Roses are red", "Violets are blue"}\n}' }],
['definition-flag-not-implied', DEFINITIONS, 'The attribute or the end is "const" or "addOnly", and its definition reads something that can change. The flag is then one more constraint, which only a history can show to hold. Remove it if it is not intended.',
 { ontology: 'ontology shop\nkind Order { subtotal: number shipping: number total: const number }', axioms: 'axioms totals of shop\ncontext Order {\n    definition: total = subtotal + shipping\n}' }],
['definition-multiplicity-mismatch', DEFINITIONS, 'No number of values satisfies both the multiplicity and the definition. One of the two is wrong.',
 { ontology: 'ontology people\nkind Person { homePhone: string workPhone: string [0..1] phones: string [3..*] }', axioms: 'axioms contacts of people\ncontext Person {\n    definition: phones = homePhone + workPhone\n}' }],
['definition-multiplicity-weaker', DEFINITIONS, 'The definition allows fewer values than the multiplicity does. Write the multiplicity that follows from it, so that the ontology says as much on its own.',
 { ontology: 'ontology people\nkind Person { homePhone: string workPhone: string [0..1] phones: string [*] }', axioms: 'axioms contacts of people\ncontext Person {\n    definition: phones = homePhone + workPhone\n}' }],
['definition-multiplicity-narrower', DEFINITIONS, 'The multiplicity allows fewer values than the definition does. It is then a constraint of its own, which every state has to satisfy. That can be intended.',
 { ontology: 'ontology people\nkind Person { homePhone: string workPhone: string [0..1] phones: string [1] }', axioms: 'axioms contacts of people\ncontext Person {\n    definition: phones = homePhone + workPhone\n}' }],
['defined-specifics-overlap', DEFINITIONS, 'The generalization set is disjoint, and its definitions can both hold. The message gives values with which they do. Correct the conditions, or remove "disjoint".',
 { ontology: ages + 'disjoint complete genset byAge { general Person specifics Child, Adult }', axioms: 'axioms ages of people\ndefinition: Child iff age < 18\ndefinition: Adult iff age >= 16' }],
['defined-specifics-incomplete', DEFINITIONS, 'The generalization set is complete, and its definitions leave something out. The message gives values that none of them covers. Correct the conditions, or remove "complete". If only a missing value leaves the gap, this is a warning, and making the attribute mandatory closes it.',
 { ontology: ages + 'disjoint complete genset byAge { general Person specifics Child, Adult }', axioms: 'axioms ages of people\ndefinition: Child iff age < 18\ndefinition: Adult iff age > 18' }],
['legacy-derived-flag', DEFINITIONS, 'The former flag "derived" says that the value is computed and not how. Give the attribute an equation, or remove the flag.',
 { ontology: 'ontology shop\nkind Order { subtotal: number total: derived number }', axioms: 'axioms totals of shop\ninvariant sold: some Order.instances' }],

['higher-order-type-without-base', LEVELS, 'Nothing says what this type classifies, so nothing is known about the instances of its instances. Declare the @instantiation from the base type, or name this type as the categorizer of a generalization set.',
 { ontology: 'ontology cars\nkind Car\ntype CarModel { launchedOn: const date }', axioms: 'axioms models of cars\ninvariant offered: some CarModel.instances' }],
['categorizer-anti-rigid', LEVELS, 'The types listed under a categorizer are instances of it for as long as they exist. A role or a phase is something that they could leave. Categorize by a "type" or a subkind of one.',
 { ontology: 'ontology fleet\nkind Bicycle\ntype Style\n@instantiation relation Bicycle [*] -- hasStyle -- [*] Style\nrole PopularStyle specializes Style\nsubkind RoadBike specializes Bicycle\nsubkind MountainBike specializes Bicycle\ndisjoint genset byStyle { general Bicycle categorizer PopularStyle specifics RoadBike, MountainBike }', axioms: 'axioms styles of fleet\ninvariant stocked: some Bicycle.instances' }],
['categorizer-closure-conflict', LEVELS, 'The generalization set and the multiplicity of the @instantiation leave room for types beyond the list, and this invariant says that there are none. If the list is meant to be closed, make the set "disjoint complete" with [1] at the categorizer.',
 { ontology: 'ontology fleet\nkind Bicycle\ntype Style\n@instantiation relation Bicycle [*] -- hasStyle -- [1..*] Style\nsubkind RoadBike specializes Bicycle\nsubkind MountainBike specializes Bicycle\ngenset byStyle { general Bicycle categorizer Style specifics RoadBike, MountainBike }', axioms: 'axioms styles of fleet\ninvariant closed: Style.instances = {RoadBike, MountainBike}' }],
['categorizer-not-rigid', LEVELS, 'The list is closed, so every instance of the categorizer is one that can never leave it. A mixin also needs instances that can. Use a "type" or a category of types.',
 { ontology: 'ontology fleet\nkind Bicycle\ntype Model\nmixin Style of types\nsubkind RoadBike (instanceOf Model) specializes Bicycle\nsubkind MountainBike (instanceOf Model) specializes Bicycle\n@instantiation relation Bicycle [*] -- hasStyle -- [1] Style\ndisjoint complete genset byStyle { general Bicycle categorizer Style specifics RoadBike, MountainBike }', axioms: 'axioms styles of fleet\ninvariant stocked: some Bicycle.instances' }],

['unsupported-datatype', LIMITS, 'This datatype has attributes and specializes a built-in datatype, or it specializes several of those. A value is written with its attributes, as in Address { city = "Rome" }, or like one of the datatype specialized, as in "Rome", and no notation has both. Give the datatype an attribute for the second part. The same is reported where an attribute or an end takes its values from another one and the two have types whose values are not written alike, as where one gives numbers and the other individuals.',
 { ontology: 'ontology post\ndatatype Code specializes string { country: const string }\nkind Parcel { code: Code }', state: 'state Monday of post {\n    individual p1: Parcel { code = Code { country = "BR" } }\n}' }],
['unsupported-power-type', LIMITS, 'The preview reads a power type only as "category X of types isPowerType". The instances of a power type are all the subtypes of its base, among them types of different kinds.',
 { ontology: 'ontology cars\nkind Car { @instantiation [*] -- [1..*] CarType }\ntype CarType isPowerType', axioms: 'axioms models of cars\ninvariant stocked: some Car.instances' }],
['unsupported-ground', DEFINITIONS, 'What the relation is derived from does not connect its two ends. An extrinsic mode inheres in the one and depends on the other, as a love inheres in the lover and depends on the beloved. A relator mediates both. Correct the ends, or derive the relation from what connects them.',
 { ontology: `ontology fans
kind Person
kind Band
extrinsicMode Admiration {
    @characterization (admirations) [*] -- [1] (const admirer) Person
    @externalDependence [*] -- [1] (const admired) Person
}
@material relation Person [*] -- isFanOf -- [*] Band derivedFrom Admiration`, axioms: 'axioms fans of fans\ninvariant known: some Band.instances' }],
['missing-domain', DEFINITIONS, 'A definition selects among the instances of a supertype, and so does a founding event. This type has no supertype, so there is nothing to select from. Say what it specializes.',
 { ontology: `ontology university
kind Person
event Graduation
@participation relation Person (const graduates) [*] -- graduatedIn -- [*] (addOnly graduations) Graduation
historicalRoleMixin Alumnus of functional-complexes derivedFrom Person.graduatedIn`, axioms: 'axioms alumni of university\ninvariant known: some Person.instances' }],
['end-computed', DEFINITIONS, 'What has a value for an attribute with "@end" no longer exists, and what does not exist is an instance of nothing. An equation for it would decide who exists by what is computed for those who do. The end of a process is likewise a fact about it, on which what else it has depends. Give the value in a state. If the date is only planned, as when a warrant expires, the attribute is an ordinary one, without "@end".',
 { ontology: 'ontology courts\nkind Person\nkind Court\nrelator Warrant {\n    issuedOn: const date\n    @end expiresOn: const date [0..1]\n    @mediation [*] -- [1] (const issuer) Court\n    @mediation [*] -- [1] (const suspect) Person\n}',
   axioms: 'axioms warrants of courts\ncontext Warrant {\n    definition: expiresOn = issuedOn\n}' }],
['inverse-cycle', DEFINITIONS, 'Each inverse exchanges the two ends, so after three of them a relation would be its own inverse. Say of each relation at most which one it reads backwards.',
 { ontology: 'ontology people\nkind Person\nrelation Person [*] -- knows -- [*] Person inverseOf isKnownBy\nrelation Person [*] -- isKnownBy -- [*] Person inverseOf isAcquaintedWith\nrelation Person [*] -- isAcquaintedWith -- [*] Person inverseOf knows', axioms: 'axioms contacts of people\ninvariant met: some Person.instances' }],

['invariant-name-duplicate', CONSTRAINTS, 'The name of an invariant or a conjecture identifies it in a report, so a class or an ontology has only one of each. Rename one, or leave the name out.',
 { ontology: products, axioms: 'axioms prices of shop\ncontext Product {\n    invariant priced: price > 0\n    invariant priced: price < 1000\n}' }],
['constraint-member-repeated', CONSTRAINTS, 'Naming a member twice after "unique" adds nothing. Remove the repetition, or name the member that was meant.',
 { ontology: 'ontology roads\nkind Car { plate: string country: string }', axioms: 'axioms plates of roads\ncontext Car {\n    invariant: unique plate, plate\n}' }],
['past-event-requires-membership', CONSTRAINTS, 'What happened stays so, and a role or a phase can end. Whoever has raced is in that link to the race for the rest of their life, so requiring them to be a member of a club asks them never to leave it. A state describes one moment, and nothing in an invariant means "at the time of the race". A membership that has ended is of no help either, since it no longer exists. Say with events what has to be remembered: an Enrollment and the Departure that ends it, each with its date. Then require an enrollment before the race without a departure before it: "some e in p.enrollments | e.enrolledOn <= r.heldOn and (no e.departure or e.departure.leftOn >= r.heldOn)". If nobody can cease to be one, use a historicalRole. After a phase it is only a hint, since some phases are the last one.',
 { ontology: 'ontology races\nkind Person\nkind Club\nrole Member specializes Person\nrelator Membership {\n    @mediation [1..*] -- [1] (const member) Member\n    @mediation [*] -- [1] (const club) Club\n}\nevent Race\n@participation relation Person (const runners) [*] -- ranIn -- [*] (addOnly races) Race',
   axioms: 'axioms rules of races\ninvariant onlyMembersRun: all p: Person, r: Race | ranIn(p, r) implies Member(p)' }],
['past-event-requires-existence', CONSTRAINTS, 'A past event keeps its participants, also those who have since ceased to exist, and what does not exist is an instance of nothing. It becomes false when the first of them dies: in a state that gives somebody a date of death, and in a history. The type of the end says what they were at the time.',
 { ontology: races, axioms: 'axioms rules of races\ninvariant runByPeople: all r: Race | r.runners subsets Person.instances' }],
['end-of-existing', CONSTRAINTS, 'A value for an attribute with "@end" says that an endurant no longer exists, and what does not exist is an instance of nothing. A variable of a type stands for what exists, so a test for a value always has the same result. Here "no l.returnedOn" is true of every loan, so the invariant says the same without either test. A date that is only planned is an attribute without "@end". What has to be remembered of what has ended is said with events, whose links stay. Those can still lead to a date of death, as in "race.runners.deathDate". A process with such a value is complete and still there, so a test of its end is not reported.',
 { ontology: 'ontology library\nkind Person\nkind Copy\nrelator Loan {\n    @end returnedOn: const date [0..1]\n    @mediation [*] -- [1] (const copy) Copy\n    @mediation [*] -- [1] (const borrower) Person\n}',
   axioms: 'axioms lending of library\ninvariant onceAtATime: all l: Loan, k: Loan | l.copy = k.copy and no l.returnedOn and no k.returnedOn implies l = k' }],
['disjoint-ends-related', CONSTRAINTS, 'One of these ends subsets the other, so each of its values is also a value of the other. If they share none, it has none. Here no team could have a captain. Say so with "no captain" if that is meant, or compare the end that was meant.',
 { ontology: 'ontology sports\nkind Player\nkind Team\nrelation Team [*] -- fields -- [*] (players) Player\nrelation Team [*] -- isLedBy -- [0..1] (captain subsets Team.players) Player', axioms: 'axioms rules of sports\ncontext Team {\n    invariant: players disjoint captain\n}' }],
['acyclic-end-required', CONSTRAINTS, 'Everyone needs a parent here, and nobody can be their own ancestor. No finite population satisfies both. Allow none at that end, or drop the invariant.',
 { ontology: 'ontology people\nkind Person\nrelation Person [*] -- isChildOf -- [1..*] (parents) Person', axioms: 'axioms families of people\ncontext Person {\n    invariant: acyclic parents\n}' }],
['type-always-empty', CONSTRAINTS, 'Together with what the ontology declares, the axioms exclude every instance of this type. No state can have one. Here every planet that is no gas giant counts as an ice giant, so none is left to be terrestrial. Correct one of the axioms that the message names. Only what follows for a single individual is found, without arithmetic, so silence does not show that a type can have instances.',
 { ontology: 'ontology astronomy\nkind Planet\nsubkind TerrestrialPlanet specializes Planet\nsubkind GasGiant specializes Planet\nsubkind IceGiant specializes Planet\ndisjoint genset planetTypes {\n    general Planet\n    specifics TerrestrialPlanet, GasGiant, IceGiant\n}', axioms: 'axioms giants of astronomy\ndefinition: IceGiant iff not GasGiant(self)' }],
['invariant-redundant', CONSTRAINTS, 'What this invariant says follows from the declarations or from other axioms, so it excludes nothing. Here every string quartet has four members already. If it is worth stating, write it as a conjecture: each state then tests it, and a check fails if it ceases to follow. Otherwise remove it. If it was meant to exclude something, correct it. Only what follows for a single individual is found, without arithmetic, so silence does not show that an invariant is needed.',
 { ontology: 'ontology music\nkind Person\ncollective StringQuartet {\n    @membership [0..*] <>-- [4] (members) Person\n}', axioms: 'axioms ensembles of music\ncontext StringQuartet {\n    invariant enough: #members >= 2\n}' }],
['one-restates-multiplicity', CONSTRAINTS, 'That there is exactly one is what the multiplicity [1] says. Written there, it is also visible to whoever reads or exports the ontology.',
 { ontology: 'ontology roads\nkind Person\nkind Car\nrelation Car [*] -- isRegisteredTo -- [*] (holder) Person', axioms: 'axioms registry of roads\ncontext Car {\n    invariant registered: one holder\n}' }],
['unique-restates-multiplicity', CONSTRAINTS, 'That no two cars have the same chassis is a maximum of one at the car\u2019s end of the association. Written there, it is also visible to whoever reads or exports the ontology.',
 { ontology: 'ontology roads\nkind Chassis\nkind Car\nrelation Car [*] -- isBuiltOn -- [1] (chassis) Chassis', axioms: 'axioms registry of roads\ncontext Car {\n    invariant: unique chassis\n}' }],
['unique-belongs-to-declaration', CONSTRAINTS, 'That no two instances share a value of one attribute can be declared with the attribute, as in "plate: unique string". It is then visible to whoever reads or exports the ontology. A combination of several members, or one that only a more specific type needs, stays an invariant. So does one with a name, which somebody may want to refer to.',
 { ontology: 'ontology roads\nkind Car { plate: string }', axioms: 'axioms registry of roads\ncontext Car {\n    invariant: unique plate\n}' }],

['invariant-violated', STATES, 'This state does not satisfy a constraint of the axioms. For an invariant in a context, the message names the instance that fails, and for any invariant it gives the values that make it false. Either the state is wrong, or the constraint says more than is meant.',
 { ontology: people, axioms: 'axioms ages of people\ncontext Person {\n    invariant plausible: age < 130\n}', state: 'state Census of people {\n    individual Ana: Person { age = 340 }\n}' }],
['conjecture-refuted', STATES, 'A conjecture says what should follow from the axioms. This state satisfies them all and makes it false, so it does not follow. If the situation is possible, correct or remove the conjecture. If it is not, an axiom is missing, which can be the conjecture itself with "invariant" in place of "conjecture". A state that is meant as the counterexample says so with "expect violation of", and then nothing is reported. Otherwise the conjecture gets this warning too, with the states that refute it.',
 { ontology: hiring, axioms: 'axioms staff of hiring\ncontext Person {\n    conjecture oneJob: #employers <= 1\n}', state: 'state Monday of hiring {\n    individual Acme: Company\n    individual Globex: Company\n    individual Ana: Person { employers = {Acme, Globex} }\n}' }],
['unique-violated', STATES, 'The attribute is declared "unique", so no two instances of its type share a value. Two of this state do. Either a value is wrong, or the attribute does not tell the instances apart. If the state is meant to be an example of this, quote what is declared, as in: expect violation of "unique plate".',
 { ontology: 'ontology roads\nkind Car { plate: unique string }', state: 'state Garage of roads {\n    individual mini: Car { plate = "AB-1" }\n    individual beetle: Car { plate = "AB-1" }\n}' }],
['multiplicity-violated', STATES, 'An instance has fewer or more values than the multiplicity in the ontology allows. A state is taken as complete, so a value that it does not give is missing and not unknown. If the state is meant to be an example of this, say so with "expect violation of", the name of the attribute or end, and its multiplicity, as in Car.holder [1].',
 { ontology: 'ontology roads\nkind Person\nkind Car\nrelation Car [*] -- isRegisteredTo -- [1] (holder) Person', state: 'state Monday of roads {\n    individual herbie: Car\n}' }],
['association-without-name', STATES, 'The ontology requires a link that no fact can state. A fact names an association by its verb, as in worksFor(Ana, Acme), or by one of its ends, as in Ana.employer = Acme. An end without a name can go by its type, as in P1.product, but not where two of them lead to one type. Name an end of this one in the ontology.',
 { ontology: 'ontology shop\nkind Person\nkind Product\nrelator Purchase {\n    @mediation [*] -- [1] (const) Person\n    @mediation [*] -- [1] (const) Product\n    -- [0..1] Person\n}', state: 'state Monday of shop {\n    individual Bread: Product\n    individual P1: Purchase { product = Bread }\n}' }],
['exact-set-mismatch', STATES, '"employers = Acme" says that Acme is the only employer, and another fact of the state adds one. Write all of them between braces, or relate each with "worksFor(Ana, Acme)", which leaves room for others.',
 { ontology: hiring, state: 'state Monday of hiring {\n    individual Acme: Company\n    individual Globex: Company\n    individual Ana: Person { employers = Acme }\n    worksFor(Ana, Globex)\n}' }],
['nothing-to-withdraw', STATES, 'A state after "like" starts from what another state says, and "without" leaves a part of that out. The other state has nothing here that could be left out: a name or a value is wrong, or it was left out before.',
 { ontology: hiring, state: 'state Monday of hiring {\n    individual Acme, Globex: Company\n    individual Ana: Person { employers = Acme }\n}\n\nstate Unemployed like Monday {\n    without Globex in Ana.employers\n}' }],
['without-no-base', STATES, 'Only a state that starts from another one of the file, with "like" in its header, can leave something out of what that one says. A state with "of" says everything itself. Whatever should not hold is simply not written in it.',
 { ontology: hiring, state: 'state Monday of hiring {\n    individual Acme: Company\n    individual Ana: Person { employers = Acme }\n    without Acme in Ana.employers\n}' }],
['withdrawal-of-inferred-fact', STATES, 'No fact of the other state says this. It follows from a definition or from other facts, and would follow from them again. Leave out one of those, or give it another value. The message names them.',
 { ontology: adults, axioms: 'axioms ages of people\ndefinition: Adult iff age >= 18', state: 'state Census of people {\n    individual Bo: Person { age = 30 }\n}\n\nstate Younger like Census {\n    without Adult(Bo)\n}' }],
['withdrawal-conflict', STATES, 'What is left out cannot be absent from this state. The axioms say it for every state, or this state says it again, or something that stays needs it. To replace a value, write the new one with "=". To keep an individual and change what is said of it, do not leave it out.',
 { ontology: hiring, axioms: 'axioms employers of hiring\nindividual Acme: Company', state: 'state Monday of hiring {\n    individual Ana: Person { employers = Acme }\n}\n\nstate Bankrupt like Monday {\n    without Acme\n}' }],
['membership-contradicts-definition', STATES, 'The state puts an individual in a type whose definition does not hold for it. Correct what the definition reads. A definition decides membership, so the state need not claim it.',
 { ontology: adults, axioms: 'axioms ages of people\ndefinition: Adult iff age >= 18', state: 'state Census of people {\n    individual Bo: Adult { age = 12 }\n}' }],
['tuple-contradicts-definition', STATES, 'The state relates two individuals, and the definition of the relation does not hold for them. Correct what the definition reads. The pairs that satisfy it are related without being listed.',
 { ontology: 'ontology people\nkind Person\nrelation Person [*] -- isParentOf -- [*] (children) Person\nrelation Person [*] -- isGrandparentOf -- [*] Person', axioms: 'axioms families of people\ndefinition: isGrandparentOf(g, p) iff p in g.children.children',
   state: 'state Family of people {\n    individual Ana: Person { children = Bo }\n    individual Bo: Person\n    isGrandparentOf(Ana, Bo)\n}' }],
['definition-exceeds-ground', STATES, 'What a relation or a role is derived from is needed for it, also where a definition says when it holds. Somebody works for a company only through an employment, and here the definition gives a pair that has none. Add the missing instance to the state, or make the definition read the ground.',
 { ontology: `ontology hiring
kind Person
kind Company
relation Person [*] -- appliedTo -- [*] (prospects) Company
relator Employment {
    @mediation (employments) [*] -- [1] (const employee) Person
    @mediation [*] -- [1] (const employer) Company
}
@material relation Person [*] -- worksFor -- [*] Company derivedFrom Employment`, axioms: 'axioms staff of hiring\ndefinition: worksFor(p, c) iff c in p.prospects',
   state: 'state Monday of hiring {\n    individual Acme: Company\n    individual Ana: Person { prospects = Acme }\n}' }],
['comparative-not-supervenient', STATES, 'A comparative relation follows from the qualities that it compares. Two pairs with the same values are both related or both not, and here only one is. Add the missing pair, or define the relation with "iff".',
 { ontology: heights.replace(' { age: number }', ''),
   state: `state Class of people {
    individual Ana: Person { height = h1 }
    individual Bo: Person { height = h2 }
    individual Cy: Person { height = h3 }
    individual h1: Height { centimeters = 180 }
    individual h2: Height { centimeters = 170 }
    individual h3: Height { centimeters = 170 }
    tallerThan(Ana, Bo)
}` }],
['domain-rests-on-claim', STATES, 'A definition selects among the instances of the supertypes. That this individual is one of them follows only from the claim that the definition is to confirm. Write the supertype as a fact of its own.',
 { ontology: `ontology school
kind Person
role Student specializes Person
role Tutor specializes Student
kind Course
relation Person [*] -- teaches -- [*] (courses) Course`, axioms: 'axioms staff of school\ndefinition: Tutor iff some courses',
   state: 'state Term of school {\n    individual logic: Course\n    individual Ana: Tutor { courses = logic }\n}' }],
['coverage-violated', STATES, 'The generalization set is complete, so each instance of the general type is in at least one of the specifics. Say which. If something else already excludes them all, the message says what.',
 { ontology: ages + 'disjoint complete genset byAge { general Person specifics Child, Adult }', state: 'state Census of people {\n    individual Ana: Person { age = 40 }\n}' }],
['disjointness-violated', STATES, 'The generalization set is disjoint, and this individual is in two of the specifics. Remove one of them, or remove "disjoint" from the set.',
 { ontology: ages + 'disjoint complete genset byAge { general Person specifics Child, Adult }', state: 'state Census of people {\n    individual Ana: Child, Adult { age = 17 }\n}' }],
['parthood-cycle', STATES, 'Nothing is a part of itself, directly or through its parts. This holds for parts of every kind together, so a component of a member counts too. One of the links is wrong, or it has the diamond at the wrong end.',
 { ontology: 'ontology units\nkind Unit { @componenthood [0..1] <>-- [*] (subunits) Unit }', state: 'state Now of units {\n    individual Sales: Unit { subunits = Support }\n    individual Support: Unit { subunits = Sales }\n}' }],
['inherence-cycle', STATES, 'What bears something does not inhere in it, directly or through others. A mode can inhere in another mode, and each such chain ends at something that inheres in nothing. One of the links is wrong.',
 { ontology: 'ontology colors\nkind Wall\ncategory Trait of intrinsic-modes\nintrinsicMode Color specializes Trait { @characterization [*] -- [1] (const wall) Wall }\nintrinsicMode Shade specializes Trait { @characterization (shades) [*] -- [1] (const bearer) Trait }',
   state: 'state Now of colors {\n    individual pale: Shade { bearer = warm }\n    individual warm: Shade { bearer = pale }\n}' }],
['historical-dependence-cycle', STATES, 'What something depends on historically was there first, so it does not depend on it in turn, directly or through others. One of the links is wrong, or runs the wrong way.',
 { ontology: 'ontology matches\nevent Kick { @historicalDependence (addOnly later) [*] -- followedFrom -- [*] (const earlier) Kick }', state: 'state Final of matches {\n    individual penalty: Kick { earlier = goal }\n    individual goal: Kick { earlier = penalty }\n}' }],
['relator-binds-one', STATES, 'A relator exists by binding individuals to each other, so it binds at least two. Multiplicities count the values of one end, and two ends can name the same individual. Here somebody is employed by themself. Correct one of the ends. If it happens in your domain, then what you describe is no relator between the two.',
 { ontology: 'ontology work\nkind Person\nrelator Employment {\n    @mediation (jobs) [*] -- engages -- [1] (const employee) Person\n    @mediation (contracts) [*] -- obliges -- [1] (const employer) Person\n}',
   state: 'state Monday of work {\n    individual Ana: Person\n    individual job: Employment { employee = Ana, employer = Ana }\n}' }],
['depends-on-bearer', STATES, 'An extrinsic mode is about something other than what it inheres in: an admiration inheres in one person and depends on another. Correct one of the two ends. What depends on its bearer alone is an intrinsic mode.',
 { ontology: 'ontology feelings\nkind Person\nextrinsicMode Admiration {\n    @characterization (admirations) [*] -- [1] (const admirer) Person\n    @externalDependence (admiredIn) [*] -- [1] (const admired) Person\n}',
   state: 'state Today of feelings {\n    individual Ana: Person\n    individual awe: Admiration { admirer = Ana, admired = Ana }\n}' }],
['fact-after-end', STATES, 'A value for an attribute with "@end" says that an endurant no longer exists, or that a process is complete. The word "former" before the declaration of an endurant says the first too, without a date. The state still says something that holds only until then: that someone is in a role, that a link holds that no past event settles, or what an attribute that can change is. Remove that, or the date. Say of an endurant what it was with a rigid type, as a kind is. Its "const" attributes and its links to past events stay. So do those of a process, which also keeps its types. Who took part in it is said with the events that constitute it.',
 { ontology: 'ontology library\nkind Person\nkind Copy\nrelator Loan {\n    @end returnedOn: const date [0..1]\n    @mediation (loans) [0..1] -- [1] (const copy) Copy\n    @mediation [*] -- [1] (const borrower) Person\n}',
   state: 'state Monday of library {\n    individual Ana: Person\n    individual Ulysses: Copy { loans = L1 }\n    individual L1: Loan { borrower = Ana, returnedOn = date "2026-03-02" }\n}' }],
['former-persists', STATES, 'The word "former" says that an individual has ceased to exist, as a person does who dies. An event has ended and stays, and so does a situation. A process that is over is complete, which a value for its attribute with "@end" says. Something abstract does not come to an end. Leave the word out.',
 { ontology: 'ontology races\nkind Person\nevent Race\n@participation relation Person (const runners) [1..*] -- ranIn -- [*] (addOnly races) Race',
   state: 'state Marathon of races {\n    individual Ana: Person\n    former individual Boston: Race { runners = Ana }\n}' }],
['end-before-beginning', STATES, 'The attribute with "@end" says when something ceased to exist, and that is not before the one with "@begin". One of the two values is wrong. Dates are compared with dates, and dates with a time with their like.',
 { ontology: 'ontology people\nkind Person {\n    @begin birthDate: const date\n    @end deathDate: const date [0..1]\n}', state: 'state Census of people {\n    individual Rosa: Person { birthDate = date "1931-05-02", deathDate = date "1913-05-02" }\n}' }],
['part-outside-event', STATES, 'An event is made up of its parts, so none begins before it or ends after it. Correct a date, or remove the part. This compares the attributes with "@begin" and "@end" of the event and of the part.',
 { ontology: 'ontology conferences\nkind Person\nevent Meeting {\n    @begin startedOn: const date\n    @end endedOn: const date\n    @structural (const whole) [0..1] <>-- [*] (const sessions) Meeting\n}\n@participation relation Person (const attendees) [1..*] -- attended -- [*] (addOnly) Meeting',
   state: 'state June of conferences {\n    individual Ana: Person\n    individual M: Meeting { attendees = Ana, startedOn = date "2026-06-01", endedOn = date "2026-06-02", sessions = S }\n    individual S: Meeting { attendees = Ana, startedOn = date "2026-06-02", endedOn = date "2026-06-03" }\n}' }],
['participant-outside-event', STATES, 'Whoever participates in an event exists at some time during it. Here somebody was born after it ended. It would be the same if they had died before it began. Correct a date, or the participant.',
 { ontology: 'ontology races\nkind Person { @begin birthDate: const date }\nevent Race { @end finishedOn: const date }\n@participation relation Person (const runners) [1..*] -- ranIn -- [*] (addOnly races) Race',
   state: 'state Marathon of races {\n    individual Ana: Person { birthDate = date "1990-03-14" }\n    individual Boston: Race { runners = Ana, finishedOn = date "1975-04-21" }\n}' }],
['subsets-violated', STATES, 'A relation that specializes another holds only where the general one does. A pair that the state gives is added to the general relation. One that a definition gives is not, so the state has to give it for the general relation too, or the definition has to read that relation.',
 { ontology: 'ontology sports\nkind Player { appearances: number }\nkind Team\nrelation Team [*] -- fields -- [*] (players) Player\nrelation Team [*] -- fieldsVeteran -- [*] (veterans) Player specializes fields',
   axioms: 'axioms squads of sports\ndefinition: fieldsVeteran(t, p) iff t in Team.instances and p.appearances > 100', state: 'state Season of sports {\n    individual Reds: Team\n    individual Ana: Player { appearances = 140 }\n}' }],
['refined-type-violated', STATES, 'A more specific type can declare an inherited attribute again with a narrower type, and its instances then have only such values. Here a value was given or computed for an instance as for one of the general type. Correct the value, or the classification of the instance.',
 { ontology: `ontology documents
datatype Identifier { code: const string }
datatype NationalIdentifier specializes Identifier { country: const string }
kind Document { series: string identifier: Identifier }
subkind Passport specializes Document { identifier: NationalIdentifier }`,
   axioms: 'axioms numbering of documents\ncontext Document { definition: identifier = Identifier { code = series } }',
   state: 'state Monday of documents {\n    individual passport: Passport { series = "B12" }\n}' }],
['redefinition-violated', STATES, 'An end that redefines another has the same values for the instances of its class, and here the other has more. Make the two agree, or write "subsets" if the new end only selects among the values.',
 { ontology: `ontology sports
kind Player { age: number }
kind Team {
    [*] -- fields -- [*] (players) Player
}
subkind YouthTeam specializes Team {
    [*] -- fieldsJunior -- [*] (juniors redefines players) Player specializes fields
}`, axioms: 'axioms squads of sports\ndefinition: fieldsJunior(t, p) iff p in t.players and p.age < 21', state: 'state Season of sports {\n    individual Colts: YouthTeam\n    individual Ana: Player { age = 19 }\n    individual Bo: Player { age = 23 }\n    fields(Colts, Ana)\n    fields(Colts, Bo)\n}' }],
['invalid-ultimate-sortal', STATES, 'Every individual has one ultimate sortal, such as a kind, which says what it is. The types given here lead to none, to several, or leave a choice. Name the kind. An instance of a type of types, such as a product model, is a type itself, so a state declares it as one, as in "subkind Compact (instanceOf CarModel) specializes Car".',
 { ontology: 'ontology shop\ncategory Customer of functional-complexes\nkind Person specializes Customer\nkind Company specializes Customer', state: 'state Monday of shop {\n    individual Ana: Customer\n}' }],
['incompatible-classifications', STATES, 'Nothing can be an instance of both types, because their natures differ or the ontology keeps them apart. Remove one of the two.',
 { ontology: 'ontology clinic\nkind Patient\ncategory Incident of events\nevent Fall specializes Incident', state: 'state Monday of clinic {\n    individual Ana: Patient, Incident\n}' }],
['missing-common-subtype', STATES, 'Two types that share no supertype have a common instance only through a type that specializes both. The ontology has none, so it does not foresee such an individual. Add the type, or one of the two specializations.',
 { ontology: 'ontology insurance\nkind Person\nkind Car\ncategory InsuredItem of functional-complexes\nkind House specializes InsuredItem', state: 'state Monday of insurance {\n    individual herbie: Car, InsuredItem\n}' }],
['instance-of-redundant', STATES, 'Every instance of the one type is also an instance of the other. Remove the more general one from the list.',
 { ontology: adults, state: 'state Census of people {\n    individual Ana: Adult, Person { age = 40 }\n}' }],
['categorizer-enumeration-violated', STATES, 'The generalization set lists all the instances of its categorizer, and the state adds another. If further types can come, the ontology has to say so. Remove "complete" there, and write [0..1] at the categorizer.',
 { ontology: 'ontology fleet\nkind Bicycle\ntype Style\n@instantiation relation Bicycle [*] -- hasStyle -- [1] Style\nsubkind RoadBike specializes Bicycle\nsubkind MountainBike specializes Bicycle\ndisjoint complete genset byStyle { general Bicycle categorizer Style specifics RoadBike, MountainBike }',
   state: 'state Season of fleet {\n    subkind TouringBike (instanceOf Style) specializes Bicycle\n}' }],
['order-conflict', STATES, 'A type is one level above its instances. These classifications would put one type on two levels at once. Remove the one that is wrong.',
 { ontology: 'ontology exams\nkind Examination\ntype Format\n@instantiation relation Examination [*] -- hasFormat -- [*] Format\ntype Scheme', state: 'state Term of exams {\n    Scheme(Format)\n    Scheme(Examination)\n}' }],
['expectation-failed', STATES, 'The state says with "expect:" what should hold in it, and it does not. Either the facts or an axiom say something else than was meant, or the expectation is wrong. The message gives the values that make it false.',
 { ontology: adults, axioms: 'axioms ages of people\ndefinition: Adult iff age >= 18', state: 'state Census of people {\n    individual Ana: Person { age = 17 }\n    expect: Adult.instances = {Ana}\n}' }],
['expected-violation-absent', STATES, 'A state that says "expect violation of" is an example of what the axioms exclude, and they do not exclude this one. Change its facts so that it breaks the rule, or correct the axiom that lets it pass. After the name of a conjecture, it says that the state is a counterexample to it.',
 { ontology: people, axioms: 'axioms ages of people\ncontext Person {\n    invariant plausible: age < 130\n}', state: 'state Census of people {\n    individual Ana: Person { age = 34 }\n    expect violation of plausible\n}' }],
['expected-violation-unresolved', STATES, 'After "expect violation of" comes the name of an invariant or a conjecture. One that has no name is quoted as the axioms have it, as in "age < 130" or "unique email". The second also stands for an attribute "email" that the ontology declares "unique". If two classes have the same one, put the class in front, as in Person."age < 130". A multiplicity goes with the name of its attribute or end, as in Person.name [1], or before that of the opposite end if its own has none. Another rule of the language goes by its code. The codes "invariant-violated" and "multiplicity-violated" are not enough, since a state can violate several invariants and multiplicities.',
 { ontology: people, axioms: 'axioms ages of people\ncontext Person {\n    invariant: age < 130\n}', state: 'state Census of people {\n    individual Ana: Person { age = 340 }\n    expect violation of "age < 120"\n}' }],
['expectation-not-tested', STATES, 'Some violations leave nothing to evaluate, such as that of an individual of two kinds, since every definition could depend on it. The state breaks what it expects to break, but nothing else that it expects can be tested. No violation at all is left in a counterexample to a conjecture, either. Write that in a state without this violation.',
 { ontology: hiring, state: 'state Monday of hiring {\n    individual Ana: Person, Company\n    expect violation of "invalid-ultimate-sortal"\n    expect: Person.instances = {Ana}\n}' }],

['invalid-history', HISTORIES, 'The file is not a history as the simulator writes it. The message says what is wrong and at which position. An event, for example, is "occurring" or "settled", and anything that can still change is "mutable".',
 { ontology: races, history: { states: [state([event('final', 'mutable', 'races::Race')])] } }],
['unknown-classifier', HISTORIES, 'The history puts an individual in a type that the ontology does not declare. The history was made with another version of the ontology, or the identifier is misspelled. It is the name of the ontology, "::" and the name of the type.',
 { ontology: races, history: { states: [state([person('Ana', 'races::Runner')])] } }],
['unknown-relation', HISTORIES, 'The history has a link of a relation that the ontology does not declare. The identifier gives the two types, the stereotype and the name, so changing any of them in the ontology makes an older history unreadable. Make the history again.',
 { ontology: races, history: { states: [state([person('Ana'), event('final', 'settled')], [link('ranAt', 'Ana', 'final')])] } }],
['ambiguous-relation', HISTORIES, 'Two associations without a name have the same two types and the same stereotype, one here and one in an imported ontology. A link of a history could be of either. Name the one that this ontology declares.',
 { ontology: 'ontology club\nimport people from <people.tonto>\nrelation people.Person [*] -- [*] (rivals) people.Person', others: { 'people.tonto': '/// @namespace https://example.org/people#\nontology people\nkind Person\nrelation Person [*] -- [*] (friends) Person' },
   history: { states: [state([])] } }],
['unsupported-value', HISTORIES, 'An attribute has a string, a number or a boolean in a history, an object with the attributes of its datatype, or a list of these. Leave an attribute without a value out.',
 { ontology: people, history: { states: [state([{ ...person('Ana', 'people::Person'), values: { age: null } }])] } }],
['missing-temporal-scope', HISTORIES, 'The axioms hold at every position of a history, and this fact can change. Put it in the states in which it holds. A fact that never changes can stay in the axioms, such as what kind of thing an individual is, or an attribute of a literal.',
 { ontology: 'ontology people\nkind Person\nphase Adult specializes Person', axioms: 'axioms residents of people\nindividual Ana: Adult', history: { states: [state([person('Ana', 'people::Person')])] } }],
['const-changed', HISTORIES, 'The attribute or the end is "const", so it keeps its value for as long as the individual exists. Correct the history, or remove "const" if the value can change.',
 { ontology: 'ontology roads\nkind Car { chassisNumber: const string }', history: { states: ['WBA31', 'WBA13'].map(chassisNumber => state([{ ...person('herbie', 'roads::Car'), values: { chassisNumber } }])) } }],
['add-only-removed', HISTORIES, 'The attribute or the end is "addOnly", so it can gain values and lose none. Correct the history, or remove "addOnly" if a value can be taken away.',
 { ontology: 'ontology people\nkind Person { degrees: addOnly string [*] }', history: { states: [['BSc', 'MSc'], ['MSc']].map(degrees => state([{ ...person('Ana', 'people::Person'), values: { degrees } }])) } }],
['immutable-pair-changed', HISTORIES, 'Neither a theorem nor a past conference can change, so whether the one was presented at the other cannot change either. This history gains or loses the pair. If the relation depends on something else that changes, define it by that.',
 { ontology: 'ontology talks\nabstractum Theorem\nevent Conference\nrelation Theorem [*] -- wasPresentedAt -- [*] Conference',
   history: { states: [[link('wasPresentedAt', 'pythagoras', 'icm', 'talks::Theorem->talks::Conference:')], []].map(links => state([abstract('pythagoras', 'talks::Theorem'), event('icm', 'settled', 'talks::Conference')], links)) } }],
['rigid-classification-changed', HISTORIES, 'An instance of a kind, a subkind or a category is one for as long as it exists. This history has one enter or leave such a type. Use a phase or a role if that can happen.',
 { ontology: 'ontology roads\nkind Vehicle\nsubkind Truck specializes Vehicle', history: { states: ['roads::Vehicle', 'roads::Truck'].map(type => state([person('v1', type)])) } }],
['event-classification-changed', HISTORIES, 'An event that has occurred cannot change, and neither can the types that it is an instance of. Classify it at its completion.',
 { ontology: races + '\nsubkind Marathon specializes Race', history: { states: ['races::Race', 'races::Marathon'].map(type => state([event('final', 'settled', type)])) } }],
['missing-settled-event', HISTORIES, 'What has occurred stays so, and a completed event belongs to every later state. Keep it there.',
 { ontology: races, history: { states: [state([event('final', 'settled')]), state([])] } }],
['missing-timeless-individual', HISTORIES, 'An abstract individual, such as a number or a theorem, neither begins nor ceases to exist. It belongs to every state of the history.',
 { ontology: 'ontology talks\nabstractum Theorem', history: { states: [state([]), state([abstract('pythagoras', 'talks::Theorem')])] } }],
['missing-endpoint-evidence', HISTORIES, 'A link needs both of its individuals to be instances of the types at its ends, at the right time. Who takes part in an event is present while it occurs, and who somebody depends on historically existed before. No state shows that here.',
 { ontology: races, history: { states: [state([event('final', 'settled')], [link('ranIn', 'Ana', 'final')])] } }],
['unsettled-endpoint', HISTORIES, 'The link follows from a completed event, and this event is still occurring. Record the link at the position at which the event is settled.',
 { ontology: races, history: { states: [state([person('Ana'), event('final', 'occurring')], [link('ranIn', 'Ana', 'final')])] } }],
['late-settled-link', HISTORIES, 'Who took part in an event is settled when the event is completed, who somebody descends from when they come to exist, and what is present in a situation when it begins. A later state cannot add to it. Give the link at the position at which it is settled.',
 { ontology: races, history: { states: [state([person('Ana'), event('final', 'settled')]), state([person('Ana'), event('final', 'settled')], [link('ranIn', 'Ana', 'final')])] } }],
['missing-type-signature', HISTORIES, 'A type that comes to exist during the history needs its supertypes, which the simulator gives in "signatures" at the same position.',
 { ontology: fleet, history: { states: [state([], [], [style('RoadBike')])] } }],
['unsupported-history-type', HISTORIES, 'A type that comes to exist during a history is a subkind, a role or a phase of one that the ontology declares. A new kind would bring individuals that the ontology says nothing about. Declare it there.',
 { ontology: fleet, history: { signatures: [signature({ Scooter: 'Bicycle' })], states: [state([], [], [style('Scooter', 'kind')])] } }],
['unavailable-classifier', HISTORIES, 'An individual is an instance of a type before the type exists. Add the type at that position, or classify the individual later.',
 { ontology: fleet, history: { signatures: [signature({}), signature({ RoadBike: 'Bicycle' })], states: [state([person('bike1', 'fleet::RoadBike')]), state([], [], [style('RoadBike')])] } }],
['unavailable-supertype', HISTORIES, 'A new type specializes one that does not exist at the same position. Add the supertype there or before.',
 { ontology: fleet, history: { signatures: [signature({ GravelBike: 'RoadBike' }), signature({ GravelBike: 'RoadBike', RoadBike: 'Bicycle' })],
   states: [state([], [], [style('GravelBike')]), state([], [], [style('GravelBike'), style('RoadBike')])] } }],
['type-disappeared', HISTORIES, 'A type exists from its introduction on, also when it has no instances left. Keep it in the later states.',
 { ontology: fleet, history: { signatures: [signature({ RoadBike: 'Bicycle' }), signature({})], states: [state([], [], [style('RoadBike')]), state([])] } }],
['type-definition-changed', HISTORIES, 'A type keeps its stereotype and its supertypes from its introduction on. With others it would be a different type, so give that one a name of its own.',
 { ontology: fleet + '\nsubkind RacingBike specializes Bicycle', history: { signatures: [signature({ TimeTrialBike: 'Bicycle' }), signature({ TimeTrialBike: 'RacingBike' })], states: [1, 2].map(() => state([], [], [style('TimeTrialBike')])) } }],
['late-timeless-classifier', HISTORIES, 'The instances of this type are abstract and exist at every position. As a subkind it classifies them at every position too, so it cannot be introduced later. Add it to the first state.',
 { ontology: 'ontology talks\ntype Field\nabstractum Theorem\n@instantiation relation Theorem [*] -- belongsTo -- [*] Field',
   history: { signatures: [{ schema: { classes: [] } }, { schema: { classes: [{ id: 'talks::GeometryTheorem', supertypes: ['talks::Theorem'] }] } }],
   states: [state([]), state([], [], [{ ...style('GeometryTheorem'), id: 'talks::GeometryTheorem', classes: ['talks::Field'] }])] } }],
];
