import {node,time} from './api.js';
const money=c=>'$'+(Number(c)/100).toFixed(2);
const duration=ms=>Math.floor(Number(ms)/60000)+' min '+Math.floor(Number(ms)/1000)%60+' sec';
const note=t=>node('p',t,'quiet');
function action(label,fn,run){
 const b=node('button',label,'button secondary');b.type='button';b.onclick=()=>run(fn);return b;
}
const entryStatus=e=>e.status==='approved_sample'?'Approved · sample only':e.status==='draft'?'Draft · not approved':e.status;
function entrySummary(e){
 const r=e.evidence_snapshot;
 return e.kind==='customer_charge'
  ? 'Shared '+duration(r.shared_ms)+' · '+r.billed_minutes+' billed min'
  : 'Worked '+duration(r.worked_ms)+' · active '+duration(r.active_ms)+' · standby '+duration(r.standby_ms);
}
export function sessionLedgerActions(item,request,ledger,call,run){
 const e=ledger.entries.find(x=>x.kind==='customer_charge'&&Number(x.display_id)===Number(request.display_id));
 if(e){item.append(note('Saved ledger #'+e.id+' · '+money(e.amount_cents)+' · '+entryStatus(e)));return;}
 item.append(action('Record attendance & draft charge',async()=>{
  if(confirm('Save verified attendance and create a development-only customer charge draft? No customer will be billed.')){
   await call('attendance_record',{display_id:Number(request.display_id)});
  }
 },run));
}
export function clockLedgerActions(item,clock,ledger,call,run){
 const e=ledger.entries.find(x=>x.kind==='tutor_payroll'&&x.clock_id===clock.id);
 if(e){item.append(note('Ledger #'+e.id+' · '+money(e.amount_cents)+' · '+entryStatus(e)),note(entrySummary(e)));return;}
 if(!clock.clocked_out_at)return;
 if(clock.needs_review&&!ledger.reviewed_clocks.includes(clock.id)){
  item.append(note('Flagged clock is on hold. Confirm only if the entire recorded window has been independently checked.'));
  item.append(action('Review recorded clock',async()=>{
   const reason=prompt('Confirm the sample clock from '+time(clock.clocked_in_at)+' to '+time(clock.clocked_out_at)+'. Only confirm if the whole recorded window is accurate. Enter review evidence/reason (cancel if uncertain):');
   if(reason?.trim())await call('sample_clock_review',{clock_id:clock.id,expected_end:clock.clocked_out_at,reason:reason.trim()});
  },run));return;
 }
 if(clock.needs_review){
  const review=ledger.clock_reviews?.find(r=>r.clock_id===clock.id);
  item.append(note('Recorded clock reviewed · sample only.'),note(review?'Review: '+review.reviewer+' · '+review.reason:''));
 }
 item.append(action('Prepare sample payroll',async()=>{
  if(confirm('Calculate a sample payroll draft using verified attendance, $20/hour active and $5/hour standby? No payment will be sent.'))await call('sample_payroll_prepare',{clock_id:clock.id});
 },run));
}
export function ledgerPanel(state,call,run,render){
 const box=node('div',undefined,'stack');
 box.append(node('h2','Financial ledger'),note('Development only · permanent records and approval history. Approved samples are not invoices, wages owed, or payments.'));
 const ledger=state.ledger;
 if(!ledger){box.append(note('Ledger unavailable. Check that the sample ledger is enabled for this test site.'));return box;}
 if(!ledger.entries.length)box.append(note('No entries on this page. Record verified attendance in Sessions or prepare a closed clock in Payroll.'));
 for(const e of ledger.entries){
  const item=node('article',undefined,'panel');
  const title=e.kind==='customer_charge'?'Customer charge · request '+e.display_id:'Tutor payroll · '+(e.tutor||'Tutor');
  item.append(node('h3',title+' · '+money(e.amount_cents)),note('Entry #'+e.id+' · '+entryStatus(e)),note(entrySummary(e)));
  if(e.kind==='tutor_payroll')item.append(note(time(e.evidence_snapshot.clock_in)+' — '+time(e.evidence_snapshot.clock_out)));
  if(e.approved_at)item.append(note('Approved '+time(e.approved_at)+' · '+(e.approved_by||'Admin')),note('Reason: '+e.approval_reason));
  if(e.status==='draft')item.append(action('Approve sample '+money(e.amount_cents),async()=>{
   const reason=prompt('Approve '+money(e.amount_cents)+' as a development sample only. Enter your approval reason (cancel to leave as draft):');
   if(reason?.trim())await call('sample_entry_approve',{entry_id:Number(e.id),expected_cents:Number(e.amount_cents),reason:reason.trim()});
  },run));
  box.append(item);
 }
 if(ledger.entries.length===100){
  const older=node('button','Older ledger entries','button secondary');older.type='button';
  older.onclick=async()=>{try{state.ledger=await call('sample_ledger_report',{before:ledger.entries.at(-1).id});render(state);}catch(e){alert(e.message);}};
  box.append(older);
 }
 return box;
}
