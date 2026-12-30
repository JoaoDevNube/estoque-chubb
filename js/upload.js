import { supa } from './supa.js';
import { parseBaseFile, parseAbasComplementares } from './parse.js';
import { runCrossCheck } from './crosscheck.js';
import { el, toast, fmtDateTime } from './ui.js';

const BASES = [
  { tipo: 'inventario', titulo: 'Controle de Inventário', tabela: 'inventario_itens',
    dica: 'Serial, patrimônio, status, responsável, filial, alerta de auditoria… (lê também as abas Garantia/Furto/Cabos do mesmo arquivo, se existirem)', cruzamento: true },
  { tipo: 'novos_usuarios', titulo: 'Novos Usuários', tabela: 'novos_usuarios_itens',
    dica: 'Colaborador, LAN ID, serial entregue, termo…', cruzamento: true },
  { tipo: 'desligamento', titulo: 'Desligamento', tabela: 'desligamento_itens',
    dica: 'Colaborador, LAN ID, status de recolhimento, serial…', cruzamento: true },
];

// Garantia/Furto/Cabos não têm dropzone própria — vêm de abas dentro do
// próprio arquivo de Controle de Inventário (ver parseAbasComplementares).
const TABELA_POR_TIPO_EXTRA = { garantia: 'garantia_itens', furto: 'furto_itens', cabos: 'cabos_itens' };
const TITULO_POR_TIPO_EXTRA = { garantia: 'Garantia', furto: 'Furto', cabos: 'Cabos' };

let userId = null;

export function initUpload(session) {
  userId = session.user.id;
  const root = document.getElementById('upload-root');
  root.innerHTML = '';

  root.appendChild(el('div', { class: 'section-title', style: 'margin-top:0' }, [el('h2', {}, ['Enviar bases'])]));
  root.appendChild(el('p', { class: 'page-intro' }, [
    'Cada envio vira um novo lote (nada é sobrescrito). O cruzamento de desvios roda automaticamente contra o lote mais recente de cada base principal.',
  ]));
  const grid = el('div', { class: 'grid grid-3' });
  BASES.forEach(b => grid.appendChild(buildDropzone(b)));
  root.appendChild(grid);

  root.appendChild(el('div', { class: 'section-title' }, [el('h2', {}, ['Histórico de envios'])]));
  root.appendChild(el('div', { class: 'card', id: 'upload-history' }, [spinnerRow()]));

  renderHistory();
}

function spinnerRow() {
  return el('div', { class: 'empty-state' }, [document.createTextNode('Carregando…')]);
}

function buildDropzone(base) {
  const input = el('input', { type: 'file', accept: '.xlsx,.xls,.csv' });
  const status = el('div', { class: 'kpi-note' }, ['']);
  const dz = el('div', { class: 'card' }, [
    el('h3', {}, [base.titulo]),
    el('p', { class: 'kpi-note', style: 'margin-bottom:10px' }, [base.dica]),
    el('div', {
      class: 'dropzone',
      ondragover: (e) => { e.preventDefault(); dzEl.classList.add('drag'); },
      ondragleave: () => dzEl.classList.remove('drag'),
      ondrop: (e) => {
        e.preventDefault(); dzEl.classList.remove('drag');
        if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0], base, status);
      },
      onclick: () => input.click(),
    }, [
      input,
      el('div', { class: 'dz-title' }, ['Arraste ou clique']),
      el('div', { class: 'dz-sub' }, ['.xlsx, .xls ou .csv']),
    ]),
    status,
  ]);
  const dzEl = dz.querySelector('.dropzone');
  input.addEventListener('change', () => { if (input.files[0]) handleFile(input.files[0], base, status); });
  return dz;
}

async function importarAbasComplementares(file) {
  const achados = await parseAbasComplementares(file);
  const tipos = Object.keys(achados);
  if (!tipos.length) return '';

  const partes = [];
  for (const tipo of tipos) {
    const { rows, sheetName } = achados[tipo];
    try {
      const { data: upload, error: errUp } = await supa.from('uploads').insert({
        tipo, nome_arquivo: `${file.name} (aba "${sheetName}")`, uploaded_by: userId,
      }).select().single();
      if (errUp) throw errUp;

      const payload = rows.map(r => ({ ...r, upload_id: upload.id }));
      for (let i = 0; i < payload.length; i += 500) {
        const { error } = await supa.from(TABELA_POR_TIPO_EXTRA[tipo]).insert(payload.slice(i, i + 500));
        if (error) throw error;
      }
      partes.push(`${TITULO_POR_TIPO_EXTRA[tipo]}: ${rows.length} linha(s)`);
    } catch (e) {
      console.error(e);
      partes.push(`${TITULO_POR_TIPO_EXTRA[tipo]}: erro ao importar (${e.message})`);
    }
  }
  return 'Abas complementares — ' + partes.join(' · ');
}

