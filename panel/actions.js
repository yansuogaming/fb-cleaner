function bind() {
  const back = $('#back');
  if (back) {
    back.onclick = () => {
      if (state.view === 'posts') state.view = state.postMode === 'profile' ? 'home' : 'groups';
      else state.view = 'home';
      save();
      render();
    };
  }

  const scanGroupsTile = $('#scanGroups');
  if (scanGroupsTile) {
    scanGroupsTile.onclick = () => {
      state.view = 'groups';
      save();
      render();
      scanGroups();
    };
  }

  const scanProfileTile = $('#scanProfile');
  if (scanProfileTile) scanProfileTile.onclick = () => scanProfile(true);

  const adminTile = $('#admin');
  if (adminTile) {
    adminTile.onclick = () => {
      state.view = 'admin';
      save();
      render();
      if (!hasAdminManagedScanData()) scanGroups();
    };
  }

  const openAdminView = $('#openAdminView');
  if (openAdminView) {
    openAdminView.onclick = () => {
      state.view = 'admin';
      save();
      render();
      if (!hasAdminManagedScanData()) scanGroups();
    };
  }

  const pageSize = $('#pageSize');
  if (pageSize) {
    pageSize.onchange = () => {
      state.pageSize = normalizePageSize(pageSize.value);
      state.groupPage = 1;
      state.adminPage = 1;
      state.postPage = 1;
      save();
      render();
    };
  }

  const doScanGroups = $('#doScanGroups');
  if (doScanGroups) doScanGroups.onclick = scanGroups;

  const leaveSelectedGroupsButton = $('#leaveSelectedGroups');
  if (leaveSelectedGroupsButton) leaveSelectedGroupsButton.onclick = leaveSelectedGroups;

  const cancelButton = $('#cancel');
  if (cancelButton) cancelButton.onclick = cancel;

  const groupSearch = $('#groupSearch');
  bindSearchOnEnter(groupSearch, 'groupSearch', 'groupPage');

  const adminSearch = $('#adminSearch');
  bindSearchOnEnter(adminSearch, 'adminSearch', 'adminPage');

  document.querySelectorAll('[data-gidx]').forEach((button) => {
    button.onclick = () => {
      state.selectedGroup = state.groups[Number(button.dataset.gidx)];
      state.posts = [];
      state.selectedPosts = {};
      state.deleteResults = [];
      state.postMode = 'group';
      state.view = 'posts';
      save();
      render();
      scanPosts();
    };
  });

  document.querySelectorAll('[data-leave-gidx]').forEach((button) => {
    button.onclick = () => leaveGroup(Number(button.dataset.leaveGidx));
  });

  document.querySelectorAll('.groupCheck').forEach((checkbox) => {
    checkbox.onchange = () => {
      state.selectedGroups[checkbox.dataset.url] = checkbox.checked;
      save();
      render();
    };
  });

  const selectVisibleGroups = $('#selectVisibleGroups');
  if (selectVisibleGroups) {
    selectVisibleGroups.onchange = () => {
      pageItems(filteredGroups(state.groupSearch), state.groupPage).forEach((group) => {
        const key = groupSelectionKey(group);
        if (key) state.selectedGroups[key] = selectVisibleGroups.checked;
      });
      save();
      render();
    };
  }

  document.querySelectorAll('[data-open]').forEach((button) => {
    button.onclick = () => chrome.tabs.create({ url: button.dataset.open, active: true });
  });

  const prevG = $('#prevG');
  if (prevG) prevG.onclick = () => setPage('groupPage', state.groupPage - 1, pages(filteredGroups(state.groupSearch).length));
  const nextG = $('#nextG');
  if (nextG) nextG.onclick = () => setPage('groupPage', state.groupPage + 1, pages(filteredGroups(state.groupSearch).length));

  const prevA = $('#prevA');
  if (prevA) prevA.onclick = () => setPage('adminPage', state.adminPage - 1, pages(filteredManagedGroups(state.adminSearch).length));
  const nextA = $('#nextA');
  if (nextA) nextA.onclick = () => setPage('adminPage', state.adminPage + 1, pages(filteredManagedGroups(state.adminSearch).length));

  const postSearch = $('#postSearch');
  bindSearchOnEnter(postSearch, 'postSearch', 'postPage');

  const doScanPosts = $('#doScanPosts');
  if (doScanPosts) doScanPosts.onclick = scanPosts;

  const deleteButton = $('#deleteSel');
  if (deleteButton) deleteButton.onclick = deleteSelectedPosts;

  const prevP = $('#prevP');
  if (prevP) prevP.onclick = () => setPage('postPage', state.postPage - 1, pages(filteredPosts().length));
  const nextP = $('#nextP');
  if (nextP) nextP.onclick = () => setPage('postPage', state.postPage + 1, pages(filteredPosts().length));

  document.querySelectorAll('.postCheck').forEach((checkbox) => {
    checkbox.onchange = () => {
      state.selectedPosts[checkbox.dataset.id] = checkbox.checked;
      save();
      render();
    };
  });

  const selectPage = $('#selectPage');
  if (selectPage) {
    selectPage.onchange = () => {
      pageItems(filteredPosts(), state.postPage).forEach((post) => {
        state.selectedPosts[post.id] = selectPage.checked;
      });
      save();
      render();
    };
  }
}

