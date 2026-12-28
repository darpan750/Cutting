import {useState,useRef,useEffect,useId} from 'react';
import {choices} from './design-options.js';

export function WorksheetList({label,value='',names,options,change,required=false,maxLength=250}){
  const id=useId(), list=useRef(null);
  const [open,show]=useState(false);
  const [typing,filter]=useState(false);
  const [active,highlight]=useState(-1);
  const entries=options||choices(names,'Select name');
  const query=typing?value.trim().toUpperCase():'';
  const matches=entries.slice(1).filter(([key])=>key.toUpperCase().includes(query));
  const selected=matches[active]?.[0];
  useEffect(()=>{
    if(open && active>=0)list.current?.children[active]?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[active,open]);
  function start(){
    if(open)return;
    filter(false);highlight(entries.slice(1).findIndex(([key])=>key===value));show(true);
  }
  function pick(text){
    change(text.trim().replace(/\s+/g,' '));show(false);filter(false);highlight(-1);
  }
  function keydown(e){
    if(e.nativeEvent.isComposing)return;
    const key=e.key;
    if(key==='ArrowDown'||key==='ArrowUp'){
      e.preventDefault();
      const n=matches.length;
      if(n)highlight(active<0?(key==='ArrowDown'?0:n-1):(active+(key==='ArrowDown'?1:-1)+n)%n);
      show(true);
    }else if(key==='Enter'){
      e.preventDefault();
      pick(open&&selected!=null?selected:value);
    }else if(key==='Escape'){
      e.preventDefault();e.stopPropagation();show(false);filter(false);highlight(-1);
    }else if(key==='Tab'&&open&&selected!=null&&selected!==value){
      pick(selected);
    }else if(typing&&(key==='ArrowLeft'||key==='ArrowRight')){
      const input=e.currentTarget;
      if(key==='ArrowLeft'?input.selectionStart>0:input.selectionEnd<value.length)e.stopPropagation();
    }
  }
  return <div className="field crew-list">
    <label htmlFor={id}>{label}{required&&<span aria-hidden="true" className="required"> *</span>}</label>
    <input id={id} role="combobox" aria-controls={id+'-list'} aria-expanded={open} aria-autocomplete="list"
      aria-activedescendant={open&&selected!=null?id+'-'+active:undefined} maxLength={maxLength}
      value={value} required={required} pattern={required?'.*\\S.*':undefined} placeholder={entries[0][1]} autoComplete="off"
      onChange={e=>{change(e.target.value.toUpperCase());filter(true);highlight(-1);show(true)}}
      onFocus={start} onClick={start} onBlur={()=>{show(false);filter(false);highlight(-1)}} onKeyDown={keydown}/>
    {open&&<div ref={list} role="listbox" id={id+'-list'} aria-label={label+' choices'}>
      {matches.map(([key,name],i)=><div role="option" aria-selected={i===active} key={key} id={id+'-'+i}
        onMouseDown={e=>e.preventDefault()} onClick={()=>pick(key)}>{name}</div>)}
      {query&&!matches.some(([key])=>key.toUpperCase()===query)&&<button type="button" tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>pick(value)}>Use “{value.trim()}”</button>}
      <button type="button" tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>pick('')}>Clear selection</button>
    </div>}
  </div>;
}
