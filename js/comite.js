// Página "Comitê" — resumo gerencial de tudo (indicadores + desvios), com
// botão de exportar PPT. Reusa os MESMOS cálculos e visual da aba
// Indicadores (chartCard/donutCard/cores/labels importados de lá) pra nunca
// mostrar um número diferente do resto do app — é só outro recorte, não uma
// fonte de dados paralela.
import { supa, selectAll } from './supa.js';
import { latestUpload } from './crosscheck.js';
import { el, fmtPct, fmtDateTime, fmtNum } from './ui.js';
import {
  donutCard, rankedBarCard, contarPorChaveNormalizada, chavesPorValorDesc,
  coresParaChavesAbertas, corDaCategoria, CATEGORY_LABEL,
  unificarGrafias, CAMPOS_TEXTO_INVENTARIO,
} from './indicators.js';
import { STATUS_LABEL, TIPO_LABEL } from './desvios.js';

const ESTOQUE_LIVRE_RE = /ESTOQUE/i;
const ASSISTENCIA_RE = /ASSIST/i;

let ultimosDados = null; // cache do último cálculo, reusado pelo botão Exportar PPT

export function initComite(session) {
  render();
  document.addEventListener('dados-atualizados', render);
}

function kpiCard(label, value, kindClass, meta) {
  return el('div', { class: 'card kpi-card' }, [
    el('span', { class: 'kpi-label' }, [el('span', { class: 'kpi-dot ' + (kindClass || 'neutro') }), label]),
    el('span', { class: 'kpi-value' + (kindClass ? ' ' + kindClass : '') }, [value]),
    meta ? el('span', { class: 'kpi-meta' }, [meta]) : null,
  ]);
}

function tier(value, metaMin, alertaMax) {
  if (value === null || Number.isNaN(value)) return '';
  if (value >= metaMin) return 'ok';
  if (value < alertaMax) return 'danger';
  return 'warn';
}

async function calcularDados() {
  const upInv = await latestUpload('inventario');
  const invItens = upInv
    ? await selectAll((from, to) => supa.from('inventario_itens').select('*').eq('upload_id', upInv.id).range(from, to))
    : [];
  const desvios = await selectAll((from, to) => supa.from('desvios').select('*').range(from, to));
  unificarGrafias(invItens, CAMPOS_TEXTO_INVENTARIO); // mesmas grafias unificadas da aba Indicadores

  const total = invItens.length;
  const serialsComDesvioAberto = new Set(
    desvios.filter(d => d.status !== 'regularizado' && d.serial).map(d => d.serial.toUpperCase())
  );
  const invSerials = new Set(invItens.filter(i => i.serial).map(i => i.serial.toUpperCase()));
  const divergentes = [...serialsComDesvioAberto].filter(s => invSerials.has(s)).length;
  const acuracidade = total ? ((total - divergentes) / total) * 100 : null;

  const rastreaveis = invItens.filter(i => i.patrimonio && i.filial && (i.responsavel_nome || i.responsavel_lan_id)).length;
  const rastreabilidade = total ? (rastreaveis / total) * 100 : null;

  const emEstoqueLivre = invItens.filter(i => ESTOQUE_LIVRE_RE.test(i.responsavel_nome || '')).length;
  const emAssistencia = invItens.filter(i =>
    !ESTOQUE_LIVRE_RE.test(i.responsavel_nome || '') && ASSISTENCIA_RE.test(i.responsavel_nome || '')).length;
  const comColaborador = invItens.filter(i => {
    const r = (i.responsavel_nome || '').trim();
    return r && !ESTOQUE_LIVRE_RE.test(r) && !ASSISTENCIA_RE.test(r);
  }).length;
  const estoqueLivrePct = total ? (emEstoqueLivre / total) * 100 : null;
  const assistenciaPct = total ? (emAssistencia / total) * 100 : null;
  const colaboradorPct = total ? (comColaborador / total) * 100 : null;

  // Perfil do parque — mesma normalização (maiúsculas) e mesma regra de cor
  // fixa por categoria que a aba Indicadores usa.
  function perfil(campo) {
    const mapa = contarPorChaveNormalizada(invItens, campo);
    const chaves = chavesPorValorDesc(mapa);
    const cores = coresParaChavesAbertas(chaves);
    return { chaves, valores: chaves.map(c => mapa[c]), cores: chaves.map(c => cores.get(c)) };
  }
  const perfilTipo = perfil('tipo');
  const perfilMarca = perfil('marca');
  const perfilFilial = perfil('filial');

  // Desvios
  const pendentes = desvios.filter(d => d.status !== 'regularizado');
  const regularizados = desvios.filter(d => d.status === 'regularizado');
  const porCategoria = {};
  pendentes.forEach(d => { porCategoria[d.categoria] = (porCategoria[d.categoria] || 0) + 1; });
  const catChaves = Object.keys(porCategoria);
  const porTipo = {};
  pendentes.forEach(d => { porTipo[d.tipo_desvio] = (porTipo[d.tipo_desvio] || 0) + 1; });
  const tipoChaves = chavesPorValorDesc(porTipo);
  const viaArquivo = regularizados.filter(d => d.regularizado_via === 'arquivo').length;
  const viaManual = regularizados.filter(d => d.regularizado_via === 'manual').length;

  return {
    dataUpload: upInv?.created_at || null,
    total, acuracidade, divergentes, rastreabilidade, rastreaveis,
    emEstoqueLivre, emAssistencia, comColaborador, estoqueLivrePct, assistenciaPct, colaboradorPct,
    perfilTipo, perfilMarca, perfilFilial,
    pendentesTotal: pendentes.length, regularizadosTotal: regularizados.length,
    porCategoria, catChaves, porTipo, tipoChaves, viaArquivo, viaManual,
  };
}

