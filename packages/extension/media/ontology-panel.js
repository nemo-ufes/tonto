// The Ontology view's page. It renders the outline the extension sends and
// posts back what was clicked; the extension decides what a click may do.
// Model text is only ever set as text, never parsed as HTML.
(function () {
    const vscode = acquireVsCodeApi();
    const root = document.getElementById('root');
    /** Which ontology is shown, and which sections are open, across reloads of the view. */
    const state = Object.assign({ selected: undefined, open: { stereotypes: false, packages: true, details: false } }, vscode.getState());
    let outline = { workspace: true, ontologies: [] };

    const save = () => vscode.setState(state);
    const post = message => vscode.postMessage(message);

    /** `el('div', { class: 'x', onclick }, child, 'text')` */
    function el(tag, attributes, ...children) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(attributes ?? {})) {
            if (value === undefined || value === false) continue;
            if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
            else if (key === 'class') node.className = value;
            else node.setAttribute(key, value === true ? '' : String(value));
        }
        for (const child of children.flat()) {
            if (child === undefined || child === null || child === false) continue;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        }
        return node;
    }

    const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
    const command = (id, ...args) => () => post({ type: 'command', command: id, args });

    /** Stereotype families, each with one color, so the bar reads at a glance. */
    const FAMILY = {
        kind: 'sortal', subkind: 'sortal', collective: 'sortal', quantity: 'sortal',
        role: 'role', historicalRole: 'role', roleMixin: 'role', historicalRoleMixin: 'role',
        phase: 'phase', phaseMixin: 'phase',
        category: 'mixin', mixin: 'mixin',
        relator: 'relator',
        quality: 'aspect', intrinsicMode: 'aspect', extrinsicMode: 'aspect', mode: 'aspect',
        event: 'perdurant', process: 'perdurant', situation: 'perdurant',
        type: 'high-order', class: 'high-order', abstractum: 'high-order'
    };

    function empty() {
        root.replaceChildren(el('section', { class: 'empty' },
            el('p', {}, outline.workspace ? 'No tonto ontology in this workspace yet.' : 'Open a folder of tonto models, or start a new one.'),
            el('button', { class: 'primary', onclick: command('tonto.newOntology') }, 'New Ontology…'),
            outline.workspace ? undefined : el('button', { class: 'secondary', onclick: command('workbench.action.files.openFolder') }, 'Open Folder…'),
            el('button', { class: 'link', onclick: command('tonto.getStarted') }, 'Get started with tonto')
        ));
    }

    function picker(ontologies, current) {
        if (ontologies.length < 2) return undefined;
        const select = el('select', {
            class: 'picker', 'aria-label': 'Ontology',
            onchange: event => { state.selected = event.target.value; save(); render(); }
        }, ontologies.map(ontology => el('option', { value: ontology.name, selected: ontology.name === current.name },
            ontology.errors ? `${ontology.name} — ${plural(ontology.errors, 'error')}` : ontology.name)));
        return select;
    }

    function health(ontology) {
        if (ontology.errors) {
            return el('button', { class: 'chip error', onclick: command('workbench.actions.view.problems'), title: 'Show Problems' },
                '✕ ', plural(ontology.errors, 'error'), ontology.warnings ? ` · ${plural(ontology.warnings, 'warning')}` : '');
        }
        if (ontology.warnings) {
            return el('button', { class: 'chip warning', onclick: command('workbench.actions.view.problems'), title: 'Show Problems' },
                '⚠ ', plural(ontology.warnings, 'warning'));
        }
        return el('span', { class: 'chip ok' }, '✓ No problems');
    }

    function stat(value, label, onclick, title) {
        const tag = onclick ? 'button' : 'div';
        return el(tag, { class: `stat${onclick ? ' clickable' : ''}`, onclick, title },
            el('span', { class: 'value' }, value), el('span', { class: 'label' }, label));
    }

    /** A collapsible section whose open state survives a re-render. */
    function section(key, title, count, ...body) {
        const details = el('details', { class: 'section', open: state.open[key] },
            el('summary', {}, el('span', {}, title), count === undefined ? undefined : el('span', { class: 'count' }, count)),
            el('div', { class: 'body' }, ...body));
        details.addEventListener('toggle', () => { state.open[key] = details.open; save(); });
        return details;
    }

    function stereotypes(own) {
        const counts = new Map();
        for (const cls of own) counts.set(cls.stereotype, (counts.get(cls.stereotype) ?? 0) + 1);
        const sorted = [...counts].sort((one, two) => two[1] - one[1] || one[0].localeCompare(two[0]));
        if (!sorted.length) return undefined;
        const bar = el('div', { class: 'bar', role: 'img', 'aria-label': sorted.map(([name, n]) => `${name} ${n}`).join(', ') },
            sorted.map(([name, n]) => el('span', { class: `segment f-${FAMILY[name] ?? 'other'}`, title: `${name}: ${n}` })));
        // Widths go through the CSSOM: the page's CSP admits no inline style attribute.
        [...bar.children].forEach((segment, index) => { segment.style.flexGrow = String(sorted[index][1]); });
        return section('stereotypes', 'Stereotypes', counts.size,
            bar,
            el('div', { class: 'chips' }, sorted.map(([name, n]) =>
                el('span', { class: 'tag' }, el('i', { class: `dot f-${FAMILY[name] ?? 'other'}` }), name, el('b', {}, n))))
        );
    }

    function packages(ontology) {
        if (!ontology.packages.length) return undefined;
        return section('packages', 'Packages', ontology.packages.length,
            el('ul', { class: 'list' }, ontology.packages.map(pkg => el('li', {},
                el('button', { class: 'row', title: pkg.path, onclick: () => post({ type: 'open', uri: pkg.uri }) },
                    el('span', { class: 'name' }, pkg.name), el('span', { class: 'path' }, pkg.path))))));
    }

    function details(ontology) {
        const { counts } = ontology;
        const rows = [];
        const row = (label, value, extra) => rows.push(el('div', { class: 'field' },
            el('dt', {}, label), el('dd', {}, value, extra)));
        row('Namespace', ontology.namespace
            ? el('code', { title: ontology.namespace }, ontology.namespace)
            : el('span', { class: 'muted', title: 'Write "/// @namespace <IRI>" above the ontology header.' }, 'not declared'),
        ontology.namespace ? el('button', { class: 'icon', title: 'Copy namespace', 'aria-label': 'Copy namespace',
            onclick: () => post({ type: 'copy', text: ontology.namespace }) }, '⎘') : undefined);
        if (ontology.license) row('License', ontology.license);
        if (ontology.creators.length) row(ontology.creators.length === 1 ? 'Creator' : 'Creators', ontology.creators.join(', '));
        row('File', el('button', { class: 'link', onclick: () => post({ type: 'open', uri: ontology.uri }) }, ontology.path));
        if (counts.datatypes || counts.enumerations) {
            row('Value types', [counts.datatypes ? plural(counts.datatypes, 'datatype') : undefined,
                counts.enumerations ? plural(counts.enumerations, 'enumeration') : undefined].filter(Boolean).join(', '));
        }
        row('Form', ontology.oneFile ? 'one-file ontology' : `ontology file and ${plural(ontology.packages.length, 'package')}`);
        if (ontology.imports.length) row('Imports', el('span', { class: 'chips' }, ontology.imports.map(name => el('span', { class: 'tag' }, name))));
        return section('details', 'Details', undefined, el('dl', {}, rows));
    }

    function render() {
        const ontologies = outline.ontologies;
        if (!ontologies.length) return empty();
        const ontology = ontologies.find(one => one.name === state.selected) ?? ontologies[0];
        const own = ontology.classes.filter(cls => cls.id.startsWith(`${ontology.name}::`));
        const { counts } = ontology;
        const description = ontology.description?.split(/\n\s*\n/)[0];

        root.replaceChildren(...[
            picker(ontologies, ontology),
            el('header', { class: 'head' },
                el('div', { class: 'title' },
                    el('h1', { title: ontology.name }, ontology.name),
                    ontology.version ? el('span', { class: 'badge', title: 'Version' }, `v${ontology.version}`) : undefined),
                health(ontology)),
            description ? el('p', { class: 'description', title: ontology.description }, description) : undefined,
            el('div', { class: 'stats' },
                stat(counts.classes, counts.classes === 1 ? 'class' : 'classes', command('tonto.taxonomy.focus'), 'Show the taxonomy'),
                stat(counts.relations, counts.relations === 1 ? 'relation' : 'relations'),
                stat(counts.gensets, counts.gensets === 1 ? 'genset' : 'gensets', undefined, 'Generalization sets')),
            stereotypes(own),
            packages(ontology),
            details(ontology)
        ].filter(Boolean));
    }

    window.addEventListener('message', event => {
        if (event.data?.type !== 'outline') return;
        outline = event.data;
        render();
    });
    post({ type: 'ready' });
})();
