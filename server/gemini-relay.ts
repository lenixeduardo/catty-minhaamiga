import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { EndSensitivity, GoogleGenAI, Modality, StartSensitivity, type Session } from '@google/genai';
import { randomBytes } from 'node:crypto';
import { buildCattyCoreInstruction, type CattyToneLevel } from './prompts/catty-core.js';
import { learningPrompt, type LearningCounts } from './learning-context.js';

export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-live-1';

/**
 * VAD otimizado para aprendizes de inglês: detecta início de fala com alta sensibilidade
 * e aguarda ~1,1 s de silêncio antes de encerrar o turno, evitando cortar o aluno no meio da frase.
 */
export const DEFAULT_VAD_CONFIG = {
  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
  endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
  prefixPaddingMs: 200,
  silenceDurationMs: 1100,
} as const;

function sanitizeRelayReason(error: unknown): string {
 const raw = error instanceof Error ? error.message : String(error ?? '');
 return raw
  .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted-key]')
  .replace(/(Bearer\s+|(?:api[_-]?key|key|token)=)[^\s&;,"']+/gi, '$1[redacted]')
  .slice(0, 200);
}

export function voiceError(error: unknown, options?: { active?: boolean }): string {
 const text=error instanceof Error?error.message:String(error);
 if(/429|quota|RESOURCE_EXHAUSTED/i.test(text))return 'Cota do Gemini atingida. Aguarde a renovação do limite gratuito e tente novamente. Nenhum provedor pago foi acionado.';
 if(/401|403|API_KEY|PERMISSION_DENIED|UNAUTHENTICATED/i.test(text))return 'O Google recusou o acesso. Verifique GEMINI_API_KEY, o projeto e a permissão para Gemini Live.';
 if(!options?.active && /404|not found|not supported/i.test(text))return 'Modelo Gemini Live indisponível para esta chave. Confira GEMINI_LIVE_MODEL no servidor.';
 return 'A conexão com Gemini Live foi interrompida. Tente novamente em instantes.';
}

export type TicketEntry = {level:string, toneLevel: CattyToneLevel, expires:number, counts?: LearningCounts};

export function createTickets() {
 const entries=new Map<string,TicketEntry>();
 const cleanup=()=>{const now=Date.now();for(const [key,item] of entries)if(item.expires<now)entries.delete(key);};
 setInterval(cleanup,30000).unref?.();
 return {
  issue(level:string, toneLevel: CattyToneLevel = 1, counts?: LearningCounts){cleanup();if(entries.size>=1000)throw Error('Muitas conexões pendentes');const value=randomBytes(32).toString('hex');entries.set(value,{level, toneLevel, expires:Date.now()+60000, ...(counts ? {counts} : {})});return value},
  consume(value:string){cleanup();const entry=entries.get(value);entries.delete(value);return entry&&entry.expires>Date.now()?entry:null},
 };
}
export function attachGeminiRelay(server:Server,tickets:ReturnType<typeof createTickets>,_instruction?:string){
 const wss=new WebSocketServer({noServer:true,maxPayload:32768});
 server.on('upgrade',(req,socket,head)=>{
  const url=new URL(req.url||'/', 'http://localhost');
  if(url.pathname!=='/api/live'){socket.destroy();return;}
  let allowed=false;
  try{
    const origin=req.headers.origin;
    if(!origin){socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
    const originHost=new URL(origin).host;
    const reqHost=req.headers.host||'';
    const allowedOrigins=(process.env.ALLOWED_ORIGINS||process.env.VITE_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
    if(allowedOrigins.length>0){
      allowed=allowedOrigins.includes(originHost)||allowedOrigins.includes(origin);
    }else if(process.env.NODE_ENV==='production'){
      // Sem allowlist, somente a própria origem do app é autorizada.
      allowed=originHost===reqHost;
    }else{
      const localHosts=['localhost:5173','127.0.0.1:5173','[::1]:5173','localhost:3000','127.0.0.1:3000',reqHost].filter(Boolean);
      allowed=localHosts.includes(originHost);
    }
  }catch{allowed=false;}
  if(!allowed){socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
  const ticket=tickets.consume(url.searchParams.get('ticket')||'');
  if(!ticket){socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');return;}
  wss.handleUpgrade(req,socket,head,peer=>{
   let live:Session|undefined,disposed=false,ready=false,setup=false;
   const send=(data:unknown)=>{if(peer.readyState===WebSocket.OPEN)peer.send(JSON.stringify(data))};
   const cleanup=()=>{if(disposed)return;disposed=true;clearTimeout(timeout);clearTimeout(duration);live?.close()};
   const fail=(message:string)=>{send({type:'error',message});peer.close(1011,'Gemini Live interrompido');cleanup()};
   const timeout=setTimeout(()=>fail('O Gemini não respondeu à conexão. Verifique a rede e tente novamente.'),20000);
   const duration=setTimeout(()=>{send({type:'error',message:'Sessão de 10 minutos encerrada. Você pode iniciar outra conversa.'});peer.close(1000);cleanup()},600000);
   const activate=()=>{if(!live||!setup||disposed||ready)return;ready=true;clearTimeout(timeout);send({type:'ready'});live.sendRealtimeInput({text:'Cumprimente em português brasileiro em uma frase curta e faça uma pergunta simples em inglês para começarmos.'})};
   peer.on('close',cleanup);peer.on('error',cleanup);
   peer.on('message',bytes=>{
    if(!ready||!live||disposed)return;
    try{const data=JSON.parse(bytes.toString());
     if(data.type==='audio'&&typeof data.data==='string'&&data.data.length<=24000&&/^[A-Za-z0-9+/]*={0,2}$/.test(data.data))live.sendRealtimeInput({audio:{data:data.data,mimeType:'audio/pcm;rate=16000'}});
     else if(data.type==='text'&&typeof data.text==='string'&&data.text.trim().length&&data.text.length<=2000)live.sendRealtimeInput({text:data.text});
     else if(data.type==='audioEnd')live.sendRealtimeInput({audioStreamEnd:true});
    }catch{fail('Não foi possível enviar o áudio ou texto ao Gemini.')}
   });
    const model = process.env.GEMINI_LIVE_MODEL || DEFAULT_GEMINI_LIVE_MODEL;
    const ai=new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY!,httpOptions:{apiVersion:'v1beta'}});
    const toneLevel = ((ticket as TicketEntry).toneLevel ?? 1) as CattyToneLevel;
    const systemInstruction = `${buildCattyCoreInstruction(toneLevel)}
Nível do aluno: ${ticket.level}.
Contexto: conversa bilíngue (pt-BR + inglês). Aceite mistura livre de idiomas. Entenda por intenção mesmo com transcrição imperfeita. Nunca exija inglês puro. Responda no idioma mais natural para o contexto, prioritizando pt-BR.${learningPrompt(ticket.counts)}`;
    void ai.live.connect({model,config:{responseModalities:[Modality.AUDIO],systemInstruction,inputAudioTranscription:{},outputAudioTranscription:{},realtimeInputConfig:{automaticActivityDetection:{...DEFAULT_VAD_CONFIG}},speechConfig:{languageCode:'pt-BR',voiceConfig:{prebuiltVoiceConfig:{voiceName:'Kore'}}}},callbacks:{onmessage:message=>{if(disposed)return;if(message.setupComplete){setup=true;activate()}const content=message.serverContent;if(!content)return;if(content.interrupted)send({type:'interrupted'});for(const part of content.modelTurn?.parts||[])if(part.inlineData?.data&&part.inlineData.mimeType?.startsWith('audio/pcm'))send({type:'audio',data:part.inlineData.data,sampleRate:Number(part.inlineData.mimeType.match(/rate=(\d+)/)?.[1]||24000)});if(content.inputTranscription?.text)send({type:'transcript',who:'Você',text:content.inputTranscription.text});if(content.outputTranscription?.text)send({type:'transcript',who:'Catty',text:content.outputTranscription.text});if(content.turnComplete)send({type:'turnComplete'});},onerror:error=>{console.warn(`[gemini-relay] error (active=${ready}, model=${model}): ${sanitizeRelayReason(error)}`);fail(voiceError(error,{active:ready}))},onclose:event=>{if(disposed)return;if(event.code!==1000){console.warn(`[gemini-relay] close (active=${ready}, model=${model}, code=${event.code}): ${sanitizeRelayReason(event.reason)}`);send({type:'error',message:voiceError(event.reason,{active:ready})})}peer.close(1000);cleanup()},}}).then(session=>{live=session;if(disposed)session.close();else activate()}).catch(error=>{console.warn(`[gemini-relay] connect failed (model=${model}): ${sanitizeRelayReason(error)}`);fail(voiceError(error,{active:false}))});
  });
 });
}
