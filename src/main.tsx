import React,{Suspense,useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import{createRoot}from'react-dom/client';
import{createClient}from'@supabase/supabase-js';
import{Mic,MicOff,Square,Settings,Home,ChartNoAxesColumn,User,UserPlus,ArrowUp,Volume2,X,Heart,LogOut,MessageSquare,BookmarkPlus,Check,RefreshCw}from'lucide-react';
import './style.css';
import CattyLanding from './landing/CattyLanding';
import {GeminiVoice} from './gemini-live';
import {decayLipSyncFrame,type LipSyncFrame} from './audio-lipsync';
import type {CattyAvatarState} from './avatar/catty-rig-state';
import {CattySpeechBubble} from './CattySpeechBubble';
import InstallApp from './InstallApp';
import {registerCattyPwa} from './pwa';
import {CattyAuth} from './CattyAuth';
import {CattyModal} from './CattyModal';
import ProgressPage from './ProgressPage';
import {isRecoveryReturnUrl,type AuthMode} from './auth-validation';
import {
  claimUsername,
  clearLearningMemory,
  getAccountData,
  saveAccountPreferences,
  saveLearningCorrection,
  type LearningCorrection,
} from './lib/catty/account-data';
import {
  extractQuickCorrection,
  formatSessionTimer,
  friendlyMicError,
  SESSION_MAX_SECONDS,
  SESSION_WARNING_SECONDS,
  type ChatLine,
} from './session-helpers';

const Catty3DScene=React.lazy(()=>import('./avatar/Catty3DScene'));
const url=import.meta.env.VITE_SUPABASE_URL,key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const cattyModelUrl=(import.meta.env.VITE_CATTY_MODEL_URL as string|undefined)?.trim()||undefined;
const recoveryReturn=isRecoveryReturnUrl(window.location.hash,window.location.search);
const supabase=url&&key?createClient(url,key):null;

function App(){
const[status,setStatus]=useState('Pronta para começar');
const[level,setLevel]=useState('A1');
const[toneLevel,setToneLevel]=useState<0|1|2>(()=>{try{const v=localStorage.getItem('catty-tone');if(v==='0')return 0;if(v==='2')return 2;return 1;}catch{return 1;}});
const[avatarMode,setAvatarMode]=useState<'3d'|'2d'>(()=>{try{return localStorage.getItem('catty-avatar-mode')==='2d'?'2d':'3d';}catch{return '3d';}});
const[active,setActive]=useState(false);
const[textOnly,setTextOnly]=useState(false);
const[talking,setTalking]=useState(false);
const[muted,setMuted]=useState(false);
const[lines,setLines]=useState<ChatLine[]>([]);
const[savedLines,setSavedLines]=useState<Record<number,boolean>>({});
const[error,setError]=useState('');
const[offerTextFallback,setOfferTextFallback]=useState(false);
const[canReconnect,setCanReconnect]=useState(false);
const voice=useRef<GeminiVoice|null>(null);
const starting=useRef(false);
const lastTextOnly=useRef(false);
const [connecting,setConnecting]=useState(false);
const sessionId=useRef<string|null>(null);
const sessionReady=useRef(false);
const [sessionSeconds,setSessionSeconds]=useState(0);
const [userId,setUserId]=useState<string|null>(null);
const [userEmail,setUserEmail]=useState<string|null>(null);
const [listening,setListening]=useState(false);
const [thinking,setThinking]=useState(false);
const [view,setView]=useState<'home'|'progress'|'profile'>('home');
const [settingsOpen,setSettingsOpen]=useState(false);
const [privacyOpen,setPrivacyOpen]=useState(false);
const [authOpen,setAuthOpen]=useState(false);
const [authMode,setAuthMode]=useState<AuthMode>('login');
const [recovery,setRecovery]=useState(false);
const [loginRequired,setLoginRequired]=useState(false);
const [authNotice,setAuthNotice]=useState('');
const [account,setAccount]=useState<Awaited<ReturnType<typeof getAccountData>>|null>(null);
const [accountError,setAccountError]=useState('');
const [accountBusy,setAccountBusy]=useState(false);
const [accountNotice,setAccountNotice]=useState('');
const [accountLoading,setAccountLoading]=useState(false);
const accountMutation=useRef(false);
const accountRead=useRef(0);
const activeOwner=useRef<string|null>(null);
const scope=useRef(0);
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

useEffect(()=>{
 if(!active)return;
 setSessionSeconds(0);
 const timer=setInterval(()=>setSessionSeconds(s=>s+1),1000);
 return()=>clearInterval(timer);
},[active]);

const refreshAccount=async(owner:string,version:number):Promise<'loaded'|'failed'|'superseded'>=>{
 if(!supabase||scope.current!==version||activeOwner.current!==owner)return 'superseded';
 const request=++accountRead.current;
 setAccountLoading(true);setAccountError('');
 try{
  const data=await getAccountData(supabase,owner);
  if(scope.current!==version||accountRead.current!==request)return 'superseded';
  setAccount(data);setLevel(data.level);setToneLevel(data.tone);
  return 'loaded';
 }catch{
  if(scope.current!==version||accountRead.current!==request)return 'superseded';
  setAccountError('Não foi possível carregar seu progresso. Verifique a conexão e tente novamente.');
  return 'failed';
 }finally{if(scope.current===version&&accountRead.current===request)setAccountLoading(false);}
};

const finishPractice=async(id:string,owner:string,version:number)=>{
 if(!supabase||scope.current!==version||activeOwner.current!==owner)return;
 try{
  const {error:endError}=await supabase.from('practice_sessions').update({ended_at:new Date().toISOString()}).eq('id',id).eq('user_id',owner);
  if(scope.current!==version)return;
  if(endError){setAccountError('Não foi possível registrar o encerramento da prática.');return;}
  await refreshAccount(owner,version);
 }catch{if(scope.current===version)setAccountError('Verifique a conexão para atualizar seu progresso.');}
};

const stop=()=>{
 starting.current=false;setConnecting(false);
 const id=sessionId.current,owner=activeOwner.current,version=scope.current,ready=sessionReady.current;
 sessionId.current=null;sessionReady.current=false;
 if(id&&owner&&ready)void finishPractice(id,owner,version);
 voice.current?.close();voice.current=null;
 setActive(false);setTextOnly(false);setMuted(false);setTalking(false);setListening(false);setThinking(false);setSpeechText('');setStatus('Sessão encerrada');
};
useEffect(()=>()=>stop(),[]);

useLayoutEffect(()=>{
 if(activeOwner.current===userId)return;
 sessionId.current=null;sessionReady.current=false;activeOwner.current=userId;scope.current++;
 stop();setStatus('Pronta para começar');setAccount(null);setAccountError('');setAccountNotice('');setAccountBusy(false);accountMutation.current=false;accountRead.current++;setAccountLoading(false);setPrivacyOpen(false);setLines([]);setSavedLines({});setDraft('');setSpeechText('');setLevel('A1');setToneLevel(1);
},[userId]);

useEffect(()=>{
 if(!supabase||!userId)return;
 void refreshAccount(userId,scope.current);
 return()=>{accountRead.current++;};
},[userId]);

const updateAccount=async(action:()=>Promise<unknown>,message:string):Promise<boolean>=>{
 if(!userId||!supabase||accountMutation.current)return false;
 const version=scope.current;
 accountMutation.current=true;
 setAccountBusy(true);setAccountError('');setAccountNotice('');
 try{
  await action();
  if(scope.current!==version)return false;
  setAccountNotice(message);
  const refreshed=await refreshAccount(userId,version);
  if(scope.current===version&&refreshed==='failed'){setAccount(null);setAccountError('Alteração salva, mas não foi possível atualizar o progresso. Tente carregar novamente.');}
  return true;
 }catch{
  if(scope.current===version)setAccountError('Não foi possível salvar. Confira a conexão e tente novamente.');
  return false;
 }finally{if(scope.current===version){accountMutation.current=false;setAccountBusy(false);}}
};

const setPreferences=(nextLevel:string,nextTone:0|1|2)=>{
 setLevel(nextLevel);setToneLevel(nextTone);
 try{localStorage.setItem('catty-tone',String(nextTone));}catch{}
 if(userId&&supabase){const client=supabase;void updateAccount(()=>saveAccountPreferences(client,userId,{level:nextLevel,tone:nextTone}),'Preferências salvas.');}
};

const addCorrection=(correction:LearningCorrection)=>{
 if(!supabase||!userId)return Promise.resolve(false);
 const client=supabase;
 return updateAccount(()=>saveLearningCorrection(client,userId,correction),'Correção salva na sua memória.');
};

const clearMemory=()=>{
 if(!supabase||!userId)return Promise.resolve(false);
 const client=supabase;
 return updateAccount(()=>clearLearningMemory(client,userId),'Memória excluída.');
};

const saveLineCorrection=async(index:number)=>{
 if(savedLines[index]||!userId||!supabase)return;
 const extracted=extractQuickCorrection(lines,index);
 if(!extracted)return;
 const ok=await addCorrection(extracted);
 if(ok)setSavedLines(prev=>({...prev,[index]:true}));
};

const start=async(options?:{textOnly?:boolean})=>{
 if(starting.current||voice.current)return;
 const useTextOnly=Boolean(options?.textOnly);
 lastTextOnly.current=useTextOnly;
 starting.current=true;setConnecting(true);setError('');setLoginRequired(false);setOfferTextFallback(false);setCanReconnect(false);setSpeechText('');setStatus('Conectando ao Gemini…');
 let current:GeminiVoice|null=null;
 try{
  if(!navigator.onLine)throw Error('Você está offline. Conecte-se à internet para conversar com a Catty.');
  if(!useTextOnly&&!navigator.mediaDevices?.getUserMedia)throw Error('Microfone indisponível: use HTTPS ou localhost.');
  current=new GeminiVoice({
   speech:(text)=>{if(voice.current===current)setSpeechText(text)},
   ready:()=>{
    if(voice.current!==current)return;
    starting.current=false;sessionReady.current=true;setConnecting(false);setActive(true);setTextOnly(useTextOnly);setListening(!useTextOnly);setThinking(false);setStatus(useTextOnly?'Modo só texto ativo':'Catty está ouvindo');
   },
   transcript:(who,text)=>{
    setLines(v=>{const last=v.at(-1);return last?.who===who?[...v.slice(0,-1),{who,text:last.text+text}]:[...v,{who,text}]});
    if(who==='Você'){setListening(false);setThinking(true);setStatus('Catty pensando...')}
    else if(who==='Catty'){setThinking(false);setListening(!useTextOnly);setStatus(useTextOnly?'Modo só texto ativo':'Catty está ouvindo')}
   },
   talking:(v)=>{
    setTalking(v);
    if(v){setThinking(false);setListening(false);setStatus('Catty está falando')}
    else if(voice.current){setListening(!useTextOnly);setStatus(useTextOnly?'Modo só texto ativo':'Catty está ouvindo')}
   },
   turnEnded:(interrupted)=>{if(interrupted&&voice.current===current)setSpeechText('')},
   closed:stop,
   error:message=>{stop();setError(message);setCanReconnect(true);setStatus('Não conectada')},
  });
  voice.current=current;
  let auth:{session:{access_token:string,user:{id:string}}|null}={session:null};
  if(!guestMode){
   if(!supabase)throw Error('Configure o Supabase para iniciar.');
   const result=await supabase.auth.getSession();auth=result.data;
   if(!auth.session?.access_token){setLoginRequired(true);throw Error('Faça login antes de conversar.');}
  }
  try{localStorage.setItem('catty-tone',String(toneLevel));}catch{}
  const response=await fetch('/api/realtime-token',{method:'POST',headers:{'Content-Type':'application/json',...(!guestMode?{Authorization:`Bearer ${auth.session!.access_token}`}:{})},body:JSON.stringify({level,toneLevel})});
  const payload=await response.json().catch(()=>null);
  if(!response.ok||!payload?.value)throw Error(payload?.error||'Não foi possível conectar ao servidor da Catty. Tente novamente em instantes.');
  if(voice.current!==current)return;
  if(!guestMode&&supabase&&auth.session){
   const {data:saved,error:saveError}=await supabase.from('practice_sessions').insert({user_id:auth.session!.user.id}).select('id').single();
   if(saveError)throw Error('Não foi possível salvar a sessão: '+saveError.message);
   if(voice.current!==current){void supabase.from('practice_sessions').update({ended_at:new Date().toISOString()}).eq('id',saved.id);return}
   sessionId.current=saved.id;
  }
  if(voice.current===current)await current.start(payload.value,{textOnly:useTextOnly});
 }catch(e){
  if(voice.current===current){
   stop();
   const friendly=useTextOnly?{message:e instanceof Error?e.message:'Erro ao conectar',offerTextFallback:false}:friendlyMicError(e);
   setError(friendly.message);
   setOfferTextFallback(friendly.offerTextFallback);
   setStatus('Não conectada');
  }
 }
};

const toggleMute=()=>{if(textOnly)return;const next=!muted;voice.current?.setMuted(next);setMuted(next)};
const openAuth=(mode:AuthMode='login')=>{setError('');setLoginRequired(false);setOfferTextFallback(false);setCanReconnect(false);setAuthNotice('');setRecovery(false);setAuthMode(mode);setAuthOpen(true)};
const clearRecoveryHash=()=>{if(isRecoveryReturnUrl(window.location.hash,window.location.search))window.history.replaceState(null,'',window.location.pathname)};
const closeAuth=(notice?:string)=>{clearRecoveryHash();setAuthOpen(false);setRecovery(false);if(notice)setAuthNotice(notice)};
const cancelRecovery=()=>{clearRecoveryHash();void supabase?.auth.signOut();setRecovery(false);setAuthOpen(false)};
const signOut=()=>{void supabase?.auth.signOut();setAuthNotice('')};
const sendText=(event:React.FormEvent)=>{event.preventDefault();const text=draft.trim();if(!text||!active||!voice.current)return;voice.current.sendText(text);setLines(v=>[...v,{who:'Você',text}]);setDraft('')};

const sampleLipSync=useCallback((deltaSec:number,out:LipSyncFrame):LipSyncFrame=>{
 if(voice.current)return voice.current.sampleLipSync(deltaSec,out);
 return decayLipSyncFrame(out,deltaSec);
},[]);
const updateAvatarMode=(next:'3d'|'2d')=>{setAvatarMode(next);try{localStorage.setItem('catty-avatar-mode',next);}catch{}};
const avatarState:CattyAvatarState=connecting?'connecting':talking?'speaking':thinking?'thinking':listening&&active?'listening':'idle';
const cattyAlt='Catty, gatinha de pelagem creme e olhos castanhos com uma coleira de coração';
const cattyFallback=<img src="/catty.png" alt={cattyAlt} draggable={false}/>;
const showSpeechBubble=active&&(talking||Boolean(speechText));
const nearSessionLimit=active&&sessionSeconds>=SESSION_WARNING_SECONDS;

return <main className={active||lines.length?'has-conversation':''}>
<header><a className="brand" href="#" aria-label="Catty minhaAmiga" onClick={e=>{e.preventDefault();setView('home')}}><strong>Catty<Heart fill="currentColor" size={20}/></strong><span>minhaAmiga</span></a><div className="header-actions">{accessReady&&!guestMode&&!userId?<button type="button" className="header-login-button" onClick={()=>openAuth('login')}><User size={16}/>Entrar</button>:<span className="access-label">{guestMode?'Modo visitante':userId?'Conectada':'English by voice'}</span>}<InstallApp/><button className="icon-button" aria-label="Configurações" onClick={()=>setSettingsOpen(true)}><Settings size={23}/></button></div></header>

{view==='home'?<div className="conversation-layout"><section className="companion" aria-label="Conversa com Catty">
{showSpeechBubble
 ?<CattySpeechBubble speaking={showSpeechBubble} text={speechText}/>
 :<div className="welcome-bubble"><p>{active?(thinking?'Catty pensando...':textOnly?'Modo só texto ativo!':listening?'Catty está ouvindo. Pode falar!':'Tô aqui. Pode falar!'):(lines.length?'Bora continuar a conversa?':'Bora praticar inglês?')}<br/>{active?(thinking?'Um instante...':textOnly?'Digite no chat ao lado.':listening?'Uma frase de cada vez.':'Tô aqui.'):(lines.length?'Fala alguma coisa aí.':'Fala alguma coisa aí.')}</p><Volume2 size={20} aria-hidden="true"/></div>}
<div className={'cat-scene '+(talking?'is-speaking':thinking?'is-thinking':listening&&active?'is-listening':'')} aria-live="polite">{avatarMode==='3d'?<Suspense fallback={cattyFallback}><Catty3DScene state={avatarState} sampleLipSync={sampleLipSync} alt={cattyAlt} modelUrl={cattyModelUrl}/></Suspense>:cattyFallback}<div className="cat-status"><span className={'status-dot '+(talking?'speaking':thinking?'thinking':listening&&active?'listening':'idle')}/><span>{connecting?'Conectando...':talking?'Falando':thinking?'Pensando':textOnly&&active?'Só texto':listening&&active?'Ouvindo':'Pronta'}</span></div></div>
<div className="voice-controls"><div className="control-row"><button className="icon-button secondary-control" aria-label={muted?'Ativar microfone':'Silenciar microfone'} disabled={!active||textOnly} onClick={toggleMute}>{muted||textOnly?<MicOff/>:<Mic/>}</button><button className={'record-button '+(active?'recording':'')} disabled={!accessReady||connecting} onClick={active?stop:()=>void start({textOnly:false})} aria-label={active?'Encerrar conversa':'Começar conversa'}>{active?<Square fill="currentColor" size={28}/>:<Mic size={35}/>}</button>{!active?<button className="icon-button secondary-control" aria-label="Conversar só por texto" title="Conversar só por texto (sem microfone)" disabled={!accessReady||connecting} onClick={()=>void start({textOnly:true})}><MessageSquare size={21}/></button>:<button className="icon-button secondary-control" aria-label="Configurar nível de inglês" onClick={()=>setSettingsOpen(true)}><Settings size={22}/></button>}</div><p className="control-caption">{connecting?'Conectando…':active?'Toque para encerrar':'Toque para falar'}<span>{active?status:'(ou use o chat só por texto)'}</span></p><p className="connection-state" role="status"><i className={active?'online':''}/>{accessReady?status:'Preparando a Catty…'}{active&&<span className={'session-timer'+(nearSessionLimit?' warning':'')}> · {formatSessionTimer(sessionSeconds)} / {formatSessionTimer(SESSION_MAX_SECONDS)}</span>}</p></div></section>
<section className="chat" aria-label="Conversa e transcrição"><div className="chat-header"><img src="/catty.png" alt=""/><div><h1>Catty <span className={active?'online-dot':'offline-dot'}/></h1><p>{active?(textOnly?'Online · modo só texto':'Online · ouvindo você'):'Sua amiga para praticar inglês'}</p></div><span className="level-badge">{level}</span></div><div className="messages" aria-live="polite">{lines.length?lines.map((line,index)=><div className={'message '+(line.who==='Você'?'from-user':'from-catty')} key={index}>{line.who==='Catty'&&<img src="/catty.png" alt=""/>}<div><span className="speaker">{line.who}</span><p>{line.text}</p>{line.who==='Catty'&&userId&&supabase&&<button type="button" className={'save-correction-btn'+(savedLines[index]?' saved':'')} disabled={accountBusy||Boolean(savedLines[index])} onClick={()=>void saveLineCorrection(index)}>{savedLines[index]?<><Check size={13}/>Salva na memória</>:<><BookmarkPlus size={13}/>Salvar correção</>}</button>}</div></div>):<div className="chat-empty"><Heart size={26}/><h2>Uma conversa de cada vez.</h2><p>Toque no microfone ou no botão de texto para começar.<br/>Suas falas e as respostas da Catty aparecem aqui.</p><span>English + Português · Sem filtro · 18+</span></div>}<div ref={messagesEnd}/></div><form className="composer" onSubmit={sendText}><Mic size={22}/><input aria-label="Mensagem para Catty" placeholder={active?'Fale ou escreva em inglês…':'Inicie a conversa para escrever…'} value={draft} disabled={!active} onChange={e=>setDraft(e.target.value)}/><button aria-label="Enviar mensagem" disabled={!active||!draft.trim()}><ArrowUp size={23}/></button></form></section></div>
:view==='progress'?<ProgressPage account={account} level={level} userId={userId} guest={guestMode} loading={accountLoading} busy={accountBusy} error={accountError} notice={accountNotice} visitCounts={{sent:lines.filter(l=>l.who==='Você').length,received:lines.filter(l=>l.who==='Catty').length}} onPractice={()=>setView('home')} onSignIn={()=>openAuth('login')} onRetry={()=>{if(userId)void refreshAccount(userId,scope.current)}} onSave={addCorrection} onClear={clearMemory}/>
:<section className="information"><h1>Seu perfil</h1><p>{guestMode?'Você está no modo visitante. Pode conversar sem criar uma conta.':userId?`Sua conta está conectada${userEmail?` (${userEmail})`:''}.`:'Entre na sua conta ou faça seu cadastro para conversar com a Catty.'}</p>{!guestMode&&(userId?<button type="button" className="text-button" onClick={signOut}><LogOut size={18}/> Sair da conta</button>:<div className="profile-auth-actions"><button type="button" className="text-button" onClick={()=>openAuth('login')}><User size={18}/> Entrar</button><button type="button" className="catty-secondary-button" onClick={()=>openAuth('register')}><UserPlus size={18}/> Criar conta</button><button type="button" className="catty-link-button" onClick={()=>openAuth('recover')}>Esqueci minha senha</button></div>)}
{userId&&supabase&&<div className="catty-account"><p>{account?.username?`Seu usuário: @${account.username}`:'Escolha um nome de usuário para personalizar seu perfil.'}</p><form className="catty-auth-form" onSubmit={event=>{event.preventDefault();const name=String(new FormData(event.currentTarget).get('username')??'').trim().toLowerCase(),client=supabase;void updateAccount(()=>claimUsername(client,userId,name),'Nome de usuário salvo.');}}><label>Nome de usuário<input name="username" placeholder="ex: catty_ana" pattern="[A-Za-z0-9_]{3,24}" minLength={3} maxLength={24} autoCapitalize="none" required/></label><button className="text-button" disabled={accountBusy}>Salvar usuário</button></form><p>Use de 3 a 24 letras sem acento, números ou sublinhado.</p>{accountError&&<p role="alert" className="catty-auth-error">{accountError}</p>}{accountNotice&&<p role="status" className="catty-auth-notice">{accountNotice}</p>}</div>}
<p>English + Português · Conversação em tempo real.</p></section>}

{authNotice&&<div className="auth-banner" role="status"><span>{authNotice}</span><button type="button" aria-label="Fechar aviso" onClick={()=>setAuthNotice('')}><X size={18}/></button></div>}
{error&&<div className="error" role="alert"><span>{error}</span><div className="error-actions">{loginRequired&&<button type="button" className="text-button" onClick={()=>openAuth('login')}>Entrar</button>}{offerTextFallback&&<button type="button" className="text-button" onClick={()=>void start({textOnly:true})}><MessageSquare size={15}/>Só texto</button>}{canReconnect&&!loginRequired&&!offerTextFallback&&<button type="button" className="text-button" onClick={()=>void start({textOnly:lastTextOnly.current})}><RefreshCw size={15}/>Continuar conversa</button>}<button type="button" aria-label="Fechar aviso" onClick={()=>{setError('');setLoginRequired(false);setOfferTextFallback(false);setCanReconnect(false)}}><X size={18}/></button></div></div>}
<nav aria-label="Navegação principal">{([{id:'home',label:'Início',Icon:Home},{id:'progress',label:'Progresso',Icon:ChartNoAxesColumn},{id:'profile',label:'Perfil',Icon:User}] as const).map(({id,label,Icon})=><button key={id} className={view===id?'selected':''} aria-current={view===id?'page':undefined} onClick={()=>setView(id)}><Icon size={23}/><span>{label}</span></button>)}</nav>
{authOpen&&<CattyAuth supabase={supabase} initialMode={authMode} recovery={recovery} onClose={closeAuth} onCancelRecovery={cancelRecovery}/>}
{settingsOpen&&<CattyModal id="settings-title" title="Do seu jeito" onClose={()=>setSettingsOpen(false)}><label htmlFor="level">Nível de inglês</label><select id="level" value={level} disabled={active||connecting||accountBusy} onChange={e=>setPreferences(e.target.value,toneLevel)}>{['A1','A2','B1','B2','C1','C2'].map(v=><option key={v}>{v}</option>)}</select>
<label htmlFor="tone">Intensidade da Catty</label><select id="tone" value={toneLevel} disabled={active||connecting||accountBusy} onChange={e=>setPreferences(level,Number(e.target.value) as 0|1|2)}><option value={0}>Leve (mais didática)</option><option value={1}>Padrão (irônica e divertida)</option><option value={2}>Sem filtro (mais debochada)</option></select>
<label htmlFor="avatar-mode">Visual da Catty</label><select id="avatar-mode" value={avatarMode} onChange={e=>updateAvatarMode(e.target.value==='2d'?'2d':'3d')}><option value="3d">Avatar 3D animado (com lip-sync)</option><option value="2d">Imagem 2D leve</option></select>
<p>Personalidade: dá pra controlar aqui. Também dá pra pedir "pega mais leve" por voz.</p><div className="settings-actions"><button type="button" className="catty-secondary-button" onClick={()=>{setSettingsOpen(false);setPrivacyOpen(true)}}>Privacidade das conversas</button><button type="button" className="text-button" onClick={()=>setSettingsOpen(false)}>Pronto</button></div></CattyModal>}
{privacyOpen&&<CattyModal id="catty-privacy-title" title="Privacidade das conversas" onClose={()=>setPrivacyOpen(false)}><p>Durante a prática, áudio e mensagens são enviados ao Google Gemini para gerar a conversa. A Catty não grava o áudio nem armazena a transcrição integral.</p><p>Sua conta guarda preferências de nível/tom, registros das sessões e apenas as correções que você escolher salvar. Revise ou exclua tudo na aba Progresso. A IA pode cometer erros.</p><p>Saiba mais nos <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">termos da API Gemini</a>.</p><button type="button" className="text-button" onClick={()=>setPrivacyOpen(false)}>Entendi</button></CattyModal>}
</main>};

createRoot(document.getElementById('root')!).render(window.location.pathname.replace(/\/$/, '') === '/landing' ? <CattyLanding appUrl='/' /> : <App/>);

registerCattyPwa();
