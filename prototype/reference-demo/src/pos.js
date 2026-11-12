/* ============================================================
   GUESTIT KASSA × RESERVERINGEN (FEAT-008)
   De kassa is een tweede gebruiker van dezelfde reserveringsengine.
   Reserveringen blijft de bron voor reserveringen en afspraken met
   de gast; de kassa is de bron voor bestellingen en voor het echt
   toepassen van gratis producten en kortingen.

   In dit prototype draaien beide in één pagina. De kassa leest uit
   een eigen lokale kopie (S.pos.cache) die alleen ververst wordt als
   er verbinding is. Zonder verbinding gaan handelingen met een vaste
   sleutel in een wachtrij (S.pos.outbox); bij herstel verwerkt de
   reserveringskant ze via dezelfde commandolaag, precies één keer
   (S.posVerwerkt). Netwerk, apparaten en betalen zijn een simulatie.
   ============================================================ */

/* ---------- 1. catalogus en vaste lijsten (simulatie van de kassa-artikelen) ---------- */
const POS_GROEPEN = [['welkom','Welkomstdrankjes'],['fris','Frisdrank'],['bier','Bier'],['wijn','Wijn & sake'],['koffie','Koffie & thee'],
                     ['voor','Voorgerechten'],['hoofd','Hoofdgerechten'],['dessert','Desserts']];
/* prijzen in centen, inclusief btw */
const POS_PRODUCTEN = [
  {id:'p01', g:'welkom',  n:'Cava',                 c:650,  btw:21},
  {id:'p02', g:'welkom',  n:'Huisaperitief',        c:700,  btw:21},
  {id:'p03', g:'welkom',  n:'Alcoholvrije bubbels', c:550,  btw:9},
  {id:'p04', g:'fris',    n:'Cola',                 c:320,  btw:9},
  {id:'p05', g:'fris',    n:'Spa rood',             c:320,  btw:9},
  {id:'p06', g:'fris',    n:'Verse jus',            c:450,  btw:9},
  {id:'p07', g:'bier',    n:'Tap pils',             c:360,  btw:21},
  {id:'p08', g:'bier',    n:'Asahi',                c:550,  btw:21},
  {id:'p09', g:'wijn',    n:'Huiswijn wit',         c:550,  btw:21},
  {id:'p10', g:'wijn',    n:'Huiswijn rood',        c:550,  btw:21},
  {id:'p11', g:'wijn',    n:'Sake (glas)',          c:750,  btw:21},
  {id:'p12', g:'koffie',  n:'Koffie',               c:310,  btw:9},
  {id:'p13', g:'koffie',  n:'Cappuccino',           c:360,  btw:9},
  {id:'p14', g:'koffie',  n:'Groene thee',          c:290,  btw:9},
  {id:'p15', g:'voor',    n:'Edamame',              c:600,  btw:9},
  {id:'p16', g:'voor',    n:'Gyoza',                c:950,  btw:9},
  {id:'p17', g:'voor',    n:'Sashimi',              c:1650, btw:9},
  {id:'p18', g:'hoofd',   n:'Ramen tonkotsu',       c:1950, btw:9},
  {id:'p19', g:'hoofd',   n:'Teriyaki zalm',        c:2450, btw:9},
  {id:'p20', g:'hoofd',   n:'Wagyu burger',         c:2200, btw:9},
  {id:'p21', g:'dessert', n:'Mochi',                c:850,  btw:9},
  {id:'p22', g:'dessert', n:'Matcha tiramisu',      c:900,  btw:9},
  {id:'p23', g:'dessert', n:'Yuzu sorbet',          c:750,  btw:9}
];
const POS_APPARAAT = {kassa:'Kassa 1', handheld:'Handheld', 'back-office':'Reserveringen'};
const POS_DAGEN = 7;                                    // lokale kopie: vandaag en de komende dagen
const KORTING_SOORTEN = [['pct_rekening','% op de rekening'],['eur_rekening','€ op de rekening'],['pct_groep','% op een productgroep']];
const BX_POSGROEP = {frisdrank:'fris', welkom:'welkom', dessert:'dessert', koffie:'koffie', aperitief:'welkom', bijgerecht:'voor'};
const posProd = id => POS_PRODUCTEN.find(p => p.id === id) || null;
const posGroepNaam = g => ((POS_GROEPEN.find(x => x[0] === g) || [])[1]) || '';
const posEuro = c => `€${(Math.round(+c || 0) / 100).toFixed(2).replace('.', ',')}`;
if (typeof SRC === 'object' && !SRC.pos) SRC.pos = 'Kassa';

/* de koppeling staat aan zodra Guestit Kassa bij Integraties gekoppeld is (functiedeclaratie: overal bruikbaar) */
function posAan(){ return !!((S.intg || []).find(i => i.id === 'i5') || {}).on; }
const meNaam = () => { const e = meStaff(); return e ? `${e.first} ${e.last}` : S.user.name; };

function kortingLabel(k){
  const w = +k.waarde || 0;
  if (k.soort === 'eur_rekening') return `${posEuro(w * 100)} korting op de rekening`;
  if (k.soort === 'pct_groep') return `${w}% korting op ${(posGroepNaam(k.groep) || 'een productgroep').toLowerCase()}`;
  return `${w}% korting op de rekening`;
}
/* het kassadeel van een experience-beloning: welke productgroep, of welke korting */
function bxKassa(b){
  if (b.soort === 'korting'){ const k = b.korting || {}; return {type:'korting', soort:k.soort || 'pct_rekening', waarde:+k.waarde || 0, groep:k.groep || null}; }
  const p = b.pos || {};
  return {type:'product', groep:p.groep || BX_POSGROEP[b.soort] || null, product:p.product || null};
}

/* ---------- 2. afspraken en voordelen bij een reservering ----------
   Eén vorm voor de Booking Experience (r.exp) en handmatig afgesproken
   voordelen (r.voordelen). Soorten: product (gratis), korting, afspraak.
   Gebruik wordt per keer vastgelegd (wie, waar, wanneer), nooit overschreven. */
function vdTotaal(v, pax){
  if (v.soort === 'afspraak') return 0;
  if (v.soort === 'korting') return 1;
  return Math.max(1, (+v.aantal || 1) * (v.per === 'persoon' ? Math.max(1, pax || 1) : 1));
}
function voordelenVan(r){
  if (!r) return [];
  const uit = [];
  if (r.exp){
    const b = r.exp.beloning, k = bxKassa(b);
    uit.push({id:'bx', bron:'experience', naam:r.exp.naam, soort:k.type === 'korting' ? 'korting' : 'product',
      label:k.type === 'korting' ? bxBelonLabel(b) : bxBelonLabel(b).replace(/^een\s+/i, ''), totaal:bxAantal(b, r.pax),
      groep:k.groep || null, product:k.type === 'product' ? k.product : null, korting:k.type === 'korting' ? k : null,
      voorwaarden:r.exp.voorwaarden || '', kosten:+b.kosten || 0, gebruik:(r.exp.gebruik || []).slice()});
  }
  (r.voordelen || []).forEach(v => uit.push(Object.assign({bron:'handmatig'}, JSON.parse(JSON.stringify(v)), {totaal:vdTotaal(v, r.pax)})));
  return uit;
}
const vdGebruikt = v => (v.gebruik || []).filter(g => g.status !== 'teruggedraaid').reduce((a, g) => a + (+g.aantal || 0), 0);
const vdRest = v => v.soort === 'afspraak' ? 0 : Math.max(0, v.totaal - vdGebruikt(v));
const vdConflict = v => (v.gebruik || []).some(g => g.status === 'conflict');
function vdStatus(v){
  if (v.soort === 'afspraak') return {k:'info', t:'Afspraak'};
  const g = vdGebruikt(v);
  if (vdConflict(v)) return {k:'conflict', t:`${g} van ${v.totaal} gebruikt — controleren`};
  if (!g) return {k:'open', t:v.soort === 'korting' ? 'Nog niet toegepast' : `${v.totaal} beschikbaar`};
  if (g < v.totaal) return {k:'deels', t:`${g} van ${v.totaal} gebruikt`};
  return {k:'klaar', t:v.soort === 'korting' ? 'Toegepast' : 'Gebruikt'};
}
const vdIc = v => v.soort === 'korting' ? 'pct' : v.soort === 'afspraak' ? 'chat' : 'gift';
const vdTitel = v => v.soort === 'afspraak' ? v.label
  : `${v.bron === 'experience' ? 'Booking Experience: ' : ''}${v.soort === 'korting' ? v.label : v.totaal + '× ' + v.label}`;
const vdOpen = v => v.soort !== 'afspraak' && vdRest(v) > 0;
function vdBron(r, vid){ if (vid === 'bx') return r.exp || null; return (r.voordelen || []).find(v => v.id === vid) || null; }
function vdLaatste(v){ const g = (v.gebruik || []).filter(x => x.status !== 'teruggedraaid').slice(-1)[0]; return g ? `${g.door} · ${g.op} · ${POS_APPARAAT[g.apparaat] || g.apparaat}` : ''; }

/* één gebruik vastleggen; idempotent op ctx.id. Bij een offline gebruik dat
   bij synchroniseren niet meer past, wordt het als conflict bewaard (het is
   aan tafel al gegeven) in plaats van weggegooid. */
function voordeelGebruik(r, vid, aantal, ctx){
  ctx = ctx || {};
  const bron = vdBron(r, vid); if (!bron) return {ok:false, reden:'onbekend'};
  bron.gebruik = bron.gebruik || [];
  if (ctx.id && bron.gebruik.some(g => g.id === ctx.id)) return {ok:true, al:true};
  const v = voordelenVan(r).find(x => x.id === vid);
  if (v.soort === 'afspraak') return {ok:false, reden:'afspraak'};
  if (!isLive(r) && !ctx.sync) return {ok:false, reden:'niet-levend'};
  const n = v.soort === 'korting' ? 1 : Math.max(1, Math.round(+aantal || 1));
  const rest = vdRest(v), teVeel = n > rest;
  if (teVeel && !ctx.sync) return {ok:false, reden:'op', rest};
  const g = {id:ctx.id || nieuwId('gb'), aantal:n, orderId:ctx.orderId || null, regelId:ctx.regelId || null,
             bedrag:ctx.bedrag != null ? Math.round(ctx.bedrag) : null, apparaat:ctx.apparaat || 'back-office',
             door:ctx.door || meNaam(), op:ctx.op || hhmm(nowMin()), datum:S.today, status:teVeel ? 'conflict' : 'toegepast', offline:!!ctx.offline};
  bron.gebruik.push(g);
  if (vid === 'bx') bxNaGebruik(r);
  const wat = v.soort === 'korting' ? v.label : `${n}× ${v.label}`;
  logAudit(r, teVeel ? 'Voordeel vaker gebruikt dan afgesproken' : (vid === 'bx' ? 'Beloning verstrekt' : 'Voordeel gebruikt'), '',
           `${wat} · ${POS_APPARAAT[g.apparaat] || g.apparaat}${g.offline ? ' (offline, later verwerkt)' : ''}`);
  return {ok:true, gebruik:g, conflict:teVeel};
}
function voordeelTerug(r, vid, gebruikId, reden, ctx){
  ctx = ctx || {};
  const bron = vdBron(r, vid); if (!bron) return {ok:false};
  const g = (bron.gebruik || []).find(x => x.id === gebruikId); if (!g) return {ok:false, reden:'onbekend'};
  if (g.status === 'teruggedraaid') return {ok:true, al:true};
  g.status = 'teruggedraaid'; g.terug = {door:ctx.door || meNaam(), op:ctx.op || hhmm(nowMin()), reden:reden || ''};
  if (vid === 'bx') bxNaGebruik(r);
  logAudit(r, 'Voordeel teruggedraaid', `${g.aantal}×`, reden || '');
  return {ok:true};
}
/* het definitieve kortingsbedrag, vastgelegd bij afrekenen */
function voordeelBedrag(r, vid, gebruikId, bedrag){
  const bron = vdBron(r, vid); const g = bron && (bron.gebruik || []).find(x => x.id === gebruikId);
  if (!g) return {ok:false};
  g.bedrag = Math.max(0, Math.round(+bedrag || 0));
  return {ok:true};
}
/* FEAT-007: 'verstrekt' volgt uit het gebruik — volledig gebruikt = verstrekt */
function bxNaGebruik(r){
  const e = r.exp; if (!e) return;
  const tot = bxAantal(e.beloning, r.pax);
  const act = (e.gebruik || []).filter(g => g.status !== 'teruggedraaid');
  const n = act.reduce((a, g) => a + (+g.aantal || 0), 0);
  if (act.length && n >= tot){ const l = act[act.length - 1]; e.verstrekt = {aantal:n, door:l.door, op:l.op, datum:l.datum}; }
  else e.verstrekt = null;
}
/* een klein icoon in de lijst voor handmatig afgesproken voordelen */
function vdIcoon(r){
  const l = (r && r.voordelen) || []; if (!l.length) return '';
  const tekst = l.map(v => v.label).join(', ');
  return ` <span class="bxic" role="img" title="Afspraken: ${esc(tekst)}" aria-label="Afspraken: ${esc(tekst)}">${ic(l.some(v => v.soort === 'korting') ? 'pct' : l.some(v => v.soort === 'product') ? 'gift' : 'chat')}</span>`;
}

