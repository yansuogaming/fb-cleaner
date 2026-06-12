async function collectScrollablePosts(tabId, collectorArgs = []) {
  let posts = [];
  let lastCount = 0;
  let lastHeight = 0;
  let stuck = 0;
  const slowGroupScan = Boolean(collectorArgs?.[0]?.memberPostsOnly);
  const scanConfig = slowGroupScan
    ? {
        bottomOffset: 420,
        heightTolerance: 120,
        minScroll: 620,
        scrollFactor: 0.85,
        pauseMs: 1700,
        stuckLimit: 8,
      }
    : {
        bottomOffset: 220,
        heightTolerance: 100,
        minScroll: 1050,
        scrollFactor: 1.5,
        pauseMs: 750,
        stuckLimit: 4,
      };

  async function scanInject(func, args = []) {
    const attempts = slowGroupScan ? 3 : 1;
    let lastError = null;

    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return await inject(tabId, func, args);
      } catch (e) {
        lastError = e;
        if (attempt >= attempts - 1) break;
        job.detail = `Facebook dang tai lai noi dung, doi thu lai (${attempt + 1}/${attempts - 1}).`;
        await sleep(1200 + attempt * 700);
      }
    }

    throw lastError;
  }

  for (let i = 0; ; i++) {
    assertNotCancelled();
    const found = await scanInject(collectPostsFromUserPage, collectorArgs);
    posts = mergePosts(posts, found);

    const metrics = await scanInject(() => ({
      y: window.scrollY,
      viewport: window.innerHeight,
      height: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
    }));

    job.detail = `Vòng ${i + 1}: đã thấy ${posts.length} bài.`;

    const atBottom = metrics.y + metrics.viewport >= metrics.height - scanConfig.bottomOffset;
    const heightStable = Math.abs(metrics.height - lastHeight) < scanConfig.heightTolerance;
    stuck = posts.length === lastCount && atBottom && heightStable ? stuck + 1 : 0;
    lastCount = posts.length;
    lastHeight = metrics.height;
    if (stuck >= scanConfig.stuckLimit) break;

    await scanInject((config) => window.scrollBy(0, Math.max(config.minScroll, window.innerHeight * config.scrollFactor)), [scanConfig]);
    await sleep(scanConfig.pauseMs);
  }

  return posts;
}

