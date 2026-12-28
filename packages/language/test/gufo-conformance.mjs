import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TontoSession } from '../out/api.js';
import { catalog } from '../out/cli/patterns.js';

const robotJar = process.env.ROBOT_JAR;
const robotCommand = robotJar ? 'java' : 'robot';
const robotPrefix = robotJar ? ['-jar', robotJar] : [];

// Optional: the pySHACL command, to load each shapes graph (section 18).
const pyshacl = process.env.PYSHACL;

// Optional: `--part=2/4` takes the second of four parts, which can run at the same time.
const [part, parts] = (process.argv.find(argument => argument.startsWith('--part='))?.slice(7) ?? '1/1').split('/').map(Number);
const isMine = index => index % parts === part - 1;

const here = fileURLToPath(new URL('.', import.meta.url));
const fixture = join(here, 'fixtures', 'gufo-1.0.0.ttl');
const catalogFile = join(here, 'fixtures', 'catalog-v001.xml');
const root = mkdtempSync(join(tmpdir(), 'tonto-gufo-conformance-'));

// Both exports, each in a directory of its own: the gUFO export with gUFO
// 1.0.0 in its catalog, and the plain OWL export with nothing in its catalog,
// so that a reference to gUFO left in it fails to load rather than passing.
const formats = [
    { alignment: 'gufo', name: 'gUFO', extension: '.ttl' },
    { alignment: 'plain-owl', name: 'plain OWL', extension: '.owl.ttl' }
];
for (const format of formats) {
    format.work = join(root, format.alignment);
    mkdirSync(format.work);
    writeFileSync(join(format.work, 'empty.ttl'), '');
    if (format.alignment === 'gufo') {
        copyFileSync(fixture, join(format.work, basename(fixture)));
        copyFileSync(catalogFile, join(format.work, basename(catalogFile)));
    } else {
        writeFileSync(join(format.work, basename(catalogFile)), '<?xml version="1.0" encoding="UTF-8"?>\n'
            + '<catalog prefer="public" xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog">\n</catalog>\n');
    }
}

function robot(...args) {
    const run = spawnSync(robotCommand, [...robotPrefix, ...args], {
        encoding: 'utf8', maxBuffer: 16 * 1024 * 1024
    });
    if (run.status !== 0) {
        throw new Error(`ROBOT ${args[0]} failed.\n${run.error ?? ''}${run.stdout}${run.stderr}`);
    }
}

