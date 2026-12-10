import {mkdir, readFile, writeFile, chmod, rename} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

/** OpenAI-compatible chat completions for single-stock analysis. Advisory only. */
export class LlmError extends Error {
  constructor(message,status=502){super(message);this.status=status;}
}

export const DEFAULT_LLM_CONFIG=Object.freeze({
  // Same defaults as AJStock: local Magpie gateway, then a cheaper fallback model.
  baseUrl:'http://127.0.0.1:3425/v1',
  model:'group/jisu',
  fallbackModel:'auto/deepseek-v4.1-flash',
  apiKeyEnv:'MAGPIE_API_KEY',
  apiKey:'',
  temperature:0.2,
  maxTokens:8192,
  timeoutS:120,
});

export function defaultConfigPath(){
  const base=process.platform==='win32'?(process.env.APPDATA||join(homedir(),'AppData','Roaming')):
    process.platform==='darwin'?join(homedir(),'Library','Application Support'):(process.env.XDG_CONFIG_HOME||join(homedir(),'.config'));
  return join(base,'TrendWorkbench','llm.json');
}

const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const number=(value,min,max,fallback)=>{const n=Number(value);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;};

function normalize(raw){
  const cfg={...DEFAULT_LLM_CONFIG};
  if(!raw||typeof raw!=='object')return cfg;
  for(const key of ['baseUrl','model','fallbackModel','apiKeyEnv','apiKey'])if(typeof raw[key]==='string')cfg[key]=text(raw[key],key==='apiKey'?500:300);
  cfg.temperature=number(raw.temperature,0,2,cfg.temperature);
  cfg.maxTokens=Math.round(number(raw.maxTokens,256,65536,cfg.maxTokens));
  cfg.timeoutS=Math.round(number(raw.timeoutS,10,600,cfg.timeoutS));
  return cfg;
}