/* ---------- 3. afspraken beheren in de reserveringseditor (werkt ook zonder kassa) ---------- */
function vdLeeg(resId){ return {resId, soort:'product', groep:'dessert', product:'', aantal:1, per:'reservering', ksoort:'pct_rekening', kwaarde:10, kgroep:'dessert', tekst:'', voorwaarden:''}; }
function vdNieuwLabel(f){
  if (f.soort === 'korting') return kortingLabel({soort:f.ksoort, waarde:f.kwaarde, groep:f.kgroep});
  if (f.soort === 'afspraak') return String(f.tekst || '').trim();
  const p = posProd(f.product);
  return `gratis ${(p ? p.n : posGroepNaam(f.groep) || 'product').toLowerCase()}`;
}
function voordelenSectie(r){
  if (!r || r.id === 'draft') return '';
  const mag = can('res.edit'), magFase = can('res.phase');
  const lijst = voordelenVan(r).filter(v => v.bron === 'handmatig');
  const f = S.vdNieuw && S.vdNieuw.resId === r.id ? S.vdNieuw : null;
  if (!lijst.length && !f){
    /* niets afgesproken: één rustige regel, zodat de reservering zelf bovenaan blijft;
       wie geen afspraken mag vastleggen ziet dan niets */
    if (!mag) return '';
    return `<div class="edsec vd-leeg" id="edVoordelen">
      <span class="tx"><b>Afspraken en voordelen</b><span>Geen afgesproken korting, gratis product of andere afspraak.</span></span>
      <button type="button" class="btn-secondary" data-actie="vd" data-vd="form" data-res="${esc(r.id)}">${ic('plus')} Afspraak toevoegen</button>
    </div>`;
  }
  const chip = (aan, veld, waarde, tekst) => `<button type="button" class="chip ${aan ? 'on' : ''}" aria-pressed="${!!aan}" data-actie="vd" data-vd="zet" data-veld="${veld}" data-waarde="${esc(waarde)}">${tekst}</button>`;
  return `<div class="edsec" id="edVoordelen">
    <h3>Afspraken en voordelen <span class="pill neu">${lijst.length}</span></h3>
    <p class="sub">Afgesproken korting, gratis product of een andere afspraak met de gast.${posAan() ? ' De kassa ziet het bij de tafel en past het toe.' : ' Registreer het gebruik hier; met Guestit Kassa gaat het via de rekening.'}</p>
    ${lijst.map(v => { const st = vdStatus(v); return `<div class="linkrow">
      <span class="tx"><b>${ic(vdIc(v))} ${esc(vdTitel(v))}</b><span>${esc(st.t)}${v.voorwaarden ? ' · ' + esc(v.voorwaarden) : ''}${vdLaatste(v) ? ' · ' + esc(vdLaatste(v)) : ''}</span></span>
      <span class="rowflex" style="gap:6px">
        ${vdOpen(v) && magFase ? `<button type="button" class="btn-secondary" data-actie="vd" data-vd="registreer" data-res="${esc(r.id)}" data-vid="${esc(v.id)}">Gebruikt</button>` : ''}
        ${mag && !vdGebruikt(v) ? `<button type="button" class="btn-quiet" data-actie="vd" data-vd="weg" data-res="${esc(r.id)}" data-vid="${esc(v.id)}" aria-label="Afspraak ${esc(v.label)} verwijderen">${ic('trash')}</button>` : ''}
      </span></div>`; }).join('')}
    ${f ? `<div class="card pad14" style="margin-top:10px;box-shadow:none">
        <div class="field"><label>Soort</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">
          ${chip(f.soort === 'product', 'soort', 'product', 'Gratis product')}${chip(f.soort === 'korting', 'soort', 'korting', 'Korting')}${chip(f.soort === 'afspraak', 'soort', 'afspraak', 'Andere afspraak')}</div></div>
        ${f.soort === 'product' ? `
          <div class="field"><label>Productgroep</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">${POS_GROEPEN.map(([k, n]) => chip(f.groep === k, 'groep', k, esc(n))).join('')}</div></div>
          <div class="fgrid2">
            <div class="field"><label for="vdProd">Product</label><select id="vdProd" class="selin" onchange="vdVeld('product',this.value)">
              <option value="">Elk product uit de groep</option>${POS_PRODUCTEN.filter(p => p.g === f.groep).map(p => `<option value="${p.id}" ${f.product === p.id ? 'selected' : ''}>${esc(p.n)}</option>`).join('')}</select></div>
            <div class="field"><label>Aantal</label><div class="stepper"><button type="button" aria-label="Minder" data-actie="vd" data-vd="aantal" data-waarde="-1">−</button><span class="val">${f.aantal}</span><button type="button" aria-label="Meer" data-actie="vd" data-vd="aantal" data-waarde="1">+</button></div></div>
          </div>
          <div class="field"><label>Geldt</label><div class="rowflex" style="gap:6px">${chip(f.per === 'persoon', 'per', 'persoon', 'Per persoon')}${chip(f.per !== 'persoon', 'per', 'reservering', 'Per reservering')}</div></div>`
        : f.soort === 'korting' ? `
          <div class="field"><label>Korting</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">${KORTING_SOORTEN.map(([k, n]) => chip(f.ksoort === k, 'ksoort', k, esc(n))).join('')}</div></div>
          <div class="field"><label for="vdWaarde">${f.ksoort === 'eur_rekening' ? 'Bedrag (€)' : 'Percentage'}</label>
            <input id="vdWaarde" type="number" inputmode="decimal" min="1" max="${f.ksoort === 'eur_rekening' ? 500 : 100}" step="1" value="${+f.kwaarde || 0}" onchange="vdVeld('kwaarde',this.value)"></div>
          ${f.ksoort === 'pct_groep' ? `<div class="field"><label>Productgroep</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">${POS_GROEPEN.map(([k, n]) => chip(f.kgroep === k, 'kgroep', k, esc(n))).join('')}</div></div>` : ''}`
        : `<div class="field"><label for="vdTekst">Afspraak</label><input id="vdTekst" type="text" maxlength="80" value="${esc(f.tekst)}" oninput="vdVeld('tekst',this.value)" placeholder="bijvoorbeeld: eigen taart, tafel bij het raam"></div>`}
        <div class="field"><label for="vdVw">Voorwaarden</label><input id="vdVw" type="text" maxlength="160" value="${esc(f.voorwaarden)}" oninput="vdVeld('voorwaarden',this.value)" placeholder="optioneel"></div>
        <p class="t-sm ink2" style="margin:0 0 10px">Wordt: <b>${esc(vdNieuwLabel(f) || '—')}</b></p>
        <div class="rowflex" style="gap:8px"><button type="button" class="btn-primary" data-actie="vd" data-vd="toevoegen">${ic('check')} Afspraak vastleggen</button>
          <button type="button" class="btn-text" data-actie="vd" data-vd="annuleer">Annuleren</button></div>
      </div>` : mag ? `<button type="button" class="btn-secondary" style="margin-top:10px" data-actie="vd" data-vd="form" data-res="${esc(r.id)}">${ic('plus')} Afspraak toevoegen</button>` : ''}
  </div>`;
}
function vdVeld(k, v){
  const f = S.vdNieuw; if (!f) return;
  if (k === 'kwaarde'){ const max = f.ksoort === 'eur_rekening' ? 500 : 100; v = Math.max(1, Math.min(max, Math.round(+String(v).replace(',', '.') || 0))); }
  if (k === 'tekst' || k === 'voorwaarden'){ f[k] = String(v).slice(0, k === 'tekst' ? 80 : 160); const el = document.querySelector('#edVoordelen p.t-sm b'); if (el) el.textContent = vdNieuwLabel(f) || '—'; return; }
  f[k] = v; render();
}
function vdKlik(d){
  const f = S.vdNieuw;
  if (d.vd === 'form'){ if (!requirePerm('res.edit', 'afspraken vastleggen')) return; S.vdNieuw = vdLeeg(d.res); render(); return; }
  if (d.vd === 'annuleer'){ S.vdNieuw = null; render(); return; }
  if (d.vd === 'zet' && f){
    const v = d.waarde;
    if (d.veld === 'soort' && ['product','korting','afspraak'].includes(v)) f.soort = v;
    if ((d.veld === 'groep' || d.veld === 'kgroep') && POS_GROEPEN.some(x => x[0] === v)){ f[d.veld] = v; if (d.veld === 'groep') f.product = ''; }
    if (d.veld === 'per' && ['persoon','reservering'].includes(v)) f.per = v;
    if (d.veld === 'ksoort' && KORTING_SOORTEN.some(x => x[0] === v)){ f.ksoort = v; if (v === 'eur_rekening' && f.kwaarde > 500) f.kwaarde = 10; }
    render(); return;
  }
  if (d.vd === 'aantal' && f){ f.aantal = Math.max(1, Math.min(10, (+f.aantal || 1) + (+d.waarde || 0))); render(); return; }
  if (d.vd === 'toevoegen' && f){
    if (!requirePerm('res.edit', 'afspraken vastleggen')) return;
    const r = findRes(f.resId); if (!r) return;
    const label = vdNieuwLabel(f);
    if (!label){ toast('Omschrijf eerst de afspraak.'); return; }
    if (f.product && !POS_PRODUCTEN.some(p => p.id === f.product && p.g === f.groep)) f.product = '';
    const v = {id:nieuwId('vd'), soort:f.soort, label, voorwaarden:String(f.voorwaarden || '').trim(), door:meNaam(), op:hhmm(nowMin()), gebruik:[]};
    if (f.soort === 'product') Object.assign(v, {groep:f.groep, product:f.product || null, aantal:+f.aantal || 1, per:f.per});
    if (f.soort === 'korting') v.korting = {soort:f.ksoort, waarde:+f.kwaarde || 0, groep:f.ksoort === 'pct_groep' ? f.kgroep : null};
    r.voordelen = (r.voordelen || []).concat([v]);
    logAudit(r, 'Afspraak vastgelegd', '', label);
    S.vdNieuw = null; touchRes(); toast(`Afspraak vastgelegd: ${label}.`); render(); return;
  }
  if (d.vd === 'weg'){
    if (!requirePerm('res.edit', 'afspraken verwijderen')) return;
    const r = findRes(d.res); if (!r) return;
    const v = (r.voordelen || []).find(x => x.id === d.vid); if (!v) return;
    if (vdGebruikt(Object.assign({}, v, {totaal:vdTotaal(v, r.pax)}))){ toast('Deze afspraak is al gebruikt en blijft bewaard.'); return; }
    r.voordelen = r.voordelen.filter(x => x.id !== v.id);
    logAudit(r, 'Afspraak verwijderd', v.label, ''); touchRes(); render(); return;
  }
  if (d.vd === 'registreer'){
    if (!can('res.phase') && !requirePerm('res.edit', 'het gebruik registreren')) return;
    const r = findRes(d.res); if (!r) return;
    const v = voordelenVan(r).find(x => x.id === d.vid); if (!v) return;
    const n = vdRest(v);
    const u = voordeelGebruik(r, v.id, n, {apparaat:'back-office'});
    toast(u.ok ? `Geregistreerd: ${v.soort === 'korting' ? v.label : n + '× ' + v.label}.` : 'Niet geregistreerd: er is niets meer over van deze afspraak.');
    touchRes(); render();
  }
}

