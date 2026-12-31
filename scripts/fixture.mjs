// Dora SSR v1.10.4, Assets/Script/Dev/WebServer.yue, ensureLLMConfigTable.
export function initializeDora(db) {
  db.exec(`CREATE TABLE Config(name TEXT PRIMARY KEY, value_num REAL, value_str TEXT);
  INSERT INTO Config(name,value_num) VALUES ('agentLLMConfigVersion',1), ('agentLLMConfigNamesVersion',1);
  CREATE TABLE LLMConfig(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, url TEXT NOT NULL, model TEXT NOT NULL, api_key TEXT NOT NULL,
    context_window INTEGER NOT NULL DEFAULT 64000, temperature REAL NOT NULL DEFAULT 0.1,
    max_tokens INTEGER NOT NULL DEFAULT 64000, reasoning_effort TEXT NOT NULL DEFAULT '',
    custom_options TEXT NOT NULL DEFAULT '', supports_function_calling INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1, created_at INTEGER, updated_at INTEGER
  );
  CREATE UNIQUE INDEX idx_llm_config_name ON LLMConfig(name);`)
}

export function fixture(port = 0) {
  const calls = []
  const models = ["gpt-5.4", "maple"]
  const server = Bun.serve({
    hostname: "127.0.0.1", port,
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (path === "/v1/models") {
        return Response.json({ object: "list", data: models.map(id => ({ id, object: "model" })) })
      }
      if (path !== "/v1/chat/completions") return new Response(null, { status: 404 })
      const { model, stream, reasoning_effort } = await req.json()
      if (!models.includes(model)) return new Response(null, { status: 400 })
      calls.push({ model, effort: reasoning_effort })
      const base = { id: "chatcmpl-fixture", model, created: Math.floor(Date.now() / 1000) }
      const message = { role: "assistant", content: "Dora connected through Magpie. Selected model: " + model + "." }
      const usage = { prompt_tokens: 64, completion_tokens: 12, total_tokens: 76 }
      if (!stream) return Response.json({
        ...base, object: "chat.completion", choices: [{ index: 0, message, finish_reason: "stop" }], usage,
      })
      const event = (delta, finish_reason = null) => "data: " + JSON.stringify({
        ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }],
        ...(finish_reason ? { usage } : {}),
      }) + "\n\n"
      const body = event(message) + event({}, "stop") + "data: [DONE]\n\n"
      return new Response(body, { headers: { "content-type": "text/event-stream" } })
    },
  })
  return { server, calls, models }
}
