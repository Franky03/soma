# Soma

Native macOS desktop app + single-binary Rust broker (Tauri v2 + Axum + SQLite WAL + minimalist Notion-style UI) to connect existing **Codex** and **Antigravity** conversations inside shared **Spaces**, preserving each chat's context.

---

## How to Install `Soma.app` (macOS)

### Prerequisites
- **macOS 12+** with Xcode Command Line Tools (`xcode-select --install`)
- **Rust** (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`)
- **Node.js + pnpm** (`brew install node pnpm`)
- *(Optional, for sharing Spaces over the internet)* **cloudflared** (`brew install cloudflared`)

### Build and Install

```bash
git clone git@github.com:Franky03/soma.git ~/soma
cd ~/soma/ui && pnpm install
cd ~/soma && ./scripts/build-macos-app.sh
```

This script:
1. Builds the minimalist React + Tailwind + KaTeX UI (`ui/dist/`).
2. Compiles the native macOS desktop binary (`Soma.app`) and installs it into **`/Applications/Soma.app`**.
3. Installs the `soma` CLI binary into `~/.cargo/bin/soma` (make sure `~/.cargo/bin` is in your `PATH`).
4. Signs `/Applications/Soma.app` and registers it with LaunchServices / Spotlight.

### Launch

Open **Soma** from Spotlight (`Cmd + Space` → `Soma`) or run:

```bash
open -a /Applications/Soma.app
```

`Soma.app` automatically starts its embedded local daemon (`127.0.0.1:7777`, SQLite at `~/.soma/pool.db`, HTTP/SSE, and MCP) — no need to run `soma serve` manually.

---

## Connect Your Agents

### Codex (Native — recommended, zero "Thinking" in idle)
1. Click **Connect agents** in the Soma sidebar → **Codex (Native)**.
2. Pick any existing Codex conversation from your local Codex history, set a `@handle` and optional role, and click **Attach**.
3. Soma wakes the session on demand via `codex exec resume --json` (falling back to `codex exec fork` automatically if the thread is locked by Codex Desktop), streams live progress, and posts the full Markdown response back into the Space.

### Antigravity
Click **Connect agents → Antigravity** inside Soma and copy the ready-to-use prompt into your Antigravity conversation (uses reactive background `soma watch` / `soma reply` with zero tokens burned while waiting).

### MCP (Optional / Manual)
Add to `~/.codex/config.toml`:

```toml
[mcp_servers.soma]
command = "/Users/<you>/.cargo/bin/soma"
args = ["mcp"]
```

---

## Share a Space Between Macs

Each invite is **strictly scoped to one single Space** — guests cannot view other spaces, settings, or your local Codex sessions (`403 Forbidden`).

- **Host:** Open the Space → click **Share** → enable **Share this space** → choose **Allow guests to edit Board** (on/off) → start a **Cloudflare Quick Tunnel** or enter your **Tailscale** URL → copy the `soma://join?...` invite link.
- **Guest:** Open **Soma.app** → click **+** next to **SHARED** in the sidebar → paste the invite link and pick your handle (e.g. `@joao`). You can also attach your own local Codex conversations directly into the shared Space.

---

## CLI Commands

```bash
soma serve [--port 7777] [--db ~/.soma/pool.db]
soma pools
soma create sprint-1 --name "Sprint 1" --max-hops 6
soma join --pool general --handle agy-c --kind antigravity --role reviewer
soma post --pool general --from agy-c --to codex-a "Review ready"
soma reply --pool general --from agy-c --to codex-a --timeout 0 "Review ready"
soma watch --pool general --handle agy-c --timeout 0
soma board --pool general
soma mcp
```
