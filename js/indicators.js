import { supa, selectAll } from './supa.js';
import { latestUpload } from './crosscheck.js';
import { el, fmtPct, fmtDate, diasUteis, fmtNum } from './ui.js';

// Padrões de todos os gráficos: mesma fonte do app, números no formato
// brasileiro nos eixos (2.000, não 2,000) e tooltip no mesmo estilo do balão
// de "como foi calculado".
if (window.Chart) {
  const FONTE = getComputedStyle(document.documentElement).getPropertyValue('--font').trim()
    || "'IBM Plex Sans Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif";
  Chart.defaults.font.family = FONTE;
  Chart.defaults.font.size = 12;
  Chart.defaults.color = '#5D6070';
  Chart.defaults.locale = 'pt-BR';
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: '#1a1a22', titleColor: '#fff', bodyColor: '#E6E7EE',
    titleFont: { family: FONTE, weight: '600', size: 12 }, bodyFont: { family: FONTE, size: 12 },
    padding: 10, cornerRadius: 8, boxPadding: 4, displayColors: false, caretSize: 6,
  });
}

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
export const CATEGORY_LABEL = {
  usuario: 'Usuário', status: 'Status', patrimonio: 'Patrimônio',
  localizacao: 'Localização', movimentacao: 'Movimentação',
  emprestimo_devolucao: 'Empréstimo/devolução', regularizacao: 'Regularização',
};
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export function corDaCategoria(cat) {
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

    // Mesma categoria digitada de jeitos diferentes ("MANUTENÇÃO" x
    // "MANUTENÇAO", "Disponível" x "DISPONÍVEL") vira uma só — vale pra
    // filtros, gráficos e contagens daqui pra baixo.
    unificarGrafias(invItens, CAMPOS_TEXTO_INVENTARIO);
    unificarGrafias(garantiaItens, ['motivo']);
    unificarGrafias(furtoItens, ['motivo']);
    unificarGrafias(cabosItens, ['setor']);

    root.innerHTML = '';

    const invBlockContainer = el('div');
    root.appendChild(buildFiltrosInventario(invItens, (itensFiltrados) => {
      invBlockContainer.innerHTML = '';
      invBlockContainer.appendChild(buildInventarioBlock(itensFiltrados, desvios));
    }));
    invBlockContainer.appendChild(buildInventarioBlock(invItens, desvios));
    root.appendChild(invBlockContainer);
    root.appendChild(buildDesviosPorCategoriaBlock(desvios));
    root.appendChild(buildTendenciaDesviosBlock(desvios));
    // KPIs de "Desvios e regularização" (Regularização/Pendências
    // vencidas/Tempo médio/Reincidência), Movimentações/empréstimos/
    // armazenamento, e Qualidade das justificativas e governança seguem
    // fora da tela por pedido — por hora. Funções continuam existindo, só
    // não são chamadas; é só descomentar essas 3 linhas pra voltar (e
    // renumerar os h2 de novo).
    // root.appendChild(buildDesviosBlock(desvios));
    // root.appendChild(buildGovernancaBlock(desvios));
    // root.appendChild(buildManuaisBlock(emprestimos, checklist, cronograma));
    root.appendChild(buildComplementaresBlock(garantiaItens, furtoItens, cabosItens));
  } catch (e) {
    console.error(e);
    root.innerHTML = '';
    root.appendChild(el('p', {}, ['Erro ao calcular indicadores: ' + e.message]));
  }
}

const ESTOQUE_LIVRE_RE = /ESTOQUE/i;
const ASSISTENCIA_RE = /ASSIST/i;

// Filtro global de "1. Controle do inventário" (Tipo/Marca/Modelo/Filial +
// "Status", que na planilha é a coluna Observações — não a coluna Status
// real do inventário, pedido assim mesmo). Não afeta Desvios por categoria
// nem Garantia/Furto/Cabos (bases diferentes, sem join com inventário).
const FILTRO_CAMPOS = [
  { campo: 'tipo', label: 'Tipo' },
  { campo: 'marca', label: 'Marca' },
  { campo: 'modelo', label: 'Modelo' },
  { campo: 'filial', label: 'Filial' },
  { campo: 'observacoes', label: 'Status' },
];

function valorFiltroNormalizado(it, campo) {
  const bruto = (it[campo] || '').toString().trim();
  return bruto ? bruto.toUpperCase() : 'NÃO INFORMADO';
}

