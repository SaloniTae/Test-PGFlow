'use strict';
// Central env config. NO hardcoded secrets, MIDs or VPAs (removed from the original server.js).
require('dotenv').config();
function parseKey(v){ if(!v) return null; if(/^[0-9a-fA-F]{64}$/.test(v.trim())) return Buffer.from(v.trim(),'hex'); try{ const b=Buffer.from(v,'base64'); if(b.length===32) return b; }catch{} return null; }
const cfg = {
  port: parseInt(process.env.PORT||'3000',10),
  baseUrl: (process.env.BASE_URL||`http://localhost:${process.env.PORT||3000}`).replace(/\/$/,''),
  nodeEnv: process.env.NODE_ENV||'development',
  isProd: process.env.NODE_ENV==='production',
  databaseUrl: process.env.DATABASE_URL||null,
  redisUrl: process.env.REDIS_URL||null,
  upstashUrl: process.env.UPSTASH_REDIS_REST_URL||null,
  upstashToken: process.env.UPSTASH_REDIS_REST_TOKEN||null,
  encryptionKey: parseKey(process.env.ENCRYPTION_KEY),
  sessionSecret: process.env.SESSION_SECRET||null,
  adminEmail: process.env.ADMIN_EMAIL||null,
  adminPassword: process.env.ADMIN_PASSWORD||null,
  orderTtlMinutes: parseInt(process.env.ORDER_TTL_MINUTES||'30',10),
  paytmVerifyUrl: process.env.PAYTM_VERIFY_URL||'https://securegw.paytm.in/order/status',
  webhookRetryBaseMs: parseInt(process.env.WEBHOOK_RETRY_BASE_MS||'60000',10),
  allowHttpWebhooks: process.env.ALLOW_HTTP_WEBHOOKS==='1',
};
// Dev fallbacks: generated per-process, never persisted — sessions/encrypted dev data die on restart.
const crypto=require('crypto');
if(!cfg.encryptionKey){ cfg.encryptionKey=crypto.randomBytes(32); if(!cfg.isProd) console.warn('[config] ENCRYPTION_KEY not set — using ephemeral dev key'); }
if(!cfg.sessionSecret){ cfg.sessionSecret=crypto.randomBytes(32).toString('hex'); if(!cfg.isProd) console.warn('[config] SESSION_SECRET not set — using ephemeral dev secret'); }
if(!cfg.databaseUrl && !cfg.isProd) console.warn('[config] DATABASE_URL not set — using in-memory dev/test store (NOT production)');
module.exports=cfg;
