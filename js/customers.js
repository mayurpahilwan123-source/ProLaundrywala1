(function () {
  if (window.__customersModuleLoaded) return;
  window.__customersModuleLoaded = true;

  window.AppParties = window.AppParties || [];
  window.AppTxns = window.AppTxns || [];

  let partyFilter = 'ALL';
  let activePartyId = null;
  let clubModalOpen = false;
  let stmtFrom = monthStartLocal();
  let stmtTo = todayLocal();
  let stmtAll = true;
  let partyDetailTab = 'BILLS'; // BILLS | STATEMENT
  const PARTY_PAGE_SIZE = 30;
  let partyDisplayLimit = PARTY_PAGE_SIZE;
  let partySearchTimer = null;

  // Idempotent Android-safe Auto-CAPS helper (preserves cursor & avoids Gboard composition glitches)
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

  function caps(str) {
    return String(str == null ? '' : str).toUpperCase();
  }

  if (!document.getElementById('customers-module-css')) {
    const s = document.createElement('style');
    s.id = 'customers-module-css';
    s.textContent = `
      #customers-root { padding-bottom: 92px; }
      input[data-caps="1"], textarea[data-caps="1"] { text-transform: uppercase; }
      .p-summary { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 14px; margin-bottom: 12px; background: linear-gradient(135deg, var(--brand-navy, #062C54) 0%, #0A417A 100%) !important; color: #fff !important; border: none !important; }
      .p-sum-label { font-size: 11px; opacity: 0.82; letter-spacing: 0.03em; }
      .p-sum-val { font-size: 21px; font-weight: 700; margin-top: 2px; }
      .p-sum-sub { font-size: 11.5px; opacity: 0.8; margin-top: 2px; }
      .p-add-btn { background: var(--brand-orange, #FF5714); color: #fff; border: none; border-radius: 11px; padding: 10px 14px; font-family: inherit; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; box-shadow: 0 4px 12px rgba(255,87,20,0.32); }
      .p-add-btn:active { transform: scale(0.96); }
      .p-search-row { margin-bottom: 8px; }
      .p-search { width: 100%; height: 42px; padding: 0 13px; border-radius: 12px; border: 1px solid var(--brand-border, #DCECEF); background: #fff; font-family: inherit; font-size: 13.5px; color: var(--brand-navy, #062C54); box-sizing: border-box; }
      .p-filters { display: flex; gap: 6px; margin-bottom: 12px; overflow-x: auto; }
      .p-load-more-btn {
        width: 100%; height: 42px; margin-top: 6px; margin-bottom: 10px;
        border-radius: 12px; border: 1.5px solid var(--brand-border, #DCECEF);
        background: #fff; color: var(--brand-navy, #062C54);
        font-family: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer;
      }
      .p-load-more-btn:active { background: #F0FAFB; }
      .party-card { cursor: pointer; padding: 11px 12px; margin-bottom: 9px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      .party-card:active { transform: scale(0.99); }
      .p-info { min-width: 0; flex: 1; }
      .p-name { font-size: 14px; font-weight: 600; color: var(--brand-navy, #062C54); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-transform: uppercase; }
      .p-sub { font-size: 11.5px; color: #64748b; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .p-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
      .p-icon-row { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
      .p-sq-btn {
        width: 32px; height: 32px; padding: 0; border-radius: 8px;
        border: none !important;
        background: transparent !important;
        color: #334155;
        display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; flex-shrink: 0;
        transition: transform 0.12s ease, opacity 0.12s ease;
      }
      .p-sq-btn:active { transform: scale(0.88); opacity: 0.65; }
      .p-sq-btn svg {
        width: 19px; height: 19px; stroke: currentColor; fill: none;
        stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round;
      }
      .p-sq-btn.is-pay, .p-sq-btn.is-wa { background: transparent !important; border: none !important; color: #334155; }
      body.role-staff-no-pay .p-sq-btn.is-pay { display: none !important; }
      body.role-staff-no-wa .p-sq-btn.is-wa { display: none !important; }
      .p-bal-wrap { text-align: right; flex-shrink: 0; min-width: 60px; }
      .p-bal { font-size: 14.5px; font-weight: 700; }
      .p-bal.due { color: #e11d48; }
      .p-bal.adv { color: var(--brand-teal, #0097A7); }
      .p-bal.clear { color: #16a34a; }
      .p-badge { display: inline-block; font-size: 9.5px; font-weight: 700; padding: 2px 7px; border-radius: 999px; margin-top: 3px; letter-spacing: 0.04em; }
      .p-badge.due { background: #ffe4e6; color: #be123c; }
      .p-badge.adv { background: var(--brand-teal-light, #E0F7FA); color: #006978; }
      .p-badge.clear { background: #dcfce7; color: #15803d; }
      .p-hero { padding: 15px 16px; border-radius: 16px; background: #FFFFFF; border: 1px solid #E6EEF5; box-shadow: 0 2px 8px rgba(13,43,78,0.04); margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
      .p-actions { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
      .p-act-btn { height: 40px; border-radius: 11px; border: 1px solid #E2E8F0; background: #FFFFFF; color: #0D2B4E; font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px; text-decoration: none; white-space: nowrap; }
      .p-act-btn.pay { background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF; }
      .p-act-btn.wa { background: #FFFFFF; border-color: #E2E8F0; color: #0D2B4E; }
      .pd-seg { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-bottom: 12px; }
      .pd-seg-btn {
        height: 38px; border-radius: 999px; border: 1px solid #E2E8F0;
        background: #FFFFFF; color: #0D2B4E;
        font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
      }
      .pd-seg-btn.active {
        background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF;
        box-shadow: 0 2px 8px rgba(13, 43, 78, 0.14);
      }
      .pd-bottom-bar {
        position: sticky; bottom: 0; left: 0; right: 0;
        background: rgba(244, 247, 250, 0.94);
        backdrop-filter: blur(6px);
        padding: 10px 16px 14px;
        border-top: 1px solid #E6EEF5;
        z-index: 10;
      }
      .pd-add-sale-btn {
        width: 100%; height: 46px; border: none; border-radius: 999px;
        background: #EA4C0F; color: #FFFFFF;
        font-family: inherit; font-size: 14px; font-weight: 700;
        display: inline-flex; align-items: center; justify-content: center; gap: 7px;
        box-shadow: 0 6px 16px rgba(234, 76, 15, 0.28);
        cursor: pointer;
      }
      .pd-add-sale-btn:active { transform: scale(0.98); }
      .stmt-box { background: #fff; border: 1px solid var(--brand-border, #DCECEF); border-radius: 16px; padding: 14px; }
      .stmt-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 8px; }
      .stmt-head h4 { margin: 0; font-size: 14px; color: var(--brand-navy, #062C54); }
      .stmt-dates { display: grid; grid-template-columns: 1fr 1fr auto; gap: 6px; margin-bottom: 10px; align-items: center; }
      .stmt-dates input[type="date"] { width: 100%; height: 36px; border-radius: 9px; border: 1px solid var(--brand-border, #DCECEF); padding: 0 6px; font-family: inherit; font-size: 11.5px; color: var(--brand-navy, #062C54); background: #f8fcfd; box-sizing: border-box; }
      .stmt-all-btn { height: 36px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--brand-border, #DCECEF); background: #fff; color: var(--brand-navy, #062C54); font-family: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; }
      .stmt-all-btn.active { background: var(--brand-navy, #062C54); color: #fff; border-color: var(--brand-navy, #062C54); }
      .stmt-older-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 7px 10px; border-radius: 9px; margin-bottom: 9px;
        background: #FFFBEB; border: 1px dashed #F59E0B;
        font-size: 11px; color: #92400E; font-weight: 600;
      }
      .stmt-older-btn {
        border: 1px solid #D97706; background: #fff; color: #B45309;
        border-radius: 7px; padding: 3px 9px; font-family: inherit;
        font-size: 10.5px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .stmt-kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 10px; }
      .stmt-kpi { background: var(--brand-bg, #F3F9FA); border-radius: 10px; padding: 7px 6px; text-align: center; }
      .stmt-kpi small { display: block; font-size: 10px; color: #64748b; }
      .stmt-kpi strong { font-size: 12px; color: var(--brand-navy, #062C54); }
      .stmt-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
      .stmt-table th { text-align: left; padding: 7px 4px; border-bottom: 1.5px solid var(--brand-border, #DCECEF); color: #64748b; font-size: 10.5px; font-weight: 600; }
      .stmt-table td { padding: 8px 4px; border-bottom: 1px solid #eef4f6; vertical-align: top; color: var(--brand-navy, #062C54); }
      .stmt-row-click { cursor: pointer; }
      .stmt-row-click:active td { background: #f0fafb; }
      .stmt-num { text-align: right !important; white-space: nowrap; }
      .stmt-del { background: none; border: none; color: #dc2626; font-size: 13px; padding: 0 2px; margin-left: 4px; cursor: pointer; }
      .stmt-foot-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; }
      .stmt-foot-btns.single { grid-template-columns: 1fr; }
      .stmt-pdf-btn { width: 100%; height: 42px; border-radius: 11px; border: none; background: var(--brand-navy, #062C54); color: #fff; font-family: inherit; font-size: 13px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px; }
      .stmt-pdf-btn:active { transform: scale(0.98); }
      .stmt-share { width: 100%; height: 42px; border-radius: 11px; border: none; background: #16a34a; color: #fff; font-family: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
      .p-edit-top { margin-left: auto; background: none; border: 1px solid var(--brand-border, #DCECEF); border-radius: 8px; padding: 5px 10px; font-family: inherit; font-size: 12px; font-weight: 600; color: var(--brand-navy, #062C54); cursor: pointer; }
      .p-note-sm { display: block; font-size: 11px; color: #64748b; margin-top: 4px; }

      /* Take Payment + Link Bills Modal */
      .p-modal-bg { position: fixed; inset: 0; background: rgba(6,44,84,0.52); display: flex; align-items: center; justify-content: center; z-index: 9999; padding: 14px; }
      .p-modal { width: 100%; max-width: 390px; max-height: 90vh; display: flex; flex-direction: column; background: #fff; border-radius: 18px; overflow: hidden; box-shadow: 0 20px 44px rgba(6,44,84,0.26); }
      .p-modal-head { padding: 15px 16px 12px; border-bottom: 1px solid var(--brand-border, #DCECEF); display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
      .p-modal-head h4 { margin: 0; font-size: 15.5px; color: var(--brand-navy, #062C54); font-weight: 700; }
      .p-modal-due { font-size: 11.5px; color: #be123c; font-weight: 600; margin-top: 3px; }
      .p-modal-due.clear { color: #15803d; }
      .p-modal-due.adv { color: #0e7490; }
      .p-modal-x { border: none; background: none; font-size: 19px; color: #64748b; cursor: pointer; padding: 0 2px; line-height: 1; }
      .p-modal-scroll { padding: 14px 16px; overflow-y: auto; flex: 1; }
      .p-modal-foot { padding: 11px 16px 14px; border-top: 1px solid var(--brand-border, #DCECEF); background: #fff; }
      .p-mod-input { width: 100%; height: 42px; padding: 0 12px; border-radius: 10px; border: 1.5px solid #cbd5e1; font-family: inherit; font-size: 14px; box-sizing: border-box; color: var(--brand-navy, #062C54); background: #fff; }
      #party-form .field input[type="text"],
      #party-form .field input[type="tel"],
      #party-form .field input[type="number"] {
        width: 100%; height: 42px; padding: 0 12px; border-radius: 10px;
        border: 1.5px solid #cbd5e1; font-family: inherit; font-size: 14px;
        box-sizing: border-box; color: var(--brand-navy, #0D2B4E); background: #fff;
      }
      #party-form .field input:focus {
        border-color: var(--brand-navy, #0D2B4E) !important;
        box-shadow: 0 0 0 3px rgba(13, 43, 78, 0.08) !important;
        outline: none !important;
      }
      .p-club-btn {
        margin-left: auto; border: 1.5px solid var(--brand-navy, #0D2B4E);
        background: #FFFFFF; color: var(--brand-navy, #0D2B4E);
        border-radius: 999px; padding: 5px 12px; font-family: inherit;
        font-size: 11.5px; font-weight: 700; cursor: pointer; white-space: nowrap; flex-shrink: 0;
      }
      .p-club-btn:active { background: #EFF6FF; transform: scale(0.96); }
      .cm-pick-row {
        display: flex; align-items: center; gap: 10px; padding: 9px 10px;
        border: 1px solid #E6EEF5; border-radius: 11px; margin-bottom: 7px;
        background: #FFFFFF; cursor: pointer;
      }
      .cm-pick-row.selected { border-color: #0088A3; background: #F0FAFB; }
      .cm-pick-row input[type="checkbox"] { width: 18px; height: 18px; accent-color: #0D2B4E; flex-shrink: 0; pointer-events: none; }
      .cm-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 7px; }
      .cm-chip {
        border: 1px solid #CBD5E1; background: #F8FAFC; color: #0D2B4E;
        border-radius: 999px; padding: 4px 10px; font-family: inherit;
        font-size: 11px; font-weight: 600; cursor: pointer;
      }
      .cm-chip.active { background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF; }
      .cm-chip.alt { background: #E6F4F7; border-color: #99E1EC; color: #006064; }
      .cm-summary-box {
        background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 11px;
        padding: 9px 11px; font-size: 11.5px; color: #92400E; line-height: 1.45; margin-top: 8px;
      }
      .cm-mode-tabs {
        display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 10px;
      }
      .cm-mode-tab {
        height: 35px; border-radius: 9px; border: 1.5px solid #DCECEF;
        background: #F8FCFD; color: #0D2B4E; font-family: inherit;
        font-size: 12px; font-weight: 700; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      }
      .cm-mode-tab.active {
        background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF;
      }
      .cm-sug-card {
        border: 1.5px solid #DCECEF; border-radius: 12px; padding: 10px 11px;
        margin-bottom: 9px; background: #FFFFFF; transition: border-color 0.14s ease, background 0.14s ease;
      }
      .cm-sug-card.is-bulk-on {
        border-color: #0088A3; background: #F7FCFD;
      }
      .cm-sug-card.is-diff-ph {
        border-color: #FDBA74;
      }
      .cm-sug-card.is-diff-ph.is-bulk-on {
        border-color: #EA580C; background: #FFFBF5;
      }
      .cm-sug-head {
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
        margin-bottom: 7px; cursor: pointer;
      }
      .cm-sug-head-l {
        display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0;
      }
      .cm-sug-head input[type="checkbox"] {
        width: 17px; height: 17px; accent-color: #0088A3; flex-shrink: 0; pointer-events: none;
      }
      .cm-sug-badge {
        font-size: 9.5px; font-weight: 700; padding: 2px 8px; border-radius: 999px;
        letter-spacing: 0.03em; white-space: nowrap;
      }
      .cm-sug-badge.phone { background: #DCFCE7; color: #15803D; }
      .cm-sug-badge.exact { background: #E0F2FE; color: #0369A1; }
      .cm-sug-badge.cut { background: #F3E8FF; color: #7E22CE; }
      .cm-sug-badge.typo { background: #FEF3C7; color: #B45309; }
      .cm-sug-badge.warn-ph { background: #FFE4E6; color: #BE123C; border: 1px solid #FDA4AF; }
      .cm-flt-bar {
        display: flex; gap: 5px; overflow-x: auto; padding-bottom: 4px; margin-bottom: 7px;
        scrollbar-width: none; -ms-overflow-style: none;
      }
      .cm-flt-bar::-webkit-scrollbar { display: none; }
      .cm-flt-chip {
        border: 1px solid #CBD5E1; background: #F8FAFC; color: #334155;
        border-radius: 999px; padding: 4px 10px; font-family: inherit;
        font-size: 10.5px; font-weight: 700; white-space: nowrap; cursor: pointer; flex-shrink: 0;
      }
      .cm-flt-chip.active {
        background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF;
      }
      .cm-qbar {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 7px 9px; margin-bottom: 9px; border-radius: 10px;
        background: #F1F7F9; border: 1px solid #DCECEF; flex-wrap: wrap;
      }
      .cm-qbar-btns { display: flex; gap: 5px; flex-wrap: wrap; }
      .cm-qbtn {
        border: 1px solid #99E1EC; background: #FFFFFF; color: #0D2B4E;
        border-radius: 7px; padding: 4px 8px; font-family: inherit;
        font-size: 10.5px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .cm-qbtn:active { transform: scale(0.96); background: #E0F7FA; }
      .cm-sug-item {
        display: flex; justify-content: space-between; align-items: center; gap: 8px;
        padding: 6px 4px; border-top: 1px dashed #E6EEF5; font-size: 12px;
        cursor: pointer; border-radius: 7px;
      }
      .cm-sug-item.is-off { opacity: 0.45; }
      .cm-sug-item input[type="checkbox"] {
        width: 16px; height: 16px; accent-color: #0D2B4E; flex-shrink: 0; pointer-events: none;
      }
      .cm-sug-acts {
        display: grid; grid-template-columns: 0.85fr 0.85fr 1.35fr; gap: 6px; margin-top: 8px;
      }
      .cm-sug-btn {
        height: 33px; border-radius: 9px; border: 1px solid #CBD5E1;
        background: #F8FAFC; color: #475569; font-family: inherit;
        font-size: 11px; font-weight: 700; cursor: pointer; white-space: nowrap; padding: 0 6px;
      }
      .cm-sug-btn.primary {
        background: #0D2B4E; border-color: #0D2B4E; color: #FFFFFF;
      }
      .cm-sug-btn.fast {
        background: #16A34A; border-color: #16A34A; color: #FFFFFF;
      }
      .cm-sug-btn:active { transform: scale(0.97); }
      .cm-prog-line {
        font-size: 11.5px; font-weight: 700; color: #0088A3; text-align: center;
        margin-bottom: 6px;
      }
      .p-amt-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
      .p-amt-head label { margin: 0 !important; font-size: 12px; font-weight: 600; color: #475569; }
      .p-link-toggle {
        border: 1.5px solid var(--brand-teal, #0097A7); background: var(--brand-teal-light, #E0F7FA);
        color: var(--brand-navy, #062C54); border-radius: 999px; padding: 5px 11px;
        font-family: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer;
        display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
      }
      .p-link-toggle.active { background: var(--brand-navy, #062C54); border-color: var(--brand-navy, #062C54); color: #fff; }
      .lb-box { margin-top: 10px; border: 1.5px solid var(--brand-border, #DCECEF); border-radius: 13px; background: #f8fcfd; overflow: hidden; }
      .lb-top { display: flex; justify-content: space-between; align-items: center; padding: 9px 11px; background: #eef6f8; border-bottom: 1px solid var(--brand-border, #DCECEF); gap: 8px; }
      .lb-top span { font-size: 11.5px; font-weight: 700; color: var(--brand-navy, #062C54); }
      .lb-selall { background: none; border: none; color: var(--brand-teal, #0097A7); font-family: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer; padding: 2px 4px; }
      .lb-list { max-height: 220px; overflow-y: auto; }
      .lb-row { display: grid; grid-template-columns: 24px 1fr auto; gap: 9px; align-items: center; padding: 10px 11px; border-bottom: 1px solid #e6f0f2; cursor: pointer; background: #fff; }
      .lb-row:last-child { border-bottom: none; }
      .lb-row.checked { background: #e8f8fa; }
      .lb-chk {
        width: 22px; height: 22px; border-radius: 6px; border: 2px solid #94a3b8;
        background: #fff; display: inline-flex; align-items: center; justify-content: center;
        font-size: 13px; font-weight: 800; color: #fff; transition: all 0.12s ease;
      }
      .lb-row.checked .lb-chk { background: var(--brand-teal, #0097A7); border-color: var(--brand-teal, #0097A7); }
      .lb-tok { font-size: 13.5px; font-weight: 700; color: var(--brand-navy, #062C54); }
      .lb-meta { font-size: 11px; color: #64748b; margin-top: 1px; }
      .lb-badge { display: inline-block; font-size: 9px; font-weight: 700; padding: 1px 6px; border-radius: 999px; margin-left: 4px; vertical-align: middle; }
      .lb-badge.UNPAID { background: #ffe4e6; color: #be123c; }
      .lb-badge.PARTIAL { background: #fef3c7; color: #b45309; }
      .lb-amt-col { text-align: right; white-space: nowrap; }
      .lb-due { font-size: 13.5px; font-weight: 700; color: #be123c; }
      .lb-of { font-size: 10px; color: #64748b; }
      .lb-alloc { font-size: 10px; font-weight: 700; color: #047857; margin-top: 2px; }
      .lb-summary { padding: 8px 11px; background: #eef6f8; border-top: 1px solid var(--brand-border, #DCECEF); font-size: 11.5px; font-weight: 600; color: var(--brand-navy, #062C54); line-height: 1.4; }
      .p-mode-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
      .p-mode-btn { height: 36px; border-radius: 9px; border: 1.5px solid var(--brand-border, #DCECEF); background: #fff; color: var(--brand-navy, #062C54); font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
      .p-mode-btn.active { background: var(--brand-navy, #062C54); border-color: var(--brand-navy, #062C54); color: #fff; }
      .p-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    `;
    document.head.appendChild(s);
  }

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function dateToYmd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function todayLocal() { return dateToYmd(new Date()); }
  function monthStartLocal() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; }
  function toYmd(val) {
    if (!val) return todayLocal();
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) return val.slice(0, 10);
    if (typeof val.toDate === 'function') return dateToYmd(val.toDate());
    if (val instanceof Date) return dateToYmd(val);
    return todayLocal();
  }
  function fmtDate(ymd) {
    const p = String(ymd || '').split('-').map(Number);
    if (p.length !== 3 || !p[0]) return ymd || '';
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
  }
  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function fmtRs(n) {
    return '₹ ' + Math.abs(round2(n)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  function waDigits(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    if (d.length === 10) return '91' + d;
    if (d.length > 10) return d;
    return '';
  }
  function canReceivePay() {
    if (window.AppRoles && typeof AppRoles.can === 'function') return AppRoles.can('receivePayment');
    return Boolean(window.AppUser && window.AppUser.role === 'Owner');
  }
  function canSendWa() {
    if (window.AppRoles && typeof AppRoles.can === 'function') return AppRoles.can('sendMessages');
    return Boolean(window.AppUser && window.AppUser.role === 'Owner');
  }
  const DEFAULT_REMIND_MSG = [
    'Hello *{name}*,',
    '',
    'This is a friendly reminder from *{shop}* regarding your pending balance of *{due}*.',
    '',
    'Unpaid Bills: {tokens}',
    'UPI ID: {upi}',
    '',
    'Please pay via the attached QR or UPI at your convenience. Thank you!'
  ].join('\n');
  function safeImgUrl(url) {
    const s = String(url || '').trim();
    if (s.startsWith('data:image/') || s.startsWith('https://')) return s;
    return '';
  }
  function getBrandingConfig() {
    let cached = {};
    try { cached = JSON.parse(localStorage.getItem('avm_shop_info') || '{}') || {}; } catch { cached = {}; }
    const b = window.AppBranding || {};
    return {
      shopName: b.shopName || cached.shopName || 'Professional Laundrywala',
      address: b.address || cached.address || '',
      phone: b.phone || cached.phone || '',
      upiId: typeof b.upiId === 'string' && b.upiId ? b.upiId : (cached.upiId || ''),
      remindMsgTemplate: (typeof b.remindMsgTemplate === 'string' && b.remindMsgTemplate.trim())
        ? b.remindMsgTemplate
        : ((typeof cached.remindMsgTemplate === 'string' && cached.remindMsgTemplate.trim()) ? cached.remindMsgTemplate : DEFAULT_REMIND_MSG),
      remindImage: typeof b.remindImage === 'string' && b.remindImage
        ? b.remindImage
        : (cached.remindImage || ''),
      remindShareMode: b.remindShareMode || cached.remindShareMode || 'COPY_IMAGE_DIRECT'
    };
  }
  function buildRemindWaText(party) {
    const b = getBrandingConfig();
    const bal = window.getPartyBalance(party.id);
    const unpaidBills = getUnpaidBillsForParty(party.id);
    const tokensList = unpaidBills.map(x => x.tokenNo ? caps(x.tokenNo) : '').filter(Boolean);
    const pName = caps(party.name || 'CUSTOMER');
    const dueStr = bal > 0.01 ? fmtRs(bal) : (bal < -0.01 ? `₹ 0 (Advance ${fmtRs(bal)})` : '₹ 0 (PAID)');
    const upiStr = String(b.upiId || '').trim();
    const addrStr = String(b.address || '').trim();

    let tpl = b.remindMsgTemplate || DEFAULT_REMIND_MSG;
    const vars = {
      name: pName,
      customer: pName,
      due: dueStr,
      balance: dueStr,
      amount: dueStr,
      unpaid_bills: String(unpaidBills.length),
      tokens: tokensList.join(', '),
      upi: upiStr,
      shop: b.shopName || 'Professional Laundrywala',
      phone: b.phone || '',
      address: addrStr,
      date: fmtDate(todayLocal())
    };
    let msg = tpl.replace(/\{\s*([a-zA-Z0-9_]+)\s*\}/g, (match, key) => {
      const k = String(key).toLowerCase();
      return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : match;
    });
    if (!tokensList.length) msg = msg.replace(/^\s*Unpaid\s+Bills\s*:\s*$/gim, '');
    if (!upiStr) msg = msg.replace(/^\s*UPI\s+ID\s*:\s*$/gim, '');
    if (!addrStr) msg = msg.replace(/^\s*Address\s*:\s*$/gim, '');
    return msg.replace(/\n{3,}/g, '\n\n').trim();
  }
  let _remImgCacheSrc = '';
  let _remImgCacheBlob = null;
  function dataUrlToPngBlob(src) {
    if (!src) return Promise.resolve(null);
    if (src === _remImgCacheSrc && _remImgCacheBlob) return Promise.resolve(_remImgCacheBlob);
    return new Promise((resolve) => {
      const img = new Image();
      if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth || img.width || 500;
          c.height = img.naturalHeight || img.height || 500;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((blob) => {
            if (blob) { _remImgCacheSrc = src; _remImgCacheBlob = blob; }
            resolve(blob || null);
          }, 'image/png');
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
  function openWhatsAppDirect(phone, messageText) {
    const wa = waDigits(phone);
    const txt = encodeURIComponent(messageText || '');
    if (!wa) {
      showToast('No phone saved — pick customer in WhatsApp');
      window.open(`https://wa.me/?text=${txt}`, '_blank', 'noopener');
    } else {
      window.open(`https://wa.me/${wa}?text=${txt}`, '_blank', 'noopener');
    }
  }
  async function sendPartyReminderWhatsApp(partyId) {
    if (!canSendWa()) {
      showToast('Owner access only');
      return;
    }
    const party = window.AppParties.find(p => p.id === partyId);
    if (!party) return;
    const b = getBrandingConfig();
    const phone = party.phone || '';
    const msgText = buildRemindWaText(party);
    const mode = b.remindShareMode || 'DIRECT_IMAGE_WHATSAPP';
    const imgSrc = safeImgUrl(b.remindImage || '');
    const nativeApi = window.AppNativeShare || null;
    const isNative = Boolean(nativeApi && typeof nativeApi.isNative === 'function' && nativeApi.isNative());
    const remTitle = `${b.shopName || 'Professional Laundrywala'} - Payment Reminder`;

    if (mode === 'DIRECT_TEXT') {
      openWhatsAppDirect(phone, msgText);
      return;
    }

    if (!imgSrc) {
      openWhatsAppDirect(phone, msgText);
      return;
    }

    if (mode === 'SHARE_SHEET') {
      showToast('Preparing reminder image...');
      try {
        const blob = await dataUrlToPngBlob(imgSrc);
        if (isNative && typeof nativeApi.shareFile === 'function') {
          const res = await nativeApi.shareFile({
            blob,
            dataUrl: blob ? undefined : imgSrc,
            fileName: 'Payment-Reminder-QR.png',
            title: remTitle,
            text: msgText,
            dialogTitle: 'Share Payment Reminder'
          });
          if (res.status === 'shared' || res.status === 'cancelled') return;
          if (res.status === 'missing_plugin') showToast('Rebuild APK to enable image share');
          else if (res.status === 'error') showToast(`Share failed: ${res.error}`);
        } else if (blob && typeof File === 'function' && navigator.share) {
          const file = new File([blob], 'Payment-Reminder-QR.png', { type: 'image/png' });
          const canFiles = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
          if (canFiles) {
            await navigator.share({ files: [file], title: remTitle, text: msgText });
            return;
          }
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
      openWhatsAppDirect(phone, msgText);
      return;
    }

    // DIRECT_IMAGE_WHATSAPP (or legacy COPY_IMAGE_DIRECT): Direct WhatsApp attach in APK!
    showToast('Preparing reminder QR...');
    try {
      const blob = await dataUrlToPngBlob(imgSrc);
      if (isNative && typeof nativeApi.shareWhatsApp === 'function') {
        const res = await nativeApi.shareWhatsApp({
          blob,
          dataUrl: blob ? undefined : imgSrc,
          fileName: 'Payment-Reminder-QR.png',
          mimeType: 'image/png',
          text: msgText,
          phone
        });
        if (res.status === 'shared' || res.status === 'cancelled') return;
        if (res.status === 'missing_plugin' && typeof nativeApi.shareFile === 'function') {
          const fb = await nativeApi.shareFile({
            blob,
            dataUrl: blob ? undefined : imgSrc,
            fileName: 'Payment-Reminder-QR.png',
            title: remTitle,
            text: msgText,
            dialogTitle: 'Share Payment Reminder'
          });
          if (fb.status === 'shared' || fb.status === 'cancelled') return;
        }
      }
      // Web browser fallback
      if (!isNative && blob && typeof File === 'function' && navigator.share) {
        const file = new File([blob], 'Payment-Reminder-QR.png', { type: 'image/png' });
        const canFiles = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
        if (canFiles) {
          await navigator.share({ files: [file], title: remTitle, text: msgText });
          return;
        }
      }
      let copiedImg = false;
      if (!isNative && blob && navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof ClipboardItem === 'function') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        copiedImg = true;
      }
      showToast(copiedImg ? 'QR copied! Paste & Send in WhatsApp' : 'Opening WhatsApp...');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
    openWhatsAppDirect(phone, msgText);
  }
  function tsMs(t) {
    if (!t || !t.createdAt) return 0;
    if (typeof t.createdAt.toMillis === 'function') return t.createdAt.toMillis();
    if (typeof t.createdAt.seconds === 'number') return t.createdAt.seconds * 1000;
    return Date.parse(toYmd(t.date || t.createdAt)) || 0;
  }
  function parseTokenNum(val) {
    const s = String(val == null ? '' : val).trim();
    if (!/^\d+$/.test(s)) return null;
    const n = parseInt(s, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  function deriveStatus(total, paid) {
    if (paid >= total - 0.01) return 'PAID';
    if (paid <= 0.01) return 'UNPAID';
    return 'PARTIAL';
  }
  function safeExpireAt(total, paid, status) {
    if (status === 'PAID' && Math.abs(round2(total - paid)) <= 0.01 && AppDB.getExpireAt) {
      return AppDB.getExpireAt('PAID');
    }
    return null;
  }
  function getUnlinkedAmount(payTxn) {
    if (!payTxn || payTxn.type !== 'PAYMENT') return 0;
    if (payTxn.unlinkedAmount != null) return round2(payTxn.unlinkedAmount);
    return round2(Number(payTxn.amount || 0) - Number(payTxn.linkedAmount || 0));
  }

  // Computes effective credits allocated from PAYMENT docs to bills without double-counting
  // (also safely handles manual edits/toggles or deleted bills)
  window.computeLinkedCredits = function (txnsList) {
    const list = Array.isArray(txnsList) ? txnsList : window.AppTxns;
    const billCap = {};
    const payEffective = {};
    const payReversed = {};
    const billLinkedUsed = {};

    list.forEach(t => {
      if (t.type !== 'PAYMENT') {
        billCap[t.id] = Math.max(0, round2(Number(t.paid || 0)));
        billLinkedUsed[t.id] = 0;
      }
    });

    const payments = list.filter(t => t.type === 'PAYMENT').slice().sort((a, b) => {
      const da = toYmd(a.date || a.createdAt);
      const db = toYmd(b.date || b.createdAt);
      if (da !== db) return da.localeCompare(db);
      return tsMs(a) - tsMs(b);
    });

    payments.forEach(p => {
      let eff = getUnlinkedAmount(p);
      let hadMismatch = false;
      if (Array.isArray(p.linkedBills) && p.linkedBills.length) {
        p.linkedBills.forEach(lb => {
          const applied = Math.max(0, round2(Number(lb.applied || 0)));
          if (applied <= 0.01) return;
          if (!Object.prototype.hasOwnProperty.call(billCap, lb.txnId)) {
            hadMismatch = true;
            return;
          }
          const take = Math.min(billCap[lb.txnId], applied);
          billCap[lb.txnId] = round2(billCap[lb.txnId] - take);
          billLinkedUsed[lb.txnId] = round2((billLinkedUsed[lb.txnId] || 0) + take);
          eff = round2(eff + take);
          if (take < applied - 0.01) hadMismatch = true;
        });
      }
      payEffective[p.id] = round2(eff);
      payReversed[p.id] = hadMismatch;
    });

    return { billLinkedUsed, payEffective, payReversed };
  };

  function getPartyTxns(partyId) {
    return window.AppTxns.filter(t => t.partyId === partyId);
  }

  function buildPartyStatsMaps() {
    const billCountMap = new Map();
    const balMap = new Map();
    const parties = window.AppParties || [];
    for (let i = 0; i < parties.length; i++) {
      const p = parties[i];
      if (p && p.id) balMap.set(p.id, Number(p.openingBalance || 0));
    }
    const txns = window.AppTxns || [];
    for (let i = 0; i < txns.length; i++) {
      const t = txns[i];
      if (!t || !t.partyId) continue;
      const pid = t.partyId;
      billCountMap.set(pid, (billCountMap.get(pid) || 0) + 1);
      const cur = balMap.get(pid) || 0;
      if (t.type === 'PAYMENT') balMap.set(pid, cur - getUnlinkedAmount(t));
      else balMap.set(pid, cur + Number(t.total || 0) - Number(t.paid || 0));
    }
    balMap.forEach((v, k) => balMap.set(k, round2(v)));
    return { billCountMap, balMap };
  }

  window.buildAllPartyBalancesMap = function () {
    return buildPartyStatsMaps().balMap;
  };

  window.getPartyBalance = function (partyId) {
    const party = window.AppParties.find(p => p.id === partyId);
    let bal = party ? Number(party.openingBalance || 0) : 0;
    getPartyTxns(partyId).forEach(t => {
      if (t.type === 'PAYMENT') bal -= getUnlinkedAmount(t);
      else bal += Number(t.total || 0) - Number(t.paid || 0);
    });
    return round2(bal);
  };

  // Shared atomic delete helper for PAYMENT entries (reverses linked bills cleanly)
  window.deletePaymentEntry = async function (txnId) {
    if (!AppDB.requireOnline()) return false;
    const pay = window.AppTxns.find(t => t.id === txnId);
    if (!pay || pay.type !== 'PAYMENT') return false;

    const linked = Array.isArray(pay.linkedBills) ? pay.linkedBills.filter(lb => lb && lb.txnId && Number(lb.applied || 0) > 0) : [];
    const msg = linked.length
      ? `Delete this payment (${fmtRs(pay.amount)})? Linked bill(s) will be marked unpaid/partial again.`
      : 'Delete this payment entry?';
    if (!confirm(msg)) return false;

    const role = (window.AppUser && window.AppUser.role) || 'Staff';
    const reopenedBills = [];
    try {
      const batch = AppDB.db.batch();
      if (linked.length) {
        linked.forEach(lb => {
          const bill = window.AppTxns.find(t => t.id === lb.txnId);
          if (!bill || bill.type === 'PAYMENT') return;
          const total = round2(bill.total || 0);
          const curPaid = round2(bill.paid || 0);
          const newPaid = Math.max(0, round2(curPaid - Number(lb.applied || 0)));
          const newBal = round2(total - newPaid);
          const newStatus = deriveStatus(total, newPaid);
          const nextMode = newPaid > 0.01 ? (bill.paymentMode || 'Cash') : 'Unpaid';
          const nextExp = safeExpireAt(total, newPaid, newStatus);
          batch.update(AppDB.collections.txns.doc(bill.id), {
            paid: newPaid,
            balance: newBal,
            status: newStatus,
            paymentMode: nextMode,
            expireAt: nextExp,
            updatedBy: role,
            updatedAt: AppDB.serverTimestamp()
          });
          reopenedBills.push({ ...bill, paid: newPaid, balance: newBal, status: newStatus, paymentMode: nextMode, expireAt: nextExp });
        });
      }
      batch.delete(AppDB.collections.txns.doc(txnId));
      await batch.commit();
      if (AppDB.txnsSync) {
        reopenedBills.forEach(rb => AppDB.txnsSync.upsertLocal(rb));
        AppDB.txnsSync.removeLocal(txnId);
      }
      if (window.AppCustomerDB) {
        if (typeof AppCustomerDB.syncOrder === 'function') {
          reopenedBills.forEach(rb => AppCustomerDB.syncOrder(rb));
        }
        if (typeof AppCustomerDB.deleteOrder === 'function') {
          AppCustomerDB.deleteOrder(txnId);
        }
      }
      showToast(linked.length ? 'Payment deleted & bills reopened' : 'Payment deleted');
      return true;
    } catch {
      showToast('Failed to delete payment');
      return false;
    }
  };

  function balMeta(bal) {
    if (bal > 0.01) return { cls: 'due', badge: 'DUE', label: 'To Receive' };
    if (bal < -0.01) return { cls: 'adv', badge: 'ADV', label: 'Advance' };
    return { cls: 'clear', badge: 'CLEAR', label: 'Settled' };
  }

  function mountContainer() {
    if (document.getElementById('customers-root')) return true;
    const partyPill = Array.from(document.querySelectorAll('.pill-btn'))
      .find(b => b.textContent.toLowerCase().includes('party'));
    const subId = partyPill && partyPill.dataset.subtab ? 'subtab-' + partyPill.dataset.subtab : null;
    const host = (subId && document.getElementById(subId)) ||
      document.querySelector('#subtab-party, #subtab-parties, #subtab-party-details');
    if (!host) return false;

    host.innerHTML = `
      <div id="customers-root">
        <div class="card p-summary">
          <div>
            <div class="p-sum-label">TOTAL TO RECEIVE</div>
            <div class="p-sum-val" id="p-total-due">₹ 0</div>
            <div class="p-sum-sub" id="p-total-count">0 Parties</div>
          </div>
          <button type="button" class="p-add-btn" id="p-add-btn">+ Add Party</button>
        </div>
        <div class="p-search-row">
          <input type="search" id="party-search" class="p-search" placeholder="Search name, phone or society/flat..." />
        </div>
        <div class="p-filters" id="party-filters" style="align-items:center;">
          <button type="button" class="f-chip active" data-pf="ALL">All</button>
          <button type="button" class="f-chip" data-pf="DUE">Due Only</button>
          <button type="button" class="f-chip" data-pf="CLEAR">Clear / Adv</button>
          <button type="button" class="p-club-btn" id="p-sync-pwa-btn" style="border-color:#0088A3;color:#006064;margin-left:auto;">☁ Sync PWA</button>
          <button type="button" class="p-club-btn" id="p-club-btn" style="margin-left:0;">⇄ Club</button>
        </div>
        <div id="party-list"></div>
      </div>
    `;

    document.getElementById('p-add-btn').onclick = () => {
      const sEl = document.getElementById('party-search');
      openPartyForm(null, sEl ? sEl.value.trim() : '');
    };
    const clubBtn = document.getElementById('p-club-btn');
    if (clubBtn) clubBtn.onclick = () => openClubPartiesModal();
    const syncPwaBtn = document.getElementById('p-sync-pwa-btn');
    if (syncPwaBtn) {
      const isOwner = window.AppUser && window.AppUser.role === 'Owner';
      if (!isOwner) syncPwaBtn.style.display = 'none';
      syncPwaBtn.onclick = async () => {
        if (!AppDB.requireOnline()) return;
        if (!window.AppCustomerDB || typeof AppCustomerDB.syncAllPartiesToCustomerDB !== 'function') {
          showToast('ProCustomer sync not available');
          return;
        }
        const total = (window.AppParties || []).filter(p => String(p.phone || '').replace(/\D/g, '').length >= 10).length;
        if (!total) { showToast('No customers with 10-digit phone to sync'); return; }
        if (!confirm(`Sync all ${total} customers with phone numbers to ProCustomer PWA?`)) return;
        syncPwaBtn.disabled = true;
        syncPwaBtn.textContent = 'Syncing...';
        try {
          const res = await AppCustomerDB.syncAllPartiesToCustomerDB(window.AppParties, (done, all) => {
            syncPwaBtn.textContent = `${done}/${all}`;
          });
          showToast(`Synced ${res.synced} customers to ProCustomer!`);
        } catch {
          showToast('Sync failed — check ProCustomer Firestore rules');
        } finally {
          syncPwaBtn.disabled = false;
          syncPwaBtn.textContent = '☁ Sync PWA';
        }
      };
    }
    document.getElementById('party-search').addEventListener('input', () => {
      clearTimeout(partySearchTimer);
      partySearchTimer = setTimeout(() => {
        partyDisplayLimit = PARTY_PAGE_SIZE;
        renderParties();
      }, 150);
    });
    document.getElementById('party-filters').addEventListener('click', (e) => {
      const chip = e.target.closest('.f-chip');
      if (!chip) return;
      partyFilter = chip.dataset.pf;
      partyDisplayLimit = PARTY_PAGE_SIZE;
      document.querySelectorAll('#party-filters .f-chip').forEach(b => b.classList.remove('active'));
      chip.classList.add('active');
      renderParties();
    });
    return true;
  }

  function renderParties() {
    if (!mountContainer()) return;
    const listEl = document.getElementById('party-list');
    const q = (document.getElementById('party-search').value || '').trim().toLowerCase();

    const { balMap } = buildPartyStatsMaps();
    let totalDue = 0;
    const enriched = window.AppParties.map(p => {
      const bal = balMap.get(p.id) || 0;
      if (bal > 0) totalDue += bal;
      return { ...p, bal };
    });

    document.getElementById('p-total-due').textContent = fmtRs(totalDue);
    document.getElementById('p-total-count').textContent = `${enriched.length} ${enriched.length === 1 ? 'Party' : 'Parties'}`;

    const filtered = enriched.filter(p => {
      if (partyFilter === 'DUE' && p.bal <= 0.01) return false;
      if (partyFilter === 'CLEAR' && p.bal > 0.01) return false;
      if (!q) return true;
      return (p.name || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.address || '').toLowerCase().includes(q) ||
        (p.flatNo || '').toLowerCase().includes(q) ||
        (p.area || '').toLowerCase().includes(q);
    });

    if (!filtered.length) {
      const rawQ = (document.getElementById('party-search').value || '').trim();
      listEl.innerHTML = `
        <div class="empty-state">
          <p>${enriched.length ? 'No matching parties' : 'No customers added yet'}</p>
          <small>${enriched.length ? 'Try a different search or filter' : 'Tap "+ Add Party" to add your first customer'}</small>
          ${rawQ ? `<button type="button" id="p-empty-add-typed" class="p-add-btn" style="margin-top:12px;">+ Add "${esc(caps(rawQ))}" as New Party</button>` : ''}
        </div>`;
      const eaBtn = document.getElementById('p-empty-add-typed');
      if (eaBtn) eaBtn.onclick = () => openPartyForm(null, rawQ);
      return;
    }

    const cashSvg = `<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg>`;
    const waSvg = `<svg viewBox="0 0 24 24"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;

    const visibleParties = filtered.slice(0, partyDisplayLimit);
    const remainingParties = filtered.length - visibleParties.length;
    const loadMoreBtnHtml = remainingParties > 0
      ? `<button type="button" class="p-load-more-btn" id="p-load-more-btn">Load ${Math.min(PARTY_PAGE_SIZE, remainingParties)} More (${remainingParties} remaining)</button>`
      : '';

    listEl.innerHTML = visibleParties.map(p => {
      const m = balMeta(p.bal);
      const subParts = [p.phone, p.address ? caps(p.address) : ''].filter(Boolean);
      return `
        <article class="card party-card" data-action="open-party" data-id="${esc(p.id)}">
          <div class="p-info">
            <div class="p-name">${esc(caps(p.name))}</div>
            <div class="p-sub">${subParts.length ? esc(subParts.join(' • ')) : 'No contact details'}</div>
          </div>
          <div class="p-right">
            <div class="p-icon-row">
              <button type="button" class="p-sq-btn is-pay" data-action="party-take-pay" data-id="${esc(p.id)}" title="Take Payment" aria-label="Take Payment">${cashSvg}</button>
              <button type="button" class="p-sq-btn is-wa txn-wa-only" data-action="party-remind-wa" data-id="${esc(p.id)}" title="Send Payment Reminder" aria-label="Send Payment Reminder">${waSvg}</button>
            </div>
            <div class="p-bal-wrap">
              <div class="p-bal ${m.cls}">${fmtRs(p.bal)}</div>
              <span class="p-badge ${m.cls}">${m.badge}</span>
            </div>
          </div>
        </article>`;
    }).join('') + loadMoreBtnHtml;

    const lmBtn = document.getElementById('p-load-more-btn');
    if (lmBtn) {
      lmBtn.onclick = () => {
        partyDisplayLimit += PARTY_PAGE_SIZE;
        renderParties();
      };
    }
  }

  const CLUB_IGNORED_KEY = 'avm_club_ignored_v1';

  function loadIgnoredClubKeys() {
    try {
      const arr = JSON.parse(localStorage.getItem(CLUB_IGNORED_KEY) || '[]');
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }
  function saveIgnoredClubKeys(set) {
    try { localStorage.setItem(CLUB_IGNORED_KEY, JSON.stringify(Array.from(set).slice(-300))); } catch {}
  }
  function clubGroupKey(ids) {
    return ids.slice().sort().join('|');
  }
  function normPartyPhone10(ph) {
    const d = String(ph || '').replace(/\D/g, '');
    return d.length >= 10 ? d.slice(-10) : '';
  }
  function normPartyNameClean(name) {
    return caps(name || '')
      .replace(/^(MR|MRS|MS|MISS|DR|SHREE|SHRI|SMT)\.?\s+/i, '')
      .replace(/[^A-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function consonantSkeleton(s) {
    return String(s || '').replace(/[AEIOU]/g, '').replace(/(.)\1+/g, '$1');
  }
  function levenshteinBounded(a, b, maxDist) {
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
  function checkPartyPairSimilarity(a, b) {
    if (a.phone10 && b.phone10 && a.phone10 === b.phone10) {
      return { match: true, reason: 'SAME PHONE', cls: 'phone', priority: 4 };
    }
    if (!a.clean || !b.clean) return { match: false };
    if (a.compact === b.compact) {
      return { match: true, reason: 'EXACT NAME', cls: 'exact', priority: 3 };
    }
    const diffPhones = Boolean(a.phone10 && b.phone10 && a.phone10 !== b.phone10);

    // Detect Vyapar truncated / cut-in-half names (e.g. "SHUBHAM KU" vs "SHUBHAM KULKARNI")
    // Never match numbered distinct people like "ANIKET TAPKIR" vs "ANIKET TAPKIR 2"
    if (!diffPhones) {
      const shorter = a.compact.length <= b.compact.length ? a : b;
      const longer = shorter === a ? b : a;
      if (shorter.compact.length >= 6 && longer.compact.length > shorter.compact.length && longer.compact.startsWith(shorter.compact)) {
        const tail = longer.compact.slice(shorter.compact.length);
        const isNumberedPerson = /^\d+$/.test(tail) || /^(NO)?\d+$/.test(tail);
        if (!isNumberedPerson && (shorter.words.length >= 2 || shorter.compact.length >= 10)) {
          return { match: true, reason: 'CUT NAME', cls: 'cut', priority: 2 };
        }
      }
    }

    // If both have different 10-digit phones, require very high name similarity to avoid false positives
    const maxLen = Math.max(a.compact.length, b.compact.length);
    if (maxLen < 4) return { match: false };
    const allowedDist = diffPhones ? 1 : (maxLen >= 7 ? 2 : 1);
    const dist = levenshteinBounded(a.compact, b.compact, allowedDist);
    const sim = 1 - (dist / maxLen);
    if (dist <= allowedDist && sim >= (diffPhones ? 0.88 : 0.80)) {
      // Never treat "NAME" vs "NAME 2" as a typo
      const aNoNum = a.compact.replace(/\d+$/, '');
      const bNoNum = b.compact.replace(/\d+$/, '');
      if (aNoNum === bNoNum && a.compact !== b.compact) return { match: false };
      return { match: true, reason: 'TYPO / SIMILAR', cls: 'typo', priority: 1 };
    }
    // Word-level typo match (e.g. "RAJESH PATIL" vs "RAJES PATIL")
    if (!diffPhones && a.words.length >= 2 && b.words.length >= 2 && a.words[0].length >= 3 && b.words[0].length >= 3) {
      const w0Dist = levenshteinBounded(a.words[0], b.words[0], 1);
      const w1Dist = levenshteinBounded(a.words[1], b.words[1], 1);
      if (w0Dist <= 1 && w1Dist <= 1 && (w0Dist + w1Dist) <= 2) {
        if (a.words.length === b.words.length) {
          return { match: true, reason: 'TYPO / SIMILAR', cls: 'typo', priority: 1 };
        }
      }
    }
    return { match: false };
  }

  function findSimilarPartyGroups(allParties, ignoredKeys) {
    const n = allParties.length;
    if (n < 2) return [];

    const meta = allParties.map((p, idx) => {
      const clean = normPartyNameClean(p.name);
      const compact = clean.replace(/\s+/g, '');
      const words = clean ? clean.split(' ') : [];
      return {
        idx,
        party: p,
        phone10: normPartyPhone10(p.phone),
        clean,
        compact,
        words
      };
    });

    // Build fast candidate buckets so even 4,000+ parties scan in < 40ms
    const buckets = new Map();
    const addBucket = (k, idx) => {
      if (!k) return;
      let arr = buckets.get(k);
      if (!arr) { arr = []; buckets.set(k, arr); }
      arr.push(idx);
    };

    meta.forEach((m, i) => {
      if (m.phone10) addBucket('P:' + m.phone10, i);
      if (m.compact) {
        addBucket('N:' + m.compact, i);
        if (m.words[0] && m.words[0].length >= 3) {
          addBucket('W0:' + m.words[0], i);
          addBucket('W3:' + m.words[0].slice(0, 3), i);
          const sk = consonantSkeleton(m.words[0]).slice(0, 4);
          if (sk.length >= 2) addBucket('SK:' + sk, i);
        }
        if (m.compact.length >= 6) {
          addBucket('P6:' + m.compact.slice(0, 6), i);
        }
        if (m.compact.length >= 4) {
          addBucket('S3:' + m.compact.slice(-3), i);
        }
      }
    });

    // Union-Find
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
      const maxBucket = (bKey.startsWith('P:') || bKey.startsWith('N:') || bKey.startsWith('W0:')) ? 400 : 160;
      if (idxs.length < 2 || idxs.length > maxBucket) return;
      for (let a = 0; a < idxs.length; a++) {
        for (let b = a + 1; b < idxs.length; b++) {
          const i = idxs[a], j = idxs[b];
          const pairKey = i < j ? (i * n + j) : (j * n + i);
          if (checkedPairs.has(pairKey)) continue;
          checkedPairs.add(pairKey);

          const res = checkPartyPairSimilarity(meta[i], meta[j]);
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
      g.push(meta[i].party);
    }

    const groups = [];
    groupsMap.forEach((members, root) => {
      if (members.length < 2) return;
      const gKey = clubGroupKey(members.map(p => p.id));
      if (ignoredKeys && ignoredKeys.has(gKey)) return;
      const info = rootReason.get(root) || { reason: 'TYPO / SIMILAR', cls: 'typo', priority: 1 };
      const distinctPhones = new Set(members.map(p => normPartyPhone10(p.phone)).filter(Boolean));
      const hasDiffPhones = distinctPhones.size > 1;
      const isSafe = !hasDiffPhones && (info.cls === 'phone' || info.cls === 'exact');
      groups.push({
        key: gKey,
        members,
        reason: info.reason,
        cls: info.cls,
        priority: info.priority,
        hasDiffPhones,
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

  function pickPrimaryParty(members, billCountMap = null) {
    const getCnt = (id) => billCountMap ? (billCountMap.get(id) || 0) : getPartyTxns(id).length;
    return members.slice().sort((a, b) => {
      const bDiff = getCnt(b.id) - getCnt(a.id);
      if (bDiff !== 0) return bDiff;
      const pDiff = (normPartyPhone10(b.phone) ? 1 : 0) - (normPartyPhone10(a.phone) ? 1 : 0);
      if (pDiff !== 0) return pDiff;
      const pcDiff = (b.proCustomerProfileId ? 1 : 0) - (a.proCustomerProfileId ? 1 : 0);
      if (pcDiff !== 0) return pcDiff;
      return String(b.name || '').trim().length - String(a.name || '').trim().length;
    })[0];
  }

  function computeMergedPartyFields(members, override = null, billCountMap = null) {
    const primary = pickPrimaryParty(members, billCountMap);
    const dups = members.filter(p => p.id !== primary.id);

    if (override) {
      return {
        primary,
        dups,
        name: caps(override.name || primary.name || '').trim(),
        phone: String(override.phone || '').trim(),
        address: caps(override.address || '').trim(),
        flatNo: caps(override.flatNo != null ? override.flatNo : (members.map(p => p.flatNo).find(Boolean) || '')).trim(),
        area: caps(override.area != null ? override.area : (members.map(p => p.area).find(Boolean) || '')).trim(),
        openingBalance: Number.isFinite(Number(override.openingBalance)) ? round2(override.openingBalance) : 0,
        notes: caps(override.notes || '').trim()
      };
    }

    // Pick longest clean name (e.g. full "SHUBHAM KULKARNI" beats truncated "SHUBHAM KU")
    const sortedNames = members
      .map(p => caps(p.name || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const mName = sortedNames[0] || caps(primary.name || '').trim();

    // Preserve primary phone + save any alternate distinct phone(s) in Notes automatically
    const seenPh10 = new Set();
    const distinctPhones = [];
    [primary, ...dups].forEach(p => {
      const rawPh = String(p.phone || '').trim();
      const ph10 = normPartyPhone10(rawPh);
      if (!rawPh) return;
      const k = ph10 || rawPh;
      if (seenPh10.has(k)) return;
      seenPh10.add(k);
      distinctPhones.push(rawPh);
    });
    const mPhone = distinctPhones[0] || '';
    const extraPhones = distinctPhones.slice(1);

    const sortedAddrs = members
      .map(p => caps(p.address || '').trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const mAddr = sortedAddrs[0] || '';
    const mFlat = caps(members.map(p => p.flatNo).find(Boolean) || '').trim();
    const mArea = caps(members.map(p => p.area).find(Boolean) || '').trim();
    const mOpen = round2(members.reduce((s, p) => s + (Number(p.openingBalance) || 0), 0));

    const baseNotes = Array.from(new Set(members.map(p => caps(p.notes || '').trim()).filter(Boolean))).join(' | ');
    const missingAlt = extraPhones.filter(ph => !baseNotes.includes(ph));
    const mNotes = missingAlt.length
      ? [baseNotes, `ALT PH: ${missingAlt.join(', ')}`].filter(Boolean).join(' | ')
      : baseNotes;

    return { primary, dups, name: mName, phone: mPhone, address: mAddr, flatNo: mFlat, area: mArea, openingBalance: mOpen, notes: mNotes };
  }

  function withMergeTimeout(promise, ms, label) {
    let timer = null;
    const tp = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`${label || 'Firestore'} timed out — check internet or Firebase quota`);
        err.code = 'timeout';
        reject(err);
      }, ms);
    });
    return Promise.race([promise, tp]).finally(() => { if (timer) clearTimeout(timer); });
  }

  // Ultra-reliable Wave-by-Wave Merge Engine (15 groups per atomic wave).
  // Each wave commits primary updates + bill moves + duplicate deletes TOGETHER and persists locally immediately,
  // so bulk clubbing 100+ groups is fast, never freezes the UI, and never loses progress on flaky networks.
  async function executeMergeGroups(groupSpecs, onProgress) {
    if (!AppDB.requireOnline()) return null;
    const specs = (groupSpecs || []).filter(s => s && Array.isArray(s.members) && s.members.length >= 2);
    if (!specs.length) return { groupsMerged: 0, partiesRemoved: 0, billsMoved: 0, lastPrimaryId: '' };

    const { billCountMap } = buildPartyStatsMaps();
    const WAVE_SIZE = 15;
    let groupsDone = 0;
    let totalPartiesRemoved = 0;
    let totalBillsMoved = 0;
    let lastPrimaryId = '';
    const allDeletedIds = [];
    const allUpdatedPrimariesForPwa = [];
    const allDeletedObjsForPwa = [];

    for (let wStart = 0; wStart < specs.length; wStart += WAVE_SIZE) {
      const waveSpecs = specs.slice(wStart, wStart + WAVE_SIZE);
      const waveEnd = Math.min(specs.length, wStart + waveSpecs.length);
      if (typeof onProgress === 'function') {
        onProgress(`Clubbing ${wStart + 1}–${waveEnd} of ${specs.length} groups...`);
      }

      const writeOps = [];
      const deleteIds = [];
      const deleteObjs = [];
      const updatedPrimaries = [];
      const targetByPartyId = new Map();

      waveSpecs.forEach(spec => {
        const m = computeMergedPartyFields(spec.members, spec.override || null, billCountMap);
        if (!m.name) return;
        lastPrimaryId = m.primary.id;

        writeOps.push({
          ref: AppDB.collections.parties.doc(m.primary.id),
          data: {
            name: m.name,
            phone: m.phone,
            address: m.address,
            flatNo: m.flatNo,
            area: m.area,
            openingBalance: m.openingBalance,
            notes: m.notes,
            updatedAt: AppDB.serverTimestamp()
          }
        });
        updatedPrimaries.push({
          ...m.primary,
          name: m.name,
          phone: m.phone,
          address: m.address,
          flatNo: m.flatNo,
          area: m.area,
          openingBalance: m.openingBalance,
          notes: m.notes
        });
        spec.members.forEach(p => {
          targetByPartyId.set(p.id, {
            partyId: m.primary.id,
            partyName: m.name,
            partyPhone: m.phone
          });
        });
        m.dups.forEach(d => {
          deleteIds.push(d.id);
          deleteObjs.push(d);
        });
      });

      // Fetch linked bills ONLY for this wave's parties (in chunks of 10, parallel)
      const wavePartyIds = Array.from(targetByPartyId.keys());
      const inChunks = [];
      for (let i = 0; i < wavePartyIds.length; i += 10) {
        inChunks.push(wavePartyIds.slice(i, i + 10));
      }
      const seenTx = new Set();
      const localTxnUpdates = [];
      if (inChunks.length) {
        const snaps = await withMergeTimeout(
          Promise.all(inChunks.map(chunk => AppDB.collections.txns.where('partyId', 'in', chunk).get())),
          20000,
          'Bill lookup'
        );
        snaps.forEach(sn => {
          sn.docs.forEach(d => {
            if (seenTx.has(d.id)) return;
            seenTx.add(d.id);
            const td = d.data() || {};
            const tgt = targetByPartyId.get(td.partyId);
            if (!tgt) return;
            writeOps.push({
              ref: d.ref,
              data: {
                partyId: tgt.partyId,
                partyName: tgt.partyName,
                partyPhone: tgt.partyPhone,
                updatedAt: AppDB.serverTimestamp()
              }
            });
            localTxnUpdates.push({
              id: d.id,
              partyId: tgt.partyId,
              partyName: tgt.partyName,
              partyPhone: tgt.partyPhone
            });
          });
        });
      }

      // Combine updates + deletes into small atomic Firestore batches (<= 300 ops each) with timeout
      const allBatchOps = [
        ...writeOps.map(op => ({ kind: 'set', ref: op.ref, data: op.data })),
        ...deleteIds.map(did => ({ kind: 'del', ref: AppDB.collections.parties.doc(did) }))
      ];
      for (let i = 0; i < allBatchOps.length; i += 300) {
        const chunk = allBatchOps.slice(i, i + 300);
        const batch = AppDB.db.batch();
        chunk.forEach(op => {
          if (op.kind === 'set') batch.set(op.ref, op.data, { merge: true });
          else batch.delete(op.ref);
        });
        await withMergeTimeout(batch.commit(), 25000, 'Save batch');
      }

      // Immediately update local IndexedDB cache for THIS completed wave
      const dupSet = new Set(deleteIds);
      if (AppDB.partiesSync) {
        deleteIds.forEach(did => AppDB.partiesSync.removeLocal(did));
        updatedPrimaries.forEach(p => AppDB.partiesSync.upsertLocal(p));
      } else {
        const updById = new Map(updatedPrimaries.map(p => [p.id, p]));
        window.AppParties = (window.AppParties || [])
          .filter(p => !dupSet.has(p.id))
          .map(p => updById.get(p.id) || p);
      }

      if (localTxnUpdates.length) {
        const txUpdMap = new Map(localTxnUpdates.map(u => [u.id, u]));
        (window.AppTxns || []).slice().forEach(t => {
          const u = txUpdMap.get(t.id);
          if (u) {
            const merged = { ...t, partyId: u.partyId, partyName: u.partyName, partyPhone: u.partyPhone };
            if (AppDB.txnsSync) AppDB.txnsSync.upsertLocal(merged);
            else Object.assign(t, merged);
          }
        });
      }

      groupsDone += waveSpecs.length;
      totalPartiesRemoved += deleteIds.length;
      totalBillsMoved += localTxnUpdates.length;
      deleteIds.forEach(did => allDeletedIds.push(did));
      updatedPrimaries.forEach(p => allUpdatedPrimariesForPwa.push(p));
      deleteObjs.forEach(d => allDeletedObjsForPwa.push(d));

      if (typeof onProgress === 'function') {
        onProgress(`Done ${groupsDone} / ${specs.length} groups (${totalPartiesRemoved} merged)...`);
      }
      // Yield 20ms to browser UI thread between waves so Android WebView stays responsive
      if (wStart + WAVE_SIZE < specs.length) {
        await new Promise(r => setTimeout(r, 20));
      }
    }

    // Best-effort single sync_deletes log update (non-blocking) so other phones clear deleted parties from IndexedDB
    if (allDeletedIds.length) {
      (async () => {
        try {
          const sdRef = AppDB.collections.meta.doc('sync_deletes');
          const sdDoc = await sdRef.get();
          const prevLog = (sdDoc.exists && Array.isArray(sdDoc.data().log)) ? sdDoc.data().log : [];
          const nowMs = Date.now();
          const delSet = new Set(allDeletedIds);
          const mergedLog = prevLog.filter(x => x && !(x.c === 'parties' && delSet.has(x.id)));
          allDeletedIds.forEach(did => mergedLog.push({ c: 'parties', id: did, at: nowMs }));
          sdRef.set({ log: mergedLog.slice(-220), updatedAt: AppDB.serverTimestamp() }, { merge: true }).catch(() => {});
        } catch {}
      })();
    }

    // Sync to ProCustomer PWA gently in background (non-blocking)
    if (window.AppCustomerDB) {
      if (typeof AppCustomerDB.syncParty === 'function') {
        allUpdatedPrimariesForPwa.forEach(p => {
          if (normPartyPhone10(p.phone)) AppCustomerDB.syncParty(p);
        });
      }
      if (typeof AppCustomerDB.deleteParty === 'function') {
        allDeletedObjsForPwa.forEach(d => AppCustomerDB.deleteParty(d.id, d.proCustomerProfileId));
      }
    }

    if (!clubModalOpen) renderParties();
    return {
      groupsMerged: groupsDone,
      partiesRemoved: totalPartiesRemoved,
      billsMoved: totalBillsMoved,
      lastPrimaryId
    };
  }

  function openClubPartiesModal(preselectIds = []) {
    const canMerge = window.AppRoles
      ? (AppRoles.can('editParty') && AppRoles.can('deleteParty'))
      : (window.AppUser && window.AppUser.role === 'Owner');
    if (!canMerge) {
      showToast('Permission denied');
      return;
    }

    const selectedIds = new Set(preselectIds.filter(Boolean));
    const ignoredKeys = loadIgnoredClubKeys();
    let allParties = [];
    let autoGroups = [];
    let billCountMap = new Map();
    let balMap = new Map();
    const groupCheckedMap = new Map(); // group.key -> Set of member party IDs checked inside card
    const bulkSelectedKeys = new Set(); // group.keys selected for 1-tap bulk club
    let bulkInitialized = false;
    let autoFilter = 'ALL'; // ALL | SAFE | DIFF_PH | CUT_TYPO
    let autoSearchQ = '';
    let searchQ = '';
    let autoRenderLimit = 60;
    let manualRenderLimit = 60;
    let isMergingNow = false;
    let progressMsg = '';

    function refreshGroupsFromStore(resetBulkDefaults = false) {
      const stats = buildPartyStatsMaps();
      billCountMap = stats.billCountMap;
      balMap = stats.balMap;
      allParties = (window.AppParties || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      autoGroups = findSimilarPartyGroups(allParties, ignoredKeys);
      const validKeys = new Set(autoGroups.map(g => g.key));
      Array.from(bulkSelectedKeys).forEach(k => { if (!validKeys.has(k)) bulkSelectedKeys.delete(k); });
      if (!bulkInitialized || resetBulkDefaults) {
        bulkInitialized = true;
        bulkSelectedKeys.clear();
        // Auto-tick ONLY safe exact/same-phone groups by default; keep DIFF PHONES & CUT/TYPO unchecked until user approves
        autoGroups.forEach(g => {
          if (g.isSafe) bulkSelectedKeys.add(g.key);
        });
      }
    }

    refreshGroupsFromStore(true);
    if (allParties.length < 2) {
      showToast('Need at least 2 customers to club');
      return;
    }

    const getGroupCheckedSet = (grp) => {
      if (!groupCheckedMap.has(grp.key)) {
        groupCheckedMap.set(grp.key, new Set(grp.members.map(p => p.id)));
      }
      return groupCheckedMap.get(grp.key);
    };

    let step1Mode = (selectedIds.size > 0 || !autoGroups.length) ? 'MANUAL' : 'AUTO';

    clubModalOpen = true;
    const bg = document.createElement('div');
    bg.className = 'p-modal-bg';
    bg.innerHTML = `<div class="p-modal" id="cm-modal-box"></div>`;
    document.body.appendChild(bg);
    const close = () => {
      if (isMergingNow) return;
      clubModalOpen = false;
      bg.remove();
      renderParties();
    };
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });

    function getReadyBulkGroups() {
      return autoGroups.filter(g => {
        if (!bulkSelectedKeys.has(g.key)) return false;
        const chkSet = getGroupCheckedSet(g);
        return g.members.filter(p => chkSet.has(p.id)).length >= 2;
      });
    }

    function updateAutoCountersInPlace() {
      const box = bg.querySelector('#cm-modal-box');
      if (!box) return;
      const ready = getReadyBulkGroups();
      const cntEl = box.querySelector('#cm-chk-cnt');
      if (cntEl) cntEl.textContent = `${ready.length} group${ready.length === 1 ? '' : 's'} checked`;
      const bulkBtn = box.querySelector('#cm-bulk-run');
      if (bulkBtn) {
        const dis = ready.length === 0 || isMergingNow;
        bulkBtn.disabled = dis;
        bulkBtn.style.opacity = dis ? '0.5' : '1';
        bulkBtn.textContent = isMergingNow
          ? 'Clubbing...'
          : `Bulk Club ${ready.length} Group${ready.length === 1 ? '' : 's'}`;
      }
    }

    function renderStep1(preserveScroll = false) {
      const box = bg.querySelector('#cm-modal-box');
      const prevScrollEl = box ? box.querySelector('.p-modal-scroll') : null;
      const savedScrollTop = (preserveScroll && prevScrollEl) ? prevScrollEl.scrollTop : 0;

      const modeTabsHtml = `
        <div class="cm-mode-tabs">
          <button type="button" class="cm-mode-tab ${step1Mode === 'AUTO' ? 'active' : ''}" id="cm-tab-auto">Auto (${autoGroups.length})</button>
          <button type="button" class="cm-mode-tab ${step1Mode === 'MANUAL' ? 'active' : ''}" id="cm-tab-manual">Manual Select</button>
        </div>`;

      if (step1Mode === 'AUTO') {
        const safeCount = autoGroups.filter(g => g.isSafe).length;
        const diffPhCount = autoGroups.filter(g => g.hasDiffPhones).length;
        const cutTypoCount = autoGroups.filter(g => g.cls === 'cut' || g.cls === 'typo').length;

        const aq = autoSearchQ.trim().toLowerCase();
        const visibleGroups = autoGroups.filter(g => {
          if (autoFilter === 'SAFE' && !g.isSafe) return false;
          if (autoFilter === 'DIFF_PH' && !g.hasDiffPhones) return false;
          if (autoFilter === 'CUT_TYPO' && g.cls !== 'cut' && g.cls !== 'typo') return false;
          if (!aq) return true;
          return g.members.some(p =>
            (p.name || '').toLowerCase().includes(aq) ||
            (p.phone || '').toLowerCase().includes(aq)
          );
        });

        const readyBulkGroups = getReadyBulkGroups();
        const shownSlice = visibleGroups.slice(0, autoRenderLimit);
        const remainingGroups = visibleGroups.length - shownSlice.length;

        const filterChipsHtml = autoGroups.length ? `
          <div class="cm-flt-bar" id="cm-flt-bar">
            <button type="button" class="cm-flt-chip ${autoFilter === 'ALL' ? 'active' : ''}" data-af="ALL">All (${autoGroups.length})</button>
            <button type="button" class="cm-flt-chip ${autoFilter === 'SAFE' ? 'active' : ''}" data-af="SAFE">Safe Exact (${safeCount})</button>
            <button type="button" class="cm-flt-chip ${autoFilter === 'DIFF_PH' ? 'active' : ''}" data-af="DIFF_PH">⚠ Diff Phones (${diffPhCount})</button>
            <button type="button" class="cm-flt-chip ${autoFilter === 'CUT_TYPO' ? 'active' : ''}" data-af="CUT_TYPO">Cut / Typos (${cutTypoCount})</button>
          </div>
          <input type="search" id="cm-auto-search" class="p-mod-input" placeholder="Search detected duplicates..." value="${esc(autoSearchQ)}" style="height:37px;font-size:12.5px;margin-bottom:8px;" />
          <div class="cm-qbar">
            <span id="cm-chk-cnt" style="font-size:11px;font-weight:700;color:#0D2B4E;">${readyBulkGroups.length} group${readyBulkGroups.length === 1 ? '' : 's'} checked</span>
            <div class="cm-qbar-btns">
              <button type="button" class="cm-qbtn" id="cm-sel-safe">Safe (${safeCount})</button>
              <button type="button" class="cm-qbtn" id="cm-sel-20">Pick 20</button>
              <button type="button" class="cm-qbtn" id="cm-sel-vis">All Shown</button>
              <button type="button" class="cm-qbtn" id="cm-sel-none">Clear</button>
            </div>
          </div>` : '';

        const bodyHtml = shownSlice.length
          ? shownSlice.map((grp) => {
              const gIdx = autoGroups.indexOf(grp);
              const chkSet = getGroupCheckedSet(grp);
              const selCnt = grp.members.filter(p => chkSet.has(p.id)).length;
              const isBulkOn = bulkSelectedKeys.has(grp.key) && selCnt >= 2;
              const multiHint = grp.members.length > 2
                ? `<div style="font-size:10.5px;color:#0088A3;font-weight:600;margin-bottom:5px;">Tap parties below to pick which ones club together</div>`
                : '';
              const diffPhHint = grp.hasDiffPhones
                ? `<div style="font-size:10.5px;color:#BE123C;font-weight:600;margin-bottom:5px;">2 different numbers — tick only if same person (2nd number saved in Notes)</div>`
                : '';
              return `
              <div class="cm-sug-card ${isBulkOn ? 'is-bulk-on' : ''} ${grp.hasDiffPhones ? 'is-diff-ph' : ''}" data-card-g="${gIdx}">
                <div class="cm-sug-head" data-bulk-tog="${gIdx}">
                  <div class="cm-sug-head-l">
                    <input type="checkbox" class="cm-head-chk" ${isBulkOn ? 'checked' : ''} />
                    <span class="cm-sug-badge ${grp.cls}">${esc(grp.reason)}</span>
                    ${grp.hasDiffPhones ? `<span class="cm-sug-badge warn-ph">⚠ DIFF PHONES</span>` : ''}
                  </div>
                  <span class="cm-card-cnt" style="font-size:10.5px;color:#64748B;font-weight:600;white-space:nowrap;">${selCnt}/${grp.members.length}</span>
                </div>
                ${diffPhHint}
                ${multiHint}
                ${grp.members.map(p => {
                  const isChk = chkSet.has(p.id);
                  const txCnt = billCountMap.get(p.id) || 0;
                  const bal = balMap.get(p.id) || 0;
                  const sub = [p.phone || 'No phone', `${txCnt} bill${txCnt === 1 ? '' : 's'}`].filter(Boolean).join(' • ');
                  return `
                    <div class="cm-sug-item ${isChk ? '' : 'is-off'}" data-sug-g="${gIdx}" data-sug-pid="${esc(p.id)}">
                      <input type="checkbox" ${isChk ? 'checked' : ''} />
                      <div style="min-width:0;flex:1;">
                        <div style="font-weight:700;color:#0D2B4E;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(caps(p.name))}</div>
                        <div style="font-size:10.5px;color:#64748B;">${esc(sub)}</div>
                      </div>
                      ${bal > 0.01 ? `<span style="font-size:11px;font-weight:700;color:#BE123C;white-space:nowrap;">Due ${fmtRs(bal)}</span>` : ''}
                    </div>`;
                }).join('')}
                <div class="cm-sug-acts">
                  <button type="button" class="cm-sug-btn" data-sug-ign="${gIdx}" ${isMergingNow ? 'disabled' : ''}>Ignore</button>
                  <button type="button" class="cm-sug-btn" data-sug-rev="${gIdx}" ${(selCnt < 2 || isMergingNow) ? 'disabled style="opacity:0.45;"' : ''}>Edit ›</button>
                  <button type="button" class="cm-sug-btn fast" data-sug-fast="${gIdx}" ${(selCnt < 2 || isMergingNow) ? 'disabled style="opacity:0.45;"' : ''}>✓ 1-Tap Club</button>
                </div>
              </div>`;
            }).join('') + (remainingGroups > 0
              ? `<button type="button" id="cm-auto-more" style="width:100%;height:38px;border-radius:10px;border:1.5px solid #CBD5E1;background:#F8FAFC;color:#0D2B4E;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;margin-top:4px;">Show ${Math.min(60, remainingGroups)} more (${remainingGroups} remaining)</button>`
              : '')
          : `<div style="text-align:center;color:#64748B;padding:24px 10px;font-size:12.5px;">
               <div style="font-weight:700;color:#0D2B4E;margin-bottom:4px;">${autoGroups.length ? 'No groups in this filter' : 'No duplicates found!'}</div>
               <div>${autoGroups.length ? 'Try switching filter or clearing search.' : 'All party names & phones look distinct, or use Manual Select.'}</div>
             </div>`;

        const resetIgnoredHtml = ignoredKeys.size > 0
          ? `<div style="text-align:center;margin-top:6px;"><button type="button" id="cm-reset-ign" style="background:none;border:none;color:#0088A3;font-family:inherit;font-size:11.5px;font-weight:700;cursor:pointer;text-decoration:underline;">Show ${ignoredKeys.size} ignored suggestion${ignoredKeys.size === 1 ? '' : 's'}</button></div>`
          : '';

        const prevAutoFocus = document.activeElement && document.activeElement.id === 'cm-auto-search';
        const prevPos = prevAutoFocus ? document.activeElement.selectionStart : null;
        const bulkDisabled = readyBulkGroups.length === 0 || isMergingNow;

        box.innerHTML = `
          <div class="p-modal-head">
            <div>
              <h4>Club / Merge Customers</h4>
              <div class="p-modal-due clear" style="color:#475569;">Tick groups to bulk club, or use 1-Tap Club on any card</div>
            </div>
            <button type="button" class="p-modal-x" id="cm-x">✕</button>
          </div>
          <div class="p-modal-scroll">
            ${modeTabsHtml}
            ${filterChipsHtml}
            ${bodyHtml}
            ${resetIgnoredHtml}
          </div>
          <div class="p-modal-foot">
            ${progressMsg ? `<div class="cm-prog-line">${esc(progressMsg)}</div>` : ''}
            <div class="mod-actions" style="margin-top:0;">
              <button type="button" class="btn-danger" id="cm-cancel" style="border-color:#cbd5e1;color:#475569;flex:0.65;" ${isMergingNow ? 'disabled' : ''}>Close</button>
              <button type="button" class="btn-primary" id="cm-bulk-run" style="flex:1.5;${bulkDisabled ? 'opacity:0.5;' : ''}" ${bulkDisabled ? 'disabled' : ''}>
                ${isMergingNow ? 'Clubbing...' : `Bulk Club ${readyBulkGroups.length} Group${readyBulkGroups.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        `;

        if (preserveScroll) {
          const newScrollEl = box.querySelector('.p-modal-scroll');
          if (newScrollEl) newScrollEl.scrollTop = savedScrollTop;
        }

        box.querySelector('#cm-x').onclick = close;
        box.querySelector('#cm-cancel').onclick = close;
        box.querySelector('#cm-tab-manual').onclick = () => { if (!isMergingNow) { step1Mode = 'MANUAL'; renderStep1(false); } };

        const fltBar = box.querySelector('#cm-flt-bar');
        if (fltBar) {
          fltBar.onclick = (e) => {
            const b = e.target.closest('.cm-flt-chip');
            if (!b || isMergingNow) return;
            autoFilter = b.dataset.af;
            autoRenderLimit = 60;
            renderStep1(false);
          };
        }
        const aSearch = box.querySelector('#cm-auto-search');
        if (aSearch) {
          aSearch.oninput = () => {
            autoSearchQ = aSearch.value;
            autoRenderLimit = 60;
            renderStep1(false);
          };
          if (prevAutoFocus) {
            aSearch.focus();
            try { if (typeof prevPos === 'number') aSearch.setSelectionRange(prevPos, prevPos); } catch {}
          }
        }

        const autoMoreBtn = box.querySelector('#cm-auto-more');
        if (autoMoreBtn) {
          autoMoreBtn.onclick = () => {
            autoRenderLimit += 60;
            renderStep1(true);
          };
        }

        const selSafeBtn = box.querySelector('#cm-sel-safe');
        if (selSafeBtn) {
          selSafeBtn.onclick = () => {
            if (isMergingNow) return;
            bulkSelectedKeys.clear();
            autoGroups.forEach(g => { if (g.isSafe) bulkSelectedKeys.add(g.key); });
            renderStep1(true);
          };
        }
        const sel20Btn = box.querySelector('#cm-sel-20');
        if (sel20Btn) {
          sel20Btn.onclick = () => {
            if (isMergingNow) return;
            bulkSelectedKeys.clear();
            visibleGroups.slice(0, 20).forEach(g => bulkSelectedKeys.add(g.key));
            renderStep1(true);
          };
        }
        const selVisBtn = box.querySelector('#cm-sel-vis');
        if (selVisBtn) {
          selVisBtn.onclick = () => {
            if (isMergingNow) return;
            visibleGroups.forEach(g => bulkSelectedKeys.add(g.key));
            renderStep1(true);
          };
        }
        const selNoneBtn = box.querySelector('#cm-sel-none');
        if (selNoneBtn) {
          selNoneBtn.onclick = () => {
            if (isMergingNow) return;
            bulkSelectedKeys.clear();
            renderStep1(true);
          };
        }

        // In-place toggle for group header checkbox — ZERO scroll jump & instant response!
        box.querySelectorAll('[data-bulk-tog]').forEach(head => {
          head.onclick = () => {
            if (isMergingNow) return;
            const gIdx = Number(head.dataset.bulkTog);
            const grp = autoGroups[gIdx];
            if (!grp) return;
            const chkSet = getGroupCheckedSet(grp);
            const selCnt = grp.members.filter(p => chkSet.has(p.id)).length;
            if (bulkSelectedKeys.has(grp.key)) bulkSelectedKeys.delete(grp.key);
            else if (selCnt >= 2) bulkSelectedKeys.add(grp.key);
            const isOn = bulkSelectedKeys.has(grp.key) && selCnt >= 2;
            const card = head.closest('.cm-sug-card');
            if (card) card.classList.toggle('is-bulk-on', isOn);
            const cb = head.querySelector('.cm-head-chk');
            if (cb) cb.checked = isOn;
            updateAutoCountersInPlace();
          };
        });

        // In-place toggle for member checkbox inside a card — ZERO scroll jump & instant response!
        box.querySelectorAll('.cm-sug-item[data-sug-pid]').forEach(row => {
          row.onclick = () => {
            if (isMergingNow) return;
            const gIdx = Number(row.dataset.sugG);
            const grp = autoGroups[gIdx];
            if (!grp) return;
            const pid = row.dataset.sugPid;
            const chkSet = getGroupCheckedSet(grp);
            if (chkSet.has(pid)) chkSet.delete(pid);
            else chkSet.add(pid);
            const isChk = chkSet.has(pid);
            row.classList.toggle('is-off', !isChk);
            const rcb = row.querySelector('input[type="checkbox"]');
            if (rcb) rcb.checked = isChk;

            const selCnt = grp.members.filter(p => chkSet.has(p.id)).length;
            if (selCnt < 2) bulkSelectedKeys.delete(grp.key);
            const card = row.closest('.cm-sug-card');
            if (card) {
              const isOn = bulkSelectedKeys.has(grp.key) && selCnt >= 2;
              card.classList.toggle('is-bulk-on', isOn);
              const hcb = card.querySelector('.cm-head-chk');
              if (hcb) hcb.checked = isOn;
              const cntSp = card.querySelector('.cm-card-cnt');
              if (cntSp) cntSp.textContent = `${selCnt}/${grp.members.length}`;
              const revB = card.querySelector('[data-sug-rev]');
              const fastB = card.querySelector('[data-sug-fast]');
              [revB, fastB].forEach(b => {
                if (!b) return;
                b.disabled = selCnt < 2;
                b.style.opacity = selCnt < 2 ? '0.45' : '1';
              });
            }
            updateAutoCountersInPlace();
          };
        });

        box.querySelectorAll('[data-sug-ign]').forEach(btn => {
          btn.onclick = () => {
            if (isMergingNow) return;
            const grp = autoGroups[Number(btn.dataset.sugIgn)];
            if (!grp) return;
            ignoredKeys.add(grp.key);
            bulkSelectedKeys.delete(grp.key);
            saveIgnoredClubKeys(ignoredKeys);
            autoGroups = autoGroups.filter(g => g.key !== grp.key);
            renderStep1(true);
          };
        });

        box.querySelectorAll('[data-sug-rev]').forEach(btn => {
          btn.onclick = () => {
            if (isMergingNow) return;
            const grp = autoGroups[Number(btn.dataset.sugRev)];
            if (!grp) return;
            const chkSet = getGroupCheckedSet(grp);
            const picked = grp.members.filter(p => chkSet.has(p.id));
            if (picked.length < 2) { showToast('Select at least 2 parties to club'); return; }
            selectedIds.clear();
            picked.forEach(p => selectedIds.add(p.id));
            renderStep2(true);
          };
        });

        box.querySelectorAll('[data-sug-fast]').forEach(btn => {
          btn.onclick = async () => {
            if (isMergingNow || !AppDB.requireOnline()) return;
            const grp = autoGroups[Number(btn.dataset.sugFast)];
            if (!grp) return;
            const chkSet = getGroupCheckedSet(grp);
            const picked = grp.members.filter(p => chkSet.has(p.id));
            if (picked.length < 2) { showToast('Select at least 2 parties to club'); return; }
            if (grp.hasDiffPhones) {
              const phList = Array.from(new Set(picked.map(p => p.phone).filter(Boolean))).join(' & ');
              if (!confirm(`These parties have different phone numbers (${phList}). Merge as same customer (2nd phone saved in Notes)?`)) return;
            }
            isMergingNow = true;
            progressMsg = 'Clubbing...';
            renderStep1(true);
            try {
              const res = await executeMergeGroups([{ members: picked }], (msg) => {
                progressMsg = msg;
                const pl = box.querySelector('.cm-prog-line');
                if (pl) pl.textContent = msg;
              });
              isMergingNow = false;
              progressMsg = '';
              if (!res) { renderStep1(true); return; }
              refreshGroupsFromStore(false);
              showToast(`Clubbed into 1 party (${res.billsMoved} bill${res.billsMoved === 1 ? '' : 's'} linked)`);
              renderStep1(true);
            } catch (err) {
              console.error('[Club1Tap] failed:', err);
              isMergingNow = false;
              const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 75) : 'unknown error';
              progressMsg = `Error: ${reason}`;
              showToast(`Merge failed: ${reason}`);
              renderStep1(true);
            }
          };
        });

        const bulkBtn = box.querySelector('#cm-bulk-run');
        if (bulkBtn) {
          bulkBtn.onclick = async () => {
            const currentReady = getReadyBulkGroups();
            if (isMergingNow || !currentReady.length || !AppDB.requireOnline()) return;
            const specs = currentReady.map(g => {
              const chkSet = getGroupCheckedSet(g);
              return { members: g.members.filter(p => chkSet.has(p.id)), hasDiffPhones: g.hasDiffPhones };
            }).filter(s => s.members.length >= 2);
            if (!specs.length) return;

            const totalDupRemove = specs.reduce((s, x) => s + (x.members.length - 1), 0);
            const diffCnt = specs.filter(s => s.hasDiffPhones).length;
            const warnLine = diffCnt ? `
⚠ Includes ${diffCnt} group(s) with different phone numbers (2nd phone saved in Notes).` : '';
            if (!confirm(`Club ${specs.length} selected group(s) now?
• ${totalDupRemove} duplicate customer(s) will merge in fast waves of 15.
• All linked bills will update automatically.${warnLine}`)) return;

            isMergingNow = true;
            progressMsg = 'Starting bulk club...';
            renderStep1(true);
            try {
              const res = await executeMergeGroups(specs, (msg) => {
                progressMsg = msg;
                const pl = box.querySelector('.cm-prog-line');
                if (pl) pl.textContent = msg;
              });
              isMergingNow = false;
              progressMsg = '';
              if (!res) { renderStep1(true); return; }
              refreshGroupsFromStore(false);
              showToast(`Clubbed ${res.groupsMerged} group(s), merged ${res.partiesRemoved} duplicates & updated ${res.billsMoved} bills!`);
              renderStep1(false);
            } catch (err) {
              console.error('[BulkClub] failed:', err);
              isMergingNow = false;
              refreshGroupsFromStore(false);
              const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 75) : 'unknown error';
              progressMsg = `Stopped: ${reason}`;
              showToast(`Bulk club stopped: ${reason}`);
              renderStep1(true);
            }
          };
        }

        const rstBtn = box.querySelector('#cm-reset-ign');
        if (rstBtn) {
          rstBtn.onclick = () => {
            if (isMergingNow) return;
            ignoredKeys.clear();
            saveIgnoredClubKeys(ignoredKeys);
            refreshGroupsFromStore(false);
            renderStep1(false);
          };
        }
        return;
      }

      // MANUAL SELECT MODE — Fast, paginated, ZERO scroll-jump on tap!
      const q = searchQ.trim().toLowerCase();
      const filtered = allParties.filter(p => !q ||
        (p.name || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.address || '').toLowerCase().includes(q));

      const shownManual = filtered.slice(0, manualRenderLimit);
      const remainingManual = filtered.length - shownManual.length;
      const prevManFocus = document.activeElement && document.activeElement.id === 'cm-search';
      const prevManPos = prevManFocus ? document.activeElement.selectionStart : null;

      box.innerHTML = `
        <div class="p-modal-head">
          <div>
            <h4>Club / Merge Customers</h4>
            <div class="p-modal-due clear" style="color:#475569;">Select 2 or more duplicate entries to merge into 1</div>
          </div>
          <button type="button" class="p-modal-x" id="cm-x">✕</button>
        </div>
        <div class="p-modal-scroll">
          ${modeTabsHtml}
          <input type="search" id="cm-search" class="p-mod-input" placeholder="Search duplicate names or phones..." value="${esc(searchQ)}" style="margin-bottom:8px;" />
          ${selectedIds.size > 0 ? `<div id="cm-man-bar" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;padding:6px 10px;border-radius:9px;background:#E6F4F7;font-size:11.5px;font-weight:700;color:#0D2B4E;"><span id="cm-man-cnt">${selectedIds.size} selected</span><button type="button" id="cm-man-clr" style="border:none;background:none;color:#BE123C;font-family:inherit;font-size:11px;font-weight:700;cursor:pointer;">Clear Selection</button></div>` : `<div id="cm-man-bar" style="display:none;justify-content:space-between;align-items:center;margin-bottom:8px;padding:6px 10px;border-radius:9px;background:#E6F4F7;font-size:11.5px;font-weight:700;color:#0D2B4E;"><span id="cm-man-cnt">0 selected</span><button type="button" id="cm-man-clr" style="border:none;background:none;color:#BE123C;font-family:inherit;font-size:11px;font-weight:700;cursor:pointer;">Clear Selection</button></div>`}
          <div id="cm-list">
            ${shownManual.length ? shownManual.map(p => {
              const sel = selectedIds.has(p.id);
              const txCnt = billCountMap.get(p.id) || 0;
              const bal = balMap.get(p.id) || 0;
              const sub = [p.phone || 'No phone', p.address ? caps(p.address) : '', `${txCnt} bill${txCnt === 1 ? '' : 's'}`].filter(Boolean).join(' • ');
              return `
                <div class="cm-pick-row ${sel ? 'selected' : ''}" data-cid="${esc(p.id)}">
                  <input type="checkbox" ${sel ? 'checked' : ''} />
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:13px;font-weight:700;color:#0D2B4E;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(caps(p.name))}</div>
                    <div style="font-size:11px;color:#64748B;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(sub)}</div>
                  </div>
                  ${bal > 0.01 ? `<span style="font-size:11px;font-weight:700;color:#BE123C;white-space:nowrap;">Due ${fmtRs(bal)}</span>` : ''}
                </div>`;
            }).join('') + (remainingManual > 0
              ? `<button type="button" id="cm-man-more" style="width:100%;height:38px;border-radius:10px;border:1.5px solid #CBD5E1;background:#F8FAFC;color:#0D2B4E;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;margin-top:4px;">Show ${Math.min(60, remainingManual)} more (${remainingManual} remaining)</button>`
              : '') : '<div style="text-align:center;color:#64748B;padding:16px 0;font-size:12.5px;">No matching customers</div>'}
          </div>
        </div>
        <div class="p-modal-foot">
          <div class="mod-actions" style="margin-top:0;">
            <button type="button" class="btn-danger" id="cm-cancel" style="border-color:#cbd5e1;color:#475569;">Cancel</button>
            <button type="button" class="btn-primary" id="cm-next" ${selectedIds.size < 2 ? 'disabled style="opacity:0.5;"' : ''}>Next (${selectedIds.size} selected) ›</button>
          </div>
        </div>
      `;

      if (preserveScroll) {
        const newScrollEl = box.querySelector('.p-modal-scroll');
        if (newScrollEl) newScrollEl.scrollTop = savedScrollTop;
      }

      box.querySelector('#cm-x').onclick = close;
      box.querySelector('#cm-cancel').onclick = close;
      box.querySelector('#cm-tab-auto').onclick = () => { step1Mode = 'AUTO'; renderStep1(false); };

      const sInp = box.querySelector('#cm-search');
      sInp.oninput = () => {
        searchQ = sInp.value;
        manualRenderLimit = 60;
        renderStep1(false);
      };
      if (prevManFocus) {
        sInp.focus();
        try { if (typeof prevManPos === 'number') sInp.setSelectionRange(prevManPos, prevManPos); } catch {}
      }

      const manMore = box.querySelector('#cm-man-more');
      if (manMore) {
        manMore.onclick = () => {
          manualRenderLimit += 60;
          renderStep1(true);
        };
      }

      const updateManualFooterInPlace = () => {
        const nextBtn = box.querySelector('#cm-next');
        if (nextBtn) {
          nextBtn.disabled = selectedIds.size < 2;
          nextBtn.style.opacity = selectedIds.size < 2 ? '0.5' : '1';
          nextBtn.textContent = `Next (${selectedIds.size} selected) ›`;
        }
        const mBar = box.querySelector('#cm-man-bar');
        const mCnt = box.querySelector('#cm-man-cnt');
        if (mBar) mBar.style.display = selectedIds.size > 0 ? 'flex' : 'none';
        if (mCnt) mCnt.textContent = `${selectedIds.size} selected`;
      };

      const manClr = box.querySelector('#cm-man-clr');
      if (manClr) {
        manClr.onclick = () => {
          selectedIds.clear();
          box.querySelectorAll('.cm-pick-row.selected').forEach(r => {
            r.classList.remove('selected');
            const cb = r.querySelector('input[type="checkbox"]');
            if (cb) cb.checked = false;
          });
          updateManualFooterInPlace();
        };
      }

      // In-place toggle in Manual Select — NO scroll jump, NO re-sorting, NO lag!
      box.querySelectorAll('.cm-pick-row').forEach(row => {
        row.onclick = () => {
          const cid = row.dataset.cid;
          if (selectedIds.has(cid)) selectedIds.delete(cid);
          else selectedIds.add(cid);
          const isSel = selectedIds.has(cid);
          row.classList.toggle('selected', isSel);
          const cb = row.querySelector('input[type="checkbox"]');
          if (cb) cb.checked = isSel;
          updateManualFooterInPlace();
        };
      });

      box.querySelector('#cm-next').onclick = () => {
        if (selectedIds.size < 2) return;
        renderStep2(false);
      };
    }

    function renderStep2(cameFromAuto = false) {
      const box = bg.querySelector('#cm-modal-box');
      const chosen = allParties.filter(p => selectedIds.has(p.id));
      if (chosen.length < 2) { renderStep1(false); return; }

      const smart = computeMergedPartyFields(chosen, null, billCountMap);
      const uniqueNames = Array.from(new Set(chosen.map(p => caps(p.name || '').trim()).filter(Boolean)))
        .sort((a, b) => b.length - a.length);
      const uniquePhones = Array.from(new Set(chosen.map(p => String(p.phone || '').trim()).filter(Boolean)));
      const uniqueAddrs = Array.from(new Set(chosen.map(p => caps(p.address || '').trim()).filter(Boolean)));
      const uniqueNotes = Array.from(new Set(chosen.map(p => caps(p.notes || '').trim()).filter(Boolean)));
      const sumOpening = smart.openingBalance;
      const totalBills = chosen.reduce((s, p) => s + (billCountMap.get(p.id) || 0), 0);

      let finalName = smart.name;
      let finalPhone = smart.phone;
      let keepAllPhones = uniquePhones.length > 1;
      let finalAddr = smart.address;
      let finalNotes = uniqueNotes.join(' | ');

      function drawStep2() {
        const extraPhones = uniquePhones.filter(ph => ph !== finalPhone);
        const computedNotes = keepAllPhones && extraPhones.length
          ? [finalNotes, `ALT PH: ${extraPhones.join(', ')}`].filter(Boolean).join(' | ')
          : finalNotes;

        box.innerHTML = `
          <div class="p-modal-head">
            <div>
              <h4>Choose Final Customer Info</h4>
              <div class="p-modal-due clear" style="color:#475569;">Merging ${chosen.length} entries into 1</div>
            </div>
            <button type="button" class="p-modal-x" id="cm-x2">✕</button>
          </div>
          <div class="p-modal-scroll">
            <div class="field">
              <label>Final Customer Name *</label>
              ${uniqueNames.length > 1 ? `<div class="cm-chips" id="cm-name-chips">${uniqueNames.map(n => `<button type="button" class="cm-chip ${n === finalName ? 'active' : ''}" data-val="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
              <input type="text" id="cm-final-name" class="p-mod-input" data-caps="1" autocapitalize="characters" value="${esc(finalName)}" required />
            </div>

            <div class="field">
              <label>Final Phone Number</label>
              ${uniquePhones.length ? `<div class="cm-chips" id="cm-phone-chips">
                ${uniquePhones.map(ph => `<button type="button" class="cm-chip ${ph === finalPhone && !keepAllPhones ? 'active' : ''}" data-val="${esc(ph)}">${esc(ph)}</button>`).join('')}
                ${uniquePhones.length > 1 ? `<button type="button" class="cm-chip alt ${keepAllPhones ? 'active' : ''}" id="cm-keep-both-ph">Keep Both (${uniquePhones.length})</button>` : ''}
              </div>` : ''}
              <input type="tel" id="cm-final-phone" class="p-mod-input" maxlength="13" placeholder="Primary phone number" value="${esc(finalPhone)}" />
              ${keepAllPhones && extraPhones.length ? `<small class="p-note-sm" style="color:#006064;">Extra number (${esc(extraPhones.join(', '))}) will be saved in Notes automatically.</small>` : ''}
            </div>

            <div class="field">
              <label>Final Address (Flat / Wing &amp; Society)</label>
              ${uniqueAddrs.length ? `<div class="cm-chips" id="cm-addr-chips">
                ${uniqueAddrs.map(a => `<button type="button" class="cm-chip ${a === finalAddr ? 'active' : ''}" data-val="${esc(a)}">${esc(a)}</button>`).join('')}
                ${uniqueAddrs.length > 1 ? `<button type="button" class="cm-chip alt" id="cm-combine-addr">Combine All</button>` : ''}
              </div>` : ''}
              <input type="text" id="cm-final-addr" class="p-mod-input" data-caps="1" autocapitalize="characters" placeholder="Address" value="${esc(finalAddr)}" />
            </div>

            <div class="field">
              <label>Combined Opening Balance (₹)</label>
              <input type="number" id="cm-final-open" class="p-mod-input" step="any" value="${sumOpening}" />
            </div>

            <div class="field">
              <label>Notes</label>
              <input type="text" id="cm-final-notes" class="p-mod-input" data-caps="1" autocapitalize="characters" value="${esc(computedNotes)}" />
            </div>

            <div class="cm-summary-box">
              <strong>Merge Summary:</strong> All <strong>${totalBills}</strong> bill(s) &amp; payment(s) across these ${chosen.length} entries will move under <strong>${esc(finalName || 'THIS CUSTOMER')}</strong>, and ${smart.dups.length} duplicate profile${smart.dups.length === 1 ? '' : 's'} will be removed.
            </div>
          </div>
          <div class="p-modal-foot">
            <div class="mod-actions" style="margin-top:0;">
              <button type="button" class="btn-danger" id="cm-back" style="border-color:#cbd5e1;color:#475569;">← Back</button>
              <button type="button" class="btn-primary" id="cm-confirm">Merge into 1 Party</button>
            </div>
          </div>
        `;

        window.bindAutoCaps(box);
        box.querySelector('#cm-x2').onclick = close;
        box.querySelector('#cm-back').onclick = () => renderStep1(true);

        const nameInp = box.querySelector('#cm-final-name');
        const phoneInp = box.querySelector('#cm-final-phone');
        const addrInp = box.querySelector('#cm-final-addr');
        const openInp = box.querySelector('#cm-final-open');
        const notesInp = box.querySelector('#cm-final-notes');

        nameInp.oninput = () => { finalName = caps(nameInp.value.trim()); };
        phoneInp.oninput = () => { finalPhone = phoneInp.value.trim(); };
        addrInp.oninput = () => { finalAddr = caps(addrInp.value.trim()); };
        notesInp.oninput = () => { finalNotes = caps(notesInp.value.trim()); keepAllPhones = false; };

        const nChips = box.querySelector('#cm-name-chips');
        if (nChips) {
          nChips.querySelectorAll('.cm-chip').forEach(c => {
            c.onclick = () => { finalName = c.dataset.val; drawStep2(); };
          });
        }
        const pChips = box.querySelector('#cm-phone-chips');
        if (pChips) {
          pChips.querySelectorAll('.cm-chip[data-val]').forEach(c => {
            c.onclick = () => { finalPhone = c.dataset.val; keepAllPhones = false; drawStep2(); };
          });
          const kb = box.querySelector('#cm-keep-both-ph');
          if (kb) {
            kb.onclick = () => {
              keepAllPhones = !keepAllPhones;
              if (!finalPhone && uniquePhones[0]) finalPhone = uniquePhones[0];
              drawStep2();
            };
          }
        }
        const aChips = box.querySelector('#cm-addr-chips');
        if (aChips) {
          aChips.querySelectorAll('.cm-chip[data-val]').forEach(c => {
            c.onclick = () => { finalAddr = c.dataset.val; drawStep2(); };
          });
          const ca = box.querySelector('#cm-combine-addr');
          if (ca) {
            ca.onclick = () => { finalAddr = uniqueAddrs.join(' / '); drawStep2(); };
          }
        }

        box.querySelector('#cm-confirm').onclick = async () => {
          if (!AppDB.requireOnline()) return;
          const mName = caps(nameInp.value.trim());
          const mPhone = phoneInp.value.trim();
          const mAddr = caps(addrInp.value.trim());
          const mOpen = round2(openInp.value || 0);
          const mNotes = caps(notesInp.value.trim());
          if (!mName) { showToast('Enter customer name'); return; }

          const btn = box.querySelector('#cm-confirm');
          btn.disabled = true;
          btn.textContent = 'Merging...';
          isMergingNow = true;

          try {
            const res = await executeMergeGroups([{
              members: chosen,
              override: { name: mName, phone: mPhone, address: mAddr, openingBalance: mOpen, notes: mNotes }
            }], (msg) => { btn.textContent = msg.slice(0, 24); });

            isMergingNow = false;
            if (!res) { btn.disabled = false; btn.textContent = 'Merge into 1 Party'; return; }
            selectedIds.clear();
            refreshGroupsFromStore(false);
            showToast(`Clubbed ${chosen.length} customers (${res.billsMoved} bill${res.billsMoved === 1 ? '' : 's'} linked)`);
            if (cameFromAuto && autoGroups.length > 0) {
              step1Mode = 'AUTO';
              renderStep1(false);
            } else {
              close();
              if (res.lastPrimaryId) openPartyDetail(res.lastPrimaryId);
            }
          } catch (err) {
            console.error('[ClubStep2] failed:', err);
            isMergingNow = false;
            btn.disabled = false;
            btn.textContent = 'Merge into 1 Party';
            const reason = (err && (err.code || err.message)) ? String(err.code || err.message).slice(0, 75) : 'unknown error';
            showToast(`Merge failed: ${reason}`);
          }
        };
      }

      drawStep2();
    }

    renderStep1(false);
  }

  function splitPartyAddress(party) {
    if (!party) return { flatNo: '', area: '' };
    const f = caps(party.flatNo || '').trim();
    const a = caps(party.area || '').trim();
    if (f || a) return { flatNo: f, area: a };
    const raw = caps(party.address || '').trim();
    if (!raw) return { flatNo: '', area: '' };
    const commaIdx = raw.indexOf(',');
    if (commaIdx > 0) {
      return { flatNo: raw.slice(0, commaIdx).trim(), area: raw.slice(commaIdx + 1).trim() };
    }
    return { flatNo: '', area: raw };
  }

  function openPartyForm(party = null, prefillQuery = '') {
    const isEdit = Boolean(party);
    const addrParts = splitPartyAddress(party);
    const rawPre = !isEdit ? String(prefillQuery || '').trim() : '';
    const digitsOnly = rawPre.replace(/\D/g, '');
    const isPhonePre = Boolean(rawPre && !/[a-zA-Z]/.test(rawPre) && digitsOnly.length >= 5);
    const preName = isEdit ? caps(party?.name || '') : (isPhonePre ? '' : caps(rawPre));
    const prePhone = isEdit ? (party?.phone || '') : (isPhonePre ? digitsOnly.slice(-10) : '');
    const allowDelete = window.AppRoles
      ? AppRoles.can('deleteParty')
      : (window.AppUser && window.AppUser.role === 'Owner');

    AppActions.openScreen(`
      <div class="mod-header">
        <button class="mod-back" id="pf-back-btn">←</button>
        <div class="mod-title">${isEdit ? 'EDIT PARTY' : 'ADD NEW PARTY'}</div>
      </div>
      <form class="mod-body" id="party-form">
        <div class="field">
          <label for="pt-name">Customer Name *</label>
          <input type="text" id="pt-name" class="p-mod-input" data-caps="1" autocapitalize="characters" placeholder="E.G. RAJESH PATIL" value="${esc(preName)}" required />
        </div>
        <div class="field">
          <label for="pt-phone">Phone Number</label>
          <input type="tel" id="pt-phone" class="p-mod-input" placeholder="10-digit mobile number" maxlength="13" value="${esc(prePhone)}" />
        </div>
        <div class="field">
          <label for="pt-flat">Flat / Wing No.</label>
          <input type="text" id="pt-flat" class="p-mod-input" data-caps="1" autocapitalize="characters" placeholder="E.G. A-402 / 3RD FLOOR" value="${esc(addrParts.flatNo)}" />
        </div>
        <div class="field">
          <label for="pt-area">Society / Area (for Google Maps)</label>
          <input type="text" id="pt-area" class="p-mod-input" data-caps="1" autocapitalize="characters" placeholder="E.G. PRIDE WORLD CITY, CHARHOLI" value="${esc(addrParts.area)}" />
          <small class="p-note-sm">Only Society / Area is sent to Google Maps for accurate routing</small>
        </div>
        <div class="field">
          <label for="pt-open">Opening Balance (₹)</label>
          <input type="number" id="pt-open" class="p-mod-input" step="any" placeholder="0" value="${party ? Number(party.openingBalance || 0) : ''}" />
          <small class="p-note-sm">Positive = Due (To Receive) &nbsp;|&nbsp; Negative = Advance</small>
        </div>
        <div class="field">
          <label for="pt-notes">Notes (Optional)</label>
          <input type="text" id="pt-notes" class="p-mod-input" data-caps="1" autocapitalize="characters" placeholder="E.G. STARCH SHIRTS, PICKUP TUE/FRI" value="${esc(caps(party?.notes || ''))}" />
        </div>
        <div class="mod-actions">
          ${isEdit && allowDelete ? '<button type="button" class="btn-danger" id="pt-del-btn">Delete</button>' : ''}
          <button type="submit" class="btn-primary" id="pt-save-btn">${isEdit ? 'Update Party' : 'Save Party'}</button>
        </div>
      </form>
    `);

    const formEl = document.getElementById('party-form');
    window.bindAutoCaps(formEl);
    if (!isEdit) {
      setTimeout(() => {
        const focusEl = preName ? document.getElementById('pt-phone') : document.getElementById('pt-name');
        if (focusEl) {
          focusEl.focus();
          try { focusEl.setSelectionRange(focusEl.value.length, focusEl.value.length); } catch {}
        }
      }, 60);
    }

    document.getElementById('pf-back-btn').onclick = () => {
      if (isEdit && activePartyId === party.id) openPartyDetail(party.id);
      else { activePartyId = null; AppActions.closeScreen(); }
    };

    if (isEdit && allowDelete) {
      document.getElementById('pt-del-btn').onclick = async () => {
        if (!AppDB.requireOnline()) return;
        const delBtn = document.getElementById('pt-del-btn');
        const bal = window.getPartyBalance(party.id);
        const nm = caps(party.name);
        const localLinked = getPartyTxns(party.id);
        const balTxt = Math.abs(bal) > 0.01 ? `\nCurrent Balance: ${fmtRs(bal)}` : '';
        const billTxt = localLinked.length > 0
          ? `\n\nThis will also permanently delete all ${localLinked.length} linked bill(s) & payment(s) for this customer.`
          : '';
        if (!confirm(`Delete "${nm}"?${balTxt}${billTxt}`)) return;

        delBtn.disabled = true;
        delBtn.textContent = 'Deleting...';
        try {
          const snap = await AppDB.collections.txns.where('partyId', '==', party.id).get();
          const txnDocs = snap.docs || [];
          const removedIds = new Set(txnDocs.map(d => d.id));

          const refs = txnDocs.map(d => d.ref);
          refs.push(AppDB.collections.parties.doc(party.id));
          for (let i = 0; i < refs.length; i += 350) {
            const batch = AppDB.db.batch();
            refs.slice(i, i + 350).forEach(r => batch.delete(r));
            await batch.commit();
          }

          localLinked.forEach(t => removedIds.add(t.id));
          if (AppDB.txnsSync) {
            removedIds.forEach(id => AppDB.txnsSync.removeLocal(id));
          } else {
            window.AppTxns = (window.AppTxns || []).filter(t => !removedIds.has(t.id));
          }
          window.AppParties = (window.AppParties || []).filter(p => p.id !== party.id);
          if (window.AppCustomerDB && typeof AppCustomerDB.deleteParty === 'function') {
            AppCustomerDB.deleteParty(party.id, party.proCustomerProfileId);
          }
          if (removedIds.size && window.AppDcApi && typeof AppDcApi.removeTxnsFromLots === 'function') {
            await AppDcApi.removeTxnsFromLots(Array.from(removedIds));
          }

          activePartyId = null;
          AppActions.closeScreen();
          renderParties();
          showToast(txnDocs.length ? `Deleted "${nm}" & ${txnDocs.length} linked bill(s)` : 'Party deleted');
        } catch {
          delBtn.disabled = false;
          delBtn.textContent = 'Delete';
          showToast('Failed to delete party');
        }
      };
    }

    formEl.onsubmit = async (e) => {
      e.preventDefault();
      if (!AppDB.requireOnline()) return;
      const name = caps(document.getElementById('pt-name').value.trim());
      const phone = document.getElementById('pt-phone').value.trim();
      const flatNo = caps(document.getElementById('pt-flat').value.trim());
      const area = caps(document.getElementById('pt-area').value.trim());
      const address = [flatNo, area].filter(Boolean).join(', ');
      const openingBalance = round2(document.getElementById('pt-open').value || 0);
      const notes = caps(document.getElementById('pt-notes').value.trim());
      if (!name) return;

      const btn = document.getElementById('pt-save-btn');
      btn.disabled = true;
      btn.textContent = 'Saving...';

      try {
        const data = { name, phone, flatNo, area, address, openingBalance, notes, updatedAt: AppDB.serverTimestamp() };
        if (isEdit) {
          await AppDB.collections.parties.doc(party.id).update(data);
          const pIdx = (window.AppParties || []).findIndex(p => p.id === party.id);
          if (pIdx >= 0) {
            window.AppParties[pIdx] = { ...window.AppParties[pIdx], name, phone, flatNo, area, address, openingBalance, notes };
          }
          const oldName = caps(party.name || '').trim();
          const oldPhone = String(party.phone || '').trim();
          if (name !== oldName || phone !== oldPhone) {
            try {
              const snap = await AppDB.collections.txns.where('partyId', '==', party.id).get();
              const docsToUpd = snap.docs.filter(d => {
                const td = d.data() || {};
                return caps(td.partyName || '').trim() !== name || String(td.partyPhone || '').trim() !== phone;
              });
              for (let i = 0; i < docsToUpd.length; i += 350) {
                const batch = AppDB.db.batch();
                docsToUpd.slice(i, i + 350).forEach(d => {
                  batch.update(d.ref, { partyName: name, partyPhone: phone, updatedAt: AppDB.serverTimestamp() });
                });
                await batch.commit();
              }
              (window.AppTxns || []).slice().forEach(t => {
                if (t && (t.partyId === party.id || (!t.partyId && caps(t.partyName || '').trim() === oldName))) {
                  if (AppDB.txnsSync) AppDB.txnsSync.upsertLocal({ ...t, partyId: party.id, partyName: name, partyPhone: phone });
                  else { t.partyName = name; t.partyPhone = phone; }
                }
              });
            } catch {}
          }
          if (window.AppCustomerDB && typeof AppCustomerDB.syncParty === 'function') {
            AppCustomerDB.syncParty({ ...party, id: party.id, name, phone, flatNo, area, address });
          }
          renderParties();
          showToast('Party & bills updated');
          openPartyDetail(party.id);
        } else {
          data.createdAt = AppDB.serverTimestamp();
          const newRef = await AppDB.collections.parties.add(data);
          const createdObj = { id: newRef.id, name, phone, flatNo, area, address, openingBalance, notes };
          if (AppDB.partiesSync) AppDB.partiesSync.upsertLocal(createdObj);
          if (window.AppCustomerDB && typeof AppCustomerDB.syncParty === 'function') {
            AppCustomerDB.syncParty(createdObj);
          }
          activePartyId = null;
          AppActions.closeScreen();
          showToast('Party added');
        }
      } catch {
        btn.disabled = false;
        btn.textContent = isEdit ? 'Update Party' : 'Save Party';
        showToast('Failed to save party');
      }
    };
  }

  function buildStatement(party) {
    const partyTxns = getPartyTxns(party.id);
    const { billLinkedUsed, payEffective, payReversed } = window.computeLinkedCredits(partyTxns);

    const txns = partyTxns.slice().sort((a, b) => {
      const da = toYmd(a.date || a.createdAt);
      const db = toYmd(b.date || b.createdAt);
      if (da !== db) return da.localeCompare(db);
      return tsMs(a) - tsMs(b);
    });

    let opening = Number(party.openingBalance || 0);
    const rows = [];
    let totalDr = 0;
    let totalCr = 0;

    txns.forEach(t => {
      const ymd = toYmd(t.date || t.createdAt);
      const isPay = t.type === 'PAYMENT';
      const dr = isPay ? 0 : round2(t.total || 0);
      const cr = isPay
        ? round2(payEffective[t.id] != null ? payEffective[t.id] : getUnlinkedAmount(t))
        : Math.max(0, round2(Number(t.paid || 0) - Number(billLinkedUsed[t.id] || 0)));

      if (!stmtAll && ymd < stmtFrom) {
        opening += dr - cr;
        return;
      }
      if (!stmtAll && ymd > stmtTo) return;

      let title;
      let subNote = t.note ? caps(t.note) : '';
      if (isPay) {
        const mode = caps(t.paymentMode || 'CASH');
        const tokList = Array.isArray(t.linkedBills)
          ? t.linkedBills.map(lb => lb.tokenNo ? caps(lb.tokenNo) : '').filter(Boolean)
          : [];
        title = tokList.length ? `PAYMENT (${mode}) • ${tokList.join(', ')}` : `PAYMENT (${mode})`;
        if (payReversed[t.id]) {
          const revNote = `RECEIVED ${fmtRs(t.amount)} (BILL EDITED/REOPENED)`;
          subNote = subNote ? `${subNote} • ${revNote}` : revNote;
        }
      } else {
        title = t.tokenNo ? caps(t.tokenNo) : 'SALE BILL';
        if (t.archived) {
          subNote = subNote ? `${subNote} • ARCHIVED SUMMARY` : 'ARCHIVED SUMMARY';
        }
      }

      totalDr += dr;
      totalCr += cr;
      rows.push({ id: t.id, ymd, isPay, title, note: subNote, dr, cr });
    });

    let running = round2(opening);
    rows.forEach(r => {
      running = round2(running + r.dr - r.cr);
      r.bal = running;
    });

    return { opening: round2(opening), rows, totalDr: round2(totalDr), totalCr: round2(totalCr), closing: running };
  }

  function getUnpaidBillsForParty(partyId) {
    return getPartyTxns(partyId)
      .filter(t => t.type !== 'PAYMENT' && round2(Number(t.total || 0) - Number(t.paid || 0)) > 0.01)
      .slice()
      .sort((a, b) => {
        const da = toYmd(a.date || a.createdAt);
        const db = toYmd(b.date || b.createdAt);
        if (da !== db) return da.localeCompare(db);
        const ta = parseTokenNum(a.tokenNo) || 0;
        const tb = parseTokenNum(b.tokenNo) || 0;
        if (ta && tb && ta !== tb) return ta - tb;
        return tsMs(a) - tsMs(b);
      });
  }

  function openPaymentModal(party) {
    const due = window.getPartyBalance(party.id);
    const unpaidBills = getUnpaidBillsForParty(party.id);
    const selectedIds = new Set();
    let linkOpen = false;
    let payMode = 'UPI';
    let amtFollowsSel = true;

    const dueLabel = due > 0.01
      ? `<div class="p-modal-due">Current Due: ${fmtRs(due)}</div>`
      : (due < -0.01 ? `<div class="p-modal-due adv">Advance: ${fmtRs(due)}</div>` : `<div class="p-modal-due clear">Account Settled</div>`);

    const bg = document.createElement('div');
    bg.className = 'p-modal-bg';
    bg.innerHTML = `
      <form class="p-modal" id="pay-in-form">
        <div class="p-modal-head">
          <div style="min-width:0;">
            <h4>TAKE PAYMENT</h4>
            <div style="font-size:12px;font-weight:600;color:#475569;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(caps(party.name))}</div>
            ${dueLabel}
          </div>
          <button type="button" class="p-modal-x" id="py-x">✕</button>
        </div>

        <div class="p-modal-scroll">
          <div class="field" style="margin-bottom:10px;">
            <div class="p-amt-head">
              <label for="py-amt">Amount Received (₹) *</label>
              <button type="button" class="p-link-toggle" id="py-link-btn">
                <span>🔗</span>
                <span>Link Bills${unpaidBills.length ? ` (${unpaidBills.length})` : ''}</span>
              </button>
            </div>
            <input type="number" id="py-amt" class="p-mod-input" step="any" min="0.01" placeholder="0" value="${due > 0 && !unpaidBills.length ? due : ''}" required />
            <div id="lb-container"></div>
          </div>

          <div class="p-row2" style="margin-bottom:10px;">
            <div>
              <label style="display:block;font-size:11.5px;font-weight:600;color:#475569;margin-bottom:5px;" for="py-date">Date</label>
              <input type="date" id="py-date" class="p-mod-input" value="${todayLocal()}" required style="height:39px;font-size:12.5px;" />
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:600;color:#475569;margin-bottom:5px;" for="py-note">Note (Optional)</label>
              <input type="text" id="py-note" data-caps="1" autocapitalize="characters" class="p-mod-input" placeholder="E.G. GPAY REF" style="height:39px;font-size:12.5px;" />
            </div>
          </div>

          <div>
            <label style="display:block;font-size:11.5px;font-weight:600;color:#475569;margin-bottom:5px;">Payment Mode</label>
            <div class="p-mode-grid" id="py-mode-grid">
              <button type="button" class="p-mode-btn active" data-pm="UPI">UPI</button>
              <button type="button" class="p-mode-btn" data-pm="Cash">Cash</button>
              <button type="button" class="p-mode-btn" data-pm="Bank">Bank</button>
              <button type="button" class="p-mode-btn" data-pm="Other">Other</button>
            </div>
          </div>
        </div>

        <div class="p-modal-foot">
          <div class="mod-actions" style="margin-top:0;">
            <button type="button" class="btn-danger" id="py-cancel" style="border-color:#cbd5e1;color:#475569;">Cancel</button>
            <button type="submit" class="btn-primary" id="py-save">Save Payment</button>
          </div>
        </div>
      </form>
    `;

    document.body.appendChild(bg);
    window.bindAutoCaps(bg);

    const amtInp = bg.querySelector('#py-amt');
    const linkBtn = bg.querySelector('#py-link-btn');
    const lbContainer = bg.querySelector('#lb-container');
    const saveBtn = bg.querySelector('#py-save');
    const close = () => bg.remove();

    bg.querySelector('#py-x').onclick = close;
    bg.querySelector('#py-cancel').onclick = close;
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });

    bg.querySelector('#py-mode-grid').onclick = (e) => {
      const b = e.target.closest('.p-mode-btn');
      if (!b) return;
      payMode = b.dataset.pm;
      bg.querySelectorAll('.p-mode-btn').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
    };

    function getSelectedBills() {
      return unpaidBills.filter(b => selectedIds.has(b.id));
    }

    function computeAllocation(amountVal) {
      const sel = getSelectedBills();
      let rem = Math.max(0, round2(amountVal || 0));
      const allocMap = {};
      const lines = [];
      let linkedTotal = 0;

      sel.forEach(b => {
        const bTotal = round2(b.total || 0);
        const bPaid = round2(b.paid || 0);
        const bDue = round2(bTotal - bPaid);
        const apply = Math.min(bDue, rem);
        if (apply > 0.01) {
          allocMap[b.id] = { apply: round2(apply), full: apply >= bDue - 0.01 };
          lines.push({ txnId: b.id, tokenNo: b.tokenNo ? caps(b.tokenNo) : '', applied: round2(apply), bill: b });
          linkedTotal = round2(linkedTotal + apply);
          rem = round2(rem - apply);
        }
      });

      return { allocMap, lines, linkedTotal, unlinked: round2(rem) };
    }

    function updateSaveLabel() {
      const sel = getSelectedBills();
      const amt = round2(amtInp.value || 0);
      if (!sel.length) {
        saveBtn.textContent = 'Save Payment';
        return;
      }
      const selSum = round2(sel.reduce((s, b) => s + (round2(b.total || 0) - round2(b.paid || 0)), 0));
      if (amt >= selSum - 0.01) {
        saveBtn.textContent = `Mark ${sel.length} ${sel.length === 1 ? 'Bill' : 'Bills'} Paid`;
      } else {
        saveBtn.textContent = amt > 0 ? `Apply ${fmtRs(amt)}` : 'Select / Enter ₹';
      }
    }

    function renderLinkBills() {
      linkBtn.classList.toggle('active', linkOpen || selectedIds.size > 0);
      if (selectedIds.size > 0) {
        linkBtn.innerHTML = `<span>✓</span><span>${selectedIds.size} Linked</span>`;
      } else {
        linkBtn.innerHTML = `<span>🔗</span><span>Link Bills${unpaidBills.length ? ` (${unpaidBills.length})` : ''}</span>`;
      }

      if (!linkOpen) {
        lbContainer.innerHTML = '';
        updateSaveLabel();
        return;
      }

      if (!unpaidBills.length) {
        lbContainer.innerHTML = `
          <div class="lb-box">
            <div style="padding:14px;text-align:center;font-size:12px;color:#64748b;">
              No unpaid bills found. Enter amount above to record payment / adjust opening balance.
            </div>
          </div>`;
        updateSaveLabel();
        return;
      }

      const sel = getSelectedBills();
      const selSum = round2(sel.reduce((s, b) => s + (round2(b.total || 0) - round2(b.paid || 0)), 0));
      const allChecked = unpaidBills.length > 0 && selectedIds.size === unpaidBills.length;
      const curAmt = round2(amtInp.value || 0);
      const alloc = computeAllocation(curAmt);

      let summaryHtml = 'Tick bills above to auto-fill &amp; mark Paid in one tap';
      if (sel.length) {
        const extra = round2(curAmt - selSum);
        if (Math.abs(extra) <= 0.01) {
          summaryHtml = `Selected: ${sel.length} ${sel.length === 1 ? 'bill' : 'bills'} • ${fmtRs(selSum)} → All will be marked PAID`;
        } else if (extra > 0.01) {
          summaryHtml = `${fmtRs(selSum)} clears ${sel.length} ${sel.length === 1 ? 'bill' : 'bills'} • ${fmtRs(extra)} saved as Advance`;
        } else {
          summaryHtml = `Selected: ${fmtRs(selSum)} • Paying ${fmtRs(curAmt)} (oldest bills settled first)`;
        }
      }

      lbContainer.innerHTML = `
        <div class="lb-box">
          <div class="lb-top">
            <span>UNPAID BILLS (${unpaidBills.length})</span>
            <button type="button" class="lb-selall" id="lb-selall-btn">${allChecked ? 'Clear All' : 'Select All'}</button>
          </div>
          <div class="lb-list">
            ${unpaidBills.map(b => {
              const bTotal = round2(b.total || 0);
              const bPaid = round2(b.paid || 0);
              const bDue = round2(bTotal - bPaid);
              const st = b.status || deriveStatus(bTotal, bPaid);
              const checked = selectedIds.has(b.id);
              const al = alloc.allocMap[b.id];
              const tok = b.tokenNo ? caps(b.tokenNo) : 'SALE BILL';
              const allocText = checked && al
                ? (al.full ? `→ PAID` : `→ PARTIAL ${fmtRs(al.apply)}`)
                : '';
              return `
                <div class="lb-row ${checked ? 'checked' : ''}" data-bid="${esc(b.id)}">
                  <span class="lb-chk">${checked ? '✓' : ''}</span>
                  <div style="min-width:0;">
                    <div class="lb-tok">${esc(tok)}<span class="lb-badge ${st}">${st === 'PARTIAL' ? 'PARTIAL' : 'UNPAID'}</span></div>
                    <div class="lb-meta">${fmtDate(toYmd(b.date || b.createdAt))}</div>
                  </div>
                  <div class="lb-amt-col">
                    <div class="lb-due">${fmtRs(bDue)}</div>
                    ${st === 'PARTIAL' ? `<div class="lb-of">of ${fmtRs(bTotal)}</div>` : ''}
                    ${allocText ? `<div class="lb-alloc">${allocText}</div>` : ''}
                  </div>
                </div>`;
            }).join('')}
          </div>
          <div class="lb-summary">${summaryHtml}</div>
        </div>
      `;

      lbContainer.querySelector('#lb-selall-btn').onclick = () => {
        if (allChecked) selectedIds.clear();
        else unpaidBills.forEach(b => selectedIds.add(b.id));
        const newSum = round2(getSelectedBills().reduce((s, b) => s + (round2(b.total || 0) - round2(b.paid || 0)), 0));
        amtFollowsSel = true;
        amtInp.value = newSum > 0 ? newSum : '';
        renderLinkBills();
      };

      lbContainer.querySelectorAll('.lb-row').forEach(row => {
        row.onclick = () => {
          const id = row.dataset.bid;
          if (selectedIds.has(id)) selectedIds.delete(id);
          else selectedIds.add(id);
          const newSum = round2(getSelectedBills().reduce((s, b) => s + (round2(b.total || 0) - round2(b.paid || 0)), 0));
          amtFollowsSel = true;
          amtInp.value = newSum > 0 ? newSum : '';
          renderLinkBills();
        };
      });

      updateSaveLabel();
    }

    linkBtn.onclick = () => {
      linkOpen = !linkOpen;
      renderLinkBills();
    };

    amtInp.addEventListener('input', () => {
      amtFollowsSel = false;
      if (linkOpen) renderLinkBills();
      else updateSaveLabel();
    });

    bg.querySelector('#pay-in-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!AppDB.requireOnline()) return;
      const amount = round2(amtInp.value);
      const date = bg.querySelector('#py-date').value || todayLocal();
      const note = caps(bg.querySelector('#py-note').value.trim());
      if (!amount || amount <= 0) {
        showToast('Enter payment amount or select bills');
        return;
      }
      if (selectedIds.size > 400) {
        showToast('Please link up to 400 bills at a time');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';

      const role = (window.AppUser && window.AppUser.role) || 'Staff';
      const alloc = computeAllocation(amount);

      try {
        const batch = AppDB.db.batch();
        const updatedLinkedBills = [];
        alloc.lines.forEach(item => {
          const b = item.bill;
          const bTotal = round2(b.total || 0);
          const bPaid = round2(b.paid || 0);
          const newPaid = round2(bPaid + item.applied);
          const newBal = round2(bTotal - newPaid);
          const newStatus = deriveStatus(bTotal, newPaid);
          const nextExp = safeExpireAt(bTotal, newPaid, newStatus);
          batch.update(AppDB.collections.txns.doc(b.id), {
            paid: newPaid,
            balance: newBal,
            status: newStatus,
            paymentMode: payMode,
            expireAt: nextExp,
            updatedBy: role,
            updatedAt: AppDB.serverTimestamp()
          });
          updatedLinkedBills.push({
            ...b,
            partyPhone: b.partyPhone || party.phone || '',
            paid: newPaid,
            balance: newBal,
            status: newStatus,
            paymentMode: payMode,
            expireAt: nextExp
          });
        });

        const payRef = AppDB.collections.txns.doc();
        const payData = {
          type: 'PAYMENT',
          partyId: party.id,
          partyName: caps(party.name),
          partyPhone: party.phone || '',
          amount,
          linkedAmount: alloc.linkedTotal,
          unlinkedAmount: alloc.unlinked,
          linkedBills: alloc.lines.map(l => ({ txnId: l.txnId, tokenNo: l.tokenNo, applied: l.applied })),
          date,
          paymentMode: payMode,
          note,
          status: 'PAID',
          expireAt: null,
          createdBy: role,
          createdAt: AppDB.serverTimestamp(),
          updatedAt: AppDB.serverTimestamp()
        };
        batch.set(payRef, payData);
        await batch.commit();

        const localPayDoc = { ...payData, id: payRef.id };
        if (AppDB.txnsSync) {
          updatedLinkedBills.forEach(ub => AppDB.txnsSync.upsertLocal(ub));
          AppDB.txnsSync.upsertLocal(localPayDoc);
        }
        if (window.AppCustomerDB && typeof AppCustomerDB.syncOrder === 'function') {
          updatedLinkedBills.forEach(ub => AppCustomerDB.syncOrder(ub));
          AppCustomerDB.syncOrder(localPayDoc);
        }

        close();
        if (alloc.lines.length) {
          showToast(`Updated ${alloc.lines.length} ${alloc.lines.length === 1 ? 'bill' : 'bills'} (${fmtRs(amount)})`);
        } else {
          showToast(`Received ${fmtRs(amount)}`);
        }
        if (activePartyId === party.id) openPartyDetail(party.id);
      } catch {
        saveBtn.disabled = false;
        updateSaveLabel();
        showToast('Failed to save payment');
      }
    };
  }

  function renderPartyBillsCards(party) {
    const sortTokNum = (t) => {
      if (!t || t.type === 'PAYMENT') return 0;
      const m = String(t.tokenNo || '').trim().match(/(\d+)$/);
      return m ? (parseInt(m[1], 10) || 0) : 0;
    };
    const list = getPartyTxns(party.id).slice().sort((a, b) => {
      const da = toYmd(a.date || a.createdAt);
      const db = toYmd(b.date || b.createdAt);
      if (da !== db) return db.localeCompare(da);
      if (a.source === 'VYAPAR' && b.source === 'VYAPAR') {
        const ta = sortTokNum(a);
        const tb = sortTokNum(b);
        if (ta !== tb) return tb - ta;
      }
      const td = tsMs(b) - tsMs(a);
      if (td !== 0) return td;
      return sortTokNum(b) - sortTokNum(a);
    });

    if (!list.length) {
      return `
        <div class="card empty-state" style="padding:24px 14px;text-align:center;">
          <p style="margin:0;font-weight:600;color:var(--brand-navy,#062C54);">No bills yet</p>
          <small style="color:#64748b;">Bills and payments for this customer will appear here</small>
        </div>`;
    }

    const allowWa = canSendWa();
    const procIconSvg = `<svg viewBox="0 0 24 24"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>`;
    const dcIconSvg = `<svg viewBox="0 0 24 24"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>`;
    const ironIconSvg = `<svg viewBox="0 0 24 24"><path d="M3 17h18l-2-6a4 4 0 0 0-3.8-2.7H9"/><path d="M9 8.3V6a2 2 0 0 1 2-2h4"/><path d="M3 17v2h18v-2"/></svg>`;
    const readyCheckSvg = `<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>`;
    const bikeIconSvg = `<svg viewBox="0 0 24 24"><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M15 6h2l2 5h-5l-3 6H8"/><path d="M5.5 14h4.5l2-4h3"/></svg>`;
    const shareIconSvg = `<svg viewBox="0 0 24 24"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
    const readyMsgSvg = `<svg viewBox="0 0 24 24"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;

    return list.map(t => {
      const ymd = toYmd(t.date || t.createdAt);
      if (t.type === 'PAYMENT') {
        return `
          <article class="card txn-card" style="border:1px solid #E6EEF5 !important;" data-action="open-txn" data-id="${esc(t.id)}">
            <div class="txn-top">
              <div class="txn-party">PAYMENT RECEIVED</div>
              <div class="txn-amt pay">+ ${fmtRs(t.amount || 0)}</div>
            </div>
            <div class="txn-mid">
              <span>${fmtDate(ymd)} • ${esc(caps(t.paymentMode || 'CASH'))}${Array.isArray(t.linkedBills) && t.linkedBills.length ? ` • ${esc(t.linkedBills.map(lb => caps(lb.tokenNo || '')).filter(Boolean).join(', '))}` : ''}</span>
              <span class="txn-badge PAYMENT">PAYMENT</span>
            </div>
            ${t.note ? `<div style="font-size:11px;color:#64748b;margin-top:4px;">${esc(caps(t.note))}</div>` : ''}
          </article>`;
      }
      const total = round2(t.total || 0);
      const paid = round2(t.paid || 0);
      const bal = round2(total - paid);
      const st = t.status || deriveStatus(total, paid);

      let statusControl = '';
      if (total <= 0.01) {
        statusControl = `<span class="txn-status-pill is-paid">PAID</span>`;
      } else if (st === 'PAID') {
        statusControl = `<button type="button" class="txn-status-pill is-paid" data-action="toggle-paid" data-id="${esc(t.id)}">PAID</button>`;
      } else if (st === 'PARTIAL') {
        statusControl = `<button type="button" class="txn-status-pill is-partial" data-action="toggle-paid" data-id="${esc(t.id)}">PARTIAL</button>`;
      } else {
        statusControl = `<button type="button" class="txn-status-pill is-unpaid" data-action="toggle-paid" data-id="${esc(t.id)}">UNPAID</button>`;
      }

      const svcSt = caps(t.serviceStatus || '');
      const isDc = svcSt === 'DRYCLEANING';
      const isIron = svcSt === 'IRONING';
      const isReady = svcSt === 'READY';
      const isOfd = svcSt === 'OUT_FOR_DELIVERY';
      const svcCls = isOfd ? 'is-ofd-state' : (isReady ? 'is-ready-state' : (isIron ? 'is-iron-state' : (isDc ? 'is-dc-state' : '')));
      const svcTitle = isOfd ? 'Out for Delivery' : (isReady ? 'Ready' : (isIron ? 'Ironing' : (isDc ? 'Drycleaning' : 'Processing')));
      const svcSvg = isOfd ? bikeIconSvg : (isReady ? readyCheckSvg : (isIron ? ironIconSvg : (isDc ? dcIconSvg : procIconSvg)));
      const readyControl = t.archived ? '' : `<button type="button" class="txn-plain-ico txn-ready-ico-btn ${svcCls}" data-action="toggle-ready" data-id="${esc(t.id)}" title="${svcTitle}" aria-label="${svcTitle}">${svcSvg}</button>`;

      const tokDisplay = t.tokenNo ? `#${esc(caps(t.tokenNo))}` : 'SALE BILL';
      const outBadge = (t.outlet && window.AppOutlets && window.AppOutlets.getAll().length > 1)
        ? `<span class="txn-outlet-pill">${esc(caps(t.outlet))}</span>`
        : '';

      return `
        <article class="card txn-card txn-ref" style="border:1px solid #E6EEF5 !important;background:#FFFFFF !important;" data-action="open-txn" data-id="${esc(t.id)}">
          <div class="txn-ref-head">
            <div class="txn-ref-name">${tokDisplay}${outBadge}</div>
            <div class="txn-ref-meta">
              <div class="txn-ref-date">${fmtDate(ymd)}</div>
            </div>
          </div>
          <div class="txn-ref-pill-row">
            ${statusControl}
            ${t.archived ? `<span class="txn-arch-tag">ARCHIVED</span>` : ''}
          </div>
          <div class="txn-ref-foot">
            <div class="txn-ref-amts">
              <div class="txn-ref-amt-col">
                <small>Total</small>
                <strong>${fmtRs(total)}</strong>
              </div>
              <div class="txn-ref-amt-col txn-ref-bal-col">
                <small>Balance</small>
                <strong>${bal > 0.01 ? fmtRs(bal) : '₹ 0'}</strong>
              </div>
            </div>
            <div class="txn-ref-icons">
              ${readyControl}
              ${allowWa && !t.archived ? `<button type="button" class="txn-plain-ico txn-wa-only" data-action="share-bill-img" data-id="${esc(t.id)}" title="Share Bill" aria-label="Share Bill">${shareIconSvg}</button>` : ''}
              ${allowWa && !t.archived ? `<button type="button" class="txn-plain-ico txn-wa-only" data-action="send-ready-msg" data-id="${esc(t.id)}" title="Send Ready WhatsApp" aria-label="Send Ready WhatsApp">${readyMsgSvg}</button>` : ''}
            </div>
          </div>
        </article>`;
    }).join('');
  }

  function openPartyDetail(partyId) {
    const party = window.AppParties.find(p => p.id === partyId);
    if (!party) { activePartyId = null; AppActions.closeScreen(); return; }
    activePartyId = partyId;

    const allowDelTxn = window.AppRoles
      ? AppRoles.can('deleteTxn')
      : (window.AppUser && window.AppUser.role === 'Owner');
    const allowPdfStmt = window.AppRoles
      ? AppRoles.can('viewReports')
      : (window.AppUser && window.AppUser.role === 'Owner');
    const bal = window.getPartyBalance(party.id);
    const m = balMeta(bal);
    const st = buildStatement(party);
    const txSync = window.AppDB && AppDB.txnsSync;
    const cutoffYmd = txSync ? txSync.getCutoffYmd() : '';
    const hasAllForParty = !txSync || txSync.hasPartyHistory(party.id);
    const needsOlderParty = !hasAllForParty && (stmtAll || (cutoffYmd && stmtFrom < cutoffYmd));
    const wa = waDigits(party.phone);
    const callHref = party.phone ? `tel:${String(party.phone).replace(/\s+/g, '')}` : '';
    const pName = caps(party.name);
    const pParts = splitPartyAddress(party);
    const pAddr = [pParts.flatNo, pParts.area].filter(Boolean).join(', ') || (party.address ? caps(party.address) : '');
    const pNotes = party.notes ? caps(party.notes) : '';
    // Remind uses sendPartyReminderWhatsApp(party.id) with custom template + QR image

    AppActions.openScreen(`
      <div class="mod-header">
        <button class="mod-back" id="pd-back-btn">←</button>
        <div class="mod-title">CUSTOMER DETAILS</div>
        <button type="button" class="p-edit-top" id="pd-edit-btn">Edit</button>
      </div>
      <div class="mod-body" style="padding-bottom:36px;">
        <div class="p-hero">
          <div class="p-info">
            <div style="font-size:16px;font-weight:700;color:var(--brand-navy,#0D2B4E);line-height:1.25;text-transform:uppercase;word-break:break-word;">${esc(pName)}</div>
            <div style="font-size:12px;color:#475569;margin-top:3px;font-weight:500;">${esc(party.phone || 'No phone number')}</div>
            ${pAddr ? `<div style="font-size:11.5px;color:#64748B;margin-top:2px;line-height:1.35;white-space:normal;">${esc(pAddr)}</div>` : ''}
            ${pNotes ? `<div style="font-size:11px;color:#64748B;margin-top:3px;font-style:italic;white-space:normal;">${esc(pNotes)}</div>` : ''}
          </div>
          <div class="p-bal-wrap">
            <div style="font-size:10.5px;color:#64748b;">${m.label}</div>
            <div class="p-bal ${m.cls}" style="font-size:18px;">${fmtRs(bal)}</div>
          </div>
        </div>

        <div class="p-actions">
          ${callHref ? `<a class="p-act-btn" href="${callHref}">Call</a>` : `<button type="button" class="p-act-btn" disabled style="opacity:0.45;">No Phone</button>`}
          <button type="button" class="p-act-btn wa" id="pd-remind-btn">Remind</button>
          <button type="button" class="p-act-btn pay" id="pd-pay-btn">Take Payment</button>
        </div>

        <div class="pd-seg" id="pd-seg">
          <button type="button" class="pd-seg-btn ${partyDetailTab === 'BILLS' ? 'active' : ''}" data-pdt="BILLS">Bills (${getPartyTxns(party.id).length})</button>
          <button type="button" class="pd-seg-btn ${partyDetailTab === 'STATEMENT' ? 'active' : ''}" data-pdt="STATEMENT">Statement</button>
        </div>

        <div id="pd-bills-view" style="display:${partyDetailTab === 'BILLS' ? '' : 'none'};">
          ${needsOlderParty ? `
            <div class="stmt-older-bar">
              <span>Older paid bills (before ${fmtDate(cutoffYmd)}) not loaded yet</span>
              <button type="button" class="stmt-older-btn" id="pd-bills-load-older">Load All</button>
            </div>` : ''}
          ${renderPartyBillsCards(party)}
        </div>

        <div class="stmt-box" id="pd-stmt-view" style="display:${partyDetailTab === 'STATEMENT' ? '' : 'none'};">
          <div class="stmt-head">
            <h4>Party Statement</h4>
            <span style="font-size:11px;color:#64748b;">${st.rows.length} entries</span>
          </div>
          <div class="stmt-dates">
            <input type="date" id="st-from" value="${stmtFrom}" ${stmtAll ? 'disabled' : ''} />
            <input type="date" id="st-to" value="${stmtTo}" ${stmtAll ? 'disabled' : ''} />
            <button type="button" class="stmt-all-btn ${stmtAll ? 'active' : ''}" id="st-all-btn">All</button>
          </div>
          ${needsOlderParty ? `
            <div class="stmt-older-bar">
              <span>Older paid bills (before ${fmtDate(cutoffYmd)}) not loaded yet</span>
              <button type="button" class="stmt-older-btn" id="st-load-older">Load All</button>
            </div>` : ''}
          <div class="stmt-kpis">
            <div class="stmt-kpi"><small>Opening</small><strong>${st.opening < 0 ? '-' : ''}${fmtRs(st.opening)}</strong></div>
            <div class="stmt-kpi"><small>Billed / Paid</small><strong>${fmtRs(st.totalDr)} / ${fmtRs(st.totalCr)}</strong></div>
            <div class="stmt-kpi"><small>Closing</small><strong>${st.closing < 0 ? '-' : ''}${fmtRs(st.closing)}</strong></div>
          </div>
          <table class="stmt-table">
            <thead>
              <tr>
                <th>Date / Entry</th>
                <th class="stmt-num">Bill</th>
                <th class="stmt-num">Paid</th>
                <th class="stmt-num">Bal</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>OPENING BALANCE</strong></td>
                <td class="stmt-num">—</td>
                <td class="stmt-num">—</td>
                <td class="stmt-num"><strong>${st.opening < 0 ? '-' : ''}${fmtRs(st.opening)}</strong></td>
              </tr>
              ${st.rows.length ? st.rows.map(r => `
                <tr class="stmt-row-click" data-open-txn="${esc(r.id)}">
                  <td>
                    <div>${fmtDate(r.ymd)} • ${esc(r.title)}${r.isPay && allowDelTxn ? `<button type="button" class="stmt-del" data-del-pay="${esc(r.id)}" title="Delete">✕</button>` : ''}</div>
                    ${r.note ? `<div style="font-size:10px;color:#64748b;">${esc(r.note)}</div>` : ''}
                  </td>
                  <td class="stmt-num">${r.dr ? fmtRs(r.dr) : '—'}</td>
                  <td class="stmt-num" style="color:#047857;">${r.cr ? fmtRs(r.cr) : '—'}</td>
                  <td class="stmt-num">${r.bal < 0 ? '-' : ''}${fmtRs(r.bal)}</td>
                </tr>`).join('') : `
                <tr><td colspan="4" style="text-align:center;color:#64748b;padding:16px 4px;">No transactions in this period</td></tr>`}
            </tbody>
          </table>
          <div class="stmt-foot-btns ${allowPdfStmt ? '' : 'single'}">
            ${allowPdfStmt ? '<button type="button" class="stmt-pdf-btn" id="st-pdf-btn">📄 PDF Statement</button>' : ''}
            <button type="button" class="stmt-share" id="st-share-btn">Share on WhatsApp</button>
          </div>
        </div>
      </div>
      ${(!window.AppRoles || AppRoles.can('createTxn')) ? `
      <div class="pd-bottom-bar">
        <button type="button" class="pd-add-sale-btn" id="pd-add-sale-btn">
          <span>₹</span> Add Sale for ${esc(pName.split(' ')[0] || 'Customer')}
        </button>
      </div>` : ''}
    `);

    document.getElementById('pd-back-btn').onclick = () => { activePartyId = null; AppActions.closeScreen(); };
    const addSaleBtn = document.getElementById('pd-add-sale-btn');
    if (addSaleBtn) {
      addSaleBtn.onclick = () => {
        activePartyId = null;
        if (window.AppPos && typeof window.AppPos.openNewSaleForParty === 'function') {
          window.AppPos.openNewSaleForParty(party);
        } else {
          AppActions.trigger('add-new-sale');
        }
      };
    }
    document.getElementById('pd-edit-btn').onclick = () => openPartyForm(party);
    document.getElementById('pd-pay-btn').onclick = () => openPaymentModal(party);
    const remBtn = document.getElementById('pd-remind-btn');
    if (remBtn) remBtn.onclick = () => sendPartyReminderWhatsApp(party.id);

    const segEl = document.getElementById('pd-seg');
    if (segEl) {
      segEl.onclick = (e) => {
        const b = e.target.closest('.pd-seg-btn');
        if (!b) return;
        partyDetailTab = b.dataset.pdt;
        openPartyDetail(partyId);
      };
    }
    const billsOlderBtn = document.getElementById('pd-bills-load-older');
    if (billsOlderBtn && txSync) {
      billsOlderBtn.onclick = async () => {
        billsOlderBtn.disabled = true;
        billsOlderBtn.textContent = 'Loading...';
        await txSync.loadPartyHistory(partyId);
        openPartyDetail(partyId);
      };
    }

    document.getElementById('st-from').onchange = (e) => { stmtFrom = e.target.value || monthStartLocal(); stmtAll = false; openPartyDetail(partyId); };
    document.getElementById('st-to').onchange = (e) => { stmtTo = e.target.value || todayLocal(); stmtAll = false; openPartyDetail(partyId); };
    document.getElementById('st-all-btn').onclick = async () => {
      stmtAll = !stmtAll;
      if (stmtAll && txSync && !txSync.hasPartyHistory(partyId)) {
        showToast('Loading customer history...');
        await txSync.loadPartyHistory(partyId);
      }
      openPartyDetail(partyId);
    };
    const oldBtn = document.getElementById('st-load-older');
    if (oldBtn && txSync) {
      oldBtn.onclick = async () => {
        oldBtn.disabled = true;
        oldBtn.textContent = 'Loading...';
        await txSync.loadPartyHistory(partyId);
        openPartyDetail(partyId);
      };
    }

    document.querySelectorAll('[data-del-pay]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        await window.deletePaymentEntry(btn.dataset.delPay);
      };
    });

    document.querySelectorAll('[data-open-txn]').forEach(row => {
      row.onclick = (e) => {
        if (e.target.closest('[data-del-pay]')) return;
        const id = row.dataset.openTxn;
        if (id && window.AppActions) {
          activePartyId = null;
          AppActions.trigger('open-txn', { id });
        }
      };
    });

    const pdfBtn = document.getElementById('st-pdf-btn');
    if (pdfBtn) {
      pdfBtn.onclick = () => {
        if (window.AppReports && typeof window.AppReports.openCustomerStatement === 'function') {
          activePartyId = null;
          window.AppReports.openCustomerStatement(party.id);
        } else {
          showToast('Reports module not loaded');
        }
      };
    }

    document.getElementById('st-share-btn').onclick = () => {
      const rangeText = stmtAll ? 'All Time' : `${fmtDate(stmtFrom)} to ${fmtDate(stmtTo)}`;
      const msg = [
        `*Professional Laundrywala — Statement*`,
        `Customer: ${pName}`,
        `Period: ${rangeText}`,
        ``,
        `Opening Balance: ${st.opening < 0 ? '-' : ''}${fmtRs(st.opening)}`,
        `Total Billed: ${fmtRs(st.totalDr)}`,
        `Total Paid: ${fmtRs(st.totalCr)}`,
        `*Closing Balance: ${st.closing < 0 ? '-' : ''}${fmtRs(st.closing)}*`,
        ``,
        `Thank you for your business!`
      ].join('\n');
      window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    };
  }

  function refreshUI() {
    if (clubModalOpen) return;
    renderParties();
    if (activePartyId && !document.getElementById('party-form') && !document.querySelector('.p-modal-bg')) {
      const mod = document.getElementById('module-screen');
      if (mod && !mod.classList.contains('hidden')) openPartyDetail(activePartyId);
    }
  }

  AppActions.register('add-new-party', () => openPartyForm(null));
  AppActions.register('add-party', () => openPartyForm(null));
  AppActions.register('open-party', ({ id }) => { if (id) { stmtAll = true; partyDetailTab = 'BILLS'; openPartyDetail(id); } });
  AppActions.register('party-statement', ({ id }) => { if (id) { stmtAll = true; partyDetailTab = 'STATEMENT'; openPartyDetail(id); } });
  AppActions.register('party-take-pay', ({ id }) => {
    if (!id) return;
    if (!canReceivePay()) { showToast('Permission denied'); return; }
    const party = window.AppParties.find(p => p.id === id);
    if (party) openPaymentModal(party);
  });
  AppActions.register('party-remind-wa', ({ id }) => {
    if (id) sendPartyReminderWhatsApp(id);
  });

  mountContainer();

  if (AppDB.partiesSync) {
    AppDB.partiesSync.onChange(() => refreshUI(), () => showToast('Could not load parties'));
  } else {
    AppDB.collections.parties.onSnapshot((snap) => {
      window.AppParties = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      refreshUI();
    }, () => showToast('Could not load parties'));
  }

  if (AppDB.txnsSync) {
    AppDB.txnsSync.onChange(() => refreshUI());
  } else {
    AppDB.collections.txns.onSnapshot((snap) => {
      window.AppTxns = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      refreshUI();
    }, () => {});
  }
})();
