# claude-agent-unraid

A small, self-contained HTTP service that runs the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), packaged as a Docker container for **Unraid** and **billed to your Claude subscription** (not pay-as-you-go API credits).

You send it a prompt, the agent runs (with tools), and you get the result back.

```
POST /query   { "prompt": "..." }   ->   { "ok": true, "text": "...", "result": {...} }
GET  /health  ->  { "status": "ok" }
```

---

## Deploy flow at a glance

```
  your machine                GitHub                         Unraid
 ┌────────────┐   git push   ┌──────────────────┐  pull   ┌───────────────┐
 │ this folder ├────────────►│ Actions builds   ├────────►│ Docker        │
 │ as a repo   │             │ image -> GHCR    │  image  │ container runs │
 └────────────┘             └──────────────────┘         └───────────────┘
```

You don't build the image on Unraid. GitHub Actions builds it and pushes it to the GitHub Container Registry (GHCR); Unraid just pulls the finished image.

---

## 1. Put this in a GitHub repo

This folder is laid out as a repo root. On your machine:

```bash
cd claude-agent-unraid
git init
git add .
git commit -m "Initial commit: Claude Agent SDK container for Unraid"
git branch -M main
git remote add origin git@github.com:OWNER/REPO.git   # your new repo
git push -u origin main
```

The push triggers `.github/workflows/docker-publish.yml`, which builds the image and pushes it to:

```
ghcr.io/OWNER/REPO:latest
```

Check the **Actions** tab for the build, and **Packages** for the published image. By default GHCR packages are private — to let Unraid pull without credentials, open the package and set its visibility to **Public** (or add your GHCR login on Unraid).

---

## 2. Get a subscription token (billing)

The Agent SDK uses whatever credentials are in its environment. To bill your **Claude subscription** instead of the API:

On any machine where you're logged in to Claude Code (`claude login` with your subscription), run:

```bash
claude setup-token
```

Copy the token it prints. That's your `CLAUDE_CODE_OAUTH_TOKEN`.

> **Important:** Set `CLAUDE_CODE_OAUTH_TOKEN` **only**. If `ANTHROPIC_API_KEY` is also set, the API key wins and you'll be billed pay-as-you-go. This container leaves `ANTHROPIC_API_KEY` empty on purpose.

> **On the billing terms:** Per Anthropic's June 2026 notice, Agent SDK / `claude -p` / third-party-app usage continues to draw from your subscription as before — the planned move to a separate monthly credit was paused. If that changes later, Anthropic has said they'll give advance notice; at that point you'd just swap the token for an `ANTHROPIC_API_KEY` and nothing else here changes.

---

## 3. Deploy on Unraid

### Option A — Add Container (template)

1. Edit `unraid-template.xml` and replace `OWNER/REPO` with your repo path (lowercase).
2. In Unraid: **Docker → Add Container**, paste the raw URL of your `unraid-template.xml` into the **Template** field (or copy the file to `/boot/config/plugins/dockerMan/templates-user/`).
3. Fill in:
   - **CLAUDE_CODE_OAUTH_TOKEN** — the token from step 2.
   - **APP_TOKEN** — a random secret; callers must send it as a bearer token. Strongly recommended.
   - **Data** — keep the default `/mnt/user/appdata/claude-agent-unraid`.
4. **Apply**. Unraid pulls `ghcr.io/OWNER/REPO:latest` and starts it.

### Option B — Compose Manager plugin

1. Edit `docker-compose.yml`: comment out `build: .` and uncomment `image: ghcr.io/OWNER/REPO:latest`.
2. Create `.env` from `.env.example` and fill it in.
3. `docker compose up -d`.

