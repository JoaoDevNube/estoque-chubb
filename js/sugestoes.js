// Aba "Sugestões": qualquer usuário pede uma visão/página nova ou reporta
// problema; quem administra marca em andamento/resolvido/recusado e pode
// deixar uma resposta — o solicitante acompanha o status aqui mesmo.
import { supa, selectAll } from './supa.js';
import { el, toast, openModal, fmtDateTime, escapeHtml } from './ui.js';

const TIPO_LABEL = {
  nova_visao: 'Nova visão/gráfico', nova_pagina: 'Nova página', melhoria: 'Melhoria',
  bug: 'Bug/problema', outro: 'Outro',
};
const STATUS_LABEL = {
  aberto: 'Aberto', em_andamento: 'Em andamento', resolvido: 'Resolvido', recusado: 'Recusado',
};

let currentFilterStatus = '';
let userEmail = null;

export function initSugestoes(session) {
  userEmail = session.user.email;
  render();
  document.addEventListener('dados-atualizados', render);
}

async function fetchSugestoes() {
  // select('*') puro no Supabase trunca em ~1000 linhas — sem risco hoje
  // (poucas sugestões), mas usa selectAll pra não quebrar silenciosamente
  // quando a lista crescer (mesmo bug já corrigido em indicators.js/render()).
  return selectAll((from, to) => {
    let q = supa.from('sugestoes').select('*').order('created_at', { ascending: false }).range(from, to);
    if (currentFilterStatus) q = q.eq('status', currentFilterStatus);
    return q;
  });
}

async function render() {
  const root = document.getElementById('sugestoes-root');
  root.innerHTML = '';
  root.appendChild(el('p', { class: 'page-intro' }, ['Peça uma visão ou página nova, ou relate um problema — e acompanhe o andamento aqui.']));

  root.appendChild(formNovaSugestao());

  const filterBar = el('div', { class: 'filter-bar' });
  const selStatus = el('select', {
    onchange: (e) => { currentFilterStatus = e.target.value; render(); },
  }, [
    el('option', { value: '' }, ['Todos os status']),
    ...Object.entries(STATUS_LABEL).map(([v, l]) => el('option', { value: v, ...(v === currentFilterStatus ? { selected: 'selected' } : {}) }, [l])),
  ]);
  filterBar.appendChild(selStatus);
  root.appendChild(filterBar);

  const tableWrap = el('div', { class: 'card' }, [el('div', { class: 'empty-state' }, ['Carregando…'])]);
  root.appendChild(tableWrap);

  let data;
  try { data = await fetchSugestoes(); }
  catch (e) { tableWrap.innerHTML = ''; tableWrap.appendChild(el('p', {}, ['Erro: ' + e.message])); return; }

  if (!data.length) {
    tableWrap.innerHTML = '';
    tableWrap.appendChild(el('div', { class: 'empty-state' }, ['Nenhuma sugestão por aqui ainda.']));
    return;
  }

  const table = el('table', {}, [
    el('thead', {}, [el('tr', {}, [
      ...['Criado em', 'Tipo', 'Título', 'Solicitante', 'Status', ''].map(h => el('th', {}, [h])),
    ])]),
  ]);
  const tbody = el('tbody');
  data.forEach(s => {
    tbody.appendChild(el('tr', {}, [
      el('td', {}, [fmtDateTime(s.created_at)]),
      el('td', {}, [TIPO_LABEL[s.tipo] || s.tipo]),
      el('td', { style: 'max-width:280px;white-space:normal' }, [s.titulo]),
      el('td', {}, [s.solicitante_email || '—']),
      el('td', {}, [el('span', { class: 'pill pill-' + s.status }, [STATUS_LABEL[s.status] || s.status])]),
      el('td', {}, [el('button', { class: 'btn btn-sm', onclick: () => openEdit(s) }, ['Tratar'])]),
    ]));
  });
  table.appendChild(tbody);
  tableWrap.innerHTML = '';
  tableWrap.appendChild(el('div', { class: 'table-wrap' }, [table]));
}

