// One viewport-level error notification, independent of portal rerenders.
// Explicit errors reopen; repeated background failures do not reopen a dismissed banner.
let banner, detail, lastBackgroundError='';
export function showError(text,background=false){
 const message=String(text||'Something went wrong. Please try again.');
 if(background&&message===lastBackgroundError)return;
 lastBackgroundError=message;
 if(!banner){
  banner=document.createElement('div');banner.id='screen-error';banner.className='screen-error';banner.hidden=true;
  const content=document.createElement('div');content.className='screen-error-content';
  const heading=document.createElement('strong');heading.textContent='Error';
  detail=document.createElement('div');detail.className='screen-error-detail';detail.setAttribute('role','alert');detail.setAttribute('aria-atomic','true');
  content.append(heading,detail);
  const dismiss=document.createElement('button');dismiss.type='button';dismiss.className='screen-error-dismiss';dismiss.textContent='×';dismiss.setAttribute('aria-label','Dismiss error');
  dismiss.addEventListener('click',()=>{banner.hidden=true;});
  banner.append(content,dismiss);document.body.append(banner);
 }
 banner.hidden=false;detail.textContent=message;
}
export function clearError(){
 lastBackgroundError='';
 if(banner){banner.hidden=true;detail.textContent='';}
}
// Keep native field validation and focus behavior, while making the reason visible.
export function installValidationFeedback(){
 let reported=false;
 document.addEventListener('invalid',event=>{
  if(reported)return;
  reported=true;queueMicrotask(()=>{reported=false;});
  const field=event.target;
  const label=field.labels?.[0]?.textContent?.trim();
  showError((label?label+': ':'')+(field.validationMessage||'Check the highlighted field.'));
 },true);
}
