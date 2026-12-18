import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;

/**
 * Safely parses a JSON string, throwing a descriptive error on failure.
 * @param {string} raw
 * @param {string} source
 * @returns {unknown}
 */
function safeJsonParse(raw, source) {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`Empty output from ${source}.`);
  }
  try {
    return JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Invalid JSON from ${source}: ${err.message}`);
  }
}

/**
 * Runs `agy usage --json` via child_process.execFile or reads a mock JSON file.
 * @param {object} [options]
 * @param {number} [options.timeout=10000]
 * @param {string|null} [options.mockPath=null]
 * @returns {Promise<unknown>}
 */
export async function fetchUsage({ timeout = DEFAULT_TIMEOUT_MS, mockPath = null } = {}) {
  if (mockPath) {
    let contents;
    try {
      contents = await readFile(mockPath, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') {
        throw new Error(`Mock file not found: ${mockPath}`);
      }
      throw new Error(`Failed to read mock file "${mockPath}": ${err.message}`);
    }
    return safeJsonParse(contents, mockPath);
  }

  return new Promise((resolve, reject) => {
    const child = execFile(
      'agy',
      ['usage', '--json'],
      { timeout, maxBuffer: MAX_BUFFER_BYTES },
      (err, stdout, stderr) => {
        if (err) {
          if (err.code === 'ENOENT') {
            reject(
              new Error(
                'The "agy" binary was not found in PATH. Install Antigravity CLI and ensure "agy" is available.'
              )
            );
            return;
          }

          if (err.killed || err.signal === 'SIGTERM' || err.code === 'ETIMEDOUT') {
            reject(new Error(`"agy usage --json" timed out after ${timeout}ms.`));
            return;
          }

          // If agy returned structured JSON on stdout despite a non-zero exit code,
          // pass it along so parseUsage can surface the structured error message.
          if (stdout && stdout.trim().startsWith('{')) {
            try {
              resolve(JSON.parse(stdout.trim()));
              return;
            } catch {
              // Fall through to generic error below.
            }
          }

          const detail = (stderr || stdout || err.message || '').trim();
          reject(
            new Error(
              detail
                ? `"agy usage --json" failed: ${detail}`
                : `"agy usage --json" exited with code ${err.code ?? 'unknown'}.`
            )
          );
          return;
        }

        try {
          resolve(safeJsonParse(stdout, 'agy usage --json'));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );

    // Close stdin immediately so agy never blocks on interactive prompts.
    child.stdin?.end();
  });
}
