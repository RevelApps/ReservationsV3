# Guestit Book — navigatie gelijkgetrokken met Control en Teams (2026-11-23)

Bron: guestit-navigatie-referentie.html + prompt-guestit-book-navigatie.md. Script: patch_nav.py (draait op v4).

## Navigatie
- Bovenbalk over de volle breedte: 56 px, #1F1F1E, woordmerk "guestit. book" (link naar Vandaag). Vestiging, Hulp, meldingen en account blijven rechts staan; de hamburger is weg.
- Linkerrail 96 px (64 px tot en met 820 px) met items, actief streepje, tellers en focusring volgens de referentie. Instellingen staat onderaan de hoofdgroep; de instellingennavigatie (Terug + groepen) staat in dezelfde rail. De oude in- en uitklapbare zijbalk is vervangen.
- Onderin: "Ga naar" met Control en Teams (echte links, zelfde tabblad, adressen in PRODUCTS, niets in de URL).
- Tot en met 560 px: tabbalk met Vandaag, Reserveringen, Tafeloverzicht, Gasten, Meer. De Meer-pagina toont de overige schermen, alle instellingen en "Naar Guestit Control" / "Naar Guestit Teams".
- Ontbrekend icoon 'clip' toegevoegd (Nog toe te wijzen, Reserveringskenmerken, Menu's hadden geen icoon).

## Navigatielabel
- Linkernavigatie (rail, tabbalk, Meer-pagina): "Reserveringen" → "Boekingen" (ook "Terug naar boekingen"). De schermtitel blijft "Reserveringen".

## Naam (oud → nieuw)
| Bestand | Plek |
|---|---|
| reserveringen.html | `<title>`, kopcommentaar, woordmerk (zijbalk → bovenbalk), sms-tekst in Instellingen, kassamelding "Geen verbinding met …", merknaam in de inlogmodule (step-up) |
| index.html | `<title>`, meta description, codecommentaar (2×), woordmerk back-office, entryK NL/EN, "Welkom bij Guestit Book" NL/EN, welkomstoverlay NL/EN, merknaam inlogkaart, afzender in de demo-mailbox (2×) |
| netlify.toml | kopcommentaar |

Bewust ongewijzigd: "Reserveringen" als scherm/functie, "Guestit-reserveringen" (koppeling Google ↔ reserveringen), technische sleutels (`reservations`, routes, opslagsleutels).

## Controle
- tests/t_nav.py: 38 checks geslaagd op 1440, 820 en 390 px (headless Chromium, toegangspoort in de test overgeslagen).
- Schermafbeeldingen in screenshots/.

## Niet gecontroleerd
- Naast Control en Teams vergeleken: die sites waren vanuit deze omgeving niet bereikbaar; de vergelijking is tegen de maten in de referentie.
- Echte iPad, telefoon en schermlezer (alleen aria-attributen gecontroleerd).
- Er was geen bestaande testsuite in het v4-pakket om opnieuw te draaien.
- Inter wordt niet meegeladen (net als in de referentie): zonder lokaal Inter valt het woordmerk terug op Segoe UI / systeemfont.
- Lange enkelvoudige woorden in de instellingenrail (bv. "Reserveringskenmerken") breken over regels.

## 2026-12-01 — planning op volledig scherm (patch_focus.py)
- Boekingen → tijdmatrix: nieuwe knop "Planning op volledig scherm" naast matrix/lijst. Verbergt bovenbalk, rail, legenda, de teller en de typebalk (blijft zichtbaar als er een typefilter aanstaat); planbalk wordt één regel.
- Sluiten met dezelfde knop of Esc. De keuze wordt per browser onthouden. Niet op telefoon, niet in de Dienst-weergave of de lijst.
- Gemeten: planningsvlak 1296×721 → 1416×833 px op 1440×900 (+26 % oppervlak); 880×598 → 1000×703 op 1024×768 (+34 %). Op 1440×900 passen T1–T18 nu zonder scrollen.

## 2026-12-01 — planning op de iPad, ook rechtop (patch_vertical.py)
- De tijdmatrix verschijnt nu vanaf 561 px breed. Voorheen kreeg alles tot en met 820 px (dus een iPad rechtop) alleen de telefoonlijst.
- Nieuwe keuze Horizontaal / Verticaal naast matrix/lijst. Verticaal: tijd van boven naar beneden (44 px per tijdvak), tafels als kolommen, zonenaam boven de eerste tafel van elke zone.
- Standaard volgt de stand het scherm: rechtop = verticaal, liggend = horizontaal; draait de iPad, dan wisselt de stand mee. Een eigen keuze wordt per browser onthouden.
- Slepen om te verzetten, de onderrand om de duur te wijzigen, tikken op een leeg vak voor een nieuwe reservering, omdektijd, gesloten vakken en de nu-lijn werken in beide standen via dezelfde code.
- Volledig scherm werkt ook rechtop; de planbalk loopt dan over twee regels.
- Gecontroleerd (headless Chromium, aanraakinvoer gesimuleerd met pointer events): 820×1180, 744×1133, 1180×820, 1440×900; verzetten +30 min, duur +15 min en tik op leeg vak in verticaal; horizontaal slepen ongewijzigd; navigatietest geslaagd.
- Niet in de verticale stand: de dienstband ("Diner · 17:30–22:00"); gesloten tijd is wel gearceerd.

## 2026-12-01 — snelle "Nieuwe reservering" en kleuren per type (patch_quick.py)
- "+ Reservering", tikken op een leeg vak en tikken op een tijd in de tijdkop openen een zwevend paneel (geen volledige editor, geen donkere laag; de planning blijft bruikbaar).
- Paneel: Walk-in / Reservering, Opslaan; type (pulldown in de typekleur); datum (28 dagen) en tijd (alleen tijden binnen een dienst) als pulldown; personen; naam, e-mail, telefoon (optioneel). "Geavanceerd" (dicht): tafel, notitie, bijlage en "Alle opties openen" (de oude volledige editor).
- Naam: vanaf 2 tekens voorstellen uit bestaande gasten (ook op e-mail en telefoonnummer); kiezen neemt naam, e-mail en telefoon over, koppelt de gast en toont bezoeken, labels en de gastnotitie (bv. allergie).
- Standaardtijd is de eerstvolgende tijd binnen een dienst (voorheen 17:00 buiten de dienst, met foutmelding). Standaard 2 personen.
- Staat het paneel open, dan verplaatst een tik op een ander vak alleen tijd en tafel van het concept; ingevulde gegevens blijven staan. Esc sluit.
- Tijdmatrix (horizontaal en verticaal): blokken krijgen de fel gemaakte kleur van hun reserveringstype, met donkere rand aan de startkant en het aantal personen vooraan. Geen type = donkergrijs, walk-in = amber, aanvraag = gestreept, aan tafel = ✓. No-show en geannuleerd blijven vaag. De typebalk boven de planning is de legenda.
- Gecontroleerd (headless Chromium): 1180×820, 820×1180, 390×844; openen, gastvoorstel kiezen, type kiezen, notitie, opslaan (reservering aangemaakt met type, notitie en e-mail); tik op vak/tijdkop met open paneel; Esc; "Alle opties openen"; slepen en navigatietest ongewijzigd geslaagd.

## 2026-12-01 — v9: zes verbeteringen (patch_v9.py)
1. **Wisselen van tafel.** Sleep je een reservering naar een bezette tafel, dan verschijnt boven de planning een melding met "Wissel van tafel" en "Niet verplaatsen". Wisselen zet de gesleepte reservering op de nieuwe tafel (op de tijd waar je losliet) en de andere op de oude tafel; past dat niet, dan wordt niets gewijzigd en zie je waarom. Ongedaan maken kan. Staan er meerdere reserveringen in de weg, dan meldt de balk dat wisselen niet kan.
2. **Zones verplaatsen.** Instellingen → Tafels & zones → tab Zones: greep links in de rij vasthouden en slepen, of de greep focussen en pijl omhoog/omlaag. De volgorde geldt direct in de planning en in de zoneknoppen.
3. **Sluitingen met tijd.** Sluitingsdagen hebben nu echte datums (van / tot en met), "Hele dag gesloten" of een tijdvak (gesloten van–tot). Ze tellen nu ook echt mee: in het gesloten deel kan online en aan de balie niet geboekt worden en de planning is daar gearceerd. Voorheen waren sluitingsdagen alleen tekst en hadden ze geen effect op de beschikbaarheid. Oude tekstdatums ("25 december") worden omgezet naar de eerstvolgende datum.
4. **Melding op de widget.** Komende sluitingen (met "Toon op de boekingswidget" aan) en uitzonderingen met afwijkende openingstijden staan als gele melding boven de datumkeuze, en bij de tijdkeuze voor de gekozen dag. Per sluiting een eigen tekst, met voorbeeld in de editor.
5. **Bezetting op Vandaag.** De tegel Bezetting is een knop: tafels met een reservering, tafels nu bezet, gasten, reserveringen, zonder tafel; per type en per dienst; per tafel gasten/plaatsen met tijd en naam.
6. **Opmerking-icoon.** Blokken met een notitie bij de reservering of bij de gast tonen een wit tekstballon-icoon (ook in de legenda); de tekst staat in de tooltip.
- Gecontroleerd (headless Chromium, 1180×820): alle zes in de browser doorlopen, inclusief geslaagde wissel, mislukte wissel, zone slepen en met pijltjes, tijdvak 19:00–20:00 (18:45 en 20:00 boekbaar, 19:00–19:45 niet), kerst hele dag dicht, widgetmeldingen. Slepen, snel paneel en navigatietest opnieuw geslaagd.
- Niet gedaan: uitzonderingen (Boekbaarheid) hebben nog geen eigen gasttekst; de widget toont daar een automatische regel met de tijden.

## 2026-12-01 — v10/v11
- v10: geen focusrand meer om de typeknop in het snelle paneel (de knop wordt bij focus iets lichter).
- v11 (patch_v11.py): een reserveringstype (dienst/arrangement) is aan zones te koppelen. Instellingen → Reserveringstypes → type → "3. Zones": standaard "Alle zones", of een of meer zones. Met een keuze kan dat type alleen op tafels in die zones: tafelvoorstellen, snel paneel, editor, slepen ("… is alleen te reserveren in Privézaal; T1 staat in Restaurant", met een tafel die wel kan) en de widget (tijden alleen als er in die zones een online tafel vrij is). Bestaande reserveringen blijven staan. Niet te overrulen door het team.
- Gecontroleerd (headless Chromium): keuze in de editor, voorstellen alleen uit de gekozen zone, foutmelding met alternatief, widgettijden, terug naar alle zones; eerdere tests opnieuw geslaagd.
- Niet gedaan: aanbiedingen (Aanbod, zoals "Driegangenmenu") hebben deze zonekeuze niet.

## 2026-12-01 — v12: snel paneel uitgebreid (patch_v12.py)
- Telefoon is verplicht (minstens 8 cijfers); zonder nummer wordt niet opgeslagen en krijgt het veld de focus.
- Aanhef: Dhr. / Mevr. / Fam. / Bedrijf (nogmaals tikken zet hem uit). Bij Bedrijf een extra regel Bedrijfsnaam (verplicht) en heet het naamveld "Naam contactpersoon". In de planning: "Aegon (Jansen)" of "Mevr. Bakker".
- Geavanceerd → Zakelijke factuur (alleen bij Bedrijf): de zeven bestaande factuurvelden (FEAT-006); bedrijfsnaam, e-mail en contactpersoon worden vooringevuld.
- Tafel: standaard "Automatisch" — de best passende vrije tafel, opnieuw gekozen bij een andere tijd, datum, groepsgrootte of type. Zelf kiezen kan in Geavanceerd of door op een vak in de planning te tikken; daarna blijft die keuze staan. Is er niets vrij, dan wordt opgeslagen zonder tafel (Nog toe te wijzen).
- Gecontroleerd (headless Chromium, 1180×820): opslaan zonder telefoon geweigerd; bedrijf met factuur opgeslagen; automatische tafel T1 (2 p) → T7 (5 p); handmatige keuze blijft staan.
- Niet gedaan: aanhef en bedrijfsnaam zijn nog niet te wijzigen in de volledige editor of zichtbaar in de lijstweergave en e-mails.

## 2026-12-01 — v13: visuele widgeteditor (patch_v13.py)
- Nieuw scherm Instellingen → Communicatie → **Widget-ontwerp** (ook via "Visuele editor openen" op Boekingswidget).
- Links de bediening, rechts een interactief voorbeeld met Widget / Bevestigingsmail, Mobiel (390) / Tablet (768) / Desktop (1200) en "Als pop-up" (alleen dan een sluitkruisje).
- Layouts: Compact (kleine foto links), Fotokaarten (foto boven iedere kaart, smalle banner), Sfeerbanner (grote banner, keuzes zonder foto).
- Aanpasbaar: naam en regel eronder, logo, donkere kopbalk, logo gecentreerd, sfeerbanner en bannerhoogte (120–320 px), foto per arrangement, vijf kleuren (met contrastwaarschuwing), lettertype (vijf), ronde hoeken (0–24 px).
- Gastwidget: personen, datum, arrangement, tijd → gegevens (naam, e-mail, telefoon, opmerking) → bevestiging. Geen menu of navigatie.
- Bevestigingsmail: optionele actiekaart (foto, kop, tekst, knop, link) onder de reserveringsdetails, apart te bewerken.
- Opslag: per restaurant in de browser (localStorage `gb.wed.v1`); foto's worden verkleind (max 900 px).
- Eigen restaurant: arrangementen = actieve reserveringstypes; tijden komen uit de echte beschikbaarheid (inclusief zonekeuze per type).
- Voorbeelden De Koncurrent (Panningen) en NOMI (Amsterdam Vijzelstraat): alleen aanbod dat op dekoncurrent.nl en restaurantnomi.nl staat, zonder prijzen; kleuren naar hun uitstraling; naam in tekst (geen logo), fotovakken leeg tot je zelf uploadt. Tijden en de actiekaart zijn ter illustratie.
- Gecontroleerd (headless Chromium, 1366×900, 1180×820, 820×1180, 390×844): drie layouts × twee voorbeelden, upload van banner en arrangementfoto, live kleur/hoeken/naam, hele boekingsflow tot en met de mail, pop-up met kruisje, geen horizontale scroll, alle bedieningsdoelen ≥ 44 px.
- Niet gedaan: het ontwerp stuurt de echte gastwidget (voorbeeld op Boekingswidget en de publieke flow) nog niet aan; het voorbeeld boekt niets en verstuurt niets. Lettertypes zijn systeemlettertypes (geen webfonts geladen).

## 2026-12-01 — v14: widgeteditor uitgebreid (patch_v14.py)
- **Bovenkant** (nieuwe kaart, los van de layout): Alleen logo / Foto, logo eronder / Foto met logo erop. Bannerhoogte nu 120–480 px. Op de foto staat het logo (of de naam) gecentreerd in wit over een donker verloop.
- **Knopkleur** apart van het accent: geldt voor Verder/Reserveren, de gekozen tijd, de zwevende knop en de knop in de mail; de tekstkleur op de knop wordt automatisch licht of donker.
- **Plaatsing op je website**: Zwevende knop (tekst, links- of rechtsonder), Achter je eigen knop, of Ingebed op de pagina. Het voorbeeld toont een schets van de eigen website; bij de eerste twee opent de widget als venster met sluitkruisje. Per keuze de bijbehorende code met "Kopieer code". De schakelaar "Als pop-up" is hierdoor vervallen.
- Gecontroleerd (headless Chromium, 1366×900): foto met logo erop op 380 px, knopkleur op knop/zwevende knop, eigen knop → venster → sluiten, zwevende knop op mobiel, ingebed op tablet zonder kruisje, code per plaatsing.
- Niet gedaan: het script `w.js` bestaat in deze demo niet; de code is de bedoelde vorm, niet getest op een echte website.

## 2026-12-01 — navigatielabels
- Linkernavigatie: "Tafeloverzicht" → "Tafels", "Nog toe te wijzen" → "Toewijzen" (rail, tabbalk, Meer-pagina). Schermtitels ongewijzigd.

## 2026-12-01 — v16: Beheer met tweede laag ernaast (patch_v16.py)
- "Instellingen" in de rail heet nu "Beheer". De rail toont altijd de hoofdschermen; in Beheer blijft het item Beheer actief.
- De tweede laag (Restaurant, Tafels & capaciteit, Gast & reservering, …) staat als lichte kolom van 236 px naast de rail, zoals in Guestit Control: groepskop in kleine hoofdletters, items van 44 px hoog, actief item met grijs vlak en koraalrood streepje links. "Terug" in de rail is vervallen.
- Tot en met 1100 px is de kolom 204 px; tot en met 820 px (iPad rechtop, telefoon) wordt hij een keuzelijst "Beheer" boven de inhoud.
- Maten en kleuren van de kolom zijn geschat van de foto's van Control, niet gemeten in de CMS-code.
- Gecontroleerd (headless Chromium): 1440, 1180, 820 en 390 px; klikken in de kolom, keuzelijst op 820 px, geen horizontale scroll; navigatietest geslaagd.

## 2026-12-01 — v17: bezettingsdetails scrollen
- Vandaag → Bezetting: op brede schermen (breder dan 1240 px) kon je de details niet naar beneden scrollen, omdat het scherm daar vaste scrollgebieden heeft. Met de details open scrolt nu het hele scherm; de planning eronder houdt een vaste hoogte. Gecontroleerd op 1512, 1180 en 820 px breed.

## 2026-12-01 — v18: Vandaag als dashboard met grafieken (patch_v18.py)
- De planning (tijdmatrix) en de drie lijsten rechts (volgende reserveringen, wachtlijst, reviews) zijn van Vandaag gehaald. De tegels bovenaan blijven, inclusief de details achter Bezetting.
- Zeven grafieken op de gekozen dag: Bezetting door de dag (gasten aan tafel per half uur, met de lijn van het aantal plaatsen), Aankomsten per uur, Gasten komende 7 dagen, Gasten per type, Reserveringen per herkomst, per groepsgrootte en per status. Elke grafiek heeft één zin met de uitkomst; de piek is koraalrood.
- Het hele scherm scrolt op elk formaat. Kolommen: 1 (iPhone), 2 (iPad mini en iPad rechtop), 3 (iPad liggend), 4 (laptop en 24 inch).
- De begroeting volgt de tijd van de dag (Goedemorgen / Goedemiddag / Goedenavond).
- Gecontroleerd (headless Chromium): 390×844, 744×1133, 1133×744, 820×1180, 1180×820, 1440×900 en 1920×1080 — geen planning, geen horizontale scroll, de laatste grafiek is bereikbaar, de bezettingsdetails scrollen; Boekingen heeft op al deze formaten geen horizontale scroll.

## 2026-12-01 — v19: widgeteditor — arrangementen met prijs (patch_v19.py)
- Kaart "Arrangementen": per arrangement een foto, een omschrijving en een prijs (vrij tekstveld, optioneel). De prijs staat vet onder het arrangement, in de samenvatting en in de bevestigingsmail.
- Eigen restaurant: de arrangementen zijn de actieve reserveringstypes (naam wijzig je daar). Voorbeelden: naam aanpasbaar, arrangement toevoegen en verwijderen.
- Logo-upload staat nu bovenaan de kaart "Logo en naam". De bannerafbeelding is altijd te uploaden; staat de bovenkant op "Alleen logo", dan gaat de banner bij het uploaden vanzelf aan.
- Gecontroleerd (headless Chromium, 1366×900): logo, banner en arrangementfoto geüpload; prijs en omschrijving live in het voorbeeld; toevoegen en verwijderen; prijs in de samenvatting.

## 2026-12-01 — v20: eenvoudiger balk boven de kalender, week en maand (patch_v20.py)
- Balk: Dag / Week / Maand · pijltjes met datum · zones · filterknop · zoekknop · matrix/lijst · volledig scherm · Walk-in · Reservering.
- Achter de filterknop (bovenaan, "Weergave"): Hele dag / Per dienst en Horizontaal / Verticaal. De knop "Vandaag" naast de pijltjes is weg; terug naar vandaag gaat via de datumkiezer.
- Zoeken is een knop; tikken klapt het zoekveld open (Esc of het kruisje sluit en wist de zoekopdracht).
- Week: zeven dagkaarten (maandag t/m zondag) met gasten, reserveringen, piekbezetting en aantallen per dienst; gesloten dagen en sluitingen gemarkeerd. Maand: kalenderraster met per dag gasten, reserveringen en een bezettingsbalk. Tikken op een dag opent die dag. De pijltjes stappen per week of maand.
- Tablet rechtop en telefoon: de zoneknoppen staan daar alleen in het filter, zodat de balk op twee regels past (was drie).
- Gecontroleerd (headless Chromium): 1920×1080, 1440×900, 1180×820, 820×1180, 744×1133, 390×844 — balk, zoeken, filter, week, maand, volgende week/maand, dag openen; geen horizontale scroll.
- Niet gedaan: week en maand zijn overzichten; je verplaatst daar geen reserveringen. Zoeken filtert zoals voorheen de lijst, niet de blokken in de tijdmatrix.

## 2026-12-01 — v21: snel paneel met voornaam en achternaam (patch_v21.py)
- Volgorde in het paneel: aanhef (Dhr. / Mevr. / Fam. / Bedrijf) → bedrijfsnaam (alleen bij Bedrijf) → voornaam en achternaam naast elkaar → telefoonnummer → e-mail. De rest is ongewijzigd.
- Achternaam en telefoonnummer zijn verplicht; voorstellen van bestaande gasten verschijnen bij de achternaam. Bij een bedrijf staat in de planning "ACME (Leo Moran)".
- Rail-labels op tablet (64 px rail) worden niet meer afgekapt.

## 2026-12-01 — v22: Widget-ontwerp verschoof uit beeld
- Op schermen breder dan 1240 px kon het scherm Widget-ontwerp niet scrollen; bij tabben of tikken op een bedieningsveld verder naar beneden schoof de browser de hele app omhoog (bovenbalk weg, wit vlak eronder). Het scherm scrolt nu als geheel, de upload-velden blijven binnen hun knop, en de buitenste containers kunnen niet meer verschuiven (overflow: clip).
- Gecontroleerd op 1920, 1512, 1180, 820 en 390 px: na 60× Tab en focus op het laatste veld staat de bovenbalk op zijn plek.

## v23 — 1 december 2026

Aanleiding: meldingen vanaf de live demo (foto's van Boekingswidget, Aanbiedingen, Gastkenmerken, Verblijfsduur, Boekbaarheid) en de vraag om rechten per medewerker.

- **Boekingswidget**: het live voorbeeld toont nu de nieuwe widget uit Widget-ontwerp (eigen restaurant). De oude stijlkeuzes (Warm/Fris, accentkleur, koppen, hoeken) zijn op dit scherm vervangen door de kaart "Ontwerp" met de knop "Ontwerp aanpassen". De nieuwe widget toont de melding bij een sluiting of afwijkende tijden op de gekozen datum en volgt "Mobiel nummer" en "Allergie of voorkeur".
- **Medewerkers**: het paneel met gegevens, pincode en rechten per medewerker opende niet door een fout in de code (onbekende variabele). Hersteld; rechten zijn per medewerker aan en uit te zetten en wijken dan af van de functie.
- **Lijsten in Beheer** scrolden niet op schermen breder dan 1240 px (Gastkenmerken, Reserveringsfases, Menu's e.a.). Hersteld; te brede tabellen schuiven zijwaarts in plaats van buiten de kaart te vallen.
- **Aanbiedingen**: kolommen passen binnen de kaart; schakelaar "Actief" niet meer afgesneden.
- **Verblijfsduur en Boekbaarheid**: met ingeklapt detailpaneel bleef een lege kolom staan. Hersteld. "2 u – 2 u" is "2 u"; 75 minuten is "1:15 u".
- **Boekbaarheid**: de kalender stond vast op juli 2026 en datums stonden een dag verschoven. Nu de week van vandaag; de twee voorbeelduitzonderingen schuiven mee (zaterdag en over 38 dagen). Boekbare blokken zijn groen, zoals de uitleg zegt.
- **Tafels** op iPad (≤ 1240 px): het tafelraster viel onder het detailpaneel en scrolde niet. Hersteld. Schermtitel "Tafeloverzicht" is "Tafels".
- **Recensies**: lijst werd onderaan afgesneden. Hersteld.

Gecontroleerd (headless Chromium, geen echt apparaat): alle 31 schermen op 1440×820, 1180×820, 1024×768, 768×1024 en 390×844 op onbereikbare inhoud, tabellen buiten hun kaart en scriptfouten, steeds met de eerste rij geopend: geen bevindingen. Widget op het scherm Boekingswidget doorgeklikt tot de bevestiging; recht aan/uit bij een medewerker; navigatietest geslaagd.

Niet gedaan: de oude gastwidget bestaat nog op andere plekken (gastportaal, Google-test); gelegenheid, reserveringstype-vraag, aanbiedingen en Booking Experiences zitten nog niet in de nieuwe widget; beeldenbank; niets getest op een echte iPad of in Safari.

## v24 — 1 december 2026

- **Gasten**: de knop "Gast +" gaf alleen een melding. Hij maakt nu een nieuw profiel, opent het met de cursor in Naam, en het prullenbakje verwijdert een gast (met ongedaan maken). Een gast met telefoonnummer wordt bij een nieuwe reservering herkend.
- **Kassa**: scrolde niet op schermen breder dan 1240 px. Hersteld met een algemene regel voor elk scherm zonder eigen scrollkolommen.
- **Bovenbalk Boekingen en Tafels**: zelfde bediening in dezelfde volgorde en maat (44 px hoog, zelfde hoeken en letter): datum, zones, Walk-in, "Reservering +". De tellers "53 res · 211 gasten" zijn weg op beide schermen; "Vandaag" en "Toevoegen +" op Tafels ook. Tot 1280 px breed staan de zones van Boekingen in het filtermenu, zodat de balk niet afkapt.
- **Filtermenu (Boekingen)**: opende wel, maar werd op schermen breder dan 820 px weggeknipt door de balk en was dus onzichtbaar. Het hangt nu vast onder de knop, blijft binnen het venster en scrolt zelf. Inhoud: Weergave (hele dag/per dienst, horizontaal/verticaal), Status, Bezoek, Zone, Toewijzing, Type.
- **Dashboard**: de vergelijkingen onder de cijfers waren vaste teksten ("t.o.v. gisteren"). Ze worden nu berekend tegen dezelfde weekdag een week eerder, voor de gekozen dag; zonder cijfers van die dag staat dat er.
- **Berichten en andere lijsten**: met ingeklapt detailpaneel gebeurde er niets zichtbaars bij het kiezen van een rij, waardoor antwoorden onmogelijk leek. Een rij kiezen klapt het paneel nu altijd uit (ook Medewerkers, zones, combinaties, sjablonen).
- Knoppen in de schermkop zijn overal 44 px hoog.

Gecontroleerd (headless Chromium): 31 schermen op vijf maten zonder onbereikbare inhoud of scriptfouten, nu ook met Kassa aan; gast aanmaken, typen, verwijderen; filtermenu zichtbaar op 1512, 1180, 820 en 390 px; bericht beantwoorden vanuit ingeklapt paneel; dashboardcijfers voor vandaag, morgen en gisteren; navigatietest.

Niet gedaan: het filterschema van Toewijzen is niet aangepast; niets getest op een echte iPad of in Safari.

## v25 — 1 december 2026

- **Tafels & zones → Zones**: per rij staan nu de knoppen Naam wijzigen (potlood) en Verwijderen (prullenbak); de greep links verplaatst de zone (slepen of pijltjestoetsen), "Zone +" maakt een nieuwe zone met de cursor in Naam.
- **Zone verwijderen** kon niet zodra er reserveringen in stonden. Nu vraagt het paneel om bevestiging met het aantal komende reserveringen; daarna krijgt elke komende reservering automatisch de kleinste passende vrije tafel in een andere zone (via dezelfde controle als handmatig verplaatsen). Past er niets, dan staat hij zonder tafel bij Toewijzen. Combinaties van de zone verdwijnen mee; reserveringstypes die aan de zone hingen verliezen die koppeling. Eén tik op "Ongedaan maken" zet alles terug.
- De kolommen Plaatsen, Afmeting en Prioriteit zijn uit de zonelijst (ze staan in het paneel), zodat de acties ook op een iPad in beeld zijn.

Gecontroleerd (headless Chromium): zone verwijderen met 39, 2 en 0 komende reserveringen; geen dubbel bezette tafels en geen verwijzingen naar verdwenen tafels daarna; ongedaan maken herstelt zones, combinaties en tafeltoewijzingen; toevoegen en hernoemen; 31 schermen op vijf maten zonder bevindingen.

Niet gedaan: afgelopen reserveringen in een verwijderde zone verliezen hun tafelnaam in de historie (ongedaan maken herstelt dat, daarna niet meer); de keuze naar welke zone verplaatst wordt is automatisch, niet instelbaar; niets getest op een echte iPad.

## v26 — 1 december 2026

- **Boekingen**: de rij met types (Lunch, Borrel, … Geen type) boven de kalender is weg; de kalender begint een regel hoger. Types kies je in het filtermenu, met dezelfde felle kleurstippen. De legenda onder de kalender ("Kleur = type") blijft.

Gecontroleerd (headless Chromium): rij weg op 1180 px, type kiezen via het filtermenu filtert en zet de stip op de filterknop; 31 schermen op vijf maten zonder bevindingen. Niet getest op een echte iPad.

## v27 — 1 december 2026

- **Reserveringspaneel**: naam, tijd, status, kenmerken en de knoppen Aangekomen/Bericht scrollen nu mee omhoog. De tabs Algemeen / Gast / Historie blijven bovenaan plakken (44 px hoog). Wissel je van tab terwijl ze plakken, dan begint de nieuwe tab direct onder de tabs. De balk met "Alle wijzigingen opgeslagen" en Sluiten en de voet blijven vast.

Gecontroleerd (headless Chromium) op 1512, 1180 en 390 px: kop schuift weg, tabs staan op 0 px van de bovenkant van het scrollgebied; 31 schermen zonder bevindingen. Niet getest op een echte iPad.

## v28 — 1 december 2026 — Widget-ontwerp

- **Altijd een ontwerp in beeld**: bij "zwevende knop" en "eigen knop" stond de widget dicht achter de knop, waardoor het voorbeeld alleen een lege website toonde. De widget staat nu standaard open en opent weer na elke wijziging; het kruisje toont de website met de knop.
- **Arrangementen zelf indelen**: Plaatsing (onder elkaar / 2 naast elkaar) en Afbeelding (links / boven / geen), zes combinaties. De layouts Compact, Fotokaarten en Sfeerbanner zijn snelkeuzes die deze twee instellingen zetten.
- **Bannerfoto**: naast de hoogte nu Inzoomen (100–300%) en verschuiven Links–rechts en Boven–onder, met "Uitsnede herstellen". Alleen voor de bannerfoto, niet voor de foto's per arrangement of het logo.
- **Bevestigingsmail**: onder de reserveringsdetails staan altijd de knoppen "Reservering wijzigen" en "Annuleren" (niet uit te zetten), met het telefoonnummer van het restaurant. De bevestiging in de widget verwijst ernaar.

Gecontroleerd (headless Chromium): widget zichtbaar bij alle drie plaatsingen; zes arrangementweergaven zonder overlopende tekst en met kaarten ≥ 44 px; zoom en verschuiving bewaard na opnieuw tekenen; logo blijft boven de foto; knoppen in de mail 48 px hoog; 31 schermen op vijf maten zonder bevindingen.

Niet gedaan: de knoppen in de mail openen in de demo geen wijzigpagina (melding in plaats daarvan); de foto slepen in het voorbeeld kan niet, alleen via de schuiven; beeldenbank; niets getest op een echte iPad.

## v29 — 1 december 2026

- **Widget, stap "Je gegevens"**: verplichte velden (naam, e-mailadres en, als het gevraagd wordt, telefoonnummer) hebben een rode rand tot ze geldig zijn ingevuld, met een sterretje in het veld en de regel "* Verplicht". Na "Reserveren" staat onder elk ontbrekend veld wat er mist en gaat de cursor naar het eerste. De rand verdwijnt tijdens het typen zodra het veld klopt. Het opmerkingenveld is niet verplicht en blijft neutraal.

Gecontroleerd (headless Chromium): randen bij start, na een mislukte poging, bij een half e-mailadres en na volledig invullen; doorgaan naar de bevestiging; ook in het voorbeeld op Boekingswidget. Niet getest op een echte iPad.

## v30 — 1 december 2026 — Widget-ontwerp, bovenkant

- **"Foto, logo eronder"** toonde het logo boven de foto zodra "Donkere kopbalk" aan stond. Het logo staat er nu altijd onder; met de kopbalk aan als gekleurde balk onder de foto.
- **Nieuwe keuze "Logo boven foto"**. De vier keuzes zijn nu: Alleen logo, Logo boven foto, Foto met logo eronder, Foto met logo erop. "Donkere kopbalk" bepaalt alleen nog of het logo in een gekleurde balk staat, niet waar.
- **Logogrootte**: schuif van 24 tot 200 px in de kaart "Logo en naam", met "Standaard" om terug te gaan. Zonder logo schaalt de naam in tekst mee. Geldt ook in de bevestigingsmail.

Gecontroleerd (headless Chromium): positie van het logo ten opzichte van de foto voor alle vier keuzes, met en zonder kopbalk; logogrootte wijzigt het voorbeeld en wordt bewaard; 31 schermen op vijf maten zonder bevindingen. Niet getest op een echte iPad.

## v31 — 1 december 2026 — Widget-ontwerp

- **Editor en voorbeeld scrollen los van elkaar** (vanaf 761 px breed, dus ook iPad staand): links de instellingen, rechts het voorbeeld, elk met eigen scroll. De schermkop en de knoppen Widget/Bevestigingsmail en Mobiel/Tablet/Desktop blijven staan. Na een wijziging blijven beide kolommen op hun plek; bij een andere stap, tab of toestel begint het voorbeeld bovenaan.
- **De widget staat er in zijn geheel**: het voorbeeldtoestel groeit mee met de widget; het scrollvak ín het toestel (bij zwevende knop en eigen knop) is weg. Met de widget open is de voorbeeldwebsite erachter niet meer zichtbaar; het kruisje toont hem weer.
- Onder 761 px (telefoon, iPad mini staand) blijft het één kolom met het voorbeeld bovenaan.

Gecontroleerd (headless Chromium) op 1512, 1180, 820 en 390 px: pagina zelf scrolt niet meer op brede schermen, beide kolommen wel; scrollstand bewaard na een wijziging; geen geneste scrollvakken; 31 schermen op vijf maten zonder bevindingen. Niet getest op een echte iPad.

## v32 — 1 december 2026 — Widgeteditor naar het aangeleverde ontwerp

Het scherm heet nu **Widgeteditor** (ook in de navigatie). Links gericht aanpassen, rechts een groot live voorbeeld.

- **Drie tabs**: Indeling (layout, bovenfoto, foto's bij arrangementen, "Meer instellingen" met plaatsing op de website en herstellen), Huisstijl (logo, kleuren, lettertype en hoeken), Teksten (naam, teksten in de widget, arrangementen met foto/omschrijving/prijs, actiekaart in de mail).
- **Visuele keuzes**: miniaturen voor Compact, Fotokaarten en Sfeerbanner en voor foto's Geen / Links / Boven, met een vinkje op de gekozen optie.
- **Bovenfoto**: aan/uit, grote miniatuur, Foto vervangen/Verwijderen, Hoogte, Uitsnede (Boven/Midden/Onder) en uitklapbaar "Inzoomen en verschuiven". Plaats van het logo: boven, onder, op de foto of nieuw **op de rand** (donker vlak dat over de onderrand van de foto valt).
- **Direct bewerken**: "Foto aanpassen" op de foto in het voorbeeld opent de kaart Bovenfoto; een tik op de foto van een arrangement opent dat arrangement bij Teksten.
- **Widget**: koppen "Waar kom je voor?" en "Beschikbare tijden", tijden in vier kolommen, een regel met de gemaakte keuze boven de knop. Titel, beide koppen en de knoptekst zijn aanpasbaar.
- **Concept en publiceren**: wijzigingen worden bewaard als concept. Pas met Publiceren verandert wat de gast ziet; in de demo is dat het voorbeeld op Boekingswidget. De kop toont "Concept opgeslagen" of "Gepubliceerd"; "Terug naar gepubliceerde versie" staat onder Meer instellingen.
- **Voorbeeld openen** verbergt de editor en toont het voorbeeld over de volle breedte.
- Restaurantkeuze (eigen restaurant of een voorbeeld) is een keuzelijst naast de titel. Het voorbeeld staat op een gestippeld vlak, de widget als kaart; bij "ingebed" zonder de voorbeeldwebsite eromheen.
- Hersteld: de schakelaars in de editor tekenden hun knopje verschoven (sinds v13).

Gecontroleerd (headless Chromium) op 1536, 1180, 820 en 390 px: drie tabs, miniaturen, klikken op foto's, teksten, publiceren en concept (Boekingswidget blijft de gepubliceerde versie tonen), Voorbeeld openen, los scrollen; alle eerdere widgetcontroles en 31 schermen op vijf maten zonder bevindingen.

Niet gedaan: de foto slepen of bijsnijden ín het voorbeeld (de knop opent de regelaars links); publiceren naar een echte live widget bestaat in de demo niet; de gepubliceerde versie bewaart de foto's een tweede keer in de browser en kan bij veel grote foto's niet meer passen (dan geldt publiceren alleen voor de sessie, met melding); niets getest op een echte iPad.

## v33 — 1 december 2026 — Widgeteditor: bewerken in het voorbeeld

- **Foto uploaden door te klikken**: op de bovenfoto in het voorbeeld staan "Foto uploaden/vervangen" (opent direct de bestandskiezer) en "Bijsnijden" (opent de regelaars links). Een tik op de foto van een arrangement opent ook direct de bestandskiezer, zonder de keuze van de gast te wijzigen.
- **Logo uploaden door te klikken**: een tik op het logo (of de naam) in het voorbeeld opent een klein menu op die plek: Logo uploaden/vervangen, Achtergrond (kleurkiezer), Geen achtergrond, Logo verwijderen.
- **Achtergrondkleur van het logo**: nieuw. Staat het logo los, dan krijgt het een gekleurd vlak; staat het in de balk of op de rand van de foto, dan krijgt die balk of dat vlak de kleur. De tekst wordt vanzelf licht of donker. Ook in te stellen bij Huisstijl → Logo, en het geldt in de bevestigingsmail.

Gecontroleerd (headless Chromium): bestandskiezer opent vanuit het voorbeeld voor bovenfoto, arrangementfoto en logo en de afbeelding wordt geplaatst; achtergrondkleur in alle vijf logoplaatsen met en zonder balk; het voorbeeld op Boekingswidget toont geen bewerkknoppen; publiceren en eerdere controles opnieuw gedraaid; 31 schermen op vijf maten zonder bevindingen. Niet getest op een echte iPad (de bestandskiezer van iPadOS gedraagt zich anders dan die in de test).

## v34 — 1 december 2026 — De Koncurrent Panningen

Het voorbeeldrestaurant heet overal **De Koncurrent** in **Panningen** in plaats van Tatsu Haarlem 1 (`reserveringen.html` en `index.html`).

- Naam, plaats, bovenbalk ("De Koncurrent Panningen"), widgetlink (`boek.guestit.nl/de-koncurrent-panningen`), bevestigingssjabloon, menukaarten ("Lunchkaart 2026", "Dinerkaart 2026", "Drankenkaart"), kassa-artikelen zonder Japanse gerechten.
- Adres, telefoon en e-mail: Kerkstraat 3, 077 466 0466, info@dekoncurrent.nl — overgenomen van één vermelding (fietsnetwerk.nl), niet gecontroleerd op de eigen site van het restaurant. "Keuken" en "Prijs per persoon" zijn leeg gelaten.
- Inlogadressen van de demo: `marco@dekoncurrent.nl` enz. Het oude `…@tatsu.nl` blijft werken.
- Bestaande gegevens in de browser (demo-account, vestiging, bewaard widgetontwerp, gepubliceerde versie) worden eenmalig omgezet; er gaat niets verloren.
- Interne sleutels (`tatsu-haarlem-1`, `loc_tatsu_haarlem_1`) zijn bewust niet gewijzigd: ze zijn niet zichtbaar en hernoemen zou lopende sessies breken.

Let op: medewerkers, gasten, reserveringen, reserveringstypes, aanbiedingen met prijzen, reviews en berichten zijn verzonnen voorbeeldgegevens die nu onder de naam van een bestaand restaurant staan.

Gecontroleerd (headless Chromium): geen "Tatsu", "Haarlem" of Japanse gerechten meer in de tekst van alle 31 schermen en de inlogpagina; omzetting van oude browsergegevens; widgetontwerp meegenomen; schermcontrole op vijf maten zonder bevindingen. De inlogstroom zelf met het oude adres is niet doorgeklikt.

## v35 — 1 december 2026 — bevestigingsmail los van de widget

- **Logo per onderdeel**: bij Huisstijl → Logo kies je bovenaan "In de widget" of "In de bevestigingsmail"; het voorbeeld rechts wisselt mee. Grootte, achtergrondkleur, balk en centreren worden per onderdeel bewaard. De mail begint op de standaardgrootte (54 px) en neemt de grootte van de widget niet meer over.
- **Ander logo voor de mail**: optioneel; zonder eigen maillogo gebruikt de mail het logo van de widget.
- **Tekst van de mail**: kop en inleiding zijn aanpasbaar (Teksten → Tekst van de bevestigingsmail).
- Een tik op het logo in het mailvoorbeeld opent deze kaart.
- Hersteld: met een lege naam stond er "Van:" zonder afzender en "bij ." in de mail; de mail valt nu terug op de naam van het restaurant.
- Kleuren, lettertype en ronde hoeken blijven gedeeld tussen widget en mail.

Gecontroleerd (headless Chromium): logo 134 px in de widget en 40 px in de mail naast elkaar bewaard; achtergrond en centreren alleen in de mail; widget ongewijzigd; lege naam; eigen kop en inleiding; eerdere controles en 31 schermen op vijf maten zonder bevindingen. Niet getest op een echte iPad.

## v36 — 1 december 2026

- **Tekst op knoppen**: bij Huisstijl → Kleuren kies je Wit, Zwart of Automatisch. Geldt voor de knoppen in de widget (Verder, gekozen tijd, zwevende knop) en in de bevestigingsmail. Voor het eigen restaurant is de standaard nu wit (was automatisch, wat op de olijfgroene knop donkere letters gaf); de voorbeelden blijven op automatisch. Bij een te laag contrast (onder 3:1) staat er een waarschuwing.
- **Annuleren in de bevestigingsmail** is rood met witte letters (vaste kleur, niet instelbaar).

Gecontroleerd (headless Chromium): witte en zwarte letters in mail en widget, rode Annuleren-knop, waarschuwing bij een lichte knopkleur met witte letters, voorbeelden ongewijzigd; 31 schermen op vijf maten zonder bevindingen. Wit op de standaard knopkleur #7D7B57 heeft een contrast van ongeveer 4,2:1: voldoende voor de grote knoptekst, net onder de 4,5:1 voor kleine tekst.

## v37 — 1 december 2026 — telefoon

Op de telefoon (tot 560 px breed) is Book teruggebracht tot wat je onderweg nodig hebt. Tablets en computers zijn ongewijzigd.

- **Vier schermen** in de tabbalk: Vandaag (dashboard), Boekingen, Berichten, Rapportage. Gasten, Kassa, Tafels, Toewijzen, Wachtlijst en Beheer zijn op de telefoon niet bereikbaar; een knop die daarheen wijst geeft de melding "Dit onderdeel gebruik je op een tablet of computer". "Meer" is vervallen; Naar Control en Naar Teams staan in het gebruikersmenu.
- **Boekingen als lichte kalender**: bovenaan vorige dag, de datum (tik voor een andere dag), volgende dag en + voor een nieuwe reservering. Daaronder een strook met vandaag en de dertien dagen erna, elk met het aantal reserveringen. Dan het totaal van de dag en de lijst op tijd. Geen Dag/Week/Maand, geen filters, geen zoeken, geen volledig scherm; eerder gezette filters worden op de telefoon genegeerd.
- **Kruimelpad** boven elk scherm behalve Vandaag ("Vandaag › Boekingen", "Vandaag › Berichten › Eleanor Vance"); in een geopende reservering heet het sluitknopje "Boekingen".
- **Berichten**: twee regels per gesprek; een gesprek opent schermvullend met het antwoordveld, "Terug" of het kruimelpad brengt je naar de lijst.
- **Dashboard en Rapportage**: de instapstappen en de exportknoppen zijn op de telefoon verborgen; alles staat onder elkaar.
- Een reservering openen zet de cursor niet meer in een invoerveld (het toetsenbord sprong anders open). Alle knoppen zijn minstens 44 px; geen tekst kleiner dan 12 px op het dashboard; geen horizontaal scrollen.

Gecontroleerd met telefoon-emulatie in headless Chromium (iPhone 13, iPhone SE, Pixel 7, met aanraking): tabbalk, dag wisselen, volgende dagen, reservering openen en sluiten, + opent het snelle paneel, bericht beantwoorden, kruimelpad, geblokkeerde schermen, gebruikersmenu. Navigatietest aangepast aan de vier schermen en geslaagd; tablet en desktop opnieuw gecontroleerd (31 schermen, vier maten).

Niet gedaan: niet op een echte telefoon getest (geen Safari, geen schermtoetsenbord); een telefoon in liggende stand (breder dan 560 px) krijgt de tabletweergave; op een iPad mini staand (744 px) geldt ook de tabletweergave.

## v38 — 2 december 2026 — reserveringstypes per dag

- **Beheer → Reserveringstypes → type → 4. Dagen**: kies op welke weekdagen een type (dienst of arrangement) te reserveren is. Snelkeuzes Alle dagen, Doordeweeks (ma t/m vr) en Weekend (za en zo), en losse dagen ma–zo. Geen keuze = alle dagen. In de lijst staat onder het type bijvoorbeeld "Alleen za en zo".
- **Voorbeeld in de demo**: Shared Dining staat op alleen za en zo. De demoreserveringen houden zich daaraan (Shared Dining komt doordeweeks niet meer voor).
- **Overal toegepast**:
  - De engine weigert een nieuwe reservering, een datumwijziging of een typewijziging naar een dag waarop het type niet kan, met de eerstvolgende dag waarop het wel kan ("Eerstvolgende: zaterdag 12 december"). Online en aan de balie.
  - Een bestaande reservering die al op zo'n dag stond, blijft staan (alleen een waarschuwing); de editor toont hoeveel komende reserveringen het betreft.
  - Snel paneel (+): het type is op andere dagen grijs ("Shared Dining — alleen za en zo"); kies je een datum waarop het gekozen type niet kan, dan wordt het type weggehaald met een melding.
  - Volledige editor en kassa: idem; de kassa toont alleen de types van de gekozen dag.
  - Gastwidget (nieuw en oud): op die dag verschijnt het arrangement niet.

Gecontroleerd (headless Chromium): engine (nieuw op woensdag geweigerd, zaterdag toegestaan, bestaande blijft met waarschuwing), typewijziging geweigerd, snel paneel, beheer met snelkeuzes en losse dagen, widget op woensdag en zaterdag; 31 schermen op vijf maten en de telefoontest zonder bevindingen.

Niet gedaan: tijden per type (bijvoorbeeld alleen vanaf 17:00) en uitzonderingsdata (bijvoorbeeld kerstbrunch op één datum); de widget-arrangementen van de voorbeelden (NOMI, De Koncurrent-voorbeeld) hebben geen dagen.

## v39 — 2 december 2026 — logboek en tafels op de telefoon

- **Rapportage → Logboek** (schakelaar Overzicht / Logboek): alle vastgelegde activiteiten op reserveringen en de wachtlijst in één lijst, nieuwste eerst, per dag gegroepeerd. Per regel: tijd, wat er gebeurde (oud → nieuw), welke reservering, en door wie (medewerker, gast via website/bevestigingsmail, of systeem). Filters: periode (Vandaag, Gisteren, 7 of 30 dagen), soort (Nieuw, Tafels, Tijd en gasten, Status en annuleringen, Overig), wie, en zoeken op naam, tafel of medewerker. Tik op een regel opent de reservering. "Exporteren (csv)" downloadt de gefilterde regels (niet op de telefoon). Werkt ook op de telefoon.
- De regels komen uit de bestaande historie per reservering (die al elke wijziging vastlegde); ze zijn niet te bewerken. Nieuwe wijzigingen verschijnen direct.
- **Demohistorie**: elke voorbeeldreservering heeft nu een geloofwaardig boekmoment (dag, tijd, en wie: gast via de website of een medewerker bij telefoon/walk-in), annuleringen en no-shows een regel met wie en wanneer, en een paar reserveringen van vandaag en gisteren een tafel-, tijd- of groepswijziging die klopt met hoe ze nu staan. Dit zijn verzonnen voorbeeldgegevens.
- **Telefoon → Boekingen**: schakelaar Kalender / Tafels. Tafels toont per zone elke tafel met haar reserveringen van de gekozen dag; vandaag ook de stand van nu (Bezet · naam, Om 19:00, Vrij). Tik op een reservering opent haar; bij een lege tafel staat "+ Reservering" (met die tafel al gekozen).

Niet in het logboek: wijzigingen in Beheer (instellingen, tafels, zones, types) — alleen wat er met reserveringen en de wachtlijst gebeurt.

## v40 — 2 december 2026 — tijden per dag per type

- **Beheer → Reserveringstypes → type → 4. Dagen en tijden**: per weekdag aan/uit, en de eerste en laatste reservering (aankomsttijd, kwartier). Leeg = volgt de openingstijden van die dag. Snelkoppelingen "Tijden van maandag voor di t/m vr" en "Tijden van zaterdag ook op zondag". In de lijst staat de samenvatting, bijvoorbeeld "ma t/m vr tot 19:30 · za en zo tot 20:00".
- **Demo**: Shared Dining is nu elke dag te reserveren, doordeweeks tot 19:30 en in het weekend tot 20:00 (vervangt het voorbeeld "alleen weekend" uit v38; ma t/m vr uitzetten brengt dat terug).
- **Overal toegepast**: de engine weigert een tijd buiten het venster met een knop naar de dichtstbijzijnde tijd die wel kan ("19:30 kan wel"); bestaande reserveringen blijven staan met een waarschuwing. Snel paneel: tijden buiten het venster zijn grijs; kies je een type terwijl de tijd te laat is, dan schuift de tijd naar de laatste tijd die kan (met melding); idem bij een andere datum. Editor, kassa en beide gastwidgets tonen alleen tijden die passen.

Gecontroleerd (headless Chromium): woensdag 19:30 wel / 19:45 niet, zaterdag 19:45 wel / 20:15 niet; snel paneel; widgettijden op woensdag tot 19:30 en zaterdag tot 20:00; beheer (kopiëren, ongeldige combinatie geweigerd, dag uit); logboek (filters, csv, klik, live wijziging, geen regels in de toekomst); telefoon (tafels, logboek); 31 schermen op vijf maten en de navigatietest zonder bevindingen.

Niet gedaan: tijden per dag voor de dienst zelf (Lunch/Diner) staan nog bij Openingstijden; een venster dat over middernacht loopt wordt niet ondersteund.

## v41 — 2 december 2026 — iPad met de computerweergave

- Op een iPad (ook als Safari zich als Mac voordoet) en op Android-tablets wordt Book opgebouwd op 1320 px breed en door de browser passend geschaald. Daardoor is de indeling precies die van een laptop: brede navigatie met labels, planning met dezelfde balk en zones, beheer met de tweede kolom, enzovoort. Inzoomen met twee vingers blijft mogelijk.
- In het gebruikersmenu (rechtsboven) staat op een tablet "Aangepaste tabletweergave" om terug te gaan naar de eerdere, grotere indeling voor tablets; daarna "Computerweergave" om weer terug te schakelen. De keuze wordt per tablet onthouden.
- Telefoons en computers zijn ongewijzigd.

Let op: alles is op een iPad kleiner dan voorheen (iPad Air liggend ongeveer 90%, staand ongeveer 62%). Knoppen van 44 px worden liggend ongeveer 40 px; staand ongeveer 27 px, wat klein is om op te tikken.

Gecontroleerd met tablet-emulatie in headless Chromium (iPad liggend en staand, iPad met Mac-browserkenmerk, iPhone en laptop ter controle) en de schakelaar in het menu; 31 schermen op vijf maten en de navigatietest zonder bevindingen. Niet getest op een echte iPad in Safari.

## v42 — 2 december 2026

- Het boekingsdomein in de demo is `book.guestit.nl` (was `boek.guestit.nl`): de widgetlink, de insluitcode en de Google-koppeling tonen nu `book.guestit.nl/de-koncurrent-panningen`.

Nog te doen in de documentatie: besluit DR-05 en FEAT-009 noemen `reserve.guestit.com`; die moeten naar `book.guestit.nl`.

## v43 — 3 december 2026 — eindcontrole voor de handover: alle schermformaten, talen, één opgeschoonde versie
Scripts: patch_v43.py (schermen) en patch_v43b.py (talen, versielabel), bovenop v42.

**Schermformaten**
- Telefoon: de weergave Boekingen → Tafels scrolde niet; hersteld.
- Telefoon liggend: de app vraagt de telefoon rechtop te houden (liggend gaf de tabletindeling met onbereikbare knoppen).
- Aanraakschermen (telefoon, en tablet in de aangepaste tabletweergave): alle bediening minstens 44 px — knoppen in de bovenbalk, schakelaars, pijltjes Omhoog/Omlaag, inklapknoppen, −/+, kleurvakjes, dagknoppen, opmaakknoppen in E-mails; de rijen van de tijdmatrix zijn daar 50 px hoog. De computerweergave op de iPad blijft gelijk aan de laptop.
- Boekbaarheid: het label "Aangepast" wordt afgekapt met … in plaats van afgesneden.

**Talen**
- Medewerkers-app in het Nederlands en Engels: keuze in het gebruikersmenu rechtsboven; dezelfde instelling als de inlogpagina (gr_lang).
- Widget en bevestigingsmail voor de gast in het Nederlands, Engels en Duits: de gast kiest NL · EN · DE onderaan de widget.
- Werking in dit prototype: een vertaallaag vervangt de zichtbare tekst na het opbouwen van het scherm (i18n/en.json, i18n/de.json). Niet vertaald: demo-inhoud (namen, reviews, berichten, kaartnamen), teksten die het restaurant zelf typt, de meeste meldingen na een actie, csv-export. Duits geldt alleen voor de gastwidget en de mail.

**Opschonen**
- Versielabel in het gebruikersmenu: "Guestit Book v43 · 3 december 2026".
- Eén pakket met alleen de laatste versie, Engelstalige handoverdocumentatie, vertaaltabellen, tests en actuele schermafbeeldingen. De patchscripts en oude schermafbeeldingen staan apart in het archief.

## v44 — 3 december 2026 — vier talen
Zelfde scripts als v43 (patch_v43.py, patch_v43b.py), met een uitgebreide vertaallaag.
- Medewerkers-app in het Nederlands, Engels, Duits en Frans: keuze in het gebruikersmenu rechtsboven.
- Widget en bevestigingsmail: de gast kiest NL · EN · DE · FR onderaan de widget.
- Dagen en maanden worden in alle vier talen omgezet.
- Inlogpagina (index.html): alleen Nederlands en Engels; bij Duits of Frans toont ze Engels.
- De Duitse en Franse teksten zijn in één keer machinaal geschreven en niet door een moedertaalspreker nagekeken.
- Besluiten van 3 december vastgelegd in de handoverdocumentatie: Berichten blijft op de telefoon; de gast kiest zelf de taal; Google begint met niveau 1 (reserveringslink), daarna de aanvraag bij Google.

## v45 — 3 december 2026 — tabbalk op een echte iPhone
Script: patch_v45.py, bovenop v44.
- Gemeld vanaf een iPhone (Chrome): de tabbalk onderin met Vandaag, Boekingen, Berichten en Rapportage was niet te zien. Oorzaak: de app was 100vh hoog; op een telefoon is dat hoger dan het zichtbare venster, waardoor de tabbalk achter de werkbalk van de browser viel. De headless controles zagen dit niet, omdat een headless browser geen werkbalken heeft.
- De hoogte van de app en van het zijpaneel volgt nu het zichtbare venster (100dvh; terugval via visualViewport in --gb-vh). Op de telefoon scrolt de pagina zelf niet meer, alleen de inhoud tussen bovenbalk en tabbalk.

## v46 — 3 december 2026 — navigatie bovenaan op de telefoon
Script: patch_v46.py, bovenop v45.
- Schermafbeeldingen van een echte iPhone (Chrome en Safari) lieten zien dat de tabbalk onderin daar nog steeds wegviel: beide browsers leggen hun eigen onderbalk over de pagina heen. v45 (hoogte volgt het zichtbare venster) loste dat niet op.
- In Safari en Chrome op de iPhone staat de navigatie (Vandaag, Boekingen, Berichten, Rapportage) nu boven, direct onder de bovenbalk, waar geen browserbalk overheen kan vallen. Als app op het beginscherm (zonder browserbalk) werkte de tabbalk onderin al goed; daar en op Android blijft hij onderin.
- In de iPhone-browser blijft onderin 96 px vrij, zodat de laatste regels van een lijst en de knoppen onderaan het zijpaneel boven de browserbalk blijven. Die 96 px is afgeleid uit de twee schermafbeeldingen en niet op andere toestellen gemeten.

## v47 — 3 december 2026 — Vandaag: Reservering naast de datum
Script: patch_v47.py, bovenop v46.
- Op het scherm Vandaag staat de knop Reservering altijd rechts van de datumkiezer en nooit eronder, op elke breedte en in alle vier talen. Op de telefoon toont de knop alleen de plus, zoals bij Boekingen; de datum wordt bij ruimtegebrek afgekapt met ….

## v48 — 3 december 2026 — telefoon: meer ruimte voor kalender en tafels
Script: patch_v48.py, bovenop v47.
- Boekingen op de telefoon: bij omlaag scrollen schuift alles boven de lijst mee uit beeld (kruimelpad, datum, dagen, Kalender/Tafels, telling), tot aan de navigatieknoppen. Omhoog scrollen brengt het terug. Voorheen scrolde alleen de lijst en bleef de kop staan.
- Chrome op de iPhone: de vrije strook van 96 px onderin (v46) is daar weggehaald; een schermafbeelding van v47 liet zien dat Chrome zijn onderbalk al niet tot het venster rekent, waardoor er een lege strook stond. In Safari blijft de strook voorlopig staan; dat is nog niet op het toestel bevestigd.
