// =========================================================
// 1. SUPABASE 초기 설정 (본인의 Supabase 프로젝트 값 적용됨)
// =========================================================
const SUPABASE_URL = 'https://edwzkpsqsajpeorinvnw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_h7gw1s5lqfCUJnbX_b_dig_3XG14v5j';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// 상태 관리 변수
let state = {
  items: [],
  applies: [],
  orders: [],
  managers: [],
  adminManagers: [],
  secretItems: [],
  secretLogs: [],
  currentFloor: 'ALL',
  adminCodeToken: null,
  secretAdminToken: null,
  currentStaff: null,
  staffCodeToken: null,
  currentMerchant: null,
  selectedOrderItem: null,
  addItemTargetShop: '스토어 직영',
  activeWorkspace: 'lobby',
  cart: []
};

// 현재 브라우저 전용 고유 기기 토큰 생성 및 유지
function getOrCreateDeviceToken() {
  const storageKey = 'vb_store_device_token_v1';
  let token = localStorage.getItem(storageKey);
  if (!token) {
    const arr = new Uint8Array(24);
    window.crypto.getRandomValues(arr);
    token = Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(storageKey, token);
  }
  return token;
}

// =========================================================
// 2. 보안 및 알림 유틸리티
// =========================================================
function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = isSecret ? 'sawtooth' : 'sine';
    osc1.frequency.setValueAtTime(isSecret ? 440 : 880, now);
    gain1.gain.setValueAtTime(0.15, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.25);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = isSecret ? 'sawtooth' : 'sine';
    osc2.frequency.setValueAtTime(isSecret ? 330 : 1174.66, now + 0.18);
    gain2.gain.setValueAtTime(0.15, now + 0.18);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.18);
    osc2.stop(now + 0.55);
  } catch (e) {
    console.warn('Audio play blocked until user interaction:', e);
  }
}

function showToastAlert(title, message, isSecret = false) {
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
// 3. 초기화, 업무 탭 전환 및 SUPABASE REALTIME 구독
// =========================================================
document.addEventListener('DOMContentLoaded', () => {
  const savedStaff = sessionStorage.getItem('vb_staff_session');
  if (savedStaff) {
    try {
      const parsed = JSON.parse(savedStaff);
      state.currentStaff = parsed.staff;
      state.staffCodeToken = parsed.token;
    } catch (e) {}
  }

  try {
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

  const btnLobby = document.getElementById('wsTabLobbyBtn');
  const btnStaff = document.getElementById('wsTabStaffBtn');
  const btnAdmin = document.getElementById('wsTabAdminBtn');

  if (lobbySec) lobbySec.classList.toggle('hidden', tab !== 'lobby');
  if (staffSec) staffSec.classList.toggle('hidden', tab !== 'staff');
  if (adminSec) adminSec.classList.toggle('hidden', tab !== 'admin');

  if (btnLobby) btnLobby.classList.toggle('active', tab === 'lobby');
  if (btnStaff) btnStaff.classList.toggle('active', tab === 'staff');
  if (btnAdmin) btnAdmin.classList.toggle('active', tab === 'admin');
}

function triggerGlobalSearch() {
  switchWorkspaceTab('lobby');
  const searchInput = document.getElementById('itemSearchInput');
  const keyword = (searchInput?.value || '').trim();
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
  db.channel('public:items')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, () => {
      fetchSurfaceData();
    })
    .subscribe();

  db.channel('public:orders')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (payload) => {
      fetchSurfaceData();
      if (payload.eventType === 'INSERT' && payload.new) {
        const ord = payload.new;
        const isTargetMerchant = state.currentMerchant && state.currentMerchant.shop_name === ord.shop;
        if (state.adminCodeToken || state.currentStaff || isTargetMerchant) {
          playAlertSound(false);
          showToastAlert(
            '신규 거래 예약 (' + ord.shop + ')',
            '<strong>' + escapeHTML(ord.type) + '</strong>: ' + escapeHTML(ord.item_name) + ' (' + Number(ord.qty) + '개)<br>신청자: ' + escapeHTML(ord.buyer)
          );
        }
      }
    })
    .subscribe();

  db.channel('public:store_notices')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'store_notices' }, () => {
      loadStoreNotices();
    })
    .subscribe();

  db.channel('public:secret_items')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'secret_items' }, () => {
      if (!document.getElementById('secretView').classList.contains('hidden')) {
        fetchSecretData();
      }
    })
    .subscribe();

  db.channel('public:secret_logs')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'secret_logs' }, (payload) => {
      if (state.secretAdminToken && payload.new) {
        fetchSecretData();
        const lg = payload.new;
        playAlertSound(true);
        showToastAlert(
          '지하 조달 암호화 전문 수신',
          '호출부호: <strong>' + escapeHTML(lg.caller) + '</strong><br>요청: ' + escapeHTML(lg.item),
          true
        );
      }
    })
    .subscribe();
}

function bindEvents() {
  document.querySelectorAll('#surfaceNav .nav-btn[data-floor]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchWorkspaceTab('lobby');
      state.currentFloor = btn.dataset.floor;
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderPublicItems();
    });
  });

  document.querySelectorAll('.floor-guide-card[data-floor]').forEach(card => {
    card.addEventListener('click', () => {
      switchWorkspaceTab('lobby');
      const targetFloor = card.dataset.floor;
      state.currentFloor = (state.currentFloor === targetFloor) ? 'ALL' : targetFloor;
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.floor === state.currentFloor);
      });
      renderPublicItems();
    });
  });

  const searchInput = document.getElementById('itemSearchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      switchWorkspaceTab('lobby');
      const kw = searchInput.value.trim();
      if (kw) {
        state.currentFloor = 'SEARCH';
        document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.remove('active'));
      } else if (state.currentFloor === 'SEARCH') {
        state.currentFloor = 'ALL';
        document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.floor === 'ALL');
        });
      }
      renderPublicItems();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        triggerGlobalSearch();
      }
    });
  }

  const backBtn = document.getElementById('backToAllFloorsBtn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      state.currentFloor = 'ALL';
      const sInput = document.getElementById('itemSearchInput');
      if (sInput) sInput.value = '';
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.floor === 'ALL');
      });
      renderPublicItems();
    });
  }

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  let logoClickCount = 0;
  let logoClickTimer = null;
  document.getElementById('brandLogo').addEventListener('click', () => {
    if (document.body.classList.contains('secret-mode')) return;
    logoClickCount++;
    clearTimeout(logoClickTimer);
    logoClickTimer = setTimeout(() => { logoClickCount = 0; }, 2500);
    if (logoClickCount >= 5) {
      logoClickCount = 0;
      enterSecretMode();
    }
  });

  document.getElementById('adminNavBtn').addEventListener('click', handleAdminAuth);
  document.getElementById('logoutAdminBtn').addEventListener('click', () => {
    state.adminCodeToken = null;
    state.applies = [];
    state.adminManagers = [];
    if (state.activeWorkspace === 'admin' && !(state.currentStaff && state.currentStaff.role?.includes('지배인'))) {
      state.activeWorkspace = state.currentStaff ? 'staff' : 'lobby';
    }
    renderAll();
  });

  const staffNavBtn = document.getElementById('staffNavBtn');
  if (staffNavBtn) {
    staffNavBtn.addEventListener('click', handleStaffAuth);
  }
  const staffToggleBtn = document.getElementById('staffToggleWorkBtn');
  if (staffToggleBtn) {
    staffToggleBtn.addEventListener('click', (e) => withLock(e.target, toggleOwnStaffStatus));
  }

  const staffLogoutBtn = document.getElementById('staffLogoutBtn');
  if (staffLogoutBtn) {
    staffLogoutBtn.addEventListener('click', () => {
      state.currentStaff = null;
      state.staffCodeToken = null;
      sessionStorage.removeItem('vb_staff_session');
      state.activeWorkspace = state.adminCodeToken ? 'admin' : 'lobby';
      renderAll();
    });
  }

  document.getElementById('orderSubmitForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withLock(e.submitter, confirmOrderSubmit);
  });
  document.getElementById('orderQty').addEventListener('input', updateOrderTotal);

  const cartSubmitForm = document.getElementById('cartSubmitForm');
  if (cartSubmitForm) {
    cartSubmitForm.addEventListener('submit', (e) => {
      e.preventDefault();
      withLock(e.submitter, confirmCartSubmit);
    });
  }

  document.getElementById('newItemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withLock(e.submitter, submitNewItem);
  });

  document.getElementById('adminAddItemBtn').addEventListener('click', () => openAddItemModal('스토어 직영'));
  document.getElementById('clearOrdersBtn').addEventListener('click', (e) => withLock(e.target, clearAllOrders));
  document.getElementById('clearCompletedOrdersBtn').addEventListener('click', (e) => withLock(e.target, clearCompletedOrders));

  const addMgrBtn = document.getElementById('adminAddManagerBtn');
  if (addMgrBtn) {
    addMgrBtn.addEventListener('click', (e) => withLock(e.target, addManager));
  }
  const confirmAssignBtn = document.getElementById('confirmAssignBtn');
  if (confirmAssignBtn) {
    confirmAssignBtn.addEventListener('click', (e) => withLock(e.target, confirmAssignManager));
  }

  document.getElementById('exitSecretBtn').addEventListener('click', exitSecretMode);
  document.getElementById('secretAdminNavBtn').addEventListener('click', handleSecretAdminAuth);
  document.getElementById('logoutSecretAdminBtn').addEventListener('click', () => {
    state.secretAdminToken = null;
    state.secretLogs = [];
    renderSecretAll();
  });
  document.getElementById('addSecretItemBtn').addEventListener('click', (e) => withLock(e.target, addSecretItem));
  document.getElementById('clearSecretLogsBtn').addEventListener('click', (e) => withLock(e.target, clearSecretLogs));
  document.getElementById('secretOrderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withLock(e.submitter, () => submitSecretOrder(e.target));
  });

  const basisSelect = document.getElementById('incentiveBasisSelect');
  const rateInput = document.getElementById('incentiveRateInput');
  const bonusInput = document.getElementById('perOrderBonusInput');

  if (basisSelect) basisSelect.addEventListener('change', renderAdminSettlementStats);
  if (rateInput) rateInput.addEventListener('input', renderAdminSettlementStats);
  if (bonusInput) bonusInput.addEventListener('input', renderAdminSettlementStats);
}
// =========================================================
// 4. 데이터 불러오기 (READ)
// =========================================================
async function fetchSurfaceData() {
  const [itemsRes, ordersRes, managersRes] = await Promise.all([
    db.from('items').select('*').order('id', { ascending: true }),
    db.from('orders').select('*').order('id', { ascending: false }),
    db.from('public_managers').select('*').order('id', { ascending: true })
  ]);

  if (!itemsRes.error && itemsRes.data) state.items = itemsRes.data;
  if (!ordersRes.error && ordersRes.data) state.orders = ordersRes.data;
  if (!managersRes.error && managersRes.data) state.managers = managersRes.data;

  if (state.adminCodeToken) {
    await fetchAdminSensitiveData();
  } else if (state.currentStaff && state.staffCodeToken) {
    await fetchStaffAdminManagers();
  }

  renderAll();
}

async function fetchStaffAdminManagers() {
  if (!state.staffCodeToken) return;
  const { data, error } = await db.rpc('get_admin_managers_by_staff', { p_staff_code: state.staffCodeToken });
  if (!error && Array.isArray(data)) {
    state.adminManagers = data;
  }
}

