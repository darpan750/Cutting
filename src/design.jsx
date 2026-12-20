import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { rpc, useResource } from './api.js';
import { Dialog, ErrorNotice } from './ui.jsx';
import { applyRepeat, changeReference, lotKey, photoLoader, repeatDetails } from './repeat.js';
import { RepeatPicker } from './repeat-picker.jsx';

const prefix = 'data:image/jpeg;base64,';

// Re-encode pixels only. No original filenames, location or EXIF data are uploaded.
function encodePhoto(source,width,height) {
  if (!width || !height) throw new Error('The photo could not be read. Choose another image.');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  for (const [edge,quality] of [[1440,0.84],[1280,0.76],[1024,0.7],[800,0.6],[640,0.5]]) {
    const scale = Math.min(1,edge / Math.max(width,height));
    canvas.width = Math.max(1,Math.round(width * scale));
    canvas.height = Math.max(1,Math.round(height * scale));
    context.fillStyle = '#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(source,0,0,canvas.width,canvas.height);
    const url = canvas.toDataURL('image/jpeg',quality);
    if (url.startsWith(prefix) && url.length - prefix.length <= 349524) return url.slice(prefix.length);
  }
  throw new Error('Could not resize the photo. Choose a smaller image.');
}

async function readPhoto(file) {
  if (file.size > 25 * 1024 * 1024) throw new Error('Choose an image up to 25 MB.');
  if (!/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(file.type) &&
      !(file.type === '' && /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name)))
    throw new Error('Choose a photo such as a JPG, PNG or WebP image.');
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    try { await image.decode(); }
    catch { throw new Error('This browser could not open that photo. Try a JPG or PNG.'); }
    return encodePhoto(image,image.naturalWidth,image.naturalHeight);
  } finally { URL.revokeObjectURL(image.src); }
}

function Camera({ close, attach }) {
  const video = useRef(null);
  const [ready,setReady] = useState(false);
  const [error,setError] = useState(null);
  useEffect(() => {
    let closed = false;
    let stream;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:{ ideal:'environment' } },audio:false });
        if (closed) return stop();
        video.current.srcObject = stream;
        await video.current.play();
      } catch {
        stop();
        if (!closed) setError(new Error('Camera unavailable. Check camera access or close this window and choose Gallery.'));
      }
    }
    start();
    return () => { closed = true; stop(); };
  },[]);
  function capture() {
    const frame = video.current;
    try { attach(encodePhoto(frame,frame.videoWidth,frame.videoHeight)); close(); }
    catch (failure) { setError(failure); }
  }
  return <Dialog title="Camera" close={close}>
    <div className="dialog-body">
      <ErrorNotice error={error}/>
      <video className="design-image" ref={video} muted playsInline autoPlay hidden={!!error && !ready}
        onLoadedData={() => setReady(true)} aria-label="Camera preview"/>
    </div>
    <div className="dialog-footer"><button type="button" className="button primary" onClick={capture} disabled={!ready}>Take photo</button></div>
  </Dialog>;
}

function Photo({ photo }) {
  const [expanded,setExpanded] = useState(false);
  return <>
    <button type="button" className="photo-preview" aria-label="Enlarge design photo" onClick={() => setExpanded(true)}>
      <img src={prefix + photo} alt="Design photo"/>
    </button>
    {expanded && <Dialog title="Design photo" close={() => setExpanded(false)}>
      <img className="design-image" src={prefix + photo} alt="Enlarged design"/>
    </Dialog>}
  </>;
}

export function SavedPhoto({ lot }) {
  const { lot_no, design_photo_id } = lot;
  const load = useCallback(async () => {
    const photo = await rpc('design_photo',{ lot:lot_no,photo_id:design_photo_id });
    if (!photo) throw new Error('Photo unavailable. Refresh the lot to see its latest design.');
    return photo;
  },[lot_no,design_photo_id]);
  const { data, error, refresh } = useResource(load,design_photo_id);
  if (error) return <ErrorNotice error={error} retry={refresh}/>;
  return data ? <Photo photo={data}/> : <span role="status">Loading photo…</span>;
}

