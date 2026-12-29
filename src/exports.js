const headings = ['Group', 'Cutting entries', 'Main pieces', 'Balance pieces', 'Total pieces'];

function reportRows(report) {
  return [...report.rows.map(row => [row.label, row.entries, row.main, row.balance, row.total]),
    ['Grand total', report.entries, report.main, report.balance, report.total]];
}

function saveBlob(blob, filename) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadExcel(report, title, context) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Cutting production', { views:[{ state:'frozen', ySplit:4 }] });
  sheet.columns = [{ width:34 },{ width:20 },{ width:19 },{ width:19 },{ width:19 }];
  sheet.addRow([title]);
  sheet.addRow([context]);
  sheet.addRow([]);
  sheet.mergeCells('A1:E1');
  sheet.mergeCells('A2:E2');
  sheet.getRow(1).font = { size:16, bold:true, color:{ argb:'FF13243B' } };
  sheet.addRow(headings);
  sheet.getRow(4).eachCell(cell => {
    cell.fill = { type:'pattern', pattern:'solid', fgColor:{ argb:'FF13243B' } };
    cell.font = { bold:true, color:{ argb:'FFFFFFFF' } };
  });
  for (const row of reportRows(report)) sheet.addRow(row);
  for (let column = 2; column <= 5; column += 1) sheet.getColumn(column).numFmt = '#,##0';
  sheet.lastRow.font = { bold:true };
  if (report.rows.length) sheet.autoFilter = `A4:E${4 + report.rows.length}`;
  for (const t of report.tables || []) {
    const detail=workbook.addWorksheet(t.title,{views:[{state:'frozen',ySplit:3}]});
    detail.columns=t.headers.map((_,i)=>({width:i===0?32:21}));
    const last=detail.getColumn(t.headers.length).letter;
    detail.addRow([title]);
    detail.mergeCells('A1:'+last+'1');
    detail.addRow([context]);
    detail.mergeCells('A2:'+last+'2');
    detail.addRow(t.headers);
    detail.getRow(3).font={bold:true};
    for(const row of t.rows) detail.addRow(row).alignment={wrapText:true,vertical:'middle'};
    detail.autoFilter='A3:'+last+(3+t.rows.length);
  }
  if(report.onlyTables) workbook.removeWorksheet(sheet.id);
  saveBlob(new Blob([await workbook.xlsx.writeBuffer()], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'cutting-production.xlsx');
}

function wrap(context, text, width) {
  const lines = [''];
  const segments = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined,{ granularity:'grapheme' }).segment(String(text)), part => part.segment)
    : Array.from(String(text));
  for (const segment of segments) {
    const current = lines.length - 1;
    if (segment === '\n' || context.measureText(lines[current] + segment).width > width) lines.push(segment === '\n' ? '' : segment);
    else lines[current] += segment;
  }
  return lines;
}

export async function downloadPdf(report, title, filters, share=false) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation:'landscape', unit:'mm', format:'a4', compress:true });
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 1131;
  const context = canvas.getContext('2d');
  let columns;
  let y;
  let page = 0;
  function paint(text, x, top, weight = 400, size = 25, color = '#13243b') {
    context.font = `${weight} ${size}px system-ui, sans-serif`;
    context.fillStyle = color;
    context.fillText(String(text), x, top);
  }
  let current;
  function start() {
    page += 1;
    context.fillStyle = '#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.font = '700 44px system-ui, sans-serif';
    const titleLines = wrap(context,current.title ? title+' · '+current.title : title,1480);
    titleLines.forEach((line,index) => paint(line,60,92 + index * 54,700,44));
    context.font = '400 25px system-ui, sans-serif';
    const filterLines = wrap(context,filters,1480);
    const filterTop = 140 + (titleLines.length - 1) * 54;
    filterLines.forEach((line,index) => paint(line,60,filterTop + index * 32));
    const header = filterTop + filterLines.length * 32 - 8;
    context.fillStyle = '#13243b';
    context.fillRect(52,header,1496,52);
    current.headers.forEach((heading,index) => {
      context.font='700 25px system-ui, sans-serif';
      const width=(columns[index+1]||1548)-columns[index]-12;
      paint(heading,columns[index],header+35,700,Math.min(25,25*width/context.measureText(heading).width),'#fff');
    });
    y = header + 52;
  }
  function finish() {
    paint(`Page ${page}`,60,1084,400,22);
    pdf.addImage(canvas.toDataURL('image/png'),'PNG',0,0,297,210,undefined,'FAST');
  }
  for (const table of report.onlyTables?report.tables:[{headers:headings,rows:reportRows(report)},...(report.tables || [])]) {
    current=table;
    columns=table.headers.length===7 ? [60,420,610,855,1005,1160,1360] : [60,550,810,1050,1290];
    if(report.onlyTables) columns=table.columns||table.headers.map((_,i)=>60+i*1488/table.headers.length);
    if(page) pdf.addPage();
    start();
    table.rows.forEach((row,index)=>{
      const total=!table.title && index===table.rows.length-1;
      const weight=total ? 700 : 400;
      context.font=weight+' 25px system-ui, sans-serif';
      const lines=row.map((v,i)=>wrap(context,typeof v==='number'?new Intl.NumberFormat('en-IN').format(v):v,(columns[i+1] || 1548)-columns[i]-16));
      const count=Math.max(...lines.map(col=>col.length));
      for(let offset=0;offset<count;) {
        if(y+48>1040) { finish(); pdf.addPage(); start(); }
        const n=Math.min(count-offset,Math.max(1,Math.floor((1040-y-16)/32)));
        context.fillStyle=total ? '#d9edec' : index%2 ? '#eef3f8' : '#fff';
        context.fillRect(52,y,1496,n*32+16);
        lines.forEach((col,i)=>col.slice(offset,offset+n).forEach((line,j)=>paint(line,columns[i],y+32+j*32,weight)));
        offset+=n;
        y+=n*32+16;
      }
    });
    finish();
  }
  if(share){
    const file=new File([pdf.output('blob')],'cutting-production.pdf',{type:'application/pdf'});
    if(navigator.share && navigator.canShare?.({files:[file]})){
      try {await navigator.share({title,files:[file]});return;}
      catch(e){if(e.name==='AbortError')return;}
    }
    pdf.save(file.name);
    return 'Direct sharing unavailable. Attach the downloaded PDF in WhatsApp or email.';
  }
  pdf.save('cutting-production.pdf');
}