async function fetchAdminSensitiveData() {
  if (!state.adminCodeToken) return;
  const [appRes, mgrRes] = await Promise.all([
    db.rpc('get_admin_applies', { p_code: state.adminCodeToken }),
    db.rpc('get_admin_managers', { p_code: state.adminCodeToken })
  ]);
  if (!appRes.error && Array.isArray(appRes.data)) state.applies = appRes.data;
  if (!mgrRes.error && Array.isArray(mgrRes.data)) state.adminManagers = mgrRes.data;
}

// =========================================================
// 5. 서버 측 관리자 / 직원 인증 (RPC)
// =========================================================
async function handleAdminAuth() {
  if (state.adminCodeToken) {
    switchWorkspaceTab('admin');
    return;
  }
  const code = prompt('총괄 관리자 보안 코드를 입력하세요:');
  if (!code || !code.trim()) return;

  const { data: isValid, error } = await db.rpc('verify_admin_code', { p_code: code.trim() });
  if (error || !isValid) {
    alert('관리자 인증에 실패했습니다. 보안 코드를 다시 확인하세요.');
    return;
  }
  state.adminCodeToken = code.trim();
  state.activeWorkspace = 'admin';
  await fetchAdminSensitiveData();
  renderAll();
}

async function handleStaffAuth() {
  if (state.currentStaff) {
    switchWorkspaceTab('staff');
    return;
  }

  const code = prompt('발급받은 본인 전용 직원 보안 코드를 입력하세요 (예: STF-XXXX-XXXX):');
  if (!code || !code.trim()) return;

  const deviceToken = getOrCreateDeviceToken();
  const { data: res, error } = await db.rpc('verify_staff_login', {
    p_code: code.trim(),
    p_device_token: deviceToken
  });

  if (error) {
    alert('서버 인증 오류가 발생했습니다: ' + error.message);
    return;
  }

  if (!res || !res.success) {
    alert(res?.reason || '직원 코드 인증에 실패했습니다.');
    return;
  }

  state.currentStaff = {
    id: res.id,
    name: res.name,
    role: res.role
  };
  state.staffCodeToken = code.trim();
  sessionStorage.setItem('vb_staff_session', JSON.stringify({
    staff: state.currentStaff,
    token: state.staffCodeToken
  }));
  state.activeWorkspace = 'staff';
  await fetchStaffAdminManagers();
  renderAll();
  showReceipt(
    '직원 보안 인증 완료 (1기기 등록됨)',
    '담당자: <strong>' + escapeHTML(res.name) + '</strong> (' + escapeHTML(res.role) + ')<br>현재 기기가 전용 근무 단말기로 등록되었습니다.'
  );
}

async function handleSecretAdminAuth() {
  if (state.secretAdminToken) return;
  const code = prompt('지하 물자 조달소 총괄 관리자 코드를 입력하세요:');
  if (!code || !code.trim()) return;

  const { data: isValid, error } = await db.rpc('verify_secret_admin_code', { p_code: code.trim() });
  if (error || !isValid) {
    alert('지하 관리자 인증에 실패했습니다.');
    return;
  }
  state.secretAdminToken = code.trim();
  await fetchSecretData();
  renderSecretAll();
}
// =========================================================
// 6. 표면 세계 렌더링 및 업무 탭 전환 제어
// =========================================================
function renderAll() {
  const isMasterAdmin = Boolean(state.adminCodeToken);
  const isStaff = Boolean(state.currentStaff);
  const isGeneralManager = isStaff && state.currentStaff.role && state.currentStaff.role.includes('지배인');
  const canAccessAdminPanel = isMasterAdmin || isGeneralManager;

  const adminBtn = document.getElementById('adminNavBtn');
  if (adminBtn) {
    adminBtn.textContent = isMasterAdmin ? '총괄 관리자 인증됨' : '관리자 설정';
    adminBtn.classList.toggle('admin-active', isMasterAdmin);
  }

  const staffBtn = document.getElementById('staffNavBtn');
  if (staffBtn) {
    if (isStaff) {
      staffBtn.textContent = '근무중: ' + state.currentStaff.name;
      staffBtn.classList.add('merchant-active');
    } else {
      staffBtn.textContent = '직원 로그인';
      staffBtn.classList.remove('merchant-active');
    }
  }

  const wsSwitcher = document.getElementById('workspaceSwitcher');
  const wsTabStaffBtn = document.getElementById('wsTabStaffBtn');
  const wsTabAdminBtn = document.getElementById('wsTabAdminBtn');
  const wsUserLabel = document.getElementById('workspaceUserLabel');

  if (wsSwitcher) {
    const showWorkspaceBar = isStaff || isMasterAdmin;
    wsSwitcher.classList.toggle('hidden', !showWorkspaceBar);
    if (wsTabStaffBtn) wsTabStaffBtn.classList.toggle('hidden', !isStaff);
    if (wsTabAdminBtn) {
      wsTabAdminBtn.classList.toggle('hidden', !canAccessAdminPanel);
      wsTabAdminBtn.textContent = isMasterAdmin ? '🔒 총괄 관리자 패널' : '📊 지배인 정산 패널';
    }
    if (wsUserLabel) {
      if (isMasterAdmin) wsUserLabel.textContent = '접속 권한: 총괄 관리자';
      else if (isStaff) wsUserLabel.textContent = '접속 계정: ' + state.currentStaff.name + ' (' + state.currentStaff.role + ')';
    }
  }

  if (state.activeWorkspace === 'staff' && !isStaff) state.activeWorkspace = 'lobby';
  if (state.activeWorkspace === 'admin' && !canAccessAdminPanel) state.activeWorkspace = isStaff ? 'staff' : 'lobby';
  switchWorkspaceTab(state.activeWorkspace);

  const mainTitle = document.getElementById('adminPanelMainTitle');
  const subTitle = document.getElementById('adminPanelSubTitle');
  const logoutBtn = document.getElementById('logoutAdminBtn');
  const masterItemsCard = document.getElementById('adminMasterItemsCard');
  const masterManagersCard = document.getElementById('adminMasterManagersCard');

  if (mainTitle) {
    mainTitle.textContent = isMasterAdmin
      ? '🔒 [총괄 관리자 전용] 반타블랙 스토어 총괄 관리 패널'
      : '📊 [총괄 지배인 전용] 반타블랙 스토어 실시간 정산 및 급여 조회';
  }
  if (subTitle) {
    subTitle.textContent = isMasterAdmin
      ? '서버 인증 완료 — 전체 시세, 직영 담당자 인사 및 실시간 거래 내역을 통제합니다.'
      : '지배인 권한 인증됨 (' + escapeHTML(state.currentStaff.name) + ') — 전체 매출, 매입, 순수익 및 담당자별 실적 정산만 조회 가능합니다.';
  }
  if (logoutBtn) logoutBtn.classList.toggle('hidden', !isMasterAdmin);
  if (masterItemsCard) masterItemsCard.classList.toggle('hidden', !isMasterAdmin);
  if (masterManagersCard) masterManagersCard.classList.toggle('hidden', !isMasterAdmin);

  const clearOrdersBtn = document.getElementById('clearOrdersBtn');
  const clearCompletedBtn = document.getElementById('clearCompletedOrdersBtn');
  if (clearOrdersBtn) clearOrdersBtn.classList.toggle('hidden', !isMasterAdmin);
  if (clearCompletedBtn) clearCompletedBtn.classList.toggle('hidden', !isMasterAdmin);

  renderPublicManagers();
  renderStaffWorkPanel();
  renderPublicItems();
  renderOrders();
  renderCompletedOrders();

  if (isMasterAdmin) {
    renderAdminItems();
    renderAdminManagers();
  }
  if (canAccessAdminPanel) {
    renderAdminSettlementStats();
  }
}

