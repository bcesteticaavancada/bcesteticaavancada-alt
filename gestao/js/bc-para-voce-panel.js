import { BC_LEVELS, rankBCProcedures, suggestBCPoints } from './bc-para-voce-scoring.js';

const labels = new Map(BC_LEVELS.map((level) => [level.key, level.name]));
const number = new Intl.NumberFormat('pt-BR');
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });

function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function levelsHtml(levels = BC_LEVELS) {
  return levels.map((level) => `<span><strong>${escapeHtml(level.name)}</strong> · ${number.format(level.threshold)} pts${level.benefit ? ` · ${escapeHtml(level.benefit)}` : ''}</span>`).join('');
}

export function renderBCParaVocePointsScale(procedures = [], levels = BC_LEVELS) {
  const rows = rankBCProcedures(procedures);
  return `<section class="bcg-procedure-admin bcg-points-scale" data-bc-points-scale aria-label="Escala de Pontos BC">
    <p class="bcg-eyebrow">BC PARA VOCÊ · PONTOS BC</p>
    <h3>Escala por valor, do menor ao maior</h3>
    <p class="bcg-muted">Modelo misto: valor-base nos serviços fixos e valor final confirmado nos serviços “a partir de”, na taxa configurada abaixo. O programa permanece desligado até autorização de corte. A administradora pode definir uma exceção por procedimento e editar todas as regras do programa.</p>
    <div class="bcg-points-table-wrap"><table class="bcg-points-table"><thead><tr><th scope="col">Procedimento</th><th scope="col">Valor-base</th><th scope="col">Pontos sugeridos</th><th scope="col">Ação</th></tr></thead><tbody>${rows.map((item) => {
      const suggestion = item.suggestion;
      const price = suggestion ? `${suggestion.isStartingAt ? 'A partir de ' : ''}${currency.format(suggestion.price)}` : 'A definir';
      const points = suggestion ? `${number.format(suggestion.points)} pts${suggestion.isStartingAt ? ' (referência)' : ''}` : 'Revisão manual';
      return `<tr><th scope="row">${escapeHtml(item.name)}</th><td>${escapeHtml(price)}</td><td>${escapeHtml(points)}</td><td><button type="button" class="bcg-small-button" data-procedure-edit="${escapeHtml(item.id)}">Revisar</button></td></tr>`;
    }).join('')}</tbody></table></div>
    <p class="bcg-muted">Nos serviços “a partir de”, a coluna de pontos é apenas uma referência pelo mínimo; o crédito real usará o valor final validado. Sem preço confirmado, o crédito fica pendente. Pacotes pontuam por sessão concluída quando essa opção está ligada nas regras abaixo.</p>
    <h3>Níveis por pontos acumulados</h3>
    <div class="bcg-points-levels" data-bc-points-levels>${levelsHtml(levels)}</div>
    <p class="bcg-muted">O nível conta os pontos acumulados na vida: resgatar ou deixar expirar não reduz o nível. O saldo disponível vence na validade configurada, renovando a cada atendimento com crédito novo.</p>
    ${renderBCParaVoceProgramConfig()}
  </section>`;
}

export function renderBCParaVoceProgramConfig() {
  return `<section class="bcg-procedure-editor" data-bc-program-config aria-label="Regras do programa Pontos BC">
    <p class="bcg-eyebrow">REGRAS DO PROGRAMA · SOMENTE ADMINISTRAÇÃO</p>
    <p class="bcg-muted">Todas as regras são editáveis aqui e valem para os próximos créditos e resgates. Ligar o programa e a data efetiva são o corte homologado, não um campo desta tela.</p>
    <button type="button" class="bcg-small-button" data-load-program-config>Consultar regras do programa</button>
    <form class="bcg-form" data-program-config-form hidden>
      <p class="bcg-muted" data-program-state aria-live="polite"></p>
      <label>Pontos por R$ 1<input class="bcg-input" type="number" name="points_per_real" min="0.0001" max="1000" step="0.0001" required></label>
      <label>Resgate: pontos por bloco<input class="bcg-input" type="number" name="redeem_points" min="1" max="1000000" step="1" required></label>
      <label>Resgate: desconto por bloco (R$)<input class="bcg-input" type="number" name="redeem_value" min="0" step="0.01" required></label>
      <label>Validade dos pontos (meses)<input class="bcg-input" type="number" name="validity_months" min="1" max="120" step="1" required></label>
      <label>Pontos de boas-vindas na ativação<input class="bcg-input" type="number" name="welcome_points" min="0" max="100000" step="1" required></label>
      <label>Chave da campanha sem acúmulo (1 Ano Diamond)<input class="bcg-input" type="text" name="diamond_campaign_key" maxlength="100" required></label>
      <label><input type="checkbox" name="anti_accumulation_enabled"> Não acumular resgate com a campanha acima</label>
      <label><input type="checkbox" name="package_points_per_session"> Pacotes pontuam por sessão concluída</label>
      <div class="bcg-folder-actions"><button type="submit" class="bcg-small-button">Salvar regras</button></div>
    </form>
    <form class="bcg-form" data-program-levels-form hidden>
      <h4>Níveis e benefícios</h4>
      <div data-program-levels></div>
      <div class="bcg-folder-actions"><button type="submit" class="bcg-small-button">Salvar níveis</button></div>
    </form>
    <p class="bcg-status" role="status"></p>
  </section>`;
}

