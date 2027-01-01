import {showError,clearError,installValidationFeedback} from './error-banner.js?v=screen-errors-1';
import {beginPending} from './pending.js?v=action-feedback-1';
import {openRoom} from './open-room.js?v=fast-finish-1';

import {call,configured,time,setPilotCode,hasPilotCode} from './api.js?v=pilot-readiness-1';
const byId=id=>document.getElementById(id);
const key='thabik-development-request-v1';
let billingSignature=null, restoredDraft=false;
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
function save(){try{if(current)sessionStorage.setItem(key,JSON.stringify(current));else sessionStorage.removeItem(key);}catch{message('Keep this tab open to retain access to your request.');}}
function options(id,values){const select=byId(id);const previous=select.value;select.replaceChildren();for(const value of values){const o=document.createElement('option');o.value=value;o.textContent=value;select.append(o);}if(values.includes(previous))select.value=previous;}
function show(record,joinReady=false){
 const active=['waiting','connecting'].includes(record.state);
 form.hidden=true;byId('request-status').hidden=false;
 const heading=record.closing?'Finishing session':{waiting:'Waiting for a tutor',connecting:'Your tutor accepted',cancelled:'Request closed',expired:'No tutor connected in time',completed:'Session completed'}[record.state]||'Request status';
 byId('status-title').textContent=heading;
 byId('join').disabled=record.state!=='connecting'||!joinReady||record.closing===true;byId('join').textContent='Join classroom';byId('join').hidden=record.state!=='connecting'||record.closing===true;byId('cancel').hidden=!active||record.closing===true;byId('restart').hidden=active;byId('cancel').textContent=record.state==='connecting'?'Close request':'Cancel request';
 byId('expiry').textContent=record.closing?'Waiting for the classroom to finish safely.':record.state==='waiting'?`Waiting until ${time(record.expires_at)}. You may cancel at any time.`:record.state==='connecting'&&record.flexible?'Your tutor will finish the lesson when you are done.':record.state==='connecting'?`Access expires ${time(record.assignment_expires_at||record.expires_at)}`:record.state==='expired'?'Please call (317) 480-1101 for help.':'';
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
 const next=await call('info');if(background&&(busy||revision!==started))return;if(location.hostname==='www.thabik.com'&&!hasPilotCode()&&next.intake_kind!=='guest'){
   lock('This is a private sample test. No real data or payments.');return;
 }
 info=next;const guest=info.intake_kind==='guest';
 if(current&&!current.request_id&&((current.kind==='guest')!==guest)){current=null;save();}
 byId('guest-fields').hidden=!guest;byId('guest-fields').disabled=!guest;
 byId('sample-topic').hidden=guest;
 byId('preview-help').textContent=guest?'Free trial · No account or payment card required.':'Private pilot · sample information only. No real payments.';
 byId('pilot-banner').textContent=guest?'On Demand · Free trial':'Development · Dummy data only';
 document.title=guest?'On Demand | Thabik Tutoring':'On Demand preview | Thabik Tutoring';
 byId('footer-mode').textContent=guest?'Indianapolis, Indiana':'Development preview · Indianapolis, Indiana';
 accessForm.hidden=true;if(!current?.request_id)form.hidden=false;
 options('language',info.languages);options('subject',info.subjects);
 const testMode=info.billing_mode==='stripe_test';
 const signature=[info.billing_mode,info.client_hourly_cents,info.billing_increment_minutes,info.consent_version].join(':');
 if(billingSignature!==null&&billingSignature!==signature)byId('consent').checked=false;
 billingSignature=signature;
 byId('consent-copy').textContent=testMode
  ? 'I confirm parental authorization and agree to a simulated charge of $'+(info.client_hourly_cents/100).toFixed(2)+'/hour, rounded up to '+info.billing_increment_minutes+'-minute increments after verified tutoring. Use only a Stripe test card; no real charges.'
  : guest?'I am the parent or guardian, have received the guest free-trial privacy notice, and authorize this tutoring request. No charges will be made.':'I acknowledge parental authorization for this sample session. No charges will be made.';
 if(!restoredDraft&&current?.draft&&!current.request_id){
  for(const id of ['grade','subject','language'])if(typeof current.draft[id]==='string')byId(id).value=current.draft[id];
  restoredDraft=true;
 }
 byId('request-submit').textContent=testMode&&!current?.setupStarted?'Save test card / call for a tutor':'Call for a tutor';
 fields.disabled=!info.accepting;
 message('');
 if(!info.accepting)message(info.open?'Requests are temporarily paused. Call (317) 480-1101.':'Currently closed. Friday–Sunday, 5–9 PM Indianapolis time. Special opening Jan 4, 2027, 5–9 PM.');
 else if(info.available_now===false)message('Tutors are not immediately available. You may join the waiting queue.');
 if(info.accepting&&testMode&&current?.setupStarted&&!current?.request_id)message('Confirm consent and call for a tutor to verify your saved Stripe test card.');
 if(current?.request_id)await status();
 }catch(error){if(error.code==='pilot_access_required'&&current?.kind==='guest'&&current.request_id){await status();}else if(!background||(!busy&&revision===started)){fields.disabled=true;failure(error,background);}}finally{loading=false;}
}
try{const stored=JSON.parse(sessionStorage.getItem(key)||'null');if(stored&&(stored.request_id==null||typeof stored.request_id==='string')&&typeof stored.credential==='string')current=stored;}catch{}
form.addEventListener('submit',async event=>{
 event.preventDefault();if(locked||busy||fields.disabled||!form.reportValidity())return;
 clearError();busy=true;revision++;const finish=beginPending(byId('request-submit'),byId('action-status'),'Sending request…');fields.disabled=true;
 // Save the credential BEFORE sending, so a lost response can be retried safely.
 current=current||{credential:crypto.randomUUID()+crypto.randomUUID(),...(info.intake_kind==='guest'?{kind:'guest'}:{})};save();
 try{
 if(info.billing_mode==='stripe_test'){
  const setup=await call('stripe_setup_start',{credential:current.credential,consent:byId('consent').checked,consent_version:info.consent_version,
   hourly_cents:info.client_hourly_cents,increment_minutes:info.billing_increment_minutes});
  if(setup.checkout_url){
   const u=new URL(setup.checkout_url);
   if(u.origin!=='https://checkout.stripe.com'||!u.pathname.startsWith('/c/pay/cs_test_')||u.username||u.password)throw Error('Test checkout unavailable.');
   current.setupStarted=true;current.draft={grade:byId('grade').value,subject:byId('subject').value,language:byId('language').value};save();
   message('Opening secure Stripe test checkout…');location.assign(setup.checkout_url);return;
  }
  if(setup.ready!==true)throw Error('Test card setup is not confirmed.');
 }
 const record=await call('request',{
 // Keep the fixed sample identity; no real family details are collected.
 ...(info.intake_kind==='guest'?{parent_name:byId('parent-name').value.trim(),parent_phone:byId('parent-phone').value.trim(),consent_code:byId('consent-code').value.trim()}:
 {parent_name:'Sample Parent',parent_email:'parent@example.com',parent_phone:'317-555-0100',description:'Sample assignment: understanding equivalent fractions.'}),
 grade:byId('grade').value,subject:byId('subject').value,language:byId('language').value,
 consent:byId('consent').checked,consent_version:info.consent_version,credential:current.credential});
 current.request_id=record.id;if(info.intake_kind==='guest'){byId('parent-name').value='';byId('parent-phone').value='';byId('consent-code').value='';}delete current.draft;delete current.setupStarted;save();show(record);message('');
 }catch(error){failure(error);}finally{finish();busy=false;fields.disabled=locked||!info?.accepting;}
});
byId('cancel').addEventListener('click',async()=>{if(busy||locked||!current)return;clearError();busy=true;revision++;const finish=beginPending(byId('cancel'),byId('action-status'),'Closing request…');try{const record=await call('cancel',current);current={...current};save();show(record);message('');}catch(e){failure(e);}finally{finish();busy=false;}});
byId('restart').addEventListener('click',async()=>{if(busy||loading||locked)return;clearError();busy=true;revision++;const finish=beginPending(byId('restart'),byId('action-status'),'Preparing new request…');try{current=null;save();form.reset();fields.disabled=true;await load();if(!locked){form.hidden=false;byId('request-status').hidden=true;}}finally{finish();busy=false;}});
// A response may have been lost after creation. Replaying intake with the saved
// credential recovers the same record; status polling starts once its ID is known.
if(current&&!current.request_id){message('Submit the request again to recover it or confirm your saved test card.');}
message('Checking availability…');load();
setInterval(()=>{if(locked)return;if(current?.request_id)status();else if(!busy)load(true);},5000);

byId('join').onclick=async()=>{
 if(busy||locked||!current||byId('join').disabled)return;
 clearError();busy=true;revision++;const finish=beginPending(byId('join'),byId('action-status'),'Opening classroom…');
 try{await openRoom(()=>call('student_join',{...current}));}
 catch(e){failure(e);}finally{finish();byId('join').disabled=true;busy=false;status();}
};
