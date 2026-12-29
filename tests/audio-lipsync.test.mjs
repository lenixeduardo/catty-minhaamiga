import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLipSyncFromBuffers,
  createLipSyncFrame,
  decayLipSyncFrame,
} from '../src/audio-lipsync.ts';
import {
  createCattyRigController,
  stepCattyRig,
  triggerCattyPoke,
} from '../src/avatar/catty-rig-state.ts';
import { GeminiVoice } from '../src/gemini-live.ts';

function makeSine(amplitude, length = 512) {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buf[i] = Math.sin((i / length) * Math.PI * 16) * amplitude;
  }
  return buf;
}

function makeSpectrum(sampleRate, bandHzStart, bandHzEnd, value = 220, binCount = 256) {
  const bins = new Uint8Array(binCount);
  const binHz = sampleRate / (binCount * 2);
  const start = Math.max(0, Math.floor(bandHzStart / binHz));
  const end = Math.min(binCount - 1, Math.ceil(bandHzEnd / binHz));
  for (let i = start; i <= end; i++) bins[i] = value;
  return bins;
}

test('computeLipSyncFromBuffers respeita noise gate no silêncio e abre boca com fala real', () => {
  const frame = createLipSyncFrame();
  const silence = new Float32Array(512);
  const emptyFreq = new Uint8Array(256);

  computeLipSyncFromBuffers(silence, emptyFreq, 24000, frame, 0.016);
  assert.equal(frame.mouthOpen, 0);
  assert.equal(frame.speaking, false);

  const voiceTime = makeSine(0.2);
  const vowelAO = makeSpectrum(24000, 350, 850, 230);
  for (let i = 0; i < 12; i++) {
    computeLipSyncFromBuffers(voiceTime, vowelAO, 24000, frame, 0.016);
  }
  assert.ok(frame.mouthOpen > 0.45, `expected mouthOpen > 0.45, got ${frame.mouthOpen}`);
  assert.equal(frame.speaking, true);
  assert.ok(frame.mouthRound > frame.mouthWide, 'vogal A/O deve favorecer mouthRound');

  for (let i = 0; i < 40; i++) {
    decayLipSyncFrame(frame, 0.02);
  }
  assert.equal(frame.mouthOpen, 0);
  assert.equal(frame.speaking, false);
});

test('computeLipSyncFromBuffers diferencia vogais E/I (largas) e amortece sibilantes agudas', () => {
  const voiceTime = makeSine(0.2);

  const frameEI = createLipSyncFrame();
  const vowelEI = makeSpectrum(24000, 1200, 2300, 230);
  for (let i = 0; i < 15; i++) {
    computeLipSyncFromBuffers(voiceTime, vowelEI, 24000, frameEI, 0.016);
  }
  assert.ok(frameEI.mouthWide > frameEI.mouthRound, 'vogal E/I deve favorecer mouthWide');

  const frameOpen = createLipSyncFrame();
  const vowelAO = makeSpectrum(24000, 350, 850, 230);
  for (let i = 0; i < 15; i++) {
    computeLipSyncFromBuffers(voiceTime, vowelAO, 24000, frameOpen, 0.016);
  }

  const frameSib = createLipSyncFrame();
  const sibilant = makeSpectrum(24000, 3000, 5500, 230);
  for (let i = 0; i < 15; i++) {
    computeLipSyncFromBuffers(voiceTime, sibilant, 24000, frameSib, 0.016);
  }
  assert.ok(
    frameSib.mouthOpen < frameOpen.mouthOpen,
    'sibilantes agudas devem abrir menos a mandíbula do que vogais abertas'
  );
});

