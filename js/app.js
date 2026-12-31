window.AppUser = null;
let rrPinBuffer = '';

window.AppActions = {
  _handlers: {},
  register(actionName, fn) { this._handlers[actionName] = fn; },
  trigger(actionName, payload = {}) {
    if (typeof this._handlers[actionName] === 'function') {
      this._handlers[actionName](payload);
    } else {
      showToast(`Module not added yet: "${actionName}"`);
    }
  },
  openScreen(htmlContent) {
    const el = document.getElementById('module-screen');
    el.innerHTML = htmlContent;
    el.classList.remove('hidden');
  },
  closeScreen() {
    const el = document.getElementById('module-screen');
    el.classList.add('hidden');
    el.innerHTML = '';
  }
};

let toastTimer;
function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

const loginScreen = document.getElementById('login-screen');
const appShell = document.getElementById('app-shell');
const loginError = document.getElementById('login-error');
const loginUserInput = document.getElementById('login-user');

function renderPinDots() {
  const container = document.getElementById('rr-pin-dots');
  if (!container) return;
  const needed = Math.max(6, rrPinBuffer.length);
  while (container.children.length < needed) {
    const sp = document.createElement('span');
    sp.className = 'pin-dot-item';
    container.appendChild(sp);
  }
  while (container.children.length > needed) {
    container.removeChild(container.lastElementChild);
  }
  Array.from(container.children).forEach((d, idx) => {
    d.classList.toggle('filled', idx < rrPinBuffer.length);
  });
}

window.getKeypadPin = function () {
  return rrPinBuffer;
};

window.clearKeypadPin = function () {
  rrPinBuffer = '';
  renderPinDots();
};

window.rrPressKey = function (digit) {
  if (rrPinBuffer.length >= 12) return;
  rrPinBuffer += String(digit);
  if (loginError) loginError.classList.add('hidden');
  renderPinDots();
};

window.rrBackspace = function () {
  rrPinBuffer = rrPinBuffer.slice(0, -1);
  renderPinDots();
};

window.rrClearPin = function () {
  rrPinBuffer = '';
  renderPinDots();
};

if (loginUserInput) {
  loginUserInput.addEventListener('input', () => {
    const pos = loginUserInput.selectionStart;
    loginUserInput.value = loginUserInput.value.toUpperCase();
    try { loginUserInput.setSelectionRange(pos, pos); } catch {}
  });
}

function enterApp(userObj) {
  window.AppUser = userObj;
  try { localStorage.setItem('avm_user', JSON.stringify(userObj)); } catch {}
  const banner = document.getElementById('role-banner-text');
  if (banner) {
    const nm = userObj.name || userObj.displayName || '';
    if (userObj.role === 'Owner') {
      banner.innerHTML = nm && nm.toUpperCase() !== 'OWNER'
        ? `You're now logged in as <strong>Owner</strong> (${nm.toUpperCase()})`
        : `You're now logged in as <strong>Owner</strong>`;
    } else {
      banner.innerHTML = nm
        ? `You're now logged in as <strong>${userObj.role}</strong> (${nm.toUpperCase()})`
        : `You're now logged in as <strong>${userObj.role}</strong>`;
    }
  }
  if (loginScreen) loginScreen.classList.add('hidden');
  if (appShell) appShell.classList.remove('hidden');

  if (window.AppRoles && typeof window.AppRoles.apply === 'function') {
    window.AppRoles.apply();
  }
  if (userObj.role === 'Rider' || userObj.role === 'Worker') {
    const trkBtn = document.querySelector('.nav-btn[data-tab="tab-tracker"]');
    if (trkBtn) trkBtn.click();
  }
  if (window.AppTracker && typeof window.AppTracker.onRoleChange === 'function') {
    window.AppTracker.onRoleChange(userObj);
  }
}

window.AppSession = { enterApp };

const logoutBtn = document.getElementById('logout-btn');
if (logoutBtn) {
  logoutBtn.addEventListener('click', () => {
    try {
      localStorage.removeItem('avm_user');
      localStorage.removeItem('avm_custom_session_v1');
    } catch {}
    window.AppUser = null;
    window.clearKeypadPin();
    if (window.AppTracker && typeof window.AppTracker.onLogout === 'function') {
      window.AppTracker.onLogout();
    }
    if (appShell) appShell.classList.add('hidden');
    if (loginScreen) loginScreen.classList.remove('hidden');
  });
}

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active'));
    btn.classList.add('active');
    const targetTab = document.getElementById(btn.dataset.tab);
    if (targetTab) targetTab.classList.add('active');
    if (btn.dataset.tab === 'tab-tracker' && window.AppTracker && typeof window.AppTracker.onTabOpen === 'function') {
      window.AppTracker.onTabOpen();
    }
  });
});

