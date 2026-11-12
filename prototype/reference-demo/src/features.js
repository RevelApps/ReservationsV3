/* ============================================================
   KLANTWENSEN 2026-11 — FEAT-003 t/m FEAT-006
   Reserveringstypes, paperclip-indicator, bijlagen en
   factuurgegevens. Specificatie: docs/features/FEAT-003..006
   in de overdracht. Alles loopt via de bestaande poorten:
   permissions (can/requirePerm), updateReservation, logAudit
   en render. Niets hiervan raakt capaciteit of beschikbaarheid.
   ============================================================ */

/* ---------- FEAT-003 · reserveringstypes ----------
   Eén type per reservering: waarvoor de gast komt. De kleur is
   voor het team; de gast ziet in de widget alleen de naam. */
const TYPECOLS = ['#A8761F','#4D8A8C','#7D7B57','#8A5A7A','#5B7290','#3E8E5A','#B5653A','#C84B4B','#4A5A4E','#6F6F69'];
const typeVan = id => (id && (S.rtypes || []).find(t => t.id === id)) || null;
const typeNaam = id => { const t = typeVan(id); return t ? (String(t.name || '').trim() || 'Naamloos type') : 'Geen type'; };
const actieveTypes = () => (S.rtypes || []).filter(t => t.on && String(t.name || '').trim());
/* de vraag staat alleen in de widget als hij aanstaat én er iets te kiezen valt */
const typeVraagAan = () => !!S.widget.askType && actieveTypes().length > 0;
const typeGekozen = g => !typeVraagAan() || !!typeVan(g.type);
const typeInGebruik = id => S.res.some(r => r.typeId === id);
const typeKlasse = r => typeVan(r.typeId) ? 'typed' : '';
const typeStijl = r => { const t = typeVan(r.typeId); return t ? ` style="--tc:${esc(t.c)}"` : ''; };
function typePill(t){
  if (!t) return '';
  const c = esc(t.c);
  return `<span class="tagpill typepill" style="color:${c};border-color:${c}55;background:${c}14"><i class="typedot" style="background:${c}"></i>${esc(typeNaam(t.id))}</span>`;
}
function typeLabel(r){
  const t = typeVan(r.typeId); if (!t) return '';
  return `<span class="rtype"><i class="typedot" style="background:${esc(t.c)}"></i>${esc(typeNaam(t.id))}</span>`;
}
/* actieve types, plus uitgezette die in deze lijst nog op een reservering staan */
function typesInBeeld(lijst){
  const op = new Set(lijst.map(r => r.typeId).filter(Boolean));
  return (S.rtypes || []).filter(t => (t.on && String(t.name || '').trim()) || op.has(t.id));
}

function zetTypeVraag(){
  if (!requirePerm('set.widget', 'de boekingswidget aanpassen')) return;
  if (!S.widget.askType && !actieveTypes().length){
    toast('Zet eerst minstens één reserveringstype aan — anders valt er niets te kiezen.'); return;
  }
  S.widget.askType = !S.widget.askType;
  if (!S.widget.askType) S.guest.type = null;
  toast(S.widget.askType ? 'De gast kiest nu verplicht waarvoor hij komt.'
                         : 'Reserveringstype staat uit; de widget is weer zoals voorheen.');
  render();
}
/* een type kiezen of wissen op een reservering — door de commandlaag, dus met audit */
function resType(id, typeId){
  const r = findRes(id); if (!r) return;
  const nieuw = typeId || null;
  if ((r.typeId || null) === nieuw) return;
  updateReservation(id, {typeId:nieuw}, {toast:false});
}
/* Zoekveld: in ronde 13 zette het veld alleen S.resQ en tekende niet opnieuw,
   waardoor de lijst pas bij de volgende klik filterde (DEF-002). Nu na een
   korte rust; herstelUI() houdt focus en cursor in het veld. */
let _zoekTimer = null;
function zoekRender(){ clearTimeout(_zoekTimer); _zoekTimer = setTimeout(() => render(), 160); }

function zetTypeFilter(v){
  S.typeFilter = (!v || S.typeFilter === v) ? null : v;
  if (S.typeFilter) S.resView = 'list';
  render();
}

function typeVeld(r){
  const opties = actieveTypes();
  const huidig = typeVan(r.typeId);
  if (huidig && !opties.includes(huidig)) opties.push(huidig);
  const beheer = `Beheer de lijst bij <button type="button" class="btn-text" style="padding:0" onclick="go('rtypes')">Reserveringstypes</button>.`;
  if (!opties.length) return `<div class="field"><label>Type</label>
      <span class="hint">Nog geen reserveringstypes. ${beheer}</span></div>`;
  return `<div class="field"><label>Type</label>
    <div class="rowflex" role="group" aria-label="Reserveringstype" style="gap:7px;flex-wrap:wrap">
      <button type="button" class="chip ${!huidig?'on':''}" aria-pressed="${!huidig}" onclick="resType('${r.id}','')">Geen type</button>
      ${opties.map(t => `<button type="button" class="chip ${huidig===t?'on':''}" aria-pressed="${huidig===t}" onclick="resType('${r.id}','${t.id}')"><i class="typedot" style="background:${esc(t.c)}"></i>${esc(typeNaam(t.id))}${t.on?'':' <span class="ink3">(uit)</span>'}</button>`).join('')}
    </div>
    <span class="hint">Waarvoor de gast komt. Alleen je team ziet de kleur. ${beheer}</span></div>`;
}

/* aantallen per type voor de gekozen dag (of dienst), tegelijk een snelfilter */
function typeBalk(){
  const L = resBasis().filter(r => !r._draft && isLive(r));
  const types = typesInBeeld(L);
  if (!types.length) return '';
  const n = id => L.filter(r => id === 'geen' ? !typeVan(r.typeId) : r.typeId === id).length;
  return `<div class="typebar" role="group" aria-label="Reserveringen per type">
    ${types.map(t => `<button type="button" class="chip ${S.typeFilter===t.id?'on':''}" aria-pressed="${S.typeFilter===t.id}"
        title="Alleen ${esc(typeNaam(t.id))} tonen" onclick="zetTypeFilter('${t.id}')"><i class="typedot" style="background:${esc(t.c)}"></i>${esc(typeNaam(t.id))} <span class="mono">${n(t.id)}</span></button>`).join('')}
    <button type="button" class="chip ${S.typeFilter==='geen'?'on':''}" aria-pressed="${S.typeFilter==='geen'}"
      title="Alleen reserveringen zonder type tonen" onclick="zetTypeFilter('geen')">Geen type <span class="mono">${n('geen')}</span></button>
    ${S.typeFilter ? `<button type="button" class="btn-text" onclick="zetTypeFilter('')">Alle types</button>` : ''}
  </div>`;
}

