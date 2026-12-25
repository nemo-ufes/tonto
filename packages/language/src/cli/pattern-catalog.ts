import { EmptyFileSystem, URI } from 'langium';
import { checkStandaloneDocuments } from '../standalone-check.js';
import { createTontoServices } from '../tonto-module.js';
import { AXIOM_PATTERNS, axiomPatternFiles, type AxiomPattern } from './axiom-patterns.js';
import { catalog, type Pattern } from './patterns.js';

/** A pattern for axioms, whose example is all of its files. */
export interface CheckedAxiomPattern extends AxiomPattern, Pick<Pattern, 'example' | 'diagnostics'> {}

/**
 * Checks every pattern for axioms as `tonto check` would, which evaluates both
 * of its states. A state that says it breaks an invariant and does not is an
 * error, like one that breaks another.
 */
export async function axiomCatalog(): Promise<CheckedAxiomPattern[]> {
    const { shared } = createTontoServices(EmptyFileSystem), found: CheckedAxiomPattern[] = [];
    // The datatypes of the attributes are built in.
    await shared.workspace.WorkspaceManager.initializeWorkspace([]);
    for (const pattern of AXIOM_PATTERNS) {
        const root = `file:///patterns/${pattern.name}`, texts = new Map(axiomPatternFiles(pattern).map(({ file, text }) => [`${root}/${file}`, text]));
        const [[source, model], [axioms], ...states] = [...texts], ontology = /^ontology (\w+)/.exec(model)![1];
        const document = shared.workspace.LangiumDocumentFactory.fromString(model, URI.parse(source));
        shared.workspace.LangiumDocuments.addDocument(document);
        await shared.workspace.DocumentBuilder.build([document], { validation: true });
        const selections = { roots: [root], problems: [], selected: [{ root, ontology, files: [axioms], at: { source, line: 1, column: 1 } }] };
        const { findings } = await checkStandaloneDocuments(shared, [axioms, ...states.map(([state]) => state)], selections, one => texts.get(one)!);
        found.push({
            ...pattern, example: axiomPatternFiles(pattern).map(({ file, text }) => `// ${file}\n${text}`).join('\n\n'),
            diagnostics: [...document.diagnostics ?? [], ...findings].map(({ code, message }) => `${code ?? 'no code'}: ${String(message).split('\n')[0]}`)
        });
        await shared.workspace.DocumentBuilder.update([], [document.uri]);
    }
    return found;
}

/** Every pattern, those for models before those for axioms. */
export async function patternCatalog(): Promise<(Pattern | CheckedAxiomPattern)[]> {
    return [...await catalog(), ...await axiomCatalog()];
}
