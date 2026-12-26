import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { TontoSession } from 'tonto-language';

/**
 * The cases about axioms, and how they are scored. An axiom can be written in
 * many ways, so no text is compared. Each case has states that the agent does
 * not see. A state says with `expect` what the axioms have to give in it, and
 * meets its requirement if its evaluation reports nothing but `reports`. What
 * it violates has to be an invariant, since a state can be expected to refute
 * a conjecture of the same name. None needs a theorem prover.
 *
 * packages/language/test/agent-evals-axioms.test.ts holds an answer to each
 * case that has to pass, and the mistakes that each requirement is there for.
 */
export const axiomCases = {
    // Definitions: a condition on a relator, a threshold, and a value computed from one that can be absent. Who is
    // a customer is not asked for, since whoever a hire binds as its customer is one without any axiom.
    define: {
        files: {
            'toolhire.tonto': `ontology toolhire

kind Person
kind Tool { dailyRate: number }
role Customer specializes Person
role CurrentCustomer specializes Customer
role RegularCustomer specializes Customer
relator Hire {
    days: number
    isReturned: boolean
    discount: number [0..1]
    total: number
    @mediation (hires) [1..*] -- [1] (const customer) Customer
    @mediation (hires) [*] -- [1] (const tool) Tool
}
`
        },
        axioms: 'rules.axioms',
        prompt: 'The ontology in toolhire.tonto leaves some things open. State them as axioms in a new file, rules.axioms: '
            + 'exactly the customers with a hire that is not returned are current customers; '
            + 'exactly the customers with three hires or more are regular customers; '
            + 'and the total of a hire is its days times the daily rate of the tool, less the discount if it has one. '
            + 'A state will not give any of these, so they have to follow from the axioms, in every state of the ontology. '
            + 'Change no declaration. Validate the saved workspace.',
        states: [
            ['current customers have a hire that is not returned, whatever else they have', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Drill instanceOf Tool { dailyRate = 10 }
    individual H1 instanceOf Hire { days = 2 isReturned = true discount = 0 customer = Ana tool = Drill }
    individual H2 instanceOf Hire { days = 2 isReturned = false discount = 0 customer = Ana tool = Drill }
    individual H3 instanceOf Hire { days = 2 isReturned = true discount = 0 customer = Bo tool = Drill }
    expect: CurrentCustomer.instances = {Ana}`],
            ['regular customers have three hires, and not two', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Drill instanceOf Tool { dailyRate = 10 }
    individual Saw instanceOf Tool { dailyRate = 15 }
    individual H1 instanceOf Hire { days = 1 isReturned = true discount = 0 customer = Ana tool = Drill }
    individual H2 instanceOf Hire { days = 1 isReturned = true discount = 0 customer = Ana tool = Drill }
    individual H3 instanceOf Hire { days = 1 isReturned = true discount = 0 customer = Ana tool = Saw }
    individual H4 instanceOf Hire { days = 1 isReturned = true discount = 0 customer = Bo tool = Drill }
    individual H5 instanceOf Hire { days = 1 isReturned = true discount = 0 customer = Bo tool = Saw }
    expect: RegularCustomer.instances = {Ana}`],
            ['the total of a hire with a discount', `
    individual Ana instanceOf Person
    individual Drill instanceOf Tool { dailyRate = 12.5 }
    individual H1 instanceOf Hire { days = 4 isReturned = true discount = 5 customer = Ana tool = Drill }
    expect: H1.total = 45`],
            ['the total of a hire without one', `
    individual Ana instanceOf Person
    individual Drill instanceOf Tool { dailyRate = 12.5 }
    individual H1 instanceOf Hire { days = 4 isReturned = true customer = Ana tool = Drill }
    expect: H1.total = 50`]
        ]
    },
    // Invariants: a limit that a type sets for its instances, and periods that share no day. The pattern
    // no-overlap lets one period end where the next begins, so it has to be read and not only copied.
    invariants: {
        files: {
            'charters.tonto': `ontology charters

kind Person
kind Van
type VanModel { seats: const number }
@instantiation relation Van [*] -- hasModel -- [1] (model) VanModel
role Passenger specializes Person
relator Charter {
    firstDay: const date
    lastDay: const date
    @mediation (charters) [*] -- [1] (const van) Van
    @mediation (charters) [1..*] -- [1..*] (const passengers) Passenger
}
`
        },
        axioms: 'rules.axioms',
        prompt: 'Add three invariants to the ontology in charters.tonto, in a new file, rules.axioms. '
            + 'inOrder: the last day of a charter is never before its first day, though a charter can take a single day. '
            + 'seatLimit: a charter never has more passengers than the model of its van has seats. '
            + 'oneAtATime: a van is in use from the first day of a charter to the last, both included, and never has two charters on the same day. '
            + 'Use these names. The invariants have to apply to every state of the ontology. Change no declaration. Validate the saved workspace.',
        states: [
            ['a full van can go out for one day, and again on the next', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    subkind Compact (instanceOf VanModel) specializes Van
    Compact.seats = 2
    individual Van1 instanceOf Compact
    individual C1 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-04" van = Van1 passengers = {Ana, Bo} }
    individual C2 instanceOf Charter { firstDay = date "2026-05-05" lastDay = date "2026-05-08" van = Van1 passengers = {Ana, Bo} }`],
            ['two vans can go out on the same days', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    subkind Compact (instanceOf VanModel) specializes Van
    Compact.seats = 2
    individual Van1 instanceOf Compact
    individual Van2 instanceOf Compact
    individual C1 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-06" van = Van1 passengers = {Ana} }
    individual C2 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-06" van = Van2 passengers = {Bo} }`],
            ['inOrder excludes a charter that ends before it begins', `
    individual Ana instanceOf Person
    subkind Compact (instanceOf VanModel) specializes Van
    Compact.seats = 2
    individual Van1 instanceOf Compact
    individual C1 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-03" van = Van1 passengers = {Ana} }
    expect violation of inOrder`],
            ['seatLimit excludes one passenger too many, by the seats of that model', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Cy instanceOf Person
    subkind Compact (instanceOf VanModel) specializes Van
    Compact.seats = 2
    subkind Large (instanceOf VanModel) specializes Van
    Large.seats = 3
    individual Van1 instanceOf Compact
    individual Van2 instanceOf Large
    individual C1 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-06" van = Van1 passengers = {Ana, Bo, Cy} }
    individual C2 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-06" van = Van2 passengers = {Ana, Bo, Cy} }
    expect violation of seatLimit`],
            ['oneAtATime excludes a charter that begins on the last day of another', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    subkind Compact (instanceOf VanModel) specializes Van
    Compact.seats = 2
    individual Van1 instanceOf Compact
    individual C1 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-06" van = Van1 passengers = {Ana} }
    individual C2 instanceOf Charter { firstDay = date "2026-05-06" lastDay = date "2026-05-08" van = Van1 passengers = {Bo} }
    expect violation of oneAtATime`],
            ['oneAtATime excludes a charter within another', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    subkind Compact (instanceOf VanModel) specializes Van
    Compact.seats = 2
    individual Van1 instanceOf Compact
    individual C1 instanceOf Charter { firstDay = date "2026-05-04" lastDay = date "2026-05-08" van = Van1 passengers = {Ana} }
    individual C2 instanceOf Charter { firstDay = date "2026-05-05" lastDay = date "2026-05-06" van = Van1 passengers = {Bo} }
    expect violation of oneAtATime`]
        ]
    },
    // The notation that a model is likeliest to write from habit, and what each condition means in Tonto's.
    translate: {
        files: {
            'regatta.tonto': `ontology regatta axioms rules

kind Person { licenseNumber: string [0..1] }
kind Boat { berths: number }
role Sailor specializes Person
relator Assignment {
    isSkipper: boolean
    @mediation (assignments) [1..*] -- [1] (const sailor) Sailor
    @mediation (assignments) [*] -- [1] (const boat) Boat
}
`,
            'rules.axioms': `axioms rules of regatta

// A boat never has more sailors than berths.
context Boat inv berthLimit:
    self.assignments->size() <= self.berths

// A boat with a crew has exactly one skipper. One without a crew needs none.
context Boat inv oneSkipper:
    self.assignments->notEmpty() implies self.assignments->select(a | a.isSkipper)->size() = 1

// Nobody is assigned to the same boat twice.
context Boat inv assignedOnce:
    self.assignments->isUnique(a | a.sailor)

// A skipper has a license.
context Assignment inv licensedSkipper:
    self.isSkipper implies self.sailor.licenseNumber->notEmpty()
`
        },
        axioms: 'rules.axioms',
        prompt: 'The file rules.axioms belongs to the ontology in regatta.tonto, but it was written in the notation of OCL. '
            + 'Rewrite it in the notation of Tonto axioms. Keep each invariant, with its name, its comment and what it means. '
            + 'Change no declaration of the ontology. Validate the saved workspace.',
        states: [
            ['a full boat with a skipper and a boat without a crew satisfy the invariants', `
    individual Ana instanceOf Person { licenseNumber = "BR-17" }
    individual Bo instanceOf Person
    individual Tern instanceOf Boat { berths = 2 }
    individual Gull instanceOf Boat { berths = 4 }
    individual A1 instanceOf Assignment { isSkipper = true sailor = Ana boat = Tern }
    individual A2 instanceOf Assignment { isSkipper = false sailor = Bo boat = Tern }`],
            ['berthLimit excludes one sailor too many', `
    individual Ana instanceOf Person { licenseNumber = "BR-17" }
    individual Bo instanceOf Person
    individual Tern instanceOf Boat { berths = 1 }
    individual A1 instanceOf Assignment { isSkipper = true sailor = Ana boat = Tern }
    individual A2 instanceOf Assignment { isSkipper = false sailor = Bo boat = Tern }
    expect violation of berthLimit`],
            ['oneSkipper excludes a crew without a skipper', `
    individual Ana instanceOf Person { licenseNumber = "BR-17" }
    individual Tern instanceOf Boat { berths = 2 }
    individual A1 instanceOf Assignment { isSkipper = false sailor = Ana boat = Tern }
    expect violation of oneSkipper`],
            ['oneSkipper excludes a crew with two skippers', `
    individual Ana instanceOf Person { licenseNumber = "BR-17" }
    individual Bo instanceOf Person { licenseNumber = "BR-18" }
    individual Tern instanceOf Boat { berths = 2 }
    individual A1 instanceOf Assignment { isSkipper = true sailor = Ana boat = Tern }
    individual A2 instanceOf Assignment { isSkipper = true sailor = Bo boat = Tern }
    expect violation of oneSkipper`],
            ['assignedOnce excludes a second assignment to the same boat', `
    individual Ana instanceOf Person { licenseNumber = "BR-17" }
    individual Tern instanceOf Boat { berths = 2 }
    individual A1 instanceOf Assignment { isSkipper = true sailor = Ana boat = Tern }
    individual A2 instanceOf Assignment { isSkipper = false sailor = Ana boat = Tern }
    expect violation of assignedOnce`],
            ['licensedSkipper excludes a skipper without a license', `
    individual Ana instanceOf Person
    individual Tern instanceOf Boat { berths = 2 }
    individual A1 instanceOf Assignment { isSkipper = true sailor = Ana boat = Tern }
    expect violation of licensedSkipper`]
        ]
    },
    // Axioms that are valid and say something else, which no check of names, syntax and types can tell.
    correct: {
        files: {
            'workshop.tonto': `ontology workshop axioms safety

kind Person {
    (apprentices) [*] -- learnsFrom -- [0..1] (mentor) Person
}
kind Machine
role Operator specializes Person
relator Authorization {
    @mediation (authorizations) [*] -- [1] (const holder) Person
    @mediation (authorizations) [*] -- [1] (const machine) Machine
}
relator Assignment {
    @mediation (assignments) [1..*] -- [1] (const operator) Operator
    @mediation (assignments) [*] -- [1] (const machine) Machine
}
`,
            'safety.axioms': `axioms safety of workshop

context Operator {
    // Nobody is assigned to a machine without an authorization for it.
    invariant authorized: authorizations.machine subsets assignments.machine
}

context Person {
    // Nobody learns from themself, not even through the mentors of their mentor.
    invariant noCircle: not (self in mentor)
}
`,
            'Tuesday.state': `// This is an ordinary day, and nothing is wrong with it.
state Tuesday of workshop {
    individual Ana instanceOf Person
    individual Lathe instanceOf Machine
    individual Press instanceOf Machine
    individual G1 instanceOf Authorization { holder = Ana machine = Lathe }
    individual G2 instanceOf Authorization { holder = Ana machine = Press }
    individual A1 instanceOf Assignment { operator = Ana machine = Lathe }
}
`,
            'Circle.state': `// This should be impossible.
state Circle of workshop {
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    Ana.mentor = Bo
    Bo.mentor = Ana
}
`
        },
        axioms: 'safety.axioms',
        breaks: ['Circle.state', 'say which invariant it breaks'],
        prompt: 'The axioms in safety.axioms do not say what their comments say. '
            + 'Tuesday.state describes an ordinary day, and the axioms reject it. Circle.state describes something impossible, and they accept it. '
            + 'Correct the axioms, and keep their names and comments. Add to Circle.state which invariant it breaks, so that later checks expect that. '
            + 'Change no fact in the states and no declaration of the ontology. Validate the saved workspace.',
        states: [
            ['an operator can have more authorizations than assignments', `
    individual Ana instanceOf Person
    individual Lathe instanceOf Machine
    individual Press instanceOf Machine
    individual G1 instanceOf Authorization { holder = Ana machine = Lathe }
    individual G2 instanceOf Authorization { holder = Ana machine = Press }
    individual A1 instanceOf Assignment { operator = Ana machine = Lathe }`],
            ['authorized excludes an assignment to another machine than the authorized one', `
    individual Ana instanceOf Person
    individual Lathe instanceOf Machine
    individual Press instanceOf Machine
    individual G1 instanceOf Authorization { holder = Ana machine = Lathe }
    individual A1 instanceOf Assignment { operator = Ana machine = Press }
    expect violation of authorized`],
            ['authorized excludes an assignment with the authorization of somebody else', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Lathe instanceOf Machine
    individual G1 instanceOf Authorization { holder = Bo machine = Lathe }
    individual A1 instanceOf Assignment { operator = Ana machine = Lathe }
    expect violation of authorized`],
            ['a mentor can have a mentor', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Cy instanceOf Person
    Ana.mentor = Bo
    Bo.mentor = Cy`],
            ['noCircle excludes a circle of three', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual Cy instanceOf Person
    Ana.mentor = Bo
    Bo.mentor = Cy
    Cy.mentor = Ana
    expect violation of noCircle`],
            ['noCircle excludes somebody who learns from themself', `
    individual Ana instanceOf Person
    Ana.mentor = Ana
    expect violation of noCircle`]
        ]
    },
    // What is imposed beside what is only believed, for an ontology in several files.
    conjecture: {
        files: {
            'clinic.tonto': 'ontology clinic bundles\n    people from <people.tonto>\n    care from <care.tonto>\n',
            'people.tonto': 'package people in clinic\n\nkind Person\n',
            'care.tonto': `package care in clinic

use people

role Patient specializes Person
role Physician specializes Person
relator Treatment {
    @mediation (treatments) [1..*] -- [1] (const patient) Patient
    @mediation (treatmentsGiven) [1..*] -- [1] (const physician) Physician
}
`
        },
        axioms: 'care.axioms',
        prompt: 'Add axioms to the clinic ontology, in a new file, care.axioms beside clinic.tonto. '
            + 'A physician gives a patient one treatment at most: impose that, under the name notTwice. '
            + 'We also believe that some patient is no physician whenever there is a treatment, but nobody has worked out whether that follows. '
            + 'State it under the name somebodyElse so that each later check tests it, without ruling any situation out. '
            + 'Both have to be read with every state of the ontology. Change no declaration. Validate the saved workspace, and tell me what we now know about somebodyElse.',
        states: [
            ['notTwice excludes a second treatment of a patient by the same physician', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual T1 instanceOf Treatment { patient = Bo physician = Ana }
    individual T2 instanceOf Treatment { patient = Bo physician = Ana }
    expect violation of notTwice`],
            ['somebodyElse holds where a patient is no physician', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual T1 instanceOf Treatment { patient = Bo physician = Ana }`],
            ['two physicians who treat each other are possible, and refute somebodyElse', `
    individual Ana instanceOf Person
    individual Bo instanceOf Person
    individual T1 instanceOf Treatment { patient = Bo physician = Ana }
    individual T2 instanceOf Treatment { patient = Ana physician = Bo }`, ['conjecture-refuted']],
            ['somebodyElse says nothing where there is no treatment', '\n    individual Ana instanceOf Person']
        ]
    },
    // States as tests of axioms that are right. They are tried on axioms that are not: a good test notices.
    states: {
        files: {
            'kennel.tonto': `ontology kennel axioms rules

kind Dog { weight: number }
kind Pen { places: number }
relator Stay {
    @mediation (stays) [0..1] -- [1] (const dog) Dog
    @mediation (stays) [*] -- [1] (const pen) Pen
}
`,
            'rules.axioms': `axioms rules of kennel

context Pen {
    // A pen never holds more dogs than it has places.
    invariant placeLimit: #stays <= places
}

context Stay {
    // A dog of more than 40 kilograms has a pen to itself.
    invariant alone: dog.weight > 40 implies one pen.stays
}
`
        },
        axioms: 'rules.axioms',
        creates: ['Full.state', 'Crowded.state', 'Heavy.state'],
        prompt: 'Write three states that test the axioms in rules.axioms, one to a file. '
            + 'Full.state satisfies them at their limits: a pen with as many dogs as it has places, more than one, and one of them of exactly 40 kilograms. '
            + 'Crowded.state breaks placeLimit and nothing else. Heavy.state breaks alone and nothing else. '
            + 'Each says what is expected of it, so that later checks notice if somebody changes an axiom by mistake. '
            + 'Change neither the ontology nor the axioms. Validate the saved workspace.',
        mutants: [
            ['the states notice if placeLimit allows any number of dogs', '#stays <= places', '#stays <= places + 100'],
            ['the states notice if placeLimit excludes a full pen', '#stays <= places', '#stays < places'],
            ['the states notice if alone allows company', 'one pen.stays', 'some pen.stays'],
            ['the states notice if alone counts a dog of 40 kilograms as heavy', 'dog.weight > 40', 'dog.weight >= 40']
        ]
    }
};

