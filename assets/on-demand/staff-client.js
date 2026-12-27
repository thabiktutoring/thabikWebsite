import {openRoom} from './open-room.js';
import {ledgerPanel,sessionLedgerActions,clockLedgerActions} from './ledger-ui.js';
import {simulate,csv,inDateRange} from './accounting-simulation.js';
import {summarizeClocks,estimateRange} from './finance-preview.js';
import {classroomMessage} from './classroom-status.js';
import {createClient} from '@supabase/supabase-js';
import {call,configured,time,node,pilotSite} from './api.js';
import {config} from './config.js';
const byId=id=>document.getElementById(id), page=document.body.dataset.page;
const portal=byId('portal');let client,current,working=false,lastIncoming=new Set(),audio=null;
const say=text=>byId('feedback').textContent=text;
function button(text,fn,secondary=false){const b=node('button',text,'button'+(secondary?' secondary':''));b.type='button';b.addEventListener('click',()=>run(fn));return b;}
function section(title){const s=node('section',undefined,'panel');s.append(node('h2',title));return s;}
function note(text){return node('p',text,'quiet');}
async function staffCall(action,data={}){
 const {data:sessionData}=await client.auth.getSession();
 if(!sessionData.session)throw new Error('Please sign in again.');
 return call(action,data,sessionData.session.access_token);
}
async function run(fn){if(working)return;working=true;portal.inert=true;say('');try{await fn();await refresh();}catch(e){say(e.message);}finally{working=false;portal.inert=false;}}
function input(label,type,value,required=true){const box=node('div'),l=node('label',label),i=node('input');i.type=type;i.value=value||'';i.required=required;l.htmlFor=i.id=crypto.randomUUID();box.append(l,i);return {box,input:i};}
function listItem(text){const card=node('article');card.append(node('p',text));return card;}
function shiftsPanel(state){
 const s=section('Assigned shifts');const list=node('div',undefined,'card-list');
 for(const shift of state.shifts){const item=listItem(`${time(shift.starts_at)} — ${time(shift.ends_at)} · ${shift.status}`);
 if(shift.status==='approved'&&!state.clock&&!state.session&&new Date(shift.starts_at)<=new Date()&&new Date(shift.ends_at)>new Date())item.append(button('Clock in',()=>staffCall('clock_in',{shift_id:shift.id})));
 list.append(item);}
 s.append(list);if(!state.shifts.length)s.append(note('No assigned shifts.'));return s;
}
function tutorView(state){
 current=state;const grid=node('div',undefined,'portal-grid');
 const status=section(state.session?'Connecting':state.eligible?'On standby':'Offline');
 status.append(note(`${state.name} · ${state.languages.join(', ')}`));
 if(state.clock){status.append(note('Clocked in '+time(state.clock.clocked_in_at)));if(!state.eligible&&!state.session)status.append(note('Not accepting requests. Check service hours or refresh your clock-in.'));
 status.append(button('Clock out',()=>staffCall('clock_out'),true));}
 else status.append(note('Clock in during an approved shift.'));
 const sound=button(audio?'Sound enabled':'Enable request sound',async()=>{audio=audio||new AudioContext();await audio.resume();},true);status.append(sound);
 grid.append(status,shiftsPanel(state));
 const incoming=section('Incoming requests');incoming.setAttribute('aria-live','polite');
 const next=new Set(state.incoming.map(r=>r.id));
 if(state.incoming.some(r=>!lastIncoming.has(r.id))&&audio?.state==='running'){
 const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.connect(gain);gain.connect(audio.destination);gain.gain.value=.08;oscillator.frequency.value=660;oscillator.start();oscillator.stop(audio.currentTime+.25);
 }
 lastIncoming=next;
 if(!state.incoming.length)incoming.append(note('No waiting requests.'));
 for(const request of state.incoming){const card=listItem(`${request.grade} · ${request.subject} · ${request.language}`);
 card.append(note('Requested '+time(request.created_at)),button('Accept',()=>staffCall('accept',{request_id:request.id})),document.createTextNode(' '),button('Decline',()=>staffCall('decline',{request_id:request.id}),true));incoming.append(card);}
 grid.append(incoming);
 if(state.session){const s=section('Current assignment');const a=state.session;s.append(note(`${a.grade} · ${a.subject} · ${a.language}`),node('p',a.description),note('Accepted '+time(a.accepted_at)),note(state.classroom_status?.join_enabled?'Sample only. Close the room tab before releasing. No charges.':classroomMessage(state.classroom_status?.classroom_state)));
 const join=button('Join classroom',()=>openRoom(()=>staffCall('tutor_join',{request_id:a.request_id})));join.disabled=!state.classroom_status?.join_enabled;s.append(join,document.createTextNode(' '),button('Release sample assignment',()=>staffCall('release',{session_id:a.id}),true));grid.append(s);}
 const history=section('Previous assignments');for(const h of state.history)history.append(note(`${time(h.accepted_at)} · ${h.subject} · ${h.state}`));if(!state.history.length)history.append(note('No previous assignments.'));grid.append(history);
 portal.replaceChildren(grid);
}
let adminTab='Overview';
function adminView(state){
 current=state;const grid=node('div',undefined,'portal-grid');const settings=section('Pilot settings');const form=node('form');
 const enabled=node('input');enabled.type='checkbox';enabled.checked=state.settings.intake_enabled;const e=node('label',undefined,'check');e.append(enabled,document.createTextNode('Enable dummy intake'));
 const override=node('input');override.type='checkbox';override.checked=state.settings.test_hours_override;const o=node('label',undefined,'check');o.append(override,document.createTextNode('Test outside pilot hours (development only)'));
 const rate=input('Client hourly rate (USD)','number',(state.settings.client_hourly_cents/100).toFixed(2));rate.input.min='1';rate.input.max='1000';rate.input.step='.01';
 const rounding=input('Billing increment (minutes)','number',state.settings.billing_increment_minutes);rounding.input.min='1';rounding.input.max='60';
 form.append(e,o,rate.box,rounding.box,node('button','Save settings','button'));
 form.addEventListener('submit',event=>{event.preventDefault();run(()=>staffCall('save_settings',{intake_enabled:enabled.checked,test_hours_override:override.checked,client_hourly_cents:Math.round(Number(rate.input.value)*100),billing_increment_minutes:Number(rounding.input.value)}));});
 settings.append(note('Friday–Sunday · 5–8 PM · Indianapolis time'),form);grid.append(settings);
 const profiles=section('Tutor profiles');
 for(const tutor of state.tutors){const f=node('form');f.append(node('h3',tutor.name));const languages=input('Languages, separated by commas','text',tutor.languages.join(', '));const subjects=input('Subjects, separated by commas','text',tutor.subjects.join(', '));f.append(languages.box,subjects.box,node('button','Save profile','button secondary'));
 f.addEventListener('submit',e=>{e.preventDefault();run(()=>staffCall('save_tutor',{tutor_id:tutor.id,languages:languages.input.value.split(',').map(s=>s.trim()).filter(Boolean),subjects:subjects.input.value.split(',').map(s=>s.trim()).filter(Boolean)}));});profiles.append(f);}
 if(!state.tutors.length)profiles.append(note('Bootstrap a dummy tutor before scheduling.'));grid.append(profiles);
 const shifts=section('Shifts');const sf=node('form'),select=node('select');select.required=true;select.id='shift-tutor';const selectLabel=node('label','Tutor');selectLabel.htmlFor=select.id;
 for(const t of state.tutors){const option=node('option',t.name);option.value=t.id;select.append(option);}
 const start=input('Start — Indianapolis local time','datetime-local','');const end=input('End — Indianapolis local time','datetime-local','');
 const submit=node('button','Add approved shift','button');const editing=node('input');editing.type='hidden';
 sf.append(selectLabel,select,start.box,end.box,editing,submit);
 sf.addEventListener('submit',e=>{e.preventDefault();run(()=>staffCall('save_shift',{shift_id:editing.value||null,tutor_id:select.value,starts_local:start.input.value,ends_local:end.input.value}));});shifts.append(sf);
 const toLocal=value=>{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indianapolis',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value));
 const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
 };
 for(const shift of state.shifts){const item=listItem(`${state.tutors.find(t=>t.id===shift.tutor_id)?.name||'Tutor'} · ${time(shift.starts_at)} — ${time(shift.ends_at)} · ${shift.status}`);
 if(shift.status==='approved'){
 item.append((()=>{const b=node('button','Edit','button secondary');b.type='button';b.onclick=()=>{select.value=shift.tutor_id;start.input.value=toLocal(shift.starts_at);end.input.value=toLocal(shift.ends_at);editing.value=shift.id;submit.textContent='Save shift';start.input.focus();};return b;})());
 item.append(document.createTextNode(' '),button('Remove',()=>staffCall('cancel_shift',{shift_id:shift.id}),true));}shifts.append(item);}
 grid.append(shifts);
 const queue=section('Open sample requests');for(const request of state.requests){const card=listItem(`${request.subject} · ${request.language} · ${request.state}`);card.append(button('Resolve / cancel',()=>staffCall('resolve_request',{request_id:request.id}),true));queue.append(card);}if(!state.requests.length)queue.append(note('No open sample requests.'));queue.append(button('Refresh',async()=>{},true));grid.append(queue);
 const reconciliation=section('Classroom reconciliation');for(const r of state.unresolved_classrooms||[]){reconciliation.append(note(`${state.tutors.find(t=>t.id===r.tutor_id)?.name||'Tutor'} · ${r.assignment_state} · ${r.reservation_state} · ${time(r.created_at)}`));if(r.reservation_state==='quarantined' && pilotSite)reconciliation.append(button('Confirm room closed',async()=>{
 if(confirm('Only proceed after checking Lessonspace shows no participants and the assignment deadline passed over a minute ago. Release tutor hold?'))await staffCall('confirm_closed',{session_id:r.session_id,checked:true});
 },true));}if(!state.unresolved_classrooms?.length)reconciliation.append(note('No unresolved classrooms.'));grid.append(reconciliation);
 const tabs=node('div',undefined,'actions');const report=section('Development financial reporting');
 const tabsList=['Overview','Sessions','Tutors & Shifts','Payroll','Ledger','Settings'];
 for(const label of tabsList){const b=node('button',label,'button'+(label===adminTab?'':' secondary'));b.type='button';b.onclick=()=>{adminTab=label;adminView(state);};tabs.append(b);}
 const finance=state.finance;
 const money=c=>'$'+(c/100).toFixed(2);
 const stamp=v=>v?time(v):'—';
 const duration=ms=>Math.floor(ms/60000)+' min '+Math.floor(ms/1000)%60+' sec';
 if(adminTab==='Overview'){grid.replaceChildren(queue,reconciliation);report.append(note('No real charges or payroll are enabled.'),note('Customer rate '+money(state.settings.client_hourly_cents)+' / hour · '+state.settings.billing_increment_minutes+' minute increments'),note('Active $20/hour · standby $5/hour (provisional)'));}
 if(adminTab==='Settings'){grid.replaceChildren(settings);report.hidden=true;}
 if(adminTab==='Tutors & Shifts'){grid.replaceChildren(profiles,shifts);}
 if(adminTab==='Sessions'||adminTab==='Payroll'||adminTab==='Ledger')grid.replaceChildren();
 if(adminTab==='Ledger'){report.replaceChildren(ledgerPanel(state,staffCall,run,adminView));}
 if(!report.hidden&&!finance)report.append(note('Financial records unavailable until the reporting backend is installed.'));
 if(finance&&['Overview','Payroll','Tutors & Shifts'].includes(adminTab)){
  const summary=summarizeClocks(finance.clocks), range=estimateRange(summary.workedMs);
  const metrics=node('div',undefined,'portal-grid');
  for(const [label,value] of [['Requests on current page',String(finance.sessions.length)],['Completed requests on page',String(finance.sessions.filter(r=>r.state==='completed').length)],['Closed clock time (not attendance)',duration(summary.workedMs)],['Clock records needing review',String(summary.review)],['Open clocks',String(summary.open)],['Approved sample revenue',state.ledger?.totals?money(state.ledger.totals.revenue_cents):'Unavailable'],['Approved sample payroll',state.ledger?.totals?money(state.ledger.totals.payroll_cents):'Unavailable'],['Sample margin before other costs',state.ledger?.totals?money(Number(state.ledger.totals.revenue_cents)-Number(state.ledger.totals.payroll_cents)):'Unavailable']]){const m=section(label);m.append(node('h3',value));metrics.append(m);}
  const detail=section('Tutor breakdown — development estimates');detail.append(note('Latest 100 clock records only. Open and flagged records excluded. Names are display labels, not unique identities; tutors with identical names may be grouped. Active and standby durations remain unknown until verified attendance is available. These ranges are illustrative, not wages owed.'));
  for(const g of summary.groups){const item=listItem(g.name);const r=estimateRange(g.workedMs);item.append(note('Closed clock time: '+duration(g.workedMs)),note('Active tutoring: unverified · Standby: unverified'),note('Illustrative pay range: '+money(r.low)+' – '+money(r.high)),note('Clock records: '+g.count+' · Open: '+g.open+' · Review: '+g.review));detail.append(item);}
  detail.append(note('Combined illustrative pay range: '+money(range.low)+' – '+money(range.high)+' (not payable).'));
  if(adminTab==='Overview'){report.append(metrics,detail);}else{grid.prepend(detail);}
 }
 if(adminTab==='Payroll'){
 const lab=section('Accounting simulator — sample only');lab.append(note('Not saved or payable. Enter hypothetical attendance to test the approved rates.'));
 const worked=input('Clocked-in minutes','number','180'),sessions=input('Session minutes, comma separated','text','47,23');const output=node('div');const calculate=node('button','Calculate sample','button');calculate.type='button';
 calculate.onclick=()=>{output.replaceChildren();try{const r=simulate(Number(worked.input.value),sessions.input.value.split(',').map(x=>Number(x.trim())));for(const [label,value] of [['Revenue',money(r.revenue)],['Active time',duration(r.activeMs)],['Standby time',duration(r.standbyMs)],['Active pay',money(r.activePayCents)],['Standby pay',money(r.standbyPayCents)],['Total payroll',money(r.totalPayCents)],['Gross profit',money(r.profit)]])output.append(note(label+': '+value));for(const row of r.rows)output.append(note('Sample ID '+row.id+' · '+duration(row.sharedMs)+' · billed '+row.billedMinutes+' min · '+money(row.customerCents)));}catch(e){output.append(note(e.message));}};
 lab.append(worked.box,sessions.box,calculate,output);grid.append(lab);
 }
 if(finance&&adminTab==='Sessions'){
  report.replaceChildren(node('h2','Session history'),note('Newest 100 requests per page · no actual charges.'));
  const filter=node('select');for(const status of ['All','waiting','connecting','cancelled','expired','completed']){const opt=node('option',status);opt.value=status;filter.append(opt);}const list=node('div',undefined,'card-list');
  const from=input('From date (Indianapolis)','date','',false),to=input('Through date (Indianapolis)','date','',false);const matching=()=>finance.sessions.filter(r=>(filter.value==='All'||r.state===filter.value)&&inDateRange(r.created_at,from.input.value,to.input.value));
  const draw=()=>{list.replaceChildren();for(const r of matching()){const item=node('details');item.append(node('summary',`ID ${r.display_id} · ${r.parent_name} · ${r.subject} · ${r.state}`),note(`${stamp(r.created_at)} · ${r.grade} · ${r.language}`),note('Tutor: '+(r.tutor||'Unassigned')),note(r.description),note('Accepted: '+stamp(r.accepted_at)+' · Ended: '+stamp(r.ended_at)),note('Rate: '+money(r.client_hourly_cents)+' / hour · '+r.billing_increment_minutes+' min increments'),note('Attendance preview · no charges posted.'));if(r.ended_at&&['expired','cancelled','completed'].includes(r.state)&&pilotSite){
    const verify=node('button','Preview verified attendance','button secondary');verify.type='button';
    const result=node('div');result.setAttribute('aria-live','polite');
    verify.onclick=async()=>{verify.disabled=true;result.textContent='Checking Lessonspace…';try{
      const a=await staffCall('attendance_preview',{display_id:Number(r.display_id)});
      result.replaceChildren(note('Sample preview only — no charges or wages posted.'),note('Shared attendance: '+duration(a.shared_ms)),note('Tutor attendance: '+duration(a.tutor_ms)+' · Student attendance: '+duration(a.student_ms)),note('Student connections: '+a.student_connections),note('Provider billable time: '+duration(a.provider_billable_seconds*1000)),note('Customer estimate: '+money(a.customer_cents)+' · '+a.billed_minutes+' billed min'),note('Active tutor pay estimate: '+money(a.active_pay_cents)+' (standby and payroll approval excluded)'));
    }catch{result.textContent='Attendance not ready or unverified. Confirm classroom closure in Overview and retry later. No money posted.';}finally{verify.disabled=false;}};
    item.append(verify,result);
    if(state.ledger)sessionLedgerActions(item,r,state.ledger,staffCall,run);
  }list.append(item);}if(!list.children.length)list.append(note('No matching requests.'));};filter.onchange=from.input.onchange=to.input.onchange=draw;const exportButton=node('button','Export displayed requests (CSV)','button secondary');exportButton.type='button';exportButton.onclick=()=>{const data=csv([['ID','Created','Subject','State','Tutor','Attendance'],...matching().map(r=>[r.display_id,r.created_at,r.subject,r.state,r.tutor,'Unverified'])]);const url=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));const a=node('a');a.href=url;a.download='thabik-request-preview.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};report.append(filter,from.box,to.box,exportButton,list);draw();
  if(finance.sessions.length===100){const older=node('button','Older requests','button secondary');older.onclick=async()=>{try{state.finance=await staffCall('finance_report',{before:finance.sessions.at(-1).display_id});adminView(state);}catch(e){say(e.message);}};report.append(older);}
 }
 if(finance&&(adminTab==='Tutors & Shifts'||adminTab==='Payroll')){report.replaceChildren(node('h2',adminTab==='Payroll'?'Payroll review':'Tutor clock history'),note('Latest 100 clock records. Prepare sample payroll only after attendance and flagged clock review. No payable amounts are finalized.'));for(const c of finance.clocks){const item=listItem(c.tutor+' · '+stamp(c.clocked_in_at));const ms=c.clocked_out_at?Date.parse(c.clocked_out_at)-Date.parse(c.clocked_in_at):null;item.append(note('Clock out: '+stamp(c.clocked_out_at)),note('Worked: '+(ms===null?'Open':duration(ms))),note(c.needs_review?'Needs review':'Awaiting attendance reconciliation'));if(adminTab==='Payroll'&&state.ledger)clockLedgerActions(item,c,state.ledger,staffCall,run);report.append(item);}}
 portal.replaceChildren(tabs,report,grid);
}
async function refresh(){
 const state=await staffCall(page==='admin'?'admin_state':'tutor_state');
 if(page==='admin'){try{state.finance=await staffCall('finance_report');}catch{/* Existing management stays available. */}if(pilotSite){try{state.ledger=await staffCall('sample_ledger_report');}catch{/* Ledger remains unavailable. */}}adminView(state);}else {if(state.session){try{state.classroom_status=await staffCall('tutor_classroom_scope',{request_id:state.session.request_id});}catch{/* Keep safe default. */}}tutorView(state);}
}
async function enter(){
 const {data}=await client.auth.getSession();if(!data.session)return;
 const identity=await staffCall('me');if(identity.role!==(page==='admin'?'admin':'tutor'))throw new Error('This account does not have access to this portal.');
 await refresh();byId('login').hidden=true;byId('logout').hidden=false;portal.hidden=false;byId('staff-password').value='';
}
byId('login').addEventListener('submit',async event=>{
 event.preventDefault();if(!client||working)return;working=true;say('');
 try{const {error}=await client.auth.signInWithPassword({email:byId('staff-email').value,password:byId('staff-password').value});
 if(error)throw new Error('Could not sign in. Check your development staff account.');await enter();
 }catch(error){say(error.message);}finally{working=false;}
});
byId('logout').addEventListener('click',async()=>{
 try{if(page==='tutor'&&current?.session)await staffCall('release',{session_id:current.session.id});if(page==='tutor'&&current?.clock)await staffCall('clock_out');}catch{say('Signed out. The presence lease will expire automatically.');}
 await client.auth.signOut({scope:'local'});current=null;portal.replaceChildren();portal.hidden=true;byId('login').hidden=false;byId('logout').hidden=true;lastIncoming=new Set();
});
if(configured){
 client=createClient(config.supabaseUrl,config.publishableKey,{auth:{storage:sessionStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
 enter().catch(e=>say(e.message));
 setInterval(async()=>{if(page!=='tutor'||portal.hidden||working)return;
 try{if(current?.clock)await staffCall('heartbeat');await refresh();say('');}catch(e){say(e.message);portal.querySelectorAll('button').forEach(b=>b.disabled=true);}},15000);
}else{say('Development backend is not connected yet.');byId('login').querySelector('button').disabled=true;}
