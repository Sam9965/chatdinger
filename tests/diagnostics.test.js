'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSession, MAX_MS, MAX_SAMPLES } = require('../diagnostics.js');

function harness() {
  let time = 0, value = 0, tick, observer;
  const window = {
    setInterval(fn) { tick = fn; return 1; },
    clearInterval() { tick = null; },
    setTimeout() { return 2; },
    clearTimeout() {},
    MutationObserver: class {
      constructor(fn) { observer = fn; }
      observe() {}
      disconnect() { observer = null; }
    }
  };
  const session = createSession({ window, document: { documentElement: {} },
    now: () => time, capture: () => ({ value, selectors: { local: ['#local'], server: [], builtIn: [] } }), finalEvidence: () => ({ done: true }) });
  return { session, advance(ms, next = value) { time += ms; value = next; tick?.(); },
    active: () => !!tick && !!observer };
}

test('record only on demand; deduplicate unchanged frames; preserve first and latest samples', () => {
  const h = harness();
  assert.equal(h.active(), false);
  assert.equal(h.session.start().phase, 'recording');
  h.advance(1000);
  assert.equal(h.session.status().sampleCount, 1);
  assert.equal(h.session.start().sampleCount, 1);
  for (let i = 1; i < 80; i++) h.advance(1000, i);
  const report = h.session.finish('user_finished', 'not_heard');
  assert.equal(report.phase, 'finished');
  assert.equal(report.heardSound, 'not_heard');
  assert.equal(report.samples.length, MAX_SAMPLES);
  assert.equal(report.samples[0].value, 0);
  assert.equal(report.samples.at(-1).value, 79);
  assert.ok(report.droppedSamples > 0);
  assert.deepEqual(report.finalEvidence, { done: true });
  assert.equal(report.selectorSets.length, 1);
  assert.ok(report.samples.every(sample => sample.selectorSet === 0 && !sample.selectors));
  assert.equal(h.active(), false);
  assert.equal(h.session.finish().samples.length, MAX_SAMPLES);
  assert.equal(h.session.discard().phase, 'idle');
});

test('recording expires automatically and can be copied without starting again', () => {
  const h = harness();
  h.session.start();
  h.advance(MAX_MS);
  assert.equal(h.session.status().reason, 'time_limit');
  assert.equal(h.active(), false);
  assert.equal(h.session.finish('user_finished', 'heard').heardSound, 'heard');
  assert.equal(h.session.start().phase, 'recording');
  assert.equal(h.session.status().sampleCount, 1);
  h.session.discard();
  assert.equal(h.active(), false);
});
