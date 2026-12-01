// Somente a prévia com dados fictícios usa este adaptador local.
import {nameKey, phoneDigits} from './cadastro.js';

const ttl = 300_000;
const databaseName = 'bc-maya-piloto-cadastro-1';
let opening;
function openDb() {
  if (opening) return opening;
  opening = new Promise((resolve,reject) => {
    const request = indexedDB.open(databaseName,1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const clients = db.createObjectStore('clients',{keyPath:'id'});
      clients.createIndex('phone','phone',{unique:true});
      clients.createIndex('name','nameKey');
      db.createObjectStore('attempts',{keyPath:'key'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}
function value(request) {
  return new Promise((resolve,reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function run(action,draft,clients,attempts) {
  let attempt = await value(attempts.get(draft.key));
  if (action === 'open') {
    const id = attempt?.saved || attempt?.matched;
    const client = id ? await value(clients.get(id)) : null;
    return client ? {state:'record',id:client.id,name:client.name,phone:client.phone} : {state:'unavailable'};
  }
  const signature = JSON.stringify([draft.name,draft.phone,Boolean(draft.other)]);
  if (!attempt && action === 'prepare') {
    attempt = {key:draft.key,signature,ticket:crypto.randomUUID(),expires:Date.now() + ttl};
    await value(attempts.add(attempt));
  }
  if (!attempt) return {state:'unknown'};
  if (attempt.signature !== signature) throw new Error('different_request');
  if (attempt.saved) return {state:'saved',id:attempt.saved};
  if (['confirm','renew'].includes(action) && attempt.ticket !== draft.ticket) return {state:'stale'};
  if (action === 'renew') {
    attempt.ticket = crypto.randomUUID(); attempt.expires = Date.now() + ttl;
    await value(attempts.put(attempt));
  }
  const phone = phoneDigits(draft.phone), name = nameKey(draft.name);
  let match = 'phone';
  let matches = await value(clients.index('phone').getAll(phone,2));
  if (!matches.length && !draft.other) {
    match = 'name'; matches = await value(clients.index('name').getAll(name,2));
  }
  attempt.matched = matches.length === 1 ? matches[0].id : null;
  await value(attempts.put(attempt));
  if (matches.length > 1) return {state:'ambiguous',match};
  if (matches.length) {
    const client = matches[0];
    return {state:'existing',id:client.id,match,name:client.name,phone:client.phone};
  }
  if (attempt.expires <= Date.now()) return {state:'expired',ticket:attempt.ticket};
  if (action !== 'confirm') return {state:'ready',ticket:attempt.ticket};
  const id = crypto.randomUUID();
  await value(clients.add({id,name:draft.name,nameKey:name,phone}));
  attempt.saved = id; await value(attempts.put(attempt));
  return {state:'saved',id};
}
export async function pilotApi(action,draft) {
  if (!navigator.onLine) throw new Error('offline');
  const db = await openDb();
  const tx = db.transaction(['attempts','clients'],action === 'open' ? 'readonly' : 'readwrite');
  const completed = new Promise((resolve,reject) => {
    tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || new Error('abort'));
  });
  try {
    const result = await run(action,draft,tx.objectStore('clients'),tx.objectStore('attempts'));
    await completed;
    return result;
  } catch (error) {
    try { tx.abort(); } catch {}
    await completed.catch(() => {}); throw error;
  }
}
