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
async function run(fn,button){
 if(working)return;
 working=true;revision++;portal.inert=true;say('');
 const finish=beginPending(button,byId('action-status'),button.textContent+' — working…');
 try{await fn();await refresh();}catch(e){if(page==='admin'&&adminTab==='Tutor accounts')try{await refresh();}catch{}say(e.message,true);}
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
 current=state;offerCountdowns=[];const grid=node('div',undefined,'portal-grid');
 const work=section(state.session?'Current assignment':state.eligible?'Ready for requests':state.clock?'Clocked in':'Off duty');
 work.append(note(`${state.name} · ${state.languages.join(', ')}`));
 if(state.clock)work.append(note('Clocked in '+time(state.clock.clocked_in_at)));
 if(state.session){
  const a=state.session;work.append(node('h3',`${a.grade} · ${a.subject} · ${a.language}`),node('p',a.description));
  const join=button('Join classroom',()=>openRoom(()=>staffCall('tutor_join',{request_id:a.request_id})));join.disabled=!state.classroom_status?.join_enabled;
  const finish=button('Finish session',async()=>{
   if(confirm('Use End Session for All in Lessonspace, then finish this assignment. Continue?'))await staffCall('release',{session_id:a.id});
  },true);
  work.append(actions(join,finish),note('Room access expires '+time(a.expires_at)+'.'));
 } else if(state.clock&&!state.eligible){
  work.append(note(state.open?'Finishing classroom. Checking Lessonspace automatically; contact Management if it stays unavailable.':'Outside service hours.'));
 } else if(!state.clock){work.append(note('Clock in during an approved shift.'));}
 const sound=button(!soundWanted?'Enable request sound':audio?.state==='running'?'Mute request sound':'Enable request sound',toggleSound,true,false);
 sound.setAttribute('aria-label',!soundWanted?'Request sound muted. Enable request sound':audio?.state==='running'?'Request sound enabled. Mute request sound':'Request sound on by default. Click to allow browser audio');
 const controls=actions(sound);if(state.clock&&!state.session)controls.append(button('Clock out',async()=>{await staffCall('clock_out');say('Clocked out successfully.');},true));work.append(controls);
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
 settings.append(note('Friday–Sunday · 5–8 PM · Indianapolis time'),form);grid.append(settings);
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
 const startTime=input('Start time','time','17:00'),endTime=input('End time','time','20:00');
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
 const holds=(state.unresolved_classrooms||[]).filter(r=>r.reservation_state==='quarantined');
 const background=(state.unresolved_classrooms||[]).filter(r=>r.reservation_state==='pilot_ended');
 const active=(state.unresolved_classrooms||[]).filter(r=>!['quarantined','pilot_ended'].includes(r.reservation_state));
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
 for(const label of ['Overview','Tutors & Shifts','Tutor accounts','Settings']){
  const b=node('button',label,'button'+(label===adminTab?'':' secondary'));b.type='button';b.setAttribute('aria-pressed',String(label===adminTab));b.onclick=()=>run(async()=>{adminTab=label;},b);tabs.append(b);
 }
 const refreshButton=button('Refresh',async()=>{},true);tabs.append(refreshButton);
 if(adminTab==='Overview')grid.replaceChildren(queue,available,reconciliation);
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
 if(adminTab==='Tutors & Shifts')grid.replaceChildren(calendar,shifts,profiles);
 portal.replaceChildren(tabs,grid);
}
async function refresh(backgroundRevision=null){
 const tab=adminTab;
 const state=await staffCall(page==='admin'?'admin_state':'tutor_state');
 if(page==='admin'&&tab==='Tutor accounts')state.invites=await staffCall('list_tutor_invites');
 if(page==='tutor'&&state.session){try{state.classroom_status=await staffCall('tutor_classroom_scope',{request_id:state.session.request_id});}catch{/* Keep safe default. */}}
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
 if(working)return;working=true;revision++;portal.inert=true;clearError();
 const finish=beginPending(byId('logout'),byId('action-status'),'Signing out…');
 try{if(page==='tutor'&&current?.session)await staffCall('release',{session_id:current.session.id});if(page==='tutor'&&current?.clock)await staffCall('clock_out');}catch{say('Signed out. The presence lease will expire automatically.',true);}
 try{const {error}=await client.auth.signOut({scope:'local'})||{};if(error)throw error;current=null;byId('staff-welcome').hidden=true;byId('staff-welcome').textContent='';portal.replaceChildren();portal.hidden=true;byId('login').hidden=false;byId('logout').hidden=true;lastIncoming=new Set();offerCountdowns=[];lastHeartbeatAt=0;scheduleWeek=null;}catch{say('Could not sign out. Please retry.',true);}finally{finish();portal.inert=false;working=false;}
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
