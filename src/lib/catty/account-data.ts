import type { SupabaseClient } from '@supabase/supabase-js';
import type { CompletedSession } from './progress';

export type Tone = 0 | 1 | 2;
export type LearningCategory = 'grammar' | 'vocabulary' | 'pronunciation' | 'other';
export type LearningCorrection = { original: string; corrected: string; category: LearningCategory };
export type MemoryItem = LearningCorrection & { id: string; created_at: string };

export type AccountData = {
  username: string | null;
  level: string;
  tone: Tone;
  sessionCount: number;
  completedSessions: CompletedSession[];
  memory: MemoryItem[];
};

// Fetch all owner-scoped records in bounded pages, so neither search nor streak
// silently stops at the previous 50-record / PostgREST default limit.
const PAGE_SIZE = 200;
type QueryPage<T> = { data: T[] | null; error: unknown };
async function readPages<T>(fetchPage: (from: number, to: number) => PromiseLike<QueryPage<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1);
    if (error || !data) throw new Error('Não foi possível carregar seus dados.');
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

export async function getAccountData(client: SupabaseClient, userId: string): Promise<AccountData> {
  const [profile, sessions, memory] = await Promise.all([
    client.from('catty_profiles').select('username,level,tone').eq('user_id', userId).maybeSingle(),
    readPages<CompletedSession>((from, to) => client.from('practice_sessions').select('ended_at')
      .eq('user_id', userId).not('ended_at', 'is', null)
      .order('ended_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
    readPages<MemoryItem>((from, to) => client.from('catty_learning_memory').select('id,original,corrected,category,created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
  ]);
  if (profile.error) throw new Error('Não foi possível carregar seus dados.');
  return {
    username: profile.data?.username ?? null,
    level: profile.data?.level ?? 'A1',
    tone: profile.data?.tone === 0 || profile.data?.tone === 2 ? profile.data.tone : 1,
    sessionCount: sessions.length,
    completedSessions: sessions,
    memory,
  };
}

export async function saveAccountPreferences(client: SupabaseClient, userId: string, preferences: { level: string; tone: Tone }) {
  if (!['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(preferences.level) || ![0, 1, 2].includes(preferences.tone)) {
    throw new Error('Preferências inválidas.');
  }
  const { error } = await client.from('catty_profiles').upsert({ user_id: userId, ...preferences }, { onConflict: 'user_id' });
  if (error) throw new Error('Não foi possível salvar suas preferências.');
}

export async function claimUsername(client: SupabaseClient, userId: string, username: string): Promise<string> {
  const normalized = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(normalized)) throw new Error('Use de 3 a 24 letras, números ou sublinhados no nome de usuário.');
  const { error } = await client.from('catty_profiles').upsert({ user_id: userId, username: normalized }, { onConflict: 'user_id' });
  if (error) throw new Error(error.code === '23505' ? 'Escolha outro nome de usuário.' : 'Não foi possível salvar seu nome de usuário.');
  return normalized;
}

export async function saveLearningCorrection(client: SupabaseClient, userId: string, correction: LearningCorrection) {
  const original = correction.original.trim();
  const corrected = correction.corrected.trim();
  if (!original || !corrected || [...original].length > 160 || [...corrected].length > 160 ||
    !['grammar', 'vocabulary', 'pronunciation', 'other'].includes(correction.category)) {
    throw new Error('Registre apenas uma correção curta.');
  }
  const { error } = await client.from('catty_learning_memory').insert({
    user_id: userId, original, corrected, category: correction.category,
  });
  if (error) throw new Error('Não foi possível salvar a correção.');
}

export async function clearLearningMemory(client: SupabaseClient, userId: string) {
  const { error } = await client.from('catty_learning_memory').delete().eq('user_id', userId);
  if (error) throw new Error('Não foi possível excluir sua memória.');
}
