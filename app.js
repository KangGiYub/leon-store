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
  editingNoticeId: null,
  prevItemPrices: JSON.parse(localStorage.getItem('vb_prev_prices') || '{}')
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
      p_admin_code: state.adminCodeToken || '',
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
  const isStopSelling = Boolean(state.selectedOrderItem.stop_selling);

  if (isStopBuying && defaultType === '판매 신청') {
    alert('[' + state.selectedOrderItem.name + '] 품목은 현재 재고 과잉으로 매입이 중단된 상태입니다.');
    return;
  }

  if ((isSoldOut || isStopSelling) && defaultType === '구매 신청') {
    alert('[' + state.selectedOrderItem.name + '] 품목은 현재 품절 또는 판매 중단 상태입니다.');
    return;
  }

  ensureOrderAnonCheckbox();

  let initialType = defaultType === '판매 신청' ? '판매 신청' : '구매 신청';
  if ((isSoldOut || isStopSelling) && !isStopBuying) {
    initialType = '판매 신청';
  } else if (isStopBuying) {
    initialType = '구매 신청';
  }

  document.getElementById('orderModalItemInfo').textContent =
    '[' + state.selectedOrderItem.shop + '] ' + state.selectedOrderItem.name + ' — 매입가 ' + Number(state.selectedOrderItem.buy_price).toLocaleString() + '원 / 판매가 ' + Number(state.selectedOrderItem.sell_price).toLocaleString() + '원';
  document.getElementById('orderQty').value = 1;

  const btnBuy = document.getElementById('btnOrderBuy');
  if (btnBuy) {
    const disableBuy = isSoldOut || isStopSelling;
    btnBuy.disabled = disableBuy;
    btnBuy.style.opacity = disableBuy ? '0.45' : '1';
  }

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
          const isSupply = ord.type === '판매 신청' || ord.type === '납품 신청';
          const sign = isSupply ? 1 : -1;

          // 1) 전체 매장 재고 보안 RPC로 증감
          const { error: stockErr } = await db.rpc('staff_adjust_stock_secure', {
            p_admin_code: authAdmin,
            p_staff_code: authStaff,
            p_device_token: getOrCreateDeviceToken(),
            p_item_id: Number(targetItem.id),
            p_sign: sign,
            p_delta: qty
          });
          if (stockErr) {
            alert('일괄 재고 반영 실패: ' + stockErr.message);
            return;
          }

          // 2) 배정된 담당자(미배정 시 현재 처리 직원) 개인 분산 재고 증감
          const targetHandlerName = (ord.handler_name || '').split('(')[0].trim() ||
            (state.currentStaff?.name || '총괄 관리자');
          await adjustPersonalStaffStock(targetHandlerName, targetItem.id, targetItem.name, sign * qty);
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
// =========================================================
// [JS 1/4] 영업시간 안내 · 개인별 분산 재고 · 판매중단 연동
// =========================================================
state.staffStocks = [];
state.merchants = [];
state.merchantStaffList = [];
state.wholesaleOrders = [];
state.merchantCodeToken = null;
state.businessHours = '평일 19:00 ~ 02:00 / 주말 유동 운영 (부재 시 예약 접수)';

(function restoreMerchantSession() {
  const saved = sessionStorage.getItem('vb_merchant_session');
  if (!saved) return;
  try {
    const parsed = JSON.parse(saved);
    state.currentMerchant = parsed.merchant || null;
    state.merchantCodeToken = parsed.token || null;
  } catch (e) {}
})();

async function fetchBusinessHours() {
  const { data } = await db
    .from('store_settings')
    .select('value')
    .eq('key', 'business_hours')
    .maybeSingle();
  if (data && data.value) state.businessHours = data.value;
}

function renderBusinessHoursWidget() {
  const mgrListEl = document.getElementById('publicManagerWidgetList');
  if (!mgrListEl || !mgrListEl.parentNode) return;

  let box = document.getElementById('publicBusinessHoursBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'publicBusinessHoursBox';
    box.style.cssText = 'margin-top:14px; padding-top:12px; border-top:1px dashed #3f3f46;';
    mgrListEl.parentNode.appendChild(box);
  }

  box.innerHTML =
    '<div style="font-size:12.5px; font-weight:800; color:#fbbf24; margin-bottom:5px;">⏰ 스토어 영업시간 안내</div>' +
    '<div style="font-size:12px; color:#e4e4e7; background:#18181b; border:1px solid #27272a; border-radius:8px; padding:9px 11px; line-height:1.55; white-space:pre-line;">' +
      escapeHTML(state.businessHours) +
    '</div>';
}

function ensureAdminBusinessHoursEditor() {
  const mgrCard = document.getElementById('adminMasterManagersCard');
  if (!mgrCard) return;

  let editor = document.getElementById('adminBusinessHoursEditor');
  if (!editor) {
    editor = document.createElement('div');
    editor.id = 'adminBusinessHoursEditor';
    editor.style.cssText = 'background:#09090b; border:1px solid #3f3f46; border-left:4px solid #c8a252; border-radius:8px; padding:12px 14px; margin-bottom:16px;';
    const headerEl = mgrCard.querySelector('.card-header');
    if (headerEl && headerEl.nextSibling) mgrCard.insertBefore(editor, headerEl.nextSibling);
    else mgrCard.appendChild(editor);
  }

  editor.innerHTML =
    '<div style="font-size:13px; font-weight:800; color:#fbbf24; margin-bottom:6px;">⏰ 직영 공식 담당자 위젯 — 영업시간 안내 문구 설정</div>' +
    '<div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">' +
      '<input type="text" id="adminBusinessHoursInput" value="' + escapeHTML(state.businessHours) + '" style="flex:1; min-width:240px;" />' +
      '<button type="button" class="btn btn-gold btn-sm" onclick="saveAdminBusinessHours(this)">💾 영업시간 저장</button>' +
    '</div>';
}

async function saveAdminBusinessHours(btn) {
  const val = (document.getElementById('adminBusinessHoursInput')?.value || '').trim();
  if (!val) { alert('영업시간 문구를 입력해 주세요.'); return; }
  await withLock(btn, async () => {
    const { error } = await db.from('store_settings').upsert({ key: 'business_hours', value: val });
    if (error) throw error;
    state.businessHours = val;
    renderBusinessHoursWidget();
    showToastAlert('영업시간 저장 완료', '좌측 직영 공식 담당자 위젯 하단에 즉시 반영되었습니다.');
  });
}

async function fetchStaffStocks() {
  const { data } = await db.from('staff_stocks').select('*').gt('qty', 0);
  state.staffStocks = data || [];
}

async function adjustPersonalStaffStock(staffName, itemId, itemName, delta) {
  const cleanName = String(staffName || '').split('(')[0].trim();
  if (!cleanName || !itemId || !delta) return;

  const { data: existing } = await db
    .from('staff_stocks')
    .select('*')
    .eq('staff_name', cleanName)
    .eq('item_id', Number(itemId))
    .maybeSingle();

  const curQty = existing ? Number(existing.qty) || 0 : 0;
  const nextQty = Math.max(0, curQty + Number(delta));

  await db.from('staff_stocks').upsert({
    staff_name: cleanName,
    item_id: Number(itemId),
    item_name: itemName,
    qty: nextQty,
    updated_at: new Date().toISOString()
  }, { onConflict: 'staff_name,item_id' });
}

const _origAdjustItemStockStep20 = adjustItemStock;
adjustItemStock = async function (itemId, sign) {
  const item = state.items.find(i => Number(i.id) === Number(itemId));
  const delta = parseInt(document.getElementById('stock-delta-' + Number(itemId))?.value, 10);
  const currentStock = Number(item?.stock) || 0;
  if (!item || !delta || delta <= 0 || (sign < 0 && delta > currentStock)) {
    return _origAdjustItemStockStep20(itemId, sign);
  }
  const staffName = state.currentStaff ? state.currentStaff.name : '총괄 관리자';
  await adjustPersonalStaffStock(staffName, item.id, item.name, sign * delta);
  await _origAdjustItemStockStep20(itemId, sign);
};

const _origUpdateOrderStatusStep20 = updateOrderStatus;
updateOrderStatus = async function (orderCode, status) {
  const cleanCode = String(orderCode).trim();
  const targetOrder = state.orders.find(o => String(o.order_code).trim() === cleanCode);
  if (status === '거래완료' && targetOrder) {
    const targetItem = state.items.find(i => i.name === targetOrder.item_name && i.shop === targetOrder.shop);
    const handlerName = (targetOrder.handler_name || '').split('(')[0].trim() || (state.currentStaff?.name || '');
    if (targetItem && handlerName) {
      const qty = Number(targetOrder.qty) || 0;
      const isSupply = targetOrder.type === '판매 신청' || targetOrder.type === '납품 신청';
      await adjustPersonalStaffStock(handlerName, targetItem.id, targetItem.name, isSupply ? qty : -qty);
    }
  }
  return _origUpdateOrderStatusStep20(orderCode, status);
};
// =========================================================
// [JS 2/4] 손님 시세표 분산재고 · 판매중단 · 역산 계산기 · 수급 신호등
// =========================================================
function getItemSupplySignal(item) {
  const stock = Number(item.stock) || 0;
  const setSize = Math.max(1, getItemSetSize(item.name, item.floor));
  const targetSlots = Math.max(1, Number(item.target_slots) || 20);
  const ratio = (stock / setSize) / targetSlots;

  if (item.stop_buying || ratio > 1.3) {
    return { key: 'OVER', badge: '<span class="badge badge-rejected">🛑 과잉 공급</span>', desc: '재고 충분' };
  }
  if (ratio < 0.3) {
    return { key: 'URGENT', badge: '<span class="badge badge-wait" style="background:#7f1d1d; color:#fca5a5;">🔥 긴급 부족</span>', desc: '물량 시급' };
  }
  if (ratio < 0.8) {
    return { key: 'LOW', badge: '<span class="badge badge-wait">⚠️ 재고 부족</span>', desc: '매입 권장' };
  }
  return { key: 'NORMAL', badge: '<span class="badge badge-approved">✅ 수급 적정</span>', desc: '정상 기준' };
}

// 출근 중인 직원의 분산 재고 및 실구매 가능 재고 계산
function getActiveStaffStockInfo(item) {
  const workingNames = new Set(
    (state.managers || [])
      .filter(m => m.is_working !== false)
      .map(m => String(m.name || '').trim())
  );

  let activeQtySum = 0;
  const activeHolders = [];

  (state.staffStocks || []).forEach(s => {
    if (Number(s.item_id) !== Number(item.id) || Number(s.qty) <= 0) return;
    const sName = String(s.staff_name || '').trim();
    const q = Number(s.qty) || 0;
    if (workingNames.has(sName)) {
      activeHolders.push({ staff_name: sName, qty: q });
      activeQtySum += q;
    }
  });

  return {
    availableStock: activeQtySum,
    activeHolders
  };
}

const _origRenderPublicItemsStep20 = renderPublicItems;
renderPublicItems = function () {
  _origRenderPublicItemsStep20();

  const tbody = document.getElementById('publicItemTableBody');
  if (!tbody) return;

  Array.from(tbody.querySelectorAll('tr')).forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length < 8) return;

    const itemName = (tds[2].textContent || '').trim();
    const matchedItem = state.items.find(i => String(i.name || '').trim() === itemName);
    if (!matchedItem) return;

    const { availableStock, activeHolders } = getActiveStaffStockInfo(matchedItem);
    const isSoldOut = availableStock <= 0;
    const isStopBuying = Boolean(matchedItem.stop_buying);
    const isStopSelling = Boolean(matchedItem.stop_selling);

    // 출근 직원 기준 가용 재고로 재고 텍스트 갱신
    let stockHtml = isSoldOut
      ? '<span style="color:#f87171; font-weight:700;">매진 (판매만 가능)</span>'
      : isStopBuying
        ? '<span style="color:#fbbf24; font-weight:700;">' + availableStock.toLocaleString() + '개 (재고과잉 · 매입중단)</span>'
        : '<span style="color:#4ade80; font-weight:700;">' + availableStock.toLocaleString() + '개</span>';

    if (isStopSelling) {
      stockHtml += '<div class="stop-selling-note" style="font-size:11px; color:#f87171; font-weight:700; margin-top:2px;">🔒 내부 비축 (구매 불가)</div>';
    }

    if (activeHolders.length > 0) {
      const holderText = activeHolders
        .map(h => escapeHTML(h.staff_name) + ' ' + Number(h.qty).toLocaleString())
        .join(' · ');
      stockHtml += '<div class="staff-holder-badges" style="font-size:11.5px; color:#a1a1aa; margin-top:4px; line-height:1.4;">📦 <span style="color:#e4e4e7;">' + holderText + '</span></div>';
    }

    tds[6].innerHTML = stockHtml;

    // 가용 재고가 0이면 구매 버튼 품절 처리
    const buyBtn = tds[7].querySelector('button.btn-green, button.btn-gray');
    if (buyBtn && !buyBtn.textContent.includes('매입중단')) {
      if (isSoldOut || isStopSelling) {
        buyBtn.disabled = true;
        buyBtn.className = 'btn btn-gray btn-sm';
        buyBtn.style.opacity = '0.45';
        buyBtn.style.cursor = 'not-allowed';
        buyBtn.textContent = isStopSelling ? '🔒 판매중단' : '품절';
      } else {
        buyBtn.disabled = false;
        buyBtn.className = 'btn btn-green btn-sm';
        buyBtn.style.opacity = '1';
        buyBtn.style.cursor = 'pointer';
        buyBtn.textContent = '🛒 구매';
        buyBtn.setAttribute('onclick', 'openOrderModal(' + Number(matchedItem.id) + ', \'구매 신청\')');
      }
    }
  });
};


const _origAddToCartStep20 = addToCart;
addToCart = function (itemId) {
  const item = state.items.find(i => Number(i.id) === Number(itemId));
  if (item && item.stop_selling && item.stop_buying) {
    alert('[' + item.name + '] 품목은 현재 판매 및 매입이 모두 중단된 상태입니다.');
    return;
  }
  _origAddToCartStep20(itemId);
  if (item && item.stop_selling) {
    const last = state.cart[state.cart.length - 1];
    if (last && Number(last.itemId) === Number(itemId) && last.type === '구매 신청') {
      last.type = '판매 신청';
      saveCartStorage();
      showToastAlert('판매 전환 안내', '[' + escapeHTML(item.name) + '] 품목은 판매중단 상태이므로 매장에 판매하기 모드로 담겼습니다.');
    }
  }
};

function renderCustomerReverseCalculator() {
  const cartListEl = document.getElementById('cartItemsList');
  if (!cartListEl) return;

  let box = document.getElementById('customerReverseCalcBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'customerReverseCalcBox';
    box.style.cssText = 'background:#09090b; border:1px solid #3f3f46; border-radius:8px; padding:12px; margin-bottom:14px;';
    cartListEl.parentNode.insertBefore(box, cartListEl);
  }

  const sellableItems = state.items.filter(i => !i.stop_selling && Number(i.stock) > 0 && Number(i.sell_price) > 0);
  const itemOpts = sellableItems.map(i =>
    '<option value="' + Number(i.id) + '">' + escapeHTML(i.name) + ' (' + Number(i.sell_price).toLocaleString() + '원)</option>'
  ).join('');

  const recipeOpts = (state.craftRecipes || []).map(r =>
    '<option value="' + Number(r.id) + '">' + escapeHTML(r.product_name) + ' 제작 재료 세트</option>'
  ).join('');

  box.innerHTML =
    '<div style="font-size:12.5px; font-weight:800; color:#fbbf24; margin-bottom:8px;">🎯 예산 · 제작 목표 역산 자동 담기</div>' +
    '<div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">' +
      '<select id="revBudgetItemSelect" style="flex:1; min-width:130px; padding:6px 8px; font-size:12px;">' + (itemOpts || '<option>구매 가능 품목 없음</option>') + '</select>' +
      '<input type="number" id="revBudgetAmountInput" min="1000" step="10000" placeholder="보유 예산(원)" style="width:120px; padding:6px 8px; font-size:12px;" />' +
      '<button type="button" class="btn btn-gold btn-sm" onclick="applyBudgetReverseCart()">예산맞춤 담기</button>' +
    '</div>' +
    (recipeOpts
      ? '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
          '<select id="revRecipeSelect" style="flex:1; min-width:130px; padding:6px 8px; font-size:12px;">' + recipeOpts + '</select>' +
          '<input type="number" id="revRecipeQtyInput" min="1" value="1" style="width:70px; padding:6px 8px; font-size:12px; text-align:center;" />' +
          '<button type="button" class="btn btn-blue btn-sm" onclick="applyRecipeReverseCart()">재료 일괄담기</button>' +
        '</div>'
      : '');
}

function applyBudgetReverseCart() {
  const itemId = Number(document.getElementById('revBudgetItemSelect')?.value);
  const budget = parseInt(document.getElementById('revBudgetAmountInput')?.value, 10) || 0;
  const item = state.items.find(i => Number(i.id) === itemId);
  if (!item || budget <= 0) { alert('품목과 보유 예산을 올바르게 입력해 주세요.'); return; }

  const finalQty = Math.min(Math.floor(budget / Number(item.sell_price)), Number(item.stock));
  if (finalQty <= 0) { alert('입력하신 예산으로는 해당 품목을 1개도 구매할 수 없습니다.'); return; }

  const existing = state.cart.find(c => Number(c.itemId) === itemId && c.type === '구매 신청');
  if (existing) existing.qty = finalQty;
  else state.cart.push({ itemId, type: '구매 신청', qty: finalQty });

  saveCartStorage();
  renderCartModal();
  showToastAlert('예산 역산 담기 완료', escapeHTML(item.name) + ' <strong>' + finalQty + '개</strong>가 장바구니에 담겼습니다.');
}

function applyRecipeReverseCart() {
  const recId = Number(document.getElementById('revRecipeSelect')?.value);
  const count = Math.max(1, parseInt(document.getElementById('revRecipeQtyInput')?.value, 10) || 1);
  const recipe = (state.craftRecipes || []).find(r => Number(r.id) === recId);
  if (!recipe || !Array.isArray(recipe.ingredients)) return;

  let added = 0;
  recipe.ingredients.forEach(ing => {
    const item = state.items.find(i => String(i.name || '').trim() === String(ing.itemName || '').trim() && !i.stop_selling);
    if (!item) return;
    const needQty = Math.max(1, Number(ing.qty || 1) * count);
    const existing = state.cart.find(c => Number(c.itemId) === Number(item.id) && c.type === '구매 신청');
    if (existing) existing.qty += needQty;
    else state.cart.push({ itemId: Number(item.id), type: '구매 신청', qty: needQty });
    added++;
  });

  if (added === 0) { alert('현재 구매 가능한 레시피 재료 품목이 없습니다.'); return; }
  saveCartStorage();
  renderCartModal();
  showToastAlert('제작 재료 일괄 담기 완료', escapeHTML(recipe.product_name) + ' ' + count + '회분 재료가 담겼습니다.');
}

const _origOpenCartModalStep20 = openCartModal;
openCartModal = async function () {
  if (!state.craftRecipes || state.craftRecipes.length === 0) await fetchCraftRecipes();
  _origOpenCartModalStep20();
  renderCustomerReverseCalculator();
};