export function bindBCParaVoceProgramConfig(host, client) {
  const section = host.matches?.('[data-bc-program-config]')
    ? host : host.querySelector('[data-bc-program-config]');
  if (!section) return null;
  const load = section.querySelector('[data-load-program-config]');
  const status = section.querySelector('[role="status"]');
  const form = section.querySelector('[data-program-config-form]');
  const levelsForm = section.querySelector('[data-program-levels-form]');
  const levelsHost = section.querySelector('[data-program-levels]');
  const state = section.querySelector('[data-program-state]');
  let busy = false;
  const field = (name) => form.querySelector(`[name="${name}"]`);

  function fill(config) {
    field('points_per_real').value = config.points_per_real;
    field('redeem_points').value = config.redeem_points;
    field('redeem_value').value = (config.redeem_value_cents / 100).toFixed(2);
    field('validity_months').value = config.validity_months;
    field('welcome_points').value = config.welcome_points;
    field('diamond_campaign_key').value = config.diamond_campaign_key;
    field('anti_accumulation_enabled').checked = config.anti_accumulation_enabled === true;
    field('package_points_per_session').checked = config.package_points_per_session === true;
    state.textContent = config.automatic_enabled
      ? `Programa ligado${config.effective_at ? ` desde ${dateFormat.format(new Date(config.effective_at))}` : ''}.`
      : 'Programa desligado: nenhum crédito automático nem boas-vindas até o corte homologado.';
    levelsHost.innerHTML = (config.levels || []).map((level) => `
      <fieldset data-level-key="${escapeHtml(level.key)}">
        <legend>${escapeHtml(level.name)} (${escapeHtml(level.key)})</legend>
        <label>Nome<input class="bcg-input" name="level_name" value="${escapeHtml(level.name)}" required></label>
        <label>Pontos acumulados<input class="bcg-input" type="number" name="level_threshold" min="0" step="1" value="${escapeHtml(level.threshold)}" required></label>
        <label>Benefício<input class="bcg-input" name="level_benefit" maxlength="500" value="${escapeHtml(level.benefit || '')}"></label>
        <input type="hidden" name="level_sort" value="${escapeHtml(level.sort ?? 0)}">
      </fieldset>`).join('');
    const chips = host.querySelector?.('[data-bc-points-levels]');
    if (chips && config.levels?.length) chips.innerHTML = levelsHtml(config.levels);
    form.hidden = false;
    levelsForm.hidden = false;
    load.hidden = true;
  }

  load.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    load.disabled = true;
    status.textContent = 'Consultando regras…';
    try {
      const { data, error } = await client.rpc('bc_para_voce_get_program_config');
      if (error || !data || !Array.isArray(data.levels)) throw new Error('Regras indisponíveis');
      fill(data);
      status.textContent = '';
    } catch {
      status.textContent = 'Não foi possível consultar as regras do programa.';
    } finally {
      busy = false;
      load.disabled = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || !form.checkValidity()) return;
    busy = true;
    status.textContent = 'Salvando regras…';
    try {
      const { data, error } = await client.rpc('bc_para_voce_update_program_config', {
        p_config: {
          points_per_real: field('points_per_real').valueAsNumber,
          redeem_points: field('redeem_points').valueAsNumber,
          redeem_value_cents: Math.round(field('redeem_value').valueAsNumber * 100),
          validity_months: field('validity_months').valueAsNumber,
          welcome_points: field('welcome_points').valueAsNumber,
          diamond_campaign_key: field('diamond_campaign_key').value.trim(),
          anti_accumulation_enabled: field('anti_accumulation_enabled').checked,
          package_points_per_session: field('package_points_per_session').checked,
        },
      });
      if (error) throw error;
      if (data?.levels) fill(data);
      status.textContent = 'Regras salvas para os próximos créditos e resgates.';
    } catch (error) {
      status.textContent = error?.message || 'Não foi possível salvar as regras.';
    } finally {
      busy = false;
    }
  });

  levelsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || !levelsForm.checkValidity()) return;
    busy = true;
    status.textContent = 'Salvando níveis…';
    try {
      for (const row of levelsHost.querySelectorAll('[data-level-key]')) {
        const { error } = await client.rpc('bc_para_voce_update_level', {
          p_key: row.dataset.levelKey,
          p_name: row.querySelector('[name="level_name"]').value.trim(),
          p_threshold: row.querySelector('[name="level_threshold"]').valueAsNumber,
          p_benefit: row.querySelector('[name="level_benefit"]').value.trim(),
          p_sort: Number(row.querySelector('[name="level_sort"]').value),
        });
        if (error) throw error;
      }
      status.textContent = 'Níveis e benefícios salvos.';
    } catch (error) {
      status.textContent = error?.message || 'Não foi possível salvar os níveis.';
    } finally {
      busy = false;
    }
  });

  return { section };
}

