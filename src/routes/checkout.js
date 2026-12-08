'use strict';
const express=require('express'); const path=require('path'); const {sha256}=require('../lib/crypto'); const {rateLimit}=require('../lib/ratelimit'); const ordersSvc=require('../services/orders'); const cfg=require('../config');
module.exports=function({store,deps}){
  const r=express.Router();
  r.get('/checkout/:token',(req,res)=>res.sendFile(path.join(__dirname,'../../public/checkout.html')));
  async function load(req,res){ const o=await store.getOrderByTokenHash(sha256(req.params.token)); if(!o) { res.status(404).json({error:'order_not_found'}); return null; } return o; }
  r.get('/api/checkout/:token/details',rateLimit({key:req=>'co:'+req.ip,limit:120}),async(req,res)=>{ const o=await load(req,res); if(!o) return; const m=await store.getMerchantById(o.merchant_id);
    // Client-supplied amounts are ignored entirely — amount/status come only from the stored order.
    let status=o.status; if((status==='created'||status==='pending')&&new Date(o.expires_at)<new Date()) status='expired';
    res.json({merchant_name:o.config_snapshot.display_name,business_name:m?m.business_name:o.config_snapshot.display_name,amount_paise:Number(o.amount_paise),amount_rupees:(Number(o.amount_paise)/100).toFixed(2),verified_amount_paise:o.verified_amount_paise!=null?Number(o.verified_amount_paise):null,order_id:o.order_id,upi_string:ordersSvc.upiString(o.config_snapshot,o),qr_image_url:`${cfg.baseUrl}/api/checkout/${req.params.token}/qr.png`,expires_at:o.expires_at,status}); });
  // Verify coalescing: simultaneous polls for one order share ONE provider call, and a
  // non-final result is reused for 2s — polling load must never multiply Paytm calls.
  const inflight=new Map(); const lastVerify=new Map();
  async function verifyCoalesced(orderId){
    const last=lastVerify.get(orderId);
    if(last&&(last.final||Date.now()-last.at<1000)) return last.order;
    if(inflight.has(orderId)) return inflight.get(orderId);
    const p=(async()=>{ try{ const o=await ordersSvc.verifyOrder(store,orderId,deps); if(o) lastVerify.set(orderId,{at:Date.now(),order:o,final:!['created','pending'].includes(o.status)}); return o; } finally{ inflight.delete(orderId); } })();
    inflight.set(orderId,p); return p;
  }
  r.post('/api/checkout/:token/verify',rateLimit({key:req=>'cov:'+req.ip,limit:60}),async(req,res)=>{ const o=await load(req,res); if(!o) return; let u=null; try{ u=await verifyCoalesced(o.order_id); }catch(e){ console.error('[verify]',o.order_id,e.message); } const fin=u||o; res.json({status:fin.status,order_id:o.order_id,amount_paise:Number(fin.amount_paise),verified_amount_paise:fin.verified_amount_paise!=null?Number(fin.verified_amount_paise):null}); });
  // HD styled QR image (owner's qr-code-styling options: white extra-rounded on black, COR logo centre, 1600px).
  // An order's QR never changes: rendered once (coalesced), cached, and cacheable forever under its unique URL.
  const {getQrPng}=require('../services/qrcache');
  r.get('/api/checkout/:token/qr.png',async(req,res)=>{ const o=await load(req,res); if(!o) return; try{ const buf=await getQrPng(o.order_id,ordersSvc.upiString(o.config_snapshot,o)); res.type('png').set('Content-Disposition',`inline; filename="qr-${o.order_id}.png"`).set('Cache-Control','public, max-age=31536000, immutable').send(buf); }catch(e){ res.status(500).json({error:'qr_render_failed'}); } });
  return r;
};
