import type { StateRequest } from '../src/state/evaluate.js';

export const CLASSIFICATIONS = {
    ontology: `ontology astronomy
kind Galaxy
kind PlanetarySystem
category CelestialBody of functional-complexes
kind Star specializes CelestialBody`,
    axioms: '',
    state: 'state Bad of astronomy { individual g: Galaxy, CelestialBody }'
};

/**
 * States that together use every form of the resolved logic and break every
 * rule that an export carries over. An export is right about one of them if
 * it finds the same violations and answers as `evaluateState`.
 */
export interface TranslatedState extends StateRequest {
    name: string;
    axioms: string;
    queries: string[];
    /** What an export finds as well, since the evaluation ends before it gets there. */
    also?: string[];
    /** What a graph does not show, since it has a node for each occurrence of a value with attributes. */
    lostInGraph?: string[];
    /** Why Alloy leaves something out of it. */
    notInAlloy?: string;
}

const library = `ontology library
kind Person { age: number [0..1] name: string }
kind Book { title: string }
phase Adult specializes Person
phase Child specializes Person
disjoint complete genset ages { general Person specifics Adult, Child }
role Borrower specializes Person
relator Loan {
    @mediation (loans) [1..*] -- [1] (const borrower) Borrower
    @mediation (loans) [*] -- [1] (const book) Book
}`;
const lending = `axioms lending of library
definition: Adult iff some age and age >= 18
definition: Child iff not (some age and age >= 18)
definition: Borrower iff some loans
context Loan { invariant oldEnough: some borrower.age implies borrower.age >= 12 }
context Person { invariant named: name != "" }
invariant quiet: #Loan.instances < 3`;

const fleet = `ontology fleet
kind Bicycle { serial: string }
type Style { terrain: string fleetSize: number }
subkind Mountain specializes Bicycle
subkind Road specializes Bicycle
disjoint complete genset byStyle { general Bicycle categorizer Style specifics Mountain, Road }
@instantiation relation Bicycle [*] -- hasStyle -- [1..*] (styles) Style`;
const sizes = `axioms sizes of fleet
context Style { definition: fleetSize = #instances }
Mountain.terrain = "trails"
Road.terrain = "roads"`;

const stage = `ontology stage
kind Person {
    @begin birthDate: const date
    @end deathDate: const date [0..1]
}
relator Engagement {
    @mediation (engagements) [*] -- engages -- [1] (const actor) Person
    @mediation (contracts) [*] -- obliges -- [1] (const producer) Person
}
extrinsicMode Admiration {
    @characterization (admirations) [*] -- [1] (const admirer) Person
    @externalDependence (admiredIn) [*] -- [1] (const admired) Person
}
category Trait of intrinsic-modes
intrinsicMode Skill specializes Trait {
    @characterization (skills) [*] -- [1] (const owner) Person
}
intrinsicMode Nuance specializes Trait {
    @characterization (nuances) [*] -- [1] (const inTrait) Trait
}
event Performance {
    @begin startedOn: const date
    @end endedOn: const date
    @structural (const whole) [0..1] <>-- [*] (const acts) Performance
    @historicalDependence (addOnly followers) [*] -- followed -- [*] (const precedents) Performance
}
@participation relation Person (const cast) [1..*] -- playedIn -- [*] (addOnly performances) Performance
process Run {
    seats: number
    title: const string
    @end closedOn: const date [0..1]
    @constitution (const run) [0..1] -- [1..*] (addOnly nights) Performance
}
@participation relation Person (players) [1..*] -- playsIn -- [0..1] (current) Run`;
const lives = `
    individual Ana instanceOf Person { birthDate = date "1950-03-01" }
    individual Bo instanceOf Person { birthDate = date "1940-03-01" deathDate = date "1999-12-31" }
    individual Cy instanceOf Person { birthDate = date "1935-03-01" }`;

const holdings = `ontology holdings
datatype Identifier { code: const string }
datatype NationalIdentifier specializes Identifier { country: const string [0..1] }
category Item of functional-complexes {
    identifier: Identifier [0..1]
    shelfmark: Identifier
    nationalMark: NationalIdentifier [0..1]
    localMark: Identifier
    keywords: string [*]
    size: number
}
kind Painting specializes Item
kind Book specializes Item { identifier: Identifier  keywords: string [1..3] }
category Official specializes Item { keywords: string [2..*] }
subkind Statute specializes Book, Official { identifier: NationalIdentifier }
subkind Atlas specializes Book { shelfmark: NationalIdentifier }
disjoint complete genset items { general Item specifics Painting, Book }`;
const cataloging = `axioms cataloging of holdings
context Item {
    invariant: unique identifier
    definition: size = #keywords
    definition: shelfmark = (nationalMark else localMark)
}
context Book { invariant coded: identifier.code != "" }`;

