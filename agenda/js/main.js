import { BC_WHATSAPP_NUMBER } from '../../assets/js/bc-public-config.js';
import { createPublicAgendaApi } from './api.js?v=20261018-recovery';
import { clinicToday, monthLabel, publicMonthBounds, renderPublicCalendar, shiftMonth } from './calendar.js?v=20261018-recovery';

const escapeText = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char]);
const formatDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date.split('-').reverse().join('/') : '';
function normalizePhone(value) {
  const raw = String(value ?? '').replace(/\D/g, '');
  return raw.length === 10 || raw.length === 11 ? `55${raw}` : raw;
}

export function initPublicAgenda({ root = document, api = createPublicAgendaApi(), today = clinicToday(), demo = false } = {}) {
  const find = selector => root.querySelector(selector);
  const view = root.defaultView || globalThis.window;
  const wideViewport = view?.matchMedia?.('(min-width: 1100px)');
  const serviceFilter = find('[data-service-filter]');
  const confirmationFields = root.querySelectorAll('.agenda-contact-grid, .agenda-privacy, .agenda-confirm-bar');
  const procedureSelect = find('[data-procedure]');
  const professionalSelect = find('[data-professional]');
  const calendarRoot = find('[data-calendar]');
  const slotsRoot = find('[data-slots]');
  const form = find('[data-booking-form]');
  const submitButton = find('[data-submit]');
  const panel = find('[data-booking-panel]');
  const success = find('[data-booking-success]');
  if (!procedureSelect || !professionalSelect || !calendarRoot || !slotsRoot || !form || !submitButton || !panel) return null;
  const bounds = publicMonthBounds(today);
  const state = { procedures: [], professionals: [], filterProcedure: null, preferredProfessional: null, selectedProcedure: null, selectedProfessional: null, selectedDate: null, selectedSlot: null, month: bounds.min, days: [], submitting: false, loadingMonth: false, loadingDetails: false, uncertain:false };
  let monthGeneration = 0, detailsGeneration = 0, catalogLoading = false, catalogError = '';
  let slotMap = new Map();
  const message = error => error instanceof Error ? error.message : 'Não foi possível carregar. Tente novamente.';
  function announce(text = '', tone = '') {
    const status = find('[data-status]');
    if (status) { status.textContent = text; status.dataset.tone = tone; }
  }
  function syncControls() {
    find('[data-month-prev]').disabled = state.submitting || state.month <= bounds.min;
    find('[data-month-next]').disabled = state.submitting || state.month >= bounds.max;
    find('[data-month-today]').disabled = state.submitting || state.month === bounds.min;
    find('[data-month-label]').textContent = monthLabel(state.month);
    if (serviceFilter) serviceFilter.disabled = state.submitting || state.uncertain || catalogLoading || !state.procedures.length;
    procedureSelect.disabled = state.submitting || Boolean(state.filterProcedure) || catalogLoading || !state.selectedDate || !state.procedures.length;
    professionalSelect.disabled = state.submitting || state.loadingDetails || !state.professionals.length;
    // Não ocultar o campo focado se o horário expirar durante a digitação.
    const contact = find('.agenda-contact-grid');
    confirmationFields.forEach(node => {
      node.hidden = !state.selectedSlot && !(node === contact && contact.contains(root.activeElement));
    });
    submitButton.disabled = state.submitting || !state.selectedSlot;
    const confirmationLabel = demo ? 'Confirmar reserva de teste ↗' : 'Confirmar agendamento ↗';
    submitButton.textContent = state.submitting ? 'Confirmando...' : confirmationLabel;
    find('[data-booking-close]').disabled = state.submitting;
    form.querySelectorAll('input').forEach(input => { input.disabled = state.submitting; });
    slotsRoot.querySelectorAll('button').forEach(button => { button.disabled = state.submitting; });
  }
  function renderCalendar() {
    calendarRoot.setAttribute('aria-busy', String(state.loadingMonth));
    renderPublicCalendar({ root: calendarRoot, month: state.month, days: state.days, selectedDate: state.selectedDate, today, busy: state.loadingMonth || state.submitting, onSelect: selectDate });
    syncControls();
  }
  function updateCalendarStatus() {
    const available = state.days.some(day => day.available === true && day.date >= today);
    const text = available ? 'Escolha um dia disponível para ver os horários.' : 'Nenhum horário disponível neste mês. Consulte outro mês.';
    const status = find('[data-calendar-status]');
    if (status.textContent !== text) status.textContent = text;
  }
  function focusCalendarDate(date) {
    const buttons = Array.from(calendarRoot.querySelectorAll('[data-date]:not([disabled])'));
    const current = buttons.find(button => button.dataset.date === date);
    if (current) {
      current.focus({ preventScroll: true });
      return;
    }
    // Mover apenas o foco. A escolha de um novo dia continua sendo da pessoa.
    const alternative = buttons.find(button => button.dataset.date > date) || buttons.at(-1);
    if (alternative) {
      find('[data-calendar-status]').textContent = `Não há mais horários em ${formatDate(date)}. Escolha outro dia.`;
      alternative.focus();
    } else {
      updateCalendarStatus();
      const next = find('[data-month-next]');
      (next.disabled ? find('[data-month-prev]') : next).focus();
    }
  }
  function refreshCalendarDays(days) {
    const unchanged = days.length === state.days.length && days.every((day, i) =>
      day.date === state.days[i].date && day.available === state.days[i].available);
    const retry = find('[data-calendar-retry]');
    if (unchanged && retry.hidden) return;
    // Ler o foco depois da consulta, pois ele pode ter mudado enquanto a rede respondia.
    const focusedDate = calendarRoot.contains(root.activeElement) && root.activeElement?.dataset?.date;
    state.days = days;
    retry.hidden = true;
    updateCalendarStatus();
    renderCalendar();
    if (focusedDate) focusCalendarDate(focusedDate);
  }
  function closePanel() {
    if (panel.open) panel.close();
    root.body?.classList.remove('agenda-dialog-open');
    find('[data-booking-placeholder]').hidden = false;
  }
  panel.addEventListener('close', () => {
    if (panel.open) return;
    root.body?.classList.remove('agenda-dialog-open');
    find('[data-booking-placeholder]').hidden = false;
    if (state.selectedDate?.startsWith(`${state.month}-`)) focusCalendarDate(state.selectedDate);
  });
  panel.addEventListener('cancel', event => { if (state.submitting) event.preventDefault(); });
  find('[data-booking-close]').addEventListener('click', () => { if (!state.submitting) closePanel(); });
  function showPanel() {
    find('[data-booking-placeholder]').hidden = true;
    if (panel.open) {
      (procedureSelect.disabled ? find('[data-booking-close]') : procedureSelect).focus();
      return;
    }
    if (wideViewport?.matches) panel.show();
    else { panel.showModal(); root.body?.classList.add('agenda-dialog-open'); }
  }
  wideViewport?.addEventListener?.('change', () => {
    if (!panel.open) return;
    panel.close();
    root.body?.classList.remove('agenda-dialog-open');
    showPanel();
  });
  function resetDetails() {
    detailsGeneration++;state.uncertain=false;
    state.selectedProcedure = state.filterProcedure;
    state.preferredProfessional = null;
    state.selectedProfessional = null;
    state.selectedSlot = null;
    state.professionals = [];
    state.loadingDetails = false;
    slotMap = new Map();
    professionalSelect.innerHTML = '<option value="">Escolha o procedimento</option>';
    slotsRoot.innerHTML = '<p class="agenda-empty">Escolha o procedimento para ver as profissionais e os horários deste dia.</p>';
    find('[data-booking-summary]').hidden = true;
    find('[data-details-retry]').hidden = true;
    form.hidden = false;
    success.hidden = true;
    announce(catalogError, catalogError ? 'error' : '');
    find('[data-details-retry]').hidden = !catalogError;
    populateProcedures();
  }
  function populateProcedures() {
    const options = state.procedures.map(item => {
      const duration = item.durationMinutes > 0 ? ' · ' + item.durationMinutes + ' min' : '';
      return '<option value="' + escapeText(item.id) + '">' + escapeText(item.name + duration) + '</option>';
    }).join('');
    procedureSelect.innerHTML = '<option value="">Selecione o procedimento</option>' + options;
    if (serviceFilter && catalogLoading) {
      serviceFilter.innerHTML = '<option value="">Todos os atendimentos</option>' + options;
    }
    if (state.filterProcedure) {
      const option = Array.from(procedureSelect.options).find(item => item.value === state.filterProcedure);
      if (option) option.selected = true;
    }
    syncControls();
  }
  async function loadCatalog() {
    catalogLoading = true; catalogError = '';
    find('[data-details-retry]').hidden = true; announce(''); syncControls();
    try {
      const response = await api.getCatalog();
      state.procedures = Array.isArray(response?.procedures) ? response.procedures : [];
      populateProcedures();
      if (!state.procedures.length) {
        catalogError = 'O agendamento online está sem procedimentos disponíveis neste momento.';
        announce(catalogError, 'error'); find('[data-details-retry]').hidden = false;
      }
    } catch (error) {
      catalogError = message(error); announce(catalogError, 'error');
      find('[data-details-retry]').hidden = false;
    } finally {
      catalogLoading = false;
      const status = find('[data-filter-status]');
      if (status) {
        status.hidden = !catalogError;
        status.textContent = catalogError;
        find('[data-filter-retry]').hidden = !catalogError;
      }
      syncControls();
    }
  }
  async function calendarOverview(month) {
    const procedureId = state.filterProcedure;
    if (!procedureId) return api.getOverview({ month });
    const response = await api.getProfessionals(procedureId);
    if (!Array.isArray(response?.professionals)) throw new Error('Não foi possível consultar as profissionais.');
    // O servidor aplica duração, escala e intervalos. Basta uma profissional com horário.
    const calendars = await Promise.all(response.professionals.map(({ id }) =>
      api.getMonth({ month, procedureId, professionalId: id })));
    const dates = new Set();
    for (const result of calendars) {
      if (result?.month !== month || !Array.isArray(result.days)) throw new Error('Não foi possível carregar o calendário.');
      for (const day of result.days) {
        if (typeof day?.date !== 'string' || !day.date.startsWith(month + '-') || typeof day.available !== 'boolean') {
          throw new Error('Não foi possível conferir as datas. Tente novamente.');
        }
        if (day.available) dates.add(day.date);
      }
    }
    return { month, days: [...dates].sort().map(date => ({ date, available: true })) };
  }
  async function loadMonth(month = state.month) {
    if (state.submitting || month < bounds.min || month > bounds.max) return;
    const generation = ++monthGeneration;
    state.month = month;
    state.selectedDate = null;
    state.days = [];
    state.loadingMonth = true;
    resetDetails(); closePanel(); renderCalendar();
    find('[data-calendar-retry]').hidden = true;
    find('[data-calendar-status]').textContent = 'Buscando os dias com horários disponíveis...';
    try {
      const response = await calendarOverview(month);
      if (generation !== monthGeneration) return;
      if (response?.month !== month || !Array.isArray(response.days)) throw new Error('Não foi possível carregar o calendário.');
      state.days = response.days.filter(day => typeof day.date === 'string' && day.date.startsWith(`${month}-`));
      updateCalendarStatus();
    } catch (error) {
      if (generation !== monthGeneration) return;
      find('[data-calendar-status]').textContent = message(error);
      find('[data-calendar-retry]').hidden = false;
    } finally {
      if (generation === monthGeneration) { state.loadingMonth = false; renderCalendar(); }
    }
  }
  function selectDate(date) {
    if (state.submitting || state.loadingMonth || date < today || !state.days.some(day => day.date === date && day.available === true)) return;
    state.selectedDate = date;
    resetDetails(); renderCalendar();
    const [year, month, day] = date.split('-').map(Number);
    find('[data-selected-date]').textContent = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
    showPanel();
    if (state.selectedProcedure) loadProfessionals();
  }
  function renderSlots(slots = [],preserve=false) {
    const selected=preserve && slots.includes(state.selectedSlot) ? state.selectedSlot : null;
    state.selectedSlot = selected;
    find('[data-booking-summary]').hidden = true;
    slotsRoot.innerHTML = slots.length ? slots.map(time => `<button type="button" class="agenda-slot" data-slot="${escapeText(time)}" aria-pressed="false">${escapeText(time)}</button>`).join('') : '<p class="agenda-empty">Não há horários livres para esta escolha neste dia.</p>';
    slotsRoot.querySelectorAll('[data-slot]').forEach(button => button.addEventListener('click', () => {
      if (state.submitting) return;
      const time = button.dataset.slot;
      const professional = state.professionals.find(item =>
        (!state.preferredProfessional || item.id === state.preferredProfessional) && slotMap.get(item.id)?.includes(time));
      if (!professional) return;
      state.selectedProfessional = professional.id;
      state.selectedSlot = time;
      slotsRoot.querySelectorAll('[data-slot]').forEach(item => { const active = item === button; item.classList.toggle('is-selected', active); item.setAttribute('aria-pressed', String(active)); });
      const summary = find('[data-booking-summary]');
      summary.hidden = false;
      const service = state.procedures.find(item => item.id === state.selectedProcedure);
      summary.textContent = [service.name, service.durationMinutes + ' min', professional.name,
        formatDate(state.selectedDate), time].join(' · ');
      announce(demo
        ? 'Horário selecionado. Você pode confirmar a reserva de teste.'
        : 'Horário com ' + professional.name + ' às ' + time + '. Informe seu nome e WhatsApp para confirmar.');
      syncControls();
    }));
    if(selected){const button=slotsRoot.querySelector(`[data-slot="${selected}"]`);button?.classList.add('is-selected');button?.setAttribute('aria-pressed','true');find('[data-booking-summary]').hidden=false;}
    syncControls();
  }
  function offeredTimes() {
    if (state.preferredProfessional) return slotMap.get(state.preferredProfessional) || [];
    return [...new Set([...slotMap.values()].flat())].sort();
  }
  function selectProfessional(id) {
    state.uncertain = false;
    state.preferredProfessional = state.professionals.some(item => item.id === id) ? id : null;
    state.selectedProfessional = state.preferredProfessional;
    announce('');
    renderSlots(offeredTimes());
  }
  async function timesFor(professionals, procedureId, date) {
    return Promise.all(professionals.map(async professional => {
      const result = await api.getSlots({ procedureId, professionalId: professional.id, date });
      if (!Array.isArray(result?.slots)) throw new Error('Não foi possível consultar os horários.');
      const slots = [...new Set(result.slots.filter(time => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)))].sort();
      return { professional, slots };
    }));
  }
  async function loadProfessionals() {
    const procedureId = state.selectedProcedure, date = state.selectedDate;
    const generation = ++detailsGeneration;
    state.preferredProfessional = null; state.selectedProfessional = null; state.selectedSlot = null; state.professionals = [];
    state.loadingDetails = true; slotMap = new Map();
    find('[data-details-retry]').hidden = true;
    find('[data-booking-summary]').hidden = true;
    professionalSelect.innerHTML = '<option value="">Buscando profissionais...</option>';
    slotsRoot.innerHTML = '<p class="agenda-empty">Consultando os horários disponíveis neste dia...</p>';
    syncControls();
    if (!procedureId || !date) {
      professionalSelect.innerHTML = '<option value="">Escolha o procedimento</option>';
      slotsRoot.innerHTML = '<p class="agenda-empty">Escolha o procedimento para consultar os horários.</p>';
      state.loadingDetails = false; syncControls(); return;
    }
    try {
      const response = await api.getProfessionals(procedureId);
      if (generation !== detailsGeneration) return;
      if (!Array.isArray(response?.professionals)) throw new Error('Não foi possível consultar as profissionais.');
      const choices = await timesFor(response.professionals, procedureId, date);
      if (generation !== detailsGeneration) return;
      state.professionals = choices.filter(item => item.slots.length).map(item => item.professional);
      slotMap = new Map(choices.map(item => [item.professional.id, item.slots]));
      professionalSelect.innerHTML = (state.professionals.length > 1 ? '<option value="">Sem preferência</option>' : '') + state.professionals.map(item => `<option value="${escapeText(item.id)}">${escapeText(item.name)}</option>`).join('');
      if (state.professionals.length === 1) {
        professionalSelect.querySelectorAll('option').forEach(option => { option.selected = option.value === state.professionals[0].id; });
        selectProfessional(state.professionals[0].id);
      } else if (state.professionals.length) selectProfessional(null);
      else { renderSlots([]); announce('Este procedimento não tem horários livres neste dia. Escolha outro procedimento ou outro dia.', 'error'); }
    } catch (error) {
      if (generation !== detailsGeneration) return;
      professionalSelect.innerHTML = '<option value="">Consulta indisponível</option>';
      slotsRoot.innerHTML = '<p class="agenda-empty">Não foi possível consultar os horários.</p>';
      find('[data-details-retry]').hidden = false; announce(message(error), 'error');
    } finally { if (generation === detailsGeneration) { state.loadingDetails = false; syncControls(); } }
  }
  serviceFilter?.addEventListener('change', () => {
    if (state.submitting || state.uncertain) return;
    state.filterProcedure = serviceFilter.value || null;
    loadMonth();
  });
  find('[data-filter-retry]')?.addEventListener('click', loadCatalog);
  procedureSelect.addEventListener('change', () => {
    if (state.submitting || state.filterProcedure) return;
    state.selectedProcedure = procedureSelect.value || null;
    announce(''); loadProfessionals();
  });
  professionalSelect.addEventListener('change', () => { if (!state.submitting) selectProfessional(professionalSelect.value); });
  find('[data-month-prev]').addEventListener('click', () => loadMonth(shiftMonth(state.month, -1)));
  find('[data-month-next]').addEventListener('click', () => loadMonth(shiftMonth(state.month, 1)));
  find('[data-month-today]').addEventListener('click', () => loadMonth(bounds.min));
  find('[data-calendar-retry]').addEventListener('click', () => loadMonth());
  find('[data-details-retry]').addEventListener('click', () => state.procedures.length ? loadProfessionals() : loadCatalog());
  function showSuccess(booking, payload, names, whatsappUrl) {
    const text = (selector, value) => { const node = find(selector); if (node) node.textContent = value; };
    text('[data-success-name]', payload.name);
    text('[data-success-procedure]', booking.procedureName || names.procedure);
    text('[data-success-professional]', booking.professionalName || names.professional);
    text('[data-success-date]', formatDate(booking.date || payload.date));
    text('[data-success-time]', booking.time || payload.time);
    if (!demo) find('[data-success-whatsapp]').href = whatsappUrl;
    const intakeLink = find('[data-intake-link]');
    if (intakeLink) intakeLink.href = new URL('../../agendamento/#preAnamneseForm', import.meta.url).href;
    form.hidden = true; success.hidden = false;
    success.focus();
  }
  function openWhatsApp(url) { try { view?.open(url, '_blank', 'noopener,noreferrer'); } catch { /* O resumo mantém o link manual. */ } }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (state.submitting) return;
    const payload = { procedureId: state.selectedProcedure, professionalId: state.selectedProfessional, date: state.selectedDate, time: state.selectedSlot, name: form.querySelector('[name="name"]').value.trim(), phone: normalizePhone(form.querySelector('[name="phone"]').value), website: form.querySelector('[name="website"]').value };
    const error = !payload.date ? 'Escolha o dia.' : !payload.procedureId ? 'Escolha o procedimento.' : !payload.time ? 'Escolha o horário.' : !payload.professionalId ? 'Escolha a profissional.' : payload.name.length < 2 ? 'Informe seu nome.' : !/^55\d{10,11}$/.test(payload.phone) ? 'Informe um WhatsApp válido com DDD.' : '';
    if (error) { announce(error, 'error'); return; }
    const names = { procedure: state.procedures.find(item => item.id === payload.procedureId)?.name || '', professional: state.professionals.find(item => item.id === payload.professionalId)?.name || '' };
    state.submitting = true; renderCalendar(); announce('Confirmando seu horário...');
    try {
      const result = await api.book(payload);
      const booking = result?.booking;
      if (!booking?.id) throw new Error('Não foi possível confirmar a reserva. Consulte a BC antes de tentar novamente.');
      const text = `Olá, BC Estética! Meu agendamento foi confirmado pelo site.\n\nNome: ${payload.name}\nProcedimento: ${booking.procedureName || names.procedure}\nProfissional: ${booking.professionalName || names.professional}\nData: ${formatDate(booking.date || payload.date)}\nHorário: ${booking.time || payload.time}`;
      const whatsappUrl = `https://wa.me/${BC_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
      state.uncertain=false;showSuccess(booking, payload, names, whatsappUrl);
      announce(demo ? 'Reserva de teste salva neste aparelho.' : 'Agendamento confirmado. Seu horário já está reservado.', 'ok');
      if (!demo) openWhatsApp(whatsappUrl);
    } catch (error) {
      state.uncertain=!error?.status || error.status>=500;
      if (error?.status === 409) await loadProfessionals();
      announce(message(error), 'error');
    } finally { state.submitting = false; renderCalendar(); showRecovery(); }
  });
  let refreshInFlight=null;
  function refreshAvailability(){
    if(state.submitting || state.uncertain || state.loadingMonth || state.loadingDetails || root.visibilityState==='hidden' || view?.navigator?.onLine===false)return Promise.resolve();
    if(refreshInFlight)return refreshInFlight;
    const month=state.month,monthVersion=monthGeneration,detailsVersion=detailsGeneration;
    const procedureId = state.selectedProcedure, date = state.selectedDate;
    refreshInFlight=(async()=>{
      const response = await calendarOverview(month);
      if (monthVersion !== monthGeneration || state.submitting || state.uncertain) return;
      if (response?.month === month && Array.isArray(response.days)) {
        refreshCalendarDays(response.days.filter(day => typeof day?.date === 'string' && day.date.startsWith(`${month}-`)));
      }
      const stale = () => detailsVersion !== detailsGeneration || state.submitting || state.uncertain ||
        !panel.open || form.hidden || slotsRoot.contains(root.activeElement);
      if (!procedureId || !date || !state.professionals.length || stale()) return;
      const choices = await timesFor(state.professionals, procedureId, date);
      if (stale()) return;
      slotMap = new Map(choices.map(item => [item.professional.id, item.slots]));
      const prior = state.selectedSlot;
      // Nunca trocar a profissional de um horário selecionado sem nova escolha.
      const keep = Boolean(prior && slotMap.get(state.selectedProfessional)?.includes(prior));
      if (!keep) state.selectedProfessional = state.preferredProfessional;
      renderSlots(offeredTimes(), keep);
      if (prior && !keep) announce('Este horário ficou indisponível com a profissional escolhida. Selecione um horário novamente.', 'error');
    })().catch(()=>{}).finally(()=>{refreshInFlight=null;});
    return refreshInFlight;
  }
  const triggerRefresh=()=>refreshAvailability();
  root.addEventListener('visibilitychange',triggerRefresh);
  for(const event of ['focus','pageshow','online'])view?.addEventListener(event,triggerRefresh);
  const timer=view?.setInterval(triggerRefresh,60000);timer?.unref?.();
  const stop=()=>{view?.clearInterval(timer);root.removeEventListener('visibilitychange',triggerRefresh);for(const event of ['focus','pageshow','online'])view?.removeEventListener(event,triggerRefresh);};
  view?.addEventListener('pagehide',event=>{if(!event.persisted)stop();});
  const recovery=root.createElement('div');recovery.className='agenda-empty';recovery.hidden=true;
  const recoverButton=root.createElement('button');recoverButton.type='button';recoverButton.className='agenda-text-button';recoverButton.textContent='Recuperar tentativa anterior';
  const recoveryStatus=root.createElement('p');recoveryStatus.setAttribute('role','status');recovery.append(recoveryStatus,recoverButton);calendarRoot.before(recovery);
  function showRecovery(){recovery.hidden=!api.hasPendingBooking?.();if(!recovery.hidden)recoveryStatus.textContent='Uma tentativa anterior aguarda confirmação. Você pode recuperá-la mesmo se o horário já estiver ocupado.';}
  recoverButton.addEventListener('click',async()=>{
    recoverButton.disabled=true;
    try {
      const {booking}=await api.recoverPending();state.selectedDate=booking.date;
      find('[data-selected-date]').textContent=`Reserva recuperada • ${formatDate(booking.date)}`;showPanel();
      const text=`Olá, BC Estética! Recuperei minha reserva: ${booking.procedureName}, ${booking.professionalName}, ${formatDate(booking.date)} às ${booking.time}.`;
      showSuccess(booking,{name:'Reserva recuperada',date:booking.date,time:booking.time},{},`https://wa.me/${BC_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`);
      state.uncertain=false;recovery.hidden=true;announce('Reserva recuperada. Nenhum novo agendamento foi criado.','ok');
    }catch(error){recoveryStatus.textContent=message(error);}
    finally{recoverButton.disabled=false;}
  });
  showRecovery();
  const ready = Promise.all([loadMonth(), loadCatalog()]);
  return { state, ready, loadCatalog, loadMonth, loadProfessionals,refreshAvailability,stop };
}
if (typeof document !== 'undefined' && !document.documentElement.hasAttribute('data-bc-mobile-beta')) {
  initPublicAgenda();
}
