import {CattySpeechQueue} from './catty-speech';
import {AudioLipSyncAnalyser,SILENT_LIP_SYNC_SAMPLE,type LipSyncSample} from './catty-lipsync';

const GEMINI_CONSTRAINED_WS='wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const INITIAL_GREETING='Cumprimente em português brasileiro em uma frase curta e faça uma pergunta simples em inglês para começarmos.';
const SESSION_DURATION_MS=600_000;

export type VoiceSessionTarget=
 |string
 |{mode:'ephemeral';token:string;model?:string};

export function encodePcm(samples:Float32Array):string {
 const bytes=new Uint8Array(samples.length*2),view=new DataView(bytes.buffer);
 for(let i=0;i<samples.length;i++){const x=Math.max(-1,Math.min(1,samples[i]));view.setInt16(i*2,Math.round(x<0?x*32768:x*32767),true)}
 let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary);
}

function mapGeminiCloseReason(reason:string,active:boolean):string {
 if(/429|quota|RESOURCE_EXHAUSTED/i.test(reason))return 'Cota do Gemini atingida. Aguarde a renovação do limite gratuito e tente novamente.';
 if(/401|403|API_KEY|PERMISSION_DENIED|UNAUTHENTICATED/i.test(reason))return 'O Google recusou o acesso. Verifique a chave Gemini e as permissões para Gemini Live.';
 if(!active&&/404|not found|not supported/i.test(reason))return 'Modelo Gemini Live indisponível para esta chave. Confira GEMINI_LIVE_MODEL no servidor.';
 return 'A conexão com Gemini Live foi interrompida. Tente novamente em instantes.';
}

type Handlers={speech?:(text:string)=>void;ready:()=>void;transcript:(who:'Catty'|'Você',text:string)=>void;talking:(value:boolean)=>void;turnEnded?:(interrupted:boolean)=>void;closed:()=>void;error:(message:string)=>void};

