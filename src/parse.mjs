/**
 * Formats a millisecond duration into a human-readable countdown string.
 * @param {number|null|undefined} ms
 * @param {object} [options]
 * @param {boolean} [options.compact=false]
 * @returns {string|null}
 */
export function formatCountdown(ms, { compact = false } = {}) {
  if (ms == null || !Number.isFinite(ms)) {
    return null;
  }
  if (ms <= 0) {
    return 'now';
  }

  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) {
    return '<1m';
  }

  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    if (hours === 0) {
      return `${days}d`;
    }
    return compact ? `${days}d${hours}h` : `${days}d ${hours}h`;
  }

  if (hours > 0) {
    if (compact) {
      return `${hours}h${String(minutes).padStart(2, '0')}m`;
    }
    return `${hours}h ${minutes}m`;
  }

  return `${minutes}m`;
}

/**
 * Derives a short display label for compact/prompt output.
 * @param {string} name
 * @returns {string}
 */
export function shortenGroupName(name) {
  const normalized = String(name || '').trim();
  if (!normalized) return 'Unknown';

  if (/^gemini\b/i.test(normalized)) return 'Gemini';
  if (/^claude\b/i.test(normalized)) return 'Claude';

  const stripped = normalized.replace(/\s+models?$/i, '').trim();
  const firstWord = stripped.split(/\s+/)[0];
  return firstWord || normalized;
}

/**
 * Extracts a clamped 0..1 remaining fraction from a bucket object.
 * @param {Record<string, unknown>} bucket
 * @returns {number|null}
 */
function extractRemainingFraction(bucket) {
  if (typeof bucket.remaining_fraction === 'number' && Number.isFinite(bucket.remaining_fraction)) {
    return Math.min(1, Math.max(0, bucket.remaining_fraction));
  }
  if (typeof bucket.remaining_percent === 'number' && Number.isFinite(bucket.remaining_percent)) {
    return Math.min(1, Math.max(0, bucket.remaining_percent / 100));
  }
  if (typeof bucket.remaining === 'number' && Number.isFinite(bucket.remaining)) {
    const val = bucket.remaining > 1 ? bucket.remaining / 100 : bucket.remaining;
    return Math.min(1, Math.max(0, val));
  }
  return null;
}

/**
 * Parses TSV fallback lines from `raw.response` if `groups` is absent.
 * @param {string} responseText
 * @param {number} now
 * @returns {Array<object>|null}
 */
function parseTsvFallback(responseText, now) {
  const lines = responseText
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.includes('\t'));

  if (lines.length === 0) {
    return null;
  }

  const groupMap = new Map();
  for (const line of lines) {
    const [groupName, bucketName, pctText, resetRaw] = line.split('\t');
    if (!groupName || !bucketName || !pctText) continue;

    const pctMatch = pctText.match(/(\d+(?:\.\d+)?)\s*%/);
    if (!pctMatch) continue;

    const remainingPercent = Math.min(100, Math.max(0, Math.round(Number(pctMatch[1]))));
    const remainingFraction = remainingPercent / 100;
    const window = /weekly/i.test(bucketName)
      ? 'weekly'
      : /5[\s-]?h|five\s+hour/i.test(bucketName)
        ? '5h'
        : bucketName.toLowerCase();

    const resetTime = resetRaw && !Number.isNaN(Date.parse(resetRaw)) ? resetRaw : null;
    const resetInMs = resetTime ? Math.max(0, Date.parse(resetTime) - now) : null;

    if (!groupMap.has(groupName)) {
      groupMap.set(groupName, {
        name: groupName,
        shortName: shortenGroupName(groupName),
        description: null,
        buckets: [],
      });
    }

    groupMap.get(groupName).buckets.push({
      id: `${shortenGroupName(groupName).toLowerCase()}-${window}`,
      name: bucketName,
      window,
      remainingFraction,
      remainingPercent,
      resetTime,
      resetInMs,
      resetCountdown: formatCountdown(resetInMs),
      resetCountdownCompact: formatCountdown(resetInMs, { compact: true }),
    });
  }

  return groupMap.size > 0 ? Array.from(groupMap.values()) : null;
}

/**
 * Picks the most constrained bucket for compact display (lowest remaining %, preferring 5h on tie).
 * @param {Array<object>} buckets
 * @returns {object|null}
 */
function pickPrimaryBucket(buckets) {
  if (!buckets.length) return null;
  return [...buckets].sort((a, b) => {
    if (a.remainingPercent !== b.remainingPercent) {
      return a.remainingPercent - b.remainingPercent;
    }
    if (a.window === '5h' && b.window !== '5h') return -1;
    if (b.window === '5h' && a.window !== '5h') return 1;
    return 0;
  })[0];
}

/**
 * Defensively parses `agy usage --json` output into a normalized structure.
 * @param {unknown} raw
 * @param {object} [options]
 * @param {number} [options.now=Date.now()]
 * @returns {object}
 */
