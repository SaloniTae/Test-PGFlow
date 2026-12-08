'use strict';
process.env.NODE_ENV='test'; process.env.WEBHOOK_RETRY_BASE_MS='10';
const test=require('node:test'); const assert=require('node:assert'); const http=require('http'); const crypto=require('crypto');
const cfg=require('../src/config'); cfg.webhookRetryBaseMs=10; cfg.adminEmail='admin@test.local'; cfg.adminPassword='admin-test-password';
const {createApp,bootstrap}=require('../src/app'); const {MemoryStore}=require('../src/db/store'); const {genOorId,isValidOorId}=require('../src/lib/oorid'); const {apiSignature}=require('../src/lib/auth'); const webhooksSvc=require('../src/services/webhooks');

// ---- Stub Paytm server: records MID per request, returns canned responses ----
const stubCalls=[]; const stubBehavior=new Map(); // orderId -> {STATUS, TXNAMOUNT, TXNID}
const stub=http.createServer((req,res)=>{ const u=new URL(req.url,'http://x'); let params={}; try{ params=JSON.parse(u.searchParams.get('JsonData')||'{}'); }catch{} stubCalls.push(params); const b=stubBehavior.get(params.ORDERID)||{STATUS:'TXN_PENDING'}; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({STATUS:b.STATUS,TXNAMOUNT:b.TXNAMOUNT,TXNID:b.TXNID||'TXN123',CURRENCY:'INR',RESPCODE:b.RESPCODE||'',RESPMSG:b.RESPMSG||''})); });
// ---- Webhook receiver ----
const whReceived=[]; const whServer=http.createServer((req,res)=>{ let body=''; req.on('data',c=>body+=c); req.on('end',()=>{ whReceived.push({body,headers:req.headers}); res.writeHead(200); res.end('ok'); }); });

let base, store, adminToken, appServer; const M={}; // per merchant: {id, token, keyId, secret}
async function req(method,path,{token,body,headers={}}={}){ const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...headers},body:body!==undefined?JSON.stringify(body):undefined}); const text=await r.text(); let json; try{json=JSON.parse(text);}catch{json=text;} return {status:r.status,body:json,text}; }
async function signed(merchant,method,path,obj,{nonce,timestamp,secretOverride,idem}={}){ const raw=obj!==undefined?JSON.stringify(obj):''; const ts=timestamp||String(Math.floor(Date.now()/1000)); const nc=nonce||crypto.randomBytes(8).toString('hex'); const sig=apiSignature(secretOverride||merchant.secret,{timestamp:ts,nonce:nc,method,path,rawBody:raw}); const headers={'X-OOR-Key-Id':merchant.keyId,'X-OOR-Timestamp':ts,'X-OOR-Nonce':nc,'X-OOR-Signature':sig,'Content-Type':'application/json'}; if(idem) headers['Idempotency-Key']=idem; const r=await fetch(base+path,{method,headers,body:raw||undefined}); const text=await r.text(); let json; try{json=JSON.parse(text);}catch{json=text;} return {status:r.status,body:json,text}; }
async function setupMerchant(label,email,mid,vpa){
  const reg=await req('POST','/api/auth/merchant/register',{body:{business_name:'Shop '+label,contact_name:label,email,password:'merchant-password-1',website_url:'https://example.com'}}); assert.equal(reg.status,201,JSON.stringify(reg.body));
  const id=reg.body.merchant_id; const ap=await req('POST',`/api/admin/merchants/${id}/approve`,{token:adminToken}); assert.equal(ap.body.status,'approved');
  const login=await req('POST','/api/auth/merchant/login',{body:{email,password:'merchant-password-1'}}); assert.ok(login.body.token);
  const cfgRes=await req('POST','/api/merchant/config',{token:login.body.token,body:{paytm_mid:mid,upi_vpa:vpa,upi_display_name:'Shop '+label}}); assert.equal(cfgRes.status,201,JSON.stringify(cfgRes.body));
  assert.ok(!JSON.stringify(cfgRes.body).includes(mid),'config response must mask MID'); assert.ok(!JSON.stringify(cfgRes.body).includes(vpa),'config response must mask VPA');
  const all=await req('GET','/api/admin/configs?merchant_id='+id,{token:adminToken}); const mine=all.body.find(c=>c.merchant_id===id); const ok=await req('POST',`/api/admin/configs/${mine.id}/approve`,{token:adminToken}); assert.equal(ok.body.status,'active');
  const cred=await req('POST','/api/merchant/credentials',{token:login.body.token}); assert.equal(cred.status,201); assert.ok(cred.body.secret);
  const list=await req('GET','/api/merchant/credentials',{token:login.body.token}); assert.ok(!JSON.stringify(list.body).includes(cred.body.secret),'secret must never be re-shown');
  return {id,token:login.body.token,keyId:cred.body.key_id,secret:cred.body.secret,mid,vpa};
}
function tokenOf(paymentUrl){ return paymentUrl.split('/checkout/')[1]; }

