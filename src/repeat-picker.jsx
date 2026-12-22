import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { client } from './api.js';
import { dateLabel, fieldVisible } from './model.js';
import { findRepeatLots, lotKey } from './repeat.js';
import { Field } from './ui.jsx';

function Thumbnail({ lot, loadPhoto }) {
  const [image,setImage] = useState();
  const { lot_no } = lot;
  const design_photo_id = lot.design_photo_id || lot.design_photo_2_id;
  useEffect(() => {
    if (!design_photo_id) return;
    let active = true;
    loadPhoto(lot_no,design_photo_id).then(
      data => { if (active) setImage(data || null); },
      () => { if (active) setImage(null); }
    );
    return () => { active = false; };
  },[design_photo_id,lot_no,loadPhoto]);
  if (image) return <img className="match-photo" alt={'Design for lot ' + lot_no}
    src={'data:image/jpeg;base64,' + image} onError={() => setImage(null)}/>;
  return <span className="match-photo">{!design_photo_id ? 'No photo' : image === null ? 'Unavailable' : '…'}</span>;
}

export function RepeatPicker({ value, current, disabled, settings, search, loadPhoto }) {
  const id = useId();
  const picker = useRef(null);
  const list = useRef(null);
  const [open,setOpen] = useState(false);
  const [cursor,setCursor] = useState(-1);
  const [result,setResult] = useState(null);
  const term = open && !disabled ? lotKey(value) : '';
  const exclude = lotKey(current);
  const ready = term && result?.term === term && result.exclude === exclude;
  const rows = ready ? result.rows : [];
  const expanded = !!term;
  const selected = rows[cursor] ? cursor : -1;

  // The mobile keyboard can shrink the visible area without resizing the page.
  useLayoutEffect(() => {
    if (!expanded) return;
    const root = picker.current;
    const dialog = root.closest('.dialog-body');
    const viewport = window.visualViewport;
    function position() {
      const box = root.getBoundingClientRect();
      const clip = dialog?.getBoundingClientRect();
      const top = viewport?.offsetTop || 0;
      const bottom = top + (viewport?.height || window.innerHeight);
      const above = box.top - Math.max(top,clip?.top ?? top) - 10;
      const below = Math.min(bottom,clip?.bottom ?? bottom) - box.bottom - 10;
      const up = below < 240 && above > below;
      root.classList.toggle('open-up',up);
      root.style.setProperty('--menu-room',Math.max(80,Math.floor(up ? above : below)) + 'px');
    }
    position();
    const targets = [window,viewport,dialog].filter(Boolean);
    for (const target of targets) {
      target.addEventListener('resize',position);
      target.addEventListener('scroll',position);
    }
    return () => {
      for (const target of targets) {
        target.removeEventListener('resize',position);
        target.removeEventListener('scroll',position);
      }
    };
  },[expanded]);

  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const rows = await findRepeatLots(client,term,exclude,signal);
        if (!signal.aborted) setResult({ term,exclude,rows });
      } catch {
        if (!signal.aborted) setResult({ term,exclude,rows:[],failed:true });
      }
    },180);
    return () => { clearTimeout(timer); controller.abort(); };
  },[term,exclude]);

  useEffect(() => {
    if (selected >= 0) list.current?.children[selected]?.scrollIntoView({ block:'nearest' });
  },[selected]);

  function close() {
    setOpen(false);
    setCursor(-1);
    setResult(null);
  }
  function choose(row) {
    close();
    search(row.lot_no,true);
  }
  function onKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter') {
      // Enter here must never submit the entire cutting.
      event.preventDefault();
      if (rows.length) choose(rows[selected < 0 ? 0 : selected]);
      else close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const down = event.key === 'ArrowDown';
      if (!rows.length) setCursor(down ? 0 : -1);
      else if (selected < 0) setCursor(down ? 0 : rows.length - 1);
      else setCursor((selected + (down ? 1 : -1) + rows.length) % rows.length);
    }
  }
  const status = !ready ? 'Finding lots…' : result.failed ? 'Suggestions unavailable. Enter the full number.' :
    rows.length ? rows.length + ' matching ' + (rows.length === 1 ? 'lot' : 'lots') : 'No matching lots';
  return <div className="repeat-picker" ref={picker}>
    <Field label="Repeat Lot No." value={value} maxLength={60} placeholder="Previous lot number"
      disabled={disabled} autoComplete="off" spellCheck={false} role="combobox" aria-autocomplete="list"
      aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      aria-activedescendant={selected >= 0 ? id + '-' + selected : undefined}
      change={text => { setCursor(-1); setOpen(true); search(text,false); }}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={close} onKeyDown={onKeyDown}/>
    {expanded && <div className="repeat-menu" data-partial={rows.length > 0 && rows[0].lot_no !== term}
      onMouseDown={event => event.preventDefault()}>
      <div className={rows.length ? 'sr-only' : 'match-status'} role="status">{status}</div>
      <div id={id} ref={list} role="listbox" aria-label="Matching lots" aria-busy={!ready}>
        {rows.map((lot,index) => {
          const details = [
            fieldVisible(settings,'lot','sort_no') && lot.sort_no && 'Sort ' + lot.sort_no,
            fieldVisible(settings,'lot','fit') && lot.fit,
            fieldVisible(settings,'lot','belt_type') && lot.belt_type,
            dateLabel(lot.cutting_date),
          ].filter(Boolean).join(' · ');
          return <div className="lot-match" role="option" aria-selected={selected === index}
            key={lot.lot_no} id={id + '-' + index} onClick={() => choose(lot)}>
            <Thumbnail key={lot.design_photo_id || lot.design_photo_2_id} lot={lot} loadPhoto={loadPhoto}/>
            <div><strong>Lot {lot.lot_no}</strong><span>{details}</span></div>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>
          </div>;
        })}
      </div>
    </div>}
  </div>;
}
