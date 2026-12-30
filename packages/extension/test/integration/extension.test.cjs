/**
 * The extension as an editor runs it: activated by a workspace with a model,
 * talking to its language server, offering its tools to VS Code's agents, and
 * setting up Codex and Claude so that what it writes actually runs. Each of
 * these was checked only by reading until now; none of them can be reached
 * from the language package's tests.
 */
const assert = require('node:assert/strict');
const { fork, spawn, spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const workspace = process.env.TONTO_TEST_WORKSPACE;
const hiring = vscode.Uri.file(path.join(workspace, 'hiring.tonto'));
const extension = () => vscode.extensions.getExtension('nemo-ufes.tonto-vscode');

/** Polls until `check` returns something, or fails after `ms`. */
async function eventually(check, ms = 60_000, what = 'the condition') {
    const end = Date.now() + ms;
    for (;;) {
        const value = await check();
        if (value) return value;
        if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
        await new Promise(resolve => setTimeout(resolve, 250));
    }
}

const codeOf = diagnostic => typeof diagnostic.code === 'object' ? String(diagnostic.code.value) : String(diagnostic.code);

async function invoke(name, input = {}) {
    const result = await vscode.lm.invokeTool(name, { input, toolInvocationToken: undefined },
        new vscode.CancellationTokenSource().token);
    return result.content.map(part => part.value ?? '').join('');
}

/** `${NAME:-default}`, as Claude Code expands it, with nothing set. */
const expand = text => text.replace(/\$\{[A-Z_]+:-([^}]*)\}/g, '$1');

/** Runs a command line as Claude Code would, feeding it `input`. */
function runShell(command, input, env) {
    return new Promise((resolve, reject) => {
        const child = spawn('sh', ['-c', command], { cwd: workspace, env: { ...process.env, ...env } });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', chunk => { stdout += chunk; });
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', code => resolve({ code, stdout, stderr }));
        child.stdin.end(input);
    });
}

