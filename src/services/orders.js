'use strict';
const crypto=require('crypto'); const cfg=require('../config');
const {genOorId}=require('../lib/oorid'); const {decrypt,sha256,randomToken}=require('../lib/crypto');
const paytmDefault=require('./paytm'); const webhooks=require('./webhooks');
function upiString(snapshot,order){ const rupees=(Number(order.amount_paise)/100).toFixed(2); return `upi://pay?pa=${snapshot.vpa}&am=${rupees}&pn=${encodeURIComponent(snapshot.display_name)}&tr=${order.order_id}&tn=${order.order_id}&cu=INR`; }
async function createOrder(store,{merchant,amount_paise,currency='INR',merchant_reference,description}){
  if(!merchant||!['approved','active'].includes(merchant.status)) { const e=new Error('merchant_not_approved'); e.status=403; throw e; }
  if(!Number.isInteger(amount_paise)||amount_paise<=0){ const e=new Error('amount_paise must be a positive integer'); e.status=400; throw e; }
  if(currency!=='INR'){ const e=new Error('only INR supported'); e.status=400; throw e; }
  const config=await store.getActiveConfig(merchant.id); if(!config){ const e=new Error('merchant_payment_config_not_active'); e.status=403; throw e; }
  const snapshot={config_id:config.id,mid:decrypt(config.paytm_mid_enc),vpa:decrypt(config.upi_vpa_enc),display_name:config.upi_display_name};
  const token=randomToken(32); const expires=new Date(Date.now()+cfg.orderTtlMinutes*60000).toISOString();
  for(let i=0;i<5;i++){ const order_id=genOorId(); try{ const order=await store.createOrder({order_id,merchant_id:merchant.id,merchant_reference:merchant_reference||null,description:description||null,amount_paise,currency,config_snapshot:snapshot,checkout_token_hash:sha256(token),expires_at:expires}); return {order,token}; }catch(e){ if(e.code!=='DUP') throw e; } }
  throw new Error('order_id_collision');
}
async function verifyOrder(store,orderId,deps={}){
  const paytm=deps.paytm||paytmDefault; const wh=deps.webhooks||webhooks;
  let order=await store.getOrderById(orderId); if(!order) return null;
  if(order.status==='SUCCESS') return order;
  if(order.status==='created'||order.status==='pending'){
    if(new Date(order.expires_at)<new Date()){ const u=await store.transitionOrder(orderId,['created','pending'],'expired'); if(u){ await wh.emit(store,u,'payment.expired'); } return u||await store.getOrderById(orderId); }
  } else return order;
  const snap=order.config_snapshot; let result;
  try{ result=await paytm.verifyTransaction({mid:snap.mid,orderId:order.order_id}); }
  catch(e){ await store.createAttempt({order_id:orderId,merchant_id:order.merchant_id,mid_used:snap.mid,provider_status:null,amount_paise:null,txn_id:null,latency_ms:null,outcome:'provider_error',raw:{error:e.message}}); return order; }
  const safeAmt=(typeof result.amountPaise==='number'&&Number.isFinite(result.amountPaise))?result.amountPaise:null;
  await store.createAttempt({order_id:orderId,merchant_id:order.merchant_id,mid_used:snap.mid,provider_status:result.status,amount_paise:safeAmt,txn_id:result.txnId,latency_ms:result.latencyMs,outcome:result.status,raw:result.raw});
  if(result.status==='TXN_SUCCESS'){
    // EXACT amount required (the original code used >= — changed per spec; see README).
    if(safeAmt!==Number(order.amount_paise)||(result.currency&&result.currency!=='INR')){
      const u=await store.transitionOrder(orderId,['created','pending'],'requires_review',{paytm_txn_id:result.txnId,verified_amount_paise:safeAmt}); await store.logAudit({actor_type:'system',merchant_id:order.merchant_id,action:'payment.amount_mismatch',details:{order_id:orderId,expected:order.amount_paise,got:safeAmt}}); if(u){ await wh.emit(store,u,'payment.amount_mismatch',{expected_amount_paise:Number(order.amount_paise),paid_amount_paise:safeAmt,reason:(safeAmt==null||safeAmt<Number(order.amount_paise))?'underpaid':'overpaid'}); } return u||order;
    }
    const updated=await store.transitionOrder(orderId,['created','pending'],'SUCCESS',{paytm_txn_id:result.txnId,verified_amount_paise:safeAmt,verified_at:new Date().toISOString()});
    if(updated){ try{ await store.createTransaction({order_id:orderId,merchant_id:order.merchant_id,amount_paise:Number(order.amount_paise),currency:'INR',paytm_txn_id:result.txnId}); }catch(e){ if(e.code!=='DUP') throw e; } await wh.emit(store,updated,'payment.success'); }
    return updated||await store.getOrderById(orderId);
  }
  if(result.status&&/FAIL/i.test(result.status)){
    // RESPCODE 334 = "Invalid Order Id": Paytm has no transaction for this order YET — the customer simply hasn't paid. That is pending, not a failure; marking it failed would brick the order before payment.
    if(result.respCode==='334'){ if(order.status==='created') await store.updateOrder(orderId,{status:'pending'}); return await store.getOrderById(orderId); }
    const u=await store.transitionOrder(orderId,['created','pending'],'failed',{paytm_txn_id:result.txnId}); if(u) await wh.emit(store,u,'payment.failed'); return u||order; }
  // Still pending at provider: normalise status to pending
  if(order.status==='created') await store.updateOrder(orderId,{status:'pending'});
  return await store.getOrderById(orderId);
}
async function cancelOrder(store,order){ if(!['created','pending'].includes(order.status)) { const e=new Error('cannot_cancel'); e.status=409; throw e; } return store.updateOrder(order.order_id,{status:'cancelled'}); }
async function sweepExpired(store,deps){ const orders=await store.listOrders({}); let n=0; for(const o of orders){ if((o.status==='created'||o.status==='pending')&&new Date(o.expires_at)<new Date()){ await verifyOrder(store,o.order_id,deps); n++; } } return n; }
module.exports={createOrder,verifyOrder,cancelOrder,sweepExpired,upiString};
