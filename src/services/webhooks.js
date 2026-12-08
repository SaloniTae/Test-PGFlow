'use strict';
const axios=require('axios'); const crypto=require('crypto');
const cfg=require('../config'); const {encrypt,decrypt,hmac,newId}=require('../lib/crypto'); const {validateWebhookUrl}=require('../lib/ssrf');
function payloadFor(eventType,order){ return {event:eventType,event_id:null,order_id:order.order_id,merchant_reference:order.merchant_reference,amount_paise:Number(order.amount_paise),currency:order.currency,status:order.status}; }
const DEFAULT_EVENTS=['payment.success','payment.failed','payment.expired','payment.amount_mismatch'];
async function emit(store,order,eventType,extra={}){
  const merchant=await store.getMerchantById(order.merchant_id); if(!merchant) return null;
  const subscribed=(Array.isArray(merchant.webhook_events)&&merchant.webhook_events.length)?merchant.webhook_events:DEFAULT_EVENTS; if(!subscribed.includes(eventType)) return null;
  const eventId='EVT_'+crypto.randomBytes(10).toString('hex').toUpperCase();
  const payload={...payloadFor(eventType,order),...extra,event_id:eventId};
  const ev=await store.createWebhookEvent({event_id:eventId,merchant_id:order.merchant_id,order_id:order.order_id,event_type:eventType,payload});
  if(!ev) return null; // duplicate prevented
  if(merchant.webhook_url){ await store.createDelivery({event_id:ev.id,merchant_id:order.merchant_id,url:merchant.webhook_url}); }
  return ev;
}
async function deliverOne(store,delivery){
  const ev=await store.getWebhookEvent(delivery.event_id); if(!ev) return delivery;
  const merchant=await store.getMerchantById(delivery.merchant_id);
  const body=JSON.stringify(ev.payload); const secret=merchant&&merchant.webhook_secret_enc?decrypt(merchant.webhook_secret_enc):'';
  const attempts=(delivery.attempts||0)+1; let status='failed',respStatus=null,err=null;
  try{ const v=await validateWebhookUrl(delivery.url); if(!v.ok) throw new Error('blocked_url:'+v.error);
    const r=await axios.post(delivery.url,body,{timeout:8000,headers:{'Content-Type':'application/json','X-OOR-Signature':hmac(secret,body),'X-OOR-Event-Id':ev.event_id},validateStatus:()=>true});
    respStatus=r.status; if(r.status>=200&&r.status<300) status='delivered'; else err='http_'+r.status;
  }catch(e){ err=e.message; }
  const delays=[1,5,30,120,360].map(m=>m*cfg.webhookRetryBaseMs); // base unit scaled by env (tests use tiny base)
  const next=status==='delivered'||attempts>=6?null:new Date(Date.now()+(delays[attempts-1]||delays[delays.length-1])).toISOString();
  return store.updateDelivery(delivery.id,{status,attempts,response_status:respStatus,last_error:err,next_attempt_at:next});
}
async function processDue(store){ const all=await store.listDeliveries({}); const due=all.filter(d=>(d.status==='pending'||d.status==='failed')&&(!d.next_attempt_at||new Date(d.next_attempt_at)<=new Date())&&d.attempts<6); const out=[]; for(const d of due) out.push(await deliverOne(store,d)); return out; }
async function manualRetry(store,deliveryId){ const d=await store.getDelivery(deliveryId); if(!d) return null; await store.updateDelivery(d.id,{next_attempt_at:null,status:'pending'}); return deliverOne(store,{...d,next_attempt_at:null}); }
async function testWebhook(store,merchant){ if(!merchant.webhook_url) return {ok:false,error:'no_webhook_url'}; const fake={order_id:'OORTEST000000000',merchant_id:merchant.id,merchant_reference:'test',amount_paise:100,currency:'INR',status:'SUCCESS'}; const ev=await store.createWebhookEvent({event_id:'EVT_'+crypto.randomBytes(10).toString('hex').toUpperCase(),merchant_id:merchant.id,order_id:fake.order_id+'_'+Date.now(),event_type:'payment.success',payload:{event:'payment.success',event_id:null,order_id:fake.order_id,merchant_reference:'test',amount_paise:100,currency:'INR',status:'SUCCESS'}}); if(ev){ ev.payload.event_id=ev.event_id; const d=await store.createDelivery({event_id:ev.id,merchant_id:merchant.id,url:merchant.webhook_url}); const done=await deliverOne(store,d); return {ok:done.status==='delivered',delivery:done}; } return {ok:false}; }
function startWorker(store,intervalMs=15000){ const t=setInterval(()=>{ processDue(store).catch(e=>console.error('[webhook]',e.message)); },intervalMs); t.unref&&t.unref(); return t; }
module.exports={emit,deliverOne,processDue,manualRetry,testWebhook,startWorker,DEFAULT_EVENTS};
