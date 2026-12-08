'use strict';
/*
 * Repository interface. Two implementations share identical method signatures:
 *  - PgStore      — PostgreSQL (production source of truth)
 *  - MemoryStore  — DEV/TEST adapter only, used automatically when DATABASE_URL is absent.
 *                    Never use MemoryStore in production: data is lost on restart.
 */
const { newId } = require('../lib/crypto');
const now = () => new Date().toISOString();
const match = (row, f = {}) => Object.entries(f).every(([k, v]) => v === undefined || v === null || v === '' || String(row[k] ?? '').toLowerCase().includes(String(v).toLowerCase()));

class MemoryStore {
  constructor(){ this.admins=new Map(); this.merchantUsers=new Map(); this.merchants=new Map(); this.configs=new Map(); this.creds=new Map(); this.orders=new Map(); this.attempts=[]; this.txns=new Map(); this.events=new Map(); this.deliveries=new Map(); this.api=[]; this.audit=[]; this.idem=new Map(); this.type='memory'; }
  async createAdmin(a){ const r={id:newId('ADM_'),created_at:now(),...a}; this.admins.set(r.id,r); return r; }
  async getAdminByEmail(e){ return [...this.admins.values()].find(x=>x.email===e)||null; }
  async getAdminById(id){ return this.admins.get(id)||null; }
  async countAdmins(){ return this.admins.size; }
  async createMerchant(m){ const r={id:newId('MCH_'),status:'pending',webhook_url:null,webhook_secret_enc:null,webhook_events:['payment.success','payment.failed','payment.expired','payment.amount_mismatch'],created_at:now(),updated_at:now(),...m}; this.merchants.set(r.id,r); return r; }
  async getMerchantById(id){ return this.merchants.get(id)||null; }
  async listMerchants(f={}){ return [...this.merchants.values()].filter(m=>match(m,f)); }
  async updateMerchant(id,patch){ const m=this.merchants.get(id); if(!m) return null; Object.assign(m,patch,{updated_at:now()}); return m; }
  async createMerchantUser(u){ const r={id:newId('MU_'),created_at:now(),...u}; this.merchantUsers.set(r.id,r); return r; }
  async getMerchantUserByEmail(e){ return [...this.merchantUsers.values()].find(x=>x.email===e)||null; }
  async createConfig(c){ const r={id:newId('CFG_'),status:'pending',created_at:now(),...c}; this.configs.set(r.id,r); return r; }
  async getConfigById(id){ return this.configs.get(id)||null; }
  async listConfigs(merchantId){ return [...this.configs.values()].filter(c=>!merchantId||c.merchant_id===merchantId).sort((a,b)=>b.created_at.localeCompare(a.created_at)); }
  async getActiveConfig(mid){ return (await this.listConfigs(mid)).find(c=>c.status==='active')||null; }
  async updateConfig(id,patch){ const c=this.configs.get(id); if(!c) return null; Object.assign(c,patch); return c; }
  async createCredential(c){ const r={id:newId('CRD_'),status:'active',created_at:now(),revoked_at:null,...c}; this.creds.set(r.id,r); return r; }
  async getCredentialByKeyId(k){ return [...this.creds.values()].find(c=>c.key_id===k)||null; }
  async listCredentials(mid){ return [...this.creds.values()].filter(c=>c.merchant_id===mid); }
  async updateCredential(id,patch){ const c=this.creds.get(id); if(!c) return null; Object.assign(c,patch); return c; }
  async createOrder(o){ if(this.orders.has(o.order_id)) { const e=new Error('duplicate_order_id'); e.code='DUP'; throw e; } const r={status:'created',created_at:now(),updated_at:now(),paytm_txn_id:null,verified_amount_paise:null,...o}; this.orders.set(r.order_id,r); return r; }
  async getOrderById(id){ return this.orders.get(id)||null; }
  async getOrderByTokenHash(h){ return [...this.orders.values()].find(o=>o.checkout_token_hash===h)||null; }
  async updateOrder(id,patch){ const o=this.orders.get(id); if(!o) return null; Object.assign(o,patch,{updated_at:now()}); return o; }
  // Atomic-ish transition: only succeeds if current status is in `from`.
  async transitionOrder(id,from,to,patch={}){ const o=this.orders.get(id); if(!o||!from.includes(o.status)) return null; Object.assign(o,patch,{status:to,updated_at:now()}); return o; }
  async listOrders(f={}){ let rows=[...this.orders.values()]; if(f.merchant_id) rows=rows.filter(o=>o.merchant_id===f.merchant_id); if(f.status) rows=rows.filter(o=>o.status===f.status); if(f.search) rows=rows.filter(o=>match(o,{order_id:f.search})||match(o,{merchant_reference:f.search})||match(o,{paytm_txn_id:f.search})); if(f.amount_paise) rows=rows.filter(o=>String(o.amount_paise)===String(f.amount_paise)); if(f.from) rows=rows.filter(o=>o.created_at>=f.from); if(f.to) rows=rows.filter(o=>o.created_at<=f.to); return rows.sort((a,b)=>b.created_at.localeCompare(a.created_at)); }
  async createAttempt(a){ const r={id:newId('ATT_'),created_at:now(),...a}; this.attempts.push(r); return r; }
  async listAttempts(orderId){ return this.attempts.filter(a=>!orderId||a.order_id===orderId); }
  async createTransaction(t){ if([...this.txns.values()].some(x=>x.order_id===t.order_id)) { const e=new Error('dup_txn'); e.code='DUP'; throw e; } const r={id:newId('TXN_'),status:'SUCCESS',created_at:now(),...t}; this.txns.set(r.id,r); return r; }
  async listTransactions(f={}){ let rows=[...this.txns.values()]; if(f.merchant_id) rows=rows.filter(t=>t.merchant_id===f.merchant_id); return rows.sort((a,b)=>b.created_at.localeCompare(a.created_at)); }
  async createWebhookEvent(e){ if([...this.events.values()].some(x=>x.order_id===e.order_id&&x.event_type===e.event_type)) return null; const r={id:newId('WE_'),created_at:now(),...e}; this.events.set(r.id,r); return r; }
  async getWebhookEvent(id){ return [...this.events.values()].find(e=>e.id===id||e.event_id===id)||null; }
  async listWebhookEvents(mid){ return [...this.events.values()].filter(e=>!mid||e.merchant_id===mid); }
  async createDelivery(d){ const r={id:newId('DLV_'),status:'pending',attempts:0,created_at:now(),updated_at:now(),...d}; this.deliveries.set(r.id,r); return r; }
  async getDelivery(id){ return this.deliveries.get(id)||null; }
  async updateDelivery(id,patch){ const d=this.deliveries.get(id); if(!d) return null; Object.assign(d,patch,{updated_at:now()}); return d; }
  async listDeliveries(f={}){ let rows=[...this.deliveries.values()]; if(f.merchant_id) rows=rows.filter(d=>d.merchant_id===f.merchant_id); if(f.event_id) rows=rows.filter(d=>d.event_id===f.event_id); return rows.sort((a,b)=>b.created_at.localeCompare(a.created_at)); }
  async logApi(a){ const r={id:newId('API_'),created_at:now(),...a}; this.api.push(r); return r; }
  async listApi(f={}){ return this.api.filter(a=>!f.merchant_id||a.merchant_id===f.merchant_id).slice(-500).reverse(); }
  async logAudit(a){ const r={id:newId('AUD_'),created_at:now(),...a}; this.audit.push(r); return r; }
  async listAudit(f={}){ return this.audit.filter(a=>(!f.merchant_id||a.merchant_id===f.merchant_id)&&(!f.action||a.action.includes(f.action))).slice(-1000).reverse(); }
  async getIdempotency(mid,key){ return this.idem.get(`${mid}:${key}`)||null; }
  async saveIdempotency(mid,key,rec){ const r={merchant_id:mid,idem_key:key,created_at:now(),...rec}; this.idem.set(`${mid}:${key}`,r); return r; }
}

