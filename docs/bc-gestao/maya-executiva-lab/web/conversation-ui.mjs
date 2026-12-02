export function createConversationUI({api,status,openClient,message,cards}) {
  let pending;
  const button=(label,click)=>{
    const b=document.createElement('button');
    b.type='button';b.textContent=label;
    b.onclick=async()=>{
      b.disabled=true;
      try { await click(); } catch(e) {status(e.message);} finally { b.disabled=false; }
    };
    return b;
  };
  return async text=>{
    if(pending?.text!==text) pending={text,id:crypto.randomUUID()};
    const answer=await api('conversation',{requestId:pending.id,message:text});
    pending=null;
    if(!answer.handled)return false;
    const old=cards.querySelector('[data-conversation]');
    old?.remove();
    message.value='';
    status(answer.text);
    if(!answer.card){message.focus();return true;}
    const {id,token,lines,kind}=answer.card;
    const box=document.createElement('article');
    box.className='card';box.dataset.conversation='true';
    for(const line of lines){const row=document.createElement('p');row.textContent=line;box.append(row);}
    const confirm=button(kind==='recebimento'?'Conferi e confirmo':'Confirmar',async()=>{
      correct.disabled=true;
      try{
        const saved=await api('confirm',{id,token});
        const client=saved.campos.cliente_id||saved.referencia_homologacao;
        box.replaceChildren(button('Abrir cadastro',()=>openClient(client)));
        status(kind==='recebimento'?'Recebimento registrado no teste.':'Cliente cadastrada no teste.');
      }finally{correct.disabled=false;}
    });
    confirm.className='primary';
    const correct=button('Corrigir',async()=>{
      confirm.disabled=true;
      try{await api('invalidate',{id});box.remove();status('O que você quer corrigir?');message.focus();}
      finally{confirm.disabled=false;}
    });
    box.append(confirm,correct);cards.append(box);box.scrollIntoView({block:'nearest'});
    return true;
  };
}
