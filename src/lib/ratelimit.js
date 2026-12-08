'use strict';
// Rate limiting + nonce store: Redis (Upstash REST) when configured, else in-memory. Dev/test adapter.
let redis=null;
try{ const cfg=require('../config'); if(cfg.upstashUrl&&cfg.upstashToken){ const {Redis}=require('@upstash/redis'); redis=new Redis({url:cfg.upstashUrl,token:cfg.upstashToken}); } }catch{}
const buckets=new Map(); const nonces=new Map();
async function hit(key,limit,windowMs){ const now=Date.now();
  if(redis){ try{ const k=`rl:${key}:${Math.floor(now/windowMs)}`; const n=await redis.incr(k); if(n===1) await redis.expire(k,Math.ceil(windowMs/1000)); return n<=limit; }catch{} }
  const w=Math.floor(now/windowMs); const e=buckets.get(key); if(!e||e.w!==w){ buckets.set(key,{w,count:1}); return true; } e.count++; return e.count<=limit;
}
function rateLimit({key,limit=60,windowMs=60000}){ return async(req,res,next)=>{ const k=typeof key==='function'?key(req):(key||req.ip); if(await hit(k,limit,windowMs)) return next(); return res.status(429).json({error:'rate_limited'}); }; }
async function useNonce(scope,nonce,ttlSec=600){ const k=`${scope}:${nonce}`; const now=Date.now();
  if(redis){ try{ const ok=await redis.set(`nonce:${k}`,1,{nx:true,ex:ttlSec}); return ok==='OK'||ok===true; }catch{} }
  for(const [kk,exp] of nonces) if(exp<now) nonces.delete(kk);
  if(nonces.has(k)) return false; nonces.set(k,now+ttlSec*1000); return true;
}
module.exports={rateLimit,hit,useNonce,_redis:()=>redis};
