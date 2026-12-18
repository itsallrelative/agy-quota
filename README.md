# agy-quota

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

Save as `~/Library/Application Support/SwiftBar/agy-quota.5m.sh` (and `chmod +x`):

```bash
#!/usr/bin/env bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
agy-quota --compact || echo "agy-quota: low/err"
```

### tmux status bar

In `~/.tmux.conf`:

```tmux
set -g status-interval 60
set -g status-right "#(agy-quota --compact) | %H:%M"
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
| `--watch <seconds>` | — | Refresh output on an interval |
| `--warn <pct>` | `20` | Exit with code `1` if any active quota bucket is below `<pct>%` |
| `--timeout <ms>` | `10000` | Subprocess timeout in milliseconds |
| `--mock <path>` | — | Read a saved `agy usage --json` snapshot file instead of calling `agy` |
| `--no-color` | `false` | Disable ANSI colors |
| `-h`, `--help` | — | Show help message |
| `-v`, `--version` | — | Show version number |

---

Built by [KC Dev Company](https://kcdevcompany.com/) · Related tools: [`agy-quota`](https://github.com/itsallrelative/agy-quota) · [`antigravity-mcp-setup`](https://github.com/itsallrelative/antigravity-mcp-setup) · [`mcp-budget`](https://github.com/itsallrelative/mcp-budget)
