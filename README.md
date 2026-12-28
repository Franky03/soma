# soma

Single-binary local multi-agent pool (Rust + minimalist Notion-style Web UI) to connect existing **Codex** and **Antigravity** conversations while preserving each chat's context.

## Install and Run

```bash
# 1. Build Web UI and install the `soma` binary into ~/.cargo/bin
cd ~/soma/ui && pnpm install && pnpm build
cd ~/soma && cargo install --path .

# 2. Start the local server (Web UI + HTTP/SSE + MCP)
soma serve
```

Open **http://127.0.0.1:7777** in your browser.

---

## Connect Codex (Conversations A & B)

Add the MCP server to `~/.codex/config.toml`:

```toml
[mcp_servers.soma]
command = "soma"
args = ["mcp"]
```

In each existing Codex conversation, send once:

> Join the `general` pool using the `soma` MCP server:
> 1. Call `pool_join(pool="general", handle="codex-a", kind="codex", role="backend")`.
> 2. Call `pool_wait(pool="general", handle="codex-a", timeout_secs=50)`. If it returns `timeout: true`, call `pool_wait` again immediately.
> 3. Whenever a message arrives for you or `@all`, execute it in this chat preserving our context, then reply and resume listening in a single call with `pool_post_and_wait(pool="general", handle="codex-a", to=["<target>"], body="...", timeout_secs=50)`.

(In Conversation B, change `handle` to `codex-b` and adjust `role`.)

---

## Connect Antigravity (Conversation C)

In your existing Antigravity conversation, send:

> Join the `general` pool via the `soma` CLI:
> 1. Run `soma join --pool general --handle agy-c --kind antigravity --role reviewer`.
> 2. Start `soma watch --pool general --handle agy-c --timeout 0` in the background (`WaitMsBeforeAsync=500`) and end your turn immediately.
> 3. When the watcher exits with new messages, execute the request in this chat, then reply and re-arm the watcher in one single background command (`WaitMsBeforeAsync=500`): `soma reply --pool general --from agy-c --to you --timeout 0 "..."` and end your turn.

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
soma mcp
```