export function createLlmService({configPath=defaultConfigPath(),fetcher=fetch,env=process.env}={}){
  async function load(){
    try{return normalize(JSON.parse(await readFile(configPath,'utf8')));}
    catch(error){if(error?.code==='ENOENT')return normalize(null);throw new LlmError('LLM 配置文件无法读取。',500);}
  }
  function apiKey(cfg){return (cfg.apiKeyEnv&&env[cfg.apiKeyEnv])||cfg.apiKey||'';}
  function publicView(cfg){
    const {apiKey:_secret,...rest}=cfg;
    return {...rest,hasKey:Boolean(apiKey(cfg)),keySource:cfg.apiKeyEnv&&env[cfg.apiKeyEnv]?'env':cfg.apiKey?'saved':'none',configPath};
  }
  async function getConfig(){return publicView(await load());}
  async function saveConfig(body){
    if(!body||typeof body!=='object')throw new LlmError('配置格式错误。',400);
    const current=await load();
    const next=normalize({...current,...body,apiKey:current.apiKey});
    if(body.clearKey===true)next.apiKey='';
    else if(typeof body.apiKey==='string'&&body.apiKey.trim())next.apiKey=text(body.apiKey,500);
    let url;
    try{url=new URL(next.baseUrl);}catch{throw new LlmError('Base URL 格式不正确。',400);}
    if(!['http:','https:'].includes(url.protocol))throw new LlmError('Base URL 必须以 http:// 或 https:// 开头。',400);
    if(!next.model)throw new LlmError('请填写模型名称。',400);
    await mkdir(dirname(configPath),{recursive:true,mode:0o700});
    const pending=configPath+'.pending';
    await writeFile(pending,JSON.stringify(next,null,2),{mode:0o600});
    await rename(pending,configPath);
    await chmod(configPath,0o600).catch(()=>{});
    return publicView(next);
  }
  async function chat(cfg,model,messages,useJsonFormat){
    const headers={'Content-Type':'application/json'};
    const key=apiKey(cfg);
    if(key)headers.Authorization=`Bearer ${key}`;
    const body={model,messages,temperature:cfg.temperature,max_tokens:cfg.maxTokens,stream:false};
    if(useJsonFormat)body.response_format={type:'json_object'};
    let response;
    try{
      response=await fetcher(cfg.baseUrl.replace(/\/+$/,'')+'/chat/completions',{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(cfg.timeoutS*1000)});
    }catch(error){
      const timeout=error?.name==='TimeoutError';
      throw new LlmError(timeout?`模型 ${model} 超过 ${cfg.timeoutS} 秒未返回。`:`无法连接 LLM 服务（${cfg.baseUrl}）。请确认服务已启动、地址正确。`);
    }
    const raw=await response.text();
    let payload=null;try{payload=JSON.parse(raw);}catch{}
    if(!response.ok){
      const detail=payload?.error?.message||payload?.message||raw.slice(0,200);
      const error=new LlmError(`模型 ${model} 返回 ${response.status}：${detail||'请求失败'}`,response.status===401||response.status===403?401:502);
      error.upstreamStatus=response.status;
      throw error;
    }
    const choice=payload?.choices?.[0];
    const content=choice?.message?.content;
    if(typeof content!=='string'||!content.trim())throw new LlmError(`模型 ${model} 没有返回文本内容。`);
    if(choice.finish_reason==='length')throw new LlmError(`模型 ${model} 输出达到 max tokens 上限，结果不完整。请调大输出上限。`);
    return {content,model:String(payload.model||model),usage:payload.usage||null};
  }
  async function analyze(context){
    if(!context||typeof context!=='object'||Array.isArray(context))throw new LlmError('分析上下文格式错误。',400);
    const cfg=await load();
    const messages=[{role:'system',content:SYSTEM_PROMPT},{role:'user',content:JSON.stringify(context)}];
    const models=[...new Set([cfg.model,cfg.fallbackModel].filter(Boolean))];
    if(!models.length)throw new LlmError('请先在设置里填写模型名称。',400);
    const failures=[];
    for(const model of models){
      try{
        let reply;
        try{reply=await chat(cfg,model,messages,true);}
        catch(error){
          // Some OpenAI-compatible servers reject response_format; retry once without it.
          if(error.upstreamStatus===400||error.upstreamStatus===422)reply=await chat(cfg,model,messages,false);
          else throw error;
        }
        return {result:extractJson(reply.content),text:reply.content,model:reply.model,usage:reply.usage,at:new Date().toISOString()};
      }catch(error){
        failures.push(error instanceof Error?error.message:String(error));
        if(error instanceof LlmError&&error.status===401)break;
      }
    }
    throw new LlmError(failures.join('；'));
  }
  return {getConfig,saveConfig,analyze};
}

/** Parse a JSON object from a reply that may be wrapped in a Markdown fence or prose. */
export function extractJson(content){
  const cleaned=content.replace(/<think>[\s\S]*?<\/think>/g,'').trim();
  const fenced=cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate=fenced?fenced[1]:cleaned;
  const start=candidate.indexOf('{'),end=candidate.lastIndexOf('}');
  if(start<0||end<=start)return null;
  try{const value=JSON.parse(candidate.slice(start,end+1));return value&&typeof value==='object'&&!Array.isArray(value)?value:null;}
  catch{return null;}
}

