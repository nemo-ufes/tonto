/**
 * The parts of the site that tonto-language prints: the guide, the rules, the
 * patterns and the stereotype tables. Pages embed these instead of copying
 * what they show, so the site says what the version it was built with says.
 */
import { highlightBlocks, highlightHtml } from "@/lib/highlight"
import { reference } from "@/lib/reference"
import { slugify } from "@/lib/docs"
import fs from "node:fs"
import path from "node:path"

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const name = key(item)
    groups.set(name, [...(groups.get(name) ?? []), item])
  }
  return [...groups.entries()]
}

function Model({ source }: { source: string }) {
  return (
    <pre>
      <code className="language-tonto" dangerouslySetInnerHTML={{ __html: highlightHtml(source.replace(/\n$/, "")) }} />
    </pre>
  )
}

/** Adds ids to the guide's headings, so the table of contents reaches them. */
function withHeadingIds(html: string) {
  return html.replace(/<h([23])>([\s\S]*?)<\/h\1>/g, (_, level: string, title: string) =>
    `<h${level} id="${slugify(title.replace(/<[^>]+>/g, ""))}">${title}</h${level}>`)
}

export function LanguageGuide() {
  return <div dangerouslySetInnerHTML={{ __html: withHeadingIds(highlightBlocks(reference.guide.html)) }} />
}

export function Version() {
  return <code>{reference.version}</code>
}

export function RuleCount() {
  return <>{reference.rules.length}</>
}

export function PatternCount() {
  return <>{reference.patterns.length}</>
}

export function RuleCatalog() {
  return (
    <>
      {groupBy(reference.rules, (rule) => rule.group).map(([group, rules]) => (
        <section key={group}>
          <h2 id={slugify(group)}>{group}</h2>
          {rules.map((rule) => (
            <div key={rule.code} id={rule.code} className="reference-entry">
              <h3 className="reference-title">
                <code>{rule.code}</code>
                <span className={`severity severity-${rule.severity}`}>{rule.severity}</span>
              </h3>
              <p dangerouslySetInnerHTML={{ __html: rule.rationale }} />
              <details>
                <summary>Smallest model that trips it</summary>
                <Model source={rule.example} />
                {rule.message && (
                  <p>
                    <strong>Reports:</strong> {rule.message}
                  </p>
                )}
                {rule.fixes.length > 0 && (
                  <p>
                    <strong>{rule.batchSafe ? "Repair applied by --fix:" : "Repairs offered, applied only when chosen:"}</strong>{" "}
                    {rule.fixes.join("; ")}
                  </p>
                )}
              </details>
            </div>
          ))}
        </section>
      ))}
    </>
  )
}

/** The advisory rules, with the rationale each is entered with. */
export function AntiPatternTable() {
  return (
    <table>
      <thead>
        <tr>
          <th>Code</th>
          <th>What it suspects</th>
        </tr>
      </thead>
      <tbody>
        {reference.rules
          .filter((rule) => rule.group === "Anti-patterns")
          .map((rule) => (
            <tr key={rule.code}>
              <td>
                <a href={`../rules/#${rule.code}`}>
                  <code>{rule.code}</code>
                </a>
              </td>
              <td dangerouslySetInnerHTML={{ __html: rule.rationale }} />
            </tr>
          ))}
      </tbody>
    </table>
  )
}

export function PatternCatalog() {
  return (
    <>
      {groupBy(reference.patterns, (pattern) => pattern.group).map(([group, patterns]) => (
        <section key={group}>
          <h2 id={slugify(group)}>{group}</h2>
          {patterns.map((pattern) => (
            <div key={pattern.name} id={pattern.name} className="reference-entry">
              <h3 className="reference-title">
                {pattern.title} <code>{pattern.name}</code>
              </h3>
              <p dangerouslySetInnerHTML={{ __html: pattern.intent }} />
              <Model source={pattern.example} />
              <div dangerouslySetInnerHTML={{ __html: pattern.note }} />
              <p className="reference-source">
                Source: <span dangerouslySetInnerHTML={{ __html: pattern.source }} />
              </p>
            </div>
          ))}
        </section>
      ))}
    </>
  )
}

const SORTALITY: Record<string, string> = {
  "ultimate-sortal": "Ultimate sortal",
  "base-sortal": "Base sortal",
  "non-sortal": "Non-sortal",
  none: "—",
}

export function StereotypeTable() {
  const rows = Object.entries(reference.tables.classStereotypes)
  return (
    <table>
      <thead>
        <tr>
          <th>Stereotype</th>
          <th>Sortality</th>
          <th>Rigidity</th>
          <th>Natures it may classify</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, entry]) => (
          <tr key={name}>
            <td>
              <code>{name}</code>
            </td>
            <td>{SORTALITY[entry.sortality] ?? entry.sortality}</td>
            <td>{entry.rigidity === "none" ? "—" : entry.rigidity}</td>
            <td>{entry.natures ? entry.natures.join(", ") : "whatever its \"of\" clause says"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function RelationStereotypeList() {
  return (
    <p>
      {reference.tables.relationStereotypes.map((name, index) => (
        <span key={name}>
          {index > 0 && " · "}
          <code>@{name}</code>
        </span>
      ))}
    </p>
  )
}

export function RenamedStereotypes() {
  return (
    <table>
      <thead>
        <tr>
          <th>Legacy spelling</th>
          <th>Write now</th>
        </tr>
      </thead>
      <tbody>
        {Object.entries(reference.tables.renamed).map(([before, after]) => (
          <tr key={before}>
            <td>
              <code>@{before}</code>
            </td>
            <td>
              <code>@{after}</code>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function RetiredStereotypes() {
  return (
    <table>
      <thead>
        <tr>
          <th>Legacy spelling</th>
          <th>What to write instead</th>
        </tr>
      </thead>
      <tbody>
        {reference.tables.retired.map((entry) => (
          <tr key={entry.name}>
            <td>
              <code>@{entry.name}</code>
            </td>
            <td dangerouslySetInnerHTML={{ __html: entry.html }} />
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * A file of an example workspace under examples/, shown as it is on disk, so
 * the page and the model it describes are one text. The workspace is
 * validated as a whole by scripts/check-examples.mjs.
 */
export function ModelFile({ path: file }: { path: string }) {
  const source = fs.readFileSync(path.join(process.cwd(), "examples", file), "utf8")
  const href = `https://github.com/nemo-ufes/tonto/blob/main/packages/documentation/examples/${file}`
  return (
    <figure className="model-file">
      <figcaption>
        <a href={href}>{file}</a>
      </figcaption>
      <Model source={source} />
    </figure>
  )
}
