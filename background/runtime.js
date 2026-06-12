chrome.runtime.onInstalled.addListener(() => {
  const behavior = chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true });
  behavior?.catch?.(() => {});
});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (e) {
    // Older Chrome builds may rely on setPanelBehavior instead.
  } finally {
    await releaseFacebookScroll(tab?.id).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  handleMessage(msg || {})
    .then(send)
    .catch((e) => send({ error: e.message || String(e) }));
  return true;
});

async function handleMessage(msg) {
  if (msg.cmd === 'start') {
    if (job.busy) return { error: 'Đang có tiến trình chạy, hãy huỷ trước.' };

    job = {
      ...IDLE_JOB,
      busy: true,
      cancel: false,
      status: 'Đang chuẩn bị',
      startedAt: Date.now(),
      type: msg.type,
    };

    run(msg.type, msg.payload || {});
    return { jobId: job.startedAt };
  }

  if (msg.cmd === 'cancel') {
    job.cancel = true;
    await closeJobTab();
    job.busy = false;
    job.status = 'Đã huỷ';
    job.detail = 'Bạn có thể chạy lại bất cứ lúc nào.';
    return { ok: true };
  }

  if (msg.cmd === 'status') return job;

  if (msg.cmd === 'releaseScroll') return releaseFacebookScroll();

  return { error: 'Lệnh không hợp lệ.' };
}

async function run(type, payload) {
  try {
    if (type === 'groups') await scanGroups();
    else if (type === 'posts') await scanPosts(payload);
    else if (type === 'profile') await scanProfile(payload);
    else if (type === 'delete') await deletePosts(payload);
    else if (type === 'leaveGroups') await leaveGroups(payload);
    else throw new Error('Không nhận diện được chức năng cần chạy.');
  } catch (e) {
    job.error = e.message || String(e);
    job.status = 'Lỗi';
    job.detail = job.error;
  } finally {
    await closeJobTab();
    job.busy = false;
  }
}