function resumoExecutivo(d) {
  if (!d.total) return 'Sem lote de inventário enviado ainda — envie a base em "Bases" pra calcular o resumo.';
  const partes = [
    `Inventário com ${fmtNum(d.total)} ativo(s) cadastrado(s), acuracidade de ${fmtPct(d.acuracidade)} e rastreabilidade de ${fmtPct(d.rastreabilidade)}.`,
    d.pendentesTotal
      ? `${d.pendentesTotal} desvio(s) pendente(s) de ajuste no momento.`
      : 'Nenhum desvio pendente de ajuste no momento.',
    d.regularizadosTotal ? `${d.regularizadosTotal} desvio(s) já regularizado(s) (${d.viaArquivo} automaticamente via arquivo, ${d.viaManual} manualmente).` : '',
  ];
  return partes.filter(Boolean).join(' ');
}

async function render() {
  const root = document.getElementById('comite-root');
  if (!root) return;
  root.innerHTML = '';
  root.appendChild(el('div', { class: 'empty-state' }, ['Calculando resumo gerencial…']));

  let d;
  try { d = await calcularDados(); }
  catch (e) {
    console.error(e);
    root.innerHTML = '';
    root.appendChild(el('p', {}, ['Erro ao calcular o resumo: ' + e.message]));
    return;
  }
  ultimosDados = d;
  root.innerHTML = '';

  root.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Resumo executivo']),
    el('span', { class: 'hint' }, [d.dataUpload ? `Base de ${fmtDateTime(d.dataUpload)}` : '']),
  ]));
  const resumoCard = el('div', { class: 'card' }, [
    el('p', { style: 'margin:0' }, [resumoExecutivo(d)]),
  ]);
  const btnExportar = el('button', {
    class: 'btn btn-accent', style: 'margin-top:12px',
    onclick: () => exportarPPT(d).catch(err => { console.error(err); alert('Erro ao gerar PPT: ' + err.message); }),
  }, ['Exportar PPT']);
  resumoCard.appendChild(btnExportar);
  root.appendChild(resumoCard);

  root.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['Indicadores do inventário'])]));
  const grid = el('div', { class: 'grid grid-3' });
  grid.appendChild(kpiCard('Acuracidade do estoque', d.total ? fmtPct(d.acuracidade) : '—', tier(d.acuracidade ?? 0, 95, 90),
    d.total ? `${fmtNum(d.total - d.divergentes)} sem divergência de ${fmtNum(d.total)}` : ''));
  grid.appendChild(kpiCard('Rastreabilidade', d.total ? fmtPct(d.rastreabilidade) : '—', tier(d.rastreabilidade ?? 0, 95, 90),
    d.total ? `${fmtNum(d.rastreaveis)} completos de ${fmtNum(d.total)}` : ''));
  grid.appendChild(kpiCard('Ativos cadastrados', d.total ? fmtNum(d.total) : '—', 'neutro', ''));
  root.appendChild(grid);

  const gridPosse = el('div', { class: 'grid grid-3', style: 'margin-top:12px' });
  gridPosse.appendChild(kpiCard('Em estoque livre', d.total ? fmtPct(d.estoqueLivrePct) : '—', 'ok', d.total ? `${fmtNum(d.emEstoqueLivre)} de ${fmtNum(d.total)}` : ''));
  gridPosse.appendChild(kpiCard('Em assistência técnica', d.total ? fmtPct(d.assistenciaPct) : '—', 'warn', d.total ? `${fmtNum(d.emAssistencia)} de ${fmtNum(d.total)}` : ''));
  gridPosse.appendChild(kpiCard('Com colaborador vinculado', d.total ? fmtPct(d.colaboradorPct) : '—', 'neutro', d.total ? `${fmtNum(d.comColaborador)} de ${fmtNum(d.total)}` : ''));
  root.appendChild(gridPosse);

  root.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['Perfil do parque'])]));
  // Mesmo visual da aba Indicadores: rosca pro tipo, barras horizontais
  // ranqueadas pra marca e filial.
  const gridPerfil = el('div', { class: 'grid grid-3' });
  const coluna = (titulo, card) => el('div', { class: 'perfil-col' }, [el('h3', { class: 'subsecao-titulo' }, [titulo]), card]);
  gridPerfil.appendChild(coluna('Por tipo', donutCard('chart-comite-tipo', d.perfilTipo.chaves, d.perfilTipo.valores, d.perfilTipo.cores, { unidade: 'ativo(s)', total: d.total, centro: 'Ativos' })));
  gridPerfil.appendChild(coluna('Por marca', rankedBarCard('chart-comite-marca', d.perfilMarca.chaves, d.perfilMarca.valores, { unidade: 'ativo(s)', total: d.total, maxRotulo: 20 })));
  gridPerfil.appendChild(coluna('Por filial', rankedBarCard('chart-comite-filial', d.perfilFilial.chaves, d.perfilFilial.valores, { unidade: 'ativo(s)', total: d.total, maxRotulo: 20 })));
  root.appendChild(gridPerfil);

  root.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Desvios']),
    el('span', { class: 'hint' }, [`${d.pendentesTotal} pendente(s) · ${d.regularizadosTotal} regularizado(s)`]),
  ]));
  const gridDesvios = el('div', { class: 'grid grid-2' });
  gridDesvios.appendChild(coluna('Por categoria', donutCard('chart-comite-desvios-cat', d.catChaves.map(c => CATEGORY_LABEL[c] || c), d.catChaves.map(c => d.porCategoria[c]), d.catChaves.map(corDaCategoria), { unidade: 'desvio(s)', total: d.pendentesTotal, centro: 'Pendentes' })));
  gridDesvios.appendChild(coluna('Por tipo de desvio', rankedBarCard('chart-comite-desvios-tipo', d.tipoChaves.map(t => TIPO_LABEL[t] || t), d.tipoChaves.map(t => d.porTipo[t]), { unidade: 'desvio(s)', total: d.pendentesTotal })));
  root.appendChild(gridDesvios);
}

