import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createLipSyncFrame, type LipSyncFrame } from '../audio-lipsync';
import {
  createCattyRigController,
  stepCattyRig,
  triggerCattyPoke,
  type CattyAvatarState,
} from './catty-rig-state';

type CattyProceduralModelProps = {
  state: CattyAvatarState;
  sampleLipSync: (deltaSec: number, out: LipSyncFrame) => LipSyncFrame;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
  onPoke?: () => void;
};

function createHeartGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.09);
  shape.bezierCurveTo(0.105, -0.025, 0.135, 0.08, 0.068, 0.115);
  shape.bezierCurveTo(0.026, 0.135, 0, 0.1, 0, 0.065);
  shape.bezierCurveTo(0, 0.1, -0.026, 0.135, -0.068, 0.115);
  shape.bezierCurveTo(-0.135, 0.08, -0.105, -0.025, 0, -0.09);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 18,
  });
  geom.center();
  return geom;
}

export function CattyProceduralModel({
  state,
  sampleLipSync,
  pointerRef,
  reducedMotion,
  onPoke,
}: CattyProceduralModelProps) {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftEarRef = useRef<THREE.Group>(null);
  const rightEarRef = useRef<THREE.Group>(null);
  const leftIrisRef = useRef<THREE.Group>(null);
  const rightIrisRef = useRef<THREE.Group>(null);
  const leftLidRef = useRef<THREE.Group>(null);
  const rightLidRef = useRef<THREE.Group>(null);
  const mouthGroupRef = useRef<THREE.Group>(null);
  const jawRef = useRef<THREE.Group>(null);
  const mouthCavityRef = useRef<THREE.Mesh>(null);
  const tongueRef = useRef<THREE.Mesh>(null);
  const tailBaseRef = useRef<THREE.Group>(null);
  const tailMidRef = useRef<THREE.Group>(null);
  const tailTipRef = useRef<THREE.Group>(null);
  const pendantRef = useRef<THREE.Group>(null);

  const rig = useRef(createCattyRigController());
  const lipFrame = useRef<LipSyncFrame>(createLipSyncFrame());

  const heartGeometry = useMemo(() => createHeartGeometry(), []);
  useEffect(() => () => heartGeometry.dispose(), [heartGeometry]);

  const materials = useMemo(() => {
    const furMain = new THREE.MeshStandardMaterial({
      color: '#f5e2d0',
      roughness: 0.85,
      metalness: 0.0,
    });
    const furSoft = new THREE.MeshStandardMaterial({
      color: '#fcf0e5',
      roughness: 0.88,
      metalness: 0.0,
    });
    const furStripe = new THREE.MeshStandardMaterial({
      color: '#dcc1a8',
      roughness: 0.9,
      metalness: 0.0,
    });
    const innerEar = new THREE.MeshStandardMaterial({
      color: '#f398a4',
      roughness: 0.72,
      metalness: 0.0,
    });
    const cheekBlush = new THREE.MeshStandardMaterial({
      color: '#f7a5b3',
      roughness: 0.92,
      transparent: true,
      opacity: 0.45,
    });
    const nose = new THREE.MeshStandardMaterial({
      color: '#f07c8f',
      roughness: 0.38,
      metalness: 0.02,
    });
    const whisker = new THREE.MeshStandardMaterial({
      color: '#e5d4c5',
      roughness: 0.75,
    });
    const sclera = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.2,
    });
    const iris = new THREE.MeshStandardMaterial({
      color: '#803d0f',
      roughness: 0.14,
    });
    const pupil = new THREE.MeshPhysicalMaterial({
      color: '#110806',
      roughness: 0.05,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
    });
    const gloss = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const lash = new THREE.MeshStandardMaterial({
      color: '#181014',
      roughness: 0.48,
    });
    const mouthInner = new THREE.MeshStandardMaterial({
      color: '#340b15',
      roughness: 0.65,
    });
    const tongue = new THREE.MeshStandardMaterial({
      color: '#f27086',
      roughness: 0.35,
    });
    const tooth = new THREE.MeshStandardMaterial({
      color: '#fffbf7',
      roughness: 0.2,
    });
    const collar = new THREE.MeshStandardMaterial({
      color: '#1b1a22',
      roughness: 0.34,
      metalness: 0.15,
    });
    const silver = new THREE.MeshStandardMaterial({
      color: '#dce4ef',
      roughness: 0.24,
      metalness: 0.45,
      emissive: '#475569',
      emissiveIntensity: 0.22,
    });
    const pawPad = new THREE.MeshStandardMaterial({
      color: '#e7cebc',
      roughness: 0.88,
    });
    return {
      furMain,
      furSoft,
      furStripe,
      innerEar,
      cheekBlush,
      nose,
      whisker,
      sclera,
      iris,
      pupil,
      gloss,
      lash,
      mouthInner,
      tongue,
      tooth,
      collar,
      silver,
      pawPad,
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(materials).forEach((mat) => mat.dispose());
    };
  }, [materials]);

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
      rootRef.current.position.y = -0.02 + pose.bodyY;
    }
    if (bodyRef.current) {
      bodyRef.current.scale.set(pose.breathScaleXZ, pose.breathScaleY, pose.breathScaleXZ);
    }
    if (headRef.current) {
      headRef.current.rotation.set(pose.headRotX, pose.headRotY, pose.headRotZ);
    }
    if (leftEarRef.current) {
      leftEarRef.current.rotation.set(pose.leftEarRotX, 0, 0.32 + pose.leftEarRotZ);
    }
    if (rightEarRef.current) {
      rightEarRef.current.rotation.set(pose.rightEarRotX, 0, -0.32 + pose.rightEarRotZ);
    }

    // Eye gaze shift
    const gx = pose.eyeLookX * 0.032;
    const gy = pose.eyeLookY * 0.022;
    if (leftIrisRef.current) {
      leftIrisRef.current.position.set(gx, gy, 0.09);
    }
    if (rightIrisRef.current) {
      rightIrisRef.current.position.set(gx, gy, 0.09);
    }

    // Smooth curved eyelid cap hidden when eyes are open, sweeping smoothly down on blink/wink
    if (leftLidRef.current) {
      leftLidRef.current.visible = pose.leftBlink > 0.03;
      leftLidRef.current.rotation.x = -Math.PI * 0.55 + pose.leftBlink * Math.PI * 0.58;
    }
    if (rightLidRef.current) {
      rightLidRef.current.visible = pose.rightBlink > 0.03;
      rightLidRef.current.rotation.x = -Math.PI * 0.55 + pose.rightBlink * Math.PI * 0.58;
    }

    // Audio-driven 3D mouth articulation with cute resting kitten smile
    const open = pose.mouthOpen;
    const wide = pose.mouthWide;
    const round = pose.mouthRound;

    if (mouthGroupRef.current) {
      const sx = 1 + wide * 0.25 - round * 0.16;
      mouthGroupRef.current.scale.set(sx, 1, 1);
    }
    if (mouthCavityRef.current) {
      // Gentle cute smile at rest (0.36) opening wide (up to 1.38) while speaking
      const cavityScaleY = 0.36 + open * 1.05;
      const cavityScaleX = 0.92 + open * 0.22 + wide * 0.2 - round * 0.2;
      mouthCavityRef.current.scale.set(cavityScaleX, cavityScaleY, 0.65);
      mouthCavityRef.current.position.y = -0.238 - open * 0.045;
    }
    if (jawRef.current) {
      jawRef.current.position.y = -0.315 - open * 0.075;
      jawRef.current.rotation.x = open * 0.3;
    }
    if (tongueRef.current) {
      tongueRef.current.scale.set(0.86 + wide * 0.1, 0.42 + open * 0.62, 0.72);
      tongueRef.current.position.y = -0.268 - open * 0.042;
    }

    // Articulated curved fluffy tail
    if (tailBaseRef.current) {
      tailBaseRef.current.rotation.y = pose.tailYaw;
      tailBaseRef.current.rotation.z = -0.28 + pose.tailYaw * 0.35;
    }
    if (tailMidRef.current) {
      tailMidRef.current.rotation.z = 0.48 + pose.tailCurl;
      tailMidRef.current.rotation.y = pose.tailYaw * 0.5;
    }
    if (tailTipRef.current) {
      tailTipRef.current.rotation.z = 0.6 + pose.tailCurl * 1.2;
    }

    // Silver heart pendant sway
    if (pendantRef.current) {
      pendantRef.current.rotation.z = pose.pendantSwing;
      pendantRef.current.rotation.x = 0.06 + Math.abs(pose.pendantSwing) * 0.18;
    }
  });

  const handleClick = () => {
    triggerCattyPoke(rig.current);
    onPoke?.();
  };

  return (
    <group ref={rootRef} position={[0, -0.02, 0]} onClick={handleClick}>
      {/* SITTING BODY + PAWS */}
      <group ref={bodyRef} position={[0, -0.46, -0.02]}>
        {/* Torso */}
        <mesh position={[0, 0.02, 0]} scale={[0.98, 1.04, 0.92]} material={materials.furMain} castShadow receiveShadow>
          <sphereGeometry args={[0.48, 32, 24]} />
        </mesh>
        {/* Fluffy chest bib */}
        <mesh position={[0, 0.08, 0.32]} scale={[0.76, 0.8, 0.48]} material={materials.furSoft}>
          <sphereGeometry args={[0.36, 24, 18]} />
        </mesh>

        {/* Front left & right legs + paws */}
        {([-0.21, 0.21] as const).map((x, idx) => (
          <group key={idx} position={[x, -0.18, 0.3]}>
            <mesh position={[0, 0.04, -0.02]} material={materials.furMain} castShadow>
              <capsuleGeometry args={[0.12, 0.25, 12, 18]} />
            </mesh>
            <mesh position={[0, -0.17, 0.08]} scale={[1.05, 0.72, 1.18]} material={materials.furSoft} castShadow>
              <sphereGeometry args={[0.142, 20, 16]} />
            </mesh>
            {/* Cute toe puffs */}
            {([-0.06, 0, 0.06] as const).map((tx, tidx) => (
              <mesh key={tidx} position={[tx, -0.2, 0.195]} scale={[0.8, 0.74, 0.9]} material={materials.pawPad}>
                <sphereGeometry args={[0.04, 12, 10]} />
              </mesh>
            ))}
          </group>
        ))}

        {/* Tucked hind paws */}
        {([-0.44, 0.44] as const).map((x, idx) => (
          <mesh
            key={idx}
            position={[x, -0.31, 0.09]}
            scale={[0.96, 0.74, 1.2]}
            material={materials.furMain}
            castShadow
          >
            <sphereGeometry args={[0.155, 18, 14]} />
          </mesh>
        ))}

        {/* Articulated fluffy tail on right side */}
        <group ref={tailBaseRef} position={[0.42, -0.22, -0.22]}>
          <mesh position={[0.16, 0.08, -0.03]} rotation={[0, 0, -0.68]} material={materials.furMain} castShadow>
            <capsuleGeometry args={[0.135, 0.34, 10, 16]} />
          </mesh>
          <group ref={tailMidRef} position={[0.32, 0.23, -0.04]}>
            <mesh position={[0.06, 0.15, 0.02]} rotation={[0.1, 0, -0.14]} material={materials.furSoft} castShadow>
              <capsuleGeometry args={[0.145, 0.3, 10, 16]} />
            </mesh>
            <group ref={tailTipRef} position={[0.06, 0.32, 0.04]}>
              <mesh position={[-0.06, 0.06, 0.03]} scale={[1.1, 1.0, 1.0]} material={materials.furSoft} castShadow>
                <sphereGeometry args={[0.16, 18, 14]} />
              </mesh>
            </group>
          </group>
        </group>
      </group>

      {/* BLACK LEATHER COLLAR & METALLIC SILVER HEART PENDANT */}
      <group position={[0, -0.06, 0.05]}>
        <mesh rotation={[Math.PI / 2 + 0.16, 0, 0]} material={materials.collar} castShadow>
          <torusGeometry args={[0.365, 0.048, 16, 40]} />
        </mesh>
        <group ref={pendantRef} position={[0, -0.04, 0.4]}>
          <mesh position={[0, 0.025, 0.015]} material={materials.silver}>
            <torusGeometry args={[0.046, 0.012, 12, 24]} />
          </mesh>
          <mesh position={[0, -0.105, 0.025]} geometry={heartGeometry} material={materials.silver} castShadow />
        </group>
      </group>

      {/* HEAD GROUP */}
      <group ref={headRef} position={[0, 0.48, 0.06]}>
        {/* Main cranium */}
        <mesh scale={[1.08, 0.93, 0.95]} material={materials.furMain} castShadow>
          <sphereGeometry args={[0.72, 36, 28]} />
        </mesh>

        {/* Subtle plush cheeks & pink blush (blended smoothly into cranium) */}
        {([-0.37, 0.37] as const).map((x, idx) => (
          <group key={idx}>
            <mesh position={[x, -0.14, 0.38]} scale={[1.06, 0.78, 0.76]} material={materials.furSoft}>
              <sphereGeometry args={[0.25, 22, 16]} />
            </mesh>
            <mesh position={[x * 1.12, -0.12, 0.56]} scale={[1.15, 0.68, 0.25]} material={materials.cheekBlush}>
              <sphereGeometry args={[0.12, 16, 12]} />
            </mesh>
          </group>
        ))}

        {/* Forehead soft tabby markings */}
        <mesh position={[0, 0.41, 0.55]} rotation={[0.45, 0, 0]} scale={[0.42, 1.15, 0.24]} material={materials.furStripe}>
          <sphereGeometry args={[0.08, 14, 12]} />
        </mesh>
        {([-0.15, 0.15] as const).map((x, idx) => (
          <mesh
            key={idx}
            position={[x, 0.38, 0.56]}
            rotation={[0.42, 0, x > 0 ? -0.28 : 0.28]}
            scale={[0.36, 1.0, 0.22]}
            material={materials.furStripe}
          >
            <sphereGeometry args={[0.072, 12, 10]} />
          </mesh>
        ))}

        {/* EARS */}
        <group ref={leftEarRef} position={[-0.47, 0.52, -0.01]} rotation={[0, 0, 0.32]}>
          <mesh position={[0, 0.2, 0]} scale={[0.98, 1.16, 0.58]} material={materials.furMain} castShadow>
            <coneGeometry args={[0.33, 0.6, 24]} />
          </mesh>
          <mesh position={[0.01, 0.17, 0.11]} scale={[0.72, 0.9, 0.3]} material={materials.innerEar}>
            <coneGeometry args={[0.27, 0.5, 20]} />
          </mesh>
          <mesh position={[0.05, 0.02, 0.15]} scale={[1.05, 0.6, 0.45]} material={materials.furSoft}>
            <sphereGeometry args={[0.11, 12, 10]} />
          </mesh>
        </group>

        <group ref={rightEarRef} position={[0.47, 0.52, -0.01]} rotation={[0, 0, -0.32]}>
          <mesh position={[0, 0.2, 0]} scale={[0.98, 1.16, 0.58]} material={materials.furMain} castShadow>
            <coneGeometry args={[0.33, 0.6, 24]} />
          </mesh>
          <mesh position={[-0.01, 0.17, 0.11]} scale={[0.72, 0.9, 0.3]} material={materials.innerEar}>
            <coneGeometry args={[0.27, 0.5, 20]} />
          </mesh>
          <mesh position={[-0.05, 0.02, 0.15]} scale={[1.05, 0.6, 0.45]} material={materials.furSoft}>
            <sphereGeometry args={[0.11, 12, 10]} />
          </mesh>
        </group>

        {/* EXPRESSIVE LARGE EYES WITH HUGGING LASHES & CLEAN BLINK SHELL */}
        {([
          { x: -0.29, irisRef: leftIrisRef, lidRef: leftLidRef, side: -1 },
          { x: 0.29, irisRef: rightIrisRef, lidRef: rightLidRef, side: 1 },
        ] as const).map(({ x, irisRef, lidRef, side }) => (
          <group key={x} position={[x, 0.04, 0.58]} rotation={[0, side * 0.22, 0]}>
            {/* Sclera */}
            <mesh scale={[1.08, 1.05, 0.72]} material={materials.sclera}>
              <sphereGeometry args={[0.2, 24, 18]} />
            </mesh>
            {/* Moving iris + pupil + dual catchlights */}
            <group ref={irisRef} position={[0, 0, 0.09]}>
              <mesh scale={[1.0, 1.04, 0.46]} material={materials.iris}>
                <sphereGeometry args={[0.152, 22, 16]} />
              </mesh>
              <mesh position={[0, 0, 0.042]} scale={[0.96, 1.02, 0.36]} material={materials.pupil}>
                <sphereGeometry args={[0.12, 20, 14]} />
              </mesh>
              <mesh position={[-0.048, 0.052, 0.088]} material={materials.gloss}>
                <sphereGeometry args={[0.034, 12, 10]} />
              </mesh>
              <mesh position={[0.042, -0.04, 0.085]} material={materials.gloss}>
                <sphereGeometry args={[0.016, 10, 8]} />
              </mesh>
            </group>
            {/* Upper eyelash hugging the sclera curve */}
            <mesh position={[0, 0.015, 0.075]} rotation={[0.05, 0, side * -0.14]} material={materials.lash}>
              <torusGeometry args={[0.205, 0.02, 10, 28, Math.PI * 0.88]} />
            </mesh>
            {/* Subtle cute wing tip */}
            <mesh position={[side * 0.215, 0.09, 0.05]} rotation={[0, 0, side * 0.45]} material={materials.lash}>
              <coneGeometry args={[0.022, 0.075, 8]} />
            </mesh>
            {/* Curved eyelid shell (only visible while blinking/winking) */}
            <group ref={lidRef} visible={false}>
              <mesh scale={[1.12, 1.09, 0.78]} material={materials.furMain}>
                <sphereGeometry args={[0.208, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
              </mesh>
            </group>
          </group>
        ))}

        {/* MUZZLE, PINK NOSE & OUTWARD-FANNING HORIZONTAL WHISKERS */}
        <group position={[0, -0.14, 0.65]}>
          <mesh position={[-0.095, -0.015, 0.02]} scale={[1.05, 0.76, 0.72]} material={materials.furSoft}>
            <sphereGeometry args={[0.11, 18, 14]} />
          </mesh>
          <mesh position={[0.095, -0.015, 0.02]} scale={[1.05, 0.76, 0.72]} material={materials.furSoft}>
            <sphereGeometry args={[0.11, 18, 14]} />
          </mesh>
          {/* Cute pink kitten nose */}
          <mesh position={[0, 0.052, 0.092]} rotation={[0.2, 0, Math.PI]} scale={[1.22, 0.82, 0.7]} material={materials.nose}>
            <coneGeometry args={[0.065, 0.08, 16]} />
          </mesh>
          {/* Crisp horizontal whiskers fanning outward on left & right */}
          {([-1, 1] as const).map((side) =>
            ([-0.04, 0, 0.04] as const).map((wy, widx) => (
              <mesh
                key={`${side}-${widx}`}
                position={[side * 0.36, wy - 0.01, -0.06]}
                rotation={[0, side * -0.25, Math.PI / 2 + side * (wy * 3.0)]}
                material={materials.whisker}
              >
                <cylinderGeometry args={[0.0045, 0.002, 0.42, 6]} />
              </mesh>
            ))
          )}
        </group>

        {/* ARTICULATED 3D MOUTH (SMILING AT REST + LIP-SYNC DRIVEN) */}
        <group ref={mouthGroupRef} position={[0, 0, 0.65]}>
          {/* Warm dark inner mouth cavity */}
          <mesh ref={mouthCavityRef} position={[0, -0.238, 0.025]} scale={[0.92, 0.36, 0.65]} material={materials.mouthInner}>
            <sphereGeometry args={[0.108, 20, 14]} />
          </mesh>
          {/* Tiny cute upper kitten fangs */}
          {([-0.056, 0.056] as const).map((fx, idx) => (
            <mesh key={idx} position={[fx, -0.214, 0.082]} rotation={[Math.PI, 0, 0]} material={materials.tooth}>
              <coneGeometry args={[0.014, 0.03, 10]} />
            </mesh>
          ))}
          {/* Animated pink tongue (visible gently in smile & expands on speech) */}
          <mesh
            ref={tongueRef}
            position={[0, -0.268, 0.058]}
            rotation={[0.25, 0, 0]}
            scale={[0.86, 0.42, 0.72]}
            material={materials.tongue}
          >
            <sphereGeometry args={[0.072, 16, 12]} />
          </mesh>
          {/* Articulated lower chin */}
          <group ref={jawRef} position={[0, -0.315, 0.015]}>
            <mesh scale={[1.05, 0.54, 0.72]} material={materials.furSoft}>
              <sphereGeometry args={[0.115, 18, 14]} />
            </mesh>
          </group>
        </group>
      </group>
    </group>
  );
}
