"""Google Reservations (FEAT-009) — engine.

Rekent rechtstreeks op de functies in de pagina: de reserveringslink per
vestiging, de status die alleen 'Verbonden' zegt met bewijs, de herkomst van
boekingen via de gastpagina (via dezelfde widgetbevestiging en engine),
idempotentie en gelijktijdige boekingen, pauzeren, de Booking Experience via
Google, het rwg_token en de conversie, de feeds voor Business Link en
end-to-end, de Booking Server v3, Real-Time Updates, tijdzones, rapportage,
de kassa en rechten.

Klok: zaterdag 19 september 2026, 11:00 — de lunch en het diner liggen nog voor ons.
"""
import json
import klok
from gpad import HTML
from playwright.sync_api import sync_playwright

ok = [0, 0]
def t(n, c, x=''):
    ok[0 if c else 1] += 1
    print(("OK  " if c else "FOUT") + " " + n + (" " + str(x) if x != '' else ""))

def pagina(b, tijd="2026-09-19T11:00:00"):
    klok.KLOK = tijd
    pg = b.new_page(); fouten = []
    pg.on("pageerror", lambda e: fouten.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded")
    pg.wait_for_function("typeof S==='object' && S.res && S.res.length>100"); pg.wait_for_timeout(300)
    return pg, fouten

# een boekingsverzoek van de gastpagina zoals de werkplek het ontvangt
VERZOEK = """((id, iso, tijd, pax, naam, bron, extra) => Object.assign({id, slug:S.google.slug, bron, op:Date.now(),
  gast:{step:3, date:iso, time:tijd, pax, naam, mail:naam.toLowerCase().replace(/\\s/g,'')+'@example.com',
        tel:'06' + String([...naam].reduce((h,c)=>(h*31 + c.charCodeAt(0)) % 99999989, 7)).padStart(8,'0'),
        gelegenheid:'', notitie:'', extra:'', marketing:false, aanbod:null, type:null, bx:null, bxVan:null, betaalKeus:'ok', aanvraag:false}}, extra || {}))"""
def verwerk(v, id, iso, tijd, pax, naam, bron, gast_extra=None):
    """laat de werkplek een verzoek verwerken en geef het antwoord terug dat de gastpagina leest"""
    return v(f"""(()=>{{ const vr = {VERZOEK}({json.dumps(id)}, {json.dumps(iso)}, {json.dumps(tijd)}, {pax}, {json.dumps(naam)}, {json.dumps(bron)});
      Object.assign(vr.gast, {json.dumps(gast_extra or {})});
      gServerVerwerk(vr); return JSON.parse(localStorage.getItem('gr_pub_antw:' + vr.id) || 'null'); }})()""")

with sync_playwright() as p:
    b = p.chromium.launch()

    print("— 1. reserveringslink en status —")
    pg, fouten = pagina(b); v = pg.evaluate
    t("elke vestiging heeft een eigen slug; de demozaak 'tatsu-haarlem-1'", v("S.google.slug") == "tatsu-haarlem-1")
    t("slug uit een naam: kleine letters, zonder accenten, '&' wordt 'en'", v("gSlugVan('Café De Boerinn & Zn.')") == "cafe-de-boerinn-en-zn")
    t("de link wijst naar de bestaande widgetroute /boek/<slug>", v("gLink(false)").endswith("#/boek/tatsu-haarlem-1"))
    t("de link voor Google draagt ?ref=google; productieadres boek.guestit.nl", v("gLink(true)").endswith("/boek/tatsu-haarlem-1?ref=google")
      and v("gProdLink(true)") == "https://boek.guestit.nl/tatsu-haarlem-1?ref=google")
    t("start: 'Reserveringslink beschikbaar' (niet 'Verbonden')", v("googleStatus()") == "link")
    v("S.google.linkToegevoegd = new Date().toISOString()")
    t("na 'ik heb de link gezet': 'Wacht op handmatige instelling bij Google'", v("googleStatus()") == "wacht")
    t("de oude Google-boekingen in de demo (kanaal onbekend) maken het niet 'Verbonden'",
      v("S.res.filter(r=>r.src==='google').length") > 10 and v("googleStatus()") == "wacht")
    v("(()=>{ const r = liveOn(S.today)[0]; resSet(r.id, 'src', 'google'); })()")
    t("een reservering met de hand op Google zetten maakt het ook niet 'Verbonden'", v("googleStatus()") == "wacht")
    v("S._zonesBewaard = JSON.stringify(S.zones.map(z=>z.online)); S.zones.forEach(z=>z.online=false)")
    t("zonder online zone: 'Niet ingesteld' (er kan niet online geboekt worden)", v("googleStatus()") == "niet")
    v("JSON.parse(S._zonesBewaard).forEach((o,i)=>S.zones[i].online=o)")
    v("S.google.bereik = {ok:false, reden:'de pagina geeft status 404.', op:'11:00'}")
    t("onbereikbare link: 'Synchronisatieprobleem' met de reden", v("googleStatus()") == "probleem" and "404" in v("googleStatusUitleg('probleem')"))
    v("S.google.bereik = null; S.google.partner.aangemeld = true")
    t("aangemeld voor de partnerkoppeling zonder Maps-koppeling: 'Verificatie vereist'", v("googleStatus()") == "verificatie")
    v("S.google.locatie.placeId = 'ChIJN1t_tDeuEmsRUsoyG83frY4'")
    t("met Place ID maar zonder partnertoegang: 'Aangemeld voor partnerkoppeling', nooit 'Verbonden'", v("googleStatus()") == "aangemeld")
    v("S.google.beheer = 'gepauzeerd'")
    t("gepauzeerd: 'Gedeactiveerd'", v("googleStatus()") == "uit")
    v("S.google.beheer = 'actief'; S.google.partner.aangemeld = false; S.google.locatie.placeId = ''")
    t("Place ID uit een Maps-link halen; een korte link of onzin wordt niet als ID gezien",
      v("gPlaceIdUit('https://www.google.com/maps/search/?api=1&query=Tatsu&query_place_id=ChIJN1t_tDeuEmsRUsoyG83frY4').id") == "ChIJN1t_tDeuEmsRUsoyG83frY4"
      and v("gPlaceIdUit('https://maps.app.goo.gl/abc').id") == "" and v("gPlaceIdUit('hallo').fout") is True)

    print("— 2. publieke route en herkomst —")
    t("route uit een pad", v("JSON.stringify(gPubliekeRoute({pathname:'/boek/tatsu-haarlem-1', search:'?ref=google', hash:''}))")
      == json.dumps({"slug": "tatsu-haarlem-1", "ref": "google", "rwg": ""}, separators=(",", ":")))
    t("route uit een #-adres (los bestand), met rwg_token", v("gPubliekeRoute({pathname:'/x.html', search:'', hash:'#/boek/Tatsu-Haarlem-1?rwg_token=AbC%3D'}).rwg") == "AbC="
      and v("gPubliekeRoute({pathname:'/x.html', search:'', hash:'#/boek/Tatsu-Haarlem-1'}).slug") == "tatsu-haarlem-1")
    t("geen route op de werkplek zelf", v("gPubliekeRoute({pathname:'/reserveringen.html', search:'', hash:''})") is None)
    t("?ref=google: kanaal reserveringslink", v("JSON.stringify(gBronVoor({slug:'tatsu-haarlem-1', ref:'google', rwg:''}))") == '{"kanaal":"link"}')
    t("zonder herkomst: gewone widgetboeking", v("gBronVoor({slug:'tatsu-haarlem-1', ref:'', rwg:''})") is None)
    t("rwg_token: Business Link (test zolang er geen partnertoegang is), token 30 dagen bewaard",
      v("JSON.stringify(gBronVoor({slug:'tatsu-haarlem-1', ref:'', rwg:'TOK123'}))") == '{"kanaal":"business_link","rwg":"TOK123","test":true}'
      and v("JSON.parse(localStorage.getItem('gr_rwg:tatsu-haarlem-1')).token") == "TOK123")
    t("later bezoek binnen 30 dagen zonder token telt nog voor de Business Link", v("gBronVoor({slug:'tatsu-haarlem-1', ref:'google', rwg:''}).eerder") is True)
    v("localStorage.setItem('gr_rwg:tatsu-haarlem-1', JSON.stringify({token:'TOK123', op:Date.now() - 31*864e5}))")
    t("na 30 dagen niet meer", v("gBronVoor({slug:'tatsu-haarlem-1', ref:'google', rwg:''}).kanaal") == "link")
    v("localStorage.removeItem('gr_rwg:tatsu-haarlem-1')")

    print("— 3. boeken via de gastpagina: dezelfde widgetbevestiging en engine —")
    vrij = v("(()=>{ const d = isoAdd(S.today, 6); return [d, gTimes(d, 2).map(x=>x.t)]; })()")   # vrijdag
    iso, tijden = vrij[0], vrij[1]
    t("de werkplek meldt zich als server voor haar eigen vestiging", v("JSON.parse(localStorage.getItem('gr_pub_server')).slug") == "tatsu-haarlem-1")
    a = verwerk(v, "pv_1", iso, tijden[2], 2, "Iris Google", {"kanaal": "link"})
    r1 = v("(()=>{ const r = S.res.find(x=>x.name==='Iris Google'); return r ? {src:r.src, g:r.google, seat:r.seatId, st:r.st, actie:r.log[0].actie, token:!!r.token} : null; })()")
    t("de boeking komt in Reserveringen met herkomst Google (reserveringslink)", a and a["ok"] and r1 and r1["src"] == "google" and r1["g"]["kanaal"] == "link", r1)
    t("Smart Seating wees een tafel toe en de engine bevestigde, net als via de widget", r1["seat"] and r1["st"] == "bev" and r1["token"])
    t("historie: 'Geboekt via Google (reserveringslink)'", r1["actie"] == "Geboekt via Google (reserveringslink)")
    t("nu pas 'Verbonden': er is aantoonbaar via de Google-link geboekt", v("googleStatus()") == "verbonden")
    a2 = verwerk(v, "pv_1", iso, tijden[2], 2, "Iris Google", {"kanaal": "link"})
    t("hetzelfde verzoek nog eens: hetzelfde antwoord, geen tweede reservering",
      a2 == a and v("S.res.filter(x=>x.name==='Iris Google').length") == 1)
    t("een verzoek voor een andere vestiging wordt genegeerd (geen boeking, geen antwoord)",
      v(f"(()=>{{ const vr = {VERZOEK}('pv_x', '{iso}', '{tijden[3]}', 2, 'Andere Zaak', {{kanaal:'link'}}); vr.slug = 'andere-zaak'; gServerVerwerk(vr);"
        " return !S.res.some(r=>r.name==='Andere Zaak') && !localStorage.getItem('gr_pub_antw:pv_x'); })()"))
    t("alleen het tabblad dat als server is aangemeld verwerkt", v(f"(()=>{{ localStorage.setItem('gr_pub_server', JSON.stringify({{tab:'ander', slug:S.google.slug}}));"
        f" const vr = {VERZOEK}('pv_y', '{iso}', '{tijden[3]}', 2, 'Tweede Tab', {{kanaal:'link'}}); gServerVerwerk(vr); gServerAanmelden();"
        " return !S.res.some(r=>r.name==='Tweede Tab'); })()"))
    # gelijktijdig: steeds meer gasten willen dezelfde tijd, afwisselend via Google en via de widget
    druk = tijden[3]
    uitslagen = []
    for i in range(40):
        bron = {"kanaal": "link"} if i % 2 == 0 else None
        a_i = verwerk(v, f"pv_d{i}", iso, druk, 6, f"Druk Gast {i}", bron)
        uitslagen.append(a_i["ok"])
        if not a_i["ok"]: break
    claims = v(f"""(()=>{{ const l = S.res.filter(r=>r.name.startsWith('Druk Gast') && LIVE_ST.includes(r.st));
        const bezet = {{}}; let dubbel = 0;
        l.forEach(r => (r.seatId ? seatTafelIds(r.seatId) : []).forEach(id => {{ if (bezet[id]) dubbel++; bezet[id] = true; }}));
        return {{n:l.length, dubbel, google:l.filter(r=>r.src==='google').length, widget:l.filter(r=>r.src==='widget').length}}; }})()""")
    t("drukte op één tijd: boeken tot de ruimte op is, dan weigert de engine — via Google en via de widget hetzelfde",
      len(uitslagen) >= 2 and uitslagen[0] and uitslagen[-1] is False and claims["google"] >= 1 and claims["widget"] >= 1, (len(uitslagen), claims))
    t("en geen enkele tafel is twee keer vergeven", claims["dubbel"] == 0, claims)
    laatste = druk
    v("S.google.beheer = 'gepauzeerd'")
    p1 = verwerk(v, "pv_p", iso, tijden[4], 2, "Pauze Gast", {"kanaal": "link"})
    t("gepauzeerd: de werkplek weigert Google-boekingen met het telefoonnummer", not p1["ok"] and "023 531 7720" in p1["fout"]
      and not v("S.res.some(r=>r.name==='Pauze Gast')"))
    v("S.google.beheer = 'actief'")
    p2 = verwerk(v, "pv_p", iso, tijden[4], 2, "Pauze Gast", {"kanaal": "link"})
    t("na het hervatten lukt hetzelfde verzoek alsnog (een weigering wordt niet bewaard)", p2["ok"])
    t("een gewone widgetboeking (zonder herkomst) blijft 'Website'", verwerk(v, "pv_w", iso, tijden[5], 2, "Widget Gast", None)["ok"]
      and v("S.res.find(r=>r.name==='Widget Gast').src") == "widget")
    bx = v(f"(()=>{{ const l = bxAanbod('{iso}', '18:00', 2); return l.length ? {{id:l[0].x.id, t:l[0].t}} : null; }})()")
    if bx:
        ab = verwerk(v, "pv_bx", iso, bx["t"], 2, "Ervaring Google", {"kanaal": "link"}, {"bx": bx["id"], "bxVan": "18:00"})
        rb = v("(()=>{ const r = S.res.find(x=>x.name==='Ervaring Google'); return r ? {exp:!!r.exp, src:r.src} : null; })()")
        t("Booking Experience via de Google-link: de afspraak wordt vastgelegd zoals via de widget", ab["ok"] and rb and rb["exp"] and rb["src"] == "google", rb)
    else:
        t("Booking Experience via de Google-link: de afspraak wordt vastgelegd zoals via de widget", False, "geen aanbod op vrijdag")

    print("— 4. Business Link: rwg_token en conversie —")
    ac = verwerk(v, "pv_bl", iso, tijden[6], 2, "Token Gast", {"kanaal": "business_link", "rwg": "rwgTOKEN987", "test": True})
    cv = v("S.google.conversies[0]")
    rr = v("S.res.find(r=>r.name==='Token Gast')")
    t("Business Link-boeking: herkomst Business Link, gemarkeerd als test", ac["ok"] and rr["google"]["kanaal"] == "business_link" and rr["google"]["test"] is True)
    t("het token staat in de conversielijst, niet op de reservering", cv["token"] == "rwgTOKEN987" and "rwgTOKEN987" not in json.dumps(rr))
    t("conversie: niet verstuurd, met de reden (geen partnertoegang)", cv["status"] == "wacht" and "partnertoegang" in cv["reden"])
    req = v("gConversieVerzoek(S.google.conversies[0])")
    body = json.loads(req["body"])
    t("het verzoek volgt Google: POST, text/plain, sandbox-endpoint, merchant_changed '2'",
      req["method"] == "POST" and req["contentType"] == "text/plain" and req["url"] == "https://www.google.com/maps/conversion/debug/collect"
      and body["merchant_changed"] == "2" and body["rwg_token"] == "rwgTOKEN987")
    t("geen persoonsgegevens in de conversie: alleen de drie voorgeschreven velden", sorted(body) == ["conversion_partner_id", "merchant_changed", "rwg_token"])
    t("Business Link-testboekingen tellen niet als bewijs voor 'Verbonden' via de link", v("gLinkBoekingen().every(r=>r.google.kanaal==='link')"))

    print("— 5. feeds —")
    t("zonder aanmelding staat de vestiging niet in de feed (zo verdwijnt ze bij Google)", v("gMerchantFeed('business_link').merchant.length") == 0)
    v("S.google.partner.aangemeld = true; S.google.locatie.placeId = 'ChIJN1t_tDeuEmsRUsoyG83frY4'; S.google.locatie.plaats = '2011 HB Haarlem'")
    m = v("gMerchantFeed('business_link')")
    mm = m["merchant"][0]
    t("metadata: PROCESS_AS_COMPLETE, shard 0 van 1, nonce en tijdstempel", m["metadata"]["processing_instruction"] == "PROCESS_AS_COMPLETE"
      and m["metadata"]["shard_number"] == 0 and m["metadata"]["total_shards"] == 1 and m["metadata"]["nonce"] and m["metadata"]["generation_timestamp"] > 0)
    t("merchant: id = Guestit-locatie-ID, naam, categorie restaurant", mm["merchant_id"] == v("gLocatieId()") and mm["name"] == "Tatsu Haarlem 1" and mm["category"] == "restaurant")
    t("telefoon internationaal (+31), adres met postcode en plaats", mm["telephone"] == "+31235317720"
      and mm["geo"]["address"] == {"country": "NL", "locality": "Haarlem", "postal_code": "2011 HB", "street_address": "Grote Houtstraat 42"}, mm.get("geo"))
    t("Place ID als matching hint", mm["matching_hints"]["place_id"] == "ChIJN1t_tDeuEmsRUsoyG83frY4")
    t("action_link: reserveren, https-productieadres, web, Nederlands", mm["action_link"] == [{"url": "https://boek.guestit.nl/tatsu-haarlem-1",
      "action_link_type": "ACTION_LINK_TYPE_MAKE_DINING_RESERVATION", "language": "nl", "platform": "ACTION_PLATFORM_WEB_APPLICATION"}])
    t("de controle keurt de feed goed", v("gValideer('merchant', gMerchantFeed('business_link')).ok") is True)
    t("end-to-end-merchantfeed heeft geen action_link", "action_link" not in v("gMerchantFeed('e2e').merchant[0]"))
    t("zonder adres keurt de controle af", v("(()=>{ const f = gMerchantFeed('business_link'); delete f.merchant[0].geo.address.street_address; return gValideer('merchant', f).ok; })()") is False)
    t("zonder Place ID: een aandachtspunt, geen fout", v("(()=>{ const f = gMerchantFeed('business_link'); delete f.merchant[0].matching_hints; const r = gValideer('merchant', f); return r.ok && r.let_op.some(x=>x.includes('Place ID')); })()") is True)
    t("verkeerd type action_link wordt afgekeurd", v("(()=>{ const f = gMerchantFeed('business_link'); f.merchant[0].action_link[0].action_link_type='ACTION_LINK_TYPE_ORDER_FOOD'; return gValideer('merchant', f).ok; })()") is False)
    t("services feed: één dienst met de annuleringstermijn in seconden", v("(()=>{ const s = gServicesFeed().service[0]; return s.service_id==='reservering' && s.rules.min_advance_online_canceling === S.rules.cancelHrs*3600; })()") is True)
    af = v("(()=>{ const f = gAvailabilityFeed(); const sl = f.service_availability[0].availability; return {n:sl.length, dagen:[...new Set(sl.map(x=>gVanSec(x.start_sec).date))].length,"
           " fout:sl.filter((x,i)=>i%37===0).filter(x=>{ const w = gVanSec(x.start_sec); return !gSlotBoekbaar(w.date, w.t, x.resources.party_size); }).length,"
           " maxPax:Math.max(...sl.map(x=>x.resources.party_size)), ok:gValideer('availability', f).ok}; })()")
    t("availability feed: 30 dagen vooruit (open dagen), alleen boekbare tijden", af["n"] > 500 and af["dagen"] >= 20 and af["fout"] == 0 and af["ok"], af)
    t("geen groepen boven het online maximum (die worden een aanvraag)", af["maxPax"] <= v("maxOnlinePax()"))
    t("bestandsnaam volgens Google: <feed>_<tijd>_<shard>_<totaal>.json", v("(()=>{ const f = gMerchantFeed('business_link'); return gFeedNaam('merchant', f.metadata); })()").endswith("_0_1.json"))
    run = v("gTestUpload('merchant', 'business_link')")
    t("testupload: vastgelegd als simulatie, niets verzonden, telt niet als laatste synchronisatie", run["test"] is True and run["ok"] is True and "simulatie" in run["omgeving"]
      and v("S.google.runs.filter(r=>!r.test).length") == 0)
    st_voor = v("googleStatus()")
    v("(()=>{ const b = S.google.locatie.adres; S.google.locatie.adres = ''; gTestUpload('merchant', 'business_link'); S.google.locatie.adres = b; })()")
    t("een afgekeurde testupload geeft een testfout die de status van het restaurant niet raakt",
      v("S.google.fouten[0].test") is True and v("googleStatus()") == st_voor and st_voor != "probleem", st_voor)
    v("S.google.beheer = 'uit'")
    t("uitgeschakeld: de vestiging staat niet meer in de feed", v("gMerchantFeed('business_link').merchant.length") == 0)
    v("S.google.beheer = 'actief'")

    print("— 6. Booking Server v3 (testconsole) —")
    mid = v("gMerchantId()")
    t("HealthCheck: 200", v("gbsHealthCheck().http") == 200)
    slot_t = v(f"gTimes('{iso}', 4).map(x=>x.t).find(x=>gSlotBoekbaar('{iso}', x, 4))")
    req = {"slot": {"merchant_id": mid, "service_id": "reservering", "start_sec": v(f"gNaarSec('{iso}', '{slot_t}')"), "duration_sec": 7200, "resources": {"party_size": 4}},
           "user_information": {"user_id": "u-1", "given_name": "Eva", "family_name": "Janssen", "telephone": "+31612345678", "email": "eva@example.com"},
           "idempotency_token": "tok-1"}
    lk = v(f"gbsBatchAvailabilityLookup({json.dumps({'merchant_id': mid, 'slot_time': [{'service_id': 'reservering', 'start_sec': req['slot']['start_sec'], 'duration_sec': 7200, 'resource_ids': {'party_size': 4}}]})})")
    t("BatchAvailabilityLookup: zelfde antwoord als de widget voor die tijd", lk["http"] == 200 and lk["body"]["slot_time_availability"][0]["available"] is True)
    t("onbekende merchant: 400", v("gbsBatchAvailabilityLookup({merchant_id:'onbekend', slot_time:[]}).http") == 400)
    cb = v(f"gbsCreateBooking({json.dumps(req)})")
    bid = cb["body"]["booking"]["booking_id"]
    re2 = v(f"(()=>{{ const r = gGeboekt('{bid}'); return {{src:r.src, kanaal:r.google.kanaal, test:r.google.test, seat:r.seatId, st:r.st, tel:r.tel, guest:!!r.guestId}}; }})()")
    t("CreateBooking: CONFIRMED, via de engine met tafel uit Smart Seating", cb["http"] == 200 and cb["body"]["booking"]["status"] == "CONFIRMED" and re2["seat"] and re2["st"] == "bev")
    t("herkomst end-to-end (test zolang er geen partnertoegang is), gast gekoppeld", re2["src"] == "google" and re2["kanaal"] == "e2e" and re2["test"] is True and re2["guest"])
    cb2 = v(f"gbsCreateBooking({json.dumps(req)})")
    t("zelfde idempotency_token: dezelfde boeking terug, geen tweede reservering",
      cb2.get("idempotent") and cb2["body"]["booking"]["booking_id"] == bid and v("S.res.filter(r=>r.name==='Eva Janssen').length") == 1)
    t("zonder idempotency_token: 400", v(f"gbsCreateBooking({json.dumps(dict(req, idempotency_token=''))}).http") == 400)
    t("zonder telefoon: booking_failure UNSUPPORTED_PHONE_NUMBER (HTTP 200)",
      v(f"gbsCreateBooking({json.dumps(dict(req, idempotency_token='tok-2', user_information=dict(req['user_information'], telephone='')))}).body.booking_failure.cause") == "UNSUPPORTED_PHONE_NUMBER")
    dicht = v("(()=>{ const d = isoAdd(S.today, 2); return gNaarSec(d, '19:00'); })()")   # maandag: gesloten
    t("een tijd die niet boekbaar is: SLOT_UNAVAILABLE",
      v(f"gbsCreateBooking({json.dumps(dict(req, idempotency_token='tok-3', slot=dict(req['slot'], start_sec=dicht)))}).body.booking_failure.cause") == "SLOT_UNAVAILABLE")
    if laatste:
        sec = v(f"gNaarSec('{iso}', '{laatste}')")
        g1 = v(f"gbsCreateBooking({json.dumps(dict(req, idempotency_token='tok-l1', slot=dict(req['slot'], start_sec=sec, resources={'party_size': 6})))})")
        t("op die volle tijd kan Google ook niet meer boeken: SLOT_UNAVAILABLE",
          g1["body"].get("booking_failure", {}).get("cause") == "SLOT_UNAVAILABLE", g1["body"])
    t("GetBookingStatus: CONFIRMED", v(f"gbsGetBookingStatus({{booking_id:'{bid}'}}).body.booking_status") == "CONFIRMED")
    t("ListBookings: alleen de boekingen van die gebruiker", [x["booking_id"] for x in v("gbsListBookings({user_id:'u-1'}).body.bookings")] == [bid])
    vrij_voor = v(f"gSlotBoekbaar('{iso}', '{slot_t}', 4)")
    up = v(f"gbsUpdateBooking({{booking:{{booking_id:'{bid}', status:'CANCELED'}}}})")
    t("UpdateBooking annuleren: CANCELED, en de reservering is geannuleerd", up["body"]["booking"]["status"] == "CANCELED" and v(f"gGeboekt('{bid}').st") == "gean")
    t("geannuleerd: de capaciteit is weer vrij voor iedereen", v(f"gSlotBoekbaar('{iso}', '{slot_t}', 4)") is True, vrij_voor)
    t("nog eens annuleren: BOOKING_ALREADY_CANCELLED", v(f"gbsUpdateBooking({{booking:{{booking_id:'{bid}', status:'CANCELED'}}}}).body.booking_failure.cause") == "BOOKING_ALREADY_CANCELLED")
    t("annuleren door Google maakt geen Real-Time Update (Google weet het al)", v("S.google.rtu.length") == 0)
    vandaag_t = v("gTimes(S.today, 2).map(x=>x.t).find(x=>gSlotBoekbaar(S.today, x, 2))")
    if vandaag_t:
        cbv = v(f"gbsCreateBooking({json.dumps(dict(req, idempotency_token='tok-v', slot=dict(req['slot'], start_sec=v(f'gNaarSec(S.today, {json.dumps(vandaag_t)})'), resources={'party_size': 2})))})")
        bidv = cbv["body"]["booking"]["booking_id"]
        t("annuleren binnen de termijn van het restaurant: OUTSIDE_CANCELLATION_WINDOW",
          v(f"gbsUpdateBooking({{booking:{{booking_id:'{bidv}', status:'CANCELED'}}}}).body.booking_failure.cause") == "OUTSIDE_CANCELLATION_WINDOW")
        v(f"changeBookingStatus(gGeboekt('{bidv}').id, 'gean', {{}})")
        rtu = v("S.google.rtu[0]")
        t("het restaurant annuleert in Guestit: Real-Time Update klaar (PATCH, status CANCELED), niet verzonden",
          rtu and rtu["verzoek"]["method"] == "PATCH" and f"/bookings/{bidv}?updateMask=status" in rtu["verzoek"]["url"]
          and rtu["verzoek"]["body"]["status"] == "CANCELED" and rtu["status"] == "wacht")
    else:
        t("annuleren binnen de termijn van het restaurant: OUTSIDE_CANCELLATION_WINDOW", False, "vandaag niets vrij")
        t("het restaurant annuleert in Guestit: Real-Time Update klaar", False)
    v("S.google.partner.aangemeld = false")
    t("doet de vestiging niet mee, dan boekt Google niets", v(f"gbsCreateBooking({json.dumps(dict(req, idempotency_token='tok-9'))}).body.booking_failure.cause") == "SLOT_UNAVAILABLE")
    v("S.google.partner.aangemeld = true")

    print("— 7. tijd en tijdzone —")
    t("zondag 25 oktober 2026 12:00 Amsterdam (wintertijd) = 11:00 UTC", v("gNaarSec('2026-10-25','12:00')") == 1792926000)
    t("vrijdag 25 september 2026 17:00 Amsterdam (zomertijd) = 15:00 UTC", v("gNaarSec('2026-09-25','17:00')") == 1790348400)
    t("heen en terug klopt rond de wisselingen", v("['2026-03-29|03:30','2026-10-25|02:30','2026-12-31|23:45','2027-01-01|00:15'].every(x=>{ const [d,u]=x.split('|'); const w=gVanSec(gNaarSec(d,u)); return w.date===d && w.t===u; })") is True)

    print("— 8. rapportage, kassa, Integraties en rechten —")
    vt = v("gTimes(S.today, 2).map(x=>x.t)")
    verwerk(v, "pv_r1", "2026-09-19", vt[-1], 2, "Rapport Link", {"kanaal": "link"})
    verwerk(v, "pv_r2", "2026-09-19", vt[-2], 2, "Rapport Test", {"kanaal": "business_link", "rwg": "rwgR2", "test": True})
    c = v("gRapportCijfers(1)")
    t("rapportage: per kanaal, alleen echte boekingen; testboekingen apart geteld",
      c["per"]["link"]["res"] >= 1 and c["test"] >= 2 and c["per"]["e2e"]["res"] == 0 and c["per"]["business_link"]["res"] == 0, c)
    t("zonder Guestit Kassa: geen omzet en geen schatting", c["kassa"] is False and all(x["omzet"] == 0 for x in c["per"].values()))
    omzet = v("(()=>{ S.intg.find(i=>i.id==='i5').on = true; const r = S.res.find(x=>x.name==='Rapport Link');"
              " S.pos.orders.push({id:'o_t', resId:r.id, status:'betaald', totaal:8650}); const c = gRapportCijfers(1); return [c.kassa, c.per.link.omzet, c.per.link.metOmzet]; })()")
    t("met Guestit Kassa: omzet = wat er echt is afgerekend op die reservering", omzet == [True, 8650, 1], omzet)
    snap = v("posSnap(S.res.find(x=>x.name==='Token Gast'))")
    t("kassa krijgt de herkomst mee, zonder token", snap["google"] == {"kanaal": "business_link", "test": True} and "rwgTOKEN987" not in json.dumps(snap))
    t("kassa toont 'Google · reserveringslink'", v("gPosHerkomst(posSnap(S.res.find(x=>x.name==='Iris Google')))") == "Google · reserveringslink")
    t("Integraties: de Google-kaart toont de afgeleide status, geen schakelaar 'Verbonden'",
      "pill" in v("gIntgKaart(S.intg[0])") and "intgToggle" not in v("gIntgKaart(S.intg[0])"))
    t("Integraties: geen verzonnen 'bespaarde commissie' meer", "commissie" not in v("gIntgZij()").lower())
    v("(()=>{ const b = S.staff.find(e=>e.role==='bediening'); S.meId = b.id; })()")
    t("bediening mag Google Reservations niet openen", v("canNav('google')") is False)
    v("(()=>{ gKlik({g:'beheer', k:'uit'}); })()")
    t("en kan de koppeling niet uitzetten", v("S.google.beheer") == "actief")
    t("geen paginafouten", not fouten, fouten[:2])
    pg.close()

    print(f"\nt_google: {ok[0]}/{ok[0] + ok[1]}")
    b.close()
    raise SystemExit(1 if ok[1] else 0)
