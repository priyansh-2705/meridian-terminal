"""Generate local first-seen comparisons from immutable saved Meridian scans."""
from pathlib import Path
import csv, json, gzip, datetime as dt, os, sys
zone=dt.timezone(dt.timedelta(hours=5,minutes=30))
day=sys.argv[1]
date=dt.date.fromisoformat(day)
root=Path(__file__).resolve().parents[1]/'backups'/'daily_reviews'/day
def read(p):
    with gzip.open(p,'rt') as f:return json.load(f)
def stamp(t):return dt.datetime.fromtimestamp(t,zone).strftime('%Y-%m-%d %H:%M:%S') if t else ''
def save(name,fields,rows):
    path=root/name
    tmp=path.with_suffix('.tmp')
    with tmp.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields,extrasaction='ignore')
        w.writeheader()
        for r in rows:
            w.writerow({k:("'"+v if isinstance(v,str) and v.startswith(('=','+','-','@')) else v) for k,v in r.items()})
    try: os.replace(tmp,path)
    except PermissionError: os.replace(tmp,root/('latest-'+name))
def marked(r):
    price,trade=quotes.get(r['symbol'],[None,None])
    r.update(last=price,last_trade_IST=stamp(trade),freshness='Recent' if trade and -5<=end-trade<=60 else 'Stale or missing')
    if price and r.get('entry') and trade and trade>=r.get('_at',0):
        sign=1 if r.get('side')=='buy' else -1
        r['move_from_entry_pct']=round(100*sign*(price/r['entry']-1),3)
    return r
fields='first_seen_IST symbol side rank score quality conviction regime scan_price scan_trade_IST entry quantity stop target risk_reward value estimated_loss estimated_gain estimated_charges warnings evidence last last_trade_IST freshness move_from_entry_pct'.split()
def idea(r,at,k,breadth):
    p=r['plan']
    return dict(_at=at,first_seen_IST=stamp(at),symbol=r['symbol'],side=p['side'],rank=r.get('rank',k),
        score=r.get('score'),quality=r.get('qualityScore'),conviction=r.get('conviction'),regime=breadth.get('regime'),
        scan_price=r['price'],scan_trade_IST=stamp(r.get('trade')),entry=p['entry'],quantity=p['quantity'],
        stop=p['stop'],target=p['target'],risk_reward=p.get('netRR'),value=p.get('value'),
        estimated_loss=p.get('loss'),estimated_gain=p.get('gain'),estimated_charges=(p.get('estCharges') or {}).get('withBrokerage'),
        warnings=' | '.join(r.get('warnings') or []),evidence=' | '.join(r.get('evidence') or []),
        status='Waiting',observations=0)
def observe(r,q,at):
    price,t=q
    if not price or not t or t<=r.get('_last',r['_at']) or not -5<=at-t<=60:return
    r['_last']=t
    wall=stamp(t)[11:16]
    if wall>'15:15' or r['status'] not in ('Waiting','Triggered'):return
    r['observations']+=1
    d=1 if r['side']=='buy' else -1
    if r['status']=='Waiting':
        if wall>='15:00' or d*(price-r['entry'])<0:return
        if abs(price/r['entry']-1)>0.01:
            r['status']='Gap over 1% - skipped'
            return
        r.update(status='Triggered',trigger_IST=stamp(t),observed_entry=price)
    r.update(mark_IST=stamp(t),mark=price)
    if d*(price-r['stop'])<=0:r['status']='Stop observed'
    elif d*(price-r['target'])>=0:r['status']='Target observed'
    elif wall=='15:15':r['status']='15:15 mark'
    r['gross_mark_Rs']=round(d*(price-r['observed_entry'])*r['quantity'],2)
intra={}; swing={}; journal={}; scans=sorted(root.glob('scan-*.gz'))
if not scans:sys.exit(0)
for f in scans:
    a=read(f);end=a['at'];quotes=a['quotes']
    for j in a['journal']:journal[(j['symbol'],j['side'])]=j
    for r in intra.values():
        if r['symbol'] in quotes:observe(r,quotes[r['symbol']],end)
    for i,x in enumerate(a['intraday'],1):
        key=x['symbol'],x['plan']['side']
        if key not in intra:intra[key]=idea(x,end,i,a['breadth'])
    sf=root/f.name.replace('scan-','swing-')
    if sf.exists():
        s=read(sf)
        for i,x in enumerate(s['swing'],1):
            if x['symbol'] not in swing:swing[x['symbol']]=idea(x,s['at'],i,s['breadth'])
for r in intra.values():
    if stamp(end)[11:16]>='15:00' and r['status']=='Waiting':r['status']='No trigger observed'
    if stamp(end)[11:16]>='15:16' and r['status']=='Triggered':r['status']='Missing 15:15 quote'
save('Intraday.csv',fields+'observations status trigger_IST observed_entry mark_IST mark gross_mark_Rs'.split(),map(marked,intra.values()))
save('Swing.csv',fields,map(marked,swing.values()))
for r in journal.values():
    for key in ('loggedAt','updatedAt','triggeredAt','resolvedAt'):r[key]=stamp(r.get(key))
save('Meridian-journal.csv','loggedAt symbol side scanPrice entry stop target score qualityScore regime status triggeredAt resolvedAt peak trough lastPrice updatedAt note'.split(),journal.values())
p=read(root/'closing-paper.gz') if (root/'closing-paper.gz').exists() else a['paper']
positions=[]
for status,group in [('Open',p['openPositions']),('Closed',p['closedTrades'])]:
    for x in group:
        positions.append(marked(dict(x,side='buy',status=status,paperPnL=x.get('pnl',round(x['qty']*x['lastPrice']-x['outlay'],2)))))
save('Swing-paper.csv','symbol status entryDate entry qty stop target outlay buyFee score daysHeld lastPrice exitDate exit reason fees paperPnL last last_trade_IST freshness'.split(),positions)
save('Portfolio.csv','check_IST startingCapital cash equity netReturnPct totalFees maxDrawdownPct niftyStatus'.split(),[dict(p,check_IST=p['lastCheckAt'])])
text=f"""Meridian | {day} | IST
Snapshots: {len(scans)} from {stamp(read(scans[0])['at'])} to {stamp(end)}. Last board scan {stamp(a['scan'])}.
First-seen intraday ideas: {len(intra)}. Verified swing ideas: {len(swing)}. Paper positions: {len(positions)}.
Intraday.csv uses available virtual cash at each scan, 0.5% risk and 10% allocation. Swing.csv uses the 210000 INR research budget, 1% risk and 15% allocation. These are alternative ideas. Never add their P&Ls together.
Intraday observations use fresh trades sampled after first sighting. A crossing before 15:00 within 1% is marked at the observed price. Later samples track stops, targets or 15:15. Gross marks exclude fees. Missed crossings and gaps are possible. Missing data does not imply no trade.
Swing.csv compares last available prices to proposed entries, without assuming fills. These are multi-day setups. Swing-paper.csv and Portfolio.csv reflect the actual simulation, including fees paid. Check stale marks before interpreting results.
Meridian-journal.csv preserves the app's own top picks, including earlier signals where quantities were never logged. Its status tracking differs from the independent samples.
Each scan-*.gz and swing-*.gz contains the full time-stamped data including changed levels, rankings and warnings. End-of-day marks are sampled quotes, not official closing prices.
"""
(root/'Readme.txt').write_text(text,encoding='utf8')

