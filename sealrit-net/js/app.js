/* SealritNet v2 controller — Minimal 4-layer native social feed, clean custom play triangle,
 * isolated storage keys (never touches AR discovery key), full anti-18+/XSS/cooldown/?mod=1 safety.
 */
(function () {
  'use strict';

  const { UI } = window.SealritI18n;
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
  let filterTab = 'all'; // all | video | user
  const openComments = new Set(['post-09-shisu', 'post-10-grobulin-a']);

  const $ = id => document.getElementById(id);
  const t = key => (UI[lang] && UI[lang][key]) || UI.zh[key] || key;

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgIcon(pathD) {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', pathD);
    s.appendChild(p);
    return s;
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

    $('gate-kicker').textContent = t('gateKicker');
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

    const pendingCount = store.listPending().length;
    const modBtn = $('mod-toggle');
    modBtn.textContent = pendingCount ? `${t('modMode')} (${pendingCount})` : t('modMode');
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
    $('lbl-loc').textContent = t('fieldLocation');
    $('inp-loc').placeholder = t('fieldLocationPh');
    $('lbl-body').textContent = t('fieldBody');
    $('inp-body').placeholder = t('fieldBodyPh');
    $('btn-submit-post').textContent = t('submitPost');

    // Credits labels
    $('credits-title').textContent = t('creditsTitle');
    $('credits-sub').textContent = t('creditsSub');
    $('credits-edu-title').textContent = t('creditsEduTitle');
    $('credits-edu-body').textContent = t('creditsEduBody');
    $('credits-world-title').textContent = t('creditsWorldTitle');
    $('credits-world-body').textContent = t('creditsWorldBody');
    $('credits-tech-title').textContent = t('creditsTechTitle');
    $('credits-tech-body').textContent = t('creditsTechBody');
    $('credits-slogan').textContent = t('creditsSlogan');
  }

  function renderTabs() {
    const bar = $('filter-tabs');
    bar.replaceChildren();
    for (const [k, labelKey] of [['all', 'tabAll'], ['video', 'tabVideo'], ['user', 'tabUser']]) {
      const b = el('button', 'tab-btn' + (filterTab === k ? ' active' : ''), t(labelKey));
      b.type = 'button';
      b.role = 'tab';
      b.dataset.filterTab = k;
      b.setAttribute('aria-selected', String(filterTab === k));
      b.onclick = () => { filterTab = k; renderTabs(); renderFeed(); };
      bar.append(b);
    }
  }

  function formatRelative(ts) {
    const diff = Math.max(1, Math.floor((Date.now() - ts) / 1000));
    if (diff < 60) return t('justNow');
    return t('minAgo').replace('{m}', String(Math.floor(diff / 60)));
  }

  function buildAllPosts() {
    const st = store.getState();
    const userItems = (st.userPosts || []).map(p => {
      const alias = p.alias || (t('anonPrefix') + String(p.id || '').slice(-3));
      // Backward compatible with v1 localStorage posts that may have a separate title
      const bodyText = p.title ? `${p.title}\n${p.body || ''}` : (p.body || '');
      return {
        id: p.id,
        kind: 'user',
        status: p.status,
        orientation: 'none',
        media: '',
        poster: '',
        handle: { zh: alias, en: alias, ms: alias },
        avatar: alias.slice(0, 1).toUpperCase(),
        time: { zh: formatRelative(p.createdAt), en: formatRelative(p.createdAt), ms: formatRelative(p.createdAt) },
        loc: { zh: p.location || '', en: p.location || '', ms: p.location || '' },
        likes: 1,
        body: { zh: bodyText, en: bodyText, ms: bodyText },
        comments: [],
      };
    });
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
      if (filterTab === 'video') return p.kind === 'video';
      if (filterTab === 'user') return p.kind === 'user';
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

      // Layer 1: Quiet neutral author + time · location
      const header = el('div', 'post-header');
      const authorBox = el('div', 'author-box');
      authorBox.append(el('div', 'avatar-mono', post.avatar));
      const info = el('div');
      info.append(el('div', 'author-name', post.handle[lang] || post.handle.zh));
      const timeStr = post.time[lang] || post.time.zh;
      const locStr = post.loc[lang] || post.loc.zh;
      info.append(el('div', 'author-meta', locStr ? `${timeStr} · ${locStr}` : timeStr));
      authorBox.append(info);
      header.append(authorBox);
      if (post.status === 'pending') {
        header.append(el('span', 'pending-note', t('pendingTag')));
      }
      card.append(header);

      // Layer 2: Natural conversational post text (strict textContent)
      card.append(el('p', 'post-body', post.body[lang] || post.body.zh));

      // Layer 3: Clean video with refined semi-transparent play triangle
      if (post.kind === 'video' && post.media) {
        const stage = el('div', 'media-stage' + (post.orientation === 'portrait' ? ' portrait' : ''));
        const vid = document.createElement('video');
        vid.src = post.media;
        vid.poster = post.poster;
        vid.controls = false; // Enabled cleanly on first play so poster stays uncluttered
        vid.playsInline = true;
        vid.setAttribute('playsinline', '');
        vid.preload = 'metadata';

        const playBtn = el('button', 'play-overlay');
        playBtn.type = 'button';
        playBtn.setAttribute('aria-label', t('playLabel'));
        const ring = el('span', 'play-ring');
        ring.append(svgIcon('M8 5.5v13l11-6.5z'));
        playBtn.append(ring);

        playBtn.onclick = () => {
          vid.controls = true;
          playBtn.classList.add('playing');
          const p = vid.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        };
        vid.addEventListener('play', () => {
          vid.controls = true;
          playBtn.classList.add('playing');
        });
        vid.addEventListener('ended', () => {
          playBtn.classList.remove('playing');
        });

        stage.append(vid, playBtn);
        card.append(stage);
      }

      // Layer 4: Minimal neutral interaction row
      const liked = !!st.likes[post.id];
      const bookmarked = !!st.bookmarks[post.id];
      const userReps = (st.userReplies && st.userReplies[post.id]) || [];
      const totalComments = post.comments.length + userReps.length;

      const actions = el('div', 'post-actions');

      const likeBtn = el('button', 'act-btn' + (liked ? ' active' : ''));
      likeBtn.type = 'button';
      likeBtn.dataset.action = 'like';
      likeBtn.append(svgIcon('M12 19V5M5 12l7-7 7 7'), document.createTextNode(`${post.likes + (liked ? 1 : 0)}`));
      likeBtn.setAttribute('aria-label', t('like'));
      likeBtn.onclick = () => { store.toggleLike(post.id); renderFeed(); };

      const commBtn = el('button', 'act-btn' + (openComments.has(post.id) ? ' active' : ''));
      commBtn.type = 'button';
      commBtn.dataset.action = 'comments';
      commBtn.append(svgIcon('M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z'), document.createTextNode(`${totalComments}`));
      commBtn.setAttribute('aria-label', t('comments'));
      commBtn.onclick = () => {
        if (openComments.has(post.id)) openComments.delete(post.id);
        else openComments.add(post.id);
        renderFeed();
      };

      const shareBtn = el('button', 'act-btn');
      shareBtn.type = 'button';
      shareBtn.dataset.action = 'share';
      shareBtn.append(svgIcon('M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13'), document.createTextNode(t('share')));
      shareBtn.onclick = () => sharePost(post.id);

      const saveBtn = el('button', 'act-btn save-right' + (bookmarked ? ' active' : ''));
      saveBtn.type = 'button';
      saveBtn.dataset.action = 'bookmark';
      saveBtn.append(svgIcon('M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'));
      saveBtn.setAttribute('aria-label', t('bookmark'));
      saveBtn.onclick = () => { store.toggleBookmark(post.id); renderFeed(); };

      actions.append(likeBtn, commBtn, shareBtn, saveBtn);
      card.append(actions);

      // Comments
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
          const authorSpan = el('span', 'comment-author', ur.alias || (t('anonPrefix') + String(ur.id || '').slice(-3)));
          const metaText = ur.status === 'pending' ? `${formatRelative(ur.createdAt)} · ${t('pendingTag')}` : formatRelative(ur.createdAt);
          ch.append(authorSpan, el('span', 'comment-time', metaText));
          item.append(ch, el('p', 'comment-text', ur.body));
          cBox.append(item);
        }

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
            showToast(t(check.code).replace('{sec}', String(check.waitSec || 30)));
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
      const kindTag = entry.kind === 'post' ? 'POST' : 'REPLY';
      txtBox.append(el('div', 'comment-author', `${kindTag} · ${entry.item.alias || t('anonPrefix')}`));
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
        title: '',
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
        alias: check.sanitized.alias,
        location: check.sanitized.location,
        body: check.sanitized.body,
      }, check.sanitized.normBody);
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
    renderTabs();
    renderFeed();
    renderModPanel();
  }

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
