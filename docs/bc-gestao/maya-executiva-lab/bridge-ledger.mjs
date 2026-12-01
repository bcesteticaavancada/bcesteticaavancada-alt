import {constants,openSync,closeSync,fstatSync,readFileSync,lstatSync} from 'node:fs';
import {digest,fault} from './store.mjs';
import {reserveInTransaction} from './budget.mjs';
import {reservedTokens} from './bridge-providers.mjs';

export function externalStopped(env){
  if (env.MAYA_BRIDGE_KILL==='1') return true;
  if (!env.MAYA_BRIDGE_KILL_FILE) return false;
  try { lstatSync(env.MAYA_BRIDGE_KILL_FILE); return true; }
  catch(error) { return error.code!=='ENOENT'; }
}
export function readPrivateGrant(path) {
  if (!path) return null;
  let fd;
  try {
    fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const st=fstatSync(fd);
    if (!st.isFile() || st.uid!==process.getuid() || (st.mode & 0o077)!==0 || st.size>8192) return null;
    return JSON.parse(readFileSync(fd,'utf8'));
  } catch { return null; } finally { if (fd!==undefined) closeSync(fd); }
}
export function serverLimit(value, max=1_000_000_000) {
  if (!/^(0|[1-9]\d*)$/.test(String(value))) return 0;
  const n=Number(value);
  return Number.isSafeInteger(n) && n<=max ? n : 0;
}
export function coveredGrant(all,provider,config,now) {
  const g=all?.[provider];
  if (!g || g.coverage!=='non-billable' || !/^[A-Za-z0-9_-]{3,80}$/.test(g.reference||'') ||
      g.model!==config.model || g.keyDigest!==digest(config.key) ||
      !Number.isFinite(Date.parse(g.expiresAt)) || Date.parse(g.expiresAt)<=now ||
      !(Number.isSafeInteger(g.maxRequestMicros)&&g.maxRequestMicros>=0&&g.maxRequestMicros<=1_000_000_000) ||
      !serverLimit(g.coveredRequests) || !serverLimit(g.coveredTokens)) return null;
  return g;
}
export class BridgeLedger {
  constructor(store) {
    this.store=store;
    this.db=store.db;
    this.db.exec('CREATE TABLE IF NOT EXISTS bridge_tasks (id TEXT PRIMARY KEY, input_hash TEXT NOT NULL, result TEXT);'+
      'CREATE TABLE IF NOT EXISTS bridge_calls (id TEXT PRIMARY KEY, provider TEXT NOT NULL, grant_id TEXT NOT NULL, day TEXT NOT NULL, month TEXT NOT NULL, tokens INTEGER NOT NULL, micros INTEGER NOT NULL);'+
      'CREATE TABLE IF NOT EXISTS bridge_circuits (provider TEXT PRIMARY KEY, failures INTEGER NOT NULL, until_ms INTEGER NOT NULL, cause TEXT NOT NULL);');
  }
  begin(id,hash) {
    return this.store.transaction(()=>{
      const prior=this.db.prepare('SELECT input_hash,result FROM bridge_tasks WHERE id=?').get(id);
      if (prior) {
        if (prior.input_hash!==hash) throw fault(409,'Esse pedido já foi usado para outra mensagem.');
        if (!prior.result) throw fault(409,'Esse pedido já está em processamento. Consulte a conversa.');
        return JSON.parse(prior.result);
      }
      this.db.prepare('INSERT INTO bridge_tasks(id,input_hash) VALUES(?,?)').run(id,hash);
      return null;
    });
  }
  finish(id,result) {
    this.db.prepare('UPDATE bridge_tasks SET result=? WHERE id=?').run(JSON.stringify(result),id);
  }
  reserve(id,provider,grant,limits,now) {
    const day=new Date(now).toISOString().slice(0,10), month=day.slice(0,7);
    const grantId=digest([provider,grant.model,grant.keyDigest,grant.reference].join('/'));
    return this.store.transaction(()=>{
      const daily=this.db.prepare('SELECT count(*) AS requests FROM bridge_calls WHERE day=?').get(day);
      const used=this.db.prepare('SELECT count(*) AS requests,coalesce(sum(tokens),0) AS tokens FROM bridge_calls WHERE grant_id=?').get(grantId);
      if (daily.requests>=limits.dayRequests ||
          used.requests>=grant.coveredRequests || reservedTokens>grant.coveredTokens-used.tokens) return false;
      try {
        reserveInTransaction(this.store,{key:id,units:reservedTokens,micros:grant.maxRequestMicros},
          {dayUnits:limits.dayTokens,monthMicros:limits.monthMicros},new Date(now),true);
      } catch(error) { if (error.status===429) return false;throw error; }
      this.db.prepare('INSERT INTO bridge_calls VALUES(?,?,?,?,?,?,?)').run(id,provider,grantId,day,month,reservedTokens,grant.maxRequestMicros);
      return true;
    });
  }
  open(provider,now) {
    const row=this.db.prepare('SELECT until_ms,cause FROM bridge_circuits WHERE provider=?').get(provider);
    return row?.until_ms>now ? row.cause : null;
  }
  record(provider,error,now) {
    if (!error) { this.db.prepare('DELETE FROM bridge_circuits WHERE provider=?').run(provider); return; }
    const persistent=['auth','quota','contract','refused'].includes(error.code);
    const delay=Number.isFinite(error.waitMs)?Math.min(error.waitMs,86_400_000):86_400_000;
    const cooldown=Math.max(persistent?300000:30000,delay);
    const immediate=persistent?now+cooldown:(delay>0?now+delay:0);
    this.db.prepare('INSERT INTO bridge_circuits VALUES(?,1,?,?) ON CONFLICT(provider) DO UPDATE SET failures=failures+1,cause=excluded.cause,until_ms=CASE WHEN failures+1>=2 OR ? THEN max(until_ms,?) ELSE max(until_ms,excluded.until_ms) END')
      .run(provider,immediate,error.code,Number(persistent),now+cooldown);
  }
}
