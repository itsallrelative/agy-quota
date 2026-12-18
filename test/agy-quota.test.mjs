import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseUsage, formatCountdown } from '../src/parse.mjs';
import { formatTable, formatCompact, formatJson } from '../src/format.mjs';
import { fetchUsage } from '../src/fetch.mjs';
import { run } from '../src/cli.mjs';

const NOW = Date.parse('2026-12-18T22:00:00Z');

const LIVE_FIXTURE = {
  conversation_id: '',
  status: 'SUCCESS',
  response:
    'Gemini Models\tWeekly Limit Remaining\t88%\t2026-12-22T15:00:00Z\n' +
    'Gemini Models\tFive Hour Limit Remaining\t78%\t2026-12-19T00:14:00Z\n' +
    'Claude and GPT models\tWeekly Limit Remaining\t100%\t\n' +
    'Claude and GPT models\tFive Hour Limit Remaining\t42%\t2026-12-19T02:05:00Z\n',
  command: {
    name: 'usage',
    data: {
      description: 'Within each group, models share a weekly limit and a 5-hour limit.',
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: Gemini Neon, Gemini Carbon',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.8846,
              reset_time: '2026-12-22T15:00:00Z',
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.7812,
              reset_time: '2026-12-19T00:14:00Z',
            },
          ],
        },
        {
          name: 'Claude and GPT models',
          description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 1,
            },
            {
              id: '3p-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.421,
              reset_time: '2026-12-19T02:05:00Z',
            },
          ],
        },
      ],
    },
  },
};

function makeStreams(isTTY = false) {
  let out = '';
  let err = '';
  return {
    stdout: {
      isTTY,
      write(chunk) {
        out += chunk;
      },
    },
    stderr: {
      write(chunk) {
        err += chunk;
      },
    },
    getOut: () => out,
    getErr: () => err,
  };
}

describe('formatCountdown', () => {
  it('formats days, hours, minutes, and edge cases', () => {
    assert.equal(formatCountdown(null), null);
    assert.equal(formatCountdown(0), 'now');
    assert.equal(formatCountdown(-1000), 'now');
    assert.equal(formatCountdown(30_000), '<1m');
    assert.equal(formatCountdown(45 * 60_000), '45m');
    assert.equal(formatCountdown((2 * 60 + 14) * 60_000), '2h 14m');
    assert.equal(formatCountdown((2 * 60 + 14) * 60_000, { compact: true }), '2h14m');
    assert.equal(formatCountdown((4 * 60 + 5) * 60_000, { compact: true }), '4h05m');
    assert.equal(formatCountdown((3 * 24 + 17) * 60 * 60_000), '3d 17h');
    assert.equal(formatCountdown((3 * 24 + 17) * 60 * 60_000, { compact: true }), '3d17h');
    assert.equal(formatCountdown(2 * 24 * 60 * 60_000), '2d');
  });
});

describe('parseUsage', () => {
  it('parses live agy usage --json structure accurately', () => {
    const parsed = parseUsage(LIVE_FIXTURE, { now: NOW });
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.lowestPercent, 42);
    assert.equal(parsed.groups.length, 2);

    const [gemini, claude] = parsed.groups;
    assert.equal(gemini.shortName, 'Gemini');
    assert.equal(gemini.minRemainingPercent, 78);
    assert.equal(gemini.primaryBucket.window, '5h');
    assert.equal(gemini.primaryBucket.resetCountdown, '2h 14m');
    assert.equal(gemini.primaryBucket.resetCountdownCompact, '2h14m');

    assert.equal(claude.shortName, 'Claude');
    assert.equal(claude.minRemainingPercent, 42);
    assert.equal(claude.primaryBucket.resetCountdownCompact, '4h05m');
    assert.equal(claude.buckets[0].resetTime, null);
    assert.equal(claude.buckets[0].resetCountdown, null);
  });

  it('falls back to TSV response when command.data.groups is absent', () => {
    const tsvOnly = {
      status: 'SUCCESS',
      response: LIVE_FIXTURE.response,
    };
    const parsed = parseUsage(tsvOnly, { now: NOW });
    assert.equal(parsed.groups.length, 2);
    assert.equal(parsed.lowestPercent, 42);
  });

  it('throws clear errors for error status, API-key-only sessions, or bad shapes', () => {
    assert.throws(
      () => parseUsage({ status: 'ERROR', error: 'Not signed in' }),
      /Not signed in/
    );
    assert.throws(
      () => parseUsage({ status: 'SUCCESS', response: 'Quota is not available for API key sessions.' }),
      /API key/i
    );
    assert.throws(
      () => parseUsage({ status: 'SUCCESS', command: { data: { groups: [] } } }),
      /No quota groups/
    );
    assert.throws(() => parseUsage(null), /expected a JSON object/);
  });
});