/* extra secties in het filterpaneel: type en factuurgegevens */
function filterExtra(){
  const dag = resBasis().filter(r => !r._draft);
  const types = typesInBeeld(dag);
  const n = id => dag.filter(r => id === 'geen' ? !typeVan(r.typeId) : r.typeId === id).length;
  const typeDeel = types.length ? `<div class="divider"></div>
    <b class="t-label">Type</b>
    <div class="rowflex" style="flex-wrap:wrap;gap:7px;margin-top:8px">
      <button type="button" class="chip ${!S.typeFilter?'on':''}" onclick="S.typeFilter=null;render()">Alles</button>
      ${types.map(t => `<button type="button" class="chip ${S.typeFilter===t.id?'on':''}" onclick="S.typeFilter='${t.id}';S.resView='list';render()"><i class="typedot" style="background:${esc(t.c)}"></i>${esc(typeNaam(t.id))} <span class="ink3 mono">${n(t.id)}</span></button>`).join('')}
      <button type="button" class="chip ${S.typeFilter==='geen'?'on':''}" onclick="S.typeFilter='geen';S.resView='list';render()">Geen type <span class="ink3 mono">${n('geen')}</span></button>
    </div>` : '';
  return `${typeDeel}<div class="divider"></div>
    <b class="t-label">Factuurgegevens</b>
    <div class="rowflex" style="flex-wrap:wrap;gap:7px;margin-top:8px">
      <button type="button" class="chip ${!S.invFilter?'on':''}" onclick="S.invFilter=false;render()">Alles</button>
      <button type="button" class="chip ${S.invFilter?'on':''}" onclick="S.invFilter=true;S.resView='list';render()">Met factuurgegevens
        <span class="ink3 mono">${dag.filter(heeftFactuur).length}</span></button>
    </div>`;
}

/* ---- beheer: Instellingen → Reserveringstypes ---- */
SCR.rtypes = () => {
  const sel = (S.rtypes || []).find(t => t.id === S.typeSel);
  const vandaag = resOn(dateFor()).filter(r => isLive(r));
  const tel = id => vandaag.filter(r => r.typeId === id).length;
  return `<div class="screenhead">
    <div><h1>Reserveringstypes</h1><p class="sub">${S.rtypes.length} types · ${actieveTypes().length} actief · ${esc(S.venue.name)}</p></div>
    <button type="button" class="btn-primary" onclick="addType()">Type ${ic('plus')}</button>
  </div>
  <div class="modegrid">
    <div class="card flush listscroll">
      <table class="tbl">
        <thead><tr><th>Type</th><th>${esc(dateLabel().rel ? dateLabel().rel[0].toUpperCase() + dateLabel().rel.slice(1) : dateLabel().kort)}</th><th>In de widget</th><th>Actief</th></tr></thead>
        <tbody>${S.rtypes.length ? S.rtypes.map(t => `<tr class="${S.typeSel===t.id?'on':''}" onclick="S.typeSel='${t.id}';render()">
          <td>${typePill(t)}</td>
          <td class="mono ${tel(t.id)?'':'ink3'}">${tel(t.id)||'—'}</td>
          <td class="t-sm ${t.on && S.widget.askType ? '' : 'ink3'}">${!t.on || !String(t.name||'').trim() ? 'Niet zichtbaar' : S.widget.askType ? 'Zichtbaar' : 'Vraag staat uit'}</td>
          <td style="width:66px"><button type="button" role="switch" aria-checked="${t.on?'true':'false'}" aria-label="Reserveringstype ${esc(typeNaam(t.id))} actief" class="msw ${t.on?'on':''}" onclick="event.stopPropagation();typeToggle('${t.id}')"></button></td>
        </tr>`).join('') : `<tr><td colspan="4"><div class="empty"><b>Nog geen types</b>Voeg er een toe, bijvoorbeeld Lunch of Borrel.</div></td></tr>`}</tbody>
      </table>
    </div>
    <div class="edwrap">${sel ? typeEditor(sel) : typeIntro()}</div>
  </div>`;
};

function typeIntro(){
  const aan = S.widget.askType;
  return `<div class="edcard">
    <div class="edbar"><span class="saved">Uitleg</span>
      <button type="button" class="btn-secondary" onclick="go('widget')">${ic('monitor')} Naar de boekingswidget</button></div>
    <div class="edtitle"><h2>Hoe reserveringstypes werken</h2><p class="meta">Centraal beheerd voor ${esc(S.venue.name)}</p></div>
    <div class="pbody">
      <div class="edsec">
        <h3>1. Waarvoor ze zijn</h3>
        <p class="sub">Eén type per reservering: waarvoor de gast komt.</p>
        <p class="t-sm ink2" style="line-height:1.6">Lunch, borrel, shared dining, high wine of een babyshower. Je team ziet de kleur in de lijst, de tijdmatrix en de editor, en telt per type per dag of periode. De gast ziet in de widget alleen de naam, nooit de kleur.</p>
      </div>
      <div class="edsec">
        <h3>2. In de widget</h3>
        <p class="sub">De vraag staat ${aan ? 'aan' : 'uit'}.</p>
        <div class="linkrow" style="border-top:none"><span class="tx"><b>Reserveringstype selecteren</b><span>${aan
            ? 'De gast kiest verplicht één van de actieve types voordat hij een tijd kiest.'
            : 'Zolang dit uit staat, ziet de widget eruit zoals altijd. Types kies je dan alleen in de editor.'}</span></span>
          <button type="button" class="btn-secondary" onclick="go('widget')">Instellen</button></div>
      </div>
      <div class="edsec">
        <h3>3. Niet hetzelfde als kenmerken of arrangementen</h3>
        <p class="sub">Drie begrippen, elk met een eigen taak.</p>
        <div class="linkrow" style="border-top:none"><span class="tx"><b>Kenmerken</b><span>Meerdere per reservering, voor het team: kinderstoel, aanbetaald.</span></span>
          <button type="button" class="btn-secondary" onclick="go('rtags')">Kenmerken</button></div>
        <div class="linkrow"><span class="tx"><b>Arrangementen</b><span>Een commercieel pakket met eigen dagen, tijden en groepsgrootte.</span></span>
          <button type="button" class="btn-secondary" onclick="go('offers')">Aanbiedingen</button></div>
      </div>
      <div class="edsec">
        <h3>4. Waar je de aantallen ziet</h3>
        <p class="sub">Per dag en per periode.</p>
        <div class="linkrow" style="border-top:none"><span class="tx"><b>Per dag</b><span>In Reserveringen, boven de lijst en de tijdmatrix.</span></span>
          <button type="button" class="btn-secondary" onclick="go('res')">Bekijken</button></div>
        <div class="linkrow"><span class="tx"><b>Per periode</b><span>In Rapportage, over 7, 30 of 90 dagen.</span></span>
          <button type="button" class="btn-secondary" onclick="go('reports')">Bekijken</button></div>
      </div>
    </div>
    <div class="pfoot"><span class="mtd">Kies links een type om de naam en de kleur aan te passen</span></div>
  </div>`;
}

