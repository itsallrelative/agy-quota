const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

function paint(text, code, enabled) {
  return enabled ? `${code}${text}${ANSI.reset}` : text;
}

function colorForPercent(pct) {
  if (pct > 50) return ANSI.green;
  if (pct >= 20) return ANSI.yellow;
  return ANSI.red;
}

function renderBar(pct, width = 12) {
  const clamped = Math.min(100, Math.max(0, pct));
  const filled = Math.round((clamped / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function formatWindowLabel(window) {
  if (window === '5h') return '5-hour';
  if (window === 'weekly') return 'Weekly';
  return window;
}

function formatDeltaText(delta) {
  if (typeof delta !== 'number' || Number.isNaN(delta)) {
    return '';
  }
  const sign = delta > 0 ? '+' : '';
  return ` (${sign}${delta}%)`;
}

/**
 * Renders the default terminal table with colored progress bars and reset countdowns.
 * @param {object} parsed
 * @param {object} [options]
 * @param {boolean} [options.color=true]
 * @param {number} [options.warn=20]
 * @returns {string}
 */
export function formatTable(parsed, { color = true, warn = 20 } = {}) {
  const lines = [];
  lines.push(paint('Antigravity Quota', ANSI.bold, color));

  for (const group of parsed.groups) {
    lines.push('');
    lines.push(paint(group.name, ANSI.bold + ANSI.cyan, color));

    for (const bucket of group.buckets) {
      const label = formatWindowLabel(bucket.window).padEnd(8);
      const tone = colorForPercent(bucket.remainingPercent);
      const bar = paint(renderBar(bucket.remainingPercent), tone, color);
      const pct = paint(`${String(bucket.remainingPercent).padStart(3)}%`, tone, color);
      const deltaStr =
        typeof bucket.delta === 'number'
          ? paint(formatDeltaText(bucket.delta), bucket.delta < 0 ? ANSI.yellow : ANSI.dim, color)
          : '';
      const reset = bucket.resetCountdown
        ? paint(`resets in ${bucket.resetCountdown}`, ANSI.dim, color)
        : paint('full', ANSI.dim, color);

      lines.push(`  ${label} ${bar} ${pct}${deltaStr}  ${reset}`);
    }
  }

  if (parsed.lowestPercent < warn) {
    lines.push('');
    lines.push(
      paint(`Warning: quota below ${warn}% threshold (lowest: ${parsed.lowestPercent}%).`, ANSI.red, color)
    );
  }

  return lines.join('\n');
}

/**
 * Renders single-line output suitable for tmux, shell prompts, or SwiftBar/xbar.
 * @param {object} parsed
 * @param {object} [options]
 * @param {boolean} [options.color=false]
 * @returns {string}
 */
export function formatCompact(parsed, { color = false } = {}) {
  const parts = parsed.groups.map((group) => {
    const primary = group.primaryBucket;
    if (!primary) {
      return `${group.shortName} --%`;
    }
    const tone = colorForPercent(primary.remainingPercent);
    const pct = paint(`${primary.remainingPercent}%`, tone, color);
    const deltaStr = formatDeltaText(primary.delta);
    const countdown = primary.resetCountdownCompact ? ` (${primary.resetCountdownCompact})` : '';
    return `${group.shortName} ${pct}${deltaStr}${countdown}`;
  });

  return parts.join(' · ');
}

/**
 * Renders normalized JSON output.
 * @param {object} parsed
 * @returns {string}
 */
export function formatJson(parsed) {
  return JSON.stringify(parsed, null, 2);
}
