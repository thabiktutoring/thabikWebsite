// Development estimates only. Never infer attendance from assignment timestamps.
export function summarizeClocks(clocks){
 const result={workedMs:0,review:0,open:0,groups:[]};const groups=new Map();
 for(const c of clocks){const key=c.tutor||'Unknown tutor';if(!groups.has(key))groups.set(key,{name:key,workedMs:0,review:0,open:0,count:0});const g=groups.get(key);g.count++;
 if(!c.clocked_out_at){g.open++;result.open++;continue;}
 const a=Date.parse(c.clocked_in_at),b=Date.parse(c.clocked_out_at);
 if(c.needs_review||!Number.isFinite(a)||!Number.isFinite(b)||b<a){g.review++;result.review++;continue;}
 g.workedMs+=b-a;result.workedMs+=b-a;
 }result.groups=[...groups.values()];return result;
}
export function estimateRange(ms){if(!Number.isSafeInteger(ms)||ms<0)throw Error('Invalid duration');return {low:Math.round(ms*500/3600000),high:Math.round(ms*2000/3600000)};}
