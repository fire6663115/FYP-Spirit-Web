/* M21n Spatial WebXR:
 * - Dedicated WebGL2 VAO-safe opaque camera blit (NEVER calls texParameteri on opaque WebXR camTex,
 *   saves & restores VAO/FBO/viewport/program cleanly, self-verifies non-black camLuma!)
 * - CPU XNNPACK SIMD MediaPipe progressive load (250 KB selfie_segmenter < 0.5s, then HandLandmarker)
 * - Automatic Engine B Smart Foreground Depth Shield fallback if browser blocks camera-access or
 *   during initial model warmup (hands/people in front ALWAYS occlude monster, walls/furniture NEVER clip!)
 * - Opt-in ?diag=1 live corner badge showing exact occlusion engine, camera resolution, luma, hands & coverage.
 */
(() => {
    'use strict';
    const get = id => document.getElementById(id);
    const overlay = get('xr-overlay');
    const start = get('xr-start');
    const place = get('xr-place');
    const replace = get('xr-replace');
    const snap = get('xr-snap');
    const back = get('xr-back');
    const status = get('xr-status');
    const loading = get('xr-loading');
    const feedback = get('xr-feedback');
    const photoPreview = get('xr-photo-preview');
    const photoImage = get('xr-photo-image');
    const photoSave = get('xr-photo-save');
    const photoClose = get('xr-photo-close');
    const {SessionOwner, GroundTarget, estimateFloorMatrix} = window.SpiritXR18Session;
    const xr = isSecureContext ? navigator.xr : null;
    const scanner = !!get('ar-scene');
    const params = new URLSearchParams(location.search);
    const diagMode = params.get('diag') === '1';
    const returnUrl = './index.html' + (params.get('exhibit') === '1' ? '?exhibit=1' : '');
    const FALLBACK_DELAY_MS = 1200;
    const HUMAN_UPDATE_INTERVAL_MS = 65;

    let diagBadge = null;
    if (diagMode && overlay) {
        diagBadge = document.createElement('div');
        diagBadge.id = 'xr-occ-diag';
        diagBadge.style.cssText = 'position:fixed;left:8px;top:max(8px,env(safe-area-inset-top));z-index:55;background:rgba(6,10,18,0.88);border:1px solid #f5cf6b;color:#ffe699;font:10.5px/1.35 ui-monospace,Consolas,monospace;padding:4px 7px;pointer-events:none;max-width:92vw;white-space:pre-wrap;';
        overlay.appendChild(diagBadge);
    }

    let selected, releaseScannerModel, active, returning = false;
    let supported = typeof xr?.requestSession === 'function' ? null : false;
    let photoUrl = null;
    let cleanTimer = null;
    const metrics = {};
    const mark = name => { if (metrics[name] === undefined) metrics[name] = performance.now(); };
    const owner = new SessionOwner(xr, () => {
        const run = active;
        dispose(run);
        start.disabled = false;
        if (returning || !run || run.starting || run.error) return;
        showError('Spatial AR ended. Tap below to re-enter or return.');
    });
    back.href = returnUrl;

    function getLang() {
        try {
            const v = localStorage.getItem('sealritnet.lang.v1');
            if (v === 'en' || v === 'ms' || v === 'zh') return v;
        } catch (_) {}
        return 'en';
    }

    function t(key) {
        const lang = getLang();
        const dict = {
            en: {
                groundReady: 'Floor locked — tap Place',
                fallbackReady: 'Floor estimated — tap Place anytime',
                loadingWait: 'Floor ready, preparing Sealrit…',
                searching: 'Aim at floor to lock placement…',
                placed: 'Placed — stand or wave hand in front & tap Snap',
                cleanHint: 'UI hidden for 4s for system screenshot (use Chrome for 1-tap person-in-front photo)',
                snapFail: 'Capture unavailable — try system screenshot',
                snapDone: 'Photo ready — tap Save below',
            },
            zh: {
                groundReady: '已锁定地面，点击放置',
                fallbackReady: '已自动估算地面，可直接点击放置',
                loadingWait: '地面已就绪，正在准备限灵…',
                searching: '对准地面，马上完成定位…',
                placed: '放置成功，人或手站在前方即可合影拍照',
                cleanHint: '当前浏览器限制直拍实景，已隐藏界面 4 秒请直接系统截屏（用 Chrome 支持人手前置遮挡与直存合影）',
                snapFail: '拍照暂不可用，请重试或直接系统截屏',
                snapDone: '照片已生成，点击下方保存',
            },
            ms: {
                groundReady: 'Lantai dikunci — tekan Letak',
                fallbackReady: 'Lantai dianggar — tekan Letak sekarang',
                loadingWait: 'Lantai sedia, menyediakan Sealrit…',
                searching: 'Halakan ke lantai untuk kunci lokasi…',
                placed: 'Berjaya diletak — berdiri atau lambaikan tangan di hadapan & Rakam',
                cleanHint: 'Butang disorok 4 saat untuk tangkap skrin sistem (guna Chrome untuk oklusi orang & foto terus)',
                snapFail: 'Rakaman tidak tersedia — cuba tangkap skrin',
                snapDone: 'Foto siap — tekan Simpan di bawah',
            },
        };
        return (dict[lang] || dict.en)[key] || '';
    }

    function say(text = '') {
        feedback.textContent = text;
        feedback.hidden = !text;
    }

    function updateDiagBadge(run) {
        if (!diagBadge || !run) return;
        const eng = run.depth?.uniforms?.uSpiritHumanEnabled?.value > 0.5
            ? 'MEDIAPIPE'
            : (run.depth?.uniforms?.uSpiritDepthFallback?.value > 0.5 ? 'DEPTH-SHIELD' : 'OFF');
        const hState = run.human
            ? (run.human.failed ? 'ERR:' + run.human.lastError : (run.human.ready ? (run.human.handsReady ? 'BODY+HAND' : 'BODY') : 'LOAD'))
            : 'NONE';
        diagBadge.textContent =
            `OCC:${eng} | mp:${hState} | cam:${metrics.camSize || 'null'} L:${metrics.camLuma ?? '-'} | ` +
            `hands:${metrics.humanHands ?? 0} cov:${metrics.humanCoverage ?? 0}% | dep:${metrics.depthMode || 'none'}`;
    }

    function closePhotoPreview() {
        if (photoPreview) photoPreview.hidden = true;
        if (photoImage) photoImage.removeAttribute('src');
        if (photoSave) photoSave.removeAttribute('href');
        if (photoUrl) {
            URL.revokeObjectURL(photoUrl);
            photoUrl = null;
        }
    }

    function exitCleanShot() {
        clearTimeout(cleanTimer);
        cleanTimer = null;
        delete overlay.dataset.cleanShot;
    }

    function enterCleanShot() {
        exitCleanShot();
        say(t('cleanHint'));
        cleanTimer = setTimeout(() => {
            say();
            overlay.dataset.cleanShot = '1';
            cleanTimer = setTimeout(exitCleanShot, 4000);
        }, 1400);
    }

    function setPhase(phase, text, usable = false) {
        if (overlay.dataset.phase !== phase) {
            if (!cleanTimer) say();
            overlay.dataset.phase = phase;
        }
        if (status.textContent !== text) status.textContent = text;
        const presenting = overlay.hasAttribute('data-presenting');
        const hidePlace = !presenting || phase === 'placed' || phase === 'error' ||
            (phase === 'tracking-lost' && active?.placed);
        const hideReplace = !presenting || (phase !== 'placed' && !(phase === 'tracking-lost' && active?.placed));
        const hideSnap = !presenting || phase !== 'placed';
        if (place.hidden !== hidePlace) place.hidden = hidePlace;
        if (replace.hidden !== hideReplace) replace.hidden = hideReplace;
        if (snap && snap.hidden !== hideSnap) snap.hidden = hideSnap;
        const disabled = String(!usable);
        if (place.getAttribute('aria-disabled') !== disabled) place.setAttribute('aria-disabled', disabled);
    }

    function showError(text, retry = true) {
        exitCleanShot();
        closePhotoPreview();
        overlay.hidden = false;
        overlay.removeAttribute('data-presenting');
        loading.hidden = true;
        setPhase('error', text);
        start.hidden = !retry;
        start.disabled = !!owner.run;
        start.textContent = 'Retry';
    }

    function showMonster(monster) {
        const el = get('xr-monster');
        if (!el) return;
        const lang = getLang();
        const name = lang === 'zh' ? (monster.nameZh || monster.nameEn) : (monster.nameEn || monster.nameZh);
        const displayH = SpiritData.arDisplayHeightM(monster);
        const loreH = Number(monster.realityHeightM) || displayH;
        const scaled = loreH > displayH + 0.05;
        if (lang === 'zh') {
            el.textContent = scaled ? `${name} · 室内缩放 ${displayH} m（档案 ${loreH} m）` : `${name} · ${displayH} m`;
        } else if (lang === 'ms') {
            el.textContent = scaled ? `${name} · Skala Dalaman ${displayH} m (Arkib ${loreH} m)` : `${name} · ${displayH} m`;
        } else {
            el.textContent = scaled ? `${name} · Indoor ${displayH} m (Lore ${loreH} m)` : `${name} · ${displayH} m`;
        }
    }

    function releaseAnchor(run) {
        run.revision++;
        try { run.anchor?.delete(); } catch (_) {}
        run.anchor = null;
    }

    function pauseScanner() {
        const scene = get('ar-scene');
        const renderer = scene?.renderer;
        if (!scene?.renderStarted || !renderer || renderer.xr.isPresenting) return;
        renderer.setAnimationLoop(null);
        return () => {
            if (scene.isConnected && scene.renderer === renderer && !SpiritApp.disposed)
                renderer.setAnimationLoop(scene.render);
        };
    }

    function disposeModel(model) {
        const bitmaps = new Set();
        model.traverse(node => {
            const materials = Array.isArray(node.material) ? node.material : [node.material];
            for (const material of materials) {
                if (!material) continue;
                for (const value of Object.values(material)) {
                    if (value?.isTexture && typeof value.image?.close === 'function') bitmaps.add(value.image);
                }
            }
        });
        SpiritViewer.dispose(model);
        for (const bitmap of bitmaps) bitmap.close();
    }

    function disposeBlitResources(run) {
        if (!run.renderer) return;
        const gl = run.renderer.getContext();
        try {
            if (run.blit?.vao && typeof gl.deleteVertexArray === 'function') gl.deleteVertexArray(run.blit.vao);
            if (run.blit?.program) gl.deleteProgram(run.blit.program);
            if (run.blit?.vbo) gl.deleteBuffer(run.blit.vbo);
            if (run.humanFbo) gl.deleteFramebuffer(run.humanFbo);
            if (run.humanFboTex) gl.deleteTexture(run.humanFboTex);
        } catch (_) {}
        run.blit = null;
        run.humanFbo = null;
        run.humanFboTex = null;
    }

    function dispose(run) {
        if (!run || run.disposed) return;
        run.disposed = true;
        exitCleanShot();
        closePhotoPreview();
        clearTimeout(run.startTimeout);
        clearTimeout(run.downloadTimeout);
        run.abort.abort();
        run.download = null;
        releaseAnchor(run);
        disposeBlitResources(run);
        try { run.human?.dispose(); } catch (_) {}
        try { run.depth?.dispose(); } catch (_) {}
        run.human = null;
        run.depth = null;
        run.renderer?.setAnimationLoop(null);
        run.mixer?.stopAllAction();
        if (run.model) {
            run.mixer?.uncacheRoot(run.model);
            disposeModel(run.model);
        }
        run.reticle?.traverse(node => {
            node.geometry?.dispose();
            node.material?.dispose();
        });
        run.renderer?.dispose();
        run.renderer?.forceContextLoss();
        run.canvas?.remove();
        if (!run.leavingPage) run.resumeScanner?.();
        if (active === run) active = null;
        overlay.removeAttribute('data-presenting');
        loading.hidden = true;
    }

    function stopWithError(run, message) {
        if (run !== active || run.error) return;
        run.error = message;
        owner.stop();
        showError(message);
    }

    function sessionError(error) {
        if (error.name === 'NotAllowedError' || error.name === 'SecurityError')
            return 'Spatial AR permission denied. Allow camera access and retry.';
        if (error.name === 'NotSupportedError')
            return 'Spatial AR is not supported on this browser. Return to Card AR.';
        if (error.name === 'InvalidStateError' || error.name === 'NotReadableError')
            return 'Camera is still releasing. Wait 1 second and tap Retry.';
        return 'Spatial AR failed to start. Retry or return.';
    }

    async function download(run) {
        run.downloadTimeout = setTimeout(() => run.abort.abort(), 45000);
        try {
            const response = await fetch(run.monster.modelUrl, {signal: run.abort.signal});
            if (!response.ok) throw Error('HTTP ' + response.status);
            const bytes = await response.arrayBuffer();
            mark('modelBytes');
            return {bytes};
        } catch (_) {
            return {error: true};
        } finally {
            clearTimeout(run.downloadTimeout);
        }
    }

    async function prepareModel(run) {
        loading.hidden = false;
        loading.dataset.loading = '';
        loading.textContent = 'Summoning ' + (run.monster.nameEn || run.monster.nameZh) + '…';
        try {
            const pendingDownload = run.download;
            run.download = null;
            const {bytes, error} = await pendingDownload;
            if (run.disposed) return;
            if (error) throw Error('download');
            const {THREE} = run;
            const base = new URL('.', new URL(run.monster.modelUrl, location.href)).href;
            mark('parseStart');
            const gltf = await new THREE.GLTFLoader().parseAsync(bytes, base);
            if (run.disposed) {
                disposeModel(gltf.scene);
                return;
            }
            mark('modelParsed');
            run.model = gltf.scene;
            run.mixer = new THREE.AnimationMixer(run.model);
            SpiritM20Model.materials(run.model, run.monster);
            run.depth?.applyToModel(run.model);
            SpiritM20Model.play(THREE, run.mixer, gltf, run.monster);
            run.mixer.update(0);
            const bounds = SpiritGeometry.measure(run.model, THREE);
            const displayHeightM = SpiritData.arDisplayHeightM(run.monster);
            const scale = SpiritGeometry.heightScale(displayHeightM, bounds);
            run.displayHeightM = displayHeightM;
            const metric = new THREE.Group(), foot = new THREE.Group();
            metric.scale.setScalar(scale);
            foot.position.y = -bounds.min.y + (run.monster.footOffset || 0) / scale;
            foot.add(run.model);
            metric.add(foot);
            run.placement.add(metric);
            run.metricScale = scale;
            run.nativeHeight = bounds.height;
            mark('modelReady');
            loading.hidden = true;
            delete loading.dataset.loading;
            if (!cleanTimer) say();
        } catch (_) {
            if (run.disposed) return;
            run.modelError = true;
            delete loading.dataset.loading;
            loading.textContent = 'Model failed to load. Check network and retry.';
            start.hidden = false;
            start.textContent = 'Retry';
        }
    }

    function makeRing(THREE) {
        const group = new THREE.Group();
        group.matrixAutoUpdate = false;
        group.visible = false;
        const outerGeo = new THREE.RingGeometry(0.22, 0.30, 40);
        outerGeo.rotateX(-Math.PI / 2);
        const outerMat = new THREE.MeshBasicMaterial({color: 0x0b101d, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: 0.78});
        const outer = new THREE.Mesh(outerGeo, outerMat);
        outer.position.y = 0.003;

        const innerGeo = new THREE.RingGeometry(0.24, 0.285, 40);
        innerGeo.rotateX(-Math.PI / 2);
        const innerMat = new THREE.MeshBasicMaterial({color: 0x59ff92, side: THREE.DoubleSide, toneMapped: false});
        const inner = new THREE.Mesh(innerGeo, innerMat);
        inner.position.y = 0.004;

        group.add(outer, inner);
        group.userData.innerMat = innerMat;
        return group;
    }

    function trackAnchor(run, frame) {
        if (!run.anchor) return true;
        const pose = frame.getPose(run.anchor.anchorSpace, run.reference);
        if (!pose) return false;
        const position = pose.transform.position;
        run.placement.position.set(position.x, position.y, position.z).add(run.anchorOffset);
        return true;
    }

    function placeModel(run, hit, matrix, selectedMatrix, viewerPose, frame) {
        const {THREE, placement} = run;
        run.placed = true;
        const px = selectedMatrix[12];
        const py = selectedMatrix[13];
        const pz = selectedMatrix[14];
        placement.position.set(px, py, pz);
        if (viewerPose?.transform?.position) {
            const vp = viewerPose.transform.position;
            placement.rotation.set(0, Math.atan2(vp.x - px, vp.z - pz), 0);
        }
        placement.visible = true;
        run.reticle.visible = false;
        setPhase('placed', t('placed'));
        const revision = ++run.revision;
        if (hit && typeof hit.createAnchor === 'function' && matrix) {
            const offset = placement.position.clone().sub(new THREE.Vector3(matrix[12], matrix[13], matrix[14]));
            try {
                hit.createAnchor().then(anchor => {
                    if (run.disposed || run.revision !== revision) {
                        try { anchor.delete(); } catch (_) {}
                        return;
                    }
                    run.anchor = anchor;
                    run.anchorOffset = offset;
                }).catch(() => {});
            } catch (_) {}
        } else if (frame && typeof frame.createAnchor === 'function' && typeof XRRigidTransform === 'function') {
            try {
                const pose = new XRRigidTransform({x: px, y: py, z: pz});
                frame.createAnchor(pose, run.reference).then(anchor => {
                    if (run.disposed || run.revision !== revision) {
                        try { anchor.delete(); } catch (_) {}
                        return;
                    }
                    run.anchor = anchor;
                    run.anchorOffset = new THREE.Vector3(0, 0, 0);
                }).catch(() => {});
            } catch (_) {}
        }
    }

    /* Dedicated WebGL2 VAO-safe fullscreen camera blit helper.
     * NEVER calls texParameteri on opaque WebXR camTex and NEVER mutates Three.js's active VAO/FBO!
     */
    function ensureBlitProgram(run, gl) {
        if (run.blit) return run.blit;
        const vsSrc = 'attribute vec2 aPos;varying vec2 vUv;void main(){vUv=aPos*0.5+0.5;gl_Position=vec4(aPos,0.0,1.0);}';
        const fsSrc = 'precision mediump float;uniform sampler2D uTex;uniform vec2 uScale;uniform vec2 uOffset;varying vec2 vUv;void main(){vec2 uv=vec2(vUv.x,1.0-vUv.y)*uScale+uOffset;gl_FragColor=texture2D(uTex,uv);}';
        const compile = (type, src) => {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error('shader');
            return sh;
        };
        const vs = compile(gl.VERTEX_SHADER, vsSrc);
        const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('link');

        const aPos = gl.getAttribLocation(program, 'aPos');
        const hasVao = typeof gl.createVertexArray === 'function';
        const prevVao = hasVao ? gl.getParameter(gl.VERTEX_ARRAY_BINDING) : null;
        const vao = hasVao ? gl.createVertexArray() : null;
        if (vao) gl.bindVertexArray(vao);

        const vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        if (vao) {
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
            gl.bindVertexArray(prevVao);
        }

        run.blit = {
            program,
            vbo,
            vao,
            aPos,
            uTex: gl.getUniformLocation(program, 'uTex'),
            uScale: gl.getUniformLocation(program, 'uScale'),
            uOffset: gl.getUniformLocation(program, 'uOffset'),
        };
        return run.blit;
    }

    function computeCoverUv(camW, camH, viewW, viewH) {
        const viewAspect = viewW / Math.max(1, viewH);
        const camAspect = camW / Math.max(1, camH);
        let sx = 1, sy = 1, ox = 0, oy = 0;
        if (camAspect > viewAspect) {
            sx = viewAspect / camAspect;
            ox = (1 - sx) * 0.5;
        } else {
            sy = camAspect / viewAspect;
            oy = (1 - sy) * 0.5;
        }
        return {sx, sy, ox, oy};
    }

    function blitCamToPixels(run, gl, camTex, camW, camH, outW, outH, fbo, fboTex, pixelsOut) {
        const hasVao = typeof gl.bindVertexArray === 'function';
        const prevVao = hasVao ? gl.getParameter(gl.VERTEX_ARRAY_BINDING) : null;
        const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        const prevVp = gl.getParameter(gl.VIEWPORT);
        const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
        const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE);
        const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
        const prevDepth = gl.isEnabled(gl.DEPTH_TEST);
        const prevBlend = gl.isEnabled(gl.BLEND);
        const prevCull = gl.isEnabled(gl.CULL_FACE);

        try {
            const {sx, sy, ox, oy} = computeCoverUv(camW, camH, outW, outH);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                return false;
            }
            const blit = ensureBlitProgram(run, gl);
            gl.viewport(0, 0, outW, outH);
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.BLEND);
            gl.useProgram(blit.program);

            if (blit.vao) {
                gl.bindVertexArray(blit.vao);
            } else {
                gl.bindBuffer(gl.ARRAY_BUFFER, blit.vbo);
                gl.enableVertexAttribArray(blit.aPos);
                gl.vertexAttribPointer(blit.aPos, 2, gl.FLOAT, false, 0, 0);
            }

            // NEVER call texParameteri on opaque WebXR camTex!
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, camTex);
            gl.uniform1i(blit.uTex, 0);
            gl.uniform2f(blit.uScale, sx, sy);
            gl.uniform2f(blit.uOffset, ox, oy);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, pixelsOut);
            return true;
        } finally {
            if (hasVao) gl.bindVertexArray(prevVao);
            gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
            if (prevVp) gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3]);
            gl.activeTexture(prevActiveTex);
            gl.useProgram(prevProg);
            if (prevScissor) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
            if (prevDepth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
            if (prevBlend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
            if (prevCull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
        }
    }

    function measurePixelLuma(rgba) {
        if (!rgba || rgba.length < 16) return 0;
        let sum = 0, n = 0;
        const step = Math.max(4, Math.floor(rgba.length / 400) * 4);
        for (let i = 0; i < rgba.length; i += step) {
            sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
            n++;
        }
        return n ? Math.round(sum / n) : 0;
    }

    function ensureHumanReadback(run, gl, vpW, vpH) {
        const aspect = vpW / Math.max(1, vpH);
        const targetW = aspect < 1 ? Math.max(96, Math.round(288 * aspect)) : 288;
        const targetH = aspect < 1 ? 288 : Math.max(96, Math.round(288 / aspect));
        if (run.humanCanvas && run.humanW === targetW && run.humanH === targetH && run.humanFbo) return;

        if (run.humanFbo) { try { gl.deleteFramebuffer(run.humanFbo); } catch (_) {} }
        if (run.humanFboTex) { try { gl.deleteTexture(run.humanFboTex); } catch (_) {} }

        run.humanW = targetW;
        run.humanH = targetH;
        run.humanFbo = gl.createFramebuffer();
        run.humanFboTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, run.humanFboTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, targetW, targetH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        run.humanPixels = new Uint8Array(targetW * targetH * 4);
        run.humanCanvas = document.createElement('canvas');
        run.humanCanvas.width = targetW;
        run.humanCanvas.height = targetH;
        run.humanCtx = run.humanCanvas.getContext('2d');
        run.humanImgData = run.humanCtx.createImageData(targetW, targetH);
    }

    function updateLiveHumanOcclusion(run, view, now) {
        if (!run.depth) return;

        // Check if camera-access is available on this browser & MediaPipe is ready
        const hasCam = !!(view?.camera && typeof XRWebGLBinding === 'function');
        metrics.camSize = hasCam ? `${view.camera.width}x${view.camera.height}` : 'null';

        if (!hasCam || !run.human?.ready) {
            // Engine B automatic fallback: Smart Foreground Hand/Person Depth Shield (0% wall/furniture clipping!)
            if (run.depth.active) run.depth.setDepthFallback(true);
            return;
        }
        if (now - (run.lastHumanAt || 0) < HUMAN_UPDATE_INTERVAL_MS) return;
        run.lastHumanAt = now;

        const renderer = run.renderer;
        const gl = renderer.getContext();
        let camTex = null;
        try {
            if (!run.glBinding) run.glBinding = new XRWebGLBinding(run.session, gl);
            camTex = run.glBinding.getCameraImage(view.camera);
        } catch (_) {
            if (run.depth.active) run.depth.setDepthFallback(true);
            return;
        }
        if (!camTex) {
            if (run.depth.active) run.depth.setDepthFallback(true);
            return;
        }

        try {
            const vp = run.depth.uniforms.uSpiritViewport.value;
            ensureHumanReadback(run, gl, vp.z || innerWidth, vp.w || innerHeight);
            const ok = blitCamToPixels(
                run, gl, camTex,
                view.camera.width || run.humanW, view.camera.height || run.humanH,
                run.humanW, run.humanH,
                run.humanFbo, run.humanFboTex, run.humanPixels
            );
            renderer.resetState();
            const luma = ok ? measurePixelLuma(run.humanPixels) : 0;
            metrics.camLuma = luma;

            if (!ok || luma < 2) {
                // Camera texture returned blank/black -> engage Engine B Depth Shield cleanly!
                if (run.depth.active) run.depth.setDepthFallback(true);
                return;
            }

            run.humanImgData.data.set(run.humanPixels);
            run.humanCtx.putImageData(run.humanImgData, 0, 0);
            const res = run.human.processCanvas(run.humanCanvas, now, false);
            if (res) {
                run.depth.updateHumanMask(res.data, res.width, res.height);
                mark('firstHumanOcclusion');
                metrics.humanOcclusionActive = true;
                metrics.humanDelegate = run.human.delegate;
                metrics.humanHands = res.hands;
                metrics.humanCoverage = +(res.coverage * 100).toFixed(1);
            }
        } catch (_) {
            try { renderer.resetState(); } catch (__) {}
            if (run.depth.active) run.depth.setDepthFallback(true);
        }
    }

    function captureCompositeInFrame(run, frame, viewerPose) {
        const view = viewerPose?.views?.[0];
        if (!view || !view.camera || typeof XRWebGLBinding !== 'function') {
            return false;
        }
        const renderer = run.renderer;
        const gl = renderer.getContext();
        const {THREE} = run;
        let camTex = null;
        try {
            if (!run.glBinding) run.glBinding = new XRWebGLBinding(run.session, gl);
            camTex = run.glBinding.getCameraImage(view.camera);
        } catch (_) {
            return false;
        }
        if (!camTex) return false;

        const maxDim = 1280;
        const viewW = Math.max(1, Math.round(innerWidth * Math.min(devicePixelRatio || 1, 1.5)));
        const viewH = Math.max(1, Math.round(innerHeight * Math.min(devicePixelRatio || 1, 1.5)));
        const scale = Math.min(1, maxDim / Math.max(viewW, viewH));
        const outW = Math.max(2, Math.round(viewW * scale));
        const outH = Math.max(2, Math.round(viewH * scale));

        const fbo = gl.createFramebuffer();
        const fboTex = gl.createTexture();
        let rt3d = null;
        const prevVp = run.depth ? run.depth.uniforms.uSpiritViewport.value.clone() : null;
        try {
            gl.bindTexture(gl.TEXTURE_2D, fboTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, outW, outH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

            const camPixels = new Uint8Array(outW * outH * 4);
            const blitOk = blitCamToPixels(
                run, gl, camTex,
                view.camera.width || outW, view.camera.height || outH,
                outW, outH,
                fbo, fboTex, camPixels
            );
            if (!blitOk || measurePixelLuma(camPixels) < 2) return false;

            const outCanvas = document.createElement('canvas');
            outCanvas.width = outW;
            outCanvas.height = outH;
            const ctx = outCanvas.getContext('2d');
            const bgImg = ctx.createImageData(outW, outH);
            bgImg.data.set(camPixels);
            ctx.putImageData(bgImg, 0, 0);

            if (run.human?.ready && run.depth) {
                ensureHumanReadback(run, gl, outW, outH);
                run.humanCtx.drawImage(outCanvas, 0, 0, run.humanW, run.humanH);
                const snapMask = run.human.processCanvas(run.humanCanvas, performance.now(), true);
                if (snapMask) run.depth.updateHumanMask(snapMask.data, snapMask.width, snapMask.height);
            }

            renderer.resetState();
            if (run.depth) run.depth.setViewport(0, 0, outW, outH);
            rt3d = new THREE.WebGLRenderTarget(outW, outH, {format: THREE.RGBAFormat, type: THREE.UnsignedByteType});
            const captureCam = new THREE.PerspectiveCamera();
            captureCam.matrixAutoUpdate = false;
            captureCam.matrixWorld.fromArray(view.transform.matrix);
            captureCam.matrix.copy(captureCam.matrixWorld);
            captureCam.matrixWorldInverse.copy(captureCam.matrixWorld).invert();
            captureCam.projectionMatrix.fromArray(view.projectionMatrix);
            captureCam.projectionMatrixInverse.copy(captureCam.projectionMatrix).invert();

            const prevXR = renderer.xr.enabled;
            const prevTarget = renderer.getRenderTarget();
            const prevClearAlpha = renderer.getClearAlpha();
            renderer.xr.enabled = false;
            renderer.setRenderTarget(rt3d);
            renderer.setClearColor(0x000000, 0);
            renderer.clear(true, true, true);
            renderer.render(run.scene, captureCam);
            const fgPixels = new Uint8Array(outW * outH * 4);
            renderer.readRenderTargetPixels(rt3d, 0, 0, outW, outH, fgPixels);
            renderer.setRenderTarget(prevTarget);
            renderer.setClearAlpha(prevClearAlpha);
            renderer.xr.enabled = prevXR;
            if (run.depth && prevVp) run.depth.setViewport(prevVp.x, prevVp.y, prevVp.z, prevVp.w);
            renderer.resetState();

            const fgCanvas = document.createElement('canvas');
            fgCanvas.width = outW;
            fgCanvas.height = outH;
            const fgCtx = fgCanvas.getContext('2d');
            const fgImg = fgCtx.createImageData(outW, outH);
            const rowBytes = outW * 4;
            for (let y = 0; y < outH; y++) {
                const srcOff = (outH - 1 - y) * rowBytes;
                fgImg.data.set(fgPixels.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
            }
            fgCtx.putImageData(fgImg, 0, 0);
            ctx.drawImage(fgCanvas, 0, 0);

            outCanvas.toBlob(blob => {
                if (!blob || run.disposed) return;
                closePhotoPreview();
                photoUrl = URL.createObjectURL(blob);
                if (photoImage) photoImage.src = photoUrl;
                if (photoSave) {
                    photoSave.href = photoUrl;
                    photoSave.download = 'SEALRIT_XR_' + Date.now() + '.png';
                }
                if (photoPreview) photoPreview.hidden = false;
                say(t('snapDone'));
            }, 'image/png');
            return true;
        } catch (_) {
            try {
                if (run.depth && prevVp) run.depth.setViewport(prevVp.x, prevVp.y, prevVp.z, prevVp.w);
                renderer.xr.enabled = true;
                renderer.setRenderTarget(null);
                renderer.resetState();
            } catch (__) {}
            return false;
        } finally {
            try { gl.deleteFramebuffer(fbo); } catch (_) {}
            try { gl.deleteTexture(fboTex); } catch (_) {}
            try { rt3d?.dispose(); } catch (_) {}
        }
    }

    function frameUpdate(run, time, frame) {
        if (!frame || run.disposed || run.error || run.session.visibilityState === 'hidden') return;
        const viewerPose = frame.getViewerPose(run.reference);
        if (!viewerPose) {
            run.target.reset();
            run.queued = null;
            run.reticle.visible = false;
            run.placement.visible = false;
            run.lastTime = null;
            run.depth?.disable();
            setPhase('tracking-lost', 'Spatial tracking paused — move phone slowly to recover.');
            return;
        }
        mark('firstXRPose');

        const primaryView = viewerPose.views?.[0];
        if (run.depth && primaryView && run.placed) {
            if (!run.glBinding && (run.session.depthUsage === 'gpu-optimized' || primaryView.camera) && typeof XRWebGLBinding === 'function') {
                try { run.glBinding = new XRWebGLBinding(run.session, run.renderer.getContext()); } catch (_) {}
            }
            const depthOk = run.depth.updateFromFrame(frame, primaryView, run.session, run.glBinding);
            if (depthOk) {
                mark('firstDepthFrame');
                metrics.depthActive = true;
                metrics.depthMode = run.depth.mode;
                metrics.depthRes = run.depth.resolution;
            }
            updateLiveHumanOcclusion(run, primaryView, performance.now());
            if (diagBadge) updateDiagBadge(run);
        } else {
            run.depth?.disable();
        }

        if (run.placed) {
            const tracked = trackAnchor(run, frame);
            run.placement.visible = tracked;
            if (tracked) {
                setPhase('placed', t('placed'));
                run.mixer.update(run.lastTime === null ? 0 : Math.min(0.05, (time - run.lastTime) / 1000));
            } else {
                setPhase('tracking-lost', 'Placement lost — step back or tap Reposition.');
            }
        } else {
            const now = performance.now();
            const hit = frame.getHitTestResults(run.source)[0];
            const hitMatrix = hit?.getPose(run.reference)?.transform.matrix;
            let usingFallback = false;

            if (hitMatrix && hitMatrix[5] > 0.65) {
                run.target.update(hitMatrix, now, false);
                run.lastHitAt = now;
            } else if (now - run.searchSince >= FALLBACK_DELAY_MS) {
                const est = estimateFloorMatrix(viewerPose.transform.matrix, run.referenceType);
                if (est) {
                    usingFallback = true;
                    run.target.update(est, now, true);
                }
            }

            const stable = run.target.fresh(now);
            run.reticle.visible = stable;
            if (stable) {
                mark('firstStableGround');
                run.reticle.matrix.fromArray(run.target.matrix);
                run.reticle.matrixWorldNeedsUpdate = true;
                if (run.reticle.userData.innerMat) {
                    run.reticle.userData.innerMat.color.setHex(run.target.isFallback ? 0xf5cf6b : 0x59ff92);
                }
                const label = run.metricScale
                    ? (run.target.isFallback ? t('fallbackReady') : t('groundReady'))
                    : t('loadingWait');
                setPhase('ground', label, !!run.metricScale && !run.queued);
            } else {
                setPhase('search', t('searching'));
            }

            if (run.queued) {
                const queued = run.queued;
                run.queued = null;
                const finalMatrix = (hitMatrix && hitMatrix[5] > 0.65) ? hitMatrix : queued.matrix;
                placeModel(run, usingFallback ? null : hit, hitMatrix, finalMatrix, viewerPose, frame);
            }
        }

        if (run.captureQueued) {
            run.captureQueued = false;
            const ok = captureCompositeInFrame(run, frame, viewerPose);
            if (!ok) enterCleanShot();
        }

        run.lastTime = time;
        run.renderer.render(run.scene, run.camera);
        if (run.placed && run.placement.visible) mark('firstPlacedRender');
    }

    async function activate(run, {session, reference, referenceType, source, ensureCurrent}) {
        mark('sessionReady');
        const THREE = run.THREE = await SpiritViewer.engine();
        ensureCurrent();
        const canvas = run.canvas = document.createElement('canvas');
        canvas.className = 'xr-m18-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        overlay.before(canvas);
        canvas.addEventListener('webglcontextlost', event => {
            event.preventDefault();
            if (!run.disposed) stopWithError(run, '3D context lost. Re-enter Spatial AR or return.');
        }, {signal: run.abort.signal});
        const renderer = run.renderer = new THREE.WebGLRenderer({canvas, alpha: true, antialias: false});
        renderer.useLegacyLights = true;
        renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.25));
        renderer.setSize(innerWidth, innerHeight, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.xr.enabled = true;
        renderer.xr.setReferenceSpaceType(referenceType);
        await renderer.xr.setSession(session);
        ensureCurrent();
        renderer.xr.setReferenceSpace(reference);

        if (window.SpiritXRDepth) {
            run.depth = window.SpiritXRDepth.createDepthController(THREE, renderer);
        }
        if (window.SpiritHumanOcclusion) {
            run.human = window.SpiritHumanOcclusion.createEngine({
                vendorBase: './vendor/mediapipe',
                preferGpu: false, // CPU XNNPACK SIMD avoids WebXR WebGL2 context contention!
                minIntervalMs: HUMAN_UPDATE_INTERVAL_MS,
            });
            void run.human.load();
        }
        metrics.depthUsage = session.depthUsage || 'unsupported';
        metrics.depthDataFormat = session.depthDataFormat || 'none';

        run.session = session;
        run.source = source;
        run.reference = reference;
        run.referenceType = referenceType;
        run.scene = new THREE.Scene();
        run.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, Math.max(1000, SpiritData.arDisplayHeightM(run.monster) * 20));
        window.addEventListener('resize', () => {
            if (renderer.xr.isPresenting) return;
            renderer.setSize(innerWidth, innerHeight, false);
            run.camera.aspect = innerWidth / innerHeight;
            run.camera.updateProjectionMatrix();
        }, {signal: run.abort.signal});

        const lightMul = run.monster.light ?? 1;
        const keyLight = new THREE.DirectionalLight(0xffffff, 1.45 * lightMul);
        keyLight.position.set(2, 5, 3);
        const hemi = new THREE.HemisphereLight(0xf8fbff, 0x3b4860, 0.55 * lightMul);
        run.reticle = makeRing(THREE);
        run.placement = new THREE.Group();
        run.placement.visible = false;
        run.scene.add(new THREE.AmbientLight(0xffffff, 0.72 * lightMul), hemi, keyLight, run.reticle, run.placement);

        reference.addEventListener('reset', () => {
            resetPlacement(run);
            say('Tracking space reset — tap Place again.');
        }, {signal: run.abort.signal});
        session.addEventListener('visibilitychange', () => {
            if (session.visibilityState !== 'visible') {
                run.target.reset();
                run.reticle.visible = false;
                run.queued = null;
                run.lastTime = null;
                run.depth?.disable();
                setPhase('tracking-lost', 'Session paused — aim at floor after resuming.');
            }
        }, {signal: run.abort.signal});
        run.searchSince = performance.now();
        overlay.setAttribute('data-presenting', '');
        setPhase('search', t('searching'));
        renderer.setAnimationLoop((time, frame) => {
            try { frameUpdate(run, time, frame); }
            catch (_) { stopWithError(run, 'Spatial AR frame error. Re-enter or return.'); }
        });
        releaseScannerModel?.();
        releaseScannerModel = null;
        void prepareModel(run);
    }

    function resetPlacement(run) {
        exitCleanShot();
        closePhotoPreview();
        releaseAnchor(run);
        run.queued = null;
        run.placed = false;
        run.target.reset();
        run.depth?.disable();
        run.searchSince = performance.now();
        run.placement.visible = false;
        run.reticle.visible = false;
        setPhase('search', t('searching'));
    }

    function begin(monster, handoff, evict) {
        if (!monster || active || owner.run || returning) return;
        selected = monster;
        overlay.hidden = false;
        showMonster(monster);
        if (supported === false) {
            showError('Spatial AR is unavailable on this device/browser. Return to Card AR.', false);
            return;
        }
        releaseScannerModel = evict;
        if (scanner && !history.state?.spiritM18XR) history.pushState({spiritM18XR: true}, '', location.href);
        const run = active = {monster, abort: new AbortController(), target: new GroundTarget(), starting: true, revision: 0, lastTime: null, captureQueued: false, lastHumanAt: 0};
        for (const key of Object.keys(metrics)) delete metrics[key];
        mark('tap');
        start.hidden = true;
        setPhase('permission', 'Starting Spatial AR — allow camera permission if prompted.');
        try {
            handoff?.();
            run.resumeScanner = pauseScanner();
            mark('request');
            const native = owner.start(overlay, resources => activate(run, resources));
            run.download = download(run);
            run.startTimeout = setTimeout(() => {
                stopWithError(run, 'Spatial AR timed out. Dismiss permission prompt or return.');
                start.hidden = !!owner.run;
            }, 30000);
            native.then(() => {
                run.starting = false;
                clearTimeout(run.startTimeout);
            }).catch(error => {
                const message = run.error || sessionError(error);
                if (!returning && !overlay.hidden && (!active || active === run)) {
                    showError(message, error.name !== 'NotSupportedError');
                }
            });
        } catch (_) {
            dispose(run);
            showError('Camera still releasing. Return and try again.');
        }
    }

    async function returnToCards(fromHistory = false) {
        if (returning) return;
        returning = true;
        exitCleanShot();
        closePhotoPreview();
        const pendingPermission = owner.run && !owner.run.session;
        let timeout;
        const stopped = await Promise.race([
            owner.stop().then(() => true),
            new Promise(resolve => { timeout = setTimeout(() => resolve(false), 2500); })
        ]);
        clearTimeout(timeout);
        dispose(active);
        if (!scanner || pendingPermission || !stopped) {
            location.replace(returnUrl);
            return;
        }
        overlay.hidden = true;
        if (!fromHistory && history.state?.spiritM18XR) history.back();
        returning = false;
    }

    overlay.addEventListener('beforexrselect', event => {
        if (event.target.closest('button, a, #xr-photo-preview')) event.preventDefault();
    });
    overlay.addEventListener('click', event => {
        if (overlay.dataset.cleanShot === '1' && !event.target.closest('button, a')) {
            exitCleanShot();
        }
    });
    place.addEventListener('click', () => {
        const run = active;
        if (!run || run.placed || run.queued) return;
        const now = performance.now();
        if (!run.target.fresh(now)) return say('Locating floor — wait 1 second and tap Place.');
        if (!run.metricScale) return say(run.modelError ? 'Model load failed — tap Retry.' : 'Floor ready, preparing Sealrit…');
        mark('placeTap');
        run.queued = {at: now, matrix: new Float32Array(run.target.matrix)};
        place.setAttribute('aria-disabled', 'true');
    });
    replace.addEventListener('click', () => {
        if (active?.placed) resetPlacement(active);
    });
    snap?.addEventListener('click', () => {
        const run = active;
        if (!run || !run.placed) return;
        run.captureQueued = true;
    });
    photoClose?.addEventListener('click', () => closePhotoPreview());
    start.addEventListener('click', () => {
        if (active?.modelError) {
            const run = active;
            run.modelError = false;
            if (run.model) {
                run.mixer?.stopAllAction();
                run.mixer?.uncacheRoot(run.model);
                disposeModel(run.model);
                run.model = null;
            }
            start.hidden = true;
            run.download = download(run);
            void prepareModel(run);
        } else {
            begin(selected, undefined, releaseScannerModel);
        }
    });
    back.addEventListener('click', event => {
        event.preventDefault();
        void returnToCards();
    });
    window.addEventListener('popstate', () => { if (!overlay.hidden) void returnToCards(true); });
    window.addEventListener('pagehide', event => {
        returning = true;
        if (active) active.leavingPage = !event.persisted;
        void owner.stop();
        dispose(active);
    });
    window.addEventListener('pageshow', event => {
        if (event.persisted && scanner) {
            overlay.hidden = true;
            returning = false;
        }
    });

    Promise.resolve().then(() => xr?.isSessionSupported?.('immersive-ar')).then(value => {
        if (typeof value === 'boolean') supported = value;
    }).catch(() => {});
    window.SpiritXR18 = {begin, metrics, _testBlitHelper: {ensureBlitProgram, blitCamToPixels, measurePixelLuma}};
    if (!scanner) {
        overlay.hidden = false;
        setPhase('idle', 'Loading Sealrit profile…');
        SpiritData.load().then(catalog => {
            selected = catalog.monsters.find(monster => monster.id === params.get('monster'));
            let storage;
            try { storage = localStorage; } catch (_) {}
            if (!selected || !new SpiritData.UnlockStore(storage).has(selected.id)) {
                selected = null;
                return showError('Scan a physical card first, then enter Spatial AR.', false);
            }
            showMonster(selected);
            if (supported === false) return showError('Spatial AR is not supported on this browser.', false);
            start.hidden = false;
            setPhase('idle', 'Tap below when ready to enter Spatial AR.');
        }).catch(() => showError('Unable to load Sealrit data. Return and retry.', false));
    }
})();
