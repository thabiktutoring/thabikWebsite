import {config} from './config.js';
export const configured = config.enabled && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(config.supabaseUrl)
  && config.publishableKey.startsWith('sb_publishable_');
const explanations = {
  closed:'Requests are closed right now.', no_matching_tutor:'No matching tutor is on duty.',
  consent_required:'Please accept the current billing terms.',
  unauthorized:'Please sign in again.', forbidden:'Staff access is required.',
  conflict:'That record changed. Refresh and try again.',
  request_unavailable:'That request is no longer waiting.', tutor_unavailable:'Clock in for your current shift first.',
  no_current_shift:'No approved shift is active right now.',
  rate_limited:'Too many sample requests. Try again in ten minutes.',
  too_many_open_requests:'Cancel an existing sample request first.',
  shift_has_work_records:'This shift has work records and cannot be edited.',
  shift_clocked_in:'Clock out before cancelling the shift.',
  shift_overlap:'This tutor already has a shift at that time.',
  release_assignment_first:'Release your assignment before clocking out.',
  not_found:'Request not found or access has expired.',
};
export async function call(action,data={},token) {
  if (!configured) throw new Error('Development backend is not connected yet.');
  const response = await fetch(`${config.supabaseUrl}/functions/v1/on-demand`, {
    method:'POST', headers:{'Content-Type':'application/json','apikey':config.publishableKey,
      ...(token ? {'Authorization':`Bearer ${token}`} : {})},
    body:JSON.stringify({action,data}), cache:'no-store', signal:AbortSignal.timeout(15000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(explanations[result.error] || 'Could not complete that action. Refresh and try again.');
  return result;
}
export const time = value => new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Indianapolis',dateStyle:'medium',timeStyle:'short'
}).format(new Date(value));
export function node(tag,text,className) {
  const element=document.createElement(tag);if(text!==undefined) element.textContent=text;
  if(className) element.className=className;return element;
}
