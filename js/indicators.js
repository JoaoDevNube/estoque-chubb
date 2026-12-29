import { supa, selectAll } from './supa.js';
import { latestUpload } from './crosscheck.js';
import { el, fmtPct, fmtDate, diasUteis } from './ui.js';

const chartRefs = new Map(); // canvasId -> instância Chart.js (várias podem coexistir na página)

// Paleta categórica (identidade), ordem fixa — nunca reordenar por valor nem
// por rank. Cada categoria de desvio sempre cai no mesmo slot, em qualquer
// gráfico. Categorias além da 8ª (não deveria acontecer na prática) caem em
// "outros" (cinza), em vez de gerar uma 9ª cor indistinguível.
const CATEGORY_SLOTS = {
  usuario: '--cat-1', status: '--cat-2', patrimonio: '--cat-3',
  localizacao: '--cat-4', movimentacao: '--cat-5',
  emprestimo_devolucao: '--cat-6', regularizacao: '--cat-7',
};
const CATEGORY_LABEL = {
  usuario: 'Usuário', status: 'Status', patrimonio: 'Patrimônio',
  localizacao: 'Localização', movimentacao: 'Movimentação',
  emprestimo_devolucao: 'Empréstimo/devolução', regularizacao: 'Regularização',
};
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function corDaCategoria(cat) {
  return cssVar(CATEGORY_SLOTS[cat] || '--chart-axis');
}

export function initDashboard() {
  render();
  document.addEventListener('dados-atualizados', render);
}

// tooltip = de onde o número vem (base/aba/campo) e a conta exata — aparece
// ao passar o mouse no card (ver .has-tip no CSS).
function kpiCard(label, value, kindClass, meta, note, tooltip) {
  const dotClass = kindClass || 'neutro';
  const attrs = { class: 'card kpi-card' + (tooltip ? ' has-tip' : '') };
  if (tooltip) attrs['data-tip'] = tooltip;
  return el('div', attrs, [
    el('span', { class: 'kpi-label' }, [el('span', { class: 'kpi-dot ' + dotClass }), label]),
    el('span', { class: 'kpi-value' + (kindClass ? ' ' + kindClass : '') }, [value]),
    meta ? el('span', { class: 'kpi-meta' }, [meta]) : null,
    note ? el('span', { class: 'kpi-note' }, [note]) : null,
  ]);
}

function tier(value, metaMin, alertaMax) {
  // value em %; metaMin = meta mínima (>=), abaixo de alertaMax é alerta vermelho
  if (value === null || Number.isNaN(value)) return '';
  if (value >= metaMin) return 'ok';
  if (value < alertaMax) return 'danger';
  return 'warn';
}
function tierInverso(value, metaMax, alertaMin) {
  // pra indicadores "quanto menor melhor" (ex.: pendências vencidas)
  if (value === null || Number.isNaN(value)) return '';
  if (value <= metaMax) return 'ok';
  if (value > alertaMin) return 'danger';
  return 'warn';
}

async function render() {
  const root = document.getElementById('dash-root');
  root.innerHTML = '';
  root.appendChild(el('div', { class: 'empty-state' }, ['Calculando indicadores…']));

  try {
    const [upInv, upGarantia, upFurto, upCabos, desvios, emprestimos, checklist, cronograma] = await Promise.all([
      latestUpload('inventario'),
      latestUpload('garantia'),
      latestUpload('furto'),
      latestUpload('cabos'),
      selectAll((from, to) => supa.from('desvios').select('*').range(from, to)),
      selectAll((from, to) => supa.from('emprestimos').select('*').range(from, to)),
      selectAll((from, to) => supa.from('checklist_armazenamento').select('*').order('data_vistoria', { ascending: false }).range(from, to)),
      supa.from('auditoria_cronograma').select('*').order('created_at', { ascending: false }).limit(1).then(r => { if (r.error) throw r.error; return r.data; }),
    ]);

    // select('*') puro no Supabase trunca em ~1000 linhas por padrão — sem
    // isso o Inventário (2014 itens) aparecia com "1000 ativos cadastrados".
    const itensDoLote = async (tabela, upload) =>
      upload ? selectAll((from, to) => supa.from(tabela).select('*').eq('upload_id', upload.id).range(from, to)) : [];
    const [invItens, garantiaItens, furtoItens, cabosItens] = await Promise.all([
      itensDoLote('inventario_itens', upInv),
      itensDoLote('garantia_itens', upGarantia),
      itensDoLote('furto_itens', upFurto),
      itensDoLote('cabos_itens', upCabos),
    ]);

    root.innerHTML = '';
    root.appendChild(buildInventarioBlock(invItens, desvios));
    root.appendChild(buildDesviosBlock(desvios));
    root.appendChild(buildGovernancaBlock(desvios));
    root.appendChild(buildManuaisBlock(emprestimos, checklist, cronograma));
    root.appendChild(buildComplementaresBlock(garantiaItens, furtoItens, cabosItens));
  } catch (e) {
    console.error(e);
    root.innerHTML = '';
    root.appendChild(el('p', {}, ['Erro ao calcular indicadores: ' + e.message]));
  }
}

