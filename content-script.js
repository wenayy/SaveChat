(function () {
  if (window.__savedRepliesForAiChatsLoaded) return;
  window.__savedRepliesForAiChatsLoaded = true;

  const LEGACY_STORAGE_KEY = 'saved_replies_for_ai_chats_v1';
  const SETTINGS_KEY = 'saved_replies_for_ai_chats_settings_v1';
  const DB_NAME = 'saved_replies_for_ai_chats_db';
  const DB_VERSION = 1;
  const DB_STORE = 'savedReplies';
  const responseById = new Map();
  const promptById = new Map();
  const state = { saved: [], showOnlySaved: false, panelOpen: false, scanTimer: 0, restoreScrollY: null, writeTimer: 0, resolvingSaved: false, shouldScrollToFirstSaved: false };
  let activeChatKey = '';
  let dbPromise = null;
  const providerConfig = getProviderConfig();

  function getProviderConfig() {
    const host = location.hostname;
    if (host.includes('chatgpt.com') || host.includes('chat.openai.com')) return { name: 'ChatGPT', assistant: ['[data-testid="conversation-turn-assistant"]', '[data-message-author-role="assistant"]', 'article:has([data-message-author-role="assistant"])', '.markdown', '.prose'], user: ['[data-testid="conversation-turn-user"]', '[data-message-author-role="user"]', 'article:has([data-message-author-role="user"])'], canonicalAssistant: '[data-testid="conversation-turn-assistant"], article', canonicalUser: '[data-testid="conversation-turn-user"], article' };
    if (host.includes('claude.ai')) return { name: 'Claude', assistant: ['[data-testid="assistant-message"]', '[data-testid*="assistant" i]', '[data-is-streaming]', '.font-claude-message', '[class*="claude-message" i]', '[class*="assistant" i] [class*="prose" i]', '[class*="message" i] .prose'], user: ['[data-testid="user-message"]', '[data-testid*="user" i]', '[class*="user" i]'], canonicalAssistant: '[data-testid="assistant-message"], [data-testid*="assistant" i], [data-is-streaming], [class*="assistant" i], article', canonicalUser: '[data-testid="user-message"], [data-testid*="user" i], [class*="user" i], article' };
    if (host.includes('gemini.google.com') || host.includes('bard.google.com')) return { name: 'Gemini', assistant: ['message-content', '.model-response-text', '[id^="model-response-message-content"]'], user: ['user-query', '.query-text', '[id^="user-query"]'], canonicalAssistant: 'response-container, model-response, message-content, .model-response-text', canonicalUser: 'user-query, .query-text' };
    if (host.includes('perplexity.ai')) return { name: 'Perplexity', assistant: ['[data-testid="answer"]', '[class*="answer" i] .prose', '.prose'], user: ['[data-testid="query"]', 'h1'], canonicalAssistant: '[data-testid="answer"], [class*="answer" i], article, section', canonicalUser: '[data-testid="query"], h1' };
    if (host.includes('poe.com')) return { name: 'Poe', assistant: ['[class*="Message_botMessageBubble"]', '[class*="BotMessage"]', '[class*="bot" i]'], user: ['[class*="Message_humanMessageBubble"]', '[class*="HumanMessage"]'], canonicalAssistant: '[class*="Message_botMessageBubble"], [class*="BotMessage"], [class*="message" i]', canonicalUser: '[class*="Message_humanMessageBubble"], [class*="HumanMessage"], [class*="message" i]' };
    return { name: document.title || 'AI chat', assistant: ['[data-testid*="assistant" i]', '[class*="assistant" i]', '[class*="bot" i]', '[class*="answer" i]', 'article'], user: ['[data-testid*="user" i]', '[class*="user" i]', '[class*="human" i]'], canonicalAssistant: 'article, section, [data-testid*="assistant" i], [class*="assistant" i], [class*="answer" i]', canonicalUser: 'article, section, [data-testid*="user" i], [class*="user" i]' };
  }

  function chatKey() { return (location.origin + location.pathname).replace(/\/$/, ''); }
  function normalizeText(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
  function shortText(text, max) { const clean = normalizeText(text); const limit = max || 170; return clean.length <= limit ? clean : clean.slice(0, limit - 1).trim() + '...'; }
  function hashString(text) { let hash = 2166136261; for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619); } return (hash >>> 0).toString(36); }
  function isVisible(element) { if (!element || !(element instanceof Element)) return false; const rect = element.getBoundingClientRect(); const style = window.getComputedStyle(element); return rect.width > 40 && rect.height > 16 && style.visibility !== 'hidden' && style.display !== 'none'; }
  function escapeHtml(value) { return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }

  function queryMany(selectors) { const items = []; selectors.forEach((selector) => { try { document.querySelectorAll(selector).forEach((element) => items.push(element)); } catch (error) {} }); return [...new Set(items)].filter(isVisible); }
  function closestSafe(element, selector) { try { return element.closest(selector); } catch (error) { return null; } }
  function canonicalize(element, selector) {
    const closest = closestSafe(element, selector);
    if (closest && isVisible(closest)) return closest;
    return element;
  }
  function scrollYNow() { return window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0; }
  function restoreScrollPosition() { if (typeof state.restoreScrollY !== 'number') return; const y = state.restoreScrollY; state.restoreScrollY = null; requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'smooth' })); }
  async function setShowOnlySaved(enabled) { const next = Boolean(enabled && state.saved.length > 0); if (next && !state.showOnlySaved) { state.restoreScrollY = scrollYNow(); state.shouldScrollToFirstSaved = true; } if (!next) state.shouldScrollToFirstSaved = false; state.showOnlySaved = next; scheduleSaveState(); renderPanel(); updateVisibility(); if (!state.showOnlySaved) restoreScrollPosition(); }
  function uniqueOuterElements(elements) { const unique = [...new Set(elements)].filter(isVisible); return unique.filter((element) => !unique.some((other) => other !== element && other.contains(element))); }
  function elementText(element) { const clone = element.cloneNode(true); clone.querySelectorAll('.qcs-save-bar, .qcs-save-button, .qcs-panel, .qcs-fab').forEach((node) => node.remove()); return normalizeText(clone.innerText || clone.textContent || ''); }
  function getAssistantTurns() { const raw = queryMany(providerConfig.assistant).map((element) => canonicalize(element, providerConfig.canonicalAssistant)); return uniqueOuterElements(raw).filter((element) => elementText(element).length >= 12); }
  function getUserTurns() { const raw = queryMany(providerConfig.user).map((element) => canonicalize(element, providerConfig.canonicalUser)); return uniqueOuterElements(raw).filter((element) => elementText(element).length >= 2); }
  function pageIsGenerating() {
    const selectors = [
      '[data-testid="stop-button"]',
      '[data-testid*="stop-generating" i]',
      'button[aria-label*="Stop generating" i]',
      'button[aria-label="Stop" i]'
    ];
    return selectors.some((selector) => { try { return Boolean(document.querySelector(selector)); } catch (error) { return false; } });
  }
  function isLatestAssistantTurn(response) {
    const turns = getAssistantTurns();
    return turns.length > 0 && turns[turns.length - 1] === response;
  }
  function responseIsStreaming(response) {
    if (!response || !(response instanceof Element)) return false;
    if (response.dataset.qcsSavedFinal === 'true') return false;
    try {
      if (response.matches('[data-is-streaming="true"]') || response.querySelector('[data-is-streaming="true"]')) return true;
    } catch (error) {}
    return pageIsGenerating() && isLatestAssistantTurn(response);
  }
  function getResponseId(text) { return 'qcs-' + hashString(chatKey() + '::' + text); }
  function textKey(text) { return normalizeText(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function textsLikelyMatch(a, b) { const left = textKey(a); const right = textKey(b); if (!left || !right) return false; if (left === right) return true; const short = left.length < right.length ? left : right; const long = left.length < right.length ? right : left; if (short.length >= 80 && long.includes(short.slice(0, 80))) return true; return left.slice(0, 160) === right.slice(0, 160); }
  function savedIds() { return new Set(state.saved.map((item) => item.id)); }
  function getPromptFor(response) { const users = getUserTurns().filter((node) => node.compareDocumentPosition(response) & Node.DOCUMENT_POSITION_FOLLOWING); const prompt = users[users.length - 1] || null; return { element: prompt, text: prompt ? elementText(prompt) : document.title }; }

  function openSavedDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        const store = db.objectStoreNames.contains(DB_STORE) ? request.transaction.objectStore(DB_STORE) : db.createObjectStore(DB_STORE, { keyPath: 'id' });
        if (!store.indexNames.contains('chatKey')) store.createIndex('chatKey', 'chatKey', { unique: false });
        if (!store.indexNames.contains('savedAt')) store.createIndex('savedAt', 'savedAt', { unique: false });
        if (!store.indexNames.contains('provider')) store.createIndex('provider', 'provider', { unique: false });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB upgrade blocked'));
    });
    return dbPromise;
  }
  async function dbAction(mode, action) {
    const db = await openSavedDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, mode);
      const store = transaction.objectStore(DB_STORE);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'));
      result = action(store);
    });
  }
  async function getSavedForChat(key) {
    try {
      const db = await openSavedDb();
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(DB_STORE, 'readonly');
        const request = transaction.objectStore(DB_STORE).index('chatKey').getAll(key);
        request.onsuccess = () => resolve((request.result || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)));
        request.onerror = () => reject(request.error);
      });
    } catch (error) {
      return [];
    }
  }
  async function putSavedItem(item) {
    const record = { ...item, chatKey: item.chatKey || chatKey() };
    return dbAction('readwrite', (store) => store.put(record));
  }
  async function deleteSavedItem(id) {
    return dbAction('readwrite', (store) => store.delete(id));
  }
  async function loadSettings() {
    const stored = await chrome.storage.local.get(SETTINGS_KEY);
    return stored[SETTINGS_KEY] || {};
  }
  async function saveSettings(settings) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  }
  async function migrateLegacyStorage() {
    const stored = await chrome.storage.local.get([LEGACY_STORAGE_KEY, SETTINGS_KEY]);
    const settings = stored[SETTINGS_KEY] || {};
    if (settings.indexedDbMigratedFromStorage) return settings;
    const legacy = stored[LEGACY_STORAGE_KEY] || {};
    const records = [];
    Object.entries(legacy).forEach(([key, chat]) => {
      const saved = Array.isArray(chat?.saved) ? chat.saved : [];
      saved.forEach((item) => records.push({ ...item, chatKey: key, provider: item.provider || chat.provider, title: item.title || chat.title, url: item.url || chat.url }));
    });
    if (records.length) {
      await dbAction('readwrite', (store) => {
        records.forEach((record) => store.put(record));
      });
    }
    settings.indexedDbMigratedFromStorage = true;
    settings.chats = settings.chats || {};
    Object.entries(legacy).forEach(([key, chat]) => {
      settings.chats[key] = { ...(settings.chats[key] || {}), showOnlySaved: Boolean(chat?.showOnlySaved), provider: chat?.provider, title: chat?.title, url: chat?.url, updatedAt: chat?.updatedAt || Date.now() };
    });
    await saveSettings(settings);
    await chrome.storage.local.remove(LEGACY_STORAGE_KEY);
    return settings;
  }
  async function loadState() { const settings = await migrateLegacyStorage(); activeChatKey = chatKey(); state.saved = await getSavedForChat(activeChatKey); const current = settings.chats?.[activeChatKey] || {}; state.showOnlySaved = Boolean(current.showOnlySaved && state.saved.length > 0); }
  async function saveState() { const settings = await loadSettings(); settings.chats = settings.chats || {}; settings.chats[chatKey()] = { ...(settings.chats[chatKey()] || {}), provider: providerConfig.name, title: document.title, url: location.href, showOnlySaved: state.showOnlySaved, updatedAt: Date.now() }; await saveSettings(settings); }
  function scheduleSaveState() { clearTimeout(state.writeTimer); state.writeTimer = setTimeout(() => { saveState().catch(() => {}); }, 140); }
  function updateFabCount() { const count = document.querySelector('#qcs-fab .qcs-fab-count'); if (count) count.textContent = String(state.saved.length); }

  function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
  function showToast(message) {
    buildShell();
    const toast = document.getElementById('qcs-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('qcs-toast-show');
    clearTimeout(toast._qcsTimer);
    toast._qcsTimer = setTimeout(() => toast.classList.remove('qcs-toast-show'), 1700);
  }

  function buildShell() {
    if (document.getElementById('qcs-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'qcs-fab'; fab.className = 'qcs-fab'; fab.type = 'button';
    fab.innerHTML = '<span class="qcs-fab-label">Saved</span><span class="qcs-fab-count">0</span>';
    fab.title = 'Show saved replies from this chat';
    fab.addEventListener('click', () => { state.panelOpen = !state.panelOpen; renderPanel(); });

    const toast = document.createElement('div');
    toast.id = 'qcs-toast';
    toast.className = 'qcs-toast';

    const panel = document.createElement('section');
    panel.id = 'qcs-panel'; panel.className = 'qcs-panel'; panel.hidden = true;
    panel.innerHTML = ['<div class="qcs-panel-head">', '  <div>', '    <div class="qcs-title">Saved from this chat</div>', '    <div class="qcs-subtitle">' + escapeHtml(providerConfig.name) + ' replies you kept</div>', '  </div>', '  <button class="qcs-close" type="button" aria-label="Close">×</button>', '</div>', '<div class="qcs-panel-tools">', '  <button class="qcs-tool" id="qcs-show-only" type="button">Show only saved</button>', '  <button class="qcs-tool" id="qcs-clear-filter" type="button">Show full chat</button>', '</div>', '<div class="qcs-list" id="qcs-list"></div>'].join('');
    document.documentElement.appendChild(fab); document.documentElement.appendChild(toast); document.documentElement.appendChild(panel);
    panel.querySelector('.qcs-close').addEventListener('click', () => { state.panelOpen = false; renderPanel(); });
    panel.querySelector('#qcs-show-only').addEventListener('click', async () => { await setShowOnlySaved(!state.showOnlySaved); });
    panel.querySelector('#qcs-clear-filter').addEventListener('click', async () => { await setShowOnlySaved(false); });
    panel.querySelector('#qcs-list').addEventListener('click', async (event) => {
      const remove = event.target.closest('.qcs-remove');
      const row = event.target.closest('.qcs-item');
      if (!row) return;
      const id = row.dataset.qcsSavedId;
      if (!id) return;
      const item = state.saved.find((saved) => saved.id === id);
      if (remove) { event.preventDefault(); event.stopPropagation(); row.classList.add('qcs-removing'); await delay(180); await removeSaved(id, false); row.remove(); if (!state.saved.length) { const list = panel.querySelector('#qcs-list'); list.innerHTML = '<div class="qcs-empty">Saved replies will appear here. Use the small Save button at the top or bottom of an answer.</div>'; } renderPanelChrome(); showToast('Removed from saved'); return; }
      if (!item) return;
      state.panelOpen = false; renderPanel(); jumpToSaved(item.id, item.responseText);
    });
    panel.querySelector('#qcs-list').addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = event.target.closest('.qcs-item');
      if (!row) return;
      const item = state.saved.find((saved) => saved.id === row.dataset.qcsSavedId);
      if (!item) return;
      event.preventDefault(); state.panelOpen = false; renderPanel(); jumpToSaved(item.id, item.responseText);
    });
    document.addEventListener('pointerdown', (event) => {
      if (!state.panelOpen) return;
      const target = event.target;
      if (panel.contains(target) || fab.contains(target)) return;
      state.panelOpen = false;
      renderPanel();
    }, true);
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !state.panelOpen) return;
      state.panelOpen = false;
      renderPanel();
    });
  }

  function renderPanelChrome() {
    buildShell();
    const fab = document.getElementById('qcs-fab'); const panel = document.getElementById('qcs-panel'); const count = fab.querySelector('.qcs-fab-count'); const showOnly = panel.querySelector('#qcs-show-only');
    if (!state.saved.length && state.showOnlySaved) state.showOnlySaved = false; count.textContent = String(state.saved.length); panel.hidden = !state.panelOpen; const fullChat = panel.querySelector('#qcs-clear-filter'); showOnly.classList.toggle('qcs-active', state.showOnlySaved); if (fullChat) fullChat.classList.toggle('qcs-active', !state.showOnlySaved); showOnly.disabled = state.saved.length === 0; showOnly.setAttribute('aria-pressed', String(state.showOnlySaved)); if (fullChat) fullChat.setAttribute('aria-pressed', String(!state.showOnlySaved)); showOnly.textContent = state.showOnlySaved ? 'Saved only' : 'Show only saved'; if (fullChat) fullChat.textContent = state.showOnlySaved ? 'Show full chat' : 'Full chat'; document.documentElement.classList.toggle('qcs-showing-only-saved', state.showOnlySaved);
    return { panel, list: panel.querySelector('#qcs-list') };
  }
  function renderPanel() {
    const chrome = renderPanelChrome(); const list = chrome.list;
    if (!state.panelOpen) return;
    if (state.resolvingSaved) { list.innerHTML = '<div class="qcs-loader"><span></span><div>Finding saved replies…</div></div>'; return; }
    if (!state.saved.length) { list.innerHTML = '<div class="qcs-empty">Saved replies will appear here. Use the small Save button at the top or bottom of an answer.</div>'; return; }
    list.innerHTML = '';
    state.saved.forEach((item) => {
      const row = document.createElement('div'); row.className = 'qcs-item'; row.role = 'button'; row.tabIndex = 0; row.dataset.qcsSavedId = item.id;
      row.innerHTML = ['<button class="qcs-remove" type="button" title="Remove saved item">Remove</button>', '<div class="qcs-prompt">' + escapeHtml(shortText(item.promptText || 'Prompt', 95)) + '</div>', '<div class="qcs-excerpt">' + escapeHtml(shortText(item.responseText, 230)) + '</div>', '<div class="qcs-meta">' + new Date(item.savedAt).toLocaleString() + '</div>'].join('');
      list.appendChild(row);
    });
  }

  function makeSaveBar(position, response, id) {
    const bar = document.createElement('div'); bar.className = 'qcs-save-bar qcs-save-bar-' + position; bar.dataset.qcsSaveBar = position;
    const button = document.createElement('button'); button.className = 'qcs-save-button'; button.type = 'button'; button.setAttribute('aria-label', 'Save this AI response');
    button.addEventListener('click', async (event) => { event.preventDefault(); event.stopPropagation(); if (responseIsStreaming(response)) { showToast('Wait until the response finishes'); ensureSaveBars(response, id); return; } await saveResponse(response); });
    bar.appendChild(button); updateSaveButton(button, id, response); return bar;
  }
  function ensureSaveBars(response, id) {
    response.querySelectorAll(':scope > .qcs-save-button').forEach((node) => node.remove());
    let top = response.querySelector(':scope > .qcs-save-bar-top'); if (!top) { top = makeSaveBar('top', response, id); response.insertBefore(top, response.firstChild); }
    let bottom = response.querySelector(':scope > .qcs-save-bar-bottom'); if (!bottom) { bottom = makeSaveBar('bottom', response, id); response.appendChild(bottom); }
    response.querySelectorAll(':scope > .qcs-save-bar .qcs-save-button').forEach((button) => updateSaveButton(button, id, response));
  }
  function updateSaveButton(button, id, response) { const streaming = responseIsStreaming(response || button.closest('.qcs-chat-response')); const isSaved = savedIds().has(id); button.disabled = streaming; button.classList.toggle('qcs-saved', isSaved); button.classList.toggle('qcs-disabled', streaming); button.innerHTML = '<span class="qcs-save-mark">' + (streaming ? '…' : (isSaved ? '✓' : '+')) + '</span><span>' + (streaming ? 'Generating…' : (isSaved ? 'Saved response' : 'Save response')) + '</span>'; }
  async function saveResponse(response) { if (responseIsStreaming(response)) { showToast('Wait until the response finishes'); ensureSaveBars(response, getResponseId(elementText(response))); return; } const text = elementText(response); if (text.length < 12) return; const id = getResponseId(text); if (savedIds().has(id)) { response.classList.remove('qcs-saved-response'); response.querySelectorAll(':scope > .qcs-save-bar .qcs-save-button').forEach((button) => updateSaveButton(button, id, response)); await removeSaved(id); showToast('Removed from saved'); return; } const prompt = getPromptFor(response); const item = { id, chatKey: chatKey(), responseText: text, promptText: prompt.text, provider: providerConfig.name, url: location.href, title: document.title, savedAt: Date.now() }; response.dataset.qcsSavedFinal = 'true'; response.classList.add('qcs-saved-response'); state.saved = [item, ...state.saved.filter((saved) => saved.id !== id)]; response.querySelectorAll(':scope > .qcs-save-bar .qcs-save-button').forEach((button) => updateSaveButton(button, id, response)); updateFabCount(); putSavedItem(item).catch(() => showToast('Could not save response')); scheduleSaveState(); renderPanel(); updateVisibility(); showToast('Saved response'); }
  async function addSaved(item) { const record = { ...item, chatKey: chatKey(), provider: providerConfig.name, url: location.href, title: document.title, savedAt: Date.now() }; state.saved = [record, ...state.saved.filter((saved) => saved.id !== item.id)]; updateFabCount(); putSavedItem(record).catch(() => showToast('Could not save response')); scheduleSaveState(); renderPanel(); updateVisibility(); }
  async function removeSaved(id, shouldRender = true) { state.saved = state.saved.filter((item) => item.id !== id); if (!state.saved.length && state.showOnlySaved) state.showOnlySaved = false; updateFabCount(); deleteSavedItem(id).catch(() => {}); scheduleSaveState(); document.querySelectorAll('[data-qcs-id="' + CSS.escape(id) + '"]').forEach((element) => { element.classList.remove('qcs-saved-response'); element.querySelectorAll(':scope > .qcs-save-bar .qcs-save-button').forEach((button) => updateSaveButton(button, id, element)); }); if (shouldRender) renderPanel(); updateVisibility(); }

  function scanResponses() {
    buildShell(); responseById.clear(); promptById.clear(); const ids = savedIds();
    getAssistantTurns().forEach((response) => { const text = elementText(response); if (text.length < 12) return; const id = getResponseId(text); responseById.set(id, response); response.dataset.qcsId = id; response.classList.add('qcs-chat-response'); response.classList.toggle('qcs-saved-response', ids.has(id)); const prompt = getPromptFor(response); if (prompt.element) promptById.set(id, prompt.element); ensureSaveBars(response, id); });
    renderPanel(); updateVisibility();
  }
  function allKnownTurns() { return [...new Set([...getAssistantTurns(), ...getUserTurns()])]; }
  function resolveSavedVisibleSet() {
    const visible = new Set();
    let firstResponse = null;
    state.saved.forEach((saved) => {
      const response = responseById.get(saved.id) || findResponseByText(saved.responseText);
      if (!response) return;
      responseById.set(saved.id, response);
      if (!firstResponse) firstResponse = response;
      visible.add(response);
      const prompt = promptById.get(saved.id) || getPromptFor(response).element;
      if (prompt) { promptById.set(saved.id, prompt); visible.add(prompt); }
    });
    visible.firstResponse = firstResponse;
    return visible;
  }
  function updateVisibility() {
    if (!state.showOnlySaved) {
      state.resolvingSaved = false;
      document.querySelectorAll('.qcs-hidden-chat-turn').forEach((turn) => turn.classList.remove('qcs-hidden-chat-turn'));
      return;
    }
    const visible = resolveSavedVisibleSet();
    if (!visible.size && state.saved.length) {
      state.resolvingSaved = true;
      renderPanel();
      document.querySelectorAll('.qcs-hidden-chat-turn').forEach((turn) => turn.classList.remove('qcs-hidden-chat-turn'));
      window.clearTimeout(state.scanTimer);
      state.scanTimer = window.setTimeout(() => { state.resolvingSaved = false; scanResponses(); updateVisibility(); renderPanel(); }, 260);
      return;
    }
    state.resolvingSaved = false;
    allKnownTurns().forEach((turn) => { turn.classList.toggle('qcs-hidden-chat-turn', !visible.has(turn)); });
    if (state.shouldScrollToFirstSaved && visible.firstResponse) {
      state.shouldScrollToFirstSaved = false;
      requestAnimationFrame(() => visible.firstResponse.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  }
  function findResponseByText(text) { const id = getResponseId(text); if (responseById.has(id)) return responseById.get(id); return getAssistantTurns().find((element) => textsLikelyMatch(elementText(element), text)) || null; }
  function jumpToSaved(id, text) { const response = responseById.get(id) || findResponseByText(text); if (!response) { rescan(); setTimeout(() => jumpToSaved(id, text), 220); return; } if (state.showOnlySaved) updateVisibility(); response.scrollIntoView({ behavior: 'smooth', block: 'start' }); response.classList.remove('qcs-jump-highlight'); requestAnimationFrame(() => response.classList.add('qcs-jump-highlight')); }
  function rescan() { if (activeChatKey && activeChatKey !== chatKey()) { responseById.clear(); promptById.clear(); loadState().then(scanResponses); return; } window.clearTimeout(state.scanTimer); state.scanTimer = window.setTimeout(scanResponses, 120); }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) return false;
    if (message.type === 'QCS_GET_STATUS') { sendResponse({ ok: true, provider: providerConfig.name, count: state.saved.length, showOnlySaved: state.showOnlySaved, supported: true }); return false; }
    if (message.type === 'QCS_OPEN_PANEL') { state.panelOpen = true; renderPanel(); sendResponse({ ok: true }); return false; }
    if (message.type === 'QCS_TOGGLE_SHOW_ONLY') { setShowOnlySaved(!state.showOnlySaved).then(() => { sendResponse({ ok: true, showOnlySaved: state.showOnlySaved }); }); return true; }
    return false;
  });

  function mutationIsExtensionOnly(mutation) {
    const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
    if (mutation.target instanceof Element && mutation.target.closest('#qcs-panel, #qcs-fab, #qcs-toast, .qcs-save-bar, .qcs-save-button')) return true;
    return nodes.length > 0 && nodes.every((node) => node instanceof Element && (node.id === 'qcs-panel' || node.id === 'qcs-fab' || node.id === 'qcs-toast' || node.classList.contains('qcs-save-bar') || node.classList.contains('qcs-save-button') || node.closest?.('#qcs-panel, #qcs-fab, #qcs-toast, .qcs-save-bar, .qcs-save-button')));
  }

  loadState().then(() => { buildShell(); scanResponses(); const observer = new MutationObserver((mutations) => { if (mutations.length && mutations.every(mutationIsExtensionOnly)) return; rescan(); }); observer.observe(document.documentElement, { childList: true, subtree: true }); window.addEventListener('popstate', () => { loadState().then(scanResponses); }); });
})();
