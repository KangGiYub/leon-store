// =========================================================
// 1. SUPABASE 초기 설정 (본인의 Supabase 프로젝트 값 적용됨)
// =========================================================
const SUPABASE_URL = 'https://edwzkpsqsajpeorinvnw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_h7gw1s5lqfCUJnbX_b_dig_3XG14v5j';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// 상태 관리 변수 (비밀번호는 절대 코드에 저장하지 않음)
let state = {
  items: [],
  applies: [],
  orders: [],
  managers: [],
  secretItems: [],
  secretLogs: [],
  currentFloor: 'ALL',
  adminCodeToken: null,
  secretAdminToken: null,
  currentMerchant: null,
  selectedOrderItem: null,
  addItemTargetShop: '백화점 직영'
};

// =========================================================
// 2. 보안 및 알림 유틸리티 (XSS 방어, 중복 클릭 방지, 실시간 알림음/토스트)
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

function generateSecureShopCode() {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const randomValues = new Uint32Array(8);
  window.crypto.getRandomValues(randomValues);
  let result = '';
  for (let i = 0; i < 8; i++) {
    result += chars[randomValues[i] % chars.length];
  }
  return 'SHOP-' + result;
}

// Web Audio API 기반 알림음 ("띵동!" / 경고음)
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

// 우측 상단 실시간 토스트 알림 배너
function showToastAlert(title, message, isSecret = false) {
  let container = document.getElementById('toastAlertContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastAlertContainer';
    container.style.cssText = 'position:fixed; top:82px; right:20px; z-index:9999; display:flex; flex-direction:column; gap:10px; max-width:340px;';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.style.cssText = isSecret
    ? 'background:#18181b; color:#fff; border:1px solid #ef4444; border-left:5px solid #ef4444; padding:14px 16px; border-radius:8px; box-shadow:0 10px 25px rgba(0,0,0,0.4); font-size:13px; line-height:1.5; animation:fadeIn 0.2s ease;'
    : 'background:#0f172a; color:#fff; border:1px solid #334155; border-left:5px solid #b48a3e; padding:14px 16px; border-radius:8px; box-shadow:0 10px 25px rgba(15,23,42,0.25); font-size:13px; line-height:1.5; animation:fadeIn 0.2s ease;';

  toast.innerHTML = `
    <div style="font-weight:800; font-size:14px; margin-bottom:4px; color:${isSecret ? '#f87171' : '#fbbf24'};">🔔 ${escapeHTML(title)}</div>
    <div style="color:#e2e8f0;">${message}</div>
  `;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, 6000);
}

// =========================================================
// 3. 초기화 및 이벤트 바인딩 + SUPABASE REALTIME 구독
// =========================================================
document.addEventListener('DOMContentLoaded', () => {
  bindEvents();
  fetchSurfaceData();
  setupRealtimeSubscriptions();
});

function setupRealtimeSubscriptions() {
  // 1) 일반 품목 시세/재고 실시간 반영
  db.channel('public:items')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, () => {
      fetchSurfaceData();
    })
    .subscribe();

  // 2) 실시간 거래 예약 신청 알림 (총괄 관리자 또는 해당 입점 상인에게만 알림)
  db.channel('public:orders')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (payload) => {
      fetchSurfaceData();
      if (payload.eventType === 'INSERT' && payload.new) {
        const ord = payload.new;
        const isTargetMerchant = state.currentMerchant && state.currentMerchant.shop_name === ord.shop;
        if (state.adminCodeToken || isTargetMerchant) {
          playAlertSound(false);
          showToastAlert(
            `신규 거래 예약 (${ord.shop})`,
            `<strong>${escapeHTML(ord.type)}</strong>: ${escapeHTML(ord.item_name)} (${Number(ord.qty)}개)<br>신청자: ${escapeHTML(ord.buyer)}`
          );
        }
      }
    })
    .subscribe();

  // 3) 신규 입점 문의 알림 (총괄 관리자 인증 시 즉시 알림 + 자동 갱신)
  db.channel('public:applies')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'applies' }, async (payload) => {
      if (state.adminCodeToken) {
        await fetchSurfaceData();
        if (payload.eventType === 'INSERT') {
          const shopName = payload.new?.shop_name || '신규 매장';
          const owner = payload.new?.owner || '신청자';
          playAlertSound(false);
          showToastAlert(
            '신규 입점 심사 신청 접수',
            `상호명: <strong>${escapeHTML(shopName)}</strong><br>대표자: ${escapeHTML(owner)}`
          );
        }
      }
    })
    .subscribe();


  // 4) 지하 물자 조달소 품목/로그 실시간 반영 (지하 관리자 인증 시 알림)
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
          `호출부호: <strong>${escapeHTML(lg.caller)}</strong><br>요청: ${escapeHTML(lg.item)}`,
          true
        );
      }
    })
    .subscribe();
}

