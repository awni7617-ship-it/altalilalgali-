# Nexus cloud engine. Runs every hour inside the Composio workbench.
# State that must survive between runs lives in /mnt/files/nexus/state.json.
import json, math, os, time, re
from concurrent.futures import ThreadPoolExecutor

DIR = '/mnt/files/nexus'
STATE = DIR + '/state.json'
COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'LTC', 'BCH', 'DOT', 'XLM', 'HBAR', 'NEAR', 'ATOM', 'SHIB', 'PEPE']
NAMES = {'BTC': 'Bitcoin', 'ETH': 'Ethereum', 'SOL': 'Solana', 'XRP': 'XRP', 'DOGE': 'Dogecoin', 'ADA': 'Cardano', 'AVAX': 'Avalanche', 'LINK': 'Chainlink',
         'LTC': 'Litecoin', 'BCH': 'Bitcoin Cash', 'DOT': 'Polkadot', 'XLM': 'Stellar', 'HBAR': 'Hedera', 'NEAR': 'NEAR',
         'ATOM': 'Cosmos', 'SHIB': 'Shiba Inu', 'PEPE': 'Pepe'}
# Coinbase price and size steps for each <coin>-USD pair (from products_list)
PINC = {'BTC': '0.01', 'ETH': '0.01', 'SOL': '0.01', 'XRP': '0.0001', 'DOGE': '0.00001', 'ADA': '0.00001', 'AVAX': '0.001',
        'LINK': '0.001', 'LTC': '0.001', 'BCH': '0.01', 'DOT': '0.0001', 'XLM': '0.000001', 'HBAR': '0.00001', 'NEAR': '0.0001',
        'ATOM': '0.0001', 'SHIB': '0.00000001', 'PEPE': '0.00000001'}
BINC = {'DOGE': '0.1', 'HBAR': '0.1', 'LINK': '0.01', 'NEAR': '0.001', 'ATOM': '0.01', 'SHIB': '1', 'PEPE': '1', 'XRP': '0.000001'}


STABLE = {'USDT', 'USDC', 'DAI', 'PYUSD', 'EURC', 'USDS', 'GUSD', 'FDUSD', 'TUSD', 'PAX', 'USDP', 'USD1', 'RLUSD', 'GYEN', 'EUROC', 'WBTC', 'CBBTC', 'CBETH', 'WETH', 'STETH', 'MSOL', 'JITOSOL'}
MOVERS_MAX, MOVERS_MIN_VOL = 8, 1_000_000


def universe():
    """All USD spot coins on Coinbase: learns each coin's price/size steps and picks today's biggest gainers
    that trade at least $1M a day (no stablecoins or wrapped coins). Read only."""
    r = tool('COINBASE_AGENTS_MCP_COINBASE_PRODUCTS_LIST', {'symbol': 'USD', 'product_type': 'SPOT'})
    prods = find_list(r, lambda l: isinstance(l[0], dict) and 'product_id' in l[0]) or []
    up = []
    for p in prods:
        b = str(p.get('base_currency_id') or '').upper()
        if p.get('quote_currency_id') != 'USD' or not re.fullmatch(r'[A-Z0-9]{1,10}', b):
            continue
        if p.get('price_increment'):
            PINC[b] = str(p['price_increment'])
        if p.get('base_increment'):
            BINC[b] = str(p['base_increment'])
        try:
            px, ch, vol = float(p['price']), float(p.get('price_percentage_change_24h') or 0), float(p.get('volume_24h') or 0)
        except Exception:
            continue
        if (p.get('status') == 'online' and not p.get('trading_disabled') and b not in STABLE and b not in COINS
                and ch > 0 and px > 0 and px * vol >= MOVERS_MIN_VOL):
            up.append((ch, b))
    return [b for _, b in sorted(up, reverse=True)[:MOVERS_MAX]]


USDLIKE = ('USD', 'USDC')
QI = {}  # for a non-dollar quote such as GBP: coin -> {'price', 'pinc', 'binc'} of the <coin>-<quote> market


