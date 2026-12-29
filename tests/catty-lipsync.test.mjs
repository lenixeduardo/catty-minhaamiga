import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AudioLipSyncAnalyser,
  CATTY_OVERLAY_ORDER,
  Catty2DAnimator,
  SILENT_LIP_SYNC_SAMPLE,
  classifyCattyViseme,
  computeLayerOpacities,
} from '../src/catty-lipsync.ts';

test('computeLayerOpacities preserva mistura linear exata sem vazamento da base aberta', () => {
  const halfClosedMid = computeLayerOpacities({
    closed: 0.5,
    mid: 0.5,
    open: 0,
    round: 0,
    wide: 0,
  });
  assert.equal(halfClosedMid.closed, 1);
  assert.ok(Math.abs(halfClosedMid.mid - 0.5) < 1e-6);
  assert.equal(halfClosedMid.round, 0);
  assert.equal(halfClosedMid.wide, 0);

  // Simular compositing source-over de baixo para cima (open -> closed -> mid -> round -> wide)
  const target = { open: 0.2, closed: 0.15, mid: 0.35, round: 0.2, wide: 0.1 };
  const alphas = computeLayerOpacities(target);
  const effective = { open: 1, closed: 0, mid: 0, round: 0, wide: 0 };
  for (const key of CATTY_OVERLAY_ORDER) {
    const a = alphas[key];
    for (const k of Object.keys(effective)) effective[k] *= 1 - a;
    effective[key] += a;
  }
  for (const [k, expected] of Object.entries(target)) {
    assert.ok(Math.abs(effective[k] - expected) < 1e-5, `mismatch for ${k}: ${effective[k]} vs ${expected}`);
  }
});

test('classifyCattyViseme distingue silêncio, semiaberta, arredondada O/U, aberta e pico vocal', () => {
  assert.equal(classifyCattyViseme(0.01, { lowRatio: 0.5, midRatio: 0.3, highRatio: 0.2 }), 'closed');
  assert.equal(classifyCattyViseme(0.32, { lowRatio: 0.3, midRatio: 0.5, highRatio: 0.2 }), 'wide');
  assert.equal(classifyCattyViseme(0.14, { lowRatio: 0.6, midRatio: 0.28, highRatio: 0.12 }), 'round');
  assert.equal(classifyCattyViseme(0.16, { lowRatio: 0.35, midRatio: 0.45, highRatio: 0.2 }), 'open');
  assert.equal(classifyCattyViseme(0.07, { lowRatio: 0.25, midRatio: 0.35, highRatio: 0.4 }), 'mid');
});

test('AudioLipSyncAnalyser calcula RMS e bandas espectrais corretamente', () => {
  const fftSize = 1024;
  const binCount = fftSize / 2;
  const sampleRate = 24000;
  let mode = 'silent';

  const mockAnalyser = {
    fftSize,
    frequencyBinCount: binCount,
    smoothingTimeConstant: 0,
    getFloatTimeDomainData(buf) {
      for (let i = 0; i < buf.length; i++) {
        buf[i] = mode === 'silent' ? 0 : Math.sin((i / buf.length) * Math.PI * 16) * 0.35;
      }
    },
    getByteFrequencyData(buf) {
      buf.fill(0);
      if (mode === 'low') {
        // ~350 Hz bin at 24000 / 1024 ≈ 23.4 Hz/bin -> bin 15
        for (let i = 10; i <= 22; i++) buf[i] = 220;
      } else if (mode === 'mid') {
        // ~1400 Hz -> bin ~60
        for (let i = 45; i <= 80; i++) buf[i] = 220;
      }
    },
  };

  const lip = new AudioLipSyncAnalyser(mockAnalyser, sampleRate);
  assert.deepEqual(lip.sample(), SILENT_LIP_SYNC_SAMPLE);

  mode = 'low';
  const lowSample = lip.sample();
  assert.equal(lowSample.speaking, true);
  assert.ok(lowSample.rms > 0.2);
  assert.ok(lowSample.lowRatio > 0.8);

  mode = 'mid';
  const midSample = lip.sample();
  assert.equal(midSample.speaking, true);
  assert.ok(midSample.midRatio > 0.8);
});

test('Catty2DAnimator anima visemas, piscada natural, toque para piscar e respeita reducedMotion', () => {
  const anim = new Catty2DAnimator();

  // Idle começa fechado
  const idle = anim.step(1 / 60, { talking: false, listening: false, thinking: false });
  assert.equal(idle.dominantViseme, 'closed');
  assert.ok(idle.overlayOpacities.closed > 0.95);

  // Pico vocal leva para wide
  let state = idle;
  for (let i = 0; i < 12; i++) {
    state = anim.step(1 / 30, {
      talking: true,
      listening: false,
      thinking: false,
      sample: { rms: 0.36, lowRatio: 0.25, midRatio: 0.55, highRatio: 0.2, speaking: true },
    });
  }
  assert.equal(state.dominantViseme, 'wide');
  assert.ok(state.visemeWeights.wide > 0.8);
  assert.ok(state.scaleY > 1.0);

  // Toque aciona piscada imediata
  anim.triggerBlink();
  const blinkFrame = anim.step(0.06, { talking: false, listening: false, thinking: false });
  assert.ok(blinkFrame.blinkOpacity > 0.5);

  // reducedMotion zera transformações corporais
  const reduced = anim.step(1 / 30, {
    talking: true,
    listening: false,
    thinking: false,
    reducedMotion: true,
    sample: { rms: 0.25, lowRatio: 0.3, midRatio: 0.5, highRatio: 0.2, speaking: true },
  });
  assert.equal(reduced.tiltDeg, 0);
  assert.equal(reduced.scaleX, 1);
  assert.equal(reduced.scaleY, 1);
  assert.equal(reduced.translateY, 0);
});

test('overlays WebP da Catty 2D existem em public/assets/catty-2d sem alterar public/catty.png', () => {
  const root = process.cwd();
  assert.ok(fs.existsSync(path.join(root, 'public/catty.png')));
  for (const name of ['mouth-closed.webp', 'mouth-mid.webp', 'mouth-round.webp', 'mouth-wide.webp', 'eyes-blink.webp']) {
    const file = path.join(root, 'public/assets/catty-2d', name);
    assert.ok(fs.existsSync(file), `missing ${name}`);
    const stat = fs.statSync(file);
    assert.ok(stat.size > 2000 && stat.size < 100000, `unexpected size for ${name}: ${stat.size}`);
  }
});
