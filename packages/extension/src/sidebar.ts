import * as path from 'node:path';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { OutlineClass, OutlineOntology } from 'tonto-language';

/*
 * The tonto side bar: the workspace's ontologies, their taxonomies, and the
 * extension's commands by what they are for. The first two are read from the
 * language server's `tonto/outline`, which reads the same `specializes` the
 * validator does, so the tree never shows a lineage the checks do not see.
 */

type Client = () => LanguageClient | undefined;

/** The outline the server last reported, shared by the two views that read it. */
class Outline {
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChange = this.changed.event;
    ontologies: OutlineOntology[] = [];

    constructor(private readonly client: Client) {}

    /** Asks the server again; answers with what the views now show. */
    async refresh(): Promise<OutlineOntology[]> {
        const client = this.client();
        if (!client?.isRunning()) return this.ontologies;
        try {
            this.ontologies = await client.sendRequest<OutlineOntology[]>('tonto/outline');
        } catch {
            // The server is starting or rebuilding; the next diagnostics bring another refresh.
            return this.ontologies;
        }
        void vscode.commands.executeCommand('setContext', 'tonto.noOntology', this.ontologies.length === 0);
        this.changed.fire();
        return this.ontologies;
    }

    dispose(): void {
        this.changed.dispose();
    }
}

/** Opens a document, at a range when one is known. */
const OPEN = 'tonto.sidebar.open';

function openCommand(uri: string, range?: { start: { line: number; character: number }; end: { line: number; character: number } }): vscode.Command {
    return { command: OPEN, title: 'Open', arguments: [uri, range] };
}

function displayPath(uri: string): string {
    const parsed = vscode.Uri.parse(uri);
    return vscode.workspace.asRelativePath(parsed, vscode.workspace.workspaceFolders !== undefined && vscode.workspace.workspaceFolders.length > 1);
}

function plural(count: number, one: string, many = `${one}s`): string {
    return `${count} ${count === 1 ? one : many}`;
}

// --- Ontology ------------------------------------------------------------

class InfoItem extends vscode.TreeItem {
    constructor(label: string, options: {
        description?: string; icon?: string; color?: string; tooltip?: string | vscode.MarkdownString;
        command?: vscode.Command; children?: InfoItem[]; expanded?: boolean; contextValue?: string; resourceUri?: vscode.Uri;
    } = {}) {
        super(label, options.children?.length
            ? options.expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None);
        this.description = options.description;
        this.tooltip = options.tooltip;
        this.command = options.command;
        this.contextValue = options.contextValue;
        this.resourceUri = options.resourceUri;
        if (options.icon) this.iconPath = new vscode.ThemeIcon(options.icon, options.color ? new vscode.ThemeColor(options.color) : undefined);
        this.children = options.children ?? [];
    }
    readonly children: InfoItem[];
}

