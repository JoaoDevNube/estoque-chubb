import { supa } from './supa.js';
import { getSession, wireLogin, wireLogout } from './auth.js';
import { initUpload } from './upload.js';
import { initDesvios } from './desvios.js';
import { initDashboard } from './indicators.js';
import { initManual } from './manual.js';
import { initSugestoes } from './sugestoes.js';
import { initUsuarios } from './usuarios.js';
import { initConsultaAtivo } from './consulta-ativo.js';
import { initComite } from './comite.js';
import { fmtDateTime } from './ui.js';

// Modo dev: se js/dev-config.local.js existir (nunca commitado — está no
// .gitignore), loga automaticamente com ele e pula a tela de login. Em
// produção esse arquivo não existe, o import falha e o login normal aparece.
async function tentarAutoLoginDev() {
  let devConfig;
  try { devConfig = (await import('./dev-config.local.js')).default; }
  catch { return false; }
  if (!devConfig?.email || !devConfig?.password) return false;

  const banner = document.createElement('div');
  banner.textContent = 'MODO DEV — tentando login automático…';
  banner.id = 'dev-banner';
  banner.style.cssText = 'background:#B8860B;color:#fff;font:600 12px sans-serif;text-align:center;padding:4px;position:sticky;top:0;z-index:999';
  document.body.prepend(banner);

  try {
    const { data, error } = await supa.auth.signInWithPassword(devConfig);
    if (error) {
      banner.textContent = 'MODO DEV — login automático falhou: ' + error.message;
      banner.style.background = '#C0392B';
      console.error('Auto-login dev falhou:', error);
      return false;
    }
    banner.textContent = 'MODO DEV — login automático (tela de autenticação ainda não finalizada)';
    showApp(data.session);
    return true;
  } catch (e) {
    banner.textContent = 'MODO DEV — erro de rede no login automático: ' + e.message;
    banner.style.background = '#C0392B';
    console.error('Auto-login dev — exceção:', e);
    return false;
  }
}

const viewLogin = document.getElementById('view-login');
const viewApp = document.getElementById('view-app');
const userEmailEl = document.getElementById('user-email');
const userAvatarEl = document.getElementById('user-avatar');

let modulesWired = false;

async function showApp(session) {
  viewLogin.hidden = true;
  viewApp.hidden = false;
  userEmailEl.textContent = session.user.email;
  userAvatarEl.textContent = (session.user.email || '?').charAt(0).toUpperCase();

  if (!modulesWired) {
    wireTabs();
    wireLogout();
    initDashboard(session);
    initUpload(session);
    initDesvios(session);
    // Módulos manuais: aba escondida por pedido (vai virar cadastro nativo
    // do inventário mais pra frente) — #manual-root não existe mais no HTML,
    // então NÃO chama initManual (ele faria root.innerHTML quebrar em null).
    // initManual(session);
    initSugestoes(session);
    initConsultaAtivo(session);
    initComite(session);
    await aplicarPermissoes(session);
    atualizarUltimaAtualizacao();
    document.addEventListener('dados-atualizados', atualizarUltimaAtualizacao);
    modulesWired = true;
  }
}

// Mostra a aba "Usuários" e só então carrega o módulo (initUsuarios) pra
// quem tem profiles.role = 'admin'. Antes initUsuarios(session) rodava pra
// qualquer usuário logado — só o botão do menu ficava escondido, mas o
// módulo já buscava e renderizava a lista completa de usuários (nome,
// e-mail, role de todo mundo) dentro de #usuarios-root, que ficava parado
// no DOM: dava pra ver tudo via inspecionar/F12 mesmo sem o botão aparecer.
// Agora o módulo só é chamado depois de confirmado que é admin — usuário
// padrão nunca chega a buscar/renderizar esse conteúdo. Mesmo assim: a
// Edge Function de cadastro (admin-criar-usuario) valida de novo no
// servidor, então esconder aqui não é a única barreira — e a policy de
// leitura de profiles no banco também foi restringida (cada um só lê a
// própria linha, exceto admin).
async function aplicarPermissoes(session) {
  const btnUsuarios = document.getElementById('tab-btn-usuarios');
  if (!btnUsuarios) return;
  const { data } = await supa.from('profiles').select('role').eq('id', session.user.id).single();
  if (data?.role === 'admin') {
    btnUsuarios.hidden = false;
    initUsuarios(session);
  }
}

function showLogin() {
  viewApp.hidden = true;
  viewLogin.hidden = false;
}

// Topo direito: data/hora do envio de base mais recente (qualquer tipo —
// Inventário, Novos Usuários, Desligamento ou as abas complementares).
async function atualizarUltimaAtualizacao() {
  const elUltima = document.getElementById('ultima-atualizacao');
  if (!elUltima) return;
  const { data, error } = await supa.from('uploads').select('created_at').order('created_at', { ascending: false }).limit(1);
  if (error || !data || !data.length) { elUltima.textContent = ''; return; }
  elUltima.innerHTML = '';
  elUltima.append('Última atualização de bases: ', (() => {
    const strong = document.createElement('strong');
    strong.textContent = fmtDateTime(data[0].created_at);
    return strong;
  })());
}