describe('formatters', () => {
  it('renders compact single-line output', () => {
    const parsed = parseUsage(LIVE_FIXTURE, { now: NOW });
    assert.equal(formatCompact(parsed), 'Gemini 78% (2h14m) · Claude 42% (4h05m)');
  });

  it('renders terminal table with and without color and shows low-quota warning', () => {
    const lowFixture = structuredClone(LIVE_FIXTURE);
    lowFixture.command.data.groups[1].buckets[1].remaining_fraction = 0.12;
    const parsed = parseUsage(lowFixture, { now: NOW });

    const plain = formatTable(parsed, { color: false, warn: 20 });
    assert.match(plain, /Antigravity Quota/);
    assert.match(plain, /Gemini Models/);
    assert.match(plain, /5-hour/);
    assert.match(plain, /78%/);
    assert.match(plain, /12%/);
    assert.match(plain, /Warning: quota below 20% threshold \(lowest: 12%\)/);
    assert.equal(plain.includes('\x1b['), false);

    const colored = formatTable(parsed, { color: true, warn: 20 });
    assert.equal(colored.includes('\x1b[32m'), true); // green > 50%
    assert.equal(colored.includes('\x1b[31m'), true); // red < 20%
  });

  it('renders valid normalized JSON', () => {
    const parsed = parseUsage(LIVE_FIXTURE, { now: NOW });
    const jsonOut = JSON.parse(formatJson(parsed));
    assert.equal(jsonOut.lowestPercent, 42);
    assert.equal(jsonOut.groups.length, 2);
  });
});