function setPage(key, page, maxPage) {
  state[key] = Math.max(1, Math.min(maxPage, page));
  save();
  render();
}

function bindSearchOnEnter(input, searchKey, pageKey) {
  if (!input) return;

  input.onkeydown = (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    state[searchKey] = input.value.trim();
    state[pageKey] = 1;
    save();
    render();
  };
}

async function startJob(type, payload) {
  const details = {
    groups: 'Đang quét danh sách nhóm.',
    posts: 'Đang mở nhóm và tìm bài viết của bạn.',
    profile: 'Đang quét trang cá nhân.',
    delete: 'Đang xoá các bài đã chọn.',
    leaveGroups: 'Đang xử lý nhóm đã chọn.',
  };

  setStatus('Đang chạy...', details[type] || 'Đang xử lý.', true);

  try {
    const res = await chrome.runtime.sendMessage({ cmd: 'start', type, payload });
    if (res?.error) {
      setStatus('Lỗi', res.error, false);
      return;
    }
    state.job = res.jobId;
    save();
    render();
  } catch (e) {
    setStatus('Lỗi', e.message || String(e), false);
  }
}

function scanGroups() {
  state.leaveResults = [];
  save();
  startJob('groups', {});
}

function scanPosts() {
  if (state.postMode === 'profile') {
    scanProfile(true);
    return;
  }

  if (!state.selectedGroup?.url) {
    setStatus('Lỗi', 'Chưa chọn nhóm.', false);
    return;
  }

  startJob('posts', { group: state.selectedGroup });
}

function scanProfile(clearPosts = true) {
  state.postMode = 'profile';
  state.selectedGroup = { name: 'Trang cá nhân' };
  state.view = 'posts';
  if (clearPosts) {
    state.posts = [];
    state.selectedPosts = {};
    state.deleteResults = [];
  }
  save();
  render();
  startJob('profile', {});
}

async function deleteSelectedPosts() {
  const posts = selectedPostList().filter((post) => post.url);
  if (!posts.length) {
    setStatus('Lỗi', 'Các bài đã chọn chưa có link để xoá.', false);
    return;
  }

  const ok = confirm(`Xoá ${posts.length} bài đã chọn? Hành động này sẽ thao tác trực tiếp trên Facebook.`);
  if (!ok) return;

  state.deleteResults = [];
  save();
  render();
  startJob('delete', {
    posts: posts.map((post) => ({
      id: post.id,
      url: post.url,
      title: post.title,
    })),
  });
}

async function leaveGroup(index) {
  const group = state.groups[index];
  if (!group?.url) {
    setStatus('Lỗi', 'Nhóm này chưa có link để rời.', false);
    return;
  }

  const actionLabel = group.pendingRequest ? 'Hủy yêu cầu tham gia' : 'Rời nhóm';
  const ok = confirm(`${actionLabel} "${group.name || group.url}"? Hành động này sẽ thao tác trực tiếp trên Facebook.`);
  if (!ok) return;

  state.leaveResults = [];
  save();
  render();
  startJob('leaveGroups', {
    groups: [
      {
        name: group.name,
        url: group.url,
        pendingRequest: Boolean(group.pendingRequest),
      },
    ],
  });
}