function bindEvents() {
  // 층별 필터 버튼
  document.querySelectorAll('#surfaceNav .nav-btn[data-floor]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.currentFloor = btn.dataset.floor;
      document.querySelectorAll('#surfaceNav .nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderPublicItems();
    });
  });

  // 네비게이션 및 모달 닫기
  document.getElementById('navApplyBtn').addEventListener('click', () => {
    document.getElementById('applySection').scrollIntoView({ behavior: 'smooth' });
  });
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  // 비밀창고 로고 5회 클릭 진입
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

  // 관리자 및 상인 인증
  document.getElementById('adminNavBtn').addEventListener('click', handleAdminAuth);
  document.getElementById('logoutAdminBtn').addEventListener('click', () => {
    state.adminCodeToken = null;
    state.applies = [];
    renderAll();
  });
  document.getElementById('merchantNavBtn').addEventListener('click', () => {
    if (state.currentMerchant) {
      document.getElementById('merchantSection').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    document.getElementById('merchantCodeInput').value = '';
    document.getElementById('merchantModal').classList.add('show');
  });
  document.getElementById('loginMerchantBtn').addEventListener('click', (e) => withLock(e.target, loginMerchant));
  document.getElementById('logoutMerchantBtn').addEventListener('click', () => {
    state.currentMerchant = null;
    renderAll();
  });

  // 폼 제출 및 실시간 총금액 계산 이벤트
  document.getElementById('shopApplyForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withLock(e.submitter, () => submitShopApply(e.target));
  });
  document.getElementById('orderSubmitForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withLock(e.submitter, confirmOrderSubmit);
  });
  document.getElementById('orderType').addEventListener('change', updateOrderTotal);
  document.getElementById('orderQty').addEventListener('input', updateOrderTotal);

  document.getElementById('newItemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withLock(e.submitter, submitNewItem);
  });

  // 품목 추가 & 주문 비우기
  document.getElementById('adminAddItemBtn').addEventListener('click', () => openAddItemModal('백화점 직영'));
  document.getElementById('merchantAddItemBtn').addEventListener('click', () => openAddItemModal(state.currentMerchant.shop_name));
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

  // 비밀창고 이벤트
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
}

