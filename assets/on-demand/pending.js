// Start synchronously, before awaiting any network work. Keep the label stable
// and expose busy state to assistive technology. Restore only the original control.
export function beginPending(button,status,label){
 const previous=button.disabled;
 button.disabled=true;
 button.setAttribute('aria-busy','true');
 status.textContent=label;
 return ()=>{
  button.setAttribute('aria-busy','false');
  button.disabled=previous;
  status.textContent='';
 };
}
