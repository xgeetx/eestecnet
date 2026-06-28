// One-shot CLI: run a single prompt through the Agent SDK and print the result.
// Handy for testing the container or for scheduled (cron) one-off jobs.
//
//   docker exec -it claude-agent-unraid npm run ask -- "What is in this directory?"
//
// Billing follows the same rules as the server (see README): set
// CLAUDE_CODE_OAUTH_TOKEN for subscription billing, leave ANTHROPIC_API_KEY unset.

import { query } from "@anthropic-ai/claude-agent-sdk";

const prompt = process.argv.slice(2).join(" ").trim();
if (!prompt) {
  console.error('usage: npm run ask -- "your prompt here"');
  process.exit(2);
}

const options = {
  cwd: process.env.AGENT_WORKSPACE || "/data/workspace",
  permissionMode: process.env.DEFAULT_PERMISSION_MODE || "bypassPermissions",
  maxTurns: Number(process.env.AGENT_MAX_TURNS || 30),
};
if (process.env.AGENT_MODEL) options.model = process.env.AGENT_MODEL;

let finalText = "";
for await (const message of query({ prompt, options })) {
  if (message.type === "assistant") {
    for (const block of message.message?.content ?? []) {
      if (block?.type === "text") {
        process.stdout.write(block.text);
        finalText += block.text;
      }
    }
  } else if (message.type === "result") {
    process.stdout.write("\n");
    if (message.subtype !== "success") {
      console.error(`\n[run ended: ${message.subtype}]`);
      process.exit(1);
    }
  }
}

if (!finalText) process.stdout.write("\n");
