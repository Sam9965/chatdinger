// Paste into ChatGPT DevTools Console with Chat Dinger selected as the execution context.
// Read-only. Run before sending, during generation (including tool transitions), and after completion.
(async () => {
  if (!globalThis.ChatDingerShared || !globalThis.ChatDingerDetector) {
    throw new Error('Select the Chat Dinger extension context in DevTools.');
  }
  const { customSelectors, localMainButtonSelectors } = await chrome.storage.local.get([
    'customSelectors', 'localMainButtonSelectors'
  ]);
  const { visible, BUTTONS } = ChatDingerDetector;
  const sources = {
    local: ChatDingerShared.validateLocalSelectors(localMainButtonSelectors, document) || [],
    server: ChatDingerShared.validateSelectorConfig(customSelectors)?.mainButtonSelectors || [],
    builtIn: BUTTONS
  };
  const nodes = new Set();
  const matches = Object.entries(sources).flatMap(([source, rules]) => rules.map(selector => {
    try {
      const found = [...document.querySelectorAll(selector)];
      found.filter(visible).forEach(node => nodes.add(node));
      return { source, selector, matched: found.length, visible: found.filter(visible).length };
    } catch { return { source, selector, invalid: true }; }
  }));
  // Also inspect likely stop controls missed by all configured rules.
  for (const node of document.querySelectorAll('button[aria-label], button.size-token-button-composer, [role="button"][aria-label]')) {
    if (visible(node) && (node.classList.contains('size-token-button-composer') ||
        ChatDingerShared.getChatGPTButtonState(node).isGenerating)) nodes.add(node);
  }
  const controls = [...nodes].slice(0, 40).map(node => ({
    tag: node.tagName,
    id: node.id,
    label: node.getAttribute('aria-label'),
    testId: node.getAttribute('data-testid'),
    class: node.getAttribute('class'),
    ...ChatDingerShared.getChatGPTButtonState(node)
  }));
  const result = JSON.stringify({ matches, controls }, null, 2);
  console.log(result);
  return result;
})();