function formNovaSugestao() {
  const fTitulo = el('input', { type: 'text', placeholder: 'Ex.: Gráfico de custo de garantia por marca' });
  const fTipo = el('select', {}, Object.entries(TIPO_LABEL).map(([v, l]) => el('option', { value: v }, [l])));
  const fDescricao = el('textarea', {
    placeholder: 'Descreva o que você precisa — quanto mais contexto, melhor pra priorizar',
  });

  return el('div', { class: 'card', style: 'margin-bottom:16px' }, [
    el('h3', { style: 'font-size:15px' }, ['Nova sugestão']),
    el('p', { class: 'kpi-note', style: 'margin:0 0 12px' }, [`Solicitante: ${userEmail}`]),
    el('div', { class: 'grid grid-2', style: 'grid-template-columns:2fr 1fr;margin-bottom:12px' }, [
      el('div', { class: 'form-row', style: 'margin:0' }, [el('label', {}, ['Título']), fTitulo]),
      el('div', { class: 'form-row', style: 'margin:0' }, [el('label', {}, ['Tipo']), fTipo]),
    ]),
    el('div', { class: 'form-row', style: 'margin:0' }, [el('label', {}, ['Descrição']), fDescricao]),
    el('button', {
      class: 'btn btn-accent', style: 'margin-top:12px',
      onclick: async () => {
        if (!fTitulo.value.trim()) { toast('Preencha o título.', 'err'); return; }
        const { error } = await supa.from('sugestoes').insert({
          titulo: fTitulo.value.trim(), tipo: fTipo.value, descricao: fDescricao.value.trim() || null,
          solicitante_email: userEmail, status: 'aberto',
        });
        if (error) { toast('Erro ao enviar: ' + error.message, 'err'); return; }
        toast('Sugestão enviada.', 'ok');
        fTitulo.value = ''; fDescricao.value = '';
        render();
      },
    }, ['Enviar sugestão']),
  ]);
}

function openEdit(s) {
  const fStatus = el('select', {}, Object.entries(STATUS_LABEL).map(([v, l]) =>
    el('option', { value: v, ...(v === s.status ? { selected: 'selected' } : {}) }, [l])));
  const fResposta = el('textarea', {}, [s.resposta_admin || '']);

  const body = el('div', {}, [
    el('h3', {}, ['Tratar sugestão']),
    el('p', { class: 'kpi-meta', style: 'margin-bottom:2px' }, [`${TIPO_LABEL[s.tipo] || s.tipo} · pedido por ${s.solicitante_email || '—'} em ${fmtDateTime(s.created_at)}`]),
    el('p', { style: 'margin:10px 0 14px' }, [escapeHtml(s.titulo)]),
    s.descricao ? el('p', { class: 'kpi-note', style: 'margin-bottom:14px;white-space:pre-line' }, [escapeHtml(s.descricao)]) : null,
    row('Status', fStatus),
    row('Resposta / andamento', fResposta),
    el('div', { class: 'form-actions' }, [
      el('button', { class: 'btn', onclick: () => close() }, ['Cancelar']),
      el('button', { class: 'btn btn-accent', onclick: salvar }, ['Salvar']),
    ]),
  ]);
  const close = openModal(body);

  async function salvar() {
    const { error } = await supa.from('sugestoes').update({
      status: fStatus.value,
      resposta_admin: fResposta.value.trim() || null,
      updated_at: new Date().toISOString(),
    }).eq('id', s.id);
    if (error) { toast('Erro ao salvar: ' + error.message, 'err'); return; }
    toast('Sugestão atualizada.', 'ok');
    close();
    render();
  }
}

function row(label, inputNode) {
  return el('div', { class: 'form-row' }, [el('label', {}, [label]), inputNode]);
}