describe('the tonto extension in VS Code', () => {
    before(async () => {
        await eventually(() => extension(), 30_000, 'the extension to be installed');
        await extension().activate();
    });

    it('runs bundled Z3 in an isolated process inside VS Code', async () => {
        const worker = path.join(extension().extensionPath, 'out', 'solvers', 'z3', 'worker.cjs');
        assert.ok(existsSync(worker));
        const child = fork(worker, [], { execArgv: [], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
        const script = '(declare-const x Int)(assert (> x 0))(assert (< x 0))(check-sat)';
        let errors = '';
        child.stderr.on('data', data => errors += data);
        try {
            const answer = await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Bundled solver timed out. ' + errors)), 15000);
                child.once('error', reject);
                child.once('exit', code => { if (code) reject(new Error(errors)); });
                child.on('message', value => {
                    // The worker takes a script once it has said that the solver is loaded.
                    if (value.isReady) return child.send({ id: 1, script });
                    clearTimeout(timer);
                    resolve(value);
                });
            });
            assert.equal(answer.id, 1);
            assert.match(answer.output, /^unsat/);
            child.disconnect();
            await new Promise(resolve => child.once('exit', resolve));
        } finally { child.kill('SIGKILL'); }
        assert.match(readFileSync(path.join(path.dirname(worker), 'THIRD-PARTY-NOTICES.txt'), 'utf8'), /z3-solver@5\.5\.0/);
    });

    it('activates for a workspace with a model', () => {
        assert.equal(extension().isActive, true);
    });

    it('reports the language server\'s diagnostics in the Problems panel', async () => {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(hiring));
        const codes = await eventually(() => {
            const found = vscode.languages.getDiagnostics(hiring).map(codeOf);
            return found.includes('role-without-relator') && found;
        }, 90_000, 'role-without-relator on hiring.tonto');
        assert.ok(codes.includes('role-without-relator'));
    });

    it('italicizes retained links and bindings in axioms', async () => {
        const model = vscode.Uri.file(path.join(workspace, 'retention.tonto'));
        const rules = vscode.Uri.file(path.join(workspace, 'retained.axioms'));
        writeFileSync(model.fsPath, `ontology retention axioms retained
kind Person
event Race
event Kneading
process Baking {
    @end finishedAt: const date [0..1]
    @constitution (const baking) [1] -- [*] (addOnly kneadings) Kneading
}
situation Emergency { @presence [*] -- [*] (occupants) Person }
@participation relation Person (const runners) [*] -- ranIn -- [*] (addOnly races) Race
@participation relation Person (const kneaders) [*] -- kneaded -- [*] (addOnly kneadings) Kneading
@participation relation Person (performers) [*] -- performs -- [*] (bakings) Baking
`);
        writeFileSync(rules.fsPath, `invariant: all r: Race, p in r.runners | Person(p) and Person.ranIn(p, r)
invariant: all r: Race, p in r.runners[Person] | Person(p)
invariant: all p: Person | #p.races <= 3
invariant: all b: Baking | #b.kneadings.kneaders <= 3 and #b.performers <= 2
invariant: all k: Kneading, b in k.baking | some b.kneadings
invariant: all s: Emergency, p in s.occupants | Person(p)
invariant: all b: Baking | some b.finishedAt implies no b.performers
`);
        try {
            const doc = await vscode.workspace.openTextDocument(rules);
            await vscode.window.showTextDocument(doc);
            const config = vscode.workspace.getConfiguration('editor', { uri: rules, languageId: doc.languageId });
            assert.equal(config.get('semanticHighlighting.enabled'), true);
            assert.equal(config.get('semanticTokenColorCustomizations').rules['*.tontoRetained:tonto-axioms'].italic, true);
            const highlights = await eventually(async () => {
                const tokens = await vscode.commands.executeCommand('vscode.provideDocumentSemanticTokens', rules);
                if (!tokens?.data.length) return;
                const result = [];
                for (let i = 0, line = 0, start = 0; i < tokens.data.length; i += 5) {
                    const [deltaLine, deltaStart, length, type, modifiers] = tokens.data.slice(i, i + 5);
                    line += deltaLine;
                    start = (deltaLine ? 0 : start) + deltaStart;
                    assert.equal(modifiers, 1);
                    result.push([line, doc.lineAt(line).text.slice(start, start + length), type]);
                }
                return result;
            }, 15000, 'retained axiom semantic tokens');
            assert.deepEqual(highlights, [
                [0, 'p', 2], [0, 'runners', 0], [0, 'p', 2], [0, 'ranIn', 1], [0, 'p', 2],
                [1, 'runners', 0],
                [2, 'races', 0],
                [3, 'kneadings', 0], [3, 'kneaders', 0],
                [4, 'baking', 0], [4, 'kneadings', 0],
                [5, 'p', 2], [5, 'occupants', 0], [5, 'p', 2]
            ]);
        } finally {
            unlinkSync(rules.fsPath);
            unlinkSync(model.fsPath);
        }
    });

    it('offers every agent tool it declares', async () => {
        const declared = extension().packageJSON.contributes.languageModelTools.map(tool => tool.name);
        assert.ok(declared.length >= 17, `only ${declared.length} tools declared`);
        const offered = await eventually(() => {
            const names = vscode.lm.tools.map(tool => tool.name);
            return declared.every(name => names.includes(name)) && names;
        }, 30_000, 'the tonto tools to be registered');
        for (const name of declared) assert.ok(offered.includes(name), `${name} is not offered`);
    });

    it('validates the active model when a tool names no file', async () => {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(hiring));
        const unrelated = vscode.Uri.file(path.join(workspace, 'unrelated.tonto'));
        writeFileSync(unrelated.fsPath, 'ontology unrelated\nkind Student specializes Missing\n');
        try {
            const text = await invoke('tonto_validate');
            assert.match(text, /role-without-relator/);
            assert.doesNotMatch(text, /Missing/);
            assert.doesNotMatch(text, /^tonto tool error/);
        } finally {
            unlinkSync(unrelated.fsPath);
        }
    });

    it('refuses a model with unsaved changes rather than read it stale', async () => {
        const document = await vscode.workspace.openTextDocument(hiring);
        await vscode.window.showTextDocument(document);
        const edit = new vscode.WorkspaceEdit();
        edit.insert(hiring, new vscode.Position(document.lineCount, 0), 'kind Organization\n');
        await vscode.workspace.applyEdit(edit);
        try {
            assert.equal(document.isDirty, true);
            assert.match(await invoke('tonto_validate', { paths: ['hiring.tonto'] }),
                /^tonto tool error: Save the changed tonto file first: hiring\.tonto/);
        } finally {
            await vscode.commands.executeCommand('workbench.action.files.revert');
        }
        assert.equal(document.isDirty, false);
    });

    it('checks standalone files, navigates to the live ontology and evaluates only the axioms that the ontology lists', async () => {
        const axioms = vscode.Uri.file(path.join(workspace, 'staff.axioms'));
        const state = vscode.Uri.file(path.join(workspace, 'Today.state'));
        writeFileSync(axioms.fsPath, 'axioms staff of hiring\ninvariant staffed: some Missing.instances\n');
        writeFileSync(state.fsPath, 'state Today of hiring {}\n');
        const has = code => vscode.languages.getDiagnostics(axioms).some(d => codeOf(d) === code);
        const docs = await Promise.all([axioms, state].map(uri => vscode.workspace.openTextDocument(uri)));
        assert.deepEqual(docs.map(d => d.languageId), ['tonto-axioms', 'tonto-state']);
        await vscode.window.showTextDocument(docs[0], { preview: false });
        await eventually(() => has('navigation-end-unresolved'), 15000, 'unknown class in a standalone invariant');
        const structural = await vscode.workspace.openTextDocument(hiring);
        const add = new vscode.WorkspaceEdit();
        add.insert(hiring, new vscode.Position(structural.lineCount, 0), 'kind Missing\n');
        await vscode.workspace.applyEdit(add);
        await eventually(() => !has('navigation-end-unresolved'), 15000, 'unsaved ontology declaration');
        await vscode.window.showTextDocument(structural);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        await eventually(() => has('navigation-end-unresolved'), 15000, 'reverted ontology declaration');
        const edit = new vscode.WorkspaceEdit();
        edit.replace(axioms, docs[0].getWordRangeAtPosition(new vscode.Position(1, 26)), 'Person');
        await vscode.workspace.applyEdit(edit);
        await eventually(() => !has('navigation-end-unresolved'), 15000, 'recheck of the unsaved axiom');
        const pos = new vscode.Position(1, 26);
        const defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', axioms, pos);
        assert.ok(defs.some(d => d.uri.toString() === hiring.toString()));
        const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', axioms, pos);
        assert.ok(hovers.some(h => h.contents.some(c => c.value?.includes('**kind** `Person`'))));
        const typed = await vscode.commands.executeCommand('vscode.executeHoverProvider', axioms, new vscode.Position(1, 34));
        assert.ok(typed.some(h => h.contents.some(c => c.value?.includes('Person.instances: Person [0..*]')) && h.range.start.character === 31), JSON.stringify(typed));
        const choices = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', axioms, pos);
        assert.ok(choices.items.some(item => item.label === 'Person'));
        await vscode.window.showTextDocument(docs[1]);
        assert.equal(await vscode.commands.executeCommand('tonto.evaluateState'), true);
        const settings = hiring;
        const before = readFileSync(hiring.fsPath, 'utf8');
        const refused = () => vscode.languages.getDiagnostics(hiring).some(d => codeOf(d) === 'publication-configuration');
        writeFileSync(hiring.fsPath, before.replace('ontology hiring', 'ontology hiring axioms gone'));
        await eventually(refused, 15000, 'a listed file that is missing');
        await vscode.window.showTextDocument(docs[1]);
        assert.equal(await vscode.commands.executeCommand('tonto.evaluateState'), false, 'a state is not valid without the listed axioms');
        // The choice is the command's answer to this, and what it writes is what the command line reads.
        await vscode.window.showTextDocument(docs[1]);
        const open = await vscode.workspace.openTextDocument(settings), broken = new vscode.WorkspaceEdit();
        // The list closes without an answer when the window loses the focus, as when somebody is using the computer.
        for (let attempt = 0; attempt < 3 && !open.isDirty; attempt++) {
            const choosing = vscode.commands.executeCommand('tonto.selectAxioms');
            await new Promise(resolve => setTimeout(resolve, 1500));
            for (const step of ['quickOpenSelectNext', 'quickPickManyToggle', 'acceptSelectedQuickOpenItem']) await vscode.commands.executeCommand('workbench.action.' + step);
            await choosing;
        }
        assert.equal(open.getText(), before.replace('ontology hiring', 'ontology hiring axioms staff'));
        await open.save();
        await eventually(() => !refused(), 15000, 'recheck of the saved header');
        broken.replace(settings, new vscode.Range(open.positionAt(0), open.positionAt(open.getText().length)), before.replace('ontology hiring', 'ontology hiring axioms gone'));
        await vscode.workspace.applyEdit(broken);
        await eventually(refused, 15000, 'unsaved header');
        await vscode.window.showTextDocument(open);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        await eventually(() => !refused(), 15000, 'reverted header');
        await vscode.window.showTextDocument(docs[1]);
        // The server also reloads the ontologies for a changed header, which discards an evaluation from before.
        // So does a new file of axioms, which could be one that others import. Here it is there before, and only opened later.
        const draft = vscode.Uri.file(path.join(workspace, 'draft.axioms'));
        writeFileSync(draft.fsPath, 'axioms draft of elsewhere\n');
        await eventually(async () => {
            const valid = await vscode.commands.executeCommand('tonto.evaluateState');
            await new Promise(resolve => setTimeout(resolve, 1000));
            return valid === false && has('invariant-violated');
        }, 15000, 'state violation at the listed axiom');
        await vscode.workspace.openTextDocument(draft);
        await eventually(() => vscode.languages.getDiagnostics(draft).some(d => codeOf(d) === 'unknown-ontology'),
            15000, 'recheck after opening another document');
        assert.ok(has('invariant-violated'));
        const person = new vscode.WorkspaceEdit();
        person.insert(state, new vscode.Position(0, 23), ' individual Ana instanceOf Person ');
        await vscode.workspace.applyEdit(person);
        await eventually(() => !has('invariant-violated'), 15000, 'discard of the previous evaluation after an edit');
        await vscode.window.showTextDocument(docs[1]);
        assert.equal(await vscode.commands.executeCommand('tonto.evaluateState'), true);
        const believed = new vscode.WorkspaceEdit();
        believed.insert(axioms, docs[0].positionAt(docs[0].getText().length), 'conjecture deserted: no Person.instances\n');
        await vscode.workspace.applyEdit(believed);
        await eventually(() => vscode.languages.getDiagnostics(state).some(d => codeOf(d) === 'conjecture-refuted' && d.severity === vscode.DiagnosticSeverity.Warning),
            15000, 'a conjecture that the state refutes');
        assert.equal(await vscode.commands.executeCommand('tonto.evaluateState'), true, 'a state that refutes a conjecture is valid');
        await vscode.commands.executeCommand('workbench.action.files.revert');
        writeFileSync(hiring.fsPath, before);
        await vscode.window.showTextDocument(docs[0]);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        // With axioms in front, an export is still of the model.
        const exported = await invoke('tonto_gufo');
        assert.match(exported, /owl:Ontology/, exported);
        // A state that is left there would be evidence in the tests of conjectures.
        rmSync(state.fsPath);
    });

    it('limits background evaluation and clears the incomplete result after an edit', async () => {
        const folder = path.join(workspace, 'performance');
        mkdirSync(folder, { recursive: true });
        const uri = name => vscode.Uri.file(path.join(folder, name));
        const ontology = uri('people.tonto'), rules = uri('rules.axioms'), state = uri('S.state');
        writeFileSync(ontology.fsPath, 'ontology people axioms rules\nkind Person\n');
        writeFileSync(rules.fsPath, 'invariant ok: all p,q,r: Person | p = q or p != q\n');
        writeFileSync(state.fsPath, 'state S of people {\n' + Array.from({ length: 300 }, (_, i) => `individual p${i} instanceOf Person`).join('\n') + '\nexpect: #Person.instances = 300\n}');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(state));
        const incomplete = () => vscode.languages.getDiagnostics(state).some(d => codeOf(d) === 'evaluation-incomplete');
        await eventually(incomplete, 15000, 'an incomplete background evaluation');
        writeFileSync(rules.fsPath, 'invariant ok: all p: Person | p = p\n');
        await eventually(() => !incomplete(), 15000, 'a fresh evaluation of the changed axioms');
        assert.equal(await vscode.commands.executeCommand('tonto.evaluateState'), true);
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        rmSync(folder, { recursive: true });
    });

    it('holds a state to the axioms of an imported ontology, saved or not', async () => {
        const uriOf = name => vscode.Uri.file(path.join(workspace, 'parks', name));
        const files = {
            'trees/trees.tonto': 'ontology trees axioms growth\nkind Tree { height: number }\n', 'trees/tonto.json': '{}',
            'trees/growth.axioms': 'axioms growth of trees\nindividual Oldest instanceOf Tree\nOldest.height = 90\ninvariant tallest: all t: Tree | t.height < 120\n',
            'parks.tonto': 'ontology parks\nimport trees from <trees/trees.tonto>\nkind Park\n',
            'Spring.state': 'state Spring of parks {\n    individual Oak instanceOf trees.Tree { height = 100 }\n    expect: trees.Oldest.height = 90\n}\n'
        };
        for (const [name, text] of Object.entries(files)) {
            mkdirSync(path.dirname(uriOf(name).fsPath), { recursive: true });
            writeFileSync(uriOf(name).fsPath, text);
        }
        const state = uriOf('Spring.state'), growth = uriOf('trees/growth.axioms');
        const has = (uri, code) => vscode.languages.getDiagnostics(uri).some(d => codeOf(d) === code);
        const shown = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(state));
        const evaluated = expected => eventually(async () => {
            await vscode.window.showTextDocument(shown.document);
            return await vscode.commands.executeCommand('tonto.evaluateState') === expected;
        }, 15000, `an evaluation that is ${expected}`);
        await evaluated(true);
        const targets = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', state, new vscode.Position(2, 20));
        assert.deepEqual(targets.map(t => `${path.basename(t.uri.fsPath)}:${t.range.start.line}`), ['growth.axioms:1']);
        const doc = await vscode.workspace.openTextDocument(growth), lower = new vscode.WorkspaceEdit();
        const limit = doc.getText().split('\n')[3].indexOf('120');
        lower.replace(growth, new vscode.Range(3, limit, 3, limit + 3), '95');
        await vscode.workspace.applyEdit(lower);
        // The state says what it expects, so a change of an axiom is a reason to evaluate it again.
        await eventually(() => has(state, 'invariant-violated'), 15000, 'a violation of an unsaved axiom');
        await vscode.window.showTextDocument(doc);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        await eventually(() => !has(state, 'invariant-violated'), 15000, 'the reverted axiom');
        writeFileSync(growth.fsPath, files['trees/growth.axioms'].replace('120', '80'));
        await eventually(() => has(state, 'invariant-violated'), 15000, 'a violation of an axiom that changed on disk');
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        rmSync(uriOf('.').fsPath, { recursive: true });
    });

    it('shows the hints of axioms, and underlines the whole name with a problem', async () => {
        const uri = vscode.Uri.file(path.join(workspace, 'hints.axioms'));
        writeFileSync(uri.fsPath, 'axioms hints of hiring\ninvariant: all a, b: Person | a != b\ninvariant: some Missing.instances\n');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
        const found = code => vscode.languages.getDiagnostics(uri).find(d => codeOf(d) === code);
        await eventually(() => found('quantifier-includes-diagonal') && found('navigation-end-unresolved'), 15000, 'a hint beside an error');
        assert.equal(found('quantifier-includes-diagonal').severity, vscode.DiagnosticSeverity.Hint);
        assert.deepEqual(found('navigation-end-unresolved').range, new vscode.Range(2, 16, 2, 23));
        rmSync(uri.fsPath);
    });

    it('completes, opens, describes, repairs and renames companion files from the ontology header', async () => {
        const folder = path.join(workspace, 'sales');
        mkdirSync(folder, { recursive: true });
        const file = name => vscode.Uri.file(path.join(folder, name));
        const uri = file('sales.tonto'), prices = file('prices.axioms');
        writeFileSync(prices.fsPath, '/// Prices in euros.\naxioms pricing of sales\n');
        writeFileSync(uri.fsPath, 'ontology sales axioms prics, missing\nkind Product\n');
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: false });
        const issues = () => vscode.languages.getDiagnostics(uri).filter(d => codeOf(d) === 'publication-configuration');
        const at = word => doc.positionAt(doc.getText().indexOf(word) + 1);
        const fix = async (word, title) => {
            const range = new vscode.Range(at(word), at(word));
            const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', uri, range, 'quickfix');
            const chosen = actions.find(a => a.title === title);
            assert.ok(chosen, actions.map(a => a.title).join(' | '));
            assert.equal(await vscode.workspace.applyEdit(chosen.edit), true);
        };
        await eventually(() => issues().length === 2, 15000, 'missing companions');
        const offered = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', uri, at('prics'));
        assert.ok(offered.items.some(i => i.label === 'prices'));
        await fix('prics', 'Change to "prices"');
        await eventually(() => issues().length === 1, 15000, 'corrected name');
        await fix('missing', 'Create missing.axioms');
        const created = await vscode.workspace.openTextDocument(file('missing.axioms'));
        assert.equal(created.getText(), 'axioms missing of sales\n');
        await created.save();
        await doc.save();
        await eventually(() => !issues().length, 15000, 'created companion');
        const defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', uri, at('prices'));
        assert.ok(defs.some(d => (d.targetUri ?? d.uri).toString() === prices.toString()));
        const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', uri, at('prices'));
        const descriptions = hovers.flatMap(h => h.contents.map(c => c.value));
        assert.ok(descriptions.some(value => value.includes('euros') && value.includes('pricing')), JSON.stringify(descriptions));
        const duplicate = new vscode.WorkspaceEdit();
        duplicate.insert(uri, doc.lineAt(0).range.end, ', prices');
        await vscode.workspace.applyEdit(duplicate);
        await eventually(() => issues().length === 1, 15000, 'duplicate companion');
        const fixes = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', uri, issues()[0].range, 'quickfix');
        const remove = fixes.find(a => a.title === 'Remove duplicate "prices"');
        assert.ok(remove);
        await vscode.workspace.applyEdit(remove.edit);
        assert.equal(doc.lineAt(0).text, 'ontology sales axioms prices, missing');
        await doc.save();
        const move = new vscode.WorkspaceEdit();
        move.renameFile(prices, file('rates.axioms'));
        assert.equal(await vscode.workspace.applyEdit(move), true);
        await eventually(() => doc.getText().includes('axioms rates, missing'), 10000, 'rename of the companion');
        await doc.save();
    });

    it('resolves a path-bound variable inside an axiom and offers the steps for an individual', async () => {
        const uri = vscode.Uri.file(path.join(workspace, 'members.axioms'));
        const body = 'invariant: all person in Person.instances | Person in person.types';
        writeFileSync(uri.fsPath, 'axioms members of hiring\n' + body + '\n');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
        const use = new vscode.Position(1, body.lastIndexOf('person') + 1);
        const declaration = new vscode.Position(1, body.indexOf('person'));
        const targets = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', uri, use);
        assert.ok(targets.some(d => d.uri.toString() === uri.toString() && d.range.start.isEqual(declaration)));
        const at = new vscode.Position(1, body.lastIndexOf('types'));
        const result = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', uri, at);
        assert.ok(result.items.some(item => item.label === 'types'));
        assert.ok(!result.items.some(item => item.label === 'instances'));
    });

    it('shows the listed axioms where the ontology is hovered, saved or not', async () => {
        const depot = vscode.Uri.file(path.join(workspace, 'depot.tonto')), stock = vscode.Uri.file(path.join(workspace, 'stock.axioms'));
        writeFileSync(stock.fsPath, 'axioms stock of depot\ncontext Crate { invariant heavy: weight > 100 }\n');
        writeFileSync(depot.fsPath, 'ontology depot axioms stock\nkind Crate { weight: number }\n');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(depot), { preview: false });
        const shows = async (character, text) => (await vscode.commands.executeCommand('vscode.executeHoverProvider', depot, new vscode.Position(1, character)))
            .some(h => h.contents.some(c => c.value?.includes(text)));
        await eventually(() => shows(6, '[heavy](' + stock.toString() + '#L2)'), 15000, 'the invariant of the type');
        const edit = new vscode.WorkspaceEdit();
        edit.insert(stock, new vscode.Position(2, 0), 'context Crate { invariant: unique weight }\n');
        await vscode.workspace.applyEdit(edit);
        await eventually(() => shows(14, 'unique weight'), 15000, 'the unsaved constraint on the attribute');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(stock), { preview: false });
        await vscode.commands.executeCommand('workbench.action.files.revert');
        for (const uri of [stock, depot]) rmSync(uri.fsPath);
    });

    it('proves the conjectures of axioms as they are written, and shows why above each', async () => {
        const beliefs = vscode.Uri.file(path.join(workspace, 'beliefs.axioms'));
        writeFileSync(beliefs.fsPath, 'axioms beliefs of hiring\n\nconjecture employeesArePeople: all e: Employee | Person(e)\nconjecture: all e: Employee | Person(e)\n');
        const doc = await vscode.workspace.openTextDocument(beliefs);
        await vscode.window.showTextDocument(doc, { preview: false });
        const lenses = async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', beliefs)).map(({ range, command }) => ({ line: range.start.line, ...command }));
        const titles = async () => (await lenses()).map(({ line, title }) => `${line} ${title.replace(/^\$\(\S+\) /, '')}`);
        const press = async line => { const { command, arguments: given } = (await lenses()).find(l => l.line === line); await vscode.commands.executeCommand(command, ...given); };
        await eventually(async () => (await lenses()).length === 3, 15000, 'a lens on the header and on each conjecture');
        assert.deepEqual(await titles(), ['0 Prove all', '2 Prove', '3 Prove']);
        assert.match((await lenses())[0].tooltip, /^Scope: standalone states\. Ask the available provers whether the axioms contradict each other, /);
        // Neither the document nor the ontology is saved for this.
        const edit = new vscode.WorkspaceEdit();
        edit.replace(beliefs, new vscode.Range(3, 0, 4, 0), 'conjecture nobody: no Person.instances\n');
        await vscode.workspace.applyEdit(edit);
        await press(2);
        assert.deepEqual(await titles(), ['0 Prove the rest', '2 Proved', '3 Prove']);
        assert.match((await lenses())[1].tooltip, /^Scope: standalone states\. No axiom is needed for it\./);
        await press(3);
        assert.deepEqual(await titles(), ['0 Prove the rest', '2 Proved', '3 Refuted: show counterexample']);
        const mistakes = () => vscode.languages.getDiagnostics(beliefs).filter(d => codeOf(d) === 'conjecture-refuted').map(d => [d.severity, d.range.start.line, d.message]);
        const refuted = line => [vscode.DiagnosticSeverity.Warning, line, 'The axioms admit a state in which nobody is false, so it does not follow from them. Correct it, or add the axiom that is missing. Scope: standalone states.'];
        assert.deepEqual(mistakes(), [refuted(3)]);
        await press(3);
        const shown = await eventually(() => vscode.window.activeTextEditor?.document.uri.scheme === 'untitled' && vscode.window.activeTextEditor.document, 5000, 'the counterexample');
        assert.equal(path.basename(shown.uri.path), 'NobodyFails.state');
        assert.equal(shown.languageId, 'tonto-state');
        assert.match(shown.getText(), /^state NobodyFails of hiring \{\n {4}individual \w+: Person\n {4}expect violation of nobody\n\}/);
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        assert.equal(existsSync(path.join(workspace, 'NobodyFails.state')), false);
        // An edit takes back only what it concerns.
        const change = async (range, text) => { const next = new vscode.WorkspaceEdit(); next.replace(beliefs, range, text); await vscode.workspace.applyEdit(next); };
        const become = async expected => { await eventually(async () => (await titles()).join() === expected.join(), 5000, expected.join()).catch(async () => assert.deepEqual(await titles(), expected)); };
        await change(new vscode.Range(4, 0, 4, 0), 'conjecture endless: #Employee.instances < 7\n');
        await become(['0 Prove the rest', '2 Proved', '3 Refuted: show counterexample', '4 Prove']);
        // Neither do the others go while a statement is being written, nor when they move.
        await change(new vscode.Range(1, 0, 1, 0), '// What we believe\ninvariant half: Per');
        await become(['0 Prove the rest', '2 Show what it allows and forbids', '3 Proved', '4 Refuted: show counterexample', '5 Prove']);
        // The person who refutes it is no longer possible.
        await change(new vscode.Range(2, 0, 3, 0), 'invariant none: no Person.instances\n');
        await become(['0 Prove the rest', '2 Show what it allows and forbids', '3 Proved', '4 Was refuted: ask again', '5 Prove']);
        assert.deepEqual(mistakes(), []);
        await change(new vscode.Range(1, 0, 3, 0), '\n');
        await become(['0 Prove the rest', '2 Proved', '3 Refuted: show counterexample', '4 Prove']);
        assert.deepEqual(mistakes(), [refuted(3)]);
        const running = press(4);
        await eventually(async () => (await titles()).includes('4 Checking conjectures…'), 5000, 'the running proof');
        await vscode.commands.executeCommand('tonto.stopProving');
        await running;
        assert.deepEqual(await titles(), ['0 Prove the rest', '2 Proved', '3 Refuted: show counterexample', '4 Prove']);
        await vscode.window.showTextDocument(doc);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        rmSync(beliefs.fsPath);
    });

    it('checks an independence claim, and opens a state for either side of it', async () => {
        // No other test asks about these formulas. Of one that was asked before, the answer would be there at once.
        const open = vscode.Uri.file(path.join(workspace, 'open.axioms'));
        writeFileSync(open.fsPath, 'axioms open of hiring\n\nindependence crowded: #Person.instances > 1\nindependence settled: all e: Employee, p: Person | Person(e)\n');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(open), { preview: false });
        const lenses = async line => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', open)).filter(({ range }) => range.start.line === line).map(({ command }) => command);
        const titles = async line => (await lenses(line)).map(({ title }) => title.replace(/^\$\(\S+\) /, ''));
        const press = async (line, i = 0) => { const { command, arguments: given } = (await lenses(line))[i]; await vscode.commands.executeCommand(command, ...given); };
        await eventually(async () => (await titles(3)).join() === 'Check independence', 15000, 'a lens on each claim').catch(async () => assert.deepEqual(await titles(3), ['Check independence']));
        await press(2);
        assert.deepEqual(await titles(2), ['Independent', 'Show where it is true', 'Show where it is false']);
        await press(3);
        assert.deepEqual(await titles(3), ['Not independent: always true, show why', 'Turn into a conjecture']);
        const mistakes = () => vscode.languages.getDiagnostics(open).filter(d => d.severity === vscode.DiagnosticSeverity.Warning).map(d => [d.range.start.line, d.message]);
        const settled = [[3, 'settled is not independent. It is true in every state. No axiom is needed for it. What the ontology declares of its types is enough. If the axioms are right, write it as a conjecture. Scope: standalone states.']];
        assert.deepEqual(mistakes(), settled);
        for (const [i, name, body] of [[1, 'CrowdedTrue', /\{\n( {4}individual \w+: Person\n){2} {4}expect: #Person\.instances > 1\n/], [2, 'CrowdedFalse', /\{\n {4}expect: not \(#Person\.instances > 1\)\n/]]) {
            await press(2, i);
            const shown = await eventually(() => { const { document } = vscode.window.activeTextEditor ?? {}; return document?.uri.scheme === 'untitled' && path.basename(document.uri.path) === `${name}.state` && document; }, 5000, name);
            assert.match(shown.getText(), body);
            await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        }
        // The conjecture that says what is right is written by the lens and by the quick fix, and is known to be proved.
        const become = async (line, ...expected) => { await eventually(async () => (await titles(line)).join() === expected.join(), 5000, expected.join()).catch(async () => assert.deepEqual(await titles(line), expected)); };
        const written = () => vscode.workspace.textDocuments.find(d => d.uri.toString() === open.toString()).lineAt(3).text;
        await press(3, 1);
        assert.equal(written(), 'conjecture settled: all e: Employee, p: Person | Person(e)');
        await become(3, 'Proved');
        assert.deepEqual(mistakes(), []);
        // The command "undo" does nothing in a window without the focus.
        const back = new vscode.WorkspaceEdit();
        back.replace(open, new vscode.Range(3, 0, 3, written().length), 'independence settled: all e: Employee, p: Person | Person(e)');
        await vscode.workspace.applyEdit(back);
        await become(3, 'Not independent: always true, show why', 'Turn into a conjecture');
        const actions = async line => (await vscode.commands.executeCommand('vscode.executeCodeActionProvider', open, new vscode.Range(line, 15, line, 15))).filter(({ title }) => title.startsWith('Turn into'));
        assert.deepEqual(await actions(2), []);
        const [action, ...others] = await actions(3);
        assert.deepEqual([action.title, action.kind.value, others], ['Turn into a conjecture', 'quickfix', []]);
        assert.deepEqual(mistakes(), settled);
        await vscode.workspace.applyEdit(action.edit);
        await become(3, 'Proved');
        const edit = new vscode.WorkspaceEdit();
        edit.insert(open, new vscode.Position(4, 0), 'invariant occupied: some Employee.instances\n');
        await vscode.workspace.applyEdit(edit);
        await eventually(async () => (await titles(2)).join() === 'Was independent: ask again', 5000, 'the state that is no longer possible').catch(async () => assert.deepEqual(await titles(2), ['Was independent: ask again']));
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(open));
        await vscode.commands.executeCommand('workbench.action.files.revert');
        rmSync(open.fsPath);
    });

    it('still knows what was proved after the ontology changes while the axioms are closed', async () => {
        const closed = vscode.Uri.file(path.join(workspace, 'closed.axioms')), before = readFileSync(hiring.fsPath, 'utf8');
        writeFileSync(closed.fsPath, 'axioms closed of hiring\n\nconjecture: all e: Employee | Person(e)\n');
        // An editor that a command opens lets go of its document as soon as it is closed.
        const show = () => vscode.commands.executeCommand('vscode.open', closed, { preview: false }), isOpen = () => vscode.workspace.textDocuments.some(d => d.uri.toString() === closed.toString());
        const lens = async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', closed)).find(({ range }) => range.start.line === 2)?.command;
        await show();
        const { title, command, arguments: given } = await eventually(lens, 15000, 'the lens on the conjecture');
        // Another test can have asked the same.
        if (title === '$(play) Prove') await vscode.commands.executeCommand(command, ...given);
        await eventually(async () => (await lens()).title === '$(check) Proved', 5000, 'the proof');
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        await eventually(() => !isOpen(), 15000, 'the document to be closed');
        writeFileSync(hiring.fsPath, `${before}\n// Nothing else.\n`);
        await new Promise(resolve => setTimeout(resolve, 3000));
        await show();
        await eventually(async () => (await lens())?.title === '$(check) Proved', 5000, 'the verdict').catch(async () => assert.equal((await lens())?.title, '$(check) Proved'));
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        writeFileSync(hiring.fsPath, before);
        rmSync(closed.fsPath);
    });

    it('shows which saved state refutes a conjecture, without asking the prover', async () => {
        const [trials, saved] = ['trials.axioms', 'OnlyAna.state'].map(name => vscode.Uri.file(path.join(workspace, name)));
        writeFileSync(trials.fsPath, 'axioms trials of hiring\n\nconjecture everybody: all p: Person | Employee(p)\n');
        const doc = await vscode.workspace.openTextDocument(trials);
        await vscode.window.showTextDocument(doc, { preview: false });
        const lens = async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', trials)).find(({ range }) => range.start.line === 2)?.command ?? {};
        const become = title => eventually(async () => (await lens()).title === title, 15000, title).catch(async () => assert.equal((await lens()).title, title));
        await become('$(play) Prove');
        writeFileSync(saved.fsPath, 'state OnlyAna of hiring {\n    individual Ana: Person\n    expect: not Employee(Ana)\n}\n');
        await become('$(error) Refuted by OnlyAna.state: show it');
        const { command, tooltip, arguments: given } = await lens();
        assert.equal(tooltip, 'Scope: standalone states. It is false in OnlyAna.state, which satisfies the axioms.');
        const reported = () => vscode.languages.getDiagnostics(trials).filter(d => codeOf(d) === 'conjecture-refuted');
        const [warning, ...others] = reported();
        assert.deepEqual([others, warning.severity, warning.range.start.line, path.basename(warning.relatedInformation[0].location.uri.fsPath)], [[], vscode.DiagnosticSeverity.Warning, 2, 'OnlyAna.state']);
        assert.match(warning.message, /^everybody is false in OnlyAna\.state, which satisfies the axioms, so it does not follow from them\. /);
        await vscode.commands.executeCommand(command, ...given);
        assert.equal(vscode.window.activeTextEditor.document.uri.fsPath, saved.fsPath);
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        // It counts as it was saved last, and only while it is there.
        writeFileSync(saved.fsPath, 'state OnlyAna of hiring {\n    individual Ana: Employee\n}\n');
        await become('$(play) Prove');
        assert.deepEqual(reported(), []);
        writeFileSync(saved.fsPath, 'state OnlyAna of hiring {\n    individual Ana: Person\n    expect violation of everybody\n}\n');
        await become('$(error) Refuted by OnlyAna.state: show it');
        assert.deepEqual(reported(), [], 'a counterexample that is meant as one');
        rmSync(saved.fsPath);
        await become('$(play) Prove');
        rmSync(trials.fsPath);
    });

    it('asks Vampire several questions at a time, says which wait, and stops them one by one', async () => {
        // As many as the language server allows on this computer.
        const most = Math.max(1, Math.min(4, require('node:os').availableParallelism() >> 2)), count = most + 1;
        const slow = vscode.Uri.file(path.join(workspace, 'slow.axioms'));
        writeFileSync(slow.fsPath, `axioms slow of hiring\n\n${Array.from({ length: count }, (_, i) => `conjecture endless${i}: #Employee.instances < ${i + 20}\n`).join('')}`);
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(slow), { preview: false });
        const lenses = async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', slow)).map(({ range, command }) => ({ line: range.start.line, ...command }));
        const titles = async () => (await lenses()).filter(l => l.line).map(({ line, title }) => `${line - 2} ${title.replace(/^\$\(\S+\) /, '')}`);
        const press = async (line, title) => { const { command, arguments: given } = (await lenses()).find(l => l.line === line && l.title.endsWith(title)); return vscode.commands.executeCommand(command, ...given); };
        const become = async expected => { await eventually(async () => (await titles()).join() === expected.join(), 10000, expected.join()).catch(async () => assert.deepEqual(await titles(), expected)); };
        const at = (line, ...said) => said.map(one => `${line} ${one}`), numbers = Array.from({ length: most }, (_, i) => i), PROVING = 'Checking conjectures…';
        await become(Array.from({ length: count }, (_, i) => `${i} Prove`));
        const pressed = [];
        for (const i of numbers) {
            pressed.push(press(i + 2, 'Prove'));
            await become(Array.from({ length: count }, (_, k) => k <= i ? at(k, PROVING, 'Stop') : at(k, 'Prove')).flat());
        }
        pressed.push(press(most + 2, 'Prove'));
        await become([...numbers.flatMap(i => at(i, PROVING, 'Stop')), ...at(most, 'Waiting for reasoning…', 'Stop')]);
        // Without the first there is a turn for the last, and all others go on.
        await press(2, 'Stop');
        await become([...at(0, 'Prove'), ...numbers.slice(1).flatMap(i => at(i, PROVING, 'Stop')), ...at(most, PROVING, 'Stop')]);
        await vscode.commands.executeCommand('tonto.stopProving');
        await Promise.all(pressed);
        // What stops all of them at once is above the header, and nowhere else.
        const whole = press(0, 'Prove all');
        await become(Array.from({ length: count }, (_, i) => at(i, PROVING)).flat());
        assert.deepEqual((await lenses()).filter(l => !l.line).map(l => l.title.replace(/^\$\(\S+\) /, '')), [PROVING, 'Stop']);
        await press(0, 'Stop');
        await whole;
        await become(Array.from({ length: count }, (_, i) => `${i} Prove`));
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        rmSync(slow.fsPath);
    });

    it('shows an answer when it is there, although something is written meanwhile', async () => {
        const rules = vscode.Uri.file(path.join(workspace, 'busy.axioms'));
        writeFileSync(rules.fsPath, 'axioms busy of hiring\n\nconjecture people: all e: Employee | Person(e)\n');
        const document = await vscode.workspace.openTextDocument(rules);
        await vscode.window.showTextDocument(document, { preview: false });
        const lens = async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', rules)).find(({ range }) => range.start.line === 2)?.command;
        await eventually(lens, 15000, 'a lens on the conjecture');
        const write = async (line, text) => {
            const edit = new vscode.WorkspaceEdit();
            edit.replace(rules, line < document.lineCount ? document.lineAt(line).rangeIncludingLineBreak : new vscode.Range(line, 0, line, 0), text);
            await vscode.workspace.applyEdit(edit);
        };
        // An edit calls off whatever is being looked up. Each of these comes at another moment of the work.
        for (let wait = 0; wait <= 200; wait += 10) {
            // Of one that says the same as another, the answer would be known already.
            await write(2, `conjecture people: #Person.instances < ${wait / 10 + 1} or (all e: Employee | Person(e))\n`);
            const asked = vscode.commands.executeCommand('tonto.proveConjecture', rules, new vscode.Position(2, 0));
            await new Promise(resolve => setTimeout(resolve, wait));
            await write(3, `// ${wait}\n`);
            await asked;
            assert.equal((await lens()).title, '$(check) Proved', `after an edit at ${wait} ms`);
        }
        await vscode.commands.executeCommand('workbench.action.files.revert');
        rmSync(rules.fsPath);
    });

    it('shows which axioms leave a type without any possible instance', async () => {
        // One of the two is about how many there are, so the check while typing does not find this by itself.
        const rules = vscode.Uri.file(path.join(workspace, 'heights.axioms'));
        writeFileSync(rules.fsPath, 'axioms heights of hiring\n\ninvariant tall: some Person.instances implies some Employee.instances\ninvariant small: #Employee.instances < 1\ninvariant other: #Employee.instances < 9\nconjecture people: all e: Employee | Person(e)\n');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rules), { preview: false });
        const header = async (line = 0) => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', rules)).filter(({ range }) => range.start.line === line).map(({ command }) => command);
        await eventually(async () => (await header()).length === 1, 15000, 'a lens on the header');
        const [{ title, tooltip, command, arguments: given }] = await header();
        // The conjecture says what one of another ontology file said, so it can be known already.
        assert.match(title, /^\$\(play\) Prove (all|the rest)$/);
        assert.match(tooltip, title.endsWith('all') ? /which types can have no instance/ : /This is still known: the axioms are consistent, 1 proved\. Only the remaining questions are asked\.$/);
        void vscode.commands.executeCommand(command, ...given);
        const [whole, why] = await eventually(async () => { const all = await header(); return all.some(l => l.title.startsWith('$(warning)')) && all; }, 15000, 'the conflict');
        assert.match(whole.title, /^\$\(warning\) The axioms are consistent only without an instance of /);
        assert.match(why.title, /^\$\(search\) Why there can be no instance of (Person|Employee)$/);
        assert.match(why.tooltip, /^Scope: standalone states\. Excluded by the invariant tall \(heights\.axioms:3\) and the invariant small \(heights\.axioms:4\) together\./);
        const found = vscode.languages.getDiagnostics(rules).filter(d => d.code === 'type-always-empty');
        assert.deepEqual(found.map(d => d.range.start.line), [2, 3]);
        assert.match(found[0].message, /^No state can have an instance of (Person|Employee) because of this together with the invariant small\./);
        assert.deepEqual(found[0].relatedInformation.map(({ location }) => location.range.start.line), [3]);
        const [people] = await header(5);
        assert.equal(people.title, '$(warning) Says nothing: there can be no instance of Employee, show why');
        assert.match(people.tooltip, /^Scope: standalone states\. It says nothing, since no state can have an instance of Employee\.\nExcluded by the invariant /);
        // The same axioms are not reported again for the conjecture alone.
        await vscode.commands.executeCommand('tonto.proveConjecture', rules, new vscode.Position(5, 0));
        assert.equal(vscode.languages.getDiagnostics(rules).filter(d => d.code === 'type-always-empty').length, 2);
        // A click lists both statements, and only an edit of one of them takes this back.
        await vscode.commands.executeCommand(why.command, ...why.arguments);
        await vscode.commands.executeCommand('closeReferenceSearch');
        const edit = new vscode.WorkspaceEdit();
        edit.delete(rules, new vscode.Range(4, 0, 5, 0));
        await vscode.workspace.applyEdit(edit);
        await eventually(async () => (await header())[0].title === '$(play) Prove the rest', 5000, 'the open questions');
        assert.equal((await header())[1].title, why.title);
        const small = new vscode.WorkspaceEdit();
        small.delete(rules, new vscode.Range(3, 0, 4, 0));
        await vscode.workspace.applyEdit(small);
        await eventually(async () => (await header()).length === 1, 5000, 'no conflict');
        assert.deepEqual(vscode.languages.getDiagnostics(rules).filter(d => d.code === 'type-always-empty'), []);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        rmSync(rules.fsPath);
    });

    it('shows which axioms leave a relation without any possible value', async () => {
        const teams = path.join(workspace, 'teams.tonto'), rules = vscode.Uri.file(path.join(workspace, 'mates.axioms'));
        writeFileSync(teams, 'ontology teams axioms mates\n\nkind Person {\n    [0..*] -- hasMate -- [0..*] (mates) Person\n}\n');
        writeFileSync(rules.fsPath, 'axioms mates of teams\n\ninvariant alone: all p: Person | #p.mates < 1\n');
        // Vampire is asked about the ontology that the language server knows.
        await vscode.workspace.openTextDocument(vscode.Uri.file(teams));
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rules), { preview: false });
        const header = async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', rules)).filter(({ range }) => range.start.line === 0).map(({ command }) => command);
        const [ask] = await eventually(async () => { const all = await header(); return all.length === 1 && all; }, 15000, 'a lens on the header');
        void vscode.commands.executeCommand(ask.command, ...ask.arguments);
        const [whole, why] = await eventually(async () => { const all = await header(); return all.some(l => l.title.startsWith('$(warning)')) && all; }, 15000, 'the conflict');
        assert.equal(whole.title, '$(warning) The axioms are consistent only without a value of Person.mates');
        assert.equal(why.title, '$(search) Why there can be no value of Person.mates');
        assert.match(why.tooltip, /^Scope: standalone states\. Excluded by the invariant alone \(mates\.axioms:3\)\./);
        const [found, ...others] = vscode.languages.getDiagnostics(rules).filter(d => d.severity === vscode.DiagnosticSeverity.Warning);
        assert.deepEqual([found.message, found.range.start.line, others], ['No state can have a value of Person.mates because of this. Scope: standalone states.', 2, []]);
        for (const file of [rules.fsPath, teams]) rmSync(file);
    });

    it('shows which invariants follow from others, and turns one into a conjecture', async () => {
        const rules = vscode.Uri.file(path.join(workspace, 'repeats.axioms'));
        writeFileSync(rules.fsPath, 'axioms repeats of hiring\n\ninvariant once: #Person.instances < 3\ninvariant twice: #Person.instances < 3\n');
        const { document } = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rules), { preview: false });
        const lenses = async line => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', rules)).filter(({ range }) => range.start.line === line).map(({ command }) => command);
        await eventually(async () => (await lenses(0)).length === 1, 15000, 'a lens on the header');
        const [{ command, arguments: given }] = await lenses(0);
        void vscode.commands.executeCommand(command, ...given);
        await eventually(async () => (await lenses(3)).length === 2, 15000, 'the redundant invariant');
        assert.match((await lenses(0))[0].title, /, 2 redundant invariants$/);
        const [implied, examples] = await lenses(3);
        assert.deepEqual([implied.title, examples.title], ['$(info) Follows from other axioms: show why', '$(beaker) Show what it allows and forbids']);
        assert.equal(implied.tooltip, 'Scope: standalone states. Follows from the invariant once (line 3).');
        const hints = () => vscode.languages.getDiagnostics(rules).filter(d => d.message.startsWith('This follows')).sort((a, b) => a.range.start.line - b.range.start.line);
        await eventually(async () => hints().length === 2, 5000, 'both hints');
        assert.deepEqual(hints().map(d => [d.range.start.line, d.severity]), [[2, vscode.DiagnosticSeverity.Hint], [3, vscode.DiagnosticSeverity.Hint]]);
        const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', rules, new vscode.Range(3, 0, 3, 0), 'quickfix');
        // The check while typing finds the later one by itself, and nothing is offered twice for it.
        assert.deepEqual(vscode.languages.getDiagnostics(rules).filter(d => d.code === 'invariant-redundant').map(d => d.range.start.line), [3]);
        const [turn, remove] = ['Turn into a conjecture, which is tested and constrains nothing', 'Remove the invariant'].map(title => {
            const [action, ...others] = actions.filter(a => a.title === title);
            assert.ok(action && !others.length, actions.map(a => a.title).join());
            return action;
        });
        assert.ok(remove.edit);
        await vscode.workspace.applyEdit(turn.edit);
        assert.equal(document.lineAt(3).text, 'conjecture twice: #Person.instances < 3');
        // What follows from the other is known already. What this one follows from is gone.
        await eventually(async () => (await lenses(3))[0].title === '$(check) Proved', 5000, 'the conjecture');
        assert.deepEqual((await lenses(2)).map(l => l.title), ['$(beaker) Show what it allows and forbids']);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        rmSync(rules.fsPath);
    });

    it('marks an invariant that a declaration makes superfluous, without a prover', async () => {
        const bands = path.join(workspace, 'bands.tonto'), rules = vscode.Uri.file(path.join(workspace, 'sizes.axioms')), state = path.join(workspace, 'Solo.state');
        writeFileSync(bands, 'ontology bands axioms sizes\n\nkind Person\ncollective Quartet {\n    @membership [0..*] <>-- [4] (members) Person\n}\n');
        writeFileSync(rules.fsPath, 'axioms sizes of bands\n\ncontext Quartet {\n    invariant some2: #members >= 2\n    invariant some3: #members >= 3\n    invariant few: #Quartet.instances < 9\n}\n');
        writeFileSync(state, 'state Solo of bands {\n    individual q instanceOf Quartet\n    expect violation of some2\n}\n');
        await vscode.workspace.openTextDocument(vscode.Uri.file(bands));
        const { document } = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rules), { preview: false });
        const hints = () => vscode.languages.getDiagnostics(rules).filter(d => d.code === 'invariant-redundant');
        await eventually(async () => hints().length === 2, 15000, 'the hints');
        assert.equal(hints()[0].message, 'This follows from the multiplicity [4] of Quartet.members. This holds for standalone states. Write it as a conjecture, which constrains nothing, or remove it.');
        assert.deepEqual(hints().map(d => [d.severity, d.range.start.line, d.range.end.character]), [[vscode.DiagnosticSeverity.Hint, 3, 34], [vscode.DiagnosticSeverity.Hint, 4, 34]]);
        const offered = async line => (await vscode.commands.executeCommand('vscode.executeCodeActionProvider', rules, new vscode.Range(line, 20, line, 20), 'quickfix')).filter(a => /conjecture|Remove/.test(a.title));
        const turn = 'Turn into a conjecture, which is tested and constrains nothing', both = 'Turn 2 redundant invariants into conjectures';
        // The state names the first one, which therefore cannot be removed.
        assert.deepEqual((await offered(3)).map(a => a.title), [turn, both]);
        const actions = await offered(4);
        assert.deepEqual(actions.map(a => a.title), [turn, 'Remove the invariant', both]);
        await vscode.workspace.applyEdit(actions[1].edit);
        assert.equal(document.lineAt(4).text, '    invariant few: #Quartet.instances < 9');
        await eventually(async () => hints().length === 1, 5000, 'one hint less');
        await vscode.commands.executeCommand('workbench.action.files.revert');
        for (const file of [state, rules.fsPath, bands]) rmSync(file);
    });

    it('moves an axiom between a context and the level of the document', async () => {
        const rules = vscode.Uri.file(path.join(workspace, 'levels.axioms')), inside = 'axioms levels of hiring\n\ncontext Employee {\n    // Also while on leave.\n    invariant known: Person(self)\n}\n';
        writeFileSync(rules.fsPath, inside);
        const { document } = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rules), { preview: false });
        const move = async (line, title) => {
            const offered = async () => (await vscode.commands.executeCommand('vscode.executeCodeActionProvider', rules, new vscode.Range(line, 6, line, 6), 'refactor')).filter(a => a.title.startsWith('Write this'));
            const [action, ...others] = await eventually(async () => { const all = await offered(); return all.length > 0 && all; }, 15000, title);
            assert.deepEqual([action.title, others], [title, []]);
            await vscode.workspace.applyEdit(action.edit);
        };
        await move(4, 'Write this at document level');
        assert.equal(document.getText(), 'axioms levels of hiring\n\n// Also while on leave.\ninvariant known: all e: Employee | Person(e)\n');
        await move(3, 'Write this in the context of "Employee"');
        assert.equal(document.getText(), inside);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        rmSync(rules.fsPath);
    });

    it('completes the axiom that a state quotes, leads to it and renames what it names', async () => {
        const file = name => vscode.Uri.file(path.join(workspace, name)), files = { 'hotel.tonto': 'ontology hotel axioms doors\nkind Room { beds: number }\n',
            'doors.axioms': 'axioms doors of hotel\ncontext Room {\n    invariant: beds > 0\n}\n', 'Bare.state': 'state Bare of hotel {\n    individual r1 instanceOf Room { beds = 0 }\n    expect violation of "be"\n}\n' };
        for (const [name, text] of Object.entries(files)) writeFileSync(file(name).fsPath, text);
        const { document } = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file('Bare.state')), { preview: false }), column = document.lineAt(2).text.indexOf('"');
        const item = await eventually(async () => (await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', document.uri, new vscode.Position(2, column + 3))).items
            .find(i => i.label === '"beds > 0"'), 15000, 'the quoted axiom');
        const range = item.range.replacing ?? item.range;
        assert.deepEqual([range.start.character, range.end.character], [column, column + 4]);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, range, item.insertText?.value ?? item.insertText ?? item.label);
        await vscode.workspace.applyEdit(edit);
        assert.equal(document.lineAt(2).text.trim(), 'expect violation of "beds > 0"');
        const at = new vscode.Position(2, column + 2);
        const [target] = await eventually(async () => { const all = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', document.uri, at); return all.length > 0 && all; }, 15000, 'the definition');
        assert.deepEqual([path.basename((target.uri ?? target.targetUri).fsPath), (target.range ?? target.targetRange).start.line], ['doors.axioms', 2]);
        const renamed = await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', document.uri, at, 'places');
        assert.deepEqual(renamed.entries().map(([uri, edits]) => [path.basename(uri.fsPath), edits.length]).sort(), [['Bare.state', 2], ['doors.axioms', 1], ['hotel.tonto', 1]]);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        for (const name of Object.keys(files)) rmSync(file(name).fsPath);
    });

    it('shows what an axiom allows beside the smallest change that it forbids', async () => {
        const rules = vscode.Uri.file(path.join(workspace, 'limits.axioms'));
        writeFileSync(rules.fsPath, 'axioms limits of hiring\n\ninvariant few: #Person.instances < 2\ndefinition: Employee iff Person(self)\n');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rules), { preview: false });
        const lenses = async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', rules)).map(({ command }) => command);
        await eventually(async () => (await lenses()).length === 3, 15000, 'a lens on the header and on both axioms');
        const [, few, employee] = await lenses(), shown = input => vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab => tab.input instanceof input && (tab.input.modified ?? tab.input.uri).scheme === 'tonto-example');
        assert.deepEqual([few.title, employee.title], ['$(beaker) Show what it allows and forbids', '$(beaker) Show an example']);
        await vscode.commands.executeCommand(few.command, ...few.arguments);
        const both = await eventually(() => shown(vscode.TabInputTextDiff), 5000, 'the two states');
        assert.match(both.label, /few: forbidden ↔ allowed$/);
        // What stands on the left is marked in red, and what stands on the right in green.
        const [forbidden, allowed] = await Promise.all([both.input.original, both.input.modified].map(async uri => (await vscode.workspace.openTextDocument(uri)).getText()));
        assert.equal(allowed.match(/individual \w+: Person/g).length, 1);
        assert.equal(forbidden.match(/individual \w+: Person/g).length, 2);
        // What an allowed state is an example of says nothing to a reader. A forbidden one would be an error without its line.
        assert.doesNotMatch(allowed, /expect/);
        assert.match(forbidden, /\n {4}expect violation of few\n\}/);
        assert.equal((await vscode.workspace.openTextDocument(both.input.modified)).languageId, 'tonto-state');
        // The axioms keep the focus, since the examples are about them.
        assert.equal(vscode.window.activeTextEditor.document.uri.toString(), rules.toString());
        // The keyboard shortcut calls the command without a URI, so it must use the active diff.
        await vscode.commands.executeCommand('workbench.action.focusRightGroup');
        assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab, both);
        await vscode.commands.executeCommand('tonto.saveExamples');
        const tests = path.join(workspace, 'Few.state'), next = path.join(workspace, 'Few2.state');
        const saved = readFileSync(tests, 'utf8');
        assert.match(saved, /^state FewHolds of hiring \{\n {4}individual \w+: Person\n {4}expect: some Person\.instances\n\}\n\nstate FewFails of hiring \{/);
        assert.match(saved, /expect violation of few/);
        for (const name of ['FewHolds.state', 'FewFails.state']) assert.equal(existsSync(path.join(workspace, name)), false);
        await vscode.commands.executeCommand('tonto.saveExamples', both.input.modified);
        assert.equal(existsSync(next), false);
        // A file saved earlier as a copy of one preview can already have the shared name.
        writeFileSync(tests, allowed);
        await vscode.commands.executeCommand('tonto.saveExamples', both.input.original);
        assert.equal(readFileSync(tests, 'utf8'), allowed);
        assert.equal(readFileSync(next, 'utf8'), saved);
        await vscode.window.tabGroups.close(both);
        // There is nothing beside a single state to compare it with.
        await vscode.commands.executeCommand(employee.command, ...employee.arguments);
        const one = await eventually(() => shown(vscode.TabInputText), 5000, 'the example');
        assert.match((await vscode.workspace.openTextDocument(one.input.uri)).getText(), /individual \w+: Person/);
        await vscode.window.tabGroups.close(one);
        for (const file of [tests, next, rules.fsPath]) rmSync(file);
    });

    it('inserts a pattern for axioms, with the names of its ontology to replace', async () => {
        const rules = vscode.Uri.file(path.join(workspace, 'booking.axioms'));
        writeFileSync(rules.fsPath, 'axioms booking of hiring\n\n');
        const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rules), { preview: false });
        editor.selection = new vscode.Selection(2, 0, 2, 0);
        const inserting = vscode.commands.executeCommand('tonto.insertPattern');
        await new Promise(resolve => setTimeout(resolve, 1500));
        // The first is the role that its relator defines.
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
        await inserting;
        assert.equal(editor.document.getText(), 'axioms booking of hiring\n\ndefinition: Borrower iff some loans\n');
        assert.equal(editor.document.getText(editor.selection), 'Borrower');
        await vscode.commands.executeCommand('workbench.action.files.revert');
        rmSync(rules.fsPath);
    });

    it('constructs an example state from the declaration and rechecks it before saving', async () => {
        const file = vscode.Uri.file(path.join(workspace, 'witnessShop.tonto')), rules = vscode.Uri.file(path.join(workspace, 'witnessRules.axioms'));
        const saved = path.join(workspace, 'WitnessWidgetPriority.state');
        const text = 'ontology witnessShop axioms witnessRules\nkind Widget { active: boolean [0..1] }\nkind Observer\n';
        writeFileSync(file.fsPath, text);
        writeFileSync(rules.fsPath, 'axioms witnessRules of witnessShop\n');
        const change = async (document, range, insert) => {
            const edit = new vscode.WorkspaceEdit();
            edit.replace(document.uri, range, insert);
            assert.ok(await vscode.workspace.applyEdit(edit));
        };
        const replaceRules = (document, axiom) => change(document, new vscode.Range(0, 0, document.lineCount, 0), `axioms witnessRules of witnessShop\ninvariant: ${axiom}\n`);
        let preview;
        try {
            const model = await vscode.workspace.openTextDocument(file), axioms = await vscode.workspace.openTextDocument(rules);
            const editor = await vscode.window.showTextDocument(model);
            const column = text.split('\n')[1].indexOf('active');
            await change(model, new vscode.Range(1, column, 1, column + 'active'.length), 'priority');
            await replaceRules(axioms, 'some Observer.instances');
            const cursor = new vscode.Position(1, column + 1);
            editor.selection = new vscode.Selection(cursor, cursor);
            await vscode.commands.executeCommand('tonto.createExampleStateAtCursor');
            preview = await eventually(() => {
                const document = vscode.window.activeTextEditor?.document;
                return document?.uri.scheme === 'tonto-example-state' && document;
            }, 5000, 'the constructed state preview');
            assert.match(preview.getText(), /Verified with unsaved/);
            assert.match(preview.getText(), /expect: some x: Widget \| some x\.priority/);
            assert.match(preview.getText(), /individual \w+: Observer/);
            assert.equal(existsSync(saved), false);

            await replaceRules(axioms, 'no Observer.instances');
            await eventually(() => preview.getText().includes('Save as Test rechecks'), 5000, 'the stale preview notice');
            await vscode.commands.executeCommand('tonto.saveExampleState', preview.uri);
            assert.equal(existsSync(saved), false);

            await replaceRules(axioms, 'some Observer.instances');
            // Verification with satisfactory yet unsaved text still leaves the test pending.
            await vscode.commands.executeCommand('tonto.saveExampleState', preview.uri);
            assert.equal(existsSync(saved), false);
            await model.save();
            await axioms.save();
            await new Promise(resolve => setTimeout(resolve, 500));
            await vscode.commands.executeCommand('tonto.saveExampleState', preview.uri);
            const savedText = await eventually(() => existsSync(saved) && readFileSync(saved, 'utf8'), 5000, 'the saved state test');
            assert.match(savedText, /^state WitnessWidgetPriority of witnessShop/);
            assert.match(savedText, /expect: some x: Widget \| some x\.priority/);
            await eventually(() => !preview.getText().includes('rechecks'), 5000, 'the refreshed preview');
        } finally {
            if (preview) {
                const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab => tab.input?.uri?.toString() === preview.uri.toString());
                if (tabs.length) await vscode.window.tabGroups.close(tabs);
            }
            for (const uri of [file, rules]) {
                const document = vscode.workspace.textDocuments.find(open => open.uri.toString() === uri.toString());
                if (document?.isDirty) {
                    await vscode.window.showTextDocument(document);
                    await vscode.commands.executeCommand('workbench.action.files.revert');
                }
            }
            for (const name of [file.fsPath, rules.fsPath, saved]) rmSync(name, { force: true });
        }
    });

    it('offers declaration targets in the Create Example State command palette action', async () => {
        const file = vscode.Uri.file(path.join(workspace, 'paletteWitness.tonto'));
        writeFileSync(file.fsPath, 'ontology paletteWitness\nkind Widget\n');
        try {
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
            const creating = vscode.commands.executeCommand('tonto.createExampleState');
            await new Promise(resolve => setTimeout(resolve, 500));
            await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
            await creating;
            const preview = await eventually(() => {
                const document = vscode.window.activeTextEditor?.document;
                return document?.uri.scheme === 'tonto-example-state' && document;
            }, 5000, 'the palette example state');
            assert.match(preview.getText(), /expect: some Widget\.instances/);
            await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        } finally {
            rmSync(file.fsPath, { force: true });
        }
    });

    async function exploreWith(engine, prefill) {
        const search = vscode.commands.executeCommand('tonto.exploreStates', prefill);
        for (let question = 0; question < 4; question++) {
            await new Promise(resolve => setTimeout(resolve, 500));
            if (question === 0 && engine === 'Bundled Z3') await vscode.commands.executeCommand('quickInput.next');
            await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
        }
        await search;
    }

    it('browses and saves Tonto examples for classes and associations', async function () {
        const api = (await extension().activate()).stateExploration;
        const file = vscode.Uri.file(path.join(workspace, 'nativeExamples.tonto')), rules = path.join(workspace, 'nativeRules.axioms');
        let saved;
        writeFileSync(file.fsPath, 'ontology nativeExamples axioms nativeRules\nkind Wheel\nkind WheelMaker { [*] -- builds -- [*] (wheels) Wheel }\nkind Unused\n');
        writeFileSync(rules, 'axioms nativeRules of nativeExamples\ninvariant: no Unused.instances\n');
        try {
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
            const start = vscode.commands.executeCommand('tonto.exploreStates');
            await new Promise(resolve => setTimeout(resolve, 500));
            await vscode.commands.executeCommand('quickInput.next');
            await vscode.commands.executeCommand('quickInput.next');
            await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
            await start;
            const first = api.get();
            assert.equal(first?.engine, 'tonto');
            assert.equal(first.maximum, undefined);
            assert.equal(first.instance.target.name, 'Wheel');
            assert.equal(first.coverage.skipped, 1);
            const uri = first.previewUri, preview = vscode.window.activeTextEditor.document;
            assert.match(preview.getText(), /Example 1 · Wheel/);
            await vscode.commands.executeCommand('tonto.nextInstance', preview.uri);
            assert.equal(api.get(uri).instance.target.name, 'WheelMaker');
            await api.next(uri);
            const last = api.get(uri);
            assert.equal(last.instance.target.name, 'WheelMaker.builds');
            assert.equal(last.instance.contents.links[0].name, 'builds');
            assert.deepEqual(last.coverage, { total: 4, attempted: 4, skipped: 1 });
            await api.next(uri);
            assert.equal(api.get(uri).status, 'exhausted');
            assert.equal(api.get(uri).notes.length, 1);
            assert.match(api.get(uri).notes[0], /Unused/);
            await eventually(() => preview.getText().includes('Constructed 3 of 4 examples.'), 5000, 'the coverage summary');
            api.previous(uri);
            assert.equal(api.get(uri).instance.target.name, 'WheelMaker');
            await api.next(uri);
            saved = path.join(workspace, last.instance.contents.name + '.state');
            await api.saveAsTest(uri);
            assert.equal(readFileSync(saved, 'utf8'), last.instance.text);
        } finally {
            await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            for (const one of [file.fsPath, rules, saved].filter(Boolean)) rmSync(one, { force: true });
        }
    });

    it('offers only the solvers for a formula carried over from an example state', async function () {
        if (process.env.TONTO_Z3_WASM === '0') this.skip();
        const api = (await extension().activate()).stateExploration, file = vscode.Uri.file(path.join(workspace, 'carried.tonto'));
        writeFileSync(file.fsPath, 'ontology carried\nkind Widget\n');
        try {
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
            const where = '#Widget.instances = 2', search = vscode.commands.executeCommand('tonto.exploreStates', { source: file.toString(), where });
            for (let question = 0; question < 4; question++) {
                await new Promise(resolve => setTimeout(resolve, 500));
                // The last engine offered comes before the first.
                if (question === 0) await vscode.commands.executeCommand('quickInput.previous');
                await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
            }
            await search;
            const found = api.get();
            assert.equal(found?.engine, 'z3');
            assert.equal(found.where, where);
            assert.equal(found.instance.contents.individuals.length, 2);
        } finally {
            await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            rmSync(file.fsPath, { force: true });
        }
    });

    it('starts Alloy with the suggested scope for the entered goal', async function () {
        const jar = process.env.ALLOY_JAR ?? '/Applications/Alloy.app/Contents/Resources/org.alloytools.alloy.dist.jar';
        if (!existsSync(jar) || spawnSync(process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java', ['-version']).status !== 0) this.skip();
        const api = (await extension().activate()).stateExploration;
        const file = vscode.Uri.file(path.join(workspace, 'scopeExample.tonto'));
        writeFileSync(file.fsPath, 'ontology scopeExample\nkind Artifact\n');
        try {
            const model = await vscode.workspace.openTextDocument(file);
            await vscode.window.showTextDocument(model);
            const prefill = { source: file.toString(), where: '#Artifact.instances = 11' };
            await exploreWith('Alloy', prefill);
            const found = api.get();
            assert.equal(found?.status, 'ready');
            assert.equal(found.maximum, 11);
            assert.equal(found.instance.contents.individuals.length, 11);
        } finally {
            await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            rmSync(file.fsPath, { force: true });
        }
    });

    for (const engine of ['Alloy', 'Bundled Z3']) it(`shares successive states with ${engine} between the editor and the exploration API`, async function () {
        if (engine === 'Alloy') {
            const jar = process.env.ALLOY_JAR ?? '/Applications/Alloy.app/Contents/Resources/org.alloytools.alloy.dist.jar';
            if (!existsSync(jar) || spawnSync(process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java', ['-version']).status !== 0) this.skip();
        } else if (process.env.TONTO_Z3_WASM === '0') this.skip();
        const api = (await extension().activate()).stateExploration, events = [], listen = api.onDidChange(event => events.push(event));
        const file = vscode.Uri.file(path.join(workspace, 'widgets.tonto')), saved = path.join(workspace, 'Instance1.state'), rules = path.join(workspace, 'widgetRules.axioms');
        writeFileSync(file.fsPath, 'ontology widgets axioms widgetRules\nkind Widget { active: boolean }\n');
        writeFileSync(rules, 'axioms widgetRules of widgets\ninvariant: #Widget.instances = 1\n');
        try {
            const model = await vscode.workspace.openTextDocument(file);
            await vscode.window.showTextDocument(model);
            await exploreWith(engine, { source: file.toString(), where: 'some Widget.instances' });
            const preview = await eventually(() => {
                const document = vscode.window.activeTextEditor?.document;
                return document?.uri.scheme === 'tonto-exploration' && document;
            }, 5000, 'the state preview');
            const uri = preview.uri.toString(), first = api.get(uri);
            assert.equal(api.version, 1);
            assert.equal(first.status, 'ready');
            assert.equal(first.ontologyUri, file.toString());
            assert.equal(first.sourceUri, file.toString());
            assert.equal(first.where, 'some Widget.instances');
            assert.equal(first.instance.number, 1);
            assert.equal(first.instance.contents.status, 'satisfies');
            const [widget] = first.instance.contents.individuals;
            assert.equal(widget.types[0].at.source, file.toString());
            assert.equal(widget.values[0].declaration.source, file.toString());
            assert.equal(widget.at.source, uri);
            assert.match(preview.lineAt(widget.at.line - 1).text, /individual \w+: Widget/);
            assert.equal(first.instance.contents.at.source, uri);
            assert.match(preview.lineAt(first.instance.contents.at.line - 1).text, /^state Instance1/);
            assert.ok(preview.getText().includes(`· ${engine} scope`));
            await api.next(uri);
            const second = api.get();
            assert.equal(second.instance.number, 2);
            assert.notDeepEqual(second.instance.contents.individuals[0].values[0].values, widget.values[0].values);
            await eventually(() => preview.getText().includes('state Instance2 of widgets'), 5000, 'the next instance from the API');
            api.previous(uri);
            await eventually(() => preview.getText().includes('state Instance1 of widgets'), 5000, 'the previous instance from the API');
            const beforeCached = events.length;
            await vscode.commands.executeCommand('tonto.nextInstance', preview.uri);
            assert.deepEqual(events.slice(beforeCached).map(event => [event.status, event.instance.number]), [['ready', 2]]);
            await api.next(uri);
            assert.equal(api.get(uri).status, 'exhausted');
            assert.equal(api.get(uri).canGoNext, false);
            await vscode.commands.executeCommand('tonto.previousInstance', preview.uri);
            assert.equal(api.get(uri).instance.number, 1);
            await eventually(() => preview.getText().includes('state Instance1 of widgets'), 5000, 'the previous instance from the editor');
            assert.match(preview.lineAt(widget.at.line - 1).text, /individual \w+: Widget/);
            await api.saveAsTest(uri);
            assert.match(readFileSync(saved, 'utf8'), /^state Instance1 of widgets/);
            assert.equal(readFileSync(saved, 'utf8'), first.instance.text);
            const edit = new vscode.WorkspaceEdit();
            edit.insert(file, new vscode.Position(2, 0), '// changed\n');
            assert.ok(await vscode.workspace.applyEdit(edit));
            await eventually(() => api.get(uri)?.status === 'stale', 5000, 'the stale exploration notification');
            assert.equal(api.get(uri).canSave, false);
            await eventually(() => preview.getText().includes('Run Explore States again'), 5000, 'the stale text preview');
            const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab => tab.input?.uri?.toString() === uri);
            await vscode.window.tabGroups.close(tab);
            await eventually(() => events.at(-1)?.status === 'closed', 5000, 'the closed exploration notification');
            assert.equal(api.get(uri), undefined);
        } finally {
            listen.dispose();
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
            await vscode.commands.executeCommand('workbench.action.files.revert');
            for (const name of [file.fsPath, saved, rules]) rmSync(name, { force: true });
        }
    });

    it('lets a state-diagram consumer cancel the shared exploration', async function () {
        if (process.env.TONTO_Z3_WASM === '0') this.skip();
        const api = (await extension().activate()).stateExploration, file = vscode.Uri.file(path.join(workspace, 'canceled.tonto'));
        writeFileSync(file.fsPath, 'ontology canceled\nkind Widget\n');
        const events = [], listen = api.onDidChange(event => {
            events.push(event);
            if (event.status === 'searching') api.cancel(event.previewUri);
        });
        try {
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
            await exploreWith('Bundled Z3');
            assert.deepEqual(events.map(event => event.status), ['searching', 'canceled']);
            assert.equal(api.get(events[0].previewUri).instance, undefined);
        } finally {
            listen.dispose();
            rmSync(file.fsPath, { force: true });
        }
    });

    describe('names that the ontology shares with axioms and states', () => {
        const files = {
            'fleet.tonto': 'ontology fleet\nkind Bicycle { serial: string }\nkind Rider { age: number [0..1] }\nrelation Rider [*] -- rides -- [*] (bicycles) Bicycle\n',
            'inventory.axioms': 'axioms inventory of fleet\ncontext Bicycle { invariant: unique serial }\ninvariant named: all bike in Bicycle.instances | some bike.serial\n',
            'Monday.state': 'state Monday of fleet {\n    individual Blue instanceOf Bicycle { serial = "A37" }\n}\n'
        };
        const uriOf = name => vscode.Uri.file(path.join(workspace, name));
        const at = (name, word) => {
            const lines = files[name].split('\n'), line = lines.findIndex(l => l.includes(word));
            return [uriOf(name), new vscode.Position(line, lines[line].indexOf(word) + 1)];
        };
        const places = found => found.map(({ uri, range }) => `${path.basename(uri.fsPath)}:${range.start.line}:${range.start.character}`).sort();
        const editsOf = edit => Object.fromEntries(edit.entries().map(([uri, edits]) => [path.basename(uri.fsPath), edits.length]).sort());
        const reverted = async name => {
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uriOf(name)), { preview: false });
            await vscode.commands.executeCommand('workbench.action.files.revert');
        };
        const usesOfSerial = ['Monday.state:1:41', 'inventory.axioms:1:36', 'inventory.axioms:2:59'];

        before(async () => {
            for (const [name, text] of Object.entries(files)) writeFileSync(uriOf(name).fsPath, text);
            // The other files stay closed, so that they are read from the disk.
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uriOf('fleet.tonto')), { preview: false });
            await eventually(async () => (await vscode.commands.executeCommand('vscode.executeReferenceProvider', ...at('fleet.tonto', 'serial'))).length >= 3,
                15000, 'the references to the attribute');
        });

        after(async () => {
            for (const name of Object.keys(files)) {
                await reverted(name);
                rmSync(uriOf(name).fsPath);
            }
        });

        it('finds the references from each of the formats', async () => {
            for (const [name, word] of [['fleet.tonto', 'serial'], ['inventory.axioms', 'serial'], ['Monday.state', 'serial']]) {
                const found = places(await vscode.commands.executeCommand('vscode.executeReferenceProvider', ...at(name, word)));
                assert.deepEqual(found.filter(p => !p.startsWith('fleet')), usesOfSerial, name);
                assert.equal(new Set(found).size, found.length, name);
            }
        });

        it('renames a declaration and its uses together', async () => {
            const expected = { 'Monday.state': 1, 'fleet.tonto': 1, 'inventory.axioms': 2 };
            for (const name of Object.keys(files)) {
                // The ontology comes first, while the others are closed. This command itself needs an open file.
                await vscode.workspace.openTextDocument(uriOf(name));
                assert.deepEqual(editsOf(await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', ...at(name, 'serial'), 'frameNumber')), expected, name);
            }
            // Nothing in the axioms and states names the association.
            assert.deepEqual(editsOf(await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', ...at('fleet.tonto', 'rides'), 'uses')), { 'fleet.tonto': 1 });
            assert.deepEqual(editsOf(await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', ...at('inventory.axioms', 'bike '), 'b')), { 'inventory.axioms': 2 });
        });

        it('applies a rename to every file', async () => {
            const edit = await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', ...at('fleet.tonto', 'Bicycle'), 'Bike');
            assert.equal(await vscode.workspace.applyEdit(edit), true);
            for (const [name, text] of Object.entries(files)) {
                assert.equal((await vscode.workspace.openTextDocument(uriOf(name))).getText(), text.replaceAll('Bicycle', 'Bike'), name);
            }
            // The hint about "some bike.serial" gives the new name once the files have been checked again.
            const found = () => ['inventory.axioms', 'Monday.state'].flatMap(n => vscode.languages.getDiagnostics(uriOf(n)));
            await eventually(() => found().some(d => d.message.includes('Bike.serial')) && !found().some(d => d.severity === vscode.DiagnosticSeverity.Error),
                15000, 'no error after the rename');
        });

        it('refuses a rename that would change a meaning, and says why', async () => {
            await assert.rejects(vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', ...at('inventory.axioms', 'instances'), 'x'), /built in/);
            await assert.rejects(vscode.commands.executeCommand('vscode.prepareRename', ...at('inventory.axioms', 'instances')));
        });

        it('formats axioms and states, and leaves a syntax error alone', async () => {
            const uri = uriOf('layout.axioms');
            writeFileSync(uri.fsPath, 'axioms layout of fleet\ncontext Bicycle{\n  invariant:unique  serial }\n');
            const doc = await vscode.workspace.openTextDocument(uri);
            const edits = await vscode.commands.executeCommand('vscode.executeFormatDocumentProvider', uri, { tabSize: 4, insertSpaces: true });
            const edit = new vscode.WorkspaceEdit();
            edit.set(uri, edits);
            await vscode.workspace.applyEdit(edit);
            assert.equal(doc.getText(), 'axioms layout of fleet\ncontext Bicycle {\n    invariant: unique serial }\n');
            const damage = new vscode.WorkspaceEdit();
            damage.insert(uri, new vscode.Position(0, 0), '  } ');
            await vscode.workspace.applyEdit(damage);
            assert.ok(!(await vscode.commands.executeCommand('vscode.executeFormatDocumentProvider', uri, { tabSize: 4, insertSpaces: true }))?.length);
            await vscode.window.showTextDocument(doc);
            await vscode.commands.executeCommand('workbench.action.files.revert');
            rmSync(uri.fsPath);
        });

        it('repairs an axiom, or the ontology that it needs, and offers what fits first', async () => {
            // An earlier test has renamed a class in the open files, and saved none of them.
            for (const name of Object.keys(files)) await reverted(name);
            const uri = uriOf('repairs.axioms');
            writeFileSync(uri.fsPath, ['axioms repairs of fleet', 'context Bicycle { invariant numbered: unique seriel }', 'invarient ridden: some Rider.instances',
                'invariant safe: all r: Rider | r.age > 6', 'invariant known: all b: Bicycle | b.serial != ""', ''].join('\n'));
            const doc = await vscode.workspace.openTextDocument(uri);
            await vscode.window.showTextDocument(doc, { preview: false });
            const found = code => vscode.languages.getDiagnostics(uri).filter(d => codeOf(d) === code);
            const actions = async (range, kind) => (await vscode.commands.executeCommand('vscode.executeCodeActionProvider', uri, range, kind)) ?? [];
            const everywhere = () => new vscode.Range(0, 0, doc.lineCount, 0);
            await eventually(() => found('syntax-error').length && found('navigation-end-unresolved').length, 15000, 'the errors of the axioms');

            // A name is the modeler's, and only the keyword leaves nothing to choose.
            const all = await actions(everywhere(), 'source.fixAll.tonto');
            assert.equal(all.length, 1, all.map(a => a.title).join(' | '));
            assert.equal(await vscode.workspace.applyEdit(all[0].edit), true);
            assert.ok(doc.getText().includes('invariant ridden') && doc.getText().includes('seriel'));
            await eventually(() => !found('syntax-error').length && found('navigation-end-unresolved').length, 15000, 'the repaired keyword');

            const [misspelled] = found('navigation-end-unresolved');
            const near = (await actions(misspelled.range, 'quickfix')).find(a => a.title.includes('"serial"'));
            assert.ok(near, 'the name that was meant');
            await vscode.workspace.applyEdit(near.edit);
            await eventually(() => found('operand-may-be-absent').length, 15000, 'the optional value');

            // The attribute is made mandatory where it is declared.
            const [optional] = found('operand-may-be-absent');
            const titles = await actions(optional.range, 'quickfix');
            const declared = titles.find(a => a.title === 'Make Rider.age mandatory');
            assert.ok(declared, titles.map(a => a.title).join(' | '));
            assert.deepEqual(editsOf(declared.edit), { 'fleet.tonto': 1 });
            await vscode.workspace.applyEdit(declared.edit);
            await eventually(() => !vscode.languages.getDiagnostics(uri).length, 15000, 'no error after the repairs');

            const last = doc.getText().split('\n')[4], at = new vscode.Position(4, last.indexOf('serial'));
            const { items } = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', uri, at);
            const serial = items.find(i => i.label === 'serial'), types = items.find(i => i.label === 'types');
            assert.equal(serial?.kind, vscode.CompletionItemKind.Field);
            assert.ok(types && serial.sortText < types.sortText, `${serial.sortText} before ${types?.sortText}`);
            for (const name of ['fleet.tonto', 'repairs.axioms']) await reverted(name);
            rmSync(uri.fsPath);
        });
    });

    describe('setting up Codex and Claude', () => {
        before(async () => {
            await vscode.commands.executeCommand('tonto.addAgentInstructions');
            await eventually(() => existsSync(path.join(workspace, '.claude', 'settings.json')), 30_000, 'the agent setup');
        });

        it('writes the instructions and both agents\' configuration', () => {
            assert.match(readFileSync(path.join(workspace, 'AGENTS.md'), 'utf8'), /<!-- tonto-model-instructions -->/);
            assert.equal(readFileSync(path.join(workspace, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
            assert.match(readFileSync(path.join(workspace, '.codex', 'config.toml'), 'utf8'), /tonto/);
            const mcp = JSON.parse(readFileSync(path.join(workspace, '.mcp.json'), 'utf8'));
            assert.ok(mcp.mcpServers['tonto-vscode']);
        });

        it('configures an MCP server that starts and lists the tools', async function () {
            const server = JSON.parse(readFileSync(path.join(workspace, '.mcp.json'), 'utf8')).mcpServers['tonto-vscode'];
            const child = spawn(expand(server.command), server.args.map(expand),
                { cwd: workspace, env: { ...process.env, ...server.env } });
            try {
                const replies = new Map();
                let buffer = '';
                child.stdout.on('data', chunk => {
                    buffer += chunk;
                    let newline;
                    while ((newline = buffer.indexOf('\n')) >= 0) {
                        const line = buffer.slice(0, newline);
                        buffer = buffer.slice(newline + 1);
                        try { const message = JSON.parse(line); if (message.id) replies.set(message.id, message); } catch { /* Not ours. */ }
                    }
                });
                const send = message => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
                send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {},
                    clientInfo: { name: 'tonto-integration-test', version: '0' } } });
                await eventually(() => replies.get(1), 30_000, 'the MCP server to initialize');
                send({ method: 'notifications/initialized' });
                send({ id: 2, method: 'tools/list' });
                const listed = await eventually(() => replies.get(2), 30_000, 'the MCP tool list');
                const names = listed.result.tools.map(tool => tool.name);
                const declared = extension().packageJSON.contributes.languageModelTools.map(tool => tool.name);
                assert.deepEqual([...names].sort(), [...declared].sort());
            } finally {
                child.kill();
            }
        });

        it('installs a Claude Code hook that runs and blocks a broken edit', async function () {
            if (process.platform === 'win32') this.skip();
            const settings = JSON.parse(readFileSync(path.join(workspace, '.claude', 'settings.json'), 'utf8'));
            const entry = settings.hooks.PostToolUse.find(one => one.hooks.some(hook => hook.command.includes('tonto-hook')));
            assert.equal(entry.matcher, 'Edit|MultiEdit|Write');
            const broken = path.join(workspace, 'broken.tonto');
            writeFileSync(broken, 'ontology broken\n\nkind A specializes Missing\n');
            const event = { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: broken }, cwd: workspace };
            const { code, stdout, stderr } = await runShell(entry.hooks[0].command, JSON.stringify(event),
                { CLAUDE_PROJECT_DIR: workspace });
            assert.equal(code, 0, stderr);
            const answer = JSON.parse(stdout);
            assert.equal(answer.decision, 'block');
            assert.match(answer.reason, /broken\.tonto has \d+ errors? after this edit/);
        });

        it('and running it again changes nothing', async () => {
            const before = ['AGENTS.md', '.mcp.json', '.claude/settings.json', '.codex/config.toml']
                .map(file => readFileSync(path.join(workspace, file), 'utf8'));
            await vscode.commands.executeCommand('tonto.addAgentInstructions');
            const after = ['AGENTS.md', '.mcp.json', '.claude/settings.json', '.codex/config.toml']
                .map(file => readFileSync(path.join(workspace, file), 'utf8'));
            assert.deepEqual(after, before);
        });
    });
});