test.before(async()=>{
  await new Promise(r=>stub.listen(0,'127.0.0.1',r)); cfg.paytmVerifyUrl=`http://127.0.0.1:${stub.address().port}/order/status`;
  await new Promise(r=>whServer.listen(0,'127.0.0.1',r));
  store=new MemoryStore(); await bootstrap(store);
  const {app}=createApp({store}); await new Promise(r=>{ appServer=app.listen(0,'127.0.0.1',()=>{ base=`http://127.0.0.1:${appServer.address().port}`; r(); }); });
  const login=await req('POST','/api/auth/admin/login',{body:{email:'admin@test.local',password:'admin-test-password'}}); assert.ok(login.body.token); adminToken=login.body.token;
  M.A=await setupMerchant('A','a@test.local','MIDAAAA1111111111','merchant-a@upi');
  M.B=await setupMerchant('B','b@test.local','MIDBBBB2222222222','merchant-b@upi');
});
test.after(()=>{ for(const s of [stub,whServer,appServer]){ try{s.closeAllConnections&&s.closeAllConnections(); s.close();}catch{} } });

test('OOR id format + 10k uniqueness',()=>{ const seen=new Set(); for(let i=0;i<10000;i++){ const id=genOorId(); assert.ok(isValidOorId(id),id); assert.equal(id.length,16); seen.add(id); } assert.equal(seen.size,10000); assert.ok(!isValidOorId('OOR123')); assert.ok(!isValidOorId('ord8F2K9XQ1M7AB1')); });

test('A/B isolation: QR uses own VPA, verification uses own MID, success flow + webhook',async()=>{
  // A sets webhook
  const whUrl=`http://127.0.0.1:${whServer.address().port}/hook`;
  process.env.ALLOW_HTTP_WEBHOOKS='1'; cfg.allowHttpWebhooks=true;
  const whCfg=await req('PUT','/api/merchant/webhooks/config',{token:M.A.token,body:{webhook_url:whUrl,events:['payment.success','payment.failed','payment.expired'],rotate_secret:true}}); const whSecret=whCfg.body.webhook_secret; assert.ok(whSecret);
  for(const [label,amt] of [['A',7900],['B',12900]]){
    const m=M[label]; const created=await signed(m,'POST','/v1/orders',{amount_paise:amt,currency:'INR',merchant_reference:'ORDER-'+label,description:'test'}); assert.equal(created.status,201,JSON.stringify(created.body)); assert.ok(isValidOorId(created.body.order_id));
    const det=await req('GET',`/api/checkout/${tokenOf(created.body.payment_url)}/details`); assert.ok(det.body.upi_string.includes('pa='+m.vpa),'QR VPA for '+label+': '+det.body.upi_string); assert.ok(!det.body.upi_string.includes(label==='A'?M.B.vpa:M.A.vpa)); assert.equal(det.body.amount_paise,amt);
    stubBehavior.set(created.body.order_id,{STATUS:'TXN_SUCCESS',TXNAMOUNT:(amt/100).toFixed(2),TXNID:'TXN-'+label});
    const before=stubCalls.length; const ver=await req('POST',`/api/checkout/${tokenOf(created.body.payment_url)}/verify`,{body:{}}); assert.equal(ver.body.status,'SUCCESS');
    const call=stubCalls.slice(before).find(c=>c.ORDERID===created.body.order_id); assert.ok(call); assert.equal(call.MID,m.mid,'verification MID for '+label);
    // duplicate verify: no duplicate transaction / webhook event
    const ver2=await req('POST',`/api/checkout/${tokenOf(created.body.payment_url)}/verify`,{body:{}}); assert.equal(ver2.body.status,'SUCCESS');
    const txns=await store.listTransactions({merchant_id:m.id}); assert.equal(txns.filter(t=>t.order_id===created.body.order_id).length,1);
    const events=await store.listWebhookEvents(m.id); assert.equal(events.filter(e=>e.order_id===created.body.order_id&&e.event_type==='payment.success').length,1);
    if(label==='A'){ M.orderA=created.body.order_id; }
  }
  await webhooksSvc.processDue(store);
  const got=whReceived.find(w=>JSON.parse(w.body).order_id===M.orderA); assert.ok(got,'webhook delivered'); const payload=JSON.parse(got.body); assert.equal(payload.event,'payment.success'); assert.equal(payload.amount_paise,7900); assert.equal(payload.merchant_reference,'ORDER-A');
  const expect=crypto.createHmac('sha256',whSecret).update(got.body).digest('hex'); assert.equal(got.headers['x-oor-signature'],expect,'webhook HMAC valid');
});

