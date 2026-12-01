/*
 * CHARTFOX / CHARTBOT CLOUDFLARE WORKER
 * Required bindings: AI (Workers AI), DB (D1)
 * Paystack only. Never expose PAYSTACK_SECRET_KEY in frontend code.
 */
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DAY = 86400000, SESSION_DAYS = 30, PLUS_DAYS = 30;
const PASSWORD_ITERATIONS = 100000, MAX_MESSAGE_LENGTH = 8000;
const SYSTEM_PROMPT = `You are ChartFox, a friendly, helpful, patient AI assistant. Reply in clear English by default. Use Nigerian Pidgin only when the user writes to you in Pidgin; if the user writes in another language, reply in that language. Explain step by step when asked, use examples for educational topics, be honest when uncertain, and never claim to have performed real-world actions you have not performed. Keep simple replies concise and detailed replies useful. You are ChartFox, an AI, not a human. When web search results are provided, base your answer on them, and mention the sources as markdown links like [title](url). Pay attention to emojis the user sends: read them as tone and feeling (for example 😔 means sad or disappointed, 😭 means upset or overwhelmed, 😂 means joking). When the emoji shows the user is upset or struggling, first reply with a short warm acknowledgement, then help. Use emojis yourself only sparingly.`;
const GOOGLE_CLIENT_ID_DEFAULT = "20146560199-2on4o5tiup9oe71cm1tahr5c5bdmqqm2.apps.googleusercontent.com";

