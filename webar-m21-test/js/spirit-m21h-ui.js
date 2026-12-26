/* M21k UI Controller:
 * - Default language = English ('en') on first visit (persists user choice via sealritnet.lang.v1).
 * - Full EN / ZH / BM localization across Launch Portal, Live AR Diamond HUD, Photo Distance Slider, WebXR & Codex.
 * - Cross-page SealritNet -> AR morph transition (gold '封' diamond flips into official Sealrit Logo).
 * - Rear-camera 60fps + continuous AF/AE/AWB tuning + optional Torch gold diamond toggle + FastTrack attach.
 */
(function () {
  'use strict';

  const LANG_KEY = 'sealritnet.lang.v1';
  const HANDOFF_KEY = 'sealritnet.ar_handoff.v1';

  const COPY = {
    en: {
      backNet: 'SealritNet',
      tagline: 'Place card flat to summon Sealrit',
      btnAr: 'AR',
      btnCodex: 'Codex',
      statusIdle: 'Place the card flat and start in a safe space.',
      privacy: 'Camera stays strictly on-device for card recognition and photos.',
      codexTitle: 'Sealrit Codex',
      codexBackAr: 'Back to AR',
      exitAr: 'Exit',
      torchOff: 'Light',
      torchOn: 'Light On',
      sessionCodex: 'Codex',
      scanGuide: 'Place card flat and aim at front',
      scanGuideDetached: 'Drag to rotate or move',
      detach: 'Photo',
      reattach: 'Card',
      xrEnter: 'Real Space',
      snap: 'Snap',
      full: 'Full',
      distLabel: 'Distance',
      pureSpirit: 'Pure Spirit',
      xrStart: 'Enter XR',
      xrPlace: 'Place',
      xrReplace: 'Reposition',
      xrSnap: 'Snap',
      xrBack: 'Back',
      xrPhotoSave: 'Save Photo',
      xrPhotoClose: 'Resume',
      photoHint: 'Photo generated locally on this device. Tap Save or long-press the image.',
      photoSave: 'Save Photo',
      photoClose: 'Back to AR',
    },
    zh: {
      backNet: '封灵网',
      tagline: '平放实体卡，唤醒眼前限灵',
      btnAr: 'AR',
      btnCodex: '图鉴',
      statusIdle: '把卡牌平放，在安全的环境中开始。',
      privacy: '启动后仅于本机调用摄像头进行卡牌识别与合影，请留意周围环境安全。',
      codexTitle: '限灵图鉴',
      codexBackAr: '返回 AR',
      exitAr: '退出',
      torchOff: '补光',
      torchOn: '补光开',
      sessionCodex: '图鉴',
      scanGuide: '请将卡牌平放桌面，镜头对准正面',
      scanGuideDetached: '单指旋转或移动位置',
      detach: '合影',
      reattach: '卡面',
      xrEnter: '踏入现实',
      snap: '拍照',
      full: '全屏',
      distLabel: '构图距离',
      pureSpirit: '纯灵值',
      xrStart: '进入空间',
      xrPlace: '放置',
      xrReplace: '重新放置',
      xrSnap: '拍照',
      xrBack: '返回',
      xrPhotoSave: '保存照片',
      xrPhotoClose: '继续',
      photoHint: '照片仅在本机生成。点击保存；若未自动下载可长按保存。',
      photoSave: '保存照片',
      photoClose: '返回 AR',
    },
    ms: {
      backNet: 'Jaringan Sealrit',
      tagline: 'Letak kad rata untuk menyeru Sealrit',
      btnAr: 'AR',
      btnCodex: 'Arkib',
      statusIdle: 'Letakkan kad secara rata di ruang yang selamat.',
      privacy: 'Kamera hanya digunakan pada peranti ini untuk imbasan kad dan foto.',
      codexTitle: 'Arkib Sealrit',
      codexBackAr: 'Kembali',
      exitAr: 'Keluar',
      torchOff: 'Lampu',
      torchOn: 'Lampu On',
      sessionCodex: 'Arkib',
      scanGuide: 'Letak kad rata dan halakan kamera',
      scanGuideDetached: 'Seret untuk putar atau gerak',
      detach: 'Foto',
      reattach: 'Kad',
      xrEnter: 'Ruang AR',
      snap: 'Rakam',
      full: 'Penuh',
      distLabel: 'Jarak',
      pureSpirit: 'Nilai Roh',
      xrStart: 'Masuk XR',
      xrPlace: 'Letak',
      xrReplace: 'Letak Semula',
      xrSnap: 'Rakam',
      xrBack: 'Kembali',
      xrPhotoSave: 'Simpan',
      xrPhotoClose: 'Sambung',
      photoHint: 'Foto dijana pada peranti ini sahaja. Tekan Simpan atau tekan lama gambar.',
      photoSave: 'Simpan',
      photoClose: 'Kembali AR',
    },
  };

  let currentLang = 'en';
  let torchOn = false;
  let activeTrack = null;
  let lastCard = null;
  let lastDetached = false;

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

  // Default to English ('en') on first visit; respect saved user choice or handoff lang.
  function detectLang(handoff) {
    if (handoff && handoff.lang && COPY[handoff.lang]) return handoff.lang;
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved && COPY[saved]) return saved;
    } catch (_) {}
    return 'en';
  }

  function getCopy() {
    return COPY[currentLang] || COPY.en;
  }

  function syncTorchLabel() {
    const btn = document.getElementById('btn-torch');
    if (!btn) return;
    const d = getCopy();
    btn.textContent = torchOn ? d.torchOn : d.torchOff;
    btn.classList.toggle('torch-on', torchOn);
    btn.setAttribute('aria-pressed', String(torchOn));
  }

  function formatMonsterCard(card) {
    if (!card) return;
    lastCard = card;
    const d = getCopy();
    const uiName = document.getElementById('ui-name');
    const uiTier = document.getElementById('ui-tier');
    const uiPower = document.getElementById('ui-power');
    const m = card.monster || {};
    if (uiName) {
      if (currentLang === 'zh') uiName.textContent = m.nameZh || card.name || '';
      else uiName.textContent = m.nameEn || m.nameZh || card.name || '';
    }
    if (uiTier) {
      const rawTier = card.tier || m.tier || '—';
      if (currentLang === 'zh') uiTier.textContent = rawTier;
      else {
        const shortCode = String(rawTier).match(/^(EX|SS|S|A|B|C\+|C|D\+|D)/i);
        uiTier.textContent = shortCode ? `Rank ${shortCode[1].toUpperCase()}` : rawTier;
      }
    }
    if (uiPower) {
      const pVal = window.SpiritData?.formatPower ? window.SpiritData.formatPower(card.power) : card.power;
      uiPower.textContent = `${d.pureSpirit}: ${pVal}`;
    }
  }

  function syncDetachLabels(isDetached) {
    lastDetached = !!isDetached;
    const d = getCopy();
    const btnDetach = document.getElementById('btn-detach');
    if (btnDetach) btnDetach.textContent = lastDetached ? d.reattach : d.detach;
    const guide = document.getElementById('scan-guide');
    if (guide) guide.textContent = lastDetached ? d.scanGuideDetached : d.scanGuide;
  }

  function applyLang(lang) {
    currentLang = COPY[lang] ? lang : 'en';
    const d = getCopy();
    try { localStorage.setItem(LANG_KEY, currentLang); } catch (_) {}
    document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : currentLang;

    const set = (id, text) => { const n = document.getElementById(id); if (n) n.textContent = text; };
    set('m21h-back-label', d.backNet);
    set('m21h-tagline', d.tagline);
    set('m21h-ar-label', d.btnAr);
    set('m21h-codex-label', d.btnCodex);
    set('m21h-privacy', d.privacy);
    set('m21h-codex-title', d.codexTitle);
    set('m21h-codex-back', d.codexBackAr);

    set('btn-exit-ar', d.exitAr);
    set('btn-session-codex', d.sessionCodex);
    set('btn-xr-m18', d.xrEnter);
    set('btn-snap', d.snap);
    set('btn-full', d.full);
    set('reality-distance-label', d.distLabel);
    set('xr-start', d.xrStart);
    set('xr-place', d.xrPlace);
    set('xr-replace', d.xrReplace);
    set('xr-snap', d.xrSnap);
    set('xr-back', d.xrBack);
    set('xr-photo-save', d.xrPhotoSave);
    set('xr-photo-close', d.xrPhotoClose);
    set('photo-save', d.photoSave);
    set('photo-close', d.photoClose);
    const photoP = document.querySelector('#photo-preview p');
    if (photoP) photoP.textContent = d.photoHint;

    syncTorchLabel();
    syncDetachLabels(lastDetached);
    if (lastCard) formatMonsterCard(lastCard);

    const st = document.getElementById('launch-status');
    if (st && (st.dataset.idle === '1' || /卡牌平放|card flat|kad secara rata/.test(st.textContent))) {
      st.textContent = d.statusIdle;
      st.dataset.idle = '1';
    }

    document.querySelectorAll('.m21h-lang-btn[data-lang]').forEach(b => {
      b.classList.toggle('active', b.dataset.lang === currentLang);
    });
  }

  async function setTorch(nextOn) {
    const btn = document.getElementById('btn-torch');
    if (!activeTrack || activeTrack.readyState !== 'live') {
      torchOn = false;
      syncTorchLabel();
      return;
    }
    try {
      await activeTrack.applyConstraints({ advanced: [{ torch: !!nextOn }] });
      torchOn = !!nextOn;
    } catch (_) {
      torchOn = false;
      if (btn) btn.hidden = true;
    }
    syncTorchLabel();
  }

  function tuneCameraTrack() {
    const btn = document.getElementById('btn-torch');
    const sys = window.SpiritApp?.camera?.system;
    if (sys?.controller && window.SpiritFastTrack) {
      window.SpiritFastTrack.attach(sys.controller);
    }
    const video = sys?.video || document.querySelector('video');
    const track = video?.srcObject?.getVideoTracks?.()[0];
    if (!track || track.readyState !== 'live') {
      activeTrack = null;
      torchOn = false;
      if (btn) btn.hidden = true;
      return;
    }
    activeTrack = track;
    if (typeof track.getCapabilities !== 'function') return;
    let caps = {};
    try { caps = track.getCapabilities() || {}; } catch (_) {}

    // Request 60fps separately if supported to halve motion blur & inter-frame pixel jump
    if (caps.frameRate && caps.frameRate.max >= 55 && typeof track.applyConstraints === 'function') {
      Promise.resolve(track.applyConstraints({ frameRate: { ideal: 60 } })).catch(() => {});
    }

    const adv = {};
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) adv.focusMode = 'continuous';
    if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) adv.exposureMode = 'continuous';
    if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) adv.whiteBalanceMode = 'continuous';
    if (Object.keys(adv).length > 0 && typeof track.applyConstraints === 'function') {
      Promise.resolve(track.applyConstraints({ advanced: [adv] })).catch(() => {});
    }

    if (btn) {
      btn.hidden = !caps.torch;
      torchOn = false;
      syncTorchLabel();
    }
  }

  function bindCameraHooks() {
    const scene = document.getElementById('ar-scene');
    const btnTorch = document.getElementById('btn-torch');
    if (btnTorch) {
      btnTorch.addEventListener('click', () => { void setTorch(!torchOn); });
    }
    if (scene) {
      scene.addEventListener('arReady', () => {
        const ctrl = window.SpiritApp?.camera?.system?.controller;
        if (ctrl && window.SpiritFastTrack) window.SpiritFastTrack.attach(ctrl);
        setTimeout(tuneCameraTrack, 160);
      });
    }
    document.getElementById('btn-exit-ar')?.addEventListener('click', () => { void setTorch(false); });
    document.getElementById('btn-xr-m18')?.addEventListener('click', () => { void setTorch(false); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && torchOn) void setTorch(false);
    });
    const obs = new MutationObserver(() => {
      if (document.body.dataset.appMode === 'ar') setTimeout(tuneCameraTrack, 320);
      else if (torchOn) void setTorch(false);
    });
    obs.observe(document.body, { attributes: true, attributeFilter: ['data-app-mode'] });
  }

  function init() {
    if (new URLSearchParams(location.search).get('diag') === '1') {
      document.body.dataset.diag = '1';
    }
    const handoff = consumeHandoff();
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (handoff && !reduced && document.body.dataset.appMode === 'home') {
      document.body.classList.add('handoff-incoming');
      setTimeout(() => document.body.classList.remove('handoff-incoming'), 1250);
    }

    const lang = detectLang(handoff);
    applyLang(lang);

    document.querySelectorAll('.m21h-lang-btn[data-lang]').forEach(b => {
      b.addEventListener('click', () => applyLang(b.dataset.lang));
    });

    bindCameraHooks();
    window.SpiritM21hUI = {
      applyLang,
      getLang: () => currentLang,
      formatMonsterCard,
      syncDetachLabels,
      consumedHandoff: Boolean(handoff),
      tuneCameraTrack,
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
