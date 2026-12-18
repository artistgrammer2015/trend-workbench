import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MarketError, getCandles, getOlderHistory, getWorkbenchLiveQuote, getJournalMinutes, getSpotFlow, getBattleTape, searchInstruments, parseMarket, parseSearchMarket, parseInterval, normalizeSymbol, latestHistoryGap, resetMarketNetworkFailures, getStockBond, getBreakingNews, getEconCalendar, parseCalendarMonth, getTgbPopularity, createXFeedStore, XFeedConfigError, createSyncStore, SyncError, isSyncDoc } from './market-data.mjs';
import { createNetworkRouteMonitor } from './network-bootstrap.mjs';
import { createHistoryCache } from './history-cache.mjs';
import { createLlmService, LlmError } from './llm.mjs';

// Market adapters perform no requests at module load. Configure the existing
// user network route before starting the listener or making any market request.
const checkNetworkRoute=createNetworkRouteMonitor({onRouteChange:resetMarketNetworkFailures});
await checkNetworkRoute();

async function marketRequest(load){
  const route=await checkNetworkRoute();
  try{return await load();}catch(error){
    if(error instanceof MarketError&&error.status<500)throw error;
    // Retry once if the OS route changed during the failed request.
    if((await checkNetworkRoute(true)).revision===route.revision)throw error;
    return load();
  }
}

const appRoot=dirname(fileURLToPath(import.meta.url));
const publicRoot=resolve(appRoot,'public');
// The packager replaces this literal. An old process must never read a new
// release identity from files that were replaced while it was running.
const buildId='unpackaged';
const portIndex=process.argv.indexOf('--port');
const requestedPort=portIndex<0?43127:Number(process.argv[portIndex+1]);
if(!Number.isInteger(requestedPort)||(requestedPort!==0&&requestedPort<1024)||requestedPort>65535)throw new Error('Invalid local port');
let port,origin;
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.ico':'image/x-icon','.png':'image/png','.json':'application/json; charset=utf-8','.wav':'audio/wav','.txt':'text/plain; charset=utf-8'};
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
const windows=new Set();
const archive=createHistoryCache({getCandles,getOlderHistory,latestHistoryGap});
const llm=createLlmService(process.env.TREND_WORKBENCH_LLM_CONFIG?{configPath:process.env.TREND_WORKBENCH_LLM_CONFIG}:{});
const llmJobs=new Map();
const xFeed=createXFeedStore();
const sync=createSyncStore();
// 大V list cloud sync. The cloud copy (doc x-accounts) holds only the account list; the RSSHub address and key
// stay local. Pull at most every 60 s; a save is pushed right away. Sync failures never block the local feature.
let xVersion=null,xPulledAt=0,xSyncNote='';
async function pullXAccounts(force=false){
  if(!force&&Date.now()-xPulledAt<60000)return;
  xPulledAt=Date.now();
  try{
    if(!(await sync.getConfig()).enabled){xVersion=null;xSyncNote='';return;}
    const rec=await sync.pull('x-accounts');
    if(rec.version===0||!Array.isArray(rec.data)){xVersion=0;await pushXAccounts((await xFeed.getConfig()).accounts);return;}
    xVersion=rec.version;
    const local=(await xFeed.getConfig()).accounts;
    if(JSON.stringify(local)!==JSON.stringify(rec.data))await xFeed.saveConfig({accounts:rec.data});
    xSyncNote='';
  }catch(error){xSyncNote=error instanceof Error?error.message:'同步失败';}
}
async function pushXAccounts(accounts){
  try{
    if(!(await sync.getConfig()).enabled)return;
    try{xVersion=(await sync.push('x-accounts',{baseVersion:xVersion??0,data:accounts})).version;}
    catch(error){
      // Another computer saved first: the save made here is the newer intent, so write on top of the current copy.
      if(!(error instanceof SyncError)||error.status!==409)throw error;
      xVersion=(await sync.push('x-accounts',{baseVersion:error.current?.version??0,data:accounts})).version;
    }
    xSyncNote='';
  }catch(error){xSyncNote=error instanceof Error?error.message:'同步失败';}
}
async function xAccountsView(){await pullXAccounts(true);return {...await xFeed.getConfig(),syncNote:xSyncNote,synced:xVersion!==null&&!xSyncNote};}
async function saveXAccounts(body){
  await pullXAccounts(true);
  const view=await xFeed.saveConfig(body);
  if(body&&typeof body==='object'&&'accounts' in body)await pushXAccounts(view.accounts);
  return {...view,syncNote:xSyncNote,synced:xVersion!==null&&!xSyncNote};
}
const LLM_BODY_LIMIT=256*1024;
// Only the AI endpoints accept a body. A JSON content type cannot be sent by a
// plain cross-site form, and the Host/Origin checks above still apply.
async function readJson(req){
  if(!(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw new LlmError('需要 JSON 请求。',415);
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>LLM_BODY_LIMIT)throw new LlmError('请求内容过大。',413);chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new LlmError('JSON 格式错误。',400);}
}
let exitTimer;
function shutdown(){
  console.log('No workbench windows remain. Stopping local service.');
  for(const window of windows)window.end();
  server.closeAllConnections();
  server.close(()=>process.exit(0));
  setTimeout(()=>process.exit(0),1000).unref();
}
function scheduleExit(ms){clearTimeout(exitTimer);exitTimer=setTimeout(shutdown,ms);}

