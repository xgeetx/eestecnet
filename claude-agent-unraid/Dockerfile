# Claude Agent SDK service, packaged for Unraid.
#
# Uses a glibc-based Node image (not Alpine/musl) because the Agent SDK ships
# prebuilt native binaries (the bundled Claude Code engine + ripgrep) that
# expect glibc.
FROM node:20-bookworm-slim

# git and ca-certificates: the agent runtime expects git to be available and
# needs trusted CA roots to reach the Anthropic API over HTTPS.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first for better layer caching.
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Application code.
COPY src ./src

# Persisted, writable state lives under /data (mount this as an Unraid volume):
#   /data/.claude   -> Claude Code / SDK config + credential cache
#   /data/workspace -> the directory the agent reads/writes in
# Privacy defaults: CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC is the master switch
# that turns off Statsig telemetry, Sentry error reports, feedback and surveys.
# DISABLE_AUTOUPDATER pins the bundled engine so it never updates inside the container.
ENV HOME=/data \
    CLAUDE_CONFIG_DIR=/data/.claude \
    AGENT_WORKSPACE=/data/workspace \
    PORT=8080 \
    NODE_ENV=production \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    DISABLE_AUTOUPDATER=1

RUN mkdir -p /data/workspace /data/.claude

EXPOSE 8080

# Basic container health signal for Unraid / Docker.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.mjs"]
