// Cópia este arquivo pra js/dev-config.local.js (ignorado pelo git) pra pular
// a tela de login durante o desenvolvimento local. Em produção (Vercel/GitHub)
// esse arquivo não existe, então o login normal aparece — nenhuma credencial
// de teste é publicada no repositório.
export default {
  email: 'seu-usuario-de-teste@exemplo.com',
  password: 'sua-senha-de-teste',
};
