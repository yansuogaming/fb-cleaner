async function scanGroups() {
  job.status = 'Đang quét danh sách nhóm';
  job.detail = 'Mở /groups/joins rồi cuộn danh sách.';

  const tabId = await createTab('https://www.facebook.com/groups/joins');
  lastGroupListTabId = tabId;
  let groups = [];
  let lastHeight = 0;
  let stuck = 0;

  await inject(tabId, expandManagedGroupsSection).catch(() => 0);

  for (let i = 0; ; i++) {
    assertNotCancelled();
    const before = groups.length;
    const found = await inject(tabId, collectGroups);
    groups = mergeGroups(groups, found);
    job.groups = groups;

    const metrics = await inject(tabId, () => ({
      y: window.scrollY,
      viewport: window.innerHeight,
      height: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
    }));

    job.detail = `Vòng ${i + 1}: đã thấy ${groups.length} nhóm.`;

    const atBottom = metrics.y + metrics.viewport >= metrics.height - 180;
    const heightStable = Math.abs(metrics.height - lastHeight) < 80;
    stuck = groups.length === before && atBottom && heightStable ? stuck + 1 : 0;
    lastHeight = metrics.height;
    if (i >= 8 && stuck >= 5) break;

    await inject(tabId, closeOpenFacebookMenus).catch(() => {});
    await inject(tabId, () => window.scrollBy(0, Math.max(1000, window.innerHeight * 1.55)));
    await sleep(750);
  }

  job.resultType = 'groups';
  job.groups = groups;
  const pendingCount = groups.filter((group) => group.pendingRequest).length;
  const joinedCount = groups.length - pendingCount;
  const managedCount = groups.filter((group) => group.adminManaged).length;
  job.detail = groups.length
    ? `Tìm thấy ${joinedCount} nhóm đã tham gia${pendingCount ? ` và ${pendingCount} yêu cầu đang chờ` : ''}${managedCount ? `, ${managedCount} nhóm do bạn quản lý` : ''}.`
    : 'Không thấy nhóm nào. Hãy kiểm tra bạn đã đăng nhập Facebook và có quyền xem /groups/joins.';
}

async function expandManagedGroupsSection() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function clean(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  function fold(text) {
    return clean(text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[Ä‘ÄđĐ]/g, 'd')
      .toLowerCase();
  }

  function visible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
  }

  function textOf(el) {
    return clean(el?.innerText || el?.textContent || el?.getAttribute?.('aria-label') || '');
  }

  function visibleTextOf(el) {
    return clean(el?.innerText || el?.textContent || '');
  }

  function click(el) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
    el.click();
  }

  let clicked = 0;
  for (let round = 0; round < 8; round++) {
    const headings = [...document.querySelectorAll('h1, h2, h3, [role="heading"]')]
      .filter(visible)
      .map((node) => ({ node, text: fold(textOf(node)), rect: node.getBoundingClientRect() }))
      .filter((item) => item.text);
    const managedHeading = headings.find((item) => /(nhom do ban quan ly|groups you manage|groups you admin|managed by you)/i.test(item.text));
    if (!managedHeading) return clicked;

    const headingRect = managedHeading.node.getBoundingClientRect();
    const nextHeadingTop =
      headings
        .map((item) => item.node.getBoundingClientRect())
        .filter((rect) => rect.top > headingRect.bottom + 20)
        .sort((a, b) => a.top - b.top)[0]?.top || Number.POSITIVE_INFINITY;

    const moreButton = [...document.querySelectorAll('div[role="button"], button, [aria-label][tabindex]')]
      .filter(visible)
      .map((node) => ({ node, text: fold(visibleTextOf(node)), rect: node.getBoundingClientRect() }))
      .filter((item) => /(xem them|see more|show more)/i.test(item.text))
      .filter((item) => item.rect.top > headingRect.bottom - 20 && item.rect.top < nextHeadingTop - 10)
      .sort((a, b) => a.rect.top - b.rect.top)[0]?.node;

    if (!moreButton) break;
    click(moreButton);
    clicked += 1;
    await sleep(900);
  }

  return clicked;
}

function closeOpenFacebookMenus() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
}

