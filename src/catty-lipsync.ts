export type CattyViseme = 'closed' | 'mid' | 'open' | 'round' | 'wide';

export const CATTY_OVERLAY_ORDER = ['closed', 'mid', 'round', 'wide'] as const;
export type CattyMouthOverlay = (typeof CATTY_OVERLAY_ORDER)[number];

export interface LipSyncSample {
  rms: number;
  lowRatio: number;
  midRatio: number;
  highRatio: number;
  speaking: boolean;
}

export const SILENT_LIP_SYNC_SAMPLE: LipSyncSample = {
  rms: 0,
  lowRatio: 0,
  midRatio: 0,
  highRatio: 0,
  speaking: false,
};

export interface Catty2DFrameState {
  visemeWeights: Record<CattyViseme, number>;
  overlayOpacities: Record<CattyMouthOverlay, number>;
  dominantViseme: CattyViseme;
  blinkOpacity: number;
  tiltDeg: number;
  scaleX: number;
  scaleY: number;
  translateY: number;
}

export interface Catty2DStepInput {
  talking: boolean;
  listening: boolean;
  thinking: boolean;
  sample?: LipSyncSample;
  reducedMotion?: boolean;
}

/**
 * Computes cumulative source-over opacities for stacked mouth overlays above the
 * base open-mouth image so the composited pixels match the exact linear blend
 * sum(w_i * img_i) without letting the base open mouth bleed through during
 * closed <-> mid <-> round transitions.
 */
export function computeLayerOpacities(
  weights: Record<CattyViseme, number>
): Record<CattyMouthOverlay, number> {
  let cumulative = Math.max(0, weights.open);
  const opacities = {} as Record<CattyMouthOverlay, number>;
  for (const key of CATTY_OVERLAY_ORDER) {
    const w = Math.max(0, weights[key]);
    cumulative += w;
    opacities[key] = cumulative > 1e-4 ? Math.min(1, w / cumulative) : 0;
  }
  return opacities;
}

/**
 * Classifies an audio frame (envelope RMS + spectral formant ratios) into one
 * of the 5 Catty mouth visemes.
 */
export function classifyCattyViseme(
  env: number,
  sample: Pick<LipSyncSample, 'lowRatio' | 'midRatio' | 'highRatio'>
): CattyViseme {
  if (env <= 0.024) return 'closed';
  if (env > 0.24 && sample.midRatio > 0.24) return 'wide';
  if (sample.lowRatio > 0.44 && env > 0.055 && sample.highRatio < 0.22) return 'round';
  if (env > 0.115 && sample.highRatio < 0.30) return 'open';
  return 'mid';
}

export class AudioLipSyncAnalyser {
  private readonly timeData: Float32Array<ArrayBuffer>;
  private readonly freqData: Uint8Array<ArrayBuffer>;
  private readonly binHz: number;
  private readonly lowRange: [number, number];
  private readonly midRange: [number, number];
  private readonly highRange: [number, number];

  constructor(private readonly analyser: AnalyserNode, sampleRate: number) {
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.25;
    this.timeData = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
    this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.binHz = sampleRate / this.analyser.fftSize;
    const maxBin = this.analyser.frequencyBinCount - 1;
    const toBin = (hz: number) => Math.max(0, Math.min(maxBin, Math.round(hz / this.binHz)));
    this.lowRange = [toBin(140), toBin(680)];
    this.midRange = [toBin(680), toBin(2350)];
    this.highRange = [toBin(2350), toBin(6500)];
  }

  sample(): LipSyncSample {
    this.analyser.getFloatTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const v = this.timeData[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeData.length);
    if (rms < 0.008) return SILENT_LIP_SYNC_SAMPLE;

    this.analyser.getByteFrequencyData(this.freqData);
    const bandSum = ([start, end]: [number, number]) => {
      let acc = 0;
      for (let i = start; i <= end; i++) acc += this.freqData[i];
      return acc;
    };
    const low = bandSum(this.lowRange) + 1e-4;
    const mid = bandSum(this.midRange) + 1e-4;
    const high = bandSum(this.highRange) + 1e-4;
    const total = low + mid + high;
    return {
      rms,
      lowRatio: low / total,
      midRatio: mid / total,
      highRatio: high / total,
      speaking: rms > 0.02,
    };
  }
}

const VISEME_KEYS: CattyViseme[] = ['closed', 'mid', 'open', 'round', 'wide'];

export class Catty2DAnimator {
  private elapsed = 0;
  private env = 0;
  private headTilt = 0;
  private talkBoost = 0;
  private nextBlinkAt = 2.6;
  private blinkTimer = -1;
  private blinkDuration = 0.16;
  private doubleBlinkQueued = false;
  private weights: Record<CattyViseme, number> = {
    closed: 1,
    mid: 0,
    open: 0,
    round: 0,
    wide: 0,
  };

  triggerBlink(): void {
    this.blinkTimer = 0;
    this.blinkDuration = 0.18;
    this.doubleBlinkQueued = false;
  }

