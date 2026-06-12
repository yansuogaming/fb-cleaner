function header(title, sub, back = true) {
  return `
    <div class="top">
      ${back ? '<button class="back" id="back" aria-label="Quay lại">&lsaquo;</button>' : ''}
      <div class="logo"><span>FC</span></div>
      <div class="title">
        <h1>${esc(title)}</h1>
        <p>${esc(sub)}</p>
      </div>
    </div>
  `;
}

function statusBox() {
  const cls = state.busy ? 'warn' : state.status.includes('Lỗi') ? 'bad' : '';
  return `
    <div class="status">
      <div class="dot ${cls}"></div>
      <div>
        <b>${esc(state.status)}</b>
        <span>${esc(state.detail)}</span>
        ${state.busy ? '<div class="progress"><i></i></div>' : ''}
        ${state.debug ? `<div class="debug">${esc(state.debug)}</div>` : ''}
      </div>
    </div>
  `;
}

function render() {
  const views = {
    home,
    groups,
    posts,
    admin,
  };
  const html = (views[state.view] || home)();
  document.getElementById('app').innerHTML = `<div class="shell">${html}</div>`;
  bind();
}

function home() {
  return `
    ${header('Facebook Cleaner Pro', 'Quét bài, quản trị nhóm, xoá bài đã chọn', false)}
    ${statusBox()}
    <div class="grid">
      <button class="tile" id="scanProfile">
        <h2>Quét bài viết trang cá nhân</h2>
        <p>Tự mở trang cá nhân, cuộn trang và lấy danh sách bài viết.</p>
      </button>
      <button class="tile" id="scanGroups">
        <h2>Quét bài viết trong nhóm</h2>
        <p>Lấy nhóm đã tham gia, chọn nhóm rồi quét bài viết của bạn trong nhóm đó.</p>
      </button>
      <button class="tile orange" id="admin">
        <h2>Công cụ quản trị nhóm</h2>
        <p>Mở nhanh khu quản trị, bài chờ duyệt, thành viên và nội dung báo cáo.</p>
      </button>
    </div>
  `;
}

function filteredGroups(search) {
  const query = search.toLowerCase();
  return state.groups.filter((group) => (group.name || '').toLowerCase().includes(query));
}

function cleanGroupName(name) {
  const value = String(name || '')
    .replace(/\s+/g, ' ')
    .replace(/^(Xem nhóm|View group)\s*/i, '')
    .replace(/^Chưa đọc\s*/i, '')
    .replace(/\s+Đã yêu cầu tham gia vào.*$/i, '')
    .replace(/\s+Requested to join.*$/i, '')
    .replace(/\s+Request sent.*$/i, '')
    .replace(/\s*(\d+\s*)?(giây|phút|giờ|ngày|tuần|tháng|năm|second|minute|hour|day|week|month|year)s?\s*$/i, '')
    .trim();

  return (
    (value.match(/(?:bình luận|comment)\s+trong\s+(.+)$/i) || [])[1] ||
    (value.match(/quyền riêng tư của\s+(.+?)\s+từ\s+/i) || [])[1] ||
    (value.match(/tên của nhóm\s+(.+)$/i) || [])[1] ||
    (value.match(/đến với\s+(.+?)\.\s/i) || [])[1] ||
    value
  ).trim();
}

function normalizeGroups(groups = []) {
  return groups.map((group) => ({
    ...group,
    name: cleanGroupName(group.name),
  }));
}

function pageSizeControl() {
  return `
    <label class="pageSize">
      <span>Hiển thị</span>
      <select id="pageSize">
        ${PAGE_SIZE_OPTIONS.map((size) => `<option value="${size}" ${currentPageSize() === size ? 'selected' : ''}>${size}</option>`).join('')}
      </select>
      <span>/ trang</span>
    </label>
  `;
}

function groupSelectionKey(group) {
  return group?.url || '';
}