class PgStore {
  constructor(pool){ this.pool=pool; this.type='pg'; }
  async q(sql,params=[]){ const r=await this.pool.query(sql,params); return r.rows; }
  async one(sql,p){ const r=await this.q(sql,p); return r[0]||null; }
  async createAdmin(a){ return this.one('INSERT INTO admin_users(id,email,password_hash) VALUES($1,$2,$3) RETURNING *',[newId('ADM_'),a.email,a.password_hash]); }
  async getAdminByEmail(e){ return this.one('SELECT * FROM admin_users WHERE email=$1',[e]); }
  async getAdminById(id){ return this.one('SELECT * FROM admin_users WHERE id=$1',[id]); }
  async countAdmins(){ const r=await this.one('SELECT count(*)::int c FROM admin_users'); return r.c; }
  async createMerchant(m){ return this.one('INSERT INTO merchants(id,business_name,contact_name,contact_email,contact_phone,website_url,status) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[newId('MCH_'),m.business_name,m.contact_name||null,m.contact_email||null,m.contact_phone||null,m.website_url||null,m.status||'pending']); }
  async getMerchantById(id){ return this.one('SELECT * FROM merchants WHERE id=$1',[id]); }
  async listMerchants(){ return this.q('SELECT * FROM merchants ORDER BY created_at DESC'); }
  async updateMerchant(id,patch){ const keys=Object.keys(patch); const sets=keys.map((k,i)=>`${k}=$${i+2}`).join(','); return this.one(`UPDATE merchants SET ${sets},updated_at=now() WHERE id=$1 RETURNING *`,[id,...keys.map(k=>patch[k])]); }
  async createMerchantUser(u){ return this.one('INSERT INTO merchant_users(id,merchant_id,email,password_hash,name) VALUES($1,$2,$3,$4,$5) RETURNING *',[newId('MU_'),u.merchant_id,u.email,u.password_hash,u.name||null]); }
  async getMerchantUserByEmail(e){ return this.one('SELECT * FROM merchant_users WHERE email=$1',[e]); }
  async createConfig(c){ return this.one('INSERT INTO merchant_payment_configs(id,merchant_id,paytm_mid_enc,upi_vpa_enc,upi_display_name,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[newId('CFG_'),c.merchant_id,c.paytm_mid_enc,c.upi_vpa_enc,c.upi_display_name,c.status||'pending']); }
  async getConfigById(id){ return this.one('SELECT * FROM merchant_payment_configs WHERE id=$1',[id]); }
  async listConfigs(mid){ return mid?this.q('SELECT * FROM merchant_payment_configs WHERE merchant_id=$1 ORDER BY created_at DESC',[mid]):this.q('SELECT * FROM merchant_payment_configs ORDER BY created_at DESC'); }
  async getActiveConfig(mid){ return this.one("SELECT * FROM merchant_payment_configs WHERE merchant_id=$1 AND status='active' ORDER BY created_at DESC LIMIT 1",[mid]); }
  async updateConfig(id,patch){ const keys=Object.keys(patch); const sets=keys.map((k,i)=>`${k}=$${i+2}`).join(','); return this.one(`UPDATE merchant_payment_configs SET ${sets} WHERE id=$1 RETURNING *`,[id,...keys.map(k=>patch[k])]); }
  async createCredential(c){ return this.one('INSERT INTO merchant_api_credentials(id,merchant_id,key_id,secret_hash,secret_enc) VALUES($1,$2,$3,$4,$5) RETURNING *',[newId('CRD_'),c.merchant_id,c.key_id,c.secret_hash,c.secret_enc]); }
  async getCredentialByKeyId(k){ return this.one('SELECT * FROM merchant_api_credentials WHERE key_id=$1',[k]); }
  async listCredentials(mid){ return this.q('SELECT * FROM merchant_api_credentials WHERE merchant_id=$1 ORDER BY created_at DESC',[mid]); }
  async updateCredential(id,patch){ const keys=Object.keys(patch); const sets=keys.map((k,i)=>`${k}=$${i+2}`).join(','); return this.one(`UPDATE merchant_api_credentials SET ${sets} WHERE id=$1 RETURNING *`,[id,...keys.map(k=>patch[k])]); }
  async createOrder(o){ try{ return await this.one('INSERT INTO orders(order_id,merchant_id,merchant_reference,amount_paise,currency,description,status,config_snapshot,checkout_token_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',[o.order_id,o.merchant_id,o.merchant_reference||null,o.amount_paise,o.currency||'INR',o.description||null,o.status||'created',JSON.stringify(o.config_snapshot),o.checkout_token_hash,o.expires_at]); }catch(e){ if(e.code==='23505'){ const x=new Error('duplicate'); x.code='DUP'; throw x; } throw e; } }
  async getOrderById(id){ return this.one('SELECT * FROM orders WHERE order_id=$1',[id]); }
  async getOrderByTokenHash(h){ return this.one('SELECT * FROM orders WHERE checkout_token_hash=$1',[h]); }
  async updateOrder(id,patch){ const keys=Object.keys(patch); const sets=keys.map((k,i)=>`${k}=$${i+2}`).join(','); return this.one(`UPDATE orders SET ${sets},updated_at=now() WHERE order_id=$1 RETURNING *`,[id,...keys.map(k=>typeof patch[k]==='object'?JSON.stringify(patch[k]):patch[k])]); }
  async transitionOrder(id,from,to,patch={}){ const keys=Object.keys(patch); const sets=keys.map((k,i)=>`${k}=$${i+3}`).join(','); const extra=sets?','+sets:''; return this.one(`UPDATE orders SET status=$2${extra},updated_at=now() WHERE order_id=$1 AND status = ANY($${keys.length+3}) RETURNING *`,[id,to,...keys.map(k=>patch[k]),from]); }
  async listOrders(f={}){ let sql='SELECT * FROM orders WHERE 1=1'; const p=[]; if(f.merchant_id){p.push(f.merchant_id); sql+=` AND merchant_id=$${p.length}`;} if(f.status){p.push(f.status); sql+=` AND status=$${p.length}`;} if(f.search){p.push('%'+f.search+'%'); sql+=` AND (order_id ILIKE $${p.length} OR merchant_reference ILIKE $${p.length} OR paytm_txn_id ILIKE $${p.length})`;} sql+=' ORDER BY created_at DESC LIMIT 1000'; return this.q(sql,p); }
  async createAttempt(a){ return this.one('INSERT INTO payment_attempts(id,order_id,merchant_id,mid_used,provider_status,amount_paise,txn_id,latency_ms,outcome,raw) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',[newId('ATT_'),a.order_id,a.merchant_id,a.mid_used,a.provider_status,a.amount_paise,a.txn_id,a.latency_ms,a.outcome,JSON.stringify(a.raw||{})]); }
  async listAttempts(orderId){ return orderId?this.q('SELECT * FROM payment_attempts WHERE order_id=$1 ORDER BY created_at',[orderId]):this.q('SELECT * FROM payment_attempts ORDER BY created_at DESC LIMIT 500'); }
  async createTransaction(t){ try{ return await this.one('INSERT INTO transactions(id,order_id,merchant_id,amount_paise,currency,paytm_txn_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[newId('TXN_'),t.order_id,t.merchant_id,t.amount_paise,t.currency||'INR',t.paytm_txn_id||null]); }catch(e){ if(e.code==='23505'){ const x=new Error('dup'); x.code='DUP'; throw x; } throw e; } }
  async listTransactions(f={}){ return f.merchant_id?this.q('SELECT * FROM transactions WHERE merchant_id=$1 ORDER BY created_at DESC',[f.merchant_id]):this.q('SELECT * FROM transactions ORDER BY created_at DESC LIMIT 1000'); }
  async createWebhookEvent(e){ const r=await this.q('INSERT INTO webhook_events(id,event_id,merchant_id,order_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(order_id,event_type) DO NOTHING RETURNING *',[newId('WE_'),e.event_id,e.merchant_id,e.order_id,e.event_type,JSON.stringify(e.payload)]); return r[0]||null; }
  async getWebhookEvent(id){ return this.one('SELECT * FROM webhook_events WHERE id=$1 OR event_id=$1',[id]); }
  async listWebhookEvents(mid){ return mid?this.q('SELECT * FROM webhook_events WHERE merchant_id=$1 ORDER BY created_at DESC',[mid]):this.q('SELECT * FROM webhook_events ORDER BY created_at DESC LIMIT 500'); }
  async createDelivery(d){ return this.one('INSERT INTO webhook_deliveries(id,event_id,merchant_id,url) VALUES($1,$2,$3,$4) RETURNING *',[newId('DLV_'),d.event_id,d.merchant_id,d.url]); }
  async getDelivery(id){ return this.one('SELECT * FROM webhook_deliveries WHERE id=$1',[id]); }
  async updateDelivery(id,patch){ const keys=Object.keys(patch); const sets=keys.map((k,i)=>`${k}=$${i+2}`).join(','); return this.one(`UPDATE webhook_deliveries SET ${sets},updated_at=now() WHERE id=$1 RETURNING *`,[id,...keys.map(k=>patch[k])]); }
  async listDeliveries(f={}){ let sql='SELECT * FROM webhook_deliveries WHERE 1=1'; const p=[]; if(f.merchant_id){p.push(f.merchant_id); sql+=` AND merchant_id=$${p.length}`;} if(f.event_id){p.push(f.event_id); sql+=` AND event_id=$${p.length}`;} sql+=' ORDER BY created_at DESC LIMIT 500'; return this.q(sql,p); }
  async logApi(a){ return this.one('INSERT INTO api_activity(id,merchant_id,key_id,endpoint,method,status,latency_ms,ip) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[newId('API_'),a.merchant_id||null,a.key_id||null,a.endpoint,a.method,a.status,a.latency_ms,a.ip||null]); }
  async listApi(f={}){ return f.merchant_id?this.q('SELECT * FROM api_activity WHERE merchant_id=$1 ORDER BY created_at DESC LIMIT 500',[f.merchant_id]):this.q('SELECT * FROM api_activity ORDER BY created_at DESC LIMIT 500'); }
  async logAudit(a){ return this.one('INSERT INTO audit_logs(id,actor_type,actor_id,merchant_id,action,details,ip) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[newId('AUD_'),a.actor_type||null,a.actor_id||null,a.merchant_id||null,a.action,JSON.stringify(a.details||{}),a.ip||null]); }
  async listAudit(f={}){ return f.merchant_id?this.q('SELECT * FROM audit_logs WHERE merchant_id=$1 ORDER BY created_at DESC LIMIT 1000',[f.merchant_id]):this.q('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 1000'); }
  async getIdempotency(mid,key){ return this.one('SELECT * FROM idempotency_records WHERE merchant_id=$1 AND idem_key=$2',[mid,key]); }
  async saveIdempotency(mid,key,rec){ return this.one('INSERT INTO idempotency_records(id,merchant_id,idem_key,request_hash,response,status) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(merchant_id,idem_key) DO NOTHING RETURNING *',[newId('IDM_'),mid,key,rec.request_hash,JSON.stringify(rec.response),rec.status]); }
}
function createStore(cfg){ if(cfg.databaseUrl){ const {Pool}=require('pg'); return new PgStore(new Pool({connectionString:cfg.databaseUrl,max:25})); } return new MemoryStore(); }
module.exports={createStore,MemoryStore,PgStore};