const work = `ontology work
kind Person
role Employee specializes Person
kind Company
relator Employment {
    @mediation [*] -- [1] (const employee) Employee
    @mediation [*] -- [1] (const company) Company
}
@material relation Employee [*] -- worksFor -- [*] (employers) Company derivedFrom Employment`;
const employed = 'axioms employment of work\ndefinition: Employee iff some employers';

const sports = `ontology sports
kind Player { age: number appearances: number }
kind Team {
    [*] -- fields -- [*] (players) Player
    [*] -- fieldsVeteran -- [*] (veterans) Player specializes fields
}
subkind YouthTeam specializes Team {
    [*] -- fieldsJunior -- [*] (juniors redefines players) Player specializes fields
}`;
const squads = `axioms squads of sports
definition: fieldsJunior(t, p) iff p in t.players and p.age < 21
definition: fieldsVeteran(t, p) iff t in Team.instances and p.appearances > 100`;

const shop = `ontology shop
kind Order {
    subtotal: number
    shippingCost: number [0..1]
    units: number
    total: number
    unitPrice: number [0..1]
    [1] -- contains -- [*] (lines) OrderLine
}
kind OrderLine { price: number pieces: number }`;
const totals = `axioms totals of shop
context Order {
    definition: total = subtotal + (shippingCost else 0)
    definition: unitPrice = subtotal / units
    invariant worthwhile: units = 0 or subtotal / units > 0.5
    invariant itemized: all line in lines | line.price * line.pieces <= subtotal
}`;

const families = `ontology families
kind Person
relator Marriage { @mediation (marriages) [*] -- [2] (const spouses) Person }
@material relation Person [*] -- marriedTo -- [*] (partners) Person derivedFrom Marriage`;

const heights = `ontology people
kind Person { age: number }
quality Height {
    centimeters: number
    @characterization (height) [1] -- [1] (const bearer) Person
}
@comparative relation Person (taller) [*] -- tallerThan -- [*] (shorter) Person derivedFrom Height`;

const vehicles = `ontology transport
kind Vehicle
category VehicleType of types isPowerType
@instantiation relation Vehicle [*] -- hasType -- [1..*] VehicleType
type VehicleCategory
@instantiation relation Vehicle [*] -- categoryOf -- [*] VehicleCategory`;

const company = `ontology company
enum Grade { junior, senior }
kind Person {
    badge: string [0..1]
    grade: Grade
    @material (reports) [*] -- answersTo -- [0..1] (boss) Person
    @material (inferiors) [*] -- ranksBelow -- [*] (superiors) Person
    [*] -- trusts -- [*] (trusted) Person
    [*] -- avoids -- [*] (avoided) Person
}`;
const hierarchy = `axioms hierarchy of company
context Person {
    definition: superiors = boss+
    invariant: acyclic boss
    invariant: unique badge
    invariant: trusted disjoint avoided
    invariant led: grade = junior implies some boss
}`;

/** An attribute that a more specific type declares again, with one value and with several, and one of a type that a relation determines. */
const catalog = `ontology catalog
category Identified of functional-complexes {
    id: unique string [0..1]
    codes: unique number [*]
}
kind Star specializes Identified {
    id: const unique string
}
kind Galaxy specializes Identified
relation Star [*] -- within -- [0..1] (galaxy) Galaxy`;

const clinic = `ontology clinic
datatype Address { street: string city: string }
kind Patient { born: date home: Address [0..1] }
event Admission { @begin admittedAt: const datetime }
@participation relation Patient [1] -- wasAdmittedIn -- [*] (admissions) Admission
historicalRole FormerInpatient specializes Patient derivedFrom Patient.wasAdmittedIn`;
const records = `axioms records of clinic
context Patient {
    invariant plausible: born > date "1900-01-01"
    invariant local: some home implies home.city != ""
}`;

