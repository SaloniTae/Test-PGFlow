'use strict';
const express=require('express'); const cfg=require('../config');
const {decrypt,sha256}=require('../lib/crypto'); const {apiSignature}=require('../lib/auth'); const {useNonce,rateLimit}=require('../lib/ratelimit');
const ordersSvc=require('../services/orders'); const webhooksSvc=require('../services/webhooks'); const {validateWebhookUrl}=require('../lib/ssrf');
module.exports=function({store}){
  const r=express.Router();
  async function apiAuth(req,res,next){
    const started=Date.now(); const keyId=req.headers['x-oor-key-id']; const ts=req.headers['x-oor-timestamp']; const nonce=req.headers['x-oor-nonce']; const sig=req.headers['x-oor-signature'];
    const done=(status,msg)=>{ store.logApi({merchant_id:req.merchant?req.merchant.id:null,key_id:keyId||null,endpoint:req.originalUrl,method:req.method,status,latency_ms:Date.now()-started,ip:req.ip}).catch(()=>{}); return res.status(status).json({error:msg}); };
    if(!keyId||!ts||!nonce||!sig) return done(401,'missing_signature_headers');
    if(Math.abs(Date.now()/1000-Number(ts))>300){ await store.logAudit({actor_type:'api',action:'security.stale_timestamp',details:{key_id:keyId}}); return done(401,'stale_timestamp'); }
    const cred=await store.getCredentialByKeyId(keyId); if(!cred||cred.status!=='active') return done(401,'invalid_key');
    const merchant=await store.getMerchantById(cred.merchant_id); if(!merchant) return done(401,'invalid_merchant');
    const secret=decrypt(cred.secret_enc); const expected=apiSignature(secret,{timestamp:ts,nonce,method:req.method,path:req.originalUrl.split('?')[0],rawBody:req.rawBody||''});
    const a=Buffer.from(expected),b=Buffer.from(String(sig)); if(a.length!==b.length||!require('crypto').timingSafeEqual(a,b)){ await store.logAudit({actor_type:'api',merchant_id:merchant.id,action:'security.invalid_signature',details:{key_id:keyId}}); return done(401,'invalid_signature'); }
    if(!(await useNonce(cred.merchant_id,nonce))){ await store.logAudit({actor_type:'api',merchant_id:merchant.id,action:'security.replay_attempt',details:{key_id:keyId,nonce}}); return done(401,'replayed_nonce'); }
    req.merchant=merchant; req.cred=cred; req._apiStarted=started; next();
  }
  function logged(handler){ return async(req,res)=>{ try{ await handler(req,res); store.logApi({merchant_id:req.merchant.id,key_id:req.cred.key_id,endpoint:req.originalUrl,method:req.method,status:res.statusCode,latency_ms:Date.now()-(req._apiStarted||Date.now()),ip:req.ip}).catch(()=>{}); }catch(e){ res.status(e.status||500).json({error:e.message}); } }; }
  r.post('/orders',apiAuth,rateLimit({key:req=>'api:'+(req.merchant?req.merchant.id:req.ip),limit:300}),logged(async(req,res)=>{
    const idemKey=req.headers['idempotency-key']; const bodyHash=sha256(req.rawBody||'');
    if(idemKey){ const prev=await store.getIdempotency(req.merchant.id,idemKey); if(prev){ if(prev.request_hash!==bodyHash) return res.status(409).json({error:'idempotency_key_reused_with_different_body'}); return res.status(prev.status||200).json(prev.response); } }
    const {order,token}=await ordersSvc.createOrder(store,{merchant:req.merchant,...req.body});
    require('../services/qrcache').getQrPng(order.order_id,ordersSvc.upiString(order.config_snapshot,order)).catch(()=>{}); // warm the QR cache; the first fetch is then instant
    const response={status:'created',order_id:order.order_id,amount_paise:Number(order.amount_paise),currency:order.currency,payment_url:`${cfg.baseUrl}/checkout/${token}`,qr_image_url:`${cfg.baseUrl}/api/checkout/${token}/qr.png`};
    if(idemKey) await store.saveIdempotency(req.merchant.id,idemKey,{request_hash:bodyHash,response,status:201});
    res.status(201).json(response);
  }));
  r.get('/orders/:id',apiAuth,logged(async(req,res)=>{ const o=await store.getOrderById(req.params.id); if(!o||o.merchant_id!==req.merchant.id) return res.status(404).json({error:'order_not_found'}); res.json({order_id:o.order_id,status:o.status,amount_paise:Number(o.amount_paise),currency:o.currency,merchant_reference:o.merchant_reference,paytm_txn_id:o.paytm_txn_id,created_at:o.created_at,expires_at:o.expires_at}); }));
  r.post('/orders/:id/cancel',apiAuth,logged(async(req,res)=>{ const o=await store.getOrderById(req.params.id); if(!o||o.merchant_id!==req.merchant.id) return res.status(404).json({error:'order_not_found'}); const u=await ordersSvc.cancelOrder(store,o); res.json({order_id:u.order_id,status:u.status}); }));
  r.get('/webhooks/config',apiAuth,logged(async(req,res)=>{ const m=await store.getMerchantById(req.merchant.id); res.json({webhook_url:m.webhook_url,events:m.webhook_events,has_secret:!!m.webhook_secret_enc}); }));
  r.put('/webhooks/config',apiAuth,logged(async(req,res)=>{ const {webhook_url,events}=req.body||{}; const patch={}; if(webhook_url!==undefined){ if(webhook_url){ const v=await validateWebhookUrl(webhook_url); if(!v.ok) return res.status(400).json({error:v.error}); patch.webhook_url=webhook_url; } else patch.webhook_url=null; } if(Array.isArray(events)) patch.webhook_events=events; const m=await store.updateMerchant(req.merchant.id,patch); await store.logAudit({actor_type:'merchant',merchant_id:m.id,action:'webhook.config_updated',details:{}}); res.json({webhook_url:m.webhook_url,events:m.webhook_events,has_secret:!!m.webhook_secret_enc}); }));
  r.post('/webhooks/test',apiAuth,logged(async(req,res)=>{ const m=await store.getMerchantById(req.merchant.id); const out=await webhooksSvc.testWebhook(store,m); res.json(out); }));
  r.get('/health',apiAuth,logged(async(req,res)=>{ const c=await store.getActiveConfig(req.merchant.id); const m=await store.getMerchantById(req.merchant.id); res.json({ok:true,merchant_id:m.id,merchant_status:m.status,payment_config_active:!!c,webhook_configured:!!m.webhook_url}); }));
  return r;
};