def quote_info(quote):
    """Coinbase's <coin>-<quote> markets (e.g. BTC-GBP): price now and price/size steps. Read only."""
    r = tool('COINBASE_AGENTS_MCP_COINBASE_PRODUCTS_LIST', {'symbol': quote, 'product_type': 'SPOT'})
    out = {}
    for p in find_list(r, lambda l: isinstance(l[0], dict) and 'product_id' in l[0]) or []:
        if p.get('quote_currency_id') == quote and p.get('status') == 'online' and not p.get('trading_disabled'):
            try:
                out[str(p['base_currency_id'])] = {'price': float(p['price']), 'pinc': str(p.get('price_increment') or '0.01'),
                                                   'binc': str(p.get('base_increment') or '0.00000001')}
            except Exception:
                pass
    return out


def qprice(coin, v, up=False, inc=None):
    from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR
    inc = Decimal(inc or PINC.get(coin) or ('0.01' if v >= 1 else '0.000001'))
    return str((Decimal(repr(float(v))) / inc).to_integral_value(ROUND_CEILING if up else ROUND_FLOOR) * inc)


def qsize(coin, v, inc=None):
    from decimal import Decimal, ROUND_FLOOR
    inc = Decimal(inc or BINC.get(coin, '0.00000001'))
    return str((Decimal(repr(float(v))) / inc).to_integral_value(ROUND_FLOOR) * inc)
CONFIRM = 'i understand i can lose real money'


# ---------------- helpers ----------------
def find(x, pred, d=0):
    if d > 14 or not isinstance(x, (dict, list)):
        return None
    if isinstance(x, dict) and pred(x):
        return x
    for v in (x.values() if isinstance(x, dict) else x):
        r = find(v, pred, d + 1)
        if r is not None:
            return r
    return None


def find_list(x, pred, d=0):
    if d > 14:
        return None
    if isinstance(x, list) and x and pred(x):
        return x
    if isinstance(x, (dict, list)):
        for v in (x.values() if isinstance(x, dict) else x):
            r = find_list(v, pred, d + 1)
            if r is not None:
                return r
    return None


def tool(slug, args):
    r, e = run_composio_tool(slug, args)  # noqa: F821  (provided by the workbench)
    if e:
        raise RuntimeError(str(e)[:300])
    fail = find(r, lambda o: o.get('successful') is False and (o.get('error') or o.get('message')))
    if fail:
        raise RuntimeError(str(fail.get('error') or fail.get('message'))[:300])
    return r


def candles(coin, pages=1):
    out, end = [], int(time.time())
    for _ in range(pages):
        start = end - 3600 * 299
        r = tool('COINBASE_AGENTS_MCP_COINBASE_PRODUCTS_CANDLES', {
            'product_id': coin + '-USD', 'product_type': 'SPOT', 'granularity': '1h', 'limit': 300,
            'start': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(start)),
            'end': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(end))})
        arr = find_list(r, lambda l: isinstance(l[0], dict) and 'close' in l[0]) or []
        for b in arr:
            t = b.get('start') or b.get('time')
            t = int(float(t)) if str(t).replace('.', '').isdigit() else int(time.mktime(time.strptime(str(t)[:19], '%Y-%m-%dT%H:%M:%S')))
            out.append([t * 1000, float(b['open']), float(b['high']), float(b['low']), float(b['close'])])
        end = start - 1
    seen, k = set(), []
    for b in sorted(out):
        if b[0] not in seen:
            seen.add(b[0]); k.append(b)
    return k


# ---------------- indicators ----------------
def ema(v, p):
    o = [math.nan] * len(v)
    if len(v) < p:
        return o
    k = 2 / (p + 1); e = sum(v[:p]) / p; o[p - 1] = e
    for i in range(p, len(v)):
        e = v[i] * k + e * (1 - k); o[i] = e
    return o


