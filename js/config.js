// Grundeinstellungen, Coins, Vorlagen und Farbthemen.
import { ATAS_INFO } from './exchanges.js';
export const APP = { name: 'TQI Charts', version: '1.9.21', key: 'tqi-charts:v1' };
/** Liquide Coins, die wenig mit BTC laufen (Binance-Perps, Korrelation der Tagesrenditen mit BTC über 90 Tage, Stand 18.12.2026):
 *  ZEC 0,22 · PAXG 0,26 (Gold) · TRX 0,37 · NEAR 0,41 · ENA 0,45 · HYPE 0,46 · ALGO −0,16 (1 Jahr 0,34) – zum Vergleich ETH 0,88, SOL 0,84.
 *  Werden je Stufe einmal in die Watchlist übernommen (später gelöschte Coins kommen nicht wieder). */
export const LOW_CORR = ['ZEC', 'HYPE', 'NEAR', 'ENA', 'TRX', 'PAXG', 'ALGO'];
export const LOW_CORR_STEPS = [[1, ['ZEC', 'HYPE', 'NEAR', 'ENA', 'TRX', 'PAXG']], [2, ['ALGO']]];

export const COINS = [
  ['BTC', 'Bitcoin'], ['ETH', 'Ethereum'], ['SOL', 'Solana'], ['XRP', 'XRP'], ['BNB', 'BNB'], ['DOGE', 'Dogecoin'],
  ['HYPE', 'Hyperliquid'], ['SUI', 'Sui'], ['LINK', 'Chainlink'], ['AVAX', 'Avalanche'], ['ADA', 'Cardano'], ['TRX', 'TRON'],
  ['TON', 'Toncoin'], ['LTC', 'Litecoin'], ['BCH', 'Bitcoin Cash'], ['DOT', 'Polkadot'], ['NEAR', 'NEAR'], ['APT', 'Aptos'],
  ['ARB', 'Arbitrum'], ['OP', 'Optimism'], ['PEPE', 'Pepe'], ['WIF', 'dogwifhat'], ['ENA', 'Ethena'], ['AAVE', 'Aave'],
  ['UNI', 'Uniswap'], ['INJ', 'Injective'], ['TIA', 'Celestia'], ['SEI', 'Sei'], ['FET', 'Fetch.ai'], ['ETC', 'Ethereum Classic'],
  ['FIL', 'Filecoin'], ['ATOM', 'Cosmos'], ['XLM', 'Stellar'], ['HBAR', 'Hedera'], ['ONDO', 'Ondo'], ['TAO', 'Bittensor'],
  ['ZEC', 'Zcash'], ['PAXG', 'PAX Gold'], ['ALGO', 'Algorand'], ['GRAM', 'Gram (früher Toncoin)'],
];
if (ATAS_INFO) {
  const fut = { NQ: 'E-mini Nasdaq-100', MNQ: 'Micro E-mini Nasdaq-100', ES: 'E-mini S&P 500', MES: 'Micro E-mini S&P 500', YM: 'E-mini Dow', RTY: 'E-mini Russell 2000', CL: 'Crude Oil', GC: 'Gold' };
  COINS.unshift([ATAS_INFO.symbol, (fut[ATAS_INFO.symbol] || ATAS_INFO.symbol) + ' · CME (ATAS)']);
}
export const COIN_NAME = Object.fromEntries(COINS);

/**
 * Vorlagen mit eigenen Einzeichnungen (ab 1.9.14): was dort gezeichnet wird (Linien, Alarme …), bleibt in dieser Vorlage,
 * und die Einzeichnungen des normalen Charts erscheinen dort nicht. Die Zahl ist die Nummer des Speichers je Coin
 * („tqi-charts:draw:s25:BTC“). Sie liegt über den Speichern der Zellen und Fenster (1 … 24): so finden auch ältere
 * Versionen auf anderen Geräten die Alarme darin.
 */
export const TPL_DRAW = { mtf: 25, tpo: 26 };
/** Vorlagen, die im Menü „Vorlagen“ stehen (ab 1.9.14); alle anderen liegen unter „Weitere Vorlagen …“. Ab 1.9.19 auch „lvl“, ab 1.9.21 die Ansicht „mtf1“. */
export const TPL_MAIN = ['bild', 'mtf', 'mtf1', 'tpo', 'ex', 'lvl'];
/**
 * Ansichten im Menü „Vorlagen“, die keine eigene Vorlage sind (ab 1.9.21). „mtf1“ = „1 Chart groß“: dieselben vier Charts
 * wie die Vorlage „4 Charts“ (gleiche Indikatoren, gleiche Einzeichnungen, je Chart eigener Zoom), aber immer nur einer in
 * voller Größe – oben vier Knöpfe zum Umschalten. of = die Ansicht, zu der sie gehört; tabs = Beschriftung der vier Knöpfe
 * in der Menü-Zeile (öffnen gleich den passenden Chart).
 */
