const statusEl = document.getElementById('status');
const openPanelBtn = document.getElementById('openPanel');
const toggleSavedBtn = document.getElementById('toggleSaved');

function currentTab() {
  return chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab);
}

function sendToTab(type) {
  return currentTab().then((tab) => {
    if (!tab?.id) throw new Error('No active tab');
    return chrome.tabs.sendMessage(tab.id, { type });
  });
}

async function refreshStatus() {
  try {
    const response = await sendToTab('QCS_GET_STATUS');
    if (!response?.ok) throw new Error('Unsupported page');
    const saved = response.count === 1 ? '1 saved reply' : `${response.count} saved replies`;
    statusEl.textContent = `${response.provider} · ${saved}`;
    toggleSavedBtn.textContent = response.showOnlySaved ? 'Show full chat' : 'Show only saved';
  } catch (error) {
    statusEl.textContent = 'Open a supported AI chat tab first.';
    openPanelBtn.disabled = true;
    toggleSavedBtn.disabled = true;
  }
}

openPanelBtn.addEventListener('click', async () => {
  await sendToTab('QCS_OPEN_PANEL');
  window.close();
});

toggleSavedBtn.addEventListener('click', async () => {
  await sendToTab('QCS_TOGGLE_SHOW_ONLY');
  window.close();
});

refreshStatus();
