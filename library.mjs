import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync,
  statSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"

const instructions = "magpie-instructions"
const header = "---\nname: " + instructions + "\nalways: true\n---\n\n"
const linkType = process.platform === "win32" ? "junction" : "dir"
const stat = path => statSync(path, { throwIfNoEntry: false })
const entry = path => lstatSync(path, { throwIfNoEntry: false })

function read(path) {
  try {
    return readFileSync(path, "utf8")
  } catch (error) {
    if (error.code !== "ENOENT") throw error
    return null
  }
}

// Only write generated files in Magpie's private directory, never in a skill's source.
function publish(path, text) {
  if (entry(path)?.isSymbolicLink()) throw new Error("Unexpected link")
  if (read(path) === text) return
  const tmp = path + "." + randomUUID()
  writeFileSync(tmp, text, { flag: "wx", mode: 0o600 })
  try {
    renameSync(tmp, path)
  } finally {
    if (entry(tmp)) unlinkSync(tmp)
  }
}

function directory(path) {
  if (!entry(path)) mkdirSync(path, { mode: 0o700 })
  if (!entry(path)?.isDirectory()) throw new Error("Expected a plain directory")
}

function workspace(database) {
  if (!stat(database)) return
  const db = new Database(database, { readonly: true })
  try {
    if (!db.query("PRAGMA table_info(Config)").get()) return
    const row = db.query("SELECT value_str FROM Config WHERE name='writablePath'").get()
    const root = row?.value_str || dirname(database)
    if (isAbsolute(root) && stat(root)?.isDirectory()) return resolve(root)
  } finally {
    db.close()
  }
}

// A router's SKILL.md points at absolute host paths. Dora's read_file accepts
// @agent-skill/user paths instead. Keep the router and its lazy loading intact.
function routerIndex(text, source, name) {
  const prefix = source.replaceAll("\\", "/") + "/.skills/"
  return text.replace(/`([^`\r\n]+)`/g, (match, path) => {
    const normalized = path.replaceAll("\\", "/")
    return normalized.startsWith(prefix)
      ? "`@agent-skill/user/" + name + "/.skills/" + normalized.slice(prefix.length) + "`"
      : match
  })
}

function linked(path, target) {
  return entry(path)?.isSymbolicLink() && readlinkSync(path) === target
}

function collect(base) {
  const skills = join(base, "skills")
  const generated = join(base, "generated")
  const targets = new Map()
  function generate(name, text, nested) {
    const folder = join(generated, name)
    directory(generated)
    directory(folder)
    if (nested && !linked(join(folder, ".skills"), nested)) {
      symlinkSync(nested, join(folder, ".skills"), linkType)
    }
    publish(join(folder, "SKILL.md"), text)
    targets.set(name, folder)
  }

  const body = read(join(base, "AGENTS.md"))?.match(
    /^<!-- magpie:begin[^\r\n]*-->\r?\n([\s\S]*?)^<!-- magpie:end -->/m
  )?.[1].trim()
  if (body) generate(instructions, header + body + "\n")
  if (stat(skills)?.isDirectory()) {
    for (const name of readdirSync(skills)) {
      if (name.startsWith(".") || targets.has(name)) continue
      const source = join(skills, name)
      if (!stat(source)?.isDirectory() || !stat(join(source, "SKILL.md"))?.isFile()) continue
      const nested = join(source, ".skills")
      if (stat(nested)?.isDirectory()) {
        const text = readFileSync(join(source, "SKILL.md"), "utf8")
        const index = routerIndex(text, source, name)
        if (index !== text) {
          generate(name, index, nested)
          continue
        }
      }
      targets.set(name, source)
    }
  }
  if (entry(generated)?.isDirectory()) {
    for (const name of readdirSync(generated)) {
      const folder = join(generated, name)
      if (targets.get(name) === folder || !entry(folder)?.isDirectory()) continue
      const file = join(folder, "SKILL.md")
      const nested = join(folder, ".skills")
      const router = linked(nested, join(skills, name, ".skills"))
      if (entry(file)?.isFile() && (router || (name === instructions && read(file)?.startsWith(header)))) {
        unlinkSync(file)
      }
      if (router) unlinkSync(nested)
    }
  }
  return targets
}

function applyLinks(root, base, targets) {
  const agent = join(root, ".agent")
  const skills = join(agent, "skills")
  if (!targets.size && !entry(skills)) return 0
  directory(agent)
  directory(skills)
  // Compare the immediate link, not realpath: Magpie itself can link a skill,
  // and its destination may already have disappeared when access is revoked.
  for (const name of readdirSync(skills)) {
    const path = join(skills, name)
    if (!entry(path)?.isSymbolicLink()) continue
    const target = readlinkSync(path)
    if (target === targets.get(name)) continue
    if (target === join(base, "skills", name) || target === join(base, "generated", name)) {
      unlinkSync(path)
    }
  }
  let conflicts = 0
  for (const [name, target] of targets) {
    const path = join(skills, name)
    if (linked(path, target)) continue
    if (entry(path)) conflicts++
    else symlinkSync(target, path, linkType)
  }
  return conflicts
}

export function syncLibrary({ control, database }) {
  const base = dirname(control)
  const previous = join(base, "linked-root")
  const oldRoot = read(previous)
  const targets = collect(base)
  if (!targets.size && !oldRoot) return
  const root = targets.size ? workspace(database) : null
  if (targets.size && !root) return "Dora SSR: waiting for the Dora workspace."
  if (oldRoot && oldRoot !== root) {
    if (!isAbsolute(oldRoot)) throw new Error("Invalid previous workspace")
    applyLinks(oldRoot, base, new Map())
    unlinkSync(previous)
  }
  if (!root) return
  if (oldRoot !== root) publish(previous, root)
  if (applyLinks(root, base, targets)) return "Dora SSR: kept existing skills with conflicting names."
}