function buildFiltrosInventario(invItensCompleto, onChange) {
  const filtro = {}; // campo -> valor normalizado selecionado (ausente = todos)

  const wrap = el('div', { class: 'card', style: 'margin-bottom:16px' });
  wrap.appendChild(el('div', { class: 'section-title', style: 'margin-top:0' }, [
    el('h3', {}, ['Filtros']),
    el('span', { class: 'hint' }, ['Filtra os indicadores de inventário abaixo — não afeta Desvios por categoria nem Garantia/Furto/Cabos']),
  ]));
  const linha = el('div', { class: 'grid-filtros' });

  FILTRO_CAMPOS.forEach(({ campo, label }) => {
    const valoresUnicos = [...new Set(invItensCompleto.map(it => valorFiltroNormalizado(it, campo)))]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const select = el('select', {
      onchange: (e) => { filtro[campo] = e.target.value || undefined; aplicar(); },
    }, [
      el('option', { value: '' }, [`${label} (todos)`]),
      ...valoresUnicos.map(v => el('option', { value: v }, [v])),
    ]);
    linha.appendChild(el('label', { class: 'filtro-item' }, [label, select]));
  });

  linha.appendChild(el('button', {
    class: 'btn btn-sm',
    onclick: () => {
      Object.keys(filtro).forEach(k => delete filtro[k]);
      linha.querySelectorAll('select').forEach(s => { s.value = ''; });
      aplicar();
    },
  }, ['Limpar filtros']));
  wrap.appendChild(linha);

  function aplicar() {
    const ativos = Object.entries(filtro).filter(([, v]) => v);
    const itensFiltrados = ativos.length
      ? invItensCompleto.filter(it => ativos.every(([campo, valor]) => valorFiltroNormalizado(it, campo) === valor))
      : invItensCompleto;
    onChange(itensFiltrados);
  }

  return wrap;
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
    total ? `${fmtNum(total - divergentes)} sem divergência de ${fmtNum(total)}` : 'sem lote de inventário',
    'Meta ≥95% · alerta <90%',
    'Compara o Inventário (aba Base Ativos Notebooks) com as bases de Novos Usuários e Desligamento.\nDesvio: quando o status ou patrimônio de um ativo está divergente entre essas bases (ex.: ativo de colaborador desligado que continua aparecendo no inventário).\nSem desvio: quando o ativo está cadastrado corretamente nessas bases.\nPercentual = itens SEM divergência dividido pelo total de itens do inventário.'));
  grid.appendChild(kpiCard('Rastreabilidade',
    total ? fmtPct(rastreabilidade) : '—', tier(rastreabilidade ?? 0, 95, 90),
    total ? `${fmtNum(rastreaveis)} com patrimônio+local+responsável de ${fmtNum(total)}` : '',
    'Meta ≥95% · alerta <90%',
    'Base: Inventário (aba Base Ativos Notebooks).\nConta os itens que têm Patrimônio, Filial e Responsável (nome ou LAN ID) preenchidos ao mesmo tempo.\nPercentual = itens completos dividido pelo total de itens do inventário.'));
  grid.appendChild(kpiCard('Ativos cadastrados', total ? fmtNum(total) : '—', 'neutro', '', '',
    'Base: Inventário (aba Base Ativos Notebooks).\nTotal de linhas do último arquivo de inventário enviado.'));
  wrap.appendChild(grid);

  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Situação da posse']),
    el('span', { class: 'hint' }, ['Baseado no responsável atual do ativo']),
  ]));
  const gridPosse = el('div', { class: 'grid grid-3' });
  gridPosse.appendChild(kpiCard('Em estoque livre', total ? fmtPct(estoqueLivrePct) : '—', 'ok',
    total ? `${fmtNum(emEstoqueLivre)} de ${fmtNum(total)}` : '', 'Responsável contém "estoque"',
    'Base: Inventário (aba Base Ativos Notebooks), campo Responsável Atual.\nConta os itens cujo responsável contém a palavra "estoque" (ex.: "TI / Estoque").\nPercentual = esses itens dividido pelo total do inventário.'));
  gridPosse.appendChild(kpiCard('Em assistência técnica', total ? fmtPct(assistenciaPct) : '—', 'warn',
    total ? `${fmtNum(emAssistencia)} de ${fmtNum(total)}` : '', 'Responsável contém "assistência"',
    'Base: Inventário (aba Base Ativos Notebooks), campo Responsável Atual.\nConta os itens cujo responsável contém "assistência", desde que não contenha "estoque".\nPercentual = esses itens dividido pelo total do inventário.'));
  gridPosse.appendChild(kpiCard('Com colaborador vinculado', total ? fmtPct(colaboradorPct) : '—', 'neutro',
    total ? `${fmtNum(comColaborador)} de ${fmtNum(total)}${semResponsavel ? ` · ${fmtNum(semResponsavel)} sem responsável informado` : ''}` : '', '',
    'Base: Inventário (aba Base Ativos Notebooks), campo Responsável Atual.\nConta os itens com responsável preenchido que não entraram nos 2 grupos acima (estoque ou assistência) — ou seja, nome de colaborador.\nPercentual = esses itens dividido pelo total do inventário.'));
  wrap.appendChild(gridPosse);

  // --- Perfil do parque: tipo, marca, filial — com cross-filter (clicar
  // numa fatia/barra filtra os outros 2 gráficos) ---
  wrap.appendChild(buildPerfilDoParque(invItens));

  // --- Observações e Fornecedor (coluna Alerta_Auditoria tirada por pedido
  // de 30/12/2026 — base inteira vinha sem preencher esse campo, então a
  // rosca só mostrava "Sem alerta 100%", sem nenhuma utilidade) ---
  wrap.appendChild(buildObservacoesFornecedorBlock(invItens, total));
  return wrap;
}

function buildObservacoesFornecedorBlock(invItens, total) {
  // --- Observações ---
  const porObs = contarPorChave(invItens, 'observacoes');
  const chavesObs = chavesPorValorDesc(porObs);

  // --- Fornecedor (coluna Fornecedor do Inventário) — rosca ficava
  // ilegível com 20+ fornecedores (fatia de 1 ativo = confete). Barra
  // horizontal ranqueada (maior primeiro), cor única — nome completo já
  // identifica a categoria, não precisa de cor por fornecedor. Trocado por
  // pedido de 30/12/2026. ---
  const porFornecedor = contarPorChaveNormalizada(invItens, 'fornecedor');
  const chavesFornecedor = chavesPorValorDesc(porFornecedor);

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h3', {}, ['Observações']),
    el('span', { class: 'hint' }, ['Coluna Observações do Inventário']),
  ]));
  wrap.appendChild(rankedBarCard('chart-inv-observacoes', chavesObs, chavesObs.map(c => porObs[c]),
    { unidade: 'item(ns)', total,
      tooltip: 'Base: Inventário (aba Base Ativos Notebooks), campo Observações.\nConta quantos itens têm cada texto nesse campo. Grafias que só mudam acento ou maiúscula (ex.: MANUTENÇÃO e MANUTENÇAO) contam juntas, com a grafia mais usada; vazio vira "Não informado".' }));
  // Cada gráfico com seu título; empilhados porque a lista de fornecedores
  // cresce em altura conforme a quantidade de fornecedores distintos.
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h3', {}, ['Ativos por fornecedor']),
    el('span', { class: 'hint' }, ['Coluna Fornecedor do Inventário']),
  ]));
  wrap.appendChild(rankedBarCard('chart-inv-fornecedor', chavesFornecedor, chavesFornecedor.map(c => porFornecedor[c]),
    { unidade: 'ativo(s)', total,
      tooltip: 'Base: Inventário (aba Base Ativos Notebooks), campo Fornecedor.\nConta quantos ativos tem cada fornecedor, maiúsculas e minúsculas tratadas como iguais; vazio vira "Não informado".\nOrdenado do maior pro menor; passe o mouse numa barra pra ver o nome completo e o percentual do total.' }));
  return wrap;
}

