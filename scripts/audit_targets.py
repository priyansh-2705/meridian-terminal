"""Offline paper research. Run python -m scripts.audit_targets YYYY-MM-DD."""
import sys
from datetime import date
from backend import quant_lab as q
import gzip,json,pathlib,copy,statistics,collections
from datetime import datetime
from backend import room,market_plans as mp
from backend.market import IST
day=date.fromisoformat(sys.argv[1]).isoformat()
p=pathlib.Path('backups/daily_reviews')/day
ideas={}
# The saved candidate had already passed the original, stricter band check.
# During replay only decrease its target distance, never widen it.
for path in sorted(p.glob('scan-*.gz')):
 f=json.load(gzip.open(path));now=datetime.fromtimestamp(f['at'],IST)
 for (sym,side),pair in ideas.items():
  if sym not in f['quotes']:continue
  px,t=f['quotes'][sym]
  if not 0<=f['at']-t<=60:continue
  at=datetime.fromtimestamp(t,IST);m=at.hour*60+at.minute
  d=1 if side=='buy' else -1
  for idx,a in enumerate(pair):
   if not a or 'result' in a or t<=a['seen']:continue
   if 'fill' not in a:
    if m>=900 or d*(px-a['entry'])<0:continue
    if abs(px/a['entry']-1)>.01:a['result']='gap';continue
    if idx and d*(a['target']-px)<d*(px-a['stop']):a['result']='gap';continue
    a['fill']=px;a['seen']=t
    continue
   if d*(px-a['stop'])<=0:result='stop'
   elif d*(px-a['target'])>=0:result='target'
   elif m>=915:result='time'
   else:continue
   qty=a['quantity'];e=a['fill']
   fees=mp.estimate_mis_charges(e,px,qty,side)['withBrokerage']
   a.update(result=result,net=100*(d*(px-e)*qty-fees)/(qty*e))
 if now.hour*60+now.minute>=900:continue
 for r in f['intraday']:
  if not r.get('plan'):continue
  a=r['plan'];s=r['symbol'];k=(s,a['side'])
  if k in ideas:continue
  a['seen']=f['at']
  b=copy.deepcopy(r)
  mp.screen(b,dict(tickPaise=round(r['tick']*100),ceiling=1e7,floor=0),mp.Budget(capital=int(f['intradayCapital'])),'intraday',room.profile(s,day,day),now)
  ideas[k]=[a,b.get('plan')]
for i in (0,1):
 plans=[pair[i] for pair in ideas.values() if pair[i]]
 values=[v['net'] for v in plans if 'net' in v]
 print('Intraday',('baseline','adaptive')[i],len(plans),len(values),collections.Counter(v.get('result') for v in plans),sum(v>0 for v in values),statistics.mean(values) if values else None)

n,r,_=q._load_index_context()
files=sorted((pathlib.Path("backups/daily_candles")/day).glob("*.json"))
if not files:
    raise SystemExit("No saved daily history")
print(len(files),"daily history files. Trailing test windows per symbol, not independent holdouts.")
for strategy in ("momentum","mean_reversion"):
    variants=[q.QuantRequest(strategy=strategy,niftyFilter=strategy=="momentum",adaptive=x)
              for x in (False,True)]
    out=[[],[]]
    for f in files:
        bars=[b for b in q._load_bars_file(f) if b["time"][:10]<day]
        for k,req in enumerate(variants):
            trades,_,_=q._simulate_symbol_trades(f.stem,bars,req,2,n,r)
            out[k].extend(x for x in trades if x["oos"])
    for req,trades in zip(variants,out):
        print(strategy,req.adaptive,q._summarize_trades(trades),q.simulate_portfolio(trades,req),flush=True)
