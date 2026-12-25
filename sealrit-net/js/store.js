/* FeedStore abstraction (Zero-backend localStorage persistence — visible ONLY on this device).
 * Strictly uses isolated key 'sealritnet.feed.v1' — NEVER touches 'the-spirit.webar.discoveries.v1'.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'sealritnet.feed.v1';

  function defaultState() {
    return {
      version: 2,
      likes: {},        // postId -> boolean
      bookmarks: {},    // postId -> boolean
      commentLikes: {}, // commentKey -> boolean
      userPosts: [],    // { id, status:'local', createdAt, alias, location, body }
      userReplies: {},  // postId -> [ { id, status:'local', createdAt, alias, body } ]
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

    toggleCommentLike(commentKey) {
      if (!this.state.commentLikes || typeof this.state.commentLikes !== 'object') {
        this.state.commentLikes = {};
      }
      this.state.commentLikes[commentKey] = !this.state.commentLikes[commentKey];
      this._save();
      return !!this.state.commentLikes[commentKey];
    }

    addPost(entry, normBody) {
      const post = {
        id: 'u-post-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        status: 'local',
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
        status: 'local',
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

    deletePost(postId) {
      this.state.userPosts = (this.state.userPosts || []).filter(p => p.id !== postId);
      this._save();
    }

    deleteReply(postId, replyId) {
      const list = this.state.userReplies && this.state.userReplies[postId];
      if (!Array.isArray(list)) return;
      this.state.userReplies[postId] = list.filter(r => r.id !== replyId);
      this._save();
    }

    clearAll() {
      this.state = defaultState();
      this._save();
    }
  }

  root.SealritStore = { STORAGE_KEY, LocalFeedStore };
})(window);
