/* M21m WebXR Human-Body + Hand-Only Occlusion Shader Controller (Three.js r158).
 *
 * Strictly ignores furniture, walls, desks, chairs, and floors (ZERO room clipping!).
 * ONLY occludes behind real humans (full body + face + arms + hands) via the fused
 * MediaPipe Human+Hand mask texture, with optional ARCore WebXR depth-sensing gate so
 * people standing FAR BEHIND the monster do not pop in front of it.
 */
(function (root) {
  'use strict';

  const FORMAT_RG8 = 0;
  const FORMAT_LA8 = 1;
  const FORMAT_R32F = 2;

  const VERT_DECL = `
varying float vSpiritDepthZ;
`;

  const VERT_CALC = `
vSpiritDepthZ = -mvPosition.z;
`;

  const FRAG_DECL = `
uniform float uSpiritHumanEnabled;
uniform sampler2D uSpiritHumanTex;
uniform float uSpiritDepthEnabled;
uniform sampler2D uSpiritDepthTex;
uniform mat4 uSpiritNormDepthFromView;
uniform float uSpiritRawToMeters;
uniform vec4 uSpiritViewport;
uniform int uSpiritDepthFormat;
varying float vSpiritDepthZ;

float spiritDecodeRawDepth(vec4 texel) {
  if (uSpiritDepthFormat == 2) {
    return texel.r * uSpiritRawToMeters;
  }
  float lo = texel.r;
  float hi = (uSpiritDepthFormat == 1) ? texel.a : texel.g;
  return (lo * 255.0 + hi * 65280.0) * uSpiritRawToMeters;
}
`;

  const FRAG_APPLY = `
if (uSpiritHumanEnabled > 0.5 && vSpiritDepthZ > 0.05) {
  vec2 spiritNormView = vec2(
    (gl_FragCoord.x - uSpiritViewport.x) / max(uSpiritViewport.z, 1.0),
    1.0 - (gl_FragCoord.y - uSpiritViewport.y) / max(uSpiritViewport.w, 1.0)
  );
  float humanMask = texture2D(uSpiritHumanTex, spiritNormView).r;

  if (humanMask > 0.02) {
    float occlude = humanMask;

    // Optional depth gate ONLY inside the human+hand mask:
    // If ARCore depth confirms a person is genuinely standing FAR BEHIND the monster (> +0.35m),
    // keep the monster in front of that background bystander.
    if (uSpiritDepthEnabled > 0.5) {
      vec4 spiritDepthPos = uSpiritNormDepthFromView * vec4(spiritNormView, 0.0, 1.0);
      vec2 spiritDepthUv = spiritDepthPos.xy / max(abs(spiritDepthPos.w), 1e-5);
      if (spiritDepthUv.x >= 0.0 && spiritDepthUv.x <= 1.0 && spiritDepthUv.y >= 0.0 && spiritDepthUv.y <= 1.0) {
        float realDepth = spiritDecodeRawDepth(texture2D(uSpiritDepthTex, spiritDepthUv));
        if (realDepth > 0.10 && realDepth < 12.0) {
          float inFront = 1.0 - smoothstep(vSpiritDepthZ + 0.15, vSpiritDepthZ + 0.50, realDepth);
          occlude *= inFront;
        }
      }
    }

    float vis = 1.0 - occlude;
    if (vis < 0.04) discard;
    gl_FragColor.rgb *= vis;
    gl_FragColor.a *= vis;
  }
}
`;

  function createDepthController(THREE, renderer) {
    const gl = renderer?.getContext?.() || null;
    const isWebGL2 = !!(renderer?.capabilities?.isWebGL2 || (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext));

    const dummyData = new Uint8Array([0, 0, 0, 0]);
    const dummyTex = new THREE.DataTexture(dummyData, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    dummyTex.minFilter = THREE.NearestFilter;
    dummyTex.magFilter = THREE.NearestFilter;
    dummyTex.flipY = false;
    dummyTex.needsUpdate = true;

    const uniforms = {
      uSpiritHumanEnabled: { value: 0.0 },
      uSpiritHumanTex: { value: dummyTex },
      uSpiritDepthEnabled: { value: 0.0 },
      uSpiritDepthTex: { value: dummyTex },
      uSpiritNormDepthFromView: { value: new THREE.Matrix4() },
      uSpiritRawToMeters: { value: 0.001 },
      uSpiritViewport: { value: new THREE.Vector4(0, 0, 1, 1) },
      uSpiritDepthFormat: { value: FORMAT_RG8 },
    };

    let humanTex = null;
    let humanW = 0;
    let humanH = 0;
    let cpuTex = null;
    let cpuW = 0;
    let cpuH = 0;
    let cpuFmt = -1;
    let gpuWrapperTex = null;
    let active = false;
    let humanActive = false;
    let mode = 'none';
    let lastWidth = 0;
    let lastHeight = 0;

    function patchMaterial(material) {
      if (!material || material.userData.__spiritDepthPatched) return;
      material.userData.__spiritDepthPatched = true;
      const prevCompile = material.onBeforeCompile;
      material.customProgramCacheKey = () => 'spirit-xr-human-occ-m21m-v1';
      material.onBeforeCompile = (shader, r) => {
        if (typeof prevCompile === 'function') prevCompile.call(material, shader, r);
        Object.assign(shader.uniforms, uniforms);
        if (!shader.vertexShader.includes('vSpiritDepthZ')) {
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\n' + VERT_DECL)
            .replace('#include <project_vertex>', '#include <project_vertex>\n' + VERT_CALC);
        }
        if (!shader.fragmentShader.includes('uSpiritHumanEnabled')) {
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\n' + FRAG_DECL)
            .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + FRAG_APPLY);
        }
      };
      material.needsUpdate = true;
    }

    function applyToModel(object3D) {
      if (!object3D) return;
      const seen = new Set();
      object3D.traverse(node => {
        if (!node.isMesh || !node.material) return;
        const list = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of list) {
          if (mat && !seen.has(mat)) {
            seen.add(mat);
            patchMaterial(mat);
          }
        }
      });
    }

    function updateHumanMask(maskBytes, width, height) {
      if (!maskBytes || !(width > 0 && height > 0) || maskBytes.length !== width * height) {
        uniforms.uSpiritHumanEnabled.value = 0.0;
        return false;
      }
      if (!humanTex || humanW !== width || humanH !== height) {
        if (humanTex) humanTex.dispose();
        const fmt = isWebGL2 ? THREE.RedFormat : THREE.LuminanceFormat;
        humanTex = new THREE.DataTexture(new Uint8Array(width * height), width, height, fmt, THREE.UnsignedByteType);
        humanTex.minFilter = THREE.LinearFilter;
        humanTex.magFilter = THREE.LinearFilter;
        humanTex.wrapS = THREE.ClampToEdgeWrapping;
        humanTex.wrapT = THREE.ClampToEdgeWrapping;
        humanTex.generateMipmaps = false;
        humanTex.flipY = false;
        humanTex.unpackAlignment = 1;
        humanW = width;
        humanH = height;
      }
      humanTex.image.data.set(maskBytes);
      humanTex.needsUpdate = true;
      uniforms.uSpiritHumanTex.value = humanTex;
      uniforms.uSpiritHumanEnabled.value = 1.0;
      humanActive = true;
      return true;
    }

    function disableHuman() {
      uniforms.uSpiritHumanEnabled.value = 0.0;
    }

    function ensureCpuTexture(width, height, isFloat) {
      const fmtCode = isFloat ? FORMAT_R32F : (isWebGL2 ? FORMAT_RG8 : FORMAT_LA8);
      if (cpuTex && cpuW === width && cpuH === height && cpuFmt === fmtCode) return cpuTex;
      if (cpuTex) cpuTex.dispose();

      const texFormat = isFloat
        ? THREE.RedFormat
        : (isWebGL2 ? THREE.RGFormat : THREE.LuminanceAlphaFormat);
      const texType = isFloat ? THREE.FloatType : THREE.UnsignedByteType;
      const buf = isFloat ? new Float32Array(width * height) : new Uint8Array(width * height * 2);

      cpuTex = new THREE.DataTexture(buf, width, height, texFormat, texType);
      cpuTex.minFilter = THREE.NearestFilter;
      cpuTex.magFilter = THREE.NearestFilter;
      cpuTex.wrapS = THREE.ClampToEdgeWrapping;
      cpuTex.wrapT = THREE.ClampToEdgeWrapping;
      cpuTex.generateMipmaps = false;
      cpuTex.flipY = false;
      cpuTex.unpackAlignment = 1;
      cpuW = width;
      cpuH = height;
      cpuFmt = fmtCode;
      return cpuTex;
    }

    function updateCpuDepth(depthInfo, dataFormat) {
      const w = depthInfo.width;
      const h = depthInfo.height;
      if (!(w > 0 && h > 0) || !depthInfo.data) return false;

      const isFloat = dataFormat === 'float32';
      const tex = ensureCpuTexture(w, h, isFloat);
      if (isFloat) {
        const src = new Float32Array(depthInfo.data);
        if (src.length !== w * h) return false;
        tex.image.data.set(src);
      } else {
        const src = new Uint8Array(depthInfo.data);
        if (src.length !== w * h * 2) return false;
        tex.image.data.set(src);
      }
      tex.needsUpdate = true;

      uniforms.uSpiritDepthTex.value = tex;
      uniforms.uSpiritDepthFormat.value = cpuFmt;
      uniforms.uSpiritRawToMeters.value = Number(depthInfo.rawValueToMeters) || 0.001;
      if (depthInfo.normDepthBufferFromNormView?.matrix) {
        uniforms.uSpiritNormDepthFromView.value.fromArray(depthInfo.normDepthBufferFromNormView.matrix);
      } else {
        uniforms.uSpiritNormDepthFromView.value.identity();
      }
      uniforms.uSpiritDepthEnabled.value = 1.0;
      active = true;
      mode = 'cpu';
      lastWidth = w;
      lastHeight = h;
      return true;
    }

    function updateGpuDepth(depthInfo, dataFormat) {
      const w = depthInfo.width;
      const h = depthInfo.height;
      if (!(w > 0 && h > 0) || !depthInfo.texture || !renderer?.properties) return false;

      if (!gpuWrapperTex) {
        gpuWrapperTex = new THREE.Texture();
        gpuWrapperTex.minFilter = THREE.NearestFilter;
        gpuWrapperTex.magFilter = THREE.NearestFilter;
        gpuWrapperTex.wrapS = THREE.ClampToEdgeWrapping;
        gpuWrapperTex.wrapT = THREE.ClampToEdgeWrapping;
        gpuWrapperTex.generateMipmaps = false;
        gpuWrapperTex.flipY = false;
      }
      const props = renderer.properties.get(gpuWrapperTex);
      props.__webglTexture = depthInfo.texture;
      props.__webglInit = true;

      uniforms.uSpiritDepthTex.value = gpuWrapperTex;
      uniforms.uSpiritDepthFormat.value = dataFormat === 'float32' ? FORMAT_R32F : FORMAT_LA8;
      uniforms.uSpiritRawToMeters.value = Number(depthInfo.rawValueToMeters) || 0.001;
      if (depthInfo.normDepthBufferFromNormView?.matrix) {
        uniforms.uSpiritNormDepthFromView.value.fromArray(depthInfo.normDepthBufferFromNormView.matrix);
      } else {
        uniforms.uSpiritNormDepthFromView.value.identity();
      }
      uniforms.uSpiritDepthEnabled.value = 1.0;
      active = true;
      mode = 'gpu';
      lastWidth = w;
      lastHeight = h;
      return true;
    }

    function setViewport(x, y, width, height) {
      uniforms.uSpiritViewport.value.set(x, y, Math.max(1, width), Math.max(1, height));
    }

    function updateFromFrame(frame, view, session, glBinding) {
      if (!frame || !view || !session) {
        uniforms.uSpiritDepthEnabled.value = 0.0;
        return false;
      }
      const baseLayer = session.renderState?.baseLayer;
      if (baseLayer && typeof baseLayer.getViewport === 'function') {
        const vp = baseLayer.getViewport(view);
        if (vp) setViewport(vp.x, vp.y, vp.width, vp.height);
      } else if (gl) {
        setViewport(0, 0, gl.drawingBufferWidth || 1, gl.drawingBufferHeight || 1);
      }

      const usage = session.depthUsage;
      const dataFormat = session.depthDataFormat || 'luminance-alpha';
      let ok = false;
      try {
        if (usage === 'gpu-optimized' && glBinding && typeof glBinding.getDepthInformation === 'function') {
          const info = glBinding.getDepthInformation(view);
          if (info) ok = updateGpuDepth(info, dataFormat);
        } else if (typeof frame.getDepthInformation === 'function') {
          const info = frame.getDepthInformation(view);
          if (info) ok = updateCpuDepth(info, dataFormat);
        }
      } catch (_) {
        ok = false;
      }
      if (!ok) uniforms.uSpiritDepthEnabled.value = 0.0;
      return ok;
    }

    function disable() {
      uniforms.uSpiritHumanEnabled.value = 0.0;
      uniforms.uSpiritDepthEnabled.value = 0.0;
    }

    function dispose() {
      disable();
      if (humanTex) { humanTex.dispose(); humanTex = null; }
      if (cpuTex) { cpuTex.dispose(); cpuTex = null; }
      if (gpuWrapperTex) { gpuWrapperTex.dispose(); gpuWrapperTex = null; }
      dummyTex.dispose();
    }

    return {
      uniforms,
      applyToModel,
      updateHumanMask,
      disableHuman,
      updateCpuDepth,
      updateGpuDepth,
      updateFromFrame,
      setViewport,
      disable,
      dispose,
      get active() { return active; },
      get humanActive() { return humanActive; },
      get mode() { return mode; },
      get resolution() { return [lastWidth, lastHeight]; },
    };
  }

  root.SpiritXRDepth = {
    createDepthController,
    FORMAT_RG8,
    FORMAT_LA8,
    FORMAT_R32F,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpiritXRDepth;
})(typeof window === 'undefined' ? globalThis : window);