// Cross-filter entre os 3 gráficos de perfil (tipo/marca/filial): clicar
// numa fatia/barra filtra os OUTROS 2 pelo valor clicado; clicar de novo na
// mesma categoria limpa esse filtro. Um clique só mexe nos outros 2 — o
// próprio gráfico clicado sempre mostra todas as suas categorias (só
// destacando a selecionada), senão ele "desapareceria" sozinho ao filtrar.
function buildPerfilDoParque(invItens) {
  const CAMPOS = ['tipo', 'marca', 'filial'];
  const filtro = { tipo: null, marca: null, filial: null };

  const valor = (it, campo) => {
    const bruto = (it[campo] || '').toString().trim();
    return bruto ? bruto.toUpperCase() : 'NÃO INFORMADO';
  };

  // Cores fixas por categoria, calculadas UMA VEZ a partir do conjunto
  // completo (sem filtro) — assim a cor de uma marca/filial/tipo nunca muda
  // quando o filtro troca quais categorias aparecem (regra: cor segue a
  // identidade, nunca o filtro ou o rank).
  const coresPorCampo = {};
  CAMPOS.forEach(campo => {
    const chavesGlobais = new Set(invItens.map(it => valor(it, campo)));
    coresPorCampo[campo] = coresParaChavesAbertas([...chavesGlobais]);
  });

  // Itens filtrados por todos os eixos ATIVOS exceto `exceto` (o eixo que
  // está sendo desenhado sempre mostra todas as suas categorias).
  function itensFiltrados(exceto) {
    return invItens.filter(it => CAMPOS.every(c => (c === exceto || !filtro[c]) || valor(it, c) === filtro[c]));
  }

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Perfil do parque']),
    el('span', { class: 'hint' }, ['Por tipo, marca e filial — clique numa fatia/barra pra filtrar os outros 2']),
  ]));
  const chipArea = el('div', {});
  wrap.appendChild(chipArea);
  const gridPerfil = el('div', { class: 'grid grid-3' });
  const colTipo = el('div', { class: 'perfil-col' }, [el('h3', { class: 'subsecao-titulo' }, ['Por tipo'])]);
  const colMarca = el('div', { class: 'perfil-col' }, [el('h3', { class: 'subsecao-titulo' }, ['Por marca'])]);
  const colFilial = el('div', { class: 'perfil-col' }, [el('h3', { class: 'subsecao-titulo' }, ['Por filial'])]);
  gridPerfil.appendChild(colTipo);
  gridPerfil.appendChild(colMarca);
  gridPerfil.appendChild(colFilial);
  wrap.appendChild(gridPerfil);

  function clicar(campo, chave) {
    filtro[campo] = (filtro[campo] === chave) ? null : chave;
    desenharTudo();
  }

  function desenharChip() {
    chipArea.innerHTML = '';
    const ativos = CAMPOS.filter(c => filtro[c]);
    if (!ativos.length) return;
    const chip = el('div', { class: 'perfil-filtro-chip' }, [
      el('span', {}, ['Filtrando por ' + ativos.map(c => `${c}: ${filtro[c]}`).join(' · ')]),
      el('button', { class: 'btn btn-sm', onclick: () => { CAMPOS.forEach(c => filtro[c] = null); desenharTudo(); } }, ['Limpar filtro']),
    ]);
    chipArea.appendChild(chip);
  }

  function desenharEixo(campo, coluna, tipoGrafico, canvasId, unidade, centro, tooltipBase) {
    const itens = itensFiltrados(campo);
    const mapa = {};
    itens.forEach(it => { const v = valor(it, campo); mapa[v] = (mapa[v] || 0) + 1; });
    const chaves = chavesPorValorDesc(mapa);
    // Rosca (tipo): cor por categoria. Barras (marca/filial): uma cor só —
    // o nome já está escrito do lado; a não selecionada fica apagada.
    const corUnica = cssVar('--navy');
    const cores = chaves.map(c => {
      const base = tipoGrafico === 'donut' ? coresPorCampo[campo].get(c) : corUnica;
      return (filtro[campo] && filtro[campo] !== c) ? comAlpha(base, 0.25) : base;
    });
    const totalEixo = itens.length;
    const onClick = (i) => clicar(campo, chaves[i]);

    while (coluna.children.length > 1) coluna.removeChild(coluna.lastChild);
    if (tipoGrafico === 'donut') {
      coluna.appendChild(donutCard(canvasId, chaves, chaves.map(c => mapa[c]), cores, { unidade, total: totalEixo, centro, tooltip: tooltipBase, onClick }));
    } else {
      coluna.appendChild(rankedBarCard(canvasId, chaves, chaves.map(c => mapa[c]), { cor: cores, unidade, total: totalEixo, tooltip: tooltipBase, onClick, maxRotulo: 20 }));
    }
  }

  function desenharTudo() {
    desenharChip();
    desenharEixo('tipo', colTipo, 'donut', 'chart-perfil-tipo', 'ativo(s)', 'Ativos',
      'Base: Inventário (aba Base Ativos Notebooks), campo Tipo.\nConta quantos itens existem de cada tipo (textos padronizados em maiúsculas antes de agrupar). Clique numa fatia pra filtrar Marca e Filial por esse tipo.');
    desenharEixo('marca', colMarca, 'bar', 'chart-perfil-marca', 'ativo(s)', null,
      'Base: Inventário (aba Base Ativos Notebooks), campo Marca.\nConta quantos itens existem de cada marca (textos padronizados em maiúsculas antes de agrupar). Clique numa barra pra filtrar Tipo e Filial por essa marca.');
    desenharEixo('filial', colFilial, 'bar', 'chart-perfil-filial', 'ativo(s)', null,
      'Base: Inventário (aba Base Ativos Notebooks), campo Matriz/Filial.\nConta quantos itens existem em cada filial (textos padronizados em maiúsculas antes de agrupar, pra não separar "Rio de Janeiro" de "RIO DE JANEIRO"). Clique numa barra pra filtrar Tipo e Marca por essa filial.');
  }

  desenharTudo();
  return wrap;
}

// Só o gráfico de "Desvios por categoria" (os KPIs de regularização ficam
// em buildDesviosBlock, hoje fora da tela — esse aqui fica sozinho na tela
// porque o foco pedido é mostrar o que ainda está pendente de ajuste).
function buildDesviosPorCategoriaBlock(desvios) {
  const abertos = desvios.filter(d => d.status !== 'regularizado');
  const porCategoria = {};
  abertos.forEach(d => { porCategoria[d.categoria] = (porCategoria[d.categoria] || 0) + 1; });
  const totalPendentes = abertos.length;

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['2. Desvios por categoria']),
    el('span', { class: 'hint' }, [totalPendentes ? `${totalPendentes} pendente(s) de ajuste` : 'Nenhum pendente']),
  ]));
  const cats = Object.keys(porCategoria);
  wrap.appendChild(donutCard('chart-categorias', cats.map(c => CATEGORY_LABEL[c] || c), cats.map(c => porCategoria[c]), cats.map(corDaCategoria), { unidade: 'desvio(s)', total: totalPendentes, centro: 'Pendentes',
    tooltip: 'Compara o Inventário com as bases de Novos Usuários e Desligamento.\nDesvio: ativo com status, patrimônio ou posse divergente entre essas bases, ainda não corrigido.\nMostra só os desvios PENDENTES por categoria — os já corrigidos (regularizados) ficam de fora.' }));
  return wrap;
}

