/**
 * Checks every internal link of the built site in out/: the page exists, and
 * so does the heading or entry a #fragment names. A renamed rule code or a
 * reworded heading breaks a link silently otherwise.
 *
 *   node scripts/check-links.mjs        (after next build)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');
const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

function pages(folder) {
    return readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
        ? pages(join(folder, entry.name))
        : entry.name.endsWith('.html') ? [join(folder, entry.name)] : []);
}

if (!existsSync(out)) {
    console.error('out/ is missing: run "next build" first.');
    process.exit(1);
}

const files = pages(out);
const ids = new Map(files.map(file => [file, new Set([...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map(match => match[1]))]));
const broken = [];

for (const file of files) {
    for (const [, href] of readFileSync(file, 'utf8').matchAll(/href="([^"]+)"/g)) {
        if (/^(https?:|mailto:)/.test(href) || href.startsWith(`${base}/_next`) || href === '#') continue;
        const [path, fragment] = href.split('#');
        let target = file;
        if (path !== '') {
            const local = path.startsWith('/') ? join(out, path.slice(base.length)) : join(dirname(file), path);
            if (/\.\w+$/.test(local)) {
                if (!existsSync(local)) broken.push(`${file.slice(out.length)}: ${href}`);
                continue;
            }
            target = join(local, 'index.html');
        }
        if (!existsSync(target)) broken.push(`${file.slice(out.length)}: ${href}`);
        else if (fragment && !ids.get(target)?.has(decodeURIComponent(fragment))) broken.push(`${file.slice(out.length)}: ${href} (no such anchor)`);
    }
}

if (broken.length > 0) {
    console.error(broken.join('\n'));
    console.error(`\n${broken.length} broken links.`);
    process.exit(1);
}
console.log(`links: ${files.length} pages, none broken`);