/* ---------- 4. de lokale kopie van de kassa en de gebeurtenissen ---------- */
const posFp = r => [r.date, r.t, r.pax, r.st, r.seatId || '', r.dur].join('|');
/* alleen wat de kassa nodig heeft: geen e-mail, telefoon, factuurgegevens of bijlagen */
function posSnap(r){
  return {id:r.id, date:r.date, t:r.t, dur:r.dur, pax:r.pax, name:r.name, typeId:r.typeId || null, seatId:r.seatId || null, zoneId:r.zoneId || null,
          st:r.st, visit:r.visit, note:r.note || '', tags:(r.tags || []).slice(), src:r.src, voordelen:voordelenVan(r), fp:posFp(r), wacht:0};
}
const posStempel = () => new Date().toTimeString().slice(0, 8);
function posEvent(soort, c, tekst){
  S.pos.evSeq = (S.pos.evSeq || 0) + 1;
  S.pos.events.unshift({seq:S.pos.evSeq, soort, resId:c.id, tekst, tijd:posStempel()});
  S.pos.events = S.pos.events.slice(0, 30);
}
/* verversen = de gebeurtenissen van Reserveringen verwerken (alleen met verbinding) */
function posVerversen(){
  if (!S.pos.net) return;
  const nieuw = {};
  for (let i = 0; i <= POS_DAGEN; i++) resOn(isoAdd(S.today, i)).forEach(r => { nieuw[r.id] = posSnap(r); });
  (S.pos.extra || []).forEach(iso => resOn(iso).forEach(r => { nieuw[r.id] = posSnap(r); }));
  const oud = S.pos.cache;
  if (S.pos.stand){
    Object.values(nieuw).forEach(n => {
      const o = oud[n.id];
      if (!o) posEvent('reservation.created', n, `Nieuwe reservering: ${n.name} · ${n.date === S.today ? '' : nlDate(n.date) + ' '}${n.t} · ${n.pax} pers.`);
      else if (o.st !== n.st && !LIVE_ST.includes(n.st)) posEvent('reservation.cancelled', n, `${n.st === 'no' ? 'No-show' : 'Geannuleerd'}: ${n.name} · ${n.t}`);
      else if (o.fp !== n.fp) posEvent('reservation.updated', n, `Gewijzigd: ${n.name} · ${n.t}${n.seatId ? ' · ' + seatNaam(n.seatId) : ''}`);
      else if (o.visit !== n.visit) posEvent('reservation.visit', n, `${n.name}: ${(VISIT[n.visit] || {}).l || n.visit}`);
      else if (JSON.stringify(o.voordelen) !== JSON.stringify(n.voordelen)) posEvent('benefit.updated', n, `Voordeel bijgewerkt: ${n.name}`);
    });
  }
  S.pos.cache = nieuw; S.pos.stand = posStempel(); S.pos.standDag = S.today;
}
const posRes = id => S.pos.cache[id] || null;
function posResOp(iso){
  return Object.values(S.pos.cache).filter(r => r.date === iso).sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : (a.name || '').localeCompare(b.name || ''));
}
const posLevend = c => !!c && LIVE_ST.includes(c.st);
const posBinnen = c => posLevend(c) && (c.visit === 'aangekomen' || c.visit === 'gezeten');
const posTafelsVan = c => c && c.seatId ? seatTafelIds({seatId:c.seatId}) : [];
function posDatumInCache(iso){ return iso >= S.today && iso <= isoAdd(S.today, POS_DAGEN) || (S.pos.extra || []).includes(iso); }

/* ---------- 5. handelingen: met verbinding direct, zonder verbinding in de wachtrij ---------- */
function posId(){ S.pos.seq = (S.pos.seq || 0) + 1; return `k_${Date.now().toString(36)}_${S.pos.seq.toString(36)}`; }
function posActie(soort, resId, data){
  const e = {id:posId(), soort, resId:resId || null, data:data || {}, basis:(posRes(resId) || {}).fp || null,
             tijd:hhmm(nowMin()), apparaat:S.pos.vorm, door:meNaam()};
  if (S.pos.net){
    const u = posVoerUit(e, false);
    posVerversen();
    return u;
  }
  const lok = posLokaal(e);
  if (!lok.ok) return lok;
  S.pos.outbox.push(e);
  return {ok:true, offline:true, id:e.id};
}
/* de lokale server houdt de kopie bij; dubbel gebruik op de vloer wordt hier al tegengehouden */
function posLokaal(e){
  const c = e.soort === 'nieuw' ? null : posRes(e.resId);
  if (e.soort !== 'nieuw' && !c) return {ok:false, fout:'Deze reservering staat niet in de lokale kopie.'};
  const d = e.data;
  if (e.soort === 'nieuw'){
    S.pos.cache[e.id] = Object.assign({id:e.id, st:'bev', visit:d.cand.visit || 'verwacht', note:'', tags:[], typeId:null, zoneId:null, voordelen:[], fp:'', src:'pos'},
      d.cand, {voorlopig:true, wacht:1});
    return {ok:true};
  }
  if (e.soort === 'voordeel'){
    const v = (c.voordelen || []).find(x => x.id === d.vid); if (!v) return {ok:false, fout:'Onbekend voordeel.'};
    const n = v.soort === 'korting' ? 1 : d.aantal;
    if (n > vdRest(v)) return {ok:false, fout:'Dit voordeel is al gebruikt.'};
    v.gebruik.push({id:d.gebruikId, aantal:n, apparaat:e.apparaat, door:e.door, op:e.tijd, status:'toegepast', offline:true});
  }
  if (e.soort === 'voordeelTerug'){
    const v = (c.voordelen || []).find(x => x.id === d.vid);
    const g = v && v.gebruik.find(x => x.id === d.gebruikId); if (g) g.status = 'teruggedraaid';
  }
  if (e.soort === 'aankomst') c.visit = 'aangekomen';
  if (e.soort === 'zet'){ c.seatId = d.seatId; c.visit = 'gezeten'; }
  if (e.soort === 'verplaats') c.seatId = d.seatId;
  if (e.soort === 'wijzig') Object.assign(c, d.patch);
  if (e.soort === 'annuleer') c.st = 'gean';
  if (e.soort === 'noshow') c.st = 'no';
  if (e.soort === 'klaar') c.visit = 'klaar';
  c.wacht = (c.wacht || 0) + 1;
  return {ok:true};
}
/* de reserveringskant voert een kassahandeling uit — precies één keer per sleutel */
function posVoerUit(e, sync){
  S.posVerwerkt = S.posVerwerkt || {};
  if (S.posVerwerkt[e.id]) return Object.assign({al:true}, S.posVerwerkt[e.id]);
  const u = posVoerUitEcht(e, sync);
  if (u.ok || u.conflict) S.posVerwerkt[e.id] = {ok:u.ok, conflict:u.conflict || null, resId:u.resId || e.resId};
  return u;
}
function posVoerUitEcht(e, sync){
  const d = e.data;
  if (e.soort === 'nieuw'){
    /* zonder verbinding kende de kassa geen tafel: de reserveringskant wijst er een toe, zoals bij elke balieboeking */
    const cand = Object.assign({}, d.cand);
    if (!cand.seatId && cand.src !== 'walkin' && magAutoToewijzen()){
      const zit = suggestSeats(cand.date, mins(cand.t), cand.dur, cand.pax, null); if (zit.length) cand.seatId = zit[0].id;
    }
    const res = createReservation(cand, {requestId:e.id, channel:'offline', actie:d.cand.src === 'walkin' ? 'Walk-in geopend in de kassa' : 'Aangemaakt in de kassa',
                                           perm:d.cand.src === 'walkin' ? 'res.walkin' : undefined, skip:d.cand.src === 'walkin' ? ['lead'] : undefined, stil:true});
    if (res.ok) return {ok:true, resId:res.res.id};
    const e0 = (res.errors || [])[0] || {msg:'Niet toegestaan.'};
    if (sync) return {ok:false, conflict:`Niet bevestigd: ${d.cand.name} op ${nlDate(d.cand.date)} om ${d.cand.t} — ${e0.msg}`};
    return {ok:false, fout:e0.msg, errors:res.errors};
  }
  const r = findRes(e.resId);
  if (!r) return sync ? {ok:false, conflict:'De reservering bestaat niet meer in Reserveringen.'} : {ok:false, fout:'Onbekende reservering.'};
  const veranderd = sync && e.basis && posFp(r) !== e.basis;
  switch (e.soort){
    case 'aankomst':
    case 'zet':
    case 'klaar': {
      if (sync && !isLive(r)) return {ok:false, conflict:`${r.name} staat in Reserveringen als ${r.st === 'no' ? 'no-show' : 'geannuleerd'}, maar is in de kassa ${e.soort === 'klaar' ? 'afgerekend' : 'binnengekomen'}.`, resId:r.id};
      if (e.soort === 'zet' && r.seatId !== d.seatId){
        const u = updateReservation(r.id, {seatId:d.seatId}, {toast:false, stil:true, render:false, actie:'Aan tafel gezet in de kassa', faal:'Niet aan tafel gezet'});
        if (!u.ok){ const m = ((u.errors || [])[0] || {}).msg || 'Die tafel is niet vrij.'; return sync ? {ok:false, conflict:`${r.name} kon niet op ${seatNaam(d.seatId)}: ${m}`, resId:r.id} : {ok:false, fout:m}; }
      }
      /* bezoekstatus gaat alleen vooruit: een late melding zet een gast die al zit niet terug */
      const doel = e.soort === 'aankomst' ? 'aangekomen' : e.soort === 'zet' ? 'gezeten' : 'klaar';
      if (POS_VOLGORDE[r.visit] == null || POS_VOLGORDE[r.visit] < POS_VOLGORDE[doel]){
        const u = changeVisitState(r.id, doel); if (!u || u.ok === false) return {ok:false, fout:'Status niet gewijzigd.'};
      }
      return {ok:true};
    }
    case 'verplaats': {
      const u = updateReservation(r.id, {seatId:d.seatId}, {toast:false, stil:true, render:false, actie:'Tafel verplaatst in de kassa', faal:'Niet verplaatst'});
      if (!u.ok){ const m = ((u.errors || [])[0] || {}).msg || 'Die tafel is niet vrij.'; return sync ? {ok:false, conflict:`${r.name} kon niet naar ${seatNaam(d.seatId)}: ${m}`, resId:r.id} : {ok:false, fout:m}; }
      return {ok:true};
    }
    case 'wijzig': {
      if (veranderd) return {ok:false, conflict:`${r.name} is in Reserveringen gewijzigd terwijl de kassa offline was; jouw wijziging is niet doorgevoerd. Controleer en voer opnieuw in.`, resId:r.id};
      const u = updateReservation(r.id, d.patch, {toast:false, stil:true, render:false, channel:'offline', faal:'Niet gewijzigd'});
      if (!u.ok){ const m = ((u.errors || [])[0] || {}).msg || 'Niet toegestaan.'; return sync ? {ok:false, conflict:`${r.name}: wijziging geweigerd — ${m}`, resId:r.id} : {ok:false, fout:m}; }
      return {ok:true};
    }
    case 'annuleer':
    case 'noshow': {
      const st = e.soort === 'annuleer' ? 'gean' : 'no';
      if (r.st === st) return {ok:true};
      const u = changeBookingStatus(r.id, st);
      return u && u.ok !== false ? {ok:true} : {ok:false, fout:'Niet toegestaan voor je rol.'};
    }
    case 'voordeel': {
      const u = voordeelGebruik(r, d.vid, d.aantal, {id:d.gebruikId, orderId:d.orderId, regelId:d.regelId, apparaat:e.apparaat, door:e.door,
                                                    op:e.tijd, sync, offline:sync});
      if (!u.ok) return {ok:false, fout:u.reden === 'op' ? 'Dit voordeel is al gebruikt.' : u.reden === 'niet-levend' ? 'De reservering is geannuleerd.' : 'Niet toegepast.'};
      if (u.conflict) return {ok:true, conflict:`${r.name}: het voordeel was in Reserveringen al gebruikt; in de kassa is het offline nog eens gegeven. Bepaal of het zo blijft.`, resId:r.id};
      return {ok:true};
    }
    case 'voordeelTerug': return voordeelTerug(r, d.vid, d.gebruikId, d.reden, {door:e.door, op:e.tijd});
    case 'voordeelBedrag': return voordeelBedrag(r, d.vid, d.gebruikId, d.bedrag);
  }
  return {ok:false, fout:'Onbekende handeling.'};
}
/* verbinding herstellen: wachtrij op volgorde verwerken, dan verversen */
function posSynchroniseer(){
  const regels = [];
  S.pos.outbox.forEach(e => {
    const u = posVoerUit(e, true);
    regels.push({e, u});
    S.pos.verzonden.push(e);
    if (e.soort === 'nieuw' && u.resId) S.pos.orders.forEach(o => { if (o.resId === e.id) o.resId = u.resId; });
    if (u.conflict && !u.al) S.pos.conflicten.unshift({id:nieuwId('cf'), e, tekst:u.conflict, resId:u.resId || e.resId, opgelost:false, tijd:hhmm(nowMin())});
  });
  S.pos.outbox = [];
  S.pos.rapport = {tijd:posStempel(), n:regels.length, ok:regels.filter(x => x.u.ok && !x.u.conflict).length,
                   conflicten:regels.filter(x => x.u.conflict).length, fouten:regels.filter(x => !x.u.ok && !x.u.conflict).length};
  posVerversen();
}
const POS_VOLGORDE = {verwacht:0, aangekomen:1, gezeten:2, klaar:3};
const POS_SOORT = {aankomst:'Gast gearriveerd', zet:'Aan tafel gezet', verplaats:'Tafel verplaatst', nieuw:'Nieuwe reservering', wijzig:'Reservering gewijzigd',
                   annuleer:'Geannuleerd', noshow:'No-show', klaar:'Afgerekend en vertrokken', voordeel:'Voordeel toegepast', voordeelTerug:'Voordeel teruggedraaid', voordeelBedrag:'Kortingsbedrag vastgelegd'};

