import {fault} from './store.mjs';

// Call under the store's existing write transaction when reserving a provider attempt.
export function reserveInTransaction(store,{key,units,micros},limits,now,coveredZero=false){
  if(!/^[a-f0-9]{64}$/.test(key)||!Number.isSafeInteger(units)||units<=0||!Number.isSafeInteger(micros)||
      micros<(coveredZero?0:1)||![limits.dayUnits,limits.monthMicros].every(n=>Number.isSafeInteger(n)&&n>=0))throw fault(400,'Reserva inválida.');
  const day=now.toISOString().slice(0,10),month=day.slice(0,7);
  if(store.db.prepare('SELECT 1 FROM quota WHERE id=?').get(key))throw fault(409,'Tentativa já reservada.');
  const daily=store.db.prepare('SELECT coalesce(sum(units),0) AS n FROM quota WHERE day=?').get(day).n;
  const monthly=store.db.prepare('SELECT coalesce(sum(micros),0) AS n FROM quota WHERE month=?').get(month).n;
  if(units>limits.dayUnits-daily||micros>limits.monthMicros-monthly)throw fault(429,'BUDGET_HARD_STOP');
  store.db.prepare('INSERT INTO quota VALUES(?,?,?,?,?)').run(key,day,month,micros,units);
  return {reserved:true,units,micros};
}
export function reserveMaximum(store,reservation,limits={dayUnits:0,monthMicros:0},now=new Date()){
  return store.transaction(()=>reserveInTransaction(store,reservation,limits,now));
}