  step(dtSec: number, input: Catty2DStepInput): Catty2DFrameState {
    const dt = Math.max(0.001, Math.min(0.1, dtSec));
    this.elapsed += dt;
    const t = this.elapsed;

    // 1. Audio envelope & formant extraction (with graceful fallback if talking without analyser data)
    const sample = input.sample ?? SILENT_LIP_SYNC_SAMPLE;
    let effectiveRms = sample.rms;
    let effectiveSample = sample;
    if (input.talking && effectiveRms < 0.012) {
      // Soft synthetic speech cadence fallback if Web Audio analyser yields zeros
      const syllable = Math.max(0, Math.sin(t * 14.5) * 0.55 + Math.sin(t * 23.1) * 0.3 + 0.35);
      effectiveRms = 0.05 + syllable * 0.15;
      effectiveSample = {
        rms: effectiveRms,
        lowRatio: 0.34 + 0.14 * Math.sin(t * 5.3),
        midRatio: 0.42 + 0.12 * Math.cos(t * 7.1),
        highRatio: 0.24,
        speaking: true,
      };
    } else if (!input.talking) {
      effectiveRms = 0;
    }

    // Frame-rate independent smoothing (~30fps reference rates)
    const stepScale = dt * 30;
    const envRate = effectiveRms > this.env ? 0.65 : 0.34;
    const envAlpha = 1 - Math.pow(1 - envRate, stepScale);
    this.env = this.env + (effectiveRms - this.env) * envAlpha;

    const dominant = classifyCattyViseme(this.env, effectiveSample);
    const blendRate = dominant === 'closed' ? 0.36 : 0.58;
    const blendAlpha = 1 - Math.pow(1 - blendRate, stepScale);

    let sum = 0;
    for (const key of VISEME_KEYS) {
      const target = key === dominant ? 1 : 0;
      this.weights[key] = this.weights[key] + (target - this.weights[key]) * blendAlpha;
      sum += this.weights[key];
    }
    if (sum > 0) {
      for (const key of VISEME_KEYS) this.weights[key] /= sum;
    }

    // 2. Natural independent eye blinking
    let blinkOpacity = 0;
    if (this.blinkTimer >= 0) {
      this.blinkTimer += dt;
      const p = this.blinkTimer / this.blinkDuration;
      if (p >= 1) {
        this.blinkTimer = -1;
        if (this.doubleBlinkQueued) {
          this.doubleBlinkQueued = false;
          this.nextBlinkAt = this.elapsed + 0.18;
        } else {
          // Deterministic natural-feeling interval in 3.2s..4.7s
          const jitter = ((Math.sin(this.elapsed * 12.9898) * 43758.5453) % 1 + 1) % 1;
          this.nextBlinkAt = this.elapsed + 3.2 + jitter * 1.5;
          this.doubleBlinkQueued = jitter > 0.82 && !input.talking;
        }
      } else {
        // Fast close (0..0.28), brief hold (0.28..0.55), smooth open (0.55..1.0)
        let raw = 1;
        if (p < 0.28) raw = p / 0.28;
        else if (p > 0.55) raw = (1 - p) / 0.45;
        raw = Math.max(0, Math.min(1, raw));
        blinkOpacity = raw * raw * (3 - 2 * raw);
      }
    } else if (this.elapsed >= this.nextBlinkAt) {
      this.blinkTimer = 0;
      this.blinkDuration = 0.15;
    }

    // 3. Subtle 2.5D breathing, listening/thinking tilt, and speech emphasis
    let tiltDeg = 0;
    let scaleX = 1;
    let scaleY = 1;
    let translateY = 0;

    if (!input.reducedMotion) {
      const speakingNow = this.env > 0.024;
      const targetBoost = speakingNow ? Math.min(1, this.env * 3.4) : 0;
      const boostAlpha = 1 - Math.pow(0.78, stepScale);
      this.talkBoost = this.talkBoost + (targetBoost - this.talkBoost) * boostAlpha;

      const breath = Math.sin(t * 2.15);
      let targetTilt = Math.sin(t * 1.35) * 0.65;
      if (speakingNow || this.talkBoost > 0.02) {
        targetTilt += Math.sin(t * 3.1 + 0.7) * (1.35 * this.talkBoost);
      } else if (input.thinking) {
        targetTilt = 2.1 + Math.sin(t * 1.8) * 0.55;
      } else if (input.listening) {
        targetTilt = Math.sin(t * 1.6) * 1.15;
      }
      const tiltAlpha = 1 - Math.pow(0.85, stepScale);
      this.headTilt = this.headTilt + (targetTilt - this.headTilt) * tiltAlpha;

      tiltDeg = this.headTilt;
      scaleX = 1 - breath * 0.004 - this.talkBoost * 0.005;
      scaleY = 1 + breath * 0.008 + this.talkBoost * 0.015;
      translateY = -this.talkBoost * 3.2 - breath * 1.4;
    }

    const visemeWeights = { ...this.weights };
    return {
      visemeWeights,
      overlayOpacities: computeLayerOpacities(visemeWeights),
      dominantViseme: dominant,
      blinkOpacity,
      tiltDeg,
      scaleX,
      scaleY,
      translateY,
    };
  }
}