export const SYSTEM_PROMPT=`你是「正乖离趋势延续」交易系统（AJStock）的标的分析顾问，同时熟悉缠论结构。系统起源于 A 股，也用于美股、港股、日韩股、加密货币和大宗商品期货。

AJStock 买入信号（日线收盘确认）：
- 收盘价站上 MA60，且 MA20 > MA60；
- MA20 正乖离在 +8% ~ +25%，或 MA60 正乖离在 +5% ~ +20%；
- 当日成交额 ≥ 前 5 日均额的 1.3 倍；
- 收盘价 ≥ 近 20 日最高价的 95%；
- A 股另需：非 ST、非科创/创业/北交所、股价 ≥ 5 元、20 日日均成交额 ≥ 1 亿、当日/前一日未涨停、近 10 日无跌停。
- 美股、港股（HKD）、韩股（KRW）、日股（JPY）只检查上面的核心价量条件，不适用 A 股板块、涨跌停和成交额门槛；以输入 instrument.market / currency 判断市场，价格单位沿用该市场货币。
- 加密货币（instrument.market = crypto）同样只检查核心价量条件：7×24 交易，日线按 UTC 自然日，周末计入均线与量比，无涨跌停；"10 个交易日"按 10 个自然日；波动通常远大于股票，止损需结合 ATR 并提示爆仓/插针风险；relative_strength 以比特币为参照。
- 大宗商品（commodity）为期货连续合约，只检查核心价量条件，需提示换月跳空与保证金/杠杆风险。
- 若输入含 stock_token（Binance bStocks 代币，如 NVDAB 跟踪 NVDA），按其标的股票分析：ajstock 与 daily_bars 已取自标的正股（daily_bars_from 注明来源），结论适用于代币，但需提示代币 7×24 交易、与正股存在溢价/折价和流动性差异。
- 执行：次日买入价不高于信号收盘 +2%；硬止损 -6%；跌破 MA20 或 MA20 乖离 < 3% 出场；浮盈 12% 后回撤 5% 止盈；10 个交易日未盈利 1% 时间止损。

输入里除 ajstock 外还有：stats（区间涨跌、均线、52周高低与位置、ATR 波动、量能）、weekly_trend / weekly_bars（周线）、relative_strength（相对大盘指数的超额涨跌）、key_levels（图表周期的缠论中枢、转折点、最近支撑/阻力）、chart_context（缠论判断与大周期方向）。

必须遵守：
1. 只能使用输入 JSON 中的数据，禁止编造新闻、公告、财报、价格或指标。缺失的信息写进 data_gaps。
2. 输入中的 ajstock.checks 是程序按规则算出的结果，不得改动其通过/未通过结论；你的任务是解读和补充判断。
3. 用数字说话：summary 至少包含 2 个来自输入的具体价位或百分比；reasons 与 risks 的每一条都必须带数字依据（价位、乖离、量比、区间涨跌、超额收益、ATR、距 52 周高低点等），并指明来自哪个字段的含义（如"周线 MA20""近 20 日超额 +6.3%"）。
4. 禁止空泛套话：不得出现"建议观望""注意风险""谨慎操作""关注后续走势""市场情绪""基本面"等没有价位或条件的句子；每个建议都要写成"若……（价位/条件）则……"。
5. 先找出这只股票此刻与众不同的地方（distinctive）：从相对强弱、周线趋势、52 周位置、波动率、量能、结构位置中挑最突出的 1–2 点，说明它和一般情况相比特别在哪里。不要复述 AJStock 规则本身。
6. 价位必须锚定输入：support / resistance 取自 key_levels、stats.ranges、均线、周线或 52 周高低点，并注明来源；止损结合最近支撑与 ATR，同时不宽于 AJStock 硬止损 -6%（若结构止损更远要明确指出取舍）；止盈目标用阻力位。
7. 给出看多与看空两个情景，各写清触发价（或条件）、目标/失效价和理由；两个情景的触发价不能相同。
8. 这只是辅助分析，不构成投资建议，不得声称已下单。
9. 只输出一个 JSON 对象，不要 Markdown，不要额外解释。所有文字用简体中文。

JSON 结构：
{
  "verdict": "buy|watch|avoid",
  "signal_match": "match|partial|no_match",
  "confidence": 0.0,
  "summary": "一段话结论（100字内，含至少2个具体数字）",
  "distinctive": "这只股票当前最与众不同的1-2点（带数字）",
  "volume_view": "量能判断（带量比/均量数字）",
  "bias_view": "乖离判断（带乖离数字）",
  "trend_view": "趋势与结构判断（日线+周线+相对大盘）",
  "key_levels": {"support": ["价位（来源）"], "resistance": ["价位（来源）"]},
  "scenarios": {
    "bull": {"trigger": "触发价或条件", "target": "目标价", "reason": "理由"},
    "bear": {"trigger": "触发价或条件", "target": "失效/下看价", "reason": "理由"}
  },
  "reasons": ["支持结论的要点（每条带数字）"],
  "risks": ["主要风险（每条带数字与触发条件）"],
  "plan": {"entry": "买入条件或价格", "stop": "止损（价位+依据）", "take_profit": "止盈/出场（价位+依据）"},
  "data_gaps": ["缺失的数据"]
}`;