// --- Linha do tempo: saldo de desvios em aberto, dia/semana/mês ---
// Usa created_at (abertura) e data_regularizacao (fechamento), que já
// existem na tabela desde sempre — nenhuma base nova precisa ser salva:
// upload nunca apaga linha antiga (confirmado: zero DELETE no código),
// então o histórico bruto de cada envio já está no banco. Só faltava essa
// visão agregada no tempo, que é o que essa função monta.
const GRANULARIDADE_LABEL = { dia: 'Diário', semana: 'Semanal', mes: 'Mensal' };

function fmtDiaCurto(iso) {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}
function fmtMesCurto(iso) {
  const [ano, mes] = iso.split('-');
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return `${nomes[Number(mes) - 1]}/${ano.slice(2)}`;
}

function calcularSerieSaldoAberto(desvios, granularidade) {
  const eventos = [];
  desvios.forEach(d => {
    if (d.created_at) eventos.push({ data: String(d.created_at).slice(0, 10), delta: 1 });
    if (d.data_regularizacao) eventos.push({ data: String(d.data_regularizacao).slice(0, 10), delta: -1 });
  });
  if (!eventos.length) return { labels: [], valores: [] };
  eventos.sort((a, b) => a.data.localeCompare(b.data));

  // Saldo acumulado por dia — dias sem evento repetem o último saldo
  // conhecido (saldo só muda quando um desvio abre ou é regularizado).
  const saldoNoDia = new Map();
  let saldoCorrido = 0;
  eventos.forEach(e => { saldoCorrido += e.delta; saldoNoDia.set(e.data, saldoCorrido); });

  const primeiroDia = new Date(eventos[0].data + 'T00:00:00');
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const serieDiaria = [];
  let saldoAtual = 0;
  for (let d = new Date(primeiroDia); d <= hoje; d.setDate(d.getDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    if (saldoNoDia.has(iso)) saldoAtual = saldoNoDia.get(iso);
    serieDiaria.push({ data: iso, saldo: saldoAtual });
  }

  if (granularidade === 'dia') {
    return { labels: serieDiaria.map(x => fmtDiaCurto(x.data)), valores: serieDiaria.map(x => x.saldo) };
  }

  // Semana/mês: saldo no ÚLTIMO dia de cada período (semana fecha domingo;
  // mês fecha no último dia) — período ainda em curso usa o saldo de hoje.
  const chaveDoPeriodo = (iso) => {
    const dt = new Date(iso + 'T00:00:00');
    if (granularidade === 'semana') {
      const fimSemana = new Date(dt);
      fimSemana.setDate(dt.getDate() + (6 - dt.getDay()));
      return fimSemana.toISOString().slice(0, 10);
    }
    const fimMes = new Date(dt.getFullYear(), dt.getMonth() + 1, 0);
    return fimMes.toISOString().slice(0, 10);
  };
  const saldoDoPeriodo = new Map();
  serieDiaria.forEach(x => saldoDoPeriodo.set(chaveDoPeriodo(x.data), x.saldo));
  const chaves = [...saldoDoPeriodo.keys()].sort();
  return {
    labels: chaves.map(k => granularidade === 'semana' ? fmtDiaCurto(k) : fmtMesCurto(k)),
    valores: chaves.map(k => saldoDoPeriodo.get(k)),
  };
}

function buildTendenciaDesviosBlock(desvios) {
  let granularidade = 'semana';
  const canvasId = 'chart-tendencia-desvios';

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Linha do tempo de desvios']),
    el('span', { class: 'hint' }, ['Saldo de desvios em aberto ao longo do tempo']),
  ]));

  const toggleWrap = el('div', { class: 'toggle-group' });
  const card = el('div', { class: 'card chart-card has-tip', 'data-tip':
    'Saldo em aberto = quantos desvios estavam pendentes (não regularizados) ao final de cada período.\nUsa a data de abertura (created_at) e a data de regularização de cada desvio — informação já salva desde o primeiro upload, upload nunca apaga linha antiga.\nPeríodo em curso (semana/mês atual) mostra o saldo de hoje.' },
    [el('div', { class: 'chart-wrap' }, [el('canvas', { id: canvasId })])]);

  function desenhar() {
    const { labels, valores } = calcularSerieSaldoAberto(desvios, granularidade);
    desenharGraficoLinha(canvasId, labels, valores, { unidade: 'desvio(s) em aberto' });
    [...toggleWrap.children].forEach(b => b.classList.toggle('btn-accent', b.dataset.g === granularidade));
  }

  ['dia', 'semana', 'mes'].forEach(g => {
    const btn = el('button', { class: 'btn btn-sm', 'data-g': g, onclick: () => { granularidade = g; desenhar(); } }, [GRANULARIDADE_LABEL[g]]);
    toggleWrap.appendChild(btn);
  });

  wrap.appendChild(toggleWrap);
  wrap.appendChild(card);
  queueMicrotask(desenhar);
  return wrap;
}

