import {randomBytes,timingSafeEqual} from 'node:crypto';
import {spawn, execFileSync} from 'node:child_process';
import {createServer, request} from 'node:http';
import {readFile, mkdtemp, appendFile, cp, writeFile, rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import EmbeddedPostgres from './tools/node_modules/embedded-postgres/dist/index.js';
import {SignJWT} from './tools/node_modules/jose/dist/webapi/index.js';

const root=process.cwd(), app=process.env.CATTY_APP_DIR||join(root,'Catty-v1.0.0-rc.1');
const online=process.env.CATTY_STAGE_MODE==='render';
const publicURL=online?new URL(process.env.RENDER_EXTERNAL_URL||process.env.CATTY_STAGE_ORIGIN||''):null;
if(publicURL)assert.equal(publicURL.protocol,'https:');
const invite=online?process.env.CATTY_STAGE_INVITE||'':'';
const testGeminiKey=online?(process.env.CATTY_GEMINI_TEST_KEY||''):'';
delete process.env.CATTY_GEMINI_TEST_KEY;
const frontendOrigin='https://katy-homologacao.vercel.app';

if(online){assert(invite.length>=24,'Configure CATTY_STAGE_INVITE (24 caracteres ou mais).');assert((process.env.CATTY_DEMO_PASSWORD||'').length>=16,'Configure CATTY_DEMO_PASSWORD (16 caracteres ou mais).');}
const gateCookie=randomBytes(32).toString('hex');
let stageHttp, stageReady=false;
const same=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)};

const pw=randomBytes(24).toString('hex'), jwt=randomBytes(40).toString('hex');
const ports={db:55431, auth:55432, rest:55433, smtp:55434, mail:55435, gateway:55436, app:55437};
const uri=(port)=>'http://127.0.0.1:'+port;
const database=(u)=>'postgresql://'+u+':'+pw+'@127.0.0.1:'+ports.db+'/postgres';
const jwtFor=(role)=>new SignJWT({role}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('2h').sign(new TextEncoder().encode(jwt));
const anon=await jwtFor('anon'), service=await jwtFor('service_role');
const tmp=await mkdtemp(join(tmpdir(),'catty-stage-'));
const pg=new EmbeddedPostgres({databaseDir:join(tmp,'db'),user:'postgres',password:pw,port:ports.db,persistent:false,onLog:()=>{},onError:()=>{}});
const children=[];
let gateway, db;
function run(logName,bin,args,env={},cwd=root) {
 const proc=spawn(bin,args,{cwd,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});
 let log='';for(const stream of [proc.stdout,proc.stderr])stream.on('data',bytes=>{log=(log+bytes).slice(-12000)});
 children.push({proc,logName,get log(){return log}});
 return proc;
}
async function ready(url) {
 for(let i=0;i<100;i++){try{if((await fetch(url,{signal:AbortSignal.timeout(700)})).ok)return}catch{} await new Promise(r=>setTimeout(r,250));}
 throw Error('Serviço indisponível: '+url);
}
const routes={'/auth/v1':ports.auth,'/rest/v1':ports.rest};
function stageRequest(req,res){
 const url=new URL(req.url,publicURL);
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Robots-Tag','noindex, nofollow');res.setHeader('Referrer-Policy','no-referrer');
 if(!stageReady)return res.writeHead(503,{'Content-Type':'application/json','Retry-After':'5'}).end('{"ok":false,"environment":"test"}');
 if(url.pathname==='/__health')return res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true,"environment":"test"}');
 const check=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('catty_stage='))?.slice(12)||'';
 if(!same(check,gateCookie)){
   if(url.pathname==='/'&&req.method==='GET')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<!doctype html><html lang="pt-BR"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Katy • Homologação</title><main><h1>Katy • Homologação</h1><form method="post" action="/__entrar"><label>Código de acesso <input type="password" autocomplete="off" name="codigo" required></label><button>Entrar</button></form></main></html>');
   if(url.pathname!=='/__entrar'||req.method!=='POST'||req.headers.origin!==publicURL.origin)return res.writeHead(401).end('Prévia restrita');
   let data='';
   req.on('data',x=>{data+=x;if(data.length>512)req.destroy()});
   req.on('end',()=>{const code=new URLSearchParams(data).get('codigo')||'';
     if(!same(code,invite))return res.writeHead(403).end('Código inválido.');
     res.writeHead(303,{'Location':'/','Set-Cookie':'catty_stage='+gateCookie+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600'}).end();
   });return;
 }
 if(url.pathname==='/__katy_config'&&req.method==='GET'){
   return res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify({publishableKey:anon,voiceAvailable:Boolean(testGeminiKey)}));
 }
 // Cadastro, recuperação e admin são validados no roteiro local; não são expostos na prévia mobile.
 if(/^\/auth\/v1\/(?:signup|recover|otp|admin|resend|verify)(?:\/|$)/.test(url.pathname))return res.writeHead(403).end('Use a conta fictícia de teste.');
 const port=/^\/(?:auth|rest)\/v1(?:\/|$)/.test(url.pathname)?ports.gateway:ports.app;
 const up=request({host:'127.0.0.1',port,path:url.pathname+url.search,method:req.method,headers:{...req.headers,host:'127.0.0.1:'+port}},r=>{res.writeHead(r.statusCode,{...r.headers,'cache-control':'private, no-store','x-robots-tag':'noindex, nofollow'});r.pipe(res)});
 up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
}

