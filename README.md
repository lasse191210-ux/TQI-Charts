# TQI Charts

Krypto-Charts im Browser, aufgebaut wie DM Charts / TradingView – mit den eigenen Indikatoren aus dem ATAS-Nachbau (KeyLevelsAll) und den TradingView-Indikatoren von WEB3 Vince.

**Live:** https://lasse191210-ux.github.io/TQI-Charts/

## Funktionen

- **Charts:** TradingView Lightweight Charts™ 5.3 (lokal eingebunden), Kerzen, hohle Kerzen, Balken, Linie, Fläche, Heikin Ashi, eigener TPO-Chart, Zeiteinheiten 1m bis 1M, Historie lädt beim Zurückscrollen nach, Log-/Prozent-Skala, Zeitzone lokal oder UTC, Countdown bis Kerzenschluss am Preis, Vollbild-Chart
- **Börsen:** Binance Perp + Spot, Bybit Perp + Spot, OKX Perp, Coinbase Spot, Bitstamp Spot (BTCUSD wie TradingView) – öffentliche Schnittstellen, live über WebSocket
- **Daten von:** Rolling VWAP und VWAP können mit den Daten einer anderen Börse rechnen als der Chart (Standard RVWAP: Bitstamp BTCUSD wie TradingView)
- **Session:** 00:00 UTC (wie TradingView), CME (17:00–16:00 Chicago) oder eigene Zeiten (z. B. 02:00–22:00 Berlin wie ATAS) für TPO, Key Levels und Naked Levels; Value Area mit 2 oder 1 Zeile pro Schritt
- **Meine Indikatoren (TQI)**
  - TPO (Market Profile) direkt im Kerzenchart als schwarze Buchstaben (oder Blöcke/Farbverlauf), POC, VAH/VAL, Initial Balance, Single Prints (Knopf „TPO“)
  - Key Levels: nPOC, Tails, Single Prints, VAH/VAL/POC von Vortag (TPO), Vorwoche, Vorquartal, Vorjahr, 52-Wochen-Tief/-Hoch
  - Volume Profile je Tag/Woche/Monat oder sichtbarer Bereich (Volumen, Kauf/Verkauf, Delta) und Fixed-Range-Werkzeug
  - VWAP mit VAH/VAL (±1σ) und Bändern 2–4, Tag/Woche/Monat/Quartal/Jahr, jedes Band eigene Farbe, Namen an/aus; über jedem Tag die Box des Vortags (VAL bis VAH, gepunktet VAH / VWAP / VAL) wie „Time-Based Daily Bands“ in TradingView
  - Zeitbasierte VWAPs Woche/Monat/Quartal/Jahr (ab 1.9.4 wie WEB3 Vince, eine Farbe): Developing VWAP ab Beginn jeder Periode über die ganze Historie mit ±1σ (VAH/VAL) als Zone, über jeder Periode der Kasten der Periode davor (gestrichelt VAH / VWAP / VAL, „pW VAH“ …); nur laufende und vorherige Periode, keine Liste aller Quartale; ab 1.9.5 zusätzlich 2. und 3. Band (±2σ / ±3σ) zum Einschalten, auch im Kasten der Vorperiode
  - Previous VWAPs pW / pM / pQ / pY (ab 1.9.4): nur die Vorperioden (Previous Week, Month, Quarter, Year) – VAH, VWAP, VAL als Kasten über der laufenden Periode bis zum rechten Rand; zum Einschalten in der Legende; ab 1.9.5 mit 2. und 3. Band zum Einschalten
  - Rolling VWAP 365/90/30/7/14/1 Tage wie der RVWAP von WEB3 Vince (ab 1.9.3): OHLC4, 365 Tage auf 1D, 90 und 30 Tage auf 1h, 7 Tage auf 15m, 3 Tage auf 5m (oder automatisch mit max. Kerzen pro Fenster); BTC, ETH und SOL mit dem Volumen von Binance + Coinbase + Bybit (Spot) zusammen, andere Coins aus dem Chart; Bänder 1, 2 und 3 (±1σ / ±2σ / ±3σ) einzeln zum Einschalten (ab 1.9.5), 0,05σ-Band, Z-Score-Tabelle
  - High Volume Bars wie „High Volume Bars w3v“ in TradingView (Z-Score ≥ 2,5 über 144 Kerzen der Chart-Zeiteinheit): Kerzenkörper blau (steigend) / rosa (fallend), POC türkis gepunktet und Value Area grau aus 1-Minuten-Kerzen, Level laufen nach rechts bis zur ersten Berührung (nachdem der Preis sie verlassen hat), unberührte verschwinden nach 200 Kerzen; Start-Datum, Delta, Alarm
  - Volumen-Kerzen färben (Z-Score 3 / 5 über 200 Kerzen) wie TradingView: nur der Kerzenkörper
  - VWAP-Level Woche/Monat/Quartal/Jahr (laufend und vorherig)
  - Value Areas pd/3d/7d/pw/2w/pm, Composites 28/56 Tage, Composite mit Datum, Vortage einzeln
  - Naked POC, Naked UFA, Single Prints, Tails (30-Min-TPO); Single Prints und Selling/Buying Tails laufen nur bis zur ersten Berührung nach Session-Ende und enden dort (einstellbar: ausblenden oder weiterlaufen), keine doppelten Zonen aus Key Levels und Naked Levels
  - SFP, institutionelle Level (52w, pw/pm/pd H/L, do/wo/mo/qo/yo, 200/50-Tage-Durchschnitt), Volumen-Kerzen
  - RTH Initial Balance: erste Stunde der US-Hauptsitzung (09:30–10:30 New York, einstellbar), IB-Hoch/-Tief, Mitte, Erweiterungen 0,5×–3×, Box mit Spanne, letzte X Tage (Mo–Fr)
  - Session-Boxen Asia / London / New York mit Hoch und Tief, die nach der Session bis zur ersten Berührung weiterlaufen (Zeiten und Zeitzonen einstellbar)
  - Termine: CPI, FOMC, NFP, PPI als senkrechte Linien (US-Zeit automatisch umgerechnet), nächster Termin mit Countdown in der Legende
