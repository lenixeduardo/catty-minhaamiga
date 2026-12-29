import type { LearningCorrection } from './lib/catty/account-data';

export type ChatLine = { who: 'Catty' | 'Você'; text: string };

export const SESSION_MAX_SECONDS = 600;
export const SESSION_WARNING_SECONDS = 540;

export function formatSessionTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function friendlyMicError(error: unknown): { message: string; offerTextFallback: boolean } {
  const name = error instanceof Error ? error.name : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission denied|denied/i.test(msg)) {
    return {
      message: 'Permissão do microfone bloqueada. Libere o microfone no cadeado do navegador ou continue só por texto.',
      offerTextFallback: true,
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /requested device not found/i.test(msg)) {
    return {
      message: 'Nenhum microfone foi encontrado neste aparelho. Você pode praticar normalmente no modo só texto.',
      offerTextFallback: true,
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      message: 'O microfone parece estar em uso por outro aplicativo. Feche o outro app ou continue só por texto.',
      offerTextFallback: true,
    };
  }
  if (/microfone indisponível|getUserMedia/i.test(msg)) {
    return {
      message: 'Microfone indisponível neste navegador/conexão. Use HTTPS ou continue praticando só por texto.',
      offerTextFallback: true,
    };
  }
  return {
    message: error instanceof Error && msg ? msg : 'Erro ao conectar.',
    offerTextFallback: false,
  };
}

function clampText(value: string, max = 160): string {
  const compact = value.replace(/\s+/g, ' ').trim();
  const chars = [...compact];
  if (chars.length <= max) return compact;
  return chars.slice(0, max - 1).join('').trimEnd() + '…';
}

export function extractQuickCorrection(
  lines: readonly ChatLine[],
  cattyIndex: number
): LearningCorrection | null {
  const target = lines[cattyIndex];
  if (!target || target.who !== 'Catty') return null;
  const corrected = clampText(target.text, 160);
  if (!corrected) return null;

  let original = '';
  for (let i = cattyIndex - 1; i >= 0; i--) {
    if (lines[i].who === 'Você' && lines[i].text.trim()) {
      original = clampText(lines[i].text, 160);
      break;
    }
  }
  if (!original) original = 'Nota da conversa';

  return {
    original,
    corrected,
    category: 'grammar',
  };
}