const ESTOQUE_LIVRE_RE = /ESTOQUE/i;
const ASSISTENCIA_RE = /ASSIST/i;

function buildInventarioBlock(invItens, desvios) {
  const total = invItens.length;
  const serialsComDesvioAberto = new Set(
    desvios.filter(d => d.status !== 'regularizado' && d.serial).map(d => d.serial.toUpperCase())
  );
  const invSerials = new Set(invItens.filter(i => i.serial).map(i => i.serial.toUpperCase()));
  const divergentes = [...serialsComDesvioAberto].filter(s => invSerials.has(s)).length;
  const acuracidade = total ? ((total - divergentes) / total) * 100 : null;

  const rastreaveis = invItens.filter(i => i.patrimonio && i.filial && (i.responsavel_nome || i.responsavel_lan_id)).length;
  const rastreabilidade = total ? (rastreaveis / total) * 100 : null;

  // 3 baldes mutuamente exclusivos por responsavel_nome (testados nessa
  // ordem — "estoque" e "assistência" são checados antes de cair no
  // "com colaborador", senão "ASSISTÊNCIA TÉCNICA" contaria como colaborador).
  const emEstoqueLivre = invItens.filter(i => ESTOQUE_LIVRE_RE.test(i.responsavel_nome || '')).length;
  const emAssistencia = invItens.filter(i =>
    !ESTOQUE_LIVRE_RE.test(i.responsavel_nome || '') && ASSISTENCIA_RE.test(i.responsavel_nome || '')).length;
  const comColaborador = invItens.filter(i => {
    const r = (i.responsavel_nome || '').trim();
    return r && !ESTOQUE_LIVRE_RE.test(r) && !ASSISTENCIA_RE.test(r);
  }).length;
  const semResponsavel = total - emEstoqueLivre - emAssistencia - comColaborador;
  const estoqueLivrePct = total ? (emEstoqueLivre / total) * 100 : null;
  const assistenciaPct = total ? (emAssistencia / total) * 100 : null;
  const colaboradorPct = total ? (comColaborador / total) * 100 : null;

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['1. Controle do inventário'])]));
  const grid = el('div', { class: 'grid grid-3' });
  grid.appendChild(kpiCard('Acuracidade do estoque',
    total ? fmtPct(acuracidade) : '—', tier(acuracidade ?? 0, 95, 90),
    total ? `${total - divergentes} sem divergência de ${total}` : 'sem lote de inventário',
    'Meta ≥95% · alerta <90%',
    'Base: Inventário (aba Consolidado_Estoque_Real).\n(total − seriais com desvio aberto que também existem no inventário) ÷ total de itens do lote mais recente.'));
  grid.appendChild(kpiCard('Rastreabilidade',
    total ? fmtPct(rastreabilidade) : '—', tier(rastreabilidade ?? 0, 95, 90),
    total ? `${rastreaveis} com patrimônio+local+responsável de ${total}` : '',
    'Meta ≥95% · alerta <90%',
    'Base: Inventário (aba Consolidado_Estoque_Real).\n% de linhas com Patrimônio + Filial + Responsável (nome ou LAN ID) todos preenchidos.'));
  grid.appendChild(kpiCard('Ativos cadastrados', total ? String(total) : '—', 'neutro', '', '',
    'Base: Inventário (aba Consolidado_Estoque_Real).\nContagem simples de linhas do lote mais recente.'));
  wrap.appendChild(grid);

  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Situação da posse']),
    el('span', { class: 'hint' }, ['Baseado no responsável atual do ativo']),
  ]));
  const gridPosse = el('div', { class: 'grid grid-3' });
  gridPosse.appendChild(kpiCard('Em estoque livre', total ? fmtPct(estoqueLivrePct) : '—', 'ok',
    total ? `${emEstoqueLivre} de ${total}` : '', 'Responsável contém "estoque"',
    'Base: Inventário (aba Consolidado_Estoque_Real), campo Responsavel_Atual.\nConta linhas cujo responsável contém "estoque" (ex.: "TI / Estoque").'));
  gridPosse.appendChild(kpiCard('Em assistência técnica', total ? fmtPct(assistenciaPct) : '—', 'warn',
    total ? `${emAssistencia} de ${total}` : '', 'Responsável contém "assistência"',
    'Base: Inventário (aba Consolidado_Estoque_Real), campo Responsavel_Atual.\nConta linhas cujo responsável contém "assistência" e NÃO contém "estoque".'));
  gridPosse.appendChild(kpiCard('Com colaborador vinculado', total ? fmtPct(colaboradorPct) : '—', 'neutro',
    total ? `${comColaborador} de ${total}${semResponsavel ? ` · ${semResponsavel} sem responsável informado` : ''}` : '', '',
    'Base: Inventário (aba Consolidado_Estoque_Real), campo Responsavel_Atual.\nLinhas com responsável preenchido que não caem nos 2 baldes anteriores (estoque/assistência).'));
  wrap.appendChild(gridPosse);

  // --- Perfil do parque: tipo, marca, filial — dados já coletados no
  // upload do Inventário, só não tinham visual ainda ---
  const porTipo = contarPorChaveNormalizada(invItens, 'tipo');
  const porMarca = contarPorChaveNormalizada(invItens, 'marca');
  const porFilial = contarPorChaveNormalizada(invItens, 'filial');

  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Perfil do parque']),
    el('span', { class: 'hint' }, ['Por tipo, marca e filial']),
  ]));
  const gridPerfil = el('div', { class: 'grid grid-3' });

  const coresTipo = coresParaChavesAbertas(Object.keys(porTipo));
  const chavesTipo = chavesPorValorDesc(porTipo);
  const colTipo = el('div', {}, [
    el('h3', { style: 'font-size:13px;margin-bottom:8px' }, ['Por tipo']),
    donutCard('chart-perfil-tipo', chavesTipo, chavesTipo.map(c => porTipo[c]), chavesTipo.map(c => coresTipo.get(c)), { unidade: 'ativo(s)', total, centro: 'Ativos',
      tooltip: 'Base: Inventário (aba Consolidado_Estoque_Real), campo Tipo.\nContagem por valor (maiúsculas normalizadas antes de agrupar).' }),
  ]);
  gridPerfil.appendChild(colTipo);

  const coresMarca = coresParaChavesAbertas(Object.keys(porMarca));
  const chavesMarca = chavesPorValorDesc(porMarca);
  const colMarca = el('div', {}, [
    el('h3', { style: 'font-size:13px;margin-bottom:8px' }, ['Por marca']),
    chartCard('chart-perfil-marca', chavesMarca, chavesMarca.map(c => porMarca[c]), chavesMarca.map(c => coresMarca.get(c)), { unidade: 'ativo(s)', total,
      tooltip: 'Base: Inventário (aba Consolidado_Estoque_Real), campo Marca.\nContagem por valor (maiúsculas normalizadas antes de agrupar).' }),
  ]);
  gridPerfil.appendChild(colMarca);

  const coresFilial = coresParaChavesAbertas(Object.keys(porFilial));
  const chavesFilial = chavesPorValorDesc(porFilial);
  const colFilial = el('div', {}, [
    el('h3', { style: 'font-size:13px;margin-bottom:8px' }, ['Por filial']),
    chartCard('chart-perfil-filial', chavesFilial, chavesFilial.map(c => porFilial[c]), chavesFilial.map(c => coresFilial.get(c)), { unidade: 'ativo(s)', total,
      tooltip: 'Base: Inventário (aba Consolidado_Estoque_Real), campo Matriz/Filial.\nContagem por valor (maiúsculas normalizadas antes de agrupar, pra não separar "Rio de Janeiro" de "RIO DE JANEIRO").' }),
  ]);
  gridPerfil.appendChild(colFilial);

  wrap.appendChild(gridPerfil);
  return wrap;
}

