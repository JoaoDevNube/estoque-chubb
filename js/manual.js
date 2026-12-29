import { supa } from './supa.js';
import { el, toast, fmtDate } from './ui.js';

let userId = null;
let activeSub = 'emprestimos';

export function initManual(session) {
  userId = session.user.id;
  render();
}

function render() {
  const root = document.getElementById('manual-root');
  root.innerHTML = '';
  const tabs = el('div', { class: 'sub-tabs' }, [
    subBtn('emprestimos', 'Empréstimos'),
    subBtn('checklist', 'Checklist de armazenamento'),
    subBtn('cronograma', 'Cronograma de auditoria'),
  ]);
  root.appendChild(tabs);
  const body = el('div', { id: 'manual-body' });
  root.appendChild(body);
  if (activeSub === 'emprestimos') renderEmprestimos(body);
  if (activeSub === 'checklist') renderChecklist(body);
  if (activeSub === 'cronograma') renderCronograma(body);
}

function subBtn(key, label) {
  return el('button', {
    class: 'sub-tab-btn' + (activeSub === key ? ' active' : ''),
    onclick: () => { activeSub = key; render(); },
  }, [label]);
}

// ---------------- Empréstimos ----------------
async function renderEmprestimos(body) {
  body.innerHTML = '';
  body.appendChild(formEmprestimo(body));
  const { data, error } = await supa.from('emprestimos').select('*').order('created_at', { ascending: false }).limit(100);
  const card = el('div', { class: 'card' });
  if (error) { card.appendChild(el('p', {}, ['Erro: ' + error.message])); }
  else if (!data.length) { card.appendChild(el('div', { class: 'empty-state' }, ['Nenhum empréstimo registrado.'])); }
  else {
    const table = el('table', {}, [el('thead', {}, [el('tr', {}, [
      ...['Colaborador', 'Serial', 'Retirada', 'Previsão devolução', 'Devolvido em', 'Status', 'Completo?'].map(h => el('th', {}, [h])),
    ])])]);
    const tbody = el('tbody');
    data.forEach(e => tbody.appendChild(el('tr', {}, [
      el('td', {}, [e.colaborador || '—']), el('td', {}, [e.serial || '—']),
      el('td', {}, [fmtDate(e.data_retirada)]), el('td', {}, [fmtDate(e.previsao_devolucao)]),
      el('td', {}, [fmtDate(e.data_devolucao_real)]), el('td', {}, [e.status || '—']),
      el('td', {}, [e.registro_completo ? '✓' : '—']),
    ])));
    table.appendChild(tbody);
    card.appendChild(table);
  }
  body.appendChild(card);
}

function formEmprestimo() {
  const f = {
    colaborador: el('input', { type: 'text', placeholder: 'Colaborador' }),
    lan_id: el('input', { type: 'text', placeholder: 'LAN ID' }),
    serial: el('input', { type: 'text', placeholder: 'Serial' }),
    patrimonio: el('input', { type: 'text', placeholder: 'Patrimônio' }),
    data_retirada: el('input', { type: 'date' }),
    previsao_devolucao: el('input', { type: 'date' }),
    termo_url: el('input', { type: 'url', placeholder: 'Link do termo (opcional)' }),
  };
  return el('div', { class: 'card', style: 'margin-bottom:16px' }, [
    el('h3', {}, ['Novo empréstimo']),
    el('div', { class: 'grid grid-3', style: 'margin:12px 0' }, Object.values(f)),
    el('button', {
      class: 'btn btn-accent', onclick: async () => {
        if (!f.colaborador.value || !f.serial.value) { toast('Preencha colaborador e serial.', 'err'); return; }
        const registro_completo = !!(f.colaborador.value && f.serial.value && f.data_retirada.value && f.previsao_devolucao.value);
        const { error } = await supa.from('emprestimos').insert({
          colaborador: f.colaborador.value, lan_id: f.lan_id.value || null, serial: f.serial.value,
          patrimonio: f.patrimonio.value || null, data_retirada: f.data_retirada.value || null,
          previsao_devolucao: f.previsao_devolucao.value || null, termo_url: f.termo_url.value || null,
          status: 'emprestado', registro_completo, created_by: userId,
        });
        if (error) { toast('Erro: ' + error.message, 'err'); return; }
        toast('Empréstimo registrado.', 'ok');
        renderEmprestimos(document.getElementById('manual-body'));
      },
    }, ['Registrar']),
  ]);
}

// ---------------- Checklist de armazenamento ----------------
const REQUISITOS = ['Sala fechada com controle de acesso', 'Registro de entrada', 'Câmera operacional', 'Armários dentro da sala', 'Controle de chaves'];

