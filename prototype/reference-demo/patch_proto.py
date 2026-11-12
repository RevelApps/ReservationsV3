"""Bouwt het prototype met FEAT-003 t/m FEAT-006 uit de onveranderde ronde-13-HTML.

Gebruik: python3 patch_proto.py <bron.html> <doel.html>
Elke vervanging moet precies het verwachte aantal keren voorkomen; anders stopt het script.
"""
import sys, os, re

HIER = os.path.dirname(os.path.abspath(__file__))
bron, doel = sys.argv[1], sys.argv[2]
s = open(bron, encoding="utf-8").read()
JS = open(os.path.join(HIER, "src", "features.js"), encoding="utf-8").read()
CSS = open(os.path.join(HIER, "src", "features.css"), encoding="utf-8").read()

def rep(oud, nieuw, n=1):
    global s
    c = s.count(oud)
    if c != n:
        sys.exit(f"anker {n}x verwacht, {c}x gevonden:\n{oud[:200]}")
    s = s.replace(oud, nieuw)

# ---- CSS ----
rep("</style>\n</head>", CSS + "</style>\n</head>")

# ---- DEF-003: tot 1240 px breed groeit de editorkaart voorbij de vaste slide-over
#      (overflow zichtbaar), zodat alles onder de vouw onbereikbaar is. In de slide-over
#      vult de kaart nu de hoogte, zodat .pbody scrolt en kop en voet blijven staan. ----
rep("@media(max-width:1240px){.edcard{height:auto;min-height:0;max-height:none}}",
    "@media(max-width:1240px){.edcard{height:auto;min-height:0;max-height:none}.slideover .edcard{height:100%}}")

# ---- DEF-004: in de kop van de editor krimpt het naamblok (flex:1, min-width:0) tot bijna
#      niets voordat de knoppen naar de volgende regel gaan; op een telefoon schuiven de knoppen
#      over de naam en staat de regel eronder woord voor woord. Met een basisbreedte van 120 px
#      gaan de knoppen eerst naar een eigen regel; vanaf tabletbreedte verandert er niets. ----
rep(".op-id{flex:1;min-width:0}", ".op-id{flex:1 1 120px;min-width:0}")

# ---- iconen ----
rep("""<circle cx="7.5" cy="7.5" r="1.4"/>'\n};""",
    """<circle cx="7.5" cy="7.5" r="1.4"/>',
  paperclip:'<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  palette:'<circle cx="7.5" cy="7.5" r="3"/><circle cx="16.5" cy="7.5" r="3"/><circle cx="7.5" cy="16.5" r="3"/><circle cx="16.5" cy="16.5" r="3"/>'
};""")

# ---- navigatie, rechten, selectie ----
rep("['rtags','clip','Reserveringskenmerken'],", "['rtags','clip','Reserveringskenmerken'],['rtypes','palette','Reserveringstypes'],")
rep("gtags:'set.offers', rtags:'set.offers',", "gtags:'set.offers', rtags:'set.offers', rtypes:'set.offers',")
rep("'menuSel','gtagSel','phaseSel','rtagSel','avSel','stayEdit','stayCustEdit'];",
    "'menuSel','gtagSel','phaseSel','rtagSel','avSel','stayEdit','stayCustEdit','typeSel'];")
rep("S.rtagSel=S.staffSel=", "S.rtagSel=S.typeSel=S.staffSel=")

# ---- toestand ----
rep("  setupOpen:true, saved:true,\n",
    "  setupOpen:true, saved:true,\n  typeSel:null, typeFilter:null, invFilter:false, attOpen:null, attWeg:null, invOpen:null,\n")
rep("""ook bij een amuse of brood vooraf.'}\n  ],""",
    """ook bij een amuse of brood vooraf.'}\n  ],

  /* Reserveringstypes (FEAT-003): waarvoor de gast komt, één per reservering.
     De kleur is alleen voor het team; de gast ziet in de widget de naam. */
  rtypes:[
    {id:'ty1', name:'Lunch',         c:'#A8761F', on:true},
    {id:'ty2', name:'Borrel',        c:'#4D8A8C', on:true},
    {id:'ty3', name:'Shared Dining', c:'#7D7B57', on:true},
    {id:'ty4', name:'High Wine',     c:'#8A5A7A', on:true},
    {id:'ty5', name:'Babyshower',    c:'#5B7290', on:true}
  ],""")