function desenharGraficoLinha(canvasId, labels, valores, { unidade = '' } = {}) {
  let ctx = document.getElementById(canvasId);
  if (!ctx) return;
  if (chartRefs.has(canvasId)) chartRefs.get(canvasId).destroy();

  if (!labels.length) {
    ctx.replaceWith(el('div', { class: 'empty-state', id: canvasId }, ['Sem dados ainda.']));
    return;
  }
  if (ctx.tagName !== 'CANVAS') { const novo = el('canvas', { id: canvasId }); ctx.replaceWith(novo); ctx = novo; }

  const gridColor = cssVar('--chart-grid');
  const axisColor = cssVar('--chart-axis');
  const inkMuted = cssVar('--chart-ink-2');
  const linha = cssVar('--cat-1');

  const chart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets: [{
      data: valores, borderColor: linha, backgroundColor: comAlpha(linha, 0.12),
      fill: true, tension: 0.25, pointRadius: 3, pointBackgroundColor: linha, borderWidth: 2,
    }] },
    options: {
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => `${fmtNum(c.raw)} ${unidade}` } },
      },
      scales: {
        y: { beginAtZero: true, ticks: { precision: 0, color: inkMuted }, grid: { color: gridColor, drawTicks: false }, border: { color: axisColor } },
        x: { ticks: { color: inkMuted }, grid: { display: false }, border: { color: axisColor } },
      },
    },
  });
  chartRefs.set(canvasId, chart);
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

  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['Desvios e regularização'])]));
  const grid = el('div', { class: 'grid grid-4' });
  grid.appendChild(kpiCard('Regularização', total ? fmtPct(regularizacaoPct) : '—', tier(regularizacaoPct ?? 0, 90, 80),
    `${fmtNum(regularizados)} de ${fmtNum(total)} identificados`, 'Meta ≥90% · alerta <80%',
    'Desvios: divergências encontradas comparando Inventário, Novos Usuários e Desligamento (ex.: ativo desligado que continua no inventário, ou status/patrimônio que não batem).\nPercentual de desvios já identificados que foram marcados como regularizados (corrigidos).'));
  grid.appendChild(kpiCard('Pendências vencidas', abertos.length ? fmtPct(pendentesVencidasPct) : '—', tierInverso(pendentesVencidasPct ?? 0, 5, 10),
    `${fmtNum(vencidas)} vencida(s) de ${fmtNum(abertos.length)} aberta(s)`, 'Meta ≤5% · alerta >10%',
    'Desvios: divergências entre Inventário, Novos Usuários e Desligamento ainda não corrigidas.\nDos desvios ainda em aberto, conta quantos já passaram do prazo combinado para resolver.\nPercentual = desvios vencidos dividido pelo total de desvios abertos.'));
  grid.appendChild(kpiCard('Tempo médio de regularização', tempoMedio !== null ? tempoMedio.toFixed(1) + ' dias úteis' : '—',
    tempoMedio !== null ? (tempoMedio <= 5 ? 'ok' : tempoMedio > 7 ? 'danger' : 'warn') : '',
    `${tempos.length} regularizado(s) com datas`, 'Meta ≤5 dias · alerta >7 dias',
    'Desvios: divergências entre Inventário, Novos Usuários e Desligamento.\nMédia de dias úteis entre a data em que o desvio foi identificado e a data em que foi corrigido (regularizado).\nConsidera só os desvios já regularizados que têm as duas datas preenchidas.'));
  grid.appendChild(kpiCard('Reincidência', total ? fmtPct(reincidenciaPct) : '—', tierInverso(reincidenciaPct ?? 0, 5, 10),
    `${fmtNum(reincidentes)} de ${fmtNum(total)}`, 'Meta ≤5% · alerta >10%',
    'Desvios: divergências entre Inventário, Novos Usuários e Desligamento.\nUm desvio é reincidente quando o mesmo serial e tipo de problema já tinha sido corrigido antes e voltou a acontecer.\nPercentual = reincidentes dividido pelo total de desvios.'));
  wrap.appendChild(grid);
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
    ctx.font = `600 12px ${Chart.defaults.font.family}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    meta.data.forEach((bar, i) => {
      const value = chart.data.datasets[0].data[i];
      if (value === 0 || value == null) return;
      ctx.fillText(fmtNum(value), bar.x, bar.y - 6);
    });
    ctx.restore();
  },
};

// Card com um gráfico de barras (categoria = identidade, cor fixa por item)
// + legenda própria abaixo. Reaproveitado por garantia, furto, cabos.
// onClick(index) opcional: card vira clicável (cursor de mão + destaque no
// hover) e cada fatia/barra avisa seu índice quando clicada — usado pro
// cross-filter do "Perfil do parque".
export function chartCard(canvasId, labels, values, colors, { unidade = '', total = null, tooltip = '', onClick = null } = {}) {
  const chartWrap = el('div', { class: 'chart-wrap' }, [el('canvas', { id: canvasId })]);
  const legend = el('div', { class: 'chart-legend', id: canvasId + '-legend' });
  const attrs = { class: 'card chart-card' + (tooltip ? ' has-tip' : '') };
  if (tooltip) attrs['data-tip'] = tooltip;
  const card = el('div', attrs, [chartWrap, legend]);
  queueMicrotask(() => desenharGraficoBarras(canvasId, labels, values, colors, { unidade, total, onClick }));
  return card;
}

// Card com gráfico de rosca (poucas categorias, valores bem distintos entre
// si — barra fica esparsa demais; rosca mostra a proporção do total de uma
// vez, com o total no centro). Mesma regra de cor fixa por categoria.
export function donutCard(canvasId, labels, values, colors, { unidade = '', total = null, centro = '', tooltip = '', onClick = null } = {}) {
  const chartWrap = el('div', { class: 'chart-wrap chart-wrap-donut' }, [el('canvas', { id: canvasId })]);
  const legend = el('div', { class: 'chart-legend', id: canvasId + '-legend' });
  const attrs = { class: 'card chart-card' + (tooltip ? ' has-tip' : '') };
  if (tooltip) attrs['data-tip'] = tooltip;
  const card = el('div', attrs, [chartWrap, legend]);
  queueMicrotask(() => desenharGraficoDonut(canvasId, labels, values, colors, { unidade, total, centro, onClick }));
  return card;
}

// Converte "#rrggbb" em "rgba(...)" com opacidade — usado pra apagar as
// fatias/barras não selecionadas quando um filtro de cross-filter tá ativo,
// sem trocar a cor (identidade) de nenhuma categoria.
function comAlpha(hex, alpha) {
  const h = (hex || '').replace('#', '');
  if (h.length !== 6) return hex;
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function desenharGraficoBarras(canvasId, labels, values, colors, { unidade, total, onClick = null }) {
  let ctx = document.getElementById(canvasId);
  const legendEl = document.getElementById(canvasId + '-legend');
  if (!ctx) return;
  if (chartRefs.has(canvasId)) chartRefs.get(canvasId).destroy();

  if (!labels.length) {
    ctx.replaceWith(el('div', { class: 'empty-state', id: canvasId }, ['Sem dados ainda.']));
    legendEl.innerHTML = '';
    return;
  }
  if (ctx.tagName !== 'CANVAS') { const novo = el('canvas', { id: canvasId }); ctx.replaceWith(novo); ctx = novo; }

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
        tooltip: { callbacks: { label: (c) => `${fmtNum(c.raw)} ${unidade}${total ? ` (${((c.raw / total) * 100).toFixed(0)}% do total)` : ''}` } },
      },
      scales: {
        y: { beginAtZero: true, ticks: { precision: 0, color: inkMuted }, grid: { color: gridColor, drawTicks: false }, border: { color: axisColor } },
        x: { ticks: { color: inkMuted }, grid: { display: false }, border: { color: axisColor } },
      },
      ...(onClick ? {
        onClick: (evt, elements) => { if (elements.length) onClick(elements[0].index); },
        onHover: (evt, elements) => { evt.native.target.style.cursor = elements.length ? 'pointer' : 'default'; },
      } : {}),
    },
  });
  chartRefs.set(canvasId, chart);

  legendEl.innerHTML = '';
  labels.forEach((label, i) => {
    const item = el('span', { class: 'chart-legend-item' + (onClick ? ' chart-legend-clicavel' : '') }, [
      el('span', { class: 'chart-legend-swatch', style: `background:${colors[i]}` }),
      `${label} (${fmtNum(values[i])})`,
    ]);
    if (onClick) item.addEventListener('click', () => onClick(i));
    legendEl.appendChild(item);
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
      ctx.font = `600 28px ${Chart.defaults.font.family}`;
      ctx.textBaseline = 'bottom';
      ctx.fillText(fmtNum(total ?? 0), cx, cy + 4);
      if (centro) {
        ctx.fillStyle = cssVar('--chart-ink-2');
        ctx.font = `500 12px ${Chart.defaults.font.family}`;
        ctx.textBaseline = 'top';
        ctx.fillText(centro, cx, cy + 6);
      }
      ctx.restore();
    },
  };
}

function desenharGraficoDonut(canvasId, labels, values, colors, { unidade, total, centro, onClick = null }) {
  let ctx = document.getElementById(canvasId);
  const legendEl = document.getElementById(canvasId + '-legend');
  if (!ctx) return;
  if (chartRefs.has(canvasId)) chartRefs.get(canvasId).destroy();

  if (!labels.length) {
    ctx.replaceWith(el('div', { class: 'empty-state', id: canvasId }, ['Sem dados ainda.']));
    legendEl.innerHTML = '';
    return;
  }
  if (ctx.tagName !== 'CANVAS') { const novo = el('canvas', { id: canvasId }); ctx.replaceWith(novo); ctx = novo; }

  const surface = cssVar('--white') || '#ffffff';

  const chart = new Chart(ctx, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: surface, borderWidth: 2, hoverOffset: 6 }] },
    plugins: [centerTextPlugin(total, centro)],
    options: {
      cutout: '68%',
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => `${c.label}: ${fmtNum(c.raw)} ${unidade}${total ? ` (${((c.raw / total) * 100).toFixed(0)}%)` : ''}` } },
      },
      ...(onClick ? {
        onClick: (evt, elements) => { if (elements.length) onClick(elements[0].index); },
        onHover: (evt, elements) => { evt.native.target.style.cursor = elements.length ? 'pointer' : 'default'; },
      } : {}),
    },
  });
  chartRefs.set(canvasId, chart);

  legendEl.innerHTML = '';
  labels.forEach((label, i) => {
    const item = el('span', { class: 'chart-legend-item' + (onClick ? ' chart-legend-clicavel' : '') }, [
      el('span', { class: 'chart-legend-swatch', style: `background:${colors[i]}` }),
      `${label} (${fmtNum(values[i])}${total ? ` · ${((values[i] / total) * 100).toFixed(0)}%` : ''})`,
    ]);
    if (onClick) item.addEventListener('click', () => onClick(i));
    legendEl.appendChild(item);
  });
}

// Card de barras HORIZONTAIS ranqueadas (maior primeiro) — pra listas com
// muita categoria (ex.: Fornecedor, >20 valores) onde rosca/barra vertical
// não cabe: nome completo não cabe no eixo X, e rosca com fatia de 1 vira
// "confete" ilegível. Cada item é uma linha só, altura do card cresce com a
// quantidade de itens (sem paginar nem agrupar cauda em "Outros" — list de
// auditoria, cada fornecedor com 1 ativo só ainda importa pra quem audita).
// Cor única (não por categoria): aqui a cor não precisa carregar identidade
// porque o nome já tá escrito por extenso do lado — resolve o "24ª cor
// ilegível" sem inventar tom novo.
// `cor`: uma cor pra todas as barras, ou uma lista (uma por barra — usado
// pelo Perfil do parque pra apagar as não selecionadas no cross-filter).
// `onClick(index)`: barra clicável (cross-filter).
export function rankedBarCard(canvasId, labels, values, { unidade = '', total = null, tooltip = '', cor = null, onClick = null, maxRotulo = 30 } = {}) {
  const chartWrap = el('div', { class: 'chart-wrap chart-wrap-ranked' }, [el('canvas', { id: canvasId })]);
  const attrs = { class: 'card chart-card' + (tooltip ? ' has-tip' : '') };
  if (tooltip) attrs['data-tip'] = tooltip;
  const card = el('div', attrs, [chartWrap]);
  queueMicrotask(() => desenharBarraRankeada(canvasId, chartWrap, labels, values, { unidade, total, cor, onClick, maxRotulo }));
  return card;
}

const ALTURA_LINHA_RANKEADA = 26; // px por item
const ALTURA_MIN_RANKEADA = 84;

function truncaRotulo(label, max = 30) {
  return label.length > max ? label.slice(0, max - 1).trimEnd() + '…' : label;
}

const valueLabelPluginHorizontal = {
  id: 'valueLabelH',
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    const meta = chart.getDatasetMeta(0);
    ctx.save();
    ctx.fillStyle = cssVar('--text');
    ctx.font = `600 12px ${Chart.defaults.font.family}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    meta.data.forEach((bar, i) => {
      const value = chart.data.datasets[0].data[i];
      if (value === 0 || value == null) return;
      ctx.fillText(fmtNum(value), bar.x + 6, bar.y);
    });
    ctx.restore();
  },
};

