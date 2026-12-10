import type {Instrument, Market} from './market-types';

// Portable watchlist file, so a watchlist can move between machines (Mac and
// Windows keep browser storage in different, OS-managed places).
const MARKETS:Market[]=['crypto','us','cn','kr','jp','hk','commodity'];
export const WATCHLIST_FILE_KIND='trend-workbench-watchlist';
const MAX_ITEMS=500;

export function isInstrument(i:unknown):i is Instrument{
  const v=i as Record<string,unknown>;
  return !!v&&typeof v==='object'&&typeof v.id==='string'&&typeof v.symbol==='string'&&typeof v.name==='string'
    &&MARKETS.includes(v.market as Market)&&v.id.length<=80&&v.symbol.length<=40&&v.name.length<=120;
}

export function serializeWatchlist(items:Instrument[],now=new Date()):string{
  return JSON.stringify({kind:WATCHLIST_FILE_KIND,version:1,exportedAt:now.toISOString(),count:items.length,items},null,2);
}

/** Parse an exported file (or a bare array of instruments). Throws on anything else. */
export function parseWatchlistFile(text:string):Instrument[]{
  let raw:unknown;
  try{raw=JSON.parse(text);}catch{throw new Error('文件不是有效的 JSON。');}
  const obj=raw as {kind?:unknown;items?:unknown};
  const items=Array.isArray(raw)?raw:obj&&obj.kind===WATCHLIST_FILE_KIND?obj.items:null;
  if(!Array.isArray(items))throw new Error('这不是工作台导出的自选文件。');
  if(items.length>MAX_ITEMS)throw new Error(`自选最多 ${MAX_ITEMS} 个。`);
  const valid=items.filter(isInstrument).map(i=>({id:i.id,symbol:i.symbol,name:i.name,market:i.market,
    exchange:typeof i.exchange==='string'?i.exchange:'',currency:typeof i.currency==='string'?i.currency:'',
    ...(typeof i.contract==='string'&&{contract:i.contract})}));
  if(!valid.length)throw new Error('文件里没有可用的自选标的。');
  return valid;
}

/** Same listing regardless of how the id was written: market + upper-cased symbol (+ futures contract). */
export function instrumentKey(i:Pick<Instrument,'market'|'symbol'|'contract'>):string{
  return `${i.market}:${i.symbol.trim().toUpperCase()}${i.contract?`:${i.contract.trim().toUpperCase()}`:''}`;
}

/** Keep the current order and append imported instruments that are not already present (nor repeated in the file). */
export function mergeWatchlists(current:Instrument[],imported:Instrument[]):{list:Instrument[];added:number;existing:number;repeated:number}{
  const keys=new Set(current.map(instrumentKey)),ids=new Set(current.map(i=>i.id)),seen=new Set<string>();
  const fresh:Instrument[]=[];let existing=0,repeated=0;
  for(const i of imported){
    const key=instrumentKey(i);
    if(seen.has(key)){repeated++;continue;}
    seen.add(key);
    if(keys.has(key)||ids.has(i.id)){existing++;continue;}
    keys.add(key);ids.add(i.id);fresh.push(i);
  }
  return {list:[...current,...fresh],added:fresh.length,existing,repeated};
}

/** Move one instrument next to another in the full list (works for a filtered view too). */
export function moveInstrument(list:Instrument[],fromId:string,toId:string,place:'before'|'after'):Instrument[]{
  if(fromId===toId)return list;
  const item=list.find(i=>i.id===fromId);
  if(!item||!list.some(i=>i.id===toId))return list;
  const rest=list.filter(i=>i.id!==fromId);
  const at=rest.findIndex(i=>i.id===toId)+(place==='after'?1:0);
  return [...rest.slice(0,at),item,...rest.slice(at)];
}
