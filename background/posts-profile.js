async function scanProfile() {
  job.status = 'Đang quét trang cá nhân';
  job.detail = 'Mở trang cá nhân rồi cuộn để thu bài viết.';

  const tabId = await createTab('https://www.facebook.com/me');
  lastScanTabId = tabId;
  const posts = await collectScrollablePosts(tabId);

  job.resultType = 'profile';
  job.posts = posts;
  job.detail = `Tìm thấy ${posts.length} bài viết trên trang cá nhân.`;
}

