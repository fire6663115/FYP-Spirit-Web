/* Common animation selection and material multipliers for M20 players and Studio. */
(() => {
    'use strict';
    function play(THREE, mixer, gltf, profile) {
        mixer.stopAllAction();
        const clip = gltf.animations.find(clip => clip.name === profile.idle);
        if (!clip) return null;
        const action = mixer.clipAction(clip).reset();
        action.setLoop(profile.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
        action.clampWhenFinished = profile.loop === false;
        action.setEffectiveTimeScale(profile.speed ?? 1).play();
        mixer.update(0);
        return action;
    }
    const original = new WeakMap();
    function materials(object, profile) {
        const all = new Set();
        object.traverse(node => {
            if (node.material) (Array.isArray(node.material) ? node.material : [node.material]).forEach(m => all.add(m));
        });
        for (const material of all) {
            if (!original.has(material)) original.set(material, {
                normal: material.normalScale?.clone(), roughness: material.roughness,
                metalness: material.metalness, emissive: material.emissiveIntensity
            });
            const base = original.get(material);
            if (base.normal) material.normalScale.copy(base.normal).multiplyScalar(profile.normal ?? 1);
            if (base.roughness !== undefined) material.roughness = Math.min(1, base.roughness * (profile.roughness ?? 1));
            if (base.metalness !== undefined) material.metalness = Math.min(1, base.metalness * (profile.metalness ?? 1));
            if (base.emissive !== undefined) material.emissiveIntensity = base.emissive * (profile.emissive ?? 1);
        }
    }
    window.SpiritM20Model = {play, materials};
})();
