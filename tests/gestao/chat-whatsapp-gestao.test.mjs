import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  chatWhatsappDigits,
  chatWhatsappHref,
  formatChatPhone,
} from '../../gestao/js/chat-panel.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const sql = (await read('../../supabase/migrations/20261227190000_bc_chat_whatsapp_gestao.sql')).toLowerCase();
const panel = await read('../../gestao/js/chat-panel.js');
const cliente = await read('../../conversa/index.html');

test('telefone formata com DDD e monta link wa.me com 55', () => {
  assert.equal(formatChatPhone('31900000003'), '(31) 90000-0003');
  assert.equal(formatChatPhone('(31) 3333-4444'), '(31) 3333-4444');
  assert.equal(formatChatPhone('5531995184110'), '(31) 99518-4110');
  assert.equal(chatWhatsappHref('31900000003'), 'https://wa.me/5531900000003');
  assert.equal(chatWhatsappHref('+55 (31) 99518-4110'), 'https://wa.me/5531995184110');
});

test('telefone inválido ou ausente não vira link nem texto', () => {
  assert.equal(chatWhatsappDigits(''), '');
  assert.equal(chatWhatsappDigits(null), '');
  assert.equal(chatWhatsappDigits('123'), '');
  assert.equal(formatChatPhone('123'), '');
  assert.equal(chatWhatsappHref('123'), '');
});

test('gestão mostra WhatsApp na lista, no cabeçalho e nos vínculos', () => {
  assert.match(panel, /whatsappLine\(item\.cliente_telefone\)/);
  assert.match(panel, /whatsappLine\(conversation\.cliente_telefone, \{ link: true \}\)/);
  assert.match(panel, /whatsappLine\(l\.cliente_telefone, \{ link: true \}\)/);
  assert.match(panel, /Chamar no WhatsApp/);
  assert.match(panel, /rel="noopener noreferrer"/);
});

test('RPC só devolve telefone para admin ou responsável', () => {
  assert.match(sql, /bc_chat_list_links_impl[\s\S]*somente a administração vê vínculos[\s\S]*'cliente_telefone', cl\.telefone/);
  assert.match(sql, /'cliente_telefone', case\s+when private\.is_bc_admin\(\)\s+or c\.assigned_staff_user_id = v_uid\s+then cl\.telefone\s+else null\s+end/);
  assert.match(sql, /where private\.bc_chat_can_read\(c\.id\)/);
});

test('página da cliente não recebe nem exibe telefone de cliente', () => {
  assert.doesNotMatch(cliente, /cliente_telefone/);
});