export const TPL_VIEWS = {
  mtf1: {
    of: 'mtf', theme: 'light', tabs: ['30 Min.', '1 Std.', '4 Std.', '1 Tag'],
    name: '1 Chart groß (30m · 1h · 4h · 1D)',
    // (kurz gehalten: das Menü soll auch am MacBook mit 800 px Höhe ohne Scrollen bis „Workspace“ reichen)
    desc: 'Ein großer Chart statt vier – oben umschalten. Helles Design.',
  },
};
/**
 * Ansicht „Ausführung“ (ab 1.9.15): zwei Zellen mit eigenem Speicher – 27 = Delta-Kerzen 30 Min. (Vorlage „ex“),
 * 28 = Heatmap mit Orderbuch-Spalte und Tape (Vorlage „exheat“). Die Nummern liegen über allen bisherigen Speichern
 * (Zellen 1 … 9, Fenster 10 … 20, „4 Charts“ 21 … 24, eigene Einzeichnungen 25 / 26).
 */
export const EX_SLOTS = { fp: 27, heat: 28 };
/**
 * Workspace (ab 1.9.18): jedes Fenster hat einen eigenen Speicher aus diesem Bereich – über allen bisherigen Nummern.
 */
export const WS_SLOT0 = 40, WS_SLOT1 = 199;
/** Welche Zelle der Ansicht „Ausführung“ ist dieser Speicher? 'fp', 'heat' oder null. */
export const exCell = (slot) => (slot === EX_SLOTS.fp ? 'fp' : slot === EX_SLOTS.heat ? 'heat' : null);

/** Vorlagen: welche Indikatoren mit welchen Abweichungen von den Standardwerten. */
/** Hellgrau der Vorlage „Footprint weiß“: hell, aber dunkel genug, dass weiße Zahlen darauf lesbar bleiben. */
const FP_GREY = '#a3a6af';