async function toggleItemStopSelling(itemId, nextVal) {
  const { error } = await db.rpc('admin_toggle_item_stop_selling', {
    p_admin_code: getHrAuthToken(),
    p_item_id: Number(itemId),
    p_stop_selling: Boolean(nextVal)
  });
  if (error) { alert('판매 상태 변경 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showToastAlert(nextVal ? '🔒 판매 중단 설정 완료' : '🔓 판매 재개 설정 완료', '손님 화면 시세표에 즉시 반영되었습니다.');
}
// =========================================================
// [JS 3-A] 도매상 로그인 인증 및 단가 계산
// =========================================================
async function fetchWholesaleData() {
  const isWholesaleMgr = Boolean(state.adminCodeToken) || Boolean(
    state.currentStaff && state.currentStaff.role &&
    (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
  );

  if (isWholesaleMgr) {
    const [mrcRes, ordRes] = await Promise.all([
      db.rpc('admin_get_merchants_secure', {
        p_admin_code: state.adminCodeToken || '',
        p_staff_code: state.staffCodeToken || ''
      }),
      db.from('wholesale_orders').select('*').order('created_at', { ascending: false })
    ]);
    if (mrcRes.data) state.merchants = mrcRes.data;
    if (ordRes.data) state.wholesaleOrders = ordRes.data;
  } else if (state.currentMerchant && state.merchantCodeToken) {
    const [ordRes, stfRes] = await Promise.all([
      db.from('wholesale_orders')
        .select('*')
        .eq('merchant_id', Number(state.currentMerchant.merchant_id))
        .order('created_at', { ascending: false }),
      state.currentMerchant.biz_type === 'CORP'
        ? db.rpc('merchant_manage_staff_secure', { p_login_code: state.merchantCodeToken, p_action: 'LIST' })
        : Promise.resolve({ data: null })
    ]);
    state.wholesaleOrders = ordRes.data || [];
    state.merchantStaffList = stfRes?.data?.list || [];
  } else {
    state.merchants = [];
    state.wholesaleOrders = [];
    state.merchantStaffList = [];
  }
}

const _origFetchSurfaceDataStep20 = fetchSurfaceData;
fetchSurfaceData = async function () {
  await Promise.all([fetchBusinessHours(), fetchStaffStocks(), fetchWholesaleData()]);
  await _origFetchSurfaceDataStep20();
};

function ensureWholesaleHeaderBtn() {
  const staffBtn = document.getElementById('staffNavBtn');
  if (!staffBtn || !staffBtn.parentNode) return;

  let mrcBtn = document.getElementById('merchantNavBtn');
  if (!mrcBtn) {
    mrcBtn = document.createElement('button');
    mrcBtn.id = 'merchantNavBtn';
    mrcBtn.type = 'button';
    mrcBtn.className = 'nav-btn outline';
    mrcBtn.onclick = handleMerchantAuth;
    staffBtn.parentNode.insertBefore(mrcBtn, staffBtn);
  }

  if (state.currentMerchant) {
    const tag = state.currentMerchant.biz_type === 'SOLO'
      ? '👤 개인: ' + state.currentMerchant.company_name
      : '🏢 ' + state.currentMerchant.company_name + ' (' + state.currentMerchant.user_name + ')';
    mrcBtn.textContent = tag;
    mrcBtn.classList.add('merchant-active');
  } else {
    mrcBtn.textContent = '🏢 도매상 로그인';
    mrcBtn.classList.remove('merchant-active');
  }
}

async function handleMerchantAuth() {
  if (state.currentMerchant) {
    const panel = document.getElementById('merchantWorkspaceSection');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }

  const code = prompt('발급받은 도매상 인증 코드(MRC- 또는 MRW-)를 입력하세요:');
  if (!code || !code.trim()) return;

  const { data: res, error } = await db.rpc('verify_merchant_login', { p_code: code.trim() });
  if (error || !res || !res.success) {
    alert(res?.reason || error?.message || '도매상 인증에 실패했습니다.');
    return;
  }

  state.currentMerchant = res;
  state.merchantCodeToken = code.trim();
  sessionStorage.setItem('vb_merchant_session', JSON.stringify({
    merchant: state.currentMerchant,
    token: state.merchantCodeToken
  }));

  await fetchSurfaceData();
  showReceipt(
    '도매 파트너 인증 완료',
    '구분: <strong>' + (res.biz_type === 'SOLO' ? '개인사업자' : '납품회사 (' + escapeHTML(res.company_name) + ')') + '</strong><br>' +
    '접속자: <strong>' + escapeHTML(res.user_name) + ' (' + escapeHTML(res.user_role) + ')</strong><br>' +
    '기본 우대 할증률: <strong>+' + (Number(res.bonus_rate) || 0) + '%</strong>'
  );
}

function logoutMerchant() {
  state.currentMerchant = null;
  state.merchantCodeToken = null;
  state.merchantStaffList = [];
  sessionStorage.removeItem('vb_merchant_session');
  renderAll();
}

function getWholesaleDefaultUnitPrice(item, bonusRate) {
  const baseBuy = Number(item.buy_price) || 0;
  const rate = Number(bonusRate) || 0;
  return Math.round(baseBuy * (1 + rate / 100));
}
// =========================================================
// [JS 3-B] 도매상 파트너 대시보드 UI 렌더링 (순수 JS DOM 안전 버전)
// =========================================================
function makeTableHtml(headers, bodyRowsHtml) {
  const ths = headers.map(h => ['<', 'th>', h, '</', 'th>'].join('')).join('');
  return [
    '<div class="table-wrap"><table>',
    '<' + 'thead><' + 'tr>' + ths + '</' + 'tr></' + 'thead>',
    '<' + 'tbody>' + bodyRowsHtml + '</' + 'tbody>',
    '</table></div>'
  ].join('');
}

function buildMerchantSignalsHtml(bonusRate) {
  return state.items.map(it => {
    const sig = getItemSupplySignal(it);
    const wPrice = getWholesaleDefaultUnitPrice(it, bonusRate);
    return [
      '<div style="background:#18181b; border:1px solid #27272a; border-radius:8px; padding:8px 10px; font-size:12px;">',
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">',
      '<strong>' + escapeHTML(it.name) + '</strong>' + sig.badge,
      '</div>',
      '<div style="color:#a1a1aa;">기본 도매가: <strong style="color:#fbbf24;">' + wPrice.toLocaleString() + '원</strong></div>',
      '</div>'
    ].join('');
  }).join('');
}

function buildMerchantOrdersHtml(canNegotiate) {
  if (state.wholesaleOrders.length === 0) {
    return '<' + 'tr><' + 'td colspan="7" style="text-align:center; color:#64748b; padding:20px;">접수된 도매 납품/협상 내역이 없습니다.</' + 'td></' + 'tr>';
  }
  return state.wholesaleOrders.map(o => {
    const safeCode = escapeHTML(o.order_code);
    let badge = '<span class="badge badge-wait">' + escapeHTML(o.status) + '</span>';
    let actions = '<span style="color:#94a3b8; font-size:12px;">확인 대기</span>';

    if (o.status === '협상중(운영진역제안)' && canNegotiate) {
      badge = '<span class="badge badge-approved">💬 운영진 역제안 도착</span>';
      actions = [
        '<button type="button" class="btn btn-green btn-sm" onclick="merchantRespondNegotiation(\'' + safeCode + '\', \'ACCEPT\')">✅ 수락</button>',
        '<button type="button" class="btn btn-gold btn-sm" onclick="merchantRespondNegotiation(\'' + safeCode + '\', \'COUNTER\')">💬 재제안</button>',
        '<button type="button" class="btn btn-red btn-sm" onclick="merchantRespondNegotiation(\'' + safeCode + '\', \'CANCEL\')">취소</button>'
      ].join(' ');
    } else if (o.status === '납품대기') {
      badge = '<span class="badge badge-approved">✅ 단가합의 (납품대기)</span>';
      actions = '<span style="font-size:12px; color:#34d399;">인게임 전달 대기</span>';
    } else if (o.status === '수령완료') {
      badge = '<span class="badge badge-done">📦 수령완료 (주간정산대기)</span>';
    } else if (o.status === '정산완료') {
      badge = '<span class="badge badge-done">💰 정산완료</span>';
      actions = '<button type="button" class="btn btn-dark btn-sm" onclick="openWholesaleReceipt(\'' + safeCode + '\')">🧾 공식 영수증</button>';
    } else if (o.status === '거절') {
      badge = '<span class="badge badge-rejected">❌ 협상종료</span>';
    }

    const cells = [
      '<strong>' + safeCode + '</strong><div style="font-size:11px; color:#a1a1aa;">담당: ' + escapeHTML(o.submitter_name) + '</div>',
      '<strong>' + escapeHTML(o.item_name) + '</strong> (' + Number(o.qty).toLocaleString() + '개)',
      '<strong>' + Number(o.unit_price).toLocaleString() + '원</strong>',
      '<strong style="color:#fbbf24;">' + Number(o.total_price).toLocaleString() + '원</strong>',
      '<span style="font-size:12px; color:#d4d4d8;">' + escapeHTML(o.memo || '-') + '</span>',
      badge,
      actions
    ];
    return '<' + 'tr>' + cells.map(c => '<' + 'td>' + c + '</' + 'td>').join('') + '</' + 'tr>';
  }).join('');
}

function buildMerchantCorpStaffHtml(mrc) {
  const staffRows = state.merchantStaffList.length === 0
    ? '<' + 'tr><' + 'td colspan="4" style="text-align:center; color:#64748b; padding:14px;">등록된 소속 직원이 없습니다.</' + 'td></' + 'tr>'
    : state.merchantStaffList.map(st => {
        const sCode = escapeHTML(st.staff_code);
        const sName = escapeHTML(st.staff_name);
        const cells = [
          '<span class="badge badge-floor">' + escapeHTML(st.staff_role) + '</span>',
          '<strong>' + sName + '</strong>',
          '<code style="color:#34d399;">' + sCode + '</code> <button type="button" class="btn btn-dark btn-sm" style="padding:2px 6px; font-size:11px;" onclick="navigator.clipboard.writeText(\'' + sCode + '\'); showToastAlert(\'직원 코드 복사\', \'' + sName + ' 코드 복사 완료\')">복사</button>',
          '<button type="button" class="btn btn-red btn-sm" onclick="removeMerchantCorpStaff(' + Number(st.id) + ', \'' + sName + '\')">해고</button>'
        ];
        return '<' + 'tr>' + cells.map(c => '<' + 'td>' + c + '</' + 'td>').join('') + '</' + 'tr>';
      }).join('');

  return [
    '<div style="margin-top:22px; padding-top:18px; border-top:1px solid #27272a;">',
    '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; flex-wrap:wrap; gap:8px;">',
    '<h4 style="color:#fbbf24; margin:0;">👥 [' + escapeHTML(mrc.company_name) + '] 소속 직원 관리 (대표·부대표 전용)</h4>',
    '<button type="button" class="btn btn-gold btn-sm" onclick="addMerchantCorpStaffPrompt()">+ 소속 직원 등록 및 코드 발급</button>',
    '</div>',
    makeTableHtml(['직급', '담당자 이름', '개인 접속 코드', '관리'], staffRows),
    '</div>'
  ].join('');
}

function renderMerchantDashboard() {
  const container = document.querySelector('#surfaceView .container');
  if (!container) return;

  let section = document.getElementById('merchantWorkspaceSection');
  if (!state.currentMerchant) {
    if (section) section.remove();
    return;
  }

  if (!section) {
    section = document.createElement('section');
    section.id = 'merchantWorkspaceSection';
    section.className = 'card merchant-panel';
    container.insertBefore(section, container.firstChild);
  }

  const mrc = state.currentMerchant;
  const isCorp = mrc.biz_type === 'CORP';
  const canNegotiate = ['개인사업자', '대표', '부대표'].includes(mrc.user_role);
  const canManageCorpStaff = isCorp && ['대표', '부대표'].includes(mrc.user_role);

  const unsettledAmt = state.wholesaleOrders
    .filter(o => o.status === '수령완료' && !o.settled)
    .reduce((acc, o) => acc + (Number(o.total_price) || 0), 0);
  const settledAmt = state.wholesaleOrders
    .filter(o => o.status === '정산완료' || o.settled)
    .reduce((acc, o) => acc + (Number(o.total_price) || 0), 0);

  const optionsHtml = state.items.map(it => {
    const wPrice = getWholesaleDefaultUnitPrice(it, mrc.bonus_rate);
    const setSize = getItemSetSize(it.name, it.floor);
    const sig = getItemSupplySignal(it);
    return '<option value="' + Number(it.id) + '" data-price="' + wPrice + '" data-set="' + setSize + '">' +
      '[' + sig.key + '] ' + escapeHTML(it.name) + ' — 기본 도매가 ' + wPrice.toLocaleString() + '원 (1세트=' + setSize + '개)' +
      '</option>';
  }).join('');

  const titlePrefix = isCorp
    ? '🏢 [납품회사] ' + escapeHTML(mrc.company_name) + ' · ' + escapeHTML(mrc.user_name) + ' (' + escapeHTML(mrc.user_role) + ')'
    : '👤 [개인사업자] ' + escapeHTML(mrc.company_name);

  const parts = [
    '<div class="card-header">',
    '<div><h2 class="card-title">' + titlePrefix + '</h2>',
    '<p class="card-sub">기본 우대 할증률: <strong>+' + mrc.bonus_rate + '%</strong> · 정산 계좌: <strong>' + escapeHTML(mrc.bank_account || '미등록') + '</strong></p></div>',
    '<button type="button" class="btn btn-gray btn-sm" onclick="logoutMerchant()">도매상 로그아웃</button>',
    '</div>',
    '<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; margin-bottom:18px;">',
    '<div style="background:#18181b; border:1px solid #3f3f46; border-radius:8px; padding:14px;"><div style="font-size:12px; color:#a1a1aa;">⏳ 주간 미정산 누적액</div><div style="font-size:20px; font-weight:800; color:#fbbf24; margin-top:4px;">' + unsettledAmt.toLocaleString() + '원</div></div>',
    '<div style="background:#18181b; border:1px solid #3f3f46; border-radius:8px; padding:14px;"><div style="font-size:12px; color:#a1a1aa;">✅ 누적 정산 완료 총액</div><div style="font-size:20px; font-weight:800; color:#34d399; margin-top:4px;">' + settledAmt.toLocaleString() + '원</div></div>',
    '</div>',
    '<div style="margin-bottom:18px;"><div style="font-size:13px; font-weight:800; color:#e4e4e7; margin-bottom:8px;">🚦 반타블랙 실시간 품목 수급 현황</div>',
    '<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:8px;">' + buildMerchantSignalsHtml(mrc.bonus_rate) + '</div></div>',
    '<div style="background:#09090b; border:1px solid #27272a; border-radius:10px; padding:16px; margin-bottom:18px;">',
    '<h4 style="margin-bottom:10px; color:#ffffff;">📦 도매 납품 신청 및 단가 협상 제안</h4>',
    '<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:10px; align-items:end;">',
    '<div class="form-group" style="margin:0;"><label>납품 품목</label><select id="wholesaleItemSelect" onchange="onWholesaleItemSelectChange()">' + optionsHtml + '</select></div>',
    '<div class="form-group" style="margin:0;"><label>납품 세트 수</label><input type="number" id="wholesaleSetInput" min="1" value="5" oninput="updateWholesaleCalc()" /></div>',
    '<div class="form-group" style="margin:0;"><label>희망 제안 단가 (원/개)' + (canNegotiate ? '' : ' [고정]') + '</label><input type="number" id="wholesaleOfferPriceInput" min="1" ' + (canNegotiate ? '' : 'disabled') + ' oninput="updateWholesaleCalc()" /></div>',
    '<div class="form-group" style="margin:0;"><label>협의 메모 (선택)</label><input type="text" id="wholesaleMemoInput" placeholder="예: 대량 물량 즉시 전달 가능" /></div>',
    '</div>',
    '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:12px; padding-top:12px; border-top:1px dashed #27272a;">',
    '<div id="wholesaleCalcPreview" style="font-size:14px; font-weight:800; color:#34d399;">0개 / 0원</div>',
    '<button type="button" class="btn btn-gold" onclick="submitWholesaleOrder(this)">📨 납품 / 단가 협상 신청</button>',
    '</div></div>',
    makeTableHtml(['납품번호 / 담당', '품목 및 수량', '제안/합의 단가', '총 정산액', '협의 메모', '진행 상태', '관리 / 영수증'], buildMerchantOrdersHtml(canNegotiate)),
    canManageCorpStaff ? buildMerchantCorpStaffHtml(mrc) : ''
  ];

  section.innerHTML = parts.join('');
  onWholesaleItemSelectChange();
}
// =========================================================
// [JS 4-1] 도매상 납품 신청 · 양방향 협상 응답 · 직원 관리 · 영수증
// =========================================================
function onWholesaleItemSelectChange() {
  const sel = document.getElementById('wholesaleItemSelect');
  const priceInput = document.getElementById('wholesaleOfferPriceInput');
  if (!sel || !priceInput || sel.selectedIndex < 0) return;
  const opt = sel.options[sel.selectedIndex];
  priceInput.value = Number(opt.dataset.price) || 0;
  updateWholesaleCalc();
}

function updateWholesaleCalc() {
  const sel = document.getElementById('wholesaleItemSelect');
  const setInput = document.getElementById('wholesaleSetInput');
  const priceInput = document.getElementById('wholesaleOfferPriceInput');
  const preview = document.getElementById('wholesaleCalcPreview');
  if (!sel || !setInput || !priceInput || !preview || sel.selectedIndex < 0) return;

  const opt = sel.options[sel.selectedIndex];
  const basePrice = Number(opt.dataset.price) || 0;
  const setSize = Number(opt.dataset.set) || 1;
  const sets = Math.max(1, parseInt(setInput.value, 10) || 1);
  const offerPrice = Math.max(1, parseInt(priceInput.value, 10) || basePrice);
  const totalQty = sets * setSize;
  const totalAmt = totalQty * offerPrice;
  const isCustomPrice = offerPrice !== basePrice;

  preview.innerHTML =
    '총 ' + totalQty.toLocaleString() + '개 (' + sets + '세트) × ' + offerPrice.toLocaleString() + '원 = ' +
    '<span style="color:#fbbf24; font-size:16px;">' + totalAmt.toLocaleString() + '원</span> ' +
    (isCustomPrice ? '<span class="badge badge-wait" style="margin-left:6px;">💬 단가 협상 제안</span>' : '<span class="badge badge-approved" style="margin-left:6px;">기본 우대가</span>');
}

async function submitWholesaleOrder(btn) {
  if (!state.currentMerchant) return;
  const mrc = state.currentMerchant;
  const sel = document.getElementById('wholesaleItemSelect');
  const setInput = document.getElementById('wholesaleSetInput');
  const priceInput = document.getElementById('wholesaleOfferPriceInput');
  const memoInput = document.getElementById('wholesaleMemoInput');
  if (!sel || sel.selectedIndex < 0) return;

  const itemId = Number(sel.value);
  const item = state.items.find(i => Number(i.id) === itemId);
  if (!item) return;

  const sets = Math.max(1, parseInt(setInput.value, 10) || 1);
  const setSize = getItemSetSize(item.name, item.floor);
  const qty = sets * setSize;
  const defaultPrice = getWholesaleDefaultUnitPrice(item, mrc.bonus_rate);
  const offerPrice = Math.max(1, parseInt(priceInput.value, 10) || defaultPrice);
  const totalPrice = qty * offerPrice;
  const memo = (memoInput?.value || '').trim();
  const orderCode = 'WS-' + Math.floor(1000 + Math.random() * 9000);

  const isCustomPrice = offerPrice !== defaultPrice;
  const initialStatus = isCustomPrice ? '협상중(도매제안)' : '납품대기';
  const submitter = mrc.biz_type === 'SOLO'
    ? '[개인사업자] ' + mrc.company_name
    : '[' + mrc.company_name + '] ' + mrc.user_name + ' (' + mrc.user_role + ')';

  await withLock(btn, async () => {
    const { error } = await db.from('wholesale_orders').insert([{
      order_code: orderCode,
      merchant_id: Number(mrc.merchant_id),
      biz_type: mrc.biz_type,
      company_name: mrc.company_name,
      submitter_name: submitter,
      bank_account: mrc.bank_account || '',
      item_id: itemId,
      item_name: item.name,
      qty,
      unit_price: offerPrice,
      total_price: totalPrice,
      status: initialStatus,
      memo
    }]);
    if (error) throw error;
    await fetchSurfaceData();
    showReceipt(
      isCustomPrice ? '단가 협상 제안 전송 완료' : '도매 납품 신청 완료',
      '납품번호: <strong>' + escapeHTML(orderCode) + '</strong><br>' +
      '품목: <strong>' + escapeHTML(item.name) + '</strong> ' + qty.toLocaleString() + '개<br>' +
      '제안 단가: <strong>' + offerPrice.toLocaleString() + '원</strong> (총 ' + totalPrice.toLocaleString() + '원)'
    );
  });
}

async function merchantRespondNegotiation(orderCode, actionType) {
  const ord = state.wholesaleOrders.find(o => o.order_code === orderCode);
  if (!ord) return;

  if (actionType === 'ACCEPT') {
    if (!confirm('운영진 역제안 단가(' + Number(ord.unit_price).toLocaleString() + '원 · 총 ' + Number(ord.total_price).toLocaleString() + '원)를 수락하시겠습니까?')) return;
    const { error } = await db.rpc('merchant_respond_wholesale_secure', {
      p_login_code: state.merchantCodeToken,
      p_order_code: orderCode,
      p_action: 'ACCEPT',
      p_memo: '도매상 최종 수락 완료'
    });
    if (error) { alert(error.message); return; }
  } else if (actionType === 'COUNTER') {
    const newPrice = parseInt(prompt('운영진에게 재제안할 희망 단가(원)를 입력하세요:', String(ord.unit_price)), 10);
    if (!newPrice || newPrice <= 0) return;
    const newQty = parseInt(prompt('조정할 총 납품 수량(개)을 입력하세요:', String(ord.qty)), 10) || Number(ord.qty);
    const memo = prompt('운영진에게 전달할 협의 메모:', '물량 조정 반영한 재제안 단가입니다.') || '';

    const { error } = await db.rpc('merchant_respond_wholesale_secure', {
      p_login_code: state.merchantCodeToken,
      p_order_code: orderCode,
      p_action: 'COUNTER',
      p_new_unit_price: newPrice,
      p_new_qty: newQty,
      p_memo: memo
    });
    if (error) { alert(error.message); return; }
  } else if (actionType === 'CANCEL') {
    if (!confirm('이 단가 협상을 취소하고 종료하시겠습니까?')) return;
    const { error } = await db.rpc('merchant_respond_wholesale_secure', {
      p_login_code: state.merchantCodeToken,
      p_order_code: orderCode,
      p_action: 'CANCEL',
      p_memo: '도매상 협상 취소'
    });
    if (error) { alert(error.message); return; }
  }

  await fetchSurfaceData();
}

async function addMerchantCorpStaffPrompt() {
  const name = prompt('추가할 소속 직원 이름(닉네임):');
  if (!name || !name.trim()) return;
  const isVice = confirm('직급을 선택해 주세요:\n• [확인] = 부대표 (단가 협상 및 직원 관리 권한 포함)\n• [취소] = 일반 직원 (납품 신청 전용)');
  const role = isVice ? '부대표' : '일반 직원';

  const { data: res, error } = await db.rpc('merchant_manage_staff_secure', {
    p_login_code: state.merchantCodeToken,
    p_action: 'ADD',
    p_staff_name: name.trim(),
    p_staff_role: role
  });

  if (error || !res?.success) {
    alert('직원 추가 실패: ' + (error?.message || '권한 오류'));
    return;
  }

  await fetchSurfaceData();
  showReceipt(
    '소속 직원 등록 및 개인 코드 발급 완료',
    '직원명: <strong>' + escapeHTML(name.trim()) + '</strong> (' + role + ')<br>' +
    '개인 전용 접속 코드: <strong style="color:#34d399;">' + escapeHTML(res.code) + '</strong>'
  );
}

async function removeMerchantCorpStaff(staffId, name) {
  if (!confirm('[' + name + '] 소속 직원을 해고하고 접속 코드를 폐기하시겠습니까?')) return;
  const { error } = await db.rpc('merchant_manage_staff_secure', {
    p_login_code: state.merchantCodeToken,
    p_action: 'DELETE',
    p_target_staff_id: Number(staffId)
  });
  if (error) { alert(error.message); return; }
  await fetchSurfaceData();
}

function openWholesaleReceipt(orderCode) {
  const ord = state.wholesaleOrders.find(o => o.order_code === orderCode);
  if (!ord) return;

  const dateStr = ord.created_at ? new Date(ord.created_at).toLocaleDateString('ko-KR') : new Date().toLocaleDateString('ko-KR');
  const receiptText = [
    '🧾 [VANTABLACK STORE // 공식 도매 납품 확인서]',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '• 거래번호: ' + ord.order_code,
    '• 납품일자: ' + dateStr,
    '• 공급업체: ' + ord.submitter_name,
    '• 납품품목: ' + ord.item_name + ' (' + Number(ord.qty).toLocaleString() + '개)',
    '• 합의단가: 개당 ' + Number(ord.unit_price).toLocaleString() + '원',
    '• 정산총액: ' + Number(ord.total_price).toLocaleString() + '원 (' + (ord.payment_type || '정산완료') + ')',
    '• 검수담당: 반타블랙 직영 ' + (ord.receiver_name || '관리팀'),
    '━━━━━━━━━━━━━━━━━━━━━━',
    '위 물품의 정상 납품 및 정산이 완료되었음을 공식 확인합니다.'
  ].join('\n');

  window._lastWholesaleReceiptText = receiptText;

  showReceipt(
    '🧾 반타블랙 스토어 공식 납품 확인서',
    '<pre style="white-space:pre-wrap; font-family:inherit; background:#09090b; padding:12px; border-radius:8px; border:1px solid #3f3f46; margin-bottom:10px; color:#e4e4e7;">' +
      escapeHTML(receiptText) +
    '</pre>' +
    '<button type="button" class="btn btn-gold btn-sm" onclick="navigator.clipboard.writeText(window._lastWholesaleReceiptText); showToastAlert(\'공식 영수증 복사 완료\', \'디스코드 채널에 바로 붙여넣기 하실 수 있습니다.\')">📋 공식 영수증 양식 복사하기</button>'
  );
}
// =========================================================
// [JS 4-2-A] 운영진 마진 시뮬레이터 & 관리자 도매 탭 UI
// =========================================================
function calcMarginSimulation(item, offerUnitPrice, qty) {
  const sellPrice = Number(item?.sell_price) || 0;
  if (sellPrice <= 0) return { marginPct: 0, netPerUnit: 0, netTotal: 0, isSafe: false };

  const companyFund = Math.floor(sellPrice * 0.10);
  const staffIncentive = Math.floor(sellPrice * 0.08);
  const netPerUnit = sellPrice - offerUnitPrice - companyFund - staffIncentive;
  const marginPct = (((sellPrice - offerUnitPrice) / sellPrice) * 100).toFixed(1);

  return {
    marginPct,
    netPerUnit,
    netTotal: netPerUnit * qty,
    isSafe: netPerUnit >= 0
  };
}

function buildAdminWholesaleOrdersRows() {
  if (state.wholesaleOrders.length === 0) {
    return '<' + 'tr><' + 'td colspan="7" style="text-align:center; color:#64748b; padding:20px;">접수된 도매 협상 및 납품 내역이 없습니다.</' + 'td></' + 'tr>';
  }
  return state.wholesaleOrders.map(o => {
    const safeCode = escapeHTML(o.order_code);
    const safeAcct = escapeHTML(o.bank_account || '미등록');
    const matchedItem = state.items.find(i => Number(i.id) === Number(o.item_id)) || state.items.find(i => i.name === o.item_name);
    const sig = matchedItem ? getItemSupplySignal(matchedItem) : { badge: '' };
    const sim = calcMarginSimulation(matchedItem, Number(o.unit_price), Number(o.qty));

    const simHtml = '<div style="font-size:11.5px; margin-top:3px; color:' + (sim.isSafe ? '#34d399' : '#f87171') + '; font-weight:700;">' +
      '마진 ' + sim.marginPct + '% · 공금/수당 후 순익 ' + (sim.netTotal >= 0 ? '+' : '') + sim.netTotal.toLocaleString() + '원</div>';

    let statusBadge = '<span class="badge badge-wait">' + escapeHTML(o.status) + '</span>';
    let btns = '';

    if (o.status === '협상중(도매제안)' || o.status === '협상중(운영진역제안)') {
      statusBadge = o.status === '협상중(도매제안)'
        ? '<span class="badge badge-wait" style="background:#7f1d1d; color:#fca5a5;">🔥 도매상 제안 도착</span>'
        : '<span class="badge badge-wait">⏳ 도매상 응답 대기</span>';
      btns = [
        '<button type="button" class="btn btn-green btn-sm" onclick="adminRespondNegotiation(\'' + safeCode + '\', \'ACCEPT\')">✅ 수락</button>',
        '<button type="button" class="btn btn-gold btn-sm" onclick="adminRespondNegotiation(\'' + safeCode + '\', \'COUNTER\')">💬 역제안</button>',
        '<button type="button" class="btn btn-red btn-sm" onclick="adminRespondNegotiation(\'' + safeCode + '\', \'REJECT\')">거절</button>'
      ].join(' ');
    } else if (o.status === '납품대기') {
      statusBadge = '<span class="badge badge-approved">✅ 합의완료 (수령대기)</span>';
      btns = '<button type="button" class="btn btn-green btn-sm" onclick="receiveWholesaleOrder(\'' + safeCode + '\')">📦 현장 수령 처리</button>';
    } else if (o.status === '수령완료') {
      statusBadge = '<span class="badge badge-wait">⏳ 외상 (주간미정산)</span>';
      btns = '<button type="button" class="btn btn-blue btn-sm" onclick="settleWholesaleOrder(\'' + safeCode + '\')">💰 주간 정산 완료</button>';
    } else if (o.status === '정산완료') {
      statusBadge = '<span class="badge badge-done">💰 정산완료</span>';
      btns = [
        '<button type="button" class="btn btn-dark btn-sm" onclick="openWholesaleReceipt(\'' + safeCode + '\')">영수증</button>',
        '<button type="button" class="btn btn-red btn-sm" onclick="deleteWholesaleOrder(\'' + safeCode + '\')">삭제</button>'
      ].join(' ');
    } else {
      btns = '<button type="button" class="btn btn-red btn-sm" onclick="deleteWholesaleOrder(\'' + safeCode + '\')">삭제</button>';
    }

    const cells = [
      '<strong>' + safeCode + '</strong><div style="font-size:11px; color:#a1a1aa;">' + escapeHTML(o.submitter_name) + '</div>',
      '<strong>' + escapeHTML(o.company_name) + '</strong><div style="font-size:11px; color:#60a5fa; cursor:pointer;" onclick="navigator.clipboard.writeText(\'' + safeAcct + '\'); showToastAlert(\'계좌 복사됨\', \'' + safeAcct + '\');">💳 ' + safeAcct + '</div>',
      '<strong>' + escapeHTML(o.item_name) + '</strong> (' + Number(o.qty).toLocaleString() + '개) ' + sig.badge,
      '단가 <strong>' + Number(o.unit_price).toLocaleString() + '원</strong> · 총 <strong style="color:#fbbf24;">' + Number(o.total_price).toLocaleString() + '원</strong>' + simHtml,
      '<span style="font-size:12px;">' + escapeHTML(o.memo || '-') + (o.receiver_name ? '<div style="color:#34d399; margin-top:2px;">수령: ' + escapeHTML(o.receiver_name) + ' (' + escapeHTML(o.payment_type) + ')</div>' : '') + '</span>',
      statusBadge,
      btns
    ];
    return '<' + 'tr>' + cells.map(c => '<' + 'td>' + c + '</' + 'td>').join('') + '</' + 'tr>';
  }).join('');
}

function buildAdminMerchantsRows() {
  if (state.merchants.length === 0) {
    return '<' + 'tr><' + 'td colspan="7" style="text-align:center; color:#64748b; padding:20px;">등록된 도매 거래처가 없습니다.</' + 'td></' + 'tr>';
  }
  return state.merchants.map(m => {
    const safeCode = escapeHTML(m.merchant_code);
    const safeName = escapeHTML(m.company_name);
    const typeTag = m.biz_type === 'SOLO'
      ? '<span class="badge badge-floor">👤 개인사업자</span>'
      : '<span class="badge badge-direct">🏢 납품회사</span>';
    const cells = [
      typeTag,
      '<strong>' + safeName + '</strong>',
      escapeHTML(m.contact),
      escapeHTML(m.bank_account || '-'),
      '<strong style="color:#34d399;">+' + Number(m.bonus_rate) + '%</strong>',
      '<code style="color:#fbbf24;">' + safeCode + '</code> <button type="button" class="btn btn-dark btn-sm" onclick="navigator.clipboard.writeText(\'' + safeCode + '\'); showToastAlert(\'코드 복사됨\', \'' + safeName + '\');">복사</button>',
      '<button type="button" class="btn btn-red btn-sm" onclick="removeMerchant(' + Number(m.id) + ', \'' + safeName + '\')">삭제</button>'
    ];
    return '<' + 'tr>' + cells.map(c => '<' + 'td>' + c + '</' + 'td>').join('') + '</' + 'tr>';
  }).join('');
}

function renderAdminWholesaleTab() {
  const adminSec = document.getElementById('adminSection');
  const tabBar = document.getElementById('adminSubTabsBar');
  if (!adminSec || !tabBar) return;

  const isWholesaleMgr = Boolean(state.adminCodeToken) || Boolean(
    state.currentStaff && state.currentStaff.role &&
    (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
  );
  if (!isWholesaleMgr) return;

  tabBar.style.gridTemplateColumns = 'repeat(4, 1fr)';

  if (!tabBar.querySelector('[data-subtab="wholesale"]')) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'admin-sub-tab-btn ' + (activeAdminSubTab === 'wholesale' ? 'active' : '');
    btn.dataset.subtab = 'wholesale';
    btn.innerHTML = '🏢 도매 협상 · 납품 관리';
    btn.onclick = () => switchAdminSubTab('wholesale');
    tabBar.appendChild(btn);
  }

  let wsCard = document.getElementById('adminWholesaleCard');
  if (!wsCard) {
    wsCard = document.createElement('div');
    wsCard.id = 'adminWholesaleCard';
    wsCard.className = 'card hidden';
    adminSec.appendChild(wsCard);
  }

  wsCard.classList.toggle('hidden', activeAdminSubTab !== 'wholesale');

  const pendingReimbursements = state.wholesaleOrders.filter(o => o.payment_type === '직원 사비 선결제' && !o.staff_reimbursed);
  const reimburseBannerHtml = pendingReimbursements.length > 0
    ? [
        '<div style="background:rgba(245,158,11,0.12); border:1px solid #f59e0b; border-radius:8px; padding:12px 14px; margin-bottom:16px;">',
        '<div style="font-weight:800; color:#fbbf24; margin-bottom:6px;">💸 [공금 환급 대기] 직원이 사비로 먼저 결제한 도매 수령 건 (' + pendingReimbursements.length + '건)</div>',
        pendingReimbursements.map(r =>
          '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:4px; font-size:13px;">' +
            '<span>• 수령인 <strong>' + escapeHTML(r.receiver_name) + '</strong> 님 환급 예정: <strong style="color:#34d399;">' + Number(r.total_price).toLocaleString() + '원</strong> (' + escapeHTML(r.item_name) + ' ' + r.qty + '개)</span>' +
            '<button type="button" class="btn btn-green btn-sm" onclick="markStaffReimbursed(\'' + escapeHTML(r.order_code) + '\')">환급 완료 처리</button>' +
          '</div>'
        ).join(''),
        '</div>'
      ].join('')
    : '';

  const htmlParts = [
    '<div class="card-header">',
    '<div><h3 class="card-title">🏢 도매 양방향 단가 협상 · 납품 장부 및 거래처 관리</h3>',
    '<p class="card-sub">도매상 제안가 대비 공금(10%)·수당 차감 후 순수익이 자동 계산되며, 수령 시 개인 창고 분산 재고에 자동 반영됩니다.</p></div>',
    '<div style="display:flex; gap:8px; flex-wrap:wrap;">',
    '<button type="button" class="btn btn-dark btn-sm" onclick="copyWeeklyWholesaleReport()">📋 주간 미정산/환급 정산서 복사</button>',
    '<button type="button" class="btn btn-gold btn-sm" onclick="addMerchantPrompt()">+ 신규 도매 거래처(개인/회사) 등록</button>',
    '</div></div>',
    reimburseBannerHtml,
    '<h4 style="margin-bottom:10px;">💬 도매 단가 협상 및 납품 진행 현황</h4>',
    makeTableHtml(['번호 / 제출자', '업체 / 정산계좌', '품목 · 수급상태', '제안단가 · 마진 시뮬레이션', '메모 / 수령·결제', '상태', '관리'], buildAdminWholesaleOrdersRows()),
    '<h4 style="margin:24px 0 10px;">🔑 등록된 도매 거래처 목록</h4>',
    makeTableHtml(['사업자 구분', '업체/사업자명', '연락처', '고정 정산 계좌', '기본 우대율', '발급 코드', '관리'], buildAdminMerchantsRows())
  ];

  wsCard.innerHTML = htmlParts.join('');
}
// =========================================================
// [JS 4-2-B] 운영진 협상·수령·정산·환급 액션 및 renderAll 최종 연결
// =========================================================
async function addMerchantPrompt() {
  const isCorp = confirm('등록할 도매 거래처 유형을 선택하세요:\n\n• [확인] = 🏢 납품회사 (대표 코드 발급 → 대표·부대표가 소속 직원 추가/해고 가능)\n• [취소] = 👤 개인사업자 (개인 전용 코드 1개 발급)');
  const bizType = isCorp ? 'CORP' : 'SOLO';
  const companyName = prompt(isCorp ? '납품회사(조직/팀) 이름을 입력하세요:' : '개인사업자 이름(닉네임)을 입력하세요:');
  if (!companyName || !companyName.trim()) return;
  const contact = prompt('연락처 (인게임 번호 또는 디스코드):');
  if (!contact || !contact.trim()) return;
  const bankAccount = prompt('인게임 고정 정산 계좌번호 (선택):', '') || '';
  const bonusRate = parseFloat(prompt('기본 도매 우대 할증률 (%) — 일반 매입가 동일 시 0 입력:', '3')) || 0;

  const { data: newCode, error } = await db.rpc('admin_add_merchant_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_biz_type: bizType,
    p_company_name: companyName.trim(),
    p_contact: contact.trim(),
    p_bank_account: bankAccount.trim(),
    p_bonus_rate: bonusRate
  });

  if (error) { alert('도매 거래처 등록 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showReceipt(
    '신규 도매 거래처 등록 완료',
    '유형: <strong>' + (isCorp ? '🏢 납품회사 (대표 계정)' : '👤 개인사업자') + '</strong><br>' +
    '이름: <strong>' + escapeHTML(companyName) + '</strong><br>' +
    '발급 인증 코드: <strong style="color:#34d399;">' + escapeHTML(newCode) + '</strong>'
  );
}

async function removeMerchant(id, name) {
  if (!confirm('[' + name + '] 도매 거래처를 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('admin_manage_merchant_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: 'DELETE',
    p_merchant_id: Number(id)
  });
  if (error) { alert(error.message); return; }
  await fetchSurfaceData();
}

async function adminRespondNegotiation(orderCode, actionType) {
  const ord = state.wholesaleOrders.find(o => o.order_code === orderCode);
  if (!ord) return;

  if (actionType === 'ACCEPT') {
    if (!confirm('도매상 제안 단가(' + Number(ord.unit_price).toLocaleString() + '원 · 총 ' + Number(ord.total_price).toLocaleString() + '원)를 수락하시겠습니까?')) return;
    const { error } = await db.rpc('manage_wholesale_order_secure', {
      p_admin_code: getHrAuthToken(),
      p_staff_code: state.staffCodeToken || '',
      p_action: 'ACCEPT_OFFER',
      p_order_code: orderCode,
      p_memo: '운영진 단가 수락 완료'
    });
    if (error) { alert(error.message); return; }
  } else if (actionType === 'COUNTER') {
    const matchedItem = state.items.find(i => Number(i.id) === Number(ord.item_id)) || state.items.find(i => i.name === ord.item_name);
    const sellPrice = Number(matchedItem?.sell_price) || 0;
    const safeRecPrice = sellPrice > 0 ? Math.floor(sellPrice * 0.80) : Number(ord.unit_price);

    const newPrice = parseInt(prompt(
      '도매상에게 역제안할 수정 단가(원)를 입력하세요:\n(현재 판매가: ' + sellPrice.toLocaleString() + '원 / 마진 20% 방어 추천가: ' + safeRecPrice.toLocaleString() + '원)',
      String(safeRecPrice)
    ), 10);
    if (!newPrice || newPrice <= 0) return;

    const newQty = parseInt(prompt('조정할 수량(개)을 입력하세요:', String(ord.qty)), 10) || Number(ord.qty);
    const memo = prompt('도매상에게 전달할 역제안 메모:', '스토어 마진 기준 역제안 단가입니다.') || '';

    const { error } = await db.rpc('manage_wholesale_order_secure', {
      p_admin_code: getHrAuthToken(),
      p_staff_code: state.staffCodeToken || '',
      p_action: 'COUNTER_OFFER',
      p_order_code: orderCode,
      p_new_unit_price: newPrice,
      p_new_qty: newQty,
      p_memo: memo
    });
    if (error) { alert(error.message); return; }
  } else if (actionType === 'REJECT') {
    const reason = prompt('거절 사유를 입력하세요:', '단가 및 수급 조건 불일치') || '거절됨';
    const { error } = await db.rpc('manage_wholesale_order_secure', {
      p_admin_code: getHrAuthToken(),
      p_staff_code: state.staffCodeToken || '',
      p_action: 'REJECT',
      p_order_code: orderCode,
      p_memo: reason
    });
    if (error) { alert(error.message); return; }
  }

  await fetchSurfaceData();
}

async function receiveWholesaleOrder(orderCode) {
  const ord = state.wholesaleOrders.find(o => o.order_code === orderCode);
  if (!ord) return;

  const defaultReceiver = state.currentStaff ? state.currentStaff.name : (state.managers[0]?.name || '');
  const receiverName = prompt(
    '인게임에서 물건을 수령해 개인 창고/가방에 보관할 담당자 이름을 입력하세요:\n(등록된 직원: ' + state.managers.map(m => m.name).join(', ') + ')',
    defaultReceiver
  );
  if (!receiverName || !receiverName.trim()) return;

  const payChoice = prompt(
    '결제 및 정산 방식을 번호(1, 2, 3)로 입력하세요:\n\n' +
    '1 = 회사 공금 계좌에서 즉시 송금함 (즉시 정산 완료)\n' +
    '2 = 수령 담당자가 사비로 먼저 입금함 (업체 정산완료 + 직원 공금환급 대기)\n' +
    '3 = 물건만 먼저 수령하고 주간 정산 때 일괄 송금함 (외상/주간정산)',
    '1'
  );
  if (!payChoice || !['1', '2', '3'].includes(payChoice.trim())) return;

  const actionMap = { '1': 'RECEIVE_DIRECT', '2': 'RECEIVE_PREPAID', '3': 'RECEIVE_CREDIT' };

  const item = state.items.find(i => Number(i.id) === Number(ord.item_id)) || state.items.find(i => i.name === ord.item_name);
  if (item) {
    const nextTotal = (Number(item.stock) || 0) + Number(ord.qty);
    await db.from('items').update({ stock: nextTotal }).eq('id', Number(item.id));
    await adjustPersonalStaffStock(receiverName.trim(), item.id, item.name, Number(ord.qty));
  }

  const { error } = await db.rpc('manage_wholesale_order_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: actionMap[payChoice.trim()],
    p_order_code: orderCode,
    p_receiver_name: receiverName.trim()
  });

  if (error) { alert('수령 처리 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showToastAlert('도매 수령 및 분산 재고 반영 완료', receiverName.trim() + ' 님의 보유 재고에 +' + ord.qty + '개 반영되었습니다.');
}

async function settleWholesaleOrder(orderCode) {
  if (!confirm('[' + orderCode + '] 외상 납품 건의 송금을 완료하고 정산 마감하시겠습니까?')) return;
  const { error } = await db.rpc('manage_wholesale_order_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: 'SETTLE',
    p_order_code: orderCode
  });
  if (error) { alert(error.message); return; }
  await fetchSurfaceData();
}

async function markStaffReimbursed(orderCode) {
  if (!confirm('[' + orderCode + '] 건의 사비 선결제 금액을 해당 직원에게 공금으로 환급 완료하셨습니까?')) return;
  const { error } = await db.rpc('manage_wholesale_order_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: 'REIMBURSE_STAFF',
    p_order_code: orderCode
  });
  if (error) { alert(error.message); return; }
  await fetchSurfaceData();
}

async function deleteWholesaleOrder(orderCode) {
  if (!confirm('[' + orderCode + '] 기록을 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('manage_wholesale_order_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: 'DELETE',
    p_order_code: orderCode
  });
  if (error) { alert(error.message); return; }
  await fetchSurfaceData();
}

function copyWeeklyWholesaleReport() {
  const unpaidCredit = state.wholesaleOrders.filter(o => o.status === '수령완료' && !o.settled);
  const unpaidStaff = state.wholesaleOrders.filter(o => o.payment_type === '직원 사비 선결제' && !o.staff_reimbursed);

  const creditLines = unpaidCredit.length > 0
    ? unpaidCredit.map(o => '• ' + o.company_name + ' (' + (o.bank_account || '계좌미등록') + ') : ' + Number(o.total_price).toLocaleString() + '원 [' + o.item_name + ' ' + o.qty + '개]').join('\n')
    : '• 미정산 외상 업체 없음';

  const staffLines = unpaidStaff.length > 0
    ? unpaidStaff.map(o => '• ' + o.receiver_name + ' 님 환급액 : ' + Number(o.total_price).toLocaleString() + '원 [' + o.order_code + ']').join('\n')
    : '• 사비 선결제 미환급 직원 없음';

  const text = [
    '🧾 **[반타블랙 스토어] 도매 주간 정산 및 사비 환급 내역**',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '🏢 **도매 업체 송금 예정 (외상 미정산)**',
    creditLines,
    '━━━━━━━━━━━━━━━━━━━━━━',
    '👤 **우리 직원 사비 선결제 공금 환급 예정**',
    staffLines
  ].join('\n');

  navigator.clipboard.writeText(text).then(() => {
    showToastAlert('도매 주간 정산서 복사 완료', '디스코드 정산 채널에 Ctrl+V로 붙여넣기 하세요.');
  });
}

const _origRenderAdminPanelStep20 = renderAdminPanel;
renderAdminPanel = function () {
  _origRenderAdminPanelStep20();
  ensureAdminBusinessHoursEditor();
  renderAdminWholesaleTab();

  const itemTbody = document.getElementById('adminItemTableBody');
  if (!itemTbody) return;

  Array.from(itemTbody.querySelectorAll('tr')).forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length < 10) return;
    const itemName = (tds[3].querySelector('strong')?.textContent || '').trim();
    const item = state.items.find(i => String(i.name || '').trim() === itemName);
    if (!item) return;

    const actionWrap = tds[9].querySelector('div');
    if (actionWrap && !actionWrap.querySelector('.btn-stop-selling')) {
      const isStopSell = Boolean(item.stop_selling);
      const sellBtn = document.createElement('button');
      sellBtn.type = 'button';
      sellBtn.className = isStopSell ? 'btn btn-green btn-sm btn-stop-selling' : 'btn btn-gray btn-sm btn-stop-selling';
      sellBtn.textContent = isStopSell ? '판매재개' : '판매중단';
      sellBtn.onclick = () => toggleItemStopSelling(Number(item.id), !isStopSell);

      const delBtn = actionWrap.querySelector('button.btn-red');
      if (delBtn) actionWrap.insertBefore(sellBtn, delBtn);
      else actionWrap.appendChild(sellBtn);
    }
  });
};

