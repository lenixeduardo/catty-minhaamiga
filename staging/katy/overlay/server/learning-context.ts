import { createClient } from '@supabase/supabase-js';

const labels = {
  grammar: 'gramática',
  vocabulary: 'vocabulário',
  pronunciation: 'pronúncia',
  other: 'outros pontos',
} as const;
type Category = keyof typeof labels;
export type LearningCounts = Partial<Record<Category, number>>;
const rowLimit = 12;

export function summarizeLearningRows(rows: readonly {category?: unknown}[]): LearningCounts {
  const counts: LearningCounts = {};
  for (const row of rows.slice(0, rowLimit)) {
    const category = row?.category;
    if (typeof category === 'string' && Object.hasOwn(labels, category)) {
      const key = category as Category;
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
}

export function learningPrompt(counts?: LearningCounts): string {
  if (!counts) return '';
  const summary = (Object.keys(labels) as Category[]).flatMap(key => {
    const count = counts[key];
    return typeof count === 'number' && Number.isInteger(count) && count > 0 && count <= rowLimit
      ? [`${labels[key]}: ${count}`] : [];
  });
  return summary.length ? `\nCategorias de prática recente (contagens, sem texto original): ${summary.join(', ')}. Use apenas para ajustar exercícios quando fizer sentido. Não invente lembranças nem afirme conhecer frases anteriores.` : '';
}

export async function loadLearningCounts({
  url, publicKey, accessToken, userId, timeoutMs = 600,
}: {url: string; publicKey: string; accessToken: string; userId: string; timeoutMs?: number}): Promise<LearningCounts | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(undefined); }, timeoutMs);
  });
  try {
    const client = createClient(url, publicKey, {
      auth: {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false},
      global: {headers: {Authorization: `Bearer ${accessToken}`}},
    });
    const read = async () => {
      const {data,error} = await client.from('catty_learning_memory')
        .select('category').eq('user_id',userId).order('created_at',{ascending:false})
        .limit(rowLimit).abortSignal(controller.signal);
      return error || !Array.isArray(data) ? undefined : summarizeLearningRows(data);
    };
    return await Promise.race([read(), timeout]);
  } catch {
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
