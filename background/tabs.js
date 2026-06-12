function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertNotCancelled() {
  if (job.cancel) throw new Error('Đã huỷ');
}

async function closeJobTab() {
  if (!job.tabId) return;
  const tabId = job.tabId;
  const closeTab = job.closeTabWhenDone;
  job.tabId = null;
  job.closeTabWhenDone = false;
  if (closeTab) await chrome.tabs.remove(tabId).catch(() => {});
}

async function createTab(url, options = {}) {
  assertNotCancelled();
  const { active = true, closeOnFinish = false } = options;
  const tab = await chrome.tabs.create({ url, active });
  job.tabId = tab.id;
  job.closeTabWhenDone = closeOnFinish;
  await waitLoad(tab.id);
  return tab.id;
}

async function waitLoad(tabId) {
  for (let i = 0; i < 90; i++) {
    assertNotCancelled();
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error('Tab quét đã bị đóng.');
    if (tab.status === 'complete') {
      await sleep(1400);
      return;
    }
    await sleep(500);
  }
  throw new Error('Trang Facebook tải quá lâu, vui lòng thử lại.');
}

async function inject(tabId, func, args = []) {
  assertNotCancelled();
  const results = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return results?.[0]?.result;
}

async function usableTabId(tabId) {
  if (!tabId) return null;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!/^https?:\/\/(www\.)?facebook\.com\//i.test(tab?.url || '')) return null;
  return tab?.id || null;
}

async function activeFacebookTabId() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return null;
  if (!/^https?:\/\/(www\.)?facebook\.com\//i.test(tab.url || '')) return null;
  return tab.id;
}

async function releaseFacebookScroll(tabId = null) {
  if (job.busy) return { ok: false, skipped: 'busy' };
  const id = (await usableTabId(tabId)) || (await activeFacebookTabId());
  if (!id) return { ok: false, skipped: 'not_facebook' };

  const results = await chrome.scripting.executeScript({
    target: { tabId: id },
    func: releaseFacebookPageScroll,
  });
  return results?.[0]?.result || { ok: true };
}

async function releaseFacebookPageScroll() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function visible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
  }

  function hasLargeDialog() {
    return [...document.querySelectorAll('[role="dialog"], [aria-modal="true"]')]
      .filter(visible)
      .some((dialog) => {
        const rect = dialog.getBoundingClientRect();
        return rect.width > Math.min(420, window.innerWidth * 0.55) && rect.height > Math.min(300, window.innerHeight * 0.45);
      });
  }

  function needsScrollRelease() {
    const rootStyle = window.getComputedStyle(document.documentElement);
    const bodyStyle = window.getComputedStyle(document.body);
    const scrollLocked =
      /(hidden|clip)/i.test(`${rootStyle.overflowY} ${bodyStyle.overflowY}`) ||
      document.documentElement.style.position === 'fixed' ||
      document.body.style.position === 'fixed';
    const popupOpen = [...document.querySelectorAll('[role="menu"], [role="listbox"], [aria-expanded="true"]')].some(visible);
    return scrollLocked || popupOpen;
  }

  function clearScrollLock() {
    [document.documentElement, document.body].forEach((node) => {
      if (!node?.style) return;
      ['overflow', 'overflow-x', 'overflow-y', 'position', 'height', 'max-height', 'touch-action', 'overscroll-behavior'].forEach((prop) => {
        node.style.removeProperty(prop);
      });
    });
    window.dispatchEvent(new Event('resize'));
  }

  const shouldRelease = needsScrollRelease();
  if (shouldRelease) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    await sleep(80);
  }

  if (shouldRelease && !hasLargeDialog()) clearScrollLock();
  document.activeElement?.blur?.();
  window.focus();

  return {
    ok: true,
    released: shouldRelease,
    x: window.scrollX,
    y: window.scrollY,
    overflow: window.getComputedStyle(document.scrollingElement || document.documentElement).overflowY,
  };
}

async function deletionTabId() {
  return (await usableTabId(lastScanTabId)) || (await activeFacebookTabId());
}

async function groupListActionTabId() {
  return (await usableTabId(lastGroupListTabId)) || (await activeFacebookTabId());
}

function mergeGroups(current, next) {
  const map = new Map(current.map((item) => [item.url, item]));
  (next || []).forEach((group) => {
    if (!group?.url) return;
    if (!map.has(group.url)) {
      map.set(group.url, group);
      return;
    }

    const existing = map.get(group.url);
    map.set(group.url, {
      ...existing,
      ...group,
      pendingRequest: Boolean(existing.pendingRequest || group.pendingRequest),
      adminManaged: Boolean(existing.adminManaged || group.adminManaged),
    });
  });
  return [...map.values()];
}

function mergePosts(current, next) {
  const map = new Map(current.map((item) => [item.id, item]));
  (next || []).forEach((post) => {
    if (post?.id && !map.has(post.id)) map.set(post.id, post);
  });
  return [...map.values()];
}
