import {SUPABASE_URL} from '../../js/config.js';
import {notifyAppChange} from '../../js/live-refresh.js';
import {getCurrentProfile, signOut} from '../../js/auth.js';
import {createBcGestaoClient} from '../../js/supabase-client.js';
import {startChat} from './conversa.js';

import {makePilotApi} from './ensaio.js';
import {useConversation, clientFolderUrl} from './ambiente.js';

async function boot() {
  if (!useConversation(location.hostname,SUPABASE_URL)) {
    document.getElementById('gate').textContent = 'A Maya de teste aguarda a conexão com a base de homologação da BC.';
    return;
  }
  if (!globalThis.supabase?.createClient) {
    await new Promise((resolve,reject) => {
      const sdk = document.createElement('script');
      sdk.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      sdk.onload = resolve; sdk.onerror = reject; document.head.append(sdk);
    });
  }
  const client = createBcGestaoClient(globalThis.supabase.createClient);
  const profile = await getCurrentProfile(client);
  if (!profile) { location.replace('../../login/'); return; }
  let chat;
  function revoke() { chat?.clearView(); location.replace('../../login/'); }
  client.auth.onAuthStateChange((event,session) => {
    if (event === 'SIGNED_OUT' || (session?.user && session.user.id !== profile.user_id)) revoke();
  });
  async function api(action, draft) {
    if (!navigator.onLine) throw new Error('offline');
    const {data,error} = await client.rpc('bc_maya_cadastro',{
      p_action:action, p_key:draft.key, p_name:draft.name || '', p_phone:draft.phone || '',
      p_other:draft.other === true, p_ticket:draft.ticket || null,
    });
    if (error?.code === '42501' || error?.code === 'PGRST301') { revoke(); throw error; }
    if (error) throw error;
    if (action === 'confirm' && data?.state === 'saved') notifyAppChange();
    return data;
  }
  chat = startChat({api,packageApi:makePilotApi(profile.user_id),helpUrl:'../?ajuda=1',folderUrl:id=>clientFolderUrl(profile.role,id),scope:SUPABASE_URL + '/' + profile.user_id,actor:profile.display_name || 'Você',
    signOut:async () => { await signOut(client); location.replace('../../login/'); }});
}
boot().catch(() => { document.getElementById('gate').textContent = 'Não consegui abrir a Maya agora. '; const retry = document.createElement('button'); retry.textContent = 'Tentar novamente'; retry.onclick = () => location.reload(); document.getElementById('gate').append(retry); });