def rsi(c, p=14):
    o = [math.nan] * len(c)
    if len(c) <= p + 1:
        return o
    g = l = 0.0
    for i in range(1, p + 1):
        d = c[i] - c[i - 1]; g += max(d, 0); l += max(-d, 0)
    g /= p; l /= p; o[p] = 100 - 100 / (1 + g / l) if l else 100
    for i in range(p + 1, len(c)):
        d = c[i] - c[i - 1]
        g = (g * (p - 1) + max(d, 0)) / p; l = (l * (p - 1) + max(-d, 0)) / p
        o[i] = 100 - 100 / (1 + g / l) if l else 100
    return o


def atr(k, p=14):
    tr = [k[0][2] - k[0][3]] + [max(k[i][2] - k[i][3], abs(k[i][2] - k[i - 1][4]), abs(k[i][3] - k[i - 1][4])) for i in range(1, len(k))]
    o = [math.nan] * len(k)
    if len(k) < p:
        return o
    a = sum(tr[:p]) / p; o[p - 1] = a
    for i in range(p, len(tr)):
        a = (a * (p - 1) + tr[i]) / p; o[i] = a
    return o


def band(c, p=20):
    m = [math.nan] * len(c); sd = [math.nan] * len(c)
    for i in range(p - 1, len(c)):
        w = c[i - p + 1:i + 1]; mu = sum(w) / p
        m[i] = mu; sd[i] = math.sqrt(sum((x - mu) ** 2 for x in w) / p)
    return m, sd


def ind(k):
    c = [b[4] for b in k]; m, sd = band(c)
    return {'c': c, 'e20': ema(c, 20), 'e50': ema(c, 50), 'e100': ema(c, 100), 'rsi': rsi(c), 'atr': atr(k), 'm': m, 'sd': sd}


# ---------------- the AI traders (same rules as the app shows) ----------------
def sig_trend(k, x, i):
    c = x['c'][i]
    if x['e20'][i] > x['e50'][i] and c > x['e20'][i] and 50 <= x['rsi'][i] <= 68:
        return {'buy': 1, 'stop': c - 2 * x['atr'][i], 'target': c + 4 * x['atr'][i], 'why': 'uptrend, RSI %.0f' % x['rsi'][i]}
    if x['e20'][i] < x['e50'][i]:
        return {'exit': 1}


def sig_dip(k, x, i):
    c = x['c'][i]
    if x['rsi'][i] < 30 and c > x['e100'][i] * 0.96:
        return {'buy': 1, 'stop': c - 2 * x['atr'][i], 'target': c + 2.5 * x['atr'][i], 'why': 'oversold, RSI %.0f' % x['rsi'][i]}


def sig_break(k, x, i):
    if i < 21:
        return None
    c = x['c'][i]; hi = max(b[2] for b in k[i - 20:i])
    if c > hi and x['rsi'][i] < 75:
        return {'buy': 1, 'stop': c - 1.5 * x['atr'][i], 'target': c + 3 * x['atr'][i], 'why': 'broke the 20-hour high'}
    if c < x['e20'][i]:
        return {'exit': 1}


def sig_band(k, x, i):
    c = x['c'][i]; lo = x['m'][i] - 2 * x['sd'][i]
    if c < lo and x['rsi'][i] < 40:
        return {'buy': 1, 'stop': c - 1.5 * x['atr'][i], 'target': x['m'][i], 'why': 'stretched below its range'}


BOTS = {'trend-rider': ('Trend Rider', sig_trend), 'dip-hunter': ('Dip Hunter', sig_dip),
        'breakout': ('Breakout Pro', sig_break), 'band-bouncer': ('Band Bouncer', sig_band)}


