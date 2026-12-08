'use strict';
const crypto=require('crypto');
const cfg=require('../config');
const b64=(o)=>Buffer.from(JSON.stringify(o)).toString('base64url');
function signToken(payload,ttlSec=12*3600){ const now=Math.floor(Date.now()/1000); const body={...payload,iat:now,exp:now+ttlSec}; const h=b64({alg:'HS256',typ:'JWT'}); const p=b64(body); const sig=crypto.createHmac('sha256',cfg.sessionSecret).update(`${h}.${p}`).digest('base64url'); return `${h}.${p}.${sig}`; }
function verifyToken(token){ try{ const [h,p,s]=String(token||'').split('.'); if(!h||!p||!s) return null; const exp=crypto.createHmac('sha256',cfg.sessionSecret).update(`${h}.${p}`).digest('base64url'); const a=Buffer.from(exp),b=Buffer.from(s); if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return null; const body=JSON.parse(Buffer.from(p,'base64url').toString()); if(body.exp<Math.floor(Date.now()/1000)) return null; return body; }catch{ return null; } }
function bearer(req){ const h=req.headers.authorization||''; return h.startsWith('Bearer ')?h.slice(7):(req.headers['x-session-token']||null); }
function requireRole(role){ return (req,res,next)=>{ const t=verifyToken(bearer(req)); if(!t) return res.status(401).json({error:'unauthorized'}); if(role && t.role!==role) return res.status(403).json({error:'forbidden'}); req.user=t; next(); }; }
// Merchant API HMAC: HMAC-SHA256(secret, timestamp+"."+nonce+"."+METHOD+"."+path+"."+sha256hex(rawBody))
function apiSignature(secret,{timestamp,nonce,method,path,rawBody}){ const bodyHash=require('./crypto').sha256(rawBody||''); return crypto.createHmac('sha256',secret).update(`${timestamp}.${nonce}.${method.toUpperCase()}.${path}.${bodyHash}`).digest('hex'); }
module.exports={signToken,verifyToken,requireRole,bearer,apiSignature};