const _origSwitchAdminSubTabStep20 = switchAdminSubTab;
switchAdminSubTab = function (tabKey) {
  _origSwitchAdminSubTabStep20(tabKey);
  const wsCard = document.getElementById('adminWholesaleCard');
  if (wsCard) wsCard.classList.toggle('hidden', tabKey !== 'wholesale');
};

const _origRenderAllStep20 = renderAll;
renderAll = function () {
  _origRenderAllStep20();
  renderBusinessHoursWidget();
  ensureWholesaleHeaderBtn();
  renderMerchantDashboard();
  renderAdminWholesaleTab();
};
// =========================================================
// 21. 도매 거래처 우대 할증률 및 정보 수정 기능 추가
// =========================================================
async function editMerchantPrompt(id) {
  const m = state.merchants.find(x => Number(x.id) === Number(id));
  if (!m) return;

  const rateStr = prompt('[' + m.company_name + '] 변경할 기본 우대 할증률 (%)을 입력하세요:', String(m.bonus_rate ?? 0));
  if (rateStr === null) return;
  const newRate = parseFloat(rateStr);
  if (isNaN(newRate) || newRate < 0) { alert('올바른 숫자를 입력해 주세요.'); return; }

  const newAccount = prompt('변경할 인게임 고정 정산 계좌번호:', m.bank_account || '');
  if (newAccount === null) return;

  const newContact = prompt('변경할 연락처:', m.contact || '');
  if (newContact === null) return;

  const { error } = await db.rpc('admin_update_merchant_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_merchant_id: Number(id),
    p_bonus_rate: newRate,
    p_bank_account: newAccount.trim(),
    p_contact: newContact.trim()
  });

  if (error) { alert('수정 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showToastAlert('도매 거래처 정보 수정 완료', m.company_name + ' 기본 우대율: +' + newRate + '%');
}

const _origBuildAdminMerchantsRowsStep21 = buildAdminMerchantsRows;
buildAdminMerchantsRows = function () {
  const html = _origBuildAdminMerchantsRowsStep21();
  if (state.merchants.length === 0) return html;

  return state.merchants.map(m => {
    const safeCode = escapeHTML(m.merchant_code);
    const safeName = escapeHTML(m.company_name);
    const typeTag = m.biz_type === 'SOLO'
      ? '<span class="badge badge-floor">👤 개인사업자</span>'
      : '<span class="badge badge-direct">🏢 납품회사</span>';
    const cells = [
      typeTag,
      '<strong>' + safeName + '</strong>',
      escapeHTML(m.contact),
      escapeHTML(m.bank_account || '-'),
      '<strong style="color:#34d399;">+' + Number(m.bonus_rate) + '%</strong>',
      '<code style="color:#fbbf24;">' + safeCode + '</code> <button type="button" class="btn btn-dark btn-sm" onclick="navigator.clipboard.writeText(\'' + safeCode + '\'); showToastAlert(\'코드 복사됨\', \'' + safeName + '\');">복사</button>',
      '<div style="display:flex; gap:4px;"><button type="button" class="btn btn-gold btn-sm" onclick="editMerchantPrompt(' + Number(m.id) + ')">수정</button><button type="button" class="btn btn-red btn-sm" onclick="removeMerchant(' + Number(m.id) + ', \'' + safeName + '\')">삭제</button></div>'
    ];
    return '<' + 'tr>' + cells.map(c => '<' + 'td>' + c + '</' + 'td>').join('') + '</' + 'tr>';
  }).join('');
};
// =========================================================
// 22. 납품회사 대표 권한 위임 기능 추가
// =========================================================
async function transferMerchantOwner(staffId, staffName) {
  if (!confirm(
    '⚠️ [대표 권한 위임 확인]\n\n' +
    '[' + staffName + '] 님에게 회사 대표 권한을 완전히 위임하시겠습니까?\n\n' +
    '• 위임 즉시 새 대표 코드가 발급되며, 현재 로그인된 대표 계정은 자동 로그아웃됩니다.'
  )) return;

  const { data: newOwnerCode, error } = await db.rpc('merchant_transfer_owner_secure', {
    p_login_code: state.merchantCodeToken,
    p_target_staff_id: Number(staffId)
  });

  if (error) {
    alert('대표 위임 실패: ' + error.message);
    return;
  }

  alert(
    '✅ 대표 권한 위임 완료!\n\n' +
    '새 대표(' + staffName + ') 전용 접속 코드:\n' +
    newOwnerCode + '\n\n' +
    '위 코드를 새 대표님께 전달해 주세요. 현재 창은 로그아웃됩니다.'
  );
  logoutMerchant();
}

const _origBuildMerchantCorpStaffHtmlStep22 = buildMerchantCorpStaffHtml;
buildMerchantCorpStaffHtml = function (mrc) {
  const isCurrentOwner = mrc.user_role === '대표';
  const staffRows = state.merchantStaffList.length === 0
    ? '<' + 'tr><' + 'td colspan="4" style="text-align:center; color:#64748b; padding:14px;">등록된 소속 직원이 없습니다.</' + 'td></' + 'tr>'
    : state.merchantStaffList.map(st => {
        const sCode = escapeHTML(st.staff_code);
        const sName = escapeHTML(st.staff_name);
        const delegateBtn = isCurrentOwner
          ? '<button type="button" class="btn btn-gold btn-sm" onclick="transferMerchantOwner(' + Number(st.id) + ', \'' + sName + '\')">👑 대표 위임</button>'
          : '';
        const cells = [
          '<span class="badge badge-floor">' + escapeHTML(st.staff_role) + '</span>',
          '<strong>' + sName + '</strong>',
          '<code style="color:#34d399;">' + sCode + '</code> <button type="button" class="btn btn-dark btn-sm" style="padding:2px 6px; font-size:11px;" onclick="navigator.clipboard.writeText(\'' + sCode + '\'); showToastAlert(\'직원 코드 복사\', \'' + sName + ' 코드 복사 완료\')">복사</button>',
          '<div style="display:flex; gap:4px;">' + delegateBtn + '<button type="button" class="btn btn-red btn-sm" onclick="removeMerchantCorpStaff(' + Number(st.id) + ', \'' + sName + '\')">해고</button></div>'
        ];
        return '<' + 'tr>' + cells.map(c => '<' + 'td>' + c + '</' + 'td>').join('') + '</' + 'tr>';
      }).join('');

  return [
    '<div style="margin-top:22px; padding-top:18px; border-top:1px solid #27272a;">',
    '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; flex-wrap:wrap; gap:8px;">',
    '<h4 style="color:#fbbf24; margin:0;">👥 [' + escapeHTML(mrc.company_name) + '] 소속 직원 관리 (대표·부대표 전용)</h4>',
    '<button type="button" class="btn btn-gold btn-sm" onclick="addMerchantCorpStaffPrompt()">+ 소속 직원 등록 및 코드 발급</button>',
    '</div>',
    makeTableHtml(['직급', '담당자 이름', '개인 접속 코드', '관리'], staffRows),
    '</div>'
  ].join('');
};
// =========================================================
// 24. 관리자 인사 관리 탭 — 직원별 디스코드 멘션 ID 설정 UI
// =========================================================
async function editManagerDiscordIdPrompt(managerId, managerName) {
  const mgr = (state.managers || []).find(m => Number(m.id) === Number(managerId));
  const curId = mgr?.discord_id || '';
  const input = prompt(
    '[' + managerName + '] 님의 디스코드 유저 숫자 ID(18~19자리)를 입력하세요:\n' +
    '(디스코드 설정 → 고급 → 개발자 모드 활성화 후 프로필 우클릭 → 사용자 ID 복사)\n' +
    '※ 비워두고 확인을 누르면 멘션 ID가 해제됩니다.',
    curId
  );
  if (input === null) return;

  const { error } = await db.rpc('admin_set_manager_discord_id', {
    p_admin_code: getHrAuthToken(),
    p_manager_id: Number(managerId),
    p_discord_id: input.trim()
  });

  if (error) {
    alert('디스코드 ID 저장 실패: ' + error.message);
    return;
  }

  await fetchSurfaceData();
  showToastAlert('디스코드 ID 저장 완료', managerName + ' 님의 멘션 알림 ID가 업데이트되었습니다.');
}

const _origRenderAdminPanelStep24 = renderAdminPanel;
renderAdminPanel = function () {
  _origRenderAdminPanelStep24();

  const mgrCard = document.getElementById('adminMasterManagersCard');
  if (!mgrCard) return;

  Array.from(mgrCard.querySelectorAll('tbody tr')).forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length < 6) return;

    const nameCellText = (tds[2].textContent || '').replace(/퇴근|근무중/g, '').trim();
    const matchedMgr = (state.managers || []).find(m => nameCellText.startsWith(String(m.name || '').trim()));
    if (!matchedMgr) return;

    const actionCell = tds[tds.length - 1];
    const btnContainer = actionCell.querySelector('div') || actionCell;
    if (!btnContainer.querySelector('.btn-discord-id')) {
      const hasId = Boolean(matchedMgr.discord_id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = hasId ? 'btn btn-blue btn-sm btn-discord-id' : 'btn btn-dark btn-sm btn-discord-id';
      btn.textContent = hasId ? '💬 디코ID ✓' : '💬 디코ID 등록';
      btn.title = hasId ? '등록된 ID: ' + matchedMgr.discord_id : '디스코드 멘션용 사용자 ID 등록';
      btn.onclick = () => editManagerDiscordIdPrompt(Number(matchedMgr.id), matchedMgr.name);

      btnContainer.appendChild(btn);
    }
  });
};
// =========================================================
// 25. 보안 강화 패치 연결 (RLS 차단 대응 RPC 전환 & 중복 수령 방지 & 대표 위임 이름)
// =========================================================

// 1) 개인 분산 재고 증감 -> 보안 RPC 호출로 전환
adjustPersonalStaffStock = async function (staffName, itemId, itemName, delta) {
  const cleanName = String(staffName || '').split('(')[0].trim();
  if (!cleanName || !itemId || !delta) return;

  const authCode = state.staffCodeToken || getHrAuthToken() || '';
  if (!authCode) return;

  await db.rpc('adjust_personal_staff_stock_secure', {
    p_auth_code: authCode,
    p_staff_name: cleanName,
    p_item_id: Number(itemId),
    p_item_name: itemName,
    p_delta: Number(delta)
  });
};

// 2) 도매 장부 조회 -> 타 업체 열람 차단 보안 RPC로 전환
fetchWholesaleData = async function () {
  const isWholesaleMgr = Boolean(state.adminCodeToken) || Boolean(
    state.currentStaff && state.currentStaff.role &&
    (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
  );

  if (isWholesaleMgr) {
    const [mrcRes, ordRes] = await Promise.all([
      db.rpc('admin_get_merchants_secure', {
        p_admin_code: state.adminCodeToken || '',
        p_staff_code: state.staffCodeToken || ''
      }),
      db.rpc('get_wholesale_orders_secure', {
        p_admin_code: state.adminCodeToken || '',
        p_staff_code: state.staffCodeToken || '',
        p_merchant_code: ''
      })
    ]);
    if (mrcRes.data) state.merchants = mrcRes.data;
    if (ordRes.data) state.wholesaleOrders = ordRes.data;
  } else if (state.currentMerchant && state.merchantCodeToken) {
    const [ordRes, stfRes] = await Promise.all([
      db.rpc('get_wholesale_orders_secure', {
        p_admin_code: '',
        p_staff_code: '',
        p_merchant_code: state.merchantCodeToken
      }),
      state.currentMerchant.biz_type === 'CORP'
        ? db.rpc('merchant_manage_staff_secure', { p_login_code: state.merchantCodeToken, p_action: 'LIST' })
        : Promise.resolve({ data: null })
    ]);
    state.wholesaleOrders = ordRes.data || [];
    state.merchantStaffList = stfRes?.data?.list || [];
  } else {
    state.merchants = [];
    state.wholesaleOrders = [];
    state.merchantStaffList = [];
  }
};

// 3) 도매 납품 신청 -> 서버 단가·합계 검증 보안 RPC로 전환
submitWholesaleOrder = async function (btn) {
  if (!state.currentMerchant || !state.merchantCodeToken) return;
  const mrc = state.currentMerchant;
  const sel = document.getElementById('wholesaleItemSelect');
  const setInput = document.getElementById('wholesaleSetInput');
  const priceInput = document.getElementById('wholesaleOfferPriceInput');
  const memoInput = document.getElementById('wholesaleMemoInput');
  if (!sel || sel.selectedIndex < 0) return;

  const itemId = Number(sel.value);
  const item = state.items.find(i => Number(i.id) === itemId);
  if (!item) return;

  const sets = Math.max(1, parseInt(setInput.value, 10) || 1);
  const setSize = getItemSetSize(item.name, item.floor);
  const qty = sets * setSize;
  const defaultPrice = getWholesaleDefaultUnitPrice(item, mrc.bonus_rate);
  const offerPrice = Math.max(1, parseInt(priceInput.value, 10) || defaultPrice);
  const totalPrice = qty * offerPrice;
  const memo = (memoInput?.value || '').trim();
  const orderCode = 'WS-' + Math.floor(1000 + Math.random() * 9000);
  const isCustomPrice = offerPrice !== defaultPrice;

  await withLock(btn, async () => {
    const { error } = await db.rpc('submit_wholesale_order_secure', {
      p_login_code: state.merchantCodeToken,
      p_order_code: orderCode,
      p_item_id: itemId,
      p_item_name: item.name,
      p_qty: qty,
      p_unit_price: offerPrice,
      p_memo: memo
    });
    if (error) throw error;
    await fetchSurfaceData();
    showReceipt(
      isCustomPrice ? '단가 협상 제안 전송 완료' : '도매 납품 신청 완료',
      '납품번호: <strong>' + escapeHTML(orderCode) + '</strong><br>' +
      '품목: <strong>' + escapeHTML(item.name) + '</strong> ' + qty.toLocaleString() + '개<br>' +
      '제안 단가: <strong>' + offerPrice.toLocaleString() + '원</strong> (총 ' + totalPrice.toLocaleString() + '원)'
    );
  });
};

// 4) 도매 현장 수령 처리 -> 단일 트랜잭션 RPC 호출 (재고 중복 합산 방지)
receiveWholesaleOrder = async function (orderCode) {
  const ord = state.wholesaleOrders.find(o => o.order_code === orderCode);
  if (!ord) return;

  const defaultReceiver = state.currentStaff ? state.currentStaff.name : (state.managers[0]?.name || '');
  const receiverName = prompt(
    '인게임에서 물건을 수령해 개인 창고/가방에 보관할 담당자 이름을 입력하세요:\n(등록된 직원: ' + state.managers.map(m => m.name).join(', ') + ')',
    defaultReceiver
  );
  if (!receiverName || !receiverName.trim()) return;

  const payChoice = prompt(
    '결제 및 정산 방식을 번호(1, 2, 3)로 입력하세요:\n\n' +
    '1 = 회사 공금 계좌에서 즉시 송금함 (즉시 정산 완료)\n' +
    '2 = 수령 담당자가 사비로 먼저 입금함 (업체 정산완료 + 직원 공금환급 대기)\n' +
    '3 = 물건만 먼저 수령하고 주간 정산 때 일괄 송금함 (외상/주간정산)',
    '1'
  );
  if (!payChoice || !['1', '2', '3'].includes(payChoice.trim())) return;

  const actionMap = { '1': 'RECEIVE_DIRECT', '2': 'RECEIVE_PREPAID', '3': 'RECEIVE_CREDIT' };

  const { error } = await db.rpc('manage_wholesale_order_secure', {
    p_admin_code: getHrAuthToken(),
    p_staff_code: state.staffCodeToken || '',
    p_action: actionMap[payChoice.trim()],
    p_order_code: orderCode,
    p_receiver_name: receiverName.trim()
  });

  if (error) { alert('수령 처리 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showToastAlert('도매 수령 및 분산 재고 반영 완료', receiverName.trim() + ' 님의 보유 재고에 +' + ord.qty + '개 반영되었습니다.');
};

// 5) 대표 권한 위임 시 전임 대표 닉네임 입력 지원
transferMerchantOwner = async function (staffId, staffName) {
  if (!confirm(
    '⚠️ [대표 권한 위임 확인]\n\n' +
    '[' + staffName + '] 님에게 회사 대표 권한을 완전히 위임하시겠습니까?\n\n' +
    '• 위임 즉시 새 대표 코드가 발급되며, 현재 로그인된 대표 계정은 자동 로그아웃됩니다.'
  )) return;

  const oldOwnerName = prompt('전임 대표(본인)가 부대표 직급으로 남을 닉네임을 입력하세요:', '전임 대표');
  if (oldOwnerName === null) return;

  const { data: newOwnerCode, error } = await db.rpc('merchant_transfer_owner_secure', {
    p_login_code: state.merchantCodeToken,
    p_target_staff_id: Number(staffId),
    p_old_owner_name: oldOwnerName.trim() || '전임 대표'
  });

  if (error) { alert('대표 위임 실패: ' + error.message); return; }

  alert(
    '✅ 대표 권한 위임 완료!\n\n' +
    '새 대표(' + staffName + ') 전용 접속 코드:\n' +
    newOwnerCode + '\n\n' +
    '위 코드를 새 대표님께 전달해 주세요. 현재 창은 로그아웃됩니다.'
  );
  logoutMerchant();
};
// =========================================================
// [JS 26-2] 시세 변동(▲/▼) 뱃지 · 도매 상태 필터 · 거래내역 탭 최종 연결
// =========================================================
const _origRenderPublicItemsStep26 = renderPublicItems;
renderPublicItems = function () {
  _origRenderPublicItemsStep26();

  const tbody = document.getElementById('publicItemTableBody');
  if (!tbody) return;

  let changed = false;
  Array.from(tbody.querySelectorAll('tr')).forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length < 6) return;

    const itemName = (tds[2].textContent || '').trim();
    const item = state.items.find(i => String(i.name || '').trim() === itemName);
    if (!item) return;

    const key = String(item.id);
    const curBuy = Number(item.buy_price) || 0;
    const curSell = Number(item.sell_price) || 0;
    const prev = state.prevItemPrices[key];

    if (!prev) {
      state.prevItemPrices[key] = { buy: curBuy, sell: curSell, diffBuy: 0, diffSell: 0 };
      changed = true;
    } else if (prev.buy !== curBuy || prev.sell !== curSell) {
      state.prevItemPrices[key] = {
        buy: curBuy,
        sell: curSell,
        diffBuy: curBuy - prev.buy,
        diffSell: curSell - prev.sell
      };
      changed = true;
    }

    const info = state.prevItemPrices[key];
    if (info && info.diffBuy !== 0 && !tds[4].querySelector('.price-diff-badge')) {
      const b = document.createElement('div');
      b.className = 'price-diff-badge';
      b.style.cssText = 'font-size:11px; font-weight:700; margin-top:2px; color:' + (info.diffBuy > 0 ? '#34d399' : '#f87171') + ';';
      b.textContent = (info.diffBuy > 0 ? '▲ +' : '▼ ') + info.diffBuy.toLocaleString() + '원';
      tds[4].appendChild(b);
    }
    if (info && info.diffSell !== 0 && !tds[5].querySelector('.price-diff-badge')) {
      const s = document.createElement('div');
      s.className = 'price-diff-badge';
      s.style.cssText = 'font-size:11px; font-weight:700; margin-top:2px; color:' + (info.diffSell > 0 ? '#34d399' : '#f87171') + ';';
      s.textContent = (info.diffSell > 0 ? '▲ +' : '▼ ') + info.diffSell.toLocaleString() + '원';
      tds[5].appendChild(s);
    }
  });

  if (changed) localStorage.setItem('vb_prev_prices', JSON.stringify(state.prevItemPrices));
};

