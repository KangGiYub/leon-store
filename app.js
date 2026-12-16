// =========================================================
// 1. SUPABASE 초기 설정 및 전역 상태 관리
// =========================================================
const SUPABASE_URL = 'https://edwzkpsqsajpeorinvnw.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVkd3prcHNxc2FqcGVvcmludm53Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNzg5NjEsImV4cCI6MjExMTk1NDk2MX0.aePehIW5Ab6CAMaa89zMk2ZhfY1Ns6yKqg0Ur_85ngk';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let state = {
  items: [],
  applies: [],
  orders: [],
  managers: [],
  adminManagers: [],
  secretItems: [],
  secretLogs: [],
  notices: [],
  currentFloor: 'ALL',
  adminCodeToken: null,
  secretAdminToken: null,
  currentStaff: null,
  staffCodeToken: null,
  currentMerchant: null,
  selectedOrderItem: null,
  addItemTargetShop: '스토어 직영',
  activeWorkspace: 'lobby',
  cart: [],
  editingNoticeId: null
};

let activeStaffTab = 'stock';
let pendingAssignOrderCode = null;
const revealTimers = {};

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
// 3. 초기화, 업무 탭 전환, 통합 검색 & REALTIME 구독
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
    document.addEventListener('keydown', function (e) {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
      return;
    }
    if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '"' || e.key === '\'' || e.code === 'Quote')) {
      e.preventDefault();
      handleAdminAuth();
    }
  });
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
// 4. 데이터 조회 및 인증 (원본 RPC 일치)
// =========================================================
async function fetchSurfaceData() {
  const [itemsRes, ordersRes, managersRes, settingsRes] = await Promise.all([
    db.from('items').select('*').order('id', { ascending: true }),
    db.rpc('get_public_orders_secure', {
      p_admin_code: state.adminCodeToken || '',
      p_staff_code: state.staffCodeToken || ''
    }),
    db.from('managers').select('id, created_at, name, role, contact, is_working').order('id', { ascending: true }),
    db.from('store_settings').select('value').eq('key', 'company_deposit_rate').maybeSingle()
  ]);


  if (itemsRes.data) state.items = itemsRes.data;
  if (ordersRes.data) state.orders = ordersRes.data;
  if (managersRes.data) state.managers = managersRes.data;
  if (settingsRes?.data?.value !== undefined) {
    localStorage.setItem('vb_company_deposit_rate', String(settingsRes.data.value));
  }

  await loadStoreNotices();

  if (state.currentStaff) {
    const stillExists = state.managers.some(m => Number(m.id) === Number(state.currentStaff.id));
    if (!stillExists) {
      state.currentStaff = null;
      state.staffCodeToken = null;
      sessionStorage.removeItem('vb_staff_session');
      alert('담당자 권한이 해제되어 자동 로그아웃되었습니다.');
    }
  }

  const isHrStaff = state.currentStaff && state.currentStaff.role &&
    (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'));

  if (state.adminCodeToken || isHrStaff) {
    const authCode = state.adminCodeToken || state.staffCodeToken;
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
  if (state.adminCodeToken) {
    switchWorkspaceTab('admin');
    return;
  }
  const pw = prompt('총괄 관리자 비밀번호를 입력하세요:');
  if (!pw) return;

  const { data: isValid, error } = await db.rpc('verify_admin_code', { p_code: pw });
  if (error || !isValid) {
    alert('관리자 비밀번호가 일치하지 않습니다.');
    return;
  }

  state.adminCodeToken = pw;
  state.activeWorkspace = 'admin';
  await fetchSurfaceData();
  showReceipt('총괄 관리자 인증 완료', '서버 보안 인증에 성공했습니다.<br>직원별 고유 보안 코드 관리, 전체 시세 관리 및 <strong>실시간 거래 알림</strong>이 활성화되었습니다.');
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

  state.currentStaff = { id: res.id, name: res.name, role: res.role };
  state.staffCodeToken = code.trim();
  sessionStorage.setItem('vb_staff_session', JSON.stringify({
    staff: state.currentStaff,
    token: state.staffCodeToken
  }));
  state.activeWorkspace = 'staff';
  await fetchSurfaceData();
  showReceipt(
    '직원 보안 인증 완료 (1기기 등록됨)',
    '담당자: <strong>' + escapeHTML(res.name) + '</strong> (' + escapeHTML(res.role) + ')<br>현재 기기가 전용 근무 단말기로 등록되었습니다.'
  );
}

async function handleSecretAdminAuth() {
  if (state.secretAdminToken) {
    state.secretAdminToken = null;
    state.secretLogs = [];
    renderSecretAll();
    return;
  }
  const pw = prompt('지하 물자 조달소 관리자 비밀번호를 입력하세요:');
  if (!pw) return;

  const { data: isValid, error } = await db.rpc('verify_admin_code', { p_code: pw });
  if (error || !isValid) {
    alert('지하 관리자 비밀번호가 일치하지 않습니다.');
    return;
  }

  state.secretAdminToken = pw;
  await fetchSecretData();
  showReceipt('지하 관리자 인증 완료', '서버 보안 인증 완료.<br>지하 물자 통제 및 암호화 조달 요청 로그가 활성화되었습니다.');
}

// =========================================================
// 5. 로비 화면 렌더링, 통합 검색, 장바구니 일괄 예약, 거래 현황
// =========================================================
function renderAll() {
  const isMasterAdmin = Boolean(state.adminCodeToken);
  const isStaff = Boolean(state.currentStaff);
  const isHrManager = isStaff && state.currentStaff.role &&
    (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'));
  const canAccessAdminPanel = isMasterAdmin || isHrManager;

  const adminBtn = document.getElementById('adminNavBtn');
  if (adminBtn) {
    adminBtn.classList.add('hidden');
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
      wsTabAdminBtn.textContent = isMasterAdmin ? '🔒 총괄 관리자 패널' : '📊 지배인·매니저 관리 패널';
    }
    if (wsUserLabel) {
      if (isMasterAdmin) wsUserLabel.textContent = '접속 권한: 총괄 관리자';
      else if (isStaff) wsUserLabel.textContent = '접속 계정: ' + state.currentStaff.name + ' (' + state.currentStaff.role + ')';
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
  renderStoreNotices();
}

function renderPublicManagers() {
  const container = document.getElementById('publicManagerWidgetList');
  const statusBadge = document.getElementById('storeOpenStatusBadge');
  const workingManagers = state.managers.filter(mgr => mgr.is_working !== false);

  if (statusBadge) {
    if (workingManagers.length > 0) {
      statusBadge.innerHTML = '🟢 현재 영업중 (근무 ' + workingManagers.length + '명)';
      statusBadge.style.background = '#ecfdf5';
      statusBadge.style.color = '#065f46';
      statusBadge.style.borderColor = '#a7f3d0';
    } else {
      statusBadge.innerHTML = '🔴 현재 부재중 (예약 신청 가능)';
      statusBadge.style.background = '#fef2f2';
      statusBadge.style.color = '#991b1b';
      statusBadge.style.borderColor = '#fecaca';
    }
  }

  if (!container) return;
  if (workingManagers.length === 0) {
    container.innerHTML =
      '<div style="text-align:center; color:#64748b; font-size:12px; padding:14px 8px; line-height:1.5; background:#f8fafc; border-radius:8px; border:1px dashed #cbd5e1;">' +
      '현재 근무 중인 담당자가 없습니다.<br>거래 예약을 남겨주시면<br>출근 후 순차 연락드립니다.' +
      '</div>';
    return;
  }

  container.innerHTML = workingManagers.map(mgr => {
    const safeName = escapeHTML(mgr.name);
    const safeContact = escapeHTML(mgr.contact || '연락처 미등록');
    return '<div class="manager-widget-item" onclick="copyManagerPhone(\'' + safeContact + '\', \'' + safeName + '\')" title="클릭 시 연락처 복사" style="cursor:pointer; border-left: 3px solid #16a34a;">' +
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">' +
      '<strong style="font-size:13px; color:#0f172a;">' + safeName + '</strong>' +
      '<span class="badge badge-approved" style="font-size:11px; padding:2px 6px;">근무 가능</span>' +
      '</div>' +
      '<div style="font-size:11px; color:#64748b; font-weight:700; margin-bottom:2px;">' + escapeHTML(mgr.role) + '</div>' +
      '<div style="font-size:12px; color:#475569; font-family:monospace; display:flex; justify-content:space-between; align-items:center;">' +
      '<span>📞 ' + safeContact + '</span>' +
      '<span style="font-size:10px; color:#6366f1; font-family:sans-serif; font-weight:600;">클릭 복사</span>' +
      '</div></div>';
  }).join('');
}

function copyManagerPhone(contact, name) {
  if (!contact || contact === '연락처 미등록') return;
  navigator.clipboard.writeText(contact).then(() => {
    showToastAlert('📞 ' + name + ' 님의 연락처(' + contact + ')가 복사되었습니다!');
  });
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
  if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderPublicItems() {
  const floorGuideSection = document.getElementById('floorGuideSection');
  const itemCard = document.getElementById('itemListCard');
  const noticeSection = document.getElementById('noticeBoardSection');
  const tbody = document.getElementById('publicItemTableBody');
  const titleEl = document.getElementById('itemSectionTitle');

  document.querySelectorAll('.floor-guide-card[data-floor]').forEach(card => {
    card.classList.toggle('active', card.dataset.floor === state.currentFloor);
  });
  const c1 = document.getElementById('count-1F');
  const c2 = document.getElementById('count-2F');
  const c3 = document.getElementById('count-3F');
  if (c1) c1.textContent = '취급 품목 ' + state.items.filter(i => i.floor === '1F 원자재관').length + '종';
  if (c2) c2.textContent = '취급 품목 ' + state.items.filter(i => i.floor === '2F 정밀부품관').length + '종';
  if (c3) c3.textContent = '취급 품목 ' + state.items.filter(i => i.floor === '3F 명품관').length + '종';

  if (state.currentFloor === 'NOTICE' || state.currentFloor === 'RECRUIT') {
    if (floorGuideSection) floorGuideSection.classList.add('hidden');
    if (itemCard) itemCard.classList.add('hidden');
    if (noticeSection) {
      noticeSection.classList.remove('hidden');
      renderStoreNotices();
    }
    return;
  }

  if (noticeSection) noticeSection.classList.add('hidden');
  if (floorGuideSection) floorGuideSection.classList.remove('hidden');

  if (state.currentFloor === 'ALL') {
    if (itemCard) itemCard.classList.add('hidden');
    return;
  }

  if (itemCard) itemCard.classList.remove('hidden');

  const rawKeyword = (document.getElementById('itemSearchInput')?.value || '').trim();
  const keyword = rawKeyword.toLowerCase();
  let filtered = [];

  if (state.currentFloor === 'SEARCH') {
    if (titleEl) titleEl.textContent = '🔍 전체 층 통합 검색 결과: "' + rawKeyword + '"';
    filtered = state.items.filter(i =>
      (i.name && i.name.toLowerCase().includes(keyword)) ||
      (i.description && i.description.toLowerCase().includes(keyword)) ||
      (i.shop && i.shop.toLowerCase().includes(keyword))
    );
  } else {
    if (titleEl) titleEl.textContent = '🏛️ ' + state.currentFloor + ' — 취급 품목 및 오늘의 시세';
    filtered = state.items.filter(i => i.floor === state.currentFloor);
    if (keyword) {
      filtered = filtered.filter(i =>
        (i.name && i.name.toLowerCase().includes(keyword)) ||
        (i.description && i.description.toLowerCase().includes(keyword))
      );
    }
  }

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color:#64748b; padding:28px;">조건에 맞는 취급 품목이 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(item => {
    const shopBadgeClass = item.shop === '스토어 직영' ? 'badge-direct' : 'badge-shop';
    const isSoldOut = Number(item.stock) <= 0;
    const isStopBuying = Boolean(item.stop_buying);

    const stockText = isSoldOut
      ? '<span style="color:#f87171; font-weight:700;">매진 (판매만 가능)</span>'
      : isStopBuying
        ? '<span style="color:#fbbf24; font-weight:700;">' + Number(item.stock).toLocaleString() + '개 (재고과잉 · 매입중단)</span>'
        : '<span style="color:#4ade80; font-weight:700;">' + Number(item.stock).toLocaleString() + '개</span>';

    const buyBtnHtml = isSoldOut
      ? '<button type="button" class="btn btn-gray btn-sm" disabled style="opacity:0.45; cursor:not-allowed;">품절</button>'
      : '<button type="button" class="btn btn-green btn-sm" onclick="openOrderModal(' + Number(item.id) + ', \'구매 신청\')">🛒 구매</button>';

    const sellBtnHtml = isStopBuying
      ? '<button type="button" class="btn btn-gray btn-sm" disabled style="opacity:0.45; cursor:not-allowed;" title="현재 재고 과잉으로 매입이 중단되었습니다.">🚫 매입중단</button>'
      : '<button type="button" class="btn btn-blue btn-sm" onclick="openOrderModal(' + Number(item.id) + ', \'판매 신청\')">📦 판매</button>';

    return '<tr>' +
      '<td><span class="badge badge-floor">' + escapeHTML(item.floor) + '</span></td>' +
      '<td><span class="badge ' + shopBadgeClass + '">' + escapeHTML(item.shop) + '</span></td>' +
      '<td><strong>' + escapeHTML(item.name) + '</strong></td>' +
      '<td style="color:#a1a1aa; font-size:13px;">' + escapeHTML(item.description) + '</td>' +
      '<td style="color:#60a5fa; font-weight:700;">' + Number(item.buy_price).toLocaleString() + '원</td>' +
      '<td style="color:#34d399; font-weight:700;">' + Number(item.sell_price).toLocaleString() + '원</td>' +
      '<td>' + stockText + '</td>' +
      '<td>' +
        '<div style="display:flex; gap:5px; flex-wrap:wrap;">' +
          buyBtnHtml +
          sellBtnHtml +
          '<button type="button" class="btn btn-gold btn-sm" onclick="addToCart(' + Number(item.id) + ')">+ 담기</button>' +
        '</div>' +
      '</td>' +
      '</tr>';
  }).join('');
}

// =========================================================
// 5-1. 쿠팡 스타일 장바구니 일괄 예약 기능
// =========================================================
function saveCartStorage() {
  try {
    localStorage.setItem('vb_store_cart_v1', JSON.stringify(state.cart));
  } catch (e) {}
  updateCartBadge();
}

function updateCartBadge() {
  const badge = document.getElementById('cartBadgeCount');
  if (badge) badge.textContent = String(state.cart.length);
}

function addToCart(itemId) {
  const item = state.items.find(i => Number(i.id) === Number(itemId));
  if (!item) return;

  if (Number(item.stock) <= 0 && item.stop_buying) {
    alert('[' + item.name + '] 품목은 현재 품절 및 매입 중단 상태입니다.');
    return;
  }

  const defaultType = Number(item.stock) > 0 ? '구매 신청' : '판매 신청';
  const existing = state.cart.find(c => Number(c.itemId) === Number(itemId) && c.type === defaultType);
  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({ itemId: Number(item.id), type: defaultType, qty: 1 });
  }
  saveCartStorage();
  showToastAlert(
    '장바구니 담기 완료',
    '<strong>' + escapeHTML(item.name) + '</strong> 품목이 장바구니에 추가되었습니다. (현재 ' + state.cart.length + '종)'
  );
}

function ensureCartAnonCheckbox() {
  const nameInput = document.getElementById('cartBuyerName');
  if (!nameInput || document.getElementById('cartAnonWrap')) return;

  const wrap = document.createElement('label');
  wrap.id = 'cartAnonWrap';
  wrap.style.cssText = 'display:flex; align-items:center; gap:8px; margin:8px 0 12px; padding:8px 10px; background:#18181b; border:1px solid #3f3f46; border-radius:6px; font-size:12.5px; color:#e4e4e7; cursor:pointer;';
  wrap.innerHTML =
    '<input type="checkbox" id="cartBuyerAnon" style="width:16px; height:16px; accent-color:#c8a252; cursor:pointer;" />' +
    '<span>🕵️ <strong>익명 신청</strong> (다른 손님에게 닉네임·연락처 비공개 / 담당자만 확인 가능)</span>';

  const targetGroup = nameInput.closest('.form-group') || nameInput;
  targetGroup.parentNode.insertBefore(wrap, targetGroup);

  const chk = document.getElementById('cartBuyerAnon');
  chk.addEventListener('change', () => {
    nameInput.required = !chk.checked;
    nameInput.placeholder = chk.checked ? '미입력 시 자동 익명 처리 (선택)' : '인게임 닉네임 입력';
  });
}

function openCartModal() {
  ensureCartAnonCheckbox();
  const chk = document.getElementById('cartBuyerAnon');
  const nameInput = document.getElementById('cartBuyerName');
  if (chk) chk.checked = false;
  if (nameInput) {
    nameInput.required = true;
    nameInput.placeholder = '인게임 닉네임 입력';
  }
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

function updateCartSummaryOnly() {
  const buyTotalEl = document.getElementById('cartBuyTotal');
  const sellTotalEl = document.getElementById('cartSellTotal');
  const countTextEl = document.getElementById('cartTotalCountText');
  const netLabelEl = document.getElementById('cartNetDiffLabel');
  const netValEl = document.getElementById('cartNetDiffValue');

  let buySum = 0;
  let sellSum = 0;
  let totalQty = 0;

  state.cart.forEach((entry, idx) => {
    const item = state.items.find(i => Number(i.id) === Number(entry.itemId));
    if (!item) return;
    const isBuy = entry.type === '구매 신청';
    const unitPrice = isBuy ? Number(item.sell_price) : Number(item.buy_price);
    const subTotal = unitPrice * entry.qty;

    if (isBuy) buySum += subTotal;
    else sellSum += subTotal;
    totalQty += entry.qty;

    const subEl = document.getElementById('cart-item-subtotal-' + idx);
    if (subEl) subEl.textContent = subTotal.toLocaleString() + '원';
  });

  if (buyTotalEl) buyTotalEl.textContent = buySum.toLocaleString() + '원';
  if (sellTotalEl) sellTotalEl.textContent = sellSum.toLocaleString() + '원';
  if (countTextEl) countTextEl.textContent = state.cart.length + '종 (총 ' + totalQty.toLocaleString() + '개)';

  const diff = buySum - sellSum;
  if (netLabelEl && netValEl) {
    if (diff > 0) {
      netLabelEl.textContent = '💰 최종 손님 지불액 (구매 - 판매)';
      netValEl.textContent = diff.toLocaleString() + '원';
      netValEl.style.color = '#34d399';
    } else if (diff < 0) {
      netLabelEl.textContent = '💵 최종 손님 수령액 (판매 - 구매)';
      netValEl.textContent = Math.abs(diff).toLocaleString() + '원';
      netValEl.style.color = '#60a5fa';
    } else {
      netLabelEl.textContent = '⚖️ 최종 정산 차액 (상계 완료)';
      netValEl.textContent = '0원';
      netValEl.style.color = '#fbbf24';
    }
  }
}

function changeCartItemQty(index, newQty) {
  if (!state.cart[index]) return;
  state.cart[index].qty = Math.max(1, parseInt(newQty, 10) || 1);
  saveCartStorage();
  updateCartSummaryOnly();
}

function renderCartModal() {
  const listEl = document.getElementById('cartItemsList');
  const buyTotalEl = document.getElementById('cartBuyTotal');
  const sellTotalEl = document.getElementById('cartSellTotal');
  const countTextEl = document.getElementById('cartTotalCountText');
  if (!listEl) return;

  let netRowEl = document.getElementById('cartNetDiffRow');
  if (!netRowEl && countTextEl && countTextEl.parentElement) {
    netRowEl = document.createElement('div');
    netRowEl.id = 'cartNetDiffRow';
    netRowEl.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:8px; border-top:1px dashed #3f3f46; font-size:14px;';
    netRowEl.innerHTML = '<strong id="cartNetDiffLabel" style="color:#fbbf24;">최종 정산 차액</strong><strong id="cartNetDiffValue" style="font-size:16px; color:#fbbf24;">0원</strong>';
    countTextEl.parentElement.insertAdjacentElement('afterend', netRowEl);
  }

  const netLabelEl = document.getElementById('cartNetDiffLabel');
  const netValEl = document.getElementById('cartNetDiffValue');

  if (state.cart.length === 0) {
    listEl.innerHTML = '<div style="text-align:center; color:#64748b; padding:24px 0;">장바구니에 담긴 품목이 없습니다.<br><span style="font-size:12px;">시세표에서 [🛒 담기] 버튼을 눌러 여러 품목을 추가해 보세요.</span></div>';
    if (buyTotalEl) buyTotalEl.textContent = '0원';
    if (sellTotalEl) sellTotalEl.textContent = '0원';
    if (countTextEl) countTextEl.textContent = '0종 (총 0개)';
    if (netLabelEl) netLabelEl.textContent = '최종 정산 차액';
    if (netValEl) {
      netValEl.textContent = '0원';
      netValEl.style.color = '#a1a1aa';
    }
    return;
  }

  listEl.innerHTML = state.cart.map((entry, idx) => {
    const item = state.items.find(i => Number(i.id) === Number(entry.itemId));
    if (!item) return '';
    const isBuy = entry.type === '구매 신청';
    const unitPrice = isBuy ? Number(item.sell_price) : Number(item.buy_price);
    const subTotal = unitPrice * entry.qty;

    return '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#18181b; border:1px solid #3f3f46; border-radius:8px; padding:10px 12px; margin-bottom:8px;">' +
      '<div style="flex:1; min-width:140px;">' +
        '<div style="font-weight:800; font-size:13.5px; color:#ffffff;">' + escapeHTML(item.name) + '</div>' +
        '<div style="font-size:11.5px; color:#a1a1aa;">[' + escapeHTML(item.shop) + '] 단가 ' + unitPrice.toLocaleString() + '원</div>' +
      '</div>' +
      '<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">' +
        '<select style="padding:4px 6px; font-size:12px;" onchange="changeCartItemType(' + idx + ', this.value)">' +
          '<option value="구매 신청"' + (isBuy ? ' selected' : '') + '>🛒 구매</option>' +
          '<option value="판매 신청"' + (!isBuy ? ' selected' : '') + '>📦 판매</option>' +
        '</select>' +
        '<input type="number" min="1" value="' + entry.qty + '" style="width:62px; padding:4px 6px; font-size:12px; text-align:right;" onchange="changeCartItemQty(' + idx + ', this.value)" />개' +
        '<strong id="cart-item-subtotal-' + idx + '" style="font-size:13px; color:#f4f4f5; min-width:75px; text-align:right;">' + subTotal.toLocaleString() + '원</strong>' +
        '<button type="button" class="btn btn-red btn-sm" style="padding:4px 8px;" onclick="removeCartItem(' + idx + ')">✕</button>' +
      '</div>' +
    '</div>';
  }).join('');

  updateCartSummaryOnly();
}

async function confirmCartSubmit() {
  if (state.cart.length === 0) {
    alert('장바구니에 담긴 품목이 없습니다.');
    return;
  }
  const isAnon = Boolean(document.getElementById('cartBuyerAnon')?.checked);
  const rawName = document.getElementById('cartBuyerName').value.trim();
  const contact = document.getElementById('cartBuyerContact').value.trim();

  if ((!isAnon && !rawName) || !contact) {
    alert(isAnon ? '연락처를 입력해 주세요.' : '신청자 닉네임과 연락처를 모두 입력해 주세요.');
    return;
  }

  const displayName = isAnon ? (rawName ? '익명(' + rawName + ')' : '익명') : rawName;

  const rowsToInsert = [];
  const summaryLines = [];
  const addedCodes = [];
  const isGroupOrder = state.cart.length > 1;
  const groupPrefix = 'GRP-' + Math.random().toString(36).substring(2, 7).toUpperCase();
  let groupSeq = 1;

  for (const entry of state.cart) {
    const item = state.items.find(i => Number(i.id) === Number(entry.itemId));
    if (!item) continue;
    if (entry.type === '구매 신청' && entry.qty > Number(item.stock)) {
      alert('[' + item.name + '] 품목의 현재 재고(' + item.stock + '개)보다 많은 수량을 구매 신청할 수 없습니다.');
      return;
    }
    const orderCode = isGroupOrder
      ? (groupPrefix + '-' + (groupSeq++))
      : ('TR-' + Math.floor(1000 + Math.random() * 9000));
    const unitPrice = entry.type === '구매 신청' ? Number(item.sell_price) : Number(item.buy_price);
    const totalAmount = unitPrice * entry.qty;


    rowsToInsert.push({
      order_code: orderCode,
      shop: item.shop,
      type: entry.type,
      item_name: item.name,
      qty: entry.qty,
      total_price: totalAmount,
      buyer: displayName + ' / ' + contact,
      status: '심사대기'
    });
    addedCodes.push(orderCode);
    summaryLines.push('• [' + entry.type + '] ' + escapeHTML(item.name) + ' ' + entry.qty + '개 (개당 ' + unitPrice.toLocaleString() + '원 / 총 ' + totalAmount.toLocaleString() + '원)');
  }

  if (rowsToInsert.length === 0) return;

  const { error } = await db.from('orders').insert(rowsToInsert);
  if (error) {
    alert('일괄 거래 예약 접수 실패: ' + error.message);
    return;
  }

  addedCodes.forEach(c => saveMyOrderCode(c));
  state.cart = [];
  saveCartStorage();
  closeModal('cartModal');
  await fetchSurfaceData();

  showReceipt(
    '장바구니 일괄 거래 예약 접수 완료 (' + rowsToInsert.length + '건)',
    '신청자: <strong>' + escapeHTML(displayName) + '</strong> (' + escapeHTML(contact) + ')<br>' +
    '<div style="margin:8px 0; line-height:1.6;">' + summaryLines.join('<br>') + '</div>' +
    '* 조직 디스코드 및 근무 담당자에게 실시간 알림이 전송되었습니다.'
  );
}


// =========================================================
// 5-2. 거래 신청 현황 & 본인 확인 연락처 보호 & 주문 취소
// =========================================================
function getMyOrderCodes() {
  try {
    return JSON.parse(localStorage.getItem('vb_my_order_codes') || '[]');
  } catch {
    return [];
  }
}

function saveMyOrderCode(orderCode) {
  if (!orderCode) return;
  const list = getMyOrderCodes();
  if (!list.includes(orderCode)) {
    list.push(orderCode);
    localStorage.setItem('vb_my_order_codes', JSON.stringify(list.slice(-50)));
  }
}

async function verifyAndRevealHandler(orderCode) {
  const input = prompt('거래 신청 시 입력한 본인 연락처(인게임 번호)를 입력하세요:');
  if (!input) return;

  const { data: fullHandler, error } = await db.rpc('verify_and_get_handler_contact', {
    p_order_code: orderCode,
    p_contact: input
  });

  if (error || !fullHandler) {
    alert('신청 시 입력한 연락처와 일치하지 않습니다.');
    return;
  }

  saveMyOrderCode(orderCode);
  showReceipt('본인 확인 완료', '배정된 담당자 정보: <strong>' + escapeHTML(fullHandler) + '</strong>');
}

async function cancelMyOrder(orderCode) {
  await verifyAndCancelOrder(orderCode);
}

async function verifyAndCancelOrder(orderCode) {
  const input = prompt('거래 신청 시 입력한 본인 연락처(인게임 번호)를 입력하면 신청이 취소됩니다:');
  if (!input) return;

  const { data: isDeleted, error } = await db.rpc('verify_and_cancel_order_secure', {
    p_order_code: orderCode,
    p_contact: input
  });

  if (error || !isDeleted) {
    alert('연락처가 일치하지 않거나 이미 처리된 거래입니다.');
    return;
  }

  await fetchSurfaceData();
  showToastAlert('신청 취소 완료', '[' + escapeHTML(orderCode) + '] 거래 예약이 정상 취소되었습니다.');
}


let activeOrderFilter = 'ALL';
let completedOrderFilter = 'ALL';

function setActiveOrderFilter(filterVal) {
  activeOrderFilter = filterVal;
  renderOrders();
}

function setCompletedOrderFilter(filterVal) {
  completedOrderFilter = filterVal;
  renderOrders();
}

function ensureOrderFilterBars() {
  const configs = [
    {
      tbodyId: 'orderTableBody',
      barId: 'activeOrderFilterBar',
      current: activeOrderFilter,
      handlerName: 'setActiveOrderFilter'
    },
    {
      tbodyId: 'completedOrderTableBody',
      barId: 'completedOrderFilterBar',
      current: completedOrderFilter,
      handlerName: 'setCompletedOrderFilter'
    }
  ];

  configs.forEach(cfg => {
    const tbody = document.getElementById(cfg.tbodyId);
    if (!tbody) return;
    const tableEl = tbody.closest('table');
    if (!tableEl) return;

    let bar = document.getElementById(cfg.barId);
    if (!bar) {
      bar = document.createElement('div');
      bar.id = cfg.barId;
      bar.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px; align-items:center;';
      tableEl.parentNode.insertBefore(bar, tableEl);
    }

    const buttons = [
      { key: 'ALL', label: '전체 보기' },
      { key: '구매 신청', label: '🛒 구매 신청 (손님 구매)' },
      { key: '판매 신청', label: '📦 판매 신청 (손님 납품)' }
    ];

    bar.innerHTML = buttons.map(b => {
      const isSelected = cfg.current === b.key;
      const btnClass = isSelected ? 'btn btn-dark btn-sm' : 'btn btn-gray btn-sm';
      return '<button type="button" class="' + btnClass + '" onclick="' + cfg.handlerName + '(\'' + b.key + '\')">' + b.label + '</button>';
    }).join('');
  });
}

function renderOrders() {
  ensureOrderFilterBars();

  const activeTbody = document.getElementById('orderTableBody');
  const completedTbody = document.getElementById('completedOrderTableBody');
  const clearBtn = document.getElementById('clearOrdersBtn');
  const clearCompBtn = document.getElementById('clearCompletedOrdersBtn');

  if (state.adminCodeToken) {
    if (clearBtn) clearBtn.classList.remove('hidden');
    if (clearCompBtn) clearCompBtn.classList.remove('hidden');
  } else {
    if (clearBtn) clearBtn.classList.add('hidden');
    if (clearCompBtn) clearCompBtn.classList.add('hidden');
  }

  const isStaffOrAdmin = Boolean(state.adminCodeToken || state.currentStaff);
  const myOrderCodes = getMyOrderCodes();

  const formatBuyerDisplay = (rawBuyer, isMyOrder) => {
    const str = String(rawBuyer || '').trim();
    if (isStaffOrAdmin) return escapeHTML(str);
    if (str === '익명 신청자') {
      return '<span style="color:#fbbf24; font-weight:700;">🕵️ 익명 신청자</span> <span style="color:#94a3b8; font-size:11px;">(비공개)</span>';
    }
    return escapeHTML(str) + ' <span style="color:#94a3b8; font-size:11px;">(연락처 비공개)</span>';
  };


  const formatHandlerDisplay = (ord, isMyOrder, includeMgrLookup = false) => {
    let handlerText = ord.handler_name || '';
    if (!handlerText) return '<span style="color:#94a3b8; font-size:12px;">미배정</span>';

    if (includeMgrLookup && state.managers.length > 0) {
      const matchedMgr = state.managers.find(m => handlerText.includes(m.name));
      if (matchedMgr && !handlerText.includes(matchedMgr.contact)) {
        handlerText = matchedMgr.name + ' (' + matchedMgr.contact + ')';
      }
    }

    const safeCode = escapeHTML(ord.order_code);
    const canReassign = isStaffOrAdmin && ord.status !== '거래완료';

    if (isStaffOrAdmin) {
      const reassignBtn = canReassign
        ? ' <button type="button" class="btn btn-gold btn-sm" style="padding:2px 6px; font-size:11px; margin-left:4px;" onclick="openReassignHandlerModal(\'' + safeCode + '\')">🔄 변경</button>'
        : '';
      return '<span class="badge badge-direct">' + escapeHTML(handlerText) + '</span>' + reassignBtn;
    }

    if (isMyOrder) {
      return '<span class="badge badge-direct">' + escapeHTML(handlerText) + '</span>';
    }

    const nameOnly = handlerText.split('(')[0].trim();
    return (
      '<span class="badge badge-direct">' + escapeHTML(nameOnly) + '</span> ' +
      '<button type="button" class="btn btn-gray btn-sm" style="padding:2px 6px; font-size:11px; margin-left:4px;" onclick="verifyAndRevealHandler(\'' + safeCode + '\')">📞 번호확인</button>'
    );
  };


  const formatTypeBadge = (typeStr) => {
    if (typeStr === '구매 신청') {
      return '<span class="badge badge-approved">🛒 구매 신청</span>';
    }
    if (typeStr === '판매 신청' || typeStr === '납품 신청') {
      return '<span class="badge badge-wait">📦 판매 신청</span>';
    }
    return escapeHTML(typeStr);
  };

  const getOrderTotal = (ord) => {
    if (Number(ord.total_price) > 0) return Number(ord.total_price);
    const matchedItem = state.items.find(i => i.shop === ord.shop && i.name === ord.item_name);
    if (!matchedItem) return 0;
    const unit = ord.type === '구매 신청' ? Number(matchedItem.sell_price) : Number(matchedItem.buy_price);
    return unit * Number(ord.qty);
  };

  const formatPriceWithUnitHtml = (ord, totalAmt) => {
    const qty = Math.max(1, Number(ord.qty) || 1);
    const unitPrice = Math.round(totalAmt / qty);
    const isBuy = ord.type === '구매 신청';
    const unitLabel = isBuy
      ? '개당 ' + unitPrice.toLocaleString() + '원 (손님 구매가)'
      : '개당 ' + unitPrice.toLocaleString() + '원 (손님 판매가)';
    const subColor = isBuy ? '#34d399' : '#60a5fa';

    return '<div><strong style="color:#ffffff; font-size:14px;">' + totalAmt.toLocaleString() + '원</strong></div>' +
      '<div style="font-size:11.5px; color:' + subColor + '; margin-top:2px;">' + unitLabel + '</div>';
  };
  const matchesFilter = (ord, filterVal) => {
    if (filterVal === 'ALL') return true;
    if (filterVal === '판매 신청') return ord.type === '판매 신청' || ord.type === '납품 신청';
    return ord.type === filterVal;
  };

  const allPendingOrders = state.orders.filter(ord => ord.status !== '거래완료');
  const filterBar = document.getElementById('activeOrderFilterBar');
  if (filterBar) {
    let summaryBox = document.getElementById('staffBuyerNetSummaryBox');
    if (!summaryBox) {
      summaryBox = document.createElement('div');
      summaryBox.id = 'staffBuyerNetSummaryBox';
      filterBar.parentNode.insertBefore(summaryBox, filterBar);
    }

    if (!isStaffOrAdmin || allPendingOrders.length === 0) {
      summaryBox.classList.add('hidden');
      summaryBox.innerHTML = '';
    } else {
      const grouped = {};
      allPendingOrders.forEach(ord => {
        const buyerKey = String(ord.buyer || '미상').trim();
        if (!grouped[buyerKey]) grouped[buyerKey] = { count: 0, buySum: 0, sellSum: 0 };
        const amt = getOrderTotal(ord);
        grouped[buyerKey].count += 1;
        if (ord.type === '구매 신청') grouped[buyerKey].buySum += amt;
        else grouped[buyerKey].sellSum += amt;
      });

      const cardsHtml = Object.entries(grouped).map(([buyerKey, info]) => {
        const diff = info.buySum - info.sellSum;
        let resultHtml = '';
        if (diff > 0) {
          resultHtml = '<span style="color:#34d399; font-weight:800;">💰 손님 지불: ' + diff.toLocaleString() + '원</span>';
        } else if (diff < 0) {
          resultHtml = '<span style="color:#60a5fa; font-weight:800;">💵 손님 수령: ' + Math.abs(diff).toLocaleString() + '원</span>';
        } else {
          resultHtml = '<span style="color:#fbbf24; font-weight:800;">⚖️ 차액 0원 (상계 완료)</span>';
        }

        return '<div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; background:#09090b; border:1px solid #27272a; border-radius:8px; padding:8px 12px; margin-top:6px; font-size:13px;">' +
          '<div><strong style="color:#ffffff;">👤 ' + escapeHTML(buyerKey) + '</strong> <span style="color:#a1a1aa; font-size:12px;">(총 ' + info.count + '건)</span></div>' +
          '<div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">' +
            '<span style="color:#a1a1aa; font-size:12px;">구매 ' + info.buySum.toLocaleString() + '원 / 판매 ' + info.sellSum.toLocaleString() + '원</span>' +
            resultHtml +
          '</div>' +
        '</div>';
      }).join('');

      summaryBox.className = '';
      summaryBox.style.cssText = 'background:#18181b; border:1px solid #3f3f46; border-left:4px solid #c8a252; border-radius:8px; padding:12px 14px; margin-bottom:12px;';
      summaryBox.innerHTML =
        '<div style="font-size:13px; font-weight:800; color:#fbbf24; margin-bottom:4px;">🧮 [직원 전용] 진행 중인 신청자별 묶음 정산 (상계 자동 계산)</div>' +
        cardsHtml;
    }
  }

  const activeOrders = allPendingOrders.filter(ord => matchesFilter(ord, activeOrderFilter));
  const completedOrders = state.orders.filter(ord => ord.status === '거래완료' && matchesFilter(ord, completedOrderFilter));

  if (activeOrders.length === 0) {
    activeTbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#64748b; padding:24px;">해당 조건에 맞는 진행 중인 거래 신청이 없습니다.</td></tr>';
  } else {
    activeTbody.innerHTML = activeOrders.map(ord => {
      const isMyOrder = myOrderCodes.includes(ord.order_code);
      const safeId = escapeHTML(ord.order_code);

      let statusBadge = '<span class="badge badge-wait">심사대기</span>';
      if (ord.status === '거래승인') statusBadge = '<span class="badge badge-approved">거래승인</span>';
      if (ord.status === '거절') statusBadge = '<span class="badge badge-rejected">거절</span>';

      const canManage = isStaffOrAdmin || (state.currentMerchant && state.currentMerchant.shop_name === ord.shop);
      let actionBtns = '<span style="color:#94a3b8; font-size:12px;">담당자 확인중</span>';

      if (canManage) {
        actionBtns =
          '<div style="display:flex; gap:4px; flex-wrap:wrap;">' +
            '<button class="btn btn-green btn-sm" onclick="updateOrderStatus(\'' + safeId + '\', \'거래승인\')">거래승인</button>' +
            '<button class="btn btn-blue btn-sm" onclick="updateOrderStatus(\'' + safeId + '\', \'거래완료\')">거래완료</button>' +
            '<button class="btn btn-red btn-sm" onclick="updateOrderStatus(\'' + safeId + '\', \'거절\')">거절</button>' +
          '</div>';
      } else if (ord.status === '심사대기') {
        if (isMyOrder) {
          actionBtns = '<button type="button" class="btn btn-red btn-sm" onclick="cancelMyOrder(\'' + safeId + '\')">신청 취소</button>';
        } else {
          actionBtns = '<button type="button" class="btn btn-gray btn-sm" onclick="verifyAndCancelOrder(\'' + safeId + '\')">신청 취소</button>';
        }
      }

      const displayTotal = getOrderTotal(ord);
      const shopBadgeClass = ord.shop === '스토어 직영' ? 'badge-direct' : 'badge-shop';

      return '<tr>' +
        '<td><strong>' + safeId + '</strong>' + (isMyOrder ? ' <span class="badge badge-approved" style="font-size:10px;">내 신청</span>' : '') + '</td>' +
        '<td><span class="badge ' + shopBadgeClass + '">' + escapeHTML(ord.shop) + '</span></td>' +
        '<td>' + formatTypeBadge(ord.type) + '</td>' +
        '<td><strong>' + escapeHTML(ord.item_name) + '</strong> (' + Number(ord.qty) + '개)</td>' +
        '<td>' + formatPriceWithUnitHtml(ord, displayTotal) + '</td>' +
        '<td>' + formatBuyerDisplay(ord.buyer, isMyOrder) + '</td>' +
        '<td>' + formatHandlerDisplay(ord, isMyOrder, false) + '</td>' +
        '<td>' + statusBadge + '</td>' +
        '<td>' + actionBtns + '</td>' +
      '</tr>';
    }).join('');
  }

  if (completedTbody) {
    if (completedOrders.length === 0) {
      completedTbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color:#64748b; padding:24px;">해당 조건에 맞는 완료된 거래 내역이 없습니다.</td></tr>';
    } else {
      completedTbody.innerHTML = completedOrders.map(ord => {
        const isMyOrder = myOrderCodes.includes(ord.order_code);
        const displayTotal = getOrderTotal(ord);
        const shopBadgeClass = ord.shop === '스토어 직영' ? 'badge-direct' : 'badge-shop';

        return '<tr>' +
          '<td><strong>' + escapeHTML(ord.order_code) + '</strong>' + (isMyOrder ? ' <span class="badge badge-approved" style="font-size:10px;">내 신청</span>' : '') + '</td>' +
          '<td><span class="badge ' + shopBadgeClass + '">' + escapeHTML(ord.shop) + '</span></td>' +
          '<td>' + formatTypeBadge(ord.type) + '</td>' +
          '<td><strong>' + escapeHTML(ord.item_name) + '</strong> (' + Number(ord.qty) + '개)</td>' +
          '<td>' + formatPriceWithUnitHtml(ord, displayTotal) + '</td>' +
          '<td>' + formatBuyerDisplay(ord.buyer, isMyOrder) + '</td>' +
          '<td>' + formatHandlerDisplay(ord, isMyOrder, true) + '</td>' +
          '<td><span class="badge badge-done">거래완료</span></td>' +
        '</tr>';
      }).join('');
    }
  }
}


// =========================================================
// 6. 직원 근무 단말기 & 회사 계좌 입금 정산
// =========================================================
function revealStaffCodeTemporarily(mgrId, realCode) {
  const el = document.getElementById('staff-code-mask-' + mgrId);
  if (!el) return;
  el.textContent = realCode;
  el.style.color = '#dc2626';
  el.style.fontWeight = '800';

  if (revealTimers[mgrId]) clearTimeout(revealTimers[mgrId]);
  revealTimers[mgrId] = setTimeout(() => {
    const target = document.getElementById('staff-code-mask-' + mgrId);
    if (target) {
      target.textContent = 'STF-●●●●-●●●●';
      target.style.color = '#334155';
      target.style.fontWeight = '600';
    }
  }, 5000);
}

function copyStaffCodeSilently(realCode, name) {
  navigator.clipboard.writeText(realCode);
  showToastAlert('보안 코드 복사 완료', '[' + escapeHTML(name) + '] 직원의 12자리 보안 코드가 클립보드에 안전하게 복사되었습니다.');
}

function switchStaffTerminalTab(tabName) {
  activeStaffTab = tabName;
  const stockContent = document.getElementById('staffStockTabContent');
  const settlementContent = document.getElementById('staffSettlementTabContent');
  const stockBtn = document.getElementById('staffTabStockBtn');
  const settlementBtn = document.getElementById('staffTabSettlementBtn');

  if (!stockContent || !settlementContent) return;

  if (tabName === 'settlement') {
    stockContent.classList.add('hidden');
    settlementContent.classList.remove('hidden');
    if (stockBtn) stockBtn.className = 'btn btn-gray btn-sm';
    if (settlementBtn) settlementBtn.className = 'btn btn-dark btn-sm';
    renderStaffPersonalSettlement();
  } else {
    settlementContent.classList.add('hidden');
    stockContent.classList.remove('hidden');
    if (stockBtn) stockBtn.className = 'btn btn-dark btn-sm';
    if (settlementBtn) settlementBtn.className = 'btn btn-gray btn-sm';
  }
}

function getCompanyDepositRate() {
  const saved = localStorage.getItem('vb_company_deposit_rate');
  const parsed = saved !== null ? parseFloat(saved) : 90;
  return Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 90;
}

function canEditCompanyDepositRate() {
  if (state.adminCodeToken) return true;
  const role = state.currentStaff?.role || '';
  return role.includes('지배인') || role.includes('매니저');
}

async function handleCompanyDepositRateChange(val) {
  if (!canEditCompanyDepositRate()) {
    alert('회사 입금 비율은 총괄관리자, 총괄지배인, 매니저 직책만 변경할 수 있습니다.');
    renderStaffPersonalSettlement();
    return;
  }
  const num = Math.min(100, Math.max(0, parseFloat(val) || 0));
  localStorage.setItem('vb_company_deposit_rate', String(num));
  renderStaffPersonalSettlement();
  const adminDepositInput = document.getElementById('adminCompanyDepositRateInput');
  if (adminDepositInput) adminDepositInput.value = num;
  renderAdminDepositSummary();

  await db.from('store_settings').upsert({
    key: 'company_deposit_rate',
    value: String(num)
  });
}

function renderStaffPersonalSettlement() {
  if (!state.currentStaff) return;

  const rate = getCompanyDepositRate();
  const keepRate = Math.max(0, 100 - rate);
  const canEdit = canEditCompanyDepositRate();

  const rateInput = document.getElementById('staffCompanyDepositRateInput');
  const hintEl = document.getElementById('staffDepositRateHint');
  if (rateInput) {
    rateInput.value = rate;
    rateInput.disabled = !canEdit;
    rateInput.style.background = canEdit ? '#ffffff' : '#f1f5f9';
    rateInput.style.cursor = canEdit ? 'text' : 'not-allowed';
  }
  if (hintEl) {
    hintEl.textContent = canEdit
      ? '※ 총괄관리자/지배인/매니저 권한으로 회사 입금 비율을 직접 조정할 수 있습니다.'
      : `※ 현재 설정된 회사 입금 비율(${rate}%)이 자동 적용됩니다. (비율 수정: 관리자/지배인/매니저 전용)`;
  }

  const getOrderTotal = (ord) => {
    if (Number(ord.total_price) > 0) return Number(ord.total_price);
    const matchedItem = state.items.find(i => i.shop === ord.shop && i.name === ord.item_name);
    if (!matchedItem) return 0;
    const unit = ord.type === '구매 신청' ? Number(matchedItem.sell_price) : Number(matchedItem.buy_price);
    return unit * Number(ord.qty);
  };

  const staffName = state.currentStaff.name.trim();
  const myCompletedSales = state.orders.filter(ord =>
    ord.status === '거래완료' &&
    !ord.settled &&
    ord.type === '구매 신청' &&
    ord.handler_name &&
    ord.handler_name.includes(staffName)
  );

  let totalSales = 0;
  let totalDeposit = 0;

  const rowsHtml = myCompletedSales.map(ord => {
    const amount = getOrderTotal(ord);
    const deposit = Math.floor(amount * (rate / 100));
    totalSales += amount;
    totalDeposit += deposit;

    return '<tr>' +
      '<td><strong>' + escapeHTML(ord.order_code) + '</strong></td>' +
      '<td><strong>' + escapeHTML(ord.item_name) + '</strong> (' + Number(ord.qty) + '개)</td>' +
      '<td>' + escapeHTML(ord.buyer) + '</td>' +
      '<td><strong>' + amount.toLocaleString() + '원</strong></td>' +
      '<td style="color:#60a5fa; font-weight:700;">' + deposit.toLocaleString() + '원</td>' +
      '<td><span class="badge badge-done">미정산(완료)</span></td>' +
      '</tr>';
  }).join('');

  const totalKeep = totalSales - totalDeposit;

  if (document.getElementById('staffMyTotalSales')) document.getElementById('staffMyTotalSales').textContent = `${totalSales.toLocaleString()}원`;
  if (document.getElementById('staffMySalesCount')) document.getElementById('staffMySalesCount').textContent = `완료 ${myCompletedSales.length}건`;
  if (document.getElementById('staffCompanyDepositLabel')) document.getElementById('staffCompanyDepositLabel').textContent = `회사 계좌 입금액 (${rate}%)`;
  if (document.getElementById('staffCompanyDepositAmount')) document.getElementById('staffCompanyDepositAmount').textContent = `${totalDeposit.toLocaleString()}원`;
  if (document.getElementById('staffMyKeepLabel')) document.getElementById('staffMyKeepLabel').textContent = `본인 수령분 (${keepRate}%)`;
  if (document.getElementById('staffMyKeepAmount')) document.getElementById('staffMyKeepAmount').textContent = `${totalKeep.toLocaleString()}원`;

  const tbody = document.getElementById('staffMyCompletedSalesBody');
  if (tbody) {
    tbody.innerHTML = myCompletedSales.length > 0
      ? rowsHtml
      : '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:18px;">정산 대기 중인 본인의 판매 완료 내역이 없습니다.</td></tr>';
  }
}


function copyStaffDepositReport() {
  if (!state.currentStaff) return;
  const rate = getCompanyDepositRate();
  const totalSales = document.getElementById('staffMyTotalSales')?.textContent || '0원';
  const countText = document.getElementById('staffMySalesCount')?.textContent || '완료 0건';
  const depositAmt = document.getElementById('staffCompanyDepositAmount')?.textContent || '0원';
  const keepAmt = document.getElementById('staffMyKeepAmount')?.textContent || '0원';
  const dateStr = new Date().toLocaleDateString('ko-KR');

  const text = [
    `💼 **[반타블랙 스토어] 개인 판매 정산 및 회사 입금 보고 (${dateStr})**`,
    `• 담당자: [${state.currentStaff.role}] ${state.currentStaff.name}`,
    `• 내 판매 완료 총액: ${totalSales} (${countText})`,
    `• 회사 계좌 입금액 (${rate}%): **${depositAmt}**`,
    `• 본인 수수료 보유분 (${100 - rate}%): ${keepAmt}`
  ].join('\n');

  navigator.clipboard.writeText(text).then(() => {
    showToastAlert('입금 정산 내역 복사 완료', '디스코드 정산 채널에 <strong>Ctrl + V</strong>로 바로 붙여넣기 하실 수 있습니다.');
  });
}

function renderStaffWorkPanel() {
  const panel = document.getElementById('staffWorkPanel');
  if (!panel) return;
  if (!state.currentStaff) {
    panel.classList.add('hidden');
    return;
  }

  const latest = state.managers.find(m => Number(m.id) === Number(state.currentStaff.id)) || state.currentStaff;
  state.currentStaff = latest;
  const working = latest.is_working !== false;

  document.getElementById('staffPanelInfo').textContent = `[${latest.role}] ${latest.name} 님`;
  document.getElementById('staffPanelStatusBadge').innerHTML = working
    ? `<span class="badge badge-approved">현재 출근 (근무 가능)</span>`
    : `<span class="badge badge-rejected">현재 퇴근 상태</span>`;

  const toggleBtn = document.getElementById('staffToggleWorkBtn');
  if (toggleBtn) {
    toggleBtn.textContent = working ? '퇴근하기' : '출근하기';
    toggleBtn.className = working ? 'btn btn-gray btn-sm' : 'btn btn-green btn-sm';
  }

  const stockTbody = document.getElementById('staffItemStockTableBody');
  if (stockTbody) {
    stockTbody.innerHTML = state.items.map(item =>
      '<tr>' +
      '<td><span class="badge badge-floor">' + escapeHTML(item.floor) + '</span></td>' +
      '<td><strong>' + escapeHTML(item.name) + '</strong></td>' +
      '<td style="color:#64748b; font-size:13px;">' + escapeHTML(item.description) + '</td>' +
      '<td>' +
        '<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">' +
          '<strong style="min-width:60px; color:#0f172a;">' + Number(item.stock).toLocaleString() + '개</strong>' +
          '<input type="number" id="stock-delta-' + Number(item.id) + '" class="inline-input" min="1" placeholder="수량" style="width:72px;" />' +
          '<button type="button" class="btn btn-green btn-sm" onclick="adjustItemStock(' + Number(item.id) + ', 1)">+ 입고</button>' +
          '<button type="button" class="btn btn-red btn-sm" onclick="adjustItemStock(' + Number(item.id) + ', -1)">- 출고</button>' +
        '</div>' +
      '</td>' +
      '</tr>'
    ).join('');

    ensureStockLogAccordion(stockTbody);
  }

  switchStaffTerminalTab(activeStaffTab);
}

let isStockLogOpen = false;

function ensureStockLogAccordion(stockTbody) {
  const tableEl = stockTbody.closest('table');
  if (!tableEl) return;

  let wrap = document.getElementById('staffStockLogAccordionWrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'staffStockLogAccordionWrap';
    wrap.style.cssText = 'margin-top:16px; border-top:1px solid #e2e8f0; padding-top:14px;';
    wrap.innerHTML =
      '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">' +
        '<span style="font-size:13px; color:#64748b;">※ 입고/출고 버튼 사용 시 담당자 및 변동 내역이 자동 기록됩니다.</span>' +
        '<button type="button" id="toggleStockLogBtn" class="btn btn-gray btn-sm" onclick="toggleStockLogPanel()">📋 최근 입출고 내역 보기 (최근 30건)</button>' +
      '</div>' +
      '<div id="staffStockLogPanel" class="hidden" style="margin-top:12px; overflow-x:auto;">' +
        '<table style="width:100%; border-collapse:collapse; font-size:13px;">' +
          '<thead>' +
            '<tr style="background:#f8fafc;">' +
              '<th>일시</th>' +
              '<th>품목명</th>' +
              '<th>구분</th>' +
              '<th>변동 수량</th>' +
              '<th>재고 변화</th>' +
              '<th>담당 직원</th>' +
            '</tr>' +
          '</thead>' +
          '<tbody id="staffStockLogTableBody">' +
            '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:16px;">내역을 불러오는 중...</td></tr>' +
          '</tbody>' +
        '</table>' +
      '</div>';
    tableEl.parentNode.appendChild(wrap);
  }
}

async function toggleStockLogPanel() {
  isStockLogOpen = !isStockLogOpen;
  const panel = document.getElementById('staffStockLogPanel');
  const btn = document.getElementById('toggleStockLogBtn');
  if (panel) panel.classList.toggle('hidden', !isStockLogOpen);
  if (btn) {
    btn.textContent = isStockLogOpen
      ? '🔼 최근 입출고 내역 접기'
      : '📋 최근 입출고 내역 보기 (최근 30건)';
  }
  if (isStockLogOpen) {
    await loadAndRenderStockLogs();
  }
}

async function loadAndRenderStockLogs() {
  const tbody = document.getElementById('staffStockLogTableBody');
  if (!tbody) return;

  const { data, error } = await db
    .from('stock_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#dc2626; padding:16px;">조회 실패: ' + escapeHTML(error.message) + '</td></tr>';
    return;
  }

  if (!data || data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:16px;">기록된 입출고 내역이 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = data.map(row => {
    const dt = row.created_at
      ? new Date(row.created_at).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '-';
    const isIn = row.action_type === '입고';
    const badgeHtml = isIn
      ? '<span class="badge badge-approved">+ 입고</span>'
      : '<span class="badge badge-rejected">- 출고</span>';
    const deltaText = (isIn ? '+' : '-') + Math.abs(Number(row.delta)).toLocaleString() + '개';
    const stockFlow = Number(row.prev_stock).toLocaleString() + '개 → <strong>' + Number(row.next_stock).toLocaleString() + '개</strong>';

    return '<tr>' +
      '<td style="color:#64748b;">' + escapeHTML(dt) + '</td>' +
      '<td><strong>' + escapeHTML(row.item_name) + '</strong></td>' +
      '<td>' + badgeHtml + '</td>' +
      '<td style="font-weight:700; color:' + (isIn ? '#059669' : '#dc2626') + ';">' + deltaText + '</td>' +
      '<td>' + stockFlow + '</td>' +
      '<td>' + escapeHTML(row.staff_name) + '</td>' +
      '</tr>';
  }).join('');
}

async function adjustItemStock(itemId, sign) {
  const item = state.items.find(i => Number(i.id) === Number(itemId));
  if (!item) return;

  const inputEl = document.getElementById('stock-delta-' + Number(itemId));
  const delta = parseInt(inputEl?.value, 10);
  if (!delta || delta <= 0) {
    alert('입고 또는 출고할 수량을 1 이상 입력해 주세요.');
    if (inputEl) inputEl.focus();
    return;
  }

  const currentStock = Number(item.stock) || 0;
  if (sign < 0 && delta > currentStock) {
    alert(`현재 재고(${currentStock}개)보다 많은 수량을 출고할 수 없습니다.`);
    return;
  }

  const nextStock = Math.max(0, currentStock + (sign * delta));
  const { error } = await db.from('items').update({ stock: nextStock }).eq('id', Number(itemId));
  if (error) {
    alert('재고 반영 실패: ' + error.message);
    return;
  }

  const actorName = state.currentStaff
    ? `${state.currentStaff.name} (${state.currentStaff.role})`
    : (state.adminCodeToken ? '총괄 관리자' : '미확인 직원');

  await db.from('stock_logs').insert({
    item_id: Number(item.id),
    item_name: item.name,
    action_type: sign > 0 ? '입고' : '출고',
    delta: delta,
    prev_stock: currentStock,
    next_stock: nextStock,
    staff_name: actorName
  });

  if (inputEl) inputEl.value = '';
  await fetchSurfaceData();
  if (isStockLogOpen) {
    await loadAndRenderStockLogs();
  }

  const actionLabel = sign > 0 ? '입고(+)' : '출고(-)';
  showToastAlert(
    `재고 ${actionLabel} 완료`,
    `<strong>${escapeHTML(item.name)}</strong>: ${currentStock.toLocaleString()}개 → <strong>${nextStock.toLocaleString()}개</strong>`
  );
}



async function toggleOwnStaffStatus() {
  if (!state.currentStaff || !state.staffCodeToken) return;
  const deviceToken = getOrCreateDeviceToken();

  const { data: newStatus, error } = await db.rpc('staff_toggle_own_status', {
    p_staff_code: state.staffCodeToken,
    p_device_token: deviceToken
  });

  if (error) {
    alert('근무 상태 변경 실패: ' + error.message);
    return;
  }

  await fetchSurfaceData();
  showReceipt(
    newStatus ? '출근 처리 완료' : '퇴근 처리 완료',
    `<strong>${escapeHTML(state.currentStaff.name)}</strong>님의 상태가 <strong>${newStatus ? '출근(근무 가능)' : '퇴근'}</strong>으로 변경되었습니다.`
  );
}

// =========================================================
// 7. 총괄 관리자 & 지배인 정산 / 인사 / 시세 / 주문 처리
// =========================================================
const RANK_INCENTIVE_RATES = {
  '스토어 수습사원': 2,
  '원자재관 영업사원': 3,
  '가공관 영업사원': 3,
  '명품관 영업사원': 3,
  '스토어 직영 매니저': 5,
  '스토어 총괄 지배인': 8
};

const STAFF_ROLE_OPTIONS = [
  '스토어 수습사원',
  '원자재관 영업사원',
  '가공관 영업사원',
  '명품관 영업사원',
  '스토어 직영 매니저',
  '스토어 총괄 지배인'
];

function getStaffIncentiveRate(role, fallbackRate) {
  if (!role) return fallbackRate;
  if (RANK_INCENTIVE_RATES[role] !== undefined) return RANK_INCENTIVE_RATES[role];
  if (role.includes('지배인')) return 8;
  if (role.includes('매니저')) return 5;
  if (role.includes('영업사원')) return 3;
  if (role.includes('수습')) return 2;
  return fallbackRate;
}

let adminSettlementPeriodFilter = 'UNSETTLED';

function setAdminSettlementPeriodFilter(periodKey) {
  adminSettlementPeriodFilter = periodKey;
  renderAdminDepositSummary();
  renderAdminSettlementStats();
}

function getFilteredCompletedOrdersForAdmin() {
  const completed = state.orders.filter(o => o.status === '거래완료');
  const now = new Date();

  if (adminSettlementPeriodFilter === 'UNSETTLED') {
    return completed.filter(o => !o.settled);
  }
  if (adminSettlementPeriodFilter === 'LAST_7_DAYS') {
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return completed.filter(o => o.created_at && new Date(o.created_at) >= sevenDaysAgo);
  }
  if (adminSettlementPeriodFilter === 'THIS_WEEK') {
    const day = now.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday, 0, 0, 0);
    return completed.filter(o => o.created_at && new Date(o.created_at) >= monday);
  }
  return completed;
}

function getSettlementPeriodLabel() {
  switch (adminSettlementPeriodFilter) {
    case 'UNSETTLED': return '미정산 주간 내역';
    case 'LAST_7_DAYS': return '최근 7일 내역';
    case 'THIS_WEEK': return '이번 주(월~일) 내역';
    default: return '전체 누적 내역';
  }
}

function ensureAdminSettlementFilterBar() {
  const salesEl = document.getElementById('statTotalSales');
  if (!salesEl) return;
  const statsGrid = salesEl.closest('div[style*="display:grid"]') || salesEl.parentElement?.parentElement;
  if (!statsGrid || !statsGrid.parentElement) return;

  let bar = document.getElementById('adminSettlementPeriodBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'adminSettlementPeriodBar';
    statsGrid.parentElement.insertBefore(bar, statsGrid);
  }

  const unsettledCount = state.orders.filter(o => o.status === '거래완료' && !o.settled).length;
  const tabs = [
    { key: 'UNSETTLED', label: '📌 미정산 내역만 (' + unsettledCount + '건)' },
    { key: 'LAST_7_DAYS', label: '📅 최근 7일' },
    { key: 'THIS_WEEK', label: '🗓️ 이번 주 (월~일)' },
    { key: 'ALL', label: '📊 전체 누적' }
  ];

  const tabsHtml = tabs.map(t => {
    const active = adminSettlementPeriodFilter === t.key;
    return '<button type="button" class="' + (active ? 'btn btn-gold btn-sm' : 'btn btn-gray btn-sm') + '" onclick="setAdminSettlementPeriodFilter(\'' + t.key + '\')">' + t.label + '</button>';
  }).join('');

  const closeBtnHtml = unsettledCount > 0
    ? '<button type="button" class="btn btn-green btn-sm" onclick="closeWeeklySettlement(this)">✅ 미정산 ' + unsettledCount + '건 정산 마감 (0원 초기화)</button>'
    : '<button type="button" class="btn btn-gray btn-sm" disabled>✅ 마감할 미정산 건 없음</button>';

  bar.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#09090b; border:1px solid #27272a; border-radius:8px; padding:10px 12px; margin-bottom:14px;';
  bar.innerHTML =
    '<div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">' + tabsHtml + '</div>' +
    '<div>' + closeBtnHtml + '</div>';
}

async function closeWeeklySettlement(btn) {
  const unsettledOrders = state.orders.filter(o => o.status === '거래완료' && !o.settled);
  if (unsettledOrders.length === 0) {
    alert('현재 정산 마감할 미정산 거래완료 내역이 없습니다.');
    return;
  }

  const msg =
    '현재 미정산 거래완료 내역 총 [' + unsettledOrders.length + '건]을 정산 마감 처리하시겠습니까?\n\n' +
    '• 관리자 정산판과 직원 단말기의 미정산 금액이 0원으로 초기화됩니다.\n' +
    '• 외부 손님용 \'거래완료 현황\' 및 과거 매출 데이터는 삭제되지 않고 안전하게 유지됩니다.';

  if (!confirm(msg)) return;

  if (btn) btn.disabled = true;
  try {
    const ids = unsettledOrders.map(o => o.id);
    const { error } = await db.rpc('manage_order_secure', {
      p_admin_code: getHrAuthToken(),
      p_staff_code: state.staffCodeToken || '',
      p_action: 'SETTLE_WEEKLY',
      p_order_ids: ids
    });

    if (error) {
      alert('정산 마감 처리 실패: ' + error.message);
      return;
    }

    adminSettlementPeriodFilter = 'UNSETTLED';
    await fetchSurfaceData();
    showReceipt(
      '주간 정산 마감 완료',
      '총 <strong>' + unsettledOrders.length + '건</strong>의 거래가 정산 마감 처리되었습니다.<br>정산판이 0원부터 새롭게 시작되며, 과거 내역은 <strong>[최근 7일 / 전체 누적]</strong> 탭에서 언제든 다시 조회할 수 있습니다.'
    );
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderAdminDepositSummary() {
  const filterSelect = document.getElementById('adminDepositStaffFilter');
  const rate = getCompanyDepositRate();
  const keepRate = Math.max(0, 100 - rate);

  if (filterSelect) {
    const prevVal = filterSelect.value || 'ALL';
    const optionsHtml = ['<option value="ALL">전체 담당자 합산</option>']
      .concat(state.managers.map(m => '<option value="' + escapeHTML(m.name) + '">[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + '</option>'))
      .join('');
    filterSelect.innerHTML = optionsHtml;
    filterSelect.value = [...filterSelect.options].some(o => o.value === prevVal) ? prevVal : 'ALL';
  }

  const selectedStaff = filterSelect ? filterSelect.value : 'ALL';
  const getOrderTotal = (ord) => {
    if (Number(ord.total_price) > 0) return Number(ord.total_price);
    const matchedItem = state.items.find(i => i.shop === ord.shop && i.name === ord.item_name);
    if (!matchedItem) return 0;
    const unit = ord.type === '구매 신청' ? Number(matchedItem.sell_price) : Number(matchedItem.buy_price);
    return unit * Number(ord.qty);
  };

  const baseCompleted = getFilteredCompletedOrdersForAdmin();
  const targetOrders = baseCompleted.filter(ord => {
    if (ord.type !== '구매 신청') return false;
    if (selectedStaff === 'ALL') return true;
    return ord.handler_name && ord.handler_name.includes(selectedStaff);
  });

  let totalSales = 0;
  let totalDeposit = 0;
  targetOrders.forEach(ord => {
    const amt = getOrderTotal(ord);
    totalSales += amt;
    totalDeposit += Math.floor(amt * (rate / 100));
  });
  const totalKeep = totalSales - totalDeposit;

  if (document.getElementById('adminDepTotalSales')) document.getElementById('adminDepTotalSales').textContent = totalSales.toLocaleString() + '원';
  if (document.getElementById('adminDepSalesCount')) document.getElementById('adminDepSalesCount').textContent = '완료 ' + targetOrders.length + '건';
  if (document.getElementById('adminDepCompanyLabel')) document.getElementById('adminDepCompanyLabel').textContent = '회사 계좌 입금액 (' + rate + '%)';
  if (document.getElementById('adminDepCompanyAmount')) document.getElementById('adminDepCompanyAmount').textContent = totalDeposit.toLocaleString() + '원';
  if (document.getElementById('adminDepKeepLabel')) document.getElementById('adminDepKeepLabel').textContent = '직원 수수료 보유분 (' + keepRate + '%)';
  if (document.getElementById('adminDepKeepAmount')) document.getElementById('adminDepKeepAmount').textContent = totalKeep.toLocaleString() + '원';
}

function copyAdminDepositReport() {
  const filterSelect = document.getElementById('adminDepositStaffFilter');
  const targetLabel = filterSelect && filterSelect.selectedIndex >= 0
    ? filterSelect.options[filterSelect.selectedIndex].text
    : '전체 담당자 합산';
  const rate = getCompanyDepositRate();
  const totalSales = document.getElementById('adminDepTotalSales')?.textContent || '0원';
  const countText = document.getElementById('adminDepSalesCount')?.textContent || '완료 0건';
  const depositAmt = document.getElementById('adminDepCompanyAmount')?.textContent || '0원';
  const keepAmt = document.getElementById('adminDepKeepAmount')?.textContent || '0원';
  const dateStr = new Date().toLocaleDateString('ko-KR');
  const periodLabel = getSettlementPeriodLabel();

  const text = [
    '🏦 **[반타블랙 스토어] 회사 계좌 입금 정산 보고 (' + dateStr + ' · ' + periodLabel + ')**',
    '• 정산 대상: ' + targetLabel,
    '• 판매 완료 총액: ' + totalSales + ' (' + countText + ')',
    '• 회사 계좌 입금액 (' + rate + '%): **' + depositAmt + '**',
    '• 직원 수수료 보유분 (' + (100 - rate) + '%): ' + keepAmt
  ].join('\n');

  navigator.clipboard.writeText(text).then(() => {
    showToastAlert('입금 정산 보고 복사 완료', '디스코드 채널에 <strong>Ctrl + V</strong>로 바로 붙여넣기 하실 수 있습니다.');
  });
}
function renderAdminSettlementStats() {
  ensureAdminSettlementFilterBar();

  const salesEl = document.getElementById('statTotalSales');
  const purchasesEl = document.getElementById('statTotalPurchases');
  const netEl = document.getElementById('statNetProfit');
  const statsBody = document.getElementById('adminStaffStatsBody');
  if (!salesEl || !statsBody) return;

  const basis = document.getElementById('incentiveBasisSelect')?.value || 'total';
  const defaultRate = Math.max(0, parseFloat(document.getElementById('incentiveRateInput')?.value) || 3);
  const perOrderBonus = Math.max(0, parseInt(document.getElementById('perOrderBonusInput')?.value, 10) || 0);

  const getOrderTotal = (ord) => {
    if (Number(ord.total_price) > 0) return Number(ord.total_price);
    const matchedItem = state.items.find(i => i.shop === ord.shop && i.name === ord.item_name);
    if (!matchedItem) return 0;
    const unit = ord.type === '구매 신청' ? Number(matchedItem.sell_price) : Number(matchedItem.buy_price);
    return unit * Number(ord.qty);
  };

  const completed = getFilteredCompletedOrdersForAdmin();
  let totalSales = 0, salesCount = 0, totalPurchases = 0, purchaseCount = 0;
  const staffMap = {};

  completed.forEach(ord => {
    const amount = getOrderTotal(ord);
    const isSale = ord.type === '구매 신청';
    if (isSale) { totalSales += amount; salesCount++; }
    else { totalPurchases += amount; purchaseCount++; }

    const handler = (ord.handler_name && ord.handler_name.trim()) ? ord.handler_name.trim() : '미배정 / 직접처리';
    if (!staffMap[handler]) staffMap[handler] = { count: 0, sales: 0, purchases: 0 };
    staffMap[handler].count++;
    if (isSale) staffMap[handler].sales += amount;
    else staffMap[handler].purchases += amount;
  });

  const netProfit = totalSales - totalPurchases;
  salesEl.textContent = totalSales.toLocaleString() + '원';
  document.getElementById('statSalesCount').textContent = '완료 ' + salesCount + '건';
  purchasesEl.textContent = totalPurchases.toLocaleString() + '원';
  document.getElementById('statPurchaseCount').textContent = '완료 ' + purchaseCount + '건';
  netEl.textContent = (netProfit >= 0 ? '+' : '') + netProfit.toLocaleString() + '원';
  netEl.style.color = netProfit >= 0 ? '#60a5fa' : '#f87171';
  document.getElementById('statTotalCount').textContent = '조회 완료 거래 ' + completed.length + '건';

  const staffEntries = Object.entries(staffMap).sort((a, b) => (b[1].sales + b[1].purchases) - (a[1].sales + a[1].purchases));
  if (staffEntries.length === 0) {
    statsBody.innerHTML = '<' + 'tr><' + 'td colspan="6" style="text-align:center; color:#64748b; padding:16px;">해당 조건에 집계할 거래완료 내역이 없습니다.<' + '/td><' + '/tr>';
    const payrollEl = document.getElementById('statTotalPayroll');
    if (payrollEl) payrollEl.textContent = '0원';
    initSettlementCopyButton();
    return;
  }

  const managerList = (state.adminManagers && state.adminManagers.length > 0) ? state.adminManagers : state.managers;
  let totalPayroll = 0;

  statsBody.innerHTML = staffEntries.map(([name, data]) => {
    const totalHandled = data.sales + data.purchases;
    const baseAmount = basis === 'sales' ? data.sales : totalHandled;
    const isUnassigned = name === '미배정 / 직접처리';

    const matchedMgr = managerList.find(m => name.includes(m.name));
    const staffRole = matchedMgr ? matchedMgr.role : '';
    const appliedRate = isUnassigned ? 0 : getStaffIncentiveRate(staffRole, defaultRate);
    const estimatedPay = isUnassigned ? 0 : Math.floor(baseAmount * (appliedRate / 100)) + (data.count * perOrderBonus);
    totalPayroll += estimatedPay;

    const rankBadge = isUnassigned
      ? ''
      : '<' + 'div style="font-size:11px; color:#b48a3e; font-weight:700; margin-top:2px;">' + escapeHTML(staffRole || '직급 미지정') + ' (' + appliedRate + '%)<' + '/div>';

    return '<' + 'tr>' +
      '<' + 'td><' + 'strong>' + escapeHTML(name) + '<' + '/strong>' + rankBadge + '<' + '/td>' +
      '<' + 'td>' + data.count + '건<' + '/td>' +
      '<' + 'td style="color:#34d399;">+' + data.sales.toLocaleString() + '원<' + '/td>' +
      '<' + 'td style="color:#f87171;">-' + data.purchases.toLocaleString() + '원<' + '/td>' +
      '<' + 'td><' + 'strong>' + totalHandled.toLocaleString() + '원<' + '/strong><' + '/td>' +
      '<' + 'td style="background:rgba(250,204,21,0.12);"><' + 'strong style="color:#fbbf24;">' + estimatedPay.toLocaleString() + '원<' + '/strong><' + '/td>' +
    '<' + '/tr>';
  }).join('');

  const payrollEl = document.getElementById('statTotalPayroll');
  if (payrollEl) payrollEl.textContent = totalPayroll.toLocaleString() + '원';
  initSettlementCopyButton();
}

function initSettlementCopyButton() {
  if (document.getElementById('copySettlementBtn')) return;
  const headings = document.querySelectorAll('#adminSection h4');
  let targetHeading = null;
  headings.forEach(el => {
    if (el.textContent.includes('담당자별 거래 실적')) targetHeading = el;
  });
  if (targetHeading) {
    targetHeading.style.display = 'flex';
    targetHeading.style.justifyContent = 'space-between';
    targetHeading.style.alignItems = 'center';
    targetHeading.style.flexWrap = 'wrap';
    targetHeading.style.gap = '8px';

    const copyBtn = document.createElement('button');
    copyBtn.id = 'copySettlementBtn';
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-dark btn-sm';
    copyBtn.innerHTML = '📋 디스코드용 정산 내역 복사';
    copyBtn.onclick = copySettlementToClipboard;
    targetHeading.appendChild(copyBtn);
  }
}

function copySettlementToClipboard() {
  const totalSales = document.getElementById('statTotalSales')?.textContent || '0원';
  const salesCount = document.getElementById('statSalesCount')?.textContent || '완료 0건';
  const totalPurchases = document.getElementById('statTotalPurchases')?.textContent || '0원';
  const purchaseCount = document.getElementById('statPurchaseCount')?.textContent || '완료 0건';
  const netProfit = document.getElementById('statNetProfit')?.textContent || '0원';
  const totalCount = document.getElementById('statTotalCount')?.textContent || '총 완료 거래 0건';
  const totalPayroll = document.getElementById('statTotalPayroll')?.textContent || '0원';
  const dateStr = new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const periodLabel = getSettlementPeriodLabel();

  const rows = document.querySelectorAll('#adminStaffStatsBody tr');
  const staffLines = [];
  rows.forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length < 6) return;
    const strongName = tds[0].querySelector('strong')?.textContent.trim() || '';
    const rankInfo = tds[0].querySelector('div')?.textContent.trim() || '';
    const count = tds[1].textContent.trim();
    const totalHandled = tds[4].textContent.trim();
    const pay = tds[5].textContent.trim();
    const label = rankInfo ? strongName + ' [' + rankInfo + ']' : strongName;
    staffLines.push('• ' + label + ' : ' + count + ' / 총 취급 ' + totalHandled + ' ➔ 급여 ' + pay);
  });

  const staffSection = staffLines.length > 0 ? staffLines.join('\n') : '• 집계된 완료 거래 내역이 없습니다.';
  const reportText = [
    '📊 **[반타블랙 스토어] 정산 및 급여 내역 (' + dateStr + ' · ' + periodLabel + ')**',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '💰 **총 판매 매출:** ' + totalSales + ' (' + salesCount + ')',
    '📦 **총 매입 지출:** ' + totalPurchases + ' (' + purchaseCount + ')',
    '📈 **스토어 순수익:** ' + netProfit + ' (' + totalCount + ')',
    '💵 **총 지급 예정 급여:** ' + totalPayroll,
    '━━━━━━━━━━━━━━━━━━━━━━',
    '👤 **담당자별 실적 및 지급 급여**',
    staffSection
  ].join('\n');

  navigator.clipboard.writeText(reportText).then(() => {
    showToastAlert('정산 내역 복사 완료', '디스코드나 공지창에 <strong>Ctrl + V</strong>로 바로 붙여넣기 하실 수 있습니다.');
  });
}

// =========================================================
// 8. 관리자 패널 렌더링, 인사 발령, 시세 및 주문 처리
// =========================================================
function getHrAuthToken() {
  if (state.adminCodeToken) return state.adminCodeToken;
  const role = state.currentStaff?.role || '';
  if (role.includes('지배인') || role.includes('매니저')) {
    return state.staffCodeToken || '';
  }
  return '';
}

function canManageTopHr() {
  if (state.adminCodeToken) return true;
  const role = state.currentStaff?.role || '';
  return role.includes('지배인');
}

function buildManagerRoleDropdown(manager) {
  const currentRole = manager.role || '';
  if (!canManageTopHr()) {
    return '<span class="badge badge-direct">' + escapeHTML(currentRole) + '</span>';
  }

  const hasCurrent = STAFF_ROLE_OPTIONS.includes(currentRole);
  const optionsList = hasCurrent ? STAFF_ROLE_OPTIONS : [currentRole, ...STAFF_ROLE_OPTIONS];

  const optionsHtml = optionsList
    .filter(r => r && r.trim() !== '')
    .map(r => '<option value="' + escapeHTML(r) + '" ' + (r === currentRole ? 'selected' : '') + '>' + escapeHTML(r) + '</option>')
    .join('');

  return '<select class="inline-input" style="min-width: 145px; font-weight: 600;" ' +
    'data-prev-role="' + escapeHTML(currentRole) + '" ' +
    'onchange="handleManagerRoleDropdownChange(' + Number(manager.id) + ', this)">' +
    optionsHtml +
    '<option value="__CUSTOM__">✏️ 직접 입력...</option>' +
    '</select>';
}

async function handleManagerRoleDropdownChange(managerId, selectEl) {
  const prevRole = selectEl.getAttribute('data-prev-role') || '';
  let nextRole = selectEl.value;
  const authToken = getHrAuthToken();

  if (!authToken || !canManageTopHr()) {
    alert('직책 변경은 총괄 관리자 또는 총괄 지배인만 가능합니다.');
    selectEl.value = prevRole;
    return;
  }

  if (nextRole === '__CUSTOM__') {
    const input = prompt('변경할 새 직책을 직접 입력해 주세요:', prevRole);
    if (!input || input.trim() === '' || input.trim() === prevRole) {
      selectEl.value = prevRole;
      return;
    }
    nextRole = input.trim();
  }

  if (nextRole === prevRole) return;
  if (!confirm('직책을 [' + prevRole + ']에서 [' + nextRole + '](으)로 변경하시겠습니까?')) {
    selectEl.value = prevRole;
    return;
  }

  const { error } = await db.rpc('admin_update_manager_role', {
    p_admin_code: authToken,
    p_manager_id: Number(managerId),
    p_new_role: nextRole
  });

  if (error) {
    alert('직책 변경 실패: ' + error.message);
    selectEl.value = prevRole;
    return;
  }

  await fetchSurfaceData();
  showReceipt(
    '인사 발령 (직책 변경 완료)',
    '직책이 <strong>' + escapeHTML(prevRole) + '</strong>에서 <strong>' + escapeHTML(nextRole) + '</strong>(으)로 변경되었습니다.'
  );
}


function renderAdminPanel() {
  const isMasterAdmin = Boolean(state.adminCodeToken);
  const isHrManager = Boolean(
    state.currentStaff && state.currentStaff.role &&
    (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
  );
  if (!isMasterAdmin && !isHrManager) return;

  const canManageItems = isMasterAdmin || canManageTopHr();

  const mainTitle = document.getElementById('adminPanelMainTitle');
  const subTitle = document.getElementById('adminPanelSubTitle');
  const logoutBtn = document.getElementById('logoutAdminBtn');
  const masterItemsCard = document.getElementById('adminMasterItemsCard');
  const masterManagersCard = document.getElementById('adminMasterManagersCard');

  if (mainTitle) {
    mainTitle.textContent = isMasterAdmin
      ? '🔒 [총괄 관리자 전용] 반타블랙 스토어 총괄 관리 패널'
      : '📊 [지배인 · 매니저 전용] 스토어 정산 및 인사 관리 패널';
  }
  if (subTitle) {
    subTitle.textContent = isMasterAdmin
      ? '서버 인증 완료 — 전체 시세, 직영 담당자 인사 및 실시간 거래 내역을 통제합니다.'
      : '관리직 권한 인증됨 (' + escapeHTML(state.currentStaff ? state.currentStaff.name : '') + ') — 실시간 정산 조회 및 스토어 운영 관리를 수행합니다.';
  }
  if (logoutBtn) logoutBtn.classList.toggle('hidden', !isMasterAdmin);
  if (masterItemsCard) {
    masterItemsCard.classList.toggle('hidden', !canManageItems);
    const itemsCardTitle = masterItemsCard.querySelector('.card-title');
    if (itemsCardTitle) {
      itemsCardTitle.textContent = isMasterAdmin
        ? '⚙️ [총괄 관리자] 반타블랙 스토어 전체 시세 및 재고 관리'
        : '⚙️ [총괄 관리자 · 지배인] 반타블랙 스토어 전체 시세 및 재고 관리';
    }
  }
  if (masterManagersCard) masterManagersCard.classList.remove('hidden');

  renderAdminSettlementStats();
  const adminDepositInput = document.getElementById('adminCompanyDepositRateInput');
  if (adminDepositInput) adminDepositInput.value = getCompanyDepositRate();
  renderAdminDepositSummary();

  if (canManageItems) {
    const itemTbody = document.getElementById('adminItemTableBody');
    if (itemTbody) {
      itemTbody.innerHTML = state.items.map(item => {
        const id = Number(item.id);
        const shopBadgeClass = item.shop === '스토어 직영' ? 'badge-direct' : 'badge-shop';
        const isStopBuying = Boolean(item.stop_buying);
        const stopBadge = isStopBuying
          ? ' <span class="badge badge-rejected" style="font-size:10px;">매입중단</span>'
          : '';
        const stopBuyBtn = isStopBuying
          ? '<button type="button" class="btn btn-green btn-sm" onclick="toggleItemStopBuying(' + id + ', false)">매입재개</button>'
          : '<button type="button" class="btn btn-gold btn-sm" onclick="toggleItemStopBuying(' + id + ', true)">매입중단</button>';

        return '<tr>' +
          '<td><span class="badge ' + shopBadgeClass + '">' + escapeHTML(item.shop) + '</span></td>' +
          '<td>' + escapeHTML(item.floor) + '</td>' +
          '<td><strong>' + escapeHTML(item.name) + '</strong>' + stopBadge + '</td>' +
          '<td>' + escapeHTML(item.description) + '</td>' +
          '<td><input type="number" class="inline-input" value="' + Number(item.buy_price) + '" onchange="editItemField(' + id + ', \'buy_price\', this.value)" /></td>' +
          '<td><input type="number" class="inline-input" value="' + Number(item.sell_price) + '" onchange="editItemField(' + id + ', \'sell_price\', this.value)" /></td>' +
          '<td><input type="number" class="inline-input" value="' + Number(item.stock) + '" onchange="editItemField(' + id + ', \'stock\', this.value)" /></td>' +
          '<td><div style="display:flex; gap:4px; flex-wrap:wrap;">' + stopBuyBtn + '<button class="btn btn-red btn-sm" onclick="deleteItem(' + id + ')">삭제</button></div></td>' +
          '</tr>';
      }).join('');
    }
  }

  const mgrTbody = document.getElementById('adminManagerTableBody');
  if (mgrTbody) {
    const list = state.adminManagers.length > 0 ? state.adminManagers : state.managers;
    if (list.length === 0) {
      mgrTbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:20px;">임명된 직영 담당자가 없습니다. 우측 상단 \'+ 신규 담당자 임명\' 버튼을 눌러 등록하세요.</td></tr>';
    } else {
      mgrTbody.innerHTML = list.map(mgr => {
        const regDate = mgr.created_at ? new Date(mgr.created_at).toLocaleDateString('ko-KR') : '-';
        const working = mgr.is_working !== false;
        const toggleBtn = working
          ? '<button class="btn btn-gray btn-sm" onclick="toggleManagerStatus(' + Number(mgr.id) + ')">퇴근 처리</button>'
          : '<button class="btn btn-green btn-sm" onclick="toggleManagerStatus(' + Number(mgr.id) + ')">출근 처리</button>';

        const safeCode = escapeHTML(mgr.staff_code || '');
        const safeName = escapeHTML(mgr.name);
        const deviceBadge = mgr.is_device_bound
          ? '<span class="badge badge-approved" style="font-size:11px;">🔒 기기 등록됨</span>'
          : '<span class="badge badge-wait" style="font-size:11px;">미등록(대기)</span>';

        const securityCol = safeCode
          ? '<div style="display:flex; flex-direction:column; gap:5px;">' +
            '<div style="display:flex; align-items:center; gap:5px;">' +
            '<span id="staff-code-mask-' + Number(mgr.id) + '" style="font-family:monospace; font-size:13px; font-weight:600; color:#334155;">STF-●●●●-●●●●</span>' +
            '<button type="button" class="btn btn-gray btn-sm" style="padding:2px 6px; font-size:11px;" onclick="revealStaffCodeTemporarily(' + Number(mgr.id) + ', \'' + safeCode + '\')">👁️ 보기</button>' +
            '<button type="button" class="btn btn-dark btn-sm" style="padding:2px 6px; font-size:11px;" onclick="copyStaffCodeSilently(\'' + safeCode + '\', \'' + safeName + '\')">복사</button>' +
            '</div>' +
            '<div>' + deviceBadge + '</div>' +
            '</div>'
          : '<span style="color:#94a3b8; font-size:12px;">코드 미발급</span>';

        const statusTag = working
          ? '<span class="badge badge-approved">근무중</span>'
          : '<span class="badge badge-rejected">퇴근</span>';

        const removeBtnHtml = canManageTopHr()
          ? '<button class="btn btn-red btn-sm" onclick="removeManager(' + Number(mgr.id) + ', \'' + safeName + '\')">해임</button>'
          : '';

        return '<tr>' +
          '<td style="font-size:13px; color:#64748b;">' + escapeHTML(regDate) + '</td>' +
          '<td>' + buildManagerRoleDropdown(mgr) + '</td>' +
          '<td><strong>' + safeName + '</strong> ' + statusTag + '</td>' +
          '<td>' + escapeHTML(mgr.contact) + '</td>' +
          '<td>' + securityCol + '</td>' +
          '<td>' +
          '<div style="display:flex; gap:4px; flex-wrap:wrap;">' +
          toggleBtn +
          '<button class="btn btn-blue btn-sm" onclick="resetStaffDevice(' + Number(mgr.id) + ', \'' + safeName + '\', false)">기기초기화</button>' +
          '<button class="btn btn-gold btn-sm" onclick="resetStaffDevice(' + Number(mgr.id) + ', \'' + safeName + '\', true)">코드재발급</button>' +
          removeBtnHtml +
          '</div>' +
          '</td>' +
          '</tr>';
      }).join('');
    }
  }
}


async function resetStaffDevice(mgrId, name, regenerateCode) {
  const msg = regenerateCode
    ? '[' + name + '] 직원의 보안 코드를 새로 재발급하고 기존 기기 등록을 해제하시겠습니까?\n(기존 코드는 즉시 폐기됩니다.)'
    : '[' + name + '] 직원의 등록된 기기 잠금을 초기화하시겠습니까?\n(새 PC에서 다시 로그인할 수 있게 됩니다.)';
  if (!confirm(msg)) return;

  const { error } = await db.rpc('admin_reset_staff_security', {
    p_admin_code: getHrAuthToken(),
    p_manager_id: mgrId,
    p_regenerate_code: regenerateCode
  });
  if (error) { alert('처리 실패: ' + error.message); return; }

  await fetchSurfaceData();
  if (regenerateCode) {
    showReceipt('보안 코드 재발급 완료', '대상: <strong>' + escapeHTML(name) + '</strong><br>새 고정 코드가 발급되었으며 기존 기기 인증이 초기화되었습니다.');
  } else {
    showReceipt('기기 등록 초기화 완료', '대상: <strong>' + escapeHTML(name) + '</strong><br>이제 직원이 새 기기에서 기존 고정 코드로 로그인할 수 있습니다.');
  }
}

async function addManager() {
  const name = prompt('임명할 담당자 성함 (닉네임 / 고유번호):');
  if (!name || !name.trim()) return;
  const role = prompt('직책 또는 담당 구역 (예: 스토어 총괄 지배인, 1F 원자재관 담당):', '스토어 직영 매니저');
  if (!role || !role.trim()) return;
  const contact = prompt('연락처 (디스코드 ID 또는 인게임 번호):');
  if (!contact || !contact.trim()) return;

  const { error } = await db.rpc('admin_add_manager', {
    p_admin_code: getHrAuthToken(),
    p_name: name.trim(),
    p_role: role.trim(),
    p_contact: contact.trim()
  });
  if (error) throw error;
  await fetchSurfaceData();
  showReceipt('신규 담당자 임명 및 보안 코드 발급 완료', '직책: <strong>' + escapeHTML(role) + '</strong><br>성함: <strong>' + escapeHTML(name) + '</strong><br>안내: 담당자 목록의 <strong>[복사]</strong> 버튼을 눌러 개인 전용 코드를 전달해 주세요.');
}

async function removeManager(id, name) {
  if (!canManageTopHr()) {
    alert('담당자 해임은 총괄 관리자 또는 총괄 지배인만 가능합니다.');
    return;
  }
  if (!confirm('[' + name + '] 담당자를 정말 해임하시겠습니까?\n(해임 즉시 해당 직원의 로그인 권한이 영구 폐기됩니다.)')) return;
  const { error } = await db.rpc('admin_delete_manager', {
    p_admin_code: getHrAuthToken(),
    p_id: id
  });
  if (error) throw error;
  await fetchSurfaceData();
}

async function toggleManagerStatus(id) {
  const { error } = await db.rpc('admin_toggle_manager_status', {
    p_admin_code: getHrAuthToken(),
    p_id: id
  });
  if (error) { alert('상태 변경 실패: ' + error.message); return; }
  await fetchSurfaceData();
}


// =========================================================
// 9. 단일 거래 예약, 승인·배정·완료, 품목 등록·수정·삭제
// =========================================================
function selectOrderType(type) {
  const hiddenInput = document.getElementById('orderType');
  const btnBuy = document.getElementById('btnOrderBuy');
  const btnSell = document.getElementById('btnOrderSell');
  if (hiddenInput) hiddenInput.value = type;

  if (btnBuy && btnSell) {
    if (type === '구매 신청') {
      btnBuy.style.border = '2px solid #22c55e';
      btnBuy.style.background = 'rgba(34, 197, 94, 0.16)';
      btnBuy.style.color = '#4ade80';
      btnSell.style.border = '1px solid #3f3f46';
      btnSell.style.background = '#18181b';
      btnSell.style.color = '#a1a1aa';
    } else {
      btnSell.style.border = '2px solid #f97316';
      btnSell.style.background = 'rgba(249, 115, 22, 0.16)';
      btnSell.style.color = '#fb923c';
      btnBuy.style.border = '1px solid #3f3f46';
      btnBuy.style.background = '#18181b';
      btnBuy.style.color = '#a1a1aa';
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

function ensureOrderAnonCheckbox() {
  const nameInput = document.getElementById('orderBuyerName');
  if (!nameInput || document.getElementById('orderAnonWrap')) return;

  const wrap = document.createElement('label');
  wrap.id = 'orderAnonWrap';
  wrap.style.cssText = 'display:flex; align-items:center; gap:8px; margin:8px 0 12px; padding:8px 10px; background:#18181b; border:1px solid #3f3f46; border-radius:6px; font-size:12.5px; color:#e4e4e7; cursor:pointer;';
  wrap.innerHTML =
    '<input type="checkbox" id="orderBuyerAnon" style="width:16px; height:16px; accent-color:#c8a252; cursor:pointer;" />' +
    '<span>🕵️ <strong>익명 신청</strong> (다른 손님에게 닉네임·연락처 비공개 / 담당자만 확인 가능)</span>';

  const targetGroup = nameInput.closest('.form-group') || nameInput;
  targetGroup.parentNode.insertBefore(wrap, targetGroup);

  const chk = document.getElementById('orderBuyerAnon');
  chk.addEventListener('change', () => {
    nameInput.required = !chk.checked;
    nameInput.placeholder = chk.checked ? '미입력 시 자동 익명 처리 (선택)' : '인게임 닉네임 입력';
  });
}

function openOrderModal(itemId, defaultType = '구매 신청') {
  state.selectedOrderItem = state.items.find(i => Number(i.id) === Number(itemId));
  if (!state.selectedOrderItem) return;

  const isSoldOut = Number(state.selectedOrderItem.stock) <= 0;
  const isStopBuying = Boolean(state.selectedOrderItem.stop_buying);

  if (isStopBuying && defaultType === '판매 신청') {
    alert('[' + state.selectedOrderItem.name + '] 품목은 현재 재고 과잉으로 매입이 중단된 상태입니다.');
    return;
  }

  ensureOrderAnonCheckbox();

  const initialType = (isSoldOut && !isStopBuying && defaultType === '구매 신청') ? '판매 신청' : '구매 신청';

  document.getElementById('orderModalItemInfo').textContent =
    '[' + state.selectedOrderItem.shop + '] ' + state.selectedOrderItem.name + ' — 매입가 ' + Number(state.selectedOrderItem.buy_price).toLocaleString() + '원 / 판매가 ' + Number(state.selectedOrderItem.sell_price).toLocaleString() + '원';
  document.getElementById('orderQty').value = 1;

  const btnSell = document.getElementById('btnOrderSell');
  if (btnSell) {
    btnSell.disabled = isStopBuying;
    btnSell.style.opacity = isStopBuying ? '0.45' : '1';
  }

  const chk = document.getElementById('orderBuyerAnon');
  const nameInput = document.getElementById('orderBuyerName');
  if (chk) chk.checked = false;
  if (nameInput) {
    nameInput.value = '';
    nameInput.required = true;
    nameInput.placeholder = '인게임 닉네임 입력';
  }
  document.getElementById('orderBuyerContact').value = '';
  selectOrderType(initialType);
  document.getElementById('orderModal').classList.add('show');
}

async function confirmOrderSubmit() {
  if (!state.selectedOrderItem) return;
  const type = document.getElementById('orderType').value;
  const qty = parseInt(document.getElementById('orderQty').value, 10);
  if (type === '구매 신청' && qty > Number(state.selectedOrderItem.stock)) {
    alert('현재 보유 재고(' + state.selectedOrderItem.stock + '개)보다 많은 수량을 구매 신청할 수 없습니다.');
    return;
  }

  const isAnon = Boolean(document.getElementById('orderBuyerAnon')?.checked);
  const rawName = document.getElementById('orderBuyerName').value.trim();
  const buyerContact = document.getElementById('orderBuyerContact').value.trim();

  if ((!isAnon && !rawName) || !buyerContact) {
    alert(isAnon ? '연락처를 입력해 주세요.' : '신청자 닉네임과 연락처를 모두 입력해 주세요.');
    return;
  }

  const displayName = isAnon ? (rawName ? '익명(' + rawName + ')' : '익명') : rawName;
  const buyer = displayName + ' / ' + buyerContact;
  const orderCode = 'TR-' + Math.floor(1000 + Math.random() * 9000);

  const unitPrice = type === '구매 신청'
    ? Number(state.selectedOrderItem.sell_price)
    : Number(state.selectedOrderItem.buy_price);
  const totalAmount = unitPrice * qty;

  const { error } = await db.from('orders').insert([{
    order_code: orderCode,
    shop: state.selectedOrderItem.shop,
    type,
    item_name: state.selectedOrderItem.name,
    qty,
    total_price: totalAmount,
    buyer,
    status: '심사대기'
  }]);

  if (error) throw error;
  saveMyOrderCode(orderCode);
  closeModal('orderModal');
  await fetchSurfaceData();

  showReceipt(
    '일반 품목 거래 예약 완료',
    '거래번호: <strong>' + escapeHTML(orderCode) + '</strong><br>' +
    '신청자: <strong>' + escapeHTML(displayName) + '</strong><br>' +
    '대상 매장: <strong>' + escapeHTML(state.selectedOrderItem.shop) + '</strong><br>' +
    '품목/수량: <strong>' + escapeHTML(state.selectedOrderItem.name) + ' (' + qty + '개 · 개당 ' + unitPrice.toLocaleString() + '원)</strong><br>' +
    '총 정산 금액: <strong style="color:#16a34a;">' + totalAmount.toLocaleString() + '원</strong>'
  );
}


async function updateOrderStatus(orderCode, status) {
  const cleanCode = String(orderCode).trim();
  const authAdmin = getHrAuthToken();
  const authStaff = state.staffCodeToken || '';

  // 1. 거절 처리
  if (status === '거절') {
    if (!confirm(`[${cleanCode}] 거래 신청을 거절하고 목록에서 삭제하시겠습니까?`)) return;
    const { error } = await db.rpc('manage_order_secure', {
      p_admin_code: authAdmin,
      p_staff_code: authStaff,
      p_action: 'REJECT',
      p_order_code: cleanCode
    });
    if (error) {
      alert('거절(삭제) 처리 실패: ' + error.message);
      return;
    }
    state.orders = state.orders.filter(o => String(o.order_code).trim() !== cleanCode);
    await fetchSurfaceData();
    return;
  }

  // 2. 거래완료 처리
  if (status === '거래완료') {
    const targetOrder = state.orders.find(o => String(o.order_code).trim() === cleanCode);
    if (!targetOrder) {
      alert('거래완료 처리 실패: 주문 정보를 찾을 수 없습니다.');
      return;
    }

    const targetItem = state.items.find(i => i.name === targetOrder.item_name && i.shop === targetOrder.shop);
    if (targetItem) {
      const qty = Number(targetOrder.qty) || 0;
      const currentStock = Number(targetItem.stock) || 0;
      const isSupply = targetOrder.type === '판매 신청' || targetOrder.type === '납품 신청';
      const newStock = isSupply ? currentStock + qty : Math.max(0, currentStock - qty);

      const { error: stockErr } = await db
        .from('items')
        .update({ stock: newStock })
        .eq('name', targetItem.name)
        .eq('shop', targetItem.shop);

      if (stockErr) {
        alert('재고 반영 실패: ' + stockErr.message);
        return;
      }
    }

    const { error: orderErr } = await db.rpc('manage_order_secure', {
      p_admin_code: authAdmin,
      p_staff_code: authStaff,
      p_action: 'COMPLETE',
      p_order_code: cleanCode
    });

    if (orderErr) {
      alert('거래완료 처리 실패: ' + orderErr.message);
      return;
    }

    await fetchSurfaceData();
    showReceipt(
      '거래 완료 및 재고 자동 반영',
      `거래번호: <strong>${escapeHTML(cleanCode)}</strong><br>안내: 거래 구분(구매/납품)에 따라 현재 재고가 자동으로 반영되었습니다.`
    );
    return;
  }

  // 3. 거래승인 처리
  if (status === '거래승인') {
    const targetOrder = state.orders.find(o => String(o.order_code).trim() === cleanCode);
    const modalEl = document.getElementById('assignManagerModal');

    if (targetOrder && targetOrder.shop === '스토어 직영' && modalEl) {
      if (state.managers.length === 0) {
        alert('등록된 직원 담당자가 없습니다. 먼저 관리자 패널에서 담당자를 등록해 주세요.');
        return;
      }
      pendingAssignOrderCode = cleanCode;
      document.getElementById('assignOrderInfo').textContent =
        `거래번호: ${targetOrder.order_code} | ${targetOrder.item_name} (${targetOrder.qty}개) - 신청자: ${targetOrder.buyer}`;

      const selectEl = document.getElementById('assignManagerSelect');
      selectEl.innerHTML = state.managers.map(m => {
        const selectedAttr = (state.currentStaff && Number(m.id) === Number(state.currentStaff.id)) ? 'selected' : '';
        return `<option value="${Number(m.id)}" ${selectedAttr}>[${escapeHTML(m.role)}] ${escapeHTML(m.name)} (${escapeHTML(m.contact)})</option>`;
      }).join('');

      modalEl.classList.add('show');
      return;
    }

    let handlerStr = '';
    if (state.currentMerchant) {
      handlerStr = state.currentMerchant.shop_name;
    } else if (state.currentStaff) {
      const mgrInfo = state.managers.find(m => Number(m.id) === Number(state.currentStaff.id));
      const contactStr = mgrInfo?.contact ? ` (${mgrInfo.contact})` : '';
      handlerStr = `${state.currentStaff.name}${contactStr}`;
    }

    const { error } = await db.rpc('manage_order_secure', {
      p_admin_code: authAdmin,
      p_staff_code: authStaff,
      p_action: 'APPROVE',
      p_order_code: cleanCode,
      p_handler_name: handlerStr
    });
    if (error) {
      alert('상태 변경 실패: ' + error.message);
      return;
    }
    await fetchSurfaceData();
  }
}

async function confirmAssignManager() {
  if (!pendingAssignOrderCode) return;
  const selectEl = document.getElementById('assignManagerSelect');
  const selectedId = Number(selectEl.value);
  const picked = state.managers.find(m => Number(m.id) === selectedId);
  const selectedHandler = picked
    ? picked.name + ' (' + picked.contact + ')'
    : selectEl.options[selectEl.selectedIndex]?.text || '';
  if (!selectedHandler) return;

  const { error } = await db.rpc('manage_order_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: 'APPROVE',
    p_order_code: pendingAssignOrderCode,
    p_handler_name: selectedHandler
  });

  if (error) { alert('담당자 배정 실패: ' + error.message); return; }

  pendingAssignOrderCode = null;
  closeModal('assignManagerModal');
  await fetchSurfaceData();
}

async function clearAllOrders() {
  if (!confirm('진행 중인 거래 신청 내역을 모두 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('manage_order_secure', {
    p_admin_code: state.adminCodeToken || '',
    p_action: 'CLEAR_ACTIVE'
  });
  if (error) throw error;
  await fetchSurfaceData();
}

async function clearCompletedOrders() {
  if (!confirm('거래완료 현황 내역을 모두 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('manage_order_secure', {
    p_admin_code: state.adminCodeToken || '',
    p_action: 'CLEAR_COMPLETED'
  });
  if (error) throw error;
  await fetchSurfaceData();
}


function openAddItemModal(targetShop) {
  state.addItemTargetShop = targetShop;
  document.getElementById('addItemOwnerLabel').textContent = '등록 소속: ' + targetShop;
  document.getElementById('newItemName').value = '';
  document.getElementById('newItemDesc').value = '';
  document.getElementById('addItemModal').classList.add('show');
}

async function submitNewItem() {
  const floor = document.getElementById('newItemFloor').value;
  const name = document.getElementById('newItemName').value.trim();
  const description = document.getElementById('newItemDesc').value.trim();
  const buy_price = parseInt(document.getElementById('newItemBuy').value, 10);
  const sell_price = parseInt(document.getElementById('newItemSell').value, 10);
  const stock = parseInt(document.getElementById('newItemStock').value, 10);

  const { error } = await db.from('items').insert([{
    shop: state.addItemTargetShop,
    floor,
    name,
    description,
    buy_price,
    sell_price,
    stock
  }]);
  if (error) throw error;
  closeModal('addItemModal');
  await fetchSurfaceData();
}

async function editItemField(id, field, val) {
  const numVal = parseInt(val, 10) || 0;
  const { error } = await db.from('items').update({ [field]: numVal }).eq('id', id);
  if (error) { alert('수정 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

async function deleteItem(id) {
  if (!confirm('해당 품목을 삭제하시겠습니까?')) return;
  const { error } = await db.from('items').delete().eq('id', id);
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

// =========================================================
// 10. 공지사항 & 모집공고 게시판 (작성·수정·삭제)
// =========================================================
function canWriteStoreNotice() {
  if (state.adminCodeToken) return true;
  if (state.currentStaff && state.currentStaff.role) {
    return state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저');
  }
  return false;
}

async function loadStoreNotices() {
  const { data, error } = await db
    .from('store_notices')
    .select('*')
    .order('is_pinned', { ascending: false })
    .order('created_at', { ascending: false });

  if (!error && data) {
    state.notices = data;
    renderStoreNotices();
  }
}

function renderStoreNotices() {
  const container = document.getElementById('noticeListContainer');
  const writeBtn = document.getElementById('openWriteNoticeBtn');
  const titleEl = document.getElementById('noticeBoardTitle');
  const subEl = document.getElementById('noticeBoardSub');

  if (writeBtn) writeBtn.classList.toggle('hidden', !canWriteStoreNotice());
  if (!container) return;

  const isRecruitTab = state.currentFloor === 'RECRUIT';
  const targetCategory = isRecruitTab ? '모집공고' : '공지사항';

  if (titleEl) {
    titleEl.textContent = isRecruitTab ? '🤝 반타블랙 조직원·입점 모집공고' : '📢 반타블랙 공지사항';
  }
  if (subEl) {
    subEl.textContent = isRecruitTab
      ? '신입 조직원 가입 조건, 문의 담당자 및 입점 모집 요강을 확인하세요.'
      : '스토어 주요 안내 및 시세·운영 공지를 확인하세요.';
  }

  const filtered = state.notices.filter(n => n.category === targetCategory);
  if (filtered.length === 0) {
    container.innerHTML = `<div style="text-align:center; color:#64748b; padding:36px 16px; background:#f8fafc; border-radius:10px;">현재 등록된 ${targetCategory} 글이 없습니다.</div>`;
    return;
  }

  const isWriter = canWriteStoreNotice();
  container.innerHTML = filtered.map(notice => {
    const catBadge = notice.category === '모집공고'
      ? '<span class="badge badge-approved">🤝 모집공고</span>'
      : '<span class="badge badge-direct">📢 공지사항</span>';
    const pinBadge = notice.is_pinned
      ? '<span class="badge badge-wait" style="margin-right:4px;">📌 필독</span>'
      : '';
    const dateStr = notice.created_at ? new Date(notice.created_at).toLocaleDateString('ko-KR') : '';
    const actionBtns = isWriter
      ? `<button type="button" class="btn btn-blue btn-sm" onclick="openNoticeEditModal(${Number(notice.id)})">수정</button>` +
        `<button type="button" class="btn btn-red btn-sm" onclick="deleteStoreNotice(${Number(notice.id)})">삭제</button>`
      : '';
    const imgHtml = notice.image_data
      ? `<div style="margin-top:16px; text-align:center;"><img src="${escapeHTML(notice.image_data)}" alt="포스터" style="max-width:100%; max-height:720px; border-radius:10px; border:1px solid #e2e8f0; object-fit:contain;" /></div>`
      : '';

    return `
      <div style="border:1px solid ${notice.is_pinned ? '#fbbf24' : '#e2e8f0'}; background:${notice.is_pinned ? '#fffbeb' : '#ffffff'}; border-radius:12px; padding:20px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:12px; border-bottom:1px solid #f1f5f9; padding-bottom:10px;">
          <div>
            <div style="margin-bottom:6px;">${pinBadge}${catBadge}</div>
            <h3 style="margin:0; font-size:17px; color:#0f172a;">${escapeHTML(notice.title)}</h3>
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
            <span style="font-size:12px; color:#64748b; margin-right:4px;">${escapeHTML(notice.author_name)} · ${escapeHTML(dateStr)}</span>
            ${actionBtns}
          </div>
        </div>
        <div style="white-space:pre-wrap; font-size:14px; line-height:1.7; color:#1e293b; word-break:break-word;">${escapeHTML(notice.content)}</div>
        ${imgHtml}
      </div>
    `;
  }).join('');
}

function toggleNoticeImageInput() {
  const mode = document.querySelector('input[name="noticeImgMode"]:checked')?.value;
  const fileEl = document.getElementById('noticeInputFile');
  const urlEl = document.getElementById('noticeInputUrl');
  if (mode === 'url') {
    fileEl.classList.add('hidden');
    urlEl.classList.remove('hidden');
  } else {
    fileEl.classList.remove('hidden');
    urlEl.classList.add('hidden');
  }
}

function openNoticeWriteModal() {
  state.editingNoticeId = null;
  const modal = document.getElementById('noticeWriteModal');
  const headerTitle = modal?.querySelector('h3');
  const submitBtn = document.getElementById('submitNoticeBtn');
  const catSelect = document.getElementById('noticeInputCategory');

  if (headerTitle) headerTitle.textContent = '✍️ 공지 / 모집공고 작성';
  if (submitBtn) submitBtn.textContent = '등록하기';
  if (catSelect) catSelect.value = state.currentFloor === 'RECRUIT' ? '모집공고' : '공지사항';

  document.getElementById('noticeInputTitle').value = '';
  document.getElementById('noticeInputContent').value = '';
  document.getElementById('noticeInputUrl').value = '';
  document.getElementById('noticeInputFile').value = '';
  document.getElementById('noticeInputPinned').checked = false;

  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('open', 'show', 'active');
    modal.style.display = 'flex';
  }
}

function openNoticeEditModal(noticeId) {
  const notice = state.notices.find(n => Number(n.id) === Number(noticeId));
  if (!notice) return;

  state.editingNoticeId = Number(notice.id);
  const modal = document.getElementById('noticeWriteModal');
  const headerTitle = modal?.querySelector('h3');
  const submitBtn = document.getElementById('submitNoticeBtn');

  if (headerTitle) headerTitle.textContent = '✏️ 공지 / 모집공고 수정 (새 이미지 미선택 시 기존 이미지 유지)';
  if (submitBtn) submitBtn.textContent = '수정 완료';

  document.getElementById('noticeInputCategory').value = notice.category || '공지사항';
  document.getElementById('noticeInputTitle').value = notice.title || '';
  document.getElementById('noticeInputContent').value = notice.content || '';
  document.getElementById('noticeInputPinned').checked = Boolean(notice.is_pinned);
  document.getElementById('noticeInputFile').value = '';
  document.getElementById('noticeInputUrl').value =
    notice.image_data && notice.image_data.startsWith('http') ? notice.image_data : '';

  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('open', 'show', 'active');
    modal.style.display = 'flex';
  }
}

function closeNoticeWriteModal() {
  state.editingNoticeId = null;
  const modal = document.getElementById('noticeWriteModal');
  if (modal) {
    modal.classList.remove('open', 'show', 'active');
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
}

function compressNoticeImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1000;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function submitStoreNotice() {
  const category = document.getElementById('noticeInputCategory').value;
  const title = document.getElementById('noticeInputTitle').value.trim();
  const content = document.getElementById('noticeInputContent').value.trim();
  const isPinned = document.getElementById('noticeInputPinned').checked;
  const mode = document.querySelector('input[name="noticeImgMode"]:checked')?.value;
  const isEditMode = Boolean(state.editingNoticeId);

  if (!title || !content) {
    alert('제목과 본문 내용을 모두 입력해 주세요.');
    return;
  }

  const btn = document.getElementById('submitNoticeBtn');
  btn.disabled = true;
  btn.textContent = isEditMode ? '수정 중...' : '등록 중...';

  try {
    let imageData = '';
    let hasNewImage = false;

    if (mode === 'url') {
      imageData = document.getElementById('noticeInputUrl').value.trim();
      hasNewImage = Boolean(imageData);
    } else {
      const fileInput = document.getElementById('noticeInputFile');
      if (fileInput.files && fileInput.files[0]) {
        imageData = await compressNoticeImageFile(fileInput.files[0]);
        hasNewImage = true;
      }
    }

    const staffCode = state.staffCodeToken || state.currentStaff?.staff_code || '';

    if (isEditMode) {
      const { data, error } = await db.rpc('update_store_notice', {
        p_admin_code: state.adminCodeToken || '',
        p_staff_code: staffCode,
        p_notice_id: state.editingNoticeId,
        p_category: category,
        p_title: title,
        p_content: content,
        p_image_data: imageData,
        p_keep_existing_image: !hasNewImage,
        p_is_pinned: isPinned
      });
      if (error || !data?.success) {
        alert(data?.message || error?.message || '게시글 수정 중 오류가 발생했습니다.');
        return;
      }
    } else {
      const { data, error } = await db.rpc('create_store_notice', {
        p_admin_code: state.adminCodeToken || '',
        p_staff_code: staffCode,
        p_category: category,
        p_title: title,
        p_content: content,
        p_image_data: imageData,
        p_is_pinned: isPinned
      });
      if (error || !data?.success) {
        alert(data?.message || error?.message || '게시글 등록 중 오류가 발생했습니다.');
        return;
      }
    }

    closeNoticeWriteModal();
    await loadStoreNotices();
  } finally {
    btn.disabled = false;
    btn.textContent = isEditMode ? '수정 완료' : '등록하기';
  }
}

async function deleteStoreNotice(noticeId) {
  if (!confirm('이 게시글을 삭제하시겠습니까?')) return;
  const staffCode = state.staffCodeToken || state.currentStaff?.staff_code || '';
  const { data, error } = await db.rpc('delete_store_notice', {
    p_admin_code: state.adminCodeToken || '',
    p_staff_code: staffCode,
    p_notice_id: noticeId
  });
  if (error || !data?.success) {
    alert(data?.message || '삭제 권한이 없거나 오류가 발생했습니다.');
    return;
  }
  await loadStoreNotices();
}

// =========================================================
// 11. 지하 물자 조달소 (MURDERHELP) & 공용 모달 함수
// =========================================================
function enterSecretMode() {
  document.body.classList.add('secret-mode');
  document.getElementById('surfaceView').classList.add('hidden');
  document.getElementById('surfaceNav').classList.add('hidden');
  document.getElementById('headerActionBtns').classList.add('hidden');
  document.getElementById('headerSearchBox').classList.add('hidden');
  document.getElementById('secretView').classList.remove('hidden');
  document.getElementById('secretNav').classList.remove('hidden');
  fetchSecretData();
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

function renderSecretAll() {
  const adminSection = document.getElementById('secretAdminSection');
  const navBtn = document.getElementById('secretAdminNavBtn');
  const statusBadge = document.getElementById('secretStatusBadge');

  if (state.secretAdminToken) {
    adminSection.classList.remove('hidden');
    navBtn.classList.add('admin-active');
    navBtn.textContent = '지하 관리자 인증됨';
    statusBadge.textContent = 'ACCESS: ADMIN';
  } else {
    adminSection.classList.add('hidden');
    navBtn.classList.remove('admin-active');
    navBtn.textContent = '지하 관리자 인증';
    statusBadge.textContent = 'ACCESS: OPERATIVE';
  }

  const pubTbody = document.getElementById('secretPublicItemTableBody');
  if (state.secretItems.length === 0) {
    pubTbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#71717a; padding:20px;">현재 조달 가능한 특수 물자가 없습니다.</td></tr>';
  } else {
    pubTbody.innerHTML = state.secretItems.map(it =>
      '<tr>' +
      '<td><span class="badge badge-rejected">' + escapeHTML(it.grade) + '</span></td>' +
      '<td><strong>' + escapeHTML(it.name) + '</strong></td>' +
      '<td style="color:#a1a1aa;">' + escapeHTML(it.description) + '</td>' +
      '<td><strong>' + Number(it.price).toLocaleString() + '원</strong></td>' +
      '<td>' + Number(it.stock) + '개</td>' +
      '</tr>'
    ).join('');
  }

  if (state.secretAdminToken) {
    const adminItemTbody = document.getElementById('secretAdminItemTableBody');
    adminItemTbody.innerHTML = state.secretItems.map(it =>
      '<tr>' +
      '<td><span class="badge badge-rejected">' + escapeHTML(it.grade) + '</span></td>' +
      '<td><strong>' + escapeHTML(it.name) + '</strong></td>' +
      '<td style="color:#a1a1aa;">' + escapeHTML(it.description) + '</td>' +
      '<td><input type="number" class="inline-input" value="' + Number(it.price) + '" onchange="editSecretField(' + Number(it.id) + ', \'price\', this.value)" /></td>' +
      '<td><input type="number" class="inline-input" value="' + Number(it.stock) + '" onchange="editSecretField(' + Number(it.id) + ', \'stock\', this.value)" /></td>' +
      '<td><button class="btn btn-red btn-sm" onclick="deleteSecretItem(' + Number(it.id) + ')">파기</button></td>' +
      '</tr>'
    ).join('');

    const logTbody = document.getElementById('secretLogTableBody');
    if (state.secretLogs.length === 0) {
      logTbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#71717a; padding:20px;">기록된 암호화 조달 로그가 없습니다.</td></tr>';
    } else {
      logTbody.innerHTML = state.secretLogs.map(lg =>
        '<tr>' +
        '<td style="font-family:monospace; color:#f87171;">' + escapeHTML(lg.log_code) + '</td>' +
        '<td><strong>' + escapeHTML(lg.caller) + '</strong></td>' +
        '<td>' + escapeHTML(lg.item) + '</td>' +
        '<td>' + escapeHTML(lg.drop_location) + '</td>' +
        '<td><span class="badge badge-approved">전송완료</span></td>' +
        '</tr>'
      ).join('');
    }
  }
}

async function editSecretField(id, field, val) {
  const numVal = parseInt(val, 10) || 0;
  const { error } = await db.rpc('admin_update_secret_item', {
    p_admin_code: state.secretAdminToken,
    p_id: id,
    p_field: field,
    p_value: numVal
  });
  if (error) alert('수정 실패: ' + error.message);
  await fetchSecretData();
}

async function deleteSecretItem(id) {
  const { error } = await db.rpc('admin_delete_secret_item', {
    p_admin_code: state.secretAdminToken,
    p_id: id
  });
  if (error) alert('파기 실패: ' + error.message);
  await fetchSecretData();
}

async function addSecretItem() {
  const name = prompt('신규 특수물자 품목명:');
  if (!name) return;
  const description = prompt('설명:') || '암호화 특수 조달 품목';
  const price = parseInt(prompt('공급 단가(원):', '100000'), 10) || 100000;
  const stock = parseInt(prompt('잔여 재고(개):', '10'), 10) || 10;

  const { error } = await db.rpc('admin_add_secret_item', {
    p_admin_code: state.secretAdminToken,
    p_name: name,
    p_desc: description,
    p_price: price,
    p_stock: stock
  });
  if (error) throw error;
  await fetchSecretData();
}

async function submitSecretOrder(form) {
  const caller = document.getElementById('secCaller').value.trim();
  const item = document.getElementById('secItem').value.trim();
  const drop_location = document.getElementById('secDrop').value.trim();
  const log_code = 'MH-' + Math.floor(1000 + Math.random() * 9000);

  const { error } = await db.from('secret_logs').insert([{
    log_code,
    caller,
    item,
    drop_location
  }]);
  if (error) throw error;
  form.reset();
  if (state.secretAdminToken) await fetchSecretData();
  showReceipt('암호화 전문 전송 완료', '로그 ID: <strong>' + escapeHTML(log_code) + '</strong><br>호출부호: ' + escapeHTML(caller));
}

async function clearSecretLogs() {
  if (!confirm('모든 암호화 조달 로그를 영구 파기하시겠습니까?')) return;
  const { error } = await db.rpc('admin_clear_secret_logs', { p_admin_code: state.secretAdminToken });
  if (error) throw error;
  await fetchSecretData();
}

function showReceipt(title, htmlContent) {
  document.getElementById('receiptTitle').textContent = title;
  document.getElementById('receiptContent').innerHTML = htmlContent;
  document.getElementById('receiptModal').classList.add('show');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('show', 'open', 'active');
  if (id === 'noticeWriteModal') {
    state.editingNoticeId = null;
    el.classList.add('hidden');
    el.style.display = 'none';
  }
}
// =========================================================
// 12. 관리자 패널 3개 서브 탭 분리 (정산·급여 / 시세·재고 / 인사·출퇴근)
// =========================================================
let activeAdminSubTab = 'settlement';

function switchAdminSubTab(tabKey) {
  activeAdminSubTab = tabKey;

  const adminSec = document.getElementById('adminSection');
  if (!adminSec) return;

  const itemsCard = document.getElementById('adminMasterItemsCard');
  const managersCard = document.getElementById('adminMasterManagersCard');
  const settlementCard = document.getElementById('statTotalSales')?.closest('.card');

  const canManageItems = Boolean(state.adminCodeToken) || canManageTopHr();

  if (settlementCard) settlementCard.classList.toggle('hidden', tabKey !== 'settlement');
  if (itemsCard) itemsCard.classList.toggle('hidden', tabKey !== 'items' || !canManageItems);
  if (managersCard) managersCard.classList.toggle('hidden', tabKey !== 'managers');

  document.querySelectorAll('.admin-sub-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.subtab === tabKey);
  });
}

function ensureAdminSubTabsUI() {
  const adminSec = document.getElementById('adminSection');
  if (!adminSec) return;

  const canManageItems = Boolean(state.adminCodeToken) || canManageTopHr();
  const mgrCount = (state.adminManagers.length > 0 ? state.adminManagers : state.managers).length;

  let tabBar = document.getElementById('adminSubTabsBar');
  if (!tabBar) {
    tabBar = document.createElement('div');
    tabBar.id = 'adminSubTabsBar';
    tabBar.className = 'admin-sub-tabs';

    const firstCard = adminSec.querySelector('.card');
    if (firstCard) {
      adminSec.insertBefore(tabBar, firstCard);
    } else {
      adminSec.appendChild(tabBar);
    }
  }

  tabBar.innerHTML =
    '<button type="button" class="admin-sub-tab-btn ' + (activeAdminSubTab === 'settlement' ? 'active' : '') + '" data-subtab="settlement" onclick="switchAdminSubTab(\'settlement\')">' +
      '💰 스토어 실시간 정산 및 급여' +
    '</button>' +
    (canManageItems
      ? '<button type="button" class="admin-sub-tab-btn ' + (activeAdminSubTab === 'items' ? 'active' : '') + '" data-subtab="items" onclick="switchAdminSubTab(\'items\')">' +
          '📦 전체 시세 및 재고 관리' +
        '</button>'
      : '') +
    '<button type="button" class="admin-sub-tab-btn ' + (activeAdminSubTab === 'managers' ? 'active' : '') + '" data-subtab="managers" onclick="switchAdminSubTab(\'managers\')">' +
      '👥 담당자 인사 및 출퇴근 관리 <span class="badge badge-floor" style="font-size:10px; padding:2px 6px;">' + mgrCount + '명</span>' +
    '</button>';

  if (activeAdminSubTab === 'items' && !canManageItems) {
    activeAdminSubTab = 'settlement';
  }
  switchAdminSubTab(activeAdminSubTab);
}

const _origRenderAdminPanelStep1 = renderAdminPanel;
renderAdminPanel = function () {
  _origRenderAdminPanelStep1();

  const isMasterAdmin = Boolean(state.adminCodeToken);
  const isHrManager = Boolean(
    state.currentStaff && state.currentStaff.role &&
    (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
  );
  if (!isMasterAdmin && !isHrManager) return;

  ensureAdminSubTabsUI();
};
// =========================================================
// 13. 진행 중인 거래 처리 담당자 변경 모달 로직 (2단계)
// =========================================================
let pendingReassignOrderCode = null;

function ensureReassignHandlerModal() {
  if (document.getElementById('reassignHandlerModal')) return;

  const modal = document.createElement('div');
  modal.id = 'reassignHandlerModal';
  modal.className = 'modal-backdrop';
  modal.innerHTML =
    '<div class="modal-box">' +
      '<h3>🔄 처리 담당자 변경</h3>' +
      '<p id="reassignOrderInfo" class="card-sub" style="margin-bottom:14px;"></p>' +
      '<div class="form-group" style="margin-bottom:16px;">' +
        '<label>새로 인계받을 공식 담당자 선택</label>' +
        '<select id="reassignManagerSelect"></select>' +
      '</div>' +
      '<div style="display:flex; justify-content:flex-end; gap:8px;">' +
        '<button type="button" class="btn btn-gray" onclick="closeModal(\'reassignHandlerModal\')">취소</button>' +
        '<button type="button" id="confirmReassignBtn" class="btn btn-gold">담당자 변경 확정</button>' +
      '</div>' +
    '</div>';

  document.body.appendChild(modal);
  document.getElementById('confirmReassignBtn').addEventListener('click', (e) => {
    withLock(e.target, confirmReassignHandler);
  });
}

function openReassignHandlerModal(orderCode) {
  const cleanCode = String(orderCode).trim();
  const targetOrder = state.orders.find(o => String(o.order_code).trim() === cleanCode);
  if (!targetOrder) return;

  if (state.managers.length === 0) {
    alert('등록된 담당자 목록이 없습니다.');
    return;
  }

  ensureReassignHandlerModal();
  pendingReassignOrderCode = cleanCode;

  document.getElementById('reassignOrderInfo').textContent =
    '거래번호: ' + targetOrder.order_code + ' | ' + targetOrder.item_name + ' (' + targetOrder.qty + '개) — 기존 담당자: ' + (targetOrder.handler_name || '미배정');

  const selectEl = document.getElementById('reassignManagerSelect');
  selectEl.innerHTML = state.managers.map(m => {
    const selectedAttr = (state.currentStaff && Number(m.id) === Number(state.currentStaff.id)) ? 'selected' : '';
    return '<option value="' + Number(m.id) + '" ' + selectedAttr + '>[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + ' (' + escapeHTML(m.contact) + ')</option>';
  }).join('');

  document.getElementById('reassignHandlerModal').classList.add('show');
}

async function confirmReassignHandler() {
  if (!pendingReassignOrderCode) return;

  const selectEl = document.getElementById('reassignManagerSelect');
  const selectedId = Number(selectEl.value);
  const picked = state.managers.find(m => Number(m.id) === selectedId);
  const newHandler = picked
    ? picked.name + ' (' + picked.contact + ')'
    : selectEl.options[selectEl.selectedIndex]?.text || '';

  if (!newHandler) return;

  const { error } = await db.rpc('reassign_order_handler_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_order_code: pendingReassignOrderCode,
    p_new_handler_name: newHandler
  });

  if (error) {
    alert('담당자 변경 실패: ' + error.message);
    return;
  }

  const changedCode = pendingReassignOrderCode;
  pendingReassignOrderCode = null;
  closeModal('reassignHandlerModal');
  await fetchSurfaceData();

  showReceipt(
    '처리 담당자 변경 완료',
    '거래번호: <strong>' + escapeHTML(changedCode) + '</strong><br>' +
    '변경된 담당자: <strong>' + escapeHTML(newHandler) + '</strong><br>' +
    '이후 완료 처리 시 새 담당자 실적으로 집계됩니다.'
  );
}
// =========================================================
// 14. 매입 중단 / 재개 서버 보안 토글 함수 (3단계)
// =========================================================
async function toggleItemStopBuying(itemId, nextVal) {
  const { error } = await db.rpc('admin_toggle_item_stop_buying', {
    p_admin_code: getHrAuthToken(),
    p_item_id: Number(itemId),
    p_stop_buying: Boolean(nextVal)
  });

  if (error) {
    alert('매입 상태 변경 실패: ' + error.message);
    return;
  }

  await fetchSurfaceData();
  showToastAlert(
    nextVal ? '🚫 매입 중단 설정 완료' : '✅ 매입 재개 설정 완료',
    '손님 화면 시세표 및 서버 주문 필터에 즉시 반영되었습니다.'
  );
}
// =========================================================
// 15. F12 비공개 서버 RPC 기반 반자동 시세 갱신 (고정잠금 토글 & 계산 취소 포함)
// =========================================================
let recommendedPricesMap = {};

async function toggleItemPriceLock(itemId, nextLocked) {
  const { error } = await db.rpc('admin_toggle_item_price_lock', {
    p_admin_code: getHrAuthToken(),
    p_item_id: Number(itemId),
    p_price_locked: Boolean(nextLocked)
  });

  if (error) {
    alert('시세 고정 상태 변경 실패: ' + error.message);
    return;
  }

  delete recommendedPricesMap[String(itemId)];
  await fetchSurfaceData();
  showToastAlert(
    nextLocked ? '🔒 시세 고정 잠금 설정' : '🔓 시세 고정 잠금 해제',
    nextLocked
      ? '해당 품목이 반자동 시세 갱신에서 제외되었습니다.'
      : '해당 품목이 반자동 시세 갱신 대상에 포함되었습니다.'
  );
}

async function calculateRecommendedPrices(btn) {
  if (btn) btn.disabled = true;
  try {
    const { data, error } = await db.rpc('admin_calc_recommended_prices', {
      p_admin_code: getHrAuthToken()
    });

    if (error) {
      alert('추천 시세 계산 실패: ' + error.message);
      return;
    }

    recommendedPricesMap = data || {};
    const changedCount = Object.values(recommendedPricesMap).filter(r => !r.fixed && r.checked).length;

    renderAdminPanel();
    showToastAlert(
      '추천 시세 산출 완료',
      '인벤토리 칸 수와 회사 수수료(10%)를 반영해 <strong>' + changedCount + '개 품목</strong>의 추천 시세가 계산되었습니다.'
    );
  } finally {
    if (btn) btn.disabled = false;
  }
}

function cancelRecommendedPrices() {
  recommendedPricesMap = {};
  renderAdminPanel();
  showToastAlert(
    '시세 계산 취소',
    '추천 시세 미리보기가 초기화되었습니다. 기존 시세가 그대로 유지됩니다.'
  );
}

function toggleRecommendedItemCheck(itemId, isChecked) {
  const key = String(itemId);
  if (recommendedPricesMap[key]) {
    recommendedPricesMap[key].checked = Boolean(isChecked);
    updateApplyRecBtnCount();
  }
}

function updateApplyRecBtnCount() {
  const applyBtn = document.getElementById('btnApplyRecommendedPrices');
  const cancelBtn = document.getElementById('btnCancelRecommendedPrices');
  const hasRecData = Object.keys(recommendedPricesMap).length > 0;

  if (applyBtn) {
    const checkedCount = Object.values(recommendedPricesMap).filter(r => !r.fixed && r.checked).length;
    applyBtn.textContent = '✅ 선택 시세 일괄 반영 (' + checkedCount + '개)';
    applyBtn.disabled = checkedCount === 0;
  }

  if (cancelBtn) {
    cancelBtn.classList.toggle('hidden', !hasRecData);
  }
}

async function applyRecommendedPrices(btn) {
  const updates = Object.entries(recommendedPricesMap)
    .filter(([, rec]) => !rec.fixed && rec.checked)
    .map(([idStr, rec]) => ({
      id: Number(idStr),
      buy: Number(rec.buy),
      sell: Number(rec.sell),
      stopBuying: Boolean(rec.stopBuying)
    }));

  if (updates.length === 0) {
    alert('반영할 추천 시세 품목을 선택해 주세요.');
    return;
  }

  if (!confirm('선택한 ' + updates.length + '개 품목의 매입가·판매가 및 매입중단 상태를 즉시 적용하시겠습니까?')) return;

  if (btn) btn.disabled = true;
  try {
    const { data: updatedCount, error } = await db.rpc('admin_apply_recommended_prices', {
      p_admin_code: getHrAuthToken(),
      p_updates: updates
    });

    if (error) {
      alert('시세 일괄 반영 실패: ' + error.message);
      return;
    }

    recommendedPricesMap = {};
    await fetchSurfaceData();
    showReceipt(
      '반자동 시세 일괄 반영 완료',
      '총 <strong>' + Number(updatedCount || updates.length) + '개 품목</strong>의 시세가 매장 전체에 즉시 반영되었습니다.'
    );
  } finally {
    if (btn) btn.disabled = false;
  }
}

const _origRenderAdminPanelStep4 = renderAdminPanel;
renderAdminPanel = function () {
  _origRenderAdminPanelStep4();

  const isMasterAdmin = Boolean(state.adminCodeToken);
  const canManageItems = isMasterAdmin || canManageTopHr();
  const itemsCard = document.getElementById('adminMasterItemsCard');
  if (!canManageItems || !itemsCard) return;

  const headerEl = itemsCard.querySelector('.card-header');
  const addBtn = document.getElementById('adminAddItemBtn');

  if (headerEl && addBtn && !document.getElementById('btnCalcRecommendedPrices')) {
    const btnGroup = document.createElement('div');
    btnGroup.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; align-items:center;';

    const calcBtn = document.createElement('button');
    calcBtn.id = 'btnCalcRecommendedPrices';
    calcBtn.type = 'button';
    calcBtn.className = 'btn btn-gold btn-sm';
    calcBtn.innerHTML = '🔄 추천 시세 계산';
    calcBtn.onclick = function () { calculateRecommendedPrices(this); };

    const applyBtn = document.createElement('button');
    applyBtn.id = 'btnApplyRecommendedPrices';
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-green btn-sm';
    applyBtn.innerHTML = '✅ 선택 시세 일괄 반영 (0개)';
    applyBtn.disabled = true;
    applyBtn.onclick = function () { applyRecommendedPrices(this); };

    const cancelBtn = document.createElement('button');
    cancelBtn.id = 'btnCancelRecommendedPrices';
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-gray btn-sm hidden';
    cancelBtn.innerHTML = '✖ 계산 취소';
    cancelBtn.onclick = cancelRecommendedPrices;

    addBtn.parentNode.insertBefore(btnGroup, addBtn);
    btnGroup.appendChild(calcBtn);
    btnGroup.appendChild(applyBtn);
    btnGroup.appendChild(cancelBtn);
    btnGroup.appendChild(addBtn);
  }

  const tableEl = document.getElementById('adminItemTableBody')?.closest('table');
  const theadRow = tableEl?.querySelector('thead tr');
  if (theadRow && !theadRow.dataset.enhancedStep4) {
    theadRow.dataset.enhancedStep4 = 'true';
    theadRow.innerHTML =
      '<th style="width:42px; text-align:center;">선택</th>' +
      '<th>소속</th>' +
      '<th>층/구분</th>' +
      '<th>품목명</th>' +
      '<th>설명</th>' +
      '<th>매입가(원) / 추천</th>' +
      '<th>판매가(원) / 추천</th>' +
      '<th>재고 (점유칸)</th>' +
      '<th>마진율 · 상태</th>' +
      '<th>관리</th>';
  }

  const itemTbody = document.getElementById('adminItemTableBody');
  if (itemTbody) {
    itemTbody.innerHTML = state.items.map(item => {
      const id = Number(item.id);
      const shopBadgeClass = item.shop === '스토어 직영' ? 'badge-direct' : 'badge-shop';
      const rec = recommendedPricesMap[String(id)];
      const curBuy = Number(item.buy_price) || 0;
      const curSell = Number(item.sell_price) || 0;
      const stock = Number(item.stock) || 0;
      const isLocked = Boolean(item.price_locked);
      const curMargin = curSell > 0 ? (((curSell - curBuy) / curSell) * 100).toFixed(1) : '0.0';
      const isStopBuying = Boolean(item.stop_buying);

      const checkCol = (isLocked || (rec && rec.fixed))
        ? '<span title="시세 고정 잠금됨">🔒</span>'
        : rec
          ? '<input type="checkbox" style="width:16px; height:16px; accent-color:#c8a252; cursor:pointer;" ' + (rec.checked ? 'checked' : '') + ' onchange="toggleRecommendedItemCheck(' + id + ', this.checked)" />'
          : '<span style="color:#64748b;">-</span>';

      const buyRecHtml = rec
        ? (rec.fixed
            ? '<span class="price-rec-badge" style="color:#94a3b8;">고정 잠금</span>'
            : '<span class="price-rec-badge">→ ' + Number(rec.buy).toLocaleString() + '원</span>')
        : '';

      const sellRecHtml = rec
        ? (rec.fixed
            ? '<span class="price-rec-badge" style="color:#94a3b8;">고정 잠금</span>'
            : '<span class="price-rec-badge">→ ' + Number(rec.sell).toLocaleString() + '원</span>')
        : '';

      const slotSubHtml = rec && rec.usedSlots !== undefined
        ? '<div style="font-size:11px; color:' + (rec.usedSlots > rec.targetSlots * 1.5 ? '#f87171' : '#a1a1aa') + '; margin-top:3px;">약 ' + rec.usedSlots + '칸 / 적정 ' + rec.targetSlots + '칸</div>'
        : '';

      let statusHtml = '';
      if (isLocked || (rec && rec.fixed)) {
        statusHtml = '<span class="margin-pill-lock">🔒 고정 (' + curMargin + '%)</span>';
      } else if (rec) {
        const pillCls = Number(rec.marginRate) >= 10 ? 'margin-pill-safe' : 'margin-pill-warn';
        statusHtml =
          '<span class="' + pillCls + '">추천 ' + rec.marginRate + '%</span>' +
          '<div style="font-size:11px; color:#d4d4d8; margin-top:3px;">' + escapeHTML(rec.statusLabel) + '</div>';
      } else {
        const pillCls = Number(curMargin) >= 10 ? 'margin-pill-safe' : 'margin-pill-warn';
        statusHtml = '<span class="' + pillCls + '">현재 ' + curMargin + '%</span>';
      }

      const lockBtn = isLocked
        ? '<button type="button" class="btn btn-dark btn-sm" onclick="toggleItemPriceLock(' + id + ', false)" title="시세 고정 잠금 해제">🔒 고정해제</button>'
        : '<button type="button" class="btn btn-gray btn-sm" onclick="toggleItemPriceLock(' + id + ', true)" title="자동 시세 계산에서 제외">🔓 시세고정</button>';

      const stopBuyBtn = isStopBuying
        ? '<button type="button" class="btn btn-green btn-sm" onclick="toggleItemStopBuying(' + id + ', false)">매입재개</button>'
        : '<button type="button" class="btn btn-gold btn-sm" onclick="toggleItemStopBuying(' + id + ', true)">매입중단</button>';

      const actionWrap = '<div style="display:flex; gap:4px; flex-wrap:wrap;">' + lockBtn + stopBuyBtn + '<button type="button" class="btn btn-red btn-sm" onclick="deleteItem(' + id + ')">삭제</button></div>';

      return '<tr>' +
        '<td style="text-align:center;">' + checkCol + '</td>' +
        '<td><span class="badge ' + shopBadgeClass + '">' + escapeHTML(item.shop) + '</span></td>' +
        '<td>' + escapeHTML(item.floor) + '</td>' +
        '<td><strong>' + escapeHTML(item.name) + '</strong>' + (isStopBuying ? ' <span class="badge badge-rejected" style="font-size:10px;">매입중단</span>' : '') + '</td>' +
        '<td>' + escapeHTML(item.description) + '</td>' +
        '<td><input type="number" class="inline-input" value="' + curBuy + '" onchange="editItemField(' + id + ', \'buy_price\', this.value)" />' + buyRecHtml + '</td>' +
        '<' + 'td><input type="number" class="inline-input" value="' + curSell + '" onchange="editItemField(' + id + ', \'sell_price\', this.value)" />' + sellRecHtml + '<' + '/td>' +
        '<' + 'td><input type="number" class="inline-input" value="' + stock + '" onchange="editItemField(' + id + ', \'stock\', this.value)" />' + slotSubHtml + '<' + '/td>' +
        '<' + 'td>' + statusHtml + '<' + '/td>' +
        '<' + 'td>' + actionWrap + '<' + '/td>' +
      '<' + '/tr>';
    }).join('');
  }
  updateApplyRecBtnCount();
};
// =========================================================
// 16. 품목별 1세트(인벤토리 1칸) 퀵 수량 선택 & 거래내역 세트 환산 표시
// =========================================================
function getItemSetSize(itemName, floor) {
  const cleanName = String(itemName || '').trim();
  if (cleanName === '화약') return 100;
  if (cleanName === '천') return 50;
  if (
    cleanName === '금주괴' ||
    cleanName === '알루미늄' ||
    cleanName === '나무' ||
    cleanName === '유황' ||
    cleanName.includes('철주괴')
  ) {
    return 15;
  }
  if (cleanName === '드릴 부품' || cleanName === '드릴부품') return 10;
  if (cleanName === '전자제어부품') return 5;
  if (floor === '1F 원자재관') return 15;
  if (floor === '2F 정밀부품관') return 5;
  return 5;
}

function formatQtyWithSet(qty, itemName, floor) {
  const numQty = Number(qty) || 0;
  const setSize = getItemSetSize(itemName, floor);
  if (numQty <= 0 || setSize <= 1) return numQty.toLocaleString() + '개';

  const sets = Math.floor(numQty / setSize);
  const rem = numQty % setSize;

  if (sets > 0 && rem === 0) {
    return numQty.toLocaleString() + '개 <span style="color:#fbbf24; font-size:11.5px; font-weight:700;">(' + sets + '세트)</span>';
  }
  if (sets > 0 && rem > 0) {
    return numQty.toLocaleString() + '개 <span style="color:#a1a1aa; font-size:11px;">(' + sets + '세트+' + rem + '개)</span>';
  }
  return numQty.toLocaleString() + '개 <span style="color:#71717a; font-size:11px;">(1세트=' + setSize + '개)</span>';
}

function setOrderModalSetQty(deltaSets, isExact = false) {
  const qtyInput = document.getElementById('orderQty');
  if (!qtyInput || !state.selectedOrderItem) return;

  const setSize = getItemSetSize(state.selectedOrderItem.name, state.selectedOrderItem.floor);
  const curQty = Math.max(0, parseInt(qtyInput.value, 10) || 0);
  const nextQty = isExact ? (deltaSets * setSize) : (curQty + deltaSets * setSize);

  qtyInput.value = Math.max(1, nextQty);
  qtyInput.dispatchEvent(new Event('input', { bubbles: true }));
  updateOrderModalSetHint();
}

function updateOrderModalSetHint() {
  const hintEl = document.getElementById('orderModalSetHint');
  const qtyInput = document.getElementById('orderQty');
  if (!hintEl || !qtyInput || !state.selectedOrderItem) return;

  const setSize = getItemSetSize(state.selectedOrderItem.name, state.selectedOrderItem.floor);
  const numQty = Math.max(1, parseInt(qtyInput.value, 10) || 1);
  const sets = Math.floor(numQty / setSize);
  const rem = numQty % setSize;

  let setText = '';
  if (sets > 0 && rem === 0) setText = '총 ' + sets + '세트';
  else if (sets > 0) setText = sets + '세트 + ' + rem + '개';
  else setText = '1세트 미만 (1세트 = ' + setSize + '개)';

  hintEl.innerHTML = '1세트 기준: <strong>' + setSize + '개</strong> · 현재 선택: <strong style="color:#fbbf24;">' + setText + '</strong>';
}

const _origOpenOrderModalSet = openOrderModal;
openOrderModal = function (itemId, defaultType = '구매 신청') {
  _origOpenOrderModalSet(itemId, defaultType);

  const item = state.selectedOrderItem;
  const qtyInput = document.getElementById('orderQty');
  if (!item || !qtyInput) return;

  const setSize = getItemSetSize(item.name, item.floor);

  let bar = document.getElementById('orderModalSetQuickBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'orderModalSetQuickBar';
    bar.style.cssText = 'margin-top:8px; display:flex; flex-direction:column; gap:6px;';
    qtyInput.parentNode.appendChild(bar);

    qtyInput.addEventListener('input', updateOrderModalSetHint);
  }

  bar.innerHTML =
    '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-dark btn-sm" onclick="setOrderModalSetQty(1, true)">1세트 (' + setSize + '개)</button>' +
      '<button type="button" class="btn btn-gold btn-sm" onclick="setOrderModalSetQty(1, false)">+1세트</button>' +
      '<button type="button" class="btn btn-gold btn-sm" onclick="setOrderModalSetQty(5, false)">+5세트 (' + (setSize * 5) + '개)</button>' +
      '<button type="button" class="btn btn-gray btn-sm" onclick="document.getElementById(\'orderQty\').value=1; updateOrderModalSetHint(); document.getElementById(\'orderQty\').dispatchEvent(new Event(\'input\'));">1개 초기화</button>' +
    '</div>' +
    '<div id="orderModalSetHint" style="font-size:12px; color:#a1a1aa;"></div>';

  updateOrderModalSetHint();
};

function enhanceCartModalRows() {
  const listEl = document.getElementById('cartItemsList');
  if (!listEl || state.cart.length === 0) return;

  const rows = listEl.children;
  state.cart.forEach((entry, idx) => {
    const rowEl = rows[idx];
    if (!rowEl) return;

    const item = state.items.find(i => Number(i.id) === Number(entry.itemId));
    if (!item) return;

    const setSize = getItemSetSize(item.name, item.floor);
    const numQty = Number(entry.qty) || 0;
    const sets = Math.floor(numQty / setSize);
    const rem = numQty % setSize;
    const setLabel = sets > 0
      ? (rem === 0 ? sets + '세트' : sets + '세트+' + rem + '개')
      : '1세트=' + setSize + '개';

    const qtyInputEl = rowEl.querySelector('input[type="number"]');
    if (qtyInputEl) {
      qtyInputEl.value = numQty;
      qtyInputEl.style.width = '76px';
      qtyInputEl.style.minWidth = '76px';
      qtyInputEl.style.textAlign = 'center';
    }

    rowEl.style.flexWrap = 'wrap';

    const existingQuick = rowEl.querySelector('.cart-set-quick-wrap');
    if (existingQuick) existingQuick.remove();

    const quickWrap = document.createElement('div');
    quickWrap.className = 'cart-set-quick-wrap';
    quickWrap.style.cssText = 'width:100%; display:flex; align-items:center; justify-content:space-between; gap:6px; margin-top:8px; padding-top:8px; border-top:1px dashed #27272a;';
    quickWrap.innerHTML =
      '<span style="font-size:11.5px; color:#fbbf24; font-weight:700; white-space:nowrap;">📦 현재: ' + numQty.toLocaleString() + '개 (' + setLabel + ')</span>' +
      '<div style="display:flex; gap:5px; flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-gold btn-sm" style="padding:3px 8px; font-size:11px;" onclick="addCartItemSet(' + idx + ', 1)">+1세트(' + setSize + '개)</button>' +
        '<button type="button" class="btn btn-dark btn-sm" style="padding:3px 8px; font-size:11px;" onclick="addCartItemSet(' + idx + ', 5)">+5세트</button>' +
      '</div>';

    rowEl.appendChild(quickWrap);
  });
}

function addCartItemSet(idx, deltaSets) {
  const entry = state.cart[idx];
  if (!entry) return;
  const item = state.items.find(i => Number(i.id) === Number(entry.itemId));
  if (!item) return;

  const setSize = getItemSetSize(item.name, item.floor);
  const curQty = Number(entry.qty) || 0;
  const nextQty = (curQty === 1 && deltaSets === 1) ? setSize : (curQty + setSize * deltaSets);

  changeCartItemQty(idx, nextQty);
}

const _origRenderCartModalSet = renderCartModal;
renderCartModal = function () {
  _origRenderCartModalSet();
  enhanceCartModalRows();
};

const _origChangeCartItemQtySet = changeCartItemQty;
changeCartItemQty = function (idx, val) {
  _origChangeCartItemQtySet(idx, val);
  enhanceCartModalRows();
};

const _origChangeCartItemTypeSet = changeCartItemType;
changeCartItemType = function (idx, val) {
  _origChangeCartItemTypeSet(idx, val);
  enhanceCartModalRows();
};
// =========================================================
// 17. 거래내역 세트 환산 표시 & 장바구니 묶음 주문(GRP-) 1줄 통합 처리
// =========================================================
const expandedOrderGroups = {};

function getOrderGroupKey(orderCode) {
  const code = String(orderCode || '').trim();
  const match = code.match(/^(GRP-[A-Z0-9]+)-\d+$/i);
  return match ? match[1] : null;
}

function toggleOrderGroupDetail(groupKey) {
  expandedOrderGroups[groupKey] = !expandedOrderGroups[groupKey];
  renderOrders();
}

async function processOrderGroupAction(groupKey, actionType, btn) {
  const targets = state.orders.filter(o => getOrderGroupKey(o.order_code) === groupKey);
  if (targets.length === 0) return;

  const labelMap = {
    approve: '일괄 거래승인',
    complete: '일괄 거래완료',
    reject: '일괄 거절'
  };
  const actionLabel = labelMap[actionType] || actionType;

  if (!confirm('묶음 주문 총 ' + targets.length + '건을 한 번에 [' + actionLabel + '] 처리하시겠습니까?')) {
    return;
  }

  const authAdmin = getHrAuthToken();
  const authStaff = state.staffCodeToken || '';

  let handlerStr = '';
  if (state.currentStaff) {
    const mgrInfo = state.managers.find(m => Number(m.id) === Number(state.currentStaff.id));
    const contactStr = mgrInfo?.contact ? ' (' + mgrInfo.contact + ')' : '';
    handlerStr = state.currentStaff.name + contactStr;
  } else if (state.adminCodeToken) {
    handlerStr = '총괄 관리자';
  }

  if (btn) btn.disabled = true;
  try {
    for (const ord of targets) {
      const code = String(ord.order_code).trim();

      if (actionType === 'approve' && ord.status === '심사대기') {
        const { error } = await db.rpc('manage_order_secure', {
          p_admin_code: authAdmin,
          p_staff_code: authStaff,
          p_action: 'APPROVE',
          p_order_code: code,
          p_handler_name: handlerStr
        });
        if (error) {
          alert('일괄 승인 중 오류: ' + error.message);
          return;
        }
      } else if (actionType === 'complete' && ord.status !== '거래완료' && ord.status !== '거절') {
        const targetItem = state.items.find(i => i.name === ord.item_name && i.shop === ord.shop);
        if (targetItem) {
          const qty = Number(ord.qty) || 0;
          const currentStock = Number(targetItem.stock) || 0;
          const isSupply = ord.type === '판매 신청' || ord.type === '납품 신청';
          const newStock = isSupply ? currentStock + qty : Math.max(0, currentStock - qty);
          await db.from('items').update({ stock: newStock }).eq('id', Number(targetItem.id));
        }

        const { error } = await db.rpc('manage_order_secure', {
          p_admin_code: authAdmin,
          p_staff_code: authStaff,
          p_action: 'COMPLETE',
          p_order_code: code
        });
        if (error) {
          alert('일괄 완료 중 오류: ' + error.message);
          return;
        }
      } else if (actionType === 'reject' && ord.status !== '거래완료') {
        const { error } = await db.rpc('manage_order_secure', {
          p_admin_code: authAdmin,
          p_staff_code: authStaff,
          p_action: 'REJECT',
          p_order_code: code
        });
        if (error) {
          alert('일괄 거절 중 오류: ' + error.message);
          return;
        }
      }
    }

    await fetchSurfaceData();
    showToastAlert(
      '묶음 ' + actionLabel + ' 완료',
      '묶음 주문 <strong>' + targets.length + '건</strong>이 일괄 처리되었습니다.'
    );
  } finally {
    if (btn) btn.disabled = false;
  }
}

const _origRenderOrdersFinal = renderOrders;
renderOrders = function () {
  _origRenderOrdersFinal();

  const isStaffOrAdmin = Boolean(state.adminCodeToken || state.currentStaff);
  const itemFloorMap = {};
  state.items.forEach(it => {
    itemFloorMap[String(it.name || '').trim()] = it.floor;
  });

  ['orderTableBody', 'completedOrderTableBody'].forEach(tbodyId => {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;

    const isCompletedTable = (tbodyId === 'completedOrderTableBody');
    const sourceOrders = state.orders.filter(o =>
      isCompletedTable ? o.status === '거래완료' : o.status !== '거래완료'
    );

    const groupMap = {};
    sourceOrders.forEach(o => {
      const gKey = getOrderGroupKey(o.order_code);
      if (gKey) {
        if (!groupMap[gKey]) groupMap[gKey] = [];
        groupMap[gKey].push(o);
      }
    });

    const rows = Array.from(tbody.querySelectorAll('tr'));
    const renderedGroups = new Set();

    rows.forEach(tr => {
      const tds = tr.querySelectorAll('td');
      if (tds.length < 7) return;

      // 1) 단건 행도 품목 및 수량 칸(tds[3])에 세트 환산 표시 적용
      const itemCellText = (tds[3].textContent || '').trim();
      const singleMatch = itemCellText.match(/^(.+?)\s*\((\d[\d,]*)\s*개\)$/);
      if (singleMatch) {
        const iName = singleMatch[1].trim();
        const iQty = parseInt(singleMatch[2].replace(/,/g, ''), 10);
        const fl = itemFloorMap[iName] || '';
        tds[3].innerHTML = '<strong>' + escapeHTML(iName) + '</strong> (' + formatQtyWithSet(iQty, iName, fl) + ')';
      }

      // 2) 장바구니 묶음 주문(GRP-) 1줄 통합 표시
      const rawCode = (tds[0].querySelector('strong')?.textContent || tds[0].textContent || '').trim();
      const gKey = getOrderGroupKey(rawCode);
      if (!gKey || !groupMap[gKey] || groupMap[gKey].length <= 1) return;

      if (renderedGroups.has(gKey)) {
        tr.remove();
        return;
      }
      renderedGroups.add(gKey);

      const members = groupMap[gKey];
      const first = members[0];
      const isExpanded = Boolean(expandedOrderGroups[gKey]);

      let buySum = 0;
      let sellSum = 0;
      let totalQty = 0;
      members.forEach(m => {
        const amt = Number(m.total_price) || 0;
        totalQty += Number(m.qty) || 0;
        if (m.type === '구매 신청') buySum += amt;
        else sellSum += amt;
      });

      const typeSummary = (buySum > 0 && sellSum > 0)
        ? '<span class="badge badge-approved">🛒 구매</span> + <span class="badge badge-wait">📦 판매</span>'
        : (buySum > 0
            ? '<span class="badge badge-approved">🛒 구매 신청</span>'
            : '<span class="badge badge-wait">📦 판매 신청</span>');

      let priceSummaryHtml = '';
      if (buySum > 0 && sellSum > 0) {
        const net = buySum - sellSum;
        priceSummaryHtml =
          '<div style="font-size:12px; color:#34d399;">구매 ' + buySum.toLocaleString() + '원</div>' +
          '<div style="font-size:12px; color:#60a5fa;">판매 ' + sellSum.toLocaleString() + '원</div>' +
          '<div style="font-weight:800; color:#fbbf24; font-size:12.5px;">순차액 ' + (net >= 0 ? '+' : '') + net.toLocaleString() + '원</div>';
      } else {
        const singleSum = buySum > 0 ? buySum : sellSum;
        priceSummaryHtml = '<strong style="color:#fbbf24;">' + singleSum.toLocaleString() + '원</strong>';
      }

      const toggleBtnText = isExpanded ? '▲ 접기' : '▼ 상세 (' + members.length + '건)';
      tds[0].innerHTML =
        '<div style="font-weight:800; color:#fbbf24;">' + escapeHTML(gKey) + '</div>' +
        '<button type="button" class="btn btn-dark btn-sm" style="margin-top:4px; padding:2px 7px; font-size:11px;" onclick="toggleOrderGroupDetail(\'' + escapeHTML(gKey) + '\')">' + toggleBtnText + '</button>';

      tds[2].innerHTML = typeSummary;
      tds[3].innerHTML =
        '<span class="badge badge-shop" style="margin-right:5px;">묶음 ' + members.length + '건</span>' +
        '<strong>' + escapeHTML(first.item_name) + '</strong> 외 ' + (members.length - 1) + '건 ' +
        '<span style="color:#a1a1aa; font-size:12px;">(총 ' + totalQty.toLocaleString() + '개)</span>';
      tds[4].innerHTML = priceSummaryHtml;

      // 담당자 일괄 처리 버튼 (진행 중인 거래 표일 때)
      if (!isCompletedTable && isStaffOrAdmin && tds.length >= 9) {
        const actionCell = tds[8];
        const hasPending = members.some(m => m.status === '심사대기');
        const hasActive = members.some(m => m.status !== '거래완료' && m.status !== '거절');

        let batchBtns = '<div style="display:flex; gap:4px; flex-wrap:wrap;">';
        if (hasPending) {
          batchBtns += '<button type="button" class="btn btn-green btn-sm" onclick="processOrderGroupAction(\'' + escapeHTML(gKey) + '\', \'approve\', this)">일괄승인</button>';
        }
        if (hasActive) {
          batchBtns += '<button type="button" class="btn btn-blue btn-sm" onclick="processOrderGroupAction(\'' + escapeHTML(gKey) + '\', \'complete\', this)">일괄완료</button>';
          batchBtns += '<button type="button" class="btn btn-red btn-sm" onclick="processOrderGroupAction(\'' + escapeHTML(gKey) + '\', \'reject\', this)">일괄거절</button>';
        }
        batchBtns += '</div>';
        actionCell.innerHTML = batchBtns;
      }

      // 상세 펼치기 서브 행 삽입
      if (isExpanded) {
        const detailTr = document.createElement('tr');
        const colSpan = tds.length;

        const detailListHtml = members.map(m => {
          const fl = itemFloorMap[String(m.item_name || '').trim()] || '';
          const qtyFormatted = formatQtyWithSet(m.qty, m.item_name, fl);
          const typeBadge = m.type === '구매 신청'
            ? '<span class="badge badge-approved" style="font-size:10.5px;">구매</span>'
            : '<span class="badge badge-wait" style="font-size:10.5px;">판매</span>';

          return '<div style="display:flex; justify-content:space-between; align-items:center; padding:6px 10px; border-bottom:1px solid #27272a; font-size:12.5px; gap:10px; flex-wrap:wrap;">' +
            '<div>' + typeBadge + ' <strong>' + escapeHTML(m.item_name) + '</strong> · ' + qtyFormatted + ' <span style="color:#71717a;">(' + escapeHTML(m.order_code) + ')</span></div>' +
            '<div style="color:#e4e4e7; font-weight:700;">' + Number(m.total_price).toLocaleString() + '원 <span style="color:#a1a1aa; font-weight:400;">[' + escapeHTML(m.status) + ']</span></div>' +
          '</div>';
        }).join('');

        detailTr.innerHTML =
          '<td colspan="' + colSpan + '" style="padding:10px 16px; background:#09090b; border-left:3px solid #c8a252;">' +
            '<div style="font-size:11.5px; color:#fbbf24; font-weight:800; margin-bottom:6px;">📦 장바구니 묶음 상세 내역 (' + escapeHTML(gKey) + ')</div>' +
            detailListHtml +
          '</td>';

        tr.parentNode.insertBefore(detailTr, tr.nextSibling);
      }
    });
  });
};
// =========================================================
// 18. 신규 품목 등록 시 1칸(1세트) 수량 & 적정 칸 수 입력 및 전체 연동
// =========================================================
const _origGetItemSetSize = getItemSetSize;
getItemSetSize = function (itemName, floor) {
  const cleanName = String(itemName || '').trim();
  const matched = state.items.find(it => String(it.name || '').trim() === cleanName);
  if (matched && Number(matched.stack_size) > 0) {
    return Number(matched.stack_size);
  }
  return _origGetItemSetSize(itemName, floor);
};

function ensureNewItemSlotInputs() {
  const stockInput = document.getElementById('newItemStock');
  if (!stockInput || document.getElementById('newItemStackSizeWrap')) return;

  const parentGroup = stockInput.closest('.form-group') || stockInput.parentNode;
  if (!parentGroup || !parentGroup.parentNode) return;

  const wrap = document.createElement('div');
  wrap.id = 'newItemStackSizeWrap';
  wrap.style.cssText = 'display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-top:12px; margin-bottom:12px; padding:12px; background:#09090b; border:1px solid #3f3f46; border-radius:8px;';

  const col1 =
    '<' + 'div class="form-group" style="margin:0;">' +
      '<' + 'label style="color:#fbbf24;">📦 1칸(1세트) 최대 수량<' + '/label>' +
      '<' + 'input type="number" id="newItemStackSize" min="1" value="15" required placeholder="예: 15, 50, 100" />' +
      '<' + 'span style="font-size:11px; color:#a1a1aa; margin-top:3px;">인벤토리 1슬롯당 들어가는 개수<' + '/span>' +
    '<' + '/div>';

  const col2 =
    '<' + 'div class="form-group" style="margin:0;">' +
      '<' + 'label style="color:#34d399;">🗄️ 창고 적정 보유 칸 수<' + '/label>' +
      '<' + 'input type="number" id="newItemTargetSlots" min="1" value="20" required placeholder="예: 20" />' +
      '<' + 'span style="font-size:11px; color:#a1a1aa; margin-top:3px;">적정 칸 수 초과 시 할인·매입중단 판단<' + '/span>' +
    '<' + '/div>';

  wrap.innerHTML = col1 + col2;
  parentGroup.parentNode.insertBefore(wrap, parentGroup.nextSibling);

  const floorSelect = document.getElementById('newItemFloor');
  if (floorSelect) {
    floorSelect.addEventListener('change', () => {
      const stackEl = document.getElementById('newItemStackSize');
      const slotEl = document.getElementById('newItemTargetSlots');
      if (!stackEl || !slotEl) return;
      if (floorSelect.value === '1F 원자재관') {
        stackEl.value = 15;
        slotEl.value = 20;
      } else if (floorSelect.value === '2F 정밀부품관') {
        stackEl.value = 5;
        slotEl.value = 20;
      } else {
        stackEl.value = 5;
        slotEl.value = 10;
      }
    });
  }
}

const _origOpenAddItemModalSlot = openAddItemModal;
openAddItemModal = function (targetShop) {
  _origOpenAddItemModalSlot(targetShop);
  ensureNewItemSlotInputs();

  const floorSelect = document.getElementById('newItemFloor');
  const stackEl = document.getElementById('newItemStackSize');
  const slotEl = document.getElementById('newItemTargetSlots');
  if (stackEl && slotEl) {
    const is1F = !floorSelect || floorSelect.value === '1F 원자재관';
    stackEl.value = is1F ? 15 : 5;
    slotEl.value = is1F ? 20 : 15;
  }
};

submitNewItem = async function () {
  const floor = document.getElementById('newItemFloor').value;
  const name = document.getElementById('newItemName').value.trim();
  const description = document.getElementById('newItemDesc').value.trim();
  const buy_price = parseInt(document.getElementById('newItemBuy').value, 10);
  const sell_price = parseInt(document.getElementById('newItemSell').value, 10);
  const stock = parseInt(document.getElementById('newItemStock').value, 10);
  const stack_size = Math.max(1, parseInt(document.getElementById('newItemStackSize')?.value, 10) || 15);
  const target_slots = Math.max(1, parseInt(document.getElementById('newItemTargetSlots')?.value, 10) || 20);

  const { error } = await db.from('items').insert([{
    shop: state.addItemTargetShop,
    floor,
    name,
    description,
    buy_price,
    sell_price,
    stock,
    stack_size,
    target_slots
  }]);
  if (error) throw error;
  closeModal('addItemModal');
  await fetchSurfaceData();
  showToastAlert(
    '신규 품목 등록 완료',
    '<' + 'strong>' + escapeHTML(name) + '<' + '/strong> (1세트=' + stack_size + '개 · 적정 ' + target_slots + '칸)이 등록되었습니다.'
  );
};
// =========================================================
// 19. DB 연동 동적 가공 원가 계산기 (+레시피 추가/삭제) & 거래완료 개별 삭제
// =========================================================
state.craftRecipes = [];

async function fetchCraftRecipes() {
  const { data, error } = await db
    .from('craft_recipes')
    .select('*')
    .order('id', { ascending: true });

  if (!error && data) {
    state.craftRecipes = data;
    renderStaffCraftCalculator();
  }
}

function getItemBuyPriceByName(name) {
  const found = state.items.find(i => String(i.name || '').trim() === name);
  return found ? Number(found.buy_price) || 0 : 0;
}

function getItemSellPriceByName(name) {
  const found = state.items.find(i => String(i.name || '').trim() === name);
  return found ? Number(found.sell_price) || 0 : 0;
}

async function openAddCraftRecipePrompt() {
  const productName = prompt('새로 추가할 제작 완제품 이름을 입력하세요 (예: 고급 총기 부품):');
  if (!productName || !productName.trim()) return;

  const outputQty = Math.max(1, parseInt(prompt('1회 제작 시 완성되는 수량 (기본 1개):', '1'), 10) || 1);
  const rawIng = prompt(
    '필요한 재료를 "품목명:개수" 형태로 쉼표(,)로 구분해 입력하세요.\n' +
    '예시) 철주괴:5, 알루미늄:2, 화약:1'
  );
  if (!rawIng || !rawIng.trim()) return;

  const ingredients = [];
  rawIng.split(',').forEach(part => {
    const seg = part.trim().split(':');
    const iName = (seg[0] || '').trim();
    const iQty = Math.max(1, parseInt(seg[1], 10) || 1);
    if (iName) {
      ingredients.push({ itemName: iName, qty: iQty });
    }
  });

  if (ingredients.length === 0) {
    alert('올바른 재료 형식으로 입력해 주세요. (예: 철주괴:5, 알루미늄:2)');
    return;
  }

  const { error } = await db.rpc('manage_craft_recipe_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: 'ADD',
    p_product_name: productName.trim(),
    p_output_qty: outputQty,
    p_ingredients: ingredients
  });

  if (error) {
    alert('레시피 등록 실패: ' + error.message);
    return;
  }

  await fetchCraftRecipes();
  showToastAlert('신규 레시피 등록 완료', '[' + escapeHTML(productName.trim()) + '] 제작 원가 계산기가 추가되었습니다.');
}

async function deleteCraftRecipe(recipeId, productName) {
  if (!confirm('[' + productName + '] 제작 레시피를 삭제하시겠습니까?')) return;

  const { error } = await db.rpc('manage_craft_recipe_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: 'DELETE',
    p_recipe_id: Number(recipeId)
  });

  if (error) {
    alert('레시피 삭제 실패: ' + error.message);
    return;
  }

  await fetchCraftRecipes();
  showToastAlert('레시피 삭제 완료', '[' + escapeHTML(productName) + '] 레시피가 삭제되었습니다.');
}

function renderStaffCraftCalculator() {
  const listWrap = document.getElementById('staffCraftRecipeList');
  if (!listWrap) return;

  const craftCount = Math.max(1, parseInt(document.getElementById('staffCraftBatchInput')?.value, 10) || 1);
  const depositRate = getCompanyDepositRate();
  const netFactor = Math.max(0, (100 - depositRate) / 100);

  if (!state.craftRecipes || state.craftRecipes.length === 0) {
    listWrap.innerHTML = '<div style="text-align:center; color:#64748b; padding:24px;">등록된 제작 레시피가 없습니다. 상단 [+ 신규 제작 레시피 추가] 버튼을 눌러 등록하세요.</div>';
    return;
  }

  listWrap.innerHTML = state.craftRecipes.map(recipe => {
    const ings = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
    const outQty = Math.max(1, Number(recipe.output_qty) || 1);
    let batchCost = 0;

    const ingLines = ings.map(ing => {
      const unitBuy = getItemBuyPriceByName(ing.itemName);
      const subCost = unitBuy * Number(ing.qty || 0);
      batchCost += subCost;
      const totalNeed = Number(ing.qty || 0) * craftCount;
      const noteText = ing.note ? ' <span style="color:#71717a;">(' + escapeHTML(ing.note) + ')</span>' : '';

      return '<div style="display:flex; justify-content:space-between; font-size:12.5px; color:#d4d4d8; padding:3px 0;">' +
        '<span>• ' + escapeHTML(ing.itemName) + ' ' + ing.qty + '개 (총 <strong>' + totalNeed.toLocaleString() + '개</strong>)' + noteText + '</span>' +
        '<span style="color:#a1a1aa;">' + subCost.toLocaleString() + '원</span>' +
      '</div>';
    }).join('');

    const unitCost = Math.round(batchCost / outQty);
    const sellPrice = getItemSellPriceByName(recipe.product_name);
    const afterDeposit = Math.floor(sellPrice * netFactor);
    const unitProfit = afterDeposit - unitCost;
    const totalProduced = outQty * craftCount;
    const totalProfit = unitProfit * totalProduced;
    const profitColor = unitProfit >= 0 ? '#34d399' : '#f87171';
    const safeName = escapeHTML(recipe.product_name);

    return '<div style="background:#09090b; border:1px solid #27272a; border-radius:10px; padding:14px 16px;">' +
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; padding-bottom:8px; border-bottom:1px solid #27272a; gap:8px;">' +
        '<div>' +
          '<strong style="font-size:15px; color:#fbbf24;">⚙️ ' + safeName + '</strong>' +
          (outQty > 1 ? ' <span style="font-size:11px; color:#a1a1aa;">(1회 ' + outQty + '개 생산)</span>' : '') +
        '</div>' +
        '<div style="display:flex; align-items:center; gap:6px;">' +
          '<span style="font-size:12px; color:#a1a1aa;">판매가 <strong style="color:#ffffff;">' + sellPrice.toLocaleString() + '원</strong></span>' +
          '<button type="button" class="btn btn-red btn-sm" style="padding:2px 6px; font-size:11px;" onclick="deleteCraftRecipe(' + Number(recipe.id) + ', \'' + safeName + '\')">✕</button>' +
        '</div>' +
      '</div>' +
      '<div style="margin-bottom:10px;">' + ingLines + '</div>' +
      '<div style="background:#18181b; border-radius:8px; padding:10px 12px; font-size:12.5px; display:flex; flex-direction:column; gap:4px;">' +
        '<div style="display:flex; justify-content:space-between;">' +
          '<span style="color:#a1a1aa;">개당 제작 원가 (매입가 기준)</span>' +
          '<strong style="color:#60a5fa;">' + unitCost.toLocaleString() + '원</strong>' +
        '</div>' +
        '<div style="display:flex; justify-content:space-between;">' +
          '<span style="color:#a1a1aa;">회사 입금(' + depositRate + '%) 제외 실수령</span>' +
          '<span style="color:#e4e4e7;">' + afterDeposit.toLocaleString() + '원</span>' +
        '</div>' +
        '<div style="display:flex; justify-content:space-between; border-top:1px dashed #3f3f46; padding-top:5px; margin-top:2px;">' +
          '<strong style="color:#ffffff;">' + craftCount + '회(' + totalProduced + '개) 제작 순이익</strong>' +
          '<strong style="color:' + profitColor + '; font-size:14px;">' + (totalProfit >= 0 ? '+' : '') + totalProfit.toLocaleString() + '원</strong>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');
}

function ensureStaffCraftCalculatorUI() {
  const settlementBtn = document.getElementById('staffTabSettlementBtn');
  const settlementContent = document.getElementById('staffSettlementTabContent');
  if (!settlementBtn || !settlementContent) return;

  if (!document.getElementById('staffTabCraftBtn')) {
    const craftBtn = document.createElement('button');
    craftBtn.id = 'staffTabCraftBtn';
    craftBtn.type = 'button';
    craftBtn.className = 'btn btn-gray btn-sm';
    craftBtn.textContent = '🧮 가공 원가 계산기';
    craftBtn.onclick = () => switchStaffTerminalTab('craft');
    settlementBtn.parentNode.insertBefore(craftBtn, settlementBtn.nextSibling);
  }

  if (!document.getElementById('staffCraftTabContent')) {
    const craftDiv = document.createElement('div');
    craftDiv.id = 'staffCraftTabContent';
    craftDiv.className = 'hidden';
    craftDiv.innerHTML =
      '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px; background:#09090b; border:1px solid #27272a; border-radius:8px; padding:12px 14px;">' +
        '<div>' +
          '<strong style="color:#fbbf24; font-size:14px;">🧮 실시간 시세 연동 가공 원가 및 순이익 계산기</strong>' +
          '<div style="font-size:12px; color:#a1a1aa; margin-top:2px;">신규 제작 아이템이 업데이트되면 우측 버튼으로 레시피를 바로 추가할 수 있습니다.</div>' +
        '</div>' +
        '<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">' +
          '<label style="font-size:12.5px; color:#e4e4e7; font-weight:700;">제작 횟수:</label>' +
          '<input type="number" id="staffCraftBatchInput" min="1" value="10" style="width:72px; padding:6px 8px; text-align:center;" oninput="renderStaffCraftCalculator()" />회' +
          '<button type="button" class="btn btn-gold btn-sm" onclick="openAddCraftRecipePrompt()">+ 신규 제작 레시피 추가</button>' +
        '</div>' +
      '</div>' +
      '<div id="staffCraftRecipeList" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:12px;"></div>';

    settlementContent.parentNode.insertBefore(craftDiv, settlementContent.nextSibling);
  }
}

const _origSwitchStaffTerminalTab = switchStaffTerminalTab;
switchStaffTerminalTab = function (tabName) {
  ensureStaffCraftCalculatorUI();
  const craftContent = document.getElementById('staffCraftTabContent');
  const craftBtn = document.getElementById('staffTabCraftBtn');

  if (tabName === 'craft') {
    activeStaffTab = 'craft';
    const stockContent = document.getElementById('staffStockTabContent');
    const settlementContent = document.getElementById('staffSettlementTabContent');
    const stockBtn = document.getElementById('staffTabStockBtn');
    const settlementBtn = document.getElementById('staffTabSettlementBtn');

    if (stockContent) stockContent.classList.add('hidden');
    if (settlementContent) settlementContent.classList.add('hidden');
    if (craftContent) craftContent.classList.remove('hidden');

    if (stockBtn) stockBtn.className = 'btn btn-gray btn-sm';
    if (settlementBtn) settlementBtn.className = 'btn btn-gray btn-sm';
    if (craftBtn) craftBtn.className = 'btn btn-dark btn-sm';

    if (state.craftRecipes.length === 0) {
      fetchCraftRecipes();
    } else {
      renderStaffCraftCalculator();
    }
    return;
  }

  if (craftContent) craftContent.classList.add('hidden');
  if (craftBtn) craftBtn.className = 'btn btn-gray btn-sm';
  _origSwitchStaffTerminalTab(tabName);
};

// 소속 직원 & 관리자 전용 거래완료 내역 개별 삭제
async function deleteSingleCompletedOrder(orderCode) {
  const cleanCode = String(orderCode || '').trim();
  if (!cleanCode) return;

  const gKey = typeof getOrderGroupKey === 'function' ? getOrderGroupKey(cleanCode) : null;
  const targets = gKey
    ? state.orders.filter(o => o.status === '거래완료' && getOrderGroupKey(o.order_code) === gKey)
    : state.orders.filter(o => o.status === '거래완료' && String(o.order_code).trim() === cleanCode);

  if (targets.length === 0) return;

  const confirmMsg = targets.length > 1
    ? '[' + gKey + '] 묶음 완료 내역 총 ' + targets.length + '건을 기록에서 삭제하시겠습니까?\n(※ 이미 반영된 재고는 되돌려지지 않습니다.)'
    : '[' + cleanCode + '] 거래완료 내역을 기록에서 삭제하시겠습니까?\n(※ 이미 반영된 재고는 되돌려지지 않습니다.)';

  if (!confirm(confirmMsg)) return;

  const authAdmin = getHrAuthToken();
  const authStaff = state.staffCodeToken || '';

  for (const ord of targets) {
    const { error } = await db.rpc('staff_delete_completed_order', {
      p_admin_code: authAdmin,
      p_staff_code: authStaff,
      p_order_code: String(ord.order_code).trim()
    });
    if (error) {
      alert('삭제 실패: ' + error.message);
      return;
    }
  }

  await fetchSurfaceData();
  showToastAlert('완료 내역 삭제됨', '선택한 거래완료 기록이 깔끔하게 삭제되었습니다.');
}

const _origRenderOrdersStep19 = renderOrders;
renderOrders = function () {
  _origRenderOrdersStep19();

  const isStaffOrAdmin = Boolean(state.adminCodeToken || state.currentStaff);
  const completedTbody = document.getElementById('completedOrderTableBody');
  const completedTable = completedTbody?.closest('table');
  const theadRow = completedTable?.querySelector('thead tr');

  if (theadRow) {
    let manageTh = document.getElementById('completedOrderManageTh');
    if (isStaffOrAdmin && !manageTh) {
      manageTh = document.createElement('th');
      manageTh.id = 'completedOrderManageTh';
      manageTh.textContent = '관리';
      theadRow.appendChild(manageTh);
    } else if (!isStaffOrAdmin && manageTh) {
      manageTh.remove();
    }
  }

  if (!completedTbody) return;
  Array.from(completedTbody.querySelectorAll('tr')).forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length === 1 && tds[0].hasAttribute('colspan')) {
      tds[0].setAttribute('colspan', isStaffOrAdmin ? '9' : '8');
      return;
    }
    if (tds.length < 8) return;

    const existingCell = tr.querySelector('.completed-del-cell');
    if (!isStaffOrAdmin) {
      if (existingCell) existingCell.remove();
      return;
    }

    if (!existingCell) {
      const firstCell = tds[0];
      const firstLine = (firstCell.querySelector('div')?.textContent || firstCell.querySelector('strong')?.textContent || firstCell.textContent || '').trim();
      const targetCode = firstLine.startsWith('GRP-') ? (firstLine + '-1') : firstLine;

      const delTd = document.createElement('td');
      delTd.className = 'completed-del-cell';
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-red btn-sm';
      delBtn.textContent = '삭제';
      delBtn.onclick = function () { deleteSingleCompletedOrder(targetCode); };
      delTd.appendChild(delBtn);
      tr.appendChild(delTd);
    }
  });
};
