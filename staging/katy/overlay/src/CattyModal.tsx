import React, {useEffect, useRef} from 'react';
import {X} from 'lucide-react';

export function CattyModal({id,title,onClose,children}:{id:string;title:string;onClose:()=>void;children:React.ReactNode}) {
  const panel=useRef<HTMLElement>(null);
  const close=useRef(onClose);
  close.current=onClose;
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const node=panel.current!;
    node.focus();
    const handle=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();close.current();return;}
      if(event.key!=='Tab')return;
      const focusable=[...node.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href]')].filter(el=>el.getClientRects().length);
      const first=focusable[0],last=focusable.at(-1);
      if(!first){event.preventDefault();return;}
      if(!focusable.includes(document.activeElement as HTMLElement) || (event.shiftKey ? document.activeElement===first : document.activeElement===last)){
        event.preventDefault();(event.shiftKey?last:first)?.focus();
      }
    };
    document.addEventListener('keydown',handle);
    return()=>{document.removeEventListener('keydown',handle);if(previous?.isConnected)previous.focus()};
  },[]);
  return <div className="modal-backdrop" onClick={onClose}><section ref={panel} tabIndex={-1} className="settings-panel catty-dialog" role="dialog" aria-modal="true" aria-labelledby={id} onClick={e=>e.stopPropagation()}><div><h2 id={id}>{title}</h2><button className="icon-button" aria-label="Fechar janela" onClick={onClose}><X/></button></div>{children}</section></div>;
}
