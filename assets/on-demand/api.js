import {config} from './config.js';
export const configured = config.enabled && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(config.supabaseUrl)
  && config.publishableKey.startsWith('sb_publishable_');
export const pilotSite = ['localhost','127.0.0.1','www.thabik.com'].includes(globalThis.location?.hostname);
const codeKey='thabik-hosted-pilot-code-v1';
let accessCode='';
try{accessCode=sessionStorage.getItem(codeKey)||'';}catch{}
export function setPilotCode(code){accessCode=code;try{if(code)sessionStorage.setItem(codeKey,code);else sessionStorage.removeItem(codeKey);}catch{}}
export const hasPilotCode=()=>!!accessCode;
const explanations = {
  invalid_profile:'Enter valid, distinct languages and subjects (at least one of each).',
  invalid_tutor:'Choose a valid tutor account.',
  tutor_on_duty:'Ask the tutor to finish their session and clock out before disabling access.',
  invite_exists:'That email already has an account or invitation. Review the existing record.',
  invite_rate_limit:'Invitation limit reached. Try again in an hour.',
  invalid_invitation:'Enter a valid tutor name and email.',
  invite_review:'Invitation could not be confirmed. Check Invitations and Supabase Auth before trying again.',
  password_required:'Set a password before completing setup.',
  pilot_access_required:'Enter a valid private pilot access code.',
  attendance_not_ready:'Confirm classroom closure before recording attendance.',
  attendance_unverified:'Lessonspace attendance could not be verified. Nothing was saved.',
  attendance_evidence_changed:'Provider evidence changed after recording. Leave this record on hold.',
  attendance_scope_changed:'Assignment data changed. Refresh and retry.',
  attendance_pending:'At least one overlapping assignment needs verified attendance or manual investigation.',
  attendance_outside_clock:'Verified activity falls outside this clock. Keep the clock on hold.',
  clock_not_ready:'Clock is open, flagged, outside its shift, or otherwise not ready.',
  clock_overlap:'This tutor has overlapping clock records. Keep them on hold.',
  invalid_period:'Choose a valid date range of up to 31 days.',
  period_too_large:'Too many records. Choose a shorter date range; nothing was downloaded.',
  ledger_conflict:'Ledger evidence or amount changed. Refresh and investigate.',
  reason_required:'Enter a review or approval reason.',
  guest_consent_required:'Verify parent consent with Management at (317) 480-1101 before requesting a tutor.',
  guest_contact_in_use:'Finish the request and confirm the classroom is closed before removing its contact.',
  guest_not_ready:'Guest mode is not available until the consent and classroom checks are complete.',
  stripe_setup_required:'Save and confirm a Stripe test card before requesting a tutor.',
  stripe_review:'Stripe test activity needs review. Do not repeat the payment; Management can inspect the Stripe test dashboard.',
  disabled:'This action is not available in this pilot.',
  closed:'Requests are closed right now.', no_matching_tutor:'No matching tutor is on duty.',
  consent_required:'Please acknowledge parental authorization for the sample request.',
  unauthorized:'Please sign in again.', forbidden:'Staff access is required.',
  conflict:'That record changed. Refresh and try again.',
  request_unavailable:'That request is no longer waiting.', tutor_unavailable:'Clock in for your current shift first.',
  no_current_shift:'No approved shift is active right now.',
  rate_limited:'Too many sample requests. Try again in ten minutes.',
  too_many_open_requests:'Cancel an existing sample request first.',
  shift_has_work_records:'This shift has work records or has ended and cannot be edited or removed.',
  shift_clocked_in:'Clock out before cancelling the shift.',
  shift_overlap:'This tutor already has a shift at that time.',
  release_assignment_first:'Finish your current assignment before clocking out.',
  not_found:'Request not found or access has expired.',
};
export async function call(action,data={},token) {
  if (!configured) throw new Error('Development backend is not connected yet.');
  const response = await fetch(`${config.supabaseUrl}/functions/v1/on-demand`, {
    method:'POST', headers:{'Content-Type':'application/json','apikey':config.publishableKey,
      ...(token ? {'Authorization':`Bearer ${token}`} : accessCode ? {'X-OD-Pilot-Code': accessCode} : {})},
    body:JSON.stringify({action,data}), cache:'no-store', signal:AbortSignal.timeout(15000)
  });
  const result = await response.json();
  if (!response.ok) {const error=new Error(explanations[result.error] || 'Could not complete that action. Refresh and try again.');error.code=result.error;throw error;}
  return result;
}
export const time = value => new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Indianapolis',dateStyle:'medium',timeStyle:'short'
}).format(new Date(value));
export function node(tag,text,className) {
  const element=document.createElement(tag);if(text!==undefined) element.textContent=text;
  if(className) element.className=className;return element;
}