export function renderBCParaVoceSummary() {
  return `<section class="bcg-client-portal" data-bc-para-voce aria-label="BC para Você">
    <p class="bcg-eyebrow">BC PARA VOCÊ</p>
    <p class="bcg-muted">Saldo, nível e benefício são consultados automaticamente ao abrir o cadastro.</p>
    <div class="bcg-folder-actions">
      <button class="bcg-small-button" type="button" data-bc-refresh>Atualizar saldo e nível</button>
      <button class="bcg-small-button" type="button" data-bc-activate hidden>Ativar conta</button>
    </div>
    <div class="bcg-folder-actions" data-bc-redeem-row hidden>
      <label>Blocos<input class="bcg-input" type="number" name="redeem_blocks" min="1" max="1000" step="1" value="1"></label>
      <label>Campanha (opcional)<input class="bcg-input" type="text" name="redeem_campaign" maxlength="100" placeholder="ex.: 1-ano-diamond"></label>
      <button class="bcg-small-button" type="button" data-bc-redeem>Resgatar pontos</button>
    </div>
    <p class="bcg-status" role="status">Carregando Pontos BC…</p>
  </section>`;
}

export function bindBCParaVoceSummary(host, client, clienteId, options = {}) {
  const refreshButton = host.querySelector('[data-bc-refresh]') || host.querySelector('button');
  const activateButton = host.querySelector('[data-bc-activate]');
  const redeemRow = host.querySelector('[data-bc-redeem-row]');
  const redeemButton = host.querySelector('[data-bc-redeem]');
  const blocksInput = host.querySelector('[name="redeem_blocks"]');
  const campaignInput = host.querySelector('[name="redeem_campaign"]');
  const status = host.querySelector('[role="status"]');
  const confirmAction = options.confirm
    || ((message) => host.ownerDocument?.defaultView?.confirm?.(message) === true);
  const makeIdempotencyKey = options.makeIdempotencyKey
    || (() => globalThis.crypto?.randomUUID?.()
      || `redeem-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  let busy = false;
  let summary = null;
  // A chave nasce com a intenção de resgate e só troca após sucesso:
  // repetir o clique ou tentar de novo não debita duas vezes.
  let pendingRedeemKey = null;

  async function refresh() {
    if (busy) return;
    busy = true;
    refreshButton.disabled = true;
    status.textContent = 'Consultando…';
    try {
      const { data, error } = await client.rpc('bc_para_voce_staff_summary', { p_cliente_id: clienteId });
      if (error) throw error;
      const lifetime = data?.lifetime_points ?? data?.total_points;
      const available = data?.available_points ?? data?.total_points;
      const levelName = data?.level_name || labels.get(data?.level);
      if (!levelName || !Number.isSafeInteger(lifetime) || lifetime < 0
        || !Number.isSafeInteger(available) || available < 0) {
        throw new Error('Resumo indisponível');
      }
      const pending = data?.pending_count ?? 0;
      if (!Number.isSafeInteger(pending) || pending < 0) throw new Error('Resumo indisponível');
      summary = data;
      const account = data.account_state === 'arquivado' ? 'Cadastro arquivado'
        : data.account_state === 'ativo' ? 'Conta ativa' : 'Ativação pendente';
      const benefit = data.benefit ? ` · ${data.benefit}` : '';
      const nextName = data.next_level_name
        || BC_LEVELS.find((item) => item.threshold > lifetime)?.name;
      const toNext = data.points_to_next
        ?? (BC_LEVELS.find((item) => item.threshold > lifetime)
          ? BC_LEVELS.find((item) => item.threshold > lifetime).threshold - lifetime
          : null);
      const progress = nextName && toNext > 0
        ? ` · Faltam ${number.format(toNext)} para ${nextName}` : '';
      const expiry = data.expires_at
        ? ` · Validade até ${dateFormat.format(new Date(data.expires_at))}` : '';
      const review = pending ? ` · ${number.format(pending)} crédito(s) pendente(s) de revisão` : '';
      status.textContent = `${account} · ${number.format(available)} Pontos BC disponíveis`
        + ` (${number.format(lifetime)} acumulados) · ${levelName}${benefit}${progress}${expiry}${review}`;
      if (activateButton) {
        const canActivate = data.account_state === 'ativacao_pendente'
          || (data.account_state === 'ativo' && !data.welcome_awarded && data.program_enabled);
        activateButton.hidden = !canActivate;
        activateButton.textContent = data.account_state === 'ativo'
          ? 'Creditar boas-vindas' : 'Ativar conta';
      }
      if (redeemRow && redeemButton) {
        const block = data.redeem_points;
        const canRedeem = Number.isSafeInteger(block) && block > 0 && available >= block
          && data.account_state !== 'arquivado' && data.program_enabled === true;
        redeemRow.hidden = !canRedeem;
        if (canRedeem) {
          redeemButton.textContent = `Resgatar ${number.format(block)} pts`
            + ` = ${currency.format((data.redeem_value_cents || 0) / 100)} por bloco`;
        }
      }
    } catch {
      status.textContent = 'Não foi possível consultar o BC para Você.';
    } finally {
      busy = false;
      refreshButton.disabled = false;
    }
  }

  refreshButton.addEventListener('click', refresh);

  activateButton?.addEventListener('click', async () => {
    if (busy) return;
    if (!confirmAction('Ativar a conta desta cliente no BC para Você? '
      + 'Os pontos de boas-vindas são creditados uma única vez, '
      + 'somente com o programa ligado.')) return;
    busy = true;
    activateButton.disabled = true;
    status.textContent = 'Ativando conta…';
    try {
      const { data, error } = await client.rpc('bc_para_voce_activate_account',
        { p_cliente_id: clienteId });
      if (error) throw error;
      busy = false;
      await refresh();
      if (data?.welcome_points_credited > 0) {
        status.textContent += ` · Boas-vindas: ${number.format(data.welcome_points_credited)} pontos creditados.`;
      }
    } catch (error) {
      status.textContent = error?.message || 'Não foi possível ativar a conta.';
    } finally {
      busy = false;
      activateButton.disabled = false;
    }
  });

  redeemButton?.addEventListener('click', async () => {
    if (busy || !summary) return;
    const blocks = blocksInput?.valueAsNumber || 1;
    if (!Number.isSafeInteger(blocks) || blocks < 1) return;
    const points = blocks * summary.redeem_points;
    const value = currency.format(blocks * (summary.redeem_value_cents || 0) / 100);
    if (!confirmAction(`Resgatar ${number.format(points)} Pontos BC por ${value} de desconto?`)) return;
    pendingRedeemKey = pendingRedeemKey || makeIdempotencyKey();
    busy = true;
    redeemButton.disabled = true;
    status.textContent = 'Resgatando pontos…';
    try {
      const { data, error } = await client.rpc('bc_para_voce_redeem_points', {
        p_cliente_id: clienteId,
        p_blocks: blocks,
        p_idempotency_key: pendingRedeemKey,
        p_campaign_key: campaignInput?.value.trim() || null,
      });
      if (error) throw error;
      pendingRedeemKey = null;
      busy = false;
      await refresh();
      status.textContent += ` · Resgate de ${number.format(data.redeemed_points)} pontos`
        + ` (${currency.format(data.value_cents / 100)}) registrado.`;
    } catch (error) {
      // Mantém a mesma chave: tentar de novo reaproveita o mesmo resgate.
      status.textContent = error?.message || 'Não foi possível resgatar os pontos.';
    } finally {
      busy = false;
      redeemButton.disabled = false;
    }
  });

  void refresh();
  return { refresh };
}

export function renderBCParaVocePointRule(version = {}) {
  const suggested = suggestBCPoints(version);
  return `<section class="bcg-procedure-editor" data-bc-point-rule aria-label="Regra de Pontos BC">
    <p class="bcg-eyebrow">FIDELIDADE BC PARA VOCÊ</p>
    <p class="bcg-muted">Modelo misto: preço-base para valor fixo e preço final confirmado para valor variável, na taxa configurada no programa. Uma regra manual substitui o automático neste procedimento.</p>
    <button type="button" class="bcg-small-button" data-load-point-rule>Consultar regra de pontos</button>
    <form class="bcg-form" hidden>
      <p class="bcg-muted" data-point-policy-status aria-live="polite"></p>
      <label>Pontos BC<input class="bcg-input" type="number" name="points" min="0" max="100000" step="1" required></label>
      ${suggested ? `<p class="bcg-muted">Sugestão pela tabela: ${number.format(suggested.points)} pontos para ${suggested.isStartingAt ? 'valor a partir de ' : ''}${currency.format(suggested.price)}.${suggested.isStartingAt ? ' Confirme o valor de referência antes de aprovar.' : ''}</p>
      <button type="button" class="bcg-small-button" data-suggest-point-rule="${suggested.points}">Preencher sugestão</button>` : '<p class="bcg-muted">Sem preço-base positivo: defina a pontuação manualmente ou mantenha zero.</p>'}
      <p class="bcg-muted">Salvar um valor cria uma exceção manual. Use 0 para desativar créditos futuros somente deste procedimento.</p>
      <div class="bcg-folder-actions"><button type="submit" class="bcg-small-button">Salvar exceção manual</button>
      <button type="button" class="bcg-small-button" data-reset-point-rule>Usar cálculo misto</button></div>
    </form>
    <p class="bcg-status" role="status"></p>
  </section>`;
}

export function bindBCParaVocePointRule(host, client, procedureId) {
  const load = host.querySelector('[data-load-point-rule]');
  const status = host.querySelector('[role="status"]');
  const form = host.querySelector('form');
  const input = form.querySelector('input');
  const submit = form.querySelector('[type="submit"]');
  const suggest = form.querySelector('[data-suggest-point-rule]');
  const reset = form.querySelector('[data-reset-point-rule]');
  const policyStatus = form.querySelector('[data-point-policy-status]');
  const args = { p_procedimento_id: procedureId };

  function describePolicy(mode, automaticEnabled) {
    const state = automaticEnabled ? 'habilitado' : 'desligado para homologação';
    policyStatus.textContent = mode === 'manual'
      ? `Exceção manual ativa. Cálculo automático global: ${state}.`
      : `Modo misto selecionado. Cálculo automático global: ${state}.`;
  }

  load.addEventListener('click', async () => {
    if (load.disabled) return;
    load.disabled = true;
    status.textContent = 'Consultando regra…';
    try {
      const { data, error } = await client.rpc('bc_para_voce_get_point_policy', args);
      if (error || !['automatic', 'manual'].includes(data?.mode)
        || !Number.isInteger(data?.points) || data.points < 0 || data.points > 100000
        || typeof data.automatic_enabled !== 'boolean') throw new Error('Regra indisponível');
      input.value = data.mode === 'manual' ? String(data.points) : '';
      describePolicy(data.mode, data.automatic_enabled);
      host.dataset.automaticEnabled = String(data.automatic_enabled);
      load.hidden = true;
      form.hidden = false;
      status.textContent = '';
    } catch {
      status.textContent = 'Não foi possível consultar a regra de pontos.';
    } finally {
      load.disabled = false;
    }
  });

  suggest?.addEventListener('click', () => {
    if (form.hidden || submit.disabled) return;
    // O valor sugerido é exibido na própria tela, sem envio ao banco até salvar.
    input.value = suggest.dataset.suggestPointRule;
    status.textContent = 'Sugestão preenchida. Revise e clique em Salvar exceção manual para aplicar.';
  });

  reset.addEventListener('click', async () => {
    if (reset.disabled || submit.disabled || form.hidden) return;
    reset.disabled = submit.disabled = true;
    status.textContent = 'Removendo exceção manual…';
    try {
      const { error } = await client.rpc('bc_para_voce_reset_point_rule', args);
      if (error) throw error;
      input.value = '';
      describePolicy('automatic', host.dataset.automaticEnabled === 'true');
      status.textContent = 'Modo misto restaurado. O cálculo global segue o estado de homologação.';
    } catch {
      status.textContent = 'Não foi possível restaurar o cálculo misto.';
    } finally {
      reset.disabled = submit.disabled = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled || !form.checkValidity()) return;
    const points = input.valueAsNumber;
    submit.disabled = input.disabled = true;
    status.textContent = 'Salvando pontos…';
    try {
      const { error } = await client.rpc('bc_para_voce_set_point_rule', { ...args, p_points: points });
      if (error) throw error;
      describePolicy('manual', host.dataset.automaticEnabled === 'true');
      status.textContent = 'Exceção manual salva para os próximos atendimentos finalizados.';
    } catch {
      status.textContent = 'Não foi possível salvar a regra de pontos.';
    } finally {
      submit.disabled = input.disabled = false;
    }
  });
}