function stageUpgrade(req,socket,head){
 let u;
 try{u=new URL(req.url,publicURL)}catch{socket.destroy();return;}
 const origin=req.headers.origin;
 if(!stageReady||!testGeminiKey||![publicURL.origin,frontendOrigin].includes(origin)||
    u.pathname!=='/api/live'||u.searchParams.size!==1||!/^[a-f0-9]{64}$/.test(u.searchParams.get('ticket')??'')){
   socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
 }
 const tunnel=request({host:'127.0.0.1',port:ports.app,path:u.pathname+u.search,method:'GET',headers:{
  'Host':'127.0.0.1:'+ports.app,'Origin':origin,'Upgrade':'websocket','Connection':'Upgrade',
  'Sec-WebSocket-Key':req.headers['sec-websocket-key']||'','Sec-WebSocket-Version':req.headers['sec-websocket-version']||''
 }});
 tunnel.on('response',r=>{r.resume();socket.end('HTTP/1.1 '+r.statusCode+' Rejected\r\nConnection: close\r\n\r\n');});
 tunnel.on('upgrade',(r,peer,upHead)=>{
  const accept=r.headers['sec-websocket-accept'];
  if(!accept||socket.destroyed){peer.destroy();socket.destroy();return;}
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  if(upHead.length)socket.write(upHead);if(head.length)peer.write(head);
  peer.on('error',()=>socket.destroy());socket.on('error',()=>peer.destroy());
  peer.on('close',()=>socket.destroy());socket.on('close',()=>peer.destroy());
  peer.pipe(socket);socket.pipe(peer);
 });
 tunnel.on('error',()=>socket.destroy());socket.on('error',()=>tunnel.destroy());
 socket.on('close',()=>tunnel.destroy());
 tunnel.setTimeout(8000,()=>tunnel.destroy());tunnel.end();
}

async function preparePreviewAssets(){
 const dest=join(app,'dist');
 await cp(join(app,'dist-template'),dest,{recursive:true});
 const entry=join(dest,'index.html');
 const html=await readFile(entry,'utf8');
 const original=html.match(/src="(\/assets\/[a-zA-Z0-9_-]+\.js)"/)?.[1];
 assert(original,'Entrada JS do build não encontrada.');
 const originalFile=join(dest,original.slice(1));
 const js=await readFile(originalFile,'utf8');
 const placeholderOrigin='https://katy-preview-config.invalid';
 const placeholderKey='katy-preview-public-anon-placeholder';
 assert(js.includes(placeholderOrigin)&&js.includes(placeholderKey),'Configuração pública de homologação ausente no build.');
 // Only the public anon key is used in browser assets. Rename the asset to avoid PWA stale caches.
 const target=original.replace(/\.js$/,'-'+randomBytes(6).toString('hex')+'.js');
 await rename(originalFile,join(dest,target.slice(1)));
 await writeFile(join(dest,target.slice(1)),js.replaceAll(placeholderOrigin,publicURL.origin).replaceAll(placeholderKey,anon));
 await writeFile(entry,html.replaceAll(original,target));
}

