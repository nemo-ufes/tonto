/**
 * Writes generated/reference.json: everything on the site that tonto-language
 * already knows, read from it rather than transcribed.
 *
 * The language guide, the rule catalog, the pattern catalog and the tables the
 * checks consult are each printed by the CLI from the code that enforces them.
 * The first version of this site copied such lists into its pages, and they
 * went stale the next time the grammar changed. Here they are rebuilt with the
 * site, so a renamed rule or a new stereotype reaches the pages by rebuilding.
 *
 * Requires a built tonto-language (`npm run build` at the repository root).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'generated', 'reference.json');

let language;
try {
    language = {
        guide: (await import('tonto-language/guide')).guide,
        rules: (await import('tonto-language/rules')).catalog,
        patterns: (await import('tonto-language/pattern-catalog')).patternCatalog,
        tables: (await import('tonto-language/tables')).tablesJson,
    };
} catch (error) {
    console.error('tonto-language is not built. Run "npm run build" at the repository root first.');
    console.error(String(error?.message ?? error));
    process.exit(1);
}

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkRehype).use(rehypeStringify);

/** Markdown to HTML, for prose the catalogs carry in backticks and asterisks. */
async function html(text) {
    return String(await markdown.process(text ?? ''));
}

/** A one-paragraph string to inline HTML: the same, without the <p>. */
async function inline(text) {
    return (await html(text)).trim().replace(/^<p>([\s\S]*)<\/p>$/, '$1');
}

/**
 * The guide is written for a terminal: four-space blocks are models, and
 * two-space runs are aligned listings. Markdown would read the first as code
 * with no language and fold the second into the paragraph above, so both are
 * fenced before it is converted -- the first as tonto, the second as text.
 */
function fenceGuide(text) {
    const lines = text.split('\n');
    const result = [];
    for (let index = 0; index < lines.length;) {
        const indent = /^( {4}| {2})(?! )/.exec(lines[index]);
        if (!indent || lines[index].trim() === '') {
            result.push(lines[index++]);
            continue;
        }
        const width = indent[1].length;
        const block = [];
        while (index < lines.length
            && (lines[index].startsWith(' '.repeat(width)) || (width === 4 && lines[index].trim() === '' && lines[index + 1]?.startsWith('    ')))) {
            block.push(lines[index++].slice(width));
        }
        // A list item continued on the next line is indented by two as well.
        if (width === 2 && /^[-*\d]/.test(result.findLast(line => line.trim() !== '') ?? '') && result.at(-1)?.trim() !== '') {
            result.push(...block.map(line => `  ${line}`));
            continue;
        }
        if (result.at(-1)?.trim() !== '') result.push('');
        result.push(width === 4 ? '```tonto' : '```text', ...block, '```', '');
    }
    return result.join('\n');
}

/** "## Heading" lines, for the page's table of contents. */
function headings(text) {
    return [...text.matchAll(/^(#{2,3})\s+(.+)$/gm)].map(match => ({ level: match[1].length, title: match[2] }));
}

const guideText = language.guide().replace(/^# .*\n+/, '');
const tables = await language.tables();
const rules = await language.rules();
const patterns = await language.patterns();
// The package exports no ./package.json; its entry is out/index.js, one level below.
const entry = createRequire(import.meta.url).resolve('tonto-language');
const version = JSON.parse(await readFile(join(dirname(entry), '..', 'package.json'), 'utf8')).version;

const reference = {
    version,
    keywords: {
        stereotypes: Object.keys(tables.classStereotypes),
        relations: tables.relationStereotypes,
        properties: tables.propertyStereotypes.names,
    },
    guide: { html: await html(fenceGuide(guideText)), headings: headings(guideText) },
    tables: {
        natures: tables.natures,
        classStereotypes: tables.classStereotypes,
        relationStereotypes: tables.relationStereotypes,
        parthoodStereotypes: tables.parthoodStereotypes,
        renamed: tables.renamed,
        retired: await Promise.all(Object.entries(tables.retired).map(async ([name, reading]) => ({ name, html: await inline(reading) }))),
    },
    rules: await Promise.all(rules.map(async rule => ({
        code: rule.code,
        group: rule.group,
        rationale: await inline(rule.rationale),
        example: rule.example,
        severity: rule.severity ?? 'error',
        message: rule.message ?? '',
        fixes: rule.fixes,
        batchSafe: rule.batchSafe,
    }))),
    patterns: await Promise.all(patterns.map(async pattern => ({
        name: pattern.name,
        group: pattern.group,
        title: pattern.title,
        intent: await inline(pattern.intent),
        note: await html(pattern.note),
        source: await inline(pattern.source),
        example: pattern.example,
        diagnostics: pattern.diagnostics,
    }))),
};

const broken = reference.patterns.filter(pattern => pattern.diagnostics.length > 0);
if (broken.length > 0) {
    console.error(`Patterns that do not validate: ${broken.map(pattern => pattern.name).join(', ')}`);
    process.exit(1);
}

await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(reference, null, 1));
console.log(`reference: tonto-language ${version}, ${rules.length} rules, ${patterns.length} patterns`);