// --- Exportar PPT -----------------------------------------------------
// Slides espelham o que está na tela (mesmos números e gráficos), em
// formato nativo do PowerPoint (gráficos editáveis, não imagem/print).
const COR = {
  navy: '150F90', navyDark: '0E0B66', cyan: '01C1D6', white: 'FFFFFF',
  ok: '1E8449', warn: 'B8860B', danger: 'C0392B', textMuted: '5B5B66',
};
const CAT_HEX = ['257de0', 'f47230', '00b894', 'f2a600', 'ee7fac', '008a17', '6a4ce2', 'ec4647'];

function corHexPara(i) { return CAT_HEX[i % CAT_HEX.length]; }

async function exportarPPT(d) {
  if (!window.PptxGenJS) { alert('Biblioteca de PPT ainda carregando, tenta de novo em alguns segundos.'); return; }
  const pres = new window.PptxGenJS();
  pres.layout = 'LAYOUT_WIDE';
  pres.author = 'Controle de Estoque Chubb';
  pres.title = 'Comitê — Controle de Estoque Chubb';

  const dataBase = d.dataUpload ? new Date(d.dataUpload).toLocaleDateString('pt-BR') : '—';

  // Slide 1 — capa
  {
    const s = pres.addSlide();
    s.background = { color: COR.navy };
    s.addText('CHUBB', { x: 0.6, y: 0.5, w: 4, h: 0.5, fontSize: 16, bold: true, color: COR.white, isTextBox: true, fontFace: 'Calibri' });
    s.addText('Comitê — Resumo Gerencial', { x: 0.6, y: 2.6, w: 11.5, h: 1.2, fontSize: 36, bold: true, color: COR.white, isTextBox: true, fontFace: 'Calibri' });
    s.addText('Controle de Estoque de Ativos de TI', { x: 0.6, y: 3.7, w: 11.5, h: 0.6, fontSize: 18, color: COR.cyan, isTextBox: true, fontFace: 'Calibri' });
    s.addText(`Base de referência: ${dataBase}`, { x: 0.6, y: 6.6, w: 8, h: 0.4, fontSize: 11, color: 'C9CCF2', isTextBox: true, fontFace: 'Calibri' });
  }

  // Slide 2 — resumo executivo + KPIs
  {
    const s = pres.addSlide();
    s.addText('Resumo executivo', { x: 0.5, y: 0.35, w: 12, h: 0.6, fontSize: 24, bold: true, color: COR.navy, isTextBox: true, fontFace: 'Calibri' });
    s.addText(resumoExecutivo(d), { x: 0.5, y: 1.0, w: 12.3, h: 0.9, fontSize: 13, color: '333333', isTextBox: true, fontFace: 'Calibri' });

    const kpis = [
      ['Acuracidade do estoque', fmtPct(d.acuracidade), `${fmtNum(d.total - d.divergentes)} sem divergência de ${fmtNum(d.total)}`],
      ['Rastreabilidade', fmtPct(d.rastreabilidade), `${fmtNum(d.rastreaveis)} completos de ${fmtNum(d.total)}`],
      ['Ativos cadastrados', String(d.total), ''],
    ];
    const wCard = 3.95, gap = 0.2, xStart = 0.5, yKpi = 2.1;
    kpis.forEach((k, i) => {
      s.addShape('roundRect', { x: xStart + i * (wCard + gap), y: yKpi, w: wCard, h: 1.5, rectRadius: 0.08, fill: { color: 'F4F6FA' }, line: { color: 'E1E1E6', width: 1 } });
      s.addText(k[0], { x: xStart + i * (wCard + gap) + 0.15, y: yKpi + 0.12, w: wCard - 0.3, h: 0.35, fontSize: 11, color: COR.textMuted, isTextBox: true, fontFace: 'Calibri' });
      s.addText(k[1], { x: xStart + i * (wCard + gap) + 0.15, y: yKpi + 0.45, w: wCard - 0.3, h: 0.65, fontSize: 30, bold: true, color: COR.navy, isTextBox: true, fontFace: 'Calibri' });
      if (k[2]) s.addText(k[2], { x: xStart + i * (wCard + gap) + 0.15, y: yKpi + 1.1, w: wCard - 0.3, h: 0.3, fontSize: 10, color: COR.textMuted, isTextBox: true, fontFace: 'Calibri' });
    });

    const posse = [
      ['Em estoque livre', fmtPct(d.estoqueLivrePct), `${fmtNum(d.emEstoqueLivre)} de ${fmtNum(d.total)}`, COR.ok],
      ['Em assistência técnica', fmtPct(d.assistenciaPct), `${fmtNum(d.emAssistencia)} de ${fmtNum(d.total)}`, COR.warn],
      ['Com colaborador vinculado', fmtPct(d.colaboradorPct), `${fmtNum(d.comColaborador)} de ${fmtNum(d.total)}`, COR.navy],
    ];
    const yPosse = 4.3;
    s.addText('Situação da posse', { x: 0.5, y: yPosse - 0.45, w: 8, h: 0.4, fontSize: 15, bold: true, color: COR.navy, isTextBox: true, fontFace: 'Calibri' });
    posse.forEach((p, i) => {
      s.addShape('roundRect', { x: xStart + i * (wCard + gap), y: yPosse, w: wCard, h: 1.5, rectRadius: 0.08, fill: { color: 'FFFFFF' }, line: { color: 'E1E1E6', width: 1 } });
      s.addShape('rect', { x: xStart + i * (wCard + gap), y: yPosse, w: 0.07, h: 1.5, fill: { color: p[3] }, line: { type: 'none' } });
      s.addText(p[0], { x: xStart + i * (wCard + gap) + 0.25, y: yPosse + 0.12, w: wCard - 0.4, h: 0.35, fontSize: 11, color: COR.textMuted, isTextBox: true, fontFace: 'Calibri' });
      s.addText(p[1], { x: xStart + i * (wCard + gap) + 0.25, y: yPosse + 0.45, w: wCard - 0.4, h: 0.65, fontSize: 26, bold: true, color: COR.navy, isTextBox: true, fontFace: 'Calibri' });
      s.addText(p[2], { x: xStart + i * (wCard + gap) + 0.25, y: yPosse + 1.1, w: wCard - 0.4, h: 0.3, fontSize: 10, color: COR.textMuted, isTextBox: true, fontFace: 'Calibri' });
    });
  }

  // Slide 3 — Perfil do parque (gráficos nativos)
  {
    const s = pres.addSlide();
    s.addText('Perfil do parque', { x: 0.5, y: 0.35, w: 12, h: 0.6, fontSize: 24, bold: true, color: COR.navy, isTextBox: true, fontFace: 'Calibri' });
    s.addText('Por tipo, marca e filial — base de inventário mais recente', { x: 0.5, y: 0.9, w: 12, h: 0.35, fontSize: 12, color: COR.textMuted, isTextBox: true, fontFace: 'Calibri' });

    const pieData = [{
      name: 'Tipo',
      labels: d.perfilTipo.chaves,
      values: d.perfilTipo.valores,
    }];
    s.addChart(pres.ChartType.pie, pieData, {
      x: 0.5, y: 1.5, w: 4.0, h: 4.6,
      showTitle: true, title: 'Por tipo', titleFontSize: 13, titleColor: COR.navy,
      showLegend: true, legendPos: 'b', legendFontSize: 9,
      showValue: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 9,
      chartColors: d.perfilTipo.chaves.map((_, i) => corHexPara(i)),
    });

    const barMarca = [{ name: 'Marca', labels: d.perfilMarca.chaves, values: d.perfilMarca.valores }];
    s.addChart(pres.ChartType.bar, barMarca, {
      x: 4.75, y: 1.5, w: 4.0, h: 4.6,
      showTitle: true, title: 'Por marca', titleFontSize: 13, titleColor: COR.navy,
      showLegend: false, barDir: 'col',
      catAxisLabelColor: COR.textMuted, valAxisLabelColor: COR.textMuted,
      catAxisLabelFontSize: 9, valAxisLabelFontSize: 9,
      chartColors: [COR.navy],
      valGridLine: { color: 'E7E7E7' }, catGridLine: { style: 'none' },
    });

    const barFilial = [{ name: 'Filial', labels: d.perfilFilial.chaves, values: d.perfilFilial.valores }];
    s.addChart(pres.ChartType.bar, barFilial, {
      x: 9.0, y: 1.5, w: 4.0, h: 4.6,
      showTitle: true, title: 'Por filial', titleFontSize: 13, titleColor: COR.navy,
      showLegend: false, barDir: 'col',
      catAxisLabelColor: COR.textMuted, valAxisLabelColor: COR.textMuted,
      catAxisLabelFontSize: 9, valAxisLabelFontSize: 9,
      chartColors: [COR.cyan],
      valGridLine: { color: 'E7E7E7' }, catGridLine: { style: 'none' },
    });
  }

  // Slide 4 — Desvios
  {
    const s = pres.addSlide();
    s.addText('Desvios', { x: 0.5, y: 0.35, w: 12, h: 0.6, fontSize: 24, bold: true, color: COR.navy, isTextBox: true, fontFace: 'Calibri' });
    s.addText(`${d.pendentesTotal} pendente(s) de ajuste · ${d.regularizadosTotal} regularizado(s) (${d.viaArquivo} via arquivo, ${d.viaManual} manual)`,
      { x: 0.5, y: 0.9, w: 12.3, h: 0.35, fontSize: 12, color: COR.textMuted, isTextBox: true, fontFace: 'Calibri' });

    if (d.pendentesTotal) {
      const catLabels = d.catChaves.map(c => CATEGORY_LABEL[c] || c);
      s.addChart(pres.ChartType.pie, [{ name: 'Categoria', labels: catLabels, values: d.catChaves.map(c => d.porCategoria[c]) }], {
        x: 0.6, y: 1.5, w: 5.6, h: 4.6,
        showTitle: true, title: 'Pendentes por categoria', titleFontSize: 13, titleColor: COR.navy,
        showLegend: true, legendPos: 'b', legendFontSize: 9,
        showValue: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 9,
        chartColors: d.catChaves.map((_, i) => corHexPara(i)),
      });
      const tipoLabels = d.tipoChaves.map(t => TIPO_LABEL[t] || t);
      s.addChart(pres.ChartType.bar, [{ name: 'Tipo', labels: tipoLabels, values: d.tipoChaves.map(t => d.porTipo[t]) }], {
        x: 6.6, y: 1.5, w: 6.3, h: 4.6,
        showTitle: true, title: 'Pendentes por tipo', titleFontSize: 13, titleColor: COR.navy,
        showLegend: false, barDir: 'bar',
        catAxisLabelColor: COR.textMuted, valAxisLabelColor: COR.textMuted,
        catAxisLabelFontSize: 10, valAxisLabelFontSize: 10,
        chartColors: [COR.danger],
        valGridLine: { color: 'E7E7E7' }, catGridLine: { style: 'none' },
      });
    } else {
      s.addText('Nenhum desvio pendente de ajuste no momento.', { x: 0.6, y: 2.8, w: 11, h: 0.6, fontSize: 16, color: COR.ok, bold: true, isTextBox: true, fontFace: 'Calibri' });
    }
  }

  const nomeArquivo = `Comite-Estoque-Chubb-${new Date().toISOString().slice(0, 10)}.pptx`;
  await pres.writeFile({ fileName: nomeArquivo });
}
