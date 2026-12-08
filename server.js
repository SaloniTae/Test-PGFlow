'use strict';
// OOR Gateway entry point — wires the app, webhook worker and expiry sweep.
// Safety net: a single bad provider response or request must never take the gateway down.
process.on('unhandledRejection',e=>console.error('[unhandledRejection]',e&&e.message));
process.on('uncaughtException',e=>console.error('[uncaughtException]',e&&e.message));
const cfg=require('./src/config'); const {createApp,bootstrap,seedDemo}=require('./src/app'); const webhooks=require('./src/services/webhooks'); const orders=require('./src/services/orders');
(async()=>{
  const {app,store}=createApp();
  await bootstrap(store);
  if(!cfg.isProd){ const demo=await seedDemo(store); if(demo[0]) app.locals.demoMerchant=demo[0].id; }
  webhooks.startWorker(store,15000);
  const sweep=setInterval(()=>orders.sweepExpired(store).catch(()=>{}),60000); sweep.unref&&sweep.unref();
  app.listen(cfg.port,()=>console.log(`OOR Gateway running on port ${cfg.port} (store: ${store.type})`));
})().catch(e=>{ console.error(e); process.exit(1); });
