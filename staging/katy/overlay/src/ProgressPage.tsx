import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, CalendarDays, Flame, GraduationCap, Heart, Mic, Plus, Search, Trash2, MessageCircle, Sparkles, ChevronLeft, ChevronRight } from 'lucide-react';
import { CattyModal } from './CattyModal';
import type { AccountData, LearningCategory, LearningCorrection, MemoryItem } from './lib/catty/account-data';
import { filterMemory, learningCategories, recommendPractice, summarizeActivity } from './lib/catty/progress';
import './ProgressPage.css';

type Props = {
  account: AccountData | null;
  userId: string | null;
  level: string;
  error: string;
  notice: string;
  busy: boolean;
  loading: boolean;
  guest: boolean;
  visitCounts: { sent: number; received: number };
  onRetry: () => void;
  onPractice: () => void;
  onSignIn: () => void;
  onSave: (correction: LearningCorrection) => Promise<boolean>;
  onClear: () => Promise<boolean>;
};

const skills = ['Gramática', 'Vocabulário', 'Conversação', 'Compreensão'];

function Metric({ icon: Icon, value, label, detail, loading }: {
  icon: typeof Heart; value: string | number; label: string; detail?: string; loading?: boolean;
}) {
  return <div className="progress-metric">
    <span className="progress-icon"><Icon size={20} aria-hidden="true" /></span>
    <div className="progress-metric-label">{label}</div>
    {loading ? <span className="progress-skeleton" aria-label="Carregando" /> : <strong className="progress-value">{value}</strong>}
    {detail && <small>{detail}</small>}
  </div>;
}

function Activity({ account, loading }: Pick<Props, 'account' | 'loading'>) {
  const [period, setPeriod] = useState<7 | 30>(7);
  const activity = account ? summarizeActivity(account.completedSessions, period) : null;
  const maximum = Math.max(1, ...(activity?.days.map(day => day.count) ?? []));
  return <section className="progress-panel progress-activity" aria-labelledby="activity-title">
    <div className="progress-heading-row">
      <div><h2 id="activity-title">Sua atividade</h2><p>Sessões concluídas por dia</p></div>
      <div className="progress-segment" aria-label="Período de atividade">
        {([7, 30] as const).map(value => <button type="button" key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{value} dias</button>)}
      </div>
    </div>
    {activity ? <>
      <div className="progress-chart-total"><strong>{activity.total}</strong><span>{activity.total === 1 ? 'sessão neste período' : 'sessões neste período'}</span></div>
      <ol className={'progress-chart ' + (period === 30 ? 'progress-chart--dense' : '')} aria-label={`Atividade dos últimos ${period} dias: ${activity.total} sessões concluídas`}>
        {activity.days.map((day, index) => <li key={day.date} title={`${day.label}: ${day.count} ${day.count === 1 ? 'sessão' : 'sessões'}`}>
          <span className="progress-chart-column" aria-hidden="true"><span className="progress-chart-track"><span className="progress-chart-bar" style={{ height: `${day.count / maximum * 100}%` }} /></span><span className="progress-chart-number">{day.count}</span></span>
          <span className="progress-chart-date" aria-hidden="true">{period === 7 || index % 7 === 0 || index === period - 1 ? day.label : '\u00a0'}</span>
          <span className="progress-sr-only">{day.label}: {day.count} sessões</span>
        </li>)}
      </ol>
      {activity.total === 0 && <p className="progress-chart-note">Suas próximas sessões aparecerão aqui.</p>}
    </> : <div className="progress-activity-empty" role="status"><CalendarDays size={26} aria-hidden="true"/><p>{loading ? 'Carregando atividade…' : 'Histórico indisponível no momento.'}</p></div>}
  </section>;
}

function Skills() {
  return <section className="progress-panel progress-skills" aria-labelledby="skills-title">
    <h2 id="skills-title">Habilidades</h2><p>Avaliações de aprendizagem</p>
    <ul>{skills.map(skill => <li key={skill}><span>{skill}</span><span className="progress-skill-state">Sem avaliação</span></li>)}</ul>
    <p className="progress-footnote">O nível selecionado é uma preferência, não uma avaliação de proficiência.</p>
  </section>;
}

