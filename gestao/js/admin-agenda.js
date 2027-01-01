import {mountAppointmentReceipt} from './finance-receipt-panel.js';
import { linkPublicAppointment } from './schedule-api.js';
import { agendaOriginKind } from './agenda-origin.js';
import { listAdminAppointments,listEligibleProcedures,listStaffDirectory,createAppointment,updateAppointment,updateManualAppointment,setAppointmentStatus } from './agenda-api.js';
import { listClients } from './clientes-api.js';
import { initManualAgendaForm } from './manual-agenda.js';
import { CLINIC_TIME_ZONE,clinicDayRange,clinicLocalDateTimeToIso,formatClinicDateTime,statusLabel } from './agenda-format.js';

export function escapeHtml(value){return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');}
function clinicDateValue(date=new Date()){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:CLINIC_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).filter((p)=>p.type!=='literal').map((p)=>[p.type,p.value]));return `${parts.year}-${parts.month}-${parts.day}`;}
function localInputValue(iso){if(!iso)return '';const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:CLINIC_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date(iso)).filter((p)=>p.type!=='literal').map((p)=>[p.type,p.value]));return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;}
function dateRangeFromInput(value){const clean=String(value??'').trim();if(!/^\d{4}-\d{2}-\d{2}$/.test(clean))throw new Error('Data da agenda inválida.');return clinicDayRange(new Date(`${clean}T12:00:00Z`));}
function statusClass(status){return ['agendado','atendido','cancelado','faltou'].includes(status)?`bcg-status-${status}`:'';}
export function renderProfessionalOptions(staff=[],{includeAll=false,selected=''}={}){const options=[];if(includeAll)options.push(`<option value=""${selected===''?' selected':''}>Todas</option>`);else options.push('<option value="">Selecione a profissional</option>');for(const item of staff){const isSelected=String(item.user_id)===String(selected);options.push(`<option value="${escapeHtml(item.user_id)}"${isSelected?' selected':''}>${escapeHtml(item.display_name||'Profissional')}</option>`);}return options.join('');}
function renderNamedOptions(items=[],selected='',empty='Selecione'){return `<option value="">${escapeHtml(empty)}</option>${items.map((item)=>`<option value="${escapeHtml(item.id)}"${String(item.id)===String(selected)?' selected':''}>${escapeHtml(item.nome)}</option>`).join('')}`;}
export function filterAdminAppointments(appointments=[],professionalId=''){const id=String(professionalId??'').trim();return id?appointments.filter((item)=>String(item.colaboradora_user_id)===id):appointments;}