test('cross-merchant order access is 404; cancel works',async()=>{
  const created=await signed(M.A,'POST','/v1/orders',{amount_paise:500,currency:'INR',merchant_reference:'X1'}); const oid=created.body.order_id;
  const other=await signed(M.B,'GET','/v1/orders/'+oid); assert.equal(other.status,404);
  const own=await signed(M.A,'GET','/v1/orders/'+oid); assert.equal(own.status,200);
  const cancel=await signed(M.A,'POST','/v1/orders/'+oid+'/cancel',{}); assert.equal(cancel.body.status,'cancelled');
});

test('browser amount tampering cannot change expected amount',async()=>{
  await req('PUT','/api/merchant/webhooks/config',{token:M.A.token,body:{events:['payment.success','payment.failed','payment.expired','payment.amount_mismatch']}});
  const created=await signed(M.A,'POST','/v1/orders',{amount_paise:9999,currency:'INR',merchant_reference:'TAMPER'}); const tok=tokenOf(created.body.payment_url);
  const det=await req('GET',`/api/checkout/${tok}/details?amount_paise=1&amount=0.01`); assert.equal(det.body.amount_paise,9999);
  stubBehavior.set(created.body.order_id,{STATUS:'TXN_SUCCESS',TXNAMOUNT:'0.01',TXNID:'TXN-CHEAT'});
  const ver=await req('POST',`/api/checkout/${tok}/verify`,{body:{amount_paise:1,status:'SUCCESS'}}); assert.equal(ver.body.status,'requires_review','underpayment must never be SUCCESS');
  // mismatch must be reflected to the merchant as a signed payment.amount_mismatch webhook
  await webhooksSvc.processDue(store);
  const mm=whReceived.map(w=>{try{return JSON.parse(w.body)}catch(e){return null}}).find(p=>p&&p.event==='payment.amount_mismatch'&&p.order_id===created.body.order_id);
  assert.ok(mm,'amount_mismatch webhook delivered'); assert.equal(mm.expected_amount_paise,9999); assert.equal(mm.paid_amount_paise,1); assert.equal(mm.reason,'underpaid'); assert.equal(mm.status,'requires_review');
  // order is dismissed: further verification never re-checks the provider or revives it
  const again=await req('POST',`/api/checkout/${tok}/verify`,{body:{}}); assert.equal(again.body.status,'requires_review');
});

test('fake success / provider failure is rejected',async()=>{
  const created=await signed(M.B,'POST','/v1/orders',{amount_paise:2500,currency:'INR',merchant_reference:'FAIL1'}); const tok=tokenOf(created.body.payment_url);
  stubBehavior.set(created.body.order_id,{STATUS:'TXN_FAILURE',TXNAMOUNT:'25.00',TXNID:'TXN-F'});
  const ver=await req('POST',`/api/checkout/${tok}/verify`,{body:{}}); assert.equal(ver.body.status,'failed');
  const txns=await store.listTransactions({merchant_id:M.B.id}); assert.equal(txns.filter(t=>t.order_id===created.body.order_id).length,0);
});

test('provider empty TXNAMOUNT (unknown order) cannot crash verification',async()=>{
  const created=await signed(M.B,'POST','/v1/orders',{amount_paise:2500,currency:'INR',merchant_reference:'EMPTYAMT'}); const tok=tokenOf(created.body.payment_url);
  // Real Paytm behaviour for unknown orders: STATUS TXN_FAILURE, RESPCODE 334, TXNAMOUNT:"" — parseFloat("") is NaN and must never reach the store,
  // and 334 means "no transaction yet" (customer hasn't paid), so the order must stay open, not fail.
  stubBehavior.set(created.body.order_id,{STATUS:'TXN_FAILURE',TXNAMOUNT:'',TXNID:'',RESPCODE:'334',RESPMSG:'Invalid Order Id.'});
  const ver=await req('POST',`/api/checkout/${tok}/verify`,{body:{}}); assert.equal(ver.body.status,'pending','unpaid order (334) must stay pending, not failed');
  const attempts=await store.listAttempts(created.body.order_id); assert.ok(attempts.length>=1); assert.equal(attempts[attempts.length-1].amount_paise,null,'NaN amount must be stored as null');
  const alive=await req('GET',`/api/checkout/${tok}/details`); assert.equal(alive.status,200,'gateway still responsive after bad provider payload');
  // and when the customer then pays, the same order can still succeed (next poll cycle, after the 1s coalescing window)
  await new Promise(r=>setTimeout(r,1100));
  stubBehavior.set(created.body.order_id,{STATUS:'TXN_SUCCESS',TXNAMOUNT:'25.00',TXNID:'TXN-LATE'});
  const ver2=await req('POST',`/api/checkout/${tok}/verify`,{body:{}}); assert.equal(ver2.body.status,'SUCCESS','order must still be payable after a 334 poll');
});

