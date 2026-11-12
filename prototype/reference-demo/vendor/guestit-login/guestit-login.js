/* =====================================================================================================================
   Guestit passwordless login — standalone module (ADR-07, extracted from the Guestit CMS prototype on 2026-10-21)
   E-mail → one e-mail with a 6-digit code AND a sign-in link → (scope chooser) → your app. No passwords.

   What you get (window.GuestitLogin):
     init(options)            mount the gate: the app stays hidden until a session exists (resume or sign-in)
     signOut(everywhere)      end this session (or all of the user's sessions) and show the gate again
     current()                the current session or null · sessions() the user's live sessions · revoke(sid)
     stepUp(label, cb)        re-authentication with a fresh code (≤ 10 min) before a sensitive action
     openLink(token)          the confirm page of a sign-in link (GET shows, the button consumes — scanner-safe)
     sessionsSheet()          the "active sessions" dialog · setClock(iso|ms) / setClockSkew(ms) for tests
     server                   the API surface (request/verify/linkInfo/confirmLink/reportLink/resume/…) — the default
                              is an in-page SIMULATION (localStorage); pass options.server to bind your real backend
                              (SERVER_CONTRACT.md). The UI never changes between the two.
   Host adapter = options (see README.md): directory, scopes, brand, strings, onSignedIn, onSignedOut, onAudit, demo.
   Security notes: codes and link tokens are kept only as salted hashes; the hash here is a NON-cryptographic stand-in
   for the simulation — a real backend uses HMAC-SHA-256 and httpOnly cookies (ADR-07 § Security rules).
   ===================================================================================================================== */