const _origBuildMerchantOrdersHtmlStep26 = buildMerchantOrdersHtml;
buildMerchantOrdersHtml = function (canNegotiate) {
  const backup = state.wholesaleOrders;
  const f = state.merchantOrderFilter || 'ALL';

  state.wholesaleOrders = backup.filter(o => {
    if (f === 'NEGO') return (o.status || '').startsWith('협상중');
    if (f === 'WAIT') return o.status === '납품대기';
    if (f === 'UNSETTLED') return o.status === '수령완료' && !o.settled;
    if (f === 'DONE') return o.status === '정산완료' || o.settled;
    return true;
  });

  const html = _origBuildMerchantOrdersHtmlStep26(canNegotiate);
  state.wholesaleOrders = backup;
  return html;
};

const _origRenderMerchantDashboardStep26 = renderMerchantDashboard;
renderMerchantDashboard = function () {
  _origRenderMerchantDashboardStep26();
  const sec = document.getElementById('merchantWorkspaceSection');
  if (!sec || document.getElementById('merchantFilterTabs')) return;

  const tableWrap = sec.querySelector('.table-wrap');
  if (!tableWrap) return;

  const tabs = [
    { key: 'ALL', label: '전체 내역' },
    { key: 'NEGO', label: '💬 협상중' },
    { key: 'WAIT', label: '📦 납품대기' },
    { key: 'UNSETTLED', label: '⏳ 미정산' },
    { key: 'DONE', label: '✅ 정산완료' }
  ];

  const bar = document.createElement('div');
  bar.id = 'merchantFilterTabs';
  bar.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px;';
  tabs.forEach(t => {
    const isAct = (state.merchantOrderFilter || 'ALL') === t.key;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ' + (isAct ? 'btn-gold' : 'btn-dark') + ' btn-sm';
    btn.textContent = t.label;
    btn.onclick = () => {
      state.merchantOrderFilter = t.key;
      renderMerchantDashboard();
    };
    bar.appendChild(btn);
  });

  tableWrap.parentNode.insertBefore(bar, tableWrap);
};

const _origRenderAllStep26 = renderAll;
renderAll = function () {
  _origRenderAllStep26();
  setupTradeHistoryTabNavigation();
};
// =========================================================
// [JS 26-1 & 27 최종 수정본] 시세표 복구 + 공지·모집·거래내역 상단 배너 완전 숨김
// =========================================================
state.completedPage = 1;
state.completedSearch = '';
state.isTradeHistoryTabActive = false;

function getTradeHistorySections() {
  const liveSec = document.getElementById('orderTableBody')?.closest('section, .card');
  const compSec = document.getElementById('completedOrderTableBody')?.closest('section, .card');
  return [liveSec, compSec].filter(Boolean);
}

function syncExclusiveViewMode() {
  const heroBanner = document.querySelector('.hero-banner-full');
  const floorGuide = document.getElementById('floorGuideSection');
  const itemCard = document.getElementById('itemListCard');
  const noticeSec = document.getElementById('noticeBoardSection');
  const historySecs = getTradeHistorySections();
  const histBtn = document.getElementById('navTradeHistoryBtn');

  // 공지사항 또는 모집공고 게시판이 실제로 열려 있는지 직접 확인
  const isBoardVisible = noticeSec && !noticeSec.classList.contains('hidden');
  const isHistoryOpen = Boolean(state.isTradeHistoryTabActive);
  const isMerchantOpen = Boolean(state.currentMerchant);

  if (isHistoryOpen) {
    if (floorGuide) floorGuide.classList.add('hidden');
    if (itemCard) itemCard.classList.add('hidden');
    if (noticeSec) noticeSec.classList.add('hidden');
    historySecs.forEach(sec => sec.classList.remove('hidden'));
    if (histBtn) histBtn.classList.add('active');
  } else {
    historySecs.forEach(sec => sec.classList.add('hidden'));
    if (histBtn) histBtn.classList.remove('active');
  }

  // 첫 로비('ALL')가 아닌 층별 시세표(1F~3F), 검색, 거래내역, 공지, 모집공고, 도매상 포털에서는 상단 배너 숨김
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

function setupTradeHistoryTabNavigation() {
  const luxuryBtn = document.querySelector('#surfaceNav .nav-btn[data-floor="3F 명품관"]');
  const surfaceNav = document.getElementById('surfaceNav');

  if (luxuryBtn && surfaceNav && !document.getElementById('navTradeHistoryBtn')) {
    const histBtn = document.createElement('button');
    histBtn.id = 'navTradeHistoryBtn';
    histBtn.type = 'button';
    histBtn.className = 'nav-btn';
    histBtn.innerHTML = '📋 거래내역';
    histBtn.addEventListener('click', () => {
      toggleTradeHistoryTab(true);
    });

    if (luxuryBtn.nextSibling) surfaceNav.insertBefore(histBtn, luxuryBtn.nextSibling);
    else surfaceNav.appendChild(histBtn);

    surfaceNav.querySelectorAll('.nav-btn[data-floor]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.isTradeHistoryTabActive = false;
        setTimeout(syncExclusiveViewMode, 0);
      });
    });

    document.querySelectorAll('.floor-guide-card[data-floor]').forEach(card => {
      card.addEventListener('click', () => {
        state.isTradeHistoryTabActive = false;
        setTimeout(syncExclusiveViewMode, 0);
      });
    });
  }

  syncExclusiveViewMode();
}

// 시세표 행이 비어있을 경우 즉시 복구 + 상단 배너 상태 동기화
const _origRenderPublicItemsStep27Safe = renderPublicItems;
renderPublicItems = function () {
  _origRenderPublicItemsStep27Safe();

  const tbody = document.getElementById('publicItemTableBody');
  if (tbody && tbody.children.length === 0 && Array.isArray(state.items) && state.items.length > 0 && state.currentFloor !== 'ALL') {
    const filtered = state.currentFloor === 'SEARCH'
      ? state.items
      : state.items.filter(i => i.floor === state.currentFloor);

    if (filtered.length > 0) {
      tbody.innerHTML = filtered.map(item => {
        const shopBadgeClass = item.shop === '스토어 직영' ? 'badge-direct' : 'badge-shop';
        const { availableStock, activeHolders: holders } = getActiveStaffStockInfo(item);
        const isSoldOut = availableStock <= 0;
        const isStopBuying = Boolean(item.stop_buying);
        const isStopSelling = Boolean(item.stop_selling);

        const holderHtml = holders.length > 0
          ? '<div style="font-size:11.5px; color:#a1a1aa; margin-top:4px;">📦 <span style="color:#e4e4e7;">' + holders.map(h => escapeHTML(h.staff_name) + ' ' + Number(h.qty).toLocaleString()).join(' · ') + '</span></div>'
          : '';

        const stockText = isSoldOut
          ? '<span style="color:#f87171; font-weight:700;">매진 (판매만 가능)</span>' + holderHtml
          : '<span style="color:#4ade80; font-weight:700;">' + availableStock.toLocaleString() + '개</span>' + holderHtml;

        const buyBtn = (isSoldOut || isStopSelling)
          ? '<button type="button" class="btn btn-gray btn-sm" disabled style="opacity:0.45;">' + (isStopSelling ? '🔒 판매중단' : '품절') + '</button>'
          : '<button type="button" class="btn btn-green btn-sm" onclick="openOrderModal(' + Number(item.id) + ', \'구매 신청\')">🛒 구매</button>';

        const sellBtn = isStopBuying
          ? '<button type="button" class="btn btn-gray btn-sm" disabled style="opacity:0.45;">🚫 매입중단</button>'
          : '<button type="button" class="btn btn-blue btn-sm" onclick="openOrderModal(' + Number(item.id) + ', \'판매 신청\')">📦 판매</button>';

        return '<' + 'tr>' +
          '<' + 'td><span class="badge badge-floor">' + escapeHTML(item.floor) + '</span></' + 'td>' +
          '<' + 'td><span class="badge ' + shopBadgeClass + '">' + escapeHTML(item.shop) + '</span></' + 'td>' +
          '<' + 'td><strong>' + escapeHTML(item.name) + '</strong></' + 'td>' +
          '<' + 'td style="color:#a1a1aa; font-size:13px;">' + escapeHTML(item.description) + '</' + 'td>' +
          '<' + 'td style="color:#60a5fa; font-weight:700;">' + Number(item.buy_price).toLocaleString() + '원</' + 'td>' +
          '<' + 'td style="color:#34d399; font-weight:700;">' + Number(item.sell_price).toLocaleString() + '원</' + 'td>' +
          '<' + 'td>' + stockText + '</' + 'td>' +
          '<' + 'td><div style="display:flex; gap:5px; flex-wrap:wrap;">' + buyBtn + sellBtn + '<button type="button" class="btn btn-gold btn-sm" onclick="addToCart(' + Number(item.id) + ')">+ 담기</button></div></' + 'td>' +
        '</' + 'tr>';
      }).join('');
    }
  }

  syncExclusiveViewMode();
};

const _origRenderOrdersStep26 = renderOrders;
renderOrders = function () {
  _origRenderOrdersStep26();

  const compTbody = document.getElementById('completedOrderTableBody');
  if (!compTbody) return;
  const compCard = compTbody.closest('.card') || compTbody.parentNode;

  if (compCard && !document.getElementById('completedOrderSearchBar')) {
    const bar = document.createElement('div');
    bar.id = 'completedOrderSearchBar';
    bar.style.cssText = 'display:flex; gap:8px; align-items:center; margin:10px 0 12px; flex-wrap:wrap;';
    bar.innerHTML =
      '<input type="text" id="completedOrderSearchInput" placeholder="🔍 거래번호(TR-...), 닉네임, 품목명으로 빠른 검색" ' +
      'style="flex:1; min-width:220px; max-width:360px; padding:7px 11px; font-size:12.5px;" ' +
      'oninput="state.completedSearch = this.value.trim().toLowerCase(); state.completedPage = 1; renderOrders();" />' +
      '<span id="completedOrderCountBadge" style="font-size:12px; color:#a1a1aa;"></span>';
    const tableWrap = compTbody.closest('.table-wrap');
    if (tableWrap) compCard.insertBefore(bar, tableWrap);
  }

  const allRows = Array.from(compTbody.querySelectorAll('tr'));
  if (allRows.length === 0 || (allRows.length === 1 && allRows[0].querySelectorAll('td').length <= 1)) return;

  const q = state.completedSearch || '';
  const filteredRows = q
    ? allRows.filter(tr => (tr.textContent || '').toLowerCase().includes(q))
    : allRows;

  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  if (state.completedPage > totalPages) state.completedPage = totalPages;

  const startIdx = (state.completedPage - 1) * pageSize;
  const endIdx = startIdx + pageSize;

  allRows.forEach(tr => { tr.style.display = 'none'; });
  filteredRows.slice(startIdx, endIdx).forEach(tr => { tr.style.display = ''; });

  const countBadge = document.getElementById('completedOrderCountBadge');
  if (countBadge) {
    countBadge.textContent = '총 ' + filteredRows.length + '건 중 ' + (filteredRows.length === 0 ? 0 : startIdx + 1) + '~' + Math.min(endIdx, filteredRows.length) + '건 표시';
  }

  let pager = document.getElementById('completedOrderPager');
  if (!pager && compCard) {
    pager = document.createElement('div');
    pager.id = 'completedOrderPager';
    pager.style.cssText = 'display:flex; justify-content:center; align-items:center; gap:10px; margin-top:14px;';
    compCard.appendChild(pager);
  }

  if (pager) {
    pager.innerHTML = totalPages <= 1 ? '' :
      '<button type="button" class="btn btn-dark btn-sm" ' + (state.completedPage <= 1 ? 'disabled' : '') +
      ' onclick="state.completedPage = Math.max(1, state.completedPage - 1); renderOrders();">◀ 이전</button>' +
      '<span style="font-size:13px; font-weight:700; color:#e4e4e7;">' + state.completedPage + ' / ' + totalPages + ' 페이지</span>' +
      '<button type="button" class="btn btn-dark btn-sm" ' + (state.completedPage >= totalPages ? 'disabled' : '') +
      ' onclick="state.completedPage = Math.min(' + totalPages + ', state.completedPage + 1); renderOrders();">다음 ▶</button>';
  }
};
// =========================================================
// [JS 28] F12 개발자 도구 우회 원천 차단 보안 패치 (전 함수 RPC 전환)
// =========================================================

// 1) 단일 거래 예약 -> 서버 단가 검증 RPC 전환
confirmOrderSubmit = async function () {
  if (!state.selectedOrderItem) return;
  const type = document.getElementById('orderType').value;
  const qty = parseInt(document.getElementById('orderQty').value, 10);
  const activeStock = getActiveStaffStockInfo(state.selectedOrderItem).availableStock;
  if (type === '구매 신청' && qty > activeStock) {
    alert('현재 구매 가능 재고(' + activeStock.toLocaleString() + '개)보다 많은 수량을 구매 신청할 수 없습니다.');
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

  const { error } = await db.rpc('submit_public_orders_secure', {
    p_orders: [{
      order_code: orderCode,
      item_id: Number(state.selectedOrderItem.id),
      type,
      qty,
      buyer
    }]
  });

  if (error) {
    alert('거래 예약 실패: ' + error.message);
    return;
  }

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
};

// 2) 장바구니 일괄 예약 -> 서버 단가 검증 RPC 전환
confirmCartSubmit = async function () {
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
    const activeStock = getActiveStaffStockInfo(item).availableStock;
    if (entry.type === '구매 신청' && entry.qty > activeStock) {
      alert('[' + item.name + '] 품목의 현재 구매 가능 재고(' + activeStock.toLocaleString() + '개)보다 많은 수량을 구매 신청할 수 없습니다.');
      return;
    }

    const orderCode = isGroupOrder
      ? (groupPrefix + '-' + (groupSeq++))
      : ('TR-' + Math.floor(1000 + Math.random() * 9000));
    const unitPrice = entry.type === '구매 신청' ? Number(item.sell_price) : Number(item.buy_price);
    const totalAmount = unitPrice * entry.qty;

    rowsToInsert.push({
      order_code: orderCode,
      item_id: Number(item.id),
      type: entry.type,
      qty: entry.qty,
      buyer: displayName + ' / ' + contact
    });
    addedCodes.push(orderCode);
    summaryLines.push('• [' + entry.type + '] ' + escapeHTML(item.name) + ' ' + entry.qty + '개 (개당 ' + unitPrice.toLocaleString() + '원 / 총 ' + totalAmount.toLocaleString() + '원)');
  }

  if (rowsToInsert.length === 0) return;

  const { error } = await db.rpc('submit_public_orders_secure', {
    p_orders: rowsToInsert
  });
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
};

// 3) 관리자/지배인 품목 등록·수정·삭제 -> 보안 RPC 전환
submitNewItem = async function () {
  const floor = document.getElementById('newItemFloor').value;
  const name = document.getElementById('newItemName').value.trim();
  const description = document.getElementById('newItemDesc').value.trim();
  const buy_price = parseInt(document.getElementById('newItemBuy').value, 10);
  const sell_price = parseInt(document.getElementById('newItemSell').value, 10);
  const stock = parseInt(document.getElementById('newItemStock').value, 10);
  const stack_size = Math.max(1, parseInt(document.getElementById('newItemStackSize')?.value, 10) || 15);
  const target_slots = Math.max(1, parseInt(document.getElementById('newItemTargetSlots')?.value, 10) || 20);

  const { error } = await db.rpc('admin_manage_item_secure', {
    p_admin_code: getHrAuthToken(),
    p_action: 'ADD',
    p_shop: state.addItemTargetShop,
    p_floor: floor,
    p_name: name,
    p_desc: description,
    p_buy_price: buy_price,
    p_sell_price: sell_price,
    p_stock: stock,
    p_stack_size: stack_size,
    p_target_slots: target_slots
  });
  if (error) throw error;
  closeModal('addItemModal');
  await fetchSurfaceData();
  showToastAlert(
    '신규 품목 등록 완료',
    '<strong>' + escapeHTML(name) + '</strong> (1세트=' + stack_size + '개 · 적정 ' + target_slots + '칸)이 등록되었습니다.'
  );
};

editItemField = async function (id, field, val) {
  const numVal = parseInt(val, 10) || 0;
  const { error } = await db.rpc('admin_manage_item_secure', {
    p_admin_code: getHrAuthToken(),
    p_action: 'EDIT_FIELD',
    p_item_id: Number(id),
    p_field: field,
    p_val: numVal
  });
  if (error) { alert('수정 실패: ' + error.message); return; }
  await fetchSurfaceData();
};

deleteItem = async function (id) {
  if (!confirm('해당 품목을 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('admin_manage_item_secure', {
    p_admin_code: getHrAuthToken(),
    p_action: 'DELETE',
    p_item_id: Number(id)
  });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchSurfaceData();
};

// 4) 직원 근무 단말기 입출고 -> 기기 토큰·직원 코드 검증 RPC 전환
adjustItemStock = async function (itemId, sign) {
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
    alert('현재 재고(' + currentStock + '개)보다 많은 수량을 출고할 수 없습니다.');
    return;
  }

  const { error } = await db.rpc('staff_adjust_stock_secure', {
    p_admin_code: state.adminCodeToken || '',
    p_staff_code: state.staffCodeToken || '',
    p_device_token: getOrCreateDeviceToken(),
    p_item_id: Number(itemId),
    p_sign: sign,
    p_delta: delta
  });

  if (error) {
    alert('재고 반영 실패: ' + error.message);
    return;
  }

  const staffName = state.currentStaff ? state.currentStaff.name : '총괄 관리자';
  await adjustPersonalStaffStock(staffName, item.id, item.name, sign * delta);

  if (inputEl) inputEl.value = '';
  await fetchSurfaceData();
  if (isStockLogOpen) {
    await loadAndRenderStockLogs();
  }

  const nextStock = Math.max(0, currentStock + (sign * delta));
  const actionLabel = sign > 0 ? '입고(+)' : '출고(-)';
  showToastAlert(
    '재고 ' + actionLabel + ' 완료',
    '<strong>' + escapeHTML(item.name) + '</strong>: ' + currentStock.toLocaleString() + '개 → <strong>' + nextStock.toLocaleString() + '개</strong>'
  );
};

// 5) 스토어 설정값(입금 비율, 영업시간) -> 관리자 RPC 전환
handleCompanyDepositRateChange = async function (val) {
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

  const { error } = await db.rpc('admin_upsert_store_setting_secure', {
    p_admin_code: getHrAuthToken(),
    p_key: 'company_deposit_rate',
    p_value: String(num)
  });
  if (error) alert('설정 저장 실패: ' + error.message);
};

saveAdminBusinessHours = async function (btn) {
  const val = (document.getElementById('adminBusinessHoursInput')?.value || '').trim();
  if (!val) { alert('영업시간 문구를 입력해 주세요.'); return; }
  await withLock(btn, async () => {
    const { error } = await db.rpc('admin_upsert_store_setting_secure', {
      p_admin_code: getHrAuthToken(),
      p_key: 'business_hours',
      p_value: val
    });
    if (error) throw error;
    state.businessHours = val;
    renderBusinessHoursWidget();
    showToastAlert('영업시간 저장 완료', '좌측 직영 공식 담당자 위젯 하단에 즉시 반영되었습니다.');
  });
};
// =========================================================
// [JS 29] 입고·출고 즉시 UI 반영 및 상태 동기화 패치
// =========================================================
adjustItemStock = async function (itemId, sign) {
  const numId = Number(itemId);
  const item = state.items.find(i => Number(i.id) === numId);
  if (!item) return;

  const inputEl = document.getElementById('stock-delta-' + numId);
  const delta = parseInt(inputEl?.value, 10);
  if (!delta || delta <= 0) {
    alert('입고 또는 출고할 수량을 1 이상 입력해 주세요.');
    if (inputEl) inputEl.focus();
    return;
  }

  const currentStock = Number(item.stock) || 0;
  if (sign < 0 && delta > currentStock) {
    alert('현재 재고(' + currentStock + '개)보다 많은 수량을 출고할 수 없습니다.');
    return;
  }

  const { error } = await db.rpc('staff_adjust_stock_secure', {
    p_admin_code: state.adminCodeToken || '',
    p_staff_code: state.staffCodeToken || '',
    p_device_token: getOrCreateDeviceToken(),
    p_item_id: numId,
    p_sign: sign,
    p_delta: delta
  });

  if (error) {
    alert('재고 반영 실패: ' + error.message);
    return;
  }

  // 1) 로컬 상태 및 화면 즉시 갱신 (새로고침 없이 바로 반영)
  const nextStock = Math.max(0, currentStock + (sign * delta));
  item.stock = nextStock;
  if (inputEl) inputEl.value = '';
  renderAll();

  // 2) 개인 분산 재고 및 서버 데이터 백그라운드 동기화
  const staffName = state.currentStaff ? state.currentStaff.name : '총괄 관리자';
  await adjustPersonalStaffStock(staffName, item.id, item.name, sign * delta);
  await fetchSurfaceData();
  if (isStockLogOpen) {
    await loadAndRenderStockLogs();
  }

  const actionLabel = sign > 0 ? '입고(+)' : '출고(-)';
  showToastAlert(
    '재고 ' + actionLabel + ' 완료',
    '<strong>' + escapeHTML(item.name) + '</strong>: ' + currentStock.toLocaleString() + '개 → <strong>' + nextStock.toLocaleString() + '개</strong>'
  );
};
// =========================================================
// [JS 30] 거래 승인·완료·거절 보안 RPC 최종 정리 패치
// =========================================================
if (!state.prevItemPrices) {
  try {
    state.prevItemPrices = JSON.parse(localStorage.getItem('vb_prev_prices') || '{}');
  } catch (e) {
    state.prevItemPrices = {};
  }
}

