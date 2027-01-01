import { createManualAppointment } from './agenda-api.js';
import { clinicLocalDateTimeToIso } from './agenda-format.js';

export function initManualAgendaForm({root,client,profile,canChooseProfessional,staffRows,agendaDate,professionalFilter,onSaved}){
  const el=id=>root.getElementById(id);
  const form=el('manualAppointmentForm');
  if(!form)return;
  const name=el('manualAppointmentName'), date=el('manualAppointmentDate'), time=el('manualAppointmentTime');
  const professional=el('manualAppointmentProfessional'), professionalField=el('manualAppointmentProfessionalField');
  const status=el('manualAppointmentStatus'), submit=form.querySelector('[type="submit"]');
  const setStatus=(message,kind='')=>{status.textContent=message;status.dataset.kind=kind;};
  const matching=id=>staffRows.some(row=>String(row.user_id)===String(id));
  function syncProfessional(){
    if(!canChooseProfessional)return;
    const selected=professionalFilter?.value;
    professional.value=matching(selected)?selected:matching(profile.user_id)?profile.user_id:staffRows.length===1?staffRows[0].user_id:'';
  }
  function updateStaff(rows){
    if(!canChooseProfessional)return;
    const prior=professional.value;
    staffRows=rows;
    professional.replaceChildren();
    const placeholder=root.createElement('option');
    placeholder.value='';
    placeholder.textContent='Selecione a profissional';
    professional.append(placeholder);
    for(const row of staffRows){
      const option=root.createElement('option');
      option.value=row.user_id;
      option.textContent=row.display_name||'Profissional';
      professional.append(option);
    }
    if(matching(prior))professional.value=prior;
    else if(prior && (name.value || time.value)){
      professional.value='';
      setStatus('A equipe mudou. Confira a profissional antes de salvar.','error');
    }else syncProfessional();
  }
  if(canChooseProfessional){
    professionalField.hidden=false;
    professional.required=true;
    updateStaff(staffRows);
    professionalFilter?.addEventListener('change',syncProfessional);
  }
  date.value=agendaDate.value;
  agendaDate.addEventListener('change',()=>{date.value=agendaDate.value;});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    submit.disabled=true;
    setStatus('Salvando…');
    const target=canChooseProfessional?professional.value:profile.user_id;
    const selectedDate=date.value;
    try{
      if(!time.value)throw new Error('Informe o horário.');
      await createManualAppointment({client,name:name.value,professionalUserId:target,inicioIso:clinicLocalDateTimeToIso(selectedDate+'T'+time.value)});
    }catch(error){
      setStatus(error?.message||'Não foi possível salvar o agendamento.','error');
      submit.disabled=false;
      return;
    }
    // Não repetir a gravação se a consulta de atualização falhar.
    name.value='';time.value='';
    setStatus('Agendamento salvo.','success');
    try{await onSaved({date:selectedDate,professionalUserId:target});}
    catch{setStatus('Agendamento salvo. Atualize a lista para visualizar.','success');}
    finally{submit.disabled=false;}
  });
  return {syncProfessional,updateStaff};
}