(function(){
'use strict';
const CFG={codeTtl:10*60e3,linkTtl:15*60e3,maxAttempts:5,resendAfter:30e3,perEmail:{n:5,win:15*60e3},perClient:{n:20,win:15*60e3},idle:7*864e5,absolute:30*864e5,sendDelay:220,stepUpTtl:10*60e3};
const EMAIL_RX=/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i;
/* ---------- strings (NL default; override any key through options.strings) ---------- */
const STR_NL={
 greetingNight:'Goedenavond',greetingMorning:'Goedemorgen',greetingAfternoon:'Goedemiddag',greetingEvening:'Goedenavond',
 lead:'Log in met je e-mailadres. We sturen je een code — een wachtwoord heb je niet nodig.',emailLabel:'E-mailadres',emailPlaceholder:'naam@restaurant.nl',
 rememberTitle:'Dit apparaat onthouden',rememberOn:'30 dagen ingelogd blijven, of tot je uitlogt.',rememberOff:'Je wordt uitgelogd zodra je de browser sluit.',
 send:'Doorgaan met e-mail',sending:'Code versturen…',trust:'Je ontvangt een eenmalige code die 10 minuten geldig is. Niemand van {brand} of de helpdesk vraagt ooit om je code.',
 errEmpty:'Vul je e-mailadres in.',errInvalid:'Dit lijkt geen geldig e-mailadres. Bijvoorbeeld: naam@restaurant.nl',errRate:'Te veel inlogpogingen achter elkaar. Probeer het over {n} opnieuw.',minute:'minuut',minutes:'minuten',
 back:'Andere e-mail gebruiken',checkMail:'Check je e-mail',codeLead:'We hebben een code van 6 cijfers gestuurd naar {masked}. Je kunt ook op de knop in die e-mail klikken.',otpLabel:'Inlogcode van 6 cijfers',digit:'Cijfer {i} van 6',
 expiresIn:'Code verloopt over',resend:'Opnieuw sturen',resendIn:'Opnieuw sturen over 0:{s}',resendNow:'Code opnieuw sturen',resendNew:'Nieuwe code sturen',verify:'Inloggen',askNew:'Vraag een nieuwe code aan',
 hint:'Geen e-mail gezien? Kijk ook bij ongewenste e-mail. Hij komt namens {brand} van {sender}.',
 errAll6:'Vul alle 6 cijfers in.',errWrong:'Deze code klopt niet. Nog {n} poging{s}.',errLocked:'Te veel onjuiste pogingen. Deze code werkt niet meer — vraag een nieuwe code aan.',errVoid:'Deze code is niet meer geldig. Vraag een nieuwe code aan.',
 errUsed:'Deze {what} is al gebruikt. Vraag een nieuwe code aan.',errExpired:'Deze {what} is verlopen. Vraag een nieuwe code aan.',errLinkInvalid:'Deze link is niet geldig.',code:'code',link:'link',
 linkDead:'Deze link werkt niet meer',linkNew:'Nieuwe code aanvragen',linkTitle:'Inloggen bij {brand}',linkLead:'Je opent de inloglink voor {masked}. Klopt dit? Bevestig dan hieronder.',
 requested:'Aangevraagd',from:'Vanaf',location:'Locatie',linkGo:'Inloggen bij {brand}',notMe:'Was jij dit niet?',notMeBtn:'Dit was ik niet',notMeTail:'— dan maken we de link direct ongeldig.',
 notMeDone:'De inloglink is ongeldig gemaakt. Er is niemand ingelogd. Vraag alleen een nieuwe code aan als je zelf wilt inloggen.',
 scopeTitle:'Waar werk je vandaag?',scopeLead:'Je kunt altijd wisselen via de balk bovenaan.',scopeGo:'Verder',scopeGoTo:'Verder naar {name}',lastUsed:'Laatst gebruikt',
 foot:'Inloggen zonder wachtwoord · Beveiligd met eenmalige codes',poweredBy:'powered by guestit.nl',
 ovStep2:'Stap 2 van 2',ovCodeH:'Eén code. Geen wachtwoord.',ovCodeP:'Open de e-mail op je telefoon of computer en typ de code hier over — of klik op de knop in de e-mail.',chipOnce:'Eenmalig',chip10:'10 minuten',chip15:'15 minuten',chip5:'5 pogingen',
 ovLinkK:'Inloglink',ovLinkH:'Nog één bevestiging.',ovLinkP:'Zo kan geen beveiligingsscanner in je mailbox de link per ongeluk gebruiken.',
 ovInK:'Ingelogd',ovInH:'Welkom terug{name}.',ovDoneP:'Je omgeving wordt geopend…',ovScopeP:'Je bent veilig ingelogd. Kies waar je vandaag aan werkt.',
 ovHomeH:'Elke reservering, elke vestiging. Eén plek.',ovHomeP:'Reserveringen, tafels en gasten — overal tegelijk goed.',
 welcome:'Welkom, {name}',signedOut:'Je bent uitgelogd.',signedOutAll:'Je bent op alle apparaten uitgelogd.',
 nExpired:'Je sessie is verlopen. Log opnieuw in.',nRevoked:'Je bent op dit apparaat uitgelogd.',nReuse:'Uit veiligheid zijn je sessies beëindigd (een oud inlogtoken werd opnieuw gebruikt). Log opnieuw in.',
 newCodeSent:'Nieuwe code verstuurd — de vorige code werkt niet meer',
 sessionsTitle:'Actieve sessies',sessionsLead:'Waar je nu bent ingelogd. Een sessie verloopt na 7 dagen zonder gebruik en altijd na 30 dagen.',device:'Apparaat',signedIn:'Ingelogd',lastSeen:'Laatst actief',thisDevice:'dit apparaat',viaLink:'via inloglink',viaCode:'via code',remembered:'onthouden',
 none:'Geen actieve sessies gevonden.',close:'Sluiten',signOutAll:'Overal uitloggen',signOut:'Uitloggen',sessionEnded:'Sessie beëindigd',
 suLabel:'Extra bevestiging',suTitle:'Bevestig met een nieuwe code',suLead:'{label} is een gevoelige wijziging. We stuurden een code naar {masked}; daarna hoef je dit 10 minuten niet opnieuw te doen.',suField:'Code uit de e-mail',suPlaceholder:'6 cijfers',suCancel:'Annuleren',suConfirm:'Bevestigen',
 suExpired:'De code is verlopen — probeer het opnieuw',suLocked:'Te veel onjuiste pogingen — vraag een nieuwe code aan',suWrong:'Deze code klopt niet',
 mailSim:'Simulatie',mailBox:'Demo-mailbox',mailOpen:'Demo-mailbox openen',mailMin:'Demo-mailbox inklappen',mailPeek:'Nieuwe e-mail: Inloggen bij {brand} · openen',mailEmpty:'Nog geen e-mail. In het echte product komt de e-mail in je eigen inbox; hier zie je hem als demonstratie.',
 mailNoneSubj:'Geen e-mail verstuurd',mailNone:'Dit adres heeft geen account, dus er gaat niets de deur uit. Het inlogscherm reageert bewust precies hetzelfde als bij een bestaand account — zo kan niemand nagaan welke adressen bestaan.',
 mailFrom:'Van',mailTo:'Aan',mailSubj:'Inloggen bij {brand}',mailHi:'Hoi {name}, je inlogcode is:',mailBtn:'Inloggen bij {brand}',mailSmall:'Aangevraagd vanaf {device} · {location}.<br>De code is 10 minuten geldig, de knop 15 minuten. Beide werken één keer.<br><b>Deel deze code nooit.</b> Niemand vraagt er ooit om. Was jij dit niet? Negeer deze e-mail — er gebeurt niets.',
 mailStepUp:'Code voor de extra bevestiging',clientLoc:'bij benadering, bepaald door de server (simulatie)',unknownOs:'onbekend systeem'};
const STR_EN={greetingNight:'Good evening',greetingMorning:'Good morning',greetingAfternoon:'Good afternoon',greetingEvening:'Good evening',lead:'Sign in with your e-mail address. We send you a code — no password needed.',emailLabel:'E-mail address',emailPlaceholder:'name@restaurant.com',
 rememberTitle:'Remember this device',rememberOn:'Stay signed in for 30 days, or until you sign out.',rememberOff:'You are signed out when you close the browser.',send:'Continue with e-mail',sending:'Sending code…',trust:'You receive a one-time code valid for 10 minutes. Nobody at {brand} or the helpdesk will ever ask for your code.',
 errEmpty:'Enter your e-mail address.',errInvalid:'This does not look like a valid e-mail address. For example: name@restaurant.com',errRate:'Too many sign-in attempts in a row. Try again in {n}.',minute:'minute',minutes:'minutes',back:'Use another e-mail',checkMail:'Check your e-mail',codeLead:'We sent a 6-digit code to {masked}. You can also click the button in that e-mail.',otpLabel:'6-digit sign-in code',digit:'Digit {i} of 6',
 expiresIn:'Code expires in',resend:'Resend',resendIn:'Resend in 0:{s}',resendNow:'Resend code',resendNew:'Send a new code',verify:'Sign in',askNew:'Request a new code',hint:'No e-mail? Check your spam folder. It comes on behalf of {brand} from {sender}.',errAll6:'Enter all 6 digits.',errWrong:'This code is not right. {n} attempt{s} left.',errLocked:'Too many wrong attempts. This code no longer works — request a new one.',errVoid:'This code is no longer valid. Request a new one.',errUsed:'This {what} has already been used. Request a new code.',errExpired:'This {what} has expired. Request a new code.',errLinkInvalid:'This link is not valid.',code:'code',link:'link',
 linkDead:'This link no longer works',linkNew:'Request a new code',linkTitle:'Sign in to {brand}',linkLead:'You are opening the sign-in link for {masked}. Correct? Then confirm below.',requested:'Requested',from:'From',location:'Location',linkGo:'Sign in to {brand}',notMe:'Was this not you?',notMeBtn:'This was not me',notMeTail:'— we then invalidate the link at once.',notMeDone:'The sign-in link has been invalidated. Nobody is signed in. Only request a new code if you want to sign in yourself.',
 scopeTitle:'Where are you working today?',scopeLead:'You can always switch in the bar at the top.',scopeGo:'Continue',scopeGoTo:'Continue to {name}',lastUsed:'Last used',foot:'Passwordless sign-in · Protected with one-time codes',poweredBy:'powered by guestit.nl',ovStep2:'Step 2 of 2',ovCodeH:'One code. No password.',ovCodeP:'Open the e-mail on your phone or computer and type the code here — or click the button in the e-mail.',chipOnce:'One-time',chip10:'10 minutes',chip15:'15 minutes',chip5:'5 attempts',ovLinkK:'Sign-in link',ovLinkH:'One more confirmation.',ovLinkP:'So no security scanner in your mailbox can use the link by accident.',ovInK:'Signed in',ovInH:'Welcome back{name}.',ovDoneP:'Opening your workspace…',ovScopeP:'You are signed in securely. Choose where you work today.',ovHomeH:'Every reservation, every location. One place.',ovHomeP:'Reservations, tables and guests — right everywhere at once.',
 welcome:'Welcome, {name}',signedOut:'You are signed out.',signedOutAll:'You are signed out on all devices.',nExpired:'Your session has expired. Sign in again.',nRevoked:'You were signed out on this device.',nReuse:'For your safety your sessions were ended (an old sign-in token was reused). Sign in again.',newCodeSent:'New code sent — the previous code no longer works',sessionsTitle:'Active sessions',sessionsLead:'Where you are signed in now. A session expires after 7 days without use and always after 30 days.',device:'Device',signedIn:'Signed in',lastSeen:'Last active',thisDevice:'this device',viaLink:'via sign-in link',viaCode:'via code',remembered:'remembered',none:'No active sessions found.',close:'Close',signOutAll:'Sign out everywhere',signOut:'Sign out',sessionEnded:'Session ended',
 suLabel:'Extra confirmation',suTitle:'Confirm with a new code',suLead:'{label} is a sensitive change. We sent a code to {masked}; after that you will not be asked again for 10 minutes.',suField:'Code from the e-mail',suPlaceholder:'6 digits',suCancel:'Cancel',suConfirm:'Confirm',suExpired:'The code has expired — try again',suLocked:'Too many wrong attempts — request a new code',suWrong:'This code is not right',mailSim:'Simulation',mailBox:'Demo mailbox',mailOpen:'Open demo mailbox',mailMin:'Collapse demo mailbox',mailPeek:'New e-mail: Sign in to {brand} · open',mailEmpty:'No e-mail yet. In the real product the e-mail lands in your own inbox; here it is shown as a demonstration.',mailNoneSubj:'No e-mail sent',mailNone:'This address has no account, so nothing goes out. The sign-in screen deliberately reacts exactly the same as for an existing account — so nobody can find out which addresses exist.',mailFrom:'From',mailTo:'To',mailSubj:'Sign in to {brand}',mailHi:'Hi {name}, your sign-in code is:',mailBtn:'Sign in to {brand}',mailSmall:'Requested from {device} · {location}.<br>The code is valid for 10 minutes, the button for 15. Both work once.<br><b>Never share this code.</b> Nobody will ever ask for it. Was this not you? Ignore this e-mail — nothing happens.',mailStepUp:'Code for the extra confirmation',clientLoc:'approximate, determined by the server (simulation)',unknownOs:'unknown system'};
/* ---------- state ---------- */
let O=null;                       // options (host adapter)
let STR=STR_NL;
let SKEW=0;                       // clock offset for tests (setClock / setClockSkew)
let MEM=null,COOKIE_MEM=null;     // fallback when browser storage is blocked
const MAIL=[];                    // simulated mailbox — memory only, never stored
const AU={step:'email',email:'',remember:true,chId:null,masked:'',err:'',notice:null,busy:false,linkToken:null,scopes:[],scopeSel:null,dir:null,mailMin:false,timer:null,sentAt:0,user:null,scopeId:null,stepUpAt:0};
let gated=true;let stepUpState=null;
const now=()=>Date.now()+SKEW;
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(k,v)=>String(STR[k]!==undefined?STR[k]:STR_NL[k]).replace(/\{(\w+)\}/g,(m,n)=>v&&v[n]!==undefined?v[n]:m);
const fast=()=>!!(O&&O.fast)||!!window.GST_AUTH_FAST;
function fmtTime(v){const ms=typeof v==='number'?v:Date.parse(v);if(!isFinite(ms))return'—';const d=new Date(ms);const p=n=>String(n).padStart(2,'0');return p(d.getDate())+'-'+p(d.getMonth()+1)+'-'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes());}
function brand(){const b=(O&&O.brand)||{};return{name:b.name||'Guestit',logo:b.logo||null,wide:!!b.wide,poweredBy:b.poweredBy!==undefined?b.poweredBy:fmt('poweredBy'),sender:b.sender||'inloggen@guestit.nl'};}
/* ---------- crypto helpers (simulation of server-side primitives) ---------- */
function rand(n){const a=new Uint8Array(n);let ok=false;try{if(window.crypto&&window.crypto.getRandomValues){window.crypto.getRandomValues(a);ok=true;}}catch(e){}if(!ok)for(let i=0;i<n;i++)a[i]=Math.floor(Math.random()*256);return a;}
function hex(a){return Array.from(a,b=>b.toString(16).padStart(2,'0')).join('');}
/* 6 digits without modulo bias (rejection sampling on 32-bit values). */
function code6(){for(;;){const a=rand(4);const n=((a[0]<<24)>>>0)+(a[1]<<16)+(a[2]<<8)+a[3];if(n<4294000000)return String(n%1000000).padStart(6,'0');}}
function hash(s){s=String(s);let h1=0x811c9dc5,h2=0xcbf29ce4;for(let r=0;r<3;r++)for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);h1=Math.imul(h1^c,16777619)>>>0;h2=Math.imul(h2^(c+r),2246822519)>>>0;}return h1.toString(16).padStart(8,'0')+h2.toString(16).padStart(8,'0');}
function eq(a,b){a=String(a);b=String(b);let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;}   // constant-time compare
function mask(email){const[l,d]=String(email).split('@');return(l||'').slice(0,1)+'•••@'+(d||'');}
function client(){const ua=(navigator&&navigator.userAgent)||'';
 const br=/Edg\//.test(ua)?'Edge':/Firefox\//.test(ua)?'Firefox':/Chrome\//.test(ua)?'Chrome':/Safari\//.test(ua)?'Safari':/jsdom/i.test(ua)?'Testbrowser':'Browser';
 const os=/iPhone|iPad/.test(ua)?'iOS':/Android/.test(ua)?'Android':/Mac OS X|Macintosh/.test(ua)?'macOS':/Windows/.test(ua)?'Windows':/Linux/.test(ua)?'Linux':fmt('unknownOs');
 return{label:br+' · '+os,location:fmt('clientLoc')};}
