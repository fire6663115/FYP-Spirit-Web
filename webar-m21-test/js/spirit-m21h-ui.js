/* M21i Cross-Page Handoff Receiver & Trilingual Sync (ZH / EN / BM) for AR Portal, Live HUD, WebXR & Codex.
 * Strictly UI-layer only — never touches MindAR tracking, anchor matrices, WebXR session, or discovery storage.
 */
(function () {
  'use strict';

  const LANG_KEY = 'sealritnet.lang.v1';
  const HANDOFF_KEY = 'sealritnet.ar_handoff.v1';

  const COPY = {
    zh: {
      backNet: '封灵网',
      brandSub: '限灵 · SEALRIT',
      tagline: '平放实体卡，唤醒眼前限灵',
      btnAr: 'AR',
      btnCodex: '图鉴',
      statusIdle: '把卡牌平放，在安全的环境中开始。',
      privacy: '启动后仅于本机调用摄像头进行卡牌识别与合影，请留意周围环境安全。',
      codexTitle: '限灵图鉴',
      codexBackAr: '返回 AR',
      exitAr: '退出',
      sessionCodex: '图鉴',
      scanGuide: '请将卡牌平放桌面，镜头对准正面',
      detach: '合影',
      xrEnter: '踏入现实',
      snap: '拍照',
      full: '全屏',
      xrStart: '进入空间',
      xrPlace: '放置',
      xrReplace: '重新放置',
      xrBack: '返回',
    },
    en: {
      backNet: 'SealritNet',
      brandSub: '限灵 · SEALRIT',
      tagline: 'Place card flat to summon Sealrit',
      btnAr: 'AR',
      btnCodex: 'Codex',
      statusIdle: 'Place the card flat and start in a safe space.',
      privacy: 'Camera stays strictly on-device for card recognition and photos.',
      codexTitle: 'Sealrit Codex',
      codexBackAr: 'Back to AR',
      exitAr: 'Exit',
      sessionCodex: 'Codex',
      scanGuide: 'Place card flat and aim camera at front',
      detach: 'Photo',
      xrEnter: 'Real Space',
      snap: 'Snap',
      full: 'Full',
      xrStart: 'Enter XR',
      xrPlace: 'Place',
      xrReplace: 'Reposition',
      xrBack: 'Back',
    },
    ms: {
      backNet: 'Jaringan Sealrit',
      brandSub: '限灵 · SEALRIT',
      tagline: 'Letak kad rata untuk menyeru Sealrit',
      btnAr: 'AR',
      btnCodex: 'Arkib',
      statusIdle: 'Letakkan kad secara rata di ruang yang selamat.',
      privacy: 'Kamera hanya digunakan pada peranti ini untuk imbasan kad dan foto.',
      codexTitle: 'Arkib Sealrit',
      codexBackAr: 'Kembali',
      exitAr: 'Keluar',
      sessionCodex: 'Arkib',
      scanGuide: 'Letak kad rata dan halakan kamera',
      detach: 'Foto',
      xrEnter: 'Ruang AR',
      snap: 'Rakam',
      full: 'Penuh',
      xrStart: 'Masuk XR',
      xrPlace: 'Letak',
      xrReplace: 'Letak Semula',
      xrBack: 'Kembali',
    },
  };

  function consumeHandoff() {
    let payload = null;
    try {
      const raw = sessionStorage.getItem(HANDOFF_KEY);
      if (raw) {
        sessionStorage.removeItem(HANDOFF_KEY);
        payload = JSON.parse(raw);
      }
    } catch (_) {}
    if (!payload || !payload.ts) return null;
    if (Math.abs(Date.now() - Number(payload.ts)) > 4000) return null;
    return payload;
  }

  function detectLang(handoff) {
    if (handoff && handoff.lang && COPY[handoff.lang]) return handoff.lang;
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved && COPY[saved]) return saved;
    } catch (_) {}
    const nav = (navigator.language || 'zh').toLowerCase();
    if (nav.startsWith('ms') || nav.startsWith('id')) return 'ms';
    if (nav.startsWith('en')) return 'en';
    return 'zh';
  }

  function applyLang(lang) {
    const d = COPY[lang] || COPY.zh;
    try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;

    const set = (id, text) => { const n = document.getElementById(id); if (n) n.textContent = text; };
    set('m21h-back-label', d.backNet);
    set('m21h-brand-sub', d.brandSub);
    set('m21h-tagline', d.tagline);
    set('m21h-ar-label', d.btnAr);
    set('m21h-codex-label', d.btnCodex);
    set('m21h-privacy', d.privacy);
    set('m21h-codex-title', d.codexTitle);
    set('m21h-codex-back', d.codexBackAr);

    // Live AR diamond buttons & WebXR diamond buttons
    set('btn-exit-ar', d.exitAr);
    set('btn-session-codex', d.sessionCodex);
    set('btn-detach', d.detach);
    set('btn-xr-m18', d.xrEnter);
    set('btn-snap', d.snap);
    set('btn-full', d.full);
    set('xr-start', d.xrStart);
    set('xr-place', d.xrPlace);
    set('xr-replace', d.xrReplace);
    set('xr-back', d.xrBack);

    const guide = document.getElementById('scan-guide');
    if (guide && /卡牌平放|Place card|Letak kad/.test(guide.textContent)) {
      guide.textContent = d.scanGuide;
    }

    const st = document.getElementById('launch-status');
    if (st && (st.dataset.idle === '1' || /卡牌平放|card flat|kad secara rata/.test(st.textContent))) {
      st.textContent = d.statusIdle;
      st.dataset.idle = '1';
    }

    document.querySelectorAll('.m21h-lang-btn[data-lang]').forEach(b => {
      b.classList.toggle('active', b.dataset.lang === lang);
    });
  }

  function init() {
    if (new URLSearchParams(location.search).get('diag') === '1') {
      document.body.dataset.diag = '1';
    }
    const handoff = consumeHandoff();
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (handoff && !reduced && document.body.dataset.appMode === 'home') {
      document.body.classList.add('handoff-incoming');
      setTimeout(() => document.body.classList.remove('handoff-incoming'), 1100);
    }

    const lang = detectLang(handoff);
    applyLang(lang);

    document.querySelectorAll('.m21h-lang-btn[data-lang]').forEach(b => {
      b.addEventListener('click', () => applyLang(b.dataset.lang));
    });

    window.SpiritM21hUI = { applyLang, consumedHandoff: Boolean(handoff) };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