function typeEditor(t){
  const naam = String(t.name || '').trim();
  const leeg = !naam;
  const dubbel = !leeg && S.rtypes.some(x => x.id !== t.id && String(x.name || '').trim().toLowerCase() === naam.toLowerCase());
  const lijst = resOn(dateFor()).filter(r => r.typeId === t.id && !r._draft && isLive(r));
  const gebruikt = S.res.filter(r => r.typeId === t.id).length;
  return `<div class="edcard">
    <div class="edbar"><span class="saved">${leeg ? '<span class="err">Naam mag niet leeg zijn</span>' : dubbel ? '<span class="err">Deze naam bestaat al</span>' : 'Alle wijzigingen opgeslagen'}</span>
      <button type="button" class="icbtn" aria-label="Sluiten" title="Sluiten" onclick="S.typeSel=null;render()">${ic('x')}</button></div>
    <div class="edtitle"><div class="spread">
      <div style="min-width:0"><h2>${esc(naam) || 'Naamloos type'}</h2>
        <p class="meta">${lijst.length} ${lijst.length === 1 ? 'reservering' : 'reserveringen'} op ${esc(dateLabel().short.toLowerCase())}</p></div>
      <span class="pill ${t.on && !leeg ? 'pos' : 'neu'}">${t.on && !leeg ? 'Actief' : 'Uit'}</span></div></div>
    <div class="pbody">
      <div class="edsec">
        <h3>1. Naam en kleur <span class="pill sig">Verplicht</span></h3>
        <p class="sub">De gast ziet de naam. De kleur is alleen voor je team.</p>
        <div class="field"><label for="typeNaam">Naam<span class="req">*</span></label>
          <input id="typeNaam" type="text" maxlength="40" class="${leeg || dubbel ? 'bad' : ''}" value="${esc(t.name)}"
            placeholder="Bijvoorbeeld High Wine" oninput="typeSet('${t.id}','name',this.value)">
          ${leeg ? '<span class="err">Naam mag niet leeg zijn.</span>' : dubbel ? '<span class="err">Er is al een type met deze naam.</span>' : ''}</div>
        <div class="field" style="margin:0"><label>Kleur</label>
          <div class="rowflex" style="gap:7px;flex-wrap:wrap">
            ${TYPECOLS.map(c => `<button type="button" class="swatch ${t.c === c ? 'on' : ''}" style="background:${c}" aria-pressed="${t.c === c}"
              onclick="typeSet('${t.id}','c','${c}')" aria-label="Kleur ${c}" title="Kleur ${c}"></button>`).join('')}
          </div>
          <span class="hint">Zo ziet je team hem: ${typePill(t)}</span></div>
      </div>
      <div class="edsec">
        <h3>2. Actief</h3>
        <p class="sub">Uit betekent: niet meer te kiezen en niet in de widget. Bestaande reserveringen houden hun type.</p>
        <div class="linkrow" style="border-top:none"><span class="tx"><b>Actief</b><span>${!t.on || leeg ? 'Staat uit.'
            : S.widget.askType ? 'Gasten zien dit type in de widget.' : 'Te kiezen in de editor; de vraag in de widget staat uit.'}</span></span>
          <button type="button" role="switch" aria-checked="${t.on ? 'true' : 'false'}" aria-label="Reserveringstype ${esc(naam || 'naamloos')} actief"
            class="msw ${t.on ? 'on' : ''}" onclick="typeToggle('${t.id}')"></button></div>
      </div>
      <div class="edsec">
        <h3>3. Op ${esc(dateLabel().short.toLowerCase())}</h3>
        <p class="sub">Reserveringen met dit type op de geopende dag.</p>
        ${lijst.length ? lijst.slice(0, 12).map(r => `<div class="linkrow">
            <span class="mono t-sm" style="width:42px;flex:none;font-weight:600">${r.t}</span>
            <span class="tx"><b>${esc(r.name)}</b><span>${r.pax} ${r.pax === 1 ? 'gast' : 'gasten'} · ${esc(resTafel(r)) || 'geen tafel'} · ${ST[r.st][1]}</span></span>
            <button type="button" class="btn-text" onclick="openRes('${r.id}')">Openen</button></div>`).join('')
          + (lijst.length > 12 ? `<p class="t-sm ink3" style="margin-top:8px">En nog ${lijst.length - 12}.</p>` : '')
          : '<p class="t-sm ink3">Op deze dag staat dit type op geen enkele reservering.</p>'}
      </div>
    </div>
    <div class="pfoot">
      <button type="button" class="btn-danger" onclick="dropType('${t.id}')">${ic('trash')} Verwijderen</button>
      <span class="mtd">${gebruikt ? `Op ${gebruikt} ${gebruikt === 1 ? 'reservering' : 'reserveringen'} — zet hem uit in plaats van te verwijderen` : 'Nog nooit gebruikt'}</span>
    </div>
  </div>`;
}