// Tooltip (.has-tip): um balão só, reaproveitado, preso direto no <body> e
// position:fixed — ver comentário em css/style.css sobre por que o balão
// "por card" (::after) ficava escondido atrás do card vizinho.
let tooltipEl = null;
function getTooltipEl() {
  if (!tooltipEl) {
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'global-tooltip';
    tooltipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tooltipEl);
  }
  return tooltipEl;
}

function posicionarTooltip(target) {
  const texto = target.getAttribute('data-tip');
  if (!texto) return;
  const tip = getTooltipEl();
  tip.textContent = texto;
  tip.classList.remove('tip-above', 'tip-below');
  tip.classList.add('show');

  const margem = 10;
  const vw = window.innerWidth, vh = window.innerHeight;
  const rectAlvo = target.getBoundingClientRect();
  const rectTip = tip.getBoundingClientRect(); // já com texto certo, mesmo invisível

  const espacoAcima = rectAlvo.top;
  const espacoAbaixo = vh - rectAlvo.bottom;
  const mostrarAbaixo = espacoAcima < rectTip.height + margem + 8 && espacoAbaixo > espacoAcima;
  tip.classList.add(mostrarAbaixo ? 'tip-below' : 'tip-above');

  let top = mostrarAbaixo ? rectAlvo.bottom + margem : rectAlvo.top - rectTip.height - margem;
  top = Math.max(8, Math.min(top, vh - rectTip.height - 8));

  const centroX = rectAlvo.left + rectAlvo.width / 2;
  let left = centroX - rectTip.width / 2;
  left = Math.max(8, Math.min(left, vw - rectTip.width - 8));

  tip.style.setProperty('--arrow-left', Math.max(14, Math.min(centroX - left, rectTip.width - 14)) + 'px');
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}

function esconderTooltip() {
  if (tooltipEl) tooltipEl.classList.remove('show');
}

function wireTooltips() {
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('.has-tip');
    if (!el || el.contains(e.relatedTarget)) return;
    posicionarTooltip(el);
  });
  document.addEventListener('mouseout', (e) => {
    const el = e.target.closest('.has-tip');
    if (!el || el.contains(e.relatedTarget)) return;
    esconderTooltip();
  });
  window.addEventListener('scroll', esconderTooltip, true);
}
wireTooltips();

function wireTabs() {
  const tabs = document.getElementById('app-tabs');
  const pageTitle = document.getElementById('page-title');
  tabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    const key = btn.dataset.tab;

    tabs.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + key));
    if (pageTitle) pageTitle.textContent = btn.dataset.title || btn.textContent.trim();
    fecharMenuMobile();
  });
  wireMenuMobile(tabs);
}

// Botão hamburguer (só existe/aparece em telas estreitas — ver css/style.css).
// Abre/fecha o dropdown de navegação, fecha ao escolher uma aba e ao clicar
// fora dele.
function wireMenuMobile(tabs) {
  const btn = document.getElementById('btn-mobile-menu');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const aberto = tabs.classList.toggle('mobile-open');
    btn.setAttribute('aria-expanded', String(aberto));
    if (aberto) {
      // top calculado na hora, não fixo no CSS — a barra da sidebar pode
      // ter 1 ou 2 linhas dependendo do tamanho do e-mail do usuário/tela.
      const sidebar = document.querySelector('.app-sidebar');
      const altura = sidebar ? sidebar.getBoundingClientRect().height : 0;
      tabs.style.top = altura + 'px';
      tabs.style.maxHeight = `calc(100vh - ${altura}px)`;
    }
  });
  document.addEventListener('click', (e) => {
    if (!tabs.classList.contains('mobile-open')) return;
    if (tabs.contains(e.target) || btn.contains(e.target)) return;
    fecharMenuMobile();
  });
}

function fecharMenuMobile() {
  const tabs = document.getElementById('app-tabs');
  const btn = document.getElementById('btn-mobile-menu');
  if (tabs) tabs.classList.remove('mobile-open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

async function boot() {
  const session = await getSession();
  if (session) {
    showApp(session);
    return;
  }
  if (await tentarAutoLoginDev()) return;
  showLogin();
}

wireLogin((session) => showApp(session));

// reage a login/logout disparados fora do fluxo normal (ex.: token expirado)
supa.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') showLogin();
});

boot().catch(e => {
  console.error('Erro ao iniciar o app:', e);
  showLogin();
  const errEl = document.getElementById('login-error');
  if (errEl) { errEl.textContent = 'Erro ao iniciar: ' + e.message; errEl.hidden = false; }
});
