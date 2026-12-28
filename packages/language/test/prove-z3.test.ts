import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TontoSession, type ProveRequest } from '../src/api.js';
import { renderProofs } from '../src/proof-report.js';
import { findZ3, nameOf } from '../src/prove.js';
import { proofBy, situationBy, type Single } from '../src/state/smt.js';
import { canonicalRealPath } from '../src/utils/paths.js';

/** The configuration of the tests hides Z3 from all others. */
const z3 = process.env.TONTO_TEST_Z3 || 'z3', isInstalled = spawnSync(z3, ['--version']).status === 0;

afterEach(() => { vi.unstubAllEnvs(); });

function folder(files: Record<string, string>): string {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-z3-')));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    return root;
}

function program(script: string): string {
    const file = join(folder({ program: `#!/bin/sh\n${script}\n` }), 'program');
    chmodSync(file, 0o755);
    return file;
}

/** A prover that never knows anything, so that whatever is answered comes from Z3. */
const silent = () => program('cat > /dev/null; exit 1');

const declared = `tff(thing_decl, type, thing: $tType).
tff(order_decl, type, order: thing > $o).
tff(price_decl, type, price: (thing * $rat) > $o). % Order.price
tff(marks_decl, type, marks: (thing * $rat) > $o).
tff(anna_decl, type, anna: thing).
tff(price_ends, axiom, ! [X: thing, Y: $rat]: (price(X, Y) => order(X))).
tff(price_multiplicity, axiom, ! [X: thing]: (order(X) => (? [Y: $rat]: price(X, Y) & ! [Y: $rat, Z: $rat]: ((price(X, Y) & price(X, Z)) => Y = Z)))).
`, singles: Single[] = [{ predicate: 'price', by: ['price_ends', 'price_multiplicity'] }];

const said = (text: string) => text.split('\n').filter(line => line.startsWith('(assert') || line.startsWith('(declare-fun'));

