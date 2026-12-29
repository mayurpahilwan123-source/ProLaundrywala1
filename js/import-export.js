(function () {
  if (window.__importExportLoaded) return;
  window.__importExportLoaded = true;

  if (!window.AppDB || !AppDB.db || !AppDB.collections) return;

  window.AppParties = window.AppParties || [];
  window.AppTxns = window.AppTxns || [];
  window.AppItems = window.AppItems || [];

  const DEFAULT_DISPATCH_PATH = 'artifacts/plw-dispatch-v1/public/data/customers';
  const PROBE_PATHS = [
    'artifacts/plw-dispatch-v1/public/data/customers',
    'artifacts/plw-dispatch-v1/public/customers',
    'artifacts/plw-dispatch-v1/public/data/parties',
    'artifacts/plw-dispatch-v1/public/data/clients',
    'artifacts/plw-dispatch-v1/public/data/users'
  ];

  const state = {
    metaLoaded: false,
    partiesLoaded: false,
    latestParties: [],
    dispatchLoaded: false,
    dispatchPath: DEFAULT_DISPATCH_PATH,
    autoSync: true,
    pushToDispatch: true,
    pushing: false,
    seenIds: new Set(),
    dispatchDocs: [],
    dispatchError: '',
    lastSyncedAt: '',
    syncing: false,
    probeDone: false,
    unsubDispatch: null,
    activeTab: 'contacts',
    modalOpen: false
  };

  // --- Shared helpers ---
  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function caps(str) {
    return String(str == null ? '' : str).toUpperCase();
  }
  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }
  function fmtRs(n) {
    return '₹ ' + Math.abs(round2(n)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function normPhoneKey(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    if (d.length >= 10) return d.slice(-10);
    return d.length >= 7 ? d : '';
  }
  function cleanPhoneDisplay(phone) {
    const raw = String(phone || '').trim();
    if (!raw) return '';
    const d = raw.replace(/\D/g, '');
    if (d.length === 10) return d;
    if (d.length === 12 && d.startsWith('91')) return d.slice(2);
    if (d.length === 11 && d.startsWith('0')) return d.slice(1);
    return d.length >= 7 ? d : '';
  }
  function normNameKey(name) {
    return caps(name).replace(/\s+/g, ' ').trim();
  }
  function hasAvmPrefix(name) {
    return /^AVM(?:[\s._-]*2)?(?:[\s._-]*C)?[\s._-]+\S/i.test(String(name || '').trim());
  }
  function stripAvmPrefix(name) {
    return stripCustomPrefixes(name, parsePrefixList('AVMC, AVM C, AVM 2 C, AVM 2, AVM2, AVM'));
  }

  // --- Custom Prefix Stripper + Exact-Name Auto-Club Helpers ---
  const DEFAULT_IMPORT_PREFIXES = 'AVMC, AVM C, AVM 2 C, AVM 2, AVM2, AVM, ACM C, C, HDFC';
  const pxState = {
    rawInput: DEFAULT_IMPORT_PREFIXES,
    preview: null,   // { prefixes, clubGroups, renameOnly, totalAffected }
    subTab: 'CLUB'   // 'CLUB' | 'RENAME'
  };

  function escapeRegex(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  function parsePrefixList(raw) {
    const parts = String(raw || '')
      .split(/[,\n]+/)
      .map(x => caps(x).replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    // Longest first so "AVM C" or "ACM C" matches before "AVM" or "C"
    return Array.from(new Set(parts)).sort((a, b) => b.length - a.length);
  }
  function stripCustomPrefixes(name, prefixes) {
    let cur = caps(String(name || '')).replace(/\s+/g, ' ').trim();
    if (!cur || !prefixes || !prefixes.length) return cur;
    let changed = true;
    let guard = 0;
    while (changed && guard < 5) {
      changed = false;
      guard++;
      for (const px of prefixes) {
        const pxPat = px.split(' ').map(escapeRegex).join('[\\s._-]+');
        const re = new RegExp('^' + pxPat + '[\\s._-]+(.+)$', 'i');
        const m = cur.match(re);
        if (m && m[1] && m[1].trim()) {
          cur = m[1].replace(/\s+/g, ' ').trim();
          changed = true;
          break;
        }
      }
    }
    return cur;
  }

  function buildCustomPrefixPreview(rawInput) {
    const prefixes = parsePrefixList(rawInput);
    const parties = (state.partiesLoaded ? state.latestParties : window.AppParties || []).slice();
    const txns = window.AppTxns || [];

    // Precompute bill counts & due per partyId (0 Firestore reads)
    const billCountMap = new Map();
    txns.forEach(t => {
      if (!t || !t.partyId) return;
      billCountMap.set(t.partyId, (billCountMap.get(t.partyId) || 0) + 1);
    });

    // Map each party to its cleaned name
    const enriched = parties.map(p => {
      const origName = caps(p.name || '').replace(/\s+/g, ' ').trim();
      const cleanedName = stripCustomPrefixes(origName, prefixes);
      const changed = Boolean(cleanedName && cleanedName !== origName);
      const phone10 = normPhoneKey(p.phone);
      const bills = billCountMap.get(p.id) || 0;
      const due = typeof window.getPartyBalance === 'function' ? round2(window.getPartyBalance(p.id)) : round2(p.openingBalance || 0);
      return { party: p, origName, cleanedName, changed, phone10, bills, due };
    });

    // Group by EXACT cleaned name (e.g. "ANIKET TAPKIR" != "ANIKET TAPKIR 2")
    const byExactName = new Map();
    enriched.forEach(item => {
      if (!item.cleanedName) return;
      let arr = byExactName.get(item.cleanedName);
      if (!arr) { arr = []; byExactName.set(item.cleanedName, arr); }
      arr.push(item);
    });

    const clubGroups = [];
    const groupedPartyIds = new Set();

    byExactName.forEach((items, cleanName) => {
      if (items.length < 2) return;
      // Only auto-club if at least one member actually had a stripped prefix (or exact duplicate)
      const anyChanged = items.some(x => x.changed);
      if (!anyChanged) return;

      // Strict AND rule: club ONLY when cleaned name matches AND 10-digit phone matches (both required)
      const byPhoneWithinName = new Map();
      items.forEach(item => {
        if (!item.phone10) return;
        let arr = byPhoneWithinName.get(item.phone10);
        if (!arr) { arr = []; byPhoneWithinName.set(item.phone10, arr); }
        arr.push(item);
      });
      const subGroups = Array.from(byPhoneWithinName.values());

      subGroups.forEach(sg => {
        if (sg.length < 2) return;
        // Require at least one member in this phone-compatible subgroup to have a prefix stripped
        if (!sg.some(x => x.changed)) return;
        // Sort so primary is the one with most bills, then one with phone
        sg.sort((a, b) => (b.bills - a.bills) || ((b.phone10 ? 1 : 0) - (a.phone10 ? 1 : 0)));
        sg.forEach(x => groupedPartyIds.add(x.party.id));
        clubGroups.push({
          key: sg.map(x => x.party.id).sort().join('|'),
          cleanName,
          checked: true,
          members: sg
        });
      });
    });

    const renameOnly = enriched.filter(item => item.changed && !groupedPartyIds.has(item.party.id));
    clubGroups.sort((a, b) => b.members.length - a.members.length || a.cleanName.localeCompare(b.cleanName));
    renameOnly.sort((a, b) => a.cleanedName.localeCompare(b.cleanedName));

    return {
      prefixes,
      clubGroups,
      renameOnly,
      totalAffected: renameOnly.length + clubGroups.reduce((s, g) => s + g.members.length, 0)
    };
  }
  function safeDocIdPart(id) {
    return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90);
  }
  function parseAmount(val) {
    if (val == null) return 0;
    let s = String(val).trim();
    if (!s) return 0;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '').replace(/dr$/i, '').trim();
    if (/cr$/i.test(s)) { neg = true; s = s.replace(/cr$/i, '').trim(); }
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return 0;
    return round2(neg ? -Math.abs(n) : n);
  }
  function parseTokenNum(val) {
    const s = String(val == null ? '' : val).trim();
    if (!/^\d+$/.test(s)) return null;
    const n = parseInt(s, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  function parseFlexibleDate(val) {
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())}`;
    }
    const s = String(val || '').trim();
    if (!s) return todayLocal();
    // Excel serial date number (e.g. 45658 -> 2025-01-01)
    if (/^\d{5}(?:\.\d+)?$/.test(s)) {
      const serial = parseFloat(s);
      if (serial >= 35000 && serial <= 65000) {
        const utcMs = Math.round((serial - 25569) * 86400 * 1000);
        const d = new Date(utcMs);
        if (!Number.isNaN(d.getTime())) {
          return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
        }
      }
    }
    // YYYY-MM-DD or ISO
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY (Indian default)
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) {
      let dd = parseInt(m[1], 10);
      let mm = parseInt(m[2], 10);
      let yy = parseInt(m[3], 10);
      if (yy < 100) yy += 2000;
      if (mm > 12 && dd <= 12) { const tmp = dd; dd = mm; mm = tmp; }
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return `${yy}-${pad(mm)}-${pad(dd)}`;
      }
    }
    // DD MMM YYYY (e.g. 05 Dec 2026 / 5-Dec-26)
    const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
    m = s.match(/^(\d{1,2})[\s\-/]+([a-zA-Z]{3,4})[\s\-/,]+(\d{2,4})/);
    if (m) {
      const dd = parseInt(m[1], 10);
      const mon = months[m[2].toLowerCase()];
      let yy = parseInt(m[3], 10);
      if (yy < 100) yy += 2000;
      if (mon && dd >= 1 && dd <= 31) return `${yy}-${pad(mon)}-${pad(dd)}`;
    }
    const parsed = Date.parse(s);
    if (!Number.isNaN(parsed)) {
      const d = new Date(parsed);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    return todayLocal();
  }
  function isOwner() {
    return Boolean(window.AppUser && window.AppUser.role === 'Owner');
  }
  function canImportExport() {
    if (window.AppRoles && typeof AppRoles.can === 'function') return AppRoles.can('importExport');
    return isOwner();
  }
  function arrayUnionFn(arr) {
    if (window.firebase && firebase.firestore && firebase.firestore.FieldValue && firebase.firestore.FieldValue.arrayUnion) {
      return firebase.firestore.FieldValue.arrayUnion.apply(firebase.firestore.FieldValue, arr);
    }
    return null;
  }
  function toast(msg) {
    if (typeof showToast === 'function') showToast(msg);
  }
  function safeExpireAt(total, paid, status) {
    if (status === 'PAID' && Math.abs(round2(total - paid)) <= 0.01 && AppDB.getExpireAt) {
      return AppDB.getExpireAt('PAID');
    }
    return null;
  }
  function isValidCollectionPath(path) {
    const parts = String(path || '').trim().split('/').filter(Boolean);
    return parts.length >= 1 && parts.length % 2 === 1;
  }

  // --- Styles ---
  if (!document.getElementById('ie-module-css')) {
    const st = document.createElement('style');
    st.id = 'ie-module-css';
    st.textContent = `
      .ie-entry-strip {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        margin-bottom: 10px; padding: 9px 12px; border-radius: 12px;
        background: #ffffff; border: 1px solid var(--brand-border, #DCECEF);
        box-shadow: 0 2px 8px rgba(6,44,84,0.04);
      }
      .ie-entry-info { min-width: 0; font-size: 12px; color: var(--brand-navy, #062C54); font-weight: 600; }
      .ie-entry-info small { display: block; font-size: 10.5px; color: #64748b; font-weight: 500; margin-top: 1px; }
      .ie-entry-btn {
        border: 1px solid var(--brand-teal, #0097A7); background: var(--brand-teal-light, #E0F7FA);
        color: var(--brand-navy, #062C54); border-radius: 9px; padding: 6px 11px;
        font-family: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer; white-space: nowrap; flex-shrink: 0;
      }
      .ie-entry-btn:active { transform: scale(0.95); }

      .ie-tabs {
        display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; margin-bottom: 12px;
      }
      .ie-tab {
        height: 36px; border-radius: 10px; border: 1.5px solid var(--brand-border, #DCECEF);
        background: #fff; color: var(--brand-navy, #062C54); padding: 0 2px;
        font-family: inherit; font-size: 10.5px; font-weight: 700; cursor: pointer;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .ie-tab.active {
        background: var(--brand-navy, #062C54); border-color: var(--brand-navy, #062C54); color: #fff;
      }
      .ie-card {
        background: #fff; border: 1px solid var(--brand-border, #DCECEF);
        border-radius: 14px; padding: 14px; margin-bottom: 12px;
      }
      .ie-card h4 { margin: 0 0 6px; font-size: 14px; color: var(--brand-navy, #062C54); }
      .ie-muted { font-size: 12px; color: #64748b; line-height: 1.45; margin: 0 0 10px; }
      .ie-status-pill {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; margin-bottom: 10px;
      }
      .ie-status-pill.ok { background: #dcfce7; color: #15803d; }
      .ie-status-pill.warn { background: #fef3c7; color: #b45309; }
      .ie-status-pill.err { background: #ffe4e6; color: #be123c; }
      .ie-input {
        width: 100%; height: 40px; padding: 0 11px; border-radius: 10px;
        border: 1.5px solid var(--brand-border, #DCECEF); background: #fff;
        font-family: inherit; font-size: 12.5px; color: var(--brand-navy, #062C54);
        box-sizing: border-box;
      }
      .ie-btn-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
      .ie-btn {
        height: 42px; border-radius: 10px; border: 1.5px solid var(--brand-border, #DCECEF);
        background: #fff; color: var(--brand-navy, #062C54);
        font-family: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 0 10px;
      }
      .ie-btn.full { width: 100%; margin-top: 8px; }
      .ie-btn.primary {
        background: var(--brand-teal, #0097A7); border-color: var(--brand-teal, #0097A7); color: #fff;
      }
      .ie-btn.orange {
        background: linear-gradient(135deg, var(--brand-orange, #FF5714) 0%, #E04306 100%);
        border: none; color: #fff;
      }
      .ie-btn.navy {
        background: var(--brand-navy, #062C54); border-color: var(--brand-navy, #062C54); color: #fff;
      }
      .ie-btn:disabled { opacity: 0.58; }
      .ie-kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 10px 0; }
      .ie-kpi { background: var(--brand-bg, #F3F9FA); border-radius: 10px; padding: 8px 6px; text-align: center; }
      .ie-kpi small { display: block; font-size: 10px; color: #64748b; }
      .ie-kpi strong { font-size: 13.5px; color: var(--brand-navy, #062C54); }
      .ie-toggle-row {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 9px 0; border-top: 1px solid #eef4f6; font-size: 12.5px; font-weight: 600; color: var(--brand-navy, #062C54);
      }
      .ie-check-list {
        max-height: 240px; overflow-y: auto; border: 1px solid var(--brand-border, #DCECEF);
        border-radius: 11px; margin-top: 8px; background: #fff;
      }
      .ie-check-row {
        display: grid; grid-template-columns: 24px 1fr auto; gap: 8px; align-items: center;
        padding: 9px 10px; border-bottom: 1px solid #eef4f6; cursor: pointer;
      }
      .ie-check-row:last-child { border-bottom: none; }
      .ie-check-row.dup { opacity: 0.55; background: #f8fafc; }
      .ie-check-name { font-size: 12.5px; font-weight: 700; color: var(--brand-navy, #062C54); }
      .ie-check-sub { font-size: 10.5px; color: #64748b; margin-top: 1px; }
      .ie-tag { font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 999px; }
      .ie-tag.new { background: #dcfce7; color: #15803d; }
      .ie-tag.dup { background: #e2e8f0; color: #475569; }
      .ie-tag.due { background: #ffe4e6; color: #be123c; }
      .ie-map-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-top: 8px; }
      .ie-map-item label { display: block; font-size: 10px; color: #64748b; font-weight: 600; margin-bottom: 2px; }
      .ie-map-item select {
        width: 100%; height: 34px; border-radius: 8px; border: 1px solid #cbd5e1;
        font-family: inherit; font-size: 11.5px; background: #fff; color: var(--brand-navy, #062C54);
      }
      .ie-progress {
        margin-top: 8px; font-size: 12px; font-weight: 700; color: var(--brand-teal, #0097A7);
        text-align: center;
      }
      .ie-file-input { display: none; }
      .ie-bk-chips {
        display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; margin-bottom: 8px;
        scrollbar-width: none; -ms-overflow-style: none;
      }
      .ie-bk-chips::-webkit-scrollbar { display: none; }
      .ie-bk-chip {
        border: 1px solid var(--brand-border, #DCECEF); background: #F8FCFD;
        color: var(--brand-navy, #062C54); border-radius: 999px;
        padding: 5px 11px; font-family: inherit; font-size: 11px; font-weight: 700;
        white-space: nowrap; cursor: pointer; flex-shrink: 0;
      }
      .ie-bk-chip.active {
        background: var(--brand-teal, #0097A7); border-color: var(--brand-teal, #0097A7); color: #fff;
      }
      .ie-bk-dates { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
      .ie-bk-dates label { display: block; font-size: 10.5px; font-weight: 600; color: #64748b; margin-bottom: 3px; }
      .ie-bk-meta-pill {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700;
        background: #F3F9FA; border: 1px solid #DCECEF; color: var(--brand-navy, #062C54);
        margin-bottom: 10px;
      }
      .ie-cl-warn {
        padding: 9px 11px; border-radius: 10px; margin-bottom: 10px;
        background: #FFFBEB; border: 1px solid #FCD34D;
        font-size: 11.5px; color: #92400E; line-height: 1.4;
      }
      .ie-cl-safe {
        padding: 9px 11px; border-radius: 10px; margin: 8px 0 10px;
        background: #F0FDF4; border: 1px solid #86EFAC;
        font-size: 11px; color: #166534; line-height: 1.45;
      }
      .ie-cl-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
      .ie-cl-grid label { display: block; font-size: 10.5px; font-weight: 700; color: #475569; margin-bottom: 3px; }
      .ie-cl-grid select {
        width: 100%; height: 36px; border-radius: 9px; border: 1.5px solid var(--brand-border, #DCECEF);
        background: #fff; color: var(--brand-navy, #062C54); font-family: inherit;
        font-size: 12px; font-weight: 600; padding: 0 8px;
      }
      .ie-cl-preview {
        margin-top: 10px; padding: 10px 11px; border-radius: 11px;
        background: #F8FCFD; border: 1.5px solid #99E1EC;
      }
      .ie-cl-stat {
        display: flex; justify-content: space-between; font-size: 12px;
        padding: 4px 0; border-bottom: 1px solid #E6F0F2; color: var(--brand-navy, #062C54);
      }
      .ie-cl-stat:last-child { border-bottom: none; }
      .ie-cl-chk {
        display: flex; align-items: center; gap: 8px; margin-top: 10px;
        font-size: 11.5px; font-weight: 700; color: #BE123C; cursor: pointer;
      }
      .ie-btn.danger {
        background: #BE123C; border-color: #BE123C; color: #fff;
      }
      .ie-menu-card {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 13px 14px; margin-bottom: 10px; cursor: pointer;
        background: #fff; border: 1px solid var(--brand-border, #DCECEF); border-radius: 14px;
      }
      .ie-sheet-icon-btn {
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        justify-content: flex-start !important;
        gap: 6px !important;
        background: transparent !important;
        border: none !important;
        padding: 6px 2px !important;
        cursor: pointer !important;
        font-family: inherit !important;
        text-align: center !important;
      }
      .ie-sheet-ico-outer {
        padding: 4px;
        border-radius: 16px;
        background: #EEF6F8;
        border: 1px solid #DCECEF;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: transform 0.14s ease;
      }
      .ie-sheet-icon-btn:active .ie-sheet-ico-outer { transform: scale(0.93); }
      .ie-sheet-ico-inner {
        width: 42px;
        height: 42px;
        border-radius: 12px;
        background: linear-gradient(145deg, #00ACC1 0%, #007E8C 100%);
        color: #fff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.22), 0 4px 10px rgba(0,151,167,0.25);
      }
      .ie-sheet-ico-inner svg {
        width: 20px; height: 20px; stroke: #fff; fill: none;
        stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;
      }
      .ie-sheet-ico-lbl {
        font-size: 11.5px; font-weight: 600; color: var(--brand-navy, #062C54);
        line-height: 1.2; text-align: center;
      }
      .ie-today-strip {
        grid-column: 1 / -1;
        width: 100%;
        box-sizing: border-box;
        margin-top: 12px;
        padding: 10px 13px;
        border-radius: 13px;
        background: #F3F9FA;
        border: 1px solid #DCECEF;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        cursor: pointer;
        user-select: none;
      }
      .ie-today-strip:active { background: #E6F4F6; }
      .ie-today-text strong {
        display: block; font-size: 13px; font-weight: 700; color: var(--brand-navy, #062C54);
      }
      .ie-today-text small {
        display: block; font-size: 11px; color: #64748b; margin-top: 1px;
      }
      .ie-switch {
        position: relative;
        width: 46px;
        height: 26px;
        border-radius: 999px;
        background: #CBD5E1;
        flex-shrink: 0;
        transition: background 0.18s ease;
      }
      .ie-switch::after {
        content: '';
        position: absolute;
        top: 3px;
        left: 3px;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 2px 5px rgba(6,44,84,0.22);
        transition: transform 0.18s ease;
      }
      .ie-switch.is-on {
        background: var(--brand-teal, #0097A7);
      }
      .ie-switch.is-on::after {
        transform: translateX(20px);
      }
      @keyframes ie-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      #tab-home .role-strip {
        position: relative !important;
        justify-content: center !important;
        text-align: center !important;
        padding-left: 38px !important;
        padding-right: 38px !important;
      }
      .ie-home-sync-btn {
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);
        margin-left: 0;
        width: 28px;
        height: 28px;
        padding: 0;
        border-radius: 8px;
        border: 1px solid var(--brand-border, #DCECEF);
        background: #ffffff;
        color: var(--brand-teal, #0097A7);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
        box-shadow: 0 1px 4px rgba(6,44,84,0.06);
        transition: transform 0.12s ease, background 0.14s ease;
      }
      .ie-home-sync-btn:active { transform: translateY(-50%) scale(0.9); background: #E0F7FA; }
      .ie-home-sync-btn svg {
        width: 15px;
        height: 15px;
        stroke: currentColor;
        fill: none;
        stroke-width: 2.2;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .ie-home-sync-btn.is-spinning svg {
        animation: ie-spin 0.85s linear infinite;
      }
      .ie-px-chips { display: flex; flex-wrap: wrap; gap: 5px; margin: 6px 0 8px; }
      .ie-px-chip {
        border: 1px solid #CBD5E1; background: #F8FCFD; color: #062C54;
        border-radius: 999px; padding: 3px 9px; font-family: inherit;
        font-size: 10.5px; font-weight: 700; cursor: pointer;
      }
      .ie-px-chip:active { background: #E0F7FA; border-color: #0097A7; }
      .ie-px-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 10px 0 8px; }
      .ie-px-tab {
        height: 34px; border-radius: 9px; border: 1.5px solid #DCECEF;
        background: #F8FCFD; color: #062C54; font-family: inherit;
        font-size: 11.5px; font-weight: 700; cursor: pointer;
      }
      .ie-px-tab.active { background: #062C54; border-color: #062C54; color: #FFFFFF; }
      .ie-px-grp {
        border: 1.5px solid #DCECEF; border-radius: 11px; padding: 9px 10px;
        margin-bottom: 8px; background: #FFFFFF;
      }
      .ie-px-grp.is-off { opacity: 0.5; background: #F8FAFC; }
      .ie-px-grp-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        margin-bottom: 6px; cursor: pointer;
      }
      .ie-px-grp-title {
        display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700; color: #062C54;
        min-width: 0;
      }
      .ie-px-grp-row {
        display: flex; justify-content: space-between; align-items: center; gap: 8px;
        padding: 4px 0; border-top: 1px dashed #E6EEF5; font-size: 11.5px;
      }
      .ie-px-scroll { max-height: 280px; overflow-y: auto; }
      .ie-exp-seg {
        display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; margin-bottom: 8px;
      }
      .ie-exp-seg.two { grid-template-columns: 1fr 1fr; }
      .ie-exp-seg-btn {
        height: 34px; border-radius: 9px; border: 1.5px solid var(--brand-border, #DCECEF);
        background: #F8FCFD; color: var(--brand-navy, #062C54);
        font-family: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer;
      }
      .ie-exp-seg-btn.active {
        background: var(--brand-navy, #062C54); border-color: var(--brand-navy, #062C54); color: #fff;
      }
      .ie-exp-seg-btn.fmt-active {
        background: var(--brand-teal, #0097A7); border-color: var(--brand-teal, #0097A7); color: #fff;
      }
      .ie-exp-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        margin: 8px 0 6px; font-size: 11px; color: #475569; font-weight: 600;
      }
      .ie-exp-quick { display: flex; gap: 6px; }
      .ie-exp-qbtn {
        border: none; background: #E0F7FA; color: #062C54; border-radius: 6px;
        padding: 3px 8px; font-family: inherit; font-size: 10.5px; font-weight: 700; cursor: pointer;
      }
      .ie-exp-pills {
        display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px;
      }
      .ie-exp-pill {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 6px 10px; border-radius: 999px;
        border: 1.5px solid #CBD5E1; background: #F8FAFC; color: #64748B;
        font-family: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer;
        transition: all 0.12s ease;
      }
      .ie-exp-pill.on {
        border-color: var(--brand-teal, #0097A7); background: #E0F7FA; color: var(--brand-navy, #062C54);
        font-weight: 700;
      }
      .ie-addr-ta {
        width: 100%; min-height: 82px; padding: 9px 10px; border-radius: 10px;
        border: 1.5px solid var(--brand-border, #DCECEF); background: #fff;
        font-family: inherit; font-size: 12px; color: var(--brand-navy, #062C54);
        box-sizing: border-box; resize: vertical;
      }
      .ie-addr-list { max-height: 420px; overflow-y: auto; margin-top: 8px; }
      .ie-addr-card {
        border: 1.5px solid #DCECEF; border-radius: 12px; padding: 10px;
        margin-bottom: 8px; background: #fff; transition: border-color 0.12s ease, background 0.12s ease;
      }
      .ie-addr-card.is-sel { border-color: #0097A7; background: #F0FAFC; }
      .ie-addr-card.is-done { opacity: 0.55; background: #F8FAFC; }
      .ie-addr-top {
        display: grid; grid-template-columns: 24px 1fr auto; gap: 8px; align-items: start; cursor: pointer;
      }
      .ie-addr-src { font-size: 11.5px; font-weight: 700; color: #062C54; word-break: break-word; }
      .ie-addr-meta { font-size: 10.5px; color: #64748B; margin-top: 2px; }
      .ie-addr-edit {
        width: 100%; height: 34px; padding: 0 9px; margin-top: 7px; border-radius: 8px;
        border: 1px solid #CBD5E1; background: #fff; font-family: inherit;
        font-size: 11.5px; font-weight: 600; color: #062C54; box-sizing: border-box;
      }
      .ie-addr-match {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        margin-top: 7px; padding: 7px 9px; border-radius: 9px;
        background: #F8FCFD; border: 1px dashed #B6DCE3;
      }
      .ie-addr-mname { font-size: 11.5px; font-weight: 700; color: #062C54; }
      .ie-addr-msub { font-size: 10px; color: #64748B; margin-top: 1px; }
      .ie-addr-chg {
        border: 1px solid #0097A7; background: #fff; color: #0097A7; border-radius: 7px;
        padding: 4px 8px; font-family: inherit; font-size: 10.5px; font-weight: 700;
        cursor: pointer; white-space: nowrap; flex-shrink: 0;
      }
      .ie-addr-picker {
        margin-top: 7px; padding: 8px; border-radius: 9px; background: #F1F5F9; border: 1px solid #CBD5E1;
      }
      .ie-addr-popt {
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
        padding: 6px 8px; margin-top: 4px; border-radius: 7px; background: #fff;
        border: 1px solid #E2E8F0; cursor: pointer; font-size: 11.5px;
      }
      .ie-addr-popt:active { background: #E0F7FA; }
      .ie-tag.phone { background: #dcfce7; color: #15803d; }
      .ie-tag.exact { background: #e0f2fe; color: #0369a1; }
      .ie-tag.sim { background: #fef3c7; color: #b45309; }
      .ie-tag.none { background: #f1f5f9; color: #64748b; }
    `;
    document.head.appendChild(st);
  }

  // --- Dispatch Customer Mapping ---
  function extractDispatchCustomer(docId, data) {
    if (!data || typeof data !== 'object') return null;
    const rawName = data.name || data.customerName || data.partyName || data.customer || data.fullName || '';
    const name = caps(String(rawName).trim());
    const phone = cleanPhoneDisplay(data.phone || data.mobile || data.phoneNo || data.contact || data.mobileNo || '');
    const flat = String(data.flat || data.flatNo || data.wing || data.flatWing || '').trim();
    const society = String(data.society || data.societyAddress || data.building || data.area || '').trim();
    let address = [flat, society].filter(Boolean).join(', ');
    if (!address) address = String(data.address || '').trim();
    address = caps(address);
    const notes = caps(String(data.notes || data.note || '').trim());
    if (!name && !phone) return null;
    return {
      dispatchId: String(docId),
      name: name || ('CUSTOMER ' + phone.slice(-4)),
      phone,
      address,
      notes
    };
  }

  function findMatchingParty(cand, existingList) {
    const dspId = cand.dispatchId;
    if (dspId) {
      const byDsp = existingList.find(p => p.dispatchId === dspId || p.id === 'dsp_' + safeDocIdPart(dspId));
      if (byDsp) return { match: byDsp, reason: 'DISPATCH_ID' };
    }
    const prefixes = parsePrefixList((vyaparState && vyaparState.prefixInput) || pxState.rawInput || DEFAULT_IMPORT_PREFIXES);
    const nKey = normNameKey(stripCustomPrefixes(cand.name, prefixes));
    const pKey = normPhoneKey(cand.phone);
    if (!nKey || !pKey) return null;

    const exactBoth = existingList.find(p => {
      const epClean = normNameKey(stripCustomPrefixes(p.name, prefixes));
      const epKey = normPhoneKey(p.phone);
      return Boolean(epClean && epKey && epClean === nKey && epKey === pKey);
    });
    if (exactBoth) return { match: exactBoth, reason: 'NAME_AND_PHONE' };
    return null;
  }

  async function saveDispatchMeta(patch) {
    try {
      await AppDB.collections.meta.doc('dispatch_sync').set(
        { ...patch, updatedAt: AppDB.serverTimestamp() },
        { merge: true }
      );
    } catch {}
  }

  function countPendingDispatch(includeSeen = false) {
    let newCount = 0;
    let linkedCount = 0;
    let skippedCount = 0;
    state.dispatchDocs.forEach(c => {
      if (!includeSeen && state.seenIds.has(c.dispatchId)) {
        skippedCount++;
        return;
      }
      const m = findMatchingParty(c, state.partiesLoaded ? state.latestParties : window.AppParties);
      if (m) linkedCount++;
      else newCount++;
    });
    return { newCount, linkedCount, skippedCount };
  }

  async function syncDispatchNow(options = {}) {
    const manual = Boolean(options.manual);
    const forceReset = Boolean(options.forceReset);

    if (!navigator.onLine) {
      if (manual) toast('Offline — connect to internet first');
      return { added: 0, linked: 0 };
    }
    if (state.syncing || !state.partiesLoaded || !state.metaLoaded || !state.dispatchLoaded) {
      return { added: 0, linked: 0 };
    }
    if (!state.dispatchDocs.length) {
      if (manual) toast('No customers found at this Dispatch path');
      return { added: 0, linked: 0 };
    }

    const workingParties = (state.partiesLoaded ? state.latestParties : window.AppParties).slice();
    const toCreate = [];
    const toBackfill = [];
    const newlySeen = [];

    for (const c of state.dispatchDocs) {
      if (!forceReset && state.seenIds.has(c.dispatchId)) continue;
      const hit = findMatchingParty(c, workingParties);
      if (hit) {
        newlySeen.push(c.dispatchId);
        const ex = hit.match;
        const patch = {};
        if (!ex.dispatchId) patch.dispatchId = c.dispatchId;
        if (!ex.phone && c.phone) patch.phone = c.phone;
        if (!ex.address && c.address) patch.address = c.address;
        if (Object.keys(patch).length > 0) {
          toBackfill.push({ id: ex.id, patch });
        }
      } else {
        const docId = 'dsp_' + safeDocIdPart(c.dispatchId);
        const data = {
          name: c.name,
          phone: c.phone,
          address: c.address,
          openingBalance: 0,
          notes: c.notes,
          source: 'DISPATCH',
          dispatchId: c.dispatchId,
          createdAt: AppDB.serverTimestamp(),
          updatedAt: AppDB.serverTimestamp()
        };
        toCreate.push({ docId, dispatchId: c.dispatchId, data });
        workingParties.push({ id: docId, ...data });
        newlySeen.push(c.dispatchId);
      }
    }

    if (!toCreate.length && !toBackfill.length && !newlySeen.length) {
      if (manual) toast('Already synced with Dispatch');
      return { added: 0, linked: 0 };
    }

    // For Staff automatic sync, only perform small incremental transaction writes
    const curRole = window.AppUser && window.AppUser.role;
    if (!manual && !curRole) {
      return { added: 0, linked: 0 };
    }
    if (!manual && curRole !== 'Owner' && toCreate.length > 15) {
      return { added: 0, linked: 0 };
    }

    state.syncing = true;
    try {
      let added = 0;
      // Small incremental set: use transaction so concurrent devices never overwrite edits
      if (toCreate.length > 0 && toCreate.length <= 15 && toBackfill.length <= 10) {
        for (const item of toCreate) {
          const ref = AppDB.collections.parties.doc(item.docId);
          const created = await AppDB.db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists) {
              tx.set(ref, item.data);
              return true;
            }
            return false;
          });
          if (created) added++;
        }
        for (const bf of toBackfill) {
          await AppDB.collections.parties.doc(bf.id).set(
            { ...bf.patch, updatedAt: AppDB.serverTimestamp() },
            { merge: true }
          );
        }
      } else {
        // Bulk initial sync (chunked Firestore batches of 350 ops max)
        const ops = [];
        toCreate.forEach(item => ops.push({ type: 'set', ref: AppDB.collections.parties.doc(item.docId), data: item.data, merge: false }));
        toBackfill.forEach(bf => ops.push({ type: 'set', ref: AppDB.collections.parties.doc(bf.id), data: { ...bf.patch, updatedAt: AppDB.serverTimestamp() }, merge: true }));
        for (let i = 0; i < ops.length; i += 350) {
          const batch = AppDB.db.batch();
          ops.slice(i, i + 350).forEach(op => {
            if (op.merge) batch.set(op.ref, op.data, { merge: true });
            else batch.set(op.ref, op.data);
          });
          await batch.commit();
        }
        added = toCreate.length;
      }

      // Persist seenIds so deleted Dispatch customers are NOT resurrected by auto-sync
      newlySeen.forEach(id => state.seenIds.add(id));
      const syncStamp = new Date().toISOString();
      state.lastSyncedAt = syncStamp;
      const metaPatch = {
        collectionPath: state.dispatchPath,
        lastSyncedAt: syncStamp
      };
      if (forceReset) {
        metaPatch.seenIds = Array.from(state.seenIds);
      } else if (newlySeen.length) {
        const union = arrayUnionFn(newlySeen.slice(0, 500));
        if (union && newlySeen.length <= 500) metaPatch.seenIds = union;
        else metaPatch.seenIds = Array.from(state.seenIds);
      }
      await saveDispatchMeta(metaPatch);

      if (added > 0) toast(`Synced ${added} customer${added === 1 ? '' : 's'} from Dispatch`);
      else if (manual) toast(toBackfill.length ? `Linked ${toBackfill.length} existing customer(s)` : 'Already up to date');

      updateEntryBadges();
      if (state.modalOpen && state.activeTab === 'dispatch') renderActiveTab();
      return { added, linked: toBackfill.length };
    } catch (err) {
      if (manual) toast('Dispatch sync failed — check rules/path');
      return { added: 0, linked: 0 };
    } finally {
      state.syncing = false;
    }
  }

  function splitAddressForDispatch(address) {
    const raw = caps(String(address || '').trim());
    if (!raw) return { flat: '', society: '' };
    const idx = raw.indexOf(',');
    if (idx !== -1) {
      return {
        flat: raw.slice(0, idx).trim(),
        society: raw.slice(idx + 1).trim()
      };
    }
    // Single token: put in society so Rider Google Maps routing still gets the address
    return { flat: '', society: raw };
  }

  function countPendingPushToDispatch() {
    if (!state.partiesLoaded || !state.dispatchLoaded) return 0;
    const parties = state.latestParties || window.AppParties || [];
    let cnt = 0;
    parties.forEach(p => {
      if (!p || !p.id) return;
      if (p.dispatchId || String(p.id).startsWith('dsp_')) return;
      const pKey = normPhoneKey(p.phone);
      const nKey = normNameKey(p.name);
      const existsInDispatch = state.dispatchDocs.some(d =>
        d.dispatchId === ('bil_' + safeDocIdPart(p.id)) ||
        (pKey && normPhoneKey(d.phone) === pKey) ||
        (nKey && normNameKey(d.name) === nKey)
      );
      if (!existsInDispatch) cnt++;
    });
    return cnt;
  }

  async function pushBillingPartiesToDispatch(options = {}) {
    const manual = Boolean(options.manual);
    if (!navigator.onLine) {
      if (manual) toast('Offline — connect to internet first');
      return 0;
    }
    if (state.pushing || !state.partiesLoaded || !state.metaLoaded || !state.dispatchLoaded) return 0;
    if (!isValidCollectionPath(state.dispatchPath)) return 0;
    const curRole = window.AppUser && window.AppUser.role;
    if (!manual && !curRole) return 0;

    const parties = (state.latestParties || window.AppParties || []).slice();
    const toPush = [];
    const toLinkOnly = [];
    const newSeen = [];

    for (const p of parties) {
      if (!p || !p.id) continue;
      if (p.dispatchId || String(p.id).startsWith('dsp_')) continue;

      const pKey = normPhoneKey(p.phone);
      const nKey = normNameKey(p.name);
      const targetDspId = 'bil_' + safeDocIdPart(p.id);

      const matchDsp = state.dispatchDocs.find(d =>
        d.dispatchId === targetDspId ||
        (pKey && normPhoneKey(d.phone) === pKey) ||
        (nKey && normNameKey(d.name) === nKey)
      );

      if (matchDsp) {
        toLinkOnly.push({ partyId: p.id, dispatchId: matchDsp.dispatchId });
        newSeen.push(matchDsp.dispatchId);
      } else {
        const { flat, society } = splitAddressForDispatch(p.address);
        toPush.push({
          partyId: p.id,
          dispatchId: targetDspId,
          dispatchData: {
            name: caps(p.name || ''),
            flat,
            society,
            phone: cleanPhoneDisplay(p.phone || ''),
            notes: caps(p.notes || ''),
            source: 'BILLING',
            billingPartyId: p.id,
            createdAt: AppDB.serverTimestamp(),
            updatedAt: AppDB.serverTimestamp()
          }
        });
        newSeen.push(targetDspId);
      }
    }

    if (!toPush.length && !toLinkOnly.length) {
      if (manual) toast('All billing parties are already in Rider app');
      return 0;
    }

    // Staff auto-push only handles small incremental adds (e.g. when Staff adds a new customer)
    if (!manual && curRole !== 'Owner' && toPush.length > 10) return 0;

    state.pushing = true;
    try {
      const dspCol = AppDB.db.collection(state.dispatchPath);
      const ops = [];
      toPush.forEach(item => {
        ops.push({ ref: dspCol.doc(item.dispatchId), data: item.dispatchData, merge: true });
        ops.push({
          ref: AppDB.collections.parties.doc(item.partyId),
          data: { dispatchId: item.dispatchId, updatedAt: AppDB.serverTimestamp() },
          merge: true
        });
      });
      toLinkOnly.forEach(item => {
        ops.push({
          ref: AppDB.collections.parties.doc(item.partyId),
          data: { dispatchId: item.dispatchId, updatedAt: AppDB.serverTimestamp() },
          merge: true
        });
      });

      for (let i = 0; i < ops.length; i += 350) {
        const batch = AppDB.db.batch();
        ops.slice(i, i + 350).forEach(op => batch.set(op.ref, op.data, { merge: op.merge }));
        await batch.commit();
      }

      if (newSeen.length) {
        newSeen.forEach(id => state.seenIds.add(id));
        const union = arrayUnionFn(newSeen.slice(0, 500));
        const metaPatch = { lastSyncedAt: new Date().toISOString() };
        if (union && newSeen.length <= 500) metaPatch.seenIds = union;
        else metaPatch.seenIds = Array.from(state.seenIds);
        await saveDispatchMeta(metaPatch);
      }

      if (toPush.length > 0) {
        toast(`Pushed ${toPush.length} customer${toPush.length === 1 ? '' : 's'} to Rider app`);
      } else if (manual) {
        toast('Linked existing customers with Rider app');
      }
      if (state.modalOpen && state.activeTab === 'dispatch') renderActiveTab();
      return toPush.length;
    } catch (err) {
      if (manual) toast('Could not push to Rider app — check path/rules');
      return 0;
    } finally {
      state.pushing = false;
    }
  }

  async function probeDispatchPath() {
    if (state.probeDone || !navigator.onLine) return;
    state.probeDone = true;
    for (const p of PROBE_PATHS) {
      if (p === state.dispatchPath) continue;
      if (!isValidCollectionPath(p)) continue;
      try {
        const snap = await AppDB.db.collection(p).limit(1).get();
        if (!snap.empty) {
          const doc = snap.docs[0];
          const parsed = extractDispatchCustomer(doc.id, doc.data());
          if (parsed) {
            state.dispatchPath = p;
            await saveDispatchMeta({ collectionPath: p });
            attachDispatchListener(p);
            return;
          }
        }
      } catch {}
    }
  }

  // On-demand Dispatch fetch (replaces live onSnapshot to save ~3,500+ Firestore reads on every app open)
  async function fetchDispatchDocsOnce(path) {
    const targetPath = path || state.dispatchPath;
    state.dispatchError = '';
    if (!isValidCollectionPath(targetPath)) {
      state.dispatchError = 'Invalid collection path (must have odd segments)';
      state.dispatchLoaded = true;
      state.dispatchDocs = [];
      return [];
    }
    if (!navigator.onLine) return state.dispatchDocs;
    try {
      const snap = await AppDB.db.collection(targetPath).get();
      const list = [];
      snap.docs.forEach(d => {
        const parsed = extractDispatchCustomer(d.id, d.data());
        if (parsed) list.push(parsed);
      });
      state.dispatchDocs = list;
      state.dispatchLoaded = true;
      state.dispatchError = '';
      updateEntryBadges();
      return list;
    } catch (err) {
      state.dispatchLoaded = true;
      state.dispatchError = (err && err.message) ? err.message : 'Could not read Dispatch path';
      return [];
    }
  }

  function attachDispatchListener(path) {
    // No live listener attached on startup — Dispatch is fetched on-demand when user taps Sync.
    if (state.unsubDispatch) {
      try { state.unsubDispatch(); } catch {}
      state.unsubDispatch = null;
    }
    state.dispatchError = '';
    if (!isValidCollectionPath(path)) {
      state.dispatchError = 'Invalid collection path (must have odd segments)';
      state.dispatchLoaded = true;
      state.dispatchDocs = [];
    }
  }

  // --- CSV Parser (handles BOM, quotes, embedded commas/newlines, auto-delimiter) ---
  function detectDelimiter(sampleText) {
    const firstLines = sampleText.split(/\r?\n/).slice(0, 6).join('\n');
    const cComma = (firstLines.match(/,/g) || []).length;
    const cSemi = (firstLines.match(/;/g) || []).length;
    const cTab = (firstLines.match(/\t/g) || []).length;
    if (cTab > cComma && cTab > cSemi) return '\t';
    if (cSemi > cComma && cSemi > cTab) return ';';
    return ',';
  }

  function parseCSV(text) {
    let s = String(text || '');
    if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    const delim = detectDelimiter(s);
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === delim) {
          row.push(field.trim());
          field = '';
        } else if (ch === '\r') {
          if (s[i + 1] === '\n') i++;
          row.push(field.trim());
          rows.push(row);
          row = [];
          field = '';
        } else if (ch === '\n') {
          row.push(field.trim());
          rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field.length || row.length) {
      row.push(field.trim());
      rows.push(row);
    }
    return rows.filter(r => r.some(c => String(c).trim() !== ''));
  }

  function isExcelFile(file) {
    const nm = String((file && file.name) || '').toLowerCase();
    return nm.endsWith('.xlsx') || nm.endsWith('.xls') || nm.endsWith('.ods');
  }

  function formatExcelCell(val) {
    if (val == null) return '';
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())}`;
    }
    return String(val).trim();
  }

  function sheetToRowsClean(wb, sheetName) {
    const ws = wb.Sheets[sheetName];
    if (!ws) return [];
    const rawRows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    return rawRows
      .map(r => (Array.isArray(r) ? r.map(formatExcelCell) : []))
      .filter(r => r.some(c => c !== ''));
  }

  async function readSpreadsheetFile(file) {
    if (!file) throw new Error('No file selected');
    if (isExcelFile(file)) {
      if (!window.XLSX || typeof window.XLSX.read !== 'function') {
        throw new Error('Excel reader not loaded — check internet connection or upload CSV');
      }
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
      const sheets = {};
      const sheetNames = (wb.SheetNames || []).slice();
      let bestSheet = sheetNames[0] || '';
      let bestLen = -1;
      sheetNames.forEach(sn => {
        const rows = sheetToRowsClean(wb, sn);
        sheets[sn] = rows;
        if (rows.length > bestLen) {
          bestLen = rows.length;
          bestSheet = sn;
        }
      });
      return {
        isExcel: true,
        sheetNames,
        activeSheet: bestSheet,
        sheets,
        rows: sheets[bestSheet] || []
      };
    }
    const text = await file.text();
    const rows = parseCSV(text);
    return {
      isExcel: false,
      sheetNames: [],
      activeSheet: '',
      sheets: {},
      rows
    };
  }

  function csvCell(val) {
    let s = String(val == null ? '' : val);
    // Prevent CSV formula injection while leaving negative numbers alone
    if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) {
      s = "'" + s;
    }
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 250);
  }

  // --- vCard (.vcf) Parser (2.1 / 3.0 / 4.0 + UTF-8 QUOTED-PRINTABLE) ---
  function decodeQuotedPrintableUtf8(str) {
    const joined = String(str || '').replace(/=\r?\n/g, '');
    const bytes = [];
    for (let i = 0; i < joined.length; i++) {
      if (joined[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(joined.slice(i + 1, i + 3))) {
        bytes.push(parseInt(joined.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        bytes.push(joined.charCodeAt(i) & 0xff);
      }
    }
    try {
      return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    } catch {
      return joined;
    }
  }

  function parseVCF(rawText) {
    // Handle soft line-breaks for quoted-printable and folded RFC lines
    const unfolded = String(rawText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/=\n(?![A-Z0-9-]+[:;])/g, '')
      .replace(/\n[ \t]/g, '');

    const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
    const results = [];
    cards.forEach(block => {
      const lines = block.split(/END:VCARD/i)[0].split('\n');
      let fn = '';
      let nName = '';
      const phones = [];
      let address = '';
      let note = '';

      lines.forEach(line => {
        const idx = line.indexOf(':');
        if (idx === -1) return;
        const left = line.slice(0, idx).toUpperCase();
        let val = line.slice(idx + 1).trim();
        if (left.includes('QUOTED-PRINTABLE')) val = decodeQuotedPrintableUtf8(val);

        const prop = left.split(';')[0].replace(/^ITEM\d+\./, '');
        if (prop === 'FN' && val) fn = val;
        else if (prop === 'N' && val) {
          const parts = val.split(';').map(p => p.trim()).filter(Boolean);
          if (parts.length) {
            nName = parts.length >= 2 ? `${parts[1]} ${parts[0]}` : parts[0];
          }
        } else if (prop === 'TEL' && val) {
          const ph = cleanPhoneDisplay(val);
          if (ph) phones.push(ph);
        } else if (prop === 'ADR' && val && !address) {
          const parts = val.split(';').map(p => p.trim()).filter(Boolean);
          if (parts.length) address = parts.join(', ');
        } else if (prop === 'NOTE' && val && !note) {
          note = val.replace(/\\n/g, ' ').replace(/\\,/g, ',');
        }
      });

      const name = caps((fn || nName || '').replace(/\\,/g, ',').trim());
      const phone = phones[0] || '';
      if (name || phone) {
        results.push({
          name: name || ('CONTACT ' + phone.slice(-4)),
          phone,
          address: caps(address.replace(/\\,/g, ',').trim()),
          notes: caps(note.trim()),
          openingBalance: 0
        });
      }
    });
    return results;
  }

  // --- Header Auto-Detection for Vyapar CSV ---
  const VYAPAR_ALIASES = {
    date: ['date', 'invoice date', 'bill date', 'txn date', 'order date', 'transaction date'],
    tokenNo: ['invoice/token no', 'token no', 'token no.', 'token', 'invoice no', 'invoice no.', 'invoice number', 'bill no', 'bill no.', 'ref no', 'ref no.', 'order no', 'receipt no'],
    outlet: ['outlet', 'shop', 'shop / outlet', 'branch', 'store', 'shop name'],
    partyName: ['party name', 'customer name', 'party', 'customer', 'name', 'billing name'],
    phone: ['phone no', 'phone no.', 'phone', 'mobile', 'mobile no', 'mobile no.', 'contact', 'contact no', 'party phone'],
    address: ['address', 'party address', 'billing address', 'shipping address', 'flat', 'society'],
    itemName: ['item name', 'item', 'product', 'service', 'particulars', 'garment', 'item description'],
    category: ['category', 'item category', 'service type', 'group'],
    qty: ['quantity', 'qty', 'count', 'pcs', 'nos'],
    unit: ['unit', 'uom'],
    rate: ['rate', 'price/unit', 'price / unit', 'unit price', 'price', 'sale price'],
    amount: ['item amount', 'amount', 'line total', 'taxable amount'],
    total: ['bill total', 'total amount', 'total', 'invoice amount', 'grand total', 'bill amount', 'txn amount'],
    paid: ['paid', 'received', 'received amount', 'paid amount', 'amount received', 'received/paid', 'paid/received'],
    balance: ['balance due', 'balance', 'due', 'pending', 'pending amount', 'payment status/balance due', 'unpaid amount'],
    status: ['status', 'payment status', 'payment status/balance due'],
    txnType: ['transaction type', 'txn type', 'type', 'voucher type'],
    payMode: ['payment mode', 'payment type', 'mode'],
    note: ['description', 'note', 'notes', 'remarks', 'narration']
  };

  function normalizeHeader(h) {
    return String(h || '').toLowerCase().replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function findHeaderRowIndex(rows) {
    let bestIdx = 0;
    let bestScore = -1;
    const allTerms = new Set(Object.values(VYAPAR_ALIASES).flat());
    const limit = Math.min(rows.length, 15);
    for (let i = 0; i < limit; i++) {
      let score = 0;
      rows[i].forEach(cell => {
        const nh = normalizeHeader(cell);
        if (!nh) return;
        if (allTerms.has(nh)) score += 3;
        else {
          for (const t of allTerms) {
            if (nh.includes(t) && t.length >= 4) { score += 1; break; }
          }
        }
      });
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function autoMapColumns(headers) {
    const map = {};
    const norms = headers.map(normalizeHeader);
    const used = new Set();

    // Pass 1: exact match
    Object.keys(VYAPAR_ALIASES).forEach(field => {
      const aliases = VYAPAR_ALIASES[field];
      for (const a of aliases) {
        const idx = norms.findIndex((h, i) => h === a && !used.has(i));
        if (idx !== -1) {
          map[field] = idx;
          if (field !== 'status' && field !== 'balance') used.add(idx);
          break;
        }
      }
    });
    // Pass 2: partial contains match for unmapped fields
    Object.keys(VYAPAR_ALIASES).forEach(field => {
      if (map[field] != null) return;
      const aliases = VYAPAR_ALIASES[field];
      for (const a of aliases) {
        if (a.length < 4) continue;
        const idx = norms.findIndex((h, i) => h.includes(a) && !used.has(i));
        if (idx !== -1) {
          map[field] = idx;
          if (field !== 'status' && field !== 'balance') used.add(idx);
          break;
        }
      }
    });

    // If total not found separately, only fall back to amount when this is NOT an item-details sheet
    if (map.total == null && map.amount != null && map.itemName == null) map.total = map.amount;
    if (map.amount == null && map.total != null) map.amount = map.total;
    return map;
  }

  function isDuplicateTxn(bill) {
    const tok = caps(bill.tokenNo || '').trim();
    const out = caps(bill.outlet || '').trim();
    const pKey = normNameKey(bill.partyName);
    return window.AppTxns.some(t => {
      if (t.type === 'PAYMENT') return false;
      const tTok = caps(t.tokenNo || '').trim();
      const tOut = caps(t.outlet || '').trim();
      const tP = normNameKey(t.partyName);
      const outMatch = !out || !tOut || out === tOut;
      if (tok && tTok && tok === tTok && outMatch && pKey === tP) return true;
      if (!tok && t.date === bill.date && outMatch && pKey === tP && Math.abs(round2(t.total) - round2(bill.total)) <= 0.01) return true;
      return false;
    });
  }

  function detectVyaparPairedSheets(parsed) {
    if (!parsed || !parsed.isExcel || !Array.isArray(parsed.sheetNames) || parsed.sheetNames.length < 2) {
      return { primarySheet: parsed ? parsed.activeSheet : '', pairedItemsSheet: '' };
    }
    let summarySheet = '';
    let itemsSheet = '';
    const sheetMeta = parsed.sheetNames.map(sn => {
      const rows = (parsed.sheets && parsed.sheets[sn]) || [];
      if (rows.length < 2) return { sn, rowsLen: rows.length, hasItems: false, hasTotals: false };
      const hIdx = findHeaderRowIndex(rows);
      const map = autoMapColumns(rows[hIdx] || []);
      return {
        sn,
        rowsLen: rows.length,
        hasItems: map.itemName != null,
        hasTotals: (map.total != null || map.balance != null || map.paid != null)
      };
    });

    // Prefer sheet named like "Sale Report" / "Sales" without itemName as summary
    const sumCand = sheetMeta.find(m => m.rowsLen >= 2 && !m.hasItems && m.hasTotals && /sale|report|bill|txn/i.test(m.sn))
      || sheetMeta.find(m => m.rowsLen >= 2 && !m.hasItems && m.hasTotals);
    const itmCand = sheetMeta.find(m => m.rowsLen >= 2 && m.hasItems && /item|detail/i.test(m.sn))
      || sheetMeta.find(m => m.rowsLen >= 2 && m.hasItems);

    if (sumCand && itmCand && sumCand.sn !== itmCand.sn) {
      summarySheet = sumCand.sn;
      itemsSheet = itmCand.sn;
      return { primarySheet: summarySheet, pairedItemsSheet: itemsSheet };
    }
    return { primarySheet: parsed.activeSheet, pairedItemsSheet: '' };
  }

  function buildPairedItemsIndex(itemsSheetRows, activePrefixes) {
    const byTokParty = new Map();
    const byTok = new Map();
    const byDateParty = new Map();
    if (!Array.isArray(itemsSheetRows) || itemsSheetRows.length < 2) {
      return { byTokParty, byTok, byDateParty };
    }
    const hIdx = findHeaderRowIndex(itemsSheetRows);
    const headers = itemsSheetRows[hIdx] || [];
    const colMap = autoMapColumns(headers);
    if (colMap.itemName == null) return { byTokParty, byTok, byDateParty };
    const get = (row, field) => (colMap[field] != null && row[colMap[field]] != null) ? String(row[colMap[field]]).trim() : '';

    const pushTo = (map, k, item) => {
      if (!k) return;
      let arr = map.get(k);
      if (!arr) { arr = []; map.set(k, arr); }
      arr.push(item);
    };

    itemsSheetRows.slice(hIdx + 1).forEach(row => {
      const itemName = caps(get(row, 'itemName'));
      if (!itemName) return;
      const rawParty = get(row, 'partyName');
      const baseParty = caps(rawParty).replace(/\s+/g, ' ').trim();
      const partyName = (activePrefixes && activePrefixes.length && baseParty)
        ? stripCustomPrefixes(baseParty, activePrefixes)
        : baseParty;
      const tokenNo = caps(get(row, 'tokenNo')).trim();
      const date = parseFlexibleDate(get(row, 'date'));
      const itemCat = caps(get(row, 'category'));
      const qtyRaw = parseAmount(get(row, 'qty'));
      const qty = qtyRaw > 0 ? qtyRaw : 1;
      const rateRaw = parseAmount(get(row, 'rate'));
      const lineAmtRaw = parseAmount(get(row, 'amount'));
      const amt = lineAmtRaw > 0 ? lineAmtRaw : round2(qty * rateRaw);
      const rate = rateRaw > 0 ? rateRaw : (qty > 0 ? round2(amt / qty) : amt);

      const itemObj = {
        itemId: '',
        name: itemName,
        category: itemCat || 'VYAPAR',
        code: '',
        qty: round2(qty),
        rate: round2(rate),
        amount: round2(amt)
      };

      if (tokenNo && partyName) pushTo(byTokParty, `${tokenNo}|${partyName}`, itemObj);
      if (tokenNo) pushTo(byTok, tokenNo, itemObj);
      if (date && partyName) pushTo(byDateParty, `${date}|${partyName}`, itemObj);
    });
    return { byTokParty, byTok, byDateParty };
  }

  // --- Group Excel/CSV rows into bills according to mapping (with optional pre-import prefix stripping & paired items merge) ---
  function buildVyaparPreview(dataRows, colMap, unpaidOnly, skipNonSale, stripPrefixes = true, prefixRaw = DEFAULT_IMPORT_PREFIXES, pairedItemsRows = null) {
    const get = (row, field) => (colMap[field] != null && row[colMap[field]] != null) ? String(row[colMap[field]]).trim() : '';
    const defaultOutlet = (window.AppOutlets && typeof window.AppOutlets.getDefault === 'function')
      ? window.AppOutlets.getDefault()
      : 'AVM 1';
    const activePrefixes = stripPrefixes ? parsePrefixList(prefixRaw) : [];
    const groups = new Map();
    let skippedTypeRows = 0;
    let skippedCancelledCount = 0;
    let strippedPrefixBills = 0;

    dataRows.forEach((row, idx) => {
      const txnType = normalizeHeader(get(row, 'txnType'));
      if (skipNonSale && txnType && !txnType.includes('sale') && !txnType.includes('invoice') && !txnType.includes('credit')) {
        skippedTypeRows++;
        return;
      }
      const statusCell = caps(get(row, 'status'));
      if (/CANCEL|VOID/.test(statusCell)) {
        skippedCancelledCount++;
        return;
      }

      const rawParty = get(row, 'partyName');
      const rawPhone = cleanPhoneDisplay(get(row, 'phone'));
      const basePartyName = caps(rawParty || (rawPhone ? 'CUSTOMER ' + rawPhone.slice(-4) : '')).replace(/\s+/g, ' ').trim();
      const partyName = (activePrefixes.length && basePartyName)
        ? stripCustomPrefixes(basePartyName, activePrefixes)
        : basePartyName;
      const wasStripped = Boolean(basePartyName && partyName && partyName !== basePartyName);
      if (!partyName) return;

      const date = parseFlexibleDate(get(row, 'date'));
      const tokenNo = caps(get(row, 'tokenNo'));
      const outlet = caps(get(row, 'outlet')) || defaultOutlet;
      const address = caps(get(row, 'address'));
      const itemName = caps(get(row, 'itemName'));
      const itemCat = caps(get(row, 'category'));
      const qtyRaw = parseAmount(get(row, 'qty'));
      const qty = qtyRaw > 0 ? qtyRaw : 1;
      const rateRaw = parseAmount(get(row, 'rate'));
      const lineAmtRaw = parseAmount(get(row, 'amount'));
      const totalRaw = parseAmount(get(row, 'total'));
      const paidRaw = get(row, 'paid') !== '' ? parseAmount(get(row, 'paid')) : null;
      const balCell = get(row, 'balance');
      const payMode = caps(get(row, 'payMode'));
      const note = caps(get(row, 'note'));

      const key = tokenNo ? `OUT:${outlet}|TOK:${tokenNo}|P:${partyName}` : `ROW:${idx}|D:${date}|P:${partyName}`;
      if (!groups.has(key)) {
        if (wasStripped) strippedPrefixBills++;
        groups.set(key, {
          key, date, tokenNo, outlet, partyName, phone: rawPhone, address, payMode,
          items: [], rowSum: 0, headerTotal: 0, paidVal: null, balVal: null, statusText: '', notes: []
        });
      }
      const g = groups.get(key);
      if (!g.phone && rawPhone) g.phone = rawPhone;
      if (!g.address && address) g.address = address;
      if (!g.payMode && payMode) g.payMode = payMode;
      if (note && !g.notes.includes(note)) g.notes.push(note);
      if (statusCell) g.statusText = statusCell;
      const isLineAmountFallback = (colMap.itemName != null && colMap.total != null && colMap.total === colMap.amount);
      if (!isLineAmountFallback && totalRaw > g.headerTotal) g.headerTotal = totalRaw;
      if (paidRaw != null && (g.paidVal == null || paidRaw > g.paidVal)) g.paidVal = paidRaw;

      // Balance column may contain text like "UNPAID" or numeric amount
      if (balCell) {
        const numericBal = parseAmount(balCell);
        if (/\d/.test(balCell) && numericBal >= 0) {
          if (g.balVal == null || numericBal > g.balVal) g.balVal = numericBal;
        }
      }

      if (itemName) {
        const amt = lineAmtRaw > 0 ? lineAmtRaw : round2(qty * rateRaw);
        const rate = rateRaw > 0 ? rateRaw : (qty > 0 ? round2(amt / qty) : amt);
        g.items.push({
          itemId: '',
          name: itemName,
          category: itemCat || 'VYAPAR',
          code: '',
          qty: round2(qty),
          rate: round2(rate),
          amount: round2(amt)
        });
        g.rowSum = round2(g.rowSum + amt);
      }
    });

    const pairedIdx = pairedItemsRows ? buildPairedItemsIndex(pairedItemsRows, activePrefixes) : null;
    const bills = [];
    let dupCount = 0;
    let skippedPaidCount = 0;
    let itemsAttachedBills = 0;
    let maxTok = 0;
    const maxTokByOutlet = {};
    const newPartiesMap = new Map();
    const existingSnapshot = (state.partiesLoaded ? state.latestParties : window.AppParties).slice();

    groups.forEach(g => {
      // If summary sheet has no line items, attach real items from paired "Sale Items" sheet
      if (!g.items.length && pairedIdx) {
        const tok = caps(g.tokenNo || '').trim();
        const pnm = g.partyName;
        const matched = (tok && pnm && pairedIdx.byTokParty.get(`${tok}|${pnm}`))
          || (tok && pairedIdx.byTok.get(tok))
          || (g.date && pnm && pairedIdx.byDateParty.get(`${g.date}|${pnm}`))
          || null;
        if (matched && matched.length) {
          g.items = matched.map(it => ({ ...it }));
          g.rowSum = round2(g.items.reduce((s, it) => s + Number(it.amount || 0), 0));
          itemsAttachedBills++;
        }
      }
      // Preserve recorded Bill Total from CSV when present; fall back to item sum only if Bill Total is blank/0
      const total = round2(g.headerTotal > 0.01 ? g.headerTotal : g.rowSum);
      if (total <= 0.01) return;
      const subtotal = round2(g.rowSum > total + 0.01 ? g.rowSum : total);
      const discount = round2(Math.max(0, subtotal - total));

      let paid = 0;
      let balance = total;
      const statusUp = g.statusText || '';
      const isMarkedUnpaid = /UNPAID|DUE|CREDIT|PENDING|NOT PAID|NOT RECEIVED/.test(statusUp) && !/PARTIAL/.test(statusUp);
      const isMarkedPaid = /\bPAID\b|\bRECEIVED\b|\bSETTLED\b/.test(statusUp) && !isMarkedUnpaid && !/PARTIAL/.test(statusUp);

      if (g.balVal != null) {
        balance = Math.max(0, Math.min(total, round2(g.balVal)));
        paid = round2(total - balance);
      } else if (g.paidVal != null) {
        paid = Math.max(0, Math.min(total, round2(g.paidVal)));
        balance = round2(total - paid);
      } else if (isMarkedPaid) {
        paid = total;
        balance = 0;
      } else if (isMarkedUnpaid) {
        paid = 0;
        balance = total;
      } else {
        // Default: treat rows from unpaid export as unpaid when no paid/balance column exists
        paid = 0;
        balance = total;
      }

      const status = paid >= total - 0.01 ? 'PAID' : (paid <= 0.01 ? 'UNPAID' : 'PARTIAL');
      if (unpaidOnly && status === 'PAID') {
        skippedPaidCount++;
        return;
      }

      if (!g.items.length) {
        g.items.push({
          itemId: '',
          name: 'VYAPAR BILL',
          category: 'IMPORTED',
          code: '',
          qty: 1,
          rate: total,
          amount: total
        });
      }

      const billObj = {
        date: g.date,
        tokenNo: g.tokenNo,
        outlet: g.outlet,
        partyName: g.partyName,
        phone: g.phone,
        address: g.address,
        items: g.items,
        subtotal,
        discount,
        total,
        paid,
        balance,
        status,
        paymentMode: paid > 0.01 ? (g.payMode || 'CASH') : 'Unpaid',
        note: g.notes.join(' | ')
      };

      if (isDuplicateTxn(billObj)) {
        dupCount++;
        return;
      }

      const tn = parseTokenNum(g.tokenNo);
      if (tn) {
        if (tn > maxTok) maxTok = tn;
        const oKey = g.outlet || defaultOutlet;
        if (!maxTokByOutlet[oKey] || tn > maxTokByOutlet[oKey]) maxTokByOutlet[oKey] = tn;
      }

      const cand = { dispatchId: '', name: g.partyName, phone: g.phone, address: g.address };
      if (!findMatchingParty(cand, existingSnapshot)) {
        const pKey = normPhoneKey(g.phone);
        const nKey = normNameKey(g.partyName);
        const npKey = pKey ? `${nKey}|${pKey}` : `NO_PHONE|${nKey}|${g.tokenNo || idx}`;
        if (!newPartiesMap.has(npKey)) {
          newPartiesMap.set(npKey, { name: g.partyName, phone: g.phone, address: g.address });
          existingSnapshot.push({ id: '__pending_' + npKey, name: g.partyName, phone: g.phone, address: g.address });
        }
      }
      bills.push(billObj);
    });

    // Sort bills strictly token-wise (increasing order) so imports & reports stay in exact token sequence
    bills.sort((a, b) => {
      const ta = parseTokenNum(a.tokenNo);
      const tb = parseTokenNum(b.tokenNo);
      if (ta != null && tb != null && ta !== tb) return ta - tb;
      if (ta != null && tb == null) return -1;
      if (ta == null && tb != null) return 1;
      const da = String(a.date || '');
      const db = String(b.date || '');
      if (da !== db) return da.localeCompare(db);
      return String(a.tokenNo || '').localeCompare(String(b.tokenNo || ''), undefined, { numeric: true });
    });

    const totalUnpaidSum = round2(bills.reduce((s, b) => s + b.balance, 0));
    return {
      bills,
      newPartiesCount: newPartiesMap.size,
      dupCount,
      skippedPaidCount,
      skippedCancelledCount,
      skippedTypeRows,
      strippedPrefixBills,
      itemsAttachedBills,
      maxTok,
      maxTokByOutlet,
      totalUnpaidSum
    };
  }

  // --- Bulk Import Parties Helper ---
  async function bulkAddParties(candidates, sourceTag, progressEl, options = {}) {
    const silent = Boolean(options && options.silent);
    const skipExistingPhone = Boolean(options && options.skipExistingPhone);
    const requirePhone = Boolean(options && options.requirePhone);
    if (!AppDB.requireOnline()) return 0;
    const working = (state.partiesLoaded ? state.latestParties : window.AppParties).slice();
    const existingPhones = new Set();
    working.forEach(p => {
      const pk = normPhoneKey(p && p.phone);
      if (pk) existingPhones.add(pk);
    });

    const toInsert = [];
    candidates.forEach(c => {
      const name = caps(String(c.name || '').trim());
      const phone = cleanPhoneDisplay(c.phone || '');
      const pKey = normPhoneKey(phone);
      const address = caps(String(c.address || '').trim());
      const notes = caps(String(c.notes || '').trim());
      const openingBalance = round2(c.openingBalance || 0);
      if (!name && !phone) return;
      if (requirePhone && !pKey) return;
      if (skipExistingPhone && pKey && existingPhones.has(pKey)) return;
      const cand = { dispatchId: '', name: name || ('CUSTOMER ' + phone.slice(-4)), phone, address };
      if (findMatchingParty(cand, working)) return;
      const docData = {
        name: cand.name,
        phone,
        address,
        openingBalance,
        notes,
        source: sourceTag,
        createdAt: AppDB.serverTimestamp(),
        updatedAt: AppDB.serverTimestamp()
      };
      toInsert.push(docData);
      working.push({ id: '__new_' + toInsert.length, ...docData });
      if (pKey) existingPhones.add(pKey);
    });

    if (!toInsert.length) {
      if (!silent) toast('All selected contacts already exist');
      return 0;
    }

    let done = 0;
    const createdLocal = [];
    for (let i = 0; i < toInsert.length; i += 350) {
      const chunk = toInsert.slice(i, i + 350);
      const batch = AppDB.db.batch();
      chunk.forEach(d => {
        const ref = AppDB.collections.parties.doc();
        batch.set(ref, d);
        createdLocal.push({ id: ref.id, ...d });
      });
      await batch.commit();
      done += chunk.length;
      if (progressEl) progressEl.textContent = `Imported ${done} / ${toInsert.length}...`;
    }
    if (createdLocal.length && window.AppCustomerDB && typeof AppCustomerDB.syncParty === 'function') {
      setTimeout(() => {
        createdLocal.forEach(p => { try { AppCustomerDB.syncParty(p); } catch {} });
      }, 250);
    }
    toast(`Imported ${done} customer${done === 1 ? '' : 's'}`);
    return done;
  }

  // --- Custom Field-Selectable Exports (Excel .xlsx & CSV) ---
  const EXP_PREFS_KEY = 'avm_custom_export_prefs_v1';
  const EXPORT_SCHEMAS = {
    txns: [
      { key: 'date', label: 'Date', def: true, essential: true, get: (t) => t.date || '' },
      { key: 'tokenNo', label: 'Token No', def: true, essential: true, get: (t) => caps(t.tokenNo || '') },
      { key: 'outlet', label: 'Outlet', def: false, essential: false, get: (t) => caps(t.outlet || '') },
      { key: 'type', label: 'Type', def: true, essential: false, get: (t) => (t.type === 'PAYMENT' ? 'PAYMENT' : 'SALE') },
      { key: 'partyName', label: 'Customer Name', def: true, essential: true, get: (t) => caps(t.partyName || '') },
      { key: 'phone', label: 'Phone', def: true, essential: true, get: (t) => String(t.partyPhone || '') },
      {
        key: 'items',
        label: 'Items',
        def: true,
        essential: false,
        get: (t) => (Array.isArray(t.items)
          ? t.items.map(i => `${caps(i.name)} (${round2(i.qty)}x${round2(i.rate)})`).join(' | ')
          : '')
      },
      { key: 'subtotal', label: 'Subtotal', def: false, essential: false, num: true, get: (t) => (t.type === 'PAYMENT' ? 0 : round2(t.subtotal || t.total || 0)) },
      { key: 'discount', label: 'Discount', def: false, essential: false, num: true, get: (t) => (t.type === 'PAYMENT' ? 0 : round2(t.discount || 0)) },
      { key: 'total', label: 'Total', def: true, essential: true, num: true, get: (t) => (t.type === 'PAYMENT' ? 0 : round2(t.total || 0)) },
      { key: 'paid', label: 'Paid', def: true, essential: true, num: true, get: (t) => (t.type === 'PAYMENT' ? round2(t.amount || 0) : round2(t.paid || 0)) },
      { key: 'balance', label: 'Balance', def: true, essential: true, num: true, get: (t) => (t.type === 'PAYMENT' ? 0 : round2((t.total || 0) - (t.paid || 0))) },
      { key: 'status', label: 'Status', def: true, essential: true, get: (t) => t.status || (t.type === 'PAYMENT' ? 'PAID' : 'UNPAID') },
      { key: 'paymentMode', label: 'Payment Mode', def: false, essential: false, get: (t) => caps(t.paymentMode || '') },
      { key: 'note', label: 'Note', def: false, essential: false, get: (t) => caps(t.note || '') }
    ],
    parties: [
      { key: 'name', label: 'Customer Name', def: true, essential: true, get: (p) => caps(p.name || '') },
      { key: 'phone', label: 'Phone', def: true, essential: true, get: (p) => String(p.phone || '') },
      { key: 'address', label: 'Address', def: true, essential: false, get: (p) => caps(p.address || '') },
      { key: 'openingBalance', label: 'Opening Balance', def: false, essential: false, num: true, get: (p) => round2(p.openingBalance || 0) },
      { key: 'currentBalance', label: 'Current Balance', def: true, essential: true, num: true, get: (p) => (window.getPartyBalance ? round2(window.getPartyBalance(p.id)) : round2(p.openingBalance || 0)) },
      { key: 'notes', label: 'Notes', def: false, essential: false, get: (p) => caps(p.notes || '') }
    ],
    items: [
      { key: 'name', label: 'Item Name', def: true, essential: true, get: (it) => caps(it.name || '') },
      { key: 'category', label: 'Category', def: true, essential: true, get: (it) => caps(it.category || '') },
      { key: 'price', label: 'Sale Price', def: true, essential: true, num: true, get: (it) => round2(it.price || 0) },
      { key: 'code', label: 'Code', def: true, essential: false, get: (it) => caps(it.code || '') }
    ]
  };

  function defaultSelectedMap(dataset) {
    const out = {};
    (EXPORT_SCHEMAS[dataset] || []).forEach(col => { out[col.key] = Boolean(col.def); });
    return out;
  }

  function loadExportState() {
    const base = {
      dataset: 'txns',       // 'txns' | 'parties' | 'items'
      format: 'xlsx',        // 'xlsx' | 'csv'
      txnFilter: 'ALL',      // 'ALL' | 'UNPAID' | 'PAID'
      partyFilter: 'ALL',    // 'ALL' | 'DUE'
      selected: {
        txns: defaultSelectedMap('txns'),
        parties: defaultSelectedMap('parties'),
        items: defaultSelectedMap('items')
      }
    };
    try {
      const raw = localStorage.getItem(EXP_PREFS_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && typeof saved === 'object') {
          if (['txns', 'parties', 'items'].includes(saved.dataset)) base.dataset = saved.dataset;
          if (['xlsx', 'csv'].includes(saved.format)) base.format = saved.format;
          if (['ALL', 'UNPAID', 'PAID'].includes(saved.txnFilter)) base.txnFilter = saved.txnFilter;
          if (['ALL', 'DUE'].includes(saved.partyFilter)) base.partyFilter = saved.partyFilter;
          if (saved.selected && typeof saved.selected === 'object') {
            ['txns', 'parties', 'items'].forEach(ds => {
              if (saved.selected[ds] && typeof saved.selected[ds] === 'object') {
                Object.keys(base.selected[ds]).forEach(k => {
                  if (typeof saved.selected[ds][k] === 'boolean') base.selected[ds][k] = saved.selected[ds][k];
                });
              }
            });
          }
        }
      }
    } catch {}
    return base;
  }

  const expState = loadExportState();

  function saveExportState() {
    try { localStorage.setItem(EXP_PREFS_KEY, JSON.stringify(expState)); } catch {}
  }

  function getFilteredExportRecords(dataset) {
    if (dataset === 'txns') {
      const all = Array.isArray(window.AppTxns) ? window.AppTxns : [];
      if (expState.txnFilter === 'UNPAID') {
        return all.filter(t => t.type !== 'PAYMENT' && round2((t.total || 0) - (t.paid || 0)) > 0.01);
      }
      if (expState.txnFilter === 'PAID') {
        return all.filter(t => t.type === 'PAYMENT' || round2((t.total || 0) - (t.paid || 0)) <= 0.01);
      }
      return all;
    }
    if (dataset === 'parties') {
      const all = Array.isArray(window.AppParties) ? window.AppParties : [];
      if (expState.partyFilter === 'DUE') {
        return all.filter(p => {
          const bal = window.getPartyBalance ? round2(window.getPartyBalance(p.id)) : round2(p.openingBalance || 0);
          return bal > 0.01;
        });
      }
      return all;
    }
    return Array.isArray(window.AppItems) ? window.AppItems : [];
  }

  function writeTableExport(aoa, baseFileName, sheetName, format) {
    if (format === 'xlsx') {
      if (window.XLSX && window.XLSX.utils && typeof window.XLSX.writeFile === 'function') {
        const ws = window.XLSX.utils.aoa_to_sheet(aoa);
        // Auto-size columns cleanly (capped at 42 chars)
        const colWidths = (aoa[0] || []).map((hdr, ci) => {
          let maxLen = String(hdr || '').length;
          for (let ri = 1; ri < Math.min(aoa.length, 500); ri++) {
            const v = aoa[ri][ci];
            const len = v == null ? 0 : String(v).length;
            if (len > maxLen) maxLen = len;
          }
          return { wch: Math.min(42, Math.max(10, maxLen + 3)) };
        });
        ws['!cols'] = colWidths;
        const wb = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(wb, ws, String(sheetName || 'Export').slice(0, 31));
        window.XLSX.writeFile(wb, `${baseFileName}.xlsx`);
        return 'xlsx';
      }
      toast('Excel library offline — exported as CSV instead');
    }
    const lines = aoa.map(row => row.map(csvCell).join(','));
    downloadFile(`${baseFileName}.csv`, lines.join('\r\n'), 'text/csv;charset=utf-8;');
    return 'csv';
  }

  function runCustomExport(datasetOverride, formatOverride) {
    const dataset = datasetOverride || expState.dataset;
    const format = formatOverride || expState.format;
    const schema = EXPORT_SCHEMAS[dataset] || [];
    const selMap = expState.selected[dataset] || {};
    const activeCols = schema.filter(c => selMap[c.key]);
    if (!activeCols.length) {
      toast('Select at least 1 field to export');
      return;
    }
    const records = getFilteredExportRecords(dataset);
    const header = activeCols.map(c => c.label);
    const aoa = [header];
    records.forEach(rec => {
      aoa.push(activeCols.map(c => {
        const val = c.get(rec);
        return c.num ? round2(val) : (val == null ? '' : String(val));
      }));
    });

    const labelMap = { txns: 'transactions', parties: 'parties', items: 'items' };
    const sheetMap = { txns: 'Transactions', parties: 'Parties', items: 'Items' };
    const filterTag = dataset === 'txns' && expState.txnFilter !== 'ALL'
      ? `-${expState.txnFilter.toLowerCase()}`
      : (dataset === 'parties' && expState.partyFilter !== 'ALL' ? '-due' : '');
    const baseName = `avm-${labelMap[dataset] || dataset}${filterTag}-${todayLocal()}`;
    const usedFmt = writeTableExport(aoa, baseName, sheetMap[dataset] || 'Export', format);
    toast(`Exported ${records.length} ${labelMap[dataset] || 'rows'} (${activeCols.length} fields, ${usedFmt.toUpperCase()})`);
  }

  function exportPartiesCSV() {
    runCustomExport('parties', 'csv');
  }

  function exportItemsCSV() {
    runCustomExport('items', 'csv');
  }

  function exportTxnsCSV() {
    runCustomExport('txns', 'csv');
  }

  function downloadSampleVyaparCSV() {
    const rows = [
      ['Date', 'Invoice/Token No', 'Party Name', 'Phone No', 'Item Name', 'Quantity', 'Unit', 'Rate', 'Amount', 'Payment Status/Balance Due'],
      ['20/12/2026', '1632', 'RAJESH PATIL', '9822000001', 'SHIRT DRYCLEAN', '2', 'PCS', '40', '80', '160'],
      ['20/12/2026', '1632', 'RAJESH PATIL', '9822000001', 'SAREE DRYCLEAN', '1', 'PCS', '80', '80', '160'],
      ['21/12/2026', '1633', 'ANITA KULKARNI', '9822000002', 'WASH & IRON', '3', 'KG', '90', '270', 'UNPAID']
    ];
    downloadFile('vyapar-unpaid-sample.csv', rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8;');
  }

  function downloadSampleItemsCSV() {
    const rows = [
      ['Item Name', 'Sale Price', 'Category', 'Item Code'],
      ['SHIRT DRYCLEAN', '50', 'DRYCLEAN', 'DC01'],
      ['PANT DRYCLEAN', '50', 'DRYCLEAN', 'DC02'],
      ['SAREE DRYCLEAN', '120', 'DRYCLEAN', 'DC03'],
      ['WASH & IRON (PER KG)', '90', 'WASH & IRON', 'WI01'],
      ['STEAM PRESS SHIRT', '20', 'STEAM PRESS', 'SP01']
    ];
    downloadFile('avm-items-sample.csv', rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8;');
  }

  const ITEM_COL_ALIASES = {
    name: ['item name', 'item', 'product', 'service', 'name', 'garment', 'particulars', 'description'],
    price: ['sale price', 'price', 'rate', 'selling price', 'price/unit', 'unit price', 'mrp', 'amount'],
    category: ['category', 'group', 'item category', 'service type', 'type'],
    code: ['item code', 'code', 'sku', 'barcode', 'hsn']
  };

  function autoMapItemColumns(headers) {
    const map = {};
    const norms = headers.map(normalizeHeader);
    const used = new Set();
    Object.keys(ITEM_COL_ALIASES).forEach(field => {
      for (const a of ITEM_COL_ALIASES[field]) {
        const idx = norms.findIndex((h, i) => h === a && !used.has(i));
        if (idx !== -1) { map[field] = idx; used.add(idx); break; }
      }
    });
    Object.keys(ITEM_COL_ALIASES).forEach(field => {
      if (map[field] != null) return;
      for (const a of ITEM_COL_ALIASES[field]) {
        if (a.length < 4) continue;
        const idx = norms.findIndex((h, i) => h.includes(a) && !used.has(i));
        if (idx !== -1) { map[field] = idx; used.add(idx); break; }
      }
    });
    if (map.name == null && headers.length >= 1) map.name = 0;
    if (map.price == null && headers.length >= 2) map.price = 1;
    return map;
  }

  function buildItemsPreview(dataRows, colMap, updateExisting) {
    const get = (row, f) => (colMap[f] != null && row[colMap[f]] != null) ? String(row[colMap[f]]).trim() : '';
    const existingByName = new Map();
    (window.AppItems || []).forEach(it => {
      const k = normNameKey(it.name);
      if (k) existingByName.set(k, it);
    });

    const seenLocal = new Set();
    const toCreate = [];
    const toUpdate = [];
    let skippedDup = 0;

    dataRows.forEach(row => {
      const name = caps(get(row, 'name'));
      if (!name) return;
      const key = normNameKey(name);
      if (seenLocal.has(key)) return;
      seenLocal.add(key);

      const price = Math.max(0, round2(parseAmount(get(row, 'price'))));
      const category = caps(get(row, 'category') || 'DRYCLEAN');
      const code = caps(get(row, 'code'));

      const ex = existingByName.get(key);
      if (ex) {
        if (updateExisting) {
          toUpdate.push({ id: ex.id, name, price, category: category || caps(ex.category || 'DRYCLEAN'), code: code || caps(ex.code || ''), oldPrice: round2(ex.price || 0) });
        } else {
          skippedDup++;
        }
      } else {
        toCreate.push({ name, price, category, code });
      }
    });

    return { toCreate, toUpdate, skippedDup };
  }

  // --- Full Modal UI ---
  let pendingContacts = [];
  let lastRawContacts = [];
  let contactFilterAvmOnly = true;
  let contactStripAvm = true;
  let nativeContactsSyncing = false;
  let nativeAutoSyncedOnce = false;
  let vyaparState = null;
  let itemsCsvState = null;

  function openSyncScreen(startTab = 'contacts') {
    if (!canImportExport()) {
      toast('Owner access only');
      return;
    }
    state.activeTab = (startTab === 'dispatch' ? 'contacts' : startTab);
    state.modalOpen = true;

    AppActions.openScreen(`
      <div class="mod-header">
        <button class="mod-back" id="ie-back-btn">←</button>
        <div class="mod-title">SYNC &amp; BULK IMPORT</div>
      </div>
      <div class="mod-body" style="padding-bottom:44px;">
        <div class="ie-tabs" id="ie-tabs">
          <button type="button" class="ie-tab" data-iet="contacts">Contacts</button>
          <button type="button" class="ie-tab" data-iet="addresses">Address</button>
          <button type="button" class="ie-tab" data-iet="vyapar">Vyapar</button>
          <button type="button" class="ie-tab" data-iet="items">Items</button>
          <button type="button" class="ie-tab" data-iet="backup">Backup</button>
        </div>
        <div id="ie-tab-body"></div>
      </div>
    `);

    document.getElementById('ie-back-btn').onclick = () => {
      state.modalOpen = false;
      AppActions.closeScreen();
    };
    document.getElementById('ie-tabs').onclick = (e) => {
      const b = e.target.closest('.ie-tab');
      if (!b) return;
      state.activeTab = b.dataset.iet;
      renderActiveTab();
    };
    renderActiveTab();
  }

  function renderActiveTab() {
    document.querySelectorAll('#ie-tabs .ie-tab').forEach(b => {
      b.classList.toggle('active', b.dataset.iet === state.activeTab);
    });
    const host = document.getElementById('ie-tab-body');
    if (!host) return;

    if (state.activeTab === 'dispatch') renderDispatchTab(host);
    else if (state.activeTab === 'contacts') renderContactsTab(host);
    else if (state.activeTab === 'addresses') renderAddressesTab(host);
    else if (state.activeTab === 'vyapar') renderVyaparTab(host);
    else if (state.activeTab === 'items') renderItemsTab(host);
    else renderBackupTab(host);
  }

  function renderDispatchTab(host) {
    const counts = countPendingDispatch(false);
    const connected = state.dispatchLoaded && state.dispatchDocs.length > 0 && !state.dispatchError;
    const pillClass = connected ? 'ok' : (state.dispatchError ? 'err' : 'warn');
    const pillText = connected
      ? `Connected • ${state.dispatchDocs.length} customers found`
      : (state.dispatchError ? 'Connection Error' : (state.dispatchLoaded ? '0 customers at this path' : 'Checking Firestore...'));

    const lastStr = state.lastSyncedAt
      ? new Date(state.lastSyncedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
      : 'Not synced yet';

    host.innerHTML = `
      <div class="ie-card">
        <h4>Two-Way Firebase Sync (Billing ↔ Rider App)</h4>
        <p class="ie-muted">New Dispatch customers pull into Billing (ALL CAPS), and newly added Billing parties push to your Rider app (name, flat, society, phone). Deletes in Billing never delete from Rider app.</p>
        <div class="ie-status-pill ${pillClass}">${esc(pillText)}</div>
        ${state.dispatchError ? `<div class="ie-muted" style="color:#be123c;">${esc(state.dispatchError)}</div>` : ''}
        <div class="ie-kpis">
          <div class="ie-kpi"><small>In Rider App</small><strong>${state.dispatchDocs.length}</strong></div>
          <div class="ie-kpi"><small>To Pull / Push</small><strong>${counts.newCount} / ${countPendingPushToDispatch()}</strong></div>
          <div class="ie-kpi"><small>In Billing</small><strong>${window.AppParties.length}</strong></div>
        </div>
        <div class="ie-muted" style="margin-bottom:6px;">Last sync: <strong>${esc(lastStr)}</strong></div>
        <div class="ie-toggle-row">
          <span>Auto-pull new Rider app customers</span>
          <input type="checkbox" id="ie-auto-chk" ${state.autoSync ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
        </div>
        <div class="ie-toggle-row">
          <span>Auto-push new Billing parties → Rider app</span>
          <input type="checkbox" id="ie-push-chk" ${state.pushToDispatch ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
        </div>
        <div class="ie-btn-row">
          <button type="button" class="ie-btn primary" id="ie-sync-now">Sync Both Ways</button>
          <button type="button" class="ie-btn" id="ie-sync-force">Re-sync Missing</button>
        </div>
      </div>

      <div class="ie-card">
        <h4>Dispatch Firestore Path</h4>
        <p class="ie-muted">If it shows 0 customers, open <strong>artifacts → plw-dispatch-v1 → public</strong> in Firebase Console and paste the exact subcollection path below.</p>
        <input type="text" class="ie-input" id="ie-dsp-path" value="${esc(state.dispatchPath)}" placeholder="artifacts/plw-dispatch-v1/public/data/customers" />
        <button type="button" class="ie-btn navy full" id="ie-save-path">Save &amp; Connect Path</button>
      </div>
    `;

    host.querySelector('#ie-auto-chk').onchange = async (e) => {
      state.autoSync = Boolean(e.target.checked);
      await saveDispatchMeta({ autoSync: state.autoSync });
      toast(state.autoSync ? 'Auto-sync enabled' : 'Auto-sync paused');
      if (state.autoSync && state.dispatchDocs.length) syncDispatchNow({ manual: false });
    };

    host.querySelector('#ie-push-chk').onchange = async (e) => {
      state.pushToDispatch = Boolean(e.target.checked);
      await saveDispatchMeta({ pushToDispatch: state.pushToDispatch });
      toast(state.pushToDispatch ? 'Auto-push to Rider app ON' : 'Auto-push paused');
      if (state.pushToDispatch) pushBillingPartiesToDispatch({ manual: false });
    };

    host.querySelector('#ie-sync-now').onclick = async () => {
      const btn = host.querySelector('#ie-sync-now');
      btn.disabled = true; btn.textContent = 'Syncing...';
      await fetchDispatchDocsOnce(state.dispatchPath);
      await syncDispatchNow({ manual: true, forceReset: false });
      await pushBillingPartiesToDispatch({ manual: true });
      btn.disabled = false; btn.textContent = 'Sync Both Ways';
      renderDispatchTab(host);
    };

    host.querySelector('#ie-sync-force').onclick = async () => {
      if (!confirm('Re-check all Dispatch customers and pull back any missing ones (duplicates by phone/name will still be skipped)?')) return;
      const btn = host.querySelector('#ie-sync-force');
      btn.disabled = true; btn.textContent = 'Syncing...';
      await fetchDispatchDocsOnce(state.dispatchPath);
      await syncDispatchNow({ manual: true, forceReset: true });
      btn.disabled = false; btn.textContent = 'Re-sync Missing';
      renderDispatchTab(host);
    };

    host.querySelector('#ie-save-path').onclick = async () => {
      const next = host.querySelector('#ie-dsp-path').value.trim().replace(/^\/+|\/+$/g, '');
      if (!isValidCollectionPath(next)) {
        toast('Enter a valid collection path (odd segments)');
        return;
      }
      state.dispatchPath = next;
      state.probeDone = true;
      state.dispatchLoaded = false;
      await saveDispatchMeta({ collectionPath: next });
      attachDispatchListener(next);
      toast('Connecting to path...');
      renderDispatchTab(host);
    };
  }

  function renderContactsTab(host) {
    const pickerSupported = Boolean(navigator.contacts && typeof navigator.contacts.select === 'function');
    const selectedNew = pendingContacts.filter(c => c.checked && !c.dup).length;

    host.innerHTML = `
      <div class="ie-card">
        <h4>Bulk Import Phone Contacts</h4>
        <p class="ie-muted">Save customers in phonebook as <strong>AVM NAME</strong> (e.g. <code>AVM RAJESH PATIL</code>). The app filters only AVM contacts, removes <strong>"AVM "</strong> automatically, and skips duplicates.</p>
        <div class="ie-toggle-row" style="border-top:none;padding-top:2px;">
          <span>Only import "AVM ..." contacts</span>
          <input type="checkbox" id="ie-ct-avm-only" ${contactFilterAvmOnly ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
        </div>
        <div class="ie-toggle-row" style="padding-bottom:10px;">
          <span>Remove "AVM " prefix from name</span>
          <input type="checkbox" id="ie-ct-strip-avm" ${contactStripAvm ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
        </div>
        <button type="button" class="ie-btn orange full" id="ie-pick-contacts" ${pickerSupported ? '' : 'disabled'}>
          ${pickerSupported ? 'Pick Multiple from Phone Contacts' : 'Direct Contact Picker Not Supported Here'}
        </button>
        ${!pickerSupported ? `<div class="ie-muted" style="margin-top:6px;margin-bottom:4px;">Use <strong>Chrome on Android</strong> for direct picking, or upload a <strong>.vcf</strong> file from Google Contacts / Phone app below.</div>` : ''}
        <div class="ie-btn-row">
          <button type="button" class="ie-btn primary" id="ie-vcf-btn">Upload .VCF File</button>
          <button type="button" class="ie-btn" id="ie-pcsv-btn">Parties Excel / CSV</button>
        </div>
        <input type="file" id="ie-vcf-input" class="ie-file-input" accept=".vcf,text/vcard,text/x-vcard" />
        <input type="file" id="ie-pcsv-input" class="ie-file-input" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" />
        <div class="ie-progress" id="ie-ct-progress"></div>
      </div>

      <div class="ie-card">
        <h4>Strip Custom Prefix &amp; Auto-Club Exact Matches</h4>
        <p class="ie-muted">Type any leading prefix words (comma-separated) to strip from existing parties &amp; bills. Parties with the <strong>exact same name</strong> after stripping get queued for confirmation (different phones &amp; names like <code>ANIKET TAPKIR 2</code> are kept separate).</p>
        <input type="text" id="ie-px-input" class="ie-input" data-caps="1" autocapitalize="characters" value="${esc(pxState.rawInput)}" placeholder="E.G. AVM, AVM C, ACM C, C, HDFC" />
        <div class="ie-px-chips" id="ie-px-quick">
          <button type="button" class="ie-px-chip" data-addpx="AVM">+ AVM</button>
          <button type="button" class="ie-px-chip" data-addpx="AVM C">+ AVM C</button>
          <button type="button" class="ie-px-chip" data-addpx="ACM C">+ ACM C</button>
          <button type="button" class="ie-px-chip" data-addpx="C">+ C</button>
          <button type="button" class="ie-px-chip" data-addpx="HDFC">+ HDFC</button>
        </div>
        <button type="button" class="ie-btn navy full" id="ie-px-scan-btn">Scan &amp; Preview Changes</button>
        <div id="ie-px-preview-wrap"></div>
        <div class="ie-progress" id="ie-avm-progress"></div>
      </div>

      ${pendingContacts.length ? `
        <div class="ie-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
            <h4 style="margin:0;">Preview (${pendingContacts.length})</h4>
            <button type="button" class="lb-selall" id="ie-ct-toggleall" style="background:none;border:none;color:#0097A7;font-weight:700;font-size:11.5px;cursor:pointer;">Toggle New</button>
          </div>
          <div class="ie-check-list" id="ie-ct-list">
            ${pendingContacts.map((c, idx) => `
              <div class="ie-check-row ${c.dup ? 'dup' : ''}" data-cidx="${idx}">
                <input type="checkbox" ${c.checked && !c.dup ? 'checked' : ''} ${c.dup ? 'disabled' : ''} style="width:17px;height:17px;accent-color:#0097A7;" />
                <div style="min-width:0;">
                  <div class="ie-check-name">${esc(c.name)}</div>
                  <div class="ie-check-sub">${esc([c.phone, c.address].filter(Boolean).join(' • ') || 'No phone')}</div>
                </div>
                <span class="ie-tag ${c.dup ? 'dup' : 'new'}">${c.dup ? 'EXISTS' : 'NEW'}</span>
              </div>
            `).join('')}
          </div>
          <div class="ie-btn-row">
            <button type="button" class="ie-btn" id="ie-ct-clear">Clear</button>
            <button type="button" class="ie-btn primary" id="ie-ct-import" ${selectedNew ? '' : 'disabled'}>Import ${selectedNew} New</button>
          </div>
        </div>` : ''}
    `;

    function stageContacts(rawList, saveRaw = true) {
      if (saveRaw) lastRawContacts = Array.isArray(rawList) ? rawList.slice() : [];
      const existing = (state.partiesLoaded ? state.latestParties : window.AppParties).slice();
      const existingPhones = new Set();
      existing.forEach(p => { const pk = normPhoneKey(p && p.phone); if (pk) existingPhones.add(pk); });
      const seenLocal = new Set();
      pendingContacts = [];
      let skippedNonAvm = 0;
      (rawList || []).forEach(c => {
        const rawName = String(c.name || '').trim();
        if (contactFilterAvmOnly && !hasAvmPrefix(rawName)) {
          skippedNonAvm++;
          return;
        }
        const cleanedName = contactStripAvm && hasAvmPrefix(rawName)
          ? stripAvmPrefix(rawName)
          : caps(rawName);
        const name = caps(cleanedName).trim();
        const phone = cleanPhoneDisplay(c.phone || '');
        const address = caps(String(c.address || '').trim());
        const notes = caps(String(c.notes || '').trim());
        const openingBalance = round2(c.openingBalance || 0);
        if (!name && !phone) return;
        const key = normPhoneKey(phone) || normNameKey(name);
        if (seenLocal.has(key)) return;
        seenLocal.add(key);
        const pKeyCheck = normPhoneKey(phone);
        const dup = Boolean((pKeyCheck && existingPhones.has(pKeyCheck)) || findMatchingParty({ dispatchId: '', name, phone, address }, existing));
        pendingContacts.push({
          name: name || ('CONTACT ' + phone.slice(-4)),
          phone, address, notes, openingBalance,
          dup, checked: !dup
        });
      });
      if (saveRaw && !pendingContacts.length && skippedNonAvm > 0) {
        toast(`No "AVM ..." contacts found (${skippedNonAvm} personal skipped)`);
      }
      renderContactsTab(host);
    }

    host.querySelector('#ie-ct-avm-only').onchange = (e) => {
      contactFilterAvmOnly = Boolean(e.target.checked);
      if (lastRawContacts.length) stageContacts(lastRawContacts, false);
    };
    host.querySelector('#ie-ct-strip-avm').onchange = (e) => {
      contactStripAvm = Boolean(e.target.checked);
      if (lastRawContacts.length) stageContacts(lastRawContacts, false);
    };

    const pxInp = host.querySelector('#ie-px-input');
    const pxQuick = host.querySelector('#ie-px-quick');
    const pxScanBtn = host.querySelector('#ie-px-scan-btn');
    const pxPrevWrap = host.querySelector('#ie-px-preview-wrap');
    const pxProg = host.querySelector('#ie-avm-progress');

    if (pxInp) {
      pxInp.oninput = () => { pxState.rawInput = pxInp.value.toUpperCase(); };
    }
    if (pxQuick) {
      pxQuick.onclick = (e) => {
        const b = e.target.closest('[data-addpx]');
        if (!b || !pxInp) return;
        const word = b.dataset.addpx;
        const cur = parsePrefixList(pxInp.value);
        if (!cur.includes(word)) {
          const next = (pxInp.value.trim() ? pxInp.value.trim().replace(/,+$/, '') + ', ' : '') + word;
          pxInp.value = next;
          pxState.rawInput = next.toUpperCase();
        }
      };
    }

    function renderPxPreview() {
      if (!pxPrevWrap) return;
      const pv = pxState.preview;
      if (!pv) { pxPrevWrap.innerHTML = ''; return; }
      const clubChecked = pv.clubGroups.filter(g => g.checked);

      if (!pv.clubGroups.length && !pv.renameOnly.length) {
        pxPrevWrap.innerHTML = `<div class="ie-muted" style="margin-top:10px;text-align:center;color:#15803D;font-weight:700;">No matching prefixes found for: ${esc(pv.prefixes.join(', ') || '—')}</div>`;
        return;
      }

      const tabsHtml = `
        <div class="ie-px-tabs" id="ie-px-tabs">
          <button type="button" class="ie-px-tab ${pxState.subTab === 'CLUB' ? 'active' : ''}" data-pxt="CLUB">Auto-Club (${pv.clubGroups.length})</button>
          <button type="button" class="ie-px-tab ${pxState.subTab === 'RENAME' ? 'active' : ''}" data-pxt="RENAME">Rename Only (${pv.renameOnly.length})</button>
        </div>`;

      let listHtml = '';
      if (pxState.subTab === 'CLUB') {
        listHtml = pv.clubGroups.length
          ? `<div class="ie-px-scroll">${pv.clubGroups.map((g, gi) => `
              <div class="ie-px-grp ${g.checked ? '' : 'is-off'}">
                <div class="ie-px-grp-head" data-px-gtog="${gi}">
                  <div class="ie-px-grp-title">
                    <input type="checkbox" ${g.checked ? 'checked' : ''} style="width:17px;height:17px;accent-color:#062C54;pointer-events:none;flex-shrink:0;" />
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">→ ${esc(g.cleanName)}</span>
                  </div>
                  <span class="ie-tag new">${g.members.length} parties</span>
                </div>
                ${g.members.map(m => `
                  <div class="ie-px-grp-row">
                    <div style="min-width:0;flex:1;">
                      <div style="font-weight:700;color:#062C54;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(m.origName)}</div>
                      <div style="font-size:10.5px;color:#64748B;">${esc(m.party.phone || 'No phone')} • <strong>${m.bills} bill${m.bills === 1 ? '' : 's'}</strong></div>
                    </div>
                    ${m.due > 0.01 ? `<span style="font-size:11px;font-weight:700;color:#BE123C;white-space:nowrap;">Due ${fmtRs(m.due)}</span>` : '<span style="font-size:10.5px;color:#15803D;font-weight:600;">₹0</span>'}
                  </div>
                `).join('')}
              </div>`).join('')}</div>`
          : `<div class="ie-muted" style="text-align:center;padding:12px 4px;">No exact-name duplicates to auto-club.</div>`;
      } else {
        listHtml = pv.renameOnly.length
          ? `<div class="ie-check-list">${pv.renameOnly.map(m => `
              <div class="ie-check-row" style="grid-template-columns:1fr auto;cursor:default;">
                <div style="min-width:0;">
                  <div class="ie-check-name">${esc(m.origName)} → <span style="color:#0097A7;">${esc(m.cleanedName)}</span></div>
                  <div class="ie-check-sub">${esc(m.party.phone || 'No phone')} • ${m.bills} bill${m.bills === 1 ? '' : 's'}</div>
                </div>
                <span class="ie-tag new">RENAME</span>
              </div>`).join('')}</div>`
          : `<div class="ie-muted" style="text-align:center;padding:12px 4px;">No standalone renames.</div>`;
      }

      const totalActions = clubChecked.length + pv.renameOnly.length;
      pxPrevWrap.innerHTML = `
        ${tabsHtml}
        ${listHtml}
        <div class="ie-btn-row" style="margin-top:10px;">
          <button type="button" class="ie-btn" id="ie-px-clear">Cancel</button>
          <button type="button" class="ie-btn orange" id="ie-px-apply" ${totalActions ? '' : 'disabled'}>Confirm (${clubChecked.length} Club, ${pv.renameOnly.length} Rename)</button>
        </div>`;

      pxPrevWrap.querySelector('#ie-px-tabs').onclick = (e) => {
        const b = e.target.closest('.ie-px-tab');
        if (!b) return;
        pxState.subTab = b.dataset.pxt;
        renderPxPreview();
      };
      pxPrevWrap.querySelectorAll('[data-px-gtog]').forEach(el => {
        el.onclick = () => {
          const g = pv.clubGroups[Number(el.dataset.pxGtog)];
          if (g) { g.checked = !g.checked; renderPxPreview(); }
        };
      });
      pxPrevWrap.querySelector('#ie-px-clear').onclick = () => {
        pxState.preview = null;
        renderPxPreview();
      };
      pxPrevWrap.querySelector('#ie-px-apply').onclick = async () => {
        if (!AppDB.requireOnline()) return;
        const activeClubs = pv.clubGroups.filter(g => g.checked);
        const renames = pv.renameOnly;
        if (!activeClubs.length && !renames.length) return;
        if (!confirm(`Confirm?\n• Auto-club ${activeClubs.length} exact-match group(s)\n• Rename ${renames.length} party/parties\n\nAll linked bills will update automatically.`)) return;

        const applyBtn = pxPrevWrap.querySelector('#ie-px-apply');
        applyBtn.disabled = true;
        applyBtn.textContent = 'Applying...';

        try {
          const ops = [];
          const dupIdsToDelete = [];
          const dupObjsForCustomerDb = [];
          const updatedPrimaryParties = [];
          const localTxnUpdates = [];

          // Build a map of partyId -> target bill update info (fast, 0 sequential waits)
          const targetByPartyId = new Map();

          renames.forEach(item => {
            ops.push({
              ref: AppDB.collections.parties.doc(item.party.id),
              data: { name: item.cleanedName, updatedAt: AppDB.serverTimestamp() }
            });
            updatedPrimaryParties.push({ ...item.party, name: item.cleanedName });
            targetByPartyId.set(item.party.id, {
              partyId: item.party.id,
              partyName: item.cleanedName,
              partyPhone: null
            });
          });

          activeClubs.forEach(g => {
            const primary = g.members[0].party;
            const dups = g.members.slice(1).map(m => m.party);
            const allMembers = g.members.map(m => m.party);

            const mPhone = allMembers.map(p => String(p.phone || '').trim()).find(Boolean) || '';
            const mAddr = Array.from(new Set(allMembers.map(p => caps(p.address || '').trim()).filter(Boolean)))[0] || '';
            const mNotes = Array.from(new Set(allMembers.map(p => caps(p.notes || '').trim()).filter(Boolean))).join(' | ');
            const mOpen = round2(allMembers.reduce((s, p) => s + Number(p.openingBalance || 0), 0));

            ops.push({
              ref: AppDB.collections.parties.doc(primary.id),
              data: {
                name: g.cleanName,
                phone: mPhone,
                address: mAddr,
                openingBalance: mOpen,
                notes: mNotes,
                updatedAt: AppDB.serverTimestamp()
              }
            });
            updatedPrimaryParties.push({ ...primary, name: g.cleanName, phone: mPhone, address: mAddr, openingBalance: mOpen, notes: mNotes });

            allMembers.forEach(p => {
              targetByPartyId.set(p.id, {
                partyId: primary.id,
                partyName: g.cleanName,
                partyPhone: mPhone
              });
            });

            dups.forEach(d => {
              dupIdsToDelete.push(d.id);
              dupObjsForCustomerDb.push(d);
            });
          });

          // Fetch linked bills in fast parallel `in` chunks (10 partyIds per query, 8 queries at a time)
          const allPartyIds = Array.from(targetByPartyId.keys());
          const inChunks = [];
          for (let i = 0; i < allPartyIds.length; i += 10) {
            inChunks.push(allPartyIds.slice(i, i + 10));
          }
          const seenTx = new Set();
          let scannedChunks = 0;
          if (pxProg) pxProg.textContent = `Finding linked bills (0 / ${allPartyIds.length} parties)...`;

          for (let i = 0; i < inChunks.length; i += 8) {
            const wave = inChunks.slice(i, i + 8);
            const snaps = await Promise.all(
              wave.map(chunk => AppDB.collections.txns.where('partyId', 'in', chunk).get())
            );
            snaps.forEach(sn => {
              sn.docs.forEach(d => {
                if (seenTx.has(d.id)) return;
                seenTx.add(d.id);
                const td = d.data() || {};
                const tgt = targetByPartyId.get(td.partyId);
                if (!tgt) return;
                const updData = {
                  partyId: tgt.partyId,
                  partyName: tgt.partyName,
                  updatedAt: AppDB.serverTimestamp()
                };
                if (tgt.partyPhone != null) updData.partyPhone = tgt.partyPhone;
                ops.push({ ref: d.ref, data: updData });
                localTxnUpdates.push({
                  id: d.id,
                  partyId: tgt.partyId,
                  partyName: tgt.partyName,
                  ...(tgt.partyPhone != null ? { partyPhone: tgt.partyPhone } : {})
                });
              });
            });
            scannedChunks += wave.length;
            const doneParties = Math.min(allPartyIds.length, scannedChunks * 10);
            if (pxProg) pxProg.textContent = `Finding linked bills (${doneParties} / ${allPartyIds.length} parties)...`;
          }

          // Commit updates in mobile-friendly chunks of 150 with UI yield so phone NEVER hangs
          let done = 0;
          for (let i = 0; i < ops.length; i += 150) {
            const chunk = ops.slice(i, i + 150);
            const batch = AppDB.db.batch();
            chunk.forEach(op => batch.set(op.ref, op.data, { merge: true }));
            await batch.commit();
            done += chunk.length;
            if (pxProg) pxProg.textContent = `Updating ${done} / ${ops.length}...`;
            await new Promise(r => setTimeout(r, 15));
          }

          // Delete duplicate party docs in clean batches (avoids sync_deletes write-contention)
          if (dupIdsToDelete.length) {
            let delDone = 0;
            for (let i = 0; i < dupIdsToDelete.length; i += 150) {
              const chunk = dupIdsToDelete.slice(i, i + 150);
              const batch = AppDB.db.batch();
              chunk.forEach(did => batch.delete(AppDB.collections.parties.doc(did)));
              await batch.commit();
              delDone += chunk.length;
              if (pxProg) pxProg.textContent = `Removing duplicates ${delDone} / ${dupIdsToDelete.length}...`;
              await new Promise(r => setTimeout(r, 15));
            }
          }

          // Update local caches in ONE single bulk call (prevents 300+ synchronous DOM re-renders that freeze the phone!)
          if (AppDB.partiesSync && typeof AppDB.partiesSync.bulkUpdateLocal === 'function') {
            AppDB.partiesSync.bulkUpdateLocal(updatedPrimaryParties, dupIdsToDelete);
          } else {
            const delSet = new Set(dupIdsToDelete);
            const updMap = new Map(updatedPrimaryParties.map(p => [p.id, p]));
            window.AppParties = (window.AppParties || [])
              .filter(p => !delSet.has(p.id))
              .map(p => updMap.get(p.id) || p);
          }
          if (localTxnUpdates.length) {
            const updById = new Map(localTxnUpdates.map(u => [u.id, u]));
            const mergedTxns = [];
            (window.AppTxns || []).forEach(t => {
              const u = updById.get(t.id);
              if (u) {
                const merged = { ...t, partyId: u.partyId, partyName: u.partyName, ...(u.partyPhone != null ? { partyPhone: u.partyPhone } : {}) };
                mergedTxns.push(merged);
              }
            });
            if (mergedTxns.length) {
              if (AppDB.txnsSync && typeof AppDB.txnsSync.bulkUpdateLocal === 'function') {
                AppDB.txnsSync.bulkUpdateLocal(mergedTxns, []);
              } else {
                const mMap = new Map(mergedTxns.map(x => [x.id, x]));
                window.AppTxns = (window.AppTxns || []).map(t => mMap.get(t.id) || t);
              }
            }
          }
          // Sync ProCustomer quietly in background without blocking the UI
          if (window.AppCustomerDB) {
            setTimeout(() => {
              if (typeof AppCustomerDB.syncParty === 'function') {
                updatedPrimaryParties.forEach(p => AppCustomerDB.syncParty(p));
              }
              if (typeof AppCustomerDB.deleteParty === 'function') {
                dupObjsForCustomerDb.forEach(d => AppCustomerDB.deleteParty(d.id, d.proCustomerProfileId));
              }
            }, 250);
          }

          pxState.preview = null;
          if (pxProg) pxProg.textContent = '';
          toast(`Done! Clubbed ${activeClubs.length} group(s) & renamed ${renames.length} party/parties`);
          renderContactsTab(host);
        } catch (err) {
          console.error('[PrefixStrip] failed:', err);
          applyBtn.disabled = false;
          applyBtn.textContent = `Confirm (${activeClubs.length} Club, ${renames.length} Rename)`;
          const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 80) : 'unknown error';
          if (pxProg) pxProg.textContent = `Error: ${reason}`;
          toast(`Failed: ${reason}`);
        }
      };
    }

    if (pxScanBtn) {
      pxScanBtn.onclick = () => {
        const raw = pxInp ? pxInp.value : pxState.rawInput;
        pxState.rawInput = raw;
        const prefixes = parsePrefixList(raw);
        if (!prefixes.length) { toast('Type at least one prefix word (e.g. AVM, HDFC)'); return; }
        pxState.preview = buildCustomPrefixPreview(raw);
        pxState.subTab = pxState.preview.clubGroups.length > 0 ? 'CLUB' : 'RENAME';
        renderPxPreview();
      };
    }
    if (pxState.preview) renderPxPreview();

    const pickBtn = host.querySelector('#ie-pick-contacts');
    if (pickBtn && pickerSupported) {
      pickBtn.onclick = async () => {
        try {
          const props = ['name', 'tel'];
          const opts = { multiple: true };
          const selected = await navigator.contacts.select(props, opts);
          if (!selected || !selected.length) return;
          const mapped = selected.map(c => ({
            name: (c.name && c.name[0]) || '',
            phone: (c.tel && c.tel[0]) || '',
            address: ''
          }));
          stageContacts(mapped);
        } catch (err) {
          toast('Contact picking cancelled or blocked');
        }
      };
    }

    host.querySelector('#ie-vcf-btn').onclick = () => host.querySelector('#ie-vcf-input').click();
    host.querySelector('#ie-vcf-input').onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const parsed = parseVCF(ev.target.result);
        if (!parsed.length) { toast('No contacts found in .vcf file'); return; }
        stageContacts(parsed);
      };
      reader.readAsText(file);
    };

    host.querySelector('#ie-pcsv-btn').onclick = () => host.querySelector('#ie-pcsv-input').click();
    host.querySelector('#ie-pcsv-input').onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const parsed = await readSpreadsheetFile(file);
        const rows = parsed.rows || [];
        if (rows.length < 2) { toast('File has no data rows'); return; }
        const hIdx = findHeaderRowIndex(rows);
        const headers = rows[hIdx];
        const map = autoMapColumns(headers);
        const dataRows = rows.slice(hIdx + 1);
        const list = dataRows.map(r => ({
          name: map.partyName != null ? r[map.partyName] : r[0],
          phone: map.phone != null ? r[map.phone] : (r[1] || ''),
          address: map.address != null ? r[map.address] : '',
          notes: map.note != null ? r[map.note] : '',
          openingBalance: 0
        }));
        stageContacts(list);
      } catch (err) {
        toast((err && err.message) ? err.message : 'Could not read Excel/CSV file');
      }
    };

    if (pendingContacts.length) {
      host.querySelectorAll('.ie-check-row').forEach(row => {
        row.onclick = (e) => {
          const idx = Number(row.dataset.cidx);
          const item = pendingContacts[idx];
          if (!item || item.dup) return;
          if (e.target.tagName !== 'INPUT') item.checked = !item.checked;
          else item.checked = e.target.checked;
          renderContactsTab(host);
        };
      });
      host.querySelector('#ie-ct-toggleall').onclick = () => {
        const newItems = pendingContacts.filter(c => !c.dup);
        const allOn = newItems.every(c => c.checked);
        newItems.forEach(c => { c.checked = !allOn; });
        renderContactsTab(host);
      };
      host.querySelector('#ie-ct-clear').onclick = () => {
        pendingContacts = [];
        lastRawContacts = [];
        renderContactsTab(host);
      };
      host.querySelector('#ie-ct-import').onclick = async () => {
        const chosen = pendingContacts.filter(c => c.checked && !c.dup);
        if (!chosen.length) return;
        const btn = host.querySelector('#ie-ct-import');
        const prog = host.querySelector('#ie-ct-progress');
        btn.disabled = true; btn.textContent = 'Importing...';
        await bulkAddParties(chosen, 'CONTACT', prog, { skipExistingPhone: true });
        pendingContacts = [];
        lastRawContacts = [];
        renderContactsTab(host);
      };
    }
  }

  // --- Manual Address Import & One-Tap Attach (WhatsApp .txt / Excel / CSV / JSON / Paste) ---
  const addrState = {
    sourceLabel: '',
    pasteText: '',
    items: [],             // [{ id, srcName, srcPhone, address, targetPartyId, matchType, checked, attached }]
    filter: 'ALL',         // 'ALL' | 'MATCHED' | 'SELECTED'
    search: '',
    skipHasAddress: true,
    pickerItemId: null,
    pickerQuery: ''
  };

  function getActivePartiesList() {
    return (state.partiesLoaded ? state.latestParties : window.AppParties || []).slice();
  }

  function tokenizeNameForMatch(name) {
    const cleaned = stripCustomPrefixes(name, parsePrefixList(DEFAULT_IMPORT_PREFIXES));
    return cleaned
      .replace(/[^A-Z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 2 && !/^\d+$/.test(w));
  }

  function suggestPartyForAddress(srcName, srcPhone, parties) {
    const pKey = normPhoneKey(srcPhone);
    const prefixes = parsePrefixList(DEFAULT_IMPORT_PREFIXES);
    const cleanSrc = normNameKey(stripCustomPrefixes(srcName, prefixes));

    if (pKey) {
      const byPhone = parties.find(p => normPhoneKey(p.phone) === pKey);
      if (byPhone) return { party: byPhone, matchType: 'PHONE' };
    }
    if (cleanSrc) {
      const exact = parties.find(p => normNameKey(stripCustomPrefixes(p.name, prefixes)) === cleanSrc);
      if (exact) return { party: exact, matchType: 'EXACT' };

      const srcTokens = tokenizeNameForMatch(cleanSrc);
      if (srcTokens.length) {
        let best = null;
        let bestScore = 0;
        parties.forEach(p => {
          const pClean = normNameKey(stripCustomPrefixes(p.name, prefixes));
          if (!pClean) return;
          if (cleanSrc.length >= 4 && (pClean.includes(cleanSrc) || cleanSrc.includes(pClean))) {
            const sc = 0.85;
            if (sc > bestScore) { bestScore = sc; best = p; }
            return;
          }
          const pTokens = tokenizeNameForMatch(pClean);
          if (!pTokens.length) return;
          let hits = 0;
          srcTokens.forEach(t => { if (pTokens.includes(t)) hits++; });
          if (!hits) return;
          const score = hits / Math.max(srcTokens.length, pTokens.length);
          if (score > bestScore && (hits >= 2 || (hits === 1 && srcTokens[0].length >= 4 && score >= 0.5))) {
            bestScore = score;
            best = p;
          }
        });
        if (best) return { party: best, matchType: 'SIMILAR' };
      }
    }
    return { party: null, matchType: 'NONE' };
  }

  function extractIndianPhoneFromText(text) {
    const m = String(text || '').match(/(?:\+?91[\s.-]?)?([6-9]\d{4}[\s.-]?\d{5})/);
    if (!m) return '';
    return cleanPhoneDisplay(m[1]);
  }

  function isWhatsAppSystemMsg(body) {
    const low = String(body || '').trim().toLowerCase();
    if (!low) return true;
    return (
      low.includes('messages and calls are end-to-end encrypted') ||
      low === '<media omitted>' ||
      low.includes('image omitted') ||
      low.includes('video omitted') ||
      low.includes('audio omitted') ||
      low.includes('sticker omitted') ||
      low.includes('this message was deleted') ||
      low.includes('you deleted this message') ||
      /^(created group|added |removed |left$|joined using|changed the subject|changed this group)/.test(low)
    );
  }

  function parseWhatsAppOrTextAddresses(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!text) return [];
    const parties = getActivePartiesList();
    const prefixes = parsePrefixList(DEFAULT_IMPORT_PREFIXES);

    // Pre-index party names (>= 4 chars) & phones to recognize customers inside freeform WhatsApp messages
    const partyByPhone = new Map();
    const partyNamesSorted = [];
    parties.forEach(p => {
      const pk = normPhoneKey(p.phone);
      if (pk && !partyByPhone.has(pk)) partyByPhone.set(pk, p);
      const cn = normNameKey(stripCustomPrefixes(p.name, prefixes));
      if (cn.length >= 4) partyNamesSorted.push({ clean: cn, party: p });
    });
    partyNamesSorted.sort((a, b) => b.clean.length - a.clean.length);

    // Split into message blocks (supports Android & iOS WhatsApp export formats, or plain lines/blocks)
    const waHeaderRe = /^(?:\[)?(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?(?:\])?\s*(?:-\s*)?([^:\n]{1,60}?):\s*(.*)$/i;
    const lines = text.split('\n');
    const isWaExport = lines.slice(0, 25).some(l => waHeaderRe.test(l.trim()));

    const blocks = [];
    if (isWaExport) {
      let cur = null;
      lines.forEach(line => {
        const m = line.match(waHeaderRe);
        if (m) {
          if (cur) blocks.push(cur);
          cur = { sender: m[2].trim(), bodyLines: [m[3].trim()] };
        } else if (cur) {
          cur.bodyLines.push(line.trim());
        }
      });
      if (cur) blocks.push(cur);
    } else if (text.includes('\n\n')) {
      text.split(/\n{2,}/).forEach(chunk => {
        const bl = chunk.split('\n').map(x => x.trim()).filter(Boolean);
        if (bl.length) blocks.push({ sender: '', bodyLines: bl });
      });
    } else {
      lines.forEach(l => {
        const t = l.trim();
        if (t) blocks.push({ sender: '', bodyLines: [t] });
      });
    }

    const addrHintRe = /\b(FLAT|WING|BLDG|BUILDING|TOWER|FLOOR|SECTOR|PHASE|SOCIETY|SOC|APARTMENT|APT|HEIGHTS|HIGHTS|COUNTY|SILVANA|PRANAM|RESIDENCY|ENCLAVE|PARK|PLAZA|GARDEN|GREEN|NAGAR|CHOWK|ROAD|LANE|NEAR|OPP|BEHIND|CHARHOLI|CHOVISWADI|WADMUKHWADI|BHOSARI|ALANDI|PUNE|ROOM|SHOP|BUNGALOW|ROW\s*HOUSE|PLOT|GATE|BLOCK|[A-Z]\s*[-]?\s*\d{3,4})\b/i;
    const noiseLineRe = /^(PICKUP|PICK\s*UP|DROP|DELIVERY|URGENT|TODAY|TOMORROW|DONE|OK|OKAY|YES|NO|THANKS|THANK\s*YOU|PAID|UNPAID|CASH|UPI|G-?PAY|PHONEPE)$/i;

    const results = [];
    const seen = new Set();

    blocks.forEach(blk => {
      const cleanLines = blk.bodyLines.map(x => x.trim()).filter(Boolean);
      if (!cleanLines.length) return;
      const fullBody = cleanLines.join('\n');
      if (isWhatsAppSystemMsg(fullBody)) return;

      const phone = extractIndianPhoneFromText(fullBody);
      let name = '';
      let addressParts = [];

      // Check labeled lines first (Name: ..., Address: ..., Flat: ..., Society: ...)
      let hasLabels = false;
      cleanLines.forEach(l => {
        const lm = l.match(/^(name|customer|party|client)\s*[:\-]\s*(.+)$/i);
        const am = l.match(/^(address|add|addr|flat|wing|society|location|building)\s*[:\-]\s*(.+)$/i);
        if (lm) { name = lm[2].trim(); hasLabels = true; }
        else if (am) { addressParts.push(am[2].trim()); hasLabels = true; }
      });

      if (!hasLabels) {
        if (cleanLines.length === 1) {
          const single = cleanLines[0];
          // Format: "Name - Address" or "Name | Address" or "Name : Address"
          const sepM = single.match(/^([^|\-:,]{2,45})\s*(?:\||-|:|,)\s*(.+)$/);
          if (sepM) {
            const left = sepM[1].replace(/(?:\+?91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}/g, '').trim();
            const right = sepM[2].replace(/(?:\+?91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}/g, '').trim();
            if (left && right && (addrHintRe.test(right) || !isWaExport)) {
              name = left;
              addressParts = [right];
            }
          }
        } else {
          // Multi-line block: strip pure noise & pure phone lines
          const useful = cleanLines
            .map(l => l.replace(/(?:\+?91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}/g, '').trim())
            .filter(l => l && !noiseLineRe.test(l) && !/^https?:\/\//i.test(l));
          if (useful.length >= 2) {
            name = useful[0];
            addressParts = useful.slice(1);
          } else if (useful.length === 1 && addrHintRe.test(useful[0])) {
            addressParts = [useful[0]];
          }
        }
      }

      // If WhatsApp export & still no name/address found, try matching known party name/phone inside message
      if (isWaExport && !addressParts.length && addrHintRe.test(fullBody)) {
        const upBody = caps(fullBody);
        if (phone && partyByPhone.has(normPhoneKey(phone))) {
          name = partyByPhone.get(normPhoneKey(phone)).name;
        } else {
          const hit = partyNamesSorted.find(item => upBody.includes(item.clean));
          if (hit) name = hit.clean;
        }
        const strippedBody = cleanLines
          .map(l => l.replace(/(?:\+?91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}/g, '').trim())
          .filter(l => l && !noiseLineRe.test(l) && !/^https?:\/\//i.test(l))
          .join(', ');
        if (strippedBody.length >= 5) addressParts = [strippedBody];
      }

      if (!name && blk.sender && addressParts.length) {
        name = blk.sender;
      }

      const finalAddr = caps(addressParts.join(', ').replace(/\s+/g, ' ').replace(/^[,.\-\s]+|[,.\-\s]+$/g, '').trim());
      const finalName = caps(name.replace(/\s+/g, ' ').trim());
      if (!finalAddr || finalAddr.length < 4) return;
      if (isWaExport && !addrHintRe.test(finalAddr) && !hasLabels && !phone) return;

      const dedupKey = `${normPhoneKey(phone)}|${normNameKey(finalName)}|${finalAddr}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      results.push({ srcName: finalName, srcPhone: phone, address: finalAddr });
    });

    return results;
  }

  function parseSpreadsheetAddresses(rows) {
    if (!Array.isArray(rows) || rows.length < 2) return [];
    const hIdx = findHeaderRowIndex(rows);
    const headers = rows[hIdx] || [];
    const norms = headers.map(normalizeHeader);
    const colMap = autoMapColumns(headers);
    const flatIdx = norms.findIndex(h => h === 'flat' || h === 'flat no' || h === 'wing' || h === 'flat wing');
    const socIdx = norms.findIndex(h => h === 'society' || h === 'society address' || h === 'building' || h === 'area');

    const results = [];
    const seen = new Set();
    rows.slice(hIdx + 1).forEach(r => {
      const name = caps(colMap.partyName != null ? (r[colMap.partyName] || '') : (r[0] || '')).replace(/\s+/g, ' ').trim();
      const phone = cleanPhoneDisplay(colMap.phone != null ? (r[colMap.phone] || '') : '');
      let addr = colMap.address != null ? String(r[colMap.address] || '').trim() : '';
      if (!addr && (flatIdx !== -1 || socIdx !== -1)) {
        addr = [flatIdx !== -1 ? String(r[flatIdx] || '').trim() : '', socIdx !== -1 ? String(r[socIdx] || '').trim() : '']
          .filter(Boolean).join(', ');
      }
      addr = caps(addr).replace(/\s+/g, ' ').trim();
      if (!addr || (!name && !phone)) return;
      const key = `${normPhoneKey(phone)}|${normNameKey(name)}|${addr}`;
      if (seen.has(key)) return;
      seen.add(key);
      results.push({ srcName: name, srcPhone: phone, address: addr });
    });
    return results;
  }

  function stageAddressCandidates(rawEntries, label) {
    const parties = getActivePartiesList();
    const orderRank = { PHONE: 1, EXACT: 2, SIMILAR: 3, NONE: 4 };
    addrState.sourceLabel = label || 'Pasted Text';
    addrState.pickerItemId = null;
    addrState.pickerQuery = '';
    addrState.items = (rawEntries || []).map((entry, idx) => {
      const sug = suggestPartyForAddress(entry.srcName, entry.srcPhone, parties);
      return {
        id: 'adr_' + idx + '_' + Date.now(),
        srcName: entry.srcName || '',
        srcPhone: entry.srcPhone || '',
        address: caps(entry.address || '').replace(/\s+/g, ' ').trim(),
        targetPartyId: sug.party ? sug.party.id : '',
        matchType: sug.matchType,
        checked: false, // ZERO-RISK: user explicitly taps to select each match
        attached: false
      };
    });
    addrState.items.sort((a, b) => (orderRank[a.matchType] || 9) - (orderRank[b.matchType] || 9));
  }

  function renderAddressesTab(host) {
    const parties = getActivePartiesList();
    const partyById = new Map(parties.map(p => [p.id, p]));
    const totalWithAddr = parties.filter(p => String(p.address || '').trim().length > 0).length;
    const totalMissingAddr = Math.max(0, parties.length - totalWithAddr);

    const visibleItems = addrState.items.filter(it => {
      const tgt = it.targetPartyId ? partyById.get(it.targetPartyId) : null;
      if (addrState.skipHasAddress && tgt && String(tgt.address || '').trim() && !it.checked && !it.attached) {
        return false;
      }
      if (addrState.filter === 'MATCHED' && !it.targetPartyId) return false;
      if (addrState.filter === 'SELECTED' && !it.checked) return false;
      if (addrState.search) {
        const q = addrState.search.toUpperCase();
        const hay = `${it.srcName} ${it.srcPhone} ${it.address} ${tgt ? tgt.name + ' ' + (tgt.phone || '') : ''}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const selectedItems = addrState.items.filter(it => it.checked && !it.attached && it.targetPartyId && it.address);
    const matchedCount = addrState.items.filter(it => Boolean(it.targetPartyId)).length;

    const badgeHtml = (mt, attached) => {
      if (attached) return `<span class="ie-tag new">ATTACHED ✓</span>`;
      if (mt === 'PHONE') return `<span class="ie-tag phone">PHONE MATCH</span>`;
      if (mt === 'EXACT') return `<span class="ie-tag exact">EXACT NAME</span>`;
      if (mt === 'SIMILAR') return `<span class="ie-tag sim">SIMILAR</span>`;
      return `<span class="ie-tag none">PICK PARTY</span>`;
    };

    host.innerHTML = `
      <div class="ie-card">
        <h4>Import &amp; Attach Customer Addresses</h4>
        <p class="ie-muted">Upload your <strong>WhatsApp Group Chat (.txt)</strong>, <strong>Excel / CSV</strong>, or <strong>old JSON Backup</strong> — or paste messages below. Nothing saves automatically: tap each match to select, edit if needed, and attach in one go.</p>
        <div class="ie-kpis">
          <div class="ie-kpi"><small>Total Parties</small><strong>${parties.length}</strong></div>
          <div class="ie-kpi"><small>Have Address</small><strong>${totalWithAddr}</strong></div>
          <div class="ie-kpi"><small>Missing Address</small><strong>${totalMissingAddr}</strong></div>
        </div>
        <button type="button" class="ie-btn orange full" id="ie-adr-file-btn">Upload WhatsApp .TXT / Excel / CSV / JSON</button>
        <input type="file" id="ie-adr-file-inp" class="ie-file-input" accept=".txt,.xlsx,.xls,.csv,.json,text/plain,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" />
        <div style="margin-top:10px;">
          <textarea id="ie-adr-paste" class="ie-addr-ta" placeholder="Or paste WhatsApp messages / addresses here...&#10;Example:&#10;Rajesh Patil - B-402 Silvana County, Charholi&#10;9822000001">${esc(addrState.pasteText)}</textarea>
          <button type="button" class="ie-btn navy full" id="ie-adr-scan-btn">Scan Pasted Text &amp; Suggest Matches</button>
        </div>
      </div>

      ${addrState.items.length ? `
        <div class="ie-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
            <h4 style="margin:0;">Review Matches (${addrState.items.length})</h4>
            <button type="button" class="ie-exp-qbtn" id="ie-adr-clear">Clear</button>
          </div>
          <div class="ie-muted" style="margin-bottom:8px;">Source: <strong>${esc(addrState.sourceLabel)}</strong> • Suggested: <strong>${matchedCount}</strong> • Selected: <strong>${selectedItems.length}</strong></div>

          <div class="ie-bk-chips" id="ie-adr-flts" style="margin-bottom:6px;">
            <button type="button" class="ie-bk-chip ${addrState.filter === 'ALL' ? 'active' : ''}" data-af="ALL">All (${addrState.items.length})</button>
            <button type="button" class="ie-bk-chip ${addrState.filter === 'MATCHED' ? 'active' : ''}" data-af="MATCHED">Suggested (${matchedCount})</button>
            <button type="button" class="ie-bk-chip ${addrState.filter === 'SELECTED' ? 'active' : ''}" data-af="SELECTED">Selected (${selectedItems.length})</button>
          </div>

          <input type="text" id="ie-adr-search" class="ie-input" value="${esc(addrState.search)}" placeholder="Filter by customer name, phone or society..." style="height:36px;margin-bottom:6px;" />

          <div class="ie-toggle-row" style="padding:6px 0 8px;">
            <span>Hide parties that already have an address</span>
            <input type="checkbox" id="ie-adr-skiphas" ${addrState.skipHasAddress ? 'checked' : ''} style="width:17px;height:17px;accent-color:#0097A7;" />
          </div>

          <div class="ie-addr-list" id="ie-adr-list">
            ${visibleItems.length ? visibleItems.slice(0, 120).map(it => {
              const tgt = it.targetPartyId ? partyById.get(it.targetPartyId) : null;
              const isPickerOpen = addrState.pickerItemId === it.id;
              let pickerHtml = '';
              if (isPickerOpen) {
                const pq = addrState.pickerQuery.trim().toUpperCase();
                const opts = parties.filter(p => {
                  if (!pq) return true;
                  return caps(p.name).includes(pq) || String(p.phone || '').includes(pq);
                }).slice(0, 12);
                pickerHtml = `
                  <div class="ie-addr-picker" data-nopick="1">
                    <input type="text" class="ie-input ie-adr-psearch" data-pid="${it.id}" value="${esc(addrState.pickerQuery)}" placeholder="Type customer name or phone..." style="height:34px;font-size:11.5px;" />
                    ${opts.length ? opts.map(p => `
                      <div class="ie-addr-popt" data-pick-item="${it.id}" data-pick-party="${p.id}">
                        <div style="min-width:0;">
                          <div style="font-weight:700;color:#062C54;">${esc(caps(p.name))}</div>
                          <div style="font-size:10px;color:#64748B;">${esc(p.phone || 'No phone')}${p.address ? ' • Has: ' + esc(p.address) : ''}</div>
                        </div>
                        <span class="ie-tag new">SELECT</span>
                      </div>`).join('') : '<div class="ie-muted" style="text-align:center;margin:6px 0 0;">No matching party</div>'}
                  </div>`;
              }
              return `
                <div class="ie-addr-card ${it.checked ? 'is-sel' : ''} ${it.attached ? 'is-done' : ''}" data-aid="${it.id}">
                  <div class="ie-addr-top" data-atog="${it.id}">
                    <input type="checkbox" ${it.checked ? 'checked' : ''} ${it.attached ? 'disabled' : ''} style="width:18px;height:18px;accent-color:#0097A7;pointer-events:none;margin-top:1px;" />
                    <div style="min-width:0;">
                      <div class="ie-addr-src">${esc(it.srcName || 'UNNAMED MESSAGE')}</div>
                      <div class="ie-addr-meta">${esc(it.srcPhone || 'No phone in message')}</div>
                    </div>
                    ${badgeHtml(it.matchType, it.attached)}
                  </div>
                  <input type="text" class="ie-addr-edit" data-aedit="${it.id}" data-caps="1" value="${esc(it.address)}" ${it.attached ? 'disabled' : ''} placeholder="Address to attach..." />
                  <div class="ie-addr-match">
                    <div style="min-width:0;">
                      <div class="ie-addr-mname">${tgt ? '→ ' + esc(caps(tgt.name)) : '→ No party selected'}</div>
                      <div class="ie-addr-msub">${tgt ? esc(tgt.phone || 'No phone') + (tgt.address ? ' • Current: ' + esc(tgt.address) : ' • Current: Empty') : 'Tap Pick Party to link manually'}</div>
                    </div>
                    ${it.attached ? '' : `<button type="button" class="ie-addr-chg" data-achg="${it.id}">${tgt ? 'Change' : 'Pick Party'}</button>`}
                  </div>
                  ${pickerHtml}
                </div>`;
            }).join('') : `<div class="ie-muted" style="text-align:center;padding:16px 6px;">No items in this filter.</div>`}
            ${visibleItems.length > 120 ? `<div class="ie-muted" style="text-align:center;padding:8px;">Showing first 120 of ${visibleItems.length} — use search filter above to narrow down.</div>` : ''}
          </div>

          <button type="button" class="ie-btn orange full" id="ie-adr-attach-btn" ${selectedItems.length ? '' : 'disabled'}>
            Attach ${selectedItems.length} Selected Address${selectedItems.length === 1 ? '' : 'es'}
          </button>
          <div class="ie-progress" id="ie-adr-progress"></div>
        </div>` : ''}
    `;

    const fileInp = host.querySelector('#ie-adr-file-inp');
    host.querySelector('#ie-adr-file-btn').onclick = () => fileInp.click();
    fileInp.onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const lower = file.name.toLowerCase();
        let extracted = [];
        if (lower.endsWith('.json')) {
          const parsed = JSON.parse(await file.text());
          const plist = (parsed && parsed.collections && Array.isArray(parsed.collections.parties))
            ? parsed.collections.parties.map(x => x && x.data ? x.data : x)
            : (Array.isArray(parsed) ? parsed : []);
          plist.forEach(p => {
            const addr = caps(String((p && p.address) || '').trim());
            if (!addr) return;
            extracted.push({ srcName: caps((p && p.name) || ''), srcPhone: cleanPhoneDisplay((p && p.phone) || ''), address: addr });
          });
        } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
          const sp = await readSpreadsheetFile(file);
          extracted = parseSpreadsheetAddresses(sp.rows || []);
        } else {
          const txt = await file.text();
          extracted = parseWhatsAppOrTextAddresses(txt);
        }
        if (!extracted.length) {
          toast('No addresses found in file — try pasting lines directly');
          return;
        }
        stageAddressCandidates(extracted, file.name);
        toast(`Found ${extracted.length} address${extracted.length === 1 ? '' : 'es'} — tap to select & attach`);
        renderAddressesTab(host);
      } catch (err) {
        toast((err && err.message) ? err.message : 'Could not read address file');
      }
    };

    const pasteTa = host.querySelector('#ie-adr-paste');
    if (pasteTa) pasteTa.oninput = () => { addrState.pasteText = pasteTa.value; };
    host.querySelector('#ie-adr-scan-btn').onclick = () => {
      const raw = pasteTa ? pasteTa.value : addrState.pasteText;
      addrState.pasteText = raw;
      const extracted = parseWhatsAppOrTextAddresses(raw);
      if (!extracted.length) {
        toast('No addresses detected — use "Name - Address" or multi-line blocks');
        return;
      }
      stageAddressCandidates(extracted, 'Pasted Text');
      toast(`Found ${extracted.length} address${extracted.length === 1 ? '' : 'es'} — tap to select & attach`);
      renderAddressesTab(host);
    };

    if (addrState.items.length) {
      host.querySelector('#ie-adr-clear').onclick = () => {
        addrState.items = [];
        addrState.pickerItemId = null;
        addrState.search = '';
        renderAddressesTab(host);
      };
      host.querySelector('#ie-adr-flts').onclick = (e) => {
        const b = e.target.closest('[data-af]');
        if (!b) return;
        addrState.filter = b.dataset.af;
        renderAddressesTab(host);
      };
      const srchInp = host.querySelector('#ie-adr-search');
      if (srchInp) {
        srchInp.oninput = () => {
          addrState.search = srchInp.value;
          renderAddressesTab(host);
          const next = host.querySelector('#ie-adr-search');
          if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
        };
      }
      host.querySelector('#ie-adr-skiphas').onchange = (e) => {
        addrState.skipHasAddress = Boolean(e.target.checked);
        renderAddressesTab(host);
      };

      host.querySelectorAll('[data-atog]').forEach(el => {
        el.onclick = () => {
          const item = addrState.items.find(x => x.id === el.dataset.atog);
          if (!item || item.attached) return;
          if (!item.targetPartyId) {
            addrState.pickerItemId = item.id;
            addrState.pickerQuery = item.srcName || item.srcPhone || '';
            renderAddressesTab(host);
            return;
          }
          item.checked = !item.checked;
          renderAddressesTab(host);
        };
      });

      host.querySelectorAll('[data-aedit]').forEach(inp => {
        inp.oninput = () => {
          const item = addrState.items.find(x => x.id === inp.dataset.aedit);
          if (item) item.address = caps(inp.value);
        };
      });

      host.querySelectorAll('[data-achg]').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const item = addrState.items.find(x => x.id === btn.dataset.achg);
          if (!item) return;
          if (addrState.pickerItemId === item.id) {
            addrState.pickerItemId = null;
          } else {
            addrState.pickerItemId = item.id;
            addrState.pickerQuery = '';
          }
          renderAddressesTab(host);
        };
      });

      host.querySelectorAll('.ie-adr-psearch').forEach(inp => {
        inp.oninput = () => {
          addrState.pickerQuery = inp.value;
          renderAddressesTab(host);
          const next = host.querySelector('.ie-adr-psearch');
          if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
        };
      });

      host.querySelectorAll('[data-pick-party]').forEach(opt => {
        opt.onclick = () => {
          const item = addrState.items.find(x => x.id === opt.dataset.pickItem);
          if (!item) return;
          item.targetPartyId = opt.dataset.pickParty;
          item.matchType = 'EXACT';
          item.checked = true;
          addrState.pickerItemId = null;
          addrState.pickerQuery = '';
          renderAddressesTab(host);
        };
      });

      const attachBtn = host.querySelector('#ie-adr-attach-btn');
      const progEl = host.querySelector('#ie-adr-progress');
      attachBtn.onclick = async () => {
        if (!AppDB.requireOnline()) return;
        const chosen = addrState.items.filter(it => it.checked && !it.attached && it.targetPartyId && String(it.address || '').trim());
        if (!chosen.length) return;
        if (!confirm(`Attach addresses to ${chosen.length} selected customer(s)?\n\nOnly the Address field will be updated — names, phones & bills stay untouched.`)) return;

        attachBtn.disabled = true;
        attachBtn.textContent = 'Attaching...';
        try {
          const ops = [];
          const updatedLocal = [];
          chosen.forEach(it => {
            const p = partyById.get(it.targetPartyId);
            if (!p) return;
            const cleanAddr = caps(String(it.address || '').trim());
            ops.push({
              ref: AppDB.collections.parties.doc(p.id),
              data: { address: cleanAddr, updatedAt: AppDB.serverTimestamp() }
            });
            updatedLocal.push({ ...p, address: cleanAddr });
          });

          let done = 0;
          for (let i = 0; i < ops.length; i += 150) {
            const chunk = ops.slice(i, i + 150);
            const batch = AppDB.db.batch();
            chunk.forEach(op => batch.set(op.ref, op.data, { merge: true }));
            await batch.commit();
            done += chunk.length;
            if (progEl) progEl.textContent = `Saving ${done} / ${ops.length}...`;
            await new Promise(r => setTimeout(r, 15));
          }

          if (updatedLocal.length) {
            if (AppDB.partiesSync && typeof AppDB.partiesSync.bulkUpdateLocal === 'function') {
              AppDB.partiesSync.bulkUpdateLocal(updatedLocal, []);
            } else {
              const uMap = new Map(updatedLocal.map(u => [u.id, u]));
              window.AppParties = (window.AppParties || []).map(p => uMap.get(p.id) || p);
            }
            if (window.AppCustomerDB && typeof AppCustomerDB.syncParty === 'function') {
              setTimeout(() => {
                updatedLocal.forEach(p => { try { AppCustomerDB.syncParty(p); } catch {} });
              }, 200);
            }
          }

          chosen.forEach(it => { it.attached = true; it.checked = false; });
          if (progEl) progEl.textContent = '';
          toast(`Attached ${updatedLocal.length} address${updatedLocal.length === 1 ? '' : 'es'}!`);
          renderAddressesTab(host);
        } catch (err) {
          console.error('[AttachAddresses] failed:', err);
          attachBtn.disabled = false;
          attachBtn.textContent = `Attach ${chosen.length} Selected Address${chosen.length === 1 ? '' : 'es'}`;
          const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 80) : 'unknown error';
          if (progEl) progEl.textContent = `Error: ${reason}`;
          toast(`Failed: ${reason}`);
        }
      };
    }
  }

  function renderVyaparTab(host) {
    let previewHtml = '';
    if (vyaparState) {
      const pairedRows = (vyaparState.mergePairedItems && vyaparState.pairedItemsSheet && vyaparState.activeSheet !== vyaparState.pairedItemsSheet && vyaparState.sheets)
        ? vyaparState.sheets[vyaparState.pairedItemsSheet]
        : null;
      const pv = buildVyaparPreview(
        vyaparState.dataRows,
        vyaparState.colMap,
        vyaparState.unpaidOnly,
        vyaparState.skipNonSale,
        vyaparState.stripPrefixes,
        vyaparState.prefixInput,
        pairedRows
      );
      const colOpts = ['<option value="">— Ignore —</option>']
        .concat(vyaparState.headers.map((h, i) => `<option value="${i}">${esc(h || ('Col ' + (i + 1)))}</option>`));
      const mapSelect = (field, label) => {
        const cur = vyaparState.colMap[field] != null ? String(vyaparState.colMap[field]) : '';
        return `
          <div class="ie-map-item">
            <label>${label}</label>
            <select data-vmap="${field}">
              ${colOpts.map(opt => opt.replace(`value="${cur}"`, `value="${cur}" selected`)).join('')}
            </select>
          </div>`;
      };

      const sheetSelectorHtml = (vyaparState.isExcel && Array.isArray(vyaparState.sheetNames) && vyaparState.sheetNames.length > 1)
        ? `<div style="margin-bottom:8px;">
             <label style="display:block;font-size:10.5px;font-weight:700;color:#475569;margin-bottom:3px;">Excel Sheet</label>
             <select id="ie-v-sheet" class="ie-input" style="height:36px;">
               ${vyaparState.sheetNames.map(sn => `<option value="${esc(sn)}" ${sn === vyaparState.activeSheet ? 'selected' : ''}>${esc(sn)} (${(vyaparState.sheets[sn] || []).length} rows)</option>`).join('')}
             </select>
           </div>`
        : '';

      const sampleRows = pv.bills.slice(0, 8);
      previewHtml = `
        <div class="ie-card">
          <h4>Preview: ${esc(vyaparState.fileName)}</h4>
          ${sheetSelectorHtml}
          <div class="ie-kpis">
            <div class="ie-kpi"><small>Bills to Import</small><strong>${pv.bills.length}</strong></div>
            <div class="ie-kpi"><small>New Customers</small><strong>${pv.newPartiesCount}</strong></div>
            <div class="ie-kpi"><small>Total Unpaid</small><strong>${fmtRs(pv.totalUnpaidSum)}</strong></div>
          </div>
          <div class="ie-muted" style="margin-bottom:8px;">
            Duplicates skipped: <strong>${pv.dupCount}</strong> •
            Paid skipped: <strong>${pv.skippedPaidCount}</strong>${pv.skippedCancelledCount ? ` • Cancelled skipped: <strong>${pv.skippedCancelledCount}</strong>` : ''}
            ${pv.itemsAttachedBills > 0 ? `<br><span style="color:#0088A3;font-weight:700;">✓ Auto-attached garment items from "${esc(vyaparState.pairedItemsSheet)}" to ${pv.itemsAttachedBills} / ${pv.bills.length} bill(s)</span>` : ''}
            ${pv.strippedPrefixBills > 0 ? `<br><span style="color:#15803D;font-weight:700;">✓ Prefixes auto-stripped on ${pv.strippedPrefixBills} bill(s) before creating parties</span>` : ''}
            ${pv.maxTok > 0 ? `<br>Highest token captured: <strong>${pv.maxTok}</strong> → next bill auto-starts at <strong>${pv.maxTok + 1}</strong>` : ''}
          </div>
          <div class="ie-toggle-row">
            <span>Auto-strip prefixes before import</span>
            <input type="checkbox" id="ie-v-strip-px" ${vyaparState.stripPrefixes ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
          </div>
          ${vyaparState.stripPrefixes ? `
            <div style="margin-bottom:8px;">
              <input type="text" id="ie-v-px-inp" class="ie-input" data-caps="1" autocapitalize="characters" value="${esc(vyaparState.prefixInput)}" placeholder="AVMC, AVM C, AVM, ACM C, C, HDFC" style="height:36px;font-size:12px;" />
              <div style="font-size:10px;color:#64748B;margin-top:3px;">Comma-separated prefixes omitted automatically before matching/creating parties.</div>
            </div>` : ''}
          <div class="ie-toggle-row">
            <span>Only Unpaid / Partial bills (Due &gt; ₹0)</span>
            <input type="checkbox" id="ie-v-unpaid" ${vyaparState.unpaidOnly ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
          </div>
          <div class="ie-toggle-row">
            <span>Skip Purchase / Expense / Payment rows</span>
            <input type="checkbox" id="ie-v-salefilter" ${vyaparState.skipNonSale ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
          </div>

          <details style="margin-top:8px;">
            <summary style="font-size:12px;font-weight:700;color:#0097A7;cursor:pointer;">Adjust Column Mapping (if needed)</summary>
            <div class="ie-map-grid">
              ${mapSelect('date', 'Date')}
              ${mapSelect('tokenNo', 'Token / Invoice No')}
              ${mapSelect('outlet', 'Shop / Outlet')}
              ${mapSelect('partyName', 'Party Name')}
              ${mapSelect('phone', 'Phone No')}
              ${mapSelect('itemName', 'Item Name')}
              ${mapSelect('category', 'Category')}
              ${mapSelect('qty', 'Quantity')}
              ${mapSelect('rate', 'Rate')}
              ${mapSelect('amount', 'Line Amount')}
              ${mapSelect('total', 'Bill Total')}
              ${mapSelect('paid', 'Paid / Received')}
              ${mapSelect('balance', 'Balance Due')}
              ${mapSelect('status', 'Payment Status')}
            </div>
          </details>

          ${sampleRows.length ? `
            <div class="ie-check-list" style="margin-top:10px;">
              ${sampleRows.map(b => `
                <div class="ie-check-row" style="grid-template-columns:1fr auto;cursor:default;">
                  <div>
                    <div class="ie-check-name">${esc(b.partyName)} ${b.tokenNo ? `• ${esc(b.tokenNo)}` : ''}${b.outlet ? ` (${esc(b.outlet)})` : ''}</div>
                    <div class="ie-check-sub">${esc(b.date)} • ${b.items.length} item(s) • Total ${fmtRs(b.total)}${b.paid > 0 ? ` • Paid ${fmtRs(b.paid)}` : ''}</div>
                  </div>
                  <span class="ie-tag due">${b.status === 'PAID' ? 'PAID' : 'DUE ' + fmtRs(b.balance)}</span>
                </div>
              `).join('')}
              ${pv.bills.length > 8 ? `<div style="text-align:center;padding:7px;font-size:11px;color:#64748b;">+ ${pv.bills.length - 8} more bills...</div>` : ''}
            </div>` : ''}

          <div class="ie-btn-row" style="margin-top:10px;">
            <button type="button" class="ie-btn" id="ie-v-clear">Clear</button>
            <button type="button" class="ie-btn orange" id="ie-v-import" ${pv.bills.length ? '' : 'disabled'}>Import ${pv.bills.length} Bills</button>
          </div>
          <div class="ie-progress" id="ie-v-progress"></div>
        </div>
      `;
    }

    host.innerHTML = `
      <div class="ie-card">
        <h4>Import Vyapar Bills (Excel .xlsx / .xls / CSV)</h4>
        <p class="ie-muted">Export Sale Report or Item Details directly from Vyapar as <strong>Excel (.xlsx / .xls)</strong> or <strong>CSV</strong> and upload here. Prefixes like <code>AVMC / AVM C / AVM</code> are auto-stripped before creating parties, Opening Balance stays 0 so dues never double-count, and highest token is auto-captured.</p>
        <button type="button" class="ie-btn orange full" id="ie-v-upload-btn">Upload Vyapar Excel / CSV</button>
        <button type="button" class="ie-btn full" id="ie-v-sample-btn">Download Sample CSV Template</button>
        <input type="file" id="ie-v-file-input" class="ie-file-input" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain" />
      </div>
      ${previewHtml}
    `;

    host.querySelector('#ie-v-upload-btn').onclick = () => host.querySelector('#ie-v-file-input').click();
    host.querySelector('#ie-v-sample-btn').onclick = downloadSampleVyaparCSV;

    host.querySelector('#ie-v-file-input').onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const parsed = await readSpreadsheetFile(file);
        const paired = detectVyaparPairedSheets(parsed);
        const chosenSheet = paired.primarySheet || parsed.activeSheet;
        const rows = (parsed.isExcel && chosenSheet && parsed.sheets && parsed.sheets[chosenSheet])
          ? parsed.sheets[chosenSheet]
          : (parsed.rows || []);
        if (rows.length < 2) {
          toast('File has no data rows');
          return;
        }
        const hIdx = findHeaderRowIndex(rows);
        const headers = rows[hIdx];
        const colMap = autoMapColumns(headers);
        vyaparState = {
          fileName: file.name,
          isExcel: parsed.isExcel,
          sheetNames: parsed.sheetNames,
          activeSheet: chosenSheet,
          pairedItemsSheet: paired.pairedItemsSheet || '',
          mergePairedItems: Boolean(paired.pairedItemsSheet),
          sheets: parsed.sheets,
          headers,
          dataRows: rows.slice(hIdx + 1),
          colMap,
          unpaidOnly: true,
          skipNonSale: true,
          stripPrefixes: true,
          prefixInput: DEFAULT_IMPORT_PREFIXES
        };
        renderVyaparTab(host);
      } catch (err) {
        toast((err && err.message) ? err.message : 'Could not read Excel/CSV file');
      }
    };

    if (vyaparState) {
      const shSel = host.querySelector('#ie-v-sheet');
      if (shSel) {
        shSel.onchange = () => {
          const nextSh = shSel.value;
          const rows = (vyaparState.sheets && vyaparState.sheets[nextSh]) || [];
          if (rows.length < 2) { toast('Selected sheet has no data rows'); return; }
          const hIdx = findHeaderRowIndex(rows);
          vyaparState.activeSheet = nextSh;
          vyaparState.headers = rows[hIdx];
          vyaparState.dataRows = rows.slice(hIdx + 1);
          vyaparState.colMap = autoMapColumns(vyaparState.headers);
          renderVyaparTab(host);
        };
      }
      const stripChk = host.querySelector('#ie-v-strip-px');
      if (stripChk) {
        stripChk.onchange = (e) => {
          vyaparState.stripPrefixes = Boolean(e.target.checked);
          renderVyaparTab(host);
        };
      }
      const pxInp = host.querySelector('#ie-v-px-inp');
      if (pxInp) {
        pxInp.onchange = () => {
          vyaparState.prefixInput = caps(pxInp.value);
          renderVyaparTab(host);
        };
      }
      host.querySelector('#ie-v-unpaid').onchange = (e) => {
        vyaparState.unpaidOnly = Boolean(e.target.checked);
        renderVyaparTab(host);
      };
      host.querySelector('#ie-v-salefilter').onchange = (e) => {
        vyaparState.skipNonSale = Boolean(e.target.checked);
        renderVyaparTab(host);
      };
      host.querySelectorAll('[data-vmap]').forEach(sel => {
        sel.onchange = () => {
          const f = sel.dataset.vmap;
          vyaparState.colMap[f] = sel.value === '' ? null : Number(sel.value);
          renderVyaparTab(host);
        };
      });
      host.querySelector('#ie-v-clear').onclick = () => {
        vyaparState = null;
        renderVyaparTab(host);
      };
      host.querySelector('#ie-v-import').onclick = async () => {
        if (!AppDB.requireOnline()) return;
        if (pxInp) vyaparState.prefixInput = caps(pxInp.value);
        const pairedRows = (vyaparState.mergePairedItems && vyaparState.pairedItemsSheet && vyaparState.activeSheet !== vyaparState.pairedItemsSheet && vyaparState.sheets)
          ? vyaparState.sheets[vyaparState.pairedItemsSheet]
          : null;
        const pv = buildVyaparPreview(
          vyaparState.dataRows,
          vyaparState.colMap,
          vyaparState.unpaidOnly,
          vyaparState.skipNonSale,
          vyaparState.stripPrefixes,
          vyaparState.prefixInput,
          pairedRows
        );
        if (!pv.bills.length) return;
        if (!confirm(`Import ${pv.bills.length} bill(s) (${fmtRs(pv.totalUnpaidSum)} unpaid) and auto-create ${pv.newPartiesCount} clean customer(s)?`)) return;

        const btn = host.querySelector('#ie-v-import');
        const prog = host.querySelector('#ie-v-progress');
        btn.disabled = true; btn.textContent = 'Importing...';

        try {
          const workingParties = (state.partiesLoaded ? state.latestParties : window.AppParties || []).slice();
          const ops = [];
          const partyByKey = new Map();
          const createdPartiesLocal = [];
          const createdTxnsLocal = [];

          const baseImportMs = Date.now() - (pv.bills.length * 1000);
          pv.bills.forEach((b, bIdx) => {
            const seqMs = baseImportMs + (bIdx * 1000);
            const seqTs = (window.firebase && firebase.firestore && firebase.firestore.Timestamp && firebase.firestore.Timestamp.fromMillis)
              ? firebase.firestore.Timestamp.fromMillis(seqMs)
              : AppDB.serverTimestamp();
            const pKey = normPhoneKey(b.phone);
            const nKey = normNameKey(b.partyName);
            let existing = findMatchingParty({ dispatchId: '', name: b.partyName, phone: b.phone, address: b.address }, workingParties);
            let partyId;
            if (existing) {
              partyId = existing.match.id;
            } else {
              const cacheKey = pKey ? `${nKey}|${pKey}` : `NO_PHONE|${nKey}|${b.tokenNo || bIdx}`;
              if (partyByKey.has(cacheKey)) {
                partyId = partyByKey.get(cacheKey);
              } else {
                const pRef = AppDB.collections.parties.doc();
                partyId = pRef.id;
                const pData = {
                  name: b.partyName,
                  phone: b.phone,
                  address: b.address,
                  openingBalance: 0,
                  notes: '',
                  source: 'VYAPAR',
                  createdAt: AppDB.serverTimestamp(),
                  updatedAt: AppDB.serverTimestamp()
                };
                ops.push({ ref: pRef, data: pData });
                partyByKey.set(cacheKey, partyId);
                const localP = { id: partyId, ...pData, createdAt: seqTs, updatedAt: seqTs };
                workingParties.push(localP);
                createdPartiesLocal.push(localP);
              }
            }

            const tRef = AppDB.collections.txns.doc();
            const tData = {
              type: 'SALE',
              tokenNo: b.tokenNo,
              outlet: b.outlet || 'AVM 1',
              date: b.date,
              partyId,
              partyName: b.partyName,
              partyPhone: b.phone,
              items: b.items,
              subtotal: b.subtotal,
              discount: b.discount || 0,
              total: b.total,
              paid: b.paid,
              balance: b.balance,
              paymentMode: b.paymentMode,
              status: b.status,
              serviceStatus: b.status === 'PAID' ? 'READY' : 'PROCESSING',
              note: b.note,
              source: 'VYAPAR',
              expireAt: safeExpireAt(b.total, b.paid, b.status),
              createdBy: 'Owner',
              localCreatedMs: seqMs,
              createdAt: seqTs,
              updatedAt: AppDB.serverTimestamp()
            };
            ops.push({ ref: tRef, data: tData });
            createdTxnsLocal.push({ id: tRef.id, ...tData, updatedAt: seqTs });
          });

          let written = 0;
          for (let i = 0; i < ops.length; i += 150) {
            const chunk = ops.slice(i, i + 150);
            const batch = AppDB.db.batch();
            chunk.forEach(op => batch.set(op.ref, op.data));
            await batch.commit();
            written += chunk.length;
            if (prog) prog.textContent = `Saving ${written} / ${ops.length} records...`;
            await new Promise(r => setTimeout(r, 15));
          }

          // Update local caches in one bulk call so UI reflects new data immediately
          if (createdPartiesLocal.length && AppDB.partiesSync && typeof AppDB.partiesSync.bulkUpdateLocal === 'function') {
            AppDB.partiesSync.bulkUpdateLocal(createdPartiesLocal, []);
          }
          if (createdTxnsLocal.length && AppDB.txnsSync && typeof AppDB.txnsSync.bulkUpdateLocal === 'function') {
            AppDB.txnsSync.bulkUpdateLocal(createdTxnsLocal, []);
          }

          // Auto-capture highest numeric token number (both shared & per-outlet) so next POS bill increments +1
          if (pv.maxTok > 0) {
            const cRef = AppDB.collections.meta.doc('counters');
            const outMaxMap = pv.maxTokByOutlet || {};
            await AppDB.db.runTransaction(async (tx) => {
              const doc = await tx.get(cRef);
              const d = doc.exists ? (doc.data() || {}) : {};
              const cur = Number(d.lastBillNo) || 0;
              const curByOut = (d.byOutlet && typeof d.byOutlet === 'object') ? { ...d.byOutlet } : {};
              let changed = false;
              const upd = { updatedAt: AppDB.serverTimestamp() };
              if (pv.maxTok > cur) { upd.lastBillNo = pv.maxTok; changed = true; }
              Object.keys(outMaxMap).forEach(ok => {
                if (outMaxMap[ok] > (Number(curByOut[ok]) || 0)) {
                  curByOut[ok] = outMaxMap[ok];
                  changed = true;
                }
              });
              if (changed) {
                upd.byOutlet = curByOut;
                tx.set(cRef, upd, { merge: true });
              }
            });
            window.AppCounters = window.AppCounters || { lastBillNo: 0, byOutlet: {} };
            window.AppCounters.byOutlet = window.AppCounters.byOutlet || {};
            window.AppCounters.lastBillNo = Math.max(Number(window.AppCounters.lastBillNo) || 0, pv.maxTok);
            Object.keys(outMaxMap).forEach(ok => {
              window.AppCounters.byOutlet[ok] = Math.max(Number(window.AppCounters.byOutlet[ok]) || 0, outMaxMap[ok]);
            });
          }

          toast(`Imported ${pv.bills.length} Vyapar bill(s)${pv.maxTok ? ` • Next token: ${pv.maxTok + 1}` : ''}`);
          vyaparState = null;
          renderVyaparTab(host);
        } catch (err) {
          console.error('[VyaparImport] failed:', err);
          btn.disabled = false; btn.textContent = `Import ${pv.bills.length} Bills`;
          const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 80) : 'check file format';
          if (prog) prog.textContent = `Error: ${reason}`;
          toast(`Vyapar import failed: ${reason}`);
        }
      };
    }
  }

  function renderItemsTab(host) {
    let previewHtml = '';
    if (itemsCsvState) {
      const pv = buildItemsPreview(itemsCsvState.dataRows, itemsCsvState.colMap, itemsCsvState.updateExisting);
      const colOpts = ['<option value="">— Ignore —</option>']
        .concat(itemsCsvState.headers.map((h, i) => `<option value="${i}">${esc(h || ('Col ' + (i + 1)))}</option>`));
      const mapSelect = (field, label) => {
        const cur = itemsCsvState.colMap[field] != null ? String(itemsCsvState.colMap[field]) : '';
        return `
          <div class="ie-map-item">
            <label>${label}</label>
            <select data-imap="${field}">
              ${colOpts.map(opt => opt.replace(`value="${cur}"`, `value="${cur}" selected`)).join('')}
            </select>
          </div>`;
      };

      const totalApply = pv.toCreate.length + pv.toUpdate.length;
      const previewRows = [
        ...pv.toCreate.map(x => ({ ...x, kind: 'NEW' })),
        ...pv.toUpdate.map(x => ({ ...x, kind: 'UPD' }))
      ].slice(0, 12);

      previewHtml = `
        <div class="ie-card">
          <h4>Preview: ${esc(itemsCsvState.fileName)}</h4>
          <div class="ie-kpis">
            <div class="ie-kpi"><small>New Items</small><strong>${pv.toCreate.length}</strong></div>
            <div class="ie-kpi"><small>Price Updates</small><strong>${pv.toUpdate.length}</strong></div>
            <div class="ie-kpi"><small>Skipped</small><strong>${pv.skippedDup}</strong></div>
          </div>
          <div class="ie-toggle-row">
            <span>Update price if item already exists</span>
            <input type="checkbox" id="ie-it-upd" ${itemsCsvState.updateExisting ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0097A7;" />
          </div>
          <details style="margin-top:8px;">
            <summary style="font-size:12px;font-weight:700;color:#0097A7;cursor:pointer;">Adjust Column Mapping</summary>
            <div class="ie-map-grid">
              ${mapSelect('name', 'Item Name *')}
              ${mapSelect('price', 'Sale Price (₹) *')}
              ${mapSelect('category', 'Category')}
              ${mapSelect('code', 'Item Code')}
            </div>
          </details>
          ${previewRows.length ? `
            <div class="ie-check-list" style="margin-top:10px;">
              ${previewRows.map(it => `
                <div class="ie-check-row" style="grid-template-columns:1fr auto;cursor:default;">
                  <div>
                    <div class="ie-check-name">${esc(it.name)}</div>
                    <div class="ie-check-sub">${esc(it.category)}${it.code ? ' • ' + esc(it.code) : ''}${it.kind === 'UPD' ? ` • Was ₹${it.oldPrice}` : ''}</div>
                  </div>
                  <span class="ie-tag ${it.kind === 'NEW' ? 'new' : 'due'}">₹${it.price} ${it.kind === 'UPD' ? '(UPD)' : ''}</span>
                </div>
              `).join('')}
              ${totalApply > 12 ? `<div style="text-align:center;padding:7px;font-size:11px;color:#64748b;">+ ${totalApply - 12} more items...</div>` : ''}
            </div>` : ''}
          <div class="ie-btn-row" style="margin-top:10px;">
            <button type="button" class="ie-btn" id="ie-it-clear">Clear</button>
            <button type="button" class="ie-btn orange" id="ie-it-import" ${totalApply ? '' : 'disabled'}>Import ${totalApply} Items</button>
          </div>
          <div class="ie-progress" id="ie-it-progress"></div>
        </div>`;
    }

    host.innerHTML = `
      <div class="ie-card">
        <h4>Bulk Import Items / Rate List (Excel / CSV)</h4>
        <p class="ie-muted">Upload your Vyapar Item List directly as <strong>Excel (.xlsx / .xls)</strong> or <strong>CSV</strong>. All item names, categories &amp; codes are auto-saved in <strong>ALL CAPS</strong>.</p>
        <button type="button" class="ie-btn orange full" id="ie-it-upload-btn">Upload Items Excel / CSV</button>
        <button type="button" class="ie-btn full" id="ie-it-sample-btn">Download Sample Items CSV</button>
        <input type="file" id="ie-it-file-input" class="ie-file-input" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain" />
      </div>
      ${previewHtml}
    `;

    host.querySelector('#ie-it-upload-btn').onclick = () => host.querySelector('#ie-it-file-input').click();
    host.querySelector('#ie-it-sample-btn').onclick = downloadSampleItemsCSV;

    host.querySelector('#ie-it-file-input').onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const parsed = await readSpreadsheetFile(file);
        const rows = parsed.rows || [];
        if (rows.length < 2) { toast('File has no data rows'); return; }
        const hIdx = findHeaderRowIndex(rows);
        const headers = rows[hIdx];
        const colMap = autoMapItemColumns(headers);
        itemsCsvState = {
          fileName: file.name,
          headers,
          dataRows: rows.slice(hIdx + 1),
          colMap,
          updateExisting: false
        };
        renderItemsTab(host);
      } catch (err) {
        toast((err && err.message) ? err.message : 'Could not read Excel/CSV file');
      }
    };

    if (itemsCsvState) {
      host.querySelector('#ie-it-upd').onchange = (e) => {
        itemsCsvState.updateExisting = Boolean(e.target.checked);
        renderItemsTab(host);
      };
      host.querySelectorAll('[data-imap]').forEach(sel => {
        sel.onchange = () => {
          itemsCsvState.colMap[sel.dataset.imap] = sel.value === '' ? null : Number(sel.value);
          renderItemsTab(host);
        };
      });
      host.querySelector('#ie-it-clear').onclick = () => {
        itemsCsvState = null;
        renderItemsTab(host);
      };
      host.querySelector('#ie-it-import').onclick = async () => {
        if (!AppDB.requireOnline()) return;
        const pv = buildItemsPreview(itemsCsvState.dataRows, itemsCsvState.colMap, itemsCsvState.updateExisting);
        const totalApply = pv.toCreate.length + pv.toUpdate.length;
        if (!totalApply) return;
        if (!confirm(`Import ${pv.toCreate.length} new item(s)${pv.toUpdate.length ? ` and update ${pv.toUpdate.length} existing price(s)` : ''}?`)) return;

        const btn = host.querySelector('#ie-it-import');
        const prog = host.querySelector('#ie-it-progress');
        btn.disabled = true; btn.textContent = 'Importing...';

        try {
          const ops = [];
          pv.toCreate.forEach(it => {
            ops.push({
              ref: AppDB.collections.items.doc(),
              merge: false,
              data: {
                name: it.name,
                price: it.price,
                category: it.category,
                code: it.code,
                createdAt: AppDB.serverTimestamp(),
                updatedAt: AppDB.serverTimestamp()
              }
            });
          });
          pv.toUpdate.forEach(it => {
            ops.push({
              ref: AppDB.collections.items.doc(it.id),
              merge: true,
              data: {
                price: it.price,
                category: it.category,
                code: it.code,
                updatedAt: AppDB.serverTimestamp()
              }
            });
          });

          let done = 0;
          for (let i = 0; i < ops.length; i += 350) {
            const chunk = ops.slice(i, i + 350);
            const batch = AppDB.db.batch();
            chunk.forEach(op => {
              if (op.merge) batch.set(op.ref, op.data, { merge: true });
              else batch.set(op.ref, op.data);
            });
            await batch.commit();
            done += chunk.length;
            if (prog) prog.textContent = `Saved ${done} / ${ops.length}...`;
          }

          toast(`Saved ${totalApply} item${totalApply === 1 ? '' : 's'}`);
          itemsCsvState = null;
          renderItemsTab(host);
        } catch {
          btn.disabled = false; btn.textContent = `Import ${totalApply} Items`;
          if (prog) prog.textContent = '';
          toast('Items import failed');
        }
      };
    }
  }

  const LAST_BACKUP_KEY = 'avm_last_backup_at';
  const bkState = {
    preset: '30D', // 7D | 30D | 1Y | CUSTOM | ALL
    from: '',
    to: ''
  };

  function dateToYmdLocal(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function docDateToYmd(val) {
    if (!val) return '';
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) return val.slice(0, 10);
    if (typeof val.toDate === 'function') return dateToYmdLocal(val.toDate());
    if (val instanceof Date) return dateToYmdLocal(val);
    return '';
  }
  function applyBackupPreset(preset) {
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
    const today = dateToYmdLocal(now);
    bkState.preset = preset;
    if (preset === '7D') {
      bkState.from = dateToYmdLocal(new Date(y, m, d - 6));
      bkState.to = today;
    } else if (preset === '30D') {
      bkState.from = dateToYmdLocal(new Date(y, m, d - 29));
      bkState.to = today;
    } else if (preset === '1Y') {
      bkState.from = dateToYmdLocal(new Date(y - 1, m, d));
      bkState.to = today;
    } else if (preset === 'ALL') {
      bkState.from = '';
      bkState.to = '';
    } else if (preset === 'CUSTOM') {
      if (!bkState.from) bkState.from = dateToYmdLocal(new Date(y, m, d - 29));
      if (!bkState.to) bkState.to = today;
    }
  }
  applyBackupPreset('30D');

  function serializeForBackup(val) {
    if (val == null) return val;
    if (typeof val === 'object') {
      if (typeof val.toMillis === 'function') {
        return { __fbTs: val.toMillis() };
      }
      if (val instanceof Date) {
        return { __fbTs: val.getTime() };
      }
      if (Array.isArray(val)) return val.map(serializeForBackup);
      const out = {};
      Object.keys(val).forEach(k => { out[k] = serializeForBackup(val[k]); });
      return out;
    }
    return val;
  }

  function deserializeFromBackup(val) {
    if (val == null) return val;
    if (typeof val === 'object') {
      if (Object.prototype.hasOwnProperty.call(val, '__fbTs') && typeof val.__fbTs === 'number') {
        if (window.firebase && firebase.firestore && firebase.firestore.Timestamp && firebase.firestore.Timestamp.fromMillis) {
          return firebase.firestore.Timestamp.fromMillis(val.__fbTs);
        }
        return new Date(val.__fbTs);
      }
      if (Array.isArray(val)) return val.map(deserializeFromBackup);
      const out = {};
      Object.keys(val).forEach(k => { out[k] = deserializeFromBackup(val[k]); });
      return out;
    }
    return val;
  }

  function formatLastBackupLabel() {
    const raw = localStorage.getItem(LAST_BACKUP_KEY) || '';
    if (!raw) return 'Never backed up yet';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return 'Never backed up yet';
    return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  async function downloadJsonBackup(progEl) {
    if (!AppDB.requireOnline()) return;
    if (progEl) progEl.textContent = 'Reading latest cloud data...';

    try {
      const useRange = bkState.preset !== 'ALL' && (bkState.from || bkState.to);
      const fromYmd = bkState.from || '0000-01-01';
      const toYmdStr = bkState.to || '9999-12-31';

      let txnsQuery = AppDB.collections.txns;
      let dcQuery = AppDB.db.collection('billing_dc_lots');
      if (useRange && bkState.from && bkState.to) {
        txnsQuery = txnsQuery.where('date', '>=', fromYmd).where('date', '<=', toYmdStr);
        dcQuery = dcQuery.where('date', '>=', fromYmd).where('date', '<=', toYmdStr);
      } else if (useRange && bkState.from) {
        txnsQuery = txnsQuery.where('date', '>=', fromYmd);
        dcQuery = dcQuery.where('date', '>=', fromYmd);
      } else if (useRange && bkState.to) {
        txnsQuery = txnsQuery.where('date', '<=', toYmdStr);
        dcQuery = dcQuery.where('date', '<=', toYmdStr);
      }

      const useCachedParties = Boolean(AppDB.partiesSync && AppDB.partiesSync.isLoaded() && Array.isArray(window.AppParties));
      const useCachedItems = Boolean(AppDB.itemsSync && AppDB.itemsSync.isLoaded() && Array.isArray(window.AppItems));

      const [txnsSnap, partiesSnap, itemsSnap, dcSnap, metaSnap] = await Promise.all([
        txnsQuery.get(),
        useCachedParties ? Promise.resolve(null) : AppDB.collections.parties.get(),
        useCachedItems ? Promise.resolve(null) : AppDB.collections.items.get(),
        dcQuery.get().catch(() => ({ docs: [] })),
        AppDB.collections.meta.get().catch(() => ({ docs: [] }))
      ]);

      const inRange = (d) => {
        if (!useRange) return true;
        const ymd = docDateToYmd(d.date || d.createdAt);
        if (!ymd) return true;
        return ymd >= fromYmd && ymd <= toYmdStr;
      };

      const txns = [];
      txnsSnap.docs.forEach(doc => {
        const data = doc.data() || {};
        if (inRange(data)) txns.push({ id: doc.id, data: serializeForBackup(data) });
      });

      const dcLots = [];
      dcSnap.docs.forEach(doc => {
        const data = doc.data() || {};
        if (inRange(data)) dcLots.push({ id: doc.id, data: serializeForBackup(data) });
      });

      const parties = useCachedParties
        ? window.AppParties.map(p => ({ id: p.id, data: serializeForBackup(p) }))
        : partiesSnap.docs.map(doc => ({ id: doc.id, data: serializeForBackup(doc.data() || {}) }));
      const items = useCachedItems
        ? window.AppItems.map(it => ({ id: it.id, data: serializeForBackup(it) }))
        : itemsSnap.docs.map(doc => ({ id: doc.id, data: serializeForBackup(doc.data() || {}) }));
      const meta = metaSnap.docs.map(doc => ({ id: doc.id, data: serializeForBackup(doc.data() || {}) }));

      const exportedAt = new Date().toISOString();
      const payload = {
        app: 'AVM_LAUNDRYWALA_BACKUP',
        version: 1,
        exportedAt,
        interval: bkState.preset,
        range: useRange ? { from: fromYmd, to: toYmdStr } : { from: 'ALL', to: 'ALL' },
        counts: {
          txns: txns.length,
          parties: parties.length,
          items: items.length,
          dcLots: dcLots.length,
          meta: meta.length
        },
        collections: { txns, parties, items, dcLots, meta }
      };

      const slug = bkState.preset === 'ALL'
        ? 'AllTime'
        : (bkState.preset === 'CUSTOM' ? `${fromYmd}_to_${toYmdStr}` : bkState.preset);
      const fname = `avm-backup-${slug}-${todayLocal()}.json`;
      downloadFile(fname, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8;');

      try { localStorage.setItem(LAST_BACKUP_KEY, exportedAt); } catch {}
      try {
        await AppDB.collections.meta.doc('backup_info').set(
          { lastBackupAt: exportedAt, lastInterval: bkState.preset, updatedAt: AppDB.serverTimestamp() },
          { merge: true }
        );
      } catch {}

      if (progEl) progEl.textContent = `Backed up ${txns.length} bills, ${parties.length} parties, ${items.length} items, ${dcLots.length} DC lots.`;
      toast(`Backup saved: ${fname}`);
    } catch {
      if (progEl) progEl.textContent = '';
      toast('Backup failed — please check connection');
    }
  }

  async function restoreJsonBackupFile(file, progEl) {
    if (!AppDB.requireOnline()) return;
    if (!file) return;
    if (progEl) progEl.textContent = 'Reading backup file...';

    let parsed;
    try {
      const text = await file.text();
      parsed = JSON.parse(text);
    } catch {
      if (progEl) progEl.textContent = '';
      toast('Invalid JSON backup file');
      return;
    }

    const cols = parsed && parsed.collections;
    if (!cols || typeof cols !== 'object') {
      if (progEl) progEl.textContent = '';
      toast('Unrecognized backup format');
      return;
    }

    const txnsList = Array.isArray(cols.txns) ? cols.txns : [];
    const partiesList = Array.isArray(cols.parties) ? cols.parties : [];
    const itemsList = Array.isArray(cols.items) ? cols.items : [];
    const dcList = Array.isArray(cols.dcLots) ? cols.dcLots : [];
    const metaList = Array.isArray(cols.meta) ? cols.meta : [];

    const totalInFile = txnsList.length + partiesList.length + itemsList.length + dcList.length + metaList.length;
    if (!totalInFile) {
      if (progEl) progEl.textContent = '';
      toast('Backup file has no records');
      return;
    }

    const ok = confirm(
      `Restore from "${file.name}"?\n\n` +
      `Found: ${txnsList.length} bills, ${partiesList.length} parties, ${itemsList.length} items, ${dcList.length} DC lots, ${metaList.length} settings.\n\n` +
      `Existing records with matching IDs will be SKIPPED so nothing is overwritten.`
    );
    if (!ok) {
      if (progEl) progEl.textContent = '';
      return;
    }

    if (progEl) progEl.textContent = 'Checking existing records...';

    try {
      const [txSnap, ptSnap, itSnap, dcSnap, mtSnap] = await Promise.all([
        AppDB.collections.txns.get(),
        AppDB.collections.parties.get(),
        AppDB.collections.items.get(),
        AppDB.db.collection('billing_dc_lots').get().catch(() => ({ docs: [] })),
        AppDB.collections.meta.get().catch(() => ({ docs: [] }))
      ]);

      const existTx = new Set(txSnap.docs.map(d => d.id));
      const existPt = new Set(ptSnap.docs.map(d => d.id));
      const existIt = new Set(itSnap.docs.map(d => d.id));
      const existDc = new Set(dcSnap.docs.map(d => d.id));
      const existMt = new Set(mtSnap.docs.map(d => d.id));

      const ops = [];
      let skipped = 0;

      const queueMissing = (list, existSet, colRef) => {
        list.forEach(entry => {
          if (!entry || !entry.id || !entry.data || typeof entry.data !== 'object') return;
          const docId = String(entry.id);
          if (existSet.has(docId)) {
            skipped++;
            return;
          }
          existSet.add(docId);
          ops.push({ ref: colRef.doc(docId), data: deserializeFromBackup(entry.data) });
        });
      };

      queueMissing(partiesList, existPt, AppDB.collections.parties);
      queueMissing(itemsList, existIt, AppDB.collections.items);
      queueMissing(txnsList, existTx, AppDB.collections.txns);
      queueMissing(dcList, existDc, AppDB.db.collection('billing_dc_lots'));
      queueMissing(metaList, existMt, AppDB.collections.meta);

      if (!ops.length) {
        if (progEl) progEl.textContent = `Nothing to restore — all ${skipped} records already exist.`;
        toast('All backup records already exist');
        return;
      }

      let restored = 0;
      for (let i = 0; i < ops.length; i += 350) {
        const chunk = ops.slice(i, i + 350);
        const batch = AppDB.db.batch();
        chunk.forEach(op => batch.set(op.ref, op.data));
        await batch.commit();
        restored += chunk.length;
        if (progEl) progEl.textContent = `Restoring ${restored} / ${ops.length}...`;
      }

      if (progEl) progEl.textContent = `Restored ${restored} missing record(s) (${skipped} existing skipped).`;
      toast(`Restored ${restored} record(s)`);
    } catch {
      if (progEl) progEl.textContent = '';
      toast('Restore failed — check Firestore permissions');
    }
  }

  const LAST_CLEANUP_KEY = 'avm_last_cleanup_at';
  const clState = {
    paidMonths: 9,
    payMonths: 6,
    partyMonths: 12,
    dcMonths: 6,
    backupConfirmed: false,
    preview: null
  };

  function monthsAgoYmd(months) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setMonth(d.getMonth() - months);
    return dateToYmdLocal(d);
  }

  function isBackupRecentHours(maxHours = 24) {
    const raw = localStorage.getItem(LAST_BACKUP_KEY) || '';
    if (!raw) return false;
    const t = Date.parse(raw);
    if (!Number.isFinite(t)) return false;
    return (Date.now() - t) <= maxHours * 3600 * 1000;
  }

  function getEntryRecPcsSafe(e) {
    if (!e) return 0;
    const tot = Math.max(0, round2(Number(e.pcs || 0)));
    if (typeof e.receivedPcs === 'number' && Number.isFinite(e.receivedPcs)) {
      return Math.max(0, Math.min(tot, round2(e.receivedPcs)));
    }
    return e.checkedBack ? tot : 0;
  }

  function getPayUnlinkedSafe(d) {
    if (!d || d.type !== 'PAYMENT') return 0;
    if (d.unlinkedAmount != null) return round2(d.unlinkedAmount);
    return round2(Number(d.amount || 0) - Number(d.linkedAmount || 0));
  }

  function hasHeavyBillFields(d) {
    return Boolean(
      (Array.isArray(d.items) && d.items.length > 0) ||
      d.note || d.timeStr || d.subtotal != null || d.discount != null ||
      d.serviceStatus || d.readyAt || d.createdBy || d.updatedBy || d.expireAt
    );
  }

  async function scanCleanupCandidates(progEl) {
    if (!AppDB.requireOnline()) return null;
    if (progEl) progEl.textContent = 'Scanning cloud records safely...';
    try {
      const [txSnap, ptSnap, dcSnap] = await Promise.all([
        AppDB.collections.txns.get(),
        AppDB.collections.parties.get(),
        AppDB.db.collection('billing_dc_lots').get().catch(() => ({ docs: [] }))
      ]);

      const txDocs = txSnap.docs.map(doc => ({ id: doc.id, data: doc.data() || {} }));
      const ptDocs = ptSnap.docs.map(doc => ({ id: doc.id, data: doc.data() || {} }));
      const dcDocs = dcSnap.docs.map(doc => ({ id: doc.id, data: doc.data() || {} }));

      const paidCutoff = clState.paidMonths > 0 ? monthsAgoYmd(clState.paidMonths) : '';
      const payCutoff = clState.payMonths > 0 ? monthsAgoYmd(clState.payMonths) : '';
      const partyCutoff = clState.partyMonths > 0 ? monthsAgoYmd(clState.partyMonths) : '';
      const dcCutoff = clState.dcMonths > 0 ? monthsAgoYmd(clState.dcMonths) : '';

      const unpaidBillIds = new Set();
      const partyStats = new Map();
      const getPStat = (pid) => {
        if (!partyStats.has(pid)) {
          partyStats.set(pid, { latestYmd: '', hasUnpaid: false, hasAdvPay: false, deltaBal: 0 });
        }
        return partyStats.get(pid);
      };

      txDocs.forEach(({ id, data }) => {
        const ymd = docDateToYmd(data.date || data.createdAt);
        const pid = data.partyId || '';
        const st = pid ? getPStat(pid) : null;
        if (st && ymd && ymd > st.latestYmd) st.latestYmd = ymd;

        if (data.type === 'PAYMENT') {
          const unl = getPayUnlinkedSafe(data);
          if (st) {
            st.deltaBal = round2(st.deltaBal - unl);
            if (unl > 0.01) st.hasAdvPay = true;
          }
        } else {
          const tot = round2(data.total || 0);
          const pd = round2(data.paid || 0);
          const diff = round2(tot - pd);
          const statusUp = caps(data.status || '');
          const isFullyPaid = statusUp === 'PAID' && Math.abs(diff) <= 0.01;
          if (!isFullyPaid) unpaidBillIds.add(id);
          if (st) {
            st.deltaBal = round2(st.deltaBal + diff);
            if (!isFullyPaid) st.hasUnpaid = true;
          }
        }
      });

      // 1. Paid bills to trim (keep partyId, partyName, date, total, paid, balance, status, outlet, tokenNo)
      const paidToTrim = [];
      if (paidCutoff) {
        txDocs.forEach(({ id, data }) => {
          if (data.type === 'PAYMENT' || data.archived) return;
          const tot = round2(data.total || 0);
          const pd = round2(data.paid || 0);
          const statusUp = caps(data.status || '');
          if (statusUp !== 'PAID' || Math.abs(tot - pd) > 0.01) return;
          const ymd = docDateToYmd(data.date || data.createdAt);
          if (!ymd || ymd >= paidCutoff) return;
          if (!hasHeavyBillFields(data)) return;
          paidToTrim.push({ id, data });
        });
      }

      // 2. Settled payments to delete (skip any advance/unlinked payment OR any linked to unpaid/partial bill)
      const paymentsToDelete = [];
      let skippedAdvPayments = 0;
      if (payCutoff) {
        txDocs.forEach(({ id, data }) => {
          if (data.type !== 'PAYMENT') return;
          const ymd = docDateToYmd(data.date || data.createdAt);
          if (!ymd || ymd >= payCutoff) return;
          const unl = getPayUnlinkedSafe(data);
          if (unl > 0.01) {
            skippedAdvPayments++;
            return;
          }
          const linked = Array.isArray(data.linkedBills) ? data.linkedBills : [];
          if (linked.some(lb => lb && lb.txnId && unpaidBillIds.has(String(lb.txnId)))) {
            skippedAdvPayments++;
            return;
          }
          paymentsToDelete.push(id);
        });
      }

      // 3. Inactive customers to delete (balance ₹0, no unpaid/partial, no advance payment, no activity >= partyMonths)
      const partiesToDelete = [];
      if (partyCutoff) {
        ptDocs.forEach(({ id, data }) => {
          const st = partyStats.get(id) || { latestYmd: '', hasUnpaid: false, hasAdvPay: false, deltaBal: 0 };
          const openBal = round2(data.openingBalance || 0);
          const finalBal = round2(openBal + st.deltaBal);
          if (st.hasUnpaid || st.hasAdvPay || Math.abs(finalBal) > 0.01) return;
          const lastAct = st.latestYmd || docDateToYmd(data.updatedAt || data.createdAt);
          if (!lastAct || lastAct >= partyCutoff) return;
          partiesToDelete.push(id);
        });
      }

      // 4. Fully received DC lots to delete (skip ANY lot with even 1 missing/partial garment)
      const dcLotsToDelete = [];
      let skippedPendingDc = 0;
      if (dcCutoff) {
        dcDocs.forEach(({ id, data }) => {
          const ymd = docDateToYmd(data.date || data.createdAt);
          if (!ymd || ymd >= dcCutoff) return;
          const entries = Array.isArray(data.entries) ? data.entries : [];
          if (!entries.length) {
            skippedPendingDc++;
            return;
          }
          let totalPcs = 0;
          let recPcs = 0;
          entries.forEach(e => {
            totalPcs = round2(totalPcs + Math.max(0, Number((e && e.pcs) || 0)));
            recPcs = round2(recPcs + getEntryRecPcsSafe(e));
          });
          if (totalPcs > 0 && round2(totalPcs - recPcs) <= 0.01) {
            dcLotsToDelete.push(id);
          } else {
            skippedPendingDc++;
          }
        });
      }

      clState.preview = {
        paidCutoff, payCutoff, partyCutoff, dcCutoff,
        paidToTrim, paymentsToDelete, partiesToDelete, dcLotsToDelete,
        skippedAdvPayments, skippedPendingDc,
        totalOps: paidToTrim.length + paymentsToDelete.length + partiesToDelete.length + dcLotsToDelete.length
      };
      if (progEl) progEl.textContent = '';
      return clState.preview;
    } catch {
      if (progEl) progEl.textContent = '';
      toast('Could not scan records — check connection');
      return null;
    }
  }

  async function executeSmartCleanup(progEl) {
    if (!AppDB.requireOnline()) return false;
    const pv = clState.preview;
    if (!pv || !pv.totalOps) return false;

    const ok = confirm(
      `Confirm Smart Cleanup?\n\n` +
      `• Trim items on ${pv.paidToTrim.length} paid bill(s)\n` +
      `• Delete ${pv.paymentsToDelete.length} settled payment receipt(s)\n` +
      `• Delete ${pv.partiesToDelete.length} inactive ₹0 customer(s)\n` +
      `• Delete ${pv.dcLotsToDelete.length} fully received DC lot(s)\n\n` +
      `Unpaid bills, advance payments, missing DC lots, items & token counters are NOT touched.`
    );
    if (!ok) return false;

    const delField = (window.AppDB && AppDB.deleteField)
      ? () => AppDB.deleteField()
      : () => firebase.firestore.FieldValue.delete();
    const ops = [];
    const nowIso = new Date().toISOString();
    const trimmedLocalDocs = [];

    pv.paidToTrim.forEach(({ id, data }) => {
      const tot = round2(data.total || 0);
      ops.push({
        type: 'update',
        ref: AppDB.collections.txns.doc(id),
        data: {
          archived: true,
          archivedAt: nowIso,
          balance: 0,
          paid: tot,
          status: 'PAID',
          items: delField(),
          note: delField(),
          timeStr: delField(),
          subtotal: delField(),
          discount: delField(),
          serviceStatus: delField(),
          readyAt: delField(),
          createdBy: delField(),
          updatedBy: delField(),
          expireAt: delField()
        }
      });
      trimmedLocalDocs.push({
        id,
        type: data.type || 'SALE',
        partyId: data.partyId || '',
        partyName: data.partyName || '',
        partyPhone: data.partyPhone || '',
        date: data.date || '',
        total: tot,
        paid: tot,
        balance: 0,
        status: 'PAID',
        outlet: data.outlet || '',
        tokenNo: data.tokenNo || '',
        archived: true,
        archivedAt: nowIso
      });
    });

    pv.paymentsToDelete.forEach(id => {
      ops.push({ type: 'delete', ref: AppDB.collections.txns.doc(id) });
    });
    pv.partiesToDelete.forEach(id => {
      ops.push({ type: 'delete', ref: AppDB.collections.parties.doc(id) });
    });
    pv.dcLotsToDelete.forEach(id => {
      ops.push({ type: 'delete', ref: AppDB.db.collection('billing_dc_lots').doc(id) });
    });

    try {
      let done = 0;
      for (let i = 0; i < ops.length; i += 350) {
        const chunk = ops.slice(i, i + 350);
        const batch = AppDB.db.batch();
        chunk.forEach(op => {
          if (op.type === 'update') batch.update(op.ref, op.data);
          else batch.delete(op.ref);
        });
        await batch.commit();
        done += chunk.length;
        if (progEl) progEl.textContent = `Cleaning ${done} / ${ops.length}...`;
      }

      if (AppDB.txnsSync && typeof AppDB.txnsSync.applyCleanupLocal === 'function') {
        AppDB.txnsSync.applyCleanupLocal(trimmedLocalDocs, pv.paymentsToDelete);
      }
      if (AppDB.dcLotsSync) {
        pv.dcLotsToDelete.forEach(id => AppDB.dcLotsSync.removeLocal(id));
      }

      try { localStorage.setItem(LAST_CLEANUP_KEY, nowIso); } catch {}
      try {
        await AppDB.collections.meta.doc('backup_info').set(
          {
            lastCleanupAt: nowIso,
            lastCleanupSummary: {
              paidTrimmed: pv.paidToTrim.length,
              paymentsDeleted: pv.paymentsToDelete.length,
              partiesDeleted: pv.partiesToDelete.length,
              dcLotsDeleted: pv.dcLotsToDelete.length
            },
            updatedAt: AppDB.serverTimestamp()
          },
          { merge: true }
        );
      } catch {}

      if (progEl) {
        progEl.textContent = `Done! Trimmed ${pv.paidToTrim.length} bills, removed ${pv.paymentsToDelete.length} payments, ${pv.partiesToDelete.length} inactive parties, ${pv.dcLotsToDelete.length} DC lots.`;
      }
      clState.preview = null;
      clState.backupConfirmed = false;
      toast('Smart Cleanup complete');
      return true;
    } catch {
      if (progEl) progEl.textContent = '';
      toast('Cleanup failed — check Firestore permissions');
      return false;
    }
  }

  const wipeState = {
    confirmed: false,
    running: false
  };

  async function executeClearPartiesAndTxns(progEl) {
    if (!AppDB.requireOnline()) return false;
    if (!isOwner()) { toast('Owner access only'); return false; }

    const ok1 = confirm(
      'CLEAR ALL PARTIES & TRANSACTIONS?\n\n' +
      '• ALL customers (billing_parties) will be deleted.\n' +
      '• ALL bills & payments (billing_txns) will be deleted.\n\n' +
      'KEPT SAFE: Items / Rate List, Branding / QR / Signature, Outlets, DC Lots & Settings.\n\n' +
      'Make sure the app is CLOSED on all other devices before proceeding.'
    );
    if (!ok1) return false;
    const typed = prompt('Type CLEAR to permanently delete all Parties & Transactions:');
    if (caps(String(typed || '').trim()) !== 'CLEAR') {
      toast('Cancelled — nothing deleted');
      return false;
    }

    wipeState.running = true;
    try {
      if (progEl) progEl.textContent = 'Reading Parties & Transactions list from cloud...';
      const [ptSnap, txSnap] = await Promise.all([
        AppDB.collections.parties.get(),
        AppDB.collections.txns.get()
      ]);

      const ptIds = ptSnap.docs.map(d => d.id);
      const txIds = txSnap.docs.map(d => d.id);
      const refs = [
        ...txSnap.docs.map(d => d.ref),
        ...ptSnap.docs.map(d => d.ref)
      ];

      if (!refs.length) {
        if (progEl) progEl.textContent = 'Already empty — 0 parties and 0 transactions.';
        toast('Already empty');
        return true;
      }

      let done = 0;
      for (let i = 0; i < refs.length; i += 150) {
        const chunk = refs.slice(i, i + 150);
        const batch = AppDB.db.batch();
        chunk.forEach(ref => batch.delete(ref));
        await batch.commit();
        done += chunk.length;
        if (progEl) progEl.textContent = `Deleting ${done} / ${refs.length} records...`;
        await new Promise(r => setTimeout(r, 15));
      }

      // Clear local IndexedDB & memory caches immediately
      if (AppDB.partiesSync && typeof AppDB.partiesSync.bulkUpdateLocal === 'function') {
        AppDB.partiesSync.bulkUpdateLocal([], ptIds);
      } else if (AppDB.partiesSync) {
        ptIds.forEach(id => AppDB.partiesSync.removeLocal(id));
      } else {
        window.AppParties = [];
      }

      if (AppDB.txnsSync && typeof AppDB.txnsSync.bulkUpdateLocal === 'function') {
        AppDB.txnsSync.bulkUpdateLocal([], txIds);
      } else if (AppDB.txnsSync) {
        txIds.forEach(id => AppDB.txnsSync.removeLocal(id));
      } else {
        window.AppTxns = [];
      }

      wipeState.confirmed = false;
      if (progEl) progEl.textContent = `Cleared ${ptIds.length} parties & ${txIds.length} transactions! Ready for fresh import.`;
      toast(`Cleared ${ptIds.length} parties & ${txIds.length} transactions`);
      return true;
    } catch (err) {
      console.error('[ClearPartiesTxns] failed:', err);
      const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 80) : 'unknown error';
      if (progEl) progEl.textContent = `Error: ${reason}`;
      toast(`Clear failed: ${reason}`);
      return false;
    } finally {
      wipeState.running = false;
    }
  }

  function renderBackupTab(host) {
    const showCustomDates = bkState.preset === 'CUSTOM';
    host.innerHTML = `
      <div class="ie-card">
        <h4>Data Backup &amp; Restore (JSON)</h4>
        <p class="ie-muted">Full cloud backup covering bills, parties, items, DC lots &amp; settings. Restoring skips existing IDs so live data is never overwritten.</p>
        <div class="ie-bk-meta-pill">Last backup: <span>${esc(formatLastBackupLabel())}</span></div>
        <div class="ie-bk-chips" id="ie-bk-presets">
          <button type="button" class="ie-bk-chip ${bkState.preset === '7D' ? 'active' : ''}" data-bkp="7D">7 Days</button>
          <button type="button" class="ie-bk-chip ${bkState.preset === '30D' ? 'active' : ''}" data-bkp="30D">30 Days / 1 Month</button>
          <button type="button" class="ie-bk-chip ${bkState.preset === '1Y' ? 'active' : ''}" data-bkp="1Y">1 Year</button>
          <button type="button" class="ie-bk-chip ${bkState.preset === 'CUSTOM' ? 'active' : ''}" data-bkp="CUSTOM">Custom Range</button>
          <button type="button" class="ie-bk-chip ${bkState.preset === 'ALL' ? 'active' : ''}" data-bkp="ALL">All Time</button>
        </div>
        ${showCustomDates ? `
          <div class="ie-bk-dates">
            <div>
              <label for="ie-bk-from">From Date</label>
              <input type="date" id="ie-bk-from" class="ie-input" value="${esc(bkState.from)}" style="height:36px;" />
            </div>
            <div>
              <label for="ie-bk-to">To Date</label>
              <input type="date" id="ie-bk-to" class="ie-input" value="${esc(bkState.to)}" style="height:36px;" />
            </div>
          </div>` : ''}
        <div class="ie-btn-row">
          <button type="button" class="ie-btn orange" id="ie-bk-download">↓ Download JSON</button>
          <button type="button" class="ie-btn navy" id="ie-bk-restore">↑ Restore Backup</button>
        </div>
        <input type="file" id="ie-bk-file" class="ie-file-input" accept=".json,application/json" />
        <div class="ie-progress" id="ie-bk-progress"></div>
      </div>

      <div class="ie-card">
        <h4>Smart Cleanup &amp; Archive</h4>
        <p class="ie-muted">Keep your Firebase Free Plan fast and clean. Download an <strong>All Time JSON Backup</strong> before running cleanup.</p>
        ${!isBackupRecentHours(24) ? `
          <div class="ie-cl-warn">
            <strong>Backup Recommended First:</strong> No backup in the last 24 hours.
            <button type="button" class="ie-btn orange sm" id="ie-cl-backup-all" style="margin-top:6px;height:32px;font-size:11.5px;width:100%;">Download All-Time Backup Now</button>
          </div>` : `<div class="ie-bk-meta-pill" style="background:#DCFCE7;border-color:#86EFAC;color:#15803D;">Recent backup found ✓</div>`}
        <div class="ie-cl-grid">
          <div>
            <label for="ie-cl-paid">Trim Paid Bills Older Than</label>
            <select id="ie-cl-paid">
              <option value="9" ${clState.paidMonths === 9 ? 'selected' : ''}>9 Months (Recommended)</option>
              <option value="6" ${clState.paidMonths === 6 ? 'selected' : ''}>6 Months</option>
              <option value="12" ${clState.paidMonths === 12 ? 'selected' : ''}>12 Months</option>
              <option value="0" ${clState.paidMonths === 0 ? 'selected' : ''}>Don't Trim</option>
            </select>
          </div>
          <div>
            <label for="ie-cl-pay">Delete Settled Payments</label>
            <select id="ie-cl-pay">
              <option value="6" ${clState.payMonths === 6 ? 'selected' : ''}>6 Months (Recommended)</option>
              <option value="9" ${clState.payMonths === 9 ? 'selected' : ''}>9 Months</option>
              <option value="12" ${clState.payMonths === 12 ? 'selected' : ''}>12 Months</option>
              <option value="0" ${clState.payMonths === 0 ? 'selected' : ''}>Don't Delete</option>
            </select>
          </div>
          <div>
            <label for="ie-cl-party">Inactive Customers (₹0)</label>
            <select id="ie-cl-party">
              <option value="12" ${clState.partyMonths === 12 ? 'selected' : ''}>12 Months (1 Year)</option>
              <option value="18" ${clState.partyMonths === 18 ? 'selected' : ''}>18 Months</option>
              <option value="0" ${clState.partyMonths === 0 ? 'selected' : ''}>Don't Delete</option>
            </select>
          </div>
          <div>
            <label for="ie-cl-dc">Received DC Lots</label>
            <select id="ie-cl-dc">
              <option value="6" ${clState.dcMonths === 6 ? 'selected' : ''}>6 Months (Recommended)</option>
              <option value="9" ${clState.dcMonths === 9 ? 'selected' : ''}>9 Months</option>
              <option value="12" ${clState.dcMonths === 12 ? 'selected' : ''}>12 Months</option>
              <option value="0" ${clState.dcMonths === 0 ? 'selected' : ''}>Don't Delete</option>
            </select>
          </div>
        </div>
        <div class="ie-cl-safe">
          <strong>Always Kept Safe:</strong> Unpaid &amp; Partial bills (even 3+ years old) • Advance / unlinked payments • Customers with due/advance balance • DC lots with any missing/partial garment • Items rate list • Token counters.
        </div>
        <button type="button" class="ie-btn primary full" id="ie-cl-scan">Scan &amp; Preview Cleanup</button>
        ${clState.preview ? `
          <div class="ie-cl-preview">
            <div class="ie-cl-stat"><span>Paid bills to trim (items removed, total/name/date kept)</span><strong>${clState.preview.paidToTrim.length}</strong></div>
            <div class="ie-cl-stat"><span>Settled payments to delete (${clState.preview.skippedAdvPayments} advance/linked kept)</span><strong>${clState.preview.paymentsToDelete.length}</strong></div>
            <div class="ie-cl-stat"><span>Inactive ₹0 customers to delete</span><strong>${clState.preview.partiesToDelete.length}</strong></div>
            <div class="ie-cl-stat"><span>Fully received DC lots to delete (${clState.preview.skippedPendingDc} pending kept)</span><strong>${clState.preview.dcLotsToDelete.length}</strong></div>
            ${clState.preview.totalOps > 0 ? `
              <label class="ie-cl-chk">
                <input type="checkbox" id="ie-cl-confirm-chk" ${clState.backupConfirmed ? 'checked' : ''} style="width:17px;height:17px;accent-color:#BE123C;" />
                <span>I downloaded a recent JSON backup</span>
              </label>
              <button type="button" class="ie-btn danger full" id="ie-cl-run" ${clState.backupConfirmed ? '' : 'disabled'}>Run Cleanup Now (${clState.preview.totalOps} ops)</button>
            ` : '<div style="text-align:center;font-size:12px;color:#15803D;font-weight:700;margin-top:8px;">Everything is already clean — nothing to remove!</div>'}
          </div>` : ''}
        <div class="ie-progress" id="ie-cl-progress"></div>
      </div>

      <div class="ie-card" id="ie-custom-exp-card">
        <h4>Custom Export (Excel .xlsx / CSV)</h4>
        <p class="ie-muted">Pick dataset, tap fields to include/exclude (e.g. Token No, Customer Name, Phone, Items), and download as Excel or CSV.</p>
        <div class="ie-exp-seg" id="ie-exp-ds">
          <button type="button" class="ie-exp-seg-btn ${expState.dataset === 'txns' ? 'active' : ''}" data-eds="txns">Bills (${window.AppTxns.length})</button>
          <button type="button" class="ie-exp-seg-btn ${expState.dataset === 'parties' ? 'active' : ''}" data-eds="parties">Parties (${window.AppParties.length})</button>
          <button type="button" class="ie-exp-seg-btn ${expState.dataset === 'items' ? 'active' : ''}" data-eds="items">Items (${window.AppItems.length})</button>
        </div>
        ${expState.dataset === 'txns' ? `
          <div class="ie-bk-chips" id="ie-exp-tflt" style="margin-bottom:6px;">
            <button type="button" class="ie-bk-chip ${expState.txnFilter === 'ALL' ? 'active' : ''}" data-etf="ALL">All Bills</button>
            <button type="button" class="ie-bk-chip ${expState.txnFilter === 'UNPAID' ? 'active' : ''}" data-etf="UNPAID">Unpaid / Partial Only</button>
            <button type="button" class="ie-bk-chip ${expState.txnFilter === 'PAID' ? 'active' : ''}" data-etf="PAID">Paid Only</button>
          </div>` : ''}
        ${expState.dataset === 'parties' ? `
          <div class="ie-bk-chips" id="ie-exp-pflt" style="margin-bottom:6px;">
            <button type="button" class="ie-bk-chip ${expState.partyFilter === 'ALL' ? 'active' : ''}" data-epf="ALL">All Parties</button>
            <button type="button" class="ie-bk-chip ${expState.partyFilter === 'DUE' ? 'active' : ''}" data-epf="DUE">Due &gt; ₹0 Only</button>
          </div>` : ''}
        <div class="ie-exp-bar">
          <span>Fields: <strong>${(EXPORT_SCHEMAS[expState.dataset] || []).filter(c => expState.selected[expState.dataset][c.key]).length} / ${(EXPORT_SCHEMAS[expState.dataset] || []).length}</strong> selected</span>
          <div class="ie-exp-quick">
            <button type="button" class="ie-exp-qbtn" id="ie-exp-all">All</button>
            <button type="button" class="ie-exp-qbtn" id="ie-exp-ess">Essential</button>
            <button type="button" class="ie-exp-qbtn" id="ie-exp-none">Clear</button>
          </div>
        </div>
        <div class="ie-exp-pills" id="ie-exp-pills">
          ${(EXPORT_SCHEMAS[expState.dataset] || []).map(col => {
            const on = Boolean(expState.selected[expState.dataset][col.key]);
            return `<button type="button" class="ie-exp-pill ${on ? 'on' : ''}" data-efld="${col.key}">${on ? '✓ ' : '+ '}${esc(col.label)}</button>`;
          }).join('')}
        </div>
        <div class="ie-exp-seg two" id="ie-exp-fmt">
          <button type="button" class="ie-exp-seg-btn ${expState.format === 'xlsx' ? 'fmt-active' : ''}" data-efmt="xlsx">Excel (.xlsx)</button>
          <button type="button" class="ie-exp-seg-btn ${expState.format === 'csv' ? 'fmt-active' : ''}" data-efmt="csv">CSV (.csv)</button>
        </div>
        <button type="button" class="ie-btn primary full" id="ie-exp-run">
          ↓ Export ${getFilteredExportRecords(expState.dataset).length} ${expState.dataset === 'txns' ? 'Bills' : (expState.dataset === 'parties' ? 'Parties' : 'Items')} as ${expState.format === 'xlsx' ? 'Excel (.xlsx)' : 'CSV'}
        </button>
      </div>

      ${isOwner() ? `
      <div class="ie-card" style="border-color:#FDA4AF;background:#FFF5F6;">
        <h4 style="color:#BE123C;">Reset Parties &amp; Transactions Only</h4>
        <p class="ie-muted" style="color:#881337;">Clears <strong>all Parties (${window.AppParties.length})</strong> and <strong>all Transactions (${window.AppTxns.length})</strong> in one go for a fresh Vyapar re-import.</p>
        <div class="ie-cl-safe" style="margin-top:0;">
          <strong>Kept 100% Safe:</strong> Items / Rate List (${window.AppItems.length}) • Branding / Logo / QR / Signature • Outlets • Settings • DC Lots.
        </div>
        <label class="ie-cl-chk" style="margin-top:4px;margin-bottom:8px;">
          <input type="checkbox" id="ie-wipe-chk" ${wipeState.confirmed ? 'checked' : ''} style="width:17px;height:17px;accent-color:#BE123C;" />
          <span>App is closed on other phones &amp; I want to clear Parties + Txns</span>
        </label>
        <button type="button" class="ie-btn danger full" id="ie-wipe-run" ${(wipeState.confirmed && !wipeState.running) ? '' : 'disabled'}>Clear Parties &amp; Transactions</button>
        <div class="ie-progress" id="ie-wipe-progress" style="color:#BE123C;"></div>
      </div>` : ''}
    `;

    const progEl = host.querySelector('#ie-bk-progress');
    host.querySelector('#ie-bk-presets').onclick = (e) => {
      const b = e.target.closest('.ie-bk-chip');
      if (!b) return;
      applyBackupPreset(b.dataset.bkp);
      renderBackupTab(host);
    };
    const fromInp = host.querySelector('#ie-bk-from');
    if (fromInp) fromInp.onchange = (e) => { bkState.from = e.target.value; };
    const toInp = host.querySelector('#ie-bk-to');
    if (toInp) toInp.onchange = (e) => { bkState.to = e.target.value; };

    const dlBtn = host.querySelector('#ie-bk-download');
    dlBtn.onclick = async () => {
      dlBtn.disabled = true;
      await downloadJsonBackup(progEl);
      dlBtn.disabled = false;
      const metaSpan = host.querySelector('.ie-bk-meta-pill span');
      if (metaSpan) metaSpan.textContent = formatLastBackupLabel();
    };

    const resBtn = host.querySelector('#ie-bk-restore');
    const fileInp = host.querySelector('#ie-bk-file');
    resBtn.onclick = () => fileInp.click();
    fileInp.onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      resBtn.disabled = true;
      await restoreJsonBackupFile(f, progEl);
      resBtn.disabled = false;
    };

    const clProg = host.querySelector('#ie-cl-progress');
    const clBkAll = host.querySelector('#ie-cl-backup-all');
    if (clBkAll) {
      clBkAll.onclick = async () => {
        clBkAll.disabled = true;
        applyBackupPreset('ALL');
        await downloadJsonBackup(clProg);
        renderBackupTab(host);
      };
    }
    const bindClSel = (sel, key) => {
      const el = host.querySelector(sel);
      if (el) {
        el.onchange = (e) => {
          clState[key] = Number(e.target.value) || 0;
          clState.preview = null;
          clState.backupConfirmed = false;
          renderBackupTab(host);
        };
      }
    };
    bindClSel('#ie-cl-paid', 'paidMonths');
    bindClSel('#ie-cl-pay', 'payMonths');
    bindClSel('#ie-cl-party', 'partyMonths');
    bindClSel('#ie-cl-dc', 'dcMonths');

    const scanBtn = host.querySelector('#ie-cl-scan');
    if (scanBtn) {
      scanBtn.onclick = async () => {
        scanBtn.disabled = true;
        scanBtn.textContent = 'Scanning...';
        await scanCleanupCandidates(clProg);
        renderBackupTab(host);
      };
    }
    const confirmChk = host.querySelector('#ie-cl-confirm-chk');
    const runBtn = host.querySelector('#ie-cl-run');
    if (confirmChk && runBtn) {
      confirmChk.onchange = (e) => {
        clState.backupConfirmed = Boolean(e.target.checked);
        runBtn.disabled = !clState.backupConfirmed;
      };
      runBtn.onclick = async () => {
        runBtn.disabled = true;
        runBtn.textContent = 'Cleaning...';
        const ok = await executeSmartCleanup(clProg);
        if (ok) renderBackupTab(host);
        else runBtn.disabled = !clState.backupConfirmed;
      };
    }

    const expDs = host.querySelector('#ie-exp-ds');
    if (expDs) {
      expDs.onclick = (e) => {
        const b = e.target.closest('[data-eds]');
        if (!b) return;
        expState.dataset = b.dataset.eds;
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expTflt = host.querySelector('#ie-exp-tflt');
    if (expTflt) {
      expTflt.onclick = (e) => {
        const b = e.target.closest('[data-etf]');
        if (!b) return;
        expState.txnFilter = b.dataset.etf;
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expPflt = host.querySelector('#ie-exp-pflt');
    if (expPflt) {
      expPflt.onclick = (e) => {
        const b = e.target.closest('[data-epf]');
        if (!b) return;
        expState.partyFilter = b.dataset.epf;
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expPills = host.querySelector('#ie-exp-pills');
    if (expPills) {
      expPills.onclick = (e) => {
        const b = e.target.closest('[data-efld]');
        if (!b) return;
        const k = b.dataset.efld;
        expState.selected[expState.dataset][k] = !expState.selected[expState.dataset][k];
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expAllBtn = host.querySelector('#ie-exp-all');
    if (expAllBtn) {
      expAllBtn.onclick = () => {
        (EXPORT_SCHEMAS[expState.dataset] || []).forEach(c => { expState.selected[expState.dataset][c.key] = true; });
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expEssBtn = host.querySelector('#ie-exp-ess');
    if (expEssBtn) {
      expEssBtn.onclick = () => {
        (EXPORT_SCHEMAS[expState.dataset] || []).forEach(c => { expState.selected[expState.dataset][c.key] = Boolean(c.essential); });
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expNoneBtn = host.querySelector('#ie-exp-none');
    if (expNoneBtn) {
      expNoneBtn.onclick = () => {
        (EXPORT_SCHEMAS[expState.dataset] || []).forEach(c => { expState.selected[expState.dataset][c.key] = false; });
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expFmt = host.querySelector('#ie-exp-fmt');
    if (expFmt) {
      expFmt.onclick = (e) => {
        const b = e.target.closest('[data-efmt]');
        if (!b) return;
        expState.format = b.dataset.efmt;
        saveExportState();
        renderBackupTab(host);
      };
    }
    const expRunBtn = host.querySelector('#ie-exp-run');
    if (expRunBtn) {
      expRunBtn.onclick = () => runCustomExport();
    }

    const wipeChk = host.querySelector('#ie-wipe-chk');
    const wipeBtn = host.querySelector('#ie-wipe-run');
    const wipeProg = host.querySelector('#ie-wipe-progress');
    if (wipeChk && wipeBtn) {
      wipeChk.onchange = (e) => {
        wipeState.confirmed = Boolean(e.target.checked);
        wipeBtn.disabled = !wipeState.confirmed || wipeState.running;
      };
      wipeBtn.onclick = async () => {
        if (!wipeState.confirmed || wipeState.running) return;
        wipeBtn.disabled = true;
        wipeBtn.textContent = 'Clearing...';
        const ok = await executeClearPartiesAndTxns(wipeProg);
        if (ok) renderBackupTab(host);
        else {
          wipeBtn.disabled = !wipeState.confirmed;
          wipeBtn.textContent = 'Clear Parties & Transactions';
        }
      };
    }
  }

  // --- Owner-only entry buttons injected cleanly across Home, Parties & Menu ---
  function updateEntryBadges() {
    const dspBadge = document.getElementById('ie-dsp-mini-status');
    if (dspBadge) {
      const c = countPendingDispatch(false);
      if (state.dispatchLoaded && state.dispatchDocs.length) {
        dspBadge.textContent = c.newCount > 0
          ? `${c.newCount} new from Dispatch • Contacts & Vyapar`
          : `Dispatch synced (${state.dispatchDocs.length}) • Contacts & Vyapar`;
      } else {
        dspBadge.textContent = 'Dispatch Firebase • Phone Contacts • Vyapar CSV';
      }
    }
  }

  let homeSheetUsesHidden = null;

  function closeHomeMoreSheet(sheet) {
    if (window.AppActions && typeof AppActions.closeSheets === 'function') {
      AppActions.closeSheets();
      return;
    }
    if (!sheet) return;
    const closeBtn = sheet.querySelector('[data-close-sheet], .sheet-close, .modal-close, .close-btn');
    if (closeBtn) {
      closeBtn.click();
      return;
    }
    sheet.classList.remove('open', 'active', 'show');
    if (homeSheetUsesHidden) sheet.classList.add('hidden');
  }

  function syncTodayToggleUI(strip) {
    if (!strip) return;
    const isVis = window.AppTodaySummary ? window.AppTodaySummary.isVisible() : (localStorage.getItem('avm_show_today_strip') === '1');
    const sw = strip.querySelector('.ie-switch');
    if (sw) sw.classList.toggle('is-on', isVis);
    const sub = strip.querySelector('.ie-today-sub');
    if (sub) sub.textContent = isVis ? 'Visible on Home screen' : 'Hidden on Home screen';
  }

  function syncDcBarToggleUI(strip) {
    if (!strip) return;
    const isVis = window.AppDcBarToggle ? window.AppDcBarToggle.isVisible() : (localStorage.getItem('avm_show_dc_bar') === '1');
    const sw = strip.querySelector('.ie-switch');
    if (sw) sw.classList.toggle('is-on', isVis);
    const sub = strip.querySelector('.ie-today-sub');
    if (sub) sub.textContent = isVis ? 'Visible on Home screen' : 'Hidden on Home screen';
  }

  function syncReadyIconToggleUI(strip) {
    if (!strip) return;
    const isVis = window.AppUiPrefs ? Boolean(window.AppUiPrefs.get().showReadyIcon) : false;
    const sw = strip.querySelector('.ie-switch');
    if (sw) sw.classList.toggle('is-on', isVis);
    const sub = strip.querySelector('.ie-today-sub');
    if (sub) sub.textContent = isVis ? 'Visible on Home bill cards' : 'Hidden on Home bill cards';
  }

  function injectIntoShowAllSheet() {
    const sheet = document.getElementById('sheet-home-more');
    if (!sheet || sheet.tagName === 'BUTTON' || sheet.closest('#tab-home')) return;

    if (homeSheetUsesHidden === null) {
      homeSheetUsesHidden = sheet.classList.contains('hidden');
    }

    // Remove any old stacked wrapper if present
    const oldWrap = document.getElementById('ie-sheet-extras');
    if (oldWrap) oldWrap.remove();

    // Locate the existing icon grid inside #sheet-home-more and the inner sheet card/panel
    const existingBtn = Array.from(sheet.querySelectorAll('button')).find((b) => {
      if (b.id && b.id.startsWith('ie-')) return false;
      if (b.matches('[data-close-sheet], .sheet-close, .modal-close, .close-btn')) return false;
      const txt = (b.textContent || '').trim();
      if (!txt || txt === '✕' || txt === '×') return false;
      return true;
    });

    const iconGrid = existingBtn
      ? existingBtn.parentElement
      : (sheet.querySelector('.sheet-grid, .ql-grid, .sheet-body, .sheet-list, .sheet-content') || sheet.firstElementChild || sheet);

    // Walk up from iconGrid to find the inner sheet panel (direct child of #sheet-home-more)
    let sheetPanel = iconGrid;
    while (sheetPanel && sheetPanel.parentElement && sheetPanel.parentElement !== sheet) {
      sheetPanel = sheetPanel.parentElement;
    }
    if (!sheetPanel || sheetPanel === sheet) {
      sheetPanel = sheet.firstElementChild || sheet;
    }

    // 1) Add "Sync & Import" as an icon tile inside the exact same icon grid
    if (!document.getElementById('ie-sheet-sync-btn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'ie-sheet-sync-btn';
      btn.className = 'ie-sheet-icon-btn role-hide-staff';
      btn.innerHTML = `
        <div class="ie-sheet-ico-outer">
          <div class="ie-sheet-ico-inner">
            <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </div>
        </div>
        <span class="ie-sheet-ico-lbl">Sync &amp; Import</span>
      `;
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeHomeMoreSheet(sheet);
        openSyncScreen('dispatch');
      };
      iconGrid.appendChild(btn);
    }

    // 2) Add "Today's Billed / Collected" as a sleek full-width ON/OFF toggle strip below the icons
    let strip = document.getElementById('ie-sheet-today-btn');
    if (!strip) {
      strip = document.createElement('div');
      strip.id = 'ie-sheet-today-btn';
      strip.className = 'ie-today-strip role-hide-staff';
      strip.setAttribute('role', 'switch');
      strip.setAttribute('tabindex', '0');
      strip.innerHTML = `
        <div class="ie-today-text">
          <strong>Today's Billed / Collected</strong>
          <small class="ie-today-sub">Hidden on Home screen</small>
        </div>
        <div class="ie-switch" aria-hidden="true"></div>
      `;
      strip.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        let nowVis;
        if (window.AppTodaySummary && typeof window.AppTodaySummary.toggle === 'function') {
          nowVis = window.AppTodaySummary.toggle();
        } else {
          nowVis = localStorage.getItem('avm_show_today_strip') !== '1';
          localStorage.setItem('avm_show_today_strip', nowVis ? '1' : '0');
          const sumEl = document.getElementById('pos-today-summary');
          if (sumEl) sumEl.classList.toggle('is-hidden', !nowVis);
        }
        syncTodayToggleUI(strip);
        toast(nowVis ? "Today's summary ON" : "Today's summary OFF");
      };
      // Place directly inside the sheet panel right after the iconGrid
      if (iconGrid !== sheetPanel && iconGrid.parentElement) {
        iconGrid.after(strip);
      } else {
        sheetPanel.appendChild(strip);
      }
    }
    syncTodayToggleUI(strip);

    // 3) Add "Dryclean Lots Live Tracker" ON/OFF toggle strip right below Today's Billed / Collected
    let dcStrip = document.getElementById('ie-sheet-dc-btn');
    if (!dcStrip) {
      dcStrip = document.createElement('div');
      dcStrip.id = 'ie-sheet-dc-btn';
      dcStrip.className = 'ie-today-strip';
      dcStrip.style.marginTop = '8px';
      dcStrip.setAttribute('role', 'switch');
      dcStrip.setAttribute('tabindex', '0');
      dcStrip.innerHTML = `
        <div class="ie-today-text">
          <strong>Dryclean Lots Live Tracker</strong>
          <small class="ie-today-sub">Hidden on Home screen</small>
        </div>
        <div class="ie-switch" aria-hidden="true"></div>
      `;
      dcStrip.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        let nowVis;
        if (window.AppDcBarToggle && typeof window.AppDcBarToggle.toggle === 'function') {
          nowVis = window.AppDcBarToggle.toggle();
        } else {
          nowVis = localStorage.getItem('avm_show_dc_bar') !== '1';
          localStorage.setItem('avm_show_dc_bar', nowVis ? '1' : '0');
          const dcEl = document.getElementById('dc-home-bar');
          if (dcEl) dcEl.classList.toggle('is-hidden', !nowVis);
        }
        syncDcBarToggleUI(dcStrip);
        toast(nowVis ? 'Dryclean tracker ON' : 'Dryclean tracker OFF');
      };
      if (strip && strip.parentElement) {
        strip.after(dcStrip);
      } else if (iconGrid !== sheetPanel && iconGrid.parentElement) {
        iconGrid.after(dcStrip);
      } else {
        sheetPanel.appendChild(dcStrip);
      }
    }
    syncDcBarToggleUI(dcStrip);

    // 4) Add "Ready / Processing Button" ON/OFF toggle strip right below Dryclean Lots Live Tracker (hidden by default)
    let readyStrip = document.getElementById('ie-sheet-ready-btn');
    if (!readyStrip) {
      readyStrip = document.createElement('div');
      readyStrip.id = 'ie-sheet-ready-btn';
      readyStrip.className = 'ie-today-strip';
      readyStrip.style.marginTop = '8px';
      readyStrip.setAttribute('role', 'switch');
      readyStrip.setAttribute('tabindex', '0');
      readyStrip.innerHTML = `
        <div class="ie-today-text">
          <strong>Ready / Processing Button</strong>
          <small class="ie-today-sub">Hidden on Home bill cards</small>
        </div>
        <div class="ie-switch" aria-hidden="true"></div>
      `;
      readyStrip.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        let nowVis = false;
        if (window.AppUiPrefs) {
          nowVis = !Boolean(window.AppUiPrefs.get().showReadyIcon);
          window.AppUiPrefs.set({ showReadyIcon: nowVis });
        } else {
          nowVis = document.body.classList.contains('ui-hide-ready');
          document.body.classList.toggle('ui-hide-ready', !nowVis);
        }
        syncReadyIconToggleUI(readyStrip);
        toast(nowVis ? 'Ready / Processing icon ON' : 'Ready / Processing icon hidden');
      };
      if (dcStrip && dcStrip.parentElement) {
        dcStrip.after(readyStrip);
      } else if (strip && strip.parentElement) {
        strip.after(readyStrip);
      } else {
        sheetPanel.appendChild(readyStrip);
      }
      if (window.AppUiPrefs && typeof window.AppUiPrefs.onChange === 'function') {
        window.AppUiPrefs.onChange(() => syncReadyIconToggleUI(document.getElementById('ie-sheet-ready-btn')));
      }
    }
    syncReadyIconToggleUI(readyStrip);
  }

  function injectEntryButtons() {
    const oldHome = document.getElementById('ie-home-strip');
    if (oldHome) oldHome.remove();
    const oldParty = document.getElementById('ie-party-strip');
    if (oldParty) oldParty.remove();

    injectIntoShowAllSheet();

    // Compact manual Sync icon at the very top of Home screen (.role-strip)
    const roleStrip = document.querySelector('#tab-home .role-strip');
    if (roleStrip && !document.getElementById('ie-home-sync-btn')) {
      const sBtn = document.createElement('button');
      sBtn.type = 'button';
      sBtn.id = 'ie-home-sync-btn';
      sBtn.className = 'ie-home-sync-btn';
      sBtn.title = 'Sync AVM Contacts';
      sBtn.setAttribute('aria-label', 'Sync AVM Contacts');
      sBtn.innerHTML = `<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>`;
      sBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        runManualHomeSync(sBtn);
      };
      roleStrip.appendChild(sBtn);
    }

    const menuTab = document.getElementById('tab-menu');
    if (menuTab && !document.getElementById('ie-menu-card')) {
      const card = document.createElement('div');
      card.id = 'ie-menu-card';
      card.className = 'ie-menu-card role-hide-staff';
      card.innerHTML = `
        <div>
          <strong style="font-size:14px;color:var(--brand-navy,#062C54);">Sync &amp; Bulk Import / Export</strong>
          <div style="font-size:11.5px;color:#64748b;margin-top:2px;">Phone Contacts • Vyapar CSV • Items • Backups</div>
        </div>
        <span style="font-size:18px;color:var(--brand-teal,#0097A7);font-weight:700;">›</span>
      `;
      menuTab.prepend(card);
      card.onclick = () => openSyncScreen('dispatch');
    }

    updateEntryBadges();
  }

  // Register AppActions (automatically Owner-only guarded by roles.js)
  AppActions.register('open-sync', () => openSyncScreen('dispatch'));
  AppActions.register('import-parties', () => openSyncScreen('contacts'));
  AppActions.register('export-parties', () => exportPartiesCSV());
  AppActions.register('import-txns', () => openSyncScreen('vyapar'));
  AppActions.register('export-txns', () => exportTxnsCSV());
  AppActions.register('import-items', () => openSyncScreen('items'));
  AppActions.register('export-items', () => exportItemsCSV());

  // Observe late mounts of #customers-root / #pos-root
  setTimeout(injectEntryButtons, 250);
  setTimeout(injectEntryButtons, 1000);
  if (window.MutationObserver) {
    const appShell = document.getElementById('app-shell') || document.body;
    let tmr = null;
    const obs = new MutationObserver(() => {
      if (tmr) return;
      tmr = setTimeout(() => {
        tmr = null;
        injectEntryButtons();

      }, 200);
    });
    obs.observe(appShell, { childList: true, subtree: true });
    // Single shared billing_parties collection: no background Dispatch sync needed.
  }

  // Shared billing_parties collection active — dispatch_sync meta listener removed to save reads.

  const onBackupInfoDoc = (doc) => {
    if (!doc.exists) return;
    const d = doc.data() || {};
    if (d.lastBackupAt) {
      try { localStorage.setItem(LAST_BACKUP_KEY, String(d.lastBackupAt)); } catch {}
      if (state.modalOpen && state.activeTab === 'backup') renderActiveTab();
    }
  };
  if (AppDB.metaSync && typeof AppDB.metaSync.onDoc === 'function') {
    AppDB.metaSync.onDoc('backup_info', onBackupInfoDoc);
  } else {
    AppDB.collections.meta.doc('backup_info').onSnapshot(onBackupInfoDoc, () => {});
  }

  // APK-Ready Native Phonebook Sync:
  // Runs ONCE on fresh cold app start (silent if nothing new), or on-demand when tapping the Home Sync icon.
  // Does NOT run on resume / recent-apps switch / back navigation.
  async function syncNativeAvmContacts(manual = false) {
    if (nativeContactsSyncing) return { added: 0, supported: true };
    if (!navigator.onLine) {
      if (manual) toast('Offline — connect to internet first');
      return { added: 0, supported: true };
    }
    if (!state.partiesLoaded) return { added: 0, supported: true };
    if (!manual && nativeAutoSyncedOnce) return { added: 0, supported: true };

    const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Contacts;
    if (!plugin || typeof plugin.getContacts !== 'function') {
      if (!manual) nativeAutoSyncedOnce = true;
      return { added: 0, supported: false };
    }

    if (!manual) nativeAutoSyncedOnce = true;
    nativeContactsSyncing = true;
    try {
      if (typeof plugin.requestPermissions === 'function') {
        const perm = await plugin.requestPermissions();
        if (perm && perm.contacts && perm.contacts !== 'granted') {
          if (manual) toast('Contacts permission denied');
          return { added: 0, supported: true };
        }
      }
      const res = await plugin.getContacts({ projection: { name: true, phones: true } });
      const list = (res && Array.isArray(res.contacts)) ? res.contacts : [];
      const existingPhones = new Set();
      (state.partiesLoaded ? state.latestParties : window.AppParties || []).forEach(p => {
        const pk = normPhoneKey(p && p.phone);
        if (pk) existingPhones.add(pk);
      });
      const candidates = [];
      list.forEach(ct => {
        const rawName = (ct.name && (ct.name.display || ct.name.given)) || '';
        if (!hasAvmPrefix(rawName)) return;
        const cleanName = stripAvmPrefix(rawName);
        const phonesArr = Array.isArray(ct.phones) ? ct.phones : [];
        const validPhones = phonesArr.map(x => cleanPhoneDisplay(x && x.number)).filter(Boolean);
        if (!validPhones.length) return;
        // Skip if ANY phone on this contact already exists on an imported/clubbed party
        if (validPhones.some(ph => existingPhones.has(normPhoneKey(ph)))) return;
        const ph = validPhones[0];
        if (cleanName && ph) {
          candidates.push({ name: cleanName, phone: ph, address: '', notes: '', openingBalance: 0 });
          existingPhones.add(normPhoneKey(ph));
        }
      });
      if (candidates.length) {
        const added = await bulkAddParties(candidates, 'PHONE_AVM', null, { silent: true, skipExistingPhone: true, requirePhone: true });
        return { added, supported: true };
      }
      return { added: 0, supported: true };
    } catch {
      return { added: 0, supported: true };
    } finally {
      nativeContactsSyncing = false;
    }
  }

  async function runManualHomeSync(btnEl) {
    if (!navigator.onLine) {
      toast('Offline — connect to internet first');
      return;
    }
    if (btnEl && btnEl.classList.contains('is-spinning')) return;
    if (btnEl) btnEl.classList.add('is-spinning');
    try {
      // Checks phonebook AVM contacts against local AppParties memory (0 Firestore reads).
      // Only truly NEW contacts are written to billing_parties.
      const nativeRes = await syncNativeAvmContacts(true);
      if (!nativeRes.added) {
        toast('Contacts up to date');
      }
    } finally {
      if (btnEl) btnEl.classList.remove('is-spinning');
    }
  }

  const onPartiesUpdate = (list) => {
    state.latestParties = Array.isArray(list) ? list.slice() : [];
    state.partiesLoaded = true;
    injectEntryButtons();
    if (!nativeAutoSyncedOnce) {
      syncNativeAvmContacts(false);
    }
  };
  if (AppDB.partiesSync && typeof AppDB.partiesSync.onChange === 'function') {
    AppDB.partiesSync.onChange(onPartiesUpdate);
  } else {
    AppDB.collections.parties.onSnapshot((snap) => {
      onPartiesUpdate(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => {});
  }
})();
