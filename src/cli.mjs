import { readFile } from 'node:fs/promises';
import { fetchUsage } from './fetch.mjs';
import { parseUsage, filterGroups } from './parse.mjs';
import { formatTable, formatCompact, formatJson } from './format.mjs';
import { getDefaultStateFile, readSnapshot, writeSnapshot, applyDelta } from './delta.mjs';

const HELP_TEXT = `Usage: agy-quota [options]

Display Antigravity CLI model quotas, reset countdowns, and low-quota warnings.

Options:
  --compact             Single-line output for tmux, prompts, or SwiftBar/xbar
  --json                Normalized JSON output
  --model <name>        Case-insensitive substring filter for model/group names
  --delta               Show quota change since last run
  --state-file <path>   Custom snapshot path for --delta (default: ~/.cache/agy-quota/last.json)
  --watch <seconds>     Refresh output every N seconds
  --warn <pct>          Exit with code 1 if any quota is below <pct>% (default: 20)
  --timeout <ms>        Command timeout in milliseconds (default: 10000)
  --mock <path>         Read a saved "agy usage --json" snapshot file instead of running agy
  --no-color            Disable ANSI colors
  -h, --help            Show this help message
  -v, --version         Show version number
`;

async function getVersion() {
  const pkgUrl = new URL('../package.json', import.meta.url);
  const pkg = JSON.parse(await readFile(pkgUrl, 'utf8'));
  return pkg.version || '0.0.0';
}

function parseNumberArg(flag, raw, { min = 0, max = Infinity, integer = false } = {}) {
  const num = Number(raw);
  if (!raw || Number.isNaN(num) || !Number.isFinite(num)) {
    throw new Error(`Invalid value for ${flag}: "${raw}"`);
  }
  if (integer && !Number.isInteger(num)) {
    throw new Error(`${flag} must be an integer, got "${raw}"`);
  }
  if (num < min || num > max) {
    throw new Error(`${flag} must be between ${min} and ${max}, got "${raw}"`);
  }
  return num;
}

/**
 * Parses CLI arguments into an options object.
 * @param {string[]} argv
 * @returns {object}
 */
export function parseArgs(argv) {
  const opts = {
    compact: false,
    json: false,
    model: null,
    delta: false,
    stateFile: null,
    watch: null,
    warn: 20,
    timeout: 10_000,
    mock: null,
    noColor: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-v' || arg === '--version') {
      opts.version = true;
    } else if (arg === '--compact') {
      opts.compact = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--no-color') {
      opts.noColor = true;
    } else if (arg === '--delta') {
      opts.delta = true;
    } else if (arg === '--model' || arg.startsWith('--model=')) {
      const val = arg.includes('=') ? arg.split('=')[1] : argv[++i];
      if (!val) {
        throw new Error('Missing model name for --model');
      }
      opts.model = val;
    } else if (arg === '--state-file' || arg.startsWith('--state-file=')) {
      const val = arg.includes('=') ? arg.split('=')[1] : argv[++i];
      if (!val) {
        throw new Error('Missing file path for --state-file');
      }
      opts.stateFile = val;
    } else if (arg === '--watch' || arg.startsWith('--watch=')) {
      const val = arg.includes('=') ? arg.split('=')[1] : argv[++i];
      opts.watch = parseNumberArg('--watch', val, { min: 1 });
    } else if (arg === '--warn' || arg.startsWith('--warn=')) {
      const val = arg.includes('=') ? arg.split('=')[1] : argv[++i];
      opts.warn = parseNumberArg('--warn', val, { min: 0, max: 100 });
    } else if (arg === '--timeout' || arg.startsWith('--timeout=')) {
      const val = arg.includes('=') ? arg.split('=')[1] : argv[++i];
      opts.timeout = parseNumberArg('--timeout', val, { min: 1, integer: true });
    } else if (arg === '--mock' || arg.startsWith('--mock=')) {
      const val = arg.includes('=') ? arg.split('=')[1] : argv[++i];
      if (!val) {
        throw new Error('Missing file path for --mock');
      }
      opts.mock = val;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

/**
 * Executes the CLI with optional injected dependencies for testing.
 * @param {string[]} argv
 * @param {object} [deps]
 * @returns {Promise<number>}
 */
export async function run(argv, deps = {}) {
  const fetchFn = deps.fetchFn ?? fetchUsage;
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const isTTY = deps.isTTY ?? Boolean(stdout.isTTY);
  const nowFn = deps.nowFn ?? Date.now;

  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    stderr.write(`Error: ${err.message}\nRun "agy-quota --help" for usage.\n`);
    return 2;
  }

  if (opts.help) {
    stdout.write(HELP_TEXT);
    return 0;
  }

  if (opts.version) {
    const version = await getVersion();
    stdout.write(`${version}\n`);
    return 0;
  }

  const useColor =
    !opts.noColor && !opts.json && !opts.compact && !process.env.NO_COLOR && isTTY;

  const renderOnce = async () => {
    const raw = await fetchFn({ timeout: opts.timeout, mockPath: opts.mock });
    const fullParsed = parseUsage(raw, { now: nowFn() });

    let displayParsed = fullParsed;
    if (opts.delta) {
      const statePath = opts.stateFile ?? getDefaultStateFile();
      const prevSnapshot = await readSnapshot(statePath);
      displayParsed = applyDelta(fullParsed, prevSnapshot);

      if (!opts.mock || opts.stateFile) {
        await writeSnapshot(statePath, fullParsed);
      }
    }

    if (opts.model) {
      displayParsed = filterGroups(displayParsed, opts.model);
    }

    let output;
    if (opts.json) {
      output = formatJson(displayParsed);
    } else if (opts.compact) {
      output = formatCompact(displayParsed, { color: false });
    } else {
      output = formatTable(displayParsed, { color: useColor, warn: opts.warn });
    }

    stdout.write(`${output}\n`);
    return displayParsed.lowestPercent < opts.warn ? 1 : 0;
  };

  if (!opts.watch) {
    try {
      return await renderOnce();
    } catch (err) {
      stderr.write(`Error: ${err.message}\n`);
      return 1;
    }
  }

  // Watch mode
  let exitCode = 0;
  const tick = async () => {
    if (!opts.json && !opts.compact && isTTY) {
      stdout.write('\x1b[2J\x1b[H');
    }
    try {
      exitCode = await renderOnce();
    } catch (err) {
      stderr.write(`Error: ${err.message}\n`);
      exitCode = 1;
    }
  };

  await tick();

  return new Promise((resolve) => {
    const timer = setInterval(tick, opts.watch * 1000);
    const stop = () => {
      clearInterval(timer);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve(exitCode);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });
}