describe('a problem for Z3', () => {
    const goal = 'tff(goal, conjecture, ! [X: thing, Y: $rat]: (price(X, Y) => $less($product(Y, -3/2), 2/1))).\n';

    test('has a function for an attribute with at most one value', () => {
        const lines = said(proofBy(declared + goal, singles).write(1000));
        expect(lines).toContain('(declare-fun $price.of ($thing) Real)');
        expect(lines).toContain('(declare-fun $marks ($thing Real) Bool)');
        expect(lines.at(-1)).toBe('(assert (not (forall ((X $thing) (Y Real)) (=> (and ($price.has X) (= Y ($price.of X))) (< (* Y (- (/ 3.0 2.0))) 2.0)))))');
    });

    test('has none where the statement is left out that limits it', () => {
        const lines = said(proofBy(declared.replace(/^tff\(price_ends.*\n/m, '') + goal, singles).write(1000));
        expect(lines).toContain('(declare-fun $price ($thing Real) Bool)');
    });

    test('names its statements to learn what a proof needs, and adds what limits an attribute in it', () => {
        const asked = proofBy(declared + goal, singles, true);
        expect(asked.write(1000)).toContain(':named said.price_ends))');
        expect(asked.read('unsat\n(said.goal)\n')).toEqual({ op: 'proof', from: ['goal', 'price_ends', 'price_multiplicity'] });
    });

    test('settles nothing if Z3 cannot read some of it', () => {
        expect(proofBy(declared + goal, singles).read('(error "line 3")\nunsat\n')).toEqual({ op: 'nothing' });
        expect(proofBy(declared + goal, singles).read('unsat\n(error "no model")\n')).toEqual({ op: 'proof' });
        expect(situationBy(declared + goal, singles).read('(error "line 3")\nsat\n(\n)\n')).toEqual({ op: 'nothing' });
    });
});

describe('a model of Z3', () => {
    const model = (price: string) => `sat
(
  ;; universe for $thing:
  ;;   $thing!val!0 $thing!val!1
  (declare-fun $thing!val!0 () $thing)
  (declare-fun $thing!val!1 () $thing)
  (forall ((x $thing)) (or (= x $thing!val!0) (= x $thing!val!1)))
  (declare-fun number!val!0 () number)
  (define-fun $anna () $thing
    $thing!val!1)
  (define-fun $order ((x!0 $thing)) Bool
    (let ((a!1 (not (= x!0 $thing!val!0)))) (and a!1 (exists ((y $thing)) (distinct x!0 y)))))
  (define-fun $price.has ((x!0 $thing)) Bool
    ($order x!0))
  (define-fun $price.of ((x!0 $thing)) Real
    (ite (= x!0 $thing!val!1) ${price} 7.0))
  (define-fun number.value ((x!0 number)) Real
    (- 1.0 (k!1 x!0)))
  (define-fun k!1 ((x!0 number)) Real
    3.0)
  (define-fun $marks ((x!0 $thing) (x!1 number)) Bool
    (< 0.5 1.0))
)
`;

    test('is read as a finite one, with its numbers', () => {
        const found = situationBy(declared, singles).read(model('(/ 3.0 2.0)'));
        expect(found.op === 'model' && found.output?.split('\n').slice(1, -2)).toEqual([
            'tff(declare_fmb_thing_1,type,fmb_thing_1:thing).', 'tff(declare_fmb_thing_2,type,fmb_thing_2:thing).', 'tff(anna_definition,axiom,anna = fmb_thing_2).',
            'tff(fmb_number_1_value,axiom,fmb_number_1 = 3/2).', 'tff(fmb_number_2_value,axiom,fmb_number_2 = -2/1).',
            '    & order(fmb_thing_2)', '    & price(fmb_thing_2,fmb_number_1)', '    & marks(fmb_thing_1,fmb_number_2)', '    & marks(fmb_thing_2,fmb_number_2)'
        ]);
    });

    test('has hundredths where these are looked for', () => {
        const asked = situationBy(declared, singles, 100), found = asked.read(model('150'));
        expect(asked.write(1000)).toContain('(/ (to_real ($price.of X)) 100.0)');
        expect(found.op === 'model' && found.output).toContain('fmb_number_1 = 3/2');
    });

    test('gives no state if a number in it is no fraction', () => {
        expect(situationBy(declared, singles).read(model('(root-obj (+ (^ x 2) (- 2)) 1)'))).toEqual({ op: 'model' });
    });
});

const shop = {
    'shop.tonto': `ontology shop axioms rules
kind Customer { limit: number }
kind Order { subtotal: number tax: number shipping: number total: number rate: number }
kind Rectangle { width: number height: number area: number perimeter: number }
relation Order [*] -- placedBy -- [1] (customer) Customer
`, 'rules.axioms': `axioms rules of shop
context Order {
    definition: total = subtotal + tax + shipping
    invariant paid: subtotal > 0
    invariant fees: tax >= 0 and shipping >= 0
    invariant within: total <= customer.limit
    invariant share: rate >= 0 and rate <= 1
    invariant taxed: tax = subtotal * rate
}
context Rectangle {
    definition: area = width * height
    definition: perimeter = 2 * (width + height)
    invariant positive: width > 0 and height > 0
}
conjecture c1: all o: Order | o.total > 0
conjecture c2: all o: Order | o.tax <= o.subtotal
conjecture c3: all o: Order | o.total <= 2 * o.subtotal + o.shipping
conjecture c4: all o: Order, p: Order | o.customer = p.customer implies o.total + p.total <= 2 * o.customer.limit
conjecture c5: all r: Rectangle | r.width = r.height implies 16 * r.area = r.perimeter * r.perimeter
conjecture c6: all r: Rectangle | 16 * r.area <= r.perimeter * r.perimeter
conjecture f1: all o: Order | o.total < 1000
conjecture f2: all o: Order | o.tax < o.shipping
conjecture f3: all r: Rectangle | r.area > r.perimeter
`
};

const ask = async (files: Record<string, string>, request: ProveRequest = {}) => {
    const root = folder(files);
    const { ontologies, diagnostics } = await new TontoSession({ workspace: root }).prove([root], { seconds: 3, ...request });
    expect(diagnostics).toEqual([]);
    return ontologies[0];
};
/** Quantities of things, with some axioms about them. */
const things = (axioms: string, attributes = 'size: number') => ({ 'things.tonto': `ontology things axioms rules\nkind Thing { ${attributes} }\nsubkind Small specializes Thing${attributes.includes('marks') ? ' { marks: number }' : ''}\n`, 'rules.axioms': `axioms rules of things\n${axioms}\n` });
const verdicts = (found: Awaited<ReturnType<typeof ask>>) => Object.fromEntries(found.claims.map(({ name, verdict, doubt }) => [name, doubt ?? verdict]));

describe.runIf(isInstalled && process.platform !== 'win32')('with Z3', () => {
    const only = () => { vi.stubEnv('VAMPIRE', '/nowhere/vampire'); vi.stubEnv('Z3', isInstalled ? findZ3({ PATH: process.env.PATH, ...process.env.TONTO_TEST_Z3 && { Z3: process.env.TONTO_TEST_Z3 } }) : ''); };

    test('claims about axioms that calculate are decided, with what they need', async () => {
        only();
        const found = await ask(shop), uses = (name: string) => found.claims.find(claim => claim.name === name)!.uses.map(use => use.label);
        expect(found.consistency).toBe('consistent');
        expect(verdicts(found)).toEqual({ ...Object.fromEntries(['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map(name => [name, 'proved'])), f1: 'refuted', f2: 'refuted', f3: 'refuted' });
        expect(uses('c1')).toEqual(expect.arrayContaining(['the definition of Order.total', 'the invariant paid', 'the invariant fees']));
        for (const { name } of found.claims.slice(0, 6)) for (const other of name < 'c5' ? ['positive', 'Rectangle'] : ['paid', 'Order']) expect(uses(name).join(), name).not.toContain(other);
        // A state is as easy to read as it can be.
        for (const { state } of found.claims.slice(6)) expect(state).toMatch(/= -?\d+$/m);
    });

    test('an attribute with several values is not taken for one with a single value', async () => {
        only();
        const found = await ask(things('context Thing { invariant calculated: all m: marks | m + 1 > 0 }\nconjecture one: all t: Thing, a: t.marks, b: t.marks | a = b\nconjecture oneSmall: all t: Small, a: t.marks, b: t.marks | a = b', 'marks: number [1..2]'));
        expect(verdicts(found)).toEqual({ one: 'refuted', oneSmall: 'proved' });
    });

    test('a number that no state can write settles nothing, and hundredths are found where whole numbers are not enough', async () => {
        only();
        expect(verdicts(await ask(things('conjecture noRoot: all t: Thing | t.size * t.size != 2\nconjecture noPart: all t: Thing | t.size * 4 != 1')))).toEqual({ noRoot: 'calculation', noPart: 'refuted' });
    });

    test('axioms that contradict each other are named, with what resolves it', async () => {
        only();
        const found = await ask(things('context Thing {\ninvariant big: size * 2 > 10\ninvariant little: size + 1 < 4\ninvariant other: size * 3 != 7\n}\ninvariant used: some Thing.instances'));
        expect(found.consistency).toBe('contradictory');
        expect(found.conflicts[0].uses.filter(use => use.isAxiom).map(use => use.label)).toEqual(['the invariant big', 'the invariant little', 'the invariant used']);
        expect(found.conflicts[0].cures.map(use => use.label)).toEqual(['the invariant big', 'the invariant little', 'the invariant used']);
    });

    test('an invariant that follows by calculation is found', async () => {
        only();
        const found = await ask(things('context Thing {\ninvariant big: size * 2 > 10\ninvariant small: size > 3\ninvariant other: size < 100\n}'), { invariants: true });
        expect(found.redundant?.map(({ name, uses }) => [name, uses.map(use => use.label)])).toEqual([['Thing.small', ['the invariant big']]]);
        expect(found.undecidedInvariants).toEqual([]);
    });

    test('a proof about a sum counts, and a situation with another sum does not', async () => {
        only();
        const files = {
            'fleet.tonto': 'ontology fleet axioms rules\nkind Fleet { load: number }\nkind Truck { load: number }\nrelation Truck (trucks) [*] -- belongsTo -- [1] (fleet) Fleet\n',
            'rules.axioms': 'axioms rules of fleet\ncontext Fleet { definition: load = sum t: trucks | t.load }\ncontext Truck { invariant some: load >= 0 }\nconjecture none: all f: Fleet | f.load >= 0\nconjecture light: all f: Fleet | f.load < 5\n'
        };
        const { none, light } = verdicts(await ask(files));
        expect(none).toBe('proved');
        // Vampire finds the state that refutes it, which Z3 need not.
        expect(['refuted', 'calculation']).toContain(light);
    });

    test('it says what answered', async () => {
        only();
        expect(await nameOf(program('echo "Vampire 5.1.2 (Release build)"'), process.env.Z3)).toMatch(/^Vampire 5\.1\.2 and Z3 \d+\.\d+/);
    });
});

describe.skipIf(process.platform === 'win32')('without Z3', () => {
    const files = things('conjecture few: all t: Thing | t.size * 2 < 10');

    test('nothing else changes, and the answer says what would help', async () => {
        vi.stubEnv('VAMPIRE', silent());
        const found = await ask(files, { seconds: 1 });
        expect(verdicts(found)).toEqual({ few: 'calculation' });
        expect(renderProofs({ ontologies: [found] }, file => file, 1)).toContain('Install it beside Vampire, as with "brew install z3"');
        // It would not help here.
        expect(renderProofs({ ontologies: [await ask(things('conjecture none: no Thing.instances'), { seconds: 1 })] }, file => file, 1)).not.toContain('Z3');
    });

    test('nor with one that fails or makes no sense', async () => {
        vi.stubEnv('VAMPIRE', silent());
        for (const script of ['exit 1', 'cat > /dev/null; echo sat; echo "((("', 'cat > /dev/null; echo unknown']) {
            vi.stubEnv('Z3', program(script));
            expect(verdicts(await ask(files, { seconds: 1 }))).toEqual({ few: 'calculation' });
        }
        expect(findZ3({ Z3: '/nowhere/z3', PATH: process.env.PATH })).toBeUndefined();
    });

    test('a prover that takes longer is waited for, if Z3 has a situation where the axioms say less than there is to say', async () => {
        vi.stubEnv('Z3', program('cat > /dev/null; echo sat'));
        // It takes a while to see that 77 and 33 contradict each other, and names all there is as the reason.
        vi.stubEnv('VAMPIRE', program(`problem=$(cat)
case "$* $problem" in *casc*77*) case "$problem" in *33*) sleep 0.4; echo "% SZS status Unsatisfiable"; echo "$problem" | sed -nE "s/^tff\\(([a-z_A-Z0-9]+), axiom.*/file('p',\\1)/p"; exit 0;; esac;; esac
exit 1`));
        const found = await ask({
            'line.tonto': 'ontology line axioms rules\nkind Place { height: number }\nrelation Place (before) [*] -- leadsTo -- [*] (next) Place\n',
            'rules.axioms': 'axioms rules of line\ncontext Place {\ninvariant tall: height * 2 > 77\ninvariant onward: some next+\ninvariant low: height < 33\n}\ninvariant used: some Place.instances\n'
        });
        expect(found.consistency).toBe('contradictory');
        expect(found.conflicts[0].uses.filter(use => use.isAxiom).map(use => use.label)).toEqual(['the invariant tall', 'the invariant low']);
    });

    test('a question that had no answer is asked again once it is there', async () => {
        vi.stubEnv('VAMPIRE', silent());
        const root = folder(files), session = new TontoSession({ workspace: root }), answer = async () => verdicts((await session.prove([root], { seconds: 1 })).ontologies[0]);
        expect(await answer()).toEqual({ few: 'calculation' });
        vi.stubEnv('Z3', program('cat > /dev/null; echo unsat; echo "(said.goal)"'));
        expect((await answer()).few).not.toBe('calculation');
    });
});