document.querySelectorAll('.pill-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const targetSub = btn.dataset.subtab;
    document.querySelectorAll('.pill-btn').forEach(b => b.classList.toggle('active', b === btn));
    requestAnimationFrame(() => {
      document.querySelectorAll('.subtab-view').forEach(v => v.classList.remove('active'));
      const sub = document.getElementById('subtab-' + targetSub);
      if (sub) sub.classList.add('active');
      if (targetSub === 'verify' && window.AppVerifyPayments && typeof window.AppVerifyPayments.render === 'function') {
        window.AppVerifyPayments.render();
      }
    });
  });
});

document.querySelectorAll('.accordion-trigger').forEach(btn => {
  btn.addEventListener('click', () => btn.closest('.menu-group').classList.toggle('open'));
});

document.querySelectorAll('[data-sheet]').forEach(btn => {
  btn.addEventListener('click', () => document.getElementById(btn.dataset.sheet).classList.add('open'));
});

document.querySelectorAll('.sheet-backdrop').forEach(backdrop => {
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close-sheet]')) {
      backdrop.classList.remove('open');
    }
  });
});

document.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const parentSheet = target.closest('.sheet-backdrop');
  if (parentSheet) parentSheet.classList.remove('open');
  AppActions.trigger(target.dataset.action, { id: target.dataset.id || null, element: target });
});

