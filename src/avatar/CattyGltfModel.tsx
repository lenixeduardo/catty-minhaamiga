import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { createLipSyncFrame, type LipSyncFrame } from '../audio-lipsync';
import {
  createCattyRigController,
  stepCattyRig,
  triggerCattyPoke,
  type CattyAvatarState,
} from './catty-rig-state';

type CattyGltfModelProps = {
  url: string;
  state: CattyAvatarState;
  sampleLipSync: (deltaSec: number, out: LipSyncFrame) => LipSyncFrame;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
  onPoke?: () => void;
};

type MorphTargetBinding = {
  mesh: THREE.Mesh;
  jawOpen?: number;
  visemeAa?: number;
  visemeO?: number;
  visemeE?: number;
  mouthSmileLeft?: number;
  mouthSmileRight?: number;
  mouthFunnel?: number;
  blinkLeft?: number;
  blinkRight?: number;
};

const MORPH_ALIASES = {
  jawOpen: ['jawOpen', 'JawOpen', 'mouthOpen', 'MouthOpen', 'viseme_aa', 'A'],
  visemeAa: ['viseme_aa', 'Vrc.v_aa', 'A', 'aa'],
  visemeO: ['viseme_O', 'viseme_oh', 'Vrc.v_oh', 'O', 'mouthFunnel'],
  visemeE: ['viseme_E', 'viseme_ih', 'Vrc.v_ih', 'E', 'I'],
  mouthSmileLeft: ['mouthSmileLeft', 'mouthSmile_L', 'smileLeft'],
  mouthSmileRight: ['mouthSmileRight', 'mouthSmile_R', 'smileRight'],
  mouthFunnel: ['mouthFunnel', 'mouthPucker'],
  blinkLeft: ['eyeBlinkLeft', 'eyeBlink_L', 'blinkLeft', 'Blink_L', 'blink'],
  blinkRight: ['eyeBlinkRight', 'eyeBlink_R', 'blinkRight', 'Blink_R', 'blink'],
} as const;

function findMorphIndex(dict: Record<string, number>, names: readonly string[]): number | undefined {
  for (const name of names) {
    if (typeof dict[name] === 'number') return dict[name];
  }
  const lowerEntries = Object.entries(dict).map(([k, v]) => [k.toLowerCase(), v] as const);
  for (const name of names) {
    const target = name.toLowerCase();
    const match = lowerEntries.find(([k]) => k === target || k.endsWith(`_${target}`));
    if (match) return match[1];
  }
  return undefined;
}

