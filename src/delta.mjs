import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export function getDefaultStateFile() {
  return join(homedir(), '.cache', 'agy-quota', 'last.json');
}

/**
 * Reads the previous normalized snapshot from disk, returning null if missing or unreadable.
 * @param {string} stateFile
 * @returns {Promise<object|null>}
 */
export async function readSnapshot(stateFile) {
  try {
    const raw = await readFile(stateFile, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Writes the current normalized snapshot to disk, creating parent directories if needed.
 * @param {string} stateFile
 * @param {object} snapshot
 * @returns {Promise<void>}
 */
export async function writeSnapshot(stateFile, snapshot) {
  await mkdir(dirname(stateFile), { recursive: true });
  await writeFile(stateFile, JSON.stringify(snapshot, null, 2), 'utf8');
}

/**
 * Finds a matching previous bucket by id or window.
 * @param {object|undefined} prevGroup
 * @param {object} bucket
 * @returns {object|undefined}
 */
function findPrevBucket(prevGroup, bucket) {
  if (!prevGroup || !Array.isArray(prevGroup.buckets)) return undefined;
  return (
    prevGroup.buckets.find((b) => b.id === bucket.id) ??
    prevGroup.buckets.find((b) => b.window === bucket.window)
  );
}

/**
 * Attaches `delta` fields to each bucket and group by comparing against a previous snapshot.
 * Ignores stale comparisons when the reset timestamp changed or quota reset upward.
 * @param {object} parsed
 * @param {object|null} prevSnapshot
 * @returns {object}
 */
export function applyDelta(parsed, prevSnapshot) {
  const prevGroups = Array.isArray(prevSnapshot?.groups) ? prevSnapshot.groups : null;

  const groups = parsed.groups.map((group) => {
    const prevGroup = prevGroups
      ? prevGroups.find((g) => g.name === group.name || g.shortName === group.shortName)
      : undefined;

    const buckets = group.buckets.map((bucket) => {
      const prevBucket = findPrevBucket(prevGroup, bucket);
      let delta = null;

      if (prevBucket && typeof prevBucket.remainingPercent === 'number') {
        const resetChanged =
          Boolean(prevBucket.resetTime && bucket.resetTime && prevBucket.resetTime !== bucket.resetTime);
        const resetUpward = bucket.remainingPercent > prevBucket.remainingPercent;

        if (!resetChanged && !resetUpward) {
          delta = bucket.remainingPercent - prevBucket.remainingPercent;
        }
      }

      return {
        ...bucket,
        delta,
      };
    });

    const primaryBucket = group.primaryBucket
      ? buckets.find((b) => b.id === group.primaryBucket.id) ?? buckets[0] ?? null
      : null;

    return {
      ...group,
      delta: primaryBucket ? primaryBucket.delta : null,
      primaryBucket,
      buckets,
    };
  });

  return {
    ...parsed,
    groups,
  };
}
