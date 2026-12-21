'use strict';
const base=String(process.env.KAGGLE_PROXY_URL||'').trim().replace(/\\/+$/,'');
const key=String(process.env.KAGGLE_PROXY_API_KEY||'').trim();
const model=String(process.env.KAGGLE_PROXY_MODEL||'').trim();
if(!base||!model){console.error('Set KAGGLE_PROXY_URL and KAGGLE_PROXY_MODEL.');process.exit(2);}
const root=base.replace(/\\/v1(?:\\/.*)?$/i,'');
const headers={Authorization:'Bearer '+key,'Content-Type':'application/json'};
(async()=>{
 const health=await fetch(root+'/health',{signal:AbortSignal.timeout(15000)});
 if(!health.ok) throw new Error('/health HTTP '+health.status);
 const mr=await fetch(root+'/v1/models',{headers,signal:AbortSignal.timeout(20000)});
 const mt=await mr.text(); if(!mr.ok) throw new Error('/v1/models HTTP '+mr.status+': '+mt.slice(0,300));
 const ids=(JSON.parse(mt).data||[]).map(x=>String(x.id||''));
 if(!ids.includes(model)) throw new Error('Configured model is not in /v1/models');
 const endpoint=/\\/v1\\/chat\\/completions$/i.test(base)?base:(/\\/v1$/i.test(base)?base+'/chat/completions':base+'/v1/chat/completions');
 const cr=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({model,messages:[{role:'user',content:'ענה בעברית בשתי מילים: החיבור תקין.'}],max_tokens:40,stream:false}),signal:AbortSignal.timeout(180000)});
 const ct=await cr.text(); if(!cr.ok) throw new Error('chat/completions HTTP '+cr.status+': '+ct.slice(0,500));
 const answer=JSON.parse(ct)?.choices?.[0]?.message?.content;
 if(!String(answer||'').trim()) throw new Error('Empty model response');
 console.log('Kaggle API verified; models:',ids.length,'; sample response:',String(answer).slice(0,200));
})().catch(e=>{console.error('Kaggle API verification failed:',e.message);process.exitCode=1;});
