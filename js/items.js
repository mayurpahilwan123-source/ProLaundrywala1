(function () {
  if (window.__itemsModuleLoaded) return;
  window.__itemsModuleLoaded = true;

  window.AppItems = window.AppItems || [];
  let activeCategory = 'ALL';

  const CAT_CACHE_KEY = 'avm_item_categories_v1';
  const DEFAULT_CATS = ['IRON ONLY', 'DRYCLEAN', 'WASH & IRON', 'WASH & FOLD', 'STEAM PRESS', 'OTHER'];

  const CAT_PALETTE = [
    { bg: '#E0F7FA', border: '#4DD0E1', text: '#006064', dot: '#0097A7' },
    { bg: '#E0F2FE', border: '#7DD3FC', text: '#0369A1', dot: '#0284C7' },
    { bg: '#FFF7ED', border: '#FDBA74', text: '#C2410C', dot: '#FF5714' },
    { bg: '#ECFDF5', border: '#6EE7B7', text: '#047857', dot: '#10B981' },
    { bg: '#F3E8FF', border: '#D8B4FE', text: '#6B21A8', dot: '#9333EA' },
    { bg: '#FEF3C7', border: '#FCD34D', text: '#B45309', dot: '#D97706' },
    { bg: '#FFE4E6', border: '#FDA4AF', text: '#BE123C', dot: '#E11D48' },
    { bg: '#E0E7FF', border: '#A5B4FC', text: '#3730A3', dot: '#4F46E5' }
  ];

  function caps(str) {
    return String(str == null ? '' : str).toUpperCase();
  }

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  window.getCategoryStyle = function (catName) {
    const c = caps(catName || 'OTHER').trim();
    if (c === 'IRON ONLY') return CAT_PALETTE[1];
    if (c === 'DRYCLEAN') return CAT_PALETTE[0];
    if (c === 'WASH & IRON') return CAT_PALETTE[3];
    if (c === 'WASH & FOLD') return CAT_PALETTE[4];
    if (c === 'STEAM PRESS') return CAT_PALETTE[2];
    if (c === 'OTHER') return { bg: '#F1F5F9', border: '#CBD5E1', text: '#475569', dot: '#64748B' };
    let h = 0;
    for (let i = 0; i < c.length; i++) h = ((h * 31) + c.charCodeAt(i)) >>> 0;
    return CAT_PALETTE[h % CAT_PALETTE.length];
  };

  function loadCachedCategories() {
    try {
      const raw = JSON.parse(localStorage.getItem(CAT_CACHE_KEY) || 'null');
      if (raw && Array.isArray(raw.list) && raw.list.length) {
        return {
          list: Array.from(new Set(raw.list.map(x => caps(x).trim()).filter(Boolean))),
          defaultCat: caps(raw.defaultCat || 'IRON ONLY').trim()
        };
      }
    } catch {}
    return { list: DEFAULT_CATS.slice(), defaultCat: 'IRON ONLY' };
  }

  const initCats = loadCachedCategories();
  window.AppCategories = {
    list: initCats.list,
    defaultCat: initCats.defaultCat,
    getAll: function () {
      const set = new Set(this.list.map(x => caps(x).trim()).filter(Boolean));
      (window.AppItems || []).forEach(it => {
        const c = caps(it.category || '').trim();
        if (c) set.add(c);
      });
      return Array.from(set);
    },
    getDefaultForPos: function () {
      const def = caps(this.defaultCat || '').trim();
      if (def === 'ALL') return 'ALL';
      const all = this.getAll();
      if (def && all.includes(def)) return def;
      if (all.includes('IRON ONLY')) return 'IRON ONLY';
      return 'ALL';
    },
    save: async function (newList, newDefault) {
      const cleaned = Array.from(new Set((newList || []).map(x => caps(x).trim()).filter(Boolean)));
      if (!cleaned.length) cleaned.push('OTHER');
      const def = caps(newDefault || this.defaultCat || 'IRON ONLY').trim();
      const finalDef = (def === 'ALL' || cleaned.includes(def)) ? def : cleaned[0];
      this.list = cleaned;
      this.defaultCat = finalDef;
      try {
        localStorage.setItem(CAT_CACHE_KEY, JSON.stringify({ list: cleaned, defaultCat: finalDef }));
      } catch {}
      if (window.AppDB && AppDB.collections && AppDB.collections.meta && navigator.onLine) {
        await AppDB.collections.meta.doc('item_categories').set(
          { list: cleaned, defaultCat: finalDef, updatedAt: AppDB.serverTimestamp() },
          { merge: true }
        );
      }
      return { list: cleaned, defaultCat: finalDef };
    }
  };

  if (!window.bindAutoCaps) {
    window.bindAutoCaps = function (container) {
      const root = container || document;
      root.querySelectorAll('input[data-caps="1"], textarea[data-caps="1"]').forEach((el) => {
        if (el.dataset.capsBound === '1') return;
        el.dataset.capsBound = '1';
        el.setAttribute('autocapitalize', 'characters');
        el.style.textTransform = 'uppercase';
        let composing = false;
        const applyCaps = () => {
          const val = el.value;
          const up = val.toUpperCase();
          if (val === up) return;
          const start = el.selectionStart;
          const end = el.selectionEnd;
          el.value = up;
          try {
            if (typeof start === 'number' && typeof end === 'number') {
              el.setSelectionRange(start, end);
            }
          } catch {}
        };
        el.addEventListener('compositionstart', () => { composing = true; });
        el.addEventListener('compositionend', () => { composing = false; applyCaps(); });
        el.addEventListener('input', (e) => { if (!composing && !e.isComposing) applyCaps(); });
        el.addEventListener('blur', applyCaps);
      });
    };
  }

  if (!document.getElementById('items-module-css')) {
    const s = document.createElement('style');
    s.id = 'items-module-css';
    s.textContent = `
      input[data-caps="1"], textarea[data-caps="1"] { text-transform: uppercase; }
      .item-card { cursor: pointer; }
      .item-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
      .item-name { font-size: 14.5px; font-weight: 600; color: #1e293b; text-transform: uppercase; display: flex; align-items: center; gap: 5px; }
      .item-pin-star { color: #F59E0B; font-size: 14px; line-height: 1; }
      .cat-pill { font-size: 10px; font-weight: 600; padding: 3px 9px; border-radius: 999px; white-space: nowrap; border: 1px solid #E2E8F0 !important; background: #F4F7FA !important; color: #334155 !important; }
      #item-form .field { margin-bottom: 14px; }
      #item-form .field label { display: block; font-size: 12px; font-weight: 600; color: #475569; margin-bottom: 6px; }
      #item-form .field input[type="text"],
      #item-form .field input[type="number"] {
        width: 100%; height: 44px; padding: 0 13px; border-radius: 11px;
        border: 1.5px solid #DCE5EE; background: #FFFFFF;
        font-family: inherit; font-size: 14px; font-weight: 500;
        color: #0D2B4E; box-sizing: border-box;
      }
      #item-form .field input[type="text"]:focus,
      #item-form .field input[type="number"]:focus {
        border-color: #0D2B4E !important;
        box-shadow: 0 0 0 3px rgba(13, 43, 78, 0.08) !important;
        outline: none !important;
      }
      .item-meta { display: flex; gap: 28px; }
      .item-meta small { display: block; font-size: 11px; color: #64748b; }
      .item-meta strong { font-size: 14.5px; font-weight: 600; color: #0f172a; }
      .mod-header { position: sticky; top: 0; background: #fff; display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-bottom: 1px solid #e2e8f0; z-index: 5; }
      .mod-back { background: none; border: none; font-size: 20px; cursor: pointer; color: #1e293b; padding: 2px 6px; }
      .mod-title { font-size: 16px; font-weight: 600; }
      .mod-body { padding: 16px; }
      .mod-actions { display: flex; gap: 10px; margin-top: 18px; }
      .btn-danger { flex: 1; height: 46px; border: 1.5px solid #e6163c; background: #fff; color: #e6163c; border-radius: 10px; font-family: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
      .btn-primary { flex: 2; height: 46px; border: none; background: #0d9488; color: #fff; border-radius: 10px; font-family: inherit; font-size: 14.5px; font-weight: 600; cursor: pointer; }
      .filter-bar { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 10px; margin-bottom: 4px; }
      .f-chip { border: 1px solid #cbd5e1; background: #fff; color: #475569; border-radius: 999px; padding: 5px 12px; font-family: inherit; font-size: 11.5px; font-weight: 500; white-space: nowrap; cursor: pointer; }
      .f-chip.active { background: #0284c7; border-color: #0284c7; color: #fff; }
      .items-top-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        margin-bottom: 10px; flex-wrap: wrap;
      }
      .items-top-actions { display: flex; gap: 6px; align-items: center; }
      .items-count-pill {
        font-size: 12px; font-weight: 700; color: var(--brand-navy, #062C54);
        background: #ffffff; border: 1px solid var(--brand-border, #DCECEF);
        border-radius: 999px; padding: 5px 12px;
      }
      .items-import-btn {
        height: 34px; padding: 0 11px; border-radius: 10px;
        border: 1px solid var(--brand-teal, #0097A7);
        background: var(--brand-teal-light, #E0F7FA);
        color: var(--brand-navy, #062C54);
        font-family: inherit; font-size: 11.5px; font-weight: 700;
        cursor: pointer; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
      }
      .items-import-btn.cat-btn {
        border-color: #FDBA74; background: #FFF7ED; color: #C2410C;
      }
      .items-import-btn:active { transform: scale(0.95); }

      /* Minimal Premium Category Pill Picker */
      .cat-picker-grid {
        display: flex; flex-wrap: wrap; gap: 7px; margin-top: 6px;
      }
      .cat-pick-pill {
        display: inline-flex; align-items: center; gap: 6px;
        padding: 8px 13px; border-radius: 999px;
        font-family: inherit; font-size: 12px; font-weight: 600;
        cursor: pointer;
        border: 1px solid #DCE5EE;
        background: #FFFFFF;
        color: #0D2B4E;
      }
      .cat-pick-pill:active { transform: scale(0.96); }
      .cat-pick-pill.selected {
        background: #0D2B4E;
        border-color: #0D2B4E;
        color: #FFFFFF;
        box-shadow: 0 3px 10px rgba(13, 43, 78, 0.16);
      }
      .cat-pick-dot {
        width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0;
        background: #94A3B8;
      }
      .cat-pick-pill.selected .cat-pick-dot { background: #FFFFFF; }
      .cat-pick-new {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 8px 13px; border-radius: 999px;
        border: 1px dashed #94A3B8;
        background: #F8FAFC; color: #0D2B4E;
        font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
      }

      /* Pin-to-top toggle row in Item Form (Clean Minimal) */
      .it-pin-row {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 12px 13px; border-radius: 12px;
        background: #FFFFFF; border: 1px solid #E2E8F0;
        margin-top: 12px; cursor: pointer; user-select: none;
      }
      .it-pin-row strong { display: block; font-size: 13px; color: #0D2B4E; }
      .it-pin-row small { display: block; font-size: 11px; color: #64748B; margin-top: 1px; }

      /* Manage Categories Modal */
      .cm-bg {
        position: fixed; inset: 0; background: rgba(6,44,84,0.52);
        display: flex; align-items: center; justify-content: center;
        z-index: 10030; padding: 14px;
      }
      .cm-card {
        width: 100%; max-width: 400px; max-height: 88vh;
        background: #fff; border-radius: 20px; overflow: hidden;
        display: flex; flex-direction: column;
        box-shadow: 0 22px 48px rgba(6,44,84,0.28);
      }
      .cm-head {
        display: flex; justify-content: space-between; align-items: center;
        padding: 14px 16px; border-bottom: 1px solid var(--brand-border, #DCECEF);
      }
      .cm-head h4 { margin: 0; font-size: 15.5px; color: var(--brand-navy, #062C54); font-weight: 700; }
      .cm-body { padding: 14px 16px; overflow-y: auto; flex: 1; }
      .cm-add-row { display: flex; gap: 8px; margin-bottom: 12px; }
      .cm-input {
        flex: 1; height: 42px; padding: 0 12px; border-radius: 10px;
        border: 1.5px solid var(--brand-border, #DCECEF); background: #fff;
        font-family: inherit; font-size: 13px; color: var(--brand-navy, #062C54);
        box-sizing: border-box;
      }
      .cm-add-btn {
        height: 42px; padding: 0 14px; border: none; border-radius: 10px;
        background: linear-gradient(135deg, var(--brand-orange, #FF5714) 0%, #E04306 100%);
        color: #fff; font-family: inherit; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .cm-row {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 11px; border-radius: 12px; margin-bottom: 8px;
        border: 1px solid #E2EEF1; background: #F9FCFD;
      }
      .cm-row.is-def {
        background: #FFFBEB; border-color: #FCD34D;
      }
      .cm-row-left { min-width: 0; flex: 1; }
      .cm-row-name {
        display: flex; align-items: center; gap: 7px;
        font-size: 13px; font-weight: 700; color: var(--brand-navy, #062C54);
      }
      .cm-row-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
      .cm-acts { display: flex; gap: 5px; flex-shrink: 0; }
      .cm-mini {
        height: 28px; padding: 0 8px; border-radius: 7px;
        border: 1px solid #CBD5E1; background: #fff; color: var(--brand-navy, #062C54);
        font-family: inherit; font-size: 11px; font-weight: 700; cursor: pointer;
      }
      .cm-mini.star { border-color: #FCD34D; background: #FEF3C7; color: #B45309; }
      .cm-mini.star.on { background: #F59E0B; border-color: #F59E0B; color: #fff; }
      .cm-mini.del { border-color: #FECACA; background: #FEF2F2; color: #DC2626; }
      .items-import-btn.club-btn {
        border-color: #0D2B4E; background: #FFFFFF; color: #0D2B4E;
      }

      /* Club / Merge Items Modal */
      .icm-bg {
        position: fixed; inset: 0; background: rgba(6,44,84,0.52);
        display: flex; align-items: center; justify-content: center;
        z-index: 10040; padding: 14px;
      }
      .icm-modal {
        width: 100%; max-width: 395px; max-height: 90vh;
        display: flex; flex-direction: column; background: #fff;
        border-radius: 18px; overflow: hidden;
        box-shadow: 0 20px 44px rgba(6,44,84,0.26);
      }
      .icm-head {
        padding: 15px 16px 12px; border-bottom: 1px solid var(--brand-border, #DCECEF);
        display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;
      }
      .icm-head h4 { margin: 0; font-size: 15.5px; color: var(--brand-navy, #062C54); font-weight: 700; }
      .icm-sub { font-size: 11.5px; color: #475569; font-weight: 600; margin-top: 3px; }
      .icm-x { border: none; background: none; font-size: 19px; color: #64748b; cursor: pointer; padding: 0 2px; line-height: 1; }
      .icm-scroll { padding: 14px 16px; overflow-y: auto; flex: 1; }
      .icm-foot { padding: 11px 16px 14px; border-top: 1px solid var(--brand-border, #DCECEF); background: #fff; }
      .icm-inp {
        width: 100%; height: 40px; padding: 0 12px; border-radius: 10px;
        border: 1.5px solid #cbd5e1; font-family: inherit; font-size: 13.5px;
        box-sizing: border-box; color: var(--brand-navy, #062C54); background: #fff;
      }
      .icm-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 10px; }
      .icm-tab {
        height: 35px; border-radius: 9px; border: 1.5px solid #DCECEF;
        background: #F8FCFD; color: #0D2B4E; font-family: inherit;
        font-size: 12px; font-weight: 700; cursor: pointer;
      }
      .icm-tab.active { background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF; }
      .icm-flt-bar {
        display: flex; gap: 5px; overflow-x: auto; padding-bottom: 4px; margin-bottom: 7px;
        scrollbar-width: none; -ms-overflow-style: none;
      }
      .icm-flt-bar::-webkit-scrollbar { display: none; }
      .icm-flt-chip {
        border: 1px solid #CBD5E1; background: #F8FAFC; color: #334155;
        border-radius: 999px; padding: 4px 10px; font-family: inherit;
        font-size: 10.5px; font-weight: 700; white-space: nowrap; cursor: pointer; flex-shrink: 0;
      }
      .icm-flt-chip.active { background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF; }
      .icm-qbar {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 7px 9px; margin-bottom: 9px; border-radius: 10px;
        background: #F1F7F9; border: 1px solid #DCECEF; flex-wrap: wrap;
      }
      .icm-qbar-btns { display: flex; gap: 5px; flex-wrap: wrap; }
      .icm-qbtn {
        border: 1px solid #99E1EC; background: #FFFFFF; color: #0D2B4E;
        border-radius: 7px; padding: 4px 8px; font-family: inherit;
        font-size: 10.5px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .icm-qbtn:active { transform: scale(0.96); background: #E0F7FA; }
      .icm-card {
        border: 1.5px solid #DCECEF; border-radius: 12px; padding: 10px 11px;
        margin-bottom: 9px; background: #FFFFFF; transition: border-color 0.14s ease, background 0.14s ease;
      }
      .icm-card.is-bulk-on { border-color: #0088A3; background: #F7FCFD; }
      .icm-card.is-warn { border-color: #FDBA74; }
      .icm-card.is-warn.is-bulk-on { border-color: #EA580C; background: #FFFBF5; }
      .icm-card-head {
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
        margin-bottom: 7px; cursor: pointer;
      }
      .icm-card-head-l { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
      .icm-card-head input[type="checkbox"] {
        width: 17px; height: 17px; accent-color: #0088A3; flex-shrink: 0; pointer-events: none;
      }
      .icm-badge {
        font-size: 9.5px; font-weight: 700; padding: 2px 8px; border-radius: 999px;
        letter-spacing: 0.03em; white-space: nowrap;
      }
      .icm-badge.exact { background: #E0F2FE; color: #0369A1; }
      .icm-badge.code { background: #DCFCE7; color: #15803D; }
      .icm-badge.typo { background: #FEF3C7; color: #B45309; }
      .icm-badge.warn { background: #FFE4E6; color: #BE123C; border: 1px solid #FDA4AF; }
      .icm-row {
        display: flex; justify-content: space-between; align-items: center; gap: 8px;
        padding: 6px 4px; border-top: 1px dashed #E6EEF5; font-size: 12px;
        cursor: pointer; border-radius: 7px;
      }
      .icm-row.is-off { opacity: 0.45; }
      .icm-row input[type="checkbox"] {
        width: 16px; height: 16px; accent-color: #0D2B4E; flex-shrink: 0; pointer-events: none;
      }
      .icm-acts { display: grid; grid-template-columns: 0.85fr 0.85fr 1.35fr; gap: 6px; margin-top: 8px; }
      .icm-btn {
        height: 33px; border-radius: 9px; border: 1px solid #CBD5E1;
        background: #F8FAFC; color: #475569; font-family: inherit;
        font-size: 11px; font-weight: 700; cursor: pointer; white-space: nowrap; padding: 0 6px;
      }
      .icm-btn.fast { background: #16A34A; border-color: #16A34A; color: #FFFFFF; }
      .icm-btn:active { transform: scale(0.97); }
      .icm-pick-row {
        display: flex; align-items: center; gap: 10px; padding: 9px 10px;
        border: 1px solid #E6EEF5; border-radius: 11px; margin-bottom: 7px;
        background: #FFFFFF; cursor: pointer;
      }
      .icm-pick-row.selected { border-color: #0088A3; background: #F0FAFB; }
      .icm-pick-row input[type="checkbox"] { width: 18px; height: 18px; accent-color: #0D2B4E; flex-shrink: 0; pointer-events: none; }
      .icm-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 7px; }
      .icm-chip {
        border: 1px solid #CBD5E1; background: #F8FAFC; color: #0D2B4E;
        border-radius: 999px; padding: 4px 10px; font-family: inherit;
        font-size: 11px; font-weight: 600; cursor: pointer;
      }
      .icm-chip.active { background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF; }
      .icm-summary {
        background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 11px;
        padding: 9px 11px; font-size: 11.5px; color: #92400E; line-height: 1.45; margin-top: 8px;
      }
      .icm-prog { font-size: 11.5px; font-weight: 700; color: #0088A3; text-align: center; margin-bottom: 6px; }
      .icm-field { margin-bottom: 12px; }
      .icm-field label { display: block; font-size: 12px; font-weight: 600; color: #475569; margin-bottom: 5px; }
    `;
    document.head.appendChild(s);
  }

  function ensureItemsTopBar(container) {
    let bar = document.getElementById('items-top-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'items-top-bar';
      bar.className = 'items-top-bar';
      bar.innerHTML = `
        <span class="items-count-pill" id="items-count-pill">0 Items</span>
        <div class="items-top-actions owner-only">
          <button type="button" class="items-import-btn club-btn" id="items-club-btn">⇄ Club</button>
          <button type="button" class="items-import-btn cat-btn" id="items-cats-btn">⚙ Categories</button>
          <button type="button" class="items-import-btn" id="items-import-btn">↑ Import CSV</button>
        </div>
      `;
      container.before(bar);
      bar.querySelector('#items-club-btn').onclick = () => openClubItemsModal();
      bar.querySelector('#items-cats-btn').onclick = () => openManageCategoriesModal();
      bar.querySelector('#items-import-btn').onclick = () => {
        if (window.AppActions) AppActions.trigger('import-items');
      };
    }
    const pill = document.getElementById('items-count-pill');
    if (pill) pill.textContent = `${window.AppItems.length} ${window.AppItems.length === 1 ? 'Item' : 'Items'}`;
  }

  function renderItems() {
    const container = document.getElementById('items-list');
    if (!container) return;
    ensureItemsTopBar(container);

    const q = (document.getElementById('item-search')?.value || '').trim().toLowerCase();
    const filtered = window.AppItems.filter(it => {
      const catMatch = activeCategory === 'ALL' || caps(it.category) === activeCategory;
      const textMatch = !q ||
        (it.name || '').toLowerCase().includes(q) ||
        (it.code || '').toLowerCase().includes(q) ||
        (it.category || '').toLowerCase().includes(q);
      return catMatch && textMatch;
    });

    if (!filtered.length) {
      container.innerHTML = `
        <div class="empty-state">
          <p>${window.AppItems.length ? 'No matching items' : 'No items added yet'}</p>
          <small>${window.AppItems.length ? 'Try another search or filter' : 'Tap "Add New Item" to build your rate list'}</small>
        </div>`;
      return;
    }

    container.innerHTML = filtered.map(it => {
      const catLabel = caps(it.category || '');
      const cs = window.getCategoryStyle(catLabel);
      return `
        <article class="card item-card" data-action="edit-item" data-id="${esc(it.id)}">
          <div class="item-top">
            <h3 class="item-name">${it.pinned ? '<span class="item-pin-star" title="Pinned on top">★</span>' : ''}${esc(caps(it.name))}</h3>
            ${catLabel ? `<span class="cat-pill" style="background:${cs.bg};color:${cs.text};border-color:${cs.border};">${esc(catLabel)}</span>` : ''}
          </div>
          <div class="item-meta">
            <div><small>Sale Price</small><strong>₹ ${Number(it.price || 0)}</strong></div>
            ${it.code ? `<div><small>Code</small><strong>${esc(caps(it.code))}</strong></div>` : ''}
          </div>
        </article>`;
    }).join('');
  }

  const ITEM_CLUB_IGNORED_KEY = 'avm_item_club_ignored_v1';

  function loadIgnoredItemClubKeys() {
    try {
      const arr = JSON.parse(localStorage.getItem(ITEM_CLUB_IGNORED_KEY) || '[]');
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }
  function saveIgnoredItemClubKeys(set) {
    try { localStorage.setItem(ITEM_CLUB_IGNORED_KEY, JSON.stringify(Array.from(set).slice(-300))); } catch {}
  }
  function itemGroupKey(ids) {
    return ids.slice().sort().join('|');
  }
  function normItemNameClean(name) {
    return caps(name || '')
      .replace(/[^A-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function itemLevenshteinBounded(a, b, maxDist) {
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > maxDist) return maxDist + 1;
    if (a === b) return 0;
    let prev = new Array(lb + 1);
    let curr = new Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
      curr[0] = i;
      let rowMin = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= lb; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        curr[j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      const tmp = prev; prev = curr; curr = tmp;
    }
    return prev[lb];
  }
  function round2Item(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function checkItemPairSimilarity(a, b) {
    if (a.code && b.code && a.code === b.code) {
      return { match: true, reason: 'SAME CODE', cls: 'code', priority: 3 };
    }
    if (!a.clean || !b.clean) return { match: false };
    if (a.compact === b.compact) {
      return { match: true, reason: 'EXACT NAME', cls: 'exact', priority: 2 };
    }
    // Never treat numbered distinct variants (e.g. "BLANKET 1" vs "BLANKET 2") as typos
    const aNoNum = a.compact.replace(/\d+$/, '');
    const bNoNum = b.compact.replace(/\d+$/, '');
    if (aNoNum === bNoNum && a.compact !== b.compact) return { match: false };

    const maxLen = Math.max(a.compact.length, b.compact.length);
    if (maxLen < 4) return { match: false };
    const allowedDist = maxLen >= 8 ? 2 : 1;
    const dist = itemLevenshteinBounded(a.compact, b.compact, allowedDist);
    const sim = 1 - (dist / maxLen);
    if (dist <= allowedDist && sim >= 0.80) {
      return { match: true, reason: 'TYPO / SIMILAR', cls: 'typo', priority: 1 };
    }
    return { match: false };
  }

  function findSimilarItemGroups(allItems, ignoredKeys) {
    const n = allItems.length;
    if (n < 2) return [];

    const meta = allItems.map((it, idx) => {
      const clean = normItemNameClean(it.name);
      const compact = clean.replace(/\s+/g, '');
      const words = clean ? clean.split(' ') : [];
      return {
        idx,
        item: it,
        code: caps(it.code || '').trim(),
        cat: caps(it.category || 'OTHER').trim(),
        price: round2Item(it.price || 0),
        clean,
        compact,
        words
      };
    });

    const buckets = new Map();
    const addBucket = (k, idx) => {
      if (!k) return;
      let arr = buckets.get(k);
      if (!arr) { arr = []; buckets.set(k, arr); }
      arr.push(idx);
    };
    meta.forEach((m, i) => {
      if (m.code) addBucket('C:' + m.code, i);
      if (m.compact) {
        addBucket('N:' + m.compact, i);
        if (m.words[0] && m.words[0].length >= 3) addBucket('W3:' + m.words[0].slice(0, 3), i);
        if (m.compact.length >= 4) addBucket('S3:' + m.compact.slice(-3), i);
      }
    });

    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (x) => {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    };
    const union = (x, y) => {
      const rx = find(x), ry = find(y);
      if (rx !== ry) parent[rx] = ry;
    };

    const checkedPairs = new Set();
    const rootReason = new Map();

    buckets.forEach((idxs, bKey) => {
      const maxB = (bKey.startsWith('C:') || bKey.startsWith('N:')) ? 400 : 180;
      if (idxs.length < 2 || idxs.length > maxB) return;
      for (let a = 0; a < idxs.length; a++) {
        for (let b = a + 1; b < idxs.length; b++) {
          const i = idxs[a], j = idxs[b];
          const pk = i < j ? (i * n + j) : (j * n + i);
          if (checkedPairs.has(pk)) continue;
          checkedPairs.add(pk);
          const res = checkItemPairSimilarity(meta[i], meta[j]);
          if (res.match) {
            const ri = find(i), rj = find(j);
            const prevI = rootReason.get(ri);
            const prevJ = rootReason.get(rj);
            union(i, j);
            const nr = find(i);
            let best = res;
            if (prevI && prevI.priority > best.priority) best = prevI;
            if (prevJ && prevJ.priority > best.priority) best = prevJ;
            rootReason.set(nr, best);
          }
        }
      }
    });

    const groupsMap = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      let g = groupsMap.get(r);
      if (!g) { g = []; groupsMap.set(r, g); }
      g.push(meta[i].item);
    }

    const groups = [];
    groupsMap.forEach((members, root) => {
      if (members.length < 2) return;
      const gKey = itemGroupKey(members.map(it => it.id));
      if (ignoredKeys && ignoredKeys.has(gKey)) return;
      const info = rootReason.get(root) || { reason: 'TYPO / SIMILAR', cls: 'typo', priority: 1 };
      const distinctPrices = new Set(members.map(it => round2Item(it.price || 0)));
      const distinctCats = new Set(members.map(it => caps(it.category || 'OTHER').trim()));
      const hasDiffPrice = distinctPrices.size > 1;
      const hasDiffCat = distinctCats.size > 1;
      const isSafe = !hasDiffPrice && !hasDiffCat && (info.cls === 'exact' || info.cls === 'code');
      groups.push({
        key: gKey,
        members,
        reason: info.reason,
        cls: info.cls,
        priority: info.priority,
        hasDiffPrice,
        hasDiffCat,
        isSafe
      });
    });

    groups.sort((a, b) =>
      (b.isSafe ? 1 : 0) - (a.isSafe ? 1 : 0) ||
      b.priority - a.priority ||
      b.members.length - a.members.length ||
      (a.members[0].name || '').localeCompare(b.members[0].name || '')
    );
    return groups;
  }

  function pickPrimaryItem(members) {
    return members.slice().sort((a, b) => {
      const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      const codeDiff = (caps(b.code || '').trim() ? 1 : 0) - (caps(a.code || '').trim() ? 1 : 0);
      if (codeDiff !== 0) return codeDiff;
      const priceDiff = (Number(b.price || 0) > 0 ? 1 : 0) - (Number(a.price || 0) > 0 ? 1 : 0);
      if (priceDiff !== 0) return priceDiff;
      return String(b.name || '').trim().length - String(a.name || '').trim().length;
    })[0];
  }

  function computeMergedItemFields(members, override = null) {
    const primary = pickPrimaryItem(members);
    const dups = members.filter(it => it.id !== primary.id);

    if (override) {
      return {
        primary,
        dups,
        name: caps(override.name || primary.name || '').trim(),
        price: Math.max(0, round2Item(override.price != null ? override.price : primary.price)),
        category: caps(override.category || primary.category || 'OTHER').trim(),
        code: caps(override.code != null ? override.code : (primary.code || '')).trim(),
        pinned: Boolean(override.pinned)
      };
    }

    const sortedNames = members
      .map(it => caps(it.name || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const mName = sortedNames[0] || caps(primary.name || '').trim();
    const nonZeroPrice = members.map(it => round2Item(it.price || 0)).find(p => p > 0);
    const mPrice = round2Item(primary.price || 0) > 0 ? round2Item(primary.price || 0) : (nonZeroPrice || 0);
    const mCat = caps(primary.category || members.map(it => it.category).find(Boolean) || 'OTHER').trim();
    const mCode = caps(primary.code || members.map(it => it.code).find(Boolean) || '').trim();
    const mPinned = members.some(it => Boolean(it.pinned));

    return { primary, dups, name: mName, price: mPrice, category: mCat, code: mCode, pinned: mPinned };
  }

  async function executeMergeItemGroups(groupSpecs, onProgress) {
    if (!AppDB.requireOnline()) return null;
    const specs = (groupSpecs || []).filter(s => s && Array.isArray(s.members) && s.members.length >= 2);
    if (!specs.length) return { groupsMerged: 0, itemsRemoved: 0 };

    const ops = [];
    const dupIdsToDelete = [];
    const updatedPrimaryItems = [];

    specs.forEach(spec => {
      const m = computeMergedItemFields(spec.members, spec.override || null);
      if (!m.name) return;
      const iData = {
        name: m.name,
        price: m.price,
        category: m.category,
        code: m.code,
        pinned: m.pinned,
        updatedAt: AppDB.serverTimestamp()
      };
      ops.push({ ref: AppDB.collections.items.doc(m.primary.id), data: iData });
      updatedPrimaryItems.push({
        ...m.primary,
        name: m.name,
        price: m.price,
        category: m.category,
        code: m.code,
        pinned: m.pinned
      });
      m.dups.forEach(d => dupIdsToDelete.push(d.id));
    });

    // Commit updates using merge:true (never fails on stale cached docs)
    let updDone = 0;
    for (let i = 0; i < ops.length; i += 350) {
      const chunk = ops.slice(i, i + 350);
      const batch = AppDB.db.batch();
      chunk.forEach(op => batch.set(op.ref, op.data, { merge: true }));
      await batch.commit();
      updDone += chunk.length;
      if (typeof onProgress === 'function') onProgress(`Updating ${updDone} / ${ops.length} items...`);
    }

    // Delete merged duplicate items in clean batches
    if (dupIdsToDelete.length) {
      let delDone = 0;
      for (let i = 0; i < dupIdsToDelete.length; i += 350) {
        const chunk = dupIdsToDelete.slice(i, i + 350);
        const batch = AppDB.db.batch();
        chunk.forEach(did => batch.delete(AppDB.collections.items.doc(did)));
        await batch.commit();
        delDone += chunk.length;
        if (typeof onProgress === 'function') onProgress(`Removing ${delDone} / ${dupIdsToDelete.length} duplicates...`);
      }
      // Single sync_deletes log update so other phones clear deleted items from IndexedDB too
      try {
        const sdRef = AppDB.collections.meta.doc('sync_deletes');
        const sdDoc = await sdRef.get();
        const prevLog = (sdDoc.exists && Array.isArray(sdDoc.data().log)) ? sdDoc.data().log : [];
        const nowMs = Date.now();
        const delSet = new Set(dupIdsToDelete);
        const mergedLog = prevLog.filter(x => x && !(x.c === 'items' && delSet.has(x.id)));
        dupIdsToDelete.forEach(did => mergedLog.push({ c: 'items', id: did, at: nowMs }));
        sdRef.set({ log: mergedLog.slice(-160), updatedAt: AppDB.serverTimestamp() }, { merge: true }).catch(() => {});
      } catch {}
    }

    // Update local cache immediately
    const dupIdSet = new Set(dupIdsToDelete);
    if (AppDB.itemsSync) {
      dupIdsToDelete.forEach(did => AppDB.itemsSync.removeLocal(did));
      updatedPrimaryItems.forEach(it => AppDB.itemsSync.upsertLocal(it));
    } else {
      const updById = new Map(updatedPrimaryItems.map(it => [it.id, it]));
      window.AppItems = (window.AppItems || [])
        .filter(it => !dupIdSet.has(it.id))
        .map(it => updById.get(it.id) || it);
    }

    renderItems();
    return { groupsMerged: specs.length, itemsRemoved: dupIdsToDelete.length };
  }

  function openClubItemsModal() {
    const canManage = window.AppRoles
      ? AppRoles.can('manageItems')
      : (window.AppUser && window.AppUser.role === 'Owner');
    if (!canManage) {
      showToast('Permission denied');
      return;
    }

    const selectedIds = new Set();
    const ignoredKeys = loadIgnoredItemClubKeys();
    let allItems = [];
    let autoGroups = [];
    const groupCheckedMap = new Map();
    const bulkSelectedKeys = new Set();
    let bulkInitialized = false;
    let autoFilter = 'ALL'; // ALL | SAFE | WARN | TYPO
    let autoSearchQ = '';
    let searchQ = '';
    let isMergingNow = false;
    let progressMsg = '';

    function refreshGroupsFromStore(resetDefaults = false) {
      allItems = (window.AppItems || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      autoGroups = findSimilarItemGroups(allItems, ignoredKeys);
      const validKeys = new Set(autoGroups.map(g => g.key));
      Array.from(bulkSelectedKeys).forEach(k => { if (!validKeys.has(k)) bulkSelectedKeys.delete(k); });
      if (!bulkInitialized || resetDefaults) {
        bulkInitialized = true;
        bulkSelectedKeys.clear();
        autoGroups.forEach(g => { if (g.isSafe) bulkSelectedKeys.add(g.key); });
      }
    }

    refreshGroupsFromStore(true);
    if (allItems.length < 2) {
      showToast('Need at least 2 items to club');
      return;
    }

    const getGroupCheckedSet = (grp) => {
      if (!groupCheckedMap.has(grp.key)) {
        groupCheckedMap.set(grp.key, new Set(grp.members.map(it => it.id)));
      }
      return groupCheckedMap.get(grp.key);
    };

    let step1Mode = autoGroups.length ? 'AUTO' : 'MANUAL';

    const bg = document.createElement('div');
    bg.className = 'icm-bg';
    bg.innerHTML = `<div class="icm-modal" id="icm-box"></div>`;
    document.body.appendChild(bg);
    const close = () => { if (!isMergingNow) bg.remove(); };
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });

    function renderStep1() {
      const box = bg.querySelector('#icm-box');
      const modeTabsHtml = `
        <div class="icm-tabs">
          <button type="button" class="icm-tab ${step1Mode === 'AUTO' ? 'active' : ''}" id="icm-tab-auto">Auto (${autoGroups.length})</button>
          <button type="button" class="icm-tab ${step1Mode === 'MANUAL' ? 'active' : ''}" id="icm-tab-manual">Manual Select</button>
        </div>`;

      if (step1Mode === 'AUTO') {
        const safeCount = autoGroups.filter(g => g.isSafe).length;
        const warnCount = autoGroups.filter(g => g.hasDiffPrice || g.hasDiffCat).length;
        const typoCount = autoGroups.filter(g => g.cls === 'typo').length;

        const aq = autoSearchQ.trim().toLowerCase();
        const visibleGroups = autoGroups.filter(g => {
          if (autoFilter === 'SAFE' && !g.isSafe) return false;
          if (autoFilter === 'WARN' && !(g.hasDiffPrice || g.hasDiffCat)) return false;
          if (autoFilter === 'TYPO' && g.cls !== 'typo') return false;
          if (!aq) return true;
          return g.members.some(it =>
            (it.name || '').toLowerCase().includes(aq) ||
            (it.category || '').toLowerCase().includes(aq) ||
            (it.code || '').toLowerCase().includes(aq)
          );
        });

        const readyBulkGroups = autoGroups.filter(g => {
          if (!bulkSelectedKeys.has(g.key)) return false;
          const chkSet = getGroupCheckedSet(g);
          return g.members.filter(it => chkSet.has(it.id)).length >= 2;
        });

        const filterChipsHtml = autoGroups.length ? `
          <div class="icm-flt-bar" id="icm-flt-bar">
            <button type="button" class="icm-flt-chip ${autoFilter === 'ALL' ? 'active' : ''}" data-af="ALL">All (${autoGroups.length})</button>
            <button type="button" class="icm-flt-chip ${autoFilter === 'SAFE' ? 'active' : ''}" data-af="SAFE">Safe Exact (${safeCount})</button>
            <button type="button" class="icm-flt-chip ${autoFilter === 'WARN' ? 'active' : ''}" data-af="WARN">⚠ Diff Price/Cat (${warnCount})</button>
            <button type="button" class="icm-flt-chip ${autoFilter === 'TYPO' ? 'active' : ''}" data-af="TYPO">Typos (${typoCount})</button>
          </div>
          <input type="search" id="icm-auto-search" class="icm-inp" placeholder="Search duplicate items..." value="${esc(autoSearchQ)}" style="height:37px;font-size:12.5px;margin-bottom:8px;" />
          <div class="icm-qbar">
            <span style="font-size:11px;font-weight:700;color:#0D2B4E;">${readyBulkGroups.length} group${readyBulkGroups.length === 1 ? '' : 's'} checked</span>
            <div class="icm-qbar-btns">
              <button type="button" class="icm-qbtn" id="icm-sel-safe">Select Safe (${safeCount})</button>
              <button type="button" class="icm-qbtn" id="icm-sel-vis">Select Shown</button>
              <button type="button" class="icm-qbtn" id="icm-sel-none">Clear</button>
            </div>
          </div>` : '';

        const bodyHtml = visibleGroups.length
          ? visibleGroups.map(grp => {
              const gIdx = autoGroups.indexOf(grp);
              const chkSet = getGroupCheckedSet(grp);
              const selCnt = grp.members.filter(it => chkSet.has(it.id)).length;
              const isBulkOn = bulkSelectedKeys.has(grp.key) && selCnt >= 2;
              const isWarn = grp.hasDiffPrice || grp.hasDiffCat;
              const warnLabels = [];
              if (grp.hasDiffPrice) warnLabels.push('DIFF PRICE');
              if (grp.hasDiffCat) warnLabels.push('DIFF CAT');
              const multiHint = grp.members.length > 2
                ? `<div style="font-size:10.5px;color:#0088A3;font-weight:600;margin-bottom:5px;">Tap items below to pick which ones club together</div>`
                : '';
              return `
              <div class="icm-card ${isBulkOn ? 'is-bulk-on' : ''} ${isWarn ? 'is-warn' : ''}">
                <div class="icm-card-head" data-bulk-tog="${gIdx}">
                  <div class="icm-card-head-l">
                    <input type="checkbox" ${isBulkOn ? 'checked' : ''} />
                    <span class="icm-badge ${grp.cls}">${esc(grp.reason)}</span>
                    ${warnLabels.length ? `<span class="icm-badge warn">⚠ ${esc(warnLabels.join(' • '))}</span>` : ''}
                  </div>
                  <span style="font-size:10.5px;color:#64748B;font-weight:600;white-space:nowrap;">${selCnt}/${grp.members.length}</span>
                </div>
                ${multiHint}
                ${grp.members.map(it => {
                  const isChk = chkSet.has(it.id);
                  const sub = [caps(it.category || 'OTHER'), it.code ? caps(it.code) : ''].filter(Boolean).join(' • ');
                  return `
                    <div class="icm-row ${isChk ? '' : 'is-off'}" data-sug-g="${gIdx}" data-sug-id="${esc(it.id)}">
                      <input type="checkbox" ${isChk ? 'checked' : ''} />
                      <div style="min-width:0;flex:1;">
                        <div style="font-weight:700;color:#0D2B4E;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${it.pinned ? '★ ' : ''}${esc(caps(it.name))}</div>
                        <div style="font-size:10.5px;color:#64748B;">${esc(sub)}</div>
                      </div>
                      <span style="font-size:12px;font-weight:700;color:#0D2B4E;white-space:nowrap;">₹ ${round2Item(it.price || 0)}</span>
                    </div>`;
                }).join('')}
                <div class="icm-acts">
                  <button type="button" class="icm-btn" data-sug-ign="${gIdx}" ${isMergingNow ? 'disabled' : ''}>Ignore</button>
                  <button type="button" class="icm-btn" data-sug-rev="${gIdx}" ${(selCnt < 2 || isMergingNow) ? 'disabled style="opacity:0.45;"' : ''}>Edit ›</button>
                  <button type="button" class="icm-btn fast" data-sug-fast="${gIdx}" ${(selCnt < 2 || isMergingNow) ? 'disabled style="opacity:0.45;"' : ''}>✓ 1-Tap Club</button>
                </div>
              </div>`;
            }).join('')
          : `<div style="text-align:center;color:#64748B;padding:24px 10px;font-size:12.5px;">
               <div style="font-weight:700;color:#0D2B4E;margin-bottom:4px;">${autoGroups.length ? 'No groups in this filter' : 'No duplicate items found!'}</div>
               <div>${autoGroups.length ? 'Try switching filter or clearing search.' : 'All rate-list items look distinct, or use Manual Select.'}</div>
             </div>`;

        const resetIgnoredHtml = ignoredKeys.size > 0
          ? `<div style="text-align:center;margin-top:6px;"><button type="button" id="icm-reset-ign" style="background:none;border:none;color:#0088A3;font-family:inherit;font-size:11.5px;font-weight:700;cursor:pointer;text-decoration:underline;">Show ${ignoredKeys.size} ignored suggestion${ignoredKeys.size === 1 ? '' : 's'}</button></div>`
          : '';

        const prevAutoFocus = document.activeElement && document.activeElement.id === 'icm-auto-search';
        const prevPos = prevAutoFocus ? document.activeElement.selectionStart : null;
        const bulkDisabled = readyBulkGroups.length === 0 || isMergingNow;

        box.innerHTML = `
          <div class="icm-head">
            <div>
              <h4>Club / Merge Items</h4>
              <div class="icm-sub">Tick duplicate items to bulk club, or tap 1-Tap Club</div>
            </div>
            <button type="button" class="icm-x" id="icm-x">✕</button>
          </div>
          <div class="icm-scroll">
            ${modeTabsHtml}
            ${filterChipsHtml}
            ${bodyHtml}
            ${resetIgnoredHtml}
          </div>
          <div class="icm-foot">
            ${progressMsg ? `<div class="icm-prog">${esc(progressMsg)}</div>` : ''}
            <div class="mod-actions" style="margin-top:0;">
              <button type="button" class="btn-danger" id="icm-cancel" style="border-color:#cbd5e1;color:#475569;flex:0.65;" ${isMergingNow ? 'disabled' : ''}>Close</button>
              <button type="button" class="btn-primary" id="icm-bulk-run" style="flex:1.5;${bulkDisabled ? 'opacity:0.5;' : ''}" ${bulkDisabled ? 'disabled' : ''}>
                ${isMergingNow ? 'Clubbing...' : `Bulk Club ${readyBulkGroups.length} Group${readyBulkGroups.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        `;

        box.querySelector('#icm-x').onclick = close;
        box.querySelector('#icm-cancel').onclick = close;
        box.querySelector('#icm-tab-manual').onclick = () => { if (!isMergingNow) { step1Mode = 'MANUAL'; renderStep1(); } };

        const fltBar = box.querySelector('#icm-flt-bar');
        if (fltBar) {
          fltBar.onclick = (e) => {
            const b = e.target.closest('.icm-flt-chip');
            if (!b || isMergingNow) return;
            autoFilter = b.dataset.af;
            renderStep1();
          };
        }
        const aSearch = box.querySelector('#icm-auto-search');
        if (aSearch) {
          aSearch.oninput = () => { autoSearchQ = aSearch.value; renderStep1(); };
          if (prevAutoFocus) {
            aSearch.focus();
            try { if (typeof prevPos === 'number') aSearch.setSelectionRange(prevPos, prevPos); } catch {}
          }
        }
        const selSafe = box.querySelector('#icm-sel-safe');
        if (selSafe) {
          selSafe.onclick = () => {
            if (isMergingNow) return;
            bulkSelectedKeys.clear();
            autoGroups.forEach(g => { if (g.isSafe) bulkSelectedKeys.add(g.key); });
            renderStep1();
          };
        }
        const selVis = box.querySelector('#icm-sel-vis');
        if (selVis) {
          selVis.onclick = () => {
            if (isMergingNow) return;
            visibleGroups.forEach(g => bulkSelectedKeys.add(g.key));
            renderStep1();
          };
        }
        const selNone = box.querySelector('#icm-sel-none');
        if (selNone) {
          selNone.onclick = () => {
            if (isMergingNow) return;
            bulkSelectedKeys.clear();
            renderStep1();
          };
        }

        box.querySelectorAll('[data-bulk-tog]').forEach(head => {
          head.onclick = () => {
            if (isMergingNow) return;
            const grp = autoGroups[Number(head.dataset.bulkTog)];
            if (!grp) return;
            if (bulkSelectedKeys.has(grp.key)) bulkSelectedKeys.delete(grp.key);
            else bulkSelectedKeys.add(grp.key);
            renderStep1();
          };
        });

        box.querySelectorAll('[data-sug-ign]').forEach(btn => {
          btn.onclick = () => {
            if (isMergingNow) return;
            const grp = autoGroups[Number(btn.dataset.sugIgn)];
            if (!grp) return;
            ignoredKeys.add(grp.key);
            bulkSelectedKeys.delete(grp.key);
            saveIgnoredItemClubKeys(ignoredKeys);
            autoGroups = autoGroups.filter(g => g.key !== grp.key);
            renderStep1();
          };
        });

        box.querySelectorAll('.icm-row[data-sug-id]').forEach(row => {
          row.onclick = () => {
            if (isMergingNow) return;
            const grp = autoGroups[Number(row.dataset.sugG)];
            if (!grp) return;
            const iid = row.dataset.sugId;
            const chkSet = getGroupCheckedSet(grp);
            if (chkSet.has(iid)) chkSet.delete(iid);
            else chkSet.add(iid);
            if (grp.members.filter(it => chkSet.has(it.id)).length < 2) {
              bulkSelectedKeys.delete(grp.key);
            }
            renderStep1();
          };
        });

        box.querySelectorAll('[data-sug-rev]').forEach(btn => {
          btn.onclick = () => {
            if (isMergingNow) return;
            const grp = autoGroups[Number(btn.dataset.sugRev)];
            if (!grp) return;
            const chkSet = getGroupCheckedSet(grp);
            const picked = grp.members.filter(it => chkSet.has(it.id));
            if (picked.length < 2) { showToast('Select at least 2 items to club'); return; }
            selectedIds.clear();
            picked.forEach(it => selectedIds.add(it.id));
            renderStep2(true);
          };
        });

        box.querySelectorAll('[data-sug-fast]').forEach(btn => {
          btn.onclick = async () => {
            if (isMergingNow || !AppDB.requireOnline()) return;
            const grp = autoGroups[Number(btn.dataset.sugFast)];
            if (!grp) return;
            const chkSet = getGroupCheckedSet(grp);
            const picked = grp.members.filter(it => chkSet.has(it.id));
            if (picked.length < 2) { showToast('Select at least 2 items to club'); return; }
            if (grp.hasDiffPrice || grp.hasDiffCat) {
              const m = computeMergedItemFields(picked);
              if (!confirm(`These items have different price/category. Merge into "${m.name}" (₹ ${m.price}, ${m.category})?`)) return;
            }
            isMergingNow = true;
            progressMsg = 'Clubbing items...';
            renderStep1();
            try {
              const res = await executeMergeItemGroups([{ members: picked }], (msg) => {
                progressMsg = msg;
                const pl = box.querySelector('.icm-prog');
                if (pl) pl.textContent = msg;
              });
              isMergingNow = false;
              progressMsg = '';
              if (!res) { renderStep1(); return; }
              refreshGroupsFromStore(false);
              showToast(`Clubbed ${picked.length} items into 1`);
              renderStep1();
            } catch (err) {
              console.error('[ItemClub1Tap] failed:', err);
              isMergingNow = false;
              const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 75) : 'unknown error';
              progressMsg = `Error: ${reason}`;
              showToast(`Merge failed: ${reason}`);
              renderStep1();
            }
          };
        });

        const bulkBtn = box.querySelector('#icm-bulk-run');
        if (bulkBtn) {
          bulkBtn.onclick = async () => {
            if (isMergingNow || !readyBulkGroups.length || !AppDB.requireOnline()) return;
            const specs = readyBulkGroups.map(g => {
              const chkSet = getGroupCheckedSet(g);
              return { members: g.members.filter(it => chkSet.has(it.id)), hasWarn: (g.hasDiffPrice || g.hasDiffCat) };
            }).filter(s => s.members.length >= 2);
            if (!specs.length) return;

            const totalDupRemove = specs.reduce((s, x) => s + (x.members.length - 1), 0);
            const warnCnt = specs.filter(s => s.hasWarn).length;
            const warnLine = warnCnt ? `\n⚠ Includes ${warnCnt} group(s) with different price or category.` : '';
            if (!confirm(`Club ${specs.length} selected item group(s)?\n• ${totalDupRemove} duplicate rate-list item(s) will be removed.\n• Existing past bills are NOT altered.${warnLine}`)) return;

            isMergingNow = true;
            progressMsg = 'Starting bulk club...';
            renderStep1();
            try {
              const res = await executeMergeItemGroups(specs, (msg) => {
                progressMsg = msg;
                const pl = box.querySelector('.icm-prog');
                if (pl) pl.textContent = msg;
              });
              isMergingNow = false;
              progressMsg = '';
              if (!res) { renderStep1(); return; }
              refreshGroupsFromStore(false);
              showToast(`Clubbed ${res.groupsMerged} group(s) & removed ${res.itemsRemoved} duplicates!`);
              renderStep1();
            } catch (err) {
              console.error('[ItemBulkClub] failed:', err);
              isMergingNow = false;
              const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 75) : 'unknown error';
              progressMsg = `Error: ${reason}`;
              showToast(`Bulk merge failed: ${reason}`);
              renderStep1();
            }
          };
        }

        const rstBtn = box.querySelector('#icm-reset-ign');
        if (rstBtn) {
          rstBtn.onclick = () => {
            if (isMergingNow) return;
            ignoredKeys.clear();
            saveIgnoredItemClubKeys(ignoredKeys);
            refreshGroupsFromStore(false);
            renderStep1();
          };
        }
        return;
      }

      const q = searchQ.trim().toLowerCase();
      const filtered = allItems.filter(it => !q ||
        (it.name || '').toLowerCase().includes(q) ||
        (it.category || '').toLowerCase().includes(q) ||
        (it.code || '').toLowerCase().includes(q));
      const ordered = q ? filtered : [
        ...filtered.filter(it => selectedIds.has(it.id)),
        ...filtered.filter(it => !selectedIds.has(it.id))
      ];

      box.innerHTML = `
        <div class="icm-head">
          <div>
            <h4>Club / Merge Items</h4>
            <div class="icm-sub">Select 2 or more duplicate items to merge into 1</div>
          </div>
          <button type="button" class="icm-x" id="icm-x">✕</button>
        </div>
        <div class="icm-scroll">
          ${modeTabsHtml}
          <input type="search" id="icm-search" class="icm-inp" placeholder="Search item name, category or code..." value="${esc(searchQ)}" style="margin-bottom:10px;" />
          <div>
            ${ordered.length ? ordered.map(it => {
              const sel = selectedIds.has(it.id);
              const sub = [caps(it.category || 'OTHER'), it.code ? caps(it.code) : ''].filter(Boolean).join(' • ');
              return `
                <div class="icm-pick-row ${sel ? 'selected' : ''}" data-iid="${esc(it.id)}">
                  <input type="checkbox" ${sel ? 'checked' : ''} />
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:13px;font-weight:700;color:#0D2B4E;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(caps(it.name))}</div>
                    <div style="font-size:11px;color:#64748B;margin-top:1px;">${esc(sub)}</div>
                  </div>
                  <span style="font-size:12px;font-weight:700;color:#0D2B4E;white-space:nowrap;">₹ ${round2Item(it.price || 0)}</span>
                </div>`;
            }).join('') : '<div style="text-align:center;color:#64748B;padding:16px 0;font-size:12.5px;">No matching items</div>'}
          </div>
        </div>
        <div class="icm-foot">
          <div class="mod-actions" style="margin-top:0;">
            <button type="button" class="btn-danger" id="icm-cancel" style="border-color:#cbd5e1;color:#475569;">Cancel</button>
            <button type="button" class="btn-primary" id="icm-next" ${selectedIds.size < 2 ? 'disabled style="opacity:0.5;"' : ''}>Next (${selectedIds.size} selected) ›</button>
          </div>
        </div>
      `;

      box.querySelector('#icm-x').onclick = close;
      box.querySelector('#icm-cancel').onclick = close;
      box.querySelector('#icm-tab-auto').onclick = () => { step1Mode = 'AUTO'; renderStep1(); };
      const sInp = box.querySelector('#icm-search');
      sInp.oninput = () => {
        searchQ = sInp.value;
        const pos = sInp.selectionStart;
        renderStep1();
        const nextInp = bg.querySelector('#icm-search');
        if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch {} }
      };
      box.querySelectorAll('.icm-pick-row').forEach(row => {
        row.onclick = () => {
          const iid = row.dataset.iid;
          if (selectedIds.has(iid)) selectedIds.delete(iid);
          else selectedIds.add(iid);
          renderStep1();
        };
      });
      box.querySelector('#icm-next').onclick = () => {
        if (selectedIds.size < 2) return;
        renderStep2(false);
      };
    }

    function renderStep2(cameFromAuto = false) {
      const box = bg.querySelector('#icm-box');
      const chosen = allItems.filter(it => selectedIds.has(it.id));
      if (chosen.length < 2) { renderStep1(); return; }

      const smart = computeMergedItemFields(chosen);
      const uniqueNames = Array.from(new Set(chosen.map(it => caps(it.name || '').trim()).filter(Boolean)))
        .sort((a, b) => b.length - a.length);
      const uniquePrices = Array.from(new Set(chosen.map(it => round2Item(it.price || 0)))).sort((a, b) => a - b);
      const uniqueCats = Array.from(new Set(chosen.map(it => caps(it.category || 'OTHER').trim()).filter(Boolean)));
      const uniqueCodes = Array.from(new Set(chosen.map(it => caps(it.code || '').trim()).filter(Boolean)));

      let finalName = smart.name;
      let finalPrice = smart.price;
      let finalCat = smart.category;
      let finalCode = smart.code;
      let finalPinned = smart.pinned;

      function drawStep2() {
        const allCatOpts = Array.from(new Set([...uniqueCats, ...window.AppCategories.getAll()]));
        box.innerHTML = `
          <div class="icm-head">
            <div>
              <h4>Choose Final Item Info</h4>
              <div class="icm-sub">Merging ${chosen.length} items into 1</div>
            </div>
            <button type="button" class="icm-x" id="icm-x2">✕</button>
          </div>
          <div class="icm-scroll">
            <div class="icm-field">
              <label>Final Item Name *</label>
              ${uniqueNames.length > 1 ? `<div class="icm-chips" id="icm-name-chips">${uniqueNames.map(n => `<button type="button" class="icm-chip ${n === finalName ? 'active' : ''}" data-val="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
              <input type="text" id="icm-final-name" class="icm-inp" data-caps="1" autocapitalize="characters" value="${esc(finalName)}" required />
            </div>

            <div class="icm-field">
              <label>Final Sale Price (₹) *</label>
              ${uniquePrices.length > 1 ? `<div class="icm-chips" id="icm-price-chips">${uniquePrices.map(pr => `<button type="button" class="icm-chip ${pr === finalPrice ? 'active' : ''}" data-val="${pr}">₹ ${pr}</button>`).join('')}</div>` : ''}
              <input type="number" id="icm-final-price" class="icm-inp" min="0" step="any" value="${finalPrice}" required />
            </div>

            <div class="icm-field">
              <label>Final Category</label>
              <div class="icm-chips" id="icm-cat-chips">
                ${allCatOpts.map(c => `<button type="button" class="icm-chip ${c === finalCat ? 'active' : ''}" data-val="${esc(c)}">${esc(c)}</button>`).join('')}
              </div>
            </div>

            <div class="icm-field">
              <label>Item Code (Optional)</label>
              ${uniqueCodes.length > 1 ? `<div class="icm-chips" id="icm-code-chips">${uniqueCodes.map(cd => `<button type="button" class="icm-chip ${cd === finalCode ? 'active' : ''}" data-val="${esc(cd)}">${esc(cd)}</button>`).join('')}</div>` : ''}
              <input type="text" id="icm-final-code" class="icm-inp" data-caps="1" autocapitalize="characters" placeholder="Optional code" value="${esc(finalCode)}" />
            </div>

            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:700;color:#0D2B4E;cursor:pointer;margin-top:4px;">
              <input type="checkbox" id="icm-final-pin" ${finalPinned ? 'checked' : ''} style="width:17px;height:17px;accent-color:#F59E0B;" />
              <span>★ Pin to Top in POS</span>
            </label>

            <div class="icm-summary">
              <strong>Merge Summary:</strong> Keeps 1 clean rate-list entry (<strong>${esc(finalName || 'ITEM')}</strong> — ₹ ${finalPrice}) and removes ${smart.dups.length} duplicate item${smart.dups.length === 1 ? '' : 's'}. Existing past bills are not changed.
            </div>
          </div>
          <div class="icm-foot">
            <div class="mod-actions" style="margin-top:0;">
              <button type="button" class="btn-danger" id="icm-back" style="border-color:#cbd5e1;color:#475569;">← Back</button>
              <button type="button" class="btn-primary" id="icm-confirm">Merge into 1 Item</button>
            </div>
          </div>
        `;

        window.bindAutoCaps(box);
        box.querySelector('#icm-x2').onclick = close;
        box.querySelector('#icm-back').onclick = () => renderStep1();

        const nameInp = box.querySelector('#icm-final-name');
        const priceInp = box.querySelector('#icm-final-price');
        const codeInp = box.querySelector('#icm-final-code');
        const pinInp = box.querySelector('#icm-final-pin');

        nameInp.oninput = () => { finalName = caps(nameInp.value.trim()); };
        priceInp.oninput = () => { finalPrice = Math.max(0, round2Item(priceInp.value || 0)); };
        codeInp.oninput = () => { finalCode = caps(codeInp.value.trim()); };
        pinInp.onchange = () => { finalPinned = Boolean(pinInp.checked); };

        const nChips = box.querySelector('#icm-name-chips');
        if (nChips) nChips.querySelectorAll('.icm-chip').forEach(c => { c.onclick = () => { finalName = c.dataset.val; drawStep2(); }; });
        const prChips = box.querySelector('#icm-price-chips');
        if (prChips) prChips.querySelectorAll('.icm-chip').forEach(c => { c.onclick = () => { finalPrice = Number(c.dataset.val); drawStep2(); }; });
        const cChips = box.querySelector('#icm-cat-chips');
        if (cChips) cChips.querySelectorAll('.icm-chip').forEach(c => { c.onclick = () => { finalCat = c.dataset.val; drawStep2(); }; });
        const cdChips = box.querySelector('#icm-code-chips');
        if (cdChips) cdChips.querySelectorAll('.icm-chip').forEach(c => { c.onclick = () => { finalCode = c.dataset.val; drawStep2(); }; });

        box.querySelector('#icm-confirm').onclick = async () => {
          if (!AppDB.requireOnline()) return;
          const mName = caps(nameInp.value.trim());
          const mPrice = Math.max(0, round2Item(priceInp.value || 0));
          const mCode = caps(codeInp.value.trim());
          if (!mName) { showToast('Enter item name'); return; }

          const btn = box.querySelector('#icm-confirm');
          btn.disabled = true;
          btn.textContent = 'Merging...';
          isMergingNow = true;

          try {
            const res = await executeMergeItemGroups([{
              members: chosen,
              override: { name: mName, price: mPrice, category: finalCat, code: mCode, pinned: finalPinned }
            }], (msg) => { btn.textContent = msg.slice(0, 24); });

            isMergingNow = false;
            if (!res) { btn.disabled = false; btn.textContent = 'Merge into 1 Item'; return; }
            selectedIds.clear();
            refreshGroupsFromStore(false);
            showToast(`Clubbed ${chosen.length} items into "${mName}"`);
            if (cameFromAuto && autoGroups.length > 0) {
              step1Mode = 'AUTO';
              renderStep1();
            } else {
              close();
            }
          } catch (err) {
            console.error('[ItemClubStep2] failed:', err);
            isMergingNow = false;
            btn.disabled = false;
            btn.textContent = 'Merge into 1 Item';
            const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 75) : 'unknown error';
            showToast(`Merge failed: ${reason}`);
          }
        };
      }

      drawStep2();
    }

    renderStep1();
  }

  function openManageCategoriesModal(onChanged) {
    const bg = document.createElement('div');
    bg.className = 'cm-bg';
    bg.innerHTML = `
      <div class="cm-card">
        <div class="cm-head">
          <h4>Manage Categories</h4>
          <button type="button" id="cm-x" style="border:none;background:none;font-size:20px;color:#64748b;cursor:pointer;line-height:1;">✕</button>
        </div>
        <div class="cm-body">
          <div style="font-size:11.5px;color:#64748b;margin-bottom:10px;line-height:1.4;">
            Add, rename or delete categories. Tap <strong>★ Default</strong> to choose which tab opens first when creating a bill.
          </div>
          <form class="cm-add-row" id="cm-add-form">
            <input type="text" id="cm-new-inp" data-caps="1" autocapitalize="characters" class="cm-input" placeholder="NEW CATEGORY (E.G. SHOES)" required />
            <button type="submit" class="cm-add-btn">+ Add</button>
          </form>
          <div id="cm-list"></div>
        </div>
      </div>
    `;
    document.body.appendChild(bg);
    window.bindAutoCaps(bg);
    const close = () => bg.remove();
    bg.querySelector('#cm-x').onclick = close;
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });

    function drawList() {
      const listEl = bg.querySelector('#cm-list');
      const cats = window.AppCategories.getAll();
      const defCat = caps(window.AppCategories.defaultCat || 'IRON ONLY');

      const allRow = `
        <div class="cm-row ${defCat === 'ALL' ? 'is-def' : ''}">
          <div class="cm-row-left">
            <div class="cm-row-name">
              <span class="cat-pick-dot" style="background:#062C54;"></span>
              <span>ALL CATEGORIES</span>
            </div>
            <div class="cm-row-sub">Show items from every category in POS</div>
          </div>
          <div class="cm-acts">
            <button type="button" class="cm-mini star ${defCat === 'ALL' ? 'on' : ''}" data-cact="def" data-cat="ALL">${defCat === 'ALL' ? '★ Default' : '☆ Default'}</button>
          </div>
        </div>`;

      const catRows = cats.map(c => {
        const cs = window.getCategoryStyle(c);
        const cnt = window.AppItems.filter(it => caps(it.category) === c).length;
        const isDef = defCat === c;
        return `
          <div class="cm-row ${isDef ? 'is-def' : ''}">
            <div class="cm-row-left">
              <div class="cm-row-name">
                <span class="cat-pick-dot" style="background:${cs.dot};"></span>
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c)}</span>
              </div>
              <div class="cm-row-sub">${cnt} ${cnt === 1 ? 'item' : 'items'}${isDef ? ' • Default in POS' : ''}</div>
            </div>
            <div class="cm-acts">
              <button type="button" class="cm-mini star ${isDef ? 'on' : ''}" data-cact="def" data-cat="${esc(c)}">${isDef ? '★ Default' : '☆'}</button>
              <button type="button" class="cm-mini" data-cact="edit" data-cat="${esc(c)}">Edit</button>
              <button type="button" class="cm-mini del" data-cact="del" data-cat="${esc(c)}">✕</button>
            </div>
          </div>`;
      }).join('');

      listEl.innerHTML = allRow + catRows;

      listEl.querySelectorAll('[data-cact]').forEach(btn => {
        btn.onclick = async () => {
          const act = btn.dataset.cact;
          const cat = btn.dataset.cat;
          if (!AppDB.requireOnline()) return;

          if (act === 'def') {
            await window.AppCategories.save(window.AppCategories.getAll(), cat);
            showToast(cat === 'ALL' ? 'Default POS tab: ALL' : `Default POS tab: ${cat}`);
            drawList();
            if (onChanged) onChanged();
          } else if (act === 'edit') {
            const raw = prompt(`Rename category "${cat}" to:`, cat);
            if (raw == null) return;
            const nextName = caps(raw.trim());
            if (!nextName || nextName === cat) return;
            const curAll = window.AppCategories.getAll();
            if (curAll.includes(nextName)) {
              showToast('A category with this name already exists');
              return;
            }
            const nextList = curAll.map(x => x === cat ? nextName : x);
            const nextDef = caps(window.AppCategories.defaultCat) === cat ? nextName : window.AppCategories.defaultCat;
            await window.AppCategories.save(nextList, nextDef);

            const affected = window.AppItems.filter(it => caps(it.category) === cat);
            for (let i = 0; i < affected.length; i += 350) {
              const batch = AppDB.db.batch();
              affected.slice(i, i + 350).forEach(it => {
                batch.update(AppDB.collections.items.doc(it.id), { category: nextName, updatedAt: AppDB.serverTimestamp() });
              });
              await batch.commit();
            }
            if (activeCategory === cat) activeCategory = nextName;
            showToast(`Renamed to ${nextName}`);
            drawList();
            renderItems();
            if (onChanged) onChanged();
          } else if (act === 'del') {
            const curAll = window.AppCategories.getAll();
            if (curAll.length <= 1) {
              showToast('At least one category is required');
              return;
            }
            const affected = window.AppItems.filter(it => caps(it.category) === cat);
            const fallback = curAll.find(x => x !== cat && x === 'OTHER') || curAll.find(x => x !== cat) || 'OTHER';
            const msg = affected.length
              ? `Delete "${cat}"? Its ${affected.length} item(s) will be moved to "${fallback}".`
              : `Delete category "${cat}"?`;
            if (!confirm(msg)) return;

            const nextList = curAll.filter(x => x !== cat);
            if (affected.length && !nextList.includes(fallback)) nextList.push(fallback);
            const nextDef = caps(window.AppCategories.defaultCat) === cat ? nextList[0] : window.AppCategories.defaultCat;
            await window.AppCategories.save(nextList, nextDef);

            for (let i = 0; i < affected.length; i += 350) {
              const batch = AppDB.db.batch();
              affected.slice(i, i + 350).forEach(it => {
                batch.update(AppDB.collections.items.doc(it.id), { category: fallback, updatedAt: AppDB.serverTimestamp() });
              });
              await batch.commit();
            }
            if (activeCategory === cat) activeCategory = 'ALL';
            showToast(`Deleted ${cat}`);
            drawList();
            renderItems();
            if (onChanged) onChanged();
          }
        };
      });
    }

    bg.querySelector('#cm-add-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!AppDB.requireOnline()) return;
      const inp = bg.querySelector('#cm-new-inp');
      const name = caps(inp.value.trim());
      if (!name) return;
      const curAll = window.AppCategories.getAll();
      if (curAll.includes(name)) {
        showToast('Category already exists');
        return;
      }
      await window.AppCategories.save([...curAll, name], window.AppCategories.defaultCat);
      inp.value = '';
      showToast(`Added ${name}`);
      drawList();
      if (onChanged) onChanged();
    };

    drawList();
  }

  function openItemForm(item = null) {
    const isEdit = Boolean(item);
    const isOwner = window.AppRoles
      ? AppRoles.can('manageItems')
      : (window.AppUser && window.AppUser.role === 'Owner');

    const allCats = window.AppCategories.getAll();
    let selectedCat = caps(item?.category || window.AppCategories.getDefaultForPos());
    if (selectedCat === 'ALL' || !selectedCat) selectedCat = allCats[0] || 'DRYCLEAN';
    let isPinned = Boolean(item && item.pinned);

    AppActions.openScreen(`
      <div class="mod-header">
        <button class="mod-back" id="item-back-btn">←</button>
        <div class="mod-title">${isEdit ? 'EDIT ITEM' : 'ADD NEW ITEM'}</div>
      </div>
      <form class="mod-body" id="item-form">
        <div class="field">
          <label for="it-name">Item Name *</label>
          <input type="text" id="it-name" data-caps="1" autocapitalize="characters" placeholder="E.G. SHIRT, SAREE DRYCLEAN" value="${esc(caps(item?.name || ''))}" required />
        </div>
        <div class="field">
          <label for="it-price">Sale Price (₹) *</label>
          <input type="number" id="it-price" placeholder="e.g. 40" min="0" step="1" value="${item ? Number(item.price) : ''}" required />
        </div>
        <div class="field">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <label style="margin:0;">Category</label>
            ${isOwner ? '<button type="button" id="it-manage-cats" style="background:none;border:none;color:#0097A7;font-family:inherit;font-size:11.5px;font-weight:700;cursor:pointer;padding:0;">Manage</button>' : ''}
          </div>
          <div class="cat-picker-grid" id="it-cat-picker"></div>
        </div>
        <div class="field">
          <label for="it-code">Item Code (Optional)</label>
          <input type="text" id="it-code" data-caps="1" autocapitalize="characters" placeholder="E.G. DC01" value="${esc(caps(item?.code || ''))}" />
        </div>
        <label class="it-pin-row">
          <div>
            <strong>★ Pin to Top in POS</strong>
            <small>Always show this item at the top while billing</small>
          </div>
          <input type="checkbox" id="it-pin-chk" ${isPinned ? 'checked' : ''} style="width:19px;height:19px;accent-color:#F59E0B;" />
        </label>
        <div class="mod-actions">
          ${isEdit && isOwner ? '<button type="button" class="btn-danger" id="item-del-btn">Delete</button>' : ''}
          <button type="submit" class="btn-primary" id="item-save-btn">${isEdit ? 'Update Item' : 'Save Item'}</button>
        </div>
      </form>
    `);

    const formEl = document.getElementById('item-form');
    window.bindAutoCaps(formEl);

    function renderCatPicker() {
      const box = document.getElementById('it-cat-picker');
      if (!box) return;
      const list = window.AppCategories.getAll();
      if (!list.includes(selectedCat) && selectedCat) list.push(selectedCat);

      box.innerHTML = list.map(c => {
        const sel = c === selectedCat;
        return `
          <button type="button" class="cat-pick-pill ${sel ? 'selected' : ''}" data-pick-cat="${esc(c)}">
            <span class="cat-pick-dot"></span>
            <span>${esc(c)}</span>
          </button>`;
      }).join('') + (isOwner ? `<button type="button" class="cat-pick-new" id="it-quick-new-cat">+ New</button>` : '');

      box.querySelectorAll('[data-pick-cat]').forEach(b => {
        b.onclick = () => {
          selectedCat = b.dataset.pickCat;
          renderCatPicker();
        };
      });

      const qNew = document.getElementById('it-quick-new-cat');
      if (qNew) {
        qNew.onclick = async () => {
          const raw = prompt('Enter new category name (e.g. SHOES, CARPET):');
          if (!raw) return;
          const nm = caps(raw.trim());
          if (!nm) return;
          const curAll = window.AppCategories.getAll();
          if (!curAll.includes(nm)) {
            await window.AppCategories.save([...curAll, nm], window.AppCategories.defaultCat);
          }
          selectedCat = nm;
          renderCatPicker();
          showToast(`Category "${nm}" ready`);
        };
      }
    }

    renderCatPicker();

    const mBtn = document.getElementById('it-manage-cats');
    if (mBtn) mBtn.onclick = () => openManageCategoriesModal(renderCatPicker);

    document.getElementById('item-back-btn').onclick = () => AppActions.closeScreen();

    if (isEdit && isOwner) {
      document.getElementById('item-del-btn').onclick = async () => {
        if (!AppDB.requireOnline()) return;
        if (!confirm(`Delete "${caps(item.name)}"?`)) return;
        await AppDB.collections.items.doc(item.id).delete();
        AppActions.closeScreen();
        showToast('Item deleted');
      };
    }

    formEl.onsubmit = async (e) => {
      e.preventDefault();
      if (!AppDB.requireOnline()) return;

      const btn = document.getElementById('item-save-btn');
      const name = caps(document.getElementById('it-name').value.trim());
      const price = Number(document.getElementById('it-price').value);
      const category = caps(selectedCat || 'OTHER');
      const code = caps(document.getElementById('it-code').value.trim());
      const pinned = Boolean(document.getElementById('it-pin-chk')?.checked);

      if (!name || isNaN(price)) return;
      btn.disabled = true;
      btn.textContent = 'Saving...';

      try {
        const data = { name, price, category, code, pinned, updatedAt: AppDB.serverTimestamp() };
        if (isEdit) {
          await AppDB.collections.items.doc(item.id).update(data);
          showToast('Item updated');
        } else {
          data.createdAt = AppDB.serverTimestamp();
          await AppDB.collections.items.add(data);
          showToast('Item added');
        }
        AppActions.closeScreen();
      } catch {
        btn.disabled = false;
        btn.textContent = isEdit ? 'Update Item' : 'Save Item';
        showToast('Failed to save item');
      }
    };
  }

  function toggleFilterBar() {
    let bar = document.getElementById('item-filter-bar');
    if (bar) {
      bar.remove();
      activeCategory = 'ALL';
      renderItems();
      return;
    }
    bar = document.createElement('div');
    bar.id = 'item-filter-bar';
    bar.className = 'filter-bar';
    const list = ['ALL', ...window.AppCategories.getAll()];
    bar.innerHTML = list.map(c => `<button class="f-chip ${c === activeCategory ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    document.getElementById('items-list').before(bar);

    bar.addEventListener('click', (e) => {
      const chip = e.target.closest('.f-chip');
      if (!chip) return;
      activeCategory = chip.dataset.cat;
      bar.querySelectorAll('.f-chip').forEach(b => b.classList.remove('active'));
      chip.classList.add('active');
      renderItems();
    });
  }

  AppActions.register('add-new-item', () => openItemForm(null));
  AppActions.register('edit-item', ({ id }) => {
    const found = window.AppItems.find(x => x.id === id);
    if (found) openItemForm(found);
  });
  AppActions.register('filter-items', toggleFilterBar);
  AppActions.register('manage-categories', () => openManageCategoriesModal());
  AppActions.register('club-items', () => openClubItemsModal());

  const searchInput = document.getElementById('item-search');
  if (searchInput) searchInput.addEventListener('input', renderItems);

  // Live Firestore sync for dynamic categories + default POS category (shared metaSync)
  const onItemCatsDoc = (doc) => {
    if (!doc.exists) return;
    const d = doc.data() || {};
    if (Array.isArray(d.list) && d.list.length) {
      window.AppCategories.list = Array.from(new Set(d.list.map(x => caps(x).trim()).filter(Boolean)));
    }
    if (typeof d.defaultCat === 'string' && d.defaultCat.trim()) {
      window.AppCategories.defaultCat = caps(d.defaultCat).trim();
    }
    try {
      localStorage.setItem(CAT_CACHE_KEY, JSON.stringify({
        list: window.AppCategories.list,
        defaultCat: window.AppCategories.defaultCat
      }));
    } catch {}
  };
  if (window.AppDB && AppDB.metaSync && typeof AppDB.metaSync.onDoc === 'function') {
    AppDB.metaSync.onDoc('item_categories', onItemCatsDoc);
  } else if (window.AppDB && AppDB.collections && AppDB.collections.meta) {
    AppDB.collections.meta.doc('item_categories').onSnapshot(onItemCatsDoc, () => {});
  }

  if (AppDB.itemsSync && typeof AppDB.itemsSync.onChange === 'function') {
    AppDB.itemsSync.onChange(() => renderItems(), () => showToast('Could not load items'));
  } else {
    const startItemsSnap = () => {
      AppDB.collections.items.onSnapshot((snap) => {
        window.AppItems = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => {
            const pa = a.pinned ? 1 : 0;
            const pb = b.pinned ? 1 : 0;
            if (pa !== pb) return pb - pa;
            return (a.name || '').localeCompare(b.name || '');
          });
        renderItems();
      }, () => showToast('Could not load items'));
    };
    if (AppDB.persistenceReady) AppDB.persistenceReady.then(startItemsSnap);
    else startItemsSnap();
  }
})();