function renderPublicManagers() {
  const widgetList = document.getElementById('publicManagerWidgetList');
  if (!widgetList) return;

  const sortedManagers = [...state.managers].sort((a, b) => {
    const aWorking = a.status === '근무중' ? 1 : 0;
    const bWorking = b.status === '근무중' ? 1 : 0;
    return bWorking - aWorking;
  });

  const workingCount = sortedManagers.filter(m => m.status === '근무중').length;
  const openBadge = document.getElementById('storeOpenStatusBadge');
  if (openBadge) {
    if (workingCount > 0) {
      openBadge.innerHTML = '🟢 현재 영업중 · 근무 직원 <strong>' + workingCount + '명</strong>';
      openBadge.style.background = '#ecfdf5';
      openBadge.style.color = '#059669';
      openBadge.style.borderColor = '#a7f3d0';
    } else {
      openBadge.innerHTML = '🟡 예약 접수중 · 담당자 부재 (신청 시 순차 연락)';
      openBadge.style.background = '#fffbeb';
      openBadge.style.color = '#b45309';
      openBadge.style.borderColor = '#fde68a';
    }
  }

  if (sortedManagers.length === 0) {
    widgetList.innerHTML = '<div style="text-align:center; color:#64748b; font-size:12px; padding:12px 0;">현재 등록된 공식 담당자가 없습니다.</div>';
    return;
  }

  widgetList.innerHTML = sortedManagers.map(m => {
    const isWorking = m.status === '근무중';
    const badgeColor = isWorking
      ? 'background:#dcfce7; color:#166534;'
      : 'background:#f1f5f9; color:#64748b;';
    const dot = isWorking ? '🟢' : '⚪';
    const cleanPhone = String(m.phone || '').replace(/'/g, '');
    const cleanName = String(m.name || '').replace(/'/g, '');
    return '<div class="manager-widget-item" style="' + (isWorking ? 'border-color:#86efac; background:#f0fdf4;' : '') + '">' +
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">' +
        '<strong style="font-size:13px; color:#0f172a;">' + escapeHTML(m.name) + '</strong>' +
        '<span class="badge" style="font-size:11px; padding:2px 7px; ' + badgeColor + '">' + dot + ' ' + escapeHTML(m.status) + '</span>' +
      '</div>' +
      '<div style="font-size:11px; color:#b48a3e; font-weight:700; margin-bottom:3px;">' + escapeHTML(m.role) + '</div>' +
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px;">' +
        '<span style="font-size:12px; color:#334155; font-weight:600;">📞 ' + escapeHTML(m.phone) + '</span>' +
        '<button type="button" class="btn btn-gray btn-sm" style="padding:2px 7px; font-size:11px;" onclick="copyManagerPhone(\'' + cleanPhone + '\', \'' + cleanName + '\')">복사</button>' +
      '</div>' +
    '</div>';
  }).join('');
}
function copyManagerPhone(phone, name) {
  if (!phone) return;
  navigator.clipboard.writeText(phone).then(() => {
    showToastAlert('연락처 복사 완료', '<strong>' + escapeHTML(name) + '</strong> 담당자 연락처 (' + escapeHTML(phone) + ')가 복사되었습니다.');
  }).catch(() => {
    alert(name + ' 담당자 연락처: ' + phone);
  });
}

function renderStaffWorkPanel() {
  const panel = document.getElementById('staffWorkPanel');
  if (!panel) return;
  if (!state.currentStaff) {
    panel.classList.add('hidden');
    return;
  }

  const me = state.managers.find(m => m.id === state.currentStaff.id) || state.currentStaff;
  const currentStatus = me.status || '근무중';
  const isWorking = currentStatus === '근무중';

  document.getElementById('staffPanelInfo').innerHTML =
    '담당자: <strong>' + escapeHTML(me.name) + '</strong> (' + escapeHTML(me.role) + ') · 연락처: ' + escapeHTML(me.phone || '-');

  const statusBadge = document.getElementById('staffPanelStatusBadge');
  statusBadge.className = 'badge ' + (isWorking ? 'badge-approved' : 'badge-rejected');
  statusBadge.textContent = isWorking ? '🟢 근무중 (거래 대응 가능)' : '🔴 퇴근 / 부재중';

  const toggleBtn = document.getElementById('staffToggleWorkBtn');
  toggleBtn.textContent = isWorking ? '퇴근(부재중)으로 전환' : '출근(근무중)으로 전환';
  toggleBtn.className = 'btn btn-sm ' + (isWorking ? 'btn-red' : 'btn-green');

  const tbody = document.getElementById('staffItemStockTableBody');
  if (tbody) {
    tbody.innerHTML = state.items.map(item => {
      return '<tr>' +
        '<td><span class="badge badge-floor">' + escapeHTML(item.floor) + '</span></td>' +
        '<td><strong>' + escapeHTML(item.name) + '</strong></td>' +
        '<td style="color:#64748b; font-size:13px;">' + escapeHTML(item.description || '') + '</td>' +
        '<td><input type="number" class="inline-input" min="0" value="' + Number(item.stock) + '" onchange="updateStaffItemStock(' + item.id + ', this.value)" /> 개</td>' +
      '</tr>';
    }).join('');
  }

  renderStaffDepositSettlement();
}

function renderPublicItems() {
  const floorGuideSection = document.getElementById('floorGuideSection');
  const itemListCard = document.getElementById('itemListCard');
  const noticeBoardSection = document.getElementById('noticeBoardSection');
  const titleEl = document.getElementById('itemSectionTitle');

  const count1F = state.items.filter(i => i.floor === '1F 원자재관').length;
  const count2F = state.items.filter(i => i.floor === '2F 정밀부품관').length;
  const count3F = state.items.filter(i => i.floor === '3F 명품관').length;
  const el1 = document.getElementById('count-1F');
  const el2 = document.getElementById('count-2F');
  const el3 = document.getElementById('count-3F');
  if (el1) el1.textContent = '취급 품목 ' + count1F + '종';
  if (el2) el2.textContent = '취급 품목 ' + count2F + '종';
  if (el3) el3.textContent = '취급 품목 ' + count3F + '종';

  document.querySelectorAll('.floor-guide-card').forEach(card => {
    card.classList.toggle('active', card.dataset.floor === state.currentFloor);
  });

  if (state.currentFloor === 'NOTICE' || state.currentFloor === 'RECRUIT') {
    if (floorGuideSection) floorGuideSection.classList.add('hidden');
    if (itemListCard) itemListCard.classList.add('hidden');
    if (noticeBoardSection) {
      noticeBoardSection.classList.remove('hidden');
      const isRecruit = state.currentFloor === 'RECRUIT';
      document.getElementById('noticeBoardTitle').textContent = isRecruit ? '🤝 반타블랙 스토어 모집공고' : '📢 반타블랙 공지사항';
      document.getElementById('noticeBoardSub').textContent = isRecruit
        ? '반타블랙 백화점과 함께할 직영 담당자 및 파트너 모집 안내입니다.'
        : '스토어 주요 안내 및 시세·운영 공지를 확인하세요.';
      const writeBtn = document.getElementById('openWriteNoticeBtn');
      if (writeBtn) {
        writeBtn.classList.toggle('hidden', !canWriteStoreNotice());
      }
      loadStoreNotices();
    }
    return;
  }

  if (noticeBoardSection) noticeBoardSection.classList.add('hidden');
  if (floorGuideSection) floorGuideSection.classList.remove('hidden');

  if (state.currentFloor === 'ALL') {
    if (itemListCard) itemListCard.classList.add('hidden');
    return;
  }

  if (itemListCard) itemListCard.classList.remove('hidden');

  const searchKeyword = (document.getElementById('itemSearchInput')?.value || '').trim().toLowerCase();
  let filtered = [];

  if (state.currentFloor === 'SEARCH') {
    if (titleEl) titleEl.textContent = '🔍 전체 층 통합 검색 결과: "' + (document.getElementById('itemSearchInput')?.value || '').trim() + '"';
    filtered = state.items.filter(i => {
      const nameMatch = (i.name || '').toLowerCase().includes(searchKeyword);
      const descMatch = (i.description || '').toLowerCase().includes(searchKeyword);
      const shopMatch = (i.shop || '').toLowerCase().includes(searchKeyword);
      return nameMatch || descMatch || shopMatch;
    });
  } else {
    if (titleEl) titleEl.textContent = '🏛️ ' + state.currentFloor + ' 취급 품목 및 오늘의 시세';
    filtered = state.items.filter(i => {
      const floorMatch = i.floor === state.currentFloor;
      if (!searchKeyword) return floorMatch;
      const nameMatch = (i.name || '').toLowerCase().includes(searchKeyword);
      const descMatch = (i.description || '').toLowerCase().includes(searchKeyword);
      return floorMatch && (nameMatch || descMatch);
    });
  }

  const tbody = document.getElementById('publicItemTableBody');
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color:#64748b; padding:32px;">해당 조건에 맞는 취급 품목이 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(item => {
    const shopBadge = item.shop === '스토어 직영'
      ? '<span class="badge badge-direct">스토어 직영</span>'
      : '<span class="badge badge-shop">' + escapeHTML(item.shop) + '</span>';
    const isSoldOut = Number(item.stock) <= 0;
    const stockText = isSoldOut
      ? '<span style="color:#dc2626; font-weight:700;">매진 (매입만 가능)</span>'
      : '<span style="color:#16a34a; font-weight:700;">' + Number(item.stock).toLocaleString() + '개</span>';

    return '<tr>' +
      '<td><span class="badge badge-floor">' + escapeHTML(item.floor) + '</span></td>' +
      '<td>' + shopBadge + '</td>' +
      '<td><strong>' + escapeHTML(item.name) + '</strong></td>' +
      '<td style="color:#64748b; font-size:13px;">' + escapeHTML(item.description || '') + '</td>' +
      '<td style="color:#2563eb; font-weight:700;">' + Number(item.buy_price).toLocaleString() + '원</td>' +
      '<td style="color:#059669; font-weight:700;">' + Number(item.sell_price).toLocaleString() + '원</td>' +
      '<td>' + stockText + '</td>' +
      '<td>' +
        '<div style="display:flex; gap:5px; flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-gold btn-sm" onclick="addToCart(' + item.id + ')">🛒 담기</button>' +
          '<button type="button" class="btn btn-dark btn-sm" onclick="openOrderModal(' + item.id + ')">예약</button>' +
        '</div>' +
      '</td>' +
    '</tr>';
  }).join('');
}

// =========================================================
// 6-1. 장바구니 일괄 예약 기능
// =========================================================
function saveCartStorage() {
  try {
    localStorage.setItem('vb_store_cart_v1', JSON.stringify(state.cart));
  } catch (e) {}
  updateCartBadge();
}

function updateCartBadge() {
  const badge = document.getElementById('cartBadgeCount');
  if (badge) {
    badge.textContent = String(state.cart.length);
  }
}

function addToCart(itemId) {
  const item = state.items.find(i => i.id === itemId);
  if (!item) return;

  const defaultType = Number(item.stock) > 0 ? '구매 신청' : '판매 신청';
  const existing = state.cart.find(c => c.itemId === itemId && c.type === defaultType);
  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({
      itemId: item.id,
      type: defaultType,
      qty: 1
    });
  }
  saveCartStorage();
  showToastAlert(
    '장바구니 담기 완료',
    '<strong>' + escapeHTML(item.name) + '</strong> 품목이 장바구니에 추가되었습니다. (현재 ' + state.cart.length + '종)'
  );
}

function openCartModal() {
  renderCartModal();
  document.getElementById('cartModal').classList.add('show');
}

function clearCartItems() {
  if (state.cart.length === 0) return;
  if (!confirm('장바구니에 담긴 품목을 모두 비우시겠습니까?')) return;
  state.cart = [];
  saveCartStorage();
  renderCartModal();
}

function removeCartItem(index) {
  state.cart.splice(index, 1);
  saveCartStorage();
  renderCartModal();
}

function changeCartItemType(index, newType) {
  if (!state.cart[index]) return;
  state.cart[index].type = newType;
  saveCartStorage();
  renderCartModal();
}

function changeCartItemQty(index, newQty) {
  if (!state.cart[index]) return;
  const parsed = Math.max(1, parseInt(newQty, 10) || 1);
  state.cart[index].qty = parsed;
  saveCartStorage();
  renderCartModal();
}

function renderCartModal() {
  const listEl = document.getElementById('cartItemsList');
  const buyTotalEl = document.getElementById('cartBuyTotal');
  const sellTotalEl = document.getElementById('cartSellTotal');
  const countTextEl = document.getElementById('cartTotalCountText');
  if (!listEl) return;

  if (state.cart.length === 0) {
    listEl.innerHTML = '<div style="text-align:center; color:#64748b; padding:24px 0;">장바구니에 담긴 품목이 없습니다.<br><span style="font-size:12px;">시세표에서 [🛒 담기] 버튼을 눌러 여러 품목을 추가해 보세요.</span></div>';
    if (buyTotalEl) buyTotalEl.textContent = '0원';
    if (sellTotalEl) sellTotalEl.textContent = '0원';
    if (countTextEl) countTextEl.textContent = '0종 (총 0개)';
    return;
  }

  let buySum = 0;
  let sellSum = 0;
  let totalQty = 0;

  listEl.innerHTML = state.cart.map((entry, idx) => {
    const item = state.items.find(i => i.id === entry.itemId);
    if (!item) return '';
    const isBuy = entry.type === '구매 신청';
    const unitPrice = isBuy ? Number(item.sell_price) : Number(item.buy_price);
    const subTotal = unitPrice * entry.qty;

    if (isBuy) buySum += subTotal;
    else sellSum += subTotal;
    totalQty += entry.qty;
    return '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#fff; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px; margin-bottom:8px;">' +
      '<div style="flex:1; min-width:140px;">' +
        '<div style="font-weight:800; font-size:13.5px; color:#0f172a;">' + escapeHTML(item.name) + '</div>' +
        '<div style="font-size:11.5px; color:#64748b;">[' + escapeHTML(item.shop) + '] 단가 ' + unitPrice.toLocaleString() + '원</div>' +
      '</div>' +
      '<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">' +
        '<select style="padding:4px 6px; font-size:12px;" onchange="changeCartItemType(' + idx + ', this.value)">' +
          '<option value="구매 신청"' + (isBuy ? ' selected' : '') + '>🛒 구매</option>' +
          '<option value="판매 신청"' + (!isBuy ? ' selected' : '') + '>📦 판매</option>' +
        '</select>' +
        '<input type="number" min="1" value="' + entry.qty + '" style="width:62px; padding:4px 6px; font-size:12px; text-align:right;" onchange="changeCartItemQty(' + idx + ', this.value)" />개' +
        '<strong style="font-size:13px; color:#0f172a; min-width:75px; text-align:right;">' + subTotal.toLocaleString() + '원</strong>' +
        '<button type="button" class="btn btn-red btn-sm" style="padding:4px 8px;" onclick="removeCartItem(' + idx + ')">✕</button>' +
      '</div>' +
    '</div>';
  }).join('');

  if (buyTotalEl) buyTotalEl.textContent = buySum.toLocaleString() + '원';
  if (sellTotalEl) sellTotalEl.textContent = sellSum.toLocaleString() + '원';
  if (countTextEl) countTextEl.textContent = state.cart.length + '종 (총 ' + totalQty.toLocaleString() + '개)';
}