def backtest(sig, k):
    x = ind(k); fee = 0.006; eq = peak = 1.0; mdd = 0; pos = None; trades = []; curve = []
    for i in range(110, len(k)):
        b = k[i]
        if pos:
            out = None
            if b[3] <= pos['stop']: out = pos['stop']
            elif b[2] >= pos['target']: out = pos['target']
            else:
                s = sig(k, x, i)
                if s and s.get('exit'): out = b[4]
            if out:
                r = out / pos['entry'] - 1 - fee; eq *= 1 + r * 0.5; trades.append(r); pos = None
        else:
            s = sig(k, x, i)
            if s and s.get('buy') and s['stop'] < b[4] < s['target']:
                pos = {'entry': b[4], 'stop': s['stop'], 'target': s['target']}
        m = eq * (1 + (b[4] / pos['entry'] - 1) * 0.5) if pos else eq
        peak = max(peak, m); mdd = max(mdd, (peak - m) / peak); curve.append([b[0], m])
    w = sum(1 for r in trades if r > 0)
    return {'ret': curve[-1][1] - 1 if curve else 0, 'mdd': mdd, 'trades': len(trades), 'win': w / len(trades) if trades else 0, 'curve': curve, 'days': len(curve) / 24}


def score(r):
    if not r['trades']:
        return 40
    s = 50 + r['ret'] * 250 - r['mdd'] * 120 + (r['win'] - 0.5) * 20 + min(r['trades'], 10) / 2
    return int(round(max(1, min(99, s))))


def facts(coin, k):
    x = ind(k); i = len(k) - 1; c = k[-1][4]
    return {'coin': coin, 'name': NAMES.get(coin, coin), 'price': c, 'chg24': c / k[max(0, i - 24)][4] - 1, 'chg7d': c / k[max(0, i - 168)][4] - 1,
            'rsi': round(x['rsi'][i], 1), 'trend': 'up' if x['e20'][i] > x['e50'][i] else 'down',
            'spark': [float('%.5g' % b[4]) for b in k[-48:]]}


# ---------------- AI review ----------------
def ai_review(bot_name, coin, s, price, f, k):
    rows = '\n'.join(','.join('%.6g' % v for v in b[1:5]) for b in k[-24:])
    q = (f'You are the skeptical risk reviewer inside a crypto trading app. The "{bot_name}" strategy wants to BUY {coin} at {price:.6g} '
         f'because: {s["why"]}. Stop {s["stop"]:.6g}, target {s["target"]:.6g}.\nMarket facts: {json.dumps({kk: f[kk] for kk in ("price","chg24","chg7d","rsi","trend")})}\n'
         f'Last 24 hourly candles (open,high,low,close):\n{rows}\nApprove only clean setups. Reject entries right after a huge vertical spike, in extreme volatility, '
         'or with a badly placed stop. You cannot predict the future.\nReply ONLY with JSON: {"decision":"approve" or "reject","size_multiplier":0 to 1,"confidence":0 to 1,"reason":"one short sentence"}')
    try:
        txt, e = invoke_llm(q)  # noqa: F821
        if e:
            raise RuntimeError(e)
        m = re.search(r'\{.*\}', txt, re.S); r = json.loads(m.group(0))
        return {'decision': 'approve' if r.get('decision') == 'approve' else 'reject',
                'size': max(0.0, min(float(r.get('size_multiplier', 0)), 1.0)), 'conf': r.get('confidence'), 'reason': str(r.get('reason', ''))[:220]}
    except Exception as ex:
        return {'decision': 'reject', 'size': 0, 'reason': 'AI review unavailable, skipped to be safe'}


# ---------------- orders ----------------
def place_buy(coin, quote, usd, stop, target, price):
    """usd = amount in the quote currency. stop/target/price are dollar prices; for a non-dollar quote they are
    rescaled to that market's own price (e.g. BTC-GBP) and rounded to its price step."""
    pinc = None
    if quote not in USDLIKE:
        qi = QI.get(coin)
        if not qi:
            raise RuntimeError(f'Coinbase has no {coin}-{quote} market, so this coin can only be bought with US dollars')
        k = qi['price'] / price
        stop, target, price, pinc = (stop * k if stop else None), (target * k if target else None), qi['price'], qi['pinc']
    r = tool('COINBASE_AGENTS_MCP_COINBASE_ORDERS_CREATE', {
        'product_id': f'{coin}-{quote}', 'side': 'BUY', 'type': 'market', 'quote_size': f'{usd:.2f}',
        **({'attached_stop_loss_price': qprice(coin, stop, inc=pinc)} if stop else {}),
        **({'attached_take_profit_price': qprice(coin, target, up=True, inc=pinc)} if target else {})})
    return fill(r, usd / price, price)