function Review({ memory, onClose }: { memory: MemoryItem[]; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const item = memory[index];
  if (!item) return null;
  return <CattyModal id="progress-review-title" title="Revisar correções" onClose={onClose}>
    <div className="progress-review">
      <p className="progress-review-count">{index + 1} de {memory.length} · {learningCategories[item.category]}</p>
      <p>Tente corrigir a frase antes de ver a resposta.</p>
      <div className="progress-review-prompt" lang="en">{item.original}</div>
      {revealed ? <div className="progress-review-answer" lang="en">{item.corrected}</div> : <button type="button" className="progress-primary" onClick={() => setRevealed(true)}>Mostrar correção</button>}
      <div className="progress-review-actions"><button className="progress-secondary" disabled={index === 0} onClick={() => { setIndex(index - 1); setRevealed(false); }}><ChevronLeft size={18}/>Anterior</button>
        <button className="progress-primary" onClick={() => { if (index === memory.length - 1) onClose(); else { setIndex(index + 1); setRevealed(false); } }}>{index === memory.length - 1 ? 'Concluir' : 'Próxima'}<ChevronRight size={18}/></button></div>
    </div>
  </CattyModal>;
}

export default function ProgressPage({ account, userId, level, error, notice, busy, loading, guest, visitCounts, onRetry, onPractice, onSignIn, onSave, onClear }: Props) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<LearningCategory | 'all'>('all');
  const [modal, setModal] = useState<'add' | 'clear' | 'review' | null>(null);
  const [modalError, setModalError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [visibleCount, setVisibleCount] = useState(12);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const memory = useMemo(() => account?.memory ?? [], [account]);
  const filtered = useMemo(() => filterMemory(memory, query, category), [memory, query, category]);
  const streak = account ? summarizeActivity(account.completedSessions, 7).streak : null;
  const close = () => { if (!pending.current) { setModal(null); setModalError(''); } };
  const open = (next: typeof modal) => { setModalError(''); setModal(next); };
  async function submit(action: () => Promise<boolean>) {
    if (pending.current || busy) return;
    pending.current = true; setSubmitting(true); setModalError('');
    try {
      if (await action()) { if (mounted.current) setModal(null); }
      else if (mounted.current) setModalError('Não foi possível concluir. Tente novamente.');
    } catch {
      if (mounted.current) setModalError('Não foi possível concluir. Tente novamente.');
    } finally {
      pending.current = false; if (mounted.current) setSubmitting(false);
    }
  }
  const hasAccount = Boolean(userId);
  const detail = hasAccount ? 'Sessões encerradas' : 'Disponível com conta';
  return <section className="progress-page" aria-labelledby="progress-title" aria-busy={loading}>
    <div className="progress-intro"><h1 id="progress-title">Seu progresso</h1><p>Pequenos passos, grandes conquistas.</p></div>
    {error && <div className="progress-feedback progress-feedback--error" role="alert"><span>{error}</span><button className="progress-secondary" disabled={busy || loading} onClick={onRetry}>Tentar novamente</button></div>}
    {notice && <p className="progress-feedback progress-feedback--success" role="status">{notice}</p>}
    {!hasAccount && <div className="progress-feedback"><span>{guest ? 'Modo visitante: o histórico não é salvo.' : 'Entre na sua conta para acompanhar a evolução e guardar correções.'}</span>{!guest && <button className="progress-secondary" onClick={onSignIn}>Entrar</button>}</div>}
    {guest && !hasAccount && <p className="progress-visit">Nesta visita: {visitCounts.sent} falas enviadas · {visitCounts.received} respostas da Catty</p>}
    <div className="progress-metrics">
      <Metric icon={MessageCircle} label="Sessões praticadas" value={account?.sessionCount ?? '—'} detail={detail} loading={loading}/>
      <Metric icon={GraduationCap} label="Nível selecionado" value={hasAccount && !account ? '—' : level} detail="Sua preferência" loading={loading}/>
      <Metric icon={Flame} label="Sequência de estudos" value={streak === null ? '—' : `${streak} ${streak === 1 ? 'dia' : 'dias'}`} detail="Dias consecutivos" loading={loading}/>
      <Metric icon={BookOpen} label="Correções salvas" value={account ? memory.length : '—'} detail="Memória de aprendizagem" loading={loading}/>
    </div>
    <div className="progress-analysis"><Activity account={account} loading={loading}/><Skills/></div>
    <section className="progress-recommendation" aria-labelledby="recommendation-title">
      <img src="/catty.png" alt="" draggable={false}/>
      <div><h2 id="recommendation-title"><Sparkles size={17} aria-hidden="true"/> Uma dica da Catty</h2><p>{account ? recommendPractice(memory, account.sessionCount) : 'Que tal praticarmos um pouco hoje? Vamos conversar em inglês no seu ritmo!'}</p></div>
      <button className="progress-primary" onClick={onPractice}><Mic size={19} aria-hidden="true"/>Praticar com a Catty<ArrowRight size={18} aria-hidden="true"/></button>
    </section>
    <section className="progress-panel progress-memory" aria-labelledby="memory-title">
      <div className="progress-heading-row progress-memory-header"><div><h2 id="memory-title">Memória de aprendizagem</h2><p>Revise as frases que você escolheu guardar.</p></div>
        {account && <div className="progress-memory-actions">{memory.length > 0 && <button className="progress-secondary" disabled={busy} onClick={() => open('review')}><BookOpen size={17}/>Revisar</button>}<button className="progress-primary" disabled={busy} onClick={() => open('add')}><Plus size={18}/>Nova correção</button></div>}
      </div>
      {account && memory.length > 0 && <>
        <div className="progress-filters"><label className="progress-search"><Search size={18} aria-hidden="true"/><input aria-label="Pesquisar correções" placeholder="Pesquisar correções" value={query} onChange={e => {setQuery(e.target.value); setVisibleCount(12);}}/></label>
          <select aria-label="Filtrar categoria" value={category} onChange={e => {setCategory(e.target.value as typeof category); setVisibleCount(12);}}><option value="all">Todas as categorias</option>{Object.entries(learningCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
        <p className="progress-result-count" role="status">{filtered.length} {filtered.length === 1 ? 'correção encontrada' : 'correções encontradas'}</p>
        <div className="progress-corrections">{filtered.slice(0, visibleCount).map(item => <article className="progress-correction" key={item.id}><span className="progress-category">{learningCategories[item.category]}</span><dl><dt>Frase original</dt><dd lang="en">{item.original}</dd><dt>Correção</dt><dd lang="en" className="progress-corrected">{item.corrected}</dd></dl></article>)}</div>
        {filtered.length > visibleCount && <button className="progress-secondary" onClick={() => setVisibleCount(count => count + 12)}>Mostrar mais correções</button>}
        {!filtered.length && <div className="progress-memory-empty"><Search size={28}/><strong>Nenhuma correção encontrada</strong><p>Experimente outra busca ou categoria.</p><button className="progress-secondary" onClick={() => {setQuery('');setCategory('all');}}>Limpar filtros</button></div>}
        <div className="progress-memory-footer"><button className="progress-delete" disabled={busy} onClick={() => open('clear')}><Trash2 size={16}/>Excluir memória</button></div>
      </>}
      {(!account || !memory.length) && <div className="progress-memory-empty"><span className="progress-empty-icon"><BookOpen size={28} aria-hidden="true"/></span><strong>{loading ? 'Carregando sua memória…' : account ? 'Sua memória começa aqui' : 'Memória indisponível'}</strong><p>{account ? 'Guarde correções durante suas conversas para revisá-las depois.' : hasAccount ? 'Tente carregar seus dados novamente.' : 'As correções são guardadas somente na sua conta.'}</p></div>}
    </section>
    {modal === 'add' && account && <CattyModal id="progress-add-title" title="Nova correção" onClose={close}><form className="catty-auth-form progress-form" onSubmit={event => {event.preventDefault(); const data = new FormData(event.currentTarget); const original = String(data.get('original') ?? '').trim(), corrected = String(data.get('corrected') ?? '').trim(); if (!original || !corrected) {setModalError('Preencha as duas frases.');return;} void submit(() => onSave({original, corrected, category: String(data.get('category')) as LearningCategory}));}}>
      <label>Frase original<input name="original" required maxLength={160} placeholder="Ex.: I go yesterday" disabled={submitting}/></label><label>Correção<input name="corrected" required maxLength={160} placeholder="Ex.: I went yesterday" disabled={submitting}/></label><label>Categoria<select name="category" disabled={submitting}>{Object.entries(learningCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {modalError && <p role="alert" className="progress-modal-error">{modalError}</p>}<button className="progress-primary" type="submit" disabled={busy || submitting}>{submitting ? 'Guardando…' : 'Guardar correção'}</button></form></CattyModal>}
    {modal === 'clear' && account && <CattyModal id="progress-clear-title" title="Excluir memória?" onClose={close}><div className="progress-confirm"><p>As {memory.length} correções guardadas nesta conta serão apagadas permanentemente. Suas preferências e sessões praticadas não serão alteradas.</p>{modalError && <p role="alert" className="progress-modal-error">{modalError}</p>}<div className="progress-review-actions"><button className="progress-secondary" disabled={submitting} onClick={close}>Cancelar</button><button className="progress-danger" disabled={busy || submitting} onClick={() => void submit(onClear)}>{submitting ? 'Excluindo…' : 'Confirmar exclusão'}</button></div></div></CattyModal>}
    {modal === 'review' && memory.length > 0 && <Review memory={memory} onClose={close}/>}
  </section>;
}