function useRepeat({ draft, settings, update, working, setWorking }) {
  const [lookup,setLookup] = useState(null);
  const [loadPhoto] = useState(() => photoLoader(rpc));
  const ref = lotKey(draft.repeat_lot_no);
  const self = !!ref && ref === lotKey(draft.lot_no);
  const active = lookup?.ref === ref ? lookup : null;
  const loading = !!active?.loading;

  const direct = !!active?.direct;
  function search(value,selected = false) {
    const key = lotKey(value);
    if (key === ref) {
      if (value !== draft.repeat_lot_no) update({ repeat_lot_no:value });
      if (!selected || (active && !active.retry && !loading)) return;
    } else update(changeReference(draft,value));
    const start = !!key && key !== lotKey(draft.lot_no);
    setLookup(start ? { ref:key,loading:true,direct:selected } : null);
    setWorking(start);
  }
  function fill(details,replace = false,warning = '') {
    const { patch,filled,kept } = applyRepeat(draft,details,settings,replace);
    if (filled.length) update(patch);
    const message = [
      filled.length ? 'Copied ' + filled.join(', ') + ' from lot ' + ref + '.' : 'Lot ' + ref + ' found.',
      kept.length ? 'Kept your ' + kept.join(', ') + '.' : '',
      ...details.notes,warning,
    ].filter(Boolean).join(' ');
    setLookup({ ref,message,details:kept.length ? details : null,retry:!!warning });
  }

  // Read the latest form when the request finishes, including any manual edits
  // made while the photo was loading. Cancel obsolete requests on every change.
  const complete = useEffectEvent((record,photo,warning) => {
    if (record) fill(repeatDetails(record,photo,settings,!!draft.rows),false,warning);
    else setLookup({ ref,message:warning,retry:true });
    setWorking(false);
  });
  useEffect(() => {
    if (!loading) return;
    if (self) { setWorking(false); setLookup(null); return; }
    let cancelled = false;
    const timeout = setTimeout(() => {
      cancelled = true;
      complete(null,null,'Lot lookup timed out. Check your connection and try again.');
    },15000);
    const timer = setTimeout(async () => {
      try {
        const record = await rpc('lot_record',{ lot:ref });
        if (cancelled) return;
        if (!record?.lot || record.lot.archived) {
          complete(null,null,'Lot ' + ref + ' not found in the active register. You can keep it as a manual reference.');
          return;
        }
        const id = record.lot.design_photo_id;
        let photo;
        if (id) {
          try { photo = await loadPhoto(ref,id); }
          catch { photo = null; }
        }
        if (!cancelled) complete(record,photo,id && !photo ? 'Could not load the photo.' : '');
      } catch {
        if (!cancelled) complete(null,null,'Could not look up lot ' + ref + '. Check your connection and try again.');
      }
    },direct ? 0 : 350);
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(timeout); };
  },[ref,loading,self,setWorking,direct,loadPhoto]);

  const message = self ? 'Enter a different repeat lot number.' :
    loading ? 'Looking up lot ' + ref + '…' : active?.message;
  return { loading,search,loadPhoto,feedback:ref && <div className="repeat-feedback" role="status">
    <span>{message}</span>
    {!self && (!active || active.retry) && <button type="button" className="button small" disabled={working}
      onClick={() => search(ref,true)}>{active ? 'Retry' : 'Load details'}</button>}
    {!self && active?.details && <button type="button" className="button small" disabled={working}
      onClick={() => fill(active.details,true)}>Use previous lot details</button>}
  </div> };
}

export function DesignFields({ draft, settings, update, working, setWorking }) {
  const gallery = useRef(null);
  const camera = useRef(null);
  const [open,setOpen] = useState(false);
  const [error,setError] = useState(null);
  const existing = draft.design_photo === undefined && draft.design_photo_id;
  const repeat = useRepeat({ draft,settings,update,working,setWorking });
  function attach(photo) {
    update({ design_photo:photo });
    setError(null);
  }
  async function selected(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError(null);
    setWorking(true);
    try { attach(await readPhoto(file)); }
    catch (failure) { setError(failure); }
    finally { setWorking(false); }
  }
  function takePhoto() {
    if ('capture' in camera.current || !navigator.mediaDevices?.getUserMedia) camera.current.click();
    else setOpen(true);
  }
  return <div className="design-fields">
    <RepeatPicker value={draft.repeat_lot_no} current={draft.lot_no} settings={settings} loadPhoto={repeat.loadPhoto}
      disabled={working && !repeat.loading} search={(text,selected) => { setError(null); repeat.search(text,selected); }}/>
    <div className="design-picker" role="group" aria-label="Design photo">
      <strong>Design photo</strong>
      <input hidden ref={camera} type="file" aria-label="Capture design photo" accept="image/*" capture="environment" onChange={selected}/>
      <input hidden ref={gallery} type="file" aria-label="Upload design photo" accept="image/*" onChange={selected}/>
      {existing ? <SavedPhoto lot={draft}/> : draft.design_photo && <Photo photo={draft.design_photo}/>}
      <div className="design-buttons">
        <button type="button" className="button" disabled={working} onClick={takePhoto}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5h4L9 3h6l2 3.5h4a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/></svg>
          Camera
        </button>
        <button type="button" className="button" disabled={working} onClick={() => gallery.current.click()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.7"/><path d="m3 18 5-5 3 3 5-6 5 6"/></svg>
          Gallery
        </button>
        {(existing || draft.design_photo) && <button type="button" className="button delete" disabled={working} onClick={() => attach(null)}>Remove photo</button>}
      </div>
      {working && !repeat.loading && <span role="status">Preparing photo…</span>}
      <ErrorNotice error={error}/>
    </div>
    {repeat.feedback}
    {open && <Camera attach={attach} close={() => setOpen(false)}/>}
  </div>;
}
