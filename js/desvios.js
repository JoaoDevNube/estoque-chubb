import { supa, selectAll } from './supa.js';
import { runCrossCheck } from './crosscheck.js';
import { el, toast, openModal, fmtDate, escapeHtml } from './ui.js';
import { CATEGORY_LABEL } from './indicators.js';

export const STATUS_LABEL = {
  aberto: 'Aberto', em_tratativa: 'Em tratativa', aguardando_chubb: 'Aguardando Chubb', regularizado: 'Regularizado',
};
export const TIPO_LABEL = {
  serial_duplicado: 'Serial duplicado', serial_orfao: 'Serial órfão',
  status_divergente: 'Status divergente', posse_de_desligado: 'Posse de desligado',
};

// Foco da página é o que ainda precisa de ajuste — por padrão mostra só os
// pendentes (tudo que não é "regularizado"). "Todos os status" e
// "Regularizado" ficam disponíveis no filtro pra quem quiser conferir o OK.
const FILTRO_PENDENTE = '__pendentes__';
let currentFilterStatus = FILTRO_PENDENTE;
let currentFilterCategoria = '';
let currentFilterPatrimonio = '';
let userId = null;
let debouncePatrimonio = null;

export function initDesvios(session) {
  userId = session.user.id;
  render();
  document.addEventListener('dados-atualizados', render);
}

async function fetchDesvios() {
  return selectAll((from, to) => {
    let q = supa.from('desvios').select('*').order('created_at', { ascending: false }).range(from, to);
    if (currentFilterStatus === FILTRO_PENDENTE) q = q.neq('status', 'regularizado');
    else if (currentFilterStatus) q = q.eq('status', currentFilterStatus);
    if (currentFilterCategoria) q = q.eq('categoria', currentFilterCategoria);
    if (currentFilterPatrimonio.trim()) q = q.ilike('patrimonio', `%${currentFilterPatrimonio.trim()}%`);
    return q;
  });
}

async function render() {
  const root = document.getElementById('desvios-root');
  root.innerHTML = '';
  root.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Matriz de desvios']),
    el('span', { class: 'hint' }, ['Gerados pelo cruzamento automático + tratativa manual · por padrão mostra só os pendentes de ajuste']),
  ]));

  const filterBar = el('div', { class: 'filter-bar' });
  const selStatus = el('select', {
    onchange: (e) => { currentFilterStatus = e.target.value; render(); },
  }, [
    el('option', { value: FILTRO_PENDENTE, ...(currentFilterStatus === FILTRO_PENDENTE ? { selected: 'selected' } : {}) }, ['Pendentes (padrão)']),
    el('option', { value: '' }, ['Todos os status']),
    ...Object.entries(STATUS_LABEL).map(([v, l]) => el('option', { value: v, ...(v === currentFilterStatus ? { selected: 'selected' } : {}) }, [l])),
  ]);
  const selCategoria = el('select', {
    onchange: (e) => { currentFilterCategoria = e.target.value; render(); },
  }, [
    el('option', { value: '' }, ['Todas as categorias']),
    ...['usuario', 'localizacao', 'status', 'movimentacao', 'patrimonio', 'emprestimo_devolucao', 'regularizacao'].map(c =>
      el('option', { value: c, ...(c === currentFilterCategoria ? { selected: 'selected' } : {}) }, [CATEGORY_LABEL[c] || c])),
  ]);
  const inputPatrimonio = el('input', {
    type: 'search', class: 'filtro-patrimonio', placeholder: 'Buscar por patrimônio (Ativo)…', value: currentFilterPatrimonio,
    oninput: (e) => {
      const valor = e.target.value;
      clearTimeout(debouncePatrimonio);
      // render() reconstrói a filter-bar inteira (incl. este input), o que
      // tiraria o foco no meio da digitação — refoca e recoloca o cursor no
      // fim depois de cada re-render disparado pelo debounce.
      debouncePatrimonio = setTimeout(async () => {
        currentFilterPatrimonio = valor;
        await render();
        const inp = document.querySelector('.filtro-patrimonio');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      }, 350);
    },
  });
  const btnRecalcular = el('button', {
    class: 'btn btn-sm',
    style: 'margin-left:auto',
    onclick: async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Recalculando…';
      try {
        const result = await runCrossCheck();
        toast(result.ok
          ? `Cruzamento refeito: ${result.novos} desvio(s) novo(s) identificado(s)${result.fechadosPorArquivo ? ` · ${result.fechadosPorArquivo} regularizado(s) automaticamente (não aparecem mais nos arquivos)` : ''}.`
          : result.message, result.ok ? 'ok' : 'err');
        document.dispatchEvent(new CustomEvent('dados-atualizados'));
      } catch (err) {
        toast('Erro ao recalcular: ' + err.message, 'err');
      } finally {
        e.target.disabled = false;
        e.target.textContent = 'Recalcular cruzamento';
      }
    },
  }, ['Recalcular cruzamento']);

  filterBar.appendChild(selStatus);
  filterBar.appendChild(selCategoria);
  filterBar.appendChild(inputPatrimonio);
  filterBar.appendChild(btnRecalcular);
  root.appendChild(filterBar);

  const tableWrap = el('div', { class: 'card' }, [el('div', { class: 'empty-state' }, ['Carregando…'])]);
  root.appendChild(tableWrap);

  let data;
  try { data = await fetchDesvios(); }
  catch (e) { tableWrap.innerHTML = ''; tableWrap.appendChild(el('p', {}, ['Erro: ' + e.message])); return; }

  if (!data.length) {
    tableWrap.innerHTML = '';
    tableWrap.appendChild(el('div', { class: 'empty-state' }, ['Nenhum desvio encontrado para esse filtro.']));
    return;
  }

  const table = el('table', {}, [
    el('thead', {}, [el('tr', {}, [
      ...['Identificado em', 'Categoria', 'Tipo', 'Serial', 'Ativo', 'Hostname', 'Descrição', 'Status', ''].map(h => el('th', {}, [h])),
    ])]),
  ]);
  const tbody = el('tbody');
  data.forEach(d => {
    tbody.appendChild(el('tr', {}, [
      el('td', {}, [fmtDate(d.data_identificacao)]),
      el('td', {}, [CATEGORY_LABEL[d.categoria] || d.categoria]),
      // Selo de "reincidente" escondido por pedido (29/12/2026) — cálculo de
      // reincidência tá desligado em js/crosscheck.js (ver comentário lá).
      el('td', {}, [TIPO_LABEL[d.tipo_desvio] || d.tipo_desvio]),
      el('td', {}, [d.serial || '—']),
      el('td', {}, [d.patrimonio || '—']),
      el('td', {}, [d.hostname || '—']),
      el('td', { style: 'max-width:360px;white-space:normal' }, [d.descricao]),
      el('td', {}, [
        el('span', { class: 'pill pill-' + d.status }, [STATUS_LABEL[d.status] || d.status]),
        // Mostra COMO fechou só quando regularizado — distingue "sumiu do
        // arquivo" (cruzamento automático) de "tratado na tela" (manual).
        // Volumetria conta os dois igual; isso é só rastro de origem.
        d.status === 'regularizado' && d.regularizado_via
          ? el('span', { class: 'hint', style: 'display:block;margin-top:2px' },
              [d.regularizado_via === 'arquivo' ? 'via arquivo' : 'via tela'])
          : null,
      ]),
      el('td', {}, [el('button', { class: 'btn btn-sm', onclick: () => openEdit(d) }, ['Tratar'])]),
    ]));
  });
  table.appendChild(tbody);
  tableWrap.innerHTML = '';
  tableWrap.appendChild(el('div', { class: 'table-wrap' }, [table]));
}

