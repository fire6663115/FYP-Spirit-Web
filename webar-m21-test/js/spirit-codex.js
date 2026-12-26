/* M21p Gold Diamond Codex Logic — Full ZH / EN / BM Trilingual Lore, True Lore Height & Zero Boilerplate. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const LANG_KEY = 'sealritnet.lang.v1';
  let viewer = null;
  let version = 0;
  let storage;
  let currentDetailId = null;
  try { storage = localStorage; } catch (_) {}

  const COPY = {
    en: {
      codexTitle: 'Codex',
      backAr: 'AR',
      backNet: 'SealritNet',
      backList: 'Back',
      sealed: 'SEALED',
      dragRotate: 'Drag to rotate',
      loadingModel: 'Loading 3D model…',
      modelErr: '3D model unavailable',
      lblPower: 'Pure Spirit',
      lblLocation: 'Location',
      lblHeight: 'Height',
      lblIntro: 'Profile',
      lblStory: 'Story',
      lblSkill: 'Signature Skill',
      meterUnit: ' m',
      classMap: {
        '奥祸级': 'Ao-Huo Tier',
        '凌象级': 'Ling-Xiang Tier',
        '初灵级': 'Chu-Ling Tier',
        '俯世级': 'Fu-Shi Tier',
        '特灵级': 'Te-Ling Tier',
        '异常概念级': 'Anomaly Concept',
        '鸣泣级': 'Ming-Qi Tier',
        '乾凶级': 'Qian-Xiong Tier',
        '封面级': 'Apex Tier',
      },
    },
    zh: {
      codexTitle: '限灵图鉴',
      backAr: '返回 AR',
      backNet: '封灵网',
      backList: '返回',
      sealed: '未解封',
      dragRotate: '拖动旋转',
      loadingModel: '模型加载中…',
      modelErr: '模型暂不可用',
      lblPower: '纯灵值',
      lblLocation: '出没地点',
      lblHeight: '真实身高',
      lblIntro: '限灵简介',
      lblStory: '背景故事',
      lblSkill: '专属技能',
      meterUnit: ' m',
      classMap: {},
    },
    ms: {
      codexTitle: 'Arkib',
      backAr: 'AR',
      backNet: 'Jaringan Sealrit',
      backList: 'Kembali',
      sealed: 'TERKUNCI',
      dragRotate: 'Seret untuk putar',
      loadingModel: 'Memuatkan model 3D…',
      modelErr: 'Model 3D tidak tersedia',
      lblPower: 'Nilai Roh',
      lblLocation: 'Lokasi',
      lblHeight: 'Ketinggian',
      lblIntro: 'Pengenalan',
      lblStory: 'Kisah Latar',
      lblSkill: 'Kemahiran',
      meterUnit: ' m',
      classMap: {
        '奥祸级': 'Tahap Ao-Huo',
        '凌象级': 'Tahap Ling-Xiang',
        '初灵级': 'Tahap Chu-Ling',
        '俯世级': 'Tahap Fu-Shi',
        '特灵级': 'Tahap Te-Ling',
        '异常概念级': 'Konsep Anomali',
        '鸣泣级': 'Tahap Ming-Qi',
        '乾凶级': 'Tahap Qian-Xiong',
        '封面级': 'Tahap Apex',
      },
    },
  };

  function getLang() {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved && COPY[saved]) return saved;
    } catch (_) {}
    return 'en';
  }

  function pickI18n(map, fallback, lang) {
    if (map && typeof map === 'object') {
      const hit = map[lang];
      if (typeof hit === 'string' && hit.trim()) return hit.trim();
      const fb = map.en || map.zh || map.ms;
      if (typeof fb === 'string' && fb.trim()) return fb.trim();
    }
    return typeof fallback === 'string' ? fallback.trim() : '';
  }

  function parseTier(rawTier, lang) {
    const str = String(rawTier || '').trim();
    const gradeMatch = str.match(/(EX|SS|S\+|S|A\+|A|B\+|B|C\+|C|D\+|D)/i);
    const grade = gradeMatch ? gradeMatch[1].toUpperCase() : '—';
    const zhClassMatch = str.match(/[\u4e00-\u9fa5]+级/);
    const zhClass = zhClassMatch ? zhClassMatch[0] : str.replace(grade, '').replace(/[()（）\s]/g, '').trim();
    const d = COPY[lang] || COPY.en;
    const classLabel = (d.classMap && d.classMap[zhClass]) || zhClass || '—';
    return { grade, classLabel };
  }

  function monsterName(monster, lang) {
    if (lang === 'zh') return monster.nameZh || monster.nameEn || '';
    return monster.nameEn || monster.nameZh || '';
  }

  function formatHeightM(value, unit) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return '—';
    const text = Number.isInteger(num) ? String(num) : String(Math.round(num * 10) / 10);
    return text + unit;
  }

  const app = { catalog: null, store: new SpiritData.UnlockStore(storage) };
  window.SpiritCodex = app;
  app.getViewer = () => viewer;

  function field(title, value, extraClass) {
    const section = document.createElement('section');
    section.className = 'codex-field' + (extraClass ? ' ' + extraClass : '');
    const h = document.createElement('h3');
    const p = document.createElement('p');
    h.textContent = title;
    p.textContent = (value === null || value === undefined || value === '')
      ? '—'
      : (typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value));
    section.append(h, p);
    return section;
  }

  function statTile(label, value) {
    const box = document.createElement('div');
    box.className = 'codex-stat-tile';
    const lbl = document.createElement('span');
    lbl.className = 'codex-stat-label';
    lbl.textContent = label;
    const val = document.createElement('strong');
    val.className = 'codex-stat-value';
    val.textContent = value || '—';
    box.append(lbl, val);
    return box;
  }

  function syncChrome() {
    const lang = getLang();
    const d = COPY[lang] || COPY.en;
    const set = (id, text) => { const n = $(id); if (n) n.textContent = text; };
    set('m21h-codex-title', d.codexTitle);
    set('m21h-codex-back', d.backAr);
    set('m21h-back-label', d.backNet);
    set('codex-close', d.backList);
  }

  app.render = () => {
    syncChrome();
    if (!app.catalog) return;
    const lang = getLang();
    const d = COPY[lang] || COPY.en;
    const grid = $('codex-grid');
    grid.replaceChildren();

    let unlockedCount = 0;
    app.catalog.monsters.forEach((monster, idx) => {
      const unlocked = app.store.has(monster.id);
      if (unlocked) unlockedCount++;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'codex-record';
      button.dataset.monsterId = monster.id;
      button.disabled = !unlocked;

      const artWrap = document.createElement('div');
      artWrap.className = 'codex-card-art-wrap';
      const frame = document.createElement('div');
      frame.className = 'codex-card-frame';
      if (unlocked && monster.cardImage) {
        const image = document.createElement('img');
        image.src = monster.cardImage;
        image.alt = monsterName(monster, lang);
        image.loading = 'lazy';
        frame.append(image);
      } else {
        const sealed = document.createElement('div');
        sealed.className = 'codex-sealed-card';
        const dm = document.createElement('span');
        dm.className = 'codex-sealed-diamond';
        const glyph = document.createElement('i');
        glyph.textContent = '封';
        dm.append(glyph);
        sealed.append(dm);
        frame.append(sealed);
      }
      artWrap.append(frame);

      const side = document.createElement('div');
      side.className = 'codex-card-side';

      const num = document.createElement('span');
      num.className = 'codex-card-no';
      num.textContent = '#' + String(monster.number || (idx + 1)).padStart(2, '0');

      const rankBox = document.createElement('div');
      rankBox.className = 'codex-slanted-rank';
      const { grade, classLabel } = parseTier(monster.tier, lang);

      const gradeEl = document.createElement('span');
      gradeEl.className = 'codex-rank-grade';
      gradeEl.textContent = unlocked ? grade : '???';

      const classEl = document.createElement('span');
      classEl.className = 'codex-rank-class';
      classEl.textContent = unlocked ? classLabel : d.sealed;

      rankBox.append(gradeEl, classEl);

      const foot = document.createElement('div');
      foot.className = 'codex-card-foot';
      const nameEl = document.createElement('strong');
      nameEl.className = 'codex-card-name';
      nameEl.textContent = unlocked ? monsterName(monster, lang) : '???';
      foot.append(nameEl);
      if (unlocked) {
        const arrow = document.createElement('span');
        arrow.className = 'codex-card-arrow';
        arrow.textContent = '◆';
        foot.append(arrow);
      }

      side.append(num, rankBox, foot);
      button.append(artWrap, side);
      button.addEventListener('click', () => app.open(monster.id));
      grid.append(button);
    });

    $('codex-status').textContent = `${unlockedCount} / ${app.catalog.monsters.length}`;
  };

  function renderDetailFields(monster) {
    const lang = getLang();
    const d = COPY[lang] || COPY.en;
    const { grade, classLabel } = parseTier(monster.tier, lang);

    $('detail-title').textContent = monsterName(monster, lang);
    const badge = $('detail-rank-badge');
    if (badge) {
      badge.replaceChildren();
      const g = document.createElement('span'); g.className = 'd-grade'; g.textContent = grade;
      const c = document.createElement('span'); c.className = 'd-class'; c.textContent = classLabel;
      badge.append(g, c);
    }

    const fields = $('detail-fields');
    fields.replaceChildren();

    const strip = document.createElement('div');
    strip.className = 'codex-meta-strip';
    strip.append(
      statTile(d.lblPower, SpiritData.formatPower(monster.power)),
      statTile(d.lblHeight, formatHeightM(monster.realityHeightM, d.meterUnit)),
      statTile(d.lblLocation, pickI18n(monster.locationI18n, monster.location, lang)),
    );
    fields.append(strip);

    const introText = pickI18n(monster.introI18n, monster.intro, lang);
    if (introText) fields.append(field(d.lblIntro, introText, 'codex-field-intro'));

    const storyText = pickI18n(monster.storyI18n, monster.story, lang);
    if (storyText) fields.append(field(d.lblStory, storyText, 'codex-field-story'));

    if (Array.isArray(monster.skills) && monster.skills.length) {
      monster.skills.forEach(s => {
        const sName = pickI18n(s.nameI18n, s.name, lang) || d.lblSkill;
        const sDesc = pickI18n(s.descriptionI18n, s.description, lang);
        if (sDesc) {
          fields.append(field(`${d.lblSkill} · ${sName}`, sDesc, 'codex-field-skill'));
        }
      });
    }
  }

  app.close = () => {
    currentDetailId = null;
    version++;
    viewer?.close();
    viewer = null;
    $('codex-detail').hidden = true;
    $('codex-grid').hidden = false;
    $('codex-model').replaceChildren();
    app.render();
  };

  app.open = async id => {
    const monster = app.catalog.monsters.find(m => m.id === id);
    if (!monster || !app.store.has(id)) return false;
    currentDetailId = id;
    version++;
    const token = version;
    viewer?.close();
    $('codex-model').replaceChildren();
    $('codex-grid').hidden = true;
    $('codex-detail').hidden = false;
    syncChrome();
    renderDetailFields(monster);

    const d = COPY[getLang()] || COPY.en;
    $('model-status').textContent = d.loadingModel;
    const selected = new SpiritViewer.ModelViewer($('codex-model'));
    viewer = selected;
    try {
      await selected.load(monster.modelUrl);
      if (token === version) $('model-status').textContent = (COPY[getLang()] || COPY.en).dragRotate;
    } catch (_) {
      selected.close();
      if (token === version) $('model-status').textContent = (COPY[getLang()] || COPY.en).modelErr;
    }
    return true;
  };

  $('codex-close').addEventListener('click', () => app.close());
  window.addEventListener('pagehide', () => viewer?.close());
  window.addEventListener('storage', () => {
    app.store = new SpiritData.UnlockStore(storage);
    if (!$('codex-detail').hidden) app.close();
    else app.render();
  });

  document.addEventListener('click', ev => {
    const btn = ev.target.closest('.m21h-lang-btn[data-lang]');
    if (!btn) return;
    setTimeout(() => {
      syncChrome();
      if (currentDetailId && app.catalog) {
        const m = app.catalog.monsters.find(x => x.id === currentDetailId);
        if (m) renderDetailFields(m);
        const ms = $('model-status');
        if (ms && /Drag|拖动|Seret/.test(ms.textContent)) ms.textContent = (COPY[getLang()] || COPY.en).dragRotate;
      } else {
        app.render();
      }
    }, 0);
  });

  app.ready = SpiritData.load().then(data => {
    app.catalog = data;
    app.render();
    const m = /^#monster-([a-zA-Z0-9_-]+)$/.exec(location.hash || '');
    if (m) {
      const id = m[1];
      if (app.store.has(id)) app.open(id);
      else {
        const btn = document.querySelector('[data-monster-id="' + id + '"]');
        if (btn) btn.scrollIntoView({ block: 'center' });
      }
    }
    return data;
  }).catch(error => {
    $('codex-status').textContent = error.message;
    throw error;
  });
  app.ready.catch(() => {});
})();
