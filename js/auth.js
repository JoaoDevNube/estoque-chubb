import { supa } from './supa.js';
import { toast } from './ui.js';

export async function getSession() {
  const { data } = await supa.auth.getSession();
  return data.session;
}

export function wireLogin(onLoggedIn) {
  const form = document.getElementById('form-login');
  const errEl = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Entrando…';
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const { data, error } = await supa.auth.signInWithPassword({ email, password });
    submitBtn.disabled = false;
    submitBtn.textContent = 'Entrar';
    if (error) {
      errEl.textContent = error.message === 'Invalid login credentials'
        ? 'E-mail ou senha incorretos.'
        : error.message;
      errEl.hidden = false;
      return;
    }
    onLoggedIn(data.session);
  });
}

export async function logout() {
  await supa.auth.signOut();
  location.reload();
}

export function wireLogout() {
  document.getElementById('btn-logout').addEventListener('click', () => {
    logout().catch(e => toast('Erro ao sair: ' + e.message, 'err'));
  });
}
