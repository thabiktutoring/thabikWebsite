import {showError,clearError,installValidationFeedback} from './error-banner.js?v=screen-errors-1';
import {beginPending} from './pending.js?v=action-feedback-1';
import {openRoom} from './open-room.js?v=fast-finish-1';

import {call,configured,time,setPilotCode,hasPilotCode} from './api.js?v=fast-finish-1';
const byId=id=>document.getElementById(id);
const key='thabik-development-request-v1';
let current=null, info=null, busy=false, locked=false, loading=false, polling=false, revision=0;
const form=byId('request-form'), fields=byId('request-fields');
function message(text){byId('message').textContent=text;}
installValidationFeedback();
const accessForm=byId('pilot-access'), accessInput=byId('pilot-code');
// A pilot code is not a user account password. Mask it as a text field in
// browsers that support text-security; keep native password masking elsewhere.
if(globalThis.CSS?.supports('-webkit-text-security','disc')){accessInput.type='text';accessInput.classList.add('masked-code');}
function lock(text){
 locked=true;setPilotCode('');accessForm.hidden=false;form.hidden=true;byId('request-status').hidden=true;
 fields.disabled=true;message(text);
}
function failure(error,background=false){if(error.code==='pilot_access_required')lock(error.message);else message(error.message);showError(error.message,background);}
accessForm.addEventListener('submit',async event=>{
 event.preventDefault();if(loading||busy)return;
 const code=accessInput.value.trim();
 if(!/^[a-f0-9]{64}$/.test(code)){message('Enter the complete private pilot access code.');showError('Enter the complete private pilot access code.');return;}
 clearError();revision++;setPilotCode(code);accessInput.value='';locked=false;
 const finish=beginPending(byId('pilot-enter'),byId('action-status'),'Checking pilot access…');
 try{await load();}finally{finish();}
});
function save(){try{if(current)sessionStorage.setItem(key,JSON.stringify(current));else sessionStorage.removeItem(key);}catch{message('Keep this tab open to retain access to your sample request.');}}
function options(id,values){const select=byId(id);const previous=select.value;select.replaceChildren();for(const value of values){const o=document.createElement('option');o.value=value;o.textContent=value;select.append(o);}if(values.includes(previous))select.value=previous;}
function show(record,joinReady=false){
 const active=['waiting','connecting'].includes(record.state);
 form.hidden=true;byId('request-status').hidden=false;
 const heading={waiting:'Waiting for a tutor',connecting:'Your tutor accepted',cancelled:'Request closed',expired:'Request expired',completed:'Session completed'}[record.state]||'Request status';
 byId('status-title').textContent=heading;
 byId('join').disabled=record.state!=='connecting'||!joinReady;byId('join').textContent='Join classroom';byId('join').hidden=record.state!=='connecting';byId('cancel').hidden=!active;byId('restart').hidden=active;byId('cancel').textContent=record.state==='connecting'?'Close request':'Cancel request';
 byId('expiry').textContent=active?`Access expires ${time(record.assignment_expires_at||record.expires_at)}`:'';
}
async function status(){
 if(!current?.request_id||busy||locked||polling)return;
 polling=true;const checking=current;
 try{
  const record=await call('status',checking);
  let ready=false;
  if(record.state==='connecting'){
   try{ready=(await call('student_classroom_scope',checking)).join_enabled===true;}
   catch(e){if(e.code==='pilot_access_required')throw e;/* Fail closed. */}
  }
  if(current!==checking||busy||locked)return;
  current.request_id=record.id;save();show(record,ready);message('');
 }catch(error){if(current===checking&&!busy){byId('join').disabled=true;failure(error,true);}}
 finally{polling=false;}
}
async function load(background=false){
 if(locked||loading)return;
 if(!configured){message('Development backend is not connected yet.');showError('Development backend is not connected yet.',background);return;}
 loading=true;const started=revision;
 try{
 const next=await call('info');if(background&&(busy||revision!==started))return;info=next;accessForm.hidden=true;if(!current?.request_id)form.hidden=false;
 options('language',info.languages);options('subject',info.subjects);
 fields.disabled=!info.accepting;
 message('');
 if(!info.accepting)message(info.open?'No tutor is available right now.':'Requests are closed right now.');
 if(current?.request_id)await status();
 }catch(error){if(!background||(!busy&&revision===started)){fields.disabled=true;failure(error,background);}}finally{loading=false;}
}
try{const stored=JSON.parse(sessionStorage.getItem(key)||'null');if(stored&&typeof stored.request_id==='string'&&typeof stored.credential==='string')current=stored;}catch{}
form.addEventListener('submit',async event=>{
 event.preventDefault();if(locked||busy||fields.disabled||!form.reportValidity())return;
 clearError();busy=true;revision++;const finish=beginPending(byId('request-submit'),byId('action-status'),'Sending request…');fields.disabled=true;
 // Save the credential BEFORE sending, so a lost response can be retried safely.
 current=current||{credential:crypto.randomUUID()+crypto.randomUUID()};save();
 try{
 const record=await call('request',{
 // Keep the fixed sample identity; no real family details are collected.
 parent_name:'Sample Parent',parent_email:'parent@example.com',parent_phone:'317-555-0100',
 description:'Sample assignment: understanding equivalent fractions.',
 grade:byId('grade').value,subject:byId('subject').value,language:byId('language').value,
 consent:byId('consent').checked,consent_version:info.consent_version,credential:current.credential});
 current.request_id=record.id;save();show(record);message('');
 }catch(error){failure(error);}finally{finish();busy=false;fields.disabled=locked||!info?.accepting;}
});
byId('cancel').addEventListener('click',async()=>{if(busy||locked||!current)return;clearError();busy=true;revision++;const finish=beginPending(byId('cancel'),byId('action-status'),'Closing request…');try{const record=await call('cancel',current);current={...current};save();show(record);message('');}catch(e){failure(e);}finally{finish();busy=false;}});
byId('restart').addEventListener('click',async()=>{if(busy||loading||locked)return;clearError();busy=true;revision++;const finish=beginPending(byId('restart'),byId('action-status'),'Preparing new request…');try{current=null;save();form.reset();fields.disabled=true;await load();if(!locked){form.hidden=false;byId('request-status').hidden=true;}}finally{finish();busy=false;}});
// A response may have been lost after creation. Replaying intake with the saved
// credential recovers the same record; status polling starts once its ID is known.
if(current&&!current.request_id){message('A submission was interrupted. Submit the sample again to recover it.');}
if(location.hostname==='www.thabik.com'&&!hasPilotCode())lock('This is a private sample test. No real data or payments.');else{message('Checking availability…');load();}
setInterval(()=>{if(locked)return;if(current?.request_id)status();else if(!busy)load(true);},5000);

byId('join').onclick=async()=>{
 if(busy||locked||!current||byId('join').disabled)return;
 clearError();busy=true;revision++;const finish=beginPending(byId('join'),byId('action-status'),'Opening classroom…');
 try{await openRoom(()=>call('student_join',{...current}));}
 catch(e){failure(e);}finally{finish();byId('join').disabled=true;busy=false;status();}
};