function selectedGroupList() {
  return state.groups.filter((group) => state.selectedGroups?.[groupSelectionKey(group)]);
}

function hasAdminManagedScanData() {
  return state.groups.some((group) => Object.prototype.hasOwnProperty.call(group, 'adminManaged'));
}

function managedGroupList() {
  return state.groups.filter((group) => group.adminManaged);
}

function filteredManagedGroups(search) {
  const query = search.toLowerCase();
  return managedGroupList().filter((group) => (group.name || '').toLowerCase().includes(query));
}

function groups() {
  const arr = filteredGroups(state.groupSearch);
  const pg = pages(arr.length);
  state.groupPage = Math.min(state.groupPage, pg);
  const visibleGroups = pageItems(arr, state.groupPage);
  const selected = selectedGroupList().length;
  const allVisibleSelected = visibleGroups.length > 0 && visibleGroups.every((group) => state.selectedGroups[groupSelectionKey(group)]);
  const pendingCount = arr.filter((group) => group.pendingRequest).length;
  const joinedCount = arr.length - pendingCount;

  return `
    ${header('Quét bài viết nhóm', 'Chọn nhóm rồi quét bài viết của bạn')}
    ${statusBox()}
    <div class="bar">
      <button class="btn" id="doScanGroups" ${state.busy ? 'disabled' : ''}>Quét lại danh sách nhóm</button>
      ${state.busy ? '<button class="btn bad" id="cancel">Huỷ quét</button>' : ''}
      <button class="btn secondary" id="openAdminView">Quản trị nhóm</button>
      <button class="btn bad" id="leaveSelectedGroups" ${selected && !state.busy ? '' : 'disabled'}>Rời/Hủy đã chọn (${selected})</button>
    </div>
    <input class="input" id="groupSearch" value="${esc(state.groupSearch)}" placeholder="Gõ tên nhóm rồi nhấn Enter...">
    <div class="listTools">
      <div class="muted meta">${joinedCount} nhóm đã tham gia${pendingCount ? ` · ${pendingCount} yêu cầu đang chờ` : ''} · Trang ${state.groupPage}/${pg}</div>
      ${pageSizeControl()}
    </div>
    <label class="checkLine">
      <input type="checkbox" class="check" id="selectVisibleGroups" ${allVisibleSelected ? 'checked' : ''}>
      Chọn tất cả nhóm đang hiện
    </label>
    <div class="list">
      ${
        visibleGroups
          .map((group) => `
            <div class="row groupRow">
              <label class="groupSelect">
                <input type="checkbox" class="check groupCheck" data-url="${esc(groupSelectionKey(group))}" ${state.selectedGroups[groupSelectionKey(group)] ? 'checked' : ''}>
                <span class="rowMain">
                  <span class="rowTitle">${esc(group.name)}${group.adminManaged ? ' <span class="tag">Quản lý</span>' : ''}${group.pendingRequest ? ' <span class="tag warn">Đang chờ duyệt</span>' : ''}</span>
                  <span class="debug">${esc(group.url)}</span>
                </span>
              </label>
              <div class="rowActions">
                <button class="btn" data-gidx="${state.groups.indexOf(group)}" ${state.busy ? 'disabled' : ''}>Chọn</button>
                <button class="btn bad" data-leave-gidx="${state.groups.indexOf(group)}" ${state.busy ? 'disabled' : ''}>${group.pendingRequest ? 'Hủy yêu cầu' : 'Rời nhóm'}</button>
              </div>
            </div>
          `)
          .join('') || '<div class="empty">Chưa có danh sách nhóm.</div>'
      }
    </div>
    ${leaveSummary()}
    <div class="pager">
      <button class="btn secondary" id="prevG" ${state.groupPage <= 1 ? 'disabled' : ''}>Trước</button>
      <span class="pill">Trang ${state.groupPage}/${pg}</span>
      <button class="btn secondary" id="nextG" ${state.groupPage >= pg ? 'disabled' : ''}>Sau</button>
    </div>
  `;
}

