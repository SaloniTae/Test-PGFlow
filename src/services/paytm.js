'use strict';
// PRESERVED mechanism from the original server.js: GET {base}/order/status?JsonData={"MID":..,"ORDERID":..}
// Response fields: STATUS ("TXN_SUCCESS"), TXNAMOUNT (rupees string), TXNID. No merchant key, no checksum — none exists in this integration.
const axios=require('axios'); const cfg=require('../config');
async function verifyTransaction({mid,orderId},opts={}){
  const base=opts.url||cfg.paytmVerifyUrl; const started=Date.now();
  const paytmParams={MID:mid,ORDERID:orderId};
  const url=`${base}?JsonData=${encodeURIComponent(JSON.stringify(paytmParams))}`;
  const res=await axios.get(url,{timeout:opts.timeout||10000});
  const d=res.data||{}; const latencyMs=Date.now()-started;
  const amountPaise=d.TXNAMOUNT!=null?Math.round(parseFloat(d.TXNAMOUNT)*100):null;
  return {status:d.STATUS||null,amountPaise,txnId:d.TXNID||null,currency:d.CURRENCY||'INR',raw:d,latencyMs};
}
module.exports={verifyTransaction};
