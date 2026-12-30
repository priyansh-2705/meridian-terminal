"use client";
import IntradaySpark from "./IntradaySpark";
import { useState,useEffect } from "react";
import { ArrowUpRight, ChevronRight, ChartNoAxesCombined, ScanLine, ChartCandlestick, Zap, Wallet, Bookmark, ArrowRight } from "lucide-react";
import { latest,usePrices } from "../lib/livePrices";
import {money,num,signed,type Snapshot,type Quote} from "../lib/types";

import {TickPrice} from "./TickPrice";
import {loadMarket} from "../lib/marketCache";
import StockIcon from "./StockIcon";
type Portfolio={startingCapital:number;cash:number;openPositions:{symbol:string;qty:number;lastPrice:number}[]};
type Props={s:Snapshot;pick:(sym:string)=>void;nav:(page:string)=>void;history:string[];edit:()=>void};

export function Ticker({quotes,pick}:{quotes:Quote[];pick:Props["pick"]}){
  return <div className="ticker-strip"><div>{quotes.filter(q=>q.sector==="Index").map(q=>
    <button key={q.symbol} onClick={()=>pick(q.symbol)} title={q.freshness}>
      <strong>{q.name}</strong><span><TickPrice value={q.price} plain/></span><b className={q.pct>=0?"pos":"neg"}>{signed(q.change)} ({signed(q.pct)}%)</b>
    </button>)}</div></div>
}
function Balance({nav}:{nav:Props["nav"]}){
  const [p,set]=useState<Portfolio|null>(null);
  const [error,fail]=useState(false);
  const feed=usePrices();
  useEffect(()=>{
    const c=new AbortController();
    async function refresh(){
      try{
        const r=await fetch("/api/upstox/paper-forward",{cache:"no-store",signal:c.signal});
        if(!r.ok)throw Error();
        const data=await r.json();
        if(!Array.isArray(data.openPositions))throw Error();
        if(!c.signal.aborted){set(data);fail(false)}
      }catch{if(!c.signal.aborted)fail(true)}
    }
    void refresh(); const t=setInterval(refresh,15000);
    return ()=>{clearInterval(t);c.abort()}
  },[]);
  let saved=0;
  const total=p?p.openPositions.reduce((a,x)=>{
    const t=latest(feed,x.symbol,null);
    if(t?.status!=="Recent")saved++;
    return a+x.qty*(t?.status==="Recent"?t.price:x.lastPrice);
  },p.cash):0;
  const pnl=total-(p?.startingCapital??0);
  return <section>
    <div className="explore-title"><h2>Paper portfolio</h2><button onClick={()=>nav("Paper trades")}>View all <ChevronRight size={15}/></button></div>
    <div className="balance-card">
      {!p?<span>{error?"Portfolio unavailable":"Checking balance…"}</span>:<>
        <span>Current value</span><strong>{money(total)}</strong>
        <dl>
          <div><dt>Net return</dt><dd className={pnl<0?"neg":"pos"}>{pnl<0?"−":"+"}{money(Math.abs(pnl))} ({signed(pnl*100/p.startingCapital)}%)</dd></div>
          <div><dt>Available cash</dt><dd>{money(p.cash)}</dd></div>
          <div><dt>Open positions</dt><dd>{p.openPositions.length}</dd></div>
        </dl>
        <div className="balance-icons">{p.openPositions.slice(0,6).map(x=><a key={x.symbol} title={x.symbol} aria-label={x.symbol} href={"#stock?symbol="+encodeURIComponent(x.symbol)}><StockIcon symbol={x.symbol} size={27}/></a>)}<small>{error?"Update failed":saved?"Saved prices":"Paper only"}</small></div>
      </>}
    </div>
  </section>
}

