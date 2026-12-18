# agy-quota

[![npm version](https://img.shields.io/npm/v/agy-quota.svg)](https://www.npmjs.com/package/agy-quota)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](./package.json)

Zero-dependency Node.js (>= 20) CLI wrapper for Antigravity CLI's official `agy usage --json` output. Shows remaining model quotas, reset countdowns, and low-quota warnings in your terminal, `tmux` status line, shell prompt, or macOS menu bar (SwiftBar / xbar).

![agy-quota terminal demo](https://raw.githubusercontent.com/itsallrelative/agy-quota/main/docs/demo.gif)

> **Safety:** `agy-quota` only invokes the local, unmodified `agy` binary (`agy usage --json`) via `child_process.execFile`. It never reads OAuth tokens, credentials, or undocumented endpoints.

## Quickstart

```bash
npx agy-quota
```

Or install globally:

```bash
npm install -g agy-quota
agy-quota
```

## Why This Exists

Checking remaining 5-hour or weekly model quotas and reset times normally means opening Settings or switching context away from your editor or terminal. While Antigravity CLI already exposes official quota data via `agy usage --json`, raw JSON is inconvenient to glance at in a shell prompt, `tmux` status bar, macOS menu bar (SwiftBar/xbar), or automation script.

`agy-quota` wraps the local, unmodified `agy` binary with zero runtime dependencies (never touching OAuth tokens or undocumented endpoints) and turns that JSON into:

- A scannable, color-coded progress table with human-readable reset countdowns
- A `--compact` single-line readout for status bars and prompts
- Exit-code warnings (`--warn <pct>`) so scripts can pause or alert before hitting a limit

## Integrating with Antigravity

### In the Antigravity Chat Window

You can ask the agent to check your quota anytime in a conversation via its terminal tool (for example, *"Check my remaining quota with `npx agy-quota` before starting this refactor"* or *"Run `npx agy-quota --compact`"*).

Optionally, drop a rule in `.agents/rules/quota-check.md` so the agent knows to check quota before large multi-step runs:

```markdown
# Quota Check
Before starting large multi-step refactors or long-running tasks, run `npx agy-quota --compact` to verify remaining model quota and reset windows.
```

### Alongside `mcp_config.json` (Tooling & MCP Setup)

`agy-quota` is a **CLI tool, not an MCP server**—do **not** add it to `mcpServers` in `~/.gemini/antigravity/mcp_config.json` or `.agents/mcp_config.json`. Keeping it as a CLI avoids adding unnecessary tool-schema token bloat to every turn.

Instead, it pairs with your MCP tooling ecosystem:

- **`mcp-budget`** — measures how many context tokens your `mcp_config.json` servers consume per turn
- **`agy-quota`** — shows how much model quota remains and when it resets
- **`antigravity-mcp-setup`** — exposes a stdio MCP server via `serve` to manage and repair `mcp_config.json`

Example `~/.gemini/antigravity/mcp_config.json` with `antigravity-mcp-setup` registered while `agy-quota` and `mcp-budget` stay zero-overhead CLI companions:

```json
{
  "mcpServers": {
    "antigravity-mcp-setup": {
      "command": "npx",
      "args": ["-y", "antigravity-mcp-setup", "serve"]
    }
  }
}
```

#### C. Automatic Check After Every Run (`Stop` Hook — Zero Chat Tokens)

To see your remaining quota automatically at the end of every Antigravity run without spending extra tokens in the chat window, add a `Stop` hook to `~/.gemini/config/hooks.json` (tip: add `--delta --compact` so notifications show how much quota the last run burned):

```json
{
  "enabled": true,
  "Stop": [
    {
      "type": "command",
      "command": "npx agy-quota --delta --compact | xargs -I {} osascript -e 'display notification \"{}\" with title \"Antigravity Quota\"'",
      "timeout": 15
    }
  ]
}
```

![agy-quota delta and warn demo](https://raw.githubusercontent.com/itsallrelative/agy-quota/main/docs/demo-delta.gif)

## Example Output

### Default terminal table

```text
Antigravity Quota

Gemini Models
  Weekly   ███████████░  88%  resets in 3d 17h
  5-hour   ██████████░░  78%  resets in 2h 14m

Claude and GPT models
  Weekly   ████████████ 100%  full
  5-hour   █████░░░░░░░  42%  resets in 4h 05m
```

### Compact single-line (`--compact`)

```bash
agy-quota --compact
# Gemini 78% (2h14m) · Claude 42% (4h05m)
```

## Integrations

### SwiftBar / xbar (macOS Menu Bar)

Save as `~/Library/Application Support/SwiftBar/agy-quota.1m.sh` (and `chmod +x`):

```bash
#!/usr/bin/env bash
# <xbar.title>Antigravity Quota</xbar.title>
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
npx --yes agy-quota --compact 2>/dev/null || echo "agy-quota err"
```

### tmux status bar

In `~/.tmux.conf`:

```tmux
set -g status-interval 60
set -g status-right '#(npx --yes agy-quota --compact 2>/dev/null) | %H:%M'
```

### CI / Scripting (`--warn` & `--json`)

```bash
# Exit with code 1 if any quota bucket drops below 25%
agy-quota --warn 25 --compact

# Normalized JSON output
agy-quota --json
```

## CLI Flags

| Flag | Default | Description |
| --- | --- | --- |
| `--compact` | `false` | Single-line output for `tmux`, prompts, or SwiftBar/xbar |
| `--json` | `false` | Normalized JSON output |
| `--model <name>` | — | Case-insensitive substring filter for model/group names |
| `--delta` | `false` | Show quota change since last run (persisted to `~/.cache/agy-quota/last.json`) |
| `--state-file <path>` | `~/.cache/agy-quota/last.json` | Custom snapshot file path for `--delta` |
| `--watch <seconds>` | — | Refresh output on an interval |
| `--warn <pct>` | `20` | Exit with code `1` if any active quota bucket is below `<pct>%` |
| `--timeout <ms>` | `10000` | Subprocess timeout in milliseconds |
| `--mock <path>` | — | Read a saved `agy usage --json` snapshot file instead of calling `agy` |
| `--no-color` | `false` | Disable ANSI colors |
| `-h`, `--help` | — | Show help message |
| `-v`, `--version` | — | Show version number |

## Troubleshooting

- **`agy: command not found` in hooks or SwiftBar:** Non-interactive shells often have a minimal `PATH`. Add `export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"` or use the full paths to `node` and `agy-quota.mjs`.
- **Standalone Gemini API key:** `agy usage --json` does not report plan quotas when signed in with a standalone Gemini API key; check usage in Google AI Studio instead.
- **No macOS notification banner from `Stop` hook:** Open **System Settings → Notifications**, allow notifications for **Script Editor** (and **Terminal** / **Antigravity** if prompted), and test the hook command once directly in Terminal.

---

Maintained by [KC Dev Company](https://kcdevcompany.com/tools) — open-source developer tooling, custom software, and workflow automation in Kansas City. Also check out [antigravity-mcp-setup](https://github.com/itsallrelative/Antigravity-MCP-Setup) · [mcp-budget](https://github.com/itsallrelative/mcp-budget) · [agy-quota](https://github.com/itsallrelative/agy-quota).