/* ---------- directory (UserDirectory port) ---------- */
function dirList(){const d=O&&O.directory;if(Array.isArray(d))return d;if(typeof d==='function'){try{const r=d();if(Array.isArray(r))return r;}catch(e){}}return[];}
function dirByEmail(email){const d=O&&O.directory;if(typeof d==='function'){const r=d(email);if(r&&!Array.isArray(r))return r;}return dirList().find(x=>String(x.email).toLowerCase()===email)||null;}
function dirByUid(uid){if(O&&typeof O.userById==='function')return O.userById(uid)||null;return dirList().find(x=>x.uid===uid)||null;}
function dirByHash(h){return dirList().find(d=>hash('e:'+String(d.email).toLowerCase())===h)||null;}
/* ---------- simulated server: store + session "cookie" ---------- */
const KEY=()=>(O&&O.storageKey)||'gl_auth',CK=()=>(O&&O.cookieKey)||'gl_auth_c';
function store(){let st=null;try{const r=localStorage.getItem(KEY());if(r)st=JSON.parse(r);}catch(e){st=MEM;}if(!st&&MEM)st=MEM;
 st=st&&typeof st==='object'?st:{};['sessions','challenges','audit'].forEach(k=>{if(!Array.isArray(st[k]))st[k]=[];});
 st.rate=st.rate&&typeof st.rate==='object'?st.rate:{email:{},client:[]};st.rate.email=st.rate.email||{};st.rate.client=st.rate.client||[];st.lastScope=st.lastScope||{};st.v=1;return st;}
function save(st){MEM=st;try{localStorage.setItem(KEY(),JSON.stringify(st));return true;}catch(e){return false;}}
function cookieGet(){for(const s of['localStorage','sessionStorage']){try{const r=window[s].getItem(CK());if(r)return JSON.parse(r);}catch(e){}}return COOKIE_MEM;}
function cookieSet(c,remember){COOKIE_MEM=c;let where='memory';for(const s of['localStorage','sessionStorage']){try{window[s].removeItem(CK());}catch(e){}}
 if(c){try{const s=remember?'localStorage':'sessionStorage';window[s].setItem(CK(),JSON.stringify(c));where=s;}catch(e){}}return where;}
function audit(st,type,o){o=o||{};const e=Object.assign({id:'aa_'+hex(rand(6)),type,at:new Date(now()).toISOString()},o);st.audit.unshift(e);if(st.audit.length>300)st.audit.length=300;
 if(O&&typeof O.onAudit==='function')try{O.onAudit(e);}catch(x){}}
/* ---------- server API (simulated) — the same operations your backend implements (SERVER_CONTRACT.md) ---------- */
const SIM={
 /* Same answer for known and unknown addresses (no enumeration); unknown addresses get no email. */
 request(email,remember){email=String(email||'').trim().toLowerCase();
  if(!email)return{ok:false,field:'email',why:fmt('errEmpty')};if(!EMAIL_RX.test(email))return{ok:false,field:'email',why:fmt('errInvalid')};
  const st=store(),t=now(),eh=hash('e:'+email);const keep=(arr,win)=>(arr||[]).filter(x=>t-x<win);
  st.rate.email[eh]=keep(st.rate.email[eh],CFG.perEmail.win);st.rate.client=keep(st.rate.client,CFG.perClient.win);
  const blocked=st.rate.email[eh].length>=CFG.perEmail.n?st.rate.email[eh]:st.rate.client.length>=CFG.perClient.n?st.rate.client:null;
  if(blocked){const wait=Math.max(1,Math.ceil((Math.min(...blocked)+CFG.perEmail.win-t)/60e3));audit(st,'auth.rate_limited',{emailHash:eh});save(st);return{ok:false,reason:'rate',why:fmt('errRate',{n:wait+' '+(wait===1?fmt('minute'):fmt('minutes'))})};}
  st.challenges.forEach(c=>{if(c.emailHash===eh&&!c.consumedAt&&!c.voidAt){c.voidAt=t;c.voidReason='replaced';}});
  const dir=dirByEmail(email),code=code6(),token=hex(rand(32)),salt=hex(rand(16));
  const ch={id:'ch_'+hex(rand(8)),emailHash:eh,salt,codeHash:hash(salt+code),linkHash:hash(salt+'|'+token),createdAt:t,codeExp:t+CFG.codeTtl,linkExp:t+CFG.linkTtl,attempts:0,consumedAt:null,voidAt:null,voidReason:null,known:!!dir,remember:!!remember,from:client()};
  st.challenges.push(ch);if(st.challenges.length>60)st.challenges.splice(0,st.challenges.length-60);st.rate.email[eh].push(t);st.rate.client.push(t);
  audit(st,'auth.challenge.created',{emailHash:eh});save(st);
  MAIL.unshift(dir?{id:ch.id,to:email,name:dir.name,at:t,code,token,from:ch.from}:{id:ch.id,to:email,at:t,none:true});if(MAIL.length>10)MAIL.length=10;
  return{ok:true,challengeId:ch.id,masked:mask(email)};},
 verify(chId,code){const st=store(),t=now(),ch=challenge(st,chId);code=String(code||'').replace(/\D/g,'');
  const u=usable(ch,t,'code');if(!u.ok){if(ch&&u.reason==='expired'&&!ch.voidAt){ch.voidAt=t;ch.voidReason='expired';save(st);}return u;}
  if(code.length!==6)return{ok:false,reason:'format',why:fmt('errAll6')};ch.attempts++;
  if(!(ch.known&&eq(hash(ch.salt+code),ch.codeHash))){const left=CFG.maxAttempts-ch.attempts;audit(st,'auth.failed',{emailHash:ch.emailHash,detail:'wrong code ('+ch.attempts+'/'+CFG.maxAttempts+')'});
   if(left<=0){ch.voidAt=t;ch.voidReason='attempts';save(st);return{ok:false,reason:'locked',why:fmt('errLocked')};}save(st);return{ok:false,reason:'wrong',left,why:fmt('errWrong',{n:left,s:left===1?'':'en'})};}
  ch.consumedAt=t;return signIn(st,ch,'code');},
 /* Opening the link (GET) only shows the confirmation page — it consumes nothing (mail scanners prefetch links). */
 linkInfo(token){const st=store(),ch=byToken(st,token);const u=usable(ch,now(),'link');if(!u.ok)return u;const d=dirByHash(ch.emailHash);return{ok:true,masked:d?mask(d.email):'',from:ch.from,at:ch.createdAt};},
 confirmLink(token){const st=store(),t=now(),ch=byToken(st,token);const u=usable(ch,t,'link');if(!u.ok)return u;if(!ch.known)return{ok:false,reason:'void',why:fmt('errLinkInvalid')};ch.consumedAt=t;return signIn(st,ch,'link');},
 reportLink(token){const st=store(),ch=byToken(st,token);if(!ch)return{ok:false};if(!ch.consumedAt&&!ch.voidAt){ch.voidAt=now();ch.voidReason='reported';}audit(st,'auth.challenge.reported',{emailHash:ch.emailHash});save(st);return{ok:true};},
 /* Resume on load: validate the session, rotate the refresh token, detect reuse (→ revoke the whole family). */
 resume(){const c=cookieGet();if(!c||!c.sid)return{ok:false};const st=store(),t=now(),s=st.sessions.find(x=>x.id===c.sid);
  if(!s||s.revokedAt){cookieSet(null);return{ok:false,notice:s&&s.revokeReason==='reuse'?'reuse':s?'revoked':null};}
  if(t>s.absExp||t>s.idleExp){s.revokedAt=t;s.revokeReason='expired';audit(st,'auth.session.expired',{sessionId:s.id});save(st);cookieSet(null);return{ok:false,notice:'expired'};}
  if(!eq(hash('rt:'+c.rt),s.refreshHash)){st.sessions.forEach(x=>{if(x.family===s.family&&!x.revokedAt){x.revokedAt=t;x.revokeReason='reuse';}});audit(st,'auth.session.revoked',{sessionId:s.id,detail:'refresh token reuse — whole family revoked'});save(st);cookieSet(null);return{ok:false,notice:'reuse'};}
  const rt=hex(rand(32));s.refreshHash=hash('rt:'+rt);s.lastSeenAt=t;s.idleExp=t+CFG.idle;save(st);cookieSet({sid:s.id,rt},s.remember);
  const d=dirByUid(s.uid);return d?{ok:true,session:s,dir:d}:{ok:false};},
 current(){const c=cookieGet();if(!c)return null;const st=store();return st.sessions.find(x=>x.id===c.sid&&!x.revokedAt)||null;},
 sessions(uid){const st=store(),t=now();return st.sessions.filter(s=>s.uid===uid&&!s.revokedAt&&t<s.absExp&&t<s.idleExp).sort((a,b)=>b.lastSeenAt-a.lastSeenAt);},
 revoke(sid,reason){const st=store(),s=st.sessions.find(x=>x.id===sid);if(!s||s.revokedAt)return false;s.revokedAt=now();s.revokeReason=reason||'revoked';audit(st,'auth.session.revoked',{sessionId:sid,uid:s.uid,detail:s.device});save(st);return true;},
 signOut(everywhere){const cur=SIM.current();if(cur){if(everywhere)SIM.sessions(cur.uid).forEach(s=>SIM.revoke(s.id,'signout-all'));else SIM.revoke(cur.id,'signout');}
  const st=store();audit(st,'auth.signed_out',{uid:cur?cur.uid:null,detail:everywhere?'all devices':'this device'});save(st);cookieSet(null);return true;},
 lastScope(uid,set){const st=store();if(set!==undefined){st.lastScope[uid]=set;save(st);}return st.lastScope[uid]||null;},
 /* step-up: a fresh code for the signed-in user (simulation: the code is shown in the demo mailbox) */
 stepUpRequest(user){const code=code6();stepUpState={hash:hash('su:'+code),exp:now()+CFG.stepUpTtl,attempts:0};MAIL.unshift({id:'su_'+now(),to:user.email||'',name:user.name,at:now(),code,stepUp:true});return{ok:true,masked:mask(user.email||'')};},
 stepUpVerify(code){const su=stepUpState;if(!su)return{ok:false,reason:'void'};if(now()>su.exp){stepUpState=null;return{ok:false,reason:'expired'};}
  if(!eq(hash('su:'+String(code||'').replace(/\D/g,'')),su.hash)){su.attempts++;if(su.attempts>=5){stepUpState=null;return{ok:false,reason:'locked'};}return{ok:false,reason:'wrong'};}
  stepUpState=null;const st=store();audit(st,'auth.step_up',{uid:AU.user&&AU.user.uid});save(st);return{ok:true};},
 audit(){return store().audit.slice();},
 storeRaw:store};
