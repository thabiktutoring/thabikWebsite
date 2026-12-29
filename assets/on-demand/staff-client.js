import {openRoom} from './open-room.js';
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
 current=state;const grid=node('div',undefined,'portal-grid');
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
 const sound=button(audio?.state==='running'?'Sound enabled':'Enable request sound',async()=>{audio=audio||new AudioContext();await audio.resume();},true);
 const controls=actions(sound);if(state.clock&&!state.session)controls.append(button('Clock out',()=>staffCall('clock_out'),true));work.append(controls);
 grid.append(work);
 const incoming=section('Incoming requests');incoming.setAttribute('aria-live','polite');
 const next=new Set(state.incoming.map(r=>r.id));
 if(state.incoming.some(r=>!lastIncoming.has(r.id))&&audio?.state==='running'){
  const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.connect(gain);gain.connect(audio.destination);gain.gain.value=.08;oscillator.frequency.value=660;oscillator.start();oscillator.stop(audio.currentTime+.25);
 }
 lastIncoming=next;
 if(!state.incoming.length)incoming.append(note('No waiting requests.'));
 for(const request of state.incoming){
  const card=listItem(`${request.grade} · ${request.subject} · ${request.language}`);
  card.append(actions(button('Accept',()=>staffCall('accept',{request_id:request.id})),button('Decline',()=>staffCall('decline',{request_id:request.id}),true)));incoming.append(card);
 }
 grid.append(incoming,shiftsPanel(state));
 portal.replaceChildren(grid);
}
let adminTab='Overview';
function adminView(state){
 current=state;const grid=node('div',undefined,'portal-grid');const settings=section('Pilot settings');const form=node('form');
 const enabled=node('input');enabled.type='checkbox';enabled.checked=state.settings.intake_enabled;const e=node('label',undefined,'check');e.append(enabled,document.createTextNode('Accept sample requests'));
 const override=node('input');override.type='checkbox';override.checked=state.settings.test_hours_override;const o=node('label',undefined,'check');o.append(override,document.createTextNode('Allow testing outside service hours'));
 form.append(e,o,node('button','Save settings','button'));
 // Preserve the existing rate snapshots; finance is not part of the pilot UI.
 form.addEventListener('submit',event=>{event.preventDefault();run(()=>staffCall('save_settings',{
  intake_enabled:enabled.checked,test_hours_override:override.checked,
  client_hourly_cents:state.settings.client_hourly_cents,billing_increment_minutes:state.settings.billing_increment_minutes
 }));});
 settings.append(note('Friday–Sunday · 5–8 PM · Indianapolis time'),form);grid.append(settings);
 const profiles=section('Tutor profiles');
 for(const tutor of state.tutors){const f=node('form');f.append(node('h3',tutor.name));const languages=input('Languages, separated by commas','text',tutor.languages.join(', '));const subjects=input('Subjects, separated by commas','text',tutor.subjects.join(', '));f.append(languages.box,subjects.box,node('button','Save profile','button secondary'));
 f.addEventListener('submit',e=>{e.preventDefault();run(()=>staffCall('save_tutor',{tutor_id:tutor.id,languages:languages.input.value.split(',').map(s=>s.trim()).filter(Boolean),subjects:subjects.input.value.split(',').map(s=>s.trim()).filter(Boolean)}));});profiles.append(f);}
 if(!state.tutors.length)profiles.append(note('Bootstrap a dummy tutor before scheduling.'));grid.append(profiles);
 const shifts=section('Shifts');const sf=node('form'),select=node('select');select.required=true;select.id='shift-tutor';const selectLabel=node('label','Tutor');selectLabel.htmlFor=select.id;
 for(const t of state.tutors.filter(t=>t.enabled)){const option=node('option',t.name);option.value=t.id;select.append(option);}
 const start=input('Start — Indianapolis local time','datetime-local','');const end=input('End — Indianapolis local time','datetime-local','');
 const submit=node('button','Add approved shift','button');const editing=node('input');editing.type='hidden';
 sf.append(selectLabel,select,start.box,end.box,editing,submit);
 sf.addEventListener('submit',e=>{e.preventDefault();run(()=>staffCall('save_shift',{shift_id:editing.value||null,tutor_id:select.value,starts_local:start.input.value,ends_local:end.input.value}));});shifts.append(sf);
 const toLocal=value=>{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indianapolis',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value));
 const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
 };
 for(const shift of upcomingShifts(state.shifts)){const item=listItem(`${state.tutors.find(t=>t.id===shift.tutor_id)?.name||'Tutor'} · ${time(shift.starts_at)} — ${time(shift.ends_at)} · ${shift.status}`);
 if(shift.status==='approved'){
 item.append((()=>{const b=node('button','Edit','button secondary');b.type='button';b.onclick=()=>{select.value=shift.tutor_id;start.input.value=toLocal(shift.starts_at);end.input.value=toLocal(shift.ends_at);editing.value=shift.id;submit.textContent='Save shift';start.input.focus();};return b;})());
 item.append(document.createTextNode(' '),button('Remove',()=>staffCall('cancel_shift',{shift_id:shift.id}),true));}shifts.append(item);}
 if(!upcomingShifts(state.shifts).length)shifts.append(note('No upcoming shifts.'));grid.append(shifts);
 const queue=section('Requests');
 for(const request of state.requests){
  const card=listItem(`${request.subject} · ${request.language} · ${request.state==='waiting'?'Waiting':'Assigned'}`);
  card.append(button('Cancel request',async()=>{if(confirm('Cancel this request?'))await staffCall('resolve_request',{request_id:request.id});},true));queue.append(card);
 }
 if(!state.requests.length)queue.append(note('No open requests.'));
 const available=section('Tutors on duty');
 for(const t of state.tutors.filter(t=>t.enabled))available.append(note(`${t.name} · ${t.eligible?'Ready for requests':'Not available'}`));
 if(!state.tutors.some(t=>t.eligible))available.append(note('No tutors currently available.'));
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
 for(const label of ['Overview','Tutors & Shifts','Settings']){
  const b=node('button',label,'button'+(label===adminTab?'':' secondary'));b.type='button';b.setAttribute('aria-pressed',String(label===adminTab));b.onclick=()=>{adminTab=label;run(async()=>{});};tabs.append(b);
 }
 const refreshButton=button('Refresh',async()=>{},true);tabs.append(refreshButton);
 if(adminTab==='Overview')grid.replaceChildren(queue,available,reconciliation);
 if(adminTab==='Settings')grid.replaceChildren(settings);
 if(adminTab==='Tutors & Shifts')grid.replaceChildren(shifts,profiles);
 portal.replaceChildren(tabs,grid);
}
async function refresh(){
 const state=await staffCall(page==='admin'?'admin_state':'tutor_state');
 if(page==='admin'){adminView(state);}else{
  if(state.session){try{state.classroom_status=await staffCall('tutor_classroom_scope',{request_id:state.session.request_id});}catch{/* Keep safe default. */}}
  tutorView(state);
 }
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
 if(working)return;working=true;
 try{if(page==='tutor'&&current?.session)await staffCall('release',{session_id:current.session.id});if(page==='tutor'&&current?.clock)await staffCall('clock_out');}catch{say('Signed out. The presence lease will expire automatically.');}
 await client.auth.signOut({scope:'local'});current=null;portal.replaceChildren();portal.hidden=true;byId('login').hidden=false;byId('logout').hidden=true;lastIncoming=new Set();working=false;
});
if(configured){
 client=createClient(config.supabaseUrl,config.publishableKey,{auth:{storage:sessionStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
 enter().catch(e=>say(e.message));
 setInterval(async()=>{if(portal.hidden||working||(page==='admin'&&adminTab!=='Overview'))return;
 working=true;
 try{if(page==='tutor'&&current?.clock)await staffCall('heartbeat');await refresh();say('');}catch(e){say(e.message);portal.querySelectorAll('button').forEach(b=>b.disabled=true);}finally{working=false;}
 },15000);
}else{say('Development backend is not connected yet.');byId('login').querySelector('button').disabled=true;}
