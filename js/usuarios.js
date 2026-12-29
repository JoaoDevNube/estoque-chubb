// Cadastro de usuários — só visível/funcional pra quem tem profiles.role =
// 'admin' (ver js/main.js, que só injeta a aba no nav depois de checar isso).
// A criação de verdade (auth.users) roda na Edge Function admin-criar-usuario
// — precisa de service role key, que não pode existir no client público.
import { supa, selectAll } from './supa.js';
import { el, toast, openModal, escapeHtml } from './ui.js';

const ROLE_LABEL = { admin: 'Administrador', padrao: 'Padrão' };

function gerarSenha() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function initUsuarios(session) {
  render();
}

async function fetchUsuarios() {
  return selectAll((from, to) => supa.from('profiles').select('*').order('nome', { ascending: true, nullsFirst: false }).range(from, to));
}

async function render() {
  const root = document.getElementById('usuarios-root');
  if (!root) return;
  root.innerHTML = '';

  root.appendChild(el('div', { class: 'section-title' }, [
    el('h2', {}, ['Cadastro de usuários']),
    el('span', { class: 'hint' }, ['Novo usuário entra com acesso padrão — só não pode cadastrar outros usuários']),
  ]));

  const fNome = el('input', { type: 'text', placeholder: 'Nome completo' });
  const fEmail = el('input', { type: 'email', placeholder: 'e-mail@tivit.com' });
  const fCargo = el('input', { type: 'text', placeholder: 'Cargo (opcional)' });
  const fSenha = el('input', { type: 'text', placeholder: 'Senha temporária', value: gerarSenha() });
  const btnGerar = el('button', {
    type: 'button', class: 'btn btn-sm',
    onclick: () => { fSenha.value = gerarSenha(); },
  }, ['Gerar outra']);
  const btnCadastrar = el('button', { type: 'submit', class: 'btn btn-accent' }, ['Cadastrar usuário']);

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const nome = fNome.value.trim();
      const email = fEmail.value.trim();
      const cargo = fCargo.value.trim();
      const senha = fSenha.value;
      if (!nome || !email || senha.length < 6) {
        toast('Preencha nome, e-mail e uma senha com ao menos 6 caracteres.', 'err');
        return;
      }
      btnCadastrar.disabled = true;
      btnCadastrar.textContent = 'Cadastrando…';
      try {
        const { data, error } = await supa.functions.invoke('admin-criar-usuario', {
          body: { nome, email, cargo, senha },
        });
        // Um 4xx/5xx da function vem aqui como "error" (FunctionsHttpError do
        // supabase-js), não em "data" — a mensagem real tá no corpo da resposta
        // (error.context é a Response), não em error.message (que é genérico).
        const corpoErro = error ? await lerErroBody(error) : data?.error;
        if (corpoErro) { toast(corpoErro, 'err'); return; }

        mostrarCredenciais(nome, email, senha);
        fNome.value = ''; fEmail.value = ''; fCargo.value = ''; fSenha.value = gerarSenha();
        render();
      } catch (err) {
        toast('Erro ao cadastrar: ' + err.message, 'err');
      } finally {
        btnCadastrar.disabled = false;
        btnCadastrar.textContent = 'Cadastrar usuário';
      }
    },
  }, [
    row('Nome', fNome),
    row('E-mail', fEmail),
    row('Cargo', fCargo),
    row('Senha temporária', el('div', { style: 'display:flex;gap:8px' }, [fSenha, btnGerar])),
    el('div', { class: 'form-actions' }, [btnCadastrar]),
  ]);

  root.appendChild(el('div', { class: 'card' }, [form]));

  root.appendChild(el('div', { class: 'section-title', style: 'margin-top:24px' }, [el('h3', {}, ['Usuários cadastrados'])]));
  const tableWrap = el('div', { class: 'card' }, [el('div', { class: 'empty-state' }, ['Carregando…'])]);
  root.appendChild(tableWrap);

  let usuarios;
  try { usuarios = await fetchUsuarios(); }
  catch (e) { tableWrap.innerHTML = ''; tableWrap.appendChild(el('p', {}, ['Erro: ' + e.message])); return; }

  const table = el('table', {}, [
    el('thead', {}, [el('tr', {}, ['Nome', 'E-mail', 'Cargo', 'Permissão'].map(h => el('th', {}, [h])))]),
  ]);
  const tbody = el('tbody');
  usuarios.forEach(u => {
    tbody.appendChild(el('tr', {}, [
      el('td', {}, [u.nome || '—']),
      el('td', {}, [u.email || '—']),
      el('td', {}, [u.cargo || '—']),
      el('td', {}, [el('span', { class: 'pill pill-role-' + u.role }, [ROLE_LABEL[u.role] || u.role])]),
    ]));
  });
  table.appendChild(tbody);
  tableWrap.innerHTML = '';
  tableWrap.appendChild(el('div', { class: 'table-wrap' }, [table]));
}

async function lerErroBody(error) {
  try { const j = await error.context.json(); return j?.error || error.message; }
  catch { return error.message; }
}

function mostrarCredenciais(nome, email, senha) {
  const close = openModal(el('div', {}, [
    el('h3', {}, ['Usuário cadastrado']),
    el('p', { class: 'kpi-note' }, [`Repasse esse acesso pra ${escapeHtml(nome)} por um canal seguro — essa senha só aparece aqui agora.`]),
    el('div', { class: 'form-row' }, [el('label', {}, ['E-mail']), el('input', { readonly: 'readonly', value: email })]),
    el('div', { class: 'form-row' }, [el('label', {}, ['Senha temporária']), el('input', { readonly: 'readonly', value: senha })]),
    el('div', { class: 'form-actions' }, [el('button', { class: 'btn btn-accent', onclick: () => close() }, ['Ok, já copiei'])]),
  ]));
}

function row(label, inputNode) {
  return el('div', { class: 'form-row' }, [el('label', {}, [label]), inputNode]);
}
