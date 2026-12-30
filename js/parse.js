// Leitura das 3 bases (.xlsx/.xls/.csv) com SheetJS, normalizando cabeçalhos
// pra um conjunto fixo de campos por tipo de base. Tolera variações de nome
// de coluna (maiúsculas, acentos, pontuação) mas espera que a aba já venha
// "limpa" — sem abas de tabela dinâmica (o usuário confirmou que vai subir
// só o input das bases, sem pivôs).

function normalizeHeader(h) {
  return String(h ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // remove acentos
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ''); // remove espaços, pontuação, símbolos
}

function toISODate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return v.toISOString().slice(0, 10);
  }
  // string tipo "11/01/2026" ou "2026-01-11"
  const s = String(v).trim();
  const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (br) {
    let [, d, m, y] = br;
    if (y.length === 2) y = '20' + y;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function toBool(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().toLowerCase();
  if (['sim', 'yes', 'true', '1', 'concluido', 'concluído'].includes(s)) return true;
  if (['nao', 'não', 'no', 'false', '0'].includes(s)) return false;
  return null;
}

function toNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(,|$))/g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : n;
}

// alias -> campo canônico, por tipo de base
const SCHEMAS = {
  inventario: {
    fields: {
      serial: ['serial', 'serialunificado', 'sn'],
      patrimonio: ['ativo', 'patrimonio', 'patrimonio2'],
      tipo: ['tipo'],
      marca: ['marca'],
      modelo: ['modelo'],
      hostname: ['hostname', 'hostnamemov'],
      filial: ['matrizfilial', 'filial', 'filiais'],
      status: ['status', 'statusrealcalculado', 'status1', 'status2'],
      responsavel_nome: ['funcionario', 'responsavelatual', 'funcionarioterceiro'],
      responsavel_lan_id: ['idusuario', 'ultimolanid', 'lanid'],
      data_ultima_mov: { aliases: ['dataultimamov'], date: true },
      observacoes: ['observacoes', 'obs'],
      data_compra: { aliases: ['datacompra'], date: true },
      alerta_auditoria: ['alertaauditoria'],
      fornecedor: ['fornecedor'],
    },
    // Linha entra se tiver serial OU patrimônio (.some() = "qualquer um dos
    // dois") — antes exigia só serial, e isso descartava silenciosamente
    // qualquer ativo com Serial em branco na planilha (célula vazia, mesmo
    // mostrando "-" na tela por formatação), ainda que o Ativo/patrimônio
    // estivesse preenchido. Achado em 29/12/2026: ativo 3302 sumia da
    // Consulta de Ativo e do dashboard por causa disso, apesar de existir
    // de verdade na aba Base Ativos Notebooks.
    required: ['serial', 'patrimonio'],
  },
  novos_usuarios: {
    fields: {
      data_inicio: { aliases: ['datadeinicio', 'data'], date: true },
      colaborador: ['colaborador', 'usuario', 'nome'],
      email: ['email'],
      lan_id: ['idusuario', 'lanid'],
      cargo: ['cargo'],
      vinculo: ['funcionarioterceiro', 'funter', 'vinculo'],
      gestor: ['gestor'],
      filial: ['filiais', 'filial', 'matrizfilial'],
      serial: ['serial', 'sn'],
      patrimonio: ['ativo', 'patrimonio'],
      hostname: ['hostname'],
      termo_gerado: { aliases: ['gtermo', 'gerartermo'], bool: true },
      termo_status: ['termo', 'situacao'],
    },
    required: ['colaborador'],
  },
  desligamento: {
    fields: {
      chamado: ['chamado'],
      colaborador: ['usuario', 'colaborador'],
      lan_id: ['idusuario', 'lanid', 'login'],
      vinculo: ['funter', 'vinculo'],
      gestor: ['gestor'],
      status: ['status'],
      data_desligamento: { aliases: ['diadesligamento', 'datafinal', 'dataevento'], date: true },
      recolhido: ['recolhido'],
      serial: ['serial', 'serie', 'sn'],
      patrimonio: ['ativo', 'patrimonio'],
      hostname: ['hostname'],
      modelo: ['modelo'],
    },
    required: ['colaborador'],
  },
  garantia: {
    fields: {
      patrimonio: ['ativo', 'patrimonio'],
      marca: ['marca'],
      modelo: ['modelo'],
      serial: ['serial', 'sn'],
      lan_id: ['idfunc', 'idusuario', 'lanid'],
      colaborador: ['funcionario', 'nome'],
      motivo: ['motivo'],
      enviado_assistencia: { aliases: ['enviadoparaassistencia', 'enviadoassistencia'], bool: true },
      chamado_fabricante: ['ndochamadolenovo', 'chamadolenovo', 'chamadofabricante', 'chamado'],
      retorno: ['retorno'],
      cobertura_garantia: { aliases: ['coberturagarantia'], bool: true },
      custo: { aliases: ['custo'], number: true },
    },
    required: ['serial'],
  },
  furto: {
    fields: {
      data_ocorrencia: { aliases: ['data'], date: true },
      patrimonio: ['ativo', 'patrimonio'],
      status: ['status'],
      hostname: ['hostname'],
      lan_id: ['login', 'idusuario', 'lanid'],
      colaborador: ['nome', 'colaborador'],
      evitavel: { aliases: ['evitavel'], bool: true },
      motivo: ['motivo'],
      baixa_realizada: { aliases: ['baixarealizada'], bool: true },
      chamado: ['chamado'],
      ocorrencia: ['ocorrencia'],
    },
    required: ['patrimonio'],
  },
  cabos: {
    fields: {
      modelo: ['modelo'],
      chamado: ['chamado'],
      setor: ['setor'],
      mesa: ['mesa'],
      andar: ['andar'],
      data_troca: ['data'],
    },
    required: ['modelo'],
  },
};