function typeSet(id, k, v){
  if (!requirePerm('set.offers', 'reserveringstypes beheren')) return;
  const t = (S.rtypes || []).find(x => x.id === id); if (!t) return;
  if (k === 'name') t.name = String(v).slice(0, 40);
  else if (k === 'c' && TYPECOLS.includes(v)) t.c = v;
  else return;
  render();
}
function typeToggle(id){
  if (!requirePerm('set.offers', 'reserveringstypes beheren')) return;
  const t = (S.rtypes || []).find(x => x.id === id); if (!t) return;
  if (!t.on && !String(t.name || '').trim()){ toast('Geef het type eerst een naam.'); return; }
  t.on = !t.on;
  const geenMeer = S.widget.askType && !actieveTypes().length;
  toast(`${typeNaam(id)} staat ${t.on ? 'aan' : 'uit'}.${geenMeer ? ' Er staat geen type meer aan; de widget stelt de vraag nu niet.' : ''}`);
  render();
}
function addType(){
  if (!requirePerm('set.offers', 'reserveringstypes beheren')) return;
  const id = nieuwId('ty');
  S.rtypes.push({id, name:'', c:TYPECOLS[S.rtypes.length % TYPECOLS.length], on:true});
  S.typeSel = id; render();
  setTimeout(() => { const el = document.getElementById('typeNaam'); if (el) el.focus(); }, 40);
}
/* verwijderen kan alleen als het type nooit gebruikt is; anders uitzetten */
function dropType(id){
  if (!requirePerm('set.offers', 'reserveringstypes beheren')) return;
  const i = S.rtypes.findIndex(x => x.id === id); if (i < 0) return;
  const n = S.res.filter(r => r.typeId === id).length;
  if (n){ toast(`${typeNaam(id)} staat op ${n} ${n === 1 ? 'reservering' : 'reserveringen'}. Zet hem uit in plaats van te verwijderen.`); return; }
  const t = S.rtypes.splice(i, 1)[0]; S.typeSel = null;
  toast('Type verwijderd.', () => S.rtypes.splice(i, 0, t)); render();
}

/* widget: de vraag zelf — alleen namen, nooit kleuren */
function widgetTypeVraag(g){
  if (!typeVraagAan()) return '';
  const lijst = actieveTypes();
  const gekozen = typeVan(g.type);
  if (gekozen && !lijst.includes(gekozen)) lijst.push(gekozen);
  return `<p class="g-lb" id="gTypeLb">Waarvoor kom je?<span class="req">*</span></p>
    <div class="g-opts" role="group" aria-labelledby="gTypeLb">${lijst.map(t => `<button type="button" class="g-opt ${g.type === t.id ? 'on' : ''}"
      aria-pressed="${g.type === t.id}" data-actie="widgetType" data-type="${esc(t.id)}">${esc(typeNaam(t.id))}</button>`).join('')}</div>`;
}

/* rapportage: aantallen per type over de gekozen periode */
function typeRapport(venster){
  const basis = periodeRes(venster).filter(r => r.st !== 'gean' && !r._draft);
  if (!(S.rtypes || []).length && !basis.some(r => typeVan(r.typeId))) return '';
  const tel = new Map();
  basis.forEach(r => { const k = typeVan(r.typeId) ? r.typeId : 'geen'; tel.set(k, (tel.get(k) || 0) + 1); });
  const rijen = typesInBeeld(basis).map(t => [typeNaam(t.id), esc(t.c), tel.get(t.id) || 0, t.on]);
  rijen.push(['Geen type', 'var(--ink-3)', tel.get('geen') || 0, true]);
  const tot = basis.length || 1, max = Math.max(1, ...rijen.map(x => x[2]));
  return `<div class="card typerapport"><h3 class="t-h3">Reserveringen per type</h3>
    <p class="t-sm ink3" style="margin:3px 0 10px">${basis.length} reserveringen in de laatste ${venster} dagen; geannuleerde tellen niet mee.</p>
    ${rijen.map(([naam, kleur, n, aan]) => `<div class="srcrow"><span style="width:170px;display:inline-flex;align-items:center;gap:7px"><i class="typedot" style="background:${kleur}"></i>${esc(naam)}${aan ? '' : ' <span class="ink3">(uit)</span>'}</span>
      <span class="srcbar"><i style="width:${Math.round(n / max * 100)}%;background:${kleur}"></i></span>
      <span class="mono ink2" style="width:84px;text-align:right">${n} · ${Math.round(n / tot * 100)}%</span></div>`).join('')}
  </div>`;
}

/* demodata: types op de demodag en de historie, deterministisch op id en
   tijd — de vaste seed-RNG van bootModel() blijft onaangeroerd */
function seedTypes(){
  const h = s => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
  S.res.forEach(r => {
    if (r.typeId !== undefined) return;
    const m = mins(r.t), v = h(r.id) % 100;
    let id = null;
    if (m < 16 * 60) id = v < 70 ? 'ty1' : null;
    else if (m < 18 * 60) id = v < 45 ? 'ty2' : v < 60 ? 'ty4' : null;
    else id = v < 28 ? 'ty3' : v < 36 ? 'ty4' : v < 39 ? 'ty5' : v < 48 ? 'ty2' : null;
    r.typeId = id;
  });
  /* één babyshower op de demodag, zodat elk type in beeld is */
  const vandaag = resOn(S.today).filter(r => isLive(r));
  if (!vandaag.some(r => r.typeId === 'ty5')){
    const groep = vandaag.find(r => r.pax >= 6 && !r.typeId && mins(r.t) >= 16 * 60);
    if (groep) groep.typeId = 'ty5';
  }
}

/* ---------- FEAT-004 · paperclip bij aanvullende informatie ----------
   Eén icoon als er een opmerking, een bijlage of factuurgegevens zijn.
   Geen aparte kleur of icoon voor allergieën (besluit van de klant). */
const heeftNotitie = r => !!String((r && r.note) || '').trim();
const aantalBijlagen = r => ((r && r.att) || []).length;
const heeftExtraInfo = r => !!r && (heeftNotitie(r) || aantalBijlagen(r) > 0 || heeftFactuur(r));
const toonClip = r => !!r && !r._draft && heeftExtraInfo(r);
function extraLabel(r){
  const d = [];
  if (heeftNotitie(r)) d.push('opmerking');
  const n = aantalBijlagen(r); if (n) d.push(n === 1 ? '1 bijlage' : `${n} bijlagen`);
  if (heeftFactuur(r)) d.push('factuurgegevens');
  const s = d.length > 1 ? d.slice(0, -1).join(', ') + ' en ' + d[d.length - 1] : (d[0] || '');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}