export const TEMPLATES = {
  nqt: {
    name: 'NQ-Template (wie Aleks Rosme)', theme: 'dark', look: { candles: 'sw', grid: false },
    desc: 'Schlicht und übersichtlich, nur was Aleks Rosme nutzt – in der Reihenfolge seiner Analyse: Location = Options-Level (Call Resistance, Put Support, HVL, 0DTE, Tagesspanne, 3 GEX-Knoten; aus ATAS oder ohne ATAS Ultra aus CBOE NDX + QQQ) und RTH-/Overnight-Profil (POC, Value Area). Orderflow = Heatmap aus dem ATAS-Orderbuch (Farben wie ATAS), Deep Effort Zones mit EMA 21, Big Trades aus dem Smart Tape und unten Speed of Tape. Footprint (Bid × Ask + Delta) ist dabei, aber ausgeblendet – beim Hineinzoomen einschalten.',
    list: [
      { type: 'liqheat', s: { palette: 'atas', auto: true, contrast: 1, gamma: 1.1, floor: 0.06, opacity: 0.9, minSize: 0, dark: true, bg: '#05070c', bgAlpha: 0.95, dom: false, bubbles: false } },
      { type: 'vp', s: { period: 'rth', count: 2, mode: 'volume', place: 'left', width: 22, opacity: 0.22, va: true, pocLine: true, extendPoc: true, vaLines: false, axis: false, color: '#9598a1', vaColor: '#5d606b', pocColor: '#d1d4dc' } },
      { type: 'vp', s: { period: 'eth', count: 1, mode: 'volume', place: 'left', width: 16, opacity: 0.16, va: true, pocLine: true, extendPoc: false, vaLines: false, axis: false, color: '#787b86', vaColor: '#4b4f5a', pocColor: '#9ca3af' } },
      { type: 'options', s: { cr: true, ps: true, hvl: true, maxPain: false, em1d: true, em1w: false, walls: false, gex: true, gexN: 3, odte: true, major: false, lines: 'full', names: true, axis: true, edge: true, src: 'auto', crColor: '#e5e7eb', psColor: '#e5e7eb', hvlColor: '#9ca3af', emColor: '#4b5563', gexColor: '#6b7280', odteColor: '#6b7280' } },
      { type: 'effort', s: { bull: '#34d399', bear: '#a78bfa', opacity: 0.12, labels: true, maxZones: 6, ma: true, maKind: 'ema', maLen: 21, maColor: 'slope', maWidth: 2 } },
      { type: 'bigtrades', s: { buy: '#2dd4bf59', sell: '#fb718559', bBuy: '#2dd4bfcc', bSell: '#fb7185cc', text: false } },
      { type: 'footprint', visible: false, s: { mode: 'bidaskDelta', fill: 'dominance', statsPos: 'bottom', sDelta: true, sDeltaPct: true, sCum: true, sVol: true, imbStyle: 'text', pocStyle: 'box', hideZero: true, bidCol: '#9ca3af', askCol: '#9ca3af', posCol: '#4fb3a9', negCol: '#c27b8f', imbBuyCol: '#4fb3a9', imbSellCol: '#c27b8f', hours: 6 } },
      { type: 'speedtape', s: { bull: '#4fb3a9', bear: '#c27b8f' } },
    ],
  },
  nq: {
    name: 'NQ – Key Levels (vorher)', theme: 'dark', look: { candles: 'sw', grid: false },
    desc: 'Nur das Wichtigste für NQ aus ATAS: Options-Level (Call Resistance, Put Support, HVL, Tagesspanne, 0DTE), Gamma-Heatmap mit 3 Gamma-Knoten, VWAP-Tagesbänder, Rolling VWAP, Vortag/Vorwoche und nPOC, RTH Initial Balance, Big Trades. Dunkel, ohne Gitter.',
    list: [
      { type: 'options', s: { cr: true, ps: true, hvl: true, maxPain: false, em1d: true, em1w: false, walls: false, gex: false, gexN: 3, odte: true, major: false } },
      { type: 'gexheat', s: { opacity: 0.4, range: 3, nodes: true, nodesN: 3, axis: false } },
      { type: 'vwap', s: { period: 'day', b3: false, b4: false, outer: false, labels: false, axis: false } },
      { type: 'tvwap' },
      { type: 'pvwap', visible: false },
      { type: 'rvwap', s: { axis: false, feed: '' } },
      { type: 'keylevels', s: { tails: false, singles: false, pq: false, py: false, w52l: false, w52h: false, dates: false } },
      { type: 'naked', s: { singles: false } },
      { type: 'ib' },
      { type: 'bigtrades' },
    ],
  },
  bild: {
    // ab 1.9.14 „Standard (hell)“: stellt beim Auswählen das helle Design ein (wie dein TradingView-Chart)
    name: 'Standard (hell)', theme: 'light',
    desc: 'Dein normaler Chart im hellen Design: TPO, Key Levels, VWAP-Bänder, Zeitbasierte VWAPs W/M/Q/Y (eine Farbe), RVWAP 365/90/7 (wie WEB3 Vince), High Volume Bars, Naked POC/UFA/Tails, Institutionelle Level, SFP, Volumen-Kerzen, Big Trades',
    list: [
      { type: 'tpo' },
      { type: 'keylevels' },
      { type: 'vwap', s: { period: 'day' } },
      { type: 'tvwap' },
      { type: 'pvwap', visible: false },
      { type: 'rvwap' },
      { type: 'hvb' },
      { type: 'htfvwap', s: { w: false, pw: false, m: false, pm: false, q: false, pq: false, y: false, py: false, qs: false } },
      { type: 'naked', s: { singles: false } },
      { type: 'inst' },
      { type: 'sfp' },
      { type: 'volcandles' },
      { type: 'bigtrades' },
    ],
  },
  keylevels: {
    name: 'Nur Key Levels',
    desc: 'Kerzen mit Key Levels (nPOC, Tails, Singles, VAH/VAL/POC Vortag, Woche, Quartal, Jahr, 52W-Tief) und SFP',
    list: [{ type: 'tpo', visible: false }, { type: 'keylevels' }, { type: 'sfp' }],
  },
  lvl: {
    // ab 1.9.19 – nur die vier Level-Indikatoren, aufgeräumt. Der zeitbasierte VWAP zeigt je Zeiteinheit eine Periode
    // (wie in den „4 Charts“) und keinen Kasten der Vorperiode: die Vorperioden kommen einmal, aus den Previous VWAPs.
    // Kein eigenes Aussehen (look): Kerzen, Farben und Gitter bleiben die des normalen Charts.
    name: 'Level-Übersicht (MSB · SFP · VWAPs)', theme: 'light',
    desc: 'Aufgeräumt, nur vier Indikatoren: zeitbasierter VWAP mit VAH / VAL (je Zeiteinheit eine Periode), Previous VWAPs pW / pM / pQ / pY als Linien, SFP und MSB. Helles Design.',
    list: [
      { type: 'tvwap', s: { auto: true, box: false } },
      // Vorperioden nur als Linien: vier getönte Kästen übereinander färben sonst den halben Chart ein
      { type: 'pvwap', s: { boxAlpha: 0 } },
      { type: 'sfp' },
      { type: 'msb' },
    ],
  },
  mtf: {
    name: '4 Charts (30m · 1h · 4h · 1D)',
    desc: 'Vier Charts desselben Coins (am Handy einer mit vier Knöpfen): nur der zeitbasierte VWAP, je Chart eine Stufe höher – 30 Min. Woche, 1 Std. Monat, 4 Std. Quartal, 1 Tag Jahr. Eigene Einzeichnungen, in allen vier Charts dieselben.',
    list: [{ type: 'tvwap', s: { auto: true } }],
  },
  tpo: {
    name: 'TPO-Ansicht (wie MMT)',
    desc: 'Nur das Market Profile je Tag, sonst nichts. Profil antippen → mit Nachbar zusammenfügen, an einer Stelle teilen oder wieder trennen. Eigene Einzeichnungen.',
    chart: 'tpo',
    list: [],
  },
  orderflow: {
    name: 'Orderflow',
    desc: 'VWAP, Key Levels, Big Trades, Liquidationen, dazu Panels: Volumen nach Delta, CVD, Open Interest',
    list: [
      { type: 'vwap', s: { period: 'day' } }, { type: 'keylevels' }, { type: 'sfp' },
      { type: 'bigtrades' }, { type: 'liq' },
      { type: 'volume' }, { type: 'cvd' }, { type: 'oi' },
    ],
  },
  ofheat: {
    name: 'Orderflow · Heatmap (wie Bookmap / DeepDOM)', theme: 'dark', chart: 'line', look: { candles: 'sw', grid: false, line: '#f2f2f2' },
    desc: 'Nur der Orderflow, aufgeräumt: Orderbuch-Heatmap aus ATAS (Asks lila, Bids grün), große Market-Orders als Blasen (Kauf türkis, Verkauf magenta), rechts das DOM, Kurs als Linie, deine Ausführungen als Pfeile, Volumen unten. Dazu nur die 3 wichtigsten Options-Level (Call Resistance, Put Support, HVL) in Orange – verbunden mit dem Options-Terminal.',
    list: [
      { type: 'liqheat' },
      { type: 'options', s: { cr: true, ps: true, hvl: true, maxPain: false, em1d: false, em1w: false, walls: false, gex: false, odte: false, major: false, lines: 'full', crColor: '#f59e0b', psColor: '#f59e0b', hvlColor: '#fbbf24' } },
      { type: 'mytrades' }, { type: 'volume' },
    ],
  },
  offoot: {
    name: 'Orderflow · Footprint (Bid × Ask)', theme: 'dark', look: { candles: 'sw', grid: false },
    desc: 'Footprint wie ATAS-Cluster: Bid × Ask je Preis mit Volumen-Balken (Kauf grün, Verkauf lila), POC-Rahmen, Delta und Volumen unter der Kerze, deine Ausführungen. Mit ATAS die volle Historie.',
    list: [
      { type: 'footprint', s: { mode: 'profile', bidCol: '#a855f7', askCol: '#22c55e', pocCol: '#facc15', hours: 6 } },
      { type: 'mytrades' },
    ],
  },
  atasfp: {
    name: 'Orderflow · ATAS-Stil (Footprint + Delta)', theme: 'dark', look: { candles: 'sw', grid: false },
    desc: 'Wie ein ATAS-Chart: Footprint Bid × Ask mit Delta je Preisstufe (Verkauf rot, Kauf grün, Überhang eingefärbt), POC-Rahmen, Imbalances, unten die Cluster-Statistik (Delta, Delta %, Volumen, kumuliertes Delta). Big Trades als Kreise (Krypto: aus den Börsen-Trades, NQ: aus dem ATAS Smart Tape), Speed of Tape markiert Kerzen mit schnellem Tape (gelb), darunter Delta je Kerze und Volumen.',
    list: [
      { type: 'footprint', s: { mode: 'bidaskDelta', fill: 'dominance', statsPos: 'bottom', sDelta: true, sDeltaPct: true, sDeltaChg: false, sCum: true, sVol: true, imbStyle: 'text', pocStyle: 'box', va: false, hideZero: true, deltaHi: 40, bidCol: '#f23645', askCol: '#089981', posCol: '#089981', negCol: '#f23645', imbBuyCol: '#00e676', imbSellCol: '#ff5252', hours: 6 } },
      { type: 'bigtrades', s: { buy: '#08998173', sell: '#f2364573', bBuy: '#089981f2', bSell: '#f23645f2', text: true } },
      { type: 'speedmark', s: { bull: '#facc15', bear: '#facc15', fill: 0.08 } },
      { type: 'cvd', s: { style: 'hist', pos: '#089981', neg: '#f23645' } },
      { type: 'volume' },
    ],
  },
  fpatas: {
    // ab 1.9.15 – fertige Ansicht wie der Cluster-Chart in ATAS, ohne eigenes Design: dein Chart (hell / dunkel, Kerzen)
    // bleibt, wie er ist. tape: 'atas' = das Tape daneben im ATAS-Stil, solange diese Vorlage aktiv ist.
    name: 'Footprint + Tape (wie ATAS)',
    zoom: { tf: '1m', maxTf: '5m', sp: 84, spMobile: 60 }, panel: 'tape', tape: 'atas',
    desc: 'Wie der Cluster-Chart in ATAS: in jeder Kerze Bid × Ask je Preisstufe, die Zelle nach dem Delta gefärbt (grün = mehr Käufe, rot = mehr Verkäufe), POC-Rahmen, Imbalances fett. Unten die Tabelle wie die ATAS Cluster Statistic: Ask, Bid, Delta, Delta %, Cum Delta, Volumen. Daneben das Tape im ATAS-Stil (ganze Zeile grün / rot, große Orders kräftig). Die Historie lädt dort, wo du hinschiebst, und bleibt gespeichert. Stellt beim Auswählen auf 1 Min. und zoomt hinein.',
    list: [
      { type: 'footprint', s: { mode: 'bidask', fill: 'delta', statsPos: 'bottom', statsOrder: 'atas', sBuy: true, sSell: true, sDelta: true, sDeltaPct: true, sCum: true, sVol: true, imbStyle: 'text', pocStyle: 'box', numSpacing: 56 } },
    ],
  },
  ex: {
    // ab 1.9.15 – die Ansicht zum Ausführen. Im Menü öffnet der Eintrag das Layout „Ausführung“ (wie „4 Charts“);
    // diese Liste ist die der linken Zelle: Delta-Kerzen 30 Min. in deinem weißen Layout.
    // look.reset = eigene Chart-Farben des normalen Charts gelten hier nicht (die Ansicht hat ihr festes Aussehen).
    name: 'Ausführung (Delta-Kerzen · Heatmap · Tape)', theme: 'light', look: { candles: 'sw', grid: false, tape: { up: FP_GREY, dn: '#000000' }, reset: true },
    zoom: { tf: '30m', maxTf: '1h', sp: 96, spMobile: 62, ro: 1.2 },
    desc: 'Zum Ausführen, in deinem weißen Layout: links Delta-Kerzen 30 Min. (Bid × Ask je Preisstufe, das Delta der Stufe als Balken – je größer, desto länger –, starkes Delta orange umrahmt, unten Ask / Bid / Delta), daneben die Orderbuch-Heatmap mit großen Orders als Kreisen, Volumen und CVD, das Orderbuch mit Ask- und Bid-Menge und das Tape. Oben steht dein nächster Alarm mit Abstand zum Kurs. Öffnet mit dem Coin dieses Charts.',
    // Die Einstellungen stehen hier vollständig, soweit sie das Aussehen betreffen: eigene Standardwerte aus anderen
    // Charts (z. B. eine feste Preisstufe für 1-Min.-Kerzen) sollen die Ansicht nicht verstellen.
    list: [
      { type: 'footprint', s: {
        // ab 1.9.17: Delta der Stufe als Balken (vorher die ganze Zelle in der Farbe des Vorzeichens)
        mode: 'bidask', fill: 'deltaBar', barScale: 'all', row: 0, width: 94, candle: true, fontSize: 0, numSpacing: 56, hideZero: false, outline: false, deltaHi: 0,
        strong: true, strongPct: 6, strongMin: 0, strongCol: '#ff9500',
        stats: true, statsPos: 'bottom', statsOrder: 'atas', sBuy: true, sSell: true, sDelta: true, sDeltaPct: true, sDeltaChg: false, sCum: true, sVol: true,
        imbStyle: 'text', stacked: false, poc: true, pocStyle: 'box', pocCol: '#5d606b', va: false, maxTf: '1h', hours: 12,
        // Zahlen: neben dem Balken die Schriftfarbe des Charts, auf dem Balken dunkel (grau) bzw. weiß (schwarz);
        // Imbalances fett in der Schriftfarbe
        posCol: FP_GREY, negCol: '#000000', askCol: FP_GREY, bidCol: '#000000', txtOwn: false, txtCol: '#ffffff', imbBuyCol: '#131722', imbSellCol: '#131722',
      } },
    ],
  },
  exheat: {
    // rechte Zelle der Ansicht „Ausführung“: Kurs als Linie vor der Orderbuch-Heatmap (Weiß → Grau → Schwarz), große
    // Market-Orders als Kreise, unten Volumen (nach Delta) und CVD; rechts die Orderbuch-Spalte und das Tape im ATAS-Stil.
    // hidden = steht in keiner Vorlagen-Liste (sie gehört zum Layout).
    name: 'Ausführung · Heatmap', hidden: true, theme: 'light', chart: 'line', look: { candles: 'sw', grid: false, line: '#131722', tape: { up: FP_GREY, dn: '#000000' }, reset: true },
    zoom: { tf: '1m', maxTf: '15m', sp: 8, spMobile: 6 }, panel: 'tape', tape: 'atas',
    desc: 'Rechte Zelle der Ansicht „Ausführung“: Orderbuch-Heatmap in Weiß / Grau / Schwarz hinter dem Kurs, große Market-Orders als Kreise, Volumen und CVD, rechts das Orderbuch mit Ask- und Bid-Menge und das Tape.',
    // Aussehen vollständig vorgegeben (siehe „ex“); der Filter der Big Trades (Auto / Stärke / Mindestgröße) bleibt der eigene
    list: [
      { type: 'liqheat', s: { palette: 'weissgrau', auto: true, contrast: 1, minSize: 0, gamma: 0.62, floor: 0, opacity: 1, dark: false, dom: false, col: true, colW: 140, bubbles: false, hint: false } },
      { type: 'bigtrades', s: { hours: 2, group: 'none', fixed: false, size: 7, minSize: 4, maxSize: 34, text: true, unit: 'coin', buy: FP_GREY + 'd9', sell: '#000000cc', bBuy: '#5d606b', bSell: '#000000', bw: 1, textColor: '#ffffff' } },
      { type: 'volume', s: { mode: 'delta', ma: false, up: FP_GREY, down: '#131722' } },
      { type: 'cvd', s: { style: 'line', reset: 'none', color: '#131722' } },
    ],
  },
  fpweiss: {
    name: 'Footprint weiß (Delta + Tape)', theme: 'light', look: { candles: 'sw', grid: false, tape: { up: FP_GREY, dn: '#000000' } },
    // fertige Ansicht: beim Auswählen auf 1 Min. (falls über 5 Min.), hineingezoomt; am PC das Tape daneben
    zoom: { tf: '1m', maxTf: '5m', sp: 64, spMobile: 52 }, panel: 'tape',
    desc: 'Weißer Chart mit Footprint: Delta je Preisstufe – positives Delta hellgrau, negatives schwarz, Zahlen weiß. Das Tape in denselben Farben (Käufe hellgrau, Verkäufe schwarz). Stellt beim Auswählen auf 1 Min. und zoomt hinein.',
    list: [
      { type: 'footprint', s: { mode: 'delta', fill: 'deltaSolid', posCol: FP_GREY, negCol: '#000000', askCol: FP_GREY, bidCol: '#000000', txtOwn: true, txtCol: '#ffffff', stacked: false, pocCol: '#5d606b', numSpacing: 48, hours: 6 } },
    ],
  },
  deepfp: {
    name: 'Orderflow · DeepCharts-Stil (wie Aleks)', theme: 'dark', look: { candles: 'sw', grid: false },
    desc: 'Aufbau wie bei Aleks Rosme in DeepCharts: Footprint Bid × Ask + Delta (Kauf türkis, Verkauf pink, Überhang eingefärbt) mit Statistik unten, Deep Effort Zones mit EMA 21 (grün = Weg des geringsten Widerstands nach oben, lila = nach unten), Big Trades, Speed of Tape als Histogramm und als Markierung, dazu die Options-Level (Call Resistance, Put Support, HVL, Tagesspanne, 0DTE – bei BTC/ETH von Deribit).',
    list: [
      { type: 'footprint', s: { mode: 'bidaskDelta', fill: 'dominance', statsPos: 'bottom', sDelta: true, sDeltaPct: true, sDeltaChg: true, sCum: true, sVol: true, imbStyle: 'both', pocStyle: 'box', va: true, hideZero: true, deltaHi: 40, bidCol: '#ec407a', askCol: '#26c6da', posCol: '#26c6da', negCol: '#ec407a', imbBuyCol: '#26c6da', imbSellCol: '#ec407a', hours: 6 } },
      { type: 'effort' },
      { type: 'bigtrades', s: { buy: '#26c6da73', sell: '#ec407a73', bBuy: '#26c6daf2', bSell: '#ec407af2' } },
      { type: 'speedmark', s: { fill: 0.1 } },
      { type: 'options', s: { cr: true, ps: true, hvl: true, maxPain: false, em1d: true, em1w: false, walls: false, gex: false, odte: true, major: false } },
      { type: 'speedtape' },
    ],
  },
  coinheat: {
    name: 'Orderflow · Heatmap für Coins', theme: 'dark', look: { candles: 'sw', grid: false },
    desc: 'Orderbuch-Heatmap aus dem öffentlichen Buch der Börse (Asks lila, Bids grün) hinter den Kerzen, rechts das aktuelle Orderbuch als Balken, große Market-Orders als Kreise, Volumen unten. Beginnt, sobald der Chart offen ist – die Börsen liefern keine Historie des Orderbuchs.',
    list: [
      { type: 'liqheat', s: { palette: 'deepdom', bubbles: false } },
      { type: 'bigtrades', s: { buy: '#22d3ee73', sell: '#e040fb73', bBuy: '#22d3eef2', bSell: '#e040fbf2' } },
      { type: 'volume' },
    ],
  },
  leer: { name: 'Nur Kerzen', desc: 'Keine Indikatoren', list: [] },
  clean: {
    name: 'Übersichtlich (hell)', theme: 'light', look: { candles: 'sw', grid: false },
    desc: 'Nur das Wichtigste, ohne Gitter: VWAP-Tagesbänder ±1/±2σ mit Vortags-Box, Rolling VWAP 7/90/365, High Volume Bars wie TradingView, Key Levels (Vortag, Vorwoche, nPOC), Big Trades stark. Helles Design.',
    list: [
      { type: 'vwap', s: { period: 'day', b3: false, b4: false, outer: false, labels: false, axis: false } },
      { type: 'rvwap', s: { axis: false } },
      { type: 'hvb' },
      { type: 'keylevels', s: { tails: false, singles: false, pq: false, py: false, w52l: false, w52h: false, dates: false } },
      { type: 'bigtrades' },
    ],
  },
  cleanDark: {
    name: 'Übersichtlich (dunkel)', theme: 'dark', look: { candles: 'sw', grid: false },
    desc: 'Dieselbe übersichtliche Vorlage im dunklen Design.',
    list: [
      { type: 'vwap', s: { period: 'day', b3: false, b4: false, outer: false, labels: false, axis: false } },
      { type: 'rvwap', s: { axis: false } },
      { type: 'hvb' },
      { type: 'keylevels', s: { tails: false, singles: false, pq: false, py: false, w52l: false, w52h: false, dates: false } },
      { type: 'bigtrades' },
    ],
  },
};