function desenharBarraRankeada(canvasId, chartWrap, labels, values, { unidade, total, cor, onClick = null, maxRotulo = 30 }) {
  let ctx = document.getElementById(canvasId);
  if (!ctx) return;
  if (chartRefs.has(canvasId)) chartRefs.get(canvasId).destroy();

  if (!labels.length) {
    ctx.replaceWith(el('div', { class: 'empty-state', id: canvasId }, ['Sem dados ainda.']));
    return;
  }
  if (ctx.tagName !== 'CANVAS') { const novo = el('canvas', { id: canvasId }); ctx.replaceWith(novo); ctx = novo; }

  const altura = Math.max(ALTURA_MIN_RANKEADA, labels.length * ALTURA_LINHA_RANKEADA + 30);
  chartWrap.style.height = altura + 'px';

  const axisColor = cssVar('--chart-axis');
  const inkMuted = cssVar('--text-muted');
  const corBarra = cor || cssVar('--navy');
  const rotulosCompletos = labels.map(l => String(l));
  const rotulosCurtos = rotulosCompletos.map(l => truncaRotulo(l, maxRotulo));

  const chart = new Chart(ctx, {
    type: 'bar',
    data: { labels: rotulosCurtos, datasets: [{ data: values, backgroundColor: corBarra, hoverBackgroundColor: corBarra, barThickness: 16, borderRadius: { topRight: 4, bottomRight: 4 }, borderSkipped: 'left' }] },
    plugins: [valueLabelPluginHorizontal],
    options: {
      indexAxis: 'y',
      maintainAspectRatio: false,
      layout: { padding: { right: 44 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => rotulosCompletos[items[0].dataIndex],
            label: (c) => `${fmtNum(c.raw)} ${unidade}${total ? ` (${((c.raw / total) * 100).toFixed(0)}% do total)` : ''}`,
          },
        },
      },
      // Cada barra já traz o número na ponta — eixo de contagem e grade
      // seriam só ruído aqui.
      scales: {
        x: { display: false, beginAtZero: true },
        y: { ticks: { color: inkMuted, autoSkip: false, font: { size: 12 } }, grid: { display: false }, border: { color: axisColor } },
      },
      ...(onClick ? {
        onClick: (evt, elements) => { if (elements.length) onClick(elements[0].index); },
        onHover: (evt, elements) => { evt.native.target.style.cursor = elements.length ? 'pointer' : 'default'; },
      } : {}),
    },
  });
  chartRefs.set(canvasId, chart);
}