function extraSamenvatting(r){
  const d = [];
  if (heeftNotitie(r)) d.push(String(r.note).trim());
  const n = aantalBijlagen(r); if (n) d.push(n === 1 ? '1 bijlage' : `${n} bijlagen`);
  if (heeftFactuur(r)) d.push('Factuur: ' + (String(r.inv.naam || '').trim() || String(r.inv.oms || '').trim() || 'gegevens vastgelegd'));
  return d.join(' · ');
}
/* klikbaar in de lijst (opent de reservering bij de informatie), elders alleen een teken */
function clipHTML(r, klikbaar){
  if (!toonClip(r)) return '';
  const n = aantalBijlagen(r), lbl = extraLabel(r);
  const inh = `${ic('paperclip')}${n ? `<span class="n">${n}</span>` : ''}`;
  return klikbaar
    ? ` <button type="button" class="pclip" title="${esc(lbl)}" aria-label="${esc(lbl)} bekijken" onclick="event.stopPropagation();openResInfo('${r.id}')">${inh}</button>`
    : ` <span class="pclip" title="${esc(lbl)}" role="img" aria-label="${esc(lbl)}">${inh}</span>`;
}
const mxClip = r => toonClip(r) ? `<span class="mx-clip" aria-hidden="true">${ic('paperclip')}</span>` : '';
const mxBand = r => { const t = typeVan(r.typeId); return t ? `<span class="mx-type" style="background:${esc(t.c)}" aria-hidden="true"></span>` : ''; };
/* regel onder de naam in de lijst: type en notitie */
function regelOnder(r){
  const t = typeVan(r.typeId);
  if (!t) return r.note ? `<div class="t-sm ink3" style="max-width:24ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.note)}</div>` : '';
  return `<div class="t-sm ink3 rsub">${typeLabel(r)}${r.note ? ' · ' + esc(r.note) : ''}</div>`;
}
/* kop van de editor: wat er aan aanvullende informatie is, in één regel */
function extraKnop(r){
  if (!heeftExtraInfo(r)) return '';
  return `<button type="button" class="op-extra" onclick="naarExtra()" title="${esc(extraLabel(r))} — tonen">${ic('paperclip')}<span>${esc(extraSamenvatting(r))}</span></button>`;
}
function openResInfo(id){ openRes(id); naarExtra(); }
function naarExtra(){
  if (S.edTab !== 'alg'){ S.edTab = 'alg'; render(); }
  const doe = () => {
    const el = document.getElementById('edExtra'); if (!el) return;
    el.scrollIntoView({block:'start'});
    const h = el.querySelector('h3');
    if (h){ h.setAttribute('tabindex', '-1'); try { h.focus({preventScroll:true}); } catch(_){} }
  };
  doe(); requestAnimationFrame(doe);
}

/* ---------- FEAT-005 · schermafbeeldingen en documenten ----------
   Prototype: de bestanden blijven in deze browsersessie (object-URL's).
   Productie: objectopslag, scan vóór beschikbaarheid, kortlevende
   ondertekende URL's (zie FEAT-005). Het formaat volgt uit de eerste
   bytes, niet uit de naam. */
const BIJLAGE_MAX = 10;                                  // per reservering
const BIJLAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf';
async function snuffel(f){
  let b;
  try { b = new Uint8Array(await f.slice(0, 16).arrayBuffer()); } catch(_){ return null; }
  const s = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b[0] === 0x89 && s(1, 3) === 'PNG') return 'image/png';
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'image/webp';
  if (s(0, 5) === '%PDF-') return 'application/pdf';
  if (s(4, 4) === 'ftyp' && ['heic','heix','hevc','hevx','heim','heis','mif1','msf1'].includes(s(8, 4))) return 'image/heic';
  return null;
}
async function vingerafdruk(f){
  try {
    if (window.crypto && crypto.subtle){
      const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer());
      return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
    }
  } catch(_){}
  return `${f.size}:${f.name || ''}:${f.lastModified || 0}`;
}
/* opnieuw tekenen: geeft een weergaveversie zonder EXIF en een kleine duimnagel */
function hercodeer(blob, max, type){
  return new Promise(klaar => {
    const url = URL.createObjectURL(blob), img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth, hgt = img.naturalHeight;
        const teken = m => { const k = Math.min(1, m / Math.max(w, hgt)); const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hgt * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c; };
        const groot = teken(max), duim = teken(240).toDataURL('image/jpeg', .8);
        groot.toBlob(b => { URL.revokeObjectURL(url); klaar(b ? {blob:b, duim} : null); }, type, .92);
      } catch(_){ URL.revokeObjectURL(url); klaar(null); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); klaar(null); };
    img.src = url;
  });
}
const schermNaam = mime => `schermafbeelding-${S.today}-${hhmm(nowMin()).replace(':', '')}.${mime === 'image/jpeg' ? 'jpg' : mime === 'application/pdf' ? 'pdf' : mime.split('/')[1]}`;
const grootteLbl = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' kB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB';

