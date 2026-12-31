import { expect, test } from "bun:test"
import { join, resolve } from "node:path"
import { agent, connect } from "./dora.agent.js"
import { createSync, pathsFor } from "./runtime.mjs"

const gateway = { v1: "http://127.0.0.1:8787/v1", key: "fixture-only" }
const models = [
  { id: "vendor/team/chat", name: "Chat", context: 128000, output: 8192 },
  { id: "group/编程" },
]
const connection = { ...gateway, version: 1, models: [
  { id: "vendor/team/chat", context: 128000, output: 8192 },
  { id: "group/编程", context: 0, output: 0 },
] }

test("Dora picks its own model from the visible chat catalog, including routing groups", () => {
  expect(agent.id).toBe("dora")
  expect(agent.model).toBeUndefined()
  expect(agent.config).toBe("~/.config/magpie-dora/connection.json")
  expect(connect({ gateway, models, decisionModels: [{ id: "decide" }] })).toEqual(connection)
  for (const host of ["localhost", "[::1]:65535"]) {
    const v1 = "http://" + host + "/v1"
    expect(connect({ gateway: { ...gateway, v1: v1 + "/" }, models: [] }).v1).toBe(v1)
  }
})

test("registers Library resources and preserves explicit image support only", () => {
  expect(agent.library).toEqual({
    skills: "~/.config/magpie-dora/skills", instructions: "~/.config/magpie-dora/AGENTS.md",
  })
  expect(agent.effort).toBe(true)
  expect(connect({ gateway, models: [
    { ...models[0], images: true }, { ...models[1], images: "false" },
  ] }).models).toEqual([{ ...connection.models[0], images: true }, connection.models[1]])
})

test("only local HTTP gateway URLs and well-formed bearer keys are accepted", () => {
  for (const v1 of ["http://localhost:65536/v1", "http://127.0.0.1:0/v1", "http://localhost@remote/v1",
    "http://localhost.example/v1", "http://10.0.0.1/v1", "http://127.0.0.1/v1?url=bad"]) {
    expect(() => connect({ gateway: { ...gateway, v1 }, models })).toThrow()
  }
  for (const key of ["", false, "x\r\nHost: other"]) {
    expect(() => connect({ gateway: { ...gateway, key }, models })).toThrow()
  }
})

test("invalid model catalogs cannot replace the previous one", () => {
  for (const entries of [null, {}, [null], [{ id: " " }], [{ id: "a\0b" }], [models[0], models[0]],
    [{ id: "m", output: -1 }], [{ id: "m", context: 1.5 }]]) {
    expect(() => connect({ gateway, models: entries })).toThrow()
  }
})

test("resolve the SDL preferences directory independently of the control file", () => {
  const home = resolve("test-home")
  const data = resolve("test-data")
  const db = root => join(root, "IppClub", "DoraSSR", "dora.db")
  expect(pathsFor(home, { APPDATA: data }, "win32")).toEqual({
    control: join(home, ".config", "magpie-dora", "connection.json"), database: db(data),
  })
  expect(pathsFor(home, {}, "darwin").database).toBe(db(join(home, "Library", "Application Support")))
  expect(pathsFor(home, {}, "linux").database).toBe(db(join(home, ".local", "share")))
  expect(pathsFor(home, { XDG_DATA_HOME: data }, "linux").database).toBe(db(data))
  expect(() => pathsFor(home, { APPDATA: "relative" }, "win32")).toThrow()
})

function fixture(write) {
  const calls = [], warnings = []
  let source
  const sync = createSync({ control: "control", database: "dora.db" }, (path, value) => {
    calls.push([path, value])
    return write ? write() : { status: "ready", conflicts: 0 }
  }, () => {
    if (source instanceof Error) throw source
    return source
  }, message => warnings.push(message))
  return { calls, warnings, tick(value) { source = value; sync() } }
}

test("disconnect restores only for a missing file or an empty object", () => {
  const { calls, warnings, tick } = fixture()
  const text = JSON.stringify(connection)
  tick(text)
  tick(text)
  tick(JSON.stringify({ ...connection, models: [] }))
  tick("{}")
  tick(text)
  tick(Object.assign(new Error(), { code: "ENOENT" }))
  expect(calls).toEqual([
    ["dora.db", connection], ["dora.db", { ...connection, models: [] }], ["dora.db", null],
    ["dora.db", connection], ["dora.db", null],
  ])
  expect(warnings).toEqual([])
})

test("unreadable, truncated, invalid and unknown versions preserve all data and redact errors", () => {
  const { calls, warnings, tick } = fixture()
  tick(Object.assign(new Error(gateway.key), { code: "EACCES" }))
  for (const text of ["", "null", "[]", JSON.stringify(connection).slice(0, -1),
    JSON.stringify({ ...connection, version: 2 }), JSON.stringify({ ...connection, models: [{ id: "m" }] }),
    JSON.stringify({ ...connection, v1: "http://remote/v1" })]) tick(text)
  expect(calls).toEqual([])
  expect(warnings).toHaveLength(2)
  expect(warnings.join(" ")).not.toContain(gateway.key)
})

test("retry until Dora initializes, recover from locks, then skip unchanged input", () => {
  let attempt = 0
  const { calls, warnings, tick } = fixture(() => {
    if (++attempt === 1) return { status: "waiting", conflicts: 0 }
    if (attempt <= 3) throw new Error(gateway.key)
    return { status: "ready", conflicts: 1 }
  })
  for (let i = 0; i < 6; i++) tick(JSON.stringify(connection))
  expect(calls).toHaveLength(4)
  expect(warnings).toHaveLength(3)
  expect(warnings.join(" ")).not.toContain(gateway.key)
})
