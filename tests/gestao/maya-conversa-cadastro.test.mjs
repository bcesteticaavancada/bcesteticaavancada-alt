import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanName, displayPhone, interpret, nameKey, phoneDigits} from '../../gestao/maya-beta/conversa/cadastro.js';
import {draftStore} from '../../gestao/maya-beta/conversa/drafts.js';

test('cadastro mínimo com nome acentuado, apóstrofo e WhatsApp brasileiro', () => {
  assert.deepEqual(interpret('Maya, cadastra a Íris Exemplo, WhatsApp (31) 90000-1111'), {
    name:'Íris Exemplo',phone:'5531900001111',invalid:false,
  });
  assert.equal(interpret('Cadastra pra mim a cliente Maria D’Ávila com o telefone +55 (31) 90000-2229.').name,'Maria D’Ávila');
  assert.equal(displayPhone('5531900002229'),'(31) 90000-2229');
  assert.equal(nameKey(' ÍRIS  Exemplo '),'iris exemplo');
  assert.equal(cleanName("Ana-Maria D'Ávila"),"Ana-Maria D'Ávila");
});
test('coleta somente o dado ausente e nunca transforma um pagamento em cadastro', () => {
  const first = interpret('Maya, cadastra a Marina Fictícia');
  assert.deepEqual(interpret('(31) 90000-3333',first),{name:'Marina Fictícia',phone:'5531900003333',invalid:false});
  assert.equal(interpret('90000',first).invalid,true);
  assert.equal(interpret('Íris Exemplo',{name:'',phone:''}).name,'Íris Exemplo');
  assert.equal(interpret('Maya, lance um pagamento para a Íris').unsupported,true);
  assert.equal(phoneDigits('(31) 90000-222'), '');
});
test('rascunho isolado por conta, descartado no logout e após expirar', () => {
  const data = new Map();
  const storage = {getItem:k => data.get(k),setItem:(k,v) => data.set(k,v),removeItem:k => data.delete(k)};
  const a = draftStore('mel',storage), b = draftStore('fernando',storage);
  const draft = {key:'same-key',name:'Íris Exemplo'};
  a.write(draft);
  assert.equal(b.read(),null); assert.deepEqual(a.read(),draft);
  const [k] = data.keys();
  data.set(k,JSON.stringify({until:1,draft}));
  assert.equal(a.read(),null); assert.equal(data.size,0);
  a.write(draft); a.clear(); assert.equal(a.read(),null);
});
