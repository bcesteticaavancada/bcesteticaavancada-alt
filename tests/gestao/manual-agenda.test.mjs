import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { initAdminAgenda } from '../../gestao/js/admin-agenda.js';
import { initManualAgendaForm } from '../../gestao/js/manual-agenda.js';

const directory = [{ user_id: 'a', display_name: 'Equipe A' }, { user_id: 'b', display_name: 'Equipe B' }];

function fixture(role = 'admin') {
  const html = readFileSync(new URL('../../gestao/' + role + '/index.html', import.meta.url), 'utf8');
  const { document: root, window } = parseHTML(html);
  const byId = id => root.getElementById(id);
  // Linkedom exposes a read-only select.value. Simulate the browser's selection.
  for (const select of root.querySelectorAll('select')) {
    Object.defineProperty(select, 'value', {
      get() { return this.querySelector('option[selected]')?.value || ''; },
      set(value) { for (const option of this.querySelectorAll('option')) option.toggleAttribute('selected', option.value === value); }
    });
  }
  const form = byId('manualAppointmentForm');
  const professional = byId('manualAppointmentProfessional');
  const filter = byId(role === 'admin' ? 'adminAgendaProfessionalFilter' : 'collaboratorAgendaProfessionalFilter');
  const calls = [];
  const client = {
    staff: directory, conflict: false,
    from() { return { select() { return this; }, eq() { return this; }, order() { return { data: [], error: null }; } }; },
    async rpc(name, args) {
      if (name === 'bc_staff_directory') return { data: this.staff, error: null };
      if (name === 'bc_agendamento_manual_create') {
        calls.push(args);
        return this.conflict ? { error: { code: '23P01' } } : { data: 'test', error: null };
      }
      if (['bc_agenda_list', 'bc_agenda_eligible_procedures'].includes(name)) return { data: [], error: null };
      throw new Error('Unexpected call ' + name);
    }
  };
  function change(value) { filter.value = value; filter.dispatchEvent(new window.Event('change')); }
  async function submit() {
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await new Promise(resolve => setImmediate(resolve));
  }
  return { root, client, byId, calls, professional, filter, change, submit };
}

test('o agendamento simples acompanha a troca de profissional, Minha agenda e Todas', async () => {
  const { client, root, professional, change, byId } = fixture();
  const agenda = await initAdminAgenda({ client, root, profile: { user_id: 'a', role: 'admin' } });
  change('b');
  assert.equal(professional.value, 'b');
  agenda.showMyAgenda();
  assert.equal(professional.value, 'a');
  change('b');
  change('');
  assert.equal(professional.value, 'a');
  change('b');
  byId('manualAppointmentName').value = 'Teste';
  client.staff = directory.slice(0, 1);
  await agenda.refreshCollaborators();
  assert.equal(professional.value, '');
  assert.equal(professional.querySelector('option[value=b]'), null);
  assert.match(byId('manualAppointmentStatus').textContent, /equipe mudou/);
});

test('sem agenda própria, Todas pede uma escolha se houver mais de uma profissional', async () => {
  const { client, root, professional, change } = fixture();
  await initAdminAgenda({ client, root, profile: { user_id: 'admin', role: 'admin' } });
  change('b');
  change('');
  assert.equal(professional.value, '');
  assert.ok(professional.required);
});

test('na própria agenda bastam nome e hora, com nova tentativa sem perder os campos', async () => {
  const { client, root, calls, byId, submit } = fixture('colaborador');
  const agendaDate = byId('collaboratorAgendaDate');
  agendaDate.value = '2027-01-12';
  initManualAgendaForm({ client, root, profile: { user_id: 'a' }, canChooseProfessional: false,
    staffRows: directory, agendaDate, onSaved: async () => { throw new Error('Falha de atualização simulada'); } });
  const name = byId('manualAppointmentName'), time = byId('manualAppointmentTime');
  const status = byId('manualAppointmentStatus');
  assert.ok(byId('manualAppointmentProfessionalField').hidden);
  name.value = ' Pessoa teste ';
  time.value = '14:00';
  client.conflict = true;
  await submit();
  assert.match(status.textContent, /ocupado/);
  assert.equal(name.value.trim(), 'Pessoa teste');
  assert.equal(time.value, '14:00');
  client.conflict = false;
  time.value = '15:00';
  await submit();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].p_nome, 'Pessoa teste');
  assert.equal(calls[1].p_professional_user_id, 'a');
  assert.equal(new Date(calls[1].p_inicio).toISOString(), '2027-01-12T18:00:00.000Z');
  assert.equal(name.value, '');
  assert.equal(time.value, '');
  assert.match(status.textContent, /salvo.*Atualize a lista/);
});