const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  // Loopback binding and an exact Host/Origin prevent unrelated web pages from
  // using the desktop service and its locally configured data feeds.
  if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host||''))return json(res,403,{error:'Local host only'});
  if(req.headers.origin&&![origin,`http://localhost:${port}`].includes(req.headers.origin))return json(res,403,{error:'Local origin only'});
  const reqPath=(req.url||'').split('?')[0];
  const llmPost=req.method==='POST'&&(['/api/llm/config','/api/llm/analyze','/api/x-feed/config','/api/sync/config'].includes(reqPath)||/^\/api\/sync\/doc\/[a-z-]+$/.test(reqPath));
  if(req.method!=='GET'&&req.method!=='HEAD'&&!llmPost)return json(res,405,{error:'Read-only endpoint'});
  try{
    const url=new URL(req.url||'/',origin);
    if(url.pathname==='/api/llm/config')return json(res,200,req.method==='POST'?await llm.saveConfig(await readJson(req)):await llm.getConfig());
    if(url.pathname==='/api/llm/analyze'){
      if(req.method!=='POST')return json(res,405,{error:'POST required'});
      const body=await readJson(req);
      if(llmJobs.size>=20)for(const [id,job] of llmJobs)if(job.status!=='running'){llmJobs.delete(id);if(llmJobs.size<20)break;}
      const id=randomUUID(),job={status:'running',startedAt:Date.now()};
      llmJobs.set(id,job);
      checkNetworkRoute().then(()=>body.kind==='sox'?llm.analyzeSox(body.context):llm.analyze(body.context)).then(
        result=>Object.assign(job,{status:'done',result}),
        error=>Object.assign(job,{status:'error',error:error instanceof Error?error.message:'AI 分析失败'}));
      setTimeout(()=>llmJobs.delete(id),15*60000).unref();
      return json(res,202,{id});
    }
    if(url.pathname==='/api/llm/job'){
      const job=llmJobs.get(url.searchParams.get('id')||'');
      return job?json(res,200,job):json(res,404,{error:'分析任务不存在或已过期。'});
    }
    if(url.pathname==='/health')return json(res,200,{app:'trend-workbench',version:'VERSION_FROM_PACKAGE',buildId,pid:process.pid,activeWindows:windows.size,autoExit:true});
    if(url.pathname==='/session'){
      if(req.method!=='GET')return json(res,405,{error:'GET required'});
      clearTimeout(exitTimer);
      windows.add(res);
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});
      res.write('event: connected\ndata: local-workbench\n\n');
      const heartbeat=setInterval(()=>res.write(': keepalive\n\n'),15000);
      res.on('close',()=>{clearInterval(heartbeat);windows.delete(res);if(!windows.size)scheduleExit(5000);});
      return;
    }
    if(url.pathname==='/api/search'){
      const q=url.searchParams.get('q')||'';
      if(q.length>60)throw new MarketError('搜索内容最多60个字符。',400);
      const market=parseSearchMarket(url.searchParams.get('market'));
      return json(res,200,await marketRequest(()=>searchInstruments(market,q)));
    }
    if(url.pathname==='/api/live-quote')return json(res,200,await marketRequest(()=>getWorkbenchLiveQuote(url.searchParams)));
    if(url.pathname==='/api/battle'){
      try{return json(res,200,await marketRequest(()=>getBattleTape(url.searchParams)));}
      catch(error){if(error instanceof RangeError)throw new MarketError(error.message,400);throw error;}
    }
    if(url.pathname==='/api/stock-bond')return json(res,200,await marketRequest(()=>getStockBond()));
    if(url.pathname==='/api/x-feed/config')return json(res,200,req.method==='POST'?await saveXAccounts(await readJson(req)):await xAccountsView());
    if(url.pathname==='/api/x-feed'){await pullXAccounts();return json(res,200,await xFeed.feed());}
    if(url.pathname==='/api/sync/config')return json(res,200,req.method==='POST'?await sync.saveConfig(await readJson(req)):await sync.getConfig());
    {const m=/^\/api\/sync\/doc\/([a-z-]+)$/.exec(url.pathname);
      if(m){if(!isSyncDoc(m[1]))return json(res,404,{error:'Unknown document'});
        return json(res,200,req.method==='POST'?await sync.push(m[1],await readJson(req)):await sync.pull(m[1]));}}
    if(url.pathname==='/api/popularity')return json(res,200,await marketRequest(()=>getTgbPopularity()));
    if(url.pathname==='/api/econ-calendar'){
      let month;try{month=parseCalendarMonth(url.searchParams.get('month'));}catch(error){throw new MarketError(error.message,400);}
      return json(res,200,await marketRequest(()=>getEconCalendar(month)));
    }
    if(url.pathname==='/api/news')return json(res,200,await marketRequest(()=>getBreakingNews()));
    if(url.pathname==='/api/history')return json(res,200,await marketRequest(()=>archive.older(url.searchParams)));
    if(url.pathname==='/api/candles'||url.pathname==='/api/cached-candles'){
      const market=parseMarket(url.searchParams.get('market'));
      const interval=parseInterval(url.searchParams.get('interval')||'1d',market);
      const symbol=url.searchParams.get('symbol');
      if(!symbol)throw new MarketError('缺少标的代码。',400);
      const limit=Number(url.searchParams.get('limit')||'800');
      if(!Number.isInteger(limit)||limit<1||limit>2000)throw new MarketError('K线数量须为1至2000。',400);
      const normalized=normalizeSymbol(market,symbol);
      if(url.pathname==='/api/cached-candles'){
        const snapshot=archive.preview(market,normalized,interval,Math.min(1000,limit));
        return json(res,snapshot?200:404,snapshot??{error:'没有已保存的历史K线。'});
      }
      return json(res,200,await marketRequest(()=>archive.candles(market,normalized,interval,limit)));
    }
    if(url.pathname==='/api/spot-flow'||url.pathname==='/api/journal-minutes'){
      try{
        await checkNetworkRoute();
        const load=url.pathname==='/api/spot-flow'?getSpotFlow:getJournalMinutes;
        return json(res,200,await load(url.searchParams));
      }catch(error){
        if(error instanceof RangeError)throw new MarketError(error.message,400);
        throw error;
      }
    }
    if(url.pathname.startsWith('/api/'))return json(res,404,{error:'Unknown endpoint'});
    let decoded;
    try{decoded=decodeURIComponent(url.pathname);}catch{return json(res,400,{error:'Invalid URL'});}
    if(decoded.includes('\\')||decoded.includes('\0'))return json(res,400,{error:'Invalid path'});
    const asset=resolve(publicRoot,'.'+(decoded==='/'?'/index.html':decoded));
    const rel=relative(publicRoot,asset);
    if(rel.startsWith('..')||!rel)return json(res,404,{error:'Not found'});
    const info=await stat(asset);
    if(!info.isFile())return json(res,404,{error:'Not found'});
    const type=mime[extname(asset)];
    if(!type)return json(res,404,{error:'Not found'});
    res.writeHead(200,{'Content-Type':type,'Content-Length':info.size,'Cache-Control':'no-cache'});
    res.end(req.method==='HEAD'?undefined:await readFile(asset));
  }catch(error){
    if(error?.code==='ENOENT')return json(res,404,{error:'Not found'});
    // A stale sync write returns the server copy so the page can merge and retry.
    if(error instanceof SyncError)return json(res,error.status,{error:error.message,...(error.current!==undefined?{current:error.current}:{})});
    const status=error instanceof MarketError||error instanceof LlmError||error instanceof XFeedConfigError?error.status:502;
    json(res,status,{error:error instanceof Error?error.message:'本机服务暂时无法取得行情。'});
  }
});
server.requestTimeout=60000;
server.headersTimeout=15000;
server.on('error',error=>{console.error(error.code||error.message);process.exitCode=1;});
server.listen(requestedPort,'127.0.0.1',()=>{
  port=server.address().port;
  origin=`http://127.0.0.1:${port}`;
  if(process.argv.includes('--announce-ready'))console.log(`TREND_WORKBENCH_READY ${port}`);
  console.log(`Trend Workbench ${origin} · pid ${process.pid}`);
  scheduleExit(90000);
});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,shutdown);