test('unapproved merchant cannot create orders',async()=>{
  const reg=await req('POST','/api/auth/merchant/register',{body:{business_name:'Pending Shop',email:'c@test.local',password:'merchant-password-1'}}); assert.equal(reg.status,201);
  const login=await req('POST','/api/auth/merchant/login',{body:{email:'c@test.local',password:'merchant-password-1'}});
  const cred=await req('POST','/api/merchant/credentials',{token:login.body.token});
  const res=await signed({keyId:cred.body.key_id,secret:cred.body.secret},'POST','/v1/orders',{amount_paise:100,currency:'INR'}); assert.equal(res.status,403);
});

test('idempotency: duplicate create returns same order; different body = 409',async()=>{
  const body={amount_paise:4321,currency:'INR',merchant_reference:'IDEM-1'}; const n1=crypto.randomBytes(8).toString('hex');
  const r1=await signed(M.A,'POST','/v1/orders',body,{idem:'key-1'}); const r2=await signed(M.A,'POST','/v1/orders',body,{idem:'key-1'}); assert.equal(r1.body.order_id,r2.body.order_id);
  const r3=await signed(M.A,'POST','/v1/orders',{...body,amount_paise:9999},{idem:'key-1'}); assert.equal(r3.status,409);
});

test('invalid signature, replayed nonce and stale timestamp are rejected',async()=>{
  const bad=await signed(M.A,'POST','/v1/orders',{amount_paise:100,currency:'INR'},{secretOverride:'wrong-secret'}); assert.equal(bad.status,401);
  const nonce='fixed-nonce-123'; const ok1=await signed(M.A,'POST','/v1/orders',{amount_paise:100,currency:'INR'},{nonce}); assert.equal(ok1.status,201);
  const replay=await signed(M.A,'POST','/v1/orders',{amount_paise:100,currency:'INR'},{nonce}); assert.equal(replay.status,401);
  const stale=await signed(M.A,'POST','/v1/orders',{amount_paise:100,currency:'INR'},{timestamp:String(Math.floor(Date.now()/1000)-3600)}); assert.equal(stale.status,401);
});

test('role isolation: merchant cannot use admin API and vice versa',async()=>{
  const asMerchant=await req('GET','/api/admin/overview',{token:M.A.token}); assert.equal(asMerchant.status,403);
  const asAdmin=await req('GET','/api/merchant/overview',{token:adminToken}); assert.equal(asAdmin.status,403);
  const noAuth=await req('GET','/api/admin/overview'); assert.equal(noAuth.status,401);
});

test('secrets never leak in dashboard/checkout/API responses',async()=>{
  const dashCfg=await req('GET','/api/merchant/config',{token:M.A.token}); assert.ok(!JSON.stringify(dashCfg.body).includes(M.A.mid)); assert.ok(!JSON.stringify(dashCfg.body).includes(M.A.vpa)); assert.ok(!JSON.stringify(dashCfg.body).includes(M.A.secret));
  const adminTx=await req('GET','/api/admin/transactions/'+M.orderA,{token:adminToken}); assert.ok(!JSON.stringify(adminTx.body).includes(M.A.mid),'admin detail masks snapshot MID');
});

test('analytics match persistent transaction records; health endpoint',async()=>{
  const txns=await store.listTransactions({}); const expected=txns.reduce((s,t)=>s+Number(t.amount_paise),0);
  const ov=await req('GET','/api/admin/overview',{token:adminToken}); assert.equal(ov.body.total_volume_paise,expected); assert.equal(ov.body.successful_transactions,txns.length);
  const mo=await req('GET','/api/merchant/overview',{token:M.A.token}); const aTx=await store.listTransactions({merchant_id:M.A.id}); assert.equal(mo.body.total_volume_paise,aTx.reduce((s,t)=>s+Number(t.amount_paise),0));
  const health=await signed(M.A,'GET','/v1/health'); assert.equal(health.status,200); assert.equal(health.body.payment_config_active,true);
});

test('store round-trip persistence model + amount validation',async()=>{
  const o=await store.getOrderById(M.orderA); assert.ok(o); assert.equal(o.status,'SUCCESS'); assert.equal(Number(o.amount_paise),7900);
  const bad=await signed(M.A,'POST','/v1/orders',{amount_paise:-5,currency:'INR'}); assert.equal(bad.status,400);
  const bad2=await signed(M.A,'POST','/v1/orders',{amount_paise:10.5,currency:'INR'}); assert.equal(bad2.status,400);
  const csv=await fetch(base+'/api/merchant/transactions.csv',{headers:{Authorization:'Bearer '+M.A.token}}); assert.equal(csv.status,200); assert.ok((await csv.text()).includes(M.orderA));
});
