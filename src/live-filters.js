import {useEffect,useState} from 'react';

export function useLiveFilters(initial) {
  const [draft,setDraft]=useState(initial);
  const [applied,setApplied]=useState(initial);
  const [page,setPage]=useState(0);
  const invalid=!!(draft.start_on && draft.end_on && draft.start_on>draft.end_on);
  const pending=draft!==applied;

  function apply(next){
    setApplied(next);
    setPage(0);
  }
  useEffect(()=>{
    if(!pending || invalid)return;
    const timer=setTimeout(()=>apply(draft),180);
    return ()=>clearTimeout(timer);
  },[draft,pending,invalid]);

  function change(key,value,immediate){
    const next={...draft,[key]:value};
    setDraft(next);
    if((immediate || !value) && !(next.start_on && next.end_on && next.start_on>next.end_on))apply(next);
  }
  function submit(event){
    event.preventDefault();
    if(!invalid)apply(draft);
  }
  function clear(){
    setDraft(initial);
    apply(initial);
  }
  return {draft,applied,page,setPage,change,submit,clear,invalid,pending};
}
