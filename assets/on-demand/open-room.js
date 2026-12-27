export async function openRoom(issue){
 const tab=window.open('about:blank','_blank');
 if(!tab)throw new Error('Allow pop-ups and try again.');
 try{
  tab.opener=null;
  tab.document.title='Thabik';
  tab.document.body.textContent='Opening sample classroom…';
  const {join_url}=await issue();
  const url=new URL(join_url);
  if(url.origin!=='https://go.room.sh'||url.username||url.password||tab.closed)throw Error();
  tab.location.replace(url.href);
 }catch(error){
  tab.close();
  if(error?.code==='pilot_access_required')throw error;
  throw new Error('Classroom unavailable. Check the assignment and tutor connection.');
 }
}
