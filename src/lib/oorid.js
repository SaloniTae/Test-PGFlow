'use strict';
const crypto=require('crypto');
const ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
// Cryptographically secure, unbiased via rejection sampling on random bytes.
function genOorId(nchars=13){
  let out='';
  while(out.length<nchars){
    const bytes=crypto.randomBytes(nchars*2);
    for(const b of bytes){ if(b<252){ out+=ALPHABET[b%36]; if(out.length===nchars) break; } }
  }
  return 'OOR'+out;
}
const isValidOorId=(id)=>typeof id==='string' && /^OOR[A-Z0-9]{13}$/.test(id);
module.exports={genOorId,isValidOorId};
