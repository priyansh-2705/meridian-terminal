"""Read-only local Meridian research capture, one IST session."""
import datetime as dt, gzip, json, os, sys, time, urllib.request, traceback
from pathlib import Path
IST=dt.timezone(dt.timedelta(hours=5, minutes=30))
def now(): return dt.datetime.now(IST)
day=sys.argv[1]
dt.date.fromisoformat(day)
base=Path(__file__).resolve().parents[1]/'backups'
root=base/'daily_reviews'/day
root.mkdir(parents=True,exist_ok=True)
url='http://127.0.0.1:3002/api/upstox/'
def read(name,data=None):
    request=urllib.request.Request(url+name, None if data is None else json.dumps(data).encode(),headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(request,timeout=18) as r: return json.load(r)
def dump(path,data):
    tmp=path.with_suffix('.part')
    with gzip.open(tmp,'wt',encoding='utf-8',compresslevel=3) as f: json.dump(data,f,separators=(',',':'))
    os.replace(tmp,path)
def log(msg):
    with (root/'recorder.log').open('a',encoding='utf-8') as f: print(now().isoformat(),msg,file=f)
def journal():
    items=json.loads((base/'signal_journal.json').read_text(encoding='utf8'))
    return [i for i in items if i['session']==day]
def main():
    import msvcrt
    lock=(root/'recorder.lock').open('ab')
    msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
    last=None
    log('Started '+str(os.getpid()))
    while now().date().isoformat()==day and now().strftime('%H:%M')<'15:33':
        start=time.monotonic()
        try:
            p=read('paper-forward')
            cash=min(210000,int(p['cash']))
            if cash<=0: raise ValueError('No available paper cash')
            a=read('plans',dict(capital=cash,risk=0.5,allocation=10,cost=15))
            stamp=a.get('completed')
            if stamp and stamp!=last and not a.get('expired') and a.get('session')==day:
                at=now()
                picks=[x for x in a['rows'] if x.get('plan') and not x.get('reason')] if a['mode']=='intraday' else []
                quotes={x['symbol']:[x.get('price'),x.get('trade')] for x in a['rows']}
                data=dict(at=at.timestamp(),capital=210000,intradayCapital=cash,mode=a['mode'],scan=stamp,
                    breadth=a['breadth'],error=a.get('error'),paper=p,quotes=quotes,intraday=picks,journal=journal())
                dump(root/f'scan-{stamp}.gz',data)
                last=stamp
                log(f"scan {stamp} intraday={len(picks)} quotes={len(quotes)} mode={a['mode']}")
                if at.strftime('%H:%M')<'15:30':
                    s=read('swing-plans',dict(capital=210000,bracket='swing',risk=1,allocation=15,slippageBps=10))
                    rows=[x for x in s['rows'] if x.get('plan') and not x.get('reason') and x.get('verified')]
                    dump(root/f'swing-{stamp}.gz',dict(at=now().timestamp(),scan=s.get('completed'),error=s.get('error'),breadth=s['breadth'],swing=rows))
                    log(f"swing {stamp} verified setups={len(rows)}")
                report()
            elif now().strftime('%H:%M')>='15:30':
                dump(root/'closing-paper.gz',p)
                report()
        except Exception as e: log(type(e).__name__+' at '+str(traceback.extract_tb(e.__traceback__)[-1].lineno))
        time.sleep(max(2,12-(time.monotonic()-start)))
    report()
    log('Session complete')
def report():
    import subprocess
    script=Path(__file__).with_name('meridian_review.py')
    if script.exists():
        subprocess.run([sys.executable,'-B',str(script),day],check=True,timeout=45)
if __name__=='__main__': main()