export class GeminiVoice {
 private speech=new CattySpeechQueue();
 private context=new AudioContext({latencyHint:'interactive'});
 private analyser:AnalyserNode|null=null;
 private lipSync:AudioLipSyncAnalyser|null=null;
 private socket:WebSocket|null=null;
 private media:MediaStream|null=null;
 private capture:AudioWorkletNode|null=null;
 private source:MediaStreamAudioSourceNode|null=null;
 private players=new Set<AudioBufferSourceNode>();
 private cursor=0;private disposed=false;private ready=false;private muted=false;
 private captureReady=false;private serverReady=false;
 private transport:'relay'|'ephemeral'='relay';
 private greeted=false;
 private rxQueue:Promise<void>=Promise.resolve();
 private timeout:ReturnType<typeof setTimeout>|undefined;
 private durationTimeout:ReturnType<typeof setTimeout>|undefined;
 constructor(private handlers:Handlers){
  if(typeof this.context.createAnalyser==='function'){
   this.analyser=this.context.createAnalyser();
   this.analyser.connect(this.context.destination);
   this.lipSync=new AudioLipSyncAnalyser(this.analyser,this.context.sampleRate||48000);
  }
  void this.context.resume().catch(()=>{});
 }
 sampleLipSync():LipSyncSample{
  if(this.disposed||!this.players.size||!this.lipSync)return SILENT_LIP_SYNC_SAMPLE;
  return this.lipSync.sample();
 }
 private activate(){
  if(this.disposed||this.ready||!this.captureReady||!this.serverReady)return;
  clearTimeout(this.timeout);this.ready=true;this.handlers.ready();
 }
 private async prepareCapture(){
  const mediaTask=navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}}).then(media=>{
   if(this.disposed){media.getTracks().forEach(track=>track.stop());return}
   this.media=media;
  });
  await Promise.all([mediaTask,this.context.audioWorklet.addModule('/pcm-capture.js'),this.context.resume()]);
  if(this.disposed)return;
  this.source=this.context.createMediaStreamSource(this.media!);
  this.capture=new AudioWorkletNode(this.context,'pcm-capture');
  this.source.connect(this.capture);this.capture.connect(this.context.destination);
  this.capture.port.onmessage=event=>{
   if(!this.ready||this.muted||this.socket?.readyState!==WebSocket.OPEN||this.socket.bufferedAmount>=65536)return;
   const encoded=encodePcm(event.data);
   if(this.transport==='ephemeral'){
    this.socket.send(JSON.stringify({realtimeInput:{audio:{data:encoded,mimeType:'audio/pcm;rate=16000'}}}));
   }else{
    this.socket.send(JSON.stringify({type:'audio',data:encoded}));
   }
  };
  this.captureReady=true;this.activate();
 }
 async start(target:VoiceSessionTarget|Promise<VoiceSessionTarget>,options?:{textOnly?:boolean}){
  if(this.disposed)return;
  try{
   const captureTask=options?.textOnly
    ?Promise.resolve().then(()=>{if(this.disposed)return;void this.context.resume().catch(()=>{});this.captureReady=true;this.activate()})
    :this.prepareCapture();
   await Promise.all([captureTask,Promise.resolve(target).then(value=>{if(!this.disposed)this.connect(value)})]);
  }catch(error){this.close();throw error}
 }
 private connect(target:VoiceSessionTarget){
  if(typeof target==='string'){
   this.transport='relay';
   this.connectRelay(target);
   return;
  }
  this.transport='ephemeral';
  this.connectEphemeral(target.token,target.model||'gemini-live-1');
 }
 private connectRelay(ticket:string){
  this.socket=new WebSocket(`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}/api/live?ticket=${encodeURIComponent(ticket)}`);
  this.timeout=setTimeout(()=>this.handlers.error('Tempo de conexão excedido. Verifique a rede e a chave Gemini.'),25000);
  this.socket.onmessage=event=>{if(this.disposed)return;try{const data=JSON.parse(event.data);
   if(data.type==='ready'){clearTimeout(this.timeout);this.serverReady=true;this.activate()}
   if(data.type==='transcript'){if(data.who==='Catty'){this.speech.transcript(data.text);this.handlers.speech?.(this.speech.text)}this.handlers.transcript(data.who,data.text)}
   if(data.type==='audio')this.play(data.data,data.sampleRate);
   if(data.type==='interrupted'){this.clearAudio();this.handlers.turnEnded?.(true)}
   if(data.type==='turnComplete'){this.speech.endTurn();this.handlers.turnEnded?.(false)}
   if(data.type==='error')this.handlers.error(data.message);
  }catch{this.handlers.error('Resposta de áudio inválida do servidor.') }};
  this.socket.onerror=()=>{if(!this.disposed)this.handlers.error('Falha na conexão de voz. Verifique se a API do Catty está rodando e se a chave permite Gemini Live.')};
  this.socket.onclose=()=>{if(!this.disposed)this.handlers.closed()};
 }
 private connectEphemeral(token:string,model:string){
  const cleanModel=model.replace(/^models\//,'');
  this.socket=new WebSocket(`${GEMINI_CONSTRAINED_WS}?access_token=${encodeURIComponent(token)}`);
  this.timeout=setTimeout(()=>this.handlers.error('Tempo de conexão excedido. Verifique a rede e a chave Gemini.'),25000);
  this.socket.onopen=()=>{
   if(this.disposed||this.socket?.readyState!==WebSocket.OPEN)return;
   this.socket.send(JSON.stringify({setup:{model:`models/${cleanModel}`}}));
  };
  this.socket.onmessage=event=>{
   if(this.disposed)return;
   if(typeof event.data==='string'){
    this.handleEphemeralPayload(event.data);
    return;
   }
   this.rxQueue=this.rxQueue.then(async()=>{
    if(this.disposed)return;
    let text='';
    if(event.data instanceof ArrayBuffer){
     text=new TextDecoder().decode(event.data);
    }else if(event.data&&typeof (event.data as Blob).text==='function'){
     text=await (event.data as Blob).text();
    }else{
     return;
    }
    if(!this.disposed)this.handleEphemeralPayload(text);
   }).catch(()=>{if(!this.disposed)this.handlers.error('Resposta de áudio inválida do Gemini.')});
  };
  this.socket.onerror=()=>{if(!this.disposed)this.handlers.error('Falha na conexão de voz com o Gemini Live. Verifique a rede e tente novamente.')};
  this.socket.onclose=(event?:CloseEvent)=>{
   if(this.disposed)return;
   if(event&&typeof event.code==='number'&&event.code!==1000&&event.code!==1005){
    this.handlers.error(mapGeminiCloseReason(event.reason||'',this.serverReady));
    return;
   }
   this.handlers.closed();
  };
 }
 private handleEphemeralPayload(raw:string){
  try{
   const msg=JSON.parse(raw) as {
    setupComplete?:unknown;
    serverContent?:{
     interrupted?:boolean;
     turnComplete?:boolean;
     inputTranscription?:{text?:string};
     outputTranscription?:{text?:string};
     modelTurn?:{parts?:Array<{inlineData?:{data?:string;mimeType?:string}}>};
    };
   };
   if(msg.setupComplete){
    clearTimeout(this.timeout);
    this.serverReady=true;
    if(!this.durationTimeout){
     this.durationTimeout=setTimeout(()=>{
      if(!this.disposed)this.handlers.error('Sessão de 10 minutos encerrada. Você pode iniciar outra conversa.');
     },SESSION_DURATION_MS);
    }
    this.activate();
    if(!this.greeted&&this.socket?.readyState===WebSocket.OPEN){
     this.greeted=true;
     this.socket.send(JSON.stringify({realtimeInput:{text:INITIAL_GREETING}}));
    }
   }
   const content=msg.serverContent;
   if(!content)return;
   if(content.interrupted){this.clearAudio();this.handlers.turnEnded?.(true)}
   for(const part of content.modelTurn?.parts||[]){
    if(part.inlineData?.data&&part.inlineData.mimeType?.startsWith('audio/pcm')){
     const rate=Number(part.inlineData.mimeType.match(/rate=(\d+)/)?.[1]||24000);
     this.play(part.inlineData.data,rate);
    }
   }
   if(content.inputTranscription?.text)this.handlers.transcript('Você',content.inputTranscription.text);
   if(content.outputTranscription?.text){
    this.speech.transcript(content.outputTranscription.text);
    this.handlers.speech?.(this.speech.text);
    this.handlers.transcript('Catty',content.outputTranscription.text);
   }
   if(content.turnComplete){this.speech.endTurn();this.handlers.turnEnded?.(false)}
  }catch{
   this.handlers.error('Resposta de áudio inválida do Gemini.');
  }
 }
 private play(encoded:string,rate:number){
  const raw=atob(encoded);if(raw.length%2||![16000,24000,48000].includes(rate))return;
  const view=new DataView(Uint8Array.from(raw,c=>c.charCodeAt(0)).buffer);
  const buffer=this.context.createBuffer(1,raw.length/2,rate),samples=buffer.getChannelData(0);
  for(let i=0;i<samples.length;i++)samples[i]=view.getInt16(i*2,true)/32768;
  const player=this.context.createBufferSource();player.buffer=buffer;player.connect(this.analyser??this.context.destination);
  const speechId=this.speech.enqueue();
  this.players.add(player);this.handlers.speech?.(this.speech.text);this.handlers.talking(true);
  player.onended=()=>{this.players.delete(player);this.speech.finish(speechId);this.handlers.speech?.(this.speech.text);if(!this.players.size)this.handlers.talking(false)};
  const at=Math.max(this.cursor,this.context.currentTime);player.start(at);this.cursor=at+buffer.duration;
 }
 private clearAudio(){for(const player of this.players){player.onended=null;try{player.stop()}catch{}player.disconnect()}this.players.clear();this.speech.reset();this.handlers.speech?.('');this.cursor=0;this.handlers.talking(false)}
 sendText(text:string){
  if(!this.ready||this.socket?.readyState!==WebSocket.OPEN)return;
  const trimmed=text.slice(0,2000);
  if(this.transport==='ephemeral'){
   this.socket.send(JSON.stringify({realtimeInput:{text:trimmed}}));
  }else{
   this.socket.send(JSON.stringify({type:'text',text:trimmed}));
  }
 }
 setMuted(value:boolean){
  this.muted=value;
  this.media?.getAudioTracks().forEach(track=>track.enabled=!value);
  if(value&&this.socket?.readyState===WebSocket.OPEN){
   if(this.transport==='ephemeral'){
    this.socket.send(JSON.stringify({realtimeInput:{audioStreamEnd:true}}));
   }else{
    this.socket.send(JSON.stringify({type:'audioEnd'}));
   }
  }
 }
 close(){if(this.disposed)return;this.disposed=true;this.ready=false;clearTimeout(this.timeout);clearTimeout(this.durationTimeout);this.capture?.disconnect();this.source?.disconnect();this.analyser?.disconnect();this.analyser=null;this.lipSync=null;this.media?.getTracks().forEach(track=>track.stop());this.socket?.close();this.clearAudio();void this.context.close().catch(()=>{})}
}