function buildDesviosBlock(desvios) {
  const total = desvios.length;
  const regularizados = desvios.filter(d => d.status === 'regularizado').length;
  const abertos = desvios.filter(d => d.status !== 'regularizado');
  const hoje = new Date().toISOString().slice(0, 10);
  const vencidas = abertos.filter(d => d.prazo_acordado && d.prazo_acordado < hoje).length;
  const reincidentes = desvios.filter(d => d.reincidente).length;

  const regularizacaoPct = total ? (regularizados / total) * 100 : null;
  const pendentesVencidasPct = abertos.length ? (vencidas / abertos.length) * 100 : null;
  const reincidenciaPct = total ? (reincidentes / total) * 100 : null;

  const tempos = desvios.filter(d => d.status === 'regularizado' && d.data_identificacao && d.data_regularizacao)
    .map(d => diasUteis(d.data_identificacao, d.data_regularizacao));
  const tempoMedio = tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : null;

  const porCategoria = {};
  desvios.forEach(d => { porCategoria[d.categoria] = (porCategoria[d.categoria] || 0) + 1; });

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['3. Desvios e regularização'])]));
  const grid = el('div', { class: 'grid grid-4' });
  grid.appendChild(kpiCard('Regularização', total ? fmtPct(regularizacaoPct) : '—', tier(regularizacaoPct ?? 0, 90, 80),
    `${regularizados} de ${total} identificados`, 'Meta ≥90% · alerta <80%',
    'Base: tabela "desvios" (gerada pelo cruzamento Inventário + Novos Usuários + Desligamento).\n% com status = regularizado sobre o total de desvios já identificados.'));
  grid.appendChild(kpiCard('Pendências vencidas', abertos.length ? fmtPct(pendentesVencidasPct) : '—', tierInverso(pendentesVencidasPct ?? 0, 5, 10),
    `${vencidas} vencida(s) de ${abertos.length} aberta(s)`, 'Meta ≤5% · alerta >10%',
    'Base: tabela "desvios".\n% de desvios abertos (status ≠ regularizado) cujo prazo_acordado já passou da data de hoje, sobre o total de abertos.'));
  grid.appendChild(kpiCard('Tempo médio de regularização', tempoMedio !== null ? tempoMedio.toFixed(1) + ' dias úteis' : '—',
    tempoMedio !== null ? (tempoMedio <= 5 ? 'ok' : tempoMedio > 7 ? 'danger' : 'warn') : '',
    `${tempos.length} regularizado(s) com datas`, 'Meta ≤5 dias · alerta >7 dias',
    'Base: tabela "desvios".\nMédia de dias úteis entre data_identificacao e data_regularizacao — só dos regularizados com as 2 datas preenchidas.'));
  grid.appendChild(kpiCard('Reincidência', total ? fmtPct(reincidenciaPct) : '—', tierInverso(reincidenciaPct ?? 0, 5, 10),
    `${reincidentes} de ${total}`, 'Meta ≤5% · alerta >10%',
    'Base: tabela "desvios", campo reincidente.\n% marcado reincidente = true (mesmo serial + tipo que já tinha sido regularizado antes) sobre o total.'));
  wrap.appendChild(grid);

  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Desvios por categoria']),
    el('span', { class: 'hint' }, [total ? `${total} identificados no total` : '']),
  ]));
  const cats = Object.keys(porCategoria);
  wrap.appendChild(donutCard('chart-categorias', cats.map(c => CATEGORY_LABEL[c] || c), cats.map(c => porCategoria[c]), cats.map(corDaCategoria), { unidade: 'desvio(s)', total, centro: 'Total',
    tooltip: 'Base: tabela "desvios", campo categoria.\nContagem de desvios (abertos + regularizados) por categoria.' }));
  return wrap;
}

