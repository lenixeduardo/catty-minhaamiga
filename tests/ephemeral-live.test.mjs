import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEphemeralTokenRequest,
  createEphemeralGeminiToken,
  EphemeralTokenError,
} from '../server/ephemeral-token.ts';
import { GET as healthGet } from '../api/health.ts';
import { GET as authCheckGet } from '../api/auth-check.ts';
import { POST as realtimeTokenPost } from '../api/realtime-token.ts';
import { GeminiVoice } from '../src/gemini-live.ts';

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('buildEphemeralTokenRequest locks model, voice, VAD, and Catty instruction server-side', () => {
  const payload = buildEphemeralTokenRequest({
    model: 'gemini-live-1',
    level: 'B1',
    toneLevel: 2,
    counts: { grammar: 3 },
    nowMs: Date.parse('2027-01-02T12:00:00.000Z'),
  });

  assert.equal(payload.uses, 1);
  assert.equal(payload.expireTime, '2027-01-02T12:12:00.000Z');
  assert.equal(payload.newSessionExpireTime, '2027-01-02T12:01:00.000Z');
  assert.equal(payload.bidiGenerateContentSetup.model, 'models/gemini-live-1');
  assert.deepEqual(payload.bidiGenerateContentSetup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(
    payload.bidiGenerateContentSetup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig
      .voiceName,
    'Kore',
  );
  assert.equal(
    payload.bidiGenerateContentSetup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs,
    1100,
  );
  const instruction = payload.bidiGenerateContentSetup.systemInstruction.parts[0].text;
  assert.match(instruction, /Você é Catty/);
  assert.match(instruction, /Nível do aluno: B1/);
  assert.match(instruction, /gramática: 3/);
});

test('createEphemeralGeminiToken exchanges API key for ephemeral token and sanitizes errors', async () => {
  let capturedHeaders;
  const okResult = await createEphemeralGeminiToken({
    apiKey: 'secret-test-key',
    model: 'gemini-live-1',
    level: 'A2',
    toneLevel: 1,
    fetchImpl: async (_url, init) => {
      capturedHeaders = init?.headers;
      return new Response(JSON.stringify({ name: 'auth_tokens/abc123456789' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  assert.equal(okResult.token, 'auth_tokens/abc123456789');
  assert.equal(okResult.model, 'gemini-live-1');
  assert.equal(capturedHeaders['x-goog-api-key'], 'secret-test-key');

  await assert.rejects(
    createEphemeralGeminiToken({
      apiKey: 'secret-test-key',
      level: 'A1',
      toneLevel: 1,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'secret-test-key quota' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }),
    }),
    (err) => {
      assert.ok(err instanceof EphemeralTokenError);
      assert.equal(err.status, 429);
      assert.match(err.message, /Cota do Gemini/);
      assert.doesNotMatch(err.message, /secret-test-key/);
      return true;
    },
  );
});

test('Vercel API endpoints enforce health and authentication contracts', async () => {
  const healthRes = healthGet();
  assert.equal(healthRes.status, 200);
  assert.deepEqual(await healthRes.json(), { ok: true });

  const authRes = await authCheckGet(new Request('https://catty.example/api/auth-check'));
  assert.equal(authRes.status, 401);

  const tokenRes = await realtimeTokenPost(
    new Request('https://catty.example/api/realtime-token', { method: 'POST' }),
  );
  assert.equal(tokenRes.status, 401);
});

test('GeminiVoice direct ephemeral mode speaks BidiGenerateContentConstrained protocol including Blob frames', async (t) => {
  const sockets = [];
  const players = [];
  const transcripts = [];
  const speechTexts = [];
  const errors = [];
  let readyCount = 0;

  class Context {
    sampleRate = 16000;
    currentTime = 0;
    destination = {};
    resume() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
    createBuffer(_c, length, rate) {
      return { duration: length / rate, getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      const player = { connect() {}, disconnect() {}, start() {}, stop() {}, onended: null };
      players.push(player);
      return player;
    }
  }

  class Socket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    sent = [];
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    send(value) {
      this.sent.push(JSON.parse(value));
    }
    close() {
      this.readyState = 3;
    }
  }

  for (const [key, value] of Object.entries({ AudioContext: Context, WebSocket: Socket })) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => (prev ? Object.defineProperty(globalThis, key, prev) : delete globalThis[key]));
  }

  const voice = new GeminiVoice({
    ready: () => readyCount++,
    transcript: (who, text) => transcripts.push([who, text]),
    speech: (text) => speechTexts.push(text),
    talking() {},
    closed() {},
    error: (msg) => errors.push(msg),
  });
  t.after(() => voice.close());

  await voice.start(
    { mode: 'ephemeral', token: 'auth_tokens/test123', model: 'gemini-live-1' },
    { textOnly: true },
  );

  assert.equal(sockets.length, 1);
  assert.match(
    sockets[0].url,
    /^wss:\/\/generativelanguage\.googleapis\.com\/ws\/google\.ai\.generativelanguage\.v1beta\.GenerativeService\.BidiGenerateContentConstrained\?access_token=auth_tokens%2Ftest123$/,
  );

  sockets[0].onopen?.();
  assert.deepEqual(sockets[0].sent[0], { setup: { model: 'models/gemini-live-1' } });

  sockets[0].onmessage?.({ data: new Blob([JSON.stringify({ setupComplete: {} })]) });
  await flush();
  await flush();

  assert.equal(readyCount, 1);
  assert.equal(typeof sockets[0].sent[1]?.realtimeInput?.text, 'string');

  voice.sendText('Hi Catty');
  assert.deepEqual(sockets[0].sent[2], { realtimeInput: { text: 'Hi Catty' } });

  voice.setMuted(true);
  assert.deepEqual(sockets[0].sent[3], { realtimeInput: { audioStreamEnd: true } });

  const pcmChunk = Buffer.alloc(8).toString('base64');
  sockets[0].onmessage?.({
    data: new Blob([
      JSON.stringify({
        serverContent: {
          outputTranscription: { text: 'Oi! Ready to practice?' },
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmChunk } }],
          },
          turnComplete: true,
        },
      }),
    ]),
  });
  await flush();
  await flush();

  assert.deepEqual(transcripts, [['Catty', 'Oi! Ready to practice?']]);
  assert.equal(players.length, 1);
  assert.equal(speechTexts.at(-1), 'Oi! Ready to practice?');
  assert.deepEqual(errors, []);
});
