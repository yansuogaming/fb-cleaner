async function deletePosts({ posts = [] }) {
  if (!Array.isArray(posts) || posts.length === 0) throw new Error('Chưa chọn bài viết để xoá.');

  const tabId = await deletionTabId();
  if (!tabId) {
    throw new Error('Không tìm thấy tab Facebook đã quét. Hãy mở lại tab Facebook chứa danh sách bài rồi xoá lại.');
  }

  lastScanTabId = tabId;
  job.tabId = tabId;
  job.closeTabWhenDone = false;
  const results = [];
  job.status = 'Đang xoá bài đã chọn';
  job.detail = `Chuẩn bị mở trực tiếp ${posts.length} bài để xoá.`;

  for (let i = 0; i < posts.length; i++) {
    assertNotCancelled();
    const post = posts[i];
    job.detail = `Đang xử lý ${i + 1}/${posts.length}: ${post.title || post.url || 'Bài viết'}`;

    if (!post.url) {
      results.push({ id: post.id, title: post.title, ok: false, reason: 'Thiếu link bài viết.' });
      continue;
    }

    try {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      await chrome.tabs.update(tabId, { url: post.url, active: true });
      await waitLoad(tabId);
      await sleep(900);
      const result = await inject(tabId, deleteCurrentPost, [post]);
      results.push({ id: post.id, url: post.url, title: post.title, ...result });
    } catch (e) {
      results.push({
        id: post.id,
        url: post.url,
        title: post.title,
        ok: false,
        reason: e.message || String(e),
      });
    }

    const okCount = results.filter((item) => item.ok).length;
    job.deleteResults = results;
    job.detail = `Đã xử lý ${i + 1}/${posts.length}. Thành công ${okCount}.`;
  }

  const okCount = results.filter((item) => item.ok).length;
  job.resultType = 'delete';
  job.deleteResults = results;
  job.detail = `Xoá xong: thành công ${okCount}/${posts.length}.`;
}

