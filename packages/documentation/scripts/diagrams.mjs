/**
 * Draws the diagrams of the example ontologies with tonto-view, the command
 * of Tonto Visualizer, into public/images/examples/<example>/.
 *
 * Every saved view in an example's views/ folder is drawn: views/people.tontoview
 * is the default view of people.tonto, and views/people.taxonomy.tontoview a
 * named one. An ontology file with a bundles list is also drawn on its own,
 * as the package diagram.
 *
 * tonto-view is a separate project and not a dependency of this repository,
 * so the pictures are kept in the repository and this is run by hand after
 * an example changes:
 *
 *   npm install --global @nemo-ufes/tonto-visualizer-cli
 *   npm run diagrams --workspace=tonto-documentation
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const examples = join(root, 'examples');

function draw(cwd, args) {
    try {
        return execFileSync('tonto-view', [...args, '--svg'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    } catch (error) {
        if (error.code === 'ENOENT') {
            console.error('tonto-view is not installed: npm install --global @nemo-ufes/tonto-visualizer-cli');
            process.exit(1);
        }
        throw error;
    }
}

for (const example of readdirSync(examples, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
    const folder = join(examples, example.name);
    const out = join(root, 'public', 'images', 'examples', example.name);
    mkdirSync(out, { recursive: true });
    const written = [];

    for (const file of readdirSync(folder).filter(name => name.endsWith('.tonto'))) {
        if (/^\s*ontology\s+\S+\s+bundles\b/m.test(readFileSync(join(folder, file), 'utf8'))) {
            writeFileSync(join(out, 'packages.svg'), draw(folder, [file]));
            written.push('packages.svg');
        }
    }

    const views = join(folder, 'views');
    for (const view of existsSync(views) ? readdirSync(views).filter(name => name.endsWith('.tontoview')) : []) {
        const model = `${view.split('.')[0]}.tonto`;
        const name = view.replace(/\.tontoview$/, '.svg');
        writeFileSync(join(out, name), draw(folder, [model, '--view', join('views', view)]));
        written.push(name);
    }
    console.log(`${example.name}: ${written.sort().join(', ')}`);
}