export function renderAdminAppointments(appointments=[],staffMap=new Map()){
  if(!appointments.length)return '<div class="bcg-empty">Nenhum atendimento encontrado para esta data.</div>';
  return `<div class="bcg-agenda-list">${appointments.map((appointment)=>{
    const isSite=agendaOriginKind(appointment)==='site';
    const pendingSite=isSite&&!appointment.cliente_id;
    const manual=Boolean(appointment.manual_booking_name);
    const pendingManual=manual&&(!appointment.cliente_id||!appointment.procedimento_id);
    const clientName=appointment.clientes?.nome||appointment.manual_booking_name||(isSite?appointment.public_booking_name:'')||'Cliente';
    const phone=pendingSite?appointment.public_booking_phone:'';
    const procedureName=appointment.procedimentos?.nome||(manual?'Procedimento a definir':'Procedimento');
    const staffName=staffMap.get(appointment.colaboradora_user_id)||'Profissional';
    const status=appointment.status||'agendado';
    const disabled=status==='atendido'?' disabled':'';
    const detail=[procedureName,staffName,phone].filter(Boolean).join(' • ');
    const chips=`<span class="bcg-chip ${statusClass(status)}">${escapeHtml(statusLabel(status))}</span>${isSite?'<span class="bcg-chip">Site</span>':''}${pendingSite?'<span class="bcg-chip bcg-status-pending">Cadastro pendente</span>':''}${manual?'<span class="bcg-chip">Reserva simples</span>':''}${pendingManual?'<span class="bcg-chip bcg-status-pending">Dados pendentes</span>':''}`;
    const receiptForm=status==='atendido'&&appointment.cliente_id?`<details class="bcg-field-wide" data-agenda-receipt="${escapeHtml(appointment.id)}"><summary>Recebimento da cliente</summary><div data-agenda-receipt-host></div></details>`:'';
    return `<article class="bcg-appointment-card" data-appointment-id="${escapeHtml(appointment.id)}" data-appointment-status="${escapeHtml(status)}"${pendingManual||pendingSite?' data-clinical-pending="true"':''}><div class="bcg-appointment-time">${escapeHtml((formatClinicDateTime(appointment.inicio).match(/\b\d{2}:\d{2}\b/)||[formatClinicDateTime(appointment.inicio)])[0])}</div><div class="bcg-appointment-main"><strong>${escapeHtml(clientName)}</strong><span>${escapeHtml(detail)}</span></div><div class="bcg-appointment-chips">${chips}</div><div class="bcg-actions"><button type="button" class="bcg-small-button" data-admin-edit="${escapeHtml(appointment.id)}"${disabled}>Editar</button><button type="button" class="bcg-small-button" data-admin-status="agendado"${disabled}>Agendado</button><button type="button" class="bcg-small-button" data-admin-status="atendido"${pendingManual||pendingSite?' disabled':disabled}>Atendido</button><button type="button" class="bcg-small-button" data-admin-status="faltou"${disabled}>Faltou</button><button type="button" class="bcg-small-button" data-admin-status="cancelado"${disabled}>Cancelar</button></div>${receiptForm}</article>`;
  }).join('')}</div>`;
}
function setMessage(element,message,kind=''){if(!element)return;element.textContent=message||'';element.dataset.kind=kind;}
async function withSubmitState(form,statusEl,action){const submit=form?.querySelector('[type="submit"]');if(submit)submit.disabled=true;setMessage(statusEl,'Salvando…');try{const result=await action();setMessage(statusEl,'Salvo com sucesso.','success');return result;}catch(error){setMessage(statusEl,error?.message||'Não foi possível concluir a operação.','error');throw error;}finally{if(submit)submit.disabled=false;}}