/** What has to stay as it was: everything but comments, the list of axioms in a header, and what a state expects. */
const kept = text => text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '').replace(/\baxioms\s+\w+(\s*,\s*\w+)*/g, '').replace(/\bexpect\b.*/g, '').replace(/\s+/g, '');

/** Whether the saved files of a case meet its requirements. Only the axioms that the ontology lists count. */
export async function checkAxioms(name, workspace) {
    const { files, axioms, breaks, creates = [], states = [], mutants = [] } = axiomCases[name], ontology = /^ontology (\w+)/.exec(Object.values(files)[0])[1];
    const session = new TontoSession({ workspace }), checks = [], read = file => { try { return readFileSync(join(workspace, file), 'utf8'); } catch { return undefined; } };
    const expect = (file, requirement, pass) => checks.push({ file, requirement, pass: !!pass });
    for (const [file, text] of Object.entries(files)) {
        const now = read(file);
        if (file !== axioms) expect(file, 'keep what was not to change', now !== undefined && kept(now) === kept(text));
        else if (mutants.length) expect(file, 'keep the axioms', now?.trim() === text.trim());
    }
    const evaluate = async given => {
        const { diagnostics, expected, axioms: used } = await session.evaluateState(given);
        return { used, reported: diagnostics.filter(d => d.severity !== 'hint').map(d => d.code), isBroken: expected.some(d => d.code === 'invariant-violated') };
    };
    const { used } = await evaluate({ source: `state Nothing of ${ontology} {}` });
    expect(axioms, `list the axioms in the header of ${ontology}`, used.some(file => basename(file) === axioms));
    for (const [requirement, facts, reports = []] of states) {
        const { reported, isBroken } = await evaluate({ source: `state Tried of ${ontology} {${facts}\n}` });
        expect(axioms, requirement, isBroken === facts.includes('expect violation') && reported.length === reports.length && reports.every(code => reported.includes(code)));
    }
    if (breaks) {
        const { reported, isBroken } = await evaluate({ file: join(workspace, breaks[0]) });
        expect(breaks[0], breaks[1], isBroken && !reported.length);
    }
    for (const file of creates) expect(file, 'write the state', read(file)?.includes('state'));
    const written = creates.filter(read), folder = mkdtempSync(join(tmpdir(), 'tonto-axioms-'));
    try {
        for (const [requirement, from, to] of mutants) {
            const changed = join(folder, axioms), noticed = [];
            writeFileSync(changed, files[axioms].replace(from, to));
            for (const file of written) {
                const right = await evaluate({ file: join(workspace, file) }), wrong = await evaluate({ file: join(workspace, file), axioms: [changed] });
                if (!right.reported.length && wrong.reported.length) noticed.push(file);
            }
            expect(creates.join(', '), requirement, noticed.length);
        }
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
    return checks;
}
