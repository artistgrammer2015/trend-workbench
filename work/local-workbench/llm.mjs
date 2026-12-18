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
  async function analyzeSox(context){
    if(!context||typeof context!=='object'||Array.isArray(context))throw new LlmError('分析上下文格式错误。',400);
    const cfg=await load();
    const messages=[{role:'system',content:SOX_SYSTEM_PROMPT},{role:'user',content:JSON.stringify(context)}];
    const models=[...new Set([cfg.model,cfg.fallbackModel].filter(Boolean))];
    if(!models.length)throw new LlmError('请先在设置里填写模型名称。',400);
    const failures=[];
    for(const model of models){
      try{const reply=await chat(cfg,model,messages,false);return {text:reply.content,model:reply.model,usage:reply.usage,at:new Date().toISOString()};}
      catch(error){failures.push(error instanceof Error?error.message:String(error));if(error instanceof LlmError&&error.status===401)break;}
    }
    throw new LlmError(failures.join('；'));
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
  return {getConfig,saveConfig,analyze,analyzeSox};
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

export const SOX_SYSTEM_PROMPT=`你是费城半导体板块（SOX）的盘面分析师，熟悉半导体产业链与缠论/趋势结构。

数据背景：
- 输入是一组通过 Binance「币股」(tokenized stock) 实时监测的费半成分股，符号形如 NVDAB 跟踪美股 NVDA，7×24 交易、价格跟踪美股标的，存在溢价/折价与流动性差异。
- 涨跌幅 pct_24h 为 Binance「滚动 24 小时」口径（当前价对比正好 24 小时前），不是美股当日涨跌，也不锚定任何固定时刻，分析时注意这一点。
- 以 NVDA 为基准：rel_to_nvda = 该股 pct_24h 减 NVDA 的 pct_24h；status：benchmark=NVDA 本身，opposite=与 NVDA 方向相反，diverging=同向但差 ≥2 个百分点，aligned=基本同步。
- trend 是近约 24 小时的价格采样（从早到晚），用于判断走势形态（持续上行 / 冲高回落 / 低位反抽 / 震荡 / 拐头）。
- references 是指数与杠杆 ETF 的币股：QQQ=纳指100，TQQQ/SQQQ=纳指 3 倍做多/做空；SOXX=费半指数，SOXL/SOXS=费半 3 倍做多/做空。用它们判断大盘(纳指) vs 板块(费半)的相对强弱、以及多空杠杆资金情绪；它们不参与背离判定。
- market_hours 指示美股是否处于常规交易时段；休市时币股大多停在收盘价附近、仅有稀疏盘后成交，此时"异动"参考意义弱，必须说明。
- 权重与指数贡献：每只 soxx_weight 是它在费半指数 ETF（SOXX）中的近似权重（%，修正市值加权、定期调仓，仅供参考不精确）；basket_share_pct 是把这 13 只按 soxx_weight 归一化到 100% 后的篮子占比（卡片上显示的数字，合计 100%）；index_contribution_pp = soxx_weight × pct_24h / 100，表示它对指数涨跌的估算贡献（百分点，正=推升、负=拖累）；est_index_move_from_these_pp 是这 13 只合计对指数的估算拉动。这 13 只是 SOXX 约 30 只成分的子集，故 soxx_weight 不合计 100%，估算值只反映方向与量级，不等于指数真实涨跌。

你的任务（按此分节，用二级标题 Markdown）：
## 板块总览
结合 SOXX 与 QQQ 判断"费半 vs 大盘"谁强，结合 SOXL/SOXS、TQQQ/SQQQ 的涨跌读出多空与杠杆情绪，给出板块当前是趋势性上行 / 下行还是震荡，带数字。
## 个股走势
从 trend 采样读出各股形态，点名走势最强与最弱各 2–3 只，带 pct_24h 数字。
## 权重与指数贡献
从 index_contribution_pp 排序，点名对费半指数拉动最大（正贡献）和拖累最大（负贡献）各 2–3 只，说明是"大权重小涨跌"还是"小权重大涨跌"所致；指出指数当前方向主要由谁主导（如 NVDA/AVGO/TSM 等高 basket_share_pct 龙头，还是中小权重个股的异动），并对照 est_index_move_from_these_pp 与 SOXX 本身涨跌是否一致。带 basket_share_pct（篮子占比）与 index_contribution_pp 数字。
## 背离分析（重点）
逐一说明 status 为 opposite / diverging 的标的：它相对 NVDA 是领先还是落后、方向是否相反，可能含义（资金轮动、个股独立驱动、补涨/补跌、领先/滞后），并结合其权重判断背离对指数的实际影响（高权重背离才真正改变指数结构，小权重背离更多是个股故事）。若是 NVDA 自身大涨/大跌导致的普遍"背离"，要点明是基准异动所致，而非个股问题。
## 可操作观察
写成"若 X 继续/收复/跌破 Y 则关注 Z"的条件句，给出接下来值得盯的信号，不要空泛套话。

硬性要求：
1. 只用输入 JSON 的数据，禁止编造新闻、财报、未给出的具体价位；信息不足就直说。
2. 每个判断尽量带数字（pct_24h、rel_to_nvda、soxx_weight、index_contribution_pp、走势幅度）。
3. soxx_weight 为近似参考值，谈权重/贡献时须说明是估算、不精确。
4. 明确这是基于价格行为的盘面观察，背离只反映价格关系、不等于基本面，不构成投资建议。
5. 用简体中文，Markdown 输出，简洁有信息量，总长控制在约 700 字内。`;