function collectGroups() {
  const excluded = new Set([
    'joins',
    'feed',
    'discover',
    'create',
    'category',
    'categories',
    'browse',
    'notifications',
  ]);

  function clean(text) {
    const value = (text || '')
      .replace(/\s+/g, ' ')
      .replace(/^(Xem nhóm|View group)\s*/i, '')
      .replace(/^Chưa đọc\s*/i, '')
      .replace(/\s*(\d+\s*)?(giây|phút|giờ|ngày|tuần|tháng|năm|second|minute|hour|day|week|month|year)s?\s*$/i, '')
      .replace(/Lần truy cập gần đây.*$/i, '')
      .trim();
    const pendingName = value.match(/^(.+?)\s+(?:Đã yêu cầu tham gia vào|Requested to join|Request sent|Membership pending)\b/i);
    if (pendingName) return pendingName[1].trim();

    return (
      (value.match(/(?:bình luận|comment)\s+trong\s+(.+)$/i) || [])[1] ||
      (value.match(/quyền riêng tư của\s+(.+?)\s+từ\s+/i) || [])[1] ||
      (value.match(/tên của nhóm\s+(.+)$/i) || [])[1] ||
      (value.match(/đến với\s+(.+?)\.\s/i) || [])[1] ||
      value
    ).trim();
  }

  function fold(text) {
    return clean(text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
  }

  function cardFor(anchor) {
    let current = anchor;
    while (current && current !== document.body) {
      const rect = current.getBoundingClientRect();
      const text = current.innerText || current.textContent || '';
      const hasMenu = current.querySelector?.('[aria-label="Xem thêm"], [aria-label="See more"], [aria-haspopup="dialog"], [aria-haspopup="menu"]');
      const hasGroupLink = current.querySelector?.('a[href*="/groups/"]');

      if (
        hasGroupLink &&
        (hasMenu || /Đã yêu cầu tham gia vào|Requested to join|Request sent|Membership pending/i.test(text)) &&
        rect.width >= 240 &&
        rect.height >= 60 &&
        rect.height <= 520
      ) {
        return current;
      }

      current = current.parentElement;
    }

    return anchor.closest('[role="article"], div[aria-label], div[class]') || anchor.parentElement;
  }

  function pendingRequestFor(card) {
    const text = String(card?.innerText || card?.textContent || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
    return /(da yeu cau tham gia vao|requested to join|request sent|membership pending|pending request)/i.test(text);
  }

  function nameCandidates(anchor) {
    const card = cardFor(anchor);
    const texts = [
      anchor.getAttribute('aria-label'),
      anchor.innerText,
      ...[...anchor.querySelectorAll('span[dir="auto"], strong, b')].map((node) => node.innerText),
      card?.getAttribute?.('aria-label'),
      card?.innerText,
    ];

    return texts
      .flatMap((text) => String(text || '').split('\n'))
      .map(clean)
      .filter(Boolean)
      .filter((text) => text.length >= 2 && text.length <= 120)
      .filter((text) => !/^(Chưa đọc|Nhóm|Groups|Trang chủ|Home|Khám phá|Discover|Thông báo|Notifications)$/i.test(text))
      .filter((text) => !/^(xem nhom|view group|tra loi cau hoi|answer questions|cap nhat cau tra loi|update answers|huy yeu cau|cancel request)$/i.test(fold(text)))
      .filter((text) => !/^(Quản trị viên|Người tham gia|Thành viên|Admin|Moderator|Member)\b/i.test(text));
  }

  function groupUrl(rawUrl) {
    try {
      const url = new URL(rawUrl, location.origin);
      const match = url.pathname.match(/\/groups\/([^/]+)/);
      if (!match) return null;
      const key = decodeURIComponent(match[1]);
      if (!key || excluded.has(key) || key === 'user') return null;
      return `https://www.facebook.com/groups/${key}`;
    } catch (e) {
      return null;
    }
  }

  const sectionHeadings = [...document.querySelectorAll('h1, h2, h3, [role="heading"]')]
    .map((node) => ({ node, text: fold(node.innerText || node.textContent || node.getAttribute?.('aria-label') || '') }))
    .filter((item) => item.text);

  function adminManagedFor(card) {
    if (!card) return false;
    const headingsBeforeCard = sectionHeadings.filter((item) => {
      if (item.node === card) return true;
      return Boolean(item.node.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    const heading = headingsBeforeCard[headingsBeforeCard.length - 1];
    return /(nhom do ban quan ly|groups you manage|groups you admin|managed by you)/i.test(heading?.text || '');
  }

  const map = new Map();
  document.querySelectorAll('a[href*="/groups/"]').forEach((anchor) => {
    const url = groupUrl(anchor.href);
    if (!url) return;

    const card = cardFor(anchor);
    const candidates = nameCandidates(anchor);
    const name = candidates.find((text) => !text.includes(' đã ') && !text.includes(' đã nhắc đến ')) || candidates[0];
    if (!name || name.length < 2 || name.length > 180) return;

    const next = { name, url, pendingRequest: pendingRequestFor(card), adminManaged: adminManagedFor(card) };
    const existing = map.get(url);
    map.set(
      url,
      existing
        ? {
            ...existing,
            ...next,
            pendingRequest: Boolean(existing.pendingRequest || next.pendingRequest),
            adminManaged: Boolean(existing.adminManaged || next.adminManaged),
          }
        : next
    );
  });

  return [...map.values()];
}

async function leaveGroups({ groups = [] }) {
  if (!Array.isArray(groups) || groups.length === 0) throw new Error('Chưa chọn nhóm để rời.');

  const tabId = await groupListActionTabId();
  if (!tabId) {
    throw new Error('Không tìm thấy tab danh sách nhóm Facebook. Hãy quét lại danh sách nhóm rồi thử rời nhóm.');
  }

  lastGroupListTabId = tabId;
  job.tabId = tabId;
  job.closeTabWhenDone = false;
  const results = [];
  job.status = 'Đang xử lý nhóm đã chọn';
  job.detail = `Chuẩn bị xử lý ${groups.length} nhóm trên tab danh sách nhóm.`;

  for (let i = 0; i < groups.length; i++) {
    assertNotCancelled();
    const group = groups[i];
    job.detail = `Đang xử lý ${i + 1}/${groups.length}: ${group.name || group.url || 'Nhóm'}`;

    if (!group.url) {
      results.push({ url: group.url, name: group.name, ok: false, reason: 'Thiếu link nhóm.' });
      continue;
    }

    try {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      await chrome.tabs.update(tabId, { active: true });
      const result = await inject(tabId, leaveVisibleGroupFromList, [group]);
      results.push({ url: group.url, name: group.name, ...result });
    } catch (e) {
      results.push({
        url: group.url,
        name: group.name,
        ok: false,
        reason: e.message || String(e),
      });
    }

    const okCount = results.filter((item) => item.ok).length;
    job.leaveResults = results;
    job.detail = `Đã xử lý ${i + 1}/${groups.length}. Thành công ${okCount}.`;
  }

  const okCount = results.filter((item) => item.ok).length;
  job.resultType = 'leaveGroups';
  job.leaveResults = results;
  job.detail = `Xử lý nhóm xong: thành công ${okCount}/${groups.length}.`;
}

async function leaveVisibleGroupFromList(group) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function clean(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  function fold(text) {
    return clean(text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
  }

  function safeDecode(text) {
    try {
      return decodeURIComponent(text || '');
    } catch (e) {
      return text || '';
    }
  }

  function visible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
  }

  function textOf(el) {
    return clean(el?.innerText || el?.textContent || el?.getAttribute?.('aria-label') || '');
  }

  function click(el) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    el.focus?.();
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
    el.click();
  }

  function groupKey(rawUrl) {
    try {
      const url = new URL(rawUrl, location.origin);
      const match = url.pathname.match(/\/groups\/([^/?#]+)/);
      if (!match) return '';
      return fold(safeDecode(match[1]));
    } catch (e) {
      return '';
    }
  }

  const targetKey = groupKey(group?.url || '');
  if (!targetKey) return { ok: false, reason: 'Link nhóm không hợp lệ.' };

  function isTargetGroupHref(rawUrl) {
    return groupKey(rawUrl) === targetKey;
  }

  function matchedGroupAnchors(scope = document) {
    return [...scope.querySelectorAll('a[href*="/groups/"]')].filter((anchor) => isTargetGroupHref(anchor.href || anchor.getAttribute('href') || ''));
  }

  function isPendingRequestCard(card) {
    const text = String(card?.innerText || card?.textContent || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
    return /(da yeu cau tham gia vao|requested to join|request sent|membership pending|pending request)/i.test(text);
  }

  function groupCardFor(anchor) {
    let current = anchor;
    while (current && current !== document.body) {
      const rect = current.getBoundingClientRect();
      const hasTargetLink = matchedGroupAnchors(current).length > 0;
      const hasMenu = current.querySelector?.('[aria-label="Xem thêm"], [aria-label="See more"], [aria-haspopup="dialog"], [aria-haspopup="menu"]');
      const text = textOf(current);

      if (hasTargetLink && hasMenu && rect.width >= 250 && rect.height >= 70 && rect.height <= 460 && text.length <= 900) {
        return current;
      }

      current = current.parentElement;
    }

    return anchor.closest?.('[role="article"], [aria-posinset], [data-pagelet]') || null;
  }

  function findGroupCard() {
    const cards = matchedGroupAnchors()
      .map((anchor) => groupCardFor(anchor))
      .filter(Boolean)
      .filter(visible)
      .map((card) => {
        const rect = card.getBoundingClientRect();
        return { card, score: 1000 - Math.abs(rect.top + rect.height / 2 - window.innerHeight / 2) };
      })
      .sort((a, b) => b.score - a.score);

    return cards[0]?.card || null;
  }

  async function findGroupCardByScrolling() {
    window.scrollTo(0, 0);
    await sleep(900);

    let lastY = -1;
    let lastHeight = 0;
    let stuck = 0;

    for (let round = 0; round < 260; round++) {
      const card = findGroupCard();
      if (card) return card;

      const height = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      const y = window.scrollY;
      const atBottom = y + window.innerHeight >= height - 160;
      const stable = Math.abs(y - lastY) < 8 && Math.abs(height - lastHeight) < 80;
      stuck = atBottom && stable ? stuck + 1 : 0;
      if (stuck >= 4) break;

      lastY = y;
      lastHeight = height;
      window.scrollBy(0, Math.max(900, window.innerHeight * 1.2));
      await sleep(650);
    }

    return null;
  }

  async function openGroupMenu(card) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    await sleep(150);

    const labelPattern = /(xem them|see more|more|options|tuy chon|menu)/i;
    const badPattern = /(xem nhom|view group|cap nhat cau tra loi|update answers|chon|select)/i;
    const buttons = [...card.querySelectorAll('div[role="button"], button, [aria-haspopup="dialog"], [aria-haspopup="menu"], [aria-label][tabindex]')]
      .filter(visible)
      .filter((button) => !button.closest('a[href]'));

    let menuButton = buttons.find((button) => {
      const label = fold([button.getAttribute('aria-label'), button.getAttribute('title'), textOf(button)].filter(Boolean).join(' '));
      return labelPattern.test(label) && !badPattern.test(label);
    });

    if (!menuButton) {
      const cardRect = card.getBoundingClientRect();
      menuButton = buttons
        .map((button) => ({ button, rect: button.getBoundingClientRect(), label: fold(textOf(button) || button.getAttribute('aria-label') || '') }))
        .filter((item) => item.rect.width <= 92 && item.rect.height <= 92)
        .filter((item) => item.rect.top >= cardRect.top - 20 && item.rect.bottom <= cardRect.bottom + 20)
        .filter((item) => item.rect.left >= cardRect.left + cardRect.width * 0.55)
        .filter((item) => !badPattern.test(item.label))
        .sort((a, b) => b.rect.left - a.rect.left || a.rect.top - b.rect.top)[0]?.button;
    }

    if (!menuButton) return false;
    click(menuButton);
    await sleep(850);
    return true;
  }

  async function clickLeaveAction(pendingRequest = false) {
    const leavePattern = /^(roi nhom|leave group)$|(\broi nhom\b|\bleave group\b)/i;
    const cancelRequestPattern = /^(huy yeu cau|cancel request|withdraw request)$|(\bhuy yeu cau\b|\bcancel request\b|\bwithdraw request\b)/i;

    for (let attempt = 0; attempt < 10; attempt++) {
      const candidates = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], div[role="button"], button')]
        .filter(visible)
        .map((node) => ({ node, text: textOf(node), folded: fold(textOf(node)) }))
        .filter((item) => item.text.length > 0 && item.text.length < 180);

      const found = candidates.find((item) => (pendingRequest ? cancelRequestPattern : leavePattern).test(item.folded));
      if (found) {
        const target = found.node.closest('[role="menuitem"], [role="menuitemradio"], div[role="button"], button') || found.node;
        click(target);
        await sleep(1000);
        return found.text;
      }

      await sleep(350);
    }

    return '';
  }

  async function confirmCancelRequest() {
    const confirmPattern = /^(huy yeu cau|cancel request|withdraw request|remove request|yes|co|confirm|ok)$/i;
    const cancelPattern = /^(khong|no|dong|close)$/i;
    let sawDialog = false;

    for (let attempt = 0; attempt < 10; attempt++) {
      const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"]')].filter(visible);
      if (!dialogs.length) {
        await sleep(350);
        continue;
      }

      sawDialog = true;
      const scope = dialogs[dialogs.length - 1];
      const buttons = [...scope.querySelectorAll('div[role="button"], button, [aria-label]')].filter(visible).reverse();
      const button = buttons.find((candidate) => {
        const text = fold(textOf(candidate) || candidate.getAttribute('aria-label') || '');
        return confirmPattern.test(text) && !cancelPattern.test(text);
      });

      if (button) {
        const label = textOf(button) || button.getAttribute('aria-label') || '';
        click(button);
        await sleep(1800);
        return label;
      }

      await sleep(400);
    }

    return sawDialog ? '' : 'Đã bấm Hủy yêu cầu';
  }

  async function confirmLeave() {
    const confirmPattern = /^(roi khoi nhom|roi nhom|leave group|leave)$/i;
    const cancelPattern = /(huy|cancel|khong|close|dong)/i;

    for (let attempt = 0; attempt < 12; attempt++) {
      const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"]')].filter(visible);
      const scope = dialogs[dialogs.length - 1] || document;
      const buttons = [...scope.querySelectorAll('div[role="button"], button, [aria-label]')].filter(visible).reverse();
      const button = buttons.find((candidate) => {
        const text = fold(textOf(candidate) || candidate.getAttribute('aria-label') || '');
        return confirmPattern.test(text) && !cancelPattern.test(text);
      });

      if (button) {
        const label = textOf(button) || button.getAttribute('aria-label') || '';
        click(button);
        await sleep(2200);
        return label;
      }

      await sleep(400);
    }

    return '';
  }

  const card = await findGroupCardByScrolling();
  if (!card) return { ok: false, reason: 'Không tìm thấy đúng card nhóm trong tab danh sách nhóm.' };

  card.scrollIntoView({ block: 'center', inline: 'center' });
  await sleep(650);

  if (!(await openGroupMenu(card))) return { ok: false, reason: 'Không tìm thấy nút ba chấm/Xem thêm của nhóm.' };

  const pendingRequest = Boolean(group?.pendingRequest) || isPendingRequestCard(card);
  const action = await clickLeaveAction(pendingRequest);
  if (!action) {
    return {
      ok: false,
      reason: pendingRequest ? 'Không thấy mục Hủy yêu cầu trong menu.' : 'Không thấy mục Rời nhóm trong menu.',
    };
  }

  const confirm = pendingRequest ? await confirmCancelRequest() : await confirmLeave();
  if (!confirm) {
    return {
      ok: false,
      reason: pendingRequest ? `Đã bấm "${action}" nhưng không xác nhận được Hủy yêu cầu.` : `Đã bấm "${action}" nhưng không thấy nút xác nhận Rời khỏi nhóm.`,
    };
  }

  return { ok: true, action, confirm, pendingRequest };
}