const art = `ontology art
kind Statue { @constitution (statue) [0..1] -- madeOf -- [0..*] (clays) Clay }
kind Clay { @constitution (clay) [0..1] -- builtOf -- [0..*] (statues) Statue }
kind Workshop { @componenthood (parent) [0..1] <>-- [*] (divisions) Workshop }`;

const insurance = `ontology insurance
category Agent of functional-complexes
kind Person specializes Agent
kind Company specializes Agent
kind Building
roleMixin Insured of functional-complexes
relator Policy {
    @mediation (policies) [*] -- [1] (const holder) Insured
    @mediation (policies) [*] -- [1] (const insurer) Company
}`;

const passports = `ontology travel
datatype PassportNumber { country: string digits: string }
datatype Address { street: string [0..1] city: string }
datatype ForeignAddress specializes Address { country: string }
kind Person {
    passport: PassportNumber [0..1]
    addresses: Address [*]
    inOslo: boolean
}
relation Person (holder) [0..1] -- identifiedBy -- [*] (numbers) PassportNumber`;

const clubs = `ontology clubs
kind Person { age: number nickname: string [0..1] }
kind Club { sizes: number [*] }
relation Person [*] -- knows -- [*] (friends) Person
relation Club (clubs) [*] -- admits -- [*] (members) Person`;

/** Each compares a count in a place of its own: with a value of an attribute, inside a quantifier, or twice. */
const counting = `axioms rules of clubs
context Club { invariant sized: #members in sizes }
context Person {
    invariant oneself: Person(self)
    invariant welcome: #(self + friends) in clubs.sizes
}
invariant eldest: one p: Person | #{ q: Person | q.age > p.age } = 0
invariant sociable: some p in Person.instances | all c in p.clubs | #(p + p.friends) = #c.members and #(p + p.friends) < 3`;

const grades = `ontology school
abstractum Grade { remark: string [0..1] }
enum LetterGrade specializes Grade { A, B, C, F }
enum PassFail specializes Grade { Passed, F }
datatype PointGrade specializes Grade { points: const number }
kind Exam {
    (exams) [*] -- gradedWith -- [0..1] (const grade) Grade
    (lettered) [*] -- gradedInLettersWith -- [0..1] (const letter subsets grade) LetterGrade
    bonus: const PointGrade [0..1]
}
kind Course { (courses) [0..2] -- uses -- [*] (scale) Grade }
subkind PassedInPoints specializes Exam`;
const grading = `axioms grading of school
individual Incomplete: Grade { remark = "to be repeated" }
LetterGrade.F.remark = "failed"
definition: PassedInPoints iff some g in self.grade | PointGrade(g) and g.points > 5
context Exam {
    invariant failing: some grade implies grade != PassFail.F
    invariant bonusCounts: some bonus implies bonus in self.grade
    invariant explained: some grade and LetterGrade(grade) and grade != A implies some grade.remark
}
invariant fourLetters: #LetterGrade.instances = 4
invariant passed: some c: Course | Passed in c.scale`;

/** What adds up numbers, of equal amounts and of nothing, over one variable or more. */
const market = `ontology market
kind Order {
    total: number
    limit: number
    [1] -- contains -- [*] (lines) OrderLine
}
kind OrderLine { price: number pieces: number }`;
const adding = `axioms adding of market
context Order {
    definition: total = sum l: lines | l.price * l.pieces
    invariant light: sum l: lines | l.pieces <= limit
}
invariant paid: sum o: Order, l: o.lines | l.price < 100`;

/** What takes the least and the greatest of some values. */
const races = `ontology races
kind Runner {
    limit: number
    fastest: number [0..1]
    latest: date [0..1]
    [1] -- ran -- [*] (runs) Run
}
event Run { minutes: const number held: const date }`;
const timing = `axioms timing of races
context Runner {
    definition: fastest = min r: runs | r.minutes
    definition: latest = max r: runs | r.held
    invariant inTime: some runs implies (max r: runs | r.minutes) <= limit
}`;
const notInAlloy = 'it adds up numbers, and those of a state are only names in Alloy';