function admin() {
  const arr = filteredManagedGroups(state.adminSearch);
  const pg = pages(arr.length);
  state.adminPage = Math.min(state.adminPage, pg);
  const visibleGroups = pageItems(arr, state.adminPage);
  const emptyText = hasAdminManagedScanData()
    ? 'Không thấy nhóm do bạn quản lý trong danh sách đã quét.'
    : 'Chưa có dữ liệu nhóm do bạn quản lý. Bấm quét lại danh sách nhóm.';

  return `
    ${header('Công cụ quản trị nhóm', 'Mở nhanh đúng khu vực cần xử lý')}
    ${statusBox()}
    <div class="bar">
      <button class="btn" id="doScanGroups" ${state.busy ? 'disabled' : ''}>Quét lại danh sách nhóm</button>
      ${state.busy ? '<button class="btn bad" id="cancel">Huỷ quét</button>' : ''}
    </div>
    <input class="input" id="adminSearch" value="${esc(state.adminSearch)}" placeholder="Gõ tên nhóm quản trị rồi nhấn Enter...">
    <div class="listTools">
      <div class="muted meta">${arr.length} nhóm do bạn quản lý · Trang ${state.adminPage}/${pg}</div>
      ${pageSizeControl()}
    </div>
    <div class="list">
      ${
        visibleGroups
          .map((group) => {
            const links = adminLinks(group);
            return `
              <div class="row adminRow">
                <div class="rowMain">
                  <div class="rowTitle">${esc(group.name)}</div>
                  <div class="debug">${esc(group.url)}</div>
                </div>
                <div class="rowActions">
                  ${links.map((link) => `<button class="btn secondary" data-open="${esc(link.url)}">${esc(link.label)}</button>`).join('')}
                </div>
              </div>
            `;
          })
          .join('') || `<div class="empty">${emptyText}</div>`
      }
    </div>
    <div class="pager">
      <button class="btn secondary" id="prevA" ${state.adminPage <= 1 ? 'disabled' : ''}>Trước</button>
      <span class="pill">Trang ${state.adminPage}/${pg}</span>
      <button class="btn secondary" id="nextA" ${state.adminPage >= pg ? 'disabled' : ''}>Sau</button>
    </div>
  `;
}

function groupBaseUrl(group) {
  try {
    const url = new URL(group.url);
    const match = url.pathname.match(/\/groups\/([^/]+)/);
    if (match) return `https://www.facebook.com/groups/${match[1]}`;
  } catch (e) {
    // Fall through to stored URL.
  }
  return (group.url || '').replace(/\/$/, '');
}

function adminLinks(group) {
  const base = groupBaseUrl(group);
  return [
    { label: 'Quản trị', url: `${base}/admin/` },
    { label: 'Bài chờ duyệt', url: `${base}/pending_posts` },
    { label: 'Thành viên', url: `${base}/member-requests` },
    { label: 'Báo cáo', url: `${base}/reported_content` },
  ];
}

function filteredPosts() {
  const query = state.postSearch.toLowerCase();
  return state.posts.filter((post) => (post.text || post.title || '').toLowerCase().includes(query));
}

function selectedPostList() {
  return state.posts.filter((post) => state.selectedPosts?.[post.id]);
}

