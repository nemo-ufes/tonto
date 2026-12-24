/**
 * The extension as an editor runs it: activated by a workspace with a model,
 * talking to its language server, offering its tools to VS Code's agents, and
 * setting up Codex and Claude so that what it writes actually runs. Each of
 * these was checked only by reading until now; none of them can be reached
 * from the language package's tests.
 */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { existsSync, readFileSync, unlinkSync, writeFileSync } = require('node:fs');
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

    it('checks standalone files, navigates to the live ontology and evaluates only selected axioms', async () => {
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
        assert.ok(hovers.some(h => h.contents.some(c => c.value?.includes('kind Person'))));
        const choices = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', axioms, pos);
        assert.ok(choices.items.some(item => item.label === 'Person'));
        await vscode.window.showTextDocument(docs[1]);
        assert.equal(await vscode.commands.executeCommand('tonto.evaluateState'), true);
        const config = vscode.workspace.getConfiguration('tonto', state);
        await config.update('axioms', { hiring: ['staff.axioms'] }, vscode.ConfigurationTarget.WorkspaceFolder);
        assert.equal(await vscode.commands.executeCommand('tonto.evaluateState'), false);
        await eventually(() => has('invariant-violated'), 15000, 'state violation at the selected axiom');
        const draft = vscode.Uri.file(path.join(workspace, 'draft.axioms'));
        writeFileSync(draft.fsPath, 'axioms draft of elsewhere\n');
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
        await vscode.commands.executeCommand('workbench.action.files.revert');
        await config.update('axioms', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
        await vscode.window.showTextDocument(docs[0]);
        await vscode.commands.executeCommand('workbench.action.files.revert');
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
