import { describe, expect, test } from 'vitest';
import { resolveAxioms } from '../src/state/evaluate.js';

const football = `ontology football
kind Person { age: number }
kind Club
role Player specializes Person
phase Adult specializes Person
phase Child specializes Person
disjoint complete genset ages { general Person specifics Adult, Child }
relator Membership {
    @begin startedOn: const date
    @end endedOn: const date [0..1]
    @mediation (memberships) [1..*] -- [1] (const player) Player
    @mediation [*] -- [1] (const club) Club
}
event Match {
    playedOn: const date
    isFinal: const boolean
}
subkind Final specializes Match
event Season { @structural (const season) [1] <>-- [1..*] (const seasonMatches) Match }
process Training
@participation relation Person (const participants) [1..*] -- playedIn -- [*] (addOnly matches) Match
@participation relation Player (const captains) [*] -- captained -- [*] (addOnly captaincies) Match
@participation relation Person (trainees) [*] -- trainsIn -- [*] (trainings) Training
relation Person (fans) [*] -- supports -- [*] (supported) Club
historicalRole Veteran specializes Person derivedFrom Person.playedIn
`;

/** The findings about what lasts, each as its severity, the end of its code, and the names that it is about. */
async function found(statement: string): Promise<string[]> {
    const { found } = await resolveAxioms({ ontology: football, axioms: `axioms rules of football\n${statement}` }), codes = /^(past-event-requires|membership-test)-/;
    expect(found.diagnostics.map(d => d.message), statement).toEqual([]);
    return (['warnings', 'hints'] as const).flatMap(severity => (found[severity] ?? []).filter(d => codes.test(d.code)).map(d => `${severity} ${d.code}`));
}
const member = ['warnings past-event-requires-membership'], phase = ['hints past-event-requires-membership'], existence = ['hints past-event-requires-existence'], redundant = ['hints membership-test-redundant'];

describe('what an invariant requires of whoever has a link to a past event', () => {
    test.each([
        'invariant: all p: Person, m: Match | playedIn(p, m) implies Player(p)',
        'invariant: all p: Person, m in p.matches | Player(p)',
        'invariant: all m: Match, p in m.participants | p in Player.instances',
        'invariant: all m: Match | m.participants subsets Player.instances',
        'invariant: Match.instances.participants subsets Player.instances',
        'invariant: all p: Person | some p.matches implies Player in p.types',
        'invariant: all p: Person | no p.matches or Player(p)',
        'invariant: all p: Person | not Player(p) implies no p.matches',
        'invariant: all p: Person | (no m: Match | playedIn(p, m)) or Player(p)',
        'invariant: no p: Person, m: Match | playedIn(p, m) and not Player(p)',
        'invariant: not (some p: Person | some p.matches and not Player(p))',
        'invariant: all p: Person, m: Final | playedIn(p, m) implies p.age > 3 and Player(p)',
        'invariant: all p: Person, m in p.matches | m.isFinal = true implies Player(p)',
        'invariant: let played(p: Person, m: Match) iff playedIn(p, m) | all p: Person, m: Match | played(p, m) implies Player(p)',
        'context Person { invariant: some matches implies Player(self) }',
        'context Match { invariant: participants subsets Player.instances }',
        'context Season { invariant: seasonMatches.participants subsets Player.instances }'
    ])('is that they remain in a role, in %s', async statement => {
        expect(await found(statement)).toEqual(member);
    });

    test('says which link and which role', async () => {
        const { found: { warnings } } = await resolveAxioms({ ontology: football, axioms: 'axioms rules of football\ninvariant: all p: Person, m: Match | playedIn(p, m) implies Player(p)' });
        expect(warnings?.map(w => w.message)).toEqual(['"playedIn" holds for good once the Match is over, but an instance of Player can cease to be one. This requires whoever has such a link to remain an instance of Player for as long as they exist. '
            + 'If they only had to be one at the time, say with dated events when they became one and ceased to be one. If nobody ceases to be one, make Player a historicalRole.']);
    });

    test('is less certain to be wrong of a phase', async () => {
        expect(await found('invariant: all p: Person, m in p.matches | Adult(p)')).toEqual(phase);
    });

    test.each([
        // Nobody leaves a historical role.
        'invariant: all p: Person, m in p.matches | Veteran(p)',
        // The condition can end as well.
        'invariant: all p: Person, m in p.matches | (some c: Club | supports(p, c)) implies Player(p)',
        'invariant: all p: Person, m in p.matches | p.age < 40 implies Player(p)',
        'invariant: all p: Adult, m in p.matches | Player(p)',
        'invariant: all p: Person, c: Club | supports(p, c) implies Player(p)',
        // Whoever takes part in a process does so now.
        'invariant: all p: Person, t: Training | trainsIn(p, t) implies Player(p)',
        // That one was, or of one of them, says nothing about each.
        'invariant: all m: Match | some p in m.participants | Player(p)',
        'invariant: all p: Person, m: Match | playedIn(p, m) implies not Player(p)',
        // The link is not about whoever has to be a player.
        'invariant: all p: Person, q: Person | some q.matches implies Player(p)',
        // A demand on the present, which is often meant.
        'invariant: all p: Person, m in p.matches | p.age > 3',
        // The dates say what was so at the time.
        'invariant: all p: Person, m in p.matches | some c: Membership | c.player = p and c.startedOn <= m.playedOn and (no c.endedOn or c.endedOn >= m.playedOn)',
        // The end has that type, about which the ontology is warned already.
        'invariant: all m: Match, p in m.captains | Player(p)',
        'conjecture: all p: Person, m in p.matches | Player(p)'
    ])('is nothing in %s', async statement => {
        expect(await found(statement)).toEqual([]);
    });

    test('is that they exist, if a past event is what leads to them', async () => {
        expect(await found('invariant: all m: Match, p in m.participants | Person(p)')).toEqual(existence);
        expect(await found('invariant: all m: Match | m.participants subsets Veteran.instances')).toEqual(existence);
        // Here each of them exists, and so does an event for good.
        expect(await found('invariant: all p: Person, m: Match | playedIn(p, m) implies Veteran(p)')).toEqual([]);
        expect(await found('invariant: all m: Match, p in m.participants | p in Person.instances implies Veteran(p)')).toEqual([]);
        expect(await found('invariant: all p: Person | p.matches subsets Match.instances')).toEqual([]);
    });
});

describe('a test of the type that a variable was introduced with', () => {
    test.each([
        'invariant: all p: Person, m: Match | playedIn(p, m) implies Person(p)',
        'invariant: all p: Player | p.age > 3 implies p in Person.instances and p.age < 90',
        'invariant: all m: Match | #{ p: Person | playedIn(p, m) and Person(p) } > 0',
        'context Player { invariant: some matches implies Person(self) and age > 3 }',
        'definition: Player iff some m: Match | m.isFinal = true and Match(m) and playedIn(self, m)'
    ])('is always true in %s', async statement => {
        expect(await found(statement)).toEqual(redundant);
    });

    test.each([
        'invariant: all p: Person, m: Match | playedIn(p, m) and Player(p) implies p.age > 3',

        // The whole of it says nothing, and one hint is enough.
        'invariant: all p: Person | Person(p)',
        'conjecture: all p: Person, m: Match | playedIn(p, m) implies Person(p)'
    ])('is no more than a question in %s', async statement => {
        expect(await found(statement)).toEqual([]);
    });
});