export function CattyGltfModel({
  url,
  state,
  sampleLipSync,
  pointerRef,
  reducedMotion,
  onPoke,
}: CattyGltfModelProps) {
  const gltf = useGLTF(url);
  const rootRef = useRef<THREE.Group>(null);
  const rig = useRef(createCattyRigController());
  const lipFrame = useRef<LipSyncFrame>(createLipSyncFrame());

  const clone = useMemo(() => SkeletonUtils.clone(gltf.scene), [gltf.scene]);

  const bindings = useMemo((): {
    morphs: MorphTargetBinding[];
    headBone: THREE.Object3D | null;
    jawBone: THREE.Object3D | null;
    tailBone: THREE.Object3D | null;
  } => {
    const morphs: MorphTargetBinding[] = [];
    let headBone: THREE.Object3D | null = null;
    let jawBone: THREE.Object3D | null = null;
    let tailBone: THREE.Object3D | null = null;

    clone.traverse((node) => {
      const lower = node.name.toLowerCase();
      if (!headBone && /(^|[_:])(head|neck)($|[_:])/.test(lower)) headBone = node;
      if (!jawBone && /(^|[_:])jaw($|[_:])/.test(lower)) jawBone = node;
      if (!tailBone && /tail/.test(lower)) tailBone = node;

      if ((node as THREE.Mesh).isMesh) {
        const mesh = node as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
          const dict = mesh.morphTargetDictionary;
          const binding: MorphTargetBinding = {
            mesh,
            jawOpen: findMorphIndex(dict, MORPH_ALIASES.jawOpen),
            visemeAa: findMorphIndex(dict, MORPH_ALIASES.visemeAa),
            visemeO: findMorphIndex(dict, MORPH_ALIASES.visemeO),
            visemeE: findMorphIndex(dict, MORPH_ALIASES.visemeE),
            mouthSmileLeft: findMorphIndex(dict, MORPH_ALIASES.mouthSmileLeft),
            mouthSmileRight: findMorphIndex(dict, MORPH_ALIASES.mouthSmileRight),
            mouthFunnel: findMorphIndex(dict, MORPH_ALIASES.mouthFunnel),
            blinkLeft: findMorphIndex(dict, MORPH_ALIASES.blinkLeft),
            blinkRight: findMorphIndex(dict, MORPH_ALIASES.blinkRight),
          };
          if (Object.values(binding).some((v, idx) => idx > 0 && v !== undefined)) {
            morphs.push(binding);
          }
        }
      }
    });

    // Normalize scale & center model cleanly in frame
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const scale = 1.9 / maxDim;
    clone.scale.setScalar(scale);
    clone.position.set(-center.x * scale, -center.y * scale - 0.1, -center.z * scale);

    return { morphs, headBone, jawBone, tailBone };
  }, [clone]);

  useEffect(() => {
    return () => {
      clone.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) {
          const mesh = node as THREE.Mesh;
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material?.dispose();
        }
      });
    };
  }, [clone]);

  useFrame((_, delta) => {
    const lip = sampleLipSync(delta, lipFrame.current);
    const pose = stepCattyRig(rig.current, {
      deltaSec: delta,
      state,
      lipSync: lip,
      pointerX: pointerRef.current.x,
      pointerY: pointerRef.current.y,
      reducedMotion,
    });

    if (rootRef.current) {
      rootRef.current.position.y = pose.bodyY;
      rootRef.current.scale.set(pose.breathScaleXZ, pose.breathScaleY, pose.breathScaleXZ);
      if (!bindings.headBone) {
        rootRef.current.rotation.set(pose.headRotX * 0.6, pose.headRotY * 0.7, pose.headRotZ * 0.6);
      }
    }
    if (bindings.headBone) {
      bindings.headBone.rotation.set(pose.headRotX, pose.headRotY, pose.headRotZ);
    }
    if (bindings.jawBone) {
      bindings.jawBone.rotation.x = pose.mouthOpen * 0.42;
    }
    if (bindings.tailBone) {
      bindings.tailBone.rotation.y = pose.tailYaw;
    }

    for (const b of bindings.morphs) {
      const inf = b.mesh.morphTargetInfluences;
      if (!inf) continue;
      if (b.jawOpen !== undefined) inf[b.jawOpen] = pose.mouthOpen;
      if (b.visemeAa !== undefined) inf[b.visemeAa] = pose.mouthOpen * (1 - pose.mouthRound * 0.35);
      if (b.visemeO !== undefined) inf[b.visemeO] = pose.mouthRound;
      if (b.visemeE !== undefined) inf[b.visemeE] = pose.mouthWide;
      if (b.mouthFunnel !== undefined) inf[b.mouthFunnel] = pose.mouthRound * 0.75;
      if (b.mouthSmileLeft !== undefined) inf[b.mouthSmileLeft] = 0.2 + pose.mouthWide * 0.45;
      if (b.mouthSmileRight !== undefined) inf[b.mouthSmileRight] = 0.2 + pose.mouthWide * 0.45;
      if (b.blinkLeft !== undefined) inf[b.blinkLeft] = pose.leftBlink;
      if (b.blinkRight !== undefined) inf[b.blinkRight] = pose.rightBlink;
    }
  });

  return (
    <group
      ref={rootRef}
      onClick={() => {
        triggerCattyPoke(rig.current);
        onPoke?.();
      }}
    >
      <primitive object={clone} />
    </group>
  );
}
