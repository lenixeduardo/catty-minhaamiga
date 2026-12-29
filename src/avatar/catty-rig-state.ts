import type { LipSyncFrame } from '../audio-lipsync';

export type CattyAvatarState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';

export type CattyPose = {
  bodyY: number;
  breathScaleY: number;
  breathScaleXZ: number;
  headRotX: number;
  headRotY: number;
  headRotZ: number;
  leftEarRotZ: number;
  rightEarRotZ: number;
  leftEarRotX: number;
  rightEarRotX: number;
  leftBlink: number;
  rightBlink: number;
  eyeLookX: number;
  eyeLookY: number;
  mouthOpen: number;
  mouthWide: number;
  mouthRound: number;
  tailYaw: number;
  tailCurl: number;
  pendantSwing: number;
};

export type CattyRigController = {
  elapsed: number;
  nextBlinkAt: number;
  blinkTimer: number;
  doubleBlink: boolean;
  pokeTimer: number;
  smoothHeadX: number;
  smoothHeadY: number;
  smoothHeadZ: number;
  smoothLookX: number;
  smoothLookY: number;
  pose: CattyPose;
};

export function createCattyRigController(): CattyRigController {
  return {
    elapsed: 0,
    nextBlinkAt: 2.6,
    blinkTimer: 0,
    doubleBlink: false,
    pokeTimer: 0,
    smoothHeadX: 0,
    smoothHeadY: 0,
    smoothHeadZ: 0,
    smoothLookX: 0,
    smoothLookY: 0,
    pose: {
      bodyY: 0,
      breathScaleY: 1,
      breathScaleXZ: 1,
      headRotX: 0,
      headRotY: 0,
      headRotZ: 0,
      leftEarRotZ: 0,
      rightEarRotZ: 0,
      leftEarRotX: 0,
      rightEarRotX: 0,
      leftBlink: 0,
      rightBlink: 0,
      eyeLookX: 0,
      eyeLookY: 0,
      mouthOpen: 0,
      mouthWide: 0,
      mouthRound: 0,
      tailYaw: 0,
      tailCurl: 0,
      pendantSwing: 0,
    },
  };
}

