export function useConversation(host, database) {
  const official = ['bcesteticaavancada.com.br','www.bcesteticaavancada.com.br','bcesteticaavancada.github.io'];
  return !official.includes(host) && new URL(database).hostname !== 'tpqsmerlxquyrzrjbogj.supabase.co';
}
