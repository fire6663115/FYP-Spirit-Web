/* Exclusive native session ownership, instant ground lock, dark-floor fallback & depth-sensing negotiation. */
(function (root) {
    'use strict';

    class SessionOwner {
        constructor(xr, ended) {
            this.xr = xr;
            this.ended = ended;
            this.run = null;
        }

        requestWithDepthFallback(overlay) {
            const withDepth = {
                requiredFeatures: ['hit-test', 'dom-overlay'],
                optionalFeatures: ['local-floor', 'anchors', 'camera-access', 'depth-sensing'],
                depthSensing: {
                    usagePreference: ['cpu-optimized', 'gpu-optimized'],
                    dataFormatPreference: ['luminance-alpha', 'float32']
                },
                domOverlay: {root: overlay}
            };
            const withoutDepth = {
                requiredFeatures: ['hit-test', 'dom-overlay'],
                optionalFeatures: ['local-floor', 'anchors', 'camera-access'],
                domOverlay: {root: overlay}
            };
            try {
                return Promise.resolve(this.xr.requestSession('immersive-ar', withDepth)).catch(err => {
                    if (err && (err.name === 'NotSupportedError' || err.name === 'TypeError')) {
                        return this.xr.requestSession('immersive-ar', withoutDepth);
                    }
                    throw err;
                });
            } catch (err) {
                if (err && (err.name === 'NotSupportedError' || err.name === 'TypeError')) {
                    try {
                        return Promise.resolve(this.xr.requestSession('immersive-ar', withoutDepth));
                    } catch (e2) {
                        return Promise.reject(e2);
                    }
                }
                return Promise.reject(err);
            }
        }

        start(overlay, activate) {
            if (this.run) return this.run.pending;
            const run = this.run = {cancelled: false, session: null, source: null, finished: false};
            const ensureCurrent = () => {
                if (run.cancelled || run.finished) throw new DOMException('已退出', 'AbortError');
            };
            const request = this.requestWithDepthFallback(overlay);
            run.pending = Promise.resolve(request).then(async session => {
                run.session = session;
                session.addEventListener('end', () => this.finish(run), {once: true});
                ensureCurrent();
                if (!session.domOverlayState || typeof session.requestHitTestSource !== 'function') {
                    throw new DOMException('缺少定位或屏幕操作功能', 'NotSupportedError');
                }
                let referenceType = 'local-floor';
                const reference = await session.requestReferenceSpace(referenceType).catch(() => {
                    ensureCurrent();
                    referenceType = 'local';
                    return session.requestReferenceSpace(referenceType);
                });
                ensureCurrent();
                const viewer = await session.requestReferenceSpace('viewer');
                ensureCurrent();
                const source = await session.requestHitTestSource({space: viewer});
                if (run.cancelled || run.finished) source.cancel();
                else run.source = source;
                ensureCurrent();
                await activate({session, reference, referenceType, source, ensureCurrent});
                ensureCurrent();
                return session;
            }).catch(async error => {
                await this.close(run);
                throw error;
            });
            return run.pending;
        }

        finish(run) {
            if (run.finished) return;
            run.finished = true;
            try { run.source?.cancel(); } catch (_) {}
            if (this.run === run) {
                this.run = null;
                this.ended();
            }
        }

        close(run) {
            if (run.closing) return run.closing;
            run.closing = (async () => {
                if (run.session && !run.finished) {
                    try { await run.session.end(); } catch (_) {}
                }
                this.finish(run);
            })();
            return run.closing;
        }

        stop() {
            const run = this.run;
            if (!run) return Promise.resolve();
            run.cancelled = true;
            return run.session ? this.close(run) : Promise.resolve();
        }
    }

    const distance = (a, b) => Math.hypot(a[12] - b[12], a[13] - b[13], a[14] - b[14]);

    class GroundTarget {
        constructor() {
            this.reset();
        }

        reset() {
            this.matrix = null;
            this.origin = null;
            this.count = 0;
            this.time = -Infinity;
            this.isFallback = false;
        }

        update(matrix, now, isFallback = false) {
            if (!matrix || !(matrix[5] > 0.65) || ![matrix[12], matrix[13], matrix[14]].every(Number.isFinite)) {
                if (now - this.time > 450) this.reset();
                return this.fresh(now);
            }
            if (!this.origin || now - this.time > 650 || distance(this.origin, matrix) > 0.45) {
                this.origin = matrix;
                this.count = 0;
            }
            this.matrix = new Float32Array(matrix);
            this.time = now;
            this.isFallback = !!isFallback;
            this.count++;
            return this.count >= 1;
        }

        fresh(now) {
            return this.count >= 1 && !!this.matrix && now - this.time <= 650;
        }
    }

    function estimateFloorMatrix(viewerMatrix, referenceType = 'local-floor') {
        if (!viewerMatrix || viewerMatrix.length < 16) return null;
        const px = viewerMatrix[12];
        const py = viewerMatrix[13];
        const pz = viewerMatrix[14];
        const fx = -viewerMatrix[8];
        const fy = -viewerMatrix[9];
        const fz = -viewerMatrix[10];
        if (![px, py, pz, fx, fy, fz].every(Number.isFinite)) return null;

        const floorY = referenceType === 'local-floor' ? 0 : (py - 1.35);
        let hx = fx;
        let hz = fz;
        let hLen = Math.hypot(hx, hz);
        if (hLen < 1e-4) {
            hx = -viewerMatrix[4];
            hz = -viewerMatrix[6];
            hLen = Math.hypot(hx, hz);
            if (hLen < 1e-4) { hx = 0; hz = -1; hLen = 1; }
        }
        hx /= hLen;
        hz /= hLen;

        let horizDist = 2.6;
        if (fy < -0.12 && py > floorY + 0.15) {
            const t = (floorY - py) / fy;
            const rawDist = t * Math.hypot(fx, fz);
            if (Number.isFinite(rawDist) && rawDist > 0) {
                horizDist = Math.min(4.5, Math.max(1.8, rawDist));
            }
        }

        const out = new Float32Array(16);
        out[0] = 1; out[5] = 1; out[10] = 1; out[15] = 1;
        out[12] = px + hx * horizDist;
        out[13] = floorY;
        out[14] = pz + hz * horizDist;
        return out;
    }

    root.SpiritXR18Session = {SessionOwner, GroundTarget, distance, estimateFloorMatrix};
    if (typeof module !== 'undefined' && module.exports) module.exports = root.SpiritXR18Session;
})(typeof window === 'undefined' ? globalThis : window);