function ontologyItem(ontology: OutlineOntology, expanded: boolean): InfoItem {
    const health = ontology.errors
        ? new InfoItem(plural(ontology.errors, 'error'), { icon: 'error', color: 'problemsErrorIcon.foreground',
            description: ontology.warnings ? plural(ontology.warnings, 'warning') : undefined,
            command: { command: 'workbench.actions.view.problems', title: 'Show Problems' } })
        : ontology.warnings
            ? new InfoItem(plural(ontology.warnings, 'warning'), { icon: 'warning', color: 'problemsWarningIcon.foreground',
                command: { command: 'workbench.actions.view.problems', title: 'Show Problems' } })
            : new InfoItem('No problems', { icon: 'pass', color: 'testing.iconPassed' });

    const details: InfoItem[] = [
        new InfoItem('Ontology file', { icon: 'file-code', description: displayPath(ontology.uri), command: openCommand(ontology.uri),
            resourceUri: vscode.Uri.parse(ontology.uri) }),
        health
    ];
    if (ontology.description) {
        details.push(new InfoItem('Description', { icon: 'note', description: ontology.description.split('\n')[0],
            tooltip: new vscode.MarkdownString(ontology.description) }));
    }
    if (ontology.namespace) details.push(new InfoItem('Namespace', { icon: 'globe', description: ontology.namespace, tooltip: ontology.namespace }));
    else details.push(new InfoItem('Namespace', { icon: 'globe', description: 'not declared',
        tooltip: 'Write "/// @namespace <IRI>" above the ontology header to publish it under that namespace.' }));
    if (ontology.version) details.push(new InfoItem('Version', { icon: 'tag', description: ontology.version }));
    if (ontology.license) details.push(new InfoItem('License', { icon: 'law', description: ontology.license, tooltip: ontology.license }));
    if (ontology.creators.length) {
        details.push(new InfoItem(ontology.creators.length === 1 ? 'Creator' : 'Creators', { icon: 'person', description: ontology.creators.join(', ') }));
    }
    details.push(new InfoItem('Form', { icon: 'files', description: ontology.oneFile ? 'one-file ontology' : `ontology file with ${plural(ontology.packages.length, 'package')}` }));

    if (ontology.packages.length) {
        details.push(new InfoItem('Packages', { icon: 'package', description: String(ontology.packages.length),
            children: ontology.packages.map(pkg => new InfoItem(pkg.name, { icon: 'package', description: displayPath(pkg.uri),
                command: openCommand(pkg.uri), resourceUri: vscode.Uri.parse(pkg.uri) })) }));
    }
    if (ontology.imports.length) {
        details.push(new InfoItem('Imports', { icon: 'references', description: String(ontology.imports.length),
            children: ontology.imports.map(name => new InfoItem(name, { icon: 'symbol-namespace' })) }));
    }
    const { counts } = ontology;
    details.push(new InfoItem('Contents', { icon: 'symbol-structure', expanded: true,
        description: plural(counts.classes, 'class', 'classes'),
        children: [
            new InfoItem('Classes', { icon: 'symbol-class', color: 'symbolIcon.classForeground', description: String(counts.classes),
                command: { command: 'tonto.taxonomy.focus', title: 'Show Taxonomy' } }),
            new InfoItem('Relations', { icon: 'git-compare', description: String(counts.relations) }),
            new InfoItem('Generalization sets', { icon: 'type-hierarchy-sub', description: String(counts.gensets) }),
            new InfoItem('Datatypes', { icon: 'symbol-struct', description: String(counts.datatypes) }),
            new InfoItem('Enumerations', { icon: 'symbol-enum', color: 'symbolIcon.enumeratorForeground', description: String(counts.enumerations) })
        ] }));

    return new InfoItem(ontology.name, {
        icon: 'symbol-namespace', color: ontology.errors ? 'problemsErrorIcon.foreground' : 'symbolIcon.namespaceForeground',
        description: ontology.errors ? plural(ontology.errors, 'error') : ontology.version ? `v${ontology.version}` : undefined,
        tooltip: new vscode.MarkdownString(`**${ontology.name}**\n\n${ontology.description ?? ''}`.trim()),
        contextValue: 'tonto.ontology', expanded, children: details
    });
}

class OntologyView implements vscode.TreeDataProvider<InfoItem> {
    readonly onDidChangeTreeData: vscode.Event<void>;
    constructor(private readonly outline: Outline) {
        this.onDidChangeTreeData = outline.onDidChange;
    }
    getTreeItem(item: InfoItem): vscode.TreeItem { return item; }
    getChildren(item?: InfoItem): InfoItem[] {
        if (item) return item.children;
        const ontologies = this.outline.ontologies;
        return ontologies.map(ontology => ontologyItem(ontology, ontologies.length === 1));
    }
}

// --- Taxonomy ------------------------------------------------------------

