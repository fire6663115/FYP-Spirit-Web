/* FeedStore abstraction (Scheme C: zero-backend localStorage persistence, cloud/Supabase-ready interface).
 * Strictly uses isolated key 'sealritnet.feed.v1' — NEVER touches 'the-spirit.webar.discoveries.v1'.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'sealritnet.feed.v1';

  function defaultState() {
    return {
      version: 1,
      likes: {},        // postId -> boolean
      bookmarks: {},    // postId -> boolean
      userPosts: [],    // { id, status:'pending'|'approved', createdAt, monsterId, alias, location, title, body }
      userReplies: {},  // postId -> [ { id, status:'pending'|'approved', createdAt, alias, body } ]
      lastSubmitAt: 0,
      recentHashes: [],
    };
  }

  class LocalFeedStore {
    constructor(storage, key = STORAGE_KEY) {
      this.storage = storage;
      this.key = key;
      this.state = this._load();
    }

    _load() {
      try {
        const raw = this.storage && this.storage.getItem(this.key);
        if (!raw) return defaultState();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return defaultState();
        return { ...defaultState(), ...parsed };
      } catch (_) {
        return defaultState();
      }
    }

    _save() {
      try {
        if (this.storage) this.storage.setItem(this.key, JSON.stringify(this.state));
        return true;
      } catch (_) {
        return false;
      }
    }

    getState() { return this.state; }

    toggleLike(postId) {
      this.state.likes[postId] = !this.state.likes[postId];
      this._save();
      return !!this.state.likes[postId];
    }

    toggleBookmark(postId) {
      this.state.bookmarks[postId] = !this.state.bookmarks[postId];
      this._save();
      return !!this.state.bookmarks[postId];
    }

    addPost(entry, normBody) {
      const post = {
        id: 'u-post-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        status: 'pending',
        createdAt: Date.now(),
        ...entry,
      };
      this.state.userPosts.unshift(post);
      this.state.lastSubmitAt = post.createdAt;
      if (normBody) {
        this.state.recentHashes.push(normBody);
        if (this.state.recentHashes.length > 20) this.state.recentHashes.shift();
      }
      this._save();
      return post;
    }

    addReply(postId, entry, normBody) {
      const reply = {
        id: 'u-rep-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        status: 'pending',
        createdAt: Date.now(),
        ...entry,
      };
      if (!Array.isArray(this.state.userReplies[postId])) this.state.userReplies[postId] = [];
      this.state.userReplies[postId].push(reply);
      this.state.lastSubmitAt = reply.createdAt;
      if (normBody) {
        this.state.recentHashes.push(normBody);
        if (this.state.recentHashes.length > 20) this.state.recentHashes.shift();
      }
      this._save();
      return reply;
    }

    setPostStatus(postId, status) {
      if (status === 'deleted') {
        this.state.userPosts = this.state.userPosts.filter(p => p.id !== postId);
      } else {
        const p = this.state.userPosts.find(x => x.id === postId);
        if (p) p.status = status;
      }
      this._save();
    }

    setReplyStatus(postId, replyId, status) {
      const list = this.state.userReplies[postId];
      if (!Array.isArray(list)) return;
      if (status === 'deleted') {
        this.state.userReplies[postId] = list.filter(r => r.id !== replyId);
      } else {
        const r = list.find(x => x.id === replyId);
        if (r) r.status = status;
      }
      this._save();
    }

    listPending() {
      const items = [];
      for (const p of this.state.userPosts) {
        if (p.status === 'pending') items.push({ kind: 'post', postId: p.id, item: p });
      }
      for (const [pid, list] of Object.entries(this.state.userReplies)) {
        for (const r of list || []) {
          if (r.status === 'pending') items.push({ kind: 'reply', postId: pid, replyId: r.id, item: r });
        }
      }
      items.sort((a, b) => (b.item.createdAt || 0) - (a.item.createdAt || 0));
      return items;
    }

    clearAll() {
      this.state = defaultState();
      this._save();
    }
  }

  root.SealritStore = { STORAGE_KEY, LocalFeedStore };
})(window);