/* ---------- 6. bestellingen en rekeningen (de kassa is hier de bron) ---------- */
const posOrder = () => S.pos.orders.find(o => o.id === S.pos.order) || null;
/* een open rekening op deze tafel, ook als de rekening op een combinatie staat die de tafel omvat */
const posOrderVan = sid => S.pos.orders.find(o => o.status === 'open' && (o.seatId === sid || seatTafelIds({seatId:o.seatId}).includes(sid))) || null;
const posOrderBijRes = resId => S.pos.orders.find(o => o.status === 'open' && o.resId === resId) || null;
function vdPast(v, l){
  if (!v || v.soort !== 'product' || !l || l.vd) return false;
  if (v.product) return l.pid === v.product;
  return v.groep ? l.g === v.groep : false;
}
/* bedragen in centen. Gratis producten worden op hun eigen regel verrekend;
   rekeningkortingen worden naar rato over de regels verdeeld (laatste regel
   krijgt de afronding), zodat btw klopt en een gesplitste rekening samen
   precies één keer de korting heeft */
function posBereken(o, alleen){
  const regels = o.regels.map(l => { const bruto = l.c * l.aantal, gratis = l.vd ? l.c * l.vd.aantal : 0; return {l, bruto, gratis, netto:bruto - gratis, korting:0}; });
  const basis = regels.reduce((a, x) => a + x.netto, 0);
  const kortingen = o.kortingen.map(k => {
    const doel = regels.filter(x => x.netto > 0 && (k.soort !== 'pct_groep' || x.l.g === k.groep));
    const grond = doel.reduce((a, x) => a + x.netto, 0);
    const bedrag = k.soort === 'eur_rekening' ? Math.min(Math.round((+k.waarde || 0) * 100), grond) : Math.round(grond * (+k.waarde || 0) / 100);
    let rest = bedrag;
    doel.forEach((x, i) => { const deel = i === doel.length - 1 ? rest : Math.round(bedrag * x.netto / (grond || 1)); x.korting += deel; rest -= deel; });
    return {k, grond, bedrag};
  });
  const set = alleen ? new Set(alleen) : null;
  const sel = set ? regels.filter(x => set.has(x.l.id)) : regels;
  const subtotaal = sel.reduce((a, x) => a + x.bruto, 0), gratis = sel.reduce((a, x) => a + x.gratis, 0), korting = sel.reduce((a, x) => a + x.korting, 0);
  const btw = {};
  sel.forEach(x => { const n = x.netto - x.korting; btw[x.l.btw] = (btw[x.l.btw] || 0) + Math.round(n * x.l.btw / (100 + x.l.btw)); });
  return {regels:sel, kortingen, subtotaal, gratis, korting, totaal:subtotaal - gratis - korting, btw, basis};
}
function posTafelOpen(seatId, resId){
  if (!can('res.phase')) { requirePerm('res.phase', 'een tafel openen'); return; }
  /* een reservering op een combinatie (T3 + T4) opent de rekening op die combinatie */
  const c0 = resId ? posRes(resId) : null;
  if (c0 && c0.seatId && c0.seatId !== seatId && posTafelsVan(c0).includes(seatId)) seatId = c0.seatId;
  let o = posOrderVan(seatId);
  if (o && resId && o.resId && o.resId !== resId){ toast(`${seatNaam(seatId)} heeft al een open rekening.`); return; }
  if (!o){
    if (resId){
      const c = posRes(resId);
      /* tafel openen voor een gast = aan tafel gezet (en zo nodig aan deze tafel gekoppeld) */
      if (c && (c.visit !== 'gezeten' || c.seatId !== seatId)){
        const u = posActie('zet', resId, {seatId});
        if (!u.ok){ toast(`Niet geopend — ${u.fout || 'die tafel is niet vrij'}`); render(); return; }
      }
    }
    o = {id:nieuwId('ord'), seatId, resId:resId || null, regels:[], kortingen:[], status:'open', geopend:hhmm(nowMin()), door:meNaam(), delen:null};
    S.pos.orders.push(o);
  }
  S.pos.order = o.id; S.pos.scherm = 'tafel'; S.pos.splits = null; S.pos.verplaats = null; S.pos.paneel = null; S.pos.hhTab = 'bon';
  render();
}
function posWalkin(seatId, pax){
  if (!requirePerm('res.walkin', 'een walk-in openen')) return;
  const m = roundOperator(nowMin());
  const cand = {date:S.today, t:hhmm(m), dur:stayFor(pax, S.today, m), name:'Walk-in', pax, seatId, st:'bev', src:'walkin', tel:'', mail:'', note:'',
                arr:'geen', tags:[], visit:'gezeten', arrivedAt:nowMin(), seatedAt:nowMin(), ph:null};
  const u = posActie('nieuw', null, {cand});
  if (!u.ok){ toast(`Niet geopend — ${u.fout || 'die tafel is niet vrij'}`); return; }
  const resId = u.resId || u.id;
  const o = {id:nieuwId('ord'), seatId, resId, regels:[], kortingen:[], status:'open', geopend:hhmm(m), door:meNaam(), delen:null};
  S.pos.orders.push(o);
  S.pos.order = o.id; S.pos.scherm = 'tafel'; S.pos.paneel = null; S.pos.hhTab = 'bestel';
  render();
}
function posBestel(pid){
  const o = posOrder(), p = posProd(pid); if (!o || !p || o.status !== 'open') return;
  const l = o.regels.find(x => x.pid === pid && !x.vd);
  if (l) l.aantal++; else o.regels.push({id:nieuwId('rg'), pid, naam:p.n, c:p.c, btw:p.btw, g:p.g, aantal:1, vd:null});
  render();
}
/* een regel met een toegepast voordeel verkleinen = het voordeel terugdraaien (met reden in de historie) */
function posRegel(regelId, d){
  const o = posOrder(); if (!o || o.status !== 'open') return;
  const l = o.regels.find(x => x.id === regelId); if (!l) return;
  if (l.vd && d < 0){ posTerug(regelId, 'Regel verwijderd van de rekening'); return; }
  l.aantal += d;
  if (l.aantal <= 0) o.regels = o.regels.filter(x => x.id !== regelId);
  render();
}
function posToepassen(vid, regelId){
  if (!requirePerm('res.phase', 'voordelen toepassen')) return;
  const o = posOrder(); if (!o || !o.resId) return;
  const c = posRes(o.resId); const v = c && (c.voordelen || []).find(x => x.id === vid);
  const l = o.regels.find(x => x.id === regelId);
  if (!v || !vdPast(v, l)){ toast('Dit product valt niet onder het voordeel.'); return; }
  const rest = vdRest(v); if (!rest){ toast('Dit voordeel is al gebruikt.'); return; }
  const k = Math.min(rest, l.aantal);
  let doel = l;
  if (l.aantal > k){ l.aantal -= k; doel = Object.assign({}, l, {id:nieuwId('rg'), aantal:k, vd:null}); o.regels.splice(o.regels.indexOf(l) + 1, 0, doel); }
  const gid = nieuwId('gb');
  const u = posActie('voordeel', o.resId, {vid, aantal:k, gebruikId:gid, orderId:o.id, regelId:doel.id});
  if (!u.ok){
    if (doel !== l){ l.aantal += k; o.regels = o.regels.filter(x => x.id !== doel.id); }
    toast(`Niet toegepast — ${u.fout || 'probeer het opnieuw'}`); render(); return;
  }
  doel.vd = {vid, gebruikId:gid, aantal:k, label:v.label};
  toast(`${k}× ${v.label} toegepast op de rekening.`);
  render();
}
function posKorting(vid){
  if (!requirePerm('res.phase', 'voordelen toepassen')) return;
  const o = posOrder(); if (!o || !o.resId) return;
  const c = posRes(o.resId); const v = c && (c.voordelen || []).find(x => x.id === vid);
  if (!v || v.soort !== 'korting'){ return; }
  if (o.kortingen.some(k => k.vid === vid)){ toast('Deze korting staat al op de rekening.'); return; }
  if (!vdRest(v)){ toast('Deze korting is al gebruikt.'); return; }
  const gid = nieuwId('gb');
  const u = posActie('voordeel', o.resId, {vid, aantal:1, gebruikId:gid, orderId:o.id});
  if (!u.ok){ toast(`Niet toegepast — ${u.fout || 'probeer het opnieuw'}`); render(); return; }
  o.kortingen.push({id:nieuwId('kt'), vid, gebruikId:gid, soort:v.korting.soort, waarde:v.korting.waarde, groep:v.korting.groep, label:v.label});
  toast(`${v.label} op de rekening.`);
  render();
}
/* terugdraaien is een correctie op een financiële handeling: res.edit, zoals in Reserveringen */
function posTerug(id, reden){
  if (!requirePerm('res.edit', 'een toegepast voordeel terugdraaien')) return;
  const o = posOrder(); if (!o || o.status !== 'open') return;
  const l = o.regels.find(x => x.id === id), k = o.kortingen.find(x => x.id === id);
  const doel = l && l.vd ? {vid:l.vd.vid, gebruikId:l.vd.gebruikId} : k ? {vid:k.vid, gebruikId:k.gebruikId} : null;
  if (!doel) return;
  const u = posActie('voordeelTerug', o.resId, Object.assign({reden:reden || 'Teruggedraaid op de rekening'}, doel));
  if (!u.ok){ toast('Niet teruggedraaid.'); return; }
  if (l){ l.vd = null; const zelfde = o.regels.find(x => x.id !== l.id && x.pid === l.pid && !x.vd); if (zelfde){ zelfde.aantal += l.aantal; o.regels = o.regels.filter(x => x.id !== l.id); } }
  if (k) o.kortingen = o.kortingen.filter(x => x.id !== k.id);
  toast('Teruggedraaid: het voordeel is weer beschikbaar.');
  render();
}
/* welke tafels kan deze reservering krijgen? Met verbinding precies de controle die
   Reserveringen bij het wijzigen doet (validateReservation met de nieuwe tafel); zonder
   verbinding alleen wat de kassa zelf weet (geen open rekening, genoeg plaatsen) */
function posTafelKan(resId, seatId){
  const t = allTables().find(x => x.id === seatId); if (!t) return false;
  const c = resId ? posRes(resId) : null, pax = c ? c.pax : 1;
  if (t.s < pax || (t.min || 1) > pax) return false;
  const o = posOrderVan(seatId); if (o && o.resId !== resId) return false;
  if (!S.pos.net || !resId) return S.pos.net ? seatFree(S.today, roundOperator(nowMin()), 90, seatId, null) : true;
  const r = findRes(resId); if (!r) return false;
  return validateReservation(Object.assign({}, r, {seatId, zoneId:null}), {ignoreId:r.id, channel:'offline'}).ok;
}
function posVrijeTafels(o){
  return allTables().filter(t => t.id !== o.seatId && !seatTafelIds({seatId:o.seatId}).includes(t.id) && posTafelKan(o.resId, t.id));
}
function posVerplaatsNaar(seatId){
  const o = posOrder(); if (!o) return;
  if (o.resId){
    const u = posActie('verplaats', o.resId, {seatId});
    if (!u.ok){ toast(`Niet verplaatst — ${u.fout || 'die tafel is niet vrij'}`); return; }
  }
  const van = seatNaam(o.seatId);
  o.seatId = seatId; S.pos.verplaats = null;
  toast(`Verplaatst van ${van} naar ${seatNaam(seatId)}. Afspraken en kortingen gaan mee.`);
  render();
}
function posSplitsAan(){
  const o = posOrder(); if (!o || !o.regels.length) return;
  S.pos.splits = {orderId:o.id, deel2:[], betaald:[]}; render();
}
function posDeelWissel(regelId){
  const s = S.pos.splits; if (!s || s.betaald.length) return;
  s.deel2 = s.deel2.includes(regelId) ? s.deel2.filter(x => x !== regelId) : s.deel2.concat([regelId]); render();
}
function posDelen(o){
  const s = S.pos.splits; if (!s || s.orderId !== o.id) return null;
  const d2 = o.regels.filter(l => s.deel2.includes(l.id)).map(l => l.id), d1 = o.regels.filter(l => !s.deel2.includes(l.id)).map(l => l.id);
  return [d1, d2];
}
/* afrekenen (simulatie): kortingsbedragen definitief, tafel dicht, bezoek klaar */
function posBetaal(deel){
  const o = posOrder(); if (!o || o.status !== 'open') return;
  const delen = posDelen(o);
  if (delen && deel != null){
    const s = S.pos.splits;
    if (!s.betaald.includes(deel)) s.betaald.push(deel);
    const b = posBereken(o, delen[deel]);
    toast(`Deel ${deel + 1} afgerekend: ${posEuro(b.totaal)} — simulatie, er is niet echt betaald.`);
    if (s.betaald.length < 2 && delen[1 - deel].length){ render(); return; }
  }
  const b = posBereken(o);
  b.kortingen.forEach(x => posActie('voordeelBedrag', o.resId, {vid:x.k.vid, gebruikId:x.k.gebruikId, bedrag:x.bedrag}));
  o.status = 'betaald'; o.betaald = hhmm(nowMin()); o.totaal = b.totaal;
  if (o.resId) posActie('klaar', o.resId);
  if (!delen) toast(`Afgerekend: ${posEuro(b.totaal)} — simulatie, er is niet echt betaald.`);
  S.pos.splits = null; S.pos.order = null; S.pos.scherm = 'tafels';
  render();
}

