'use strict';
const express=require('express'); const cors=require('cors'); const path=require('path'); const axios=require('axios');
const cfg=require('./config'); const {createStore}=require('./db/store'); const {hashPassword}=require('./lib/crypto'); const accounts=require('./services/accounts'); const ordersSvc=require('./services/orders');
function createApp(opts={}){
  const store=opts.store||createStore(cfg); const deps=opts.deps||{};
  const app=express(); app.set('trust proxy',true);
  app.use(cors());
  app.use(express.json({verify:(req,res,buf)=>{ req.rawBody=buf.toString('utf8'); }}));
  // Static assets must revalidate every load — a cached stylesheet once hid the QR on a customer's phone for hours.
  app.use(express.static(path.join(__dirname,'../public'),{maxAge:0,setHeaders(res){ res.setHeader('Cache-Control','no-cache'); }}));
  app.locals.store=store;
  app.get('/healthz',(req,res)=>res.json({ok:true,store:store.type}));
  app.use(require('./routes/auth')({store}));
  app.use('/v1',require('./routes/v1')({store}));
  app.use(require('./routes/checkout')({store,deps}));
  app.use('/api/admin',require('./routes/admin')({store}));
  app.use('/api/merchant',require('./routes/merchant')({store}));
  app.get('/admin',(req,res)=>res.sendFile(path.join(__dirname,'../public/admin.html')));
  app.get('/merchant',(req,res)=>res.sendFile(path.join(__dirname,'../public/merchant.html')));
  app.get('/pay.html',(req,res)=>res.redirect('/shop.html'));
  // ---- Demo seller flow (dev only equivalent of the original Part B) ----
  // Seeded demo merchant buys through the real v1 order service; webhook receiver just logs.
  app.post('/seller/buy-item',async(req,res)=>{ try{ if(!app.locals.demoMerchant) return res.status(503).json({error:'demo merchant not seeded (run npm run seed)'}); const m=await store.getMerchantById(app.locals.demoMerchant); const {order,token}=await ordersSvc.createOrder(store,{merchant:m,amount_paise:100,merchant_reference:'DEMO-1',description:'Demo item'}); res.json({status:'created',order_id:order.order_id,payment_url:`${cfg.baseUrl}/checkout/${token}`}); }catch(e){ res.status(e.status||500).json({error:e.message}); } });
  app.post('/seller/webhook',(req,res)=>{ console.log('SELLER WEBHOOK',req.body); res.sendStatus(200); });
  app.use((err,req,res,next)=>{ console.error(err); res.status(500).json({error:'internal_error'}); });
  return {app,store};
}
async function bootstrap(store){
  if(cfg.adminEmail&&cfg.adminPassword&&(await store.countAdmins())===0){ await store.createAdmin({email:cfg.adminEmail,password_hash:hashPassword(cfg.adminPassword)}); console.log('[boot] admin bootstrapped:',cfg.adminEmail); }
}
async function seedDemo(store){
  // Dev-only demo merchants A/B with distinct MID/VPA (fake values for local testing).
  const existing=await store.listMerchants(); if(existing.length) return existing;
  const out=[];
  for(const [name,mid,vpa] of [['Demo Merchant A','DEMO_MID_A_0001','merchant-a@upi'],['Demo Merchant B','DEMO_MID_B_0002','merchant-b@upi']]){
    const {merchant}=await accounts.registerMerchant(store,{business_name:name,contact_name:name,contact_email:name==='Demo Merchant A'?'a@demo.local':'b@demo.local',email:name==='Demo Merchant A'?'a@demo.local':'b@demo.local',password:'demo-password-123',website_url:'https://example.com'});
    await store.updateMerchant(merchant.id,{status:'approved'});
    const c=await accounts.submitConfig(store,merchant.id,{paytm_mid:mid,upi_vpa:vpa,upi_display_name:name});
    await accounts.approveConfig(store,c.id,'system');
    out.push(await store.getMerchantById(merchant.id));
  }
  return out;
}
module.exports={createApp,bootstrap,seedDemo};
