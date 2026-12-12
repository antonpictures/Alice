// Ask Alice — service worker.
// Opens the side panel, and serves the panel's tab abilities: current-tab
// info, selected text, visible-tab capture, and screen-region selection
// (the region picker itself lives in content.js, injected on demand).

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((e) => console.warn("Ask Alice: side panel unavailable", e));
});
chrome.action.onClicked.addListener(async (tab) => {
  if (tab?.id) await chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
});
chrome.commands?.onCommand.addListener(async (command, tab) => {
  if (command === "open-ask-alice" && tab?.id) {
    await chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }
});

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

async function selectedText(tabId) {
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => String(window.getSelection() ?? "").slice(0, 4000),
    });
    return String(r?.result ?? "");
  } catch {
    return "";
  }
}

async function selectRegion(tabId) {
  const [r] = await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
  return Array.isArray(r) ? (r[0]?.result ?? null) : (r?.result ?? null);
}

// Panel → worker requests: { kind, … } → reply object.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      const tab = await activeTab();
      if (!tab?.id) return sendResponse({ error: "no active tab" });
      switch (msg.kind) {
        case "tab-info": {
          const selection = await selectedText(tab.id);
          return sendResponse({
            title: tab.title ?? "",
            url: tab.url ?? "",
            selection,
          });
        }
        case "capture-tab": {
          const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
            format: "jpeg",
            quality: 72,
          });
          return sendResponse({ dataUrl });
        }
        case "select-region": {
          const rect = await selectRegion(tab.id);
          if (!rect) return sendResponse({ cancelled: true });
          const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
            format: "jpeg",
            quality: 80,
          });
          return sendResponse({ rect, dataUrl });
        }
        default:
          return sendResponse({ error: `unknown kind ${msg.kind}` });
      }
    } catch (e) {
      sendResponse({ error: String(e?.message ?? e) });
    }
  })();
  return true; // async response
});
