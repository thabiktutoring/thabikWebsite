import {classroomMessage} from './classroom-status.js';
import {createClient} from '@supabase/supabase-js';
import {call,configured,time,node} from './api.js';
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
 if(state.session){const s=section('Current assignment');const a=state.session;s.append(note(`${a.grade} · ${a.subject} · ${a.language}`),node('p',a.description),note('Accepted '+time(a.accepted_at)),note(classroomMessage(state.classroom_status?.classroom_state)));
 const join=button('Join Classroom (disabled)',async()=>{});join.disabled=true;s.append(join,document.createTextNode(' '),button('Release sample assignment',()=>staffCall('release',{session_id:a.id}),true));grid.append(s);}
 const history=section('Previous assignments');for(const h of state.history)history.append(note(`${time(h.accepted_at)} · ${h.subject} · ${h.state}`));if(!state.history.length)history.append(note('No previous assignments.'));grid.append(history);
 portal.replaceChildren(grid);
}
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
 const reconciliation=section('Classroom reconciliation');for(const r of state.unresolved_classrooms||[]){reconciliation.append(note(`${state.tutors.find(t=>t.id===r.tutor_id)?.name||'Tutor'} · ${r.assignment_state} · ${r.reservation_state} · ${time(r.created_at)}`));}if(!state.unresolved_classrooms?.length)reconciliation.append(note('No unresolved classrooms.'));grid.append(reconciliation);
 portal.replaceChildren(grid);
}
async function refresh(){
 const state=await staffCall(page==='admin'?'admin_state':'tutor_state');
 if(page==='admin')adminView(state);else {if(state.session){try{state.classroom_status=await staffCall('tutor_classroom_scope',{request_id:state.session.request_id});}catch{/* Keep safe default. */}}tutorView(state);}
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