def place_sell(coin, quote, usd, price):
    binc = None
    if quote not in USDLIKE:
        qi = QI.get(coin)
        if not qi:
            raise RuntimeError(f'Coinbase has no {coin}-{quote} market')
        price, binc = qi['price'], qi['binc']
    r = tool('COINBASE_AGENTS_MCP_COINBASE_ORDERS_CREATE', {'product_id': f'{coin}-{quote}', 'side': 'SELL', 'type': 'market', 'base_size': qsize(coin, usd / price, inc=binc)})
    return fill(r, usd / price, price)


def fill(r, qty, price):
    est = qty * price
    fail = find(r, lambda o: o.get('success') is False or o.get('error_response'))
    if fail and (fail.get('error_response') or fail.get('success') is False):
        raise RuntimeError(json.dumps(fail.get('error_response') or fail)[:300])
    o = find(r, lambda o: 'order_id' in o) or {}
    oid = o.get('order_id')
    if oid:
        time.sleep(2)
        try:
            g = tool('COINBASE_AGENTS_MCP_COINBASE_ORDERS_GET', {'order_id': oid})
            f = find(g, lambda o: o.get('filled_size') or o.get('average_filled_price'))
            if f:
                q2 = float(f.get('filled_size') or 0); p2 = float(f.get('average_filled_price') or 0)
                if p2 > 0: price = p2
                if q2 > 0 and q2 * price >= 0.9 * est * 0.97: qty = q2
                else: qty = est / price
        except Exception:
            pass
    return oid, qty, price


# ---------------- main ----------------
def load():
    try:
        return json.load(open(STATE))
    except Exception:
        return {}