To update later: re-pull the image (Unraid's **force update**, or `docker compose pull && docker compose up -d`). Each push to `main` rebuilds `:latest`.

---

## 4. Call it

```bash
# health
curl http://UNRAID_IP:8080/health

# run the agent (with APP_TOKEN set)
curl -X POST http://UNRAID_IP:8080/query \
  -H "Authorization: Bearer YOUR_APP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Summarize the README in /data/workspace if one exists, otherwise say hello."}'
```

Stream every step as newline-delimited JSON:

```bash
curl -N -X POST "http://UNRAID_IP:8080/query?stream=1" \
  -H "Authorization: Bearer YOUR_APP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "List the files in the workspace and describe them."}'
```

Per-request options (model, tool allow-list, permission mode, etc.) pass straight through to the SDK:

```json
{
  "prompt": "Read package.json and report the dependencies.",
  "options": { "allowedTools": ["Read", "Glob", "Grep"], "permissionMode": "default" }
}
```

One-shot from inside the container (handy for testing or scheduled jobs):

```bash
docker exec -it claude-agent-unraid npm run ask -- "what model are you?"
```

---

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | — | Subscription token from `claude setup-token`. **Set this.** |
| `ANTHROPIC_API_KEY` | — | Leave empty to stay on subscription. Set only if you want API billing. |
| `APP_TOKEN` | — | If set, `/query` requires `Authorization: Bearer <APP_TOKEN>`. |
| `PORT` | `8080` | HTTP port. |
| `AGENT_WORKSPACE` | `/data/workspace` | Directory the agent reads/writes. |
| `AGENT_MODEL` | SDK default | Optional model override, e.g. `claude-sonnet-4-6`. |
| `AGENT_MAX_TURNS` | `30` | Max agent turns per request. |
| `DEFAULT_PERMISSION_MODE` | `bypassPermissions` | How tools are permitted (see security note). |

Persistent state lives under the mounted `/data` volume: `/data/.claude` (config/credential cache) and `/data/workspace` (the agent's files).

---

## Security notes

- **Set `APP_TOKEN`.** Without it, anyone who can reach the port can run the agent on your subscription. Don't expose the port to the internet — keep it on your LAN or behind a reverse proxy / VPN.
- **`DEFAULT_PERMISSION_MODE=bypassPermissions`** lets the agent use every tool (including file edits and shell) without asking — necessary for unattended runs, but it means a prompt can make the agent read/write anything under the workspace and run commands in the container. The container is isolated and only `/data` is persisted, but treat prompts as trusted. For read-mostly use, set it to `default` and pass an `allowedTools` list per request.
- **Keep your tokens secret.** `CLAUDE_CODE_OAUTH_TOKEN` and `APP_TOKEN` are masked in the Unraid UI; never commit them (`.env` is gitignored).

### Privacy

The image disables the bundled engine's non-model traffic by default (set in the Dockerfile):

| Variable | Default | Disables |
|---|---|---|
| `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` | `1` | Statsig telemetry, Sentry error reports, feedback, surveys |
| `DISABLE_AUTOUPDATER` | `1` | auto-update of the bundled engine (the image is your pinned version) |

Set either to `0` if you want that traffic back. Your prompts and any files the agent reads still go to Anthropic's model API — that's unavoidable.

**Subscription = Consumer terms.** Because billing uses a subscription OAuth token, this falls under Anthropic's Consumer terms, where conversations may be used for model training unless you opt out. Set your preference at **claude.ai → Settings → Privacy**. (If you ever need contractual no-training / zero-retention, that requires an `ANTHROPIC_API_KEY` under Commercial terms instead — at which point you'd just set that env var and drop the OAuth token.)

---

## Local development

```bash
npm install
cp .env.example .env        # fill in CLAUDE_CODE_OAUTH_TOKEN (and APP_TOKEN)
npm start                   # http://localhost:8080
```

Requires Node 18+ (Node 20 recommended). The Agent SDK bundles its own engine and `ripgrep`; no separate Claude Code install is needed.

---

## Layout

```
.
├── Dockerfile                      # glibc Node 20 image; runs the server
├── docker-compose.yml              # local / Compose Manager
├── unraid-template.xml             # Unraid "Add Container" template
├── .github/workflows/
│   └── docker-publish.yml          # build + push image to GHCR on every push
├── src/
│   ├── server.mjs                  # HTTP service (/health, /query)
│   └── ask.mjs                     # one-shot CLI
├── .env.example
└── README.md
```
