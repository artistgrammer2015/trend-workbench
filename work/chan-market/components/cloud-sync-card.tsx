"use client";

import {useEffect, useState} from 'react';
import {Cloud, CloudOff, Save, X} from 'lucide-react';
import {useLanguage} from '@/lib/language';

interface SyncConfigView{url:string;enabled:boolean;hasKey:boolean;client:string}

/** Most of the owner's sync key, baked into private builds so a new install only types the last digits. Empty in public builds. */
const KEY_PREFILL=(process.env.SYNC_KEY_PREFILL||'').trim();

/** Settings card for cloud sync of the watchlist and the 大V list. The key goes to the local service only. */
export function CloudSyncCard({onChanged}:{onChanged:()=>void}){
  const {t}=useLanguage();
  const [cfg,setCfg]=useState<SyncConfigView|null>(null);
  const [url,setUrl]=useState(''),[key,setKey]=useState(''),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{void (async()=>{try{const r=await fetch('/api/sync/config');const v=await r.json();if(r.ok){setCfg(v);setUrl(v.url);}}catch{}})();},[]);
  // A private build bakes most of the key in; the user types only the last digits and we prepend the prefix.
  // A value as long as the prefix (e.g. a full key pasted) is used as-is.
  const fullKey=()=>{const e=key.trim();return e&&KEY_PREFILL&&e.length<KEY_PREFILL.length?KEY_PREFILL+e:e;};
  async function save(enabled:boolean){
    setBusy(true);setMsg('');
    try{
      const k=fullKey();
      const r=await fetch('/api/sync/config',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({url,enabled,...(k?{key:k}:{})})});
      const v=await r.json();if(!r.ok)throw new Error(v.error||`HTTP ${r.status}`);
      setCfg(v);setKey('');setMsg(enabled?t('已开启，正在同步自选和大V列表…','Enabled; syncing…'):t('已关闭同步，本机数据保持不变。','Sync off; local data kept.'));onChanged();
    }catch(e){setMsg(e instanceof Error?e.message:t('保存失败','Save failed'));}
    finally{setBusy(false);}
  }
  return <section className="panel xf-card">
    <h2 className="sync-title">{cfg?.enabled?<Cloud size={14}/>:<CloudOff size={14}/>}{t('云同步（自选 + 大V列表）','Cloud sync (watchlist + accounts)')}</h2>
    <label>{t('同步地址','Sync address')}<input value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://altman.cloud-ip.cc/config" spellCheck={false}/></label>
    <label>{t('同步密钥','Sync key')}<span className="xf-keystate">{cfg?.hasKey?t('已保存（不显示）','Saved (hidden)'):t('未设置','Not set')}</span>
      <input type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder={KEY_PREFILL?t('已预设，只需输入末4位','Preset; type the last 4 digits'):cfg?.hasKey?t('留空则保持不变','Leave blank to keep'):''} autoComplete="off"/></label>
    <div className="sync-actions">
      <button type="button" className="xf-save" onClick={()=>save(true)} disabled={busy}><Save size={14}/>{cfg?.enabled?t('保存','Save'):t('开启同步','Enable')}</button>
      {cfg?.enabled&&<button type="button" className="xf-save sync-off" onClick={()=>save(false)} disabled={busy}>{t('关闭','Turn off')}</button>}
    </div>
    {msg&&<p className="xf-note">{msg}<button type="button" onClick={()=>setMsg('')} aria-label={t('关闭','Close')}><X size={12}/></button></p>}
    <p className="xf-note">{t('多台电脑填同一个密钥即可共用同一份自选和大V列表；RSSHub 地址和密钥不会上传。','Use the same key on each computer to share one watchlist and account list. The RSSHub address and key are never uploaded.')}{cfg?.client?` · ${t('本机','This computer')}：${cfg.client}`:''}</p>
  </section>;
}
