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

test('a middle-of-response gap survives ordinary sample and trace eviction', () => {
  const h = harness();
  h.session.start();
  for (let i = 1; i < 21; i++) h.advance(1000, i);
  h.session.noteEvent({ event: 'signals', tracked: true, enabled: true, chatPage: true,
    busy: false, idle: false, button: false, globalControls: 0, ms: 123 });
  h.advance(1000, 21);
  h.session.noteEvent({ event: 'health', state: 'recovering', code: 'controls_missing', attempts: 1 });
  h.advance(1000, 22);
  h.session.noteEvent({ event: 'selector_update', previousRevision: 'old', selectorRevision: 'new' });
  h.advance(1000, 23);
  h.session.noteEvent({ event: 'signals', tracked: true, enabled: true, chatPage: true, busy: true, idle: false });
  h.advance(1000, 24);
  for (let i = 25; i < 250; i++) {
    h.session.noteEvent({ event: 'route_event', changed: false });
    h.advance(1000, i);
  }
  const report = h.session.finish();
  assert.ok(report.droppedSamples > 0 && report.droppedEvents > 0);
  assert.ok(!report.samples.some(s => s.value === 21));
  const gap = report.checkpoints.find(c => c.kind === 'controls_gap');
  assert.equal(gap.event.globalControls, 0);
  assert.equal(gap.event.detectorMs, 123);
  assert.equal(gap.before.value, 20);
  assert.equal(gap.after.value, 21);
  assert.equal(gap.after.selectorSet, 0);
  assert.equal(report.checkpoints.find(c => c.kind === 'controls_restored').after.value, 24);
  assert.ok(report.checkpoints.some(c => c.kind === 'detection_failure'));
  assert.ok(report.checkpoints.some(c => c.kind === 'selector_update'));
  assert.equal(h.active(), false);
});

test('checkpoint budget is bounded with explicit omissions', () => {
  const h = harness();
  h.session.start();
  for (let i = 0; i < 40; i++) {
    h.session.noteEvent({ event: 'health', code: 'controls_missing', attempts: i });
    h.advance(1000, i);
  }
  const report = h.session.finish();
  assert.equal(report.checkpoints.length, 16);
  assert.equal(report.droppedCheckpoints, 24);
  assert.equal(report.checkpoints[0].event.attempts, 0);
  assert.equal(report.checkpoints.at(-1).event.attempts, 39);
});

test('clipboard compaction preserves exception evidence and valid UTF-8 JSON with explicit omissions', () => {
  const { prepareClipboardReport, utf8Bytes, CLIPBOARD_LIMIT } = require('../diagnostics.js');
  const selectors = { local: ['button[aria-label="停止"]'], server: [], builtIn: [] };
  const makeFrame = (ms, size = 1800) => ({ ms, selectorSet: 0,
    status: { code: 'controls_missing', selectorRevision: 'old' },
    signals: { tracked: true, busy: false, idle: false, buttonState: 'invalid-element' },
    detectorControls: { globalControls: 0, scopedControls: 0 },
    dom: { controls: [{ label: '停止', iconPath: '中'.repeat(size) }], matches: { local: [[0,0]] } } });
  const frames = Array.from({ length: 48 }, (_, index) => makeFrame(index));
  const report = { format: 3, extensionVersion: '2.0.35', phase: 'finished', heardSound: 'heard',
    samples: frames, selectorSets: [selectors], timeline: [{ event: 'response_start', ms: 1 },
      { event: 'health', code: 'controls_missing', ms: 25 }, { event: 'response_end', ms: 47 },
      { event: 'sound', outcome: 'started', ms: 48 }],
    checkpoints: [{ kind: 'controls_gap', event: { event: 'signals', globalControls: 0, ms: 25 },
      before: frames[24], after: frames[25] }], droppedSamples: 100 };
  const result = prepareClipboardReport(report);
  const out = JSON.parse(result.text);
  assert.equal(result.compact, true);
  assert.ok(utf8Bytes(result.text) <= CLIPBOARD_LIMIT);
  assert.equal(utf8Bytes('停止😀'), 10);
  assert.equal(out.checkpoints[0].kind, 'controls_gap');
  assert.equal(out.checkpoints[0].event.globalControls, 0);
  assert.equal(out.checkpoints[0].after.dom.controls[0].label, '停止');
  assert.equal(out.selectorSets[out.checkpoints[0].after.selectorSet].local[0], selectors.local[0]);
  assert.ok(out.timeline.some(e => e.event === 'response_end'));
  assert.ok(out.timeline.some(e => e.outcome === 'started'));
  assert.ok(out.export.omittedSamples > 0);
  assert.equal(out.droppedSamples, 100);
  assert.equal(report.samples.length, 48);
  const tiny = prepareClipboardReport(report, 1024);
  assert.ok(utf8Bytes(tiny.text) <= 1024);
  assert.equal(JSON.parse(tiny.text).checkpoints[0].kind, 'controls_gap');
  const small = { format: 3, samples: [] };
  assert.deepEqual(JSON.parse(prepareClipboardReport(small).text), small);
  assert.equal(prepareClipboardReport(small).compact, false);
});
