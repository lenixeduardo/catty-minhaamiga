import type { LearningCategory, MemoryItem } from './account-data';

export const learningCategories: Record<LearningCategory, string> = {
  grammar: 'Gramática', vocabulary: 'Vocabulário', pronunciation: 'Pronúncia', other: 'Outro',
};

export type CompletedSession = { ended_at: string };
export type ActivityDay = { date: string; label: string; count: number };

// Use calendar dates in the learner's current timezone, not UTC or 24-hour intervals.
function localDateKey(date: Date): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12);
}

export function summarizeActivity(sessions: readonly CompletedSession[], period: 7 | 30, now = new Date()) {
  const today = localDateKey(now);
  const counts = new Map<string, number>();
  for (const session of sessions) {
    const date = new Date(session.ended_at);
    if (!Number.isFinite(date.getTime()) || date.getTime() > now.getTime()) continue;
    const key = localDateKey(date);
    if (key <= today) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const days: ActivityDay[] = Array.from({ length: period }, (_, index) => {
    const date = daysBefore(now, period - index - 1);
    const key = localDateKey(date);
    return { date: key, label: date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), count: counts.get(key) ?? 0 };
  });
  // Keep yesterday's streak until the current local day ends.
  let offset = counts.has(today) ? 0 : 1;
  let streak = 0;
  while (counts.has(localDateKey(daysBefore(now, offset)))) {
    streak++;
    offset++;
  }
  return { days, streak, total: days.reduce((sum, day) => sum + day.count, 0) };
}

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

export function filterMemory(memory: readonly MemoryItem[], query: string, category: LearningCategory | 'all') {
  const term = normalize(query);
  return memory.filter(item => (category === 'all' || item.category === category) &&
    (!term || normalize([item.original, item.corrected, learningCategories[item.category]].join(' ')).includes(term)));
}

export function recommendPractice(memory: readonly MemoryItem[], sessionCount: number) {
  if (!sessionCount && !memory.length) return 'Vamos conversar um pouquinho em inglês e descobrir juntos o que você quer praticar?';
  const categories = Object.keys(learningCategories) as LearningCategory[];
  const counts = categories.map(category => ({ category, count: memory.filter(item => item.category === category).length }));
  const top = counts.reduce((best, current) => current.count > best.count ? current : best);
  if (top.count && top.category !== 'other') return `Você guardou correções de ${learningCategories[top.category].toLocaleLowerCase('pt-BR')}. Que tal revisitá-las e usar o que aprendeu na próxima conversa?`;
  return 'Uma conversa de cada vez! Continue praticando e guarde as correções que quiser rever.';
}
