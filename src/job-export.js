import { dateLabel } from './model.js';

function printCard(canvas){
  const style=document.createElement('style');
  style.textContent=`
    @page {size:A4 portrait;margin:0}
    #card-print {display:none}
    @media print {
      html,body {margin:0!important;padding:0!important;height:auto!important;min-height:0!important}
      body > :not(#card-print) {display:none!important}
      #card-print {display:block!important;width:100%;height:99vh;object-fit:contain}
    }`;
  canvas.id='card-print';
  document.head.append(style);
  document.body.append(canvas);
  const cleanup=()=>{
    canvas.remove();style.remove();
    window.removeEventListener('afterprint',cleanup);
    window.removeEventListener('pointerdown',cleanup);
    window.removeEventListener('keydown',cleanup);
  };
  window.addEventListener('afterprint',cleanup);
  // Some mobile browsers do not fire afterprint when the dialog is dismissed.
  window.addEventListener('pointerdown',cleanup);
  window.addEventListener('keydown',cleanup);
  try{window.print();}catch(error){cleanup();throw error;}
}

// Measure wrapped rows before drawing the same A4 sheet for all three actions.
export async function exportCard(action,lot,card,payment,photoCount,counts,printing=false){
  const root=document.querySelector('.job-card.expanded');
  const photos=[...root.querySelectorAll('.photo-preview img')];
  if(photos.length!==photoCount) throw Error('Wait for the design photos to load and try again.');
  await Promise.all(photos.map(img=>img.decode()));
  if(!root.isConnected) return;
  const canvas=document.createElement('canvas');
  canvas.width=2480;canvas.height=3508;
  const ctx=canvas.getContext('2d');
  ctx.scale(2,2);
  const navy='#112d45',teal='#00786c';
  let y=0;
  function text(value,x,top,width,size=22,bold=false,color=navy){
    ctx.fillStyle=color;ctx.font=(bold?'bold ':'')+size+'px "Segoe UI", sans-serif';
    ctx.fillText(String(value),x,top,width);
  }
  function fill(color,x,y,w,h){ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
  function start(){
    fill(navy,44,44,1152,86);
    text((printing?'PRINTING':'STITCHING')+' JOB CARD    /    '+lot.lot_no,68,99,1104,32,true,'white');
    y=152;
  }
  function lines(value,width){
    ctx.font='22px "Segoe UI", sans-serif';
    return String(value).split('\n').flatMap(line=>{
      const out=[];let part='';
      for(const c of line){
        if(ctx.measureText(part+c).width>width){
          const split=part.lastIndexOf(' ')+1 || part.length;
          out.push(part.slice(0,split).trimEnd());
          part=part.slice(split);
          if(!part && c===' ')continue;
        }
        part+=c;
      }
      return [...out,part];
    });
  }
  let padding=16,measuring=true,rowCount=0;
  function row(values,widths,shade,sizeCount=0){
    const numeric=i=>sizeCount>0 && i>0 && i<=sizeCount+1;
    const cells=values.map((v,i)=>numeric(i)?[v]:lines(v,widths[i]-16));
    const h=Math.max(...cells.map(c=>c.length))*29+padding;
    if(measuring){rowCount++;y+=h;return;}
    const baseline=y+22+padding/2;
    let x=44;
    cells.forEach((parts,i)=>{
      fill(shade||'white',x,y,widths[i],h);
      ctx.strokeStyle='#b6c7d6';ctx.strokeRect(x,y,widths[i],h);
      if(numeric(i)){
        ctx.textAlign='center';
        text(parts[0],x+widths[i]/2,baseline,widths[i]-Math.min(8,widths[i]*0.18),22,!!shade);
        ctx.textAlign='left';
      }else parts.forEach((v,n)=>text(v,x+8,baseline+n*29,widths[i]-16,22,!!shade));
      x+=widths[i];
    });
    y+=h;
  }
  function heading(title){
    text(title,44,y+44,1140,28,true,teal);y+=64;
  }
  function draw(){
    start();
    text([lot.fit,lot.belt_type].filter(Boolean).join('   /   '),44,y+52,790,42,true);
    text((printing?'Printer  ':'Jobber  ')+card.worker,44,y+92,375,24,true,teal);
    if(printing && lot.sort_no)text('Sort no.  '+lot.sort_no,444,y+92,390,24,true,teal);
    if(!printing)text('Washer Name  '+(card.washer||'—'),444,y+92,390,24,true,teal);
    text('Outward Date  '+dateLabel(card.issued_on),44,y+132,375);
    text('Inward Date  '+dateLabel(card.inward_on),444,y+132,390);
    text('Number of days  '+(counts.days??'—'),44,y+168,375);
    text(printing?'Payment  '+payment:'Rate '+(card.rate?'₹'+card.rate+' / pc':'—')+'     •     '+payment,444,y+168,390);
    if(!measuring)photos.forEach((img,i)=>{
      const scale=Math.min(160/img.naturalWidth,180/img.naturalHeight);
      ctx.drawImage(img,850+175*i,y,img.naturalWidth*scale,img.naturalHeight*scale);
    });
    y+=194;
    fill('#e3ebf3',44,y,1152,50);
    [['Outward pieces',counts.outward],['Inward pieces',counts.inward],['Samples',counts.samples],['Short',counts.short]]
      .forEach(([label,n],i)=>text(label+'  '+(n??'—'),56+i*288,y+33,264,22,true,teal));
    y+=50;
    for(const [selector,title] of printing?[['.print-lines','Print details']]:[['.job-table','Size-wise cutting'],['.accessories','Stitching Instructions & Accessories']]){
      const [head,...rows]=Array.from(root.querySelector(selector).rows,r=>Array.from(r.cells,c=>c.textContent.trim()));
      const grid=selector==='.job-table',sizes=grid?head.length-4:0;
      // Reserve the label and jobwork columns, sharing the rest across every size.
      const widths=printing?[220,215,302,185,230]:grid?[sizes?176:808,...Array(sizes).fill(632/(sizes||1)),76,144,124]:[225,540,175,212];
      heading(title);
      row(head,widths,'#e3ebf3',sizes);
      rows.forEach((r,n)=>{
        const total=(printing||grid)&&n===rows.length-1;
        row(r,printing&&total?[922,230]:widths,total?'#cceee8':null,sizes);
      });
    }
    heading('Narration');
    for(const line of lines(card.narration||'—',1140)){text(line,44,y+25,1152);y+=32;}
  }
  draw();
  measuring=false;
  const saved=Math.min(12,Math.max(0,(y-1710)/rowCount));
  padding-=saved;
  const scale=Math.min(1,1666/(y-saved*rowCount-44));
  fill('white',0,0,1240,1754);
  ctx.translate(620*(1-scale),44*(1-scale));
  ctx.scale(scale,scale);
  draw();
  if(action==='print')return printCard(canvas);
  const {jsPDF}=await import('jspdf');
  if(!root.isConnected)return;
  const pdf=new jsPDF({unit:'mm',format:'a4'});
  pdf.addImage(canvas.toDataURL('image/jpeg',.95),'JPEG',0,0,210,297);
  const name=(printing?'Printing-job-card-':'Job-card-')+lot.lot_no.replace(/[^a-z0-9_-]/gi,'_')+'.pdf';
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