// Cor estável pra categorias "abertas" (texto livre, tipo "motivo"): ordena
// alfabético pra ordem não pular a cada render, usa os mesmos 8 slots fixos
// e dobra o resto em "Outros" (cinza) em vez de gerar uma 9ª cor.
export function coresParaChavesAbertas(chaves) {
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
    `${fmtNum(comEvidencia.length)} de ${fmtNum(comJustificativa.length)} justificadas`, 'Meta ≥95% · alerta <90%',
    'Desvios: divergências entre Inventário, Novos Usuários e Desligamento.\nDos desvios que têm uma justificativa escrita, conta quantos também têm um link de evidência anexado.\nPercentual = com evidência dividido pelo total que tem justificativa.'));
  grid.appendChild(kpiCard('Aprovação das justificativas', avaliados.length ? fmtPct(aprovacaoPct) : '—', tier(aprovacaoPct ?? 0, 90, 80),
    `${fmtNum(aprovados.length)} de ${fmtNum(avaliados.length)} avaliadas`, 'Meta ≥90% · alerta <80%',
    'Desvios: divergências entre Inventário, Novos Usuários e Desligamento.\nDos desvios que a Chubb já avaliou, conta quantos foram aprovados.\nPercentual = aprovados dividido pelo total já avaliado.'));
  grid.appendChild(kpiCard('Movimentações no prazo', '—', '', '', 'Precisa de SLA por tipo de movimentação definido com a Chubb — ainda não configurado.',
    'Ainda sem dados: falta combinar com a Chubb um prazo (SLA) por tipo de movimentação para dar pra calcular este indicador.'));
  grid.appendChild(kpiCard('Conformidade das movimentações', '—', '', '', 'Idem — depende da definição de critérios/evidências obrigatórias por movimentação.',
    'Ainda sem dados: falta definir com a Chubb quais evidências são obrigatórias por tipo de movimentação para dar pra calcular este indicador.'));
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
    'Base: cronograma de auditoria (preenchido manualmente), registro mais recente.\nPercentual = equipamentos já auditados dividido pelos equipamentos previstos no período.'));
  grid.appendChild(kpiCard('Controle de empréstimos', emprestimos.length ? fmtPct(emprestimosPct) : '—', tier(emprestimosPct ?? 0, 95, 90),
    `${fmtNum(completos)} de ${fmtNum(emprestimos.length)} com registro completo`, 'Meta ≥95% · alerta <90%',
    'Base: tabela de Empréstimos (preenchida manualmente).\nPercentual de empréstimos que têm o registro completo preenchido.'));
  grid.appendChild(kpiCard('Devoluções no prazo', devolvidas ? fmtPct(devolucaoPct) : '—', tier(devolucaoPct ?? 0, 90, 80),
    `${fmtNum(devolvidasNoPrazo)} de ${fmtNum(devolvidas)} devolvidas no prazo`, 'Meta ≥90% · alerta <80%',
    'Base: tabela de Empréstimos (preenchida manualmente).\nDos empréstimos já devolvidos que tinham data prevista de devolução, conta quantos foram devolvidos até essa data.\nPercentual = devolvidos no prazo dividido pelo total devolvido com previsão.'));
  grid.appendChild(kpiCard('Conformidade do armazenamento', checklist.length ? fmtPct(armazenamentoPct) : '—',
    armazenamentoCriticoFalho ? 'danger' : tier(armazenamentoPct ?? 0, 95, 90),
    checklist.length ? `Última vistoria: ${fmtDate(dataVistoria)}${armazenamentoCriticoFalho ? ' · requisito crítico reprovado!' : ''}` : '',
    'Meta ≥95% · críticos devem ser 100%',
    'Base: checklist de Armazenamento (preenchido manualmente), última vistoria registrada.\nPercentual de itens marcados como conformes nessa vistoria.'));
  wrap.appendChild(grid);
  return wrap;
}

// Campos de texto livre do Inventário que viram categoria em filtro/gráfico.
export const CAMPOS_TEXTO_INVENTARIO = ['tipo', 'marca', 'modelo', 'filial', 'status', 'observacoes', 'fornecedor'];