updateOrderStatus = async function (orderCode, status) {
  const cleanCode = String(orderCode).trim();
  const authAdmin = getHrAuthToken();
  const authStaff = state.staffCodeToken || '';

  // 1. 거절 처리
  if (status === '거절') {
    if (!confirm('[' + cleanCode + '] 거래 신청을 거절하고 목록에서 삭제하시겠습니까?')) return;
    const { error } = await db.rpc('manage_order_secure', {
      p_admin_code: authAdmin,
      p_staff_code: authStaff,
      p_action: 'REJECT',
      p_order_code: cleanCode
    });
    if (error) { alert('거절(삭제) 처리 실패: ' + error.message); return; }
    state.orders = state.orders.filter(o => String(o.order_code).trim() !== cleanCode);
    await fetchSurfaceData();
    return;
  }

  // 2. 거래완료 처리 (재고 보안 RPC + 주문 완료 RPC)
  if (status === '거래완료') {
    const targetOrder = state.orders.find(o => String(o.order_code).trim() === cleanCode);
    if (!targetOrder) { alert('주문 정보를 찾을 수 없습니다.'); return; }

    const targetItem = state.items.find(i => i.name === targetOrder.item_name && i.shop === targetOrder.shop);
    if (targetItem) {
      const qty = Number(targetOrder.qty) || 0;
      const isSupply = targetOrder.type === '판매 신청' || targetOrder.type === '납품 신청';
      const sign = isSupply ? 1 : -1;

      const { error: stockErr } = await db.rpc('staff_adjust_stock_secure', {
        p_admin_code: authAdmin,
        p_staff_code: authStaff,
        p_device_token: getOrCreateDeviceToken(),
        p_item_id: Number(targetItem.id),
        p_sign: sign,
        p_delta: qty
      });
      if (stockErr) { alert('재고 반영 실패: ' + stockErr.message); return; }

      const handlerName = (targetOrder.handler_name || '').split('(')[0].trim() || (state.currentStaff?.name || '총괄 관리자');
      await adjustPersonalStaffStock(handlerName, targetItem.id, targetItem.name, sign * qty);
    }

    const { error: orderErr } = await db.rpc('manage_order_secure', {
      p_admin_code: authAdmin,
      p_staff_code: authStaff,
      p_action: 'COMPLETE',
      p_order_code: cleanCode
    });
    if (orderErr) { alert('거래완료 처리 실패: ' + orderErr.message); return; }

    await fetchSurfaceData();
    showReceipt(
      '거래 완료 및 재고 자동 반영',
      '거래번호: <strong>' + escapeHTML(cleanCode) + '</strong><br>안내: 거래 구분(구매/납품)에 따라 현재 재고가 자동으로 반영되었습니다.'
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
        '거래번호: ' + targetOrder.order_code + ' | ' + targetOrder.item_name + ' (' + targetOrder.qty + '개) - 신청자: ' + targetOrder.buyer;

      const selectEl = document.getElementById('assignManagerSelect');
      selectEl.innerHTML = state.managers.map(m => {
        const selectedAttr = (state.currentStaff && Number(m.id) === Number(state.currentStaff.id)) ? 'selected' : '';
        return '<option value="' + Number(m.id) + '" ' + selectedAttr + '>[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + ' (' + escapeHTML(m.contact) + ')</option>';
      }).join('');

      modalEl.classList.add('show');
      return;
    }

    let handlerStr = '';
    if (state.currentMerchant) {
      handlerStr = state.currentMerchant.shop_name;
    } else if (state.currentStaff) {
      const mgrInfo = state.managers.find(m => Number(m.id) === Number(state.currentStaff.id));
      const contactStr = mgrInfo?.contact ? ' (' + mgrInfo.contact + ')' : '';
      handlerStr = state.currentStaff.name + contactStr;
    }

    const { error } = await db.rpc('manage_order_secure', {
      p_admin_code: authAdmin,
      p_staff_code: authStaff,
      p_action: 'APPROVE',
      p_order_code: cleanCode,
      p_handler_name: handlerStr
    });
    if (error) { alert('상태 변경 실패: ' + error.message); return; }
    await fetchSurfaceData();
  }
};
// =========================================================
// [신규 기능] 직원 간 보유 재고(분산 재고) 동료 인계 모듈
// =========================================================
(function initStaffStockTransferModule() {
  // 1. 인계 모달창 자동 생성 (index.html 수정 불필요)
  function ensureStockTransferModal() {
    if (document.getElementById('stockTransferModal')) return;
    const modal = document.createElement('div');
    modal.id = 'stockTransferModal';
    modal.className = 'modal-backdrop';
    modal.innerHTML =
      '<div class="modal-box">' +
        '<h3>🔄 동료 직원에게 보유 재고 인계</h3>' +
        '<p class="card-sub" style="margin-bottom:14px;">전체 매장 재고는 유지되며, 본인이 보관 중인 개인 재고만 선택한 동료에게 이전됩니다.</p>' +
        '<form id="stockTransferForm">' +
          '<div class="form-group" style="margin-bottom:12px;">' +
            '<label>인계할 보유 품목 선택</label>' +
            '<select id="transferItemSelect" required></select>' +
          '</div>' +
          '<div class="form-group" style="margin-bottom:12px;">' +
            '<label>물건을 전달받을 동료 직원</label>' +
            '<select id="transferTargetStaffSelect" required></select>' +
          '</div>' +
          '<div class="form-group" style="margin-bottom:16px;">' +
            '<label>인계 수량 (개)</label>' +
            '<input type="number" id="transferQtyInput" min="1" value="1" required />' +
          '</div>' +
          '<div class="btn-group-inline" style="justify-content:flex-end;">' +
            '<button type="button" class="btn btn-gray" onclick="closeModal(\'stockTransferModal\')">취소</button>' +
            '<button type="submit" class="btn btn-gold">재고 인계 확정</button>' +
          '</div>' +
        '</form>' +
      '</div>';
    document.body.appendChild(modal);

    document.getElementById('stockTransferForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.submitter;
      if (btn) btn.disabled = true;
      try {
        await confirmStockTransfer();
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  // 2. 직원 단말기 상단 버튼 영역에 [동료에게 재고 인계] 버튼 자동 삽입
  function injectTransferButton() {
    const logoutBtn = document.getElementById('staffLogoutBtn');
    if (!logoutBtn || document.getElementById('openStockTransferBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'openStockTransferBtn';
    btn.className = 'btn btn-gold btn-sm';
    btn.textContent = '🔄 동료에게 재고 인계';
    btn.onclick = openStockTransferModal;
    logoutBtn.parentElement.insertBefore(btn, logoutBtn);
  }

  // 3. 인계 모달 열기
  window.openStockTransferModal = function () {
    if (!state.currentStaff) return;
    ensureStockTransferModal();
    const myStocks = (state.staffStocks || []).filter(
      s => String(s.staff_name || '').trim() === String(state.currentStaff.name || '').trim() && Number(s.qty) > 0
    );
    if (myStocks.length === 0) {
      alert('현재 본인이 보유 중인 개인 분산 재고가 없습니다.');
      return;
    }

    const itemSel = document.getElementById('transferItemSelect');
    const targetSel = document.getElementById('transferTargetStaffSelect');
    itemSel.innerHTML = myStocks.map(s =>
      '<option value="' + Number(s.item_id) + '">' + escapeHTML(s.item_name) + ' (내 보유: ' + Number(s.qty).toLocaleString() + '개)</option>'
    ).join('');

    const colleagues = (state.managers || []).filter(m => String(m.name || '').trim() !== String(state.currentStaff.name || '').trim());
    targetSel.innerHTML = colleagues.length > 0
      ? colleagues.map(m => '<option value="' + escapeHTML(m.name) + '">[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + '</option>').join('')
      : '<option value="">인계할 다른 직원이 없습니다</option>';

    document.getElementById('transferQtyInput').value = 1;
    document.getElementById('stockTransferModal').classList.add('show');
  };

  // 4. 서버 보안 RPC 호출 및 인계 확정
  window.confirmStockTransfer = async function () {
    if (!state.currentStaff || !state.staffCodeToken) return;
    const itemId = Number(document.getElementById('transferItemSelect')?.value);
    const toStaff = document.getElementById('transferTargetStaffSelect')?.value;
    const qty = Math.max(1, parseInt(document.getElementById('transferQtyInput')?.value, 10) || 1);
    const myStock = (state.staffStocks || []).find(
      s => String(s.staff_name || '').trim() === String(state.currentStaff.name || '').trim() && Number(s.item_id) === itemId
    );

    if (!toStaff || !myStock) {
      alert('인계 대상과 품목을 확인해 주세요.');
      return;
    }
    if (qty > Number(myStock.qty)) {
      alert('본인 보유 수량(' + myStock.qty + '개)보다 많이 인계할 수 없습니다.');
      return;
    }

    const { error } = await db.rpc('transfer_staff_stock_secure', {
      p_staff_code: state.staffCodeToken,
      p_from_staff: state.currentStaff.name,
      p_to_staff: toStaff,
      p_item_id: itemId,
      p_item_name: myStock.item_name,
      p_qty: qty
    });

    if (error) {
      alert('재고 인계 실패: ' + error.message);
      return;
    }

    closeModal('stockTransferModal');
    await fetchSurfaceData();
    if (typeof showReceipt === 'function') {
      showReceipt(
        '동료 재고 인계 완료',
        '<strong>' + escapeHTML(state.currentStaff.name) + ' → ' + escapeHTML(toStaff) + '</strong><br>' +
        '품목: ' + escapeHTML(myStock.item_name) + ' (' + qty.toLocaleString() + '개)<br>' +
        '<span style="font-size:12px; color:#a1a1aa;">※ 입출고 기록(stock_logs)에도 인계 내역이 저장되었습니다.</span>'
      );
    }
  };

  // 직원 단말기 렌더링 시마다 버튼 자동 유지
  if (typeof window.renderStaffWorkPanel === 'function') {
    const origRenderStaff = window.renderStaffWorkPanel;
    window.renderStaffWorkPanel = function () {
      origRenderStaff.apply(this, arguments);
      injectTransferButton();
    };
  }
  document.addEventListener('DOMContentLoaded', injectTransferButton);
})();
// =========================================================
// [신규 기능] 손님용 내 거래 신청 현황 원클릭 조회 모달
// =========================================================
(function initMyOrdersModalModule() {
  // 1. 내 신청 조회 모달창 자동 생성
  function ensureMyOrdersModal() {
    if (document.getElementById('myOrdersModal')) return;
    const modal = document.createElement('div');
    modal.id = 'myOrdersModal';
    modal.className = 'modal-backdrop';
    modal.innerHTML =
      '<div class="modal-box" style="max-width:560px;">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">' +
          '<h3 style="margin:0;">📋 내 거래 신청 현황 조회</h3>' +
          '<button type="button" class="btn btn-gray btn-sm" onclick="closeModal(\'myOrdersModal\')">✕ 닫기</button>' +
        '</div>' +
        '<p class="card-sub" style="margin-bottom:14px;">현재 기기에서 신청한 예약 번호(TR / GRP)의 실시간 진행 상태와 배정 담당자를 바로 확인합니다.</p>' +
        '<div id="myOrdersListContainer" style="max-height:380px; overflow-y:auto;"></div>' +
      '</div>';
    document.body.appendChild(modal);
  }

  // 2. 상단 헤더(장바구니 버튼 앞)에 [📋 내 신청 조회] 버튼 자동 삽입
  function injectMyOrdersButton() {
    const cartBtn = document.querySelector('.cart-nav-btn');
    if (!cartBtn || document.getElementById('headerMyOrdersBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'headerMyOrdersBtn';
    btn.className = 'nav-btn outline';
    btn.textContent = '📋 내 신청 조회';
    btn.onclick = openMyOrdersModal;
    cartBtn.parentElement.insertBefore(btn, cartBtn);
  }

  // 3. 모달 열기 및 내 신청 목록 렌더링
  window.openMyOrdersModal = function () {
    ensureMyOrdersModal();
    const listEl = document.getElementById('myOrdersListContainer');
    if (!listEl) return;

    let myCodes = [];
    try {
      myCodes = JSON.parse(localStorage.getItem('vb_my_order_codes') || '[]');
    } catch (e) {}

    const myOrders = (state.orders || []).filter(o => myCodes.includes(o.order_code));

    if (myOrders.length === 0) {
      listEl.innerHTML =
        '<div style="text-align:center; color:#71717a; padding:32px 12px; background:#18181b; border:1px dashed #3f3f46; border-radius:8px; line-height:1.6;">' +
          '이 기기에서 신청한 거래 내역이 없습니다.<br>' +
          '<span style="font-size:12px;">거래 예약을 신청하시면 이곳에서 실시간 진행 상태를 바로 확인할 수 있습니다.</span>' +
        '</div>';
    } else {
      listEl.innerHTML = myOrders.map(ord => {
        const safeCode = escapeHTML(ord.order_code);
        const item = (state.items || []).find(i => i.shop === ord.shop && i.name === ord.item_name);
        const unit = item ? (ord.type === '구매 신청' ? Number(item.sell_price) : Number(item.buy_price)) : 0;
        const total = Number(ord.total_price) > 0 ? Number(ord.total_price) : (unit * Number(ord.qty || 0));

        const statusBadgeClass =
          ord.status === '거래완료' ? 'badge-done' :
          ord.status === '거래승인' ? 'badge-approved' : 'badge-wait';

        let actionHtml = '';
        if (ord.status === '심사대기' && typeof verifyAndCancelOrder === 'function') {
          actionHtml = '<button type="button" class="btn btn-red btn-sm" onclick="verifyAndCancelOrder(\'' + safeCode + '\'); closeModal(\'myOrdersModal\');">신청 취소</button>';
        } else if (ord.status === '거래승인' && typeof verifyAndRevealHandler === 'function') {
          actionHtml = '<button type="button" class="btn btn-gold btn-sm" onclick="verifyAndRevealHandler(\'' + safeCode + '\')">🔒 담당자 연락처 확인</button>';
        }

        return '<div style="background:#18181b; border:1px solid #3f3f46; border-left:4px solid #c8a252; border-radius:8px; padding:12px 14px; margin-bottom:10px;">' +
          '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">' +
            '<strong style="color:#fbbf24; font-size:13.5px;">' + safeCode + ' · ' + escapeHTML(ord.type) + '</strong>' +
            '<span class="badge ' + statusBadgeClass + '">' + escapeHTML(ord.status) + '</span>' +
          '</div>' +
          '<div style="font-size:14px; color:#ffffff; font-weight:700; margin-bottom:6px;">' +
            escapeHTML(ord.item_name) + ' (' + Number(ord.qty).toLocaleString() + '개) — <span style="color:#34d399;">' + total.toLocaleString() + '원</span>' +
          '</div>' +
          '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; font-size:12px; color:#a1a1aa;">' +
            '<span>배정 담당자: <strong style="color:#e4e4e7;">' + escapeHTML(ord.handler_name || '배정 대기중') + '</strong></span>' +
            actionHtml +
          '</div>' +
        '</div>';
      }).join('');
    }

    document.getElementById('myOrdersModal').classList.add('show');
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectMyOrdersButton);
  } else {
    injectMyOrdersButton();
  }
})();
// =========================================================
// [신규 기능] 단골 품목 즐겨찾기(⭐) 로비(전체 층별안내) 전용 섹션 모듈
// =========================================================
(function initFavoriteItemsModule() {
  const FAV_KEY = 'vb_fav_items_v1';

  function getFavIds() {
    try {
      const arr = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      return Array.isArray(arr) ? arr.map(Number) : [];
    } catch (e) {
      return [];
    }
  }

  function saveFavIds(ids) {
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(ids));
    } catch (e) {}
  }

  window.toggleFavoriteItem = function (itemId) {
    const id = Number(itemId);
    const list = getFavIds();
    const idx = list.indexOf(id);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(id);
    saveFavIds(list);
    if (typeof window.renderPublicItems === 'function') {
      window.renderPublicItems();
    } else {
      renderLobbyFavoritesCard();
    }
  };

  // 1. 전체 층별안내(floorGuideSection) 바로 위에 전용 즐겨찾기 카드 생성 및 렌더링
  function renderLobbyFavoritesCard() {
    const floorGuide = document.getElementById('floorGuideSection');
    if (!floorGuide) return;

    let favCard = document.getElementById('lobbyFavoriteItemsCard');
    if (!favCard) {
      favCard = document.createElement('div');
      favCard.id = 'lobbyFavoriteItemsCard';
      favCard.className = 'card';
      favCard.style.borderLeft = '4px solid #c8a252';
      floorGuide.parentElement.insertBefore(favCard, floorGuide);
    }

    // 층별 안내 로비(ALL)가 아니거나 층별 안내가 숨겨진 상태면 함께 숨김
    const isLobbyVisible = !floorGuide.classList.contains('hidden') && state.currentFloor === 'ALL';
    const favIds = getFavIds();
    const favItems = (state.items || []).filter(it => favIds.includes(Number(it.id)));

    if (!isLobbyVisible || favItems.length === 0) {
      favCard.classList.add('hidden');
      return;
    }

    favCard.classList.remove('hidden');
    const rowsHtml = favItems.map(item => {
      const id = Number(item.id);
      const isSoldOut = Number(item.stock) <= 0;
      const isStopBuying = Boolean(item.stop_buying);
      const isStopSelling = Boolean(item.stop_selling);

      const buyBtn = (isSoldOut || isStopSelling)
        ? '<button type="button" class="btn btn-gray btn-sm" disabled>' + (isStopSelling ? '🔒 판매중단' : '품절') + '</button>'
        : '<button type="button" class="btn btn-green btn-sm" onclick="openOrderModal(' + id + ', \'구매 신청\')">🛒 구매</button>';
      const sellBtn = isStopBuying
        ? '<button type="button" class="btn btn-gray btn-sm" disabled>🚫 매입중단</button>'
        : '<button type="button" class="btn btn-blue btn-sm" onclick="openOrderModal(' + id + ', \'판매 신청\')">📦 판매</button>';

      const cols = [
        '<button type="button" onclick="toggleFavoriteItem(' + id + ')" title="즐겨찾기 해제" style="background:transparent; border:none; font-size:16px; cursor:pointer;">⭐</button>',
        '<span class="badge badge-floor">' + escapeHTML(item.floor) + '</span>',
        '<strong>' + escapeHTML(item.name) + '</strong>',
        '<strong style="color:#60a5fa;">' + Number(item.buy_price).toLocaleString() + '원</strong>',
        '<strong style="color:#34d399;">' + Number(item.sell_price).toLocaleString() + '원</strong>',
        isSoldOut ? '<span style="color:#f87171; font-weight:700;">매진</span>' : '<span style="color:#4ade80; font-weight:700;">' + Number(item.stock).toLocaleString() + '개</span>',
        '<div class="btn-group-inline">' + buyBtn + sellBtn + '<button type="button" class="btn btn-gold btn-sm" onclick="addToCart(' + id + ')">+ 담기</button></div>'
      ];
      return '<' + 'tr>' + cols.map((c, idx) => '<' + 'td' + (idx === 0 ? ' style="text-align:center;"' : '') + '>' + c + '<' + '/td>').join('') + '<' + '/tr>';
    }).join('');

    favCard.innerHTML =
      '<div class="card-header" style="margin-bottom:12px;">' +
        '<div>' +
          '<div class="card-title">⭐ 내 단골 품목 즐겨찾기 <span class="badge badge-shop" style="margin-left:6px;">' + favItems.length + '종 고정됨</span></div>' +
          '<div class="card-sub">각 층에서 ⭐ 별표로 등록한 단골 품목을 층 이동 없이 로비에서 바로 거래할 수 있습니다.</div>' +
        '</div>' +
      '</div>' +
      '<div class="table-wrap">' +
        '<' + 'table>' +
          '<' + 'thead><' + 'tr>' +
            '<th style="width:42px; text-align:center;">해제</th><th>층/구분</th><th>품목명</th><th>매입가(원)</th><th>판매가(원)</th><th>현재 재고</th><th>빠른 거래</th>' +
          '<' + '/tr><' + '/thead>' +
          '<' + 'tbody>' + rowsHtml + '<' + '/tbody>' +
        '<' + '/table>' +
      '</div>';
  }

  // 2. 각 층별 시세표에도 별표(⭐/☆) 토글 버튼 표시 (즐겨찾기 등록/해제용)
  function decorateFloorItemStars() {
    const tbody = document.getElementById('publicItemTableBody');
    if (!tbody) return;

    const theadRow = tbody.closest('table')?.querySelector('thead tr');
    if (theadRow && !theadRow.querySelector('.fav-col-th')) {
      const th = document.createElement('th');
      th.className = 'fav-col-th';
      th.style.cssText = 'width:42px; text-align:center;';
      th.textContent = '⭐';
      theadRow.insertBefore(th, theadRow.firstChild);
    }

    const rows = Array.from(tbody.querySelectorAll('tr'));
    if (rows.length === 1 && rows[0].querySelector('td[colspan]')) {
      const td = rows[0].querySelector('td[colspan]');
      if (td && theadRow) td.setAttribute('colspan', String(theadRow.children.length));
      return;
    }

    const favIds = getFavIds();
    rows.forEach(tr => {
      if (tr.dataset.favDecorated === '1') return;
      tr.dataset.favDecorated = '1';

      const actionBtn = tr.querySelector('button[onclick*="openOrderModal("], button[onclick*="addToCart("]');
      const match = (actionBtn?.getAttribute('onclick') || '').match(/\((\d+)/);
      const itemId = match ? Number(match[1]) : null;
      const isFav = itemId !== null && favIds.includes(itemId);

      const td = document.createElement('td');
      td.style.textAlign = 'center';
      if (itemId !== null) {
        const starBtn = document.createElement('button');
        starBtn.type = 'button';
        starBtn.title = isFav ? '즐겨찾기 해제' : '로비 단골 품목에 고정';
        starBtn.textContent = isFav ? '⭐' : '☆';
        starBtn.style.cssText = 'background:transparent; border:none; font-size:16px; cursor:pointer; padding:2px 4px; color:' + (isFav ? '#fbbf24' : '#71717a') + ';';
        starBtn.onclick = function (e) {
          e.stopPropagation();
          toggleFavoriteItem(itemId);
        };
        td.appendChild(starBtn);
      }
      tr.insertBefore(td, tr.firstChild);
      if (isFav) tr.style.background = 'rgba(200, 162, 82, 0.08)';
    });
  }

  if (typeof window.renderPublicItems === 'function') {
    const origRenderPublicItems = window.renderPublicItems;
    window.renderPublicItems = function () {
      origRenderPublicItems.apply(this, arguments);
      renderLobbyFavoritesCard();
      decorateFloorItemStars();
    };
  }
  document.addEventListener('DOMContentLoaded', () => {
    renderLobbyFavoritesCard();
    decorateFloorItemStars();
  });
})();
// =========================================================
// [신규 기능] 관리자 패널 연동형 접속 안내 팝업 (오늘 하루 보지 않기)
// =========================================================
(function initDynamicWelcomePopupModule() {
  const HIDE_KEY = 'vb_hide_dynamic_popup_v1';
  const DEFAULT_DATA = {
    enabled: true,
    version: '2026-12-19-init',
    title: '📢 반타블랙 스토어 편의 기능 업데이트 안내',
    body:
      '⭐ 단골 품목 즐겨찾기 로비 고정\n' +
      '각 층 시세표에서 품목 왼쪽의 ☆ 별표를 누르면 전체 층별안내 로비 상단에 고정됩니다.\n\n' +
      '📋 내 거래 신청 현황 원클릭 조회\n' +
      '우측 상단 [📋 내 신청 조회] 버튼으로 내 예약 상태와 담당자 연락처를 바로 확인하세요.\n\n' +
      '🛒 장바구니 일괄 신청 & 1세트 단위 선택\n' +
      '여러 품목을 한 번에 담고 1세트 / +5세트 버튼으로 빠르게 수량을 입력할 수 있습니다.'
  };

  function getTodayStr() {
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  }

  // 1. Supabase store_settings에서 팝업 설정 불러오기 & 손님 화면 띄우기
  async function loadAndShowWelcomePopup() {
    let cfg = { ...DEFAULT_DATA };
    try {
      const { data } = await db.from('store_settings').select('value').eq('key', 'welcome_popup_config').maybeSingle();
      if (data && data.value) {
        const parsed = JSON.parse(data.value);
        cfg = { ...cfg, ...parsed };
      }
    } catch (e) {}

    window._currentWelcomePopupCfg = cfg;
    syncPopupEditorFields(cfg);

    if (!cfg.enabled || !cfg.title) return;

    // 오늘 하루 보지 않기 체크 여부 확인 (새로 저장된 버전이면 다시 표시)
    try {
      const hidden = JSON.parse(localStorage.getItem(HIDE_KEY) || 'null');
      if (hidden && hidden.date === getTodayStr() && hidden.version === cfg.version) {
        return;
      }
    } catch (e) {}

    if (document.getElementById('welcomePatchPopupModal')) return;

    const modal = document.createElement('div');
    modal.id = 'welcomePatchPopupModal';
    modal.className = 'modal-backdrop show';
    modal.style.zIndex = '10000';
    modal.innerHTML =
      '<div class="modal-box" style="max-width:500px; border:1px solid #c8a252; box-shadow:0 20px 40px rgba(0,0,0,0.85);">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">' +
          '<span class="badge badge-shop" style="font-size:11.5px;">✨ VANTABLACK STORE NOTICE</span>' +
          '<button type="button" onclick="closeDynamicWelcomePopup()" style="background:transparent; border:none; color:#a1a1aa; font-size:18px; cursor:pointer;">✕</button>' +
        '</div>' +
        '<h3 style="margin-bottom:10px; color:#ffffff; line-height:1.4;">' + escapeHTML(cfg.title) + '</h3>' +
        '<div style="background:#18181b; border:1px solid #27272a; border-left:3px solid #c8a252; border-radius:8px; padding:14px 16px; margin-bottom:16px; font-size:13px; color:#e4e4e7; line-height:1.65; white-space:pre-line; max-height:340px; overflow-y:auto;">' +
          escapeHTML(cfg.body) +
        '</div>' +
        '<div style="display:flex; justify-content:space-between; align-items:center; padding-top:12px; border-top:1px solid #27272a; gap:10px; flex-wrap:wrap;">' +
          '<label style="display:flex; align-items:center; gap:7px; font-size:12.5px; color:#a1a1aa; cursor:pointer; user-select:none;">' +
            '<input type="checkbox" id="patchPopupHideTodayChk" style="width:15px; height:15px; accent-color:#c8a252; cursor:pointer;" />' +
            '오늘 하루 보지 않기' +
          '</label>' +
          '<button type="button" class="btn btn-gold" onclick="closeDynamicWelcomePopup()">확인하고 이용하기</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
  }

  window.closeDynamicWelcomePopup = function () {
    const chk = document.getElementById('patchPopupHideTodayChk');
    const cfg = window._currentWelcomePopupCfg || DEFAULT_DATA;
    if (chk && chk.checked) {
      try {
        localStorage.setItem(HIDE_KEY, JSON.stringify({ date: getTodayStr(), version: cfg.version }));
      } catch (e) {}
    }
    document.getElementById('welcomePatchPopupModal')?.remove();
  };

  // 2. 지배인·매니저 관리 패널 내부에 [접속 안내 팝업 설정] 편집 카드 자동 삽입
  function injectPopupEditorToAdminPanel() {
    const adminSec = document.getElementById('adminSection');
    if (!adminSec || document.getElementById('adminWelcomePopupEditorCard')) return;

    const card = document.createElement('div');
    card.id = 'adminWelcomePopupEditorCard';
    card.className = 'card';
    card.style.cssText = 'margin-top:18px; border-left:4px solid #c8a252;';
    card.innerHTML =
      '<div class="card-header" style="margin-bottom:12px;">' +
        '<div>' +
          '<div class="card-title">📣 홈페이지 접속 안내 팝업 설정 (패치·이벤트 공지)</div>' +
          '<div class="card-sub">저장 즉시 모든 방문자에게 팝업이 노출되며, 새로 저장 시 기존 [오늘 하루 보지 않기]가 초기화됩니다.</div>' +
        '</div>' +
        '<label style="display:flex; align-items:center; gap:6px; font-size:13px; font-weight:700; color:#fbbf24; cursor:pointer;">' +
          '<input type="checkbox" id="admPopupEnabledChk" checked style="width:16px; height:16px; accent-color:#c8a252;" />' +
          '팝업 활성화(ON)' +
        '</label>' +
      '</div>' +
      '<div class="form-group" style="margin-bottom:10px;">' +
        '<label>팝업 제목</label>' +
        '<input type="text" id="admPopupTitleInput" placeholder="예: 📢 반타블랙 스토어 신규 기능 및 시세 안내" />' +
      '</div>' +
      '<div class="form-group" style="margin-bottom:12px;">' +
        '<label>팝업 본문 내용 (줄바꿈 그대로 반영)</label>' +
        '<textarea id="admPopupBodyInput" rows="5" placeholder="손님들께 안내할 업데이트 소식이나 이용 팁을 입력하세요."></textarea>' +
      '</div>' +
      '<div class="btn-group-inline" style="justify-content:flex-end;">' +
        '<button type="button" class="btn btn-dark btn-sm" onclick="previewWelcomePopupAdmin()">👁 미리보기</button>' +
        '<button type="button" class="btn btn-gold" onclick="saveWelcomePopupConfig()">💾 팝업 내용 저장 및 배포</button>' +
      '</div>';

    adminSec.appendChild(card);
    if (window._currentWelcomePopupCfg) syncPopupEditorFields(window._currentWelcomePopupCfg);
  }

  function syncPopupEditorFields(cfg) {
    const enEl = document.getElementById('admPopupEnabledChk');
    const tiEl = document.getElementById('admPopupTitleInput');
    const boEl = document.getElementById('admPopupBodyInput');
    if (enEl) enEl.checked = Boolean(cfg.enabled);
    if (tiEl && !tiEl.dataset.dirty) tiEl.value = cfg.title || '';
    if (boEl && !boEl.dataset.dirty) boEl.value = cfg.body || '';
  }

  window.previewWelcomePopupAdmin = function () {
    const title = document.getElementById('admPopupTitleInput')?.value.trim() || DEFAULT_DATA.title;
    const body = document.getElementById('admPopupBodyInput')?.value.trim() || DEFAULT_DATA.body;
    window._currentWelcomePopupCfg = { enabled: true, version: 'preview-' + Date.now(), title, body };
    try { localStorage.removeItem(HIDE_KEY); } catch (e) {}
    loadAndShowWelcomePopup();
  };

  window.saveWelcomePopupConfig = async function () {
    const isMgr = Boolean(state.adminCodeToken) || Boolean(
      state.currentStaff?.role && (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
    );
    const authCode = state.adminCodeToken || (isMgr ? (state.staffCodeToken || '') : '');
    if (!authCode) {
      alert('총괄 관리자 또는 지배인·매니저 권한이 필요합니다.');
      return;
    }

    const enabled = Boolean(document.getElementById('admPopupEnabledChk')?.checked);
    const title = document.getElementById('admPopupTitleInput')?.value.trim() || '';
    const body = document.getElementById('admPopupBodyInput')?.value.trim() || '';
    if (enabled && (!title || !body)) {
      alert('팝업 제목과 본문 내용을 입력해 주세요.');
      return;
    }

    const newCfg = {
      enabled,
      version: 'v-' + Date.now(),
      title,
      body
    };

    const { error } = await db.rpc('save_store_setting_secure', {
      p_admin_code: authCode,
      p_key: 'welcome_popup_config',
      p_value: JSON.stringify(newCfg)
    });

    if (error) {
      alert('팝업 설정 저장 실패: ' + error.message);
      return;
    }

    window._currentWelcomePopupCfg = newCfg;
    if (typeof showToastAlert === 'function') {
      showToastAlert('📣 접속 안내 팝업 저장 완료', enabled ? '새 팝업 공지가 전 손님 화면에 즉시 적용되었습니다.' : '접속 안내 팝업이 비활성화(OFF)되었습니다.');
    } else {
      alert('팝업 설정이 저장되었습니다.');
    }
  };

  if (typeof window.renderAdminPanel === 'function') {
    const origRenderAdmin = window.renderAdminPanel;
    window.renderAdminPanel = function () {
      origRenderAdmin.apply(this, arguments);
      injectPopupEditorToAdminPanel();
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      injectPopupEditorToAdminPanel();
      setTimeout(loadAndShowWelcomePopup, 400);
    });
  } else {
    injectPopupEditorToAdminPanel();
    setTimeout(loadAndShowWelcomePopup, 400);
  }
})();
  // [전체 시세 관리] 수동 목표 마진율(%) + 현재 재고·최근 거래량(수급) 종합 판단
  window.calculateCustomMarginPrices = function () {
    const marginInput = document.getElementById('customTargetMarginInput');
    const feeInput = document.getElementById('customCompanyFeeInput');
    const targetMargin = Math.max(0, parseFloat(marginInput?.value) || 0);
    const companyFee = Math.max(0, parseFloat(feeInput?.value) || 0);
    saveCustomMarginConfig(targetMargin, companyFee);

    if ((targetMargin + companyFee) >= 95) {
      alert('목표 마진율과 공금 비율의 합계는 95% 미만이어야 합니다.');
      return;
    }

    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recentOrders = (state.orders || []).filter(o =>
      o.status === '거래완료' && o.created_at && new Date(o.created_at).getTime() >= sevenDaysAgo
    );

    const nextMap = {};
    let count = 0;

    (state.items || []).forEach(item => {
      const idStr = String(item.id);
      const curBuy = Number(item.buy_price) || 0;
      const curSell = Number(item.sell_price) || 0;
      const setSize = Math.max(1, getItemSetSize(item.name, item.floor));
      const targetSlots = Math.max(1, Number(item.target_slots) || 20);
      const usedSlots = Number(((Number(item.stock) || 0) / setSize).toFixed(1));
      const fillRatio = usedSlots / targetSlots;

      if (item.price_locked) {
        nextMap[idStr] = { fixed: true, checked: false, usedSlots, targetSlots };
        return;
      }

      // 1) 최근 7일 거래현황(판매 수요 vs 매입 공급) 집계
      const itemOrders = recentOrders.filter(o => String(o.item_name || '').trim() === String(item.name || '').trim());
      const soldQty = itemOrders.filter(o => o.type === '구매 신청').reduce((s, o) => s + (Number(o.qty) || 0), 0);
      const boughtQty = itemOrders.filter(o => o.type === '판매 신청' || o.type === '납품 신청').reduce((s, o) => s + (Number(o.qty) || 0), 0);

      // 2) 재고 점유율 + 최근 거래 흐름에 따른 수급 보정치(%) 산출
      let dynamicAdj = 0;
      let statusLabel = '적정 수급 (목표 ' + targetMargin + '%)';
      let suggestStopBuy = false;

      if (fillRatio >= 1.4) {
        dynamicAdj = 4; // 재고 과잉 -> 마진 +4% 추가 확보 (매입가 인하)
        suggestStopBuy = true;
        statusLabel = '🛑 재고과잉 (+4% 방어 · 매입중단 권장)';
      } else if (fillRatio >= 1.1) {
        dynamicAdj = 2;
        statusLabel = '📦 재고여유 (+2% 마진 상향)';
      } else if (fillRatio < 0.3 || soldQty > boughtQty * 1.5) {
        dynamicAdj = -1.5; // 재고 부족 또는 판매 급증 -> 마진 1.5% 양보해 매입가 우대
        statusLabel = '🔥 수요급증/부족 (-1.5% 매입우대)';
      }

      const effectiveMargin = Math.max(0, targetMargin + dynamicAdj);
      const totalDeduction = Math.min(0.92, (effectiveMargin + companyFee) / 100);

      const recSell = curSell > 0 ? curSell : Math.round((curBuy / (1 - totalDeduction)) / 100) * 100;
      const recBuy = Math.max(100, Math.floor((recSell * (1 - totalDeduction)) / 100) * 100);
      const actualNetPct = recSell > 0
        ? (((recSell - recBuy - Math.floor(recSell * (companyFee / 100))) / recSell) * 100).toFixed(1)
        : '0.0';

      nextMap[idStr] = {
        fixed: false,
        checked: true,
        buy: recBuy,
        sell: recSell,
        stopBuying: suggestStopBuy,
        marginRate: actualNetPct,
        usedSlots,
        targetSlots,
        statusLabel
      };
      count++;
    });

    recommendedPricesMap = nextMap;
    renderAdminPanel();
    if (typeof showToastAlert === 'function') {
      showToastAlert(
        '수급 연동 마진 계산 완료',
        '공금 <strong>' + companyFee + '%</strong> · 기준 순마진 <strong>' + targetMargin + '%</strong>에 재고/7일 거래량을 반영해 ' + count + '개 품목이 산출되었습니다.'
      );
    }
  };
// =========================================================
// [신규 기능 - 파트 2/3] 수동 마진 상단 바 UI & 도매 역제안 시뮬레이터 모달
// =========================================================
(function initCustomMarginPart2() {
  function injectCustomMarginControls() {
    const calcBtn = document.getElementById('btnCalcRecommendedPrices');
    if (!calcBtn || document.getElementById('customMarginControlWrap')) return;

    const cfg = getCustomMarginConfig();
    const wrap = document.createElement('div');
    wrap.id = 'customMarginControlWrap';
    wrap.style.cssText = 'display:inline-flex; align-items:center; gap:6px; background:#09090b; border:1px solid #3f3f46; border-radius:6px; padding:3px 8px; flex-wrap:wrap;';
    wrap.innerHTML = [
      '<span style="font-size:11.5px; color:#a1a1aa; font-weight:700;">공금</span>',
      '<input type="number" id="customCompanyFeeInput" min="0" max="50" step="0.5" value="' + cfg.companyFee + '" style="width:52px; padding:3px 5px; font-size:12px; text-align:center;" />',
      '<span style="font-size:11.5px; color:#a1a1aa;">% · 목표순마진</span>',
      '<input type="number" id="customTargetMarginInput" min="0" max="80" step="0.5" value="' + cfg.targetMargin + '" style="width:54px; padding:3px 5px; font-size:12px; text-align:center; color:#fbbf24; font-weight:800;" />',
      '<span style="font-size:11.5px; color:#a1a1aa;">%</span>',
      '<button type="button" class="btn btn-blue btn-sm" style="padding:4px 8px; font-size:11.5px;" onclick="calculateCustomMarginPrices()">🧮 수동 마진 계산</button>'
    ].join('');

    calcBtn.parentNode.insertBefore(wrap, calcBtn);
  }

  window.ensureWholesaleCounterModal = function () {
    if (document.getElementById('wholesaleCounterModal')) return;
    const modal = document.createElement('div');
    modal.id = 'wholesaleCounterModal';
    modal.className = 'modal-backdrop';
    modal.style.zIndex = '10001';

    modal.innerHTML = [
      '<div class="modal-box" style="max-width:500px; border:1px solid #c8a252;">',
        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">',
          '<h3 style="margin:0;">💬 도매 단가 역제안 &amp; 실시간 마진 시뮬레이터</h3>',
          '<button type="button" class="btn btn-gray btn-sm" onclick="closeModal(\'wholesaleCounterModal\')">✕</button>',
        '</div>',
        '<div id="wsCounterOrderSummary" style="background:#18181b; border:1px solid #27272a; border-radius:8px; padding:10px 12px; margin-bottom:12px; font-size:12.5px; color:#d4d4d8; line-height:1.55;"></div>',
        '<div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">',
          '<div class="form-group" style="margin:0;">',
            '<label>역제안 매입 단가 (원/개)</label>',
            '<input type="number" id="wsCounterPriceInput" min="1" oninput="updateWholesaleCounterSim()" />',
          '</div>',
          '<div class="form-group" style="margin:0;">',
            '<label>조정 수량 (개)</label>',
            '<input type="number" id="wsCounterQtyInput" min="1" oninput="updateWholesaleCounterSim()" />',
          '</div>',
        '</div>',
        '<div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">',
          '<button type="button" class="btn btn-dark btn-sm" onclick="applyTargetMarginToCounter(5)">순마진 5% 단가</button>',
          '<button type="button" class="btn btn-dark btn-sm" onclick="applyTargetMarginToCounter(8)">순마진 8% 단가</button>',
          '<button type="button" class="btn btn-dark btn-sm" onclick="applyTargetMarginToCounter(10)">순마진 10% 단가</button>',
          '<button type="button" class="btn btn-gold btn-sm" onclick="applyTargetMarginToCounter(null)">설정 목표마진 적용</button>',
        '</div>',
        '<div id="wsCounterSimResultBox" style="background:#09090b; border:1px solid #3f3f46; border-left:4px solid #34d399; border-radius:8px; padding:12px; margin-bottom:12px; font-size:13px; line-height:1.6;"></div>',
        '<div class="form-group" style="margin-bottom:14px;">',
          '<label>도매상에게 전달할 역제안 메모</label>',
          '<input type="text" id="wsCounterMemoInput" value="스토어 정산 마진 기준 역제안 단가입니다." />',
        '</div>',
        '<div style="display:flex; justify-content:flex-end; gap:8px;">',
          '<button type="button" class="btn btn-gray" onclick="closeModal(\'wholesaleCounterModal\')">취소</button>',
          '<button type="button" class="btn btn-gold" onclick="submitWholesaleCounterModal(this)">📨 역제안 전송</button>',
        '</div>',
      '</div>'
    ].join('');

    document.body.appendChild(modal);
  };

  if (typeof window.renderAdminPanel === 'function') {
    const origRenderAdmin = window.renderAdminPanel;
    window.renderAdminPanel = function () {
      origRenderAdmin.apply(this, arguments);
      injectCustomMarginControls();
    };
  }
})();
// =========================================================
// [신규 기능 - 파트 3/3] 도매 역제안 실시간 계산 & 서버 전송 연결
// =========================================================
(function initCustomMarginPart3() {
  window.openWholesaleCounterModal = function (orderCode) {
    const ord = (state.wholesaleOrders || []).find(o => o.order_code === orderCode);
    if (!ord) return;
    ensureWholesaleCounterModal();

    const item = (state.items || []).find(i => Number(i.id) === Number(ord.item_id)) ||
                 (state.items || []).find(i => i.name === ord.item_name);
    const sellPrice = Number(item?.sell_price) || 0;
    const cfg = getCustomMarginConfig();
    const curSim = calcMarginSimulation(item, Number(ord.unit_price), Number(ord.qty));

    window._activeWsCounterOrder = { ord, item };

    const netColor = curSim.netPerUnit >= 0 ? '#60a5fa' : '#f87171';
    const netSign = curSim.netTotal >= 0 ? '+' : '';
    document.getElementById('wsCounterOrderSummary').innerHTML = [
      '<div>품목: <strong style="color:#ffffff;">' + escapeHTML(ord.item_name) + '</strong> · 매장 현재 판매가: <strong style="color:#34d399;">' + sellPrice.toLocaleString() + '원</strong></div>',
      '<div>도매상 제안가: <strong style="color:#fbbf24;">' + Number(ord.unit_price).toLocaleString() + '원</strong> (' + Number(ord.qty).toLocaleString() + '개) ',
      '→ 공금(' + cfg.companyFee + '%) 제외 실질 순마진: <strong style="color:' + netColor + ';">' + curSim.netPct + '% (' + netSign + curSim.netTotal.toLocaleString() + '원)</strong></div>'
    ].join('');

    document.getElementById('wsCounterPriceInput').value = Number(ord.unit_price);
    document.getElementById('wsCounterQtyInput').value = Number(ord.qty);
    document.getElementById('wsCounterMemoInput').value = '스토어 정산 마진 기준 역제안 단가입니다.';
    updateWholesaleCounterSim();
    document.getElementById('wholesaleCounterModal').classList.add('show');
  };

  window.applyTargetMarginToCounter = function (customPct) {
    const ctx = window._activeWsCounterOrder;
    if (!ctx || !ctx.item) return;
    const cfg = getCustomMarginConfig();
    const targetPct = customPct !== null ? Number(customPct) : cfg.targetMargin;
    const sellPrice = Number(ctx.item.sell_price) || 0;
    if (sellPrice <= 0) return;

    const recPrice = Math.max(100, Math.floor((sellPrice * (1 - (targetPct + cfg.companyFee) / 100)) / 100) * 100);
    document.getElementById('wsCounterPriceInput').value = recPrice;
    updateWholesaleCounterSim();
  };

  window.updateWholesaleCounterSim = function () {
    const ctx = window._activeWsCounterOrder;
    const box = document.getElementById('wsCounterSimResultBox');
    if (!ctx || !box) return;

    const offerPrice = Math.max(1, parseInt(document.getElementById('wsCounterPriceInput')?.value, 10) || 0);
    const qty = Math.max(1, parseInt(document.getElementById('wsCounterQtyInput')?.value, 10) || 1);
    const cfg = getCustomMarginConfig();
    const sim = calcMarginSimulation(ctx.item, offerPrice, qty);
    const totalPay = offerPrice * qty;

    const statusColor = sim.netPerUnit < 0 ? '#f87171' : (Number(sim.netPct) >= cfg.targetMargin ? '#34d399' : '#fbbf24');
    const netSign = sim.netTotal >= 0 ? '+' : '';
    box.style.borderLeftColor = statusColor;
    box.innerHTML = [
      '<div style="display:flex; justify-content:space-between;"><span>도매상 지급 총액 (' + qty.toLocaleString() + '개):</span><strong style="color:#ffffff;">' + totalPay.toLocaleString() + '원</strong></div>',
      '<div style="display:flex; justify-content:space-between; color:#a1a1aa;"><span>단순 판매 차익 (공금 차감 전):</span><span>' + sim.grossPct + '%</span></div>',
      '<div style="display:flex; justify-content:space-between; color:#a1a1aa;"><span>회사 공금 (' + cfg.companyFee + '%) 차감액:</span><span>-' + (sim.feePerUnit * qty).toLocaleString() + '원 (개당 ' + sim.feePerUnit.toLocaleString() + '원)</span></div>',
      '<div style="display:flex; justify-content:space-between; margin-top:6px; padding-top:6px; border-top:1px dashed #27272a; font-size:14px;">',
        '<strong style="color:#e4e4e7;">우리 스토어 최종 순마진:</strong>',
        '<strong style="color:' + statusColor + ';">' + sim.netPct + '% (' + netSign + sim.netTotal.toLocaleString() + '원)</strong>',
      '</div>'
    ].join('');
  };

  window.submitWholesaleCounterModal = async function (btn) {
    const ctx = window._activeWsCounterOrder;
    if (!ctx) return;
    const newPrice = parseInt(document.getElementById('wsCounterPriceInput')?.value, 10);
    const newQty = parseInt(document.getElementById('wsCounterQtyInput')?.value, 10) || Number(ctx.ord.qty);
    const memo = (document.getElementById('wsCounterMemoInput')?.value || '').trim();
    if (!newPrice || newPrice <= 0) { alert('역제안 단가를 입력해 주세요.'); return; }

    await withLock(btn, async () => {
      const { error } = await db.rpc('manage_wholesale_order_secure', {
        p_admin_code: getHrAuthToken(),
        p_staff_code: state.staffCodeToken || '',
        p_action: 'COUNTER_OFFER',
        p_order_code: ctx.ord.order_code,
        p_new_unit_price: newPrice,
        p_new_qty: newQty,
        p_memo: memo
      });
      if (error) throw error;
      closeModal('wholesaleCounterModal');
      await fetchSurfaceData();
      if (typeof showToastAlert === 'function') {
        showToastAlert('역제안 전송 완료', '도매상에게 수정 단가(' + newPrice.toLocaleString() + '원)가 전달되었습니다.');
      }
    });
  };

  if (typeof window.adminRespondNegotiation === 'function') {
    const origAdminRespond = window.adminRespondNegotiation;
    window.adminRespondNegotiation = async function (orderCode, actionType) {
      if (actionType === 'COUNTER') {
        openWholesaleCounterModal(orderCode);
        return;
      }
      return origAdminRespond.apply(this, arguments);
    };
  }
})();
// =========================================================
// [보강] 수동 마진 계산 시에도 추천 시세와 동일한 수급 상태(과잉/부족/적정) 표시
// =========================================================
window.calculateCustomMarginPrices = function () {
  const marginInput = document.getElementById('customTargetMarginInput');
  const feeInput = document.getElementById('customCompanyFeeInput');
  const targetMargin = Math.max(0, parseFloat(marginInput?.value) || 0);
  const companyFee = Math.max(0, parseFloat(feeInput?.value) || 0);
  if (typeof saveCustomMarginConfig === 'function') {
    saveCustomMarginConfig(targetMargin, companyFee);
  }

  if ((targetMargin + companyFee) >= 95) {
    alert('목표 마진율과 공금 비율의 합계는 95% 미만이어야 합니다.');
    return;
  }

  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recentOrders = (state.orders || []).filter(o =>
    o.status === '거래완료' && o.created_at && new Date(o.created_at).getTime() >= sevenDaysAgo
  );

  const nextMap = {};
  let count = 0;

  (state.items || []).forEach(item => {
    const idStr = String(item.id);
    const curBuy = Number(item.buy_price) || 0;
    const curSell = Number(item.sell_price) || 0;
    const stock = Number(item.stock) || 0;
    const setSize = Math.max(1, getItemSetSize(item.name, item.floor));
    const targetSlots = Math.max(1, Number(item.target_slots) || 20);
    const usedSlots = Number((stock / setSize).toFixed(1));
    const fillRatio = usedSlots / targetSlots;

    if (item.price_locked) {
      nextMap[idStr] = { fixed: true, checked: false, usedSlots, targetSlots };
      return;
    }

    const itemOrders = recentOrders.filter(o => String(o.item_name || '').trim() === String(item.name || '').trim());
    const soldQty = itemOrders.filter(o => o.type === '구매 신청').reduce((s, o) => s + (Number(o.qty) || 0), 0);
    const boughtQty = itemOrders.filter(o => o.type === '판매 신청' || o.type === '납품 신청').reduce((s, o) => s + (Number(o.qty) || 0), 0);

    let priceMult = 1.0;
    let marginAdj = 0;
    let statusLabel = '적정 (' + Math.round(usedSlots) + '/' + targetSlots + '칸)';
    let suggestStopBuy = false;

    if (stock <= 0) {
      priceMult = 1.08;
      marginAdj = -1;
      statusLabel = '🔥 품절우대 (+상향)';
    } else if (fillRatio >= 1.5) {
      priceMult = 0.92;
      marginAdj = 3;
      suggestStopBuy = true;
      statusLabel = '🛑 재고과잉 (' + Math.round(usedSlots) + '/' + targetSlots + '칸)';
    } else if (fillRatio < 0.4 || soldQty > boughtQty * 1.5) {
      priceMult = 1.04;
      marginAdj = -1;
      statusLabel = '▲ 부족 (' + Math.round(usedSlots) + '/' + targetSlots + '칸)';
    }

    const effectiveMargin = Math.max(0, targetMargin + marginAdj);
    const totalDeduction = Math.min(0.92, (effectiveMargin + companyFee) / 100);

    const recSell = curSell > 0
      ? Math.round((curSell * priceMult) / 100) * 100
      : Math.round((curBuy / (1 - totalDeduction)) / 100) * 100;
    const recBuy = Math.max(100, Math.floor((recSell * (1 - totalDeduction)) / 100) * 100);
    const actualNetPct = recSell > 0
      ? (((recSell - recBuy - Math.floor(recSell * (companyFee / 100))) / recSell) * 100).toFixed(1)
      : '0.0';

    nextMap[idStr] = {
      fixed: false,
      checked: true,
      buy: recBuy,
      sell: recSell,
      stopBuying: suggestStopBuy,
      marginRate: actualNetPct,
      usedSlots,
      targetSlots,
      statusLabel
    };
    count++;
  });

  recommendedPricesMap = nextMap;
  renderAdminPanel();
  if (typeof showToastAlert === 'function') {
    showToastAlert(
      '수동 마진 + 수급 분석 완료',
      '공금 <strong>' + companyFee + '%</strong> · 목표순마진 <strong>' + targetMargin + '%</strong> 기준으로 ' + count + '개 품목이 산출되었습니다.'
    );
  }
};
// =========================================================
// [복구] getCustomMarginConfig & saveCustomMarginConfig 정의 보강
// =========================================================
window.getCustomMarginConfig = function () {
  try {
    const saved = JSON.parse(localStorage.getItem('vb_custom_margin_cfg_v1') || 'null');
    return {
      targetMargin: saved && Number.isFinite(Number(saved.targetMargin)) ? Number(saved.targetMargin) : 5,
      companyFee: saved && Number.isFinite(Number(saved.companyFee)) ? Number(saved.companyFee) : 10
    };
  } catch (e) {
    return { targetMargin: 5, companyFee: 10 };
  }
};

window.saveCustomMarginConfig = function (targetMargin, companyFee) {
  try {
    localStorage.setItem('vb_custom_margin_cfg_v1', JSON.stringify({
      targetMargin: Math.max(0, Number(targetMargin) || 0),
      companyFee: Math.max(0, Number(companyFee) || 0)
    }));
  } catch (e) {}
};
// =========================================================
// [신규 기능 - 1/3] 직원 간 내부 매입·정산 및 품목별 내부 전용 단가 관리
// =========================================================
state.internalTrades = [];

async function fetchInternalTrades() {
  if (!state.currentStaff && !state.adminCodeToken) {
    state.internalTrades = [];
    return;
  }
  const { data, error } = await db
    .from('staff_internal_trades')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (!error && data) {
    state.internalTrades = data;
  }
}

function getDefaultInternalUnitPrice(item) {
  if (!item) return 0;
  const internalP = Number(item.internal_price) || 0;
  return internalP > 0 ? internalP : (Number(item.buy_price) || 0);
}

function injectAdminInternalPriceColumn() {
  const tableEl = document.getElementById('adminItemTableBody')?.closest('table');
  const theadRow = tableEl?.querySelector('thead tr');
  const tbody = document.getElementById('adminItemTableBody');
  if (!theadRow || !tbody) return;

  if (!theadRow.querySelector('.internal-price-th')) {
    const th = document.createElement('th');
    th.className = 'internal-price-th';
    th.innerHTML = '직원 내부단가(원)<' + 'div style="font-size:10px; font-weight:400; color:#a1a1aa;">0원=매입가 적용<' + '/div>';
    const refTh = theadRow.children[7] || theadRow.lastElementChild;
    theadRow.insertBefore(th, refTh);
  }

  Array.from(tbody.querySelectorAll('tr')).forEach(tr => {
    if (tr.querySelector('.internal-price-td')) return;
    const tds = tr.querySelectorAll('td');
    if (tds.length < 9) return;

    const itemName = (tds[3].querySelector('strong')?.textContent || '').trim();
    const item = (state.items || []).find(i => String(i.name || '').trim() === itemName);
    if (!item) return;

    const id = Number(item.id);
    const curInternal = Number(item.internal_price) || 0;

    const td = document.createElement('td');
    td.className = 'internal-price-td';
    td.innerHTML =
      '<' + 'input type="number" class="inline-input" min="0" value="' + curInternal + '" ' +
      'style="border-color:' + (curInternal > 0 ? '#c8a252' : '#3f3f46') + ';" ' +
      'onchange="editItemField(' + id + ', \'internal_price\', this.value)" />' +
      '<' + 'div style="font-size:10.5px; color:' + (curInternal > 0 ? '#fbbf24' : '#71717a') + '; margin-top:2px;">' +
      (curInternal > 0 ? '전용단가 적용중' : '기본 매입가(' + Number(item.buy_price).toLocaleString() + '원)') +
      '<' + '/div>';

    const refTd = tds[7] || tr.lastElementChild;
    tr.insertBefore(td, refTd);
  });
}

function ensureInternalTradeTabUI() {
  const craftBtn = document.getElementById('staffTabCraftBtn');
  const settlementBtn = document.getElementById('staffTabSettlementBtn');
  const anchorBtn = craftBtn || settlementBtn;
  const anchorContent = document.getElementById('staffCraftTabContent') || document.getElementById('staffSettlementTabContent');
  if (!anchorBtn || !anchorContent) return;

  if (!document.getElementById('staffTabInternalBtn')) {
    const btn = document.createElement('button');
    btn.id = 'staffTabInternalBtn';
    btn.type = 'button';
    btn.className = 'btn btn-gray btn-sm';
    btn.textContent = '🤝 직원 간 내부 매입·정산';
    btn.onclick = () => switchStaffTerminalTab('internal');
    anchorBtn.parentNode.insertBefore(btn, anchorBtn.nextSibling);
  }

  if (!document.getElementById('staffInternalTabContent')) {
    const div = document.createElement('div');
    div.id = 'staffInternalTabContent';
    div.className = 'hidden';
    anchorContent.parentNode.insertBefore(div, anchorContent.nextSibling);
  }
}
// =========================================================
// [신규 기능 - 2/3] 단가 계산, 내부 매입 등록, 정산 완료 처리
// =========================================================
function onInternalTradeItemChange() {
  const sel = document.getElementById('internalTradeItemSelect');
  const priceInput = document.getElementById('internalTradeUnitPrice');
  const hintEl = document.getElementById('internalTradePriceSourceHint');
  if (!sel || !priceInput || sel.selectedIndex < 0) return;

  const itemId = Number(sel.value);
  const item = (state.items || []).find(i => Number(i.id) === itemId);
  if (!item) return;

  const defaultPrice = getDefaultInternalUnitPrice(item);
  priceInput.value = defaultPrice;

  if (hintEl) {
    const isDedicated = (Number(item.internal_price) || 0) > 0;
    hintEl.innerHTML = isDedicated
      ? '<' + 'span style="color:#fbbf24;">★ 관리자 지정 [직원 내부 전용 단가] 자동 적용됨 (수정 가능)<' + '/span>'
      : '<' + 'span style="color:#60a5fa;">ℹ️ 내부 전용 단가 미지정 품목 → [매장 일반 매입가] 자동 적용됨 (수정 가능)<' + '/span>';
  }
  updateInternalTradePreview();
}

function updateInternalTradePreview() {
  const qty = Math.max(1, parseInt(document.getElementById('internalTradeQty')?.value, 10) || 1);
  const price = Math.max(0, parseInt(document.getElementById('internalTradeUnitPrice')?.value, 10) || 0);
  const totalEl = document.getElementById('internalTradeTotalPreview');
  if (totalEl) {
    totalEl.textContent = (qty * price).toLocaleString() + '원';
  }
}

async function submitStaffInternalTrade(btn) {
  if (!state.currentStaff || !state.staffCodeToken) return;
  const mode = document.getElementById('internalTradeModeSelect')?.value || 'BUY_FROM_PEER';
  const peerName = document.getElementById('internalTradePeerSelect')?.value || '';
  const itemId = Number(document.getElementById('internalTradeItemSelect')?.value);
  const qty = Math.max(1, parseInt(document.getElementById('internalTradeQty')?.value, 10) || 1);
  const unitPrice = Math.max(0, parseInt(document.getElementById('internalTradeUnitPrice')?.value, 10) || 0);
  const memo = (document.getElementById('internalTradeMemo')?.value || '').trim();

  if (!peerName) {
    alert('거래할 동료 직원을 선택해 주세요.');
    return;
  }

  const myName = state.currentStaff.name.trim();
  const sellerName = mode === 'BUY_FROM_PEER' ? peerName : myName;
  const buyerName = mode === 'BUY_FROM_PEER' ? myName : peerName;
  const item = (state.items || []).find(i => Number(i.id) === itemId);
  if (!item) return;

  const sellerStock = (state.staffStocks || []).find(
    s => String(s.staff_name || '').trim() === sellerName && Number(s.item_id) === itemId
  );
  const haveQty = sellerStock ? Number(sellerStock.qty) || 0 : 0;
  if (haveQty < qty) {
    alert('[' + sellerName + '] 님의 개인 보유 재고(' + haveQty + '개)가 부족하여 ' + qty + '개를 거래할 수 없습니다.');
    return;
  }

  await withLock(btn, async () => {
    const { error } = await db.rpc('record_staff_internal_trade_secure', {
      p_staff_code: state.staffCodeToken,
      p_seller_name: sellerName,
      p_buyer_name: buyerName,
      p_item_id: itemId,
      p_item_name: item.name,
      p_qty: qty,
      p_unit_price: unitPrice,
      p_memo: memo
    });
    if (error) throw error;

    await fetchSurfaceData();
    showReceipt(
      '직원 간 내부 매입·인계 등록 완료',
      '물량 이동: <' + 'strong>' + escapeHTML(sellerName) + ' → ' + escapeHTML(buyerName) + '<' + '/strong><' + 'br>' +
      '품목/수량: <' + 'strong>' + escapeHTML(item.name) + ' (' + qty.toLocaleString() + '개)<' + '/strong><' + 'br>' +
      '내부 정산 대금: <' + 'strong style="color:#fbbf24;">' + (qty * unitPrice).toLocaleString() + '원<' + '/strong> (개당 ' + unitPrice.toLocaleString() + '원)'
    );
  });
}

async function settleInternalTradePair(peerName) {
  if (!confirm('[' + peerName + '] 님과의 미정산 내부 거래 내역을 모두 정산 완료(송금 완료) 처리하시겠습니까?')) return;
  const { error } = await db.rpc('manage_staff_internal_trade_secure', {
    p_staff_code: state.staffCodeToken || '',
    p_admin_code: state.adminCodeToken || '',
    p_action: 'SETTLE_PAIR',
    p_peer_name: peerName
  });
  if (error) { alert('정산 처리 실패: ' + error.message); return; }
  await fetchSurfaceData();
  showToastAlert('내부 정산 완료', '[' + escapeHTML(peerName) + '] 님과의 거래가 정산 완료 처리되었습니다.');
}

async function settleSingleInternalTrade(tradeId) {
  const { error } = await db.rpc('manage_staff_internal_trade_secure', {
    p_staff_code: state.staffCodeToken || '',
    p_admin_code: state.adminCodeToken || '',
    p_action: 'SETTLE_ONE',
    p_trade_id: Number(tradeId)
  });
  if (error) { alert('정산 처리 실패: ' + error.message); return; }
  await fetchSurfaceData();
}

async function deleteInternalTrade(tradeId) {
  if (!confirm('이 내부 거래 기록을 삭제하시겠습니까? (이미 이동된 개인 재고는 되돌려지지 않습니다.)')) return;
  const { error } = await db.rpc('manage_staff_internal_trade_secure', {
    p_staff_code: state.staffCodeToken || '',
    p_admin_code: state.adminCodeToken || '',
    p_action: 'DELETE',
    p_trade_id: Number(tradeId)
  });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchSurfaceData();
}
// =========================================================
// [신규 기능 - 3-1] 내부 거래·상계 정산 데이터 집계
// =========================================================
function renderStaffInternalTradeTab() {
  const container = document.getElementById('staffInternalTabContent');
  if (!container || !state.currentStaff) return;

  const myName = state.currentStaff.name.trim();
  const colleagues = (state.managers || []).filter(m => String(m.name || '').trim() !== myName);

  const peerOptions = colleagues.length > 0
    ? colleagues.map(m => '<' + 'option value="' + escapeHTML(m.name.trim()) + '">[' + escapeHTML(m.role) + '] ' + escapeHTML(m.name) + '<' + '/option>').join('')
    : '<' + 'option value="">등록된 다른 직원이 없습니다<' + '/option>';

  const itemOptions = (state.items || []).map(it => {
    const defPrice = getDefaultInternalUnitPrice(it);
    const tag = (Number(it.internal_price) || 0) > 0 ? '★전용단가' : '일반매입가';
    return '<' + 'option value="' + Number(it.id) + '">' + escapeHTML(it.name) + ' (' + tag + ' ' + defPrice.toLocaleString() + '원)<' + '/option>';
  }).join('');

  const myUnsettled = (state.internalTrades || []).filter(t =>
    !t.is_settled && (t.seller_name === myName || t.buyer_name === myName)
  );

  const pairMap = {};
  let totalToReceive = 0;
  let totalToPay = 0;

  myUnsettled.forEach(t => {
    const amt = Number(t.total_price) || 0;
    if (t.seller_name === myName) {
      const peer = t.buyer_name;
      if (!pairMap[peer]) pairMap[peer] = { receive: 0, pay: 0, count: 0 };
      pairMap[peer].receive += amt;
      pairMap[peer].count++;
      totalToReceive += amt;
    } else {
      const peer = t.seller_name;
      if (!pairMap[peer]) pairMap[peer] = { receive: 0, pay: 0, count: 0 };
      pairMap[peer].pay += amt;
      pairMap[peer].count++;
      totalToPay += amt;
    }
  });

  const netCardsHtml = Object.keys(pairMap).length === 0
    ? '<' + 'div style="color:#64748b; font-size:13px; padding:10px 0;">현재 정산 대기 중인 동료 간 내부 거래 내역이 없습니다.<' + '/div>'
    : Object.entries(pairMap).map(([peer, info]) => {
        const diff = info.receive - info.pay;
        const badgeHtml = diff > 0
          ? '<' + 'span style="color:#34d399; font-weight:800;">💵 ' + escapeHTML(peer) + ' 님에게 받을 금액: +' + diff.toLocaleString() + '원<' + '/span>'
          : diff < 0
            ? '<' + 'span style="color:#f87171; font-weight:800;">💸 ' + escapeHTML(peer) + ' 님께 보낼 금액: ' + Math.abs(diff).toLocaleString() + '원<' + '/span>'
            : '<' + 'span style="color:#fbbf24; font-weight:800;">⚖️ 상호 상계 완료 (차액 0원)<' + '/span>';

        return '<' + 'div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#09090b; border:1px solid #27272a; border-radius:8px; padding:10px 12px; margin-top:8px;">' +
          '<' + 'div>' + badgeHtml +
            '<' + 'div style="font-size:11.5px; color:#a1a1aa; margin-top:2px;">내 판매(받을돈) ' + info.receive.toLocaleString() + '원 / 내 매입(줄돈) ' + info.pay.toLocaleString() + '원 · 총 ' + info.count + '건<' + '/div>' +
          '<' + '/div>' +
          '<' + 'button type="button" class="btn btn-green btn-sm" onclick="settleInternalTradePair(\'' + escapeHTML(peer) + '\')">✅ ' + escapeHTML(peer) + ' 님과 일괄 정산 완료<' + '/button>' +
        '<' + '/div>';
      }).join('');
  const myHistory = (state.internalTrades || []).filter(t =>
    state.adminCodeToken || t.seller_name === myName || t.buyer_name === myName
  );

  const rowsHtml = myHistory.length === 0
    ? '<' + 'tr><' + 'td colspan="7" style="text-align:center; color:#64748b; padding:18px;">기록된 직원 간 내부 거래 내역이 없습니다.<' + '/td><' + '/tr>'
    : myHistory.map(t => {
        const dt = t.created_at ? new Date(t.created_at).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
        const roleTag = t.buyer_name === myName
          ? '<' + 'span class="badge badge-wait">📥 내가 매입<' + '/span>'
          : '<' + 'span class="badge badge-approved">📤 내가 판매<' + '/span>';
        const statusTag = t.is_settled
          ? '<' + 'span class="badge badge-done">정산완료<' + '/span>'
          : '<' + 'span class="badge badge-rejected">미정산<' + '/span>';
        const actionBtns = !t.is_settled
          ? '<' + 'div style="display:flex; gap:4px;"><' + 'button type="button" class="btn btn-green btn-sm" onclick="settleSingleInternalTrade(' + Number(t.id) + ')">정산완료<' + '/button><' + 'button type="button" class="btn btn-red btn-sm" onclick="deleteInternalTrade(' + Number(t.id) + ')">삭제<' + '/button><' + '/div>'
          : '<' + 'button type="button" class="btn btn-gray btn-sm" onclick="deleteInternalTrade(' + Number(t.id) + ')">기록삭제<' + '/button>';

        return '<' + 'tr><' + 'td style="font-size:12px; color:#a1a1aa;">' + escapeHTML(dt) + '<' + '/td>' +
          '<' + 'td>' + roleTag + ' <' + 'div style="font-size:11.5px; color:#d4d4d8; margin-top:2px;">' + escapeHTML(t.seller_name) + ' → ' + escapeHTML(t.buyer_name) + '<' + '/div><' + '/td>' +
          '<' + 'td><' + 'strong>' + escapeHTML(t.item_name) + '<' + '/strong> (' + Number(t.qty).toLocaleString() + '개)<' + '/td>' +
          '<' + 'td>' + Number(t.unit_price).toLocaleString() + '원<' + '/td>' +
          '<' + 'td><' + 'strong style="color:#fbbf24;">' + Number(t.total_price).toLocaleString() + '원<' + '/strong><' + '/td>' +
          '<' + 'td>' + statusTag + (t.memo ? '<' + 'div style="font-size:11px; color:#a1a1aa; margin-top:2px;">' + escapeHTML(t.memo) + '<' + '/div>' : '') + '<' + '/td>' +
          '<' + 'td>' + actionBtns + '<' + '/td><' + '/tr>';
      }).join('');

  container.innerHTML =
    '<' + 'div style="background:#09090b; border:1px solid #27272a; border-left:4px solid #c8a252; border-radius:10px; padding:16px; margin-bottom:16px;">' +
      '<' + 'h4 style="color:#fbbf24; margin-bottom:4px;">🤝 동료 직원 물량 매입 / 인계 등록 (개인 재고 자동 이동)<' + '/h4>' +
      '<' + 'p style="font-size:12px; color:#a1a1aa; margin-bottom:12px;">동료가 보유한 물량을 내부 단가로 사 와서 외부 손님에게 판매할 때 등록하세요. 전체 매장 재고는 변하지 않고 개인 보유 재고만 즉시 이동됩니다.<' + '/p>' +
      '<' + 'div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; align-items:end;">' +
        '<' + 'div class="form-group" style="margin:0;"><' + 'label>거래 방향<' + '/label><' + 'select id="internalTradeModeSelect"><' + 'option value="BUY_FROM_PEER">📥 동료 물건 내가 사오기 (매입)<' + '/option><' + 'option value="SELL_TO_PEER">📤 내 물건 동료에게 넘기기 (판매)<' + '/option><' + '/select><' + '/div>' +
        '<' + 'div class="form-group" style="margin:0;"><' + 'label>거래 상대 직원<' + '/label><' + 'select id="internalTradePeerSelect">' + peerOptions + '<' + '/select><' + '/div>' +
        '<' + 'div class="form-group" style="margin:0;"><' + 'label>품목 선택<' + '/label><' + 'select id="internalTradeItemSelect" onchange="onInternalTradeItemChange()">' + itemOptions + '<' + '/select><' + '/div>' +
        '<' + 'div class="form-group" style="margin:0;"><' + 'label>수량 (개)<' + '/label><' + 'input type="number" id="internalTradeQty" min="1" value="1" oninput="updateInternalTradePreview()" /><' + '/div>' +
        '<' + 'div class="form-group" style="margin:0;"><' + 'label>적용 내부 단가 (원/개)<' + '/label><' + 'input type="number" id="internalTradeUnitPrice" min="0" oninput="updateInternalTradePreview()" /><' + '/div>' +
        '<' + 'div class="form-group" style="margin:0;"><' + 'label>메모 (선택)<' + '/label><' + 'input type="text" id="internalTradeMemo" placeholder="예: 손님 납품용 물량 확보" /><' + '/div>' +
      '<' + '/div>' +
      '<' + 'div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:12px; padding-top:10px; border-top:1px dashed #27272a;">' +
        '<' + 'div id="internalTradePriceSourceHint" style="font-size:12px;"><' + '/div>' +
        '<' + 'div style="display:flex; align-items:center; gap:12px;"><' + 'span style="font-size:14px; font-weight:800; color:#ffffff;">총 내부 정산액: <' + 'strong id="internalTradeTotalPreview" style="color:#fbbf24; font-size:16px;">0원<' + '/strong><' + '/span><' + 'button type="button" class="btn btn-gold" onclick="submitStaffInternalTrade(this)">📨 내부 거래 등록<' + '/button><' + '/div>' +
      '<' + '/div>' +
    '<' + '/div>' +
    '<' + 'div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; margin-bottom:16px;">' +
      '<' + 'div style="background:#18181b; border:1px solid #3f3f46; border-radius:8px; padding:14px;"><' + 'div style="font-size:12px; color:#a1a1aa;">💵 동료에게 받을 미정산 합계<' + '/div><' + 'div style="font-size:20px; font-weight:800; color:#34d399; margin-top:4px;">+' + totalToReceive.toLocaleString() + '원<' + '/div><' + '/div>' +
      '<' + 'div style="background:#18181b; border:1px solid #3f3f46; border-radius:8px; padding:14px;"><' + 'div style="font-size:12px; color:#a1a1aa;">💸 동료에게 줄 미정산 합계<' + '/div><' + 'div style="font-size:20px; font-weight:800; color:#f87171; margin-top:4px;">-' + totalToPay.toLocaleString() + '원<' + '/div><' + '/div>' +
    '<' + '/div>' +
    '<' + 'div style="background:#18181b; border:1px solid #27272a; border-radius:10px; padding:14px 16px; margin-bottom:16px;"><' + 'h4 style="margin:0 0 6px; color:#ffffff;">🧮 동료별 1:1 상계 정산 요약 (차액 자동 계산)<' + '/h4>' + netCardsHtml + '<' + '/div>' +
    '<' + 'h4 style="margin-bottom:10px;">📋 직원 간 내부 거래 상세 내역<' + '/h4>' +
    '<' + 'div class="table-wrap"><' + 'table><' + 'thead><' + 'tr><' + 'th>일시<' + '/th><' + 'th>구분 (판매→매입)<' + '/th><' + 'th>품목 및 수량<' + '/th><' + 'th>적용 단가<' + '/th><' + 'th>총 정산액<' + '/th><' + 'th>상태 / 메모<' + '/th><' + 'th>관리<' + '/th><' + '/tr><' + '/thead><' + 'tbody>' + rowsHtml + '<' + '/tbody><' + '/table><' + '/div>';

  onInternalTradeItemChange();
}

const _origFetchSurfaceDataInternal = fetchSurfaceData;
fetchSurfaceData = async function () {
  await _origFetchSurfaceDataInternal();
  await fetchInternalTrades();
  if (activeStaffTab === 'internal') renderStaffInternalTradeTab();
};

const _origSwitchStaffTabInternal = switchStaffTerminalTab;
switchStaffTerminalTab = function (tabName) {
  ensureInternalTradeTabUI();
  const internalContent = document.getElementById('staffInternalTabContent');
  const internalBtn = document.getElementById('staffTabInternalBtn');

  if (tabName === 'internal') {
    activeStaffTab = 'internal';
    ['staffStockTabContent', 'staffSettlementTabContent', 'staffCraftTabContent'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
    ['staffTabStockBtn', 'staffTabSettlementBtn', 'staffTabCraftBtn'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.className = 'btn btn-gray btn-sm';
    });
    if (internalContent) internalContent.classList.remove('hidden');
    if (internalBtn) internalBtn.className = 'btn btn-dark btn-sm';
    renderStaffInternalTradeTab();
    return;
  }

  if (internalContent) internalContent.classList.add('hidden');
  if (internalBtn) internalBtn.className = 'btn btn-gray btn-sm';
  _origSwitchStaffTabInternal(tabName);
};

const _origRenderAdminPanelInternal = renderAdminPanel;
renderAdminPanel = function () {
  _origRenderAdminPanelInternal();
  injectAdminInternalPriceColumn();
};
// =========================================================
// [곡괭회사 전환 패치] 상호명 · 1F~3F 층별 명칭 · 거래내역 탭 · 공지/영수증 일괄 동기화
// =========================================================
(function applyGokgwaengCompanyOverrides() {
  const FLOOR_1 = '1F 1차 산업관';
  const FLOOR_2 = '2F 공업관';
  const FLOOR_3 = '3F B-COIN·프리미엄관';

  // 1. 시세표 바로가기 버튼 기본 층 연결
  window.scrollToOrderForm = function () {
    switchWorkspaceTab('lobby');
    if (state.currentFloor === 'ALL' || state.currentFloor === 'NOTICE' || state.currentFloor === 'RECRUIT') {
      state.currentFloor = FLOOR_1;
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.floor === FLOOR_1);
      });
      renderPublicItems();
    }
    const targetEl = document.getElementById('itemListCard');
    if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // 2. 층별 취급 품목 수 카운트 & 상단 거래내역 버튼 위치 보정
  const _origRenderPublicItemsGc = window.renderPublicItems;
  window.renderPublicItems = function () {
    _origRenderPublicItemsGc();
    const c1 = document.getElementById('count-1F');
    const c2 = document.getElementById('count-2F');
    const c3 = document.getElementById('count-3F');
    if (c1) c1.textContent = '취급 품목 ' + state.items.filter(i => i.floor === FLOOR_1).length + '종';
    if (c2) c2.textContent = '취급 품목 ' + state.items.filter(i => i.floor === FLOOR_2).length + '종';
    if (c3) c3.textContent = '취급 품목 ' + state.items.filter(i => i.floor === FLOOR_3).length + '종';
  };

  window.setupTradeHistoryTabNavigation = function () {
    const floor3Btn = document.querySelector('#surfaceNav .nav-btn[data-floor="' + FLOOR_3 + '"]');
    const surfaceNav = document.getElementById('surfaceNav');
    if (floor3Btn && surfaceNav && !document.getElementById('navTradeHistoryBtn')) {
      const histBtn = document.createElement('button');
      histBtn.id = 'navTradeHistoryBtn';
      histBtn.type = 'button';
      histBtn.className = 'nav-btn';
      histBtn.innerHTML = '📋 거래내역';
      histBtn.addEventListener('click', () => toggleTradeHistoryTab(true));

      if (floor3Btn.nextSibling) surfaceNav.insertBefore(histBtn, floor3Btn.nextSibling);
      else surfaceNav.appendChild(histBtn);

      surfaceNav.querySelectorAll('.nav-btn[data-floor]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.isTradeHistoryTabActive = false;
          setTimeout(syncExclusiveViewMode, 0);
        });
      });
      document.querySelectorAll('.floor-guide-card[data-floor]').forEach(card => {
        card.addEventListener('click', () => {
          state.isTradeHistoryTabActive = false;
          setTimeout(syncExclusiveViewMode, 0);
        });
      });
    }
    syncExclusiveViewMode();
  };

  // 3. 세트 기본 수량 및 신규 품목 등록 시 층별 기본값 연결
  const _origGetItemSetSizeGc = window.getItemSetSize;
  window.getItemSetSize = function (itemName, floor) {
    if (floor === FLOOR_1) return _origGetItemSetSizeGc(itemName, '1F 원자재관');
    if (floor === FLOOR_2) return _origGetItemSetSizeGc(itemName, '2F 정밀부품관');
    return _origGetItemSetSizeGc(itemName, floor);
  };

  const _origOpenAddItemModalGc = window.openAddItemModal;
  window.openAddItemModal = function (targetShop) {
    const shopLabel = targetShop === '스토어 직영' ? '곡괭회사 직영' : targetShop;
    _origOpenAddItemModalGc(shopLabel);
    state.addItemTargetShop = '스토어 직영';
    const floorSelect = document.getElementById('newItemFloor');
    if (floorSelect && !floorSelect.dataset.gcBound) {
      floorSelect.dataset.gcBound = '1';
      floorSelect.addEventListener('change', () => {
        const stackEl = document.getElementById('newItemStackSize');
        const slotEl = document.getElementById('newItemTargetSlots');
        if (!stackEl || !slotEl) return;
        stackEl.value = floorSelect.value === FLOOR_1 ? 15 : 5;
        slotEl.value = floorSelect.value === FLOOR_1 ? 20 : 15;
      });
    }
  };

  // 4. 공지사항 제목 & 디스코드 복사/영수증 문구 내 '반타블랙' -> '곡괭회사' 일괄 치환
  const _origRenderStoreNoticesGc = window.renderStoreNotices;
  window.renderStoreNotices = function () {
    _origRenderStoreNoticesGc();
    const titleEl = document.getElementById('noticeBoardTitle');
    if (titleEl) {
      titleEl.textContent = state.currentFloor === 'RECRUIT' ? '🤝 곡괭회사 사원·파트너 모집공고' : '📢 곡괭회사 공지사항';
    }
  };

  const _origShowReceiptGc = window.showReceipt;
  window.showReceipt = function (title, htmlContent) {
    const cleanTitle = String(title || '').replace(/반타블랙 스토어/g, '곡괭회사');
    const cleanHtml = String(htmlContent || '').replace(/반타블랙 스토어/g, '곡괭회사').replace(/VANTABLACK STORE/g, 'GOKGWAENG COMPANY');
    _origShowReceiptGc(cleanTitle, cleanHtml);
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    const _origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = function (text) {
      const replaced = String(text || '')
        .replace(/반타블랙 스토어/g, '곡괭회사')
        .replace(/반타블랙/g, '곡괭회사')
        .replace(/VANTABLACK STORE/g, 'GOKGWAENG COMPANY');
      return _origWriteText(replaced);
    };
  }
})();
// =========================================================
// [편의 패치] 거래완료 현황 일괄 삭제 (전체 비우기 & 체크박스 선택 삭제)
// =========================================================
(function initCompletedOrdersBulkDelete() {
  async function deleteCompletedCodesBatch(codes) {
    const uniqueCodes = [...new Set(codes.filter(Boolean))];
    if (uniqueCodes.length === 0) return;

    const authAdmin = getHrAuthToken();
    const authStaff = state.staffCodeToken || '';

    for (const code of uniqueCodes) {
      const { error } = await db.rpc('staff_delete_completed_order', {
        p_admin_code: authAdmin,
        p_staff_code: authStaff,
        p_order_code: code
      });
      if (error) {
        alert('일괄 삭제 중 오류 발생: ' + error.message);
        return;
      }
    }
    await fetchSurfaceData();
    showToastAlert('일괄 삭제 완료', '총 <strong>' + uniqueCodes.length + '건</strong>의 거래완료 내역이 삭제되었습니다.');
  }

  window.bulkDeleteAllCompletedOrders = async function () {
    const targets = state.orders.filter(o => o.status === '거래완료');
    if (targets.length === 0) {
      alert('삭제할 거래완료 내역이 없습니다.');
      return;
    }
    if (!confirm('거래완료 현황 내역 전체(' + targets.length + '건)를 한 번에 삭제하시겠습니까?\n(※ 이미 반영된 재고는 되돌려지지 않습니다.)')) return;
    await deleteCompletedCodesBatch(targets.map(o => String(o.order_code).trim()));
  };

  window.bulkDeleteSelectedCompletedOrders = async function () {
    const checked = Array.from(document.querySelectorAll('.comp-row-chk:checked'));
    if (checked.length === 0) {
      alert('삭제할 내역을 먼저 체크박스로 선택해 주세요.');
      return;
    }
    const codes = [];
    checked.forEach(chk => {
      const raw = chk.dataset.code || '';
      if (raw.startsWith('GRP-')) {
        state.orders
          .filter(o => o.status === '거래완료' && getOrderGroupKey(o.order_code) === raw)
          .forEach(o => codes.push(String(o.order_code).trim()));
      } else {
        codes.push(raw);
      }
    });
    if (!confirm('선택한 거래완료 내역 총 ' + codes.length + '건을 일괄 삭제하시겠습니까?')) return;
    await deleteCompletedCodesBatch(codes);
  };

  window.toggleAllCompletedCheckboxes = function (masterChk) {
    document.querySelectorAll('.comp-row-chk').forEach(chk => {
      if (chk.closest('tr')?.style.display !== 'none') {
        chk.checked = masterChk.checked;
      }
    });
  };

  const _origRenderOrdersBulk = renderOrders;
  renderOrders = function () {
    _origRenderOrdersBulk();

    const isHrOrAdmin = Boolean(state.adminCodeToken) || Boolean(
      state.currentStaff?.role && (state.currentStaff.role.includes('지배인') || state.currentStaff.role.includes('매니저'))
    );
    const clearCompBtn = document.getElementById('clearCompletedOrdersBtn');
    const compTbody = document.getElementById('completedOrderTableBody');
    if (!compTbody) return;

    if (clearCompBtn) {
      clearCompBtn.classList.toggle('hidden', !isHrOrAdmin);
      if (isHrOrAdmin) {
        clearCompBtn.textContent = '🗑 완료 내역 전체 비우기';
        clearCompBtn.onclick = bulkDeleteAllCompletedOrders;

        if (!document.getElementById('deleteSelectedCompletedBtn')) {
          const selBtn = document.createElement('button');
          selBtn.id = 'deleteSelectedCompletedBtn';
          selBtn.type = 'button';
          selBtn.className = 'btn btn-gold btn-sm';
          selBtn.textContent = '☑ 선택 항목 일괄 삭제';
          selBtn.onclick = bulkDeleteSelectedCompletedOrders;
          clearCompBtn.parentNode.insertBefore(selBtn, clearCompBtn);
        }
      }
    }

    const theadRow = compTbody.closest('table')?.querySelector('thead tr');
    if (theadRow && isHrOrAdmin && !theadRow.querySelector('.comp-chk-th')) {
      const th = document.createElement('th');
      th.className = 'comp-chk-th';
      th.style.cssText = 'width:36px; text-align:center;';
      th.innerHTML = '<input type="checkbox" onclick="toggleAllCompletedCheckboxes(this)" title="현재 페이지 전체 선택" />';
      theadRow.insertBefore(th, theadRow.firstChild);
    }

    Array.from(compTbody.querySelectorAll('tr')).forEach(tr => {
      const tds = tr.querySelectorAll('td');
      if (tds.length < 8 || !isHrOrAdmin || tr.querySelector('.comp-chk-td')) return;
      const rawCode = (tds[0].querySelector('div')?.textContent || tds[0].querySelector('strong')?.textContent || tds[0].textContent || '').trim();
      const td = document.createElement('td');
      td.className = 'comp-chk-td';
      td.style.textAlign = 'center';
      td.innerHTML = '<input type="checkbox" class="comp-row-chk" data-code="' + escapeHTML(rawCode) + '" />';
      tr.insertBefore(td, tr.firstChild);
    });
  };
})();
// =========================================================
// [긴급 복구] 신규 품목 등록 버튼 누락 복구 & 잔여 상호명 정리
// =========================================================
(function fixMissingSubmitButtons() {
  const form = document.getElementById('newItemForm');
  const cancelBtn = form?.querySelector('[data-close="addItemModal"]');
  if (form && cancelBtn && !form.querySelector('button[type="submit"]')) {
    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'btn btn-gold';
    submitBtn.textContent = '품목 등록';
    cancelBtn.parentNode.appendChild(submitBtn);
  }

  document.querySelectorAll('.card-title, .card-sub, h1, h2, h3, h4').forEach(el => {
    if (el.innerHTML.includes('반타블랙 스토어') || el.innerHTML.includes('반타블랙')) {
      el.innerHTML = el.innerHTML.replace(/반타블랙 스토어/g, '곡괭회사').replace(/반타블랙/g, '곡괭회사');
    }
  });
})();
// =========================================================
// [확실한 복구] 신규 품목 등록 버튼 강제 생성 & 상호명 치환
// =========================================================
(function ensureAddItemSubmitButton() {
  function injectBtn() {
    const form = document.getElementById('newItemForm');
    const cancelBtn = form?.querySelector('[data-close="addItemModal"]');
    if (form && cancelBtn && !form.querySelector('button[type="submit"]')) {
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'btn btn-gold';
      btn.style.cssText = 'background:#d4af37; color:#000; font-weight:800; padding:8px 16px; border-radius:6px; cursor:pointer;';
      btn.textContent = '품목 등록';
      cancelBtn.parentNode.appendChild(btn);
    }
  }

  injectBtn();
  document.getElementById('adminAddItemBtn')?.addEventListener('click', () => setTimeout(injectBtn, 50));

  const _origRenderAdmin = window.renderAdminPanel;
  if (typeof _origRenderAdmin === 'function') {
    window.renderAdminPanel = function () {
      _origRenderAdmin();
      const titleEl = document.getElementById('adminPanelMainTitle');
      if (titleEl) titleEl.innerHTML = titleEl.innerHTML.replace(/반타블랙 스토어/g, '곡괭회사');
      document.querySelectorAll('#adminSection .card-title').forEach(el => {
        el.innerHTML = el.innerHTML.replace(/반타블랙 스토어/g, '곡괭회사');
      });
    };
  }
})();
// =========================================================
// [조직 내부 전용 - 파트 1/2] Alt + 0 진입 및 데이터 처리
// =========================================================
state.orgAdminToken = null;
state.orgHandlerName = localStorage.getItem('vb_org_handler_name') || '';
state.orgLogs = [];
state.orgActiveTab = 'ledger';

function createOrgEl(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  });
  (Array.isArray(children) ? children : [children]).forEach(ch => {
    if (ch === null || ch === undefined) return;
    node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
  });
  return node;
}