export function parseUsage(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Unexpected JSON shape from "agy usage --json": expected a JSON object.');
  }

  if (typeof raw.status === 'string' && raw.status.toUpperCase() !== 'SUCCESS') {
    const detail = raw.error || raw.message || raw.response || `status "${raw.status}"`;
    throw new Error(`Antigravity usage unavailable: ${detail}`);
  }

  if (raw.error) {
    throw new Error(`Antigravity usage error: ${String(raw.error)}`);
  }

  const dataNode = raw.command?.data ?? raw.data ?? raw;
  let rawGroups = Array.isArray(dataNode?.groups) ? dataNode.groups : null;

  if (!rawGroups && typeof raw.response === 'string') {
    if (/api[- ]?key|not signed in|sign in/i.test(raw.response)) {
      throw new Error(`Antigravity quota unavailable: ${raw.response.trim()}`);
    }
    const tsvGroups = parseTsvFallback(raw.response, now);
    if (tsvGroups) {
      return finalizeParsed(tsvGroups, dataNode?.description ?? null, now);
    }
  }

  if (!rawGroups) {
    throw new Error(
      'Unexpected JSON shape from "agy usage --json": missing "command.data.groups" array.'
    );
  }

  if (rawGroups.length === 0) {
    const hint =
      (typeof dataNode?.description === 'string' && dataNode.description.trim()) ||
      (typeof raw.response === 'string' && raw.response.trim()) ||
      'No quota groups returned (you may be in an API-key-only or signed-out session).';
    throw new Error(hint);
  }

  const groups = rawGroups.map((group) => {
    const name = String(group?.name || 'Unknown Group');
    const rawBuckets = Array.isArray(group?.buckets) ? group.buckets : [];

    const buckets = rawBuckets.map((bucket) => {
      const remainingFraction = extractRemainingFraction(bucket);
      if (remainingFraction === null) {
        throw new Error(
          `Unexpected bucket shape in "${name}": missing "remaining_fraction" number.`
        );
      }
      const remainingPercent = Math.round(remainingFraction * 100);
      const resetTime =
        typeof bucket.reset_time === 'string' && !Number.isNaN(Date.parse(bucket.reset_time))
          ? bucket.reset_time
          : null;
      const resetInMs = resetTime ? Math.max(0, Date.parse(resetTime) - now) : null;

      return {
        id: String(bucket.id || `${shortenGroupName(name).toLowerCase()}-${bucket.window || 'quota'}`),
        name: String(bucket.name || bucket.window || 'Quota'),
        window: String(bucket.window || 'unknown'),
        remainingFraction,
        remainingPercent,
        resetTime,
        resetInMs,
        resetCountdown: formatCountdown(resetInMs),
        resetCountdownCompact: formatCountdown(resetInMs, { compact: true }),
      };
    });

    return {
      name,
      shortName: shortenGroupName(name),
      description: typeof group?.description === 'string' ? group.description : null,
      buckets,
    };
  });

  return finalizeParsed(
    groups,
    typeof dataNode?.description === 'string' ? dataNode.description : null,
    now
  );
}

/**
 * Adds summary fields (primaryBucket, minRemainingPercent, lowestPercent) to parsed groups.
 * @param {Array<object>} groups
 * @param {string|null} description
 * @param {number} now
 * @returns {object}
 */
function finalizeParsed(groups, description, now) {
  let lowestPercent = 100;

  const enrichedGroups = groups.map((group) => {
    const primaryBucket = pickPrimaryBucket(group.buckets);
    const minRemainingPercent = group.buckets.length
      ? Math.min(...group.buckets.map((b) => b.remainingPercent))
      : 100;

    if (group.buckets.length && minRemainingPercent < lowestPercent) {
      lowestPercent = minRemainingPercent;
    }

    return {
      ...group,
      minRemainingPercent,
      primaryBucket,
    };
  });

  return {
    status: 'ok',
    fetchedAt: new Date(now).toISOString(),
    description,
    lowestPercent,
    groups: enrichedGroups,
  };
}

/**
 * Filters parsed quota groups by a case-insensitive substring match against
 * group name, shortName, or description, and recalculates `lowestPercent`.
 * @param {object} parsed
 * @param {string} modelFilter
 * @returns {object}
 */
export function filterGroups(parsed, modelFilter) {
  const needle = String(modelFilter || '').trim().toLowerCase();
  if (!needle) {
    return parsed;
  }

  const matched = parsed.groups.filter((group) => {
    const haystack = [group.name, group.shortName, group.description]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });

  if (matched.length === 0) {
    const available = parsed.groups.map((g) => g.name).join(', ');
    throw new Error(`No model groups matched "${modelFilter}". Available: ${available}`);
  }

  const buckets = matched.flatMap((g) => g.buckets);
  const lowestPercent = buckets.length
    ? Math.min(...buckets.map((b) => b.remainingPercent))
    : 100;

  return {
    ...parsed,
    lowestPercent,
    groups: matched,
  };
}
