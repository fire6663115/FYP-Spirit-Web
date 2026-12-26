/* SealritNet v4 — V-notched 3-diamond gold nav, smart-scroll composer modal, crimson heart bursts, AR handoff.
 * Strictly isolated storage keys: sealritnet.feed.v1, sealritnet.lang.v1, sealritnet.gate.v1, sealritnet.ar_handoff.v1.
 * NEVER reads or writes the-spirit.webar.discoveries.v1.
 */
(function () {
  'use strict';

  const GATE_KEY = 'sealritnet.gate.v1';
  const LANG_KEY = 'sealritnet.lang.v1';
  const HANDOFF_KEY = 'sealritnet.ar_handoff.v1';
  const { UI } = window.SealritI18n;
  const { SEED_POSTS } = window.SealritFeedData;
  const { validateSubmission } = window.SealritModeration;
  const { LocalFeedStore } = window.SealritStore;

  const store = new LocalFeedStore(window.localStorage);
  let lang = 'zh';
  let currentView = 'feed';
  let filterTab = 'all'; // 'all' | 'video'
  let searchQuery = '';
  const openComments = new Set(['post-09-shisu']);
  let toastTimer = null;
  let handoffTimer = null;
  let lastScrollY = 0;

  const $ = id => document.getElementById(id);
  const t = key => (UI[lang] && UI[lang][key]) || UI.zh[key] || key;
  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgIcon(pathD) {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const paths = Array.isArray(pathD) ? pathD : [pathD];
    for (const d of paths) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      s.appendChild(p);
    }
    return s;
  }

  function getAvatarChar(handleStr) {
    const clean = String(handleStr || '').trim();
    if (!clean) return '访';
    const first = Array.from(clean)[0];
    return /[a-z]/i.test(first) ? first.toUpperCase() : first;
  }

  // Grounded secret-channel metrics (hundreds of views, dozens of likes)
  function seedMetrics(post) {
    const likes = post.likes || 18;
    const views = post.kind === 'user' ? '1' : String(post.views || (likes * 7 + 42));
    const saves = post.kind === 'user' ? 0 : Math.max(3, Math.round(likes * 0.22));
    const shares = post.kind === 'user' ? 0 : Math.max(1, Math.round(likes * 0.12));
    return { views, saves, shares };
  }

  function seedCommentLikes(postId, idx) {
    let h = 0;
    const s = postId + ':' + idx;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 97;
    return 1 + (h % 13);
  }

  function spawnHeartBurst(anchorEl) {
    if (!anchorEl || reducedMotion()) return;
    const rect = anchorEl.getBoundingClientRect();
    const cx = rect.left + Math.min(rect.width * 0.35, 16);
    const cy = rect.top + rect.height * 0.5;
    const offsets = [
      { dx: -18, dy: -28, rot: -18, sc: 0.9 },
      { dx: -6, dy: -36, rot: -6, sc: 1.05 },
      { dx: 8, dy: -34, rot: 10, sc: 0.95 },
      { dx: 20, dy: -24, rot: 22, sc: 0.85 },
      { dx: -12, dy: -16, rot: -12, sc: 0.72 },
      { dx: 14, dy: -14, rot: 16, sc: 0.75 },
    ];
    for (const o of offsets) {
      const p = document.createElement('span');
      p.className = 'heart-burst-particle';
      p.textContent = '♥';
      p.style.left = `${cx}px`;
      p.style.top = `${cy}px`;
      p.style.setProperty('--dx', `${o.dx}px`);
      p.style.setProperty('--dy', `${o.dy}px`);
      p.style.setProperty('--rot', `${o.rot}deg`);
      p.style.setProperty('--sc', String(o.sc));
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 620);
    }
  }

  function detectLang() {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved && UI[saved]) return saved;
    } catch (_) {}
    const nav = (navigator.language || 'zh').toLowerCase();
    if (nav.startsWith('ms') || nav.startsWith('id')) return 'ms';
    if (nav.startsWith('en')) return 'en';
    return 'zh';
  }

  function setLang(next) {
    if (!UI[next]) return;
    lang = next;
    try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    applyChrome();
    renderAll();
  }

  function showToast(msg) {
    const box = $('toast');
    if (!box) return;
    box.textContent = msg;
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('show'), 2500);
  }

  function initGate() {
    const gate = $('access-gate');
    let passed = false;
    try { passed = sessionStorage.getItem(GATE_KEY) === '1'; } catch (_) {}
    if (passed) {
      gate.classList.add('hidden');
      return;
    }
    const dismiss = () => {
      try { sessionStorage.setItem(GATE_KEY, '1'); } catch (_) {}
      gate.classList.add('hidden');
    };
    $('gate-enter').addEventListener('click', dismiss);
    gate.addEventListener('click', e => {
      if (e.target === gate) dismiss();
    });
  }

  function switchView(view) {
    if (view === 'feed' && currentView === 'feed') {
      window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
      const wrap = $('quick-composer-wrap');
      if (wrap) wrap.classList.remove('composer-hidden');
      return;
    }
    currentView = view;
    for (const v of ['feed', 'credits']) {
      $('view-' + v).classList.toggle('active', v === view);
    }
    document.querySelectorAll('.diamond-item[data-view]').forEach(btn => {
      const active = btn.dataset.view === view;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function openComposeModal() {
    const modal = $('compose-modal');
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    setTimeout(() => $('inp-body')?.focus(), 60);
  }

  function closeComposeModal() {
    const modal = $('compose-modal');
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
  }

  function applyChrome() {
    document.title = t('pageTitle');
    $('brand-title').textContent = t('siteName');
    $('gate-kicker').textContent = t('gateKicker');
    $('gate-title').textContent = t('gateTitle');
    $('gate-sub').textContent = t('gateSub');
    $('gate-enter').textContent = t('gateBtn');

    $('nav-label-feed').textContent = t('navFeed');
    $('nav-label-ar').textContent = t('navAR');
    $('nav-label-credits').textContent = t('navCredits');
    $('handoff-label').textContent = t('handoffLabel');

    $('feed-search').placeholder = t('searchPlaceholder');
    $('quick-compose-trigger').textContent = t('quickComposePh');
    $('qb-lbl-photo').textContent = t('shellPhoto');
    $('qb-lbl-video').textContent = t('shellVideo');
    $('qb-lbl-loc').textContent = t('shellLoc');

    document.querySelectorAll('.lang-btn[data-lang]').forEach(b => {
      b.classList.toggle('active', b.dataset.lang === lang);
    });

    $('compose-title').textContent = t('composeTitle');
    $('compose-note').textContent = t('composeNote');
    $('compose-local-banner').textContent = t('composeLocalBanner');
    $('lbl-alias').textContent = t('fieldAlias');
    $('inp-alias').placeholder = t('fieldAliasPh');
    $('lbl-loc').textContent = t('fieldLocation');
    $('inp-loc').placeholder = t('fieldLocationPh');
    $('lbl-body').textContent = t('fieldBody');
    $('inp-body').placeholder = t('fieldBodyPh');
    $('submit-btn').textContent = t('submitPost');
    $('clear-local-btn').textContent = t('clearLocalBtn');

    $('credits-title').textContent = t('creditsTitle');
    $('credits-sub').textContent = t('creditsSub');
    $('credits-ack-title').textContent = t('creditsAckTitle');
    $('credits-ack-body').textContent = t('creditsAckBody');
    $('credits-world-title').textContent = t('creditsWorldTitle');
    $('credits-world-body').textContent = t('creditsWorldBody');
    $('credits-tech-title').textContent = t('creditsTechTitle');
    $('credits-tech-body').textContent = t('creditsTechBody');
    $('credits-slogan').textContent = t('creditsSlogan');
  }

  function renderTabs() {
    const bar = $('filter-tabs');
    bar.replaceChildren();
    for (const [k, labelKey] of [['all', 'tabAll'], ['video', 'tabVideo']]) {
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
      const bodyText = p.title ? `${p.title}\n${p.body || ''}` : (p.body || '');
      return {
        id: p.id,
        kind: 'user',
        isLocal: true,
        orientation: 'none',
        media: '',
        poster: '',
        handle: { zh: alias, en: alias, ms: alias },
        time: { zh: formatRelative(p.createdAt), en: formatRelative(p.createdAt), ms: formatRelative(p.createdAt) },
        loc: { zh: p.location || '', en: p.location || '', ms: p.location || '' },
        likes: 1,
        views: 1,
        body: { zh: bodyText, en: bodyText, ms: bodyText },
        comments: [],
      };
    });
    return [...userItems, ...SEED_POSTS];
  }

  function matchesSearch(post, q) {
    if (!q) return true;
    const hay = [
      post.handle[lang] || post.handle.zh,
      post.loc[lang] || post.loc.zh,
      post.body[lang] || post.body.zh,
      ...(post.comments || []).map(c => (c.text[lang] || c.text.zh)),
    ].join(' ').toLowerCase();
    return hay.includes(q);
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

  function renderFeed(popTargetKey) {
    const listEl = $('feed-list');
    listEl.replaceChildren();
    const st = store.getState();
    const q = searchQuery.trim().toLowerCase();

    const posts = buildAllPosts().filter(p => {
      if (filterTab === 'video' && p.kind !== 'video') return false;
      return matchesSearch(p, q);
    });

    if (!posts.length) {
      listEl.append(el('div', 'chamfer-card post-card empty-state', q ? t('noSearchResults') : t('emptyFeed')));
      return;
    }

    for (const post of posts) {
      const card = el('article', 'chamfer-card post-card');
      card.id = post.id;
      card.dataset.postId = post.id;

      // Layer 1: Header with handle-matched avatar + subtle lock + interactive-hint read-only buttons
      const header = el('div', 'post-header');
      const authorBox = el('div', 'author-box');
      const handleStr = post.handle[lang] || post.handle.zh;
      authorBox.append(el('div', 'avatar-mono', getAvatarChar(handleStr)));
      const info = el('div');
      const nameRow = el('div', 'author-name-row');
      nameRow.append(el('span', 'author-name', handleStr));
      if (post.isLocal) {
        nameRow.append(el('span', 'local-only-tag', t('localOnlyTag')));
      }
      info.append(nameRow);

      const meta = el('div', 'author-meta');
      const timeStr = post.time[lang] || post.time.zh;
      const locStr = post.loc[lang] || post.loc.zh;
      meta.append(document.createTextNode(locStr ? `${timeStr} · ${locStr} · ` : `${timeStr} · `));
      const lockSpan = el('span', 'privacy-lock');
      lockSpan.append(svgIcon(['M7 11V7a5 5 0 0 1 10 0v4', 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z']));
      meta.append(lockSpan);
      info.append(meta);
      authorBox.append(info);
      header.append(authorBox);

      const headerRight = el('div', 'post-shell-right');
      if (post.isLocal) {
        const delPostBtn = el('button', 'del-own-btn', t('deleteOwn'));
        delPostBtn.type = 'button';
        delPostBtn.onclick = () => { store.deletePost(post.id); renderFeed(); };
        headerRight.append(delPostBtn);
      } else {
        const followBtn = el('button', 'shell-follow', t('shellFollow'));
        followBtn.type = 'button';
        followBtn.dataset.shellHint = 'hintFollow';
        const moreBtn = el('button', 'shell-more');
        moreBtn.type = 'button';
        moreBtn.dataset.shellHint = 'hintMore';
        moreBtn.setAttribute('aria-label', 'More');
        moreBtn.append(svgIcon(['M5 12h.01', 'M12 12h.01', 'M19 12h.01']));
        headerRight.append(followBtn, moreBtn);
      }
      header.append(headerRight);
      card.append(header);

      // Layer 2: Conversational post body (strict textContent)
      card.append(el('p', 'post-body', post.body[lang] || post.body.zh));

      // Layer 3: Full-width portrait video on mobile, centered column on desktop
      if (post.kind === 'video' && post.media) {
        const stage = el('div', 'media-stage' + (post.orientation === 'portrait' ? ' portrait' : ''));
        const vid = document.createElement('video');
        vid.src = post.media;
        vid.poster = post.poster;
        vid.controls = false;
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

      // Layer 4: Low-saturation grounded social proof bar
      const liked = !!st.likes[post.id];
      const bookmarked = !!st.bookmarks[post.id];
      const userReps = (st.userReplies && st.userReplies[post.id]) || [];
      const totalComments = post.comments.length + userReps.length;
      const likeCount = post.likes + (liked ? 1 : 0);
      const metrics = seedMetrics(post);
      const saveCount = metrics.saves + (bookmarked ? 1 : 0);

      if (!post.isLocal) {
        const proof = el('div', 'social-proof');
        const proofLeft = el('div', 'proof-left');
        const miniStack = el('span', 'mini-avatars');
        miniStack.setAttribute('aria-hidden', 'true');
        const firstAuthor = (post.comments[0] && post.comments[0].author) || 'kheng_98';
        const secondAuthor = (post.comments[1] && post.comments[1].author) || 'm_user';
        miniStack.append(
          el('i', 'mini-av', getAvatarChar(firstAuthor)),
          el('i', 'mini-av', getAvatarChar(secondAuthor))
        );
        proofLeft.append(
          miniStack,
          el('span', 'proof-text', t('likedBy').replace('{who}', firstAuthor).replace('{n}', String(likeCount)))
        );
        proof.append(proofLeft, el('span', 'proof-views', t('viewsSuffix').replace('{v}', metrics.views)));
        card.append(proof);
      }

      // Layer 5: 4-button action bar with crimson heart pop + particle burst
      const actions = el('div', 'post-actions');

      const likeKey = 'post:' + post.id;
      const likeBtn = el('button', 'act-btn like-btn' + (liked ? ' active' : '') + (popTargetKey === likeKey ? ' just-liked' : ''));
      likeBtn.type = 'button';
      likeBtn.dataset.action = 'like';
      likeBtn.append(
        svgIcon('M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z'),
        document.createTextNode(String(likeCount))
      );
      likeBtn.setAttribute('aria-label', t('like'));
      likeBtn.onclick = ev => {
        const nowLiked = store.toggleLike(post.id);
        if (nowLiked) spawnHeartBurst(ev.currentTarget);
        renderFeed(nowLiked ? likeKey : null);
      };

      const commBtn = el('button', 'act-btn' + (openComments.has(post.id) ? ' active' : ''));
      commBtn.type = 'button';
      commBtn.dataset.action = 'comments';
      commBtn.append(
        svgIcon('M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z'),
        document.createTextNode(String(totalComments))
      );
      commBtn.setAttribute('aria-label', t('comments'));
      commBtn.onclick = () => {
        if (openComments.has(post.id)) openComments.delete(post.id);
        else openComments.add(post.id);
        renderFeed();
      };

      const saveBtn = el('button', 'act-btn save-btn' + (bookmarked ? ' active' : ''));
      saveBtn.type = 'button';
      saveBtn.dataset.action = 'bookmark';
      saveBtn.append(
        svgIcon('M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'),
        document.createTextNode(String(saveCount))
      );
      saveBtn.setAttribute('aria-label', t('bookmark'));
      saveBtn.onclick = () => { store.toggleBookmark(post.id); renderFeed(); };

      const shareBtn = el('button', 'act-btn share-right');
      shareBtn.type = 'button';
      shareBtn.dataset.action = 'share';
      shareBtn.append(
        svgIcon(['M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8', 'M16 6l-4-4-4 4', 'M12 2v13']),
        document.createTextNode(metrics.shares ? String(metrics.shares) : t('share'))
      );
      shareBtn.setAttribute('aria-label', t('share'));
      shareBtn.onclick = () => sharePost(post.id);

      actions.append(likeBtn, commBtn, saveBtn, shareBtn);
      card.append(actions);

      if (!openComments.has(post.id) && totalComments > 0) {
        const moreLink = el('button', 'view-all-comments', t('viewAllComments').replace('{n}', String(totalComments)));
        moreLink.type = 'button';
        moreLink.onclick = () => { openComments.add(post.id); renderFeed(); };
        card.append(moreLink);
      }

      if (openComments.has(post.id)) {
        const cBox = el('div', 'comments-box');
        const cLikes = st.commentLikes || {};

        post.comments.forEach((c, idx) => {
          const item = el('div', 'comment-item');
          const ch = el('div', 'comment-head');
          ch.append(el('span', 'comment-author', c.author), el('span', 'comment-time', c.time));
          item.append(ch, el('p', 'comment-text', c.text[lang] || c.text.zh));

          const cFoot = el('div', 'comment-foot');
          const cKey = `${post.id}:s:${idx}`;
          const cLiked = !!cLikes[cKey];
          const cPopKey = 'comment:' + cKey;
          const cLikeBtn = el('button', 'c-like-btn' + (cLiked ? ' active' : '') + (popTargetKey === cPopKey ? ' just-liked' : ''));
          cLikeBtn.type = 'button';
          cLikeBtn.dataset.action = 'comment-like';
          cLikeBtn.append(
            svgIcon('M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z'),
            document.createTextNode(String(seedCommentLikes(post.id, idx) + (cLiked ? 1 : 0)))
          );
          cLikeBtn.onclick = ev => {
            const nowLiked = store.toggleCommentLike(cKey);
            if (nowLiked) spawnHeartBurst(ev.currentTarget);
            renderFeed(nowLiked ? cPopKey : null);
          };

          const replyBtn = el('button', 'shell-reply', t('shellReply'));
          replyBtn.type = 'button';
          replyBtn.dataset.shellHint = 'hintReply';
          cFoot.append(cLikeBtn, replyBtn);
          item.append(cFoot);
          cBox.append(item);
        });

        for (const r of userReps) {
          const item = el('div', 'comment-item local-reply');
          const ch = el('div', 'comment-head');
          ch.append(
            el('span', 'comment-author', r.alias || t('anonPrefix')),
            el('span', 'comment-time', formatRelative(r.createdAt)),
            el('span', 'local-only-tag', t('localOnlyTag'))
          );
          const delRep = el('button', 'del-own-btn', t('deleteOwn'));
          delRep.type = 'button';
          delRep.onclick = () => { store.deleteReply(post.id, r.id); renderFeed(); };
          ch.append(delRep);
          item.append(ch, el('p', 'comment-text', r.body));
          cBox.append(item);
        }

        const rForm = el('form', 'reply-form');
        const rInp = document.createElement('input');
        rInp.type = 'text';
        rInp.maxLength = 280;
        rInp.placeholder = t('replyPlaceholder');
        const rBtn = el('button', '', t('replySubmit'));
        rBtn.type = 'submit';
        rForm.append(rInp, rBtn);
        rForm.onsubmit = ev => {
          ev.preventDefault();
          const cur = store.getState();
          const chk = validateSubmission({
            alias: '',
            location: '',
            title: '',
            body: rInp.value,
            lastSubmitAt: cur.lastSubmitAt,
            recentTexts: cur.recentHashes,
          });
          if (!chk.ok) {
            const msg = chk.code === 'errCooldown'
              ? t('errCooldown').replace('{sec}', String(chk.waitSec))
              : t(chk.code);
            showToast(msg);
            return;
          }
          store.addReply(post.id, { alias: t('anonPrefix'), body: chk.sanitized.body }, chk.sanitized.normBody);
          rInp.value = '';
          showToast(t('toastLocalReplied'));
          renderFeed();
        };
        cBox.append(rForm);
        card.append(cBox);
      }

      listEl.append(card);
    }
  }

  function initComposerModal() {
    const modal = $('compose-modal');
    const bodyEl = $('inp-body');
    const countEl = $('char-count');
    const fbEl = $('compose-feedback');

    const updateCount = () => { countEl.textContent = `${bodyEl.value.length} / 280`; };
    bodyEl.addEventListener('input', updateCount);

    $('quick-compose-trigger').addEventListener('click', openComposeModal);
    $('compose-close').addEventListener('click', closeComposeModal);
    modal.addEventListener('click', ev => { if (ev.target === modal) closeComposeModal(); });
    window.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !modal.hidden) closeComposeModal(); });

    $('compose-form').addEventListener('submit', ev => {
      ev.preventDefault();
      const st = store.getState();
      const chk = validateSubmission({
        alias: $('inp-alias').value,
        location: $('inp-loc').value,
        title: '',
        body: bodyEl.value,
        lastSubmitAt: st.lastSubmitAt,
        recentTexts: st.recentHashes,
      });
      fbEl.className = 'feedback-msg show';
      if (!chk.ok) {
        fbEl.classList.add('error');
        fbEl.textContent = chk.code === 'errCooldown'
          ? t('errCooldown').replace('{sec}', String(chk.waitSec))
          : t(chk.code);
        return;
      }
      store.addPost({
        alias: chk.sanitized.alias,
        location: chk.sanitized.location,
        body: chk.sanitized.body,
      }, chk.sanitized.normBody);
      $('inp-body').value = '';
      updateCount();
      fbEl.className = 'feedback-msg';
      fbEl.textContent = '';
      closeComposeModal();
      showToast(t('toastLocalPosted'));
      filterTab = 'all';
      renderAll();
      window.scrollTo({ top: 0, behavior: 'instant' });
    });

    $('clear-local-btn').addEventListener('click', () => {
      store.clearAll();
      fbEl.className = 'feedback-msg';
      fbEl.textContent = '';
      showToast(t('toastCleared'));
      renderAll();
    });
  }

  function initSmartScrollBar() {
    const wrap = $('quick-composer-wrap');
    if (!wrap) return;
    let ignoreUntil = 0;
    const onScroll = () => {
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const now = Date.now();
      if (y <= 24) {
        wrap.classList.remove('composer-hidden');
        lastScrollY = y;
        return;
      }
      if (now < ignoreUntil) {
        lastScrollY = y;
        return;
      }
      const delta = y - lastScrollY;
      if (delta > 14 && y > 72 && !wrap.classList.contains('composer-hidden')) {
        wrap.classList.add('composer-hidden');
        ignoreUntil = now + 340;
        lastScrollY = y;
      } else if (delta < -14 && wrap.classList.contains('composer-hidden')) {
        wrap.classList.remove('composer-hidden');
        ignoreUntil = now + 340;
        lastScrollY = y;
      } else if (Math.abs(delta) > 6) {
        lastScrollY = y;
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  function initSearch() {
    const inp = $('feed-search');
    const clr = $('feed-search-clear');
    const syncSearch = () => {
      searchQuery = inp.value || '';
      clr.hidden = !searchQuery;
      renderFeed();
    };
    inp.addEventListener('input', syncSearch);
    clr.addEventListener('click', () => {
      inp.value = '';
      syncSearch();
      inp.focus();
    });
  }

  function initShellHints() {
    document.addEventListener('click', ev => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('[data-shell-hint]') : null;
      if (!btn) return;
      const key = btn.dataset.shellHint;
      if (key) showToast(t(key));
    });
  }

  function initArHandoff() {
    const link = $('nav-ar-link');
    const overlay = $('ar-handoff-overlay');
    if (!link || !overlay) return;

    const resetOverlay = () => {
      clearTimeout(handoffTimer);
      overlay.classList.remove('active');
      document.body.classList.remove('handoff-leaving');
    };
    window.addEventListener('pageshow', resetOverlay);

    link.addEventListener('click', ev => {
      const href = link.getAttribute('href') || '../webar-m21-test/';
      try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
      try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ ts: Date.now(), lang })); } catch (_) {}

      if (reducedMotion()) return; // instant native navigation
      ev.preventDefault();
      document.body.classList.add('handoff-leaving');
      overlay.classList.add('active');
      clearTimeout(handoffTimer);
      handoffTimer = setTimeout(() => {
        window.location.href = href;
      }, 520);
    });
  }

  function renderAll() {
    renderTabs();
    renderFeed();
  }

  function boot() {
    lang = detectLang();
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    initGate();
    initComposerModal();
    initSmartScrollBar();
    initSearch();
    initShellHints();
    initArHandoff();

    document.querySelectorAll('.lang-btn[data-lang]').forEach(b => {
      b.addEventListener('click', () => setLang(b.dataset.lang));
    });
    document.querySelectorAll('.diamond-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    const homeLogo = $('brand-home-link');
    if (homeLogo) {
      homeLogo.addEventListener('click', ev => {
        ev.preventDefault();
        switchView('feed');
      });
    }

    applyChrome();
    renderAll();

    window.SealritNetApp = {
      setLang,
      switchView,
      openComposeModal,
      closeComposeModal,
      getState: () => store.getState(),
      setSearch: q => { $('feed-search').value = q; searchQuery = q; $('feed-search-clear').hidden = !q; renderFeed(); },
      resetCooldownForTest: () => { store.state.lastSubmitAt = 0; store._save(); },
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
