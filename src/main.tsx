import React,{useEffect,useRef,useState} from 'react';
import{createRoot}from'react-dom/client';
import{createClient}from'@supabase/supabase-js';
import{Mic,MicOff,Square,Settings,Home,ChartNoAxesColumn,User,UserPlus,ArrowUp,Volume2,X,Heart,LogOut}from'lucide-react';
import './style.css';
import CattyLanding from './landing/CattyLanding';
import {GeminiVoice} from './gemini-live';
import {CattySpeechBubble} from './CattySpeechBubble';
import InstallApp from './InstallApp';
import {registerCattyPwa} from './pwa';
import {CattyAuth} from './CattyAuth';
import {CattyModal} from './CattyModal';
import {isRecoveryReturnUrl,type AuthMode} from './auth-validation';
const url=import.meta.env.VITE_SUPABASE_URL,key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const recoveryReturn=isRecoveryReturnUrl(window.location.hash,window.location.search);
const supabase=url&&key?createClient(url,key):null;
type Line={who:'Catty'|'Você',text:string};function App(){const[status,setStatus]=useState('Pronta para começar');const[level,setLevel]=useState('A1');const[toneLevel,setToneLevel]=useState<0|1|2>(()=>{try{const v=localStorage.getItem('catty-tone');if(v==='0')return 0;if(v==='2')return 2;return 1;}catch{return 1;}});const[active,setActive]=useState(false);const[talking,setTalking]=useState(false);const[muted,setMuted]=useState(false);const[lines,setLines]=useState<Line[]>([]);const[error,setError]=useState('');const voice=useRef<GeminiVoice|null>(null);const starting=useRef(false);const [connecting,setConnecting]=useState(false);const sessionId=useRef<string|null>(null);const [userId,setUserId]=useState<string|null>(null);const [userEmail,setUserEmail]=useState<string|null>(null);const [listening,setListening]=useState(false);const [thinking,setThinking]=useState(false);
const [view,setView]=useState<'home'|'progress'|'profile'>('home');
const [settingsOpen,setSettingsOpen]=useState(false);
const [authOpen,setAuthOpen]=useState(false);
const [authMode,setAuthMode]=useState<AuthMode>('login');
const [recovery,setRecovery]=useState(false);
const [loginRequired,setLoginRequired]=useState(false);
const [authNotice,setAuthNotice]=useState('');
const [draft,setDraft]=useState('');
const [speechText,setSpeechText]=useState('');
const messagesEnd=useRef<HTMLDivElement|null>(null);
useEffect(()=>{const messages=messagesEnd.current?.parentElement;if(messages)messages.scrollTop=messages.scrollHeight},[lines]);
const [guestMode,setGuestMode]=useState(false);
const [accessReady,setAccessReady]=useState(false);
useEffect(()=>{
 let cancelled=false;
 void fetch('/api/auth-check').then(async response=>response.ok&&(await response.json()).guest_mode===true)
 .then(enabled=>{if(!cancelled)setGuestMode(enabled)})
 .catch(()=>{})
 .finally(()=>{if(!cancelled)setAccessReady(true)});
 return()=>{cancelled=true};
},[]);
useEffect(()=>{
 if(!supabase)return;
 const {data:listener}=supabase.auth.onAuthStateChange((event,session)=>{
  setUserId(session?.user?.id||null);
  setUserEmail(session?.user?.email||null);
  if(session?.user?.id)setLoginRequired(false);
  if(event==='PASSWORD_RECOVERY'||(event==='INITIAL_SESSION'&&recoveryReturn&&session)){
   setRecovery(true);setAuthMode('new-password');setAuthOpen(true);
  }
 });
 void supabase.auth.getSession().then(({data})=>{
  setUserId(data.session?.user?.id||null);
  setUserEmail(data.session?.user?.email||null);
  if(recoveryReturn&&data.session){setRecovery(true);setAuthMode('new-password');setAuthOpen(true);}
 });
 return()=>listener.subscription.unsubscribe();
},[]);

const stop=()=>{starting.current=false;setConnecting(false);if(supabase&&sessionId.current){void supabase.from('practice_sessions').update({ended_at:new Date().toISOString()}).eq('id',sessionId.current);sessionId.current=null;}voice.current?.close();voice.current=null;setActive(false);setMuted(false);setTalking(false);setListening(false);setThinking(false);setStatus('Sessão encerrada')};useEffect(()=>()=>stop(),[]);
const start=async()=>{if(starting.current||voice.current)return;starting.current=true;setConnecting(true);setError('');setLoginRequired(false);setStatus('Conectando ao Gemini…');let current:GeminiVoice|null=null;try{
 if(!navigator.onLine)throw Error('Você está offline. Conecte-se à internet para conversar com a Catty.');
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Microfone indisponível: use HTTPS ou localhost.');
 current=new GeminiVoice({ready:()=>{if(voice.current!==current)return;starting.current=false;setConnecting(false);setActive(true);setListening(true);setThinking(false);setStatus('Catty está ouvindo')},transcript:(who,text)=>{setLines(v=>{const last=v.at(-1);return last?.who===who?[...v.slice(0,-1),{who,text:last.text+text}]:[...v,{who,text}]});if(who==='Você'){setListening(false);setThinking(true);setStatus('Catty pensando...')}else if(who==='Catty'){setThinking(false);setListening(true);setStatus('Catty está ouvindo')}},talking:(v)=>{setTalking(v);if(v){setThinking(false);setListening(false);setStatus('Catty está falando')}else if(voice.current){setListening(true);setStatus('Catty está ouvindo')}},closed:stop,error:message=>{stop();setError(message);setStatus('Não conectada')}});voice.current=current;
 let auth:{session:{access_token:string,user:{id:string}}|null}={session:null};if(!guestMode){if(!supabase)throw Error('Configure o Supabase para iniciar.');const result=await supabase.auth.getSession();auth=result.data;if(!auth.session?.access_token){setLoginRequired(true);throw Error('Faça login antes de conversar.');}}
 try{localStorage.setItem('catty-tone',String(toneLevel));}catch{}
 const response=await fetch('/api/realtime-token',{method:'POST',headers:{'Content-Type':'application/json',...(!guestMode?{Authorization:`Bearer ${auth.session!.access_token}`}:{})},body:JSON.stringify({level,toneLevel})});const payload=await response.json();if(!response.ok||!payload.value)throw Error(payload.error||'Não foi possível conectar ao Gemini.');
 if(voice.current!==current)return;
 if(!guestMode&&supabase&&auth.session){const {data:saved,error:saveError}=await supabase.from('practice_sessions').insert({user_id:auth.session!.user.id}).select('id').single();if(saveError)throw Error('Não foi possível salvar a sessão: '+saveError.message);if(voice.current!==current){void supabase.from('practice_sessions').update({ended_at:new Date().toISOString()}).eq('id',saved.id);return}sessionId.current=saved.id;}
 if(voice.current===current)await current.start(payload.value);
 }catch(e){if(voice.current===current){stop();setError(e instanceof Error?e.message:'Erro ao conectar');setStatus('Não conectada')}}};
const toggleMute=()=>{const next=!muted;voice.current?.setMuted(next);setMuted(next)};
const openAuth=(mode:AuthMode='login')=>{setError('');setLoginRequired(false);setAuthNotice('');setRecovery(false);setAuthMode(mode);setAuthOpen(true)};
const clearRecoveryHash=()=>{if(isRecoveryReturnUrl(window.location.hash,window.location.search))window.history.replaceState(null,'',window.location.pathname)};
const closeAuth=(notice?:string)=>{clearRecoveryHash();setAuthOpen(false);setRecovery(false);if(notice)setAuthNotice(notice)};
const cancelRecovery=()=>{clearRecoveryHash();void supabase?.auth.signOut();setRecovery(false);setAuthOpen(false)};
const signOut=()=>{void supabase?.auth.signOut();setAuthNotice('')};
const sendText=(event:React.FormEvent)=>{event.preventDefault();const text=draft.trim();if(!text||!active||!voice.current)return;voice.current.sendText(text);setLines(v=>[...v,{who:'Você',text}]);setDraft('')};
return <main className={active||lines.length?'has-conversation':''}>
<header><a className="brand" href="#" aria-label="Catty minhaAmiga" onClick={e=>{e.preventDefault();setView('home')}}><strong>Catty<Heart fill="currentColor" size={20}/></strong><span>minhaAmiga</span></a><div className="header-actions">{accessReady&&!guestMode&&!userId?<button type="button" className="header-login-button" onClick={()=>openAuth('login')}><User size={16}/>Entrar</button>:<span className="access-label">{guestMode?'Modo visitante':userId?'Conectada':'English by voice'}</span>}<InstallApp/><button className="icon-button" aria-label="Configurações" onClick={()=>setSettingsOpen(true)}><Settings size={23}/></button></div></header>

{view==='home'?<div className="conversation-layout"><section className="companion" aria-label="Conversa com Catty"><div className="welcome-bubble"><p>{active?(talking?'Ouvindo a Catty...':thinking?'Catty pensando...':listening?'Catty está ouvindo. Pode falar!':"Tô aqui. Pode falar!"):(lines.length?'Bora continuar a conversa?':'Bora praticar inglês?')}<br/>{active?(talking?'Fala depois que ela terminar.':thinking?'Um instante...':listening?'Uma frase de cada vez.':"Tô aqui."):(lines.length?'Fala alguma coisa aí.':'Fala alguma coisa aí.')}</p><Volume2 size={20} aria-hidden="true"/></div><div className={'cat-scene '+(talking?'is-speaking':thinking?'is-thinking':listening&&active?'is-listening':'')} aria-live="polite"><img src="/catty.png" alt="Catty, gatinha de pelagem creme e olhos castanhos com uma coleira de coração" draggable={false}/><div className="cat-status"><span className={'status-dot '+(talking?'speaking':thinking?'thinking':listening&&active?'listening':'idle')}/><span>{connecting?'Conectando...':talking?'Falando':thinking?'Pensando':listening&&active?'Ouvindo':'Pronta'}</span></div></div><div className="voice-controls"><div className="control-row"><button className="icon-button secondary-control" aria-label={muted?'Ativar microfone':'Silenciar microfone'} disabled={!active} onClick={toggleMute}>{muted?<MicOff/>:<Mic/>}</button><button className={'record-button '+(active?'recording':'')} disabled={!accessReady||connecting} onClick={active?stop:start} aria-label={active?'Encerrar conversa':'Começar conversa'}>{active?<Square fill="currentColor" size={28}/>:<Mic size={35}/>}</button><button className="icon-button secondary-control" aria-label="Configurar nível de inglês" onClick={()=>setSettingsOpen(true)}><Settings size={22}/></button></div><p className="control-caption">{connecting?'Conectando…':active?'Toque para encerrar':'Toque para falar'}<span>{active?status:'(em inglês)'}</span></p><p className="connection-state" role="status"><i className={active?'online':''}/>{accessReady?status:'Preparando a Catty…'}</p></div></section><section className="chat" aria-label="Conversa e transcrição"><div className="chat-header"><img src="/catty.png" alt=""/><div><h1>Catty <span className={active?'online-dot':'offline-dot'}/></h1><p>{active?'Online · ouvindo você':'Sua amiga para praticar inglês'}</p></div><span className="level-badge">{level}</span></div><div className="messages" aria-live="polite">{lines.length?lines.map((line,index)=><div className={'message '+(line.who==='Você'?'from-user':'from-catty')} key={index}>{line.who==='Catty'&&<img src="/catty.png" alt=""/>}<div><span className="speaker">{line.who}</span><p>{line.text}</p></div></div>):<div className="chat-empty"><Heart size={26}/><h2>Uma conversa de cada vez.</h2><p>Toque no microfone para começar.<br/>Suas falas e as respostas da Catty aparecem aqui.</p><span>English + Português · Sem filtro · 18+</span></div>}<div ref={messagesEnd}/></div><form className="composer" onSubmit={sendText}><Mic size={22}/><input aria-label="Mensagem para Catty" placeholder={active?'Fale ou escreva em inglês…':'Inicie a conversa para escrever…'} value={draft} disabled={!active} onChange={e=>setDraft(e.target.value)}/><button aria-label="Enviar mensagem" disabled={!active||!draft.trim()}><ArrowUp size={23}/></button></form></section></div>:<section className="information"><h1>{view==='progress'?'Seu progresso':'Seu perfil'}</h1>{view==='progress'?<><p>O que você praticou nesta visita.</p><div className="stats"><div><strong>{lines.filter(l=>l.who==='Você').length}</strong><span>Falas enviadas</span></div><div><strong>{lines.filter(l=>l.who==='Catty').length}</strong><span>Respostas da Catty</span></div><div><strong>{level}</strong><span>Nível selecionado</span></div></div><p>O histórico do modo visitante dura somente enquanto esta página estiver aberta.</p></>:<><p>{guestMode?'Você está no modo visitante. Pode conversar sem criar uma conta.':userId?`Sua conta está conectada${userEmail?` (${userEmail})`:''}.`:'Entre na sua conta ou faça seu cadastro para conversar com a Catty.'}</p>{!guestMode&&(userId?<button type="button" className="text-button" onClick={signOut}><LogOut size={18}/> Sair da conta</button>:<div className="profile-auth-actions"><button type="button" className="text-button" onClick={()=>openAuth('login')}><User size={18}/> Entrar</button><button type="button" className="catty-secondary-button" onClick={()=>openAuth('register')}><UserPlus size={18}/> Criar conta</button><button type="button" className="catty-link-button" onClick={()=>openAuth('recover')}>Esqueci minha senha</button></div>)}<p>English + Português · Conversação em tempo real.</p></>}</section>}

{authNotice&&<div className="auth-banner" role="status"><span>{authNotice}</span><button type="button" aria-label="Fechar aviso" onClick={()=>setAuthNotice('')}><X size={18}/></button></div>}
{error&&<div className="error" role="alert"><span>{error}</span><div className="error-actions">{loginRequired&&<button type="button" className="text-button" onClick={()=>openAuth('login')}>Entrar</button>}<button type="button" aria-label="Fechar aviso" onClick={()=>{setError('');setLoginRequired(false)}}><X size={18}/></button></div></div>}
<nav aria-label="Navegação principal">{([{id:'home',label:'Início',Icon:Home},{id:'progress',label:'Progresso',Icon:ChartNoAxesColumn},{id:'profile',label:'Perfil',Icon:User}] as const).map(({id,label,Icon})=><button key={id} className={view===id?'selected':''} aria-current={view===id?'page':undefined} onClick={()=>setView(id)}><Icon size={23}/><span>{label}</span></button>)}</nav>
{authOpen&&<CattyAuth supabase={supabase} initialMode={authMode} recovery={recovery} onClose={closeAuth} onCancelRecovery={cancelRecovery}/>}
{settingsOpen&&<CattyModal id="settings-title" title="Do seu jeito" onClose={()=>setSettingsOpen(false)}><label htmlFor="level">Nível de inglês</label><select id="level" value={level} disabled={active} onChange={e=>setLevel(e.target.value)}>{['A1','A2','B1','B2','C1','C2'].map(v=><option key={v}>{v}</option>)}</select>
<label htmlFor="tone">Intensidade da Catty</label><select id="tone" value={toneLevel} disabled={active} onChange={e=>{const v=Number(e.target.value) as 0|1|2;setToneLevel(v);try{localStorage.setItem('catty-tone',String(v));}catch{}}}><option value={0}>Leve (mais didática)</option><option value={1}>Padrão (irônica e divertida)</option><option value={2}>Sem filtro (mais debochada)</option></select>
<p>Personalidade: dá pra controlar aqui. Também dá pra pedir "pega mais leve" por voz.</p><p>Áudio processado em tempo real. Não gravado neste MVP. A IA pode cometer erros.</p><button className="text-button" onClick={()=>setSettingsOpen(false)}>Pronto</button></CattyModal>}
</main>};createRoot(document.getElementById('root')!).render(window.location.pathname.replace(/\/$/, '') === '/landing' ? <CattyLanding appUrl='/' /> : <App/>);

registerCattyPwa();
