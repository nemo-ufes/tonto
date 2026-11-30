import fs from "node:fs"
import path from "node:path"

/** What scripts/reference.mjs writes, read from tonto-language. */
export type Reference = {
  version: string
  keywords: { stereotypes: string[]; relations: string[]; properties: string[] }
  guide: { html: string; headings: { level: number; title: string }[] }
  tables: {
    natures: string[]
    classStereotypes: Record<string, { sortality: string; rigidity: string; natures: string[] | null; specializes: string[] }>
    relationStereotypes: string[]
    parthoodStereotypes: string[]
    renamed: Record<string, string>
    retired: { name: string; html: string }[]
  }
  rules: {
    code: string
    group: string
    rationale: string
    example: string
    severity: string
    message: string
    fixes: string[]
    batchSafe: boolean
  }[]
  patterns: {
    name: string
    group: string
    title: string
    intent: string
    note: string
    source: string
    example: string
    diagnostics: string[]
  }[]
}

function load(): Reference {
  const file = path.join(process.cwd(), "generated", "reference.json")
  if (!fs.existsSync(file)) {
    throw new Error('generated/reference.json is missing: run "npm run reference" in packages/documentation.')
  }
  return JSON.parse(fs.readFileSync(file, "utf8")) as Reference
}

export const reference = load()
