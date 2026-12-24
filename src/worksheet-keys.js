const boxes = 'input:not([type=file],[type=hidden],[type=checkbox],[type=radio],[readonly]):enabled, select:enabled';
const visible = field => field?.getClientRects().length > 0;

// Use real column positions even on scrolled grids with a frozen bale column.
// Skip calculated fields, including balance metres when a rate is entered.
function sameColumn(cell,step) {
  const rows=cell.parentElement.parentElement.rows;
  for(let i=cell.parentElement.sectionRowIndex+step;rows[i];i+=step) {
    const field=rows[i].cells[cell.cellIndex]?.querySelector(boxes);
    if(visible(field)) return field;
  }
}

// Other fields wrap to a different number of columns on smaller screens.
function verticalField(fields,from,step) {
  const rect=from.getBoundingClientRect();
  const x=rect.left+rect.width/2;
  let best, distance=Infinity, offset=Infinity;
  for(const field of fields) {
    const r=field.getBoundingClientRect();
    const dy=step>0 ? r.top-rect.bottom : rect.top-r.bottom;
    if(!r.width || dy<0 || dy>distance+5) continue;
    const dx=Math.abs(r.left+r.width/2-x);
    if(dy<distance-5 || dx<offset) {
      best=field;
      distance=dy;
      offset=dx;
    }
  }
  return best;
}

export function moveWorksheetFocus(event) {
  const {key,target,currentTarget}=event;
  if(event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey ||
     event.shiftKey || event.metaKey || !target.matches(boxes) ||
     !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key)) return;
  // Keep the browser's own selection controls while its picker is open.
  if(target.matches('select') && CSS.supports('selector(:open)') && target.matches(':open')) return;
  event.preventDefault();
  const step=key==='ArrowLeft' || key==='ArrowUp' ? -1 : 1;
  const vertical=key==='ArrowUp' || key==='ArrowDown';
  const cell=target.closest('tbody td');
  let next;
  if(vertical && cell && getComputedStyle(cell.parentElement).display==='table-row') {
    next=sameColumn(cell,step);
  } else {
    const fields=[...currentTarget.querySelectorAll(boxes)];
    if(vertical) next=verticalField(fields,target,step);
    else {
      for(let i=fields.indexOf(target)+step;fields[i];i+=step) {
        if(visible(fields[i])) { next=fields[i]; break; }
      }
    }
  }
  if(!next) return;
  next.focus({preventScroll:true});
  if(next.matches('input:not([type=date])')) next.select();
  next.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
}