/* ---------- 7. schermen ---------- */
function posSt(c){
  if (!c) return '';
  if (c.voorlopig) return `<span class="pos-st wacht">${ic('clock')}Nog niet bevestigd</span>`;
  if (c.st === 'gean') return `<span class="pos-st weg">${ic('x')}Geannuleerd</span>`;
  if (c.st === 'no') return `<span class="pos-st weg">${ic('x')}No-show</span>`;
  if (c.visit === 'gezeten') return `<span class="pos-st binnen">${ic('seat')}Aan tafel</span>`;
  if (c.visit === 'aangekomen') return `<span class="pos-st binnen">${ic('check')}Gearriveerd</span>`;
  if (c.visit === 'klaar') return `<span class="pos-st klaar">${ic('check')}Vertrokken</span>`;
  return `<span class="pos-st verwacht">${ic('clock')}Verwacht</span>`;
}
const posWachtLbl = c => c && c.wacht ? `<span class="pos-wacht">${ic('clock')}wacht op synchronisatie</span>` : '';
function posSimBalk(){
  const P = S.pos;
  return `<div class="pos-sim" role="region" aria-label="Simulatie-instellingen">
    <span><b>Simulatie</b> · Guestit Kassa in hetzelfde prototype, met dezelfde reserveringsengine. Netwerk en betalen zijn nagebootst.</span>
    <span class="sp"></span>
    <span class="seg" role="group" aria-label="Apparaat">
      <button type="button" class="${P.vorm === 'kassa' ? 'on' : ''}" data-actie="pos" data-pos="vorm" data-vorm="kassa">${ic('pos')} Kassa</button>
      <button type="button" class="${P.vorm === 'handheld' ? 'on' : ''}" data-actie="pos" data-pos="vorm" data-vorm="handheld">${ic('hand')} Handheld</button></span>
    ${P.net ? `<button type="button" class="btn-secondary" data-actie="pos" data-pos="net" data-aan="0">${ic('wifioff')} Verbinding verbreken</button>`
            : `<button type="button" class="btn-primary" data-actie="pos" data-pos="net" data-aan="1">${ic('wifi')} Verbinding herstellen</button>`}
    ${P.verzonden.length && P.net ? `<button type="button" class="btn-text" data-actie="pos" data-pos="herhaal" title="Stuurt de laatst verwerkte handelingen nog eens, zoals bij een time-out">${ic('sync')} Opnieuw verzenden</button>` : ''}
  </div>`;
}
function posKop(){
  const P = S.pos, nu = nowMin();
  const binnenkort = posResOp(S.today).filter(c => posLevend(c) && c.visit === 'verwacht' && mins(c.t) >= nu - 15 && mins(c.t) <= nu + 60).length;
  const sync = P.outbox.length + P.conflicten.filter(c => !c.opgelost).length;
  const tab = (k, i, l, n) => `<button type="button" class="tab ${P.scherm === k || (k === 'tafels' && P.scherm === 'tafel') ? 'on' : ''}" data-actie="pos" data-pos="scherm" data-scherm="${k}">${ic(i)}${l}${n ? `<span class="tel">${n}</span>` : ''}</button>`;
  return `<div class="pos-kop">
    <span class="merk">${ic('pos')} Guestit Kassa</span><span class="wie">${esc(POS_APPARAAT[P.vorm])} · ${esc(meNaam())}</span>
    <span class="sp"></span>
    ${tab('tafels', 'layout', 'Tafels', 0)}${tab('res', 'cal', 'Reserveringen', binnenkort)}${tab('sync', 'sync', 'Sync', sync)}
    <span class="pos-net ${P.net ? '' : 'uit'}" role="status">${ic(P.net ? 'wifi' : 'wifioff')}${P.net ? `Verbonden · ${esc(P.stand || '')}` : `Geen verbinding · stand ${esc(P.stand || '—')}`}</span>
  </div>`;
}
function posStale(){
  const n = S.pos.outbox.length;
  return `<div class="pos-stale" role="status">${ic('help')}<span><b>Geen verbinding met Guestit Reserveringen.</b> Je ziet de reserveringen zoals ze om ${esc(S.pos.stand || '—')} waren;
    nieuwe online boekingen en wijzigingen komen binnen zodra de verbinding terug is. Wat je nu doet, wordt bewaard en daarna verwerkt${n ? ` (${n} ${n === 1 ? 'handeling' : 'handelingen'} in de wachtrij)` : ''}.
    Beschikbaarheid en nog niet gebruikte voordelen zijn niet gegarandeerd.</span></div>`;
}
SCR.pos = () => {
  if (!posAan()) return `<div class="screenhead"><div><h1>Kassa</h1><p class="sub">Guestit Kassa is niet gekoppeld.</p></div></div>
    <div class="vmsg waar">${ic('help')}<span>Koppel Guestit Kassa bij Integraties om reserveringen, tafels en afspraken in de kassa te zien. Zonder kassa werkt Reserveringen gewoon zelfstandig.</span>
      <button type="button" class="btn-secondary" onclick="go('intg')">Naar integraties</button></div>`;
  posVerversen();
  const P = S.pos;
  /* een smal scherm is een handheld, tenzij iemand zelf een vorm koos */
  if (!P.vormGezet && typeof window !== 'undefined' && window.innerWidth < 700) P.vorm = 'handheld';
  if (P.scherm === 'tafel' && !posOrder()) P.scherm = 'tafels';
  const body = P.scherm === 'res' ? posResScherm() : P.scherm === 'tafel' ? posTafelScherm() : P.scherm === 'sync' ? posSyncScherm() : posTafelsScherm();
  return `<div class="kassa ${P.vorm === 'handheld' ? 'hh' : ''}" data-vorm="${P.vorm}">${posSimBalk()}${posKop()}${P.net ? '' : posStale()}${body}</div>`;
};

/* -- tafels -- */
function posTafelInfo(t){
  const o = posOrderVan(t.id);
  const vandaag = posResOp(S.today).filter(c => posLevend(c) && posTafelsVan(c).includes(t.id));
  const binnen = vandaag.find(c => posBinnen(c));
  const nu = nowMin();
  const straks = vandaag.filter(c => c.visit === 'verwacht' && mins(c.t) >= nu - 30).sort((a, b) => mins(a.t) - mins(b.t))[0];
  const res = o && o.resId ? posRes(o.resId) : binnen || null;
  const bx = res && (res.voordelen || []).some(vdOpen);
  return {o, binnen, straks, res, bx};
}
function posTafelsScherm(){
  const P = S.pos;
  const zones = S.zones.filter(z => z.tables.length);
  const zone = zones.find(z => z.id === P.zone) || zones[0];
  const tafels = allTables().filter(t => t.zid === zone.id);
  const sel = P.paneel ? allTables().find(t => t.id === P.paneel) : null;
  return `<div class="pos-lay">
    <div>
      <div class="pos-zones" role="group" aria-label="Zone">${zones.map(z => `<button type="button" class="chip ${z.id === zone.id ? 'on' : ''}" aria-pressed="${z.id === zone.id}" data-actie="pos" data-pos="zone" data-zone="${esc(z.id)}">${esc(z.name)}</button>`).join('')}</div>
      <div class="pos-tafels" style="margin-top:10px">${tafels.map(t => { const i = posTafelInfo(t);
        const cls = i.o || i.binnen ? 'bezet' : i.straks ? 'gereserveerd' : '';
        const st = i.o ? `<b>${esc(i.res ? i.res.name : 'Open rekening')}</b><br>${posEuro(posBereken(i.o).totaal)}`
          : i.binnen ? `<b>${esc(i.binnen.name)}</b><br>${i.binnen.pax} pers. · ${(VISIT[i.binnen.visit] || {}).l || ''}`
          : i.straks ? `Gereserveerd ${esc(i.straks.t)}<br><b>${esc(i.straks.name)}</b> · ${i.straks.pax}` : `Vrij · ${t.s} pl.`;
        return `<button type="button" class="pos-tafel ${cls} ${sel && sel.id === t.id ? 'sel' : ''}" data-actie="pos" data-pos="tafel" data-seat-id="${esc(t.id)}"
          aria-label="Tafel ${esc(t.n)}${i.bx ? ', met een openstaand voordeel' : ''}">
          <span class="nm">${esc(t.n)}</span><span class="st">${st}</span>${i.bx ? `<span class="bx" aria-hidden="true">${ic('gift')}</span>` : ''}</button>`; }).join('')}</div>
    </div>
    <aside class="pos-paneel" aria-label="Tafel">${sel ? posTafelPaneel(sel) : `<div class="pos-leeg">Tik op een tafel om hem te openen, een reservering te koppelen of een walk-in te plaatsen.
      Een cadeau-icoon betekent: deze gasten hebben een afspraak die nog niet gebruikt is.</div>`}</aside>
  </div>`;
}
function posTafelPaneel(t){
  const i = posTafelInfo(t), P = S.pos;
  if (i.o) return `<h2>Tafel ${esc(t.n)}</h2><p class="meta">${i.res ? esc(i.res.name) + ' · ' + i.res.pax + ' pers.' : 'Open rekening'} · sinds ${esc(i.o.geopend)}</p>
    ${i.res ? posVoordelenLijst(i.res, false) : ''}
    <div class="acties"><button type="button" class="btn-primary" data-actie="pos" data-pos="open" data-seat-id="${esc(t.id)}">${ic('receipt')} Rekening openen · ${posEuro(posBereken(i.o).totaal)}</button></div>`;
  const kandidaten = posResOp(S.today).filter(c => posLevend(c) && c.visit !== 'klaar' && !posOrderBijRes(c.id) && (c.visit === 'aangekomen' || c.visit === 'verwacht')
    && !(posTafelsVan(c).includes(t.id) && (c === i.straks || c === i.binnen))).slice(0, 8);
  const hier = i.binnen || i.straks;
  const pax = P.walkPax || 2;
  return `<h2>Tafel ${esc(t.n)}</h2><p class="meta">${esc(t.zone)} · ${t.s} plaatsen</p>
    ${hier ? `<div class="pos-notitie"><b>${hier === i.binnen ? 'Aan deze tafel' : 'Gereserveerd'}</b>${esc(hier.t)} · ${esc(hier.name)} · ${hier.pax} pers.${hier.note ? '<br>' + esc(hier.note) : ''}</div>
      ${posVoordelenLijst(hier, false)}
      <div class="acties">
        ${hier.visit === 'verwacht' ? `<button type="button" class="btn-secondary" data-actie="pos" data-pos="actie" data-soort="aankomst" data-res="${esc(hier.id)}">${ic('check')} Gast gearriveerd</button>` : ''}
        <button type="button" class="btn-primary" data-actie="pos" data-pos="open" data-seat-id="${esc(t.id)}" data-res="${esc(hier.id)}">${ic('receipt')} Tafel openen voor ${esc(hier.name)}</button>
      </div>` : ''}
    ${kandidaten.length ? `<div><p class="t-label" style="margin:4px 0 6px">Reservering koppelen</p><div class="pos-lijst">${kandidaten.map(c => `
      <button type="button" class="pos-rij" data-actie="pos" data-pos="open" data-seat-id="${esc(t.id)}" data-res="${esc(c.id)}">
        <span class="tm">${esc(c.t)}</span><span><span class="nm"><span class="n">${esc(c.name)}</span>${(c.voordelen || []).some(vdOpen) ? `<span class="ics">${ic('gift')}</span>` : ''}</span>
        <span class="sub">${c.pax} pers.${c.seatId ? ' · ' + esc(seatNaam(c.seatId)) : ' · nog geen tafel'}</span></span>${posSt(c)}</button>`).join('')}</div></div>` : ''}
    <div><p class="t-label" style="margin:4px 0 6px">Walk-in</p>
      <div class="rowflex" style="gap:6px;flex-wrap:wrap">${[1, 2, 3, 4, 5, 6].map(n => `<button type="button" class="chip ${pax === n ? 'on' : ''}" aria-pressed="${pax === n}" data-actie="pos" data-pos="walkpax" data-pax="${n}">${n}</button>`).join('')}</div>
      <div class="acties" style="margin-top:8px"><button type="button" class="btn-secondary" data-actie="pos" data-pos="walkin" data-seat-id="${esc(t.id)}">${ic('users')} Walk-in van ${pax} openen</button></div></div>`;
}
/* de afspraken van een reservering, zoals de bediening ze ziet */
function posVoordelenLijst(c, metActies, o){
  const l = (c.voordelen || []);
  if (!l.length) return '';
  return `<div class="pos-vd" aria-label="Afspraken bij deze reservering">${l.map(v => {
    const st = vdStatus(v), klaar = st.k === 'klaar';
    let act = '';
    if (metActies && o && o.status === 'open' && st.k !== 'info'){
      if (v.soort === 'korting'){
        const k = o.kortingen.find(x => x.vid === v.id);
        act = k ? `<button type="button" class="btn-text" data-actie="pos" data-pos="terug" data-id="${esc(k.id)}">Terugdraaien</button>`
          : vdRest(v) ? `<button type="button" class="btn-primary" data-actie="pos" data-pos="korting" data-vid="${esc(v.id)}">Toepassen</button>` : '';
      } else if (vdRest(v)){
        const l2 = o.regels.find(x => vdPast(v, x));
        act = l2 ? `<button type="button" class="btn-primary" data-actie="pos" data-pos="toepas" data-vid="${esc(v.id)}" data-regel="${esc(l2.id)}">Toepassen op ${esc(l2.naam)}</button>`
                 : `<span class="t-sm ink2">Bestel ${esc(v.product ? (posProd(v.product) || {}).n || '' : posGroepNaam(v.groep).toLowerCase())} om toe te passen</span>`;
      }
    }
    return `<div class="pos-vdr ${klaar ? 'klaar' : ''} ${st.k === 'conflict' ? 'conflict' : ''}">
      <span class="ic">${ic(vdIc(v))}</span>
      <span class="tx"><b>${esc(vdTitel(v))}</b><span>${esc(st.t)}${v.voorwaarden ? ' · ' + esc(v.voorwaarden) : ''}${klaar && vdLaatste(v) ? ' · ' + esc(vdLaatste(v)) : ''}</span></span>
      <span class="act">${act}</span></div>`; }).join('')}</div>`;
}

