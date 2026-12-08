'use strict';
// Per-order QR PNG cache with in-flight coalescing: an order's QR never changes, so it is
// rendered exactly once — concurrent requests await the same render instead of each starting one.
const { styledQrPng } = require('./qrstyle');
const cache = new Map(); // order_id -> Promise<Buffer>
function getQrPng(orderId, upiString) {
  let p = cache.get(orderId);
  if (!p) {
    if (cache.size > 500) cache.clear();
    p = styledQrPng(upiString, 1024).catch(e => { cache.delete(orderId); throw e; });
    cache.set(orderId, p);
  }
  return p;
}
module.exports = { getQrPng };