function openEdit(d) {
  const fStatus = el('select', {}, Object.entries(STATUS_LABEL).map(([v, l]) =>
    el('option', { value: v, ...(v === d.status ? { selected: 'selected' } : {}) }, [l])));
  const fResp = el('select', {}, [
    el('option', { value: '' }, ['—']),
    el('option', { value: 'tivit', ...(d.responsavel_tratativa === 'tivit' ? { selected: 'selected' } : {}) }, ['TIVIT']),
    el('option', { value: 'chubb', ...(d.responsavel_tratativa === 'chubb' ? { selected: 'selected' } : {}) }, ['Chubb']),
  ]);
  const fPrazo = el('input', { type: 'date', value: d.prazo_acordado || '' });
  const fJust = el('textarea', {}, [d.justificativa || '']);
  const fEvid = el('input', { type: 'url', placeholder: 'https://…', value: d.evidencia_url || '' });
  const fAprovado = el('select', {}, [
    el('option', { value: '' }, ['Ainda não avaliado']),
    el('option', { value: 'true', ...(d.aprovado_chubb === true ? { selected: 'selected' } : {}) }, ['Aprovado pela Chubb']),
    el('option', { value: 'false', ...(d.aprovado_chubb === false ? { selected: 'selected' } : {}) }, ['Reprovado pela Chubb']),
  ]);
  const fDataReg = el('input', { type: 'date', value: d.data_regularizacao || '' });

  const body = el('div', {}, [
    el('h3', {}, ['Tratar desvio']),
    el('p', { class: 'kpi-note', style: 'margin-bottom:14px' }, [escapeHtml(d.descricao)]),
    row('Status', fStatus),
    row('Responsável pela tratativa', fResp),
    row('Prazo acordado', fPrazo),
    row('Justificativa', fJust),
    row('Evidência (link)', fEvid),
    row('Avaliação da Chubb', fAprovado),
    row('Data de regularização', fDataReg),
    el('div', { class: 'form-actions' }, [
      el('button', { class: 'btn', onclick: () => close() }, ['Cancelar']),
      el('button', { class: 'btn btn-accent', onclick: salvar }, ['Salvar']),
    ]),
  ]);
  const close = openModal(body);

  async function salvar() {
    const patch = {
      status: fStatus.value,
      responsavel_tratativa: fResp.value || null,
      prazo_acordado: fPrazo.value || null,
      justificativa: fJust.value.trim() || null,
      evidencia_url: fEvid.value.trim() || null,
      aprovado_chubb: fAprovado.value === '' ? null : fAprovado.value === 'true',
      data_avaliacao_chubb: fAprovado.value !== '' ? new Date().toISOString().slice(0, 10) : d.data_avaliacao_chubb,
      data_regularizacao: fDataReg.value || (fStatus.value === 'regularizado' ? new Date().toISOString().slice(0, 10) : null),
      // Carimba 'manual' só quando fecha por aqui (tela de Desvios) — distingue
      // de 'arquivo' (fechamento automático no cruzamento, ver crosscheck.js)
      // pra rastrear como cada desvio foi tratado, sem mexer na volumetria
      // (ambos contam como regularizado igual).
      regularizado_via: fStatus.value === 'regularizado' ? 'manual' : null,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supa.from('desvios').update(patch).eq('id', d.id);
    if (error) { toast('Erro ao salvar: ' + error.message, 'err'); return; }
    toast('Desvio atualizado.', 'ok');
    close();
    render();
    document.dispatchEvent(new CustomEvent('dados-atualizados'));
  }
}

function row(label, inputNode) {
  return el('div', { class: 'form-row' }, [el('label', {}, [label]), inputNode]);
}