document.addEventListener('keydown', function (e) {
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
  if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
    e.preventDefault();
    if (document.body.classList.contains('secret-mode')) exitOrgSecretMode();
    else promptOrgSecretLogin();
  }
});

window.promptOrgSecretLogin = async function () {
  if (state.orgAdminToken) {
    enterOrgSecretMode();
    return;
  }
  const pw = prompt('🔒 [조직 간부 전용 구역]\n간부 공용 보안 비밀번호를 입력하세요:');
  if (!pw || !pw.trim()) return;

  const { data: isValid, error } = await db.rpc('verify_org_secret_login', { p_code: pw.trim() });
  if (error || !isValid) {
    alert('보안 비밀번호가 일치하지 않습니다.');
    return;
  }

  state.orgAdminToken = pw.trim();
  enterOrgSecretMode();
  await fetchOrgSecretAll();
  if (typeof showToastAlert === 'function') {
    showToastAlert('조직 통제실 접속 완료', '간부 인증이 완료되었습니다. 처리 간부 성함을 확인해 주세요.', true);
  }
};

function enterOrgSecretMode() {
  document.body.classList.add('secret-mode');
  document.getElementById('surfaceView')?.classList.add('hidden');
  document.getElementById('surfaceNav')?.classList.add('hidden');
  document.getElementById('headerActionBtns')?.classList.add('hidden');
  document.getElementById('headerSearchBox')?.classList.add('hidden');
  document.getElementById('secretView')?.classList.remove('hidden');
  document.getElementById('secretNav')?.classList.remove('hidden');
  renderOrgSecretWorkspace();
}