rep("askNote:true,nudge:true,showOffers:true},", "askNote:true,nudge:true,showOffers:true,askType:false},")
rep("""marketing:false, aanbod:null,\n         aanvraag:false, fout:null""",
    """marketing:false, aanbod:null, type:null,\n         aanvraag:false, fout:null""")
rep("""gelegenheid:'', notitie:'', extra:'', marketing:false, aanbod:null, betaalKeus:'ok',""",
    """gelegenheid:'', notitie:'', extra:'', marketing:false, aanbod:null, type:null, betaalKeus:'ok',""")

# ---- lijst: filters en zoeken ----
rep("""    if (q && !((r.name||'').toLowerCase().includes(q)||resTafel(r).toLowerCase().includes(q)||(r.tel||'').includes(q))) return false;""",
    """    if (S.typeFilter && (S.typeFilter === 'geen' ? !!typeVan(r.typeId) : r.typeId !== S.typeFilter)) return false;
    if (S.invFilter && !heeftFactuur(r)) return false;
    if (q && !((r.name||'').toLowerCase().includes(q)||resTafel(r).toLowerCase().includes(q)||(r.tel||'').includes(q)||factuurTreft(r, q))) return false;""")
rep("""<tr class="${S.resSel===r.id?'on':''} ${r._draft?'concept':''}" onclick="${r._draft?'':`openRes('${r.id}')`}">""",
    """<tr class="${S.resSel===r.id?'on':''} ${r._draft?'concept':''} ${typeKlasse(r)}"${typeStijl(r)} onclick="${r._draft?'':`openRes('${r.id}')`}">""")
rep("""          ${(r.tags||[]).length?` <span class="btag" title="${esc(r.tags[0])}">${(topTag(r)||{}).ic||''}</span>`:''}
          ${r.note?`<div class="t-sm ink3" style="max-width:24ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.note)}</div>`:''}</td>""",
    """          ${(r.tags||[]).length?` <span class="btag" title="${esc(r.tags[0])}">${(topTag(r)||{}).ic||''}</span>`:''}${clipHTML(r, true)}
          ${regelOnder(r)}</td>""")
rep("""  ${dienstKeuze}\n  ${isMobiel()""", """  ${dienstKeuze}\n  ${typeBalk()}\n  ${isMobiel()""")

rep('''placeholder="Zoek gast of tafel" value="${esc(S.resQ)}" oninput="S.resQ=this.value"></div>''',
    '''placeholder="Zoek gast of tafel" value="${esc(S.resQ)}" oninput="S.resQ=this.value;zoekRender()"></div>''')

# ---- mobiele lijst ----
rep("""        return `<button type="button" class="mob-res" onclick="${r._draft?'':`openRes('${r.id}')`}">
          <span class="mr-top">
            <b>${esc(r.name)||'Concept'}</b>""",
    """        return `<button type="button" class="mob-res ${typeKlasse(r)}"${typeStijl(r)} onclick="${r._draft?'':`openRes('${r.id}')`}">
          <span class="mr-top">
            <b>${esc(r.name)||'Concept'}${clipHTML(r, false)}</b>""")
rep("""          <span class="mr-sub">${r.pax}p · ${z?esc(z.name):'—'} · ${esc(resTafel(r))||'geen tafel'}""",
    """          <span class="mr-sub">${r.pax}p · ${z?esc(z.name):'—'} · ${esc(resTafel(r))||'geen tafel'}${typeVan(r.typeId)?' · '+typeLabel(r):''}""")

# ---- tijdmatrix ----
rep("""  if ((r.tags||[]).length) d.push(r.tags.join(', '));\n  return d.join('\\n');""",
    """  if ((r.tags||[]).length) d.push(r.tags.join(', '));
  if (typeVan(r.typeId)) d.push('Type: ' + typeNaam(r.typeId));
  if (aantalBijlagen(r)) d.push(aantalBijlagen(r) === 1 ? '1 bijlage' : aantalBijlagen(r) + ' bijlagen');
  if (heeftFactuur(r)) d.push('Factuurgegevens vastgelegd');
  return d.join('\\n');""")
