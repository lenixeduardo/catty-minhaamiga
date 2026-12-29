export type LipSyncFrame = {
  rms: number;
  mouthOpen: number;
  mouthWide: number;
  mouthRound: number;
  speaking: boolean;
};

export function createLipSyncFrame(): LipSyncFrame {
  return {
    rms: 0,
    mouthOpen: 0,
    mouthWide: 0,
    mouthRound: 0,
    speaking: false,
  };
}

const NOISE_FLOOR = 0.015;
const PEAK_RMS = 0.24;
const ATTACK_TAU = 0.035; // ~35ms snappy syllable attack
const RELEASE_TAU = 0.09; // ~90ms smooth closing

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smooth(current: number, target: number, deltaSec: number): number {
  const dt = Math.max(0.001, Math.min(0.1, deltaSec));
  const tau = target > current ? ATTACK_TAU : RELEASE_TAU;
  const alpha = 1 - Math.exp(-dt / tau);
  return current + (target - current) * alpha;
}

function bandAverage(
  frequencyData: Uint8Array,
  sampleRate: number,
  minHz: number,
  maxHz: number
): number {
  const binCount = frequencyData.length;
  if (!binCount || sampleRate <= 0) return 0;
  const binHz = sampleRate / (binCount * 2);
  const start = Math.max(0, Math.floor(minHz / binHz));
  const end = Math.min(binCount - 1, Math.ceil(maxHz / binHz));
  if (end < start) return 0;
  let sum = 0;
  for (let i = start; i <= end; i++) {
    sum += frequencyData[i];
  }
  return sum / ((end - start + 1) * 255);
}

export function decayLipSyncFrame(out: LipSyncFrame, deltaSec: number): LipSyncFrame {
  out.rms = smooth(out.rms, 0, deltaSec);
  out.mouthOpen = smooth(out.mouthOpen, 0, deltaSec);
  out.mouthWide = smooth(out.mouthWide, 0, deltaSec);
  out.mouthRound = smooth(out.mouthRound, 0, deltaSec);
  if (out.mouthOpen < 0.004) out.mouthOpen = 0;
  if (out.mouthWide < 0.004) out.mouthWide = 0;
  if (out.mouthRound < 0.004) out.mouthRound = 0;
  if (out.rms < 0.002) out.rms = 0;
  out.speaking = out.mouthOpen > 0.04;
  return out;
}

export function computeLipSyncFromBuffers(
  timeDomain: Float32Array,
  frequencyData: Uint8Array,
  sampleRate: number,
  out: LipSyncFrame,
  deltaSec: number
): LipSyncFrame {
  let sumSq = 0;
  for (let i = 0; i < timeDomain.length; i++) {
    const sample = timeDomain[i];
    sumSq += sample * sample;
  }
  const rawRms = timeDomain.length > 0 ? Math.sqrt(sumSq / timeDomain.length) : 0;

  if (rawRms <= NOISE_FLOOR) {
    return decayLipSyncFrame(out, deltaSec);
  }

  const normalized = clamp01((rawRms - NOISE_FLOOR) / (PEAK_RMS - NOISE_FLOOR));
  const energy = Math.pow(normalized, 0.72);

  // Speech formant bands to differentiate open vowels (A/O), spread vowels (E/I), and sibilants (S/F/T)
  const lowMid = bandAverage(frequencyData, sampleRate, 300, 900);
  const midHigh = bandAverage(frequencyData, sampleRate, 1000, 2500);
  const high = bandAverage(frequencyData, sampleRate, 2500, 6000);
  const bandSum = lowMid + midHigh + high + 1e-5;

  const lowRatio = lowMid / bandSum;
  const midRatio = midHigh / bandSum;
  const highRatio = high / bandSum;

  // Sibilants gently narrow jaw opening while vowels open wider
  const sibilantDamping = 1 - highRatio * 0.42;
  const targetOpen = clamp01(energy * (0.78 + lowRatio * 0.35) * sibilantDamping);
  const targetWide = clamp01(energy * Math.min(1, midRatio * 1.9 + highRatio * 0.35));
  const targetRound = clamp01(energy * Math.min(1, lowRatio * 1.85) * (1 - midRatio * 0.4));

  out.rms = smooth(out.rms, clamp01(rawRms / PEAK_RMS), deltaSec);
  out.mouthOpen = smooth(out.mouthOpen, targetOpen, deltaSec);
  out.mouthWide = smooth(out.mouthWide, targetWide, deltaSec);
  out.mouthRound = smooth(out.mouthRound, targetRound, deltaSec);
  out.speaking = out.mouthOpen > 0.04;
  return out;
}

export class AudioLipSyncAnalyzer {
  private readonly analyser: AnalyserNode;
  private readonly timeDomain: Float32Array<ArrayBuffer>;
  private readonly frequencyData: Uint8Array<ArrayBuffer>;
  private readonly frame: LipSyncFrame = createLipSyncFrame();
  private readonly sampleRate: number;

  constructor(context: AudioContext, sourceNode: AudioNode) {
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.45;
    sourceNode.connect(this.analyser);
    this.analyser.connect(context.destination);

    this.timeDomain = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
    this.frequencyData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.sampleRate = context.sampleRate || 24000;
  }

  sample(active: boolean, deltaSec: number, target: LipSyncFrame = this.frame): LipSyncFrame {
    if (!active) {
      return decayLipSyncFrame(target, deltaSec);
    }
    this.analyser.getFloatTimeDomainData(this.timeDomain);
    this.analyser.getByteFrequencyData(this.frequencyData);
    return computeLipSyncFromBuffers(
      this.timeDomain,
      this.frequencyData,
      this.sampleRate,
      target,
      deltaSec
    );
  }

  dispose(): void {
    try {
      this.analyser.disconnect();
    } catch {}
  }
}
