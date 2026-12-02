// Banco fictício usado pela demonstração; o adaptador cadastral do BC Gestão usa a sessão da clínica.
import {nameKey, phoneDigits} from './cadastro.js';
import {missingField} from './pacote.js';

const ttl = 300_000;
const defaultDb = 'bc-maya-piloto-cadastro-1';
const databases = new Map();
function openDb(dbName) {
  if (databases.has(dbName)) return databases.get(dbName);
  const opening = new Promise((resolve,reject) => {
    const request = indexedDB.open(dbName,2);
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion < 1) {
        const clients = db.createObjectStore('clients',{keyPath:'id'});
        clients.createIndex('phone','phone',{unique:true});
        clients.createIndex('name','nameKey');
        db.createObjectStore('attempts',{keyPath:'key'});
      }
      const receipts = db.createObjectStore('receipts',{keyPath:'id'});
      receipts.createIndex('operation','operation',{unique:true});
    };
    request.onsuccess = () => {
      const db=request.result;
      db.onversionchange=()=>{db.close();databases.delete(dbName);};
      resolve(db);
    };
    request.onerror = () => { databases.delete(dbName); reject(request.error); };
  });
  databases.set(dbName,opening);
  return opening;
}
function value(request) {
  return new Promise((resolve,reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function run(action,draft,clients,attempts,receipts) {
  let attempt = await value(attempts.get(draft.key));
  if (action === 'openReceipt') {
    const receipt=attempt?.receipt && await value(receipts.get(attempt.receipt));
    return receipt ? {state:'receipt',...receipt} : {state:'unavailable'};
  }
  if (action === 'open') {
    const id = attempt?.saved || attempt?.matched;
    const client = id ? await value(clients.get(id)) : null;
    return client ? {state:'record',id:client.id,name:client.name,phone:client.phone,age:client.age} : {state:'unavailable'};
  }
  const data=draft.packet;
  if (data && (missingField(data) || !Number.isSafeInteger(data.cents) || data.cents <= 0 || data.name!==draft.name || data.phone!==draft.phone)) throw Error('incomplete');
  const base=[draft.name,draft.phone,Boolean(draft.other)];
  const signature = JSON.stringify(data ? [...base,data.age ?? null,data.procedure,data.sessions,data.cents,data.method,data.paidOn] : base);
  if (!attempt && action === 'prepare') {
    attempt = {key:draft.key,signature,ticket:crypto.randomUUID(),expires:Date.now() + ttl};
    await value(attempts.add(attempt));
  }
  if (!attempt) return {state:'unknown'};
  if (attempt.signature !== signature) throw new Error('different_request');
  if (attempt.saved) return {state:'saved',id:attempt.saved,existingReceipt:attempt.existingReceipt};
  if (['confirm','renew'].includes(action) && attempt.ticket !== draft.ticket) return {state:'stale'};
  if (action === 'renew') {
    attempt.ticket=crypto.randomUUID(); attempt.expires=Date.now()+ttl; await value(attempts.put(attempt));
  }
  const phone=phoneDigits(draft.phone), normalized=nameKey(draft.name);
  let match='phone';
  let matches=await value(clients.index('phone').getAll(phone,2));
  if (!matches.length && !draft.other) {match='name';matches=await value(clients.index('name').getAll(normalized,2));}
  attempt.matched=matches.length === 1 ? matches[0].id : null;
  await value(attempts.put(attempt));
  if (matches.length>1) return {state:'ambiguous',match};
  const existing=matches[0];
  if (existing && !(data && match === 'phone' && existing.nameKey === normalized)) {
    return {state:'existing',id:existing.id,match,name:existing.name,phone:existing.phone};
  }
  if (attempt.expires<=Date.now()) return {state:'expired',ticket:attempt.ticket};
  if (action!=='confirm') return {state:'ready',ticket:attempt.ticket};
  const id=existing?.id || crypto.randomUUID();
  if (!existing) await value(clients.add({id,name:draft.name,nameKey:normalized,phone,age:data?.age}));
  if (data) {
    const operation=JSON.stringify([id,nameKey(data.procedure),data.sessions,data.cents,data.method,data.paidOn]);
    const prior=await value(receipts.index('operation').get(operation));
    attempt.existingReceipt=Boolean(prior);
    attempt.receipt=prior?.id || crypto.randomUUID();
    if (!prior) await value(receipts.add({id:attempt.receipt,clientId:id,name:draft.name,procedure:data.procedure,
      sessions:data.sessions,cents:data.cents,method:data.method,paidOn:data.paidOn,recordedAt:new Date().toISOString(),operation}));
  }
  attempt.saved=id; await value(attempts.put(attempt));
  return {state:'saved',id,existingReceipt:attempt.existingReceipt};
}
export function makePilotApi(scope) {
  const name=scope?defaultDb+'-'+scope:defaultDb;
  return async function pilotApi(action,draft) {
    if (!navigator.onLine) throw new Error('offline');
    const db=await openDb(name);
    const tx=db.transaction(['attempts','clients','receipts'],['open','openReceipt'].includes(action)?'readonly':'readwrite');
    const completed=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||new Error('abort'));});
    try {
      const result=await run(action,draft,tx.objectStore('clients'),tx.objectStore('attempts'),tx.objectStore('receipts'));
      await completed; return result;
    } catch(error) {
      try {tx.abort();} catch {}
      await completed.catch(()=>{});throw error;
    }
  };
}