async function confirmCartSubmit() {
  if (state.cart.length === 0) {
    alert('장바구니에 담긴 품목이 없습니다.');
    return;
  }
  const name = document.getElementById('cartBuyerName').value.trim();
  const contact = document.getElementById('cartBuyerContact').value.trim();
  if (!name || !contact) {
    alert('신청자 닉네임과 연락처를 모두 입력해 주세요.');
    return;
  }

  const rowsToInsert = [];
  const summaryLines = [];

  for (const entry of state.cart) {
    const item = state.items.find(i => i.id === entry.itemId);
    if (!item) continue;
    if (entry.type === '구매 신청' && entry.qty > Number(item.stock)) {
      alert('[' + item.name + '] 품목의 현재 재고(' + item.stock + '개)보다 많은 수량을 구매 신청할 수 없습니다.');
      return;
    }
    const orderCode = 'TR-' + Math.floor(1000 + Math.random() * 9000);
    rowsToInsert.push({
      order_code: orderCode,
      shop: item.shop,
      type: entry.type,
      item_id: item.id,
      item_name: item.name,
      qty: entry.qty,
      buyer: name + ' (' + contact + ')',
      status: '승인 대기',
      assigned_manager: '미배정'
    });
    summaryLines.push('• [' + entry.type + '] ' + escapeHTML(item.name) + ' ' + entry.qty + '개 (' + orderCode + ')');
  }

  if (rowsToInsert.length === 0) return;

  const { error } = await db.from('orders').insert(rowsToInsert);
  if (error) {
    alert('일괄 거래 예약 접수 실패: ' + error.message);
    return;
  }

  state.cart = [];
  saveCartStorage();
  closeModal('cartModal');
  await fetchSurfaceData();

  showReceipt(
    '장바구니 일괄 거래 예약 접수 완료 (' + rowsToInsert.length + '건)',
    '신청자: <strong>' + escapeHTML(name) + '</strong> (' + escapeHTML(contact) + ')<br>' +
    '<div style="margin:8px 0; line-height:1.6;">' + summaryLines.join('<br>') + '</div>' +
    '* 조직 디스코드 및 근무 담당자에게 실시간 알림이 전송되었습니다.'
  );
}
// =========================================================
// 7. 실시간 거래 현황 & 거래완료 현황 렌더링
// =========================================================
function getOrderTotalText(ord) {
  const matchedItem = state.items.find(i => i.id === ord.item_id || i.name === ord.item_name);
  if (!matchedItem) return '-';
  const unitPrice = ord.type === '구매 신청' ? Number(matchedItem.sell_price) : Number(matchedItem.buy_price);
  const total = unitPrice * Number(ord.qty || 0);
  const color = ord.type === '구매 신청' ? '#059669' : '#2563eb';
  return '<strong style="color:' + color + ';">' + total.toLocaleString() + '원</strong>';
}

function renderOrders() {
  const tbody = document.getElementById('orderTableBody');
  const activeOrders = state.orders.filter(o => o.status !== '거래완료');

  if (activeOrders.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#64748b; padding:24px;">현재 진행 중인 거래 신청 내역이 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = activeOrders.map(ord => {
    let statusBadge = '<span class="badge badge-wait">승인 대기</span>';
    if (ord.status === '거래승인') statusBadge = '<span class="badge badge-approved">거래승인</span>';
    if (ord.status === '반려됨') statusBadge = '<span class="badge badge-rejected">반려됨</span>';

    const typeColor = ord.type === '구매 신청' ? '#059669' : '#2563eb';
    const isDirectShop = ord.shop === '스토어 직영';
    const isMyShop = state.currentMerchant && state.currentMerchant.shop_name === ord.shop;
    const isStaff = Boolean(state.currentStaff);
    const canManage = Boolean(state.adminCodeToken) || (isDirectShop && isStaff) || (!isDirectShop && isMyShop);

    let actionHTML = '<span style="color:#94a3b8; font-size:12px;">권한 필요</span>';
    if (canManage) {
      if (ord.status === '승인 대기') {
        const approveAction = isDirectShop
          ? 'openAssignManagerModal(' + ord.id + ')'
          : 'withLock(this, () => updateOrderStatus(' + ord.id + ', \'거래승인\'))';
        actionHTML = '<div style="display:flex; gap:4px; flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-green btn-sm" onclick="' + approveAction + '">승인</button>' +
          '<button type="button" class="btn btn-red btn-sm" onclick="withLock(this, () => updateOrderStatus(' + ord.id + ', \'반려됨\'))">반려</button>' +
        '</div>';
      } else if (ord.status === '거래승인') {
        actionHTML = '<button type="button" class="btn btn-blue btn-sm" onclick="withLock(this, () => completeOrderAndStock(' + ord.id + '))">정산/완료</button>';
      } else {
        actionHTML = '<span style="color:#94a3b8; font-size:12px;">처리종료</span>';
      }
    }

    const mgrDisplay = (!ord.assigned_manager || ord.assigned_manager === '미배정')
      ? '<span style="color:#94a3b8; font-size:12px;">미배정</span>'
      : '<strong style="color:#0f172a; font-size:13px;">👔 ' + escapeHTML(ord.assigned_manager) + '</strong>';

    return '<tr>' +
      '<td><strong>' + escapeHTML(ord.order_code) + '</strong></td>' +
      '<td>' + escapeHTML(ord.shop) + '</td>' +
      '<td><strong style="color:' + typeColor + ';">' + escapeHTML(ord.type) + '</strong></td>' +
      '<td>' + escapeHTML(ord.item_name) + ' (' + Number(ord.qty) + '개)</td>' +
      '<td>' + getOrderTotalText(ord) + '</td>' +
      '<td>' + escapeHTML(ord.buyer) + '</td>' +
      '<td>' + mgrDisplay + '</td>' +
      '<td>' + statusBadge + '</td>' +
      '<td>' + actionHTML + '</td>' +
    '</tr>';
  }).join('');
}

function renderCompletedOrders() {
  const tbody = document.getElementById('completedOrderTableBody');
  if (!tbody) return;
  const completedOrders = state.orders.filter(o => o.status === '거래완료');

  if (completedOrders.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color:#64748b; padding:24px;">아직 거래완료된 내역이 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = completedOrders.map(ord => {
    const typeColor = ord.type === '구매 신청' ? '#059669' : '#2563eb';
    const mgrDisplay = (!ord.assigned_manager || ord.assigned_manager === '미배정')
      ? '<span style="color:#94a3b8; font-size:12px;">미배정</span>'
      : '<strong style="color:#0f172a; font-size:13px;">👔 ' + escapeHTML(ord.assigned_manager) + '</strong>';

    return '<tr>' +
      '<td><strong>' + escapeHTML(ord.order_code) + '</strong></td>' +
      '<td>' + escapeHTML(ord.shop) + '</td>' +
      '<td><strong style="color:' + typeColor + ';">' + escapeHTML(ord.type) + '</strong></td>' +
      '<td>' + escapeHTML(ord.item_name) + ' (' + Number(ord.qty) + '개)</td>' +
      '<td>' + getOrderTotalText(ord) + '</td>' +
      '<td>' + escapeHTML(ord.buyer) + '</td>' +
      '<td>' + mgrDisplay + '</td>' +
      '<td><span class="badge badge-done">거래완료</span></td>' +
    '</tr>';
  }).join('');
}
// =========================================================
// 8. 회사 계좌 입금 정산 & 관리자 실적/급여 자동 계산
// =========================================================
function getCompanyDepositRate() {
  const saved = localStorage.getItem('vb_company_deposit_rate');
  const rate = saved !== null ? parseFloat(saved) : 90;
  return isNaN(rate) ? 90 : Math.min(100, Math.max(0, rate));
}

function handleCompanyDepositRateChange(val) {
  const rate = Math.min(100, Math.max(0, parseFloat(val) || 0));
  localStorage.setItem('vb_company_deposit_rate', String(rate));
  const staffInput = document.getElementById('staffCompanyDepositRateInput');
  const adminInput = document.getElementById('adminCompanyDepositRateInput');
  if (staffInput) staffInput.value = rate;
  if (adminInput) adminInput.value = rate;
  renderStaffDepositSettlement();
  renderAdminDepositSummary();
}

function switchStaffTerminalTab(tab) {
  const stockContent = document.getElementById('staffStockTabContent');
  const settleContent = document.getElementById('staffSettlementTabContent');
  const stockBtn = document.getElementById('staffTabStockBtn');
  const settleBtn = document.getElementById('staffTabSettlementBtn');
  if (!stockContent || !settleContent) return;

  if (tab === 'settlement') {
    stockContent.classList.add('hidden');
    settleContent.classList.remove('hidden');
    if (stockBtn) stockBtn.className = 'btn btn-gray btn-sm';
    if (settleBtn) settleBtn.className = 'btn btn-dark btn-sm';
    renderStaffDepositSettlement();
  } else {
    settleContent.classList.add('hidden');
    stockContent.classList.remove('hidden');
    if (stockBtn) stockBtn.className = 'btn btn-dark btn-sm';
    if (settleBtn) settleBtn.className = 'btn btn-gray btn-sm';
  }
}

function getCompletedSalesWithDeposit(staffNameFilter = 'ALL') {
  const rate = getCompanyDepositRate();
  const completedSales = state.orders.filter(o => o.status === '거래완료' && o.type === '구매 신청');

  return completedSales
    .filter(o => {
      if (staffNameFilter === 'ALL') return true;
      const mgr = (o.assigned_manager && o.assigned_manager !== '미배정') ? o.assigned_manager : '미지정/관리자';
      return mgr === staffNameFilter;
    })
    .map(ord => {
      const matchedItem = state.items.find(i => i.id === ord.item_id || i.name === ord.item_name);
      const unitPrice = matchedItem ? Number(matchedItem.sell_price) : 0;
      const total = unitPrice * Number(ord.qty || 0);
      const depositAmt = Math.round(total * (rate / 100));
      const keepAmt = total - depositAmt;
      return { ord, total, depositAmt, keepAmt };
    });
}

function renderStaffDepositSettlement() {
  if (!state.currentStaff) return;
  const rate = getCompanyDepositRate();
  const keepRate = Math.max(0, 100 - rate);

  const rateInput = document.getElementById('staffCompanyDepositRateInput');
  if (rateInput) rateInput.value = rate;

  const hintEl = document.getElementById('staffDepositRateHint');
  if (hintEl) {
    hintEl.textContent = '현재 적용 기준: 판매 완료 금액의 ' + rate + '% 회사 계좌 입금 / ' + keepRate + '% 본인 수수료 보유';
  }

  const rows = getCompletedSalesWithDeposit(state.currentStaff.name);
  const totalSales = rows.reduce((acc, r) => acc + r.total, 0);
  const totalDeposit = rows.reduce((acc, r) => acc + r.depositAmt, 0);
  const totalKeep = rows.reduce((acc, r) => acc + r.keepAmt, 0);

  const elSales = document.getElementById('staffMyTotalSales');
  const elCount = document.getElementById('staffMySalesCount');
  const elDepLabel = document.getElementById('staffCompanyDepositLabel');
  const elDepAmt = document.getElementById('staffCompanyDepositAmount');
  const elKeepLabel = document.getElementById('staffMyKeepLabel');
  const elKeepAmt = document.getElementById('staffMyKeepAmount');

  if (elSales) elSales.textContent = totalSales.toLocaleString() + '원';
  if (elCount) elCount.textContent = '완료 ' + rows.length + '건';
  if (elDepLabel) elDepLabel.textContent = '회사 계좌 입금액 (' + rate + '%)';
  if (elDepAmt) elDepAmt.textContent = totalDeposit.toLocaleString() + '원';
  if (elKeepLabel) elKeepLabel.textContent = '본인 수령분 (' + keepRate + '%)';
  if (elKeepAmt) elKeepAmt.textContent = totalKeep.toLocaleString() + '원';
  const tbody = document.getElementById('staffMyCompletedSalesBody');
  if (!tbody) return;
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:24px;">본인 담당으로 거래완료된 판매 내역이 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(r => {
    return '<tr>' +
      '<td><strong>' + escapeHTML(r.ord.order_code) + '</strong></td>' +
      '<td>' + escapeHTML(r.ord.item_name) + ' (' + Number(r.ord.qty) + '개)</td>' +
      '<td>' + escapeHTML(r.ord.buyer) + '</td>' +
      '<td>' + r.total.toLocaleString() + '원</td>' +
      '<td><strong style="color:#1d4ed8;">' + r.depositAmt.toLocaleString() + '원</strong></td>' +
      '<td><span class="badge badge-done">거래완료</span></td>' +
    '</tr>';
  }).join('');
}