/** Each stereotype's icon, grouped by what kind of type it is. */
function stereotypeIcon(stereotype: string): vscode.ThemeIcon {
    const icon = (id: string, color: string): vscode.ThemeIcon => new vscode.ThemeIcon(id, new vscode.ThemeColor(color));
    switch (stereotype) {
        case 'kind': case 'collective': case 'quantity':
            return icon('symbol-class', 'symbolIcon.classForeground');
        case 'subkind':
            return icon('symbol-class', 'symbolIcon.structForeground');
        case 'role': case 'historicalRole':
            return icon('person', 'symbolIcon.variableForeground');
        case 'roleMixin': case 'historicalRoleMixin':
            return icon('organization', 'symbolIcon.variableForeground');
        case 'phase': case 'phaseMixin':
            return icon('pulse', 'symbolIcon.eventForeground');
        case 'category': case 'mixin':
            return icon('symbol-interface', 'symbolIcon.interfaceForeground');
        case 'relator':
            return icon('link', 'symbolIcon.functionForeground');
        case 'quality': case 'intrinsicMode': case 'extrinsicMode': case 'mode':
            return icon('symbol-property', 'symbolIcon.propertyForeground');
        case 'event': case 'process':
            return icon('symbol-event', 'symbolIcon.eventForeground');
        case 'situation':
            return icon('symbol-constant', 'symbolIcon.constantForeground');
        case 'type': case 'class':
            return icon('symbol-misc', 'symbolIcon.typeParameterForeground');
        default:
            return icon('symbol-constant', 'symbolIcon.constantForeground');
    }
}

type TaxonomyNode =
    | { kind: 'ontology'; ontology: OutlineOntology }
    | { kind: 'class'; ontology: OutlineOntology; cls: OutlineClass; external: boolean; ancestors: ReadonlySet<string> };

class TaxonomyView implements vscode.TreeDataProvider<TaxonomyNode> {
    readonly onDidChangeTreeData: vscode.Event<void>;
    /** Per ontology: each class's specializations, read off what each specializes. */
    private index = new Map<string, { byId: Map<string, OutlineClass>; children: Map<string, OutlineClass[]>; own: Set<string> }>();

    constructor(private readonly outline: Outline) {
        this.onDidChangeTreeData = outline.onDidChange;
        outline.onDidChange(() => { this.index.clear(); });
    }

    private indexOf(ontology: OutlineOntology) {
        let entry = this.index.get(ontology.name);
        if (!entry) {
            const own = new Set(ontology.classes.filter(cls => isOwn(ontology, cls)).map(cls => cls.id));
            const byId = new Map(ontology.classes.map(cls => [cls.id, cls]));
            const children = new Map<string, OutlineClass[]>();
            for (const cls of ontology.classes) for (const parent of cls.specializes) {
                if (!byId.has(parent)) continue;
                children.set(parent, [...children.get(parent) ?? [], cls]);
            }
            for (const list of children.values()) list.sort(byName);
            entry = { byId, children, own };
            this.index.set(ontology.name, entry);
        }
        return entry;
    }

    private roots(ontology: OutlineOntology): TaxonomyNode[] {
        const { byId, own } = this.indexOf(ontology);
        return ontology.classes
            .filter(cls => !cls.specializes.some(parent => byId.has(parent)))
            .sort((one, two) => Number(own.has(two.id)) - Number(own.has(one.id)) || byName(one, two))
            .map(cls => ({ kind: 'class', ontology, cls, external: !own.has(cls.id), ancestors: new Set() }));
    }

    getChildren(node?: TaxonomyNode): TaxonomyNode[] {
        const ontologies = this.outline.ontologies;
        if (!node) {
            return ontologies.length === 1 ? this.roots(ontologies[0]!) : ontologies.map(ontology => ({ kind: 'ontology', ontology }));
        }
        if (node.kind === 'ontology') return this.roots(node.ontology);
        const { children, own } = this.indexOf(node.ontology);
        // A cycle is an error the validator reports; the tree stops at it rather than recursing.
        if (node.ancestors.has(node.cls.id)) return [];
        const ancestors = new Set([...node.ancestors, node.cls.id]);
        return (children.get(node.cls.id) ?? []).map(cls => ({ kind: 'class', ontology: node.ontology, cls, external: !own.has(cls.id), ancestors }));
    }