export const DEFAULT_STATE = {
  // lastTf (ab 1.9.14 gespeichert): Zeiteinheit vor der TPO-Ansicht – so stimmt sie auch nach einem Seitenwechsel wieder
  // lineCol (ab 1.9.15 gespeichert): Farbe der Kurs-Linie einer Vorlage mit Linien-Chart (Heatmap) – bis dahin war die Linie
  // nach jedem Neuladen wieder blau
  market: 'binance-perp', base: 'BTC', tf: '15m', chartType: 'candles', lastType: 'candles', lastTf: '', lineCol: '',
  tpo: { block: '30m', rowSize: 0, display: 'auto', colors: 'mono', vaPct: 68, ibMin: 60, poc: true, va: true, vaFill: true, ib: true, openClose: true, singles: true, vp: true, vpWidth: 0.3, nakedPoc: true, extendVa: false },
  theme: 'light', candles: 'auto', tz: 'local', sessionOffsetMin: 0,
  session: { mode: 'utc', start: '02:00', end: '22:00', tz: 'Europe/Berlin' }, vaStep: 2,
  template: 'bild', indicators: null, tplState: {}, userTpls: [], tpoEdits: {}, colorsV: 0, tplV: 0, btV: 0, exV: 0, paintV: 0, hvbV: 0, vwapV: 0, levelsV: 0, tvwapV: 0, rvwapV: 0, bandsV: 0, indPatchT: 0, favLowCorr: 0, drawDefaults: {}, drawTpls: {},
  // Indikatoren überall gleich (ab 1.9.6, Standard): die Liste einer Vorlage gilt für jedes Symbol, jede Zelle und jedes Fenster.
  // symMem an = alte Art: eigener Satz je Symbol (Vorlagen-Menü). sharedT = Stand der gemeinsamen Listen, kindTpl = Vorlage je Art (Coin / NQ).
  symMem: false, perSym: {}, shareV: 0, sharedT: {}, kindTpl: {}, symModeT: 0,
  // Coins mit wenig BTC-Korrelation auch im lokalen Terminal (ATAS) einmal in die Watchlist (ab 1.9)
  favLowCorrAtas: 0,
  // 1.9.20: einmalige Umstellung Bybit Perp → Binance Perp erledigt (siehe mainmarket.js)
  mainMkV: 0,
  watchlist: ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'HYPE', 'SUI', 'LINK', 'AVAX', 'ADA', 'LTC', 'ZEC', 'NEAR', 'ENA', 'TRX', 'PAXG', 'ALGO'],
  favTfs: ['1m', '5m', '15m', '1h', '4h', '1D'],
  rightPanel: 'watch', rightOpen: true,
  // Watchlist-Abteilungen zugeklappt (main / corr / rest), Coin-Tabs über dem Chart (ab 1.9.6)
  wlFold: {}, tabs: [], tabsOn: true,
  // Footprint kommt beim Reinzoomen von allein (wie ATAS), ohne dass der Indikator in der Liste sein muss
  fpAuto: true,
  // ab 1.9.7: Spalten und Sortierung der Watchlist, Scanner (Level / Mover)
  wlCols: { rho: true, px: true, chg: true, vol: false, fund: false, lvl: false }, wlSort: null,
  scan: { tab: 'level', near: 0.3, w: true, m: true, q: true, y: true, npoc: true, crypto: true, stock: false, other: false, minVol: 10 },
  display: { labelSize: 10, labelOffset: 3, labelNoOverlap: true, labelBg: false, labelMerge: true, levelRange: 0 },
  tpoRow: 0, tpoVince: false, log: false, pct: false, autoScale: true,
  // Trend-Reversal-Kerzen (ab 1.9.21): Größen in Ticks, Tick-Größe (0 = automatisch), Minuten Historie, Zeiteinheit von vorher
  trev: { on: false, trend: 120, rev: 80, tick: 0, mins: 120, back: '' },
  magnet: false, drawLock: false, drawHide: false,
  tapeMin: 0, domStep: 0, legendOpen: true,
  myDefaults: {}, recentColors: [], countdown: true, symLabel: true,
  chartCol: { up: 'auto', down: 'auto', borderUp: 'auto', borderDown: 'auto', wickUp: 'auto', wickDown: 'auto', borderVis: true, bg: 'auto', grid: 'auto', gridV: true, gridH: true, text: 'auto', crosshair: 'auto', crossStyle: 'large', border: 'auto', priceLine: true, tapeUp: 'auto', tapeDn: 'auto' },
  trader: { env: 'demo', risk: 50, lev: 0, type: 'limit', fees: true, slip: 0.05, keepLines: false, lines: true },
  levelAlerts: null, toolPick: {},
};