// Plugin leve que escreve o valor no topo de cada barra (rótulo direto —
// tooltip nunca é o único jeito de ler o número).
const valueLabelPlugin = {
  id: 'valueLabel',
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    const meta = chart.getDatasetMeta(0);
    ctx.save();
    ctx.fillStyle = cssVar('--text');
    ctx.font = '600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    meta.data.forEach((bar, i) => {
      const value = chart.data.datasets[0].data[i];
      if (value === 0 || value == null) return;
      ctx.fillText(String(value), bar.x, bar.y - 6);
    });
    ctx.restore();
  },
};

// Card com um gráfico de barras (categoria = identidade, cor fixa por item)
// + legenda própria abaixo. Reaproveitado por garantia, furto, cabos.
function chartCard(canvasId, labels, values, colors, { unidade = '', total = null, tooltip = '' } = {}) {
  const chartWrap = el('div', { class: 'chart-wrap' }, [el('canvas', { id: canvasId })]);
  const legend = el('div', { class: 'chart-legend', id: canvasId + '-legend' });
  const attrs = { class: 'card chart-card' + (tooltip ? ' has-tip' : '') };
  if (tooltip) attrs['data-tip'] = tooltip;
  const card = el('div', attrs, [chartWrap, legend]);
  queueMicrotask(() => desenharGraficoBarras(canvasId, labels, values, colors, { unidade, total }));
  return card;
}