// =========================================================
// GLOBAL ANDROID / HARDWARE BACK BUTTON NAVIGATION
// Step-by-step back: Keyboard -> Top Modal -> Sheet -> Inner Picker ->
// Module Screen (Party Detail, Bill Detail, POS, Settings, Reports, etc.) ->
// Parties/Verify Subtab -> Transactions Subtab -> Other Nav Tab -> Home ->
// Double-press to exit.
// Works natively via @capacitor/app AND via popstate fallback on web/PWA.
// =========================================================
(function initGlobalBackNavigation() {
  let lastExitPressAt = 0;

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    return true;
  }

  function dismissKeyboardIfFocused() {
    const ae = document.activeElement;
    if (!ae || ae === document.body || ae === document.documentElement) return false;
    const tag = (ae.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable) {
      try { ae.blur(); } catch {}
      return true;
    }
    if (tag === 'INPUT') {
      const tp = (ae.type || 'text').toLowerCase();
      const nonText = ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'range', 'color', 'hidden', 'image'];
      if (!nonText.includes(tp)) {
        try { ae.blur(); } catch {}
        return true;
      }
    }
    return false;
  }

  function closeDynamicModal(modalEl) {
    if (!modalEl) return false;
    const buttons = Array.from(modalEl.querySelectorAll('button'));
    const closeBtn = buttons.find((b) => {
      if (b.disabled) return false;
      if (b.matches('[data-close], [data-dismiss], [data-close-sheet], .modal-close, .close-btn, .sheet-close')) return true;
      const id = (b.id || '').toLowerCase();
      if (/(^|-)(x|close|cancel|no)$/.test(id)) return true;
      const txt = (b.textContent || '').trim().toLowerCase();
      return txt === '✕' || txt === '×' || txt === 'close' || txt === 'cancel';
    });
    if (closeBtn) {
      closeBtn.click();
      return true;
    }
    try { modalEl.remove(); } catch {}
    return true;
  }

  function closeTopOverlay() {
    // 1. Dynamic modal backdrops (choose the last/topmost visible one)
    const modalSel = '.logo-modal-bg, .pt-modal-bg, .rep-modal-bg, .st-modal-bg, .pb-modal-bg, .pos-modal-bg, .p-modal-bg, .ie-modal-bg';
    const openModals = Array.from(document.querySelectorAll(modalSel)).filter(isVisible);
    if (openModals.length) {
      openModals.sort((a, b) => {
        const za = parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
        const zb = parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
        return za - zb;
      });
      return closeDynamicModal(openModals[openModals.length - 1]);
    }

    // 2. Tracker modals
    const trkClosers = [
      ['trk-qr-modal', () => window.AppTracker && window.AppTracker.closeQr && window.AppTracker.closeQr()],
      ['trk-staff-modal', () => window.AppTracker && window.AppTracker.closeStaffAccessModal && window.AppTracker.closeStaffAccessModal()],
      ['trk-gps-modal', () => window.AppTracker && window.AppTracker.closeGpsModal && window.AppTracker.closeGpsModal()],
      ['trk-pay-modal', () => window.AppTracker && window.AppTracker.closePayModal && window.AppTracker.closePayModal()]
    ];
    for (const [id, fn] of trkClosers) {
      const el = document.getElementById(id);
      if (el && el.classList.contains('open')) {
        try { fn(); } catch { el.classList.remove('open'); }
        return true;
      }
    }

    // 3. Bottom sheets
    const openSheets = Array.from(document.querySelectorAll('.sheet-backdrop.open'));
    if (openSheets.length) {
      openSheets[openSheets.length - 1].classList.remove('open');
      return true;
    }

    return false;
  }

  function handleGlobalBack(source) {
    // 0. If offline lock overlay is active, block navigation until internet is back
    const offLock = document.getElementById('net-offline-lock');
    if (offLock && offLock.classList.contains('is-open')) {
      if (typeof showToast === 'function') showToast('Please switch ON internet to continue');
      return true;
    }
    // 1. Dismiss keyboard if an input is focused (native hardware back)
    if (source === 'native' && dismissKeyboardIfFocused()) return true;

    // 2. Close topmost modal / tracker overlay / sheet
    if (closeTopOverlay()) return true;

    // 3. Full-screen module screen (Party Detail, Bill Detail, POS Form, Settings, Reports, DC Lots, etc.)
    const mod = document.getElementById('module-screen');
    if (mod && !mod.classList.contains('hidden')) {
      // Inner pickers first (POS item selector overlay, Customer merge view)
      const fsBack = mod.querySelector('#fs-back');
      if (fsBack && isVisible(fsBack)) { fsBack.click(); return true; }
      const cmBack = mod.querySelector('#cm-back');
      if (cmBack && isVisible(cmBack)) { cmBack.click(); return true; }

      // POS form back button respects unsaved-changes leave guard
      const posForm = mod.querySelector('#pos-form');
      const posBack = mod.querySelector('#pos-back-btn');
      if (posForm && posBack && isVisible(posBack)) { posBack.click(); return true; }

      // Standard module back button (clears activePartyId / activeTxnId / etc. properly)
      const modBack = Array.from(mod.querySelectorAll('.mod-back')).find(isVisible);
      if (modBack) { modBack.click(); return true; }

      AppActions.closeScreen();
      return true;
    }

    // 4. Inside app shell: navigate back subtab / tab before exiting
    const shell = document.getElementById('app-shell');
    const login = document.getElementById('login-screen');
    const loggedIn = shell && !shell.classList.contains('hidden') && (!login || login.classList.contains('hidden'));

    if (loggedIn) {
      const activeTab = document.querySelector('.tab-view.active');
      const activeTabId = activeTab ? activeTab.id : '';

      // If on Home -> Parties / Verify subtab, go directly back to Transactions subtab
      if (activeTabId === 'tab-home') {
        const activePill = document.querySelector('.pill-btn.active');
        if (activePill && activePill.dataset.subtab && activePill.dataset.subtab !== 'txn') {
          const txnPill = document.querySelector('.pill-btn[data-subtab="txn"]');
          if (txnPill) {
            txnPill.click();
            return true;
          }
        }
      } else {
        // If on Dashboard / Items / Tracker / Menu and Home tab is allowed, go back to Home tab
        const homeNav = document.querySelector('.nav-btn[data-tab="tab-home"]');
        if (homeNav && isVisible(homeNav)) {
          homeNav.click();
          return true;
        }
      }
    }

    // 5. At root: require double-press within 2 seconds to exit
    const now = Date.now();
    if (now - lastExitPressAt < 2000) {
      const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (capApp && typeof capApp.exitApp === 'function') {
        capApp.exitApp();
      }
      return false;
    }
    lastExitPressAt = now;
    if (typeof showToast === 'function') showToast('Press back again to exit');
    return true;
  }

  window.AppBack = { handle: handleGlobalBack };

  // Wire Capacitor native hardware back button (Android APK)
  let nativeRegistered = false;
  function tryRegisterNativeBack() {
    if (nativeRegistered) return true;
    const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (capApp && typeof capApp.addListener === 'function') {
      nativeRegistered = true;
      try {
        capApp.addListener('backButton', () => {
          handleGlobalBack('native');
        });
      } catch {}
      return true;
    }
    return false;
  }

  tryRegisterNativeBack();

  // Fallback for browser / PWA / WebViews without @capacitor/app plugin
  if (!nativeRegistered) {
    try { history.pushState({ plwBackGuard: true }, ''); } catch {}
    window.addEventListener('popstate', () => {
      if (tryRegisterNativeBack()) return;
      // Let pos.js handle its own unsaved-changes leave guard when POS form is mounted
      if (document.getElementById('pos-form')) return;
      const consumed = handleGlobalBack('popstate');
      if (consumed) {
        try { history.pushState({ plwBackGuard: true }, ''); } catch {}
      }
    });
  }
})();


