import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { statSync } from "node:fs"

const waiting = { status: "waiting", conflicts: 0 }
const schema = {
  id: "INTEGER", name: "TEXT", url: "TEXT", model: "TEXT", api_key: "TEXT",
  context_window: "INTEGER", temperature: "REAL", max_tokens: "INTEGER",
  reasoning_effort: "TEXT", custom_options: "TEXT", active: "INTEGER",
  created_at: "INTEGER", updated_at: "INTEGER",
}

function checkSchema(db) {
  const cols = db.query("PRAGMA table_xinfo(LLMConfig)").all()
  if (!cols.length) return false
  const valid = Object.entries(schema).every(([name, type]) =>
    cols.some(col => col.name === name && col.type === type && col.pk === Number(name === "id")))
  // Dora accepts this one legacy field and may discard tables with unknown fields.
  if (!valid || cols.some(col => col.hidden || (!Object.hasOwn(schema, col.name) &&
      !(col.name === "supports_function_calling" && col.type === "INTEGER")))) {
    throw new Error("Unsupported Dora LLMConfig schema")
  }
  // Dora's first migration resets max_tokens on every row, including imported ones.
  if (!db.query("PRAGMA table_info(Config)").get()) return false
  const versions = db.query(`SELECT name FROM Config
    WHERE name IN ('agentLLMConfigVersion', 'agentLLMConfigNamesVersion') AND value_num >= 1`).all()
  return versions.length === 2
}

function fingerprint(row) {
  return createHash("sha256").update(JSON.stringify(row)).digest("hex")
}

function sync(db, connection) {
  if (!checkSchema(db)) return waiting
  const desired = new Map()
  for (const { id, context, output, images } of connection?.models ?? []) {
    const window = context || 64000
    // Dora reserves this output budget before fitting the history compression prompt.
    const maxTokens = output > 0 && output < window ? output : Math.max(1, Math.floor(window / 5))
    desired.set("Magpie · " + id, {
      url: connection.v1 + "/chat/completions", model: id, api_key: connection.key,
      context_window: window, max_tokens: maxTokens,
      custom_options: images ? JSON.stringify({ visionModel: id }) : "",
    })
  }
  if (!desired.size && !db.query("PRAGMA table_info(MagpieDoraV1)").get()) {
    return { status: "ready", conflicts: 0 }
  }

  db.exec("CREATE TABLE IF NOT EXISTS MagpieDoraV1 (id INTEGER PRIMARY KEY, digest TEXT NOT NULL)")
  const byId = db.query("SELECT * FROM LLMConfig WHERE id = ?")
  const forget = db.query("DELETE FROM MagpieDoraV1 WHERE id = ?")
  const remember = db.query("INSERT OR REPLACE INTO MagpieDoraV1 (id, digest) VALUES (?, ?)")
  const now = Math.floor(Date.now() / 1000)
  const conflicts = new Set()
  for (const { id, digest } of db.query("SELECT id, digest FROM MagpieDoraV1").all()) {
    const row = byId.get(id)
    if (!row || fingerprint(row) !== digest) {
      forget.run(id)
      if (row) conflicts.add(row.name)
      continue
    }
    const target = desired.get(row.name)
    if (!target) {
      db.query("DELETE FROM LLMConfig WHERE id = ?").run(id)
      forget.run(id)
      continue
    }
    desired.delete(row.name)
    if (Object.entries(target).every(([key, value]) => row[key] === value)) continue
    const updated = db.query(`UPDATE LLMConfig SET url=:url, model=:model, api_key=:api_key,
      context_window=:context_window, max_tokens=:max_tokens, custom_options=:custom_options,
      updated_at=:now WHERE id=:id RETURNING *`)
      .get({ ...target, now, id })
    remember.run(id, fingerprint(updated))
  }

  for (const [name, target] of desired) {
    if (db.query("SELECT 1 FROM LLMConfig WHERE name = ?").get(name)) {
      conflicts.add(name)
      continue
    }
    const row = db.query(`INSERT INTO LLMConfig
      (name, url, model, api_key, context_window, max_tokens, custom_options, created_at, updated_at)
      VALUES (:name, :url, :model, :api_key, :context_window, :max_tokens, :custom_options, :now, :now) RETURNING *`)
      .get({ ...target, name, now })
    remember.run(row.id, fingerprint(row))
  }
  return { status: "ready", conflicts: conflicts.size }
}

export function reconcile(databasePath, connection) {
  if (!statSync(databasePath, { throwIfNoEntry: false })) return waiting
  const db = new Database(databasePath, { readwrite: true, create: false, strict: true })
  try {
    db.exec("PRAGMA busy_timeout=75")
    return db.transaction(() => sync(db, connection)).immediate()
  } finally {
    db.close()
  }
}
