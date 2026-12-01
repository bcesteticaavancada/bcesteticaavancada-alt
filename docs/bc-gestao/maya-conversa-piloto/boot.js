import {startChat} from './conversa.js';
import {pilotApi} from './piloto.js';

function leave() {
  sessionStorage.setItem('bc-maya-pilot-exited','1');
  const gate = document.getElementById('gate');
  gate.hidden = false;
  gate.textContent = 'Você saiu do teste. ';
  const back = document.createElement('button');
  back.textContent = 'Voltar ao teste';
  back.onclick = () => { sessionStorage.removeItem('bc-maya-pilot-exited'); location.reload(); };
  gate.append(back);
}
if (sessionStorage.getItem('bc-maya-pilot-exited')) leave();
else startChat({api:pilotApi,scope:'piloto-ficticio',actor:'Você',
  previewLabel:'Teste · dados fictícios neste aparelho',signOut:leave});