/* -- reserveringen -- */
function posResScherm(){
  const P = S.pos;
  const iso = P.resDatum || S.today;
  const inCache = posDatumInCache(iso);
  const q = String(P.resQ || '').trim().toLowerCase();
  const lijst = (inCache ? posResOp(iso) : []).filter(c => {
    if (P.resFilter === 'verwacht' && !(posLevend(c) && c.visit === 'verwacht')) return false;
    if (P.resFilter === 'binnen' && !posBinnen(c)) return false;
    if (P.resFilter === 'klaar' && !(c.visit === 'klaar' || !posLevend(c))) return false;
    if (!q) return true;
    return (c.name || '').toLowerCase().includes(q) || c.t.startsWith(q) || (seatNaam(c.seatId) || '').toLowerCase() === q || (seatNaam(c.seatId) || '').toLowerCase().includes(q);
  });
  const sel = P.sel ? posRes(P.sel) : null;
  const dag = d => `<button type="button" class="chip ${iso === d ? 'on' : ''}" aria-pressed="${iso === d}" data-actie="pos" data-pos="datum" data-dag="${d}">${esc(gDateLbl(d))}</button>`;
  return `<div class="pos-lay">
    <div style="display:flex;flex-direction:column;gap:10px;min-width:0">
      <div class="pos-zoekrij">
        ${dag(S.today)}${dag(isoAdd(S.today, 1))}
        <input type="date" aria-label="Andere datum" value="${iso}" onchange="posDatumZet(this.value)">
        <button type="button" class="btn-primary" data-actie="pos" data-pos="nieuw">${ic('plus')} Nieuwe reservering</button>
      </div>
      <div class="pos-zoekrij">
        <input type="search" id="posZoek" placeholder="Zoek op naam, tijd of tafel" aria-label="Zoek op naam, tijd of tafel" value="${esc(P.resQ || '')}" oninput="posZoekZet(this.value)">
        <span class="seg" role="group" aria-label="Status">${[['alle','Alle'],['verwacht','Verwacht'],['binnen','Binnen'],['klaar','Klaar']].map(([k, l]) =>
          `<button type="button" class="${(P.resFilter || 'alle') === k ? 'on' : ''}" data-actie="pos" data-pos="filter" data-f="${k}">${l}</button>`).join('')}</span>
      </div>
      ${!inCache ? `<div class="pos-stale">${ic('help')}<span>${nlDate(iso)} staat niet in de lokale kopie (alleen vandaag en de komende ${POS_DAGEN} dagen). ${P.net ? '' : 'Zonder verbinding kan de kassa deze dag niet ophalen.'}</span></div>` : ''}
      <div class="pos-lijst" role="list" aria-label="Reserveringen ${esc(gDateLbl(iso))}">${lijst.map(c => `
        <button type="button" role="listitem" class="pos-rij ${sel && sel.id === c.id ? 'sel' : ''} ${posLevend(c) ? '' : 'gean'}" data-actie="pos" data-pos="kies" data-res="${esc(c.id)}">
          <span class="tm">${esc(c.t)}</span>
          <span style="min-width:0"><span class="nm">${typeVan(c.typeId) ? typePill(typeVan(c.typeId)) : ''}<span class="n">${esc(c.name)}</span>
            ${(c.voordelen || []).length ? `<span class="ics" title="Afspraken">${(c.voordelen || []).map(v => ic(vdIc(v))).join('')}</span>` : ''}${c.note ? `<span class="ics" style="color:var(--ink-3)" title="Opmerking">${ic('paperclip')}</span>` : ''}</span>
            <span class="sub">${c.pax} pers. · ${c.seatId ? esc(seatNaam(c.seatId)) : 'nog geen tafel'}${c.wacht ? ' · ' : ''}${posWachtLbl(c)}</span></span>
          ${posSt(c)}</button>`).join('') || `<div class="pos-leeg">${q ? 'Niets gevonden voor deze zoekopdracht.' : 'Geen reserveringen op deze dag.'}</div>`}</div>
      ${P.events.length ? `<div class="card pad14" style="box-shadow:none"><p class="t-label" style="margin:0 0 6px">Binnengekomen wijzigingen</p>
        <div class="pos-feed">${P.events.slice(0, 5).map(e => `<div><span class="tm">${esc(e.tijd)}</span><span>${esc(e.tekst)}</span></div>`).join('')}</div></div>` : ''}
    </div>
    <aside class="pos-paneel" aria-label="Reservering">${P.nieuw ? posNieuwForm() : sel ? posResDetail(sel) : `<div class="pos-leeg">Kies een reservering om te zien wie er komt, wat er is afgesproken en om de gast in te checken.</div>`}</aside>
  </div>`;
}
function posResDetail(c){
  const P = S.pos;
  const o = posOrderBijRes(c.id);
  const kanAnnuleren = can('res.cancel');
  const w = P.wijzig && P.wijzig.resId === c.id ? P.wijzig : null;
  return `<div><h2>${esc(c.name)}</h2><p class="meta">${esc(gDateLbl(c.date))} · ${esc(c.t)} · ${c.pax} pers. · ${c.seatId ? esc(seatNaam(c.seatId)) : 'nog geen tafel'}</p>
      <div class="rowflex" style="gap:6px;margin-top:8px;flex-wrap:wrap">${posSt(c)}${typeVan(c.typeId) ? typePill(typeVan(c.typeId)) : ''}${posWachtLbl(c)}</div></div>
    ${c.note ? `<div class="pos-notitie"><b>Opmerking</b>${esc(c.note)}</div>` : ''}
    ${(c.tags || []).length ? `<div class="pos-notitie"><b>Kenmerken</b>${esc(c.tags.join(', '))}</div>` : ''}
    ${posVoordelenLijst(c, false)}
    ${w ? posWijzigForm(c, w) : posLevend(c) && c.visit !== 'klaar' ? `<div class="acties">
      ${c.visit === 'verwacht' && c.date === S.today ? `<button type="button" class="btn-primary" data-actie="pos" data-pos="actie" data-soort="aankomst" data-res="${esc(c.id)}">${ic('check')} Gast gearriveerd</button>` : ''}
      ${o ? `<button type="button" class="btn-primary" data-actie="pos" data-pos="open" data-seat-id="${esc(o.seatId)}" data-res="${esc(c.id)}">${ic('receipt')} Rekening openen · ${esc(seatNaam(o.seatId))}</button>`
          : c.date === S.today && c.seatId ? `<button type="button" class="${c.visit === 'verwacht' ? 'btn-secondary' : 'btn-primary'}" data-actie="pos" data-pos="open" data-seat-id="${esc(c.seatId)}" data-res="${esc(c.id)}">${ic('receipt')} Tafel ${esc(seatNaam(c.seatId))} openen</button>` : ''}
      ${c.date === S.today ? `<button type="button" class="btn-secondary" data-actie="pos" data-pos="kiestafel" data-res="${esc(c.id)}">${ic('seat')} ${c.seatId ? 'Andere tafel' : 'Aan tafel koppelen'}</button>` : ''}
      ${P.kiesTafel === c.id ? posTafelKeuze(c) : ''}
      <button type="button" class="btn-secondary" data-actie="pos" data-pos="wijzig" data-res="${esc(c.id)}">${ic('pencil')} Wijzigen</button>
      ${P.annuleer === c.id ? `<div class="pos-check fout">Annuleren maakt de tafel vrij. Weet je het zeker?</div>
          <button type="button" class="btn-danger" data-actie="pos" data-pos="actie" data-soort="annuleer" data-res="${esc(c.id)}">Ja, annuleren</button>
          <button type="button" class="btn-text" data-actie="pos" data-pos="annuleer" data-res="">Niet annuleren</button>`
        : `<button type="button" class="btn-danger" ${kanAnnuleren ? '' : 'disabled aria-disabled="true"'} data-actie="pos" data-pos="annuleer" data-res="${esc(c.id)}">${ic('x')} Annuleren</button>
           ${kanAnnuleren ? '' : '<span class="t-sm ink3">Je rol mag niet annuleren.</span>'}`}
      ${c.visit === 'verwacht' && c.date === S.today && kanAnnuleren ? `<button type="button" class="btn-text" data-actie="pos" data-pos="actie" data-soort="noshow" data-res="${esc(c.id)}">Markeren als no-show</button>` : ''}
    </div>` : ''}`;
}
function posTafelKeuze(c){
  const vrij = allTables().filter(t => t.id !== c.seatId && posTafelKan(c.id, t.id)).slice(0, 12);
  return `<div class="pos-tijden" role="group" aria-label="Vrije tafels">${vrij.map(t => `<button type="button" class="chip" data-actie="pos" data-pos="zet" data-res="${esc(c.id)}" data-seat-id="${esc(t.id)}">${esc(t.n)} · ${t.s}</button>`).join('')
    || '<span class="t-sm ink2">Geen passende tafel vrij.</span>'}</div>${S.pos.net ? '' : '<span class="t-sm ink2">Zonder verbinding: alleen gecontroleerd tegen wat de kassa weet.</span>'}`;
}
function posTijdenVoor(iso, pax, ignoreId){
  if (!S.pos.net) return null;
  const stap = S.gen.offlineSlot || 15, uit = [];
  aankomstMinuten(iso, 'offline', stap).forEach(m => {
    const dur = stayFor(pax, iso, m);
    const zit = suggestSeats(iso, m, dur, pax, ignoreId || null);
    if (!zit.length) return;
    const v = validateReservation({date:iso, t:hhmm(m), dur, pax, st:'bev', src:'pos', seatId:zit[0].id, id:ignoreId || undefined}, {channel:'offline', ignoreId:ignoreId || null});
    if (v.ok && (iso !== S.today || m >= nowMin())) uit.push(hhmm(m));
  });
  return uit;
}
function posNieuwForm(){
  const f = S.pos.nieuw;
  const tijden = posTijdenVoor(f.date, f.pax);
  return `<form class="pos-form" onsubmit="return false"><h2>Nieuwe reservering</h2>
    <div class="field"><label for="posNNaam">Naam</label><input id="posNNaam" type="text" maxlength="60" value="${esc(f.name)}" oninput="posNieuwVeld('name',this.value)" autocomplete="off"></div>
    <div class="fgrid2">
      <div class="field"><label>Personen</label><div class="stepper"><button type="button" aria-label="Minder" data-actie="pos" data-pos="npax" data-d="-1">−</button><span class="val">${f.pax}</span><button type="button" aria-label="Meer" data-actie="pos" data-pos="npax" data-d="1">+</button></div></div>
      <div class="field"><label for="posNDatum">Datum</label><input id="posNDatum" type="date" value="${f.date}" min="${S.today}" onchange="posNieuwVeld('date',this.value)"></div>
    </div>
    <div class="field"><label>Tijd</label>${tijden ? `<div class="pos-tijden" role="group" aria-label="Beschikbare tijden">${tijden.map(t => `<button type="button" class="chip ${f.t === t ? 'on' : ''}" aria-pressed="${f.t === t}" data-actie="pos" data-pos="ntijd" data-tijd="${t}">${t}</button>`).join('') || '<span class="t-sm ink2">Geen tijd vrij voor dit gezelschap.</span>'}</div>`
      : `<input type="time" value="${esc(f.t || '')}" onchange="posNieuwVeld('t',this.value)" aria-label="Tijd"><span class="hint">Zonder verbinding kan de kassa de beschikbaarheid niet controleren. De reservering wordt gecontroleerd zodra de verbinding terug is en is tot dan niet bevestigd.</span>`}</div>
    <div class="field"><label for="posNTel">Telefoon (optioneel)</label><input id="posNTel" type="tel" inputmode="tel" value="${esc(f.tel)}" oninput="posNieuwVeld('tel',this.value)"></div>
    ${actieveTypes().length ? `<div class="field"><label>Type</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">${actieveTypes().map(t => `<button type="button" class="chip ${f.typeId === t.id ? 'on' : ''}" aria-pressed="${f.typeId === t.id}" data-actie="pos" data-pos="ntype" data-type="${esc(t.id)}">${esc(t.name)}</button>`).join('')}</div></div>` : ''}
    <div class="field"><label for="posNNote">Opmerking</label><input id="posNNote" type="text" maxlength="200" value="${esc(f.note)}" oninput="posNieuwVeld('note',this.value)" placeholder="Allergie of voorkeur"></div>
    ${f.fout ? `<div class="pos-check fout" role="alert">${esc(f.fout)}</div>` : ''}
    <div class="acties"><button type="button" class="btn-primary" data-actie="pos" data-pos="nopslaan">${ic('check')} Reservering opslaan</button>
      <button type="button" class="btn-text" data-actie="pos" data-pos="nweg">Annuleren</button></div></form>`;
}
function posWijzigForm(c, w){
  const tijden = posTijdenVoor(c.date, w.pax, c.id);
  return `<div class="pos-form card pad14" style="box-shadow:none"><p class="t-label" style="margin:0 0 8px">Wijzigen</p>
    <div class="field"><label>Personen</label><div class="stepper"><button type="button" aria-label="Minder" data-actie="pos" data-pos="wpax" data-d="-1">−</button><span class="val">${w.pax}</span><button type="button" aria-label="Meer" data-actie="pos" data-pos="wpax" data-d="1">+</button></div></div>
    <div class="field"><label>Tijd</label>${tijden ? `<div class="pos-tijden">${Array.from(new Set(tijden.concat([c.t]))).sort().map(t => `<button type="button" class="chip ${w.t === t ? 'on' : ''}" aria-pressed="${w.t === t}" data-actie="pos" data-pos="wtijd" data-tijd="${t}">${t}</button>`).join('')}</div>`
      : `<input type="time" value="${esc(w.t)}" onchange="posWijzigVeld('t',this.value)" aria-label="Tijd"><span class="hint">Zonder verbinding: de wijziging wordt gecontroleerd zodra de verbinding terug is.</span>`}</div>
    ${w.fout ? `<div class="pos-check fout" role="alert">${esc(w.fout)}</div>` : ''}
    <div class="acties"><button type="button" class="btn-primary" data-actie="pos" data-pos="wopslaan">${ic('check')} Wijziging opslaan</button>
      <button type="button" class="btn-text" data-actie="pos" data-pos="wweg">Annuleren</button></div></div>`;
}

/* -- tafelscherm: bestellen, afspraken toepassen, splitsen, verplaatsen, afrekenen -- */
function posTafelScherm(){
  const P = S.pos, o = posOrder();
  const c = o.resId ? posRes(o.resId) : null;
  const b = posBereken(o);
  const delen = posDelen(o);
  const hh = P.vorm === 'handheld';
  const tab = P.hhTab || 'bon';
  const cat = P.cat || 'welkom';
  const vdGroepen = c ? (c.voordelen || []).filter(v => v.soort === 'product' && vdRest(v)).map(v => v.groep) : [];
  const producten = `<div><div class="pos-cats" role="group" aria-label="Productgroep">${POS_GROEPEN.map(([k, n]) => `<button type="button" class="chip ${cat === k ? 'on' : ''}" aria-pressed="${cat === k}" data-actie="pos" data-pos="cat" data-g="${k}">${esc(n)}${vdGroepen.includes(k) ? ' ' + ic('gift') : ''}</button>`).join('')}</div>
    <div class="pos-prods">${POS_PRODUCTEN.filter(p => p.g === cat).map(p => `<button type="button" class="pos-prod ${vdGroepen.includes(p.g) ? 'vd' : ''}" data-actie="pos" data-pos="bestel" data-pid="${p.id}"><b>${esc(p.n)}</b><span>${posEuro(p.c)}</span></button>`).join('')}</div></div>`;
  const regel = x => { const l = x.l;
    const tips = c && !l.vd && o.status === 'open' ? (c.voordelen || []).filter(v => vdRest(v) && vdPast(v, l)).map(v => `<button type="button" class="btn-secondary" data-actie="pos" data-pos="toepas" data-vid="${esc(v.id)}" data-regel="${esc(l.id)}">${ic('gift')} Gratis via ${v.bron === 'experience' ? 'Booking Experience' : 'afspraak'}</button>`).join('') : '';
    return `<div class="pos-regel">
      <span class="q"><button type="button" class="btn-quiet" aria-label="Eén ${esc(l.naam)} minder" data-actie="pos" data-pos="regel" data-regel="${esc(l.id)}" data-d="-1">−</button><b>${l.aantal}</b></span>
      <span class="nm">${esc(l.naam)}${l.vd ? `<small class="gratis">${ic('gift')} Gratis · ${esc(l.vd.label)} <button type="button" class="btn-text" style="min-height:40px;padding:0 6px" data-actie="pos" data-pos="terug" data-id="${esc(l.id)}">Terugdraaien</button></small>` : ''}</span>
      <span class="pr">${l.vd ? `<s>${posEuro(x.bruto)}</s><span class="gratis">${posEuro(x.netto)}</span>` : posEuro(x.bruto)}</span>
      ${tips ? `<span class="tip">${tips}</span>` : ''}</div>`; };
  const totalen = bb => `<div class="pos-tot">
      <div class="r"><span>Subtotaal</span><span>${posEuro(bb.subtotaal)}</span></div>
      ${bb.gratis ? `<div class="r k"><span>Gratis producten</span><span>−${posEuro(bb.gratis)}</span></div>` : ''}
      ${bb.korting ? `<div class="r k"><span>Korting</span><span>−${posEuro(bb.korting)}</span></div>` : ''}
      <div class="r t"><span>Totaal</span><span>${posEuro(bb.totaal)}</span></div>
      ${Object.keys(bb.btw).sort().map(k => `<div class="r btw"><span>waarvan btw ${k}%</span><span>${posEuro(bb.btw[k])}</span></div>`).join('')}</div>`;
  const rekening = `<div class="pos-rek">
    <div><h2>${esc(seatNaam(o.seatId))}${c ? ' · ' + esc(c.name) : ''}</h2>
      <p class="meta">${c ? `${c.pax} pers. · gereserveerd ${esc(c.t)}${typeVan(c.typeId) ? ' · ' + esc(typeNaam(c.typeId)) : ''}` : 'Zonder reservering'} · open sinds ${esc(o.geopend)}</p></div>
    ${c && c.note ? `<div class="pos-notitie"><b>Opmerking</b>${esc(c.note)}</div>` : ''}
    ${c ? posVoordelenLijst(c, true, o) : ''}
    ${o.kortingen.length ? `<div class="pos-regels">${b.kortingen.map(x => `<div class="pos-regel"><span class="q">${ic('pct')}</span><span class="nm">${esc(x.k.label)}</span><span class="pr gratis">−${posEuro(x.bedrag)}</span></div>`).join('')}</div>` : ''}
    <div class="pos-regels" aria-label="Rekening">${b.regels.length ? b.regels.map(regel).join('') : '<div class="pos-leeg">Nog niets besteld. Tik op een product.</div>'}</div>
    ${delen ? posSplitsPaneel(o, delen) : totalen(b)}
    ${P.verplaats ? `<div><p class="t-label" style="margin:0 0 6px">Naar welke tafel?</p><div class="pos-tijden">${posVrijeTafels(o).slice(0, 16).map(t => `<button type="button" class="chip" data-actie="pos" data-pos="naar" data-seat-id="${esc(t.id)}">${esc(t.n)} · ${t.s}</button>`).join('') || '<span class="t-sm ink2">Geen tafel vrij.</span>'}</div>
        <button type="button" class="btn-text" data-actie="pos" data-pos="verplaats">Niet verplaatsen</button></div>` : ''}
    ${delen ? '' : `<div class="pos-knoppen">
      <button type="button" class="btn-secondary" ${b.regels.length ? '' : 'disabled aria-disabled="true"'} data-actie="pos" data-pos="splits">${ic('split')} Rekening splitsen</button>
      <button type="button" class="btn-secondary" data-actie="pos" data-pos="verplaats">${ic('seat')} Tafel verplaatsen</button>
      <button type="button" class="btn-primary vol" ${b.regels.length ? '' : 'disabled aria-disabled="true"'} data-actie="pos" data-pos="betaal">${ic('money')} Afrekenen · ${posEuro(b.totaal)}</button></div>`}
  </div>`;
  if (hh) return `<div class="pos-hhseg" role="group" aria-label="Weergave"><button type="button" class="${tab === 'bon' ? 'btn-primary' : 'btn-secondary'}" data-actie="pos" data-pos="hhtab" data-tab="bon">${ic('receipt')} Rekening</button>
      <button type="button" class="${tab === 'bestel' ? 'btn-primary' : 'btn-secondary'}" data-actie="pos" data-pos="hhtab" data-tab="bestel">${ic('plus')} Bestellen</button></div>
    ${tab === 'bestel' ? (c ? posVoordelenLijst(c, true, o) : '') + producten : rekening}`;
  return `<div class="pos-bon">${producten}${rekening}</div>`;
}
function posSplitsPaneel(o, delen){
  const s = S.pos.splits;
  const tot = posBereken(o), b1 = posBereken(o, delen[0]), b2 = posBereken(o, delen[1]);
  const klopt = b1.totaal + b2.totaal === tot.totaal && b1.korting + b2.korting === tot.korting && b1.gratis + b2.gratis === tot.gratis;
  const deel = (i, bb, ids) => `<div class="pos-deel ${s.betaald.includes(i) ? 'betaald' : ''}"><h3>Deel ${i + 1} · ${posEuro(bb.totaal)}</h3>
    ${ids.map(id => { const l = o.regels.find(x => x.id === id); const x = posBereken(o, [id]);
      return `<button type="button" class="rg" ${s.betaald.length ? 'disabled' : ''} data-actie="pos" data-pos="deel" data-regel="${esc(id)}" aria-label="${esc(l.naam)} naar deel ${2 - i}"><span>${l.aantal}× ${esc(l.naam)}${l.vd ? ' (gratis)' : ''}</span><span>${posEuro(x.totaal)}</span></button>`; }).join('') || '<span class="t-sm ink3">Tik links of rechts op een regel om hem te verplaatsen.</span>'}
    ${bb.korting ? `<span class="t-sm ink2">waarvan korting −${posEuro(bb.korting)}</span>` : ''}
    <button type="button" class="${s.betaald.includes(i) ? 'btn-quiet' : 'btn-primary'}" ${s.betaald.includes(i) || !ids.length ? 'disabled' : ''} data-actie="pos" data-pos="betaaldeel" data-deel="${i}">${s.betaald.includes(i) ? 'Afgerekend' : `Deel ${i + 1} afrekenen`}</button></div>`;
  return `<div class="pos-delen">${deel(0, b1, delen[0])}${deel(1, b2, delen[1])}</div>
    <div class="pos-check ${klopt ? '' : 'fout'}">${klopt ? `Samen ${posEuro(b1.totaal + b2.totaal)} = de rekening. Korting en gratis producten tellen één keer mee (${posEuro(tot.korting + tot.gratis)}).` : 'De delen tellen niet op tot de rekening.'}</div>
    ${s.betaald.length ? '' : `<button type="button" class="btn-text" data-actie="pos" data-pos="splitsuit">Niet splitsen</button>`}`;
}

/* -- synchronisatie -- */
function posSyncScherm(){
  const P = S.pos;
  const open = P.conflicten.filter(c => !c.opgelost);
  return `<div class="pos-lay pos-sync">
    <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
      <div class="card pad14" style="box-shadow:none"><h3 class="t-h3">Verbinding met Reserveringen</h3>
        <p class="t-sm ink2" style="margin:4px 0 0">${P.net ? `Verbonden. Wijzigingen komen direct binnen; laatst bijgewerkt ${esc(P.stand)}.` : `Niet verbonden sinds ${esc(P.stand || '—')}. De kassa werkt door met de lokale kopie.`}
          ${P.rapport ? ` Laatste synchronisatie ${esc(P.rapport.tijd)}: ${P.rapport.n} ${P.rapport.n === 1 ? 'handeling' : 'handelingen'}, ${P.rapport.ok} verwerkt, ${P.rapport.conflicten} ${P.rapport.conflicten === 1 ? 'conflict' : 'conflicten'}${P.rapport.fouten ? `, ${P.rapport.fouten} geweigerd` : ''}.` : ''}</p></div>
      <div class="card pad14" style="box-shadow:none"><h3 class="t-h3">Wachtrij <span class="pill neu">${P.outbox.length}</span></h3>
        ${P.outbox.length ? P.outbox.map(e => `<div class="rij"><span class="tm">${esc(e.tijd)}</span><span>${esc(POS_SOORT[e.soort] || e.soort)}${e.resId && posRes(e.resId) ? ' · ' + esc(posRes(e.resId).name) : e.data.cand ? ' · ' + esc(e.data.cand.name) : ''}</span><span class="pos-wacht">${ic('clock')}wacht</span></div>`).join('')
          : '<p class="t-sm ink3" style="margin:6px 0 0">Niets in de wachtrij. Elke handeling heeft een vaste sleutel, zodat hij bij opnieuw verzenden nooit twee keer wordt uitgevoerd.</p>'}</div>
      <div class="card pad14" style="box-shadow:none"><h3 class="t-h3">Binnengekomen wijzigingen</h3>
        <div class="pos-feed" style="margin-top:6px">${P.events.slice(0, 12).map(e => `<div><span class="tm">${esc(e.tijd)}</span><span>${esc(e.tekst)}</span></div>`).join('') || '<span class="t-sm ink3">Nog niets binnengekomen sinds de kassa opende.</span>'}</div></div>
    </div>
    <aside class="pos-paneel" aria-label="Conflicten"><h2>Conflicten <span class="pill ${open.length ? 'neg' : 'neu'}">${open.length}</span></h2>
      <p class="meta">Wat de kassa offline deed en niet zonder meer kon worden verwerkt. Niets is stil overschreven.</p>
      ${open.map(c => `<div class="pos-notitie"><b>${esc(c.tijd)} · ${esc(POS_SOORT[c.e.soort] || c.e.soort)}</b>${esc(c.tekst)}
        <div class="rowflex" style="gap:6px;margin-top:8px;flex-wrap:wrap">
          ${c.resId && findRes(c.resId) && findRes(c.resId).st === 'gean' && can('res.edit') ? `<button type="button" class="btn-secondary" data-actie="pos" data-pos="cfherstel" data-id="${esc(c.id)}">Reservering herstellen</button>` : ''}
          ${c.resId && posRes(c.resId) ? `<button type="button" class="btn-secondary" data-actie="pos" data-pos="cfbekijk" data-id="${esc(c.id)}">Bekijken</button>` : ''}
          <button type="button" class="btn-text" data-actie="pos" data-pos="cfok" data-id="${esc(c.id)}">Afgehandeld</button></div></div>`).join('')
        || '<div class="pos-leeg">Geen conflicten. Regels: reserveringsgegevens (datum, tijd, personen, status) wint Reserveringen; aankomst en tafel op de vloer wint de kassa als de tafel vrij is; voordelen worden nooit dubbel geteld — een dubbel gebruik wordt hier gemeld.</div>'}
    </aside></div>`;
}

/* ---------- 8. invoer ---------- */
let _posZoekT = null;
function posZoekZet(v){ S.pos.resQ = String(v).slice(0, 60); clearTimeout(_posZoekT); _posZoekT = setTimeout(() => render(), 160); }
function posDatumZet(v){
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return;
  S.pos.resDatum = v; S.pos.sel = null;
  if (!posDatumInCache(v) && S.pos.net){ S.pos.extra = (S.pos.extra || []).concat([v]).slice(-3); }
  render();
}
function posNieuwVeld(k, v){
  const f = S.pos.nieuw; if (!f) return;
  if (k === 'name' || k === 'tel' || k === 'note'){ f[k] = String(v).slice(0, k === 'note' ? 200 : 60); return; }
  if (k === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(v))){ f.date = v < S.today ? S.today : v; f.t = null; }
  if (k === 't' && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) f.t = v;
  f.fout = null; render();
}
function posWijzigVeld(k, v){ const w = S.pos.wijzig; if (!w) return; if (k === 't' && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) w.t = v; w.fout = null; render(); }
function posNieuwOpslaan(){
  const f = S.pos.nieuw; if (!f) return;
  if (!requirePerm('res.edit', 'reserveringen maken')) return;
  if (!f.name.trim()){ f.fout = 'Vul een naam in.'; render(); return; }
  if (!f.t){ f.fout = 'Kies een tijd.'; render(); return; }
  const m = mins(f.t), dur = stayFor(f.pax, f.date, m);
  const zit = S.pos.net ? suggestSeats(f.date, m, dur, f.pax, null) : [];
  const cand = {date:f.date, t:f.t, dur, pax:f.pax, seatId:zit.length ? zit[0].id : null, zoneId:null, name:f.name.trim(), src:'pos', st:'bev', tel:f.tel.trim(), mail:'',
                note:f.note.trim(), tags:[], typeId:f.typeId || null, arr:'geen', visit:'verwacht', ph:null};
  const u = posActie('nieuw', null, {cand});
  if (!u.ok){ f.fout = u.fout || 'Niet opgeslagen.'; render(); return; }
  S.pos.nieuw = null; S.pos.sel = u.resId || u.id; S.pos.resDatum = f.date;
  toast(u.offline ? `${cand.name} opgeslagen in de kassa — nog niet bevestigd tot de verbinding terug is.` : `${cand.name} gereserveerd: ${nlDate(f.date)} om ${f.t}.`);
  render();
}
function posWijzigOpslaan(){
  const w = S.pos.wijzig; if (!w) return;
  const c = posRes(w.resId); if (!c) return;
  const patch = {};
  if (w.pax !== c.pax){ patch.pax = w.pax; patch.dur = stayFor(w.pax, c.date, mins(w.t)); }
  if (w.t !== c.t) patch.t = w.t;
  if (!Object.keys(patch).length){ S.pos.wijzig = null; render(); return; }
  const u = posActie('wijzig', c.id, {patch});
  if (!u.ok){ w.fout = u.fout || 'Niet gewijzigd.'; render(); return; }
  S.pos.wijzig = null;
  toast(u.offline ? 'Wijziging bewaard — wordt gecontroleerd zodra de verbinding terug is.' : `${c.name} bijgewerkt.`);
  render();
}
function posKlik(d){
  const P = S.pos;
  switch (d.pos){
    case 'scherm': P.scherm = ['tafels','res','sync'].includes(d.scherm) ? d.scherm : 'tafels'; P.paneel = null; render(); return;
    case 'vorm': P.vorm = d.vorm === 'handheld' ? 'handheld' : 'kassa'; P.vormGezet = true; render(); return;
    case 'net': posNetZet(d.aan === '1'); return;
    case 'herhaal': posHerhaal(); return;
    case 'zone': P.zone = d.zone; P.paneel = null; render(); return;
    case 'tafel': { const o = posOrderVan(d.seatId); if (o && P.vorm === 'handheld'){ posTafelOpen(d.seatId, o.resId); return; } P.paneel = P.paneel === d.seatId ? null : d.seatId; render(); return; }
    case 'open': posTafelOpen(d.seatId, d.res || null); return;
    case 'walkpax': P.walkPax = Math.max(1, Math.min(12, +d.pax || 2)); render(); return;
    case 'walkin': posWalkin(d.seatId, P.walkPax || 2); return;
    case 'actie': {
      if (d.soort === 'aankomst' && !requirePerm('res.phase', 'gasten inchecken')) return;
      const u = posActie(d.soort, d.res);
      P.annuleer = null;
      if (!u.ok) toast(`Niet gelukt — ${u.fout || 'probeer het opnieuw'}`);
      else if (u.offline) toast(`${POS_SOORT[d.soort]} — bewaard, wordt verwerkt zodra de verbinding terug is.`);
      else toast(`${POS_SOORT[d.soort]}: ${(posRes(d.res) || {}).name || ''}.`);
      render(); return;
    }
    case 'datum': posDatumZet(d.dag); return;
    case 'filter': P.resFilter = d.f; render(); return;
    case 'kies': P.sel = d.res; P.nieuw = null; P.wijzig = null; P.kiesTafel = null; P.annuleer = null; render(); return;
    case 'nieuw': if (!requirePerm('res.edit', 'reserveringen maken')) return; P.nieuw = {date:P.resDatum || S.today, pax:2, t:null, name:'', tel:'', note:'', typeId:null, fout:null}; P.sel = null; render(); return;
    case 'npax': if (P.nieuw){ P.nieuw.pax = Math.max(1, Math.min(30, P.nieuw.pax + (+d.d || 0))); P.nieuw.t = null; render(); } return;
    case 'ntijd': if (P.nieuw){ P.nieuw.t = d.tijd; P.nieuw.fout = null; render(); } return;
    case 'ntype': if (P.nieuw){ P.nieuw.typeId = P.nieuw.typeId === d.type ? null : d.type; render(); } return;
    case 'nopslaan': posNieuwOpslaan(); return;
    case 'nweg': P.nieuw = null; render(); return;
    case 'wijzig': { if (!requirePerm('res.edit', 'reserveringen wijzigen')) return; const c = posRes(d.res); if (!c) return; P.wijzig = {resId:c.id, pax:c.pax, t:c.t, fout:null}; render(); return; }
    case 'wpax': if (P.wijzig){ P.wijzig.pax = Math.max(1, Math.min(30, P.wijzig.pax + (+d.d || 0))); render(); } return;
    case 'wtijd': if (P.wijzig){ P.wijzig.t = d.tijd; render(); } return;
    case 'wopslaan': posWijzigOpslaan(); return;
    case 'wweg': P.wijzig = null; render(); return;
    case 'annuleer': if (d.res && !requirePerm('res.cancel', 'annuleren')) return; P.annuleer = d.res || null; render(); return;
    case 'kiestafel': P.kiesTafel = P.kiesTafel === d.res ? null : d.res; render(); return;
    case 'zet': {
      const c = posRes(d.res); if (!c) return;
      const zat = posBinnen(c) || posOrderBijRes(c.id);
      const u = posActie(zat ? 'verplaats' : 'zet', d.res, {seatId:d.seatId});
      if (!u.ok){ toast(`Niet gelukt — ${u.fout || 'die tafel is niet vrij'}`); return; }
      const o = posOrderBijRes(d.res); if (o) o.seatId = d.seatId;
      P.kiesTafel = null; toast(`${c.name} ${zat ? 'verplaatst naar' : 'aan'} ${seatNaam(d.seatId)}${zat ? '' : ' gekoppeld'}.`); render(); return;
    }
    case 'cat': P.cat = d.g; render(); return;
    case 'bestel': posBestel(d.pid); return;
    case 'regel': posRegel(d.regel, +d.d || 0); return;
    case 'toepas': posToepassen(d.vid, d.regel); return;
    case 'korting': posKorting(d.vid); return;
    case 'terug': posTerug(d.id); return;
    case 'splits': posSplitsAan(); return;
    case 'splitsuit': P.splits = null; render(); return;
    case 'deel': posDeelWissel(d.regel); return;
    case 'betaaldeel': posBetaal(+d.deel); return;
    case 'betaal': posBetaal(null); return;
    case 'verplaats': P.verplaats = !P.verplaats; render(); return;
    case 'naar': posVerplaatsNaar(d.seatId); return;
    case 'hhtab': P.hhTab = d.tab === 'bestel' ? 'bestel' : 'bon'; render(); return;
    case 'cfok': { const c = P.conflicten.find(x => x.id === d.id); if (c){ c.opgelost = true; render(); } return; }
    case 'cfbekijk': { const c = P.conflicten.find(x => x.id === d.id); if (c){ P.scherm = 'res'; P.sel = c.resId; P.resDatum = (posRes(c.resId) || {}).date || S.today; render(); } return; }
    case 'cfherstel': {
      const c = P.conflicten.find(x => x.id === d.id); const r = c && findRes(c.resId); if (!r) return;
      const u = changeBookingStatus(r.id, 'bev');
      if (u && u.ok !== false){ c.opgelost = true; posVerversen(); toast(`${r.name} is weer bevestigd.`); }
      render(); return;
    }
  }
}
function posNetZet(aan){
  S.pos.net = aan;
  if (aan){ const n = S.pos.outbox.length; posSynchroniseer(); toast(n ? `Verbinding hersteld: ${n} ${n === 1 ? 'handeling' : 'handelingen'} verwerkt${S.pos.rapport.conflicten ? `, ${S.pos.rapport.conflicten} om te controleren` : ''}.` : 'Verbinding hersteld.'); }
  else toast('Verbinding verbroken (simulatie): de kassa werkt verder met de lokale kopie.');
  render();
}
/* zoals een time-out met nieuwe poging: dezelfde sleutels, dus niets dubbel */
function posHerhaal(){
  const batch = S.pos.verzonden.slice(-25);
  const n0 = S.res.length;
  const uit = batch.map(e => posVoerUit(e, true));
  const al = uit.filter(u => u.al).length;
  toast(`${batch.length} handelingen opnieuw verzonden (simulatie): ${al} herkend als al verwerkt, ${S.res.length - n0} nieuwe reserveringen, niets dubbel.`);
  posVerversen(); render();
}
