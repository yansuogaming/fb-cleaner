const IDLE_JOB = {
  busy: false,
  cancel: false,
  status: 'Sẵn sàng',
  detail: '',
  debug: '',
  resultType: null,
  groups: [],
  posts: [],
  deleteResults: [],
  leaveResults: [],
  error: null,
  tabId: null,
  closeTabWhenDone: false,
  startedAt: null,
  type: null,
};

let job = { ...IDLE_JOB };
let lastScanTabId = null;
let lastGroupListTabId = null;