rep("""        <span class="pax">${r.pax}</span>
        <span class="nm">${r._draft?'Concept':esc(eerste?r.name:'↔ '+r.name)}</span>
        ${!kort && arr ? `<span class="bar-arr">${esc(arr.split('·')[0].trim())}</span>` : ''}
        ${tag ? `<span class="btag" title="${esc(tag.n)}">${tag.ic}</span>` : ''}""",
    """        ${mxBand(r)}<span class="pax">${r.pax}</span>
        <span class="nm">${r._draft?'Concept':esc(eerste?r.name:'↔ '+r.name)}</span>
        ${!kort && arr ? `<span class="bar-arr">${esc(arr.split('·')[0].trim())}</span>` : ''}
        ${mxClip(r)}${tag ? `<span class="btag" title="${esc(tag.n)}">${tag.ic}</span>` : ''}""")

# ---- dashboard: volgende reserveringen ----
rep("""<span class="bd"><b>${esc(r.name)}</b><small>Tafel""", """<span class="bd"><b>${esc(r.name)}${clipHTML(r, false)}</b><small>Tafel""")

# ---- filterpaneel ----
rep("const resFilterActief = () => S.resFilter!=='alle' || S.needTable || !!S.visitFilter;",
    "const resFilterActief = () => S.resFilter!=='alle' || S.needTable || !!S.visitFilter || !!S.typeFilter || !!S.invFilter;")
rep("""onclick="S.resFilter='alle';S.needTable=false;S.visitFilter=null;render()">Wissen</button>""",
    """onclick="S.resFilter='alle';S.needTable=false;S.visitFilter=null;S.typeFilter=null;S.invFilter=false;render()">Wissen</button>""")
rep("""        <span class="ink3 mono">${liveOn(dateFor()).filter(r=>!r.seatId).length}</span></button>
    </div>
  </div>`;
}""",
    """        <span class="ink3 mono">${liveOn(dateFor()).filter(r=>!r.seatId).length}</span></button>
    </div>
    ${filterExtra()}
  </div>`;
}""")

# ---- reserveringseditor ----
rep("""        <div class="op-chips">
          <span class="pill ${ST[r.st][0]}">${ST[r.st][1]}</span>""",
    """        <div class="op-chips">
          <span class="pill ${ST[r.st][0]}">${ST[r.st][1]}</span>
          ${typePill(typeVan(r.typeId))}""")
rep("""          ${r.tel ? `<span class="pill neu">${esc(r.tel)}</span>` : ''}
        </div>""",
    """          ${r.tel ? `<span class="pill neu">${esc(r.tel)}</span>` : ''}
        </div>
        ${extraKnop(r)}""")
rep("""            return `<span class="hint">${esc(o.name)} geldt normaal niet op dit moment${o.archived?' en is gearchiveerd':!o.on?' en staat uit':''}.</span>`; })()}</div>
      </div>
      <div class="field"><label>Boekingsstatus</label>""",
    """            return `<span class="hint">${esc(o.name)} geldt normaal niet op dit moment${o.archived?' en is gearchiveerd':!o.on?' en staat uit':''}.</span>`; })()}</div>
      </div>
      ${typeVeld(r)}
      <div class="field"><label>Boekingsstatus</label>""")
rep("""    <div class="edsec">
      <h3>2. Notitie voor het team</h3>
      <p class="sub">Verschijnt op de tafelkaart en, met Guestit Kassa, op het keukenscherm.</p>""",
    """    <div class="edsec" id="edExtra">
      <h3>2. Notitie voor het team</h3>
      <p class="sub">Verschijnt op de tafelkaart en, met Guestit Kassa, op het keukenscherm.</p>""")
rep("""onblur="tekstCommit('${r.id}','note')">${esc(r.note)}</textarea></div>
    </div>`;""",
    """onblur="tekstCommit('${r.id}','note')">${esc(r.note)}</textarea></div>
    </div>
    ${bijlagenSectie(r)}
    ${factuurSectie(r)}`;""")
