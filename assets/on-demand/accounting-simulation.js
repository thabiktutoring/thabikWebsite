import {sessionQuote,shiftQuote} from '../../supabase/functions/on-demand/finance.mjs';
export function simulate(workedMinutes, sessions){
 if(!Number.isInteger(workedMinutes)||workedMinutes<1||workedMinutes>1440||!sessions.length||sessions.some(x=>!Number.isInteger(x)||x<1)||sessions.reduce((a,b)=>a+b,0)>workedMinutes)throw Error('Enter positive whole minutes; sessions must fit within the shift.');
 let cursor=0;const rows=sessions.map((m,i)=>{const start=cursor;cursor+=m*60000;return {id:i+1,start,end:cursor,...sessionQuote(m*60000)};});
 const pay=shiftQuote(0,workedMinutes*60000,rows);const revenue=rows.reduce((a,r)=>a+r.customerCents,0);return {rows,...pay,revenue,profit:revenue-pay.totalPayCents};
}
export function csvCell(value){let s=String(value??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
export function csv(rows){return rows.map(r=>r.map(csvCell).join(',')).join('\r\n');}
export function inDateRange(value,from,to){if(!value)return false;const d=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indianapolis',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));const p=Object.fromEntries(d.map(x=>[x.type,x.value]));const day=`${p.year}-${p.month}-${p.day}`;return (!from||day>=from)&&(!to||day<=to);}