export const TRANSLATED_STATES: readonly TranslatedState[] = [
    { name: 'sums', ontology: market, axioms: adding, notInAlloy, queries: ['A.total', 'B.total', 'sum l: OrderLine | l.price', 'sum o: Order, l: o.lines | l.pieces', '(sum x: {1, 2, 3.5} | x) / 2',
        '{ o: Order | o.total = sum l: o.lines | l.price }', 'sum p: OrderLine.instances.price | p'], state: `state Monday of market {
    individual A instanceOf Order { limit = 5 lines = {a, b} }
    individual a instanceOf OrderLine { price = 2.5 pieces = 2 }
    individual b instanceOf OrderLine { price = 2.5 pieces = 1 }
    individual B instanceOf Order { limit = 0 }
}` },
    { name: 'sums that invariants refuse', ontology: market, axioms: adding, notInAlloy, queries: [], state: `state Tuesday of market {
    individual A instanceOf Order { limit = 5 lines = {a, b} }
    individual a instanceOf OrderLine { price = 130 pieces = 4 }
    individual b instanceOf OrderLine { price = -10 pieces = 2 }
}` },
    { name: 'least and greatest values', ontology: races, axioms: timing, queries: ['Ana.fastest', 'Ana.latest', 'Bo.fastest', 'max r: Runner | #r.runs', 'min r: Run | r.held', 'max x: {3, 1, 2} | x',
        '(min r: Bo | r.fastest) = Bo.fastest and Bo.limit = 45', 'Bo.limit = 45 and (max r: Bo.runs | r.held) = Ana.latest'], state: `state Monday of races {
    individual Ana instanceOf Runner { limit = 45 runs = {a, b} }
    individual a instanceOf Run { minutes = 42.5 held = date "2026-01-07" }
    individual b instanceOf Run { minutes = 41 held = date "2026-01-05" }
    individual Bo instanceOf Runner { limit = 45 }
}` },
    { name: 'a greatest value above a limit', ontology: races, axioms: timing, queries: [], state: `state Tuesday of races {
    individual Ana instanceOf Runner { limit = 45 runs = {a, b} }
    individual a instanceOf Run { minutes = 48 held = date "2026-01-07" }
    individual b instanceOf Run { minutes = 41 held = date "2026-01-05" }
}` },
    { name: 'attributes that are unique', ontology: catalog, axioms: '', queries: ['Identified.instances', 'Sol.codes', '{ s: Star | s.id = "S1" }', 'Sol.codes disjoint Rigel.codes'], state: `state Monday of catalog {
    individual Sol instanceOf Star { id = "S1" codes = {1, 2} galaxy = Way }
    individual Rigel instanceOf Star { id = "S2" codes = 3 galaxy = Way }
    individual Way instanceOf Galaxy
    individual Andromeda instanceOf Galaxy { codes = 4 }
}` },
    { name: 'a value that instances of two types share', ontology: catalog, axioms: '', queries: [], state: `state Tuesday of catalog {
    individual Sol instanceOf Star { id = "S1" }
    individual Way instanceOf Galaxy { id = "S1" }
}` },
    { name: 'one of several values that two share', ontology: catalog, axioms: '', queries: [], state: `state Wednesday of catalog {
    individual Sol instanceOf Star { id = "S1" codes = {1, 2} }
    individual Rigel instanceOf Star { id = "S2" codes = {2, 3} }
}` },
    { name: 'combinations that share a value of each member', ontology: catalog, axioms: 'context Star { invariant: unique codes, galaxy }', queries: ['#Star.instances'], state: `state Thursday of catalog {
    individual Sol instanceOf Star { id = "S1" codes = 1 galaxy = Way }
    individual Rigel instanceOf Star { id = "S2" codes = 2 galaxy = Way }
    individual Way instanceOf Galaxy
}` },
    { name: 'counts among values, and what is absent on both sides', ontology: clubs, axioms: counting, queries: ['#Chess.members in Go.sizes', '#Go.members in Chess.sizes and #Go.members in Go.sizes',
        'Ana.nickname = Bo.nickname and Ana.nickname = Ana.nickname', 'Ana.nickname != Bo.nickname and Ana.age != Bo.age', '{ p: Person | p.nickname = Bo.nickname }', '{ c: Club | #c.members in c.sizes and #c.members > 1 and #c.members < 3 }'], state: `state Monday of clubs {
    individual Ana instanceOf Person { age = 30 friends = Bo }
    individual Bo instanceOf Person { age = 40 friends = Ana }
    individual Cy instanceOf Person { age = 20 nickname = "C" }
    individual Chess instanceOf Club { sizes = {2, 3} members = {Ana, Bo} }
    individual Go instanceOf Club { sizes = {1, 4} members = Cy }
}` },
    { name: 'each of several values among those that others have', ontology: clubs, axioms: 'invariant: {"Bo", "Cy"} subsets Person.instances.nickname', queries: ['({"Bo"} + {"Bo", "Cy"}) subsets Person.instances.nickname', '({"Bo"} + {"Al"}) subsets Person.instances.nickname'], state: `state Friday of clubs {
    individual Ana instanceOf Person { age = 30 nickname = "Bo" }
    individual Bea instanceOf Person { age = 31 nickname = "Cy" }
}` },
    { name: 'counts among values that are none of them', ontology: clubs, axioms: counting, queries: [], state: `state Tuesday of clubs {
    individual Ana instanceOf Person { age = 30 friends = Bo }
    individual Bo instanceOf Person { age = 30 }
    individual Chess instanceOf Club { sizes = 3 members = {Ana, Bo} }
}` },
    { name: 'phases, a role founded on a relator, and invariants', ontology: library, axioms: lending, queries: ['Adult.instances', 'Borrower.instances', '#Loan.instances', 'Bo.age', 'Adult.instances - Borrower.instances'], state: `state Monday of library {
    individual Emma instanceOf Book { title = "Emma" }
    individual Ana instanceOf Person { age = 30 name = "Ana" }
    individual Bo instanceOf Person { age = 9 name = "Bo" }
    individual Cy instanceOf Person { age = 41 name = "Cy" }
    individual L1 instanceOf Loan { borrower = Ana book = Emma }
    expect: Borrower.instances = {Ana}
}` },
    { name: 'an invariant that fails for one loan', ontology: library, axioms: lending, queries: [], state: `state Tuesday of library {
    individual Emma instanceOf Book { title = "Emma" }
    individual Bo instanceOf Person { age = 9 name = "Bo" }
    individual L1 instanceOf Loan { borrower = Bo book = Emma }
}` },
    { name: 'a claim that a definition does not bear out', ontology: library, axioms: lending, queries: [], state: `state Census of library {
    individual Bo instanceOf Adult { age = 9 name = "Bo" }
}` },
    { name: 'a multiplicity of a mediation', ontology: library, axioms: lending, queries: [], state: `state Wednesday of library {
    individual Ana instanceOf Person { age = 30 name = "Ana" }
    individual L1 instanceOf Loan { borrower = Ana }
}` },
    { name: 'types as values, and their sizes', ontology: fleet, axioms: sizes, queries: ['Style.instances', 'Mountain.fleetSize', 'trek.styles', 'Style.instances.instances.serial'], state: `state S1 of fleet {
    individual trek instanceOf Mountain { serial = "T1" }
    individual giant instanceOf Mountain { serial = "G1" }
    individual racer instanceOf Road { serial = "R1" }
}` },
    { name: 'a type that an enumeration leaves out', ontology: fleet, axioms: sizes, queries: [], state: 'state S2 of fleet { subkind Touring (instanceOf Style) specializes Bicycle }' },
    { name: 'disjoint types', ontology: fleet, axioms: sizes, queries: [], state: 'state S3 of fleet { individual hybrid instanceOf Mountain, Road { serial = "H1" } }' },
    { name: 'types that cover another', ontology: fleet, axioms: sizes, queries: [], also: ['multiplicity-violated'], state: 'state S4 of fleet { individual plain instanceOf Bicycle { serial = "P1" } }' },
    { name: 'a definition that reads the relation it is an end of', ontology: work, axioms: employed, queries: ['Employee.instances', 'Ana.employers'], state: `state Today of work {
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Acme instanceOf Company
    individual E instanceOf Employment { employee = Ana company = Acme }
}` },
    { name: 'a computed link that a state claims without evidence', ontology: work, axioms: employed, queries: [], also: ['membership-contradicts-definition'], state: `state Later of work {
    individual Ana instanceOf Person
    individual Acme instanceOf Company
    worksFor(Ana, Acme)
}` },
    { name: 'a redefinition', ontology: sports, axioms: squads, queries: [], state: `state Season of sports {
    individual Colts instanceOf YouthTeam
    individual Ana instanceOf Player { age = 19 appearances = 4 }
    individual Bo instanceOf Player { age = 23 appearances = 9 }
    fields(Colts, Ana)
    fields(Colts, Bo)
}` },
    { name: 'a computed link outside the one it specializes', ontology: sports, axioms: squads, queries: [], state: `state Reunion of sports {
    individual Reds instanceOf Team
    individual Ana instanceOf Player { age = 38 appearances = 140 }
}` },
    { name: 'arithmetic', ontology: shop, axioms: totals, queries: ['A.total', 'B.total', 'A.lines.price', 'B.unitPrice', '#{0.5, 1 / 2, 2 / 4}', '1 / 8 - 0.125', 'A.total >= 12 and 7 - 9 < 0'], state: `state Monday of shop {
    individual A instanceOf Order { subtotal = 10 shippingCost = 2.5 units = 4 lines = a }
    individual a instanceOf OrderLine { price = 2.5 pieces = 4 }
    individual B instanceOf Order { subtotal = 0 units = 0 }
}` },
    { name: 'arithmetic that an invariant refuses', ontology: shop, axioms: totals, queries: [], state: `state Tuesday of shop {
    individual A instanceOf Order { subtotal = 1 units = 4 lines = a }
    individual a instanceOf OrderLine { price = 0.5 pieces = 4 }
}` },
    { name: 'a definition beyond its ground', ontology: families, axioms: 'definition: marriedTo(a, b) iff a != b', queries: [], state: `state Today of families {
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Cy instanceOf Person
    individual M instanceOf Marriage { spouses = {Ana, Bo} }
}` },
    { name: 'a comparison', ontology: heights, axioms: 'definition: tallerThan(a, b) iff a.height.centimeters > b.height.centimeters', queries: ['Ana.shorter', 'Bo.shorter', 'Cy.taller'], state: `state Today of people {
    individual Ana instanceOf Person { age = 30 height = h1 }
    individual Bo instanceOf Person { age = 40 height = h2 }
    individual Cy instanceOf Person { age = 40 height = h3 }
    individual h1 instanceOf Height { centimeters = 180 }
    individual h2 instanceOf Height { centimeters = 170 }
    individual h3 instanceOf Height { centimeters = 170 }
}` },
    { name: 'a power type', ontology: vehicles, axioms: '', queries: ['VehicleCategory.supertypes', 'VehicleType.instances', 'scooter17 in VehicleCategory.instances.instances'], state: `state Today of transport {
    subkind Scooter (instanceOf VehicleCategory) specializes Vehicle
    individual scooter17 instanceOf Scooter
}` },
    { name: 'a type without an ultimate sortal', ontology: vehicles, axioms: '', queries: [], state: 'state Yesterday of transport { subkind Scooter specializes Vehicle }' },
    { name: 'a closure and constraints', ontology: company, axioms: hierarchy, queries: ['Ana.superiors', 'Cy.inferiors', '{ p: Person | p.grade = junior }', 'Ana.boss*'], state: `state Today of company {
    individual Ana instanceOf Person { grade = junior boss = Bo badge = "7" trusted = Bo avoided = Cy }
    individual Bo instanceOf Person { grade = senior boss = Cy badge = "8" }
    individual Cy instanceOf Person { grade = senior }
}` },
    { name: 'constraints that are broken', ontology: company, axioms: hierarchy, queries: [], state: `state Yesterday of company {
    individual Ana instanceOf Person { grade = junior boss = Bo badge = "7" trusted = Bo avoided = {Bo, Cy} }
    individual Bo instanceOf Person { grade = senior boss = Ana badge = "7" }
    individual Cy instanceOf Person { grade = junior }
}` },
    { name: 'a historical role, and values with parts', ontology: clinic, axioms: records, queries: ['FormerInpatient.instances', 'Ana.home.city', 'Ana.born', 'Patient.instances - FormerInpatient.instances'], state: `state Today of clinic {
    individual Ana instanceOf Patient { born = date "1990-04-01" home = Address { street = "Rua Sete" city = "Vitória" } }
    individual Bo instanceOf Patient { born = date "1988-02-29" }
    individual A1 instanceOf Admission { admittedAt = datetime "2026-01-05T10:00:00Z" }
    wasAdmittedIn(Ana, A1)
}` },
    { name: 'dates in an invariant', ontology: clinic, axioms: records, queries: [], state: 'state Yesterday of clinic { individual Ana instanceOf Patient { born = date "1890-04-01" } }' },
    { name: 'incompatible natures', ontology: 'ontology clinic\nkind Patient\ncategory Incident of events\nevent Fall specializes Incident', axioms: '', queries: [], state: 'state Monday of clinic { individual Ana instanceOf Patient, Incident }' },
    { name: 'a role of anything of a nature, whatever category it is in', ontology: insurance, axioms: 'axioms cover of insurance\ndefinition: Insured iff some p: Policy | self = p.holder', queries: ['Insured.instances', 'Agent.instances - Insured.instances'], state: `state Monday of insurance {
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Acme instanceOf Company
    individual tower instanceOf Building
    individual P1 instanceOf Policy { holder = Ana insurer = Acme }
    individual P2 instanceOf Policy { holder = tower insurer = Acme }
}` },
    { name: 'a value that identifies two things', ontology: passports, axioms: 'axioms rules of travel\ncontext Person { definition: inOslo = addresses.city = "Oslo" }', queries: [], state: `state Monday of travel {
    individual Ana instanceOf Person { numbers = PassportNumber { country = "NO" digits = "12" } }
    individual Bo instanceOf Person { numbers = {PassportNumber { digits = "12" country = "NO" }, PassportNumber { country = "BR" digits = "12" }} }
}`, lostInGraph: ['multiplicity-violated'] },
    { name: 'a value with exactly these attributes', ontology: passports, axioms: 'axioms rules of travel\ncontext Person { definition: inOslo = Address { city = "Oslo" } in addresses }', queries: ['{ p: Person | p.inOslo = true }', '#Ana.addresses'], state: `state Monday of travel {
    individual Ana instanceOf Person { addresses = {Address { city = "Oslo" street = "Karl Johans gate" }, ForeignAddress { city = "Oslo" country = "NO" }} }
    individual Bo instanceOf Person { addresses = Address { city = "Oslo" } }
}` },
    { name: 'attributes that more specific types declare again', ontology: holdings, axioms: cataloging,
        queries: ['Statute.instances.keywords', 'Item.instances.identifier.code', '{ i: Item | #i.keywords = 2 }', 'constitution.size', 'nightWatch.shelfmark.code'], state: `state Monday of holdings {
    individual constitution instanceOf Statute { identifier = NationalIdentifier { code = "A1" } keywords = {"law", "state"} localMark = Identifier { code = "L" } }
    individual ethics instanceOf Book { identifier = Identifier { code = "A1" } keywords = "virtue" localMark = Identifier { code = "B" } }
    individual nightWatch instanceOf Painting { localMark = Identifier { code = "C" } }
}` },
    { name: 'attributes that break what more specific types declare again', ontology: holdings, axioms: cataloging, queries: [], state: `state Yesterday of holdings {
    individual constitution instanceOf Statute { identifier = NationalIdentifier { code = "A1" } keywords = "law" localMark = Identifier { code = "S" } }
    individual waters instanceOf Atlas { identifier = NationalIdentifier { code = "A1" } keywords = "sea" localMark = Identifier { code = "W" } }
    individual ethics instanceOf Book { keywords = {"virtue", "mean", "good", "habit"} localMark = Identifier { code = "B" } }
    individual politics instanceOf Book { identifier = Identifier { code = "A1" } keywords = {"city", "law"} localMark = Identifier { code = "B" } }
}` },
    { name: 'values and literals that are instances of a class', ontology: grades, axioms: grading,
        queries: ['LetterGrade.instances', 'Exam.instances.grade', 'Exam.instances.grade[LetterGrade]', 'Exam.instances.grade.remark', 'PassedInPoints.instances', 'LetterGrade.F.exams', 'Physics.scale - LetterGrade.instances', '{ e: Exam | e.grade = PointGrade { points = 4 * 2 } }', 'Incomplete.exams'], state: `state Monday of school {
    individual e1 instanceOf Exam { letter = A }
    individual e2 instanceOf Exam { grade = LetterGrade.F }
    individual e3 instanceOf Exam { grade = PointGrade { points = 8 } bonus = PointGrade { points = 8 } }
    individual e4 instanceOf Exam { grade = Incomplete }
    individual e5 instanceOf Exam { grade = PointGrade { points = 5 remark = "just" } }
    individual Physics instanceOf Course { scale = {A, B, Passed, PointGrade { points = 8 }} }
}` },
    { name: 'values and literals that break what holds of the instances of a class', ontology: grades, axioms: grading, queries: [], state: `state Tuesday of school {
    individual e1 instanceOf Exam { letter = B }
    individual e2 instanceOf Exam { grade = PassFail.F bonus = PointGrade { points = 1 } }
    individual e3 instanceOf Exam { grade = {A, PointGrade { points = 2 }} }
    individual Physics instanceOf Course { scale = {A, PointGrade { points = 3 }} }
    individual Logic instanceOf Course { scale = {A, PointGrade { points = 3 }} }
    individual Botany instanceOf Course { scale = {A, PointGrade { points = 3 }} }
}` },
    { name: 'what holds of the individuals of every ontology', ontology: stage, axioms: '', queries: ['Performance.instances.acts', 'Nuance.instances.inTrait', 'Person.instances', 'Performance.instances.cast', 'Performance.instances.cast[Person]', 'Performance.instances.cast.deathDate', '{ p in Performance.instances.cast | not Person(p) }', 'Run.instances', 'Run.instances.players', 'Run.instances.nights', 'Run.instances.title', 'Run.instances.seats', '{ r: Run | no r.players }'], state: `state Good of stage {${lives}
    individual E instanceOf Engagement { actor = Ana producer = Cy }
    individual A instanceOf Admiration { admirer = Cy admired = Ana }
    individual S instanceOf Skill { owner = Ana }
    individual N instanceOf Nuance { inTrait = S }
    individual P instanceOf Performance { startedOn = date "1980-01-01" endedOn = date "1980-01-02" cast = {Ana, Bo, Dee} }
    former individual Dee instanceOf Person { birthDate = date "1942-03-01" }
    individual Q instanceOf Performance { startedOn = date "1980-01-02" endedOn = date "1980-01-02" whole = P cast = {Ana} precedents = R }
    individual R instanceOf Performance { startedOn = date "1950-03-01" endedOn = date "1950-03-01" cast = {Ana} }
    individual V instanceOf Run { title = "Hamlet" closedOn = date "1980-01-02" nights = {P, Q} }
    individual W instanceOf Run { title = "Macbeth" seats = 90 nights = R players = {Ana, Cy} }
}` },
    { name: 'a relator of one, a mode that depends on its bearer, and two circles', ontology: stage, axioms: '', queries: [], state: `state Bad of stage {${lives}
    individual E instanceOf Engagement { actor = Ana producer = Ana }
    individual A instanceOf Admiration { admirer = Cy admired = Cy }
    individual M instanceOf Nuance { inTrait = N }
    individual N instanceOf Nuance { inTrait = M }
    individual P instanceOf Performance { startedOn = date "1980-01-01" endedOn = date "1980-01-02" cast = Ana precedents = Q }
    individual Q instanceOf Performance { startedOn = date "1980-01-01" endedOn = date "1980-01-02" cast = Ana precedents = P }
}` },
    { name: 'an end before the beginning', ontology: stage, axioms: '', queries: [], state: 'state Bad of stage { individual Ana instanceOf Person { birthDate = date "1950-03-01" deathDate = date "1950-02-28" } }' },
    { name: 'a part that outlasts the event', ontology: stage, axioms: '', queries: [], state: `state Bad of stage {${lives}
    individual P instanceOf Performance { startedOn = date "1980-01-01" endedOn = date "1980-01-02" cast = Ana acts = Q }
    individual Q instanceOf Performance { startedOn = date "1980-01-02" endedOn = date "1980-01-03" cast = Ana }
}` },
    { name: 'a participant who came too late, and one who was dead', ontology: stage, axioms: '', queries: [], state: `state Bad of stage {${lives}
    individual P instanceOf Performance { startedOn = date "1945-01-01" endedOn = date "1945-01-02" cast = Ana }
    individual Q instanceOf Performance { startedOn = date "2000-01-01" endedOn = date "2000-01-02" cast = Bo }
}` },
    { name: 'a part of itself', ontology: art, axioms: '', queries: [], state: 'state Today of art { individual W instanceOf Workshop { divisions = W } }' },
    { name: 'constitution in a circle', ontology: art, axioms: '', queries: [], state: 'state Yesterday of art { individual S instanceOf Statue individual C instanceOf Clay madeOf(S, C) builtOf(C, S) }' },
    { name: 'a set that a state says is complete', ontology: 'ontology hiring\nkind Person\nkind Company\nrelation Person [*] -- worksFor -- [*] (employers) Company', axioms: '', queries: [], state: `state Monday of hiring {
    individual Acme instanceOf Company
    individual Globex instanceOf Company
    individual Ana instanceOf Person { employers = Acme }
    worksFor(Ana, Globex)
}` }
];