async function renderChecklist(body) {
  body.innerHTML = '';
  const data_vistoria = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const linhas = REQUISITOS.map(req => ({
    req,
    conforme: el('select', {}, [el('option', { value: 'true' }, ['Conforme']), el('option', { value: 'false' }, ['Não conforme'])]),
    critico: el('input', { type: 'checkbox' }),
    obs: el('input', { type: 'text', placeholder: 'Observação (opcional)' }),
  }));

  const formCard = el('div', { class: 'card', style: 'margin-bottom:16px' }, [
    el('h3', {}, ['Nova vistoria']),
    el('div', { class: 'form-row' }, [el('label', {}, ['Data da vistoria']), data_vistoria]),
    ...linhas.map(l => el('div', { class: 'grid', style: 'grid-template-columns:2fr 1fr 70px 2fr;gap:10px;align-items:center;margin-bottom:8px' }, [
      el('span', {}, [l.req]), l.conforme,
      el('label', { style: 'display:flex;gap:4px;align-items:center;font-size:12px' }, [l.critico, 'crítico']), l.obs,
    ])),
    el('button', {
      class: 'btn btn-accent', style: 'margin-top:10px', onclick: async () => {
        const rows = linhas.map(l => ({
          data_vistoria: data_vistoria.value, requisito: l.req, conforme: l.conforme.value === 'true',
          critico: l.critico.checked, observacoes: l.obs.value || null, created_by: userId,
        }));
        const { error } = await supa.from('checklist_armazenamento').insert(rows);
        if (error) { toast('Erro: ' + error.message, 'err'); return; }
        toast('Vistoria registrada.', 'ok');
        renderChecklist(document.getElementById('manual-body'));
      },
    }, ['Salvar vistoria']),
  ]);
  body.appendChild(formCard);

  const { data, error } = await supa.from('checklist_armazenamento').select('*').order('data_vistoria', { ascending: false }).limit(50);
  const histCard = el('div', { class: 'card' });
  histCard.appendChild(el('h3', {}, ['Histórico']));
  if (error) histCard.appendChild(el('p', {}, ['Erro: ' + error.message]));
  else if (!data.length) histCard.appendChild(el('div', { class: 'empty-state' }, ['Nenhuma vistoria registrada.']));
  else {
    const table = el('table', {}, [el('thead', {}, [el('tr', {}, [...['Data', 'Requisito', 'Conforme', 'Crítico', 'Obs'].map(h => el('th', {}, [h]))])])]);
    const tbody = el('tbody');
    data.forEach(c => tbody.appendChild(el('tr', {}, [
      el('td', {}, [fmtDate(c.data_vistoria)]), el('td', {}, [c.requisito]),
      el('td', {}, [c.conforme ? '✓' : '✗']), el('td', {}, [c.critico ? 'sim' : '—']), el('td', {}, [c.observacoes || '—']),
    ])));
    table.appendChild(tbody);
    histCard.appendChild(table);
  }
  body.appendChild(histCard);
}

// ---------------- Cronograma de auditoria ----------------
async function renderCronograma(body) {
  body.innerHTML = '';
  const periodo = el('input', { type: 'text', placeholder: 'ex.: Dezembro/2026' });
  const previstos = el('input', { type: 'number', placeholder: 'Equipamentos previstos', min: '0' });
  const auditados = el('input', { type: 'number', placeholder: 'Equipamentos auditados', min: '0' });
  body.appendChild(el('div', { class: 'card', style: 'margin-bottom:16px' }, [
    el('h3', {}, ['Novo registro de período']),
    el('div', { class: 'grid grid-3', style: 'margin:12px 0' }, [periodo, previstos, auditados]),
    el('button', {
      class: 'btn btn-accent', onclick: async () => {
        if (!periodo.value || !previstos.value) { toast('Preencha período e previstos.', 'err'); return; }
        const { error } = await supa.from('auditoria_cronograma').insert({
          periodo: periodo.value, equipamentos_previstos: Number(previstos.value),
          equipamentos_auditados: Number(auditados.value || 0), created_by: userId,
        });
        if (error) { toast('Erro: ' + error.message, 'err'); return; }
        toast('Registrado.', 'ok');
        renderCronograma(document.getElementById('manual-body'));
        document.dispatchEvent(new CustomEvent('dados-atualizados'));
      },
    }, ['Salvar']),
  ]));

  const { data, error } = await supa.from('auditoria_cronograma').select('*').order('created_at', { ascending: false }).limit(20);
  const card = el('div', { class: 'card' });
  card.appendChild(el('h3', {}, ['Histórico']));
  if (error) card.appendChild(el('p', {}, ['Erro: ' + error.message]));
  else if (!data.length) card.appendChild(el('div', { class: 'empty-state' }, ['Nenhum período registrado.']));
  else {
    const table = el('table', {}, [el('thead', {}, [el('tr', {}, [...['Período', 'Previstos', 'Auditados', '%'].map(h => el('th', {}, [h]))])])]);
    const tbody = el('tbody');
    data.forEach(c => tbody.appendChild(el('tr', {}, [
      el('td', {}, [c.periodo]), el('td', {}, [String(c.equipamentos_previstos)]), el('td', {}, [String(c.equipamentos_auditados)]),
      el('td', {}, [c.equipamentos_previstos ? ((c.equipamentos_auditados / c.equipamentos_previstos) * 100).toFixed(0) + '%' : '—']),
    ])));
    table.appendChild(tbody);
    card.appendChild(table);
  }
  body.appendChild(card);
}