function copyStaffDepositReport() {
  if (!state.currentStaff) return;
  const rate = getCompanyDepositRate();
  const rows = getCompletedSalesWithDeposit(state.currentStaff.name);
  const totalSales = rows.reduce((acc, r) => acc + r.total, 0);
  const totalDeposit = rows.reduce((acc, r) => acc + r.depositAmt, 0);
  const totalKeep = rows.reduce((acc, r) => acc + r.keepAmt, 0);

  const text = '[반타블랙 스토어 회사 계좌 입금 정산]\n' +
    '• 담당자: ' + state.currentStaff.name + ' (' + state.currentStaff.role + ')\n' +
    '• 판매 완료 건수: ' + rows.length + '건\n' +
    '• 총 판매 금액: ' + totalSales.toLocaleString() + '원\n' +
    '• 회사 계좌 입금액 (' + rate + '%): ' + totalDeposit.toLocaleString() + '원\n' +
    '• 본인 수수료 보유분 (' + (100 - rate) + '%): ' + totalKeep.toLocaleString() + '원';

  navigator.clipboard.writeText(text).then(() => {
    showToastAlert('입금 정산 복사 완료', '디스코드나 보고 채널에 바로 붙여넣기(`Ctrl+V`) 하실 수 있습니다.');
  }).catch(() => {
    alert(text);
  });
}

function renderAdminDepositSummary() {
  const rate = getCompanyDepositRate();
  const keepRate = Math.max(0, 100 - rate);

  const rateInput = document.getElementById('adminCompanyDepositRateInput');
  if (rateInput) rateInput.value = rate;

  const filterSelect = document.getElementById('adminDepositStaffFilter');
  const selectedStaff = filterSelect ? filterSelect.value : 'ALL';

  if (filterSelect) {
    const currentVal = filterSelect.value;
    const names = new Set();
    state.managers.forEach(m => { if (m.name) names.add(m.name); });
    state.orders.filter(o => o.status === '거래완료' && o.type === '구매 신청').forEach(o => {
      names.add((o.assigned_manager && o.assigned_manager !== '미배정') ? o.assigned_manager : '미지정/관리자');
    });

    let optionsHTML = '<option value="ALL">전체 담당자 합산</option>';
    names.forEach(name => {
      optionsHTML += '<option value="' + escapeHTML(name) + '"' + (currentVal === name ? ' selected' : '') + '>' + escapeHTML(name) + '</option>';
    });
    filterSelect.innerHTML = optionsHTML;
  }

  const rows = getCompletedSalesWithDeposit(selectedStaff);
  const totalSales = rows.reduce((acc, r) => acc + r.total, 0);
  const totalDeposit = rows.reduce((acc, r) => acc + r.depositAmt, 0);
  const totalKeep = rows.reduce((acc, r) => acc + r.keepAmt, 0);

  const elSales = document.getElementById('adminDepTotalSales');
  const elCount = document.getElementById('adminDepSalesCount');
  const elCompLabel = document.getElementById('adminDepCompanyLabel');
  const elCompAmt = document.getElementById('adminDepCompanyAmount');
  const elKeepLabel = document.getElementById('adminDepKeepLabel');
  const elKeepAmt = document.getElementById('adminDepKeepAmount');

  if (elSales) elSales.textContent = totalSales.toLocaleString() + '원';
  if (elCount) elCount.textContent = '완료 ' + rows.length + '건';
  if (elCompLabel) elCompLabel.textContent = '회사 계좌 입금액 (' + rate + '%)';
  if (elCompAmt) elCompAmt.textContent = totalDeposit.toLocaleString() + '원';
  if (elKeepLabel) elKeepLabel.textContent = '직원 수수료 보유분 (' + keepRate + '%)';
  if (elKeepAmt) elKeepAmt.textContent = totalKeep.toLocaleString() + '원';
}
function copyAdminDepositReport() {
  const rate = getCompanyDepositRate();
  const filterSelect = document.getElementById('adminDepositStaffFilter');
  const selectedStaff = filterSelect ? filterSelect.value : 'ALL';
  const targetLabel = selectedStaff === 'ALL' ? '전체 담당자 합산' : selectedStaff;

  const rows = getCompletedSalesWithDeposit(selectedStaff);
  const totalSales = rows.reduce((acc, r) => acc + r.total, 0);
  const totalDeposit = rows.reduce((acc, r) => acc + r.depositAmt, 0);
  const totalKeep = rows.reduce((acc, r) => acc + r.keepAmt, 0);

  const text = '[반타블랙 스토어 관리자 입금 정산 보고]\n' +
    '• 정산 대상: ' + targetLabel + '\n' +
    '• 판매 완료 건수: ' + rows.length + '건\n' +
    '• 총 판매 완료액: ' + totalSales.toLocaleString() + '원\n' +
    '• 회사 계좌 입금액 (' + rate + '%): ' + totalDeposit.toLocaleString() + '원\n' +
    '• 직원 수수료 보유분 (' + (100 - rate) + '%): ' + totalKeep.toLocaleString() + '원';

  navigator.clipboard.writeText(text).then(() => {
    showToastAlert('관리자 정산 복사 완료', '정산 요약 내역이 클립보드에 복사되었습니다.');
  }).catch(() => {
    alert(text);
  });
}

function renderAdminSettlementStats() {
  const tbody = document.getElementById('adminStaffStatsBody');
  if (!tbody) return;

  const completedOrders = state.orders.filter(o => o.status === '거래완료');

  let totalSales = 0;
  let salesCount = 0;
  let totalPurchases = 0;
  let purchaseCount = 0;

  const staffMap = {};

  completedOrders.forEach(ord => {
    const matchedItem = state.items.find(i => i.id === ord.item_id || i.name === ord.item_name);
    const unitPrice = matchedItem
      ? (ord.type === '구매 신청' ? Number(matchedItem.sell_price) : Number(matchedItem.buy_price))
      : 0;
    const amount = unitPrice * Number(ord.qty || 0);

    if (ord.type === '구매 신청') {
      totalSales += amount;
      salesCount++;
    } else {
      totalPurchases += amount;
      purchaseCount++;
    }

    const mgrName = (ord.assigned_manager && ord.assigned_manager !== '미배정')
      ? ord.assigned_manager
      : '미지정/관리자';

    if (!staffMap[mgrName]) {
      staffMap[mgrName] = { name: mgrName, count: 0, sales: 0, purchases: 0, total: 0 };
    }
    staffMap[mgrName].count++;
    if (ord.type === '구매 신청') {
      staffMap[mgrName].sales += amount;
    } else {
      staffMap[mgrName].purchases += amount;
    }
    staffMap[mgrName].total += amount;
  });

  const netProfit = totalSales - totalPurchases;

  const elSales = document.getElementById('statTotalSales');
  const elSalesCnt = document.getElementById('statSalesCount');
  const elPurch = document.getElementById('statTotalPurchases');
  const elPurchCnt = document.getElementById('statPurchaseCount');
  const elProfit = document.getElementById('statNetProfit');
  const elTotCnt = document.getElementById('statTotalCount');

  if (elSales) elSales.textContent = totalSales.toLocaleString() + '원';
  if (elSalesCnt) elSalesCnt.textContent = '완료 ' + salesCount + '건';
  if (elPurch) elPurch.textContent = totalPurchases.toLocaleString() + '원';
  if (elPurchCnt) elPurchCnt.textContent = '완료 ' + purchaseCount + '건';
  if (elProfit) {
    elProfit.textContent = (netProfit >= 0 ? '+' : '') + netProfit.toLocaleString() + '원';
    elProfit.style.color = netProfit >= 0 ? '#1d4ed8' : '#dc2626';
  }
  if (elTotCnt) elTotCnt.textContent = '총 완료 거래 ' + completedOrders.length + '건';

  const basis = document.getElementById('incentiveBasisSelect')?.value || 'total';
  const rate = Math.max(0, parseFloat(document.getElementById('incentiveRateInput')?.value) || 0);
  const bonusPerOrder = Math.max(0, parseInt(document.getElementById('perOrderBonusInput')?.value, 10) || 0);

  const staffList = Object.values(staffMap).sort((a, b) => b.total - a.total);
  let totalPayroll = 0;

  if (staffList.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:20px;">아직 거래완료된 실적이 없습니다.</td></tr>';
  } else {
    tbody.innerHTML = staffList.map(st => {
      const targetAmount = basis === 'sales' ? st.sales : st.total;
      const pay = Math.round(targetAmount * (rate / 100)) + (st.count * bonusPerOrder);
      totalPayroll += pay;

      return '<tr>' +
        '<td><strong>👔 ' + escapeHTML(st.name) + '</strong></td>' +
        '<td>' + st.count + '건</td>' +
        '<td style="color:#15803d; font-weight:700;">' + st.sales.toLocaleString() + '원</td>' +
        '<td style="color:#dc2626; font-weight:700;">' + st.purchases.toLocaleString() + '원</td>' +
        '<td><strong>' + st.total.toLocaleString() + '원</strong></td>' +
        '<td><strong style="color:#b45309; font-size:14px;">' + pay.toLocaleString() + '원</strong></td>' +
      '</tr>';
    }).join('');
  }

  const elPayroll = document.getElementById('statTotalPayroll');
  if (elPayroll) elPayroll.textContent = totalPayroll.toLocaleString() + '원';

  renderAdminDepositSummary();
}
function renderAdminItems() {
  const tbody = document.getElementById('adminItemTableBody');
  tbody.innerHTML = state.items.map(item => {
    const shopBadge = item.shop === '스토어 직영'
      ? '<span class="badge badge-direct">스토어 직영</span>'
      : '<span class="badge badge-shop">' + escapeHTML(item.shop) + '</span>';

    return '<tr>' +
      '<td>' + shopBadge + '</td>' +
      '<td>' + escapeHTML(item.floor) + '</td>' +
      '<td><strong>' + escapeHTML(item.name) + '</strong></td>' +
      '<td style="font-size:12px; color:#64748b;">' + escapeHTML(item.description || '') + '</td>' +
      '<td><input type="number" class="inline-input" value="' + Number(item.buy_price) + '" onchange="updateItemField(' + item.id + ', \'buy_price\', this.value)" /></td>' +
      '<td><input type="number" class="inline-input" value="' + Number(item.sell_price) + '" onchange="updateItemField(' + item.id + ', \'sell_price\', this.value)" /></td>' +
      '<td><input type="number" class="inline-input" value="' + Number(item.stock) + '" onchange="updateItemField(' + item.id + ', \'stock\', this.value)" /></td>' +
      '<td><button type="button" class="btn btn-red btn-sm" onclick="withLock(this, () => deleteItem(' + item.id + '))">삭제</button></td>' +
    '</tr>';
  }).join('');
}