async function deleteVisiblePostOnPage(post) {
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

  function normalizePostUrl(rawUrl) {
    try {
      const url = new URL(rawUrl, location.origin);
      const keep = ['story_fbid', 'fbid', 'multi_permalinks', 'set', 'v', 'idorvanity', 'group_id'];
      const params = new URLSearchParams();
      keep.forEach((key) => {
        const value = url.searchParams.get(key);
        if (value) params.set(key, value);
      });
      url.hash = '';
      const path = url.pathname.replace(/\/$/, '') || '/';
      const query = params.toString();
      return `${url.origin}${path}${query ? `?${query}` : ''}`;
    } catch (e) {
      return '';
    }
  }

  function addToken(set, value) {
    const token = fold(safeDecode(String(value || ''))).replace(/^gm\./, '');
    if (token && token.length >= 4) set.add(token);
  }

  function postKeys(rawUrl) {
    const keys = {
      normalized: normalizePostUrl(rawUrl),
      group: '',
      tokens: new Set(),
    };

    try {
      const url = new URL(rawUrl, location.origin);
      const parts = url.pathname.split('/').filter(Boolean);
      const foldedParts = parts.map((part) => fold(safeDecode(part)));
      const groupIndex = foldedParts.indexOf('groups');
      if (groupIndex >= 0) keys.group = foldedParts[groupIndex + 1] || '';

      ['story_fbid', 'fbid', 'multi_permalinks', 'set', 'v'].forEach((key) => addToken(keys.tokens, url.searchParams.get(key)));

      const setParam = url.searchParams.get('set') || '';
      if (/^gm\./i.test(setParam)) addToken(keys.tokens, setParam.replace(/^gm\./i, ''));

      const idAfterPostType = url.pathname.match(/\/(?:posts|permalink|videos|reel|activity)\/([^/?#]+)/i);
      if (idAfterPostType) addToken(keys.tokens, idAfterPostType[1]);
    } catch (e) {
      // Ignore invalid hrefs.
    }

    return keys;
  }

  function isPostHref(rawUrl) {
    return /\/groups\/[^/]+\/(posts|permalink|videos)\/|\/posts\/|\/permalink\.php|\/story\.php|\/photo(?:\.php|\/|\?)|\/watch\/?|\/videos\/|\/reel\/|\/share\/v\/|\/video\.php|story_fbid=|multi_permalinks=|fbid=|set=gm\.|\/activity\//i.test(
      rawUrl || ''
    );
  }

  function keysOverlap(a, b) {
    if (a.normalized && b.normalized && a.normalized === b.normalized) return true;
    for (const token of a.tokens) {
      if (b.tokens.has(token)) return true;
    }
    return false;
  }

  const targetUrl = normalizePostUrl(post?.url || '');
  const targetKeys = postKeys(post?.url || '');
  if (!targetUrl && !targetKeys.tokens.size) return { ok: false, reason: 'Link bài viết không hợp lệ.' };

  function hrefMatches(rawHref) {
    const keys = postKeys(rawHref);
    if (!keysOverlap(targetKeys, keys)) return false;
    if (targetKeys.group && keys.group && targetKeys.group !== keys.group) return false;
    return true;
  }

  function storyCardFor(node) {
    let current = node;
    while (current && current !== document.body) {
      if (current.matches?.('[role="article"]')) return current;
      if (
        current.matches?.('[aria-posinset], [data-pagelet^="FeedUnit_"]') &&
        current.querySelector?.('[data-ad-rendering-role="story_message"], [data-ad-preview="message"], a[href]')
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return node.closest?.('[role="article"], [aria-posinset], [data-pagelet^="FeedUnit_"]') || null;
  }

  function cardCandidates() {
    const cards = new Set();
    document
      .querySelectorAll('[role="main"] [role="article"], [role="article"], [aria-posinset], [data-pagelet^="FeedUnit_"]')
      .forEach((card) => cards.add(card));
    document.querySelectorAll('[data-ad-rendering-role="story_message"], [data-ad-preview="message"]').forEach((node) => {
      const card = storyCardFor(node);
      if (card) cards.add(card);
    });

    return [...cards].filter((card) => visible(card) && card.querySelector('a[href]'));
  }

  function postHrefs(card) {
    return [...card.querySelectorAll('a[href]')]
      .map((anchor) => anchor.href || anchor.getAttribute('href') || '')
      .filter((href) => !/comment_id=|reply_comment_id=|notif_id=|comment_tracking|reply_comment_id=/i.test(href))
      .filter(isPostHref);
  }

  function findPostCard() {
    const scored = cardCandidates()
      .map((card) => {
        const hrefs = postHrefs(card);
        const matchedHref = hrefs.find(hrefMatches);
        if (!matchedHref) return null;
        const rect = card.getBoundingClientRect();
        return {
          card,
          score: hrefMatches(matchedHref) ? 1000 - Math.abs(rect.top) : 0,
          href: matchedHref,
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    return scored[0]?.card || null;
  }

  async function findPostCardByScrolling() {
    window.scrollTo(0, 0);
    await sleep(900);

    let lastY = -1;
    let lastHeight = 0;
    let stuck = 0;

    for (let round = 0; round < 180; round++) {
      const card = findPostCard();
      if (card) return card;

      const height = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      const y = window.scrollY;
      const atBottom = y + window.innerHeight >= height - 160;
      const stable = Math.abs(y - lastY) < 8 && Math.abs(height - lastHeight) < 80;
      stuck = atBottom && stable ? stuck + 1 : 0;
      if (stuck >= 3) break;

      lastY = y;
      lastHeight = height;
      window.scrollBy(0, Math.max(850, window.innerHeight * 1.15));
      await sleep(650);
    }

    return null;
  }

  async function openPostMenu(card) {
    const labelPattern = /(hanh dong (doi )?voi bai viet|actions for this post|more options|tac vu|tuy chon|xem them|menu)/i;
    const badPattern = /(thich|binh luan|chia se|like|comment|share|gui|send|luu|save)/i;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    await sleep(150);

    const buttons = [...card.querySelectorAll('div[role="button"], button, [aria-haspopup="menu"], [aria-label][tabindex]')].filter(visible);
    let menuButton = buttons.find((button) => {
      const label = fold([button.getAttribute('aria-label'), button.getAttribute('title'), textOf(button)].filter(Boolean).join(' '));
      return labelPattern.test(label) && !badPattern.test(label);
    });

    if (!menuButton) {
      const cardRect = card.getBoundingClientRect();
      menuButton = buttons
        .map((button) => ({ button, rect: button.getBoundingClientRect(), label: fold(textOf(button) || button.getAttribute('aria-label') || '') }))
        .filter((item) => item.rect.width <= 92 && item.rect.height <= 92)
        .filter((item) => item.rect.top >= cardRect.top - 20 && item.rect.top <= cardRect.top + 260)
        .filter((item) => item.rect.left >= cardRect.left + cardRect.width * 0.52)
        .filter((item) => !badPattern.test(item.label))
        .sort((a, b) => a.rect.top - b.rect.top || b.rect.left - a.rect.left)[0]?.button;
    }

    if (!menuButton) return false;
    click(menuButton);
    await sleep(850);
    return true;
  }

  async function clickDeleteAction() {
    const deletePattern = /(xoa bai viet|delete post|go bai viet|remove post|remove from group|chuyen vao thung rac|bo vao thung rac|move to trash|move to recycle bin|move to bin)/i;
    const shortDeletePattern = /^(xoa|delete)$/i;

    for (let attempt = 0; attempt < 10; attempt++) {
      const candidates = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], div[role="button"], button')]
        .filter(visible)
        .map((node) => ({ node, text: textOf(node), folded: fold(textOf(node)) }))
        .filter((item) => item.text.length > 0 && item.text.length < 180);

      const found = candidates.find((item) => deletePattern.test(item.folded) || shortDeletePattern.test(item.folded));
      if (found) {
        const target = found.node.closest('[role="menuitem"], [role="menuitemradio"], div[role="button"], button') || found.node;
        click(target);
        await sleep(1100);
        return found.text;
      }

      await sleep(350);
    }

    return '';
  }

  async function confirmDelete() {
    const confirmPattern =
      /^(xoa|xoa bai viet|go|go bai viet|remove|remove post|chuyen|chuyen vao thung rac|bo vao thung rac|delete|delete post|move|move to trash|move to recycle bin|ok|dong y)$/i;
    const cancelPattern = /(huy|cancel|keep|giu lai|khong)/i;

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

  const card = await findPostCardByScrolling();
  if (!card) return { ok: false, reason: 'Không tìm thấy đúng card bài viết trong tab Facebook hiện tại.' };

  card.scrollIntoView({ block: 'center', inline: 'center' });
  await sleep(700);

  if (!(await openPostMenu(card))) return { ok: false, reason: 'Không tìm thấy nút ba chấm của bài viết.' };

  const action = await clickDeleteAction();
  if (!action) return { ok: false, reason: 'Không thấy mục Xóa bài viết trong menu.' };

  const confirm = await confirmDelete();
  if (!confirm) return { ok: false, reason: `Đã bấm "${action}" nhưng không thấy nút xác nhận.` };

  return { ok: true, action, confirm };
}

async function deleteCurrentPost() {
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

  const article = document.querySelector('[role="main"] [role="article"], [role="article"]') || document.body;

  async function openPostMenu() {
    const labelPattern = /(hanh dong (doi )?voi bai viet|actions for this post|more options|tac vu|tuy chon|xem them|menu)/i;
    const badPattern = /(binh luan|comment|thich|like|chia se|share|gui|send|cam xuc|reaction|bat tieng|tat tieng|mute|unmute)/i;
    const buttons = [...article.querySelectorAll('div[role="button"], button, [aria-label]')].filter(visible);
    let menuButton = buttons.find((button) => {
      const label = fold([button.getAttribute('aria-label'), button.getAttribute('title'), textOf(button)].filter(Boolean).join(' '));
      return labelPattern.test(label) && !badPattern.test(label);
    });

    if (!menuButton) {
      const articleRect = article.getBoundingClientRect();
      menuButton = buttons
        .map((button) => ({ button, rect: button.getBoundingClientRect(), label: fold(button.getAttribute('aria-label') || textOf(button)) }))
        .filter((item) => item.rect.top <= articleRect.top + 260 && item.rect.left >= articleRect.left + articleRect.width * 0.55)
        .filter((item) => !badPattern.test(item.label))
        .sort((a, b) => a.rect.top - b.rect.top || b.rect.left - a.rect.left)[0]?.button;
    }

    if (!menuButton) return false;
    click(menuButton);
    await sleep(900);
    return true;
  }

  async function clickDeleteAction() {
    const actionPattern = /(xoa bai viet|xoa|go bai viet|remove post|remove from group|chuyen vao thung rac|bo vao thung rac|move to trash|move to recycle bin|delete post|delete)/i;

    for (let attempt = 0; attempt < 8; attempt++) {
      const candidates = [...document.querySelectorAll('[role="menuitem"], div[role="button"], button, span')]
        .filter(visible)
        .map((node) => ({ node, text: textOf(node), folded: fold(textOf(node)) }))
        .filter((item) => item.text.length > 0 && item.text.length < 140);

      const found = candidates.find((item) => actionPattern.test(item.folded));
      if (found) {
        const target = found.node.closest('[role="menuitem"], div[role="button"], button') || found.node;
        click(target);
        await sleep(1000);
        return found.text;
      }
      await sleep(350);
    }

    return '';
  }

  async function confirmDelete() {
    const confirmPattern =
      /^(xoa|xoa bai viet|go|go bai viet|remove|remove post|chuyen|chuyen vao thung rac|bo vao thung rac|delete|delete post|move|move to trash|move to recycle bin|ok|dong y)$/i;
    const cancelPattern = /(huy|cancel|keep|giu lai|khong)/i;

    for (let attempt = 0; attempt < 10; attempt++) {
      const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"]')].filter(visible);
      const scope = dialogs[dialogs.length - 1] || document;
      const buttons = [...scope.querySelectorAll('div[role="button"], button')].filter(visible).reverse();
      const button = buttons.find((candidate) => {
        const text = fold(textOf(candidate));
        return confirmPattern.test(text) && !cancelPattern.test(text);
      });

      if (button) {
        const label = textOf(button);
        click(button);
        await sleep(2000);
        return label;
      }

      await sleep(400);
    }

    return '';
  }

  if (!(await openPostMenu())) return { ok: false, reason: 'Không tìm thấy nút tuỳ chọn bài viết.' };

  const action = await clickDeleteAction();
  if (!action) return { ok: false, reason: 'Không thấy mục Xoá/Chuyển vào thùng rác trong menu.' };

  const confirm = await confirmDelete();
  if (!confirm) return { ok: false, reason: `Đã bấm "${action}" nhưng không thấy nút xác nhận.` };

  return { ok: true, action, confirm };
}