// Whether an ontology, with what it imports, is within the OWL 2 DL profile.
function inDL(input, catalogPath, what) {
    const profile = input.replace(/\.ttl$/, '-profile.txt');
    // It fails on any finding, so what it found says more than its status.
    const run = spawnSync(robotCommand, [...robotPrefix, 'validate-profile', '--profile', 'DL', '--catalog', catalogPath,
        '--input', input, '--output', profile], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (!existsSync(profile)) throw new Error(`ROBOT validate-profile failed on ${input}.\n${run.error ?? ''}${run.stdout}${run.stderr}`);
    const report = readFileSync(profile, 'utf8');
    // A date is outside OWL 2's datatype map, and gUFO's timeline has dates
    // all the same. The profile objects only where an individual has one.
    const others = report.split('\n').slice(1).filter(line => line.trim()
        && !/^Use of defined datatype in datatype restriction "[\d-]+"\^\^xsd:date \[DataPropertyAssertion\(/.test(line));
    if (!report.includes('Ontology and imports closure in profile') && others.length > 0) {
        throw new Error(`${what} is outside OWL 2 DL:\n${report}`);
    }
}

// Whether HermiT finds an ontology, with what it imports, consistent.
function consistent(input, catalogPath) {
    const run = spawnSync(robotCommand, [...robotPrefix, 'reason', '--reasoner', 'hermit', '--catalog', catalogPath,
        '--input', input, '--output', input.replace(/\.ttl$/, '-reasoned.owl')], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (run.status === 0) return true;
    if (/inconsisten/i.test(run.stdout + run.stderr)) return false;
    throw new Error(`ROBOT reason failed on ${input}.\n${run.error ?? ''}${run.stdout}${run.stderr}`);
}

// What the plain OWL export may not mention: gUFO's namespace, as a prefix or
// an IRI. Not text that happens to contain it, as documentation may.
function mentionsGufo(turtle) {
    const text = turtle
        .replace(/^#.*$/gm, ' ')
        .replace(/"""(?:[^\\]|\\[\s\S])*?"""/g, ' ')
        .replace(/"(?:[^"\\]|\\.)*"(?:@[\w-]+)?/g, ' ');
    return /<http:\/\/purl\.org\/nemo\/gufo#?[^>]*>/.test(text) || /(?:^|[\s(\[,;^])gufo:/.test(text);
}

// Constructs no published pattern reaches, each of which once broke the
// OWL 2 DL profile.
const regressions = [
    {
        name: 'structured-price',
        model: 'datatype Price specializes number { amount: const number }\n'
            + 'kind Product { [*] -- valueOf -- [*] number [*] -- cost -- [*] Price specializes valueOf }\n'
    },
    {
        name: 'inverse-links',
        model: 'kind Person\nkind Organization\nrelation Person -- worksFor -- Organization\n'
            + 'relation Organization -- employs -- Person inverseOf Person.worksFor\n'
    },
    {
        name: 'shape-names',
        model: 'kind Some~Class { name: string }\nkind Vehicle\nsubkind Car specializes Vehicle\n'
            + 'subkind Truck specializes Vehicle\ndisjoint genset Cars/Trucks where Car, Truck specializes Vehicle\n'
    },
    {
        name: 'vehicle-ownership',
        model: 'kind Person\nkind Vehicle\nsubkind Car specializes Vehicle\nsubkind Truck specializes Vehicle\n'
            + 'disjoint genset Vehicles where Car, Truck specializes Vehicle\n'
            + 'relator Ownership {\n    @mediation [*] -- owner -- (const) Person\n'
            + '    @mediation [*] -- asset -- (const) Vehicle\n}\n'
            + '@material relation Person [*] -- ownsCar -- [*] Car derivedFrom Ownership\n'
    },
    {
        name: 'bounded-range',
        model: 'kind Car {\n    code: const string [1..2]\n    @componenthood [1] <>-- [2..4] (const) Wheel\n}\nkind Wheel\n'
    },
    {
        name: 'historical-event-upper-bound',
        model: 'kind Person\nevent Death\n@termination relation Person (const) [1] -- diedIn -- [0..1] Death\n'
    },
    {
        // A relational condition written as a union (section 10.1).
        name: 'founded-by-either',
        model: 'kind Person\nevent Retirement\nevent Dismissal\nhistoricalRole FormerEmployee specializes Person {\n'
            + '    @participation (const) [0..*] -- retiredIn -- [0..1] Retirement\n'
            + '    @participation (const) [0..*] -- wasDismissedIn -- [0..1] Dismissal\n}\n'
    },
    {
        // Participation carried up event parthood, on gufo:participatedIn itself (section 10.2).
        name: 'participation-upward',
        model: 'kind Person\nevent Conference {\n    @structural (const) [1] <>-- [2..*] (const) Meeting\n}\n'
            + 'event Meeting {\n    @participational (const) [1] <>-- [2..*] (const) AttendeeParticipation\n}\n'
            + 'event AttendeeParticipation\n'
            + '@participation relation Person (const) [1] -- attended -- [0..*] (const) AttendeeParticipation\n'
            + 'historicalRole Attendee specializes Person {\n'
            + '    @participation (const) [1] -- attendedAs -- [1..*] (const) AttendeeParticipation\n}\n'
    },
    {
        // An instantiation's own property beside the partition it states
        // (decision 5 of docs/plain-owl-export.md), rigid and lifetime-wide.
        name: 'instantiation-partition',
        model: 'kind Person\ntype PersonBySex\nsubkind Man (instanceOf PersonBySex) specializes Person\n'
            + 'subkind Woman (instanceOf PersonBySex) specializes Person\n'
            + 'disjoint complete genset bySex {\n    general Person\n    specifics Man, Woman\n}\n'
            + '@instantiation relation Person [1..*] -- hasSex -- [1] (const) PersonBySex\n'
    },
    {
        // The same, through phases a life passes through: the bound is the snapshot layer's.
        name: 'instantiation-phases',
        model: 'kind Person\ntype AgePhase\nphase Child (instanceOf AgePhase) specializes Person\n'
            + 'phase Adult (instanceOf AgePhase) specializes Person\n'
            + 'disjoint complete genset byAge {\n    general Person\n    specifics Child, Adult\n}\n'
            + '@instantiation relation Person [1..*] -- [1] AgePhase\n'
    },
    {
        // Odell over a structured datatype and an enumeration, which are OWL
        // classes. The enumeration's is optional: its literals are
        // individuals of the ontology, and nothing in tonto can link them to
        // a ColorKind, so a lower bound would fail the shapes on any graph.
        name: 'instantiation-of-values',
        model: 'datatype Money { amount: const number }\nenum Color { Red, Green }\n'
            + 'type MoneyKind\ntype ColorKind\n'
            + '@instantiation relation Money [*] -- [1] MoneyKind\n@instantiation relation Color [*] -- [*] ColorKind\n'
    },
    {
        // One property with what each class says of it (section 9.6): a
        // narrower datatype, for good and while a role is held, and bounds.
        name: 'refined-attributes',
        model: 'datatype Code { text: const string }\ndatatype ShortCode specializes Code { text: const string }\n'
            + 'kind Document {\n    code: Code [0..1]\n    issue: const Code [0..1]\n    keywords: string [*]\n    number: const string [0..1]\n}\n'
            + 'subkind Letter specializes Document {\n    code: ShortCode\n    keywords: string [2..5]\n    number: const string\n}\n'
            + 'phase Draft specializes Document {\n    code: ShortCode [0..1]\n    keywords: string [1..2]\n}\nphase Published specializes Document {\n    issue: const ShortCode\n}\n'
            + 'disjoint complete genset status {\n    general Document\n    specifics Draft, Published\n}\n'
    },
    {
        // Natures with nothing in common, narrowed below a class of both.
        name: 'nature-disjointness',
        model: 'kind Person\ncategory Agent of functional-complexes\nkind Organization specializes Agent\n'
            + 'relator Employment {\n    @mediation [0..*] -- [1] (const) Employee\n    @mediation [0..*] -- [1] (const) Employer\n}\n'
            + 'role Employee specializes Person\nrole Employer specializes Organization\n'
            + 'category Thing of functional-complexes, collectives\ncategory Group of collectives specializes Thing\n'
            + 'category Happening of events\ncategory Ongoing of processes\nroleMixin Party\nclass Anything\n'
    }
];

// A documented, licensed package, so that the header ROBOT's report reads is
// the one a documented model exports.
const header = name => `/// The "${name}" pattern, as the conformance suite exports it.\n`
    + `/// @label ${name}\n/// @license https://creativecommons.org/licenses/by/4.0/\n`;

// An individual in classes of a regression model, which the export of each
// format must find consistent or not (section 5 of docs/owl-mapping.md and
// decision 5 of docs/plain-owl-export.md). `expected` is per format, and a
// case with none for a format is not run in it.
const aboxes = [
    { model: 'vehicle-ownership', what: 'ownership of a truck when only car ownership defines ownsCar',
        facts: ':purchase a :Ownership ; :Ownership.owner :alice ; :Ownership.asset :truck .\n:truck a :Truck .',
        expected: { gufo: true, 'plain-owl': true } },
    { model: 'nature-disjointness', what: 'an Agent that is an Employment',
        facts: ':x a :Agent, :Employment .', expected: { gufo: false, 'plain-owl': false } },
    { model: 'nature-disjointness', what: 'an Agent that is a Group, beneath a Thing of both',
        facts: ':x a :Agent, :Group .', expected: { gufo: false, 'plain-owl': false } },
    { model: 'nature-disjointness', what: 'a Thing that is an Agent',
        facts: ':x a :Thing, :Agent .', expected: { gufo: true, 'plain-owl': true } },
    // Events and processes are both gufo:Event: only the plain OWL export
    // tells the two natures apart.
    { model: 'nature-disjointness', what: 'a Happening that is Ongoing',
        facts: ':x a :Happening, :Ongoing .', expected: { gufo: true, 'plain-owl': false } },
    // A role mixin may classify processes, and gUFO's Event is both.
    { model: 'nature-disjointness', what: 'a Party that is a Happening',
        facts: ':x a :Party, :Happening .', expected: { gufo: true, 'plain-owl': false } },
    { model: 'nature-disjointness', what: 'a Party that is an Agent',
        facts: ':x a :Party, :Agent .', expected: { gufo: true, 'plain-owl': true } },
    { model: 'nature-disjointness', what: 'something of a bare class that is a Happening',
        facts: ':x a :Anything, :Happening .', expected: { gufo: true, 'plain-owl': true } },
    { model: 'instantiation-partition', what: 'a woman linked to Woman',
        facts: ':ana a :Woman ; :Person.hasSex :Woman .', expected: { gufo: true, 'plain-owl': true } },
    { model: 'instantiation-partition', what: 'a woman without the link to Woman',
        facts: ':ana a :Woman . [] a owl:NegativePropertyAssertion ; owl:sourceIndividual :ana ; '
            + 'owl:assertionProperty :Person.hasSex ; owl:targetIndividual :Woman .',
        expected: { gufo: false, 'plain-owl': false } },
    { model: 'instantiation-partition', what: 'a link to Woman without membership in Woman',
        facts: ':ana :Person.hasSex :Woman ; a [ a owl:Class ; owl:complementOf :Woman ] .',
        expected: { gufo: false, 'plain-owl': false } },
    { model: 'instantiation-partition', what: 'a person linked to two sexes',
        facts: ':ana a :Person ; :Person.hasSex :Woman, :Man .\n[] a owl:AllDifferent ; owl:distinctMembers ( :Woman :Man ) .',
        expected: { gufo: false, 'plain-owl': false } },
    // gUFO's own entailment: the plain OWL export states no categorization
    // at class level (section 4 of docs/owl-mapping.md).
    { model: 'instantiation-partition', what: 'PersonBySex not categorizing Person, though it partitions it',
        facts: '[] a owl:NegativePropertyAssertion ; owl:sourceIndividual :PersonBySex ;\n'
            + '    owl:assertionProperty <http://purl.org/nemo/gufo#categorizes> ; owl:targetIndividual :Person .',
        expected: { gufo: false } },
    // A phase is left by whoever ages: the bound is not the core's.
    { model: 'instantiation-phases', what: 'a person linked to two age phases',
        facts: ':ana a :Person ; :Person.instantiatesAgePhase :Child, :Adult .\n[] a owl:AllDifferent ; owl:distinctMembers ( :Child :Adult ) .',
        expected: { gufo: true, 'plain-owl': true } }
];

// An ontology with axioms (section 19 of the mapping): individuals with
// values of each datatype, a role that is an equivalence, a relation that is
// a chain, and a definition and an invariant that only the shapes have.
const axiomatic = {
    'work.tonto': `${header('work')}/// @namespace https://example.org/work#
ontology work axioms work
enum Level { junior, senior }
datatype Money { amount: const number currency: const string }
kind Person
kind Organization { founded: const date name: string }
phase Large specializes Organization
role Worker specializes Person
relator Employment {
    level: Level
    salary: Money
    remote: boolean
    @mediation [*] -- involvesEmployee -- [1] (const employee) Person
    @mediation [*] -- involvesEmployer -- [1] (const employer) Organization
}
relation Person (employees) [*] -- worksFor -- [*] (employers) Organization
type Sector { risk: number }
subkind Bank (instanceOf Sector) specializes Organization
`,
    'work.axioms': `axioms rules of work
definition: Worker iff some e: Employment | e.employee = self
definition: worksFor(p, o) iff some e: Employment | e.employee = p and e.employer = o
definition: Large iff #employees >= 2
context Employment { invariant paid: salary.amount > 0 }
Bank.risk = 0.5
individual Ana instanceOf Person
individual Rialto instanceOf Bank { founded = date "1587-06-23" name = "Rialto" }
individual job instanceOf Employment {
    employee = Ana
    employer = Rialto
    level = senior
    salary = Money { amount = 1200 currency = "EUR" }
    remote = false
}
`,

};

let complete = false;
try {
    const session = new TontoSession();
    for (const format of formats) {
        const work = format.work;
        const catalogPath = join(work, 'catalog-v001.xml');
        const options = { alignment: format.alignment };
        const exported = new Map();
        for (const pattern of [...await catalog(), ...regressions].filter((_, index) => isMine(index))) {
            const namespace = `https://example.org/tonto-patterns/${encodeURIComponent(pattern.name)}#`;
            const source = `${header(pattern.name)}/// @namespace ${namespace}\nontology pattern\n${pattern.model}`;
            const first = await session.gufoText(source, options, pattern.name);
            const second = await session.gufoText(source, options, `${pattern.name}-repeat`);
            const errors = first.diagnostics.filter(entry => entry.severity === 'error');
            if (errors.length > 0) {
                throw new Error(`${pattern.name} did not export as ${format.name}:\n${JSON.stringify(errors, undefined, 2)}`);
            }
            if (first.turtle !== second.turtle) {
                throw new Error(`${pattern.name} did not export deterministically as ${format.name}.`);
            }
            if (format.alignment === 'plain-owl' && mentionsGufo(first.turtle)) {
                throw new Error(`${pattern.name}'s plain OWL export refers to gUFO.`);
            }

            const stem = pattern.name.replace(/[^A-Za-z0-9_.-]/g, '_');
            const ontology = join(work, `${stem}${format.extension}`);
            exported.set(pattern.name, { namespace, ontology, stem });
            writeFileSync(ontology, first.turtle);
            inDL(ontology, catalogPath, `${pattern.name} (${format.name})`);
            robot('reason', '--reasoner', 'hermit', '--catalog', catalogPath,
                '--input', ontology, '--output', join(work, `${stem}-reasoned.owl`));
            if (pattern.name === 'historical-event-upper-bound') {
                const abox = join(work, `${stem}-two-deaths.ttl`);
                const aboxCatalog = join(work, `${stem}-catalog.xml`);
                writeFileSync(aboxCatalog, readFileSync(catalogPath, 'utf8').replace('</catalog>',
                    `  <uri name="${namespace.slice(0, -1)}" uri="${basename(ontology)}"/>\n</catalog>`));
                writeFileSync(abox, `@prefix : <${namespace}> .\n`
                    + '@prefix owl: <http://www.w3.org/2002/07/owl#> .\n'
                    + `<> a owl:Ontology ; owl:imports <${namespace.slice(0, -1)}> .\n`
                    + ':person a :Person ; :Person.diedIn :firstDeath, :secondDeath .\n'
                    + ':firstDeath a :Death .\n:secondDeath a :Death .\n'
                    + '[] a owl:AllDifferent ; owl:distinctMembers ( :firstDeath :secondDeath ) .\n');
                if (consistent(abox, aboxCatalog)) {
                    throw new Error(`Two distinct deaths did not produce a reasoner inconsistency (${format.name}).`);
                }
            }
            // ROBOT's quality report: labels, header metadata, and the rest of
            // its default profile. Its warnings are OBO conventions -- an
            // IAO definition on every term -- that a gUFO model does not follow.
            robot('report', '--catalog', catalogPath, '--input', ontology,
                '--fail-on', 'ERROR', '--output', join(work, `${stem}-report.tsv`));

            // The snapshot layer (section 18): the core must come out byte for
            // byte the same, and the module, with the core it imports, must be
            // OWL 2 DL, consistent and coherent. A cardinality restriction on a
            // property a chain implies is the way it could fail. ROBOT's report is
            // not run on it: the module mentions terms whose labels are in the
            // core, and the report reads one ontology.
            const layered = await session.gufoText(source, { ...options, snapshot: true }, `${pattern.name}-snapshot`);
            const core = layered.files.find(file => !file.snapshot);
            const module = layered.files.find(file => file.snapshot && !file.shapes);
            const shapes = layered.files.find(file => file.shapes);
            if (!core || !module || core.content !== first.turtle) {
                throw new Error(`${pattern.name}: asking for the snapshot layer changed the core ontology (${format.name}).`);
            }
            if (format.alignment === 'plain-owl' && (mentionsGufo(module.content) || mentionsGufo(shapes?.content ?? ''))) {
                throw new Error(`${pattern.name}'s plain OWL snapshot layer refers to gUFO.`);
            }
            const moduleFile = join(work, module.file);
            writeFileSync(moduleFile, module.content);
            const moduleCatalog = join(work, `${stem}-catalog.xml`);
            writeFileSync(moduleCatalog, readFileSync(catalogPath, 'utf8').replace('</catalog>',
                `  <uri name="${core.ontology}" uri="${basename(ontology)}"/>\n</catalog>`));
            inDL(moduleFile, moduleCatalog, `${pattern.name}'s snapshot layer (${format.name})`);
            robot('reason', '--reasoner', 'hermit', '--catalog', moduleCatalog,
                '--input', moduleFile, '--output', join(work, `${stem}-snapshot-reasoned.owl`));
            // The shapes are SHACL, not OWL: they are loaded by a SHACL processor
            // where one is given, which rejects a malformed shape even with no
            // data to validate.
            if (!shapes) {
                throw new Error(`${pattern.name}: the snapshot layer has no shapes graph (${format.name}).`);
            }
            const shapesFile = join(work, shapes.file);
            writeFileSync(shapesFile, shapes.content);
            if (pyshacl) {
                const run = spawnSync(pyshacl, ['-s', shapesFile, '-e', ontology, '-i', 'rdfs', join(work, 'empty.ttl')],
                    { encoding: 'utf8' });
                if (run.status !== 0) {
                    throw new Error(`${pattern.name}'s shapes did not load (${format.name}):\n${run.stdout}${run.stderr}`);
                }
                if (pattern.name === 'inverse-links') {
                    const data = join(work, 'employment.ttl');
                    const forward = ':alice :Person.worksFor :x . :bob :Person.worksFor :y .';
                    const reverse = ':x :Organization.employs :alice . :y :Organization.employs :bob .';
                    const crossed = ':x :Organization.employs :bob . :y :Organization.employs :alice .';
                    for (const [links, expected] of [[forward, true], [reverse, true], [forward + ' ' + reverse, true], [forward + ' ' + crossed, false]]) {
                        writeFileSync(data, '@prefix : <' + namespace + '> .\n'
                            + ':alice a :Person . :bob a :Person . :x a :Organization . :y a :Organization .\n' + links);
                        const check = spawnSync(pyshacl, ['-s', shapesFile, '-e', ontology, '-i', 'rdfs', data], { encoding: 'utf8' });
                        if (check.status !== (expected ? 0 : 1) || (!expected && !check.stdout.includes('MaxCountConstraintComponent'))) {
                            throw new Error(format.name + ' inverse paths failed for ' + links + '\n' + check.stdout + check.stderr);
                        }
                    }
                }
            }
        }

        for (const abox of aboxes) {
            if (!(format.alignment in abox.expected) || !exported.has(abox.model)) continue;
            const { namespace, ontology, stem } = exported.get(abox.model);
            const file = join(work, `${stem}-abox-${aboxes.indexOf(abox)}.ttl`);
            const aboxCatalog = join(work, `${stem}-abox-catalog.xml`);
            writeFileSync(aboxCatalog, readFileSync(catalogPath, 'utf8').replace('</catalog>',
                `  <uri name="${namespace.slice(0, -1)}" uri="${basename(ontology)}"/>\n</catalog>`));
            writeFileSync(file, `@prefix : <${namespace}> .\n@prefix owl: <http://www.w3.org/2002/07/owl#> .\n`
                + `<> a owl:Ontology ; owl:imports <${namespace.slice(0, -1)}> .\n`
                + abox.facts + '\n');
            const found = consistent(file, aboxCatalog);
            if (found !== abox.expected[format.alignment]) {
                throw new Error(`${abox.what} is ${found ? 'consistent' : 'inconsistent'} with the ${format.name} export of ${abox.model}.`);
            }
        }

        // Populated graphs against an instantiation's shapes, both paths
        // (decision 5 of docs/plain-owl-export.md): every person has a sex,
        // and every sex someone. Typing is enough for a link, since the two
        // say the same (relational-extension.md, 9.2).
        if (pyshacl && exported.has('instantiation-partition')) {
            const { namespace, stem } = exported.get('instantiation-partition');
            const source = `${header('instantiation-partition')}/// @namespace ${namespace}\nontology pattern\n`
                + regressions.find(each => each.name === 'instantiation-partition').model;
            const layered = await session.gufoText(source, { ...options, snapshot: true }, 'instantiation-shapes');
            const core = join(work, `${stem}-closed${format.extension}`);
            const shapesFile = join(work, `${stem}-closed.shapes.ttl`);
            writeFileSync(core, layered.files.find(file => !file.snapshot).content);
            writeFileSync(shapesFile, layered.files.find(file => file.shapes).content);
            const graphs = [
                { what: 'both people linked to their sex', facts: ':ana a :Woman ; :Person.hasSex :Woman .\n:bob a :Man ; :Person.hasSex :Man .', conforms: true },
                { what: 'no one linked to Man', facts: ':ana a :Woman ; :Person.hasSex :Woman .', conforms: false },
                { what: 'people typed but not linked', facts: ':ana a :Woman .\n:bob a :Man .', conforms: true },
                { what: 'a woman linked to Man', facts: ':ana a :Woman ; :Person.hasSex :Man .\n:bob a :Man .', conforms: false }
            ];
            // Merged with the ontology rather than given as pySHACL's ontology
            // graph, which does not pass on that Man, a class, is also an
            // instance of PersonBySex -- and the shapes' own comment asks for
            // the graph validated together with the ontologies.
            const ontology = readFileSync(core, 'utf8');
            for (const graph of graphs) {
                const data = join(work, `${stem}-data-${graphs.indexOf(graph)}.ttl`);
                writeFileSync(data, `${ontology}\n@prefix : <${namespace}> .\n${graph.facts}\n`);
                const run = spawnSync(pyshacl, ['-s', shapesFile, '-i', 'rdfs', data], { encoding: 'utf8' });
                if (run.status !== (graph.conforms ? 0 : 1)) {
                    throw new Error(`A graph with ${graph.what} ${run.status === 0 ? 'conforms' : 'does not conform'} to the ${format.name} shapes:\n${run.stdout}${run.stderr}`);
                }
            }
        }

        if (isMine(0)) {
            const model = join(work, 'axioms');
            mkdirSync(model);
            for (const [file, text] of Object.entries(axiomatic)) writeFileSync(join(model, file), text);
            const { files, diagnostics } = await new TontoSession({ workspace: [model] }).gufoFiles([join(model, 'work.tonto')], { ...options, snapshot: true });
            const problem = diagnostics.find(entry => entry.severity === 'error' || entry.code.endsWith('axiom-withheld'));
            if (problem) throw new Error(`The ontology with axioms did not export as ${format.name}: ${problem.message}`);
            const [core, module, shapes] = files.map(file => join(work, file.file));
            files.forEach((file, index) => writeFileSync([core, module, shapes][index], file.content));
            const axiomCatalog = join(work, 'work-catalog.xml');
            writeFileSync(axiomCatalog, readFileSync(catalogPath, 'utf8').replace('</catalog>',
                `  <uri name="https://example.org/work" uri="${basename(core)}"/>\n</catalog>`));
            for (const file of [core, module]) {
                inDL(file, axiomCatalog, `${basename(file)} (${format.name})`);
                if (!consistent(file, axiomCatalog)) throw new Error(`${basename(file)} is inconsistent (${format.name}).`);
            }
            robot('report', '--catalog', axiomCatalog, '--input', core, '--fail-on', 'ERROR', '--output', join(work, 'work-report.tsv'));
            const bo = ':Bo a :Person .\n:e a :Employment ; :Employment.involvesEmployee :Bo ; :Employment.involvesEmployer :Rialto .\n';
            const denied = `[] a owl:NegativePropertyAssertion ; owl:assertionProperty :Person.worksFor ; owl:targetIndividual :Rialto ; owl:sourceIndividual`;
            for (const [what, facts, expected] of [
                ['an employee who is a worker', bo, true],
                ['an employee who never was a worker', `${bo}:Bo a [ a owl:Class ; owl:complementOf :Worker ] .`, false],
                ['a person who never was a worker', ':Cy a :Person, [ a owl:Class ; owl:complementOf :Worker ] .', true],
                ['an employee who never worked for the employer', `${bo}${denied} :Bo .`, false]
            ]) {
                const file = join(work, 'work-facts.ttl');
                writeFileSync(file, `@prefix : <https://example.org/work#> .\n@prefix owl: <http://www.w3.org/2002/07/owl#> .\n`
                    + `<> a owl:Ontology ; owl:imports <https://example.org/work> .\n${facts}\n`);
                if (consistent(file, axiomCatalog) !== expected) throw new Error(`${what} is ${expected ? 'in' : ''}consistent (${format.name}).`);
            }
            for (const [what, facts, expected] of [
                ['the individuals of the axioms', '', true],
                ['a large organization with one employee', ':Rialto a :Large .', false],
                ['someone who works for an organization without an employment', ':Bo a :Person ; :Person.worksFor :Rialto .', false],
                ['two employees', `${bo}:e :Employment.level :Level.junior ; :Employment.remote true ; :Employment.salary [ a :Money ; :Money.amount 1.5 ; :Money.currency "EUR" ] .\n:Rialto a :Large .`, true]
            ]) {
                if (!pyshacl) break;
                const data = join(work, 'work-state.ttl');
                writeFileSync(data, `${readFileSync(core, 'utf8')}\n@prefix : <https://example.org/work#> .\n${facts}\n`);
                // With the rules as well, which add what the constraints compute anyway.
                for (const advanced of [[], ['-a']]) {
                    const run = spawnSync(pyshacl, ['-s', shapes, '-i', 'rdfs', ...advanced, data], { encoding: 'utf8' });
                    if (run.status !== (expected ? 0 : 1)) throw new Error(`A state with ${what} ${expected ? 'does not conform' : 'conforms'} (${format.name}):\n${run.stdout}${run.stderr}`);
                }
            }
        }

        // The example corpus (fixtures/models): whole models of several packages
        // and files, exported as the command line exports a workspace -- one
        // ontology per header. ROBOT's report is not run on them: most carry no
        // license, and an attribute written on two classes is labeled by its name
        // on both, which the report reads as a duplicate label.
        const corpus = join(here, 'fixtures', 'models');
        const corpusSession = new TontoSession({ workspace: [corpus] });
        const plain = await corpusSession.gufoFiles([corpus], options);
        const again = await corpusSession.gufoFiles([corpus], options);
        const layered = await corpusSession.gufoFiles([corpus], { ...options, snapshot: true });
        const corpusErrors = [...plain.diagnostics, ...layered.diagnostics].filter(entry => entry.severity === 'error');
        if (corpusErrors.length > 0) {
            throw new Error(`The example corpus did not export as ${format.name}:\n${JSON.stringify(corpusErrors, undefined, 2)}`);
        }
        const expectedOntologies = [
            'astronomy', 'demo', 'derivations', 'endurant-types', 'employment-relators',
            'football-events', 'higher-order-types', 'objects-and-parts', 'palm-oil-supply',
            'patient-situations', 'retail-qualities', 'scientific-publications'
        ];
        const stemOf = name => `${name}${format.extension.replace(/\.ttl$/, '')}`;
        const expectedCoreFiles = expectedOntologies.map(name => `${stemOf(name)}.ttl`);
        const expectedLayeredFiles = expectedOntologies.flatMap(name => [
            `${stemOf(name)}.ttl`, `${stemOf(name)}.snapshot.ttl`, `${stemOf(name)}.shapes.ttl`
        ]);
        for (const [files, expected, label] of [
            [plain.files, expectedCoreFiles, 'core'],
            [layered.files, expectedLayeredFiles, 'snapshot']
        ]) {
            const actual = files.map(file => file.file).sort();
            if (JSON.stringify(actual) !== JSON.stringify(expected.sort())) {
                throw new Error(`The example corpus ${label} ${format.name} export has ${JSON.stringify(actual)}; expected ${JSON.stringify(expected)}.`);
            }
        }
        if (JSON.stringify(plain.files) !== JSON.stringify(again.files)) {
            throw new Error(`The example corpus did not export deterministically as ${format.name}.`);
        }
        const cores = new Map(plain.files.map(file => [file.file, file.content]));
        const corpusCatalog = join(work, 'corpus-catalog.xml');
        writeFileSync(corpusCatalog, readFileSync(catalogPath, 'utf8').replace('</catalog>',
            plain.files.map(file => `  <uri name="${file.ontology}" uri="corpus-${file.file}"/>\n`).join('') + '</catalog>'));
        for (const file of layered.files) {
            if (!file.snapshot && cores.get(file.file) !== file.content) {
                throw new Error(`${file.file}: asking for the snapshot layer changed the core ontology.`);
            }
            if (format.alignment === 'plain-owl' && mentionsGufo(file.content)) {
                throw new Error(`${file.file} refers to gUFO.`);
            }
            writeFileSync(join(work, `corpus-${file.file}`), file.content);
        }
        for (const file of layered.files.filter((_, index) => isMine(index))) {
            const input = join(work, `corpus-${file.file}`);
            if (file.shapes) {
                if (pyshacl) {
                    const core = join(work, `corpus-${file.file.replace(/\.shapes\.ttl$/, '.ttl')}`);
                    // Loaded and run, not required to conform: an enumeration's
                    // values are individuals of the ontology, and a required
                    // link to them -- every conservation status had by one
                    // species -- is for a populated graph to supply. pySHACL
                    // exits 1 for shapes it could not read as well as for a
                    // graph that does not conform, so what tells them apart
                    // is whether a report was written.
                    const run = spawnSync(pyshacl, ['-s', input, '-e', core, '-i', 'rdfs', join(work, 'empty.ttl')],
                        { encoding: 'utf8' });
                    if (!/^Validation Report\nConforms: (True|False)$/m.test(run.stdout)) {
                        throw new Error(`${file.file} did not load:\n${run.stdout}${run.stderr}`);
                    }
                }
                continue;
            }
            inDL(input, corpusCatalog, file.file);
            robot('reason', '--reasoner', 'hermit', '--catalog', corpusCatalog,
                '--input', input, '--output', input.replace(/\.ttl$/, '-reasoned.owl'));
        }
        format.corpus = plain.files.length;
    }

    complete = true;
    process.stdout.write((parts > 1 ? `Part ${part} of ${parts} of these checks passed. ` : '') + 'All tonto patterns are deterministic, OWL 2 DL, consistent and coherent, in the gUFO export with gUFO 1.0.0 '
        + 'and in the plain OWL export with nothing, and pass ROBOT\'s report; so are their snapshot layers, without it'
        + (pyshacl ? ', and their shapes load' : '') + `. So are the ${formats[0].corpus} ontologies of the example corpus, without the report, `
        + `in both exports, and an ontology with axioms; and ${aboxes.length} individuals are consistent or not as each export should find them`
        + (pyshacl ? ', and populated graphs conform to the shapes of an instantiation and of axioms or not as they should.' : '.')
        + (pyshacl ? '\n' : ' Set PYSHACL to load the shapes as well.\n'));
} finally {
    if (complete) rmSync(root, { recursive: true });
    else process.stderr.write(`Conformance artifacts retained at ${root}\n`);
}
