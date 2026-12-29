import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  extractQuickCorrection,
  formatSessionTimer,
  friendlyMicError,
} from '../src/session-helpers.ts';
import { GeminiVoice } from '../src/gemini-live.ts';
import { learningPrompt, summarizeLearningRows } from '../server/learning-context.ts';

test('formatSessionTimer formata segundos em MM:SS', () => {
  assert.equal(formatSessionTimer(0), '00:00');
  assert.equal(formatSessionTimer(65), '01:05');
  assert.equal(formatSessionTimer(540), '09:00');
  assert.equal(formatSessionTimer(600), '10:00');
  assert.equal(formatSessionTimer(-5), '00:00');
});

test('friendlyMicError traduz bloqueio/ausência de microfone e oferece modo só texto', () => {
  const denied = new Error('Permission denied');
  denied.name = 'NotAllowedError';
  assert.equal(friendlyMicError(denied).offerTextFallback, true);
  assert.match(friendlyMicError(denied).message, /bloqueada/);

  const missing = new Error('Requested device not found');
  missing.name = 'NotFoundError';
  assert.equal(friendlyMicError(missing).offerTextFallback, true);
  assert.match(friendlyMicError(missing).message, /Nenhum microfone/);

  const inUse = new Error('Could not start audio source');
  inUse.name = 'NotReadableError';
  assert.equal(friendlyMicError(inUse).offerTextFallback, true);
  assert.match(friendlyMicError(inUse).message, /outro aplicativo/);

  const generic = new Error('Falha de rede');
  assert.equal(friendlyMicError(generic).offerTextFallback, false);
  assert.equal(friendlyMicError(generic).message, 'Falha de rede');
});

test('extractQuickCorrection extrai frase do aluno e correção da Catty com limite de 160 caracteres', () => {
  const lines = [
    { who: 'Catty', text: 'Oi! What did you do?' },
    { who: 'Você', text: 'Yesterday I go to the park.' },
    { who: 'Catty', text: 'É WENT! Yesterday I went to the park.' },
  ];
  assert.deepEqual(extractQuickCorrection(lines, 2), {
    original: 'Yesterday I go to the park.',
    corrected: 'É WENT! Yesterday I went to the park.',
    category: 'grammar',
  });
  assert.equal(extractQuickCorrection(lines, 1), null);
  assert.deepEqual(extractQuickCorrection(lines, 0), {
    original: 'Nota da conversa',
    corrected: 'Oi! What did you do?',
    category: 'grammar',
  });

  const longText = 'A'.repeat(200);
  const clamped = extractQuickCorrection([{ who: 'Catty', text: longText }], 0);
  assert.ok(clamped);
  assert.equal([...clamped.corrected].length, 160);
  assert.ok(clamped.corrected.endsWith('…'));
});

test('GeminiVoice suporta modo só texto sem pedir permissão de microfone', async (t) => {
  const sockets = [];
  let micCalls = 0;
  class Context {
    currentTime = 0;
    destination = {};
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  }
  class Socket {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    constructor() { sockets.push(this); }
    send(value) { this.sent.push(JSON.parse(value)); }
    close() { this.readyState = 3; }
    message(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
  }
  for (const [key, value] of Object.entries({
    AudioContext: Context,
    WebSocket: Socket,
    location: { protocol: 'http:', host: 'localhost' },
    navigator: { mediaDevices: { getUserMedia: () => { micCalls++; return Promise.reject(Error('blocked')); } } },
  })) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => (prev ? Object.defineProperty(globalThis, key, prev) : delete globalThis[key]));
  }

  let readyCount = 0;
  const voice = new GeminiVoice({
    ready: () => readyCount++,
    transcript() {},
    talking() {},
    closed() {},
    error() {},
  });
  t.after(() => voice.close());

  await voice.start('ticket-text-only', { textOnly: true });
  assert.equal(micCalls, 0, 'modo só texto não deve chamar getUserMedia');
  assert.equal(sockets.length, 1);
  sockets[0].message({ type: 'ready' });
  assert.equal(readyCount, 1);
  voice.sendText('Hello Catty');
  assert.deepEqual(sockets[0].sent, [{ type: 'text', text: 'Hello Catty' }]);
});

test('learningPrompt resume contagens válidas sem expor texto original', () => {
  const counts = summarizeLearningRows([
    { category: 'grammar' },
    { category: 'grammar' },
    { category: 'vocabulary' },
    { category: 'invalid' },
  ]);
  assert.deepEqual(counts, { grammar: 2, vocabulary: 1 });
  const text = learningPrompt(counts);
  assert.match(text, /gramática: 2/);
  assert.match(text, /vocabulário: 1/);
  assert.equal(learningPrompt({}), '');
});

test('servidor aplica limite diário configurável de sessões por usuário', async (t) => {
  const port = 3451 + Math.floor(Math.random() * 400);
  const proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: new URL('..', import.meta.url),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'development',
      DEV_GUEST_MODE: 'true',
      GEMINI_API_KEY: 'test-key-only-for-ticket',
      DAILY_SESSION_LIMIT: '2',
      ALLOWED_ORIGINS: 'localhost:5173',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { proc.kill('SIGTERM'); });

  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }

  const req = () =>
    fetch(`${base}/api/realtime-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ level: 'B1', toneLevel: 1 }),
    });

  assert.equal((await req()).status, 200);
  assert.equal((await req()).status, 200);
  const third = await req();
  assert.equal(third.status, 429);
  const payload = await third.json();
  assert.match(payload.error, /Limite diário de 2 sessões/);
});