function renderAdminManagers() {
  const tbody = document.getElementById('adminManagerTableBody');
  if (!tbody) return;
  const list = state.adminManagers || [];
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:20px;">임명된 직영 담당자가 없습니다. 우측 상단 [+ 신규 담당자 임명]을 눌러 등록하세요.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map(m => {
    const isWorking = m.status === '근무중';
    const nextStatus = isWorking ? '부재중' : '근무중';
    const statusBtnClass = isWorking ? 'btn-green' : 'btn-gray';
    const deviceBoundText = m.bound_device_token
      ? '<span style="color:#059669; font-size:11px; font-weight:700;">🔒 1기기 등록됨</span>'
      : '<span style="color:#94a3b8; font-size:11px;">미등록 (최초 로그인 시 자동 등록)</span>';

    return '<tr>' +
      '<td style="color:#64748b; font-size:13px;">' + escapeHTML(m.appointed_date || '-') + '</td>' +
      '<td><strong style="color:#b48a3e;">' + escapeHTML(m.role) + '</strong></td>' +
      '<td><strong>' + escapeHTML(m.name) + '</strong></td>' +
      '<td>' + escapeHTML(m.phone) + '</td>' +
      '<td>' +
        '<code style="background:#f1f5f9; padding:3px 7px; border-radius:4px; font-weight:700; color:#0f172a; font-size:12px;">' + escapeHTML(m.staff_code || '-') + '</code><br>' +
        deviceBoundText +
      '</td>' +
      '<td>' +
        '<div style="display:flex; gap:4px; flex-wrap:wrap;">' +
          '<button type="button" class="btn ' + statusBtnClass + ' btn-sm" onclick="withLock(this, () => toggleManagerStatus(' + m.id + ', \'' + nextStatus + '\'))">' + escapeHTML(m.status) + '</button>' +
          '<button type="button" class="btn btn-dark btn-sm" onclick="withLock(this, () => resetManagerDevice(' + m.id + ', \'' + escapeHTML(m.name).replace(/'/g, '') + '\'))">기기 초기화</button>' +
          '<button type="button" class="btn btn-red btn-sm" onclick="withLock(this, () => removeManager(' + m.id + '))">해임</button>' +
        '</div>' +
      '</td>' +
    '</tr>';
  }).join('');
}

// =========================================================
// 9. 표면 세계 거래 및 관리자 액션 (CREATE / UPDATE / DELETE)
// =========================================================
function selectOrderType(type) {
  const hiddenInput = document.getElementById('orderType');
  const btnBuy = document.getElementById('btnOrderBuy');
  const btnSell = document.getElementById('btnOrderSell');
  if (hiddenInput) hiddenInput.value = type;

  if (btnBuy && btnSell) {
    if (type === '구매 신청') {
      btnBuy.style.border = '2px solid #16a34a';
      btnBuy.style.background = '#ecfdf5';
      btnBuy.style.color = '#065f46';

      btnSell.style.border = '1px solid #cbd5e1';
      btnSell.style.background = '#f8fafc';
      btnSell.style.color = '#64748b';
    } else {
      btnSell.style.border = '2px solid #ea580c';
      btnSell.style.background = '#fff7ed';
      btnSell.style.color = '#9a3412';

      btnBuy.style.border = '1px solid #cbd5e1';
      btnBuy.style.background = '#f8fafc';
      btnBuy.style.color = '#64748b';
    }
  }

  updateOrderTotal();
}

function updateOrderTotal() {
  if (!state.selectedOrderItem) return;
  const type = document.getElementById('orderType').value;
  const qty = parseInt(document.getElementById('orderQty').value, 10) || 0;
  const unitPrice = type === '구매 신청'
    ? Number(state.selectedOrderItem.sell_price)
    : Number(state.selectedOrderItem.buy_price);

  const total = unitPrice * Math.max(0, qty);
  const el = document.getElementById('orderTotalAmount');
  if (el) el.textContent = total.toLocaleString() + '원';
}

function openOrderModal(itemId) {
  state.selectedOrderItem = state.items.find(i => i.id === itemId);
  if (!state.selectedOrderItem) return;
  document.getElementById('orderModalItemInfo').textContent =
    '[' + state.selectedOrderItem.shop + '] ' + state.selectedOrderItem.name + ' — 매입가 ' + Number(state.selectedOrderItem.buy_price).toLocaleString() + '원 / 판매가 ' + Number(state.selectedOrderItem.sell_price).toLocaleString() + '원';
  document.getElementById('orderQty').value = 1;
  document.getElementById('orderBuyerName').value = '';
  document.getElementById('orderBuyerContact').value = '';
  selectOrderType('구매 신청');
  document.getElementById('orderModal').classList.add('show');
}
async function confirmOrderSubmit() {
  if (!state.selectedOrderItem) return;
  const type = document.getElementById('orderType').value;
  const qty = parseInt(document.getElementById('orderQty').value, 10) || 0;
  const name = document.getElementById('orderBuyerName').value.trim();
  const contact = document.getElementById('orderBuyerContact').value.trim();

  if (qty <= 0) {
    alert('수량은 1개 이상 입력해야 합니다.');
    return;
  }
  if (!name || !contact) {
    alert('신청자 닉네임과 연락처를 모두 입력해 주세요.');
    return;
  }
  if (type === '구매 신청' && qty > Number(state.selectedOrderItem.stock)) {
    alert('현재 매장 재고(' + state.selectedOrderItem.stock + '개)보다 많은 수량을 구매 신청할 수 없습니다.');
    return;
  }

  const orderCode = 'TR-' + Math.floor(1000 + Math.random() * 9000);
  const unitPrice = type === '구매 신청' ? Number(state.selectedOrderItem.sell_price) : Number(state.selectedOrderItem.buy_price);
  const totalAmount = unitPrice * qty;

  const { error } = await db.from('orders').insert([{
    order_code: orderCode,
    shop: state.selectedOrderItem.shop,
    type: type,
    item_id: state.selectedOrderItem.id,
    item_name: state.selectedOrderItem.name,
    qty: qty,
    buyer: name + ' (' + contact + ')',
    status: '승인 대기',
    assigned_manager: '미배정'
  }]);

  if (error) {
    alert('거래 예약 접수 실패: ' + error.message);
    return;
  }

  closeModal('orderModal');
  await fetchSurfaceData();
  showReceipt(
    '일반 품목 거래 예약 접수 완료 (' + orderCode + ')',
    '대상 매장: <strong>' + escapeHTML(state.selectedOrderItem.shop) + '</strong><br>' +
    '거래 품목: <strong>[' + escapeHTML(type) + '] ' + escapeHTML(state.selectedOrderItem.name) + ' ' + qty + '개</strong><br>' +
    '예상 정산액: <strong>' + totalAmount.toLocaleString() + '원</strong><br>' +
    '신청자: ' + escapeHTML(name) + ' (' + escapeHTML(contact) + ')'
  );
}

let pendingAssignOrderId = null;

function openAssignManagerModal(orderId) {
  const ord = state.orders.find(o => o.id === orderId);
  if (!ord) return;
  pendingAssignOrderId = orderId;

  document.getElementById('assignOrderInfo').innerHTML =
    '거래번호: <strong>' + escapeHTML(ord.order_code) + '</strong> | [' + escapeHTML(ord.type) + '] ' + escapeHTML(ord.item_name) + ' (' + Number(ord.qty) + '개)<br>' +
    '신청자: ' + escapeHTML(ord.buyer);

  const select = document.getElementById('assignManagerSelect');
  let optionsHTML = '';

  if (state.currentStaff) {
    optionsHTML += '<option value="' + escapeHTML(state.currentStaff.name) + '" selected>👔 ' + escapeHTML(state.currentStaff.name) + ' (' + escapeHTML(state.currentStaff.role) + ' · 본인 처리)</option>';
  }

  const workingManagers = state.managers.filter(m => m.status === '근무중');
  const otherManagers = state.managers.filter(m => m.status !== '근무중');

  workingManagers.forEach(m => {
    if (state.currentStaff && m.name === state.currentStaff.name) return;
    optionsHTML += '<option value="' + escapeHTML(m.name) + '">🟢 ' + escapeHTML(m.name) + ' (' + escapeHTML(m.role) + ' · 근무중)</option>';
  });
  otherManagers.forEach(m => {
    if (state.currentStaff && m.name === state.currentStaff.name) return;
    optionsHTML += '<option value="' + escapeHTML(m.name) + '">⚪ ' + escapeHTML(m.name) + ' (' + escapeHTML(m.role) + ' · ' + escapeHTML(m.status) + ')</option>';
  });
  optionsHTML += '<option value="총괄 관리자 직접 처리">🔒 총괄 관리자 직접 처리</option>';

  select.innerHTML = optionsHTML;
  document.getElementById('assignManagerModal').classList.add('show');
}

async function confirmAssignManager() {
  if (!pendingAssignOrderId) return;
  const selectedManager = document.getElementById('assignManagerSelect').value;

  const { data: ok, error } = await db.rpc('staff_or_admin_update_order', {
    p_order_id: pendingAssignOrderId,
    p_status: '거래승인',
    p_assigned_manager: selectedManager,
    p_admin_code: state.adminCodeToken || null,
    p_staff_code: state.staffCodeToken || null
  });

  if (error || !ok) {
    alert('담당자 배정 및 승인 실패: 권한이 없거나 서버 오류가 발생했습니다.');
    return;
  }

  pendingAssignOrderId = null;
  closeModal('assignManagerModal');
  await fetchSurfaceData();
}
async function updateOrderStatus(orderId, newStatus) {
  const { data: ok, error } = await db.rpc('staff_or_admin_update_order', {
    p_order_id: orderId,
    p_status: newStatus,
    p_assigned_manager: null,
    p_admin_code: state.adminCodeToken || null,
    p_staff_code: state.staffCodeToken || null
  });
  if (error || !ok) {
    alert('상태 변경 실패: 권한이 없거나 서버 오류가 발생했습니다.');
    return;
  }
  await fetchSurfaceData();
}

async function completeOrderAndStock(orderId) {
  const { data: res, error } = await db.rpc('staff_or_admin_complete_order', {
    p_order_id: orderId,
    p_admin_code: state.adminCodeToken || null,
    p_staff_code: state.staffCodeToken || null
  });

  if (error || !res || !res.success) {
    alert(res?.reason || '정산 및 재고 반영 처리에 실패했습니다.');
    return;
  }

  await fetchSurfaceData();
  showReceipt(
    '거래 정산 및 재고 반영 완료',
    '품목: <strong>' + escapeHTML(res.item_name) + '</strong> (' + Number(res.qty) + '개)<br>' +
    '재고 변동: ' + Number(res.old_stock) + '개 → <strong>' + Number(res.new_stock) + '개</strong>'
  );
}

async function clearAllOrders() {
  if (!state.adminCodeToken) return;
  if (!confirm('진행 중인 거래 신청 내역을 모두 비우시겠습니까? (거래완료 내역은 유지됩니다)')) return;
  const { data: ok, error } = await db.rpc('admin_clear_active_orders', { p_code: state.adminCodeToken });
  if (error || !ok) alert('내역 삭제 실패');
  else await fetchSurfaceData();
}

