'use strict';
const crypto=require('crypto'); const {encrypt,sha256,hashPassword,newId}=require('../lib/crypto');
async function registerMerchant(store,{business_name,contact_name,contact_email,contact_phone,website_url,email,password,name}){
  const merchant=await store.createMerchant({business_name,contact_name,contact_email:contact_email||email,contact_phone,website_url});
  const user=await store.createMerchantUser({merchant_id:merchant.id,email:email||contact_email,password_hash:hashPassword(password),name:name||contact_name});
  return {merchant,user};
}
async function submitConfig(store,merchantId,{paytm_mid,upi_vpa,upi_display_name}){
  if(!paytm_mid||!upi_vpa||!upi_display_name){ const e=new Error('paytm_mid, upi_vpa and upi_display_name are required'); e.status=400; throw e; }
  return store.createConfig({merchant_id:merchantId,paytm_mid_enc:encrypt(paytm_mid),upi_vpa_enc:encrypt(upi_vpa),upi_display_name,status:'pending'});
}
async function approveConfig(store,configId,adminId){
  const c=await store.getConfigById(configId); if(!c) return null;
  for(const old of await store.listConfigs(c.merchant_id)) if(old.status==='active') await store.updateConfig(old.id,{status:'superseded'});
  return store.updateConfig(configId,{status:'active',reviewed_at:new Date().toISOString(),reviewed_by:adminId});
}
async function createCredential(store,merchantId){
  const key_id='oor_key_'+crypto.randomBytes(8).toString('hex'); const secret='oor_secret_'+crypto.randomBytes(24).toString('base64url');
  const cred=await store.createCredential({merchant_id:merchantId,key_id,secret_hash:sha256(secret),secret_enc:encrypt(secret)});
  return {cred,secret}; // secret returned ONCE, only hash (+ encrypted copy for HMAC verification) stored
}
module.exports={registerMerchant,submitConfig,approveConfig,createCredential};
