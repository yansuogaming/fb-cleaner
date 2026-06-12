async function scanPosts({ group }) {
  if (!group?.url) throw new Error('Chưa chọn nhóm.');

  const groupUrl = groupDiscussionUrl(group.url);
  const groupKey = groupKeyFromUrl(groupUrl);
  job.status = 'Đang mở nhóm';
  job.detail = 'Đang tìm avatar của bạn cạnh ô tạo bài viết trong tab Thảo luận.';

  const tabId = await createTab(groupUrl);
  lastScanTabId = tabId;
  let identity = null;
  for (let i = 0; i < 14; i++) {
    assertNotCancelled();
    identity = await inject(tabId, getComposerIdentity, [groupKey]);
    if (identity?.userUrl) break;
    await inject(tabId, () => window.scrollTo(0, 0));
    await sleep(800);
  }

  if (!identity?.userUrl) {
    const postingState = await inject(tabId, getGroupPostingState);
    if (postingState?.postingPaused) {
      identity = await findMemberIdentity(tabId, { ...group, url: groupUrl });
    } else {
      const reason = postingState?.hasComposer
        ? 'Đã thấy ô tạo bài nhưng chưa đọc được link avatar của bạn.'
        : 'Không thấy trạng thái nhóm tạm dừng đăng bài.';
      throw new Error(`${reason} Không mở tab Thành viên để tránh lấy nhầm tài khoản khác.`);
    }
  }

  if (!identity?.userUrl) {
    throw new Error(
      'Không đọc được avatar của bạn trong ô tạo bài viết hoặc danh sách thành viên khi nhóm bị tạm dừng. Dừng để tránh lấy nhầm tài khoản khác.'
    );
  }

  const memberUrl = groupMemberUrl(identity);
  job.debug = `UID link: ${memberUrl}`;
  await chrome.tabs.update(tabId, { url: memberUrl });
  lastScanTabId = tabId;
  await waitLoad(tabId);
  await inject(tabId, () => window.scrollTo(0, 0));
  const tabResult = await inject(tabId, selectGroupMemberPostsTab);
  if (tabResult?.clicked) {
    await sleep(1800);
    await inject(tabId, () => window.scrollTo(0, 0));
  }
  await sleep(1200);

  job.status = 'Đang quét bài viết trong nhóm';
  job.detail = 'Đang thu bài trong mục "Bài viết trong nhóm", bỏ qua bình luận.';

  const posts = await collectScrollablePosts(tabId, [{ groupKey: identity.groupKey || groupKey, memberPostsOnly: true }]);
  job.resultType = 'posts';
  job.posts = posts;
  job.detail = `Tìm thấy ${posts.length} bài viết.`;
}

function groupKeyFromUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const match = url.pathname.match(/\/groups\/([^/]+)/);
    return match ? match[1] : '';
  } catch (e) {
    return '';
  }
}

function groupDiscussionUrl(rawUrl) {
  const key = groupKeyFromUrl(rawUrl);
  return key ? `https://www.facebook.com/groups/${key}` : rawUrl;
}

function groupMemberUrl(identity) {
  if (identity?.groupKey && identity?.uid) {
    return `https://www.facebook.com/groups/${identity.groupKey}/user/${identity.uid}`;
  }
  return identity?.userUrl || '';
}

async function findMemberIdentity(tabId, group) {
  job.status = 'Đang tìm bạn trong danh sách thành viên';
  job.detail = 'Nhóm không có ô tạo bài viết, đang lấy tên tài khoản từ trang cá nhân.';

  const originalUrl = group.url;
  await chrome.tabs.update(tabId, { url: 'https://www.facebook.com/me' });
  await waitLoad(tabId);

  const viewer = await inject(tabId, getViewerIdentity);
  if (!viewer?.name) {
    job.debug = 'Không đọc được tên tài khoản từ /me.';
    await chrome.tabs.update(tabId, { url: originalUrl });
    await waitLoad(tabId);
    return null;
  }

  const membersUrl = memberListUrl(group.url, viewer.name);
  job.detail = `Đang mở mục thành viên và tìm "${viewer.name}".`;
  await chrome.tabs.update(tabId, { url: membersUrl });
  await waitLoad(tabId);

  let found = null;
  let lastHeight = 0;
  let stuck = 0;

  for (let i = 0; i < 35; i++) {
    assertNotCancelled();
    found = await inject(tabId, findViewerInMembersPage, [viewer.name]);
    if (found?.userUrl) break;

    const metrics = await inject(tabId, () => ({
      y: window.scrollY,
      viewport: window.innerHeight,
      height: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
    }));

    job.detail = `Đang tìm "${viewer.name}" trong thành viên (${i + 1}/35).`;
    const atBottom = metrics.y + metrics.viewport >= metrics.height - 220;
    const heightStable = Math.abs(metrics.height - lastHeight) < 100;
    stuck = atBottom && heightStable ? stuck + 1 : 0;
    lastHeight = metrics.height;
    if (stuck >= 4) break;

    await inject(tabId, () => window.scrollBy(0, Math.max(900, window.innerHeight * 1.35)));
    await sleep(700);
  }

  if (found?.userUrl) {
    job.debug = `Member link: ${found.userUrl}`;
    return found;
  }

  job.debug = `Không tìm thấy "${viewer.name}" trong mục thành viên.`;
  return null;
}

