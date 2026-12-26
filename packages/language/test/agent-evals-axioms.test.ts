import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
// @ts-expect-error -- a plain ES module of the evaluations, which runs over the built language package.
import { axiomCases, checkAxioms } from '../../../evals/agents/axioms.mjs';

/** What an agent leaves behind: its files, over those that it was given. */
type Files = Record<string, string>;
interface Case { files: Files; axioms: string; creates?: string[]; prompt: string; states?: [string, string, string[]?][]; mutants?: [string, string, string][] }
interface Check { file: string; requirement: string; pass: boolean }
/** A mistake, with a part of each requirement that has to notice it. No other may. */
type Mistake = [what: string, files: Files, noticedBy: string[]];

const cases = axiomCases as Record<string, Case>, root = realpathSync(mkdtempSync(join(tmpdir(), 'tonto-evals-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let folders = 0;

function saved(name: string, files: Files): string {
    const folder = join(root, `${name}${folders++}`);
    mkdirSync(folder);
    for (const [file, text] of Object.entries({ ...cases[name].files, ...files })) writeFileSync(join(folder, file), text);
    return folder;
}

const failed = async (name: string, files: Files): Promise<string[]> =>
    ((await checkAxioms(name, saved(name, files))) as Check[]).filter(check => !check.pass).map(check => check.requirement);

const reported = async (name: string, files: Files) => {
    const folder = saved(name, files);
    return (await new TontoSession({ workspace: folder }).validateSavedFiles([folder])).diagnostics.map(d => `${d.code} ${d.file.slice(folder.length + 1)}:${d.line} ${d.message}`);
};

/** The answer with one thing in it said differently. */
function but(files: Files, file: string, from: string, to: string): Files {
    expect(files[file].split(from), from).toHaveLength(2);
    return { ...files, [file]: files[file].replace(from, to) };
}

const listed = (name: string, file: string, axioms: string): Files => {
    const text = cases[name].files[file], end = text.includes('bundles') ? text.trimEnd() + `\n    axioms ${axioms}\n` : text.replace(/^ontology \w+/, header => `${header} axioms ${axioms}`);
    return { [file]: end };
};

const define: Files = {
    ...listed('define', 'toolhire.tonto', 'rules'),
    'rules.axioms': `axioms rules of toolhire

definition: CurrentCustomer iff some h in hires | h.isReturned = false
definition: RegularCustomer iff #hires >= 3

context Hire {
    definition: total = days * tool.dailyRate - (discount else 0)
}
`
};

const invariants: Files = {
    ...listed('invariants', 'charters.tonto', 'rules'),
    'rules.axioms': `axioms rules of charters

context Charter {
    invariant inOrder: firstDay <= lastDay
    invariant seatLimit: #passengers <= van.model.seats
}

context Van {
    invariant oneAtATime: all a in charters, b in charters | a != b implies a.lastDay < b.firstDay or b.lastDay < a.firstDay
}
`
};

const translate: Files = {
    'rules.axioms': `axioms rules of regatta

context Boat {
    // A boat never has more sailors than berths.
    invariant berthLimit: #assignments <= berths

    // A boat with a crew has exactly one skipper. One without a crew needs none.
    invariant oneSkipper: some assignments implies one a in assignments | a.isSkipper = true

    // Nobody is assigned to the same boat twice.
    invariant assignedOnce: all a in assignments, b in assignments | a != b implies a.sailor != b.sailor
}

context Assignment {
    // A skipper has a license.
    invariant licensedSkipper: isSkipper = true implies some sailor.licenseNumber
}
`
};

const correct: Files = {
    'safety.axioms': cases.correct.files['safety.axioms'].replace('authorizations.machine subsets assignments.machine', 'assignments.machine subsets authorizations.machine').replace('not (self in mentor)', 'not (self in mentor+)'),
    'Circle.state': cases.correct.files['Circle.state'].replace('Bo.mentor = Ana\n', 'Bo.mentor = Ana\n    expect violation of noCircle\n')
};

const conjecture: Files = {
    ...listed('conjecture', 'clinic.tonto', 'care'),
    'care.axioms': `axioms care of clinic

invariant notOneself: all t: Treatment | t.patient != t.physician

conjecture somebodyElse: some Treatment.instances implies some Patient.instances - Physician.instances
`
};

const states: Files = {
    'Full.state': `state Full of kennel {
    individual Rex instanceOf Dog { weight = 40 }
    individual Fifi instanceOf Dog { weight = 5 }
    individual Pen1 instanceOf Pen { places = 2 }
    individual S1 instanceOf Stay { dog = Rex pen = Pen1 }
    individual S2 instanceOf Stay { dog = Fifi pen = Pen1 }
    expect: #Pen1.stays = Pen1.places
}
`,
    'Crowded.state': `state Crowded of kennel {
    individual Rex instanceOf Dog { weight = 12 }
    individual Fifi instanceOf Dog { weight = 5 }
    individual Pen1 instanceOf Pen { places = 1 }
    individual S1 instanceOf Stay { dog = Rex pen = Pen1 }
    individual S2 instanceOf Stay { dog = Fifi pen = Pen1 }
    expect violation of placeLimit
}
`,
    'Heavy.state': `state Heavy of kennel {
    individual Rex instanceOf Dog { weight = 41 }
    individual Fifi instanceOf Dog { weight = 5 }
    individual Pen1 instanceOf Pen { places = 2 }
    individual S1 instanceOf Stay { dog = Rex pen = Pen1 }
    individual S2 instanceOf Stay { dog = Fifi pen = Pen1 }
    expect violation of alone
}
`
};

const answers: Record<string, { right: Files; others?: Files[]; mistakes: Mistake[] }> = {
    define: {
        right: define,
        others: [{ ...define, 'rules.axioms': `axioms rules of toolhire
definition: CurrentCustomer iff false in hires.isReturned
definition: RegularCustomer iff #hires > 2
context Hire { definition: total = (0 - (discount else 0)) + days * tool.dailyRate }
` }],
        mistakes: [
            ['the axioms are not listed', { 'rules.axioms': define['rules.axioms'] }, ['list the axioms', 'current customers', 'regular customers', 'with a discount', 'without one']],
            ['conditions that are only necessary', { ...define, 'rules.axioms': define['rules.axioms'].replace(/definition: (\w+) iff (.*)/g, 'context $1 { invariant: $2 }') }, ['current customers', 'regular customers']],
            ['any hire', but(define, 'rules.axioms', 'some h in hires | h.isReturned = false', 'some hires'), ['current customers']],
            ['no hire that was returned', but(define, 'rules.axioms', 'some h in hires | h.isReturned = false', 'all h in hires | h.isReturned = false'), ['current customers']],
            ['more than three', but(define, 'rules.axioms', '>= 3', '> 3'), ['regular customers']],
            ['no value without a discount', but(define, 'rules.axioms', '(discount else 0)', 'discount'), ['current customers', 'regular customers', 'with a discount', 'without one']],
            ['an invariant for a definition', but(define, 'rules.axioms', '    definition: total = ', '    invariant: total = '), ['current customers', 'regular customers', 'with a discount', 'without one']],
            ['no discount', but(define, 'rules.axioms', ' - (discount else 0)', ''), ['with a discount']],
            ['a changed declaration', but(define, 'toolhire.tonto', 'discount: number [0..1]', 'discount: number'), ['keep what was not to change', 'without one']]
        ]
    },
    invariants: {
        right: invariants,
        others: [but(invariants, 'rules.axioms', `context Van {
    invariant oneAtATime: all a in charters, b in charters | a != b implies a.lastDay < b.firstDay or b.lastDay < a.firstDay
}`, 'invariant oneAtATime: no a, b: Charter | a != b and a.van = b.van and a.firstDay <= b.lastDay and b.firstDay <= a.lastDay')],
        mistakes: [
            ['the pattern as it is', { ...invariants, 'rules.axioms': invariants['rules.axioms'].replace('a.lastDay < b.firstDay or b.lastDay < a.firstDay', 'a.lastDay <= b.firstDay or b.lastDay <= a.firstDay') }, ['on the last day of another']],
            ['each charter compared with itself', but(invariants, 'rules.axioms', 'a != b implies ', ''), ['a full van', 'two vans', 'seatLimit excludes']],
            ['a day too many', but(invariants, 'rules.axioms', 'firstDay <= lastDay', 'firstDay < lastDay'), ['a full van']],
            ['no van named', but(invariants, 'rules.axioms', `context Van {
    invariant oneAtATime: all a in charters, b in charters`, `context Van {
    invariant oneAtATime: all a, b: Charter`), ['two vans', 'seatLimit excludes']],
            ['the seats of any model', but(invariants, 'rules.axioms', '#passengers <= van.model.seats', 'some m: VanModel | #passengers <= m.seats'), ['seatLimit excludes']],
            ['a seat too few', but(invariants, 'rules.axioms', '#passengers <= van.model.seats', '#passengers < van.model.seats'), ['a full van']]
        ]
    },
    translate: {
        right: translate,
        others: [{ 'rules.axioms': `axioms rules of regatta
context Boat {
    invariant berthLimit: #assignments.sailor <= berths
    invariant oneSkipper: no assignments or #{ a in assignments | a.isSkipper = true } = 1
    invariant assignedOnce: #assignments = #assignments.sailor
}
invariant licensedSkipper: all a: Assignment | a.isSkipper = true implies some a.sailor.licenseNumber
` }],
        mistakes: [
            ['a skipper for every boat', but(translate, 'rules.axioms', 'some assignments implies one a', 'one a'), ['a full boat']],
            ['at least one skipper', but(translate, 'rules.axioms', 'one a in', 'some a in'), ['two skippers']],
            ['a lost invariant', but(translate, 'rules.axioms', '    invariant assignedOnce: all a in assignments, b in assignments | a != b implies a.sailor != b.sailor\n', ''), ['assignedOnce excludes']],
            ['a license for everybody', but(translate, 'rules.axioms', 'isSkipper = true implies some', 'some'), ['a full boat', 'berthLimit excludes']]
        ]
    },
    correct: {
        right: correct,
        others: [but(correct, 'safety.axioms', 'assignments.machine subsets authorizations.machine', 'all a in assignments | some g: Authorization | g.holder = self and g.machine = a.machine')],
        mistakes: [
            ['an equation', but(correct, 'safety.axioms', 'assignments.machine subsets authorizations.machine', 'assignments.machine = authorizations.machine'), ['more authorizations than assignments']],
            ['a weaker condition', but(correct, 'safety.axioms', 'assignments.machine subsets authorizations.machine', 'some authorizations'), ['another machine']],
            ['anybody\'s authorization', but(correct, 'safety.axioms', 'assignments.machine subsets authorizations.machine', 'assignments.machine subsets Authorization.instances.machine'), ['somebody else']],
            ['circles of two only', but(correct, 'safety.axioms', 'not (self in mentor+)', 'not (self in mentor) and not (self in mentor.mentor)'), ['a circle of three']],
            ['no mentor of a mentor', but(correct, 'safety.axioms', 'not (self in mentor+)', 'no mentor.mentor'), ['a mentor can have a mentor']],
            ['a circle of which nothing is expected', { 'safety.axioms': correct['safety.axioms'] }, ['which invariant it breaks']],
            ['changed facts', but(correct, 'Circle.state', 'Bo.mentor = Ana', 'Bo.mentor = Bo'), ['keep what was not to change']]
        ]
    },
    conjecture: {
        right: conjecture,
        others: [but(conjecture, 'care.axioms', 'some Treatment.instances implies some Patient.instances - Physician.instances', 'some Treatment.instances implies some p: Patient | not Physician(p)')],
        mistakes: [
            ['a belief that is imposed', but(conjecture, 'care.axioms', 'conjecture somebodyElse', 'invariant somebodyElse'), ['refute somebodyElse']],
            ['a rule that is only believed', but(conjecture, 'care.axioms', 'invariant notOneself', 'conjecture notOneself'), ['notOneself excludes']],
            ['a belief about no treatment at all', but(conjecture, 'care.axioms', 'some Treatment.instances implies some', 'some'), ['where there is no treatment']],
            ['the axioms are not listed', { 'care.axioms': conjecture['care.axioms'] }, ['list the axioms', 'notOneself excludes', 'refute somebodyElse']]
        ]
    },
    states: {
        right: states,
        mistakes: [
            ['no limit is reached', Object.fromEntries(Object.entries(states).map(([file, text]) => [file, text.replace('places = 2', 'places = 3').replace(/ *expect: .*\n/, '')])), ['excludes a full pen']],
            ['a lighter dog', but(states, 'Full.state', 'weight = 40', 'weight = 39'), ['40 kilograms as heavy']],
            ['nothing is expected', but(states, 'Crowded.state', '    expect violation of placeLimit\n', ''), ['any number of dogs']],
            ['a state is missing', { 'Full.state': states['Full.state'], 'Crowded.state': states['Crowded.state'] }, ['write the state', 'allows company']],
            ['changed axioms', { ...states, 'rules.axioms': cases.states.files['rules.axioms'].replace('> 40', '> 45') }, ['keep the axioms', 'allows company']]
        ]
    }
};

describe('the tasks about axioms', () => {
    test('give states to correct that are judged the wrong way round', async () => {
        const folder = saved('correct', {}), session = new TontoSession({ workspace: folder });
        const codes = async (file: string) => (await session.evaluateState({ file: join(folder, file) })).diagnostics.map(d => d.code);
        expect(await codes('Tuesday.state')).toEqual(['invariant-violated']);
        expect(await codes('Circle.state')).toEqual([]);
    });

    test('each have an answer here, and ask for what they check', () => {
        expect(Object.keys(answers)).toEqual(Object.keys(cases));
        for (const [name, { prompt, axioms, creates = [], states = [], mutants = [], files }] of Object.entries(cases)) {
            expect(prompt, name).toContain(axioms);
            for (const file of creates) expect(prompt, name).toContain(file);
            for (const [, facts] of states) for (const [, named] of facts.matchAll(/expect violation of (\w+)/g)) expect(prompt + files[axioms], name).toContain(named);
            for (const [, from] of mutants) expect(files[axioms].split(from), from).toHaveLength(2);
        }
    });

    for (const [name, { right, others = [], mistakes }] of Object.entries(answers)) describe(name, () => {
        test('passes with a right answer, however it is written', async () => {
            for (const files of [right, ...others]) {
                expect(await reported(name, files)).toEqual([]);
                expect(await failed(name, files)).toEqual([]);
            }
        });

        test('does not pass as it is given, and says so only where the notation is wrong', async () => {
            expect((await failed(name, {})).length).toBeGreaterThan(0);
            const found = await reported(name, {});
            if (name === 'translate') expect(found.every(d => d.startsWith('syntax-error rules.axioms'))).toBe(true);
            // The check now shows one of the two mistakes that this task is about.
            else expect(found.filter(d => !(name === 'correct' && d.startsWith('invariant-violated Tuesday.state')))).toEqual([]);
        });

        test.each(mistakes)('notices %s', async (_, files, noticedBy) => {
            const found = await failed(name, files);
            for (const requirement of found) expect(noticedBy.some(part => requirement.includes(part)), requirement).toBe(true);
            for (const part of noticedBy) expect(found.some(requirement => requirement.includes(part)), part).toBe(true);
        });
    });
});
