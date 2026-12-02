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

import {exampleOrder, isPackageOrder, missingField, readPackage} from '../../gestao/maya-beta/conversa/pacote.js';
import {useConversation} from '../../gestao/maya-beta/conversa/ambiente.js';

test('exemplo do Zé prepara quatro sessões e R$ 680 de pagamento total retroativo', () => {
  assert.equal(isPackageOrder(exampleOrder),true);
  const d=readPackage(exampleOrder);
  assert.deepEqual(d,{name:'Zé Maria',phone:'5531900000033',age:33,sessions:4,procedure:'limpeza de pele',cents:68000,method:'pix',paidOn:'2026-10-15'});
  assert.equal(missingField(d),undefined);
  assert.equal(readPackage('são cinco sessões',d).sessions,5);
});
test('pedido falado e incompleto preserva o valor informado e pergunta só os dados ausentes', () => {
  const s='Maya acrescenta esse cliente para mim, o nome dele é Zé Maria ele tem 33 anos ele quer fazer o procedimento de e pagou já 680 para x sessões';
  assert.equal(isPackageOrder(s),true);
  let d=readPackage(s);
  assert.deepEqual(d,{name:'Zé Maria',age:33,cents:68000});
  d=readPackage('(31) 90000-0033',d,missingField(d));
  d=readPackage('limpeza de pele',d,missingField(d));
  d=readPackage('quatro',d,missingField(d));
  d=readPackage('Pix',d,missingField(d));
  assert.equal(missingField(d),'paidOn');
  assert.equal(readPackage('31/02/2026',d,'paidOn').paidOn,undefined);
  assert.equal(readPackage('15/10/2026',d,'paidOn').paidOn,'2026-10-15');
});
test('valor por sessão ou pagamento negado não vira recebimento total', () => {
  assert.equal(readPackage('Ele não pagou R$ 680').cents,undefined);
  assert.equal(readPackage('Pagou R$ 170 por sessão').cents,undefined);
});
test('a entrada antiga continua disponível em produção e a conversa abre na homologação isolada', () => {
  assert.equal(useConversation('bcesteticaavancada.com.br','https://fake.invalid'),false);
  assert.equal(useConversation('hml.example.invalid','https://tpqsmerlxquyrzrjbogj.supabase.co'),false);
  assert.equal(useConversation('hml.example.invalid','https://db-hml.example.invalid'),true);
});

import {clientFolderUrl} from '../../gestao/maya-beta/conversa/ambiente.js';
test('editar o cadastro abre a pasta do ID confirmado no painel da pessoa autorizada', () => {
  const id='a0000000-0000-4000-8000-000000000001';
  assert.equal(clientFolderUrl('admin',id),'../../admin/?ficha='+id+'#clientes');
  assert.equal(clientFolderUrl('colaborador',id),'../../colaborador/?ficha='+id+'#clientes');
  assert.equal(clientFolderUrl('admin_criacao',id),null);
  assert.equal(clientFolderUrl('admin','outra-rota'),null);
});