try {
 if(online){
   stageHttp=createServer(stageRequest);
   stageHttp.on('upgrade',stageUpgrade);
   await new Promise((resolve,reject)=>{stageHttp.once('error',reject);stageHttp.listen(Number(process.env.PORT||10000),process.env.CATTY_STAGE_BIND||'0.0.0.0',resolve)});
 }
 await pg.initialise();
 await appendFile(join(tmp,'db','postgresql.conf'), "\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n");
 await pg.start();
 db=pg.getPgClient();await db.connect();
 await db.query(`create schema auth;
 create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
 create role authenticator login password '${pw}';
 grant anon, authenticated, service_role to authenticator;
 grant usage on schema public,auth to anon,authenticated,service_role;
 create function auth.uid() returns uuid language sql stable as \$\$
 select nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid
 \$\$;`);
 run('mail','./bin/mailpit',['--listen','127.0.0.1:'+ports.mail,'--smtp','127.0.0.1:'+ports.smtp]);
 gateway=createServer((req,res)=>{
   const src=new URL(req.url,uri(ports.gateway)), binding=Object.entries(routes).find(([p])=>src.pathname===p||src.pathname.startsWith(p+'/'));
   if(!binding){res.writeHead(404).end();return}
   const [prefix,port]=binding;
   const upstream=request({host:'127.0.0.1',port,path:(src.pathname.slice(prefix.length)||'/')+src.search,method:req.method,headers:{...req.headers,host:'127.0.0.1:'+port}},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()}); req.pipe(upstream);
 });
 await new Promise(r=>gateway.listen(ports.gateway,'127.0.0.1',r));
 const authEnv={API_EXTERNAL_URL:uri(ports.gateway),GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:String(ports.auth),GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:database('postgres')+'?search_path=auth',GOTRUE_DB_NAMESPACE:'auth',GOTRUE_DB_MIGRATIONS_PATH:join(root,'auth-source','migrations'),GOTRUE_SITE_URL:uri(ports.app),GOTRUE_URI_ALLOW_LIST:uri(ports.app)+'/',GOTRUE_JWT_SECRET:jwt,GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_MAILER_AUTOCONFIRM:'false',GOTRUE_MAILER_URLPATHS_CONFIRMATION:'/auth/v1/verify',GOTRUE_MAILER_URLPATHS_RECOVERY:'/auth/v1/verify',GOTRUE_RATE_LIMIT_EMAIL_SENT:'100',GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:String(ports.smtp),GOTRUE_SMTP_ADMIN_EMAIL:'catty@qa.example',GOTRUE_SMTP_MAX_FREQUENCY:'1s',GOTRUE_SMTP_SENDER_NAME:'Catty QA'};
 execFileSync('./bin/gotrue',['migrate'],{cwd:root,env:{...process.env,...authEnv},stdio:['ignore','pipe','pipe']});
 run('auth','./bin/gotrue',['serve'],authEnv);
 await ready(uri(ports.auth)+'/health'); await ready(uri(ports.mail)+'/api/v1/messages');
 for(const name of ['20261023000000_initial.sql','20261221010000_catty_account_data.sql'])await db.query(await readFile(join(app,'supabase','migrations',name),'utf8'));
 console.log('OK: Auth real subiu e as duas migrações foram aplicadas no PostgreSQL isolado.');
 run('rest','./bin/postgrest',[],{PGRST_DB_URI:database('authenticator'),PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:jwt,PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:String(ports.rest)});
 await ready(uri(ports.gateway)+'/rest/v1/');
 const appEnv={NODE_ENV:'production',PORT:String(ports.app),DEV_GUEST_MODE:'false',ALLOWED_ORIGINS:publicURL?[uri(ports.app),publicURL.origin,frontendOrigin].join(','):uri(ports.app),SUPABASE_URL:uri(ports.gateway),SUPABASE_PUBLISHABLE_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service,VITE_SUPABASE_URL:publicURL?.origin||uri(ports.gateway),VITE_SUPABASE_PUBLISHABLE_KEY:anon,GEMINI_API_KEY:testGeminiKey,CATTY_STAGE_VOICE_MAX_SECONDS:'120'};
 if(online) await preparePreviewAssets();
 else execFileSync('npm',['run','build'],{cwd:app,env:{...process.env,...appEnv},stdio:'ignore'});
 run('catty',process.execPath,['--import','tsx','server/index.ts'],appEnv,app);
 await ready(uri(ports.app)+'/api/health');
 async function http(port,path,method='GET',body,token=anon,extra={}) {
   return fetch(uri(port)+path,{method,headers:{apikey:anon,Authorization:'Bearer '+token,'Content-Type':'application/json',...extra},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});
 }
 const auth=(path,body,token)=>http(ports.gateway,'/auth/v1'+path,'POST',body,token);
 const rest=(path,method,body,token)=>http(ports.gateway,'/rest/v1'+path,method,body,token,{Prefer:'return=representation'});
 async function mailLink(email, subject){
  for(let i=0;i<30;i++){
   const list=await (await fetch(uri(ports.mail)+'/api/v1/messages')).json();
   const fresh=(list.messages??[]).find(m=>m.To.some(x=>x.Address===email)&&subject.test(m.Subject));
   if(fresh){
     const msg=await (await fetch(uri(ports.mail)+'/api/v1/message/'+fresh.ID)).json();
     const link=(msg.HTML?.match(/href="([^"]*verify[^"]+)"/)||msg.Text?.match(/(https?:[^\s)>]+)/))?.[1]?.replaceAll('&amp;','&');
     assert(link,'Email capturado, mas sem link de verificação.');assert.equal(new URL(link).origin,uri(ports.gateway));return link;
   }
   await new Promise(r=>setTimeout(r,250));
  }throw Error('Mailpit não recebeu o email esperado.');
 }
 const pass=process.env.CATTY_DEMO_PASSWORD||'Katy-teste-'+randomBytes(10).toString('hex');
 const identities=[];
 for(const handle of ['qa_catty_a','qa_catty_b']){
   const email=handle+'@example.com';
   const reg=await auth('/signup?redirect_to='+encodeURIComponent(uri(ports.app)+'/'),{email,password:pass});
   assert.equal(reg.status,200,'Cadastro');
   const raw=await reg.json();assert(!raw.access_token,'Cadastro não deve autenticar antes da confirmação');assert(raw.id);
   const link=await mailLink(email,/confirm/i);
   const verify=await fetch(link,{redirect:'manual'});
   assert([302,303].includes(verify.status),new URL(link).pathname+' HTTP '+verify.status);
   const redirect=new URL(verify.headers.get('location'));
   assert.equal(redirect.origin,uri(ports.app));assert(!redirect.hash.includes('error='));
   const token=new URLSearchParams(redirect.hash.slice(1)).get('access_token');assert(token);
   const profile=await rest('/catty_profiles','POST',{user_id:raw.id,username:handle,level:'B2',tone:2},token);assert.equal(profile.status,201,'Perfil');
   const r=await http(ports.app,'/api/auth/password','POST',{username:handle,password:pass},anon,{Origin:uri(ports.app)});
   assert.equal(r.status,200,'Login por usuário');assert.equal(r.headers.get('cache-control'),'no-store');
   const session=await r.json();assert(session.access_token&&session.refresh_token);
   identities.push({email,handle,id:raw.id,token:session.access_token});
 }
 console.log('OK: dois cadastros, dois e-mails no Mailpit, confirmação e login real pelo nome de usuário via Catty.');
 const [a,b]=identities;
 const correction=await rest('/catty_learning_memory','POST',{user_id:a.id,original:'I has a cat',corrected:'I have a cat',category:'grammar'},a.token);
 assert.equal(correction.status,201,'Correção própria');
 const prior=await rest('/catty_learning_memory','GET',undefined,a.token);assert.equal((await prior.json()).length,1);
 const other=await rest('/catty_learning_memory','GET',undefined,b.token);assert.deepEqual(await other.json(),[]);
 const del=await rest('/catty_learning_memory','DELETE',undefined,a.token);assert.equal((await del.json()).length,1);
 const cleared=await rest('/catty_learning_memory','GET',undefined,a.token);assert.deepEqual(await cleared.json(),[]);
 console.log('OK: PostgREST retornou somente memória da conta dona; exclusão confirmada.');
 const rec=await auth('/recover?redirect_to='+encodeURIComponent(uri(ports.app)+'/'),{email:a.email}); assert.equal(rec.status,200);
 const recoveryLink=await mailLink(a.email,/reset/i);
 const ver=await fetch(recoveryLink,{redirect:'manual'});assert([302,303].includes(ver.status));
 const u=new URL(ver.headers.get('location'));assert.equal(u.origin,uri(ports.app));
 const params=new URLSearchParams(u.hash.slice(1));assert.equal(params.get('type'),'recovery');assert(params.get('access_token'));
 const newPass=pass+'-new';
 const edit=await http(ports.gateway,'/auth/v1/user','PUT',{password:newPass},params.get('access_token'));assert.equal(edit.status,200,'Senha alterada');
 const login=await http(ports.app,'/api/auth/password','POST',{username:a.handle,password:newPass},anon,{Origin:uri(ports.app)});assert.equal(login.status,200);
 console.log('OK: recuperação por e-mail e nova senha aceitas pelo backend Catty.');
 const noGemini=await http(ports.app,'/api/realtime-token','POST',{level:'B2',toneLevel:2},b.token,{Origin:uri(ports.app)});
 assert.equal(noGemini.status,testGeminiKey?200:503,'Emissão de acesso à voz respeita a configuração.');
 console.log(testGeminiKey?'OK: acesso autenticado à voz emitido; sem chamada ao provedor durante o startup.':'OK: voz desativada.');
 if(online){
   stageReady=true;
   console.log('Prévia restrita disponível; sem Gemini e sem e-mail externo.');
   await new Promise(r=>{process.once('SIGINT',r);process.once('SIGTERM',r);});
 }
} catch(e) {
 console.error(e?.message ?? 'Falha de inicialização no ambiente de teste.');process.exitCode=1;
} finally {
 for(const c of children.reverse())c.proc.kill();
 stageHttp?.closeAllConnections();stageHttp?.close();gateway?.closeAllConnections();gateway?.close();
 await db?.end().catch(()=>{});
 await pg.stop().catch(()=>{});
}