// =========================================================
// 4. 데이터 조회 (SUPABASE SELECT / RPC)
// =========================================================
async function fetchSurfaceData() {
  const [itemsRes, ordersRes, managersRes] = await Promise.all([
    db.from('items').select('*').order('id', { ascending: true }),
    db.from('orders').select('*').order('created_at', { ascending: false }),
    db.from('managers').select('*').order('id', { ascending: true })
  ]);

  if (itemsRes.data) state.items = itemsRes.data;
  if (ordersRes.data) state.orders = ordersRes.data;
  if (managersRes.data) state.managers = managersRes.data;

  if (state.adminCodeToken) {
    const { data } = await db.rpc('get_admin_applies', { p_admin_code: state.adminCodeToken });
    if (data) state.applies = data;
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

// =========================================================
// 5. 인증 로직 (서버 RPC 검증)
// =========================================================
async function handleAdminAuth() {
  if (state.adminCodeToken) {
    state.adminCodeToken = null;
    state.applies = [];
    renderAll();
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
  await fetchSurfaceData();
  showReceipt('총괄 관리자 인증 완료', '서버 보안 인증에 성공했습니다.<br>비공개 입점 신청 현황, 전체 시세 관리 및 <strong>실시간 거래 알림</strong>이 활성화되었습니다.');
}

async function loginMerchant() {
  const code = document.getElementById('merchantCodeInput').value.trim().toUpperCase();
  if (!code) return;

  const { data, error } = await db.rpc('verify_merchant_code', { p_shop_code: code });
  if (error || !data || data.length === 0) {
    alert('유효하지 않거나 아직 입점 승인되지 않은 상점 코드입니다.');
    return;
  }

  state.currentMerchant = data[0];
  closeModal('merchantModal');
  renderAll();
  showReceipt(
    '입점 상인 로그인 완료',
    `상호명: <strong>${escapeHTML(state.currentMerchant.shop_name)}</strong><br>발급코드: <strong>${escapeHTML(state.currentMerchant.code)}</strong><br>안내: 본인 매장으로 들어오는 <strong>실시간 거래 알림</strong>이 활성화되었습니다.`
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
  showReceipt('지하 관리자 인증 완료', '서버 보안 인증 완료.<br>지하 물자 통제, 암호화 조달 요청 로그 및 <strong>실시간 수신 알림</strong>이 활성화되었습니다.');
}

// =========================================================
// 6. 화면 렌더링 (XSS 안전 적용)
// =========================================================
function renderAll() {
  renderPublicItems();
  renderOrders();
  renderPublicManagers();
  renderAdminPanel();
  renderMerchantPanel();
}

function renderPublicItems() {
  const tbody = document.getElementById('publicItemTableBody');
  const filtered = state.currentFloor === 'ALL'
    ? state.items
    : state.items.filter(i => i.floor === state.currentFloor);

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#64748b; padding:24px;">등록된 취급 품목이 없습니다.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(item => `
    <tr>
      <td><span class="badge badge-floor">${escapeHTML(item.floor)}</span></td>
      <td><span class="badge ${item.shop === '백화점 직영' ? 'badge-direct' : 'badge-shop'}">${escapeHTML(item.shop)}</span></td>
      <td><strong>${escapeHTML(item.name)}</strong></td>
      <td style="color:#475569;">${escapeHTML(item.description)}</td>
      <td>${Number(item.buy_price).toLocaleString()}원</td>
      <td><strong>${Number(item.sell_price).toLocaleString()}원</strong></td>
      <td>${Number(item.stock)}개</td>
      <td>
        <button class="btn btn-dark btn-sm" onclick="openOrderModal(${Number(item.id)})">거래 예약</button>
      </td>
    </tr>
  `).join('');
}

function renderOrders() {
  const activeTbody = document.getElementById('orderTableBody');
  const completedTbody = document.getElementById('completedOrderTableBody');
  const clearBtn = document.getElementById('clearOrdersBtn');
  const clearCompBtn = document.getElementById('clearCompletedOrdersBtn');

  if (state.adminCodeToken) {
    clearBtn.classList.remove('hidden');
    if (clearCompBtn) clearCompBtn.classList.remove('hidden');
  } else {
    clearBtn.classList.add('hidden');
    if (clearCompBtn) clearCompBtn.classList.add('hidden');
  }

  const getOrderTotal = (ord) => {
    if (Number(ord.total_price) > 0) return Number(ord.total_price);
    const matchedItem = state.items.find(i => i.shop === ord.shop && i.name === ord.item_name);
    if (!matchedItem) return 0;
    const unit = ord.type === '구매 신청' ? Number(matchedItem.sell_price) : Number(matchedItem.buy_price);
    return unit * Number(ord.qty);
  };

  const activeOrders = state.orders.filter(ord => ord.status !== '거래완료');
  const completedOrders = state.orders.filter(ord => ord.status === '거래완료');

  if (activeOrders.length === 0) {
    activeTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#64748b; padding:24px;">현재 접수된 일반 품목 거래 신청이 없습니다.</td></tr>`;
  } else {
    activeTbody.innerHTML = activeOrders.map(ord => {
      let statusBadge = `<span class="badge badge-wait">심사대기</span>`;
      if (ord.status === '거래승인') statusBadge = `<span class="badge badge-approved">거래승인</span>`;
      if (ord.status === '거절') statusBadge = `<span class="badge badge-rejected">거절</span>`;

      const canManage = state.adminCodeToken || (state.currentMerchant && state.currentMerchant.shop_name === ord.shop);
      let actionBtns = `<span style="color:#94a3b8; font-size:12px;">담당자 확인중</span>`;

      if (canManage) {
        const safeId = escapeHTML(ord.order_code);
        actionBtns = `
          <div style="display:flex; gap:4px; flex-wrap:wrap;">
            <button class="btn btn-green btn-sm" onclick="updateOrderStatus('${safeId}', '거래승인')">거래승인</button>
            <button class="btn btn-blue btn-sm" onclick="updateOrderStatus('${safeId}', '거래완료')">거래완료</button>
            <button class="btn btn-red btn-sm" onclick="updateOrderStatus('${safeId}', '거절')">거절</button>
          </div>
        `;
      }

      const displayTotal = getOrderTotal(ord);
      const handlerDisplay = ord.handler_name
        ? `<span class="badge badge-direct">${escapeHTML(ord.handler_name)}</span>`
        : `<span style="color:#94a3b8; font-size:12px;">미배정</span>`;

      return `
        <tr>
          <td><strong>${escapeHTML(ord.order_code)}</strong></td>
          <td><span class="badge ${ord.shop === '백화점 직영' ? 'badge-direct' : 'badge-shop'}">${escapeHTML(ord.shop)}</span></td>
          <td>${escapeHTML(ord.type)}</td>
          <td><strong>${escapeHTML(ord.item_name)}</strong> (${Number(ord.qty)}개)</td>
          <td><strong style="color:#059669;">${displayTotal.toLocaleString()}원</strong></td>
          <td>${escapeHTML(ord.buyer)}</td>
          <td>${handlerDisplay}</td>
          <td>${statusBadge}</td>
          <td>${actionBtns}</td>
        </tr>
      `;
    }).join('');
  }

  if (completedTbody) {
    if (completedOrders.length === 0) {
      completedTbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#64748b; padding:24px;">아직 완료된 거래 내역이 없습니다.</td></tr>`;
    } else {
      completedTbody.innerHTML = completedOrders.map(ord => {
        const displayTotal = getOrderTotal(ord);
               let handlerText = ord.handler_name || '';
        if (handlerText && state.managers.length > 0) {
          const matchedMgr = state.managers.find(m => handlerText.includes(m.name));
          if (matchedMgr && !handlerText.includes(matchedMgr.contact)) {
            handlerText = `${matchedMgr.name} (${matchedMgr.contact})`;
          }
        }
        const handlerDisplay = handlerText
          ? `<span class="badge badge-direct">${escapeHTML(handlerText)}</span>`
          : `<span style="color:#94a3b8; font-size:12px;">-</span>`;


        return `
          <tr>
            <td><strong>${escapeHTML(ord.order_code)}</strong></td>
            <td><span class="badge ${ord.shop === '백화점 직영' ? 'badge-direct' : 'badge-shop'}">${escapeHTML(ord.shop)}</span></td>
            <td>${escapeHTML(ord.type)}</td>
            <td><strong>${escapeHTML(ord.item_name)}</strong> (${Number(ord.qty)}개)</td>
            <td><strong style="color:#059669;">${displayTotal.toLocaleString()}원</strong></td>
            <td>${escapeHTML(ord.buyer)}</td>
            <td>${handlerDisplay}</td>
            <td><span class="badge badge-done">거래완료</span></td>
          </tr>
        `;
      }).join('');
    }
  }
}




function renderAdminPanel() {
  const section = document.getElementById('adminSection');
  const navBtn = document.getElementById('adminNavBtn');

  if (!state.adminCodeToken) {
    section.classList.add('hidden');
    navBtn.classList.remove('admin-active');
    navBtn.textContent = '관리자 설정';
    return;
  }

  section.classList.remove('hidden');
  navBtn.classList.add('admin-active');
  navBtn.textContent = '관리자 인증됨';

    const applyTbody = document.getElementById('adminApplyTableBody');
  const approvedTbody = document.getElementById('adminApprovedShopTableBody');

  const pendingApplies = state.applies.filter(app => app.status !== '입점승인');
  const approvedApplies = state.applies.filter(app => app.status === '입점승인');

  // 1. 심사대기 입점 신청서 렌더링
  if (pendingApplies.length === 0) {
    applyTbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#64748b; padding:20px;">심사 대기 중인 입점 신청서가 없습니다.</td></tr>`;
  } else {
    applyTbody.innerHTML = pendingApplies.map(app => {
      const safeCode = escapeHTML(app.apply_code);
      return `
        <tr>
          <td><strong>${safeCode}</strong></td>
          <td><strong>${escapeHTML(app.shop_name)}</strong></td>
          <td>${escapeHTML(app.owner)}<br><span style="font-size:12px; color:#64748b;">${escapeHTML(app.contact)}</span></td>
          <td>${escapeHTML(app.category)}</td>
          <td style="max-width:200px; font-size:13px;">${escapeHTML(app.note || '-')}</td>
          <td><code style="background:#f1f5f9; padding:3px 6px; border-radius:4px; font-weight:700;">${escapeHTML(app.code)}</code></td>
          <td><span class="badge badge-wait">심사대기</span></td>
          <td>
            <div style="display:flex; gap:4px;">
              <button class="btn btn-green btn-sm" onclick="updateApplyStatus('${safeCode}', '입점승인')">입점승인</button>
              <button class="btn btn-red btn-sm" onclick="updateApplyStatus('${safeCode}', '반려')">반려</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  // 2. 공식 입점 승인 매장 목록 렌더링 (승인 날짜 및 시간 표시)
  if (approvedTbody) {
    if (approvedApplies.length === 0) {
      approvedTbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#64748b; padding:20px;">현재 승인된 입점 매장이 없습니다.</td></tr>`;
    } else {
      approvedTbody.innerHTML = approvedApplies.map(app => {
        const safeCode = escapeHTML(app.apply_code);
        const approvedDate = app.approved_at
          ? new Date(app.approved_at).toLocaleString('ko-KR', {
              year: 'numeric', month: '2-digit', day: '2-digit',
              hour: '2-digit', minute: '2-digit'
            })
          : '기록 이전 승인';

        return `
          <tr>
            <td style="font-size:13px; color:#059669; font-weight:700;">${escapeHTML(approvedDate)}</td>
            <td><strong>${escapeHTML(app.shop_name)}</strong></td>
            <td>${escapeHTML(app.owner)}<br><span style="font-size:12px; color:#64748b;">${escapeHTML(app.contact)}</span></td>
            <td>${escapeHTML(app.category)}</td>
            <td><code style="background:#dcfce7; color:#166534; padding:4px 8px; border-radius:4px; font-weight:800;">${escapeHTML(app.code)}</code></td>
            <td>
              <button class="btn btn-red btn-sm" onclick="if(confirm('이 매장의 입점 권한을 해지(삭제)하시겠습니까?')) updateApplyStatus('${safeCode}', '퇴점삭제')">권한 해지</button>
            </td>
          </tr>
        `;
      }).join('');
    }
  }


  const itemTbody = document.getElementById('adminItemTableBody');
  itemTbody.innerHTML = state.items.map(item => `
    <tr>
      <td><span class="badge ${item.shop === '백화점 직영' ? 'badge-direct' : 'badge-shop'}">${escapeHTML(item.shop)}</span></td>
      <td>${escapeHTML(item.floor)}</td>
      <td><strong>${escapeHTML(item.name)}</strong></td>
      <td>${escapeHTML(item.description)}</td>
      <td><input type="number" class="inline-input" value="${Number(item.buy_price)}" onchange="editItemField(${Number(item.id)}, 'buy_price', this.value)" /></td>
      <td><input type="number" class="inline-input" value="${Number(item.sell_price)}" onchange="editItemField(${Number(item.id)}, 'sell_price', this.value)" /></td>
      <td><input type="number" class="inline-input" value="${Number(item.stock)}" onchange="editItemField(${Number(item.id)}, 'stock', this.value)" /></td>
      <td><button class="btn btn-red btn-sm" onclick="deleteItem(${Number(item.id)})">삭제</button></td>
    </tr>
  `).join('');
    const mgrTbody = document.getElementById('adminManagerTableBody');
  if (mgrTbody) {
    if (state.managers.length === 0) {
      mgrTbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:#64748b; padding:20px;">임명된 직영 담당자가 없습니다. 우측 상단 '+ 신규 담당자 임명' 버튼을 눌러 등록하세요.</td></tr>`;
    } else {
      mgrTbody.innerHTML = state.managers.map(mgr => {
        const regDate = mgr.created_at
          ? new Date(mgr.created_at).toLocaleDateString('ko-KR')
          : '-';
        const working = mgr.is_working !== false;
        const toggleBtn = working
          ? `<button class="btn btn-gray btn-sm" onclick="toggleManagerStatus(${Number(mgr.id)})">퇴근 처리</button>`
          : `<button class="btn btn-green btn-sm" onclick="toggleManagerStatus(${Number(mgr.id)})">출근 처리</button>`;

        return `
          <tr>
            <td style="font-size:13px; color:#64748b;">${escapeHTML(regDate)}</td>
            <td><span class="badge badge-direct">${escapeHTML(mgr.role)}</span></td>
            <td><strong>${escapeHTML(mgr.name)}</strong> ${working ? '<span class="badge badge-approved">근무중</span>' : '<span class="badge badge-rejected">퇴근</span>'}</td>
            <td>${escapeHTML(mgr.contact)}</td>
            <td>
              <div style="display:flex; gap:4px; flex-wrap:wrap;">
                ${toggleBtn}
                <button class="btn btn-red btn-sm" onclick="removeManager(${Number(mgr.id)}, '${escapeHTML(mgr.name)}')">해임</button>
              </div>
            </td>
          </tr>
        `;
      }).join('');

    }
  }

}
function renderPublicManagers() {
  const container = document.getElementById('publicManagerWidgetList');
  if (!container) return;

  if (state.managers.length === 0) {
    container.innerHTML = `<div style="text-align:center; color:#64748b; font-size:12px; padding:16px 0;">등록된 직영 담당자가 없습니다.</div>`;
    return;
  }

  // 근무 가능(출근) 담당자가 위쪽에 먼저 보이도록 정렬
  const sortedManagers = [...state.managers].sort((a, b) => {
    const aWork = a.is_working !== false ? 1 : 0;
    const bWork = b.is_working !== false ? 1 : 0;
    return bWork - aWork;
  });

  container.innerHTML = sortedManagers.map(mgr => {
    const working = mgr.is_working !== false;
    const statusBadge = working
      ? `<span class="badge badge-approved" style="font-size:11px; padding:2px 6px;">근무 가능</span>`
      : `<span class="badge badge-rejected" style="font-size:11px; padding:2px 6px;">퇴근</span>`;

    return `
      <div class="manager-widget-item" style="${working ? 'border-left: 3px solid #16a34a;' : 'opacity: 0.7;'}">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <strong style="font-size:13px; color:#0f172a;">${escapeHTML(mgr.name)}</strong>
          ${statusBadge}
        </div>
        <div style="font-size:11px; color:#b48a3e; font-weight:700; margin-bottom:2px;">${escapeHTML(mgr.role)}</div>
        <div style="font-size:12px; color:#475569; font-family:monospace;">📞 ${escapeHTML(mgr.contact)}</div>
      </div>
    `;
  }).join('');
}



async function addManager() {
  const name = prompt('임명할 담당자 성함 (닉네임 / 고유번호):');
  if (!name || !name.trim()) return;
  const role = prompt('직책 또는 담당 구역 (예: 총괄지배인, 1F 원자재 담당, 3F 명품관 매니저):', '백화점 직영 매니저');
  if (!role || !role.trim()) return;
  const contact = prompt('연락처 (디스코드 ID 또는 인게임 번호):');
  if (!contact || !contact.trim()) return;

  const { error } = await db.rpc('admin_add_manager', {
    p_admin_code: state.adminCodeToken,
    p_name: name.trim(),
    p_role: role.trim(),
    p_contact: contact.trim()
  });
  if (error) throw error;
  await fetchSurfaceData();
  showReceipt('신규 담당자 임명 완료', `직책: <strong>${escapeHTML(role)}</strong><br>성함: <strong>${escapeHTML(name)}</strong>`);
}

async function removeManager(id, name) {
  if (!confirm(`[${name}] 담당자를 정말 해임하시겠습니까?`)) return;
  const { error } = await db.rpc('admin_delete_manager', {
    p_admin_code: state.adminCodeToken,
    p_id: id
  });
  if (error) throw error;
  await fetchSurfaceData();
}

async function toggleManagerStatus(id) {
  const { error } = await db.rpc('admin_toggle_manager_status', {
    p_admin_code: state.adminCodeToken,
    p_id: id
  });
  if (error) {
    alert('상태 변경 실패: ' + error.message);
    return;
  }
  await fetchSurfaceData();
}

function renderMerchantPanel() {
  const section = document.getElementById('merchantSection');
  const navBtn = document.getElementById('merchantNavBtn');

  if (!state.currentMerchant) {
    section.classList.add('hidden');
    navBtn.classList.remove('merchant-active');
    navBtn.textContent = '상인 로그인';
    return;
  }

  section.classList.remove('hidden');
  navBtn.classList.add('merchant-active');
  navBtn.textContent = `${state.currentMerchant.shop_name} (${state.currentMerchant.code})`;
  document.getElementById('merchantPanelTitle').textContent = `🏪 [입점 상인 전용] ${state.currentMerchant.shop_name} (${state.currentMerchant.code}) 품목 및 재고 관리`;

  const myItems = state.items.filter(i => i.shop === state.currentMerchant.shop_name);
  const tbody = document.getElementById('merchantItemTableBody');

  if (myItems.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:#64748b; padding:20px;">등록된 매장 품목이 없습니다.</td></tr>`;
    return;
  }

  tbody.innerHTML = myItems.map(item => `
    <tr>
      <td>${escapeHTML(item.floor)}</td>
      <td><strong>${escapeHTML(item.name)}</strong></td>
      <td>${escapeHTML(item.description)}</td>
      <td><input type="number" class="inline-input" value="${Number(item.buy_price)}" onchange="editItemField(${Number(item.id)}, 'buy_price', this.value)" /></td>
      <td><input type="number" class="inline-input" value="${Number(item.sell_price)}" onchange="editItemField(${Number(item.id)}, 'sell_price', this.value)" /></td>
      <td><input type="number" class="inline-input" value="${Number(item.stock)}" onchange="editItemField(${Number(item.id)}, 'stock', this.value)" /></td>
      <td><button class="btn btn-red btn-sm" onclick="deleteItem(${Number(item.id)})">삭제</button></td>
    </tr>
  `).join('');
}

// =========================================================
// 7. DB 데이터 조작 함수 (INSERT / UPDATE / DELETE / RPC)
// =========================================================
async function submitShopApply(form) {
  const shopName = document.getElementById('applyShopName').value.trim();
  const owner = document.getElementById('applyOwner').value.trim();
  const category = document.getElementById('applyCategory').value;
  const contact = document.getElementById('applyContact').value.trim();
  const note = document.getElementById('applyNote').value.trim();

  const applyCode = 'ST-' + Math.floor(1000 + Math.random() * 9000);
  const shopCode = generateSecureShopCode();

  const { error } = await db.from('applies').insert([{
    apply_code: applyCode,
    shop_name: shopName,
    owner,
    category,
    contact,
    note,
    code: shopCode,
    status: '심사대기'
  }]);

  if (error) throw error;
  form.reset();
  if (state.adminCodeToken) await fetchSurfaceData();

  showReceipt(
    '입점 심사 신청서 접수 완료',
    `접수번호: <strong>${escapeHTML(applyCode)}</strong><br>상호명: <strong>${escapeHTML(shopName)}</strong><br>안내: 총괄 관리자 전용 패널로 비공개 전송되었습니다.`
  );
}

async function updateApplyStatus(applyCode, status) {
  const { error } = await db.rpc('admin_update_apply', {
    p_admin_code: state.adminCodeToken,
    p_apply_code: applyCode,
    p_status: status
  });
  if (error) throw error;
  await fetchSurfaceData();
  showReceipt(
    `입점 심사 [${escapeHTML(status)}] 처리`,
    `접수번호: <strong>${escapeHTML(applyCode)}</strong><br>처리결과: <strong>${status === '반려' ? '반려 (즉시 삭제됨)' : escapeHTML(status)}</strong>`
  );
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
  if (el) el.textContent = `${total.toLocaleString()}원`;
}

function openOrderModal(itemId) {
  state.selectedOrderItem = state.items.find(i => i.id === itemId);
  if (!state.selectedOrderItem) return;
  document.getElementById('orderModalItemInfo').textContent =
    `[${state.selectedOrderItem.shop}] ${state.selectedOrderItem.name} — 매입가 ${Number(state.selectedOrderItem.buy_price).toLocaleString()}원 / 판매가 ${Number(state.selectedOrderItem.sell_price).toLocaleString()}원`;
  document.getElementById('orderQty').value = 1;
  document.getElementById('orderBuyer').value = '';
  updateOrderTotal();
  document.getElementById('orderModal').classList.add('show');
}

async function confirmOrderSubmit() {
  if (!state.selectedOrderItem) return;
  const type = document.getElementById('orderType').value;
  const qty = parseInt(document.getElementById('orderQty').value, 10);
  const buyer = document.getElementById('orderBuyer').value.trim();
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
  closeModal('orderModal');
  await fetchSurfaceData();

  showReceipt(
    '일반 품목 거래 예약 완료',
    `거래번호: <strong>${escapeHTML(orderCode)}</strong><br>대상 매장: <strong>${escapeHTML(state.selectedOrderItem.shop)}</strong><br>품목/수량: <strong>${escapeHTML(state.selectedOrderItem.name)} (${qty}개)</strong><br>총 정산 금액: <strong style="color:#16a34a;">${totalAmount.toLocaleString()}원</strong>`
  );
}

let pendingAssignOrderCode = null;

async function updateOrderStatus(orderCode, status) {
  if (status === '거래완료') {
    const { error } = await db.rpc('complete_order_with_stock', { p_order_code: orderCode });
    if (error) {
      alert('거래완료 처리 실패: ' + error.message);
      return;
    }
    await fetchSurfaceData();
    showReceipt(
      '거래 완료 및 재고 자동 반영',
      `거래번호: <strong>${escapeHTML(orderCode)}</strong><br>안내: 거래 구분(구매/납품)에 따라 현재 재고가 자동으로 반영되었습니다.`
    );
    return;
  }

  if (status === '거래승인') {
    const targetOrder = state.orders.find(o => o.order_code === orderCode);
    if (targetOrder && targetOrder.shop === '백화점 직영') {
      if (state.managers.length === 0) {
        alert('등록된 직영 담당자가 없습니다. 먼저 관리자 패널에서 담당자를 임명해 주세요.');
        return;
      }
      pendingAssignOrderCode = orderCode;
      document.getElementById('assignOrderInfo').textContent =
        `거래번호: ${targetOrder.order_code} | ${targetOrder.item_name} (${targetOrder.qty}개) — 신청자: ${targetOrder.buyer}`;

      const selectEl = document.getElementById('assignManagerSelect');
      selectEl.innerHTML = state.managers.map(m => {
        return `<option value="${Number(m.id)}">[${escapeHTML(m.role)}] ${escapeHTML(m.name)} (${escapeHTML(m.contact)})</option>`;
      }).join('');


      document.getElementById('assignManagerModal').classList.add('show');
      return;
    }
  }

  let updatePayload = { status };
  if (status === '거래승인' && state.currentMerchant) {
    updatePayload.handler_name = state.currentMerchant.shop_name;
  }

  const { error } = await db.from('orders').update(updatePayload).eq('order_code', orderCode);
  if (error) {
    alert('상태 변경 실패: ' + error.message);
    return;
  }
  await fetchSurfaceData();
}

async function confirmAssignManager() {
  if (!pendingAssignOrderCode) return;
  const selectEl = document.getElementById('assignManagerSelect');
  const selectedId = Number(selectEl.value);
  const picked = state.managers.find(m => Number(m.id) === selectedId);
  const selectedHandler = picked
    ? `${picked.name} (${picked.contact})`
    : selectEl.options[selectEl.selectedIndex]?.text || '';

  if (!selectedHandler) return;

  const { error } = await db
    .from('orders')
    .update({ status: '거래승인', handler_name: selectedHandler })
    .eq('order_code', pendingAssignOrderCode);

  if (error) {
    alert('담당자 배정 실패: ' + error.message);
    return;
  }

  pendingAssignOrderCode = null;
  closeModal('assignManagerModal');
  await fetchSurfaceData();
}



async function clearAllOrders() {
  if (!confirm('진행 중인 거래 신청 내역을 모두 삭제하시겠습니까?')) return;
  const { error } = await db.from('orders').delete().neq('status', '거래완료');
  if (error) throw error;
  await fetchSurfaceData();
}

async function clearCompletedOrders() {
  if (!confirm('거래완료 현황 내역을 모두 삭제하시겠습니까?')) return;
  const { error } = await db.from('orders').delete().eq('status', '거래완료');
  if (error) throw error;
  await fetchSurfaceData();
}


function openAddItemModal(targetShop) {
  state.addItemTargetShop = targetShop;
  document.getElementById('addItemOwnerLabel').textContent = `등록 소속: ${targetShop}`;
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
  if (error) {
    alert('수정 실패: ' + error.message);
    return;
  }
  await fetchSurfaceData();
}

async function deleteItem(id) {
  if (!confirm('해당 품목을 삭제하시겠습니까?')) return;
  const { error } = await db.from('items').delete().eq('id', id);
  if (error) {
    alert('삭제 실패: ' + error.message);
    return;
  }
  await fetchSurfaceData();
}

// =========================================================
// 8. 지하 물자 조달소 (MURDERHELP) 로직
// =========================================================
function enterSecretMode() {
  document.body.classList.add('secret-mode');
  document.getElementById('surfaceView').classList.add('hidden');
  document.getElementById('surfaceNav').classList.add('hidden');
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
    pubTbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:#71717a; padding:20px;">현재 조달 가능한 특수 물자가 없습니다.</td></tr>`;
  } else {
    pubTbody.innerHTML = state.secretItems.map(it => `
      <tr>
        <td><span class="badge badge-rejected">${escapeHTML(it.grade)}</span></td>
        <td><strong>${escapeHTML(it.name)}</strong></td>
        <td style="color:#a1a1aa;">${escapeHTML(it.description)}</td>
        <td><strong>${Number(it.price).toLocaleString()}원</strong></td>
        <td>${Number(it.stock)}개</td>
      </tr>
    `).join('');
  }

  if (state.secretAdminToken) {
    const adminItemTbody = document.getElementById('secretAdminItemTableBody');
    adminItemTbody.innerHTML = state.secretItems.map(it => `
      <tr>
        <td><span class="badge badge-rejected">${escapeHTML(it.grade)}</span></td>
        <td><strong>${escapeHTML(it.name)}</strong></td>
        <td style="color:#a1a1aa;">${escapeHTML(it.description)}</td>
        <td><input type="number" class="inline-input" value="${Number(it.price)}" onchange="editSecretField(${Number(it.id)}, 'price', this.value)" /></td>
        <td><input type="number" class="inline-input" value="${Number(it.stock)}" onchange="editSecretField(${Number(it.id)}, 'stock', this.value)" /></td>
        <td><button class="btn btn-red btn-sm" onclick="deleteSecretItem(${Number(it.id)})">파기</button></td>
      </tr>
    `).join('');

    const logTbody = document.getElementById('secretLogTableBody');
    if (state.secretLogs.length === 0) {
      logTbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:#71717a; padding:20px;">기록된 암호화 조달 로그가 없습니다.</td></tr>`;
    } else {
      logTbody.innerHTML = state.secretLogs.map(lg => `
        <tr>
          <td style="font-family:monospace; color:#f87171;">${escapeHTML(lg.log_code)}</td>
          <td><strong>${escapeHTML(lg.caller)}</strong></td>
          <td>${escapeHTML(lg.item)}</td>
          <td>${escapeHTML(lg.drop_location)}</td>
          <td><span class="badge badge-approved">전송완료</span></td>
        </tr>
      `).join('');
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
  showReceipt('암호화 전문 전송 완료', `로그 ID: <strong>${escapeHTML(log_code)}</strong><br>호출부호: ${escapeHTML(caller)}`);
}

async function clearSecretLogs() {
  if (!confirm('모든 암호화 조달 로그를 영구 파기하시겠습니까?')) return;
  const { error } = await db.rpc('admin_clear_secret_logs', { p_admin_code: state.secretAdminToken });
  if (error) throw error;
  await fetchSurfaceData();
}

// =========================================================
// 9. 모달 공통 함수
// =========================================================
function showReceipt(title, htmlContent) {
  document.getElementById('receiptTitle').textContent = title;
  document.getElementById('receiptContent').innerHTML = htmlContent;
  document.getElementById('receiptModal').classList.add('show');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('show');
}
