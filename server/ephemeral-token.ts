import { buildCattyCoreInstruction, type CattyToneLevel } from './prompts/catty-core.js';
import { learningPrompt, type LearningCounts } from './learning-context.js';
import { DEFAULT_GEMINI_LIVE_MODEL, DEFAULT_VAD_CONFIG, voiceError } from './gemini-relay.js';

export const EPHEMERAL_TOKEN_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/auth_tokens';

export const GEMINI_LIVE_CONSTRAINED_WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export const ALLOWED_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type CattyLevel = (typeof ALLOWED_LEVELS)[number];

export function normalizeLevel(value: unknown): CattyLevel {
  return typeof value === 'string' && (ALLOWED_LEVELS as readonly string[]).includes(value)
    ? (value as CattyLevel)
    : 'A1';
}

export function normalizeToneLevel(value: unknown): CattyToneLevel {
  if (value === 0 || value === '0') return 0;
  if (value === 2 || value === '2') return 2;
  return 1;
}

export function buildCattySessionInstruction(options: {
  level: CattyLevel;
  toneLevel: CattyToneLevel;
  counts?: LearningCounts;
}): string {
  return `${buildCattyCoreInstruction(options.toneLevel)}
Nível do aluno: ${options.level}.
Contexto: conversa bilíngue (pt-BR + inglês). Aceite mistura livre de idiomas. Entenda por intenção mesmo com transcrição imperfeita. Nunca exija inglês puro. Responda no idioma mais natural para o contexto, prioritizando pt-BR.${learningPrompt(options.counts)}`;
}

export function buildEphemeralTokenRequest(options: {
  model?: string;
  level: CattyLevel;
  toneLevel: CattyToneLevel;
  counts?: LearningCounts;
  nowMs?: number;
}) {
  const now = options.nowMs ?? Date.now();
  const rawModel = (options.model || DEFAULT_GEMINI_LIVE_MODEL).replace(/^models\//, '');
  const systemInstruction = buildCattySessionInstruction({
    level: options.level,
    toneLevel: options.toneLevel,
    counts: options.counts,
  });

  return {
    uses: 1,
    expireTime: new Date(now + 12 * 60 * 1000).toISOString(),
    newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
    bidiGenerateContentSetup: {
      model: `models/${rawModel}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          languageCode: 'pt-BR',
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: 'Kore',
            },
          },
        },
      },
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          ...DEFAULT_VAD_CONFIG,
        },
      },
    },
  };
}

export class EphemeralTokenError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'EphemeralTokenError';
  }
}

export async function createEphemeralGeminiToken(options: {
  apiKey: string;
  model?: string;
  level: CattyLevel;
  toneLevel: CattyToneLevel;
  counts?: LearningCounts;
  fetchImpl?: typeof fetch;
}): Promise<{ token: string; model: string }> {
  const model = (options.model || DEFAULT_GEMINI_LIVE_MODEL).replace(/^models\//, '');
  const payload = buildEphemeralTokenRequest({
    model,
    level: options.level,
    toneLevel: options.toneLevel,
    counts: options.counts,
  });
  const fetchFn = options.fetchImpl ?? fetch;

  const response = await fetchFn(EPHEMERAL_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'x-goog-api-key': options.apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => null)) as
    | { name?: string; error?: { message?: string; status?: string; code?: number } }
    | null;

  if (!response.ok || typeof data?.name !== 'string' || !data.name.startsWith('auth_tokens/')) {
    const rawDetail = `${response.status} ${data?.error?.status || ''} ${data?.error?.message || ''}`.trim();
    const mappedStatus = response.status === 429 ? 429 : 502;
    throw new EphemeralTokenError(voiceError(rawDetail, { active: false }), mappedStatus);
  }

  return { token: data.name, model };
}
