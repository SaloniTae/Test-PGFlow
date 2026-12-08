'use strict';
const crypto=require('crypto');
const cfg=require('../config');
function encrypt(plain){ if(plain==null) return null; const iv=crypto.randomBytes(12); const c=crypto.createCipheriv('aes-256-gcm',cfg.encryptionKey,iv); const enc=Buffer.concat([c.update(String(plain),'utf8'),c.final()]); return [iv.toString('base64'),c.getAuthTag().toString('base64'),enc.toString('base64')].join('.'); }
function decrypt(payload){ if(!payload) return null; const [iv,tag,data]=payload.split('.'); const d=crypto.createDecipheriv('aes-256-gcm',cfg.encryptionKey,Buffer.from(iv,'base64')); d.setAuthTag(Buffer.from(tag,'base64')); return Buffer.concat([d.update(Buffer.from(data,'base64')),d.final()]).toString('utf8'); }
function hashPassword(pw){ const salt=crypto.randomBytes(16); const h=crypto.scryptSync(String(pw),salt,64); return `scrypt:${salt.toString('base64')}:${h.toString('base64')}`; }
function verifyPassword(pw,stored){ try{ const [,s,h]=stored.split(':'); const exp=Buffer.from(h,'base64'); const got=crypto.scryptSync(String(pw),Buffer.from(s,'base64'),64); return crypto.timingSafeEqual(exp,got); }catch{ return false; } }
const sha256=(s)=>crypto.createHash('sha256').update(s).digest('hex');
const sha256buf=(s)=>crypto.createHash('sha256').update(s).digest();
function hmac(secret,data){ return crypto.createHmac('sha256',secret).update(data).digest('hex'); }
function hmacVerify(secret,data,sig){ try{ const a=Buffer.from(hmac(secret,data)); const b=Buffer.from(String(sig||'')); return a.length===b.length && crypto.timingSafeEqual(a,b); }catch{ return false; } }
function mask(v){ if(!v) return null; const s=String(v); if(s.length<=8) return '••••'+s.slice(-2); return s.slice(0,4)+'••••••'+s.slice(-4); }
const randomToken=(bytes=32)=>crypto.randomBytes(bytes).toString('base64url');
const newId=(p='')=>p+crypto.randomBytes(12).toString('hex').toUpperCase();
module.exports={encrypt,decrypt,hashPassword,verifyPassword,sha256,sha256buf,hmac,hmacVerify,mask,randomToken,newId};