describe('fetchUsage & CLI run()', () => {
  it('reads --mock JSON snapshot and handles missing/invalid mock files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agy-quota-test-'));
    try {
      const validPath = join(dir, 'usage.json');
      await writeFile(validPath, JSON.stringify(LIVE_FIXTURE), 'utf8');

      const data = await fetchUsage({ mockPath: validPath });
      assert.equal(data.status, 'SUCCESS');

      await assert.rejects(
        () => fetchUsage({ mockPath: join(dir, 'missing.json') }),
        /Mock file not found/
      );

      const badPath = join(dir, 'bad.json');
      await writeFile(badPath, '{not-json', 'utf8');
      await assert.rejects(() => fetchUsage({ mockPath: badPath }), /Invalid JSON/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('returns exit code 0 when above --warn and 1 when below --warn', async () => {
    const streamsOk = makeStreams();
    const codeOk = await run(['--compact', '--warn', '20'], {
      fetchFn: async () => LIVE_FIXTURE,
      nowFn: () => NOW,
      ...streamsOk,
    });
    assert.equal(codeOk, 0);
    assert.equal(streamsOk.getOut().trim(), 'Gemini 78% (2h14m) · Claude 42% (4h05m)');

    const streamsWarn = makeStreams();
    const codeWarn = await run(['--compact', '--warn', '50'], {
      fetchFn: async () => LIVE_FIXTURE,
      nowFn: () => NOW,
      ...streamsWarn,
    });
    assert.equal(codeWarn, 1);
  });

  it('handles --help, --version, unknown flags, and fetch errors cleanly', async () => {
    const helpStreams = makeStreams();
    assert.equal(await run(['--help'], helpStreams), 0);
    assert.match(helpStreams.getOut(), /Usage: agy-quota/);

    const verStreams = makeStreams();
    assert.equal(await run(['--version'], verStreams), 0);
    assert.match(verStreams.getOut().trim(), /^\d+\.\d+\.\d+$/);

    const badArgStreams = makeStreams();
    assert.equal(await run(['--nope'], badArgStreams), 2);
    assert.match(badArgStreams.getErr(), /Unknown option: --nope/);

    const errStreams = makeStreams();
    const codeErr = await run([], {
      fetchFn: async () => {
        throw new Error('The "agy" binary was not found in PATH.');
      },
      ...errStreams,
    });
    assert.equal(codeErr, 1);
    assert.match(errStreams.getErr(), /not found in PATH/);
  });
});

describe('--model filter', () => {
  it('filters case-insensitively across compact, table, json, and warn', async () => {
    const streams = makeStreams();
    const code = await run(['--model', 'gemini', '--compact', '--warn', '50'], {
      fetchFn: async () => LIVE_FIXTURE,
      nowFn: () => NOW,
      ...streams,
    });
    // Claude is 42% (< 50), but Gemini is 78% (>= 50), so filtered --warn passes with 0.
    assert.equal(code, 0);
    assert.equal(streams.getOut().trim(), 'Gemini 78% (2h14m)');

    const jsonStreams = makeStreams();
    assert.equal(
      await run(['--model', 'CLAUDE', '--json'], {
        fetchFn: async () => LIVE_FIXTURE,
        nowFn: () => NOW,
        ...jsonStreams,
      }),
      0
    );
    const parsed = JSON.parse(jsonStreams.getOut());
    assert.equal(parsed.groups.length, 1);
    assert.equal(parsed.groups[0].shortName, 'Claude');
  });

  it('exits with code 1 and clear error when no models match', async () => {
    const streams = makeStreams();
    const code = await run(['--model', 'llama'], {
      fetchFn: async () => LIVE_FIXTURE,
      nowFn: () => NOW,
      ...streams,
    });
    assert.equal(code, 1);
    assert.match(streams.getErr(), /No model groups matched "llama"/);
  });
});

describe('--delta burn-rate tracking', () => {
  it('omits delta on first run, shows -X% on second run, and skips stale upward resets', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agy-quota-delta-'));
    const stateFile = join(dir, 'state', 'last.json');

    try {
      // 1st run: no prior snapshot -> delta omitted in compact & table, null in json
      const s1 = makeStreams();
      assert.equal(
        await run(['--delta', '--compact', '--state-file', stateFile], {
          fetchFn: async () => LIVE_FIXTURE,
          nowFn: () => NOW,
          ...s1,
        }),
        0
      );
      assert.equal(s1.getOut().trim(), 'Gemini 78% (2h14m) · Claude 42% (4h05m)');

      // 2nd run: Gemini drops 78% -> 74% (-4%), Claude stays 42% (0%)
      const secondFixture = structuredClone(LIVE_FIXTURE);
      secondFixture.command.data.groups[0].buckets[1].remaining_fraction = 0.74;

      const s2 = makeStreams();
      assert.equal(
        await run(['--delta', '--compact', '--state-file', stateFile], {
          fetchFn: async () => secondFixture,
          nowFn: () => NOW,
          ...s2,
        }),
        0
      );
      assert.equal(s2.getOut().trim(), 'Gemini 74% (-4%) (2h14m) · Claude 42% (0%) (4h05m)');

      // 3rd run: JSON output includes delta fields
      const s3 = makeStreams();
      assert.equal(
        await run(['--delta', '--json', '--state-file', stateFile], {
          fetchFn: async () => secondFixture,
          nowFn: () => NOW,
          ...s3,
        }),
        0
      );
      const jsonOut = JSON.parse(s3.getOut());
      assert.equal(jsonOut.groups[0].delta, 0);
      assert.equal(jsonOut.groups[0].buckets[1].delta, 0);

      // 4th run: Upward reset (weekly 88% -> 100%, 5h 74% -> 100% with new reset_time) -> delta is null and omitted
      const resetFixture = structuredClone(secondFixture);
      resetFixture.command.data.groups[0].buckets[0].remaining_fraction = 1;
      resetFixture.command.data.groups[0].buckets[0].reset_time = '2026-12-26T00:00:00Z';
      resetFixture.command.data.groups[0].buckets[1].remaining_fraction = 1;
      resetFixture.command.data.groups[0].buckets[1].reset_time = '2026-12-19T05:00:00Z';

      const s4 = makeStreams();
      assert.equal(
        await run(['--delta', '--compact', '--model', 'gemini', '--state-file', stateFile], {
          fetchFn: async () => resetFixture,
          nowFn: () => NOW,
          ...s4,
        }),
        0
      );
      assert.equal(s4.getOut().trim(), 'Gemini 100% (7h00m)');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