export function triggerCattyPoke(controller: CattyRigController): void {
  controller.pokeTimer = 0.65;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function stepCattyRig(
  controller: CattyRigController,
  params: {
    deltaSec: number;
    state: CattyAvatarState;
    lipSync: LipSyncFrame;
    pointerX: number; // -1..1
    pointerY: number; // -1..1
    reducedMotion?: boolean;
  }
): CattyPose {
  const dt = clamp(params.deltaSec, 0.001, 0.05);
  controller.elapsed += dt;
  const t = controller.elapsed;
  const reduced = Boolean(params.reducedMotion);
  const motionScale = reduced ? 0.25 : 1;

  // Natural blinking schedule (every ~2.8–5.2s)
  if (controller.pokeTimer > 0) {
    controller.pokeTimer = Math.max(0, controller.pokeTimer - dt);
  }
  if (controller.blinkTimer > 0) {
    controller.blinkTimer = Math.max(0, controller.blinkTimer - dt);
  } else if (t >= controller.nextBlinkAt) {
    controller.blinkTimer = 0.16;
    const pseudo = Math.abs(Math.sin(t * 12.9898) * 43758.5453) % 1;
    controller.doubleBlink = pseudo > 0.78;
    controller.nextBlinkAt = t + (controller.doubleBlink ? 0.28 : 2.8 + pseudo * 2.4);
  }

  let baseBlink = 0;
  if (controller.blinkTimer > 0) {
    const phase = 1 - controller.blinkTimer / 0.16; // 0..1
    baseBlink = Math.sin(phase * Math.PI);
  }

  // Playful wink & ear perk on tap/poke
  const pokeProgress = controller.pokeTimer > 0 ? Math.sin((controller.pokeTimer / 0.65) * Math.PI) : 0;

  const lipOpen = clamp(params.lipSync.mouthOpen, 0, 1);
  const lipWide = clamp(params.lipSync.mouthWide, 0, 1);
  const lipRound = clamp(params.lipSync.mouthRound, 0, 1);
  const isSpeaking = params.state === 'speaking' || params.lipSync.speaking;

  // Breathing cadence varies gently by state
  const breathRate = isSpeaking ? 2.4 : params.state === 'listening' ? 1.85 : 1.5;
  const breathWave = Math.sin(t * breathRate);
  const breathScaleY = 1 + breathWave * 0.018 * motionScale;
  const breathScaleXZ = 1 - breathWave * 0.009 * motionScale;
  const bodyY = (breathWave * 0.015 + pokeProgress * 0.045) * motionScale;

  // Target head pose by state + subtle cursor follow + prosodic speech accents
  const px = clamp(params.pointerX, -1, 1);
  const py = clamp(params.pointerY, -1, 1);
  let targetHeadX = -py * 0.14 * motionScale;
  let targetHeadY = px * 0.22 * motionScale;
  let targetHeadZ = -px * 0.05 * motionScale;

  if (params.state === 'listening') {
    targetHeadZ += (0.11 + Math.sin(t * 1.4) * 0.03) * motionScale;
    targetHeadX -= 0.04 * motionScale;
  } else if (params.state === 'thinking' || params.state === 'connecting') {
    targetHeadX -= 0.11 * motionScale;
    targetHeadY += Math.sin(t * 1.2) * 0.16 * motionScale;
    targetHeadZ += Math.cos(t * 0.9) * 0.07 * motionScale;
  } else if (isSpeaking) {
    // Micro prosodic nods synchronized with vocal energy
    targetHeadX += (Math.sin(t * 5.2) * 0.035 + lipOpen * 0.075) * motionScale;
    targetHeadY += Math.sin(t * 2.1) * 0.08 * motionScale;
    targetHeadZ += Math.sin(t * 2.8) * 0.05 * motionScale;
  } else {
    targetHeadY += Math.sin(t * 0.7) * 0.06 * motionScale;
    targetHeadZ += Math.sin(t * 0.5) * 0.025 * motionScale;
  }

  targetHeadZ += pokeProgress * 0.14 * motionScale;

  controller.smoothHeadX = damp(controller.smoothHeadX, targetHeadX, 7, dt);
  controller.smoothHeadY = damp(controller.smoothHeadY, targetHeadY, 7, dt);
  controller.smoothHeadZ = damp(controller.smoothHeadZ, targetHeadZ, 7, dt);

  const targetLookX =
    params.state === 'thinking'
      ? Math.sin(t * 1.3) * 0.35
      : px * 0.45;
  const targetLookY =
    params.state === 'thinking'
      ? 0.35
      : py * 0.3;
  controller.smoothLookX = damp(controller.smoothLookX, targetLookX, 9, dt);
  controller.smoothLookY = damp(controller.smoothLookY, targetLookY, 9, dt);

  // Expressive ear twitches
  const earTwitch = Math.pow(Math.max(0, Math.sin(t * 0.85)), 18) * 0.16 * motionScale;
  const listenPerk = params.state === 'listening' ? 0.09 * motionScale : 0;
  const speakEar = isSpeaking ? lipOpen * 0.07 * motionScale : 0;

  const leftEarRotZ = earTwitch + pokeProgress * 0.22 * motionScale + speakEar;
  const rightEarRotZ = -earTwitch * 0.6 - pokeProgress * 0.15 * motionScale - speakEar;
  const leftEarRotX = listenPerk + pokeProgress * 0.1 * motionScale;
  const rightEarRotX = listenPerk + pokeProgress * 0.1 * motionScale;

  // Tail wave
  const tailSpeed = isSpeaking ? 3.8 : params.state === 'listening' ? 2.6 : 1.7;
  const tailAmp = isSpeaking ? 0.26 : params.state === 'listening' ? 0.18 : 0.12;
  const tailYaw = (Math.sin(t * tailSpeed) * tailAmp + pokeProgress * 0.28) * motionScale;
  const tailCurl = Math.cos(t * tailSpeed * 0.8) * 0.12 * motionScale;

  // Subtle heart pendant sway
  const pendantSwing =
    (Math.sin(t * breathRate - 0.6) * 0.06 + controller.smoothHeadZ * 0.45) * motionScale;

  const p = controller.pose;
  p.bodyY = bodyY;
  p.breathScaleY = breathScaleY;
  p.breathScaleXZ = breathScaleXZ;
  p.headRotX = controller.smoothHeadX;
  p.headRotY = controller.smoothHeadY;
  p.headRotZ = controller.smoothHeadZ;
  p.leftEarRotZ = leftEarRotZ;
  p.rightEarRotZ = rightEarRotZ;
  p.leftEarRotX = leftEarRotX;
  p.rightEarRotX = rightEarRotX;
  p.leftBlink = clamp(Math.max(baseBlink, pokeProgress * 0.96), 0, 1);
  p.rightBlink = clamp(baseBlink, 0, 1);
  p.eyeLookX = controller.smoothLookX;
  p.eyeLookY = controller.smoothLookY;
  p.mouthOpen = lipOpen;
  p.mouthWide = lipWide;
  p.mouthRound = lipRound;
  p.tailYaw = tailYaw;
  p.tailCurl = tailCurl;
  p.pendantSwing = pendantSwing;
  return p;
}
