(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ChatDingerDiagnostics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_MS = 45 * 60 * 1000;
  const MAX_SAMPLES = 48;
  const KEEP_FIRST = 8;
  const POLL_MS = 1000;
  const MIN_SAMPLE_MS = 400;
  const OBSERVATIONS = new Set(['heard', 'not_heard', 'unsure']);
  const SAFE_LABEL = /^(?:stop(?: generating| streaming)?|send(?: message| prompt)?|start voice(?: mode| chat| conversation)?|use voice mode|voice|dictate|start dictation|working|thinking|cancel|stoppen|senden|sprachchat starten|停止(?:生成|產生|产生|回應|回应|回覆|回复)?|发送(?:消息|提示)?|發送(?:訊息|消息|提示)?|傳送(?:訊息|消息|提示)?|开始语音(?:模式|对话|聊天)?|開始語音(?:模式|對話|聊天)?|思考中|正在思考|取消)$/i;
  const SAFE_CLASS = /^(?:size-token-|bg-|text-|composer-|wm-composer-|cursor-|rounded-|focus-visible:|shrink-|items-|justify-|icon-|p-|w-|h-|gap-|flex$|hidden$|inline-flex$)[a-zA-Z0-9_:./-]*$/;
  function query(root, selector) {
    try { return Array.from(root.querySelectorAll(selector)); } catch { return []; }
  }
  function safeLabel(value) {
    if (!value) return null;
    return SAFE_LABEL.test(value.trim()) ? value.trim() : '[other label]';
  }
  function describe(node, classify, visible) {
    const attr = name => node.getAttribute(name);
    const label = attr('aria-label');
    const testId = attr('data-testid');
    const id = attr('id');
    const classes = (attr('class') || '').split(/\s+/).filter(value => value.length <= 64 && SAFE_CLASS.test(value)).slice(0, 12);
    const path = node.querySelector('svg path')?.getAttribute('d');
    return {
      tag: node.tagName.toLowerCase(), visible: visible(node),
      label: safeLabel(label), labelLength: label?.length || 0,
      id: id && /^(?:composer-submit-button|prompt-textarea|mobile-composer-prompt)$/.test(id) ? id : id ? '[other id]' : null,
      testId: testId && /^(?:[a-z-]*(?:send|stop|speech|composer|voice|dictation|image-generation)[a-z-]*)$/i.test(testId) && testId.length <= 64 ? testId : testId ? '[other test id]' : null,
      classes, attributes: ['data-composer-submit','data-stop-generating','data-start-voice','data-send-label','data-stop-label','data-state','aria-busy','disabled','hidden'].filter(name => node.hasAttribute(name)),
      sendLabel: safeLabel(attr('data-send-label')), stopLabel: safeLabel(attr('data-stop-label')),
      ariaBusy: attr('aria-busy') === 'true',
      iconPath: path && path.length <= 512 && /^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/.test(path) ? path : null,
      ...classify(node)
    };
  }

  // Inspect likely controls independently of effective rules. Never read
  // textContent, innerHTML, input values, URLs or arbitrary attributes.
  function captureControls(document, sources, detectorApi, classify) {
    const { visible, EDITORS } = detectorApi;
    const editors = query(document, EDITORS).filter(visible);
    const roots = [...new Set(editors.map(node => node.closest('form, [data-composer-surface], [data-mobile-composer], [data-composer-footer-responsive]') || node.parentElement).filter(Boolean))];
    const candidates = new Set();
    const matches = {};
    for (const [source, rules] of Object.entries(sources)) {
      matches[source] = rules.map(rule => {
        const nodes = query(document, rule);
        const shown = nodes.filter(visible);
        for (const node of shown) if (node.matches('button, [role="button"]')) candidates.add(node);
        return [nodes.length, shown.length];
      });
    }
    const likely = query(document, 'button.size-token-button-composer, button[aria-label], [role="button"][aria-label]')
      .filter(node => visible(node) && (node.classList.contains('size-token-button-composer') || classify(node).isGenerating));
    likely.forEach(node => candidates.add(node));
    roots.forEach(root => query(root, 'button, [role="button"]').filter(visible).forEach(node => candidates.add(node)));
    const prioritized = [...candidates].sort((a,b) => Number(classify(b).isGenerating) - Number(classify(a).isGenerating));
    return {
      editorCount: editors.length, matches, candidateCount: candidates.size,
      controls: prioritized.slice(0, 16).map(node => ({ ...describe(node, classify, visible),
        inComposer: roots.some(root => root.contains(node)) })),
      statusMarkers: query(document, '[role="status"][aria-busy], [role="progressbar"], [aria-label="Working"], [data-testid*="image-generation"]')
        .filter(visible).slice(0, 8).map(node => ({
          role: node.getAttribute('role') === 'progressbar' ? 'progressbar' : node.getAttribute('role') === 'status' ? 'status' : 'other',
          label: safeLabel(node.getAttribute('aria-label')), ariaBusy: node.getAttribute('aria-busy') === 'true'
        }))
    };
  }

  function createSession({ window, document, capture, finalEvidence, now = Date.now }) {
    let record = null, interval = null, pending = null, observer = null, lastSampleAt = 0, lastKey = null;

    function clearTimers() {
      if (interval !== null) window.clearInterval(interval);
      if (pending !== null) window.clearTimeout(pending);
      interval = pending = null;
      observer?.disconnect();
      observer = null;
    }

    function sample(force = false) {
      if (record?.phase !== 'recording') return;
      lastSampleAt = now();
      let snapshot;
      try { snapshot = capture(record.startedAt); } catch { snapshot = { error: 'capture_failed' }; }
      const key = JSON.stringify(snapshot);
      if (!force && key === lastKey) return;
      lastKey = key;
      if (record.samples.length >= MAX_SAMPLES) {
        record.samples.splice(KEEP_FIRST, 1);
        record.droppedSamples++;
      }
      record.samples.push({ ms: Math.max(0, now() - record.startedAt), ...snapshot });
    }

    function finish(reason = 'user_finished', observation) {
      if (!record) return null;
      if (record.phase === 'recording') {
        sample(true);
        clearTimers();
        record.phase = 'finished';
        record.endedAt = now();
        record.reason = reason;
        try { record.finalEvidence = finalEvidence(record.startedAt); } catch { record.finalEvidence = { error: 'evidence_unavailable' }; }
        // Keep rule definitions once per distinct source configuration. Match
        // arrays in each sample use the same order as its selectorSet entry.
        const keys = new Map();
        record.selectorSets = [];
        for (const entry of record.samples) {
          if (!entry.selectors) continue;
          const key = JSON.stringify(entry.selectors);
          if (!keys.has(key)) {
            keys.set(key, record.selectorSets.length);
            record.selectorSets.push(entry.selectors);
          }
          entry.selectorSet = keys.get(key);
          delete entry.selectors;
        }
      }
      if (OBSERVATIONS.has(observation)) record.heardSound = observation;
      return record;
    }

    function tick() {
      if (record?.phase !== 'recording') return;
      if (now() - record.startedAt >= MAX_MS) { finish('time_limit'); return; }
      sample();
    }

    function schedule() {
      if (record?.phase !== 'recording' || pending !== null) return;
      pending = window.setTimeout(() => {
        pending = null;
        tick();
      }, Math.max(0, MIN_SAMPLE_MS - (now() - lastSampleAt)));
    }

    function status() {
      if (record?.phase === 'recording' && now() - record.startedAt >= MAX_MS) finish('time_limit');
      return record ? {
        phase: record.phase, sampleCount: record.samples.length,
        elapsedMs: Math.max(0, (record.endedAt ?? now()) - record.startedAt),
        reason: record.reason || null, heardSound: record.heardSound
      } : { phase: 'idle' };
    }

    function start() {
      if (status().phase === 'recording') return status();
      clearTimers();
      record = { format: 2, phase: 'recording', startedAt: now(), heardSound: 'unsure', samples: [], droppedSamples: 0 };
      lastKey = null;
      sample(true);
      interval = window.setInterval(tick, POLL_MS);
      observer = new window.MutationObserver(schedule);
      observer.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true,
        attributeFilter: ['aria-label','data-testid','hidden','disabled','aria-busy','aria-disabled','data-state','class','id','data-stop-generating','data-composer-submit','data-start-voice','data-send-label','data-stop-label','d','viewBox']
      });
      return status();
    }

    function discard() { clearTimers(); record = null; lastKey = null; return status(); }
    return { start, status, finish, discard };
  }

  return Object.freeze({ createSession, captureControls, MAX_MS, MAX_SAMPLES });
});
