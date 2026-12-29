import {DataTable} from './ui.jsx';
import {money} from './model.js';

export const blankPrint=()=>({placement:'',type:'',recipe:'',rate:''});

export function PrintDetails({prints,outward,editable,change}){
  // Round the unit price to paise before multiplying by the lot quantity.
  const amounts=prints.map(p=>p.rate===''?null:Math.round(Number(p.rate)*100)*outward);
  const total=amounts.reduce((sum,n)=>sum+(n??0),0);
  const fields=[['placement','Placement'],['type','Print type'],['recipe','Recipe'],['rate','Rate (₹/pc)']];
  return <>
    <div className="print-heading"><h3>Print details</h3>
      {editable && <button type="button" className="button small" disabled={prints.length>=100}
        onClick={()=>change([...prints,blankPrint()])}>＋ Add print</button>}
    </div>
    <DataTable label="Print details" className="print-lines"
      headings={[...fields.map(([,label])=>label),'Amount',...(editable?['']:[])]}>
      <tbody>{prints.map((row,i)=><tr key={i}>
        {fields.map(([key,label])=><td key={key}>{editable?
          <input aria-label={label+' '+(i+1)} value={row[key]??''} required={key!=='recipe'}
            {...(key==='rate'?{type:'number',min:0,max:999999.99,step:0.01,inputMode:'decimal'}:{maxLength:250})}
            onChange={e=>change(prints.map((p,j)=>i===j?{...p,[key]:e.target.value}:p))}/>
          :key==='rate'?money(row.rate):row[key]||'—'}</td>)}
        <td>{amounts[i]==null?'—':money(amounts[i]/100)}</td>
        {editable&&<td><button type="button" className="job-trash" aria-label={'Delete print '+(i+1)}
          disabled={prints.length===1} onClick={()=>change(prints.filter((_,j)=>i!==j))}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
        </button></td>}
      </tr>)}</tbody>
      <tfoot><tr><th colSpan={4}>Total amount</th><td aria-live="polite">{money(total/100)}</td>{editable&&<td/>}</tr></tfoot>
    </DataTable>
  </>;
}