async function voegBijlagenToe(id, files, bron){
  const r = findRes(id); if (!r) return;
  if (id !== 'draft' && !requirePerm('res.edit', 'bijlagen toevoegen')) return;
  const fouten = [];
  let ok = 0;
  for (const f of files){
    r.att = r.att || [];
    if (r.att.length >= BIJLAGE_MAX){ fouten.push(`Maximaal ${BIJLAGE_MAX} bijlagen per reservering.`); break; }
    const label = String((f && f.name) || '').trim();
    if (!f || !f.size){ fouten.push(`${label || 'Dit bestand'} is leeg.`); continue; }
    if (f.size > UPLOAD_MAX){ fouten.push(`${label || 'Het bestand'} is ${grootteLbl(f.size)}; maximaal 10 MB.`); continue; }
    const mime = await snuffel(f);
    if (!mime){ fouten.push(`${label || 'Dit bestand'} is geen afbeelding (JPEG, PNG, WebP of HEIC) en geen pdf.`); continue; }
    const hash = await vingerafdruk(f);
    if (r.att.some(a => a.hash === hash)){ fouten.push(`${label || 'Dit bestand'} hangt al aan deze reservering.`); continue; }
    const naam = (bron === 'plak' && (!label || /^image\.\w+$/i.test(label))) ? schermNaam(mime) : (label || schermNaam(mime)).slice(0, 120);
    const e = meStaff();
    const a = {id:nieuwId('att'), naam, mime, grootte:f.size, hash, url:URL.createObjectURL(f), toon:null, duim:null,
               door: e ? e.first + ' ' + e.last : S.user.name, op: hhmm(nowMin()), datum: S.today};
    if (mime !== 'application/pdf'){
      const v = await hercodeer(f, 2400, mime === 'image/png' ? 'image/png' : 'image/jpeg');
      if (v){ a.toon = URL.createObjectURL(v.blob); a.duim = v.duim; }
    }
    r.att.push(a); ok++;
    if (id !== 'draft') logAudit(r, 'Bijlage toegevoegd', '', naam);
  }
  const deel = ok ? `${ok === 1 ? 'Bijlage' : ok + ' bijlagen'} toegevoegd — simulatie: blijft alleen in deze browsersessie.` : '';
  if (deel || fouten.length) toast([deel, fouten[0]].filter(Boolean).join(' '));
  render();
}
function bijlageKies(id, inp){
  const files = [...(inp.files || [])];
  inp.value = '';
  if (files.length) voegBijlagenToe(id, files, 'kies');
}
function bijlageSleep(e, aan){
  e.preventDefault();
  const el = e.currentTarget; if (el) el.classList.toggle('over', !!aan);
}
function bijlageDrop(e, id){
  e.preventDefault();
  if (e.currentTarget) e.currentTarget.classList.remove('over');
  const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
  if (files.length) voegBijlagenToe(id, files, 'sleep');
}
/* de knop Plakken: voor wie geen toetsenbord heeft of het niet weet */
async function plakKnop(id){
  if (!navigator.clipboard || !navigator.clipboard.read){
    toast('Plak met Ctrl+V (Cmd+V op een Mac) terwijl deze reservering openstaat.'); return;
  }
  try {
    const items = await navigator.clipboard.read(), files = [];
    for (const it of items){
      const t = it.types.find(x => /^image\//.test(x));
      if (t){ const b = await it.getType(t); files.push(new File([b], '', {type:t})); }
    }
    if (!files.length){ toast('Er staat geen afbeelding op het klembord. Maak eerst een schermafbeelding.'); return; }
    voegBijlagenToe(id, files, 'plak');
  } catch(_){ toast('De browser geeft het klembord niet vrij. Plak met Ctrl+V (Cmd+V op een Mac).'); }
}
/* Ctrl/Cmd+V met een afbeelding op het klembord, terwijl een reservering open is.
   Gewone tekst plakken blijft gewoon werken: dan zijn er geen bestanden. */
document.addEventListener('paste', e => {
  const id = S.slide === 'res' ? S.resSel : (S.slide === 'new' && S.draft) ? 'draft' : null;
  if (!id || !e.clipboardData) return;
  let files = [...(e.clipboardData.files || [])];
  if (!files.length) files = [...(e.clipboardData.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
  files = files.filter(f => /^image\//.test(f.type) || f.type === 'application/pdf');
  if (!files.length) return;
  e.preventDefault();
  voegBijlagenToe(id, files, 'plak');
});
function bijlageOpen(attId){ S.attOpen = S.attOpen === attId ? null : attId; S.attWeg = null; render(); }
function bijlageWeg(id, attId){
  if (id !== 'draft' && !requirePerm('res.edit', 'bijlagen verwijderen')) return;
  S.attWeg = attId; render();
}
function bijlageWegBevestig(id, attId){
  const r = findRes(id); if (!r) return;
  if (id !== 'draft' && !requirePerm('res.edit', 'bijlagen verwijderen')) return;
  const i = (r.att || []).findIndex(a => a.id === attId); if (i < 0) return;
  const a = r.att.splice(i, 1)[0];
  [a.url, a.toon].forEach(u => { if (u) try { URL.revokeObjectURL(u); } catch(_){} });
  if (S.attOpen === attId) S.attOpen = null;
  S.attWeg = null;
  if (id !== 'draft') logAudit(r, 'Bijlage verwijderd', a.naam, '');
  toast(`${a.naam} verwijderd.`);
  render();
}
function bijlageRij(r, a, mag){
  const pdf = a.mime === 'application/pdf';
  const open = S.attOpen === a.id;
  return `<div class="attrow ${open ? 'on' : ''}">
    <button type="button" class="attthumb" onclick="bijlageOpen('${a.id}')" aria-expanded="${open}" aria-label="${esc(a.naam)} ${open ? 'verbergen' : 'bekijken'}">
      ${a.duim ? `<img src="${esc(a.duim)}" alt="">` : `<span class="fileic">${pdf ? 'PDF' : 'HEIC'}</span>`}</button>
    <span class="fx"><b title="${esc(a.naam)}">${esc(a.naam)}</b><span>${grootteLbl(a.grootte)} · ${esc(a.door)} · ${esc(a.op)}</span></span>
    ${S.attWeg === a.id && mag
      ? `<span class="attconfirm"><span class="t-sm">Verwijderen?</span>
          <button type="button" class="btn-danger btn-sm" onclick="bijlageWegBevestig('${r.id}','${a.id}')">Verwijderen</button>
          <button type="button" class="btn-quiet btn-sm" onclick="S.attWeg=null;render()">Annuleren</button></span>`
      : `<button type="button" class="btn-text" onclick="bijlageOpen('${a.id}')">${ic('eye')} ${open ? 'Verbergen' : 'Bekijken'}</button>
         ${mag ? `<button type="button" class="icbtn" aria-label="${esc(a.naam)} verwijderen" title="Verwijderen" onclick="bijlageWeg('${r.id}','${a.id}')">${ic('trash')}</button>` : ''}`}
  </div>
  ${open ? `<div class="attview">
      ${a.toon ? `<img src="${esc(a.toon)}" alt="${esc(a.naam)}">`
        : pdf ? `<iframe src="${esc(a.url)}" title="${esc(a.naam)}"></iframe>`
        : `<p class="t-sm ink3">Deze browser kan dit formaat niet tonen. Open het bestand om het te bekijken.</p>`}
      <div class="rowflex" style="justify-content:space-between;margin-top:6px">
        <a class="btn-text" href="${esc(a.toon || a.url)}" target="_blank" rel="noopener">Openen in een nieuw tabblad ${ic('arrow')}</a>
        <button type="button" class="btn-text" onclick="bijlageOpen('${a.id}')">Sluiten</button></div>
    </div>` : ''}`;
}
function bijlagenSectie(r){
  const mag = r.id === 'draft' || can('res.edit');
  const lijst = r.att || [];
  return `<div class="edsec" id="edBijlagen">
    <h3>3. Bijlagen ${lijst.length ? `<span class="pill neu">${lijst.length}</span>` : ''}</h3>
    <p class="sub">Een schermafbeelding of document bij deze reservering — bewaard zoals het binnenkwam, zonder overtypen.</p>
    ${lijst.length ? `<div class="attlist">${lijst.map(a => bijlageRij(r, a, mag)).join('')}</div>` : ''}
    ${mag ? `<div class="rowflex" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <button type="button" class="btn-secondary" onclick="plakKnop('${r.id}')">${ic('copy')} Plakken uit klembord</button>
      </div>
      <label class="drop" ondragover="bijlageSleep(event,true)" ondragleave="bijlageSleep(event,false)" ondrop="bijlageDrop(event,'${r.id}')">${ic('upload')}
        <b>Kies een bestand of foto, of sleep het hierheen</b>
        <span>Of plak een schermafbeelding met Ctrl+V (Cmd+V op een Mac). JPEG, PNG, WebP, HEIC of pdf · maximaal 10 MB · ${BIJLAGE_MAX} per reservering.</span>
        <input type="file" accept="${BIJLAGE_ACCEPT}" multiple style="display:none" onchange="bijlageKies('${r.id}',this)"></label>`
      : `<p class="t-sm ink3">${lijst.length ? 'Je rol mag bijlagen bekijken, niet toevoegen of verwijderen.' : 'Geen bijlagen. Je rol mag geen bijlagen toevoegen.'}</p>`}
    <p class="t-sm ink3" style="margin-top:10px">Prototype: bijlagen blijven alleen in deze browsersessie (simulatie, er wordt niets geüpload).</p>
  </div>`;
}

/* ---------- FEAT-006 · factuurgegevens ----------
   Zeven optionele velden, in de volgorde van de klant. Vastleggen,
   niet factureren: Guestit maakt of verstuurt hier geen factuur. */
const FACTUURVELDEN = [
  ['naam', 'Naam / bedrijfsnaam', 'text', 'vol'],
  ['adres','Adres', 'area', 'vol'],
  ['mail', 'E-mailadres', 'email', ''],
  ['tav',  'T.a.v. / contactpersoon', 'text', ''],
  ['btw',  'Btw-nummer', 'text', ''],
  ['kvk',  'KvK-nummer', 'text', ''],
  ['oms',  'Omschrijving boven de factuur', 'area', 'vol']
];
const FACTUURSLEUTELS = FACTUURVELDEN.map(f => f[0]);
const heeftFactuur = r => !!(r && r.inv && FACTUURSLEUTELS.some(k => String(r.inv[k] || '').trim()));
const factuurTreft = (r, q) => !!(r.inv && ['naam','oms','tav'].some(k => String(r.inv[k] || '').toLowerCase().includes(q)));
/* het gastprofiel van een reservering: op id, anders op e-mail of telefoon —
   nooit op naam alleen (GUEST-001), want hier gaat het om factuurgegevens */
function gastVan(r){
  if (r.guestId){ const g = S.guests.find(x => x.id === r.guestId); if (g) return g; }
  const m = normMail(r.mail), t = normTel(r.tel);
  return S.guests.find(x => (m && normMail(x.mail) === m) || (t && normTel(x.tel) === t)) || null;
}
const bewaardeFactuur = g => (g && g.factuur && FACTUURSLEUTELS.some(k => String(g.factuur[k] || '').trim())) ? g.factuur : null;
/* zachte controles: nooit blokkerend, alleen een hint */
function factuurHint(k, v){
  const s = String(v || '').trim(); if (!s) return '';
  if (k === 'mail' && !geldigMail(s)) return 'Controleer het e-mailadres.';
  if (k === 'kvk' && !/^\d{8}$/.test(s.replace(/[\s.]/g, ''))) return 'Een KvK-nummer heeft meestal 8 cijfers.';
  if (k === 'btw' && !/^[A-Z]{2}[0-9A-Z]{2,13}$/i.test(s.replace(/[\s.]/g, ''))) return 'Een btw-nummer begint met de landcode, bijvoorbeeld NL123456789B01.';
  return '';
}
const _invBewerking = new Map();                     // sleutel → waarde vóór het typen
function invSet(id, k, v){
  const r = findRes(id); if (!r || !FACTUURSLEUTELS.includes(k)) return;
  if (id !== 'draft' && !can('res.edit')) return;
  r.inv = r.inv || {};
  const sleutel = id + ':' + k;
  if (!_invBewerking.has(sleutel)) _invBewerking.set(sleutel, String(r.inv[k] || ''));
  r.inv[k] = String(v).slice(0, k === 'adres' || k === 'oms' ? 500 : 160);
}
/* bij verlaten van het veld: één auditregel met de veldnaam, nooit de waarde */
function invCommit(id, k){
  const sleutel = id + ':' + k;
  if (!_invBewerking.has(sleutel)) return;
  const oud = _invBewerking.get(sleutel); _invBewerking.delete(sleutel);
  const r = findRes(id); if (!r) return;
  if (r.inv && !heeftFactuur(r)) delete r.inv;
  const nieuw = r.inv ? String(r.inv[k] || '') : '';
  if (nieuw !== oud && id !== 'draft'){
    const lbl = (FACTUURVELDEN.find(f => f[0] === k) || [k, k])[1];
    logAudit(r, `Factuurgegevens gewijzigd: ${lbl}`, '', '');
  }
  setTimeout(() => render(), 0);                       // focus staat dan al in het volgende veld
}
function invVanGast(id){
  const r = findRes(id); if (!r) return;
  if (id !== 'draft' && !requirePerm('res.edit', 'factuurgegevens wijzigen')) return;
  const g = gastVan(r);
  r.inv = r.inv || {};
  const naam = String(r.name || (g && g.name) || '').trim(), mail = String(r.mail || (g && g.mail) || '').trim();
  const gevuld = [];
  if (naam && !String(r.inv.naam || '').trim()){ r.inv.naam = naam; gevuld.push('naam'); }
  if (mail && !String(r.inv.mail || '').trim()){ r.inv.mail = mail; gevuld.push('e-mailadres'); }
  if (!heeftFactuur(r)) delete r.inv;
  if (!gevuld.length){ toast('Er was niets over te nemen: naam en e-mailadres zijn al ingevuld of onbekend.'); render(); return; }
  if (id !== 'draft') logAudit(r, 'Factuurgegevens overgenomen van de gast', '', gevuld.join(' en '));
  S.invOpen = id; toast(`Overgenomen: ${gevuld.join(' en ')}. Controleer of de factuur op deze naam moet.`); render();
}
function invGebruikBewaard(id){
  const r = findRes(id); if (!r) return;
  if (id !== 'draft' && !requirePerm('res.edit', 'factuurgegevens wijzigen')) return;
  const g = gastVan(r), b = bewaardeFactuur(g); if (!b) return;
  const oud = r.inv ? Object.assign({}, r.inv) : null;
  r.inv = {}; FACTUURSLEUTELS.forEach(k => { r.inv[k] = String(b[k] || ''); });
  if (id !== 'draft') logAudit(r, 'Factuurgegevens overgenomen uit het gastprofiel', '', g.name);
  S.invOpen = id;
  toast(`Factuurgegevens van ${g.name} ingevuld.`, () => { if (oud) r.inv = oud; else delete r.inv; });
  render();
}
function invBewaarBijGast(id){
  if (!requirePerm('guest.edit', 'gastprofielen bewerken')) return;
  const r = findRes(id); if (!r || !heeftFactuur(r)) return;
  const g = gastVan(r);
  if (!g){ toast('Deze reservering hangt nog niet aan een gastprofiel.'); return; }
  g.factuur = {}; FACTUURSLEUTELS.forEach(k => { g.factuur[k] = String(r.inv[k] || ''); });
  if (id !== 'draft') logAudit(r, 'Factuurgegevens bewaard bij het gastprofiel', '', g.name);
  toast(`Bewaard bij het gastprofiel van ${g.name}. De volgende reservering kan ze in één tik overnemen.`); render();
}
function invWis(id){
  const r = findRes(id); if (!r || !r.inv) return;
  if (id !== 'draft' && !requirePerm('res.edit', 'factuurgegevens wijzigen')) return;
  const oud = Object.assign({}, r.inv);
  delete r.inv; S.invOpen = null;
  if (id !== 'draft') logAudit(r, 'Factuurgegevens gewist', '', '');
  toast('Factuurgegevens gewist.', () => { r.inv = oud; });
  render();
}
function factuurSectie(r){
  const mag = r.id === 'draft' || can('res.edit');
  const gevuld = heeftFactuur(r);
  const open = gevuld || S.invOpen === r.id;
  const g = gastVan(r), b = bewaardeFactuur(g);
  const kop = `<h3>4. Factuurgegevens <span class="pill neu">Optioneel</span></h3>
    <p class="sub">Voor een factuur achteraf. Guestit maakt of verstuurt zelf geen facturen.</p>`;
  const bewaardKnop = b && !gevuld && mag ? `<button type="button" class="btn-secondary" onclick="invGebruikBewaard('${r.id}')">Bewaarde gegevens van ${esc(g.name)} gebruiken</button>` : '';
  if (!open) return `<div class="edsec" id="edFactuur">${kop}
      ${mag ? `<div class="rowflex" style="gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-secondary" onclick="S.invOpen='${r.id}';render();setTimeout(()=>{const el=document.getElementById('inv-naam');if(el)el.focus();},30)">${ic('plus')} Factuurgegevens toevoegen</button>
          ${bewaardKnop}</div>` : '<p class="t-sm ink3">Geen factuurgegevens.</p>'}
    </div>`;
  const inv = r.inv || {};
  const veld = ([k, lbl, soort, vol]) => {
    const v = inv[k] || '', hint = factuurHint(k, v);
    const attrs = mag ? `oninput="invSet('${r.id}','${k}',this.value)" onblur="invCommit('${r.id}','${k}')"` : 'readonly';
    const inp = soort === 'area'
      ? `<textarea id="inv-${k}" rows="2" ${attrs} ${k === 'oms' ? 'placeholder="Bijvoorbeeld: Kerstborrel Haton"' : ''}>${esc(v)}</textarea>`
      : `<input id="inv-${k}" type="${soort === 'email' ? 'email' : 'text'}" value="${esc(v)}" ${attrs} ${k === 'naam' ? 'placeholder="Bijvoorbeeld: Panningenevents"' : ''}>`;
    return `<div class="field ${vol}"><label for="inv-${k}">${lbl}</label>${inp}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div>`;
  };
  return `<div class="edsec" id="edFactuur">${kop}
    <div class="invgrid">${FACTUURVELDEN.map(veld).join('')}</div>
    ${mag ? `<div class="rowflex" style="gap:8px;flex-wrap:wrap;margin-top:2px">
        <button type="button" class="btn-secondary" onclick="invVanGast('${r.id}')">Naam en e-mail van de gast overnemen</button>
        ${bewaardKnop}
        ${gevuld && g && can('guest.edit') ? `<button type="button" class="btn-secondary" onclick="invBewaarBijGast('${r.id}')">Bewaren bij gastprofiel</button>` : ''}
        ${gevuld ? `<button type="button" class="btn-quiet" onclick="invWis('${r.id}')">${ic('trash')} Wissen</button>` : ''}
      </div>` : ''}
    <p class="t-sm ink3" style="margin-top:10px">${gevuld ? 'Vindbaar via het zoekveld en het filter Met factuurgegevens.' : 'Alle velden zijn optioneel.'} De omschrijving is vrije tekst.</p>
  </div>`;
}
/* gastprofiel: wat er bewaard is, en het weer kunnen weghalen */
function gastFactuurSectie(g){
  const b = bewaardeFactuur(g); if (!b) return '';
  const regels = FACTUURVELDEN.filter(([k]) => String(b[k] || '').trim())
    .map(([k, lbl]) => `<div class="spread" style="padding:6px 0;border-top:1px solid var(--divider)"><span class="t-sm ink3">${lbl}</span><b class="t-sm" style="text-align:right;white-space:pre-line">${esc(b[k])}</b></div>`).join('');
  return `<div class="edsec">
    <h3>Factuurgegevens <span class="pill neu">Bewaard</span></h3>
    <p class="sub">In één tik over te nemen bij een nieuwe reservering van deze gast.</p>
    ${regels}
    ${can('guest.edit') ? `<button type="button" class="btn-quiet" style="margin-top:8px" onclick="gastFactuurWis('${g.id}')">${ic('trash')} Weghalen uit het profiel</button>` : ''}
  </div>`;
}
function gastFactuurWis(gid){
  if (!requirePerm('guest.edit', 'gastprofielen bewerken')) return;
  const g = S.guests.find(x => x.id === gid); if (!g || !g.factuur) return;
  const oud = g.factuur; delete g.factuur;
  toast('Factuurgegevens uit het profiel gehaald.', () => { g.factuur = oud; });
  render();
}

/* ---------- aansluiting op Guestit-login (alleen in de Netlify-versie) ----------
   Zonder window.GR_ACCOUNT gebeurt hier niets: het prototype werkt los,
   zoals altijd. De toegangspoort zet GR_ACCOUNT vóór het hertekenen. */
function accountMenu(){
  const A = window.GR_ACCOUNT; if (!A) return '';
  return `<span class="t-label acctlbl">Account · ${esc(A.email || '')}</span>
    <button type="button" onclick="S.userMenu=false;GR_ACCOUNT.sessies()">${ic('monitor')} Actieve sessies</button>
    <button type="button" onclick="S.userMenu=false;GR_ACCOUNT.uitloggen()">${ic('arrow')} Uitloggen</button>`;
}
const accountBadge = () => (window.GR_ACCOUNT && GR_ACCOUNT.badge) ? ` <span class="pill sig acctbadge">${esc(GR_ACCOUNT.badge)}</span>` : '';