function scoreSheetForSchema(headerRowNormalized, schema) {
  let score = 0;
  Object.values(schema.fields).forEach(def => {
    const aliases = Array.isArray(def) ? def : def.aliases;
    if (aliases.some(a => headerRowNormalized.includes(a))) score++;
  });
  return score;
}

function mapRow(rawRow, headerMap, schema) {
  const out = {};
  Object.entries(schema.fields).forEach(([canon, def]) => {
    const aliases = Array.isArray(def) ? def : def.aliases;
    const isDate = !Array.isArray(def) && def.date;
    const isBool = !Array.isArray(def) && def.bool;
    const isNumber = !Array.isArray(def) && def.number;
    let raw = null;
    for (const alias of aliases) {
      const col = headerMap[alias];
      if (col !== undefined && rawRow[col] !== undefined && rawRow[col] !== '') { raw = rawRow[col]; break; }
    }
    if (isDate) out[canon] = toISODate(raw);
    else if (isBool) out[canon] = toBool(raw);
    else if (isNumber) out[canon] = toNumber(raw);
    else out[canon] = (raw === null || raw === undefined) ? null : String(raw).trim();
  });
  return out;
}

// Pra "inventario", a aba de referência é sempre Base Ativos Notebooks
// (trocado de Consolidado_Estoque_Real por pedido de 29/12/2026 — indicadores
// e cruzamento passam a olhar pra essa aba). Se o arquivo não tiver essa aba,
// cai pro auto-detect por score como fallback, avisando o usuário.
const ABA_FIXA_POR_TIPO = { inventario: 'baseativosnotebooks' };

/**
 * Lê um arquivo (File) e devolve { rows, sheetName, totalSheets } pro tipo de base pedido.
 * Lança erro com mensagem amigável se não achar nenhuma aba compatível.
 */