function memberListUrl(groupUrl, searchName = '') {
  try {
    const key = groupKeyFromUrl(groupUrl);
    if (!key) return groupUrl;
    const out = new URL(`https://www.facebook.com/groups/${key}/members/`);
    if (searchName) out.searchParams.set('q', searchName);
    return out.href;
  } catch (e) {
    return groupUrl;
  }
}

function getGroupPostingState() {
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

  const text = fold(document.body?.innerText || '');
  const hasComposer = /(ban viet gi|viet gi do|tao bai viet|write something|create post|what's on your mind)/i.test(text);
  const postingPaused =
    /(tam dung.{0,80}(dang|bai|post)|khong (the|duoc|cho).{0,80}(dang|post)|posting.{0,80}paused|temporarily paused|only admins can post)/i.test(
      text
    );

  return { hasComposer, postingPaused };
}

function selectGroupMemberPostsTab() {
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
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight * 2;
  }

  function click(el) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    el.click();
  }

  const postLabel = /^(bai viet trong nhom|group posts|posts in group|posts)$/i;
  const commentLabel = /^(binh luan|comments|comments in group)$/i;
  const hasPostHeading = [...document.querySelectorAll('h1, h2, h3, [role="heading"]')]
    .map((node) => fold(node.innerText || node.textContent))
    .some((text) => postLabel.test(text));

  if (hasPostHeading) return { found: true, clicked: false };

  const controls = [...document.querySelectorAll('a[href], [role="tab"], [role="button"]')]
    .filter(visible)
    .map((node) => ({ node, text: fold(node.innerText || node.textContent || node.getAttribute('aria-label')) }))
    .filter((item) => item.text && item.text.length <= 80)
    .filter((item) => postLabel.test(item.text) && !commentLabel.test(item.text));

  if (!controls[0]) return { found: false, clicked: false };
  click(controls[0].node);
  return { found: true, clicked: true, label: controls[0].text };
}

function getViewerIdentity() {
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

  function fromProfileLabel(text) {
    const match = clean(text).match(/^(?:Trang cá nhân của|Profile of)\s+(.+)$/i);
    return match ? clean(match[1]) : '';
  }

  function validName(text) {
    const value = clean(text);
    const folded = fold(value);
    return (
      value.length >= 2 &&
      value.length <= 90 &&
      !/^(facebook|doan chat|messenger|thong bao|notifications|menu|trang chu|home|watch|groups|nhom|tim kiem|search)$/i.test(folded)
    );
  }

  const labelName = [...document.querySelectorAll('a[aria-label]')]
    .map((anchor) => fromProfileLabel(anchor.getAttribute('aria-label')))
    .find(validName);

  const h1Name = clean(document.querySelector('h1')?.innerText || '');
  const titleName = clean(document.title || '').replace(/\s*\|\s*Facebook.*$/i, '');
  const name = [labelName, h1Name, titleName].find(validName);

  return name ? { name } : null;
}