rep("""tel:'Telefoon gewijzigd', mail:'E-mail gewijzigd', tags:'Kenmerken gewijzigd', zoneId:'Zone gewijzigd'};""",
    """tel:'Telefoon gewijzigd', mail:'E-mail gewijzigd', tags:'Kenmerken gewijzigd', zoneId:'Zone gewijzigd',
                  typeId:'Type gewijzigd'};""")
rep(""": k === 'zoneId' ? ((zoneById(x)||{}).name || 'automatisch') : Array.isArray(x) ? x.join(', ') : x;""",
    """: k === 'zoneId' ? ((zoneById(x)||{}).name || 'automatisch') : k === 'typeId' ? typeNaam(x) : Array.isArray(x) ? x.join(', ') : x;""")
rep("""    S.draft = null; S.slide = null; S.resSel = res.res.id; S.edTab = 'alg';""",
    """    if ((res.res.att || []).length) logAudit(res.res, 'Bijlagen toegevoegd', '', res.res.att.map(a => a.naam).join(', '));
    if (heeftFactuur(res.res)) logAudit(res.res, 'Factuurgegevens vastgelegd', '', '');
    S.draft = null; S.slide = null; S.resSel = res.res.id; S.edTab = 'alg';""")

# ---- gebruikersmenu: met echte login wissel je niet van medewerker zonder in te loggen ----
rep("""      <span class="t-label" style="padding:6px 11px">Werken als — prototype</span>
      ${(S.staff||[]).filter(e=>e.on).map(e=>`<button type="button" onclick="S.userMenu=false;switchUser('${e.id}')">
        ${e.id===S.meId?'✓ ':''}${esc(e.first+' '+e.last)} <span class="ink3">· ${esc(e.role)}</span></button>`).join('')}""",
    """      ${window.GR_ACCOUNT ? '' : `<span class="t-label" style="padding:6px 11px">Werken als — prototype</span>
      ${(S.staff||[]).filter(e=>e.on).map(e=>`<button type="button" onclick="S.userMenu=false;switchUser('${e.id}')">
        ${e.id===S.meId?'✓ ':''}${esc(e.first+' '+e.last)} <span class="ink3">· ${esc(e.role)}</span></button>`).join('')}`}""")

# ---- gastprofiel ----
rep("""          :'<p class="t-sm ink3">Geen reservering op deze dag.</p>'}
      </div>
    </div>""",
    """          :'<p class="t-sm ink3">Geen reservering op deze dag.</p>'}
      </div>
      ${gastFactuurSectie(g)}
    </div>""")

# ---- widget ----
rep("""      <p class="g-lb">Beschikbare tijden</p>""", """      ${widgetTypeVraag(g)}
      <p class="g-lb">Beschikbare tijden</p>""")
rep("""<button type="button" class="g-cta" onclick="gNext()" ${g.time?'':'style="opacity:.4;pointer-events:none"'}>Verder</button>""",
    """<button type="button" class="g-cta" onclick="gNext()" ${g.time && typeGekozen(g)?'':'style="opacity:.4;pointer-events:none"'}>Verder</button>""")
rep("""<p class="g-p">${gDateLbl(g.date)} om ${g.time} · ${g.pax} gasten · ${dur} min</p>""",
    """<p class="g-p">${gDateLbl(g.date)} om ${g.time} · ${g.pax} gasten · ${dur} min${typeVan(g.type)?' · '+esc(typeNaam(g.type)):''}</p>""")
rep("""${w.askOccasion?`<input class="g-in" placeholder="Gelegenheid (optioneel)\"""",
    """${w.askOccasion && !typeVraagAan()?`<input class="g-in" placeholder="Gelegenheid (optioneel)\"""")
rep("""        <div><span>Gezelschap</span><b>${g.pax} ${g.pax===1?'gast':'gasten'}</b></div>""",
    """        <div><span>Gezelschap</span><b>${g.pax} ${g.pax===1?'gast':'gasten'}</b></div>
        ${r && typeVan(r.typeId) ? `<div><span>Waarvoor</span><b>${esc(typeNaam(r.typeId))}</b></div>` : ''}""")
rep("""        <div><span>Gezelschap</span><b>${r.pax} ${r.pax===1?'gast':'gasten'}</b></div>""",
    """        <div><span>Gezelschap</span><b>${r.pax} ${r.pax===1?'gast':'gasten'}</b></div>
        ${typeVan(r.typeId) ? `<div><span>Waarvoor</span><b>${esc(typeNaam(r.typeId))}</b></div>` : ''}""")
