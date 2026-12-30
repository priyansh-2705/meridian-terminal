// Offline shell only. Never cache portfolio, quotes, account data or API calls.
const version="meridian-static-v1";
const assets=["/meridian.svg","/offline.html","/meridian-192.png","/meridian-512.png"];
self.addEventListener("install",e=>e.waitUntil(caches.open(version).then(c=>c.addAll(assets))));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("meridian-static-")&&k!==version).map(k=>caches.delete(k))))));
self.addEventListener("fetch",e=>{
 const u=new URL(e.request.url);
 if(u.origin!==location.origin||e.request.method!=="GET"||u.pathname.startsWith("/api/"))return;
 if(e.request.mode==="navigate")e.respondWith(fetch(e.request).catch(()=>caches.match("/offline.html")));
 else if(assets.includes(u.pathname)||/^\/marks\/\d+\.webp$/.test(u.pathname))e.respondWith(caches.open(version).then(async c=>{
 const hit=await c.match(e.request);if(hit)return hit;
 const res=await fetch(e.request);if(res.ok)await c.put(e.request,res.clone());return res;
 }));
});