// Pontos BC: as regras aprovadas vivem na configuração do programa no banco
// (editáveis no BC Gestão). BC_LEVELS é só o seed inicial exibido antes de a
// configuração carregar; limiar, benefício e taxa reais vêm da RPC.
export const BC_LEVELS = Object.freeze([
  { key: 'adesao', name: 'Em adesão', threshold: 0, benefit: 'Acompanhamento do progresso' },
  { key: 'bronze', name: 'Bronze', threshold: 1000, benefit: 'Avaliação gratuita a cada 6 meses' },
  { key: 'prata', name: 'Prata', threshold: 2000, benefit: '5% de desconto em produtos + prioridade de horário' },
  { key: 'ouro', name: 'Ouro', threshold: 4000, benefit: '1 sessão de manutenção por ano + mimo de aniversário' },
  { key: 'perola', name: 'Pérola', threshold: 6000, benefit: '10% de desconto em pacotes' },
  { key: 'diamante', name: 'Diamante', threshold: 10000, benefit: '15% de desconto + concierge de agenda no WhatsApp' },
]);

export function suggestBCPoints(version = {}, pointsPerReal = 1) {
  const raw = version?.base_price;
  if (raw === null || raw === undefined || raw === '') return null;
  const price = Number(raw);
  const rate = Number(pointsPerReal);
  if (!Number.isFinite(price) || price <= 0) return null;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const points = Math.round(price * rate);
  if (points < 1 || points > 100000) return null;
  return { price, points, isStartingAt: version.price_mode === 'starting_at' };
}

export function rankBCProcedures(procedures = [], pointsPerReal = 1) {
  return procedures.filter((procedure) => !procedure.archived_at).map((procedure) => {
    // A regra é aplicada à biblioteca publicada; o rascunho é apenas fallback.
    const version = procedure.current_version || procedure.draft_version || {};
    return { id: procedure.id, name: procedure.nome || version.nome || 'Procedimento', suggestion: suggestBCPoints(version, pointsPerReal) };
  }).sort((a, b) => {
    if (!a.suggestion) return b.suggestion ? 1 : a.name.localeCompare(b.name, 'pt-BR');
    if (!b.suggestion) return -1;
    return a.suggestion.price - b.suggestion.price || a.name.localeCompare(b.name, 'pt-BR');
  });
}
