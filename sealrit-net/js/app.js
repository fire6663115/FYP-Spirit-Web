/* 封灵网 / SealritNet / Jaringan Sealrit main interactive controller.
 * Strict textContent rendering for all user inputs (zero XSS), isolated storage keys,
 * seamless two-way navigation with standalone WebAR (../webar-m21-test/).
 */
(function () {
  'use strict';

  const { SEALRITS, UI, getSealrit, sealritLabel } = window.SealritI18n;
  const { SEED_POSTS } = window.SealritFeedData;
  const { MAX_LEN, validateSubmission } = window.SealritModeration;
  const { LocalFeedStore } = window.SealritStore;

  const GATE_SESSION_KEY = 'sealritnet.gate.v1';
  const LANG_KEY = 'sealritnet.lang.v1';
  const AR_BASE = '../webar-m21-test/';

  let storage;
  try { storage = window.localStorage; } catch (_) { storage = null; }
  const store = new LocalFeedStore(storage);

  const params = new URLSearchParams(window.location.search);
  let lang = (() => {
    const q = params.get('lang');
    if (q && UI[q]) return q;
    try {
      const saved = storage && storage.getItem(LANG_KEY);
      if (saved && UI[saved]) return saved;
    } catch (_) {}
    return 'zh';
  })();

  let modMode = params.get('mod') === '1';
  let activeView = 'feed';
  let filterKind = 'all';      // all | video | text | user
  let filterMonster = 'all';   // all | monster.id
  const openComments = new Set(['post-09-shisu', 'post-01-vortex']);

  const $ = id => document.getElementById(id);
  const t = key => (UI[lang] && UI[lang][key]) || UI.zh[key] || key;

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setLang(next) {
    if (!UI[next]) return;
    lang = next;
    document.documentElement.lang = next === 'zh' ? 'zh-CN' : next === 'ms' ? 'ms-MY' : 'en';
    try { if (storage) storage.setItem(LANG_KEY, next); } catch (_) {}
    renderAll();
  }

  function dismissGate() {
    const gate = $('access-gate');
    if (gate) gate.classList.add('hidden');
    try { sessionStorage.setItem(GATE_SESSION_KEY, '1'); } catch (_) {}
  }

  function initGate() {
    let passed = false;
    try { passed = sessionStorage.getItem(GATE_SESSION_KEY) === '1'; } catch (_) {}
    if (passed || params.get('skipGate') === '1') {
      $('access-gate').classList.add('hidden');
      return;
    }
    $('gate-enter').addEventListener('click', dismissGate);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !$('access-gate').classList.contains('hidden')) dismissGate();
    });
  }

  function switchView(view) {
    activeView = view;
    document.querySelectorAll('.view-panel').forEach(p => p.classList.toggle('active', p.id === 'view-' + view));
    document.querySelectorAll('.diamond-item[data-view]').forEach(btn => {
      const isAct = btn.dataset.view === view;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-current', isAct ? 'page' : 'false');
    });
    if (view === 'compose') renderModPanel();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderChrome() {
    document.title = t('pageTitle');
    $('brand-title').textContent = t('siteName');
    $('brand-sub-text').textContent = t('siteSub');
    $('top-slogan').textContent = t('slogan');

    $('gate-stamp').textContent = t('gateStamp');
    $('gate-title').textContent = t('gateTitle');
    $('gate-sub').textContent = t('gateSub');
    $('gate-enter').textContent = t('gateBtn');

    $('nav-label-feed').textContent = t('navFeed');
    $('nav-label-compose').textContent = t('navCompose');
    $('nav-label-ar').textContent = t('navAR');
    $('nav-label-credits').textContent = t('navCredits');
    $('nav-ar-link').href = AR_BASE;

    document.querySelectorAll('.lang-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.lang === lang);
      b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    });

    const modBtn = $('mod-toggle');
    const pendingCount = store.listPending().length;
    modBtn.textContent = `${t('modMode')}${pendingCount ? ' (' + pendingCount + ')' : ''}`;
    modBtn.classList.toggle('active', modMode);
    modBtn.hidden = !modMode && pendingCount === 0;

    const badge = $('nav-pending-badge');
    badge.hidden = pendingCount === 0;
    badge.textContent = String(pendingCount);

    // Compose labels
    $('compose-title').textContent = t('composeTitle');
    $('compose-note').textContent = t('composeNote');
    $('compose-demo-banner').textContent = t('composeDemoBanner');
    $('lbl-alias').textContent = t('fieldAlias');
    $('inp-alias').placeholder = t('fieldAliasPh');
    $('lbl-monster').textContent = t('fieldMonster');
    $('lbl-loc').textContent = t('fieldLocation');
    $('inp-loc').placeholder = t('fieldLocationPh');
    $('lbl-title').textContent = t('fieldTitle');
    $('inp-title').placeholder = t('fieldTitlePh');
    $('lbl-body').textContent = t('fieldBody');
    $('inp-body').placeholder = t('fieldBodyPh');
    $('btn-submit-post').textContent = t('submitPost');

    // Rebuild monster select options preserving choice
    const sel = $('inp-monster');
    const prevVal = sel.value;
    sel.replaceChildren();
    sel.add(new Option(t('fieldMonsterUnknown'), 'unknown'));
    for (const s of SEALRITS) {
      sel.add(new Option(`${sealritLabel(s.id, lang)} · ${s.tier[lang]}`, s.id));
    }
    if (prevVal) sel.value = prevVal;

    // Credits labels
    $('credits-title').textContent = t('creditsTitle');
    $('credits-sub').textContent = t('creditsSub');
    $('credits-edu-title').textContent = t('creditsEduTitle');
    $('credits-edu-body').textContent = t('creditsEduBody');
    $('credits-world-title').textContent = t('creditsWorldTitle');
    $('credits-world-body').textContent = t('creditsWorldBody');
    $('credits-tech-title').textContent = t('creditsTechTitle');
    $('credits-tech-body').textContent = t('creditsTechBody');
  }

  function renderFilters() {
    const kindRow = $('filter-kind-row');
    kindRow.replaceChildren();
    for (const [k, labelKey] of [['all', 'filterAll'], ['video', 'filterVideo'], ['text', 'filterText'], ['user', 'filterUser']]) {
      const b = el('button', 'chip-btn' + (filterKind === k ? ' active' : ''), t(labelKey));
      b.type = 'button';
      b.dataset.filterKind = k;
      b.onclick = () => { filterKind = k; renderFilters(); renderFeed(); };
      kindRow.append(b);
    }

    const mRow = $('filter-monster-row');
    mRow.replaceChildren();
    const allBtn = el('button', 'chip-btn' + (filterMonster === 'all' ? ' active' : ''), t('filterAllMonsters'));
    allBtn.type = 'button';
    allBtn.onclick = () => { filterMonster = 'all'; renderFilters(); renderFeed(); };
    mRow.append(allBtn);

    for (const s of SEALRITS) {
      const b = el('button', 'chip-btn' + (filterMonster === s.id ? ' active' : ''), sealritLabel(s.id, lang));
      b.type = 'button';
      b.dataset.filterMonster = s.id;
      b.onclick = () => { filterMonster = s.id; renderFilters(); renderFeed(); };
      mRow.append(b);
    }
  }

  function formatRelative(ts) {
    const diff = Math.max(1, Math.floor((Date.now() - ts) / 1000));
    if (diff < 60) return lang === 'zh' ? '刚刚' : lang === 'ms' ? 'Baru saja' : 'Just now';
    const min = Math.floor(diff / 60);
    return lang === 'zh' ? `${min} 分钟前` : lang === 'ms' ? `${min}m lalu` : `${min}m ago`;
  }

  function buildAllPosts() {
    const st = store.getState();
    const userItems = st.userPosts.map(p => ({
      id: p.id,
      kind: 'user',
      status: p.status,
      monsterId: p.monsterId || 'unknown',
      orientation: 'none',
      media: '',
      poster: '',
      code: 'USR',
      handle: { zh: p.alias || (t('anonPrefix') + p.id.slice(-3)), en: p.alias || ('Agent-' + p.id.slice(-3)), ms: p.alias || ('Ejen-' + p.id.slice(-3)) },
      avatar: 'IN',
      time: { zh: formatRelative(p.createdAt), en: formatRelative(p.createdAt), ms: formatRelative(p.createdAt) },
      loc: { zh: p.location || '██现场节点', en: p.location || '██ Field Node', ms: p.location || 'Nod ██ Medan' },
      likes: 1,
      title: { zh: p.title || '', en: p.title || '', ms: p.title || '' },
      body: { zh: p.body, en: p.body, ms: p.body },
      comments: [],
    }));
    return [...userItems, ...SEED_POSTS];
  }

  function sharePost(postId) {
    const url = new URL(window.location.href);
    url.hash = postId;
    const str = url.toString();
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(str).then(() => showToast(t('toastCopied'))).catch(() => showToast(t('toastCopyFallback') + '#' + postId));
    } else {
      showToast(t('toastCopyFallback') + '#' + postId);
    }
  }

  function renderFeed() {
    const listEl = $('feed-list');
    listEl.replaceChildren();
    const st = store.getState();

    const posts = buildAllPosts().filter(p => {
      if (filterKind !== 'all' && p.kind !== filterKind) return false;
      if (filterMonster !== 'all' && p.monsterId !== filterMonster) return false;
      return true;
    });

    if (!posts.length) {
      listEl.append(el('div', 'chamfer-card post-card', t('emptyFeed')));
      return;
    }

    for (const post of posts) {
      const card = el('article', 'chamfer-card post-card');
      card.id = post.id;
      card.dataset.postId = post.id;

      // Header
      const header = el('div', 'post-header');
      const authorBox = el('div', 'author-box');
      authorBox.append(el('div', 'avatar-hex', post.avatar));
      const info = el('div');
      const nameLine = el('div', 'author-name');
      nameLine.append(el('span', '', post.handle[lang] || post.handle.zh));
      const stampCls = post.status === 'pending' ? 'status-stamp pending' : 'status-stamp';
      const stampText = post.status === 'pending' ? t('stampPending') : post.kind === 'video' ? t('stampVideo') : post.kind === 'user' ? t('stampUser') : t('stampAlert');
      nameLine.append(el('span', stampCls, stampText));

      const metaLine = el('div', 'author-meta');
      metaLine.append(el('span', '', `#${post.code}`));
      metaLine.append(el('span', '', post.time[lang] || post.time.zh));
      metaLine.append(el('span', 'loc-redact', post.loc[lang] || post.loc.zh));
      info.append(nameLine, metaLine);
      authorBox.append(info);

      // Sealrit badge -> links directly to AR Codex!
      const badges = el('div', 'post-badges');
      const sInfo = getSealrit(post.monsterId);
      if (sInfo) {
        const tag = el('a', 'sealrit-tag', `${sealritLabel(sInfo.id, lang)} · ${sInfo.tier[lang]} · ${t('powerLabel')} ${sInfo.power}`);
        tag.href = `${AR_BASE}codex.html#monster-${encodeURIComponent(sInfo.id)}`;
        badges.append(tag);
      } else {
        badges.append(el('span', 'sealrit-tag', sealritLabel('unknown', lang)));
      }
      header.append(authorBox, badges);
      card.append(header);

      // Title & body (pure textContent!)
      const titleTxt = post.title[lang] || post.title.zh;
      if (titleTxt) card.append(el('h2', 'post-title', titleTxt));
      card.append(el('p', 'post-body', post.body[lang] || post.body.zh));

      // Video media (playsinline controls preload="metadata" + crisp poster)
      if (post.kind === 'video' && post.media) {
        const stage = el('div', 'media-stage' + (post.orientation === 'portrait' ? ' portrait' : ''));
        const vid = document.createElement('video');
        vid.src = post.media;
        vid.poster = post.poster;
        vid.controls = true;
        vid.playsInline = true;
        vid.setAttribute('playsinline', '');
        vid.preload = 'metadata';
        stage.append(vid, el('span', 'media-meta-overlay', `${t('videoTag')} // ${post.code}`));
        card.append(stage);
      }

      // Actions
      const liked = !!st.likes[post.id];
      const bookmarked = !!st.bookmarks[post.id];
      const userReps = st.userReplies[post.id] || [];
      const totalComments = post.comments.length + userReps.length;

      const actions = el('div', 'post-actions');
      const likeBtn = el('button', 'act-btn' + (liked ? ' active' : ''), `▲ ${t('like')} (${post.likes + (liked ? 1 : 0)})`);
      likeBtn.type = 'button';
      likeBtn.dataset.action = 'like';
      likeBtn.onclick = () => { store.toggleLike(post.id); renderFeed(); };

      const commBtn = el('button', 'act-btn' + (openComments.has(post.id) ? ' active' : ''), `💬 ${t('comments')} (${totalComments})`);
      commBtn.type = 'button';
      commBtn.dataset.action = 'comments';
      commBtn.onclick = () => {
        if (openComments.has(post.id)) openComments.delete(post.id);
        else openComments.add(post.id);
        renderFeed();
      };

      const shareBtn = el('button', 'act-btn', `↗ ${t('share')}`);
      shareBtn.type = 'button';
      shareBtn.dataset.action = 'share';
      shareBtn.onclick = () => sharePost(post.id);

      const saveBtn = el('button', 'act-btn' + (bookmarked ? ' active' : ''), `★ ${t('bookmark')}`);
      saveBtn.type = 'button';
      saveBtn.dataset.action = 'bookmark';
      saveBtn.onclick = () => { store.toggleBookmark(post.id); renderFeed(); };

      const arLink = el('a', 'act-btn ar-jump', `◇ ${t('arCodexJump')}`);
      arLink.href = sInfo ? `${AR_BASE}codex.html#monster-${encodeURIComponent(sInfo.id)}` : AR_BASE;

      actions.append(likeBtn, commBtn, shareBtn, saveBtn, arLink);
      card.append(actions);

      // Comments box
      if (openComments.has(post.id)) {
        const cBox = el('div', 'comments-box');
        for (const c of post.comments) {
          const item = el('div', 'comment-item');
          const ch = el('div', 'comment-head');
          ch.append(el('span', 'comment-author', c.author), el('span', 'comment-time', c.time));
          item.append(ch, el('p', 'comment-text', c.text[lang] || c.text.zh));
          cBox.append(item);
        }
        for (const ur of userReps) {
          const item = el('div', 'comment-item' + (ur.status === 'pending' ? ' pending' : ''));
          const ch = el('div', 'comment-head');
          const authorSpan = el('span', 'comment-author', ur.alias || (t('anonPrefix') + ur.id.slice(-3)));
          const metaSpan = el('span', 'comment-time', ur.status === 'pending' ? `${formatRelative(ur.createdAt)} · ${t('stampPending')}` : formatRelative(ur.createdAt));
          ch.append(authorSpan, metaSpan);
          item.append(ch, el('p', 'comment-text', ur.body));
          cBox.append(item);
        }

        // Inline text-only reply box
        const rf = el('form', 'reply-form');
        const rinp = document.createElement('input');
        rinp.type = 'text';
        rinp.maxLength = MAX_LEN;
        rinp.placeholder = t('replyPlaceholder');
        rinp.setAttribute('aria-label', t('replyPlaceholder'));
        const rbtn = el('button', '', t('replySubmit'));
        rbtn.type = 'submit';
        rf.append(rinp, rbtn);
        rf.onsubmit = ev => {
          ev.preventDefault();
          const stNow = store.getState();
          const check = validateSubmission({
            body: rinp.value,
            lastSubmitAt: stNow.lastSubmitAt,
            recentTexts: stNow.recentHashes,
          });
          if (!check.ok) {
            const msg = t(check.code).replace('{sec}', String(check.waitSec || 30));
            showToast(msg);
            return;
          }
          store.addReply(post.id, { alias: '', body: check.sanitized.body }, check.sanitized.normBody);
          rinp.value = '';
          showToast(t('toastReplyPending'));
          renderAll();
        };
        cBox.append(rf);
        card.append(cBox);
      }

      listEl.append(card);
    }
  }

  function renderModPanel() {
    const panel = $('mod-panel');
    panel.hidden = !modMode;
    if (!modMode) return;
    $('mod-title').textContent = t('modTitle');
    $('btn-clear-demo').textContent = t('modClearAll');
    const list = $('mod-list');
    list.replaceChildren();
    const pending = store.listPending();
    if (!pending.length) {
      list.append(el('p', 'section-note', t('modEmpty')));
      return;
    }
    for (const entry of pending) {
      const row = el('div', 'mod-item');
      const txtBox = el('div');
      const tag = entry.kind === 'post' ? `[POST] ${entry.item.title || ''}` : `[REPLY -> ${entry.postId}]`;
      txtBox.append(el('div', 'comment-author', `${tag} · ${entry.item.alias || 'Anon'}`));
      txtBox.append(el('p', 'comment-text', entry.item.body));
      const btns = el('div', 'mod-actions');
      const okBtn = el('button', 'ok-btn', t('modApprove'));
      okBtn.type = 'button';
      okBtn.onclick = () => {
        if (entry.kind === 'post') store.setPostStatus(entry.postId, 'approved');
        else store.setReplyStatus(entry.postId, entry.replyId, 'approved');
        showToast(t('toastApproved'));
        renderAll();
      };
      const delBtn = el('button', 'danger-btn', t('modReject'));
      delBtn.type = 'button';
      delBtn.onclick = () => {
        if (entry.kind === 'post') store.setPostStatus(entry.postId, 'deleted');
        else store.setReplyStatus(entry.postId, entry.replyId, 'deleted');
        showToast(t('toastRejected'));
        renderAll();
      };
      btns.append(okBtn, delBtn);
      row.append(txtBox, btns);
      list.append(row);
    }
  }

  function bindEvents() {
    document.querySelectorAll('.lang-btn').forEach(b => {
      b.onclick = () => setLang(b.dataset.lang);
    });
    document.querySelectorAll('.diamond-item[data-view]').forEach(btn => {
      btn.onclick = () => switchView(btn.dataset.view);
    });
    $('mod-toggle').onclick = () => {
      modMode = !modMode;
      renderAll();
      if (modMode) switchView('compose');
    };
    $('credits-mod-trigger').onclick = () => {
      modMode = true;
      renderAll();
      switchView('compose');
    };
    $('inp-body').addEventListener('input', () => {
      $('char-count').textContent = `${$('inp-body').value.length} / ${MAX_LEN}`;
    });

    $('compose-form').onsubmit = ev => {
      ev.preventDefault();
      const fb = $('compose-feedback');
      fb.className = 'feedback-msg';
      const stNow = store.getState();
      const check = validateSubmission({
        alias: $('inp-alias').value,
        location: $('inp-loc').value,
        title: $('inp-title').value,
        body: $('inp-body').value,
        lastSubmitAt: stNow.lastSubmitAt,
        recentTexts: stNow.recentHashes,
      });
      if (!check.ok) {
        fb.textContent = t(check.code).replace('{sec}', String(check.waitSec || 30));
        fb.classList.add('show', 'error');
        return;
      }
      store.addPost({
        monsterId: $('inp-monster').value,
        alias: check.sanitized.alias,
        location: check.sanitized.location,
        title: check.sanitized.title,
        body: check.sanitized.body,
      }, check.sanitized.normBody);
      $('inp-title').value = '';
      $('inp-body').value = '';
      $('char-count').textContent = `0 / ${MAX_LEN}`;
      fb.textContent = t('toastPending');
      fb.classList.add('show', 'ok');
      showToast(t('toastPending'));
      renderAll();
    };

    $('btn-clear-demo').onclick = () => {
      store.clearAll();
      showToast(t('modCleared'));
      renderAll();
    };
  }

  function renderAll() {
    renderChrome();
    renderFilters();
    renderFeed();
    renderModPanel();
  }

  // Expose tiny debug hook for automated verification (read-only / state inspect)
  window.SealritNetApp = {
    setLang,
    switchView,
    dismissGate,
    getState: () => store.getState(),
    setModMode: v => { modMode = !!v; renderAll(); },
    resetCooldownForTest: () => { store.state.lastSubmitAt = 0; store._save(); },
  };

  initGate();
  bindEvents();
  renderAll();
  if (modMode) switchView('compose');
})();