    getTreeItem(node: TaxonomyNode): vscode.TreeItem {
        if (node.kind === 'ontology') {
            const item = new vscode.TreeItem(node.ontology.name, vscode.TreeItemCollapsibleState.Expanded);
            item.iconPath = new vscode.ThemeIcon('symbol-namespace', new vscode.ThemeColor('symbolIcon.namespaceForeground'));
            item.description = plural(node.ontology.counts.classes, 'class', 'classes');
            return item;
        }
        const { cls, ontology } = node;
        const { children, byId } = this.indexOf(ontology);
        const cyclic = node.ancestors.has(cls.id);
        const hasChildren = !cyclic && (children.get(cls.id)?.length ?? 0) > 0;
        const item = new vscode.TreeItem(cls.name, hasChildren
            ? node.ancestors.size === 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None);
        item.id = `${ontology.name}/${[...node.ancestors, cls.id].join('/')}`;
        item.iconPath = stereotypeIcon(cls.stereotype);
        const parents = cls.specializes.length;
        item.description = [
            cls.stereotype,
            node.external ? `from ${cls.id.split('::')[0]}` : undefined,
            parents > 1 ? `↑${parents}` : undefined,
            cyclic ? 'cycle' : undefined
        ].filter(Boolean).join(' · ');
        const tooltip = new vscode.MarkdownString();
        tooltip.appendMarkdown(`**${cls.name}** · \`${cls.stereotype}\``);
        if (cls.package) tooltip.appendMarkdown(` in package \`${cls.package}\``);
        if (cls.summary) tooltip.appendMarkdown(`\n\n${cls.summary}`);
        if (cls.natures.length) tooltip.appendMarkdown(`\n\nof ${cls.natures.join(', ')}`);
        if (parents) {
            tooltip.appendMarkdown(`\n\nspecializes ${cls.specializes.map(id => byId.get(id)?.name ?? id.split('::').at(-1)).join(', ')}`);
        }
        item.tooltip = tooltip;
        item.contextValue = 'tonto.class';
        if (cls.uri) item.command = openCommand(cls.uri, cls.range);
        return item;
    }

    getParent(): undefined { return undefined; }
}

function byName(one: OutlineClass, two: OutlineClass): number {
    return one.name.localeCompare(two.name);
}

/** Whether a class is the ontology's own, rather than an imported parent of one. */
function isOwn(ontology: OutlineOntology, cls: OutlineClass): boolean {
    return cls.id.startsWith(`${ontology.name}::`);
}

// --- Commands ------------------------------------------------------------

interface CommandEntry { title: string; command: string; icon: string; args?: unknown[]; tooltip?: string }
interface CommandGroup { title: string; icon: string; entries: CommandEntry[] }

/**
 * The extension's commands by what they are for. Each is a command declared
 * in package.json; the side bar adds no command of its own here, only a
 * place to find the others.
 */
const COMMAND_GROUPS: CommandGroup[] = [
    { title: 'Create', icon: 'add', entries: [
        { title: 'New Ontology...', command: 'tonto.newOntology', icon: 'new-file' },
        { title: 'New Package...', command: 'tonto.newPackage', icon: 'new-folder' },
        { title: 'Insert Modeling Pattern...', command: 'tonto.insertPattern', icon: 'symbol-snippet',
            tooltip: 'Insert one of the modeling patterns into the active tonto file' }
    ] },
    { title: 'Learn', icon: 'mortar-board', entries: [
        { title: 'Get Started', command: 'tonto.getStarted', icon: 'rocket' },
        { title: 'Open Language Guide', command: 'tonto.openGuide', icon: 'book' }
    ] },
    { title: 'Validate', icon: 'checklist', entries: [
        { title: 'Show Problems', command: 'workbench.actions.view.problems', icon: 'warning' },
        { title: 'Toggle Anti-Pattern Checks', command: 'tonto.sidebar.toggleAntiPatterns', icon: 'eye',
            tooltip: 'Report the OntoUML anti-patterns (BinOver, RelOver, RepRel, ...) as advisory diagnostics' }
    ] },
    { title: 'Dependencies', icon: 'references', entries: [
        { title: 'Fetch Ontology Dependencies', command: 'tonto.fetchOntologies', icon: 'cloud-download',
            tooltip: 'Retrieve the ontologies the active file imports by location' },
        { title: 'Refresh Ontology Dependencies', command: 'tonto.refreshOntologies', icon: 'sync' }
    ] },
    { title: 'Export', icon: 'export', entries: [
        { title: 'Export to gUFO...', command: 'tonto.exportGufo', icon: 'file-symlink-file' },
        { title: 'Export to gUFO with Snapshot Layer...', command: 'tonto.exportGufoSnapshot', icon: 'history' }
    ] },
    { title: 'Agents', icon: 'hubot', entries: [
        { title: 'Set Up Codex and Claude in Workspace', command: 'tonto.addAgentInstructions', icon: 'sparkle' },
        { title: 'Open Chat', command: 'workbench.action.chat.open', icon: 'comment-discussion' }
    ] },
    { title: 'Settings', icon: 'settings-gear', entries: [
        { title: 'Open tonto Settings', command: 'workbench.action.openSettings', icon: 'gear', args: ['@ext:nemo-ufes.tonto-vscode'] }
    ] }
];

