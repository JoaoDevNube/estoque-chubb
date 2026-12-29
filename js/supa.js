import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

// supabase-js é carregado via <script> UMD no index.html, expondo window.supabase
export const supa = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});

// O PostgREST do Supabase devolve no máximo ~1000 linhas por request, por
// padrão — mesmo sem nenhum .limit() no código. Um .select('*') direto
// trunca silenciosamente qualquer tabela com mais linhas que isso (foi o
// caso do Inventário com 2014 itens: a tela só via as primeiras 1000).
// selectAll pagina com .range() até a página vir incompleta, juntando tudo.
//
// Uso: selectAll((from, to) => supa.from('tabela').select('*').eq('x', y).range(from, to))
export async function selectAll(buildQuery, pageSize = 1000) {
  let all = [];
  let from = 0;
  for (;;) {
    const { data, error } = await buildQuery(from, from + pageSize - 1);
    if (error) throw error;
    all = all.concat(data);
    if (!data.length || data.length < pageSize) break;
    from += pageSize;
  }
  return all;
}
