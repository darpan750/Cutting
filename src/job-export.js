import { dateLabel } from './model.js';

// Render the saved review tables into A4 pages with system fonts for local scripts.
export async function exportCard(action,lot,card,payment,photoCount,counts){
  const root=document.querySelector('.job-card.expanded');
  const photos=[...root.querySelectorAll('.photo-preview img')];
  if(photos.length!==photoCount) throw Error('Wait for the design photos to load and try again.');
  const {jsPDF}=await import('jspdf');
  await Promise.all(photos.map(img=>img.decode()));
  if(!root.isConnected) return;
  const pdf=new jsPDF({unit:'px',format:[1240,1754],hotfixes:['px_scaling']});
  const canvas=document.createElement('canvas');
  canvas.width=1240;canvas.height=1754;
  const ctx=canvas.getContext('2d');
  const navy='#112d45',teal='#00786c';
  let y=0,page=1;
  function text(value,x,top,width,size=22,bold=false,color=navy){
    ctx.fillStyle=color;ctx.font=(bold?'bold ':'')+size+'px "Segoe UI", sans-serif';
    ctx.fillText(String(value),x,top,width);
  }
  function fill(color,x,y,w,h){ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
  function start(){
    fill('white',0,0,1240,1754);fill(navy,44,44,1152,86);
    text('STITCHING JOB CARD    /    '+lot.lot_no,68,99,985,32,true,'white');
    text(page,1130,99,48,24,true,'white');y=152;
  }
  function finish(){pdf.addImage(canvas.toDataURL('image/jpeg',.95),'JPEG',0,0,1240,1754);}
  function space(h){
    if(y+h<=1700)return false;
    finish();pdf.addPage();page++;start();return true;
  }
  function lines(value,width){
    ctx.font='22px "Segoe UI", sans-serif';
    return String(value).split('\n').flatMap(line=>{
      const out=[];let part='';
      for(const c of line){
        if(ctx.measureText(part+c).width>width){out.push(part);part='';}
        part+=c;
      }
      return [...out,part];
    });
  }
  function row(values,widths,shade,repeat,sizeCount=0){
    const numeric=i=>sizeCount>0 && i>0 && i<=sizeCount+1;
    const cells=values.map((v,i)=>numeric(i)?[v]:lines(v,widths[i]-16));
    const h=Math.max(...cells.map(c=>c.length))*29+16;
    if(space(h)&&repeat)repeat();
    let x=44;
    cells.forEach((parts,i)=>{
      fill(shade||'white',x,y,widths[i],h);
      ctx.strokeStyle='#b6c7d6';ctx.strokeRect(x,y,widths[i],h);
      if(numeric(i)){
        ctx.textAlign='center';
        text(parts[0],x+widths[i]/2,y+30,widths[i]-Math.min(8,widths[i]*0.18),22,!!shade);
        ctx.textAlign='left';
      }else parts.forEach((v,n)=>text(v,x+8,y+30+n*29,widths[i]-16,22,!!shade));
      x+=widths[i];
    });
    y+=h;
  }
  function heading(title){
    space(160);text(title,44,y+44,1140,28,true,teal);y+=64;
  }
  start();
  text([lot.fit,lot.belt_type].filter(Boolean).join('   /   '),44,y+52,790,42,true);
  text('Jobber  '+card.worker,44,y+92,375,24,true,teal);
  text('Washer Name  '+(card.washer||'—'),444,y+92,390,24,true,teal);
  text('Outward Date  '+dateLabel(card.issued_on),44,y+132,375);
  text('Inward Date  '+dateLabel(card.inward_on),444,y+132,390);
  text('Number of days  '+(counts.days??'—'),44,y+168,375);
  text('Rate '+(card.rate?'₹'+card.rate+' / pc':'—')+'     •     '+payment,444,y+168,390);
  photos.forEach((img,i)=>{
    const scale=Math.min(160/img.naturalWidth,180/img.naturalHeight);
    ctx.drawImage(img,850+175*i,y,img.naturalWidth*scale,img.naturalHeight*scale);
  });
  y+=194;
  fill('#e3ebf3',44,y,1152,50);
  [['Outward pieces',counts.outward],['Inward pieces',counts.inward],['Samples',counts.samples],['Short',counts.short]]
    .forEach(([label,n],i)=>text(label+'  '+(n??'—'),56+i*288,y+33,264,22,true,teal));
  y+=50;
  for(const [selector,title] of [['.job-table','Size-wise cutting'],['.accessories','Stitching Instructions & Accessories']]){
    const [head,...rows]=Array.from(root.querySelector(selector).rows,r=>Array.from(r.cells,c=>c.textContent.trim()));
    const grid=selector==='.job-table',sizes=grid?head.length-4:0;
    // Reserve the label and jobwork columns, sharing the rest across every size.
    const widths=grid?[sizes?176:808,...Array(sizes).fill(632/(sizes||1)),76,144,124]:[225,540,175,212];
    function header(){
      heading(title);
      row(head,widths,'#e3ebf3',null,sizes);
    }
    header();
    rows.forEach((r,n)=>row(r,widths,grid&&n===rows.length-1?'#cceee8':null,header,sizes));
  }
  heading('Narration');
  for(const line of lines(card.narration||'—',1140)){space(32);text(line,44,y+25,1152);y+=32;}
  finish();
  const name='Job-card-'+lot.lot_no.replace(/[^a-z0-9_-]/gi,'_')+'.pdf';
  const file=new File([pdf.output('blob')],name,{type:'application/pdf'});
  if(action==='share' && navigator.share && navigator.canShare?.({files:[file]})){
    try{return await navigator.share({files:[file],title:name});}
    catch(e){if(e.name==='AbortError')return;}
  }
  const a=document.createElement('a');
  a.href=URL.createObjectURL(file);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  if(action==='share')return 'Direct sharing is unavailable. Attach the downloaded PDF in WhatsApp or email.';
}