function challenge(st,id){return st.challenges.find(c=>c.id===id)||null;}
function byToken(st,token){return st.challenges.find(c=>eq(hash(c.salt+'|'+token),c.linkHash))||null;}
function usable(ch,t,kind){const what=fmt(kind==='link'?'link':'code');
 if(!ch||ch.voidAt)return{ok:false,reason:ch&&ch.voidReason==='attempts'?'locked':'void',why:ch&&ch.voidReason==='attempts'?fmt('errLocked'):fmt('errVoid')};
 if(ch.consumedAt)return{ok:false,reason:'used',why:fmt('errUsed',{what})};if(t>(kind==='link'?ch.linkExp:ch.codeExp))return{ok:false,reason:'expired',why:fmt('errExpired',{what})};return{ok:true};}
function signIn(st,ch,method){const d=dirByHash(ch.emailHash);if(!d){save(st);return{ok:false,reason:'void',why:fmt('errVoid')};}
 const t=now(),rt=hex(rand(32));
 const s={id:'ses_'+hex(rand(9)),family:'fam_'+hex(rand(9)),uid:d.uid,emailHash:ch.emailHash,method,device:ch.from.label,remember:ch.remember,createdAt:t,lastSeenAt:t,idleExp:t+CFG.idle,absExp:t+CFG.absolute,refreshHash:hash('rt:'+rt),revokedAt:null,revokeReason:null};
 st.sessions.push(s);if(st.sessions.length>40)st.sessions.splice(0,st.sessions.length-40);
 audit(st,'auth.signed_in',{emailHash:ch.emailHash,uid:d.uid,sessionId:s.id,detail:d.name+' via '+method+' · '+s.device});save(st);const where=cookieSet({sid:s.id,rt},ch.remember);
 return{ok:true,session:{id:s.id,uid:s.uid,method,remember:s.remember,cookie:where},dir:d};}
/* the active server: the simulation, or the host's binding of the real API (same method names and results) */
const SRV=()=>Object.assign({},SIM,(O&&O.server)||{});
/* ---------- host callbacks ---------- */
function scopesFor(d){const s=O&&O.scopes;let list=[];try{list=typeof s==='function'?(s(d)||[]):Array.isArray(s)?s:[];}catch(e){list=[];}return list.map(x=>Object.assign({ic:'loc'},x));}
function enterApp(d,scopeId){if(scopeId!=null)SRV().lastScope(d.uid,scopeId);
 AU.user=Object.assign({},d);AU.scopeId=scopeId||null;AU.step='done';const root=document.querySelector('#'+rootId()+' .au');if(root){root.dataset.step='done';root.classList.add('done');}
 const go=()=>{gated=false;document.body.classList.remove('au-on');const a=document.getElementById(rootId());if(a){a.hidden=true;a.innerHTML='';}stopTimer();
  const app=O.app?document.querySelector(O.app):null;if(app){app.hidden=false;app.classList.remove('au-enter');void app.offsetWidth;app.classList.add('au-enter');}
  try{if(typeof O.onSignedIn==='function')O.onSignedIn({user:AU.user,scopeId:AU.scopeId,session:SRV().current()});}catch(e){console.error(e);}
  toast(fmt('welcome',{name:String(d.name||'').split(' ')[0]}));};
 if(fast())go();else setTimeout(go,900);}
function afterSignIn(r){AU.dir=r.dir;AU.err='';AU.busy=false;const sc=scopesFor(r.dir);AU.scopes=sc;
 if(sc.length<=1){AU.step='done';render();enterApp(r.dir,sc[0]?sc[0].id:null);return;}
 const last=SRV().lastScope(r.dir.uid);AU.scopeSel=sc.some(x=>x.id===last)?last:sc[0].id;AU.step='scope';render();
 const b=document.querySelector('.au-scope[aria-checked="true"]');if(b)try{b.focus({preventScroll:true});}catch(e){}}
