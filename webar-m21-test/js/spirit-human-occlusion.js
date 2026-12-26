/* M21n On-Device Human Body + Hand Occlusion Engine (100% Offline Apache-2.0 MediaPipe).
 *
 * Key real-device reliability upgrades over M21m:
 * - Defaults to CPU XNNPACK SIMD WASM inside WebXR so it NEVER contends with WebXR/A-Frame WebGL2 contexts.
 * - Progressive 2-stage load: selfie_segmenter (250 KB) activates immediately (< 0.5s), then
 *   hand_landmarker (7.5 MB) attaches asynchronously without blocking body+hand occlusion.
 * - Full-frame ROI retry when hand abruptly enters frame or on shutter capture.
 */
(function (root) {
  'use strict';

  const FINGERS = [
    { ids: [1, 2, 3, 4], widths: [0.30, 0.25, 0.21], tipExt: 0.16 },
    { ids: [5, 6, 7, 8], widths: [0.24, 0.21, 0.17], tipExt: 0.14 },
    { ids: [9, 10, 11, 12], widths: [0.24, 0.21, 0.17], tipExt: 0.14 },
    { ids: [13, 14, 15, 16], widths: [0.23, 0.20, 0.16], tipExt: 0.14 },
    { ids: [17, 18, 19, 20], widths: [0.20, 0.17, 0.14], tipExt: 0.14 },
  ];
  const PALM_LOOP = [0, 1, 2, 5, 9, 13, 17];

  function smoothstep(edge0, edge1, x) {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function drawTaperedSegment(ctx, x0, y0, r0, x1, y1, r1) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (!(len > 0.5)) {
      ctx.beginPath();
      ctx.arc(x0, y0, Math.max(r0, r1), 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const nx = -dy / len;
    const ny = dx / len;
    ctx.beginPath();
    ctx.moveTo(x0 + nx * r0, y0 + ny * r0);
    ctx.lineTo(x1 + nx * r1, y1 + ny * r1);
    ctx.lineTo(x1 - nx * r1, y1 - ny * r1);
    ctx.lineTo(x0 - nx * r0, y0 - ny * r0);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x0, y0, r0, 0, Math.PI * 2);
    ctx.arc(x1, y1, r1, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawAnatomicalHands(ctx, landmarksList, w, h, alpha = 1.0) {
    if (!landmarksList || !landmarksList.length || alpha <= 0.01) return false;
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, alpha));
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (const lm of landmarksList) {
      if (!lm || lm.length < 21) continue;
      const pt = i => [lm[i].x * w, lm[i].y * h];
      const [wx, wy] = pt(0);
      const [m5x, m5y] = pt(5);
      const [m9x, m9y] = pt(9);
      const [m17x, m17y] = pt(17);

      const palmW = Math.hypot(m5x - m17x, m5y - m17y);
      const palmH = Math.hypot(m9x - wx, m9y - wy);
      const scale = Math.max(12, Math.max(palmW, palmH * 0.78));

      ctx.beginPath();
      const [p0x, p0y] = pt(PALM_LOOP[0]);
      ctx.moveTo(p0x, p0y);
      for (let i = 1; i < PALM_LOOP.length; i++) {
        const [px, py] = pt(PALM_LOOP[i]);
        ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = Math.max(2, scale * 0.16);
      ctx.stroke();

      for (const f of FINGERS) {
        for (let s = 0; s < 3; s++) {
          let [ax, ay] = pt(f.ids[s]);
          let [bx, by] = pt(f.ids[s + 1]);
          if (s === 2) {
            bx += (bx - ax) * f.tipExt;
            by += (by - ay) * f.tipExt;
          }
          const r0 = Math.max(2, scale * f.widths[s] * 0.52);
          const r1 = Math.max(1.8, scale * (f.widths[Math.min(2, s + 1)] * (s === 2 ? 0.44 : 0.50)));
          drawTaperedSegment(ctx, ax, ay, r0, bx, by, r1);
        }
      }

      const dirX = wx - m9x;
      const dirY = wy - m9y;
      const dirLen = Math.hypot(dirX, dirY);
      if (dirLen > 1) {
        const ux = dirX / dirLen;
        const uy = dirY / dirLen;
        const ext = palmH * 0.85;
        drawTaperedSegment(
          ctx,
          wx, wy, Math.max(4, scale * 0.31),
          wx + ux * ext, wy + uy * ext, Math.max(4.5, scale * 0.35)
        );
      }
    }
    ctx.restore();
    return true;
  }

  function createEngine(options = {}) {
    const rawBase = (options.vendorBase || './vendor/mediapipe').replace(/\/+$/, '');
    const vendorBase = (typeof location !== 'undefined' && location.href)
      ? new URL(rawBase + '/', location.href).href.replace(/\/+$/, '')
      : rawBase;
    // Default CPU (XNNPACK SIMD WASM) to avoid WebGL2 context contention during WebXR!
    const preferGpu = options.preferGpu === true;
    const minIntervalMs = options.minIntervalMs || 60;
    const handHoldMs = options.handHoldMs || 160;

    let segmenter = null;
    let handLandmarker = null;
    let ready = false;
    let handsReady = false;
    let disposed = false;
    let loadingPromise = null;
    let handsPromise = null;
    let failed = false;
    let lastError = '';
    let delegateUsed = 'none';
    let lastTs = 0;
    let lastProcessAt = -Infinity;
    let lastHandLandmarks = null;
    let lastHandAt = -Infinity;
    let handCanvas = null;
    let handCtx = null;
    let maskBytes = null;
    let maskW = 0;
    let maskH = 0;
    let handCount = 0;
    let personCoverage = 0;

    async function load() {
      if (ready) return true;
      if (loadingPromise) return loadingPromise;
      loadingPromise = (async () => {
        try {
          const mp = await import(`${vendorBase}/vision_bundle.mjs`);
          if (disposed) return false;
          const vision = await mp.FilesetResolver.forVisionTasks(`${vendorBase}/wasm`);
          if (disposed) return false;
          const delegates = preferGpu ? ['GPU', 'CPU'] : ['CPU'];

          // Stage 1: Fast 250 KB selfie_segmenter -> ready immediately!
          for (const del of delegates) {
            try {
              segmenter = await mp.ImageSegmenter.createFromOptions(vision, {
                baseOptions: {
                  modelAssetPath: `${vendorBase}/selfie_segmenter.tflite`,
                  delegate: del,
                },
                runningMode: 'VIDEO',
                outputCategoryMask: false,
                outputConfidenceMasks: true,
              });
              delegateUsed = del;
              break;
            } catch (e) {
              lastError = String(e?.message || e);
              segmenter = null;
            }
          }
          if (!segmenter || disposed) {
            if (segmenter) { try { segmenter.close(); } catch (_) {} segmenter = null; }
            throw new Error(lastError || 'ImageSegmenter init failed');
          }
          ready = true;

          // Stage 2: Load HandLandmarker (7.5 MB) right behind it without blocking Stage 1!
          handsPromise = (async () => {
            for (const del of delegates) {
              if (disposed) return;
              try {
                const hl = await mp.HandLandmarker.createFromOptions(vision, {
                  baseOptions: {
                    modelAssetPath: `${vendorBase}/hand_landmarker.task`,
                    delegate: del,
                  },
                  runningMode: 'VIDEO',
                  numHands: 2,
                  minHandDetectionConfidence: 0.30,
                  minHandPresenceConfidence: 0.30,
                  minTrackingConfidence: 0.30,
                });
                if (disposed) { try { hl.close(); } catch (_) {} return; }
                handLandmarker = hl;
                handsReady = true;
                return;
              } catch (_) {}
            }
          })();

          return true;
        } catch (err) {
          failed = true;
          lastError = String(err?.message || err);
          console.warn('[SpiritHumanOcclusion] init unavailable:', err);
          return false;
        } finally {
          loadingPromise = null;
        }
      })();
      return loadingPromise;
    }

    async function waitForHands() {
      await load();
      if (handsPromise) await handsPromise;
      return handsReady;
    }

    function ensureBuffers(w, h) {
      if (maskW === w && maskH === h && maskBytes && handCanvas) return;
      maskW = w;
      maskH = h;
      maskBytes = new Uint8Array(w * h);
      handCanvas = document.createElement('canvas');
      handCanvas.width = w;
      handCanvas.height = h;
      handCtx = handCanvas.getContext('2d', { willReadFrequently: true });
    }

    function processCanvas(sourceCanvas, nowMs = performance.now(), force = false) {
      if (!ready || !segmenter || !sourceCanvas) return null;
      if (!force && (nowMs - lastProcessAt) < minIntervalMs) {
        return maskBytes ? { data: maskBytes, width: maskW, height: maskH, hands: handCount, coverage: personCoverage, cached: true } : null;
      }
      lastProcessAt = nowMs;
      const ts = Math.max(Math.round(nowMs), lastTs + 1);
      lastTs = ts;

      const w = sourceCanvas.width;
      const h = sourceCanvas.height;
      if (!(w > 0 && h > 0)) return null;
      ensureBuffers(w, h);

      let bodyArr = null;
      let segRes = null;
      try {
        segRes = segmenter.segmentForVideo(sourceCanvas, ts);
        const maskObj = segRes?.confidenceMasks?.[0];
        if (maskObj) bodyArr = maskObj.getAsFloat32Array();
      } catch (e) {
        lastError = 'seg:' + String(e?.message || e);
        bodyArr = null;
      }

      let activeHands = null;
      let handAlpha = 1.0;
      if (handLandmarker) {
        try {
          const prevHadHands = !!lastHandLandmarks;
          let hRes = handLandmarker.detectForVideo(sourceCanvas, ts);
          if ((!hRes?.landmarks || !hRes.landmarks.length) && (force || prevHadHands)) {
            lastTs = ts + 1;
            hRes = handLandmarker.detectForVideo(sourceCanvas, lastTs);
          }
          if (hRes?.landmarks?.length) {
            activeHands = hRes.landmarks;
            lastHandLandmarks = hRes.landmarks;
            lastHandAt = nowMs;
            handCount = hRes.landmarks.length;
          } else if (lastHandLandmarks && (nowMs - lastHandAt) <= handHoldMs) {
            activeHands = lastHandLandmarks;
            const age = nowMs - lastHandAt;
            handAlpha = age <= 75 ? 1.0 : Math.max(0, 1 - (age - 75) / (handHoldMs - 75));
            handCount = lastHandLandmarks.length;
          } else {
            handCount = 0;
            lastHandLandmarks = null;
          }
        } catch (e) {
          lastError = 'hand:' + String(e?.message || e);
          handCount = 0;
        }
      }

      let handPixels = null;
      if (activeHands && handCtx) {
        handCtx.clearRect(0, 0, w, h);
        handCtx.filter = 'blur(1.1px)';
        drawAnatomicalHands(handCtx, activeHands, w, h, handAlpha);
        handCtx.filter = 'none';
        handPixels = handCtx.getImageData(0, 0, w, h).data;
      }

      const total = w * h;
      let covered = 0;
      for (let i = 0; i < total; i++) {
        let b = 0;
        if (bodyArr && i < bodyArr.length) b = smoothstep(0.40, 0.72, bodyArr[i]);
        let hv = 0;
        if (handPixels) hv = handPixels[i * 4 + 3] / 255;
        const m = hv > b ? hv : b;
        const byteVal = Math.round(m * 255);
        maskBytes[i] = byteVal;
        if (byteVal >= 128) covered++;
      }

      if (segRes) {
        try { segRes.close(); } catch (_) {}
      }

      personCoverage = covered / total;
      return {
        data: maskBytes,
        width: w,
        height: h,
        hands: handCount,
        coverage: personCoverage,
        cached: false,
      };
    }

    function dispose() {
      disposed = true;
      ready = false;
      handsReady = false;
      try { segmenter?.close(); } catch (_) {}
      try { handLandmarker?.close(); } catch (_) {}
      segmenter = null;
      handLandmarker = null;
      maskBytes = null;
      handCanvas = null;
      handCtx = null;
      lastHandLandmarks = null;
    }

    return {
      load,
      waitForHands,
      processCanvas,
      dispose,
      get ready() { return ready; },
      get handsReady() { return handsReady; },
      get failed() { return failed; },
      get lastError() { return lastError; },
      get delegate() { return delegateUsed; },
      get lastHands() { return handCount; },
      get lastCoverage() { return personCoverage; },
    };
  }

  root.SpiritHumanOcclusion = {
    createEngine,
    drawAnatomicalHands,
    smoothstep,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpiritHumanOcclusion;
})(typeof window === 'undefined' ? globalThis : window);