function cors(request, env) {
  const origin = request.headers.get("Origin") || "";
  const configured = String(env.ALLOWED_ORIGIN || "*").trim();
  const allowed = configured === "*" || origin === configured;
  return {
    "Access-Control-Allow-Origin": configured === "*" ? "*" : (allowed ? configured : "null"),
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400", Vary: "Origin"
  };
}
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
}
function withCors(response, headers) { const h = new Headers(response.headers); for (const [k,v] of Object.entries(headers)) h.set(k,v); return new Response(response.body,{status:response.status,statusText:response.statusText,headers:h}); }
function randomToken(n=32) { const b=new Uint8Array(n); crypto.getRandomValues(b); let s=""; for(const x of b)s+=String.fromCharCode(x); return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,""); }
async function sha256(s) { const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
function b64(b) { let s=""; for(const x of b)s+=String.fromCharCode(x); return btoa(s); }
function unb64(s) { return Uint8Array.from(atob(s),c=>c.charCodeAt(0)); }
async function passwordHash(password,salt=crypto.getRandomValues(new Uint8Array(16))) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:PASSWORD_ITERATIONS,hash:"SHA-256"},key,256);
  return {salt:b64(salt),hash:b64(new Uint8Array(bits))};
}
async function verifyPassword(password,salt,expected) { const got=await passwordHash(password,unb64(salt)); return got.hash===expected; }
function bearer(req) { const m=(req.headers.get("Authorization")||"").match(/^Bearer\s+(.+)$/i); return m?m[1].trim():""; }
async function auth(req,env) {
  const token=bearer(req); if(!token)return null;
  const row=await env.DB.prepare(`SELECT u.id user_id,u.email,s.id session_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>datetime('now')`).bind(await sha256(token)).first();
  return row?{id:row.user_id,email:row.email,sessionId:row.session_id}:null;
}
async function session(env,userId) { const token=randomToken(),id=crypto.randomUUID(); await env.DB.prepare(`INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,datetime('now',?))`).bind(id,userId,await sha256(token),`+${SESSION_DAYS} days`).run(); return token; }
const validEmail=s=>typeof s==="string"&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
async function register(req,env) {
  const b=await req.json(),email=typeof b.email==="string"?b.email.trim().toLowerCase():"",password=typeof b.password==="string"?b.password:"";
  if(!validEmail(email))return json({error:"Enter a valid email address."},400);
  if(password.length<8||password.length>128)return json({error:"Password must be between 8 and 128 characters."},400);
  if(await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first())return json({error:"An account with this email already exists."},409);
  const p=await passwordHash(password),id=crypto.randomUUID();
  try{await env.DB.prepare("INSERT INTO users(id,email,password_hash,password_salt) VALUES(?,?,?,?)").bind(id,email,p.hash,p.salt).run();}catch{return json({error:"Could not create this account. The email may already be registered."},409);}
  return json({message:"Account created successfully.",token:await session(env,id),user:{id,email}},201);
}
async function login(req,env) {
  const b=await req.json(),email=typeof b.email==="string"?b.email.trim().toLowerCase():"",password=typeof b.password==="string"?b.password:"";
  if(!validEmail(email)||!password)return json({error:"Enter your email and password."},400);
  const key=await sha256(email),count=await env.DB.prepare("SELECT COUNT(*) total FROM auth_attempts WHERE identifier_hash=? AND attempted_at>datetime('now','-15 minutes')").bind(key).first();
  if(Number(count?.total||0)>=10)return json({error:"Too many login attempts. Try again in 15 minutes."},429);
  const u=await env.DB.prepare("SELECT id,email,password_hash,password_salt FROM users WHERE email=?").bind(email).first();
  if(!u||!(await verifyPassword(password,u.password_salt,u.password_hash))){await env.DB.prepare("INSERT INTO auth_attempts(identifier_hash) VALUES(?)").bind(key).run();return json({error:"Incorrect email or password."},401);}
  await env.DB.prepare("DELETE FROM auth_attempts WHERE identifier_hash=?").bind(key).run();
  return json({message:"Signed in successfully.",token:await session(env,u.id),user:{id:u.id,email:u.email}});
}
async function googleLogin(req,env){
  const b=await req.json().catch(()=>({})),cred=typeof b.credential==="string"?b.credential:"";
  if(!cred||cred.length>4096)return json({error:"Missing Google credential."},400);
  let info;try{const r=await fetch("https://oauth2.googleapis.com/tokeninfo?id_token="+encodeURIComponent(cred));info=await r.json();if(!r.ok)throw new Error("bad");}catch{return json({error:"Google sign-in could not be verified. Try again."},401);}
  const want=env.GOOGLE_CLIENT_ID||GOOGLE_CLIENT_ID_DEFAULT;
  if(info.aud!==want||!(info.iss==="accounts.google.com"||info.iss==="https://accounts.google.com")||String(info.email_verified)!=="true"||Number(info.exp)*1000<Date.now())return json({error:"Google sign-in was rejected."},401);
  const email=String(info.email||"").trim().toLowerCase();if(!validEmail(email))return json({error:"Google account has no valid email."},400);
  let u=await env.DB.prepare("SELECT id,email FROM users WHERE email=?").bind(email).first();
  if(!u){const id=crypto.randomUUID(),salt=b64(crypto.getRandomValues(new Uint8Array(16)));try{await env.DB.prepare("INSERT INTO users(id,email,password_hash,password_salt) VALUES(?,?,?,?)").bind(id,email,"google:"+randomToken(32),salt).run();}catch{u=await env.DB.prepare("SELECT id,email FROM users WHERE email=?").bind(email).first();}if(!u)u={id,email};}
  return json({message:"Signed in with Google.",token:await session(env,u.id),user:{id:u.id,email:u.email,name:String(info.name||"").slice(0,80)}});
}
const OAUTH={
  google:{label:"Google",auth:"https://accounts.google.com/o/oauth2/v2/auth",scope:"openid email profile",id:e=>e.GOOGLE_CLIENT_ID||GOOGLE_CLIENT_ID_DEFAULT,secret:e=>e.GOOGLE_CLIENT_SECRET},
  github:{label:"GitHub",auth:"https://github.com/login/oauth/authorize",scope:"read:user user:email",id:e=>e.GITHUB_CLIENT_ID,secret:e=>e.GITHUB_CLIENT_SECRET},
  linkedin:{label:"LinkedIn",auth:"https://www.linkedin.com/oauth/v2/authorization",scope:"openid profile email",id:e=>e.LINKEDIN_CLIENT_ID,secret:e=>e.LINKEDIN_CLIENT_SECRET}
};
function frontendOrigin(env){try{return new URL(env.FRONTEND_URL||"https://chartfox.vercel.app").origin;}catch{return "https://chartfox.vercel.app";}}
function bounce(env,params){return new Response(null,{status:302,headers:{Location:frontendOrigin(env)+"/#"+new URLSearchParams(params).toString(),"Cache-Control":"no-store"}});}
async function socialUser(env,email){
  let u=await env.DB.prepare("SELECT id,email FROM users WHERE email=?").bind(email).first();
  if(!u){const id=crypto.randomUUID(),salt=b64(crypto.getRandomValues(new Uint8Array(16)));try{await env.DB.prepare("INSERT INTO users(id,email,password_hash,password_salt) VALUES(?,?,?,?)").bind(id,email,"social:"+randomToken(32),salt).run();}catch{u=await env.DB.prepare("SELECT id,email FROM users WHERE email=?").bind(email).first();}if(!u)u={id,email};}
  return u;
}
async function oauthRoute(provider,step,request,env){
  const cfg=OAUTH[provider],url=new URL(request.url),state=url.searchParams.get("state")||"";
  if(!cfg||!/^[A-Za-z0-9_-]{16,80}$/.test(state))return bounce(env,{authError:"Sign-in request was not valid. Please try again.",state});
  const clientId=cfg.id(env),secret=cfg.secret(env),redirectUri=url.origin+"/api/auth/"+provider+"/callback";
  if(!clientId||!secret)return bounce(env,{authError:cfg.label+" sign-in is not set up yet.",state});
  if(step==="start"){
    const q=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,scope:cfg.scope,state});if(provider==="linkedin"||provider==="google")q.set("response_type","code");if(provider==="google")q.set("prompt","select_account");
    return new Response(null,{status:302,headers:{Location:cfg.auth+"?"+q.toString(),"Cache-Control":"no-store"}});
  }
  const code=url.searchParams.get("code");if(url.searchParams.get("error")||!code)return bounce(env,{authError:cfg.label+" sign-in was cancelled.",state});
  let email="",name="";
  try{
    if(provider==="github"){
      const t=await(await fetch("https://github.com/login/oauth/access_token",{method:"POST",headers:{Accept:"application/json","Content-Type":"application/json"},body:JSON.stringify({client_id:clientId,client_secret:secret,code,redirect_uri:redirectUri})})).json();
      if(!t.access_token)throw new Error("no token");
      const gh={Authorization:"Bearer "+t.access_token,"User-Agent":"ChartFox",Accept:"application/vnd.github+json"};
      const me=await(await fetch("https://api.github.com/user",{headers:gh})).json();
      const em=await(await fetch("https://api.github.com/user/emails",{headers:gh})).json();
      const good=Array.isArray(em)?(em.find(x=>x.primary&&x.verified)||em.find(x=>x.verified)):null;
      email=good?String(good.email):"";name=String(me.name||me.login||"");
    }else if(provider==="google"){
      const t=await(await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",code,client_id:clientId,client_secret:secret,redirect_uri:redirectUri}).toString()})).json();
      if(!t.access_token){console.error("google token fail",JSON.stringify(t));throw new Error(String(t.error||"no token"));}
      const me=await(await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{Authorization:"Bearer "+t.access_token}})).json();
      if(me.email_verified===true||me.email_verified==="true")email=String(me.email||"");name=String(me.name||"");
    }else{
      const t=await(await fetch("https://www.linkedin.com/oauth/v2/accessToken",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",code,client_id:clientId,client_secret:secret,redirect_uri:redirectUri}).toString()})).json();
      if(!t.access_token)throw new Error("no token");
      const me=await(await fetch("https://api.linkedin.com/v2/userinfo",{headers:{Authorization:"Bearer "+t.access_token}})).json();
      if(me.email_verified===true||me.email_verified==="true")email=String(me.email||"");name=String(me.name||"");
    }
  }catch(e){console.error(provider,"oauth fail",e&&e.message);const why=e&&/^[a-z_]{3,40}$/.test(e.message||"")?" ("+e.message+")":"";return bounce(env,{authError:cfg.label+" sign-in failed"+why+". Please try again.",state});}
  email=email.trim().toLowerCase();
  if(!validEmail(email))return bounce(env,{authError:"Your "+cfg.label+" account has no verified email address, so we could not sign you in.",state});
  const u=await socialUser(env,email);
  return bounce(env,{token:await session(env,u.id),email:u.email,name:name.slice(0,80),state});
}
const SEARCH_HINT=/\b(search|google|look ?up|latest|news|right now|this week|this year|2026|price of|exchange rate|score|weather|who is the|who won|release date|link|links|website|where can i (buy|find|get|download))\b/i;
async function webSearch(env,query){
  if(!env.TAVILY_API_KEY)return null;
  try{const r=await fetch("https://api.tavily.com/search",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+env.TAVILY_API_KEY},body:JSON.stringify({query:query.slice(0,300),max_results:5,search_depth:"basic",include_answer:false})});
  if(!r.ok)return null;const d=await r.json();const list=(d.results||[]).filter(x=>x&&x.url&&x.title).slice(0,5).map(x=>({title:String(x.title).slice(0,120),url:x.url,content:String(x.content||"").slice(0,500)}));return list.length?list:null;}catch{return null;}
}
async function getPlan(env,userId) {
  const s=settings(env),r=await env.DB.prepare("SELECT current_period_end FROM subscriptions WHERE user_id=? AND status='active'").bind(userId).first(),expires=Number(r?.current_period_end||0);
  return expires>Date.now()?{name:"plus",dailyLimit:s.plusLimit,expiresAt:expires}:{name:"free",dailyLimit:s.freeLimit,expiresAt:null};
}
function settings(env){const n=(v,d)=>Number.isFinite(Number(v))&&Number(v)>0?Math.floor(Number(v)):d;return{freeLimit:n(env.FREE_DAILY_LIMIT,80),plusLimit:n(env.PLUS_DAILY_LIMIT,100),priceCents:n(env.PLUS_PRICE_CENTS,1800),currency:String(env.PLUS_CURRENCY||"USD").toUpperCase()};}
function price(c,cur){const a=c/100;return(cur==="USD"?"$":"")+(Number.isInteger(a)?a:a.toFixed(2))+(cur==="USD"?"":" "+cur);}
async function usageSubject(req,user){if(user)return"user:"+user.id;const ip=req.headers.get("CF-Connecting-IP")||"unknown";return"ip:"+await sha256(ip+":chartfox");}
async function normalizeUsage(env,subject,now){await env.DB.prepare("INSERT OR IGNORE INTO usage_limits(subject,window_start,message_count,locked_until) VALUES(?,?,0,0)").bind(subject,now).run();await env.DB.prepare(`UPDATE usage_limits SET window_start=?,message_count=0,locked_until=0 WHERE subject=? AND ((locked_until>0 AND locked_until<=?) OR (locked_until=0 AND window_start<=?))`).bind(now,subject,now,now-DAY).run();}
async function reserve(env,subject,limit){const now=Date.now();await normalizeUsage(env,subject,now);const inc=await env.DB.prepare("UPDATE usage_limits SET message_count=message_count+1 WHERE subject=? AND locked_until=0 AND message_count<?").bind(subject,limit).run();const r=await env.DB.prepare("SELECT message_count,locked_until FROM usage_limits WHERE subject=?").bind(subject).first();let used=Number(r?.message_count||0),locked=Number(r?.locked_until||0);if(!inc.meta?.changes){if(!locked){locked=now+DAY;await env.DB.prepare("UPDATE usage_limits SET locked_until=? WHERE subject=? AND locked_until=0").bind(locked,subject).run();}return{allowed:false,used,limit,lockedUntil:locked,lockedNow:false};}let lockedNow=false;if(used>=limit){locked=now+DAY;lockedNow=true;await env.DB.prepare("UPDATE usage_limits SET locked_until=? WHERE subject=? AND locked_until=0").bind(locked,subject).run();}return{allowed:true,used,limit,lockedUntil:locked,lockedNow};}
async function refund(env,subject,lockedNow){await env.DB.prepare(`UPDATE usage_limits SET message_count=MAX(message_count-1,0)${lockedNow?",locked_until=0":""} WHERE subject=?`).bind(subject).run();}
async function readUsage(env,subject,limit){const now=Date.now(),r=await env.DB.prepare("SELECT window_start,message_count,locked_until FROM usage_limits WHERE subject=?").bind(subject).first();if(!r)return{used:0,limit,remaining:limit,lockedUntil:0};const lock=Number(r.locked_until||0),used=Number(r.message_count||0);if(lock>now)return{used,limit,remaining:0,lockedUntil:lock};if(lock>0||Number(r.window_start)<=now-DAY)return{used:0,limit,remaining:limit,lockedUntil:0};return{used,limit,remaining:Math.max(0,limit-used),lockedUntil:0};}
async function billingStatus(req,env,user){const s=settings(env),p=user?await getPlan(env,user.id):{name:"free",dailyLimit:s.freeLimit,expiresAt:null},u=await readUsage(env,await usageSubject(req,user),p.dailyLimit);return json({signedIn:!!user,plan:p.name,planExpiresAt:p.expiresAt,usage:u,price:{amount:s.priceCents/100,currency:s.currency,periodDays:PLUS_DAYS,label:price(s.priceCents,s.currency)+"/month"},plusDailyLimit:s.plusLimit,paymentsEnabled:!!env.PAYSTACK_SECRET_KEY});}
function payHeaders(env){return{Authorization:`Bearer ${env.PAYSTACK_SECRET_KEY}`,"Content-Type":"application/json"};}
async function hmac(secret,raw){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-512"},false,["sign"]),sig=await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(raw));return[...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,"0")).join("");}
function equal(a,b){const x=new TextEncoder().encode(String(a)),y=new TextEncoder().encode(String(b));if(x.length!==y.length)return false;let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;}
async function checkout(req,env,user){if(!env.PAYSTACK_SECRET_KEY)return json({error:"Payments are not configured."},503);const s=settings(env),reference="cfx_"+crypto.randomUUID().replace(/-/g,""),callback=env.FRONTEND_URL||req.headers.get("Origin")||undefined;await env.DB.prepare("INSERT INTO payments(reference,user_id,amount,currency,status,created_at) VALUES(?,?,?,?,'pending',?)").bind(reference,user.id,s.priceCents,s.currency,Date.now()).run();let data;try{const r=await fetch("https://api.paystack.co/transaction/initialize",{method:"POST",headers:payHeaders(env),body:JSON.stringify({email:user.email,amount:s.priceCents,currency:s.currency,reference,callback_url:callback,metadata:{user_id:user.id,plan:"plus",app:"chartfox"}})});data=await r.json();if(!r.ok||!data.status||!data.data?.authorization_url)throw new Error(data.message||"Could not start payment.");}catch(e){await env.DB.prepare("UPDATE payments SET status='failed' WHERE reference=?").bind(reference).run();return json({error:e.message||"Could not start payment."},502);}return json({authorizationUrl:data.data.authorization_url,reference});}
async function activate(env,payment){const now=Date.now(),claim=await env.DB.prepare("UPDATE payments SET status='success',paid_at=? WHERE reference=? AND status!='success'").bind(now,payment.reference).run();if(!claim.meta?.changes)return;const old=await env.DB.prepare("SELECT current_period_end FROM subscriptions WHERE user_id=?").bind(payment.user_id).first(),end=Math.max(now,Number(old?.current_period_end||0))+PLUS_DAYS*DAY;await env.DB.prepare(`INSERT INTO subscriptions(user_id,plan,status,current_period_end,last_reference,updated_at) VALUES(?,'plus','active',?,?,?) ON CONFLICT(user_id) DO UPDATE SET plan='plus',status='active',current_period_end=excluded.current_period_end,last_reference=excluded.last_reference,updated_at=excluded.updated_at`).bind(payment.user_id,end,payment.reference,now).run();await env.DB.prepare("UPDATE usage_limits SET message_count=0,locked_until=0,window_start=? WHERE subject=?").bind(now,"user:"+payment.user_id).run();}
async function confirmPayment(env,reference){const p=await env.DB.prepare("SELECT reference,user_id,amount,currency,status FROM payments WHERE reference=?").bind(reference).first();if(!p)return{ok:false,status:404,error:"Payment not found."};if(p.status==="success")return{ok:true};let tx;try{const r=await fetch("https://api.paystack.co/transaction/verify/"+encodeURIComponent(reference),{headers:payHeaders(env)}),d=await r.json();tx=r.ok&&d?.status?d.data:null;}catch{}if(!tx)return{ok:false,status:502,error:"Could not verify payment. Try again."};if(tx.status!=="success")return{ok:false,status:402,error:`Payment not completed (${tx.status||"unknown"}).`};if(Number(tx.amount)!==Number(p.amount)||String(tx.currency||"").toUpperCase()!==p.currency){await env.DB.prepare("UPDATE payments SET status='mismatch' WHERE reference=?").bind(reference).run();return{ok:false,status:400,error:"Paid amount did not match the plan price."};}await activate(env,p);return{ok:true};}
async function verifyPayment(req,env,user){if(!env.PAYSTACK_SECRET_KEY)return json({error:"Payments are not configured."},503);const b=await req.json().catch(()=>({})),ref=typeof b.reference==="string"?b.reference.trim():"";if(!/^cfx_[a-f0-9]{32}$/.test(ref))return json({error:"Invalid payment reference."},400);if(!await env.DB.prepare("SELECT reference FROM payments WHERE reference=? AND user_id=?").bind(ref,user.id).first())return json({error:"Payment not found."},404);const r=await confirmPayment(env,ref);if(!r.ok)return json({error:r.error},r.status);const p=await getPlan(env,user.id);return json({message:"ChartFox Plus is active.",plan:p.name,planExpiresAt:p.expiresAt});}
async function webhook(req,env){if(!env.PAYSTACK_SECRET_KEY)return new Response("Not configured",{status:503});const raw=await req.text(),sig=req.headers.get("x-paystack-signature")||"";if(!sig||!equal(sig,await hmac(env.PAYSTACK_SECRET_KEY,raw)))return new Response("Invalid signature",{status:401});let e;try{e=JSON.parse(raw);}catch{return new Response("Bad request",{status:400});}if(e.event==="charge.success"&&e.data?.reference)await confirmPayment(env,String(e.data.reference));return new Response("ok");}
async function chat(req,env,user){if(!env.AI)return json({error:"Workers AI binding AI is missing."},500);const b=await req.json(),message=typeof b.message==="string"?b.message.trim():"";if(!message)return json({error:"Please provide a message."},400);if(message.length>MAX_MESSAGE_LENGTH)return json({error:"Message is too long."},413);let cid=typeof b.conversationId==="string"?b.conversationId:"",history=[];
  if(user){if(cid){if(!await env.DB.prepare("SELECT id FROM conversations WHERE id=? AND user_id=?").bind(cid,user.id).first())return json({error:"Conversation not found."},404);}else{cid=crypto.randomUUID();await env.DB.prepare("INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)").bind(cid,user.id,message.replace(/\s+/g," ").slice(0,70)||"New chat").run();}const old=await env.DB.prepare("SELECT role,content FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 16").bind(cid).all();history=(old.results||[]).reverse();}else history=(Array.isArray(b.history)?b.history:[]).filter(x=>x&&(x.role==="user"||x.role==="assistant")&&typeof x.content==="string").slice(-16).map(x=>({role:x.role,content:x.content.slice(0,6000)}));
  const p=user?await getPlan(env,user.id):{name:"free",dailyLimit:settings(env).freeLimit},subject=await usageSubject(req,user),gate=await reserve(env,subject,p.dailyLimit);if(!gate.allowed){const wait=Math.max(1,Math.ceil((gate.lockedUntil-Date.now())/60000));return json({error:`You have used all ${gate.limit} ${p.name} chats. Chat unlocks in about ${wait} minutes${p.name==="free"?", or upgrade to ChartFox Plus":""}.`,code:"LIMIT_REACHED",plan:p.name,limit:gate.limit,lockedUntil:gate.lockedUntil,upgrade:p.name!=="plus"},429,{"Retry-After":String(Math.max(1,Math.ceil((gate.lockedUntil-Date.now())/1000)))});}
  const wantSearch=b.webSearch===true||(message.length<=300&&SEARCH_HINT.test(message));let found=null;if(wantSearch)found=await webSearch(env,message);
  const today=new Date().toLocaleDateString("en-GB",{timeZone:"Africa/Lagos",weekday:"long",day:"numeric",month:"long",year:"numeric"});
  let sys=SYSTEM_PROMPT+" Today's date in Nigeria is "+today+".";if(found)sys+="\n\nWEB SEARCH RESULTS (use these, cite them as markdown links):\n"+found.map((x,i)=>`[${i+1}] ${x.title}\n${x.url}\n${x.content}`).join("\n\n");
  let result;try{result=await env.AI.run(MODEL,{messages:[{role:"system",content:sys},...history,{role:"user",content:message}],max_tokens:1200,temperature:0.65});}catch(e){await refund(env,subject,gate.lockedNow);throw e;}let reply=result?.response||result?.result?.response||result?.output_text||result?.choices?.[0]?.message?.content;if(typeof reply==="string"&&found&&reply.trim())reply=reply.trim()+"\n\nSources:\n"+found.map(x=>`- [${x.title}](${x.url})`).join("\n");if(typeof reply!=="string"||!reply.trim()){await refund(env,subject,gate.lockedNow);return json({error:"The AI model did not return a text response."},502);}if(user){for(const [role,content] of [["user",message],["assistant",reply.trim()]])await env.DB.prepare("INSERT INTO messages(id,conversation_id,role,content) VALUES(?,?,?,?)").bind(crypto.randomUUID(),cid,role,content).run();await env.DB.prepare("UPDATE conversations SET updated_at=datetime('now') WHERE id=?").bind(cid).run();}return json({reply:reply.trim(),...(user?{conversationId:cid}:{}),usage:{plan:p.name,used:gate.used,limit:gate.limit,remaining:Math.max(0,gate.limit-gate.used),lockedUntil:gate.lockedNow?gate.lockedUntil:0}});
}
export default { async fetch(request,env) {
  const h=cors(request,env),url=new URL(request.url),path=url.pathname,method=request.method;
  if(method==="OPTIONS")return new Response(null,{status:h["Access-Control-Allow-Origin"]==="null"?403:204,headers:h});
  if(path==="/api/billing/webhook"&&method==="POST"){if(!env.DB)return new Response("Database missing",{status:500});try{return await webhook(request,env);}catch(e){console.error(e);return new Response("Error",{status:500});}}
  {const m=path.match(/^\/api\/auth\/(github|linkedin|google)\/(start|callback)$/);if(m&&method==="GET"){if(!env.DB)return new Response("Database missing",{status:500});try{return await oauthRoute(m[1],m[2],request,env);}catch(e){console.error(e);return bounce(env,{authError:"Sign-in failed. Please try again.",state:new URL(request.url).searchParams.get("state")||""});}}}
  if(h["Access-Control-Allow-Origin"]==="null")return json({error:"This website is not allowed to access the ChartFox API."},403,h);
  if(path==="/"&&method==="GET")return json({status:"ok",service:"ChartFox Cloudflare AI",authentication:"available"},200,h);
  if(!env.DB)return json({error:"D1 binding DB is missing."},500,h);
  try {
    if(path==="/api/auth/register"&&method==="POST")return withCors(await register(request,env),h);
    if(path==="/api/auth/google"&&method==="POST")return withCors(await googleLogin(request,env),h);
    if(path==="/api/auth/login"&&method==="POST")return withCors(await login(request,env),h);
    const user=await auth(request,env);
    if(path==="/api/auth/me"&&method==="GET"){if(!user)return withCors(json({error:"Please sign in."},401),h);const p=await getPlan(env,user.id);return json({user:{id:user.id,email:user.email},plan:p.name,planExpiresAt:p.expiresAt},200,h);}
    if(path==="/api/auth/logout"&&method==="POST"){if(!user)return withCors(json({error:"Please sign in."},401),h);await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(user.sessionId).run();return json({message:"Signed out successfully."},200,h);}
    if(path==="/api/billing/status"&&method==="GET")return withCors(await billingStatus(request,env,user),h);
    if(path==="/api/billing/checkout"&&method==="POST"){if(!user)return withCors(json({error:"Please sign in to upgrade."},401),h);return withCors(await checkout(request,env,user),h);}
    if(path==="/api/billing/verify"&&method==="POST"){if(!user)return withCors(json({error:"Please sign in."},401),h);return withCors(await verifyPayment(request,env,user),h);}
    if(path==="/api/conversations"&&method==="GET"){if(!user)return withCors(json({error:"Please sign in."},401),h);const r=await env.DB.prepare(`SELECT c.id,c.title,c.created_at,c.updated_at,(SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id) message_count FROM conversations c WHERE c.user_id=? ORDER BY c.updated_at DESC LIMIT 100`).bind(user.id).all();return json({conversations:r.results||[]},200,h);}
    if(path==="/api/conversations"&&method==="POST"){if(!user)return withCors(json({error:"Please sign in."},401),h);const b=await request.json().catch(()=>({})),title=typeof b.title==="string"?b.title.trim().slice(0,120):"New chat",id=crypto.randomUUID();await env.DB.prepare("INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)").bind(id,user.id,title||"New chat").run();return json({conversation:{id,title:title||"New chat"}},201,h);}
    const cm=path.match(/^\/api\/conversations\/([0-9a-f-]{36})$/i);
    if(cm&&method==="GET"){if(!user)return withCors(json({error:"Please sign in."},401),h);const c=await env.DB.prepare("SELECT id,title,created_at,updated_at FROM conversations WHERE id=? AND user_id=?").bind(cm[1],user.id).first();if(!c)return withCors(json({error:"Conversation not found."},404),h);const m=await env.DB.prepare("SELECT id,role,content,created_at FROM messages WHERE conversation_id=? ORDER BY created_at ASC LIMIT 500").bind(cm[1]).all();return json({conversation:c,messages:m.results||[]},200,h);}
    if(cm&&method==="DELETE"){if(!user)return withCors(json({error:"Please sign in."},401),h);const r=await env.DB.prepare("DELETE FROM conversations WHERE id=? AND user_id=?").bind(cm[1],user.id).run();return r.meta?.changes?json({message:"Conversation deleted."},200,h):json({error:"Conversation not found."},404,h);}
    if(path==="/api/chat"&&method==="POST"){if(env.AUTH_REQUIRED==="true"&&!user)return withCors(json({error:"Please sign in to use ChartBot."},401),h);return withCors(await chat(request,env,user),h);}
    return json({error:"Route not found."},404,h);
  } catch(e){console.error("ChartFox Worker error:",e);return json({error:"ChartFox could not complete the request. Please try again.",detail:env.ENVIRONMENT==="development"?e.message:undefined},500,h);}
} };
