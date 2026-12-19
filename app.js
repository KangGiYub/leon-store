// =========================================================
// [PART 1/6] 1. SUPABASE 초기 설정, 전역 상태, 보안 유틸리티
// =========================================================
const SUPABASE_URL = 'https://edwzkpsqsajpeorinvnw.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVkd3prcHNxc2FqcGVvcmludm53Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNzg5NjEsImV4cCI6MjExMTk1NDk2MX0.aePehIW5Ab6CAMaa89zMk2ZhfY1Ns6yKqg0Ur_85ngk';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const state = {
  items: [],
  applies: [],
  orders: [],
  managers: [],
  adminManagers: [],
  secretItems: [],
  secretLogs: [],
  notices: [],
  staffStocks: [],
  merchants: [],
  merchantStaffList: [],
  wholesaleOrders: [],
  craftRecipes: [],
  currentFloor: 'ALL',
  adminCodeToken: null,
  secretAdminToken: null,
  currentStaff: null,
  staffCodeToken: null,
  currentMerchant: null,
  merchantCodeToken: null,
  selectedOrderItem: null,
  addItemTargetShop: '스토어 직영',
  activeWorkspace: 'lobby',
  cart: [],
  editingNoticeId: null,
  isTradeHistoryTabActive: false,
  completedPage: 1,
  completedSearch: '',
  merchantOrderFilter: 'ALL',
  businessHours: '평일 19:00 ~ 02:00 / 주말 유동 운영 (부재 시 예약 접수)',
  prevItemPrices: JSON.parse(localStorage.getItem('vb_prev_prices') || '{}'),
  favoriteItemIds: JSON.parse(localStorage.getItem('vb_fav_items_v1') || '[]')
};

let activeStaffTab = 'stock';
let activeAdminSubTab = 'settlement';
let activeOrderFilter = 'ALL';
let completedOrderFilter = 'ALL';
let adminSettlementPeriodFilter = 'UNSETTLED';
let pendingAssignOrderCode = null;
let pendingReassignOrderCode = null;
let isStockLogOpen = false;
let recommendedPricesMap = {};
const revealTimers = {};
const expandedOrderGroups = {};

function getOrCreateDeviceToken() {
  const key = 'vb_store_device_token_v1';
  let token = localStorage.getItem(key);
  if (!token) {
    const arr = new Uint8Array(24);
    window.crypto.getRandomValues(arr);
    token = Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(key, token);
  }
  return token;
}

function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function getOrderTotal(ord) {
  if (Number(ord.total_price) > 0) return Number(ord.total_price);
  const item = state.items.find(i => i.shop === ord.shop && i.name === ord.item_name);
  if (!item) return 0;
  const unit = ord.type === '구매 신청' ? Number(item.sell_price) : Number(item.buy_price);
  return unit * Number(ord.qty);
}

async function withLock(btn, asyncFn) {
  if (btn) btn.disabled = true;
  try {
    await asyncFn();
  } catch (err) {
    console.error(err);
    alert('처리 중 오류가 발생했습니다: ' + (err.message || '서버 통신 실패'));
  } finally {
    if (btn) btn.disabled = false;
  }
}

function playAlertSound(isSecret = false) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [isSecret ? 440 : 880, isSecret ? 330 : 1174.66].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.18;
      osc.type = isSecret ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.15, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.35);
    });
  } catch (e) {}
}

function showToastAlert(title, message = '', isSecret = false) {
  let container = document.getElementById('toastAlertContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastAlertContainer';
    container.style.cssText = 'position:fixed; top:115px; right:20px; z-index:9999; display:flex; flex-direction:column; gap:10px; max-width:340px;';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.style.cssText = isSecret
    ? 'background:#18181b; color:#fff; border:1px solid #ef4444; border-left:5px solid #ef4444; padding:14px 16px; border-radius:8px; box-shadow:0 10px 25px rgba(0,0,0,0.4); font-size:13px; line-height:1.5; animation:fadeIn 0.2s ease;'
    : 'background:#0f172a; color:#fff; border:1px solid #334155; border-left:5px solid #b48a3e; padding:14px 16px; border-radius:8px; box-shadow:0 10px 25px rgba(15,23,42,0.25); font-size:13px; line-height:1.5; animation:fadeIn 0.2s ease;';
  toast.innerHTML =
    '<div style="font-weight:800; font-size:14px; margin-bottom:4px; color:' + (isSecret ? '#f87171' : '#fbbf24') + ';">🔔 ' + escapeHTML(title) + '</div>' +
    (message ? '<div style="color:#e2e8f0;">' + message + '</div>' : '');
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, 6000);
}
// =========================================================
// [PART 2/6] 2. 초기화, 뷰·탭 전환, 실시간 구독 & 이벤트 바인딩
// =========================================================
document.addEventListener('DOMContentLoaded', () => {
  try {
    const savedStaff = JSON.parse(sessionStorage.getItem('vb_staff_session') || 'null');
    if (savedStaff) {
      state.currentStaff = savedStaff.staff;
      state.staffCodeToken = savedStaff.token;
    }
    const savedMrc = JSON.parse(sessionStorage.getItem('vb_merchant_session') || 'null');
    if (savedMrc) {
      state.currentMerchant = savedMrc.merchant;
      state.merchantCodeToken = savedMrc.token;
    }
    const savedCart = JSON.parse(localStorage.getItem('vb_store_cart_v1') || '[]');
    if (Array.isArray(savedCart)) state.cart = savedCart;
  } catch (e) {}

  updateCartBadge();
  bindEvents();
  fetchSurfaceData();
  setupRealtimeSubscriptions();
});

function switchWorkspaceTab(tab) {
  state.activeWorkspace = tab;
  const lobbySec = document.getElementById('lobbyWorkspaceSection');
  const staffSec = document.getElementById('staffWorkPanel');
  const adminSec = document.getElementById('adminSection');

  if (lobbySec) lobbySec.classList.toggle('hidden', tab !== 'lobby');
  if (staffSec) staffSec.classList.toggle('hidden', tab !== 'staff');
  if (adminSec) adminSec.classList.toggle('hidden', tab !== 'admin');

  document.getElementById('wsTabLobbyBtn')?.classList.toggle('active', tab === 'lobby');
  document.getElementById('wsTabStaffBtn')?.classList.toggle('active', tab === 'staff');
  document.getElementById('wsTabAdminBtn')?.classList.toggle('active', tab === 'admin');
}

function syncExclusiveViewMode() {
  const heroBanner = document.querySelector('.hero-banner-full');
  const floorGuide = document.getElementById('floorGuideSection');
  const itemCard = document.getElementById('itemListCard');
  const noticeSec = document.getElementById('noticeBoardSection');
  const activeCard = document.getElementById('activeOrdersCard');
  const compCard = document.getElementById('completedOrdersCard');
  const histBtn = document.getElementById('navTradeHistoryBtn');

  const isBoardVisible = noticeSec && !noticeSec.classList.contains('hidden');
  const isHistoryOpen = Boolean(state.isTradeHistoryTabActive);
  const isMerchantOpen = Boolean(state.currentMerchant);

  if (isHistoryOpen) {
    floorGuide?.classList.add('hidden');
    itemCard?.classList.add('hidden');
    noticeSec?.classList.add('hidden');
    activeCard?.classList.remove('hidden');
    compCard?.classList.remove('hidden');
    histBtn?.classList.add('active');
  } else {
    activeCard?.classList.add('hidden');
    compCard?.classList.add('hidden');
    histBtn?.classList.remove('active');
  }

  const hideTopHero = Boolean(isHistoryOpen || isBoardVisible || isMerchantOpen || state.currentFloor !== 'ALL');
  if (heroBanner) heroBanner.classList.toggle('hidden', hideTopHero);
}

function toggleTradeHistoryTab(openHistory) {
  state.isTradeHistoryTabActive = Boolean(openHistory);
  if (state.isTradeHistoryTabActive) {
    switchWorkspaceTab('lobby');
    document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.remove('active'));
    syncExclusiveViewMode();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    syncExclusiveViewMode();
    renderPublicItems();
  }
}

function triggerGlobalSearch() {
  state.isTradeHistoryTabActive = false;
  switchWorkspaceTab('lobby');
  const keyword = (document.getElementById('itemSearchInput')?.value || '').trim();
  if (keyword) {
    state.currentFloor = 'SEARCH';
    document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.remove('active'));
  }
  renderPublicItems();
  const targetEl = document.getElementById('itemListCard');
  if (targetEl && !targetEl.classList.contains('hidden')) {
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function setupRealtimeSubscriptions() {
  db.channel('public:items').on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, fetchSurfaceData).subscribe();
  db.channel('public:orders').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (payload) => {
    fetchSurfaceData();
    if (payload.eventType === 'INSERT' && payload.new && (state.adminCodeToken || state.currentStaff)) {
      const ord = payload.new;
      playAlertSound(false);
      showToastAlert('신규 거래 예약 (' + ord.shop + ')', '<strong>' + escapeHTML(ord.type) + '</strong>: ' + escapeHTML(ord.item_name) + ' (' + Number(ord.qty) + '개)<br>신청자: ' + escapeHTML(ord.buyer));
    }
  }).subscribe();
  db.channel('public:store_notices').on('postgres_changes', { event: '*', schema: 'public', table: 'store_notices' }, loadStoreNotices).subscribe();
  db.channel('public:secret_items').on('postgres_changes', { event: '*', schema: 'public', table: 'secret_items' }, () => {
    if (!document.getElementById('secretView').classList.contains('hidden')) fetchSecretData();
  }).subscribe();
  db.channel('public:secret_logs').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'secret_logs' }, (payload) => {
    if (state.secretAdminToken && payload.new) {
      fetchSecretData();
      playAlertSound(true);
      showToastAlert('지하 조달 암호화 전문 수신', '호출부호: <strong>' + escapeHTML(payload.new.caller) + '</strong><br>요청: ' + escapeHTML(payload.new.item), true);
    }
  }).subscribe();
}