window.exitOrgSecretMode = function () {
  state.orgAdminToken = null;
  state.orgLogs = [];
  document.body.classList.remove('secret-mode');
  document.getElementById('secretView')?.classList.add('hidden');
  document.getElementById('secretNav')?.classList.add('hidden');
  document.getElementById('surfaceView')?.classList.remove('hidden');
  document.getElementById('surfaceNav')?.classList.remove('hidden');
  document.getElementById('headerActionBtns')?.classList.remove('hidden');
  document.getElementById('headerSearchBox')?.classList.remove('hidden');
};

window.exitSecretMode = window.exitOrgSecretMode;

async function fetchOrgSecretAll() {
  if (!state.orgAdminToken) return;
  const [itemsRes, logsRes] = await Promise.all([
    db.from('secret_items').select('*').order('id', { ascending: true }),
    db.rpc('manage_org_ledger_secure', { p_org_code: state.orgAdminToken, p_action: 'LIST' })
  ]);
  if (itemsRes.data) state.secretItems = itemsRes.data;
  if (logsRes.data?.logs) state.orgLogs = logsRes.data.logs;
  renderOrgSecretWorkspace();
}

window.submitOrgLedgerEntry = async function (btn) {
  if (!state.orgAdminToken) return;
  const actionType = document.getElementById('orgActionTypeSelect')?.value || '상납입고';
  const memberName = (document.getElementById('orgMemberNameInput')?.value || '').trim();
  const itemId = Number(document.getElementById('orgItemSelect')?.value);
  const qty = Math.max(1, parseInt(document.getElementById('orgQtyInput')?.value, 10) || 0);
  const handlerName = (document.getElementById('orgHandlerInput')?.value || '').trim();
  const memo = (document.getElementById('orgMemoInput')?.value || '').trim();

  if (!memberName) {
    alert(actionType === '상납입고' ? '상납한 조직원 이름을 입력해 주세요.' : '물건을 수령할 조직원 이름을 입력해 주세요.');
    return;
  }
  if (!handlerName) {
    alert('처리하는 간부 본인의 이름(닉네임)을 입력해 주세요.');
    return;
  }
  const item = (state.secretItems || []).find(i => Number(i.id) === itemId);
  if (!item) {
    alert('등록된 조직 물자 품목을 먼저 선택해 주세요.');
    return;
  }

  localStorage.setItem('vb_org_handler_name', handlerName);
  state.orgHandlerName = handlerName;

  await withLock(btn, async () => {
    const { data: res, error } = await db.rpc('record_org_ledger_secure', {
      p_org_code: state.orgAdminToken,
      p_action_type: actionType,
      p_member_name: memberName,
      p_item_id: itemId,
      p_item_name: item.name,
      p_qty: qty,
      p_handler_name: handlerName,
      p_memo: memo
    });
    if (error) throw error;

    document.getElementById('orgMemberNameInput').value = '';
    document.getElementById('orgQtyInput').value = '1';
    document.getElementById('orgMemoInput').value = '';

    await fetchOrgSecretAll();
    if (typeof showReceipt === 'function') {
      showReceipt(
        actionType === '상납입고' ? '📥 조직 상납 입고 완료' : '📤 조직 물자 불출(지급) 완료',
        '기록번호: ' + escapeHTML(res?.log_code || '') + '<br>' +
        (actionType === '상납입고' ? '상납 조직원: ' : '수령 조직원: ') + escapeHTML(memberName) + '<br>' +
        '품목/수량: ' + escapeHTML(item.name) + ' × ' + qty.toLocaleString() + '개 (잔여 재고: ' + Number(res?.next_stock || 0).toLocaleString() + '개)<br>' +
        '처리 간부: ' + escapeHTML(handlerName) + '<br>' +
        '* 조직 간부 전용 디스코드 채널(물자 봇)로 보고서가 자동 발송되었습니다.'
      );
    }
  });
};

