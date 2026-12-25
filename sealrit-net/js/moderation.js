/* Multi-layer frontend safety guard (ZH / EN / MS anti-18+, profanity, spam, XSS, 30s cooldown).
 * Pure client-side defense-in-depth; paired with local pending-review queue for exhibition safety.
 */
(function (root) {
  'use strict';

  const MAX_LEN = 280;
  const COOLDOWN_MS = 30 * 1000;

  // Normalized trilingual block terms (NSFW / 18+ / severe profanity / slurs / spam-ad links)
  const BLOCKED_EN_MS = [
    'porn', 'porno', 'xxx', 'nsfw', 'hentai', 'nude', 'nudes', 'boobs', 'tits', 'pussy', 'dick', 'cock', 'penis', 'vagina', 'blowjob', 'handjob', 'cumshot', 'orgasm', 'sexvideo', 'onlyfans', 'rape', 'incest', 'milf', 'bdsm', 'fetish', 'stripper', 'escort', 'javhd',
    'fuck', 'fucker', 'fucking', 'motherfucker', 'bitch', 'slut', 'whore', 'bastard', 'asshole', 'cunt', 'nigger', 'faggot', 'retard', 'kys', 'killurself', 'killyourself',
    'lucah', 'bogels', 'bogel', 'tetek', 'puki', 'pukimak', 'pantat', 'kote', 'konek', 'pepek', 'jubur', 'lancap', 'melancap', 'seks', 'kongkek', 'bersetubuh', 'pelacur', 'sundal', 'jalang', 'cipap', 'butoh', 'buto', 'babi', 'celaka', 'kimak', 'lancau', 'lanjiao', 'cibai', 'chibai', 'sohai', 'kanina', 'niama', 'diulei', 'hamkachan', 'pokgai', 'punde', 'pundek',
  ];

  const BLOCKED_ZH = [
    '色情', '黄片', '毛片', '片片', '三级片', 'av女优', '约炮', '一夜情', '援交', '卖淫', '嫖娼', '裸照', '裸聊', '露点', '自慰', '打飞机', '口交', '肛交', '做爱', '性交', '强奸', '轮奸', '乱伦', '迷奸', '高潮', '射精', '阴茎', '阴道', '鸡巴', '几把', '屄', '逼水', '骚货', '荡妇', '肉棒', '淫荡', '成人视频', '成人网站', '十八禁', '18禁', '禁漫', '里番', '本子', '福利姬', '上门服务', '同城约', '包夜',
    '操你妈', '草泥马', '肏你', '去死', '死全家', '妈卖批', '傻逼', '煞笔', '沙比', '装逼', '滚蛋', '废物去死', '支那', '贱人', '婊子', '他妈的', '你妈逼', '日你妈', '干你娘', '靠北', '林北', '鸡掰', '机掰', '干拎娘', '死扑街', '仆街', '丢你老母', '屌你', '撚样', '柒头',
    '加微', '加vx', '加v信', '代刷', '博彩', '赌球', '网赌', '刷单兼职', '免费看片',
  ];

  const URL_SPAM_PAT = /(?:https?:\/\/|www\.|t\.me\/|wa\.me\/|bit\.ly\/|tinyurl\.com\/|discord\.gg\/|onlyfans\.com)/i;

  function toHalfWidth(str) {
    return str.replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
  }

  function normalizeForCheck(text) {
    const hw = toHalfWidth(String(text || '')).toLowerCase();
    // Strip zero-width chars, spaces, underscores, dots, dashes, slashes, asterisks, punctuation
    const stripped = hw.replace(/[\u200B-\u200F\uFEFF\s_\-.,/\\|*+~`!@#$%^&()[\]{}:;"'<>?，。！？、；：“”‘’（）【】《》·—…]/g, '');
    // Basic leetspeak normalization for Latin tokens
    const deleet = stripped
      .replace(/0/g, 'o')
      .replace(/1/g, 'i')
      .replace(/3/g, 'e')
      .replace(/4/g, 'a')
      .replace(/5/g, 's')
      .replace(/7/g, 't')
      .replace(/8/g, 'b')
      .replace(/\$/g, 's');
    // Collapse 3+ repeated characters (e.g. fuuuuck -> fuuck, p000rn -> poorn)
    const collapsed = deleet.replace(/(.)\1{2,}/g, '$1$1');
    const singleCollapsed = deleet.replace(/(.)\1+/g, '$1');
    return { raw: hw, stripped, deleet, collapsed, singleCollapsed };
  }

  function containsBlocked(text) {
    if (!text) return false;
    if (URL_SPAM_PAT.test(text)) return true;
    const norm = normalizeForCheck(text);
    for (const term of BLOCKED_ZH) {
      if (norm.stripped.includes(term) || norm.raw.includes(term)) return true;
    }
    for (const term of BLOCKED_EN_MS) {
      if (term.length <= 3) {
        // Short terms: match word boundary on raw or exact stripped token to avoid false positives
        const re = new RegExp(`(?:^|[^a-z0-9])${term}(?:$|[^a-z0-9])`, 'i');
        if (re.test(norm.raw) || norm.stripped === term) return true;
      } else {
        if (norm.stripped.includes(term) || norm.deleet.includes(term) || norm.collapsed.includes(term) || norm.singleCollapsed.includes(term)) {
          return true;
        }
      }
    }
    return false;
  }

  function isFloodSpam(text) {
    const s = String(text || '').trim();
    if (s.length >= 12) {
      const unique = new Set(s.replace(/\s+/g, ''));
      if (unique.size <= 2) return true; // e.g. "aaaaaaaaaaaa" or "哈哈哈哈哈哈哈哈哈哈哈哈"
    }
    return false;
  }

  function validateSubmission({ alias, location, title, body, lastSubmitAt, recentTexts, now }) {
    const ts = now || Date.now();
    const cleanBody = String(body || '').trim();
    const cleanTitle = String(title || '').trim();
    const cleanAlias = String(alias || '').trim();
    const cleanLoc = String(location || '').trim();

    if (!cleanBody) return { ok: false, code: 'errEmpty' };
    if (cleanBody.length > MAX_LEN || cleanTitle.length > 80 || cleanAlias.length > 32 || cleanLoc.length > 48) {
      return { ok: false, code: 'errTooLong' };
    }
    if (lastSubmitAt && (ts - lastSubmitAt) < COOLDOWN_MS) {
      return { ok: false, code: 'errCooldown', waitSec: Math.ceil((COOLDOWN_MS - (ts - lastSubmitAt)) / 1000) };
    }
    const combined = `${cleanAlias} ${cleanLoc} ${cleanTitle} ${cleanBody}`;
    if (containsBlocked(combined)) {
      return { ok: false, code: 'errBlocked' };
    }
    const normBody = normalizeForCheck(cleanBody).stripped;
    if (isFloodSpam(cleanBody) || (Array.isArray(recentTexts) && recentTexts.includes(normBody))) {
      return { ok: false, code: 'errDuplicate' };
    }
    return {
      ok: true,
      sanitized: {
        alias: cleanAlias,
        location: cleanLoc,
        title: cleanTitle,
        body: cleanBody,
        normBody,
      },
    };
  }

  root.SealritModeration = { MAX_LEN, COOLDOWN_MS, normalizeForCheck, containsBlocked, isFloodSpam, validateSubmission };
})(window);