function bindEvents() {
  document.querySelectorAll('#surfaceNav .nav-btn[data-floor]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.isTradeHistoryTabActive = false;
      switchWorkspaceTab('lobby');
      state.currentFloor = btn.dataset.floor;
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderPublicItems();
    });
  });

  document.getElementById('navTradeHistoryBtn')?.addEventListener('click', () => toggleTradeHistoryTab(true));

  document.querySelectorAll('.floor-guide-card[data-floor]').forEach(card => {
    card.addEventListener('click', () => {
      state.isTradeHistoryTabActive = false;
      switchWorkspaceTab('lobby');
      const targetFloor = card.dataset.floor;
      state.currentFloor = (state.currentFloor === targetFloor) ? 'ALL' : targetFloor;
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.floor === state.currentFloor));
      renderPublicItems();
    });
  });

  const searchInput = document.getElementById('itemSearchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      state.isTradeHistoryTabActive = false;
      switchWorkspaceTab('lobby');
      const kw = searchInput.value.trim();
      state.currentFloor = kw ? 'SEARCH' : 'ALL';
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.floor === state.currentFloor));
      renderPublicItems();
    });
    searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); triggerGlobalSearch(); } });
  }

  document.getElementById('backToAllFloorsBtn')?.addEventListener('click', () => {
    state.isTradeHistoryTabActive = false;
    state.currentFloor = 'ALL';
    const sInput = document.getElementById('itemSearchInput');
    if (sInput) sInput.value = '';
    document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.floor === 'ALL'));
    renderPublicItems();
  });

  document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => closeModal(btn.dataset.close)));

  let logoClickCount = 0, logoClickTimer = null;
  document.getElementById('brandLogo')?.addEventListener('click', () => {
    if (document.body.classList.contains('secret-mode')) return;
    logoClickCount++;
    clearTimeout(logoClickTimer);
    logoClickTimer = setTimeout(() => { logoClickCount = 0; }, 2500);
    if (logoClickCount >= 5) { logoClickCount = 0; enterSecretMode(); }
  });

  document.getElementById('adminNavBtn')?.addEventListener('click', handleAdminAuth);
  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toUpperCase();
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || e.target?.isContentEditable) return;
    if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '"' || e.key === '\'' || e.code === 'Quote')) {
      e.preventDefault();
      handleAdminAuth();
    }
  });

  document.getElementById('logoutAdminBtn')?.addEventListener('click', () => {
    state.adminCodeToken = null; state.applies = []; state.adminManagers = [];
    if (state.activeWorkspace === 'admin' && !canManageTopHr()) {
      state.activeWorkspace = state.currentStaff ? 'staff' : 'lobby';
    }
    renderAll();
  });

  document.getElementById('staffNavBtn')?.addEventListener('click', handleStaffAuth);
  document.getElementById('staffToggleWorkBtn')?.addEventListener('click', (e) => withLock(e.target, toggleOwnStaffStatus));
  document.getElementById('staffLogoutBtn')?.addEventListener('click', () => {
    state.currentStaff = null; state.staffCodeToken = null;
    sessionStorage.removeItem('vb_staff_session');
    state.activeWorkspace = state.adminCodeToken ? 'admin' : 'lobby';
    renderAll();
  });

  document.getElementById('orderSubmitForm')?.addEventListener('submit', (e) => { e.preventDefault(); withLock(e.submitter, confirmOrderSubmit); });
  document.getElementById('orderQty')?.addEventListener('input', () => { updateOrderTotal(); updateOrderModalSetHint(); });
  document.getElementById('cartSubmitForm')?.addEventListener('submit', (e) => { e.preventDefault(); withLock(e.submitter, confirmCartSubmit); });
  document.getElementById('stockTransferForm')?.addEventListener('submit', (e) => { e.preventDefault(); withLock(e.submitter, confirmStockTransfer); });
  document.getElementById('newItemForm')?.addEventListener('submit', (e) => { e.preventDefault(); withLock(e.submitter, submitNewItem); });
  document.getElementById('newItemFloor')?.addEventListener('change', (e) => {
    const stackEl = document.getElementById('newItemStackSize'), slotEl = document.getElementById('newItemTargetSlots');
    if (stackEl && slotEl) {
      stackEl.value = e.target.value === '1F 원자재관' ? 15 : 5;
      slotEl.value = e.target.value === '3F 명품관' ? 10 : 20;
    }
  });

  document.getElementById('orderBuyerAnon')?.addEventListener('change', (e) => {
    const inp = document.getElementById('orderBuyerName');
    if (inp) { inp.required = !e.target.checked; inp.placeholder = e.target.checked ? '미입력 시 자동 익명 처리 (선택)' : '인게임 닉네임 입력'; }
  });
  document.getElementById('cartBuyerAnon')?.addEventListener('change', (e) => {
    const inp = document.getElementById('cartBuyerName');
    if (inp) { inp.required = !e.target.checked; inp.placeholder = e.target.checked ? '미입력 시 자동 익명 처리 (선택)' : '인게임 닉네임 입력'; }
  });

  document.getElementById('completedOrderSearchInput')?.addEventListener('input', (e) => {
    state.completedSearch = e.target.value.trim().toLowerCase();
    state.completedPage = 1;
    renderOrders();
  });

  document.getElementById('adminAddItemBtn')?.addEventListener('click', () => openAddItemModal('스토어 직영'));
  document.getElementById('clearOrdersBtn')?.addEventListener('click', (e) => withLock(e.target, clearAllOrders));
  document.getElementById('clearCompletedOrdersBtn')?.addEventListener('click', (e) => withLock(e.target, clearCompletedOrders));
  document.getElementById('adminAddManagerBtn')?.addEventListener('click', (e) => withLock(e.target, addManager));
  document.getElementById('confirmAssignBtn')?.addEventListener('click', (e) => withLock(e.target, confirmAssignManager));
  document.getElementById('confirmReassignBtn')?.addEventListener('click', (e) => withLock(e.target, confirmReassignHandler));

  document.getElementById('exitSecretBtn')?.addEventListener('click', exitSecretMode);
  document.getElementById('secretAdminNavBtn')?.addEventListener('click', handleSecretAdminAuth);
  document.getElementById('logoutSecretAdminBtn')?.addEventListener('click', () => { state.secretAdminToken = null; state.secretLogs = []; renderSecretAll(); });
  document.getElementById('addSecretItemBtn')?.addEventListener('click', (e) => withLock(e.target, addSecretItem));
  document.getElementById('clearSecretLogsBtn')?.addEventListener('click', (e) => withLock(e.target, clearSecretLogs));
  document.getElementById('secretOrderForm')?.addEventListener('submit', (e) => { e.preventDefault(); withLock(e.submitter, () => submitSecretOrder(e.target)); });

  ['incentiveBasisSelect', 'incentiveRateInput', 'perOrderBonusInput'].forEach(id => {
    document.getElementById(id)?.addEventListener(id === 'incentiveBasisSelect' ? 'change' : 'input', renderAdminSettlementStats);
  });
}
// =========================================================
// [PART 3A] 3. 데이터 통합 조회 및 보안 인증 (관리자/직원/도매/지하)
// =========================================================
async function fetchSurfaceData() {
  const isWholesaleMgr = Boolean(state.adminCodeToken) || Boolean(
    state.currentStaff?.role && (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
  );

  const [itemsRes, ordersRes, managersRes, settingsRes, staffStocksRes, recipesRes] = await Promise.all([
    db.from('items').select('*').order('id', { ascending: true }),
    db.rpc('get_public_orders_secure', { p_admin_code: state.adminCodeToken || '', p_staff_code: state.staffCodeToken || '' }),
    db.from('managers').select('id, created_at, name, role, contact, is_working, discord_id').order('id', { ascending: true }),
    db.from('store_settings').select('key, value'),
    db.from('staff_stocks').select('*').gt('qty', 0),
    db.from('craft_recipes').select('*').order('id', { ascending: true })
  ]);

  if (itemsRes.data) state.items = itemsRes.data;
  if (ordersRes.data) state.orders = ordersRes.data;
  if (managersRes.data) state.managers = managersRes.data;
  if (staffStocksRes.data) state.staffStocks = staffStocksRes.data;
  if (recipesRes.data) state.craftRecipes = recipesRes.data;

  if (Array.isArray(settingsRes.data)) {
    settingsRes.data.forEach(s => {
      if (s.key === 'company_deposit_rate') localStorage.setItem('vb_company_deposit_rate', String(s.value));
      if (s.key === 'business_hours' && s.value) state.businessHours = s.value;
    });
  }

  if (isWholesaleMgr) {
    const [mrcRes, wsRes] = await Promise.all([
      db.rpc('admin_get_merchants_secure', { p_admin_code: state.adminCodeToken || '', p_staff_code: state.staffCodeToken || '' }),
      db.rpc('get_wholesale_orders_secure', { p_admin_code: state.adminCodeToken || '', p_staff_code: state.staffCodeToken || '', p_merchant_code: '' })
    ]);
    if (mrcRes.data) state.merchants = mrcRes.data;
    if (wsRes.data) state.wholesaleOrders = wsRes.data;
  } else if (state.currentMerchant && state.merchantCodeToken) {
    const [wsRes, stfRes] = await Promise.all([
      db.rpc('get_wholesale_orders_secure', { p_admin_code: '', p_staff_code: '', p_merchant_code: state.merchantCodeToken }),
      state.currentMerchant.biz_type === 'CORP'
        ? db.rpc('merchant_manage_staff_secure', { p_login_code: state.merchantCodeToken, p_action: 'LIST' })
        : Promise.resolve({ data: null })
    ]);
    state.wholesaleOrders = wsRes.data || [];
    state.merchantStaffList = stfRes?.data?.list || [];
  } else {
    state.merchants = []; state.wholesaleOrders = []; state.merchantStaffList = [];
  }

  await loadStoreNotices();

  if (state.currentStaff) {
    const stillExists = state.managers.some(m => Number(m.id) === Number(state.currentStaff.id));
    if (!stillExists) {
      state.currentStaff = null; state.staffCodeToken = null;
      sessionStorage.removeItem('vb_staff_session');
      alert('담당자 권한이 해제되어 자동 로그아웃되었습니다.');
    }
  }

  if (state.adminCodeToken || canManageTopHr() || isWholesaleMgr) {
    const authCode = state.adminCodeToken || state.staffCodeToken || '';
    const [appliesRes, adminMgrRes] = await Promise.all([
      state.adminCodeToken ? db.rpc('get_admin_applies', { p_admin_code: state.adminCodeToken }) : Promise.resolve({ data: null }),
      db.rpc('admin_get_managers_secure', { p_admin_code: authCode })
    ]);
    if (appliesRes.data) state.applies = appliesRes.data;
    if (adminMgrRes.data) state.adminManagers = adminMgrRes.data;
  }

  renderAll();
}

async function fetchSecretData() {
  const { data: itemsData } = await db.from('secret_items').select('*').order('id', { ascending: true });
  if (itemsData) state.secretItems = itemsData;
  if (state.secretAdminToken) {
    const { data: logsData } = await db.rpc('get_secret_logs', { p_admin_code: state.secretAdminToken });
    if (logsData) state.secretLogs = logsData;
  }
  renderSecretAll();
}

async function handleAdminAuth() {
  if (state.adminCodeToken) { switchWorkspaceTab('admin'); return; }
  const pw = prompt('총괄 관리자 비밀번호를 입력하세요:');
  if (!pw) return;
  const { data: isValid, error } = await db.rpc('verify_admin_code', { p_code: pw });
  if (error || !isValid) { alert('관리자 비밀번호가 일치하지 않습니다.'); return; }
  state.adminCodeToken = pw;
  state.activeWorkspace = 'admin';
  await fetchSurfaceData();
  showReceipt('총괄 관리자 인증 완료', '서버 보안 인증에 성공했습니다.');
}

async function handleStaffAuth() {
  if (state.currentStaff) { switchWorkspaceTab('staff'); return; }
  const code = prompt('발급받은 본인 전용 직원 보안 코드를 입력하세요 (예: STF-XXXX-XXXX):');
  if (!code || !code.trim()) return;
  const { data: res, error } = await db.rpc('verify_staff_login', { p_code: code.trim(), p_device_token: getOrCreateDeviceToken() });
  if (error || !res?.success) { alert(res?.reason || '직원 코드 인증에 실패했습니다.'); return; }
  state.currentStaff = { id: res.id, name: res.name, role: res.role };
  state.staffCodeToken = code.trim();
  sessionStorage.setItem('vb_staff_session', JSON.stringify({ staff: state.currentStaff, token: state.staffCodeToken }));
  state.activeWorkspace = 'staff';
  await fetchSurfaceData();
  showReceipt('직원 보안 인증 완료', '담당자: <strong>' + escapeHTML(res.name) + '</strong> (' + escapeHTML(res.role) + ')');
}

async function handleMerchantAuth() {
  if (state.currentMerchant) {
    document.getElementById('merchantWorkspaceSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const code = prompt('발급받은 도매상 인증 코드(MRC- 또는 MRW-)를 입력하세요:');
  if (!code || !code.trim()) return;
  const { data: res, error } = await db.rpc('verify_merchant_login', { p_code: code.trim() });
  if (error || !res?.success) { alert(res?.reason || '도매상 인증에 실패했습니다.'); return; }
  state.currentMerchant = res;
  state.merchantCodeToken = code.trim();
  sessionStorage.setItem('vb_merchant_session', JSON.stringify({ merchant: state.currentMerchant, token: state.merchantCodeToken }));
  await fetchSurfaceData();
  showReceipt('도매 파트너 인증 완료', '업체/사업자: <strong>' + escapeHTML(res.company_name) + '</strong>');
}

function logoutMerchant() {
  state.currentMerchant = null; state.merchantCodeToken = null; state.merchantStaffList = [];
  sessionStorage.removeItem('vb_merchant_session');
  renderAll();
}

async function handleSecretAdminAuth() {
  if (state.secretAdminToken) { state.secretAdminToken = null; state.secretLogs = []; renderSecretAll(); return; }
  const pw = prompt('지하 물자 조달소 관리자 비밀번호를 입력하세요:');
  if (!pw) return;
  const { data: isValid, error } = await db.rpc('verify_admin_code', { p_code: pw });
  if (error || !isValid) { alert('지하 관리자 비밀번호가 일치하지 않습니다.'); return; }
  state.secretAdminToken = pw;
  await fetchSecretData();
}
// =========================================================
// [PART 3B] 4. 로비 통합 렌더링, 담당자 위젯 & 시세표 (즐겨찾기·분산재고·시세변동)
// =========================================================
function renderAll() {
  const isMasterAdmin = Boolean(state.adminCodeToken);
  const isStaff = Boolean(state.currentStaff);
  const canAccessAdminPanel = isMasterAdmin || canManageTopHr() || (isStaff && state.currentStaff.role?.includes('매니저'));

  document.getElementById('adminNavBtn')?.classList.add('hidden');

  const staffBtn = document.getElementById('staffNavBtn');
  if (staffBtn) {
    staffBtn.textContent = isStaff ? ('근무중: ' + state.currentStaff.name) : '직원 로그인';
    staffBtn.classList.toggle('merchant-active', isStaff);
  }

  const mrcBtn = document.getElementById('merchantNavBtn');
  if (mrcBtn) {
    if (state.currentMerchant) {
      mrcBtn.textContent = state.currentMerchant.biz_type === 'SOLO'
        ? ('👤 개인: ' + state.currentMerchant.company_name)
        : ('🏢 ' + state.currentMerchant.company_name + ' (' + state.currentMerchant.user_name + ')');
      mrcBtn.classList.add('merchant-active');
    } else {
      mrcBtn.textContent = '🏢 도매상 로그인';
      mrcBtn.classList.remove('merchant-active');
    }
  }

  const wsSwitcher = document.getElementById('workspaceSwitcher');
  if (wsSwitcher) {
    wsSwitcher.classList.toggle('hidden', !(isStaff || isMasterAdmin));
    document.getElementById('wsTabStaffBtn')?.classList.toggle('hidden', !isStaff);
    const wsAdminBtn = document.getElementById('wsTabAdminBtn');
    if (wsAdminBtn) {
      wsAdminBtn.classList.toggle('hidden', !canAccessAdminPanel);
      wsAdminBtn.textContent = isMasterAdmin ? '🔒 총괄 관리자 패널' : '📊 지배인·매니저 관리 패널';
    }
    const wsLabel = document.getElementById('workspaceUserLabel');
    if (wsLabel) {
      wsLabel.textContent = isMasterAdmin ? '접속 권한: 총괄 관리자' : (isStaff ? '접속 계정: ' + state.currentStaff.name + ' (' + state.currentStaff.role + ')' : '');
    }
  }

  if (state.activeWorkspace === 'staff' && !isStaff) state.activeWorkspace = 'lobby';
  if (state.activeWorkspace === 'admin' && !canAccessAdminPanel) state.activeWorkspace = isStaff ? 'staff' : 'lobby';
  switchWorkspaceTab(state.activeWorkspace);

  renderPublicManagers();
  renderPublicItems();
  renderOrders();
  renderStaffWorkPanel();
  renderAdminPanel();
  renderMerchantDashboard();
  renderStoreNotices();
  syncExclusiveViewMode();
}

function renderPublicManagers() {
  const container = document.getElementById('publicManagerWidgetList');
  const statusBadge = document.getElementById('storeOpenStatusBadge');
  const working = state.managers.filter(m => m.is_working !== false);

  if (statusBadge) {
    statusBadge.innerHTML = working.length > 0 ? ('🟢 현재 영업중 (근무 ' + working.length + '명)') : '🔴 현재 부재중 (예약 신청 가능)';
    statusBadge.style.background = working.length > 0 ? '#ecfdf5' : '#fef2f2';
    statusBadge.style.color = working.length > 0 ? '#065f46' : '#991b1b';
    statusBadge.style.borderColor = working.length > 0 ? '#a7f3d0' : '#fecaca';
  }

  const hoursEl = document.getElementById('publicBusinessHoursText');
  if (hoursEl) hoursEl.textContent = state.businessHours;

  if (!container) return;
  if (working.length === 0) {
    container.innerHTML = '<div style="text-align:center; color:#a1a1aa; font-size:12px; padding:14px 8px; line-height:1.5; background:#18181b; border-radius:8px; border:1px dashed #3f3f46;">현재 근무 중인 담당자가 없습니다.<br>거래 예약을 남겨주시면<br>출근 후 순차 연락드립니다.</div>';
    return;
  }

  container.innerHTML = working.map(mgr => {
    const safeName = escapeHTML(mgr.name);
    const safeContact = escapeHTML(mgr.contact || '연락처 미등록');
    return '<div class="manager-widget-item" onclick="copyManagerPhone(\'' + safeContact + '\', \'' + safeName + '\')" style="cursor:pointer; border-left:3px solid #16a34a;">' +
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">' +
        '<strong>' + safeName + '</strong><span class="badge badge-approved" style="font-size:11px; padding:2px 6px;">근무 가능</span>' +
      '</div>' +
      '<div style="font-size:11px; font-weight:700; margin-bottom:2px;">' + escapeHTML(mgr.role) + '</div>' +
      '<div style="font-size:12px; font-family:monospace; display:flex; justify-content:space-between;"><span>📞 ' + safeContact + '</span><span style="font-size:10px; color:#fbbf24;">클릭 복사</span></div>' +
    '</div>';
  }).join('');
}

function copyManagerPhone(contact, name) {
  if (!contact || contact === '연락처 미등록') return;
  navigator.clipboard.writeText(contact).then(() => showToastAlert('📞 ' + name + ' 님의 연락처(' + contact + ') 복사 완료!'));
}

function toggleFavoriteItem(itemId) {
  const numId = Number(itemId);
  const idx = state.favoriteItemIds.indexOf(numId);
  if (idx >= 0) state.favoriteItemIds.splice(idx, 1);
  else state.favoriteItemIds.push(numId);
  localStorage.setItem('vb_fav_items_v1', JSON.stringify(state.favoriteItemIds));
  renderPublicItems();
}

function scrollToOrderForm() {
  state.isTradeHistoryTabActive = false;
  switchWorkspaceTab('lobby');
  if (['ALL', 'NOTICE', 'RECRUIT'].includes(state.currentFloor)) {
    state.currentFloor = '1F 원자재관';
    document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.floor === '1F 원자재관'));
  }
  renderPublicItems();
  document.getElementById('itemListCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderPublicItems() {
  const floorGuide = document.getElementById('floorGuideSection');
  const itemCard = document.getElementById('itemListCard');
  const noticeSec = document.getElementById('noticeBoardSection');
  const tbody = document.getElementById('publicItemTableBody');
  const titleEl = document.getElementById('itemSectionTitle');

  document.querySelectorAll('.floor-guide-card[data-floor]').forEach(c => c.classList.toggle('active', c.dataset.floor === state.currentFloor));
  ['1F 원자재관', '2F 정밀부품관', '3F 명품관'].forEach((fl, i) => {
    const el = document.getElementById('count-' + (i + 1) + 'F');
    if (el) el.textContent = '취급 품목 ' + state.items.filter(it => it.floor === fl).length + '종';
  });

  if (state.currentFloor === 'NOTICE' || state.currentFloor === 'RECRUIT') {
    floorGuide?.classList.add('hidden');
    itemCard?.classList.add('hidden');
    noticeSec?.classList.remove('hidden');
    renderStoreNotices();
    syncExclusiveViewMode();
    return;
  }

  noticeSec?.classList.add('hidden');
  floorGuide?.classList.remove('hidden');

  if (state.currentFloor === 'ALL') {
    itemCard?.classList.add('hidden');
    syncExclusiveViewMode();
    return;
  }

  itemCard?.classList.remove('hidden');
  const rawKw = (document.getElementById('itemSearchInput')?.value || '').trim();
  const kw = rawKw.toLowerCase();
  let filtered = state.currentFloor === 'SEARCH'
    ? state.items.filter(i => (i.name || '').toLowerCase().includes(kw) || (i.description || '').toLowerCase().includes(kw) || (i.shop || '').toLowerCase().includes(kw))
    : state.items.filter(i => i.floor === state.currentFloor);

  if (titleEl) {
    titleEl.textContent = state.currentFloor === 'SEARCH'
      ? ('🔍 전체 층 통합 검색 결과: "' + rawKw + '"')
      : ('🏛 ' + state.currentFloor + ' — 취급 품목 및 오늘의 시세');
  }

  if (!tbody) return;
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#64748b; padding:28px;">조건에 맞는 취급 품목이 없습니다.</td></tr>';
    syncExclusiveViewMode();
    return;
  }

  // 즐겨찾기(⭐) 품목 상단 정렬
  filtered = [...filtered].sort((a, b) => {
    const aFav = state.favoriteItemIds.includes(Number(a.id)) ? 1 : 0;
    const bFav = state.favoriteItemIds.includes(Number(b.id)) ? 1 : 0;
    return bFav - aFav;
  });

  let priceChanged = false;
  tbody.innerHTML = filtered.map(item => {
    const id = Number(item.id);
    const isFav = state.favoriteItemIds.includes(id);
    const isSoldOut = Number(item.stock) <= 0;
    const isStopBuying = Boolean(item.stop_buying);
    const isStopSelling = Boolean(item.stop_selling);
    const curBuy = Number(item.buy_price) || 0;
    const curSell = Number(item.sell_price) || 0;

    const prev = state.prevItemPrices[String(id)];
    if (!prev || prev.buy !== curBuy || prev.sell !== curSell) {
      state.prevItemPrices[String(id)] = {
        buy: curBuy, sell: curSell,
        diffBuy: prev ? (curBuy - prev.buy) : 0,
        diffSell: prev ? (curSell - prev.sell) : 0
      };
      priceChanged = true;
    }
    const pInfo = state.prevItemPrices[String(id)];
    const buyDiffHtml = pInfo?.diffBuy ? '<div style="font-size:11px; color:' + (pInfo.diffBuy > 0 ? '#34d399' : '#f87171') + ';">' + (pInfo.diffBuy > 0 ? '▲ +' : '▼ ') + pInfo.diffBuy.toLocaleString() + '원</div>' : '';
    const sellDiffHtml = pInfo?.diffSell ? '<div style="font-size:11px; color:' + (pInfo.diffSell > 0 ? '#34d399' : '#f87171') + ';">' + (pInfo.diffSell > 0 ? '▲ +' : '▼ ') + pInfo.diffSell.toLocaleString() + '원</div>' : '';

    const holders = state.staffStocks.filter(s => Number(s.item_id) === id && Number(s.qty) > 0);
    const holderHtml = holders.length > 0
      ? '<div style="font-size:11.5px; color:#a1a1aa; margin-top:4px;">📦 <span style="color:#e4e4e7;">' + holders.map(h => escapeHTML(h.staff_name) + ' ' + Number(h.qty).toLocaleString()).join(' · ') + '</span></div>'
      : '';
    const stopSellNote = isStopSelling ? '<div style="font-size:11px; color:#f87171; font-weight:700; margin-top:2px;">🔒 내부 비축 (구매 불가)</div>' : '';

    const stockText = isSoldOut
      ? '<span style="color:#f87171; font-weight:700;">매진 (판매만 가능)</span>' + stopSellNote + holderHtml
      : isStopBuying
        ? '<span style="color:#fbbf24; font-weight:700;">' + Number(item.stock).toLocaleString() + '개 (매입중단)</span>' + stopSellNote + holderHtml
        : '<span style="color:#4ade80; font-weight:700;">' + Number(item.stock).toLocaleString() + '개</span>' + stopSellNote + holderHtml;

    const shopBadge = item.shop === '스토어 직영' ? 'badge-direct' : 'badge-shop';
    const buyBtn = (isSoldOut || isStopSelling)
      ? '<button type="button" class="btn btn-gray btn-sm" disabled style="opacity:0.45;">' + (isStopSelling ? '🔒 판매중단' : '품절') + '</button>'
      : '<button type="button" class="btn btn-green btn-sm" onclick="openOrderModal(' + id + ', \'구매 신청\')">🛒 구매</button>';
    const sellBtn = isStopBuying
      ? '<button type="button" class="btn btn-gray btn-sm" disabled style="opacity:0.45;">🚫 매입중단</button>'
      : '<button type="button" class="btn btn-blue btn-sm" onclick="openOrderModal(' + id + ', \'판매 신청\')">📦 판매</button>';

    const cells = [
      '<button type="button" class="fav-star-btn" onclick="toggleFavoriteItem(' + id + ')" title="즐겨찾기 고정">' + (isFav ? '⭐' : '☆') + '</button>',
      '<span class="badge badge-floor">' + escapeHTML(item.floor) + '</span>',
      '<span class="badge ' + shopBadge + '">' + escapeHTML(item.shop) + '</span>',
      '<strong>' + escapeHTML(item.name) + '</strong>',
      '<span style="color:#a1a1aa; font-size:13px;">' + escapeHTML(item.description) + '</span>',
      '<strong style="color:#60a5fa;">' + curBuy.toLocaleString() + '원</strong>' + buyDiffHtml,
      '<strong style="color:#34d399;">' + curSell.toLocaleString() + '원</strong>' + sellDiffHtml,
      stockText,
      '<div class="btn-group-inline">' + buyBtn + sellBtn + '<button type="button" class="btn btn-gold btn-sm" onclick="addToCart(' + id + ')">+ 담기</button></div>'
    ];
    return '<' + 'tr class="' + (isFav ? 'fav-item-row' : '') + '">' +
      cells.map((c, idx) => '<' + 'td' + (idx === 0 ? ' style="text-align:center;"' : '') + '>' + c + '<' + '/td>').join('') +
      '<' + '/tr>';
  }).join('');

  if (priceChanged) localStorage.setItem('vb_prev_prices', JSON.stringify(state.prevItemPrices));
  syncExclusiveViewMode();
}
// =========================================================
// [PART 4A] 5. 1세트(인벤토리 슬롯) 환산 및 단일 거래 예약
// =========================================================
function getItemSetSize(itemName, floor) {
  const cleanName = String(itemName || '').trim();
  const matched = state.items.find(it => String(it.name || '').trim() === cleanName);
  if (matched && Number(matched.stack_size) > 0) return Number(matched.stack_size);
  if (cleanName === '화약') return 100;
  if (cleanName === '천') return 50;
  if (['금주괴', '알루미늄', '나무', '유황'].includes(cleanName) || cleanName.includes('철주괴')) return 15;
  if (cleanName === '드릴 부품' || cleanName === '드릴부품') return 10;
  if (cleanName === '전자제어부품') return 5;
  return floor === '1F 원자재관' ? 15 : 5;
}

function formatQtyWithSet(qty, itemName, floor) {
  const numQty = Number(qty) || 0;
  const setSize = getItemSetSize(itemName, floor);
  if (numQty <= 0 || setSize <= 1) return numQty.toLocaleString() + '개';
  const sets = Math.floor(numQty / setSize), rem = numQty % setSize;
  if (sets > 0 && rem === 0) return numQty.toLocaleString() + '개 <span style="color:#fbbf24; font-size:11.5px; font-weight:700;">(' + sets + '세트)</span>';
  if (sets > 0) return numQty.toLocaleString() + '개 <span style="color:#a1a1aa; font-size:11px;">(' + sets + '세트+' + rem + '개)</span>';
  return numQty.toLocaleString() + '개 <span style="color:#71717a; font-size:11px;">(1세트=' + setSize + '개)</span>';
}

function selectOrderType(type) {
  const hidden = document.getElementById('orderType');
  const btnBuy = document.getElementById('btnOrderBuy');
  const btnSell = document.getElementById('btnOrderSell');
  if (hidden) hidden.value = type;
  if (btnBuy && btnSell) {
    const isBuy = type === '구매 신청';
    btnBuy.style.cssText = isBuy ? 'padding:10px; border:2px solid #22c55e; background:rgba(34,197,94,0.16); color:#4ade80;' : 'padding:10px; border:1px solid #3f3f46; background:#18181b; color:#a1a1aa;';
    btnSell.style.cssText = !isBuy ? 'padding:10px; border:2px solid #f97316; background:rgba(249,115,22,0.16); color:#fb923c;' : 'padding:10px; border:1px solid #3f3f46; background:#18181b; color:#a1a1aa;';
  }
  updateOrderTotal();
}

function updateOrderTotal() {
  if (!state.selectedOrderItem) return;
  const type = document.getElementById('orderType').value;
  const qty = Math.max(0, parseInt(document.getElementById('orderQty').value, 10) || 0);
  const unit = type === '구매 신청' ? Number(state.selectedOrderItem.sell_price) : Number(state.selectedOrderItem.buy_price);
  const el = document.getElementById('orderTotalAmount');
  if (el) el.textContent = (unit * qty).toLocaleString() + '원';
}

function setOrderModalSetQty(deltaSets, isExact = false) {
  const qtyInput = document.getElementById('orderQty');
  if (!qtyInput || !state.selectedOrderItem) return;
  const setSize = getItemSetSize(state.selectedOrderItem.name, state.selectedOrderItem.floor);
  const curQty = Math.max(0, parseInt(qtyInput.value, 10) || 0);
  qtyInput.value = Math.max(1, isExact ? (deltaSets * setSize) : (curQty + deltaSets * setSize));
  updateOrderTotal();
  updateOrderModalSetHint();
}

function updateOrderModalSetHint() {
  const hintEl = document.getElementById('orderModalSetHint'), qtyInput = document.getElementById('orderQty');
  if (!hintEl || !qtyInput || !state.selectedOrderItem) return;
  const setSize = getItemSetSize(state.selectedOrderItem.name, state.selectedOrderItem.floor);
  const numQty = Math.max(1, parseInt(qtyInput.value, 10) || 1);
  const sets = Math.floor(numQty / setSize), rem = numQty % setSize;
  const setText = (sets > 0 && rem === 0) ? ('총 ' + sets + '세트') : (sets > 0 ? (sets + '세트 + ' + rem + '개') : ('1세트 미만 (1세트 = ' + setSize + '개)'));
  hintEl.innerHTML = '1세트 기준: <strong>' + setSize + '개</strong> · 현재 선택: <strong style="color:#fbbf24;">' + setText + '</strong>';
}

function openOrderModal(itemId, defaultType = '구매 신청') {
  state.selectedOrderItem = state.items.find(i => Number(i.id) === Number(itemId));
  if (!state.selectedOrderItem) return;
  const isSoldOut = Number(state.selectedOrderItem.stock) <= 0;
  const isStopBuying = Boolean(state.selectedOrderItem.stop_buying);
  const isStopSelling = Boolean(state.selectedOrderItem.stop_selling);

  if (isStopBuying && defaultType === '판매 신청') { alert('현재 재고 과잉으로 매입이 중단된 품목입니다.'); return; }
  if ((isSoldOut || isStopSelling) && defaultType === '구매 신청' && isStopBuying) { alert('현재 구매 및 판매가 모두 중단된 품목입니다.'); return; }

  const initialType = ((isSoldOut || isStopSelling) && !isStopBuying) ? '판매 신청' : defaultType;
  document.getElementById('orderModalItemInfo').textContent =
    '[' + state.selectedOrderItem.shop + '] ' + state.selectedOrderItem.name + ' — 매입가 ' + Number(state.selectedOrderItem.buy_price).toLocaleString() + '원 / 판매가 ' + Number(state.selectedOrderItem.sell_price).toLocaleString() + '원';
  document.getElementById('orderQty').value = 1;

  const setSize = getItemSetSize(state.selectedOrderItem.name, state.selectedOrderItem.floor);
  const quickBar = document.getElementById('orderModalSetQuickBar');
  if (quickBar) {
    quickBar.innerHTML =
      '<div class="btn-group-inline">' +
        '<button type="button" class="btn btn-dark btn-sm" onclick="setOrderModalSetQty(1, true)">1세트 (' + setSize + '개)</button>' +
        '<button type="button" class="btn btn-gold btn-sm" onclick="setOrderModalSetQty(1, false)">+1세트</button>' +
        '<button type="button" class="btn btn-gold btn-sm" onclick="setOrderModalSetQty(5, false)">+5세트 (' + (setSize * 5) + '개)</button>' +
        '<button type="button" class="btn btn-gray btn-sm" onclick="document.getElementById(\'orderQty\').value=1; updateOrderTotal(); updateOrderModalSetHint();">1개 초기화</button>' +
      '</div><div id="orderModalSetHint" style="font-size:12px; color:#a1a1aa;"></div>';
    updateOrderModalSetHint();
  }

  const btnBuy = document.getElementById('btnOrderBuy'), btnSell = document.getElementById('btnOrderSell');
  if (btnBuy) { btnBuy.disabled = (isSoldOut || isStopSelling); btnBuy.style.opacity = (isSoldOut || isStopSelling) ? '0.45' : '1'; }
  if (btnSell) { btnSell.disabled = isStopBuying; btnSell.style.opacity = isStopBuying ? '0.45' : '1'; }

  const chk = document.getElementById('orderBuyerAnon'), nameInput = document.getElementById('orderBuyerName');
  if (chk) chk.checked = false;
  if (nameInput) { nameInput.value = ''; nameInput.required = true; nameInput.placeholder = '인게임 닉네임 입력'; }
  document.getElementById('orderBuyerContact').value = '';
  selectOrderType(initialType);
  document.getElementById('orderModal').classList.add('show');
}
// =========================================================
// [PART 4B] 5-1. 단일·장바구니 보안 RPC 전송 & 예산·레시피 역산
// =========================================================
async function confirmOrderSubmit() {
  if (!state.selectedOrderItem) return;
  const type = document.getElementById('orderType').value;
  const qty = parseInt(document.getElementById('orderQty').value, 10);
  if (type === '구매 신청' && qty > Number(state.selectedOrderItem.stock)) { alert('보유 재고보다 많은 수량을 신청할 수 없습니다.'); return; }

  const isAnon = Boolean(document.getElementById('orderBuyerAnon')?.checked);
  const rawName = document.getElementById('orderBuyerName').value.trim();
  const contact = document.getElementById('orderBuyerContact').value.trim();
  if ((!isAnon && !rawName) || !contact) { alert('닉네임과 연락처를 입력해 주세요.'); return; }

  const displayName = isAnon ? (rawName ? '익명(' + rawName + ')' : '익명') : rawName;
  const orderCode = 'TR-' + Math.floor(1000 + Math.random() * 9000);
  const unitPrice = type === '구매 신청' ? Number(state.selectedOrderItem.sell_price) : Number(state.selectedOrderItem.buy_price);

  const { error } = await db.rpc('submit_public_orders_secure', {
    p_orders: [{ order_code: orderCode, item_id: Number(state.selectedOrderItem.id), type, qty, buyer: displayName + ' / ' + contact }]
  });
  if (error) { alert('거래 예약 실패: ' + error.message); return; }

  saveMyOrderCode(orderCode);
  closeModal('orderModal');
  await fetchSurfaceData();
  showReceipt('일반 품목 거래 예약 완료', '거래번호: <strong>' + escapeHTML(orderCode) + '</strong><br>품목: <strong>' + escapeHTML(state.selectedOrderItem.name) + ' (' + qty + '개)</strong><br>총액: <strong style="color:#34d399;">' + (unitPrice * qty).toLocaleString() + '원</strong>');
}

function saveCartStorage() {
  try { localStorage.setItem('vb_store_cart_v1', JSON.stringify(state.cart)); } catch (e) {}
  updateCartBadge();
}

function updateCartBadge() {
  const badge = document.getElementById('cartBadgeCount');
  if (badge) badge.textContent = String(state.cart.length);
}

function addToCart(itemId) {
  const item = state.items.find(i => Number(i.id) === Number(itemId));
  if (!item) return;
  if (item.stop_selling && item.stop_buying) { alert('현재 판매 및 매입이 모두 중단된 품목입니다.'); return; }
  const defaultType = (Number(item.stock) > 0 && !item.stop_selling) ? '구매 신청' : '판매 신청';
  const existing = state.cart.find(c => Number(c.itemId) === Number(itemId) && c.type === defaultType);
  if (existing) existing.qty += 1;
  else state.cart.push({ itemId: Number(item.id), type: defaultType, qty: 1 });
  saveCartStorage();
  showToastAlert('장바구니 담기 완료', '<strong>' + escapeHTML(item.name) + '</strong> 추가됨 (총 ' + state.cart.length + '종)');
}

function openCartModal() {
  const chk = document.getElementById('cartBuyerAnon'), nameInput = document.getElementById('cartBuyerName');
  if (chk) chk.checked = false;
  if (nameInput) { nameInput.required = true; nameInput.placeholder = '인게임 닉네임 입력'; }
  renderCustomerReverseCalculator();
  renderCartModal();
  document.getElementById('cartModal').classList.add('show');
}

function clearCartItems() {
  if (state.cart.length === 0 || !confirm('장바구니를 모두 비우시겠습니까?')) return;
  state.cart = []; saveCartStorage(); renderCartModal();
}

function removeCartItem(idx) { state.cart.splice(idx, 1); saveCartStorage(); renderCartModal(); }
function changeCartItemType(idx, val) { if (state.cart[idx]) { state.cart[idx].type = val; saveCartStorage(); renderCartModal(); } }
function changeCartItemQty(idx, val) { if (state.cart[idx]) { state.cart[idx].qty = Math.max(1, parseInt(val, 10) || 1); saveCartStorage(); renderCartModal(); } }
function addCartItemSet(idx, deltaSets) {
  const entry = state.cart[idx];
  const item = entry && state.items.find(i => Number(i.id) === Number(entry.itemId));
  if (!item) return;
  const setSize = getItemSetSize(item.name, item.floor);
  const nextQty = (Number(entry.qty) === 1 && deltaSets === 1) ? setSize : (Number(entry.qty) + setSize * deltaSets);
  changeCartItemQty(idx, nextQty);
}

function renderCustomerReverseCalculator() {
  const itemSel = document.getElementById('revBudgetItemSelect'), recSel = document.getElementById('revRecipeSelect');
  if (itemSel) {
    const sellable = state.items.filter(i => !i.stop_selling && Number(i.stock) > 0 && Number(i.sell_price) > 0);
    itemSel.innerHTML = sellable.length
      ? sellable.map(i => '<option value="' + Number(i.id) + '">' + escapeHTML(i.name) + ' (' + Number(i.sell_price).toLocaleString() + '원)</option>').join('')
      : '<option>구매 가능 품목 없음</option>';
  }
  if (recSel) {
    recSel.innerHTML = state.craftRecipes.length
      ? state.craftRecipes.map(r => '<option value="' + Number(r.id) + '">' + escapeHTML(r.product_name) + ' 재료 세트</option>').join('')
      : '<option>등록된 레시피 없음</option>';
  }
}

function applyBudgetReverseCart() {
  const itemId = Number(document.getElementById('revBudgetItemSelect')?.value);
  const budget = parseInt(document.getElementById('revBudgetAmountInput')?.value, 10) || 0;
  const item = state.items.find(i => Number(i.id) === itemId);
  if (!item || budget <= 0) { alert('품목과 예산을 올바르게 입력해 주세요.'); return; }
  const qty = Math.min(Math.floor(budget / Number(item.sell_price)), Number(item.stock));
  if (qty <= 0) { alert('입력하신 예산으로는 1개도 구매할 수 없습니다.'); return; }
  const ex = state.cart.find(c => Number(c.itemId) === itemId && c.type === '구매 신청');
  if (ex) ex.qty = qty; else state.cart.push({ itemId, type: '구매 신청', qty });
  saveCartStorage(); renderCartModal();
}

function applyRecipeReverseCart() {
  const recId = Number(document.getElementById('revRecipeSelect')?.value);
  const count = Math.max(1, parseInt(document.getElementById('revRecipeQtyInput')?.value, 10) || 1);
  const recipe = state.craftRecipes.find(r => Number(r.id) === recId);
  if (!recipe || !Array.isArray(recipe.ingredients)) return;
  recipe.ingredients.forEach(ing => {
    const item = state.items.find(i => String(i.name || '').trim() === String(ing.itemName || '').trim() && !i.stop_selling);
    if (!item) return;
    const need = Math.max(1, Number(ing.qty || 1) * count);
    const ex = state.cart.find(c => Number(c.itemId) === Number(item.id) && c.type === '구매 신청');
    if (ex) ex.qty += need; else state.cart.push({ itemId: Number(item.id), type: '구매 신청', qty: need });
  });
  saveCartStorage(); renderCartModal();
}
// =========================================================
// [PART 4C] 5-2. 장바구니 렌더링·일괄 예약 및 내 신청 조회 모달
// =========================================================
function renderCartModal() {
  const listEl = document.getElementById('cartItemsList');
  if (!listEl) return;

  let buySum = 0, sellSum = 0, totalQty = 0;
  if (state.cart.length === 0) {
    listEl.innerHTML = '<div style="text-align:center; color:#64748b; padding:24px 0;">장바구니에 담긴 품목이 없습니다.</div>';
  } else {
    listEl.innerHTML = state.cart.map((entry, idx) => {
      const item = state.items.find(i => Number(i.id) === Number(entry.itemId));
      if (!item) return '';
      const isBuy = entry.type === '구매 신청';
      const unit = isBuy ? Number(item.sell_price) : Number(item.buy_price);
      const sub = unit * entry.qty;
      if (isBuy) buySum += sub; else sellSum += sub;
      totalQty += entry.qty;

      const setSize = getItemSetSize(item.name, item.floor);
      const sets = Math.floor(entry.qty / setSize), rem = entry.qty % setSize;
      const setLabel = sets > 0 ? (rem === 0 ? sets + '세트' : sets + '세트+' + rem + '개') : ('1세트=' + setSize + '개');

      return '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#18181b; border:1px solid #3f3f46; border-radius:8px; padding:10px 12px; margin-bottom:8px;">' +
        '<div style="flex:1; min-width:140px;"><div style="font-weight:800; font-size:13.5px; color:#fff;">' + escapeHTML(item.name) + '</div><div style="font-size:11.5px; color:#a1a1aa;">단가 ' + unit.toLocaleString() + '원</div></div>' +
        '<div class="btn-group-inline">' +
          '<select style="padding:4px 6px; font-size:12px;" onchange="changeCartItemType(' + idx + ', this.value)">' +
            '<option value="구매 신청"' + (isBuy ? ' selected' : '') + '>🛒 구매</option>' +
            '<option value="판매 신청"' + (!isBuy ? ' selected' : '') + '>📦 판매</option>' +
          '</select>' +
          '<input type="number" min="1" value="' + entry.qty + '" style="width:72px; padding:4px 6px; font-size:12px; text-align:center;" onchange="changeCartItemQty(' + idx + ', this.value)" />개' +
          '<strong style="font-size:13px; color:#f4f4f5; min-width:75px; text-align:right;">' + sub.toLocaleString() + '원</strong>' +
          '<button type="button" class="btn btn-red btn-sm" style="padding:4px 8px;" onclick="removeCartItem(' + idx + ')">✕</button>' +
        '</div>' +
        '<div style="width:100%; display:flex; justify-content:space-between; align-items:center; margin-top:6px; padding-top:6px; border-top:1px dashed #27272a;">' +
          '<span style="font-size:11.5px; color:#fbbf24; font-weight:700;">📦 현재: ' + entry.qty.toLocaleString() + '개 (' + setLabel + ')</span>' +
          '<div class="btn-group-inline"><button type="button" class="btn btn-gold btn-sm" style="padding:3px 8px; font-size:11px;" onclick="addCartItemSet(' + idx + ', 1)">+1세트(' + setSize + '개)</button><button type="button" class="btn btn-dark btn-sm" style="padding:3px 8px; font-size:11px;" onclick="addCartItemSet(' + idx + ', 5)">+5세트</button></div>' +
        '</div></div>';
    }).join('');
  }

  document.getElementById('cartBuyTotal').textContent = buySum.toLocaleString() + '원';
  document.getElementById('cartSellTotal').textContent = sellSum.toLocaleString() + '원';
  document.getElementById('cartTotalCountText').textContent = state.cart.length + '종 (총 ' + totalQty.toLocaleString() + '개)';

  const diff = buySum - sellSum, netLabel = document.getElementById('cartNetDiffLabel'), netVal = document.getElementById('cartNetDiffValue');
  if (netLabel && netVal) {
    netLabel.textContent = diff > 0 ? '💰 최종 손님 지불액' : (diff < 0 ? '💵 최종 손님 수령액' : '⚖️ 최종 정산 차액');
    netVal.textContent = Math.abs(diff).toLocaleString() + '원';
    netVal.style.color = diff > 0 ? '#34d399' : (diff < 0 ? '#60a5fa' : '#fbbf24');
  }
}

async function confirmCartSubmit() {
  if (state.cart.length === 0) { alert('장바구니가 비어 있습니다.'); return; }
  const isAnon = Boolean(document.getElementById('cartBuyerAnon')?.checked);
  const rawName = document.getElementById('cartBuyerName').value.trim();
  const contact = document.getElementById('cartBuyerContact').value.trim();
  if ((!isAnon && !rawName) || !contact) { alert('닉네임과 연락처를 입력해 주세요.'); return; }

  const displayName = isAnon ? (rawName ? '익명(' + rawName + ')' : '익명') : rawName;
  const isGroup = state.cart.length > 1;
  const prefix = 'GRP-' + Math.random().toString(36).substring(2, 7).toUpperCase();
  const rows = [], codes = [];
  let seq = 1;

  for (const entry of state.cart) {
    const item = state.items.find(i => Number(i.id) === Number(entry.itemId));
    if (!item) continue;
    if (entry.type === '구매 신청' && entry.qty > Number(item.stock)) { alert('[' + item.name + '] 재고가 부족합니다.'); return; }
    const code = isGroup ? (prefix + '-' + (seq++)) : ('TR-' + Math.floor(1000 + Math.random() * 9000));
    rows.push({ order_code: code, item_id: Number(item.id), type: entry.type, qty: entry.qty, buyer: displayName + ' / ' + contact });
    codes.push(code);
  }

  const { error } = await db.rpc('submit_public_orders_secure', { p_orders: rows });
  if (error) { alert('일괄 예약 실패: ' + error.message); return; }

  codes.forEach(c => saveMyOrderCode(c));
  state.cart = []; saveCartStorage();
  closeModal('cartModal');
  await fetchSurfaceData();
  showReceipt('장바구니 일괄 예약 완료 (' + rows.length + '건)', '신청자: <strong>' + escapeHTML(displayName) + '</strong><br>실시간 알림이 전송되었습니다.');
}

function openMyOrdersModal() {
  const listEl = document.getElementById('myOrdersListContainer');
  if (!listEl) return;
  const myCodes = getMyOrderCodes();
  const myOrders = state.orders.filter(o => myCodes.includes(o.order_code));

  if (myOrders.length === 0) {
    listEl.innerHTML = '<div style="text-align:center; color:#64748b; padding:28px 0;">이 기기에서 신청한 거래 내역이 없습니다.</div>';
  } else {
    listEl.innerHTML = myOrders.map(ord => {
      const safeCode = escapeHTML(ord.order_code);
      const cancelBtn = ord.status === '심사대기'
        ? '<button type="button" class="btn btn-red btn-sm" onclick="cancelMyOrder(\'' + safeCode + '\'); closeModal(\'myOrdersModal\');">신청 취소</button>'
        : '';
      return '<div class="my-order-card">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">' +
          '<strong style="color:#fbbf24;">' + safeCode + ' · ' + escapeHTML(ord.type) + '</strong>' +
          '<span class="badge badge-approved">' + escapeHTML(ord.status) + '</span>' +
        '</div>' +
        '<div style="font-size:13.5px; color:#fff; margin-bottom:4px;">' + escapeHTML(ord.item_name) + ' (' + Number(ord.qty) + '개) — ' + getOrderTotal(ord).toLocaleString() + '원</div>' +
        '<div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; color:#a1a1aa;">' +
          '<span>담당자: ' + escapeHTML(ord.handler_name || '배정 대기중') + '</span>' + cancelBtn +
        '</div></div>';
    }).join('');
  }
  document.getElementById('myOrdersModal').classList.add('show');
}
// =========================================================
// [PART 5A] 6. 거래 현황 관리, 묶음 주문 및 보안 승인·완료·거절
// =========================================================
function getMyOrderCodes() {
  try { return JSON.parse(localStorage.getItem('vb_my_order_codes') || '[]'); } catch { return []; }
}

function saveMyOrderCode(code) {
  if (!code) return;
  const list = getMyOrderCodes();
  if (!list.includes(code)) {
    list.push(code);
    localStorage.setItem('vb_my_order_codes', JSON.stringify(list.slice(-50)));
  }
}

async function verifyAndRevealHandler(orderCode) {
  const input = prompt('거래 신청 시 입력한 본인 연락처(인게임 번호)를 입력하세요:');
  if (!input) return;
  const { data: fullHandler, error } = await db.rpc('verify_and_get_handler_contact', { p_order_code: orderCode, p_contact: input });
  if (error || !fullHandler) { alert('연락처가 일치하지 않습니다.'); return; }
  saveMyOrderCode(orderCode);
  showReceipt('본인 확인 완료', '배정된 담당자 정보: <strong>' + escapeHTML(fullHandler) + '</strong>');
}

async function cancelMyOrder(orderCode) { await verifyAndCancelOrder(orderCode); }
async function verifyAndCancelOrder(orderCode) {
  const input = prompt('거래 신청 시 입력한 본인 연락처(인게임 번호)를 입력하면 취소됩니다:');
  if (!input) return;
  const { data: isDeleted, error } = await db.rpc('verify_and_cancel_order_secure', { p_order_code: orderCode, p_contact: input });
  if (error || !isDeleted) { alert('연락처가 일치하지 않거나 이미 처리된 거래입니다.'); return; }
  await fetchSurfaceData();
  showToastAlert('신청 취소 완료', '[' + escapeHTML(orderCode) + '] 거래 예약이 취소되었습니다.');
}

function setActiveOrderFilter(val) { activeOrderFilter = val; renderOrders(); }
function setCompletedOrderFilter(val) { completedOrderFilter = val; state.completedPage = 1; renderOrders(); }
function getOrderGroupKey(orderCode) {
  const match = String(orderCode || '').trim().match(/^(GRP-[A-Z0-9]+)-\d+$/i);
  return match ? match[1] : null;
}
function toggleOrderGroupDetail(groupKey) { expandedOrderGroups[groupKey] = !expandedOrderGroups[groupKey]; renderOrders(); }

function openReassignHandlerModal(orderCode) {
  const cleanCode = String(orderCode).trim();
  const target = state.orders.find(o => String(o.order_code).trim() === cleanCode);
  if (!target || state.managers.length === 0) return;
  pendingReassignOrderCode = cleanCode;
  document.getElementById('reassignOrderInfo').textContent = '거래번호: ' + target.order_code + ' | ' + target.item_name + ' (' + target.qty + '개)';
  document.getElementById('reassignManagerSelect').innerHTML = state.managers.map(m =>
    '<option value="' + Number(m.id) + '" ' + (state.currentStaff && Number(m.id) === Number(state.currentStaff.id) ? 'selected' : '') + '>[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + ' (' + escapeHTML(m.contact) + ')</option>'
  ).join('');
  document.getElementById('reassignHandlerModal').classList.add('show');
}

async function confirmReassignHandler() {
  if (!pendingReassignOrderCode) return;
  const sel = document.getElementById('reassignManagerSelect');
  const picked = state.managers.find(m => Number(m.id) === Number(sel.value));
  const newHandler = picked ? (picked.name + ' (' + picked.contact + ')') : '';
  if (!newHandler) return;
  const { error } = await db.rpc('reassign_order_handler_secure', {
    p_admin_code: getHrAuthToken(), p_staff_code: state.staffCodeToken || '', p_order_code: pendingReassignOrderCode, p_new_handler_name: newHandler
  });
  if (error) { alert('담당자 변경 실패: ' + error.message); return; }
  pendingReassignOrderCode = null;
  closeModal('reassignHandlerModal');
  await fetchSurfaceData();
}

async function updateOrderStatus(orderCode, status) {
  const cleanCode = String(orderCode).trim();
  const authAdmin = getHrAuthToken(), authStaff = state.staffCodeToken || '';

  if (status === '거절') {
    if (!confirm('[' + cleanCode + '] 거래 신청을 거절하고 삭제하시겠습니까?')) return;
    const { error } = await db.rpc('manage_order_secure', { p_admin_code: authAdmin, p_staff_code: authStaff, p_action: 'REJECT', p_order_code: cleanCode });
    if (error) { alert('거절 처리 실패: ' + error.message); return; }
    await fetchSurfaceData();
    return;
  }

  if (status === '거래완료') {
    const ord = state.orders.find(o => String(o.order_code).trim() === cleanCode);
    if (!ord) return;
    const item = state.items.find(i => i.name === ord.item_name && i.shop === ord.shop);
    if (item) {
      const qty = Number(ord.qty) || 0;
      const sign = (ord.type === '판매 신청' || ord.type === '납품 신청') ? 1 : -1;
      const { error: stErr } = await db.rpc('staff_adjust_stock_secure', {
        p_admin_code: authAdmin, p_staff_code: authStaff, p_device_token: getOrCreateDeviceToken(), p_item_id: Number(item.id), p_sign: sign, p_delta: qty
      });
      if (stErr) { alert('재고 반영 실패: ' + stErr.message); return; }
      const handlerName = (ord.handler_name || '').split('(')[0].trim() || (state.currentStaff?.name || '총괄 관리자');
      await adjustPersonalStaffStock(handlerName, item.id, item.name, sign * qty);
    }
    const { error } = await db.rpc('manage_order_secure', { p_admin_code: authAdmin, p_staff_code: authStaff, p_action: 'COMPLETE', p_order_code: cleanCode });
    if (error) { alert('완료 처리 실패: ' + error.message); return; }
    await fetchSurfaceData();
    return;
  }

  if (status === '거래승인') {
    const ord = state.orders.find(o => String(o.order_code).trim() === cleanCode);
    if (ord && ord.shop === '스토어 직영' && document.getElementById('assignManagerModal')) {
      pendingAssignOrderCode = cleanCode;
      document.getElementById('assignOrderInfo').textContent = '거래번호: ' + ord.order_code + ' | ' + ord.item_name + ' (' + ord.qty + '개)';
      document.getElementById('assignManagerSelect').innerHTML = state.managers.map(m =>
        '<option value="' + Number(m.id) + '" ' + (state.currentStaff && Number(m.id) === Number(state.currentStaff.id) ? 'selected' : '') + '>[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + ' (' + escapeHTML(m.contact) + ')</option>'
      ).join('');
      document.getElementById('assignManagerModal').classList.add('show');
      return;
    }
  }
}

async function confirmAssignManager() {
  if (!pendingAssignOrderCode) return;
  const sel = document.getElementById('assignManagerSelect');
  const picked = state.managers.find(m => Number(m.id) === Number(sel.value));
  const handler = picked ? (picked.name + ' (' + picked.contact + ')') : '';
  const { error } = await db.rpc('manage_order_secure', {
    p_admin_code: getHrAuthToken(), p_staff_code: state.staffCodeToken || '', p_action: 'APPROVE', p_order_code: pendingAssignOrderCode, p_handler_name: handler
  });
  if (error) { alert('담당자 배정 실패: ' + error.message); return; }
  pendingAssignOrderCode = null; closeModal('assignManagerModal');
  await fetchSurfaceData();
}
// =========================================================
// [PART 5B] 6-1. 묶음 주문 일괄 처리, 내역 삭제 & 거래 테이블 렌더링
// =========================================================
async function updateGroupOrderStatus(groupKey, status) {
  const targets = state.orders.filter(o => o.status !== '거래완료' && getOrderGroupKey(o.order_code) === groupKey);
  if (targets.length === 0) return;
  const authAdmin = getHrAuthToken(), authStaff = state.staffCodeToken || '';

  if (status === '거절') {
    if (!confirm('묶음 신청(' + targets.length + '건)을 모두 거절하고 삭제하시겠습니까?')) return;
    for (const ord of targets) {
      await db.rpc('manage_order_secure', { p_admin_code: authAdmin, p_staff_code: authStaff, p_action: 'REJECT', p_order_code: ord.order_code });
    }
    await fetchSurfaceData();
    return;
  }

  if (status === '거래승인') {
    let handler = state.currentStaff ? (state.currentStaff.name + ' (' + (state.managers.find(m => Number(m.id) === Number(state.currentStaff.id))?.contact || '') + ')') : '';
    if (!handler && state.managers.length > 0) {
      const choices = state.managers.map((m, i) => (i + 1) + '. ' + m.name + ' (' + m.role + ')').join('\n');
      const pick = prompt('묶음 거래(' + targets.length + '건) 담당자 번호 선택:\n' + choices, '1');
      if (pick === null) return;
      const mgr = state.managers[parseInt(pick, 10) - 1] || state.managers[0];
      if (mgr) handler = mgr.name + ' (' + mgr.contact + ')';
    }
    for (const ord of targets) {
      if (ord.status === '심사대기') {
        await db.rpc('manage_order_secure', { p_admin_code: authAdmin, p_staff_code: authStaff, p_action: 'APPROVE', p_order_code: ord.order_code, p_handler_name: handler });
      }
    }
    await fetchSurfaceData();
    return;
  }

  if (status === '거래완료') {
    if (!confirm('묶음 거래(' + targets.length + '건)를 일괄 완료 처리하시겠습니까?')) return;
    for (const ord of targets) {
      const item = state.items.find(i => i.name === ord.item_name && i.shop === ord.shop);
      if (item) {
        const qty = Number(ord.qty) || 0;
        const sign = (ord.type === '판매 신청' || ord.type === '납품 신청') ? 1 : -1;
        await db.rpc('staff_adjust_stock_secure', {
          p_admin_code: authAdmin, p_staff_code: authStaff, p_device_token: getOrCreateDeviceToken(), p_item_id: Number(item.id), p_sign: sign, p_delta: qty
        });
        const hName = (ord.handler_name || '').split('(')[0].trim() || (state.currentStaff?.name || '총괄 관리자');
        await adjustPersonalStaffStock(hName, item.id, item.name, sign * qty);
      }
      await db.rpc('manage_order_secure', { p_admin_code: authAdmin, p_staff_code: authStaff, p_action: 'COMPLETE', p_order_code: ord.order_code });
    }
    await fetchSurfaceData();
  }
}

async function deleteSingleCompletedOrder(orderCode) {
  if (!confirm('완료된 거래(' + orderCode + ') 내역을 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('manage_order_secure', { p_admin_code: getHrAuthToken(), p_staff_code: state.staffCodeToken || '', p_action: 'DELETE_SINGLE', p_order_code: orderCode });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

async function clearCompletedOrders() {
  if (!confirm('완료된 거래 내역을 모두 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('manage_order_secure', { p_admin_code: getHrAuthToken(), p_staff_code: state.staffCodeToken || '', p_action: 'CLEAR_COMPLETED' });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

async function clearAllOrders() {
  if (!confirm('진행 중인 거래 내역을 초기화하시겠습니까?')) return;
  const { error } = await db.rpc('manage_order_secure', { p_admin_code: getHrAuthToken(), p_staff_code: state.staffCodeToken || '', p_action: 'CLEAR_ACTIVE' });
  if (error) { alert('초기화 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

function renderOrders() {
  const activeBody = document.getElementById('orderTableBody');
  const compBody = document.getElementById('completedOrderTableBody');
  const isStaffOrAdmin = Boolean(state.adminCodeToken || state.currentStaff);
  const myCodes = getMyOrderCodes();

  const activeAll = state.orders.filter(o => o.status !== '거래완료');
  const compAll = state.orders.filter(o => o.status === '거래완료');

  const actStats = document.getElementById('activeOrderStatsBar');
  if (actStats) actStats.innerHTML = '<span class="badge badge-direct">진행중 ' + activeAll.length + '건</span> <span class="badge badge-floor">예상액 ' + activeAll.reduce((s, o) => s + getOrderTotal(o), 0).toLocaleString() + '원</span>';

  const actTabs = document.getElementById('activeOrderFilterTabs');
  if (actTabs) {
    actTabs.innerHTML = ['ALL', '구매 신청', '판매 신청', '심사대기', '거래승인'].map(t =>
      '<button type="button" class="btn ' + (activeOrderFilter === t ? 'btn-gold' : 'btn-dark') + ' btn-sm" onclick="setActiveOrderFilter(\'' + t + '\')">' + (t === 'ALL' ? '전체' : t) + '</button>'
    ).join('');
  }

  let actFiltered = activeAll.filter(o => activeOrderFilter === 'ALL' || o.type === activeOrderFilter || o.status === activeOrderFilter);
  if (activeBody) {
    if (actFiltered.length === 0) {
      activeBody.innerHTML = '<' + 'tr><' + 'td colspan="8" style="text-align:center; color:#64748b; padding:24px;">진행 중인 거래 신청이 없습니다.<' + '/td><' + '/tr>';
    } else {
      activeBody.innerHTML = actFiltered.map(ord => {
        const safeCode = escapeHTML(ord.order_code);
        const canCancel = ord.status === '심사대기' && (isStaffOrAdmin || myCodes.includes(ord.order_code));
        const actionHtml = isStaffOrAdmin
          ? (ord.status === '심사대기'
            ? '<button class="btn btn-green btn-sm" onclick="updateOrderStatus(\'' + safeCode + '\',\'거래승인\')">승인</button> <button class="btn btn-red btn-sm" onclick="updateOrderStatus(\'' + safeCode + '\',\'거절\')">거절</button>'
            : '<button class="btn btn-blue btn-sm" onclick="updateOrderStatus(\'' + safeCode + '\',\'거래완료\')">완료</button> <button class="btn btn-gold btn-sm" onclick="openReassignHandlerModal(\'' + safeCode + '\')">담당변경</button>')
          : (canCancel ? '<button class="btn btn-red btn-sm" onclick="verifyAndCancelOrder(\'' + safeCode + '\')">취소</button>' : '-');
        const handlerCell = isStaffOrAdmin
          ? escapeHTML(ord.handler_name || '배정 대기')
          : (ord.status === '거래승인' ? '<button class="btn btn-dark btn-sm" onclick="verifyAndRevealHandler(\'' + safeCode + '\')">🔒 본인확인</button>' : '심사중');

        const cols = [safeCode, escapeHTML(ord.type), escapeHTML(ord.item_name), formatQtyWithSet(ord.qty, ord.item_name) + '<br><strong style="color:#fbbf24;">' + getOrderTotal(ord).toLocaleString() + '원</strong>', escapeHTML(ord.buyer), '<span class="badge badge-approved">' + escapeHTML(ord.status) + '</span>', handlerCell, actionHtml];
        return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
      }).join('');
    }
  }

  let compFiltered = compAll.filter(o => !state.completedSearch || (o.order_code + o.item_name + o.buyer + (o.handler_name || '')).toLowerCase().includes(state.completedSearch));
  const totalPages = Math.max(1, Math.ceil(compFiltered.length / 15));
  if (state.completedPage > totalPages) state.completedPage = totalPages;
  const pageItems = compFiltered.slice((state.completedPage - 1) * 15, state.completedPage * 15);

  if (compBody) {
    if (pageItems.length === 0) {
      compBody.innerHTML = '<' + 'tr><' + 'td colspan="8" style="text-align:center; color:#64748b; padding:24px;">완료된 거래 기록이 없습니다.<' + '/td><' + '/tr>';
    } else {
      compBody.innerHTML = pageItems.map(ord => {
        const safeCode = escapeHTML(ord.order_code);
        const delBtn = isStaffOrAdmin ? '<button class="btn btn-red btn-sm" onclick="deleteSingleCompletedOrder(\'' + safeCode + '\')">삭제</button>' : '-';
        const cols = [safeCode, escapeHTML(ord.type), escapeHTML(ord.item_name), formatQtyWithSet(ord.qty, ord.item_name) + '<br><strong>' + getOrderTotal(ord).toLocaleString() + '원</strong>', escapeHTML(ord.buyer), '<span class="badge badge-direct">거래완료</span>', escapeHTML(ord.handler_name || '-'), delBtn];
        return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
      }).join('');
    }
  }
  const pgEl = document.getElementById('completedOrdersPagination');
  if (pgEl) {
    pgEl.innerHTML = totalPages > 1
      ? '<button class="btn btn-dark btn-sm" ' + (state.completedPage <= 1 ? 'disabled' : '') + ' onclick="state.completedPage--; renderOrders();">◀ 이전</button> <span style="font-size:13px; color:#a1a1aa;">' + state.completedPage + ' / ' + totalPages + ' 페이지</span> <button class="btn btn-dark btn-sm" ' + (state.completedPage >= totalPages ? 'disabled' : '') + ' onclick="state.completedPage++; renderOrders();">다음 ▶</button>'
      : '';
  }
}
// =========================================================
// [PART 6A] 7. 직원 근무 단말기, 개인 분산 재고 & 동료 재고 인계
// =========================================================
function getHrAuthToken() {
  return state.adminCodeToken || (canManageTopHr() ? (state.staffCodeToken || '') : '');
}

function canManageTopHr() {
  if (state.adminCodeToken) return true;
  if (!state.currentStaff) return false;
  return String(state.currentStaff.role || '').includes('지배인');
}

function canManageStoreItems() {
  if (state.adminCodeToken) return true;
  if (!state.currentStaff) return false;
  const role = String(state.currentStaff.role || '');
  return role.includes('지배인') || role.includes('매니저');
}

function getCompanyDepositRate() {
  const saved = localStorage.getItem('vb_company_deposit_rate');
  return saved !== null ? Math.min(100, Math.max(0, Number(saved) || 0)) : 50;
}

async function saveCompanyDepositRate(val) {
  const rate = Math.min(100, Math.max(0, Number(val) || 0));
  localStorage.setItem('vb_company_deposit_rate', String(rate));
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');
  if (authCode) {
    await db.rpc('save_store_setting_secure', { p_admin_code: authCode, p_key: 'company_deposit_rate', p_value: String(rate) });
  }
  renderAdminPanel();
  renderStaffWorkPanel();
}

function switchStaffTab(tab) {
  activeStaffTab = tab;
  document.getElementById('staffTabStockBtn')?.classList.toggle('active', tab === 'stock');
  document.getElementById('staffTabSettleBtn')?.classList.toggle('active', tab === 'settlement');
  document.getElementById('staffTabCraftBtn')?.classList.toggle('active', tab === 'craft');
  document.getElementById('staffStockTabContent')?.classList.toggle('hidden', tab !== 'stock');
  document.getElementById('staffSettleTabContent')?.classList.toggle('hidden', tab !== 'settlement');
  document.getElementById('staffCraftTabContent')?.classList.toggle('hidden', tab !== 'craft');
  if (tab === 'craft') renderStaffCraftCalculator();
}

async function toggleOwnStaffStatus() {
  if (!state.currentStaff || !state.staffCodeToken) return;
  const me = state.managers.find(m => Number(m.id) === Number(state.currentStaff.id));
  const nextWorking = !(me && me.is_working !== false);
  const { error } = await db.rpc('toggle_own_staff_status', {
    p_staff_code: state.staffCodeToken, p_device_token: getOrCreateDeviceToken(), p_is_working: nextWorking
  });
  if (error) { alert('상태 변경 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

async function adjustPersonalStaffStock(staffName, itemId, itemName, delta) {
  if (!staffName || !itemId || !delta) return;
  const authCode = state.adminCodeToken || state.staffCodeToken || '';
  if (!authCode) return;
  await db.rpc('adjust_personal_staff_stock_secure', {
    p_auth_code: authCode, p_staff_name: String(staffName).trim(),
    p_item_id: Number(itemId), p_item_name: String(itemName || '').trim(), p_delta: Number(delta)
  });
}

async function staffAdjustStock(itemId, sign) {
  const input = document.getElementById('staffStockInput_' + itemId);
  const qty = Math.max(1, parseInt(input?.value, 10) || 1);
  const item = state.items.find(i => Number(i.id) === Number(itemId));
  if (!item) return;
  if (sign < 0 && Number(item.stock) < qty) { alert('현재 총 재고보다 많이 차감할 수 없습니다.'); return; }

  const authAdmin = getHrAuthToken(), authStaff = state.staffCodeToken || '';
  const { error } = await db.rpc('staff_adjust_stock_secure', {
    p_admin_code: authAdmin, p_staff_code: authStaff, p_device_token: getOrCreateDeviceToken(),
    p_item_id: Number(itemId), p_sign: sign, p_delta: qty
  });
  if (error) { alert('재고 조정 실패: ' + error.message); return; }
  if (state.currentStaff) await adjustPersonalStaffStock(state.currentStaff.name, itemId, item.name, sign * qty);
  await fetchSurfaceData();
}

function openStockTransferModal() {
  if (!state.currentStaff) return;
  const myStocks = state.staffStocks.filter(s => s.staff_name === state.currentStaff.name && Number(s.qty) > 0);
  if (myStocks.length === 0) { alert('현재 본인이 보유 중인 개인 재고가 없습니다.'); return; }

  const itemSel = document.getElementById('transferItemSelect');
  const targetSel = document.getElementById('transferTargetStaffSelect');
  if (itemSel) {
    itemSel.innerHTML = myStocks.map(s =>
      '<option value="' + Number(s.item_id) + '">' + escapeHTML(s.item_name) + ' (내 보유: ' + Number(s.qty) + '개)</option>'
    ).join('');
  }
  const colleagues = state.managers.filter(m => m.name !== state.currentStaff.name);
  if (targetSel) {
    targetSel.innerHTML = colleagues.length
      ? colleagues.map(m => '<option value="' + escapeHTML(m.name) + '">[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + '</option>').join('')
      : '<option value="">인계할 다른 직원이 없습니다</option>';
  }
  document.getElementById('transferQtyInput').value = 1;
  document.getElementById('stockTransferModal').classList.add('show');
}

async function confirmStockTransfer() {
  if (!state.currentStaff) return;
  const itemId = Number(document.getElementById('transferItemSelect')?.value);
  const toStaff = document.getElementById('transferTargetStaffSelect')?.value;
  const qty = Math.max(1, parseInt(document.getElementById('transferQtyInput')?.value, 10) || 1);
  const myStock = state.staffStocks.find(s => s.staff_name === state.currentStaff.name && Number(s.item_id) === itemId);

  if (!toStaff || !myStock) { alert('인계 대상과 품목을 확인해 주세요.'); return; }
  if (qty > Number(myStock.qty)) { alert('본인 보유 수량(' + myStock.qty + '개)보다 많이 인계할 수 없습니다.'); return; }

  const { error } = await db.rpc('transfer_staff_stock_secure', {
    p_staff_code: state.staffCodeToken,
    p_from_staff: state.currentStaff.name,
    p_to_staff: toStaff,
    p_item_id: itemId,
    p_item_name: myStock.item_name,
    p_qty: qty
  });
  if (error) { alert('재고 인계 실패: ' + error.message); return; }

  closeModal('stockTransferModal');
  await fetchSurfaceData();
  showReceipt('동료 재고 인계 완료', '<strong>' + escapeHTML(state.currentStaff.name) + ' → ' + escapeHTML(toStaff) + '</strong><br>품목: ' + escapeHTML(myStock.item_name) + ' (' + qty + '개)');
}
// =========================================================
// [PART 6B] 7-1. 직원 단말기 렌더링, 개인 실적 정산 & 가공 원가 계산기
// =========================================================
function renderStaffWorkPanel() {
  const panel = document.getElementById('staffWorkPanel');
  if (!panel) return;
  if (!state.currentStaff) { panel.classList.add('hidden'); return; }

  const me = state.managers.find(m => Number(m.id) === Number(state.currentStaff.id));
  const isWorking = !(me && me.is_working === false);
  const badge = document.getElementById('staffMyStatusBadge');
  const toggleBtn = document.getElementById('staffToggleWorkBtn');

  if (badge) {
    badge.textContent = isWorking ? '🟢 근무 중 (출근)' : '🔴 부재중 (퇴근)';
    badge.className = 'badge ' + (isWorking ? 'badge-approved' : 'badge-pending');
  }
  if (toggleBtn) {
    toggleBtn.textContent = isWorking ? '🔴 퇴근하기 (부재 전환)' : '🟢 출근하기 (근무 전환)';
    toggleBtn.className = 'btn btn-sm ' + (isWorking ? 'btn-red' : 'btn-green');
  }

  const tbody = document.getElementById('staffStockTableBody');
  if (tbody) {
    tbody.innerHTML = state.items.map(item => {
      const id = Number(item.id);
      const mySt = state.staffStocks.find(s => s.staff_name === state.currentStaff.name && Number(s.item_id) === id);
      const myQty = mySt ? Number(mySt.qty) : 0;
      const cols = [
        '<span class="badge badge-floor">' + escapeHTML(item.floor) + '</span>',
        '<strong>' + escapeHTML(item.name) + '</strong>',
        '전체 ' + Number(item.stock).toLocaleString() + '개 <span style="color:#fbbf24; font-size:11.5px;">(내 보유: ' + myQty + '개)</span>',
        '<input type="number" id="staffStockInput_' + id + '" min="1" value="1" style="width:70px; padding:4px; text-align:center;" />',
        '<div class="btn-group-inline"><button type="button" class="btn btn-green btn-sm" onclick="staffAdjustStock(' + id + ', 1)">+ 입고</button><button type="button" class="btn btn-red btn-sm" onclick="staffAdjustStock(' + id + ', -1)">- 출고</button></div>'
      ];
      return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
    }).join('');
  }

  renderStaffPersonalSettlement();
}

function renderStaffPersonalSettlement() {
  const wrap = document.getElementById('staffPersonalSettlementWrap');
  if (!wrap || !state.currentStaff) return;

  const myName = state.currentStaff.name;
  const myDone = state.orders.filter(o => o.status === '거래완료' && !o.is_settled && String(o.handler_name || '').startsWith(myName));
  const sellTotal = myDone.filter(o => o.type === '구매 신청').reduce((s, o) => s + getOrderTotal(o), 0);
  const buyTotal = myDone.filter(o => o.type === '판매 신청').reduce((s, o) => s + getOrderTotal(o), 0);
  const depRate = getCompanyDepositRate();
  const depositAmt = Math.floor(sellTotal * (depRate / 100));

  wrap.innerHTML =
    '<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px; margin-bottom:16px;">' +
      '<div class="dark-sub-panel"><div style="font-size:12px; color:#a1a1aa;">미정산 판매(손님 구매) 총액</div><div style="font-size:20px; font-weight:800; color:#34d399; margin-top:4px;">' + sellTotal.toLocaleString() + '원</div></div>' +
      '<div class="dark-sub-panel"><div style="font-size:12px; color:#a1a1aa;">회사 계좌 입금액 (' + depRate + '%)</div><div style="font-size:20px; font-weight:800; color:#fbbf24; margin-top:4px;">' + depositAmt.toLocaleString() + '원</div></div>' +
      '<div class="dark-sub-panel"><div style="font-size:12px; color:#a1a1aa;">미정산 매입(손님 판매) 지출</div><div style="font-size:20px; font-weight:800; color:#60a5fa; margin-top:4px;">' + buyTotal.toLocaleString() + '원</div></div>' +
    '</div>' +
    '<div style="font-size:12.5px; color:#a1a1aa;">현재 미정산 완료 건수: <strong>' + myDone.length + '건</strong></div>';
}

function renderStaffCraftCalculator() {
  const wrap = document.getElementById('staffCraftCalcWrap');
  if (!wrap) return;
  if (state.craftRecipes.length === 0) {
    wrap.innerHTML = '<div style="text-align:center; color:#64748b; padding:24px;">등록된 가공 레시피가 없습니다.</div>';
    return;
  }

  wrap.innerHTML = '<div class="craft-recipe-grid">' + state.craftRecipes.map(rec => {
    const ings = Array.isArray(rec.ingredients) ? rec.ingredients : [];
    let unitCost = 0;
    const ingLines = ings.map(ing => {
      const it = state.items.find(i => String(i.name || '').trim() === String(ing.itemName || '').trim());
      const price = it ? Number(it.buy_price) : 0;
      const qty = Number(ing.qty) || 1;
      unitCost += price * qty;
      return escapeHTML(ing.itemName) + ' ' + qty + '개 (' + (price * qty).toLocaleString() + '원)';
    }).join(' + ');

    const prodItem = state.items.find(i => String(i.name || '').trim() === String(rec.product_name || '').trim());
    const sellPrice = prodItem ? Number(prodItem.sell_price) : 0;
    const margin = sellPrice - unitCost;

    return '<div class="craft-recipe-card">' +
      '<div style="font-weight:800; font-size:14px; color:#fbbf24; margin-bottom:6px;">🔨 ' + escapeHTML(rec.product_name) + '</div>' +
      '<div style="font-size:12px; color:#a1a1aa; margin-bottom:8px;">재료: ' + ingLines + '</div>' +
      '<div style="display:flex; justify-content:space-between; font-size:12.5px;">' +
        '<span>원가: <strong>' + unitCost.toLocaleString() + '원</strong></span>' +
        '<span style="color:' + (margin >= 0 ? '#34d399' : '#f87171') + ';">예상 차익: <strong>' + margin.toLocaleString() + '원</strong></span>' +
      '</div></div>';
  }).join('') + '</div>';
}
// =========================================================
// [PART 7A] 8. 관리자 패널 4개 서브 탭, 실적·입금 정산 & 주간 마감
// =========================================================
function switchAdminSubTab(tab) {
  activeAdminSubTab = tab;
  const map = {
    settlement: ['adminSubTabSettlementBtn', 'adminTabSettlementWrap'],
    items: ['adminSubTabItemsBtn', 'adminTabItemsWrap'],
    staff: ['adminSubTabStaffBtn', 'adminTabStaffWrap'],
    wholesale: ['adminSubTabWholesaleBtn', 'adminTabWholesaleWrap']
  };
  Object.entries(map).forEach(([k, [btnId, wrapId]]) => {
    document.getElementById(btnId)?.classList.toggle('active', k === tab);
    document.getElementById(wrapId)?.classList.toggle('hidden', k !== tab);
  });
}

function setAdminSettlementPeriod(period) {
  adminSettlementPeriodFilter = period;
  renderAdminPanel();
}

function renderAdminPanel() {
  const sec = document.getElementById('adminSection');
  if (!sec) return;
  const isMaster = Boolean(state.adminCodeToken);
  const isTopHr = canManageTopHr();
  const isMgr = canManageStoreItems();
  if (!isMaster && !isMgr) { sec.classList.add('hidden'); return; }

  const titleEl = document.getElementById('adminPanelMainTitle');
  if (titleEl) titleEl.textContent = isMaster ? '🔒 총괄 관리자 제어 패널' : ('📊 ' + escapeHTML(state.currentStaff.role) + ' 통합 관리 패널');

  document.getElementById('logoutAdminBtn')?.classList.toggle('hidden', !isMaster);
  document.getElementById('adminSubTabStaffBtn')?.classList.toggle('hidden', !isTopHr);

  const rateInput = document.getElementById('adminDepositRateInput');
  if (rateInput) {
    rateInput.value = getCompanyDepositRate();
    rateInput.disabled = !isMgr;
  }

  switchAdminSubTab(activeAdminSubTab);
  renderAdminDepositSummary();
  renderAdminSettlementStats();
  renderAdminItemTable();
  if (isTopHr) renderAdminManagersAndApplies();
  renderAdminWholesalePanel();
}

function renderAdminDepositSummary() {
  const wrap = document.getElementById('adminDepositSummaryWrap');
  if (!wrap) return;
  const staffFilter = document.getElementById('adminDepositStaffFilter')?.value || 'ALL';
  const doneOrders = state.orders.filter(o => o.status === '거래완료' && !o.is_settled);
  const filtered = staffFilter === 'ALL' ? doneOrders : doneOrders.filter(o => String(o.handler_name || '').startsWith(staffFilter));

  const sellTotal = filtered.filter(o => o.type === '구매 신청').reduce((s, o) => s + getOrderTotal(o), 0);
  const buyTotal = filtered.filter(o => o.type === '판매 신청').reduce((s, o) => s + getOrderTotal(o), 0);
  const rate = getCompanyDepositRate();
  const depAmt = Math.floor(sellTotal * (rate / 100));

  wrap.innerHTML =
    '<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px;">' +
      '<div class="dark-sub-panel"><div style="font-size:12px; color:#a1a1aa;">미정산 판매(매출) 총액</div><div style="font-size:20px; font-weight:800; color:#34d399; margin-top:4px;">' + sellTotal.toLocaleString() + '원</div></div>' +
      '<div class="dark-sub-panel"><div style="font-size:12px; color:#a1a1aa;">회사 계좌 입금 예정액 (' + rate + '%)</div><div style="font-size:20px; font-weight:800; color:#fbbf24; margin-top:4px;">' + depAmt.toLocaleString() + '원</div></div>' +
      '<div class="dark-sub-panel"><div style="font-size:12px; color:#a1a1aa;">미정산 매입(지출) 총액</div><div style="font-size:20px; font-weight:800; color:#60a5fa; margin-top:4px;">' + buyTotal.toLocaleString() + '원</div></div>' +
    '</div>';
}

function renderAdminSettlementStats() {
  const tbody = document.getElementById('adminSettlementTableBody');
  if (!tbody) return;
  const basis = document.getElementById('incentiveBasisSelect')?.value || 'SELL_ONLY';
  const incRate = Math.max(0, Number(document.getElementById('incentiveRateInput')?.value) || 0);
  const bonusPerOrder = Math.max(0, Number(document.getElementById('perOrderBonusInput')?.value) || 0);

  const targetOrders = state.orders.filter(o => {
    if (o.status !== '거래완료') return false;
    if (adminSettlementPeriodFilter === 'UNSETTLED') return !o.is_settled;
    if (adminSettlementPeriodFilter === 'SETTLED') return Boolean(o.is_settled);
    return true;
  });

  const statsMap = {};
  targetOrders.forEach(o => {
    const name = (o.handler_name || '미지정').split('(')[0].trim();
    if (!statsMap[name]) statsMap[name] = { count: 0, sell: 0, buy: 0 };
    statsMap[name].count += 1;
    if (o.type === '구매 신청') statsMap[name].sell += getOrderTotal(o);
    else statsMap[name].buy += getOrderTotal(o);
  });

  const entries = Object.entries(statsMap);
  if (entries.length === 0) {
    tbody.innerHTML = '<' + 'tr><' + 'td colspan="6" style="text-align:center; color:#64748b; padding:20px;">해당 기간의 완료 거래 내역이 없습니다.<' + '/td><' + '/tr>';
    return;
  }

  tbody.innerHTML = entries.map(([name, st]) => {
    const baseAmt = basis === 'ALL_VOLUME' ? (st.sell + st.buy) : st.sell;
    const incentive = Math.floor(baseAmt * (incRate / 100)) + (st.count * bonusPerOrder);
    const cols = [
      '<strong>' + escapeHTML(name) + '</strong>',
      st.count + '건',
      '<span style="color:#34d399;">' + st.sell.toLocaleString() + '원</span>',
      '<span style="color:#60a5fa;">' + st.buy.toLocaleString() + '원</span>',
      '<strong style="color:#fbbf24;">' + incentive.toLocaleString() + '원</strong>',
      '<button type="button" class="btn btn-gold btn-sm" onclick="settleStaffOrders(\'' + escapeHTML(name) + '\')">정산 완료 처리</button>'
    ];
    return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
  }).join('');
}

async function settleStaffOrders(staffName) {
  const authCode = getHrAuthToken();
  if (!authCode || !confirm('[' + staffName + '] 담당자의 미정산 거래를 정산 완료로 마감하시겠습니까?')) return;
  const { error } = await db.rpc('settle_staff_orders_secure', { p_admin_code: authCode, p_staff_name: staffName });
  if (error) { alert('정산 마감 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showToastAlert('정산 마감 완료', '[' + escapeHTML(staffName) + '] 거래 내역이 정산 완료 처리되었습니다.');
}
// =========================================================
// [PART 7B] 8-1. 품목·시세·매입/판매중단 제어 & 직원 인사·코드 발급
// =========================================================
function renderAdminItemTable() {
  const tbody = document.getElementById('adminItemTableBody');
  if (!tbody) return;
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');

  tbody.innerHTML = state.items.map(item => {
    const id = Number(item.id);
    const isStopBuy = Boolean(item.stop_buying);
    const isStopSell = Boolean(item.stop_selling);
    const cols = [
      '<span class="badge badge-floor">' + escapeHTML(item.floor) + '</span>',
      '<strong>' + escapeHTML(item.name) + '</strong>',
      '<input type="number" id="admBuy_' + id + '" value="' + Number(item.buy_price) + '" style="width:90px; padding:4px;" />',
      '<input type="number" id="admSell_' + id + '" value="' + Number(item.sell_price) + '" style="width:90px; padding:4px;" />',
      '<input type="number" id="admStock_' + id + '" value="' + Number(item.stock) + '" style="width:75px; padding:4px;" />',
      '<div class="btn-group-inline">' +
        '<button type="button" class="btn ' + (isStopBuy ? 'btn-red' : 'btn-dark') + ' btn-sm" onclick="toggleItemStopFlag(' + id + ', \'stop_buying\', ' + (!isStopBuy) + ')">' + (isStopBuy ? '🚫 매입중단됨' : '매입중') + '</button>' +
        '<button type="button" class="btn ' + (isStopSell ? 'btn-red' : 'btn-dark') + ' btn-sm" onclick="toggleItemStopFlag(' + id + ', \'stop_selling\', ' + (!isStopSell) + ')">' + (isStopSell ? '🔒 판매중단됨' : '판매중') + '</button>' +
      '</div>',
      '<div class="btn-group-inline">' +
        '<button type="button" class="btn btn-green btn-sm" onclick="saveAdminItemRow(' + id + ')">저장</button>' +
        (authCode ? '<button type="button" class="btn btn-red btn-sm" onclick="deleteAdminItem(' + id + ')">삭제</button>' : '') +
      '</div>'
    ];
    return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
  }).join('');
}

async function saveAdminItemRow(itemId) {
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');
  const buy = parseInt(document.getElementById('admBuy_' + itemId)?.value, 10) || 0;
  const sell = parseInt(document.getElementById('admSell_' + itemId)?.value, 10) || 0;
  const stock = parseInt(document.getElementById('admStock_' + itemId)?.value, 10) || 0;
  const { error } = await db.rpc('admin_manage_item_secure', {
    p_admin_code: authCode, p_action: 'UPDATE', p_item_id: itemId, p_buy_price: buy, p_sell_price: sell, p_stock: stock
  });
  if (error) { alert('품목 수정 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showToastAlert('시세·재고 저장 완료', '변경된 가격이 시세표에 즉시 반영되었습니다.');
}

async function toggleItemStopFlag(itemId, field, nextVal) {
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');
  const payload = { p_admin_code: authCode, p_action: 'TOGGLE_FLAG', p_item_id: itemId };
  payload[field === 'stop_buying' ? 'p_stop_buying' : 'p_stop_selling'] = nextVal;
  const { error } = await db.rpc('admin_manage_item_secure', payload);
  if (error) { alert('상태 변경 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

async function deleteAdminItem(itemId) {
  if (!confirm('이 품목을 시세표에서 완전히 삭제하시겠습니까?')) return;
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');
  const { error } = await db.rpc('admin_manage_item_secure', { p_admin_code: authCode, p_action: 'DELETE', p_item_id: itemId });
  if (error) { alert('품목 삭제 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

function openAddItemModal(shopName) {
  state.addItemTargetShop = shopName;
  document.getElementById('addItemModal').classList.add('show');
}

async function submitNewItem() {
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');
  const payload = {
    p_admin_code: authCode, p_action: 'INSERT',
    p_floor: document.getElementById('newItemFloor').value,
    p_shop: state.addItemTargetShop,
    p_name: document.getElementById('newItemName').value.trim(),
    p_description: document.getElementById('newItemDesc').value.trim(),
    p_buy_price: parseInt(document.getElementById('newItemBuy').value, 10) || 0,
    p_sell_price: parseInt(document.getElementById('newItemSell').value, 10) || 0,
    p_stock: parseInt(document.getElementById('newItemStock').value, 10) || 0,
    p_stack_size: parseInt(document.getElementById('newItemStackSize')?.value, 10) || 15,
    p_target_slots: parseInt(document.getElementById('newItemTargetSlots')?.value, 10) || 20
  };
  const { error } = await db.rpc('admin_manage_item_secure', payload);
  if (error) { alert('품목 등록 실패: ' + error.message); return; }
  closeModal('addItemModal');
  await fetchSurfaceData();
}

function previewAutoMarketPrices() {
  let updated = 0;
  state.items.forEach(item => {
    const recents = state.orders.filter(o => o.status === '거래완료' && o.item_name === item.name).slice(-10);
    if (recents.length === 0) return;
    const avgUnit = Math.round(recents.reduce((s, o) => s + (getOrderTotal(o) / Math.max(1, Number(o.qty))), 0) / recents.length / 100) * 100;
    if (avgUnit > 0) {
      const buyInput = document.getElementById('admBuy_' + item.id);
      const sellInput = document.getElementById('admSell_' + item.id);
      if (buyInput) buyInput.value = Math.round(avgUnit * 0.85 / 100) * 100;
      if (sellInput) sellInput.value = Math.round(avgUnit * 1.15 / 100) * 100;
      updated++;
    }
  });
  showToastAlert('반자동 시세 추천 미리보기', updated + '개 품목의 추천 시세가 입력칸에 반영되었습니다. 확인 후 저장을 눌러주세요.');
}

async function applyAllAutoMarketPrices() {
  if (!confirm('현재 입력된 시세를 전체 품목에 일괄 저장하시겠습니까?')) return;
  for (const item of state.items) { await saveAdminItemRow(Number(item.id)); }
}

// =========================================================
// [PART 8] 9. 직원 인사·코드 발급, 도매, 공지, 지하 조달소 & 모달 유틸리티
// =========================================================
function renderAdminManagersAndApplies() {
  const tbody = document.getElementById('adminManagerTableBody');
  if (tbody) {
    tbody.innerHTML = state.adminManagers.map(m => {
      const cols = [
        '<strong>' + escapeHTML(m.name) + '</strong>',
        escapeHTML(m.role),
        escapeHTML(m.contact || '-'),
        '<code style="color:#fbbf24;">' + escapeHTML(m.login_code || '-') + '</code>',
        '<div class="btn-group-inline"><button type="button" class="btn btn-gold btn-sm" onclick="reissueStaffCode(' + Number(m.id) + ')">코드 재발급</button><button type="button" class="btn btn-red btn-sm" onclick="removeManager(' + Number(m.id) + ')">해임</button></div>'
      ];
      return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
    }).join('');
  }
}

async function addManager() {
  const authCode = getHrAuthToken();
  const name = document.getElementById('newMgrName')?.value.trim();
  const role = document.getElementById('newMgrRole')?.value.trim() || '직원';
  const contact = document.getElementById('newMgrContact')?.value.trim();
  if (!authCode || !name || !contact) { alert('이름과 연락처를 입력해 주세요.'); return; }
  const { error } = await db.rpc('admin_manage_staff_secure', { p_admin_code: authCode, p_action: 'ADD', p_name: name, p_role: role, p_contact: contact });
  if (error) { alert('등록 실패: ' + error.message); return; }
  document.getElementById('newMgrName').value = '';
  document.getElementById('newMgrContact').value = '';
  await fetchSurfaceData();
}

async function reissueStaffCode(mgrId) {
  const authCode = getHrAuthToken();
  if (!authCode || !confirm('이 직원의 보안 로그인 코드를 새로 발급하고 기존 기기 잠금을 초기화하시겠습니까?')) return;
  const { error } = await db.rpc('admin_manage_staff_secure', { p_admin_code: authCode, p_action: 'REISSUE_CODE', p_manager_id: mgrId });
  if (error) { alert('재발급 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

async function removeManager(mgrId) {
  const authCode = getHrAuthToken();
  if (!authCode || !confirm('이 직원을 해임(삭제)하시겠습니까?')) return;
  const { error } = await db.rpc('admin_manage_staff_secure', { p_admin_code: authCode, p_action: 'DELETE', p_manager_id: mgrId });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

function renderMerchantDashboard() {
  const sec = document.getElementById('merchantWorkspaceSection');
  if (sec) sec.classList.toggle('hidden', !state.currentMerchant);
}

function renderAdminWholesalePanel() {
  const tbody = document.getElementById('adminMerchantTableBody');
  if (!tbody) return;
  tbody.innerHTML = state.merchants.map(m => {
    const cols = ['<strong>' + escapeHTML(m.company_name) + '</strong>', escapeHTML(m.ceo_name || '-'), escapeHTML(m.contact || '-'), '<code style="color:#fbbf24;">' + escapeHTML(m.login_code || '-') + '</code>'];
    return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
  }).join('');
}

async function loadStoreNotices() {
  const { data } = await db.from('store_notices').select('*').order('is_pinned', { ascending: false }).order('id', { ascending: false });
  if (data) state.notices = data;
}

function renderStoreNotices() {
  const listEl = document.getElementById('storeNoticeList');
  if (!listEl) return;
  const isRecruit = state.currentFloor === 'RECRUIT';
  const filtered = state.notices.filter(n => isRecruit ? n.category === 'RECRUIT' : n.category !== 'RECRUIT');
  listEl.innerHTML = filtered.length === 0
    ? '<div style="text-align:center; color:#64748b; padding:24px;">등록된 게시글이 없습니다.</div>'
    : filtered.map(n => '<div class="dark-sub-panel" style="margin-bottom:10px;"><strong style="color:#fbbf24;">' + escapeHTML(n.title) + '</strong><p style="font-size:13px; color:#d4d4d8; margin-top:6px; white-space:pre-line;">' + escapeHTML(n.content) + '</p></div>').join('');
}

function enterSecretMode() {
  document.body.classList.add('secret-mode');
  document.getElementById('surfaceView')?.classList.add('hidden');
  document.getElementById('secretView')?.classList.remove('hidden');
  fetchSecretData();
}

function exitSecretMode() {
  document.body.classList.remove('secret-mode');
  document.getElementById('secretView')?.classList.add('hidden');
  document.getElementById('surfaceView')?.classList.remove('hidden');
  fetchSurfaceData();
}

function renderSecretAll() {
  document.getElementById('secretAdminPanel')?.classList.toggle('hidden', !state.secretAdminToken);
  const tbody = document.getElementById('secretItemTableBody');
  if (tbody) {
    tbody.innerHTML = state.secretItems.map(it => {
      const cols = ['<strong>' + escapeHTML(it.name) + '</strong>', escapeHTML(it.description || '-'), Number(it.price || 0).toLocaleString() + '원', Number(it.stock || 0) + '개'];
      return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
    }).join('');
  }
}

async function submitSecretOrder(form) {
  const caller = form.querySelector('[name="caller"]')?.value.trim();
  const item = form.querySelector('[name="item"]')?.value.trim();
  const qty = parseInt(form.querySelector('[name="qty"]')?.value, 10) || 1;
  if (!caller || !item) return;
  const { error } = await db.from('secret_logs').insert([{ caller, item, qty }]);
  if (error) { alert('암호 전문 전송 실패: ' + error.message); return; }
  form.reset();
  showReceipt('지하 물자 조달 요청 완료', '암호화 전문이 관제실로 전송되었습니다.');
}

async function addSecretItem() { alert('지하 물자 등록은 관리자 패널에서 처리됩니다.'); }
async function clearSecretLogs() {
  if (!state.secretAdminToken || !confirm('지하 통신 로그를 삭제하시겠습니까?')) return;
  await db.rpc('clear_secret_logs_secure', { p_admin_code: state.secretAdminToken });
  await fetchSecretData();
}

function closeModal(id) { document.getElementById(id)?.classList.remove('show'); }
function showReceipt(title, htmlBody) {
  const titleEl = document.getElementById('receiptTitle');
  const bodyEl = document.getElementById('receiptBody');
  if (titleEl) titleEl.textContent = title;
  if (bodyEl) bodyEl.innerHTML = htmlBody;
  document.getElementById('receiptModal')?.classList.add('show');
}
// =========================================================
// [호환 연결] HTML onclick 이벤트와 함수명 동기화
// =========================================================
window.selectAdminSubTab = switchAdminSubTab;
window.setAdminSubTab = switchAdminSubTab;
window.setSettlementPeriodFilter = setAdminSettlementPeriod;
window.copyAdminDepositSummary = function () {
  const wrap = document.getElementById('adminDepositSummaryWrap');
  if (!wrap) return;
  navigator.clipboard.writeText(wrap.innerText.trim()).then(() => {
    showToastAlert('📋 입금 정산 요약이 클립보드에 복사되었습니다!');
  });
};
window.toggleStockLogs = function () {
  isStockLogOpen = !isStockLogOpen;
  const wrap = document.getElementById('staffStockLogsWrap');
  if (wrap) wrap.classList.toggle('hidden', !isStockLogOpen);
};
// =========================================================
// [호환 통합] 직원 단말기 & 관리자 패널 모든 탭/버튼 함수 연결
// =========================================================

// 1. 직원 전용 근무 단말기 탭 전환 (switchStaffTerminalTab)
window.switchStaffTerminalTab = function (tab) {
  switchStaffTab(tab);
};

// 2. 관리자 패널 4개 서브 탭 전환 (switchAdminPanelTab / switchAdminTab 등)
function handleAdminTabAlias(tab) {
  const normalized =
    tab === 'items' || tab === 'item' ? 'items' :
    tab === 'staff' || tab === 'managers' ? 'staff' :
    tab === 'wholesale' || tab === 'merchants' ? 'wholesale' : 'settlement';
  switchAdminSubTab(normalized);
}
window.switchAdminPanelTab = handleAdminTabAlias;
window.switchAdminTab = handleAdminTabAlias;
window.selectAdminSubTab = handleAdminTabAlias;
window.setAdminSubTab = handleAdminTabAlias;

// 3. 정산 기간 필터 & 회사 계좌 입금 비율 저장 & 입금 정산 복사
window.setSettlementPeriodFilter = setAdminSettlementPeriod;
window.updateCompanyDepositRate = saveCompanyDepositRate;
window.onAdminDepositRateChange = saveCompanyDepositRate;
window.copyAdminDepositSummary = function () {
  const wrap = document.getElementById('adminDepositSummaryWrap');
  if (!wrap) return;
  navigator.clipboard.writeText(wrap.innerText.trim()).then(() => {
    showToastAlert('📋 입금 정산 요약이 클립보드에 복사되었습니다!');
  });
};

// 4. 반자동 시세 계산 버튼 연결
window.calcRecommendedPrices = previewAutoMarketPrices;
window.applyRecommendedPrices = applyAllAutoMarketPrices;

// 5. 최근 입출고 내역 토글 연결
window.toggleStockLogs = function () {
  isStockLogOpen = !isStockLogOpen;
  const wrap = document.getElementById('staffStockLogsWrap');
  if (wrap) wrap.classList.toggle('hidden', !isStockLogOpen);
};
// =========================================================
// [추가 연결] 관리자 패널 내부 버튼 및 staff_code 컬럼 매핑
// =========================================================
window.renderAdminManagersAndApplies = function () {
  const tbody = document.getElementById('adminManagerTableBody');
  if (tbody) {
    tbody.innerHTML = state.adminManagers.map(m => {
      const codeVal = m.staff_code || m.login_code || '-';
      const cols = [
        '<strong>' + escapeHTML(m.name) + '</strong>',
        escapeHTML(m.role),
        escapeHTML(m.contact || '-'),
        '<code style="color:#fbbf24;">' + escapeHTML(codeVal) + '</code>',
        '<div class="btn-group-inline"><button type="button" class="btn btn-gold btn-sm" onclick="reissueStaffCode(' + Number(m.id) + ')">코드 재발급</button><button type="button" class="btn btn-red btn-sm" onclick="removeManager(' + Number(m.id) + ')">해임</button></div>'
      ];
      return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
    }).join('');
  }
};

window.copyIncentiveReport = function () {
  const tbody = document.getElementById('adminSettlementTableBody');
  if (!tbody) return;
  navigator.clipboard.writeText(tbody.innerText.trim()).then(() => {
    showToastAlert('📋 급여/인센티브 정산표가 복사되었습니다!');
  });
};

window.saveBusinessHours = async function () {
  const inp = document.getElementById('adminBusinessHoursInput');
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');
  if (!inp || !authCode) return;
  await db.rpc('save_store_setting_secure', { p_admin_code: authCode, p_key: 'business_hours', p_value: inp.value.trim() });
  await fetchSurfaceData();
  showToastAlert('⏰ 영업시간 안내 문구가 저장되었습니다!');
};
// =========================================================
// [최종 연결] 관리자 4개 서브 탭 컨테이너 ID 동기화
// =========================================================
window.switchAdminSubTab = function (tab) {
  activeAdminSubTab = tab;
  ['settlement', 'items', 'staff', 'wholesale'].forEach(key => {
    const isMatch = key === tab;
    document.getElementById('adminSubTab_' + key)?.classList.toggle('hidden', !isMatch);
    document.querySelectorAll('#adminSubTabsBar [data-subtab="' + key + '"], #adminSubTabsBar button').forEach(btn => {
      if ((btn.getAttribute('onclick') || '').includes("'" + key + "'")) {
        btn.classList.toggle('active', isMatch);
      }
    });
  });
};
// =========================================================
// [FINAL PATCH] index.html 실제 DOM ID 및 모든 버튼 100% 동기화
// =========================================================

// 1. 관리자 패널 4개 서브 탭 전환 (실제 컨테이너 ID 자동 탐색 및 전환)
window.switchAdminSubTab = function (tab) {
  activeAdminSubTab = tab;
  const adminSec = document.getElementById('adminSection');
  if (!adminSec) return;

  // 버튼 active 표시 동기화
  adminSec.querySelectorAll('.admin-sub-tab-btn').forEach(btn => {
    const oc = btn.getAttribute('onclick') || '';
    btn.classList.toggle('active', oc.includes("'" + tab + "'") || oc.includes('"' + tab + '"'));
  });

  // 실제 4개 서브 탭 패널 전환 (ID 또는 순서 기반 자동 매칭)
  const keys = ['settlement', 'items', 'staff', 'wholesale'];
  const directPanels = keys.map(k =>
    document.getElementById('adminSubTab_' + k) ||
    document.getElementById('adminPanel_' + k) ||
    document.getElementById('adminTab_' + k)
  );

  if (directPanels.every(Boolean)) {
    keys.forEach((k, idx) => directPanels[idx].classList.toggle('hidden', k !== tab));
  } else {
    // adminSubTabsBar 바로 다음에 오는 4개의 섹션 div를 순서대로 전환
    const bar = adminSec.querySelector('.admin-sub-tabs');
    if (bar) {
      let el = bar.nextElementSibling;
      let idx = 0;
      while (el && idx < 4) {
        el.classList.toggle('hidden', keys[idx] !== tab);
        el = el.nextElementSibling;
        idx++;
      }
    }
  }
};
window.switchAdminPanelTab = window.switchAdminSubTab;
window.switchAdminTab = window.switchAdminSubTab;
window.selectAdminSubTab = window.switchAdminSubTab;
window.setAdminSubTab = window.switchAdminSubTab;

// 2. 직원 단말기 3개 서브 탭 전환 (실제 DOM 순서/ID 자동 매칭)
window.switchStaffTab = function (tab) {
  activeStaffTab = tab;
  const panel = document.getElementById('staffWorkPanel');
  if (!panel) return;

  panel.querySelectorAll('.ws-tab-btn, .admin-sub-tab-btn, button').forEach(btn => {
    const oc = btn.getAttribute('onclick') || '';
    if (oc.includes('switchStaff')) {
      btn.classList.toggle('active', oc.includes("'" + tab + "'") || oc.includes('"' + tab + '"'));
    }
  });

  const keys = ['stock', 'settlement', 'craft'];
  const direct = [
    document.getElementById('staffStockTabContent') || document.getElementById('staffSubTab_stock'),
    document.getElementById('staffSettleTabContent') || document.getElementById('staffSubTab_settlement'),
    document.getElementById('staffCraftTabContent') || document.getElementById('staffSubTab_craft')
  ];
  if (direct.every(Boolean)) {
    keys.forEach((k, i) => direct[i].classList.toggle('hidden', k !== tab));
  }
  if (tab === 'craft') renderStaffCraftCalculator();
};
window.switchStaffTerminalTab = window.switchStaffTab;

// 3. 최근 입출고 내역 조회 (stock_logs)
window.toggleStockLogs = async function () {
  isStockLogOpen = !isStockLogOpen;
  const tbody = document.getElementById('staffStockLogTableBody') || document.getElementById('stockLogTableBody');
  const wrap = tbody ? tbody.closest('div') : document.getElementById('staffStockLogsWrap');
  if (wrap) wrap.classList.toggle('hidden', !isStockLogOpen);

  if (isStockLogOpen && tbody) {
    const { data } = await db.from('stock_logs').select('*').order('id', { ascending: false }).limit(30);
    if (!data || data.length === 0) {
      tbody.innerHTML = '<' + 'tr><' + 'td colspan="6" style="text-align:center; color:#64748b; padding:16px;">기록된 입출고 내역이 없습니다.<' + '/td><' + '/tr>';
    } else {
      tbody.innerHTML = data.map(l => {
        const dt = l.created_at ? new Date(l.created_at).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
        const cols = [dt, escapeHTML(l.item_name), escapeHTML(l.reason || '-'), Number(l.change_qty || 0) + '개', '-', escapeHTML(l.staff_name || '-')];
        return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
      }).join('');
    }
  }
};

// 4. 공지사항·모집공고 새 글 작성 모달 열기 및 등록
window.openNoticeModal = function () {
  document.getElementById('noticeWriteModal')?.classList.add('show');
};
window.submitNoticeForm = async function () {
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');
  const cat = document.getElementById('noticeCategorySelect')?.value || 'NOTICE';
  const pinned = Boolean(document.getElementById('noticePinnedCheck')?.checked);
  const title = document.getElementById('noticeTitleInput')?.value.trim();
  const content = document.getElementById('noticeContentInput')?.value.trim();
  if (!authCode || !title || !content) { alert('제목과 본문을 입력해 주세요.'); return; }

  const { error } = await db.rpc('admin_manage_notice_secure', {
    p_admin_code: authCode, p_action: 'INSERT', p_category: cat, p_title: title, p_content: content, p_is_pinned: pinned
  });
  if (error) { alert('공지 등록 실패: ' + error.message); return; }
  closeModal('noticeWriteModal');
  await fetchSurfaceData();
  showToastAlert('📢 게시글 등록 완료', '공지/모집공고가 게시판에 게시되었습니다.');
};
// =========================================================
// [테이블 정렬 패치] 관리자 시세 테이블 10칸 헤더와 정확히 일치
// =========================================================
window.renderAdminItemTable = function () {
  const tbody = document.getElementById('adminItemTableBody');
  if (!tbody) return;
  const authCode = state.adminCodeToken || (canManageStoreItems() ? (state.staffCodeToken || '') : '');

  tbody.innerHTML = state.items.map(item => {
    const id = Number(item.id);
    const buy = Number(item.buy_price) || 0;
    const sell = Number(item.sell_price) || 0;
    const margin = sell - buy;
    const marginPct = sell > 0 ? Math.round((margin / sell) * 100) : 0;
    const isStopBuy = Boolean(item.stop_buying);
    const isStopSell = Boolean(item.stop_selling);

    const cols = [
      '<input type="checkbox" class="adm-price-chk" value="' + id + '" />',
      '<span class="badge badge-direct">' + escapeHTML(item.shop || '스토어 직영') + '</span>',
      '<span class="badge badge-floor">' + escapeHTML(item.floor) + '</span>',
      '<strong>' + escapeHTML(item.name) + '</strong>',
      '<span style="color:#a1a1aa; font-size:12px;">' + escapeHTML(item.description || '-') + '</span>',
      '<input type="number" id="admBuy_' + id + '" value="' + buy + '" style="width:90px; padding:4px;" />',
      '<input type="number" id="admSell_' + id + '" value="' + sell + '" style="width:90px; padding:4px;" />',
      '<input type="number" id="admStock_' + id + '" value="' + Number(item.stock) + '" style="width:75px; padding:4px;" />',
      '<div style="display:flex; flex-direction:column; gap:4px;">' +
        '<span class="' + (margin >= 0 ? 'margin-pill-safe' : 'margin-pill-warn') + '">차익 ' + margin.toLocaleString() + '원 (' + marginPct + '%)</span>' +
        '<div class="btn-group-inline">' +
          '<button type="button" class="btn ' + (isStopBuy ? 'btn-red' : 'btn-dark') + ' btn-sm" onclick="toggleItemStopFlag(' + id + ', \'stop_buying\', ' + (!isStopBuy) + ')">' + (isStopBuy ? '🚫 매입중단' : '매입중') + '</button>' +
          '<button type="button" class="btn ' + (isStopSell ? 'btn-red' : 'btn-dark') + ' btn-sm" onclick="toggleItemStopFlag(' + id + ', \'stop_selling\', ' + (!isStopSell) + ')">' + (isStopSell ? '🔒 판매중단' : '판매중') + '</button>' +
        '</div>' +
      '</div>',
      '<div class="btn-group-inline">' +
        '<button type="button" class="btn btn-green btn-sm" onclick="saveAdminItemRow(' + id + ')">저장</button>' +
        (authCode ? '<button type="button" class="btn btn-red btn-sm" onclick="deleteAdminItem(' + id + ')">삭제</button>' : '') +
      '</div>'
    ];
    return '<' + 'tr>' + cols.map(c => '<' + 'td>' + c + '<' + '/td>').join('') + '<' + '/tr>';
  }).join('');
};