async function leaveSelectedGroups() {
  const groups = selectedGroupList().filter((group) => group.url);
  if (!groups.length) {
    setStatus('Lỗi', 'Chưa chọn nhóm để rời.', false);
    return;
  }

  const pendingCount = groups.filter((group) => group.pendingRequest).length;
  const leaveCount = groups.length - pendingCount;
  const ok = confirm(`Xử lý ${groups.length} nhóm đã chọn (${leaveCount} rời nhóm, ${pendingCount} hủy yêu cầu)? Hành động này sẽ thao tác trực tiếp trên Facebook.`);
  if (!ok) return;

  state.leaveResults = [];
  save();
  render();
  startJob('leaveGroups', {
    groups: groups.map((group) => ({
      name: group.name,
      url: group.url,
      pendingRequest: Boolean(group.pendingRequest),
    })),
  });
}

async function cancel() {
  await chrome.runtime.sendMessage({ cmd: 'cancel', jobId: state.job }).catch(() => null);
  setStatus('Đã huỷ', 'Bạn có thể chạy lại bất cứ lúc nào.', false);
  state.job = null;
  save();
  render();
}

function poll() {
  setInterval(async () => {
    if (polling) return;
    polling = true;

    try {
      const result = await chrome.runtime.sendMessage({ cmd: 'status' }).catch(() => null);
      if (!result) return;

      if (result.busy) {
        state.busy = true;
        state.status = result.status || 'Đang chạy...';
        state.detail = result.detail || '';
        state.debug = result.debug || '';
        if (result.type === 'groups' && Array.isArray(result.groups) && result.groups.length) {
          state.groups = normalizeGroups(result.groups);
        }
        save();
        render();
        return;
      }

      if (!state.busy) return;

      state.busy = false;
      state.job = null;
      state.debug = result.debug || '';

      if (result.error) {
        state.status = 'Lỗi';
        state.detail = result.error;
      } else if (result.resultType === 'groups') {
        state.groups = normalizeGroups(result.groups || []);
        state.selectedGroups = {};
        const pendingCount = state.groups.filter((group) => group.pendingRequest).length;
        const joinedCount = state.groups.length - pendingCount;
        const managedCount = state.groups.filter((group) => group.adminManaged).length;
        state.status = 'Đã cập nhật';
        state.detail = `Tìm thấy ${joinedCount} nhóm đã tham gia${pendingCount ? ` và ${pendingCount} yêu cầu đang chờ` : ''}${managedCount ? `, ${managedCount} nhóm do bạn quản lý` : ''}.`;
        if (state.view !== 'admin') state.view = 'groups';
      } else if (result.resultType === 'posts') {
        state.posts = result.posts || [];
        state.selectedPosts = {};
        state.deleteResults = [];
        state.postMode = 'group';
        state.status = 'Đã cập nhật';
        state.detail = `Tìm thấy ${state.posts.length} bài viết trong nhóm.`;
        state.view = 'posts';
      } else if (result.resultType === 'profile') {
        state.posts = result.posts || [];
        state.selectedPosts = {};
        state.deleteResults = [];
        state.postMode = 'profile';
        state.selectedGroup = { name: 'Trang cá nhân' };
        state.status = 'Đã cập nhật';
        state.detail = `Tìm thấy ${state.posts.length} bài viết trên trang cá nhân.`;
        state.view = 'posts';
      } else if (result.resultType === 'delete') {
        state.deleteResults = result.deleteResults || [];
        const deletedIds = new Set(state.deleteResults.filter((item) => item.ok).map((item) => item.id));
        if (deletedIds.size) state.posts = state.posts.filter((post) => !deletedIds.has(post.id));
        state.selectedPosts = {};
        const ok = state.deleteResults.filter((item) => item.ok).length;
        state.status = 'Đã xử lý xoá';
        state.detail = `Thành công ${ok}/${state.deleteResults.length}.`;
        state.view = 'posts';
      } else if (result.resultType === 'leaveGroups') {
        state.leaveResults = result.leaveResults || [];
        const leftUrls = new Set(state.leaveResults.filter((item) => item.ok).map((item) => item.url));
        if (leftUrls.size) {
          state.groups = state.groups.filter((group) => !leftUrls.has(group.url));
          if (leftUrls.has(state.selectedGroup?.url)) state.selectedGroup = null;
        }
        state.leaveResults.forEach((item) => {
          if (item.url) delete state.selectedGroups[item.url];
        });
        const ok = state.leaveResults.filter((item) => item.ok).length;
        state.status = 'Đã xử lý nhóm';
        state.detail = `Thành công ${ok}/${state.leaveResults.length}.`;
        state.view = 'groups';
      }

      save();
      render();
    } finally {
      polling = false;
    }
  }, 900);
}