export async function parseBaseFile(file, tipo) {
  const schema = SCHEMAS[tipo];
  if (!schema) throw new Error('Tipo de base desconhecido: ' + tipo);

  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });

  const nomeAbaFixa = ABA_FIXA_POR_TIPO[tipo];
  const sheetNameFixa = nomeAbaFixa ? wb.SheetNames.find(n => normalizeHeader(n) === nomeAbaFixa) : null;
  const usandoAbaFixa = !!sheetNameFixa;
  const abasParaTestar = usandoAbaFixa ? [sheetNameFixa] : wb.SheetNames;

  let best = null; // { sheetName, score, aoa }
  const candidatos = []; // todas as abas que bateram score>=2, pra avisar se houver ambiguidade
  for (const sheetName of abasParaTestar) {
    const ws = wb.Sheets[sheetName];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
    // acha a primeira linha não-vazia como cabeçalho (ignora linhas de título soltas)
    for (let i = 0; i < Math.min(aoa.length, 15); i++) {
      const row = aoa[i];
      if (!row || row.every(c => c === null || c === '')) continue;
      const normalized = row.map(normalizeHeader);
      const score = scoreSheetForSchema(normalized, schema);
      if (score >= 2) {
        candidatos.push({ sheetName, score });
        if (!best || score > best.score) {
          best = { sheetName, score, headerRowIdx: i, aoa, normalized };
        }
      }
      break; // só testa a 1ª linha não-vazia de cada aba como candidata a cabeçalho
    }
  }

  if (!best) {
    if (usandoAbaFixa) {
      throw new Error(
        `A aba "${sheetNameFixa}" existe em ${file.name}, mas não bate com as colunas esperadas da base "${tipo}". Confira o cabeçalho dela.`
      );
    }
    throw new Error(
      `Não encontrei nenhuma aba parecida com a base "${tipo}" em ${file.name}. ` +
      `Confira se o arquivo tem as colunas esperadas (ex.: Serial, Status, Responsável...).`
    );
  }

  const headerMap = {}; // alias normalizado -> índice da coluna
  best.normalized.forEach((h, idx) => { if (h) headerMap[h] = idx; });

  const rows = [];
  for (let i = best.headerRowIdx + 1; i < best.aoa.length; i++) {
    const row = best.aoa[i];
    if (!row || row.every(c => c === null || c === '')) continue;
    const mapped = mapRow(row, headerMap, schema);
    const hasRequired = schema.required.some(f => mapped[f]);
    if (!hasRequired) continue;
    mapped._linha_origem = i + 1;
    rows.push(mapped);
  }

  let ambiguidade = null;
  if (nomeAbaFixa && !usandoAbaFixa) {
    // Base com aba de referência fixa, mas o arquivo não tem essa aba —
    // caiu no auto-detect por score como fallback. Avisa, porque pode ter
    // pego uma aba diferente da que o cruzamento espera.
    ambiguidade = `Não encontrei a aba "Base Ativos Notebooks" em ${file.name}; usei auto-detecção e peguei "${best.sheetName}" (score ${best.score}). Confira se é a aba certa — o ideal é o arquivo ter a aba "Base Ativos Notebooks".`;
  } else if (!usandoAbaFixa) {
    // Se mais de uma aba parecia compatível, avisa — pode ter escolhido a
    // errada quando o arquivo ainda tem abas antigas/calculadas junto da base crua.
    const outrasCandidatas = candidatos.filter(c => c.sheetName !== best.sheetName);
    ambiguidade = outrasCandidatas.length
      ? `Também encontrei dados parecidos na(s) aba(s) ${outrasCandidatas.map(c => `"${c.sheetName}" (score ${c.score})`).join(', ')}, mas usei "${best.sheetName}" (score ${best.score}, a que bateu mais colunas). Confira se é a aba certa — se tiver mais de uma aba com a mesma base, o ideal é mandar só a aba definitiva.`
      : null;
  }
  // Quando usandoAbaFixa é true, a escolha foi deliberada por nome — não é ambiguidade.

  return { rows, sheetName: best.sheetName, totalSheets: wb.SheetNames.length, ambiguidade };
}

// Garantia/Furto/Cabos vêm como abas dentro do MESMO arquivo de Controle de
// Inventário — não é upload separado. Acha a aba pelo nome (normalizado),
// não por score de colunas, já que aqui não tem ambiguidade: o nome da aba
// já diz o tipo. Devolve só os tipos cuja aba existir no arquivo.
const NOME_ABA_EXTRA = { garantia: 'garantia', furto: 'furto', cabos: 'cabos' };

export async function parseAbasComplementares(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const resultado = {};

  for (const [tipo, nomeAlvo] of Object.entries(NOME_ABA_EXTRA)) {
    const sheetName = wb.SheetNames.find(n => normalizeHeader(n) === nomeAlvo);
    if (!sheetName) continue;

    const schema = SCHEMAS[tipo];
    const ws = wb.Sheets[sheetName];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });

    let headerRowIdx = -1, normalized = null;
    for (let i = 0; i < Math.min(aoa.length, 15); i++) {
      const row = aoa[i];
      if (!row || row.every(c => c === null || c === '')) continue;
      normalized = row.map(normalizeHeader);
      headerRowIdx = i;
      break;
    }
    if (headerRowIdx === -1) continue;

    const headerMap = {};
    normalized.forEach((h, idx) => { if (h) headerMap[h] = idx; });

    const rows = [];
    for (let i = headerRowIdx + 1; i < aoa.length; i++) {
      const row = aoa[i];
      if (!row || row.every(c => c === null || c === '')) continue;
      const mapped = mapRow(row, headerMap, schema);
      const hasRequired = schema.required.some(f => mapped[f]);
      if (!hasRequired) continue;
      rows.push(mapped);
    }
    if (rows.length) resultado[tipo] = { rows, sheetName };
  }
  return resultado;
}