export async function initAdminAgenda({client,profile,root=document}){
  if(!client||!profile?.user_id||!root)throw new Error('Contexto administrativo inválido.');const el=(id)=>root.getElementById(id);const originFilter=el('adminAgendaOriginFilter');const agendaDate=el('adminAgendaDate');const professionalFilter=el('adminAgendaProfessionalFilter');const agendaList=el('adminAgendaList');const agendaStatus=el('adminAgendaStatus');const appointmentForm=el('appointmentForm');const clientSelect=el('appointmentClient');const collaboratorSelect=el('appointmentCollaborator');const procedureSelect=el('appointmentProcedure');const editForm=el('adminAppointmentEditForm');const editProfessional=el('adminEditProfessional');const editProcedure=el('adminEditProcedure');const editStart=el('adminEditStart');const editEnd=el('adminEditEnd');const editNote=el('adminEditNote');const manualNameField=el('adminManualNameField');const manualName=el('adminManualName');const manualClientField=el('adminManualClientField');const manualClient=el('adminManualClient');
  if(!agendaDate||!professionalFilter||!agendaList||!appointmentForm||!editForm)throw new Error('Estrutura da agenda administrativa incompleta.');let refreshVersion=0;let eligibilityVersion=0;let editVersion=0;let clients=[],procedures=[],staff=[],allAppointments=[],appointmentMap=new Map();
  async function refreshClients(){clients=await listClients({client});clientSelect.innerHTML=renderNamedOptions(clients,'','Selecione o cliente');return clients;}
  async function refreshProcedures(){const version=++eligibilityVersion;const selected=procedureSelect.value;procedureSelect.disabled=true;
    try {const rows=collaboratorSelect.value?await listEligibleProcedures({client,professionalUserId:collaboratorSelect.value}):[];
      if(version!==eligibilityVersion)return [];procedures=rows;procedureSelect.innerHTML=renderNamedOptions(procedures,selected,'Selecione o procedimento');return procedures;
    } finally {if(version===eligibilityVersion)procedureSelect.disabled=false;}}
  let manualAgenda;
  async function refreshCollaborators(){
    staff=await listStaffDirectory({client});
    const priorFilter=professionalFilter.value;
    collaboratorSelect.innerHTML=renderProfessionalOptions(staff);
    professionalFilter.innerHTML=renderProfessionalOptions(staff,{includeAll:true,selected:priorFilter});
    manualAgenda?.updateStaff(staff);
    return staff;
  }
  function staffMap(){return new Map(staff.map((item)=>[item.user_id,item.display_name]));}
  function staffDirectory(){return staff.map((item)=>({...item}));}
  function renderCurrentAgenda(){agendaList.querySelectorAll('[data-agenda-receipt-host]').forEach(host=>host.__bcReceiptPanel?.destroy());const filtered=filterAdminAppointments(allAppointments,professionalFilter.value);agendaList.innerHTML=renderAdminAppointments(filtered,staffMap());setMessage(agendaStatus,`${filtered.length} atendimento(s) nesta visão.`,'success');return filtered;}
  async function refreshAgenda({canApply=()=>true,quiet=false}={}){const version=++refreshVersion;if(!quiet){setMessage(agendaStatus,'Carregando agenda…');agendaList.innerHTML='<div class="bcg-empty">Carregando agenda…</div>';}try{const rows=await listAdminAppointments({client,...dateRangeFromInput(agendaDate.value),origin:originFilter?.value||'all'});if(version!==refreshVersion || !canApply())return [];allAppointments=rows;appointmentMap=new Map(allAppointments.map((item)=>[item.id,item]));return renderCurrentAgenda();}catch(error){if(version!==refreshVersion || !canApply())return [];agendaList.innerHTML='<div class="bcg-empty">Não foi possível carregar a agenda.</div>';setMessage(agendaStatus,error?.message||'Erro ao carregar agenda.','error');throw error;}}
  async function openEdit(id){const version=++editVersion;const appointment=appointmentMap.get(id);if(!appointment)throw new Error('Agendamento não encontrado.');editForm.hidden=true;const eligible=await listEligibleProcedures({client,professionalUserId:appointment.colaboradora_user_id});if(version!==editVersion)return null;editForm.dataset.appointmentId=appointment.id;editProfessional.textContent=staffMap().get(appointment.colaboradora_user_id)||'Profissional';const manual=Boolean(appointment.manual_booking_name);editForm.dataset.manual=manual?'true':'false';const editMore=el('adminEditMore');if(editMore)editMore.open=!manual;editProcedure.required=!manual;editProcedure.innerHTML=renderNamedOptions(eligible,appointment.procedimento_id,manual?'A definir':'Selecione o procedimento');if(manualNameField)manualNameField.hidden=!manual;if(manualName){manualName.required=manual;manualName.value=appointment.manual_booking_name||'';}if(manualClientField)manualClientField.hidden=!manual;if(manualClient){manualClient.innerHTML=renderNamedOptions(clients,appointment.cliente_id,'Vincular depois');manualClient.disabled=Boolean(appointment.cliente_id);}editStart.value=localInputValue(appointment.inicio);editEnd.value=localInputValue(appointment.fim);editNote.value=appointment.observacao_administrativa||'';const linkField=el('adminPublicBookingField');if(linkField){linkField.hidden=!(agendaOriginKind(appointment)==='site'&&!appointment.cliente_id);el('adminPublicBookingClient').innerHTML=renderNamedOptions(clients,'','Selecione o cadastro correto');}editForm.hidden=false;editForm.scrollIntoView?.({behavior:'smooth',block:'nearest'});return appointment;}
  el('adminPublicBookingLink')?.addEventListener('click',async(event)=>{
    const button=event.currentTarget;button.disabled=true;
    try{
      await linkPublicAppointment({client,appointmentId:editForm.dataset.appointmentId,clienteId:el('adminPublicBookingClient').value});
      editForm.hidden=true;await refreshAgenda();setMessage(agendaStatus,'Reserva vinculada ao cadastro oficial.','success');
    }catch(error){setMessage(el('adminAppointmentEditStatus'),error?.message||'Não foi possível vincular.','error');}
    finally{button.disabled=false;}
  });
  agendaDate.value=agendaDate.value||clinicDateValue();await Promise.all([refreshClients(),refreshProcedures(),refreshCollaborators()]);
  manualAgenda=initManualAgendaForm({root,client,profile,canChooseProfessional:true,staffRows:staff,agendaDate,professionalFilter,onSaved:async({date,professionalUserId})=>{agendaDate.value=date;if(originFilter?.value==='site')originFilter.value='all';if(professionalFilter.value&&professionalFilter.value!==professionalUserId)professionalFilter.value=professionalUserId;await refreshAgenda();}});await refreshAgenda();agendaDate.addEventListener('change',refreshAgenda);originFilter?.addEventListener('change',refreshAgenda);professionalFilter.addEventListener('change',renderCurrentAgenda);collaboratorSelect.addEventListener('change',()=>refreshProcedures().catch(error=>setMessage(el('appointmentFormStatus'),error.message,'error')));
  appointmentForm.addEventListener('submit',async(event)=>{event.preventDefault();const start=el('appointmentStart').value;const end=el('appointmentEnd').value;try{await withSubmitState(appointmentForm,el('appointmentFormStatus'),()=>createAppointment({client,clienteId:clientSelect.value,colaboradoraUserId:collaboratorSelect.value,procedimentoId:procedureSelect.value,inicioIso:clinicLocalDateTimeToIso(start),fimIso:end?clinicLocalDateTimeToIso(end):null,observacao:el('appointmentNote').value}));appointmentForm.reset();await refreshProcedures();await refreshAgenda();}catch{}});
  const clearManualEnd=()=>{if(editForm.dataset.manual==='true')editEnd.value='';};editStart.addEventListener('change',clearManualEnd);editProcedure.addEventListener('change',clearManualEnd);
  editForm.addEventListener('submit',async(event)=>{event.preventDefault();try{await withSubmitState(editForm,el('adminAppointmentEditStatus'),()=>{const payload={client,appointmentId:editForm.dataset.appointmentId,procedimentoId:editProcedure.value,inicioIso:clinicLocalDateTimeToIso(editStart.value),fimIso:editEnd.value?clinicLocalDateTimeToIso(editEnd.value):null,observacao:editNote.value};return editForm.dataset.manual==='true'?updateManualAppointment({...payload,name:manualName.value,clienteId:manualClient.value}):updateAppointment(payload);});editForm.hidden=true;await refreshAgenda();}catch{}});el('adminAppointmentEditCancel')?.addEventListener('click',()=>{editVersion++;editForm.hidden=true;});
  agendaList.addEventListener('click',async(event)=>{const editButton=event.target.closest?.('[data-admin-edit]');if(editButton){try{await openEdit(editButton.dataset.adminEdit);}catch(error){setMessage(agendaStatus,error?.message||'Não foi possível editar.','error');}return;}const button=event.target.closest?.('[data-admin-status]');if(!button)return;const id=button.closest('[data-appointment-id]')?.dataset?.appointmentId;if(!id)return;button.disabled=true;try{await setAppointmentStatus({client,appointmentId:id,status:button.dataset.adminStatus});await refreshAgenda();}catch(error){setMessage(agendaStatus,error?.message||'Não foi possível atualizar o status.','error');button.disabled=false;}});
  agendaList.addEventListener('toggle',async(event)=>{
    const details=event.target.closest?.('[data-agenda-receipt]');
    if(!details?.open||details.dataset.loading||details.querySelector('[data-agenda-receipt-host]').__bcReceiptPanel)return;
    details.dataset.loading='true';
    const host=details.querySelector('[data-agenda-receipt-host]');
    const runtime=await mountAppointmentReceipt({client,root:host,appointmentId:details.dataset.agendaReceipt,onChanged:()=>{
      const EventCtor=root.defaultView?.CustomEvent||globalThis.CustomEvent;if(EventCtor)root.dispatchEvent(new EventCtor('bc:finance-changed'));
    }});
    if(!agendaList.contains(host))runtime.destroy();delete details.dataset.loading;
  },true);
  return {openEdit,refreshAgenda,refreshClients,refreshProcedures,refreshCollaborators,getStaffMap:staffMap,getStaffDirectory:staffDirectory,showMyAgenda:()=>{
    professionalFilter.value=profile.user_id;
    manualAgenda?.syncProfessional();
    return renderCurrentAgenda();
  }};
}