window.addOrgSecretVaultItem = async function () {
  const category = prompt('물자 분류를 입력하세요 (예: 무기, 총알, 설계도, 특수부품):', '총알');
  if (!category || !category.trim()) return;
  const name = prompt('등록할 물자 품목명을 입력하세요 (예: 9mm 총알, 고급 무기 설계도):');
  if (!name || !name.trim()) return;
  const desc = prompt('품목 설명 및 비고:', '조직 전용 관리 물자') || '';
  const stock = Math.max(0, parseInt(prompt('초기 보유 수량(개):', '0'), 10) || 0);

  const { error } = await db.rpc('manage_org_secret_item_secure', {
    p_org_code: state.orgAdminToken,
    p_action: 'ADD',
    p_category: category.trim(),
    p_name: name.trim(),
    p_desc: desc.trim(),
    p_stock: stock
  });
  if (error) { alert('품목 등록 실패: ' + error.message); return; }
  await fetchOrgSecretAll();
};

window.updateOrgVaultStockDirect = async function (itemId, val) {
  const stock = Math.max(0, parseInt(val, 10) || 0);
  const { error } = await db.rpc('manage_org_secret_item_secure', {
    p_org_code: state.orgAdminToken,
    p_action: 'UPDATE_STOCK',
    p_item_id: Number(itemId),
    p_stock: stock
  });
  if (error) { alert('재고 수정 실패: ' + error.message); return; }
  await fetchOrgSecretAll();
};

window.deleteOrgVaultItem = async function (itemId, name) {
  if (!confirm('[' + name + '] 품목을 조직 금고 목록에서 삭제하시겠습니까?')) return;
  const { error } = await db.rpc('manage_org_secret_item_secure', {
    p_org_code: state.orgAdminToken,
    p_action: 'DELETE',
    p_item_id: Number(itemId)
  });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchOrgSecretAll();
};

window.deleteSingleOrgLog = async function (logId) {
  if (!confirm('이 장부 기록을 삭제하시겠습니까? (이미 반영된 재고는 자동 복구되지 않습니다.)')) return;
  const { error } = await db.rpc('manage_org_ledger_secure', {
    p_org_code: state.orgAdminToken,
    p_action: 'DELETE_ONE',
    p_log_id: Number(logId)
  });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  await fetchOrgSecretAll();
};

window.clearAllOrgLogs = async function () {
  if (!confirm('⚠️ 모든 상납·불출 장부 기록을 초기화하시겠습니까?\n(시즌 결산 후 초기화할 때만 사용해 주세요.)')) return;
  const { error } = await db.rpc('manage_org_ledger_secure', {
    p_org_code: state.orgAdminToken,
    p_action: 'CLEAR_ALL'
  });
  if (error) { alert('초기화 실패: ' + error.message); return; }
  await fetchOrgSecretAll();
};

window.changeOrgSecretPassword = async function () {
  const newPw = prompt('변경할 새 간부 공용 비밀번호(4자리 이상)를 입력하세요:');
  if (!newPw || newPw.trim().length < 4) return;
  const { error } = await db.rpc('manage_org_ledger_secure', {
    p_org_code: state.orgAdminToken,
    p_action: 'CHANGE_PW',
    p_new_password: newPw.trim()
  });
  if (error) { alert('비밀번호 변경 실패: ' + error.message); return; }
  state.orgAdminToken = newPw.trim();
  alert('✅ 간부 공용 비밀번호가 성공적으로 변경되었습니다.');
};
// =========================================================
// [조직 내부 전용 - 파트 2-1] 결산 복사 및 상단 UI 렌더링
// =========================================================
window.copyOrgDiscordSummary = function () {
  const inLogs = state.orgLogs.filter(l => l.action_type === '상납입고');
  const outLogs = state.orgLogs.filter(l => l.action_type === '물자불출');
  const dateStr = new Date().toLocaleDateString('ko-KR');

  const vaultLines = state.secretItems.length > 0
    ? state.secretItems.map(it => '• [' + (it.category || it.grade || '물자') + '] ' + it.name + ' : ' + Number(it.stock).toLocaleString() + '개').join('\n')
    : '• 등록된 금고 물자 없음';

  const memberMap = {};
  inLogs.forEach(l => {
    if (!memberMap[l.member_name]) memberMap[l.member_name] = {};
    memberMap[l.member_name][l.item_name] = (memberMap[l.member_name][l.item_name] || 0) + Number(l.qty);
  });

  const memberLines = Object.keys(memberMap).length > 0
    ? Object.entries(memberMap).map(([mName, items]) => {
        const detail = Object.entries(items).map(([iName, q]) => iName + ' ' + q.toLocaleString() + '개').join(', ');
        return '• ' + mName + ' : ' + detail;
      }).join('\n')
    : '• 상납 기록 없음';

  const report = [
    '🏴 [조직 내부 물자 금고 및 상납·불출 결산 보고 (' + dateStr + ')]',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '📦 현재 조직 금고 보유 재고',
    vaultLines,
    '━━━━━━━━━━━━━━━━━━━━━━',
    '📥 조직원별 누적 상납 현황 (총 ' + inLogs.length + '건 / 불출 ' + outLogs.length + '건)',
    memberLines
  ].join('\n');

  navigator.clipboard.writeText(report).then(() => {
    if (typeof showToastAlert === 'function') {
      showToastAlert('결산 보고서 복사 완료', '간부 디스코드 채널에 Ctrl + V로 붙여넣기 하세요.', true);
    }
  });
};

function buildOrgTable(headers, rows) {
  const thead = createOrgEl('thead', {}, createOrgEl('tr', {}, headers.map(h => createOrgEl('th', { textContent: h }))));
  const tbody = createOrgEl('tbody', {}, rows);
  return createOrgEl('div', { className: 'table-wrap' }, createOrgEl('table', {}, [thead, tbody]));
}

function renderOrgSecretWorkspace() {
  const secretView = document.getElementById('secretView');
  const secretNav = document.getElementById('secretNav');
  if (!secretView) return;

  if (secretNav) {
    secretNav.innerHTML = '';
    secretNav.appendChild(createOrgEl('button', { type: 'button', className: 'btn btn-dark btn-sm', textContent: '🔑 공용 비밀번호 변경', onclick: changeOrgSecretPassword }));
    secretNav.appendChild(createOrgEl('button', { type: 'button', className: 'btn btn-red btn-sm', textContent: '🚪 보안 로그아웃 (Alt+0)', onclick: exitOrgSecretMode }));
  }

  secretView.innerHTML = '';
  const container = createOrgEl('div', { className: 'container', style: 'padding-top:24px;' });

  if (!state.orgAdminToken) {
    container.appendChild(
      createOrgEl('div', { className: 'secret-card secret-admin-box', style: 'text-align:center; padding:48px 20px;' }, [
        createOrgEl('div', { className: 'secret-tag', textContent: 'RESTRICTED // EXECUTIVE ONLY' }),
        createOrgEl('h2', { style: 'margin-bottom:10px;', textContent: '🔒 조직 간부 전용 물자·상납 통제실' }),
        createOrgEl('p', { style: 'color:#a1a1aa; margin-bottom:20px;', textContent: '이 구역은 간부 공용 보안 인증을 통과한 인원만 열람 및 기록할 수 있습니다.' }),
        createOrgEl('button', { type: 'button', className: 'btn btn-red', textContent: '간부 비밀번호 인증하기', onclick: promptOrgSecretLogin })
      ])
    );
    secretView.appendChild(container);
    return;
  }

  const inLogs = state.orgLogs.filter(l => l.action_type === '상납입고');
  const outLogs = state.orgLogs.filter(l => l.action_type === '물자불출');
  const totalVaultQty = state.secretItems.reduce((sum, it) => sum + (Number(it.stock) || 0), 0);

  container.appendChild(
    createOrgEl('div', { className: 'secret-banner' }, [
      createOrgEl('div', {}, [
        createOrgEl('div', { className: 'secret-tag', textContent: 'EXECUTIVE VAULT & TRIBUTE LEDGER' }),
        createOrgEl('h1', { textContent: '🏴 조직 상납 입고 · 물자 불출 통제실' }),
        createOrgEl('p', { textContent: '조직원 현물 상납(무기·총알·설계도) 수령 및 작전 물자 지급 내역을 기록하고 간부 채널로 자동 보고합니다.' })
      ]),
      createOrgEl('div', { style: 'display:flex; gap:8px; flex-wrap:wrap; align-items:center;' }, [
        createOrgEl('button', { type: 'button', className: 'btn btn-gold btn-sm', textContent: '📋 디스코드 결산 보고서 복사', onclick: copyOrgDiscordSummary }),
        createOrgEl('span', { className: 'code-active', textContent: 'ACCESS: EXECUTIVE' })
      ])
    ])
  );

  const statGrid = createOrgEl('div', { style: 'display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; margin-bottom:20px;' }, [
    createOrgEl('div', { className: 'secret-card', style: 'margin:0; padding:16px;' }, [
      createOrgEl('div', { style: 'font-size:12px; color:#a1a1aa;', textContent: '📥 누적 상납 입고 건수' }),
      createOrgEl('div', { style: 'font-size:22px; font-weight:800; color:#4ade80; margin-top:4px;', textContent: inLogs.length + '건' })
    ]),
    createOrgEl('div', { className: 'secret-card', style: 'margin:0; padding:16px;' }, [
      createOrgEl('div', { style: 'font-size:12px; color:#a1a1aa;', textContent: '📤 누적 물자 불출 건수' }),
      createOrgEl('div', { style: 'font-size:22px; font-weight:800; color:#f87171; margin-top:4px;', textContent: outLogs.length + '건' })
    ]),
    createOrgEl('div', { className: 'secret-card', style: 'margin:0; padding:16px;' }, [
      createOrgEl('div', { style: 'font-size:12px; color:#a1a1aa;', textContent: '📦 조직 금고 총 보유 수량' }),
      createOrgEl('div', { style: 'font-size:22px; font-weight:800; color:#fbbf24; margin-top:4px;', textContent: totalVaultQty.toLocaleString() + '개 (' + state.secretItems.length + '종)' })
    ])
  ]);
  container.appendChild(statGrid);

  const uniqueMembers = [...new Set(state.orgLogs.map(l => l.member_name).filter(Boolean))];
  const datalist = createOrgEl('datalist', { id: 'orgMemberDatalist' }, uniqueMembers.map(m => createOrgEl('option', { value: m })));

  const itemSelect = createOrgEl('select', { id: 'orgItemSelect' },
    state.secretItems.length > 0
      ? state.secretItems.map(it => createOrgEl('option', {
          value: it.id,
          textContent: '[' + (it.category || it.grade || '물자') + '] ' + it.name + ' (현재 재고: ' + Number(it.stock).toLocaleString() + '개)'
        }))
      : [createOrgEl('option', { value: '', textContent: '먼저 [조직 금고 품목·재고 관리] 탭에서 품목을 등록하세요' })]
  );

  const formGrid = createOrgEl('div', { style: 'display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; align-items:end;' }, [
    createOrgEl('div', { className: 'form-group', style: 'margin:0;' }, [
      createOrgEl('label', { textContent: '기록 구분' }),
      createOrgEl('select', { id: 'orgActionTypeSelect' }, [
        createOrgEl('option', { value: '상납입고', textContent: '📥 상납 입고 (조직원 → 금고)' }),
        createOrgEl('option', { value: '물자불출', textContent: '📤 물자 불출 (금고 → 조직원)' })
      ])
    ]),
    createOrgEl('div', { className: 'form-group', style: 'margin:0;' }, [
      createOrgEl('label', { textContent: '대상 조직원 이름' }),
      createOrgEl('input', { type: 'text', id: 'orgMemberNameInput', list: 'orgMemberDatalist', placeholder: '닉네임 입력/선택' })
    ]),
    createOrgEl('div', { className: 'form-group', style: 'margin:0;' }, [
      createOrgEl('label', { textContent: '물자 품목 선택' }),
      itemSelect
    ]),
    createOrgEl('div', { className: 'form-group', style: 'margin:0;' }, [
      createOrgEl('label', { textContent: '수량 (개/발/장)' }),
      createOrgEl('input', { type: 'number', id: 'orgQtyInput', min: '1', value: '1' })
    ]),
    createOrgEl('div', { className: 'form-group', style: 'margin:0;' }, [
      createOrgEl('label', { textContent: '처리 간부 이름 (필수)' }),
      createOrgEl('input', { type: 'text', id: 'orgHandlerInput', value: state.orgHandlerName, placeholder: '수령/지급 간부명' })
    ]),
    createOrgEl('div', { className: 'form-group', style: 'margin:0;' }, [
      createOrgEl('label', { textContent: '비고 / 사유 (선택)' }),
      createOrgEl('input', { type: 'text', id: 'orgMemoInput', placeholder: '예: 12월 4주차 상납 / 갱전 지급' })
    ])
  ]);

  const submitBtn = createOrgEl('button', {
    type: 'button',
    className: 'btn btn-red',
    textContent: '📨 장부 기록 & 재고 반영 + 웹훅 발송',
    onclick: function () { submitOrgLedgerEntry(this); }
  });

  container.appendChild(
    createOrgEl('div', { className: 'secret-card secret-admin-box' }, [
      createOrgEl('h3', { className: 'card-title', style: 'margin-bottom:12px;', textContent: '✍️ 상납 수령(입고) / 물자 지급(불출) 즉시 기록' }),
      datalist,
      formGrid,
      createOrgEl('div', { style: 'display:flex; justify-content:flex-end; margin-top:14px;' }, submitBtn)
    ])
  );

  const tabBar = createOrgEl('div', { style: 'display:flex; gap:8px; margin-bottom:14px; flex-wrap:wrap;' }, [
    createOrgEl('button', {
      type: 'button',
      className: 'btn ' + (state.orgActiveTab === 'ledger' ? 'btn-red' : 'btn-dark') + ' btn-sm',
      textContent: '📋 전체 상납·불출 장부 (' + state.orgLogs.length + ')',
      onclick: () => { state.orgActiveTab = 'ledger'; renderOrgSecretWorkspace(); }
    }),
    createOrgEl('button', {
      type: 'button',
      className: 'btn ' + (state.orgActiveTab === 'members' ? 'btn-red' : 'btn-dark') + ' btn-sm',
      textContent: '👥 조직원별 누적 상납·수령 현황',
      onclick: () => { state.orgActiveTab = 'members'; renderOrgSecretWorkspace(); }
    }),
    createOrgEl('button', {
      type: 'button',
      className: 'btn ' + (state.orgActiveTab === 'vault' ? 'btn-red' : 'btn-dark') + ' btn-sm',
      textContent: '📦 조직 금고 품목·재고 관리 (' + state.secretItems.length + ')',
      onclick: () => { state.orgActiveTab = 'vault'; renderOrgSecretWorkspace(); }
    })
  ]);
  container.appendChild(tabBar);
  // =========================================================
  // [조직 내부 전용 - 파트 2-2] 하단 탭(장부·조직원·금고) 렌더링
  // =========================================================
  if (state.orgActiveTab === 'ledger') {
    const rows = state.orgLogs.length === 0
      ? [createOrgEl('tr', {}, createOrgEl('td', { colspan: '7', style: 'text-align:center; color:#71717a; padding:24px;', textContent: '기록된 상납·불출 내역이 없습니다.' }))]
      : state.orgLogs.map(lg => {
          const dt = lg.created_at ? new Date(lg.created_at).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
          const isIn = lg.action_type === '상납입고';
          return createOrgEl('tr', {}, [
            createOrgEl('td', { style: 'font-size:12px; color:#a1a1aa;' }, [dt, createOrgEl('div', { style: 'font-family:monospace; color:#71717a;', textContent: lg.log_code })]),
            createOrgEl('td', {}, createOrgEl('span', { className: 'badge ' + (isIn ? 'badge-approved' : 'badge-rejected'), textContent: isIn ? '📥 상납입고' : '📤 물자불출' })),
            createOrgEl('td', {}, createOrgEl('strong', { textContent: lg.member_name })),
            createOrgEl('td', {}, [
              createOrgEl('strong', { textContent: lg.item_name }),
              ' · ',
              createOrgEl('span', { style: 'color:' + (isIn ? '#4ade80' : '#f87171') + '; font-weight:800;', textContent: (isIn ? '+' : '-') + Number(lg.qty).toLocaleString() + '개' })
            ]),
            createOrgEl('td', {}, createOrgEl('span', { className: 'badge badge-floor', textContent: lg.handler_name })),
            createOrgEl('td', { style: 'font-size:12.5px; color:#d4d4d8;', textContent: lg.memo || '-' }),
            createOrgEl('td', {}, createOrgEl('button', { type: 'button', className: 'btn btn-red btn-sm', textContent: '삭제', onclick: () => deleteSingleOrgLog(lg.id) }))
          ]);
        });

    container.appendChild(
      createOrgEl('div', { className: 'secret-card' }, [
        createOrgEl('div', { className: 'card-header' }, [
          createOrgEl('div', { className: 'card-title', textContent: '📋 상납 입고 및 물자 불출 상세 장부' }),
          createOrgEl('button', { type: 'button', className: 'btn btn-red btn-sm', textContent: '🗑 장부 전체 초기화', onclick: clearAllOrgLogs })
        ]),
        buildOrgTable(['일시 / 코드', '구분', '대상 조직원', '품목 및 변동수량', '처리 간부', '비고 / 사유', '관리'], rows)
      ])
    );
  } else if (state.orgActiveTab === 'members') {
    const memberSummaryMap = {};
    state.orgLogs.forEach(lg => {
      const m = lg.member_name || '미상';
      if (!memberSummaryMap[m]) memberSummaryMap[m] = { inItems: {}, outItems: {}, lastDate: lg.created_at };
      if (lg.action_type === '상납입고') {
        memberSummaryMap[m].inItems[lg.item_name] = (memberSummaryMap[m].inItems[lg.item_name] || 0) + Number(lg.qty);
      } else {
        memberSummaryMap[m].outItems[lg.item_name] = (memberSummaryMap[m].outItems[lg.item_name] || 0) + Number(lg.qty);
      }
    });

    const rows = Object.keys(memberSummaryMap).length === 0
      ? [createOrgEl('tr', {}, createOrgEl('td', { colspan: '4', style: 'text-align:center; color:#71717a; padding:24px;', textContent: '집계할 조직원 기록이 없습니다.' }))]
      : Object.entries(memberSummaryMap).map(([mName, info]) => {
          const inText = Object.entries(info.inItems).map(([k, v]) => k + ' ' + v.toLocaleString() + '개').join(', ') || '-';
          const outText = Object.entries(info.outItems).map(([k, v]) => k + ' ' + v.toLocaleString() + '개').join(', ') || '-';
          const lastDt = info.lastDate ? new Date(info.lastDate).toLocaleDateString('ko-KR') : '-';
          return createOrgEl('tr', {}, [
            createOrgEl('td', {}, createOrgEl('strong', { style: 'font-size:14px;', textContent: mName })),
            createOrgEl('td', { style: 'color:#4ade80; font-weight:700;', textContent: inText }),
            createOrgEl('td', { style: 'color:#f87171;', textContent: outText }),
            createOrgEl('td', { style: 'color:#a1a1aa; font-size:12.5px;', textContent: lastDt })
          ]);
        });

    container.appendChild(
      createOrgEl('div', { className: 'secret-card' }, [
        createOrgEl('div', { className: 'card-header' }, [
          createOrgEl('div', { className: 'card-title', textContent: '👥 조직원별 누적 상납 및 물자 수령 현황' })
        ]),
        buildOrgTable(['조직원 이름', '📥 누적 상납 물자 (입고)', '📤 누적 수령 물자 (불출)', '최근 기록일'], rows)
      ])
    );
  } else {
    const rows = state.secretItems.length === 0
      ? [createOrgEl('tr', {}, createOrgEl('td', { colspan: '5', style: 'text-align:center; color:#71717a; padding:24px;', textContent: '등록된 조직 물자가 없습니다. 우측 상단 버튼으로 품목을 추가하세요.' }))]
      : state.secretItems.map(it =>
          createOrgEl('tr', {}, [
            createOrgEl('td', {}, createOrgEl('span', { className: 'badge badge-rejected', textContent: it.category || it.grade || '물자' })),
            createOrgEl('td', {}, createOrgEl('strong', { textContent: it.name })),
            createOrgEl('td', { style: 'color:#a1a1aa;', textContent: it.description || '-' }),
            createOrgEl('td', {}, [
              createOrgEl('input', {
                type: 'number',
                className: 'inline-input',
                min: '0',
                value: String(Number(it.stock)),
                onchange: function () { updateOrgVaultStockDirect(it.id, this.value); }
              }),
              ' 개'
            ]),
            createOrgEl('td', {}, createOrgEl('button', { type: 'button', className: 'btn btn-red btn-sm', textContent: '삭제', onclick: () => deleteOrgVaultItem(it.id, it.name) }))
          ])
        );

    container.appendChild(
      createOrgEl('div', { className: 'secret-card' }, [
        createOrgEl('div', { className: 'card-header' }, [
          createOrgEl('div', { className: 'card-title', textContent: '📦 조직 비밀 금고 물자 품목 관리' }),
          createOrgEl('button', { type: 'button', className: 'btn btn-gold btn-sm', textContent: '+ 신규 조직 물자 품목 등록', onclick: addOrgSecretVaultItem })
        ]),
        buildOrgTable(['분류', '품목명', '설명', '현재 보유 재고 (직접 수정)', '관리'], rows)
      ])
    );
  }

  secretView.appendChild(container);
}
