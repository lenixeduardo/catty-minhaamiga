import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import{createRoot}from'react-dom/client';
import{createClient}from'@supabase/supabase-js';
import{Mic,MicOff,Square,Settings,Home,ChartNoAxesColumn,User,ArrowUp,Volume2,X,Heart,LogOut}from'lucide-react';
import './style.css';
import CattyLanding from './landing/CattyLanding';
import {GeminiVoice} from './gemini-live';
import InstallApp from './InstallApp';
import {registerCattyPwa} from './pwa';
import {CattyAuth} from './CattyAuth';
import {CattyModal} from './CattyModal';
import {getAccountData,saveAccountPreferences,claimUsername,clearLearningMemory,saveLearningCorrection,type LearningCategory} from './lib/catty/account-data';
const url=import.meta.env.VITE_SUPABASE_URL,key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const recoveryReturn=new URLSearchParams(window.location.hash.slice(1)).get('type')==='recovery';
const supabase=url&&key?createClient(url,key):null;
type Line={who:'Catty'|'Você',text:string};function App(){const[status,setStatus]=useState('Pronta para começar');const[level,setLevel]=useState('A1');const[toneLevel,setToneLevel]=useState<0|1|2>(()=>{try{const v=localStorage.getItem('catty-tone');if(v==='0')return 0;if(v==='2')return 2;return 1;}catch{return 1;}});const[active,setActive]=useState(false);const[talking,setTalking]=useState(false);const[muted,setMuted]=useState(false);const[lines,setLines]=useState<Line[]>([]);const[error,setError]=useState('');const voice=useRef<GeminiVoice|null>(null);const starting=useRef(false);const [connecting,setConnecting]=useState(false);const sessionId=useRef<string|null>(null);const sessionReady=useRef(false);const [userId,setUserId]=useState<string|null>(null);const [listening,setListening]=useState(false);const [thinking,setThinking]=useState(false);
const [view,setView]=useState<'home'|'progress'|'profile'>('home');
const [settingsOpen,setSettingsOpen]=useState(false);
const [authOpen,setAuthOpen]=useState(false);
const [recovery,setRecovery]=useState(false);
const [loginRequired,setLoginRequired]=useState(false);
const [authReady,setAuthReady]=useState(false);
const [account,setAccount]=useState<Awaited<ReturnType<typeof getAccountData>>|null>(null);
const [accountError,setAccountError]=useState('');
const [accountBusy,setAccountBusy]=useState(false);
const [accountNotice,setAccountNotice]=useState('');
const [clearOpen,setClearOpen]=useState(false);
const [privacyOpen,setPrivacyOpen]=useState(false);
const [privacySeen,setPrivacySeen]=useState(false);
const activeOwner=useRef<string|null>(null);
const scope=useRef(0);
const [draft,setDraft]=useState('');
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
useEffect(()=>{if(!supabase)return;const {data:listener}=supabase.auth.onAuthStateChange((event,session)=>{setUserId(session?.user?.id||null);setAuthReady(true);if(event==='PASSWORD_RECOVERY'||(event==='INITIAL_SESSION'&&recoveryReturn&&session)){setRecovery(true);setAuthOpen(true)}});return()=>listener.subscription.unsubscribe()},[]);

const finishPractice=async(id:string,owner:string,version:number)=>{
 if(!supabase||scope.current!==version||activeOwner.current!==owner)return;
 const client=supabase;
 try{
  const {error}=await client.from('practice_sessions').update({ended_at:new Date().toISOString()}).eq('id',id).eq('user_id',owner);
  if(scope.current!==version)return;
  if(error){setAccountError('Não foi possível registrar o encerramento da prática.');return;}
  const data=await getAccountData(client,owner);if(scope.current===version)setAccount(data);
 }catch{if(scope.current===version)setAccountError('Verifique a conexão para atualizar seu progresso.');}
};
const stop=()=>{starting.current=false;setConnecting(false);const id=sessionId.current,owner=activeOwner.current,version=scope.current,ready=sessionReady.current;
 sessionId.current=null;sessionReady.current=false;
 if(id&&owner&&ready)void finishPractice(id,owner,version);
 voice.current?.close();voice.current=null;setActive(false);setMuted(false);setTalking(false);setListening(false);setThinking(false);setStatus('Sessão encerrada')};useEffect(()=>()=>stop(),[]);
useLayoutEffect(()=>{
 if(activeOwner.current===userId)return;
 sessionId.current=null; sessionReady.current=false; activeOwner.current=userId; scope.current++;
 // Account switches must not display a previous learner's data.
 stop();setStatus('Pronta para começar');setAccount(null);setAccountError('');setAccountNotice('');setAccountBusy(false);setClearOpen(false);setPrivacyOpen(false);setPrivacySeen(false);setLines([]);setDraft('');setLevel('A1');setToneLevel(1);
},[userId]);
useEffect(()=>{
 if(!supabase||!userId)return;
 let cancelled=false;
 getAccountData(supabase,userId).then(data=>{if(!cancelled){setAccount(data);setLevel(data.level);setToneLevel(data.tone);}},()=>{if(!cancelled)setAccountError('Não foi possível carregar seu progresso. A prática continua disponível.');});
 return()=>{cancelled=true};
},[userId]);
const updateAccount=async(action:()=>Promise<unknown>,message:string)=>{
 if(!userId||!supabase||accountBusy)return;
 const version=scope.current;
 setAccountBusy(true);setAccountError('');setAccountNotice('');
 try{
   await action();
   if(scope.current!==version)return;
   const data=await getAccountData(supabase,userId);
   if(scope.current===version){setAccount(data);setLevel(data.level);setToneLevel(data.tone);setAccountNotice(message);}
 }catch{if(scope.current===version)setAccountError('Não foi possível salvar. Confira a conexão e tente novamente. Para o nome de usuário, tente outra opção.');}
 finally{if(scope.current===version)setAccountBusy(false);}
};
const setPreferences=(nextLevel:string,nextTone:0|1|2)=>{
 if(supabase&&userId){const client=supabase;void updateAccount(()=>saveAccountPreferences(client,userId,{level:nextLevel,tone:nextTone}),'Preferências salvas.');}
 else{setLevel(nextLevel);setToneLevel(nextTone);if(guestMode)try{localStorage.setItem('catty-tone',String(nextTone));}catch{}}
};
const start=async()=>{if(starting.current||voice.current)return;starting.current=true;setConnecting(true);setError('');setStatus('Conectando ao Gemini…');let current:GeminiVoice|null=null;
 let auth:{session:{access_token:string,user:{id:string}}|null}={session:null};
 const version=scope.current;
 const recordReadyPractice=async()=>{
  const owner=auth.session?.user.id,client=supabase;
  if(guestMode||!owner||!client||scope.current!==version||activeOwner.current!==owner)return;
  try{
   const {data,error}=await client.from('practice_sessions').insert({user_id:owner}).select('id').single();
   if(scope.current!==version)return;
   if(error||!data){setAccountError('Não foi possível registrar a prática. Você ainda pode conversar.');return;}
   if(voice.current===current)sessionId.current=data.id;
   else void finishPractice(data.id,owner,version);
  }catch{if(scope.current===version)setAccountError('Não foi possível registrar a prática. Você ainda pode conversar.');}
 };
 try{
 if(!navigator.onLine)throw Error('Você está offline. Conecte-se à internet para conversar com a Catty.');
 if(!guestMode&&supabase&&!userId){setLoginRequired(true);throw Error('Entre para começar a conversar com a Catty.');}
 if(!privacySeen){setPrivacyOpen(true);starting.current=false;setConnecting(false);setStatus('Pronta para começar');return;}
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Microfone indisponível: use HTTPS ou localhost.');
 current=new GeminiVoice({ready:()=>{if(voice.current!==current||sessionReady.current)return;sessionReady.current=true;void recordReadyPractice();starting.current=false;setConnecting(false);setActive(true);setListening(true);setThinking(false);setStatus('Catty está ouvindo')},transcript:(who,text)=>{setLines(v=>{const last=v.at(-1);return last?.who===who?[...v.slice(0,-1),{who,text:last.text+text}]:[...v,{who,text}]});if(who==='Você'){setListening(false);setThinking(true);setStatus('Catty pensando...')}else if(who==='Catty'){setThinking(false);setListening(true);setStatus('Catty está ouvindo')}},talking:(v)=>{setTalking(v);if(v){setThinking(false);setListening(false);setStatus('Catty está falando')}else if(voice.current){setListening(true);setStatus('Catty está ouvindo')}},closed:stop,error:message=>{stop();setError(message);setStatus('Não conectada')}});voice.current=current;
 if(!guestMode){if(!supabase)throw Error('Configure o Supabase para iniciar.');const result=await supabase.auth.getSession();auth=result.data;if(!auth.session?.access_token)throw Error('Faça login antes de conversar.');}
 const response=await fetch('/api/realtime-token',{method:'POST',headers:{'Content-Type':'application/json',...(!guestMode?{Authorization:`Bearer ${auth.session!.access_token}`}:{})},body:JSON.stringify({level,toneLevel})});const payload=await response.json();if(!response.ok||!payload.value)throw Error(payload.error||'Não foi possível conectar ao Gemini.');
 if(voice.current!==current)return;

 if(voice.current===current)await current.start(payload.value);
 }catch(e){if(voice.current===current){stop();setError(e instanceof Error?e.message:'Erro ao conectar');setStatus('Não conectada')}}};
const toggleMute=()=>{const next=!muted;voice.current?.setMuted(next);setMuted(next)};
const signIn=()=>{setLoginRequired(false);setAuthOpen(true);};
const signOut=async()=>{stop();setLines([]);setDraft('');setLevel('A1');setToneLevel(1);setError('');const result=await supabase?.auth.signOut({scope:'local'});if(result?.error)setError('Não foi possível sair da conta. Tente novamente.');};
const sendText=(event:React.FormEvent)=>{event.preventDefault();const text=draft.trim();if(!text||!active||!voice.current)return;voice.current.sendText(text);setLines(v=>[...v,{who:'Você',text}]);setDraft('')};
return <main className={active||lines.length?'has-conversation':''}>
<header><a className="brand" href="#" aria-label="Catty minhaAmiga" onClick={e=>{e.preventDefault();setView('home')}}><strong>Catty<Heart fill="currentColor" size={20}/></strong><span>minhaAmiga</span></a><div className="header-actions"><span className="access-label">{guestMode?'Modo visitante':userId?'Conectada':'English by voice'}</span><InstallApp/><button className="icon-button" aria-label="Configurações" onClick={()=>setSettingsOpen(true)}><Settings size={23}/></button></div></header>

{view==='home'?<div className="conversation-layout"><section className="companion" aria-label="Conversa com Catty"><div className="welcome-bubble"><p>{active?(talking?'Ouvindo a Catty...':thinking?'Catty pensando...':listening?'Catty está ouvindo. Pode falar!':"Tô aqui. Pode falar!"):(lines.length?'Bora continuar a conversa?':'Bora praticar inglês?')}<br/>{active?(talking?'Fala depois que ela terminar.':thinking?'Um instante...':listening?'Uma frase de cada vez.':"Tô aqui."):(lines.length?'Fala alguma coisa aí.':'Fala alguma coisa aí.')}</p><Volume2 size={20} aria-hidden="true"/></div><div className={'cat-scene '+(talking?'is-speaking':thinking?'is-thinking':listening&&active?'is-listening':'')} aria-live="polite"><img src="/catty.png" alt="Catty, gatinha de pelagem creme e olhos castanhos com uma coleira de coração" draggable={false}/><div className="cat-status"><span className={'status-dot '+(talking?'speaking':thinking?'thinking':listening&&active?'listening':'idle')}/><span>{connecting?'Conectando...':talking?'Falando':thinking?'Pensando':listening&&active?'Ouvindo':'Pronta'}</span></div></div><div className="voice-controls"><div className="control-row"><button className="icon-button secondary-control" aria-label={muted?'Ativar microfone':'Silenciar microfone'} disabled={!active} onClick={toggleMute}>{muted?<MicOff/>:<Mic/>}</button><button className={'record-button '+(active?'recording':'')} disabled={!accessReady||(!guestMode&&!!supabase&&!authReady)||connecting} onClick={active?stop:start} aria-label={active?'Encerrar conversa':'Começar conversa'}>{active?<Square fill="currentColor" size={28}/>:<Mic size={35}/>}</button><button className="icon-button secondary-control" aria-label="Configurar nível de inglês" onClick={()=>setSettingsOpen(true)}><Settings size={22}/></button></div><p className="control-caption">{connecting?'Conectando…':active?'Toque para encerrar':'Toque para falar'}<span>{active?status:'(em inglês)'}</span></p><p className="connection-state" role="status"><i className={active?'online':''}/>{accessReady?status:'Preparando a Catty…'}</p></div></section><section className="chat" aria-label="Conversa e transcrição"><div className="chat-header"><img src="/catty.png" alt=""/><div><h1>Catty <span className={active?'online-dot':'offline-dot'}/></h1><p>{active?'Online · ouvindo você':'Sua amiga para praticar inglês'}</p></div><span className="level-badge">{level}</span></div><div className="messages" role="log" aria-live="polite" aria-relevant="additions">{lines.length?lines.map((line,index)=><div className={'message '+(line.who==='Você'?'from-user':'from-catty')} key={index}>{line.who==='Catty'&&<img src="/catty.png" alt=""/>}<div><span className="speaker">{line.who}</span><p>{line.text}</p></div></div>):<div className="chat-empty"><Heart size={26}/><h2>Uma conversa de cada vez.</h2><p>Toque no microfone para começar.<br/>Suas falas e as respostas da Catty aparecem aqui.</p><span>English + Português · Sem filtro · 18+</span></div>}<div ref={messagesEnd}/></div><form className="composer" onSubmit={sendText}><Mic size={22}/><input aria-label="Mensagem para Catty" placeholder={active?'Fale ou escreva em inglês…':'Inicie a conversa para escrever…'} value={draft} disabled={!active} onChange={e=>setDraft(e.target.value)}/><button aria-label="Enviar mensagem" disabled={!active||!draft.trim()}><ArrowUp size={23}/></button></form></section></div>:<section className="information"><h1>{view==='progress'?'Seu progresso':'Seu perfil'}</h1>{view==='progress'?<><p>{userId?'Sua prática e as correções que você escolheu guardar.':'O que você praticou nesta visita.'}</p>
<div className="stats">{userId?<div><strong>{account?.sessionCount??'—'}</strong><span>Sessões praticadas</span></div>:<><div><strong>{lines.filter(l=>l.who==='Você').length}</strong><span>Falas enviadas</span></div><div><strong>{lines.filter(l=>l.who==='Catty').length}</strong><span>Respostas da Catty</span></div></>}<div><strong>{level}</strong><span>Nível selecionado</span></div></div>
{userId&&<div className="catty-account"><h2>Memória de aprendizagem</h2>{account?.memory.length?<ul>{account.memory.map(item=><li key={item.id}>{item.original} → <strong>{item.corrected}</strong> ({({'grammar':'Gramática','vocabulary':'Vocabulário','pronunciation':'Pronúncia','other':'Outro'})[item.category]})</li>)}</ul>:<p>{account?'Nenhuma correção salva.':'Memória ainda não carregada.'}</p>}
{account&&supabase&&<form className="catty-auth-form" onSubmit={event=>{event.preventDefault();const target=event.currentTarget, form=new FormData(target), client=supabase;void updateAccount(async()=>{await saveLearningCorrection(client,userId,{original:String(form.get('original')??'').trim(),corrected:String(form.get('corrected')??'').trim(),category:String(form.get('category')??'other') as LearningCategory});target.reset()},'Correção salva.');}}>
<label>Frase original<input name="original" required maxLength={160}/></label><label>Correção<input name="corrected" required maxLength={160}/></label><label>Categoria<select name="category"><option value="grammar">Gramática</option><option value="vocabulary">Vocabulário</option><option value="pronunciation">Pronúncia</option><option value="other">Outro</option></select></label><button className="text-button" disabled={accountBusy}>Guardar correção</button></form>}
<button type="button" className="text-button" disabled={!account?.memory.length||accountBusy} onClick={()=>setClearOpen(true)}>Excluir memória</button>
{accountError&&<p role="alert">{accountError}</p>}{accountNotice&&<p role="status">{accountNotice}</p>}</div>}
{!userId&&<p>O histórico do modo visitante dura somente enquanto esta página estiver aberta.</p>}</>:<>
<p>{guestMode?'Você está no modo visitante. Pode conversar sem criar uma conta.':userId?'Sua conta está conectada.':'Entre para usar uma conta.'}</p>
{!guestMode&&<button className="text-button" onClick={userId?signOut:signIn}>{userId?<LogOut size={18}/>:<User size={18}/>} {userId?'Sair da conta':'Entrar'}</button>}
{userId&&supabase&&<div className="catty-account"><p>{account?.username?`Seu usuário: @${account.username}`:'Escolha um usuário para também entrar sem digitar o e-mail.'}</p>
<form className="catty-auth-form" onSubmit={event=>{event.preventDefault();const name=String(new FormData(event.currentTarget).get('username')??'').trim().toLowerCase(),client=supabase;void updateAccount(()=>claimUsername(client,userId,name),'Nome de usuário salvo.');}}>
<label>Nome de usuário<input name="username" placeholder="ex: catty_ana" pattern="[A-Za-z0-9_]{3,24}" minLength={3} maxLength={24} autoCapitalize="none" required/></label><button className="text-button" disabled={accountBusy}>Salvar usuário</button></form><p>Use de 3 a 24 letras sem acento, números ou sublinhado.</p>
{accountError&&<p role="alert">{accountError}</p>}{accountNotice&&<p role="status">{accountNotice}</p>}</div>}
<p>English + Português · Conversação em tempo real.</p></>}</section>}

{error&&<div className="error" role="alert">{error}{loginRequired&&<button className="text-button" onClick={()=>{setError('');signIn()}}>Entrar</button>}<button aria-label="Fechar aviso" onClick={()=>{setError('');setLoginRequired(false)}}><X size={18}/></button></div>}
<nav aria-label="Navegação principal">{([{id:'home',label:'Início',Icon:Home},{id:'progress',label:'Progresso',Icon:ChartNoAxesColumn},{id:'profile',label:'Perfil',Icon:User}] as const).map(({id,label,Icon})=><button key={id} className={view===id?'selected':''} aria-current={view===id?'page':undefined} onClick={()=>setView(id)}><Icon size={23}/><span>{label}</span></button>)}</nav>
{authOpen&&<CattyAuth supabase={supabase} recovery={recovery} onClose={()=>{setAuthOpen(false);setRecovery(false)}} onCancelRecovery={()=>{void signOut();setRecovery(false);setAuthOpen(false)}}/>}
{settingsOpen&&<CattyModal id="settings-title" title="Do seu jeito" onClose={()=>setSettingsOpen(false)}><label htmlFor="level">Nível de inglês</label><select id="level" value={level} disabled={active||connecting||accountBusy} onChange={e=>setPreferences(e.target.value,toneLevel)}>{['A1','A2','B1','B2','C1','C2'].map(v=><option key={v}>{v}</option>)}</select>
<label htmlFor="tone">Intensidade da Catty</label><select id="tone" value={toneLevel} disabled={active||connecting||accountBusy} onChange={e=>setPreferences(level,Number(e.target.value) as 0|1|2)}><option value={0}>Leve (mais didática)</option><option value={1}>Padrão (irônica e divertida)</option><option value={2}>Sem filtro (mais debochada)</option></select>
<p>Personalidade: dá pra controlar aqui. Também dá pra pedir "pega mais leve" por voz.</p><button className="text-button" onClick={()=>{setSettingsOpen(false);setPrivacyOpen(true)}}>Privacidade das conversas</button>{accountError&&<p role="alert">{accountError}</p>}{accountNotice&&<p role="status">{accountNotice}</p>}<button className="text-button" onClick={()=>setSettingsOpen(false)}>Pronto</button></CattyModal>}
{privacyOpen&&<CattyModal id="catty-privacy-title" title="Privacidade das conversas" onClose={()=>setPrivacyOpen(false)}><p>Durante a prática, áudio e mensagens são enviados ao Google Gemini para gerar a conversa. A Catty não guarda o áudio nem a transcrição integral. Para saber como o Google trata o conteúdo, consulte os <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">termos do Gemini</a>.</p><p>A conta guarda preferências, registros das sessões e as correções que você escolheu salvar. Revise e exclua as correções em Progresso. A IA pode cometer erros.</p><button className="text-button" onClick={()=>{setPrivacySeen(true);setPrivacyOpen(false)}}>Entendi</button></CattyModal>}
{clearOpen&&userId&&supabase&&<CattyModal id="catty-clear-title" title="Excluir memória?" onClose={()=>setClearOpen(false)}><p>As correções guardadas serão apagadas. Suas preferências e a contagem de sessões não mudam.</p><button className="text-button" onClick={()=>{const client=supabase;setClearOpen(false);void updateAccount(()=>clearLearningMemory(client,userId),'Memória excluída.');}}>Confirmar exclusão</button></CattyModal>}
</main>};createRoot(document.getElementById('root')!).render(window.location.pathname.replace(/\/$/, '') === '/landing' ? <CattyLanding appUrl='/' /> : <App/>);

registerCattyPwa();