/* ---------- UI ---------- */
const IC={mail:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></svg>',arrow:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',back:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
 shield:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5c0 4.4 3 8.3 7 9.5 4-1.2 7-5.1 7-9.5V6z"/><path d="m9 12 2 2 4-4"/></svg>',clock:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',once:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="9" rx="2.5"/></svg>',
 org:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-6h6v6"/></svg>',loc:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>',info:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',min:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>',open:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
 cal:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>'};
const SCENE=`<svg class="au-scene" viewBox="0 0 340 240" aria-hidden="true" focusable="false"><ellipse class="shadow" cx="170" cy="216" rx="124" ry="9"/><g class="cut"><rect x="27" y="128" width="6" height="84" rx="3"/><rect x="22" y="104" width="3" height="28" rx="1.5"/><rect x="28.5" y="104" width="3" height="28" rx="1.5"/><rect x="35" y="104" width="3" height="28" rx="1.5"/><rect x="22" y="124" width="16" height="9" rx="4"/><rect x="48" y="138" width="7" height="74" rx="3.5"/><path d="M48 140c-1-22 2-36 9-42 1 14 1 28-1 42z"/></g><g><path class="glass" d="M282 92c0 34 7 50 20 50s20-16 20-50z"/><path class="wine" d="M285 116c1.5 15 7.5 23 17 23s15.5-8 17-23z"/><rect class="cut" x="300.5" y="142" width="3" height="52" rx="1.5"/><ellipse class="cut" cx="302" cy="196" rx="17" ry="4"/></g><ellipse class="plate" cx="170" cy="198" rx="118" ry="19"/><ellipse class="plate-rim" cx="170" cy="194" rx="88" ry="12"/><ellipse class="food-2" cx="170" cy="186" rx="56" ry="7"/><path class="food" d="M128 189c4-28 80-28 84 0z"/><ellipse class="leaf" cx="152" cy="170" rx="9" ry="4" transform="rotate(-25 152 170)"/><ellipse class="leaf" cx="186" cy="168" rx="9" ry="4" transform="rotate(20 186 168)"/><circle class="food-2" cx="170" cy="166" r="4"/><g class="steam"><path d="M152 150c-8-12 8-20 0-32"/><path d="M170 146c-8-12 8-20 0-34"/><path d="M188 150c-8-12 8-20 0-32"/></g><g class="cloche"><path class="dome" d="M62 188C62 122 110 94 170 94s108 28 108 94z"/><path class="dome-shade" d="M170 94c60 0 108 28 108 94h-30c0-52-34-86-78-90z"/><path class="dome-hi" d="M98 150c8-20 24-34 44-42"/><rect class="dome" x="56" y="184" width="228" height="9" rx="4.5"/><rect class="knob" x="163" y="83" width="14" height="13" rx="4"/><ellipse class="knob" cx="170" cy="82" rx="15" ry="8"/></g><g transform="translate(116 96)"><path class="spark s1" d="M0-8 2.2-2.2 8 0 2.2 2.2 0 8-2.2 2.2-8 0-2.2-2.2z"/></g><g transform="translate(232 110)"><path class="spark s2" d="M0-6 1.7-1.7 6 0 1.7 1.7 0 6-1.7 1.7-6 0-1.7-1.7z"/></g><g transform="translate(148 76)"><path class="spark s3" d="M0-5 1.4-1.4 5 0 1.4 1.4 0 5-1.4 1.4-5 0-1.4-1.4z"/></g><circle class="badge" cx="300" cy="50" r="21"/><path class="check" d="M290 50l7 7 13-14"/></svg>`;
const rootId=()=>(O&&O.mount&&String(O.mount).replace(/^#/,''))||'auth';
function brandHTML(){const b=brand();if(b.logo&&b.wide)return`<div class="au-tenant wide" data-testid="au-tenant"><img class="au-wm" src="${esc(b.logo)}" alt="${esc(b.name)}"></div>`;
 const mark=b.logo?`<img class="au-logo-img" src="${esc(b.logo)}" alt="">`:`<span class="au-mono">${esc(b.name.slice(0,1).toUpperCase())}</span>`;
 return`<div class="au-tenant" data-testid="au-tenant"><span class="au-tl" aria-hidden="true">${mark}</span><b>${esc(b.name)}</b></div>`;}
function greeting(){let h=12;try{h=new Date(now()).getHours();}catch(e){}return h<5?fmt('greetingNight'):h<12?fmt('greetingMorning'):h<18?fmt('greetingAfternoon'):fmt('greetingEvening');}
function overlayCopy(){const n=AU.dir?String(AU.dir.name||'').split(' ')[0]:'';const b=brand().name;
 if(AU.step==='code')return{k:fmt('ovStep2'),h:fmt('ovCodeH'),p:fmt('ovCodeP'),chips:[['once',fmt('chipOnce')],['clock',fmt('chip10')],['shield',fmt('chip5')]]};
 if(AU.step==='link')return{k:fmt('ovLinkK'),h:fmt('ovLinkH'),p:fmt('ovLinkP'),chips:[['once',fmt('chipOnce')],['clock',fmt('chip15')]]};
 if(AU.step==='scope'||AU.step==='done')return{k:fmt('ovInK'),h:fmt('ovInH',{name:n?', '+n:''}),p:AU.step==='done'?fmt('ovDoneP'):fmt('ovScopeP'),chips:[]};
 return{k:b,h:fmt('ovHomeH'),p:fmt('ovHomeP'),chips:[]};}
function paneEmail(){const n=AU.notice,b=brand();
 return`<div class="au-inner" data-testid="au-email-step">${brandHTML()}
  ${n?`<div class="au-notice ${n.kind==='warn'?'warn':''}" role="status">${IC.info}<div>${esc(n.text)}</div></div>`:''}
  <h1 class="au-h1" id="au-title">${greeting()}.</h1><p class="au-lead">${esc(fmt('lead'))}</p>
  <form id="au-form-email" novalidate><label class="au-label" for="au-email">${esc(fmt('emailLabel'))}</label>
   <div class="au-field ${AU.err?'err':''}">${IC.mail}<input id="au-email" name="email" type="email" inputmode="email" autocomplete="username email" autocapitalize="none" spellcheck="false" placeholder="${esc(fmt('emailPlaceholder'))}" value="${esc(AU.email)}" aria-describedby="au-email-err" ${AU.err?'aria-invalid="true"':''}></div>
   <div class="au-err" id="au-email-err" role="alert">${esc(AU.err)}</div>
   <div class="au-remember" id="au-remember-row"><button type="button" class="msw ${AU.remember?'on':''}" id="au-remember" role="switch" aria-checked="${AU.remember}" aria-labelledby="au-rem-t" aria-describedby="au-rem-s"></button>
    <div><div class="au-rem-t" id="au-rem-t">${esc(fmt('rememberTitle'))}</div><div class="au-rem-s" id="au-rem-s">${esc(AU.remember?fmt('rememberOn'):fmt('rememberOff'))}</div></div></div>
   <button class="au-btn ${AU.busy?'busy':''}" type="button" id="au-send" ${AU.busy?'disabled aria-busy="true"':''}><span>${esc(AU.busy?fmt('sending'):fmt('send'))}</span>${IC.arrow}</button></form>
  <p class="au-trust">${IC.shield}<span>${esc(fmt('trust',{brand:b.name}))}</span></p>
  ${b.poweredBy?`<div class="au-powered">${esc(b.poweredBy)}</div>`:''}</div>`;}
function paneCode(){const b=brand();return`<div class="au-inner" data-testid="au-code-step">
  <button class="au-back" type="button" id="au-back">${IC.back}${esc(fmt('back'))}</button>
  <div class="au-mailicon" aria-hidden="true"><svg viewBox="0 0 34 34"><rect class="letter" x="8" y="6" width="18" height="16" rx="2"/><path class="env" d="M4 13v14a2 2 0 0 0 2 2h22a2 2 0 0 0 2-2V13"/><path class="env" d="m4 13 13 9 13-9"/></svg></div>
  <h1 class="au-h1" id="au-title">${esc(fmt('checkMail'))}</h1><p class="au-lead">${fmt('codeLead',{masked:'<b>'+esc(AU.masked)+'</b>'})}</p>
  <form id="au-form-code" novalidate><div class="au-otp" id="au-otp" role="group" aria-labelledby="au-otp-l"><span class="au-sr" id="au-otp-l">${esc(fmt('otpLabel'))}</span>
    ${[0,1,2,3,4,5].map(i=>(i===3?'<span class="sep" aria-hidden="true"></span>':'')+`<input class="au-d" data-i="${i}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" ${i===0?'autocomplete="one-time-code"':'autocomplete="off"'} aria-label="${esc(fmt('digit',{i:i+1}))}" ${AU.locked?'disabled':''}>`).join('')}</div>
   <div class="au-err" id="au-code-err" role="alert">${esc(AU.err)}</div>
   <div class="au-meta"><span id="au-exp-wrap">${AU.locked?'':esc(fmt('expiresIn'))+' <b id="au-exp">10:00</b>'}</span><button type="button" class="au-link" id="au-resend" disabled>${esc(fmt('resend'))}</button></div>
   <button class="au-btn ${AU.busy?'busy':''}" type="button" id="au-verify"><span>${esc(AU.locked?fmt('askNew'):fmt('verify'))}</span>${IC.arrow}</button></form>
  <p class="au-hint">${fmt('hint',{brand:esc(b.name),sender:'<b>'+esc(b.sender)+'</b>'})}</p></div>`;}
function paneLink(){const i=AU.linkInfo||{},b=brand();
 if(!i.ok)return`<div class="au-inner" data-testid="au-link-step"><div class="au-mailicon" aria-hidden="true">${IC.info.replace('<svg','<svg style="width:28px;height:28px;fill:none;stroke:var(--signal-ink);stroke-width:2"')}</div><h1 class="au-h1" id="au-title">${esc(fmt('linkDead'))}</h1><p class="au-lead">${esc(i.why||fmt('errLinkInvalid'))}</p><button class="au-btn" type="button" id="au-back"><span>${esc(fmt('linkNew'))}</span>${IC.arrow}</button></div>`;
 return`<div class="au-inner" data-testid="au-link-step"><div class="au-mailicon" aria-hidden="true">${IC.shield.replace('<svg','<svg style="width:28px;height:28px;fill:none;stroke:var(--signal-ink);stroke-width:2"')}</div>
  <h1 class="au-h1" id="au-title">${esc(fmt('linkTitle',{brand:b.name}))}</h1><p class="au-lead">${fmt('linkLead',{masked:'<b>'+esc(i.masked)+'</b>'})}</p>
  <dl class="au-req"><dt>${esc(fmt('requested'))}</dt><dd>${esc(fmtTime(i.at))}</dd><dt>${esc(fmt('from'))}</dt><dd>${esc(i.from.label)}</dd><dt>${esc(fmt('location'))}</dt><dd>${esc(i.from.location)}</dd></dl>
  <div class="au-err" id="au-link-err" role="alert">${esc(AU.err)}</div>
  <button class="au-btn ${AU.busy?'busy':''}" type="button" id="au-link-go"><span>${esc(fmt('linkGo',{brand:b.name}))}</span>${IC.arrow}</button>
  <p class="au-hint">${esc(fmt('notMe'))} <button type="button" class="au-link" id="au-link-report">${esc(fmt('notMeBtn'))}</button> ${esc(fmt('notMeTail'))}</p></div>`;}
function paneScope(){const last=AU.dir?SRV().lastScope(AU.dir.uid):null;const sel=AU.scopes.find(s=>s.id===AU.scopeSel);
 return`<div class="au-inner" data-testid="au-scope-step">${brandHTML()}<h1 class="au-h1" id="au-title">${esc(fmt('scopeTitle'))}</h1><p class="au-lead">${esc(fmt('scopeLead'))}</p>
  <div class="au-scopes" id="au-scopes" role="radiogroup" aria-labelledby="au-title">${AU.scopes.map(s=>{const on=s.id===AU.scopeSel;return`<button type="button" class="au-scope" role="radio" aria-checked="${on}" tabindex="${on?0:-1}" data-scope="${esc(s.id)}"><span class="ic">${IC[s.ic]||IC.loc}</span><span class="tx"><span class="nm">${esc(s.name)}</span><span class="sb" style="display:block">${esc(s.sub||'')}</span></span>${last===s.id?'<span class="last">'+esc(fmt('lastUsed'))+'</span>':''}</button>`;}).join('')}</div>
  <button class="au-btn" type="button" id="au-scope-go"><span>${esc(sel?fmt('scopeGoTo',{name:sel.name}):fmt('scopeGo'))}</span>${IC.arrow}</button></div>`;}
function mailHTML(){if(!(O&&O.demo))return'';const m=MAIL[0],b=brand();
 if(AU.mailMin)return`<aside class="au-mail min" aria-label="${esc(fmt('mailBox'))}" data-testid="au-mailbox"><header><span class="pill sig">${esc(fmt('mailSim'))}</span>${esc(fmt('mailBox'))}${MAIL.length?' ('+MAIL.length+')':''}<button type="button" aria-label="${esc(fmt('mailOpen'))}" data-act="mail-open">${IC.open}</button></header>${m&&!m.none?`<button type="button" class="au-mail-peek" data-act="mail-open">${esc(fmt('mailPeek',{brand:b.name}))}</button>`:''}</aside>`;
 const body=!m?`<div>${esc(fmt('mailEmpty'))}</div><div class="demo-ex">${dirList().slice(0,4).map(d=>`<button type="button" data-act="demo-fill" data-email="${esc(d.email)}">${esc(d.email)}</button>`).join('')}</div>`
  :m.stepUp?`<div class="from"><span>${esc(fmt('mailTo'))}: ${esc(m.to)}</span><span>${esc(fmtTime(m.at))}</span></div><div class="subj">${esc(fmt('mailStepUp'))}</div><div class="code" data-testid="au-mail-code">${m.code.slice(0,3)} ${m.code.slice(3)}</div>`
  :m.none?`<div class="from"><span>${esc(fmt('mailTo'))}: ${esc(m.to)}</span><span>${esc(fmtTime(m.at))}</span></div><div class="subj">${esc(fmt('mailNoneSubj'))}</div><div>${esc(fmt('mailNone'))}</div>`
  :`<div class="from"><span>${esc(fmt('mailFrom'))}: ${esc(b.name)} &lt;${esc(b.sender)}&gt;</span><span>${esc(fmtTime(m.at))}</span></div><div class="subj">${esc(fmt('mailSubj',{brand:b.name}))}</div><div>${esc(fmt('mailHi',{name:String(m.name||'').split(' ')[0]}))}</div>
   <div class="code" data-testid="au-mail-code" aria-label="${m.code.split('').join(' ')}">${m.code.slice(0,3)} ${m.code.slice(3)}</div><button type="button" class="mbtn" data-testid="au-mail-link" data-act="open-link" data-token="${m.token}">${esc(fmt('mailBtn',{brand:b.name}))}</button>
   <div class="small">${fmt('mailSmall',{device:esc(m.from.label),location:esc(m.from.location)})}</div>`;
 return`<aside class="au-mail" aria-label="${esc(fmt('mailBox'))}" data-testid="au-mailbox"><header><span class="pill sig">${esc(fmt('mailSim'))}</span>${esc(fmt('mailBox'))}<button type="button" aria-label="${esc(fmt('mailMin'))}" data-act="mail-min">${IC.min}</button></header><div class="bd">${body}</div></aside>`;}
function mailRender(){const el=document.getElementById('au-mailslot');if(el)el.innerHTML=mailHTML();const root=document.querySelector('#'+rootId()+' .au');if(root)root.classList.toggle('has-mail',!!(O&&O.demo)&&!AU.mailMin);}
function mailRoom(){try{return window.innerWidth>=1400;}catch(e){return true;}}
function mount(){const root=document.getElementById(rootId());if(!root)return;document.body.classList.add('au-on');root.hidden=false;
 const app=O.app?document.querySelector(O.app):null;if(app)app.hidden=true;
 root.innerHTML=`<div class="au intro" data-step="email" data-side="a" data-testid="auth"><div class="au-bg" aria-hidden="true"><i class="au-ring r1"></i><i class="au-ring r2"></i><i class="au-dish d1"></i><i class="au-dish d2"></i></div>
  <div class="au-card"><section class="au-pane au-pane-a" id="au-a"></section><section class="au-pane au-pane-b" id="au-b"></section><aside class="au-over" aria-hidden="true"><div class="au-over-in">${SCENE}<div class="au-ov-copy" id="au-ov"></div></div></aside></div>
  <div class="au-foot">${esc(fmt('foot'))}</div><div id="au-mailslot"></div></div>`;
 if(!root.__wired){root.__wired=true;root.addEventListener('click',onClick);root.addEventListener('submit',e=>{e.preventDefault();if(e.target.id==='au-form-email')submitEmail();if(e.target.id==='au-form-code')submitCode();});
  root.addEventListener('input',e=>{if(e.target.id==='au-email'){AU.email=e.target.value;if(AU.err){AU.err='';setErr('au-email-err','');e.target.closest('.au-field').classList.remove('err');e.target.removeAttribute('aria-invalid');}}});
  root.addEventListener('keydown',e=>{if(e.target.id==='au-email'&&e.key==='Enter'){e.preventDefault();submitEmail();}if(e.target.closest&&e.target.closest('#au-scopes'))scopeKey(e);});}
 AU.needFocus=true;if(!AU.mailInit){AU.mailInit=true;AU.mailMin=!mailRoom();}render();}
function onClick(e){const t=e.target.closest('[id],[data-act],[data-scope]');if(!t)return;const id=t.id,act=t.getAttribute('data-act');
 if(id==='au-send')return submitEmail();if(id==='au-remember'||t.closest('#au-remember-row'))return toggleRemember();if(id==='au-back')return back();if(id==='au-resend')return resend();if(id==='au-verify')return submitCode();
 if(id==='au-link-go')return linkGo();if(id==='au-link-report')return linkReport();if(id==='au-scope-go')return scopeGo();
 if(t.hasAttribute('data-scope')){if(e.detail>=2)return scopeGo();return scopePick(t.getAttribute('data-scope'));}
 if(act==='mail-open'){AU.mailMin=false;mailRender();}else if(act==='mail-min'){AU.mailMin=true;mailRender();}else if(act==='demo-fill')demoFill(t.getAttribute('data-email'));else if(act==='open-link')openLink(t.getAttribute('data-token'));}
function endIntro(){const a=document.querySelector('#'+rootId()+' .au');if(a&&a.classList.contains('intro')){a.classList.remove('intro');void a.offsetWidth;}}
function render(){const root=document.querySelector('#'+rootId()+' .au');if(!root){mount();return;}
 const side=['code','link'].includes(AU.step)?'b':'a';if(root.dataset.side!==side)endIntro();const prev=root.dataset.step;root.dataset.step=AU.step;root.dataset.side=side;
 const a=document.getElementById('au-a'),b=document.getElementById('au-b');
 if(side==='a')a.innerHTML=AU.step==='scope'||AU.step==='done'?(AU.scopes.length>1?paneScope():''):paneEmail();else b.innerHTML=AU.step==='link'?paneLink():paneCode();
 a.toggleAttribute('inert',side!=='a');b.toggleAttribute('inert',side!=='b');a.setAttribute('aria-hidden',String(side!=='a'));b.setAttribute('aria-hidden',String(side!=='b'));
 const ov=document.getElementById('au-ov');const c=overlayCopy();const html=`<div class="au-ov-k">${esc(c.k)}</div><div class="au-ov-h">${esc(c.h)}</div><p class="au-ov-p">${esc(c.p)}</p>${c.chips.length?`<div class="au-chips">${c.chips.map(([i,l])=>`<span class="au-chip">${IC[i]}${esc(l)}</span>`).join('')}</div>`:''}`;
 if(ov.dataset.key!==html){ov.dataset.key=html;ov.innerHTML=html;if(prev!==AU.step){ov.classList.remove('swap');void ov.offsetWidth;ov.classList.add('swap');ov.addEventListener('animationend',()=>ov.classList.remove('swap'),{once:true});}}
 mailRender();if(AU.step==='code')codeWire();else stopTimer();
 if(AU.step==='email'&&(AU.needFocus||prev!=='email')){AU.needFocus=false;const backFocus=prev!=='email'&&!fast();const f=()=>{const i=document.getElementById('au-email');if(i)try{i.focus({preventScroll:true});}catch(e){}};if(backFocus)setTimeout(f,450);else f();}}
function setErr(id,t){const el=document.getElementById(id);if(el)el.textContent=t;}
function toggleRemember(){AU.remember=!AU.remember;const b=document.getElementById('au-remember');if(b){b.classList.toggle('on',AU.remember);b.setAttribute('aria-checked',String(AU.remember));}const s=document.getElementById('au-rem-s');if(s)s.textContent=AU.remember?fmt('rememberOn'):fmt('rememberOff');}
function demoFill(email){AU.email=email;AU.err='';AU.notice=null;if(AU.step!=='email'){AU.step='email';AU.chId=null;}render();const i=document.getElementById('au-email');if(i){i.value=email;i.focus();}}
function submitEmail(){if(AU.busy)return;const inp=document.getElementById('au-email');if(inp)AU.email=inp.value;
 const r=SRV().request(AU.email,AU.remember);
 if(!r.ok){AU.err=r.why;AU.notice=null;const i=document.getElementById('au-email'),f=i&&i.closest('.au-field');
  if(i&&r.field==='email'){setErr('au-email-err',r.why);f.classList.add('err');i.setAttribute('aria-invalid','true');i.focus();try{i.setSelectionRange(i.value.length,i.value.length);}catch(e){}}else render();return;}
 AU.busy=true;AU.notice=null;AU.err='';render();
 const next=()=>{AU.busy=false;AU.chId=r.challengeId;AU.masked=r.masked;AU.locked=false;AU.sentAt=now();AU.mailMin=mailRoom()?false:true;AU.step='code';render();
  setTimeout(()=>{const ds=digits();if(!ds.length||ds.some(x=>x.value)||ds.includes(document.activeElement))return;try{ds[0].focus({preventScroll:true});}catch(e){}},fast()?0:520);};
 if(fast())next();else setTimeout(next,CFG.sendDelay);}
function back(){stopTimer();Object.assign(AU,{step:'email',chId:null,err:'',busy:false,locked:false,linkToken:null,linkInfo:null,notice:null});render();}
function resend(){if(!AU.email)return back();if(now()-AU.sentAt<CFG.resendAfter&&!AU.locked)return;const r=SRV().request(AU.email,AU.remember);
 if(!r.ok){AU.err=r.why;render();return;}AU.chId=r.challengeId;AU.sentAt=now();AU.locked=false;AU.err='';AU.mailMin=mailRoom()?false:AU.mailMin;render();setErr('au-code-err','');toast(fmt('newCodeSent'));const d=document.querySelector('.au-d');if(d)d.focus();}
function digits(){return[...document.querySelectorAll('.au-d')];}
function codeValue(){return digits().map(i=>i.value).join('');}
function codeWire(){const ds=digits();ds.forEach((inp,i)=>{
  inp.addEventListener('input',()=>{const v=inp.value.replace(/\D/g,'');if(v.length>1){fill(v,i);return;}inp.value=v;inp.classList.toggle('fill',!!v);document.getElementById('au-otp').classList.remove('err');if(v&&ds[i+1])ds[i+1].focus();maybeSubmit();});
  inp.addEventListener('keydown',ev=>{if(ev.key==='Backspace'&&!inp.value&&ds[i-1]){ds[i-1].value='';ds[i-1].classList.remove('fill');ds[i-1].focus();ev.preventDefault();}else if(ev.key==='ArrowLeft'&&ds[i-1]){ds[i-1].focus();ev.preventDefault();}else if(ev.key==='ArrowRight'&&ds[i+1]){ds[i+1].focus();ev.preventDefault();}else if(ev.key==='Enter'){ev.preventDefault();submitCode();}});
  inp.addEventListener('paste',ev=>{const t=((ev.clipboardData||window.clipboardData)||{getData:()=>''}).getData('text');ev.preventDefault();fill(t,0);});
  inp.addEventListener('focus',()=>{try{inp.select();}catch(e){}});});
 stopTimer();tick();AU.timer=setInterval(tick,1000);}
/* Paste or autofill (iOS/Android one-time-code) fills all boxes; a complete code submits itself. */
function fill(text,from){const v=String(text||'').replace(/\D/g,'').slice(0,6-(from||0));const ds=digits();v.split('').forEach((c,k)=>{const d=ds[(from||0)+k];if(d){d.value=c;d.classList.add('fill');}});const nx=ds[Math.min(5,(from||0)+v.length)];if(nx)nx.focus();maybeSubmit();}
function maybeSubmit(){if(codeValue().length===6&&!AU.busy)submitCode();}
function submitCode(){if(AU.locked)return resend();if(AU.busy)return;const code=codeValue();if(code.length<6){setErr('au-code-err',fmt('errAll6'));const f=digits().find(d=>!d.value);if(f)f.focus();return;}
 const r=SRV().verify(AU.chId,code);const otp=document.getElementById('au-otp');
 if(!r.ok){AU.err=r.why;setErr('au-code-err',r.why);if(otp){otp.classList.remove('shake');void otp.offsetWidth;otp.classList.add('err','shake');}
  if(['locked','expired','used','void'].includes(r.reason)){AU.locked=true;digits().forEach(d=>{d.disabled=true;});const v=document.getElementById('au-verify');if(v)v.querySelector('span').textContent=fmt('askNew');const ew=document.getElementById('au-exp-wrap');if(ew)ew.textContent='';const rs=document.getElementById('au-resend');if(rs){rs.disabled=false;rs.textContent=fmt('resendNew');}return;}
  setTimeout(()=>{digits().forEach(d=>{d.value='';d.classList.remove('fill');});const f=digits()[0];if(f)f.focus();},fast()?0:380);return;}
 AU.err='';if(otp){otp.classList.remove('err');otp.classList.add('ok');}stopTimer();afterSignIn(r);}
function tick(){if(AU.step!=='code'){stopTimer();return;}const st=SIM.storeRaw(),ch=challenge(st,AU.chId),t=now();const ex=document.getElementById('au-exp'),rs=document.getElementById('au-resend');
 if(ch&&ex){const left=Math.max(0,ch.codeExp-t);ex.textContent=Math.floor(left/60e3)+':'+String(Math.floor(left%60e3/1000)).padStart(2,'0');}
 if(rs&&!AU.locked){const w=Math.ceil((AU.sentAt+CFG.resendAfter-t)/1000);rs.disabled=w>0;rs.textContent=w>0?fmt('resendIn',{s:String(w).padStart(2,'0')}):fmt('resendNow');}}
function stopTimer(){if(AU.timer){clearInterval(AU.timer);AU.timer=null;}}
function openLink(token){if(!mailRoom())AU.mailMin=true;AU.linkToken=token;AU.linkInfo=SRV().linkInfo(token);AU.err='';AU.step='link';if(gated)render();else{gated=true;mount();render();}setTimeout(()=>{const b=document.getElementById('au-link-go');if(b)b.focus();},fast()?0:520);}
function linkGo(){const r=SRV().confirmLink(AU.linkToken);if(!r.ok){AU.linkInfo=r;AU.err='';render();return;}AU.dir=r.dir;afterSignIn(r);}
function linkReport(){SRV().reportLink(AU.linkToken);Object.assign(AU,{step:'email',linkToken:null,linkInfo:null,chId:null,err:'',notice:{kind:'warn',text:fmt('notMeDone')}});render();}
function scopePick(id){AU.scopeSel=id;render();const b=document.querySelector('.au-scope[data-scope="'+id+'"]');if(b)b.focus();}
function scopeKey(e){const i=AU.scopes.findIndex(s=>s.id===AU.scopeSel);if(['ArrowDown','ArrowRight'].includes(e.key)){e.preventDefault();scopePick(AU.scopes[(i+1)%AU.scopes.length].id);}else if(['ArrowUp','ArrowLeft'].includes(e.key)){e.preventDefault();scopePick(AU.scopes[(i-1+AU.scopes.length)%AU.scopes.length].id);}else if(e.key==='Enter'){e.preventDefault();scopeGo();}}
function scopeGo(){if(!AU.dir||!AU.scopeSel)return;enterApp(AU.dir,AU.scopeSel);}
/* ---------- toast + sheet (tiny built-ins; pass options.toast / options.sheet to use the host's) ---------- */
function toast(msg){if(O&&typeof O.toast==='function'){try{O.toast(msg);}catch(e){}return;}let t=document.getElementById('gl-toast');if(!t){t=document.createElement('div');t.id='gl-toast';t.className='gl-toast';t.setAttribute('role','status');document.body.appendChild(t);}t.textContent=msg;t.classList.add('show');clearTimeout(t.__t);t.__t=setTimeout(()=>t.classList.remove('show'),2600);}
function sheet(html){if(O&&typeof O.sheet==='function'){O.sheet(html);return;}let ov=document.getElementById('gl-overlay');if(!ov){ov=document.createElement('div');ov.id='gl-overlay';ov.className='gl-overlay';ov.addEventListener('click',e=>{if(e.target===ov)closeSheet();});document.body.appendChild(ov);}
 ov.innerHTML=html?`<div class="gl-sheet" role="dialog" aria-modal="true">${html}</div>`:'';ov.classList.toggle('show',!!html);ov.setAttribute('aria-hidden',String(!html));}
function closeSheet(){if(O&&typeof O.closeSheet==='function'){O.closeSheet();return;}sheet('');}
function sessionsSheet(){const cur=SRV().current();const uid=cur?cur.uid:(AU.user&&AU.user.uid);const L=uid?SRV().sessions(uid):[];
 sheet(`<div class="gl-pad" data-testid="au-sessions"><h2 class="gl-h2">${esc(fmt('sessionsTitle'))}</h2><p class="gl-sub">${esc(fmt('sessionsLead'))}</p>
  ${L.length?`<table class="gl-tbl"><thead><tr><th>${esc(fmt('device'))}</th><th>${esc(fmt('signedIn'))}</th><th>${esc(fmt('lastSeen'))}</th><th></th></tr></thead><tbody>${L.map(s=>`<tr data-session="${s.id}"><td><b>${esc(s.device)}</b>${cur&&s.id===cur.id?' <span class="pill pos">'+esc(fmt('thisDevice'))+'</span>':''}<div class="gl-muted">${s.method==='link'?esc(fmt('viaLink')):esc(fmt('viaCode'))}${s.remember?' · '+esc(fmt('remembered')):''}</div></td><td>${esc(fmtTime(s.createdAt))}</td><td>${esc(fmtTime(s.lastSeenAt))}</td><td>${cur&&s.id===cur.id?'':`<button class="au-link" data-revoke="${s.id}">${esc(fmt('signOut'))}</button>`}</td></tr>`).join('')}</tbody></table>`:`<p class="gl-sub">${esc(fmt('none'))}</p>`}
  <div class="gl-actions"><button class="gl-btn" data-close="1">${esc(fmt('close'))}</button><button class="gl-btn" data-signout="all">${esc(fmt('signOutAll'))}</button><button class="gl-btn primary" data-signout="one">${esc(fmt('signOut'))}</button></div></div>`);
 const ov=document.getElementById('gl-overlay')||document;const h=e=>{const r=e.target.closest('[data-revoke]');if(r){SRV().revoke(r.getAttribute('data-revoke'),'revoked-by-user');sessionsSheet();toast(fmt('sessionEnded'));return;}
  if(e.target.closest('[data-close]')){closeSheet();}const so=e.target.closest('[data-signout]');if(so)signOut(so.getAttribute('data-signout')==='all');};
 const dlg=document.querySelector('[data-testid="au-sessions"]');if(dlg&&!dlg.__wired){dlg.__wired=true;dlg.addEventListener('click',h);}void ov;}
function signOut(everywhere){SRV().signOut(!!everywhere);try{closeSheet();}catch(e){}gated=true;AU.user=null;AU.scopeId=null;
 const app=O&&O.app?document.querySelector(O.app):null;if(app)app.hidden=true;try{if(O&&typeof O.onSignedOut==='function')O.onSignedOut({everywhere:!!everywhere});}catch(e){console.error(e);}
 Object.assign(AU,{step:'email',chId:null,err:'',busy:false,linkToken:null,mailMin:!mailRoom(),notice:{kind:'ok',text:everywhere?fmt('signedOutAll'):fmt('signedOut')}});mount();return true;}
/* ---------- step-up: a fresh code (≤ 10 min) before a sensitive action ---------- */
function stepUp(label,cb){if(AU.stepUpAt&&now()-AU.stepUpAt<CFG.stepUpTtl){cb();return true;}const u=AU.user||{};const r=SRV().stepUpRequest(u);
 sheet(`<div class="gl-pad" data-testid="stepup-sheet"><div class="gl-label">${esc(fmt('suLabel'))}</div><h2 class="gl-h2">${esc(fmt('suTitle'))}</h2><p class="gl-sub">${fmt('suLead',{label:esc(label),masked:'<b>'+esc(r.masked||'')+'</b>'})}</p>
  <label class="au-label" for="su-code">${esc(fmt('suField'))}</label><div class="au-field"><input id="su-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" placeholder="${esc(fmt('suPlaceholder'))}"></div>
  ${O&&O.demo&&MAIL[0]&&MAIL[0].stepUp?`<div class="gl-sim" data-testid="stepup-mail"><span class="pill sig">${esc(fmt('mailSim'))}</span> ${esc(fmt('mailBox'))} · <b data-testid="stepup-code">${MAIL[0].code}</b></div>`:''}
  <div class="gl-actions"><button class="gl-btn" data-close="1">${esc(fmt('suCancel'))}</button><button class="gl-btn primary" data-su="1">${esc(fmt('suConfirm'))}</button></div></div>`);
 const dlg=document.querySelector('[data-testid="stepup-sheet"]');const verify=()=>{const code=(document.getElementById('su-code')||{}).value||'';const v=SRV().stepUpVerify(code);
  if(!v.ok){if(v.reason==='expired'||v.reason==='locked'){closeSheet();toast(fmt(v.reason==='expired'?'suExpired':'suLocked'));return;}toast(fmt('suWrong'));const el=document.getElementById('su-code');if(el){el.value='';el.focus();}return;}
  AU.stepUpAt=now();closeSheet();cb();};
 if(dlg){dlg.addEventListener('click',e=>{if(e.target.closest('[data-close]'))closeSheet();if(e.target.closest('[data-su]'))verify();});dlg.addEventListener('input',e=>{if(e.target.id==='su-code'){e.target.value=e.target.value.replace(/\D/g,'');if(e.target.value.length===6)verify();}});}
 const el=document.getElementById('su-code');if(el)el.focus();return false;}
/* ---------- boot ---------- */
function init(options){O=Object.assign({mount:'#auth',app:'#app',demo:false,autoLogin:false},options||{});
 STR=Object.assign({},O.lang==='en'?STR_EN:STR_NL,O.strings||{});
 if(window.GST_NOW&&!SKEW){const t=Date.parse(window.GST_NOW);if(isFinite(t))SKEW=t-Date.now();}
 if(O.autoLogin||window.GST_AUTOLOGIN){gated=false;const app=O.app?document.querySelector(O.app):null;if(app)app.hidden=false;return{ok:true,autoLogin:true};}
 const r=SRV().resume();
 if(r.ok){gated=false;AU.user=Object.assign({},r.dir);AU.scopeId=SRV().lastScope(r.dir.uid);const app=O.app?document.querySelector(O.app):null;if(app)app.hidden=false;document.body.classList.remove('au-on');
  try{if(typeof O.onSignedIn==='function')O.onSignedIn({user:AU.user,scopeId:AU.scopeId,session:r.session,resumed:true});}catch(e){console.error(e);}return{ok:true,resumed:true};}
 gated=true;if(r.notice)AU.notice={kind:'warn',text:{expired:fmt('nExpired'),revoked:fmt('nRevoked'),reuse:fmt('nReuse')}[r.notice]||''};mount();return{ok:true,gated:true};}
window.GuestitLogin={init,signOut,current:()=>SRV().current(),sessions:uid=>SRV().sessions(uid||(AU.user&&AU.user.uid)),revoke:(sid,why)=>SRV().revoke(sid,why),stepUp,openLink,sessionsSheet,
 user:()=>AU.user,scopeId:()=>AU.scopeId,isGated:()=>gated,setClock:v=>{const t=typeof v==='number'?v:Date.parse(v);SKEW=t-Date.now();},setClockSkew:ms=>{SKEW=ms;},skew:()=>SKEW,now,
 server:SIM,mail:MAIL,state:AU,cfg:CFG,strings:()=>STR,
 /* test hooks (the same functions the UI calls) */
 _ui:{submitEmail,submitCode,fill,back,resend,render,mount,toggleRemember,linkGo,linkReport,scopePick,scopeGo}};
})();