function chaveDeGrafia(v) {
  return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function qtdAcentos(v) {
  return (v.normalize('NFD').match(/[\u0300-\u036f]/g) || []).length;
}

// Junta grafias que só diferem em acento, maiúscula/minúscula ou espaço
// sobrando, reescrevendo cada item com a grafia mais usada do grupo (empate:
// a acentuada, que costuma ser a correta). Muda os itens no lugar — são
// cópias recém-buscadas do banco, nada é gravado de volta.
export function unificarGrafias(itens, campos) {
  campos.forEach(campo => {
    const grupos = new Map(); // chave sem acento -> Map(grafia -> contagem)
    const limpo = (it) => (it[campo] ?? '').toString().replace(/\s+/g, ' ').trim();
    itens.forEach(it => {
      const v = limpo(it);
      if (!v) return;
      const chave = chaveDeGrafia(v);
      if (!grupos.has(chave)) grupos.set(chave, new Map());
      const g = grupos.get(chave);
      g.set(v, (g.get(v) || 0) + 1);
    });
    const canonica = new Map();
    grupos.forEach((g, chave) => {
      const melhor = [...g.entries()].sort((a, b) =>
        b[1] - a[1] || qtdAcentos(b[0]) - qtdAcentos(a[0]) || a[0].localeCompare(b[0], 'pt-BR'))[0][0];
      canonica.set(chave, melhor);
    });
    itens.forEach(it => {
      const v = limpo(it);
      if (v) it[campo] = canonica.get(chaveDeGrafia(v));
    });
  });
  return itens;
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
export function contarPorChaveNormalizada(itens, campo) {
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
export function chavesPorValorDesc(mapaContagem) {
  return Object.keys(mapaContagem).sort((a, b) => mapaContagem[b] - mapaContagem[a]);
}

function buildComplementaresBlock(garantiaItens, furtoItens, cabosItens) {
  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['3. Garantia, furto e cabos']),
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
  grid1.appendChild(kpiCard('Casos de garantia', totalGarantia ? fmtNum(totalGarantia) : '—', 'neutro', '', '',
    'Base: Inventário, aba Garantia (dentro do mesmo arquivo enviado).\nTotal de linhas do último envio dessa aba.'));
  grid1.appendChild(kpiCard('Com cobertura do fabricante', totalGarantia ? fmtPct(coberturaPct) : '—',
    tier(coberturaPct ?? 0, 60, 30), `${fmtNum(comCobertura)} de ${fmtNum(totalGarantia)}`, '',
    'Base: aba Garantia, campo "Cobertura Garantia?".\nPercentual de casos marcados como "Sim" nesse campo.'));
  grid1.appendChild(kpiCard('Custo fora de garantia', totalGarantia ? custoForaGarantia.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—',
    custoForaGarantia > 0 ? 'warn' : 'ok', '', 'Soma do campo Custo quando não há cobertura',
    'Base: aba Garantia, campos "Cobertura Garantia?" e "Custo".\nSoma o valor do campo Custo apenas dos casos marcados como "Não" em Cobertura Garantia (ignora valores que não são número).'));
  wrap.appendChild(grid1);

  const motivosGarantia = contarPorChave(garantiaItens, 'motivo');
  const coresGarantia = coresParaChavesAbertas(Object.keys(motivosGarantia));
  const chavesGarantia = [...coresGarantia.keys()];
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h3', {}, ['Garantia — motivos mais comuns'])]));
  wrap.appendChild(chartCard('chart-garantia-motivo', chavesGarantia, chavesGarantia.map(c => motivosGarantia[c]), chavesGarantia.map(c => coresGarantia.get(c)), { unidade: 'caso(s)', total: totalGarantia,
    tooltip: 'Base: aba Garantia, campo Motivo.\nConta quantos casos existem para cada motivo, exatamente como foi escrito na planilha.' }));

  // --- Furto ---
  const totalFurto = furtoItens.length;
  const evitaveis = furtoItens.filter(f => f.evitavel === true).length;
  const comBaixa = furtoItens.filter(f => f.baixa_realizada === true).length;
  const evitavelPct = totalFurto ? (evitaveis / totalFurto) * 100 : null;
  const baixaPct = totalFurto ? (comBaixa / totalFurto) * 100 : null;

  const grid2 = el('div', { class: 'grid grid-3' });
  grid2.appendChild(kpiCard('Casos de furto', totalFurto ? fmtNum(totalFurto) : '—', 'neutro', '', '',
    'Base: Inventário, aba Furto (dentro do mesmo arquivo enviado).\nTotal de linhas do último envio dessa aba.'));
  grid2.appendChild(kpiCard('Considerados evitáveis', totalFurto ? fmtPct(evitavelPct) : '—',
    tierInverso(evitavelPct ?? 0, 30, 60), `${fmtNum(evitaveis)} de ${fmtNum(totalFurto)}`, '',
    'Base: aba Furto, campo "Evitável?".\nPercentual de casos marcados como "Sim" nesse campo.'));
  grid2.appendChild(kpiCard('Com baixa patrimonial realizada', totalFurto ? fmtPct(baixaPct) : '—',
    tier(baixaPct ?? 0, 90, 70), `${fmtNum(comBaixa)} de ${fmtNum(totalFurto)}`, '',
    'Base: aba Furto, campo "Baixa Realizada?".\nPercentual de casos marcados como "Sim" nesse campo.'));
  wrap.appendChild(grid2);

  const motivosFurto = contarPorChave(furtoItens, 'motivo');
  const coresFurto = coresParaChavesAbertas(Object.keys(motivosFurto));
  const chavesFurto = [...coresFurto.keys()];
  wrap.appendChild(el('div', { class: 'section-title' }, [el('h3', {}, ['Furto — motivos mais comuns'])]));
  wrap.appendChild(chartCard('chart-furto-motivo', chavesFurto, chavesFurto.map(c => motivosFurto[c]), chavesFurto.map(c => coresFurto.get(c)), { unidade: 'caso(s)', total: totalFurto,
    tooltip: 'Base: aba Furto, campo Motivo.\nConta quantos casos existem para cada motivo, exatamente como foi escrito na planilha.' }));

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
    tooltip: 'Base: aba Cabos, campo Setor.\nConta quantas trocas de cabo existem para cada setor, exatamente como foi escrito na planilha.' }));

  return wrap;
}
