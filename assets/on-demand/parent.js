import {classroomMessage} from './classroom-status.js';
import {call,configured,time} from './api.js';
const byId=id=>document.getElementById(id);
const key='thabik-development-request-v1';
let current=null, info=null, busy=false;
const form=byId('request-form'), fields=byId('request-fields');
function message(text){byId('message').textContent=text;}
function save(){try{if(current)sessionStorage.setItem(key,JSON.stringify(current));else sessionStorage.removeItem(key);}catch{message('Keep this tab open to retain access to your sample request.');}}
function options(id,values){const select=byId(id);const previous=select.value;select.replaceChildren();for(const value of values){const o=document.createElement('option');o.value=value;o.textContent=value;select.append(o);}if(values.includes(previous))select.value=previous;}
function show(record){
 const active=['waiting','connecting'].includes(record.state);
 form.hidden=true;byId('request-status').hidden=false;
 const heading={waiting:'Waiting for a tutor',connecting:'Your tutor accepted',cancelled:'Request cancelled',expired:'Request expired',completed:'Session completed'}[record.state]||'Request status';
 byId('status-title').textContent=heading;
 byId('status-detail').textContent=record.state==='connecting'?'Classroom access is disabled during the pilot. No session charges are being recorded.':record.state==='waiting'?'You won’t be billed while waiting.':'You can start another sample request.';
 byId('join').hidden=record.state!=='connecting';byId('cancel').hidden=!active;byId('restart').hidden=active;
 byId('expiry').textContent=active?`Expires ${time(record.assignment_expires_at||record.expires_at)}`:'';
}
async function status(){if(!current||busy)return;try{const record=await call('status',current);current.request_id=record.id;save();show(record);message('');if(record.state==='connecting'){try{const scope=await call('student_classroom_scope',current);if(current?.request_id===record.id && byId('cancel').hidden===false)byId('status-detail').textContent=classroomMessage(scope.classroom_state);}catch{/* Keep safe default. */}}}catch(error){message(error.message);}}
async function load(){
 if(!configured){message('Development backend is not connected yet.');return;}
 try{
 info=await call('info');
 options('language',info.languages);options('subject',info.subjects);
 byId('rate').textContent=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(info.client_hourly_cents/100)+' / hour';
 byId('rounding').textContent=`Billed in ${info.billing_increment_minutes}-minute increments, rounded up.`;
 fields.disabled=!info.accepting;
 if(info.test_hours_override)message('Development test hours are enabled.');
 else if(!info.accepting)message(info.open?'No tutor is on duty right now.':'Requests are closed right now.');
 if(current)await status();
 }catch(error){fields.disabled=true;message(error.message);}
}
try{const stored=JSON.parse(sessionStorage.getItem(key)||'null');if(stored&&typeof stored.request_id==='string'&&typeof stored.credential==='string')current=stored;}catch{}
form.addEventListener('submit',async event=>{
 event.preventDefault();if(busy||fields.disabled||!form.reportValidity())return;
 busy=true;fields.disabled=true;
 // Save the credential BEFORE sending, so a lost response can be retried safely.
 current=current||{credential:crypto.randomUUID()+crypto.randomUUID()};save();
 try{
 const record=await call('request',{...Object.fromEntries(new FormData(form)),
 // Disabled fieldsets do not contribute FormData: use the fixed dummy values.
 parent_name:'Sample Parent',parent_email:'parent@example.com',parent_phone:'317-555-0100',
 description:'Sample assignment: understanding equivalent fractions.',
 grade:byId('grade').value,subject:byId('subject').value,language:byId('language').value,
 consent:byId('consent').checked,consent_version:info.consent_version,credential:current.credential});
 current.request_id=record.id;save();show(record);message('Sample request saved.');
 }catch(error){message(error.message);}finally{busy=false;fields.disabled=false;}
});
byId('cancel').addEventListener('click',async()=>{if(busy||!current)return;busy=true;try{show(await call('cancel',current));message('');}catch(e){message(e.message);}finally{busy=false;}});
byId('restart').addEventListener('click',async()=>{current=null;save();form.reset();form.hidden=false;byId('request-status').hidden=true;await load();});
// A response may have been lost after creation. Replaying intake with the saved
// credential recovers the same record; status polling starts once its ID is known.
if(current&&!current.request_id){message('A submission was interrupted. Submit the sample again to recover it.');}
load();setInterval(()=>{if(current)status();else if(!busy)load();},5000);