// Card com gráfico de rosca (poucas categorias, valores bem distintos entre
// si — barra fica esparsa demais; rosca mostra a proporção do total de uma
// vez, com o total no centro). Mesma regra de cor fixa por categoria.
function donutCard(canvasId, labels, values, colors, { unidade = '', total = null, centro = '', tooltip = '' } = {}) {
  const chartWrap = el('div', { class: 'chart-wrap chart-wrap-donut' }, [el('canvas', { id: canvasId })]);
  const legend = el('div', { class: 'chart-legend', id: canvasId + '-legend' });
  const attrs = { class: 'card chart-card' + (tooltip ? ' has-tip' : '') };
  if (tooltip) attrs['data-tip'] = tooltip;
  const card = el('div', attrs, [chartWrap, legend]);
  queueMicrotask(() => desenharGraficoDonut(canvasId, labels, values, colors, { unidade, total, centro }));
  return card;
}

function desenharGraficoBarras(canvasId, labels, values, colors, { unidade, total }) {
  const ctx = document.getElementById(canvasId);
  const legendEl = document.getElementById(canvasId + '-legend');
  if (!ctx) return;
  if (chartRefs.has(canvasId)) chartRefs.get(canvasId).destroy();

  if (!labels.length) {
    ctx.replaceWith(el('div', { class: 'empty-state', id: canvasId }, ['Sem dados ainda.']));
    legendEl.innerHTML = '';
    return;
  }

  const gridColor = cssVar('--chart-grid');
  const axisColor = cssVar('--chart-axis');
  const inkMuted = cssVar('--chart-ink-2');

  const chart = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets: [{ data: values, backgroundColor: colors, barThickness: 22, borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom' }] },
    plugins: [valueLabelPlugin],
    options: {
      layout: { padding: { top: 18 } },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => `${c.raw} ${unidade}${total ? ` (${((c.raw / total) * 100).toFixed(0)}% do total)` : ''}` } },
      },
      scales: {
        y: { beginAtZero: true, ticks: { precision: 0, color: inkMuted }, grid: { color: gridColor, drawTicks: false }, border: { color: axisColor } },
        x: { ticks: { color: inkMuted }, grid: { display: false }, border: { color: axisColor } },
      },
    },
  });
  chartRefs.set(canvasId, chart);

  legendEl.innerHTML = '';
  labels.forEach((label, i) => {
    legendEl.appendChild(el('span', { class: 'chart-legend-item' }, [
      el('span', { class: 'chart-legend-swatch', style: `background:${colors[i]}` }),
      `${label} (${values[i]})`,
    ]));
  });
}

// Plugin que escreve total + rótulo no centro da rosca (o buraco nunca fica
// vazio — é onde o olho bate primeiro).
function centerTextPlugin(total, centro) {
  return {
    id: 'centerText',
    afterDraw(chart) {
      const { ctx, chartArea } = chart;
      const cx = (chartArea.left + chartArea.right) / 2;
      const cy = (chartArea.top + chartArea.bottom) / 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = cssVar('--text');
      ctx.font = '700 28px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(total ?? 0), cx, cy + 4);
      if (centro) {
        ctx.fillStyle = cssVar('--chart-ink-2');
        ctx.font = '600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText(centro, cx, cy + 6);
      }
      ctx.restore();
    },
  };
}

function desenharGraficoDonut(canvasId, labels, values, colors, { unidade, total, centro }) {
  const ctx = document.getElementById(canvasId);
  const legendEl = document.getElementById(canvasId + '-legend');
  if (!ctx) return;
  if (chartRefs.has(canvasId)) chartRefs.get(canvasId).destroy();

  if (!labels.length) {
    ctx.replaceWith(el('div', { class: 'empty-state', id: canvasId }, ['Sem dados ainda.']));
    legendEl.innerHTML = '';
    return;
  }

  const surface = cssVar('--white') || '#ffffff';

  const chart = new Chart(ctx, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: surface, borderWidth: 2, hoverOffset: 6 }] },
    plugins: [centerTextPlugin(total, centro)],
    options: {
      cutout: '68%',
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => `${c.label}: ${c.raw} ${unidade}${total ? ` (${((c.raw / total) * 100).toFixed(0)}%)` : ''}` } },
      },
    },
  });
  chartRefs.set(canvasId, chart);

  legendEl.innerHTML = '';
  labels.forEach((label, i) => {
    legendEl.appendChild(el('span', { class: 'chart-legend-item' }, [
      el('span', { class: 'chart-legend-swatch', style: `background:${colors[i]}` }),
      `${label} (${values[i]}${total ? ` · ${((values[i] / total) * 100).toFixed(0)}%` : ''})`,
    ]));
  });
}