// =========================================================
// STRICT INTERNET-REQUIRED BLOCKER
// Locks the app whenever internet is OFF (on startup or mid-session)
// to prevent offline billing & duplicate token numbers across devices.
// =========================================================
(function initStrictOnlineGuard() {
  if (window.__strictOnlineGuardLoaded) return;
  window.__strictOnlineGuardLoaded = true;

  if (!document.getElementById('net-offline-lock-css')) {
    const st = document.createElement('style');
    st.id = 'net-offline-lock-css';
    st.textContent = `
      .net-offline-lock {
        position: fixed; inset: 0; z-index: 999999;
        background: rgba(6, 44, 84, 0.88);
        backdrop-filter: blur(6px);
        display: none; align-items: center; justify-content: center;
        padding: 20px; box-sizing: border-box;
      }
      .net-offline-lock.is-open { display: flex; }
      .net-offline-card {
        width: 100%; max-width: 340px; background: #ffffff;
        border-radius: 20px; padding: 24px 20px 20px;
        text-align: center; border-top: 5px solid #E11D48;
        box-shadow: 0 24px 56px rgba(6, 44, 84, 0.42);
        font-family: 'Poppins', system-ui, -apple-system, sans-serif;
      }
      .net-offline-ico {
        width: 58px; height: 58px; margin: 0 auto 12px; border-radius: 50%;
        background: #FFF1F2; border: 2px solid #FDA4AF; color: #BE123C;
        display: flex; align-items: center; justify-content: center;
      }
      .net-offline-card h3 {
        margin: 0 0 8px; font-size: 17.5px; font-weight: 700; color: #BE123C;
      }
      .net-offline-card p {
        margin: 0 0 16px; font-size: 13px; color: #475569; line-height: 1.5;
      }
      .net-offline-retry {
        width: 100%; height: 44px; border: none; border-radius: 12px;
        background: linear-gradient(135deg, #FF5714 0%, #E04306 100%);
        color: #ffffff; font-family: inherit; font-size: 14px; font-weight: 700;
        cursor: pointer; box-shadow: 0 6px 16px rgba(255, 87, 20, 0.30);
      }
      .net-offline-retry:active { transform: scale(0.97); }
      .net-offline-note {
        margin-top: 10px; font-size: 11px; color: #64748B; font-weight: 600;
      }
    `;
    document.head.appendChild(st);
  }

  let wasOffline = false;

  function ensureOverlay() {
    let el = document.getElementById('net-offline-lock');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'net-offline-lock';
    el.className = 'net-offline-lock';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `
      <div class="net-offline-card">
        <div class="net-offline-ico">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="1" y1="1" x2="23" y2="23"/>
            <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/>
            <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/>
            <path d="M10.71 5.05A16 16 0 0 1 22.58 9"/>
            <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/>
            <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
            <line x1="12" y1="20" x2="12.01" y2="20"/>
          </svg>
        </div>
        <h3>No Internet Connection</h3>
        <p>App is not working without internet. Please <strong>switch ON Mobile Data or Wi-Fi</strong> to continue billing and avoid duplicate tokens.</p>
        <button type="button" class="net-offline-retry" id="net-offline-retry-btn">Check Connection</button>
        <div class="net-offline-note" id="net-offline-status">Waiting for internet...</div>
      </div>
    `;
    document.body.appendChild(el);
    const btn = el.querySelector('#net-offline-retry-btn');
    if (btn) {
      btn.onclick = () => {
        const ok = syncOfflineLock(true);
        const stEl = el.querySelector('#net-offline-status');
        if (!ok) {
          if (stEl) stEl.textContent = 'Still offline — please turn ON internet first.';
          if (typeof showToast === 'function') showToast('Internet is still OFF');
        }
      };
    }
    return el;
  }

  function syncOfflineLock(fromUser = false) {
    const online = navigator.onLine !== false;
    const el = ensureOverlay();
    if (!online) {
      if (!wasOffline) {
        wasOffline = true;
        if (typeof showToast === 'function') showToast('Internet OFF — please turn on internet');
      }
      el.classList.add('is-open');
      return false;
    }
    if (wasOffline || el.classList.contains('is-open')) {
      wasOffline = false;
      el.classList.remove('is-open');
      const stEl = el.querySelector('#net-offline-status');
      if (stEl) stEl.textContent = 'Waiting for internet...';
      if (typeof showToast === 'function') showToast('Internet connected ✓');
    }
    return true;
  }

  window.AppOnlineGuard = {
    isOnline: () => navigator.onLine !== false,
    check: () => syncOfflineLock(false)
  };

  window.addEventListener('offline', () => syncOfflineLock(false));
  window.addEventListener('online', () => syncOfflineLock(false));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncOfflineLock(false);
  });
  setInterval(() => syncOfflineLock(false), 3000);

  // Check immediately on app load (even on Login screen)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => syncOfflineLock(false));
  } else {
    syncOfflineLock(false);
  }
})();
