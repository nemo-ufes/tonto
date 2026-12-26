/**
 * The patterns for axioms: how to say what declarations cannot.
 *
 * Each has the ontology that it is about, the axioms, and two states of it.
 * The first satisfies them and says what follows, and the second breaks the
 * one that the pattern is about and says so. `pattern-catalog.ts` evaluates
 * both, so neither an axiom that nothing satisfies nor one that excludes nothing
 * passes for a pattern. This module holds only the texts, since an editor in a
 * browser page offers them too.
 */
export interface AxiomPattern {
    name: string;
    group: string;
    title: string;
    intent: string;
    /** What is easy to get wrong about it. */
    note: string;
    source: string;
    /** The ontology file, which lists the axioms. */
    model: string;
    axioms: string;
    /** A state that satisfies the axioms, and one that does not. */
    states: readonly [string, string];
}

const DEFINITIONS = 'Axioms: definitions', CONSTRAINTS = 'Axioms: constraints', TIME = 'Axioms: order and time';

const CASES: ReadonlyArray<readonly [name: string, group: string, title: string, intent: string, note: string, source: string,
    texts: readonly [model: string, axioms: string, satisfied: string, broken: string]]> = [
['defined-role', DEFINITIONS, 'A role defined by its relator',
 'Exactly those who stand in a relationship play the role, so nobody has to say it of each of them.',
 'The mediation already excludes a borrower without a loan, and a loan to anybody else. The definition says that the loans decide it, so a state gives those and leaves the borrowers out. Write `iff` only if the relationship is all it takes: if a borrower also has to be of age, the condition says that too.',
 'Guizzardi 2005, §4.4 (roles and the relators that found them)',
 [`ontology library axioms lending
kind Person
kind Book
role Borrower specializes Person
relator Loan {
    @mediation (loans) [1..*] -- [1] (const borrower) Borrower
    @mediation (loans) [*] -- [1] (const book) Book
}`,
 `axioms lending of library
definition: Borrower iff some loans`,
 `state Monday of library {
    individual Ana: Person
    individual Bo: Person
    individual Dune: Book
    individual L1: Loan { borrower = Ana book = Dune }
    expect: Borrower.instances = {Ana}
}`,
 `state NoLoan of library {
    individual Bo: Borrower
    expect violation of "membership-contradicts-definition"
}`]],

['defined-phase', DEFINITIONS, 'Phases with a threshold',
 'An intrinsic value decides which phase something is in.',
 'Define one phase by the value and the other as what remains. Two conditions of their own, such as `age > 18` and `age < 18`, leave the boundary to neither, and the generalization set, which is complete, then excludes everyone who is 18.',
 'Guizzardi 2005, §4.3 (phases and the intrinsic conditions that they rest on)',
 [`ontology people axioms ages
kind Person {
    age: number
}
phase Child specializes Person
phase Adult specializes Person
disjoint complete genset lifeStages where Child, Adult specializes Person`,
 `axioms ages of people
definition: Adult iff age >= 18
definition: Child iff not Adult(self)`,
 `state Today of people {
    individual Ana: Person { age = 18 }
    individual Bo: Person { age = 17 }
    expect: Adult.instances = {Ana}
    expect: Child.instances = {Bo}
}`,
 `state TooYoung of people {
    individual Bo: Adult { age = 17 }
    expect violation of "membership-contradicts-definition"
}`]],

['derived-relation', DEFINITIONS, 'A relation that a path gives',
 'What relates two things is a chain of other relations, so the chain is all there is to say.',
 'Do not also give the pairs in a state: one that the path does not lead to is an error, and one that it does lead to adds nothing. A `@material` relation needs no axiom of this kind if its `derivedFrom` names the relator, which settles its pairs already. The bound `[0..4]` follows from that of the parents, and a check says so if the declaration has a weaker one.',
 'Halpin & Morgan 2008 (derived fact types)',
 [`ontology family axioms kinship
kind Person
relation Person [*] -- hasParent -- [0..2] (const parents) Person
relation Person [*] -- hasGrandparent -- [0..4] (const grandparents) Person`,
 `axioms kinship of family
definition: hasGrandparent(p, g) iff g in p.parents.parents`,
 `state ThreeGenerations of family {
    individual Rosa: Person
    individual Ana: Person { parents = {Rosa} }
    individual Bo: Person { parents = {Ana} }
    expect: Bo.grandparents = {Rosa}
    expect: no Ana.grandparents
}`,
 `state WrongGrandparent of family {
    individual Rosa: Person
    individual Bo: Person { parents = {Rosa} grandparents = {Rosa} }
    expect violation of "tuple-contradicts-definition"
}`]],

['computed-value', DEFINITIONS, 'A value that others give',
 'An attribute is computed, so it can never disagree with what it is computed from.',
 'A value that may be absent needs `else`, which says what the calculation then uses. Without it the sum has no value either, and the check asks for it. Restrict the inputs too: without `someNights` a stay of no nights would have a total.',
 'Warmer & Kleppe 2003 (derived values in OCL)',
 [`ontology lodging axioms prices
kind Person
kind Room
relator Stay {
    nights: number
    nightlyRate: number
    discount: number [0..1]
    total: number
    @mediation (stays) [*] -- [1] (const guest) Person
    @mediation (stays) [*] -- [1] (const room) Room
}`,
 `axioms prices of lodging
context Stay {
    definition: total = nights * nightlyRate - (discount else 0)
    invariant someNights: nights >= 1
}`,
 `state Weekend of lodging {
    individual Ana: Person
    individual Attic: Room
    individual S1: Stay { guest = Ana room = Attic nights = 2 nightlyRate = 80 }
    individual S2: Stay { guest = Ana room = Attic nights = 3 nightlyRate = 80 discount = 20 }
    expect: S1.total = 160
    expect: S2.total = 220
}`,
 `state NoNights of lodging {
    individual Ana: Person
    individual Attic: Room
    individual S1: Stay { guest = Ana room = Attic nights = 0 nightlyRate = 80 }
    expect violation of someNights
}`]],

['total-of-parts', DEFINITIONS, 'A total over several things',
 'What several things amount to is computed from each of them.',
 'Let the variable stand for the things and not for their values. `parcels.weight` is a set, in which two equal weights are one, so a sum over it can be too small. `min` and `max` have the same form. The sum of nothing is 0, but the least and the greatest of nothing are absent, and need `else` or a test where there may be nothing.',
 'Warmer & Kleppe 2003 (sums over collections in OCL)',
 [`ontology haulage axioms loads
kind Truck {
    maximumLoad: number
}
kind Parcel {
    weight: const number
}
relator Transport {
    load: number
    @mediation (transports) [*] -- [1] (const truck) Truck
    @mediation (transport) [0..1] -- [1..*] (const parcels) Parcel
}`,
 `axioms loads of haulage
context Transport {
    definition: load = sum p: parcels | p.weight
    invariant notOverloaded: load <= truck.maximumLoad
}`,
 `state Monday of haulage {
    individual Van: Truck { maximumLoad = 60 }
    individual Books: Parcel { weight = 12.5 }
    individual Records: Parcel { weight = 12.5 }
    individual Lamp: Parcel { weight = 4 }
    individual T1: Transport { truck = Van parcels = {Books, Records, Lamp} }
    expect: T1.load = 29
}`,
 `state TooHeavy of haulage {
    individual Van: Truck { maximumLoad = 60 }
    individual Stove: Parcel { weight = 45 }
    individual Safe: Parcel { weight = 45 }
    individual T1: Transport { truck = Van parcels = {Stove, Safe} }
    expect violation of notOverloaded
}`]],

['exclusive-ends', CONSTRAINTS, 'Two ends that nobody shares',
 'Whoever is at one end of a relationship is not at the other end of the same one.',
 'This is about one sale at a time: Ana can sell one car and buy another. If nobody who sells may ever buy, the roles themselves are disjoint, which a `disjoint genset` in the ontology says.',
 'Halpin & Morgan 2008, ch. 6 (exclusion constraints)',
 [`ontology market axioms sales
kind Person
kind Car
relator Sale {
    @mediation (sales) [*] -- soldBy -- [1] (const seller) Person
    @mediation (purchases) [*] -- boughtBy -- [1] (const buyer) Person
    @mediation (sales) [*] -- [1] (const car) Car
}`,
 `axioms sales of market
context Sale {
    invariant: seller disjoint buyer
}`,
 `state TwoSales of market {
    individual Ana: Person
    individual Bo: Person
    individual Beetle: Car
    individual Mini: Car
    individual S1: Sale { seller = Ana buyer = Bo car = Beetle }
    individual S2: Sale { seller = Bo buyer = Ana car = Mini }
    expect: Ana.sales.car = {Beetle}
    expect: Ana.purchases.car = {Mini}
}`,
 `state SoldToHerself of market {
    individual Ana: Person
    individual Beetle: Car
    individual S1: Sale { seller = Ana buyer = Ana car = Beetle }
    expect violation of "seller disjoint buyer"
}`]],

['unique-in-context', CONSTRAINTS, 'A name that is unique within something',
 'A number or a name tells things apart only among those of the same whole.',
 'Name everything that the combination takes. `unique number` alone would allow only one seat 1 in all rooms together. What a single attribute tells apart everywhere, such as a license plate, is declared with it in the ontology: `plate: unique string`.',
 'Halpin & Morgan 2008, ch. 4 (external uniqueness constraints)',
 [`ontology theater axioms seating
kind Room {
    @componenthood (room) [1] <>-- [2..*] (seats) Seat
}
kind Seat {
    number: string
}`,
 `axioms seating of theater
context Seat {
    invariant: unique number, room
}`,
 `state TwoRooms of theater {
    individual Main: Room
    individual Studio: Room
    individual Main1: Seat { number = "1" room = Main }
    individual Main2: Seat { number = "2" room = Main }
    individual Studio1: Seat { number = "1" room = Studio }
    individual Studio2: Seat { number = "2" room = Studio }
    expect: { s: Seat | s.number = "1" }.room = {Main, Studio}
}`,
 `state SameNumber of theater {
    individual Main: Room
    individual First: Seat { number = "1" room = Main }
    individual Second: Seat { number = "1" room = Main }
    expect violation of "unique number, room"
}`]],

['connected-within-whole', CONSTRAINTS, 'Parts that relate only within their whole',
 'Two paths from a part lead to the same whole.',
 'Declaring that elevators serve floors allows an elevator to serve the floors of another building, and no multiplicity excludes that. Compare the two paths. Both sides are sets, so this also holds an elevator to one building for all the floors that it serves. If it may serve none, write `served.building subsets building`.',
 'OMG UML 2.5.1, §11.2 (connectors within a structured classifier)',
 [`ontology buildings axioms elevators
kind Building {
    @componenthood (building) [1] <>-- [2..*] (floors) Floor
    @componenthood (building) [1] <>-- [*] (elevators) Elevator
}
kind Floor
kind Elevator
relation Elevator [*] -- serves -- [2..*] (served) Floor`,
 `axioms elevators of buildings
context Elevator {
    invariant ownBuilding: served.building = building
}`,
 `state OneTower of buildings {
    individual Tower: Building
    individual Ground: Floor { building = Tower }
    individual Top: Floor { building = Tower }
    individual Lift: Elevator { building = Tower served = {Ground, Top} }
    expect: Tower.elevators.served = Tower.floors
}`,
 `state NextDoor of buildings {
    individual Tower: Building
    individual Annex: Building
    individual Ground: Floor { building = Tower }
    individual Top: Floor { building = Tower }
    individual Cellar: Floor { building = Annex }
    individual Attic: Floor { building = Annex }
    individual Lift: Elevator { building = Tower served = {Ground, Attic} }
    expect violation of ownBuilding
}`]],

['conditional-requirement', CONSTRAINTS, 'A value that is needed in some cases',
 'What is optional in general is mandatory, or excluded, under a condition.',
 'A multiplicity cannot depend on anything, so the attribute stays `[0..1]` and the axiom says when it has a value. With `iff` an application that is not rejected has no reason. With `implies` it could have one.',
 'Warmer & Kleppe 2003 (invariants with implies)',
 [`ontology admissions axioms decisions
enum Status {
    pending,
    accepted,
    rejected
}
kind Person
kind School
relator Application {
    status: Status
    reason: string [0..1]
    @mediation (applications) [*] -- [1] (const applicant) Person
    @mediation (applications) [*] -- [1] (const school) School
}`,
 `axioms decisions of admissions
context Application {
    invariant explained: status = Status.rejected iff some reason
}`,
 `state Spring of admissions {
    individual Ana: Person
    individual Bo: Person
    individual Conservatory: School
    individual A1: Application { applicant = Ana school = Conservatory status = Status.accepted }
    individual A2: Application { applicant = Bo school = Conservatory status = Status.rejected reason = "late" }
    expect: { a: Application | some a.reason }.applicant = {Bo}
}`,
 `state Unexplained of admissions {
    individual Ana: Person
    individual Conservatory: School
    individual A1: Application { applicant = Ana school = Conservatory status = Status.rejected }
    expect violation of explained
}`]],

['qualified-minimum', CONSTRAINTS, 'At least one member of some sort',
 'A group needs somebody who meets a condition, besides any others.',
 'A multiplicity counts every member, whoever it is. Do not write `all m: members | m.isLicensed`, which demands it of each. To ask for two of them, count: `#{ m: Person | m in members and m.isLicensed } >= 2`.',
 'W3C OWL 2 Structural Specification, §8.3 (qualified cardinality)',
 [`ontology aviation axioms crews
kind Person {
    isLicensed: boolean
}
collective Crew {
    @membership (crews) [*] <>-- [2..*] (members) Person
}`,
 `axioms crews of aviation
context Crew {
    invariant hasPilot: some m: members | m.isLicensed
}`,
 `state NightFlight of aviation {
    individual Ana: Person { isLicensed = true }
    individual Bo: Person { isLicensed = false }
    individual Night: Crew { members = {Ana, Bo} }
    expect: #Night.members = 2
}`,
 `state NoPilot of aviation {
    individual Bo: Person { isLicensed = false }
    individual Cleo: Person { isLicensed = false }
    individual Night: Crew { members = {Bo, Cleo} }
    expect violation of hasPilot
}`]],

['value-set-by-type', CONSTRAINTS, 'A limit that the type of a thing sets',
 'A value of a type of things holds for each of its instances.',
 'The limit belongs to the model, so it is an attribute of the high-order type and is given once for each model. An attribute of the bicycle would repeat it for each one, and the repetitions could disagree.',
 'Fonseca, Almeida, Guizzardi & Carvalho 2021 (ML2, regularity features)',
 [`ontology cycling axioms loads
kind Bicycle {
    load: number
}
type BicycleModel {
    maximumLoad: const number
}
@instantiation relation Bicycle [*] -- hasModel -- [1] (model) BicycleModel`,
 `axioms loads of cycling
context Bicycle {
    invariant withinLimit: load <= model.maximumLoad
}`,
 `state Loaded of cycling {
    subkind CityBike (instanceOf BicycleModel) specializes Bicycle
    CityBike.maximumLoad = 120
    individual bike17: CityBike { load = 90 }
    expect: bike17.model = {CityBike}
}`,
 `state Overloaded of cycling {
    subkind CityBike (instanceOf BicycleModel) specializes Bicycle
    CityBike.maximumLoad = 120
    individual bike17: CityBike { load = 130 }
    expect violation of withinLimit
}`]],

['acyclic-dependency', TIME, 'A relation that never comes back',
 'Nothing depends on itself, neither directly nor through others.',
 'Excluding `self in prerequisites` alone still allows two courses that require each other. `acyclic` covers a chain of any length. Parthood needs no such axiom, since no part contains its own whole in any case.',
 'Halpin & Morgan 2008, ch. 7 (ring constraints)',
 [`ontology teaching axioms curriculum
kind Course
relation Course [*] -- requires -- [*] (prerequisites) Course`,
 `axioms curriculum of teaching
context Course {
    invariant: acyclic prerequisites
}`,
 `state Mathematics of teaching {
    individual Algebra: Course
    individual Calculus: Course { prerequisites = {Algebra} }
    individual Analysis: Course { prerequisites = {Calculus} }
    expect: Analysis.prerequisites+ = {Algebra, Calculus}
}`,
 `state Circular of teaching {
    individual Algebra: Course { prerequisites = {Calculus} }
    individual Calculus: Course { prerequisites = {Algebra} }
    expect violation of "acyclic prerequisites"
}`]],

['order-along-path', TIME, 'An order that a path follows',
 'Each step of a relation goes the same way on a scale, and therefore every chain of steps does.',
 'State it for one step. That it holds of all ancestors follows, and so does that nobody is their own ancestor, so neither is another invariant. Write such consequences as conjectures: `tonto prove` proves both of them from `older`, and a later change that breaks one is noticed.',
 'Halpin & Morgan 2008, ch. 7 (ring constraints)',
 [`ontology genealogy axioms births
kind Person {
    @begin birthDate: const date
}
relation Person (children) [*] -- hasParent -- [0..2] (const parents) Person`,
 `axioms births of genealogy
context Person {
    invariant older: all p: parents | p.birthDate < birthDate
    conjecture ancestorsOlder: all a: parents+ | a.birthDate < birthDate
    conjecture notOwnAncestor: not self in parents+
}`,
 `state ThreeGenerations of genealogy {
    individual Rosa: Person { birthDate = date "1931-05-02" }
    individual Ana: Person { birthDate = date "1958-11-20" parents = {Rosa} }
    individual Bo: Person { birthDate = date "1990-03-14" parents = {Ana} }
    expect: Bo.parents+ = {Ana, Rosa}
}`,
 `state YoungerParent of genealogy {
    individual Rosa: Person { birthDate = date "1999-05-02" }
    individual Ana: Person { birthDate = date "1958-11-20" parents = {Rosa} }
    expect violation of older
}`]],

['within-period', TIME, 'Something that lasts only while something else does',
 'The period of one thing lies within that of another.',
 'That a loan is made under a membership does not yet say when. Compare both ends: a loan that began during the membership could still have outlasted it. Whatever is still going on has no end, so say what holds as soon as there is one. The limits are part of the period, hence `>=` and `<=`. Two things need no axiom, since they hold in every ontology with `@begin` and `@end`: nothing ends before it begins, and a part of an event, as a talk is of a conference, lies within its time.',
 'Allen 1983 (the relations between intervals)',
 [`ontology library axioms lending
kind Person
kind Library
kind Copy
relator Membership {
    @begin startedOn: const date
    @end endedOn: const date [0..1]
    @mediation (memberships) [*] -- [1] (const member) Person
    @mediation (memberships) [*] -- [1] (const library) Library
}
relator Loan {
    @begin lentOn: const date
    @end returnedOn: const date [0..1]
    @mediation (loans) [*] -- [1] (const copy) Copy
    @mediation (loans) [*] -- [1] (const membership) Membership
}`,
 `axioms lending of library
context Loan {
    invariant afterStart: lentOn >= membership.startedOn
    invariant beforeEnd: some membership.endedOn implies some returnedOn and returnedOn <= membership.endedOn
}`,
 `state Autumn of library {
    individual Ana: Person
    individual City: Library
    individual Atlas: Copy
    individual M: Membership { member = Ana library = City startedOn = date "2025-01-10" endedOn = date "2026-01-10" }
    individual L: Loan { copy = Atlas membership = M lentOn = date "2025-10-01" returnedOn = date "2025-10-20" }
    expect: M.loans = {L}
}`,
 `state Overdue of library {
    individual Ana: Person
    individual City: Library
    individual Atlas: Copy
    individual M: Membership { member = Ana library = City startedOn = date "2025-01-10" endedOn = date "2026-01-10" }
    individual L: Loan { copy = Atlas membership = M lentOn = date "2025-12-20" returnedOn = date "2026-01-15" }
    expect violation of beforeEnd
}`]],

['no-overlap', TIME, 'Periods that do not overlap',
 'One thing serves one purpose at a time.',
 'Two periods are apart if either ends before the other begins, so the axiom needs both. Compare only distinct reservations: without `a != b` each one overlaps itself. With `<=`, a guest can arrive on the day when another leaves.',
 'Allen 1983 (the relations between intervals)',
 [`ontology lodging axioms reservations
kind Person
kind Room
relator Reservation {
    arrival: const date
    departure: const date
    @mediation (reservations) [*] -- [1] (const guest) Person
    @mediation (reservations) [*] -- [1] (const room) Room
}`,
 `axioms reservations of lodging
context Reservation {
    invariant inOrder: arrival < departure
}
context Room {
    invariant oneAtATime: all a: reservations, b: reservations | a != b implies
        a.departure <= b.arrival or b.departure <= a.arrival
}`,
 `state June of lodging {
    individual Ana: Person
    individual Attic: Room
    individual R1: Reservation { guest = Ana room = Attic arrival = date "2026-06-01" departure = date "2026-06-03" }
    individual R2: Reservation { guest = Ana room = Attic arrival = date "2026-06-03" departure = date "2026-06-04" }
    expect: Attic.reservations = {R1, R2}
}`,
 `state DoubleBooked of lodging {
    individual Ana: Person
    individual Attic: Room
    individual R1: Reservation { guest = Ana room = Attic arrival = date "2026-06-01" departure = date "2026-06-03" }
    individual R2: Reservation { guest = Ana room = Attic arrival = date "2026-06-02" departure = date "2026-06-04" }
    expect violation of oneAtATime
}`]]
];

