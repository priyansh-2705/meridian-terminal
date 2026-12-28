import icons from "../lib/stockMarks.json";

export default function StockIcon({symbol, size=30}:{symbol:string;size?:number}) {
  const n=(icons as Record<string,number>)[symbol.toUpperCase()];
  const valid=Number.isInteger(n);
  const hue=Array.from(symbol).reduce((h,c)=>(h*31+c.charCodeAt(0))%360,0);
  return <span aria-hidden="true" className="stock-mark" style={{width:size,height:size,borderRadius:Math.round(size*.23),fontSize:Math.round(size*.36),
    ...(valid ? {backgroundImage:"url(/marks/"+Math.floor(n/256)+".webp)",backgroundSize:"1600% 1600%",backgroundPosition:(n%16)*100/15+"% "+(Math.floor(n/16)%16)*100/15+"%"} :
    {backgroundColor:"hsl("+hue+" 37% 22%)",color:"hsl("+hue+" 80% 82%)"})}}>
    {!valid && symbol.slice(0,2)}
  </span>;
}
