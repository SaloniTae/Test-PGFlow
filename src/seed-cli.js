'use strict';
const cfg=require('./config'); const {createStore}=require('./db/store'); const {bootstrap,seedDemo}=require('./app'); const accounts=require('./services/accounts');
(async()=>{ const store=createStore(cfg); await bootstrap(store); const demo=await seedDemo(store); for(const m of demo){ const {cred,secret}=await accounts.createCredential(store,m.id); console.log(`Demo merchant ${m.business_name}: id=${m.id} key_id=${cred.key_id} secret=${secret} (dev only)`); } console.log('Seed complete.'); })().catch(e=>{console.error(e);process.exit(1);});
