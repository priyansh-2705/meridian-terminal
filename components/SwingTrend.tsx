"use client";
import { useEffect, useId, useState } from "react";
import { money, signed } from "../lib/types";

type Point = { time: string; close: number };
const label = (d: string) => new Date(d.slice(0,10)+"T12:00:00").toLocaleDateString("en-GB", {day:"numeric",month:"short"});
export default function SwingTrend({symbol}: {symbol:string}) {
  const id = useId().replace(/[^a-z0-9]/gi,"");
  const [points,setPoints] = useState<Point[] | null>(null);
  const [range,setRange] = useState(3);
  const [hover,setHover] = useState<number | null>(null);
  useEffect(()=>{
    const c = new AbortController();
    async function load(){
      try {
        const r = await fetch("/api/upstox/history?months=6&symbol="+encodeURIComponent(symbol),{signal:c.signal,cache:"no-store"});
        if(!r.ok) throw Error();
        const data = await r.json();
        if(!c.signal.aborted) setPoints(data.bars.filter((b:Point)=>b.time && Number.isFinite(b.close) && b.close>0));
      } catch { if(!c.signal.aborted) setPoints([]); }
    }
    void load();
    return ()=>c.abort();
  },[symbol]);
  if(!points || points.length<2) return <div className="trend-empty">{points ? "Daily price history unavailable" : "Loading daily prices…"}</div>;
  const bars = points.slice(-range*21);
  const prices = bars.map(x=>x.close);
  const low=Math.min(...prices),high=Math.max(...prices);
  const x=(i:number)=>i*600/(bars.length-1);
  const y=(v:number)=>high===low?85:155-140*(v-low)/(high-low);
  const last=bars.length-1;
  const change=(prices[last]/prices[0]-1)*100;
  const color=change>=0?"var(--mint)":"var(--red)";
  const path=prices.map((v,i)=>(i?"L":"M")+x(i)+","+y(v)).join(" ");
  const focus=hover??last;
  return <div className="trend">
    <div className="trend-controls">
      <span>{hover===null?<><b style={{color}}>{signed(change,2)}%</b> · {bars.length} sessions</>:<>{label(bars[focus].time)} · <b>{money(prices[focus])}</b></>}</span>
      <div>{[1,3,6].map(n=><button type="button" key={n} aria-pressed={range===n} onClick={()=>{setHover(null);setRange(n)}}>{n}M</button>)}</div>
    </div>
    <svg viewBox="0 0 600 170" preserveAspectRatio="none" role="img" aria-label={symbol+" daily closes from "+money(prices[0])+" to "+money(prices[last])}
      onPointerLeave={()=>setHover(null)}
      onPointerMove={e=>{const box=e.currentTarget.getBoundingClientRect();setHover(Math.max(0,Math.min(last,Math.round(last*(e.clientX-box.left)/box.width))))}}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop stopColor={color} stopOpacity=".22"/><stop offset="1" stopColor={color} stopOpacity="0"/></linearGradient></defs>
      {[15,85,155].map(h=><line key={h} x2="600" y1={h} y2={h} stroke="currentColor" opacity=".10" strokeDasharray="3 5"/>)}
      <path d={path+" L600,170 L0,170 Z"} fill={"url(#"+id+")"}/>
      <path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
      {hover!==null && <line x1={x(focus)} x2={x(focus)} y2="170" stroke="currentColor" opacity=".5" strokeDasharray="4 3"/>}
      <circle cx={x(focus)} cy={y(prices[focus])} r="4" fill={color} stroke="var(--panel)" strokeWidth="2"/>
    </svg>
    <div className="trend-foot"><span>{label(bars[0].time)}</span><span>Daily closes</span><span>{label(bars[last].time)}</span></div>
  </div>;
}
