(function () {
  if (window.__otaModuleLoaded) return;
  window.__otaModuleLoaded = true;

  const LS_VER_KEY = 'plw_ota_applied_version';
  const CHECK_INTERVAL_MS = 5 * 60 * 1000;
  let lastCheckAt = 0;
  let checking = false;
  let pendingBundle = null;
  let otaConfig = null;

  function isNativeApk() {
    try {
      const cap = window.Capacitor;
      if (!cap) return false;
      if (typeof cap.isNativePlatform === 'function') return Boolean(cap.isNativePlatform());
      if (typeof cap.getPlatform === 'function') return cap.getPlatform() !== 'web';
    } catch {}
    return false;
  }

  function getUpdater() {
    try {
      return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorUpdater) || null;
    } catch {
      return null;
    }
  }

  function compareVer(a, b) {
    const pa = String(a || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const x = pa[i] || 0;
      const y = pb[i] || 0;
      if (x > y) return 1;
      if (x < y) return -1;
    }
    return 0;
  }

  async function loadOtaConfig() {
    if (otaConfig) return otaConfig;
    try {
      const res = await fetch('./ota-config.json?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && data.repo) {
          otaConfig = data;
          return otaConfig;
        }
      }
    } catch {}
    return null;
  }

  function showUpdatePill(bundle, version) {
    if (document.getElementById('plw-ota-pill')) return;
    const pill = document.createElement('div');
    pill.id = 'plw-ota-pill';
    pill.style.cssText = [
      'position:fixed', 'left:14px', 'right:14px', 'bottom:76px', 'z-index:10099',
      'max-width:420px', 'margin:0 auto', 'padding:10px 14px', 'border-radius:13px',
      'background:#062C54', 'color:#FFFFFF', 'display:flex', 'align-items:center',
      'justify-content:space-between', 'gap:10px', 'font-family:Poppins,sans-serif',
      'font-size:12.5px', 'font-weight:600', 'box-shadow:0 10px 28px rgba(6,44,84,0.34)',
      'border:1px solid rgba(255,255,255,0.16)'
    ].join(';');
    pill.innerHTML = `
      <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">✨ Update v${String(version).replace(/</g, '')} ready</span>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
        <button type="button" id="plw-ota-apply" style="border:none;border-radius:8px;padding:6px 12px;background:#FF5714;color:#FFFFFF;font-family:inherit;font-size:11.5px;font-weight:700;cursor:pointer;">Apply Now</button>
        <button type="button" id="plw-ota-later" style="border:none;background:rgba(255,255,255,0.14);color:#FFFFFF;border-radius:8px;width:28px;height:28px;font-size:12px;font-weight:700;cursor:pointer;">✕</button>
      </div>
    `;
    document.body.appendChild(pill);

    pill.querySelector('#plw-ota-later').onclick = () => pill.remove();
    pill.querySelector('#plw-ota-apply').onclick = async () => {
      const btn = pill.querySelector('#plw-ota-apply');
      if (btn) { btn.disabled = true; btn.textContent = 'Updating...'; }
      try {
        const updater = getUpdater();
        if (updater && bundle && bundle.id) {
          await updater.set({ id: bundle.id });
        }
      } catch {
        pill.remove();
      }
    };
  }

  async function checkForOtaUpdate(force = false) {
    if (!isNativeApk()) return { status: 'not_native' };
    const updater = getUpdater();
    if (!updater) return { status: 'no_plugin' };
    if (navigator.onLine === false) return { status: 'offline' };
    if (checking) return { status: 'busy' };
    if (!force && (Date.now() - lastCheckAt) < CHECK_INTERVAL_MS) return { status: 'throttled' };

    checking = true;
    lastCheckAt = Date.now();
    try {
      const cfg = await loadOtaConfig();
      if (!cfg || !cfg.repo) return { status: 'no_config' };

      let currentVer = cfg.version || '1.0.0';
      try {
        const cur = await updater.current();
        if (cur && cur.bundle && cur.bundle.version && cur.bundle.version !== 'builtin') {
          currentVer = cur.bundle.version;
        }
      } catch {}
      const storedVer = localStorage.getItem(LS_VER_KEY);
      if (storedVer && compareVer(storedVer, currentVer) > 0) {
        currentVer = storedVer;
      }

      const manifestUrl = `https://github.com/${cfg.repo}/releases/download/ota-latest/ota-version.json?t=${Date.now()}`;
      const res = await fetch(manifestUrl, { cache: 'no-store' });
      if (!res.ok) return { status: 'no_release' };
      const remote = await res.json();
      if (!remote || !remote.version || !remote.url) return { status: 'invalid_manifest' };

      if (compareVer(remote.version, currentVer) <= 0) {
        return { status: 'up_to_date', version: currentVer };
      }

      if (pendingBundle && pendingBundle.version === remote.version) {
        showUpdatePill(pendingBundle, remote.version);
        return { status: 'ready', version: remote.version };
      }

      const bundle = await updater.download({
        url: remote.url,
        version: String(remote.version)
      });
      if (!bundle || !bundle.id) return { status: 'download_failed' };

      pendingBundle = bundle;
      try { localStorage.setItem(LS_VER_KEY, String(remote.version)); } catch {}

      // Queue for next app restart so it applies automatically even if user doesn't tap Apply Now
      if (typeof updater.next === 'function') {
        try { await updater.next({ id: bundle.id }); } catch {}
      }

      showUpdatePill(bundle, remote.version);
      return { status: 'downloaded', version: remote.version };
    } catch {
      return { status: 'error' };
    } finally {
      checking = false;
    }
  }

  async function initOta() {
    if (!isNativeApk()) return;
    const updater = getUpdater();
    if (!updater) return;
    try {
      await updater.notifyAppReady();
    } catch {}
    setTimeout(() => checkForOtaUpdate(false), 3500);
  }

  window.AppOTA = {
    checkNow: () => checkForOtaUpdate(true),
    getPending: () => pendingBundle
  };

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkForOtaUpdate(false);
  });
  window.addEventListener('online', () => {
    setTimeout(() => checkForOtaUpdate(false), 2000);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initOta);
  } else {
    initOta();
  }
})();
