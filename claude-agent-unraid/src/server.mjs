// Minimal HTTP service around the Claude Agent SDK.
//
// Endpoints:
//   GET  /health        -> { status: "ok" }
//   POST /query         -> run the agent once and return the final result
//   POST /query?stream=1-> stream newline-delimited JSON (NDJSON) of every SDK message
//
// Auth: if APP_TOKEN is set, every request must send `Authorization: Bearer <APP_TOKEN>`.
//
// Billing: this process talks to Claude through the Agent SDK, which uses whatever
// credentials are present in the environment. To bill a Claude subscription, set
// CLAUDE_CODE_OAUTH_TOKEN and DO NOT set ANTHROPIC_API_KEY (see README).

import { createServer } from "node:http";
import { query } from "@anthropic-ai/claude-agent-sdk";

const PORT = Number(process.env.PORT || 8080);
const APP_TOKEN = process.env.APP_TOKEN || "";
const WORKSPACE = process.env.AGENT_WORKSPACE || "/data/workspace";
const DEFAULT_PERMISSION_MODE = process.env.DEFAULT_PERMISSION_MODE || "bypassPermissions";
const DEFAULT_MODEL = process.env.AGENT_MODEL || undefined; // let the SDK pick a default if unset
const MAX_TURNS = Number(process.env.AGENT_MAX_TURNS || 30);

function authorized(req) {
  if (!APP_TOKEN) return true; // auth disabled
  const header = req.headers["authorization"] || "";
  return header === `Bearer ${APP_TOKEN}`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 5_000_000) {
        reject(new Error("request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

// Pull human-readable text out of an assistant SDK message.
function assistantText(message) {
  const blocks = message?.message?.content;
  if (!Array.isArray(blocks)) return "";
  return blocks
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
}

function buildOptions(reqOptions = {}) {
  const options = {
    cwd: WORKSPACE,
    permissionMode: DEFAULT_PERMISSION_MODE,
    maxTurns: MAX_TURNS,
    ...reqOptions,
  };
  if (DEFAULT_MODEL && !options.model) options.model = DEFAULT_MODEL;
  return options;
}

async function handleQuery(req, res, stream) {
  let payload;
  try {
    const raw = await readBody(req);
    payload = raw ? JSON.parse(raw) : {};
  } catch (err) {
    return json(res, 400, { error: `invalid JSON body: ${err.message}` });
  }

  const prompt = payload.prompt;
  if (typeof prompt !== "string" || prompt.trim() === "") {
    return json(res, 400, { error: "field 'prompt' (string) is required" });
  }

  const options = buildOptions(payload.options);

  if (stream) {
    res.writeHead(200, {
      "content-type": "application/x-ndjson",
      "cache-control": "no-cache",
      "transfer-encoding": "chunked",
    });
  }

  let finalText = "";
  let result = null;

  try {
    for await (const message of query({ prompt, options })) {
      if (stream) {
        res.write(JSON.stringify(message) + "\n");
      }
      if (message.type === "assistant") {
        finalText += assistantText(message);
      } else if (message.type === "result") {
        result = message;
      }
    }
  } catch (err) {
    const errObj = { error: `agent run failed: ${err.message}` };
    if (stream) {
      res.write(JSON.stringify({ type: "error", ...errObj }) + "\n");
      return res.end();
    }
    return json(res, 500, errObj);
  }

  if (stream) return res.end();

  return json(res, 200, {
    ok: result ? result.subtype === "success" : true,
    text: result?.result ?? finalText.trim(),
    result, // raw SDK result message: cost, duration, usage, num_turns, etc.
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, { status: "ok" });
  }

  if (req.method === "POST" && url.pathname === "/query") {
    if (!authorized(req)) return json(res, 401, { error: "unauthorized" });
    const stream = url.searchParams.get("stream") === "1";
    return handleQuery(req, res, stream);
  }

  return json(res, 404, { error: "not found" });
});

server.listen(PORT, () => {
  const auth = APP_TOKEN ? "enabled" : "DISABLED (set APP_TOKEN to require a bearer token)";
  const billing = process.env.ANTHROPIC_API_KEY
    ? "ANTHROPIC_API_KEY is set -> pay-as-you-go API billing"
    : process.env.CLAUDE_CODE_OAUTH_TOKEN
      ? "CLAUDE_CODE_OAUTH_TOKEN is set -> subscription billing"
      : "NO credentials found -> requests will fail until you set CLAUDE_CODE_OAUTH_TOKEN";
  console.log(`claude-agent-unraid listening on :${PORT}`);
  console.log(`  workspace : ${WORKSPACE}`);
  console.log(`  auth      : ${auth}`);
  console.log(`  billing   : ${billing}`);
});
