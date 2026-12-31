import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { reconcile } from "./storage.mjs"
import { initializeDora } from "./scripts/fixture.mjs"

const home = mkdtempSync(join(tmpdir(), "magpie-dora-"))
const dbPath = () => join(home, crypto.randomUUID() + ".db")
const source = {
  version: 1, v1: "http://127.0.0.1:8888/v1", key: "fixture",
  models: [
    { id: "group/代码", context: 131072, output: 4096 },
    { id: "local/o'hare", context: 0, output: 0 },
  ],
}
const ready = { status: "ready", conflicts: 0 }
const waiting = { status: "waiting", conflicts: 0 }
let db
function fixture() {
  const path = dbPath()
  db = new Database(path)
  initializeDora(db)
  return path
}
afterEach(() => db?.close())
const rows = () => db.query("SELECT * FROM LLMConfig ORDER BY id").all()

test("vision follows the selected image-capable model, preserving manual custom options", () => {
  const path = fixture()
  const vision = { ...source, models: source.models.map(m => ({ ...m, images: true })) }
  reconcile(path, source)
  const id = rows()[0].id
  reconcile(path, vision)
  expect(rows()[0].id).toBe(id)
  for (const row of rows()) expect(JSON.parse(row.custom_options)).toEqual({ visionModel: row.model })
  db.query("UPDATE LLMConfig SET custom_options=? WHERE id=?").run('{"visionModel":"mine"}', id)
  expect(reconcile(path, source).conflicts).toBe(1)
  expect(rows().map(r => r.custom_options)).toEqual(['{"visionModel":"mine"}', ""])
  reconcile(path, null)
  expect(rows().map(r => r.id)).toEqual([id])
})

test("waits for Dora to initialize its database and refuses incompatible schema", () => {
  const path = dbPath()
  expect(reconcile(path, source)).toEqual(waiting)
  expect(existsSync(path)).toBe(false)
  db = new Database(path)
  expect(reconcile(path, source)).toEqual(waiting)
  db.exec("CREATE TABLE LLMConfig(id INTEGER PRIMARY KEY, model TEXT)")
  expect(() => reconcile(path, source)).toThrow("Unsupported")
  expect(db.query("SELECT name FROM sqlite_master").all()).toEqual([{ name: "LLMConfig" }])
})

test("Dora sees the selected models, stable IDs, new gateway and no stale models", () => {
  const path = fixture()
  db.exec("INSERT INTO LLMConfig(name,url,model,api_key) VALUES('Original','local','user','own')")
  const original = rows()
  expect(reconcile(path, source)).toEqual(ready)
  const list = rows()
  expect(list).toHaveLength(3)
  expect(list[1]).toMatchObject({
    name: "Magpie · group/代码", url: "http://127.0.0.1:8888/v1/chat/completions",
    model: "group/代码", api_key: "fixture", context_window: 131072, max_tokens: 4096, active: 1,
  })
  expect(list[2]).toMatchObject({ model: "local/o'hare", context_window: 64000, max_tokens: 12800 })
  expect(reconcile(path, source)).toEqual(ready)
  expect(rows()).toEqual(list)
  expect(reconcile(path, { ...source, v1: "http://localhost:9777/v1", key: "rotated",
    models: [{ id: "group/代码", context: 8192, output: 0 }] })).toEqual(ready)
  expect(rows()).toHaveLength(2)
  expect(rows()[1]).toMatchObject({ id: list[1].id, api_key: "rotated",
    url: "http://localhost:9777/v1/chat/completions", max_tokens: 1638, context_window: 8192 })
  expect(reconcile(path, null)).toEqual(ready)
  expect(reconcile(path, null)).toEqual(ready)
  expect(rows()).toEqual(original)
})

test("Dora finishes migrating output budgets before Magpie writes any rows", () => {
  const path = fixture()
  db.exec("UPDATE Config SET value_num=0 WHERE name='agentLLMConfigVersion'")
  expect(reconcile(path, source)).toEqual(waiting)
  expect(rows()).toEqual([])
  db.exec("UPDATE Config SET value_num=1")
  const high = { ...source, models: [{ id: "group/big", context: 32000, output: 32000 }] }
  expect(reconcile(path, high)).toEqual(ready)
  expect(rows()[0].max_tokens).toBe(6400)
})

test("never adopts same-name user rows or overwrites hand-edited rows on disconnect", () => {
  const path = fixture()
  db.exec("INSERT INTO LLMConfig(name,url,model,api_key) VALUES('Magpie · group/代码','local','user','own')")
  const original = rows()[0]
  expect(reconcile(path, source).conflicts).toBe(1)
  expect(rows()[0]).toEqual(original)
  db.exec("UPDATE LLMConfig SET temperature=1.2 WHERE id=2")
  const edited = rows()
  expect(reconcile(path, { ...source, key: "rotated" }).conflicts).toBe(2)
  expect(rows()).toEqual(edited)
  expect(reconcile(path, null)).toEqual(ready)
  expect(rows()).toEqual(edited)
})

test("lock contention is reported and the next pass succeeds", () => {
  const path = fixture()
  db.exec("BEGIN IMMEDIATE")
  expect(() => reconcile(path, source)).toThrow(/locked|busy/i)
  db.exec("ROLLBACK")
  expect(rows()).toEqual([])
  expect(reconcile(path, source)).toEqual(ready)
})

test("a replacement with the same ID stays untouched, even after a model is hidden", () => {
  const path = fixture()
  reconcile(path, source)
  db.exec("UPDATE LLMConfig SET name='Personal', url='local', api_key='mine' WHERE id=1")
  const original = rows()[0]
  expect(reconcile(path, { ...source, models: [] }).conflicts).toBe(1)
  reconcile(path, null)
  expect(rows()).toEqual([original])
})

test("rollback includes ownership metadata if a later model fails", () => {
  const path = fixture()
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON LLMConfig WHEN NEW.model LIKE 'local/%'
    BEGIN SELECT RAISE(ABORT, 'unavailable'); END`)
  expect(() => reconcile(path, source)).toThrow("unavailable")
  expect(rows()).toEqual([])
  expect(reconcile(path, { ...source, models: source.models.slice(0, 1) })).toEqual(ready)
  expect(rows()).toHaveLength(1)
  expect(reconcile(path, { ...source, models: [] })).toEqual(ready)
  expect(rows()).toEqual([])
})
