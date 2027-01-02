import { createClient } from '@supabase/supabase-js';
import { loadLearningCounts } from '../server/learning-context.js';
import { DEFAULT_GEMINI_LIVE_MODEL } from '../server/gemini-relay.js';
import {
  createEphemeralGeminiToken,
  EphemeralTokenError,
  normalizeLevel,
  normalizeToneLevel,
} from '../server/ephemeral-token.js';

const requestTimes = new Map<string, number[]>();
const dailyRequestTimes = new Map<string, number[]>();
const DAY_MS = 86_400_000;

function getDailySessionLimit(): number {
  const parsed = Number(process.env.DAILY_SESSION_LIMIT);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 30;
}

export async function POST(request: Request) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const authClient =
    supabaseUrl && supabaseKey
      ? createClient(supabaseUrl, supabaseKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;

  const accessToken = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!authClient || !accessToken) {
    return Response.json(
      { error: 'Faça login antes de iniciar a conversa.' },
      { status: 401 },
    );
  }

  const { data: identity, error: authError } = await authClient.auth.getUser(accessToken);
  if (authError || !identity.user) {
    return Response.json({ error: 'Sessão inválida ou expirada.' }, { status: 401 });
  }

  const uid = identity.user.id;
  const now = Date.now();
  const times = (requestTimes.get(uid) || []).filter((t) => now - t < 60_000);
  if (times.length >= 3) {
    return Response.json({ error: 'Limite de 3 sessões por minuto.' }, { status: 429 });
  }

  const dailySessionLimit = getDailySessionLimit();
  const daily = (dailyRequestTimes.get(uid) || []).filter((t) => now - t < DAY_MS);
  if (daily.length >= dailySessionLimit) {
    return Response.json(
      {
        error: `Limite diário de ${dailySessionLimit} sessões atingido. Volte amanhã para continuar praticando.`,
      },
      { status: 429 },
    );
  }

  times.push(now);
  requestTimes.set(uid, times);
  daily.push(now);
  dailyRequestTimes.set(uid, daily);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'Configure GEMINI_API_KEY no servidor.' },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    level?: unknown;
    toneLevel?: unknown;
  };
  const level = normalizeLevel(body?.level);
  const toneLevel = normalizeToneLevel(body?.toneLevel);

  const counts = await loadLearningCounts({
    url: supabaseUrl!,
    publicKey: supabaseKey!,
    accessToken,
    userId: uid,
  });

  try {
    const { token, model } = await createEphemeralGeminiToken({
      apiKey,
      model: process.env.GEMINI_LIVE_MODEL || DEFAULT_GEMINI_LIVE_MODEL,
      level,
      toneLevel,
      counts,
    });

    return Response.json(
      {
        provider: 'gemini',
        transport: 'ephemeral',
        value: token,
        model,
      },
      {
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (error) {
    if (error instanceof EphemeralTokenError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return Response.json(
      { error: 'Não foi possível iniciar a sessão de voz com o Gemini. Tente novamente.' },
      { status: 502 },
    );
  }
}
