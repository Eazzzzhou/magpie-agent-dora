import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
  symlinkSync, unlinkSync, writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { syncLibrary } from "./library.mjs"
import { initializeDora } from "./scripts/fixture.mjs"

const text = path => readFileSync(path, "utf8")
const profile = name => "---\nname: " + name + "\ndescription: Local test\n---\n"
const link = (from, to) => symlinkSync(from, to, process.platform === "win32" ? "junction" : "dir")

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "magpie-dora-library-"))
  const base = join(root, "magpie-dora")
  const control = join(base, "connection.json")
  const database = join(root, "dora.db")
  const source = join(base, "skills")
  const instructions = join(base, "AGENTS.md")
  mkdirSync(source, { recursive: true })
  function use(path) {
    const db = new Database(database)
    try {
      if (!db.query("PRAGMA table_info(Config)").get()) initializeDora(db)
      db.query("INSERT OR REPLACE INTO Config(name,value_str) VALUES ('writablePath',?)").run(path)
    } finally {
      db.close()
    }
    return join(path || root, ".agent", "skills")
  }
  function skill(name) {
    const dir = join(source, name)
    mkdirSync(dir)
    writeFileSync(join(dir, "SKILL.md"), profile(name))
    return dir
  }
  return { root, base, instructions, source, skill, use, sync: () => syncLibrary({ control, database }) }
}

test("waits for Dora, follows writablePath changes, and removes dangling links only", () => {
  const { root, skill, use, sync } = fixture()
  expect(sync()).toBeUndefined()
  const src = skill("sample")
  expect(sync()).toContain("waiting")
  expect(existsSync(join(root, "dora.db"))).toBe(false)
  const original = join(use(""), "sample")
  sync()
  expect(text(join(original, "SKILL.md"))).toBe(profile("sample"))
  const next = join(root, "项目 文件")
  const dest = join(use(next), "sample")
  expect(sync()).toContain("waiting")
  expect(existsSync(next)).toBe(false)
  mkdirSync(next)
  sync()
  sync()
  expect(existsSync(original)).toBe(false)
  writeFileSync(join(src, "extra.md"), "Reference")
  expect(text(join(dest, "extra.md"))).toBe("Reference")
  renameSync(src, join(root, "removed"))
  sync()
  expect(lstatSync(dest, { throwIfNoEntry: false })).toBeUndefined()
  expect(text(join(root, "removed", "SKILL.md"))).toBe(profile("sample"))
})

test("only marked instructions become an always-on skill and revocation removes the copy", () => {
  const { root, base, instructions, use, sync } = fixture()
  const file = join(use(root), "magpie-instructions", "SKILL.md")
  const marked = body => "User\r\n<!-- magpie:begin · from Library -->\r\n" + body + "\r\n<!-- magpie:end -->\r\nOther"
  writeFileSync(instructions, marked("中文\nSecond line"))
  sync()
  expect(text(file)).toBe("---\nname: magpie-instructions\nalways: true\n---\n\n中文\nSecond line\n")
  writeFileSync(instructions, marked("Updated"))
  sync()
  expect(text(file)).toEndWith("Updated\n")
  writeFileSync(instructions, "User")
  sync()
  expect(existsSync(file)).toBe(false)
  expect(existsSync(join(base, "generated", "magpie-instructions", "SKILL.md"))).toBe(false)
  expect(text(instructions)).toBe("User")
})

test("custom router paths work through Dora read_file, including linked libraries", () => {
  const { root, source, use, sync } = fixture()
  const name = "my-index"
  const dir = join(root, "shared")
  const src = join(source, name)
  const nested = join(dir, ".skills", "sample")
  mkdirSync(nested, { recursive: true })
  link(dir, src)
  writeFileSync(join(nested, "SKILL.md"), profile("sample"))
  const ref = join(src, ".skills", "sample", "SKILL.md")
  const index = profile(name) + "SKILL.md: `" + ref + "`"
  writeFileSync(join(dir, "SKILL.md"), index)
  const dest = join(use(root), name)
  sync()
  expect(text(join(dest, "SKILL.md"))).toContain("`@agent-skill/user/my-index/.skills/sample/SKILL.md`")
  expect(text(join(dest, ".skills", "sample", "SKILL.md"))).toBe(profile("sample"))
  expect(text(join(dir, "SKILL.md"))).toBe(index)
  unlinkSync(src)
  sync()
  expect(existsSync(dest)).toBe(false)
  expect(text(join(nested, "SKILL.md"))).toBe(profile("sample"))
})

test("keeps conflicting native skills, foreign links and user replacements on removal", () => {
  const { root, skill, use, sync } = fixture()
  const dir = use(root)
  const mine = join(dir, "mine")
  mkdirSync(mine, { recursive: true })
  writeFileSync(join(mine, "SKILL.md"), "Mine")
  link(mine, join(dir, "other"))
  const sources = ["mine", "other", "replaced"].map(skill)
  expect(sync()).toContain("conflicting")
  unlinkSync(join(dir, "replaced"))
  link(mine, join(dir, "replaced"))
  for (const src of sources) unlinkSync(join(src, "SKILL.md"))
  sync()
  for (const name of ["mine", "other", "replaced"]) expect(text(join(dir, name, "SKILL.md"))).toBe("Mine")
})

test("a redirected .agent directory cannot redirect writes", () => {
  const { root, skill, use, sync } = fixture()
  use(root)
  const other = join(root, "unrelated")
  mkdirSync(other)
  link(other, join(root, ".agent"))
  skill("sample")
  expect(sync).toThrow()
  expect(existsSync(join(other, "skills"))).toBe(false)
})