async function clearCompletedOrders() {
  if (!state.adminCodeToken) return;
  if (!confirm('거래완료 현황 내역을 모두 비우시겠습니까?')) return;
  const { data: ok, error } = await db.rpc('admin_clear_completed_orders', { p_code: state.adminCodeToken });
  if (error || !ok) alert('완료 내역 삭제 실패');
  else await fetchSurfaceData();
}

function openAddItemModal(targetShop) {
  state.addItemTargetShop = targetShop;
  document.getElementById('addItemOwnerLabel').textContent = '등록 대상: ' + targetShop;
  document.getElementById('addItemModal').classList.add('show');
}

async function submitNewItem() {
  const floor = document.getElementById('newItemFloor').value;
  const name = document.getElementById('newItemName').value.trim();
  const description = document.getElementById('newItemDesc').value.trim();
  const buy_price = Math.max(0, parseInt(document.getElementById('newItemBuy').value, 10) || 0);
  const sell_price = Math.max(0, parseInt(document.getElementById('newItemSell').value, 10) || 0);
  const stock = Math.max(0, parseInt(document.getElementById('newItemStock').value, 10) || 0);

  if (state.adminCodeToken) {
    const { data: ok, error } = await db.rpc('admin_add_item', {
      p_code: state.adminCodeToken,
      p_floor: floor,
      p_shop: '스토어 직영',
      p_name: name,
      p_desc: description,
      p_buy: buy_price,
      p_sell: sell_price,
      p_stock: stock
    });
    if (error || !ok) { alert('품목 등록 실패'); return; }
  }
  closeModal('addItemModal');
  await fetchSurfaceData();
}

async function updateItemField(itemId, field, value) {
  if (!state.adminCodeToken) return;
  const numVal = Math.max(0, parseInt(value, 10) || 0);
  const { data: ok, error } = await db.rpc('admin_update_item', {
    p_code: state.adminCodeToken,
    p_id: itemId,
    p_field: field,
    p_value: numVal
  });
  if (error || !ok) alert('수정 실패');
  else await fetchSurfaceData();
}

async function deleteItem(itemId) {
  if (!state.adminCodeToken) return;
  if (!confirm('이 품목을 시세표에서 삭제하시겠습니까?')) return;
  const { data: ok, error } = await db.rpc('admin_delete_item', { p_code: state.adminCodeToken, p_id: itemId });
  if (error || !ok) alert('삭제 실패');
  else await fetchSurfaceData();
}
async function addManager() {
  if (!state.adminCodeToken) return;
  const role = prompt('직책 및 담당 구역을 입력하세요 (예: 총괄 지배인, 1F 원자재관 담당):');
  if (!role || !role.trim()) return;
  const name = prompt('담당자 성함(닉네임)을 입력하세요:');
  if (!name || !name.trim()) return;
  const phone = prompt('인게임 연락처를 입력하세요 (예: 010-1234-5678):');
  if (!phone || !phone.trim()) return;

  const { data: res, error } = await db.rpc('admin_add_manager', {
    p_code: state.adminCodeToken,
    p_role: role.trim(),
    p_name: name.trim(),
    p_phone: phone.trim()
  });

  if (error || !res || !res.success) {
    alert('담당자 임명 실패: ' + (error?.message || '권한 오류'));
    return;
  }

  await fetchSurfaceData();
  showReceipt(
    '직영 담당자 임명 및 전용 코드 발급 완료',
    '담당자: <strong>' + escapeHTML(name.trim()) + '</strong> (' + escapeHTML(role.trim()) + ')<br>' +
    '전용 보안 코드: <strong style="color:#b45309; font-size:15px;">' + escapeHTML(res.staff_code) + '</strong><br>' +
    '* 위 코드를 해당 직원에게만 개인 DM으로 전달하세요.'
  );
}

async function toggleManagerStatus(id, nextStatus) {
  if (!state.adminCodeToken) return;
  const { data: ok, error } = await db.rpc('admin_toggle_manager_status', {
    p_code: state.adminCodeToken,
    p_id: id,
    p_status: nextStatus
  });
  if (error || !ok) alert('근무 상태 변경 실패');
  else await fetchSurfaceData();
}

async function resetManagerDevice(id, name) {
  if (!state.adminCodeToken) return;
  if (!confirm('[' + name + '] 담당자의 기기 등록 잠금을 초기화하시겠습니까?')) return;
  const { data: ok, error } = await db.rpc('admin_reset_manager_device', {
    p_code: state.adminCodeToken,
    p_id: id
  });
  if (error || !ok) alert('기기 초기화 실패');
  else {
    await fetchSurfaceData();
    alert('[' + name + '] 담당자의 기기 잠금이 초기화되었습니다.');
  }
}

async function removeManager(id) {
  if (!state.adminCodeToken) return;
  if (!confirm('이 담당자를 해임 처리하시겠습니까? (발급된 보안 코드도 즉시 폐기됩니다)')) return;
  const { data: ok, error } = await db.rpc('admin_remove_manager', {
    p_code: state.adminCodeToken,
    p_id: id
  });
  if (error || !ok) alert('담당자 해임 실패');
  else await fetchSurfaceData();
}

async function toggleOwnStaffStatus() {
  if (!state.currentStaff || !state.staffCodeToken) return;
  const me = state.managers.find(m => m.id === state.currentStaff.id) || state.currentStaff;
  const nextStatus = (me.status === '근무중') ? '부재중' : '근무중';

  const { data: ok, error } = await db.rpc('staff_toggle_own_status', {
    p_staff_code: state.staffCodeToken,
    p_status: nextStatus
  });
  if (error || !ok) alert('출퇴근 상태 전환 실패');
  else await fetchSurfaceData();
}

async function updateStaffItemStock(itemId, value) {
  if (!state.currentStaff || !state.staffCodeToken) return;
  const numVal = Math.max(0, parseInt(value, 10) || 0);
  const { data: ok, error } = await db.rpc('staff_update_item_stock', {
    p_staff_code: state.staffCodeToken,
    p_item_id: itemId,
    p_stock: numVal
  });
  if (error || !ok) alert('재고 수정 실패');
  else await fetchSurfaceData();
}
// =========================================================
// 10. 공지사항 및 모집공고 게시판 (지배인·매니저·총괄관리자 작성 가능)
// =========================================================
let editingNoticeId = null;

function canWriteStoreNotice() {
  if (state.adminCodeToken) return true;
  if (state.currentStaff && state.currentStaff.role) {
    return state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저');
  }
  return false;
}

async function loadStoreNotices() {
  const container = document.getElementById('noticeListContainer');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center; color:#64748b; padding:24px;">게시글을 불러오는 중입니다...</div>';

  const categoryName = state.currentFloor === 'RECRUIT' ? '모집공고' : '공지사항';
  const { data, error } = await db
    .from('store_notices')
    .select('*')
    .eq('category', categoryName)
    .order('is_pinned', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    container.innerHTML = '<div style="text-align:center; color:#dc2626; padding:24px;">게시글 로딩 실패: ' + escapeHTML(error.message) + '</div>';
    return;
  }

  if (!data || data.length === 0) {
    container.innerHTML = '<div style="text-align:center; color:#64748b; padding:32px; background:#f8fafc; border-radius:8px; border:1px dashed #cbd5e1;">등록된 ' + categoryName + '이 없습니다.</div>';
    return;
  }

  const canEdit = canWriteStoreNotice();
  container.innerHTML = data.map(post => {
    const dateStr = post.created_at ? new Date(post.created_at).toLocaleString('ko-KR') : '';
    const pinBadge = post.is_pinned ? '<span class="badge" style="background:#fef3c7; color:#b45309; margin-right:6px;">📌 필독</span>' : '';
    const imgHTML = post.image_url
      ? '<div style="margin-top:12px;"><img src="' + escapeHTML(post.image_url) + '" alt="첨부 이미지" style="max-width:100%; max-height:460px; border-radius:8px; border:1px solid #e2e8f0;" /></div>'
      : '';
    const adminBtns = canEdit
      ? '<div style="display:flex; gap:6px;">' +
          '<button type="button" class="btn btn-gray btn-sm" onclick="openNoticeEditModal(' + post.id + ')">수정</button>' +
          '<button type="button" class="btn btn-red btn-sm" onclick="deleteStoreNotice(' + post.id + ')">삭제</button>' +
        '</div>'
      : '';

    return '<div style="background:#fff; border:1px solid ' + (post.is_pinned ? '#fcd34d' : '#e2e8f0') + '; border-radius:10px; padding:18px 20px;">' +
      '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; margin-bottom:10px; flex-wrap:wrap;">' +
        '<div>' +
          '<div style="font-size:16px; font-weight:800; color:#0f172a; margin-bottom:4px;">' + pinBadge + escapeHTML(post.title) + '</div>' +
          '<div style="font-size:12px; color:#64748b;">작성자: <strong>' + escapeHTML(post.author_name || '관리자') + '</strong> (' + escapeHTML(post.author_role || '') + ') · ' + dateStr + '</div>' +
        '</div>' +
        adminBtns +
      '</div>' +
      '<div style="font-size:14px; color:#334155; white-space:pre-wrap; line-height:1.65;">' + escapeHTML(post.content) + '</div>' +
      imgHTML +
    '</div>';
  }).join('');
}

function toggleNoticeImageInput() {
  const mode = document.querySelector('input[name="noticeImgMode"]:checked')?.value || 'file';
  const fileEl = document.getElementById('noticeInputFile');
  const urlEl = document.getElementById('noticeInputUrl');
  if (fileEl) fileEl.classList.toggle('hidden', mode !== 'file');
  if (urlEl) urlEl.classList.toggle('hidden', mode !== 'url');
}

function openNoticeWriteModal() {
  editingNoticeId = null;
  document.getElementById('noticeInputCategory').value = state.currentFloor === 'RECRUIT' ? '모집공고' : '공지사항';
  document.getElementById('noticeInputPinned').checked = false;
  document.getElementById('noticeInputTitle').value = '';
  document.getElementById('noticeInputContent').value = '';
  document.getElementById('noticeInputFile').value = '';
  document.getElementById('noticeInputUrl').value = '';
  document.getElementById('noticeWriteModal').classList.remove('hidden');
  document.getElementById('noticeWriteModal').classList.add('show');
}

function closeNoticeWriteModal() {
  editingNoticeId = null;
  const modal = document.getElementById('noticeWriteModal');
  if (modal) {
    modal.classList.remove('show');
    modal.classList.add('hidden');
  }
}
async function openNoticeEditModal(postId) {
  const { data, error } = await db.from('store_notices').select('*').eq('id', postId).single();
  if (error || !data) {
    alert('게시글 정보를 불러오지 못했습니다.');
    return;
  }
  editingNoticeId = postId;
  document.getElementById('noticeInputCategory').value = data.category || '공지사항';
  document.getElementById('noticeInputPinned').checked = Boolean(data.is_pinned);
  document.getElementById('noticeInputTitle').value = data.title || '';
  document.getElementById('noticeInputContent').value = data.content || '';
  document.getElementById('noticeInputFile').value = '';
  document.getElementById('noticeInputUrl').value = data.image_url || '';
  document.getElementById('noticeWriteModal').classList.remove('hidden');
  document.getElementById('noticeWriteModal').classList.add('show');
}