// Cor estável pra categorias "abertas" (texto livre, tipo "motivo"): ordena
// alfabético pra ordem não pular a cada render, usa os mesmos 8 slots fixos
// e dobra o resto em "Outros" (cinza) em vez de gerar uma 9ª cor.
function coresParaChavesAbertas(chaves) {
  const slots = ['--cat-1', '--cat-2', '--cat-3', '--cat-4', '--cat-5', '--cat-6', '--cat-7', '--cat-8'];
  const ordenadas = [...chaves].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const mapa = new Map();
  ordenadas.forEach((chave, i) => mapa.set(chave, cssVar(i < slots.length ? slots[i] : '--chart-axis')));
  return mapa;
}

function buildGovernancaBlock(desvios) {
  const comJustificativa = desvios.filter(d => d.justificativa);
  const comEvidencia = comJustificativa.filter(d => d.evidencia_url);
  const evidenciasPct = comJustificativa.length ? (comEvidencia.length / comJustificativa.length) * 100 : null;

  const avaliados = desvios.filter(d => d.aprovado_chubb !== null && d.aprovado_chubb !== undefined);
  const aprovados = avaliados.filter(d => d.aprovado_chubb === true);
  const aprovacaoPct = avaliados.length ? (aprovados.length / avaliados.length) * 100 : null;

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['4. Qualidade das justificativas e governança'])]));
  const grid = el('div', { class: 'grid grid-4' });
  grid.appendChild(kpiCard('Justificativas com evidências', comJustificativa.length ? fmtPct(evidenciasPct) : '—', tier(evidenciasPct ?? 0, 95, 90),
    `${comEvidencia.length} de ${comJustificativa.length} justificadas`, 'Meta ≥95% · alerta <90%',
    'Base: tabela "desvios", campos justificativa e evidencia_url.\n% de desvios com justificativa preenchida que também têm evidencia_url preenchida.'));
  grid.appendChild(kpiCard('Aprovação das justificativas', avaliados.length ? fmtPct(aprovacaoPct) : '—', tier(aprovacaoPct ?? 0, 90, 80),
    `${aprovados.length} de ${avaliados.length} avaliadas`, 'Meta ≥90% · alerta <80%',
    'Base: tabela "desvios", campo aprovado_chubb.\n% marcado true sobre o total de desvios já avaliados (aprovado_chubb não nulo).'));
  grid.appendChild(kpiCard('Movimentações no prazo', '—', '', '', 'Precisa de SLA por tipo de movimentação definido com a Chubb — ainda não configurado.',
    'Sem base de referência ainda — depende de SLA por tipo de movimentação ser definido com a Chubb.'));
  grid.appendChild(kpiCard('Conformidade das movimentações', '—', '', '', 'Idem — depende da definição de critérios/evidências obrigatórias por movimentação.',
    'Sem base de referência ainda — depende de critérios/evidências obrigatórias por movimentação serem definidos.'));
  wrap.appendChild(grid);
  return wrap;
}

