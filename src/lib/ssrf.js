'use strict';
const dns=require('dns').promises; const net=require('net'); const cfg=require('../config');
function isPrivateIp(ip){ if(net.isIP(ip)===4){ const p=ip.split('.').map(Number); return p[0]===10||p[0]===127||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===192&&p[1]===168)||(p[0]===169&&p[1]===254)||p[0]===0; } return ip==='::1'||ip.toLowerCase().startsWith('fe80')||ip.toLowerCase().startsWith('fc')||ip.toLowerCase().startsWith('fd'); }
async function validateWebhookUrl(urlStr){ let u; try{ u=new URL(urlStr); }catch{ return {ok:false,error:'invalid_url'}; }
  if(u.protocol==='https:'){} else if(u.protocol==='http:'&&cfg.allowHttpWebhooks){} else return {ok:false,error:'https_required'};
  if(u.hostname==='169.254.169.254') return {ok:false,error:'blocked_metadata_ip'};
  // Localhost names are allowed only for local http tests.
  if(!(cfg.allowHttpWebhooks&&u.protocol==='http:')){
    try{ const addrs=await dns.lookup(u.hostname,{all:true}); for(const a of addrs) if(isPrivateIp(a.address)) return {ok:false,error:'private_ip_blocked'}; }catch{ /* DNS failure will surface at delivery; do not block config on transient DNS */ }
  }
  return {ok:true,url:u.toString()};
}
module.exports={validateWebhookUrl,isPrivateIp};