function posts() {
  const arr = filteredPosts();
  const pg = pages(arr.length);
  state.postPage = Math.min(state.postPage, pg);
  const visiblePosts = pageItems(arr, state.postPage);
  const selected = selectedPostList().length;
  const allVisibleSelected = visiblePosts.length > 0 && visiblePosts.every((post) => state.selectedPosts[post.id]);
  const isProfile = state.postMode === 'profile';
  const title = isProfile ? 'Bài viết trang cá nhân' : 'Bài viết trong nhóm';
  const sub = isProfile ? 'Trang cá nhân của bạn' : state.selectedGroup?.name || 'Đã chọn nhóm';
  const scanLabel = isProfile ? 'Quét lại trang cá nhân' : 'Quét lại bài viết nhóm';
  const empty = isProfile
    ? 'Chưa quét được bài nào trên trang cá nhân.'
    : 'Chưa quét được bài nào trong nhóm đã chọn.';

  return `
    ${header(title, sub)}
    ${statusBox()}
    <div class="bar">
      <button class="btn" id="doScanPosts" ${state.busy ? 'disabled' : ''}>${scanLabel}</button>
      ${state.busy ? '<button class="btn bad" id="cancel">Huỷ quét</button>' : ''}
      <button class="btn bad" id="deleteSel" ${selected && !state.busy ? '' : 'disabled'}>Xoá bài đã chọn (${selected})</button>
    </div>
    <div class="panel">
      <input class="input" id="postSearch" value="${esc(state.postSearch)}" placeholder="Gõ nội dung rồi nhấn Enter...">
      <div class="listTools">
        <div class="muted meta">${arr.length} bài · Trang ${state.postPage}/${pg}</div>
        ${pageSizeControl()}
      </div>
      <label class="checkLine">
        <input type="checkbox" class="check" id="selectPage" ${allVisibleSelected ? 'checked' : ''}>
        Chọn tất cả bài đang hiện
      </label>
    </div>
    <div class="list">
      ${
        visiblePosts
          .map((post) => `
            <div class="row postRow">
              <label class="postSelect">
                <input type="checkbox" class="check postCheck" data-id="${esc(post.id)}" ${state.selectedPosts[post.id] ? 'checked' : ''}>
                <span class="rowMain">
                  <span class="rowTitle">${esc(post.title || 'Bài viết')}</span>
                  <span class="muted">${esc(post.time || '')}</span>
                </span>
              </label>
              ${post.url ? `<button class="btn secondary" data-open="${esc(post.url)}">Mở</button>` : ''}
            </div>
          `)
          .join('') || `<div class="empty">${empty}</div>`
      }
    </div>
    ${deleteSummary()}
    <div class="pager">
      <button class="btn secondary" id="prevP" ${state.postPage <= 1 ? 'disabled' : ''}>Trước</button>
      <span class="pill">Trang ${state.postPage}/${pg}</span>
      <button class="btn secondary" id="nextP" ${state.postPage >= pg ? 'disabled' : ''}>Sau</button>
    </div>
  `;
}

function deleteSummary() {
  if (!state.deleteResults?.length) return '';
  const ok = state.deleteResults.filter((item) => item.ok).length;
  const failed = state.deleteResults.length - ok;
  return `
    <div class="panel">
      <b>Kết quả xoá gần nhất</b>
      <div class="muted meta">Thành công ${ok}, lỗi ${failed}</div>
      ${
        failed
          ? `<div class="debug">${esc(
              state.deleteResults
                .filter((item) => !item.ok)
                .slice(0, 5)
                .map((item) => `${item.title || item.url || item.id}: ${item.reason || 'Không rõ lỗi'}`)
                .join('\n')
            )}</div>`
          : ''
      }
    </div>
  `;
}

function leaveSummary() {
  if (!state.leaveResults?.length) return '';
  const ok = state.leaveResults.filter((item) => item.ok).length;
  const failed = state.leaveResults.length - ok;
  return `
    <div class="panel">
      <b>Kết quả rời/hủy gần nhất</b>
      <div class="muted meta">Thành công ${ok}, lỗi ${failed}</div>
      ${
        failed
          ? `<div class="debug">${esc(
              state.leaveResults
                .filter((item) => !item.ok)
                .slice(0, 5)
                .map((item) => `${item.name || item.url || 'Nhóm'}: ${item.reason || 'Không rõ lỗi'}`)
                .join('\n')
            )}</div>`
          : ''
      }
    </div>
  `;
}