type CommandNode = { group: CommandGroup } | { entry: CommandEntry };

class CommandsView implements vscode.TreeDataProvider<CommandNode> {
    getChildren(node?: CommandNode): CommandNode[] {
        if (!node) return COMMAND_GROUPS.map(group => ({ group }));
        return 'group' in node ? node.group.entries.map(entry => ({ entry })) : [];
    }

    getTreeItem(node: CommandNode): vscode.TreeItem {
        if ('group' in node) {
            const item = new vscode.TreeItem(node.group.title, vscode.TreeItemCollapsibleState.Expanded);
            item.iconPath = new vscode.ThemeIcon(node.group.icon);
            item.contextValue = 'tonto.commandGroup';
            return item;
        }
        const { entry } = node;
        const item = new vscode.TreeItem(entry.title, vscode.TreeItemCollapsibleState.None);
        item.iconPath = new vscode.ThemeIcon(entry.icon);
        item.tooltip = entry.tooltip ?? entry.title;
        item.command = { command: entry.command, title: entry.title, arguments: entry.args };
        item.contextValue = 'tonto.command';
        return item;
    }
}

// --- Registration --------------------------------------------------------

export function registerSidebar(context: vscode.ExtensionContext, client: Client, started: Promise<void>): void {
    const outline = new Outline(client);
    const taxonomy = new TaxonomyView(outline);
    const taxonomyView = vscode.window.createTreeView('tonto.taxonomy', { treeDataProvider: taxonomy, showCollapseAll: true });
    context.subscriptions.push(
        outline,
        vscode.window.createTreeView('tonto.ontology', { treeDataProvider: new OntologyView(outline), showCollapseAll: true }),
        taxonomyView,
        vscode.window.createTreeView('tonto.commands', { treeDataProvider: new CommandsView() }),
        vscode.commands.registerCommand('tonto.sidebar.refresh', () => outline.refresh()),
        vscode.commands.registerCommand(OPEN, async (uri: string, range?: vscode.Range) => {
            const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(uri));
            const selection = range && new vscode.Range(range.start.line, range.start.character, range.end.line, range.end.character);
            await vscode.window.showTextDocument(document, { selection, preview: true });
        }),
        vscode.commands.registerCommand('tonto.sidebar.toggleAntiPatterns', async () => {
            const configuration = vscode.workspace.getConfiguration('tonto');
            const next = !(configuration.get<boolean>('antiPatterns') ?? false);
            await configuration.update('antiPatterns', next, vscode.ConfigurationTarget.Workspace);
            void vscode.window.showInformationMessage(`tonto anti-pattern checks are now ${next ? 'on' : 'off'}.`);
        })
    );

    // The server publishes diagnostics when it finishes a build, which is
    // exactly when the outline has something new to say.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (): void => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { timer = undefined; void outline.refresh(); }, 400);
    };
    context.subscriptions.push(
        vscode.languages.onDidChangeDiagnostics(event => {
            if (event.uris.some(uri => path.extname(uri.path) === '.tonto')) schedule();
        }),
        { dispose: () => { if (timer) clearTimeout(timer); } }
    );
    void started.then(() => outline.refresh(), () => undefined);
}