function collectPostsFromUserPage(options = {}) {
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
    return rect.width > 0 && rect.height > 0;
  }

  function safeDecode(text) {
    try {
      return decodeURIComponent(text || '');
    } catch (e) {
      return text || '';
    }
  }

  function normalizePostUrl(rawUrl) {
    try {
      const url = new URL(rawUrl, location.origin);
      const keep = ['story_fbid', 'id', 'fbid', 'multi_permalinks', 'set', 'v', 'idorvanity', 'group_id'];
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

  const memberPostsOnly = Boolean(options?.memberPostsOnly);
  const wantedGroupKey = fold(safeDecode(options?.groupKey || ''));

  function isPostUrl(rawUrl) {
    return /\/groups\/[^/]+\/(posts|permalink|videos)\/|\/posts\/|\/permalink\.php|\/story\.php|\/photo(?:\.php|\/|\?)|\/watch\/?|\/videos\/|\/reel\/|\/share\/v\/|\/video\.php|story_fbid=|multi_permalinks=|fbid=|set=gm\.|\/activity\//i.test(
      rawUrl
    );
  }

  function isGroupPostUrl(rawUrl) {
    if (!wantedGroupKey) return isPostUrl(rawUrl);

    try {
      const url = new URL(rawUrl, location.origin);
      const parts = url.pathname.split('/').filter(Boolean).map((part) => fold(safeDecode(part)));
      const groupIndex = parts.indexOf('groups');
      const inWantedGroup = groupIndex >= 0 && parts[groupIndex + 1] === wantedGroupKey;
      const postType = parts[groupIndex + 2];
      const groupParam = fold(url.searchParams.get('group_id') || url.searchParams.get('idorvanity') || '');
      const setParam = fold(url.searchParams.get('set') || '');

      return (
        (inWantedGroup && /^(posts|permalink|videos)$/.test(postType)) ||
        (inWantedGroup && Boolean(url.searchParams.get('multi_permalinks'))) ||
        (groupParam === wantedGroupKey &&
          (Boolean(url.searchParams.get('story_fbid')) || Boolean(url.searchParams.get('fbid')) || setParam.startsWith('gm.')))
      );
    } catch (e) {
      return false;
    }
  }

  function postUrlScore(rawUrl) {
    if (wantedGroupKey && isGroupPostUrl(rawUrl)) return 100;
    if (/\/groups\/[^/]+\/\?[^#]*multi_permalinks=/i.test(rawUrl)) return 95;
    if (/\/(posts|permalink)\/|\/permalink\.php|\/story\.php|story_fbid=|multi_permalinks=/i.test(rawUrl)) return 80;
    if (/\/photo\.php|fbid=/i.test(rawUrl)) return 35;
    if (/\/watch\/?|\/videos\/|\/reel\/|\/share\/v\/|\/video\.php/i.test(rawUrl)) return 35;
    return 1;
  }

  function postUrl(article) {
    const hrefs = [...article.querySelectorAll('a[href]')]
      .map((anchor) => anchor.href)
      .filter((href) => !/comment_id=|reply_comment_id|notif_id|reply_comment_id=/i.test(href))
      .filter(isPostUrl)
      .sort((a, b) => postUrlScore(b) - postUrlScore(a));

    const links = (memberPostsOnly ? hrefs.filter(isGroupPostUrl) : hrefs).map(normalizePostUrl).filter(Boolean);
    if (links[0]) return links[0];

    // On some member group pages Facebook exposes the timestamp as a personal
    // story/post URL while the card itself still belongs to "Bài viết trong nhóm".
    if (memberPostsOnly) return hrefs.map(normalizePostUrl).filter(Boolean)[0] || '';

    return '';
  }

  function textWithAlt(node) {
    let text = '';

    function walk(current) {
      if (!current) return;
      if (current.nodeType === Node.TEXT_NODE) {
        text += current.nodeValue || '';
        return;
      }
      if (current.nodeType !== Node.ELEMENT_NODE) return;

      const element = current;
      if (element.getAttribute?.('aria-hidden') === 'true') return;
      if (element.tagName === 'BR') {
        text += '\n';
        return;
      }
      if (element.tagName === 'IMG') {
        text += element.getAttribute('alt') || '';
        return;
      }

      [...element.childNodes].forEach(walk);
    }

    walk(node);
    return clean(text);
  }

  function normalizeStoryMessageText(text) {
    return clean(text)
      .replace(/\s*(?:…|\.\.\.)?\s*(Xem thêm|See more)\s*$/i, '')
      .replace(/\s*(Ẩn bớt|Show less)\s*$/i, '')
      .replace(/\s+(Xem thêm|See more|Ẩn bớt|Show less)\s*/gi, ' ')
      .trim();
  }

  function storyText(article) {
    const scopes = [...article.querySelectorAll('[data-ad-rendering-role="story_message"], [data-ad-preview="message"]')];
    const selectors = [
      '[data-ad-comet-preview="message"] div[dir="auto"]',
      'div[dir="auto"][style*="text-align"]',
      'div[dir="auto"]',
      'span[dir="auto"]',
    ];
    const badText = /^(Facebook|Thích|Bình luận|Chia sẻ|Xem thêm|See more|Like|Comment|Share)$/i;

    for (const scope of scopes) {
      const candidates = selectors.flatMap((selector) => [...scope.querySelectorAll(selector)]);
      for (const node of candidates) {
        if (!visible(node)) continue;
        const text = normalizeStoryMessageText(textWithAlt(node));
        if (text.length < 2 || text.length > 900 || badText.test(text)) continue;
        return text;
      }

      const fallback = normalizeStoryMessageText(scope.innerText || scope.textContent || '');
      if (fallback && fallback.length <= 900 && !badText.test(fallback)) return fallback;
    }

    return '';
  }

  function richStoryText(article) {
    const badText = /^(Facebook|Thích|Bình luận|Chia sẻ|Gửi|Xem thêm|Xem thêm bình luận|See more|Like|Comment|Comments|Share|Send)$/i;

    function inCommentThread(node) {
      let current = node;
      while (current && current !== article) {
        const label = fold(current.getAttribute?.('aria-label') || '');
        if (current.getAttribute?.('data-commentid')) return true;
        if (current.getAttribute?.('role') === 'article' && /(binh luan|comment)/i.test(label)) return true;
        current = current.parentElement;
      }
      return false;
    }

    function usableText(node) {
      if (!visible(node) || inCommentThread(node)) return '';
      const text = normalizeStoryMessageText(textWithAlt(node));
      if (text.length < 2 || text.length > 1200 || badText.test(text)) return '';
      if (/^(Facebook|·|\d+)$/.test(text)) return '';
      return text;
    }

    const scopeSelectors = '[data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"], [data-ad-preview="message"]';
    const messageSelectors = [
      '[style*="font-size"][style*="text-align"]',
      '[style*="font-weight"][style*="text-align"]',
      '[style*="font-size"] .x1vvkbs',
      '[style*="font-weight"] .x1vvkbs',
      '[style*="text-align"] .x1vvkbs',
      '[data-ad-comet-preview="message"] div[dir="auto"]',
      'div[dir="auto"][style*="text-align"]',
      'div[dir="auto"]',
      'span[dir="auto"]',
      '.x1vvkbs',
    ];

    for (const scope of article.querySelectorAll(scopeSelectors)) {
      const candidates = [scope, ...messageSelectors.flatMap((selector) => [...scope.querySelectorAll(selector)])];
      for (const node of candidates) {
        const text = usableText(node);
        if (text) return text;
      }
    }

    const styledCandidates = [
      ...article.querySelectorAll(
        '[style*="font-size"][style*="text-align"], [style*="font-weight"][style*="text-align"], [style*="font-size"] .x1vvkbs, [style*="font-weight"] .x1vvkbs, div[style*="text-align"] .x1vvkbs, div[style*="text-align"] div, span[lang] div[dir="auto"], div[dir="auto"][style*="text-align"]'
      ),
    ]
      .filter((node) => !node.closest('[data-ad-rendering-role="comment"], [data-commentid]'))
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          text: usableText(node),
          score: rect.height * rect.width,
        };
      })
      .filter((item) => item.text)
      .sort((a, b) => b.score - a.score);

    return styledCandidates[0]?.text || '';
  }

  function cleanTimeCandidate(value) {
    const text = clean(value)
      .replace(/^Cập nhật\s*/i, '')
      .replace(/\s*·.*$/, '')
      .trim();
    if (!text || text.length > 80) return '';
    if (/[A-Za-z]{4,}/.test(text) && !/\b(min|mins|hr|hrs|day|days|week|weeks|month|months|year|years)\b/i.test(text)) return '';

    const absoluteDate = text.match(/\b\d{1,2}\s+tháng\s+\d{1,2},?\s+\d{4}\b/i);
    if (absoluteDate) return absoluteDate[0];

    const relativeDate = text.match(
      /\b\d+\s*(phút|giờ|ngày|tuần|tháng|năm|minute|minutes|min|mins|hour|hours|hr|hrs|day|days|week|weeks|month|months|year|years)\b(?:\s+trước| ago)?/i
    );
    return relativeDate ? relativeDate[0] : '';
  }

  function postTime(article) {
    const anchors = [...article.querySelectorAll('a[href]')]
      .filter((anchor) => !/comment_id=|reply_comment_id|notif_id|reply_comment_id=/i.test(anchor.href || ''))
      .filter((anchor) => isPostUrl(anchor.href || ''));

    for (const anchor of anchors) {
      const candidates = [
        anchor.getAttribute('aria-label'),
        anchor.getAttribute('title'),
        anchor.innerText,
        anchor.textContent,
      ];
      const found = candidates.map(cleanTimeCandidate).find(Boolean);
      if (found) return found;
    }

    return '';
  }

  function visibleArticle(article) {
    const rect = article.getBoundingClientRect();
    return rect.width >= 260 && rect.height >= 90;
  }

  function sectionWindow() {
    if (!memberPostsOnly) return null;

    const realHeadings = [...document.querySelectorAll('h1, h2, h3, [role="heading"]')]
      .filter(visible)
      .map((node) => ({ text: fold(node.innerText || node.textContent), rect: node.getBoundingClientRect() }))
      .filter((item) => item.text && item.text.length <= 80);
    const fallbackHeadings = [...document.querySelectorAll('span[dir="auto"]')]
      .filter(visible)
      .map((node) => ({ text: fold(node.innerText || node.textContent), rect: node.getBoundingClientRect() }))
      .filter((item) => item.text && item.text.length <= 80);
    const headings = realHeadings.length ? realHeadings : fallbackHeadings;

    const postHeading = headings
      .filter((item) => /^(bai viet trong nhom|group posts|posts in group|posts)$/.test(item.text))
      .sort((a, b) => a.rect.top - b.rect.top)[0];

    if (!postHeading) return null;

    const commentHeading = realHeadings
      .filter((item) => item.rect.top > postHeading.rect.top + 20)
      .filter((item) => /^(binh luan|comments|comments in group|binh luan trong nhom)$/.test(item.text))
      .sort((a, b) => a.rect.top - b.rect.top)[0];

    return {
      postBottom: postHeading.rect.bottom,
      commentTop: commentHeading?.rect.top || null,
    };
  }

  function withinMemberPostsSection(article, section) {
    if (!memberPostsOnly || !section) return true;
    const rect = article.getBoundingClientRect();
    return rect.top >= section.postBottom - 30 && (!section.commentTop || rect.top < section.commentTop - 20);
  }

  function hasPostLink(node) {
    return [...node.querySelectorAll('a[href]')]
      .map((anchor) => anchor.href)
      .some((href) => !/comment_id=|reply_comment_id|notif_id|reply_comment_id=/i.test(href) && isPostUrl(href));
  }

  function hasPostMenu(node) {
    return [...node.querySelectorAll('[aria-label]')].some((el) =>
      /hành động đối với bài viết|actions for this post|more options|tùy chọn|tuỳ chọn/i.test(el.getAttribute('aria-label') || '')
    );
  }

  function storyCardFor(storyNode) {
    let node = storyNode;
    let first = null;

    for (let level = 0; node && level < 16; level++, node = node.parentElement) {
      const rect = node.getBoundingClientRect();
      if (rect.width < 260 || rect.height < 90) continue;
      if (!hasPostLink(node)) continue;

      const text = clean(node.innerText || '');
      if (text.length < 20) continue;
      if (!first) first = node;
      if (hasPostMenu(node)) return node;
      if (rect.height > window.innerHeight * 2.2) break;
    }

    return first;
  }

  function mediaKind(article) {
    const hrefs = [...article.querySelectorAll('a[href]')].map((anchor) => anchor.href || '');
    if (article.querySelector('video') || hrefs.some((href) => /\/watch\/?|\/videos\/|\/reel\/|\/share\/v\/|\/video\.php/i.test(href))) return 'video';
    if (hrefs.some((href) => /\/photo(?:\.php|\/|\?)|fbid=|set=gm\./i.test(href))) return 'ảnh/video';
    if (article.querySelector('img[src], image[href]')) return 'ảnh/video';
    return '';
  }

  const skipLine = /^(Thích|Bình luận|Chia sẻ|Like|Comment|Share|Send|Gửi|Xem thêm|See more)$/i;
  const skipSection = /^(Giới thiệu|Intro|About|Ảnh|Photos|Bạn bè|Friends|Tóm tắt về thành viên|Mức độ tham gia|Bình luận|Comments)$/i;
  const storyCards = [...document.querySelectorAll('[data-ad-rendering-role="story_message"], [data-ad-preview="message"]')]
    .map(storyCardFor)
    .filter(Boolean);
  const articles = [
    ...new Set([
      ...document.querySelectorAll('[role="main"] [role="article"], [role="article"]'),
      ...document.querySelectorAll('[role="main"] [aria-posinset]'),
      ...storyCards,
    ]),
  ];
  const section = sectionWindow();
  const out = [];

  for (const article of articles) {
    if (!visibleArticle(article)) continue;
    if (!withinMemberPostsSection(article, section)) continue;

    const rawText = article.innerText || '';
    const text = clean(rawText);
    const media = mediaKind(article);
    if (!text && !media) continue;
    if (skipSection.test(text.slice(0, 60))) continue;
    if (/Không có hoạt động kiểm duyệt nào|No moderation activity/i.test(text)) continue;

    const lines = rawText
      .split('\n')
      .map(clean)
      .filter(Boolean)
      .filter((line) => !skipLine.test(line));

    const url = postUrl(article);
    if (memberPostsOnly && !url) continue;

    const message = richStoryText(article) || storyText(article);
    const fallbackLine = clean(lines.find((line) => !/^Facebook$/i.test(line)) || '');
    const title = message || fallbackLine || (media ? `Bài viết có ${media}` : 'Bài viết có ảnh/video');
    const time = postTime(article);
    const body = message || '';
    const id = `${url || location.href}|${title.slice(0, 120)}`;

    out.push({
      id,
      title: title.slice(0, 180),
      text: body.slice(0, 1400),
      time,
      url,
    });
  }

  return out;
}