// Lokal mit ATAS (127.0.0.1): NQ als Standard, übersichtliche Vorlage, CME-Session
if (ATAS_INFO) {
  Object.assign(DEFAULT_STATE, {
    market: 'atas-cme', base: ATAS_INFO.symbol, tf: '5m', template: 'nqt', theme: 'dark', candles: 'sw',
    session: { ...DEFAULT_STATE.session, mode: 'cme' },
    // NQ plus die Coins mit wenig BTC-Korrelation (öffnen auf Binance Perp)
    watchlist: [ATAS_INFO.symbol, ...LOW_CORR.filter(b => b !== ATAS_INFO.symbol)],
    chartCol: { ...DEFAULT_STATE.chartCol, gridV: false, gridH: false },
  });
}

export const THEMES = {
  dark: {
    dark: true,
    bg: '#141413', text: '#b6b4ae', grid: 'rgba(240,238,232,0.045)', border: '#2b2b29', crosshair: '#75736d',
    labelBg: 'rgba(20,20,19,0.8)',
    levelLine: '#8c8c8c', levelText: '#c4c2bc', levelDim: '#5f5f5f', levelDimText: '#9a9894', ufa: '#e8e6e1',
    candles: { up: '#26a69a', down: '#ef5350', wickUp: '#26a69a', wickDown: '#ef5350', borderUp: '#26a69a', borderDown: '#ef5350' },
  },
  light: {
    dark: false,
    bg: '#ffffff', text: '#131722', grid: 'rgba(42,46,57,0.06)', border: '#e0e3eb', crosshair: '#9598a1',
    labelBg: 'rgba(255,255,255,0.85)',
    levelLine: '#505050', levelText: '#3c3c3c', levelDim: '#a3a3a3', levelDimText: '#757575', ufa: '#000000',
    candles: { up: '#ffffff', down: '#131722', wickUp: '#131722', wickDown: '#131722', borderUp: '#131722', borderDown: '#131722' },
  },
};
export const CANDLE_STYLES = {
  tv: { name: 'Grün / Rot', up: '#26a69a', down: '#ef5350', wickUp: '#26a69a', wickDown: '#ef5350', borderUp: '#26a69a', borderDown: '#ef5350' },
  sw: { name: 'Schwarz / Weiß (wie Bild)', light: { up: '#ffffff', down: '#131722', wickUp: '#131722', wickDown: '#131722', borderUp: '#131722', borderDown: '#131722' }, dark: { up: '#e8e6e1', down: '#5d5c58', wickUp: '#e8e6e1', wickDown: '#8a8984', borderUp: '#e8e6e1', borderDown: '#8a8984' } },
  tqi: { name: 'TQI Pink / Violett', up: '#7c3aed', down: '#db2777', wickUp: '#7c3aed', wickDown: '#db2777', borderUp: '#7c3aed', borderDown: '#db2777' },
};