function findViewerInMembersPage(viewerName) {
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

  function normalizeUrl(rawUrl) {
    try {
      const url = new URL(rawUrl, location.origin);
      url.search = '';
      url.hash = '';
      return url.href.replace(/\/$/, '');
    } catch (e) {
      return '';
    }
  }

  function nameFromAnchor(anchor) {
    const label = clean(anchor.getAttribute('aria-label')).replace(/^(?:Trang cá nhân của|Profile of)\s+/i, '');
    if (label) return label;

    const card = anchor.closest('[role="article"], [role="listitem"], div[aria-label], div[class]') || anchor.parentElement;
    const line = clean(card?.innerText || anchor.innerText).split('\n').map(clean).find(Boolean);
    return line || '';
  }

  const wanted = fold(viewerName);
  if (!wanted) return null;

  const links = [...document.querySelectorAll('a[href*="/groups/"][href*="/user/"]')];
  const candidates = links
    .map((anchor) => {
      const userUrl = normalizeUrl(anchor.href);
      const match = userUrl.match(/\/groups\/([^/]+)\/user\/(\d+)/);
      if (!match) return null;
      const name = nameFromAnchor(anchor);
      const foldedName = fold(name);
      return {
        userUrl,
        groupKey: match[1],
        uid: match[2],
        name,
        score: foldedName === wanted ? 3 : foldedName.includes(wanted) || wanted.includes(foldedName) ? 1 : 0,
      };
    })
    .filter(Boolean)
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return candidates[0] || null;
}

function getComposerIdentity(groupKey = '') {
  function clean(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  function visible(el) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight * 1.7;
  }

  function normalize(rawUrl) {
    try {
      const url = new URL(rawUrl, location.origin);
      url.search = '';
      url.hash = '';
      return url.href.replace(/\/$/, '');
    } catch (e) {
      return '';
    }
  }

  function parseUserLink(anchor) {
    const rawHref = anchor?.href || '';
    const href = normalize(rawHref);
    const label = clean(anchor.getAttribute('aria-label')).replace(/^(?:Trang cá nhân của|Profile of)\s+/i, '');
    const groupUserMatch = href.match(/\/groups\/([^/]+)\/user\/(\d+)/);
    if (groupUserMatch) {
      return { userUrl: href, groupKey: groupUserMatch[1], uid: groupUserMatch[2], name: label };
    }

    try {
      const url = new URL(rawHref, location.origin);
      const uid = url.pathname === '/profile.php' ? url.searchParams.get('id') : '';
      if (uid && groupKey) {
        return {
          userUrl: `https://www.facebook.com/groups/${groupKey}/user/${uid}`,
          groupKey,
          uid,
          name: label,
        };
      }
    } catch (e) {
      return null;
    }

    return null;
  }

  const composerText = /(Bạn viết gì|Viết gì đó|Tạo bài viết|Write something|Create post|What's on your mind)/i;
  const candidates = [...document.querySelectorAll('[role="button"], span, div')]
    .filter((node) => visible(node) && composerText.test(clean(node.innerText || node.getAttribute('aria-label'))));

  function composerCardFor(candidate) {
    const candidateRect = candidate.getBoundingClientRect();
    let node = candidate;

    for (let level = 0; node && level < 9; level++, node = node.parentElement) {
      const rect = node.getBoundingClientRect();
      const links = [...node.querySelectorAll('a[href]')].filter(visible).map(parseUserLink).filter(Boolean);

      if (
        links.length &&
        rect.width >= 260 &&
        rect.height >= 45 &&
        rect.height <= 280 &&
        rect.top <= candidateRect.top + 30 &&
        rect.bottom >= candidateRect.bottom - 10
      ) {
        return node;
      }

      if (rect.height > 360 && level > 1) break;
    }

    return null;
  }

  function findProfileLinkNearComposer(candidate) {
    const candidateRect = candidate.getBoundingClientRect();
    const candidateY = candidateRect.top + candidateRect.height / 2;
    const card = composerCardFor(candidate);
    const scope = card || document;
    const cardRect = card?.getBoundingClientRect();

    const matches = [...scope.querySelectorAll('a[href]')]
      .filter(visible)
      .map((link) => {
        const parsed = parseUserLink(link);
        if (!parsed) return null;
        const rect = link.getBoundingClientRect();
        const linkY = rect.top + rect.height / 2;
        const verticalDistance = Math.abs(linkY - candidateY);
        const horizontalDistance = Math.abs(candidateRect.left - rect.right);

        return { parsed, rect, verticalDistance, horizontalDistance };
      })
      .filter(Boolean)
      .filter((item) => item.rect.left < candidateRect.left)
      .filter((item) => item.verticalDistance <= 90)
      .filter((item) => !cardRect || (item.rect.top >= cardRect.top - 20 && item.rect.bottom <= cardRect.bottom + 20))
      .sort((a, b) => a.verticalDistance - b.verticalDistance || a.horizontalDistance - b.horizontalDistance);

    if (matches[0]) return { ...matches[0].parsed, source: 'composer' };
    return null;
  }

  for (const candidate of candidates) {
    const found = findProfileLinkNearComposer(candidate);
    if (found) return found;
  }

  return null;
}

