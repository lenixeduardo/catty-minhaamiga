import React,{useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {CattyModal} from './CattyModal';

type Mode='login'|'magic'|'register'|'recover'|'new-password';
const labels={login:'Entrar na Catty',magic:'Entrar por link',register:'Criar conta',recover:'Recuperar senha','new-password':'Definir nova senha'};
export function CattyAuth({supabase,recovery,onClose,onCancelRecovery}:{supabase:SupabaseClient|null;recovery:boolean;onClose:()=>void;onCancelRecovery:()=>void}) {
  const [mode,setMode]=useState<Mode>(recovery?'new-password':'login');
  const [pending,setPending]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const busy=useRef(false);
  const redirectTo=new URL('/',window.location.origin).href;
  const submit=async (event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(busy.current)return;
    setNotice('');setError('');
    if(!navigator.onLine){setError('Você está offline. Conecte-se para continuar.');return;}
    if(!supabase){setError('O acesso está temporariamente indisponível. Tente novamente mais tarde.');return;}
    const form=new FormData(event.currentTarget);
    const username=String(form.get('username')??'').trim();
    const email=String(form.get('email')??'').trim();
    const password=String(form.get('password')??'');
    busy.current=true;setPending(true);
    try{
      if(mode==='login'){
        const result=await fetch('/api/auth/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password}),cache:'no-store'});
        if(result.status===429)throw Error('Muitas tentativas. Espere um pouco e tente novamente.');
        if(result.status>=500)throw Error('O acesso está temporariamente indisponível. Tente novamente mais tarde.');
        if(!result.ok)throw Error('Usuário ou senha inválidos.');
        const data=await result.json().catch(()=>null);
        if(!data||typeof data.access_token!=='string'||typeof data.refresh_token!=='string')throw Error('Não foi possível iniciar a sessão. Tente novamente.');
        const {error}=await supabase.auth.setSession({access_token:data.access_token,refresh_token:data.refresh_token});
        if(error)throw Error('Não foi possível iniciar a sessão. Tente novamente.');
        onClose();return;
      }
      if(mode==='new-password'){
        const r=await supabase.auth.updateUser({password});
        if(r.error)throw Error('Não foi possível alterar a senha. Solicite outro link se o atual expirou.');
        onClose();return;
      }
      const r=mode==='register'
        ?await supabase.auth.signUp({email,password,options:{emailRedirectTo:redirectTo}})
        :mode==='magic'
        ?await supabase.auth.signInWithOtp({email,options:{emailRedirectTo:redirectTo,shouldCreateUser:false}})
        :await supabase.auth.resetPasswordForEmail(email,{redirectTo});
      if(r.error && (r.error.status===429 || (r.error.status??0)>=500))throw Error('Não foi possível enviar agora. Aguarde um pouco e tente novamente.');
      // Registration and recovery never disclose account existence.
      setNotice('Se o endereço puder receber este link, veja sua caixa de entrada e o spam. Abra o link no mesmo navegador para concluir.');
    }catch(e){setError(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Não foi possível continuar. Confira a conexão e tente novamente.');}
    finally{busy.current=false;setPending(false);}
  };
  const passwordMode=mode==='login'||mode==='register'||mode==='new-password';
  return <CattyModal id="catty-auth-title" title={labels[mode]} onClose={()=>{if(!busy.current){if(recovery)onCancelRecovery();else onClose()}}}>
    <form className="catty-auth-form" key={mode} onSubmit={submit}>
      {mode==='login'&&<label>Usuário ou e-mail<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={254}/></label>}
      {mode!=='login'&&mode!=='new-password'&&<label>E-mail<input type="email" name="email" autoComplete="email" required maxLength={254}/></label>}
      {passwordMode&&<label>{mode==='new-password'?'Nova senha':'Senha'}<input type="password" name="password" autoComplete={mode==='login'?'current-password':'new-password'} minLength={mode==='login'?1:8} maxLength={128} required/></label>}
      <button className="text-button" type="submit" disabled={pending}>{pending?'Aguarde…':mode==='login'?'Entrar':mode==='new-password'?'Salvar senha':'Continuar'}</button>
    </form>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {!recovery&&<div className="catty-auth-actions">{(['login','magic','register','recover'] as const).filter(m=>m!==mode).map(m=><button type="button" className="text-button" key={m} disabled={pending} onClick={()=>{setMode(m);setNotice('');setError('')}}>{labels[m]}</button>)}</div>}
  </CattyModal>;
}
