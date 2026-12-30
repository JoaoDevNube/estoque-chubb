// Consulta de Ativo — digita o número do Ativo (patrimônio) e vê o status
// dele nas 3 bases (Inventário/Base Ativos Notebooks, Novos Usuários,
// Desligamento), tenha ou não desvio aberto. Sempre olha o upload mais
// recente de cada base — mesmo princípio de "reflete a base mais atual" já
// usado no cruzamento (ver js/crosscheck.js).
import { supa, selectAll } from './supa.js';
import { latestUpload } from './crosscheck.js';
import { el } from './ui.js';

const BASES = [
  {
    tipo: 'inventario', tabela: 'inventario_itens', titulo: 'Inventário (Base Ativos Notebooks)',
    campos: [
      ['serial', 'Serial'], ['patrimonio', 'Ativo'], ['tipo', 'Tipo'], ['marca', 'Marca'], ['modelo', 'Modelo'],
      ['hostname', 'Hostname'], ['filial', 'Filial'], ['status', 'Status'],
      ['responsavel_nome', 'Responsável'], ['responsavel_lan_id', 'LAN ID'],
      ['data_ultima_mov', 'Última movimentação'], ['data_compra', 'Data de compra'],
      ['observacoes', 'Observações'], ['alerta_auditoria', 'Alerta de auditoria'],
    ],
  },
  {
    tipo: 'novos_usuarios', tabela: 'novos_usuarios_itens', titulo: 'Novos Usuários',
    campos: [
      ['colaborador', 'Colaborador'], ['email', 'E-mail'], ['lan_id', 'LAN ID'], ['cargo', 'Cargo'],
      ['vinculo', 'Vínculo'], ['gestor', 'Gestor'], ['filial', 'Filial'],
      ['serial', 'Serial'], ['patrimonio', 'Ativo'], ['hostname', 'Hostname'],
      ['data_inicio', 'Data de início'], ['termo_status', 'Status do termo'], ['termo_gerado', 'Termo gerado?'],
    ],
  },
  {
    tipo: 'desligamento', tabela: 'desligamento_itens', titulo: 'Desligamento',
    campos: [
      ['colaborador', 'Colaborador'], ['lan_id', 'LAN ID'], ['vinculo', 'Vínculo'], ['gestor', 'Gestor'],
      ['status', 'Status'], ['data_desligamento', 'Data de desligamento'], ['recolhido', 'Recolhido'],
      ['serial', 'Serial'], ['patrimonio', 'Ativo'], ['hostname', 'Hostname'], ['modelo', 'Modelo'], ['chamado', 'Chamado'],
    ],
  },
];

let debounceBusca = null;

export function initConsultaAtivo(session) {
  render();
}

function render() {
  const root = document.getElementById('consulta-root');
  if (!root) return;
  root.innerHTML = '';

  root.appendChild(el('p', { class: 'page-intro' }, ['Digite o número do Ativo (patrimônio) e veja o status dele nas 3 bases — com ou sem desvio.']));

  const input = el('input', { type: 'search', placeholder: 'Número do Ativo', 'aria-label': 'Número do Ativo', autocomplete: 'off' });
  const iconeBusca = el('span', { html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>' });
  root.appendChild(el('div', { class: 'filter-bar' }, [el('div', { class: 'search-field' }, [iconeBusca.firstChild, input])]));

  const resultsWrap = el('div', { class: 'consulta-resultados' });
  root.appendChild(resultsWrap);

  mostrarEstadoVazio(resultsWrap, 'Digite um número de Ativo pra consultar.');

  input.addEventListener('input', () => {
    const valor = input.value.trim();
    clearTimeout(debounceBusca);
    if (!valor) { mostrarEstadoVazio(resultsWrap, 'Digite um número de Ativo pra consultar.'); return; }
    debounceBusca = setTimeout(() => buscar(valor, resultsWrap), 350);
  });
}

function mostrarEstadoVazio(wrap, msg) {
  wrap.innerHTML = '';
  wrap.appendChild(el('div', { class: 'card' }, [el('div', { class: 'empty-state' }, [msg])]));
}

async function buscar(valor, wrap) {
  wrap.innerHTML = '';
  wrap.appendChild(el('div', { class: 'card' }, [el('div', { class: 'empty-state' }, ['Buscando…'])]));

  let resultadosPorBase;
  try {
    resultadosPorBase = await Promise.all(BASES.map(async (base) => {
      const upload = await latestUpload(base.tipo);
      if (!upload) return { base, upload: null, itens: [] };
      const itens = await selectAll((from, to) => supa.from(base.tabela).select('*')
        .eq('upload_id', upload.id).ilike('patrimonio', `%${valor}%`).range(from, to));
      return { base, upload, itens };
    }));
  } catch (e) {
    wrap.innerHTML = '';
    wrap.appendChild(el('div', { class: 'card' }, [el('p', {}, ['Erro ao consultar: ' + e.message])]));
    return;
  }

  wrap.innerHTML = '';
  resultadosPorBase.forEach(({ base, upload, itens }) => {
    wrap.appendChild(renderCardBase(base, upload, itens));
  });
}

function renderCardBase(base, upload, itens) {
  const card = el('div', { class: 'card consulta-base' }, [
    el('h3', {}, [base.titulo]),
  ]);

  if (!upload) {
    card.appendChild(el('p', { class: 'hint' }, ['Nenhum envio dessa base ainda.']));
    return card;
  }
  if (!itens.length) {
    card.appendChild(el('p', { class: 'hint' }, ['Ativo não encontrado nessa base (envio mais recente).']));
    return card;
  }

  itens.forEach((item, idx) => {
    if (itens.length > 1) card.appendChild(el('p', { class: 'hint' }, [`Ocorrência ${idx + 1} de ${itens.length}`]));
    const grid = el('div', { class: 'kv-grid' });
    base.campos.forEach(([campo, label]) => {
      const valor = item[campo];
      if (valor === null || valor === undefined || valor === '') return;
      grid.appendChild(el('span', { class: 'kv-label' }, [label]));
      grid.appendChild(el('span', { class: 'kv-value' }, [formatarValor(campo, valor)]));
    });
    card.appendChild(grid);
  });

  return card;
}

function formatarValor(campo, valor) {
  if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não';
  return String(valor);
}