test('catty-rig-state anima todos os estados sem NaN, pisca naturalmente e pisca um olho no poke', () => {
  const ctrl = createCattyRigController();
  const silent = createLipSyncFrame();
  const states = ['idle', 'connecting', 'listening', 'thinking', 'speaking'];
  let sawNaturalBlink = false;

  for (let step = 0; step < 360; step++) {
    const state = states[step % states.length];
    const pose = stepCattyRig(ctrl, {
      deltaSec: 0.016,
      state,
      lipSync: state === 'speaking' ? { rms: 0.6, mouthOpen: 0.7, mouthWide: 0.2, mouthRound: 0.5, speaking: true } : silent,
      pointerX: 0.3,
      pointerY: -0.2,
    });
    for (const [k, v] of Object.entries(pose)) {
      assert.ok(Number.isFinite(v), `pose.${k} não é finito`);
    }
    if (pose.leftBlink > 0.4 && pose.rightBlink > 0.4) sawNaturalBlink = true;
  }
  assert.equal(sawNaturalBlink, true, 'deve disparar piscar natural em ~5.7s');

  const pokeCtrl = createCattyRigController();
  triggerCattyPoke(pokeCtrl);
  const pokePose = stepCattyRig(pokeCtrl, {
    deltaSec: 0.05,
    state: 'idle',
    lipSync: silent,
    pointerX: 0,
    pointerY: 0,
  });
  assert.ok(pokePose.leftBlink > pokePose.rightBlink, 'poke deve disparar piscadinha assimétrica');

  const reducedCtrl = createCattyRigController();
  const reducedPose = stepCattyRig(reducedCtrl, {
    deltaSec: 0.016,
    state: 'speaking',
    lipSync: { rms: 0.7, mouthOpen: 0.8, mouthWide: 0.3, mouthRound: 0.4, speaking: true },
    pointerX: 1,
    pointerY: 1,
    reducedMotion: true,
  });
  assert.equal(reducedPose.mouthOpen, 0.8, 'reducedMotion preserva a sincronia da boca');
});

test('GeminiVoice conecta reprodução ao AnalyserNode e expõe sampleLipSync em tempo real', async (t) => {
  const sockets = [];
  const connectedNodes = [];
  let analyserSampleCalls = 0;

  class Gain {
    connect(dest) { connectedNodes.push(['gain->dest', dest]); }
    disconnect() { connectedNodes.push(['gain.disconnect']); }
  }
  class Analyser {
    fftSize = 512;
    frequencyBinCount = 256;
    smoothingTimeConstant = 0;
    connect(dest) { connectedNodes.push(['analyser->dest', dest]); }
    disconnect() { connectedNodes.push(['analyser.disconnect']); }
    getFloatTimeDomainData(arr) {
      analyserSampleCalls++;
      arr.fill(0.22);
    }
    getByteFrequencyData(arr) {
      arr.fill(180);
    }
  }
  class Context {
    sampleRate = 24000;
    currentTime = 0;
    destination = { kind: 'speakers' };
    createGain() { return new Gain(); }
    createAnalyser() { return new Analyser(); }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createBuffer(_ch, len, rate) { return { duration: len / rate, getChannelData: () => new Float32Array(len) }; }
    createBufferSource() {
      return {
        buffer: null,
        onended: null,
        connect(dest) { connectedNodes.push(['source->dest', dest]); },
        disconnect() {},
        start() {},
        stop() {},
      };
    }
  }
  class Socket {
    static OPEN = 1;
    readyState = 1;
    constructor() { sockets.push(this); }
    send() {}
    close() { this.readyState = 3; }
    message(v) { this.onmessage?.({ data: JSON.stringify(v) }); }
  }

  for (const [key, value] of Object.entries({
    AudioContext: Context,
    WebSocket: Socket,
    location: { protocol: 'http:', host: 'localhost' },
  })) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => (prev ? Object.defineProperty(globalThis, key, prev) : delete globalThis[key]));
  }

  const voice = new GeminiVoice({
    ready() {},
    transcript() {},
    talking() {},
    closed() {},
    error() {},
  });
  t.after(() => voice.close());

  await voice.start('ticket-lipsync', { textOnly: true });
  sockets[0].message({ type: 'ready' });
  sockets[0].message({ type: 'audio', sampleRate: 24000, data: Buffer.alloc(16).toString('base64') });

  const out = createLipSyncFrame();
  for (let i = 0; i < 6; i++) voice.sampleLipSync(0.016, out);
  assert.ok(analyserSampleCalls >= 6);
  assert.ok(out.mouthOpen > 0.3, `expected active mouthOpen > 0.3, got ${out.mouthOpen}`);
  assert.equal(out.speaking, true);

  sockets[0].message({ type: 'interrupted' });
  for (let i = 0; i < 40; i++) voice.sampleLipSync(0.02, out);
  assert.equal(out.mouthOpen, 0);
  assert.equal(out.speaking, false);
});