rep("""    if (!g.time){ g.fout = 'Kies eerst een tijd.'; render(); return; }""",
    """    if (!g.time){ g.fout = 'Kies eerst een tijd.'; render(); return; }
    if (!typeGekozen(g)){ g.fout = 'Kies eerst waarvoor je komt.'; render(); return; }""")
rep("""  if (S.widget.askTel && !g.tel.trim()){ g.fout = 'Vul je mobiele nummer in.'; render(); return; }""",
    """  if (S.widget.askTel && !g.tel.trim()){ g.fout = 'Vul je mobiele nummer in.'; render(); return; }
  if (!typeGekozen(g)){ g.fout = 'Kies eerst waarvoor je komt.'; g.step = 1; render(); return; }""")
rep("""    tel:g.tel.trim(), mail:g.mail.trim(), note:notities, tags:[],""",
    """    tel:g.tel.trim(), mail:g.mail.trim(), note:notities, tags:[], typeId: typeVan(g.type) ? g.type : null,""")
rep("""  widgetAanbod:el => gvSet('aanbod', el.dataset.aanbod || null)\n};""",
    """  widgetAanbod:el => gvSet('aanbod', el.dataset.aanbod || null),\n  widgetType:el => gvSet('type', el.dataset.type || null)\n};""")

# ---- widgetinstellingen ----
rep("""        ${row('Gelegenheid','Verjaardag, jubileum. Je team weet het dan vooraf.',sw('askOccasion'),'−1% afronding')}""",
    """        ${row('Gelegenheid',`Verjaardag, jubileum. Je team weet het dan vooraf.${typeVraagAan()?' Verborgen zolang de gast een reserveringstype kiest.':''}`,sw('askOccasion'),'−1% afronding')}
        ${row('Reserveringstype selecteren',`De gast kiest verplicht waarvoor hij komt${actieveTypes().length?': '+actieveTypes().map(t=>esc(typeNaam(t.id))).join(', '):''}. Alleen de namen, nooit je interne kleuren.${actieveTypes().length?'':' Er staat nog geen type aan.'}`,
            `<button type="button" role="switch" aria-checked="${w.askType?'true':'false'}" aria-label="Reserveringstype selecteren ${w.askType?'aan':'uit'}" class="msw ${w.askType?'on':''}" onclick="zetTypeVraag()"></button>`)}
        <div class="rowflex" style="margin:2px 0 4px"><button type="button" class="btn-text" style="padding-left:0" onclick="go('rtypes')">${ic('palette')} Reserveringstypes beheren ${ic('arrow')}</button></div>""")

# ---- rapportage ----
rep("""  <div class="card"><h3 class="t-h3">Waar je boekingen vandaan komen</h3>""",
    """  ${typeRapport(venster)}
  <div class="card"><h3 class="t-h3">Waar je boekingen vandaan komen</h3>""")

# ---- kopbalk: account (alleen als GR_ACCOUNT bestaat) ----
rep("""<button type="button" class="locswitch" onclick="toast('Eén vestiging actief.')">${esc(S.venue.name)} ${ic('chev')}</button>""",
    """<button type="button" class="locswitch" onclick="toast('Eén vestiging actief.')">${esc(S.venue.name)} ${ic('chev')}</button>${accountBadge()}""")
rep("""      <button type="button" onclick="S.userMenu=false;go('staff')">${ic('users')} Medewerkers beheren</button>
    </span>`:''}""",
    """      <button type="button" onclick="S.userMenu=false;go('staff')">${ic('users')} Medewerkers beheren</button>
      ${accountMenu()}
    </span>`:''}""")

# ---- nieuwe code vóór de boot, typeseed na de boot ----
rep("""/* op tablet start de navigatie ingeklapt, op desktop uitgeklapt */""",
    JS + "\n/* op tablet start de navigatie ingeklapt, op desktop uitgeklapt */")
rep("""\nbootModel();\n""", """\nbootModel();\nseedTypes();\n""")

open(doel, "w", encoding="utf-8").write(s)
print("ok:", doel, len(s), "tekens")
