import {showError,clearError,installValidationFeedback} from './error-banner.js';
import {beginPending} from './pending.js';
import {openRoom} from './open-room.js';
import {createClient} from '@supabase/supabase-js';
import {call,configured,time,node,pilotSite} from './api.js';
import {config} from './config.js';
const byId=id=>document.getElementById(id), page=document.body.dataset.page;
const portal=byId('portal');let client,current,working=false,lastIncoming=new Set(),audio=null;
let offerCountdowns=[],lastHeartbeatAt=0,polling=false,revision=0;
const say=(text,error=false,background=false)=>{byId('feedback').textContent=text;if(error)showError(text,background);else clearError();};
installValidationFeedback();
let soundWanted=true;
try{soundWanted=sessionStorage.getItem('thabik-request-sound')!=='muted';}catch{}
function unlockSound(){
 if(page!=='tutor'||!soundWanted)return;
 try{
  const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
  if(!Audio)return;
  audio=audio||new Audio();
  if(audio.state!=='running'){
   // Invoke resume synchronously inside the user interaction, never after sign-in awaits.
   Promise.resolve(audio.resume()).catch(()=>{});
  }
 }catch{/* Audio may be blocked; do not prevent sign-in or any tutor action. */}
}
async function toggleSound(){
 if(soundWanted&&audio?.state==='running'){
  soundWanted=false;try{sessionStorage.setItem('thabik-request-sound','muted');}catch{}
 }else{
  soundWanted=true;try{sessionStorage.removeItem('thabik-request-sound');}catch{}
  unlockSound();
  // Do not let an autoplay-blocked browser hang the tutor portal.
 }
}
function button(text,fn,secondary=false,unlock=true){const b=node('button',text,'button'+(secondary?' secondary':''));b.type='button';b.addEventListener('click',()=>{if(unlock)unlockSound();return run(fn,b);});return b;}
function section(title){const s=node('section',undefined,'panel');s.append(node('h2',title));return s;}
function note(text){return node('p',text,'quiet');}
async function staffCall(action,data={}){
 const {data:sessionData}=await client.auth.getSession();
 if(!sessionData.session)throw new Error('Please sign in again.');
 return call(action,data,sessionData.session.access_token);
}
async function run(fn,button,refreshAfter=true){
 if(working)return;
 working=true;revision++;portal.inert=true;say('');
 const finish=beginPending(button,byId('action-status'),button.textContent+' — working…');
 try{await fn();if(refreshAfter)await refresh();}catch(e){if(refreshAfter&&page==='admin'&&['Tutor accounts','Finances','Guest trial'].includes(adminTab))try{await refresh();}catch{}say(e.message,true);}
 finally{finish();working=false;portal.inert=false;offerCountdowns.forEach(tick=>tick());}
}
function input(label,type,value,required=true){const box=node('div'),l=node('label',label),i=node('input');i.type=type;i.value=value||'';i.required=required;l.htmlFor=i.id=crypto.randomUUID();box.append(l,i);return {box,input:i};}
function listItem(text){const card=node('article');card.append(node('p',text));return card;}
function upcomingShifts(shifts){return shifts.filter(s=>s.status==='approved'&&Date.parse(s.ends_at)>Date.now()).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));}
function actions(...buttons){const row=node('div',undefined,'actions');row.append(...buttons);return row;}
function shiftsPanel(state){
 const s=section('Upcoming shifts'), list=node('div',undefined,'card-list');
 const upcoming=upcomingShifts(state.shifts);
 for(const shift of upcoming){
  const item=listItem(`${time(shift.starts_at)} — ${time(shift.ends_at)}`);
  if(!state.clock&&!state.session&&state.open&&Date.parse(shift.starts_at)<=Date.now())item.append(button('Clock in',()=>staffCall('clock_in',{shift_id:shift.id})));
  list.append(item);
 }
 if(upcoming.length)s.append(list);else s.append(note('No upcoming shifts.'));
 return s;
}
function tutorView(state){
 const previousClock=current?.clock, automatic=state.last_clock_out;
 if(previousClock?.id&&!state.clock&&automatic?.id===previousClock.id&&automatic.reason){
  const message=automatic.needs_review?'Automatically clocked out. Attendance is marked for review.':'Automatically clocked out. Thank you for your shift.';
  say(message);
  // Warm two-note confirmation sound, distinct from the urgent request tone.
  // Respect mute and autoplay restrictions; a visual message is always shown.
  if(soundWanted&&audio?.state==='running'){
   try{
    for(const [frequency,offset] of [[392,0],[523.25,.15]]){
     const tone=audio.createOscillator(),gain=audio.createGain(),start=audio.currentTime+offset;
     tone.type='sine';tone.frequency.value=frequency;tone.connect(gain);gain.connect(audio.destination);
     if(gain.gain.setValueAtTime&&gain.gain.exponentialRampToValueAtTime){
      gain.gain.setValueAtTime(.001,start);gain.gain.exponentialRampToValueAtTime(.045,start+.04);
      gain.gain.exponentialRampToValueAtTime(.001,start+.36);
     }else gain.gain.value=.035;
     tone.start(start);tone.stop(start+.38);
    }
   }catch{/* Audio never controls the clock. */}
  }
 }
 current=state;offerCountdowns=[];const grid=node('div',undefined,'portal-grid');
 const work=section(state.session?'Current assignment':state.eligible?'Ready for requests':state.clock?'Clocked in':'Off duty');
 work.append(note(`${state.name} · ${state.languages.join(', ')}`));
 if(state.clock)work.append(note('Clocked in '+time(state.clock.clocked_in_at)));
 if(state.clock&&state.clock_hold&&state.shifts.some(s=>s.id===state.clock.shift_id&&Date.parse(s.ends_at)<=Date.now()))work.append(note('Your scheduled shift has ended. Finish this session; you will be clocked out automatically after the classroom is resolved.'));
 if(state.session){
  const a=state.session;work.append(node('h3',`${a.grade} · ${a.subject} · ${a.language}`),node('p',a.description));
  const join=button('Join classroom',()=>openRoom(()=>staffCall('tutor_join',{request_id:a.request_id,...(a.intake_kind==='guest'?{guest:true}:{})})));join.disabled=!state.classroom_status?.join_enabled||a.closing===true;
  const finish=button('Finish session',async()=>{
   if(confirm('Use End Session for All in Lessonspace, then finish this assignment. Continue?'))await staffCall('release',{session_id:a.id});
  },true);
  finish.disabled=a.closing===true;
  work.append(actions(join,finish),note(a.closing?'Waiting for Lessonspace to confirm the classroom has ended.':a.flexible?'Tutor until the student is finished. Use End Session for All in Lessonspace before finishing here.':'Room access expires '+time(a.expires_at)+'.'));
 } else if(state.clock&&!state.eligible){
  work.append(note(state.open?'Finishing classroom. Checking Lessonspace automatically; contact Management if it stays unavailable.':'Outside service hours.'));
 } else if(!state.clock){work.append(note('Clock in during an approved shift.'));}
 const sound=button(!soundWanted?'Enable request sound':audio?.state==='running'?'Mute request sound':'Enable request sound',toggleSound,true,false);
 sound.setAttribute('aria-label',!soundWanted?'Request sound muted. Enable request sound':audio?.state==='running'?'Request sound enabled. Mute request sound':'Request sound on by default. Click to allow browser audio');
 const controls=actions(sound);if(state.clock&&!state.session&&!state.clock_hold)controls.append(button('Clock out',async()=>{await staffCall('clock_out');say('Clocked out successfully.');},true));work.append(controls);
 grid.append(work);
 const incoming=section('Incoming requests');incoming.setAttribute('aria-live','polite');
 const next=new Set(state.incoming.map(r=>r.id));
 if(soundWanted&&audio?.state==='running'){
  if(state.incoming.some(r=>!lastIncoming.has(r.id))){
   try{const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.connect(gain);gain.connect(audio.destination);gain.gain.value=.08;oscillator.frequency.value=660;oscillator.start();oscillator.stop(audio.currentTime+.25);}catch{/* Keep requests visible even if audio fails. */}
  }
  lastIncoming=next;
 }else if(!soundWanted){lastIncoming=next;}
 else {lastIncoming=new Set([...lastIncoming].filter(id=>next.has(id)));}
 if(!state.incoming.length)incoming.append(note('No waiting requests.'));
 for(const request of state.incoming){
  const card=listItem(`${request.grade} · ${request.subject} · ${request.language}`);
  const accept=button('Accept',()=>staffCall('accept',{request_id:request.id})),decline=button('Decline',()=>staffCall('decline',{request_id:request.id}),true);
  if(Number.isFinite(request.offer_remaining_ms)){
   const deadline=Date.now()+Math.max(0,Math.min(30000,request.offer_remaining_ms)), countdown=note('');
   const tick=()=>{const remaining=Math.max(0,Math.ceil((deadline-Date.now())/1000));countdown.textContent=remaining?'Respond within '+remaining+'s':'Offer expired';if(remaining===0){accept.disabled=decline.disabled=true;}else if(!working){accept.disabled=decline.disabled=false;}};
   offerCountdowns.push(tick);tick();card.append(countdown);
  }
  card.append(actions(accept,decline));incoming.append(card);
 }
 grid.append(incoming,shiftsPanel(state));
 portal.replaceChildren(grid);
}
let adminTab='Overview',accountSearch='',accountFilter='all',scheduleWeek=null;
const dayNames=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indianapolis',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function toLocal(value){const p=Object.fromEntries(dayFormat.formatToParts(new Date(value)).map(p=>[p.type,p.value]));return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;}
const localDay=value=>toLocal(value).slice(0,10);
const dayDate=day=>new Date(day+'T12:00:00Z');
const addDays=(day,n)=>{const date=dayDate(day);date.setUTCDate(date.getUTCDate()+n);return date.toISOString().slice(0,10);};
const isoWeekday=day=>dayDate(day).getUTCDay()||7;
const monday=day=>addDays(day,1-isoWeekday(day));
const dateLabel=day=>new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'}).format(dayDate(day));
const shortDate=day=>new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric'}).format(dayDate(day));
const clockLabel=value=>new Intl.DateTimeFormat('en-US',{timeZone:'America/Indianapolis',hour:'numeric',minute:'2-digit'}).format(new Date(value));
function recurringDates(first,last,weekdays){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(first)||!/^\d{4}-\d{2}-\d{2}$/.test(last)||first>last||!weekdays.length)return [];
 const span=(dayDate(last)-dayDate(first))/86400000;
 if(!Number.isInteger(span)||span<0||span>92)return [];
 return Array.from({length:span+1},(_,i)=>addDays(first,i)).filter(d=>weekdays.includes(isoWeekday(d)));
}
function invitationsPanel(state){
 const invite=section('Invite a tutor'),history=section('Invitations');
 const list=state.invites;
 invite.append(note('Invite by email. Tutors can sign in after setting their password.'));
 if(!list?.enabled)invite.append(note('Email invitations are not enabled for this pilot.'));
 else{
  const f=node('form'),name=input('Tutor name','text',''),email=input('Email address','email','');
  name.input.maxLength=100;email.input.maxLength=254;
  const languages=input('Languages, separated by commas','text',''),subjects=input('Subjects, separated by commas','text','');
  languages.input.placeholder='Falam, Hakha';subjects.input.placeholder='Math, Reading, Writing, Science';
  const send=node('button','Send invitation','button');
  f.append(name.box,email.box,languages.box,subjects.box,send);
  f.addEventListener('submit',e=>{e.preventDefault();if(working)return;
   const langs=languages.input.value.split(',').map(s=>s.trim()).filter(Boolean),subs=subjects.input.value.split(',').map(s=>s.trim()).filter(Boolean);
   if(!langs.length||!subs.length){say('Enter at least one language and subject.',true);return;}
   if(!confirm('Send a tutor invitation to '+email.input.value.trim()+'?'))return;
   run(async()=>{await staffCall('invite_tutor',{name:name.input.value.trim(),email:email.input.value.trim(),languages:langs,subjects:subs});say('Invitation sent. The tutor can sign in after setup.');},send);
  });invite.append(f);
 }
 const statuses={sent:'Invited · waiting for setup',completed:'Setup complete',review:'Needs review · do not resend',pending:'Sending or awaiting review'};
 for(const i of list?.invitations||[]){const card=listItem(i.name);card.append(note(i.email),note(i.status==='completed'?(i.active?'Setup complete · active':'Setup complete · access unavailable'):(statuses[i.status]||'Needs review')),note(time(i.created_at)));history.append(card);}
 if(!list?.invitations?.length)history.append(note('No invitations yet.'));
 return [invite,history];
}
function costPreview(state){
 const panel=node('details'), provider=input('Total Lessonspace cost ($)','text','',false),fees=input('Estimated Stripe fees if paid ($)','text','',false);
 const output=node('div');output.setAttribute('aria-live','polite');
 const amount=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
 const cents=value=>{
  const m=/^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim());
  return m?Number(m[1])*100+Number((m[2]||'').padEnd(2,'0')):null;
 };
 function render(){
  const {payroll_cents:pay,revenue_cents:revenue}=state.ledger.totals||{};
  output.replaceChildren();
  if(![pay,revenue].every(v=>Number.isSafeInteger(v)&&v>=0&&v<1e13)){
   output.append(note('Approved totals unavailable.'));return;
  }
  const cost=cents(provider.input.value),fee=cents(fees.input.value);
  if(cost===null){output.append(note('Enter a nonnegative Lessonspace cost to the nearest cent.'));return;}
  const trial=pay+cost;
  output.append(node('p','Free trial cost: '+amount(trial)),note('Family charge: $0.00'));
  if(fee===null){output.append(note('Enter estimated fees to compare paid tutoring.'));return;}
  output.append(node('p','Projected paid contribution: '+amount(revenue-trial-fee)),
   note('Break-even revenue at these costs: '+amount(trial+fee)));
 }
 panel.append(node('summary','Free trial cost & paid comparison'),
  note('All approved development entries combined, including samples. Enter costs for the same work. Missing attendance, unapproved payroll and overhead are excluded. Stripe test payments do not count as income.'),
  provider.box,fees.box,output,note('Estimates reset on refresh. No payments or records are changed.'));
 for(const field of [provider.input,fees.input]){field.inputMode='decimal';field.addEventListener('input',render);}
 render();return panel;
}
// Reports deliberately contain no parent or child details. Keep an explicit
// field allowlist even if the server later adds fields to the response.
const periodFields={
 payroll:['activity','local_clock_in_date','tutor','tutor_id','clock_id','clock_in_utc','clock_out_utc','scheduled_end_utc','auto_clock_out_reason','needs_review','clock_reviewed','estimate_status','recorded_clock_ms','estimated_worked_ms','active_ms','standby_ms','extra_active_ms','extra_standby_ms','active_hourly_cents','standby_hourly_cents','estimate_cents','estimate_id'],
 sessions:['intake_kind','billing_mode','local_request_date','request_id','request_state','created_utc','accepted_utc','ended_utc','tutor','tutor_id','attendance_status','verified_shared_ms','provider_billable_seconds','hypothetical_hourly_cents','billing_increment_minutes','hypothetical_charge_cents','estimate_status','family_charge_cents','stripe_test_state','stripe_test_collected_cents','stripe_test_refunded_cents','stripe_test_disputed']
};
function periodCsv(kind,rows){
 const headers=periodFields[kind];
 if(!headers||!Array.isArray(rows)||rows.length>1000)throw Error('Report unavailable. Try a shorter date range.');
 function cell(value){
  if(value==null)return '';
  if(typeof value==='number'&&Number.isSafeInteger(value))return String(value);
  if(typeof value==='boolean')return String(value);
  if(typeof value!=='string')throw Error('Report unavailable. Invalid record.');
  // Quote fields and neutralize spreadsheet formulas, including hidden
  // whitespace and control characters ahead of a formula prefix.
  if(/^[\s\u0000-\u001f\u007f\u200b\u200c\u200d\u2060]*[=+\-@]/u.test(value)||/^[\t\r\n]/.test(value))value="'"+value;
  return '"'+value.replaceAll('"','""')+'"';
 }
 return [headers.join(','),...rows.map(row=>headers.map(key=>cell(row[key])).join(','))].join('\r\n')+'\r\n';
}
function periodReports(){
 const panel=node('details');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indianapolis',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const day=Object.fromEntries(today.map(x=>[x.type,x.value]));
 const endDate=day.year+'-'+day.month+'-'+day.day;
 const start=input('First date','date',day.year+'-'+day.month+'-01'),end=input('Last date (inclusive)','date',endDate);
 const result=node('div');result.setAttribute('aria-live','polite');
 function dateRange(){
  const from=start.input.value,to=end.input.value;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||
     Date.parse(to)-Date.parse(from)>30*86400000)throw Error('Choose a valid date range of up to 31 days.');
  return {from,to};
 }
 async function report(kind,from,to){
  const response=await staffCall('period_finance_report',{start:from,end:to,kind});
  if(response?.kind!==kind||response.start!==from||response.end!==to||response.development_only!==true||
    !Array.isArray(response.rows)||response.rows.length>1000)throw Error('Report unavailable.');
  return response.rows;
 }
 const totals=node('button','View totals','button');totals.type='button';
 totals.addEventListener('click',()=>run(async()=>{
  result.replaceChildren();
  const {from,to}=dateRange();
  const [clocks,sessions]=await Promise.all([report('payroll',from,to),report('sessions',from,to)]);
  const sum=(rows,key)=>rows.reduce((total,r)=>{
   if(!Number.isSafeInteger(r[key])||r[key]<0)throw Error('Report contains an invalid amount. Review the records.');
   return total+r[key];
  },0);
  const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
  for(const activity of ['guest_trial','sample']){
   const visits=sessions.filter(x=>x.intake_kind===(activity==='guest_trial'?'guest':'sample'));
   const shifts=clocks.filter(x=>x.activity===activity);
   const approved=shifts.filter(x=>x.estimate_status==='approved_estimate');
   const verified=visits.filter(x=>x.attendance_status==='verified');
   const priced=visits.filter(x=>x.estimate_status==='approved_estimate');
   const pending=shifts.length-approved.length;
   const missing=visits.filter(x=>['open','attendance_review_needed'].includes(x.attendance_status)||
    (x.attendance_status==='verified'&&x.estimate_status!=='approved_estimate')).length;
   result.append(node('h3',activity==='guest_trial'?'Guest free trial':'Sample tests'),
    note(visits.length+' request(s) · '+shifts.length+' clock record(s)'),
    note('Approved payroll estimate: '+money(sum(approved,'estimate_cents'))+' · '+pending+' clock(s) not approved'),
    note('Approved hypothetical revenue: '+money(sum(priced,'hypothetical_charge_cents'))+' · '+missing+' request(s) still open or needing attendance/estimate review'),
    note('Verified Lessonspace time: '+(sum(verified,'provider_billable_seconds')/60).toFixed(1)+' min'));
  }
  result.append(note(clocks.filter(x=>x.activity==='mixed_review').length+' mixed-mode clock(s) excluded from both totals; review separately.'),
   note('Free trial: $0 collected. Stripe test payments are not income. Estimates exclude unresolved records, unapproved time, fees and other costs.'));
 },totals,false));
 for(const field of [start.input,end.input])field.addEventListener('change',()=>result.replaceChildren());
 function exportButton(label,kind){
  const b=node('button',label,'button secondary');b.type='button';
  b.addEventListener('click',()=>run(async()=>{
   const {from,to}=dateRange();
   const rows=await report(kind,from,to);
   const csv=periodCsv(kind,rows);
   const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
   const link=node('a');link.href=url;link.download='thabik-'+kind+'-'+from+'-to-'+to+'.csv';
   try{document.body.append(link);link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
   say('Report downloaded · '+rows.length+' record(s).');
  },b,false));
  return b;
 }
 panel.append(node('summary','Date-range totals & exports'),note('Indianapolis dates · up to 31 days. Requests are grouped by request date; entire clocks by clock-in date. Blanks mean unknown or not applicable, not zero. Amounts are cents; durations are milliseconds unless specified. Estimates are not payments.'),
  start.box,end.box,actions(totals,exportButton('Download payroll CSV','payroll'),exportButton('Download sessions CSV','sessions')),result);
 return panel;
}
function adminView(state){
 current=state;const grid=node('div',undefined,'portal-grid');const settings=section('Pilot settings');const form=node('form');
 const enabled=node('input');enabled.type='checkbox';enabled.checked=state.settings.intake_enabled;const e=node('label',undefined,'check');e.append(enabled,document.createTextNode('Accept sample requests'));
 const override=node('input');override.type='checkbox';override.checked=state.settings.test_hours_override;const o=node('label',undefined,'check');o.append(override,document.createTextNode('Allow testing outside service hours'));
 const saveSettings=node('button','Save settings','button');form.append(e,o,saveSettings);
 // Preserve the existing rate snapshots; finance is not part of the pilot UI.
 form.addEventListener('submit',event=>{event.preventDefault();run(()=>staffCall('save_settings',{
  intake_enabled:enabled.checked,test_hours_override:override.checked,
  client_hourly_cents:state.settings.client_hourly_cents,billing_increment_minutes:state.settings.billing_increment_minutes
 }),saveSettings);});
 settings.append(note('Friday–Sunday · 5–9 PM · Indianapolis time (special opening Monday, Jan 4, 2027)'),form);grid.append(settings);
 const profiles=section('Tutor profiles');
 for(const tutor of state.tutors){const f=node('form');f.append(node('h3',tutor.name));const languages=input('Languages, separated by commas','text',tutor.languages.join(', '));const subjects=input('Subjects, separated by commas','text',tutor.subjects.join(', '));const saveProfile=node('button','Save profile','button secondary');f.append(languages.box,subjects.box,saveProfile);
 f.addEventListener('submit',e=>{e.preventDefault();run(()=>staffCall('save_tutor',{tutor_id:tutor.id,languages:languages.input.value.split(',').map(s=>s.trim()).filter(Boolean),subjects:subjects.input.value.split(',').map(s=>s.trim()).filter(Boolean)}),saveProfile);});profiles.append(f);}
 if(!state.tutors.length)profiles.append(note('Invite a tutor before scheduling.'));grid.append(profiles);
 const shifts=section('Shifts');const sf=node('form'),select=node('select');select.id='shift-tutor';const selectLabel=node('label','Tutor');selectLabel.htmlFor=select.id;
 const selection=node('fieldset',undefined,'shift-tutors');selection.append(node('legend','Tutors'));
 const options=state.tutors.filter(t=>t.enabled);
 const checks=[];
 const all=node('input');all.type='checkbox';
 const allLabel=node('label',undefined,'check shift-select-all');allLabel.append(all,document.createTextNode('Select all tutors'));selection.append(allLabel);
 const updateChecks=()=>{all.checked=checks.length>0&&checks.every(c=>c.checked);all.indeterminate=checks.some(c=>c.checked)&&!all.checked;updatePreview();};
 for(const t of options){
  const option=node('option',t.name);option.value=t.id;select.append(option);
  const check=node('input');check.type='checkbox';check.value=t.id;check.addEventListener('change',updateChecks);
  const label=node('label',undefined,'check');label.append(check,document.createTextNode(t.name));selection.append(label);checks.push(check);
 }
 all.disabled=!checks.length;all.addEventListener('change',()=>{checks.forEach(c=>c.checked=all.checked);updateChecks();});
 selectLabel.hidden=select.hidden=true;
 const start=input('Start — Indianapolis local time','datetime-local','');const end=input('End — Indianapolis local time','datetime-local','');
 const repeat=node('input');repeat.type='checkbox';
 const repeatLabel=node('label',undefined,'check');repeatLabel.append(repeat,document.createTextNode('Repeat weekly'));
 const repeatFields=node('fieldset',undefined,'recurring-fields');repeatFields.append(node('legend','Recurring schedule'));
 const first=input('First date','date',localDay(Date.now())),last=input('Last date (inclusive)','date',localDay(Date.now()));
 const startTime=input('Start time','time','17:00'),endTime=input('End time','time','21:00');
 const weekdays=node('div',undefined,'weekday-choices');const dayChecks=[];
 dayNames.forEach((name,i)=>{const c=node('input');c.type='checkbox';c.value=String(i+1);c.checked=i>=4;const l=node('label',undefined,'check');l.append(c,document.createTextNode(name));weekdays.append(l);dayChecks.push(c);c.addEventListener('change',()=>updatePreview());});
 const preview=note('');preview.setAttribute('aria-live','polite');
 repeatFields.append(node('p','Days of the week'),weekdays,first.box,last.box,startTime.box,endTime.box,preview);
 const selectedDays=()=>dayChecks.filter(c=>c.checked).map(c=>Number(c.value));
 const selectedTutors=()=>checks.filter(c=>c.checked).map(c=>c.value);
 function updatePreview(){if(!repeat.checked)return;const dates=recurringDates(first.input.value,last.input.value,selectedDays());const count=dates.length*selectedTutors().length;preview.textContent=count?count+' shift(s) across '+dates.length+' day(s).':'Select tutors, days and a date range of up to 93 days.';}
 [first.input,last.input,startTime.input,endTime.input].forEach(i=>i.addEventListener('input',updatePreview));
 const submit=node('button','Add approved shifts','button');const editing=node('input');editing.type='hidden';
 submit.disabled=!options.length;
 const cancelEdit=node('button','Cancel edit','button secondary');cancelEdit.type='button';cancelEdit.hidden=true;
 const applyMode=()=>{
  const recurring=repeat.checked&&!editing.value;
  repeatLabel.hidden=!!editing.value;repeat.disabled=!!editing.value;
  repeatFields.hidden=repeatFields.disabled=!recurring;
  [first.input,last.input,startTime.input,endTime.input].forEach(i=>{i.required=recurring;i.disabled=!recurring;});
  start.box.hidden=end.box.hidden=recurring;start.input.required=end.input.required=!recurring;start.input.disabled=end.input.disabled=recurring;
  submit.textContent=editing.value?'Save shift':recurring?'Add recurring shifts':'Add approved shifts';
  updatePreview();
 };
 const resetEdit=()=>{editing.value='';repeat.checked=false;selectLabel.hidden=select.hidden=true;select.required=false;selection.hidden=false;cancelEdit.hidden=true;start.input.value=end.input.value='';applyMode();};
 repeat.addEventListener('change',applyMode);cancelEdit.addEventListener('click',resetEdit);applyMode();
 sf.append(selection,selectLabel,select,repeatLabel,start.box,end.box,repeatFields,editing,submit,cancelEdit);
 sf.addEventListener('submit',e=>{
  e.preventDefault();
  if(working)return;
  const tutor_ids=selectedTutors();
  if(repeat.checked&&!editing.value){
   const first_day=first.input.value,last_day=last.input.value,start_time=startTime.input.value,end_time=endTime.input.value,weekdays=selectedDays();
   const dates=recurringDates(first_day,last_day,weekdays),count=dates.length*tutor_ids.length;
   if(!tutor_ids.length){say('Select at least one tutor.',true);return;}
   if(first_day&&first_day<localDay(Date.now())){say('The first date cannot be in the past. Check the year and choose today or a future date.',true);return;}
   if(!dates.length||count>300){say('Choose future dates and weekdays, up to 93 days and 300 shifts per batch.',true);return;}
   if(!start_time||!end_time||end_time<=start_time){say('Choose an end time after the start time on the same day.',true);return;}
   if(!confirm('Add '+count+' approved shifts for '+tutor_ids.length+' tutor(s)?'))return;
   return run(async()=>{
    try{const saved=await staffCall('save_recurring_shifts',{tutor_ids,first_day,last_day,start_time,end_time,weekdays});scheduleWeek=monday(dates[0]);say(saved.count+' approved recurring shift(s) added.');}
    catch(error){if(error.code==='shift_overlap')throw new Error('A selected tutor has an overlapping shift. No shifts added.');if(error.code==='invalid_request')throw new Error('Check the date range, selected days and shift hours (maximum 8 hours). No shifts added.');throw error;}
   },submit);
  }
  const dates={starts_local:start.input.value,ends_local:end.input.value};
  if(!dates.starts_local||!dates.ends_local||dates.ends_local<=dates.starts_local){say('Choose an end time after the start time.',true);return;}
  if(editing.value){return run(async()=>{await staffCall('save_shift',{...dates,shift_id:editing.value,tutor_id:select.value});scheduleWeek=monday(dates.starts_local.slice(0,10));say('Shift updated.');},submit);}
  if(!tutor_ids.length){say('Select at least one tutor.',true);return;}
  return run(async()=>{
   try{const saved=await staffCall('save_shifts',{...dates,tutor_ids});scheduleWeek=monday(dates.starts_local.slice(0,10));say(saved.count+' approved shift(s) added.');}
   catch(error){if(error.code==='shift_overlap')throw new Error('At least one selected tutor already has a shift at that time. No shifts added.');throw error;}
  },submit);
 });shifts.append(sf);
 const calendar=section('Weekly schedule');calendar.classList.add('schedule-panel');
 const currentWeek=monday(localDay(Date.now()));
 if(!scheduleWeek||scheduleWeek<currentWeek)scheduleWeek=currentWeek;
 const calendarBody=node('div');
 function editShift(shift){
  select.value=shift.tutor_id;start.input.value=toLocal(shift.starts_at);end.input.value=toLocal(shift.ends_at);
  editing.value=shift.id;repeat.checked=false;selection.hidden=true;selectLabel.hidden=select.hidden=false;
  select.required=true;cancelEdit.hidden=false;applyMode();start.input.focus();
 }
 function renderCalendar(){
  const week=scheduleWeek;
  const dates=dayNames.map((_,i)=>addDays(week,i));
  const nav=node('div',undefined,'schedule-nav');
  const navigate=(label,fn)=>{const b=node('button',label,'button secondary');b.type='button';b.onclick=()=>{fn();renderCalendar();};return b;};
  const prev=navigate('Previous week',()=>{scheduleWeek=addDays(week,-7);});prev.disabled=week<=currentWeek;
  const next=navigate('Next week',()=>{scheduleWeek=addDays(week,7);});
  const today=navigate('This week',()=>{scheduleWeek=currentWeek;});
  const heading=node('h3',dateLabel(week)+' – '+dateLabel(dates[6]));
  heading.setAttribute('aria-live','polite');
  const jump=input('Go to week','date',week,false);jump.input.min=currentWeek;
  jump.input.addEventListener('change',()=>{if(jump.input.value&&jump.input.value>=currentWeek){scheduleWeek=monday(jump.input.value);renderCalendar();}});
  nav.append(heading,actions(prev,today,next),jump.box);
  const approved=state.shifts.filter(s=>s.status==='approved'&&dates.includes(localDay(s.starts_at)));
  const table=node('table',undefined,'schedule-table');table.setAttribute('aria-label','Weekly approved shifts, Indianapolis time');
  const head=node('thead'),header=node('tr'),corner=node('th','Tutor');corner.setAttribute('scope','col');header.append(corner);
  dates.forEach((date,i)=>{const th=node('th',dayNames[i]+' · '+shortDate(date));th.setAttribute('scope','col');if(date===localDay(Date.now()))th.classList.add('schedule-today');header.append(th);});head.append(header);table.append(head);
  const body=node('tbody');
  for(const tutor of state.tutors.filter(t=>t.enabled||approved.some(s=>s.tutor_id===t.id))){
   const row=node('tr'),name=node('th',tutor.name);name.setAttribute('scope','row');row.append(name);
   for(const date of dates){
    const cell=node('td');const group=approved.filter(s=>s.tutor_id===tutor.id&&localDay(s.starts_at)===date).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
    const future=group.filter(s=>Date.parse(s.ends_at)>Date.now());
    for(const shift of group){
     const card=node('div',undefined,'schedule-shift');
     const label=clockLabel(shift.starts_at)+' – '+clockLabel(shift.ends_at)+(localDay(shift.ends_at)!==date?' (next day)':'');
     card.append(node('p',label));
     if(Date.parse(shift.ends_at)>Date.now()){
      const edit=node('button','Edit','button secondary schedule-small');edit.type='button';edit.disabled=!tutor.enabled;edit.onclick=()=>editShift(shift);edit.setAttribute('aria-label','Edit '+tutor.name+' shift on '+dateLabel(date)+' '+label);
      const remove=button('Remove',async()=>{
       if(!confirm('Remove only '+tutor.name+'’s shift on '+dateLabel(date)+', '+label+'?'))return;
       await staffCall('cancel_shift',{shift_id:shift.id});say('Shift removed for '+tutor.name+'.');
      },true);remove.classList.add('schedule-small');remove.setAttribute('aria-label','Remove '+tutor.name+' shift on '+dateLabel(date)+' '+label);
      card.append(actions(edit,remove));
     }else card.append(note('Past shift'));
     cell.append(card);
    }
    if(!group.length)cell.append(note('—'));
    if(future.length>1){
     const removeDay=button('Remove day',async()=>{
      if(!confirm('Remove all '+future.length+' upcoming shifts starting on '+dateLabel(date)+' for '+tutor.name+' only?'))return;
      const result=await staffCall('cancel_shift_day',{tutor_id:tutor.id,day:date,shift_ids:future.map(s=>s.id)});
      say(result.count+' shift(s) removed for '+tutor.name+'.');
     },true);removeDay.classList.add('schedule-small','schedule-day-remove');removeDay.setAttribute('aria-label','Remove all upcoming '+tutor.name+' shifts on '+dateLabel(date));cell.append(removeDay);
    }
    row.append(cell);
   }
   body.append(row);
  }
  table.append(body);const scroll=node('div',undefined,'schedule-scroll');scroll.append(table);
  calendarBody.replaceChildren(nav,note('Indianapolis time · Remove affects only the selected shift. Remove day affects only that tutor’s upcoming shifts starting that day.'),scroll);
  if(!approved.length)calendarBody.append(note('No approved shifts this week.'));
 }
 if(adminTab==='Tutors & Shifts')renderCalendar();calendar.append(calendarBody);
 grid.append(shifts,calendar);
 const queue=section('Requests');
 for(const request of state.requests){
  const card=listItem(`${request.subject} · ${request.language} · ${request.state==='waiting'?'Waiting':'Assigned'}`);
  card.append(button('Cancel request',async()=>{if(confirm('Cancel this request?'))await staffCall('resolve_request',{request_id:request.id});},true));queue.append(card);
 }
 if(!state.requests.length)queue.append(note('No open requests.'));
 const available=section('Tutor status');
 const labels={ready:'Ready for requests',offered:'Responding to request',preparing:'Preparing classroom',assigned_in_session:'Assigned / in session',off_duty:'Off duty',outside_hours:'Outside service hours',unavailable:'Not available'};
 for(const t of state.tutors.filter(t=>t.enabled)){
  const status=t.duty_status||(t.eligible?'ready':'unavailable');
  const line=note(`${t.name} · ${labels[status]||'Not available'}`);
  line.classList.add('duty-label','duty-'+(Object.hasOwn(labels,status)?status:'unavailable'));
  available.append(line);
 }
 if(!state.tutors.some(t=>t.enabled))available.append(note('No enabled tutors.'));
 const reconciliation=section('Classrooms');
 const holds=(state.unresolved_classrooms||[]).filter(r=>r.reservation_state==='quarantined'||r.manual_review_ready===true);
 const background=(state.unresolved_classrooms||[]).filter(r=>r.reservation_state==='pilot_ended');
 const active=(state.unresolved_classrooms||[]).filter(r=>!['quarantined','pilot_ended'].includes(r.reservation_state)&&!r.manual_review_ready);
 if(background.length)reconciliation.append(note(background.length+' finished sample room(s) awaiting original link expiry.'));
 if(active.length)reconciliation.append(note(`${active.length} classroom(s) in use or preparing.`));
 if(!holds.length&&!active.length)reconciliation.append(note('No classrooms blocking new requests.'));
 for(const r of holds){
  const card=listItem(`${state.tutors.find(t=>t.id===r.tutor_id)?.name||'Tutor'} · Waiting for closure`);
  card.append(note('Check the room in Lessonspace after its access deadline plus one minute.'));
  if(pilotSite)card.append(button('Confirm room closed',async()=>{
   if(confirm('Confirm Lessonspace shows no participants and the assignment deadline passed over a minute ago. Release tutor hold?'))await staffCall('confirm_closed',{session_id:r.session_id,checked:true});
  },true));reconciliation.append(card);
 }
 const provider=node('a','Open Lessonspace sessions','button secondary');provider.href='https://www.thelessonspace.com/sessions';provider.target='_blank';provider.rel='noopener noreferrer';
 reconciliation.append(provider);
 const tabs=node('div',undefined,'actions portal-nav');tabs.setAttribute('aria-label','Management sections');
 for(const label of ['Overview','Tutors & Shifts','Tutor accounts','Guest trial','Finances','Settings']){
  const b=node('button',label,'button'+(label===adminTab?'':' secondary'));b.type='button';b.setAttribute('aria-pressed',String(label===adminTab));b.onclick=()=>run(async()=>{adminTab=label;},b);tabs.append(b);
 }
 const refreshButton=button('Refresh',async()=>{},true);tabs.append(refreshButton);
 if(adminTab==='Overview'){
  grid.replaceChildren(queue,available,reconciliation);
  const callbackRecords=(state.guest_callbacks||[]).filter(r=>r.parent_name&&r.parent_phone);
  if(callbackRecords.length){
   const callbacks=section('Guest family follow-up');
   for(const r of callbackRecords){
    const card=listItem(r.parent_name+' · '+r.parent_phone);
    card.append(note('Request #'+r.display_id+' · '+r.subject+' · '+r.language+' · '+r.state));callbacks.append(card);
   }
   grid.append(callbacks);
  }
 }
 if(adminTab==='Settings')grid.replaceChildren(settings);
 if(adminTab==='Tutor accounts'){
  const accounts=section('Tutor access');
  const search=input('Search tutors','search',accountSearch,false);
  const filter=node('select');filter.id='account-filter';
  const filterLabel=node('label','Account status');filterLabel.htmlFor=filter.id;
  for(const [value,label] of [['all','All accounts'],['active','Active'],['disabled','Disabled']]){
   const option=node('option',label);option.value=value;filter.append(option);
  }
  filter.value=accountFilter;
  const list=node('div',undefined,'account-list'),empty=note('No matching tutors.');
  accounts.append(search.box,filterLabel,filter,list,empty);
  const cards=[];
  const applyFilter=()=>{
   accountSearch=search.input.value;accountFilter=filter.value;
   const query=accountSearch.trim().toLowerCase();
   let count=0;
   for(const {tutor,card} of cards){
    const match=(!query||tutor.name.toLowerCase().includes(query))&&(accountFilter==='all'||tutor.enabled===(accountFilter==='active'));
    card.hidden=!match;if(match)count++;
   }
   empty.hidden=count>0;empty.textContent=state.tutors.length?'No matching tutors.':'No tutor accounts yet.';
  };
  search.input.addEventListener('input',applyFilter);filter.addEventListener('change',applyFilter);
  for(const tutor of state.tutors){
   const card=listItem(tutor.name);const access=note(tutor.enabled?'Active':'Disabled');access.classList.add('duty-label',tutor.enabled?'duty-ready':'duty-off_duty');card.append(access);
   card.append(button(tutor.enabled?'Disable access':'Reactivate access',async()=>{
    if(!confirm((tutor.enabled?'Disable':'Reactivate')+' access for '+tutor.name+'?'))return;
    await staffCall('set_tutor_access',{tutor_id:tutor.id,enabled:!tutor.enabled});
    say(tutor.enabled?'Tutor access disabled.':'Tutor access reactivated.');
   },true));list.append(card);cards.push({tutor,card});
  }
  applyFilter();
  grid.replaceChildren(...invitationsPanel(state),accounts);
 }
 if(adminTab==='Guest trial'){
  const mode=section('Guest trial'), grants=section('Consent codes');
  const g=state.guest;
  if(!g){mode.append(note('Guest settings unavailable. No access changes were made.'));}
  else{
   mode.append(note(g.enabled?'Guest free trial open during service hours.':'Guest intake disabled.'),
    note(g.flexible_enabled?'Flexible classroom length enabled for new assignments.':'New classrooms use the existing sample deadline.'),
    note('Guest access requires verified classroom link isolation and documented parental consent. No account or card is required.'));
   const flexible=button(g.flexible_enabled?'Disable flexible sample rooms':'Enable flexible sample rooms',async()=>{
    if(confirm('Change the policy for new sample classrooms?'))await staffCall('guest_mode',{enabled:false,flexible:!g.flexible_enabled});
   },true);
   flexible.disabled=g.enabled||(!g.flexible_enabled&&!g.flexible_configured);mode.append(flexible);
   const toggle=button(g.enabled?'Pause guest requests':'Enable guest free trial',async()=>{
    if(confirm(g.enabled?'Pause new guest requests? Current sessions are unaffected.':'Open new guest requests during service hours? Confirm consent and provider checks are complete.'))
     await staffCall('guest_mode',{enabled:!g.enabled,flexible:true});
   },true);toggle.disabled=!g.enabled&&!(g.guest_configured&&g.flexible_configured&&g.session_links_verified);mode.append(toggle);
   if(!g.session_links_verified)mode.append(note('Real guest intake is locked until classroom link isolation has been independently verified.'));
   const name=input('Parent or guardian name','text',''),phone=input('Phone number','tel',''),reference=input('Consent evidence reference','text','');
   const reviewed=node('input');reviewed.type='checkbox';reviewed.id='guest-consent-reviewed';
   const label=node('label','I verified parental authorization and delivered the reviewed privacy notice.');label.htmlFor=reviewed.id;
   const create=button('Create consent code',async()=>{
    if(!reviewed.checked||!name.input.value.trim()||!phone.input.value.trim()||!reference.input.value.trim())throw Error('Verify consent and complete the parent details first.');
    const result=await staffCall('guest_consent_grant',{name:name.input.value.trim(),phone:phone.input.value.trim(),method:'documented_phone_consent',reference:reference.input.value.trim()});
    say('Consent code: '+result.code+' · expires '+time(result.expires_at)+'. Share privately with the verified parent.');
   });
   create.disabled=!(g.guest_configured&&g.session_links_verified);
   grants.append(note('Codes are single-use and expire after 24 hours. Keep the evidence reference internal; do not enter homework or student details.'),name.box,phone.box,reference.box,reviewed,label,create);
   function contactCard(record){
    const card=listItem(record.parent_name+' · '+record.parent_phone);
    const expired=Date.parse(record.expires_at)<=Date.now();
    card.append(note(record.used?(record.display_id?'Request #'+record.display_id+' · '+record.request_state:'Used'):record.revoked_at?'Revoked':expired?'Expired':'Available until '+time(record.expires_at)));
    if(!record.used&&!record.revoked_at&&!expired)card.append(button('Revoke code',async()=>{if(confirm('Revoke this unused consent code?'))await staffCall('guest_consent_revoke',{id:record.id});},true));
    if(record.removable===true)card.append(button('Remove contact',async()=>{
     if(!confirm('Permanently remove this saved guardian name, phone and consent reference from On Demand? Any unused code will be revoked. Request and financial records remain.'))return;
     if(await staffCall('guest_contact_remove',{id:record.id,confirmed:true})!==true)throw Error('Contact could not be removed.');
     say('Saved contact removed.');
    },true));
    else if(record.used&&record.removable===false)card.append(note('Contact retained while request or classroom is unresolved.'));
    return card;
   }
   const lookup=node('details');lookup.append(node('summary','Find saved contacts'));
   const query=input('Exact phone number','tel',''),results=node('div');results.setAttribute('aria-live','polite');
   const search=node('button','Find contacts','button secondary');search.type='button';
   search.addEventListener('click',()=>run(async()=>{
    results.replaceChildren();
    const data=await staffCall('guest_contact_search',{phone:query.input.value.trim()});
    if(!Array.isArray(data?.records))throw Error('Contact search unavailable.');
    if(!data.records.length)results.append(note('No matching saved contacts.'));
    else for(const record of data.records)results.append(contactCard(record));
    if(data.more)results.append(note('More matching records exist. Search again after completing reviewed removals.'));
   },search,false));
   query.input.addEventListener('input',()=>results.replaceChildren());
   lookup.append(note('Use only after verifying the guardian. Removing contact here does not delete external consent evidence or Lessonspace data.'),query.box,search,results);
   grants.append(lookup);
   for(const record of g.grants||[])grants.append(contactCard(record));
  }
  grid.replaceChildren(mode,grants);
 }
 if(adminTab==='Finances'){
  const summary=section('Sample finances'), sessions=section('Session attendance'), payroll=section('Tutor clock records');
  const money=c=>'$'+(Number(c)/100).toFixed(2), duration=ms=>Math.floor(ms/60000)+'m '+Math.floor(ms/1000)%60+'s';
  summary.append(note('Development only. No real customer payments or tutor payroll are posted.'));
  if(state.finance&&state.ledger){
   const totals=state.ledger.totals||{};
   summary.append(note('Provisional customer rate: '+money(state.settings.client_hourly_cents)+'/hour · '+state.settings.billing_increment_minutes+' minute increments'),
    note('Provisional tutor rates: $20/hour active · $5/hour standby'),
    note('Approved hypothetical revenue (not collected): '+money(totals.revenue_cents||0)),
    note('Approved sample payroll: '+money(totals.payroll_cents||0)),
    note('Sample difference before Lessonspace, Stripe and other costs: '+money((totals.revenue_cents||0)-(totals.payroll_cents||0))),
    note('Verified Lessonspace billable time: '+duration((state.ledger.provider_billable_seconds||0)*1000)));
   summary.append(costPreview(state),periodReports());
   const stripe=state.stripe;
   if(stripe?.configured||stripe?.enabled||stripe?.payments?.length){
    if(Number.isSafeInteger(stripe.test_undisputed_cents))summary.append(note('Stripe TEST after refunds, excluding disputes: '+money(stripe.test_undisputed_cents)),note('Test refunds: '+money(stripe.test_refunded_cents)+' · Needs review: '+stripe.review_count));
    summary.append(note('Billing mode: '+(stripe.enabled?'Stripe test cards':'Free trial — no card required')),
      note('Stripe TEST payments confirmed: '+money(stripe.test_collected_cents||0)),
      button(stripe.enabled?'Return to free trial':'Enable Stripe test cards',async()=>{
       if(confirm(stripe.enabled?'Return new sample requests to free trial?':'Require Stripe test cards for new sample requests? No real payments are possible.'))
        await staffCall('stripe_test_mode',{enabled:!stripe.enabled});
      },true));
   }else summary.append(note('Stripe test mode unavailable. Free-trial requests do not require a card.'));
   for(const r of state.finance.sessions||[]){
    const item=listItem('Request #'+r.display_id+' · '+(r.intake_kind==='guest'?'Guest trial':'Sample')+' · '+r.subject+' · '+r.state);
    item.append(note(time(r.created_at)+' · '+(r.tutor||'Unassigned')));
    const e=state.ledger.entries.find(x=>x.kind==='customer_charge'&&Number(x.display_id)===Number(r.display_id));
    if(e){
     item.append(note('Verified shared time: '+duration(e.evidence_snapshot.shared_ms)),note('Sample charge estimate: '+money(e.amount_cents)+' · '+e.status));
     const payment=stripe?.payments?.find(p=>Number(p.entry_id)===Number(e.id));
     const paidTest=r.billing_mode==='stripe_test'||stripe?.test_request_ids?.some(id=>Number(id)===Number(r.display_id));
     if(payment){
      item.append(note('Stripe TEST payment: '+(payment.disputed?'disputed — review in Stripe':payment.state==='succeeded'?'confirmed':payment.state==='review'?'review needed — do not retry':'reserved — check Stripe')));
      if(payment.refunded_cents>0)item.append(note('Test refund: '+money(payment.refunded_cents)));
      if(payment.verified_at)item.append(note('Checked with Stripe '+time(payment.verified_at)));
     }
     else if(paidTest&&e.status==='approved_sample'&&Number(e.amount_cents)>0&&stripe?.enabled&&stripe?.configured)
      item.append(button('Charge saved TEST card',async()=>{
       if(confirm('Create a simulated Stripe payment of '+money(e.amount_cents)+'? No real money moves.'))await staffCall('stripe_test_charge',{entry_id:Number(e.id),expected_cents:Number(e.amount_cents)});
      },true));
     else if(!paidTest)item.append(note('Free trial — no payment.'));
     else item.append(note('Stripe TEST payment not collected.'));
    }
    else if(r.ended_at&&['expired','cancelled','completed'].includes(r.state)&&pilotSite)item.append(button('Record verified attendance',async()=>{
      if(confirm('Record verified attendance and a sample estimate only? No payment will be collected.'))await staffCall('attendance_record',{display_id:Number(r.display_id)});
    },true));
    sessions.append(item);
   }
   if(!state.finance.sessions?.length)sessions.append(note('No session records.'));
   for(const c of state.finance.clocks||[]){
    const item=listItem(c.tutor+' · '+time(c.clocked_in_at));
    item.append(note(c.clocked_out_at?'Clock out: '+time(c.clocked_out_at):'Clock open'));
    const e=state.ledger.entries.find(x=>x.kind==='tutor_payroll'&&x.clock_id===c.id);
    if(e){
     item.append(note('Active: '+duration(e.evidence_snapshot.active_ms)+' · Standby: '+duration(e.evidence_snapshot.standby_ms)),note('Sample pay: '+money(e.amount_cents)+' · '+e.status));
     if(e.evidence_snapshot.extra_active_ms!==undefined)item.append(note('Extra time tutored: '+duration(e.evidence_snapshot.extra_active_ms)),note('Other reviewed post-shift time: '+duration(e.evidence_snapshot.extra_standby_ms)));
    }
    else if(c.clocked_out_at){
     const shift=state.shifts.find(s=>s.id===c.shift_id);
     const scheduledEnd=c.scheduled_end||shift?.ends_at;
     const extra=scheduledEnd&&Date.parse(c.clocked_out_at)>Date.parse(scheduledEnd);
     if(extra)item.append(note('Post-shift time: record verified attendance before confirming the clock.'));
     if(c.needs_review&&!state.ledger.reviewed_clocks?.includes(c.id))item.append(note('Flagged clock needs independent review before payroll.'),button('Review recorded clock',async()=>{
      const reason=prompt('Enter the evidence/reason the entire recorded clock window is correct:');
      if(reason?.trim())await staffCall('sample_clock_review',{clock_id:c.id,expected_end:c.clocked_out_at,reason:reason.trim()});
     },true));
     else if(pilotSite)item.append(button('Prepare sample payroll',async()=>{
      if(confirm('Calculate a development-only payroll estimate using verified attendance? No money will be sent.'))await staffCall('sample_payroll_prepare',{clock_id:c.id});
     },true));
    }
    payroll.append(item);
   }
   if(!state.finance.clocks?.length)payroll.append(note('No clock records.'));
   const approvals=section('Sample ledger approvals');
   for(const e of state.ledger.entries.filter(e=>e.status==='draft')){
    const item=listItem((e.kind==='customer_charge'?'Sample charge':'Sample pay')+' #'+e.id+' · '+money(e.amount_cents));
    item.append(button('Approve sample',async()=>{
     const reason=prompt('Approve this estimate as sample only. Enter a reason:');
     if(reason?.trim())await staffCall('sample_entry_approve',{entry_id:Number(e.id),expected_cents:Number(e.amount_cents),reason:reason.trim()});
    },true));approvals.append(item);
   }
   if(!state.ledger.entries.some(e=>e.status==='draft'))approvals.append(note('No sample drafts awaiting approval.'));
   grid.replaceChildren(summary,sessions,payroll,approvals);
  }else{
   summary.append(note('Financial reporting is unavailable. No amounts were calculated or posted.'));
   grid.replaceChildren(summary);
  }
 }
 if(adminTab==='Overview'&&Array.isArray(state.operation_alerts)&&state.operation_alerts.length){
  const alerts=section('Availability alerts');
  const labels={no_clocked_in_tutor:'No tutor clocked in during service hours',no_live_offer:'Request waiting without a tutor',wait_expired:'Request wait expired'};
  for(const a of state.operation_alerts){
   const card=listItem(labels[a.reason]||'Availability issue');
   if(a.subject)card.append(note([a.subject,a.language,a.grade].filter(Boolean).join(' · ')));
   const delivery={pending:'Email pending',sending:'Email pending',sent:'Accepted by email sender',review:'Email needs review'};
   card.append(note(time(a.created_at)+(a.resolved_at?' · Closed':' · Open')),note(delivery[a.delivery_state]||'Email status unavailable'));alerts.append(card);
  }
  grid.append(alerts);
 }
 if(adminTab==='Tutors & Shifts')grid.replaceChildren(calendar,shifts,profiles);
 portal.replaceChildren(tabs,grid);
}
async function refresh(backgroundRevision=null){
 const tab=adminTab;
 const state=await staffCall(page==='admin'?'admin_state':'tutor_state');
 if(page==='admin'&&tab==='Tutor accounts')state.invites=await staffCall('list_tutor_invites');
 if(page==='admin'&&tab==='Guest trial'){try{state.guest=await staffCall('guest_consent_list');}catch{/* No changes if unavailable. */}}
 if(page==='admin'&&tab==='Finances'){
  try{state.finance=await staffCall('finance_report');state.ledger=await staffCall('sample_ledger_report');state.stripe=await staffCall('stripe_test_report');}
  catch{/* Keep financial actions disabled if reporting is unavailable. */}
 }
 if(page==='tutor'&&state.session){try{state.classroom_status=await staffCall('tutor_classroom_scope',{request_id:state.session.request_id,...(state.session.intake_kind==='guest'?{guest:true}:{})});}catch{/* Keep safe default. */}}
 if(backgroundRevision!==null&&(working||revision!==backgroundRevision||portal.hidden||tab!==adminTab))return;
 if(page==='admin')adminView(state);else tutorView(state);
}
async function enter(){
 const {data}=await client.auth.getSession();if(!data.session)return;
 const identity=await staffCall('me');if(identity.role!==(page==='admin'?'admin':'tutor'))throw new Error('This account does not have access to this portal.');
 await refresh();const welcome=byId('staff-welcome');welcome.textContent=identity.name?'Welcome, '+identity.name:'';welcome.hidden=!identity.name;byId('login').hidden=true;byId('logout').hidden=false;portal.hidden=false;byId('staff-password').value='';
}
const loginForm=byId('login');
function setLoginPending(pending){
 const submit=byId('staff-sign-in');
 submit.disabled=pending;
 submit.setAttribute('aria-busy',String(pending));
 byId('staff-login-dots').hidden=!pending;
 byId('staff-login-status').textContent=pending?'Signing in…':'';
}
byId('staff-password').addEventListener('keydown',event=>{
 if(event.key!=='Enter'||event.isComposing||event.repeat)return;
 event.preventDefault();unlockSound();loginForm.requestSubmit();
});
loginForm.addEventListener('submit',async event=>{
 event.preventDefault();if(!client||working)return;unlockSound();working=true;setLoginPending(true);say('');
 try{const {error}=await client.auth.signInWithPassword({email:byId('staff-email').value,password:byId('staff-password').value});
 if(error)throw new Error(error.code==='invalid_credentials'||(!error.code&&error.status===400)?'Incorrect email or password.':'Could not sign in. Please try again.');await enter();
 }catch(error){say(error.message,true);}finally{setLoginPending(false);working=false;}
});
byId('logout').addEventListener('click',async()=>{
 if(working)return;if(page==='tutor'&&(current?.session||current?.clock_hold)){say('Finish your session and wait for classroom closure before signing out.',true);return;}working=true;revision++;portal.inert=true;clearError();
 const finish=beginPending(byId('logout'),byId('action-status'),'Signing out…');
 try{if(page==='tutor'&&current?.clock)await staffCall('clock_out');}catch(e){say(e.message,true);finish();portal.inert=false;working=false;return;}
 try{const {error}=await client.auth.signOut({scope:'local'})||{};if(error)throw error;current=null;say('');byId('staff-welcome').hidden=true;byId('staff-welcome').textContent='';portal.replaceChildren();portal.hidden=true;byId('login').hidden=false;byId('logout').hidden=true;lastIncoming=new Set();offerCountdowns=[];lastHeartbeatAt=0;scheduleWeek=null;}catch{say('Could not sign out. Please retry.',true);}finally{finish();portal.inert=false;working=false;}
});
if(configured){
 client=createClient(config.supabaseUrl,config.publishableKey,{auth:{storage:sessionStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
 enter().catch(e=>say(e.message,true));
 setInterval(async()=>{if(portal.hidden||working||polling||(page==='admin'&&adminTab!=='Overview'))return;
 polling=true;const started=revision;
 try{if(page==='tutor'&&current?.clock&&Date.now()-lastHeartbeatAt>=15000){await staffCall('heartbeat');lastHeartbeatAt=Date.now();}if(!working&&revision===started)await refresh(started);}catch(e){if(!working&&revision===started&&!portal.hidden){say(e.message,true,true);portal.querySelectorAll('button').forEach(b=>b.disabled=true);}}finally{polling=false;}
 },page==='tutor'?5000:15000);
 if(page==='tutor')setInterval(()=>offerCountdowns.forEach(tick=>tick()),1000);
}else{say('Development backend is not connected yet.',true);byId('staff-sign-in').disabled=true;}