function buildManuaisBlock(emprestimos, checklist, cronogramaRows) {
  const completos = emprestimos.filter(e => e.registro_completo).length;
  const emprestimosPct = emprestimos.length ? (completos / emprestimos.length) * 100 : null;

  const previstas = emprestimos.filter(e => e.previsao_devolucao);
  const devolvidasNoPrazo = previstas.filter(e => e.data_devolucao_real && e.data_devolucao_real <= e.previsao_devolucao).length;
  const devolvidas = previstas.filter(e => e.data_devolucao_real).length;
  const devolucaoPct = devolvidas ? (devolvidasNoPrazo / devolvidas) * 100 : null;

  let armazenamentoPct = null, armazenamentoCriticoFalho = false, dataVistoria = null;
  if (checklist.length) {
    dataVistoria = checklist[0].data_vistoria;
    const doMesmoDia = checklist.filter(c => c.data_vistoria === dataVistoria);
    const conformes = doMesmoDia.filter(c => c.conforme).length;
    armazenamentoPct = (conformes / doMesmoDia.length) * 100;
    armazenamentoCriticoFalho = doMesmoDia.some(c => c.critico && !c.conforme);
  }

  const cron = cronogramaRows[0];
  const auditadoPct = cron && cron.equipamentos_previstos ? (cron.equipamentos_auditados / cron.equipamentos_previstos) * 100 : null;

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['2. Movimentações, empréstimos e armazenamento']),
    el('span', { class: 'hint' }, ['Alimentados pelos módulos manuais']),
  ]));
  const grid = el('div', { class: 'grid grid-4' });
  grid.appendChild(kpiCard('Inventário auditado', cron ? fmtPct(auditadoPct) : '—', tier(auditadoPct ?? 0, 95, 90),
    cron ? `${cron.equipamentos_auditados} de ${cron.equipamentos_previstos} (${cron.periodo})` : '', 'Meta ≥95% do planejado',
    'Base: tabela "auditoria_cronograma" (módulo manual), registro mais recente.\nequipamentos_auditados ÷ equipamentos_previstos do período.'));
  grid.appendChild(kpiCard('Controle de empréstimos', emprestimos.length ? fmtPct(emprestimosPct) : '—', tier(emprestimosPct ?? 0, 95, 90),
    `${completos} de ${emprestimos.length} com registro completo`, 'Meta ≥95% · alerta <90%',
    'Base: tabela "emprestimos" (módulo manual), campo registro_completo.\n% marcado true sobre o total de empréstimos.'));
  grid.appendChild(kpiCard('Devoluções no prazo', devolvidas ? fmtPct(devolucaoPct) : '—', tier(devolucaoPct ?? 0, 90, 80),
    `${devolvidasNoPrazo} de ${devolvidas} devolvidas no prazo`, 'Meta ≥90% · alerta <80%',
    'Base: tabela "emprestimos" (módulo manual).\nDe quem tinha previsao_devolucao e já foi devolvido, % com data_devolucao_real ≤ previsao_devolucao.'));
  grid.appendChild(kpiCard('Conformidade do armazenamento', checklist.length ? fmtPct(armazenamentoPct) : '—',
    armazenamentoCriticoFalho ? 'danger' : tier(armazenamentoPct ?? 0, 95, 90),
    checklist.length ? `Última vistoria: ${fmtDate(dataVistoria)}${armazenamentoCriticoFalho ? ' · requisito crítico reprovado!' : ''}` : '',
    'Meta ≥95% · críticos devem ser 100%',
    'Base: tabela "checklist_armazenamento" (módulo manual), itens da vistoria mais recente (mesma data_vistoria).\n% com conforme = true sobre o total de itens dessa vistoria.'));
  wrap.appendChild(grid);
  return wrap;
}

function contarPorChave(itens, campo) {
  const mapa = {};
  itens.forEach(i => {
    const chave = (i[campo] || '').toString().trim() || 'Não informado';
    mapa[chave] = (mapa[chave] || 0) + 1;
  });
  return mapa;
}

// Igual contarPorChave, mas normaliza maiúsculas/minúsculas antes de agrupar
// — campos tipo Tipo/Marca/Filial vêm de preenchimento manual e têm a mesma
// categoria escrita de formas diferentes ("Rio de Janeiro" x "RIO DE
// JANEIRO"); sem isso o gráfico esfacela a mesma categoria em duas barras.
function contarPorChaveNormalizada(itens, campo) {
  const mapa = {};
  itens.forEach(i => {
    const bruto = (i[campo] || '').toString().trim();
    const chave = bruto ? bruto.toUpperCase() : 'NÃO INFORMADO';
    mapa[chave] = (mapa[chave] || 0) + 1;
  });
  return mapa;
}

// Devolve as chaves de um mapa contagem ordenadas por valor desc — só pra
// ordem de EXIBIÇÃO das barras/fatias; a cor de cada chave continua vindo
// do mapa de cores (esse sim fixo por ordem alfabética), nunca muda com rank.
function chavesPorValorDesc(mapaContagem) {
  return Object.keys(mapaContagem).sort((a, b) => mapaContagem[b] - mapaContagem[a]);
}

