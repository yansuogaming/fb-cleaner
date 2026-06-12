const $ = (sel) => document.querySelector(sel);
const PAGE_SIZE_OPTIONS = [20, 50, 100, 200, 300, 500];
const STORAGE_KEY = 'fc_state_v13';

const DEFAULT_STATE = {
  view: 'home',
  status: 'Sẵn sàng',
  detail: 'Chọn tính năng để bắt đầu.',
  busy: false,
  groups: [],
  posts: [],
  groupPage: 1,
  postPage: 1,
  adminPage: 1,
  pageSize: 20,
  groupSearch: '',
  postSearch: '',
  adminSearch: '',
  selectedGroup: null,
  selectedGroups: {},
  selectedPosts: {},
  job: null,
  debug: '',
  postMode: 'group',
  deleteResults: [],
  leaveResults: [],
};

let state = { ...DEFAULT_STATE };
let polling = false;

async function load() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  state = {
    ...DEFAULT_STATE,
    ...(stored[STORAGE_KEY] || {}),
    busy: false,
    job: null,
  };
  state.selectedPosts = state.selectedPosts || {};
  state.selectedGroups = state.selectedGroups || {};
  state.pageSize = normalizePageSize(state.pageSize);
  state.leaveResults = state.leaveResults || [];
  state.groups = normalizeGroups(state.groups);
  const groupUrls = new Set(state.groups.map((group) => group.url).filter(Boolean));
  state.selectedGroups = Object.fromEntries(
    Object.entries(state.selectedGroups).filter(([url, selected]) => selected && groupUrls.has(url))
  );
  render();
  poll();
  releaseActiveFacebookScroll();
}

function save() {
  chrome.storage.local.set({
    [STORAGE_KEY]: {
      ...state,
      busy: false,
      job: null,
    },
  });
}

function setStatus(status, detail, busy = false, debug = '') {
  state.status = status;
  state.detail = detail;
  state.busy = busy;
  if (debug) state.debug = debug;
  save();
  render();
}

function releaseActiveFacebookScroll() {
  chrome.runtime.sendMessage({ cmd: 'releaseScroll' }).catch(() => null);
}

function normalizePageSize(value) {
  const size = Number(value);
  return PAGE_SIZE_OPTIONS.includes(size) ? size : PAGE_SIZE_OPTIONS[0];
}

function currentPageSize() {
  state.pageSize = normalizePageSize(state.pageSize);
  return state.pageSize;
}

function pageItems(items, page) {
  const perPage = currentPageSize();
  return items.slice((page - 1) * perPage, page * perPage);
}

function pages(total) {
  return Math.max(1, Math.ceil(total / currentPageSize()));
}

function esc(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}
