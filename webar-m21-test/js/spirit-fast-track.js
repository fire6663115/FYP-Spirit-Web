/* M21k Fast-Motion Optical-Flow Tracking Accelerator for MindAR 1.2.5.
 *
 * Why MindAR drops during fast motion:
 * 1) Its template tracker searches only +/-10px around the previous frame pose with zero velocity prediction.
 * 2) When tracking drops for 1 frame, it scans all 11 targets before re-locking the active card.
 *
 * What this module does WITHOUT modifying vendor MindAR or writing to anchor.object3D.matrix:
 * - Wraps controller._trackAndUpdate with Constant-Velocity Dual-Hypothesis prediction
 *   (extrapolated 3x4 pose with Gram-Schmidt SO(3) orthonormalization), feeding predicted initial
 *   guesses into MindAR's own real optical-flow tracker so fast motion stays inside +/-10px.
 * - On brief blur loss, pins controller.interestedTargetIndex to the active target for up to
 *   3 detection frames (~80ms) for 11x faster same-card re-acquisition, then auto-resets to -1
 *   so switching to any other card stays instant.
 */
(function (root) {
  'use strict';

  function cloneTransform(t) {
    if (!t || t.length < 3) return null;
    return [
      [t[0][0], t[0][1], t[0][2], t[0][3]],
      [t[1][0], t[1][1], t[1][2], t[1][3]],
      [t[2][0], t[2][1], t[2][2], t[2][3]],
    ];
  }

  function translationDelta(prev, curr) {
    if (!prev || !curr) return 0;
    return Math.hypot(
      curr[0][3] - prev[0][3],
      curr[1][3] - prev[1][3],
      curr[2][3] - prev[2][3]
    );
  }

  function orthonormalizeRows(r0, r1) {
    const n0 = Math.hypot(r0[0], r0[1], r0[2]);
    if (!(n0 > 1e-6)) return null;
    const u0 = [r0[0] / n0, r0[1] / n0, r0[2] / n0];
    const dot01 = r1[0] * u0[0] + r1[1] * u0[1] + r1[2] * u0[2];
    const o1 = [r1[0] - dot01 * u0[0], r1[1] - dot01 * u0[1], r1[2] - dot01 * u0[2]];
    const n1 = Math.hypot(o1[0], o1[1], o1[2]);
    if (!(n1 > 1e-6)) return null;
    const u1 = [o1[0] / n1, o1[1] / n1, o1[2] / n1];
    const u2 = [
      u0[1] * u1[2] - u0[2] * u1[1],
      u0[2] * u1[0] - u0[0] * u1[2],
      u0[0] * u1[1] - u0[1] * u1[0],
    ];
    return [u0, u1, u2];
  }

  function extrapolateTransform(prev, curr, gain = 0.85) {
    if (!prev || !curr) return cloneTransform(curr);
    const dx = curr[0][3] - prev[0][3];
    const dy = curr[1][3] - prev[1][3];
    const dz = curr[2][3] - prev[2][3];
    const dMag = Math.hypot(dx, dy, dz);
    // Reject wild outlier jumps
    if (!Number.isFinite(dMag) || dMag > 450) return cloneTransform(curr);

    const r0 = [
      curr[0][0] + gain * (curr[0][0] - prev[0][0]),
      curr[0][1] + gain * (curr[0][1] - prev[0][1]),
      curr[0][2] + gain * (curr[0][2] - prev[0][2]),
    ];
    const r1 = [
      curr[1][0] + gain * (curr[1][0] - prev[1][0]),
      curr[1][1] + gain * (curr[1][1] - prev[1][1]),
      curr[1][2] + gain * (curr[1][2] - prev[1][2]),
    ];
    const basis = orthonormalizeRows(r0, r1);
    if (!basis) return cloneTransform(curr);

    return [
      [basis[0][0], basis[0][1], basis[0][2], curr[0][3] + gain * dx],
      [basis[1][0], basis[1][1], basis[1][2], curr[1][3] + gain * dy],
      [basis[2][0], basis[2][1], basis[2][2], curr[2][3] + gain * dz],
    ];
  }

  function attach(controller) {
    if (!controller || controller.__spiritFastTrackAttached) return false;
    if (typeof controller._trackAndUpdate !== 'function') return false;
    controller.__spiritFastTrackAttached = true;

    const origTrack = controller._trackAndUpdate.bind(controller);
    const origDetect = typeof controller._detectAndMatch === 'function'
      ? controller._detectAndMatch.bind(controller)
      : null;

    const history = new Map();
    let boostTarget = -1;
    let boostRemaining = 0;
    const stats = { fastPreHits: 0, recoveryHits: 0, totalTracked: 0, boostScans: 0 };

    controller._trackAndUpdate = async function (inputTensor, currentTransform, targetIndex) {
      const now = performance.now();
      const rec = history.get(targetIndex);
      const hasRecentVel = rec && rec.prev && (now - rec.at) < 160;
      const speed = hasRecentVel ? translationDelta(rec.prev, currentTransform) : 0;

      let res = null;
      if (hasRecentVel && speed > 14) {
        // Already moving quickly: try predicted pose first to save a wasted failing optical-flow pass
        const pred1 = extrapolateTransform(rec.prev, currentTransform, 0.85);
        res = await origTrack(inputTensor, pred1, targetIndex);
        if (res) {
          stats.fastPreHits++;
        } else {
          res = await origTrack(inputTensor, currentTransform, targetIndex);
          if (!res) {
            const pred2 = extrapolateTransform(rec.prev, currentTransform, 1.5);
            res = await origTrack(inputTensor, pred2, targetIndex);
            if (res) stats.recoveryHits++;
          }
        }
      } else {
        res = await origTrack(inputTensor, currentTransform, targetIndex);
        if (!res && hasRecentVel && speed > 2) {
          const pred1 = extrapolateTransform(rec.prev, currentTransform, 0.9);
          res = await origTrack(inputTensor, pred1, targetIndex);
          if (res) {
            stats.recoveryHits++;
          } else {
            const pred2 = extrapolateTransform(rec.prev, currentTransform, 1.55);
            res = await origTrack(inputTensor, pred2, targetIndex);
            if (res) stats.recoveryHits++;
          }
        }
      }

      if (res) {
        stats.totalTracked++;
        history.set(targetIndex, { prev: cloneTransform(currentTransform), curr: cloneTransform(res), at: now });
        boostTarget = -1;
        boostRemaining = 0;
        if (controller.interestedTargetIndex !== -1) controller.interestedTargetIndex = -1;
      } else {
        // Sudden drop: prioritize same-card fast re-lock for next 3 detection frames only
        if (rec && (now - rec.at) < 250) {
          boostTarget = targetIndex;
          boostRemaining = 3;
        }
        history.delete(targetIndex);
      }
      return res;
    };

    if (origDetect) {
      controller._detectAndMatch = async function (inputTensor, targetIndexes) {
        let targets = targetIndexes;
        if (boostTarget !== -1 && boostRemaining > 0 && Array.isArray(targetIndexes) && targetIndexes.includes(boostTarget)) {
          targets = [boostTarget];
          boostRemaining--;
          stats.boostScans++;
          if (boostRemaining <= 0) {
            boostTarget = -1;
            controller.interestedTargetIndex = -1;
          }
        }
        const out = await origDetect(inputTensor, targets);
        if (out && out.targetIndex !== -1) {
          boostTarget = -1;
          boostRemaining = 0;
          controller.interestedTargetIndex = -1;
        }
        return out;
      };
    }

    controller.__spiritFastTrackStats = stats;
    return true;
  }

  root.SpiritFastTrack = { attach, extrapolateTransform, translationDelta, cloneTransform };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpiritFastTrack;
})(typeof window === 'undefined' ? globalThis : window);