function buildComplementaresBlock(garantiaItens, furtoItens, cabosItens) {
  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['5. Garantia, furto e cabos']),
    el('span', { class: 'hint' }, ['Bases complementares do inventário']),
  ]));

  // --- Garantia ---
  const totalGarantia = garantiaItens.length;
  const comCobertura = garantiaItens.filter(g => g.cobertura_garantia === true).length;
  const custoForaGarantia = garantiaItens
    .filter(g => g.cobertura_garantia === false && typeof g.custo === 'number')
    .reduce((soma, g) => soma + g.custo, 0);
  const coberturaPct = totalGarantia ? (comCobertura / totalGarantia) * 100 : null;

  const grid1 = el('div', { class: 'grid grid-3' });
  grid1.appendChild(kpiCard('Casos de garantia', totalGarantia ? String(totalGarantia) : '—', 'neutro', '', '',
    'Base: Inventário (aba Garantia, dentro do mesmo arquivo).\nContagem de linhas do lote mais recente dessa aba.'));
  grid1.appendChild(kpiCard('Com cobertura do fabricante', totalGarantia ? fmtPct(coberturaPct) : '—',
    tier(coberturaPct ?? 0, 60, 30), `${comCobertura} de ${totalGarantia}`, '',
    'Base: aba Garantia, campo "Cobertura Garantia?".\n% de linhas com cobertura_garantia = Sim, sobre o total de casos de garantia.'));
  grid1.appendChild(kpiCard('Custo fora de garantia', totalGarantia ? custoForaGarantia.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—',
    custoForaGarantia > 0 ? 'warn' : 'ok', '', 'Soma do campo Custo quando não há cobertura',
    'Base: aba Garantia, campos "Cobertura Garantia?" e "Custo".\nSoma o Custo das linhas com cobertura = Não e custo numérico válido (ignora texto não numérico).'));
  wrap.appendChild(grid1);

  const motivosGarantia = contarPorChave(garantiaItens, 'motivo');
  const coresGarantia = coresParaChavesAbertas(Object.keys(motivosGarantia));
  const chavesGarantia = [...coresGarantia.keys()];
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h3', {}, ['Garantia — motivos mais comuns'])]));
  wrap.appendChild(chartCard('chart-garantia-motivo', chavesGarantia, chavesGarantia.map(c => motivosGarantia[c]), chavesGarantia.map(c => coresGarantia.get(c)), { unidade: 'caso(s)', total: totalGarantia,
    tooltip: 'Base: aba Garantia, campo Motivo.\nContagem de casos por texto do motivo, como veio na planilha.' }));

  // --- Furto ---
  const totalFurto = furtoItens.length;
  const evitaveis = furtoItens.filter(f => f.evitavel === true).length;
  const comBaixa = furtoItens.filter(f => f.baixa_realizada === true).length;
  const evitavelPct = totalFurto ? (evitaveis / totalFurto) * 100 : null;
  const baixaPct = totalFurto ? (comBaixa / totalFurto) * 100 : null;

  const grid2 = el('div', { class: 'grid grid-3' });
  grid2.appendChild(kpiCard('Casos de furto', totalFurto ? String(totalFurto) : '—', 'neutro', '', '',
    'Base: Inventário (aba Furto, dentro do mesmo arquivo).\nContagem de linhas do lote mais recente dessa aba.'));
  grid2.appendChild(kpiCard('Considerados evitáveis', totalFurto ? fmtPct(evitavelPct) : '—',
    tierInverso(evitavelPct ?? 0, 30, 60), `${evitaveis} de ${totalFurto}`, '',
    'Base: aba Furto, campo "Evitável?".\n% de linhas com evitavel = Sim, sobre o total de casos de furto.'));
  grid2.appendChild(kpiCard('Com baixa patrimonial realizada', totalFurto ? fmtPct(baixaPct) : '—',
    tier(baixaPct ?? 0, 90, 70), `${comBaixa} de ${totalFurto}`, '',
    'Base: aba Furto, campo "Baixa Realizada?".\n% de linhas com baixa_realizada = Sim, sobre o total de casos de furto.'));
  wrap.appendChild(grid2);

  const motivosFurto = contarPorChave(furtoItens, 'motivo');
  const coresFurto = coresParaChavesAbertas(Object.keys(motivosFurto));
  const chavesFurto = [...coresFurto.keys()];
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h3', {}, ['Furto — motivos mais comuns'])]));
  wrap.appendChild(chartCard('chart-furto-motivo', chavesFurto, chavesFurto.map(c => motivosFurto[c]), chavesFurto.map(c => coresFurto.get(c)), { unidade: 'caso(s)', total: totalFurto,
    tooltip: 'Base: aba Furto, campo Motivo.\nContagem de casos por texto do motivo, como veio na planilha.' }));

  // --- Cabos ---
  const totalCabos = cabosItens.length;
  const porSetor = contarPorChave(cabosItens, 'setor');
  const coresSetor = coresParaChavesAbertas(Object.keys(porSetor));
  const chavesSetor = [...coresSetor.keys()];

  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h3', {}, ['Cabos — trocas por setor']),
    el('span', { class: 'hint' }, [totalCabos ? `${totalCabos} trocas registradas` : '']),
  ]));
  wrap.appendChild(chartCard('chart-cabos-setor', chavesSetor, chavesSetor.map(c => porSetor[c]), chavesSetor.map(c => coresSetor.get(c)), { unidade: 'troca(s)', total: totalCabos,
    tooltip: 'Base: aba Cabos, campo Setor.\nContagem de trocas por setor, como veio na planilha.' }));

  return wrap;
}
