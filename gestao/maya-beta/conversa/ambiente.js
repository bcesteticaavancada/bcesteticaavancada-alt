export function useConversation(host, database) {
  const official = ['bcesteticaavancada.com.br','www.bcesteticaavancada.com.br','bcesteticaavancada.github.io'];
  return !official.includes(host) && new URL(database).hostname !== 'tpqsmerlxquyrzrjbogj.supabase.co';
}

export function clientFolderUrl(role, id) {
  if (!['admin','colaborador'].includes(role) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return null;
  return '../../'+role+'/?ficha='+encodeURIComponent(id)+'#clientes';
}
