import { supa } from './supa.js';
import { latestUpload } from './crosscheck.js';
import { el, fmtPct, fmtDate, diasUteis } from './ui.js';

let chartRef = null;

export function initDashboard() {
  render();
  document.addEventListener('dados-atualizados', render);
}

function kpiCard(label, value, kindClass, meta, note) {
  return el('div', { class: 'card kpi-card' }, [
    el('span', { class: 'kpi-label' }, [label]),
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
    const [upInv, desvios, emprestimos, checklist, cronograma] = await Promise.all([
      latestUpload('inventario'),
      supa.from('desvios').select('*').then(r => { if (r.error) throw r.error; return r.data; }),
      supa.from('emprestimos').select('*').then(r => { if (r.error) throw r.error; return r.data; }),
      supa.from('checklist_armazenamento').select('*').order('data_vistoria', { ascending: false }).then(r => { if (r.error) throw r.error; return r.data; }),
      supa.from('auditoria_cronograma').select('*').order('created_at', { ascending: false }).limit(1).then(r => { if (r.error) throw r.error; return r.data; }),
    ]);

    const invItens = upInv ? (await supa.from('inventario_itens').select('*').eq('upload_id', upInv.id)).data : [];

    root.innerHTML = '';
    root.appendChild(buildInventarioBlock(invItens, desvios));
    root.appendChild(buildDesviosBlock(desvios));
    root.appendChild(buildGovernancaBlock(desvios));
    root.appendChild(buildManuaisBlock(emprestimos, checklist, cronograma));
  } catch (e) {
    console.error(e);
    root.innerHTML = '';
    root.appendChild(el('p', {}, ['Erro ao calcular indicadores: ' + e.message]));
  }
}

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

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['1. Controle do inventário'])]));
  const grid = el('div', { class: 'grid grid-4' });
  grid.appendChild(kpiCard('Acuracidade do estoque',
    total ? fmtPct(acuracidade) : '—', tier(acuracidade ?? 0, 95, 90),
    total ? `${total - divergentes} sem divergência de ${total}` : 'sem lote de inventário',
    'Meta ≥95% · alerta <90%'));
  grid.appendChild(kpiCard('Rastreabilidade',
    total ? fmtPct(rastreabilidade) : '—', tier(rastreabilidade ?? 0, 95, 90),
    total ? `${rastreaveis} com patrimônio+local+responsável de ${total}` : '',
    'Meta ≥95% · alerta <90%'));
  wrap.appendChild(grid);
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
    `${regularizados} de ${total} identificados`, 'Meta ≥90% · alerta <80%'));
  grid.appendChild(kpiCard('Pendências vencidas', abertos.length ? fmtPct(pendentesVencidasPct) : '—', tierInverso(pendentesVencidasPct ?? 0, 5, 10),
    `${vencidas} vencida(s) de ${abertos.length} aberta(s)`, 'Meta ≤5% · alerta >10%'));
  grid.appendChild(kpiCard('Tempo médio de regularização', tempoMedio !== null ? tempoMedio.toFixed(1) + ' dias úteis' : '—',
    tempoMedio !== null ? (tempoMedio <= 5 ? 'ok' : tempoMedio > 7 ? 'danger' : 'warn') : '',
    `${tempos.length} regularizado(s) com datas`, 'Meta ≤5 dias · alerta >7 dias'));
  grid.appendChild(kpiCard('Reincidência', total ? fmtPct(reincidenciaPct) : '—', tierInverso(reincidenciaPct ?? 0, 5, 10),
    `${reincidentes} de ${total}`, 'Meta ≤5% · alerta >10%'));
  wrap.appendChild(grid);

  wrap.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['Desvios por categoria'])]));
  const chartCard = el('div', { class: 'card' }, [el('canvas', { id: 'chart-categorias', height: '90' })]);
  wrap.appendChild(chartCard);
  queueMicrotask(() => drawCategoriaChart(porCategoria, total));
  return wrap;
}

function drawCategoriaChart(porCategoria, total) {
  const ctx = document.getElementById('chart-categorias');
  if (!ctx) return;
  if (chartRef) chartRef.destroy();
  const labels = Object.keys(porCategoria);
  const values = Object.values(porCategoria);
  chartRef = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets: [{ label: 'Desvios', data: values, backgroundColor: '#150F90' }] },
    options: {
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.raw} (${total ? ((c.raw / total) * 100).toFixed(0) : 0}%)` } } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
    },
  });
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
    `${comEvidencia.length} de ${comJustificativa.length} justificadas`, 'Meta ≥95% · alerta <90%'));
  grid.appendChild(kpiCard('Aprovação das justificativas', avaliados.length ? fmtPct(aprovacaoPct) : '—', tier(aprovacaoPct ?? 0, 90, 80),
    `${aprovados.length} de ${avaliados.length} avaliadas`, 'Meta ≥90% · alerta <80%'));
  grid.appendChild(kpiCard('Movimentações no prazo', '—', '', '', 'Precisa de SLA por tipo de movimentação definido com a Chubb — ainda não configurado.'));
  grid.appendChild(kpiCard('Conformidade das movimentações', '—', '', '', 'Idem — depende da definição de critérios/evidências obrigatórias por movimentação.'));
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
    cron ? `${cron.equipamentos_auditados} de ${cron.equipamentos_previstos} (${cron.periodo})` : '', 'Meta ≥95% do planejado'));
  grid.appendChild(kpiCard('Controle de empréstimos', emprestimos.length ? fmtPct(emprestimosPct) : '—', tier(emprestimosPct ?? 0, 95, 90),
    `${completos} de ${emprestimos.length} com registro completo`, 'Meta ≥95% · alerta <90%'));
  grid.appendChild(kpiCard('Devoluções no prazo', devolvidas ? fmtPct(devolucaoPct) : '—', tier(devolucaoPct ?? 0, 90, 80),
    `${devolvidasNoPrazo} de ${devolvidas} devolvidas no prazo`, 'Meta ≥90% · alerta <80%'));
  grid.appendChild(kpiCard('Conformidade do armazenamento', checklist.length ? fmtPct(armazenamentoPct) : '—',
    armazenamentoCriticoFalho ? 'danger' : tier(armazenamentoPct ?? 0, 95, 90),
    checklist.length ? `Última vistoria: ${fmtDate(dataVistoria)}${armazenamentoCriticoFalho ? ' · requisito crítico reprovado!' : ''}` : '',
    'Meta ≥95% · críticos devem ser 100%'));
  wrap.appendChild(grid);
  return wrap;
}