async function submitStoreNotice() {
  if (!canWriteStoreNotice()) {
    alert('공지사항 작성 권한이 없습니다.');
    return;
  }
  const category = document.getElementById('noticeInputCategory').value;
  const isPinned = document.getElementById('noticeInputPinned').checked;
  const title = document.getElementById('noticeInputTitle').value.trim();
  const content = document.getElementById('noticeInputContent').value.trim();

  if (!title || !content) {
    alert('제목과 본문 내용을 모두 입력해 주세요.');
    return;
  }

  let imageUrl = document.getElementById('noticeInputUrl').value.trim() || null;
  const mode = document.querySelector('input[name="noticeImgMode"]:checked')?.value || 'file';
  const fileInput = document.getElementById('noticeInputFile');

  if (mode === 'file' && fileInput && fileInput.files && fileInput.files[0]) {
    const file = fileInput.files[0];
    const ext = file.name.split('.').pop();
    const fileName = 'notice_' + Date.now() + '.' + ext;
    const { error: upErr } = await db.storage.from('store-posters').upload(fileName, file);
    if (upErr) {
      alert('이미지 업로드 실패: ' + upErr.message);
      return;
    }
    const { data: pubData } = db.storage.from('store-posters').getPublicUrl(fileName);
    imageUrl = pubData?.publicUrl || null;
  }

  const authorName = state.adminCodeToken ? '총괄 관리자' : (state.currentStaff?.name || '관리자');
  const authorRole = state.adminCodeToken ? '총괄 관리자' : (state.currentStaff?.role || '관리자');

  if (editingNoticeId) {
    const { data: ok, error } = await db.rpc('update_store_notice', {
      p_id: editingNoticeId,
      p_category: category,
      p_title: title,
      p_content: content,
      p_image_url: imageUrl,
      p_is_pinned: isPinned,
      p_admin_code: state.adminCodeToken || null,
      p_staff_code: state.staffCodeToken || null
    });
    if (error || !ok) {
      alert('게시글 수정 실패: ' + (error?.message || '권한 오류'));
      return;
    }
  } else {
    const { data: ok, error } = await db.rpc('create_store_notice', {
      p_category: category,
      p_title: title,
      p_content: content,
      p_image_url: imageUrl,
      p_is_pinned: isPinned,
      p_author_name: authorName,
      p_author_role: authorRole,
      p_admin_code: state.adminCodeToken || null,
      p_staff_code: state.staffCodeToken || null
    });
    if (error || !ok) {
      alert('게시글 등록 실패: ' + (error?.message || '권한 오류'));
      return;
    }
  }

  closeNoticeWriteModal();
  await loadStoreNotices();
}

async function deleteStoreNotice(postId) {
  if (!confirm('이 게시글을 삭제하시겠습니까?')) return;
  const { data: ok, error } = await db.rpc('delete_store_notice', {
    p_id: postId,
    p_admin_code: state.adminCodeToken || null,
    p_staff_code: state.staffCodeToken || null
  });
  if (error || !ok) {
    alert('게시글 삭제 실패: ' + (error?.message || '권한 오류'));
    return;
  }
  await loadStoreNotices();
}
// =========================================================
// 11. 지하 세계 (MURDERHELP) 모드
// =========================================================
async function enterSecretMode() {
  const pass = prompt('지하 물자 조달소 접근 코드를 입력하세요:');
  if (!pass || !pass.trim()) return;

  const { data: isValid, error } = await db.rpc('verify_secret_access_code', { p_code: pass.trim() });
  if (error || !isValid) {
    alert('접근 코드가 일치하지 않습니다.');
    return;
  }

  document.body.classList.add('secret-mode');
  document.getElementById('surfaceView').classList.add('hidden');
  document.getElementById('surfaceNav').classList.add('hidden');
  document.getElementById('headerActionBtns').classList.add('hidden');
  document.getElementById('headerSearchBox').classList.add('hidden');
  document.getElementById('secretView').classList.remove('hidden');
  document.getElementById('secretNav').classList.remove('hidden');

  await fetchSecretData();
}

function exitSecretMode() {
  state.secretAdminToken = null;
  state.secretLogs = [];
  document.body.classList.remove('secret-mode');
  document.getElementById('secretView').classList.add('hidden');
  document.getElementById('secretNav').classList.add('hidden');
  document.getElementById('surfaceView').classList.remove('hidden');
  document.getElementById('surfaceNav').classList.remove('hidden');
  document.getElementById('headerActionBtns').classList.remove('hidden');
  document.getElementById('headerSearchBox').classList.remove('hidden');
}

async function fetchSecretData() {
  const { data: itemsData } = await db.from('secret_items').select('*').order('id', { ascending: true });
  if (itemsData) state.secretItems = itemsData;

  if (state.secretAdminToken) {
    const { data: logsData } = await db.rpc('get_secret_logs', { p_code: state.secretAdminToken });
    if (Array.isArray(logsData)) state.secretLogs = logsData;
  }
  renderSecretAll();
}

function renderSecretAll() {
  const isSecAdmin = Boolean(state.secretAdminToken);
  document.getElementById('secretAdminSection').classList.toggle('hidden', !isSecAdmin);
  const badge = document.getElementById('secretStatusBadge');
  badge.textContent = isSecAdmin ? 'ACCESS: OVERLORD (ADMIN)' : 'ACCESS: OPERATIVE';

  const pubBody = document.getElementById('secretPublicItemTableBody');
  pubBody.innerHTML = state.secretItems.map(item => {
    const stockText = Number(item.stock) <= 0
      ? '<span style="color:#ef4444; font-weight:700;">재고 소진</span>'
      : '<span style="color:#22c55e; font-weight:700;">' + Number(item.stock) + '개</span>';
    return '<tr>' +
      '<td><code style="color:#f87171;">' + escapeHTML(item.code) + '</code></td>' +
      '<td><strong>' + escapeHTML(item.name) + '</strong></td>' +
      '<td style="color:#a1a1aa; font-size:13px;">' + escapeHTML(item.description || '') + '</td>' +
      '<td style="color:#fbbf24; font-weight:700;">' + Number(item.price).toLocaleString() + '원</td>' +
      '<td>' + stockText + '</td>' +
    '</tr>';
  }).join('');

  const admBody = document.getElementById('secretAdminItemTableBody');
  admBody.innerHTML = state.secretItems.map(item => {
    return '<tr>' +
      '<td><code style="color:#f87171;">' + escapeHTML(item.code) + '</code></td>' +
      '<td><strong>' + escapeHTML(item.name) + '</strong></td>' +
      '<td style="font-size:12px; color:#a1a1aa;">' + escapeHTML(item.description || '') + '</td>' +
      '<td><input type="number" class="inline-input" value="' + Number(item.price) + '" onchange="updateSecretItemField(' + item.id + ', \'price\', this.value)" /></td>' +
      '<td><input type="number" class="inline-input" value="' + Number(item.stock) + '" onchange="updateSecretItemField(' + item.id + ', \'stock\', this.value)" /></td>' +
      '<td><button type="button" class="btn btn-red btn-sm" onclick="withLock(this, () => deleteSecretItem(' + item.id + '))">삭제</button></td>' +
    '</tr>';
  }).join('');

  const logBody = document.getElementById('secretLogTableBody');
  if (state.secretLogs.length === 0) {
    logBody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#71717a; padding:20px;">수신된 암호화 조달 요청이 없습니다.</td></tr>';
  } else {
    logBody.innerHTML = state.secretLogs.map(lg => {
      return '<tr>' +
        '<td><code style="color:#f87171;">' + escapeHTML(lg.log_code) + '</code></td>' +
        '<td><strong>' + escapeHTML(lg.caller) + '</strong></td>' +
        '<td>' + escapeHTML(lg.item) + '</td>' +
        '<td>' + escapeHTML(lg.drop_location) + '</td>' +
        '<td><span class="badge badge-rejected">' + escapeHTML(lg.status) + '</span></td>' +
      '</tr>';
    }).join('');
  }
}

async function addSecretItem() {
  if (!state.secretAdminToken) return;
  const code = prompt('등급 코드를 입력하세요 (예: SPEC-05):');
  if (!code || !code.trim()) return;
  const name = prompt('특수 물자 이름을 입력하세요:');
  if (!name || !name.trim()) return;
  const desc = prompt('설명을 입력하세요:');
  const price = Math.max(0, parseInt(prompt('공급 단가(원)를 입력하세요:', '100000'), 10) || 0);
  const stock = Math.max(0, parseInt(prompt('초기 재고(개)를 입력하세요:', '5'), 10) || 0);

  const { data: ok, error } = await db.rpc('secret_add_item', {
    p_code: state.secretAdminToken,
    p_item_code: code.trim(),
    p_name: name.trim(),
    p_desc: desc || '',
    p_price: price,
    p_stock: stock
  });
  if (error || !ok) alert('추가 실패');
  else await fetchSecretData();
}

async function updateSecretItemField(id, field, value) {
  if (!state.secretAdminToken) return;
  const numVal = Math.max(0, parseInt(value, 10) || 0);
  const { data: ok, error } = await db.rpc('secret_update_item', {
    p_code: state.secretAdminToken,
    p_id: id,
    p_field: field,
    p_value: numVal
  });
  if (error || !ok) alert('수정 실패');
  else await fetchSecretData();
}

async function deleteSecretItem(id) {
  if (!state.secretAdminToken) return;
  if (!confirm('이 특수 물자를 삭제하시겠습니까?')) return;
  const { data: ok, error } = await db.rpc('secret_delete_item', { p_code: state.secretAdminToken, p_id: id });
  if (error || !ok) alert('삭제 실패');
  else await fetchSecretData();
}

async function submitSecretOrder(formEl) {
  const caller = document.getElementById('secCaller').value.trim();
  const item = document.getElementById('secItem').value.trim();
  const drop = document.getElementById('secDrop').value.trim();
  const logCode = 'SEC-' + Math.floor(1000 + Math.random() * 9000);

  const { error } = await db.from('secret_logs').insert([{
    log_code: logCode,
    caller: caller,
    item: item,
    drop_location: drop,
    status: '접선 대기'
  }]);

  if (error) {
    alert('암호화 전문 전송 실패: ' + error.message);
    return;
  }

  formEl.reset();
  if (state.secretAdminToken) await fetchSecretData();
  showReceipt(
    '암호화 전문 전송 완료 (' + logCode + ')',
    '호출부호: <strong>' + escapeHTML(caller) + '</strong><br>지하 관리자에게 암호화 전문이 전달되었습니다.'
  );
}

async function clearSecretLogs() {
  if (!state.secretAdminToken) return;
  if (!confirm('모든 조달 로그를 영구 파기하시겠습니까?')) return;
  const { data: ok, error } = await db.rpc('secret_clear_logs', { p_code: state.secretAdminToken });
  if (error || !ok) alert('파기 실패');
  else await fetchSecretData();
}

function showReceipt(title, htmlContent) {
  document.getElementById('receiptTitle').textContent = title;
  document.getElementById('receiptContent').innerHTML = htmlContent;
  document.getElementById('receiptModal').classList.add('show');
}

function closeModal(modalId) {
  const el = document.getElementById(modalId);
  if (el) el.classList.remove('show');
}

function scrollToOrderForm() {
  switchWorkspaceTab('lobby');
  if (state.currentFloor === 'ALL' || state.currentFloor === 'NOTICE' || state.currentFloor === 'RECRUIT') {
    state.currentFloor = '1F 원자재관';
    document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.floor === '1F 원자재관');
    });
    renderPublicItems();
  }
  const targetEl = document.getElementById('itemListCard');
  if (targetEl) {
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