const tools=[
  ["Intraday ideas","Opportunities",Zap,"#ffc36d"],
  ["Swing plans","Swing plans",ChartNoAxesCombined,"#6ce1bb"],
  ["Stock scanner","Stock scanner",ScanLine,"#86bbff"],
  ["Market check","Market check",ChartCandlestick,"#d7a7ff"],
  ["Paper trades","Paper trades",Wallet,"#ff9f91"]
] as const;
export default function Explore({s,pick,nav,history,edit}:Props){
  const [rising,setRising]=useState(true);
  const [more,setMore]=useState(false);
  const equities=s.quotes.filter(q=>q.sector!=="Index");
  const find=(k:string)=>equities.filter(q=>q.symbol===k);
  const seen=history.flatMap(find);
  const recent=[...seen,...equities.filter(x=>!seen.includes(x))].slice(0,8);
  const movers=equities.filter(q=>rising?q.pct>0:q.pct<0).sort((a,b)=>rising?b.pct-a.pct:a.pct-b.pct);
  return <div className="explore-grid">
    <div className="explore-col">
      <section>
        <div className="explore-title"><h2>{seen.length>=8?"Recently viewed":seen.length?"Recent & in focus":"In focus"}</h2><button onClick={()=>nav("Stock scanner")}>All stocks <ChevronRight size={15}/></button></div>
        <div className="symbol-ribbon">{recent.map(q=><button key={q.symbol} onClick={()=>pick(q.symbol)} title={q.name}>
          <StockIcon symbol={q.symbol} size={38}/><strong>{q.symbol}</strong>
          <span className={q.pct>=0?"pos":"neg"}>{signed(q.pct)}%</span>
        </button>)}</div>
      </section>
      <section>
        <div className="explore-title"><h2>Market movers</h2>
          <div className="move-toggle">{["Gainers","Losers"].map((v,i)=><button key={v} aria-pressed={rising===(i===0)} onClick={()=>{setRising(i===0);setMore(false)}}>{v}</button>)}</div>
        </div>
        <div className="movers">{movers.slice(0,more?undefined:4).map(q=>
          <button className="quote-tile" onPointerEnter={()=>{void loadMarket("/api/upstox/quote?symbol="+encodeURIComponent(q.symbol)).catch(()=>{})}} key={q.symbol} onClick={()=>pick(q.symbol)} title={q.name+" · "+q.freshness}>
            <StockIcon symbol={q.symbol} size={40}/>
            <strong>{q.name}</strong>
            <div className="mini-line"><IntradaySpark symbol={q.symbol} quote={q} fill/></div>
            <b><TickPrice value={q.price}/></b><span className={q.pct>=0?"pos":"neg"}>{signed(q.change)} ({signed(q.pct)}%)</span>
          </button>)}
        </div>
        {!movers.length&&<p className="muted">No matching stocks in the current overview.</p>}
        <div className="mover-foot"><span>1D · 1 min · From {equities.length} overview stocks</span>{movers.length>4&&<button onClick={()=>setMore(!more)}>{more?"Show less":"See more"} <ArrowRight size={14}/></button>}</div>
      </section>
      <Watchlist s={s} pick={pick} edit={edit}/>
    </div>
    <div className="explore-col">
      <Balance nav={nav}/>
      <section><div className="explore-title"><h2>Trading tools</h2></div>
      <div className="tool-sheet">{tools.map(([label,target,Icon,color])=><button key={label} onClick={()=>nav(target)}>
        <span style={{color,background:color+"16"}}><Icon size={19}/></span><b>{label}</b><ChevronRight size={16}/></button>)}</div></section>
      <button className="open-terminal" onClick={()=>nav("Market overview")}>Open chart terminal <ArrowUpRight size={17}/></button>
    </div>
  </div>
}


export function Watchlist({s,pick,edit}: Pick<Props,"s"|"pick"|"edit">) {
 const [saved,setSaved]=useState<string[]>([]);
 useEffect(()=>{try{const a=JSON.parse(localStorage.getItem("meridian.stockStars")||"[]");if(Array.isArray(a))setSaved(a.filter(x=>typeof x==="string"))}catch{}},[]);
  return (
      <section>
        <div className="explore-title" id="my-watchlist"><h2>Watchlist</h2><button onClick={edit}><Bookmark size={15}/> Edit list</button></div>
        <div className="watch-sheet">
          {s.watchlist.flatMap(k=>s.quotes.filter(q=>q.symbol===k)).map(q=><button key={q.symbol} onClick={()=>pick(q.symbol)}>
            <StockIcon symbol={q.symbol} size={34}/><strong>{q.name}</strong>
            <div className="mini-line"><IntradaySpark symbol={q.symbol} quote={q}/></div>
            <b><TickPrice value={q.price}/></b><span className={q.pct>=0?"pos":"neg"}>{signed(q.pct)}%</span>
          </button>)}
          {saved.map(k=><button key={k} onClick={()=>location.hash="stock?symbol="+encodeURIComponent(k)}><StockIcon symbol={k} size={34}/><strong>{k}</strong><div className="mini-line"><IntradaySpark symbol={k}/></div><span>NSE · Saved on device</span><ChevronRight/></button>)}
          {!saved.length&&!s.watchlist.length&&<button onClick={edit}>Add stocks to your watchlist</button>}
        </div>
      </section>
  );
}