async function handleFile(file, base, statusEl) {
  statusEl.innerHTML = '<span class="spinner"></span> Lendo arquivo…';
  try {
    const { rows, sheetName, ambiguidade } = await parseBaseFile(file, base.tipo);
    if (!rows.length) throw new Error('Nenhuma linha reconhecida nessa aba.');

    statusEl.innerHTML = `<span class="spinner"></span> Enviando ${rows.length} linha(s) (aba "${sheetName}")…`;

    const { data: upload, error: errUp } = await supa.from('uploads').insert({
      tipo: base.tipo, nome_arquivo: file.name, uploaded_by: userId,
    }).select().single();
    if (errUp) throw errUp;

    const payload = rows.map(r => {
      const { _linha_origem, ...rest } = r;
      return { ...rest, upload_id: upload.id };
    });
    // insere em lotes de 500 pra não estourar o limite de payload
    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await supa.from(base.tabela).insert(payload.slice(i, i + 500));
      if (error) throw error;
    }

    let result = null;
    if (base.cruzamento) {
      statusEl.innerHTML = '<span class="spinner"></span> Rodando cruzamento de desvios…';
      result = await runCrossCheck();
    }

    // Controle de Inventário pode trazer, no mesmo arquivo, abas de
    // Garantia/Furto/Cabos — lê e importa direto, sem dropzone própria.
    let resumoExtra = '';
    if (base.tipo === 'inventario') {
      resumoExtra = await importarAbasComplementares(file);
    }

    statusEl.innerHTML = '';
    statusEl.appendChild(document.createTextNode(`✓ ${rows.length} linha(s) importadas (aba "${sheetName}").`));
    if (resumoExtra) {
      const extra = document.createElement('div');
      extra.className = 'kpi-note';
      extra.textContent = resumoExtra;
      statusEl.appendChild(extra);
    }
    if (ambiguidade) {
      const aviso = document.createElement('div');
      aviso.className = 'kpi-note';
      aviso.style.color = '#B8860B';
      aviso.textContent = '⚠ ' + ambiguidade;
      statusEl.appendChild(aviso);
    }
    if (result) {
      if (result.ok) {
        toast(`Importado! ${result.novos} desvio(s) novo(s) identificado(s)${result.reincidentes ? ` (${result.reincidentes} reincidente(s))` : ''}${result.fechadosPorArquivo ? ` · ${result.fechadosPorArquivo} regularizado(s) automaticamente (não aparecem mais nos arquivos)` : ''}.`, 'ok');
      } else {
        toast(result.message, 'err');
      }
    } else {
      toast(`${base.titulo}: ${rows.length} linha(s) importadas.`, 'ok');
    }
    renderHistory();
    document.dispatchEvent(new CustomEvent('dados-atualizados'));
  } catch (e) {
    console.error(e);
    statusEl.textContent = '';
    toast('Erro ao importar ' + base.titulo + ': ' + e.message, 'err');
  }
}

async function renderHistory() {
  const box = document.getElementById('upload-history');
  const { data, error } = await supa.from('uploads')
    .select('id, tipo, nome_arquivo, created_at, profiles(nome)')
    .order('created_at', { ascending: false }).limit(25);
  if (error) { box.innerHTML = ''; box.appendChild(el('p', {}, ['Erro ao carregar histórico: ' + error.message])); return; }
  if (!data.length) { box.innerHTML = ''; box.appendChild(el('div', { class: 'empty-state' }, ['Nenhum envio ainda.'])); return; }

  const labels = {
    inventario: 'Inventário', novos_usuarios: 'Novos Usuários', desligamento: 'Desligamento',
    garantia: 'Garantia', furto: 'Furto', cabos: 'Cabos',
  };
  box.innerHTML = '';
  data.forEach(u => {
    box.appendChild(el('div', { class: 'upload-row' }, [
      el('span', { class: 'name' }, [el('span', { class: 'pill pill-tipo' }, [labels[u.tipo] || u.tipo]), u.nome_arquivo || 'sem nome']),
      el('span', { class: 'meta' }, [fmtDateTime(u.created_at) + (u.profiles?.nome ? ' · ' + u.profiles.nome : '')]),
    ]));
  });
}
