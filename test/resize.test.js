import test from 'node:test';
import assert from 'node:assert/strict';
import { coalesceResize } from '../lib/resize.js';

test('queued resizes collapse into one job that uses the latest geometry', () => {
  const jobs = [];
  const widths = [];
  let width = 80;
  const request = coalesceResize(job => jobs.push(job), () => widths.push(width));

  request();
  width = 100;
  request();
  width = 120;
  request();

  assert.equal(jobs.length, 1);
  jobs.shift()();
  assert.deepEqual(widths, [120]);
});

test('a running resize allows one follow-up without blocking queued tab work', async () => {
  let queue = Promise.resolve();
  const enqueue = job => { queue = queue.then(job); };
  let release;
  const firstResize = new Promise(resolve => { release = resolve; });
  const calls = [];
  let width = 80;
  const request = coalesceResize(enqueue, () => {
    calls.push(width);
    if (calls.length === 1) return firstResize;
  });

  request();
  await Promise.resolve();
  assert.deepEqual(calls, [80]);

  enqueue(() => calls.push('tab'));
  width = 100;
  request();
  width = 120;
  request();
  width = 140;
  request();

  try {
    assert.deepEqual(calls, [80]);
  } finally {
    release();
  }
  await queue;
  assert.deepEqual(calls, [80, 'tab', 140]);
});