def run(settings, prev=None, dry=False):
    os.makedirs(DIR, exist_ok=True)
    prev = prev or {}
    st = {k: prev[k] for k in ('positions', 'trades', 'feed', 'curve', 'used', 'usedB', 'lastSeen', 'doneOrders',
                                'peak', 'day', 'dayStart', 'killed', 'killT') if k in prev and prev[k] is not None}
    if not st:
        st = load()
    st.setdefault('positions', {}); st.setdefault('trades', []); st.setdefault('feed', []); st.setdefault('curve', [])
    st.setdefault('used', 0.0); st.setdefault('usedB', {}); st.setdefault('lastSeen', {}); st.setdefault('doneOrders', [])
    lim = {'quote': 'USD', 'perTrade': 25, 'cap': 100, 'risk': 2, 'dayLoss': 5, 'maxDD': 15, **(settings.get('set') or {})}
    bots_cfg = settings.get('bots') or {}
    now = int(time.time() * 1000); log = []

    def post(title, body, **kw):
        st['feed'].insert(0, {'t': now, 'kind': kw.pop('kind', 'bot'), 'title': title, 'body': body, **kw}); st['feed'] = st['feed'][:30]

    # 1. market data
    try:
        movers = universe()
    except Exception as e:
        movers = []; log.append(f'coin scan: {e}')
    need = set(COINS) | set(movers)
    for o in settings.get('orders') or []:
        c = str(o.get('coin') or '')
        if o.get('id') not in st['doneOrders'] and re.fullmatch(r'[A-Z0-9]{1,10}', c):
            need.add(c)
    K = {}
    with ThreadPoolExecutor(8) as ex:
        futs = {c: ex.submit(candles, c, 2 if c in ('BTC', 'ETH', 'SOL') else 1) for c in need}
        for c, f in futs.items():
            try:
                K[c] = f.result()
            except Exception as e:
                log.append(f'{c} data: {e}')
    market = {'updated': now, 'coins': {c: {kk: (float('%.6g' % vv) if isinstance(vv, float) else vv) for kk, vv in facts(c, k).items()} for c, k in K.items() if len(k) > 60}}
    market['movers'] = [c for c in movers if c in market['coins']]
    QI.clear()
    if lim['quote'] not in USDLIKE:
        try:
            QI.update(quote_info(lim['quote']))
            if QI.get('BTC') and K.get('BTC'):
                market['fx'] = {lim['quote']: QI['BTC']['price'] / K['BTC'][-1][4]}
            market['quoteCoins'] = sorted(c for c in QI if c in market['coins'])
        except Exception as e:
            log.append(f'{lim["quote"]} markets: {e}')
    price = {c: k[-1][4] for c, k in K.items() if k}

    # 2. scores
    bots_doc = {'updated': now, 'bots': {}}
    for bid, (name, sig) in BOTS.items():
        res = [backtest(sig, K[c]) for c in ('BTC', 'ETH', 'SOL') if c in K and len(K[c]) > 200]
        if not res:
            continue
        n = len(res); L = min(len(r['curve']) for r in res)
        curve = [[res[0]['curve'][i][0], sum(r['curve'][i][1] for r in res) / n] for i in range(L)]
        agg = {'ret': sum(r['ret'] for r in res) / n, 'mdd': max(r['mdd'] for r in res), 'trades': sum(r['trades'] for r in res),
               'win': (sum(r['win'] * r['trades'] for r in res) / max(1, sum(r['trades'] for r in res))), 'days': res[0]['days']}
        step = max(1, len(curve) // 40)
        coins = [c for c in ('BTC', 'ETH', 'SOL') if c in K and len(K[c]) > 200]
        best = max(zip(coins, res), key=lambda z: z[1]['ret'])[0]
        bots_doc['bots'][bid] = {**{k: round(v, 4) if isinstance(v, float) else v for k, v in agg.items()}, 'score': score(agg), 'best': best,
                                 'curve': [round(p[1], 4) for p in curve[::step]]}

    # 3. positions closed by Coinbase-held stop / target
    for key, p in list(st['positions'].items()):
        k = K.get(p['coin'])
        if not k:
            continue
        after = [b for b in k if b[0] >= p['t'] - 3600e3]
        hit = None
        for b in after:
            if b[3] <= p['stop']: hit = (p['stop'], 'stop-loss filled by Coinbase'); break
            if b[2] >= p['target']: hit = (p['target'], 'take-profit filled by Coinbase'); break
        if hit:
            value = p['qty'] * hit[0]; pnl = value - p['cost']
            st['used'] = max(0, st['used'] - p['cost']); st['usedB'][p['bot']] = max(0, st['usedB'].get(p['bot'], 0) - p['cost'])
            st['trades'].insert(0, {'t': now, 'coin': p['coin'], 'bot': p['bot'], 'side': 'sell', 'value': value, 'price': hit[0], 'pnl': pnl, 'why': hit[1]})
            post(f"{BOTS.get(p['bot'], ('Bot',))[0]} closed {p['coin']}: {'+' if pnl >= 0 else '-'}${abs(pnl):.2f}", hit[1], bot=p['bot'])
            del st['positions'][key]

    def equity():
        v = lim['cap'] - st['used']
        for p in st['positions'].values():
            v += p['qty'] * price.get(p['coin'], p['entry'])
        return v

    # kill switch / limits
    if settings.get('resetKill') and settings['resetKill'] > st.get('killT', 0):
        st['killed'] = False; st['peak'] = equity(); st['killT'] = settings['resetKill']
    eq = equity(); today = time.strftime('%Y-%m-%d', time.gmtime())
    if st.get('day') != today:
        st['day'] = today; st['dayStart'] = eq
    st['peak'] = max(st.get('peak') or eq, eq)
    if (st['peak'] - eq) / st['peak'] >= lim['maxDD'] / 100 and not st.get('killed'):
        st['killed'] = True; st['killT'] = now; post('Kill switch', f"The bot budget fell {100 * (st['peak'] - eq) / st['peak']:.1f}% from its peak. No new trades until you reset it.")

    def gate():
        if not (settings.get('confirmed') and str(settings.get('confirmText', '')).strip().lower() == CONFIRM): return 'real-money trading not confirmed'
        if settings.get('killed') or st.get('killed'): return 'kill switch is on'
        if settings.get('paused'): return 'paused'
        if st.get('dayStart') and (st['dayStart'] - equity()) / st['dayStart'] >= lim['dayLoss'] / 100: return 'daily loss limit'
        return None

    # 4. bot entries
    placed = 0
    for bid, cfg in bots_cfg.items():
        if not cfg.get('active') or bid not in BOTS:
            continue
        if lim['quote'] not in USDLIKE:
            log.append(f'{BOTS[bid][0]}: robots trade in US dollars only, skipped'); continue
        name, sig = BOTS[bid]
        for coin in cfg.get('coins') or []:
            k = K.get(coin)
            if not k or len(k) < 120:
                continue
            key = bid + ':' + coin
            if key in st['positions']:
                continue
            i = len(k) - 2                       # last CLOSED candle
            seenkey = key
            if st['lastSeen'].get(seenkey) == k[i][0]:
                continue
            st['lastSeen'][seenkey] = k[i][0]
            x = ind(k[:i + 1]); s = sig(k, x, i)
            if not s or not s.get('buy'):
                continue
            px = price[coin]
            if not (s['stop'] < px < s['target']):
                continue
            why = gate()
            if why:
                log.append(f'{name} {coin}: skipped ({why})'); continue
            f = market['coins'].get(coin) or facts(coin, k)
            rv = ai_review(name, coin, s, px, f, k)
            if rv['decision'] != 'approve':
                post(f'{name} passed on {coin}', 'Nexus AI vetoed the trade: ' + rv['reason'], bot=bid); continue
            e = equity()
            amt = min(e * lim['risk'] / 100 * rv['size'] / ((px - s['stop']) / px), lim['perTrade'],
                      float(cfg.get('budget', 50)) - st['usedB'].get(bid, 0), lim['cap'] - st['used'])
            if amt < 5:
                log.append(f'{name} {coin}: budget used up'); continue
            if dry:
                log.append(f'DRY RUN would buy ${amt:.2f} {coin} ({name})'); continue
            try:
                oid, qty, fp = place_buy(coin, lim['quote'], amt, s['stop'], s['target'], px)
                st['used'] += amt; st['usedB'][bid] = st['usedB'].get(bid, 0) + amt; placed += 1
                st['positions'][key] = {'coin': coin, 'bot': bid, 'qty': qty, 'entry': fp, 'stop': s['stop'], 'target': s['target'], 't': now, 'cost': amt, 'order': oid, 'cur': lim['quote']}
                st['trades'].insert(0, {'t': now, 'coin': coin, 'bot': bid, 'side': 'buy', 'value': amt, 'price': fp, 'pnl': None, 'why': s['why'], 'ai': rv})
                post(f'{name} bought ${amt:.2f} of {coin}', f"At {fp:.6g} because: {s['why']}. Stop {s['stop']:.6g}, target {s['target']:.6g}, both held by Coinbase. Nexus AI: {rv['reason']}", bot=bid)
            except Exception as ex:
                log.append(f'{name} {coin} order failed: {ex}')
                post(f'{name} order failed', str(ex)[:200], bot=bid)

    # 5. your queued manual orders
    for o in settings.get('orders') or []:
        if o.get('id') in st['doneOrders']:
            continue
        st['doneOrders'].append(o.get('id')); st['doneOrders'] = st['doneOrders'][-100:]
        c = o.get('coin'); px = price.get(c)
        if not px:
            post(f"Your {o.get('side', '').lower()} order for {c} was not placed", "Coinbase didn't send a price for this coin, so nothing was bought.", coin=c); continue
        why = None if (settings.get('confirmed') and str(settings.get('confirmText', '')).strip().lower() == CONFIRM) else 'real-money trading not confirmed'
        if not why and o.get('price') and abs(px / float(o['price']) - 1) > float(o.get('maxMove', 2)) / 100:
            why = f"price moved more than {o.get('maxMove', 2)}% since you asked ({float(o['price']):.6g} → {px:.6g})"
        if why:
            post(f"Your {o.get('side', '').lower()} order for {c} was not placed", why, coin=c); continue
        amt = float(o.get('amount', 0))
        if amt < 1:
            continue
        if dry:
            log.append(f'DRY RUN would {o.get("side")} ${amt:.2f} {c}'); continue
        try:
            if o.get('side') == 'BUY':
                stop = px * (1 - float(o.get('stopPct') or 0) / 100) if o.get('stopPct') else None
                tgt = px * (1 + float(o.get('targetPct') or 0) / 100) if o.get('targetPct') else None
                oid, qty, fp = place_buy(c, lim['quote'], amt, stop, tgt, px)
            else:
                oid, qty, fp = place_sell(c, lim['quote'], amt, px)
            st['trades'].insert(0, {'t': now, 'coin': c, 'side': o['side'].lower(), 'value': amt, 'price': fp, 'pnl': None, 'why': 'your order', 'manual': True, 'cur': lim['quote']})
            sym = {'GBP': '£', 'EUR': '€'}.get(lim['quote'], '$')
            post(f"Your {o['side'].lower()} of {sym}{amt:.2f} {c} went through", f'Filled around {sym}{fp:.6g}.', coin=c)
        except Exception as ex:
            post(f'Your {c} order failed', str(ex)[:200], coin=c)

    # 6. balances
    bals = None
    try:
        r = tool('COINBASE_AGENTS_MCP_COINBASE_BALANCE', {})
        accts = []
        def walk(x, d=0):
            if d > 12: return
            if isinstance(x, dict):
                cur = x.get('currency') or x.get('asset')
                v = x.get('available_balance', x.get('available'))
                if isinstance(cur, str) and v is not None:
                    v = v.get('value') if isinstance(v, dict) else v
                    try:
                        if float(v) > 0: accts.append({'cur': cur, 'val': float(v)})
                    except Exception: pass
                for vv in x.values(): walk(vv, d + 1)
            elif isinstance(x, list):
                for vv in x: walk(vv, d + 1)
        walk(r); bals = accts
    except Exception as ex:
        log.append(f'balances: {ex}')

    eq = equity()
    st['curve'].append(round(eq, 2)); st['curve'] = [c if not isinstance(c, list) else c[1] for c in st['curve']][-168:]
    st['trades'] = st['trades'][:60]
    json.dump(st, open(STATE, 'w'))

    state_doc = {'updated': now, 'equity': round(eq, 4), 'used': round(st['used'], 4), 'cap': lim['cap'], 'killed': bool(st.get('killed')),
                 'positions': st['positions'], 'trades': st['trades'][:40], 'feed': st['feed'][:25], 'curve': st['curve'], 'balances': bals,
                 'usedB': st['usedB'], 'log': [str(x)[:160] for x in log[-10:]], 'doneOrders': st['doneOrders'][-40:], 'nextRun': now + 3600e3,
                 'lastSeen': st['lastSeen'], 'peak': round(st.get('peak') or eq, 4), 'day': st.get('day'), 'dayStart': round(st.get('dayStart') or eq, 4),
                 'killT': st.get('killT', 0)}
    return {'market': market, 'bots': bots_doc, 'state': state_doc,
            'summary': {'coins': len(market['coins']), 'bots_scored': len(bots_doc['bots']), 'placed': placed, 'open': len(st['positions']), 'equity': round(eq, 2), 'log': log[-8:]}}
