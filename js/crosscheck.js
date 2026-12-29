import { supa, selectAll } from './supa.js';

const ESTOQUE_RE = /ESTOQUE|DESCARTE|DISPONIVEL/;
const RECOLHIDO_RE = /RECOLHID|EFETIVAD|DEVOLV/;

function norm(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

export async function latestUpload(tipo) {
  const { data, error } = await supa.from('uploads').select('id, created_at')
    .eq('tipo', tipo).order('created_at', { ascending: false }).limit(1);
  if (error) throw error;
  return data && data[0] ? data[0] : null;
}

async function itensDoUpload(tabela, uploadId) {
  if (!uploadId) return [];
  return selectAll((from, to) => supa.from(tabela).select('*').eq('upload_id', uploadId).range(from, to));
}

/**
 * Roda o cruzamento usando o lote mais recente de cada uma das 3 bases
 * (não precisa que as 3 tenham sido enviadas na mesma sessão) e grava os
 * desvios encontrados na tabela `desvios`, evitando duplicar um desvio já
 * aberto para o mesmo serial + tipo. Se um desvio igual já tinha sido
 * regularizado antes, a nova ocorrência é marcada como reincidente.
 *
 * Regra de negócio pra Desligamento: um ativo que some do inventário
 * consolidado quando o colaborador é desligado é o comportamento ESPERADO
 * (voltou pro estoque) — não gera desvio. O desvio é o contrário: o ativo
 * AINDA aparecer no inventário vinculado a um colaborador já desligado.
 */
export async function runCrossCheck() {
  const [upInv, upNovos, upDesl] = await Promise.all([
    latestUpload('inventario'), latestUpload('novos_usuarios'), latestUpload('desligamento'),
  ]);

  if (!upInv) {
    return { ok: false, message: 'Envie ao menos a base de Inventário pra rodar o cruzamento.' };
  }

  const [invItens, novosItens, deslItens] = await Promise.all([
    itensDoUpload('inventario_itens', upInv.id),
    itensDoUpload('novos_usuarios_itens', upNovos?.id),
    itensDoUpload('desligamento_itens', upDesl?.id),
  ]);

  const invBySerial = new Map();
  invItens.forEach(it => {
    if (!it.serial) return;
    const key = it.serial.trim().toUpperCase();
    if (!invBySerial.has(key)) invBySerial.set(key, []);
    invBySerial.get(key).push(it);
  });

  const candidatos = [];

  // --- serial duplicado no inventário ---
  invBySerial.forEach((items, serial) => {
    if (items.length > 1) {
      candidatos.push({
        categoria: 'patrimonio', tipo_desvio: 'serial_duplicado', serial,
        patrimonio: items[0].patrimonio,
        hostname: items[0].hostname,
        descricao: `Serial ${serial} aparece ${items.length}x no inventário (patrimônios: ${items.map(i => i.patrimonio || '—').join(', ')}).`,
      });
    }
  });

  // --- serial órfão (aparece em Novos Usuários mas não existe no inventário) ---
  // Desligamento NÃO entra aqui: se o ativo de um colaborador desligado some do
  // inventário consolidado, isso é o esperado (voltou pro estoque) — não é desvio.
  // O desvio real do desligado é o oposto (ele AINDA aparecer no inventário) e
  // é tratado no bloco abaixo (status_divergente / posse_de_desligado).
  const origemSerials = new Map(); // serial -> {origem, nome, patrimonio, hostname}
  novosItens.forEach(it => { if (it.serial) origemSerials.set(it.serial.trim().toUpperCase(), { origem: 'Novos Usuários', nome: it.colaborador, patrimonio: it.patrimonio, hostname: it.hostname }); });
  origemSerials.forEach((info, serial) => {
    if (!invBySerial.has(serial)) {
      candidatos.push({
        categoria: 'patrimonio', tipo_desvio: 'serial_orfao', serial,
        patrimonio: info.patrimonio,
        hostname: info.hostname,
        descricao: `Serial ${serial} aparece na base de ${info.origem} (${info.nome || 'sem nome'}) mas não existe no inventário consolidado.`,
      });
    }
  });

  // --- posse de desligado / status divergente ---
  deslItens.forEach(d => {
    const status = norm(d.status);
    const recolhidoCampo = norm(d.recolhido);
    const marcadoRecolhido = RECOLHIDO_RE.test(status) || RECOLHIDO_RE.test(recolhidoCampo);

    let invItems = null;
    if (d.serial) invItems = invBySerial.get(d.serial.trim().toUpperCase()) || null;
    if (!invItems && d.lan_id) {
      // procura por responsável (lan id) em todo o inventário, mesmo sem serial batendo
      const found = [];
      invBySerial.forEach(items => items.forEach(it => {
        if (it.responsavel_lan_id && it.responsavel_lan_id.trim().toUpperCase() === d.lan_id.trim().toUpperCase()) found.push(it);
      }));
      if (found.length) invItems = found;
    }
    if (!invItems || !invItems.length) return; // ativo não está mais no inventário — ok pra um desligado, não é desvio

    invItems.forEach(invItem => {
      const invStatus = norm(invItem.status);
      const isEstoqueLike = ESTOQUE_RE.test(invStatus);

      if (marcadoRecolhido && !isEstoqueLike) {
        candidatos.push({
          categoria: 'status', tipo_desvio: 'status_divergente', serial: invItem.serial, patrimonio: invItem.patrimonio,
          hostname: invItem.hostname,
          descricao: `Desligamento (${d.colaborador || d.lan_id}) marca equipamento como recolhido/efetivado, mas inventário ainda mostra status "${invItem.status || '—'}" (não voltou ao estoque).`,
        });
      } else if (!marcadoRecolhido && !isEstoqueLike && invItem.responsavel_lan_id && d.lan_id &&
                 invItem.responsavel_lan_id.trim().toUpperCase() === d.lan_id.trim().toUpperCase()) {
        candidatos.push({
          categoria: 'usuario', tipo_desvio: 'posse_de_desligado', serial: invItem.serial, patrimonio: invItem.patrimonio,
          hostname: invItem.hostname,
          descricao: `Colaborador desligado ${d.colaborador || ''} (${d.lan_id}) ainda consta como responsável pelo ativo no inventário; status "${invItem.status || '—'}" indica que não foi recolhido.`,
        });
      }
    });
  });

  // --- grava, evitando duplicar desvio já aberto ---
  // Reincidência DESLIGADA por pedido (29/12/2026): cada envio de base
  // SUBSTITUI a anterior (não é upload incremental pra acompanhar o mesmo
  // ativo ao longo de várias rodadas) — então "já regularizou essa chave
  // alguma vez" não indica reincidência de verdade, só que o cruzamento
  // rodou mais de uma vez em cima de bases parecidas (ex.: reupload de
  // teste). Campo `reincidente`/`desvio_origem_id` seguem na tabela; só
  // não calculamos mais — reativar aqui (+ repassar nos filtros/UI que
  // escondem por enquanto) quando a reincidência passar a ter uma janela
  // de tempo definida de verdade.
  const existentes = await selectAll((from, to) => supa
    .from('desvios').select('id, serial, tipo_desvio, status').order('created_at', { ascending: false }).range(from, to));

  const abertosKey = new Set();
  (existentes || []).forEach(d => {
    if (d.status !== 'regularizado') abertosKey.add((d.serial || '') + '::' + d.tipo_desvio);
  });

  const paraInserir = [];
  let ignorados = 0;
  candidatos.forEach(c => {
    const key = (c.serial || '') + '::' + c.tipo_desvio;
    if (abertosKey.has(key)) { ignorados++; return; }
    paraInserir.push({
      ...c,
      origem_upload_id: upInv.id,
      reincidente: false,
      desvio_origem_id: null,
    });
    abertosKey.add(key); // evita duplicar dentro do próprio lote de candidatos
  });

  if (paraInserir.length) {
    const { error: errIns } = await supa.from('desvios').insert(paraInserir);
    if (errIns) throw errIns;
  }

  // --- fecha sozinho (via arquivo) quem não aparece mais no cruzamento ---
  // Cliente ainda não decidiu se vai tratar desvio pela ferramenta (manual,
  // tela de Desvios) ou só pelo Excel (sobe base nova, confere resultado) —
  // então a VOLUMETRIA não pode depender de alguém clicar "regularizado" na
  // tela. Aqui, todo desvio aberto cuja chave (serial+tipo) não está mais
  // entre os candidatos DESTA rodada é fechado automaticamente, carimbado
  // `regularizado_via: 'arquivo'` (distinto do fechamento manual, que grava
  // 'manual' em js/desvios.js) — rastro de COMO fechou fica, mas a conta de
  // "quantos desvios em aberto" sempre bate com o que os arquivos mostram
  // agora, tratando tenha passado ou não pela tela.
  // Normaliza em maiúsculo nos dois lados — status_divergente/posse_de_desligado
  // gravam o serial como veio do arquivo (sem força de caixa), então um
  // reupload com caixa diferente pro mesmo serial não pode virar falso-fechamento.
  const candidatosKeySet = new Set(candidatos.map(c => (c.serial || '').toUpperCase() + '::' + c.tipo_desvio));
  const hojeISO = new Date().toISOString().slice(0, 10);
  const idsParaFechar = (existentes || [])
    .filter(d => d.status !== 'regularizado' && d.serial && !candidatosKeySet.has(`${d.serial.toUpperCase()}::${d.tipo_desvio}`))
    .map(d => d.id);

  if (idsParaFechar.length) {
    const { error: errFechar } = await supa.from('desvios')
      .update({ status: 'regularizado', data_regularizacao: hojeISO, regularizado_via: 'arquivo', updated_at: new Date().toISOString() })
      .in('id', idsParaFechar);
    if (errFechar) throw errFechar;
  }

  return {
    ok: true,
    novos: paraInserir.length,
    ignorados,
    reincidentes: paraInserir.filter(d => d.reincidente).length,
    totalCandidatos: candidatos.length,
    fechadosPorArquivo: idsParaFechar.length,
  };
}
