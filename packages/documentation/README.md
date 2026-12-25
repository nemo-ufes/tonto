# tonto documentation

The tonto documentation site: a static Next.js export of the MDX pages in
`content/`, beside reference pages generated from `tonto-language`.

## Build

From the repository root, after the language is built:

```sh
npm run build        # tonto-language, the MCP server and the extension
npm run docs:dev     # http://localhost:3000, rebuilding on change
npm run docs:build   # the static site in packages/documentation/out
```

`docs:build` runs four steps, and stops at the first that fails:

1. `scripts/reference.mjs` writes `generated/reference.json` from
   `tonto-language`: the guide, the rule catalog, the pattern catalog, and the
   tables the checks read. Pages embed these with `<LanguageGuide />`,
   `<RuleCatalog />`, `<PatternCatalog />`, `<StereotypeTable />`,
   `<RenamedStereotypes />` and the rest of `components/reference.tsx`, so
   what the language knows is never copied into a page.
2. `scripts/check-examples.mjs` validates every tonto block of every page
   with the language's own checks, and evaluates the states.
3. `next build` exports the site to `out/`.
4. `scripts/check-links.mjs` checks every internal link and anchor in `out/`.

Set `NEXT_PUBLIC_BASE_PATH` (for example `/tonto`) when the site is served
below a path, as on GitHub Pages.

## Publication

`.github/workflows/documentation.yml` runs only when the documentation or
the language changes. On a pull request it builds and checks the site; on a
push to `main`, or on demand from the Actions tab, it also deploys it to
GitHub Pages. The repository's Pages source must be **GitHub Actions**
(Settings, Pages).

A change to the site alone skips `ci.yml` and the gUFO conformance check,
so the build here also runs the vocabulary test on the pages.

## Writing a page

Add an `.mdx` file under `content/` and list its slug in `docs.json`. Its
frontmatter gives `title`, `description` and a sidebar `icon`.

A ```` ```tonto ```` block must validate with nothing reported. Words after
`tonto` change that:

| Fence | Meaning |
| --- | --- |
| ```` ```tonto ```` | Reports nothing at all. |
| ```` ```tonto warns ```` | No error; its warnings or hints are the point. |
| ```` ```tonto invalid ```` | Reports an error: what not to write, or legacy syntax. |
| ```` ```tonto fragment ```` | Not checked: a piece of a declaration. |
| ```` ```tonto group=x ```` | Joined, in order, with the page's other `group=x` blocks. |
| ```` ```tonto group=x file=a.tonto ```` | One file of a multi-file example. |
| ```` ```axioms group=x ````, ```` ```state group=x ```` | Axioms and states of the group's ontology. Each state is evaluated, and must be valid unless it is marked `invalid`. One that says what it expects is not marked, since its expectations have to be met. |
| ```` ```json group=x file=tonto.json ```` | The settings of the group's workspace, including import mappings. |
| ```` ```text group=x evaluates=a.state ```` | What an evaluation gives: a query and its result, or an error, on each line. |

A block without an `ontology` or `package` header is checked as the body of
a one-file ontology.

## Example ontologies

Each folder under `examples/` is a whole workspace, such as the packaged
university ontology. Pages show its files with
`<ModelFile path="university/people.tonto" />`, so a page and the model it
describes are one text, and `scripts/check-examples.mjs` requires each
workspace to validate with nothing reported at all.

Its `views/` folder holds Tonto Visualizer views: `people.tontoview` is the
default view of `people.tonto`, `people.taxonomy.tontoview` a named one. The
SVGs under `public/images/examples/` are drawn from them by
[`tonto-view`](https://github.com/nemo-ufes/tonto-visualizer), which is not a
dependency of this repository, so redraw them by hand after an example
changes:

```sh
npm install --global @nemo-ufes/tonto-visualizer-cli
npm run diagrams --workspace=tonto-documentation
```

Write in US English, in the language of the domain, and with the vocabulary
of `docs/ontology-publication.md`; `packages/language/test/vocabulary.test.ts`
checks the pages too.