// ---------------------------------------------------------------------------- Wirtschaftstermine (USA)
// Quellen: BLS-Veröffentlichungskalender (CPI, PPI, Employment Situation – jeweils 08:30 New York) und
// Federal Reserve (FOMC-Zinsentscheid am 2. Sitzungstag, 14:00 New York; Kalender 2027 überarbeitet am 12.11.2026,
// Oktober 2027 ohne Zinsentscheid). Stand: November 2026 – neue Jahre hier ergänzen.
export const ECON_EVENTS = {
  fomc: { name: 'FOMC', at: [14, 0], days: [
    '2025-01-29', '2025-03-19', '2025-05-07', '2025-06-18', '2025-07-30', '2025-09-17', '2025-10-29', '2025-12-10',
    '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
    '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-11-17', '2028-01-26'] },
  cpi: { name: 'CPI', at: [8, 30], days: [
    '2026-01-13', '2026-02-13', '2026-03-11', '2026-04-10', '2026-05-12', '2026-06-10', '2026-07-14', '2026-08-12', '2026-09-11', '2026-10-14', '2026-11-10', '2026-12-10',
    '2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10', '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10'] },
  ppi: { name: 'PPI', at: [8, 30], days: [
    '2026-01-14', '2026-01-30', '2026-02-27', '2026-03-18', '2026-04-14', '2026-05-13', '2026-06-11', '2026-07-15', '2026-08-13', '2026-09-10', '2026-10-15', '2026-11-13', '2026-12-15',
    '2027-01-14', '2027-02-12', '2027-03-12', '2027-04-14', '2027-05-13', '2027-06-11', '2027-07-15', '2027-08-10', '2027-09-10', '2027-10-15', '2027-11-12', '2027-12-15'] },
  nfp: { name: 'NFP', at: [8, 30], days: [
    '2026-01-09', '2026-02-11', '2026-03-06', '2026-04-03', '2026-05-08', '2026-06-05', '2026-07-02', '2026-08-07', '2026-09-04', '2026-10-02', '2026-11-06', '2026-12-04',
    '2027-01-08', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04', '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-08', '2027-11-05', '2027-12-03'] },
};