- **Options-Level (Deribit, BTC/ETH):** Call Resistance, Put Support, HVL (Gamma-Flip), Max Pain, erwartete Spanne 1T/1W, Call/Put Wall, GEX 1–10, 0DTE, Major Wall – gleiche Rechnung wie im TQI Terminal
- **Orderflow:** Big Trades wie ATAS (Cumulative Trades: Marktorders mit gleicher Zeit + Seite = eine Order; Auto-Filter Stark/Mittel/Schwach = 0,6/0,4/0,25 × Durchschnittsvolumen pro Minute der letzten 24 Std., bei BTC ≈ 1 / 3–4 / 10 Orders pro Stunde; oder feste Mindestgröße in Coins, Max. Volumen, Preis-Lage am Hoch/Tief/Körper/Docht; graue Kreise, Größe nach Volumen; live und rückwirkend per REST nachgeladen, 48 Std. im Browser gespeichert), Volumen nach Delta, CVD, Open Interest, Funding, Liquidationen, Trades-Tape, Orderbuch (DOM), Watchlist
- **Footprint wie ATAS (Bid × Ask):** Verkauf × Kauf der aggressiven Orders je Preisstufe aus den Börsen-Trades (live und geladene Historie), Imbalances diagonal (ab 250 %, Mindestvolumen), gestapelte Imbalances, POC je Kerze, Delta und Volumen unter der Kerze; Anzeige Bid × Ask, Delta oder Volumen, Preisstufe automatisch nach Zoom
- **Absorption:** starkes Delta in eine Richtung, Preis kommt kaum weiter (1–3 Kerzen), optional mit Delta-Flip als Bestätigung, Zone bis zur ersten Berührung
- **Standard:** EMA/SMA, Bollinger, RSI, MACD, ATR, Symbol vergleichen (anderer Coin als Linie, prozentual ab dem ersten sichtbaren Bar)
- **Rechtsklick wie TradingView/ATAS:** auf eine Zeichnung → Einstellungen wie TradingView (außen: Rand/Linie mit Farbe, Deckkraft, Breite, Linienart; innen: Hintergrund mit Farbe und Deckkraft; Text mit Hintergrund und Rahmen; Beschriftung, Verlängern, exakte Preise; Vorlage: als Standard für neue Zeichnungen speichern, eigene Vorlagen, Werkseinstellung), Klonen, Sperren, Löschen; Doppelklick öffnet die Einstellungen direkt. In den Chart → Chart-Einstellungen, Einstellungen, Indikatoren, Vorlagen, horizontale Linie/Alarm am Preis, Trader-Entry/Stop/Ziel, Ansicht zurücksetzen. Auf eine Legenden-Zeile → Indikator-Einstellungen. Handy: Zeichnung antippen → Zahnrad
- **Zeichnen:** Werkzeug-Gruppen wie TradingView (Pfeil rechts am Knopf). Trendlinie, Strahl, paralleler Kanal, Pfeil, horizontale Linie/Strahl, vertikale Linie, Rechteck, Fibonacci, Datums- und Preisbereich, Preisbereich, Datumsbereich (mit Volumen), Anchored VWAP (mit ±1/2/3σ-Bändern, Quelle HLC3/OHLC4/Close), Fixed Range Volume Profile, Fixed Range TPO (Zeitraum, optional Preisbereich), Text, Notiz (Sprechblase), Long-/Short-Position, Alarm, Magnet, sperren, ausblenden; Sichtbarkeit je Zeiteinheit; Tastenkürzel wie TradingView (Alt+T, Alt+H, Alt+J, Alt+V, Alt+F, Alt+Umschalt+R, Alt+A Alarm)
- **Übersicht:** Rückgängig / Wiederholen (Strg+Z / Strg+Y), Ebenen (Gruppen mit einem Tipp ein/aus), Objektbaum (alle Indikatoren und Zeichnungen: ein/aus, sperren, Einstellungen, löschen), Fokus nur Kerzen (Alt+K), Level nur in Kursnähe, Beschriftungen auf gleicher Höhe zusammengefasst
- **Bar Replay:** Startpunkt im Chart anklicken oder Datum wählen, Kerze für Kerze (Umschalt+→) oder abspielen (0,5–10 Kerzen/s); alle Indikatoren und höheren Zeiteinheiten sehen nur die Daten bis zum Replay-Zeitpunkt
- **Mehrere Charts:** 2 nebeneinander, 2 übereinander, 1 + 2 oder 4 Charts, jede Zelle mit eigener Zeiteinheit, eigenen Indikatoren und eigenen Zeichnungen, Fadenkreuz gekoppelt, Symbol und Zeichnungen koppeln auf Wunsch (Häkchen oben im Layout). Ab 1.9.5 ist „Symbol koppeln“ aus: jede Zelle behält ihr eigenes Symbol (z. B. HYPE, SEI, BTC, ENA gleichzeitig)
- **Neues Fenster:** Layout-Menü → „Neues Fenster“ öffnet TQI Charts in einem weiteren Fenster (Fenster 2, 3 …) mit eigenen Einstellungen und Zeichnungen; ein geschlossenes Fenster kommt beim nächsten Mal mit seinem Stand wieder
- **Watchlist:** zusätzlich Coins, die wenig mit BTC laufen (Korrelation der Tagesrenditen über 90 Tage, Stand 18.12.2026): ZEC 0,22 · PAXG 0,26 (Gold) · TRX 0,37 · NEAR 0,41 · ENA 0,45 · HYPE 0,46 · ALGO −0,16 (1 Jahr 0,34)
- **Sternliste (ab 1.9.2):** Stern vor jedem Symbol in Watchlist und Symbolsuche wie in TradingView. Symbole mit Stern stehen oben in der Watchlist unter „Sternliste“, darunter der Rest der Watchlist, und in der Symbolsuche ganz oben. Beim ersten Start haben die Coins mit wenig BTC-Korrelation (ZEC, HYPE, NEAR, ENA, TRX, PAXG, ALGO) einen Stern. Gilt für alle Fenster und Zellen und wird mit „Sync PC ↔ Handy“ übertragen. Ab 1.9.5 gibt es den Stern nur einmal pro Coin – auf dem Bybit-Perpetual – und die Sternliste öffnet immer Bybit Perp (NQ und andere ATAS-Symbole bleiben auf ATAS)
- **VWAPs wie WEB3 Vince (ab 1.9.3/1.9.4):** „Zeitbasierte VWAPs W / M / Q / Y“ in einer Farbe (wie „Trading mit VWAPs #4“) und „Previous VWAPs pW / pM / pQ / pY“ (ausgeblendet dabei) – kommen beim ersten Start überall dazu, wo schon ein VWAP oder Rolling VWAP im Chart ist; bei „VWAP-Level W / M / Q / Y“ ist die Liste aller Quartale aus (Jahre bleiben). Der Rolling VWAP rechnet wie der Indikator von WEB3 Vince; wer vorher „Daten von: Bitstamp“ (alter Standard) hatte, bekommt die Zusammenrechnung Binance + Coinbase + Bybit – Bitstamp bleibt unter „Daten von“ wählbar
- **Alarme:** Alarm-Linie ziehen (kreuzt / steigt über / fällt unter), Ton, Vibration, System-Benachrichtigung – solange die Seite offen ist. Ab 1.9.5 werden die Alarme **aller Symbole** geprüft, auch wenn gerade ein anderes Symbol offen ist (ein Fenster bzw. eine Zelle übernimmt das, live über Bybit Perp, NQ über ATAS). **Wecker:** klingelt, bis man auf „Stopp“ drückt (höchstens 5 Minuten), im Alarm-Fenster ein- und ausschaltbar, „Ton testen“. **Handy:** Nachricht über die App ntfy (eigenes Thema, Knopf „neu“), Discord oder Telegram
- **Level-Alarme:** Kurs berührt pdVAH/pdVAL/pdPOC, nPOC, IBH/IBL, VWAP-Bänder, Session-Hoch/-Tief oder läuft in eine Zone (Tails, Single Prints, Absorption); neue Absorption, Big Trades, High Volume Bars; Termine X Minuten vorher. Aufs Handy über eigenen Discord-Webhook oder Telegram-Bot (trägt man selbst ein, bleibt nur im Browser)
- **TPO-Ansicht (wie MMT):** Profil antippen → mit Nachbar zusammenfügen, an einer Stelle teilen, trennen
- **Einstellungen wie TradingView:** Reiter Eingaben / Stil / Sichtbarkeit, Farbwähler mit Palette und Deckkraft, Linienbreite, eigene Standardwerte speichern. Ab 1.9.5 gilt eine geänderte Einstellung (z. B. Previous VWAP in Schwarz) in jedem Chart: bei allen Symbolen, Vorlagen, Fenstern und Zellen des Layouts
- **Vorlagen:** Standard (meine Key Levels: TPO, Key Levels, VWAP-Bänder, RVWAP 365/90/7 wie WEB3 Vince, VWAPs W/M/Q/Y mit Box der Vorperiode, High Volume Bars, Naked POC/UFA/Tails, Institutionelle Level, SFP, Volumen-Kerzen, Big Trades), Nur Key Levels, TPO-Ansicht (wie MMT), Orderflow, Nur Kerzen, Übersichtlich (hell) und Übersichtlich (dunkel) mit Design ohne Gitter. Einstellungen bleiben beim Wechseln erhalten, eigene Vorlagen speicherbar, in eine andere Vorlage kopieren, als Code oder Link teilen (z. B. vom PC aufs Handy) und importieren
- **Eigene Indikatoren je Symbol (ab 1.9, Standard an):** jedes Symbol merkt sich seine Vorlage und Indikatoren mit Einstellungen – z. B. NQ nur das Wichtigste, HYPE oder BTC eigene. Ein neuer Coin startet mit dem aktuellen Coin-Satz, der Wechsel zwischen NQ (ATAS) und Coins holt den jeweils zuletzt benutzten Satz. Abschaltbar im Vorlagen-Menü (ganz oben), gilt je Fenster bzw. Zelle
- **Composites & VWAP-Level (ab 1.9.1):** Value Areas & Composites mit Wochen-Composites 1–10 Wochen, laufendem Monat, Vormonat, allen Quartalen (inkl. laufendem) und Jahren ab 2024 – Startjahr einstellbar, unvollständige Zeiträume werden weggelassen. VWAP-Level nur noch große Zeiträume: Monat, Vormonat, Quartal, Vorquartal, Jahr, Vorjahr und alle abgeschlossenen Quartale und Jahre ab 2024 (VWAP ±1σ als VAH/VAL)
- **Lokales Terminal mit NQ (ATAS):** die Coins mit wenig BTC-Korrelation (ZEC, HYPE, NEAR, ENA, TRX, PAXG, ALGO) stehen auch hier in der Watchlist; NQ öffnet über ATAS, Coins über Binance Perp – direkt aus derselben Liste; Options-Level für NQ/ES auch ohne ATAS-Optionen aus den CBOE-Ketten (NDX + QQQ bzw. SPX + SPY, 15 Min. verzögert, Quelle im Options-Indikator wählbar), Volume Profile RTH (09:30–16:00 New York) und Overnight, Vorlage „NQ-Template (wie Aleks Rosme)“ als Standard, Heatmap mit einstellbarem Grundton kleiner Orders
- **Chart-Einstellungen wie ATAS:** Kerzenkörper, Rand und Docht (steigend/fallend), Hintergrund, Gitter, Fadenkreuz, Schrift, Preislinie – Vorlagen Grün/Rot, ATAS, Schwarz/Weiß, Hohl
- **Journal:** abgeschlossene Trades aus dem Bybit-Konto (nur lesen) mit PnL netto, Gebühren, R (aus dem Trader-Plan oder eigenem Risiko), Setup und Notiz, Gewinnrate, Profit-Faktor, CSV-Export; Ein- und Ausstiege als Pfeile im Chart
- **Sync PC ↔ Handy:** Einstellungen, Indikatoren, Vorlagen, Zeichnungen und Journal-Notizen über ein privates GitHub Gist (eigener Token nur mit „gist“); Bybit-Schlüssel und Push-Zugänge werden nie synchronisiert
- **TQI Trader (Bybit USDT-Perps, Demo oder Live):** Panel zum Öffnen und Schließen wie das ATAS-Trading-Panel (PC rechts, Handy von unten). Entry/Stop/Ziel per Strg/Umschalt/Alt-Klick oder „antippen“, Linien im Chart ziehen, Menge aus Risiko inkl. Gebühren, Hebel automatisch, Limit (Post-Only), Stop (Ausbruch) oder Market, SL/TP direkt an der Order, Position mit SL/TP/Liquidation, Break-even, Schließen, Orders löschen. Jede Aktion wird vorher bestätigt, nichts handelt automatisch. API-Schlüssel trägt man selbst ein (nur „Verträge – Orders und Positionen“, keine Auszahlung), sie bleiben nur im eigenen Browser
- Dunkel und hell, Handy-Ansicht wie die TradingView-App, Screenshot, als App installierbar (PC: Knopf „App installieren“ oben bzw. Chrome/Edge-Adressleiste; iPhone: Teilen → Zum Home-Bildschirm)

Einstellungen, Indikatoren, Zeichnungen und Watchlist werden nur im eigenen Browser gespeichert (localStorage).

## Bedienung

- Symbol: oben links klicken oder einfach lostippen (z. B. `ETH`)
- Zeiteinheit: Zahl tippen (`15` = 15 Minuten, `4h`, `1D`) und Enter
- Indikatoren: `ƒx Indikatoren` oder Taste `/`; Doppelklick auf eine Legenden-Zeile öffnet die Einstellungen
- Zeichnung löschen: auswählen, dann `Entf`

## Entwicklung

Reines HTML/CSS/JavaScript (ES-Module), kein Build-Schritt. Lokal starten:

```
python3 -m http.server 8000
```

Tests: `node --test test/calc.test.mjs` (Rechnungen), `python3 test/e2e.py`, `python3 test/functional.py`, `python3 test/v11.py` bis `python3 test/v16.py` und `python3 test/v16b.py` (Browser mit simulierten Börsendaten, simuliertem Bybit-Konto, simuliertem Discord/Telegram und GitHub, braucht Playwright).

## Lizenzen

TradingView Lightweight Charts™ – Copyright (c) TradingView, Inc., Apache License 2.0 (`js/vendor/`). Das TradingView-Logo im Chart ist der vorgeschriebene Hinweis.