export const AXIOM_PATTERNS: readonly AxiomPattern[] = CASES.map(([name, group, title, intent, note, source, [model, axioms, ...states]]) =>
    ({ name, group, title, intent, note, source, model, axioms, states }));

const nameOf = (text: string) => /^\w+ (\w+)/.exec(text)![1];

/** The files of a pattern, named as an author would name them: the ontology, its axioms and the two states. */
export const axiomPatternFiles = ({ model, axioms, states }: AxiomPattern): { file: string; text: string }[] => [
    { file: `${nameOf(model)}.tonto`, text: model }, { file: `${nameOf(axioms)}.axioms`, text: axioms }, ...states.map(text => ({ file: `${nameOf(text)}.state`, text }))
];

/** What an editor inserts into a document of axioms, which has a header already. */
export const axiomPatternBody = ({ axioms }: AxiomPattern): string => axioms.slice(axioms.indexOf('\n') + 1);

/**
 * The axioms as an editor snippet. Whoever inserts them has an ontology with
 * other names, so each name that the ontology of the pattern declares is a
 * linked placeholder, and so is that of an invariant. A variable is not, since
 * it means the same in any ontology.
 */
export function axiomPatternSnippet(pattern: AxiomPattern): string {
    const body = axiomPatternBody(pattern), words = (text: string) => text.match(/[A-Za-z_]\w*/g) ?? [];
    const declared = new Set(words(pattern.model)), named = new Set([...body.matchAll(/\b(?:invariant|conjecture) (\w+):/g)].map(match => match[1]));
    const variables = new Set([...body.matchAll(/\b(?:all|some|no|one) ([^|{]*?)\|/g), ...body.matchAll(/^definition: \w+\(([^)]*)\) iff/gm)].flatMap(match => match[1].split(',')).map(part => words(part)[0]));
    const stops = new Map<string, number>();
    const text = body.replace(/[\\$}]/g, character => `\\${character}`).replace(/[A-Za-z_]\w*/g, word => {
        if (variables.has(word) || KEYWORDS.has(word) || !declared.has(word) && !named.has(word)) return word;
        const known = stops.get(word);
        if (known) return `\${${known}}`;
        stops.set(word, stops.size + 1);
        return `\${${stops.size}:${word}}`;
    });
    return `${text}$0`;
}

/** The words of both notations that a pattern could have in its ontology and in its axioms. */
const KEYWORDS = new Set(['disjoint', 'complete', 'axioms', 'of', 'in', 'subsets']);
