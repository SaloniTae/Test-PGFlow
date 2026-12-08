'use strict';
// OOR Gateway entry point — wires the app, webhook worker and expiry sweep.
// Safety net: a single bad provider response or request must never take the gateway down.
process.on('unhandledRejection',e=>console.error('[unhandledRejection]',e&&e.message));
process.on('uncaughtException',e=>console.error('[uncaughtException]',e&&e.message));
const cluster=require('cluster');
const WORKERS=Math.max(1,parseInt(process.env.CLUSTER_WORKERS||'1',10)||1);
if(WORKERS>1&&cluster.isPrimary){
  console.log(`OOR Gateway primary: forking ${WORKERS} workers`);
  for(let i=0;i<WORKERS;i++) cluster.fork();
  cluster.on('exit',(w,code)=>{ console.error(`worker ${w.id} exited (${code}); restarting`); cluster.fork(); });
} else {
  const cfg=require('./src/config'); const {createApp,bootstrap,seedDemo}=require('./src/app'); const webhooks=require('./src/services/webhooks'); const orders=require('./src/services/orders');
  (async()=>{
    const {app,store}=createApp();
    await bootstrap(store);
    if(!cfg.isProd){ const demo=await seedDemo(store); if(demo[0]) app.locals.demoMerchant=demo[0].id; }
    // Background jobs run on one worker only (worker 1 in cluster mode, or the sole process).
    if(!cluster.isWorker||cluster.worker.id===1){
      webhooks.startWorker(store,15000);
      const sweep=setInterval(()=>orders.sweepExpired(store).catch(()=>{}),60000); sweep.unref&&sweep.unref();
    }
    app.listen(cfg.port,()=>console.log(`OOR Gateway running on port ${cfg.port} (store: ${store.type}, worker: ${cluster.isWorker?cluster.worker.id:'single'})`));
  })().catch(e=>{ console.error(e); process.exit(1); });
}
